"use client";

import { useState, useMemo } from "react";
import { Plus, Search, Eye, Download, FileText, Briefcase, Package } from "lucide-react";
import { ReportPreviewModal } from "@/components/ReportPreviewModal";
import { format } from "date-fns";
import { useSession } from "next-auth/react";
import { exportToExcel } from "@/lib/excel";
import { PurchaseRequestTab } from "../PurchaseRequestTab";
import { PurchaseRequestModal } from "../PurchaseRequestModal";
import { formatCurrency, cn } from "@/lib/utils";
import { PurchaseRequestStats } from "./PurchaseRequestStats";

export function PurchaseRequestDashboard({ purchaseRequests, coa = [] }: {
    purchaseRequests: any[],
    coa?: any[]
}) {
    const { data: session } = useSession() as any;
    const userRole = session?.user?.role || "";
    const userId = session?.user?.id || "";

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingPr, setEditingPr] = useState<any>(null);
    const [searchTerm, setSearchTerm] = useState("");
    const [categoryTab, setCategoryTab] = useState<"ALL" | "OPERASIONAL" | "PEMBELIAN">("OPERASIONAL");

    const [showPreview, setShowPreview] = useState(false);
    const [previewData, setPreviewData] = useState<any[]>([]);
    const [previewTitle, setPreviewTitle] = useState("");

    const opRequests = useMemo(() => {
        return (purchaseRequests || []).filter(r => r.category === "OPERASIONAL" || (!r.category && !String(r.number || "").includes("KB-PR-LPB")));
    }, [purchaseRequests]);

    const poRequests = useMemo(() => {
        return (purchaseRequests || []).filter(r => r.category === "PEMBELIAN" || Boolean(r.vendorName) || String(r.number || "").includes("KB-PR-LPB"));
    }, [purchaseRequests]);

    const categoryRequests = useMemo(() => {
        if (categoryTab === "OPERASIONAL") return opRequests;
        if (categoryTab === "PEMBELIAN") return poRequests;
        return purchaseRequests || [];
    }, [categoryTab, opRequests, poRequests, purchaseRequests]);

    const filteredRequests = useMemo(() => {
        if (!searchTerm.trim()) return categoryRequests;
        const term = searchTerm.toLowerCase();
        return categoryRequests.filter(r =>
            (r.number || "").toLowerCase().includes(term) ||
            (r.requestedBy?.name || "").toLowerCase().includes(term) ||
            (r.notes || "").toLowerCase().includes(term) ||
            (r.vendorName || "").toLowerCase().includes(term) ||
            (r.items || []).some((item: any) => (item.itemName || "").toLowerCase().includes(term))
        );
    }, [categoryRequests, searchTerm]);

    const handleEdit = (pr: any) => {
        setEditingPr(pr);
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setEditingPr(null);
    };

    const getStatusLabel = (status: string) => {
        switch (status) {
            case "PENDING": return "MENUNGGU ADMIN";
            case "APPROVED_BY_ADMIN": return "MENUNGGU FINANCE";
            case "VERIFIED_BY_FINANCE": return "TERVERIFIKASI";
            case "EXECUTED": return "TERBAYAR";
            case "REJECTED": return "DITOLAK";
            default: return status;
        }
    };

    const handleExport = () => {
        const data: any[] = [];
        let idx = 0;
        filteredRequests.forEach(r => {
            if (!r.items || r.items.length === 0) {
                idx++;
                data.push({
                    'NO': idx,
                    'No. Pengajuan': r.number,
                    'Tanggal': format(new Date(r.date || r.createdAt), "dd/MM/yyyy HH:mm"),
                    'Pemohon': r.requestedBy?.name || "-",
                    'Tipe': r.category || "PEMBELIAN",
                    'Status': getStatusLabel(r.status),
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
                        'Status': getStatusLabel(r.status),
                        'Catatan': r.notes || "-",
                        'Deskripsi Barang / Kebutuhan': i.itemName,
                        'Qty': i.quantity,
                        'Estimasi Harga': formatCurrency(i.estimatedPrice ? Number(i.estimatedPrice) : 0),
                        'Total Estimasi': formatCurrency(i.quantity * (i.estimatedPrice ? Number(i.estimatedPrice) : 0))
                    });
                });
            }
        });
        exportToExcel(data, 'Laporan_Pengajuan', 'Pengajuan');
    };

    const handlePreview = () => {
        const data = filteredRequests.map(r => {
            const taxRate = Number(r.taxRate || 0);
            const lineGross = (r.items || []).reduce((acc: number, i: any) => acc + (Number(i.quantity) * Number(i.estimatedPrice)), 0);
            const dpp = Math.max(0, lineGross - Number(r.totalDiscount || 0));
            const totalIncPpn = Math.round(dpp * (1 + (taxRate / 100)));

            return {
                'No. Pengajuan': r.number,
                'Tanggal': format(new Date(r.date || r.createdAt), "dd/MM/yyyy HH:mm"),
                'Supplier': r.vendorName || "-",
                'Pemohon': r.requestedBy?.name || "-",
                'Ringkasan Barang': r.items.map((i: any) => `${i.itemName} (${i.quantity})`).join(", "),
                'Tipe': r.category || "PEMBELIAN",
                'Status': getStatusLabel(r.status),
                'Total Estimasi (Inc. PPN)': formatCurrency(totalIncPpn)
            };
        });
        setPreviewData(data);
        setPreviewTitle("Riwayat Pengajuan (PR)");
        setShowPreview(true);
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hide-print px-1">
                <div>
                    <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight uppercase">Pengajuan</h1>
                    <p className="text-slate-500 text-[10px] md:text-sm font-bold uppercase tracking-widest opacity-70">
                        {categoryTab === "OPERASIONAL" ? "Pengajuan Biaya & Voucher Operasional" : categoryTab === "PEMBELIAN" ? "Pengajuan Pembelian Barang Dagangan (PO)" : "Draft Dokumen Pembelian & Operasional"}
                    </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                    <button
                        onClick={handlePreview}
                        className="w-full sm:w-auto bg-white border-2 border-slate-200 text-slate-600 px-6 py-2 rounded-full flex items-center justify-center gap-2 hover:bg-slate-50 transition-all font-black uppercase text-[10px] tracking-widest active:scale-95 shadow-sm"
                    >
                        <Eye className="h-4 w-4" />
                        <span>Preview</span>
                    </button>
                    <button
                        onClick={() => setIsModalOpen(true)}
                        className="w-full sm:w-auto bg-primary text-white px-6 py-2 rounded-full flex items-center justify-center gap-2 hover:bg-primary/90 shadow-lg shadow-primary/20 transition-all active:scale-95 font-black uppercase text-[10px] tracking-widest"
                    >
                        <Plus className="h-4 w-4 text-white" />
                        <span>Buat Pengajuan</span>
                    </button>
                    <button
                        onClick={handleExport}
                        className="w-full sm:w-auto bg-emerald-600 text-white px-6 py-2 rounded-full flex items-center justify-center gap-2 hover:bg-emerald-700 shadow-lg shadow-emerald-200 transition-all active:scale-95 font-black uppercase text-[10px] tracking-widest"
                    >
                        <Download className="h-4 w-4" />
                        <span>Excel</span>
                    </button>
                </div>
            </div>

            <div className="hide-print">
                <PurchaseRequestStats requests={categoryRequests} />
            </div>

            <div className="rounded-2xl border bg-white shadow-xs overflow-hidden">
                <div className="p-4 sm:p-5 border-b flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 bg-white">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full xl:w-auto">
                        <h3 className="text-base font-black text-slate-900 tracking-tight whitespace-nowrap">Data Pengajuan</h3>
                        
                        {/* Category Switcher Tabs */}
                        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 rounded-xl border border-slate-200/80">
                            <button
                                type="button"
                                onClick={() => setCategoryTab("OPERASIONAL")}
                                className={cn(
                                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap",
                                    categoryTab === "OPERASIONAL"
                                        ? "bg-slate-900 text-white shadow-xs font-black"
                                        : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                                )}
                            >
                                <Briefcase className="h-3.5 w-3.5" />
                                <span>Operasional</span>
                                <span className={cn(
                                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                    categoryTab === "OPERASIONAL" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
                                )}>
                                    {opRequests.length}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setCategoryTab("PEMBELIAN")}
                                className={cn(
                                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap",
                                    categoryTab === "PEMBELIAN"
                                        ? "bg-primary text-white shadow-xs font-black"
                                        : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                                )}
                            >
                                <Package className="h-3.5 w-3.5" />
                                <span>Pembelian Barang (PO)</span>
                                <span className={cn(
                                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                    categoryTab === "PEMBELIAN" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
                                )}>
                                    {poRequests.length}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setCategoryTab("ALL")}
                                className={cn(
                                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap",
                                    categoryTab === "ALL"
                                        ? "bg-white text-slate-900 shadow-xs font-black ring-1 ring-slate-200"
                                        : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                                )}
                            >
                                <span>Semua</span>
                                <span className={cn(
                                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                    categoryTab === "ALL" ? "bg-slate-100 text-slate-800" : "bg-slate-200 text-slate-700"
                                )}>
                                    {purchaseRequests.length}
                                </span>
                            </button>
                        </div>
                    </div>

                    <div className="relative w-full xl:max-w-md">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                        <input
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            placeholder="Cari PR, pemohon, keperluan, vendor..."
                            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary/20 focus:bg-white transition-all text-slate-800"
                        />
                    </div>
                </div>

                <PurchaseRequestTab
                    requests={filteredRequests}
                    userRole={userRole}
                    userId={userId}
                    coa={coa}
                    onEdit={handleEdit}
                    filterCategory="ALL"
                />
            </div>

            {isModalOpen && (
                <PurchaseRequestModal
                    onClose={handleCloseModal}
                    initialPr={editingPr}
                    defaultCategory={categoryTab === "PEMBELIAN" ? "PEMBELIAN" : "OPERASIONAL"}
                />
            )}

            {showPreview && (
                <ReportPreviewModal
                    title={previewTitle}
                    data={previewData}
                    onClose={() => setShowPreview(false)}
                    onExport={handleExport}
                />
            )}
        </div>
    );
}
