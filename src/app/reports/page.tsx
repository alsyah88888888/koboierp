import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { ReportsDashboard } from "@/app/reports/ReportsDashboard";

export default async function ReportsPage() {
    await headers();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }

    const userRole = session?.user?.role || "USER";
    const userEmail = String(session?.user?.email || "").trim().toLowerCase();
    const userPermissions: string[] = session?.user?.permissions || [];
    
    // Only ADMIN, FINANCE, users with REPORTS permission, or specific users can access reports
    const isAllowedRole = ["ADMIN", "FINANCE", "WAREHOUSE"].includes(userRole.toUpperCase());
    const hasReportsPerm = userPermissions.includes("REPORTS");
    const allowedEmails = [
        "fatiatunisia@kolaborasi.id", // Fatia
        "andi@kolaborasi.id", // Andi
        "andisetiandi@kolaborasi.id", // Andi
        "dwirismawan@kolaborasi.id", // Dwi
        "kusmawani@kolaborasi.id" // Kusumawani
    ];
    const isAllowedEmail = allowedEmails.includes(userEmail);

    if (!isAllowedRole && !hasReportsPerm && !isAllowedEmail) {
        redirect("/");
    }

    return <ReportsDashboard userRole={userRole} />;
}
