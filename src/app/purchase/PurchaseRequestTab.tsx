"use client";

import React, { useState } from "react";
import { format } from "date-fns";
import { Clock, CheckCircle2, XCircle, ShieldCheck, Trash2, Eye, ChevronDown, ChevronUp, Printer, Pencil } from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";
import { callAction } from "@/proxy";


export function PurchaseRequestTab({ requests, userRole, userId, coa = [], onEdit }: { requests: any[], userRole: string, userId: string, coa?: any[], onEdit?: (pr: any) => void }) {
    const [loading, setLoading] = useState<string | null>(null);
    const [executingPr, setExecutingPr] = useState<string | null>(null);
    const [expandedPr, setExpandedPr] = useState<string | null>(null);

    const [paymentData, setPaymentData] = useState({
        bank: "BANK",
        accountId: "",
        bankAccountId: ""
    });

    const handleExecute = async (id: string) => {
        if (!paymentData.accountId || !paymentData.bankAccountId) {
            alert("Mohon pilih akun pengeluaran dan akun bank.");
            return;
        }

        setLoading(id);
        try {
            const res = await callAction("executePurchaseRequest", id, paymentData);
            if (res.success) {
                alert("Pengajuan berhasil dieksekusi dan dicatat di keuangan.");
                setExecutingPr(null);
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

    return (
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
                    {Array.isArray(requests) && requests.filter((r: any) => r.category === "PEMBELIAN" && (r.vendorName || r.number?.includes("KB-PR-LPB"))).map((pr: any) => {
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
                                <tr className={cn("hover:bg-muted/10 transition-colors", isExpanded && "bg-muted/5")}>
                                    <td className="px-6 py-4">
                                        <button onClick={() => setExpandedPr(isExpanded ? null : pr.id)} className="p-1 hover:bg-slate-100 rounded">
                                            {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                        </button>
                                    </td>
                                    <td className="px-6 py-4">
                                        <div className="font-mono text-primary font-bold">
                                            {pr.number && (pr.number.startsWith('PR-') || pr.number.startsWith('KB-PR')) ? pr.number : (
                                                <span className="text-red-500 text-[10px] italic">Nomor Tidak Valid</span>
                                            )}
                                        </div>
                                        <div className="text-[10px] text-slate-500 font-bold">{format(new Date(pr.date), "dd/MM/yyyy HH:mm")}</div>
                                    </td>
                                    <td className="px-6 py-4 font-medium">
                                        <div className="font-black text-slate-900">{pr.vendorName || "-"}</div>
                                        <div className="text-[10px] text-slate-400 font-bold uppercase">Pemohon: {pr.requestedBy?.name || "Unknown"}</div>
                                    </td>
                                    <td className="px-6 py-4">
                                        <div className="flex flex-wrap gap-1 max-w-[200px]">
                                            {pr.items.slice(0, 2).map((item: any) => (
                                                <span key={item.id} className="bg-slate-100 text-[10px] px-1.5 py-0.5 rounded border border-slate-200 text-slate-600 truncate max-w-full">
                                                    {item.itemName} ({item.quantity})
                                                </span>
                                            ))}
                                            {pr.items.length > 2 && <span className="text-[10px] text-slate-500 font-black">+{pr.items.length - 2} lagi</span>}
                                        </div>
                                    </td>

                                    <td className="px-6 py-4">
                                        {getStatusBadge(pr.status)}
                                        {pr.receiptNumber && (
                                            <span className="bg-emerald-50 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded text-[9px] font-mono font-bold block w-fit mt-1">
                                                PO/LPB: {pr.receiptNumber}
                                            </span>
                                        )}
                                        {pr.status === "EXECUTED" && (
                                            <span className="bg-slate-100 text-slate-500 px-2 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1 w-fit mt-1">
                                                <CheckCircle2 className="h-3 w-3" /> Terbayar
                                            </span>
                                        )}
                                    </td>
                                    <td className="px-6 py-4 text-right">
                                        <div className="font-black text-slate-800">{formatCurrency(totalEst)}</div>
                                        <div className="text-[10px] font-bold text-slate-400">
                                            {totalItemQty.toLocaleString('id-ID')} Item {taxRate > 0 ? `(Inc. PPN ${taxRate}%)` : "(Non-PKP)"}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4">
                                        <div className="flex items-center justify-center gap-2">
                                            {/* Admin Approval: PENDING -> APPROVED_BY_ADMIN */}
                                            {userRole === "ADMIN" && pr.status === "PENDING" && (
                                                <button
                                                    disabled={loading === pr.id}
                                                    onClick={() => handleStatusUpdate(pr.id, "APPROVED_BY_ADMIN")}
                                                    className="bg-primary text-white px-3 py-1.5 rounded text-[10px] font-bold hover:bg-primary/90 transition-all shrink-0 shadow-sm"
                                                >
                                                    {loading === pr.id ? "..." : "ACC Admin"}
                                                </button>
                                            )}

                                            {/* Finance / Admin Approval: APPROVED_BY_ADMIN -> VERIFIED_BY_FINANCE (generates PO/LPB) */}
                                            {(userRole === "FINANCE" || userRole === "ADMIN") && pr.status === "APPROVED_BY_ADMIN" && (
                                                <button
                                                    disabled={loading === pr.id}
                                                    onClick={() => handleStatusUpdate(pr.id, "VERIFIED_BY_FINANCE")}
                                                    className="bg-emerald-600 text-white px-3 py-1.5 rounded text-[10px] font-bold hover:bg-emerald-700 transition-all shrink-0 shadow-md shadow-emerald-200"
                                                >
                                                    {loading === pr.id ? "..." : "ACC Jadi PO"}
                                                </button>
                                            )}

                                            {/* Finance Execution Button for non-PEMBELIAN */}
                                            {(userRole === "FINANCE" || userRole === "ADMIN") && pr.status === "VERIFIED_BY_FINANCE" && pr.category !== "PEMBELIAN" && (
                                                <button
                                                    disabled={loading === pr.id}
                                                    onClick={() => setExecutingPr(pr.id)}
                                                    className="bg-indigo-600 text-white px-3 py-1.5 rounded text-[10px] font-bold hover:bg-indigo-700 transition-all shrink-0 animate-pulse"
                                                >
                                                    {loading === pr.id ? "..." : "Eksekusi / Bayar"}
                                                </button>
                                            )}

                                            {/* Reject Button (for Admin & Finance) */}
                                            {((userRole === "ADMIN" && (pr.status === "PENDING" || pr.status === "APPROVED_BY_ADMIN")) || (userRole === "FINANCE" && pr.status === "APPROVED_BY_ADMIN")) && (
                                                <button
                                                    disabled={loading === pr.id}
                                                    onClick={() => handleStatusUpdate(pr.id, "REJECTED")}
                                                    className="border-2 border-red-200 text-red-600 p-1.5 rounded hover:bg-red-50 transition-all"
                                                    title="Tolak"
                                                >
                                                    <XCircle className="h-4 w-4" />
                                                </button>
                                            )}

                                            {/* Print Button */}
                                            <a
                                                href={`/purchase/request/print/${pr.id}`}
                                                target="_blank"
                                                className="p-1.5 text-slate-400 hover:text-slate-900 rounded transition-colors"
                                            >
                                                <Printer className="h-4 w-4" />
                                            </a>

                                            {/* Edit Button */}
                                            {(userRole === "ADMIN" || pr.requestedById === userId) && pr.status !== "EXECUTED" && (
                                                <button
                                                    onClick={() => onEdit?.(pr)}
                                                    className="p-1.5 text-slate-400 hover:text-indigo-600 rounded transition-colors"
                                                    title="Edit"
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </button>
                                            )}

                                            {/* Delete Button */}
                                            {(userRole === "ADMIN" || pr.requestedById === userId) && (
                                                <button
                                                    onClick={() => handleDelete(pr)}
                                                    className="p-1.5 text-slate-400 hover:text-red-500 rounded transition-colors"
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
                                                <div className="flex-1 space-y-2">
                                                    <label className="text-[10px] font-black uppercase text-indigo-400 tracking-widest">Detail Pembayaran</label>
                                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                                        <select 
                                                            className="w-full text-xs p-2 rounded-lg border border-indigo-200"
                                                            value={paymentData.bank}
                                                            onChange={e => setPaymentData({...paymentData, bank: e.target.value})}
                                                        >
                                                            <option value="BANK">Transfer Bank</option>
                                                            <option value="CASH">Tunai / Cash</option>
                                                            <option value="OVO">OVO</option>
                                                            <option value="GOPAY">GOPAY</option>
                                                        </select>
                                                        <select 
                                                            className="w-full text-xs p-2 rounded-lg border border-indigo-200"
                                                            value={paymentData.accountId}
                                                            onChange={e => setPaymentData({...paymentData, accountId: e.target.value})}
                                                        >
                                                            <option value="">Pilih Akun Biaya</option>
                                                            {coa.map((a: any) => (
                                                                <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                                                            ))}
                                                        </select>
                                                        <select 
                                                            className="w-full text-xs p-2 rounded-lg border border-indigo-200"
                                                            value={paymentData.bankAccountId}
                                                            onChange={e => setPaymentData({...paymentData, bankAccountId: e.target.value})}
                                                        >
                                                            <option value="">Pilih Sumber Dana (Kas/Bank)</option>
                                                            {coa.filter((a: any) => a.type === "ASSET").map((a: any) => (
                                                                <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                                                            ))}
                                                        </select>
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
                    })}
                    {requests.length === 0 && (
                        <tr>
                            <td colSpan={8} className="px-6 py-12 text-center text-slate-400 italic font-bold">
                                Tidak ada data pengajuan.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}
