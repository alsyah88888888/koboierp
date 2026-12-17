"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Plus, Search, Trash2, Edit2, Eye, Download, FileText, ChevronRight, PackagePlus, History, ShoppingCart, ClipboardList, Box, CheckCircle2, Clock, RotateCcw } from "lucide-react";
import { ReportPreviewModal } from "@/components/ReportPreviewModal";
import { format } from "date-fns";
import { ReceiptModal } from "./ReceiptModal";
import { cn } from "@/lib/utils";
import { useSession } from "next-auth/react";
import { callAction } from "@/proxy";
import { useDialog } from "@/components/ui/DialogProvider";

import { DashboardStats } from "../components/DashboardStats";
import Link from "next/link";
import { XCircle } from "lucide-react";
import { VoidReasonModal } from "@/components/VoidReasonModal";
import { exportToExcel } from "@/lib/excel";
import { ReturnModal } from "./ReturnModal";
import { SupplierModal } from "@/components/modals/SupplierModal";
import { BuyerModal } from "@/components/modals/BuyerModal";
import { ProductModal } from "@/components/modals/ProductModal";

import { PurchaseRequestTab } from "./PurchaseRequestTab";
import PurchaseOrderModal from "./PurchaseOrderModal";
import { formatCurrency } from "@/lib/utils";

export function PurchaseDashboard({ initialReceipts, initialReturns, initialRequests, products, warehouses, vendors, coa }: {
    initialReceipts: any[],
    initialReturns: any[],
    initialRequests: any[],
    products: any[],
    warehouses: any[],
    vendors: any[],
    coa: any[]
}) {
    const { confirm, alert } = useDialog();
    const { data: session } = useSession() as any;
    const isAdmin = session?.user?.role === "ADMIN";
    const userRole = session?.user?.role || "";

    const [showReceiptModal, setShowReceiptModal] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const [editData, setEditData] = useState<any>(null);

    const [showPreview, setShowPreview] = useState(false);
    const [previewData, setPreviewData] = useState<any[]>([]);
    const [previewTitle, setPreviewTitle] = useState("");

    const [activeTab, setActiveTab] = useState<"LPB" | "RETUR" | "REQUEST">("LPB");
    const [showReturnModal, setShowReturnModal] = useState(false);
    const [showRequestModal, setShowRequestModal] = useState(false);
    const [isClient, setIsClient] = useState(false);
    const [showVoidModal, setShowVoidModal] = useState(false);
    const [voidId, setVoidId] = useState<string | null>(null);

    useEffect(() => {
        setIsClient(true);
    }, []);

    // Quick Add Modals States
    const [showSupplierModal, setShowSupplierModal] = useState(false);
    const [showBuyerModal, setShowBuyerModal] = useState(false);
    const [showProductModal, setShowProductModal] = useState(false);

    const handleVoid = async (id: string) => {
        setVoidId(id);
        setShowVoidModal(true);
    };

    const onVoidConfirm = async (reason: string) => {
        if (!voidId) return;
        try {
            await callAction("voidGoodsReceipt", voidId, reason);
            setShowVoidModal(false);
            setVoidId(null);
            await alert({
                title: "Berhasil Dibatalkan",
                message: "Penerimaan barang telah dibatalkan (VOID) dan stok telah disesuaikan.",
                type: "success"
            });
            window.location.reload();
        } catch (e: any) {
            await alert({
                title: "Gagal Membatalkan",
                message: e.message || "Gagal membatalkan penerimaan barang.",
                type: "danger"
            });
        }
    };

    const handleDeleteReturn = async (id: string) => {
        const ok = await confirm({
            title: "Hapus Retur?",
            message: "Hapus retur ini? Stok akan dikembalikan (revert) dan dampak finansial akan dibatalkan secara permanen.",
            confirmText: "Hapus Sekarang",
            type: "danger",
            hasCountdown: true
        });
        if (!ok) return;

        try {
            await callAction("deletePurchaseReturn", id);
            await alert({
                title: "Berhasil",
                message: "Data retur pembelian telah dihapus.",
                type: "success"
            });
        } catch (e: any) {
            await alert({
                title: "Gagal Menghapus",
                message: e.message || "Gagal menghapus retur. Silakan cek koneksi.",
                type: "danger"
            });
        }
    };

    const [selectedDate, setSelectedDate] = useState<string>("");
    const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
    const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
    const [receipts, setReceipts] = useState<any[]>(initialReceipts);
    const [isLoadingPeriod, setIsLoadingPeriod] = useState(false);
    const [searchAllPeriods, setSearchAllPeriods] = useState(false);
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const isInitialMount = useRef(true);

    useEffect(() => {
        setReceipts(initialReceipts);
    }, [initialReceipts]);

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 350);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    useEffect(() => {
        if (isInitialMount.current) {
            isInitialMount.current = false;
            return;
        }
        if (searchAllPeriods && debouncedSearch.length < 2) {
            return;
        }

        const controller = new AbortController();
        const params = new URLSearchParams();
        if (searchAllPeriods && debouncedSearch.length >= 2) {
            params.set("allPeriods", "1");
            params.set("search", debouncedSearch);
        } else {
            if (selectedDate) {
                params.set("date", selectedDate);
            } else {
                params.set("month", String(selectedMonth));
                params.set("year", String(selectedYear));
            }
        }

        setIsLoadingPeriod(true);
        fetch(`/api/purchase/list?${params.toString()}`, { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data) {
                    setReceipts(data.receipts || []);
                }
            })
            .catch((err) => {
                if (err?.name !== "AbortError") console.error("Failed to fetch purchase data:", err);
            })
            .finally(() => {
                if (!controller.signal.aborted) setIsLoadingPeriod(false);
            });

        return () => controller.abort();
    }, [selectedMonth, selectedYear, selectedDate, searchAllPeriods, debouncedSearch]);

    const filteredReceipts = receipts.filter(r => {
        const rDate = new Date(r.date || r.createdAt);
        const bypassDate = searchAllPeriods && debouncedSearch.length >= 2;
        const matchesMonth = bypassDate || selectedDate ? true : (rDate.getMonth() + 1) === selectedMonth;
        const matchesYear = bypassDate || selectedDate ? true : rDate.getFullYear() === selectedYear;
        const matchesDate = bypassDate ? true : (selectedDate ? format(rDate, 'yyyy-MM-dd') === selectedDate : true);
        const matchesSearch = r.receiptNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             r.receivedFrom?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             r.formNumber?.toLowerCase().includes(searchTerm.toLowerCase());
        return matchesMonth && matchesYear && matchesDate && matchesSearch;
    });

    const MONTH_NAMES = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const periodLabel = selectedDate
        ? format(new Date(selectedDate), "dd MMM yyyy")
        : `${MONTH_NAMES[selectedMonth - 1] || ""} ${selectedYear}`;

    // Header Summary Metrics (Following Month & Year / Date Filter for LPB, Active for Pengajuan PO & Stock)
    const headerMetrics = useMemo(() => {
        // 1. Pembelian (LPB) for selected period (excluding VOID)
        const periodReceipts = (receipts || []).filter((r: any) => {
            if (r.isVoid) return false;
            const rDate = new Date(r.date || r.createdAt);
            const matchesMonth = selectedDate ? true : (rDate.getMonth() + 1) === selectedMonth;
            const matchesYear = selectedDate ? true : rDate.getFullYear() === selectedYear;
            const matchesDate = selectedDate ? format(rDate, 'yyyy-MM-dd') === selectedDate : true;
            return matchesMonth && matchesYear && matchesDate;
        });

        let lpbTotalNetto = 0;
        let lpbTotalQty = 0;
        let lpbVerifiedCount = 0;
        let lpbPendingCount = 0;

        periodReceipts.forEach((r: any) => {
            const dpp = Number(r.subtotal || 0) - Number(r.totalDiscount || 0);
            const cashbacks = Array.isArray(r.cashbacks) ? r.cashbacks : [];
            const totalCb = cashbacks.reduce((acc: number, cb: any) => {
                const rate = Number(cb.rate || 0);
                return acc + Math.floor(dpp * (rate / 100));
            }, 0);
            const netTransfer = Number(r.grandTotal || 0) - totalCb;
            lpbTotalNetto += netTransfer;

            const qty = (r.items || []).reduce((acc: number, i: any) => acc + (Number(i.quantity) || 0), 0);
            lpbTotalQty += qty;

            if (r.isVerified) lpbVerifiedCount++;
            else lpbPendingCount++;
        });

        // Returns in selected period
        const periodReturns = (initialReturns || []).filter((ret: any) => {
            const rDate = new Date(ret.date || ret.createdAt);
            const matchesMonth = selectedDate ? true : (rDate.getMonth() + 1) === selectedMonth;
            const matchesYear = selectedDate ? true : rDate.getFullYear() === selectedYear;
            const matchesDate = selectedDate ? format(rDate, 'yyyy-MM-dd') === selectedDate : true;
            return matchesMonth && matchesYear && matchesDate;
        });
        const returnTotalQty = periodReturns.reduce(
            (acc: number, ret: any) => acc + (ret.items || []).reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0),
            0
        );

        // 2. Pengajuan Barang (PO) Active (Category PEMBELIAN, yang belum ACC jadi PO/LPB dan belum ditolak/dieksekusi)
        const activeRequests = (initialRequests || []).filter((pr: any) => {
            if (pr.category !== "PEMBELIAN" || (!pr.vendorName && !pr.number?.includes("KB-PR-LPB"))) return false;
            if (pr.status === "REJECTED" || pr.status === "EXECUTED") return false;
            // Jika sudah ada nomor terima LPB, goodsReceiptId, atau status VERIFIED_BY_FINANCE (sudah ACC Jadi PO), otomatis pindah ke Pembelian (LPB)
            if (pr.receiptNumber || pr.goodsReceiptId || pr.status === "VERIFIED_BY_FINANCE") return false;
            return true;
        });

        let poTotalValue = 0;
        let poTotalQty = 0;
        let poWaitingAdmin = 0;
        let poWaitingFinance = 0;
        let poApprovedActive = 0;

        activeRequests.forEach((pr: any) => {
            const taxRate = Number(pr.taxRate || 0);
            const discGlobal = Number(pr.totalDiscount || 0);
            let prTotalIncTax = 0;
            let prQty = 0;
            (pr.items || []).forEach((it: any) => {
                const q = Number(it.quantity || 0);
                const hpp = Math.round(Number(it.estimatedPrice || 0));
                const disc = Number(it.discount || 0);
                const lineDpp = (q * hpp) - disc;
                prTotalIncTax += Math.round(lineDpp * (1 + (taxRate / 100)));
                prQty += q;
            });
            if (discGlobal > 0) {
                prTotalIncTax = Math.max(0, prTotalIncTax - Math.round(discGlobal * (1 + (taxRate / 100))));
            }
            poTotalValue += prTotalIncTax;
            poTotalQty += prQty;

            if (pr.status === "PENDING") poWaitingAdmin++;
            else if (pr.status === "APPROVED_BY_ADMIN") poWaitingFinance++;
            else if (pr.status === "VERIFIED_BY_FINANCE") poApprovedActive++;
        });

        // 3. Stok Fisik Gudang Saat Ini (Inventory Ready)
        const latestPriceByProduct = new Map<string, number>();
        const sortedReceiptsByDate = [...(receipts || [])]
            .filter((r: any) => !r.isVoid)
            .sort((a: any, b: any) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime());

        sortedReceiptsByDate.forEach((r: any) => {
            (r.items || []).forEach((it: any) => {
                if (it.productId && !latestPriceByProduct.has(it.productId)) {
                    latestPriceByProduct.set(it.productId, Number(it.purchasePrice || 0));
                }
            });
        });

        let stockTotalQty = 0;
        let stockAssetValue = 0;
        (products || []).forEach((p: any) => {
            const latestPrice = latestPriceByProduct.get(p.id) || Number(p.purchasePrice || 0);
            (p.stocks || []).forEach((s: any) => {
                const q = Number(s.quantity || 0);
                stockTotalQty += q;
                stockAssetValue += q * latestPrice;
            });
        });

        return {
            lpbTotalNetto: Math.round(lpbTotalNetto),
            lpbTotalQty,
            lpbCount: periodReceipts.length,
            lpbVerifiedCount,
            lpbPendingCount,
            returnCount: periodReturns.length,
            returnTotalQty,
            poTotalValue: Math.round(poTotalValue),
            poTotalQty,
            poCount: activeRequests.length,
            poWaitingAdmin,
            poWaitingFinance,
            poApprovedActive,
            stockTotalQty,
            stockAssetValue: Math.round(stockAssetValue)
        };
    }, [receipts, initialReturns, initialRequests, products, selectedDate, selectedMonth, selectedYear]);

    const handleExport = () => {
        const exportData: any[] = [];
        
        (Array.isArray(filteredReceipts) ? filteredReceipts : [])
            .filter(r => !r.isVoid)
            .forEach(r => {
            const items = r.items || [];
            items.forEach((item: any) => {
                const qty = Number(item.quantity) || 0;
                const buyPrice = Number(item.purchasePrice || 0);
                const price = Number(item.purchasePrice || 0);
                const discLine = Number(item.discount || 0);
                const taxRate = Number(r.taxRate || 0);

                // Terapkan pembulatan matematis standar
                const roundNormal = (val: number) => Math.round(val);

                const printedPrice = roundNormal(price);
                const printedTotalBrutto = roundNormal(qty * price);
                const printedDiscLine = roundNormal(discLine);
                const itemNettoBeforeTax = (qty * price) - discLine;
                const printedTax = roundNormal(itemNettoBeforeTax * (taxRate > 0 ? 0.11 : 0));
                const printedNettoTotal = roundNormal(itemNettoBeforeTax * (taxRate > 0 ? 1.11 : 1));

                exportData.push({
                    'No. Terima': r.receiptNumber,
                    'Ref. Tracking': r.formNumber || "-",
                    'Tanggal': format(new Date(r.date || r.createdAt), "yyyy-MM-dd"),
                    'Supplier': r.receivedFrom || "-",
                    'Barcode': item.product?.barcode || item.product?.sku || "-",
                    'SKU': item.product?.sku || "-",
                    'Nama Barang': item.product?.name || "-",
                    'Qty': qty,
                    'Satuan': item.uom || item.product?.uom || "-",
                    'Harga Beli': printedPrice,
                    'Potongan Item': printedDiscLine,
                    'Total Brutto (Row)': printedTotalBrutto,
                    'PPN (Header %)': printedTax,
                    'Total Netto Pembayaran (Header)': printedNettoTotal,
                    'Gudang': r.warehouse?.name || "-",
                    'Sales Person': r.salesPerson || "-",
                    'Status': r.isVoid ? 'VOID' : (r.isVerified ? 'VERIFIED' : 'PENDING')
                });
            });
        });
        
        exportToExcel(exportData, `Laporan_Penerimaan_Barang_Detail_${format(new Date(), "yyyyMMdd")}`, 'Penerimaan');
    };

    const handleExportReturn = async () => {
        try {
            const response = await fetch('/api/reports/purchase-return');
            if (!response.ok) throw new Error("Gagal mengambil data retur");
            const rawData = await response.json();
            
            const exportData = rawData.map((item: any) => ({
                'No. Retur': item.purchaseReturn.returnNumber,
                'Tanggal': format(new Date(item.purchaseReturn.date), "yyyy-MM-dd"),
                'Supplier': item.purchaseReturn.receipt?.receivedFrom || "-",
                'Ref. LPB': item.purchaseReturn.receipt?.receiptNumber || "-",
                'SKU': item.product.sku,
                'Nama Barang': item.product.name,
                'Qty Retur': item.quantity,
                'Satuan': item.product.uom || "PCS",
                'Alasan': item.reason || "-",
                'Status': item.purchaseReturn.status
            }));

            exportToExcel(exportData, `Laporan_Retur_Pembelian_${format(new Date(), "yyyyMMdd")}`, 'Retur_Pembelian');
        } catch (err: any) {
            console.error("Export Return failed:", err);
            await alert({
                title: "Gagal Ekspor",
                message: "Gagal ekspor retur: " + err.message,
                type: "danger"
            });
        }
    };


    const handlePreview = () => {
        const data = (Array.isArray(filteredReceipts) ? filteredReceipts : []).map(r => ({
            'No. Form': r.formNumber,
            'Tanggal': format(new Date(r.date || r.createdAt), "dd/MM/yyyy"),
            'Terima Dari': r.receivedFrom,
            'No. Terima': r.receiptNumber,
            'Gudang': r.warehouse?.name || "-",
            'Sales Person': r.salesPerson,
            'Qty': r.items?.reduce((acc: number, i: any) => acc + (Number(i.quantity) || 0), 0) || 0,
            'Total Netto': (() => {
                const dpp = Number(r.subtotal || 0) - Number(r.totalDiscount || 0);
                const cbs = Array.isArray(r.cashbacks) ? r.cashbacks : [];
                const totalCb = cbs.reduce((acc: number, cb: any) => acc + Math.floor(dpp * (Number(cb.rate || 0) / 100)), 0);
                return Number(r.grandTotal || 0) - totalCb;
            })(),
            'Status': r.isVerified ? 'VERIFIED' : 'PENDING'
        }));
        setPreviewData(data);
        setPreviewTitle("Riwayat Penerimaan Barang (LPB)");
        setShowPreview(true);
    };

    const filteredReturns = initialReturns?.filter(r =>
        r.returnNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        r.receipt?.receivedFrom.toLowerCase().includes(searchTerm.toLowerCase())
    ) || [];

    return (
        <div className="space-y-8 animate-in fade-in duration-700 pb-20">
            {/* Header Section */}
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-5 px-1">
                <div className="space-y-1">
                    <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight uppercase">Product Procurement</h1>
                    <p className="text-slate-500 text-[10px] md:text-xs font-bold uppercase tracking-widest opacity-70">Logistics & Goods Receipt Management</p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto justify-between xl:justify-end">
                    {/* Navigation Tabs with Flex Badges */}
                    <div className="flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm w-full sm:w-auto">
                        <button
                            onClick={() => setActiveTab("LPB")}
                            className={cn(
                                "flex-1 sm:flex-none px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2",
                                activeTab === "LPB" ? "bg-primary text-white shadow-md shadow-primary/20" : "text-slate-500 hover:bg-slate-50"
                            )}
                        >
                            <span>Pembelian</span>
                            <span className={cn("px-1.5 py-0.5 rounded-md text-[9px] font-black", activeTab === "LPB" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600")}>
                                {headerMetrics.lpbCount}
                            </span>
                        </button>
                        <button
                            onClick={() => setActiveTab("REQUEST")}
                            className={cn(
                                "flex-1 sm:flex-none px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2",
                                activeTab === "REQUEST" ? "bg-indigo-600 text-white shadow-md shadow-indigo-200" : "text-slate-500 hover:bg-slate-50"
                            )}
                        >
                            <span>Pengajuan Barang</span>
                            <span className={cn("px-1.5 py-0.5 rounded-md text-[9px] font-black", activeTab === "REQUEST" ? "bg-white/20 text-white" : "bg-indigo-50 text-indigo-600")}>
                                {headerMetrics.poCount}
                            </span>
                        </button>
                        <button
                            onClick={() => setActiveTab("RETUR")}
                            className={cn(
                                "flex-1 sm:flex-none px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2",
                                activeTab === "RETUR" ? "bg-rose-600 text-white shadow-md shadow-rose-200" : "text-slate-500 hover:bg-slate-50"
                            )}
                        >
                            <span>Retur</span>
                            {headerMetrics.returnCount > 0 && (
                                <span className={cn("px-1.5 py-0.5 rounded-md text-[9px] font-black", activeTab === "RETUR" ? "bg-white/20 text-white" : "bg-rose-50 text-rose-600")}>
                                    {headerMetrics.returnCount}
                                </span>
                            )}
                        </button>
                    </div>

                    {/* Action Buttons Group (Flex) */}
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <button
                            onClick={() => setShowSupplierModal(true)}
                            className="px-3.5 py-2.5 bg-white border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 text-slate-700 rounded-xl flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider transition-all shadow-xs"
                        >
                            <Plus className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Supplier Baru</span>
                        </button>
                        <button
                            onClick={() => setShowProductModal(true)}
                            className="px-3.5 py-2.5 bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 text-slate-700 rounded-xl flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider transition-all shadow-xs"
                        >
                            <Plus className="h-3.5 w-3.5 text-blue-600" />
                            <span>Barang Baru</span>
                        </button>
                        <button
                            onClick={() => {
                                if (activeTab === "LPB") setShowReceiptModal(true);
                                else if (activeTab === "RETUR") setShowReturnModal(true);
                                else setShowRequestModal(true);
                            }}
                            className={cn(
                                "flex-1 sm:flex-none px-5 py-2.5 rounded-xl flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 font-black text-[10px] uppercase tracking-widest",
                                activeTab === "LPB" ? "bg-primary text-white shadow-primary/20" : 
                                activeTab === "REQUEST" ? "bg-indigo-600 text-white shadow-indigo-200" :
                                "bg-rose-600 text-white shadow-rose-200"
                            )}
                        >
                            <Plus className="h-4 w-4" />
                            <span>{activeTab === "LPB" ? "Input LPB" : activeTab === "REQUEST" ? "Buat Pengajuan (PO)" : "Input Retur"}</span>
                        </button>
                        <button
                            onClick={activeTab === "LPB" ? handleExport : handleExportReturn}
                            className="p-2.5 bg-white border border-slate-200 rounded-xl hover:border-primary hover:text-primary transition-all shadow-xs group"
                            title="Export Excel"
                        >
                            <Download className="h-4 w-4 text-slate-400 group-hover:text-primary" />
                        </button>
                    </div>
                </div>
            </div>

            {/* Full-Width 3-Column Procurement KPI Cards (No Quick Entry Clutter) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Card 1: Jumlah Revenue / Nilai Pembelian (LPB) */}
                <div
                    onClick={() => setActiveTab("LPB")}
                    className={cn(
                        "bg-white border rounded-[1.75rem] p-6 relative group transition-all duration-300 hover:shadow-xl hover:shadow-emerald-500/5 hover:-translate-y-0.5 overflow-hidden cursor-pointer flex flex-col justify-between gap-5",
                        activeTab === "LPB" ? "border-emerald-400 ring-2 ring-emerald-500/15 shadow-md" : "border-slate-200/90 shadow-sm"
                    )}
                >
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-[0.06] group-hover:opacity-[0.12] blur-3xl transition-all duration-500 bg-emerald-500" />

                    {/* Top Flex Row */}
                    <div className="relative flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-100 shrink-0 group-hover:scale-105 transition-transform">
                                <ShoppingCart className="h-5 w-5 text-emerald-600" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 truncate">
                                    Revenue Pembelian (LPB)
                                </p>
                                <p className="text-[10px] font-bold text-slate-400 truncate">
                                    Total nilai penerimaan resmi
                                </p>
                            </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[9px] font-black uppercase tracking-widest shrink-0">
                            {periodLabel}
                        </span>
                    </div>

                    {/* Middle Value & Summary Flex Strip */}
                    <div className="relative space-y-3">
                        <h3 className="text-2xl xl:text-3xl font-black tracking-tight leading-none text-emerald-600 font-mono">
                            {isClient ? formatCurrency(headerMetrics.lpbTotalNetto) : "Rp ---"}
                        </h3>
                        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Total Qty:</span>
                                <span className="font-black text-slate-800">{isClient ? headerMetrics.lpbTotalQty.toLocaleString('id-ID') : "..."} Item</span>
                            </div>
                            <div className="h-3 w-[1px] bg-slate-200" />
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Dokumen:</span>
                                <span className="font-black text-slate-800">{headerMetrics.lpbCount} Nota LPB</span>
                            </div>
                        </div>
                    </div>

                    {/* Bottom Equal-Width Flex Info Buttons */}
                    <div className="relative flex items-center gap-2 pt-1">
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200/70 text-emerald-700">
                            <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> Verified
                            </span>
                            <span className="text-xs font-black font-mono">{headerMetrics.lpbVerifiedCount}</span>
                        </div>
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-200/70 text-amber-700">
                            <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider">
                                <Clock className="h-3.5 w-3.5 shrink-0" /> Pending
                            </span>
                            <span className="text-xs font-black font-mono">{headerMetrics.lpbPendingCount}</span>
                        </div>
                    </div>
                </div>

                {/* Card 2: Jumlah Revenue / Nilai Pengajuan Barang (PO) */}
                <div
                    onClick={() => setActiveTab("REQUEST")}
                    className={cn(
                        "bg-white border rounded-[1.75rem] p-6 relative group transition-all duration-300 hover:shadow-xl hover:shadow-indigo-500/5 hover:-translate-y-0.5 overflow-hidden cursor-pointer flex flex-col justify-between gap-5",
                        activeTab === "REQUEST" ? "border-indigo-400 ring-2 ring-indigo-500/15 shadow-md" : "border-slate-200/90 shadow-sm"
                    )}
                >
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-[0.06] group-hover:opacity-[0.12] blur-3xl transition-all duration-500 bg-indigo-500" />

                    {/* Top Flex Row */}
                    <div className="relative flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="bg-indigo-50 p-3 rounded-2xl border border-indigo-100 shrink-0 group-hover:scale-105 transition-transform">
                                <ClipboardList className="h-5 w-5 text-indigo-600" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 truncate">
                                    Revenue Pengajuan (PO)
                                </p>
                                <p className="text-[10px] font-bold text-slate-400 truncate">
                                    Rencana pembelian belum masuk stok
                                </p>
                            </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/60 text-[9px] font-black uppercase tracking-widest shrink-0">
                            {headerMetrics.poCount} PO Aktif
                        </span>
                    </div>

                    {/* Middle Value & Summary Flex Strip */}
                    <div className="relative space-y-3">
                        <h3 className="text-2xl xl:text-3xl font-black tracking-tight leading-none text-indigo-600 font-mono">
                            {isClient ? formatCurrency(headerMetrics.poTotalValue) : "Rp ---"}
                        </h3>
                        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Qty Diajukan:</span>
                                <span className="font-black text-slate-800">{isClient ? headerMetrics.poTotalQty.toLocaleString('id-ID') : "..."} Item</span>
                            </div>
                            <div className="h-3 w-[1px] bg-slate-200" />
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Dokumen:</span>
                                <span className="font-black text-slate-800">{headerMetrics.poCount} Nota PR</span>
                            </div>
                        </div>
                    </div>

                    {/* Bottom Equal-Width Flex Info Buttons */}
                    <div className="relative flex items-center gap-2 pt-1">
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-200/70 text-amber-700">
                            <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider">
                                <Clock className="h-3.5 w-3.5 shrink-0" /> Wait Admin
                            </span>
                            <span className="text-xs font-black font-mono">{headerMetrics.poWaitingAdmin}</span>
                        </div>
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-blue-50/70 border border-blue-200/70 text-blue-700">
                            <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider">
                                <Clock className="h-3.5 w-3.5 shrink-0" /> Wait Finance
                            </span>
                            <span className="text-xs font-black font-mono">{headerMetrics.poWaitingFinance}</span>
                        </div>
                    </div>
                </div>

                {/* Card 3: Stok Item Barang (Fisik vs Incoming PO) */}
                <div className="bg-white border border-slate-200/90 shadow-sm rounded-[1.75rem] p-6 relative group transition-all duration-300 hover:shadow-xl hover:shadow-blue-500/5 hover:-translate-y-0.5 overflow-hidden flex flex-col justify-between gap-5">
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-[0.06] group-hover:opacity-[0.12] blur-3xl transition-all duration-500 bg-blue-500" />

                    {/* Top Flex Row */}
                    <div className="relative flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="bg-blue-50 p-3 rounded-2xl border border-blue-100 shrink-0 group-hover:scale-105 transition-transform">
                                <Box className="h-5 w-5 text-blue-600" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 truncate">
                                    Stok Item Barang (Ready)
                                </p>
                                <p className="text-[10px] font-bold text-slate-400 truncate">
                                    Persediaan fisik riil di gudang
                                </p>
                            </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200/60 text-[9px] font-black uppercase tracking-widest shrink-0">
                            Inventory Gudang
                        </span>
                    </div>

                    {/* Middle Value & Summary Flex Strip */}
                    <div className="relative space-y-3">
                        <h3 className="text-2xl xl:text-3xl font-black tracking-tight leading-none text-blue-600 font-mono">
                            {isClient ? `${headerMetrics.stockTotalQty.toLocaleString('id-ID')} Items` : "--- Items"}
                        </h3>
                        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                            <span className="text-slate-400 font-bold">Nilai Aset Stok Fisik:</span>
                            <span className="font-black text-slate-800 font-mono">{isClient ? formatCurrency(headerMetrics.stockAssetValue) : "Rp ---"}</span>
                        </div>
                    </div>

                    {/* Bottom Equal-Width Flex Info Buttons */}
                    <div className="relative flex items-center gap-2 pt-1">
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-indigo-50/70 border border-indigo-200/70 text-indigo-700">
                            <span className="text-[10px] font-black uppercase tracking-wider">Incoming PO</span>
                            <span className="text-xs font-black font-mono">+{isClient ? headerMetrics.poTotalQty.toLocaleString('id-ID') : "..."}</span>
                        </div>
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-slate-100/80 border border-slate-200 text-slate-700">
                            <span className="text-[10px] font-black uppercase tracking-wider">Est. Total</span>
                            <span className="text-xs font-black font-mono">{isClient ? (headerMetrics.stockTotalQty + headerMetrics.poTotalQty).toLocaleString('id-ID') : "..."}</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Search & Main Content */}
            <div className="erp-card bg-white p-0 overflow-hidden shadow-xl border-slate-200">
                <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row justify-between items-center gap-4 bg-slate-50/30">
                    <div className="flex items-center gap-3">
                        <div className={cn(
                            "p-2 rounded-xl border",
                            activeTab === "LPB" ? "bg-primary/10 border-primary/20 text-primary" : "bg-rose-100 border-rose-200 text-rose-600"
                        )}>
                            <FileText className="h-5 w-5" />
                        </div>
                        <h2 className="text-lg font-black text-slate-800 uppercase tracking-tight">
                            {activeTab === "LPB" ? "Daftar Penerimaan Barang" : activeTab === "REQUEST" ? "Daftar Pengajuan Pembelian Barang" : "Daftar Retur Pembelian"}
                        </h2>
                    </div>
                    <div className="flex flex-col md:flex-row items-center gap-4 w-full md:w-auto">
                        <div className="flex items-center gap-2 w-full md:w-auto">
                            <input 
                                type="date"
                                value={selectedDate}
                                onChange={(e) => setSelectedDate(e.target.value)}
                                className="w-full md:w-auto px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-2xl text-xs font-black uppercase tracking-widest focus:outline-none focus:border-primary transition-all text-slate-500"
                            />
                            <select 
                                value={selectedMonth}
                                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                                className="erp-input h-12 w-full md:w-40 font-bold uppercase text-[10px]"
                            >
                                {["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m, i) => (
                                    <option key={m} value={i + 1}>{m}</option>
                                ))}
                            </select>
                            <select 
                                value={selectedYear}
                                onChange={(e) => setSelectedYear(Number(e.target.value))}
                                className="erp-input h-12 w-full md:w-28 font-bold uppercase text-[10px]"
                            >
                                {[2024, 2025, 2026].map(y => (
                                    <option key={y} value={y}>{y}</option>
                                ))}
                            </select>
                        </div>
                        <div className="flex items-center gap-2 w-full md:w-auto">
                            <div className="relative w-full md:w-72">
                                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                <input
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    placeholder={searchAllPeriods ? "Cari di semua bulan (min 2 huruf)..." : (activeTab === "LPB" ? "Cari No. Form, Supplier, atau No. SJ..." : activeTab === "REQUEST" ? "Cari PR / Pemohon..." : "Cari No. Retur atau Vendor...")}
                                    className="erp-input pl-12 h-12"
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setSearchAllPeriods(v => !v)}
                                title="Aktifkan untuk mencari transaksi lintas semua bulan"
                                className={cn(
                                    "px-3 h-12 rounded-2xl text-[10px] font-black uppercase tracking-wider border-2 transition-all shrink-0",
                                    searchAllPeriods
                                        ? "bg-primary text-white border-primary"
                                        : "bg-slate-50 text-slate-500 border-slate-100 hover:border-slate-200"
                                )}
                            >
                                Semua Bulan
                            </button>
                            {isLoadingPeriod && (
                                <span className="text-[10px] font-bold text-primary animate-pulse shrink-0">Memuat...</span>
                            )}
                        </div>
                    </div>
                </div>

                <div className="overflow-x-auto w-full">
                    <table className="table-erp min-w-[1000px]">
                        <thead>
                            {activeTab === "LPB" ? (
                                <tr>
                                    <th className="w-16 text-center">#</th>
                                    <th>Ref. Tracking</th>
                                    <th>Supplier</th>
                                    <th className="text-center">No. Terima</th>
                                    <th className="text-center">Gudang</th>
                                    <th className="text-right">Qty</th>
                                    <th className="text-right">Total Netto</th>
                                    <th className="text-right">Tgl</th>
                                    <th className="text-center w-40">Aksi</th>
                                </tr>
                            ) : activeTab === "REQUEST" ? (
                                <tr>
                                    <th colSpan={8} className="p-0">
                                        {/* PurchaseRequestTab will render its own table structure inside */}
                                    </th>
                                </tr>
                            ) : (
                                <tr>
                                    <th className="w-16 text-center">#</th>
                                    <th>No. Retur</th>
                                    <th>Ref. LPB</th>
                                    <th>Supplier / Vendor</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Qty</th>
                                    <th className="text-right">Tanggal</th>
                                    <th className="text-center w-24">Aksi</th>
                                </tr>
                            )}
                        </thead>
                        <tbody>
                            {activeTab === "LPB" ? (
                                filteredReceipts.length === 0 ? (
                                    <tr>
                                        <td colSpan={8} className="py-20 text-center">
                                            <p className="text-slate-400 font-bold italic uppercase tracking-widest text-xs">Belum ada data penerimaan barang.</p>
                                        </td>
                                    </tr>
                                ) : (
                                    Array.isArray(filteredReceipts) && filteredReceipts.map((r: any, idx: number) => (
                                        <tr 
                                            key={r.id}
                                            className={cn(r.isVoid && "bg-slate-50/80 opacity-60")}
                                        >
                                            <td className="text-center text-slate-400">{idx + 1}</td>
                                            <td className="font-mono text-primary font-black text-xs uppercase tracking-tight">
                                                <div className="flex items-center gap-2">
                                                    <span className={cn(r.isVoid && "line-through text-slate-400")}>{r.formNumber}</span>
                                                    {r.isVoid && (
                                                        <span className="bg-rose-100 text-rose-600 text-[8px] px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter">BATAL</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="font-black text-slate-800 uppercase tracking-tight truncate max-w-[200px]" title={r.receivedFrom}>{r.receivedFrom}</div>
                                            </td>
                                            <td className="text-center font-bold text-slate-500">{r.receiptNumber}</td>
                                            <td className="text-center">
                                                <span className="bg-slate-100 text-slate-600 px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border border-slate-200">
                                                    {r.warehouse.name}
                                                </span>
                                            </td>
                                            <td className="text-right font-black text-slate-900">
                                                {r.items.reduce((acc: number, i: any) => acc + i.quantity, 0)}
                                            </td>
                                            <td className="text-right font-black text-primary whitespace-nowrap">
                                                {(() => {
                                                    const dpp = Number(r.subtotal || 0) - Number(r.totalDiscount || 0);
                                                    const cashbacks = Array.isArray(r.cashbacks) ? r.cashbacks : [];
                                                    const totalCb = cashbacks.reduce((acc: number, cb: any) => {
                                                        const rate = Number(cb.rate || 0);
                                                        return acc + Math.floor(dpp * (rate / 100));
                                                    }, 0);
                                                    const netTransfer = Number(r.grandTotal || 0) - totalCb;
                                                    return formatCurrency(netTransfer);
                                                })()}
                                            </td>
                                            <td className="text-right text-slate-500 whitespace-nowrap">
                                                {isClient ? format(new Date(r.date || r.createdAt), "dd MMM yyyy") : "..."}
                                            </td>
                                            <td>
                                                <div className="flex items-center justify-center gap-2">
                                                    <Link
                                                        href={`/purchase/print/invoice/${r.id}`}
                                                        className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all"
                                                        title="Cetak Invoice"
                                                    >
                                                        <FileText className="h-4 w-4" />
                                                    </Link>
                                                    <button
                                                        onClick={() => {
                                                            setEditData(r);
                                                            setShowReceiptModal(true);
                                                        }}
                                                        className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl"
                                                        disabled={r.isVerified && !isAdmin && !["PURCHASE", "WAREHOUSE", "FINANCE"].includes(userRole.toUpperCase())}
                                                    >
                                                        <Edit2 className="h-4 w-4" />
                                                    </button>
                                                    {(isAdmin || ["PURCHASE", "WAREHOUSE", "FINANCE"].includes(userRole.toUpperCase())) && !r.isVoid && (
                                                        <button
                                                            onClick={() => handleVoid(r.id)}
                                                            className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl"
                                                            title="Void Receipt"
                                                        >
                                                            <XCircle className="h-4 w-4" />
                                                        </button>
                                                    )}
                                                    {r.isVoid && (
                                                        <div className="px-3 py-1 bg-slate-100 text-slate-400 text-[8px] font-black italic rounded-lg" title={r.voidReason}>
                                                            VOIDED: {r.voidReason}
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )
                            ) : activeTab === "REQUEST" ? (
                                <tr>
                                    <td colSpan={9} className="p-0">
                                        <PurchaseRequestTab
                                            requests={initialRequests.filter(r => 
                                                r.number.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                                r.requestedBy?.name?.toLowerCase().includes(searchTerm.toLowerCase())
                                            )}
                                            userRole={userRole}
                                            userId={session?.user?.id}
                                            coa={coa}
                                            filterCategory="PEMBELIAN"
                                            onEdit={(pr) => {
                                                setEditData(pr);
                                                setShowRequestModal(true);
                                            }}
                                        />
                                    </td>
                                </tr>
                            ) : (
                                filteredReturns.length === 0 ? (
                                    <tr>
                                        <td colSpan={8} className="py-20 text-center text-rose-400">
                                            <p className="font-bold italic uppercase tracking-widest text-xs">Belum ada riwayat retur pembelian.</p>
                                        </td>
                                    </tr>
                                ) : (
                                    Array.isArray(filteredReturns) && filteredReturns.map((r: any, idx: number) => (
                                        <tr key={r.id}>
                                            <td className="text-center text-rose-200">{idx + 1}</td>
                                            <td className="font-mono font-black text-rose-600 text-xs uppercase tracking-tight">{r.returnNumber}</td>
                                            <td className="text-slate-500 font-bold">{r.receipt?.receiptNumber}</td>
                                            <td>
                                                <div className="font-bold text-slate-700 truncate max-w-[250px]" title={r.receipt?.receivedFrom}>{r.receipt?.receivedFrom}</div>
                                            </td>
                                            <td className="text-center">
                                                {r.status === "PENDING" ? (
                                                    <span className="px-3 py-1 bg-amber-50 text-amber-600 text-[10px] font-black rounded-lg border border-amber-100 uppercase tracking-widest animate-pulse">PENDING</span>
                                                ) : (
                                                    <span className="px-3 py-1 bg-emerald-50 text-emerald-600 text-[10px] font-black rounded-lg border border-emerald-100 uppercase tracking-widest">VERIFIED</span>
                                                )}
                                            </td>
                                            <td className="text-right font-black text-rose-600">
                                                {r.items?.reduce((acc: number, i: any) => acc + i.quantity, 0)}
                                            </td>
                                            <td className="text-right text-slate-500">
                                                {isClient ? format(new Date(r.date || r.createdAt), "dd MMM yyyy") : "..."}
                                            </td>
                                             <td>
                                                <div className="flex items-center justify-center gap-2">
                                                    <Link
                                                        href={`/purchase/return/print/${r.id}`}
                                                        className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                                                        title="Cetak Retur"
                                                    >
                                                        <Eye className="h-4 w-4" />
                                                    </Link>
                                                    <button
                                                        onClick={() => {
                                                            setEditData(r);
                                                            setShowReturnModal(true);
                                                        }}
                                                        className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl"
                                                        disabled={r.status !== "PENDING"}
                                                    >
                                                        <Edit2 className="h-4 w-4" />
                                                    </button>
                                                    <button
                                                        onClick={() => handleDeleteReturn(r.id)}
                                                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl"
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Modals */}
            {showReceiptModal && (
                <ReceiptModal
                    isOpen={showReceiptModal}
                    products={products}
                    warehouses={warehouses}
                    vendors={vendors}
                    initialData={editData}
                    onClose={() => {
                        setShowReceiptModal(false);
                        setEditData(null);
                    }}
                />
            )}

            {showReturnModal && (
                <ReturnModal
                    receipts={receipts}
                    initialData={editData}
                    onClose={() => {
                        setShowReturnModal(false);
                        setEditData(null);
                    }}
                />
            )}

            {showRequestModal && (
                <PurchaseOrderModal
                    products={products}
                    vendors={vendors}
                    warehouses={warehouses}
                    initialData={editData}
                    onClose={() => {
                        setShowRequestModal(false);
                        setEditData(null);
                    }}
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
            {showSupplierModal && (
                <SupplierModal
                    onClose={() => setShowSupplierModal(false)}
                    onSuccess={(newSupplier) => {
                        window.location.reload();
                    }}
                />
            )}

            {showBuyerModal && (
                <BuyerModal
                    onClose={() => setShowBuyerModal(false)}
                    onSuccess={(newBuyer) => {
                        window.location.reload();
                    }}
                />
            )}

            {showProductModal && (
                <ProductModal
                    onClose={() => setShowProductModal(false)}
                    onSuccess={(newProduct) => {
                        window.location.reload();
                    }}
                />
            )}

            <VoidReasonModal 
                isOpen={showVoidModal}
                onClose={() => {
                    setShowVoidModal(false);
                    setVoidId(null);
                }}
                onConfirm={onVoidConfirm}
                title="Batalkan Penerimaan (VOID)"
                message="Membatalkan penerimaan barang ini akan mengurangi stok barang secara otomatis. Tindakan ini tidak dapat dibatalkan."
            />
        </div>
    );
}
