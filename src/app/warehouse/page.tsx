import { getPrisma } from "@/lib/prisma";
import { WarehouseDashboard } from "./WarehouseDashboard";
import { serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export default async function WarehousePage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }
    // 1. Fetch all required warehouse data in a single parallel roundtrip
    const [products, warehouses, recentReceiptsRaw, latestGRItems, rawMovements, rawPendingPRs, verifiedGRs] = await Promise.all([
        prisma.product.findMany({
            include: { stocks: true },
            orderBy: { sku: 'asc' }
        }).catch(() => []),
        prisma.warehouse.findMany().catch(() => []),
        prisma.goodsReceipt.findMany({
            where: { isVoid: false, isVerified: false },
            include: { 
                items: { include: { product: { select: { id: true, sku: true, name: true, uom: true, barcode: true } } } },
                warehouse: { select: { id: true, name: true } }
            },
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        prisma.goodsReceiptItem.findMany({
            where: { receipt: { isVoid: false }, purchasePrice: { gt: 0 } },
            select: {
                productId: true,
                purchasePrice: true,
                receipt: { select: { receivedFrom: true, salesPerson: true, taxRate: true } }
            },
            orderBy: { id: 'desc' }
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

    // Build latest price map for all products
    const latestPriceMap = new Map<string, { hpp: number; salesPerson: string; taxRate: number }>();
    latestGRItems.forEach((it: any) => {
        if (!latestPriceMap.has(it.productId)) {
            latestPriceMap.set(it.productId, {
                hpp: Number(it.purchasePrice || 0),
                salesPerson: it.receipt?.salesPerson || '-',
                taxRate: Number(it.receipt?.taxRate || 0)
            });
        }
        const vendorKey = `${it.productId}_${(it.receipt?.receivedFrom || 'CIBINONG').trim().toLowerCase()}`;
        if (!latestPriceMap.has(vendorKey)) {
            latestPriceMap.set(vendorKey, {
                hpp: Number(it.purchasePrice || 0),
                salesPerson: it.receipt?.salesPerson || '-',
                taxRate: Number(it.receipt?.taxRate || 0)
            });
        }
    });

    const safeProducts = products.map((p: any) => {
        const meta = latestPriceMap.get(p.id);
        const resolvedPrice = Number(p.purchasePrice) > 0 ? Number(p.purchasePrice) : (meta?.hpp || 0);
        return {
            ...p,
            purchasePrice: resolvedPrice,
            stocks: p.stocks.map((s: any) => {
                const sVendorKey = `${p.id}_${(s.vendorName || 'CIBINONG').trim().toLowerCase()}`;
                const vendorMeta = latestPriceMap.get(sVendorKey) || meta;
                return {
                    ...s,
                    hpp: vendorMeta?.hpp || resolvedPrice,
                    salesPerson: vendorMeta?.salesPerson || '-',
                    taxRate: vendorMeta?.taxRate || 0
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
