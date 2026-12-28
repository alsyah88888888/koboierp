import { fixReceiptPrefixMigrationAction } from "@/actions/system";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export async function GET() {
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session || session?.user?.role?.toUpperCase() !== "ADMIN") {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        const result = await fixReceiptPrefixMigrationAction();
        return NextResponse.json(result);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
