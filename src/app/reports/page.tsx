import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";
import { ReportsDashboard } from "@/app/reports/ReportsDashboard";

export default async function ReportsPage() {
    await headers();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }

    const userRole = session?.user?.role || "USER";
    if (!hasModuleAccess(session, "REPORTS")) {
        redirect("/");
    }

    return <ReportsDashboard userRole={userRole} />;
}
