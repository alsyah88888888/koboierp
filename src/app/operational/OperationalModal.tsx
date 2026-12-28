"use client";

import { useState, useEffect } from "react";
import { X, Save, AlertCircle } from "lucide-react";
import { callAction } from "@/proxy";

import { toast } from "react-hot-toast";
import { formatCurrency } from "@/lib/utils";

interface OperationalModalProps {
    isOpen: boolean;
    onClose: () => void;
    coa: any[];
    transaction?: any; // Add for edit mode
}

export function OperationalModal({ isOpen, onClose, coa, transaction }: OperationalModalProps) {
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        transactionType: "PAYMENT" as "PAYMENT" | "RECEIPT" | "TRANSFER",
        bank: "Bank BCA",
        date: new Date().toISOString().split('T')[0],
        referenceNumber: "",
        description: "",
        amount: "",
        accountId: "", // The Expense Account
        bankAccountId: "", // The Bank Account
        salesPerson: "", // Tag to salesperson (BC, PF, etc)
        invoiceNumber: "", // Tautan nomor invoice
        receiptNumber: "", // Tautan nomor LPB
    });
    const [contextType, setContextType] = useState<"GENERAL" | "SALES" | "PURCHASE">("GENERAL");
    const [detectedSale, setDetectedSale] = useState<{
        salesPerson: string;
        invoiceNumber: string;
        buyerName: string;
    } | null>(null);
    const [searchingRef, setSearchingRef] = useState(false);

    const [salesRefs, setSalesRefs] = useState<any[]>([]);
    const [purchaseRefs, setPurchaseRefs] = useState<any[]>([]);
    const [isRefDropdownOpen, setIsRefDropdownOpen] = useState(false);
    const [isPurchaseDropdownOpen, setIsPurchaseDropdownOpen] = useState(false);
    const [refSearch, setRefSearch] = useState("");
    const [purchaseSearch, setPurchaseSearch] = useState("");
    const [salesDocFilter, setSalesDocFilter] = useState<"ALL" | "KB-TRN" | "KB-TRD">("ALL");
    const [purchaseDocFilter, setPurchaseDocFilter] = useState<"ALL" | "KB-LPB" | "KB-LPBD">("ALL");

    useEffect(() => {
        if (!isOpen) return;

        const loadSalesRefs = async () => {
            try {
                const [res, pRes] = await Promise.all([
                    callAction("getRecentSalesReferences"),
                    callAction("getRecentPurchaseReferences")
                ]);
                if (Array.isArray(res)) {
                    setSalesRefs(res);
                }
                if (Array.isArray(pRes)) {
                    setPurchaseRefs(pRes);
                }
            } catch (err) {
                console.error("Error loading sales references:", err);
            }
        };

        loadSalesRefs();
    }, [isOpen]);

    useEffect(() => {
        if (isOpen && transaction) {
            const bankJournal = transaction.journals?.find((j: any) => 
                ["101", "102", "103", "106", "107", "108", "109", "110"].some(prefix => j.account?.code?.startsWith(prefix))
            );
            const categoryJournal = transaction.journals?.find((j: any) => 
                !["101", "102", "103", "106", "107", "108", "109", "110"].some(prefix => j.account?.code?.startsWith(prefix))
            );

            setFormData({
                transactionType: (transaction.transactionType || "PAYMENT") as "PAYMENT" | "RECEIPT",
                bank: transaction.bank || "",
                date: transaction.date ? new Date(transaction.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
                referenceNumber: transaction.referenceNumber || "",
                description: transaction.description || "",
                amount: transaction.amount ? Math.round(Number(transaction.amount)).toString() : "",
                accountId: categoryJournal?.accountId || "",
                bankAccountId: bankJournal?.accountId || "",
                salesPerson: transaction.salesPerson || "",
                invoiceNumber: transaction.invoiceNumber || "",
                receiptNumber: transaction.receiptNumber || "",
            });
            setContextType(transaction.invoiceNumber ? "SALES" : transaction.receiptNumber ? "PURCHASE" : "GENERAL");
        } else if (isOpen) {
            setFormData({
                transactionType: "PAYMENT",
                bank: "Bank BCA",
                date: new Date().toISOString().split('T')[0],
                referenceNumber: "",
                description: "",
                amount: "",
                accountId: "",
                bankAccountId: "",
                salesPerson: "",
                invoiceNumber: "",
                receiptNumber: "",
            });
            setContextType("GENERAL");
        }
    }, [transaction, isOpen]);

    useEffect(() => {
        if (!formData.referenceNumber) {
            setDetectedSale(null);
            return;
        }

        const delayDebounceFn = setTimeout(async () => {
            setSearchingRef(true);
            try {
                const res = await callAction("lookupSalesReference", formData.referenceNumber);
                if (res && res.success) {
                    setDetectedSale({
                        salesPerson: res.salesPerson || "",
                        invoiceNumber: res.invoiceNumber || "",
                        buyerName: res.buyerName || ""
                    });
                    setContextType("SALES");
                    setFormData(prev => ({
                        ...prev,
                        salesPerson: res.salesPerson || "",
                        invoiceNumber: res.invoiceNumber || ""
                    }));
                } else {
                    setDetectedSale(null);
                }
            } catch (err) {
                console.error("Error looking up reference:", err);
                setDetectedSale(null);
            } finally {
                setSearchingRef(false);
            }
        }, 500);

        return () => clearTimeout(delayDebounceFn);
    }, [formData.referenceNumber]);

    if (!isOpen) return null;

    // Filter COA for Expense/Income and Bank accounts
    const expenseAccounts = Array.isArray(coa)
        ? coa.filter(a =>
            formData.transactionType === "RECEIPT"
                ? (a.type === "INCOME" || a.type === "REVENUE")
                : (a.type === "EXPENSE" || a.type === "INCOME" || a.type === "REVENUE" || a.code === "201" || a.code === "104")
        )
        : [];
    const bankAccounts = Array.isArray(coa) ? coa.filter(a => 
        a.type === "ASSET" && 
        ["101", "102", "103", "106", "107", "108", "109", "110"].some(prefix => a.code.startsWith(prefix))
    ).sort((a, b) => a.code.localeCompare(b.code)) : [];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.accountId || !formData.bankAccountId || !formData.amount || !formData.description) {
            toast.error("Mohon lengkapi semua kolom wajib");
            return;
        }
        if (formData.transactionType === "TRANSFER" && formData.bankAccountId === formData.accountId) {
            toast.error("Rekening asal dan tujuan tidak boleh sama");
            return;
        }

        setLoading(true);
        try {
            let res;
            if (formData.transactionType === "TRANSFER" && !transaction?.id) {
                res = await callAction(
                    "transferFund",
                    formData.bankAccountId,
                    formData.accountId,
                    parseFloat(formData.amount),
                    formData.description,
                    new Date(formData.date + 'T12:00:00Z')
                );
            } else if (transaction?.id) {
                res = await callAction("updateFinanceTransaction", transaction.id, {
                    ...formData,
                    amount: parseFloat(formData.amount),
                    date: new Date(formData.date + 'T12:00:00Z'),
                });
            } else {
                res = await callAction("createFinanceTransaction", {
                    ...formData,
                    amount: parseFloat(formData.amount),
                    date: new Date(formData.date + 'T12:00:00Z'),
                });
            }

            if (res?.success !== false) {
                toast.success(
                    formData.transactionType === "TRANSFER"
                        ? "Pemindahan dana berhasil dicatat"
                        : transaction?.id
                            ? "Transaksi berhasil diperbarui"
                            : "Transaksi berhasil dicatat"
                );
                onClose();
            }
        } catch (error: any) {
            toast.error(error.message);
        } finally {
            setLoading(false);
        }
    };

    const filteredRefs = salesRefs.filter(ref => {
        const term = refSearch.toLowerCase();
        const invUpper = (ref.invoiceNumber || "").toUpperCase();
        if (formData.salesPerson && (ref.salesPerson || "").toUpperCase() !== formData.salesPerson.toUpperCase()) {
            return false;
        }
        if (salesDocFilter === "KB-TRN" && !invUpper.startsWith("KB-TRN")) return false;
        if (salesDocFilter === "KB-TRD" && !invUpper.startsWith("KB-TRD")) return false;
        return (
            ref.invoiceNumber.toLowerCase().includes(term) ||
            (ref.buyerName || "").toLowerCase().includes(term) ||
            (ref.salesPerson || "").toLowerCase().includes(term)
        );
    });

    const filteredPurchaseRefs = purchaseRefs.filter(ref => {
        const term = purchaseSearch.toLowerCase();
        const recUpper = (ref.receiptNumber || "").toUpperCase();
        if (formData.salesPerson && (ref.salesPerson || "").toUpperCase() !== formData.salesPerson.toUpperCase()) {
            return false;
        }
        if (purchaseDocFilter === "KB-LPBD" && !recUpper.startsWith("KB-LPBD")) return false;
        if (purchaseDocFilter === "KB-LPB" && (!recUpper.startsWith("KB-LPB") || recUpper.startsWith("KB-LPBD"))) return false;
        return (
            ref.receiptNumber.toLowerCase().includes(term) ||
            (ref.supplierName || "").toLowerCase().includes(term) ||
            (ref.salesPerson || "").toLowerCase().includes(term)
        );
    });

    return (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
            <div className="bg-card w-full max-w-lg max-h-[90vh] flex flex-col rounded-3xl shadow-2xl overflow-hidden border animate-in fade-in zoom-in duration-200">
                <div className="px-6 py-4 border-b flex justify-between items-center shrink-0 bg-white">
                    <div>
                        <h2 className="text-lg font-black text-slate-900 tracking-tight uppercase">
                            {transaction?.id ? "Edit Transaksi Keuangan" : "Financial Record"}
                        </h2>
                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest leading-none mt-1">
                            {formData.transactionType === "TRANSFER"
                                ? "Pemindahan Dana Antar Rekening / Kas"
                                : transaction?.id
                                    ? "Ubah Data Transaksi Operasional"
                                    : "Catat Pengeluaran, Pemasukan, atau Mutasi Bank"}
                        </p>
                    </div>
                    <button type="button" onClick={onClose} className="p-2 hover:bg-red-50 hover:text-red-500 rounded-full transition-all text-slate-400 group">
                        <X className="w-5 h-5 text-slate-400" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
                    <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 custom-scrollbar">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-8 space-y-1.5">
                            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Tipe Transaksi</label>
                            <div className={`grid ${transaction?.id ? "grid-cols-2" : "grid-cols-3"} gap-1.5`}>
                                <button
                                    type="button"
                                    onClick={() => setFormData({ ...formData, transactionType: 'PAYMENT', accountId: '' })}
                                    className={`py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${formData.transactionType === 'PAYMENT' ? 'bg-red-500 text-white shadow-md shadow-red-500/20' : 'bg-accent text-slate-500'}`}
                                >
                                    Pengeluaran
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setFormData({ ...formData, transactionType: 'RECEIPT', accountId: '' })}
                                    className={`py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${formData.transactionType === 'RECEIPT' ? 'bg-emerald-500 text-white shadow-md shadow-emerald-500/20' : 'bg-accent text-slate-500'}`}
                                >
                                    Pemasukan
                                </button>
                                {!transaction?.id && (
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, transactionType: 'TRANSFER', accountId: '' })}
                                        className={`py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${formData.transactionType === 'TRANSFER' ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20' : 'bg-accent text-slate-500'}`}
                                    >
                                        ⇄ Mutasi
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="sm:col-span-4 space-y-1.5">
                            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Tanggal</label>
                            <input
                                type="date"
                                className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-xs font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                value={formData.date}
                                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                                required
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Deskripsi Transaksi</label>
                        <input
                            type="text"
                            placeholder="Contoh: Bayar Listrik, ATK, Kebersihan..."
                            className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                            value={formData.description}
                            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                            required
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Jumlah (Rp)</label>
                            <input
                                type="text"
                                placeholder="0"
                                className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                value={formData.amount ? Number(formData.amount).toLocaleString('id-ID') : ""}
                                onChange={(e) => {
                                    const raw = e.target.value.replace(/\D/g, "");
                                    setFormData({ ...formData, amount: raw ? parseInt(raw, 10).toString() : "" });
                                }}
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">No. Referensi (Opsional)</label>
                            <input
                                type="text"
                                placeholder="Ref/ID/Invoice"
                                className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                value={formData.referenceNumber}
                                onChange={(e) => setFormData({ ...formData, referenceNumber: e.target.value })}
                            />
                            {searchingRef && (
                                <p className="text-[10px] text-slate-400 italic animate-pulse ml-1">Mencari referensi penjualan...</p>
                            )}
                            {detectedSale && (
                                <div className="mt-1 p-2 bg-emerald-50 border border-emerald-100 rounded-xl flex flex-col gap-0.5 animate-in fade-in slide-in-from-top-1 duration-200">
                                    <p className="text-[10px] text-emerald-700 font-black uppercase tracking-wider">
                                        ✓ Referensi Penjualan Terdeteksi
                                    </p>
                                    <p className="text-[9px] text-emerald-600 font-bold leading-normal">
                                        Sales: {detectedSale.salesPerson} | Invoice: {detectedSale.invoiceNumber} <br />
                                        Buyer: {detectedSale.buyerName}
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>

                    {formData.transactionType === "TRANSFER" ? (
                        <>
                            <div className="space-y-2">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">1. Dari Rekening / Kas Asal</label>
                                <select
                                    className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                    value={formData.bankAccountId}
                                    onChange={(e) => {
                                        const acc = bankAccounts.find(a => a.id === e.target.value);
                                        setFormData({
                                            ...formData,
                                            bankAccountId: e.target.value,
                                            bank: acc ? acc.name : "",
                                            accountId: formData.accountId === e.target.value ? "" : formData.accountId
                                        });
                                    }}
                                    required
                                >
                                    <option value="">-- PILIH REKENING ASAL --</option>
                                    {Array.isArray(bankAccounts) && bankAccounts.map(acc => (
                                        <option key={acc.id} value={acc.id}>
                                            [{acc.code}] {acc.name.toUpperCase()}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">2. Ke Rekening / Kas Tujuan</label>
                                <select
                                    className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                    value={formData.accountId}
                                    onChange={(e) => setFormData({ ...formData, accountId: e.target.value })}
                                    required
                                >
                                    <option value="">-- PILIH REKENING TUJUAN --</option>
                                    {Array.isArray(bankAccounts) && bankAccounts
                                        .filter(acc => acc.id !== formData.bankAccountId)
                                        .map(acc => (
                                            <option key={acc.id} value={acc.id}>
                                                [{acc.code}] {acc.name.toUpperCase()}
                                            </option>
                                        ))}
                                </select>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="space-y-2">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Kategori (Chart of Account)</label>
                                <select
                                    className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                    value={formData.accountId}
                                    onChange={(e) => setFormData({ ...formData, accountId: e.target.value })}
                                    required
                                >
                                    <option value="">Pilih Kategori...</option>
                                    {Array.isArray(expenseAccounts) && expenseAccounts.map(acc => (
                                        <option key={acc.id} value={acc.id}>[{acc.code}] {acc.name}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Sumber/Tujuan Dana</label>
                                <select
                                    className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                    value={formData.bankAccountId}
                                    onChange={(e) => {
                                        const acc = bankAccounts.find(a => a.id === e.target.value);
                                        setFormData({ ...formData, bankAccountId: e.target.value, bank: acc ? acc.name : "" });
                                    }}
                                    required
                                >
                                    <option value="">-- PILIH REKENING / KAS --</option>
                                    {Array.isArray(bankAccounts) && bankAccounts.map(acc => (
                                        <option key={acc.id} value={acc.id}>
                                            {acc.name.toUpperCase()} ({acc.code})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </>
                    )}

                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">
                                {formData.transactionType === "RECEIPT" ? "Pemasukan Untuk Siapa" : "Pengeluaran Untuk Siapa"}
                            </label>
                            <select
                                className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                value={formData.salesPerson}
                                onChange={(e) => setFormData({ ...formData, salesPerson: e.target.value })}
                            >
                                <option value="">Kantor</option>
                                <option value="BC">Sales BC</option>
                                <option value="PF">Sales PF</option>
                                <option value="OWEN">Sales OWEN</option>
                            </select>
                        </div>

                        <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Konteks Transaksi</label>
                            <select
                                className="w-full bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all"
                                value={contextType}
                                onChange={(e) => {
                                    const type = e.target.value as "GENERAL" | "SALES" | "PURCHASE";
                                    setContextType(type);
                                    setFormData(prev => ({
                                        ...prev,
                                        invoiceNumber: type === "SALES" ? prev.invoiceNumber : "",
                                        receiptNumber: type === "PURCHASE" ? prev.receiptNumber : ""
                                    }));
                                }}
                            >
                                <option value="GENERAL">Kantor / Non-Transaksi</option>
                                <option value="SALES">Penjualan (Sales)</option>
                                <option value="PURCHASE">Pembelian (Purchase/Landed Cost)</option>
                            </select>
                        </div>
                    </div>

                    {contextType === "SALES" && (
                        <div className="space-y-2 relative animate-in fade-in slide-in-from-top-1 duration-200">
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">No. Invoice / SJ (Penjualan)</label>
                                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                                    {(["ALL", "KB-TRN", "KB-TRD"] as const).map((type) => (
                                        <button
                                            key={type}
                                            type="button"
                                            onClick={() => setSalesDocFilter(type)}
                                            className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase transition-all cursor-pointer ${
                                                salesDocFilter === type ? "bg-primary text-white shadow-2xs" : "text-slate-500 hover:text-slate-800"
                                            }`}
                                        >
                                            {type === "ALL" ? "Semua" : type}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setIsRefDropdownOpen(!isRefDropdownOpen)}
                                    className="w-full text-left bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all flex justify-between items-center cursor-pointer min-h-[38px]"
                                >
                                    <span className="truncate">
                                        {formData.invoiceNumber || "Pilih Invoice / SJ (Bisa >1)..."}
                                    </span>
                                    <span className="text-[8px] text-slate-400">▼</span>
                                </button>

                                {isRefDropdownOpen && (
                                    <>
                                        <div 
                                            className="fixed inset-0 z-40 cursor-default" 
                                            onClick={() => setIsRefDropdownOpen(false)}
                                        />
                                        <div className="absolute right-0 left-0 mt-1 bg-card border border-slate-200 shadow-2xl rounded-2xl p-2 z-50 max-h-60 overflow-y-auto space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
                                            <input
                                                type="text"
                                                placeholder="Cari Invoice/SJ..."
                                                className="w-full bg-slate-50 border border-slate-100 rounded-lg py-1.5 px-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20"
                                                value={refSearch}
                                                onChange={(e) => setRefSearch(e.target.value)}
                                                onClick={(e) => e.stopPropagation()}
                                            />
                                            <div className="space-y-1 max-h-48 overflow-y-auto">
                                                {filteredRefs.length === 0 ? (
                                                    <div className="p-3 text-[10px] font-bold text-slate-400 text-center uppercase tracking-wider">
                                                        Data tidak ditemukan
                                                    </div>
                                                ) : (
                                                    filteredRefs.map((ref) => {
                                                        const currentInvoices = formData.invoiceNumber ? formData.invoiceNumber.split(",").map(s => s.trim()).filter(Boolean) : [];
                                                        const isSelected = currentInvoices.includes(ref.invoiceNumber);

                                                        return (
                                                            <button
                                                                key={ref.invoiceNumber}
                                                                type="button"
                                                                onClick={() => {
                                                                    let newInvoices;
                                                                    if (isSelected) {
                                                                        newInvoices = currentInvoices.filter(inv => inv !== ref.invoiceNumber);
                                                                    } else {
                                                                        newInvoices = [...currentInvoices, ref.invoiceNumber];
                                                                    }
                                                                    
                                                                    const newInvoiceString = newInvoices.join(", ");

                                                                    setFormData(prev => ({
                                                                        ...prev,
                                                                        invoiceNumber: newInvoiceString,
                                                                        salesPerson: ref.salesPerson || prev.salesPerson,
                                                                        referenceNumber: newInvoiceString || prev.referenceNumber
                                                                    }));
                                                                }}
                                                                className={`w-full text-left p-2 rounded-lg transition-colors cursor-pointer flex items-center gap-3 ${isSelected ? "bg-primary/10 border-primary/20" : "hover:bg-slate-50 border-transparent"} border`}
                                                            >
                                                                <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${isSelected ? "bg-primary border-primary text-white" : "border-slate-300"}`}>
                                                                    {isSelected && <span className="text-[10px]">✓</span>}
                                                                </div>
                                                                <div className="flex flex-col gap-0.5">
                                                                    <span className="text-xs font-bold text-slate-800 tracking-tight">
                                                                        {ref.invoiceNumber}
                                                                    </span>
                                                                    <span className="text-[10px] font-medium text-slate-500 leading-none">
                                                                        {ref.buyerName || "No Customer"} • Sales: {ref.salesPerson || "No Sales"} • Rp {ref.grandTotal.toLocaleString("id-ID")}
                                                                    </span>
                                                                </div>
                                                            </button>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                    )}

                    {contextType === "PURCHASE" && (
                        <div className="space-y-2 relative animate-in fade-in slide-in-from-top-1 duration-200">
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">No. LPB / Penerimaan (Pembelian)</label>
                                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                                    {(["ALL", "KB-LPB", "KB-LPBD"] as const).map((type) => (
                                        <button
                                            key={type}
                                            type="button"
                                            onClick={() => setPurchaseDocFilter(type)}
                                            className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase transition-all cursor-pointer ${
                                                purchaseDocFilter === type ? "bg-primary text-white shadow-2xs" : "text-slate-500 hover:text-slate-800"
                                            }`}
                                        >
                                            {type === "ALL" ? "Semua" : type}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setIsPurchaseDropdownOpen(!isPurchaseDropdownOpen)}
                                    className="w-full text-left bg-accent/50 border-none rounded-xl py-2 px-3 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all flex justify-between items-center cursor-pointer min-h-[38px]"
                                >
                                    <span className="truncate">
                                        {formData.receiptNumber || "Pilih LPB (Bisa >1)..."}
                                    </span>
                                    <span className="text-[8px] text-slate-400">▼</span>
                                </button>

                                {isPurchaseDropdownOpen && (
                                    <>
                                        <div 
                                            className="fixed inset-0 z-40 cursor-default" 
                                            onClick={() => setIsPurchaseDropdownOpen(false)}
                                        />
                                        <div className="absolute right-0 left-0 mt-1 bg-card border border-slate-200 shadow-2xl rounded-2xl p-2 z-50 max-h-60 overflow-y-auto space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
                                            <input
                                                type="text"
                                                placeholder="Cari LPB / Supplier..."
                                                className="w-full bg-slate-50 border border-slate-100 rounded-lg py-1.5 px-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20"
                                                value={purchaseSearch}
                                                onChange={(e) => setPurchaseSearch(e.target.value)}
                                                onClick={(e) => e.stopPropagation()}
                                            />
                                            <div className="space-y-1 max-h-48 overflow-y-auto">
                                                {filteredPurchaseRefs.length === 0 ? (
                                                    <div className="p-3 text-[10px] font-bold text-slate-400 text-center uppercase tracking-wider">
                                                        Data tidak ditemukan
                                                    </div>
                                                ) : (
                                                    filteredPurchaseRefs.map((ref) => {
                                                        const currentReceipts = formData.receiptNumber ? formData.receiptNumber.split(",").map(s => s.trim()).filter(Boolean) : [];
                                                        const isSelected = currentReceipts.includes(ref.receiptNumber);

                                                        return (
                                                            <button
                                                                key={ref.receiptNumber}
                                                                type="button"
                                                                onClick={() => {
                                                                    let newReceipts;
                                                                    if (isSelected) {
                                                                        newReceipts = currentReceipts.filter(r => r !== ref.receiptNumber);
                                                                    } else {
                                                                        newReceipts = [...currentReceipts, ref.receiptNumber];
                                                                    }
                                                                    
                                                                    const newReceiptString = newReceipts.join(", ");

                                                                    setFormData(prev => ({
                                                                        ...prev,
                                                                        receiptNumber: newReceiptString,
                                                                        salesPerson: ref.salesPerson || prev.salesPerson,
                                                                        referenceNumber: newReceiptString || prev.referenceNumber
                                                                    }));
                                                                }}
                                                                className={`w-full text-left p-2 rounded-lg transition-colors cursor-pointer flex items-center gap-3 ${isSelected ? "bg-primary/10 border-primary/20" : "hover:bg-slate-50 border-transparent"} border`}
                                                            >
                                                                <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${isSelected ? "bg-primary border-primary text-white" : "border-slate-300"}`}>
                                                                    {isSelected && <span className="text-[10px]">✓</span>}
                                                                </div>
                                                                <div className="flex flex-col gap-0.5">
                                                                    <span className="text-xs font-bold text-slate-800 tracking-tight">
                                                                        {ref.receiptNumber}
                                                                    </span>
                                                                    <span className="text-[10px] font-medium text-slate-500 leading-none">
                                                                        {ref.supplierName || "No Supplier"} • Sales: {ref.salesPerson || "-"} • Rp {(ref.grandTotal || 0).toLocaleString("id-ID")}
                                                                    </span>
                                                                </div>
                                                            </button>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                    )}
                    
                    <div className="px-2">
                        <p className="text-[9px] text-slate-400 ml-1 font-medium mt-1 uppercase italic">
                            {formData.salesPerson ? `*Transaksi ini ditujukan untuk Sales ${formData.salesPerson} dan otomatis memotong Laba Bersih Sales ${formData.salesPerson}.` : "*Transaksi ini ditujukan untuk pengeluaran Kantor."}
                        </p>
                    </div>

                    <div className="p-3 bg-primary/5 rounded-2xl border border-primary/10">
                        <p className="text-[10px] font-bold text-slate-600 leading-relaxed uppercase">
                            {formData.transactionType === "TRANSFER"
                                ? "Pemindahan dana ini akan otomatis mengurangi saldo rekening asal dan menambah saldo rekening tujuan secara seimbang."
                                : "Transaksi ini akan otomatis memotong/menambah saldo rekening yang dipilih dan mencatat jurnal akuntansi yang sesuai."}
                        </p>
                    </div>
                    </div>

                    <div className="px-6 py-4 border-t bg-white shrink-0 flex items-center gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-5 py-3 rounded-2xl border border-slate-200 text-slate-600 font-black text-xs uppercase tracking-widest hover:bg-slate-50 transition-all"
                        >
                            Batal
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="flex-1 bg-primary text-primary-foreground py-3 rounded-2xl font-black text-xs uppercase tracking-widest hover:scale-[1.01] active:scale-95 transition-all shadow-xl shadow-primary/20 flex items-center justify-center gap-2"
                        >
                            {loading ? (
                                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            ) : (
                                <>
                                    <Save className="w-4 h-4" />
                                    {formData.transactionType === "TRANSFER"
                                        ? "Proses Mutasi Dana"
                                        : transaction?.id
                                            ? "Simpan Perubahan"
                                            : "Simpan Transaksi"}
                                </>
                            )}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
