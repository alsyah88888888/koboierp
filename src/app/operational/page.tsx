import { getPrisma } from "@/lib/prisma";
import { OperationalDashboard } from "./OperationalDashboard";
import { serializeDecimal } from "@/lib/utils";
import { NON_OPERATIONAL_FINANCE_CATEGORIES } from "@/lib/constants/finance";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";

export default async function OperationalPage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }
    if (!hasModuleAccess(session, "OPERATIONAL")) {
        redirect("/");
    }


    const [
        transactions,
        coa,
        deliveries,
        receipts
    ] = await Promise.all([
        prisma.financeTransaction.findMany({
            where: {
                category: { notIn: [...NON_OPERATIONAL_FINANCE_CATEGORIES] },
                ...(session?.user?.email === 'chici@kolaborasi.id' ? { salesPerson: 'BC' } : {})
            },
            take: 800,
            select: {
                id: true,
                transactionType: true,
                bank: true,
                date: true,
                referenceNumber: true,
                description: true,
                amount: true,
                category: true,
                salesPerson: true,
                invoiceNumber: true,
                receiptNumber: true,
                createdAt: true
            },
            orderBy: { date: 'desc' },
        }),
        prisma.financeAccount.findMany({
            select: { id: true, code: true, name: true, type: true },
            orderBy: { code: 'asc' }
        }),
        prisma.salesDelivery.findMany({
            where: { isVoid: false },
            take: 1200,
            select: {
                id: true,
                deliveryNumber: true,
                invoiceNumber: true,
                salesPerson: true,
                date: true,
                createdAt: true,
                isVoid: true,
                items: { select: { quantity: true, salesPrice: true } }
            },
            orderBy: { createdAt: 'desc' },
        }).then((rows) => rows.map((d: any) => {
            let totalQty = 0;
            let totalVal = 0;
            for (const it of d.items || []) {
                const q = Number(it.quantity || 0);
                totalQty += q;
                totalVal += q * Number(it.salesPrice || 0);
            }
            return {
                ...d,
                items: totalQty > 0 ? [{ quantity: totalQty, salesPrice: totalVal / totalQty }] : []
            };
        })).catch(() => []),
        prisma.goodsReceipt.findMany({
            where: { isVerified: true, isVoid: false },
            take: 1200,
            select: {
                id: true,
                receiptNumber: true,
                salesPerson: true,
                date: true,
                createdAt: true,
                isVoid: true,
                items: { select: { quantity: true, purchasePrice: true } }
            },
            orderBy: { createdAt: 'desc' },
        }).then((rows) => rows.map((r: any) => {
            let totalQty = 0;
            let totalVal = 0;
            for (const it of r.items || []) {
                const q = Number(it.quantity || 0);
                totalQty += q;
                totalVal += q * Number(it.purchasePrice || 0);
            }
            return {
                ...r,
                items: totalQty > 0 ? [{ quantity: totalQty, purchasePrice: totalVal / totalQty }] : []
            };
        })).catch(() => [])
    ]);

    // Fetch journals separately and merge to maintain relation data
    const transactionIds = transactions.map((t: any) => t.id);
    const journals = transactionIds.length > 0 ? await prisma.journalEntry.findMany({
        where: { transactionId: { in: transactionIds } },
        select: {
            id: true,
            transactionId: true,
            accountId: true,
            type: true,
            amount: true,
            account: { select: { id: true, code: true, name: true } }
        }
    }) : [];

    // Index journals by transactionId in O(N) instead of O(N*M) nested filter
    const journalsByTxId = new Map<string, any[]>();
    for (const j of journals) {
        if (!j.transactionId) continue;
        const arr = journalsByTxId.get(j.transactionId);
        if (arr) arr.push(j);
        else journalsByTxId.set(j.transactionId, [j]);
    }

    const transactionsWithJournals = transactions.map((t: any) => ({
        ...t,
        journals: journalsByTxId.get(t.id) || []
    }));

    // Serialize Decimal for client
    const serializedTransactions = serializeDecimal(transactionsWithJournals);
    const serializedCoa = serializeDecimal(coa);
    const serializedDeliveries = serializeDecimal(deliveries);
    const serializedReceipts = serializeDecimal(receipts);

    return (
        <OperationalDashboard
            transactions={serializedTransactions}
            coa={serializedCoa}
            initialDeliveries={serializedDeliveries}
            initialReceipts={serializedReceipts}
            userEmail={session?.user?.email || undefined}
        />
    );
}
