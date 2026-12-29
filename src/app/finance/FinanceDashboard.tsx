"use client";
import * as XLSX from 'xlsx';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, Legend, PieChart, Pie, Cell } from 'recharts';
import { useState, useEffect, useRef, useMemo } from "react";
import { Plus, Search, Wallet, ArrowUpCircle, ArrowDownCircle, FileText, Trash2, Download, Eye, FileCode2, X, Banknote, Calendar, Printer, Sparkles, ShoppingCart, AlertCircle, Pencil, BarChart3 } from "lucide-react";
import { ReportPreviewModal } from "@/components/ReportPreviewModal";
import { formatCurrency, cn } from "@/lib/utils";
import { format } from "date-fns";
import { OperationalModal } from "../operational/OperationalModal";
import { useSession } from "next-auth/react";
import { callAction } from "@/proxy";
import { DashboardStats } from "../components/DashboardStats";

import { CheckCircle2, Clock, Landmark } from "lucide-react";
import { exportToExcel, exportMultiSheetToExcel } from "@/lib/excel";
import { useRouter } from "next/navigation";

export function FinanceDashboard({ accounts, ledger, vendors, customers, pendingPurchases, pendingSales, unverifiedReceipts, pendingReturns, pendingSalesReturns, pendingPurchaseRequests, transactions, settledPurchases, settledSales, totalPaidAP, totalPaidAR, currentMonthPaidAP = 0, currentMonthPaidAR = 0, dueSoonAP = 0, overdueAR = 0, monthlyStats, paymentHistory = [], bankMutations = [], overpayments = [], partnerOptions }: {
    accounts: any[],
    ledger: any[],
    vendors: any[],
    customers: any[],
    pendingPurchases: any[],
    pendingSales: any[],
    unverifiedReceipts: any[],
    pendingReturns: any[],
    pendingSalesReturns: any[],
    pendingPurchaseRequests: any[],
    transactions: any[],
    settledPurchases: any[],
    settledSales: any[],
    totalPaidAP: number,
    totalPaidAR: number,
    currentMonthPaidAP?: number,
    currentMonthPaidAR?: number,
    dueSoonAP?: number,
    overdueAR?: number,
    monthlyStats: { label: string, ap: number, ar: number }[],
    paymentHistory?: any[],
    bankMutations?: any[],
    overpayments?: any[],
    partnerOptions?: { customers: { id: string; name: string }[]; vendors: { id: string; name: string }[] }
}) {
    const { data: session } = useSession() as any;
    const userRole = session?.user?.role?.toUpperCase() || "";
    const isAdmin = userRole === "ADMIN";
    const isAdminOrFinance = isAdmin || userRole === "FINANCE";
    const [showModal, setShowModal] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const [filterDay, setFilterDay] = useState<string>("ALL");
    const [filterMonth, setFilterMonth] = useState<string>("ALL");
    const [filterYear, setFilterYear] = useState<string>("ALL");

    const matchesDateFilter = (dateVal: any) => {
        if (filterDay === "ALL" && filterMonth === "ALL" && filterYear === "ALL") return true;
        if (!dateVal) return false;
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return false;
        if (filterYear !== "ALL" && d.getFullYear().toString() !== filterYear) return false;
        if (filterMonth !== "ALL" && (d.getMonth() + 1).toString() !== filterMonth) return false;
        if (filterDay !== "ALL" && d.getDate().toString() !== filterDay) return false;
        return true;
    };
    const [selectedHistoryItem, setSelectedHistoryItem] = useState<any>(null);
    const [arHistoryMonth, setArHistoryMonth] = useState<string>("ALL");
    const [apHistoryMonth, setApHistoryMonth] = useState<string>("ALL");
    const [activeTab, setActiveTab] = useState<"ledger" | "ap" | "ar" | "overpayments" | "checker" | "purchase_requests" | "history" | "bank_reconciliation" | "tax_efaktur">("ledger");
    const [overpaymentFilter, setOverpaymentFilter] = useState<"ALL" | "SALE" | "PURCHASE">("ALL");
    const [loading, setLoading] = useState<string | null>(null);
    const [isClient, setIsClient] = useState(false);
    const [editingTransaction, setEditingTransaction] = useState<any | null>(null);

    // Pagination limits to keep initial DOM light & instantaneous
    const [ledgerLimit, setLedgerLimit] = useState(80);
    const [arHistoryLimit, setArHistoryLimit] = useState(50);
    const [apHistoryLimit, setApHistoryLimit] = useState(50);
    const [txHistoryLimit, setTxHistoryLimit] = useState(50);

    // Derive paymentHistory from ledger on the client to avoid sending duplicate megabytes over the network
    const effectivePaymentHistory = useMemo(() => {
        if (paymentHistory && paymentHistory.length > 0) return paymentHistory;
        const paymentCodes = new Set(["101", "102", "106", "107", "108", "109", "110", "111", "205"]);
        return (ledger || []).filter((j: any) => j.account?.code && paymentCodes.has(j.account.code));
    }, [paymentHistory, ledger]);

    // Fast lookup of available Overpayment (Kelebihan Bayar) balance per partner for AR & AP
    const overpaymentByPartner = useMemo(() => {
        const map = new Map<string, { total: number; items: any[] }>();
        for (const op of (overpayments || [])) {
            const partnerKey = `${op.type}:${String(op.partner || "").trim().toLowerCase()}`;
            const cur = map.get(partnerKey);
            if (cur) {
                cur.total += Number(op.overpayment || 0);
                cur.items.push(op);
            } else {
                map.set(partnerKey, { total: Number(op.overpayment || 0), items: [op] });
            }
        }
        return map;
    }, [overpayments]);

    const getPartnerOverpayment = (type: "PURCHASE" | "SALE", partnerName?: string, excludeRef?: string) => {
        const key = `${type}:${String(partnerName || "").trim().toLowerCase()}`;
        const entry = overpaymentByPartner.get(key);
        if (!entry) return { total: 0, items: [] as any[] };
        // For SALE, do NOT exclude same invoice ref because SJ-1 excess on the same PO/invoice can settle unpaid SJ-2
        if (!excludeRef || type === "SALE") return entry;
        const filtered = entry.items.filter((i: any) => i.ref !== excludeRef);
        return {
            total: filtered.reduce((s: number, i: any) => s + Number(i.overpayment || 0), 0),
            items: filtered
        };
    };

    // Bank Reconciliation State
    const [selectedBank, setSelectedBank] = useState<string>("BCA 678");
    const [reconFilterReconciled, setReconFilterReconciled] = useState<boolean>(false);
    const [selectedMutationForMatching, setSelectedMutationForMatching] = useState<any | null>(null);
    const [bankReconSearchQuery, setBankReconSearchQuery] = useState("");

    // Payment Modal State
    const [paymentModal, setPaymentModal] = useState<{
        open: boolean;
        type: "PURCHASE" | "SALE";
        id: string;
        total: number;
        alreadyPaid: number;
        supplierName: string;
        refNumber?: string;
    } | null>(null);
    const [paymentAmount, setPaymentAmount] = useState("");
    const [paymentDate, setPaymentDate] = useState(format(new Date(), "yyyy-MM-dd"));
    const [selectedBankId, setSelectedBankId] = useState("");
    const [paymentStatusChoice, setPaymentStatusChoice] = useState<"AUTO" | "PAID" | "PARTIAL">("AUTO");
    const [paymentSourceMode, setPaymentSourceMode] = useState<"BANK" | "OVERPAYMENT">("BANK");
    const [selectedOverpaySourceRef, setSelectedOverpaySourceRef] = useState<string>("AUTO");
    const paymentInputRef = useRef<HTMLInputElement>(null);

    // Advance Partner Deposit Modal State (Uang Muka sebelum Faktur / SJ / LPB)
    const [depositModal, setDepositModal] = useState(false);
    const [depositType, setDepositType] = useState<"SALE" | "PURCHASE">("SALE");
    const [depositPartnerSelect, setDepositPartnerSelect] = useState("");
    const [depositPartnerCustom, setDepositPartnerCustom] = useState("");
    const [depositAmount, setDepositAmount] = useState("");
    const [depositBankId, setDepositBankId] = useState("");
    const [depositDate, setDepositDate] = useState(format(new Date(), "yyyy-MM-dd"));
    const [depositNotes, setDepositNotes] = useState("");
    const [depositSubmitting, setDepositSubmitting] = useState(false);

    const openDepositModal = (type: "SALE" | "PURCHASE" = "SALE") => {
        setDepositType(type);
        setDepositPartnerSelect("");
        setDepositPartnerCustom("");
        setDepositAmount("");
        setDepositBankId("");
        setDepositDate(format(new Date(), "yyyy-MM-dd"));
        setDepositNotes("");
        setDepositModal(true);
    };

    const handleDepositSubmit = async () => {
        const partnerName = (depositPartnerSelect === "__CUSTOM__" ? depositPartnerCustom : depositPartnerSelect).trim();
        const amountNum = Math.round(Number(depositAmount));
        if (!partnerName) {
            alert("Pilih atau ketik nama mitra terlebih dahulu.");
            return;
        }
        if (isNaN(amountNum) || amountNum <= 0) {
            alert("Nominal Uang Muka harus lebih besar dari 0.");
            return;
        }
        if (!depositBankId) {
            alert("Pilih Rekening Kas/Bank terlebih dahulu.");
            return;
        }
        const selectedAcc = accounts.find((a: any) => a.id === depositBankId);
        const isAR = depositType === "SALE";
        const confirmMsg =
            `Konfirmasi pencatatan ${isAR ? "Uang Muka / Deposit Pelanggan" : "Uang Muka / Deposit Supplier"}?\n\n` +
            `• Mitra: ${partnerName}\n` +
            `• Nominal: ${formatCurrency(amountNum)}\n` +
            `• Rekening: ${selectedAcc ? `${selectedAcc.name} (${selectedAcc.code})` : "-"}\n` +
            `• Tanggal: ${depositDate}\n` +
            `• Akun Deposit: ${isAR ? "205 - Kelebihan Bayar Pelanggan" : "111 - Kelebihan Bayar Supplier"}\n\n` +
            `Saldo deposit akan otomatis tersedia di tab Kelebihan Bayar & tombol "Potong Deposit" saat faktur terbit.`;

        if (!confirm(confirmMsg)) return;

        setDepositSubmitting(true);
        try {
            const res = await callAction("createPartnerDeposit", {
                type: depositType,
                partnerName,
                amount: amountNum,
                bankAccountId: depositBankId,
                date: depositDate ? new Date(depositDate) : new Date(),
                notes: depositNotes
            });
            setDepositModal(false);
            alert(
                `Uang Muka / Deposit berhasil dicatat!\n\n` +
                `• No. Ref: ${res?.referenceNumber || "-"}\n` +
                `• Mitra: ${partnerName}\n` +
                `• Nominal: ${formatCurrency(amountNum)}\n\n` +
                `Ketika nanti terbit faktur baru (KB-TRN / KB-TRD / LPB), tinggal klik tombol "Potong Deposit" pada faktur tersebut.`
            );
            router.refresh();
        } catch (e: any) {
            alert("Gagal mencatat Uang Muka / Deposit.\n\nDetail: " + (e?.message || String(e)));
        } finally {
            setDepositSubmitting(false);
        }
    };

    // Edit Payment Modal State
    const [editPaymentModal, setEditPaymentModal] = useState<{
        open: boolean;
        type: "PURCHASE" | "SALE";
        id: string;
        deliveryNumber: string;
        buyerName: string;
        total: number;
        alreadyPaid: number;
    } | null>(null);
    const [editPaymentAmount, setEditPaymentAmount] = useState("");
    const [editPaymentDate, setEditPaymentDate] = useState("");
    const [editBankId, setEditBankId] = useState("");
    const [editPaymentStatusChoice, setEditPaymentStatusChoice] = useState<"PAID" | "PARTIAL">("PAID");
    const [transferModal, setTransferModal] = useState(false);
    const [transferFrom, setTransferFrom] = useState("");
    const [transferTo, setTransferTo] = useState("");
    const [transferAmount, setTransferAmount] = useState("");
    const [transferDate, setTransferDate] = useState(format(new Date(), "yyyy-MM-dd"));
    const [transferDesc, setTransferDesc] = useState("");

    const handleTransferSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!transferFrom || !transferTo || !transferAmount || !transferDate || !transferDesc) return alert("Semua kolom harus diisi.");
        if (transferFrom === transferTo) return alert("Rekening asal dan tujuan tidak boleh sama.");
        
        const rawAmount = parseInt(transferAmount.replace(/\D/g, ""), 10);
        if (rawAmount <= 0) return alert("Jumlah harus lebih dari 0.");

        setLoading("transfer");
        try {
            await callAction("transferFund", transferFrom, transferTo, rawAmount, transferDesc, new Date(transferDate));
            alert("Transfer dana berhasil dicatat.");
            setTransferModal(false);
            setTransferFrom(""); setTransferTo(""); setTransferAmount(""); setTransferDesc("");
            router.refresh();
        } catch (error: any) {
            alert(error?.message || "Gagal mencatat transfer dana.");
        } finally {
            setLoading(null);
        }
    };


    const handleOpenEditPayment = (item: any, type: "PURCHASE" | "SALE") => {
        const refNum = type === "SALE" ? item.deliveryNumber : item.receiptNumber;
        const partyName = type === "SALE" ? item.buyerName : item.receivedFrom;
        
        const info = getBankInfo(refNum);
        const bankCode = item.bankCode || info?.code || "";
        const bankAcc = accounts.find(a => a.code === bankCode);
        const resolvedDate = item.postingDate || info?.date || item.updatedAt;
        
        // For grouped sales, item.id is a fake "GROUP_xxx" ID - use the first real DB id from groupedIds
        const realId = (item.isGrouped && item.groupedIds?.length > 0) ? item.groupedIds[0] : item.id;
        
        setEditPaymentAmount(String(Number(item.paidAmount || item.total || 0)));
        setEditPaymentDate(resolvedDate ? format(new Date(resolvedDate), "yyyy-MM-dd") : format(new Date(), "yyyy-MM-dd"));
        setEditBankId(bankAcc?.id || "");
        setEditPaymentStatusChoice(item.paymentStatus === "PARTIAL" ? "PARTIAL" : "PAID");
        
        setEditPaymentModal({
            open: true,
            type,
            id: realId,
            deliveryNumber: refNum,
            buyerName: partyName,
            total: Number(item.total || 0),
            alreadyPaid: Number(item.paidAmount || item.total || 0)
        });
    };

    const handleEditPaymentSubmit = async () => {
        if (!editPaymentModal) return;
        const amount = Number(editPaymentAmount);
        if (isNaN(amount) || amount < 0) {
            alert("Jumlah pembayaran tidak valid.");
            return;
        }
        if (amount > 0 && !editBankId) {
            alert("Pilih Akun Bank BCA terlebih dahulu.");
            return;
        }
        
        const overpayment = Math.max(0, amount - editPaymentModal.total);
        const msg = amount === 0 
            ? `Apakah Anda yakin ingin membatalkan pelunasan/pembayaran ${editPaymentModal.type === "SALE" ? "piutang" : "hutang"} ini? Status pembayaran akan dikembalikan menjadi CREDIT dan jurnal pembayaran akan dihapus.`
            : overpayment > 0
                ? `Konfirmasi perubahan pelunasan/pembayaran ${editPaymentModal.type === "SALE" ? "piutang" : "hutang"} menjadi ${formatCurrency(amount)}?\n\nTerdapat Kelebihan Bayar sebesar ${formatCurrency(overpayment)} yang akan otomatis dicatat di data Kelebihan Bayar.`
                : `Konfirmasi perubahan pelunasan/pembayaran ${editPaymentModal.type === "SALE" ? "piutang" : "hutang"} menjadi ${formatCurrency(amount)}?`;
            
        if (!confirm(msg)) return;
        
        setLoading(editPaymentModal.id);
        setSelectedHistoryItem(null);
        setEditPaymentModal(null);
        
        try {
            const pDate = editPaymentDate ? new Date(editPaymentDate) : new Date();
            await callAction("editSettledPayment", editPaymentModal.type, editPaymentModal.id, amount, pDate, editBankId, editPaymentStatusChoice);
            alert("Perubahan pelunasan/pembayaran berhasil disimpan.");
            router.refresh();
        } catch (e: any) {
            alert("Gagal memperbarui pelunasan/pembayaran.\n\nDetail: " + (e?.message || String(e)));
        } finally {
            setLoading(null);
        }
    };
 
    const getBankInfo = (refNumber: string) => {
        if (!refNumber || !effectivePaymentHistory) return null;
        const entry = effectivePaymentHistory.find(j => j.description && j.description.includes(refNumber));
        if (!entry) return null;
        return {
            code: entry.account?.code || "-",
            date: entry.date
        };
    };

    const getPaymentDetails = (refNumber: string, altRef?: string | null) => {
        if (!refNumber || !transactions) return "-";
        // Cari di FinanceTransactions berdasarkan invoiceNumber, receiptNumber, atau deskripsi
        const txs = transactions.filter(t => 
            t.invoiceNumber === refNumber || 
            t.receiptNumber === refNumber || 
            (altRef && t.invoiceNumber === altRef) ||
            (altRef && t.receiptNumber === altRef) ||
            (t.description && t.description.includes(refNumber)) ||
            (altRef && t.description && t.description.includes(altRef))
        );
        
        if (txs.length === 0) {
            // Fallback ke effectivePaymentHistory (JournalEntry) jika tidak ketemu di FinanceTransaction
            const entries = (effectivePaymentHistory || []).filter(j => 
                (j.description && j.description.includes(refNumber)) ||
                (altRef && j.description && j.description.includes(altRef))
            );
            if (entries.length === 0) return "-";
            return entries.map(e => {
                const date = format(new Date(e.date), "dd/MM/yy");
                const amount = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(Number(e.amount || 0));
                return `${date} (${e.account?.code || '-'}): ${amount}`;
            }).join("\n");
        }
        
        return txs.map(t => {
            const date = format(new Date(t.date || t.createdAt), "dd/MM/yy");
            const amount = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(Number(t.amount || 0));
            return `${date}: ${amount}`;
        }).join("\n");
    };

    useEffect(() => {
        setIsClient(true);
    }, []);

    const router = useRouter();

    const [showPreview, setShowPreview] = useState(false);
    const [previewData, setPreviewData] = useState<any[]>([]);
    const [previewTitle, setPreviewTitle] = useState("");

    const handlePrint = () => {
        window.print();
    };

    const handleVerifyPayment = async (type: "PURCHASE" | "SALE", id: string, status: "PAID" | "CREDIT" | "PENDING" | "PARTIAL", partialAmount?: number, pDate?: Date, bankAccountId?: string, overpaymentAmount?: number) => {
        const overpayText = overpaymentAmount && overpaymentAmount > 0
            ? `\n\nTermasuk Kelebihan Bayar: ${formatCurrency(overpaymentAmount)} (akan otomatis masuk ke data Kelebihan Bayar ${type === "SALE" ? "Pelanggan" : "Supplier"}).`
            : "";
        const msg = status === "PAID"
            ? `Konfirmasi pelunasan transaksi ini${partialAmount ? ` sebesar ${formatCurrency(partialAmount)}` : ""}? ${pDate ? "Tanggal: " + format(pDate, "dd/MM/yyyy") : "Saldo Kas/Bank BCA akan otomatis terupdate."}${overpayText}`
            : status === "PARTIAL"
                ? `Konfirmasi pembayaran DP / Sebagian sebesar ${formatCurrency(partialAmount || 0)}? ${pDate ? "Tanggal: " + format(pDate, "dd/MM/yyyy") : ""}${overpayText}`
                : `Konfirmasi pencatatan sebagai ${type === "PURCHASE" ? "Hutang" : "Piutang"}?`;

        if (!confirm(msg)) return;
        setLoading(id);
        try {
            await callAction("updatePaymentStatus", type, id, status, partialAmount, pDate, bankAccountId);
            alert("Verifikasi berhasil.");
            router.refresh();
        } catch (e) {
            alert("Gagal memverifikasi.");
        } finally {
            setLoading(null);
        }

    };

    const handlePartialPayment = (
        type: "PURCHASE" | "SALE",
        id: string,
        total: number,
        alreadyPaid: number,
        supplierName?: string,
        refNumber?: string,
        defaultMode: "BANK" | "OVERPAYMENT" = "BANK",
        initialAmount?: number,
        initialStatus: "AUTO" | "PAID" | "PARTIAL" = "AUTO"
    ) => {
        const remaining = Math.max(0, total - alreadyPaid);
        const dep = getPartnerOverpayment(type, supplierName, refNumber);
        const useOverpay = defaultMode === "OVERPAYMENT" && dep.total > 0 && isAdminOrFinance;

        setPaymentSourceMode(useOverpay ? "OVERPAYMENT" : "BANK");
        setSelectedOverpaySourceRef("AUTO");
        setSelectedBankId("");
        setPaymentAmount(
            useOverpay
                ? String(Math.round(Math.min(remaining, dep.total)))
                : (initialAmount !== undefined ? String(Math.round(initialAmount)) : "")
        );
        setPaymentDate(format(new Date(), "yyyy-MM-dd"));
        setPaymentStatusChoice(initialStatus);
        setPaymentModal({ open: true, type, id, total, alreadyPaid, supplierName: supplierName || "", refNumber: refNumber || "" });
        setTimeout(() => paymentInputRef.current?.focus(), 200);
    };

    const handlePaymentModalSubmit = async () => {
        if (!paymentModal) return;
        const remaining = Math.max(0, paymentModal.total - paymentModal.alreadyPaid);
        const amount = Math.round(Number(paymentAmount));
        if (isNaN(amount) || amount <= 0) {
            alert("Jumlah pembayaran harus lebih besar dari 0.");
            return;
        }
        const pDate = paymentDate ? new Date(paymentDate) : new Date();

        if (paymentSourceMode === "OVERPAYMENT") {
            const partnerDep = getPartnerOverpayment(paymentModal.type, paymentModal.supplierName, paymentModal.refNumber);
            const chosenItem = selectedOverpaySourceRef !== "AUTO"
                ? partnerDep.items.find((i: any) => i.ref === selectedOverpaySourceRef)
                : null;
            const maxAvailable = chosenItem ? Number(chosenItem.overpayment || 0) : partnerDep.total;

            if (amount > remaining) {
                alert(`Jumlah potongan tidak boleh melebihi sisa tagihan (${formatCurrency(remaining)}).`);
                return;
            }
            if (amount > maxAvailable) {
                alert(`Jumlah potongan melebihi saldo Kelebihan Bayar tersedia (${formatCurrency(maxAvailable)}).`);
                return;
            }

            const isAR = paymentModal.type === "SALE";
            const willBePaid = amount >= remaining;
            const sourceLabel = chosenItem ? `Faktur ${chosenItem.ref}` : "Otomatis (FIFO - Faktur Terlama)";
            const journalNote = isAR
                ? "Jurnal otomatis: Debit Akun 205 (Kelebihan Bayar Pelanggan) / Kredit Akun 105 (Piutang Usaha). Kas/Bank tidak berubah."
                : "Jurnal otomatis: Debit Akun 201 (Hutang Usaha) / Kredit Akun 111 (Kelebihan Bayar Supplier). Kas/Bank tidak berubah.";
            const confirmMsg =
                `Konfirmasi pelunasan ${isAR ? "Piutang" : "Hutang"} dari Kelebihan Bayar?\n\n` +
                `• Mitra: ${paymentModal.supplierName}\n` +
                `• Tagihan: ${paymentModal.refNumber || paymentModal.id}\n` +
                `• Dipotong dari Deposit: ${formatCurrency(amount)}\n` +
                `• Sumber Deposit: ${sourceLabel}\n` +
                `• Status Akhir: ${willBePaid ? "LUNAS (PAID)" : `PARSIAL (Sisa ${formatCurrency(remaining - amount)})`}\n` +
                `• Tanggal: ${format(pDate, "dd/MM/yyyy")}\n\n` +
                journalNote;

            if (!confirm(confirmMsg)) return;

            const modalId = paymentModal.id;
            const modalType = paymentModal.type;
            const srcRef = selectedOverpaySourceRef;
            setPaymentModal(null);
            setLoading(modalId);
            try {
                const res = await callAction("applyOverpaymentToBill", modalType, modalId, amount, pDate, srcRef);
                const usedText = Array.isArray(res?.sources)
                    ? res.sources.map((s: any) => `${s.ref} (${formatCurrency(s.amount)})`).join(", ")
                    : "";
                alert(
                    `Pelunasan dari Kelebihan Bayar berhasil!\n\n` +
                    `• Nominal diterapkan: ${formatCurrency(res?.appliedAmount || amount)}\n` +
                    (usedText ? `• Dipotong dari: ${usedText}\n` : "") +
                    `• Sisa tagihan: ${formatCurrency(res?.remainingAfter ?? Math.max(0, remaining - amount))}`
                );
                router.refresh();
            } catch (e: any) {
                alert("Gagal memotong Kelebihan Bayar.\n\nDetail: " + (e?.message || String(e)));
            } finally {
                setLoading(null);
            }
            return;
        }

        if (!selectedBankId) {
            alert("Pilih Akun Bank / Kas terlebih dahulu.");
            return;
        }
        const overpayment = Math.max(0, amount - remaining);
        const finalStatus = overpayment > 0
            ? "PAID"
            : paymentStatusChoice === "PAID"
                ? "PAID"
                : paymentStatusChoice === "PARTIAL"
                    ? "PARTIAL"
                    : (amount >= remaining ? "PAID" : "PARTIAL");
        setPaymentModal(null);
        handleVerifyPayment(paymentModal.type, paymentModal.id, finalStatus, amount, pDate, selectedBankId, overpayment);
    };

    const handleReconcile = async (mutationId: string, transactionId: string) => {
        try {
            setLoading(mutationId);
            const res = await callAction("reconcileMutation", mutationId, transactionId);
            if (res.success) {
                alert("Berhasil mencocokkan mutasi bank dengan transaksi internal.");
                setSelectedMutationForMatching(null);
                router.refresh();
            } else {
                alert("Gagal mencocokkan mutasi.");
            }
        } catch (err) {
            console.error(err);
            alert("Terjadi kesalahan.");
        } finally {
            setLoading(null);
        }
    };

    const handleUnreconcile = async (mutationId: string) => {
        if (!confirm("Batal mencocokkan mutasi bank ini?")) return;
        try {
            setLoading(mutationId);
            const res = await callAction("unreconcileMutation", mutationId);
            if (res.success) {
                alert("Pencocokan mutasi bank berhasil dibatalkan.");
                router.refresh();
            } else {
                alert("Gagal membatalkan pencocokan.");
            }
        } catch (err) {
            console.error(err);
            alert("Terjadi kesalahan.");
        } finally {
            setLoading(null);
        }
    };

    const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const data = new Uint8Array(e.target?.result as ArrayBuffer);
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheetName = workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 }) as any[];

                let headerIndex = -1;
                let dateCol = -1, descCol = -1, amtCol = -1, typeCol = -1;

                // Find header row scanning first 20 rows
                for (let r = 0; r < Math.min(jsonData.length, 20); r++) {
                    const row = jsonData[r];
                    if (!Array.isArray(row)) continue;
                    const rowStr = row.map(c => String(c || "").toLowerCase());
                    
                    const dIdx = rowStr.findIndex(c => c.includes("tanggal") || c.includes("date"));
                    const descIdx = rowStr.findIndex(c => c.includes("keterangan") || c.includes("desc") || c.includes("detail") || c.includes("remark"));
                    const amtIdx = rowStr.findIndex(c => c.includes("jumlah") || c.includes("amount") || c.includes("nominal") || c.includes("value"));
                    const tIdx = rowStr.findIndex(c => c.includes("mutasi") || c.includes("tipe") || c.includes("type") || c.includes("db/cr") || c.includes("cr/db"));

                    if (dIdx !== -1 && descIdx !== -1 && amtIdx !== -1) {
                        headerIndex = r;
                        dateCol = dIdx;
                        descCol = descIdx;
                        amtCol = amtIdx;
                        typeCol = tIdx;
                        break;
                    }
                }

                if (headerIndex === -1) {
                    // Fallback
                    headerIndex = 0;
                    dateCol = 0;
                    descCol = 1;
                    amtCol = 3;
                    typeCol = 4;
                }

                const parsedRows: any[] = [];
                for (let r = headerIndex + 1; r < jsonData.length; r++) {
                    const row = jsonData[r];
                    if (!row || row.length < 3) continue;

                    let dateVal = row[dateCol];
                    let descVal = row[descCol];
                    let amtVal = row[amtCol];
                    let typeVal = typeCol !== -1 ? row[typeCol] : "";

                    if (!dateVal || !descVal || !amtVal) continue;

                    let dateObj: Date;
                    if (typeof dateVal === "number") {
                        dateObj = new Date((dateVal - (25567 + 2)) * 86400 * 1000);
                    } else {
                        const dateStr = String(dateVal).trim();
                        const parts = dateStr.split("/");
                        if (parts.length >= 2) {
                            const day = parseInt(parts[0], 10);
                            const month = parseInt(parts[1], 10) - 1;
                            const year = parts.length === 3 ? parseInt(parts[2], 10) : new Date().getFullYear();
                            dateObj = new Date(year, month, day);
                        } else {
                            dateObj = new Date(dateStr);
                        }
                    }

                    if (isNaN(dateObj.getTime())) {
                        dateObj = new Date();
                    }

                    let cleanAmt = 0;
                    if (typeof amtVal === "number") {
                        cleanAmt = amtVal;
                    } else {
                        const amtStr = String(amtVal).replace(/[^0-9.-]+/g, "");
                        cleanAmt = parseFloat(amtStr) || 0;
                    }

                    let finalType = "DB";
                    const typeStr = String(typeVal).toUpperCase();
                    if (typeStr.includes("CR") || typeStr.includes("KREDIT") || typeStr.includes("IN") || typeStr.includes("CREDIT") || typeStr.includes("K")) {
                        finalType = "CR";
                    }

                    parsedRows.push({
                        date: dateObj.toISOString(),
                        description: String(descVal).trim(),
                        amount: cleanAmt,
                        type: finalType
                    });
                }

                if (parsedRows.length === 0) {
                    alert("Tidak ada baris mutasi bank valid yang ditemukan.");
                    return;
                }

                setLoading("uploading");
                const res = await callAction("importBankMutations", selectedBank, parsedRows);
                if (res.success) {
                    alert(`Berhasil mengimpor ${res.importedCount} baris mutasi bank (${res.skippedCount} dilewati karena duplikat).`);
                    router.refresh();
                } else {
                    alert("Gagal mengimpor mutasi bank.");
                }
            } catch (err) {
                console.error(err);
                alert("Gagal membaca file statement.");
            } finally {
                setLoading(null);
            }
        };
        reader.readAsArrayBuffer(file);
    };

    const handleQuickRecord = (mutation: any) => {
        const matchedAccount = accounts.find((a: any) => 
            a.name.toUpperCase().includes(selectedBank.toUpperCase())
        );

        setEditingTransaction({
            transactionType: mutation.type === "CR" ? "RECEIPT" : "PAYMENT",
            bank: matchedAccount ? matchedAccount.name : "",
            date: mutation.date ? mutation.date.split("T")[0] : new Date().toISOString().split("T")[0],
            description: mutation.description,
            amount: mutation.amount,
            journals: matchedAccount ? [{
                accountId: matchedAccount.id,
                account: {
                    id: matchedAccount.id,
                    code: matchedAccount.code,
                    name: matchedAccount.name
                }
            }] : []
        });
        setShowModal(true);
    };

    const handleDelete = async (id: string, isManual: boolean) => {
        const msg = isManual ? "Hapus entry jurnal manual ini?" : "Hapus transaksi ini? Seluruh jurnal terkait akan dihapus.";
        if (!confirm(msg)) return;
        try {
            if (isManual) await callAction("deleteJournalEntry", id);
            else await callAction("deleteFinanceTransaction", id);
            alert("Berhasil dihapus");
            router.refresh();
        } catch (e) {
            alert("Gagal menghapus.");
        }

    };

    const filteredLedger = ledger.filter(tx =>
        ((tx.description || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (tx.account?.name || "").toLowerCase().includes(searchTerm.toLowerCase())) &&
        matchesDateFilter(tx.date)
    );

    const filteredPurchases = pendingPurchases.filter(p =>
        ((p.receiptNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.receivedFrom || "").toLowerCase().includes(searchTerm.toLowerCase())) &&
        matchesDateFilter(p.date)
    );

    const filteredSales = pendingSales.filter(s =>
        ((s.deliveryNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (s.buyerName || "").toLowerCase().includes(searchTerm.toLowerCase())) &&
        matchesDateFilter(s.date)
    );

    const filteredReturns = pendingReturns.filter(r =>
        r.returnNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        r.receipt?.receivedFrom.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const filteredSalesReturns = pendingSalesReturns.filter(r =>
        r.returnNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        r.delivery?.buyerName.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const filteredSettledPurchases = (settledPurchases || []).filter(p => {
        const matchesSearch = (p.receiptNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
            (p.receivedFrom || "").toLowerCase().includes(searchTerm.toLowerCase());
        
        if (apHistoryMonth === "ALL") return matchesSearch;
        const pDate = p.updatedAt ? new Date(p.updatedAt) : null;
        return matchesSearch && pDate && (pDate.getMonth() + 1).toString() === apHistoryMonth;
    });

    const filteredSettledSales = (settledSales || []).filter(s => {
        const matchesSearch = (s.deliveryNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
            (s.buyerName || "").toLowerCase().includes(searchTerm.toLowerCase());
        
        if (arHistoryMonth === "ALL") return matchesSearch;
        const sDate = s.updatedAt ? new Date(s.updatedAt) : null;
        return matchesSearch && sDate && (sDate.getMonth() + 1).toString() === arHistoryMonth;
    });

    const filteredOverpayments = useMemo(() => {
        return (overpayments || []).filter((op: any) => {
            if (overpaymentFilter !== "ALL" && op.type !== overpaymentFilter) return false;
            if (!matchesDateFilter(op.postingDate || op.updatedAt || op.date)) return false;
            if (searchTerm.trim()) {
                const q = searchTerm.toLowerCase();
                const matchRef = (op.ref || "").toLowerCase().includes(q);
                const matchPartner = (op.partner || "").toLowerCase().includes(q);
                const matchBank = (op.bankAccount || "").toLowerCase().includes(q);
                if (!matchRef && !matchPartner && !matchBank) return false;
            }
            return true;
        });
    }, [overpayments, overpaymentFilter, searchTerm, filterDay, filterMonth, filterYear]);

    const totalOverpaymentAR = useMemo(() => (overpayments || []).filter((o: any) => o.type === "SALE").reduce((s: number, o: any) => s + Number(o.overpayment || 0), 0), [overpayments]);
    const totalOverpaymentAP = useMemo(() => (overpayments || []).filter((o: any) => o.type === "PURCHASE").reduce((s: number, o: any) => s + Number(o.overpayment || 0), 0), [overpayments]);

    const handleExportOverpayments = () => {
        if (!filteredOverpayments || filteredOverpayments.length === 0) {
            alert("Tidak ada data kelebihan bayar untuk di-export.");
            return;
        }

        const buildRows = (list: any[]) => {
            const rows = list.map((op: any, idx: number) => ({
                'No': idx + 1,
                'Posting Date': (op.postingDate || op.updatedAt || op.date) ? format(new Date(op.postingDate || op.updatedAt || op.date), "dd/MM/yyyy") : "-",
                'Tgl Faktur / LPB': op.date ? format(new Date(op.date), "dd/MM/yyyy") : "-",
                'Akun Bank / Kas': op.bankAccount || "-",
                'Kategori': op.type === "SALE" ? "Pelanggan (AR)" : "Supplier (AP)",
                'Akun Deposit': op.type === "SALE" ? "205 - Kelebihan Bayar Pelanggan" : "111 - Kelebihan Bayar Supplier",
                'Nama Mitra': op.partner || "-",
                'No. Invoice / LPB': op.ref || "-",
                'Total Tagihan': Math.round(Number(op.grandTotal || 0)),
                'Total Dibayar': Math.round(Number(op.paidAmount || 0)),
                'Kelebihan Bayar': Math.round(Number(op.overpayment || 0)),
            }));
            rows.push({
                'No': '' as any,
                'Posting Date': '',
                'Tgl Faktur / LPB': '',
                'Akun Bank / Kas': '',
                'Kategori': 'TOTAL',
                'Akun Deposit': '',
                'Nama Mitra': `${list.length} Dokumen`,
                'No. Invoice / LPB': '',
                'Total Tagihan': list.reduce((s, o) => s + Math.round(Number(o.grandTotal || 0)), 0),
                'Total Dibayar': list.reduce((s, o) => s + Math.round(Number(o.paidAmount || 0)), 0),
                'Kelebihan Bayar': list.reduce((s, o) => s + Math.round(Number(o.overpayment || 0)), 0),
            });
            return rows;
        };

        // Group summary by Partner + Type
        const partnerMap = new Map<string, { type: string; partner: string; count: number; grandTotal: number; paidAmount: number; overpayment: number; banks: Set<string>; latestPostingDate: string | null }>();
        filteredOverpayments.forEach((op: any) => {
            const key = `${op.type}__${(op.partner || "-").trim().toUpperCase()}`;
            const cur = partnerMap.get(key) || {
                type: op.type,
                partner: op.partner || "-",
                count: 0,
                grandTotal: 0,
                paidAmount: 0,
                overpayment: 0,
                banks: new Set<string>(),
                latestPostingDate: null
            };
            cur.count += 1;
            cur.grandTotal += Math.round(Number(op.grandTotal || 0));
            cur.paidAmount += Math.round(Number(op.paidAmount || 0));
            cur.overpayment += Math.round(Number(op.overpayment || 0));
            if (op.bankAccount && op.bankAccount !== "-") cur.banks.add(op.bankAccount);
            const pDate = op.postingDate || op.updatedAt || op.date;
            if (pDate && (!cur.latestPostingDate || new Date(pDate).getTime() > new Date(cur.latestPostingDate).getTime())) {
                cur.latestPostingDate = pDate;
            }
            partnerMap.set(key, cur);
        });

        const summaryList = Array.from(partnerMap.values()).sort((a, b) => b.overpayment - a.overpayment);
        const summaryRows = summaryList.map((s, idx) => ({
            'No': idx + 1,
            'Kategori': s.type === "SALE" ? "Pelanggan (AR)" : "Supplier (AP)",
            'Nama Mitra': s.partner,
            'Akun Bank / Kas': s.banks.size > 0 ? Array.from(s.banks).join(", ") : "-",
            'Posting Date Terakhir': s.latestPostingDate ? format(new Date(s.latestPostingDate), "dd/MM/yyyy") : "-",
            'Jumlah Dokumen': s.count,
            'Total Tagihan': s.grandTotal,
            'Total Dibayar': s.paidAmount,
            'Total Kelebihan Bayar': s.overpayment,
        }));
        summaryRows.push({
            'No': '' as any,
            'Kategori': 'GRAND TOTAL',
            'Nama Mitra': `${summaryList.length} Mitra`,
            'Akun Bank / Kas': '',
            'Posting Date Terakhir': '',
            'Jumlah Dokumen': summaryList.reduce((acc, s) => acc + s.count, 0),
            'Total Tagihan': summaryList.reduce((acc, s) => acc + s.grandTotal, 0),
            'Total Dibayar': summaryList.reduce((acc, s) => acc + s.paidAmount, 0),
            'Total Kelebihan Bayar': summaryList.reduce((acc, s) => acc + s.overpayment, 0),
        });

        const arList = filteredOverpayments.filter((o: any) => o.type === "SALE");
        const apList = filteredOverpayments.filter((o: any) => o.type === "PURCHASE");

        const sheets: { name: string; data: any[] }[] = [
            { name: "Ringkasan Per Mitra", data: summaryRows },
            { name: "Detail Semua", data: buildRows(filteredOverpayments) },
        ];
        if (arList.length > 0) sheets.push({ name: "Pelanggan (AR)", data: buildRows(arList) });
        if (apList.length > 0) sheets.push({ name: "Supplier (AP)", data: buildRows(apList) });

        const filterSuffix = overpaymentFilter === "SALE" ? "_Pelanggan_AR" : overpaymentFilter === "PURCHASE" ? "_Supplier_AP" : "";
        exportMultiSheetToExcel(sheets, `Laporan_Kelebihan_Bayar${filterSuffix}`);
    };

    const handleExport = () => {
        if (activeTab === "overpayments") {
            handleExportOverpayments();
            return;
        }
        if (activeTab === "ledger") {
            const data = filteredLedger.map(tx => ({
                'Bulan': format(new Date(tx.date), "MMMM yyyy"),
                'Tanggal': format(new Date(tx.date), "dd/MM/yyyy"),
                'Kas/Bank': tx.transaction?.bank || 'Kas/Bank',
                'Deskripsi': tx.description,
                'Referensi/No. Bukti': tx.transaction?.referenceNumber || '-',
                'Akun GL': tx.account?.name,
                'Tipe': tx.type,
                'Nominal': Number(tx.amount),
                'Operator': tx.transaction?.createdBy?.name || tx.createdBy?.name || 'System'
            }));
            exportToExcel(data, `Laporan_Buku_Besar_${format(new Date(), "yyyyMMdd")}`, 'Ledger');
        } else if (activeTab === "ap") {
            const data = filteredPurchases.flatMap(p => {
                const roundNormal = (val: number) => Math.round(val);
                const printedTotal = roundNormal(Number(p.grandTotal || 0));
                const printedPaid = roundNormal(Number(p.paidAmount || 0));
                
                if (!p.items || p.items.length === 0) {
                    return [{
                        'Bulan': format(new Date(p.date || p.createdAt), "MMMM yyyy"),
                        'Tanggal Terima': format(new Date(p.date || p.createdAt), "dd/MM/yyyy"),
                        'No. Terima (LPB)': p.receiptNumber,
                        'No. Invoice Vendor': p.formNumber || '-',
                        'Supplier': p.receivedFrom,
                        'No. Faktur Pajak': p.taxInvoiceNumber || '-',
                        'Total Tagihan (Faktur)': printedTotal,
                        'Sudah Dibayar (Faktur)': printedPaid,
                        'Sisa Hutang (Faktur)': (printedTotal - printedPaid),
                        'Detail Pembayaran': getPaymentDetails(p.receiptNumber, p.formNumber),
                        'Status': p.paymentStatus === 'PAID' ? 'DONE' : p.paymentStatus,
                        'Sales Person Vendor': p.salesPerson || '-',
                        'Gudang': p.warehouse?.name || '-',
                        'Nama Barang': '-',
                        'Qty': 0,
                        'Satuan': '-'
                    }];
                }

                return p.items.map((i: any, idx: number) => ({
                    'Bulan': format(new Date(p.date || p.createdAt), "MMMM yyyy"),
                    'Tanggal Terima': format(new Date(p.date || p.createdAt), "dd/MM/yyyy"),
                    'No. Terima (LPB)': p.receiptNumber,
                    'No. Invoice Vendor': p.formNumber || '-',
                    'Supplier': p.receivedFrom,
                    'No. Faktur Pajak': p.taxInvoiceNumber || '-',
                    'Total Tagihan (Faktur)': idx === 0 ? printedTotal : 0,
                    'Sudah Dibayar (Faktur)': idx === 0 ? printedPaid : 0,
                    'Sisa Hutang (Faktur)': idx === 0 ? (printedTotal - printedPaid) : 0,
                    'Detail Pembayaran': idx === 0 ? getPaymentDetails(p.receiptNumber, p.formNumber) : '-',
                    'Status': p.paymentStatus === 'PAID' ? 'DONE' : p.paymentStatus,
                    'Sales Person Vendor': p.salesPerson || '-',
                    'Gudang': p.warehouse?.name || '-',
                    'Nama Barang': i.product?.name || 'Unknown',
                    'Qty': i.quantity || 0,
                    'Satuan': i.uom || i.product?.uom || 'PCS'
                }));
            });
            exportToExcel(data, `Laporan_Hutang_Dagang_Kompleks_${format(new Date(), "yyyyMMdd")}`, 'AP');
        } else if (activeTab === "ar") {
            const data = filteredSales.flatMap(s => {
                const roundNormal = (val: number) => Math.round(val);
                const printedTotal = roundNormal(Number(s.grandTotal || 0));
                const printedPaid = roundNormal(Number(s.paidAmount || 0));
                const remaining = printedTotal - printedPaid;
                const agingDays = Math.floor((new Date().getTime() - new Date(s.date || s.createdAt).getTime()) / (1000 * 3600 * 24));
                
                if (!s.items || s.items.length === 0) {
                    return [{
                        'Bulan': format(new Date(s.date || s.createdAt), "MMMM yyyy"),
                        'Tanggal SO': s.order?.date ? format(new Date(s.order.date), "dd/MM/yyyy") : '-',
                        'Tanggal SJ': format(new Date(s.date || s.createdAt), "dd/MM/yyyy"),
                        'No. SJ': s.deliveryNumber,
                        'PO BUYER': s.poNumber || '-',
                        'Pelanggan': s.buyerName,
                        'Sales Person': s.salesPerson || '-',
                        'Total Tagihan (Faktur)': printedTotal,
                        'Sudah Dibayar (Faktur)': printedPaid,
                        'Sisa Piutang (Faktur)': remaining,
                        'Detail Pembayaran': getPaymentDetails(s.deliveryNumber, s.realDeliveryNumber || s.invoiceNumber),
                        'Status': s.paymentStatus === 'PAID' ? 'DONE' : s.paymentStatus,
                        'Umur Piutang (Hari)': agingDays > 0 ? agingDays : 0,
                        'Gudang Asal': s.warehouse?.name || '-',
                        'Nama Barang': '-',
                        'Qty': 0,
                        'Satuan': '-'
                    }];
                }

                return s.items.map((i: any, idx: number) => ({
                    'Bulan': format(new Date(s.date || s.createdAt), "MMMM yyyy"),
                    'Tanggal SO': s.order?.date ? format(new Date(s.order.date), "dd/MM/yyyy") : '-',
                    'Tanggal SJ': format(new Date(s.date || s.createdAt), "dd/MM/yyyy"),
                    'No. SJ': s.deliveryNumber,
                    'PO BUYER': s.poNumber || '-',
                    'Pelanggan': s.buyerName,
                    'Sales Person': s.salesPerson || '-',
                    'Total Tagihan (Faktur)': idx === 0 ? printedTotal : 0,
                    'Sudah Dibayar (Faktur)': idx === 0 ? printedPaid : 0,
                    'Sisa Piutang (Faktur)': idx === 0 ? remaining : 0,
                    'Detail Pembayaran': idx === 0 ? getPaymentDetails(s.deliveryNumber, s.realDeliveryNumber || s.invoiceNumber) : '-',
                    'Status': s.paymentStatus === 'PAID' ? 'DONE' : s.paymentStatus,
                    'Umur Piutang (Hari)': agingDays > 0 ? agingDays : 0,
                    'Gudang Asal': s.warehouse?.name || '-',
                    'Nama Barang': i.product?.name || 'Unknown',
                    'Qty': i.quantity || 0,
                    'Satuan': i.uom || i.product?.uom || 'PCS'
                }));
            });
            exportToExcel(data, `Laporan_Piutang_Dagang_Kompleks_${format(new Date(), "yyyyMMdd")}`, 'AR');
        } else if (activeTab === "checker") {
            const data = unverifiedReceipts.flatMap(r => {
                const items = r.items || [];
                if (items.length === 0) {
                    return [{
                        'Bulan': format(new Date(r.createdAt), "MMMM yyyy"),
                        'Tanggal': format(new Date(r.createdAt), "dd/MM/yyyy"),
                        'No. Terima (LPB)': r.receiptNumber,
                        'Supplier': r.receivedFrom,
                        'Gudang': r.warehouse?.name || '-',
                        'SKU': '-',
                        'Nama Barang': '-',
                        'Qty': 0,
                        'Satuan': '-',
                        'Harga Satuan (HPP)': 0,
                        'Total Nilai': Number(r.grandTotal || 0),
                        'Status': r.isVerified ? 'VERIFIED' : 'PENDING CHECK'
                    }];
                }
                return items.map((i: any) => ({
                    'Bulan': format(new Date(r.createdAt), "MMMM yyyy"),
                    'Tanggal': format(new Date(r.createdAt), "dd/MM/yyyy"),
                    'No. Terima (LPB)': r.receiptNumber,
                    'Supplier': r.receivedFrom,
                    'Gudang': r.warehouse?.name || '-',
                    'SKU': i.product?.sku || '-',
                    'Nama Barang': i.product?.name || 'Unknown',
                    'Qty': i.quantity || 0,
                    'Satuan': i.uom || i.product?.uom || 'PCS',
                    'Harga Satuan (HPP)': Number(i.purchasePrice || 0),
                    'Total Nilai': Number(i.quantity || 0) * Number(i.purchasePrice || 0),
                    'Status': r.isVerified ? 'VERIFIED' : 'PENDING CHECK'
                }));
            });
            exportToExcel(data, 'Laporan_Penerimaan_Pending_Gudang', 'Pending');
        } else if (activeTab === "purchase_requests") {
            const data: any[] = [];
            let idx = 0;
            pendingPurchaseRequests.forEach(r => {
                if (!r.items || r.items.length === 0) {
                    idx++;
                    data.push({
                        'NO': idx,
                        'No. Pengajuan': r.number,
                        'Tanggal': format(new Date(r.date || r.createdAt), "dd/MM/yyyy HH:mm"),
                        'Pemohon': r.requestedBy?.name || "-",
                        'Tipe': r.category || "PEMBELIAN",
                        'Status': r.status,
                        'Catatan': r.notes || "-",
                        'Deskripsi Barang / Kebutuhan': "-",
                        'Qty': 0,
                        'Estimasi Harga': 0,
                        'Total Estimasi': 0
                    });
                } else {
                    r.items.forEach((i: any) => {
                        idx++;
                        data.push({
                            'NO': idx,
                            'No. Pengajuan': r.number,
                            'Tanggal': format(new Date(r.date || r.createdAt), "dd/MM/yyyy HH:mm"),
                            'Pemohon': r.requestedBy?.name || "-",
                            'Tipe': r.category || "PEMBELIAN",
                            'Status': r.status,
                            'Catatan': r.notes || "-",
                            'Deskripsi Barang / Kebutuhan': i.itemName,
                            'Qty': i.quantity,
                            'Estimasi Harga': formatCurrency(i.estimatedPrice ? Number(i.estimatedPrice) : 0),
                            'Total Estimasi': formatCurrency(i.quantity * (i.estimatedPrice ? Number(i.estimatedPrice) : 0))
                        });
                    });
                }
            });
            exportToExcel(data, 'Laporan_Pengajuan_Finance', 'Pengajuan');
        } else if (activeTab === "history") {
            const wb = XLSX.utils.book_new();
            
            // Invoices settled (History)
            const settlementData = [
                ...filteredSettledSales.map(s => ({
                    'Tanggal Lunas': format(new Date(s.updatedAt), "dd/MM/yyyy"),
                    'Tipe': 'AR (PELUNASAN PIUTANG)',
                    'Entity': s.buyerName,
                    'Ref Number': s.deliveryNumber,
                    'Nominal': Number(s.total),
                    'Detail Pembayaran': getPaymentDetails(s.deliveryNumber, s.realDeliveryNumber || s.invoiceNumber),
                    'Status': 'PAID'
                })),
                ...filteredSettledPurchases.map(p => ({
                    'Tanggal Lunas': format(new Date(p.updatedAt), "dd/MM/yyyy"),
                    'Tipe': 'AP (PEMBAYARAN HUTANG)',
                    'Entity': p.receivedFrom,
                    'Ref Number': p.receiptNumber,
                    'Nominal': Number(p.total),
                    'Detail Pembayaran': getPaymentDetails(p.receiptNumber, p.formNumber),
                    'Status': 'PAID'
                }))
            ];
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(settlementData), 'Settlements');

            // Operational transactions
            const operationalData = (transactions || []).map(tx => ({
                'Tanggal': format(new Date(tx.date), "dd/MM/yyyy"),
                'Deskripsi': tx.description,
                'Ref': tx.referenceNumber || '-',
                'Tipe': tx.transactionType,
                'Nominal': Number(tx.amount),
                'User': tx.createdBy?.name || '-'
            }));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(operationalData), 'Operational');

            XLSX.writeFile(wb, `Laporan_Riwayat_Keuangan_${format(new Date(), "yyyyMMdd")}.xlsx`);
        }
    };

    const handleExportCortex = async () => {
        if (activeTab !== "ar") return;
        try {
            const xml = await callAction("getCortexXmlContent");
            const blob = new Blob([xml], { type: "application/xml" });

            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `Cortex_Sales_Export_${format(new Date(), "yyyyMMdd_HHmm")}.xml`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (error) {
            console.error("Failed to generate Cortex XML:", error);
            alert("Gagal melakukan export XML Cortex.");
        }
    };

    const handleVerifyReturn = async (id: string, vendorName: string) => {
        if (!confirm(`Verifikasi retur ini? Saldo Hutang (AP) ke ${vendorName} akan otomatis dikurangi!`)) return;
        setLoading(id);
        try {
            await callAction("verifyPurchaseReturn", id);
            alert("Retur berhasil diverifikasi, hutang vendor berkurang.");
            router.refresh();
        } catch (e: any) {
            alert(e.message || "Gagal memverifikasi retur.");
        } finally {

            setLoading(null);
        }
    };

    const handleVerifySalesReturn = async (id: string, buyerName: string) => {
        if (!confirm(`Verifikasi retur penjualan ini? Saldo Piutang (AR) dari ${buyerName} akan otomatis dikurangi!`)) return;
        setLoading(id);
        try {
            await callAction("verifySalesReturn", id);
            alert("Retur berhasil diverifikasi, piutang buyer berkurang.");
            router.refresh();
        } catch (e: any) {
            alert(e.message || "Gagal memverifikasi retur penjualan.");
        } finally {

            setLoading(null);
        }
    };

    const handleVerifyPurchaseRequest = async (id: string, reqNumber: string) => {
        if (!confirm(`Verifikasi pengajuan ${reqNumber}? Saldo Kas/Bank BCA dan Biaya Operasional akan dicatat otomatis.`)) return;
        setLoading(id);
        try {
            await callAction("updatePurchaseRequestStatus", id, "VERIFIED_BY_FINANCE");
            alert("Pengajuan berhasil diverifikasi.");
            router.refresh();
        } catch (e: any) {
            alert(e.message || "Gagal memverifikasi pengajuan.");
        } finally {

            setLoading(null);
        }
    };

    const filteredPurchaseRequests = pendingPurchaseRequests.filter(r =>
        r.number.toLowerCase().includes(searchTerm.toLowerCase()) ||
        r.requestedBy?.name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const handlePreview = () => {
        if (activeTab === "ledger") {
            const data = filteredLedger.map(tx => ({
                'Tanggal': format(new Date(tx.date), "dd/MM/yyyy"),
                'Deskripsi': tx.description,
                'Ref': tx.transaction?.referenceNumber || '-',
                'Akun': tx.account?.name,
                'Tipe': tx.type,
                'Nominal': Number(tx.amount)
            }));
            setPreviewData(data);
            setPreviewTitle("Laporan Jurnal Keuangan (Ledger)");
        } else if (activeTab === "ap") {
            const data = filteredPurchases.map(p => ({
                'Tanggal': format(new Date(p.createdAt), "dd/MM/yyyy"),
                'No. Terima': p.receiptNumber,
                'Supplier': p.receivedFrom,
                'Total': Number(p.total),
                'Status': p.paymentStatus === 'PAID' ? 'DONE' : p.paymentStatus,
                'Gudang': p.isVerified ? 'VERIFIED' : 'PENDING'
            }));
            setPreviewData(data);
            setPreviewTitle("Buku Pembantu Hutang (AP)");
        } else if (activeTab === "ar") {
            const data = filteredSales.map(s => ({
                'Tanggal': format(new Date(s.createdAt), "dd/MM/yyyy"),
                'No. SJ': s.deliveryNumber,
                'Pelanggan': s.buyerName,
                'Total': Number(s.total),
                'Status': s.paymentStatus === 'PAID' ? 'DONE' : s.paymentStatus
            }));
            setPreviewData(data);
            setPreviewTitle("Buku Pembantu Piutang (AR)");
        } else if (activeTab === "overpayments") {
            const data = filteredOverpayments.map((op: any) => ({
                'Posting Date': (op.postingDate || op.updatedAt || op.date) ? format(new Date(op.postingDate || op.updatedAt || op.date), "dd/MM/yyyy") : "-",
                'Akun Bank / Kas': op.bankAccount || "-",
                'Kategori': op.type === "SALE" ? "Pelanggan (AR)" : "Supplier (AP)",
                'Mitra': op.partner || "-",
                'No. Ref': op.ref || "-",
                'Total Tagihan': Math.round(Number(op.grandTotal || 0)),
                'Total Dibayar': Math.round(Number(op.paidAmount || 0)),
                'Kelebihan Bayar': Math.round(Number(op.overpayment || 0)),
            }));
            setPreviewData(data);
            setPreviewTitle("Laporan Data Kelebihan Bayar (Deposit AR & AP)");
        } else if (activeTab === "checker") {
            const data = unverifiedReceipts.map(r => ({
                'Tanggal': format(new Date(r.createdAt), "dd/MM/yyyy"),
                'No. Terima': r.receiptNumber,
                'Supplier': r.receivedFrom,
                'Gudang': r.warehouse?.name,
                'Item Count': r.items.length
            }));
            setPreviewData(data);
            setPreviewTitle("Daftar Penerimaan Menunggu Checker");
        }
        setShowPreview(true);
    };

    // Calculate outstanding from documents (LPB/SD) instead of Ledger for better accuracy
    const totalHutang = pendingPurchases.reduce((acc: number, p: any) => acc + (Number(p.grandTotal) - Number(p.paidAmount || 0)), 0);
    const totalPiutang = pendingSales.reduce((acc: number, s: any) => acc + (Number(s.grandTotal) - Number(s.paidAmount || 0)), 0);

    // --- Chart Data Processing ---
    const reversedMonthlyStats = [...(monthlyStats || [])].reverse();

    const currentMonth = new Date().getMonth();
    const currentYear = new Date().getFullYear();
    const currentMonthExpenses = (transactions || []).filter((tx: any) => {
        const txDate = new Date(tx.date);
        return txDate.getMonth() === currentMonth && txDate.getFullYear() === currentYear && (tx.transactionType === 'EXPENSE' || tx.amount < 0);
    });

    const expenseCategories = currentMonthExpenses.reduce((acc: any, tx: any) => {
        const cat = tx.category || tx.transactionType || 'Lainnya';
        acc[cat] = (acc[cat] || 0) + Math.abs(Number(tx.amount || 0));
        return acc;
    }, {});

    const topExpenses = Object.entries(expenseCategories)
        .map(([name, value]) => ({ name, value: Number(value) }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 5);

    const PIE_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6'];

    const cashFlowData = [
        { name: 'Uang Masuk', value: currentMonthPaidAR + (transactions || []).filter((tx: any) => new Date(tx.date).getMonth() === currentMonth && new Date(tx.date).getFullYear() === currentYear && tx.transactionType === 'INCOME').reduce((sum: number, tx: any) => sum + Number(tx.amount || 0), 0), fill: '#10b981' },
        { name: 'Uang Keluar', value: currentMonthPaidAP + currentMonthExpenses.reduce((sum: number, tx: any) => sum + Math.abs(Number(tx.amount || 0)), 0), fill: '#ef4444' }
    ];
    // -----------------------------

    // --- PAJAK & E-FAKTUR ---
    const ppnKeluaran = [...settledSales, ...pendingSales].reduce((sum: number, sale: any) => {
        const d = sale.taxInvoiceDate ? new Date(sale.taxInvoiceDate) : new Date(sale.date || sale.createdAt);
        if (d.getMonth() === currentMonth && d.getFullYear() === currentYear && Number(sale.taxAmount || 0) > 0) {
            return sum + Number(sale.taxAmount);
        }
        return sum;
    }, 0);

    const ppnMasukan = [...settledPurchases, ...pendingPurchases].reduce((sum: number, purchase: any) => {
        const d = purchase.taxInvoiceDate ? new Date(purchase.taxInvoiceDate) : new Date(purchase.date || purchase.createdAt);
        if (d.getMonth() === currentMonth && d.getFullYear() === currentYear && Number(purchase.taxAmount || 0) > 0 && purchase.isTaxCreditable !== false) {
            return sum + Number(purchase.taxAmount);
        }
        return sum;
    }, 0);

    const kurangLebihBayar = ppnKeluaran - ppnMasukan;
    // -----------------------------
    return (
        <div className="space-y-8 pb-16 animate-fade-up">
            {/* Header Section */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 px-2 py-4 bg-gradient-to-r from-slate-900/5 to-transparent rounded-3xl border border-slate-100">
                <div className="flex items-center gap-4">
                    <div className="p-3 bg-slate-950 text-white rounded-2xl shadow-xl shadow-slate-950/10">
                        <Banknote className="h-6 w-6 text-primary-foreground" />
                    </div>
                    <div>
                        <h2 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 uppercase">
                            Capital & Treasury
                        </h2>
                        <p className="text-slate-500 font-bold text-[10px] md:text-xs tracking-wider uppercase opacity-70">Financial oversight and ledger control</p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                    <button
                        onClick={handlePreview}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs uppercase tracking-wider transition-all"
                        title="Preview Report"
                    >
                        <Eye className="h-4 w-4 text-slate-500" />
                        <span>Preview</span>
                    </button>
                    <button
                        onClick={handleExport}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200/50 text-emerald-800 font-bold text-xs uppercase tracking-wider transition-all shadow-sm"
                    >
                        <Download className="h-4 w-4 text-emerald-600" />
                        <span>Export</span>
                    </button>
                    <button
                        onClick={() => router.push("/finance/aging")}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 font-semibold text-xs uppercase tracking-wider transition-all"
                    >
                        <Clock className="h-4 w-4 text-blue-600" />
                        <span>Aging Report</span>
                    </button>
                    <button
                        onClick={() => router.push("/finance/approval-history")}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-800 font-semibold text-xs uppercase tracking-wider transition-all"
                    >
                        <CheckCircle2 className="h-4 w-4 text-purple-600" />
                        <span>Riwayat Approval</span>
                    </button>
                    {activeTab === "ar" && (
                        <button
                            onClick={handleExportCortex}
                            className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-800 font-semibold text-xs uppercase tracking-wider transition-all"
                        >
                            <FileCode2 className="h-4 w-4 text-orange-600" />
                            <span>Cortex CSV</span>
                        </button>
                    )}
                    <button
                        onClick={() => { setEditingTransaction(null); setShowModal(true); }}
                        className="flex-1 sm:flex-initial bg-slate-900 text-white px-6 py-3 rounded-2xl flex items-center justify-center gap-2 hover:bg-slate-800 transition-all font-bold shadow-lg shadow-slate-900/10 hover:shadow-slate-900/20 active:scale-98 group text-xs uppercase tracking-wider"
                    >
                        <Plus className="h-4 w-4 text-emerald-400 group-hover:rotate-90 transition-transform duration-300" />
                        <span>New Entry</span>
                    </button>
                </div>
            </div>

            {/* Quick Stats Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                {/* Stat 1: AP */}
                <div className="p-6 rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-rose-50/10 shadow-sm hover:shadow-xl hover:-translate-y-1 hover:border-rose-200 transition-all duration-300 relative overflow-hidden group flex flex-col justify-between">
                    <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:scale-110 transition-transform text-rose-500">
                        <ArrowDownCircle className="h-16 w-16" />
                    </div>
                    <div className="relative z-10 space-y-4">
                        <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Outstanding AP (Hutang)</p>
                            <h3 className="text-2xl font-mono font-black text-rose-600 tracking-tighter">{formatCurrency(totalHutang)}</h3>
                        </div>
                        <div className="space-y-2">
                            <div className="flex items-center justify-between p-2.5 bg-amber-500/10 rounded-2xl border border-amber-500/10">
                                <div className="flex items-center gap-1.5">
                                    <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                                    <span className="text-[9px] font-black text-amber-900 uppercase">Jatuh Tempo (14hr+)</span>
                                </div>
                                <span className="text-[10px] font-mono font-black text-amber-700">{formatCurrency(dueSoonAP)}</span>
                            </div>
                            <div className="flex items-center justify-between px-2 pt-2 border-t border-slate-100">
                                <span className="text-[9px] font-black text-slate-400 uppercase">Paid this month ({format(new Date(), "MMM")})</span>
                                <span className="text-[10px] font-mono font-black text-slate-500">{formatCurrency(currentMonthPaidAP)}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Stat 2: AR */}
                <div className="p-6 rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-emerald-50/10 shadow-sm hover:shadow-xl hover:-translate-y-1 hover:border-emerald-200 transition-all duration-300 relative overflow-hidden group flex flex-col justify-between">
                    <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:scale-110 transition-transform text-emerald-500">
                        <ArrowUpCircle className="h-16 w-16" />
                    </div>
                    <div className="relative z-10 space-y-4">
                        <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Outstanding AR (Piutang)</p>
                            <h3 className="text-2xl font-mono font-black text-emerald-600 tracking-tighter">{formatCurrency(totalPiutang)}</h3>
                        </div>
                        <div className="space-y-2">
                            <div className="flex items-center justify-between p-2.5 bg-rose-500/10 rounded-2xl border border-rose-500/10">
                                <div className="flex items-center gap-1.5">
                                    <Clock className="h-3.5 w-3.5 text-rose-600" />
                                    <span className="text-[9px] font-black text-rose-900 uppercase tracking-tight">Overdue (30hr+)</span>
                                </div>
                                <span className="text-[10px] font-mono font-black text-rose-700">{formatCurrency(overdueAR)}</span>
                            </div>
                            <div className="flex items-center justify-between px-2 pt-2 border-t border-slate-100">
                                <span className="text-[9px] font-black text-slate-400 uppercase">Collected this month ({format(new Date(), "MMM")})</span>
                                <span className="text-[10px] font-mono font-black text-slate-500">{formatCurrency(currentMonthPaidAR)}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Stat 3: Logistics Pendings */}
                <div className="p-6 rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-blue-50/10 shadow-sm hover:shadow-xl hover:-translate-y-1 hover:border-blue-200 transition-all duration-300 relative overflow-hidden group flex flex-col justify-between">
                    <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:scale-110 transition-transform text-blue-500">
                        <FileText className="h-16 w-16" />
                    </div>
                    <div className="relative z-10 space-y-4">
                        <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Logistics Pendings</p>
                            <h3 className="text-2xl font-black text-blue-600 tracking-tighter">
                                <span className="font-mono">{unverifiedReceipts.length}</span> <span className="text-xs text-slate-400 font-black ml-1">Receipts</span>
                            </h3>
                        </div>
                        <div className="pt-4 border-t border-slate-100 flex items-center gap-2 cursor-pointer hover:text-blue-700 transition-colors" onClick={() => setActiveTab("checker")}>
                            <span className="text-[10px] font-black text-blue-500 uppercase tracking-widest">Verify Goods Receipt</span>
                        </div>
                    </div>
                </div>

                {/* Stat 4: Pengajuan */}
                <div className="p-6 rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-amber-50/10 shadow-sm hover:shadow-xl hover:-translate-y-1 hover:border-amber-200 transition-all duration-300 relative overflow-hidden group flex flex-col justify-between">
                    <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:scale-110 transition-transform text-amber-500">
                        <ShoppingCart className="h-16 w-16" />
                    </div>
                    <div className="relative z-10 space-y-4">
                        <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Pengajuan (Draft)</p>
                            <h3 className="text-2xl font-black text-amber-600 tracking-tighter">
                                <span className="font-mono">{pendingPurchaseRequests.length}</span> <span className="text-xs text-slate-400 font-black ml-1">Docs</span>
                            </h3>
                        </div>
                        <div className="pt-4 border-t border-slate-100 flex items-center gap-2 cursor-pointer hover:text-amber-700 transition-colors" onClick={() => setActiveTab("purchase_requests")}>
                            <span className="text-[10px] font-black text-amber-500 uppercase tracking-widest">Open Approvals</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Content Area */}
            <div className="space-y-6">
            {/* Interactive Charts Area */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Chart 1: 12-Month Trend (Area Chart) */}
                <div className="lg:col-span-2 erp-card p-6 bg-slate-900 text-white relative overflow-hidden group border-none shadow-2xl shadow-slate-200">
                    <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_50%,rgba(59,130,246,0.1),transparent_70%)]" />
                    <div className="relative z-10 h-full flex flex-col">
                        <div className="flex items-center justify-between mb-6">
                            <div>
                                <h2 className="text-sm font-black uppercase tracking-[0.2em] text-slate-400">Trend Penyelesaian Keuangan</h2>
                                <p className="text-[10px] font-bold text-slate-500 uppercase mt-1 tracking-widest">Pendapatan vs Pengeluaran (6 Bulan Terakhir)</p>
                            </div>
                            <div className="h-10 w-10 rounded-xl bg-slate-800 flex items-center justify-center">
                                <BarChart3 className="h-5 w-5 text-blue-400" />
                            </div>
                        </div>
                        <div className="flex-1 min-h-[250px] w-full">
                            {isClient ? (
                            <ResponsiveContainer width="100%" height="100%" minHeight={250} minWidth={0}>
                                <AreaChart data={reversedMonthlyStats} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                                    <defs>
                                        <linearGradient id="colorAr" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#34d399" stopOpacity={0.3} />
                                            <stop offset="95%" stopColor="#34d399" stopOpacity={0} />
                                        </linearGradient>
                                        <linearGradient id="colorAp" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#f87171" stopOpacity={0.3} />
                                            <stop offset="95%" stopColor="#f87171" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <XAxis dataKey="label" stroke="#475569" fontSize={10} tickLine={false} axisLine={false} />
                                    <YAxis 
                                        stroke="#475569" 
                                        fontSize={10} 
                                        tickLine={false} 
                                        axisLine={false} 
                                        tickFormatter={(value) => `Rp${(value / 1000000).toFixed(0)}M`}
                                    />
                                    <Tooltip 
                                        contentStyle={{ backgroundColor: '#0f172a', borderColor: '#1e293b', borderRadius: '12px' }}
                                        itemStyle={{ fontSize: '12px', fontWeight: 'bold' }}
                                        formatter={(value: any) => formatCurrency(Number(value))}
                                    />
                                    <Legend iconType="circle" wrapperStyle={{ fontSize: '12px' }} />
                                    <Area type="monotone" dataKey="ar" name="Penerimaan (AR)" stroke="#34d399" strokeWidth={3} fillOpacity={1} fill="url(#colorAr)" />
                                    <Area type="monotone" dataKey="ap" name="Pembayaran (AP)" stroke="#f87171" strokeWidth={3} fillOpacity={1} fill="url(#colorAp)" />
                                </AreaChart>
                            </ResponsiveContainer>
                            ) : <div className="w-full h-full flex items-center justify-center"><div className="animate-pulse h-2 w-24 bg-slate-700 rounded-full" /></div>}
                        </div>
                    </div>
                </div>

                {/* Chart 2: Cash Flow MTD & Top Expenses */}
                <div className="space-y-6">
                    {/* Cash Flow */}
                    <div className="erp-card p-6 border-slate-200 shadow-sm bg-white flex flex-col">
                        <div>
                            <h2 className="text-sm font-black uppercase tracking-[0.2em] text-slate-800">Arus Kas (MTD)</h2>
                            <p className="text-[10px] font-bold text-slate-400 uppercase mt-1 tracking-widest">Bulan Berjalan</p>
                        </div>
                        <div className="flex-1 mt-4 h-[120px] w-full">
                            {isClient ? (
                            <ResponsiveContainer width="100%" height="100%" minHeight={120} minWidth={0}>
                                <BarChart data={cashFlowData} layout="vertical" margin={{ top: 0, right: 30, left: 0, bottom: 0 }}>
                                    <XAxis type="number" hide />
                                    <YAxis dataKey="name" type="category" axisLine={false} tickLine={false} fontSize={11} width={80} fontWeight="bold" />
                                    <Tooltip 
                                        cursor={{fill: '#f8fafc'}}
                                        formatter={(value: any) => formatCurrency(Number(value))}
                                        contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                                    />
                                    <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={20}>
                                        {cashFlowData.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={entry.fill} />
                                        ))}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                            ) : <div className="w-full h-full animate-pulse bg-slate-100 rounded-xl" />}
                        </div>
                    </div>

                    {/* Top 5 Expenses */}
                    <div className="erp-card p-6 border-slate-200 shadow-sm bg-white flex flex-col">
                        <div>
                            <h2 className="text-sm font-black uppercase tracking-[0.2em] text-slate-800">Top Pengeluaran</h2>
                            <p className="text-[10px] font-bold text-slate-400 uppercase mt-1 tracking-widest">Kategori Tertinggi (MTD)</p>
                        </div>
                        <div className="flex-1 mt-4 h-[150px] w-full relative flex items-center justify-center">
                            {topExpenses.length > 0 ? (
                                isClient ? (
                                <ResponsiveContainer width="100%" height="100%" minHeight={150} minWidth={0}>
                                    <PieChart>
                                        <Tooltip 
                                            formatter={(value: any) => formatCurrency(Number(value))}
                                            contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                                        />
                                        <Pie
                                            data={topExpenses}
                                            cx="50%"
                                            cy="50%"
                                            innerRadius={40}
                                            outerRadius={60}
                                            paddingAngle={2}
                                            dataKey="value"
                                        >
                                            {topExpenses.map((entry, index) => (
                                                <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                                            ))}
                                        </Pie>
                                        <Legend layout="vertical" verticalAlign="middle" align="right" iconType="circle" wrapperStyle={{ fontSize: '10px' }} />
                                    </PieChart>
                                </ResponsiveContainer>
                                ) : <div className="w-full h-full animate-pulse bg-slate-100 rounded-xl" />
                            ) : (
                                <div className="text-xs text-slate-400 text-center w-full">Belum ada data pengeluaran operasional bulan ini.</div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Tabs */}
            <div className="flex bg-slate-100/80 p-1.5 rounded-2xl w-full lg:w-fit gap-1 hide-print overflow-x-auto whitespace-nowrap scrollbar-hide">
                {[
                    { id: "ledger", label: "Ledger", icon: FileText, count: 0 },
                    { id: "ap", label: "AP (Hutang)", icon: ArrowDownCircle, count: pendingPurchases.filter((p: any) => p.paymentStatus !== 'PAID').length },
                    { id: "ar", label: "AR (Piutang)", icon: ArrowUpCircle, count: pendingSales.filter((s: any) => s.paymentStatus !== 'PAID').length },
                    { id: "overpayments", label: "Kelebihan Bayar", icon: Sparkles, count: (overpayments || []).length },
                    { id: "checker", label: "Checker", icon: CheckCircle2, count: unverifiedReceipts.length },
                    { id: "purchase_requests", label: "Pengajuan", icon: Wallet, count: pendingPurchaseRequests.length },
                    { id: "history", label: "History", icon: Clock, count: (settledPurchases?.length || 0) + (settledSales?.length || 0) },
                    { id: "tax_efaktur", label: "Pajak & e-Faktur", icon: FileCode2, count: 0 },
                    { id: "bank_reconciliation", label: "Rekonsiliasi Bank", icon: Landmark, count: bankMutations?.filter((m: any) => !m.isReconciled).length || 0 },
                ].map((tab) => (
                    <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id as any)}
                        className={cn(
                            "flex-1 lg:flex-initial flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider transition-all duration-300 outline-none focus:outline-none",
                            activeTab === tab.id
                                ? "bg-white text-slate-900 shadow-md scale-102"
                                : "text-slate-500 hover:text-slate-800 hover:bg-white/30"
                        )}
                    >
                        <tab.icon className={cn("h-4 w-4", activeTab === tab.id ? "text-slate-900" : "text-slate-400")} />
                        <span>{tab.label}</span>
                        {tab.count > 0 && (
                            <span className={cn(
                                "px-1.5 py-0.5 rounded-md text-[9px] font-black leading-none",
                                activeTab === tab.id ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-600"
                            )}>
                                {tab.count}
                            </span>
                        )}
                    </button>
                ))}
            </div>

                {/* Search & Results Panel */}
                <div className="erp-card overflow-hidden border-slate-200/40">
                    <div className="p-6 md:p-8 border-b border-slate-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-6 bg-white/50">
                        <div>
                            <h3 className="text-lg font-black text-slate-900 tracking-tight uppercase">
                                {activeTab === "ledger" ? "General Ledger Feed" :
                                 activeTab === "ap" ? "Accounts Payable Control" :
                                 activeTab === "ar" ? "Accounts Receivable Control" :
                                 activeTab === "overpayments" ? "Data Kelebihan Bayar (Deposit AR & AP)" :
                                 activeTab === "checker" ? "Logistics Verification Gate" :
                                 activeTab === "purchase_requests" ? "PR Approval Queue" :
                                 "Master Transaction History"}
                            </h3>
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Filtering {
                                activeTab === "ledger" ? filteredLedger.length :
                                activeTab === "ap" ? filteredPurchases.length :
                                activeTab === "ar" ? filteredSales.length :
                                activeTab === "overpayments" ? filteredOverpayments.length :
                                activeTab === "checker" ? unverifiedReceipts.length :
                                activeTab === "purchase_requests" ? filteredPurchaseRequests.length :
                                0
                            } records</p>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <div className="relative group">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 group-focus-within:text-primary transition-colors" />
                                <input
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    placeholder="Search..."
                                    className="pl-9 pr-4 py-2.5 bg-slate-50 border-2 border-slate-100 rounded-xl text-[10px] font-bold text-slate-600 uppercase tracking-widest outline-none focus:border-primary/50 focus:bg-white transition-all shadow-inner w-48"
                                />
                            </div>
                            <select value={filterDay} onChange={e => setFilterDay(e.target.value)} className="bg-slate-50 border-2 border-slate-100 rounded-xl text-[10px] font-black text-slate-600 uppercase tracking-widest px-3 py-2.5 outline-none focus:border-primary/50 cursor-pointer">
                                <option value="ALL">Tanggal</option>
                                {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={(i + 1).toString()}>{i + 1}</option>)}
                            </select>
                            <select value={filterMonth} onChange={e => setFilterMonth(e.target.value)} className="bg-slate-50 border-2 border-slate-100 rounded-xl text-[10px] font-black text-slate-600 uppercase tracking-widest px-3 py-2.5 outline-none focus:border-primary/50 cursor-pointer">
                                <option value="ALL">Bulan</option>
                                {['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'].map((m, i) => <option key={i + 1} value={(i + 1).toString()}>{m}</option>)}
                            </select>
                            <select value={filterYear} onChange={e => setFilterYear(e.target.value)} className="bg-slate-50 border-2 border-slate-100 rounded-xl text-[10px] font-black text-slate-600 uppercase tracking-widest px-3 py-2.5 outline-none focus:border-primary/50 cursor-pointer">
                                <option value="ALL">Tahun</option>
                                {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y.toString()}>{y}</option>)}
                            </select>
                            {(filterDay !== 'ALL' || filterMonth !== 'ALL' || filterYear !== 'ALL') && (
                                <button onClick={() => { setFilterDay('ALL'); setFilterMonth('ALL'); setFilterYear('ALL'); }} className="bg-red-50 text-red-500 border-2 border-red-100 rounded-xl text-[10px] font-black uppercase tracking-widest px-3 py-2.5 hover:bg-red-100 transition-all cursor-pointer">
                                    ✕ Reset
                                </button>
                            )}
                        </div>
                    </div>

                {activeTab === "ledger" && (
                    <div className="overflow-x-auto custom-scrollbar">
                        {/* Desktop Table View */}
                        <table className="w-full text-sm text-left min-w-[1000px] table-fixed hidden md:table">
                            <thead className="bg-slate-50/50 text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                <tr>
                                    <th className="px-8 py-5 w-32 tracking-[0.3em]">Date</th>
                                    <th className="px-8 py-5">Description / Ledger Ref</th>
                                    <th className="px-8 py-5 w-60">Account</th>
                                    <th className="px-8 py-5 w-28 text-center">Flow</th>
                                    <th className="px-8 py-5 text-right w-44">Magnitude</th>
                                    {isAdminOrFinance && <th className="px-8 py-5 text-center w-24">Actions</th>}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50 text-slate-700">
                                {filteredLedger.slice(0, ledgerLimit).map((tx: any) => (
                                    <tr key={tx.id} className="hover:bg-slate-50/80 transition-all group/row">
                                        <td className="px-8 py-5 font-mono text-slate-400 font-bold tabular-nums">
                                            {isClient && tx.date ? format(new Date(tx.date), "dd/MM/yy") : "..."}
                                        </td>
                                        <td className="px-8 py-5">
                                            <div className="font-black text-slate-900 tracking-tight leading-none mb-1.5 truncate max-w-[400px]" title={tx.description}>{tx.description}</div>
                                            {tx.transaction && (
                                                <div className="text-[9px] text-slate-400 font-black font-mono uppercase tracking-widest flex items-center gap-2">
                                                    <div className="h-1 w-1 bg-slate-300 rounded-full" />
                                                    {tx.transaction.bank} <span className="text-slate-300">/</span> {tx.transaction.referenceNumber || 'CASH'}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-8 py-5">
                                            <div className="inline-flex items-center gap-2 px-3 py-1 bg-slate-100/50 rounded-lg border border-slate-200/40">
                                                <div className="h-1.5 w-1.5 rounded-full bg-primary/40" />
                                                <span className="text-[10px] font-black text-slate-600 uppercase tracking-widest">
                                                    {tx.account?.name}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="px-8 py-5 text-center">
                                            <span className={cn(
                                                "px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border",
                                                tx.type === "DEBIT" ? "bg-emerald-50 text-emerald-600 border-emerald-100" : "bg-blue-50 text-blue-600 border-blue-100"
                                            )}>
                                                {tx.type}
                                            </span>
                                        </td>
                                        <td className={cn(
                                            "px-8 py-5 text-right font-black font-mono tabular-nums tracking-tighter text-base",
                                            tx.type === "DEBIT" ? "text-emerald-500" : "text-slate-900"
                                        )}>
                                            {formatCurrency(Number(tx.amount))}
                                        </td>
                                        {isAdminOrFinance && (
                                            <td className="px-8 py-5 text-center">
                                                <div className="flex items-center justify-center gap-1">
                                                    {tx.transactionId && (
                                                        <button
                                                            onClick={() => {
                                                                const found = transactions.find(t => t.id === tx.transactionId);
                                                                if (found) {
                                                                    setEditingTransaction(found);
                                                                    setShowModal(true);
                                                                } else {
                                                                    alert("Transaksi utama tidak ditemukan.");
                                                                }
                                                            }}
                                                            className="p-2 text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all"
                                                            title="Edit Transaksi"
                                                        >
                                                            <Pencil className="h-4 w-4" />
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => handleDelete(tx.transactionId || tx.id, !tx.transactionId)}
                                                        className="p-2 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                                                        title={tx.transactionId ? "De-authorize Transaction" : "Prune Ledger Entry"}
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Mobile Card View */}
                        <div className="md:hidden p-4 space-y-4">
                            {filteredLedger.slice(0, ledgerLimit).map((tx: any) => (
                                <div key={tx.id} className="bg-white border border-slate-100 rounded-2xl p-5 shadow-sm active:scale-[0.98] transition-transform">
                                    <div className="flex justify-between items-start mb-4">
                                        <div className="flex flex-col gap-1">
                                            <span className="text-[10px] font-black font-mono text-slate-400 uppercase tracking-[0.2em]">
                                                {isClient && tx.date ? format(new Date(tx.date), "dd MMM yyyy") : "..."}
                                            </span>
                                            <span className={cn(
                                                "px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-widest border w-fit",
                                                tx.type === "DEBIT" ? "bg-emerald-50 text-emerald-600 border-emerald-100" : "bg-blue-50 text-blue-600 border-blue-100"
                                            )}>
                                                {tx.type}
                                            </span>
                                        </div>
                                        <div className="text-right">
                                            <div className={cn(
                                                "text-lg font-black font-mono tracking-tighter tabular-nums",
                                                tx.type === "DEBIT" ? "text-emerald-500" : "text-slate-900"
                                            )}>
                                                {formatCurrency(Number(tx.amount))}
                                            </div>
                                            <span className="text-[9px] font-black text-slate-300 uppercase tracking-widest">{tx.account?.name}</span>
                                        </div>
                                    </div>
                                    <div className="mb-4">
                                        <div className="font-bold text-slate-900 text-sm leading-tight mb-2">{tx.description}</div>
                                        {tx.transaction && (
                                            <div className="text-[10px] text-slate-400 font-bold font-mono bg-slate-50 p-2 rounded-lg border border-slate-100/50">
                                                Ref: {tx.transaction.bank} / {tx.transaction.referenceNumber || 'CASH'}
                                            </div>
                                        )}
                                    </div>
                                    {isAdminOrFinance && (
                                        <div className="flex gap-2 w-full">
                                            {tx.transactionId && (
                                                <button
                                                    onClick={() => {
                                                        const found = transactions.find(t => t.id === tx.transactionId);
                                                        if (found) {
                                                            setEditingTransaction(found);
                                                            setShowModal(true);
                                                        } else {
                                                            alert("Transaksi utama tidak ditemukan.");
                                                        }
                                                    }}
                                                    className="flex-1 flex items-center justify-center gap-2 py-2.5 text-indigo-600 bg-indigo-50 rounded-xl text-[10px] font-black uppercase tracking-widest active:bg-indigo-100"
                                                >
                                                    <Pencil className="h-3 w-3" /> Edit Transaksi
                                                </button>
                                            )}
                                            <button
                                                onClick={() => handleDelete(tx.transactionId || tx.id, !tx.transactionId)}
                                                className="flex-1 flex items-center justify-center gap-2 py-2.5 text-rose-600 bg-rose-50 rounded-xl text-[10px] font-black uppercase tracking-widest active:bg-rose-100"
                                            >
                                                <Trash2 className="h-3 w-3" /> Remove Record
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                        {filteredLedger.length > ledgerLimit && (
                            <div className="py-5 text-center border-t border-slate-100 bg-slate-50/40">
                                <button
                                    onClick={() => setLedgerLimit(prev => prev + 100)}
                                    className="px-6 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 font-black text-[10px] uppercase tracking-widest rounded-xl shadow-xs transition-all"
                                >
                                    Muat Lebih Banyak ({Math.min(ledgerLimit, filteredLedger.length)} / {filteredLedger.length} Jurnal)
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {activeTab === "ap" && (
                    <>
                        {isAdminOrFinance && (
                            <div className="px-6 py-3 bg-amber-50/70 border-b border-amber-100 flex flex-wrap items-center justify-between gap-3">
                                <span className="text-[11px] font-bold text-amber-800">
                                    Bayar Uang Muka / DP ke Supplier sebelum nota LPB terbit?
                                </span>
                                <button
                                    type="button"
                                    onClick={() => openDepositModal("PURCHASE")}
                                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-[10px] uppercase tracking-widest shadow-xs transition-all inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                    <Sparkles className="h-3.5 w-3.5" />
                                    + Input Uang Muka Supplier (111)
                                </button>
                            </div>
                        )}
                        <div className="overflow-x-auto custom-scrollbar">
                            {/* Desktop Table */}
                            <table className="w-full text-sm text-left min-w-[900px] table-fixed hidden md:table">
                                <thead className="bg-slate-50/50 text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                    <tr>
                                        <th className="px-8 py-5 w-44">Timeline / Ref</th>
                                        <th className="px-8 py-5">Creditor Entity</th>
                                        <th className="px-8 py-5 w-40">Payment State</th>
                                        <th className="px-8 py-5 w-32 text-center">Bank / Tgl</th>
                                        <th className="px-8 py-5 text-right w-40">Gross Value</th>
                                        <th className="px-8 py-5 text-right w-40">Due Balance</th>
                                        <th className="px-8 py-5 text-center w-48 tracking-[0.3em]">Validation</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50 text-slate-700">
                                    {filteredPurchases.map((p: any) => {
                                        const vendorDep = getPartnerOverpayment("PURCHASE", p.receivedFrom, p.receiptNumber);
                                        return (
                                        <tr key={p.id} className="hover:bg-slate-50/80 transition-all group/row">
                                            <td className="px-8 py-5">
                                                <div className="text-[11px] font-black font-mono text-slate-400 uppercase tracking-widest leading-none mb-2">{isClient && p.createdAt ? format(new Date(p.createdAt), "dd/MM/yy") : "..."}</div>
                                                <div className="font-mono text-[9px] font-black text-slate-300 uppercase tracking-tighter truncate" title={p.receiptNumber || ""}>{p.receiptNumber || "-"}</div>
                                            </td>
                                            <td className="px-8 py-5">
                                                <div className="font-black text-slate-900 tracking-tight mb-1 truncate max-w-[250px]" title={p.receivedFrom}>{p.receivedFrom}</div>
                                                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                                                    <div className={cn(
                                                        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[8px] font-black uppercase tracking-[0.2em] border",
                                                        p.isVerified ? "bg-emerald-50 text-emerald-600 border-emerald-100" : "bg-amber-50 text-amber-600 border-amber-100"
                                                    )}>
                                                        {p.isVerified ? "Warehouse Verified" : "Awaiting Warehouse"}
                                                    </div>
                                                    {vendorDep.total > 0 && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[8px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                            <Sparkles className="h-2.5 w-2.5" />
                                                            Deposit: {formatCurrency(vendorDep.total)}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex flex-col gap-0.5 max-h-16 overflow-y-auto custom-scrollbar border-t border-slate-100 pt-1.5 mt-0.5">
                                                    {p.items?.map((item: any) => (
                                                        <div key={item.id} className="text-[9px] text-slate-500 font-medium truncate flex justify-between gap-2 border-b border-slate-50 pb-0.5" title={item.product?.name}>
                                                            <span className="truncate">{item.product?.name || 'Unknown Item'}</span>
                                                            <span className="font-mono flex-shrink-0">{item.quantity} {item.uom || 'PCS'}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-8 py-5">
                                                <div className="flex flex-col gap-1">
                                                    <span className={cn(
                                                        "flex items-center gap-1.5 font-black text-[10px] uppercase tracking-widest",
                                                        p.paymentStatus === 'PAID' ? 'text-emerald-500' : 'text-amber-500'
                                                    )}>
                                                        <Clock className={cn("h-3 w-3", p.paymentStatus === 'PAID' ? 'hidden' : '')} /> {p.paymentStatus === 'PAID' ? 'DONE' : p.paymentStatus}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-8 py-5 text-center">
                                                {(() => {
                                                    const info = getBankInfo(p.receiptNumber);
                                                    if (!info) return <span className="text-[10px] text-slate-300 font-bold font-mono">-</span>;
                                                    return (
                                                        <div className="flex flex-col gap-1">
                                                            <span className="text-[10px] font-black text-rose-500 uppercase font-mono">{info.code}</span>
                                                            <span className="text-[8px] font-black text-slate-400 font-mono">{isClient && info.date ? format(new Date(info.date), "dd/MM") : ""}</span>
                                                        </div>
                                                    );
                                                })()}
                                            </td>
                                            <td className="px-8 py-5 text-right">
                                                <div className="font-black font-mono text-slate-900 tabular-nums tracking-tighter text-base">{formatCurrency(p.total)}</div>
                                                {Number(p.paidAmount || 0) > 0 && (
                                                    <div className="text-[9px] text-emerald-500 font-black font-mono uppercase tracking-widest mt-1">
                                                        Settled: {formatCurrency(Number(p.paidAmount))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-8 py-5 text-right">
                                                <div className="font-black font-mono text-rose-500 tabular-nums tracking-tighter text-base">{formatCurrency(Number(p.total) - Number(p.paidAmount || 0))}</div>
                                            </td>
                                            <td className="px-8 py-5">
                                                <div className="flex flex-wrap items-center justify-end gap-1.5 max-w-[280px] ml-auto">
                                                    {vendorDep.total > 0 && isAdminOrFinance && (
                                                        <button
                                                            disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                            onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "OVERPAYMENT")}
                                                            className="px-2.5 py-1.5 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50 inline-flex items-center gap-1"
                                                            title={`Potong dari Kelebihan Bayar Supplier (${formatCurrency(vendorDep.total)})`}
                                                        >
                                                            <Sparkles className="h-3 w-3" />
                                                            Potong Deposit
                                                        </button>
                                                    )}
                                                    {p.paymentStatus === 'PENDING' && (
                                                        <>
                                                            <button
                                                                disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                                onClick={() => handleVerifyPayment("PURCHASE", p.id, "CREDIT")}
                                                                className="px-2.5 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50"
                                                            >
                                                                {loading === p.id ? "..." : "Jadikan Hutang"}
                                                            </button>
                                                            <button
                                                                disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                                onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), 0, p.receivedFrom, p.receiptNumber)}
                                                                className="px-2.5 py-1.5 border border-blue-200 bg-blue-50/50 hover:bg-blue-50 text-blue-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50"
                                                            >
                                                                {loading === p.id ? "..." : "Bayar DP"}
                                                            </button>
                                                        </>
                                                    )}
                                                    {(p.paymentStatus === 'CREDIT' || p.paymentStatus === 'PARTIAL') && (
                                                        <button
                                                            disabled={loading === p.id}
                                                            onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber)}
                                                            className="px-2.5 py-1.5 border border-amber-200 bg-amber-50/50 hover:bg-amber-50 text-amber-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50"
                                                        >
                                                            Bayar Cicil
                                                        </button>
                                                    )}
                                                    <button
                                                        disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                        onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "BANK", Math.max(0, Number(p.total) - Number(p.paidAmount || 0)), "PAID")}
                                                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black rounded-xl uppercase tracking-wider transition-all shadow-md shadow-slate-900/10 disabled:opacity-50"
                                                    >
                                                        {loading === p.id ? "..." : (p.paymentStatus === 'PENDING' ? "Lunas Tunai" : "Lunasi Sisa")}
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                        );
                                    })}
                                </tbody>
                            </table>

                            {/* Mobile Card View */}
                            <div className="md:hidden p-4 space-y-4">
                                {filteredPurchases.map((p: any) => {
                                    const vendorDep = getPartnerOverpayment("PURCHASE", p.receivedFrom, p.receiptNumber);
                                    return (
                                    <div key={p.id} className="bg-white border border-slate-100 rounded-2xl p-5 shadow-sm">
                                        <div className="flex justify-between items-start mb-4">
                                            <div className="flex flex-col gap-1">
                                                <span className="text-[10px] font-black font-mono text-slate-400 uppercase tracking-widest">{isClient && p.createdAt ? format(new Date(p.createdAt), "dd MMM yyyy") : "..."}</span>
                                                <div className="font-mono text-[9px] text-slate-300 uppercase tracking-tighter truncate w-32">{p.receiptNumber || "-"}</div>
                                            </div>
                                            <div className={cn(
                                                "px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-widest border",
                                                p.isVerified ? "bg-emerald-50 text-emerald-600 border-emerald-100" : "bg-amber-50 text-amber-600 border-amber-100"
                                            )}>
                                                {p.isVerified ? "Stock Verified" : "Stock Pending"}
                                            </div>
                                        </div>
                                        <div className="mb-4">
                                            <div className="font-black text-slate-900 text-sm leading-tight mb-1.5">{p.receivedFrom}</div>
                                            {vendorDep.total > 0 && (
                                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200 mb-2">
                                                    <Sparkles className="h-2.5 w-2.5" />
                                                    Kelebihan Bayar: {formatCurrency(vendorDep.total)}
                                                </div>
                                            )}
                                            <div className="flex flex-col gap-1 max-h-24 overflow-y-auto custom-scrollbar mb-3 bg-slate-50/50 p-2 rounded-xl border border-slate-100">
                                                {p.items?.map((item: any) => (
                                                    <div key={item.id} className="text-[10px] text-slate-600 font-medium truncate flex justify-between gap-2 border-b border-slate-100/50 pb-1" title={item.product?.name}>
                                                        <span className="truncate">{item.product?.name || 'Unknown Item'}</span>
                                                        <span className="font-mono flex-shrink-0 font-bold">{item.quantity} {item.uom || 'PCS'}</span>
                                                    </div>
                                                ))}
                                            </div>
                                            <div className="flex justify-between items-center bg-slate-50/50 p-3 rounded-xl border border-slate-100/50">
                                                <div className="flex flex-col">
                                                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Due Balance</span>
                                                    <span className="text-sm font-black font-mono text-rose-500 tabular-nums">{formatCurrency(Number(p.total) - Number(p.paidAmount || 0))}</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">State</span>
                                                    <div className={cn(
                                                        "text-[10px] font-black uppercase tracking-widest",
                                                        p.paymentStatus === 'PAID' ? "text-emerald-500" : "text-amber-500"
                                                    )}>
                                                        {p.paymentStatus === 'PAID' ? 'DONE' : p.paymentStatus}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            {vendorDep.total > 0 && isAdminOrFinance && (
                                                <button
                                                    disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                    onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "OVERPAYMENT")}
                                                    className="col-span-2 py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black rounded-lg uppercase tracking-wider inline-flex items-center justify-center gap-1.5"
                                                >
                                                    <Sparkles className="h-3 w-3" />
                                                    Potong Kelebihan Bayar ({formatCurrency(vendorDep.total)})
                                                </button>
                                            )}
                                            {p.paymentStatus === 'PENDING' && (
                                                <button
                                                    disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                    onClick={() => handleVerifyPayment("PURCHASE", p.id, "CREDIT")}
                                                    className="erp-btn-secondary !py-2 !text-[9px] !rounded-lg"
                                                >
                                                    DEBT
                                                </button>
                                            )}
                                            <button
                                                disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "BANK", Math.max(0, Number(p.total) - Number(p.paidAmount || 0)), "PAID")}
                                                className="erp-btn-primary !py-2 !text-[9px] !rounded-lg col-span-1"
                                            >
                                                SETTLE
                                            </button>
                                        </div>
                                    </div>
                                    );
                                })}
                            </div>
                        </div>


                        <div className="mt-8 border-t pt-6">
                            <h3 className="text-lg font-bold text-rose-800 mb-4 capitalize">Pengajuan Retur Pembelian (Pending)</h3>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="bg-rose-50 border-b border-rose-100 text-rose-800 text-xs uppercase tracking-wider">
                                        <tr>
                                            <th className="px-6 py-4">No. Retur</th>
                                            <th className="px-6 py-4">Tanggal Pengajuan</th>
                                            <th className="px-6 py-4">Ref. LPB</th>
                                            <th className="px-6 py-4">Vendor</th>
                                            <th className="px-6 py-4 text-center">Qty Diretur</th>
                                            <th className="px-6 py-4 text-center">Aksi</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-rose-50">
                                        {Array.isArray(filteredReturns) && filteredReturns.map((r: any) => (
                                            <tr key={r.id} className="hover:bg-rose-50/50 transition-colors">

                                                <td className="px-6 py-4 font-mono font-bold text-rose-600">{r.returnNumber}</td>
                                                <td className="px-6 py-4 text-slate-500 font-mono">{format(new Date(r.date || r.createdAt), "dd/MM/yyyy")}</td>
                                                <td className="px-6 py-4 text-slate-600 font-mono">{r.receipt?.receiptNumber}</td>
                                                <td className="px-6 py-4 font-medium text-slate-700">{r.receipt?.receivedFrom}</td>
                                                <td className="px-6 py-4 text-center font-bold font-mono text-rose-600">
                                                    {r.items?.reduce((acc: number, i: any) => acc + i.quantity, 0)} Items
                                                </td>
                                                <td className="px-6 py-4 text-center">
                                                    <button
                                                        disabled={loading === r.id}
                                                        onClick={() => handleVerifyReturn(r.id, r.receipt?.receivedFrom)}
                                                        className="bg-rose-600 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-rose-700 shadow-sm transition-all disabled:opacity-50"
                                                    >
                                                        {loading === r.id ? "..." : "Verifikasi Retur"}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                        {filteredReturns.length === 0 && (
                                            <tr>
                                                <td colSpan={6} className="px-6 py-12 text-center text-rose-400 italic">
                                                    Tidak ada pengajuan retur pembelian yang pending.
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </>
                )}

                {activeTab === "ar" && (
                    <>
                        {isAdminOrFinance && (
                            <div className="px-6 py-3 bg-indigo-50/70 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-3">
                                <span className="text-[11px] font-bold text-indigo-800">
                                    Ada buyer setor DP / cash duluan sebelum terbit faktur KB-TRN / KB-TRD?
                                </span>
                                <button
                                    type="button"
                                    onClick={() => openDepositModal("SALE")}
                                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[10px] uppercase tracking-widest shadow-xs transition-all inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                    <Sparkles className="h-3.5 w-3.5" />
                                    + Input Uang Muka Buyer (Deposit 205)
                                </button>
                            </div>
                        )}
                        <div className="overflow-x-auto custom-scrollbar">
                            {/* Desktop Table */}
                            <table className="w-full text-sm text-left min-w-[900px] table-fixed hidden md:table">
                                <thead className="bg-slate-50/50 text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                    <tr>
                                        <th className="px-8 py-5 w-44">Timeline / Ref</th>
                                        <th className="px-8 py-5">Customer Profile</th>
                                        <th className="px-8 py-5 w-40">Credit State</th>
                                        <th className="px-8 py-5 w-32 text-center">Bank / Tgl</th>
                                        <th className="px-8 py-5 text-right w-40">Gross Value</th>
                                        <th className="px-8 py-5 text-right w-40">Current Unpaid</th>
                                        <th className="px-8 py-5 text-center w-48 tracking-[0.3em]">Validation</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50 text-slate-700">
                                    {Array.isArray(filteredSales) && filteredSales.map((s: any) => {
                                        const customerDep = getPartnerOverpayment("SALE", s.buyerName, s.deliveryNumber);
                                        return (
                                        <tr key={s.id} className="hover:bg-slate-50/80 transition-all group/row">
                                            <td className="px-8 py-5">
                                                <div className="text-[11px] font-black font-mono text-slate-400 uppercase tracking-widest leading-none mb-2">{isClient ? format(new Date(s.createdAt), "dd/MM/yy") : "..."}</div>
                                                <div className="font-mono text-[9px] font-black text-slate-300 uppercase tracking-tighter truncate" title={s.deliveryNumber}>{s.deliveryNumber}</div>
                                            </td>
                                            <td className="px-8 py-5">
                                                <div className="font-black text-slate-900 tracking-tight truncate max-w-[250px]" title={s.buyerName}>{s.buyerName}</div>
                                                {customerDep.total > 0 && (
                                                    <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[8px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                        <Sparkles className="h-2.5 w-2.5" />
                                                        Deposit: {formatCurrency(customerDep.total)}
                                                    </div>
                                                )}
                                                <div className="mt-2 flex flex-col gap-0.5 max-h-16 overflow-y-auto custom-scrollbar border-t border-slate-100 pt-1.5">
                                                    {s.items?.map((item: any) => (
                                                        <div key={item.id} className="text-[9px] text-slate-500 font-medium truncate flex justify-between gap-2 border-b border-slate-50 pb-0.5" title={item.product?.name}>
                                                            <span className="truncate">{item.product?.name || 'Unknown Item'}</span>
                                                            <span className="font-mono flex-shrink-0">{item.quantity} {item.uom || 'PCS'}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-8 py-5">
                                                <div className="flex items-center gap-2">
                                                    <div className={cn(
                                                        "h-1.5 w-1.5 rounded-full animate-pulse",
                                                        s.paymentStatus === 'PAID' ? 'bg-emerald-500 !animate-none' : 'bg-blue-500'
                                                    )} />
                                                    <span className={cn(
                                                        "font-black text-[10px] uppercase tracking-widest",
                                                        s.paymentStatus === 'PAID' ? 'text-emerald-500' : 'text-blue-500'
                                                    )}>
                                                        {s.paymentStatus === 'PAID' ? 'DONE' : s.paymentStatus}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-8 py-5 text-center">
                                                {(() => {
                                                    const info = getBankInfo(s.deliveryNumber);
                                                    if (!info) return <span className="text-[10px] text-slate-300 font-bold font-mono">-</span>;
                                                    return (
                                                        <div className="flex flex-col gap-1">
                                                            <span className="text-[10px] font-black text-emerald-500 uppercase font-mono">{info.code}</span>
                                                            <span className="text-[8px] font-black text-slate-400 font-mono">{isClient && info.date ? format(new Date(info.date), "dd/MM") : ""}</span>
                                                        </div>
                                                    );
                                                })()}
                                            </td>
                                            <td className="px-8 py-5 text-right">
                                                <div className="font-black font-mono text-slate-900 tabular-nums tracking-tighter text-base">{formatCurrency(s.total)}</div>
                                            </td>
                                            <td className="px-8 py-5 text-right">
                                                <div className="font-black font-mono text-emerald-600 tabular-nums tracking-tighter text-base">
                                                    {formatCurrency(Number(s.total) - Number(s.paidAmount || 0))}
                                                </div>
                                            </td>
                                            <td className="px-8 py-5">
                                                <div className="flex flex-wrap items-center justify-end gap-1.5 max-w-[280px] ml-auto">
                                                    {customerDep.total > 0 && isAdminOrFinance && (
                                                        <button
                                                            disabled={loading === s.id}
                                                            onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "OVERPAYMENT")}
                                                            className="px-2.5 py-1.5 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50 inline-flex items-center gap-1"
                                                            title={`Potong dari Kelebihan Bayar Pelanggan (${formatCurrency(customerDep.total)})`}
                                                        >
                                                            <Sparkles className="h-3 w-3" />
                                                            Potong Deposit
                                                        </button>
                                                    )}
                                                    {s.paymentStatus === 'PENDING' && (
                                                        <>
                                                            <button
                                                                disabled={loading === s.id}
                                                                onClick={() => handleVerifyPayment("SALE", s.id, "CREDIT")}
                                                                className="px-2.5 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50"
                                                            >
                                                                {loading === s.id ? "..." : "Jadikan Piutang"}
                                                            </button>
                                                            <button
                                                                disabled={loading === s.id}
                                                                onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), 0, s.buyerName, s.deliveryNumber)}
                                                                className="px-2.5 py-1.5 border border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50 text-emerald-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50"
                                                            >
                                                                {loading === s.id ? "..." : "Terima DP"}
                                                            </button>
                                                        </>
                                                    )}
                                                    {(s.paymentStatus === 'CREDIT' || s.paymentStatus === 'PARTIAL') && (
                                                        <button
                                                            disabled={loading === s.id}
                                                            onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber)}
                                                            className="px-2.5 py-1.5 border border-amber-200 bg-amber-50/50 hover:bg-amber-50 text-amber-700 text-[10px] font-black rounded-xl uppercase tracking-wider transition-all disabled:opacity-50"
                                                        >
                                                            Cicil Lagi
                                                        </button>
                                                    )}
                                                    <button
                                                        disabled={loading === s.id}
                                                        onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "BANK", Math.max(0, Number(s.total) - Number(s.paidAmount || 0)), "PAID")}
                                                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black rounded-xl uppercase tracking-wider transition-all shadow-md shadow-slate-900/10 disabled:opacity-50"
                                                    >
                                                        {loading === s.id ? "..." : (s.paymentStatus === 'PENDING' ? "Lunas Tunai" : "Lunasi Sisa")}
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                        );
                                    })}
                                </tbody>
                            </table>

                            {/* Mobile Card View */}
                            <div className="md:hidden p-4 space-y-4">
                                {Array.isArray(filteredSales) && filteredSales.map((s: any) => {
                                    const customerDep = getPartnerOverpayment("SALE", s.buyerName, s.deliveryNumber);
                                    return (
                                    <div key={s.id} className="bg-white border border-slate-100 rounded-2xl p-5 shadow-sm">
                                        <div className="flex justify-between items-start mb-4">
                                            <div className="flex flex-col gap-1">
                                                <span className="text-[10px] font-black font-mono text-slate-400 uppercase tracking-widest">{isClient ? format(new Date(s.createdAt), "dd MMM yyyy") : "..."}</span>
                                                <div className="font-mono text-[9px] text-slate-300 uppercase tracking-tighter truncate w-32">{s.deliveryNumber}</div>
                                            </div>
                                            <div className={cn(
                                                "px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border",
                                                s.paymentStatus === 'PAID' ? "bg-emerald-50 text-emerald-600 border-emerald-100" : "bg-blue-50 text-blue-600 border-blue-100"
                                            )}>
                                                {s.paymentStatus === 'PAID' ? 'DONE' : s.paymentStatus}
                                            </div>
                                        </div>
                                        <div className="mb-4">
                                            <div className="font-black text-slate-900 text-sm leading-tight mb-1.5">{s.buyerName}</div>
                                            {customerDep.total > 0 && (
                                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200 mb-2">
                                                    <Sparkles className="h-2.5 w-2.5" />
                                                    Kelebihan Bayar: {formatCurrency(customerDep.total)}
                                                </div>
                                            )}
                                            <div className="flex flex-col gap-1 max-h-24 overflow-y-auto custom-scrollbar mb-3 bg-slate-50/50 p-2 rounded-xl border border-slate-100">
                                                {s.items?.map((item: any) => (
                                                    <div key={item.id} className="text-[10px] text-slate-600 font-medium truncate flex justify-between gap-2 border-b border-slate-100/50 pb-1" title={item.product?.name}>
                                                        <span className="truncate">{item.product?.name || 'Unknown Item'}</span>
                                                        <span className="font-mono flex-shrink-0 font-bold">{item.quantity} {item.uom || 'PCS'}</span>
                                                    </div>
                                                ))}
                                            </div>
                                            <div className="flex justify-between items-center bg-slate-50/50 p-3 rounded-xl border border-slate-100/50">
                                                <div className="flex flex-col">
                                                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Total Value</span>
                                                    <span className="text-sm font-black font-mono text-slate-900 tabular-nums">{formatCurrency(s.total)}</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="text-[9px] font-black text-emerald-500 uppercase tracking-widest mb-1">Unpaid</span>
                                                    <div className="text-sm font-black font-mono text-emerald-600 tabular-nums">{formatCurrency(Number(s.total) - Number(s.paidAmount || 0))}</div>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            {customerDep.total > 0 && isAdminOrFinance && (
                                                <button
                                                    disabled={loading === s.id}
                                                    onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "OVERPAYMENT")}
                                                    className="col-span-2 py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black rounded-xl uppercase tracking-wider inline-flex items-center justify-center gap-1.5"
                                                >
                                                    <Sparkles className="h-3.5 w-3.5" />
                                                    Potong Kelebihan Bayar ({formatCurrency(customerDep.total)})
                                                </button>
                                            )}
                                            <button
                                                disabled={loading === s.id}
                                                onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "BANK", Math.max(0, Number(s.total) - Number(s.paidAmount || 0)), "PAID")}
                                                className="erp-btn-primary !py-2.5 !text-[10px] !rounded-xl col-span-2"
                                            >
                                                SETTLE PAYMENT
                                            </button>
                                        </div>
                                    </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Returns Panel (Refined) */}
                        <div className="mx-6 md:mx-4 mb-8 mt-12 bg-blue-50/30 rounded-[2rem] border border-blue-100 p-8">
                            <h3 className="text-xl font-black text-blue-900 tracking-tight uppercase flex items-center gap-3 mb-8">
                                <div className="h-2 w-4 bg-blue-600 rounded-full" />
                                Pending Sales Returns
                            </h3>
                            <div className="overflow-x-auto custom-scrollbar">
                                <table className="w-full text-sm text-left hidden md:table">
                                    <thead className="text-[10px] uppercase font-black tracking-widest text-blue-400">
                                        <tr>
                                            <th className="pb-6">Return Number</th>
                                            <th className="pb-6">Log Date</th>
                                            <th className="pb-6">SJ Reference</th>
                                            <th className="pb-6 text-right">Items Retured</th>
                                            <th className="pb-6 text-center">Authorization</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-blue-100/50">
                                        {Array.isArray(filteredSalesReturns) && filteredSalesReturns.map((r: any) => (
                                            <tr key={r.id} className="group/ret">
                                                <td className="py-4 font-black text-blue-600">
                                                    <div>{r.returnNumber}</div>
                                                    <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest">{r.delivery?.buyerName}</div>
                                                </td>
                                                <td className="py-4 text-slate-500 font-bold font-mono">{format(new Date(r.date || r.createdAt), "dd/MM/yyyy")}</td>
                                                <td className="py-4 text-slate-600 font-mono text-[10px]">{r.delivery?.deliveryNumber}</td>
                                                <td className="py-4 text-right font-black font-mono text-blue-500 text-base tabular-nums">
                                                    {r.items?.reduce((acc: number, i: any) => acc + i.quantity, 0)} <span className="text-[9px] tracking-widest">PCS</span>
                                                </td>
                                                <td className="py-4 text-center">
                                                    <button
                                                        disabled={loading === r.id}
                                                        onClick={() => handleVerifySalesReturn(r.id, r.delivery?.buyerName)}
                                                        className="erp-btn-primary !bg-blue-600 hover:!bg-blue-700 !py-2 !px-6 !text-[10px] !rounded-xl"
                                                    >
                                                        {loading === r.id ? "..." : "APPROVE RETURN"}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </>
                )}

                {activeTab === "checker" && (
                    <div className="overflow-x-auto custom-scrollbar p-0">
                         {/* Desktop Layout */}
                        <table className="w-full text-sm text-left min-w-[900px] table-fixed hidden md:table">
                            <thead className="bg-slate-50/50 text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                <tr>
                                    <th className="px-8 py-5 w-44">Log Date / LPB Ref</th>
                                    <th className="px-8 py-5">Vendor Entity</th>
                                    <th className="px-8 py-5 w-32 text-center">SKU Count</th>
                                    <th className="px-8 py-5 w-48">Storage Target</th>
                                    <th className="px-8 py-5 text-center w-40 tracking-[0.2em]">Flow State</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50 text-slate-700">
                                {Array.isArray(unverifiedReceipts) && unverifiedReceipts.map((r: any) => (
                                    <tr key={r.id} className="hover:bg-slate-50/80 transition-all">
                                        <td className="px-8 py-5">
                                            <div className="text-[11px] font-black font-mono text-slate-400 uppercase tracking-widest leading-none mb-2">{isClient ? format(new Date(r.createdAt), "dd/MM/yy") : "..."}</div>
                                            <div className="font-mono text-[9px] font-black text-slate-300 uppercase tracking-tighter truncate">{r.receiptNumber}</div>
                                        </td>
                                        <td className="px-8 py-5 font-black text-slate-900 tracking-tight">{r.receivedFrom}</td>
                                        <td className="px-8 py-5 text-center font-black font-mono tabular-nums">{r.items.length}</td>
                                        <td className="px-8 py-5">
                                            <div className="text-[10px] font-black text-slate-500 uppercase tracking-widest bg-slate-100/50 px-3 py-1.5 rounded-lg border border-slate-100 inline-block">
                                                {r.warehouse?.name}
                                            </div>
                                        </td>
                                        <td className="px-8 py-5 text-center">
                                            <span className="px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest bg-amber-50 text-amber-600 border border-amber-100 flex items-center justify-center gap-2">
                                                <Clock className="h-3 w-3" /> PENDING CHECK
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Mobile Cards for Checker */}
                        <div className="md:hidden p-4 space-y-4">
                            {Array.isArray(unverifiedReceipts) && unverifiedReceipts.map((r: any) => (
                                <div key={r.id} className="bg-white border border-slate-100 rounded-2xl p-5 shadow-sm border-l-4 border-l-amber-400">
                                    <div className="flex justify-between items-start mb-4">
                                        <div className="flex flex-col gap-1">
                                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{isClient ? format(new Date(r.createdAt), "dd MMM yyyy") : "..."}</span>
                                            <div className="font-mono text-[9px] text-slate-300 uppercase tracking-tighter truncate w-32">{r.receiptNumber}</div>
                                        </div>
                                        <div className="px-2 py-1 bg-amber-50 rounded-lg text-[9px] font-black text-amber-600 uppercase border border-amber-100">
                                            Awaiting Gudang
                                        </div>
                                    </div>
                                    <div className="mb-0">
                                        <div className="font-black text-slate-900 text-sm leading-tight mb-2">{r.receivedFrom}</div>
                                        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-widest">Destination: {r.warehouse?.name}</div>
                                        <div className="text-[10px] font-black text-primary uppercase tracking-widest mt-2"><span className="font-mono">{r.items.length}</span> Product SKU in shipment</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {activeTab === "purchase_requests" && (
                     <div className="overflow-x-auto custom-scrollbar p-0">
                        {/* Desktop View */}
                        <table className="w-full text-sm text-left min-w-[900px] table-fixed hidden md:table">
                            <thead className="bg-slate-50/50 text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                <tr>
                                    <th className="px-8 py-5 w-44">Timeline / Ref</th>
                                    <th className="px-8 py-5">Pemohon</th>
                                    <th className="px-8 py-5">Kategori</th>
                                    <th className="px-8 py-5 text-right w-40">Load (Items)</th>
                                    <th className="px-8 py-5 text-center w-48 tracking-[0.3em]">Decision</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50 text-slate-700">
                                {Array.isArray(filteredPurchaseRequests) && filteredPurchaseRequests.map((r: any) => (
                                    <tr key={r.id} className="hover:bg-slate-50/80 transition-all">
                                        <td className="px-8 py-5">
                                            <div className="text-[11px] font-black font-mono text-slate-400 uppercase tracking-widest leading-none mb-2">{isClient ? format(new Date(r.createdAt), "dd/MM/yy") : "..."}</div>
                                            <div className="font-mono text-[9px] font-black text-slate-300 uppercase tracking-tighter truncate">{r.number}</div>
                                        </td>
                                        <td className="px-8 py-5 font-black text-slate-900 tracking-tight">{r.requestedBy?.name}</td>
                                        <td className="px-8 py-5">
                                            <span className={cn(
                                                "text-[9px] font-black uppercase px-2 py-0.5 rounded border",
                                                r.category === "OPERASIONAL" 
                                                    ? "bg-indigo-50 text-indigo-600 border-indigo-100" 
                                                    : "bg-emerald-50 text-emerald-600 border-emerald-100"
                                            )}>
                                                {r.category || "PEMBELIAN"}
                                            </span>
                                        </td>
                                        <td className="px-8 py-5 text-right font-black font-mono tabular-nums">{r.items.length} Items</td>
                                        <td className="px-8 py-5 text-center">
                                            <button
                                                disabled={loading === r.id}
                                                onClick={() => handleVerifyPurchaseRequest(r.id, r.number)}
                                                className="erp-btn-primary !bg-amber-500 hover:!bg-amber-600 !py-2 !px-6 !text-[10px] !rounded-xl shadow-lg shadow-amber-100 w-full"
                                            >
                                                {loading === r.id ? "..." : "VERIFIKASI FINANCE"}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Mobile Cards for PR */}
                        <div className="md:hidden p-4 space-y-4">
                             {Array.isArray(filteredPurchaseRequests) && filteredPurchaseRequests.map((r: any) => (
                                <div key={r.id} className="bg-white border border-slate-100 rounded-2xl p-5 shadow-sm border-l-4 border-l-amber-500">
                                    <div className="flex justify-between items-start mb-4">
                                        <div className="flex flex-col gap-1">
                                            <span className="text-[10px] font-black font-mono text-slate-400 uppercase tracking-widest">{isClient ? format(new Date(r.createdAt), "dd MMM yyyy") : "..."}</span>
                                            <div className="font-mono text-[9px] text-slate-300 uppercase tracking-tighter truncate w-32">{r.number}</div>
                                        </div>
                                        <div className="px-2 py-1 bg-amber-50 rounded-lg text-[9px] font-black text-amber-600 uppercase border border-amber-100">
                                            {r.category || "PEMBELIAN"}
                                        </div>
                                    </div>
                                    <div className="mb-4">
                                        <div className="font-black text-slate-900 text-sm leading-tight mb-2">Requester: {r.requestedBy?.name}</div>
                                        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-widest">Warehouse: {r.warehouse?.name}</div>
                                        <p className="text-[10px] font-black text-primary uppercase tracking-widest mt-2"><span className="font-mono">{r.items.length}</span> Requested SKU Line Items</p>
                                    </div>
                                    <button
                                        disabled={loading === r.id}
                                        onClick={() => handleVerifyPurchaseRequest(r.id, r.number)}
                                        className="w-full erp-btn-primary !bg-amber-500 hover:!bg-amber-600 !py-3 !rounded-xl"
                                    >
                                        APPROVE & REALIZE
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {activeTab === "overpayments" && (
                    <div className="p-6 md:p-8 space-y-6">
                        {/* Summary Cards */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="p-6 rounded-2xl bg-indigo-50/70 border border-indigo-100 flex items-center justify-between">
                                <div>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-indigo-500">Kelebihan Bayar Pelanggan (Deposit AR)</p>
                                    <p className="text-2xl font-black font-mono text-indigo-700 mt-1">{formatCurrency(totalOverpaymentAR)}</p>
                                    <p className="text-[10px] font-bold text-slate-500 mt-1">
                                        {(overpayments || []).filter((o: any) => o.type === "SALE").length} Faktur Penjualan • Uang lebih dari customer di kita (Akun 205)
                                    </p>
                                </div>
                                <div className="p-3 bg-indigo-100 text-indigo-600 rounded-2xl">
                                    <ArrowUpCircle className="h-6 w-6" />
                                </div>
                            </div>
                            <div className="p-6 rounded-2xl bg-amber-50/70 border border-amber-100 flex items-center justify-between">
                                <div>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-amber-600">Kelebihan Bayar Supplier (Deposit AP)</p>
                                    <p className="text-2xl font-black font-mono text-amber-700 mt-1">{formatCurrency(totalOverpaymentAP)}</p>
                                    <p className="text-[10px] font-bold text-slate-500 mt-1">
                                        {(overpayments || []).filter((o: any) => o.type === "PURCHASE").length} Nota LPB • Uang lebih pembayaran kita ke supplier (Akun 111)
                                    </p>
                                </div>
                                <div className="p-3 bg-amber-100 text-amber-600 rounded-2xl">
                                    <ArrowDownCircle className="h-6 w-6" />
                                </div>
                            </div>
                        </div>

                        {/* Filter Pills & Export Excel Button */}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                                {[
                                    { key: "ALL", label: `Semua (${(overpayments || []).length})` },
                                    { key: "SALE", label: `Pelanggan / AR (${(overpayments || []).filter((o: any) => o.type === "SALE").length})` },
                                    { key: "PURCHASE", label: `Supplier / AP (${(overpayments || []).filter((o: any) => o.type === "PURCHASE").length})` },
                                ].map(f => (
                                    <button
                                        key={f.key}
                                        type="button"
                                        onClick={() => setOverpaymentFilter(f.key as any)}
                                        className={cn(
                                            "px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border",
                                            overpaymentFilter === f.key
                                                ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                                                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                                        )}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                {isAdminOrFinance && (
                                    <button
                                        type="button"
                                        onClick={() => openDepositModal(overpaymentFilter === "PURCHASE" ? "PURCHASE" : "SALE")}
                                        className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[10px] uppercase tracking-widest shadow-sm transition-all flex items-center gap-2 cursor-pointer"
                                    >
                                        <Sparkles className="h-3.5 w-3.5" />
                                        <span>+ Input Uang Muka / Deposit</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={handleExportOverpayments}
                                    disabled={filteredOverpayments.length === 0}
                                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[10px] uppercase tracking-widest shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
                                >
                                    <Download className="h-3.5 w-3.5" />
                                    <span>Export Excel Kelebihan Bayar</span>
                                </button>
                            </div>
                        </div>

                        {/* Overpayments Table */}
                        <div className="overflow-x-auto custom-scrollbar border border-slate-100 rounded-2xl">
                            <table className="w-full text-sm text-left min-w-[1060px]">
                                <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-100 text-[10px] uppercase tracking-widest font-black">
                                    <tr>
                                        <th className="px-5 py-4">Posting Date</th>
                                        <th className="px-5 py-4">Kategori</th>
                                        <th className="px-5 py-4">Mitra (Pelanggan / Supplier)</th>
                                        <th className="px-5 py-4">No. Invoice / LPB</th>
                                        <th className="px-5 py-4">Akun Bank / Kas</th>
                                        <th className="px-5 py-4 text-right">Total Tagihan</th>
                                        <th className="px-5 py-4 text-right">Total Dibayar</th>
                                        <th className="px-5 py-4 text-right">Kelebihan Bayar</th>
                                        {isAdminOrFinance && <th className="px-5 py-4 text-center">Aksi</th>}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredOverpayments.length === 0 ? (
                                        <tr>
                                            <td colSpan={isAdminOrFinance ? 9 : 8} className="px-6 py-12 text-center text-slate-400 italic font-bold text-xs">
                                                Belum ada data kelebihan bayar.
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredOverpayments.map((op: any) => (
                                            <tr key={`${op.type}-${op.id}-${op.ref}`} className="hover:bg-slate-50/70 transition-colors">
                                                <td className="px-5 py-4 whitespace-nowrap">
                                                    <div className="font-mono text-xs font-bold text-slate-700">
                                                        {isClient && (op.postingDate || op.updatedAt || op.date) ? format(new Date(op.postingDate || op.updatedAt || op.date), "dd MMM yyyy") : "..."}
                                                    </div>
                                                    {isClient && op.date && (
                                                        <div className="font-mono text-[9px] font-bold text-slate-400 mt-0.5">
                                                            Faktur: {format(new Date(op.date), "dd/MM/yy")}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-5 py-4 whitespace-nowrap">
                                                    <span className={cn(
                                                        "px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border",
                                                        op.type === "SALE"
                                                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                            : "bg-amber-50 text-amber-700 border-amber-200"
                                                    )}>
                                                        {op.type === "SALE" ? "Pelanggan (AR)" : "Supplier (AP)"}
                                                    </span>
                                                </td>
                                                <td className="px-5 py-4 font-black text-slate-900">{op.partner}</td>
                                                <td className="px-5 py-4 font-mono text-xs font-bold text-slate-600 whitespace-nowrap">
                                                    <div>{op.ref}</div>
                                                    {op.isStandaloneDeposit && (
                                                        <span className="inline-block mt-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-sans font-black uppercase tracking-wider">
                                                            Uang Muka Awal
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-4 whitespace-nowrap">
                                                    {op.bankName ? (
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] font-black border border-slate-200">
                                                                {op.bankCode}
                                                            </span>
                                                            <span className="text-xs font-bold text-slate-700">{op.bankName}</span>
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs font-mono text-slate-300">-</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-4 text-right font-mono text-xs font-bold text-slate-600 whitespace-nowrap">
                                                    {op.isStandaloneDeposit ? <span className="text-slate-400 italic">Deposit Awal</span> : formatCurrency(op.grandTotal)}
                                                </td>
                                                <td className="px-5 py-4 text-right font-mono text-xs font-black text-slate-900 whitespace-nowrap">
                                                    <div>{formatCurrency(op.paidAmount)}</div>
                                                    {op.isStandaloneDeposit && Number(op.usedAmount || 0) > 0 && (
                                                        <div className="text-[9px] font-bold text-slate-400 mt-0.5">
                                                            Terpakai: {formatCurrency(op.usedAmount)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-5 py-4 text-right whitespace-nowrap">
                                                    <span className={cn(
                                                        "px-3 py-1.5 rounded-xl font-mono text-xs font-black border",
                                                        op.type === "SALE"
                                                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                            : "bg-amber-50 text-amber-700 border-amber-200"
                                                    )}>
                                                        +{formatCurrency(op.overpayment)}
                                                    </span>
                                                </td>
                                                {isAdminOrFinance && (
                                                    <td className="px-5 py-4 text-center whitespace-nowrap">
                                                        {op.isStandaloneDeposit ? (
                                                            <button
                                                                disabled={Number(op.usedAmount || 0) > 0}
                                                                onClick={async () => {
                                                                    if (!confirm(`Hapus Uang Muka ${op.ref} (${op.partner}) sebesar ${formatCurrency(op.paidAmount)}?`)) return;
                                                                    try {
                                                                        await callAction("deleteFinanceTransaction", op.id);
                                                                        alert("Uang Muka berhasil dihapus.");
                                                                        router.refresh();
                                                                    } catch (e: any) {
                                                                        alert(e?.message || "Gagal menghapus Uang Muka.");
                                                                    }
                                                                }}
                                                                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-black rounded-xl transition-all uppercase tracking-widest inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                                                                title={Number(op.usedAmount || 0) > 0 ? "Sebagian saldo sudah dipakai melunasi faktur" : "Hapus Uang Muka ini"}
                                                            >
                                                                <Trash2 className="h-3 w-3" /> {Number(op.usedAmount || 0) > 0 ? "Terpakai" : "Hapus"}
                                                            </button>
                                                        ) : (
                                                            <button
                                                                onClick={() => handleOpenEditPayment({
                                                                    id: op.id,
                                                                    deliveryNumber: op.ref,
                                                                    receiptNumber: op.ref,
                                                                    buyerName: op.partner,
                                                                    receivedFrom: op.partner,
                                                                    total: op.grandTotal,
                                                                    paidAmount: op.paidAmount,
                                                                    paymentStatus: "PAID",
                                                                    updatedAt: op.updatedAt,
                                                                    postingDate: op.postingDate,
                                                                    bankCode: op.bankCode
                                                                }, op.type)}
                                                                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black rounded-xl transition-all uppercase tracking-widest inline-flex items-center gap-1"
                                                                title="Sesuaikan Nominal / Refund"
                                                            >
                                                                <Pencil className="h-3 w-3" /> Sesuaikan
                                                            </button>
                                                        )}
                                                    </td>
                                                )}
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {activeTab === "history" && (
                    <div className="space-y-12 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {/* Settled Invoices Section */}
                        <div className="space-y-8">
                            {/* Settled Sales (AR) */}
                            <div className="space-y-4">
                                <div className="flex items-center gap-3 px-1">
                                    <h3 className="text-sm font-black text-emerald-800 uppercase tracking-widest">History Pelunasan Piutang (AR Settlements)</h3>
                                    <div className="flex items-center gap-2 ml-auto">
                                        <select 
                                            value={arHistoryMonth}
                                            onChange={(e) => setArHistoryMonth(e.target.value)}
                                            className="text-[10px] font-black uppercase tracking-widest bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg px-3 py-1.5 outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all"
                                        >
                                            <option value="ALL">All Months</option>
                                            <option value="1">Januari</option>
                                            <option value="2">Februari</option>
                                            <option value="3">Maret</option>
                                            <option value="4">April</option>
                                            <option value="5">Mei</option>
                                            <option value="6">Juni</option>
                                            <option value="7">Juli</option>
                                            <option value="8">Agustus</option>
                                            <option value="9">September</option>
                                            <option value="10">Oktober</option>
                                            <option value="11">November</option>
                                            <option value="12">Desember</option>
                                        </select>
                                    </div>
                                </div>
                                <div className="overflow-x-auto custom-scrollbar">
                                    <table className="w-full text-sm text-left min-w-[1000px] table-fixed">
                                        <thead className="bg-emerald-50/50 text-emerald-800 border-b border-emerald-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                            <tr>
                                                <th className="px-8 py-5 w-40 whitespace-nowrap">Tgl Lunas</th>
                                                <th className="px-8 py-5">Customer</th>
                                                <th className="px-8 py-5 w-48 whitespace-nowrap">Ref Number</th>
                                                <th className="px-8 py-5 w-40 text-center whitespace-nowrap">Tipe</th>
                                                <th className="px-8 py-5 text-right w-44 whitespace-nowrap">Settled Amount</th>
                                                {isAdminOrFinance && <th className="px-8 py-5 w-44 text-center whitespace-nowrap">Aksi</th>}
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-emerald-50 text-slate-700">
                                            {filteredSettledSales.slice(0, arHistoryLimit).map((s: any) => (
                                                <tr key={`sale-${s.id}`} onClick={() => setSelectedHistoryItem({ ...s, historyType: 'AR' })} className="hover:bg-emerald-50/50 transition-all group/row cursor-pointer">
                                                    <td className="px-8 py-5 font-mono text-slate-400 font-bold tabular-nums whitespace-nowrap">
                                                        {isClient && s.updatedAt ? format(new Date(s.updatedAt), "dd/MM/yy") : "..."}
                                                    </td>
                                                    <td className="px-8 py-5">
                                                        <div className="font-black text-slate-900 tracking-tight mb-1 truncate">{s.buyerName}</div>
                                                        <div className="text-[9px] text-emerald-500 font-black font-mono uppercase tracking-widest flex items-center gap-2">
                                                            <span>Customer Payment (AR)</span>
                                                            <span className="h-1 w-1 bg-slate-300 rounded-full" />
                                                            <span className="text-slate-400">By: {s.createdBy?.name || 'Finance'}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-8 py-5 font-mono text-[10px] font-bold text-slate-500 whitespace-nowrap">{s.deliveryNumber}</td>
                                                    <td className="px-8 py-5 text-center whitespace-nowrap">
                                                        <span className="px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border bg-emerald-50 text-emerald-600 border-emerald-100">PELUNASAN</span>
                                                    </td>
                                                    <td className="px-8 py-5 text-right font-black font-mono tabular-nums tracking-tighter text-base text-emerald-600 whitespace-nowrap">
                                                        <div>{formatCurrency(Number(s.paidAmount || s.total))}</div>
                                                        {Number(s.paidAmount || 0) > Number(s.total || 0) && (
                                                            <div className="text-[9px] font-black text-indigo-600 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded-md inline-block mt-1">
                                                                +Lebih {formatCurrency(Number(s.paidAmount) - Number(s.total))}
                                                            </div>
                                                        )}
                                                    </td>
                                                    {isAdminOrFinance && (
                                                        <td className="px-8 py-5 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                                            <div className="flex items-center justify-center gap-2">
                                                                <button
                                                                    onClick={() => handleOpenEditPayment(s, 'SALE')}
                                                                    className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-black rounded-xl transition-all uppercase tracking-widest flex items-center gap-1"
                                                                    title="Edit Pelunasan"
                                                                >
                                                                    <Pencil className="h-3 w-3" /> Edit
                                                                </button>
                                                                <button
                                                                    onClick={() => {
                                                                        if (confirm(`Batalkan pelunasan piutang ini? Status akan kembali ke CREDIT.`)) {
                                                                            const id = (s.isGrouped && s.groupedIds?.length > 0) ? s.groupedIds[0] : s.id;
                                                                            setLoading(id);
                                                                            callAction("editSettledPayment", 'SALE', id, 0, new Date(), "")
                                                                                .then(() => { alert("Pelunasan berhasil dibatalkan."); router.refresh(); })
                                                                                .catch(() => alert("Gagal membatalkan pelunasan."))
                                                                                .finally(() => setLoading(null));
                                                                        }
                                                                    }}
                                                                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-black rounded-xl transition-all uppercase tracking-widest flex items-center gap-1"
                                                                    title="Batal Pelunasan"
                                                                >
                                                                    <X className="h-3 w-3" /> Batal
                                                                </button>
                                                            </div>
                                                        </td>
                                                    )}
                                                </tr>
                                            ))}
                                            {filteredSettledSales.length === 0 && (
                                                <tr>
                                                    <td colSpan={isAdminOrFinance ? 6 : 5} className="px-8 py-12 text-center text-slate-400 italic font-medium uppercase tracking-widest text-[10px]">No settled AR invoices found for {arHistoryMonth === "ALL" ? "all months" : "selected month"}</td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                    {filteredSettledSales.length > arHistoryLimit && (
                                        <div className="py-4 text-center border-t border-emerald-50">
                                            <button
                                                onClick={() => setArHistoryLimit(prev => prev + 50)}
                                                className="px-5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-black text-[10px] uppercase tracking-widest rounded-xl transition-all"
                                            >
                                                Muat Lebih Banyak AR ({Math.min(arHistoryLimit, filteredSettledSales.length)} / {filteredSettledSales.length})
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Settled Purchases (AP) */}
                            <div className="space-y-4 pt-4 border-t border-slate-100">
                                <div className="flex items-center gap-3 px-1">
                                    <h3 className="text-sm font-black text-rose-800 uppercase tracking-widest">History Pembayaran Hutang (AP Settlements)</h3>
                                    <div className="flex items-center gap-2 ml-auto">
                                        <select 
                                            value={apHistoryMonth}
                                            onChange={(e) => setApHistoryMonth(e.target.value)}
                                            className="text-[10px] font-black uppercase tracking-widest bg-rose-50 text-rose-800 border border-rose-200 rounded-lg px-3 py-1.5 outline-none focus:ring-2 focus:ring-rose-500/20 transition-all"
                                        >
                                            <option value="ALL">All Months</option>
                                            <option value="1">Januari</option>
                                            <option value="2">Februari</option>
                                            <option value="3">Maret</option>
                                            <option value="4">April</option>
                                            <option value="5">Mei</option>
                                            <option value="6">Juni</option>
                                            <option value="7">Juli</option>
                                            <option value="8">Agustus</option>
                                            <option value="9">September</option>
                                            <option value="10">Oktober</option>
                                            <option value="11">November</option>
                                            <option value="12">Desember</option>
                                        </select>
                                    </div>
                                </div>
                                <div className="overflow-x-auto custom-scrollbar">
                                    <table className="w-full text-sm text-left min-w-[1000px] table-fixed">
                                        <thead className="bg-rose-50/50 text-rose-800 border-b border-rose-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                            <tr>
                                                <th className="px-8 py-5 w-40 whitespace-nowrap">Tgl Lunas</th>
                                                <th className="px-8 py-5">Vendor</th>
                                                <th className="px-8 py-5 w-48 whitespace-nowrap">Ref Number</th>
                                                <th className="px-8 py-5 w-40 text-center whitespace-nowrap">Tipe</th>
                                                <th className="px-8 py-5 text-right w-44 whitespace-nowrap">Settled Amount</th>
                                                {isAdminOrFinance && <th className="px-8 py-5 w-44 text-center whitespace-nowrap">Aksi</th>}
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-rose-50 text-slate-700">
                                            {filteredSettledPurchases.slice(0, apHistoryLimit).map((p: any) => (
                                                <tr key={`purchase-${p.id}`} onClick={() => setSelectedHistoryItem({ ...p, historyType: 'AP' })} className="hover:bg-rose-50/50 transition-all group/row cursor-pointer">
                                                    <td className="px-8 py-5 font-mono text-slate-400 font-bold tabular-nums whitespace-nowrap">
                                                        {isClient && p.updatedAt ? format(new Date(p.updatedAt), "dd/MM/yy") : "..."}
                                                    </td>
                                                    <td className="px-8 py-5">
                                                        <div className="font-black text-slate-900 tracking-tight mb-1 truncate">{p.receivedFrom}</div>
                                                        <div className="text-[9px] text-rose-500 font-black font-mono uppercase tracking-widest flex items-center gap-2">
                                                            <span>Vendor Settlement (AP)</span>
                                                            <span className="h-1 w-1 bg-slate-300 rounded-full" />
                                                            <span className="text-slate-400">By: {p.createdBy?.name || 'Finance'}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-8 py-5 font-mono text-[10px] font-bold text-slate-500 whitespace-nowrap">{p.receiptNumber}</td>
                                                    <td className="px-8 py-5 text-center whitespace-nowrap">
                                                        <span className="px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border bg-rose-50 text-rose-600 border-rose-100">PEMBAYARAN</span>
                                                    </td>
                                                    <td className="px-8 py-5 text-right font-black font-mono tabular-nums tracking-tighter text-base text-rose-600 whitespace-nowrap">
                                                        <div>{formatCurrency(Number(p.paidAmount || p.total))}</div>
                                                        {Number(p.paidAmount || 0) > Number(p.total || 0) && (
                                                            <div className="text-[9px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md inline-block mt-1">
                                                                +Lebih {formatCurrency(Number(p.paidAmount) - Number(p.total))}
                                                            </div>
                                                        )}
                                                    </td>
                                                    {isAdminOrFinance && (
                                                        <td className="px-8 py-5 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                                            <div className="flex items-center justify-center gap-2">
                                                                <button
                                                                    onClick={() => handleOpenEditPayment(p, 'PURCHASE')}
                                                                    className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-black rounded-xl transition-all uppercase tracking-widest flex items-center gap-1"
                                                                    title="Edit Pembayaran"
                                                                >
                                                                    <Pencil className="h-3 w-3" /> Edit
                                                                </button>
                                                                <button
                                                                    onClick={() => {
                                                                        if (confirm(`Batalkan pembayaran hutang ini? Status akan kembali ke CREDIT.`)) {
                                                                            const id = p.id;
                                                                            setLoading(id);
                                                                            callAction("editSettledPayment", 'PURCHASE', id, 0, new Date(), "")
                                                                                .then(() => { alert("Pembayaran berhasil dibatalkan."); router.refresh(); })
                                                                                .catch(() => alert("Gagal membatalkan pembayaran."))
                                                                                .finally(() => setLoading(null));
                                                                        }
                                                                    }}
                                                                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-black rounded-xl transition-all uppercase tracking-widest flex items-center gap-1"
                                                                    title="Batal Pembayaran"
                                                                >
                                                                    <X className="h-3 w-3" /> Batal
                                                                </button>
                                                            </div>
                                                        </td>
                                                    )}
                                                </tr>
                                            ))}
                                            {filteredSettledPurchases.length === 0 && (
                                                <tr>
                                                    <td colSpan={isAdminOrFinance ? 6 : 5} className="px-8 py-12 text-center text-slate-400 italic font-medium uppercase tracking-widest text-[10px]">No settled AP invoices found for {apHistoryMonth === "ALL" ? "all months" : "selected month"}</td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                    {filteredSettledPurchases.length > apHistoryLimit && (
                                        <div className="py-4 text-center border-t border-rose-50">
                                            <button
                                                onClick={() => setApHistoryLimit(prev => prev + 50)}
                                                className="px-5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-black text-[10px] uppercase tracking-widest rounded-xl transition-all"
                                            >
                                                Muat Lebih Banyak AP ({Math.min(apHistoryLimit, filteredSettledPurchases.length)} / {filteredSettledPurchases.length})
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Operational Transactions Section */}
                        <div className="space-y-6 pt-6 border-t border-slate-100">
                            <div className="flex items-center gap-3 px-1">
                                <div className="h-8 w-1 bg-blue-500 rounded-full" />
                                <h3 className="text-sm font-black text-slate-800 uppercase tracking-widest">Operational & Cash Movements</h3>
                            </div>
                            <div className="overflow-x-auto custom-scrollbar">
                                <table className="w-full text-sm text-left min-w-[1000px] table-fixed hidden md:table">
                                    <thead className="bg-slate-50/50 text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-[0.2em] font-black">
                                        <tr>
                                            <th className="px-8 py-5 w-32 tracking-[0.3em]">Tgl Log</th>
                                            <th className="px-8 py-5">Main Description</th>
                                            <th className="px-8 py-5 w-40">Entry Type</th>
                                            <th className="px-8 py-5 w-40 text-right">Magnitude</th>
                                            <th className="px-8 py-5 w-48">Logged By</th>
                                            {isAdminOrFinance && <th className="px-8 py-5 text-center w-28">Actions</th>}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-50 text-slate-700">
                                        {Array.isArray(transactions) && transactions.slice(0, txHistoryLimit).map((tx: any) => (
                                            <tr key={tx.id} className="hover:bg-slate-50/80 transition-all">
                                                <td className="px-8 py-5 font-mono text-slate-400 font-bold tabular-nums">
                                                    {isClient && tx.date ? format(new Date(tx.date), "dd/MM/yy") : "..."}
                                                </td>
                                                <td className="px-8 py-5">
                                                    <div className="font-black text-slate-900 tracking-tight leading-none mb-1.5 truncate max-w-[400px]">{tx.description}</div>
                                                    <div className="text-[9px] text-slate-400 font-black font-mono uppercase tracking-widest">REF: {tx.referenceNumber || 'INTERNAL'}</div>
                                                </td>
                                                <td className="px-8 py-5">
                                                    <span className={cn(
                                                        "px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border",
                                                        tx.amount >= 0 ? "bg-emerald-50 text-emerald-600 border-emerald-100" : "bg-blue-50 text-blue-600 border-blue-100"
                                                    )}>
                                                        {tx.transactionType || (tx.amount >= 0 ? 'IN' : 'OUT')}
                                                    </span>
                                                </td>
                                                <td className={cn(
                                                    "px-8 py-5 text-right font-black font-mono tabular-nums tracking-tighter text-base",
                                                    tx.amount >= 0 ? "text-slate-900" : "text-rose-500"
                                                )}>
                                                    {formatCurrency(Math.abs(Number(tx.amount)))}
                                                </td>
                                                <td className="px-8 py-5">
                                                    <div className="text-[10px] font-black text-slate-600 uppercase tracking-widest">{tx.createdBy?.name || 'Authorized'}</div>
                                                </td>
                                                {isAdminOrFinance && (
                                                    <td className="px-8 py-5 text-center">
                                                        <div className="flex items-center justify-center gap-1">
                                                            <button
                                                                onClick={() => {
                                                                    setEditingTransaction(tx);
                                                                    setShowModal(true);
                                                                }}
                                                                className="p-2 text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all"
                                                                title="Edit Transaksi"
                                                            >
                                                                <Pencil className="h-4 w-4" />
                                                            </button>
                                                            <button
                                                                onClick={() => handleDelete(tx.id, false)}
                                                                className="p-2 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                                                                title="Hapus Transaksi"
                                                            >
                                                                <Trash2 className="h-4 w-4" />
                                                            </button>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                {Array.isArray(transactions) && transactions.length > txHistoryLimit && (
                                    <div className="py-4 text-center border-t border-slate-100">
                                        <button
                                            onClick={() => setTxHistoryLimit(prev => prev + 50)}
                                            className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-[10px] uppercase tracking-widest rounded-xl transition-all"
                                        >
                                            Muat Lebih Banyak Transaksi ({Math.min(txHistoryLimit, transactions.length)} / {transactions.length})
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === "tax_efaktur" && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {/* Header Tax */}
                        <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-3xl p-8 text-white shadow-xl relative overflow-hidden">
                            <div className="absolute top-0 right-0 w-64 h-64 bg-primary/20 rounded-full blur-[80px] -translate-y-1/2 translate-x-1/3"></div>
                            <div className="relative z-10 flex flex-col md:flex-row gap-8 justify-between">
                                <div className="space-y-2">
                                    <h3 className="text-sm font-black uppercase tracking-[0.2em] text-slate-400">Rekonsiliasi Pajak (Bulan Ini)</h3>
                                    <p className="text-3xl font-black">
                                        {formatCurrency(Math.abs(kurangLebihBayar))}
                                    </p>
                                    <div className={cn(
                                        "inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider",
                                        kurangLebihBayar > 0 ? "bg-rose-500/20 text-rose-300" : "bg-emerald-500/20 text-emerald-300"
                                    )}>
                                        {kurangLebihBayar > 0 ? "Kurang Bayar (Hutang PPN)" : "Lebih Bayar (Kompensasi)"}
                                    </div>
                                </div>
                                <div className="flex gap-4">
                                    <div className="bg-white/10 rounded-2xl p-4 min-w-[160px] border border-white/5">
                                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">PPN Keluaran</div>
                                        <div className="text-lg font-black text-blue-300">{formatCurrency(ppnKeluaran)}</div>
                                    </div>
                                    <div className="bg-white/10 rounded-2xl p-4 min-w-[160px] border border-white/5">
                                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">PPN Masukan (Kredit)</div>
                                        <div className="text-lg font-black text-amber-300">{formatCurrency(ppnMasukan)}</div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Export Buttons */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="erp-card p-6 bg-white border-slate-200 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                <div>
                                    <div className="flex items-center gap-3 mb-1">
                                        <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                                            <ArrowUpCircle className="h-5 w-5" />
                                        </div>
                                        <h4 className="font-black text-slate-900 uppercase tracking-tight text-sm">Faktur Keluaran</h4>
                                    </div>
                                    <p className="text-xs text-slate-500 pl-11">Download CSV format e-Faktur DJP untuk transaksi Penjualan.</p>
                                </div>
                                <a 
                                    href={`/api/reports/e-faktur?type=keluaran&month=${currentMonth + 1}&year=${currentYear}`} 
                                    download
                                    className="w-full sm:w-auto flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all"
                                >
                                    <Download className="h-4 w-4" /> CSV Keluaran
                                </a>
                            </div>

                            <div className="erp-card p-6 bg-white border-slate-200 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                <div>
                                    <div className="flex items-center gap-3 mb-1">
                                        <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
                                            <ArrowDownCircle className="h-5 w-5" />
                                        </div>
                                        <h4 className="font-black text-slate-900 uppercase tracking-tight text-sm">Faktur Masukan</h4>
                                    </div>
                                    <p className="text-xs text-slate-500 pl-11">Download CSV format e-Faktur DJP untuk transaksi Pembelian (Bisa Dikreditkan).</p>
                                </div>
                                <a 
                                    href={`/api/reports/e-faktur?type=masukan&month=${currentMonth + 1}&year=${currentYear}`} 
                                    download
                                    className="w-full sm:w-auto flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all"
                                >
                                    <Download className="h-4 w-4" /> CSV Masukan
                                </a>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === "bank_reconciliation" && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {/* Top Filters & Controls */}
                        <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center bg-slate-50 p-4 rounded-2xl border border-slate-100">
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-2">
                                    <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Bank:</span>
                                    <select
                                        value={selectedBank}
                                        onChange={(e) => {
                                            setSelectedBank(e.target.value);
                                            setSelectedMutationForMatching(null);
                                        }}
                                        className="text-xs font-black uppercase bg-white border border-slate-200 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-slate-900/10 transition-all cursor-pointer"
                                    >
                                        <option value="BCA 678">BCA 678</option>
                                        <option value="BCA 461">BCA 461</option>
                                        <option value="BCA 718 (PKP)">BCA 718 (PKP)</option>
                                        <option value="Maybank 269">Maybank 269</option>
                                        <option value="Maybank 736">Maybank 736</option>
                                    </select>
                                </div>
                                <div className="flex bg-slate-200/60 p-1 rounded-xl gap-1">
                                    <button
                                        onClick={() => setReconFilterReconciled(false)}
                                        className={cn(
                                            "px-4 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all",
                                            !reconFilterReconciled ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                                        )}
                                    >
                                        Belum Cocok
                                    </button>
                                    <button
                                        onClick={() => setReconFilterReconciled(true)}
                                        className={cn(
                                            "px-4 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all",
                                            reconFilterReconciled ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                                        )}
                                    >
                                        Sudah Cocok
                                    </button>
                                </div>
                            </div>
                            
                            {isAdminOrFinance && (
                                <div className="flex items-center gap-2">
                                    {bankMutations.filter((m: any) => m.bank === selectedBank).length > 0 && (
                                        <button
                                            onClick={async () => {
                                                const count = bankMutations.filter((m: any) => m.bank === selectedBank).length;
                                                if (!confirm(`Hapus semua ${count} data mutasi bank ${selectedBank}? Tindakan ini tidak dapat dibatalkan.`)) return;
                                                try {
                                                    setLoading("deleting-all");
                                                    const res = await callAction("deleteBankMutationsByBank", selectedBank);
                                                    alert(`Berhasil menghapus ${res.deletedCount} mutasi bank ${selectedBank}.`);
                                                    router.refresh();
                                                } catch {
                                                    alert("Gagal menghapus data mutasi bank.");
                                                } finally {
                                                    setLoading(null);
                                                }
                                            }}
                                            disabled={loading === "deleting-all"}
                                            className="flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-black text-[10px] uppercase tracking-widest cursor-pointer shadow-md transition-all disabled:opacity-50"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            {loading === "deleting-all" ? "Menghapus..." : `Hapus Semua Data ${selectedBank}`}
                                        </button>
                                    )}
                                    <label className="flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-[10px] uppercase tracking-widest cursor-pointer shadow-md hover:shadow-slate-900/10 hover:scale-102 transition-all">
                                        <Download className="h-3.5 w-3.5" /> Import Mutasi Bank
                                        <input
                                            type="file"
                                            accept=".xlsx,.xls,.csv"
                                            onChange={handleFileUpload}
                                            className="hidden"
                                        />
                                    </label>
                                </div>
                            )}
                        </div>

                        {/* Main Reconciliation Grid */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            {/* Left Panel: Bank Mutations List */}
                            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-100 p-6 shadow-sm flex flex-col min-h-[500px]">
                                <div className="mb-4">
                                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">
                                        Mutasi Bank Rekening {selectedBank} ({bankMutations.filter((m: any) => m.bank === selectedBank && m.isReconciled === reconFilterReconciled).length} data)
                                    </h4>
                                    <p className="text-[10px] text-slate-500">
                                        {reconFilterReconciled 
                                            ? "Daftar mutasi rekening koran yang sudah terhubung dengan transaksi kas ERP."
                                            : "Klik salah satu baris mutasi koran di bawah untuk mencari kecocokan transaksi kas internal ERP."
                                        }
                                    </p>
                                </div>

                                <div className="overflow-x-auto custom-scrollbar flex-1">
                                    <table className="w-full text-xs text-left min-w-[600px] table-fixed">
                                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-100 text-[10px] uppercase tracking-wider font-black font-sans">
                                            <tr>
                                                <th className="px-4 py-3 w-28 whitespace-nowrap">Tanggal</th>
                                                <th className="px-4 py-3">Keterangan</th>
                                                <th className="px-4 py-3 w-16 text-center whitespace-nowrap">Tipe</th>
                                                <th className="px-4 py-3 w-32 text-right whitespace-nowrap">Nominal</th>
                                                <th className="px-4 py-3 w-24 text-center whitespace-nowrap">Aksi</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-50 text-slate-700">
                                            {bankMutations
                                                .filter((m: any) => m.bank === selectedBank && m.isReconciled === reconFilterReconciled)
                                                .map((m: any) => {
                                                    const isSelected = selectedMutationForMatching?.id === m.id;
                                                    return (
                                                        <tr 
                                                            key={m.id} 
                                                            onClick={() => !m.isReconciled && setSelectedMutationForMatching(isSelected ? null : m)}
                                                            className={cn(
                                                                "transition-all cursor-pointer",
                                                                isSelected 
                                                                    ? "bg-amber-50 hover:bg-amber-100/80 border-l-4 border-amber-500" 
                                                                    : "hover:bg-slate-50"
                                                            )}
                                                        >
                                                            <td className="px-4 py-3.5 font-mono text-slate-400 font-bold whitespace-nowrap">
                                                                {format(new Date(m.date), "dd/MM/yyyy")}
                                                            </td>
                                                            <td className="px-4 py-3.5">
                                                                <div className="font-bold text-slate-900 truncate" title={m.description}>
                                                                    {m.description}
                                                                </div>
                                                                {m.isReconciled && m.financeTransaction && (
                                                                    <div className="text-[9px] text-slate-400 mt-1 font-mono">
                                                                        Matched: {m.financeTransaction.referenceNumber || "No Ref"} ({m.financeTransaction.description})
                                                                    </div>
                                                                )}
                                                            </td>
                                                            <td className="px-4 py-3.5 text-center whitespace-nowrap">
                                                                {m.type === "CR" ? (
                                                                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-emerald-50 text-emerald-600 border border-emerald-100 uppercase">
                                                                        CR
                                                                    </span>
                                                                ) : (
                                                                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-rose-50 text-rose-600 border border-rose-100 uppercase">
                                                                        DB
                                                                    </span>
                                                                )}
                                                            </td>
                                                            <td className="px-4 py-3.5 text-right font-mono font-black text-slate-900 whitespace-nowrap">
                                                                {formatCurrency(Number(m.amount))}
                                                            </td>
                                                            <td className="px-4 py-3.5 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                                                {m.isReconciled ? (
                                                                    <div className="flex items-center gap-1.5">
                                                                        <button
                                                                            onClick={() => handleUnreconcile(m.id)}
                                                                            className="px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-black rounded-lg transition-all uppercase tracking-wider border border-rose-100 cursor-pointer"
                                                                        >
                                                                            Batal
                                                                        </button>
                                                                        {isAdminOrFinance && (
                                                                            <button
                                                                                onClick={async () => {
                                                                                    if (!confirm('Hapus baris mutasi ini secara permanen?')) return;
                                                                                    try {
                                                                                        await callAction("deleteBankMutation", m.id);
                                                                                        router.refresh();
                                                                                    } catch { alert("Gagal menghapus mutasi."); }
                                                                                }}
                                                                                className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-500 rounded-lg border border-rose-100 transition-all cursor-pointer"
                                                                                title="Hapus mutasi ini"
                                                                            >
                                                                                <Trash2 className="h-3 w-3" />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                ) : (
                                                                    <div className="flex items-center gap-1.5">
                                                                        <button
                                                                            onClick={() => setSelectedMutationForMatching(isSelected ? null : m)}
                                                                            className={cn(
                                                                                "px-2 py-1.5 text-[10px] font-black rounded-lg transition-all uppercase tracking-wider border cursor-pointer",
                                                                                isSelected
                                                                                    ? "bg-amber-500 text-white border-amber-500 hover:bg-amber-600"
                                                                                    : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                                                                            )}
                                                                        >
                                                                            {isSelected ? "Dipilih" : "Match"}
                                                                        </button>
                                                                        {isAdminOrFinance && (
                                                                            <button
                                                                                onClick={async () => {
                                                                                    if (!confirm('Hapus baris mutasi ini secara permanen?')) return;
                                                                                    try {
                                                                                        await callAction("deleteBankMutation", m.id);
                                                                                        router.refresh();
                                                                                    } catch { alert("Gagal menghapus mutasi."); }
                                                                                }}
                                                                                className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-500 rounded-lg border border-rose-100 transition-all cursor-pointer"
                                                                                title="Hapus mutasi ini"
                                                                            >
                                                                                <Trash2 className="h-3 w-3" />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            {bankMutations.filter((m: any) => m.bank === selectedBank && m.isReconciled === reconFilterReconciled).length === 0 && (
                                                <tr>
                                                    <td colSpan={5} className="px-4 py-12 text-center text-slate-400 italic uppercase tracking-widest text-[10px]">
                                                        Tidak ada mutasi bank ditemukan. Silakan upload mutasi baru.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            {/* Right Panel: Reconciliation Workspace */}
                            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-100 p-6 shadow-sm flex flex-col min-h-[500px]">
                                {!selectedMutationForMatching ? (
                                    <div className="flex flex-col items-center justify-center flex-1 text-center p-8 text-slate-500">
                                        <div className="p-4 bg-slate-50 rounded-2xl mb-4 border border-slate-100">
                                            <Landmark className="h-8 w-8 text-slate-400" />
                                        </div>
                                        <h4 className="text-xs font-black text-slate-800 uppercase tracking-widest mb-2">Pilih Mutasi Koran</h4>
                                        <p className="text-[10px] text-slate-500 max-w-xs leading-relaxed">
                                            Klik tombol <strong>"Match"</strong> pada salah satu baris mutasi bank di panel sebelah kiri untuk mulai mencari pasangan transaksi kas internal ERP.
                                        </p>
                                    </div>
                                ) : (
                                    <div className="space-y-6 flex flex-col flex-1">
                                        {/* Selected Mutation Info Card */}
                                        <div className="bg-amber-50/50 border border-amber-200/60 rounded-2xl p-4 space-y-3 relative overflow-hidden">
                                            <div className="absolute top-0 right-0 p-2">
                                                <button 
                                                    onClick={() => setSelectedMutationForMatching(null)}
                                                    className="text-slate-400 hover:text-slate-600 transition-all cursor-pointer"
                                                >
                                                    <X className="h-4 w-4" />
                                                </button>
                                            </div>
                                            <span className="px-2 py-0.5 rounded-full text-[8px] font-black bg-amber-500 text-white leading-none uppercase tracking-wider">
                                                Mutasi Terpilih
                                            </span>
                                            
                                            <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                                                <div>
                                                    <span className="text-[9px] font-bold text-slate-400 uppercase block tracking-wider">Tanggal Mutasi</span>
                                                    <span className="font-mono font-black text-slate-800">
                                                        {format(new Date(selectedMutationForMatching.date), "dd MMMM yyyy")}
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[9px] font-bold text-slate-400 uppercase block tracking-wider">Nominal</span>
                                                    <span className="font-mono font-black text-slate-900 text-sm">
                                                        {formatCurrency(Number(selectedMutationForMatching.amount))}
                                                    </span>
                                                </div>
                                            </div>
                                            <div>
                                                <span className="text-[9px] font-bold text-slate-400 uppercase block tracking-wider">Keterangan Bank</span>
                                                <span className="text-[10px] font-black text-slate-700 block leading-tight">
                                                    {selectedMutationForMatching.description}
                                                </span>
                                            </div>

                                            <div className="flex gap-2 pt-2">
                                                <button
                                                    onClick={() => handleQuickRecord(selectedMutationForMatching)}
                                                    className="flex-1 px-3 py-2 bg-slate-950 hover:bg-slate-800 text-white rounded-xl font-black text-[9px] uppercase tracking-wider text-center transition-all cursor-pointer"
                                                >
                                                    Pencatatan Cepat (Buat Transaksi ERP)
                                                </button>
                                            </div>
                                        </div>

                                        {/* ERP Candidate Transactions Title and Search */}
                                        <div className="space-y-3 flex-1 flex flex-col">
                                            <div className="flex justify-between items-center">
                                                <h4 className="text-xs font-black text-slate-800 uppercase tracking-widest">
                                                    Daftar Transaksi Kas/Bank ERP
                                                </h4>
                                            </div>

                                            {/* Search bar inside right pane */}
                                            <div className="relative">
                                                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                                                <input
                                                    type="text"
                                                    value={bankReconSearchQuery}
                                                    onChange={(e) => setBankReconSearchQuery(e.target.value)}
                                                placeholder="Cari deskripsi, referensi, nominal..."
                                                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-4 py-2 outline-none focus:ring-2 focus:ring-slate-900/10 transition-all font-medium"
                                                />
                                            </div>

                                            {/* Candidates Container */}
                                            <div className="flex-1 overflow-y-auto max-h-[350px] space-y-3 pr-1 custom-scrollbar">
                                                {(() => {
                                                    const mutDesc = (selectedMutationForMatching.description || "").toLowerCase();
                                                    const mutAmount = Number(selectedMutationForMatching.amount);

                                                    // Filter unmatched candidates
                                                    const unmatchedErpTx = transactions
                                                        .filter((tx: any) => {
                                                            const isLinked = bankMutations.some((m: any) => m.transactionId === tx.id);
                                                            const queryLower = bankReconSearchQuery.toLowerCase();
                                                            const matchQuery = !queryLower ||
                                                                (tx.description || "").toLowerCase().includes(queryLower) ||
                                                                (tx.referenceNumber || "").toLowerCase().includes(queryLower) ||
                                                                String(Math.round(Number(tx.amount))).includes(queryLower);
                                                            return !isLinked && matchQuery;
                                                        })
                                                        .map((tx: any) => {
                                                            const txAmount = Math.abs(Number(tx.amount));
                                                            const isAmountMatch = txAmount === mutAmount;
                                                            const isAmountClose = Math.abs(txAmount - mutAmount) / (mutAmount || 1) < 0.01;

                                                            // Days difference
                                                            const diffTime = Math.abs(new Date(tx.date).getTime() - new Date(selectedMutationForMatching.date).getTime());
                                                            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                                                            // Check if vendor/supplier/buyer name appears in bank description
                                                            const txDesc = (tx.description || "").toLowerCase();
                                                            const txRef = (tx.referenceNumber || "").toLowerCase();
                                                            
                                                            // Extract keywords from transaction description (words > 3 chars)
                                                            const txWords = txDesc.split(/[\s\/\-\(]+/).filter((w: string) => w.length > 3);
                                                            const nameMatches = txWords.filter((w: string) => mutDesc.includes(w));
                                                            const hasNameMatch = nameMatches.length > 0;
                                                            const hasRefMatch = txRef && mutDesc.includes(txRef);

                                                            // Score: amount match = 1000, name keyword match = 200/keyword, ref match = 300, subtract days
                                                            let score = 0;
                                                            if (isAmountMatch) score += 1000;
                                                            else if (isAmountClose) score += 700;
                                                            score += nameMatches.length * 200;
                                                            if (hasRefMatch) score += 300;
                                                            score -= diffDays * 2;

                                                            return { ...tx, isAmountMatch, isAmountClose, diffDays, score, hasNameMatch, nameMatches, hasRefMatch };
                                                        })
                                                        .filter((tx: any) => bankReconSearchQuery || tx.score > -100)
                                                        .sort((a: any, b: any) => b.score - a.score)
                                                        .slice(0, 20); // show max 20 candidates

                                                    if (unmatchedErpTx.length === 0) {
                                                        return (
                                                            <div className="text-center text-slate-400 py-8 text-[10px] italic uppercase tracking-wider">
                                                                Tidak ada transaksi kas ERP yang cocok ditemukan.<br/>
                                                                <span className="text-[9px] normal-case not-italic text-slate-300 mt-1 block">Coba ketik nominal atau nama vendor di kotak pencarian</span>
                                                            </div>
                                                        );
                                                    }

                                                    return unmatchedErpTx.map((tx: any) => (
                                                        <div 
                                                            key={tx.id} 
                                                            className={cn(
                                                                "border rounded-2xl p-4 transition-all flex flex-col space-y-3",
                                                                tx.isAmountMatch
                                                                    ? "border-emerald-200 bg-emerald-50/20 shadow-sm"
                                                                    : tx.isAmountClose
                                                                    ? "border-amber-200 bg-amber-50/20"
                                                                    : "border-slate-100 hover:border-slate-200 bg-white"
                                                            )}
                                                        >
                                                            <div className="flex justify-between items-start">
                                                                <div className="flex-1 min-w-0">
                                                                    <span className="font-mono text-[9px] font-bold text-slate-400 block uppercase">
                                                                        {format(new Date(tx.date), "dd/MM/yyyy")} • {tx.referenceNumber || "-"}
                                                                    </span>
                                                                    <span className="font-black text-slate-900 text-xs block pt-0.5 truncate" title={tx.description}>
                                                                        {tx.description}
                                                                    </span>
                                                                </div>
                                                                
                                                                <div className="flex flex-col gap-1 ml-2 shrink-0">
                                                                    {tx.isAmountMatch && (
                                                                        <span className="px-2 py-0.5 rounded-full text-[8px] font-black bg-emerald-500 text-white uppercase tracking-wider whitespace-nowrap">
                                                                            ✓ Nominal Sama
                                                                        </span>
                                                                    )}
                                                                    {tx.isAmountClose && !tx.isAmountMatch && (
                                                                        <span className="px-2 py-0.5 rounded-full text-[8px] font-black bg-amber-400 text-white uppercase tracking-wider whitespace-nowrap">
                                                                            ≈ Nominal Mirip
                                                                        </span>
                                                                    )}
                                                                    {tx.hasNameMatch && (
                                                                        <span className="px-2 py-0.5 rounded-full text-[8px] font-black bg-blue-100 text-blue-700 uppercase tracking-wider whitespace-nowrap">
                                                                            ✓ Nama Cocok
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>

                                                            <div className="flex justify-between items-end border-t border-slate-100/50 pt-2.5">
                                                                <div>
                                                                    <span className="text-[8px] text-slate-400 block uppercase tracking-wider">Nilai Transaksi ERP</span>
                                                                    <span className={cn(
                                                                        "font-mono font-black text-xs",
                                                                        tx.transactionType === "IN" ? "text-emerald-600" : "text-rose-600"
                                                                    )}>
                                                                        {tx.transactionType === "IN" ? "+" : "-"}{formatCurrency(Math.abs(Number(tx.amount)))}
                                                                    </span>
                                                                    {tx.diffDays > 0 && (
                                                                        <span className="text-[8px] text-slate-400 block">{tx.diffDays} hari dari tanggal mutasi</span>
                                                                    )}
                                                                </div>

                                                                <button
                                                                    onClick={() => handleReconcile(selectedMutationForMatching.id, tx.id)}
                                                                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer"
                                                                >
                                                                    Hubungkan
                                                                </button>
                                                            </div>
                                                        </div>
                                                    ));
                                                })()}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Partner Summaries & Insights */}
            {(activeTab === "ap" || activeTab === "ar") && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                    <div className="lg:col-span-2 erp-card overflow-hidden bg-white/40">
                        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                            <h3 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">
                                {activeTab === "ap" ? "Top Creditor Entities" : "Top Debtors / Active Accounts"}
                            </h3>
                            <button className="text-[10px] font-black text-primary uppercase tracking-widest hover:underline">View All Balances</button>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm text-left">
                                <thead className="bg-slate-50/50 text-[9px] font-black uppercase tracking-widest text-slate-400">
                                    <tr>
                                        <th className="px-8 py-4">Counterparty</th>
                                        <th className="px-8 py-4 text-right">Commitment Value</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {(activeTab === "ap" ? vendors : customers).slice(0, 8).map((v: any) => (
                                        <tr key={v.id} className="hover:bg-white/60 transition-colors">
                                            <td className="px-8 py-4 font-bold text-slate-700">{v.name}</td>
                                            <td className={cn(
                                                "px-8 py-4 text-right font-black font-mono tabular-nums tracking-tighter",
                                                activeTab === "ap" ? "text-rose-500" : "text-emerald-500"
                                            )}>
                                                {formatCurrency(v.balance || 0)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    
                    {/* Visual Insight Card (placeholder for future charts) */}
                    <div className="erp-card p-8 bg-slate-900 text-white relative overflow-hidden flex flex-col justify-between">
                        <div className="absolute top-0 right-0 p-8 opacity-10">
                            <Banknote className="h-40 w-40" />
                        </div>
                        <div className="relative z-10">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Liquidity Snapshot</p>
                            <h4 className="text-2xl font-black tracking-tight">{activeTab === "ap" ? 'Liability Portfolio' : 'Receivable Health'}</h4>
                        </div>
                        <div className="relative z-10 mt-12 space-y-6">
                            <div className="flex justify-between items-end border-b border-white/10 pb-4">
                                <span className="text-xs font-bold text-slate-400">Aging {">"} 30 Days</span>
                                <span className="text-xl font-black tabular-nums">{formatCurrency(0)}</span>
                            </div>
                            <div className="flex justify-between items-end border-b border-white/10 pb-4">
                                <span className="text-xs font-bold text-slate-400">Due This Week</span>
                                <span className="text-xl font-black tabular-nums">{formatCurrency(activeTab === "ap" ? totalHutang : totalPiutang)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Account Matrix for Ledger */}
            {activeTab === "ledger" && (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 px-1">
                    {Array.isArray(accounts) && accounts.map((account: any) => (
                        <div key={account.id} className="erp-card p-5 bg-white/60 hover:border-primary/40 transition-all group cursor-pointer border-slate-200/50">
                            <div className="flex justify-between items-start mb-4">
                                <div className="text-[9px] font-black font-mono text-slate-400 uppercase tracking-widest bg-slate-100 px-1.5 py-0.5 rounded-md group-hover:bg-primary group-hover:text-white transition-colors">{account.code}</div>
                                <Wallet className="h-3.5 w-3.5 text-slate-300 group-hover:text-primary transition-colors" />
                            </div>
                            <h3 className="text-[11px] font-black text-slate-800 leading-tight mb-2 uppercase tracking-tight line-clamp-1">{account.name}</h3>
                            <p className="text-sm font-black font-mono text-slate-900 tracking-tighter tabular-nums">{formatCurrency(account.balance || 0)}</p>
                        </div>
                    ))}
                </div>
            )}
            </div>

            {/* Premium Modals Handling */}
            <OperationalModal
                isOpen={showModal}
                onClose={() => {
                    setShowModal(false);
                    setEditingTransaction(null);
                    router.refresh();
                }}
                coa={accounts}
                transaction={editingTransaction || undefined}
            />

            {showPreview && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-300" onClick={() => setShowPreview(false)} />
                    <div className="relative w-full max-w-6xl bg-white rounded-[3rem] shadow-2xl overflow-hidden h-[90vh] flex flex-col animate-in zoom-in-95 duration-300">
                        <div className="p-8 border-b border-slate-100 flex items-center justify-between bg-slate-50 flex-shrink-0">
                            <div className="flex items-center gap-4">
                                <div className="p-3 bg-white rounded-2xl shadow-sm border border-slate-100 text-primary">
                                    <Eye className="h-5 w-5" />
                                </div>
                                <div>
                                    <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight">{previewTitle}</h3>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Internal Verification Engine</p>
                                </div>
                            </div>
                            <button onClick={() => setShowPreview(false)} className="p-3 hover:bg-white hover:text-rose-500 rounded-2xl transition-all"><X className="h-6 w-6" /></button>
                        </div>
                        <div className="flex-1 overflow-auto p-12 custom-scrollbar">
                            <ReportPreviewModal
                                title={previewTitle}
                                data={previewData}
                                onClose={() => setShowPreview(false)}
                                onExport={handleExport}
                            />
                        </div>
                    </div>
                </div>
            )}

            {selectedHistoryItem && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-300" onClick={() => setSelectedHistoryItem(null)} />
                    <div className="relative w-full max-w-4xl bg-white rounded-[3rem] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300">
                        <div className={cn(
                            "p-8 border-b border-slate-100 flex items-center justify-between",
                            selectedHistoryItem.historyType === 'AR' ? "bg-emerald-50/50" : "bg-rose-50/50"
                        )}>
                            <div className="flex items-center gap-4">
                                <div className={cn(
                                    "p-3 rounded-2xl shadow-sm border",
                                    selectedHistoryItem.historyType === 'AR' ? "bg-white text-emerald-600 border-emerald-100" : "bg-white text-rose-600 border-rose-100"
                                )}>
                                    <Clock className="h-5 w-5" />
                                </div>
                                <div>
                                    <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight">{selectedHistoryItem.historyType === 'AR' ? 'AR Settlement Detail' : 'AP Settlement Detail'}</h3>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Verified History Log</p>
                                </div>
                            </div>
                            <button onClick={() => setSelectedHistoryItem(null)} className="p-3 hover:bg-white hover:text-rose-500 rounded-2xl transition-all"><X className="h-6 w-6" /></button>
                        </div>
                        
                        <div className="p-10 space-y-8 overflow-y-auto max-h-[70vh] custom-scrollbar">
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                                <div className="space-y-1">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Doc Number</p>
                                    <p className="font-black text-slate-900">{selectedHistoryItem.deliveryNumber || selectedHistoryItem.receiptNumber}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Counterparty</p>
                                    <p className="font-black text-slate-900">{selectedHistoryItem.buyerName || selectedHistoryItem.receivedFrom}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Settlement Date</p>
                                    <p className="font-black text-slate-900">{selectedHistoryItem.updatedAt ? format(new Date(selectedHistoryItem.updatedAt), "dd MMMM yyyy") : "-"}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Verified By</p>
                                    <p className="font-black text-emerald-600">{selectedHistoryItem.createdBy?.name || 'Finance Authorized'}</p>
                                </div>
                            </div>

                            <div className="erp-card overflow-hidden">
                                <table className="w-full text-sm">
                                    <thead className="bg-slate-50 text-[10px] font-black text-slate-400 uppercase tracking-widest">
                                        <tr>
                                            <th className="px-6 py-4 text-left">Product SKU & Name</th>
                                            <th className="px-6 py-4 text-center">Qty</th>
                                            <th className="px-6 py-4 text-right">Price</th>
                                            <th className="px-6 py-4 text-right">Subtotal</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {selectedHistoryItem.items?.map((item: any, idx: number) => (
                                            <tr key={idx}>
                                                <td className="px-6 py-4">
                                                    <div className="font-black font-mono text-slate-900 leading-none mb-1">{item.product?.sku}</div>
                                                    <div className="text-[10px] font-bold text-slate-400 uppercase truncate max-w-[250px]">{item.product?.name}</div>
                                                </td>
                                                <td className="px-6 py-4 text-center font-black font-mono tabular-nums">{item.quantity} {item.uom || item.product?.uom}</td>
                                                <td className="px-6 py-4 text-right font-black font-mono tabular-nums text-slate-500">{formatCurrency(Number(item.purchasePrice || item.salesPrice || 0))}</td>
                                                <td className="px-6 py-4 text-right font-black font-mono tabular-nums text-slate-900">{formatCurrency(Number(item.quantity) * Number(item.purchasePrice || item.salesPrice || 0))}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot className="bg-slate-50/50 font-black">
                                        <tr>
                                            <td colSpan={3} className="px-6 py-4 text-right text-slate-500 uppercase text-[10px]">Grand Total Settled</td>
                                            <td className="px-6 py-4 text-right font-mono text-lg tracking-tighter text-slate-900">{formatCurrency(Number(selectedHistoryItem.total || selectedHistoryItem.grandTotal || 0))}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </div>
                        {(selectedHistoryItem.historyType === 'AR' || selectedHistoryItem.historyType === 'AP') && isAdminOrFinance && (
                            <div className="bg-slate-50 px-10 py-6 border-t border-slate-100 flex items-center justify-end gap-3">
                                <button
                                    onClick={() => {
                                        const isAR = selectedHistoryItem.historyType === 'AR';
                                        const type = isAR ? 'SALE' : 'PURCHASE';
                                        const labelType = isAR ? 'pelunasan piutang' : 'pembayaran hutang';
                                        if (confirm(`Apakah Anda yakin ingin membatalkan ${labelType} ini? Status pembayaran akan dikembalikan menjadi CREDIT dan jurnal pembayaran akan dihapus.`)) {
                                            const id = selectedHistoryItem.id;
                                            setSelectedHistoryItem(null);
                                            setLoading(id);
                                            callAction("editSettledPayment", type, id, 0, new Date(), "")
                                                .then(() => {
                                                    alert("Pembayaran/pelunasan berhasil dibatalkan.");
                                                    router.refresh();
                                                })
                                                .catch(() => alert("Gagal membatalkan pembayaran/pelunasan."))
                                                .finally(() => setLoading(null));
                                        }
                                    }}
                                    className="px-6 py-3 border-2 border-rose-100 hover:border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-black rounded-2xl transition-all uppercase tracking-widest"
                                >
                                    Batal Pelunasan
                                </button>
                                <button
                                    onClick={() => handleOpenEditPayment(selectedHistoryItem, selectedHistoryItem.historyType === 'AR' ? 'SALE' : 'PURCHASE')}
                                    className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black rounded-2xl transition-all uppercase tracking-widest shadow-lg shadow-emerald-500/20"
                                >
                                    Edit Pelunasan
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Edit Settled AR/AP Payment Modal */}
            {editPaymentModal && (() => {
                if (!editPaymentModal) return null;
                const remaining = editPaymentModal.total;
                const currentAmount = Number(editPaymentAmount) || 0;
                const overpayment = Math.max(0, currentAmount - remaining);
                const isLunas = currentAmount >= remaining;
                const isValid = currentAmount >= 0; // 0 = batal, > remaining = kelebihan bayar
                const isAR = editPaymentModal.type === "SALE";

                return (
                    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
                        <div className="absolute inset-0" onClick={() => setEditPaymentModal(null)} />
                        <div className="relative w-full max-w-lg bg-white rounded-[2.5rem] shadow-2xl overflow-hidden animate-in slide-in-from-bottom-10 sm:zoom-in-95 duration-300">
                            {/* Visual Header */}
                            <div className={cn("p-8 text-white relative", isAR ? "bg-emerald-950" : "bg-rose-950")}>
                                <div className="absolute top-0 right-0 p-8 opacity-10">
                                    <Banknote className="h-24 w-24" />
                                </div>
                                <div className="relative z-10">
                                    <h3 className="text-2xl font-black tracking-tight uppercase">{isAR ? 'Edit Pelunasan Piutang' : 'Edit Pembayaran Hutang'}</h3>
                                    <p className={cn("text-[10px] font-black uppercase tracking-[0.2em] mt-1", isAR ? "text-emerald-400" : "text-rose-400")}>
                                        {isAR ? 'Adjust Settled AR details' : 'Adjust Settled AP details'}
                                    </p>
                                </div>
                            </div>

                            <div className="p-8 space-y-8">
                                {/* Account Context Cards */}
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 flex flex-col justify-between h-20">
                                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                                            {isAR ? 'No. SJ / Invoice' : 'No. LPB / Invoice'}
                                        </span>
                                        <span className="text-[11px] font-black text-slate-900 leading-tight">{editPaymentModal.deliveryNumber}</span>
                                    </div>
                                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 flex flex-col justify-between h-20">
                                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                                            {isAR ? 'Buyer' : 'Supplier'}
                                        </span>
                                        <span className="text-[11px] font-black text-slate-900 leading-tight">{editPaymentModal.buyerName}</span>
                                    </div>
                                </div>

                                {/* Financial Detail */}
                                <div className="space-y-4">
                                     <div className={cn("flex justify-between items-center p-6 rounded-[2rem] border border-dashed", 
                                         isAR ? "bg-emerald-50/50 border-emerald-100 text-emerald-600" : "bg-rose-50/50 border-rose-100 text-rose-600"
                                     )}>
                                        <span className="text-[11px] font-black uppercase tracking-widest">Total Invoice</span>
                                        <span className={cn("text-2xl font-black font-mono tabular-nums tracking-tighter", isAR ? "text-emerald-700" : "text-rose-700")}>
                                            {formatCurrency(remaining)}
                                        </span>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Jumlah Pembayaran</label>
                                        <div className="relative">
                                            <span className="absolute left-6 top-1/2 -translate-y-1/2 text-lg font-black text-slate-300">Rp</span>
                                            <input
                                                type="number"
                                                value={editPaymentAmount}
                                                onChange={e => setEditPaymentAmount(e.target.value)}
                                                className="w-full bg-slate-50 border-2 border-slate-100 rounded-[2rem] p-6 pl-14 text-2xl font-black font-mono text-slate-900 outline-none focus:border-primary transition-all shadow-inner"
                                                placeholder="0.00"
                                            />
                                        </div>
                                        {currentAmount > 0 && (
                                            <div className="px-2 space-y-2">
                                                <p className={cn("text-[10px] font-black uppercase tracking-widest px-2", overpayment > 0 ? "text-indigo-600" : isLunas ? "text-emerald-500" : "text-blue-500")}>
                                                    {overpayment > 0
                                                        ? `✓ Pelunasan Penuh • Kelebihan Bayar: ${formatCurrency(overpayment)}`
                                                        : isLunas
                                                            ? "✓ Pelunasan Penuh"
                                                            : <span>{isAR ? 'Sisa Piutang' : 'Sisa Hutang'}: <span className="font-mono">{formatCurrency(remaining - currentAmount)}</span></span>}
                                                </p>
                                                {overpayment > 0 && (
                                                    <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold leading-relaxed">
                                                        💡 Kelebihan bayar sebesar <span className="font-mono font-black">{formatCurrency(overpayment)}</span> akan otomatis dicatat di menu <strong>Kelebihan Bayar</strong> ({isAR ? "Deposit Pelanggan / Akun 205" : "Deposit Supplier / Akun 111"}).
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        {currentAmount === 0 && (
                                            <div className="px-4">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-rose-500">
                                                    ⚠ Nilai 0 berarti membatalkan {isAR ? 'pelunasan' : 'pembayaran'} sepenuhnya.
                                                </p>
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex gap-2">
                                        {[0.25, 0.5, 0.75, 1].map((pct) => (
                                            <button
                                                key={pct}
                                                type="button"
                                                onClick={() => setEditPaymentAmount(String(Math.round(remaining * pct)))}
                                                className="px-3 py-2 bg-slate-100 text-slate-500 text-[10px] font-black rounded-xl hover:bg-slate-200 transition-colors uppercase tracking-[0.1em]"
                                            >
                                                {pct === 1 ? 'MAX' : `${pct * 100}%`}
                                            </button>
                                        ))}
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Status Pelunasan</label>
                                        <div className="grid grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                onClick={() => setEditPaymentStatusChoice("PARTIAL")}
                                                className={cn(
                                                    "p-3.5 rounded-2xl border-2 text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer",
                                                    editPaymentStatusChoice === "PARTIAL"
                                                        ? "border-amber-500 bg-amber-50 text-amber-700 shadow-sm"
                                                        : "border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100"
                                                )}
                                            >
                                                <Clock className="h-3.5 w-3.5" />
                                                <span>Belum Lunas (Parsial)</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setEditPaymentStatusChoice("PAID")}
                                                className={cn(
                                                    "p-3.5 rounded-2xl border-2 text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer",
                                                    editPaymentStatusChoice === "PAID"
                                                        ? "border-emerald-500 bg-emerald-50 text-emerald-700 shadow-sm"
                                                        : "border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100"
                                                )}
                                            >
                                                <CheckCircle2 className="h-3.5 w-3.5" />
                                                <span>Sudah Lunas (PAID)</span>
                                            </button>
                                        </div>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Akun Bank / Kas</label>
                                        <select 
                                            value={editBankId} 
                                            onChange={e => setEditBankId(e.target.value)}
                                            className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-4 text-[11px] font-black text-slate-900 uppercase tracking-[0.1em] outline-none focus:border-primary transition-all"
                                        >
                                            <option value="">-- Pilih Rekening / Kas --</option>
                                            {accounts.filter(a => ['101', '106', '107', '108', '109'].includes(a.code) || a.id === editBankId).map(acc => (
                                                <option key={acc.id} value={acc.id}>{acc.name} ({acc.code})</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Posting Date</label>
                                        <div className="relative">
                                            <Calendar className="absolute left-5 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                                            <input
                                                type="date"
                                                value={editPaymentDate}
                                                onChange={e => setEditPaymentDate(e.target.value)}
                                                className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-4 pl-12 text-[11px] font-black font-mono text-slate-600 uppercase tracking-[0.2em] outline-none focus:border-primary transition-all"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="flex gap-4 pt-4">
                                    <button
                                        type="button"
                                        onClick={() => setEditPaymentModal(null)}
                                        className="flex-1 py-4 text-[11px] font-black text-slate-400 uppercase tracking-widest hover:bg-slate-50 rounded-2xl transition-all"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!isValid}
                                        onClick={handleEditPaymentSubmit}
                                        className={cn(
                                            "flex-1 text-white text-[11px] font-black rounded-2xl uppercase tracking-widest py-4 shadow-xl disabled:opacity-50",
                                            isAR ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20" : "bg-rose-600 hover:bg-rose-700 shadow-rose-500/20"
                                        )}
                                    >
                                        Simpan Perubahan
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Unified Professional Payment Modal */}
            {paymentModal && (() => {
                if (!paymentModal) return null;
                const remaining = Math.max(0, paymentModal.total - (paymentModal.alreadyPaid || 0));
                const progress = paymentModal.total > 0 ? Math.round(((paymentModal.alreadyPaid || 0) / paymentModal.total) * 100) : 0;
                const currentAmount = Math.round(Number(paymentAmount) || 0);
                const isAR = paymentModal.type === "SALE";
                const partnerOverpay = getPartnerOverpayment(paymentModal.type, paymentModal.supplierName, paymentModal.refNumber);
                const hasOverpayAvailable = partnerOverpay.total > 0 && isAdminOrFinance;
                const isOverpayMode = paymentSourceMode === "OVERPAYMENT" && hasOverpayAvailable;

                const chosenOverpaySource = selectedOverpaySourceRef !== "AUTO"
                    ? partnerOverpay.items.find((i: any) => i.ref === selectedOverpaySourceRef)
                    : null;
                const maxAvailableDeposit = chosenOverpaySource
                    ? Number(chosenOverpaySource.overpayment || 0)
                    : partnerOverpay.total;
                const maxApplicableFromDeposit = Math.min(remaining, maxAvailableDeposit);

                const overpayment = isOverpayMode ? 0 : Math.max(0, currentAmount - remaining);
                const isLunas = isOverpayMode
                    ? currentAmount >= remaining && currentAmount <= maxApplicableFromDeposit
                    : (overpayment > 0 || paymentStatusChoice === "PAID" || (paymentStatusChoice === "AUTO" && currentAmount >= remaining));
                const isValid = isOverpayMode
                    ? (currentAmount > 0 && currentAmount <= remaining && currentAmount <= maxAvailableDeposit)
                    : currentAmount > 0;

                return (
                    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
                        <div className="absolute inset-0" onClick={() => setPaymentModal(null)} />
                        <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto custom-scrollbar bg-white rounded-[2.5rem] shadow-2xl animate-in slide-in-from-bottom-10 sm:zoom-in-95 duration-300">
                            {/* Visual Header */}
                            <div className={cn("p-8 text-white relative", isOverpayMode ? "bg-indigo-950" : isAR ? "bg-emerald-950" : "bg-rose-950")}>
                                <div className="absolute top-0 right-0 p-8 opacity-10">
                                    {isOverpayMode ? <Sparkles className="h-24 w-24" /> : <Banknote className="h-24 w-24" />}
                                </div>
                                <div className="relative z-10">
                                    <h3 className="text-2xl font-black tracking-tight uppercase">
                                        {isOverpayMode
                                            ? "Potong Kelebihan Bayar"
                                            : isAR ? "Terima Pelunasan / DP" : "Bayar Hutang / DP"}
                                    </h3>
                                    <p className={cn("text-[10px] font-black uppercase tracking-[0.2em] mt-1", isOverpayMode ? "text-indigo-300" : isAR ? "text-emerald-400" : "text-rose-400")}>
                                        {isOverpayMode
                                            ? (isAR ? "Alokasi Deposit Pelanggan (Akun 205) → Piutang (105)" : "Alokasi Deposit Supplier (Akun 111) → Hutang (201)")
                                            : (isAR ? "Accounts Receivable (Piutang) Verification" : "Accounts Payable (Hutang) Verification")}
                                    </p>
                                </div>
                            </div>

                            <div className="p-8 space-y-6">
                                {/* Account Context Cards */}
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 flex flex-col justify-between h-24">
                                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                                            {isAR ? "Nama Pelanggan" : "Nama Supplier"}
                                        </span>
                                        <span className="text-[11px] font-black text-slate-900 leading-tight">{paymentModal.supplierName || 'System Ref'}</span>
                                        {paymentModal.refNumber && (
                                            <span className="text-[9px] font-mono font-bold text-slate-400 truncate">{paymentModal.refNumber}</span>
                                        )}
                                    </div>
                                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 flex flex-col justify-between h-24">
                                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest text-right">Progres Pelunasan</span>
                                        <div className="flex items-center gap-2 justify-end">
                                            <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                                <div className={cn("h-full", isAR ? "bg-emerald-500" : "bg-rose-500")} style={{ width: `${progress}%` }} />
                                            </div>
                                            <span className="text-[11px] font-black text-slate-900 tabular-nums">{progress}%</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Opsi A: Payment Source Switcher when partner has available Overpayment */}
                                {hasOverpayAvailable && (
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Sumber Pelunasan</label>
                                        <div className="grid grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setPaymentSourceMode("BANK");
                                                    setPaymentAmount("");
                                                }}
                                                className={cn(
                                                    "p-3.5 rounded-2xl border-2 text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer",
                                                    !isOverpayMode
                                                        ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                                                        : "border-slate-100 bg-slate-50 text-slate-500 hover:bg-slate-100"
                                                )}
                                            >
                                                <Landmark className="h-3.5 w-3.5" />
                                                <span>Rekening / Kas</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setPaymentSourceMode("OVERPAYMENT");
                                                    setSelectedOverpaySourceRef("AUTO");
                                                    setPaymentAmount(String(Math.round(Math.min(remaining, partnerOverpay.total))));
                                                }}
                                                className={cn(
                                                    "p-3.5 rounded-2xl border-2 text-[10px] font-black uppercase tracking-wider transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer",
                                                    isOverpayMode
                                                        ? "border-indigo-600 bg-indigo-600 text-white shadow-md shadow-indigo-500/20"
                                                        : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                                                )}
                                            >
                                                <span className="inline-flex items-center gap-1.5">
                                                    <Sparkles className="h-3.5 w-3.5" />
                                                    Potong Kelebihan Bayar
                                                </span>
                                                <span className={cn("text-[9px] font-mono", isOverpayMode ? "text-indigo-100" : "text-indigo-500")}>
                                                    Saldo: {formatCurrency(partnerOverpay.total)}
                                                </span>
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Financial Detail */}
                                <div className="space-y-4">
                                     <div className={cn("flex justify-between items-center p-5 rounded-[2rem] border border-dashed",
                                         isOverpayMode
                                             ? "bg-indigo-50/70 border-indigo-200 text-indigo-700"
                                             : isAR ? "bg-emerald-50/50 border-emerald-100 text-emerald-600" : "bg-rose-50/50 border-rose-100 text-rose-600"
                                     )}>
                                        <span className="text-[11px] font-black uppercase tracking-widest">Sisa Tagihan</span>
                                        <span className={cn("text-2xl font-black font-mono tabular-nums tracking-tighter", isOverpayMode ? "text-indigo-700" : isAR ? "text-emerald-600" : "text-rose-600")}>
                                            {formatCurrency(remaining)}
                                        </span>
                                    </div>

                                    {isOverpayMode && (
                                        <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <span className="text-[10px] font-black text-indigo-700 uppercase tracking-widest">
                                                    Saldo Kelebihan Bayar Tersedia
                                                </span>
                                                <span className="text-sm font-black font-mono text-indigo-700">
                                                    {formatCurrency(maxAvailableDeposit)}
                                                </span>
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-[9px] font-black text-indigo-600/80 uppercase tracking-widest">
                                                    Pilih Faktur Sumber Kelebihan Bayar
                                                </label>
                                                <select
                                                    value={selectedOverpaySourceRef}
                                                    onChange={e => {
                                                        const nextRef = e.target.value;
                                                        setSelectedOverpaySourceRef(nextRef);
                                                        const nextMax = nextRef === "AUTO"
                                                            ? partnerOverpay.total
                                                            : Number(partnerOverpay.items.find((i: any) => i.ref === nextRef)?.overpayment || 0);
                                                        setPaymentAmount(String(Math.round(Math.min(remaining, nextMax))));
                                                    }}
                                                    className="w-full bg-white border border-indigo-200 rounded-xl px-3.5 py-2.5 text-[11px] font-bold text-slate-800 outline-none focus:border-indigo-500"
                                                >
                                                    <option value="AUTO">
                                                        Otomatis (FIFO - Faktur Terlama) • Total {formatCurrency(partnerOverpay.total)}
                                                    </option>
                                                    {partnerOverpay.items.map((item: any) => (
                                                        <option key={`${item.type}-${item.ref}`} value={item.ref}>
                                                            {item.ref} — Saldo Lebih {formatCurrency(item.overpayment)}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    )}

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">
                                            {isOverpayMode ? "Nominal Dipotong dari Kelebihan Bayar" : "Jumlah Pembayaran"}
                                        </label>
                                        <div className="relative">
                                            <span className="absolute left-6 top-1/2 -translate-y-1/2 text-lg font-black text-slate-300">Rp</span>
                                            <input
                                                ref={paymentInputRef}
                                                type="number"
                                                value={paymentAmount}
                                                onChange={e => setPaymentAmount(e.target.value)}
                                                className="w-full bg-slate-50 border-2 border-slate-100 rounded-[2rem] p-6 pl-14 text-2xl font-black font-mono text-slate-900 outline-none focus:border-primary transition-all shadow-inner"
                                                placeholder="0.00"
                                            />
                                        </div>
                                        {currentAmount > 0 && isOverpayMode && (
                                            <div className="px-2 space-y-1.5">
                                                {currentAmount > remaining ? (
                                                    <p className="text-[10px] font-black text-rose-600 uppercase tracking-wider px-2">
                                                        ⚠ Nominal melebihi sisa tagihan ({formatCurrency(remaining)})
                                                    </p>
                                                ) : currentAmount > maxAvailableDeposit ? (
                                                    <p className="text-[10px] font-black text-rose-600 uppercase tracking-wider px-2">
                                                        ⚠ Nominal melebihi saldo Kelebihan Bayar tersedia ({formatCurrency(maxAvailableDeposit)})
                                                    </p>
                                                ) : (
                                                    <>
                                                        <p className={cn("text-[10px] font-black uppercase tracking-widest px-2", isLunas ? "text-emerald-600" : "text-indigo-600")}>
                                                            {isLunas
                                                                ? "✓ Faktur akan langsung LUNAS (PAID) dari Kelebihan Bayar"
                                                                : <span>Pembayaran Parsial • Sisa Tagihan: <span className="font-mono">{formatCurrency(remaining - currentAmount)}</span></span>}
                                                        </p>
                                                        <p className="text-[10px] font-bold text-slate-500 px-2">
                                                            Sisa Saldo Kelebihan Bayar setelah dipotong: <span className="font-mono font-black text-indigo-700">{formatCurrency(maxAvailableDeposit - currentAmount)}</span>
                                                        </p>
                                                    </>
                                                )}
                                            </div>
                                        )}
                                        {currentAmount > 0 && !isOverpayMode && (
                                            <div className="px-2 space-y-2">
                                                <p className={cn("text-[10px] font-black uppercase tracking-widest px-2", overpayment > 0 ? "text-indigo-600" : isLunas ? "text-emerald-500" : "text-blue-500")}>
                                                    {overpayment > 0
                                                        ? `✓ Pelunasan Penuh • Kelebihan Bayar: ${formatCurrency(overpayment)}`
                                                        : isLunas
                                                            ? "✓ Pelunasan Penuh"
                                                            : <span>Sisa Tagihan Setelah Bayar: <span className="font-mono">{formatCurrency(remaining - currentAmount)}</span></span>}
                                                </p>
                                                {overpayment > 0 && (
                                                    <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold leading-relaxed">
                                                        💡 Pembayaran melebihi tagihan tidak masalah — selisih <span className="font-mono font-black">{formatCurrency(overpayment)}</span> otomatis tercatat sebagai <strong>Data Kelebihan Bayar</strong> ({isAR ? "Deposit Pelanggan / Akun 205" : "Deposit Supplier / Akun 111"}).
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex gap-2 flex-wrap">
                                        {isOverpayMode ? (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => setPaymentAmount(String(Math.round(maxApplicableFromDeposit)))}
                                                    className="px-3 py-2 bg-indigo-100 text-indigo-700 text-[10px] font-black rounded-xl hover:bg-indigo-200 transition-colors uppercase tracking-[0.1em]"
                                                >
                                                    Pakai Maksimal ({formatCurrency(maxApplicableFromDeposit)})
                                                </button>
                                                {[0.25, 0.5].map((pct) => (
                                                    <button
                                                        key={pct}
                                                        type="button"
                                                        onClick={() => setPaymentAmount(String(Math.round(maxApplicableFromDeposit * pct)))}
                                                        className="px-3 py-2 bg-slate-100 text-slate-500 text-[10px] font-black rounded-xl hover:bg-slate-200 transition-colors uppercase tracking-[0.1em]"
                                                    >
                                                        {pct * 100}%
                                                    </button>
                                                ))}
                                            </>
                                        ) : (
                                            [0.25, 0.5, 0.75, 1].map((pct) => (
                                                <button
                                                    key={pct}
                                                    type="button"
                                                    onClick={() => setPaymentAmount(String(Math.round(remaining * pct)))}
                                                    className="px-3 py-2 bg-slate-100 text-slate-500 text-[10px] font-black rounded-xl hover:bg-slate-200 transition-colors uppercase tracking-[0.1em]"
                                                >
                                                    {pct === 1 ? 'MAX' : `${pct * 100}%`}
                                                </button>
                                            ))
                                        )}
                                    </div>

                                    {!isOverpayMode && (
                                        <>
                                            <div className="space-y-2">
                                                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Status Pelunasan</label>
                                                <div className="grid grid-cols-2 gap-3">
                                                    <button
                                                        type="button"
                                                        onClick={() => setPaymentStatusChoice("PARTIAL")}
                                                        className={cn(
                                                            "p-3.5 rounded-2xl border-2 text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer",
                                                            !isLunas
                                                                ? "border-amber-500 bg-amber-50 text-amber-700 shadow-sm"
                                                                : "border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100"
                                                        )}
                                                    >
                                                        <Clock className="h-3.5 w-3.5" />
                                                        <span>Belum Lunas (Parsial / DP)</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setPaymentStatusChoice("PAID")}
                                                        className={cn(
                                                            "p-3.5 rounded-2xl border-2 text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer",
                                                            isLunas
                                                                ? "border-emerald-500 bg-emerald-50 text-emerald-700 shadow-sm"
                                                                : "border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100"
                                                        )}
                                                    >
                                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                                        <span>Sudah Lunas (PAID)</span>
                                                    </button>
                                                </div>
                                                <p className="text-[9px] font-bold text-slate-400 px-2 leading-relaxed">
                                                    * Pilih <strong>Sudah Lunas</strong> jika faktur/pengiriman saat ini sudah dibayar penuh oleh buyer (pengiriman parsial). Jika ada pengiriman SJ susulan di kemudian hari, maka hanya tagihan SJ baru tersebut yang akan muncul di daftar piutang.
                                                </p>
                                            </div>

                                            <div className="space-y-2">
                                                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Pilih Rekening / Kas</label>
                                                <select 
                                                    value={selectedBankId} 
                                                    onChange={e => setSelectedBankId(e.target.value)}
                                                    className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-4 text-[11px] font-black text-slate-900 uppercase tracking-[0.1em] outline-none focus:border-primary transition-all"
                                                >
                                                    <option value="">-- Pilih Rekening / Kas --</option>
                                                    {accounts.filter(a => ['101', '106', '107', '108', '109'].includes(a.code)).map(acc => (
                                                        <option key={acc.id} value={acc.id}>{acc.name} ({acc.code})</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </>
                                    )}

                                    {isOverpayMode && (
                                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-[10px] font-bold text-slate-600 leading-relaxed">
                                            📘 <strong>Jurnal Otomatis (Non-Kas):</strong>{" "}
                                            {isAR
                                                ? "Debit Akun 205 (Kelebihan Bayar Pelanggan) vs Kredit Akun 105 (Piutang Usaha). Saldo Bank/Kas tidak berubah."
                                                : "Debit Akun 201 (Hutang Usaha) vs Kredit Akun 111 (Kelebihan Bayar Supplier). Saldo Bank/Kas tidak berubah."}
                                        </div>
                                    )}

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Tanggal Posting</label>
                                        <div className="relative">
                                            <Calendar className="absolute left-5 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                                            <input
                                                type="date"
                                                value={paymentDate}
                                                onChange={e => setPaymentDate(e.target.value)}
                                                className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-4 pl-12 text-[11px] font-black font-mono text-slate-600 uppercase tracking-[0.2em] outline-none focus:border-primary transition-all"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="flex gap-4 pt-2">
                                    <button
                                        onClick={() => setPaymentModal(null)}
                                        className="flex-1 py-4 text-[11px] font-black text-slate-400 uppercase tracking-widest hover:bg-slate-50 rounded-2xl transition-all"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        disabled={!isValid}
                                        onClick={handlePaymentModalSubmit}
                                        className={cn(
                                            "flex-1 text-white text-[11px] font-black rounded-2xl uppercase tracking-widest py-4 shadow-xl disabled:opacity-50",
                                            isOverpayMode
                                                ? "bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/20"
                                                : isAR ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20" : "bg-rose-600 hover:bg-rose-700 shadow-rose-500/20"
                                        )}
                                    >
                                        {isOverpayMode
                                            ? (isLunas ? 'Potong Deposit (Lunas)' : 'Potong Deposit (Parsial)')
                                            : (isLunas ? 'Konfirmasi Lunas' : 'Simpan Pembayaran')}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Advance Deposit Modal (Uang Muka Buyer 205 / Supplier 111 sebelum Faktur terbit) */}
            {depositModal && (() => {
                const isAR = depositType === "SALE";
                const activePartnerList = isAR
                    ? (partnerOptions?.customers?.length ? partnerOptions.customers : customers)
                    : (partnerOptions?.vendors?.length ? partnerOptions.vendors : vendors);
                const amountPreview = Math.round(Number(depositAmount) || 0);
                const selectedBank = accounts.find((a: any) => a.id === depositBankId);

                return (
                    <div className="fixed inset-0 z-[115] flex items-end sm:items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
                        <div className="absolute inset-0" onClick={() => !depositSubmitting && setDepositModal(false)} />
                        <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto custom-scrollbar bg-white rounded-[2.5rem] shadow-2xl">
                            <div className={cn("p-7 text-white relative", isAR ? "bg-indigo-950" : "bg-amber-900")}>
                                <div className="flex items-start justify-between">
                                    <div>
                                        <span className="text-[10px] font-black uppercase tracking-[0.2em] text-indigo-300">
                                            {isAR ? "Deposit Pelanggan (Akun 205)" : "Deposit Supplier (Akun 111)"}
                                        </span>
                                        <h3 className="text-xl font-black tracking-tight uppercase mt-1">
                                            Input Uang Muka Mitra
                                        </h3>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setDepositModal(false)}
                                        className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-black cursor-pointer"
                                    >
                                        ✕
                                    </button>
                                </div>
                            </div>

                            <div className="p-7 space-y-5">
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Jenis Uang Muka</label>
                                    <div className="grid grid-cols-2 gap-3">
                                        <button
                                            type="button"
                                            onClick={() => { setDepositType("SALE"); setDepositPartnerSelect(""); }}
                                            className={cn(
                                                "p-3 rounded-2xl border-2 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer",
                                                isAR ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-slate-100 bg-slate-50 text-slate-500"
                                            )}
                                        >
                                            Buyer / Pelanggan (205)
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { setDepositType("PURCHASE"); setDepositPartnerSelect(""); }}
                                            className={cn(
                                                "p-3 rounded-2xl border-2 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer",
                                                !isAR ? "border-amber-600 bg-amber-50 text-amber-800" : "border-slate-100 bg-slate-50 text-slate-500"
                                            )}
                                        >
                                            Supplier / Vendor (111)
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">
                                        {isAR ? "Nama Pelanggan / Buyer" : "Nama Supplier / Vendor"}
                                    </label>
                                    <select
                                        value={depositPartnerSelect}
                                        onChange={e => setDepositPartnerSelect(e.target.value)}
                                        className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-3.5 text-xs font-bold text-slate-900 outline-none focus:border-indigo-500"
                                    >
                                        <option value="">-- Pilih {isAR ? "Pelanggan" : "Supplier"} --</option>
                                        {activePartnerList.map((p: any) => (
                                            <option key={p.id || p.name} value={p.name}>{p.name}</option>
                                        ))}
                                        <option value="__CUSTOM__">+ Ketik Nama Mitra Manual...</option>
                                    </select>
                                    {depositPartnerSelect === "__CUSTOM__" && (
                                        <input
                                            type="text"
                                            value={depositPartnerCustom}
                                            onChange={e => setDepositPartnerCustom(e.target.value)}
                                            placeholder={`Contoh: ${isAR ? "PT. Damai Karya Abadi" : "PT. Sekar Wangi"}`}
                                            className="w-full bg-white border-2 border-indigo-200 rounded-2xl p-3.5 text-xs font-bold text-slate-900 outline-none focus:border-indigo-500"
                                        />
                                    )}
                                </div>

                                <div className="space-y-2">
                                    <div className="flex items-center justify-between px-1">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Nominal Uang Muka</label>
                                        {amountPreview > 0 && (
                                            <span className="text-xs font-black font-mono text-indigo-600">
                                                {formatCurrency(amountPreview)}
                                            </span>
                                        )}
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-5 top-1/2 -translate-y-1/2 text-base font-black text-slate-300">Rp</span>
                                        <input
                                            type="number"
                                            value={depositAmount}
                                            onChange={e => setDepositAmount(e.target.value)}
                                            placeholder="2000000000"
                                            className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-4 pl-12 text-lg font-black font-mono text-slate-900 outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Rekening Kas / Bank</label>
                                        <select
                                            value={depositBankId}
                                            onChange={e => setDepositBankId(e.target.value)}
                                            className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-3.5 text-[11px] font-black text-slate-900 outline-none focus:border-indigo-500"
                                        >
                                            <option value="">-- Pilih Rekening --</option>
                                            {accounts.filter((a: any) => ["101", "106", "107", "108", "109"].includes(a.code)).map((acc: any) => (
                                                <option key={acc.id} value={acc.id}>{acc.name} ({acc.code})</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Tanggal Posting</label>
                                        <input
                                            type="date"
                                            value={depositDate}
                                            onChange={e => setDepositDate(e.target.value)}
                                            className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-3.5 text-[11px] font-black font-mono text-slate-700 outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Keterangan / Ref PO (Opsional)</label>
                                    <input
                                        type="text"
                                        value={depositNotes}
                                        onChange={e => setDepositNotes(e.target.value)}
                                        placeholder="Contoh: Cash / Transfer DP awal sebelum terbit SJ"
                                        className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-3.5 text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                                    />
                                </div>

                                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-[10px] font-bold text-slate-600 leading-relaxed">
                                    📘 <strong>Jurnal Otomatis:</strong>{" "}
                                    {isAR
                                        ? `Debit ${selectedBank ? selectedBank.name : "Kas/Bank"} vs Kredit Akun 205 (Kelebihan Bayar Pelanggan). Bukan omzet sebelum SJ diterbitkan — otomatis siap dipotong via tombol "Potong Deposit" saat faktur KB-TRN / KB-TRD terbit.`
                                        : `Debit Akun 111 (Kelebihan Bayar Supplier) vs Kredit ${selectedBank ? selectedBank.name : "Kas/Bank"}. Otomatis siap dipotong via tombol "Potong Deposit" saat nota LPB terbit.`}
                                </div>

                                <div className="flex gap-3 pt-1">
                                    <button
                                        type="button"
                                        disabled={depositSubmitting}
                                        onClick={() => setDepositModal(false)}
                                        className="flex-1 py-3.5 text-[11px] font-black text-slate-400 uppercase tracking-widest hover:bg-slate-50 rounded-2xl cursor-pointer"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="button"
                                        disabled={depositSubmitting || amountPreview <= 0 || !depositBankId || !(depositPartnerSelect === "__CUSTOM__" ? depositPartnerCustom.trim() : depositPartnerSelect.trim())}
                                        onClick={handleDepositSubmit}
                                        className={cn(
                                            "flex-1 py-3.5 text-white text-[11px] font-black uppercase tracking-widest rounded-2xl shadow-lg disabled:opacity-50 cursor-pointer",
                                            isAR ? "bg-indigo-600 hover:bg-indigo-700" : "bg-amber-600 hover:bg-amber-700"
                                        )}
                                    >
                                        {depositSubmitting ? "Menyimpan..." : "Simpan Uang Muka"}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
