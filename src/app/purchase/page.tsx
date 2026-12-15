import { getPrisma } from "@/lib/prisma";
import { PurchaseDashboard } from "./PurchaseDashboard";
import { serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export default async function PurchasePage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }

    const isAdmin = session?.user?.role?.toUpperCase() === "ADMIN";
    
    const receiptFilter = {};
    const returnFilter = {};
    
    const [
        rawProducts,
        rawWarehouses,
        rawVendors,
        rawReceipts,
        rawReturns,
        rawPurchaseRequests,
        rawCoa
    ] = await Promise.all([
        prisma.product.findMany({
            select: { 
                id: true, sku: true, name: true, uom: true, barcode: true, purchasePrice: true,
                stocks: {
                    where: { quantity: { not: 0 } },
                    select: { quantity: true, warehouseId: true, vendorName: true }
                }
            },
            orderBy: { sku: 'asc' }
        }).catch(() => []),
        prisma.warehouse.findMany({
            select: { id: true, name: true }
        }).catch(() => []),
        prisma.vendor.findMany({
            select: { id: true, name: true, address: true, phone: true, email: true, npwp: true },
            orderBy: { name: 'asc' }
        }).catch(() => []),
        prisma.goodsReceipt.findMany({
            where: receiptFilter,
            take: 800,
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
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        prisma.purchaseReturn.findMany({
            where: returnFilter,
            take: 250,
            select: {
                id: true,
                returnNumber: true,
                receiptId: true,
                date: true,
                status: true,
                notes: true,
                createdAt: true,
                isVoid: true,
                receipt: { select: { id: true, receiptNumber: true, receivedFrom: true } },
                items: {
                    select: {
                        id: true,
                        productId: true,
                        quantity: true,
                        reason: true,
                        product: { select: { id: true, sku: true, name: true, uom: true } }
                    }
                }
            },
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        (prisma as any).purchaseRequest.findMany({
            where: {
                category: 'PEMBELIAN',
                vendorName: { not: null }
            },
            take: 600,
            select: {
                id: true,
                number: true,
                date: true,
                status: true,
                notes: true,
                category: true,
                salesPerson: true,
                vendorName: true,
                warehouseId: true,
                taxRate: true,
                totalDiscount: true,
                goodsReceiptId: true,
                createdAt: true,
                requestedBy: { select: { id: true, name: true } },
                approvedBy: { select: { id: true, name: true } },
                verifiedBy: { select: { id: true, name: true } },
                items: {
                    select: {
                        id: true,
                        itemName: true,
                        quantity: true,
                        estimatedPrice: true,
                        productId: true,
                        discount: true,
                        uom: true,
                        product: { select: { id: true, sku: true, name: true, uom: true } }
                    }
                }
            },
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        prisma.financeAccount.findMany({
            orderBy: { code: 'asc' }
        }).catch(() => [])
    ]);

    const products = serializeDecimal(rawProducts);
    const warehouses = serializeDecimal(rawWarehouses);
    const vendors = serializeDecimal(rawVendors);
    const receipts = serializeDecimal(rawReceipts);
    const returns = serializeDecimal(rawReturns);
    const purchaseRequests = serializeDecimal(rawPurchaseRequests);
    const coa = serializeDecimal(rawCoa);

    return (
        <PurchaseDashboard
            initialReceipts={receipts}
            initialReturns={returns}
            initialRequests={purchaseRequests}
            products={products}
            warehouses={warehouses}
            vendors={vendors}
            coa={coa}
        />
    );
}
