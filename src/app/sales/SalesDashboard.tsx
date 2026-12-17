"use client";

import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { Plus, Clock, FileText, Search, Truck, Trash2, Eye, Edit2, BarChart3, TrendingUp, TrendingDown, Users, Download, Wallet, XCircle, Undo2, ChevronRight, Printer, X } from "lucide-react";
import { format } from "date-fns";
import SalesModal from "@/app/sales/SalesModal";
import { useSession } from "next-auth/react";
import { callAction } from "@/proxy";
import { useDialog } from "@/components/ui/DialogProvider";
import { cn, formatCurrency } from "@/lib/utils";
import { DashboardStats } from "../components/DashboardStats";
import Link from "next/link";
import { ReportPreviewModal } from "@/components/ReportPreviewModal";
import { exportToExcel } from "@/lib/excel";
import { SalesReturnModal } from "./SalesReturnModal";
import SalesOrderModal from "./SalesOrderModal";
import { VoidReasonModal } from "@/components/VoidReasonModal";

interface SalesDashboardProps {
    initialDeliveries: any[];
    initialReceipts?: any[];
    initialReturns?: any[];
    initialSalesOrders?: any[];
    products: any[];
    warehouses: any[];
    customers: any[];
    salesExpenses?: any[];
    systemSettings?: any;
}

export default function SalesDashboard({ initialDeliveries, initialReceipts = [], initialReturns = [], initialSalesOrders = [], products, warehouses, customers, salesExpenses = [], systemSettings }: SalesDashboardProps) {
    const { confirm, alert } = useDialog();
    const { data: session } = useSession() as any;
    const isAdmin = session?.user?.role?.toUpperCase() === "ADMIN";
    const userRole = session?.user?.role?.toUpperCase() || "";
    const [showSalesModal, setShowSalesModal] = useState(false);
    const [showReturnModal, setShowReturnModal] = useState(false);
    const [showManualModal, setShowManualModal] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const [editData, setEditData] = useState<any>(null);
    const [activeTab, setActiveTab] = useState<"SJ" | "RETURNS" | "PO">("SJ");
    const [isClient, setIsClient] = useState(false);
    const [showVoidModal, setShowVoidModal] = useState(false);
    const [voidId, setVoidId] = useState<string | null>(null);
    const [selectedDate, setSelectedDate] = useState<string>("");
    const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
    const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
    const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
    const [showExportModal, setShowExportModal] = useState(false);
    const [exportType, setExportType] = useState<"SJ" | "INVOICE" | "PI">("INVOICE");
    const [salesFilter, setSalesFilter] = useState<string>("ALL");
    const [sjLimit, setSjLimit] = useState(50);
    const [poLimit, setPoLimit] = useState(50);
    const [deliveries, setDeliveries] = useState<any[]>(initialDeliveries);
    const [salesOrders, setSalesOrders] = useState<any[]>(initialSalesOrders);
    const [isLoadingPeriod, setIsLoadingPeriod] = useState(false);
    const [searchAllPeriods, setSearchAllPeriods] = useState(false);
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const isInitialMount = useRef(true);

    useEffect(() => {
        setDeliveries(initialDeliveries);
    }, [initialDeliveries]);

    useEffect(() => {
        setSalesOrders(initialSalesOrders);
    }, [initialSalesOrders]);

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
        fetch(`/api/sales/list?${params.toString()}`, { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data) {
                    setDeliveries(data.deliveries || []);
                    setSalesOrders(data.salesOrders || []);
                }
            })
            .catch((err) => {
                if (err?.name !== "AbortError") console.error("Failed to fetch sales data:", err);
            })
            .finally(() => {
                if (!controller.signal.aborted) setIsLoadingPeriod(false);
            });

        return () => controller.abort();
    }, [selectedMonth, selectedYear, selectedDate, searchAllPeriods, debouncedSearch]);

    useEffect(() => {
        setSjLimit(50);
        setPoLimit(50);
    }, [searchTerm, selectedDate, selectedMonth, selectedYear, salesFilter, activeTab]);

    useEffect(() => {
        setIsClient(true);
    }, []);

    const deliveriesForSelectedMonth = deliveries.filter(d => {
        if (searchAllPeriods && debouncedSearch.length >= 2) return true;
        const dDate = new Date(d.createdAt);
        return (dDate.getMonth() + 1) === selectedMonth && dDate.getFullYear() === selectedYear;
    });

    // Calculate Performance for BC & PF
    const getStats = (id: string) => {
        const sales = deliveriesForSelectedMonth.filter(d => d.salesPerson === id);

        // Saring 3 pengiriman terbaru
        const recentDeliveries = [...sales].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 3);

        // Total Qty
        const totalQty = sales.reduce((acc, d) => acc + d.items.reduce((sum: number, i: any) => sum + i.quantity, 0), 0);

        return {
            sjCount: sales.length,
            totalQty,
            recentDeliveries
        };
    };

    const bcStats = getStats("BC");
    const pfStats = getStats("PF");
    const owenStats = getStats("OWEN");

    const [showPreview, setShowPreview] = useState(false);
    const [previewData, setPreviewData] = useState<any[]>([]);
    const [previewTitle, setPreviewTitle] = useState("");

    const handlePrint = () => {
        window.print();
    };
    const handleVoid = async (id: string) => {
        setVoidId(id);
        setShowVoidModal(true);
    };

    const onVoidConfirm = async (reason: string) => {
        if (!voidId) return;
        try {
            await callAction("voidSalesDelivery", voidId, reason);
            setShowVoidModal(false);
            setVoidId(null);
            await alert({
                title: "Berhasil Dibatalkan",
                message: "Transaksi telah dibatalkan (VOID) dan stok telah dikembalikan.",
                type: "success"
            });
            window.location.reload();
        } catch (e: any) {
            await alert({
                title: "Gagal Membatalkan",
                message: e.message || "Terjadi kesalahan saat membatalkan transaksi.",
                type: "danger"
            });
        }
    };

    const handleDeleteDelivery = async (id: string) => {
        const confirmed = await confirm({
            title: "Hapus Pengiriman?",
            message: "Apakah Anda yakin ingin menghapus data pengiriman ini secara permanen dari sistem? Tindakan ini tidak dapat dibatalkan.",
            confirmText: "Ya, Hapus",
            cancelText: "Batal",
            type: "danger"
        });

        if (confirmed) {
            try {
                await callAction("deleteSalesDelivery", id);
                await alert({
                    title: "Berhasil Dihapus",
                    message: "Data pengiriman telah dihapus dari sistem.",
                    type: "success"
                });
                window.location.reload();
            } catch (e: any) {
                await alert({
                    title: "Gagal Menghapus",
                    message: e.message || "Terjadi kesalahan saat menghapus data pengiriman.",
                    type: "danger"
                });
            }
        }
    };

    const handleDeleteReturn = async (id: string) => {
        const ok = await confirm({
            title: "Hapus Retur Penjualan?",
            message: "Hapus retur ini? Stok akan dikurangi kembali (revert) secara otomatis.",
            confirmText: "Hapus Sekarang",
            type: "danger",
            hasCountdown: true
        });
        if (!ok) return;

        try {
            await callAction("deleteSalesReturn", id);
            await alert({
                title: "Berhasil",
                message: "Data retur penjualan telah dihapus.",
                type: "success"
            });
            window.location.reload();
        } catch (e: any) {
            await alert({
                title: "Gagal Menghapus",
                message: e.message || "Gagal menghapus retur.",
                type: "danger"
            });
        }
    };

    const handleDeleteOrder = async (id: string) => {
        const ok = await confirm({
            title: "Hapus SO Penjualan?",
            message: "Hapus pesanan ini? Tindakan ini tidak dapat dibatalkan. SO yang sudah memiliki pengiriman (SJ) tidak dapat dihapus.",
            confirmText: "Hapus Sekarang",
            type: "danger",
            hasCountdown: true
        });
        if (!ok) return;

        try {
            const res = await callAction("deleteSalesOrder", id);
            if (res.error) throw new Error(res.error);
            
            await alert({
                title: "Berhasil",
                message: "Pesanan penjualan telah dihapus.",
                type: "success"
            });
            window.location.reload();
        } catch (e: any) {
            await alert({
                title: "Gagal Menghapus",
                message: e.message || "Gagal menghapus pesanan.",
                type: "danger"
            });
        }
    };



    const filteredDeliveries = deliveries.filter(d => {
        const dDate = new Date(d.createdAt);
        const bypassDate = searchAllPeriods && debouncedSearch.length >= 2;
        const matchesMonth = bypassDate || selectedDate ? true : (dDate.getMonth() + 1) === selectedMonth;
        const matchesYear = bypassDate || selectedDate ? true : dDate.getFullYear() === selectedYear;
        const matchesDate = bypassDate ? true : (selectedDate ? format(dDate, 'yyyy-MM-dd') === selectedDate : true);
        const matchesSales = salesFilter === "ALL" || (d.salesPerson || "").toUpperCase() === salesFilter.toUpperCase();
        const piNum = d.order?.proformaNumber || (d.order?.orderNumber?.startsWith("KB-PI-") ? d.order.orderNumber : null);
        const matchesSearch = d.deliveryNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             d.recipient.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             d.buyerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             (d.salesPerson && d.salesPerson.toLowerCase().includes(searchTerm.toLowerCase())) ||
                             (d.invoiceNumber && d.invoiceNumber.toLowerCase().includes(searchTerm.toLowerCase())) ||
                             (piNum && piNum.toLowerCase().includes(searchTerm.toLowerCase()));
        return matchesMonth && matchesYear && matchesDate && matchesSales && matchesSearch;
    });

    const groupedDeliveries = useMemo(() => {
        const grouped = new Map<string, any>();
        for (const s of filteredDeliveries) {
            const key = s.invoiceNumber || s.deliveryNumber;
            if (!grouped.has(key)) {
                grouped.set(key, {
                    ...s,
                    id: `GROUP_${key}`,
                    isGrouped: true,
                    groupedChildren: [],
                    totalQty: 0,
                    totalGrandTotal: 0,
                });
            }
            const g = grouped.get(key);
            g.groupedChildren.push(s);
            g.totalGrandTotal += Number(s.grandTotal || 0);
            g.totalQty += s.items.reduce((acc: number, i: any) => acc + i.quantity, 0);
        }
        return Array.from(grouped.values());
    }, [filteredDeliveries]);

    const toggleGroup = (groupId: string) => {
        setExpandedGroups(prev => ({ ...prev, [groupId]: !prev[groupId] }));
    };

    const handleExportXMLCoretax = async () => {
        try {
            const { generateCoretaxXML } = await import("@/lib/coretax-xml");
            const xmlContent = generateCoretaxXML(filteredDeliveries, systemSettings);
            const blob = new Blob([xmlContent], { type: 'text/xml' });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Coretax_Export_${format(new Date(), "yyyyMMdd_HHmm")}.xml`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
        } catch (e: any) {
            console.error("XML Export error:", e);
            alert({ title: "Gagal Ekspor", message: "Terjadi kesalahan saat membuat file XML.", type: "danger" });
        }
    };

    const filteredReturns = initialReturns.filter(r => {
        const rDate = new Date(r.date || r.createdAt);
        const matchesMonth = selectedDate ? true : (rDate.getMonth() + 1) === selectedMonth;
        const matchesYear = selectedDate ? true : rDate.getFullYear() === selectedYear;
        const matchesDate = selectedDate ? format(rDate, 'yyyy-MM-dd') === selectedDate : true;
        const matchesSales = salesFilter === "ALL" || (r.delivery?.salesPerson || "").toUpperCase() === salesFilter.toUpperCase();
        const matchesSearch = r.returnNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             (r.delivery?.salesPerson && r.delivery.salesPerson.toLowerCase().includes(searchTerm.toLowerCase())) ||
                             r.delivery?.buyerName.toLowerCase().includes(searchTerm.toLowerCase());
        return matchesMonth && matchesYear && matchesDate && matchesSales && matchesSearch;
    });
    
    const filteredOrders = salesOrders.filter(o => {
        const oDate = new Date(o.date || o.createdAt);
        const bypassDate = searchAllPeriods && debouncedSearch.length >= 2;
        const matchesMonth = bypassDate || selectedDate ? true : (oDate.getMonth() + 1) === selectedMonth;
        const matchesYear = bypassDate || selectedDate ? true : oDate.getFullYear() === selectedYear;
        const matchesDate = bypassDate ? true : (selectedDate ? format(oDate, 'yyyy-MM-dd') === selectedDate : true);
        const matchesSales = salesFilter === "ALL" || (o.salesPerson || "").toUpperCase() === salesFilter.toUpperCase();
        const matchesSearch = o.orderNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             o.buyerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             (o.salesPerson && o.salesPerson.toLowerCase().includes(searchTerm.toLowerCase()));
        return matchesMonth && matchesYear && matchesDate && matchesSales && matchesSearch;
    });

    const handleExport = () => {
        setShowExportModal(true);
    };

    const runExport = (type: "SJ" | "INVOICE" | "PI") => {
        const exportData: any[] = [];
        
        // Filter out any VOIDed transactions explicitly
        const activeDeliveries = filteredDeliveries.filter(d => {
            const isVoided = d.isVoid === true || String(d.isVoid).toLowerCase() === "true";
            return !isVoided;
        });

        const roundNormal = (val: number) => Math.round(val);

        if (type === "SJ") {
            activeDeliveries.forEach(d => {
                const items = d.items || [];
                items.forEach((item: any) => {
                    const qty = Number(item.quantity) || 0;
                    const price = Number(item.salesPrice) || 0;
                    const discLine = Number(item.discount || 0);
                    const taxRate = Number(d.taxRate || 0);

                    const printedPrice = roundNormal(price);
                    const printedTotalBrutto = roundNormal(qty * price);
                    const printedDiscLine = roundNormal(discLine);
                    const itemNettoBeforeTax = (qty * price) - discLine; // DPP
                    
                    let printedTax = 0;
                    if (taxRate === 12) {
                        const dppNilaiLain = itemNettoBeforeTax * (11 / 12);
                        printedTax = roundNormal(dppNilaiLain * 0.12);
                    } else if (taxRate > 0) {
                        printedTax = roundNormal(itemNettoBeforeTax * (taxRate / 100));
                    }
                    
                    const printedNettoTotal = roundNormal(itemNettoBeforeTax + printedTax);

                    exportData.push({
                        'No. Surat Jalan': d.deliveryNumber,
                        'No. Penjualan': d.invoiceNumber || "-",
                        'No. PO Buyer': d.poNumber || "-",
                        'Tanggal': format(new Date(d.createdAt), "yyyy-MM-dd"),
                        'Buyer / Customer': d.buyerName,
                        'Barcode / SKU': item.product?.sku || "-",
                        'Nama Barang': item.product?.name || "-",
                        'Qty': qty,
                        'Satuan': item.uom || item.product?.uom || "-",
                        'Harga Satuan': printedPrice,
                        'Total Harga': printedTotalBrutto,
                        'Potongan Item': printedDiscLine,
                        'Tgl SJ': format(new Date(d.createdAt), "yyyy-MM-dd"),
                        'Gudang': d.warehouse?.name || "-",
                        'Sales Person': d.salesPerson || "-",
                        '': '',
                        'Hasil PPN 11%': printedTax,
                        'Hasil Grand Total Netto': printedNettoTotal,
                        'Status Pembayaran': d.paymentStatus === 'PAID' ? 'PAID / DONE' : 'PENDING'
                    });
                });
            });
            exportToExcel(exportData, `Laporan_Penjualan_SJ_${format(new Date(), "yyyyMMdd")}`, 'Penjualan_SJ');
        } else if (type === "INVOICE") {
            const grouped = new Map<string, {
                invoiceNumber: string;
                deliveryNumbers: string[];
                poNumbers: string[];
                date: Date;
                buyerName: string;
                salesPerson: string;
                paymentStatus: string;
                warehouseName: string;
                taxRate: number;
                items: Map<string, {
                    product: any;
                    quantity: number;
                    salesPrice: number;
                    discount: number;
                    uom: string;
                }>;
            }>();

            activeDeliveries.forEach(d => {
                const key = d.invoiceNumber || d.deliveryNumber;
                
                let invoiceDate = new Date(d.date || d.createdAt);
                if (d.invoiceNumber) {
                    const parts = d.invoiceNumber.split('-');
                    if (parts.length >= 3) {
                        const dateStr = parts[2];
                        if (dateStr.length === 8 && /^\d+$/.test(dateStr)) {
                            const day = parseInt(dateStr.slice(0, 2));
                            const month = parseInt(dateStr.slice(2, 4)) - 1;
                            const year = parseInt(dateStr.slice(4, 8));
                            const parsedDate = new Date(year, month, day);
                            if (!isNaN(parsedDate.getTime())) {
                                invoiceDate = parsedDate;
                            }
                        }
                    }
                }

                if (!grouped.has(key)) {
                    grouped.set(key, {
                        invoiceNumber: d.invoiceNumber || "-",
                        deliveryNumbers: [],
                        poNumbers: [],
                        date: invoiceDate,
                        buyerName: d.buyerName,
                        salesPerson: d.salesPerson || "-",
                        paymentStatus: d.paymentStatus || "PENDING",
                        warehouseName: d.warehouse?.name || "-",
                        taxRate: Number(d.taxRate || 0),
                        items: new Map()
                    });
                }

                const group = grouped.get(key)!;
                if (!group.deliveryNumbers.includes(d.deliveryNumber)) {
                    group.deliveryNumbers.push(d.deliveryNumber);
                }
                if (d.poNumber && !group.poNumbers.includes(d.poNumber)) {
                    group.poNumbers.push(d.poNumber);
                }

                const items = d.items || [];
                items.forEach((item: any) => {
                    const sku = item.product?.sku || "-";
                    const price = Number(item.salesPrice || 0);
                    const itemKey = `${sku}_${price}`;

                    if (!group.items.has(itemKey)) {
                        group.items.set(itemKey, {
                            product: item.product,
                            quantity: 0,
                            salesPrice: price,
                            discount: 0,
                            uom: item.uom || item.product?.uom || "-"
                        });
                    }

                    const groupedItem = group.items.get(itemKey)!;
                    groupedItem.quantity += Number(item.quantity) || 0;
                    groupedItem.discount += Number(item.discount || 0);
                });
            });

            grouped.forEach((group, invNum) => {
                group.items.forEach((item) => {
                    const qty = item.quantity;
                    const price = item.salesPrice;
                    const discLine = item.discount;
                    
                    const printedPrice = roundNormal(price);
                    const printedTotalBrutto = roundNormal(qty * price);
                    const printedDiscLine = roundNormal(discLine);
                    const itemNettoBeforeTax = (qty * price) - discLine; // DPP
                    
                    let printedTax = 0;
                    if (group.taxRate === 12) {
                        const dppNilaiLain = itemNettoBeforeTax * (11 / 12);
                        printedTax = roundNormal(dppNilaiLain * 0.12);
                    } else if (group.taxRate > 0) {
                        printedTax = roundNormal(itemNettoBeforeTax * (group.taxRate / 100));
                    }
                    
                    const printedNettoTotal = roundNormal(itemNettoBeforeTax + printedTax);

                    exportData.push({
                        'No. Penjualan (Invoice)': group.invoiceNumber,
                        'No. Surat Jalan': group.deliveryNumbers.join(", "),
                        'No. PO Buyer': group.poNumbers.join(", ") || "-",
                        'Tanggal Faktur': format(new Date(group.date), "yyyy-MM-dd"),
                        'Buyer / Customer': group.buyerName,
                        'Barcode / SKU': item.product?.sku || "-",
                        'Nama Barang': item.product?.name || "-",
                        'Qty': qty,
                        'Satuan': item.uom,
                        'Harga Satuan': printedPrice,
                        'Total Harga': printedTotalBrutto,
                        'Potongan Item': printedDiscLine,
                        'Gudang': group.warehouseName,
                        'Sales Person': group.salesPerson,
                        '': '',
                        'Hasil PPN 11%': printedTax,
                        'Hasil Grand Total Netto': printedNettoTotal,
                        'Status Pembayaran': group.paymentStatus === 'PAID' ? 'PAID / DONE' : 'PENDING'
                    });
                });
            });

            exportToExcel(exportData, `Laporan_Penjualan_Invoice_${format(new Date(), "yyyyMMdd")}`, 'Penjualan_Invoice');
        } else if (type === "PI") {
            const grouped = new Map<string, {
                orderNumber: string;
                proformaNumber: string;
                deliveryNumbers: string[];
                invoiceNumbers: string[];
                date: Date;
                buyerName: string;
                salesPerson: string;
                paymentStatus: string;
                warehouseName: string;
                taxRate: number;
                items: Map<string, {
                    product: any;
                    quantity: number;
                    salesPrice: number;
                    discount: number;
                    uom: string;
                }>;
            }>();

            activeDeliveries.forEach(d => {
                const orderNum = d.order?.orderNumber || d.order?.proformaNumber || d.invoiceNumber || d.deliveryNumber;
                const key = orderNum;
                
                const orderDate = d.order?.date ? new Date(d.order.date) : new Date(d.createdAt);

                if (!grouped.has(key)) {
                    grouped.set(key, {
                        orderNumber: d.order?.orderNumber || "-",
                        proformaNumber: d.order?.proformaNumber || "-",
                        deliveryNumbers: [],
                        invoiceNumbers: [],
                        date: orderDate,
                        buyerName: d.buyerName,
                        salesPerson: d.salesPerson || "-",
                        paymentStatus: d.paymentStatus || "PENDING",
                        warehouseName: d.warehouse?.name || "-",
                        taxRate: Number(d.taxRate || 0),
                        items: new Map()
                    });
                }

                const group = grouped.get(key)!;
                if (!group.deliveryNumbers.includes(d.deliveryNumber)) {
                    group.deliveryNumbers.push(d.deliveryNumber);
                }
                if (d.invoiceNumber && !group.invoiceNumbers.includes(d.invoiceNumber)) {
                    group.invoiceNumbers.push(d.invoiceNumber);
                }

                const items = d.items || [];
                items.forEach((item: any) => {
                    const sku = item.product?.sku || "-";
                    const price = Number(item.salesPrice || 0);
                    const itemKey = `${sku}_${price}`;

                    if (!group.items.has(itemKey)) {
                        group.items.set(itemKey, {
                            product: item.product,
                            quantity: 0,
                            salesPrice: price,
                            discount: 0,
                            uom: item.uom || item.product?.uom || "-"
                        });
                    }

                    const groupedItem = group.items.get(itemKey)!;
                    groupedItem.quantity += Number(item.quantity) || 0;
                    groupedItem.discount += Number(item.discount || 0);
                });
            });

            grouped.forEach((group, orderNum) => {
                group.items.forEach((item) => {
                    const qty = item.quantity;
                    const price = item.salesPrice;
                    const discLine = item.discount;
                    
                    const printedPrice = roundNormal(price);
                    const printedTotalBrutto = roundNormal(qty * price);
                    const printedDiscLine = roundNormal(discLine);
                    const itemNettoBeforeTax = (qty * price) - discLine; // DPP
                    
                    let printedTax = 0;
                    if (group.taxRate === 12) {
                        const dppNilaiLain = itemNettoBeforeTax * (11 / 12);
                        printedTax = roundNormal(dppNilaiLain * 0.12);
                    } else if (group.taxRate > 0) {
                        printedTax = roundNormal(itemNettoBeforeTax * (group.taxRate / 100));
                    }
                    
                    const printedNettoTotal = roundNormal(itemNettoBeforeTax + printedTax);

                    exportData.push({
                        'No. Proforma / SO (PI)': group.orderNumber || group.proformaNumber,
                        'No. Penjualan (Invoice)': group.invoiceNumbers.join(", ") || "-",
                        'No. Surat Jalan': group.deliveryNumbers.join(", "),
                        'Tanggal PI': format(new Date(group.date), "yyyy-MM-dd"),
                        'Buyer / Customer': group.buyerName,
                        'Barcode / SKU': item.product?.sku || "-",
                        'Nama Barang': item.product?.name || "-",
                        'Qty': qty,
                        'Satuan': item.uom,
                        'Harga Satuan': printedPrice,
                        'Total Harga': printedTotalBrutto,
                        'Potongan Item': printedDiscLine,
                        'Gudang': group.warehouseName,
                        'Sales Person': group.salesPerson,
                        '': '',
                        'Hasil PPN 11%': printedTax,
                        'Hasil Grand Total Netto': printedNettoTotal,
                        'Status Pembayaran': group.paymentStatus === 'PAID' ? 'PAID / DONE' : 'PENDING'
                    });
                });
            });

            exportToExcel(exportData, `Laporan_Penjualan_PI_${format(new Date(), "yyyyMMdd")}`, 'Penjualan_PI');
        }
    };

    const handleExportReturn = async () => {
        try {
            const response = await fetch('/api/reports/sales-return');
            if (!response.ok) throw new Error("Gagal mengambil data retur");
            const rawData = await response.json();
            
            const exportData = rawData.map((item: any) => ({
                'No. Retur': item.salesReturn.returnNumber,
                'Tanggal': format(new Date(item.salesReturn.date), "yyyy-MM-dd"),
                'Buyer': item.salesReturn.delivery?.buyerName || "-",
                'Ref. SJ': item.salesReturn.delivery?.deliveryNumber || "-",
                'SKU': item.product.sku,
                'Nama Barang': item.product.name,
                'Qty Retur': item.quantity,
                'Satuan': item.product.uom || "PCS",
                'Alasan': item.reason || "-",
                'Status': item.salesReturn.status
            }));

            exportToExcel(exportData, `Laporan_Retur_Penjualan_${format(new Date(), "yyyyMMdd")}`, 'Retur_Penjualan');
        } catch (err: any) {
            console.error("Export Return failed:", err);
            await alert({
                title: "Gagal Ekspor",
                message: "Gagal ekspor retur: " + (err.message || "Unknown error"),
                type: "danger"
            });
        }
    };

    const handleExportSO = () => {
        const exportData: any[] = [];
        
        filteredOrders.forEach((o: any) => {
            const items = o.items || [];
            if (items.length === 0) {
                 exportData.push({
                    'No. SO Jual': o.orderNumber,
                    'Tgl SO': format(new Date(o.date || o.createdAt), "yyyy-MM-dd"),
                    'Buyer / Customer': o.buyerName,
                    'Sales Person': o.salesPerson || "-",
                    'Status': o.status === "OPEN" ? "REVISI" : o.status,
                    'Barcode / SKU': "-",
                    'Nama Barang': "-",
                    'Qty Pesan': 0,
                    'Qty Terkirim': 0,
                    'Sisa Belum Kirim': 0,
                    'Satuan': "-",
                    'Harga': 0,
                    'Total': 0
                });
            } else {
                items.forEach((item: any) => {
                    const qty = Number(item.quantity) || 0;
                    const shipped = Number(item.shippedQuantity) || 0;
                    
                    exportData.push({
                        'No. SO Jual': o.orderNumber,
                        'Tgl SO': format(new Date(o.date || o.createdAt), "yyyy-MM-dd"),
                        'Buyer / Customer': o.buyerName,
                        'Sales Person': o.salesPerson || "-",
                        'Status': o.status === "OPEN" ? "REVISI" : o.status,
                        'Barcode / SKU': item.product?.sku || "-",
                        'Nama Barang': item.product?.name || "-",
                        'Qty Pesan': qty,
                        'Qty Terkirim': shipped,
                        'Sisa Belum Kirim': qty - shipped,
                        'Satuan': item.product?.uom || "-",
                        'Harga': Number(item.salesPrice || 0),
                        'Total': qty * Number(item.salesPrice || 0)
                    });
                });
            }
        });

        exportToExcel(exportData, `Laporan_SO_Penjualan_${format(new Date(), "yyyyMMdd")}`, 'SO_Penjualan');
    };

    const handlePreview = () => {
        const data = filteredDeliveries.map(d => ({
            'No. SJ': d.deliveryNumber,
            'No. PO': d.poNumber || "-",
            'Tgl SJ': format(new Date(d.createdAt), "dd/MM/yyyy"),
            'Tanggal': format(new Date(d.createdAt), "dd/MM/yyyy HH:mm"),
            'Kirim Ke': d.recipient,
            'Buyer': d.buyerName,
            'Gudang': d.warehouse.name,
            'Sales Person': d.salesPerson,
            'Qty': d.items.reduce((acc: number, i: any) => acc + i.quantity, 0),
            'Subtotal': Number(d.subtotal),
            'Discount': Number(d.totalDiscount),
            'Total': Number(d.subtotal) - Number(d.totalDiscount)
        }));
        setPreviewData(data);
        setPreviewTitle("Riwayat Pengiriman (Sales SJ)");
        setShowPreview(true);
    };

    return (
        <>
            <div className="space-y-6 animate-fade-up">
            {/* Header Section */}
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 px-1 hide-print">
                <div className="space-y-1">
                    <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight uppercase">Sales Operations</h1>
                    <div className="flex items-center gap-2 text-slate-500 text-[9px] md:text-xs font-bold uppercase tracking-widest opacity-80">
                        <span>PI (Draft)</span>
                        <ChevronRight className="h-3 w-3" />
                        <span>SO (Confirm)</span>
                        <ChevronRight className="h-3 w-3" />
                        <span className="text-primary">SJ (Shipment)</span>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
                    <div className="flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm w-full sm:w-auto">
                        <button
                            onClick={() => setActiveTab("SJ")}
                            className={cn(
                                "flex-1 sm:flex-none px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all",
                                activeTab === "SJ" ? "bg-primary text-white shadow-md shadow-primary/20" : "text-slate-500 hover:bg-slate-50"
                            )}
                        >
                            Riwayat Penjualan
                        </button>
                        <button
                            onClick={() => setActiveTab("RETURNS")}
                            className={cn(
                                "flex-1 sm:flex-none px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all",
                                activeTab === "RETURNS" ? "bg-rose-600 text-white shadow-md shadow-rose-200" : "text-slate-500 hover:bg-slate-50"
                            )}
                        >
                            Retur Pelanggan
                        </button>
                        <button
                            onClick={() => setActiveTab("PO")}
                            className={cn(
                                "flex-1 sm:flex-none px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all",
                                activeTab === "PO" ? "bg-indigo-600 text-white shadow-md shadow-indigo-200" : "text-slate-500 hover:bg-slate-50"
                            )}
                        >
                            Proforma & SO
                        </button>
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                        {activeTab !== "SJ" && (
                            <button
                                onClick={activeTab === "RETURNS" ? () => setShowReturnModal(true) : () => setShowManualModal(true)}
                                className={cn(
                                    "flex-1 sm:flex-none px-8 py-3 rounded-2xl flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95 font-black text-[10px] uppercase tracking-widest",
                                    activeTab === "RETURNS" ? "bg-rose-600 text-white shadow-rose-200" :
                                    "bg-indigo-600 text-white shadow-indigo-200"
                                )}
                            >
                                <Plus className="h-4 w-4" />
                                <span>{activeTab === "RETURNS" ? "Input Retur" : "Buat PI / SO"}</span>
                            </button>
                        )}
                        <div className="flex gap-2">
                           <button onClick={handlePreview} className="p-3 bg-white border border-slate-200 rounded-2xl hover:border-primary hover:text-primary transition-all shadow-sm group" title="Preview Report">
                               <Eye className="h-5 w-5 text-slate-400 group-hover:text-primary" />
                           </button>
                           <button onClick={() => { if (activeTab === "SJ") handleExport(); else if (activeTab === "RETURNS") handleExportReturn(); else handleExportSO(); }} className="p-3 bg-white border border-slate-200 rounded-2xl hover:border-emerald-500 hover:text-emerald-500 transition-all shadow-sm group" title="Export Excel">
                               <Download className="h-5 w-5 text-slate-400 group-hover:text-emerald-500" />
                           </button>
                        </div>
                    </div>
                </div>
            </div>

            <div className="hide-print">
                <DashboardStats month={selectedMonth} year={selectedYear} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-[1400px]">
                {/* BC Performance Card */}
                {(isAdmin || bcStats.sjCount > 0) && (
                    <div onClick={() => setSalesFilter(salesFilter === "BC" ? "ALL" : "BC")} className={`bg-white border ${salesFilter === "BC" ? "border-indigo-500 ring-2 ring-indigo-500/20 shadow-lg" : "border-slate-200"} rounded-[2rem] p-6 md:p-8 relative overflow-hidden group hover:shadow-xl hover:shadow-indigo-500/5 transition-all duration-300 cursor-pointer`}>
                        <div className="absolute -right-12 -top-12 h-48 w-48 bg-indigo-50 rounded-full blur-3xl transition-transform group-hover:scale-110 opacity-60" />
                        
                        <div className="relative z-10">
                            <div className="flex justify-between items-start mb-6">
                                <div className="flex items-center gap-4">
                                    <div className="bg-indigo-50 text-indigo-600 p-3.5 rounded-[1.5rem] shadow-sm border border-indigo-100/50 group-hover:scale-110 transition-transform duration-300">
                                        <TrendingUp className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">Performance: BC</h3>
                                        <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-400 mt-1">Enterprise Sales Lead</p>
                                    </div>
                                </div>
                                <div className="bg-indigo-50 text-indigo-700 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border border-indigo-100 shadow-sm hidden sm:block">Lead Active</div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="p-4 bg-slate-50/50 backdrop-blur-sm border border-slate-100 rounded-2xl group-hover:border-indigo-100 transition-colors">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Total Delivery</p>
                                    <p className="text-2xl font-black text-indigo-600 tracking-tighter">{bcStats.sjCount}</p>
                                </div>
                                <div className="p-4 bg-slate-50/50 backdrop-blur-sm border border-slate-100 rounded-2xl group-hover:border-indigo-100 transition-colors">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Total Quantity</p>
                                    <p className="text-2xl font-black text-indigo-600 tracking-tighter">{bcStats.totalQty}</p>
                                </div>
                            </div>

                            <div className="mt-6 pt-5 border-t border-slate-100">
                                <div className="flex items-center justify-between mb-4">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Recent Shipments</span>
                                    <div className="h-1 w-8 bg-indigo-200 rounded-full" />
                                </div>
                                {bcStats.recentDeliveries.length > 0 ? (
                                    <div className="space-y-2">
                                        {bcStats.recentDeliveries.map((delivery, idx) => (
                                            <div key={idx} className="flex justify-between items-center text-xs p-3 bg-white border border-slate-100 rounded-xl hover:shadow-md hover:border-indigo-100 transition-all cursor-default">
                                                <div className="min-w-0">
                                                    <p className="font-black text-slate-800 text-[12px] tracking-tight">{delivery.deliveryNumber}</p>
                                                    <p className="text-[10px] font-bold text-slate-400 truncate mt-0.5">{delivery.buyerName}</p>
                                                </div>
                                                <div className="text-right shrink-0 ml-4">
                                                    <p className="font-black text-indigo-600 text-[12px]">{delivery.items.reduce((s: number, i: any) => s + i.quantity, 0)} <span className="text-[9px] uppercase">Pcs</span></p>
                                                    <p className="text-[9px] font-bold text-slate-400 mt-0.5">{isClient ? format(new Date(delivery.createdAt), "dd MMM") : "..."}</p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="py-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                        <p className="text-[10px] font-black text-slate-400 italic uppercase tracking-widest">Belum ada pengiriman</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* PF Performance Card */}
                {(isAdmin || pfStats.sjCount > 0) && (
                    <div onClick={() => setSalesFilter(salesFilter === "PF" ? "ALL" : "PF")} className={`bg-white border ${salesFilter === "PF" ? "border-amber-500 ring-2 ring-amber-500/20 shadow-lg" : "border-slate-200"} rounded-[2rem] p-6 md:p-8 relative overflow-hidden group hover:shadow-xl hover:shadow-amber-500/5 transition-all duration-300 cursor-pointer`}>
                        <div className="absolute -right-12 -top-12 h-48 w-48 bg-amber-50 rounded-full blur-3xl transition-transform group-hover:scale-110 opacity-60" />
                        
                        <div className="relative z-10">
                            <div className="flex justify-between items-start mb-6">
                                <div className="flex items-center gap-4">
                                    <div className="bg-amber-50 text-amber-600 p-3.5 rounded-[1.5rem] shadow-sm border border-amber-100/50 group-hover:scale-110 transition-transform duration-300">
                                        <Users className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">Performance: PF</h3>
                                        <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-400 mt-1">Direct Sales Channel</p>
                                    </div>
                                </div>
                                <div className="bg-amber-50 text-amber-700 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border border-amber-100 shadow-sm hidden sm:block">Lead Active</div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="p-4 bg-slate-50/50 backdrop-blur-sm border border-slate-100 rounded-2xl group-hover:border-amber-100 transition-colors">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Total Delivery</p>
                                    <p className="text-2xl font-black text-amber-600 tracking-tighter">{pfStats.sjCount}</p>
                                </div>
                                <div className="p-4 bg-slate-50/50 backdrop-blur-sm border border-slate-100 rounded-2xl group-hover:border-amber-100 transition-colors">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Total Quantity</p>
                                    <p className="text-2xl font-black text-amber-600 tracking-tighter">{pfStats.totalQty}</p>
                                </div>
                            </div>

                            <div className="mt-6 pt-5 border-t border-slate-100">
                                <div className="flex items-center justify-between mb-4">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Recent Shipments</span>
                                    <div className="h-1 w-8 bg-amber-200 rounded-full" />
                                </div>
                                {pfStats.recentDeliveries.length > 0 ? (
                                    <div className="space-y-2">
                                        {pfStats.recentDeliveries.map((delivery, idx) => (
                                            <div key={idx} className="flex justify-between items-center text-xs p-3 bg-white border border-slate-100 rounded-xl hover:shadow-md hover:border-amber-100 transition-all cursor-default">
                                                <div className="min-w-0">
                                                    <p className="font-black text-slate-800 text-[12px] tracking-tight">{delivery.deliveryNumber}</p>
                                                    <p className="text-[10px] font-bold text-slate-400 truncate mt-0.5">{delivery.buyerName}</p>
                                                </div>
                                                <div className="text-right shrink-0 ml-4">
                                                    <p className="font-black text-amber-600 text-[12px]">{delivery.items.reduce((s: number, i: any) => s + i.quantity, 0)} <span className="text-[9px] uppercase">Pcs</span></p>
                                                    <p className="text-[9px] font-bold text-slate-400 mt-0.5">{isClient ? format(new Date(delivery.createdAt), "dd MMM") : "..."}</p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="py-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                        <p className="text-[10px] font-black text-slate-400 italic uppercase tracking-widest">Belum ada pengiriman</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* OWEN Performance Card */}
                {(isAdmin || owenStats.sjCount > 0) && (
                    <div onClick={() => setSalesFilter(salesFilter === "OWEN" ? "ALL" : "OWEN")} className={`bg-white border ${salesFilter === "OWEN" ? "border-emerald-500 ring-2 ring-emerald-500/20 shadow-lg" : "border-slate-200"} rounded-[2rem] p-6 md:p-8 relative overflow-hidden group hover:shadow-xl hover:shadow-emerald-500/5 transition-all duration-300 cursor-pointer`}>
                        <div className="absolute -right-12 -top-12 h-48 w-48 bg-emerald-50 rounded-full blur-3xl transition-transform group-hover:scale-110 opacity-60" />
                        
                        <div className="relative z-10">
                            <div className="flex justify-between items-start mb-6">
                                <div className="flex items-center gap-4">
                                    <div className="bg-emerald-50 text-emerald-600 p-3.5 rounded-[1.5rem] shadow-sm border border-emerald-100/50 group-hover:scale-110 transition-transform duration-300">
                                        <Users className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">Performance: OWEN</h3>
                                        <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-400 mt-1">Sales Channel</p>
                                    </div>
                                </div>
                                <div className="bg-emerald-50 text-emerald-700 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border border-emerald-100 shadow-sm hidden sm:block">Active</div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="p-4 bg-slate-50/50 backdrop-blur-sm border border-slate-100 rounded-2xl group-hover:border-emerald-100 transition-colors">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Total Delivery</p>
                                    <p className="text-2xl font-black text-emerald-600 tracking-tighter">{owenStats.sjCount}</p>
                                </div>
                                <div className="p-4 bg-slate-50/50 backdrop-blur-sm border border-slate-100 rounded-2xl group-hover:border-emerald-100 transition-colors">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Total Quantity</p>
                                    <p className="text-2xl font-black text-emerald-600 tracking-tighter">{owenStats.totalQty}</p>
                                </div>
                            </div>

                            <div className="mt-6 pt-5 border-t border-slate-100">
                                <div className="flex items-center justify-between mb-4">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Recent Shipments</span>
                                    <div className="h-1 w-8 bg-emerald-200 rounded-full" />
                                </div>
                                {owenStats.recentDeliveries.length > 0 ? (
                                    <div className="space-y-2">
                                        {owenStats.recentDeliveries.map((delivery, idx) => (
                                            <div key={idx} className="flex justify-between items-center text-xs p-3 bg-white border border-slate-100 rounded-xl hover:shadow-md hover:border-emerald-100 transition-all cursor-default">
                                                <div className="min-w-0">
                                                    <p className="font-black text-slate-800 text-[12px] tracking-tight">{delivery.deliveryNumber}</p>
                                                    <p className="text-[10px] font-bold text-slate-400 truncate mt-0.5">{delivery.buyerName}</p>
                                                </div>
                                                <div className="text-right shrink-0 ml-4">
                                                    <p className="font-black text-emerald-600 text-[12px]">{delivery.items.reduce((s: number, i: any) => s + i.quantity, 0)} <span className="text-[9px] uppercase">Pcs</span></p>
                                                    <p className="text-[9px] font-bold text-slate-400 mt-0.5">{isClient ? format(new Date(delivery.createdAt), "dd MMM") : "..."}</p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="py-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                        <p className="text-[10px] font-black text-slate-400 italic uppercase tracking-widest">Belum ada pengiriman</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <div className="stats-grid">
                <div className="erp-card p-5">
                    <div className="flex justify-between items-center">
                        <p className="erp-label">Total Penjualan</p>
                        <BarChart3 className="h-4 w-4 text-primary opacity-20" />
                    </div>
                    <h3 className="text-3xl font-black mt-1 text-primary">{deliveriesForSelectedMonth.length}</h3>
                </div>
                <div className="erp-card p-5">
                    <div className="flex justify-between items-center">
                        <p className="erp-label">Terbit Hari Ini</p>
                        <Clock className="h-4 w-4 text-primary opacity-20" />
                    </div>
                    <h3 className="text-3xl font-black mt-1 text-emerald-600">
                        {isClient ? initialDeliveries.filter(d => new Date(d.createdAt).toDateString() === new Date().toDateString()).length : "0"}
                    </h3>
                </div>
                <div className="erp-card p-5">
                    <div className="flex justify-between items-center">
                        <p className="erp-label">PI Penjualan (Draft)</p>
                        <FileText className="h-4 w-4 text-amber-600 opacity-20" />
                    </div>
                    <h3 className="text-3xl font-black mt-1 text-amber-600">
                        {isClient ? salesOrders.filter(o => {
                            const oDate = new Date(o.date);
                            return (oDate.getMonth() + 1) === selectedMonth && oDate.getFullYear() === selectedYear && o.status === "DRAFT";
                        }).length : "0"}
                    </h3>
                </div>
                <div className="erp-card p-5">
                    <div className="flex justify-between items-center">
                        <p className="erp-label">SO Penjualan (Confirm)</p>
                        <FileText className="h-4 w-4 text-indigo-600 opacity-20" />
                    </div>
                    <h3 className="text-3xl font-black mt-1 text-indigo-600">
                        {isClient ? salesOrders.filter(o => {
                            const oDate = new Date(o.date);
                            return (oDate.getMonth() + 1) === selectedMonth && oDate.getFullYear() === selectedYear && o.status === "CONFIRMED";
                        }).length : "0"}
                    </h3>
                </div>
            </div>

            <div className="table-container">
                <div className="p-6 border-b flex flex-col md:flex-row justify-between items-start md:items-center gap-6 bg-white">
                    <div className="flex items-center gap-8 overflow-x-auto whitespace-nowrap w-full md:w-auto custom-scrollbar pb-2 md:pb-0">
                        <button
                            onClick={() => setActiveTab("SJ")}
                            className={cn(
                                "text-sm font-black uppercase tracking-widest transition-all border-b-4 pb-3 shrink-0",
                                activeTab === "SJ" ? "text-primary border-primary" : "text-slate-300 border-transparent hover:text-slate-400"
                            )}
                        >
                            Riwayat Penjualan
                        </button>
                        <button
                            onClick={() => setActiveTab("RETURNS")}
                            className={cn(
                                "text-sm font-black uppercase tracking-widest transition-all border-b-4 pb-3 shrink-0",
                                activeTab === "RETURNS" ? "text-rose-600 border-rose-600" : "text-slate-300 border-transparent hover:text-slate-400"
                            )}
                        >
                            Retur Penjualan
                        </button>
                        <button
                            onClick={() => setActiveTab("PO")}
                            className={cn(
                                "text-sm font-black uppercase tracking-widest transition-all border-b-4 pb-3 shrink-0",
                                activeTab === "PO" ? "text-indigo-600 border-indigo-600" : "text-slate-300 border-transparent hover:text-slate-400"
                            )}
                        >
                            Proforma & SO
                        </button>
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
                                className="w-full md:w-40 px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-2xl text-xs font-black uppercase tracking-widest focus:outline-none focus:border-primary transition-all"
                            >
                                {["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m, i) => (
                                    <option key={m} value={i + 1}>{m}</option>
                                ))}
                            </select>
                            <select 
                                value={selectedYear}
                                onChange={(e) => setSelectedYear(Number(e.target.value))}
                                className="w-full md:w-28 px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-2xl text-xs font-black uppercase tracking-widest focus:outline-none focus:border-primary transition-all"
                            >
                                {[2024, 2025, 2026].map(y => (
                                    <option key={y} value={y}>{y}</option>
                                ))}
                            </select>
                            <select 
                                value={salesFilter}
                                onChange={(e) => setSalesFilter(e.target.value)}
                                className="w-full md:w-36 px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-2xl text-xs font-black uppercase tracking-widest focus:outline-none focus:border-primary transition-all text-slate-700"
                            >
                                <option value="ALL">Semua Sales</option>
                                <option value="BC">Sales BC</option>
                                <option value="PF">Sales PF</option>
                                <option value="OWEN">Sales OWEN</option>
                            </select>
                        </div>
                        <div className="flex items-center gap-2 w-full md:w-auto">
                            <div className="relative w-full md:w-72 group">
                                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-primary transition-colors" />
                                <input
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    placeholder={searchAllPeriods ? "Cari di semua bulan (min 2 huruf)..." : "Cari No. SJ / Buyer / Penerima..."}
                                    className="w-full pl-11 pr-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-2xl text-sm font-bold focus:outline-none focus:border-primary focus:bg-white transition-all ring-primary/5 focus:ring-4"
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setSearchAllPeriods(v => !v)}
                                title="Aktifkan untuk mencari transaksi lintas semua bulan"
                                className={cn(
                                    "px-3 py-3 rounded-2xl text-[10px] font-black uppercase tracking-wider border-2 transition-all shrink-0",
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

                <div className="table-responsive">
                    {activeTab === "SJ" ? (
                        <table className="table-erp table-to-cards min-w-full md:min-w-[1000px]">
                            <thead className="hidden md:table-header-group">
                                <tr>
                                    <th className="w-48">No. Penjualan</th>
                                    <th className="w-60">Buyer / Penerima</th>
                                    <th>Alamat</th>
                                    <th className="w-36">Gudang</th>
                                    <th className="text-right w-32">Qty</th>
                                    <th className="text-right w-36">Total Jual</th>
                                    <th className="text-right w-40">Tanggal</th>
                                    <th className="text-center w-32">Status</th>
                                    <th className="text-center w-32">Aksi</th>
                                </tr>
                            </thead>
                            <tbody>
                                {Array.isArray(groupedDeliveries) && groupedDeliveries.slice(0, sjLimit).map((group: any) => (
                                    <Fragment key={group.id}>
                                        <tr 
                                            onClick={() => toggleGroup(group.id)}
                                            className={cn(
                                                "hover:bg-slate-50/50 transition-colors cursor-pointer",
                                                group.isVoid && "bg-slate-50/80 opacity-60"
                                            )}
                                        >
                                            <td data-label="No. Penjualan" className="font-mono text-primary font-bold md:pl-6">
                                                <div className="flex items-center gap-2">
                                                    <ChevronRight className={cn("h-4 w-4 transition-transform text-slate-400", expandedGroups[group.id] && "rotate-90")} />
                                                    <span className={cn(group.isVoid && "line-through text-slate-400")}>{group.invoiceNumber || group.deliveryNumber}</span>
                                                    {group.groupedChildren.length > 1 && (
                                                        <span className="bg-blue-100 text-blue-700 text-[10px] px-1.5 py-0.5 rounded-md font-black">{group.groupedChildren.length} SJ</span>
                                                    )}
                                                    {group.isVoid && (
                                                        <span className="bg-rose-100 text-rose-600 text-[8px] px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter">BATAL</span>
                                                    )}
                                                </div>
                                                {(() => {
                                                    const piNum = group.order?.proformaNumber || (group.order?.orderNumber?.startsWith("KB-PI-") ? group.order.orderNumber : null);
                                                    if (piNum) {
                                                        return (
                                                            <div className="text-[10px] text-slate-400 font-bold uppercase mt-0.5 ml-6">
                                                                PI: {piNum}
                                                            </div>
                                                        );
                                                    }
                                                    return null;
                                                })()}
                                            </td>
                                            <td data-label="Buyer">
                                                <div className="font-black text-slate-900">{group.buyerName}</div>
                                                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-tighter truncate max-w-[200px]">
                                                    {group.recipient?.split(',')[0]}
                                                </div>
                                            </td>
                                            <td data-label="Alamat" className="text-xs text-slate-500 leading-relaxed max-w-xs md:truncate">
                                                {group.recipient}
                                            </td>
                                            <td data-label="Gudang">
                                                <span className="bg-slate-100 px-2 py-1 rounded text-[10px] font-black uppercase text-slate-600">
                                                    {group.groupedChildren.length > 1 ? "MULTIPLE" : (group.warehouse?.name || '-')}
                                                </span>
                                            </td>
                                            <td data-label="Qty" className="text-right font-bold text-slate-900 md:pr-6">
                                                {group.totalQty} <span className="text-[10px] text-slate-400">Pcs</span>
                                            </td>
                                            <td data-label="Total Jual" className="text-right font-black text-blue-600 md:pr-6 tabular-nums">
                                                {formatCurrency(group.totalGrandTotal)}
                                            </td>
                                            <td data-label="Tanggal" className="text-right text-xs text-slate-500 md:pr-6">
                                                {isClient ? format(new Date(group.createdAt), "dd/MM/yyyy HH:mm") : "..."}
                                            </td>
                                            <td data-label="Status" className="text-center">
                                                <span className={cn(
                                                    "px-3 py-1 text-[10px] font-black rounded-lg border uppercase tracking-widest inline-block",
                                                    group.paymentStatus === "PAID" ? "bg-emerald-50 text-emerald-700 border-emerald-100" :
                                                    group.paymentStatus === "PARTIAL" ? "bg-amber-50 text-amber-700 border-amber-100" :
                                                    "bg-slate-50 text-slate-500 border-slate-100"
                                                )}>
                                                    {group.paymentStatus || 'PENDING'}
                                                </span>
                                            </td>
                                            <td data-label="Aksi" className="md:pr-6" onClick={(e) => e.stopPropagation()}>
                                                <div className="flex items-center justify-end md:justify-center gap-1">
                                                    <Link href={`/sales/print/${group.id}`} className="p-2.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-xl transition-all" title="Cetak Faktur (Invoice)">
                                                        <Printer className="h-4 w-4" />
                                                    </Link>
                                                    {!group.isVoid && (
                                                        <button onClick={() => handleVoid(group.id)} className="p-2.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all" title="Batalkan Faktur">
                                                            <XCircle className="h-4 w-4" />
                                                        </button>
                                                    )}
                                                    {group.isVoid && (
                                                        <button onClick={() => handleDeleteDelivery(group.id)} className="p-2.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all" title="Hapus Faktur Void Secara Permanen">
                                                            <Trash2 className="h-4 w-4" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                        {expandedGroups[group.id] && group.groupedChildren.map((d: any) => (
                                            <tr 
                                                key={d.id} 
                                                className={cn(
                                                    "bg-slate-50/50 hover:bg-slate-100/50 transition-colors border-l-4 border-l-indigo-200",
                                                    d.isVoid && "bg-slate-50/80 opacity-60"
                                                )}
                                            >
                                                <td data-label="No. Penjualan" className="font-mono text-indigo-700 font-bold md:pl-10">
                                                    <div className="flex items-center gap-2">
                                                        <Truck className="h-3 w-3 text-indigo-400" />
                                                        <span className={cn(d.isVoid && "line-through text-slate-400")}>{d.deliveryNumber}</span>
                                                        {d.isVoid && (
                                                            <span className="bg-rose-100 text-rose-600 text-[8px] px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter">BATAL</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td data-label="Buyer" className="opacity-70">
                                                    <div className="font-black text-slate-900">{d.buyerName}</div>
                                                </td>
                                                <td data-label="Alamat" className="opacity-70 text-xs text-slate-500 leading-relaxed max-w-xs md:truncate">
                                                    {d.recipient}
                                                </td>
                                                <td data-label="Gudang">
                                                    <span className="bg-slate-200 px-2 py-1 rounded text-[10px] font-black uppercase text-slate-600">
                                                        {d.warehouse?.name}
                                                    </span>
                                                </td>
                                                <td data-label="Qty" className="text-right font-bold text-slate-900 md:pr-6">
                                                    {d.items.reduce((acc: number, i: any) => acc + i.quantity, 0)} <span className="text-[10px] text-slate-400">Pcs</span>
                                                </td>
                                                <td data-label="Total Jual" className="text-right font-black text-indigo-600 md:pr-6 tabular-nums">
                                                    {formatCurrency(d.grandTotal)}
                                                </td>
                                                <td data-label="Tanggal" className="text-right text-xs text-slate-500 md:pr-6">
                                                    {isClient ? format(new Date(d.createdAt), "dd/MM/yyyy HH:mm") : "..."}
                                                </td>
                                                <td data-label="Status" className="text-center opacity-0">
                                                    {/* Hide status */}
                                                </td>
                                                <td data-label="Aksi" className="md:pr-6">
                                                    <div className="flex items-center justify-end md:justify-center gap-1">
                                                        <Link href={`/sales/print/sj/${d.id}`} className="p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all" title="Cetak Surat Jalan">
                                                            <FileText className="h-4 w-4" />
                                                        </Link>
                                                        {!d.isVoid && (
                                                            <button onClick={() => { setEditData(d); setShowSalesModal(true); }} className="p-2.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-all" title="Edit Surat Jalan">
                                                                <Edit2 className="h-4 w-4" />
                                                            </button>
                                                        )}
                                                        {d.isVoid && (
                                                            <div className="flex items-center gap-1">
                                                                <div className="px-3 py-1 bg-slate-100 text-slate-400 text-[8px] font-black italic rounded-lg" title={d.voidReason}>
                                                                    VOIDED
                                                                </div>
                                                                <button onClick={() => handleDeleteDelivery(d.id)} className="p-2.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all" title="Hapus Permanen">
                                                                    <Trash2 className="h-4 w-4" />
                                                                </button>
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    ) : activeTab === "RETURNS" ? (
                        <table className="table-erp table-to-cards min-w-full md:min-w-[1000px]">
                            <thead className="hidden md:table-header-group">
                                <tr>
                                    <th className="w-40">No. Retur</th>
                                    <th className="w-48">No. SJ Terkait</th>
                                    <th>Buyer</th>
                                    <th className="text-right w-40">Total Retur</th>
                                    <th className="text-center w-32">Status</th>
                                    <th className="text-center w-24">Aksi</th>
                                </tr>
                            </thead>
                            <tbody>
                                {Array.isArray(filteredReturns) && filteredReturns.map((r: any) => (
                                    <tr key={r.id}>
                                        <td data-label="No. Retur" className="font-mono text-rose-700 font-bold md:pl-6">{r.returnNumber}</td>
                                        <td data-label="No. SJ" className="font-mono text-slate-500">{r.delivery.deliveryNumber}</td>
                                        <td data-label="Buyer" className="font-bold">{r.delivery.buyerName}</td>
                                        <td data-label="Total" className="text-right font-black text-rose-600 md:pr-6">
                                            {r.items.reduce((acc: number, item: any) => acc + item.quantity, 0)} <span className="text-[10px] text-slate-400">Pcs</span>
                                        </td>
                                        <td data-label="Status" className="text-center">
                                            {r.status === "PENDING" ? (
                                                <span className="px-3 py-1 bg-amber-100 text-amber-700 text-[10px] font-black rounded-full border border-amber-200">PENDING</span>
                                            ) : (
                                                <span className="px-3 py-1 bg-emerald-100 text-emerald-700 text-[10px] font-black rounded-full border border-emerald-200">VERIFIED</span>
                                            )}
                                        </td>
                                         <td data-label="Aksi" className="md:pr-6">
                                            <div className="flex items-center justify-end md:justify-center gap-1">
                                                <Link href={`/sales/return/print/${r.id}`} className="p-2.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all" title="Cetak Retur">
                                                    <Eye className="h-4 w-4" />
                                                </Link>
                                                <button onClick={() => { setEditData(r); setShowReturnModal(true); }} className="p-2.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-all" disabled={r.status !== "PENDING"}>
                                                    <Edit2 className="h-4 w-4" />
                                                </button>
                                                <button onClick={() => handleDeleteReturn(r.id)} className="p-2.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all">
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <table className="table-erp table-to-cards min-w-full md:min-w-[1000px]">
                            <thead className="hidden md:table-header-group">
                                <tr>
                                    <th className="w-48">No. Proforma / SO</th>
                                    <th>Buyer / Customer</th>
                                    <th className="w-40">Status</th>
                                    <th className="text-right w-40">Outstanding / Total</th>
                                    <th className="text-right w-40">Tgl SO</th>
                                    <th className="text-center w-32">Aksi</th>
                                </tr>
                            </thead>
                            <tbody>
                                {Array.isArray(filteredOrders) && filteredOrders.slice(0, poLimit).map((o: any) => (
                                    <tr key={o.id}>
                                        <td data-label="No. SO" className="font-mono text-indigo-700 font-bold md:pl-6">
                                            {o.orderNumber}
                                            {o.revision > 0 && (
                                                <span className="ml-2 text-[10px] text-amber-600 font-black italic bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">
                                                    R{o.revision}
                                                </span>
                                            )}
                                        </td>
                                        <td data-label="Buyer" className="font-bold">{o.buyerName}</td>
                                        <td data-label="Status" className="text-center md:text-left">
                                            <span className={cn(
                                                "px-3 py-1 text-[10px] font-black rounded-full border",
                                                o.status === "DRAFT" ? "bg-slate-100 text-slate-600 border-slate-200" :
                                                o.status === "CONFIRMED" ? "bg-blue-100 text-blue-700 border-blue-200" :
                                                (o.status === "OPEN" || o.status === "REVISI") ? "bg-amber-100 text-amber-700 border-amber-200" :
                                                "bg-emerald-100 text-emerald-700 border-emerald-200"
                                            )}>
                                                {o.status === "OPEN" ? "REVISI" : o.status}
                                            </span>
                                        </td>
                                        <td data-label="Total Qty" className="text-right font-black text-slate-900 md:pr-6">
                                            {(() => {
                                                const total = o.items?.reduce((acc: number, item: any) => acc + (Number(item.quantity) || 0), 0) || 0;
                                                const shipped = o.items?.reduce((acc: number, item: any) => acc + (Number(item.shippedQuantity) || 0), 0) || 0;
                                                const remaining = total - shipped;
                                                
                                                if (shipped > 0) {
                                                    return (
                                                        <div className="flex flex-col items-end">
                                                            <span className={cn(remaining > 0 ? "text-indigo-600" : "text-slate-400")}>
                                                                {remaining.toLocaleString('id-ID')} <span className="text-[10px]">Sisa</span>
                                                            </span>
                                                            <span className="text-[9px] text-slate-400 font-bold uppercase tracking-tighter">
                                                                dari {total.toLocaleString('id-ID')} Pcs
                                                            </span>
                                                        </div>
                                                    );
                                                }
                                                return <span>{total.toLocaleString('id-ID')} <span className="text-[10px] text-slate-400">Pcs</span></span>;
                                            })()}
                                        </td>
                                        <td data-label="Tanggal" className="text-right text-xs text-slate-500 md:pr-6">
                                            {isClient ? format(new Date(o.date), "dd/MM/yyyy") : "..."}
                                        </td>
                                        <td data-label="Aksi" className="md:pr-6">
                                            <div className="flex items-center justify-end md:justify-center gap-1">
                                                <Link href={`/sales/order/print/${o.id}`} className="p-2.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-xl transition-all" title="Cetak PI/SO">
                                                    <FileText className="h-4 w-4" />
                                                </Link>
                                                <Link href={`/sales/order/view/${o.id}`} className="p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all" title="Lihat Detail">
                                                    <Eye className="h-4 w-4" />
                                                </Link>
                                                <button onClick={() => { setEditData(o); setShowManualModal(true); }} className="p-2.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-all" title="Edit Order">
                                                    <Edit2 className="h-4 w-4" />
                                                </button>
                                                {(isAdmin || ["SALES", "WAREHOUSE", "PURCHASE"].includes(userRole)) && (
                                                    <button onClick={() => handleDeleteOrder(o.id)} className="p-2.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all" title="Hapus Order">
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
                {activeTab === "SJ" && groupedDeliveries.length > sjLimit && (
                    <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[11px] font-bold text-slate-500">
                            Menampilkan {Math.min(sjLimit, groupedDeliveries.length)} dari {groupedDeliveries.length} faktur penjualan
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setSjLimit(l => l + 50)}
                                className="px-4 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-black text-slate-700 transition-all"
                            >
                                Tampilkan +50
                            </button>
                            <button
                                type="button"
                                onClick={() => setSjLimit(groupedDeliveries.length)}
                                className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-black text-white transition-all"
                            >
                                Tampilkan Semua ({groupedDeliveries.length})
                            </button>
                        </div>
                    </div>
                )}
                {activeTab === "PO" && filteredOrders.length > poLimit && (
                    <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[11px] font-bold text-slate-500">
                            Menampilkan {Math.min(poLimit, filteredOrders.length)} dari {filteredOrders.length} PI / SO
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setPoLimit(l => l + 50)}
                                className="px-4 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-black text-slate-700 transition-all"
                            >
                                Tampilkan +50
                            </button>
                            <button
                                type="button"
                                onClick={() => setPoLimit(filteredOrders.length)}
                                className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-black text-white transition-all"
                            >
                                Tampilkan Semua ({filteredOrders.length})
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
            {/* Modals outside animation container to escape stacking context */}
            {showSalesModal && (
                <SalesModal
                    products={products}
                    warehouses={warehouses}
                    customers={customers}
                    orders={salesOrders}
                    initialData={editData}
                    onClose={() => {
                        setShowSalesModal(false);
                        setEditData(null);
                    }}
                />
            )}

            {showReturnModal && (
                <SalesReturnModal
                    deliveries={deliveries}
                    initialData={editData}
                    onClose={() => {
                        setShowReturnModal(false);
                        setEditData(null);
                    }}
                />
            )}

            {showManualModal && (
                <SalesOrderModal
                    products={products}
                    customers={customers}
                    warehouses={warehouses}
                    initialData={editData}
                    onClose={() => {
                        setShowManualModal(false);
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

            {showExportModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
                    <div className="bg-white rounded-[2.5rem] p-8 max-w-md w-full shadow-2xl border border-slate-100 flex flex-col gap-6 animate-zoom-in">
                        <div className="flex justify-between items-start">
                            <div>
                                <h3 className="text-xl font-black text-slate-900 tracking-tight">Ekspor Penjualan</h3>
                                <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-400 mt-1">Pilih Format Laporan Excel</p>
                            </div>
                            <button 
                                onClick={() => setShowExportModal(false)}
                                className="p-2 hover:bg-slate-50 rounded-xl transition-colors text-slate-400 hover:text-slate-600"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>

                        <div className="flex flex-col gap-3">
                            <label className={cn(
                                "p-4 border rounded-2xl cursor-pointer transition-all flex gap-4 items-start select-none",
                                exportType === "INVOICE" ? "border-indigo-600 bg-indigo-50/20 shadow-sm" : "border-slate-200 hover:border-indigo-200"
                            )}>
                                <input 
                                    type="radio" 
                                    name="exportType" 
                                    value="INVOICE" 
                                    checked={exportType === "INVOICE"}
                                    onChange={() => setExportType("INVOICE")}
                                    className="mt-1 accent-indigo-600" 
                                />
                                <div>
                                    <div className="text-xs font-black text-slate-900 uppercase tracking-wider">Faktur Penjualan (KB-TRN/TRD)</div>
                                    <div className="text-[10px] text-slate-500 font-bold mt-1">Mengelompokkan transaksi per nomor faktur dengan tanggal faktur/PI. Direkomendasikan untuk pembukuan & laporan pajak.</div>
                                </div>
                            </label>

                            <label className={cn(
                                "p-4 border rounded-2xl cursor-pointer transition-all flex gap-4 items-start select-none",
                                exportType === "PI" ? "border-indigo-600 bg-indigo-50/20 shadow-sm" : "border-slate-200 hover:border-indigo-200"
                            )}>
                                <input 
                                    type="radio" 
                                    name="exportType" 
                                    value="PI" 
                                    checked={exportType === "PI"}
                                    onChange={() => setExportType("PI")}
                                    className="mt-1 accent-indigo-600" 
                                />
                                <div>
                                    <div className="text-xs font-black text-slate-900 uppercase tracking-wider">Proforma Invoice (PI / KB-PO)</div>
                                    <div className="text-[10px] text-slate-500 font-bold mt-1">Mengelompokkan transaksi per nomor pesanan PI/SO dengan tanggal pembuatan PI. Cocok untuk rekonsiliasi PO buyer.</div>
                                </div>
                            </label>

                            <label className={cn(
                                "p-4 border rounded-2xl cursor-pointer transition-all flex gap-4 items-start select-none",
                                exportType === "SJ" ? "border-slate-400 bg-slate-50/50 shadow-sm" : "border-slate-200 hover:border-slate-300"
                            )}>
                                <input 
                                    type="radio" 
                                    name="exportType" 
                                    value="SJ" 
                                    checked={exportType === "SJ"}
                                    onChange={() => setExportType("SJ")}
                                    className="mt-1 accent-slate-600" 
                                />
                                <div>
                                    <div className="text-xs font-black text-slate-900 uppercase tracking-wider">Surat Jalan (SJ)</div>
                                    <div className="text-[10px] text-slate-500 font-bold mt-1">Menampilkan baris detail per dokumen pengiriman barang fisik. Cocok untuk operasional gudang & logistik.</div>
                                </div>
                            </label>
                        </div>

                        <div className="flex gap-3 justify-end mt-2">
                            <button
                                onClick={() => setShowExportModal(false)}
                                className="px-6 py-3 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-2xl font-black text-[10px] uppercase tracking-widest transition-all"
                            >
                                Batal
                            </button>
                            <button
                                onClick={() => {
                                    runExport(exportType);
                                    setShowExportModal(false);
                                }}
                                className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-lg shadow-indigo-100 transition-all flex items-center gap-2"
                            >
                                <Download className="h-4 w-4" />
                                <span>Unduh Excel</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <VoidReasonModal 
                isOpen={showVoidModal}
                onClose={() => {
                    setShowVoidModal(false);
                    setVoidId(null);
                }}
                onConfirm={onVoidConfirm}
                title="Batalkan Penjualan (VOID)"
                message="Membatalkan pengiriman ini akan mengembalikan stok barang ke gudang secara otomatis. Tindakan ini tidak dapat dibatalkan."
            />
        </>
    );
}
