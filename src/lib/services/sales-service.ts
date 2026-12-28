import { createRequire } from "module";
const require = createRequire(import.meta.url);

function revalidatePath(path: string) {
    try {
        const { revalidatePath: nextRevalidatePath } = require("next/cache");
        nextRevalidatePath(path);
    } catch (e) {
        // Silently ignore when next/cache is not available (e.g. testing)
    }
}

/**
 * Consume `qty` from a lot and record the allocation atomically. The guarded
 * `updateMany` (decrement only WHERE remainingQty >= qty) makes this safe under
 * concurrent deliveries drawing from the same lot — Postgres row-locks the matched
 * row during the UPDATE, so two concurrent calls can never both succeed and push
 * remainingQty negative; the loser's `count` comes back 0 and the caller re-checks
 * what's actually left before retrying elsewhere. Returns false if `qty` is no
 * longer available (either raced away, or was never enough to begin with).
 */
async function tryConsumeLot(tx: any, lotId: string, sdItemId: string, qty: number, hppAtTime: any): Promise<boolean> {
    if (qty <= 0) return true;
    const result = await tx.productLot.updateMany({
        where: { id: lotId, remainingQty: { gte: qty } },
        data: { remainingQty: { decrement: qty } }
    });
    if (result.count === 0) return false;
    await tx.lotAllocation.create({ data: { lotId, sdItemId, qty, hppAtTime } });
    return true;
}

/**
 * Lot backfill historis (LOT-HIST-*) dibuat lewat migrasi data lama dengan
 * remainingQty = initialQty "best-effort" (lihat prisma/backfill_lots.js) — tidak
 * memperhitungkan penjualan yang sudah terjadi sebelum sistem lot ada. Sisa qty-nya
 * semu, jadi TIDAK boleh ikut diambil oleh alokasi FIFO otomatis untuk penjualan baru
 * (itu yang menyebabkan penjualan terbaru "kembali" ke harga bertahun-tahun lalu).
 */
function isHistoricalLotNumber(lotNumber: string): boolean {
    return lotNumber.startsWith('LOT-HIST-');
}

/**
 * SALES SERVICES
 * Strictly server-side logic for sales operations.
 */

function prioritizeCandidateLots(lots: any[], targetSalesPerson?: string | null, targetVendor?: string | null) {
    const targetSp = String(targetSalesPerson || "").trim().toUpperCase();
    const targetVn = String(targetVendor || "").trim().toUpperCase();
    if (!targetSp && !targetVn) return lots;

    return [...lots].sort((a, b) => {
        const aSp = String(a?.grItem?.receipt?.salesPerson || "").trim().toUpperCase();
        const bSp = String(b?.grItem?.receipt?.salesPerson || "").trim().toUpperCase();
        const aVn = String(a?.supplierName || "").trim().toUpperCase();
        const bVn = String(b?.supplierName || "").trim().toUpperCase();

        const aSpMatch = targetSp && aSp === targetSp ? 1 : 0;
        const bSpMatch = targetSp && bSp === targetSp ? 1 : 0;
        if (aSpMatch !== bSpMatch) return bSpMatch - aSpMatch;

        const aVnMatch = targetVn && aVn === targetVn ? 1 : 0;
        const bVnMatch = targetVn && bVn === targetVn ? 1 : 0;
        if (aVnMatch !== bVnMatch) return bVnMatch - aVnMatch;

        return new Date(a.grDate || a.createdAt || 0).getTime() - new Date(b.grDate || b.createdAt || 0).getTime();
    });
}

async function clearDeliveryHppJournal(tx: any, deliveryNumber: string) {
    if (!deliveryNumber) return;
    await tx.journalEntry.deleteMany({
        where: {
            OR: [
                { description: { startsWith: `HPP Penjualan: ${deliveryNumber}` } },
                { description: { startsWith: `Persediaan Keluar (HPP): ${deliveryNumber}` } }
            ]
        }
    });
}

async function syncDeliveryHppJournal(tx: any, deliveryId: string, userId?: string) {
    const delivery = await tx.salesDelivery.findUnique({
        where: { id: deliveryId },
        select: {
            id: true,
            deliveryNumber: true,
            buyerName: true,
            date: true,
            createdAt: true,
            isVoid: true,
            items: {
                select: {
                    quantity: true,
                    product: { select: { purchasePrice: true } },
                    lotAllocations: { select: { qty: true, hppAtTime: true } }
                }
            }
        }
    });
    if (!delivery) return;

    await clearDeliveryHppJournal(tx, delivery.deliveryNumber);
    if (delivery.isVoid) return;

    let totalHpp = 0;
    for (const item of delivery.items || []) {
        const allocs = item.lotAllocations || [];
        let allocatedQty = 0;
        for (const a of allocs) {
            const q = Number(a.qty || 0);
            allocatedQty += q;
            totalHpp += q * Number(a.hppAtTime || 0);
        }
        const unallocatedQty = Math.max(0, Number(item.quantity || 0) - allocatedQty);
        if (unallocatedQty > 0) {
            totalHpp += unallocatedQty * Number(item.product?.purchasePrice || 0);
        }
    }

    const roundedHpp = Math.round(totalHpp);
    if (roundedHpp <= 0) return;

    const [hppAccount, invAccount] = await Promise.all([
        tx.financeAccount.findUnique({ where: { code: "501" } }),
        tx.financeAccount.findUnique({ where: { code: "104" } })
    ]);
    if (!hppAccount || !invAccount) return;

    const entryDate = delivery.date || delivery.createdAt || new Date();
    const party = delivery.buyerName || "Customer";
    await tx.journalEntry.createMany({
        data: [
            {
                description: `HPP Penjualan: ${delivery.deliveryNumber} (${party})`,
                amount: roundedHpp as any,
                type: "DEBIT",
                accountId: hppAccount.id,
                date: entryDate,
                createdById: userId || null
            },
            {
                description: `Persediaan Keluar (HPP): ${delivery.deliveryNumber} (${party})`,
                amount: roundedHpp as any,
                type: "CREDIT",
                accountId: invAccount.id,
                date: entryDate,
                createdById: userId || null
            }
        ]
    });
}

export async function createSalesDeliveryService(data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const txDate = data.createdAt || new Date();
    const day = String(txDate.getDate()).padStart(2, '0');
    const month = String(txDate.getMonth() + 1).padStart(2, '0');
    const year = txDate.getFullYear();
    const dateStr = `${day}${month}${year}`;

    return await prisma.$transaction(async (tx: any) => {
        const isPKP = data.isPKP === true || (Number(data.taxRate) || 0) > 0;

        // --- AUTO-GENERATED INVOICE NUMBER LOGIC ---
        let invoiceNumber = data.invoiceNumber || null;
        if (!invoiceNumber) {
            let piDate = txDate; // Default to delivery date
            if (data.orderId) {
                const linkedOrder = await tx.salesOrder.findUnique({
                    where: { id: data.orderId },
                    select: { invoiceNumber: true, date: true }
                });
                if (linkedOrder) {
                    if (linkedOrder.invoiceNumber) {
                        invoiceNumber = linkedOrder.invoiceNumber;
                    }
                    if (linkedOrder.date) {
                        piDate = new Date(linkedOrder.date);
                    }
                }
            }

            // If linked order doesn't have locked invoiceNumber, generate a new one using the linked order's date (PI date)
            if (!invoiceNumber) {
                const piDay = String(piDate.getDate()).padStart(2, '0');
                const piMonth = String(piDate.getMonth() + 1).padStart(2, '0');
                const piYear = piDate.getFullYear();
                const piDateStr = `${piDay}${piMonth}${piYear}`;

                const invPrefix = isPKP ? `KB-TRN-${piDateStr}-` : `KB-TRD-${piDateStr}-`;
                const latestInv = await tx.salesDelivery.findFirst({
                    where: { invoiceNumber: { startsWith: invPrefix } },
                    orderBy: { invoiceNumber: 'desc' }
                });
                const latestSOInv = await tx.salesOrder.findFirst({
                    where: { invoiceNumber: { startsWith: invPrefix } },
                    orderBy: { invoiceNumber: 'desc' }
                });
                let maxSeq = 0;
                if (latestInv && latestInv.invoiceNumber) {
                    const invParts = latestInv.invoiceNumber.split('-');
                    const lastInvSeq = parseInt(invParts[invParts.length - 1]);
                    if (!isNaN(lastInvSeq) && lastInvSeq > maxSeq) maxSeq = lastInvSeq;
                }
                if (latestSOInv && latestSOInv.invoiceNumber) {
                    const invParts = latestSOInv.invoiceNumber.split('-');
                    const lastInvSeq = parseInt(invParts[invParts.length - 1]);
                    if (!isNaN(lastInvSeq) && lastInvSeq > maxSeq) maxSeq = lastInvSeq;
                }
                const nextInvNum = maxSeq + 1;
                invoiceNumber = `${invPrefix}${String(nextInvNum).padStart(3, '0')}`;
            }
        }

        // --- AUTO-GENERATED SURAT JALAN NUMBER (deliveryNumber) ---
        let deliveryNumber = "";
        
        // 1. Get the sequential number for this day across all deliveries
        const dayDeliveries = await tx.salesDelivery.findMany({
            where: {
                deliveryNumber: {
                    contains: `-${dateStr}-`
                }
            },
            select: { deliveryNumber: true }
        });

        let nextSeq = 1;
        if (dayDeliveries.length > 0) {
            const seqs = dayDeliveries
                .map((d: any) => {
                    const parts = d.deliveryNumber.split('-');
                    return parseInt(parts[parts.length - 1]);
                })
                .filter((seq: number) => !isNaN(seq));
            if (seqs.length > 0) {
                nextSeq = Math.max(...seqs) + 1;
            }
        }

        // 2. Determine the random number (reuse if this is a partial delivery under the same invoice)
        let randomNum = "";
        const existingDelivery = await tx.salesDelivery.findFirst({
            where: { invoiceNumber: invoiceNumber },
            orderBy: { createdAt: 'asc' }
        });

        if (existingDelivery) {
            const parts = existingDelivery.deliveryNumber.split('-');
            randomNum = parts[1] || String(Math.floor(100 + Math.random() * 900));
        } else {
            randomNum = String(Math.floor(100 + Math.random() * 900));
        }

        deliveryNumber = `SJ-${randomNum}-${dateStr}-${String(nextSeq).padStart(3, '0')}`;

        const delivery = await tx.salesDelivery.create({
            data: {
                deliveryNumber: deliveryNumber,
                orderId: data.orderId || null,
                recipient: data.recipient,
                buyerName: data.buyerName,
                vehicleNumber: data.vehicleNumber,
                poNumber: data.poNumber,
                invoiceNumber: invoiceNumber,
                taxInvoiceNumber: data.taxInvoiceNumber || null,
                taxInvoiceDate: data.taxInvoiceDate ? new Date(data.taxInvoiceDate) : null,
                warehouseId: data.warehouseId,
                salesPerson: data.salesPerson,
                date: txDate,
                createdAt: txDate,
                createdById: userId,
                items: {
                    create: data.items.map((item: any) => ({
                        productId: item.productId,
                        orderItemId: item.orderItemId || null,
                        quantity: item.quantity,
                        salesPrice: item.salesPrice as any,
                        uom: item.uom,
                        vendorName: item.vendorName || "CIBINONG"
                    }))
                }
            },
            include: { items: true }
        });

        let grossAmount = 0;
        let totalItemDiscounts = 0;
        data.items.forEach((i: any) => {
            const lineGross = Number(i.quantity) * Number(i.salesPrice);
            const lineDiscount = Number(i.discount || 0);
            grossAmount += lineGross;
            totalItemDiscounts += lineDiscount;
        });

        const subtotalExact = grossAmount - totalItemDiscounts;
        const totalDiscountNominal = Number(data.totalDiscount) || 0;
        const taxRatePercent = Number(data.taxRate) || 0;
        
        const exactDpp = subtotalExact - totalDiscountNominal;
        const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
        const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;
        
        const subtotal = Math.round(subtotalExact);
        const taxAmount = Math.round(exactTaxAmount);
        const grandTotal = Math.round(exactDpp + exactTaxAmount);
        const dpp = Math.round(exactDpp);

        await tx.salesDelivery.update({
            where: { id: delivery.id },
            data: {
                subtotal: subtotal,
                totalDiscount: totalDiscountNominal,
                taxRate: taxRatePercent,
                taxAmount: taxAmount,
                grandTotal: grandTotal
            }
        });

        for (const inputItem of data.items) {
            if (inputItem.discount && inputItem.discount > 0) {
                await tx.salesDeliveryItem.updateMany({
                    where: { deliveryId: delivery.id, productId: inputItem.productId },
                    data: { discount: inputItem.discount }
                });
            }
        }

        // 4. Process items, update stock, and update PO quantities
        for (const item of data.items) {
            const vendorName = item.vendorName || "CIBINONG";
            
            // --- AUTO-LINK LOGIC ---
            // If linked to an Order but this specific item line doesn't have an orderItemId,
            // try to find a matching product in the order to ensure quantities are tracked.
            let effectiveOrderItemId = item.orderItemId;
            if (data.orderId && !effectiveOrderItemId) {
                const matchingOrderItem = await tx.salesOrderItem.findFirst({
                    where: { 
                        orderId: data.orderId,
                        productId: item.productId
                    }
                });
                if (matchingOrderItem) effectiveOrderItemId = matchingOrderItem.id;
            }

            // --- OUTSTANDING QUANTITY VALIDATION ---
            if (effectiveOrderItemId) {
                const orderItem = await tx.salesOrderItem.findUnique({
                    where: { id: effectiveOrderItemId }
                });
                if (orderItem) {
                    const outstanding = Number(orderItem.quantity) - Number(orderItem.shippedQuantity || 0);
                    if (item.quantity > outstanding) {
                        const product = await tx.product.findUnique({ where: { id: item.productId } });
                        throw new Error(
                            `Jumlah pengiriman (${item.quantity}) melebihi sisa pesanan (outstanding: ${outstanding}) untuk produk ${product?.name || item.productId}`
                        );
                    }
                }
            }

            // Update Stock - Check total available stock of the product in this warehouse (robust against vendor spelling variations)
            const warehouseStocks = await tx.stock.findMany({
                where: {
                    productId: item.productId,
                    warehouseId: data.warehouseId
                }
            });
            const totalAvailableStock = warehouseStocks.reduce((sum: number, s: any) => sum + s.quantity, 0);

            if (totalAvailableStock < item.quantity) {
                const product = await tx.product.findUnique({ where: { id: item.productId } });
                throw new Error(`Stok tidak mencukupi untuk produk ${product?.name || item.productId}. Tersedia: ${totalAvailableStock}, Dibutuhkan: ${item.quantity}`);
            }

            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: data.warehouseId,
                        vendorName: vendorName
                    }
                },
                update: { quantity: { decrement: item.quantity } },
                create: {
                    productId: item.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity
                }
            });

            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity,
                    type: "SALE",
                    reference: deliveryNumber
                }
            });

            // If linked to a PO (explicitly or via Auto-Link), update shipped quantity
            if (effectiveOrderItemId) {
                // Update the SalesDeliveryItem record we just created to include the link
                await tx.salesDeliveryItem.updateMany({
                    where: { deliveryId: delivery.id, productId: item.productId, orderItemId: null },
                    data: { orderItemId: effectiveOrderItemId }
                });

                await tx.salesOrderItem.update({
                    where: { id: effectiveOrderItemId },
                    data: { shippedQuantity: { increment: item.quantity } }
                });
            }
        }
        
        // 5. Update Sales Order status if all items are shipped
        if (data.orderId) {
            const orderItems = await tx.salesOrderItem.findMany({
                where: { orderId: data.orderId }
            });
            const allShipped = orderItems.every((oi: any) => oi.shippedQuantity >= oi.quantity);
            const someShipped = orderItems.some((oi: any) => oi.shippedQuantity > 0);
            
            await tx.salesOrder.update({
                where: { id: data.orderId },
                data: { status: allShipped ? "CLOSED" : someShipped ? "PARTIAL" : "REVISI" }
            });
        }

        // ─── FASE 2b: FIFO Lot Allocation ─────────────────────────────────
        // Fetch the SalesDeliveryItems we just created (with their IDs)
        const createdDelivery = await tx.salesDelivery.findUnique({
            where: { id: delivery.id },
            include: { items: true }
        });

        if (createdDelivery) {
            for (const sdItem of createdDelivery.items) {
                let remaining = sdItem.quantity;

                // Match with data.items to get selectedLotId
                const inputItem = data.items.find((i: any) => i.productId === sdItem.productId && !i._allocatedLotFlag);
                if (inputItem) {
                    inputItem._allocatedLotFlag = true;
                }

                // 1. Prioritize manual Lot selection if provided
                if (inputItem && inputItem.selectedLotId && remaining > 0) {
                    const specificLot = await tx.productLot.findUnique({
                        where: { id: inputItem.selectedLotId }
                    });

                    if (!specificLot) {
                        throw new Error("Rujukan pembelian (lot) yang dipilih tidak ditemukan.");
                    }
                    if (specificLot.isVoided) {
                        throw new Error(`Rujukan pembelian (lot) ${specificLot.lotNumber} telah dibatalkan (void).`);
                    }
                    const consume = remaining;
                    const consumed = await tryConsumeLot(tx, specificLot.id, sdItem.id, consume, specificLot.landedCost ?? specificLot.purchasePrice);
                    if (!consumed) {
                        const product = await tx.product.findUnique({ where: { id: sdItem.productId } });
                        const fresh = await tx.productLot.findUnique({ where: { id: specificLot.id } });
                        throw new Error(`Stok pada lot ${specificLot.lotNumber} (${specificLot.supplierName || 'UMUM'}) untuk produk ${product?.name || sdItem.productId} tidak mencukupi. Tersedia: ${fresh?.remainingQty ?? 0}, Dibutuhkan: ${remaining}`);
                    }

                    remaining = 0;
                }

                if (remaining <= 0) continue;

                // 2. Get available lots for this product, FIFO order (oldest first). Lot
                // historis (LOT-HIST-*) sengaja dikecualikan — lihat isHistoricalLotNumber.
                const candidateLots = await tx.productLot.findMany({
                    where: {
                        productId: sdItem.productId,
                        remainingQty: { gt: 0 },
                        isVoided: false,
                        grItem: {
                            receipt: {
                                warehouseId: createdDelivery.warehouseId
                            }
                        }
                    },
                    include: {
                        grItem: { select: { receipt: { select: { salesPerson: true } } } }
                    },
                    orderBy: { grDate: 'asc' }
                });
                const availableLots = prioritizeCandidateLots(
                    candidateLots.filter((l: any) => !isHistoricalLotNumber(l.lotNumber)),
                    createdDelivery.salesPerson,
                    sdItem.vendorName
                );

                for (const lot of availableLots) {
                    if (remaining <= 0) break;
                    let consume = Math.min(remaining, lot.remainingQty);
                    while (consume > 0) {
                        const consumed = await tryConsumeLot(tx, lot.id, sdItem.id, consume, lot.landedCost ?? lot.purchasePrice);
                        if (consumed) {
                            remaining -= consume;
                            break;
                        }
                        // Race: another transaction drew from this lot concurrently — re-check
                        // what's actually left before retrying, instead of assuming our stale read.
                        const fresh = await tx.productLot.findUnique({ where: { id: lot.id }, select: { remainingQty: true } });
                        consume = Math.min(remaining, fresh?.remainingQty ?? 0);
                    }
                }
                // If remaining > 0: unallocated qty (stok beli belum ada / historis)
                // This is safe — report-service will still handle it gracefully
            }
        }
        // ─────────────────────────────────────────────────────────────────

        await syncDeliveryHppJournal(tx, delivery.id, userId);

        revalidatePath("/sales");
        revalidatePath("/warehouse");
        revalidatePath("/finance");
        revalidatePath("/accounting");
        revalidatePath("/reports");
        revalidatePath("/");

        return { success: true, id: delivery.id, deliveryNumber };
    }, { timeout: 30000 });
}

export async function updateSalesDeliveryService(id: string, data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const oldDelivery = await tx.salesDelivery.findUnique({
            where: { id },
            include: { items: true }
        });

        if (!oldDelivery) throw new Error("Delivery not found");

        const isItemsUnchanged = data.items.length === oldDelivery.items.length && data.items.every((newItem: any, index: number) => {
            const oldItem = oldDelivery.items[index];
            if (!oldItem) return false;
            if (oldItem.productId !== newItem.productId) return false;
            if (Number(oldItem.quantity) !== Number(newItem.quantity)) return false;
            if (oldItem.vendorName !== newItem.vendorName && newItem.vendorName !== undefined) return false;
            return true;
        });

        if (!isItemsUnchanged) {

        // Restore Old Stock before applying new updates
        for (const item of oldDelivery.items) {
            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: oldDelivery.warehouseId,
                        vendorName: item.vendorName
                    }
                },
                create: {
                    productId: item.productId,
                    warehouseId: oldDelivery.warehouseId,
                    vendorName: item.vendorName,
                    quantity: item.quantity
                },
                update: { quantity: { increment: item.quantity } }
            });

            // ─── FASE 3c: Revoke old Lot allocations on Update ──────────
            const allocations = await tx.lotAllocation.findMany({
                where: { sdItemId: item.id }
            });
            for (const alloc of allocations) {
                await tx.productLot.update({
                    where: { id: alloc.lotId },
                    data: { remainingQty: { increment: alloc.qty } }
                });
                await tx.lotAllocation.delete({ where: { id: alloc.id } });
            }
            // ────────────────────────────────────────────────────────────
        }

        await tx.salesDeliveryItem.deleteMany({ where: { deliveryId: id } });

        // Clean up previous StockMovements for this delivery so updating items does not create duplicate phantom deductions
        await tx.stockMovement.deleteMany({
            where: {
                reference: oldDelivery.deliveryNumber,
                type: { in: ['SALE', 'SALE_UPDATE'] }
            }
        });
        } else {
            for (let index = 0; index < data.items.length; index++) {
                const newItem = data.items[index];
                const oldItem = oldDelivery.items[index];
                if (oldItem && oldItem.productId === newItem.productId && (oldItem.salesPrice?.toNumber() !== Number(newItem.salesPrice) || oldItem.discount?.toNumber() !== Number(newItem.discount))) {
                    await tx.salesDeliveryItem.update({
                        where: { id: oldItem.id },
                        data: {
                            salesPrice: Number(newItem.salesPrice) || 0,
                            discount: Number(newItem.discount) || 0
                        }
                    });
                }
            }
        }

        const txDate = data.createdAt || new Date();
        const day = String(txDate.getDate()).padStart(2, '0');
        const month = String(txDate.getMonth() + 1).padStart(2, '0');
        const year = txDate.getFullYear();
        const dateStr = `${day}${month}${year}`;

        const isPKP = data.isPKP === true || (Number(data.taxRate) || 0) > 0;
        const oldIsPKP = Number(oldDelivery.taxRate) > 0;
        
        const deliveryNumber = oldDelivery.deliveryNumber;
        let invoiceNumber = data.invoiceNumber || oldDelivery.invoiceNumber;
        const oldInvoiceNumber = invoiceNumber;

        // REGENERATE INVOICE NUMBER IF PKP STATUS CHANGED
        if (isPKP !== oldIsPKP || !invoiceNumber) {
            let piDate = txDate;
            const effectiveOrderId = data.orderId || oldDelivery.orderId;
            if (effectiveOrderId) {
                const linkedOrder = await tx.salesOrder.findUnique({
                    where: { id: effectiveOrderId },
                    select: { date: true }
                });
                if (linkedOrder && linkedOrder.date) {
                    piDate = new Date(linkedOrder.date);
                }
            }

            const piDay = String(piDate.getDate()).padStart(2, '0');
            const piMonth = String(piDate.getMonth() + 1).padStart(2, '0');
            const piYear = piDate.getFullYear();
            const piDateStr = `${piDay}${piMonth}${piYear}`;

            const prefix = isPKP ? `KB-TRN-${piDateStr}-` : `KB-TRD-${piDateStr}-`;
            const latest = await tx.salesDelivery.findFirst({
                where: { invoiceNumber: { startsWith: prefix } },
                orderBy: { invoiceNumber: 'desc' }
            });

            let nextNum = 1;
            if (latest && latest.invoiceNumber) {
                const parts = latest.invoiceNumber.split('-');
                const lastSeq = parseInt(parts[parts.length - 1]);
                if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
            }
            invoiceNumber = `${prefix}${String(nextNum).padStart(3, '0')}`;

            // Create notification for audit trail
            await tx.notification.create({
                data: {
                    title: "Perubahan Nomor Invoice",
                    message: `Nomor invoice untuk Surat Jalan ${oldDelivery.deliveryNumber} telah diubah dari ${oldInvoiceNumber || 'kosong'} menjadi ${invoiceNumber} karena perubahan status pajak (PKP: ${isPKP}).`,
                    type: "warning",
                    authorId: userId
                }
            });
        }

        await tx.salesDelivery.update({
            where: { id },
            data: {
                deliveryNumber: oldDelivery.deliveryNumber, // Never change deliveryNumber (Surat Jalan number)
                recipient: data.recipient,
                buyerName: data.buyerName,
                vehicleNumber: data.vehicleNumber,
                poNumber: data.poNumber,
                invoiceNumber: invoiceNumber,
                taxInvoiceNumber: data.taxInvoiceNumber || null,
                taxInvoiceDate: data.taxInvoiceDate ? new Date(data.taxInvoiceDate) : null,
                warehouseId: data.warehouseId,
                salesPerson: data.salesPerson,
                date: txDate,
                createdAt: txDate
            }
        });

        if (!isItemsUnchanged) {
        for (const item of data.items) {
            const vendorName = item.vendorName || "CIBINONG";

            const warehouseStocks = await tx.stock.findMany({
                where: {
                    productId: item.productId,
                    warehouseId: data.warehouseId
                }
            });
            const totalAvailableStock = warehouseStocks.reduce((sum: number, s: any) => sum + s.quantity, 0);

            if (totalAvailableStock < item.quantity) {
                const product = await tx.product.findUnique({ where: { id: item.productId } });
                throw new Error(`Stok tidak mencukupi untuk produk ${product?.name || item.productId}. Tersedia: ${totalAvailableStock}, Dibutuhkan: ${item.quantity}`);
            }

            await tx.salesDeliveryItem.create({
                data: {
                    deliveryId: id,
                    productId: item.productId,
                    quantity: item.quantity,
                    salesPrice: item.salesPrice as any,
                    uom: item.uom,
                    vendorName: vendorName
                }
            });

            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: data.warehouseId,
                        vendorName: vendorName
                    }
                },
                update: { quantity: { decrement: item.quantity } },
                create: {
                    productId: item.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity
                }
            });

            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: data.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity,
                    type: "SALE",
                    reference: deliveryNumber,
                    createdAt: txDate
                }
            });
        }

        }

        let grossAmount = 0;
        let totalItemDiscounts = 0;
        data.items.forEach((i: any) => {
            const lineGross = Number(i.quantity) * Number(i.salesPrice);
            const lineDiscount = Number(i.discount || 0);
            grossAmount += lineGross;
            totalItemDiscounts += lineDiscount;
        });

        const subtotalExact = grossAmount - totalItemDiscounts;
        const totalDiscountNominal = Number(data.totalDiscount) || 0;
        const taxRatePercent = Number(data.taxRate) || 0;
        
        const exactDpp = subtotalExact - totalDiscountNominal;
        const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
        const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;
        
        const subtotal = Math.round(subtotalExact);
        const taxAmount = Math.round(exactTaxAmount);
        const grandTotal = Math.round(exactDpp + exactTaxAmount);
        const dpp = Math.round(exactDpp);

        await tx.salesDelivery.update({
            where: { id },
            data: {
                subtotal: subtotal,
                totalDiscount: totalDiscountNominal,
                taxRate: taxRatePercent,
                taxAmount: taxAmount,
                grandTotal: grandTotal
            }
        });

        for (const inputItem of data.items) {
            if (inputItem.discount && inputItem.discount > 0) {
                await tx.salesDeliveryItem.updateMany({
                    where: { deliveryId: id, productId: inputItem.productId },
                    data: { discount: inputItem.discount }
                });
            }
        }

        revalidatePath("/sales");
        revalidatePath("/warehouse");
        revalidatePath("/finance");
        revalidatePath("/reports");
        revalidatePath("/");

        if (!isItemsUnchanged) {
        // ─── FASE 3c: Re-allocate Lots for the updated items ────────────
        const updatedDelivery = await tx.salesDelivery.findUnique({
            where: { id },
            include: { items: true }
        });
        if (updatedDelivery) {
            for (const sdItem of updatedDelivery.items) {
                let remaining = sdItem.quantity;

                // Match with data.items to get selectedLotId
                const inputItem = data.items.find((i: any) => i.productId === sdItem.productId && !i._allocatedLotFlagUpdate);
                if (inputItem) {
                    inputItem._allocatedLotFlagUpdate = true;
                }

                // 1. Prioritize manual Lot selection if provided
                if (inputItem && inputItem.selectedLotId && remaining > 0) {
                    const specificLot = await tx.productLot.findUnique({
                        where: { id: inputItem.selectedLotId }
                    });

                    if (!specificLot) {
                        throw new Error("Rujukan pembelian (lot) yang dipilih tidak ditemukan.");
                    }
                    if (specificLot.isVoided) {
                        throw new Error(`Rujukan pembelian (lot) ${specificLot.lotNumber} telah dibatalkan (void).`);
                    }
                    const consume = remaining;
                    const consumed = await tryConsumeLot(tx, specificLot.id, sdItem.id, consume, specificLot.landedCost ?? specificLot.purchasePrice);
                    if (!consumed) {
                        const product = await tx.product.findUnique({ where: { id: sdItem.productId } });
                        const fresh = await tx.productLot.findUnique({ where: { id: specificLot.id } });
                        throw new Error(`Stok pada lot ${specificLot.lotNumber} (${specificLot.supplierName || 'UMUM'}) untuk produk ${product?.name || sdItem.productId} tidak mencukupi. Tersedia: ${fresh?.remainingQty ?? 0}, Dibutuhkan: ${remaining}`);
                    }

                    remaining = 0;
                }

                if (remaining <= 0) continue;

                // 2. Get available lots for this product, FIFO order (oldest first). Lot
                // historis (LOT-HIST-*) sengaja dikecualikan — lihat isHistoricalLotNumber.
                const candidateLots = await tx.productLot.findMany({
                    where: {
                        productId: sdItem.productId,
                        remainingQty: { gt: 0 },
                        isVoided: false,
                        grItem: {
                            receipt: {
                                warehouseId: updatedDelivery.warehouseId
                            }
                        }
                    },
                    include: {
                        grItem: { select: { receipt: { select: { salesPerson: true } } } }
                    },
                    orderBy: { grDate: 'asc' }
                });
                const availableLots = prioritizeCandidateLots(
                    candidateLots.filter((l: any) => !isHistoricalLotNumber(l.lotNumber)),
                    updatedDelivery.salesPerson,
                    sdItem.vendorName
                );
                for (const lot of availableLots) {
                    if (remaining <= 0) break;
                    let consume = Math.min(remaining, lot.remainingQty);
                    while (consume > 0) {
                        const consumed = await tryConsumeLot(tx, lot.id, sdItem.id, consume, lot.landedCost ?? lot.purchasePrice);
                        if (consumed) {
                            remaining -= consume;
                            break;
                        }
                        const fresh = await tx.productLot.findUnique({ where: { id: lot.id }, select: { remainingQty: true } });
                        consume = Math.min(remaining, fresh?.remainingQty ?? 0);
                    }
                }
            }
        }
        // ────────────────────────────────────────────────────────────────
        }

        await syncDeliveryHppJournal(tx, id, userId);

        return { success: true, deliveryNumber: deliveryNumber };
    }, { timeout: 30000 });
}


export async function deleteSalesDeliveryService(id: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const delivery = await tx.salesDelivery.findUnique({
            where: { id },
            include: { items: true }
        });

        if (!delivery) throw new Error("Delivery not found");

        if (!delivery.isVoid) {
            for (const item of delivery.items) {
                await tx.stock.upsert({
                    where: {
                        productId_warehouseId_vendorName: {
                            productId: item.productId,
                            warehouseId: delivery.warehouseId,
                            vendorName: item.vendorName
                        }
                    },
                    create: {
                        productId: item.productId,
                        warehouseId: delivery.warehouseId,
                        vendorName: item.vendorName,
                        quantity: item.quantity
                    },
                    update: { quantity: { increment: item.quantity } }
                });

                await tx.stockMovement.create({
                    data: {
                        productId: item.productId,
                        warehouseId: delivery.warehouseId,
                        vendorName: item.vendorName,
                        quantity: item.quantity,
                        type: "SALE_DELETE",
                        reference: delivery.deliveryNumber
                    }
                });

                // Decrement shippedQuantity on SalesOrderItem if linked
                if (item.orderItemId) {
                    await tx.salesOrderItem.update({
                        where: { id: item.orderItemId },
                        data: { shippedQuantity: { decrement: item.quantity } }
                    });
                }

                // ─── FASE 2d: Restore Lot allocations on Delete ────────────────
                const allocations = await tx.lotAllocation.findMany({
                    where: { sdItemId: item.id }
                });
                for (const alloc of allocations) {
                    await tx.productLot.update({
                        where: { id: alloc.lotId },
                        data: { remainingQty: { increment: alloc.qty } }
                    });
                    await tx.lotAllocation.delete({ where: { id: alloc.id } });
                }
                // ──────────────────────────────────────────────────────────────
            }

            // Update linked SalesOrder status
            if (delivery.orderId) {
                const orderItems = await tx.salesOrderItem.findMany({
                    where: { orderId: delivery.orderId }
                });
                const allShipped = orderItems.every((oi: any) => oi.shippedQuantity >= oi.quantity);
                const someShipped = orderItems.some((oi: any) => oi.shippedQuantity > 0);
                
                await tx.salesOrder.update({
                    where: { id: delivery.orderId },
                    data: { status: allShipped ? "CLOSED" : someShipped ? "PARTIAL" : "REVISI" }
                });
            }
        }

        await clearDeliveryHppJournal(tx, delivery.deliveryNumber);
        await tx.salesDeliveryItem.deleteMany({ where: { deliveryId: id } });
        await tx.salesDelivery.delete({ where: { id } });

        revalidatePath("/sales");
        revalidatePath("/warehouse");
        revalidatePath("/finance");
        revalidatePath("/accounting");
        revalidatePath("/");

        return { success: true };
    }, { timeout: 30000 });
}

export async function voidSalesDeliveryService(id: string, reason: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const delivery = await tx.salesDelivery.findUnique({
            where: { id },
            include: { items: true }
        });

        if (!delivery) throw new Error("Delivery not found");
        if (delivery.isVoid) throw new Error("Delivery is already voided");

        // ─── FASE 2d: Restore Lot allocations on Void ─────────────────────
        const deliveryWithItems = await tx.salesDelivery.findUnique({
            where: { id },
            include: { items: { include: { lotAllocations: true } } }
        });
        if (deliveryWithItems) {
            for (const sdItem of deliveryWithItems.items) {
                for (const alloc of sdItem.lotAllocations) {
                    // Restore remainingQty back to the lot
                    await tx.productLot.update({
                        where: { id: alloc.lotId },
                        data: { remainingQty: { increment: alloc.qty } }
                    });
                    // Delete the allocation record
                    await tx.lotAllocation.delete({ where: { id: alloc.id } });
                }

                // Decrement shippedQuantity on SalesOrderItem if linked
                if (sdItem.orderItemId) {
                    await tx.salesOrderItem.update({
                        where: { id: sdItem.orderItemId },
                        data: { shippedQuantity: { decrement: sdItem.quantity } }
                    });
                }
            }

            // Update linked SalesOrder status
            if (delivery.orderId) {
                const orderItems = await tx.salesOrderItem.findMany({
                    where: { orderId: delivery.orderId }
                });
                const allShipped = orderItems.every((oi: any) => oi.shippedQuantity >= oi.quantity);
                const someShipped = orderItems.some((oi: any) => oi.shippedQuantity > 0);
                
                await tx.salesOrder.update({
                    where: { id: delivery.orderId },
                    data: { status: allShipped ? "CLOSED" : someShipped ? "PARTIAL" : "REVISI" }
                });
            }
        }
        // ─────────────────────────────────────────────────────────────────

        for (const item of delivery.items) {
            // Restore Stock
            await tx.stock.upsert({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: delivery.warehouseId,
                        vendorName: item.vendorName
                    }
                },
                create: {
                    productId: item.productId,
                    warehouseId: delivery.warehouseId,
                    vendorName: item.vendorName,
                    quantity: item.quantity
                },
                update: { quantity: { increment: item.quantity } }
            });

            // Create Reversing Movement
            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: delivery.warehouseId,
                    vendorName: item.vendorName,
                    quantity: item.quantity,
                    type: "SALE_VOID",
                    reference: delivery.deliveryNumber
                }
            });
        }

        // Clean up ALL previous SALE and SALE_UPDATE movements for this delivery
        // The SALE_VOID movements we just created are the definitive record;
        // keeping the old SALE/SALE_UPDATE would cause phantom stock deductions
        await tx.stockMovement.deleteMany({
            where: {
                reference: delivery.deliveryNumber,
                type: { in: ['SALE', 'SALE_UPDATE'] }
            }
        });

        // Delete associated journal entries
        await tx.journalEntry.deleteMany({
            where: { description: { contains: delivery.deliveryNumber } }
        });

        // Mark as Voided
        await tx.salesDelivery.update({
            where: { id },
            data: {
                isVoid: true,
                voidReason: reason
            }
        });

        revalidatePath("/sales");
        revalidatePath("/warehouse");
        revalidatePath("/finance");
        revalidatePath("/tracking");
        revalidatePath("/");

        return { success: true };
    }, { timeout: 30000 });
}

export async function createSalesOrderService(data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const txDate = data.date || new Date();
    const day = String(txDate.getDate()).padStart(2, '0');
    const month = String(txDate.getMonth() + 1).padStart(2, '0');
    const year = txDate.getFullYear();
    const dateStr = `${day}${month}${year}`;

    return await prisma.$transaction(async (tx: any) => {
        const isConfirm = data.status === "CONFIRMED";
        const prefix = isConfirm ? `KB-PO-${dateStr}-` : `KB-PI-${dateStr}-`;

        const matchingOrders = await tx.salesOrder.findMany({
            where: {
                OR: [
                    { orderNumber: { startsWith: prefix } },
                    { proformaNumber: { startsWith: prefix } }
                ]
            },
            select: {
                orderNumber: true,
                proformaNumber: true
            }
        });

        let maxSeq = 0;
        for (const order of matchingOrders) {
            if (order.orderNumber && order.orderNumber.startsWith(prefix)) {
                const parts = order.orderNumber.split('-');
                const seq = parseInt(parts[parts.length - 1]);
                if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
            }
            if (order.proformaNumber && order.proformaNumber.startsWith(prefix)) {
                const parts = order.proformaNumber.split('-');
                const seq = parseInt(parts[parts.length - 1]);
                if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
            }
        }
        const orderNumber = `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;

        const subtotalExact = data.items.reduce((acc: number, i: any) => acc + (Number(i.quantity) * Number(i.salesPrice)) - Number(i.discount || 0), 0);
        const totalDiscountNominal = Number(data.totalDiscount) || 0;
        const taxRatePercent = Number(data.taxRate) || 0;
        
        const exactDpp = subtotalExact - totalDiscountNominal;
        const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
        const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;
        
        const subtotal = Math.round(subtotalExact);
        const taxAmount = Math.round(exactTaxAmount);
        const grandTotal = Math.round(exactDpp + exactTaxAmount);
        const dpp = Math.round(exactDpp);

        let invoiceNumber = null;
        if (isConfirm) {
            const invPrefix = taxRatePercent > 0 ? `KB-TRN-${dateStr}-` : `KB-TRD-${dateStr}-`;
            const latestInv = await tx.salesDelivery.findFirst({
                where: { invoiceNumber: { startsWith: invPrefix } },
                orderBy: { invoiceNumber: 'desc' }
            });
            const latestSOInv = await tx.salesOrder.findFirst({
                where: { invoiceNumber: { startsWith: invPrefix } },
                orderBy: { invoiceNumber: 'desc' }
            });
            let maxSeq = 0;
            if (latestInv && latestInv.invoiceNumber) {
                const invParts = latestInv.invoiceNumber.split('-');
                const lastInvSeq = parseInt(invParts[invParts.length - 1]);
                if (!isNaN(lastInvSeq) && lastInvSeq > maxSeq) maxSeq = lastInvSeq;
            }
            if (latestSOInv && latestSOInv.invoiceNumber) {
                const invParts = latestSOInv.invoiceNumber.split('-');
                const lastInvSeq = parseInt(invParts[invParts.length - 1]);
                if (!isNaN(lastInvSeq) && lastInvSeq > maxSeq) maxSeq = lastInvSeq;
            }
            const nextInvNum = maxSeq + 1;
            invoiceNumber = `${invPrefix}${String(nextInvNum).padStart(3, '0')}`;
        }

        const order = await tx.salesOrder.create({
            data: {
                orderNumber,
                proformaNumber: orderNumber.startsWith("KB-PI-") ? orderNumber : null,
                invoiceNumber,
                status: data.status || "DRAFT",
                buyerName: data.buyerName,
                recipient: data.recipient,
                warehouseId: data.warehouseId,
                salesPerson: data.salesPerson,
                date: txDate,
                createdById: userId,
                subtotal,
                totalDiscount: totalDiscountNominal,
                taxRate: taxRatePercent,
                taxAmount,
                grandTotal,
                items: {
                    create: data.items.map((item: any) => ({
                        productId: item.productId,
                        quantity: Math.round(Number(item.quantity) || 0),
                        salesPrice: Number(item.salesPrice) || 0,
                        discount: Number(item.discount || 0),
                        uom: item.uom,
                        vendorName: item.vendorName || "UMUM"
                    }))
                }
            }
        });

        revalidatePath("/sales");
        return { success: true, orderNumber };
    });
}

export async function updateSalesOrderService(id: string, data: any) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const subtotalExact = data.items.reduce((acc: number, i: any) => acc + (Number(i.quantity) * Number(i.salesPrice)) - Number(i.discount || 0), 0);
        const totalDiscountNominal = Number(data.totalDiscount) || 0;
        const taxRatePercent = Number(data.taxRate) || 0;
        
        const exactDpp = subtotalExact - totalDiscountNominal;
        const exactDppNilaiLain = taxRatePercent === 12 ? (exactDpp * (11 / 12)) : exactDpp;
        const exactTaxAmount = taxRatePercent > 0 ? (exactDppNilaiLain * (taxRatePercent / 100)) : 0;
        
        const subtotal = Math.round(subtotalExact);
        const taxAmount = Math.round(exactTaxAmount);
        const grandTotal = Math.round(exactDpp + exactTaxAmount);
        const dpp = Math.round(exactDpp);

        const oldOrder = await tx.salesOrder.findUnique({ where: { id } });
        if (!oldOrder) throw new Error("Order tidak ditemukan");

        // Gather already-shipped quantities from all non-void deliveries linked to this PO
        // so editing a PARTIAL PO never loses shippedQuantity or destroys invoiceNumber.
        const existingDeliveries = await tx.salesDelivery.findMany({
            where: { orderId: id, isVoid: false },
            select: {
                id: true,
                items: {
                    select: { id: true, productId: true, quantity: true }
                }
            }
        });
        const hasDeliveries = existingDeliveries.length > 0;
        const shippedByProduct = new Map<string, number>();
        for (const del of existingDeliveries) {
            for (const di of del.items) {
                shippedByProduct.set(di.productId, (shippedByProduct.get(di.productId) || 0) + Number(di.quantity || 0));
            }
        }

        // Validate that edited PO items still cover all quantities already shipped
        const newQtyByProduct = new Map<string, number>();
        for (const item of data.items) {
            newQtyByProduct.set(item.productId, (newQtyByProduct.get(item.productId) || 0) + Math.round(Number(item.quantity) || 0));
        }
        for (const [prodId, alreadyShipped] of shippedByProduct.entries()) {
            if (alreadyShipped <= 0) continue;
            const newQty = newQtyByProduct.get(prodId) || 0;
            if (newQty < alreadyShipped) {
                const prod = await tx.product.findUnique({ where: { id: prodId }, select: { name: true } });
                throw new Error(
                    `Produk "${prod?.name || prodId}" sudah terkirim ${alreadyShipped} unit melalui Surat Jalan. Qty pada PO tidak boleh kurang dari ${alreadyShipped} unit.`
                );
            }
        }

        // Allocate existing shippedQuantity across the newly saved PO item lines per productId
        const remainingShippedToAssign = new Map(shippedByProduct);
        const preparedItems = data.items.map((item: any) => {
            const qty = Math.round(Number(item.quantity) || 0);
            const availShipped = remainingShippedToAssign.get(item.productId) || 0;
            const assignedShipped = Math.min(qty, availShipped);
            remainingShippedToAssign.set(item.productId, Math.max(0, availShipped - assignedShipped));
            return {
                productId: item.productId,
                quantity: qty,
                shippedQuantity: assignedShipped,
                salesPrice: Number(item.salesPrice) || 0,
                discount: Number(item.discount || 0),
                uom: item.uom,
                vendorName: item.vendorName || "UMUM"
            };
        });

        await tx.salesOrderItem.deleteMany({ where: { orderId: id } });

        const txDate = new Date(data.date || oldOrder.date || new Date());
        const day = String(txDate.getDate()).padStart(2, '0');
        const month = String(txDate.getMonth() + 1).padStart(2, '0');
        const year = txDate.getFullYear();
        const dateStr = `${day}${month}${year}`;

        // 1. Generate KB-PO- orderNumber if transitioning from DRAFT to CONFIRMED
        let orderNumber = oldOrder.orderNumber;
        let proformaNumber = oldOrder.proformaNumber || (orderNumber.startsWith("KB-PI-") ? orderNumber : null);
        if (oldOrder.status === "DRAFT" && data.status === "CONFIRMED" && orderNumber.startsWith("KB-PI-")) {
            proformaNumber = oldOrder.orderNumber; // Save the old PI number!
            const prefix = `KB-PO-${dateStr}-`;
            const matchingOrders = await tx.salesOrder.findMany({
                where: {
                    OR: [
                        { orderNumber: { startsWith: prefix } },
                        { proformaNumber: { startsWith: prefix } }
                    ]
                },
                select: {
                    orderNumber: true,
                    proformaNumber: true
                }
            });

            let maxSeq = 0;
            for (const order of matchingOrders) {
                if (order.orderNumber && order.orderNumber.startsWith(prefix)) {
                    const parts = order.orderNumber.split('-');
                    const seq = parseInt(parts[parts.length - 1]);
                    if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
                }
                if (order.proformaNumber && order.proformaNumber.startsWith(prefix)) {
                    const parts = order.proformaNumber.split('-');
                    const seq = parseInt(parts[parts.length - 1]);
                    if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
                }
            }
            orderNumber = `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
        }

        // 2. Compute accurate final status (if deliveries already exist, keep PARTIAL/CLOSED accurately)
        let finalStatus = data.status;
        if (hasDeliveries) {
            const allShipped = preparedItems.every((i: any) => i.shippedQuantity >= i.quantity);
            const someShipped = preparedItems.some((i: any) => i.shippedQuantity > 0);
            finalStatus = allShipped ? "CLOSED" : someShipped ? "PARTIAL" : "CONFIRMED";
        }

        // 3. Generate and lock invoiceNumber if confirmed or already has deliveries
        let invoiceNumber = oldOrder.invoiceNumber;
        const isConfirm = finalStatus === "CONFIRMED" || finalStatus === "PARTIAL" || finalStatus === "CLOSED" || hasDeliveries;
        const oldIsPKP = (Number(oldOrder.taxRate) || 0) > 0;
        const isPKP = taxRatePercent > 0;

        if (isConfirm) {
            if (!invoiceNumber || (!hasDeliveries && oldIsPKP !== isPKP)) {
                const invPrefix = isPKP ? `KB-TRN-${dateStr}-` : `KB-TRD-${dateStr}-`;
                const latestInv = await tx.salesDelivery.findFirst({
                    where: { invoiceNumber: { startsWith: invPrefix } },
                    orderBy: { invoiceNumber: 'desc' }
                });
                const latestSOInv = await tx.salesOrder.findFirst({
                    where: { invoiceNumber: { startsWith: invPrefix } },
                    orderBy: { invoiceNumber: 'desc' }
                });
                let maxSeq = 0;
                if (latestInv && latestInv.invoiceNumber) {
                    const invParts = latestInv.invoiceNumber.split('-');
                    const lastInvSeq = parseInt(invParts[invParts.length - 1]);
                    if (!isNaN(lastInvSeq) && lastInvSeq > maxSeq) maxSeq = lastInvSeq;
                }
                if (latestSOInv && latestSOInv.invoiceNumber) {
                    const invParts = latestSOInv.invoiceNumber.split('-');
                    const lastInvSeq = parseInt(invParts[invParts.length - 1]);
                    if (!isNaN(lastInvSeq) && lastInvSeq > maxSeq) maxSeq = lastInvSeq;
                }
                const nextInvNum = maxSeq + 1;
                invoiceNumber = `${invPrefix}${String(nextInvNum).padStart(3, '0')}`;
            }
        } else {
            // If reverted back to DRAFT or OPEN (and has no deliveries), clear the invoice number
            invoiceNumber = null;
        }

        const newRevision = (oldOrder.revision || 0) + 1;

        const order = await tx.salesOrder.update({
            where: { id },
            data: {
                orderNumber,
                proformaNumber,
                invoiceNumber,
                status: finalStatus,
                buyerName: data.buyerName,
                recipient: data.recipient,
                warehouseId: data.warehouseId,
                salesPerson: data.salesPerson,
                date: txDate,
                subtotal,
                totalDiscount: totalDiscountNominal,
                taxRate: taxRatePercent,
                taxAmount,
                grandTotal,
                revision: newRevision,
                revisionNote: data.revisionNote || null,
                items: {
                    create: preparedItems
                }
            },
            include: { items: true }
        });

        // Re-link existing SalesDeliveryItem.orderItemId to newly created SalesOrderItems by productId
        if (hasDeliveries) {
            const newOrderItemByProduct = new Map<string, string>();
            for (const oi of order.items) {
                if (!newOrderItemByProduct.has(oi.productId)) {
                    newOrderItemByProduct.set(oi.productId, oi.id);
                }
            }
            for (const del of existingDeliveries) {
                for (const di of del.items) {
                    const matchedId = newOrderItemByProduct.get(di.productId);
                    if (matchedId) {
                        await tx.salesDeliveryItem.update({
                            where: { id: di.id },
                            data: { orderItemId: matchedId }
                        });
                    }
                }
            }
        }

        // 4. Propagate updated invoice number to all linked deliveries
        if (invoiceNumber !== oldOrder.invoiceNumber) {
            await tx.salesDelivery.updateMany({
                where: { orderId: id },
                data: { invoiceNumber: invoiceNumber }
            });
        }

        revalidatePath("/sales");
        return { success: true };
    });
}

export async function deleteSalesOrderService(id: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        const order = await tx.salesOrder.findUnique({
            where: { id },
            include: { deliveries: true }
        });

        if (!order) throw new Error("Order tidak ditemukan");
        
        const activeDeliveries = order.deliveries.filter((d: any) => !d.isVoid);
        if (activeDeliveries.length > 0) {
            throw new Error("Tidak dapat menghapus PO yang sudah memiliki pengiriman (SJ) aktif. Batalkan SJ terlebih dahulu.");
        }

        // Unlink any voided deliveries so we can delete the SalesOrder without foreign key issues
        await tx.salesDelivery.updateMany({
            where: { orderId: id },
            data: { orderId: null }
        });

        await tx.salesOrderItem.deleteMany({ where: { orderId: id } });
        await tx.salesOrder.delete({ where: { id } });

        revalidatePath("/sales");
        return { success: true };
    }, { timeout: 30000 });
}
