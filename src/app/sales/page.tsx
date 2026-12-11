import { getPrisma } from "@/lib/prisma";
import SalesDashboard from "@/app/sales/SalesDashboard";
import { serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";

export default async function SalesPage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }

    const isAdmin = session?.user?.role?.toUpperCase() === "ADMIN";

    const userFilter = {};
    
    const [
        rawProducts,
        rawWarehouses,
        rawDeliveries,
        rawCustomers,
        rawSalesReturns,
        rawSalesOrders,
        rawSystemSettings
    ] = await Promise.all([
        prisma.product.findMany({
            select: {
                id: true,
                sku: true,
                name: true,
                barcode: true,
                uom: true,
                category: true,
                salesPrice: true,
                purchasePrice: true,
                stocks: {
                    where: { quantity: { not: 0 } },
                    select: {
                        id: true,
                        productId: true,
                        warehouseId: true,
                        vendorName: true,
                        quantity: true
                    }
                }
            },
            orderBy: { sku: 'asc' }
        }).catch(() => []),
        prisma.warehouse.findMany({
            select: { id: true, name: true }
        }).catch(() => []),
        prisma.salesDelivery.findMany({
            where: userFilter,
            take: 800,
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
            orderBy: { createdAt: 'desc' }
        }).catch(() => []),
        prisma.customer.findMany({
            select: { id: true, name: true, address: true, phone: true, email: true, npwp: true },
            orderBy: { name: 'asc' }
        }).catch(() => []),
        prisma.salesReturn.findMany({
            where: {},
            take: 250,
            select: {
                id: true,
                returnNumber: true,
                deliveryId: true,
                date: true,
                status: true,
                notes: true,
                createdAt: true,
                isVoid: true,
                delivery: { select: { id: true, deliveryNumber: true, buyerName: true } },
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
        (prisma as any).salesOrder.findMany({
            where: {},
            take: 600,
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
                }
            },
            orderBy: { date: 'desc' }
        }).catch(() => []),
        prisma.systemSetting.findUnique({ where: { id: "global" } }).catch(() => null)
    ]);

    const products = serializeDecimal(rawProducts);
    const warehouses = serializeDecimal(rawWarehouses);
    const deliveries = serializeDecimal(rawDeliveries);
    const serializedCustomers = serializeDecimal(rawCustomers);
    const salesReturns = serializeDecimal(rawSalesReturns);
    const salesOrders = serializeDecimal(rawSalesOrders);
    const systemSettings = serializeDecimal(rawSystemSettings);

    return (
        <SalesDashboard
            initialDeliveries={deliveries}
            initialReturns={salesReturns}
            initialSalesOrders={salesOrders}
            products={products}
            warehouses={warehouses}
            customers={serializedCustomers}
            systemSettings={systemSettings}
        />
    );
}
