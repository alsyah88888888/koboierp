import { getPrisma } from "@/lib/prisma";
import { getBalanceSheet } from "@/modules/finance/finance.service";
import { FinanceDashboard } from "./FinanceDashboard";
import { serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export default async function FinancePage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }

    const userFilter = {};

    // Fetch all data in parallel with lean projections and safe bounds for fast SSR
    const [
        accounts,
        ledger,
        vendors,
        customers,
        pendingPurchases,
        pendingSales,
        unverifiedReceipts,
        pendingReturns,
        pendingSalesReturns,
        pendingPurchaseRequests,
        rawTransactions,
        settledPurchases,
        settledSales,
        totalPaidAPRes,
        totalPaidARRes,
        settledAPRaw,
        settledARRaw,
        currentMonthPaidAPRes,
        currentMonthPaidARRes,
        dueSoonAPRes,
        overdueARRes,
        bankMutations,
        arOverpaymentsRaw,
        apOverpaymentsRaw
    ] = await Promise.all([
        getBalanceSheet().catch(() => []),
        prisma.journalEntry.findMany({
            take: 500,
            orderBy: { date: 'desc' },
            select: {
                id: true,
                date: true,
                description: true,
                type: true,
                amount: true,
                accountId: true,
                transactionId: true,
                account: { select: { id: true, code: true, name: true, type: true } },
                transaction: { select: { id: true, bank: true, referenceNumber: true, category: true, transactionType: true } }
            }
        }).catch(() => []),
        prisma.vendor.findMany({
            orderBy: { balance: 'desc' },
            where: { balance: { not: 0 } },
            select: { id: true, name: true, balance: true, phone: true, email: true }
        }).catch(() => []),
        prisma.customer.findMany({
            orderBy: { balance: 'desc' },
            where: { balance: { not: 0 } },
            select: { id: true, name: true, balance: true, phone: true, email: true }
        }).catch(() => []),
        prisma.goodsReceipt.findMany({
            where: { isVoid: false, paymentStatus: { not: "PAID" } },
            orderBy: { createdAt: 'desc' },
            include: {
                items: {
                    select: {
                        id: true, productId: true, quantity: true, purchasePrice: true, discount: true, uom: true,
                        product: { select: { id: true, name: true, sku: true, uom: true } }
                    }
                },
                warehouse: { select: { id: true, name: true } }
            }
        }).catch(() => []),
        prisma.salesDelivery.findMany({
            where: { isVoid: false, paymentStatus: { not: "PAID" } },
            orderBy: { createdAt: 'desc' },
            include: {
                items: {
                    select: {
                        id: true, productId: true, quantity: true, salesPrice: true, discount: true, uom: true,
                        product: { select: { id: true, name: true, sku: true, uom: true } }
                    }
                },
                warehouse: { select: { id: true, name: true } },
                order: { select: { id: true, orderNumber: true, proformaNumber: true } }
            }
        }).catch(() => []),
        prisma.goodsReceipt.findMany({
            where: { isVerified: false, isVoid: false },
            include: {
                items: {
                    select: {
                        id: true, productId: true, quantity: true, purchasePrice: true, discount: true, uom: true,
                        product: { select: { id: true, name: true, sku: true, uom: true } }
                    }
                },
                warehouse: { select: { id: true, name: true } }
            },
            orderBy: { createdAt: 'desc' },
        }).catch(() => []),
        prisma.purchaseReturn.findMany({
            where: { status: 'PENDING', isVoid: false },
            include: {
                items: { select: { id: true, productId: true, quantity: true, reason: true, product: { select: { id: true, name: true, sku: true, uom: true } } } },
                receipt: { select: { id: true, receiptNumber: true, receivedFrom: true, taxRate: true } }
            },
            orderBy: { createdAt: 'desc' },
        }).catch(() => []),
        prisma.salesReturn.findMany({
            where: { status: 'PENDING', isVoid: false },
            include: {
                items: { select: { id: true, productId: true, quantity: true, reason: true, product: { select: { id: true, name: true, sku: true, uom: true } } } },
                delivery: { select: { id: true, deliveryNumber: true, invoiceNumber: true, buyerName: true, taxRate: true } }
            },
            orderBy: { createdAt: 'desc' },
        }).catch(() => []),
        prisma.purchaseRequest.findMany({
            where: { status: 'APPROVED_BY_ADMIN' },
            include: {
                items: true,
                requestedBy: { select: { id: true, name: true } },
                approvedBy: { select: { id: true, name: true } }
            },
            orderBy: { createdAt: 'desc' },
        }).catch(() => []),
        prisma.financeTransaction.findMany({
            where: userFilter,
            take: 500,
            orderBy: { date: 'desc' },
            include: {
                createdBy: { select: { id: true, name: true } }
            }
        }).catch(() => []),
        prisma.goodsReceipt.findMany({
            where: { isVoid: false, paymentStatus: "PAID" },
            take: 350,
            orderBy: { updatedAt: 'desc' },
            include: {
                items: {
                    select: {
                        id: true, productId: true, quantity: true, purchasePrice: true, discount: true, uom: true,
                        product: { select: { id: true, name: true, sku: true, uom: true } }
                    }
                },
                warehouse: { select: { id: true, name: true } },
                createdBy: { select: { name: true } }
            }
        }).catch(() => []),
        prisma.salesDelivery.findMany({
            where: { isVoid: false, paymentStatus: "PAID" },
            take: 350,
            orderBy: { updatedAt: 'desc' },
            include: {
                items: {
                    select: {
                        id: true, productId: true, quantity: true, salesPrice: true, discount: true, uom: true,
                        product: { select: { id: true, name: true, sku: true, uom: true } }
                    }
                },
                warehouse: { select: { id: true, name: true } },
                order: { select: { id: true, orderNumber: true, proformaNumber: true } },
                createdBy: { select: { name: true } }
            }
        }).catch(() => []),
        prisma.goodsReceipt.aggregate({
            where: { isVoid: false },
            _sum: { paidAmount: true }
        }).catch(() => ({ _sum: { paidAmount: 0 } })),
        prisma.salesDelivery.aggregate({
            where: { isVoid: false },
            _sum: { paidAmount: true }
        }).catch(() => ({ _sum: { paidAmount: 0 } })),
        prisma.goodsReceipt.findMany({
            where: { 
                isVoid: false, 
                paymentStatus: "PAID", 
                date: { gte: new Date(new Date().getFullYear(), new Date().getMonth() - 5, 1) } 
            },
            select: { date: true, paidAmount: true }
        }).catch(() => []),
        prisma.salesDelivery.findMany({
            where: { 
                isVoid: false, 
                paymentStatus: "PAID", 
                date: { gte: new Date(new Date().getFullYear(), new Date().getMonth() - 5, 1) } 
            },
            select: { date: true, paidAmount: true }
        }).catch(() => []),
        prisma.goodsReceipt.aggregate({
            where: { 
                isVoid: false, 
                date: { 
                    gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                    lt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)
                } 
            },
            _sum: { paidAmount: true }
        }).catch(() => ({ _sum: { paidAmount: 0 } })),
        prisma.salesDelivery.aggregate({
            where: { 
                isVoid: false, 
                date: { 
                    gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                    lt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)
                } 
            },
            _sum: { paidAmount: true }
        }).catch(() => ({ _sum: { paidAmount: 0 } })),
        prisma.goodsReceipt.aggregate({
            where: { 
                isVoid: false, 
                paymentStatus: { not: "PAID" },
                date: { lt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) }
            },
            _sum: { grandTotal: true, paidAmount: true }
        }).catch(() => ({ _sum: { grandTotal: 0, paidAmount: 0 } })),
        prisma.salesDelivery.aggregate({
            where: { 
                isVoid: false, 
                paymentStatus: { not: "PAID" },
                date: { lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }
            },
            _sum: { grandTotal: true, paidAmount: true }
        }).catch(() => ({ _sum: { grandTotal: 0, paidAmount: 0 } })),
        prisma.bankMutation.findMany({
            take: 300,
            include: {
                financeTransaction: { select: { id: true, description: true, amount: true, date: true, referenceNumber: true } }
            },
            orderBy: { date: 'desc' },
        }).catch(() => []),
        prisma.$queryRaw`
            SELECT
                COALESCE("invoiceNumber", "deliveryNumber") as ref,
                MAX("buyerName") as partner,
                MAX("id") as id,
                MAX("updatedAt") as "updatedAt",
                MAX("date") as date,
                SUM("grandTotal") as "grandTotal",
                SUM("paidAmount") as "paidAmount",
                (SUM("paidAmount") - SUM("grandTotal")) as overpayment
            FROM "SalesDelivery"
            WHERE "isVoid" = false
            GROUP BY COALESCE("invoiceNumber", "deliveryNumber")
            HAVING SUM("paidAmount") > SUM("grandTotal") AND (SUM("paidAmount") - SUM("grandTotal")) >= 10
            ORDER BY MAX("updatedAt") DESC
        `.catch(() => []),
        prisma.$queryRaw`
            SELECT
                "receiptNumber" as ref,
                "receivedFrom" as partner,
                "id" as id,
                "updatedAt" as "updatedAt",
                "date" as date,
                "grandTotal" as "grandTotal",
                "paidAmount" as "paidAmount",
                ("paidAmount" - "grandTotal") as overpayment
            FROM "GoodsReceipt"
            WHERE "isVoid" = false AND "paidAmount" > "grandTotal" AND ("paidAmount" - "grandTotal") >= 10
            ORDER BY "updatedAt" DESC
        `.catch(() => [])
    ]);

    // Derive lean journalsByTxId in O(N) without duplicating full transaction objects inside each journal
    const journalsByTxId = new Map<string, any[]>();
    for (const j of (ledger || [])) {
        if (j.transactionId) {
            const leanJournal = {
                id: j.id,
                accountId: j.accountId,
                type: j.type,
                amount: j.amount,
                account: j.account ? { code: j.account.code, name: j.account.name } : null
            };
            const arr = journalsByTxId.get(j.transactionId);
            if (arr) arr.push(leanJournal);
            else journalsByTxId.set(j.transactionId, [leanJournal]);
        }
    }

    const transactions = rawTransactions.map((t: any) => ({
        ...t,
        journals: journalsByTxId.get(t.id) || []
    }));

    // Helper to calculate total safely without NaN
    const calculateTotal = (grandTotal: any, items: any[], priceField: string) => {
        const gt = Number(grandTotal || 0);
        if (gt > 0) return gt;
        return (items || []).reduce((sum: number, i: any) => {
            const qty = Number(i.quantity || 0);
            const price = Number(i[priceField] || 0);
            const disc = Number(i.discount || 0);
            const line = (qty * price) - disc;
            return sum + (isNaN(line) ? 0 : line);
        }, 0);
    };

    // Helper to group sales by invoice number to avoid duplicates
    const groupSalesByInvoice = (salesArray: any[]) => {
        const grouped = new Map<string, any>();
        for (const s of salesArray) {
            const key = s.invoiceNumber || s.deliveryNumber; 
            if (!grouped.has(key)) {
                grouped.set(key, {
                    ...s,
                    id: `GROUP_${key}`,
                    realDeliveryNumber: s.deliveryNumber,
                    deliveryNumber: key, 
                    subtotal: 0,
                    totalDiscount: 0,
                    taxAmount: 0,
                    grandTotal: 0,
                    paidAmount: 0,
                    total: 0,
                    isGrouped: true,
                    groupedIds: []
                });
            }
            const g = grouped.get(key);
            g.subtotal += Number(s.subtotal || 0);
            g.totalDiscount += Number(s.totalDiscount || 0);
            g.taxAmount += Number(s.taxAmount || 0);
            g.grandTotal += Number(s.grandTotal || 0);
            g.paidAmount += Number(s.paidAmount || 0);
            g.total += Number(s.total || 0);
            g.groupedIds.push(s.id);
            if (s.paymentStatus !== 'PAID') {
                g.allPaid = false;
            }
        }
        
        return Array.from(grouped.values()).map(g => {
            if (g.allPaid !== false || (g.paidAmount >= g.total && g.total > 0)) {
                g.paymentStatus = 'PAID';
            } else if (g.paidAmount > 0) {
                g.paymentStatus = 'PARTIAL';
            } else {
                g.paymentStatus = 'PENDING';
            }
            return g;
        });
    };

    // Serialize and transform
    const serializedLedger = serializeDecimal(ledger || []);
    const serializedVendors = serializeDecimal(vendors || []);
    const serializedCustomers = serializeDecimal(customers || []);

    const serializedPurchases = serializeDecimal(pendingPurchases || []).map((p: any) => ({
        ...p,
        total: calculateTotal(p.grandTotal, p.items, 'purchasePrice')
    }));

    const serializedSales = groupSalesByInvoice(serializeDecimal(pendingSales || []).map((s: any) => ({
        ...s,
        total: calculateTotal(s.grandTotal, s.items, 'salesPrice')
    })));

    const serializedUnverifiedReceipts = serializeDecimal(unverifiedReceipts || []);
    const serializedPendingReturns = serializeDecimal(pendingReturns || []);
    const serializedPendingSalesReturns = serializeDecimal(pendingSalesReturns || []);
    const serializedPendingPurchaseRequests = serializeDecimal(pendingPurchaseRequests || []);
    const serializedTransactions = serializeDecimal(transactions || []);
    const serializedSettledPurchases = serializeDecimal(settledPurchases || []).map((p: any) => ({
        ...p,
        total: calculateTotal(p.grandTotal, p.items, 'purchasePrice')
    }));
    const serializedSettledSales = groupSalesByInvoice(serializeDecimal(settledSales || []).map((s: any) => ({
        ...s,
        total: calculateTotal(s.grandTotal, s.items, 'salesPrice')
    })));
    const serializedBankMutations = serializeDecimal(bankMutations || []);
    const serializedOverpayments = [
        ...((arOverpaymentsRaw as any[]) || []).map((r: any) => ({
            id: String(r.id),
            type: "SALE" as const,
            ref: String(r.ref || "-"),
            partner: String(r.partner || "-"),
            date: r.date ? new Date(r.date).toISOString() : null,
            updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
            grandTotal: Math.round(Number(r.grandTotal || 0)),
            paidAmount: Math.round(Number(r.paidAmount || 0)),
            overpayment: Math.round(Number(r.overpayment || 0)),
        })),
        ...((apOverpaymentsRaw as any[]) || []).map((r: any) => ({
            id: String(r.id),
            type: "PURCHASE" as const,
            ref: String(r.ref || "-"),
            partner: String(r.partner || "-"),
            date: r.date ? new Date(r.date).toISOString() : null,
            updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
            grandTotal: Math.round(Number(r.grandTotal || 0)),
            paidAmount: Math.round(Number(r.paidAmount || 0)),
            overpayment: Math.round(Number(r.overpayment || 0)),
        })),
    ].sort((a, b) => new Date(b.updatedAt || b.date || 0).getTime() - new Date(a.updatedAt || a.date || 0).getTime());

    // Process Monthly Stats
    const monthlyStats = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setMonth(d.getMonth() - i);
        const m = d.getMonth();
        const y = d.getFullYear();
        const label = d.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });

        const apSum = settledAPRaw
            .filter((p: any) => p.date && new Date(p.date).getMonth() === m && new Date(p.date).getFullYear() === y)
            .reduce((sum: number, p: any) => sum + Number(p.paidAmount || 0), 0);

        const arSum = settledARRaw
            .filter((s: any) => s.date && new Date(s.date).getMonth() === m && new Date(s.date).getFullYear() === y)
            .reduce((sum: number, s: any) => sum + Number(s.paidAmount || 0), 0);

        monthlyStats.push({ label, ap: apSum, ar: arSum });
    }

    return (
        <FinanceDashboard
            accounts={accounts}
            ledger={serializedLedger}
            vendors={serializedVendors}
            customers={serializedCustomers}
            pendingPurchases={serializedPurchases}
            pendingSales={serializedSales}
            unverifiedReceipts={serializedUnverifiedReceipts}
            pendingReturns={serializedPendingReturns}
            pendingSalesReturns={serializedPendingSalesReturns}
            pendingPurchaseRequests={serializedPendingPurchaseRequests}
            transactions={serializedTransactions}
            settledPurchases={serializedSettledPurchases}
            settledSales={serializedSettledSales}
            totalPaidAP={Number(totalPaidAPRes?._sum?.paidAmount || 0)}
            totalPaidAR={Number(totalPaidARRes?._sum?.paidAmount || 0)}
            currentMonthPaidAP={Number(currentMonthPaidAPRes?._sum?.paidAmount || 0)}
            currentMonthPaidAR={Number(currentMonthPaidARRes?._sum?.paidAmount || 0)}
            dueSoonAP={Number(dueSoonAPRes?._sum?.grandTotal || 0) - Number(dueSoonAPRes?._sum?.paidAmount || 0)}
            overdueAR={Number(overdueARRes?._sum?.grandTotal || 0) - Number(overdueARRes?._sum?.paidAmount || 0)}
            monthlyStats={monthlyStats}
            bankMutations={serializedBankMutations}
            overpayments={serializedOverpayments}
        />
    );
}
