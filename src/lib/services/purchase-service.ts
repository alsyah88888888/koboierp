
import { revalidatePath } from "next/cache";

/**
 * PURCHASE SERVICES
 * Strictly server-side logic for purchase operations.
 */

export async function createPurchaseRequestService(data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const txDate = data.date ? new Date(data.date) : new Date();
        const dateStr = `${txDate.getFullYear()}${(txDate.getMonth() + 1).toString().padStart(2, '0')}${txDate.getDate().toString().padStart(2, '0')}`;
        let prefix = `KB-PR-${dateStr}-`;
        if (data.category === "PEMBELIAN") {
            const taxRatePercent = Number(data.taxRate || 0);
            const totalDiscountNominal = Number(data.totalDiscount || 0);
            const hasItemDisc = (data.items || []).some((i: any) => Number(i.discount || 0) > 0);
            const hasTaxOrDisc = taxRatePercent > 0 || totalDiscountNominal > 0 || hasItemDisc;
            prefix = hasTaxOrDisc ? `KB-PR-LPBD-${dateStr}-` : `KB-PR-LPB-${dateStr}-`;
        }
        const latest = await tx.purchaseRequest.findFirst({
            where: { number: { startsWith: prefix } },
            orderBy: { number: 'desc' }
        });

        let nextNum = 1;
        if (latest) {
            const parts = latest.number.split('-');
            const lastSeq = parseInt(parts[parts.length - 1]);
            if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
        }
        const number = `${prefix}${String(nextNum).padStart(3, '0')}`;

        const req = await tx.purchaseRequest.create({
            data: {
                number,
                date: txDate,
                requestedBy: { connect: { id: userId } },
                notes: data.notes,
                category: data.category,
                salesPerson: data.salesPerson,
                invoiceNumber: data.invoiceNumber,
                receiptNumber: data.receiptNumber,
                vendorName: data.vendorName || null,
                warehouseId: data.warehouseId || null,
                taxRate: Number(data.taxRate || 0),
                totalDiscount: Number(data.totalDiscount || 0),
                items: {
                    create: (data.items || []).map((i: any) => ({
                        productId: i.productId || null,
                        itemName: i.itemName,
                        quantity: Number(i.quantity),
                        estimatedPrice: Number(i.estimatedPrice),
                        discount: Number(i.discount || 0),
                        uom: i.uom || null
                    }))
                }
            }
        });

        revalidatePath("/purchase");
        revalidatePath("/");
        return { success: true, prNumber: req.number, pr: req };
    }, { timeout: 30000 });
}

export async function updatePurchaseRequestService(id: string, data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const pr = await tx.purchaseRequest.findUnique({
            where: { id }
        });

        if (!pr) throw new Error("Pengajuan tidak ditemukan");
        if (pr.status === "EXECUTED") {
            throw new Error("Pengajuan yang sudah terbayar tidak dapat diubah.");
        }

        // Update main request
        await tx.purchaseRequest.update({
            where: { id },
            data: {
                date: data.date ? new Date(data.date) : undefined,
                notes: data.notes,
                category: data.category,
                salesPerson: data.salesPerson,
                invoiceNumber: data.invoiceNumber,
                receiptNumber: data.receiptNumber,
                vendorName: data.vendorName !== undefined ? data.vendorName : undefined,
                warehouseId: data.warehouseId !== undefined ? data.warehouseId : undefined,
                taxRate: data.taxRate !== undefined ? Number(data.taxRate) : undefined,
                totalDiscount: data.totalDiscount !== undefined ? Number(data.totalDiscount) : undefined,
                updatedAt: new Date()
            }
        });

        // Sync items: delete old ones and create new ones
        await tx.purchaseRequestItem.deleteMany({
            where: { purchaseRequestId: id }
        });

        await tx.purchaseRequestItem.createMany({
            data: data.items.map((i: any) => ({
                purchaseRequestId: id,
                productId: i.productId || null,
                itemName: i.itemName,
                quantity: Number(i.quantity),
                estimatedPrice: Number(i.estimatedPrice),
                discount: Number(i.discount || 0),
                uom: i.uom || null
            }))
        });

        revalidatePath("/purchase");
        revalidatePath("/purchase/request");
        revalidatePath("/");

        return { success: true };
    }, { timeout: 30000 });
}

export async function createGoodsReceiptService(data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const cleanSalesPerson = String(data.salesPerson || "").trim().toUpperCase();
    if (!cleanSalesPerson || cleanSalesPerson === "-") {
        throw new Error("Sales / PIC (BC, PF, atau OWEN) wajib dipilih sebelum menyimpan LPB.");
    }
    data.salesPerson = cleanSalesPerson;

    const txDate = data.date || new Date();
    const day = String(txDate.getDate()).padStart(2, '0');
    const month = String(txDate.getMonth() + 1).padStart(2, '0');
    const year = txDate.getFullYear();
    const dateStr = `${day}${month}${year}`;

    return await prisma.$transaction(async (tx: any) => {
        // Use explicit flag from UI toggle if provided, fallback to value check
        const hasTaxOrDisc = data.hasTaxOrDisc === true || 
            ((Number(data.taxRate) || 0) > 0 || (Number(data.totalDiscount) || 0) > 0 || data.items.some((i: any) => (Number(i.discount) || 0) > 0));
            
        const prefix = hasTaxOrDisc ? `KB-LPBD-${dateStr}-` : `KB-LPB-${dateStr}-`;

        const latest = await tx.goodsReceipt.findFirst({
            where: { receiptNumber: { startsWith: prefix } },
            orderBy: { receiptNumber: 'desc' }
        });

        let nextNum = 1;
        if (latest) {
            const parts = latest.receiptNumber.split('-');
            const lastSeq = parseInt(parts[parts.length - 1]);
            if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
        }
        const receiptNumber = `${prefix}${String(nextNum).padStart(3, '0')}`;

        let grossAmount = 0;
        let totalItemDiscounts = 0;
        data.items.forEach((i: any) => {
            const lineGross = (Number(i.quantity) || 0) * (Number(i.purchasePrice) || 0);
            const lineDiscount = Number(i.discount || 0);
            grossAmount += lineGross;
            totalItemDiscounts += lineDiscount;
        });

        const subtotalExact = grossAmount - totalItemDiscounts;
        const totalDiscountNominal = Math.round(Number(data.totalDiscount) || 0);
        const taxRatePercent = Number(data.taxRate) || 0;
        
        const exactDpp = subtotalExact - totalDiscountNominal;
        const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
        const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;
        
        const subtotal = Math.round(subtotalExact);
        const taxAmount = Math.round(exactTaxAmount);
        const grandTotal = Math.round(exactDpp + exactTaxAmount);

        let updatedNotes = data.notes || "";
        if (data.cashbacks && Array.isArray(data.cashbacks)) {
            const cbSummary = data.cashbacks.map((cb: any) => `${cb.label}: ${cb.rate}%`).join(", ");
            updatedNotes = updatedNotes ? `${updatedNotes} | CB: ${cbSummary}` : `CB: ${cbSummary}`;
        }

        let finalFormNumber = data.formNumber?.trim() || null;
        if (!finalFormNumber) {
            const day = String(txDate.getDate()).padStart(2, "0");
            const month = String(txDate.getMonth() + 1).padStart(2, "0");
            const year = txDate.getFullYear();
            const poPrefix = `PO-${year}${month}${day}-`;

            const latestPo = await tx.goodsReceipt.findFirst({
                where: { formNumber: { startsWith: poPrefix } },
                orderBy: { formNumber: "desc" }
            });

            let nextPoNum = 1;
            if (latestPo && latestPo.formNumber) {
                const parts = latestPo.formNumber.split("-");
                const lastSeq = parseInt(parts[parts.length - 1]);
                if (!isNaN(lastSeq)) nextPoNum = lastSeq + 1;
            }
            finalFormNumber = `${poPrefix}${String(nextPoNum).padStart(3, "0")}`;
        }

        const receipt = await tx.goodsReceipt.create({
            data: {
                receiptNumber,
                formNumber: finalFormNumber,
                receivedFrom: data.receivedFrom || "CIBINONG",
                warehouse: { connect: { id: data.warehouseId } },
                salesPerson: data.salesPerson,
                notes: updatedNotes,
                date: txDate,
                createdBy: userId ? { connect: { id: userId } } : undefined,
                subtotal: subtotal,
                totalDiscount: totalDiscountNominal,
                taxRate: taxRatePercent,
                taxAmount: taxAmount,
                isTaxCreditable: data.isTaxCreditable !== undefined ? data.isTaxCreditable : true,
                grandTotal: grandTotal,
                cashbacks: data.cashbacks || [],
                isVerified: false,
                stockPosted: data.stockPosted !== false,
                purchaseRequestId: data.purchaseRequestId || null,
                paymentStatus: "PENDING",
                items: {
                    create: data.items.map((item: any) => ({
                        productId: item.productId,
                        quantity: item.quantity,
                        purchasePrice: item.purchasePrice as any,
                        discount: item.discount as any,
                        uom: item.uom
                    }))
                }
            }
        });

        const shouldPostStock = data.stockPosted !== false;
        if (shouldPostStock) {
        // Option A: Add stock at creation stage
        for (const item of data.items) {
            const vendorName = data.receivedFrom || "CIBINONG";
            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: data.warehouseId,
                        vendorName: vendorName
                    }
                },
                update: { quantity: { increment: item.quantity } },
                create: {
                    productId: item.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName,
                    quantity: item.quantity
                }
            });

            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName,
                    quantity: item.quantity,
                    type: "PURCHASE",
                    reference: receiptNumber
                }
            });
        }

        } // End if (shouldPostStock)

        // ─── FASE 2a: Create ProductLot for each item ───────────────────
        // Fetch the newly created GoodsReceiptItems to get their IDs
        const createdReceipt = await tx.goodsReceipt.findUnique({
            where: { id: receipt.id },
            include: { items: { include: { product: { select: { sku: true } } } } }
        });

        if (createdReceipt) {
            // Calculate total cashback percentage
            let cbPct = 0;
            if (data.cashbacks && Array.isArray(data.cashbacks)) {
                cbPct = data.cashbacks.reduce((sum: number, cb: any) => sum + (Number(cb.rate) || 0), 0);
            }

            // Count existing lots for this product on this date to generate sequence
            for (const grItem of createdReceipt.items) {
                const sku = grItem.product.sku.replace(/[^A-Z0-9]/gi, '').toUpperCase();
                const grDateStr = txDate.toISOString().slice(0, 10).replace(/-/g, '');
                const prefix = `LOT-${sku}-${grDateStr}-`;
                const latestLot = await tx.productLot.findFirst({
                    where: { lotNumber: { startsWith: prefix } },
                    orderBy: { lotNumber: 'desc' }
                });
                let lotSeq = 1;
                if (latestLot) {
                    const parts = latestLot.lotNumber.split('-');
                    const lastNum = parseInt(parts[parts.length - 1]);
                    if (!isNaN(lastNum)) lotSeq = lastNum + 1;
                }
                const lotNumber = `${prefix}${String(lotSeq).padStart(3, '0')}`;

                // --- Calculate Landed Cost ---
                const rawTotal = (Number(grItem.quantity) || 0) * (Number(grItem.purchasePrice) || 0);
                const netAfterItemDiscount = rawTotal - (Number(grItem.discount) || 0);
                // Proporsi diskon nota ke item ini
                const propDiscount = subtotal > 0 ? (netAfterItemDiscount / subtotal) * totalDiscountNominal : 0;
                const netAfterGlobalDiscount = netAfterItemDiscount - propDiscount;
                // Potong Cashback
                const netAfterCb = netAfterGlobalDiscount * (1 - (cbPct / 100));

                // --- PAJAK KAPITALISASI ---
                const isTaxCreditable = data.isTaxCreditable !== undefined ? data.isTaxCreditable : true;
                let finalNet = netAfterCb;
                if (!isTaxCreditable && taxRatePercent > 0) {
                    const dppBase = subtotal - totalDiscountNominal;
                    const proporsiDpp = dppBase > 0 ? (netAfterCb / dppBase) : 0;
                    const itemTax = proporsiDpp * taxAmount;
                    finalNet += itemTax;
                }

                // Landed Cost per Pcs
                const landedCost = (Number(grItem.quantity) || 0) > 0 ? finalNet / Number(grItem.quantity) : Number(grItem.purchasePrice);

                await tx.productLot.create({
                    data: {
                        lotNumber,
                        productId: grItem.productId,
                        grItemId: grItem.id,
                        supplierName: data.receivedFrom || "CIBINONG",
                        purchasePrice: grItem.purchasePrice,
                        landedCost: landedCost,
                        grNumber: receiptNumber,
                        grDate: txDate,
                        initialQty: grItem.quantity,
                        remainingQty: grItem.quantity
                    }
                });
            }
        }
        // ────────────────────────────────────────────────────────────────

        revalidatePath("/purchase", "layout");
        revalidatePath("/warehouse", "layout");
        revalidatePath("/finance", "layout");
        revalidatePath("/", "layout");

        return { success: true, id: receipt.id, receiptNumber };
    }, { timeout: 30000 });
}

export async function updateGoodsReceiptService(id: string, data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const cleanSalesPerson = String(data.salesPerson || "").trim().toUpperCase();
    if (!cleanSalesPerson || cleanSalesPerson === "-") {
        throw new Error("Sales / PIC (BC, PF, atau OWEN) wajib dipilih sebelum menyimpan LPB.");
    }
    data.salesPerson = cleanSalesPerson;

    return await prisma.$transaction(async (tx: any) => {
        const oldReceipt = await tx.goodsReceipt.findUnique({
            where: { id },
            include: { items: true }
        });

        if (!oldReceipt) throw new Error("Receipt not found");

        // 1. Revert Old Stock ONLY if stock was previously posted
        if (oldReceipt.stockPosted !== false) {
            for (const item of oldReceipt.items) {
                const vendorName = oldReceipt.receivedFrom || "CIBINONG";
                await tx.stock.upsert({
                    where: {
                        productId_warehouseId_vendorName: {
                            productId: item.productId,
                            warehouseId: oldReceipt.warehouseId,
                            vendorName: vendorName
                        }
                    },
                    create: {
                        productId: item.productId,
                        warehouseId: oldReceipt.warehouseId,
                        vendorName: vendorName,
                        quantity: -item.quantity
                    },
                    update: { quantity: { decrement: item.quantity } }
                });
            }
        }

        // Clean up previous StockMovements for this receipt so updating does not leave ghost movements
        await tx.stockMovement.deleteMany({
            where: {
                reference: { in: [oldReceipt.receiptNumber] },
                type: { in: ['PURCHASE', 'PURCHASE_UPDATE', 'PURCHASE_UPDATE_REVERT', 'GOODS_RECEIPT'] }
            }
        });

        // Old lots will be cascade deleted by goodsReceiptItem.deleteMany
        // ────────────────────────────────────────────────────────────────



        // 3. Recalculate Totals (Reuse logic from create)
        let grossAmount = 0;
        let totalItemDiscounts = 0;
        data.items.forEach((i: any) => {
            const lineGross = (Number(i.quantity) || 0) * (Number(i.purchasePrice) || 0);
            const lineDiscount = Number(i.discount || 0);
            grossAmount += lineGross;
            totalItemDiscounts += lineDiscount;
        });

        const subtotalExact = grossAmount - totalItemDiscounts;
        const totalDiscountNominal = Math.round(Number(data.totalDiscount) || 0);
        const taxRatePercent = Number(data.taxRate) || 0;
        
        const exactDpp = subtotalExact - totalDiscountNominal;
        const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
        const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;
        
        const subtotal = Math.round(subtotalExact);
        const taxAmount = Math.round(exactTaxAmount);
        const grandTotal = Math.round(exactDpp + exactTaxAmount);

        // ─── LOGIC: Auto-update Receipt Number if PKP status changes ─────
        let currentReceiptNumber = oldReceipt.receiptNumber;
        const txDate = data.date ? new Date(data.date) : (oldReceipt.date || new Date());
        
        const hasTaxOrDisc = (taxRatePercent > 0 || totalDiscountNominal > 0 || data.items.some((i: any) => (Number(i.discount) || 0) > 0));
        const isCurrentPKP = oldReceipt.receiptNumber.startsWith("KB-LPBD-");
        
        if (hasTaxOrDisc !== isCurrentPKP) {
            const day = String(txDate.getDate()).padStart(2, '0');
            const month = String(txDate.getMonth() + 1).padStart(2, '0');
            const year = txDate.getFullYear();
            const dateStr = `${day}${month}${year}`;
            const newPrefix = hasTaxOrDisc ? `KB-LPBD-${dateStr}-` : `KB-LPB-${dateStr}-`;
            
            const latest = await tx.goodsReceipt.findFirst({
                where: { receiptNumber: { startsWith: newPrefix } },
                orderBy: { receiptNumber: 'desc' }
            });

            let nextNum = 1;
            if (latest) {
                const parts = latest.receiptNumber.split('-');
                const lastSeq = parseInt(parts[parts.length - 1]);
                if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
            }
            currentReceiptNumber = `${newPrefix}${String(nextNum).padStart(3, '0')}`;
        }
        // ────────────────────────────────────────────────────────────────

        // Store cashback summary in notes if exists
        let updatedNotes = data.notes || "";
        if (data.cashbacks && Array.isArray(data.cashbacks)) {
            const cbSummary = data.cashbacks.map((cb: any) => `${cb.label}: ${cb.rate}%`).join(", ");
            updatedNotes = updatedNotes ? `${updatedNotes} | CB: ${cbSummary}` : `CB: ${cbSummary}`;
        }

        // 4. Update Header & Items
        // ─── Save old Lot allocations ───────────
        const oldLots = await tx.productLot.findMany({
            where: { grNumber: oldReceipt.receiptNumber },
            include: { allocations: true }
        });
        const savedAllocations: { productId: string, qty: number, hppAtTime: any, createdAt: Date, sdItemId: string }[] = [];
        for (const lot of oldLots) {
            for (const alloc of lot.allocations) {
                savedAllocations.push({
                    productId: lot.productId,
                    qty: alloc.qty,
                    hppAtTime: alloc.hppAtTime,
                    createdAt: alloc.createdAt,
                    sdItemId: alloc.sdItemId
                });
            }
        }
        
        await tx.goodsReceiptItem.deleteMany({ where: { receiptId: id } });

        await tx.goodsReceipt.update({
            where: { id },
            data: {
                receiptNumber: currentReceiptNumber, // Update number if prefix changed
                formNumber: data.formNumber?.trim() || null,
                receivedFrom: data.receivedFrom,
                warehouse: { connect: { id: data.warehouseId } },
                salesPerson: data.salesPerson,
                notes: updatedNotes,
                date: txDate,
                subtotal: subtotal,
                totalDiscount: totalDiscountNominal,
                taxRate: taxRatePercent,
                taxAmount: taxAmount,
                isTaxCreditable: data.isTaxCreditable !== undefined ? data.isTaxCreditable : true,
                grandTotal: grandTotal,
                cashbacks: data.cashbacks || [],
                stockPosted: true,
                items: {
                    create: data.items.map((item: any) => ({
                        productId: item.productId,
                        quantity: item.quantity,
                        purchasePrice: item.purchasePrice as any,
                        discount: item.discount as any,
                        uom: item.uom
                    }))
                }
            }
        });

        // 4. Apply New Stock (Always for Option A update)
        if (true) {
            for (const item of data.items) {
                const vendorName = data.receivedFrom || "CIBINONG";
                await tx.stock.upsert({
                    where: {
                        productId_warehouseId_vendorName: {
                            productId: item.productId,
                            warehouseId: data.warehouseId,
                            vendorName: vendorName
                        }
                    },
                    update: { quantity: { increment: item.quantity } },
                    create: {
                        productId: item.productId,
                        warehouseId: data.warehouseId,
                        vendorName: vendorName,
                        quantity: item.quantity
                    }
                });

                await tx.stockMovement.create({
                    data: {
                        productId: item.productId,
                        warehouseId: data.warehouseId,
                        vendorName: vendorName,
                        quantity: item.quantity,
                        type: "PURCHASE",
                        reference: currentReceiptNumber,
                        createdAt: txDate
                    }
                });
            }
        }

        // ─── Create new ProductLots for the updated items ───────────────
        const updatedReceipt = await tx.goodsReceipt.findUnique({
            where: { id },
            include: { items: { include: { product: { select: { sku: true } } } } }
        });
        if (updatedReceipt) {
            // Calculate total cashback percentage
            let cbPct = 0;
            if (data.cashbacks && Array.isArray(data.cashbacks)) {
                cbPct = data.cashbacks.reduce((sum: number, cb: any) => sum + (Number(cb.rate) || 0), 0);
            }

            for (const grItem of updatedReceipt.items) {
                const sku = grItem.product.sku.replace(/[^A-Z0-9]/gi, '').toUpperCase();
                const grDateStr = txDate.toISOString().slice(0, 10).replace(/-/g, '');
                const prefix = `LOT-${sku}-${grDateStr}-`;
                const latestLot = await tx.productLot.findFirst({
                    where: { lotNumber: { startsWith: prefix } },
                    orderBy: { lotNumber: 'desc' }
                });
                let lotSeq = 1;
                if (latestLot) {
                    const parts = latestLot.lotNumber.split('-');
                    const lastNum = parseInt(parts[parts.length - 1]);
                    if (!isNaN(lastNum)) lotSeq = lastNum + 1;
                }
                const lotNumber = `${prefix}${String(lotSeq).padStart(3, '0')}`;

                // --- Calculate Landed Cost ---
                const rawTotal = (Number(grItem.quantity) || 0) * (Number(grItem.purchasePrice) || 0);
                const netAfterItemDiscount = rawTotal - (Number(grItem.discount) || 0);
                // Proporsi diskon nota ke item ini
                const propDiscount = subtotal > 0 ? (netAfterItemDiscount / subtotal) * totalDiscountNominal : 0;
                const netAfterGlobalDiscount = netAfterItemDiscount - propDiscount;
                // Potong Cashback
                const netAfterCb = netAfterGlobalDiscount * (1 - (cbPct / 100));

                // --- PAJAK KAPITALISASI ---
                const isTaxCreditable = data.isTaxCreditable !== undefined ? data.isTaxCreditable : true;
                let finalNet = netAfterCb;
                if (!isTaxCreditable && taxRatePercent > 0) {
                    const dppBase = subtotal - totalDiscountNominal;
                    const proporsiDpp = dppBase > 0 ? (netAfterCb / dppBase) : 0;
                    const itemTax = proporsiDpp * taxAmount;
                    finalNet += itemTax;
                }

                // Landed Cost per Pcs
                const landedCost = (Number(grItem.quantity) || 0) > 0 ? finalNet / Number(grItem.quantity) : Number(grItem.purchasePrice);

                await tx.productLot.create({
                    data: {
                        lotNumber,
                        productId: grItem.productId,
                        grItemId: grItem.id,
                        supplierName: data.receivedFrom || "CIBINONG",
                        purchasePrice: grItem.purchasePrice,
                        landedCost: landedCost,
                        grNumber: currentReceiptNumber,
                        grDate: txDate,
                        initialQty: grItem.quantity,
                        remainingQty: grItem.quantity
                    }
                });
            }
        }
        
        // ─── Restore Lot Allocations ───────────────
        if (updatedReceipt) {
            for (const alloc of savedAllocations) {
                // Find a new lot for this productId that has enough remainingQty, or just any new lot
                const newLot = await tx.productLot.findFirst({
                    where: { grNumber: currentReceiptNumber, productId: alloc.productId },
                    orderBy: { remainingQty: 'desc' }
                });
                if (newLot) {
                    const consume = Math.min(alloc.qty, newLot.remainingQty);
                    if (consume > 0) {
                        await tx.lotAllocation.create({
                            data: {
                                lotId: newLot.id,
                                sdItemId: alloc.sdItemId,
                                qty: consume,
                                hppAtTime: alloc.hppAtTime,
                                createdAt: alloc.createdAt
                            }
                        });
                        await tx.productLot.update({
                            where: { id: newLot.id },
                            data: { remainingQty: { decrement: consume } }
                        });
                    }
                }
            }
        }
        // ────────────────────────────────────────────────────────────────

        revalidatePath("/purchase", "layout");
        revalidatePath("/warehouse", "layout");
        revalidatePath("/finance", "layout");
        revalidatePath("/", "layout");

        return { success: true, receiptNumber: currentReceiptNumber };
    }, { timeout: 30000 });
}


export async function createPurchaseReturnService(data: any, userId: string) {

    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const today = new Date();
        const dateStr = `${today.getFullYear()}${(today.getMonth() + 1).toString().padStart(2, '0')}${today.getDate().toString().padStart(2, '0')}`;
        const prefix = `RET-PUR-${dateStr}-`;
        
        const latest = await tx.purchaseReturn.findFirst({
            where: { returnNumber: { startsWith: prefix } },
            orderBy: { returnNumber: 'desc' }
        });

        let nextNum = 1;
        if (latest) {
            const parts = latest.returnNumber.split('-');
            const lastSeq = parseInt(parts[parts.length - 1]);
            if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
        }
        const returnNumber = `${prefix}${String(nextNum).padStart(3, '0')}`;

        const receipt = await tx.goodsReceipt.findUnique({
            where: { id: data.receiptId },
            include: { items: true }
        });

        if (!receipt) throw new Error("Referensi LPB tidak ditemukan");

        const ret = await tx.purchaseReturn.create({
            data: {
                returnNumber,
                receiptId: data.receiptId,
                notes: data.notes,
                createdBy: userId ? { connect: { id: userId } } : undefined,
                items: {
                    create: data.items.map((i: any) => ({
                        productId: i.productId,
                        quantity: i.quantity,
                        reason: i.reason
                    }))
                }
            }
        });

        for (const item of data.items) {
            const vendorName = receipt.receivedFrom || "CIBINONG";
            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: receipt.warehouseId,
                        vendorName: vendorName
                    }
                },
                create: {
                    productId: item.productId,
                    warehouseId: receipt.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity
                },
                update: { quantity: { decrement: item.quantity } }
            });

            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: receipt.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity,
                    type: "PURCHASE_RETURN",
                    reference: returnNumber
                }
            });

            // ─── Fase 3: Decrement lot remainingQty for purchase return ─
            // Find the active lot for this product from this GR
            const activeLot = await tx.productLot.findFirst({
                where: {
                    productId: item.productId,
                    grNumber: receipt.receiptNumber,
                    isVoided: false
                },
                orderBy: { grDate: 'asc' }
            });
            if (activeLot) {
                const newRemaining = Math.max(0, activeLot.remainingQty - item.quantity);
                await tx.productLot.update({
                    where: { id: activeLot.id },
                    data: { remainingQty: newRemaining }
                });
            }
            // ────────────────────────────────────────────────────────────
        }

        revalidatePath("/purchase");
        revalidatePath("/warehouse");
        revalidatePath("/finance");
        revalidatePath("/");
        
        return ret;
    }, { timeout: 30000 });
}

export async function updatePurchaseRequestStatusService(id: string, status: string, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const pr = await tx.purchaseRequest.findUnique({
            where: { id },
            include: { items: { include: { product: true } } }
        });

        if (!pr) throw new Error("Pengajuan tidak ditemukan.");

        const data: any = { status };
        if (status === "APPROVED_BY_ADMIN") {
            data.approvedById = userId;
            data.approvedAt = new Date();
        } else if (status === "VERIFIED_BY_FINANCE") {
            data.verifiedById = userId;
            data.verifiedAt = new Date();

            // IF category === "PEMBELIAN" and not already converted to GoodsReceipt
            if (pr.category === "PEMBELIAN" && !pr.goodsReceiptId) {
                // Determine warehouse
                let targetWarehouseId = pr.warehouseId;
                if (!targetWarehouseId) {
                    const defaultWh = await tx.warehouse.findFirst();
                    targetWarehouseId = defaultWh?.id;
                }
                if (!targetWarehouseId) throw new Error("Gudang tujuan tidak ditemukan.");

                const txDate = pr.date || new Date();
                const day = String(txDate.getDate()).padStart(2, "0");
                const month = String(txDate.getMonth() + 1).padStart(2, "0");
                const year = txDate.getFullYear();
                const dateStr = `${day}${month}${year}`;

                const taxRatePercent = Number(pr.taxRate || 0);
                const totalDiscountNominal = Number(pr.totalDiscount || 0);
                const hasItemDisc = pr.items.some((i: any) => Number(i.discount || 0) > 0);
                const hasTaxOrDisc = taxRatePercent > 0 || totalDiscountNominal > 0 || hasItemDisc;

                const prefix = hasTaxOrDisc ? `KB-LPBD-${dateStr}-` : `KB-LPB-${dateStr}-`;

                const latest = await tx.goodsReceipt.findFirst({
                    where: { receiptNumber: { startsWith: prefix } },
                    orderBy: { receiptNumber: "desc" }
                });

                let nextNum = 1;
                if (latest) {
                    const parts = latest.receiptNumber.split("-");
                    const lastSeq = parseInt(parts[parts.length - 1]);
                    if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
                }
                const receiptNumber = `${prefix}${String(nextNum).padStart(3, "0")}`;

                let grossAmount = 0;
                let totalItemDiscounts = 0;
                pr.items.forEach((i: any) => {
                    const lineGross = (Number(i.quantity) || 0) * (Number(i.estimatedPrice) || 0);
                    const lineDiscount = Number(i.discount || 0);
                    grossAmount += lineGross;
                    totalItemDiscounts += lineDiscount;
                });

                const subtotalExact = grossAmount - totalItemDiscounts;
                const exactDpp = subtotalExact - totalDiscountNominal;
                const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
                const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;

                const subtotal = Math.round(subtotalExact);
                const taxAmount = Math.round(exactTaxAmount);
                const grandTotal = Math.round(exactDpp + exactTaxAmount);

                // Generate sequential PO Tracking Number (PO-YYYYMMDD-XXX)
                const poDateStr = `${year}${month}${day}`;
                const poPrefix = `PO-${poDateStr}-`;
                const latestPo = await tx.goodsReceipt.findFirst({
                    where: { formNumber: { startsWith: poPrefix } },
                    orderBy: { formNumber: "desc" }
                });

                let nextPoNum = 1;
                if (latestPo && latestPo.formNumber) {
                    const parts = latestPo.formNumber.split("-");
                    const lastSeq = parseInt(parts[parts.length - 1]);
                    if (!isNaN(lastSeq)) nextPoNum = lastSeq + 1;
                }
                const poTrackingNumber = `${poPrefix}${String(nextPoNum).padStart(3, "0")}`;

                const gr = await tx.goodsReceipt.create({
                    data: {
                        receiptNumber,
                        formNumber: poTrackingNumber,
                        receivedFrom: pr.vendorName || "CIBINONG",
                        warehouseId: targetWarehouseId,
                        salesPerson: pr.salesPerson || "UMUM",
                        notes: `Dari Pengajuan: ${pr.number}${pr.notes ? " - " + pr.notes : ""}`,
                        date: txDate,
                        createdById: userId,
                        subtotal: subtotal,
                        totalDiscount: totalDiscountNominal,
                        taxRate: taxRatePercent,
                        taxAmount: taxAmount,
                        isTaxCreditable: true,
                        grandTotal: grandTotal,
                        isVerified: false,
                        stockPosted: false, // STOK BELUM MASUK HINGGA DIVERIFIKASI GUDANG!
                        paymentStatus: "PENDING",
                        purchaseRequestId: pr.id,
                        items: {
                            create: pr.items.map((item: any) => ({
                                productId: item.productId,
                                quantity: item.quantity,
                                purchasePrice: item.estimatedPrice,
                                discount: item.discount || 0,
                                uom: item.uom || item.product?.uom || "KARTON"
                            }))
                        }
                    }
                });

                data.goodsReceiptId = gr.id;
                data.receiptNumber = gr.receiptNumber;
            }
        } else if (status === "REJECTED") {
            // Rejected
        }

        const res = await tx.purchaseRequest.update({
            where: { id },
            data
        });

        revalidatePath("/purchase");
        revalidatePath("/warehouse");
        revalidatePath("/operational");
        revalidatePath("/finance");
        return { success: true, request: res };
    }, { timeout: 30000 });
}

export async function executePurchaseRequestService(id: string, paymentData: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const pr = await tx.purchaseRequest.findUnique({
            where: { id },
            include: { items: true }
        });

        if (!pr) throw new Error("Pengajuan tidak ditemukan");
        if (pr.status !== "VERIFIED_BY_FINANCE") {
            throw new Error("Pengajuan harus diverifikasi Finance terlebih dahulu");
        }

        const skipBankDeduction = Boolean(paymentData?.skipBankDeduction);
        const alreadyRecordedInRekon = skipBankDeduction && Boolean(paymentData?.alreadyRecordedInRekon);
        if (!alreadyRecordedInRekon && !paymentData?.accountId) {
            throw new Error("Akun biaya wajib dipilih.");
        }
        if (!skipBankDeduction && !paymentData?.bankAccountId) {
            throw new Error("Akun biaya dan sumber dana Kas/Bank wajib dipilih.");
        }

        const [expenseAcc, bankAcc] = await Promise.all([
            alreadyRecordedInRekon
                ? Promise.resolve(null)
                : tx.financeAccount.findUnique({ where: { id: paymentData.accountId } }),
            skipBankDeduction
                ? tx.financeAccount.findUnique({ where: { code: "113" } })
                : tx.financeAccount.findUnique({ where: { id: paymentData.bankAccountId } })
        ]);
        if ((!alreadyRecordedInRekon && !expenseAcc) || !bankAcc) {
            throw new Error(
                skipBankDeduction
                    ? "Akun biaya atau Akun Kliring Operasional (113) tidak ditemukan."
                    : "Akun biaya atau rekening Kas/Bank tidak ditemukan."
            );
        }
        if (!skipBankDeduction && (bankAcc.code === "102" || bankAcc.code === "103" || bankAcc.code === "110")) {
            throw new Error("Silakan pilih salah satu rekening Kas/Bank aktif (101, 106, 107, 108, 109).");
        }

        const totalAmount = pr.items.reduce((acc: number, item: any) => acc + (item.quantity * Number(item.estimatedPrice)), 0);
        const execDate = pr.date || new Date();
        const bankLabel = skipBankDeduction
            ? "Kliring Dana Operasional (Tanpa Potong Rekening)"
            : ((!paymentData.bank || paymentData.bank === "BANK") ? bankAcc.name : paymentData.bank);

        // 1. Create Finance Transaction
        const transaction = await tx.financeTransaction.create({
            data: {
                transactionType: "PAYMENT",
                bank: bankLabel,
                date: execDate,
                referenceNumber: pr.number,
                description: `Payment for PR: ${pr.number} - ${pr.notes || ""}`,
                amount: totalAmount,
                category: pr.category,
                salesPerson: pr.salesPerson,
                invoiceNumber: pr.invoiceNumber,
                receiptNumber: pr.receiptNumber,
                createdById: userId
            }
        });

        // 2. Journal Entries
        // When the bank mutation/rekon import already booked 6xx expense, book the
        // PR clearing entry symmetrically (Debit 113 / Credit 113) so Laba Rugi
        // does not double-count the same expense while Operasional keeps PR visibility.
        await tx.journalEntry.create({
            data: {
                description: alreadyRecordedInRekon
                    ? `Execution PR ${pr.number} (Kliring Rekon — beban sudah tercatat di Rekon Bank)`
                    : `Execution PR: ${pr.number}`,
                amount: totalAmount,
                type: "DEBIT",
                accountId: alreadyRecordedInRekon ? bankAcc.id : paymentData.accountId,
                transactionId: transaction.id,
                date: execDate,
                createdById: userId
            }
        });

        // Credit Bank or Clearing Account 113 (if non-cash/skipBankDeduction)
        await tx.journalEntry.create({
            data: {
                description: skipBankDeduction
                    ? `Payment ${pr.number}: Non-Kas / Kliring Operasional (Tanpa Potong Rekening)`
                    : `Payment ${pr.number}: ${bankLabel}`,
                amount: totalAmount,
                type: "CREDIT",
                accountId: bankAcc.id,
                transactionId: transaction.id,
                date: execDate,
                createdById: userId
            }
        });

        // 3. Update PR Status
        await tx.purchaseRequest.update({
            where: { id },
            data: { status: "EXECUTED" }
        });

        revalidatePath("/purchase");
        revalidatePath("/operational");
        revalidatePath("/finance");
        revalidatePath("/accounting");
        revalidatePath("/");

        return { success: true, transactionId: transaction.id };
    }, { timeout: 30000 });
}

export async function deletePurchaseReturnService(id: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const ret = await tx.purchaseReturn.findUnique({
            where: { id },
            include: { 
                items: true,
                receipt: true
            }
        });

        if (!ret) throw new Error("Return record not found");

        for (const item of ret.items) {
            const vendorName = ret.receipt.receivedFrom || "CIBINONG";
            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: ret.receipt.warehouseId,
                        vendorName: vendorName
                    }
                },
                create: {
                    productId: item.productId,
                    warehouseId: ret.receipt.warehouseId,
                    vendorName: vendorName,
                    quantity: item.quantity
                },
                update: { quantity: { increment: item.quantity } }
            });

            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: ret.receipt.warehouseId,
                    vendorName: vendorName,
                    quantity: item.quantity,
                    type: "PURCHASE_RETURN_DELETE",
                    reference: ret.returnNumber
                }
            });

            // Restore Lot Quantity
            const activeLot = await tx.productLot.findFirst({
                where: {
                    productId: item.productId,
                    grNumber: ret.receipt.receiptNumber,
                    isVoided: false
                }
            });
            if (activeLot) {
                await tx.productLot.update({
                    where: { id: activeLot.id },
                    data: { remainingQty: { increment: item.quantity } }
                });
            }
        }

        await tx.purchaseReturnItem.deleteMany({ where: { purchaseReturnId: id } });
        await tx.purchaseReturn.delete({ where: { id } });

        revalidatePath("/purchase");
        revalidatePath("/warehouse");
        revalidatePath("/");

        return { success: true };
    }, { timeout: 30000 });
}

export async function getPurchaseRequestSummaryService() {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const [pending, approved, verified, items] = await Promise.all([
        prisma.purchaseRequest.count({ where: { status: "PENDING" } }),
        prisma.purchaseRequest.count({ where: { status: "APPROVED_BY_ADMIN" } }),
        prisma.purchaseRequest.count({ where: { status: "VERIFIED_BY_FINANCE" } }),
        prisma.purchaseRequestItem.findMany({
            where: { purchaseRequest: { status: { not: "REJECTED" } } },
            select: { quantity: true, estimatedPrice: true }
        })
    ]);

    const totalEstimation = items.reduce((acc: number, item: any) => {
        return acc + (item.quantity * Number(item.estimatedPrice));
    }, 0);

    return {
        pending,
        approved,
        verified,
        totalEstimation
    };
}

export async function getNextPoTrackingNumberService(targetDate?: string | Date) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const d = targetDate ? new Date(targetDate) : new Date();
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    const poPrefix = `PO-${year}${month}${day}-`;

    const latest = await prisma.goodsReceipt.findFirst({
        where: { formNumber: { startsWith: poPrefix } },
        orderBy: { formNumber: "desc" }
    });

    let nextPoNum = 1;
    if (latest && latest.formNumber) {
        const parts = latest.formNumber.split("-");
        const lastSeq = parseInt(parts[parts.length - 1]);
        if (!isNaN(lastSeq)) nextPoNum = lastSeq + 1;
    }
    return { poNumber: `${poPrefix}${String(nextPoNum).padStart(3, "0")}` };
}

