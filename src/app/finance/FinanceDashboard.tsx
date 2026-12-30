"use client";
import * as XLSX from 'xlsx';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, Legend, PieChart, Pie, Cell } from 'recharts';
import { useState, useEffect, useRef, useMemo } from "react";
import { Plus, Search, Wallet, ArrowUpCircle, ArrowDownCircle, FileText, Trash2, Download, Eye, FileCode2, X, Banknote, Calendar, ShoppingCart, AlertCircle, Pencil, BarChart3, Coins, Info, CheckCircle2, Clock, Landmark } from "lucide-react";
import { ReportPreviewModal } from "@/components/ReportPreviewModal";
import { formatCurrency, cn } from "@/lib/utils";
import { format } from "date-fns";
import { OperationalModal } from "../operational/OperationalModal";
import { useSession } from "next-auth/react";
import { callAction } from "@/proxy";
import { DashboardStats } from "../components/DashboardStats";
import { exportToExcel, exportMultiSheetToExcel } from "@/lib/excel";
import { useRouter } from "next/navigation";

const sanitizeRupiahDigits = (raw: string): string => {
    const cleaned = String(raw || "").trim().replace(/^Rp\.?\s*/i, "");
    const withoutTrailingCents = cleaned
        .replace(/,\d{1,2}$/, "")
        .replace(/(,\d{3})+\.\d{1,2}$/, (m) => m.replace(/\.\d{1,2}$/, ""));
    return withoutTrailingCents.replace(/\D/g, "");
};

const formatRupiahDigits = (raw: string): string => {
    const digits = raw.replace(/\D/g, "");
    return digits === "" ? "" : Number(digits).toLocaleString("id-ID");
};

export function FinanceDashboard({ accounts, ledger, vendors, customers, pendingPurchases, pendingSales, unverifiedReceipts, pendingReturns, pendingSalesReturns, pendingPurchaseRequests, transactions, settledPurchases, settledSales, totalPaidAP, totalPaidAR, currentMonthPaidAP = 0, currentMonthPaidAR = 0, dueSoonAP = 0, overdueAR = 0, monthlyStats, paymentHistory = [], bankMutations = [], overpayments = [], overpaymentHistory = [], partnerOptions, canViewBankBalances = true }: {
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
    overpaymentHistory?: any[],
    partnerOptions?: { customers: { id: string; name: string }[]; vendors: { id: string; name: string }[] },
    canViewBankBalances?: boolean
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
    const [overpaymentSubTab, setOverpaymentSubTab] = useState<"ACTIVE" | "HISTORY">("ACTIVE");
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
    const [depositPartnerName, setDepositPartnerName] = useState("");
    const [depositPartnerOpen, setDepositPartnerOpen] = useState(false);
    const [depositAmount, setDepositAmount] = useState("");
    const [depositBankId, setDepositBankId] = useState("");
    const [depositDate, setDepositDate] = useState(format(new Date(), "yyyy-MM-dd"));
    const [depositNotes, setDepositNotes] = useState("");
    const [depositSubmitting, setDepositSubmitting] = useState(false);

    const openDepositModal = (type: "SALE" | "PURCHASE" = "SALE") => {
        setDepositType(type);
        setDepositPartnerName("");
        setDepositPartnerOpen(false);
        setDepositAmount("");
        setDepositBankId("");
        setDepositDate(format(new Date(), "yyyy-MM-dd"));
        setDepositNotes("");
        setDepositModal(true);
    };

    const handleDepositSubmit = async () => {
        const partnerName = depositPartnerName.trim();
        const amountNum = Number(sanitizeRupiahDigits(depositAmount));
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
        groupedIds?: string[];
        isGrouped?: boolean;
        deliveryNumber: string;
        buyerName: string;
        total: number;
        alreadyPaid: number;
    } | null>(null);
    const [editPaymentAmount, setEditPaymentAmount] = useState("");
    const [editPaymentDate, setEditPaymentDate] = useState("");
    const [editBankId, setEditBankId] = useState("");
    const [editPaymentStatusChoice, setEditPaymentStatusChoice] = useState<"PAID" | "PARTIAL">("PAID");
    const [editPreserveBankBalance, setEditPreserveBankBalance] = useState(false);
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
        
        const groupedIds = (type === "SALE" && Array.isArray(item.groupedIds) && item.groupedIds.length > 0)
            ? item.groupedIds.map(String)
            : undefined;
        const isGrouped = Boolean(groupedIds && groupedIds.length > 1) || Boolean(item.isGrouped);
        const realId = (isGrouped && refNum)
            ? `GROUP_${refNum}`
            : (groupedIds?.[0] || item.id);

        setEditPaymentAmount(String(Math.round(Number(item.paidAmount || item.total || 0))));
        setEditPaymentDate(resolvedDate ? format(new Date(resolvedDate), "yyyy-MM-dd") : format(new Date(), "yyyy-MM-dd"));
        setEditBankId(bankAcc?.id || "");
        setEditPaymentStatusChoice(item.paymentStatus === "PARTIAL" ? "PARTIAL" : "PAID");
        setEditPreserveBankBalance(false);

        setEditPaymentModal({
            open: true,
            type,
            id: realId,
            groupedIds,
            isGrouped,
            deliveryNumber: refNum,
            buyerName: partyName,
            total: Number(item.total || 0),
            alreadyPaid: Number(item.paidAmount || item.total || 0)
        });
    };

    const handleEditPaymentSubmit = async () => {
        if (!editPaymentModal) return;
        const rawDigits = sanitizeRupiahDigits(editPaymentAmount);
        const amount = rawDigits === "" ? NaN : Number(rawDigits);
        if (isNaN(amount) || amount < 0) {
            alert("Jumlah pembayaran tidak valid.");
            return;
        }
        if (amount > 0 && !editBankId) {
            alert("Pilih Akun Bank / Kas terlebih dahulu.");
            return;
        }

        const overpayment = Math.max(0, amount - editPaymentModal.total);
        const reducesBank = editPaymentModal.alreadyPaid > 0 && amount < editPaymentModal.alreadyPaid;
        const diffBank = editPaymentModal.alreadyPaid - amount;
        const msg = amount === 0
            ? `Apakah Anda yakin ingin membatalkan pelunasan/pembayaran ${editPaymentModal.type === "SALE" ? "piutang" : "hutang"} ini? Status pembayaran akan dikembalikan menjadi CREDIT dan jurnal penerimaan Kas/Bank sebesar ${formatCurrency(editPaymentModal.alreadyPaid)} akan dihapus.`
            : overpayment > 0
                ? `Konfirmasi perubahan pelunasan/pembayaran ${editPaymentModal.type === "SALE" ? "piutang" : "hutang"} menjadi ${formatCurrency(amount)}?\n\nTerdapat Kelebihan Bayar sebesar ${formatCurrency(overpayment)} yang akan otomatis dicatat di data Kelebihan Bayar.`
                : reducesBank && editPreserveBankBalance
                    ? `Konfirmasi penyesuaian pembayaran menjadi ${formatCurrency(amount)} TANPA memotong saldo Rekening Bank/Kas?\n\nSaldo Rekening Bank/Kas tetap utuh, dan selisih ${formatCurrency(diffBank)} akan disesuaikan ke Akun Kliring (115).`
                    : reducesBank
                        ? `Konfirmasi penyesuaian pembayaran menjadi ${formatCurrency(amount)}?\n\nPERHATIAN: Penyesuaian ini akan ${editPaymentModal.type === "SALE" ? "MENGURANGI" : "MENAMBAH"} saldo rekening Kas/Bank sebesar ${formatCurrency(diffBank)} secara langsung (bukan potongan deposit ke faktur lain).`
                        : `Konfirmasi perubahan pelunasan/pembayaran ${editPaymentModal.type === "SALE" ? "piutang" : "hutang"} menjadi ${formatCurrency(amount)}?`;

        if (!confirm(msg)) return;

        setLoading(editPaymentModal.id);
        setSelectedHistoryItem(null);
        setEditPaymentModal(null);

        try {
            const pDate = editPaymentDate ? new Date(editPaymentDate) : new Date();
            await callAction(
                "editSettledPayment",
                editPaymentModal.type,
                editPaymentModal.id,
                amount,
                pDate,
                editBankId,
                editPaymentStatusChoice,
                editPaymentModal.groupedIds,
                Boolean(editPreserveBankBalance && amount > 0 && reducesBank)
            );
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
        const rawDigits = sanitizeRupiahDigits(paymentAmount);
        const amount = rawDigits === "" ? 0 : Number(rawDigits);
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
            (p.receivedFrom || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
            (p.bankAccount || "").toLowerCase().includes(searchTerm.toLowerCase());
        
        if (apHistoryMonth === "ALL") return matchesSearch;
        const pDate = (p.postingDate || p.updatedAt) ? new Date(p.postingDate || p.updatedAt) : null;
        return matchesSearch && pDate && (pDate.getMonth() + 1).toString() === apHistoryMonth;
    });

    const filteredSettledSales = (settledSales || []).filter(s => {
        const matchesSearch = (s.deliveryNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
            (s.buyerName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
            (s.bankAccount || "").toLowerCase().includes(searchTerm.toLowerCase());
        
        if (arHistoryMonth === "ALL") return matchesSearch;
        const sDate = (s.postingDate || s.updatedAt) ? new Date(s.postingDate || s.updatedAt) : null;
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

    const filteredOverpaymentHistory = useMemo(() => {
        return (overpaymentHistory || []).filter((h: any) => {
            if (overpaymentFilter !== "ALL" && h.type !== overpaymentFilter) return false;
            if (!matchesDateFilter(h.timestamp)) return false;
            if (searchTerm.trim()) {
                const q = searchTerm.toLowerCase();
                const hit =
                    String(h.ref || "").toLowerCase().includes(q) ||
                    String(h.partner || "").toLowerCase().includes(q) ||
                    String(h.userName || "").toLowerCase().includes(q) ||
                    String(h.actionLabel || "").toLowerCase().includes(q) ||
                    String(h.summary || "").toLowerCase().includes(q);
                if (!hit) return false;
            }
            return true;
        });
    }, [overpaymentHistory, overpaymentFilter, searchTerm, filterDay, filterMonth, filterYear]);

    const totalOverpaymentAR = useMemo(() => (overpayments || []).filter((o: any) => o.type === "SALE").reduce((s: number, o: any) => s + Number(o.overpayment || 0), 0), [overpayments]);
    const totalOverpaymentAP = useMemo(() => (overpayments || []).filter((o: any) => o.type === "PURCHASE").reduce((s: number, o: any) => s + Number(o.overpayment || 0), 0), [overpayments]);

    const handleExportOverpayments = () => {
        if ((!filteredOverpayments || filteredOverpayments.length === 0) && (!filteredOverpaymentHistory || filteredOverpaymentHistory.length === 0)) {
            alert("Tidak ada data kelebihan bayar atau riwayat untuk di-export.");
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

        const historyRows = (filteredOverpaymentHistory || []).map((h: any, idx: number) => ({
            'No': idx + 1,
            'Waktu / Tanggal': h.timestamp ? format(new Date(h.timestamp), "dd/MM/yyyy HH:mm") : "-",
            'User': `${h.userName || "-"} (${h.userRole || "-"})`,
            'Jenis Aksi': h.actionLabel || h.action,
            'Kategori': h.type === "SALE" ? "Pelanggan (AR)" : "Supplier (AP)",
            'No. Referensi': h.ref || "-",
            'Nama Mitra': h.partner || "-",
            'Nominal': Math.round(Number(h.amount || 0)),
            'Keterangan Perubahan': h.summary || "-",
        }));

        const sheets: { name: string; data: any[] }[] = [
            { name: "Ringkasan Per Mitra", data: summaryRows },
            { name: "Detail Semua", data: buildRows(filteredOverpayments) },
        ];
        if (arList.length > 0) sheets.push({ name: "Pelanggan (AR)", data: buildRows(arList) });
        if (apList.length > 0) sheets.push({ name: "Supplier (AP)", data: buildRows(apList) });
        if (historyRows.length > 0) sheets.push({ name: "Riwayat Edit & Pakai", data: historyRows });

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
        <div className="space-y-6 pb-16">
            {/* Header Bar */}
            <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-xs flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                <div className="flex items-center gap-3.5">
                    <div className="h-10 w-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                        <Banknote className="h-5 w-5" />
                    </div>
                    <div>
                        <h2 className="text-lg font-bold tracking-tight text-slate-900">
                            Manajemen Kas &amp; Keuangan
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Kontrol Kas, Piutang (AR), Hutang (AP), Uang Muka &amp; Rekonsiliasi Bank
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                    <button
                        type="button"
                        onClick={handlePreview}
                        className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="Lihat Preview Data"
                    >
                        <Eye className="h-3.5 w-3.5 text-slate-500" />
                        <span>Preview</span>
                    </button>
                    <button
                        type="button"
                        onClick={handleExport}
                        className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                        <Download className="h-3.5 w-3.5 text-emerald-700" />
                        <span>Export Excel</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => router.push("/finance/aging")}
                        className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                        <Clock className="h-3.5 w-3.5 text-slate-500" />
                        <span>Aging Report</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => router.push("/finance/approval-history")}
                        className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                        <CheckCircle2 className="h-3.5 w-3.5 text-slate-500" />
                        <span>Riwayat Approval</span>
                    </button>
                    {activeTab === "ar" && (
                        <button
                            type="button"
                            onClick={handleExportCortex}
                            className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                            <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
                            <span>Cortex XML</span>
                        </button>
                    )}
                    {isAdminOrFinance && (
                        <button
                            type="button"
                            onClick={() => openDepositModal(activeTab === "ap" ? "PURCHASE" : "SALE")}
                            className="h-9 px-3.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                            <Coins className="h-3.5 w-3.5 text-slate-600" />
                            <span>+ Uang Muka</span>
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => { setEditingTransaction(null); setShowModal(true); }}
                        className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Transaksi Baru</span>
                    </button>
                </div>
            </div>

            {/* KPI Summary Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between">
                    <div className="flex items-start justify-between gap-2">
                        <div>
                            <p className="text-xs font-medium text-slate-500">Hutang Usaha (AP)</p>
                            <h3 className="text-xl font-bold font-mono tabular-nums text-rose-700 mt-1">
                                {formatCurrency(totalHutang)}
                            </h3>
                        </div>
                        <ArrowDownCircle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                            <span className="text-slate-500">Jatuh Tempo (14 hr+)</span>
                            <span className="font-mono font-semibold text-amber-700 tabular-nums">{formatCurrency(dueSoonAP)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-slate-500">Dibayar ({format(new Date(), "MMM")})</span>
                            <span className="font-mono font-medium text-slate-700 tabular-nums">{formatCurrency(currentMonthPaidAP)}</span>
                        </div>
                    </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between">
                    <div className="flex items-start justify-between gap-2">
                        <div>
                            <p className="text-xs font-medium text-slate-500">Piutang Usaha (AR)</p>
                            <h3 className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                                {formatCurrency(totalPiutang)}
                            </h3>
                        </div>
                        <ArrowUpCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                            <span className="text-slate-500">Overdue (30 hr+)</span>
                            <span className="font-mono font-semibold text-rose-700 tabular-nums">{formatCurrency(overdueAR)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-slate-500">Tertagih ({format(new Date(), "MMM")})</span>
                            <span className="font-mono font-medium text-slate-700 tabular-nums">{formatCurrency(currentMonthPaidAR)}</span>
                        </div>
                    </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between">
                    <div className="flex items-start justify-between gap-2">
                        <div>
                            <p className="text-xs font-medium text-slate-500">Antrean Checker Gudang</p>
                            <h3 className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                                {unverifiedReceipts.length} <span className="text-xs font-sans font-medium text-slate-500">Dokumen LPB</span>
                            </h3>
                        </div>
                        <FileText className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-xs text-slate-500">Menunggu verifikasi stok</span>
                        <button
                            type="button"
                            onClick={() => setActiveTab("checker")}
                            className="text-xs font-semibold text-slate-700 hover:text-slate-950 underline underline-offset-2 cursor-pointer"
                        >
                            Buka
                        </button>
                    </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between">
                    <div className="flex items-start justify-between gap-2">
                        <div>
                            <p className="text-xs font-medium text-slate-500">Pengajuan Dana (PR)</p>
                            <h3 className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                                {pendingPurchaseRequests.length} <span className="text-xs font-sans font-medium text-slate-500">Dokumen</span>
                            </h3>
                        </div>
                        <ShoppingCart className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-xs text-slate-500">Antrean persetujuan Finance</span>
                        <button
                            type="button"
                            onClick={() => setActiveTab("purchase_requests")}
                            className="text-xs font-semibold text-slate-700 hover:text-slate-950 underline underline-offset-2 cursor-pointer"
                        >
                            Buka
                        </button>
                    </div>
                </div>
            </div>

            {/* Main Content Area */}
            <div className="space-y-6">
            {/* Charts Area */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col">
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <h3 className="text-sm font-semibold text-slate-900">Tren Pelunasan Keuangan</h3>
                            <p className="text-xs text-slate-500 mt-0.5">Penerimaan Piutang (AR) vs Pembayaran Hutang (AP) • 6 Bulan Terakhir</p>
                        </div>
                        <BarChart3 className="h-4 w-4 text-slate-400" />
                    </div>
                    <div className="flex-1 min-h-[240px] w-full">
                        {isClient ? (
                        <ResponsiveContainer width="100%" height="100%" minHeight={240} minWidth={0}>
                            <AreaChart data={reversedMonthlyStats} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                                <defs>
                                    <linearGradient id="colorAr" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#059669" stopOpacity={0.14} />
                                        <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                                    </linearGradient>
                                    <linearGradient id="colorAp" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#dc2626" stopOpacity={0.12} />
                                        <stop offset="95%" stopColor="#dc2626" stopOpacity={0} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                                <XAxis dataKey="label" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                                <YAxis
                                    stroke="#64748b"
                                    fontSize={11}
                                    tickLine={false}
                                    axisLine={false}
                                    tickFormatter={(value) => `Rp${(value / 1000000).toFixed(0)}M`}
                                />
                                <Tooltip
                                    contentStyle={{ backgroundColor: "#ffffff", borderColor: "#e2e8f0", borderRadius: "8px", boxShadow: "0 4px 12px rgba(15,23,42,0.08)" }}
                                    itemStyle={{ fontSize: "12px", fontWeight: 600 }}
                                    labelStyle={{ fontSize: "11px", color: "#475569", marginBottom: "4px" }}
                                    formatter={(value: any) => formatCurrency(Number(value))}
                                />
                                <Legend iconType="circle" wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
                                <Area type="monotone" dataKey="ar" name="Penerimaan (AR)" stroke="#059669" strokeWidth={2} fillOpacity={1} fill="url(#colorAr)" />
                                <Area type="monotone" dataKey="ap" name="Pembayaran (AP)" stroke="#dc2626" strokeWidth={2} fillOpacity={1} fill="url(#colorAp)" />
                            </AreaChart>
                        </ResponsiveContainer>
                        ) : <div className="w-full h-full bg-slate-50 rounded-lg" />}
                    </div>
                </div>

                <div className="space-y-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col">
                        <div>
                            <h3 className="text-sm font-semibold text-slate-900">Arus Kas (Bulan Berjalan)</h3>
                            <p className="text-xs text-slate-500 mt-0.5">Perbandingan kas masuk &amp; keluar MTD</p>
                        </div>
                        <div className="flex-1 mt-3 h-[110px] w-full">
                            {isClient ? (
                            <ResponsiveContainer width="100%" height="100%" minHeight={110} minWidth={0}>
                                <BarChart data={cashFlowData} layout="vertical" margin={{ top: 0, right: 20, left: 0, bottom: 0 }}>
                                    <XAxis type="number" hide />
                                    <YAxis dataKey="name" type="category" axisLine={false} tickLine={false} fontSize={11} width={85} />
                                    <Tooltip
                                        cursor={{ fill: "#f8fafc" }}
                                        formatter={(value: any) => formatCurrency(Number(value))}
                                        contentStyle={{ backgroundColor: "#ffffff", borderRadius: "8px", border: "1px solid #e2e8f0" }}
                                    />
                                    <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={18}>
                                        {cashFlowData.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={entry.fill} />
                                        ))}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                            ) : <div className="w-full h-full bg-slate-50 rounded-lg" />}
                        </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col">
                        <div>
                            <h3 className="text-sm font-semibold text-slate-900">Top Pengeluaran Operasional</h3>
                            <p className="text-xs text-slate-500 mt-0.5">Kategori biaya tertinggi bulan ini</p>
                        </div>
                        <div className="flex-1 mt-3 h-[140px] w-full relative flex items-center justify-center">
                            {topExpenses.length > 0 ? (
                                isClient ? (
                                <ResponsiveContainer width="100%" height="100%" minHeight={140} minWidth={0}>
                                    <PieChart>
                                        <Tooltip
                                            formatter={(value: any) => formatCurrency(Number(value))}
                                            contentStyle={{ backgroundColor: "#ffffff", borderRadius: "8px", border: "1px solid #e2e8f0" }}
                                        />
                                        <Pie
                                            data={topExpenses}
                                            cx="50%"
                                            cy="50%"
                                            innerRadius={36}
                                            outerRadius={56}
                                            paddingAngle={2}
                                            dataKey="value"
                                        >
                                            {topExpenses.map((entry, index) => (
                                                <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                                            ))}
                                        </Pie>
                                        <Legend layout="vertical" verticalAlign="middle" align="right" iconType="circle" wrapperStyle={{ fontSize: "11px" }} />
                                    </PieChart>
                                </ResponsiveContainer>
                                ) : <div className="w-full h-full bg-slate-50 rounded-lg" />
                            ) : (
                                <div className="text-xs text-slate-400 text-center w-full">Belum ada data pengeluaran operasional bulan ini.</div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Module Navigation Tabs */}
            <div className="flex bg-slate-100 border border-slate-200 p-1 rounded-lg w-full gap-1 hide-print overflow-x-auto whitespace-nowrap scrollbar-hide">
                {[
                    { id: "ledger", label: "Jurnal / Ledger", icon: FileText, count: 0 },
                    { id: "ap", label: "Hutang (AP)", icon: ArrowDownCircle, count: pendingPurchases.filter((p: any) => p.paymentStatus !== 'PAID').length },
                    { id: "ar", label: "Piutang (AR)", icon: ArrowUpCircle, count: pendingSales.filter((s: any) => s.paymentStatus !== 'PAID').length },
                    { id: "overpayments", label: "Kelebihan Bayar", icon: Coins, count: (overpayments || []).length },
                    { id: "checker", label: "Checker Gudang", icon: CheckCircle2, count: unverifiedReceipts.length },
                    { id: "purchase_requests", label: "Pengajuan (PR)", icon: Wallet, count: pendingPurchaseRequests.length },
                    { id: "history", label: "Riwayat Pelunasan", icon: Clock, count: (settledPurchases?.length || 0) + (settledSales?.length || 0) },
                    { id: "tax_efaktur", label: "Pajak & e-Faktur", icon: FileCode2, count: 0 },
                    { id: "bank_reconciliation", label: "Rekonsiliasi Bank", icon: Landmark, count: bankMutations?.filter((m: any) => !m.isReconciled).length || 0 },
                ].map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id as any)}
                        className={cn(
                            "flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors outline-none cursor-pointer",
                            activeTab === tab.id
                                ? "bg-white text-slate-900 font-semibold shadow-xs border border-slate-200/80"
                                : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                        )}
                    >
                        <tab.icon className={cn("h-3.5 w-3.5", activeTab === tab.id ? "text-slate-900" : "text-slate-400")} />
                        <span>{tab.label}</span>
                        {tab.count > 0 && (
                            <span className={cn(
                                "px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold leading-none",
                                activeTab === tab.id ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-700"
                            )}>
                                {tab.count}
                            </span>
                        )}
                    </button>
                ))}
            </div>

                {/* Data Panel */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 bg-white">
                        <div>
                            <h3 className="text-sm font-semibold text-slate-900">
                                {activeTab === "ledger" ? "Jurnal Keuangan (General Ledger)" :
                                 activeTab === "ap" ? "Daftar Hutang Usaha (Accounts Payable)" :
                                 activeTab === "ar" ? "Daftar Piutang Usaha (Accounts Receivable)" :
                                 activeTab === "overpayments" ? "Data Kelebihan Bayar & Deposit Mitra (Akun 205 / 111)" :
                                 activeTab === "checker" ? "Antrean Verifikasi Penerimaan Barang" :
                                 activeTab === "purchase_requests" ? "Antrean Persetujuan Pengajuan (PR)" :
                                 activeTab === "tax_efaktur" ? "Pajak & e-Faktur PPN" :
                                 activeTab === "bank_reconciliation" ? "Rekonsiliasi Mutasi Bank" :
                                 "Riwayat Pelunasan & Transaksi"}
                            </h3>
                            <p className="text-xs text-slate-500 mt-0.5">Menampilkan {
                                activeTab === "ledger" ? filteredLedger.length :
                                activeTab === "ap" ? filteredPurchases.length :
                                activeTab === "ar" ? filteredSales.length :
                                activeTab === "overpayments" ? filteredOverpayments.length :
                                activeTab === "checker" ? unverifiedReceipts.length :
                                activeTab === "purchase_requests" ? filteredPurchaseRequests.length :
                                activeTab === "history" ? filteredSettledSales.length + filteredSettledPurchases.length :
                                0
                            } data</p>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                            {isAdminOrFinance && (activeTab === "ap" || activeTab === "ar") && (
                                <button
                                    type="button"
                                    onClick={() => openDepositModal(activeTab === "ap" ? "PURCHASE" : "SALE")}
                                    className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                >
                                    <Coins className="h-3.5 w-3.5 text-slate-600" />
                                    <span>{activeTab === "ap" ? "+ Uang Muka Supplier (111)" : "+ Uang Muka Buyer (205)"}</span>
                                </button>
                            )}
                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                                <input
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    placeholder="Cari referensi atau mitra..."
                                    className="h-9 pl-8 pr-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-900 w-52"
                                />
                            </div>
                            <select value={filterDay} onChange={e => setFilterDay(e.target.value)} className="h-9 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 px-2.5 outline-none focus:border-slate-900 cursor-pointer">
                                <option value="ALL">Tanggal</option>
                                {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={(i + 1).toString()}>{i + 1}</option>)}
                            </select>
                            <select value={filterMonth} onChange={e => setFilterMonth(e.target.value)} className="h-9 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 px-2.5 outline-none focus:border-slate-900 cursor-pointer">
                                <option value="ALL">Bulan</option>
                                {['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'].map((m, i) => <option key={i + 1} value={(i + 1).toString()}>{m}</option>)}
                            </select>
                            <select value={filterYear} onChange={e => setFilterYear(e.target.value)} className="h-9 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 px-2.5 outline-none focus:border-slate-900 cursor-pointer">
                                <option value="ALL">Tahun</option>
                                {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y.toString()}>{y}</option>)}
                            </select>
                            {(filterDay !== 'ALL' || filterMonth !== 'ALL' || filterYear !== 'ALL') && (
                                <button type="button" onClick={() => { setFilterDay('ALL'); setFilterMonth('ALL'); setFilterYear('ALL'); }} className="h-9 px-2.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-xs font-medium hover:bg-rose-100 transition-colors cursor-pointer">
                                    Reset
                                </button>
                            )}
                        </div>
                    </div>

                {activeTab === "ledger" && (
                    <div className="overflow-x-auto custom-scrollbar">
                        {/* Desktop Table View */}
                        <table className="w-full text-sm text-left min-w-[1000px] table-fixed hidden md:table">
                            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                <tr>
                                    <th className="px-4 py-3 w-28">Tanggal</th>
                                    <th className="px-4 py-3">Keterangan / Referensi</th>
                                    <th className="px-4 py-3 w-56">Akun GL</th>
                                    <th className="px-4 py-3 w-24 text-center">Posisi</th>
                                    <th className="px-4 py-3 text-right w-44">Nominal</th>
                                    {isAdminOrFinance && <th className="px-4 py-3 text-center w-24">Aksi</th>}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700">
                                {filteredLedger.slice(0, ledgerLimit).map((tx: any) => (
                                    <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                                        <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                                            {isClient && tx.date ? format(new Date(tx.date), "dd/MM/yy") : "..."}
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="font-semibold text-slate-900 text-xs leading-snug truncate max-w-[400px]" title={tx.description}>{tx.description}</div>
                                            {tx.transaction && (
                                                <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                                                    {tx.transaction.bank} / {tx.transaction.referenceNumber || 'CASH'}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-4 py-3">
                                            <span className="inline-block px-2 py-0.5 bg-slate-100 rounded border border-slate-200 text-[11px] font-medium text-slate-700 truncate max-w-full">
                                                {tx.account?.name}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            <span className={cn(
                                                "px-2 py-0.5 rounded text-[11px] font-semibold border",
                                                tx.type === "DEBIT" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-blue-50 text-blue-700 border-blue-200"
                                            )}>
                                                {tx.type}
                                            </span>
                                        </td>
                                        <td className={cn(
                                            "px-4 py-3 text-right font-semibold font-mono tabular-nums text-xs",
                                            tx.type === "DEBIT" ? "text-emerald-700" : "text-slate-900"
                                        )}>
                                            {formatCurrency(Number(tx.amount))}
                                        </td>
                                        {isAdminOrFinance && (
                                            <td className="px-4 py-3 text-center">
                                                <div className="flex items-center justify-center gap-1">
                                                    {tx.transactionId && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                const found = transactions.find(t => t.id === tx.transactionId);
                                                                if (found) {
                                                                    setEditingTransaction(found);
                                                                    setShowModal(true);
                                                                } else {
                                                                    alert("Transaksi utama tidak ditemukan.");
                                                                }
                                                            }}
                                                            className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                                            title="Edit Transaksi"
                                                        >
                                                            <Pencil className="h-3.5 w-3.5" />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(tx.transactionId || tx.id, !tx.transactionId)}
                                                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                                                        title={tx.transactionId ? "Hapus Transaksi" : "Hapus Jurnal"}
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                </div>
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Mobile Card View */}
                        <div className="md:hidden p-4 space-y-3">
                            {filteredLedger.slice(0, ledgerLimit).map((tx: any) => (
                                <div key={tx.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
                                    <div className="flex justify-between items-start mb-3">
                                        <div className="flex flex-col gap-1">
                                            <span className="text-xs font-mono text-slate-600">
                                                {isClient && tx.date ? format(new Date(tx.date), "dd MMM yyyy") : "..."}
                                            </span>
                                            <span className={cn(
                                                "px-2 py-0.5 rounded text-[11px] font-medium border w-fit",
                                                tx.type === "DEBIT" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-blue-50 text-blue-700 border-blue-200"
                                            )}>
                                                {tx.type}
                                            </span>
                                        </div>
                                        <div className="text-right">
                                            <div className={cn(
                                                "text-base font-bold font-mono tabular-nums",
                                                tx.type === "DEBIT" ? "text-emerald-700" : "text-slate-900"
                                            )}>
                                                {formatCurrency(Number(tx.amount))}
                                            </div>
                                            <span className="text-[11px] text-slate-500">{tx.account?.name}</span>
                                        </div>
                                    </div>
                                    <div className="mb-3">
                                        <div className="font-semibold text-slate-900 text-sm leading-snug mb-1.5">{tx.description}</div>
                                        {tx.transaction && (
                                            <div className="text-[11px] text-slate-500 font-mono bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200/70">
                                                Ref: {tx.transaction.bank} / {tx.transaction.referenceNumber || 'CASH'}
                                            </div>
                                        )}
                                    </div>
                                    {isAdminOrFinance && (
                                        <div className="flex gap-2 w-full">
                                            {tx.transactionId && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const found = transactions.find(t => t.id === tx.transactionId);
                                                        if (found) {
                                                            setEditingTransaction(found);
                                                            setShowModal(true);
                                                        } else {
                                                            alert("Transaksi utama tidak ditemukan.");
                                                        }
                                                    }}
                                                    className="flex-1 h-8 flex items-center justify-center gap-1.5 text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium cursor-pointer"
                                                >
                                                    <Pencil className="h-3 w-3" /> Edit
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(tx.transactionId || tx.id, !tx.transactionId)}
                                                className="flex-1 h-8 flex items-center justify-center gap-1.5 text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg text-xs font-medium cursor-pointer"
                                            >
                                                <Trash2 className="h-3 w-3" /> Hapus
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                        {filteredLedger.length > ledgerLimit && (
                            <div className="py-3 text-center border-t border-slate-200 bg-slate-50/50">
                                <button
                                    type="button"
                                    onClick={() => setLedgerLimit(prev => prev + 100)}
                                    className="px-4 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-lg cursor-pointer"
                                >
                                    Muat Lebih Banyak ({Math.min(ledgerLimit, filteredLedger.length)} / {filteredLedger.length} Jurnal)
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {activeTab === "ap" && (
                    <>
                        <div className="overflow-x-auto custom-scrollbar">
                            {/* Desktop Table */}
                            <table className="w-full text-sm text-left min-w-[960px] table-fixed hidden md:table">
                                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                    <tr>
                                        <th className="px-4 py-3 w-40">Tgl / No. LPB</th>
                                        <th className="px-4 py-3">Supplier / Rincian Barang</th>
                                        <th className="px-4 py-3 w-32">Status</th>
                                        <th className="px-4 py-3 w-28 text-center">Bank / Tgl</th>
                                        <th className="px-4 py-3 text-right w-36">Nilai Tagihan</th>
                                        <th className="px-4 py-3 text-right w-36">Sisa Hutang</th>
                                        <th className="px-4 py-3 text-right w-60">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-slate-700">
                                    {filteredPurchases.map((p: any) => {
                                        const vendorDep = getPartnerOverpayment("PURCHASE", p.receivedFrom, p.receiptNumber);
                                        return (
                                        <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                                            <td className="px-4 py-3 align-top">
                                                <div className="text-xs font-mono font-medium text-slate-700">{isClient && p.createdAt ? format(new Date(p.createdAt), "dd/MM/yy") : "..."}</div>
                                                <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5" title={p.receiptNumber || ""}>{p.receiptNumber || "-"}</div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <div className="font-semibold text-slate-900 text-xs mb-1 truncate max-w-[260px]" title={p.receivedFrom}>{p.receivedFrom}</div>
                                                <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                                                    <span className={cn(
                                                        "inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium border",
                                                        p.isVerified ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-amber-50 text-amber-700 border-amber-200"
                                                    )}>
                                                        {p.isVerified ? "Terverifikasi Gudang" : "Menunggu Gudang"}
                                                    </span>
                                                    {vendorDep.total > 0 && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                            <Coins className="h-3 w-3" />
                                                            Deposit: {formatCurrency(vendorDep.total)}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex flex-col gap-0.5 max-h-16 overflow-y-auto custom-scrollbar border-t border-slate-100 pt-1">
                                                    {p.items?.map((item: any) => (
                                                        <div key={item.id} className="text-[11px] text-slate-500 truncate flex justify-between gap-2" title={item.product?.name}>
                                                            <span className="truncate">{item.product?.name || 'Item'}</span>
                                                            <span className="font-mono shrink-0">{item.quantity} {item.uom || 'PCS'}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <span className={cn(
                                                    "inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border",
                                                    p.paymentStatus === 'PAID'
                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                        : "bg-amber-50 text-amber-700 border-amber-200"
                                                )}>
                                                    {p.paymentStatus === 'PAID' ? 'LUNAS' : p.paymentStatus}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-center align-top">
                                                {(() => {
                                                    const info = getBankInfo(p.receiptNumber);
                                                    if (!info) return <span className="text-xs text-slate-300 font-mono">-</span>;
                                                    return (
                                                        <div className="flex flex-col gap-0.5">
                                                            <span className="text-[11px] font-semibold text-rose-700 font-mono">{info.code}</span>
                                                            <span className="text-[10px] text-slate-400 font-mono">{isClient && info.date ? format(new Date(info.date), "dd/MM") : ""}</span>
                                                        </div>
                                                    );
                                                })()}
                                            </td>
                                            <td className="px-4 py-3 text-right align-top">
                                                <div className="font-semibold font-mono text-slate-900 tabular-nums text-xs">{formatCurrency(p.total)}</div>
                                                {Number(p.paidAmount || 0) > 0 && (
                                                    <div className="text-[11px] text-emerald-700 font-mono mt-0.5">
                                                        Dibayar: {formatCurrency(Number(p.paidAmount))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 text-right align-top">
                                                <div className="font-semibold font-mono text-rose-700 tabular-nums text-xs">{formatCurrency(Number(p.total) - Number(p.paidAmount || 0))}</div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                                    {vendorDep.total > 0 && isAdminOrFinance && (
                                                        <button
                                                            type="button"
                                                            disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                            onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "OVERPAYMENT")}
                                                            className="px-2.5 py-1 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                                                            title={`Potong dari Kelebihan Bayar Supplier (${formatCurrency(vendorDep.total)})`}
                                                        >
                                                            <Coins className="h-3 w-3" />
                                                            Potong Deposit
                                                        </button>
                                                    )}
                                                    {p.paymentStatus === 'PENDING' && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                                onClick={() => handleVerifyPayment("PURCHASE", p.id, "CREDIT")}
                                                                className="px-2.5 py-1 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                                            >
                                                                {loading === p.id ? "..." : "Jadikan Hutang"}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                                onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), 0, p.receivedFrom, p.receiptNumber)}
                                                                className="px-2.5 py-1 border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                                            >
                                                                {loading === p.id ? "..." : "Bayar DP"}
                                                            </button>
                                                        </>
                                                    )}
                                                    {(p.paymentStatus === 'CREDIT' || p.paymentStatus === 'PARTIAL') && (
                                                        <button
                                                            type="button"
                                                            disabled={loading === p.id}
                                                            onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber)}
                                                            className="px-2.5 py-1 border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                                        >
                                                            Bayar Cicil
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                        onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "BANK", Math.max(0, Number(p.total) - Number(p.paidAmount || 0)), "PAID")}
                                                        className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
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
                            <div className="md:hidden p-4 space-y-3">
                                {filteredPurchases.map((p: any) => {
                                    const vendorDep = getPartnerOverpayment("PURCHASE", p.receivedFrom, p.receiptNumber);
                                    return (
                                    <div key={p.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
                                        <div className="flex justify-between items-start mb-3">
                                            <div className="flex flex-col gap-0.5">
                                                <span className="text-xs font-mono font-medium text-slate-600">{isClient && p.createdAt ? format(new Date(p.createdAt), "dd MMM yyyy") : "..."}</span>
                                                <div className="font-mono text-[11px] text-slate-400 truncate w-40">{p.receiptNumber || "-"}</div>
                                            </div>
                                            <span className={cn(
                                                "px-2 py-0.5 rounded text-[10px] font-medium border",
                                                p.isVerified ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-amber-50 text-amber-700 border-amber-200"
                                            )}>
                                                {p.isVerified ? "Terverifikasi" : "Menunggu Gudang"}
                                            </span>
                                        </div>
                                        <div className="mb-3">
                                            <div className="font-semibold text-slate-900 text-sm mb-1">{p.receivedFrom}</div>
                                            {vendorDep.total > 0 && (
                                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 mb-2">
                                                    <Coins className="h-3 w-3" />
                                                    Deposit: {formatCurrency(vendorDep.total)}
                                                </div>
                                            )}
                                            <div className="flex flex-col gap-1 max-h-24 overflow-y-auto custom-scrollbar mb-2.5 bg-slate-50 p-2 rounded-lg border border-slate-200/70">
                                                {p.items?.map((item: any) => (
                                                    <div key={item.id} className="text-[11px] text-slate-600 truncate flex justify-between gap-2" title={item.product?.name}>
                                                        <span className="truncate">{item.product?.name || 'Item'}</span>
                                                        <span className="font-mono shrink-0 font-medium">{item.quantity} {item.uom || 'PCS'}</span>
                                                    </div>
                                                ))}
                                            </div>
                                            <div className="flex justify-between items-center bg-slate-50 p-2.5 rounded-lg border border-slate-200/70">
                                                <div className="flex flex-col">
                                                    <span className="text-[11px] text-slate-500">Sisa Hutang</span>
                                                    <span className="text-sm font-semibold font-mono text-rose-700 tabular-nums">{formatCurrency(Number(p.total) - Number(p.paidAmount || 0))}</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="text-[11px] text-slate-500">Status</span>
                                                    <div className={cn(
                                                        "text-xs font-semibold",
                                                        p.paymentStatus === 'PAID' ? "text-emerald-700" : "text-amber-700"
                                                    )}>
                                                        {p.paymentStatus === 'PAID' ? 'LUNAS' : p.paymentStatus}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            {vendorDep.total > 0 && isAdminOrFinance && (
                                                <button
                                                    type="button"
                                                    disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                    onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "OVERPAYMENT")}
                                                    className="col-span-2 h-8 px-3 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5"
                                                >
                                                    <Coins className="h-3.5 w-3.5" />
                                                    Potong Deposit ({formatCurrency(vendorDep.total)})
                                                </button>
                                            )}
                                            {p.paymentStatus === 'PENDING' && (
                                                <button
                                                    type="button"
                                                    disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                    onClick={() => handleVerifyPayment("PURCHASE", p.id, "CREDIT")}
                                                    className="h-8 px-3 border border-slate-200 bg-white text-slate-700 text-xs font-medium rounded-lg"
                                                >
                                                    Jadikan Hutang
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                disabled={loading === p.id || (!p.isVerified && !isAdminOrFinance)}
                                                onClick={() => handlePartialPayment("PURCHASE", p.id, Number(p.total), Number(p.paidAmount || 0), p.receivedFrom, p.receiptNumber, "BANK", Math.max(0, Number(p.total) - Number(p.paidAmount || 0)), "PAID")}
                                                className={cn("h-8 px-3 bg-slate-900 text-white text-xs font-medium rounded-lg", p.paymentStatus === 'PENDING' ? "col-span-1" : "col-span-2")}
                                            >
                                                Lunasi
                                            </button>
                                        </div>
                                    </div>
                                    );
                                })}
                            </div>
                        </div>


                        <div className="mt-6 border-t border-slate-200 p-5">
                            <h3 className="text-sm font-semibold text-rose-800 mb-3">Pengajuan Retur Pembelian (Pending)</h3>
                            <div className="overflow-x-auto border border-slate-200 rounded-lg">
                                <table className="w-full text-sm text-left">
                                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] uppercase tracking-wider font-semibold">
                                        <tr>
                                            <th className="px-4 py-3">No. Retur</th>
                                            <th className="px-4 py-3">Tanggal Pengajuan</th>
                                            <th className="px-4 py-3">Ref. LPB</th>
                                            <th className="px-4 py-3">Supplier</th>
                                            <th className="px-4 py-3 text-center">Qty Diretur</th>
                                            <th className="px-4 py-3 text-center">Aksi</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {Array.isArray(filteredReturns) && filteredReturns.map((r: any) => (
                                            <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">

                                                <td className="px-4 py-3 font-mono text-xs font-semibold text-rose-700">{r.returnNumber}</td>
                                                <td className="px-4 py-3 text-slate-500 text-xs font-mono">{format(new Date(r.date || r.createdAt), "dd/MM/yyyy")}</td>
                                                <td className="px-4 py-3 text-slate-600 text-xs font-mono">{r.receipt?.receiptNumber}</td>
                                                <td className="px-4 py-3 text-xs font-medium text-slate-800">{r.receipt?.receivedFrom}</td>
                                                <td className="px-4 py-3 text-center text-xs font-semibold font-mono text-rose-700">
                                                    {r.items?.reduce((acc: number, i: any) => acc + i.quantity, 0)} Item
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <button
                                                        type="button"
                                                        disabled={loading === r.id}
                                                        onClick={() => handleVerifyReturn(r.id, r.receipt?.receivedFrom)}
                                                        className="bg-rose-700 text-white px-3 py-1 rounded-md text-xs font-medium hover:bg-rose-800 transition-colors disabled:opacity-50 cursor-pointer"
                                                    >
                                                        {loading === r.id ? "..." : "Verifikasi Retur"}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                        {filteredReturns.length === 0 && (
                                            <tr>
                                                <td colSpan={6} className="px-4 py-8 text-center text-slate-400 text-xs">
                                                    Tidak ada pengajuan retur pembelian yang menunggu verifikasi.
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
                        <div className="overflow-x-auto custom-scrollbar">
                            {/* Desktop Table */}
                            <table className="w-full text-sm text-left min-w-[960px] table-fixed hidden md:table">
                                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                    <tr>
                                        <th className="px-4 py-3 w-40">Tgl / No. SJ</th>
                                        <th className="px-4 py-3">Pelanggan / Rincian Barang</th>
                                        <th className="px-4 py-3 w-28">Status</th>
                                        <th className="px-4 py-3 w-28 text-center">Bank / Tgl</th>
                                        <th className="px-4 py-3 text-right w-36">Nilai Faktur</th>
                                        <th className="px-4 py-3 text-right w-36">Sisa Piutang</th>
                                        <th className="px-4 py-3 text-right w-60">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-slate-700">
                                    {Array.isArray(filteredSales) && filteredSales.map((s: any) => {
                                        const customerDep = getPartnerOverpayment("SALE", s.buyerName, s.deliveryNumber);
                                        return (
                                        <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                                            <td className="px-4 py-3 align-top">
                                                <div className="text-xs font-mono font-medium text-slate-700">{isClient ? format(new Date(s.createdAt), "dd/MM/yy") : "..."}</div>
                                                <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5" title={s.deliveryNumber}>{s.deliveryNumber}</div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <div className="font-semibold text-slate-900 text-xs truncate max-w-[260px]" title={s.buyerName}>{s.buyerName}</div>
                                                {customerDep.total > 0 && (
                                                    <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                        <Coins className="h-3 w-3" />
                                                        Deposit: {formatCurrency(customerDep.total)}
                                                    </div>
                                                )}
                                                <div className="mt-1.5 flex flex-col gap-0.5 max-h-16 overflow-y-auto custom-scrollbar border-t border-slate-100 pt-1">
                                                    {s.items?.map((item: any) => (
                                                        <div key={item.id} className="text-[11px] text-slate-500 truncate flex justify-between gap-2" title={item.product?.name}>
                                                            <span className="truncate">{item.product?.name || 'Item'}</span>
                                                            <span className="font-mono shrink-0">{item.quantity} {item.uom || 'PCS'}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <span className={cn(
                                                    "inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border",
                                                    s.paymentStatus === 'PAID'
                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                        : "bg-blue-50 text-blue-700 border-blue-200"
                                                )}>
                                                    {s.paymentStatus === 'PAID' ? 'LUNAS' : s.paymentStatus}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-center align-top">
                                                {(() => {
                                                    const info = getBankInfo(s.deliveryNumber);
                                                    if (!info) return <span className="text-xs text-slate-300 font-mono">-</span>;
                                                    return (
                                                        <div className="flex flex-col gap-0.5">
                                                            <span className="text-[11px] font-semibold text-emerald-700 font-mono">{info.code}</span>
                                                            <span className="text-[10px] text-slate-400 font-mono">{isClient && info.date ? format(new Date(info.date), "dd/MM") : ""}</span>
                                                        </div>
                                                    );
                                                })()}
                                            </td>
                                            <td className="px-4 py-3 text-right align-top">
                                                <div className="font-semibold font-mono text-slate-900 tabular-nums text-xs">{formatCurrency(s.total)}</div>
                                            </td>
                                            <td className="px-4 py-3 text-right align-top">
                                                <div className="font-semibold font-mono text-emerald-700 tabular-nums text-xs">
                                                    {formatCurrency(Number(s.total) - Number(s.paidAmount || 0))}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                                    {customerDep.total > 0 && isAdminOrFinance && (
                                                        <button
                                                            type="button"
                                                            disabled={loading === s.id}
                                                            onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "OVERPAYMENT")}
                                                            className="px-2.5 py-1 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                                                            title={`Potong dari Kelebihan Bayar Pelanggan (${formatCurrency(customerDep.total)})`}
                                                        >
                                                            <Coins className="h-3 w-3" />
                                                            Potong Deposit
                                                        </button>
                                                    )}
                                                    {s.paymentStatus === 'PENDING' && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                disabled={loading === s.id}
                                                                onClick={() => handleVerifyPayment("SALE", s.id, "CREDIT")}
                                                                className="px-2.5 py-1 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                                            >
                                                                {loading === s.id ? "..." : "Jadikan Piutang"}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={loading === s.id}
                                                                onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), 0, s.buyerName, s.deliveryNumber)}
                                                                className="px-2.5 py-1 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                                            >
                                                                {loading === s.id ? "..." : "Terima DP"}
                                                            </button>
                                                        </>
                                                    )}
                                                    {(s.paymentStatus === 'CREDIT' || s.paymentStatus === 'PARTIAL') && (
                                                        <button
                                                            type="button"
                                                            disabled={loading === s.id}
                                                            onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber)}
                                                            className="px-2.5 py-1 border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                                        >
                                                            Cicil Lagi
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        disabled={loading === s.id}
                                                        onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "BANK", Math.max(0, Number(s.total) - Number(s.paidAmount || 0)), "PAID")}
                                                        className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 cursor-pointer"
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
                            <div className="md:hidden p-4 space-y-3">
                                {Array.isArray(filteredSales) && filteredSales.map((s: any) => {
                                    const customerDep = getPartnerOverpayment("SALE", s.buyerName, s.deliveryNumber);
                                    return (
                                    <div key={s.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
                                        <div className="flex justify-between items-start mb-3">
                                            <div className="flex flex-col gap-0.5">
                                                <span className="text-xs font-mono font-medium text-slate-600">{isClient ? format(new Date(s.createdAt), "dd MMM yyyy") : "..."}</span>
                                                <div className="font-mono text-[11px] text-slate-400 truncate w-40">{s.deliveryNumber}</div>
                                            </div>
                                            <span className={cn(
                                                "px-2 py-0.5 rounded text-[10px] font-medium border",
                                                s.paymentStatus === 'PAID' ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-blue-50 text-blue-700 border-blue-200"
                                            )}>
                                                {s.paymentStatus === 'PAID' ? 'LUNAS' : s.paymentStatus}
                                            </span>
                                        </div>
                                        <div className="mb-3">
                                            <div className="font-semibold text-slate-900 text-sm mb-1">{s.buyerName}</div>
                                            {customerDep.total > 0 && (
                                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 mb-2">
                                                    <Coins className="h-3 w-3" />
                                                    Deposit: {formatCurrency(customerDep.total)}
                                                </div>
                                            )}
                                            <div className="flex flex-col gap-1 max-h-24 overflow-y-auto custom-scrollbar mb-2.5 bg-slate-50 p-2 rounded-lg border border-slate-200/70">
                                                {s.items?.map((item: any) => (
                                                    <div key={item.id} className="text-[11px] text-slate-600 truncate flex justify-between gap-2" title={item.product?.name}>
                                                        <span className="truncate">{item.product?.name || 'Item'}</span>
                                                        <span className="font-mono shrink-0 font-medium">{item.quantity} {item.uom || 'PCS'}</span>
                                                    </div>
                                                ))}
                                            </div>
                                            <div className="flex justify-between items-center bg-slate-50 p-2.5 rounded-lg border border-slate-200/70">
                                                <div className="flex flex-col">
                                                    <span className="text-[11px] text-slate-500">Nilai Faktur</span>
                                                    <span className="text-sm font-semibold font-mono text-slate-900 tabular-nums">{formatCurrency(s.total)}</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="text-[11px] text-slate-500">Sisa Piutang</span>
                                                    <div className="text-sm font-semibold font-mono text-emerald-700 tabular-nums">{formatCurrency(Number(s.total) - Number(s.paidAmount || 0))}</div>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            {customerDep.total > 0 && isAdminOrFinance && (
                                                <button
                                                    type="button"
                                                    disabled={loading === s.id}
                                                    onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "OVERPAYMENT")}
                                                    className="col-span-2 h-8 px-3 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5"
                                                >
                                                    <Coins className="h-3.5 w-3.5" />
                                                    Potong Deposit ({formatCurrency(customerDep.total)})
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                disabled={loading === s.id}
                                                onClick={() => handlePartialPayment("SALE", s.id, Number(s.total), Number(s.paidAmount || 0), s.buyerName, s.deliveryNumber, "BANK", Math.max(0, Number(s.total) - Number(s.paidAmount || 0)), "PAID")}
                                                className="col-span-2 h-8 px-3 bg-slate-900 text-white text-xs font-medium rounded-lg"
                                            >
                                                Lunasi Pembayaran
                                            </button>
                                        </div>
                                    </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Pending Sales Returns */}
                        <div className="p-5 mt-2 border-t border-slate-200 bg-slate-50/40">
                            <h3 className="text-sm font-semibold text-slate-900 mb-3">
                                Pengajuan Retur Penjualan (Pending)
                            </h3>
                            <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-lg bg-white">
                                <table className="w-full text-sm text-left hidden md:table">
                                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase font-semibold tracking-wider text-slate-500">
                                        <tr>
                                            <th className="px-4 py-3">No. Retur</th>
                                            <th className="px-4 py-3">Tanggal</th>
                                            <th className="px-4 py-3">Referensi SJ</th>
                                            <th className="px-4 py-3 text-right">Qty Diretur</th>
                                            <th className="px-4 py-3 text-center">Aksi</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {Array.isArray(filteredSalesReturns) && filteredSalesReturns.map((r: any) => (
                                            <tr key={r.id} className="hover:bg-slate-50/70">
                                                <td className="px-4 py-3">
                                                    <div className="font-mono text-xs font-semibold text-slate-900">{r.returnNumber}</div>
                                                    <div className="text-[11px] text-slate-500">{r.delivery?.buyerName}</div>
                                                </td>
                                                <td className="px-4 py-3 text-slate-500 text-xs font-mono">{format(new Date(r.date || r.createdAt), "dd/MM/yyyy")}</td>
                                                <td className="px-4 py-3 text-slate-600 font-mono text-xs">{r.delivery?.deliveryNumber}</td>
                                                <td className="px-4 py-3 text-right font-semibold font-mono text-slate-900 text-xs tabular-nums">
                                                    {r.items?.reduce((acc: number, i: any) => acc + i.quantity, 0)} PCS
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <button
                                                        type="button"
                                                        disabled={loading === r.id}
                                                        onClick={() => handleVerifySalesReturn(r.id, r.delivery?.buyerName)}
                                                        className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md cursor-pointer"
                                                    >
                                                        {loading === r.id ? "..." : "Setujui Retur"}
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
                    <div className="overflow-x-auto custom-scrollbar">
                        <table className="w-full text-sm text-left min-w-[820px] table-fixed hidden md:table">
                            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                <tr>
                                    <th className="px-4 py-3 w-44">Tanggal / No. LPB</th>
                                    <th className="px-4 py-3">Supplier / Vendor</th>
                                    <th className="px-4 py-3 w-28 text-center">Jumlah SKU</th>
                                    <th className="px-4 py-3 w-44">Gudang Tujuan</th>
                                    <th className="px-4 py-3 text-center w-40">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700">
                                {Array.isArray(unverifiedReceipts) && unverifiedReceipts.map((r: any) => (
                                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                                        <td className="px-4 py-3">
                                            <div className="text-xs font-mono font-medium text-slate-700">{isClient ? format(new Date(r.createdAt), "dd/MM/yy") : "..."}</div>
                                            <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5">{r.receiptNumber}</div>
                                        </td>
                                        <td className="px-4 py-3 font-semibold text-slate-900 text-xs">{r.receivedFrom}</td>
                                        <td className="px-4 py-3 text-center font-semibold font-mono text-xs tabular-nums">{r.items.length}</td>
                                        <td className="px-4 py-3">
                                            <span className="text-xs font-medium text-slate-700 bg-slate-100 px-2.5 py-1 rounded border border-slate-200 inline-block">
                                                {r.warehouse?.name}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            <span className="px-2.5 py-1 rounded text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1.5">
                                                <Clock className="h-3 w-3" /> Menunggu Checker
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Mobile Cards for Checker */}
                        <div className="md:hidden p-4 space-y-3">
                            {Array.isArray(unverifiedReceipts) && unverifiedReceipts.map((r: any) => (
                                <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
                                    <div className="flex justify-between items-start mb-2.5">
                                        <div className="flex flex-col gap-0.5">
                                            <span className="text-xs font-mono text-slate-600">{isClient ? format(new Date(r.createdAt), "dd MMM yyyy") : "..."}</span>
                                            <div className="font-mono text-[11px] text-slate-400 truncate w-40">{r.receiptNumber}</div>
                                        </div>
                                        <span className="px-2 py-0.5 bg-amber-50 rounded text-[10px] font-medium text-amber-800 border border-amber-200">
                                            Menunggu Gudang
                                        </span>
                                    </div>
                                    <div>
                                        <div className="font-semibold text-slate-900 text-sm mb-1">{r.receivedFrom}</div>
                                        <div className="text-xs text-slate-500">Gudang: {r.warehouse?.name}</div>
                                        <div className="text-xs font-medium text-slate-700 mt-1.5 font-mono">{r.items.length} SKU dalam pengiriman</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {activeTab === "purchase_requests" && (
                     <div className="overflow-x-auto custom-scrollbar">
                        {/* Desktop View */}
                        <table className="w-full text-sm text-left min-w-[820px] table-fixed hidden md:table">
                            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                <tr>
                                    <th className="px-4 py-3 w-44">Tanggal / No. PR</th>
                                    <th className="px-4 py-3">Pemohon</th>
                                    <th className="px-4 py-3 w-36">Kategori</th>
                                    <th className="px-4 py-3 text-right w-32">Jumlah Item</th>
                                    <th className="px-4 py-3 text-center w-44">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700">
                                {Array.isArray(filteredPurchaseRequests) && filteredPurchaseRequests.map((r: any) => (
                                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                                        <td className="px-4 py-3">
                                            <div className="text-xs font-mono font-medium text-slate-700">{isClient ? format(new Date(r.createdAt), "dd/MM/yy") : "..."}</div>
                                            <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5">{r.number}</div>
                                        </td>
                                        <td className="px-4 py-3 font-semibold text-slate-900 text-xs">{r.requestedBy?.name}</td>
                                        <td className="px-4 py-3">
                                            <span className={cn(
                                                "text-[11px] font-medium px-2 py-0.5 rounded border",
                                                r.category === "OPERASIONAL" 
                                                    ? "bg-indigo-50 text-indigo-700 border-indigo-200" 
                                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                            )}>
                                                {r.category || "PEMBELIAN"}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-right font-semibold font-mono text-xs tabular-nums">{r.items.length} Item</td>
                                        <td className="px-4 py-3 text-center">
                                            <button
                                                type="button"
                                                disabled={loading === r.id}
                                                onClick={() => handleVerifyPurchaseRequest(r.id, r.number)}
                                                className="h-8 px-4 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors w-full cursor-pointer"
                                            >
                                                {loading === r.id ? "..." : "Verifikasi Finance"}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {/* Mobile Cards for PR */}
                        <div className="md:hidden p-4 space-y-3">
                             {Array.isArray(filteredPurchaseRequests) && filteredPurchaseRequests.map((r: any) => (
                                <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
                                    <div className="flex justify-between items-start mb-2.5">
                                        <div className="flex flex-col gap-0.5">
                                            <span className="text-xs font-mono text-slate-600">{isClient ? format(new Date(r.createdAt), "dd MMM yyyy") : "..."}</span>
                                            <div className="font-mono text-[11px] text-slate-400 truncate w-40">{r.number}</div>
                                        </div>
                                        <span className="px-2 py-0.5 bg-amber-50 rounded text-[10px] font-medium text-amber-800 border border-amber-200">
                                            {r.category || "PEMBELIAN"}
                                        </span>
                                    </div>
                                    <div className="mb-3">
                                        <div className="font-semibold text-slate-900 text-sm mb-1">Pemohon: {r.requestedBy?.name}</div>
                                        <div className="text-xs text-slate-500">Gudang: {r.warehouse?.name}</div>
                                        <p className="text-xs font-medium text-slate-700 mt-1.5 font-mono">{r.items.length} baris item pengajuan</p>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={loading === r.id}
                                        onClick={() => handleVerifyPurchaseRequest(r.id, r.number)}
                                        className="w-full h-9 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
                                    >
                                        Setujui &amp; Verifikasi
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {activeTab === "overpayments" && (
                    <div className="p-5 space-y-5">
                        {/* Summary Cards */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                                <div>
                                    <p className="text-xs font-medium text-slate-600">Kelebihan Bayar Pelanggan (Akun 205)</p>
                                    <p className="text-xl font-bold font-mono tabular-nums text-indigo-700 mt-1">{formatCurrency(totalOverpaymentAR)}</p>
                                    <p className="text-xs text-slate-500 mt-1">
                                        {(overpayments || []).filter((o: any) => o.type === "SALE").length} dokumen • Saldo titipan / deposit customer di perusahaan
                                    </p>
                                </div>
                                <div className="p-2.5 bg-white border border-slate-200 text-indigo-700 rounded-lg">
                                    <ArrowUpCircle className="h-5 w-5" />
                                </div>
                            </div>
                            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                                <div>
                                    <p className="text-xs font-medium text-slate-600">Kelebihan Bayar Supplier (Akun 111)</p>
                                    <p className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">{formatCurrency(totalOverpaymentAP)}</p>
                                    <p className="text-xs text-slate-500 mt-1">
                                        {(overpayments || []).filter((o: any) => o.type === "PURCHASE").length} dokumen • Saldo uang muka / kelebihan bayar ke supplier
                                    </p>
                                </div>
                                <div className="p-2.5 bg-white border border-slate-200 text-amber-700 rounded-lg">
                                    <ArrowDownCircle className="h-5 w-5" />
                                </div>
                            </div>
                        </div>

                        {/* View & Filter Toolbar */}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
                                    <button
                                        type="button"
                                        onClick={() => setOverpaymentSubTab("ACTIVE")}
                                        className={cn(
                                            "h-7 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer",
                                            overpaymentSubTab === "ACTIVE"
                                                ? "bg-white text-slate-900 shadow-xs"
                                                : "text-slate-600 hover:text-slate-900"
                                        )}
                                    >
                                        Saldo Aktif ({filteredOverpayments.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setOverpaymentSubTab("HISTORY")}
                                        className={cn(
                                            "h-7 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5",
                                            overpaymentSubTab === "HISTORY"
                                                ? "bg-white text-slate-900 shadow-xs"
                                                : "text-slate-600 hover:text-slate-900"
                                        )}
                                    >
                                        <Clock className="h-3.5 w-3.5 text-slate-500" />
                                        Riwayat Edit, Pakai &amp; Hapus ({filteredOverpaymentHistory.length})
                                    </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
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
                                                "h-8 px-3 rounded-lg text-xs font-medium transition-colors border cursor-pointer",
                                                overpaymentFilter === f.key
                                                    ? "bg-slate-900 text-white border-slate-900"
                                                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                                            )}
                                        >
                                            {f.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                {isAdminOrFinance && (
                                    <button
                                        type="button"
                                        onClick={() => openDepositModal(overpaymentFilter === "PURCHASE" ? "PURCHASE" : "SALE")}
                                        className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-medium text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Coins className="h-3.5 w-3.5" />
                                        <span>+ Input Uang Muka</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={handleExportOverpayments}
                                    disabled={filteredOverpayments.length === 0 && filteredOverpaymentHistory.length === 0}
                                    className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-xs transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                >
                                    <Download className="h-3.5 w-3.5 text-emerald-700" />
                                    <span>Export Excel</span>
                                </button>
                            </div>
                        </div>

                        {overpaymentSubTab === "ACTIVE" ? (
                        <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-lg">
                            <table className="w-full text-sm text-left min-w-[1000px]">
                                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                    <tr>
                                        <th className="px-4 py-3">Posting Date</th>
                                        <th className="px-4 py-3">Kategori</th>
                                        <th className="px-4 py-3">Mitra</th>
                                        <th className="px-4 py-3">No. Referensi</th>
                                        <th className="px-4 py-3">Akun Kas / Bank</th>
                                        <th className="px-4 py-3 text-right">Total Tagihan</th>
                                        <th className="px-4 py-3 text-right">Total Dibayar</th>
                                        <th className="px-4 py-3 text-right">Saldo Deposit</th>
                                        {isAdminOrFinance && <th className="px-4 py-3 text-center">Aksi</th>}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredOverpayments.length === 0 ? (
                                        <tr>
                                            <td colSpan={isAdminOrFinance ? 9 : 8} className="px-4 py-10 text-center text-slate-400 text-xs">
                                                Belum ada data kelebihan bayar atau uang muka mitra.
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredOverpayments.map((op: any) => (
                                            <tr key={`${op.type}-${op.id}-${op.ref}`} className="hover:bg-slate-50/70 transition-colors">
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    <div className="font-mono text-xs font-medium text-slate-700">
                                                        {isClient && (op.postingDate || op.updatedAt || op.date) ? format(new Date(op.postingDate || op.updatedAt || op.date), "dd MMM yyyy") : "..."}
                                                    </div>
                                                    {isClient && op.date && (
                                                        <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                                                            Tgl Dok: {format(new Date(op.date), "dd/MM/yy")}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    <span className={cn(
                                                        "px-2 py-0.5 rounded text-[11px] font-medium border",
                                                        op.type === "SALE"
                                                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                            : "bg-amber-50 text-amber-800 border-amber-200"
                                                    )}>
                                                        {op.type === "SALE" ? "Pelanggan (AR)" : "Supplier (AP)"}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 font-semibold text-xs text-slate-900">{op.partner}</td>
                                                <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                                                    <div>{op.ref}</div>
                                                    {op.isStandaloneDeposit && (
                                                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-sans font-medium">
                                                            Uang Muka Awal
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    {op.bankName ? (
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px] font-medium border border-slate-200">
                                                                {op.bankCode}
                                                            </span>
                                                            <span className="text-xs text-slate-700">{op.bankName}</span>
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs font-mono text-slate-300">-</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 whitespace-nowrap">
                                                    {op.isStandaloneDeposit ? <span className="text-slate-400">Deposit Awal</span> : formatCurrency(op.grandTotal)}
                                                </td>
                                                <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                                                    <div>{formatCurrency(op.paidAmount)}</div>
                                                    {op.isStandaloneDeposit && Number(op.usedAmount || 0) > 0 && (
                                                        <div className="text-[11px] font-normal text-slate-500 mt-0.5">
                                                            Terpakai: {formatCurrency(op.usedAmount)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                                    <span className={cn(
                                                        "px-2.5 py-1 rounded font-mono text-xs font-semibold border",
                                                        op.type === "SALE"
                                                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                            : "bg-amber-50 text-amber-800 border-amber-200"
                                                    )}>
                                                        +{formatCurrency(op.overpayment)}
                                                    </span>
                                                </td>
                                                {isAdminOrFinance && (
                                                    <td className="px-4 py-3 text-center whitespace-nowrap">
                                                        {op.isStandaloneDeposit ? (
                                                            <button
                                                                type="button"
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
                                                                className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-medium rounded-md transition-colors inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                                                title={Number(op.usedAmount || 0) > 0 ? "Sebagian saldo sudah dipakai melunasi faktur" : "Hapus Uang Muka ini"}
                                                            >
                                                                <Trash2 className="h-3 w-3" /> {Number(op.usedAmount || 0) > 0 ? "Terpakai" : "Hapus"}
                                                            </button>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenEditPayment({
                                                                    id: op.id,
                                                                    groupedIds: op.groupedIds,
                                                                    isGrouped: op.isGrouped,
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
                                                                className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-medium rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                                                                title="Sesuaikan Nominal"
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
                        ) : (
                        <div className="space-y-3">
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2">
                                <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                                <span>
                                    Menampilkan kronologi lengkap aktivitas <strong>Input Uang Muka</strong>, pemakaian <strong>Potong Deposit</strong> ke faktur, penyesuaian (<strong>Sesuaikan</strong>), pembatalan (<strong>Batal Pelunasan</strong>), penghapusan (<strong>Hapus Deposit</strong>), serta mutasi jurnal Akun 205 &amp; 111.
                                </span>
                            </div>
                            <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-lg">
                                <table className="w-full text-sm text-left min-w-[1000px]">
                                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                        <tr>
                                            <th className="px-4 py-3">Waktu / Tgl</th>
                                            <th className="px-4 py-3">User / Sumber</th>
                                            <th className="px-4 py-3">Aksi</th>
                                            <th className="px-4 py-3">Mitra &amp; Referensi</th>
                                            <th className="px-4 py-3">Keterangan Perubahan</th>
                                            <th className="px-4 py-3 text-right">Nominal</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {filteredOverpaymentHistory.length === 0 ? (
                                            <tr>
                                                <td colSpan={6} className="px-4 py-10 text-center text-slate-400 text-xs">
                                                    Belum ada riwayat aktivitas kelebihan bayar yang cocok dengan filter ini.
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredOverpaymentHistory.map((h: any) => {
                                                const badgeCls =
                                                    h.action === "APPLY_OVERPAYMENT" || h.action === "JOURNAL_USE"
                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                        : h.action === "DELETE_PARTNER_DEPOSIT" || h.action === "DELETE_FINANCE_TRANSACTION" || h.action === "VOID_SETTLED_PAYMENT"
                                                            ? "bg-rose-50 text-rose-700 border-rose-200"
                                                            : h.action === "EDIT_SETTLED_PAYMENT"
                                                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                                                : "bg-indigo-50 text-indigo-700 border-indigo-200";
                                                return (
                                                    <tr key={h.id} className="hover:bg-slate-50/70 transition-colors">
                                                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                                                            {isClient && h.timestamp ? format(new Date(h.timestamp), "dd MMM yyyy HH:mm") : "-"}
                                                        </td>
                                                        <td className="px-4 py-3 text-xs">
                                                            <div className="font-semibold text-slate-900">{h.userName}</div>
                                                            <div className="text-[11px] text-slate-500">{h.userRole}</div>
                                                        </td>
                                                        <td className="px-4 py-3 whitespace-nowrap">
                                                            <span className={cn("px-2 py-0.5 rounded text-[11px] font-medium border", badgeCls)}>
                                                                {h.actionLabel}
                                                            </span>
                                                        </td>
                                                        <td className="px-4 py-3 text-xs">
                                                            <div className="font-semibold text-slate-900">{h.partner}</div>
                                                            <div className="font-mono text-[11px] text-slate-500 mt-0.5">{h.ref}</div>
                                                        </td>
                                                        <td className="px-4 py-3 text-xs text-slate-700 max-w-md leading-relaxed">
                                                            {h.summary}
                                                        </td>
                                                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                                                            {formatCurrency(Number(h.amount || 0))}
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                        )}
                    </div>
                )}

                {activeTab === "history" && (
                    <div className="p-5 space-y-8">
                        {/* Settled Sales (AR) */}
                        <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-800">Riwayat Pelunasan Piutang (AR)</h4>
                                <select
                                    value={arHistoryMonth}
                                    onChange={(e) => setArHistoryMonth(e.target.value)}
                                    className="h-8 text-xs font-medium bg-white text-slate-700 border border-slate-200 rounded-lg px-2.5 outline-none focus:border-slate-900 cursor-pointer"
                                >
                                    <option value="ALL">Semua Bulan</option>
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
                            <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-lg">
                                <table className="w-full text-sm text-left min-w-[920px] table-fixed">
                                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                        <tr>
                                            <th className="px-4 py-3 w-32 whitespace-nowrap">Tgl Verifikasi Bayar</th>
                                            <th className="px-4 py-3">Pelanggan</th>
                                            <th className="px-4 py-3 w-44 whitespace-nowrap">No. Referensi</th>
                                            <th className="px-4 py-3 w-28 text-center whitespace-nowrap">Tipe</th>
                                            <th className="px-4 py-3 text-right w-40 whitespace-nowrap">Nominal Lunas</th>
                                            {isAdminOrFinance && <th className="px-4 py-3 w-40 text-center whitespace-nowrap">Aksi</th>}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-slate-700">
                                        {filteredSettledSales.slice(0, arHistoryLimit).map((s: any) => (
                                            <tr key={`sale-${s.id}`} onClick={() => setSelectedHistoryItem({ ...s, historyType: 'AR' })} className="hover:bg-slate-50/70 transition-colors cursor-pointer">
                                                <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                                                    <div>{isClient && (s.postingDate || s.updatedAt) ? format(new Date(s.postingDate || s.updatedAt), "dd/MM/yy") : "..."}</div>
                                                    {isClient && s.updatedAt && (
                                                        <div className="text-[10px] text-slate-400">Upd: {format(new Date(s.updatedAt), "dd/MM/yy HH:mm")}</div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <div className="font-semibold text-slate-900 text-xs truncate">{s.buyerName}</div>
                                                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                                        {s.bankAccount && s.bankAccount !== "-" ? `${s.bankAccount} • ` : ""}{s.paymentVerifiedBy || s.createdBy?.name || 'Finance'}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">{s.deliveryNumber}</td>
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className="px-2 py-0.5 rounded text-[11px] font-medium border bg-emerald-50 text-emerald-700 border-emerald-200">PELUNASAN</span>
                                                </td>
                                                <td className="px-4 py-3 text-right font-semibold font-mono tabular-nums text-xs text-emerald-700 whitespace-nowrap">
                                                    <div>{formatCurrency(Number(s.paidAmount || s.total))}</div>
                                                    {Number(s.paidAmount || 0) > Number(s.total || 0) && (
                                                        <div className="text-[10px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded inline-block mt-1">
                                                            +Lebih {formatCurrency(Number(s.paidAmount) - Number(s.total))}
                                                        </div>
                                                    )}
                                                </td>
                                                {isAdminOrFinance && (
                                                    <td className="px-4 py-3 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                                        <div className="flex items-center justify-center gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenEditPayment(s, 'SALE')}
                                                                className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
                                                                title="Edit Pelunasan"
                                                            >
                                                                <Pencil className="h-3 w-3" /> Edit
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    if (confirm(`Batalkan pelunasan piutang ini? Status akan kembali ke CREDIT.`)) {
                                                                        const gIds = (s.isGrouped && s.groupedIds?.length > 0) ? s.groupedIds : undefined;
                                                                        const id = (gIds && gIds.length > 1) ? `GROUP_${s.deliveryNumber}` : (gIds?.[0] || s.id);
                                                                        setLoading(id);
                                                                        callAction("editSettledPayment", 'SALE', id, 0, new Date(), "", undefined, gIds)
                                                                            .then(() => { alert("Pelunasan berhasil dibatalkan."); router.refresh(); })
                                                                            .catch(() => alert("Gagal membatalkan pelunasan."))
                                                                            .finally(() => setLoading(null));
                                                                    }
                                                                }}
                                                                className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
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
                                                <td colSpan={isAdminOrFinance ? 6 : 5} className="px-4 py-8 text-center text-slate-400 text-xs">
                                                    Tidak ada riwayat pelunasan piutang untuk periode ini.
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                                {filteredSettledSales.length > arHistoryLimit && (
                                    <div className="py-3 text-center border-t border-slate-200 bg-slate-50/50">
                                        <button
                                            type="button"
                                            onClick={() => setArHistoryLimit(prev => prev + 50)}
                                            className="px-4 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-lg cursor-pointer"
                                        >
                                            Muat Lebih Banyak ({Math.min(arHistoryLimit, filteredSettledSales.length)} / {filteredSettledSales.length})
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Settled Purchases (AP) */}
                        <div className="space-y-3 pt-4 border-t border-slate-200">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-800">Riwayat Pembayaran Hutang (AP)</h4>
                                <select
                                    value={apHistoryMonth}
                                    onChange={(e) => setApHistoryMonth(e.target.value)}
                                    className="h-8 text-xs font-medium bg-white text-slate-700 border border-slate-200 rounded-lg px-2.5 outline-none focus:border-slate-900 cursor-pointer"
                                >
                                    <option value="ALL">Semua Bulan</option>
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
                            <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-lg">
                                <table className="w-full text-sm text-left min-w-[920px] table-fixed">
                                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                        <tr>
                                            <th className="px-4 py-3 w-32 whitespace-nowrap">Tgl Verifikasi Bayar</th>
                                            <th className="px-4 py-3">Supplier</th>
                                            <th className="px-4 py-3 w-44 whitespace-nowrap">No. Referensi</th>
                                            <th className="px-4 py-3 w-28 text-center whitespace-nowrap">Tipe</th>
                                            <th className="px-4 py-3 text-right w-40 whitespace-nowrap">Nominal Lunas</th>
                                            {isAdminOrFinance && <th className="px-4 py-3 w-40 text-center whitespace-nowrap">Aksi</th>}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-slate-700">
                                        {filteredSettledPurchases.slice(0, apHistoryLimit).map((p: any) => (
                                            <tr key={`purchase-${p.id}`} onClick={() => setSelectedHistoryItem({ ...p, historyType: 'AP' })} className="hover:bg-slate-50/70 transition-colors cursor-pointer">
                                                <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                                                    <div>{isClient && (p.postingDate || p.updatedAt) ? format(new Date(p.postingDate || p.updatedAt), "dd/MM/yy") : "..."}</div>
                                                    {isClient && p.updatedAt && (
                                                        <div className="text-[10px] text-slate-400">Upd: {format(new Date(p.updatedAt), "dd/MM/yy HH:mm")}</div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <div className="font-semibold text-slate-900 text-xs truncate">{p.receivedFrom}</div>
                                                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                                        {p.bankAccount && p.bankAccount !== "-" ? `${p.bankAccount} • ` : ""}{p.paymentVerifiedBy || p.createdBy?.name || 'Finance'}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">{p.receiptNumber}</td>
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className="px-2 py-0.5 rounded text-[11px] font-medium border bg-rose-50 text-rose-700 border-rose-200">PEMBAYARAN</span>
                                                </td>
                                                <td className="px-4 py-3 text-right font-semibold font-mono tabular-nums text-xs text-rose-700 whitespace-nowrap">
                                                    <div>{formatCurrency(Number(p.paidAmount || p.total))}</div>
                                                    {Number(p.paidAmount || 0) > Number(p.total || 0) && (
                                                        <div className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded inline-block mt-1">
                                                            +Lebih {formatCurrency(Number(p.paidAmount) - Number(p.total))}
                                                        </div>
                                                    )}
                                                </td>
                                                {isAdminOrFinance && (
                                                    <td className="px-4 py-3 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                                        <div className="flex items-center justify-center gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenEditPayment(p, 'PURCHASE')}
                                                                className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
                                                                title="Edit Pembayaran"
                                                            >
                                                                <Pencil className="h-3 w-3" /> Edit
                                                            </button>
                                                            <button
                                                                type="button"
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
                                                                className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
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
                                                <td colSpan={isAdminOrFinance ? 6 : 5} className="px-4 py-8 text-center text-slate-400 text-xs">
                                                    Tidak ada riwayat pembayaran hutang untuk periode ini.
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                                {filteredSettledPurchases.length > apHistoryLimit && (
                                    <div className="py-3 text-center border-t border-slate-200 bg-slate-50/50">
                                        <button
                                            type="button"
                                            onClick={() => setApHistoryLimit(prev => prev + 50)}
                                            className="px-4 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-lg cursor-pointer"
                                        >
                                            Muat Lebih Banyak ({Math.min(apHistoryLimit, filteredSettledPurchases.length)} / {filteredSettledPurchases.length})
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Operational Transactions Section */}
                        <div className="space-y-3 pt-4 border-t border-slate-200">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">Transaksi Operasional &amp; Mutasi Kas</h4>
                            <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-lg">
                                <table className="w-full text-sm text-left min-w-[920px] table-fixed hidden md:table">
                                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                                        <tr>
                                            <th className="px-4 py-3 w-28">Tanggal</th>
                                            <th className="px-4 py-3">Keterangan / Referensi</th>
                                            <th className="px-4 py-3 w-32">Tipe</th>
                                            <th className="px-4 py-3 w-40 text-right">Nominal</th>
                                            <th className="px-4 py-3 w-40">Dicatat Oleh</th>
                                            {isAdminOrFinance && <th className="px-4 py-3 text-center w-24">Aksi</th>}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-slate-700">
                                        {Array.isArray(transactions) && transactions.slice(0, txHistoryLimit).map((tx: any) => (
                                            <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                                                <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                                                    {isClient && tx.date ? format(new Date(tx.date), "dd/MM/yy") : "..."}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <div className="font-semibold text-slate-900 text-xs truncate max-w-[400px]">{tx.description}</div>
                                                    <div className="text-[11px] text-slate-400 font-mono mt-0.5">Ref: {tx.referenceNumber || 'INTERNAL'}</div>
                                                </td>
                                                <td className="px-4 py-3">
                                                    <span className={cn(
                                                        "px-2 py-0.5 rounded text-[11px] font-medium border",
                                                        tx.amount >= 0 ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-blue-50 text-blue-700 border-blue-200"
                                                    )}>
                                                        {tx.transactionType || (tx.amount >= 0 ? 'IN' : 'OUT')}
                                                    </span>
                                                </td>
                                                <td className={cn(
                                                    "px-4 py-3 text-right font-semibold font-mono tabular-nums text-xs",
                                                    tx.amount >= 0 ? "text-slate-900" : "text-rose-700"
                                                )}>
                                                    {formatCurrency(Math.abs(Number(tx.amount)))}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <div className="text-xs text-slate-700">{tx.createdBy?.name || 'System'}</div>
                                                </td>
                                                {isAdminOrFinance && (
                                                    <td className="px-4 py-3 text-center">
                                                        <div className="flex items-center justify-center gap-1">
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setEditingTransaction(tx);
                                                                    setShowModal(true);
                                                                }}
                                                                className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                                                title="Edit Transaksi"
                                                            >
                                                                <Pencil className="h-3.5 w-3.5" />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDelete(tx.id, false)}
                                                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                                                                title="Hapus Transaksi"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5" />
                                                            </button>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                {Array.isArray(transactions) && transactions.length > txHistoryLimit && (
                                    <div className="py-3 text-center border-t border-slate-200 bg-slate-50/50">
                                        <button
                                            type="button"
                                            onClick={() => setTxHistoryLimit(prev => prev + 50)}
                                            className="px-4 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-xs rounded-lg cursor-pointer"
                                        >
                                            Muat Lebih Banyak ({Math.min(txHistoryLimit, transactions.length)} / {transactions.length})
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === "tax_efaktur" && (
                    <div className="p-5 space-y-5">
                        {/* Tax Summary */}
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 flex flex-col md:flex-row gap-6 justify-between items-start md:items-center">
                            <div>
                                <p className="text-xs font-medium text-slate-500">Rekonsiliasi PPN Bulan Berjalan</p>
                                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                                    {formatCurrency(Math.abs(kurangLebihBayar))}
                                </p>
                                <span className={cn(
                                    "inline-flex items-center px-2.5 py-0.5 rounded text-[11px] font-medium border mt-2",
                                    kurangLebihBayar > 0 ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                )}>
                                    {kurangLebihBayar > 0 ? "Kurang Bayar (Hutang PPN)" : "Lebih Bayar (Kompensasi)"}
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-3 w-full md:w-auto">
                                <div className="bg-white rounded-lg p-3.5 min-w-[170px] border border-slate-200">
                                    <div className="text-[11px] font-medium text-slate-500">PPN Keluaran</div>
                                    <div className="text-sm font-bold font-mono text-slate-900 mt-1 tabular-nums">{formatCurrency(ppnKeluaran)}</div>
                                </div>
                                <div className="bg-white rounded-lg p-3.5 min-w-[170px] border border-slate-200">
                                    <div className="text-[11px] font-medium text-slate-500">PPN Masukan (Kredit)</div>
                                    <div className="text-sm font-bold font-mono text-slate-900 mt-1 tabular-nums">{formatCurrency(ppnMasukan)}</div>
                                </div>
                            </div>
                        </div>

                        {/* Export Buttons */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="rounded-xl p-5 bg-white border border-slate-200 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                <div>
                                    <div className="flex items-center gap-2.5 mb-1">
                                        <ArrowUpCircle className="h-4 w-4 text-blue-700" />
                                        <h4 className="font-semibold text-slate-900 text-sm">Faktur Pajak Keluaran</h4>
                                    </div>
                                    <p className="text-xs text-slate-500">Unduh file CSV format e-Faktur DJP untuk transaksi Penjualan.</p>
                                </div>
                                <a
                                    href={`/api/reports/e-faktur?type=keluaran&month=${currentMonth + 1}&year=${currentYear}`}
                                    download
                                    className="h-9 px-4 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium transition-colors"
                                >
                                    <Download className="h-3.5 w-3.5" /> CSV Keluaran
                                </a>
                            </div>

                            <div className="rounded-xl p-5 bg-white border border-slate-200 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                <div>
                                    <div className="flex items-center gap-2.5 mb-1">
                                        <ArrowDownCircle className="h-4 w-4 text-amber-700" />
                                        <h4 className="font-semibold text-slate-900 text-sm">Faktur Pajak Masukan</h4>
                                    </div>
                                    <p className="text-xs text-slate-500">Unduh file CSV format e-Faktur DJP untuk transaksi Pembelian (Kredit).</p>
                                </div>
                                <a
                                    href={`/api/reports/e-faktur?type=masukan&month=${currentMonth + 1}&year=${currentYear}`}
                                    download
                                    className="h-9 px-4 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium transition-colors"
                                >
                                    <Download className="h-3.5 w-3.5" /> CSV Masukan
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
                                                                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                                                                            Nominal Sama
                                                                        </span>
                                                                    )}
                                                                    {tx.isAmountClose && !tx.isAmountMatch && (
                                                                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                                                                            Nominal Mendekati
                                                                        </span>
                                                                    )}
                                                                    {tx.hasNameMatch && (
                                                                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                                                                            Nama Cocok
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

            {/* Partner Balances */}
            {(activeTab === "ap" || activeTab === "ar") && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-slate-900">
                                {activeTab === "ap" ? "Ringkasan Saldo Supplier (AP)" : "Ringkasan Saldo Pelanggan (AR)"}
                            </h3>
                            <span className="text-xs text-slate-500">8 mitra saldo terbesar</span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm text-left">
                                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                                    <tr>
                                        <th className="px-5 py-2.5">Nama Mitra</th>
                                        <th className="px-5 py-2.5 text-right">Saldo Berjalan</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {(activeTab === "ap" ? vendors : customers).slice(0, 8).map((v: any) => (
                                        <tr key={v.id} className="hover:bg-slate-50/70 transition-colors">
                                            <td className="px-5 py-3 text-xs font-medium text-slate-800">{v.name}</td>
                                            <td className={cn(
                                                "px-5 py-3 text-right font-semibold font-mono text-xs tabular-nums",
                                                activeTab === "ap" ? "text-rose-700" : "text-emerald-700"
                                            )}>
                                                {formatCurrency(v.balance || 0)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between">
                        <div>
                            <p className="text-xs font-medium text-slate-500">Ringkasan Posisi</p>
                            <h4 className="text-base font-bold text-slate-900 mt-0.5">
                                {activeTab === "ap" ? "Kewajiban Pembayaran (AP)" : "Tagihan Berjalan (AR)"}
                            </h4>
                        </div>
                        <div className="mt-6 space-y-3 text-xs">
                            <div className="flex justify-between items-center border-b border-slate-100 pb-2.5">
                                <span className="text-slate-500">{activeTab === "ap" ? "Jatuh Tempo (14 hr+)" : "Overdue (30 hr+)"}</span>
                                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                    {formatCurrency(activeTab === "ap" ? dueSoonAP : overdueAR)}
                                </span>
                            </div>
                            <div className="flex justify-between items-center border-b border-slate-100 pb-2.5">
                                <span className="text-slate-500">Total Belum Lunas</span>
                                <span className="font-mono font-bold text-slate-900 tabular-nums">
                                    {formatCurrency(activeTab === "ap" ? totalHutang : totalPiutang)}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Account Matrix for Ledger */}
            {activeTab === "ledger" && (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                    {Array.isArray(accounts) && accounts.map((account: any) => {
                        const isSensitiveBankAcc = ["101", "102", "103", "106", "107", "108", "109", "110", "206"].includes(String(account.code || ""));
                        const hideBalance = !canViewBankBalances && isSensitiveBankAcc;
                        return (
                            <div key={account.id} className="rounded-lg border border-slate-200 bg-white p-3.5 hover:border-slate-300 transition-colors">
                                <div className="flex justify-between items-center mb-2">
                                    <span className="text-[11px] font-mono font-medium text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">{account.code}</span>
                                    <Wallet className="h-3.5 w-3.5 text-slate-400" />
                                </div>
                                <h3 className="text-xs font-medium text-slate-700 truncate mb-1" title={account.name}>{account.name}</h3>
                                {hideBalance ? (
                                    <p className="text-[11px] font-medium text-slate-400 italic">Akses Terbatas</p>
                                ) : (
                                    <p className="text-sm font-bold font-mono text-slate-900 tabular-nums">{formatCurrency(account.balance || 0)}</p>
                                )}
                            </div>
                        );
                    })}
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
                <ReportPreviewModal
                    title={previewTitle}
                    data={previewData}
                    onClose={() => setShowPreview(false)}
                    onExport={handleExport}
                />
            )}

            {selectedHistoryItem && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-slate-900/50" onClick={() => setSelectedHistoryItem(null)} />
                    <div className="relative w-full max-w-4xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
                        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
                            <div className="flex items-center gap-3">
                                <span className={cn(
                                    "px-2 py-0.5 rounded text-[11px] font-medium border",
                                    selectedHistoryItem.historyType === 'AR' ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                                )}>
                                    {selectedHistoryItem.historyType === 'AR' ? 'Piutang (AR)' : 'Hutang (AP)'}
                                </span>
                                <h3 className="text-base font-semibold text-slate-900">
                                    {selectedHistoryItem.historyType === 'AR' ? 'Detail Pelunasan Piutang' : 'Detail Pembayaran Hutang'}
                                </h3>
                            </div>
                            <button type="button" onClick={() => setSelectedHistoryItem(null)} className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"><X className="h-4 w-4" /></button>
                        </div>

                        <div className="p-6 space-y-5 overflow-y-auto max-h-[70vh] custom-scrollbar">
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 p-4 rounded-lg bg-slate-50 border border-slate-200">
                                <div>
                                    <p className="text-[11px] text-slate-500">No. Dokumen</p>
                                    <p className="font-mono text-xs font-semibold text-slate-900 mt-0.5">{selectedHistoryItem.deliveryNumber || selectedHistoryItem.receiptNumber}</p>
                                    {selectedHistoryItem.date && (
                                        <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                                            Tgl Dokumen: {format(new Date(selectedHistoryItem.date), "dd MMM yyyy")}
                                        </p>
                                    )}
                                </div>
                                <div>
                                    <p className="text-[11px] text-slate-500">Mitra</p>
                                    <p className="text-xs font-semibold text-slate-900 mt-0.5">{selectedHistoryItem.buyerName || selectedHistoryItem.receivedFrom}</p>
                                </div>
                                <div>
                                    <p className="text-[11px] text-slate-500">Tanggal Verifikasi Pembayaran (Posting)</p>
                                    <p className="text-xs font-mono font-semibold text-indigo-700 mt-0.5">
                                        {(selectedHistoryItem.postingDate || selectedHistoryItem.updatedAt)
                                            ? format(new Date(selectedHistoryItem.postingDate || selectedHistoryItem.updatedAt), "dd MMMM yyyy")
                                            : "-"}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-[11px] text-slate-500">Waktu Update Sistem</p>
                                    <p className="text-xs font-mono font-semibold text-slate-700 mt-0.5">
                                        {selectedHistoryItem.updatedAt ? format(new Date(selectedHistoryItem.updatedAt), "dd MMMM yyyy HH:mm") : "-"}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-[11px] text-slate-500">Akun Bank / Kas</p>
                                    <p className="text-xs font-semibold text-slate-900 mt-0.5">
                                        {selectedHistoryItem.bankAccount && selectedHistoryItem.bankAccount !== "-" ? selectedHistoryItem.bankAccount : "-"}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-[11px] text-slate-500">Diverifikasi Oleh</p>
                                    <p className="text-xs font-semibold text-emerald-700 mt-0.5">
                                        {selectedHistoryItem.paymentVerifiedBy || selectedHistoryItem.createdBy?.name || 'Finance'}
                                    </p>
                                </div>
                            </div>

                            <div className="border border-slate-200 rounded-lg overflow-hidden">
                                <table className="w-full text-sm">
                                    <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                                        <tr>
                                            <th className="px-4 py-3 text-left">SKU &amp; Nama Barang</th>
                                            <th className="px-4 py-3 text-center">Qty</th>
                                            <th className="px-4 py-3 text-right">Harga</th>
                                            <th className="px-4 py-3 text-right">Subtotal</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {selectedHistoryItem.items?.map((item: any, idx: number) => (
                                            <tr key={idx}>
                                                <td className="px-4 py-3">
                                                    <div className="font-mono text-xs font-semibold text-slate-900">{item.product?.sku}</div>
                                                    <div className="text-[11px] text-slate-500 truncate max-w-[260px]">{item.product?.name}</div>
                                                </td>
                                                <td className="px-4 py-3 text-center font-mono text-xs tabular-nums">{item.quantity} {item.uom || item.product?.uom}</td>
                                                <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-600">{formatCurrency(Number(item.purchasePrice || item.salesPrice || 0))}</td>
                                                <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900">{formatCurrency(Number(item.quantity) * Number(item.purchasePrice || item.salesPrice || 0))}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot className="bg-slate-50 border-t border-slate-200">
                                        <tr>
                                            <td colSpan={3} className="px-4 py-3 text-right text-slate-600 text-xs font-semibold">Total Nilai Dokumen</td>
                                            <td className="px-4 py-3 text-right font-mono text-sm font-bold text-slate-900">{formatCurrency(Number(selectedHistoryItem.total || selectedHistoryItem.grandTotal || 0))}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </div>
                        {(selectedHistoryItem.historyType === 'AR' || selectedHistoryItem.historyType === 'AP') && isAdminOrFinance && (
                            <div className="bg-slate-50 px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        const isAR = selectedHistoryItem.historyType === 'AR';
                                        const type = isAR ? 'SALE' : 'PURCHASE';
                                        const labelType = isAR ? 'pelunasan piutang' : 'pembayaran hutang';
                                        if (confirm(`Apakah Anda yakin ingin membatalkan ${labelType} ini? Status pembayaran akan dikembalikan menjadi CREDIT dan jurnal pembayaran akan dihapus.`)) {
                                            const gIds = (type === 'SALE' && selectedHistoryItem.isGrouped && selectedHistoryItem.groupedIds?.length > 0)
                                                ? selectedHistoryItem.groupedIds
                                                : undefined;
                                            const id = selectedHistoryItem.id;
                                            setSelectedHistoryItem(null);
                                            setLoading(id);
                                            callAction("editSettledPayment", type, id, 0, new Date(), "", undefined, gIds)
                                                .then(() => {
                                                    alert("Pembayaran/pelunasan berhasil dibatalkan.");
                                                    router.refresh();
                                                })
                                                .catch(() => alert("Gagal membatalkan pembayaran/pelunasan."))
                                                .finally(() => setLoading(null));
                                        }
                                    }}
                                    className="h-9 px-4 border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
                                >
                                    Batal Pelunasan
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleOpenEditPayment(selectedHistoryItem, selectedHistoryItem.historyType === 'AR' ? 'SALE' : 'PURCHASE')}
                                    className="h-9 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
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
                const currentAmount = Number(sanitizeRupiahDigits(editPaymentAmount)) || 0;
                const overpayment = Math.max(0, currentAmount - remaining);
                const isLunas = currentAmount >= remaining;
                const isValid = currentAmount >= 0;
                const isAR = editPaymentModal.type === "SALE";

                return (
                    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-4 bg-slate-900/50">
                        <div className="absolute inset-0" onClick={() => setEditPaymentModal(null)} />
                        <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto custom-scrollbar bg-white rounded-xl border border-slate-200 shadow-2xl">
                            <div className="px-6 py-4 border-b border-slate-200 bg-white flex items-center justify-between">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 className="text-base font-semibold text-slate-900">
                                            {isAR ? "Edit Pelunasan Piutang" : "Edit Pembayaran Hutang"}
                                        </h3>
                                        <span className={cn("px-2 py-0.5 rounded text-[11px] font-medium border", isAR ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200")}>
                                            {isAR ? "AR" : "AP"}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-500 mt-0.5">Penyesuaian nominal, rekening bank, atau tanggal posting</p>
                                </div>
                                <button type="button" onClick={() => setEditPaymentModal(null)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="p-6 space-y-5">
                                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                                    <div>
                                        <span className="text-[11px] text-slate-500 block">{isAR ? "No. SJ / Invoice" : "No. LPB / Invoice"}</span>
                                        <span className="text-xs font-mono font-semibold text-slate-900 mt-0.5 block">{editPaymentModal.deliveryNumber}</span>
                                    </div>
                                    <div>
                                        <span className="text-[11px] text-slate-500 block">{isAR ? "Pelanggan" : "Supplier"}</span>
                                        <span className="text-xs font-semibold text-slate-900 mt-0.5 block">{editPaymentModal.buyerName}</span>
                                    </div>
                                </div>

                                <div className="flex justify-between items-center px-4 py-3 rounded-lg bg-slate-50 border border-slate-200">
                                    <span className="text-xs font-medium text-slate-600">Total Tagihan Dokumen</span>
                                    <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                                        {formatCurrency(remaining)}
                                    </span>
                                </div>

                                {(editPaymentModal.alreadyPaid > remaining || currentAmount < editPaymentModal.alreadyPaid) && (
                                    <div className={cn(
                                        "p-3 rounded-lg border flex items-start gap-2.5 text-xs",
                                        editPreserveBankBalance && currentAmount > 0 && currentAmount < editPaymentModal.alreadyPaid
                                            ? "bg-indigo-50 border-indigo-200 text-indigo-950"
                                            : "bg-amber-50 border-amber-200 text-amber-900"
                                    )}>
                                        <AlertCircle className={cn(
                                            "h-4 w-4 shrink-0 mt-0.5",
                                            editPreserveBankBalance && currentAmount > 0 && currentAmount < editPaymentModal.alreadyPaid
                                                ? "text-indigo-600"
                                                : "text-amber-600"
                                        )} />
                                        <div className="space-y-1">
                                            <p className="font-semibold">
                                                {editPreserveBankBalance && currentAmount > 0 && currentAmount < editPaymentModal.alreadyPaid
                                                    ? "Saldo Rekening Bank / Kas Dipertahankan Tetap Utuh"
                                                    : "Perhatian Dampak Saldo Kas/Bank"}
                                            </p>
                                            <p className={cn(
                                                "leading-relaxed",
                                                editPreserveBankBalance && currentAmount > 0 && currentAmount < editPaymentModal.alreadyPaid
                                                    ? "text-indigo-800"
                                                    : "text-amber-800"
                                            )}>
                                                {editPreserveBankBalance && currentAmount > 0 && currentAmount < editPaymentModal.alreadyPaid
                                                    ? `Saldo Bank/Kas tetap sebesar ${formatCurrency(editPaymentModal.alreadyPaid)}. Selisih sebesar ${formatCurrency(editPaymentModal.alreadyPaid - currentAmount)} dicatat ke Akun Kliring (115).`
                                                    : <>Tombol <strong>Sesuaikan</strong> mengubah nominal {isAR ? "penerimaan" : "pengeluaran"} langsung di rekening Bank/Kas (saat ini {formatCurrency(editPaymentModal.alreadyPaid)}).{isAR && editPaymentModal.alreadyPaid > remaining ? ' Jika hanya ingin merapikan/melunaskan status faktur tanpa mengubah saldo bank, centang opsi "Jangan potong / ubah saldo Rekening Bank/Kas" di bawah.' : ""}</>}
                                            </p>
                                        </div>
                                    </div>
                                )}

                                <div className="space-y-2">
                                    <label className="text-xs font-medium text-slate-700 block">Jumlah Pembayaran</label>
                                    <div className="relative">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-slate-400">Rp</span>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={formatRupiahDigits(editPaymentAmount)}
                                            onChange={e => setEditPaymentAmount(sanitizeRupiahDigits(e.target.value))}
                                            className="w-full h-11 bg-white border border-slate-300 rounded-lg pl-10 pr-3.5 text-base font-semibold font-mono text-slate-900 outline-none focus:border-slate-900"
                                            placeholder="0"
                                        />
                                    </div>
                                    {currentAmount > 0 && (
                                        <div className="space-y-2 pt-1">
                                            <p className={cn("text-xs font-medium", overpayment > 0 ? "text-indigo-700" : isLunas ? "text-emerald-700" : "text-slate-600")}>
                                                {overpayment > 0
                                                    ? `Status: Lunas penuh dengan kelebihan bayar ${formatCurrency(overpayment)}`
                                                    : isLunas
                                                        ? "Status: Lunas penuh"
                                                        : <span>{isAR ? "Sisa Piutang" : "Sisa Hutang"}: <span className="font-mono font-semibold">{formatCurrency(remaining - currentAmount)}</span></span>}
                                            </p>
                                            {overpayment > 0 && (
                                                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900">
                                                    <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                                                    <span>
                                                        Selama nominal masih lebih besar dari tagihan (<strong className="font-mono">{formatCurrency(overpayment)}</strong> lebih bayar), baris ini <strong>tetap ada di Kelebihan Bayar</strong>. Jika ingin melunaskan tanpa sisa lebih bayar, klik tombol hijau <strong>Pas Lunas</strong> di bawah.
                                                    </span>
                                                </div>
                                            )}
                                            {editPaymentModal.alreadyPaid > remaining && currentAmount === remaining && (
                                                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start gap-2 text-xs text-emerald-900">
                                                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                                                    <span>
                                                        Nominal sudah pas <strong className="font-mono">{formatCurrency(remaining)}</strong>. Klik <strong>Simpan Perubahan</strong> agar kelebihan bayar menjadi Rp 0 dan baris ini hilang dari daftar.
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {currentAmount === 0 && (
                                        <p className="text-xs font-medium text-rose-600">
                                            Nilai 0 akan membatalkan {isAR ? "pelunasan" : "pembayaran"} sepenuhnya dan menghapus jurnal terkait.
                                        </p>
                                    )}
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                        {[0.25, 0.5, 0.75, 1].map((pct) => (
                                            <button
                                                key={pct}
                                                type="button"
                                                onClick={() => {
                                                    setEditPaymentAmount(String(Math.round(remaining * pct)));
                                                    setEditPaymentStatusChoice(pct === 1 ? "PAID" : "PARTIAL");
                                                }}
                                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer"
                                            >
                                                {pct === 1 ? "100% (Lunas)" : `${pct * 100}%`}
                                            </button>
                                        ))}
                                        {editPaymentModal.alreadyPaid > remaining && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setEditPaymentAmount(String(Math.round(remaining)));
                                                    setEditPaymentStatusChoice("PAID");
                                                }}
                                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                                            >
                                                Pas Lunas ({formatCurrency(remaining)}) — Hapus Lebih Bayar
                                            </button>
                                        )}
                                    </div>
                                    {currentAmount > 0 && currentAmount < editPaymentModal.alreadyPaid && (
                                        <label className="mt-2 p-3 rounded-lg border border-indigo-200 bg-indigo-50/70 flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={editPreserveBankBalance}
                                                onChange={e => setEditPreserveBankBalance(e.target.checked)}
                                                className="h-4 w-4 mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                                            />
                                            <span>
                                                <strong className="font-semibold text-indigo-950 block">Jangan potong / ubah saldo Rekening Bank/Kas</strong>
                                                <span className="text-[11px] text-slate-600">
                                                    Centang ini bila pembayaran lama sudah sesuai di rekening bank — selisih <strong className="font-mono">{formatCurrency(editPaymentModal.alreadyPaid - currentAmount)}</strong> akan diselesaikan via Akun Kliring (115) tanpa mengubah saldo Bank/Kas.
                                                </span>
                                            </span>
                                        </label>
                                    )}
                                </div>

                                <div className="space-y-2">
                                    <label className="text-xs font-medium text-slate-700 block">Status Pembayaran</label>
                                    <div className="grid grid-cols-2 gap-2.5">
                                        <button
                                            type="button"
                                            onClick={() => setEditPaymentStatusChoice("PARTIAL")}
                                            className={cn(
                                                "h-10 px-3 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer",
                                                editPaymentStatusChoice === "PARTIAL"
                                                    ? "border-amber-600 bg-amber-50 text-amber-800"
                                                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                            )}
                                        >
                                            <Clock className="h-3.5 w-3.5" />
                                            <span>Belum Lunas (Parsial)</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setEditPaymentStatusChoice("PAID")}
                                            className={cn(
                                                "h-10 px-3 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer",
                                                editPaymentStatusChoice === "PAID"
                                                    ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                                                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                            )}
                                        >
                                            <CheckCircle2 className="h-3.5 w-3.5" />
                                            <span>Sudah Lunas (PAID)</span>
                                        </button>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-slate-700 block">Akun Bank / Kas</label>
                                        <select
                                            value={editBankId}
                                            onChange={e => setEditBankId(e.target.value)}
                                            className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-medium text-slate-900 outline-none focus:border-slate-900"
                                        >
                                            <option value="">-- Pilih Rekening / Kas --</option>
                                            {accounts.filter(a => ['101', '106', '107', '108', '109'].includes(a.code) || a.id === editBankId).map(acc => (
                                                <option key={acc.id} value={acc.id}>{acc.name} ({acc.code})</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-slate-700 block">Tanggal Posting</label>
                                        <input
                                            type="date"
                                            value={editPaymentDate}
                                            onChange={e => setEditPaymentDate(e.target.value)}
                                            className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-mono text-slate-800 outline-none focus:border-slate-900"
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setEditPaymentModal(null)}
                                    className="h-9 px-4 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg cursor-pointer"
                                >
                                    Batal
                                </button>
                                <button
                                    type="button"
                                    disabled={!isValid}
                                    onClick={handleEditPaymentSubmit}
                                    className="h-9 px-5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg disabled:opacity-50 cursor-pointer"
                                >
                                    Simpan Perubahan
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Unified Payment Modal */}
            {paymentModal && (() => {
                if (!paymentModal) return null;
                const remaining = Math.max(0, paymentModal.total - (paymentModal.alreadyPaid || 0));
                const progress = paymentModal.total > 0 ? Math.round(((paymentModal.alreadyPaid || 0) / paymentModal.total) * 100) : 0;
                const currentAmount = Number(sanitizeRupiahDigits(paymentAmount)) || 0;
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
                    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-4 bg-slate-900/50">
                        <div className="absolute inset-0" onClick={() => setPaymentModal(null)} />
                        <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto custom-scrollbar bg-white rounded-xl border border-slate-200 shadow-2xl">
                            <div className="px-6 py-4 border-b border-slate-200 bg-white flex items-center justify-between">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 className="text-base font-semibold text-slate-900">
                                            {isOverpayMode
                                                ? "Potong Saldo Deposit / Kelebihan Bayar"
                                                : isAR ? "Terima Pelunasan Piutang / DP" : "Bayar Hutang / DP"}
                                        </h3>
                                        <span className={cn(
                                            "px-2 py-0.5 rounded text-[11px] font-medium border",
                                            isOverpayMode
                                                ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                : isAR ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                                        )}>
                                            {isOverpayMode ? (isAR ? "Akun 205" : "Akun 111") : (isAR ? "AR" : "AP")}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        {isOverpayMode
                                            ? (isAR ? "Alokasi Deposit Pelanggan (205) ke Piutang Usaha (105)" : "Alokasi Deposit Supplier (111) ke Hutang Usaha (201)")
                                            : (isAR ? "Penerimaan pembayaran pelanggan" : "Pembayaran tagihan supplier")}
                                    </p>
                                </div>
                                <button type="button" onClick={() => setPaymentModal(null)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="p-6 space-y-5">
                                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                                    <div>
                                        <span className="text-[11px] text-slate-500 block">{isAR ? "Pelanggan" : "Supplier"}</span>
                                        <span className="text-xs font-semibold text-slate-900 block mt-0.5 truncate">{paymentModal.supplierName || "-"}</span>
                                        {paymentModal.refNumber && (
                                            <span className="text-[11px] font-mono text-slate-500 block truncate mt-0.5">{paymentModal.refNumber}</span>
                                        )}
                                    </div>
                                    <div className="text-right flex flex-col justify-between">
                                        <span className="text-[11px] text-slate-500">Progres Pelunasan</span>
                                        <div className="flex items-center gap-2 justify-end mt-1">
                                            <div className="w-20 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                                <div className={cn("h-full", isAR ? "bg-emerald-600" : "bg-rose-600")} style={{ width: `${progress}%` }} />
                                            </div>
                                            <span className="text-xs font-mono font-semibold text-slate-900 tabular-nums">{progress}%</span>
                                        </div>
                                    </div>
                                </div>

                                {hasOverpayAvailable && (
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-slate-700 block">Sumber Dana Pelunasan</label>
                                        <div className="grid grid-cols-2 gap-2.5">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setPaymentSourceMode("BANK");
                                                    setPaymentAmount("");
                                                }}
                                                className={cn(
                                                    "h-11 px-3 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer",
                                                    !isOverpayMode
                                                        ? "border-slate-900 bg-slate-900 text-white"
                                                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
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
                                                    "h-11 px-3 rounded-lg border text-xs font-medium transition-colors flex flex-col items-center justify-center leading-tight cursor-pointer",
                                                    isOverpayMode
                                                        ? "border-indigo-700 bg-indigo-700 text-white"
                                                        : "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                                                )}
                                            >
                                                <span className="inline-flex items-center gap-1">
                                                    <Coins className="h-3.5 w-3.5" />
                                                    Potong Deposit
                                                </span>
                                                <span className={cn("text-[10px] font-mono", isOverpayMode ? "text-indigo-100" : "text-indigo-700")}>
                                                    Saldo: {formatCurrency(partnerOverpay.total)}
                                                </span>
                                            </button>
                                        </div>
                                    </div>
                                )}

                                <div className="flex justify-between items-center px-4 py-3 rounded-lg bg-slate-50 border border-slate-200">
                                    <span className="text-xs font-medium text-slate-600">Sisa Tagihan</span>
                                    <span className={cn("text-base font-bold font-mono tabular-nums", isOverpayMode ? "text-indigo-700" : isAR ? "text-emerald-700" : "text-rose-700")}>
                                        {formatCurrency(remaining)}
                                    </span>
                                </div>

                                {isOverpayMode && (
                                    <div className="p-3.5 rounded-lg bg-indigo-50/70 border border-indigo-200 space-y-2.5">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="font-medium text-indigo-900">Saldo Deposit Tersedia</span>
                                            <span className="font-bold font-mono text-indigo-800">{formatCurrency(maxAvailableDeposit)}</span>
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-[11px] font-medium text-indigo-900 block">Sumber Deposit / Faktur Kelebihan Bayar</label>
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
                                                className="w-full h-9 bg-white border border-indigo-200 rounded-lg px-3 text-xs font-medium text-slate-800 outline-none focus:border-indigo-700"
                                            >
                                                <option value="AUTO">
                                                    Otomatis (FIFO - Terlama) • Total {formatCurrency(partnerOverpay.total)}
                                                </option>
                                                {partnerOverpay.items.map((item: any) => (
                                                    <option key={`${item.type}-${item.ref}`} value={item.ref}>
                                                        {item.ref} — Saldo {formatCurrency(item.overpayment)}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>
                                )}

                                <div className="space-y-2">
                                    <label className="text-xs font-medium text-slate-700 block">
                                        {isOverpayMode ? "Nominal Dipotong dari Deposit" : "Nominal Pembayaran"}
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-slate-400">Rp</span>
                                        <input
                                            ref={paymentInputRef}
                                            type="text"
                                            inputMode="numeric"
                                            value={formatRupiahDigits(paymentAmount)}
                                            onChange={e => setPaymentAmount(sanitizeRupiahDigits(e.target.value))}
                                            className="w-full h-11 bg-white border border-slate-300 rounded-lg pl-10 pr-3.5 text-base font-semibold font-mono text-slate-900 outline-none focus:border-slate-900"
                                            placeholder="0"
                                        />
                                    </div>

                                    {currentAmount > 0 && isOverpayMode && (
                                        <div className="space-y-1 pt-0.5 text-xs">
                                            {currentAmount > remaining ? (
                                                <p className="font-medium text-rose-600">
                                                    Nominal melebihi sisa tagihan ({formatCurrency(remaining)}).
                                                </p>
                                            ) : currentAmount > maxAvailableDeposit ? (
                                                <p className="font-medium text-rose-600">
                                                    Nominal melebihi saldo deposit tersedia ({formatCurrency(maxAvailableDeposit)}).
                                                </p>
                                            ) : (
                                                <>
                                                    <p className={cn("font-medium", isLunas ? "text-emerald-700" : "text-indigo-700")}>
                                                        {isLunas
                                                            ? "Status akhir: LUNAS (PAID) dari potongan deposit."
                                                            : <span>Pembayaran parsial • Sisa tagihan: <span className="font-mono font-semibold">{formatCurrency(remaining - currentAmount)}</span></span>}
                                                    </p>
                                                    <p className="text-slate-500">
                                                        Sisa saldo deposit setelah dipotong: <span className="font-mono font-semibold text-slate-800">{formatCurrency(maxAvailableDeposit - currentAmount)}</span>
                                                    </p>
                                                </>
                                            )}
                                        </div>
                                    )}

                                    {currentAmount > 0 && !isOverpayMode && (
                                        <div className="space-y-2 pt-0.5">
                                            <p className={cn("text-xs font-medium", overpayment > 0 ? "text-indigo-700" : isLunas ? "text-emerald-700" : "text-slate-600")}>
                                                {overpayment > 0
                                                    ? `Status: Lunas penuh dengan kelebihan bayar ${formatCurrency(overpayment)}`
                                                    : isLunas
                                                        ? "Status: Lunas penuh"
                                                        : <span>Sisa tagihan setelah bayar: <span className="font-mono font-semibold">{formatCurrency(remaining - currentAmount)}</span></span>}
                                            </p>
                                            {overpayment > 0 && (
                                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2 text-xs text-slate-600">
                                                    <Info className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" />
                                                    <span>
                                                        Selisih kelebihan pembayaran <strong className="font-mono text-slate-900">{formatCurrency(overpayment)}</strong> otomatis dicatat sebagai <strong>Deposit / Kelebihan Bayar</strong> ({isAR ? "Akun 205" : "Akun 111"}).
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="flex gap-1.5 flex-wrap pt-1">
                                        {isOverpayMode ? (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => setPaymentAmount(String(Math.round(maxApplicableFromDeposit)))}
                                                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-medium rounded-md transition-colors cursor-pointer"
                                                >
                                                    Pakai Maksimal ({formatCurrency(maxApplicableFromDeposit)})
                                                </button>
                                                {[0.25, 0.5].map((pct) => (
                                                    <button
                                                        key={pct}
                                                        type="button"
                                                        onClick={() => setPaymentAmount(String(Math.round(maxApplicableFromDeposit * pct)))}
                                                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer"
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
                                                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer"
                                                >
                                                    {pct === 1 ? "100% (Lunas)" : `${pct * 100}%`}
                                                </button>
                                            ))
                                        )}
                                    </div>
                                </div>

                                {!isOverpayMode && (
                                    <>
                                        <div className="space-y-1.5">
                                            <label className="text-xs font-medium text-slate-700 block">Status Pembayaran</label>
                                            <div className="grid grid-cols-2 gap-2.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setPaymentStatusChoice("PARTIAL")}
                                                    className={cn(
                                                        "h-10 px-3 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer",
                                                        !isLunas
                                                            ? "border-amber-600 bg-amber-50 text-amber-800"
                                                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                                    )}
                                                >
                                                    <Clock className="h-3.5 w-3.5" />
                                                    <span>Parsial / DP</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setPaymentStatusChoice("PAID")}
                                                    className={cn(
                                                        "h-10 px-3 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer",
                                                        isLunas
                                                            ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                                                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                                    )}
                                                >
                                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                                    <span>Sudah Lunas (PAID)</span>
                                                </button>
                                            </div>
                                            <p className="text-[11px] text-slate-500 leading-relaxed">
                                                Pilih <strong>Sudah Lunas</strong> jika pengiriman/faktur saat ini sudah dibayar penuh oleh buyer (pengiriman parsial). Pengiriman SJ susulan berikutnya akan muncul sebagai tagihan terpisah.
                                            </p>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-1.5">
                                                <label className="text-xs font-medium text-slate-700 block">Rekening Kas / Bank</label>
                                                <select
                                                    value={selectedBankId}
                                                    onChange={e => setSelectedBankId(e.target.value)}
                                                    className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-medium text-slate-900 outline-none focus:border-slate-900"
                                                >
                                                    <option value="">-- Pilih Rekening / Kas --</option>
                                                    {accounts.filter(a => ['101', '106', '107', '108', '109'].includes(a.code)).map(acc => (
                                                        <option key={acc.id} value={acc.id}>{acc.name} ({acc.code})</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-xs font-medium text-slate-700 block">Tanggal Posting</label>
                                                <input
                                                    type="date"
                                                    value={paymentDate}
                                                    onChange={e => setPaymentDate(e.target.value)}
                                                    className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-mono text-slate-800 outline-none focus:border-slate-900"
                                                />
                                            </div>
                                        </div>
                                    </>
                                )}

                                {isOverpayMode && (
                                    <>
                                        <div className="space-y-1.5">
                                            <label className="text-xs font-medium text-slate-700 block">Tanggal Posting</label>
                                            <input
                                                type="date"
                                                value={paymentDate}
                                                onChange={e => setPaymentDate(e.target.value)}
                                                className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-mono text-slate-800 outline-none focus:border-slate-900"
                                            />
                                        </div>
                                        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2 text-xs text-slate-600 leading-relaxed">
                                            <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                                            <span>
                                                <strong>Jurnal Otomatis (Non-Kas):</strong>{" "}
                                                {isAR
                                                    ? "Debit Akun 205 (Kelebihan Bayar Pelanggan) vs Kredit Akun 105 (Piutang Usaha). Saldo kas/bank tidak berubah."
                                                    : "Debit Akun 201 (Hutang Usaha) vs Kredit Akun 111 (Kelebihan Bayar Supplier). Saldo kas/bank tidak berubah."}
                                            </span>
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setPaymentModal(null)}
                                    className="h-9 px-4 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg cursor-pointer"
                                >
                                    Batal
                                </button>
                                <button
                                    type="button"
                                    disabled={!isValid}
                                    onClick={handlePaymentModalSubmit}
                                    className={cn(
                                        "h-9 px-5 text-white text-xs font-medium rounded-lg disabled:opacity-50 cursor-pointer",
                                        isOverpayMode
                                            ? "bg-indigo-700 hover:bg-indigo-800"
                                            : isAR ? "bg-emerald-700 hover:bg-emerald-800" : "bg-rose-700 hover:bg-rose-800"
                                    )}
                                >
                                    {isOverpayMode
                                        ? (isLunas ? "Potong Deposit (Lunas)" : "Potong Deposit (Parsial)")
                                        : (isLunas ? "Konfirmasi Lunas" : "Simpan Pembayaran")}
                                </button>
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
                const partnerQuery = depositPartnerName.trim().toLowerCase();
                const filteredPartners = (activePartnerList || []).filter((p: any) =>
                    !partnerQuery || String(p.name || "").toLowerCase().includes(partnerQuery)
                );
                const hasExactPartnerMatch = Boolean(
                    partnerQuery &&
                    (activePartnerList || []).some((p: any) => String(p.name || "").trim().toLowerCase() === partnerQuery)
                );
                const amountPreview = Number(sanitizeRupiahDigits(depositAmount)) || 0;
                const selectedBank = accounts.find((a: any) => a.id === depositBankId);

                return (
                    <div className="fixed inset-0 z-[115] flex items-end sm:items-center justify-center p-4 bg-slate-900/50">
                        <div className="absolute inset-0" onClick={() => !depositSubmitting && setDepositModal(false)} />
                        <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto custom-scrollbar bg-white rounded-xl border border-slate-200 shadow-2xl">
                            <div className="px-6 py-4 border-b border-slate-200 bg-white flex items-center justify-between">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 className="text-base font-semibold text-slate-900">Input Uang Muka Mitra</h3>
                                        <span className={cn(
                                            "px-2 py-0.5 rounded text-[11px] font-medium border",
                                            isAR ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-amber-50 text-amber-800 border-amber-200"
                                        )}>
                                            {isAR ? "Akun 205" : "Akun 111"}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        {isAR ? "Penerimaan uang muka / deposit pelanggan sebelum faktur terbit" : "Pembayaran uang muka / deposit ke supplier sebelum nota LPB"}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setDepositModal(false)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="p-6 space-y-4">
                                <div className="space-y-1.5">
                                    <label className="text-xs font-medium text-slate-700 block">Jenis Uang Muka</label>
                                    <div className="grid grid-cols-2 gap-2.5">
                                        <button
                                            type="button"
                                            onClick={() => { setDepositType("SALE"); setDepositPartnerName(""); setDepositPartnerOpen(false); }}
                                            className={cn(
                                                "h-10 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer",
                                                isAR ? "border-indigo-700 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                            )}
                                        >
                                            Buyer / Pelanggan (205)
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { setDepositType("PURCHASE"); setDepositPartnerName(""); setDepositPartnerOpen(false); }}
                                            className={cn(
                                                "h-10 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer",
                                                !isAR ? "border-amber-600 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                            )}
                                        >
                                            Supplier / Vendor (111)
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-1.5 relative">
                                    <label className="text-xs font-medium text-slate-700 block">
                                        {isAR ? "Nama Pelanggan / Buyer" : "Nama Supplier / Vendor"}
                                    </label>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
                                        <input
                                            type="text"
                                            value={depositPartnerName}
                                            onFocus={() => setDepositPartnerOpen(true)}
                                            onBlur={() => setTimeout(() => setDepositPartnerOpen(false), 150)}
                                            onChange={e => {
                                                setDepositPartnerName(e.target.value);
                                                setDepositPartnerOpen(true);
                                            }}
                                            placeholder={`Ketik atau cari nama ${isAR ? "pelanggan" : "supplier"}...`}
                                            className="w-full h-10 bg-white border border-slate-300 rounded-lg pl-9 pr-8 text-xs font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-900"
                                            autoComplete="off"
                                        />
                                        {depositPartnerName && (
                                            <button
                                                type="button"
                                                onMouseDown={e => e.preventDefault()}
                                                onClick={() => {
                                                    setDepositPartnerName("");
                                                    setDepositPartnerOpen(true);
                                                }}
                                                title="Bersihkan nama"
                                                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                                            >
                                                <X className="h-3.5 w-3.5" />
                                            </button>
                                        )}
                                    </div>

                                    {depositPartnerOpen && (
                                        <div className="absolute left-0 right-0 z-30 mt-1 max-h-52 overflow-y-auto custom-scrollbar rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                                            {filteredPartners.slice(0, 60).map((p: any) => {
                                                const isExact = String(p.name || "").trim().toLowerCase() === partnerQuery;
                                                return (
                                                    <button
                                                        key={p.id || p.name}
                                                        type="button"
                                                        onMouseDown={e => e.preventDefault()}
                                                        onClick={() => {
                                                            setDepositPartnerName(p.name);
                                                            setDepositPartnerOpen(false);
                                                        }}
                                                        className={cn(
                                                            "w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer",
                                                            isExact ? "bg-slate-100 font-semibold text-slate-900" : "text-slate-700 hover:bg-slate-50"
                                                        )}
                                                    >
                                                        <span className="truncate">{p.name}</span>
                                                        {isExact && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />}
                                                    </button>
                                                );
                                            })}
                                            {depositPartnerName.trim() && !hasExactPartnerMatch && (
                                                <button
                                                    type="button"
                                                    onMouseDown={e => e.preventDefault()}
                                                    onClick={() => {
                                                        setDepositPartnerName(depositPartnerName.trim());
                                                        setDepositPartnerOpen(false);
                                                    }}
                                                    className="w-full text-left px-3 py-2 text-xs text-indigo-700 bg-indigo-50/60 hover:bg-indigo-50 font-medium cursor-pointer"
                                                >
                                                    Gunakan nama baru: &ldquo;{depositPartnerName.trim()}&rdquo;
                                                </button>
                                            )}
                                            {filteredPartners.length === 0 && !depositPartnerName.trim() && (
                                                <div className="px-3 py-2.5 text-xs text-slate-400">
                                                    Ketik nama {isAR ? "pelanggan" : "supplier"} secara langsung.
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {depositPartnerName.trim() && (
                                        <p className={cn("text-[11px]", hasExactPartnerMatch ? "text-emerald-700" : "text-slate-500")}>
                                            {hasExactPartnerMatch
                                                ? "Terdaftar di daftar mitra — saldo akan terhubung otomatis saat tagihan terbit."
                                                : `Input sebagai mitra baru "${depositPartnerName.trim()}". Pastikan ejaan sama dengan faktur SO/SJ nanti.`}
                                        </p>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <label className="text-xs font-medium text-slate-700">Nominal Uang Muka</label>
                                        {amountPreview > 0 && (
                                            <span className="text-xs font-semibold font-mono text-indigo-700">
                                                {formatCurrency(amountPreview)}
                                            </span>
                                        )}
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-slate-400">Rp</span>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={formatRupiahDigits(depositAmount)}
                                            onChange={e => setDepositAmount(sanitizeRupiahDigits(e.target.value))}
                                            placeholder="2.000.000.000"
                                            className="w-full h-11 bg-white border border-slate-300 rounded-lg pl-10 pr-3.5 text-base font-semibold font-mono text-slate-900 outline-none focus:border-slate-900"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-slate-700 block">Rekening Kas / Bank</label>
                                        <select
                                            value={depositBankId}
                                            onChange={e => setDepositBankId(e.target.value)}
                                            className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-medium text-slate-900 outline-none focus:border-slate-900"
                                        >
                                            <option value="">-- Pilih Rekening --</option>
                                            {accounts.filter((a: any) => ["101", "106", "107", "108", "109"].includes(a.code)).map((acc: any) => (
                                                <option key={acc.id} value={acc.id}>{acc.name} ({acc.code})</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-slate-700 block">Tanggal Posting</label>
                                        <input
                                            type="date"
                                            value={depositDate}
                                            onChange={e => setDepositDate(e.target.value)}
                                            className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs font-mono text-slate-800 outline-none focus:border-slate-900"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-xs font-medium text-slate-700 block">Keterangan / Ref PO (Opsional)</label>
                                    <input
                                        type="text"
                                        value={depositNotes}
                                        onChange={e => setDepositNotes(e.target.value)}
                                        placeholder="Contoh: Transfer DP awal sebelum terbit SJ"
                                        className="w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-xs text-slate-800 outline-none focus:border-slate-900"
                                    />
                                </div>

                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2 text-xs text-slate-600 leading-relaxed">
                                    <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                                    <span>
                                        <strong>Jurnal Otomatis:</strong>{" "}
                                        {isAR
                                            ? `Debit ${selectedBank ? selectedBank.name : "Kas/Bank"} vs Kredit Akun 205 (Kelebihan Bayar Pelanggan). Bukan omzet sebelum SJ diterbitkan — saldo siap dipotong via tombol "Potong Deposit" saat faktur KB-TRN / KB-TRD terbit.`
                                            : `Debit Akun 111 (Kelebihan Bayar Supplier) vs Kredit ${selectedBank ? selectedBank.name : "Kas/Bank"}. Saldo siap dipotong via tombol "Potong Deposit" saat nota LPB terbit.`}
                                    </span>
                                </div>
                            </div>

                            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    disabled={depositSubmitting}
                                    onClick={() => setDepositModal(false)}
                                    className="h-9 px-4 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg cursor-pointer"
                                >
                                    Batal
                                </button>
                                <button
                                    type="button"
                                    disabled={depositSubmitting || amountPreview <= 0 || !depositBankId || !depositPartnerName.trim()}
                                    onClick={handleDepositSubmit}
                                    className={cn(
                                        "h-9 px-5 text-white text-xs font-medium rounded-lg disabled:opacity-50 cursor-pointer",
                                        isAR ? "bg-indigo-700 hover:bg-indigo-800" : "bg-amber-700 hover:bg-amber-800"
                                    )}
                                >
                                    {depositSubmitting ? "Menyimpan..." : "Simpan Uang Muka"}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
