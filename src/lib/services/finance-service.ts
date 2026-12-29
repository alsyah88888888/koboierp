
import { revalidatePath } from "next/cache";

/**
 * FINANCE SERVICES
 * Strictly server-side logic for finance operations.
 */

async function ensureOverpaymentAccount(tx: any, type: "PURCHASE" | "SALE") {
    if (type === "SALE") {
        let acc = await tx.financeAccount.findUnique({ where: { code: "205" } });
        if (!acc) {
            acc = await tx.financeAccount.create({
                data: {
                    code: "205",
                    name: "Kelebihan Bayar Pelanggan (Deposit AR)",
                    type: "LIABILITY"
                }
            });
        }
        return acc;
    } else {
        let acc = await tx.financeAccount.findUnique({ where: { code: "111" } });
        if (!acc) {
            acc = await tx.financeAccount.create({
                data: {
                    code: "111",
                    name: "Kelebihan Bayar Supplier (Deposit AP)",
                    type: "ASSET"
                }
            });
        }
        return acc;
    }
}

async function ensureInputVatAccount(tx: any) {
    let acc = await tx.financeAccount.findUnique({ where: { code: "112" } });
    if (!acc) {
        acc = await tx.financeAccount.create({
            data: {
                code: "112",
                name: "PPN Masukan / Input VAT",
                type: "ASSET"
            }
        });
    }
    return acc;
}

async function syncCustomerBalanceAfterPayment(tx: any, buyerName: string) {
    const cleanName = String(buyerName || "").trim();
    if (!cleanName) return;
    const deliveries = await tx.salesDelivery.findMany({
        where: { buyerName: { equals: cleanName, mode: "insensitive" }, isVoid: false },
        select: { grandTotal: true, paidAmount: true, paymentStatus: true }
    });
    const correctBalance = deliveries.reduce((sum: number, r: any) => {
        if (r.paymentStatus !== "PAID") {
            return sum + Math.max(0, Number(r.grandTotal || 0) - Number(r.paidAmount || 0));
        }
        return sum;
    }, 0);
    const customer = await tx.customer.findFirst({
        where: { name: { equals: cleanName, mode: "insensitive" } }
    });
    if (customer) {
        await tx.customer.update({ where: { id: customer.id }, data: { balance: Math.round(correctBalance) } });
    }
}

async function syncVendorBalanceAfterPayment(tx: any, vendorName: string) {
    const cleanName = String(vendorName || "").trim();
    if (!cleanName) return;
    const receipts = await tx.goodsReceipt.findMany({
        where: { receivedFrom: { equals: cleanName, mode: "insensitive" }, isVoid: false },
        select: { grandTotal: true, paidAmount: true, paymentStatus: true }
    });
    const correctBalance = receipts.reduce((sum: number, r: any) => {
        if (r.paymentStatus !== "PAID") {
            return sum + Math.max(0, Number(r.grandTotal || 0) - Number(r.paidAmount || 0));
        }
        return sum;
    }, 0);
    const vendor = await tx.vendor.findFirst({
        where: { name: { equals: cleanName, mode: "insensitive" } }
    });
    if (vendor) {
        await tx.vendor.update({ where: { id: vendor.id }, data: { balance: Math.round(correctBalance) } });
    }
}

export async function transferFundService(
    fromAccountId: string,
    toAccountId: string,
    amount: number,
    description: string,
    date: Date,
    userId?: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    if (fromAccountId === toAccountId) {
        throw new Error("Akun asal dan tujuan tidak boleh sama.");
    }

    if (amount <= 0) {
        throw new Error("Jumlah transfer harus lebih dari 0.");
    }

    return await prisma.$transaction(async (tx: any) => {
        // 1. Validate accounts
        const fromAcc = await tx.financeAccount.findUnique({ where: { id: fromAccountId } });
        const toAcc = await tx.financeAccount.findUnique({ where: { id: toAccountId } });

        if (!fromAcc || !toAcc) {
            throw new Error("Akun tidak ditemukan.");
        }

        // 2. Create Finance Transaction first so journals link cleanly via transactionId
        const trfTx = await tx.financeTransaction.create({
            data: {
                transactionType: "TRANSFER",
                bank: `${fromAcc.name} -> ${toAcc.name}`,
                date: date,
                referenceNumber: `TRF-${Date.now()}`,
                description: `Pindah Dana: ${description}`,
                amount: amount,
                category: "TRANSFER",
                createdById: userId
            }
        });

        // 3. Create Journal Entries
        // Debit to Destination (Uang Masuk)
        await tx.journalEntry.create({
            data: {
                description: `Transfer Dana: ${description}`,
                amount: amount,
                type: "DEBIT",
                accountId: toAcc.id,
                transactionId: trfTx.id,
                date: date,
                createdById: userId
            }
        });

        // Credit from Source (Uang Keluar)
        await tx.journalEntry.create({
            data: {
                description: `Transfer Dana: ${description}`,
                amount: amount,
                type: "CREDIT",
                accountId: fromAcc.id,
                transactionId: trfTx.id,
                date: date,
                createdById: userId
            }
        });

        return { success: true, message: "Transfer dana berhasil dicatat." };
    });
}

export async function voidPaymentStatusService(
    type: "PURCHASE" | "SALE", 
    id: string,
    userId?: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        let reference = "";
        let party = "";

        if (type === "PURCHASE") {
            const receipt = await tx.goodsReceipt.findUnique({ where: { id } });
            if (!receipt) throw new Error("Receipt not found");
            reference = receipt.receiptNumber;
            party = receipt.receivedFrom;

            await tx.goodsReceipt.update({
                where: { id },
                data: { paymentStatus: "PENDING", paidAmount: 0 }
            });
            await syncVendorBalanceAfterPayment(tx, party);
        } else {
            const delivery = await tx.salesDelivery.findUnique({ where: { id } });
            if (!delivery) throw new Error("Delivery not found");
            reference = delivery.deliveryNumber;
            party = delivery.buyerName;

            await tx.salesDelivery.update({
                where: { id },
                data: { paymentStatus: "PENDING", paidAmount: 0 }
            });
            await syncCustomerBalanceAfterPayment(tx, party);
        }

        // Delete related Journal Entries
        await tx.journalEntry.deleteMany({
            where: { description: { contains: reference } }
        });

        // Delete related Finance Transactions
        await tx.financeTransaction.deleteMany({
            where: { 
                OR: [
                    { referenceNumber: reference },
                    { invoiceNumber: reference },
                    { receiptNumber: reference }
                ]
            }
        });

        return { success: true, message: `Pelunasan untuk ${reference} telah dibatalkan.` };
    });
}

export async function updatePaymentStatusService(
    type: "PURCHASE" | "SALE", 
    id: string, 
    status: "PAID" | "CREDIT" | "PENDING" | "PARTIAL", 
    partialAmount?: number, 
    paymentDate?: Date,
    userId?: string,
    bankAccountId?: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    return await prisma.$transaction(async (tx: any) => {
        let reference = "";
        let amount = 0;
        let party = "";

        if (type === "PURCHASE") {
            const receipt = await tx.goodsReceipt.findUnique({
                where: { id },
                include: { items: true }
            });
            if (!receipt) throw new Error("Receipt not found");

            const previousStatus = receipt.paymentStatus;
            if (previousStatus === status && !partialAmount) return { success: true };

            reference = receipt.receiptNumber;
            party = receipt.receivedFrom;
            amount = Math.round(Number(receipt.grandTotal || 0));
            const currentPaid = Math.round(Number(receipt.paidAmount || 0));
            const remainingBill = Math.max(0, amount - currentPaid);
            const toPay = partialAmount ? Math.round(Number(partialAmount)) : (status === "PAID" ? remainingBill : 0);
            const appliedToBill = Math.min(toPay, remainingBill);
            const overpayment = Math.max(0, toPay - remainingBill);
            const overpayNote = overpayment > 0 ? ` (Kelebihan Bayar: Rp ${overpayment.toLocaleString('id-ID')})` : "";

            let newStatus = status;
            if (status === "PAID") {
                newStatus = "PAID";
            } else if (status === "PARTIAL" && currentPaid + toPay >= amount) {
                newStatus = "PAID";
            } else if (status === "PARTIAL" && currentPaid + toPay < amount) {
                newStatus = "PARTIAL";
            }

            await tx.goodsReceipt.update({
                where: { id },
                data: {
                    paymentStatus: newStatus as any,
                    paidAmount: { increment: toPay }
                }
            });

            const invAccount = await tx.financeAccount.findUnique({ where: { code: '104' } });
            if ((status === "PAID" || status === "PARTIAL") && !bankAccountId) {
                throw new Error("Rekening Kas/Bank wajib dipilih sebelum memproses pembayaran pembelian.");
            }
            const bankAccount = bankAccountId
                ? await tx.financeAccount.findUnique({ where: { id: bankAccountId } })
                : null;
            const apAccount = await tx.financeAccount.findUnique({ where: { code: '201' } });
            const taxAccount = await ensureInputVatAccount(tx);
            const discAccount = await tx.financeAccount.findUnique({ where: { code: '502' } });
            const overpayAccount = overpayment > 0 ? await ensureOverpaymentAccount(tx, "PURCHASE") : null;

            if (previousStatus === "PENDING" && (status === "CREDIT" || status === "PARTIAL")) {
                if (invAccount && apAccount) {
                    const totalDiscount = Math.round(Number(receipt.totalDiscount || 0));
                    const taxAmount = Math.round(Number(receipt.taxAmount || 0));
                    const finalGrandTotal = Math.round(Number(receipt.grandTotal || 0));
                    const effectiveDisc = discAccount && totalDiscount > 0 ? totalDiscount : 0;
                    const effectiveTax = taxAccount && taxAmount > 0 ? taxAmount : 0;
                    const balancedInv = Math.max(0, finalGrandTotal + effectiveDisc - effectiveTax);

                    const txPaymentDate = paymentDate || new Date();
                    await tx.journalEntry.create({ data: { description: `Persediaan (Hutang): ${reference} (${party})`, amount: balancedInv as any, type: "DEBIT", accountId: invAccount.id, date: txPaymentDate, createdById: userId } });
                    await tx.journalEntry.create({ data: { description: `Hutang Pembelian: ${reference} (${party})`, amount: finalGrandTotal as any, type: "CREDIT", accountId: apAccount.id, date: txPaymentDate, createdById: userId } });

                    if (effectiveTax > 0) {
                        await tx.journalEntry.create({ data: { description: `PPN Masukan: ${reference}`, amount: effectiveTax as any, type: "DEBIT", accountId: taxAccount.id, date: txPaymentDate, createdById: userId } });
                    }
                    if (effectiveDisc > 0 && discAccount) {
                        await tx.journalEntry.create({ data: { description: `Potongan Pembelian: ${reference}`, amount: effectiveDisc as any, type: "CREDIT", accountId: discAccount.id, date: txPaymentDate, createdById: userId } });
                    }
                }
                await syncVendorBalanceAfterPayment(tx, party);

                if (status === "PARTIAL" && toPay > 0 && apAccount && bankAccount) {
                    const dpDate = paymentDate || new Date();
                    const ft = await tx.financeTransaction.create({ data: { transactionType: "EXPENSE", bank: bankAccount.name, date: dpDate, referenceNumber: reference, description: `Pembayaran DP Pembelian ke ${party}${overpayNote}`, amount: toPay as any, category: "PEMBELIAN", receiptNumber: reference, createdById: userId } });
                    if (appliedToBill > 0) {
                        await tx.journalEntry.create({ data: { description: `Pembayaran DP Hutang: ${reference} (${party})`, amount: appliedToBill as any, type: "DEBIT", accountId: apAccount.id, date: dpDate, transactionId: ft.id, createdById: userId } });
                    }
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({ data: { description: `Kelebihan Bayar Supplier: ${reference} (${party})`, amount: overpayment as any, type: "DEBIT", accountId: overpayAccount.id, date: dpDate, transactionId: ft.id, createdById: userId } });
                    }
                    await tx.journalEntry.create({ data: { description: `Kas Bank (Keluar DP): ${reference} (${party})${overpayNote}`, amount: toPay as any, type: "CREDIT", accountId: bankAccount.id, date: dpDate, transactionId: ft.id, createdById: userId } });
                    await syncVendorBalanceAfterPayment(tx, party);
                }
            } else if (previousStatus === "PENDING" && status === "PAID") {
                if (invAccount && bankAccount) {
                    const totalDiscount = Math.round(Number(receipt.totalDiscount || 0));
                    const taxAmount = Math.round(Number(receipt.taxAmount || 0));
                    const finalGrandTotal = Math.round(Number(receipt.grandTotal || 0));
                    const actualPaid = toPay > 0 ? toPay : finalGrandTotal;
                    const effectiveDisc = discAccount && totalDiscount > 0 ? totalDiscount : 0;
                    const effectiveTax = taxAccount && taxAmount > 0 ? taxAmount : 0;
                    const balancedInv = Math.max(0, finalGrandTotal + effectiveDisc - effectiveTax);
                    const shortPay = Math.max(0, finalGrandTotal - actualPaid);

                    const payDate = paymentDate || new Date();
                    const ft = await tx.financeTransaction.create({ data: { transactionType: "EXPENSE", bank: bankAccount.name, date: payDate, referenceNumber: reference, description: `Pembayaran Lunas Pembelian ke ${party}${overpayNote}`, amount: actualPaid as any, category: "PEMBELIAN", receiptNumber: reference, createdById: userId } });
                    await tx.journalEntry.create({ data: { description: `Persediaan (Lunas Kas): ${reference} (${party})`, amount: balancedInv as any, type: "DEBIT", accountId: invAccount.id, date: payDate, transactionId: ft.id, createdById: userId } });
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({ data: { description: `Kelebihan Bayar Supplier: ${reference} (${party})`, amount: overpayment as any, type: "DEBIT", accountId: overpayAccount.id, date: payDate, transactionId: ft.id, createdById: userId } });
                    }
                    await tx.journalEntry.create({ data: { description: `Pembelian Tunai (Bank): ${reference} (${party})${overpayNote}`, amount: actualPaid as any, type: "CREDIT", accountId: bankAccount.id, date: payDate, transactionId: ft.id, createdById: userId } });
                    if (shortPay > 0 && (discAccount || apAccount)) {
                        await tx.journalEntry.create({ data: { description: `Selisih/Potongan Pembelian: ${reference}`, amount: shortPay as any, type: "CREDIT", accountId: (discAccount || apAccount)!.id, date: payDate, transactionId: ft.id, createdById: userId } });
                    }

                    if (effectiveTax > 0) {
                        await tx.journalEntry.create({ data: { description: `PPN Masukan: ${reference}`, amount: effectiveTax as any, type: "DEBIT", accountId: taxAccount.id, date: payDate, transactionId: ft.id, createdById: userId } });
                    }
                    if (effectiveDisc > 0 && discAccount) {
                        await tx.journalEntry.create({ data: { description: `Potongan Pembelian: ${reference}`, amount: effectiveDisc as any, type: "CREDIT", accountId: discAccount.id, date: payDate, transactionId: ft.id, createdById: userId } });
                    }
                }
                await syncVendorBalanceAfterPayment(tx, party);
            } else if ((previousStatus === "CREDIT" || previousStatus === "PARTIAL" || previousStatus === "PAID") && (status === "PAID" || status === "PARTIAL")) {
                if (apAccount && bankAccount && toPay > 0) {
                    const activePayDate = paymentDate || new Date();
                    const ft = await tx.financeTransaction.create({ data: { transactionType: "EXPENSE", bank: bankAccount.name, date: activePayDate, referenceNumber: reference, description: `Pelunasan Hutang ke ${party}${overpayNote}`, amount: toPay as any, category: "PEMBELIAN", receiptNumber: reference, createdById: userId } });
                    if (appliedToBill > 0) {
                        await tx.journalEntry.create({ data: { description: `Pembayaran ${status === "PARTIAL" ? "DP/Sebagian" : "Pelunasan"} Hutang: ${reference} (${party})`, amount: appliedToBill as any, type: "DEBIT", accountId: apAccount.id, date: activePayDate, transactionId: ft.id, createdById: userId } });
                    }
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({ data: { description: `Kelebihan Bayar Supplier: ${reference} (${party})`, amount: overpayment as any, type: "DEBIT", accountId: overpayAccount.id, date: activePayDate, transactionId: ft.id, createdById: userId } });
                    }
                    await tx.journalEntry.create({ data: { description: `Kas Bank (Keluar): ${reference} (${party})${overpayNote}`, amount: toPay as any, type: "CREDIT", accountId: bankAccount.id, date: activePayDate, transactionId: ft.id, createdById: userId } });
                }
                await syncVendorBalanceAfterPayment(tx, party);
            }

        } else {
            const delivery = await tx.salesDelivery.findUnique({
                where: { id },
                include: { items: true }
            });
            if (!delivery) throw new Error("Delivery not found");

            const previousStatus = delivery.paymentStatus;
            if (previousStatus === status && !partialAmount) return { success: true };

            reference = delivery.deliveryNumber;
            party = delivery.buyerName;

            const deliveryRaw: any[] = await tx.$queryRawUnsafe(`SELECT "grandTotal", "taxAmount", "totalDiscount", "paidAmount" FROM "SalesDelivery" WHERE id = $1`, id);
            amount = Math.round(Number(deliveryRaw[0]?.grandTotal || 0));
            const currentPaid = Math.round(Number(deliveryRaw[0]?.paidAmount || 0));
            const remainingBill = Math.max(0, amount - currentPaid);
            const toReceive = partialAmount ? Math.round(Number(partialAmount)) : (status === "PAID" ? remainingBill : 0);
            const appliedToBill = Math.min(toReceive, remainingBill);
            const overpayment = Math.max(0, toReceive - remainingBill);
            const overpayNote = overpayment > 0 ? ` (Kelebihan Bayar: Rp ${overpayment.toLocaleString('id-ID')})` : "";

            const taxAmountValue = Math.round(Number(deliveryRaw[0]?.taxAmount || 0));
            const totalDiscountNominal = Math.round(Number(deliveryRaw[0]?.totalDiscount || 0));

            let newStatus = status;
            if (status === "PAID") {
                newStatus = "PAID";
            } else if (status === "PARTIAL" && currentPaid + toReceive >= amount) {
                newStatus = "PAID";
            } else if (status === "PARTIAL" && currentPaid + toReceive < amount) {
                newStatus = "PARTIAL";
            }

            await tx.salesDelivery.update({
                where: { id },
                data: {
                    paymentStatus: newStatus as any,
                    paidAmount: { increment: toReceive }
                }
            });

            const arAccount = await tx.financeAccount.findUnique({ where: { code: '105' } });
            if ((status === "PAID" || status === "PARTIAL") && !bankAccountId) {
                throw new Error("Rekening Kas/Bank wajib dipilih sebelum memproses penerimaan pembayaran penjualan.");
            }
            const bankAccount = bankAccountId
                ? await tx.financeAccount.findUnique({ where: { id: bankAccountId } })
                : null;
            const salesAccount = await tx.financeAccount.findUnique({ where: { code: '401' } });
            const taxAccountRef = await tx.financeAccount.findUnique({ where: { code: '202' } });
            const discountAccount = await tx.financeAccount.findUnique({ where: { code: '402' } });
            const overpayAccount = overpayment > 0 ? await ensureOverpaymentAccount(tx, "SALE") : null;

            const grossAmount = Math.round(delivery.items.reduce((sum: number, i: any) => sum + (i.quantity * Number(i.salesPrice)), 0));
            let totalItemDiscounts = 0;
            delivery.items.forEach((i: any) => {
                totalItemDiscounts += Math.round(Number(i.discount) || 0);
            });
            const totalAllDiscounts = Math.round(totalItemDiscounts + totalDiscountNominal);

            if (previousStatus === "PENDING" && (status === "CREDIT" || status === "PARTIAL")) {
                if (arAccount && salesAccount) {
                    const txRecogDate = paymentDate || new Date();
                    const effectiveDisc = discountAccount && totalAllDiscounts > 0 ? totalAllDiscounts : 0;
                    const effectiveTax = taxAccountRef && taxAmountValue > 0 ? taxAmountValue : 0;
                    const balancedSales = Math.max(0, amount + effectiveDisc - effectiveTax);

                    await tx.journalEntry.create({ data: { description: `Piutang Penjualan: ${reference} (${party})`, amount: amount as any, type: "DEBIT", accountId: arAccount.id, date: txRecogDate, createdById: userId } });
                    await tx.journalEntry.create({ data: { description: `Pendapatan Penjualan: ${reference}`, amount: balancedSales as any, type: "CREDIT", accountId: salesAccount.id, date: txRecogDate, createdById: userId } });

                    if (effectiveDisc > 0 && discountAccount) {
                        await tx.journalEntry.create({ data: { description: `Potongan Penjualan: ${reference}`, amount: effectiveDisc as any, type: "DEBIT", accountId: discountAccount.id, date: txRecogDate, createdById: userId } });
                    }
                    if (effectiveTax > 0 && taxAccountRef) {
                        await tx.journalEntry.create({ data: { description: `PPN Keluaran: ${reference}`, amount: effectiveTax as any, type: "CREDIT", accountId: taxAccountRef.id, date: txRecogDate, createdById: userId } });
                    }
                }
                await syncCustomerBalanceAfterPayment(tx, party);

                if (status === "PARTIAL" && toReceive > 0 && arAccount && bankAccount) {
                    const dpRecDate = paymentDate || new Date();
                    const ft = await tx.financeTransaction.create({ data: { transactionType: "INCOME", bank: bankAccount.name, date: dpRecDate, referenceNumber: reference, description: `Terima DP Penjualan dari ${party}${overpayNote}`, amount: toReceive as any, category: "PENJUALAN", receiptNumber: reference, createdById: userId } });
                    await tx.journalEntry.create({ data: { description: `Kas Bank (Terima DP): ${reference} (${party})${overpayNote}`, amount: toReceive as any, type: "DEBIT", accountId: bankAccount.id, date: dpRecDate, transactionId: ft.id, createdById: userId } });
                    if (appliedToBill > 0) {
                        await tx.journalEntry.create({ data: { description: `Penyelesaian Piutang (DP): ${reference} (${party})`, amount: appliedToBill as any, type: "CREDIT", accountId: arAccount.id, date: dpRecDate, transactionId: ft.id, createdById: userId } });
                    }
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({ data: { description: `Kelebihan Bayar Pelanggan: ${reference} (${party})`, amount: overpayment as any, type: "CREDIT", accountId: overpayAccount.id, date: dpRecDate, transactionId: ft.id, createdById: userId } });
                    }
                    await syncCustomerBalanceAfterPayment(tx, party);
                }
            } else if (previousStatus === "PENDING" && status === "PAID") {
                if (bankAccount && salesAccount) {
                    const fullRecDate = paymentDate || new Date();
                    const actualReceived = toReceive > 0 ? toReceive : amount;
                    const effectiveDisc = discountAccount && totalAllDiscounts > 0 ? totalAllDiscounts : 0;
                    const effectiveTax = taxAccountRef && taxAmountValue > 0 ? taxAmountValue : 0;
                    const balancedSales = Math.max(0, amount + effectiveDisc - effectiveTax);
                    const shortReceive = Math.max(0, amount - actualReceived);

                    const ft = await tx.financeTransaction.create({ data: { transactionType: "INCOME", bank: bankAccount.name, date: fullRecDate, referenceNumber: reference, description: `Penerimaan Lunas Penjualan dari ${party}${overpayNote}`, amount: actualReceived as any, category: "PENJUALAN", receiptNumber: reference, createdById: userId } });
                    await tx.journalEntry.create({ data: { description: `Kas Bank (Penjualan Tunai): ${reference} (${party})${overpayNote}`, amount: actualReceived as any, type: "DEBIT", accountId: bankAccount.id, date: fullRecDate, transactionId: ft.id, createdById: userId } });
                    if (shortReceive > 0 && (discountAccount || arAccount)) {
                        await tx.journalEntry.create({ data: { description: `Selisih/Potongan Penjualan: ${reference}`, amount: shortReceive as any, type: "DEBIT", accountId: (discountAccount || arAccount)!.id, date: fullRecDate, transactionId: ft.id, createdById: userId } });
                    }
                    await tx.journalEntry.create({ data: { description: `Pendapatan Penjualan: ${reference}`, amount: balancedSales as any, type: "CREDIT", accountId: salesAccount.id, date: fullRecDate, transactionId: ft.id, createdById: userId } });
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({ data: { description: `Kelebihan Bayar Pelanggan: ${reference} (${party})`, amount: overpayment as any, type: "CREDIT", accountId: overpayAccount.id, date: fullRecDate, transactionId: ft.id, createdById: userId } });
                    }

                    if (effectiveDisc > 0 && discountAccount) {
                        await tx.journalEntry.create({ data: { description: `Potongan Penjualan: ${reference}`, amount: effectiveDisc as any, type: "DEBIT", accountId: discountAccount.id, date: fullRecDate, transactionId: ft.id, createdById: userId } });
                    }
                    if (effectiveTax > 0 && taxAccountRef) {
                        await tx.journalEntry.create({ data: { description: `PPN Keluaran: ${reference}`, amount: effectiveTax as any, type: "CREDIT", accountId: taxAccountRef.id, date: fullRecDate, transactionId: ft.id, createdById: userId } });
                    }
                }
                await syncCustomerBalanceAfterPayment(tx, party);
            } else if ((previousStatus === "CREDIT" || previousStatus === "PARTIAL" || previousStatus === "PAID") && (status === "PAID" || status === "PARTIAL")) {
                if (bankAccount && arAccount && toReceive > 0) {
                    const instRecDate = paymentDate || new Date();
                    await tx.journalEntry.create({ data: { description: `Penerimaan ${status === "PARTIAL" ? "DP/Sebagian" : "Pelunasan"} Piutang: ${reference} (${party})${overpayNote}`, amount: toReceive as any, type: "DEBIT", accountId: bankAccount.id, date: instRecDate, createdById: userId } });
                    if (appliedToBill > 0) {
                        await tx.journalEntry.create({ data: { description: `Penyelesaian Piutang: ${reference} (${party})`, amount: appliedToBill as any, type: "CREDIT", accountId: arAccount.id, date: instRecDate, createdById: userId } });
                    }
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({ data: { description: `Kelebihan Bayar Pelanggan: ${reference} (${party})`, amount: overpayment as any, type: "CREDIT", accountId: overpayAccount.id, date: instRecDate, createdById: userId } });
                    }
                    await tx.financeTransaction.create({ data: { transactionType: "INCOME", bank: bankAccount.name, date: instRecDate, referenceNumber: reference, description: `Penerimaan Piutang dari ${party}${overpayNote}`, amount: toReceive as any, category: "PENJUALAN", receiptNumber: reference, createdById: userId } });
                }
                await syncCustomerBalanceAfterPayment(tx, party);
            }
        }

        return { success: true };
    }, { timeout: 30000 });

    try {
        revalidatePath("/finance");
        revalidatePath("/");
        revalidatePath("/purchase");
        revalidatePath("/sales");
    } catch (e) {
        console.error("revalidatePath error:", e);
    }

    return { success: true };
}

export async function createFinanceTransactionService(data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const result = await prisma.$transaction(async (tx: any) => {
        const now = new Date();
        const txDate = new Date(data.date);
        if (txDate.toDateString() === now.toDateString()) {
            txDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
        }

        let salesPerson = data.salesPerson || null;
        let invoiceNumber = data.invoiceNumber || null;

        if (data.referenceNumber && !invoiceNumber && !data.receiptNumber) {
            const cleanedRef = data.referenceNumber.trim();
            // Search in SalesDelivery
            const delivery = await tx.salesDelivery.findFirst({
                where: {
                    OR: [
                        { deliveryNumber: { equals: cleanedRef, mode: 'insensitive' } },
                        { invoiceNumber: { equals: cleanedRef, mode: 'insensitive' } }
                    ],
                    isVoid: false
                },
                select: { salesPerson: true, invoiceNumber: true, deliveryNumber: true }
            });
            if (delivery) {
                salesPerson = delivery.salesPerson || null;
                invoiceNumber = delivery.invoiceNumber || delivery.deliveryNumber;
            } else {
                // Search in SalesOrder
                const order = await tx.salesOrder.findFirst({
                    where: {
                        OR: [
                            { orderNumber: { equals: cleanedRef, mode: 'insensitive' } },
                            { invoiceNumber: { equals: cleanedRef, mode: 'insensitive' } }
                        ]
                    },
                    select: { salesPerson: true, invoiceNumber: true, orderNumber: true }
                });
                if (order) {
                    salesPerson = salesPerson || order.salesPerson || null;
                    invoiceNumber = order.invoiceNumber || order.orderNumber;
                }
            }
        }

        const transaction = await tx.financeTransaction.create({
            data: {
                transactionType: data.transactionType,
                bank: data.bank,
                date: txDate,
                referenceNumber: data.referenceNumber,
                description: data.description,
                amount: data.amount as any,
                createdById: userId,
                salesPerson: salesPerson,
                invoiceNumber: invoiceNumber,
                receiptNumber: data.receiptNumber || null
            }
        });

        // Allocating Landed Cost if linked to a Purchase Goods Receipt
        if (data.receiptNumber && data.transactionType === "PAYMENT") {
            const rNums = String(data.receiptNumber).split(',').map((s: string) => s.trim()).filter(Boolean);
            const goodsReceipts = await tx.goodsReceipt.findMany({
                where: { receiptNumber: { in: rNums } },
                include: { items: true }
            });
            const totalQty = goodsReceipts.reduce((sum: number, gr: any) => sum + gr.items.reduce((s: number, item: any) => s + item.quantity, 0), 0);
            if (totalQty > 0) {
                const extraCostPerUnit = Number(data.amount) / totalQty;
                const lots = await tx.productLot.findMany({
                    where: { grNumber: { in: rNums } }
                });
                for (const lot of lots) {
                    const currentLandedCost = Number(lot.landedCost || lot.purchasePrice);
                    await tx.productLot.update({
                        where: { id: lot.id },
                        data: {
                            landedCost: currentLandedCost + extraCostPerUnit
                        }
                    });
                }
            }
        }

        const isPayment = data.transactionType === "PAYMENT";
        const isMutation = data.transactionType === "MUTATION";

        let typeTargetAccount = isPayment ? "DEBIT" : "CREDIT";
        let typeBankAccount = isPayment ? "CREDIT" : "DEBIT";

        if (isMutation) {
            typeTargetAccount = "DEBIT"; 
            typeBankAccount = "CREDIT";  
        }

        await tx.journalEntry.create({
            data: {
                description: data.description,
                amount: data.amount as any,
                type: typeTargetAccount as any,
                accountId: data.accountId,
                transactionId: transaction.id,
                date: data.date,
                createdById: userId
            }
        });

        if (data.bankAccountId) {
            await tx.journalEntry.create({
                data: {
                    description: `${data.transactionType}: ${data.bank} - ${data.referenceNumber || ''}`,
                    amount: data.amount as any,
                    type: typeBankAccount as any,
                    accountId: data.bankAccountId,
                    transactionId: transaction.id,
                    date: txDate,
                    createdById: userId
                }
            });
        }

        return { success: true, transactionId: transaction.id };
    }, { timeout: 30000 });

    try {
        revalidatePath("/finance");
        revalidatePath("/");
    } catch (e) {
        console.error("revalidatePath error:", e);
    }

    return result;
}

export async function updateFinanceTransactionService(id: string, data: any, userId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const result = await prisma.$transaction(async (tx: any) => {
        // 1. Get old transaction
        const oldTx = await tx.financeTransaction.findUnique({
            where: { id },
            select: { receiptNumber: true, amount: true, transactionType: true }
        });

        // 2. Revert old Landed Cost if linked to purchase
        if (oldTx && oldTx.receiptNumber && oldTx.transactionType === "PAYMENT") {
            const oldRNums = String(oldTx.receiptNumber).split(',').map((s: string) => s.trim()).filter(Boolean);
            const goodsReceipts = await tx.goodsReceipt.findMany({
                where: { receiptNumber: { in: oldRNums } },
                include: { items: true }
            });
            const totalQty = goodsReceipts.reduce((sum: number, gr: any) => sum + gr.items.reduce((s: number, item: any) => s + item.quantity, 0), 0);
            if (totalQty > 0) {
                const extraCostPerUnit = Number(oldTx.amount) / totalQty;
                const lots = await tx.productLot.findMany({
                    where: { grNumber: { in: oldRNums } }
                });
                for (const lot of lots) {
                    const currentLandedCost = Number(lot.landedCost || lot.purchasePrice);
                    await tx.productLot.update({
                        where: { id: lot.id },
                        data: {
                            landedCost: Math.max(Number(lot.purchasePrice), currentLandedCost - extraCostPerUnit)
                        }
                    });
                }
            }
        }

        // Determine date
        const now = new Date();
        const txDate = new Date(data.date);
        if (txDate.toDateString() === now.toDateString()) {
            txDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
        }

        let salesPerson = data.salesPerson || null;
        let invoiceNumber = data.invoiceNumber || null;

        if (data.referenceNumber && !invoiceNumber && !data.receiptNumber) {
            const cleanedRef = data.referenceNumber.trim();
            const delivery = await tx.salesDelivery.findFirst({
                where: {
                    OR: [
                        { deliveryNumber: { equals: cleanedRef, mode: 'insensitive' } },
                        { invoiceNumber: { equals: cleanedRef, mode: 'insensitive' } }
                    ],
                    isVoid: false
                },
                select: { salesPerson: true, invoiceNumber: true, deliveryNumber: true }
            });
            if (delivery) {
                salesPerson = delivery.salesPerson || null;
                invoiceNumber = delivery.invoiceNumber || delivery.deliveryNumber;
            } else {
                const order = await tx.salesOrder.findFirst({
                    where: {
                        OR: [
                            { orderNumber: { equals: cleanedRef, mode: 'insensitive' } },
                            { invoiceNumber: { equals: cleanedRef, mode: 'insensitive' } }
                        ]
                    },
                    select: { salesPerson: true, invoiceNumber: true, orderNumber: true }
                });
                if (order) {
                    salesPerson = salesPerson || order.salesPerson || null;
                    invoiceNumber = order.invoiceNumber || order.orderNumber;
                }
            }
        }

        // 3. Update the FinanceTransaction
        const transaction = await tx.financeTransaction.update({
            where: { id },
            data: {
                transactionType: data.transactionType,
                bank: data.bank,
                date: txDate,
                referenceNumber: data.referenceNumber,
                description: data.description,
                amount: data.amount as any,
                salesPerson: salesPerson,
                invoiceNumber: invoiceNumber,
                receiptNumber: data.receiptNumber || null
            }
        });

        // 4. Apply new Landed Cost if linked to a Purchase Goods Receipt
        if (data.receiptNumber && data.transactionType === "PAYMENT") {
            const newRNums = String(data.receiptNumber).split(',').map((s: string) => s.trim()).filter(Boolean);
            const goodsReceipts = await tx.goodsReceipt.findMany({
                where: { receiptNumber: { in: newRNums } },
                include: { items: true }
            });
            const totalQty = goodsReceipts.reduce((sum: number, gr: any) => sum + gr.items.reduce((s: number, item: any) => s + item.quantity, 0), 0);
            if (totalQty > 0) {
                const extraCostPerUnit = Number(data.amount) / totalQty;
                const lots = await tx.productLot.findMany({
                    where: { grNumber: { in: newRNums } }
                });
                for (const lot of lots) {
                    const currentLandedCost = Number(lot.landedCost || lot.purchasePrice);
                    await tx.productLot.update({
                        where: { id: lot.id },
                        data: {
                            landedCost: currentLandedCost + extraCostPerUnit
                        }
                    });
                }
            }
        }

        // 5. Delete old journal entries
        await tx.journalEntry.deleteMany({
            where: { transactionId: id }
        });

        // 6. Create new journal entries
        const isPayment = data.transactionType === "PAYMENT";
        const isMutation = data.transactionType === "MUTATION";

        let typeTargetAccount = isPayment ? "DEBIT" : "CREDIT";
        let typeBankAccount = isPayment ? "CREDIT" : "DEBIT";

        if (isMutation) {
            typeTargetAccount = "DEBIT"; 
            typeBankAccount = "CREDIT";  
        }

        await tx.journalEntry.create({
            data: {
                description: data.description,
                amount: data.amount as any,
                type: typeTargetAccount as any,
                accountId: data.accountId,
                transactionId: transaction.id,
                date: txDate,
                createdById: userId
            }
        });

        if (data.bankAccountId) {
            await tx.journalEntry.create({
                data: {
                    description: `${data.transactionType}: ${data.bank} - ${data.referenceNumber || ''}`,
                    amount: data.amount as any,
                    type: typeBankAccount as any,
                    accountId: data.bankAccountId,
                    transactionId: transaction.id,
                    date: txDate,
                    createdById: userId
                }
            });
        }

        return { success: true };
    }, { timeout: 30000 });

    try {
        revalidatePath("/finance");
        revalidatePath("/");
    } catch (e) {
        console.error("revalidatePath error:", e);
    }

    return result;
}

export async function editSettledPaymentService(
    type: "PURCHASE" | "SALE",
    id: string,
    newPaidAmount: number,
    paymentDate?: Date,
    userId?: string,
    bankAccountId?: string,
    overrideStatus?: "PAID" | "PARTIAL",
    groupedIds?: string[],
    preserveBankBalance: boolean = false
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const result = await prisma.$transaction(async (tx: any) => {
        if (type === "SALE") {
            // 1. Resolve one or more SalesDelivery records (supports single ID, GROUP_<invoice>, or explicit groupedIds)
            let deliveries: any[] = [];
            if (Array.isArray(groupedIds) && groupedIds.length > 0) {
                deliveries = await tx.salesDelivery.findMany({
                    where: { id: { in: groupedIds }, isVoid: false },
                    include: { items: true },
                    orderBy: [{ date: "asc" }, { createdAt: "asc" }]
                });
            } else if (id.startsWith("GROUP_")) {
                const inv = id.replace("GROUP_", "");
                deliveries = await tx.salesDelivery.findMany({
                    where: { OR: [{ invoiceNumber: inv }, { deliveryNumber: inv }], isVoid: false },
                    include: { items: true },
                    orderBy: [{ date: "asc" }, { createdAt: "asc" }]
                });
            } else {
                const single = await tx.salesDelivery.findUnique({
                    where: { id },
                    include: { items: true }
                });
                if (single) deliveries = [single];
            }

            if (deliveries.length === 0) throw new Error("Delivery not found");

            // 2. Find and delete previous payment journal entries for EVERY delivery in the edited group
            const arAccount = await tx.financeAccount.findUnique({ where: { code: '105' } });
            const salesAccount = await tx.financeAccount.findUnique({ where: { code: '401' } });
            const affectedParties = new Set<string>();
            const liquidityCodes = new Set(["101", "106", "107", "108", "109"]);
            let deletedBankDebitNet = 0;
            let fallbackBankAccountId = "";

            for (const delivery of deliveries) {
                const reference = delivery.deliveryNumber;
                const party = delivery.buyerName;
                if (party) affectedParties.add(party);
                const totalAmount = Math.round(Number(delivery.grandTotal || 0));

                const entriesToDelete = await tx.journalEntry.findMany({
                    where: {
                        OR: [
                            { description: { startsWith: `Penerimaan Pelunasan Piutang: ${reference}` } },
                            { description: { startsWith: `Penyelesaian Piutang: ${reference}` } },
                            { description: { startsWith: `Penerimaan DP/Sebagian Piutang: ${reference}` } },
                            { description: { startsWith: `Penyelesaian Piutang (DP): ${reference}` } },
                            { description: { startsWith: `Kas Bank (Terima DP): ${reference}` } },
                            { description: { startsWith: `Kas Bank (Penjualan Tunai): ${reference}` } },
                            { description: { startsWith: `Kelebihan Bayar Pelanggan: ${reference}` } }
                        ]
                    },
                    include: { account: { select: { code: true } } }
                });

                let wasDirectCashSale = false;
                let deletedDr = 0;
                let deletedCr = 0;
                for (const entry of entriesToDelete) {
                    if (entry.description.startsWith(`Kas Bank (Penjualan Tunai): ${reference}`)) {
                        wasDirectCashSale = true;
                    }
                    if (entry.type === "DEBIT") deletedDr += Number(entry.amount || 0);
                    if (entry.type === "CREDIT") deletedCr += Number(entry.amount || 0);
                    if (liquidityCodes.has(entry.account?.code)) {
                        if (!fallbackBankAccountId) fallbackBankAccountId = entry.accountId;
                        deletedBankDebitNet += entry.type === "DEBIT" ? Number(entry.amount || 0) : -Number(entry.amount || 0);
                    }
                }

                if (entriesToDelete.length > 0) {
                    await tx.journalEntry.deleteMany({
                        where: { id: { in: entriesToDelete.map((e: any) => e.id) } }
                    });
                }

                // Convert direct cash sale into AR first, keeping exact double-entry balance even if 401+202 differed from grandTotal
                if (wasDirectCashSale && arAccount) {
                    const netRemovedDebit = Math.round(deletedDr - deletedCr);
                    await tx.journalEntry.create({
                        data: {
                            description: `Piutang Penjualan: ${reference} (${party})`,
                            amount: totalAmount as any,
                            type: "DEBIT",
                            accountId: arAccount.id,
                            date: delivery.date || new Date(),
                            createdById: userId
                        }
                    });
                    const revDiff = netRemovedDebit - totalAmount;
                    if (Math.abs(revDiff) >= 1 && salesAccount) {
                        await tx.journalEntry.create({
                            data: {
                                description: `Penyesuaian Selisih Pendapatan Penjualan: ${reference}`,
                                amount: Math.abs(revDiff) as any,
                                type: revDiff > 0 ? "DEBIT" : "CREDIT",
                                accountId: salesAccount.id,
                                date: delivery.date || new Date(),
                                createdById: userId
                            }
                        });
                    }
                }
            }

            // 3. Apply the new payment details across all deliveries in the group
            const toReceiveTotal = Math.round(Number(newPaidAmount || 0));

            if (toReceiveTotal <= 0) {
                for (const delivery of deliveries) {
                    await tx.salesDelivery.update({
                        where: { id: delivery.id },
                        data: {
                            paymentStatus: "CREDIT",
                            paidAmount: 0
                        }
                    });
                }
            } else {
                const resolvedBankId = bankAccountId || (preserveBankBalance ? fallbackBankAccountId : "");
                if (!resolvedBankId) {
                    throw new Error("Rekening Kas/Bank wajib dipilih untuk mengubah pembayaran penjualan.");
                }
                const bankAccount = await tx.financeAccount.findUnique({ where: { id: resolvedBankId } });
                if (!bankAccount) {
                    throw new Error("Rekening Kas/Bank tidak ditemukan.");
                }

                const totalGroupBill = deliveries.reduce((sum: number, d: any) => sum + Math.round(Number(d.grandTotal || 0)), 0);
                const overpayAccount = toReceiveTotal > totalGroupBill ? await ensureOverpaymentAccount(tx, "SALE") : null;
                const instRecDate = paymentDate || new Date();
                let remainingToDistribute = toReceiveTotal;

                for (let idx = 0; idx < deliveries.length; idx++) {
                    const delivery = deliveries[idx];
                    const reference = delivery.deliveryNumber;
                    const party = delivery.buyerName;
                    const dTotal = Math.round(Number(delivery.grandTotal || 0));
                    const isLast = idx === deliveries.length - 1;
                    // Distribute up to dTotal per non-last row so partial/full group settlement never leaves residual overpayment on an earlier sibling
                    const payForThis = isLast ? remainingToDistribute : Math.min(dTotal, remainingToDistribute);
                    remainingToDistribute -= payForThis;

                    const appliedToBill = Math.min(payForThis, dTotal);
                    const overpayment = Math.max(0, payForThis - dTotal);
                    const overpayNote = overpayment > 0 ? ` (Kelebihan Bayar: Rp ${overpayment.toLocaleString('id-ID')})` : "";

                    const dStatus = payForThis <= 0
                        ? (overrideStatus === "PAID" ? "PAID" : "CREDIT")
                        : (overrideStatus === "PAID" || payForThis >= dTotal ? "PAID" : "PARTIAL");

                    if (arAccount && payForThis > 0) {
                        await tx.journalEntry.create({
                            data: {
                                description: `Penerimaan ${dStatus === "PARTIAL" ? "DP/Sebagian" : "Pelunasan"} Piutang: ${reference} (${party})${overpayNote}`,
                                amount: payForThis as any,
                                type: "DEBIT",
                                accountId: bankAccount.id,
                                date: instRecDate,
                                createdById: userId
                            }
                        });
                        if (appliedToBill > 0) {
                            await tx.journalEntry.create({
                                data: {
                                    description: `Penyelesaian Piutang: ${reference} (${party})`,
                                    amount: appliedToBill as any,
                                    type: "CREDIT",
                                    accountId: arAccount.id,
                                    date: instRecDate,
                                    createdById: userId
                                }
                            });
                        }
                        if (overpayment > 0 && overpayAccount) {
                            await tx.journalEntry.create({
                                data: {
                                    description: `Kelebihan Bayar Pelanggan: ${reference} (${party})`,
                                    amount: overpayment as any,
                                    type: "CREDIT",
                                    accountId: overpayAccount.id,
                                    date: instRecDate,
                                    createdById: userId
                                }
                            });
                        }
                    }

                    await tx.salesDelivery.update({
                        where: { id: delivery.id },
                        data: {
                            paymentStatus: dStatus as any,
                            paidAmount: payForThis
                        }
                    });
                }

                const roundedBankNetBefore = Math.round(deletedBankDebitNet);
                if (preserveBankBalance && roundedBankNetBefore > toReceiveTotal) {
                    const clearingDiff = roundedBankNetBefore - toReceiveTotal;
                    const clearingAcc = await tx.financeAccount.findUnique({ where: { code: "115" } });
                    if (!clearingAcc) {
                        throw new Error("Akun Kliring Pencocokan Pembayaran (115) tidak ditemukan.");
                    }
                    const groupRef = deliveries[0]?.invoiceNumber || deliveries[0]?.deliveryNumber || id;
                    const groupParty = deliveries[0]?.buyerName || "-";
                    await tx.journalEntry.create({
                        data: {
                            description: `Penyesuaian Lunas Non-Overpayment (Saldo Bank Tetap): ${groupRef} (${groupParty})`,
                            amount: clearingDiff as any,
                            type: "DEBIT",
                            accountId: bankAccount.id,
                            date: instRecDate,
                            createdById: userId
                        }
                    });
                    await tx.journalEntry.create({
                        data: {
                            description: `Kliring Penyesuaian Lunas / Hapus Lebih Bayar: ${groupRef} (${groupParty})`,
                            amount: clearingDiff as any,
                            type: "CREDIT",
                            accountId: clearingAcc.id,
                            date: instRecDate,
                            createdById: userId
                        }
                    });
                }
            }

            for (const p of affectedParties) {
                await syncCustomerBalanceAfterPayment(tx, p);
            }

        } else if (type === "PURCHASE") {
            // 1. Fetch GoodsReceipt
            const receipt = await tx.goodsReceipt.findUnique({
                where: { id },
                include: { items: true }
            });
            if (!receipt) throw new Error("Receipt not found");

            const reference = receipt.receiptNumber;
            const party = receipt.receivedFrom;
            const totalAmount = Math.round(Number(receipt.grandTotal || 0));
            const previouslyPaid = Math.round(Number(receipt.paidAmount || 0));

            // 2. Find and delete previous payment journal entries
            const liquidityCodes = new Set(["101", "106", "107", "108", "109"]);
            let deletedBankCreditNet = 0;
            let fallbackBankAccountId = "";

            const entriesToDelete = await tx.journalEntry.findMany({
                where: {
                    OR: [
                        { description: { startsWith: `Pembayaran DP Hutang: ${reference}` } },
                        { description: { startsWith: `Kas Bank (Keluar DP): ${reference}` } },
                        { description: { startsWith: `Pembayaran Sebagian Hutang: ${reference}` } },
                        { description: { startsWith: `Pembayaran Pelunasan Hutang: ${reference}` } },
                        { description: { startsWith: `Kas Bank (Keluar): ${reference}` } },
                        { description: { startsWith: `Pembelian Tunai (Bank): ${reference}` } },
                        { description: { startsWith: `Kelebihan Bayar Supplier: ${reference}` } }
                    ]
                },
                include: { account: { select: { code: true } } }
            });

            let wasDirectCashPurchase = false;
            for (const entry of entriesToDelete) {
                if (entry.description.startsWith(`Pembelian Tunai (Bank): ${reference}`)) {
                    wasDirectCashPurchase = true;
                }
                if (liquidityCodes.has(entry.account?.code)) {
                    if (!fallbackBankAccountId) fallbackBankAccountId = entry.accountId;
                    deletedBankCreditNet += entry.type === "CREDIT" ? Number(entry.amount || 0) : -Number(entry.amount || 0);
                }
            }

            // Delete old entries
            if (entriesToDelete.length > 0) {
                await tx.journalEntry.deleteMany({
                    where: { id: { in: entriesToDelete.map((e: any) => e.id) } }
                });
            }

            // If it was a direct cash purchase, we now turn it into a credit purchase by recognizing the AP:
            if (wasDirectCashPurchase) {
                const apAccount = await tx.financeAccount.findUnique({ where: { code: '201' } });
                if (apAccount) {
                    await tx.journalEntry.create({
                        data: {
                            description: `Hutang Pembelian: ${reference} (${party})`,
                            amount: totalAmount as any,
                            type: "CREDIT",
                            accountId: apAccount.id,
                            date: receipt.date || new Date(),
                            createdById: userId
                        }
                    });
                }
            }

            // Reset paidAmount to 0 first to correctly sync vendor balance
            await tx.goodsReceipt.update({
                where: { id },
                data: {
                    paymentStatus: "CREDIT",
                    paidAmount: 0
                }
            });
            await syncVendorBalanceAfterPayment(tx, party);

            // 3. Apply the new payment details (if newPaidAmount > 0)
            let newStatus = "CREDIT";
            let finalPaidAmount = 0;

            if (newPaidAmount > 0) {
                const toPay = Math.round(Number(newPaidAmount));
                const appliedToBill = Math.min(toPay, totalAmount);
                const overpayment = Math.max(0, toPay - totalAmount);
                const overpayNote = overpayment > 0 ? ` (Kelebihan Bayar: Rp ${overpayment.toLocaleString('id-ID')})` : "";

                if (overrideStatus === "PAID" || toPay >= totalAmount) {
                    newStatus = "PAID";
                    finalPaidAmount = toPay;
                } else {
                    newStatus = "PARTIAL";
                    finalPaidAmount = toPay;
                }

                const apAccount = await tx.financeAccount.findUnique({ where: { code: '201' } });
                const resolvedBankId = bankAccountId || (preserveBankBalance ? fallbackBankAccountId : "");
                if (toPay > 0 && !resolvedBankId) {
                    throw new Error("Rekening Kas/Bank wajib dipilih untuk mengubah pembayaran pembelian.");
                }
                const bankAccount = resolvedBankId
                    ? await tx.financeAccount.findUnique({ where: { id: resolvedBankId } })
                    : null;
                const overpayAccount = overpayment > 0 ? await ensureOverpaymentAccount(tx, "PURCHASE") : null;

                if (apAccount && bankAccount && toPay > 0) {
                    const activePayDate = paymentDate || new Date();
                    if (appliedToBill > 0) {
                        await tx.journalEntry.create({
                            data: {
                                description: `Pembayaran ${newStatus === "PARTIAL" ? "DP/Sebagian" : "Pelunasan"} Hutang: ${reference} (${party})`,
                                amount: appliedToBill as any,
                                type: "DEBIT",
                                accountId: apAccount.id,
                                date: activePayDate,
                                createdById: userId
                            }
                        });
                    }
                    if (overpayment > 0 && overpayAccount) {
                        await tx.journalEntry.create({
                            data: {
                                description: `Kelebihan Bayar Supplier: ${reference} (${party})`,
                                amount: overpayment as any,
                                type: "DEBIT",
                                accountId: overpayAccount.id,
                                date: activePayDate,
                                createdById: userId
                            }
                        });
                    }
                    await tx.journalEntry.create({
                        data: {
                            description: `Kas Bank (Keluar): ${reference} (${party})${overpayNote}`,
                            amount: toPay as any,
                            type: "CREDIT",
                            accountId: bankAccount.id,
                            date: activePayDate,
                            createdById: userId
                        }
                    });

                    const roundedBankCreditBefore = Math.round(deletedBankCreditNet);
                    if (preserveBankBalance && roundedBankCreditBefore > toPay) {
                        const clearingDiff = roundedBankCreditBefore - toPay;
                        const clearingAcc = await tx.financeAccount.findUnique({ where: { code: "115" } });
                        if (!clearingAcc) {
                            throw new Error("Akun Kliring Pencocokan Pembayaran (115) tidak ditemukan.");
                        }
                        await tx.journalEntry.create({
                            data: {
                                description: `Kliring Penyesuaian Lunas / Hapus Lebih Bayar AP: ${reference} (${party})`,
                                amount: clearingDiff as any,
                                type: "DEBIT",
                                accountId: clearingAcc.id,
                                date: activePayDate,
                                createdById: userId
                            }
                        });
                        await tx.journalEntry.create({
                            data: {
                                description: `Penyesuaian Lunas Non-Overpayment AP (Saldo Bank Tetap): ${reference} (${party})`,
                                amount: clearingDiff as any,
                                type: "CREDIT",
                                accountId: bankAccount.id,
                                date: activePayDate,
                                createdById: userId
                            }
                        });
                    }
                }
            }

            // 4. Update the GoodsReceipt with final status & paidAmount
            await tx.goodsReceipt.update({
                where: { id },
                data: {
                    paymentStatus: newStatus as any,
                    paidAmount: finalPaidAmount
                }
            });
            await syncVendorBalanceAfterPayment(tx, party);
        }

        return { success: true };
    }, { timeout: 30000 });

    try {
        revalidatePath("/finance");
        revalidatePath("/");
        revalidatePath("/purchase");
        revalidatePath("/sales");
    } catch (e) {
        console.error("revalidatePath error (safe to ignore in non-request contexts):", e);
    }

    return result;
}

export async function updateGroupedPaymentStatusService(
    invoiceNumber: string,
    status: "PAID" | "CREDIT" | "PENDING" | "PARTIAL",
    partialAmount?: number,
    paymentDate?: Date,
    userId?: string,
    bankAccountId?: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const deliveries = await prisma.salesDelivery.findMany({
        where: { OR: [ { invoiceNumber: invoiceNumber }, { deliveryNumber: invoiceNumber } ], isVoid: false },
        orderBy: { createdAt: 'asc' }
    });

    if (deliveries.length === 0) throw new Error("No deliveries found for this invoice");

    if (status === "CREDIT") {
        for (const d of deliveries) {
            if (d.paymentStatus === "PENDING") {
                await updatePaymentStatusService("SALE", d.id, "CREDIT", undefined, paymentDate, userId, bankAccountId);
            }
        }
        return { success: true };
    }

    if (status === "PAID" && !partialAmount) {
        for (const d of deliveries) {
            if (d.paymentStatus !== "PAID") {
                await updatePaymentStatusService("SALE", d.id, "PAID", undefined, paymentDate, userId, bankAccountId);
            }
        }
        return { success: true };
    }

    if (status === "PARTIAL" || partialAmount) {
        let remainingToDistribute = Number(partialAmount) || 0;
        for (let idx = 0; idx < deliveries.length; idx++) {
            const d = deliveries[idx];
            if (remainingToDistribute <= 0) break;
            const amount = Math.round(Number(d.grandTotal || 0));
            const currentPaid = Math.round(Number(d.paidAmount || 0));
            const unpaid = Math.max(0, amount - currentPaid);
            const isLast = idx === deliveries.length - 1;

            if (unpaid > 0 || (isLast && remainingToDistribute > 0)) {
                // On the last delivery, include any excess payment so overpayment is properly recorded instead of dropped
                const payForThis = isLast ? remainingToDistribute : Math.min(unpaid, remainingToDistribute);
                const newStatus = (status === "PAID" || payForThis >= unpaid) ? "PAID" : "PARTIAL";
                await updatePaymentStatusService("SALE", d.id, newStatus, payForThis, paymentDate, userId, bankAccountId);
                remainingToDistribute -= payForThis;
            }
        }
        // Jika user memilih status = "PAID" (Sudah Lunas untuk pengiriman parsial), tandai semua SJ aktif di invoice ini sebagai PAID
        if (status === "PAID") {
            await prisma.salesDelivery.updateMany({
                where: { id: { in: deliveries.map((d: any) => d.id) } },
                data: { paymentStatus: "PAID" }
            });
        }
        return { success: true };
    }

    return { success: true };
}

/**
 * OPSI A: Apply existing customer/supplier Overpayment (Deposit AR 205 / AP 111)
 * to settle an open Sales Invoice (AR) or Purchase Receipt (AP) without touching Cash/Bank.
 */
export async function applyOverpaymentToBillService(
    type: "PURCHASE" | "SALE",
    targetId: string,
    requestedAmount: number,
    paymentDate?: Date,
    userId?: string,
    preferredSourceRef?: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const amountToApply = Math.round(Number(requestedAmount || 0));
    if (!Number.isFinite(amountToApply) || amountToApply <= 0) {
        throw new Error("Jumlah potongan kelebihan bayar harus lebih besar dari 0.");
    }

    const txDate = paymentDate || new Date();

    const result = await prisma.$transaction(async (tx: any) => {
        if (type === "SALE") {
            // 1. Load unpaid target SalesDelivery rows (supports both single ID and GROUP_<invoiceNumber>)
            let targetDeliveries: any[] = [];
            let targetRef = "";
            if (targetId.startsWith("GROUP_")) {
                const inv = targetId.replace("GROUP_", "");
                targetDeliveries = await tx.salesDelivery.findMany({
                    where: {
                        OR: [{ invoiceNumber: inv }, { deliveryNumber: inv }],
                        isVoid: false,
                        paymentStatus: { not: "PAID" }
                    },
                    include: { items: true },
                    orderBy: { createdAt: "asc" }
                });
                targetRef = inv;
            } else {
                const single = await tx.salesDelivery.findUnique({
                    where: { id: targetId },
                    include: { items: true }
                });
                if (single && !single.isVoid) {
                    targetDeliveries = [single];
                    targetRef = single.invoiceNumber || single.deliveryNumber;
                }
            }

            if (targetDeliveries.length === 0) {
                throw new Error("Faktur penjualan target tidak ditemukan.");
            }

            const party = String(targetDeliveries[0].buyerName || "").trim();
            if (!party) throw new Error("Nama pelanggan tidak ditemukan pada faktur target.");

            const targetIds = new Set(targetDeliveries.map((d: any) => d.id));
            const totalTargetGrand = targetDeliveries.reduce((s: number, d: any) => s + Math.round(Number(d.grandTotal || 0)), 0);
            const totalTargetPaid = targetDeliveries.reduce((s: number, d: any) => s + Math.round(Number(d.paidAmount || 0)), 0);
            const remainingBill = Math.max(0, totalTargetGrand - totalTargetPaid);

            if (remainingBill <= 0) {
                throw new Error(`Faktur ${targetRef} sudah lunas.`);
            }
            if (amountToApply > remainingBill) {
                throw new Error(`Jumlah potongan (Rp ${amountToApply.toLocaleString("id-ID")}) melebihi sisa tagihan (Rp ${remainingBill.toLocaleString("id-ID")}).`);
            }

            const arAccount = await tx.financeAccount.findUnique({ where: { code: "105" } });
            const salesAccount = await tx.financeAccount.findUnique({ where: { code: "401" } });
            const taxAccountRef = await tx.financeAccount.findUnique({ where: { code: "202" } });
            const discountAccount = await tx.financeAccount.findUnique({ where: { code: "402" } });
            const overpayAccount = await ensureOverpaymentAccount(tx, "SALE");

            // 2. If any target delivery is still PENDING, recognize AR first so double-entry stays balanced
            for (const d of targetDeliveries) {
                if (d.paymentStatus === "PENDING" && arAccount && salesAccount) {
                    const dAmount = Math.round(Number(d.grandTotal || 0));
                    const dTax = Math.round(Number(d.taxAmount || 0));
                    const dDiscHeader = Math.round(Number(d.totalDiscount || 0));
                    const dGross = Math.round((d.items || []).reduce((sum: number, i: any) => sum + (Number(i.quantity || 0) * Number(i.salesPrice || 0)), 0));
                    const dItemDisc = Math.round((d.items || []).reduce((sum: number, i: any) => sum + (Number(i.discount || 0)), 0));
                    const dAllDisc = Math.round(dItemDisc + dDiscHeader);

                    await tx.journalEntry.create({ data: { description: `Piutang Penjualan: ${d.deliveryNumber} (${party})`, amount: dAmount as any, type: "DEBIT", accountId: arAccount.id, date: txDate, createdById: userId } });
                    await tx.journalEntry.create({ data: { description: `Pendapatan Penjualan: ${d.deliveryNumber}`, amount: dGross as any, type: "CREDIT", accountId: salesAccount.id, date: txDate, createdById: userId } });
                    if (discountAccount && dAllDisc > 0) {
                        await tx.journalEntry.create({ data: { description: `Potongan Penjualan: ${d.deliveryNumber}`, amount: dAllDisc as any, type: "DEBIT", accountId: discountAccount.id, date: txDate, createdById: userId } });
                    }
                    if (taxAccountRef && dTax > 0) {
                        await tx.journalEntry.create({ data: { description: `PPN Keluaran: ${d.deliveryNumber}`, amount: dTax as any, type: "CREDIT", accountId: taxAccountRef.id, date: txDate, createdById: userId } });
                    }
                }
            }

            // 3. Find all available overpayment source invoice groups for the same customer (excluding target rows)
            const allCustomerDeliveries = await tx.salesDelivery.findMany({
                where: {
                    isVoid: false,
                    buyerName: { equals: party, mode: "insensitive" }
                },
                select: {
                    id: true,
                    invoiceNumber: true,
                    deliveryNumber: true,
                    date: true,
                    updatedAt: true,
                    grandTotal: true,
                    paidAmount: true,
                    paymentStatus: true
                },
                orderBy: [{ date: "asc" }, { createdAt: "asc" }]
            });

            const sourceGroupMap = new Map<string, { ref: string; earliestDate: number; rows: any[]; sumGrand: number; sumPaid: number }>();
            for (const row of allCustomerDeliveries) {
                if (targetIds.has(row.id)) continue;
                const rowGrand = Math.round(Number(row.grandTotal || 0));
                const rowPaid = Math.round(Number(row.paidAmount || 0));
                if (rowPaid <= rowGrand) continue;
                const ref = row.invoiceNumber || row.deliveryNumber;
                const existing = sourceGroupMap.get(ref);
                const rowTime = new Date(row.date || row.updatedAt || 0).getTime();
                if (!existing) {
                    sourceGroupMap.set(ref, {
                        ref,
                        earliestDate: rowTime,
                        rows: [{ ...row, grandNum: rowGrand, paidNum: rowPaid }],
                        sumGrand: rowGrand,
                        sumPaid: rowPaid
                    });
                } else {
                    existing.earliestDate = Math.min(existing.earliestDate, rowTime);
                    existing.rows.push({ ...row, grandNum: rowGrand, paidNum: rowPaid });
                    existing.sumGrand += rowGrand;
                    existing.sumPaid += rowPaid;
                }
            }

            let sourceGroups: { kind: "DOC" | "DEPOSIT"; ref: string; earliestDate: number; rows: any[]; excess: number }[] = Array.from(sourceGroupMap.values())
                .map(g => ({ kind: "DOC" as const, ref: g.ref, earliestDate: g.earliestDate, rows: g.rows, excess: Math.max(0, g.sumPaid - g.sumGrand) }))
                .filter(g => g.excess >= 1);

            // Also include Standalone Customer Advance Deposits (category = DEPOSIT_AR, Akun 205)
            const standaloneDeposits = await tx.financeTransaction.findMany({
                where: {
                    category: "DEPOSIT_AR",
                    receiptNumber: { equals: party, mode: "insensitive" }
                },
                orderBy: [{ date: "asc" }, { createdAt: "asc" }]
            });
            if (standaloneDeposits.length > 0 && overpayAccount) {
                const depRefs = standaloneDeposits.map((d: any) => String(d.referenceNumber || "")).filter(Boolean);
                const usageEntries = depRefs.length > 0
                    ? await tx.journalEntry.findMany({
                        where: {
                            accountId: overpayAccount.id,
                            type: "DEBIT",
                            OR: depRefs.map((ref: string) => ({ description: { contains: `(dari ${ref})` } }))
                        },
                        select: { amount: true, description: true }
                    })
                    : [];
                for (const dep of standaloneDeposits) {
                    const depRef = String(dep.referenceNumber || "");
                    if (!depRef) continue;
                    const grossDep = Math.round(Number(dep.amount || 0));
                    const usedDep = usageEntries
                        .filter((u: any) => String(u.description || "").includes(`(dari ${depRef})`))
                        .reduce((s: number, u: any) => s + Math.round(Number(u.amount || 0)), 0);
                    const remDep = Math.max(0, grossDep - usedDep);
                    if (remDep >= 1) {
                        sourceGroups.push({
                            kind: "DEPOSIT",
                            ref: depRef,
                            earliestDate: new Date(dep.date || dep.createdAt || 0).getTime(),
                            rows: [],
                            excess: remDep
                        });
                    }
                }
            }

            if (preferredSourceRef && preferredSourceRef !== "AUTO") {
                const chosen = sourceGroups.find(g => g.ref === preferredSourceRef);
                if (!chosen) {
                    throw new Error(`Faktur/Deposit sumber kelebihan bayar (${preferredSourceRef}) tidak memiliki saldo lebih yang tersedia.`);
                }
                if (amountToApply > chosen.excess) {
                    throw new Error(`Saldo kelebihan bayar pada ${preferredSourceRef} hanya Rp ${chosen.excess.toLocaleString("id-ID")}.`);
                }
                sourceGroups = [chosen];
            } else {
                // Prioritize overpayment on the SAME invoice first (e.g. SJ-1 excess settling SJ-2 of same PO), then FIFO oldest first
                sourceGroups.sort((a, b) => {
                    const aSame = a.ref === targetRef ? 0 : 1;
                    const bSame = b.ref === targetRef ? 0 : 1;
                    if (aSame !== bSame) return aSame - bSame;
                    return a.earliestDate - b.earliestDate;
                });
            }

            const totalAvailableOverpay = sourceGroups.reduce((s, g) => s + g.excess, 0);
            if (totalAvailableOverpay < amountToApply) {
                throw new Error(`Saldo kelebihan bayar pelanggan tidak mencukupi (tersedia Rp ${totalAvailableOverpay.toLocaleString("id-ID")}, diminta Rp ${amountToApply.toLocaleString("id-ID")}).`);
            }

            // 4. Deduct amountToApply from source overpayment / deposit rows
            let remainingToDeduct = amountToApply;
            const usedSources: { ref: string; amount: number }[] = [];

            for (const grp of sourceGroups) {
                if (remainingToDeduct <= 0) break;
                let deductFromGrp = Math.min(grp.excess, remainingToDeduct);
                if (deductFromGrp <= 0) continue;

                if (grp.kind === "DEPOSIT") {
                    usedSources.push({ ref: grp.ref, amount: deductFromGrp });
                    remainingToDeduct -= deductFromGrp;
                    continue;
                }

                // Sort rows inside group by largest individual excess first so paidAmount stays cleanly >= grandTotal where possible
                const sortedRows = [...grp.rows].sort((a, b) => (b.paidNum - b.grandNum) - (a.paidNum - a.grandNum));
                let leftForGrp = deductFromGrp;

                // Pass 1: deduct from rows where paidNum > grandNum (clamp to exact grandTotal when full excess is consumed)
                for (const r of sortedRows) {
                    if (leftForGrp <= 0) break;
                    const rowExcess = Math.max(0, r.paidNum - r.grandNum);
                    if (rowExcess > 0) {
                        const take = Math.min(rowExcess, leftForGrp);
                        await tx.salesDelivery.update({
                            where: { id: r.id },
                            data: take === rowExcess
                                ? { paidAmount: r.grandTotal }
                                : { paidAmount: { decrement: take } }
                        });
                        r.paidNum -= take;
                        leftForGrp -= take;
                    }
                }
                // Pass 2 (fallback for mixed grouped rows where group sumPaid > sumGrand): deduct from remaining positive paidNum
                if (leftForGrp > 0) {
                    for (const r of sortedRows) {
                        if (leftForGrp <= 0) break;
                        if (r.paidNum > 0) {
                            const take = Math.min(r.paidNum, leftForGrp);
                            await tx.salesDelivery.update({
                                where: { id: r.id },
                                data: { paidAmount: { decrement: take } }
                            });
                            r.paidNum -= take;
                            leftForGrp -= take;
                        }
                    }
                }

                const actuallyDeducted = deductFromGrp - leftForGrp;
                if (actuallyDeducted > 0) {
                    usedSources.push({ ref: grp.ref, amount: actuallyDeducted });
                    remainingToDeduct -= actuallyDeducted;
                }
            }

            if (remainingToDeduct > 0) {
                throw new Error("Gagal memotong saldo kelebihan bayar secara penuh. Silakan refresh halaman dan coba lagi.");
            }

            // 5. Apply amountToApply to target SalesDelivery row(s)
            let remainingToDistribute = amountToApply;
            for (const d of targetDeliveries) {
                if (remainingToDistribute <= 0) break;
                const dGrand = Math.round(Number(d.grandTotal || 0));
                const dPaid = Math.round(Number(d.paidAmount || 0));
                const dUnpaid = Math.max(0, dGrand - dPaid);
                if (dUnpaid <= 0) continue;

                const applyHere = Math.min(dUnpaid, remainingToDistribute);
                const newPaid = dPaid + applyHere;
                const newStatus = newPaid >= dGrand ? "PAID" : "PARTIAL";

                await tx.salesDelivery.update({
                    where: { id: d.id },
                    data: {
                        paidAmount: { increment: applyHere },
                        paymentStatus: newStatus as any
                    }
                });
                remainingToDistribute -= applyHere;
            }

            // 6. Create balanced double-entry Journal Entries per source (NO Cash/Bank movement!)
            if (arAccount && overpayAccount) {
                for (const src of usedSources) {
                    await tx.journalEntry.create({
                        data: {
                            description: `Penggunaan Kelebihan Bayar Pelanggan (dari ${src.ref}) untuk ${targetRef} (${party})`,
                            amount: src.amount as any,
                            type: "DEBIT",
                            accountId: overpayAccount.id,
                            date: txDate,
                            createdById: userId
                        }
                    });
                    await tx.journalEntry.create({
                        data: {
                            description: `Pelunasan Piutang via Kelebihan Bayar: ${targetRef} (${party}) [Sumber: ${src.ref}]`,
                            amount: src.amount as any,
                            type: "CREDIT",
                            accountId: arAccount.id,
                            date: txDate,
                            createdById: userId
                        }
                    });
                }
            }

            await syncCustomerBalanceAfterPayment(tx, party);

            return {
                success: true,
                type: "SALE" as const,
                targetRef,
                party,
                appliedAmount: amountToApply,
                remainingAfter: Math.max(0, remainingBill - amountToApply),
                sources: usedSources
            };
        } else {
            // PURCHASE (AP)
            const receipt = await tx.goodsReceipt.findUnique({
                where: { id: targetId },
                include: { items: true }
            });
            if (!receipt || receipt.isVoid) {
                throw new Error("Nota LPB / Pembelian target tidak ditemukan.");
            }

            const targetRef = receipt.receiptNumber;
            const party = String(receipt.receivedFrom || "").trim();
            if (!party) throw new Error("Nama supplier tidak ditemukan pada LPB target.");

            const targetGrand = Math.round(Number(receipt.grandTotal || 0));
            const targetPaid = Math.round(Number(receipt.paidAmount || 0));
            const remainingBill = Math.max(0, targetGrand - targetPaid);

            if (remainingBill <= 0) {
                throw new Error(`LPB ${targetRef} sudah lunas.`);
            }
            if (amountToApply > remainingBill) {
                throw new Error(`Jumlah potongan (Rp ${amountToApply.toLocaleString("id-ID")}) melebihi sisa hutang (Rp ${remainingBill.toLocaleString("id-ID")}).`);
            }

            const invAccount = await tx.financeAccount.findUnique({ where: { code: "104" } });
            const apAccount = await tx.financeAccount.findUnique({ where: { code: "201" } });
            const taxAccount = await ensureInputVatAccount(tx);
            const discAccount = await tx.financeAccount.findUnique({ where: { code: "502" } });
            const overpayAccount = await ensureOverpaymentAccount(tx, "PURCHASE");

            // Recognize AP first if currently PENDING
            if (receipt.paymentStatus === "PENDING" && invAccount && apAccount) {
                const totalDiscount = Math.round(Number(receipt.totalDiscount || 0));
                const taxAmount = Math.round(Number(receipt.taxAmount || 0));
                const effectiveDisc = discAccount && totalDiscount > 0 ? totalDiscount : 0;
                const effectiveTax = taxAccount && taxAmount > 0 ? taxAmount : 0;
                const balancedInv = Math.max(0, targetGrand + effectiveDisc - effectiveTax);

                await tx.journalEntry.create({ data: { description: `Persediaan (Hutang): ${targetRef} (${party})`, amount: balancedInv as any, type: "DEBIT", accountId: invAccount.id, date: txDate, createdById: userId } });
                await tx.journalEntry.create({ data: { description: `Hutang Pembelian: ${targetRef} (${party})`, amount: targetGrand as any, type: "CREDIT", accountId: apAccount.id, date: txDate, createdById: userId } });
                if (effectiveTax > 0) {
                    await tx.journalEntry.create({ data: { description: `PPN Masukan: ${targetRef}`, amount: effectiveTax as any, type: "DEBIT", accountId: taxAccount.id, date: txDate, createdById: userId } });
                }
                if (effectiveDisc > 0 && discAccount) {
                    await tx.journalEntry.create({ data: { description: `Potongan Pembelian: ${targetRef}`, amount: effectiveDisc as any, type: "CREDIT", accountId: discAccount.id, date: txDate, createdById: userId } });
                }
            }

            // Find all available supplier overpayment GoodsReceipts
            const allVendorReceipts = await tx.goodsReceipt.findMany({
                where: {
                    isVoid: false,
                    id: { not: targetId },
                    receivedFrom: { equals: party, mode: "insensitive" }
                },
                select: {
                    id: true,
                    receiptNumber: true,
                    date: true,
                    updatedAt: true,
                    grandTotal: true,
                    paidAmount: true
                },
                orderBy: [{ date: "asc" }, { createdAt: "asc" }]
            });

            let sourceReceipts: { kind: "DOC" | "DEPOSIT"; id: string; ref: string; earliestDate: number; excess: number }[] = allVendorReceipts
                .map((r: any) => ({
                    kind: "DOC" as const,
                    id: String(r.id),
                    ref: String(r.receiptNumber),
                    earliestDate: new Date(r.date || r.updatedAt || 0).getTime(),
                    excess: Math.max(0, Math.round(Number(r.paidAmount || 0)) - Math.round(Number(r.grandTotal || 0)))
                }))
                .filter((r: any) => r.excess >= 1);

            // Also include Standalone Supplier Advance Deposits (category = DEPOSIT_AP, Akun 111)
            const standaloneApDeposits = await tx.financeTransaction.findMany({
                where: {
                    category: "DEPOSIT_AP",
                    receiptNumber: { equals: party, mode: "insensitive" }
                },
                orderBy: [{ date: "asc" }, { createdAt: "asc" }]
            });
            if (standaloneApDeposits.length > 0 && overpayAccount) {
                const depRefs = standaloneApDeposits.map((d: any) => String(d.referenceNumber || "")).filter(Boolean);
                const usageEntries = depRefs.length > 0
                    ? await tx.journalEntry.findMany({
                        where: {
                            accountId: overpayAccount.id,
                            type: "CREDIT",
                            OR: depRefs.map((ref: string) => ({ description: { contains: `(dari ${ref})` } }))
                        },
                        select: { amount: true, description: true }
                    })
                    : [];
                for (const dep of standaloneApDeposits) {
                    const depRef = String(dep.referenceNumber || "");
                    if (!depRef) continue;
                    const grossDep = Math.round(Number(dep.amount || 0));
                    const usedDep = usageEntries
                        .filter((u: any) => String(u.description || "").includes(`(dari ${depRef})`))
                        .reduce((s: number, u: any) => s + Math.round(Number(u.amount || 0)), 0);
                    const remDep = Math.max(0, grossDep - usedDep);
                    if (remDep >= 1) {
                        sourceReceipts.push({
                            kind: "DEPOSIT",
                            id: String(dep.id),
                            ref: depRef,
                            earliestDate: new Date(dep.date || dep.createdAt || 0).getTime(),
                            excess: remDep
                        });
                    }
                }
            }

            if (preferredSourceRef && preferredSourceRef !== "AUTO") {
                const chosen = sourceReceipts.find((r: any) => r.ref === preferredSourceRef);
                if (!chosen) {
                    throw new Error(`LPB/Deposit sumber kelebihan bayar (${preferredSourceRef}) tidak memiliki saldo lebih yang tersedia.`);
                }
                if (amountToApply > chosen.excess) {
                    throw new Error(`Saldo kelebihan bayar pada ${preferredSourceRef} hanya Rp ${chosen.excess.toLocaleString("id-ID")}.`);
                }
                sourceReceipts = [chosen];
            } else {
                sourceReceipts.sort((a, b) => a.earliestDate - b.earliestDate);
            }

            const totalAvailableOverpay = sourceReceipts.reduce((s: number, r: any) => s + r.excess, 0);
            if (totalAvailableOverpay < amountToApply) {
                throw new Error(`Saldo kelebihan bayar supplier tidak mencukupi (tersedia Rp ${totalAvailableOverpay.toLocaleString("id-ID")}, diminta Rp ${amountToApply.toLocaleString("id-ID")}).`);
            }

            // Deduct from source receipts / standalone deposits
            let remainingToDeduct = amountToApply;
            const usedSources: { ref: string; amount: number }[] = [];

            for (const src of sourceReceipts) {
                if (remainingToDeduct <= 0) break;
                const take = Math.min(src.excess, remainingToDeduct);
                if (take <= 0) continue;

                if (src.kind === "DOC") {
                    await tx.goodsReceipt.update({
                        where: { id: src.id },
                        data: { paidAmount: { decrement: take } }
                    });
                }
                usedSources.push({ ref: src.ref, amount: take });
                remainingToDeduct -= take;
            }

            if (remainingToDeduct > 0) {
                throw new Error("Gagal memotong saldo kelebihan bayar supplier secara penuh.");
            }

            // Apply to target GoodsReceipt
            const newPaid = targetPaid + amountToApply;
            const newStatus = newPaid >= targetGrand ? "PAID" : "PARTIAL";
            await tx.goodsReceipt.update({
                where: { id: targetId },
                data: {
                    paidAmount: { increment: amountToApply },
                    paymentStatus: newStatus as any
                }
            });

            // Balanced Journal Entries per source (NO Cash/Bank movement!)
            if (apAccount && overpayAccount) {
                for (const src of usedSources) {
                    await tx.journalEntry.create({
                        data: {
                            description: `Pelunasan Hutang via Kelebihan Bayar: ${targetRef} (${party}) [Sumber: ${src.ref}]`,
                            amount: src.amount as any,
                            type: "DEBIT",
                            accountId: apAccount.id,
                            date: txDate,
                            createdById: userId
                        }
                    });
                    await tx.journalEntry.create({
                        data: {
                            description: `Penggunaan Kelebihan Bayar Supplier (dari ${src.ref}) untuk ${targetRef} (${party})`,
                            amount: src.amount as any,
                            type: "CREDIT",
                            accountId: overpayAccount.id,
                            date: txDate,
                            createdById: userId
                        }
                    });
                }
            }

            await syncVendorBalanceAfterPayment(tx, party);

            return {
                success: true,
                type: "PURCHASE" as const,
                targetRef,
                party,
                appliedAmount: amountToApply,
                remainingAfter: Math.max(0, remainingBill - amountToApply),
                sources: usedSources
            };
        }
    }, { timeout: 30000 });

    try {
        revalidatePath("/finance");
        revalidatePath("/");
        revalidatePath("/purchase");
        revalidatePath("/sales");
    } catch (e) {
        console.error("revalidatePath error:", e);
    }

    return result;
}

/**
 * Pencatatan Uang Muka / Deposit Awal Mitra sebelum terbit Faktur / Surat Jalan / LPB:
 * - SALE  : Debit Bank/Kas vs Credit 205 (Kelebihan Bayar Pelanggan / Deposit AR)
 * - PURCHASE: Debit 111 (Kelebihan Bayar Supplier / Deposit AP) vs Credit Bank/Kas
 * Saldo langsung tersedia di tab Kelebihan Bayar & tombol "Potong Deposit" saat faktur terbit.
 */
export async function createPartnerDepositService(
    data: {
        type: "SALE" | "PURCHASE";
        partnerName: string;
        amount: number;
        bankAccountId: string;
        date?: Date;
        notes?: string;
    },
    userId?: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const cleanPartner = String(data.partnerName || "").trim();
    const depositAmount = Math.round(Number(data.amount || 0));
    if (!cleanPartner) throw new Error("Nama mitra (Pelanggan / Supplier) wajib diisi.");
    if (!Number.isFinite(depositAmount) || depositAmount <= 0) {
        throw new Error("Nominal Uang Muka / Deposit harus lebih besar dari 0.");
    }
    if (!data.bankAccountId) {
        throw new Error("Rekening Kas/Bank wajib dipilih.");
    }

    const txDate = data.date ? new Date(data.date) : new Date();
    const cleanNote = String(data.notes || "").trim();
    const noteSuffix = cleanNote ? ` — ${cleanNote}` : "";

    const result = await prisma.$transaction(async (tx: any) => {
        const bankAccount = await tx.financeAccount.findUnique({ where: { id: data.bankAccountId } });
        if (!bankAccount) throw new Error("Rekening Kas/Bank tidak ditemukan.");
        if (["102", "103", "110"].includes(bankAccount.code)) {
            throw new Error("Pilih rekening Kas/Bank aktif (101, 106, 107, 108, atau 109).");
        }

        const depositAccount = await ensureOverpaymentAccount(tx, data.type);

        // Generate sequential ref KB-DPAR-YYYYMMDD-NNN or KB-DPAP-YYYYMMDD-NNN (Asia/Jakarta date)
        const wibDate = new Date(txDate.getTime() + 7 * 3600 * 1000);
        const ymd = wibDate.toISOString().slice(0, 10).replace(/-/g, "");
        const prefix = data.type === "SALE" ? `KB-DPAR-${ymd}-` : `KB-DPAP-${ymd}-`;
        const latestDep = await tx.financeTransaction.findFirst({
            where: { referenceNumber: { startsWith: prefix } },
            orderBy: { referenceNumber: "desc" },
            select: { referenceNumber: true }
        });
        let seq = 1;
        if (latestDep?.referenceNumber) {
            const parts = String(latestDep.referenceNumber).split("-");
            const lastNum = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(lastNum)) seq = lastNum + 1;
        }
        const referenceNumber = `${prefix}${String(seq).padStart(3, "0")}`;

        const category = data.type === "SALE" ? "DEPOSIT_AR" : "DEPOSIT_AP";
        const transactionType = data.type === "SALE" ? "INCOME" : "EXPENSE";
        const label = data.type === "SALE" ? "Uang Muka Pelanggan" : "Uang Muka Supplier";

        const ft = await tx.financeTransaction.create({
            data: {
                transactionType,
                bank: bankAccount.name,
                date: txDate,
                referenceNumber,
                description: `${label} (${referenceNumber}): ${cleanPartner}${noteSuffix}`,
                amount: depositAmount as any,
                category,
                receiptNumber: cleanPartner,
                createdById: userId
            }
        });

        await tx.journalEntry.create({
            data: {
                description: `${label} (${referenceNumber}): ${cleanPartner}${noteSuffix}`,
                amount: depositAmount as any,
                type: data.type === "SALE" ? "DEBIT" : "CREDIT",
                accountId: bankAccount.id,
                transactionId: ft.id,
                date: txDate,
                createdById: userId
            }
        });

        await tx.journalEntry.create({
            data: {
                description: `Deposit ${label} (${referenceNumber}): ${cleanPartner}${noteSuffix}`,
                amount: depositAmount as any,
                type: data.type === "SALE" ? "CREDIT" : "DEBIT",
                accountId: depositAccount.id,
                transactionId: ft.id,
                date: txDate,
                createdById: userId
            }
        });

        return {
            success: true,
            transactionId: ft.id,
            referenceNumber,
            partnerName: cleanPartner,
            amount: depositAmount,
            bankName: bankAccount.name,
            accountCode: depositAccount.code
        };
    }, { timeout: 30000 });

    try {
        revalidatePath("/finance");
        revalidatePath("/");
        revalidatePath("/accounting");
    } catch (e) {
        console.error("revalidatePath error:", e);
    }

    return result;
}
