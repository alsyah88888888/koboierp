"use server";

import { canManageUsers, FINANCE_BLOCKED_EMAILS, SUPER_ADMIN_EMAILS } from "@/lib/access";
import { invalidateUserPermissionsCache } from "@/lib/auth";

async function requireUserManagerSession() {
  const { getAuthOptions } = require("@/lib/auth");
  const { getServerSession } = require("next-auth/next");
  const session = (await getServerSession(getAuthOptions())) as any;
  if (!session?.user?.id || !canManageUsers(session)) {
    throw new Error("Unauthorized: Hanya Admin dengan akses Pengaturan (SETTINGS) yang dapat mengelola karyawan.");
  }
  return session;
}

function sanitizePermissionsForEmail(email: string, rawPermissions?: string[]) {
  const cleanSet = new Set(
    (Array.isArray(rawPermissions) ? rawPermissions : [])
      .map((p) => String(p || "").trim().toUpperCase())
      .filter(Boolean)
  );
  if (FINANCE_BLOCKED_EMAILS.includes(email)) {
    cleanSet.delete("FINANCE");
    cleanSet.delete("PARTNER_LEDGER");
    cleanSet.delete("ACCOUNTING");
    cleanSet.delete("SETTINGS");
  }
  if (SUPER_ADMIN_EMAILS.includes(email)) {
    cleanSet.add("SETTINGS");
    cleanSet.add("DASHBOARD");
  }
  return Array.from(cleanSet);
}

/**
 * Mendapatkan daftar semua pengguna (Hanya Admin dengan izin SETTINGS)
 */
export async function getUsersAction() {
  const { getPrisma } = require("@/lib/prisma");
  const prisma = getPrisma();

  await requireUserManagerSession();

  return await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      permissions: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Membuat pengguna baru (Hanya Admin dengan izin SETTINGS)
 */
export async function createUserAction(data: {
  name: string;
  email: string;
  role: string;
  password: string;
  permissions?: string[];
}) {
  const { getPrisma } = require("@/lib/prisma");
  const prisma = getPrisma();
  const bcrypt = require("bcryptjs");
  const { revalidatePath } = require("next/cache");
  const { logAction } = require("@/lib/audit");

  const session = await requireUserManagerSession();

  const name = String(data.name || "").trim();
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "").trim();
  const role = String(data.role || "USER").trim().toUpperCase();

  if (!name) throw new Error("Nama pegawai wajib diisi.");
  if (!email || !email.includes("@")) throw new Error("Format email tidak valid.");
  if (password.length < 4) throw new Error("Password minimal 4 karakter.");

  const duplicate = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) {
    throw new Error("Email sudah terdaftar oleh pegawai lain.");
  }

  const finalPermissions = sanitizePermissionsForEmail(email, data.permissions);
  const hashedPassword = await bcrypt.hash(password, 10);

  const newUser = await prisma.user.create({
    data: {
      name,
      email,
      role,
      password: hashedPassword,
      permissions: JSON.stringify(finalPermissions),
    },
  });

  await logAction({
    userId: session.user.id,
    action: "CREATE_USER",
    resource: "User",
    resourceId: newUser.id,
    details: { name, email, role, permissions: finalPermissions },
  }).catch(() => {});

  revalidatePath("/settings/users");
  revalidatePath("/", "layout");
  return { success: true, user: { id: newUser.id, name: newUser.name } };
}

/**
 * Update data pengguna (Hanya Admin dengan izin SETTINGS)
 */
export async function updateUserAction(
  id: string,
  data: {
    name: string;
    email: string;
    role: string;
    permissions?: string[];
  }
) {
  const { getPrisma } = require("@/lib/prisma");
  const prisma = getPrisma();
  const { revalidatePath } = require("next/cache");
  const { logAction } = require("@/lib/audit");

  const session = await requireUserManagerSession();
  const actorEmail = String(session.user.email || "").trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, permissions: true },
  });
  if (!existing) throw new Error("Data pegawai tidak ditemukan.");

  const existingEmail = String(existing.email || "").trim().toLowerCase();
  if (SUPER_ADMIN_EMAILS.includes(existingEmail) && !SUPER_ADMIN_EMAILS.includes(actorEmail)) {
    throw new Error("Hanya Super Admin utama yang dapat mengubah akun Super Admin.");
  }

  const name = String(data.name || "").trim();
  const email = String(data.email || "").trim().toLowerCase();
  const role = String(data.role || existing.role || "USER").trim().toUpperCase();

  if (!name) throw new Error("Nama pegawai wajib diisi.");
  if (!email || !email.includes("@")) throw new Error("Format email tidak valid.");

  const duplicate = await prisma.user.findFirst({
    where: {
      email: { equals: email, mode: "insensitive" },
      id: { not: id },
    },
    select: { id: true },
  });
  if (duplicate) {
    throw new Error("Email sudah digunakan oleh pegawai lain.");
  }

  const finalPermissions = sanitizePermissionsForEmail(email, data.permissions);
  if (session.user.id === id && !finalPermissions.includes("SETTINGS")) {
    throw new Error("Anda tidak dapat mencabut izin Pengaturan (SETTINGS) milik akun sendiri.");
  }
  if (session.user.id === id && role !== "ADMIN") {
    throw new Error("Anda tidak dapat menurunkan role ADMIN milik akun sendiri.");
  }

  await prisma.user.update({
    where: { id },
    data: {
      name,
      email,
      role,
      permissions: JSON.stringify(finalPermissions),
    },
  });

  invalidateUserPermissionsCache(id);

  await logAction({
    userId: session.user.id,
    action: "UPDATE_USER",
    resource: "User",
    resourceId: id,
    details: { name, email, role, permissions: finalPermissions },
  }).catch(() => {});

  revalidatePath("/settings/users");
  revalidatePath("/", "layout");
  return { success: true };
}

/**
 * Reset Password Pengguna (Hanya Admin dengan izin SETTINGS)
 */
export async function resetPasswordAction(id: string, newPassword: string) {
  const { getPrisma } = require("@/lib/prisma");
  const prisma = getPrisma();
  const bcrypt = require("bcryptjs");
  const { logAction } = require("@/lib/audit");

  const session = await requireUserManagerSession();
  const actorEmail = String(session.user.email || "").trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { id },
    select: { id: true, email: true, name: true },
  });
  if (!existing) throw new Error("Pengguna tidak ditemukan.");

  const existingEmail = String(existing.email || "").trim().toLowerCase();
  if (SUPER_ADMIN_EMAILS.includes(existingEmail) && !SUPER_ADMIN_EMAILS.includes(actorEmail)) {
    throw new Error("Hanya Super Admin utama yang dapat mereset password Super Admin.");
  }

  const cleanPass = String(newPassword || "").trim();
  if (cleanPass.length < 4) {
    throw new Error("Password baru minimal 4 karakter.");
  }

  const hashedPassword = await bcrypt.hash(cleanPass, 10);

  await prisma.user.update({
    where: { id },
    data: { password: hashedPassword },
  });

  invalidateUserPermissionsCache(id);

  await logAction({
    userId: session.user.id,
    action: "RESET_USER_PASSWORD",
    resource: "User",
    resourceId: id,
    details: { targetName: existing.name, targetEmail: existing.email },
  }).catch(() => {});

  return { success: true };
}

/**
 * Hapus Pengguna (Hanya Admin dengan izin SETTINGS)
 */
export async function deleteUserAction(id: string) {
  const { getPrisma } = require("@/lib/prisma");
  const prisma = getPrisma();
  const { revalidatePath } = require("next/cache");
  const { logAction } = require("@/lib/audit");

  const session = await requireUserManagerSession();

  if (session.user.id === id) {
    throw new Error("Gagal: Anda tidak bisa menghapus akun Anda sendiri.");
  }

  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true },
  });
  if (!target) throw new Error("Pengguna tidak ditemukan.");

  const targetEmail = String(target.email || "").trim().toLowerCase();
  if (SUPER_ADMIN_EMAILS.includes(targetEmail)) {
    throw new Error("Akun Super Admin utama tidak boleh dihapus.");
  }

  const userId = id;

  // Dissociate all references to avoid Prisma / PostgreSQL foreign key constraints
  await prisma.customer.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.financeTransaction.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.goodsReceipt.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.journalEntry.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.notification.updateMany({ where: { authorId: userId }, data: { authorId: null } });
  await prisma.product.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.purchaseRequest.updateMany({ where: { approvedById: userId }, data: { approvedById: null } });
  await prisma.purchaseRequest.updateMany({ where: { verifiedById: userId }, data: { verifiedById: null } });
  await prisma.purchaseRequest.updateMany({ where: { requestedById: userId }, data: { requestedById: session.user.id } });
  await prisma.purchaseReturn.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.salesDelivery.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.salesOrder.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.salesReturn.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.vendor.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  await prisma.auditLog.updateMany({ where: { userId }, data: { userId: null } });

  // Delete all nextauth accounts and sessions associated with the user
  await prisma.account.deleteMany({ where: { userId } });
  await prisma.session.deleteMany({ where: { userId } });

  // Now safely delete the user from database
  await prisma.user.delete({ where: { id: userId } });

  invalidateUserPermissionsCache(id);

  await logAction({
    userId: session.user.id,
    action: "DELETE_USER",
    resource: "User",
    resourceId: userId,
    details: { name: target.name, email: target.email },
  }).catch(() => {});

  revalidatePath("/settings/users");
  revalidatePath("/", "layout");
  return { success: true };
}
