export const NON_ELIGIBLE_SJ_STATUSES = new Set([
    "DRAFT",
    "CLOSED",
    "COMPLETED",
    "CANCELLED",
    "VOID",
]);

const QTY_EPSILON = 1e-6;

export interface OrderItemProgress {
    item: any;
    orderedQty: number;
    effectiveShipped: number;
    remainingQty: number;
}

export interface OrderShipmentProgress {
    totalItems: number;
    remainingItemsCount: number;
    totalRemainingQty: number;
    hasRemainingItems: boolean;
    items: OrderItemProgress[];
    remainingByItemId: Map<string, number>;
}

/**
 * Computes effective shipped & remaining quantities per SalesOrderItem by
 * reconciling `SalesOrderItem.shippedQuantity` with all non-void
 * `SalesDelivery` items linked to the order (both explicit `orderItemId` links
 * and legacy unlinked product-level links).
 */
export function computeOrderShipmentProgress(order: any): OrderShipmentProgress {
    const orderItems: any[] = Array.isArray(order?.items) ? order.items : [];
    const deliveries: any[] = Array.isArray(order?.deliveries)
        ? order.deliveries.filter((d: any) => !d?.isVoid)
        : [];

    const directByItem = new Map<string, number>();
    const unlinkedByProduct = new Map<string, number>();

    for (const delivery of deliveries) {
        const deliveryItems: any[] = Array.isArray(delivery?.items) ? delivery.items : [];
        for (const dItem of deliveryItems) {
            const qty = Number(dItem?.quantity || 0);
            if (qty <= 0) continue;

            if (dItem?.orderItemId) {
                directByItem.set(
                    dItem.orderItemId,
                    (directByItem.get(dItem.orderItemId) || 0) + qty
                );
            } else if (dItem?.productId) {
                unlinkedByProduct.set(
                    dItem.productId,
                    (unlinkedByProduct.get(dItem.productId) || 0) + qty
                );
            }
        }
    }

    const itemProgressList: OrderItemProgress[] = [];
    const remainingByItemId = new Map<string, number>();
    let remainingItemsCount = 0;
    let totalRemainingQty = 0;

    for (const oi of orderItems) {
        const orderedQty = Number(oi?.quantity || 0);
        const fromField = Number(oi?.shippedQuantity || 0);
        const fromDirect = oi?.id ? directByItem.get(oi.id) || 0 : 0;

        let effectiveShipped = Math.max(fromField, fromDirect);

        if (effectiveShipped < orderedQty && oi?.productId) {
            const extraPool = unlinkedByProduct.get(oi.productId) || 0;
            const take = Math.min(orderedQty - effectiveShipped, extraPool);
            if (take > 0) {
                effectiveShipped += take;
                unlinkedByProduct.set(oi.productId, extraPool - take);
            }
        }

        const rawRemaining = orderedQty - effectiveShipped;
        const remainingQty = rawRemaining > QTY_EPSILON ? Number(rawRemaining.toFixed(6)) : 0;

        if (remainingQty > 0) {
            remainingItemsCount += 1;
            totalRemainingQty += remainingQty;
        }

        if (oi?.id) {
            remainingByItemId.set(oi.id, remainingQty);
        }

        itemProgressList.push({
            item: oi,
            orderedQty,
            effectiveShipped,
            remainingQty,
        });
    }

    return {
        totalItems: orderItems.length,
        remainingItemsCount,
        totalRemainingQty: Number(totalRemainingQty.toFixed(6)),
        hasRemainingItems: remainingItemsCount > 0,
        items: itemProgressList,
        remainingByItemId,
    };
}

/**
 * Determines whether a SalesOrder/PO still has unshipped goods and should be
 * selectable in the Surat Jalan (SJ) creation dropdown.
 */
export function isOrderEligibleForSJ(order: any): boolean {
    if (!order) return false;
    const status = String(order.status || "").trim().toUpperCase();
    if (NON_ELIGIBLE_SJ_STATUSES.has(status)) return false;
    return computeOrderShipmentProgress(order).hasRemainingItems;
}
