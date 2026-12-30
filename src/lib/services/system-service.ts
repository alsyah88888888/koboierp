
import { serializeDecimal } from "@/lib/utils";
import { revalidatePath } from "next/cache";

/**
 * SYSTEM SERVICES
 * This file contains strictly server-side business logic.
 * It is only imported by Server Actions or Server Components.
 */

export async function getDashboardSummaryService(userId: string, prefix: string, isAdmin: boolean, month?: number, year?: number) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const userFilter = {};

    const startOfMonth = month && year ? new Date(year, month - 1, 1) : null;
    const endOfMonth = month && year ? new Date(year, month, 0, 23, 59, 59, 999) : null;

    const dateFilter = startOfMonth && endOfMonth ? {
        createdAt: {
            gte: startOfMonth,
            lte: endOfMonth
        }
    } : {};

    const txDateFilter = startOfMonth && endOfMonth ? {
        date: {
            gte: startOfMonth,
            lte: endOfMonth
        }
    } : {};

    const fetchJournals = async (criteria: any) => {
        const grouped = await prisma.journalEntry.groupBy({
            by: ['type'],
            where: criteria,
            _sum: { amount: true }
        });
        return grouped.map((g: any) => ({
            type: g.type,
            _sum: { amount: Number(g._sum.amount || 0) }
        }));
    };

    const [
        inventoryTotals,
        cashBankAgg,
        debtAgg,
        receivableAgg,
        revenueAgg,
        purchaseAgg,
        expenseAgg
    ] = await Promise.all([
        prisma.stock.findMany({
            where: {},
            select: {
                quantity: true,
                product: {
                    select: {
                        lowStockThreshold: true,
                        id: true,
                        receiptItems: {
                            select: { purchasePrice: true },
                            orderBy: { receipt: { date: 'desc' } },
                            take: 1
                        }
                    }
                }
            }
        }),
        fetchJournals({
            account: { OR: [{ code: { startsWith: '101' } }, { code: { startsWith: '102' } }] }
        }),
        fetchJournals({
            account: { code: '201' }
        }),
        fetchJournals({
            account: { code: '105' }
        }),
        prisma.salesDelivery.aggregate({
            where: {
                ...dateFilter
            },
            _sum: { subtotal: true, totalDiscount: true }
        }),
        prisma.goodsReceipt.aggregate({
            where: { 
                ...userFilter, 
                isVerified: true,
                ...dateFilter 
            },
            _sum: { subtotal: true }
        }),
        prisma.financeTransaction.aggregate({
            where: {
                ...userFilter,
                journals: { some: { account: { code: { startsWith: '6' } } } },
                ...txDateFilter
            },
            _sum: { amount: true }
        })
    ]);

    let assetValue = 0;
    let totalStockQty = 0;
    const productStocks: Record<string, { qty: number, threshold: number }> = {};

    inventoryTotals.forEach((s: any) => {
        const latestPrice = Number(s.product.receiptItems[0]?.purchasePrice || 0);
        assetValue += s.quantity * latestPrice;
        totalStockQty += s.quantity;
        if (!productStocks[s.product.id]) {
            productStocks[s.product.id] = { qty: 0, threshold: s.product.lowStockThreshold || 10 };
        }
        productStocks[s.product.id].qty += s.quantity;
    });

    const lowStockCount = Object.values(productStocks).filter((p: any) => p.qty < p.threshold).length;

    const getSum = (agg: any[], type: "DEBIT" | "CREDIT") => 
        Number(agg.find((a: any) => a.type === type)?._sum?.amount || 0);

    const cashBalance = getSum(cashBankAgg, "DEBIT") - getSum(cashBankAgg, "CREDIT");
    const totalHutang = getSum(debtAgg, "CREDIT") - getSum(debtAgg, "DEBIT");
    const totalPiutang = getSum(receivableAgg, "DEBIT") - getSum(receivableAgg, "CREDIT");

    const totalRevenue = Number(revenueAgg._sum.subtotal || 0) - Number(revenueAgg._sum.totalDiscount || 0);
    const totalPurchaseCost = Number(purchaseAgg._sum.subtotal || 0);
    const totalOperationalExpenses = Number(expenseAgg._sum.amount || 0);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const monthStart = startOfMonth || new Date();
    if (!startOfMonth) {
        monthStart.setDate(1);
        monthStart.setHours(0, 0, 0, 0);
    }
    const monthEnd = endOfMonth || new Date();

    const [deliveriesBySales, receiptsBySales, expensesBySales, countRequests, countDeliveries, purchaseVolRes, salesPaidRes, purchasePaidRes] = await Promise.all([
        prisma.salesDelivery.groupBy({
            by: ['salesPerson'],
            where: {
                ...userFilter,
                ...dateFilter
            },
            _sum: { subtotal: true, totalDiscount: true }
        }),
        prisma.goodsReceipt.groupBy({
            by: ['salesPerson'],
            where: {
                ...userFilter,
                isVerified: true,
                ...dateFilter
            },
            _sum: { subtotal: true }
        }),
        prisma.financeTransaction.groupBy({
            by: ['salesPerson', 'transactionType'],
            where: {
                ...userFilter,
                journals: { some: { account: { code: { startsWith: '6' } } } },
                ...txDateFilter
            },
            _sum: { amount: true }
        }),
        prisma.purchaseRequest.count({ 
            where: { 
                createdAt: { gte: todayStart } 
            } 
        }),
        prisma.salesDelivery.count({ where: { ...userFilter, createdAt: { gte: todayStart } } }),
        prisma.goodsReceiptItem.aggregate({
            _sum: { quantity: true },
            where: { 
                receipt: { 
                    ...userFilter, 
                    date: startOfMonth && endOfMonth ? { gte: monthStart, lte: monthEnd } : { gte: monthStart } 
                } 
            }
        }),
        prisma.salesDelivery.aggregate({
            where: {
                ...userFilter,
                ...dateFilter
            },
            _sum: { paidAmount: true }
        }),
        prisma.goodsReceipt.aggregate({
            where: { 
                ...userFilter, 
                isVerified: true,
                ...dateFilter
            },
            _sum: { paidAmount: true }
        })
    ]);

    const activeOrdersToday = countRequests + countDeliveries;
    const purchaseVol = Number(purchaseVolRes._sum?.quantity || 0);
    const totalPaidSales = Number(salesPaidRes._sum?.paidAmount || 0);
    const totalPaidPurchases = Number(purchasePaidRes._sum?.paidAmount || 0);

    let revenueBC = 0, revenuePF = 0, revenueOWEN = 0;
    deliveriesBySales.forEach((d: any) => {
        const net = Number(d._sum?.subtotal || 0) - Number(d._sum?.totalDiscount || 0);
        if (d.salesPerson === 'BC') revenueBC += net;
        else if (d.salesPerson === 'PF') revenuePF += net;
        else if (d.salesPerson === 'OWEN') revenueOWEN += net;
    });

    let purchaseBC = 0, purchasePF = 0, purchaseOWEN = 0;
    receiptsBySales.forEach((r: any) => {
        const cost = Number(r._sum?.subtotal || 0);
        if (r.salesPerson === 'BC') purchaseBC += cost;
        else if (r.salesPerson === 'PF') purchasePF += cost;
        else if (r.salesPerson === 'OWEN') purchaseOWEN += cost;
    });

    let expBC = 0, expPF = 0, expOWEN = 0;
    expensesBySales.forEach((t: any) => {
        const amt = (t.transactionType === "PAYMENT") ? Number(t._sum?.amount || 0) : -Number(t._sum?.amount || 0);
        if (t.salesPerson === 'BC') expBC += amt;
        else if (t.salesPerson === 'PF') expPF += amt;
        else if (t.salesPerson === 'OWEN') expOWEN += amt;
    });

    const nettMarginSales = (totalRevenue - totalPurchaseCost) - totalOperationalExpenses;
    const nettMarginBC = (revenueBC - purchaseBC) - expBC;
    const nettMarginPF = (revenuePF - purchasePF) - expPF;
    const nettMarginOWEN = (revenueOWEN - purchaseOWEN) - expOWEN;

    const summary = {
        totalRevenue,
        assetValue,
        cashBalance,
        totalHutang,
        totalPiutang,
        nettMarginSales,
        nettMarginBC,
        nettMarginPF,
        nettMarginOWEN,
        productCount: inventoryTotals.length,
        lowStockCount,
        activeOrdersToday,
        purchaseVol,
        totalPaidSales,
        totalPaidPurchases,
        totalPiutangPending: totalPiutang, // Already calculated as (DEBIT - CREDIT)
        totalHutangPending: totalHutang,
        weeklyStats: await getWeeklyStatsService(userId, isAdmin)
    };

    return serializeDecimal(summary);
}

async function getWeeklyStatsService(userId: string, isAdmin: boolean) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    const userFilter = {};

    const last7Days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        d.setHours(0, 0, 0, 0);
        last7Days.push(d);
    }

    const sales = await prisma.salesDelivery.findMany({
        where: { ...userFilter, date: { gte: last7Days[0] } },
        select: { date: true, grandTotal: true }
    });

    const purchases = await prisma.goodsReceipt.findMany({
        where: { ...userFilter, date: { gte: last7Days[0] } },
        select: { date: true, subtotal: true }
    });

    return last7Days.map(date => {
        const nextDay = new Date(date);
        nextDay.setDate(nextDay.getDate() + 1);

        const daySales = sales
            .filter((s: any) => s.date >= date && s.date < nextDay)
            .reduce((sum: number, s: any) => sum + Number(s.grandTotal || 0), 0);

        const dayPurchases = purchases
            .filter((p: any) => p.date && p.date >= date && p.date < nextDay)
            .reduce((sum: number, r: any) => sum + Number(r.subtotal || 0), 0);

        return {
            name: date.toLocaleDateString('en-US', { weekday: 'short' }),
            sales: daySales,
            purchases: dayPurchases
        };
    });
}

/**
 * TRACEABILITY SUMMARY SERVICE
 * Fetches PO status breakdown, recent goods movement, and top supplier/buyer activity.
 */
export async function getTraceabilitySummaryService() {
    const { getPrisma } = require("@/lib/prisma");
    const { calculateProductTraceabilityInternal } = require("./report-service");
    const prisma = getPrisma();

    const now = new Date();
    const todayWibStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now);
    const [wibY, wibM, wibD] = todayWibStr.split('-').map(Number);
    const dayStart = new Date(Date.UTC(wibY, wibM - 1, wibD, 0, 0, 0, 0) - 7 * 60 * 60 * 1000);
    const dayEnd = new Date(Date.UTC(wibY, wibM - 1, wibD, 23, 59, 59, 999) - 7 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [
        salesOrders,
        recentPurchases,
        recentSales,
        topSuppliers,
        topBuyers,
        purchaseVol30d,
        salesVol30d,
        purchaseRequests
    ] = await Promise.all([
        // SO Status breakdown (All Sales Orders)
        prisma.salesOrder.findMany({
            select: { id: true, orderNumber: true, status: true, buyerName: true, grandTotal: true, date: true, 
                      items: { select: { quantity: true, shippedQuantity: true } } },
            orderBy: { date: 'desc' },
            take: 100
        }),
        // Recent 15 purchases (inbound)
        prisma.goodsReceipt.findMany({
            where: { isVoid: false, date: { gte: thirtyDaysAgo } },
            select: { id: true, receiptNumber: true, receivedFrom: true, date: true, grandTotal: true, paymentStatus: true, isVerified: true,
                      items: { select: { quantity: true } } },
            orderBy: { date: 'desc' },
            take: 15
        }),
        // Recent 15 sales (outbound)
        prisma.salesDelivery.findMany({
            where: { isVoid: false, date: { gte: thirtyDaysAgo } },
            select: { id: true, deliveryNumber: true, buyerName: true, recipient: true, date: true, grandTotal: true, paymentStatus: true, orderId: true,
                      items: { select: { quantity: true } } },
            orderBy: { date: 'desc' },
            take: 15
        }),
        // Top 5 suppliers by volume (30 days)
        prisma.goodsReceipt.groupBy({
            by: ['receivedFrom'],
            where: { isVoid: false, date: { gte: thirtyDaysAgo } },
            _sum: { grandTotal: true },
            _count: { id: true },
            orderBy: { _sum: { grandTotal: 'desc' } },
            take: 5
        }),
        // Top 5 buyers by volume (30 days)
        prisma.salesDelivery.groupBy({
            by: ['buyerName'],
            where: { isVoid: false, date: { gte: thirtyDaysAgo } },
            _sum: { grandTotal: true },
            _count: { id: true },
            orderBy: { _sum: { grandTotal: 'desc' } },
            take: 5
        }),
        // Total purchase volume (30 days)
        prisma.goodsReceiptItem.aggregate({
            where: { receipt: { isVoid: false, date: { gte: thirtyDaysAgo } } },
            _sum: { quantity: true }
        }),
        // Total sales volume (30 days)
        prisma.salesDeliveryItem.aggregate({
            where: { delivery: { isVoid: false, date: { gte: thirtyDaysAgo } } },
            _sum: { quantity: true }
        }),
        // Purchase Requests (PR & Operational)
        prisma.purchaseRequest.findMany({
            select: { id: true, number: true, status: true, category: true, date: true, 
                      requestedBy: { select: { name: true } },
                      items: { select: { quantity: true, estimatedPrice: true } } },
            orderBy: { date: 'desc' },
            take: 100
        })
    ]);

    // Process SO status (All Sales Orders including customer POs)
    const soOpen = salesOrders.filter((o: any) => o.status === 'OPEN' || o.status === 'REVISI' || o.status === 'DRAFT' || o.status === 'CONFIRMED');
    const soPartial = salesOrders.filter((o: any) => o.status === 'PARTIAL');
    const soClosed = salesOrders.filter((o: any) => o.status === 'CLOSED');

    // Build movement timeline (last 15 combined, sorted by date desc)
    const movements = [
        ...recentPurchases.map((p: any) => ({
            type: 'IN' as const,
            ref: p.receiptNumber,
            partner: p.receivedFrom,
            date: p.date,
            amount: Number(p.grandTotal || 0),
            qty: p.items.reduce((s: number, i: any) => s + (i.quantity || 0), 0),
            paymentStatus: p.paymentStatus,
            verified: p.isVerified
        })),
        ...recentSales.map((s: any) => ({
            type: 'OUT' as const,
            ref: s.deliveryNumber,
            partner: s.buyerName || s.recipient,
            date: s.date,
            amount: Number(s.grandTotal || 0),
            qty: s.items.reduce((sum: number, i: any) => sum + (i.quantity || 0), 0),
            paymentStatus: s.paymentStatus,
            hasOrder: !!s.orderId
        }))
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 20);

    // Fetch detailed linked traceability for TODAY (WIB) only instead of scanning the entire month,
    // and isolate failures so a slow/failed detail query never nulls out the entire dashboard summary.
    let recentDetailed: any[] = [];
    try {
        const detailedTraceability = await calculateProductTraceabilityInternal(dayStart, dayEnd);
        if (Array.isArray(detailedTraceability)) {
            recentDetailed = [...detailedTraceability].reverse();
        }
    } catch (err) {
        console.error("[getTraceabilitySummaryService] recentDetailed fallback:", err);
        recentDetailed = [];
    }

    const { serializeDecimal: sd } = require("@/lib/utils");
    
    // Process Purchase Requests for PEMBELIAN and OPERASIONAL
    const prOrders = purchaseRequests.filter((pr: any) => pr.category === 'PEMBELIAN');
    const opOrders = purchaseRequests.filter((pr: any) => pr.category === 'OPERASIONAL');

    const prPending = prOrders.filter((pr: any) => pr.status === 'PENDING' || pr.status === 'VERIFIED_BY_FINANCE');
    const prExecuted = prOrders.filter((pr: any) => pr.status === 'EXECUTED');
    
    const opPending = opOrders.filter((pr: any) => pr.status === 'PENDING' || pr.status === 'VERIFIED_BY_FINANCE');
    const opExecuted = opOrders.filter((pr: any) => pr.status === 'EXECUTED');

    const formatPR = (pr: any) => ({
        orderNumber: pr.number,
        buyerName: pr.requestedBy?.name || '-',
        grandTotal: pr.items.reduce((sum: number, item: any) => sum + (Number(item.estimatedPrice) * Number(item.quantity)), 0),
        date: pr.date,
        totalQty: pr.items.reduce((s: number, i: any) => s + (i.quantity || 0), 0),
        shippedQty: pr.items.reduce((s: number, i: any) => s + (i.quantity || 0), 0),
        status: pr.status
    });

    return sd({
        soSummary: {
            open: soOpen.length,
            partial: soPartial.length,
            closed: soClosed.length,
            total: salesOrders.length,
            openOrders: soOpen.slice(0, 5).map((o: any) => ({
                orderNumber: o.orderNumber,
                buyerName: o.buyerName,
                grandTotal: Number(o.grandTotal || 0),
                date: o.date,
                totalQty: o.items.reduce((s: number, i: any) => s + (i.quantity || 0), 0),
                shippedQty: o.items.reduce((s: number, i: any) => s + (i.shippedQuantity || 0), 0)
            })),
            partialOrders: soPartial.slice(0, 5).map((o: any) => ({
                orderNumber: o.orderNumber,
                buyerName: o.buyerName,
                grandTotal: Number(o.grandTotal || 0),
                date: o.date,
                totalQty: o.items.reduce((s: number, i: any) => s + (i.quantity || 0), 0),
                shippedQty: o.items.reduce((s: number, i: any) => s + (i.shippedQuantity || 0), 0)
            }))
        },
        prSummary: {
            pending: prPending.length,
            executed: prExecuted.length,
            total: prOrders.length,
            pendingOrders: prPending.slice(0, 5).map(formatPR),
            executedOrders: prExecuted.slice(0, 5).map(formatPR)
        },
        opSummary: {
            pending: opPending.length,
            executed: opExecuted.length,
            total: opOrders.length,
            pendingOrders: opPending.slice(0, 5).map(formatPR),
            executedOrders: opExecuted.slice(0, 5).map(formatPR)
        },
        movements,
        recentDetailed,
        topSuppliers: topSuppliers.map((s: any) => ({
            name: s.receivedFrom,
            total: Number(s._sum.grandTotal || 0),
            count: s._count.id
        })),
        topBuyers: topBuyers.map((b: any) => ({
            name: b.buyerName,
            total: Number(b._sum.grandTotal || 0),
            count: b._count.id
        })),
        volume: {
            purchaseQty: Number(purchaseVol30d._sum?.quantity || 0),
            salesQty: Number(salesVol30d._sum?.quantity || 0)
        }
    });
}
