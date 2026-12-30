import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { canManageUsers } from "@/lib/access";
import UsersDashboard from "./UsersDashboard";

export const metadata = {
  title: "Manajemen Karyawan | Kola Borasi ERP",
  description: "Kelola akun dan hak akses tim harian.",
};

export default async function UsersPage() {
  await headers();
  const session = (await getServerSession(getAuthOptions())) as any;
  if (!session) {
    redirect("/login");
  }
  if (!canManageUsers(session)) {
    redirect("/");
  }

  return (
    <div className="p-4 md:p-10">
      <UsersDashboard />
    </div>
  );
}
