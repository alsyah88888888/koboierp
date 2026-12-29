"use server";

import { revalidatePath } from "next/cache";
import { serializeDecimal } from "@/lib/utils";
import { canViewBankBalances } from "@/lib/access";

/**
 * FINANCE ACTIONS
 * Entry points for finance-related operations.
 * Use dynamic imports for services to satisfy build boundaries.
 */

export async function transferFundAction(
    fromAccountId: string,
    toAccountId: string,
    amount: number,
    description: string,
    date: Date
) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { transferFundService } = require("@/lib/services/finance-service");
 
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");
 
    if (session?.user?.role?.toUpperCase() !== "ADMIN" && session?.user?.role?.toUpperCase() !== "FINANCE") {
        throw new Error("Only Admin or Finance can transfer funds.");
    }

    return await transferFundService(fromAccountId, toAccountId, amount, description, date, session.user.id);
}

export async function voidPaymentStatusAction(
    type: "PURCHASE" | "SALE", 
    id: string
) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { voidPaymentStatusService } = require("@/lib/services/finance-service");
 
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");
 
    if (session?.user?.role?.toUpperCase() !== "ADMIN" && session?.user?.role?.toUpperCase() !== "FINANCE") {
        throw new Error("Only Admin or Finance can void payments.");
    }

    return await voidPaymentStatusService(type, id, session.user.id);
}

export async function updatePaymentStatusAction(
    type: "PURCHASE" | "SALE", 
    id: string, 
    status: "PAID" | "CREDIT" | "PENDING" | "PARTIAL", 
    partialAmount?: number, 
    paymentDate?: Date,
    bankAccountId?: string
) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { updatePaymentStatusService, updateGroupedPaymentStatusService } = require("@/lib/services/finance-service");
 
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");
 
    if (type === "SALE" && id.startsWith("GROUP_")) {
        return await updateGroupedPaymentStatusService(id.replace("GROUP_", ""), status, partialAmount, paymentDate, session.user.id, bankAccountId);
    }

    const { logAction } = require("@/lib/audit");
    await logAction({ userId: session?.user?.id, action: "UPDATE_PAYMENT_STATUS", resource: type, resourceId: id, details: { status, partialAmount, paymentDate, bankAccountId } });
    return await updatePaymentStatusService(type, id, status, partialAmount, paymentDate, session.user.id, bankAccountId);
}

export async function createFinanceTransactionAction(data: any) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { createFinanceTransactionService } = require("@/lib/services/finance-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    return await createFinanceTransactionService(data, session.user.id);
}

export async function getApprovalHistoryAction(period: 'daily' | 'weekly' | 'monthly', dateStr: string, prefix?: 'PF' | 'BC' | 'OWEN' | 'ALL') {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getApprovalHistoryService } = require("@/lib/services/finance-history-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    return await getApprovalHistoryService(period, dateStr, prefix);
}

export async function getAccountingDataAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user) throw new Error("Unauthorized");
    if (!canViewBankBalances(session)) throw new Error("Forbidden");

    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    const isAdminOrFinance = ["ADMIN", "FINANCE"].includes(session.user.role?.toUpperCase());
    const userFilter = isAdminOrFinance ? {} : { createdById: session.user.id };

    const [journals, accounts] = await Promise.all([
        prisma.journalEntry.findMany({
            where: userFilter,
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
        }),
        prisma.financeAccount.findMany({
            orderBy: { code: 'asc' }
        })
    ]);

    return {
        journals: serializeDecimal(journals),
        accounts: serializeDecimal(accounts)
    };
}

export async function getFinanceTransactionsAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const userFilter = {};

    const rows = await prisma.financeTransaction.findMany({
        where: userFilter,
        orderBy: { date: 'desc' },
        take: 200 
    });
    return serializeDecimal(rows);
}

export async function deleteFinanceTransactionAction(id: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id || !["ADMIN", "FINANCE"].includes(session?.user?.role?.toUpperCase())) {
        throw new Error("Unauthorized");
    }

    const txResult = await prisma.$transaction(async (tx: any) => {
        const oldTx = await tx.financeTransaction.findUnique({
            where: { id },
            select: {
                receiptNumber: true,
                amount: true,
                transactionType: true,
                category: true,
                referenceNumber: true,
                bank: true,
                date: true,
                description: true
            }
        });

        if (oldTx && (oldTx.category === "DEPOSIT_AR" || oldTx.category === "DEPOSIT_AP") && oldTx.referenceNumber) {
            const usedCheck = await tx.journalEntry.aggregate({
                where: {
                    account: { code: oldTx.category === "DEPOSIT_AR" ? "205" : "111" },
                    type: oldTx.category === "DEPOSIT_AR" ? "DEBIT" : "CREDIT",
                    description: { contains: `(dari ${oldTx.referenceNumber})` }
                },
                _sum: { amount: true }
            });
            const usedSum = Math.round(Number(usedCheck?._sum?.amount || 0));
            if (usedSum > 0) {
                throw new Error(
                    `Uang Muka ${oldTx.referenceNumber} sudah terpakai sebesar Rp ${usedSum.toLocaleString("id-ID")} untuk pelunasan faktur/LPB dan tidak dapat dihapus langsung.`
                );
            }
        }

        if (oldTx && oldTx.receiptNumber && oldTx.transactionType === "PAYMENT") {
            const goodsReceipt = await tx.goodsReceipt.findUnique({
                where: { receiptNumber: oldTx.receiptNumber },
                include: { items: true }
            });
            if (goodsReceipt && goodsReceipt.items.length > 0) {
                const totalQty = goodsReceipt.items.reduce((sum: number, item: any) => sum + item.quantity, 0);
                if (totalQty > 0) {
                    const extraCostPerUnit = Number(oldTx.amount) / totalQty;
                    const lots = await tx.productLot.findMany({
                        where: { grNumber: oldTx.receiptNumber }
                    });
                    for (const lot of lots) {
                        const currentLandedCost = Number(lot.landedCost || lot.purchasePrice);
                        await tx.productLot.update({
                            where: { id: lot.id },
                            data: {
                                landedCost: Math.max(Number(lot.purchasePrice), currentLandedCost - extraCostPerUnit)
                            }
                        });
                    }
                }
            }
        }

        await tx.journalEntry.deleteMany({
            where: { transactionId: id }
        });

        await tx.financeTransaction.delete({
            where: { id }
        });

        return { oldTx };
    });

    if (txResult.oldTx) {
        const { logAction } = require("@/lib/audit");
        const isDeposit = txResult.oldTx.category === "DEPOSIT_AR" || txResult.oldTx.category === "DEPOSIT_AP";
        await logAction({
            userId: session.user.id,
            action: isDeposit ? "DELETE_PARTNER_DEPOSIT" : "DELETE_FINANCE_TRANSACTION",
            resource: "FinanceTransaction",
            resourceId: id,
            details: {
                referenceNumber: txResult.oldTx.referenceNumber || null,
                category: txResult.oldTx.category || null,
                type: txResult.oldTx.category === "DEPOSIT_AP" ? "PURCHASE" : txResult.oldTx.category === "DEPOSIT_AR" ? "SALE" : txResult.oldTx.transactionType,
                partner: txResult.oldTx.receiptNumber || "-",
                amount: Number(txResult.oldTx.amount || 0),
                bank: txResult.oldTx.bank || null,
                date: txResult.oldTx.date || null,
                description: txResult.oldTx.description || null
            }
        });
    }

    revalidatePath("/finance");
    revalidatePath("/");

    return { success: true };
}

export async function deleteJournalEntryAction(id: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id || !["ADMIN", "FINANCE"].includes(session?.user?.role?.toUpperCase())) {
        throw new Error("Unauthorized");
    }

    const existing = await prisma.journalEntry.findUnique({
        where: { id },
        include: { account: { select: { code: true, name: true } } }
    });

    await prisma.journalEntry.delete({
        where: { id }
    });

    if (existing) {
        const { logAction } = require("@/lib/audit");
        await logAction({
            userId: session.user.id,
            action: "DELETE_JOURNAL_ENTRY",
            resource: "JournalEntry",
            resourceId: id,
            details: {
                description: existing.description,
                amount: Number(existing.amount || 0),
                type: existing.type,
                accountCode: existing.account?.code || null,
                accountName: existing.account?.name || null,
                date: existing.date
            }
        });
    }

    revalidatePath("/finance");
    revalidatePath("/accounting");
    revalidatePath("/");

    return { success: true };
}

export async function createJournalEntryAction(data: {
    description: string;
    amount: number;
    type: "DEBIT" | "CREDIT";
    accountId: string;
}) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");
    await prisma.journalEntry.create({
        data: {
            description: data.description,
            amount: data.amount as any,
            type: data.type,
            accountId: data.accountId,
            createdById: session?.user?.id
        }
    });

    revalidatePath("/finance");
    revalidatePath("/");
}

export async function getMonthlyClosingReportAction(month?: number, year?: number, prefix?: 'PF' | 'BC' | 'OWEN' | 'ALL') {
    const { getMonthlyClosingReportService } = require("@/lib/services/report-service");
    return await getMonthlyClosingReportService(month, year, prefix);
}

export async function lookupSalesReferenceAction(referenceNumber: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    if (!referenceNumber) {
        return { success: false, message: "Reference number is empty" };
    }

    const cleanedRef = referenceNumber.trim();

    // 1. Search in SalesDelivery (Delivery Number or Invoice Number)
    const delivery = await prisma.salesDelivery.findFirst({
        where: {
            OR: [
                { deliveryNumber: { equals: cleanedRef, mode: 'insensitive' } },
                { invoiceNumber: { equals: cleanedRef, mode: 'insensitive' } }
            ],
            isVoid: false
        },
        select: {
            salesPerson: true,
            invoiceNumber: true,
            deliveryNumber: true,
            buyerName: true
        }
    });

    if (delivery) {
        return {
            success: true,
            type: "SALES",
            salesPerson: delivery.salesPerson || "",
            invoiceNumber: delivery.invoiceNumber || delivery.deliveryNumber,
            buyerName: delivery.buyerName
        };
    }

    // 2. Search in SalesOrder (Order Number or Invoice Number)
    const order = await prisma.salesOrder.findFirst({
        where: {
            OR: [
                { orderNumber: { equals: cleanedRef, mode: 'insensitive' } },
                { invoiceNumber: { equals: cleanedRef, mode: 'insensitive' } }
            ]
        },
        select: {
            salesPerson: true,
            invoiceNumber: true,
            orderNumber: true,
            buyerName: true
        }
    });

    if (order) {
        return {
            success: true,
            type: "SALES",
            salesPerson: order.salesPerson || "",
            invoiceNumber: order.invoiceNumber || order.orderNumber,
            buyerName: order.buyerName
        };
    }

    return { success: false, message: "No matching sales reference found" };
}

export async function getRecentSalesReferencesAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    // Fetch recent sales deliveries
    const deliveries = await prisma.salesDelivery.findMany({
        where: { isVoid: false },
        orderBy: { date: 'desc' },
        take: 2000,
        select: {
            deliveryNumber: true,
            invoiceNumber: true,
            salesPerson: true,
            buyerName: true,
            grandTotal: true,
            date: true
        }
    });

    // Fetch recent sales orders
    const orders = await prisma.salesOrder.findMany({
        orderBy: { date: 'desc' },
        take: 2000,
        select: {
            orderNumber: true,
            invoiceNumber: true,
            salesPerson: true,
            buyerName: true,
            grandTotal: true,
            date: true
        }
    });

    // Map and consolidate
    const itemsMap = new Map<string, {
        invoiceNumber: string;
        salesPerson: string;
        buyerName: string;
        grandTotal: number;
        date: string;
        type: 'DELIVERY' | 'ORDER';
        label: string;
    }>();

    // Add deliveries first
    for (const d of deliveries) {
        const key = d.invoiceNumber || d.deliveryNumber;
        if (!key) continue;
        
        const sjPart = d.deliveryNumber ? ` (${d.deliveryNumber})` : "";
        const label = `${key}${sjPart} - ${d.buyerName || "No Buyer"} [${d.salesPerson || "No Sales"}]`;

        if (!itemsMap.has(key)) {
            itemsMap.set(key, {
                invoiceNumber: key,
                salesPerson: d.salesPerson || "",
                buyerName: d.buyerName || "",
                grandTotal: Number(d.grandTotal || 0),
                date: d.date.toISOString(),
                type: 'DELIVERY',
                label
            });
        }
    }

    // Add orders
    for (const o of orders) {
        const key = o.invoiceNumber || o.orderNumber;
        if (!key) continue;

        if (itemsMap.has(key)) continue;

        const soPart = o.orderNumber ? ` (${o.orderNumber})` : "";
        const label = `${key}${soPart} - ${o.buyerName || "No Buyer"} [${o.salesPerson || "No Sales"}]`;

        itemsMap.set(key, {
            invoiceNumber: key,
            salesPerson: o.salesPerson || "",
            buyerName: o.buyerName || "",
            grandTotal: Number(o.grandTotal || 0),
            date: o.date.toISOString(),
            type: 'ORDER',
            label
        });
    }

    // Convert map to array and sort by date desc
    const sortedList = Array.from(itemsMap.values()).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return sortedList;
}

export async function updateFinanceTransactionAction(id: string, data: any) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { updateFinanceTransactionService } = require("@/lib/services/finance-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    return await updateFinanceTransactionService(id, data, session.user.id);
}

export async function editSettledPaymentAction(
    type: "PURCHASE" | "SALE",
    id: string,
    newPaidAmount: number,
    paymentDate?: Date,
    bankAccountId?: string,
    overrideStatus?: "PAID" | "PARTIAL",
    groupedIds?: string[],
    preserveBankBalance: boolean = false
) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const { editSettledPaymentService } = require("@/lib/services/finance-service");
    const { logAction } = require("@/lib/audit");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const prisma = getPrisma();
    let docRef = id;
    let party = "-";
    let grandTotal = 0;
    let previousPaid = 0;
    let bankName: string | null = null;

    if (type === "SALE") {
        let beforeRows: any[] = [];
        if (Array.isArray(groupedIds) && groupedIds.length > 0) {
            beforeRows = await prisma.salesDelivery.findMany({
                where: { id: { in: groupedIds }, isVoid: false },
                select: { deliveryNumber: true, invoiceNumber: true, buyerName: true, grandTotal: true, paidAmount: true }
            });
        } else if (id.startsWith("GROUP_")) {
            const inv = id.replace("GROUP_", "");
            beforeRows = await prisma.salesDelivery.findMany({
                where: { OR: [{ invoiceNumber: inv }, { deliveryNumber: inv }], isVoid: false },
                select: { deliveryNumber: true, invoiceNumber: true, buyerName: true, grandTotal: true, paidAmount: true }
            });
        } else {
            const one = await prisma.salesDelivery.findUnique({
                where: { id },
                select: { deliveryNumber: true, invoiceNumber: true, buyerName: true, grandTotal: true, paidAmount: true }
            });
            if (one) beforeRows = [one];
        }
        if (beforeRows.length > 0) {
            docRef = beforeRows[0].invoiceNumber || beforeRows[0].deliveryNumber || id;
            party = beforeRows[0].buyerName || "-";
            grandTotal = beforeRows.reduce((s, r) => s + Math.round(Number(r.grandTotal || 0)), 0);
            previousPaid = beforeRows.reduce((s, r) => s + Math.round(Number(r.paidAmount || 0)), 0);
        }
    } else {
        const gr = await prisma.goodsReceipt.findUnique({
            where: { id },
            select: { receiptNumber: true, receivedFrom: true, grandTotal: true, paidAmount: true }
        });
        if (gr) {
            docRef = gr.receiptNumber || id;
            party = gr.receivedFrom || "-";
            grandTotal = Math.round(Number(gr.grandTotal || 0));
            previousPaid = Math.round(Number(gr.paidAmount || 0));
        }
    }

    if (bankAccountId) {
        const bank = await prisma.financeAccount.findUnique({ where: { id: bankAccountId }, select: { code: true, name: true } });
        if (bank) bankName = `${bank.name} (${bank.code})`;
    }

    const res = await editSettledPaymentService(type, id, newPaidAmount, paymentDate, session.user.id, bankAccountId, overrideStatus, groupedIds, preserveBankBalance);

    const cleanNewPaid = Math.round(Number(newPaidAmount || 0));
    await logAction({
        userId: session.user.id,
        action: cleanNewPaid <= 0 ? "VOID_SETTLED_PAYMENT" : "EDIT_SETTLED_PAYMENT",
        resource: type === "SALE" ? "SalesDelivery" : "GoodsReceipt",
        resourceId: docRef,
        details: {
            type,
            ref: docRef,
            party,
            grandTotal,
            previousPaid,
            newPaidAmount: cleanNewPaid,
            previousOverpayment: Math.max(0, previousPaid - grandTotal),
            newOverpayment: Math.max(0, cleanNewPaid - grandTotal),
            newStatus: cleanNewPaid <= 0 ? "CREDIT" : (overrideStatus || (cleanNewPaid >= grandTotal ? "PAID" : "PARTIAL")),
            bankName,
            paymentDate: paymentDate || null,
            groupedIds: groupedIds || null,
            preserveBankBalance: Boolean(preserveBankBalance)
        }
    });

    return res;
}

export async function applyOverpaymentToBillAction(
    type: "PURCHASE" | "SALE",
    targetId: string,
    amount: number,
    paymentDate?: Date,
    preferredSourceRef?: string
) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { applyOverpaymentToBillService } = require("@/lib/services/finance-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const role = session?.user?.role?.toUpperCase() || "";
    if (role !== "ADMIN" && role !== "FINANCE") {
        throw new Error("Hanya Admin atau Finance yang dapat memotong Kelebihan Bayar.");
    }

    const result = await applyOverpaymentToBillService(type, targetId, amount, paymentDate, session.user.id, preferredSourceRef);

    const { logAction } = require("@/lib/audit");
    await logAction({
        userId: session.user.id,
        action: "APPLY_OVERPAYMENT",
        resource: type,
        resourceId: targetId,
        details: {
            targetRef: result.targetRef,
            party: result.party,
            appliedAmount: result.appliedAmount,
            remainingAfter: result.remainingAfter,
            sources: result.sources,
            paymentDate
        }
    });

    return result;
}

export async function createPartnerDepositAction(data: {
    type: "SALE" | "PURCHASE";
    partnerName: string;
    amount: number;
    bankAccountId: string;
    date?: Date;
    notes?: string;
}) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { createPartnerDepositService } = require("@/lib/services/finance-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const role = session?.user?.role?.toUpperCase() || "";
    if (role !== "ADMIN" && role !== "FINANCE") {
        throw new Error("Hanya Admin atau Finance yang dapat menginput Uang Muka / Deposit Mitra.");
    }

    const res = await createPartnerDepositService(data, session.user.id);

    const { logAction } = require("@/lib/audit");
    await logAction({
        userId: session.user.id,
        action: "CREATE_PARTNER_DEPOSIT",
        resource: data.type,
        resourceId: res.transactionId,
        details: {
            referenceNumber: res.referenceNumber,
            partnerName: res.partnerName,
            amount: res.amount,
            bankName: res.bankName,
            accountCode: res.accountCode,
            notes: data.notes || null,
            date: data.date
        }
    });

    return res;
}

export async function getAgingReportAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getAgingReportService } = require("@/lib/services/aging-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    return await getAgingReportService();
}

export async function getRecentPurchaseReferencesAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    // Fetch recent LPB
    const receipts = await prisma.goodsReceipt.findMany({
        where: { isVoid: false },
        orderBy: { date: 'desc' },
        take: 2000,
        select: {
            receiptNumber: true,
            receivedFrom: true,
            salesPerson: true,
            grandTotal: true,
            date: true
        }
    });

    const results = receipts.map((d: any) => {
        return {
            receiptNumber: d.receiptNumber,
            supplierName: d.receivedFrom || "",
            salesPerson: d.salesPerson || "",
            grandTotal: Number(d.grandTotal || 0),
            date: d.date ? d.date.toISOString() : null,
            label: `${d.receiptNumber} - ${d.receivedFrom || "No Supplier"}`
        };
    });

    return results;
}
