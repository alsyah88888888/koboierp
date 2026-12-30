import { getPrisma } from "@/lib/prisma";
import { getBalanceSheet } from "@/modules/finance/finance.service";
import { FinanceDashboard } from "./FinanceDashboard";
import { canAccessFinanceModule, canViewBankBalances } from "@/lib/access";
import BankBalancePanel from "@/components/BankBalancePanel";
import { serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export default async function FinancePage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }
    if (!canAccessFinanceModule(session)) {
        redirect("/");
    }
    const canSeeBankBalances = canViewBankBalances(session);

    const prisma = getPrisma();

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
        apOverpaymentsRaw,
        overpaymentBankMapRaw,
        standaloneDepositsRaw,
        standaloneDepositUsagesRaw,
        overpaymentAuditLogsRaw,
        overpaymentJournalsRaw,
        allCustomerNamesRaw,
        allVendorNamesRaw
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
                paidAmount: { gt: 0 },
                date: { gte: new Date(new Date().getFullYear(), new Date().getMonth() - 5, 1) } 
            },
            select: { date: true, paidAmount: true }
        }).catch(() => []),
        prisma.salesDelivery.findMany({
            where: { 
                isVoid: false, 
                paidAmount: { gt: 0 },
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
            take: 1000,
            include: {
                financeTransaction: { select: { id: true, description: true, amount: true, date: true, referenceNumber: true } }
            },
            orderBy: { date: 'desc' },
        }).catch(() => []),
        prisma.$queryRaw`
            SELECT
                COALESCE("invoiceNumber", "deliveryNumber") as ref,
                ARRAY_AGG(DISTINCT "deliveryNumber") as "deliveryNumbers",
                ARRAY_AGG("id") as "ids",
                MAX("buyerName") as partner,
                MAX("id") as id,
                MAX("updatedAt") as "updatedAt",
                MAX("date") as date,
                SUM("grandTotal") as "grandTotal",
                SUM("paidAmount") as "paidAmount",
                (SUM("paidAmount") - SUM("grandTotal")) as overpayment
            FROM "SalesDelivery"
            WHERE "isVoid" = false AND "paidAmount" > "grandTotal"
            GROUP BY COALESCE("invoiceNumber", "deliveryNumber")
            HAVING (SUM("paidAmount") - SUM("grandTotal")) >= 10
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
        `.catch(() => []),
        prisma.$queryRaw`
            WITH needed_refs AS (
                SELECT "deliveryNumber" as ref FROM "SalesDelivery" WHERE "isVoid" = false AND ("paymentStatus" = 'PAID' OR "paidAmount" > 0)
                UNION
                SELECT "invoiceNumber" as ref FROM "SalesDelivery" WHERE "isVoid" = false AND ("paymentStatus" = 'PAID' OR "paidAmount" > 0) AND "invoiceNumber" IS NOT NULL
                UNION
                SELECT "receiptNumber" as ref FROM "GoodsReceipt" WHERE "isVoid" = false AND ("paymentStatus" = 'PAID' OR "paidAmount" > 0)
            )
            SELECT DISTINCT ON (j.doc_ref)
                j.doc_ref as "docRef",
                j."bankCode",
                j."bankName",
                j."postingDate",
                j."verifiedByName"
            FROM (
                SELECT
                    fa."code" as "bankCode",
                    fa."name" as "bankName",
                    je."date" as "postingDate",
                    u."name" as "verifiedByName",
                    substring(je."description" FROM '(SJ-[A-Za-z0-9-]+|KB-[A-Za-z0-9-]+)') as doc_ref,
                    CASE WHEN fa."code" IN ('101', '102', '103', '106', '107', '108', '109', '110') THEN 0 ELSE 1 END as priority
                FROM "JournalEntry" je
                JOIN "FinanceAccount" fa ON fa."id" = je."accountId"
                LEFT JOIN "User" u ON u."id" = je."createdById"
                WHERE fa."code" IN ('101', '102', '103', '106', '107', '108', '109', '110', '205', '111')
                  AND (
                      je."description" ILIKE '%Pelunasan%'
                      OR je."description" ILIKE '%Terima DP%'
                      OR je."description" ILIKE '%Penjualan Tunai%'
                      OR je."description" ILIKE '%Pembayaran%'
                      OR je."description" ILIKE '%Pembelian Tunai%'
                      OR je."description" ILIKE '%Kelebihan Bayar%'
                      OR je."description" ILIKE '%Kas Bank%'
                  )
            ) j
            JOIN needed_refs nr ON nr.ref = j.doc_ref
            ORDER BY j.doc_ref, j.priority ASC, j."postingDate" DESC
        `.catch(() => []),
        prisma.financeTransaction.findMany({
            where: { category: { in: ["DEPOSIT_AR", "DEPOSIT_AP"] } },
            include: {
                journals: {
                    select: {
                        amount: true,
                        type: true,
                        account: { select: { code: true, name: true } }
                    }
                }
            },
            orderBy: { date: "desc" }
        }).catch(() => []),
        prisma.journalEntry.findMany({
            where: {
                account: { code: { in: ["205", "111"] } },
                description: { contains: "(dari KB-DP" }
            },
            select: {
                type: true,
                amount: true,
                description: true,
                account: { select: { code: true } }
            }
        }).catch(() => []),
        prisma.auditLog.findMany({
            where: {
                action: {
                    in: [
                        "CREATE_PARTNER_DEPOSIT",
                        "APPLY_OVERPAYMENT",
                        "EDIT_SETTLED_PAYMENT",
                        "VOID_SETTLED_PAYMENT",
                        "DELETE_PARTNER_DEPOSIT",
                        "DELETE_FINANCE_TRANSACTION"
                    ]
                }
            },
            orderBy: { createdAt: "desc" },
            take: 150,
            include: { user: { select: { name: true, role: true } } }
        }).catch(() => []),
        prisma.journalEntry.findMany({
            where: {
                account: { code: { in: ["205", "111"] } }
            },
            orderBy: [{ date: "desc" }, { id: "desc" }],
            take: 150,
            select: {
                id: true,
                date: true,
                description: true,
                type: true,
                amount: true,
                account: { select: { code: true, name: true } }
            }
        }).catch(() => []),
        prisma.customer.findMany({
            orderBy: { name: "asc" },
            select: { id: true, name: true }
        }).catch(() => []),
        prisma.vendor.findMany({
            orderBy: { name: "asc" },
            select: { id: true, name: true }
        }).catch(() => [])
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
                    deliveryNumbers: [],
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
            if (s.deliveryNumber && !g.deliveryNumbers.includes(s.deliveryNumber)) {
                g.deliveryNumbers.push(s.deliveryNumber);
            }
            if (s.updatedAt && (!g.updatedAt || new Date(s.updatedAt).getTime() > new Date(g.updatedAt).getTime())) {
                g.updatedAt = s.updatedAt;
            }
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
    const overpaymentBankByRef = new Map<string, { bankCode: string; bankName: string; postingDate: string | null; verifiedByName: string | null }>();
    for (const row of ((overpaymentBankMapRaw as any[]) || [])) {
        if (row?.docRef) {
            overpaymentBankByRef.set(String(row.docRef), {
                bankCode: String(row.bankCode || ""),
                bankName: String(row.bankName || ""),
                postingDate: row.postingDate ? new Date(row.postingDate).toISOString() : null,
                verifiedByName: row.verifiedByName ? String(row.verifiedByName) : null
            });
        }
    }
    const serializedSettledPurchases = serializeDecimal(settledPurchases || []).map((p: any) => {
        const hit = p.receiptNumber ? overpaymentBankByRef.get(String(p.receiptNumber)) : undefined;
        return {
            ...p,
            total: calculateTotal(p.grandTotal, p.items, 'purchasePrice'),
            postingDate: hit?.postingDate || p.updatedAt || p.date || null,
            bankCode: hit?.bankCode || null,
            bankName: hit?.bankName || null,
            bankAccount: hit?.bankName ? `${hit.bankName} (${hit.bankCode})` : "-",
            paymentVerifiedBy: hit?.verifiedByName || p.verifiedBy || p.createdBy?.name || "Finance"
        };
    });
    const serializedSettledSales = groupSalesByInvoice(serializeDecimal(settledSales || []).map((s: any) => ({
        ...s,
        total: calculateTotal(s.grandTotal, s.items, 'salesPrice')
    }))).map((g: any) => {
        const keys = [g.deliveryNumber, g.realDeliveryNumber, ...(Array.isArray(g.deliveryNumbers) ? g.deliveryNumbers : [])].filter(Boolean).map(String);
        const hit = keys.map(k => overpaymentBankByRef.get(k)).find(Boolean);
        return {
            ...g,
            postingDate: hit?.postingDate || g.updatedAt || g.date || null,
            bankCode: hit?.bankCode || null,
            bankName: hit?.bankName || null,
            bankAccount: hit?.bankName ? `${hit.bankName} (${hit.bankCode})` : "-",
            paymentVerifiedBy: hit?.verifiedByName || g.createdBy?.name || "Finance"
        };
    });
    const serializedBankMutations = serializeDecimal(bankMutations || []);

    const serializedOverpayments = [
        ...((arOverpaymentsRaw as any[]) || []).map((r: any) => {
            const keys = [r.ref, ...(Array.isArray(r.deliveryNumbers) ? r.deliveryNumbers : [])].filter(Boolean).map(String);
            const bankHit = keys.map(k => overpaymentBankByRef.get(k)).find(Boolean);
            const groupedIds = Array.isArray(r.ids) && r.ids.length > 0 ? r.ids.map(String) : [String(r.id)];
            return {
                id: String(r.id),
                groupedIds,
                isGrouped: groupedIds.length > 1,
                type: "SALE" as const,
                ref: String(r.ref || "-"),
                partner: String(r.partner || "-"),
                date: r.date ? new Date(r.date).toISOString() : null,
                updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
                postingDate: bankHit?.postingDate || (r.updatedAt ? new Date(r.updatedAt).toISOString() : (r.date ? new Date(r.date).toISOString() : null)),
                bankCode: bankHit?.bankCode || null,
                bankName: bankHit?.bankName || null,
                bankAccount: bankHit?.bankName ? `${bankHit.bankName} (${bankHit.bankCode})` : "-",
                grandTotal: Math.round(Number(r.grandTotal || 0)),
                paidAmount: Math.round(Number(r.paidAmount || 0)),
                overpayment: Math.round(Number(r.overpayment || 0)),
            };
        }),
        ...((apOverpaymentsRaw as any[]) || []).map((r: any) => {
            const bankHit = r.ref ? overpaymentBankByRef.get(String(r.ref)) : undefined;
            return {
                id: String(r.id),
                groupedIds: [String(r.id)],
                isGrouped: false,
                type: "PURCHASE" as const,
                ref: String(r.ref || "-"),
                partner: String(r.partner || "-"),
                date: r.date ? new Date(r.date).toISOString() : null,
                updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
                postingDate: bankHit?.postingDate || (r.updatedAt ? new Date(r.updatedAt).toISOString() : (r.date ? new Date(r.date).toISOString() : null)),
                bankCode: bankHit?.bankCode || null,
                bankName: bankHit?.bankName || null,
                bankAccount: bankHit?.bankName ? `${bankHit.bankName} (${bankHit.bankCode})` : "-",
                grandTotal: Math.round(Number(r.grandTotal || 0)),
                paidAmount: Math.round(Number(r.paidAmount || 0)),
                overpayment: Math.round(Number(r.overpayment || 0)),
            };
        }),
        ...((standaloneDepositsRaw as any[]) || []).map((dep: any) => {
            const isAR = dep.category === "DEPOSIT_AR";
            const ref = String(dep.referenceNumber || dep.id);
            const gross = Math.round(Number(dep.amount || 0));
            const expectedType = isAR ? "DEBIT" : "CREDIT";
            const expectedCode = isAR ? "205" : "111";
            const used = ((standaloneDepositUsagesRaw as any[]) || [])
                .filter((u: any) =>
                    u.account?.code === expectedCode &&
                    u.type === expectedType &&
                    String(u.description || "").includes(`(dari ${ref})`)
                )
                .reduce((sum: number, u: any) => sum + Math.round(Number(u.amount || 0)), 0);
            const remaining = Math.max(0, gross - used);
            const bankJournal = (dep.journals || []).find((j: any) =>
                ["101", "102", "106", "107", "108", "109", "110"].includes(j.account?.code)
            );
            const bCode = bankJournal?.account?.code || null;
            const bName = bankJournal?.account?.name || dep.bank || null;
            return {
                id: String(dep.id),
                type: (isAR ? "SALE" : "PURCHASE") as "SALE" | "PURCHASE",
                ref,
                partner: String(dep.receiptNumber || "-"),
                date: dep.date ? new Date(dep.date).toISOString() : null,
                updatedAt: dep.updatedAt ? new Date(dep.updatedAt).toISOString() : null,
                postingDate: dep.date ? new Date(dep.date).toISOString() : null,
                bankCode: bCode,
                bankName: bName,
                bankAccount: bName ? (bCode ? `${bName} (${bCode})` : bName) : "-",
                grandTotal: 0,
                paidAmount: gross,
                usedAmount: used,
                overpayment: remaining,
                isStandaloneDeposit: true,
                notes: dep.description || "",
            };
        }).filter((d: any) => d.overpayment >= 1),
    ].sort((a, b) => new Date(b.postingDate || b.updatedAt || b.date || 0).getTime() - new Date(a.postingDate || a.updatedAt || a.date || 0).getTime());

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

    // Build serialized Overpayment / Deposit Audit & Journal History
    const auditHistoryItems = ((overpaymentAuditLogsRaw as any[]) || [])
        .filter((log: any) => {
            if (log.action === "DELETE_FINANCE_TRANSACTION") {
                const cat = String(log.details?.category || "");
                return cat === "DEPOSIT_AR" || cat === "DEPOSIT_AP";
            }
            return true;
        })
        .map((log: any) => {
            const d: any = log.details || {};
            const isPurchase = d.type === "PURCHASE" || d.category === "DEPOSIT_AP";
            const actionMap: Record<string, string> = {
                CREATE_PARTNER_DEPOSIT: "Input Uang Muka",
                APPLY_OVERPAYMENT: "Potong Deposit",
                EDIT_SETTLED_PAYMENT: "Sesuaikan / Edit",
                VOID_SETTLED_PAYMENT: "Batal Pelunasan",
                DELETE_PARTNER_DEPOSIT: "Hapus Uang Muka",
                DELETE_FINANCE_TRANSACTION: "Hapus Transaksi",
            };
            let summary = "";
            let amount = 0;
            let ref = String(d.ref || d.targetRef || d.referenceNumber || log.resourceId || "-");
            const partner = String(d.party || d.partnerName || d.partner || "-");

            if (log.action === "CREATE_PARTNER_DEPOSIT") {
                amount = Math.round(Number(d.amount || 0));
                summary = `Deposit awal dicatat ke ${d.bankName || "-"} (${d.notes || "tanpa catatan"})`;
            } else if (log.action === "APPLY_OVERPAYMENT") {
                amount = Math.round(Number(d.appliedAmount || 0));
                const srcList = Array.isArray(d.sources) ? d.sources.map((s: any) => s.ref).join(", ") : "-";
                summary = `Memotong saldo deposit [${srcList}] untuk melunasi ${ref} (sisa tagihan setelah potong: Rp ${Math.round(Number(d.remainingAfter || 0)).toLocaleString("id-ID")})`;
            } else if (log.action === "EDIT_SETTLED_PAYMENT" || log.action === "VOID_SETTLED_PAYMENT") {
                const prevPaid = Math.round(Number(d.previousPaid || 0));
                const nextPaid = Math.round(Number(d.newPaidAmount || 0));
                const prevOver = Math.round(Number(d.previousOverpayment || 0));
                const nextOver = Math.round(Number(d.newOverpayment || 0));
                amount = Math.abs(prevPaid - nextPaid) || nextPaid || prevPaid;
                summary = log.action === "VOID_SETTLED_PAYMENT"
                    ? `Pembayaran dibatalkan ke CREDIT (sebelumnya dibayar Rp ${prevPaid.toLocaleString("id-ID")}, lebih bayar Rp ${prevOver.toLocaleString("id-ID")})`
                    : `Dibayar diubah: Rp ${prevPaid.toLocaleString("id-ID")} -> Rp ${nextPaid.toLocaleString("id-ID")} | Lebih bayar: Rp ${prevOver.toLocaleString("id-ID")} -> Rp ${nextOver.toLocaleString("id-ID")}${d.bankName ? ` (${d.bankName})` : ""}`;
            } else if (log.action === "DELETE_PARTNER_DEPOSIT" || log.action === "DELETE_FINANCE_TRANSACTION") {
                amount = Math.round(Number(d.amount || 0));
                summary = `Dihapus permanen (${d.bank || "-"}) — ${d.description || "tanpa keterangan"}`;
            }

            return {
                id: `audit-${log.id}`,
                source: "AUDIT" as const,
                timestamp: log.createdAt ? new Date(log.createdAt).toISOString() : null,
                userName: log.user?.name || "System",
                userRole: log.user?.role || "-",
                action: log.action,
                actionLabel: actionMap[log.action] || log.action,
                type: (isPurchase ? "PURCHASE" : "SALE") as "SALE" | "PURCHASE",
                ref,
                partner,
                summary,
                amount,
            };
        });

    const journalHistoryItems = ((overpaymentJournalsRaw as any[]) || []).map((j: any) => {
        const desc = String(j.description || "");
        const isAP = j.account?.code === "111";
        const isUse = (isAP && j.type === "CREDIT") || (!isAP && j.type === "DEBIT");
        const refMatch = desc.match(/(KB-[A-Za-z0-9-]+|SJ-[A-Za-z0-9-]+|LPB-[A-Za-z0-9-]+)/);
        const partnerMatch = desc.match(/\(([^()]+)\)\s*(?:\[|$)/);
        return {
            id: `journal-${j.id}`,
            source: "JOURNAL" as const,
            timestamp: j.date ? new Date(j.date).toISOString() : null,
            userName: "Sistem Akuntansi",
            userRole: `Akun ${j.account?.code || "-"}`,
            action: isUse ? "JOURNAL_USE" : "JOURNAL_ADD",
            actionLabel: isUse ? "Pemakaian Deposit (Jurnal)" : "Catat Lebih Bayar (Jurnal)",
            type: (isAP ? "PURCHASE" : "SALE") as "SALE" | "PURCHASE",
            ref: refMatch ? refMatch[1] : "-",
            partner: partnerMatch ? partnerMatch[1] : "-",
            summary: desc,
            amount: Math.round(Number(j.amount || 0)),
        };
    });

    const overpaymentHistory = [...auditHistoryItems, ...journalHistoryItems]
        .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

    const safeAccounts = (serializeDecimal(accounts || []) as any[]).map((acc: any) => {
        const isSensitiveBankAcc = ["101", "102", "103", "106", "107", "108", "109", "110", "206"].includes(String(acc?.code || ""));
        if (!canSeeBankBalances && isSensitiveBankAcc) {
            return { ...acc, balance: 0 };
        }
        return acc;
    });

    return (
        <>
        {canSeeBankBalances && <BankBalancePanel />}
        <FinanceDashboard
            accounts={safeAccounts}
            canViewBankBalances={canSeeBankBalances}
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
            overpaymentHistory={overpaymentHistory}
            partnerOptions={{
                customers: (allCustomerNamesRaw as any[]) || [],
                vendors: (allVendorNamesRaw as any[]) || []
            }}
        />
        </>
    );
}
