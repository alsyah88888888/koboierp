import { NextResponse } from "next/server";
import { getMonthlyClosingReportService } from "@/lib/services/report-service";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export async function GET() {
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session || session?.user?.role?.toUpperCase() !== "ADMIN") {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        console.log("API TEST: Fetching January 2026 Report...");
        const data = await getMonthlyClosingReportService(1, 2026);
        return NextResponse.json(data);
    } catch (err: any) {
        return NextResponse.json({ error: err.message });
    }
}
