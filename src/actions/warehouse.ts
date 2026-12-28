"use server";

import { revalidatePath } from "next/cache";

/**
 * WAREHOUSE ACTIONS
 * Entry points for warehouse operations.
 * Use dynamic imports for services to satisfy build boundaries.
 */

export async function updateStockAction(data: {
    productId: string;
    warehouseId: string;
    quantity: number;
    vendorName?: string;
    type: "ADJUSTMENT" | "SALE" | "GOODS_RECEIPT";
    reference?: string;
}) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    await prisma.$transaction(async (tx: any) => {
        const vendorName = data.vendorName || "UMUM";
        await tx.stock.upsert({
            where: {
                productId_warehouseId_vendorName: {
                    productId: data.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName
                }
            },
            update: { quantity: { increment: data.quantity } },
            create: {
                productId: data.productId,
                warehouseId: data.warehouseId,
                vendorName: vendorName,
                quantity: data.quantity
            }
        });

        await tx.stockMovement.create({
            data: {
                productId: data.productId,
                warehouseId: data.warehouseId,
                vendorName: vendorName,
                quantity: data.quantity,
                type: data.type,
                reference: data.reference
            }
        });
    });

    revalidatePath("/warehouse");
    revalidatePath("/");
}

export async function getStockMovementsAction(filters?: {
    productId?: string;
    warehouseId?: string;
    type?: string;
}) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.stockMovement.findMany({
        where: filters,
        include: {
            product: { select: { name: true, sku: true } },
            warehouse: { select: { name: true } }
        },
        orderBy: { createdAt: 'desc' },
        take: 100
    });
}

export async function adjustStockAction(data: {
    productId: string;
    warehouseId: string;
    vendorName: string;
    type: "ADD" | "SUBTRACT" | "SET";
    amount: number;
    notes: string;
    adjustedBy: string;
}) {
    const { adjustStockService } = require("@/lib/services/warehouse-service");
    return await adjustStockService(data);
}

export async function getProductTrackingAction(productId: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getProductTrackingService } = require("@/lib/services/warehouse-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const isAdmin = session.user.role?.toUpperCase() === "ADMIN";
    return await getProductTrackingService(productId, session.user.id, session.user.prefix || null, isAdmin);
}
export async function getGoodsReceiptsAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const { serializeDecimal } = require("@/lib/utils");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const prisma = getPrisma();
    const rows = await prisma.goodsReceipt.findMany({
        where: { isVerified: false, isVoid: false },
        include: { items: { include: { product: true } } },
        orderBy: { createdAt: 'desc' }
    });
    return serializeDecimal(rows);
}

export async function submitGoodsReceiptVerificationAction(data: any) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const { verifyGoodsReceiptService } = require("@/lib/services/warehouse-service");
    const prisma = getPrisma();
    const receipt = await prisma.goodsReceipt.findUnique({
        where: { id: data.receiptId },
        include: { items: true }
    });

    const checkedItems: Record<string, number> = {};
    (data.items || []).forEach((item: any) => {
        if (item.id) {
            checkedItems[item.id] = Number(item.actualQuantity || 0);
        } else {
            const matched = receipt?.items?.find((ri: any) => ri.productId === item.productId);
            if (matched) checkedItems[matched.id] = Number(item.actualQuantity || 0);
        }
    });

    return await verifyGoodsReceiptService(data.receiptId, data.verifiedBy || session.user.name || "Warehouse Staff", checkedItems);
}

export async function verifyGoodsReceiptAction(receiptId: string, verifiedBy: string, checkedItems: Record<string, number>) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        const { verifyGoodsReceiptService } = require("@/lib/services/warehouse-service");
        return await verifyGoodsReceiptService(receiptId, verifiedBy, checkedItems);
    } catch (err: any) {
        console.error("[verifyGoodsReceiptAction] ERROR:", err);
        return { success: false, error: err?.message || "Gagal memverifikasi penerimaan barang." };
    }
}

export async function voidGoodsReceiptAction(id: string, reason: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const { voidGoodsReceiptService } = require("@/lib/services/warehouse-service");
    return await voidGoodsReceiptService(id, reason);
}

export async function bulkVerifyGoodsReceiptAction(verifiedBy: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const { bulkVerifyGoodsReceiptsService } = require("@/lib/services/warehouse-service");
    return await bulkVerifyGoodsReceiptsService(verifiedBy);
}

export async function runStockAuditAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const { runStockAuditService } = require("@/lib/services/warehouse-service");
    return await runStockAuditService();
}

export async function syncProductStockAction(productId: string) {
    const { getServerSession } = require("next-auth");
    const { getAuthOptions } = require("@/lib/auth");
    const { syncProductStockService } = require("@/lib/services/warehouse-service");
    
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");

    const role = session.user.role?.toUpperCase();
    if (!["ADMIN", "PURCHASE", "WAREHOUSE"].includes(role)) {
        throw new Error("Anda tidak memiliki izin untuk melakukan sinkronisasi stok");
    }

    return await syncProductStockService(productId, session.user.name || session.user.email || "SYSTEM");
}

export async function getStockCardAction(productId: string, startDate?: string, endDate?: string, warehouseId?: string) {
    const { getStockCardService } = require("@/lib/services/warehouse-service");
    return await getStockCardService(productId, startDate, endDate, warehouseId);
}

export async function transferStockAction(data: {
    productId: string;
    fromWarehouseId: string;
    fromVendorName: string;
    toWarehouseId: string;
    toVendorName: string;
    quantity: number;
    notes: string;
    transferredBy: string;
}) {
    const { transferStockService } = require("@/lib/services/warehouse-service");
    return await transferStockService(data);
}

export async function getDailyShippingScheduleAction(dateStr: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const startUtc = new Date(dateStr + "T00:00:00.000Z");
    const endUtc = new Date(dateStr + "T23:59:59.999Z");
    const minDate = new Date(startUtc.getTime() - 8 * 3600 * 1000);
    const maxDate = new Date(endUtc.getTime() + 8 * 3600 * 1000);

    const rawDeliveries = await prisma.salesDelivery.findMany({
        where: {
            isVoid: false,
            OR: [
                { date: { gte: minDate, lte: maxDate } },
                { createdAt: { gte: minDate, lte: maxDate } }
            ]
        },
        include: {
            warehouse: { select: { name: true } },
            items: {
                include: { product: true },
                orderBy: { id: "asc" }
            }
        },
        orderBy: [
            { buyerName: "asc" },
            { createdAt: "asc" }
        ]
    });

    // Filter strictly to the selected date (matching UTC or local WIB)
    const deliveries = rawDeliveries.filter((r: any) => {
        const d1 = new Date(r.date).toISOString().slice(0, 10);
        const d2 = new Date(r.createdAt).toISOString().slice(0, 10);
        const dLocal = new Date(new Date(r.date).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
        return d1 === dateStr || d2 === dateStr || dLocal === dateStr;
    });

    return deliveries.map((d: any) => {
        const inv = d.invoiceNumber || "";
        const isTRN = inv.startsWith("KB-TRN") || Number(d.taxRate || 0) > 0;
        const taxType = isTRN ? "KB-TRN" : "KB-TRD";

        return {
            id: d.id,
            deliveryNumber: d.deliveryNumber,
            invoiceNumber: inv,
            taxRate: Number(d.taxRate || 0),
            taxType: taxType,
            poNumber: d.poNumber || "",
            buyerName: d.buyerName || "",
            driver: d.vehicleNumber || "",
            warehouseName: d.warehouse?.name || "",
            salesPerson: d.salesPerson || "",
            date: d.date,
            items: d.items.map((it: any) => ({
                id: it.id,
                productId: it.productId,
                productName: it.product?.name || "Item",
                quantity: Number(it.quantity || 0),
                uom: it.uom || it.product?.uom || "UNIT"
            }))
        };
    });
}

export async function updateDeliveryDriverAction(deliveryId: string, driver: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const updated = await prisma.salesDelivery.update({
        where: { id: deliveryId },
        data: { vehicleNumber: driver }
    });

    revalidatePath("/warehouse");
    revalidatePath("/warehouse/jadwal-pengiriman");
    revalidatePath("/delivery");
    return { success: true, vehicleNumber: updated.vehicleNumber };
}

export async function getDailyPickupScheduleAction(dateStr: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const startUtc = new Date(dateStr + "T00:00:00.000Z");
    const endUtc = new Date(dateStr + "T23:59:59.999Z");
    const minDate = new Date(startUtc.getTime() - 8 * 3600 * 1000);
    const maxDate = new Date(endUtc.getTime() + 8 * 3600 * 1000);

    const rawReceipts = await prisma.goodsReceipt.findMany({
        where: {
            isVoid: false,
            OR: [
                { date: { gte: minDate, lte: maxDate } },
                { createdAt: { gte: minDate, lte: maxDate } }
            ]
        },
        include: {
            warehouse: { select: { name: true } },
            items: {
                include: { product: true },
                orderBy: { id: "asc" }
            }
        },
        orderBy: [
            { receivedFrom: "asc" },
            { createdAt: "asc" }
        ]
    });

    const receipts = rawReceipts.filter((r: any) => {
        const d1 = r.date ? new Date(r.date).toISOString().slice(0, 10) : "";
        const d2 = new Date(r.createdAt).toISOString().slice(0, 10);
        const dLocal = r.date ? new Date(new Date(r.date).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10) : "";
        const d2Local = new Date(new Date(r.createdAt).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
        return d1 === dateStr || d2 === dateStr || dLocal === dateStr || d2Local === dateStr;
    });

    return receipts.map((r: any) => {
        const notes = r.notes || "";
        const driverMatch = notes.match(/DRIVER:\s*([^\n;]+)/i);
        const driver = driverMatch ? driverMatch[1].trim() : "";
        const rNum = (r.receiptNumber || "").trim().toUpperCase();
        const isLPBD = rNum.startsWith("KB-LPBD") || Number(r.taxRate || 0) > 0;
        const taxType: "KB-LPB" | "KB-LPBD" = isLPBD ? "KB-LPBD" : "KB-LPB";

        return {
            id: r.id,
            receiptNumber: r.receiptNumber,
            formNumber: r.formNumber || "-",
            poNumber: r.formNumber || "-",
            vendorName: r.receivedFrom || "-",
            buyerName: r.receivedFrom || "-",
            warehouseName: r.warehouse?.name || "",
            salesPerson: r.salesPerson || "",
            taxRate: Number(r.taxRate || 0),
            taxType: taxType,
            driver: driver,
            date: r.date || r.createdAt,
            items: r.items.map((it: any) => ({
                id: it.id,
                productId: it.productId,
                productName: it.product?.name || "Item",
                quantity: Number(it.quantity || 0),
                uom: it.uom || it.product?.uom || "KARTON"
            }))
        };
    });
}

export async function updateReceiptDriverAction(receiptId: string, driver: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const existing = await prisma.goodsReceipt.findUnique({ where: { id: receiptId } });
    if (!existing) return { error: "Receipt not found" };

    let currentNotes = existing.notes || "";
    // Clean old driver notes cleanly
    currentNotes = currentNotes.replace(/DRIVER:\s*([^\n;]+)/gi, "").trim();
    currentNotes = currentNotes.replace(/;\s*;/g, ";").replace(/^;\s*|\s*;$/g, "").trim();

    if (driver) {
        currentNotes = currentNotes ? `${currentNotes}; DRIVER: ${driver.trim()}` : `DRIVER: ${driver.trim()}`;
    }

    const updated = await prisma.goodsReceipt.update({
        where: { id: receiptId },
        data: { notes: currentNotes }
    });

    revalidatePath("/warehouse/jadwal-pengiriman");
    revalidatePath("/purchase");
    return { success: true, notes: updated.notes };
}

export async function unloadDriverDeliveriesAction(dateStr: string, driverName: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const startUtc = new Date(dateStr + "T00:00:00.000Z");
    startUtc.setHours(startUtc.getHours() - 12);
    const endUtc = new Date(dateStr + "T23:59:59.999Z");
    endUtc.setHours(endUtc.getHours() + 12);

    const cleanDriver = driverName.trim();

    // 1. Clear vehicleNumber in SalesDelivery for this driver around this date
    await prisma.salesDelivery.updateMany({
        where: {
            AND: [
                {
                    OR: [
                        { date: { gte: startUtc, lte: endUtc } },
                        { createdAt: { gte: startUtc, lte: endUtc } }
                    ]
                },
                {
                    OR: [
                        { vehicleNumber: { equals: cleanDriver, mode: 'insensitive' } },
                        { vehicleNumber: { startsWith: cleanDriver, mode: 'insensitive' } },
                        { vehicleNumber: { contains: cleanDriver, mode: 'insensitive' } }
                    ]
                }
            ]
        },
        data: { vehicleNumber: "" }
    });

    // 2. Clear driver in ShippingMapping for this driver on this date
    await prisma.shippingMapping.updateMany({
        where: {
            date: { gte: startUtc, lte: endUtc },
            OR: [
                { driver: { equals: cleanDriver, mode: 'insensitive' } },
                { driver: { startsWith: cleanDriver, mode: 'insensitive' } },
                { driver: { contains: cleanDriver, mode: 'insensitive' } }
            ]
        },
        data: { driver: null }
    });

    // 3. Clear driver in GoodsReceipt notes around this date
    try {
        const receipts = await prisma.goodsReceipt.findMany({
            where: {
                isVoid: false,
                OR: [
                    { date: { gte: startUtc, lte: endUtc } },
                    { createdAt: { gte: startUtc, lte: endUtc } }
                ],
                notes: { contains: cleanDriver, mode: 'insensitive' }
            }
        });
        for (const r of receipts) {
            let currentNotes = r.notes || "";
            currentNotes = currentNotes.replace(/DRIVER:\s*([^\n;]+)/gi, "").trim();
            currentNotes = currentNotes.replace(/;\s*;/g, ";").replace(/^;\s*|\s*;$/g, "").trim();
            await prisma.goodsReceipt.update({
                where: { id: r.id },
                data: { notes: currentNotes }
            });
        }
    } catch (err) {
        console.error("Error clearing GoodsReceipt driver notes:", err);
    }

    revalidatePath("/warehouse");
    revalidatePath("/warehouse/jadwal-pengiriman");
    revalidatePath("/delivery");
    revalidatePath("/purchase");
    return { success: true };
}

export async function createManualPickupScheduleAction(data: {
    dateStr: string;
    poNumber?: string;
    vendorName: string;
    productName: string;
    quantity: number;
    driver?: string;
    taxType?: "KB-LPB" | "KB-LPBD";
    salesPerson?: string;
}) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    const { getServerSession } = require("next-auth");
    const { getAuthOptions } = require("@/lib/auth");

    const session = (await getServerSession(getAuthOptions())) as any;
    const userId = session?.user?.id || null;

    const startUtc = new Date(data.dateStr + "T00:00:00.000Z");
    const chosenTax = data.taxType === "KB-LPBD" ? "KB-LPBD" : "KB-LPB";
    const chosenSales = (data.salesPerson || "").trim().toUpperCase();
    const metaNotes = `TAX:${chosenTax}${chosenSales ? `;SALES:${chosenSales}` : ""}`;

    const created = await prisma.shippingMapping.create({
        data: {
            date: startUtc,
            category: "PICKUP",
            poNumber: data.poNumber?.trim() || null,
            buyerName: data.vendorName.trim().toUpperCase(),
            productName: data.productName.trim().toUpperCase(),
            quantity: Number(data.quantity || 0),
            driver: data.driver ? data.driver.trim().toUpperCase() : null,
            notes: metaNotes,
            createdById: userId
        }
    });

    revalidatePath("/warehouse/jadwal-pengiriman");
    return {
        id: created.id,
        date: created.date,
        category: created.category,
        taxType: chosenTax,
        salesPerson: chosenSales,
        poNumber: created.poNumber || "",
        buyerName: created.buyerName,
        productName: created.productName,
        quantity: created.quantity,
        driver: created.driver || "",
        notes: created.notes || ""
    };
}

export async function deleteShippingMappingAction(id: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    await prisma.shippingMapping.delete({ where: { id } }).catch(() => null);
    revalidatePath("/warehouse/jadwal-pengiriman");
    return { success: true };
}

export async function updateShippingMappingDriverAction(id: string, driver: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    await prisma.shippingMapping.update({
        where: { id },
        data: { driver: driver ? driver.trim().toUpperCase() : null }
    }).catch(console.error);
    revalidatePath("/warehouse/jadwal-pengiriman");
    return { success: true };
}

export async function saveSplitScheduleMappingAction(data: {
    dateStr: string;
    splits: Array<{
        mappingId?: string;
        deliveryId: string;
        deliveryItemId: string;
        category: "KB-TRN" | "KB-TRD" | "PICKUP";
        poNumber?: string;
        buyerName: string;
        productName: string;
        quantity: number;
        originalQuantity: number;
        driver?: string;
        isRemainder?: boolean;
        remainderCancelled?: boolean;
    }>;
}) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    const { getServerSession } = require("next-auth");
    const { getAuthOptions } = require("@/lib/auth");

    const session = (await getServerSession(getAuthOptions())) as any;
    const userId = session?.user?.id || null;
    const startUtc = new Date(data.dateStr + "T00:00:00.000Z");

    for (const item of data.splits) {
        const refTag = `SPLIT:${item.deliveryId}:${item.deliveryItemId}`;
        const statusNote = item.remainderCancelled ? "CANCELLED" : (item.isRemainder ? "REMAINDER" : "PART");
        const notes = `${refTag};${statusNote};ORIG:${item.originalQuantity}`;

        if (item.mappingId) {
            await prisma.shippingMapping.update({
                where: { id: item.mappingId },
                data: {
                    quantity: item.quantity,
                    driver: item.driver ? item.driver.trim().toUpperCase() : null,
                    notes: notes
                }
            }).catch(console.error);
        } else {
            const existing = await prisma.shippingMapping.findFirst({
                where: {
                    date: startUtc,
                    notes: { contains: `${refTag};${statusNote}` }
                }
            });

            if (existing) {
                await prisma.shippingMapping.update({
                    where: { id: existing.id },
                    data: {
                        quantity: item.quantity,
                        driver: item.driver ? item.driver.trim().toUpperCase() : null,
                        notes: notes
                    }
                });
            } else {
                await prisma.shippingMapping.create({
                    data: {
                        date: startUtc,
                        category: item.category,
                        poNumber: item.poNumber?.trim() || null,
                        buyerName: item.buyerName.trim().toUpperCase(),
                        productName: item.productName.trim().toUpperCase(),
                        quantity: item.quantity,
                        driver: item.driver ? item.driver.trim().toUpperCase() : null,
                        notes: notes,
                        createdById: userId
                    }
                });
            }
        }
    }

    revalidatePath("/warehouse/jadwal-pengiriman");
    return { success: true };
}

export async function saveShippingMappingBatchAction(data: {
    dateStr: string;
    category: "KB-TRN" | "KB-TRD" | "PICKUP";
    rows: Array<{
        poNumber?: string;
        buyerName: string;
        productName: string;
        quantity: number;
        driver?: string;
        notes?: string;
    }>;
}) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();
    const { getServerSession } = require("next-auth");
    const { getAuthOptions } = require("@/lib/auth");

    const session = (await getServerSession(getAuthOptions())) as any;
    const userId = session?.user?.id || null;

    const startUtc = new Date(data.dateStr + "T00:00:00.000Z");
    const endUtc = new Date(data.dateStr + "T23:59:59.999Z");

    await prisma.$transaction(async (tx: any) => {
        await tx.shippingMapping.deleteMany({
            where: {
                date: { gte: startUtc, lte: endUtc },
                category: data.category
            }
        });

        if (data.rows && data.rows.length > 0) {
            await tx.shippingMapping.createMany({
                data: data.rows.map(r => ({
                    date: startUtc,
                    category: data.category,
                    poNumber: r.poNumber?.trim() || null,
                    buyerName: r.buyerName?.trim() || "UMUM",
                    productName: r.productName?.trim() || "Item",
                    quantity: Number(r.quantity || 0),
                    driver: r.driver?.trim() || null,
                    notes: r.notes?.trim() || null,
                    createdById: userId
                }))
            });
        }
    });

    revalidatePath("/warehouse/jadwal-pengiriman");
    revalidatePath("/delivery");
    return { success: true };
}

export async function getShippingMappingsAction(dateStr: string, category?: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const startUtc = new Date(dateStr + "T00:00:00.000Z");
    const endUtc = new Date(dateStr + "T23:59:59.999Z");

    const whereClause: any = {
        date: { gte: startUtc, lte: endUtc }
    };
    if (category && category !== "ALL") {
        whereClause.category = category;
    }

    const mappings = await prisma.shippingMapping.findMany({
        where: whereClause,
        orderBy: [{ buyerName: 'asc' }, { createdAt: 'asc' }]
    });

    return mappings.map((m: any) => ({
        id: m.id,
        date: m.date,
        category: m.category,
        taxType: m.category as "KB-TRN" | "KB-TRD",
        poNumber: m.poNumber || "",
        buyerName: m.buyerName || "",
        productName: m.productName || "",
        quantity: Number(m.quantity || 0),
        driver: m.driver || "",
        notes: m.notes || "",
        createdAt: m.createdAt
    }));
}


