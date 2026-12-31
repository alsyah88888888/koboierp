"use server";

import { revalidatePath } from "next/cache";
import { serializeDecimal } from "@/lib/utils";
import { getPrisma } from "@/lib/prisma";
import { getAuthOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { getDashboardSummaryService } from "@/lib/services/system-service";
import { hasModuleAccess, SUPER_ADMIN_EMAILS } from "@/lib/access";

async function requireSettingsAuth() {
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id || !hasModuleAccess(session, "SETTINGS")) {
        throw new Error("Unauthorized: Memerlukan izin Pengaturan (SETTINGS).");
    }
    return session;
}

/**
 * DASHBOARD & ANALYTICS: Summary Stats
 */
export async function getDashboardSummaryAction(month?: number, year?: number) {
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const isAdmin = session.user.role?.toUpperCase() === "ADMIN";
    try {
        return await getDashboardSummaryService(session.user.id, session.user.prefix || "", isAdmin, month, year);
    } catch (e) {
        console.error("Dashboard Service Error:", e);
        return { totalRevenue: 0, nettMarginSales: 0, nettMarginBC: 0, nettMarginPF: 0, cashBalance: 0, totalHutang: 0, totalPiutang: 0, lowStockCount: 0, activeOrdersToday: 0, weeklyStats: [] };
    }
}

async function getWeeklyStats(userFilter: any = {}) {
    const prisma = getPrisma();
    const last7Days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        d.setHours(0, 0, 0, 0);
        last7Days.push(d);
    }

    const sales = await prisma.salesDelivery.findMany({
        where: { ...userFilter, date: { gte: last7Days[0] } },
        select: { date: true, grandTotal: true }
    });

    const purchases = await prisma.goodsReceipt.findMany({
        where: { ...userFilter, date: { gte: last7Days[0] } },
        select: { date: true, subtotal: true }
    });

    return last7Days.map(date => {
        const nextDay = new Date(date);
        nextDay.setDate(nextDay.getDate() + 1);

        const daySales = sales
            .filter((s: any) => s.date >= date && s.date < nextDay)
            .reduce((sum: number, s: any) => sum + Number(s.grandTotal || 0), 0);

        const dayPurchases = purchases
            .filter((p: any) => p.date && p.date >= date && p.date < nextDay)
            .reduce((sum: number, r: any) => sum + Number(r.subtotal || 0), 0);

        return {
            name: date.toLocaleDateString('en-US', { weekday: 'short' }),
            sales: daySales,
            purchases: dayPurchases
        };
    });
}

/**
 * SYSTEM: Settings
 */
export async function getSystemSettingsAction() {
    const prisma = getPrisma();
    let settings;
    try {
        settings = await prisma.systemSetting.findUnique({ where: { id: "global" } });
    } catch (e) {
        const results = await prisma.$queryRaw<any[]>`SELECT * FROM SystemSetting WHERE id = 'global' LIMIT 1`;
        if (results && results.length > 0) settings = results[0];
    }

    const [productCount, vendorCount, customerCount, warehouseCount] = await Promise.all([
        prisma.product.count(),
        prisma.vendor.count(),
        prisma.customer.count(),
        prisma.warehouse.count(),
    ]);

    const { serializeDecimal } = await import("@/lib/utils");
    return serializeDecimal({
        settings: settings || {
            companyName: "PT. Kola Borasi Indonesia",
            address: "Jl. Arjuna IV Green Kartika Residence Blok EE NO.2, CIBINONG, KAB. BOGOR",
            taxId: "01.234.567.8-012.000",
            website: "www.kolaborasiindonesia.com",
            initialCapital: 0
        },
        counts: { product: productCount, vendor: vendorCount, customer: customerCount, warehouse: warehouseCount }
    });
}
export async function updateSystemSettingsAction(data: any) {
    await requireSettingsAuth();
    const prisma = getPrisma();
    try {
        await prisma.systemSetting.upsert({
            where: { id: "global" },
            update: data,
            create: { id: "global", ...data }
        });
    } catch (e) {
        await prisma.$executeRaw`
            INSERT INTO SystemSetting (id, companyName, address, taxId, website, updatedAt)
            VALUES ('global', ${data.companyName}, ${data.address}, ${data.taxId}, ${data.website}, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET companyName = excluded.companyName, address = excluded.address, taxId = excluded.taxId, website = excluded.website, updatedAt = CURRENT_TIMESTAMP
        `;
    }

    revalidatePath("/settings");
    return { success: true };
}

/**
 * SYSTEM: Set Opening Balance / Modal Awal
 * Menyimpan modal awal (kas/bank) sebelum go-live ke SystemSetting.
 */
export async function setOpeningBalanceAction(data: { amount: number }) {
    await requireSettingsAuth();

    const prisma = getPrisma();
    const amount = Number(data.amount) || 0;

    try {
        await prisma.systemSetting.upsert({
            where: { id: "global" },
            update: { initialCapital: amount },
            create: {
                id: "global",
                companyName: "PT. Kola Borasi Indonesia",
                address: "Jl. Arjuna IV Green Kartika Residence Blok EE NO.2, CIBINONG, KAB. BOGOR - JAWA BARAT, 16911",
                taxId: "01.234.567.8-012.000",
                website: "www.kolaborasiindonesia.com",
                initialCapital: amount
            }
        });
    } catch (e) {
        // Fallback for environments without Decimal support in upsert
        await prisma.$executeRaw`
            INSERT INTO "SystemSetting" (id, "companyName", address, "taxId", website, "initialCapital", "updatedAt")
            VALUES ('global', 'PT. Kola Borasi Indonesia', 'Jl. Arjuna IV', '01.234.567.8-012.000', 'www.kolaborasiindonesia.com', ${amount}, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET "initialCapital" = ${amount}, "updatedAt" = CURRENT_TIMESTAMP
        `;
    }

    revalidatePath("/settings");
    revalidatePath("/reports");
    return { success: true };
}

/**
 * SYSTEM: Database Wipe
 */
export async function wipeDatabaseAction() {
    const session = await requireSettingsAuth();
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!SUPER_ADMIN_EMAILS.includes(email)) {
        throw new Error("Unauthorized: Hanya Super Admin utama yang diizinkan mereset database.");
    }
    const prisma = getPrisma();
    return await prisma.$transaction(async (tx: any) => {
        await tx.notificationRead.deleteMany();
        await tx.notification.deleteMany();
        await tx.journalEntry.deleteMany();
        await tx.financeTransaction.deleteMany();
        await tx.purchaseReturnItem.deleteMany();
        await tx.purchaseReturn.deleteMany();
        await tx.goodsReceiptVerification.deleteMany();
        await tx.goodsReceiptItem.deleteMany();
        await tx.goodsReceipt.deleteMany();
        await tx.salesReturnItem.deleteMany();
        await tx.salesReturn.deleteMany();
        await tx.salesDeliveryItem.deleteMany();
        await tx.salesDelivery.deleteMany();
        await tx.purchaseOrderItem.deleteMany();
        await tx.purchaseOrder.deleteMany();
        await tx.purchaseRequestItem.deleteMany();
        await tx.purchaseRequest.deleteMany();
        await tx.stockMovement.deleteMany();
        await tx.stock.deleteMany();
        await tx.vendor.updateMany({ data: { balance: 0 } });
        await tx.customer.updateMany({ data: { balance: 0 } });
        revalidatePath("/");
        return { success: true };
    });
}

/**
 * SYSTEM: Notifications
 */
export async function createNotificationAction(data: { title: string; message: string; type?: string }) {
    const session = await requireSettingsAuth();
    const prisma = getPrisma();
    const notification = await prisma.notification.create({
        data: { ...data, type: data.type || "broadcast", authorId: session.user.id }
    });
    revalidatePath("/");
    return { success: true, notification };
}

export async function getNotificationsAction() {
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) return [];
    return await prisma.notification.findMany({
        where: { NOT: { reads: { some: { userId: session.user.id } } } },
        orderBy: { createdAt: 'desc' },
        take: 20
    });
}

export async function markNotificationAsReadAction(notificationId: string) {
    const prisma = getPrisma();
    const session = (await getServerSession(getAuthOptions())) as any;
    
    await prisma.$transaction(async (tx: any) => {
        await tx.notificationRead.upsert({
            where: { notificationId_userId: { notificationId, userId: session.user.id } },
            update: {},
            create: { notificationId, userId: session.user.id }
        });
    });
    revalidatePath("/");
    return { success: true };
}

/**
 * SYSTEM: Reports
 */
export async function getDailyReportAction() {
    const prisma = getPrisma();
    const session = (await getServerSession(getAuthOptions())) as any;
    const isAdmin = session?.user?.role?.toUpperCase() === "ADMIN";
    const userFilter = isAdmin ? {} : { createdById: session?.user?.id };
    const todayWibStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const [wibY, wibM, wibD] = todayWibStr.split("-").map(Number);
    const today = new Date(Date.UTC(wibY, wibM - 1, wibD, 0, 0, 0, 0) - 7 * 60 * 60 * 1000);
    const tomorrow = new Date(Date.UTC(wibY, wibM - 1, wibD, 23, 59, 59, 999) - 7 * 60 * 60 * 1000);

    const [sales, purchases, operational, requests] = await Promise.all([
        prisma.salesDelivery.findMany({
            where: { ...userFilter, createdAt: { gte: today, lte: tomorrow } },
            include: { 
                createdBy: { select: { name: true } },
                items: { include: { product: true } },
                warehouse: { select: { name: true } }
            },
            orderBy: { createdAt: 'desc' }
        }),
        prisma.goodsReceipt.findMany({
            where: { ...userFilter, createdAt: { gte: today, lte: tomorrow } },
            include: { 
                createdBy: { select: { name: true } },
                warehouse: { select: { name: true } },
                items: { include: { product: true } }
            },
            orderBy: { createdAt: 'desc' }
        }),
        prisma.financeTransaction.findMany({
            where: require("@/lib/constants/finance").buildOperationalFinanceWhere({
                ...userFilter,
                createdAt: { gte: today, lte: tomorrow }
            }),
            include: { createdBy: { select: { name: true } } },
            orderBy: { createdAt: 'desc' }
        }),
        prisma.purchaseRequest.findMany({
            where: { 
                ...(isAdmin ? {} : { requestedById: session?.user?.id }), 
                createdAt: { gte: today, lte: tomorrow } 
            },
            include: { requestedBy: { select: { name: true } }, items: true },
            orderBy: { createdAt: 'desc' }
        })
    ]);

    return serializeDecimal({ sales, purchases, operational, requests });
}

/**
 * MIGRATION: Fix Receipt Prefix
 */
export async function fixReceiptPrefixMigrationAction() {
    await requireSettingsAuth();
    const prisma = getPrisma();
    try {
        const allReceipts = await prisma.goodsReceipt.findMany({
            where: { receiptNumber: { contains: "KB-LPB-" } },
            include: { items: true }
        });

        let fixedCount = 0;
        for (const receipt of allReceipts) {
            const hasTax = (Number(receipt.taxRate) || 0) > 0;
            const hasItemDiscount = receipt.items.some((item: any) => (Number(item.discount) || 0) > 0);
            const hasTotalDiscount = (Number(receipt.totalDiscount) || 0) > 0;

            if (hasTax || hasItemDiscount || hasTotalDiscount) {
                const newNumber = receipt.receiptNumber.replace("KB-LPB-", "KB-LPBD-");
                const existing = await prisma.goodsReceipt.findFirst({ where: { receiptNumber: newNumber } });
                if (!existing) {
                    await prisma.goodsReceipt.update({ where: { id: receipt.id }, data: { receiptNumber: newNumber } });
                    fixedCount++;
                }
            }
        }
        revalidatePath("/purchase");
        return { success: true, fixedCount };
    } catch (error: any) {
        throw new Error("Gagal menjalankan migrasi prefix: " + error.message);
    }
}

export async function deleteNotificationAction(id: string) {
    await requireSettingsAuth();
    const prisma = getPrisma();

    await prisma.notification.delete({ where: { id } });
    revalidatePath("/");
    return { success: true };
}

