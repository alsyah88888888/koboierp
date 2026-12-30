import { getPrisma } from "@/lib/prisma";
import { WarehouseDashboard } from "./WarehouseDashboard";
import { serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";

export default async function WarehousePage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }
    if (!hasModuleAccess(session, "WAREHOUSE")) {
        redirect("/");
    }
    // 1. Fetch all required warehouse data in a single parallel roundtrip
    const [products, warehouses, recentReceiptsRaw, latestGRItems, activeLots, rawMovements, rawPendingPRs, verifiedGRs] = await Promise.all([
        prisma.product.findMany({
            include: { stocks: true },
            orderBy: { sku: 'asc' }
        }).catch(() => []),
        prisma.warehouse.findMany().catch(() => []),
        prisma.goodsReceipt.findMany({
            where: { isVoid: false, isVerified: false },
            include: { 
                items: {
                    include: {
                        product: { select: { id: true, sku: true, name: true, uom: true, barcode: true } },
                        lot: { select: { remainingQty: true } }
                    }
                },
                warehouse: { select: { id: true, name: true } }
            },
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        prisma.goodsReceiptItem.findMany({
            where: { receipt: { isVoid: false } },
            select: {
                id: true,
                productId: true,
                purchasePrice: true,
                receipt: { select: { receiptNumber: true, receivedFrom: true, salesPerson: true, taxRate: true, date: true } }
            },
            orderBy: { id: 'desc' }
        }).catch(() => []),
        prisma.productLot.findMany({
            where: { isVoided: false, remainingQty: { gt: 0 } },
            select: {
                productId: true,
                supplierName: true,
                grNumber: true,
                remainingQty: true,
                purchasePrice: true,
                grItem: {
                    select: {
                        receipt: { select: { receivedFrom: true, salesPerson: true, taxRate: true } }
                    }
                }
            }
        }).catch(() => []),
        prisma.stockMovement.findMany({
            take: 10,
            orderBy: { createdAt: 'desc' },
            include: {
                product: { select: { id: true, name: true, sku: true } },
                warehouse: { select: { id: true, name: true } }
            }
        }).catch(() => []),
        (prisma as any).purchaseRequest.findMany({
            where: {
                category: 'PEMBELIAN',
                status: { notIn: ['REJECTED', 'EXECUTED'] }
            },
            include: {
                items: { include: { product: { select: { id: true, sku: true, name: true, uom: true, barcode: true, category: true, purchasePrice: true } } } },
                requestedBy: { select: { name: true } }
            },
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        (prisma as any).goodsReceipt.findMany({
            where: { isVerified: true },
            select: { receiptNumber: true, purchaseRequestId: true }
        }).catch(() => [])
    ]);

    const normalizeSales = (sp: any): string => {
        const clean = String(sp || '').trim().toUpperCase();
        return clean && clean !== '-' ? clean : '';
    };

    // Sort all non-void GR items by actual receipt date DESC, then id DESC
    const sortedGRItems = [...(latestGRItems || [])].sort((a: any, b: any) => {
        const da = a.receipt?.date ? new Date(a.receipt.date).getTime() : 0;
        const db = b.receipt?.date ? new Date(b.receipt.date).getTime() : 0;
        if (db !== da) return db - da;
        return String(b.id || '').localeCompare(String(a.id || ''));
    });

    // Map receiptNumber -> salesPerson / taxRate for active lots fallback
    const grMetaByNumber = new Map<string, { salesPerson: string; taxRate: number }>();
    const latestSalesByVendor = new Map<string, { salesPerson: string; taxRate: number }>();
    const latestSalesByProduct = new Map<string, { salesPerson: string; taxRate: number }>();
    const latestPriceByVendor = new Map<string, { hpp: number; taxRate: number }>();
    const latestPriceByProduct = new Map<string, { hpp: number; taxRate: number }>();

    for (const it of sortedGRItems) {
        const sp = normalizeSales(it.receipt?.salesPerson);
        const tax = Number(it.receipt?.taxRate || 0);
        const price = Number(it.purchasePrice || 0);
        const vendorKey = `${it.productId}_${(it.receipt?.receivedFrom || 'CIBINONG').trim().toLowerCase()}`;

        if (it.receipt?.receiptNumber && !grMetaByNumber.has(it.receipt.receiptNumber)) {
            grMetaByNumber.set(it.receipt.receiptNumber, { salesPerson: sp, taxRate: tax });
        }
        // Sales lookup includes ALL non-void LPBs (even price = 0) so PF/BC/OWEN is never skipped
        if (sp) {
            if (!latestSalesByVendor.has(vendorKey)) {
                latestSalesByVendor.set(vendorKey, { salesPerson: sp, taxRate: tax });
            }
            if (!latestSalesByProduct.has(it.productId)) {
                latestSalesByProduct.set(it.productId, { salesPerson: sp, taxRate: tax });
            }
        }
        // HPP lookup kept separate so price = 0 bonus/free goods never wipe HPP, and other vendors never override salesPerson
        if (price > 0) {
            if (!latestPriceByVendor.has(vendorKey)) {
                latestPriceByVendor.set(vendorKey, { hpp: price, taxRate: tax });
            }
            if (!latestPriceByProduct.has(it.productId)) {
                latestPriceByProduct.set(it.productId, { hpp: price, taxRate: tax });
            }
        }
    }

    // Priority 1: Active ProductLots (remainingQty > 0) weighted by remaining quantity per salesPerson
    const activeLotSalesQtyByVendor = new Map<string, Map<string, number>>();
    const activeLotSalesQtyByProduct = new Map<string, Map<string, number>>();
    const activeLotMetaByVendor = new Map<string, { hpp: number; taxRate: number }>();

    for (const lot of (activeLots || []) as any[]) {
        const supplier = (lot.grItem?.receipt?.receivedFrom || lot.supplierName || 'CIBINONG').trim().toLowerCase();
        const vendorKey = `${lot.productId}_${supplier}`;
        const grMeta = lot.grNumber ? grMetaByNumber.get(lot.grNumber) : undefined;
        const sp = normalizeSales(lot.grItem?.receipt?.salesPerson || grMeta?.salesPerson);
        const qty = Number(lot.remainingQty || 0);
        const lotPrice = Number(lot.purchasePrice || 0);
        const lotTax = Number(lot.grItem?.receipt?.taxRate ?? grMeta?.taxRate ?? 0);

        if (sp && qty > 0) {
            if (!activeLotSalesQtyByVendor.has(vendorKey)) activeLotSalesQtyByVendor.set(vendorKey, new Map());
            const vMap = activeLotSalesQtyByVendor.get(vendorKey)!;
            vMap.set(sp, (vMap.get(sp) || 0) + qty);

            if (!activeLotSalesQtyByProduct.has(lot.productId)) activeLotSalesQtyByProduct.set(lot.productId, new Map());
            const pMap = activeLotSalesQtyByProduct.get(lot.productId)!;
            pMap.set(sp, (pMap.get(sp) || 0) + qty);
        }
        if (lotPrice > 0 && !activeLotMetaByVendor.has(vendorKey)) {
            activeLotMetaByVendor.set(vendorKey, { hpp: lotPrice, taxRate: lotTax });
        }
    }

    const pickDominantSales = (qtyMap?: Map<string, number>): string => {
        if (!qtyMap || qtyMap.size === 0) return '';
        let bestSales = '';
        let bestQty = -1;
        for (const [sp, q] of qtyMap.entries()) {
            if (q > bestQty) {
                bestQty = q;
                bestSales = sp;
            }
        }
        return bestSales;
    };

    const safeProducts = products.map((p: any) => {
        const prodPriceMeta = latestPriceByProduct.get(p.id);
        const resolvedPrice = Number(p.purchasePrice) > 0 ? Number(p.purchasePrice) : (prodPriceMeta?.hpp || 0);
        const prodActiveSales = pickDominantSales(activeLotSalesQtyByProduct.get(p.id));
        const prodLatestSales = latestSalesByProduct.get(p.id);

        return {
            ...p,
            purchasePrice: resolvedPrice,
            stocks: p.stocks.map((s: any) => {
                const sVendorNorm = (s.vendorName || 'CIBINONG').trim().toLowerCase();
                const sVendorKey = `${p.id}_${sVendorNorm}`;

                // Accurate Sales Person attribution:
                // 1) Active Lot for (product, vendor) -> 2) Latest non-void LPB (incl. price=0) for (product, vendor)
                // -> 3) Active Lot for product -> 4) Latest non-void LPB for product
                const vendorActiveSales = pickDominantSales(activeLotSalesQtyByVendor.get(sVendorKey));
                const vendorLatestSales = latestSalesByVendor.get(sVendorKey);
                const resolvedSales =
                    vendorActiveSales ||
                    vendorLatestSales?.salesPerson ||
                    prodActiveSales ||
                    prodLatestSales?.salesPerson ||
                    '-';

                const vendorLotMeta = activeLotMetaByVendor.get(sVendorKey);
                const vendorPriceMeta = latestPriceByVendor.get(sVendorKey);
                const resolvedHpp = vendorLotMeta?.hpp || vendorPriceMeta?.hpp || resolvedPrice;
                const resolvedTax =
                    vendorLotMeta?.taxRate ??
                    vendorLatestSales?.taxRate ??
                    vendorPriceMeta?.taxRate ??
                    prodPriceMeta?.taxRate ??
                    0;

                return {
                    ...s,
                    hpp: resolvedHpp,
                    salesPerson: resolvedSales,
                    taxRate: resolvedTax
                };
            })
        };
    });

    const verifiedPRIds = new Set(verifiedGRs.map((g: any) => g.purchaseRequestId).filter(Boolean));
    const verifiedGRNumbers = new Set(verifiedGRs.map((g: any) => g.receiptNumber).filter(Boolean));

    const pendingPRsOnly = (rawPendingPRs || []).filter((pr: any) => {
        if (verifiedPRIds.has(pr.id)) return false;
        if (pr.receiptNumber && verifiedGRNumbers.has(pr.receiptNumber)) return false;
        return true;
    });

    return <WarehouseDashboard
        initialProducts={serializeDecimal(safeProducts)}
        warehouses={serializeDecimal(warehouses)}
        unverifiedReceipts={serializeDecimal(recentReceiptsRaw)}
        movements={serializeDecimal(rawMovements)}
        pendingPurchaseRequests={serializeDecimal(pendingPRsOnly)}
    />;
}
