import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { canAccessAccountingReports, canViewBankBalances } from "@/lib/access";
import { queryAccountingReport } from "@/lib/queries/accounting";

export async function GET(req: NextRequest) {
    const session = await getServerSession(getAuthOptions());
    if (!session) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canAccessAccountingReports(session)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = req.nextUrl;
    const mode = searchParams.get("mode") === "YEAR" ? "YEAR" : "MONTH";
    const monthParam = searchParams.get("month");
    const yearParam = searchParams.get("year");
    const accountId = searchParams.get("accountId") || undefined;
    const search = searchParams.get("search") || undefined;
    const canSeeBankBalances = canViewBankBalances(session);

    const data = await queryAccountingReport({
        mode,
        month: monthParam ? Number(monthParam) : undefined,
        year: yearParam ? Number(yearParam) : undefined,
        accountId,
        search,
        maskBankAccounts: !canSeeBankBalances,
    });

    return NextResponse.json(data);
}
