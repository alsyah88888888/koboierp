import { getPrisma } from "@/lib/prisma";
import DeliveryDashboard from "./DeliveryDashboard";
import { serializeDecimal } from "@/lib/utils";
import {
    NON_ELIGIBLE_SJ_STATUSES,
    isOrderEligibleForSJ,
} from "@/lib/utils/sales-order-progress";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";

export default async function DeliveryPage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }

    if (!hasModuleAccess(session, "DELIVERY")) {
        redirect("/");
    }

    const userFilter = {};
    
    const [
        rawProducts,
        rawWarehouses,
        rawDeliveries,
        rawCustomers,
        rawSalesOrders,
        rawSystemSettings
    ] = await Promise.all([
        prisma.product.findMany({
            select: {
                id: true, sku: true, name: true, barcode: true, uom: true, category: true, salesPrice: true, purchasePrice: true,
                stocks: {
                    where: { quantity: { not: 0 } },
                    select: { id: true, productId: true, warehouseId: true, vendorName: true, quantity: true }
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
                deliveryStatus: true,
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
                        product: { select: { id: true, sku: true, name: true, uom: true } }
                    }
                }
            },
            orderBy: { createdAt: 'desc' },
        }).catch(() => []),
        prisma.customer.findMany({
            select: { id: true, name: true, address: true, phone: true, email: true, npwp: true },
            orderBy: { name: 'asc' }
        }).catch(() => []),
        (prisma as any).salesOrder.findMany({
            where: {
                status: {
                    notIn: Array.from(NON_ELIGIBLE_SJ_STATUSES),
                },
            },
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
            orderBy: { date: 'desc' },
        }).catch(() => []),
        prisma.systemSetting.findUnique({ where: { id: "global" } }).catch(() => null)
    ]);

    const products = serializeDecimal(rawProducts);
    const warehouses = serializeDecimal(rawWarehouses);
    const deliveries = serializeDecimal(rawDeliveries);
    const serializedCustomers = serializeDecimal(rawCustomers);
    const salesOrders = serializeDecimal(rawSalesOrders).filter(isOrderEligibleForSJ);
    const systemSettings = serializeDecimal(rawSystemSettings);

    return (
        <DeliveryDashboard
            initialDeliveries={deliveries}
            initialSalesOrders={salesOrders}
            products={products}
            warehouses={warehouses}
            customers={serializedCustomers}
            systemSettings={systemSettings}
        />
    );
}
