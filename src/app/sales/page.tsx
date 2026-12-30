import { getPrisma } from "@/lib/prisma";
import SalesDashboard from "@/app/sales/SalesDashboard";
import { serializeDecimal } from "@/lib/utils";
import { querySalesData } from "@/lib/queries/sales-purchase";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";

export default async function SalesPage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }
    if (!hasModuleAccess(session, "SALES")) {
        redirect("/");
    }

    const isAdmin = session?.user?.role?.toUpperCase() === "ADMIN";

    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    const [
        rawProducts,
        rawWarehouses,
        salesData,
        rawCustomers,
        rawSalesReturns,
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
        querySalesData({ month: currentMonth, year: currentYear }),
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
        prisma.systemSetting.findUnique({ where: { id: "global" } }).catch(() => null)
    ]);

    const products = serializeDecimal(rawProducts);
    const warehouses = serializeDecimal(rawWarehouses);
    const deliveries = salesData.deliveries;
    const serializedCustomers = serializeDecimal(rawCustomers);
    const salesReturns = serializeDecimal(rawSalesReturns);
    const salesOrders = salesData.salesOrders;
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
