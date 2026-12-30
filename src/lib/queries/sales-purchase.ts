import { getPrisma } from "@/lib/prisma";
import { serializeDecimal } from "@/lib/utils";

export interface PeriodQueryParams {
    month?: number;
    year?: number;
    date?: string;
    search?: string;
    allPeriods?: boolean;
}

function buildPaddedRange(params: PeriodQueryParams): { start: Date; end: Date } | null {
    if (params.allPeriods) return null;

    if (params.date) {
        const parsed = new Date(params.date);
        if (!Number.isNaN(parsed.getTime())) {
            const start = new Date(parsed);
            start.setDate(start.getDate() - 1);
            start.setHours(0, 0, 0, 0);
            const end = new Date(parsed);
            end.setDate(end.getDate() + 2);
            end.setHours(0, 0, 0, 0);
            return { start, end };
        }
    }

    const now = new Date();
    const year = params.year || now.getFullYear();
    const month = params.month || (now.getMonth() + 1);

    // Pad +/- 1 day to avoid UTC vs WIB (UTC+7) month-boundary mismatches
    const start = new Date(year, month - 1, 1);
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);

    const end = new Date(year, month, 1);
    end.setDate(end.getDate() + 1);
    end.setHours(23, 59, 59, 999);

    return { start, end };
}

export async function querySalesData(params: PeriodQueryParams = {}) {
    const prisma = getPrisma();
    const range = buildPaddedRange(params);
    const search = (params.search || "").trim();

    const deliveryWhere: any = {};
    if (range) {
        deliveryWhere.createdAt = { gte: range.start, lte: range.end };
    }
    if (search) {
        deliveryWhere.OR = [
            { deliveryNumber: { contains: search, mode: "insensitive" } },
            { invoiceNumber: { contains: search, mode: "insensitive" } },
            { poNumber: { contains: search, mode: "insensitive" } },
            { buyerName: { contains: search, mode: "insensitive" } },
            { recipient: { contains: search, mode: "insensitive" } },
            { salesPerson: { contains: search, mode: "insensitive" } },
            { order: { proformaNumber: { contains: search, mode: "insensitive" } } },
            { order: { orderNumber: { contains: search, mode: "insensitive" } } },
        ];
    }

    const orderWhere: any = {};
    if (range) {
        // Always include active/open SOs across statuses so SalesModal can convert older SOs into SJ
        orderWhere.OR = [
            { date: { gte: range.start, lte: range.end } },
            { createdAt: { gte: range.start, lte: range.end } },
            { status: { in: ["DRAFT", "OPEN", "CONFIRMED", "PARTIAL", "REVISI"] } },
        ];
    }
    if (search) {
        const searchOr = [
            { orderNumber: { contains: search, mode: "insensitive" } },
            { proformaNumber: { contains: search, mode: "insensitive" } },
            { poNumber: { contains: search, mode: "insensitive" } },
            { invoiceNumber: { contains: search, mode: "insensitive" } },
            { buyerName: { contains: search, mode: "insensitive" } },
            { recipient: { contains: search, mode: "insensitive" } },
            { salesPerson: { contains: search, mode: "insensitive" } },
        ];
        if (orderWhere.OR) {
            orderWhere.AND = [{ OR: orderWhere.OR }, { OR: searchOr }];
            delete orderWhere.OR;
        } else {
            orderWhere.OR = searchOr;
        }
    }

    const [rawDeliveries, rawSalesOrders] = await Promise.all([
        prisma.salesDelivery.findMany({
            where: deliveryWhere,
            ...(params.allPeriods ? { take: 500 } : {}),
            select: {
                id: true,
                deliveryNumber: true,
                invoiceNumber: true,
                poNumber: true,
                buyerName: true,
                recipient: true,
                salesPerson: true,
                date: true,
                createdAt: true,
                warehouseId: true,
                paymentStatus: true,
                subtotal: true,
                totalDiscount: true,
                taxRate: true,
                taxAmount: true,
                grandTotal: true,
                paidAmount: true,
                isVoid: true,
                voidReason: true,
                vehicleNumber: true,
                orderId: true,
                taxInvoiceNumber: true,
                taxInvoiceDate: true,
                warehouse: { select: { id: true, name: true } },
                order: { select: { id: true, orderNumber: true, proformaNumber: true, date: true } },
                items: {
                    select: {
                        id: true,
                        productId: true,
                        orderItemId: true,
                        quantity: true,
                        salesPrice: true,
                        discount: true,
                        uom: true,
                        vendorName: true,
                        product: { select: { id: true, sku: true, name: true, uom: true } },
                        lotAllocations: { take: 1, select: { lotId: true } }
                    }
                }
            },
            orderBy: { createdAt: "desc" }
        }).catch(() => []),
        (prisma as any).salesOrder.findMany({
            where: orderWhere,
            ...(params.allPeriods ? { take: 500 } : {}),
            select: {
                id: true,
                orderNumber: true,
                proformaNumber: true,
                poNumber: true,
                invoiceNumber: true,
                status: true,
                recipient: true,
                buyerName: true,
                salesPerson: true,
                date: true,
                warehouseId: true,
                subtotal: true,
                totalDiscount: true,
                taxRate: true,
                taxAmount: true,
                grandTotal: true,
                revision: true,
                revisionNote: true,
                items: {
                    select: {
                        id: true,
                        productId: true,
                        quantity: true,
                        shippedQuantity: true,
                        salesPrice: true,
                        discount: true,
                        uom: true,
                        vendorName: true,
                        product: { select: { id: true, sku: true, name: true, uom: true } }
                    }
                },
                deliveries: {
                    where: { isVoid: false },
                    select: {
                        id: true,
                        items: {
                            select: {
                                productId: true,
                                orderItemId: true,
                                quantity: true,
                            }
                        }
                    }
                }
            },
            orderBy: { date: "desc" }
        }).catch(() => [])
    ]);

    return {
        deliveries: serializeDecimal(rawDeliveries),
        salesOrders: serializeDecimal(rawSalesOrders),
    };
}

export async function queryPurchaseData(params: PeriodQueryParams = {}) {
    const prisma = getPrisma();
    const range = buildPaddedRange(params);
    const search = (params.search || "").trim();

    const receiptWhere: any = {};
    if (range) {
        receiptWhere.OR = [
            { date: { gte: range.start, lte: range.end } },
            { createdAt: { gte: range.start, lte: range.end } },
        ];
    }
    if (search) {
        const searchOr = [
            { receiptNumber: { contains: search, mode: "insensitive" } },
            { receivedFrom: { contains: search, mode: "insensitive" } },
            { formNumber: { contains: search, mode: "insensitive" } },
            { salesPerson: { contains: search, mode: "insensitive" } },
            { taxInvoiceNumber: { contains: search, mode: "insensitive" } },
        ];
        if (receiptWhere.OR) {
            receiptWhere.AND = [{ OR: receiptWhere.OR }, { OR: searchOr }];
            delete receiptWhere.OR;
        } else {
            receiptWhere.OR = searchOr;
        }
    }

    const rawReceipts = await prisma.goodsReceipt.findMany({
        where: receiptWhere,
        ...(params.allPeriods ? { take: 500 } : {}),
        select: {
            id: true,
            receiptNumber: true,
            receivedFrom: true,
            formNumber: true,
            date: true,
            taxInvoiceDate: true,
            taxInvoiceNumber: true,
            salesPerson: true,
            warehouseId: true,
            isVerified: true,
            paymentStatus: true,
            subtotal: true,
            totalDiscount: true,
            taxRate: true,
            taxAmount: true,
            isTaxCreditable: true,
            grandTotal: true,
            paidAmount: true,
            createdAt: true,
            isVoid: true,
            voidReason: true,
            notes: true,
            cashbacks: true,
            warehouse: { select: { id: true, name: true } },
            items: {
                select: {
                    id: true,
                    productId: true,
                    quantity: true,
                    purchasePrice: true,
                    discount: true,
                    uom: true,
                    product: { select: { id: true, sku: true, name: true, uom: true, barcode: true } }
                }
            }
        },
        orderBy: { createdAt: "desc" }
    }).catch(() => []);

    return {
        receipts: serializeDecimal(rawReceipts),
    };
}
