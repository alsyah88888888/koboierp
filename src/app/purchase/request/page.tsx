export const dynamic = "force-dynamic";

import { getPurchaseRequestsAction } from "@/actions/purchase";
import { PurchaseRequestDashboard } from "@/app/purchase/request/PurchaseRequestDashboard";
import { serializeDecimal } from "@/lib/utils";
import { getPrisma } from "@/lib/prisma";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";

export default async function PurchaseRequestPage() {
    // Calling headers() forces the page to be dynamic and skips prerendering during build
    await headers();
    const session = await getServerSession(getAuthOptions()) as any;
    if (!session) redirect("/login");
    if (!hasModuleAccess(session, "PURCHASE_REQUEST")) redirect("/");
    
    const prisma = getPrisma();
    const purchaseRequests = await getPurchaseRequestsAction();
    const coa = await prisma.financeAccount.findMany({
        orderBy: { code: 'asc' }
    }).catch(() => []);

    return (
        <PurchaseRequestDashboard
            purchaseRequests={serializeDecimal(purchaseRequests)}
            coa={serializeDecimal(coa)}
        />
    );
}
