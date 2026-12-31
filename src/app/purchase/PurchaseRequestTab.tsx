"use client";

import React, { useState } from "react";
import { format } from "date-fns";
import { Clock, CheckCircle2, XCircle, ShieldCheck, Trash2, Eye, ChevronDown, ChevronUp, Printer, Pencil } from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";
import { callAction } from "@/proxy";


export function PurchaseRequestTab({ 
    requests, 
    userRole, 
    userId, 
    coa = [], 
    onEdit,
    filterCategory = "ALL"
}: { 
    requests: any[], 
    userRole: string, 
    userId: string, 
    coa?: any[], 
    onEdit?: (pr: any) => void,
    filterCategory?: "ALL" | "OPERASIONAL" | "PEMBELIAN"
}) {
    const [loading, setLoading] = useState<string | null>(null);
    const [executingPr, setExecutingPr] = useState<string | null>(null);
    const [expandedPr, setExpandedPr] = useState<string | null>(null);

    const [paymentData, setPaymentData] = useState({
        bank: "",
        accountId: "",
        bankAccountId: "",
        skipBankDeduction: false,
        alreadyRecordedInRekon: false
    });

    const activeCashBankAccounts = coa.filter((a: any) =>
        a.type === "ASSET" && ["101", "106", "107", "108", "109"].includes(a.code)
    );

    const handleExecute = async (id: string) => {
        const needsExpenseAcc = !(paymentData.skipBankDeduction && paymentData.alreadyRecordedInRekon);
        if ((needsExpenseAcc && !paymentData.accountId) || (!paymentData.skipBankDeduction && !paymentData.bankAccountId)) {
            alert(
                paymentData.skipBankDeduction
                    ? "Mohon pilih akun biaya terlebih dahulu."
                    : "Mohon pilih akun pengeluaran dan akun bank."
            );
            return;
        }

        setLoading(id);
        try {
            const res = await callAction("executePurchaseRequest", id, paymentData);
            if (res.success) {
                alert(
                    paymentData.skipBankDeduction
                        ? "Pengajuan berhasil dilunaskan (EXECUTED) tanpa memotong saldo Kas/Bank utama."
                        : "Pengajuan berhasil dieksekusi dan dicatat di keuangan."
                );
                setExecutingPr(null);
                setPaymentData({ bank: "", accountId: "", bankAccountId: "", skipBankDeduction: false, alreadyRecordedInRekon: false });
            } else {
                alert(res.error || "Gagal mengeksekusi");
            }
        } catch (error: any) {
            alert(error.message || "Gagal mengeksekusi");
        } finally {
            setLoading(null);
        }
    };

    const handleStatusUpdate = async (id: string, status: any) => {
        const confirmMsg = status === "REJECTED" ? "Yakin ingin menolak pengajuan ini?" : "Konfirmasi persetujuan/verifikasi pengajuan ini?";
        if (!confirm(confirmMsg)) return;

        setLoading(id);
        try {
            const res = await callAction("updatePurchaseRequestStatus", id, status);

            if (res.success) {
                alert("Status pengajuan diperbarui.");
            } else {
                alert(res.error || "Gagal memperbarui status");
            }
        } catch (error: any) {
            alert(error.message || "Gagal memperbarui status");
        } finally {
            setLoading(null);
        }
    };

    const handleDelete = async (pr: any) => {
        const isExecuted = pr.status === "EXECUTED";
        const message = isExecuted 
            ? `Peringatan: Pengajuan ${pr.number} ini sudah TERBAYAR.\nMenghapusnya akan ikut menghapus catatan bukti kas/bank terkait.\n\nLanjutkan penghapusan permanen?`
            : `Hapus pengajuan ${pr.number} secara permanen?`;

        if (!confirm(message)) return;
        
        try {
            const res = await callAction("deletePurchaseRequest", pr.id);

            if (res.success) {
                alert("Pengajuan dihapus.");
            } else {
                alert(res.error || "Gagal menghapus");
            }
        } catch (error: any) {
            alert(error.message || "Gagal menghapus");
        }
    };

    const getStatusBadge = (status: string) => {
        switch (status) {
            case "PENDING":
                return <span className="bg-amber-100 text-amber-700 px-2.5 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1 w-fit"><Clock className="h-3 w-3" /> Menunggu Admin</span>;
            case "APPROVED_BY_ADMIN":
                return <span className="bg-blue-100 text-blue-700 px-2.5 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1 w-fit"><Clock className="h-3 w-3" /> Menunggu Finance</span>;
            case "VERIFIED_BY_FINANCE":
                return <span className="bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1 w-fit"><CheckCircle2 className="h-3 w-3" /> Disetujui (PO Aktif)</span>;
            case "REJECTED":
                return <span className="bg-red-100 text-red-700 px-2.5 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1 w-fit"><XCircle className="h-3 w-3" /> Ditolak</span>;
            case "EXECUTED":
                return <span className="bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1 w-fit"><CheckCircle2 className="h-3 w-3" /> Terbayar</span>;
            default:
                return status;
        }
    };

    const [subFilter, setSubFilter] = useState<"ACTIVE" | "CONVERTED" | "ALL">("ACTIVE");

    const baseRequests = Array.isArray(requests) ? requests.filter((r: any) => {
        if (filterCategory === "PEMBELIAN") {
            return r.category === "PEMBELIAN" || Boolean(r.vendorName) || String(r.number || "").includes("KB-PR-LPB");
        }
        if (filterCategory === "OPERASIONAL") {
            return r.category === "OPERASIONAL" || (!r.category && !String(r.number || "").includes("KB-PR-LPB"));
        }
        return true;
    }) : [];

    const isConverted = (r: any) => Boolean(r.goodsReceiptId || r.receiptNumber || r.status === "VERIFIED_BY_FINANCE" || r.status === "EXECUTED");

    const pendingRequests = baseRequests.filter((r: any) => !isConverted(r) && r.status !== "REJECTED");
    const convertedRequests = baseRequests.filter((r: any) => isConverted(r));
    const allRequests = baseRequests;

    const displayRequests = subFilter === "ACTIVE" ? pendingRequests : subFilter === "CONVERTED" ? convertedRequests : allRequests;

    return (
        <div className="w-full">
            {/* Sub-filter bar: Pemisahan Otomatis Pengajuan Aktif vs Sudah Jadi LPB */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 bg-slate-50/80 border-b border-slate-200/80">
                <div className="flex items-center gap-1.5 p-1 bg-white rounded-xl border border-slate-200 shadow-xs">
                    <button
                        type="button"
                        onClick={() => setSubFilter("ACTIVE")}
                        className={cn(
                            "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5",
                            subFilter === "ACTIVE" ? "bg-amber-500 text-white shadow-xs" : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                        )}
                    >
                        <Clock className="h-3.5 w-3.5" />
                        <span>Menunggu Proses</span>
                        <span className={cn("px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold", subFilter === "ACTIVE" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700")}>
                            {pendingRequests.length}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubFilter("CONVERTED")}
                        className={cn(
                            "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5",
                            subFilter === "CONVERTED" ? "bg-emerald-600 text-white shadow-xs" : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                        )}
                    >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Sudah Jadi PO / LPB</span>
                        <span className={cn("px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold", subFilter === "CONVERTED" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700")}>
                            {convertedRequests.length}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubFilter("ALL")}
                        className={cn(
                            "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5",
                            subFilter === "ALL" ? "bg-slate-900 text-white shadow-xs" : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                        )}
                    >
                        <span>Semua</span>
                        <span className={cn("px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold", subFilter === "ALL" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700")}>
                            {allRequests.length}
                        </span>
                    </button>
                </div>
                <div className="text-[11px] font-bold text-slate-400 hidden md:block">
                    {subFilter === "ACTIVE" && "Menampilkan pengajuan aktif yang menunggu persetujuan Admin/Finance."}
                    {subFilter === "CONVERTED" && "Pengajuan yang telah di-ACC & otomatis pindah menjadi Dokumen Penerimaan Barang (LPB)."}
                    {subFilter === "ALL" && "Menampilkan seluruh riwayat pengajuan dokumen."}
                </div>
            </div>

            <div className="table-responsive w-full overflow-x-auto">
                <table className="w-auto min-w-full mx-auto text-sm text-left">
                    <thead className="bg-slate-50 text-slate-500 border-b-2 border-slate-50 text-[10px] uppercase font-black tracking-widest sticky top-0 z-10">
                        <tr>
                            <th className="px-6 py-4 w-10"></th>
                            <th className="px-6 py-4">No. Pengajuan / Tgl</th>
                            <th className="px-6 py-4">Supplier & Pemohon</th>
                            <th className="px-6 py-4">Ringkasan Barang</th>
                            <th className="px-6 py-4">Status & No. PO/LPB</th>
                            <th className="px-6 py-4 text-right">Est. Total</th>
                            <th className="px-6 py-4 text-center">Aksi</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                    {displayRequests.length === 0 ? (
                        <tr>
                            <td colSpan={7} className="px-6 py-12 text-center text-slate-400 font-bold text-xs italic">
                                Belum ada data pengajuan yang sesuai.
                            </td>
                        </tr>
                    ) : (
                        displayRequests.map((pr: any) => {
                            const isExpanded = expandedPr === pr.id;
                            const taxRate = Number(pr.taxRate || 0);
                            const totalDpp = pr.items.reduce((acc: number, item: any) => acc + ((Number(item.quantity) * Math.round(Number(item.estimatedPrice))) - Number(item.discount || 0)), 0) - Number(pr.totalDiscount || 0);
                            const totalEst = pr.items.reduce((acc: number, item: any) => {
                                const lineDpp = (Number(item.quantity) * Math.round(Number(item.estimatedPrice))) - Number(item.discount || 0);
                                return acc + Math.round(lineDpp * (1 + (taxRate / 100)));
                            }, 0) - Math.round(Number(pr.totalDiscount || 0) * (1 + (taxRate / 100)));
                            const totalItemQty = pr.items.reduce((acc: number, item: any) => acc + Number(item.quantity || 0), 0);

                            return (
                                <React.Fragment key={pr.id}>
                                    <tr className={cn("hover:bg-slate-50/80 transition-colors", isExpanded && "bg-slate-50/50")}>
                                        <td className="px-4 py-4">
                                            <button onClick={() => setExpandedPr(isExpanded ? null : pr.id)} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
                                                {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                            </button>
                                        </td>
                                        <td className="px-4 py-4 whitespace-nowrap">
                                            <div className="font-mono text-primary font-black text-xs">
                                                {pr.number && (pr.number.startsWith('PR-') || pr.number.startsWith('KB-PR')) ? pr.number : (
                                                    <span className="text-red-500 text-[10px] italic">Nomor Tidak Valid</span>
                                                )}
                                            </div>
                                            <div className="text-[10px] text-slate-400 font-bold mt-0.5">{format(new Date(pr.date), "dd/MM/yyyy HH:mm")}</div>
                                        </td>
                                        <td className="px-4 py-4 whitespace-nowrap">
                                            <div className="font-black text-slate-900 text-xs uppercase">
                                                {pr.vendorName ? pr.vendorName : (pr.requestedBy?.name || "Operasional")}
                                            </div>
                                            <div className="text-[10px] text-slate-400 font-bold uppercase mt-0.5">
                                                {pr.category === "PEMBELIAN"
                                                    ? `PIC: ${pr.salesPerson || "PF"} • ${pr.requestedBy?.name || "Admin"}`
                                                    : `Klasifikasi: ${pr.salesPerson || "UMUM"} • ${pr.notes ? pr.notes.slice(0, 30) : "Operasional"}`}
                                            </div>
                                        </td>
                                        <td className="px-4 py-4">
                                            <div className="flex flex-wrap items-center gap-1.5 max-w-[260px]">
                                                {pr.items.slice(0, 2).map((item: any) => (
                                                    <span key={item.id} className="bg-slate-100 text-[10px] font-bold px-2 py-0.5 rounded-md border border-slate-200 text-slate-700 truncate max-w-full">
                                                        {item.itemName} ({item.quantity.toLocaleString('id-ID')})
                                                    </span>
                                                ))}
                                                {pr.items.length > 2 && (
                                                    <span className="text-[10px] bg-indigo-50 text-indigo-600 border border-indigo-100 px-2 py-0.5 rounded-md font-black">
                                                        +{pr.items.length - 2} Item
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        <td className="px-4 py-4 whitespace-nowrap">
                                            <div className="flex flex-col gap-1">
                                                {pr.goodsReceiptId || pr.receiptNumber ? (
                                                    <div className="flex flex-col gap-0.5">
                                                        <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded text-[10px] font-mono font-black flex items-center gap-1 w-fit">
                                                            <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Sudah Jadi LPB
                                                        </span>
                                                        <span className="text-[9px] font-mono text-slate-500 font-bold">
                                                            No: {pr.receiptNumber}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    getStatusBadge(pr.status)
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-4 py-4 text-right whitespace-nowrap">
                                            <div className="font-black text-slate-900 font-mono text-sm">{formatCurrency(totalEst)}</div>
                                            <div className="text-[10px] font-bold text-slate-400 mt-0.5">
                                                {totalItemQty.toLocaleString('id-ID')} Item {taxRate > 0 ? `• Inc. PPN ${taxRate}%` : "• Non-PKP"}
                                            </div>
                                        </td>
                                        <td className="px-4 py-4 whitespace-nowrap">
                                            <div className="flex items-center justify-end gap-1.5">
                                                {/* Admin Approval: PENDING -> APPROVED_BY_ADMIN */}
                                                {userRole === "ADMIN" && pr.status === "PENDING" && (
                                                    <button
                                                        disabled={loading === pr.id}
                                                        onClick={() => handleStatusUpdate(pr.id, "APPROVED_BY_ADMIN")}
                                                        className="bg-slate-900 text-white px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider hover:bg-indigo-600 transition-all shrink-0 shadow-xs"
                                                    >
                                                        {loading === pr.id ? "..." : "ACC Admin"}
                                                    </button>
                                                )}

                                                {/* Finance / Admin Approval: APPROVED_BY_ADMIN -> VERIFIED_BY_FINANCE (generates PO/LPB for Pembelian, or approves operational) */}
                                                {(userRole === "FINANCE" || userRole === "ADMIN") && pr.status === "APPROVED_BY_ADMIN" && (
                                                    <button
                                                        disabled={loading === pr.id}
                                                        onClick={() => handleStatusUpdate(pr.id, "VERIFIED_BY_FINANCE")}
                                                        className="bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider hover:bg-emerald-700 transition-all shrink-0 shadow-sm shadow-emerald-200"
                                                    >
                                                        {loading === pr.id ? "..." : (pr.category === "PEMBELIAN" ? "ACC Jadi PO" : "Verifikasi Finance")}
                                                    </button>
                                                )}

                                            {/* Finance Execution Button for non-PEMBELIAN */}
                                            {(userRole === "FINANCE" || userRole === "ADMIN") && pr.status === "VERIFIED_BY_FINANCE" && pr.category !== "PEMBELIAN" && (
                                                <button
                                                    disabled={loading === pr.id}
                                                    onClick={() => setExecutingPr(pr.id)}
                                                    className="bg-indigo-600 text-white px-3 py-1.5 rounded-lg text-[10px] font-bold hover:bg-indigo-700 transition-all shrink-0 animate-pulse"
                                                >
                                                    {loading === pr.id ? "..." : "Eksekusi / Bayar"}
                                                </button>
                                            )}

                                            {/* Reject Button (for Admin & Finance) */}
                                            {((userRole === "ADMIN" && (pr.status === "PENDING" || pr.status === "APPROVED_BY_ADMIN")) || (userRole === "FINANCE" && pr.status === "APPROVED_BY_ADMIN")) && (
                                                <button
                                                    disabled={loading === pr.id}
                                                    onClick={() => handleStatusUpdate(pr.id, "REJECTED")}
                                                    className="border border-rose-200 bg-rose-50/50 text-rose-600 p-1.5 rounded-lg hover:bg-rose-100 transition-all"
                                                    title="Tolak"
                                                >
                                                    <XCircle className="h-4 w-4" />
                                                </button>
                                            )}

                                            {/* Print Button */}
                                            <a
                                                href={`/purchase/request/print/${pr.id}`}
                                                target="_blank"
                                                className="p-1.5 border border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-lg transition-colors"
                                                title="Cetak PR"
                                            >
                                                <Printer className="h-4 w-4" />
                                            </a>

                                            {/* Link to LPB if converted */}
                                            {(pr.goodsReceiptId || pr.receiptNumber) && (
                                                <a
                                                    href={pr.goodsReceiptId ? `/purchase/print/${pr.goodsReceiptId}` : `/purchase`}
                                                    target="_blank"
                                                    className="px-2.5 py-1.5 border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors flex items-center gap-1 shadow-xs"
                                                    title="Buka Dokumen Penerimaan Barang (LPB)"
                                                >
                                                    <Eye className="h-3.5 w-3.5" />
                                                    <span>Buka LPB</span>
                                                </a>
                                            )}

                                            {/* Edit Button */}
                                            {(["ADMIN", "PURCHASE", "FINANCE", "WAREHOUSE"].includes(userRole.toUpperCase()) || pr.requestedById === userId) && pr.status !== "EXECUTED" && (
                                                <button
                                                    onClick={() => onEdit?.(pr)}
                                                    className="p-1.5 border border-slate-200 bg-white text-slate-500 hover:text-indigo-600 hover:border-indigo-200 hover:bg-indigo-50/50 rounded-lg transition-colors"
                                                    title="Edit Pengajuan"
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </button>
                                            )}

                                            {/* Delete Button */}
                                            {(["ADMIN", "PURCHASE", "FINANCE", "WAREHOUSE"].includes(userRole.toUpperCase()) || pr.requestedById === userId) && (
                                                <button
                                                    onClick={() => handleDelete(pr)}
                                                    className="p-1.5 border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50/50 rounded-lg transition-colors"
                                                    title="Hapus"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                                {executingPr === pr.id && (
                                    <tr className="bg-indigo-50/50">
                                        <td colSpan={8} className="px-6 py-6 border-b text-slate-900">
                                            <div className="flex flex-col md:flex-row items-end gap-4 max-w-4xl mx-auto">
                                                <div className="flex-1 space-y-2.5">
                                                    <label className="text-[10px] font-black uppercase text-indigo-400 tracking-widest">Detail Pembayaran</label>
                                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                                        <select 
                                                            disabled={paymentData.skipBankDeduction}
                                                            className="w-full text-xs p-2 rounded-lg border border-indigo-200 disabled:bg-slate-100 disabled:text-slate-400"
                                                            value={paymentData.bank}
                                                            onChange={e => setPaymentData({...paymentData, bank: e.target.value})}
                                                        >
                                                            <option value="">Otomatis Sesuai Rekening</option>
                                                            <option value="CASH">Tunai / Cash</option>
                                                            <option value="Bank BCA PKP (6825671718)">BCA PKP (718)</option>
                                                            <option value="Bank BCA Non PKP (5475036678)">BCA 678</option>
                                                            <option value="Bank BCA Non PKP (5720867461)">BCA 461</option>
                                                            <option value="Maybank PKP - Sisa Plafon OD (2736001269)">Maybank OD (269)</option>
                                                        </select>
                                                        <select 
                                                            disabled={paymentData.skipBankDeduction && paymentData.alreadyRecordedInRekon}
                                                            className="w-full text-xs p-2 rounded-lg border border-indigo-200 disabled:bg-slate-100 disabled:text-slate-400"
                                                            value={paymentData.accountId}
                                                            onChange={e => setPaymentData({...paymentData, accountId: e.target.value})}
                                                        >
                                                            <option value="">
                                                                {paymentData.skipBankDeduction && paymentData.alreadyRecordedInRekon
                                                                    ? "Kliring 113 (Non-Beban Ganda)"
                                                                    : "Pilih Akun Biaya"}
                                                            </option>
                                                            {coa.map((a: any) => (
                                                                <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                                                            ))}
                                                        </select>
                                                        <select 
                                                            disabled={paymentData.skipBankDeduction}
                                                            className="w-full text-xs p-2 rounded-lg border border-indigo-200 disabled:bg-slate-100 disabled:text-slate-400"
                                                            value={paymentData.bankAccountId}
                                                            onChange={e => {
                                                                const selectedId = e.target.value;
                                                                const acc = activeCashBankAccounts.find((a: any) => a.id === selectedId);
                                                                setPaymentData({
                                                                    ...paymentData,
                                                                    bankAccountId: selectedId,
                                                                    bank: acc ? acc.name : paymentData.bank
                                                                });
                                                            }}
                                                        >
                                                            <option value="">{paymentData.skipBankDeduction ? "Non-Kas (Kliring 113)" : "Pilih Sumber Dana (Kas/Bank)"}</option>
                                                            {activeCashBankAccounts.map((a: any) => (
                                                                <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                    <div className="space-y-1.5 pt-1">
                                                        <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
                                                            <input
                                                                type="checkbox"
                                                                checked={paymentData.skipBankDeduction}
                                                                onChange={e => setPaymentData({
                                                                    ...paymentData,
                                                                    skipBankDeduction: e.target.checked,
                                                                    bankAccountId: e.target.checked ? "" : paymentData.bankAccountId,
                                                                    bank: e.target.checked ? "" : paymentData.bank,
                                                                    alreadyRecordedInRekon: e.target.checked ? paymentData.alreadyRecordedInRekon : false
                                                                })}
                                                                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                                            />
                                                            <span>Tandai lunas (EXECUTED) tanpa memotong saldo Kas/Bank utama (catat ke Kliring 113)</span>
                                                        </label>
                                                        {paymentData.skipBankDeduction && (
                                                            <label className="flex items-start gap-2 text-xs text-amber-800 font-medium cursor-pointer pl-6">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={paymentData.alreadyRecordedInRekon}
                                                                    onChange={e => setPaymentData({
                                                                        ...paymentData,
                                                                        alreadyRecordedInRekon: e.target.checked,
                                                                        accountId: e.target.checked ? "" : paymentData.accountId
                                                                    })}
                                                                    className="h-4 w-4 mt-0.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                                                                />
                                                                <span>Beban sudah tercatat di Rekon Bank / mutasi 6xx sebelumnya (cegah beban ganda di Laba Rugi Akuntansi)</span>
                                                            </label>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="flex gap-2">
                                                    <button 
                                                        onClick={() => setExecutingPr(null)}
                                                        className="px-4 py-2 text-xs font-bold text-slate-500 bg-white border border-slate-200 rounded-lg"
                                                    >
                                                        Batal
                                                    </button>
                                                    <button 
                                                        onClick={() => handleExecute(pr.id)}
                                                        disabled={loading === pr.id}
                                                        className="px-6 py-2 text-xs font-black uppercase tracking-widest bg-indigo-600 text-white rounded-lg shadow-lg shadow-indigo-200 flex items-center gap-2"
                                                    >
                                                        {loading === pr.id ? "Proses..." : "Konfirmasi Pembayaran"}
                                                        <CheckCircle2 className="h-4 w-4" />
                                                    </button>
                                                </div>
                                            </div>
                                        </td>
                                    </tr>
                                )}
                                {isExpanded && (
                                    <tr className="bg-slate-50/50">
                                        <td colSpan={8} className="px-4 md:px-12 py-6 border-b">
                                            <div className="space-y-6">
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                                    <div>
                                                        <h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-2">Item Detail</h4>
                                                        <div className="space-y-2">
                                                            {pr.items.map((item: any) => (
                                                                <div key={item.id} className="flex justify-between items-center text-xs p-2 bg-white rounded border border-slate-100">
                                                                    <span className="font-medium text-slate-600">
                                                                        {item.itemName}
                                                                    </span>
                                                                    <span className="font-bold">{item.quantity} x {formatCurrency(Number(item.estimatedPrice))}</span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                    <div className="space-y-4">
                                                        <div>
                                                            <h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-1">Catatan Pemohon</h4>
                                                            <p className="text-sm italic text-slate-600">{pr.notes || "Tidak ada catatan."}</p>
                                                        </div>
                                                        <div className="grid grid-cols-2 gap-4">
                                                            {pr.approvedBy && (
                                                                <div>
                                                                    <h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-1">Approve By (Admin)</h4>
                                                                    <p className="text-xs font-bold text-slate-800">{pr.approvedBy.name}</p>
                                                                    <p className="text-[10px] text-slate-500 font-bold">{format(new Date(pr.approvedAt), "dd/MM/yy HH:mm")}</p>
                                                                </div>
                                                            )}
                                                            {pr.verifiedBy && (
                                                                <div>
                                                                    <h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-1">Verify By (Finance)</h4>
                                                                    <p className="text-xs font-bold text-slate-800">{pr.verifiedBy.name}</p>
                                                                    <p className="text-[10px] text-slate-500 font-bold">{format(new Date(pr.verifiedAt), "dd/MM/yy HH:mm")}</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                    </tr>
                                )}
                            </React.Fragment>
                        );
                    }))}
                </tbody>
            </table>
        </div>
        </div>
    );
}
