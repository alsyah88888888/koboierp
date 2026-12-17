import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { queryPurchaseData } from "@/lib/queries/sales-purchase";

export async function GET(req: NextRequest) {
    const session = await getServerSession(getAuthOptions());
    if (!session) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = req.nextUrl;
    const monthParam = searchParams.get("month");
    const yearParam = searchParams.get("year");
    const dateParam = searchParams.get("date") || undefined;
    const searchParam = searchParams.get("search") || undefined;
    const allPeriods = searchParams.get("allPeriods") === "1";

    const data = await queryPurchaseData({
        month: monthParam ? Number(monthParam) : undefined,
        year: yearParam ? Number(yearParam) : undefined,
        date: dateParam,
        search: searchParam,
        allPeriods,
    });

    return NextResponse.json(data);
}
