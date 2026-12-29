export const dynamic = "force-dynamic";

import { queryAccountingReport } from "@/lib/queries/accounting";
import { AccountingDashboard } from "./AccountingDashboard";
import { canAccessAccountingReports, canViewBankBalances } from "@/lib/access";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export default async function AccountingPage() {
    await headers();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session) {
        redirect("/login");
    }
    if (!canAccessAccountingReports(session)) {
        redirect("/");
    }

    const canSeeBankBalances = canViewBankBalances(session);
    const now = new Date();
    const initialReport = await queryAccountingReport({
        mode: "MONTH",
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        maskBankAccounts: !canSeeBankBalances,
    });

    return <AccountingDashboard initialReport={initialReport} canViewBankBalances={canSeeBankBalances} />;
}
