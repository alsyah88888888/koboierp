"use server";

import { revalidatePath } from "next/cache";

/**
 * PURCHASE ACTIONS
 * Entry points for purchase operations.
 * Use dynamic imports for services to satisfy build boundaries.
 */

export async function createPurchaseRequestAction(data: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { createPurchaseRequestService } = require("@/lib/services/purchase-service");

        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        return await createPurchaseRequestService(data, session.user.id);
    } catch (err: any) {
        console.error("[createPurchaseRequestAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while creating the purchase request." };
    }
}

export async function updatePurchaseRequestAction(id: string, data: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { updatePurchaseRequestService } = require("@/lib/services/purchase-service");

        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        return await updatePurchaseRequestService(id, data, session.user.id);
    } catch (err: any) {
        console.error("[updatePurchaseRequestAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while updating the purchase request." };
    }
}

export async function createGoodsReceiptAction(data: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { createGoodsReceiptService } = require("@/lib/services/purchase-service");

        const { GoodsReceiptSchema } = require("@/lib/schemas");
        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        const validated = GoodsReceiptSchema.parse(data);

        const res = await createGoodsReceiptService(validated, session.user.id);
        
        const { logAction } = require("@/lib/audit");
        await logAction({
            userId: session.user.id,
            action: "CREATE_GOODS_RECEIPT",
            resource: "GoodsReceipt",
            resourceId: res.receiptNumber,
            details: { receiptNumber: res.receiptNumber }
        });

        return res;
    } catch (err: any) {
        console.error("[createGoodsReceiptAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while creating the goods receipt." };
    }
}

export async function deleteGoodsReceiptAction(id: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const { logAction } = require("@/lib/audit");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    const role = session?.user?.role?.toUpperCase();
    if (role !== "ADMIN" && role !== "PURCHASE") throw new Error("Unauthorized: Only Admin or Purchase can delete receipts");

    const receiptData = await prisma.goodsReceipt.findUnique({
        where: { id }
    });

    if (receiptData) {
        await logAction({
            userId: session?.user?.id,
            action: "DELETE_GOODS_RECEIPT",
            resource: "GoodsReceipt",
            resourceId: receiptData.receiptNumber,
            details: {
                id: receiptData.id,
                receiptNumber: receiptData.receiptNumber,
                receivedFrom: receiptData.receivedFrom,
                grandTotal: Number(receiptData.grandTotal || 0)
            }
        });
    }

    return await prisma.$transaction(async (tx: any) => {
        const receipt = await tx.goodsReceipt.findUnique({
            where: { id },
            include: { items: true }
        });

        if (!receipt) throw new Error("Receipt not found");

        for (const item of receipt.items) {
            const vendorName = receipt.receivedFrom || "UMUM";
            await tx.stock.update({
                where: {
                    productId_warehouseId_vendorName: {
                        productId: item.productId,
                        warehouseId: receipt.warehouseId,
                        vendorName: vendorName
                    }
                },
                data: { quantity: { decrement: item.quantity } }
            });

            await tx.stockMovement.create({
                data: {
                    productId: item.productId,
                    warehouseId: receipt.warehouseId,
                    vendorName: vendorName,
                    quantity: -item.quantity,
                    type: "PURCHASE_DELETE",
                    reference: receipt.receiptNumber
                }
            });
        }

        await tx.goodsReceiptItem.deleteMany({ where: { receiptId: id } });
        
        // Void associated ProductLots
        await tx.productLot.updateMany({
            where: { grNumber: receipt.receiptNumber },
            data: { isVoided: true, remainingQty: 0 }
        });

        await tx.goodsReceipt.delete({ where: { id } });

        revalidatePath("/purchase");
        revalidatePath("/warehouse");
        revalidatePath("/finance");
        revalidatePath("/");

        return { success: true };
    });
}

export async function createPurchaseOrderAction(data: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { getPrisma } = require("@/lib/prisma");
        const prisma = getPrisma();

        return await prisma.$transaction(async (tx: any) => {
            const today = new Date();
            const dateStr = `${today.getFullYear()}${(today.getMonth() + 1).toString().padStart(2, '0')}${today.getDate().toString().padStart(2, '0')}`;
            const prefix = `KB-PO-${dateStr}-`;
            const latest = await tx.purchaseOrder.findFirst({
                where: { orderNumber: { startsWith: prefix } },
                orderBy: { orderNumber: 'desc' }
            });

            let nextNum = 1;
            if (latest) {
                const parts = latest.orderNumber.split('-');
                const lastSeq = parseInt(parts[parts.length - 1]);
                if (!isNaN(lastSeq)) nextNum = lastSeq + 1;
            }
            const orderNumber = `${prefix}${String(nextNum).padStart(3, '0')}`;

            const session = (await getServerSession(getAuthOptions())) as any;
            const po = await tx.purchaseOrder.create({
                data: {
                    orderNumber,
                    vendorId: data.vendorId,
                    notes: data.notes,
                    createdById: session?.user?.id,
                    items: {
                        create: data.items.map((i: any) => ({
                            productId: i.productId,
                            quantity: i.quantity,
                            uom: i.uom,
                            purchasePrice: i.purchasePrice as any
                        }))
                    }
                }
            });

            revalidatePath("/purchase");
            return po;
        });
    } catch (err: any) {
        console.error("[createPurchaseOrderAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while creating the purchase order." };
    }
}

export async function deletePurchaseRequestAction(id: string) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { getPrisma } = require("@/lib/prisma");
        const prisma = getPrisma();

        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        return await prisma.$transaction(async (tx: any) => {
            const pr = await tx.purchaseRequest.findUnique({
                where: { id }
            });

            if (!pr) throw new Error("Pengajuan tidak ditemukan");

            // If EXECUTED, cleanup financial records
            if (pr.status === "EXECUTED") {
                // Find associated transactions by searching for the PR number in description
                const transactions = await tx.financeTransaction.findMany({
                    where: {
                        OR: [
                            { referenceNumber: pr.number },
                            { description: { startsWith: `Payment for PR: ${pr.number}` } }
                        ]
                    }
                });

                for (const ftx of transactions) {
                    // Delete journal entries first
                    await tx.journalEntry.deleteMany({
                        where: { transactionId: ftx.id }
                    });
                    // Delete the transaction itself
                    await tx.financeTransaction.delete({
                        where: { id: ftx.id }
                    });
                }
            }

            // Standard cleanup
            await tx.purchaseRequestItem.deleteMany({ where: { purchaseRequestId: id } });
            await tx.purchaseRequest.delete({ where: { id } });

            revalidatePath("/purchase");
            revalidatePath("/purchase/request");
            revalidatePath("/operational");
            revalidatePath("/finance");
            revalidatePath("/");

            return { success: true };
        }, { timeout: 30000 });
    } catch (err: any) {
        console.error("[deletePurchaseRequestAction] ERROR:", err);
        return { error: err.message || "Gagal menghapus pengajuan" };
    }
}

export async function updateGoodsReceiptAction(id: string, data: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { updateGoodsReceiptService } = require("@/lib/services/purchase-service");

        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        return await updateGoodsReceiptService(id, data, session.user.id);
    } catch (err: any) {
        console.error("[updateGoodsReceiptAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while updating the goods receipt." };
    }
}

export async function createPurchaseReturnAction(data: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { createPurchaseReturnService } = require("@/lib/services/purchase-service");

        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        return await createPurchaseReturnService(data, session.user.id);
    } catch (err: any) {
        console.error("[createPurchaseReturnAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while creating the purchase return." };
    }
}

export async function deletePurchaseReturnAction(id: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { deletePurchaseReturnService } = require("@/lib/services/purchase-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    const role = session?.user?.role?.toUpperCase();
    if (!["ADMIN", "PURCHASE", "WAREHOUSE", "FINANCE"].includes(role)) throw new Error("Unauthorized: Only Admin, Purchase, Warehouse, or Finance can delete returns");

    return await deletePurchaseReturnService(id);
}

export async function updatePurchaseRequestStatusAction(id: string, status: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { updatePurchaseRequestStatusService } = require("@/lib/services/purchase-service");

    const session = (await getServerSession(getAuthOptions())) as any;
    const role = session?.user?.role?.toUpperCase();
    
    if (!session?.user?.id) throw new Error("Unauthorized");
    
    // Strict Role Validation
    if (status === "APPROVED_BY_ADMIN" && role !== "ADMIN") throw new Error("Hanya ADMIN yang bisa menyetujui pengajuan ini");
    if (status === "VERIFIED_BY_FINANCE" && role !== "FINANCE" && role !== "ADMIN") throw new Error("Hanya FINANCE yang bisa memverifikasi pengajuan ini");

    return await updatePurchaseRequestStatusService(id, status, session.user.id);
}

export async function getPurchaseRequestSummaryAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");
    const { getPurchaseRequestSummaryService } = require("@/lib/services/purchase-service");
    return await getPurchaseRequestSummaryService();
}

export async function getPurchaseRequestsAction() {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const { serializeDecimal } = require("@/lib/utils");
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session?.user?.id) throw new Error("Unauthorized");
    const prisma = getPrisma();
    const rows = await prisma.purchaseRequest.findMany({
        include: { 
            requestedBy: { select: { id: true, name: true, role: true } },
            items: true 
        },
        orderBy: { createdAt: 'desc' }
    });
    return serializeDecimal(rows);
}

export async function executePurchaseRequestAction(id: string, paymentData: any) {
    try {
        const { getAuthOptions } = require("@/lib/auth");
        const { getServerSession } = require("next-auth");
        const { executePurchaseRequestService } = require("@/lib/services/purchase-service");

        const session = (await getServerSession(getAuthOptions())) as any;
        if (!session?.user?.id) throw new Error("Unauthorized");

        return await executePurchaseRequestService(id, paymentData, session.user.id);
    } catch (err: any) {
        console.error("[executePurchaseRequestAction] ERROR:", err);
        return { error: err.message || "An unexpected error occurred while executing the request." };
    }
}

export async function verifyPurchaseReturnAction(id: string) {
    const { getAuthOptions } = require("@/lib/auth");
    const { getServerSession } = require("next-auth");
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const session = (await getServerSession(getAuthOptions())) as any;
    const role = session?.user?.role?.toUpperCase();
    if (role !== "ADMIN" && role !== "FINANCE") throw new Error("Unauthorized: Only Admin or Finance can verify returns");

    return await prisma.$transaction(async (tx: any) => {
        const ret = await tx.purchaseReturn.findUnique({
            where: { id },
            include: {
                receipt: { include: { items: true } },
                items: true
            }
        });

        if (!ret || ret.status !== "PENDING") throw new Error("Invalid or already verified return");

        let totalValue = 0;
        const taxRate = Number(ret.receipt.taxRate || 0);

        ret.items.forEach((retItem: any) => {
            const receiptItem = ret.receipt.items.find((i: any) => i.productId === retItem.productId);
            if (receiptItem) {
                const itemBase = (retItem.quantity * Number(receiptItem.purchasePrice));
                const itemTax = Math.round(itemBase * (taxRate / 100));
                totalValue += (itemBase + itemTax);
            }
        });

        await tx.purchaseReturn.update({
            where: { id },
            data: { status: "VERIFIED_BY_FINANCE" }
        });

        const vendor = await tx.vendor.findFirst({ where: { name: ret.receipt.receivedFrom } });
        if (vendor) {
            await tx.vendor.update({
                where: { id: vendor.id },
                data: { balance: { decrement: totalValue } }
            });
        }

        const apAccount = await tx.financeAccount.findUnique({ where: { code: '201' } });
        const invAccount = await tx.financeAccount.findUnique({ where: { code: '104' } });

        if (apAccount && invAccount) {
            await tx.journalEntry.create({ data: { description: `Retur Pembelian (Potongan Hutang): ${ret.returnNumber}`, amount: totalValue as any, type: "DEBIT", accountId: apAccount.id, date: new Date(), createdById: session?.user?.id } });
            await tx.journalEntry.create({ data: { description: `Retur Pembelian (Potongan Persediaan): ${ret.returnNumber}`, amount: totalValue as any, type: "CREDIT", accountId: invAccount.id, date: new Date(), createdById: session?.user?.id } });
        }

        revalidatePath("/finance");
        revalidatePath("/");
        return { success: true };
    });
}

export async function getNextPoTrackingNumberAction(targetDate?: string) {
    try {
        const { getNextPoTrackingNumberService } = require("@/lib/services/purchase-service");
        return await getNextPoTrackingNumberService(targetDate);
    } catch (err: any) {
        console.error("[getNextPoTrackingNumberAction] ERROR:", err);
        return { error: err.message || "Failed to generate PO tracking number" };
    }
}
