"use client";

import React, { useState, useMemo, useEffect } from "react";
import { Plus, Warehouse as WarehouseIcon, Layers, Trash2, FileText, Search, Activity, Box, ArrowUpRight, ArrowDownLeft, Download, Eye, Edit2, ArrowLeftRight, ChevronDown, ChevronRight, AlertTriangle, Truck, RotateCcw, X, Filter, MapPin } from "lucide-react";
import { StockInputModal } from "./StockInputModal";
import { StockAdjustmentModal } from "./StockAdjustmentModal";
import { StockTransferModal } from "./StockTransferModal";
import { StockCardModal } from "./StockCardModal";
import { CheckerBoard } from "./CheckerBoard";
import { DashboardStats } from "../components/DashboardStats";
import { cn, formatCurrency } from "@/lib/utils";
import { useSession } from "next-auth/react";
import { callAction } from "@/proxy";

import { format } from "date-fns";
import { exportToExcel, exportMultiSheetToExcel } from "@/lib/excel";
import { ReportPreviewModal } from "@/components/ReportPreviewModal";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import Link from "next/link";

export function WarehouseDashboard({ initialProducts, warehouses, unverifiedReceipts, movements, pendingPurchaseRequests = [] }: {
    initialProducts: any[],
    warehouses: any[],
    unverifiedReceipts: any[],
    movements: any[],
    pendingPurchaseRequests?: any[]
}) {
    const { data: session } = useSession() as any;
    const userRole = (session?.user?.role || "").toUpperCase();
    const userPermissions: string[] = session?.user?.permissions || [];
    const isAdmin = ["ADMIN", "WAREHOUSE"].includes(userRole) || userPermissions.includes("WAREHOUSE");
    const [showInputModal, setShowInputModal] = useState(false);
    const [activeTab, setActiveTab] = useState<"inventory" | "pengajuan" | "checker">("inventory");
    const [searchTerm, setSearchTerm] = useState("");
    const [warehouseFilter, setWarehouseFilter] = useState<string>("ALL");
    const [statusFilter, setStatusFilter] = useState<string>("ALL");
    const [locationFilter, setLocationFilter] = useState<"ALL" | "IN_WAREHOUSE" | "AT_SUPPLIER">("ALL");
    const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
    const [vendorFilter, setVendorFilter] = useState<string>("ALL");
    const [salesFilter, setSalesFilter] = useState<string>("ALL");
    const [sortBy, setSortBy] = useState<"STOCK_FIRST" | "QTY_DESC" | "QTY_ASC" | "NAME_ASC" | "SKU_ASC">("STOCK_FIRST");
    const [allExpanded, setAllExpanded] = useState<boolean>(false);

    const [selectedStockForAdjustment, setSelectedStockForAdjustment] = useState<{product: any, stock: any} | null>(null);
    const [selectedStockForTransfer, setSelectedStockForTransfer] = useState<{product: any, stock: any} | null>(null);
    const [showStockCard, setShowStockCard] = useState(false);
    const [selectedProductIdForCard, setSelectedProductIdForCard] = useState<string | undefined>(undefined);
    const [expandedProducts, setExpandedProducts] = useState<Record<string, boolean>>({});
    const [isClient, setIsClient] = useState(false);

    const toggleProduct = (id: string) => {
        setExpandedProducts(prev => ({...prev, [id]: !prev[id]}));
    };

    useEffect(() => {
        setIsClient(true);
    }, []);

    const [showPreview, setShowPreview] = useState(false);
    const [previewData, setPreviewData] = useState<any[]>([]);
    const [previewTitle, setPreviewTitle] = useState("");

    // Extract unique categories from initialProducts
    const availableCategories = useMemo(() => {
        const set = new Set<string>();
        initialProducts.forEach((p: any) => {
            const cat = (p.category || "").trim().toUpperCase();
            if (cat) set.add(cat);
        });
        return Array.from(set).sort();
    }, [initialProducts]);

    // Extract unique vendors from stocks
    const availableVendors = useMemo(() => {
        const set = new Set<string>();
        initialProducts.forEach((p: any) => {
            (p.stocks || []).forEach((s: any) => {
                const v = (s.vendorName || "").trim();
                if (v) set.add(v);
            });
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [initialProducts]);

    // Pre-indexed map for unverified receipts to ensure O(1) instantaneous lookups and avoid main thread freezes
    const receiptMetaMap = useMemo(() => {
        const map = new Map<string, { salesPerson: string; hpp: number; taxRate: number }>();
        if (!Array.isArray(unverifiedReceipts)) return map;
        for (const r of unverifiedReceipts) {
            if (!r || !Array.isArray(r.items)) continue;
            const vendor = String(r.receivedFrom || "CIBINONG").trim().toLowerCase();
            const sp = String(r.salesPerson || "").trim();
            const tax = Number(r.taxRate || 0);
            for (const item of r.items) {
                if (!item || !item.productId) continue;
                const price = Number(item.purchasePrice || 0);
                const key = `${item.productId}_${vendor}`;
                if (!map.has(key)) {
                    map.set(key, { salesPerson: sp && sp !== "-" ? sp : "-", hpp: price, taxRate: tax });
                }
                if (!map.has(item.productId)) {
                    map.set(item.productId, { salesPerson: sp && sp !== "-" ? sp : "-", hpp: price, taxRate: tax });
                }
            }
        }
        return map;
    }, [unverifiedReceipts]);

    // Safe, O(1) metadata lookup without nested array searches
    const getStockMetadata = (productId: string, warehouseId: string, vendorName: string) => {
        const prod = initialProducts.find((p: any) => p.id === productId);
        const vKey = String(vendorName || "CIBINONG").trim().toLowerCase();
        const stock = (prod?.stocks || []).find((s: any) =>
            s.warehouseId === warehouseId &&
            String(s.vendorName || "CIBINONG").trim().toLowerCase() === vKey
        );

        if (stock && stock.salesPerson && stock.salesPerson !== "-") {
            return {
                salesPerson: stock.salesPerson,
                hpp: Number(stock.hpp || prod?.purchasePrice || 0),
                taxRate: Number(stock.taxRate || 0)
            };
        }

        const fallback = receiptMetaMap.get(`${productId}_${vKey}`) || receiptMetaMap.get(productId);
        return {
            salesPerson: fallback?.salesPerson || stock?.salesPerson || "-",
            hpp: fallback?.hpp || Number(stock?.hpp || prod?.purchasePrice || 0),
            taxRate: fallback?.taxRate || Number(stock?.taxRate || 0)
        };
    };

    // Extract unique sales persons safely
    const availableSales = useMemo(() => {
        const set = new Set<string>(["BC", "PF", "OWEN"]);
        initialProducts.forEach((p: any) => {
            (p.stocks || []).forEach((s: any) => {
                const sp = String(s.salesPerson || "").trim().toUpperCase();
                if (sp && sp !== "-") set.add(sp);
            });
        });
        (unverifiedReceipts || []).forEach((r: any) => {
            const sp = String(r?.salesPerson || "").trim().toUpperCase();
            if (sp && sp !== "-") set.add(sp);
        });
        return Array.from(set).sort();
    }, [initialProducts, unverifiedReceipts]);

    // Precalculate net quantities per product matching active warehouse, vendor, and sales filters
    const productQtyMap = useMemo(() => {
        const map = new Map<string, number>();
        for (const p of initialProducts) {
            let total = 0;
            for (const s of (p.stocks || [])) {
                if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) continue;
                if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) continue;
                if (salesFilter !== "ALL") {
                    const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                    if (sp !== salesFilter.trim().toUpperCase()) continue;
                }
                total += Number(s.quantity || 0);
            }
            map.set(p.id, total);
        }
        return map;
    }, [initialProducts, warehouseFilter, vendorFilter, salesFilter, receiptMetaMap]);

    // Single-pass statistical overview of inventory
    const stockStats = useMemo(() => {
        let minus = 0;
        let low = 0;
        let inStock = 0;
        let empty = 0;

        for (const p of initialProducts) {
            const stocks = p.stocks || [];
            const total = stocks.reduce((sum: number, s: any) => sum + Number(s.quantity || 0), 0);
            const hasNeg = stocks.some((s: any) => Number(s.quantity || 0) < 0);
            const threshold = Number(p.lowStockThreshold || 10);

            if (hasNeg || total < 0) {
                minus++;
            }
            if (total > 0 && total <= threshold) {
                low++;
            }
            if (total > 0) {
                inStock++;
            }
            if (total === 0) {
                empty++;
            }
        }

        return { minus, low, inStock, empty };
    }, [initialProducts]);

    const minusCount = stockStats.minus;
    const lowStockCount = stockStats.low;

    // Pre-index unverified LPB quantities per (productId, warehouseId, vendorName)
    // These are items ALREADY PURCHASED (our stock), but NOT YET VERIFIED by Cibinong Checker (still at Supplier Warehouse / In-Transit)
    const unverifiedStockMap = useMemo(() => {
        const map = new Map<string, { qty: number; lpbNumbers: string[]; supplierName: string }>();
        if (!Array.isArray(unverifiedReceipts)) return map;
        for (const r of unverifiedReceipts) {
            if (!r || r.isVerified || r.isVoid || r.stockPosted === false) continue;
            const vKey = String(r.receivedFrom || "CIBINONG").trim().toLowerCase();
            for (const it of (r.items || [])) {
                if (!it || !it.productId) continue;
                // Only count unverified LPB items whose lot still has remaining unsold stock.
                // Sold-out dropship/direct-ship LPBs (lot.remainingQty === 0) must NOT attach their LPB ref to older stocks.
                const remainingQty = (it.lot !== undefined && it.lot !== null)
                    ? Math.max(0, Number(it.lot.remainingQty || 0))
                    : Number(it.quantity || 0);
                if (remainingQty <= 0) continue;

                const key = `${it.productId}_${r.warehouseId}_${vKey}`;
                const cur = map.get(key) || { qty: 0, lpbNumbers: [] as string[], supplierName: String(r.receivedFrom || "SUPPLIER") };
                cur.qty += remainingQty;
                if (r.receiptNumber && !cur.lpbNumbers.includes(r.receiptNumber)) {
                    cur.lpbNumbers.push(r.receiptNumber);
                }
                map.set(key, cur);
            }
        }
        return map;
    }, [unverifiedReceipts]);

    // Helper: Get breakdown of a sub-stock between Physical Ready in Cibinong vs Still at Supplier Warehouse
    const getStockLocation = (productId: string, warehouseId: string, vendorName: string, currentQty: number) => {
        const q = Number(currentQty || 0);
        const vKey = String(vendorName || "CIBINONG").trim().toLowerCase();
        const unv = unverifiedStockMap.get(`${productId}_${warehouseId}_${vKey}`);
        const atSupplierQty = q > 0 && unv ? Math.min(q, unv.qty) : 0;
        const readyInWarehouseQty = q - atSupplierQty;
        return {
            readyInWarehouseQty,
            atSupplierQty,
            lpbNumbers: unv?.lpbNumbers || [],
            supplierName: unv?.supplierName || vendorName || "SUPPLIER"
        };
    };

    // Warehouse KPI Summary Metrics for the 3 Full-Width Flex Cards
    const warehouseMetrics = useMemo(() => {
        let physicalQty = 0;
        let physicalValue = 0;
        let readyInWarehouseQty = 0;
        let readyInWarehouseValue = 0;
        let atSupplierQty = 0;
        let atSupplierValue = 0;

        for (const p of initialProducts) {
            for (const s of (p.stocks || [])) {
                const q = Number(s.quantity || 0);
                const meta = getStockMetadata(p.id, s.warehouseId, s.vendorName);
                const hpp = Number(s.hpp || meta.hpp || p.purchasePrice || 0);
                const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, q);

                physicalQty += q;
                physicalValue += q * hpp;
                readyInWarehouseQty += loc.readyInWarehouseQty;
                readyInWarehouseValue += loc.readyInWarehouseQty * hpp;
                atSupplierQty += loc.atSupplierQty;
                atSupplierValue += loc.atSupplierQty * hpp;
            }
        }

        let poQty = 0;
        let poValue = 0;
        (pendingPurchaseRequests || []).forEach((pr: any) => {
            const taxRate = Number(pr.taxRate || 0);
            (pr.items || []).forEach((it: any) => {
                const q = Number(it.quantity || 0);
                const hpp = Math.round(Number(it.estimatedPrice || 0));
                const disc = Number(it.discount || 0);
                const lineDpp = (q * hpp) - disc;
                poQty += q;
                poValue += Math.round(lineDpp * (1 + (taxRate / 100)));
            });
        });

        const pendingCheckerReceipts = (unverifiedReceipts || []).filter((r: any) => !r.isVerified && !r.isVoid);
        let checkerQty = 0;
        pendingCheckerReceipts.forEach((r: any) => {
            (r.items || []).forEach((it: any) => {
                checkerQty += Number(it.quantity || 0);
            });
        });

        return {
            physicalQty,
            physicalValue: Math.round(physicalValue),
            readyInWarehouseQty,
            readyInWarehouseValue: Math.round(readyInWarehouseValue),
            atSupplierQty,
            atSupplierValue: Math.round(atSupplierValue),
            poQty,
            poValue: Math.round(poValue),
            poCount: (pendingPurchaseRequests || []).length,
            checkerCount: pendingCheckerReceipts.length,
            checkerQty
        };
    }, [initialProducts, pendingPurchaseRequests, unverifiedReceipts, receiptMetaMap, unverifiedStockMap]);

    const isFiltered = Boolean(
        searchTerm.trim() !== "" ||
        warehouseFilter !== "ALL" ||
        statusFilter !== "ALL" ||
        locationFilter !== "ALL" ||
        categoryFilter !== "ALL" ||
        vendorFilter !== "ALL" ||
        salesFilter !== "ALL" ||
        sortBy !== "STOCK_FIRST"
    );

    const resetFilters = () => {
        setSearchTerm("");
        setWarehouseFilter("ALL");
        setStatusFilter("ALL");
        setLocationFilter("ALL");
        setCategoryFilter("ALL");
        setVendorFilter("ALL");
        setSalesFilter("ALL");
        setSortBy("STOCK_FIRST");
    };

    const toggleAllExpand = () => {
        if (allExpanded) {
            setExpandedProducts({});
            setAllExpanded(false);
        } else {
            const newExpanded: Record<string, boolean> = {};
            filteredProducts.forEach(p => {
                newExpanded[p.id] = true;
            });
            setExpandedProducts(newExpanded);
            setAllExpanded(true);
        }
    };

    const filteredProducts = useMemo(() => {
        const list = initialProducts.filter(p => {
            // 1. Text Search (SKU, Name, Barcode)
            if (searchTerm.trim()) {
                const term = searchTerm.toLowerCase();
                const matchSku = (p.sku || "").toLowerCase().includes(term);
                const matchName = (p.name || "").toLowerCase().includes(term);
                const matchBarcode = (p.barcode || "").toLowerCase().includes(term);
                if (!matchSku && !matchName && !matchBarcode) return false;
            }

            // 2. Category Filter
            if (categoryFilter !== "ALL") {
                const pCat = (p.category || "").trim().toUpperCase();
                if (pCat !== categoryFilter) return false;
            }

            const allStocks = p.stocks || [];

            // 3. Warehouse Filter
            if (warehouseFilter !== "ALL") {
                const hasWh = allStocks.some((s: any) => s.warehouseId === warehouseFilter);
                if (!hasWh) return false;
            }

            // 4. Vendor Filter
            if (vendorFilter !== "ALL") {
                const hasVendor = allStocks.some((s: any) =>
                    String(s.vendorName || "CIBINONG").trim().toLowerCase() === vendorFilter.trim().toLowerCase()
                );
                if (!hasVendor) return false;
            }

            // 5. Sales Filter
            if (salesFilter !== "ALL") {
                const hasSales = allStocks.some((s: any) => {
                    const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                    return sp === salesFilter.trim().toUpperCase();
                });
                if (!hasSales) return false;
            }

            // 6. Status Filter
            if (statusFilter !== "ALL") {
                const totalQty = productQtyMap.get(p.id) ?? 0;
                const relevantStocks = allStocks.filter((s: any) => {
                    if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) return false;
                    if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) return false;
                    if (salesFilter !== "ALL") {
                        const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                        if (sp !== salesFilter.trim().toUpperCase()) return false;
                    }
                    return true;
                });

                const hasNegativeStock = relevantStocks.some((s: any) => Number(s.quantity || 0) < 0);
                const threshold = Number(p.lowStockThreshold || 10);

                if (statusFilter === "IN_STOCK") {
                    if (totalQty <= 0) return false;
                } else if (statusFilter === "MINUS") {
                    if (!hasNegativeStock && totalQty >= 0) return false;
                } else if (statusFilter === "LOW_STOCK") {
                    if (totalQty <= 0 || totalQty > threshold) return false;
                } else if (statusFilter === "OUT_OF_STOCK") {
                    if (totalQty !== 0 && relevantStocks.length > 0) return false;
                }
            }

            // 6b. Location Filter (Physical Ready in Cibinong vs Purchased Stock Still at Supplier Warehouse)
            if (locationFilter !== "ALL") {
                const matchingLocStocks = allStocks.filter((s: any) => {
                    if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) return false;
                    if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) return false;
                    if (salesFilter !== "ALL") {
                        const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                        if (sp !== salesFilter.trim().toUpperCase()) return false;
                    }
                    const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                    if (locationFilter === "IN_WAREHOUSE") return loc.readyInWarehouseQty > 0;
                    if (locationFilter === "AT_SUPPLIER") return loc.atSupplierQty > 0;
                    return true;
                });
                if (matchingLocStocks.length === 0) return false;
            }

            return true;
        });

        // 7. Sort products based on sortBy (Default: Ada Stok Duluan)
        return list.sort((a, b) => {
            const qtyA = productQtyMap.get(a.id) ?? 0;
            const qtyB = productQtyMap.get(b.id) ?? 0;

            if (sortBy === "STOCK_FIRST") {
                // Products that have stock (> 0) come first
                if (qtyA > 0 && qtyB <= 0) return -1;
                if (qtyA <= 0 && qtyB > 0) return 1;
                // Among products with stock, order by quantity descending
                if (qtyA > 0 && qtyB > 0) return qtyB - qtyA;
                // For zero and minus items, put zero before minus
                if (qtyA === 0 && qtyB < 0) return -1;
                if (qtyA < 0 && qtyB === 0) return 1;
                if (qtyA < 0 && qtyB < 0) return qtyA - qtyB;
                return (a.name || "").localeCompare(b.name || "");
            }

            if (sortBy === "QTY_DESC") {
                if (qtyA !== qtyB) return qtyB - qtyA;
                return (a.name || "").localeCompare(b.name || "");
            }

            if (sortBy === "QTY_ASC") {
                if (qtyA !== qtyB) return qtyA - qtyB;
                return (a.name || "").localeCompare(b.name || "");
            }

            if (sortBy === "NAME_ASC") {
                return (a.name || "").localeCompare(b.name || "");
            }

            if (sortBy === "SKU_ASC") {
                return (a.sku || "").localeCompare(b.sku || "");
            }

            return 0;
        });
    }, [initialProducts, searchTerm, warehouseFilter, statusFilter, locationFilter, categoryFilter, vendorFilter, salesFilter, sortBy, productQtyMap, unverifiedStockMap]);

    const handleDeleteProduct = async (id: string) => {
        if (!confirm("Hapus produk ini? Semua data stok terkait juga akan dihapus.")) return;
        try {
            await callAction("deleteProduct", id);
            alert("Produk berhasil dihapus");

            window.location.reload();
        } catch (e: any) {
            alert(e.message || "Gagal menghapus produk");
        }
    };

    const handleExport = () => {
        if (activeTab === "inventory" || activeTab === "pengajuan") {
            const data = filteredProducts.flatMap(p =>
                (p.stocks || [])
                    .filter((s: any) => {
                        if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) return false;
                        if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) return false;
                        if (salesFilter !== "ALL") {
                            const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                            if (sp !== salesFilter.trim().toUpperCase()) return false;
                        }
                        if (locationFilter !== "ALL") {
                            const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                            if (locationFilter === "IN_WAREHOUSE" && loc.readyInWarehouseQty <= 0) return false;
                            if (locationFilter === "AT_SUPPLIER" && loc.atSupplierQty <= 0) return false;
                        }
                        if (statusFilter === "MINUS") return Number(s.quantity || 0) < 0;
                        if (statusFilter === "OUT_OF_STOCK") return Number(s.quantity || 0) === 0;
                        return Number(s.quantity || 0) !== 0;
                    })
                    .map((s: any) => {
                        const meta = getStockMetadata(p.id, s.warehouseId, s.vendorName);
                        const hpp = Math.round(s.hpp || meta.hpp || Number(p.purchasePrice) || 0);
                        const salesPerson = s.salesPerson || meta.salesPerson || "-";
                        const whName = warehouses.find(w => w.id === s.warehouseId)?.name || 'CIBINONG';
                        const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                        const lpbRef = loc.lpbNumbers.length > 0 ? ` (${loc.lpbNumbers.join(", ")})` : "";
                        let ketLokasi = `READY DI GUDANG ${whName}`;
                        if (loc.atSupplierQty > 0 && loc.readyInWarehouseQty <= 0) {
                            ketLokasi = `DI GUDANG SUPPLIER: ${s.vendorName || "SUPPLIER"}${lpbRef}`;
                        } else if (loc.atSupplierQty > 0 && loc.readyInWarehouseQty > 0) {
                            ketLokasi = `READY DI ${whName}: ${loc.readyInWarehouseQty} | DI SUPPLIER (${s.vendorName}): ${loc.atSupplierQty}${lpbRef}`;
                        }
                        return {
                            'SKU': p.sku,
                            'Barcode': p.barcode || "-",
                            'Nama Barang': p.name,
                            'Kategori': p.category || "-",
                            'Vendor / PT': s.vendorName || "CIBINONG",
                            'Gudang': whName,
                            'Sales Person': salesPerson,
                            'Satuan': p.uom,
                            'Total Stok': s.quantity,
                            'HPP (DPP)': hpp,
                            'PPN (%)': meta.taxRate || 0,
                            'HPP + PPN': Math.round(hpp * (1 + ((meta.taxRate || 0) / 100))),
                            'Total Nilai (Inc. Tax)': Math.round((s.quantity || 0) * (hpp * (1 + ((meta.taxRate || 0) / 100)))),
                            'Keterangan ': ketLokasi
                        };
                    })
            );
            // Map pending purchase requests for DATA PENGAJUAN PO sheet
            const pengajuanRows: any[] = [];
            const sortedPRs = [...(pendingPurchaseRequests || [])].sort((a: any, b: any) => String(a.number || '').localeCompare(String(b.number || '')));
            sortedPRs.forEach((pr: any) => {
                const whName = warehouses.find((w: any) => w.id === pr.warehouseId)?.name || 'CIBINONG';
                const taxRate = Number(pr.taxRate || 0);
                (pr.items || []).forEach((item: any) => {
                    const prod = item.product || initialProducts.find((p: any) => p.id === item.productId || p.name === item.itemName);
                    const qty = Number(item.quantity || 0);
                    const hppDpp = Math.round(Number(item.estimatedPrice || prod?.purchasePrice || 0));
                    const hppPlusPpn = Math.round(hppDpp * (1 + (taxRate / 100)));
                    const totalNilai = Math.round(qty * (hppDpp * (1 + (taxRate / 100))));
                    
                    pengajuanRows.push({
                        'SKU': prod?.sku || '-',
                        'Barcode': prod?.barcode || '-',
                        'Nama Barang': item.itemName || prod?.name || '-',
                        'Kategori': prod?.category || '-',
                        'Vendor / PT': pr.vendorName || 'CIBINONG',
                        'Gudang': whName,
                        'Sales Person': pr.salesPerson || 'PF',
                        'Satuan': item.uom || prod?.uom || 'KARTON',
                        'Total Stok': qty,
                        'HPP (DPP)': hppDpp,
                        'PPN (%)': taxRate,
                        'HPP + PPN': hppPlusPpn,
                        'Total Nilai (Inc. Tax)': totalNilai,
                        'Keterangan ': 'PENGAJUAN'
                    });
                });
            });

            exportMultiSheetToExcel([
                { name: 'INVENTORY', data: data },
                { name: 'DATA PENGAJUAN PO', data: pengajuanRows }
            ], `Laporan_Stok_Gudang_${format(new Date(), "yyyyMMdd")}`);
        } else {
            // Detailed LPB Export: Exports each receipt item, its quantity, and UOM/Unit, including HPP
            const data: any[] = [];
            unverifiedReceipts.forEach(r => {
                const items = r.items || [];
                items.forEach((item: any) => {
                    data.push({
                        'Tanggal': format(new Date(r.createdAt), "yyyy-MM-dd HH:mm"),
                        'No. LPB': r.receiptNumber,
                        'Supplier': r.receivedFrom,
                        'Gudang': r.warehouse?.name || "-",
                        'Sales Person': r.salesPerson || "-",
                        'SKU': item.product?.sku || "-",
                        'Nama Barang': item.product?.name || "-",
                        'Qty': item.quantity || 0,
                        'Satuan': item.uom || item.product?.uom || "-",
                        'HPP (DPP)': Number(item.purchasePrice) || 0,
                        'PPN (%)': Number(r.taxRate) || 0,
                        'HPP + PPN': (Number(item.purchasePrice) || 0) * (1 + ((Number(r.taxRate) || 0) / 100)),
                        'Total Nilai (Inc. Tax)': (item.quantity || 0) * ((Number(item.purchasePrice) || 0) * (1 + ((Number(r.taxRate) || 0) / 100))),
                        'Status': r.isVerified ? 'VERIFIED' : 'PENDING',
                        'Penerima': r.createdBy?.name || '-'
                    });
                });
            });
            exportToExcel(data, 'Laporan_Penerimaan_Barang_Detail_Gudang', 'Penerimaan');
        }
    };

    const handlePreview = () => {
        if (activeTab === "inventory") {
            const data = filteredProducts.flatMap(p =>
                (p.stocks || [])
                    .filter((s: any) => {
                        if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) return false;
                        if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) return false;
                        if (salesFilter !== "ALL") {
                            const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                            if (sp !== salesFilter.trim().toUpperCase()) return false;
                        }
                        if (statusFilter === "MINUS") return Number(s.quantity || 0) < 0;
                        if (statusFilter === "OUT_OF_STOCK") return Number(s.quantity || 0) === 0;
                        return Number(s.quantity || 0) !== 0;
                    })
                    .map((s: any) => {
                        const meta = getStockMetadata(p.id, s.warehouseId, s.vendorName);
                        const hpp = Math.round(s.hpp || meta.hpp || Number(p.purchasePrice) || 0);
                        const salesPerson = s.salesPerson || meta.salesPerson || "-";
                        return {
                            'SKU': p.sku,
                            'Nama Barang': p.name,
                            'Kategori': p.category || "-",
                            'Vendor / PT': s.vendorName || "CIBINONG",
                            'Gudang': warehouses.find(w => w.id === s.warehouseId)?.name || 'Unknown',
                            'Sales Person': salesPerson,
                            'Satuan': p.uom,
                            'Total Stok': s.quantity,
                            'HPP (DPP)': hpp,
                            'PPN (%)': meta.taxRate || 0,
                            'HPP + PPN': hpp * (1 + ((meta.taxRate || 0) / 100)),
                            'Total Nilai (Inc. Tax)': (s.quantity || 0) * (hpp * (1 + ((meta.taxRate || 0) / 100))),
                            'Threshold': p.lowStockThreshold,
                            'Status': s.quantity < 0 ? 'MINUS' : s.quantity <= p.lowStockThreshold ? 'LOW' : 'NORMAL'
                        };
                    })
            );
            setPreviewData(data);
            setPreviewTitle("Laporan Master Stok Gudang (Berdasarkan Vendor)");
        } else {
            // Detailed Preview for receipts, including HPP
            const data: any[] = [];
            unverifiedReceipts.forEach(r => {
                const items = r.items || [];
                items.forEach((item: any) => {
                    data.push({
                        'Tanggal': format(new Date(r.createdAt), "yyyy-MM-dd HH:mm"),
                        'No. LPB': r.receiptNumber,
                        'Supplier': r.receivedFrom,
                        'Gudang': r.warehouse?.name || "-",
                        'Sales Person': r.salesPerson || "-",
                        'SKU': item.product?.sku || "-",
                        'Nama Barang': item.product?.name || "-",
                        'Qty': item.quantity || 0,
                        'Satuan': item.uom || item.product?.uom || "-",
                        'HPP (DPP)': Number(item.purchasePrice) || 0,
                        'PPN (%)': Number(r.taxRate) || 0,
                        'HPP + PPN': (Number(item.purchasePrice) || 0) * (1 + ((Number(r.taxRate) || 0) / 100)),
                        'Total Nilai (Inc. Tax)': (item.quantity || 0) * ((Number(item.purchasePrice) || 0) * (1 + ((Number(r.taxRate) || 0) / 100))),
                        'Status': r.isVerified ? 'VERIFIED' : 'PENDING'
                    });
                });
            });
            setPreviewData(data);
            setPreviewTitle("Laporan Detail Penerimaan Barang (Gudang)");
        }
        setShowPreview(true);
    };

    return (
        <div className="space-y-8 pb-10">
            {/* Header Section */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 px-2 py-4 bg-gradient-to-r from-slate-900/5 to-transparent rounded-3xl border border-slate-100">
                <div className="flex items-center gap-4">
                    <div className="p-3 bg-slate-950 text-white rounded-2xl shadow-xl shadow-slate-950/10">
                        <WarehouseIcon className="h-6 w-6 text-primary-foreground" />
                    </div>
                    <div>
                        <h2 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 uppercase">
                            Warehouse
                        </h2>
                        <p className="text-slate-500 font-bold text-[10px] md:text-xs tracking-wider uppercase opacity-70">Inventory & Stock Distribution</p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                    <button
                        onClick={() => setShowInputModal(true)}
                        className="w-full md:w-auto bg-slate-900 text-white px-6 py-3 rounded-2xl flex items-center justify-center gap-2 hover:bg-slate-800 transition-all font-bold shadow-lg shadow-slate-900/10 hover:shadow-slate-900/20 active:scale-98 group text-xs uppercase tracking-wider"
                    >
                        <Plus className="h-4 w-4 text-emerald-400 group-hover:rotate-90 transition-transform duration-300" />
                        <span>Stock Entry</span>
                    </button>
                </div>
            </div>

            {/* Control Panel: Responsive Flex-Grid Navigation & Actions */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-white border border-slate-200/90 p-3 rounded-2xl shadow-sm">
                {/* Tabs Selector (Strict Single-Line Flex with Badges) */}
                <div className="flex items-center bg-slate-100/80 p-1 rounded-xl w-full xl:w-auto gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <button
                        onClick={() => setActiveTab("inventory")}
                        className={cn(
                            "flex-1 xl:flex-initial flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-[11px] uppercase tracking-wider transition-all whitespace-nowrap",
                            activeTab === "inventory"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-800"
                        )}
                    >
                        <Box className={cn("h-3.5 w-3.5 shrink-0", activeTab === "inventory" ? "text-blue-600" : "text-slate-400")} />
                        <span>Inventory</span>
                        <span className={cn("px-1.5 py-0.5 rounded text-[9px] font-mono font-black", activeTab === "inventory" ? "bg-blue-50 text-blue-700" : "bg-slate-200/70 text-slate-600")}>
                            {isClient ? warehouseMetrics.physicalQty.toLocaleString("id-ID") : "..."}
                        </span>
                    </button>
                    <button
                        onClick={() => setActiveTab("pengajuan")}
                        className={cn(
                            "flex-1 xl:flex-initial flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-[11px] uppercase tracking-wider transition-all whitespace-nowrap",
                            activeTab === "pengajuan"
                                ? "bg-amber-500 text-white shadow-sm"
                                : "text-slate-500 hover:text-slate-800"
                        )}
                    >
                        <FileText className={cn("h-3.5 w-3.5 shrink-0", activeTab === "pengajuan" ? "text-white" : "text-amber-500")} />
                        <span>Data Pengajuan PO</span>
                        <span className={cn("px-1.5 py-0.5 rounded text-[9px] font-mono font-black", activeTab === "pengajuan" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800")}>
                            {isClient ? warehouseMetrics.poQty.toLocaleString("id-ID") : "..."}
                        </span>
                    </button>
                    <button
                        onClick={() => setActiveTab("checker")}
                        className={cn(
                            "flex-1 xl:flex-initial flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-[11px] uppercase tracking-wider transition-all whitespace-nowrap",
                            activeTab === "checker"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-800"
                        )}
                    >
                        <Layers className={cn("h-3.5 w-3.5 shrink-0", activeTab === "checker" ? "text-emerald-600" : "text-slate-400")} />
                        <span>Checker</span>
                        <span className={cn("px-1.5 py-0.5 rounded text-[9px] font-mono font-black", activeTab === "checker" ? "bg-emerald-50 text-emerald-700" : "bg-slate-200/70 text-slate-600")}>
                            {warehouseMetrics.checkerCount}
                        </span>
                    </button>
                </div>

                {/* Actions Toolbar (Responsive Grid on Mobile/Tablet, Clean Single-Row Flex on Desktop) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:items-center gap-2 w-full xl:w-auto">
                    <Link
                        href="/warehouse/jadwal-pengiriman"
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-[11px] uppercase tracking-wider transition-all whitespace-nowrap shadow-2xs"
                    >
                        <Truck className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>Jadwal Pengiriman</span>
                    </Link>
                    <Link
                        href="/warehouse/print-form-harian"
                        target="_blank"
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] uppercase tracking-wider transition-all whitespace-nowrap"
                    >
                        <FileText className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <span>Rekap Harian</span>
                    </Link>
                    <Link
                        href="/warehouse/print-database"
                        target="_blank"
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] uppercase tracking-wider transition-all whitespace-nowrap"
                    >
                        <FileText className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <span>Cetak DB</span>
                    </Link>
                    <button
                        onClick={() => {
                            setSelectedProductIdForCard(undefined);
                            setShowStockCard(true);
                        }}
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] uppercase tracking-wider transition-all whitespace-nowrap"
                    >
                        <FileText className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <span>Kartu Stok</span>
                    </button>
                    <button
                        onClick={handlePreview}
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] uppercase tracking-wider transition-all whitespace-nowrap"
                        title="Preview Report"
                    >
                        <Eye className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <span>Preview</span>
                    </button>
                    <button
                        onClick={handleExport}
                        className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] uppercase tracking-wider transition-all shadow-sm whitespace-nowrap"
                    >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span>Export Excel</span>
                    </button>
                </div>
            </div>

            {/* Full-Width 3-Column Warehouse Flex KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Card 1: Stok Fisik Gudang (Inventory Ready) */}
                <div
                    onClick={() => setActiveTab("inventory")}
                    className={cn(
                        "bg-white border rounded-[1.75rem] p-6 relative group transition-all duration-300 hover:shadow-xl hover:shadow-blue-500/5 hover:-translate-y-0.5 overflow-hidden cursor-pointer flex flex-col justify-between gap-5",
                        activeTab === "inventory" ? "border-blue-400 ring-2 ring-blue-500/15 shadow-md" : "border-slate-200/90 shadow-sm"
                    )}
                >
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-[0.06] group-hover:opacity-[0.12] blur-3xl transition-all duration-500 bg-blue-500" />
                    <div className="relative flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="bg-blue-50 p-3 rounded-2xl border border-blue-100 shrink-0 group-hover:scale-105 transition-transform">
                                <Box className="h-5 w-5 text-blue-600" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 truncate">
                                    Inventory Stok Fisik
                                </p>
                                <p className="text-[10px] font-bold text-slate-400 truncate">
                                    Nilai & kuantitas stok riil di rak
                                </p>
                            </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200/60 text-[9px] font-black uppercase tracking-widest shrink-0">
                            Ready Stock
                        </span>
                    </div>

                    <div className="relative space-y-3">
                        <h3 className="text-2xl xl:text-3xl font-black tracking-tight leading-none text-blue-600 font-mono">
                            {isClient ? formatCurrency(warehouseMetrics.physicalValue) : "Rp ---"}
                        </h3>
                        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Total Stok Kita:</span>
                                <span className="font-black text-slate-800 font-mono">{isClient ? warehouseMetrics.physicalQty.toLocaleString("id-ID") : "..."} Item</span>
                            </div>
                            <div className="h-3 w-[1px] bg-slate-200" />
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Ada Stok:</span>
                                <span className="font-black text-slate-800 font-mono">{stockStats.inStock} SKU</span>
                            </div>
                        </div>
                    </div>

                    <div className="relative flex items-center gap-2 pt-1">
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setActiveTab("inventory");
                                setLocationFilter(locationFilter === "IN_WAREHOUSE" ? "ALL" : "IN_WAREHOUSE");
                            }}
                            className={cn(
                                "flex-1 flex items-center justify-between px-3 py-2 rounded-xl border transition-all",
                                locationFilter === "IN_WAREHOUSE"
                                    ? "bg-emerald-600 border-emerald-600 text-white shadow-sm"
                                    : "bg-emerald-50/70 border-emerald-200/70 text-emerald-700 hover:bg-emerald-100/70"
                            )}
                            title="Filter barang yang fisik barangnya sudah ada di Gudang Cibinong"
                        >
                            <span className="text-[10px] font-black uppercase tracking-wider">Di Cibinong</span>
                            <span className="text-xs font-black font-mono">{isClient ? warehouseMetrics.readyInWarehouseQty.toLocaleString("id-ID") : "..."}</span>
                        </button>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setActiveTab("inventory");
                                setLocationFilter(locationFilter === "AT_SUPPLIER" ? "ALL" : "AT_SUPPLIER");
                            }}
                            className={cn(
                                "flex-1 flex items-center justify-between px-3 py-2 rounded-xl border transition-all",
                                locationFilter === "AT_SUPPLIER"
                                    ? "bg-amber-500 border-amber-500 text-white shadow-sm"
                                    : "bg-amber-50/70 border-amber-200/70 text-amber-800 hover:bg-amber-100/70"
                            )}
                            title="Filter barang yang sudah dibeli tapi fisik masih di Gudang Supplier"
                        >
                            <span className="text-[10px] font-black uppercase tracking-wider">Di Supplier</span>
                            <span className="text-xs font-black font-mono">{isClient ? warehouseMetrics.atSupplierQty.toLocaleString("id-ID") : "..."}</span>
                        </button>
                    </div>
                </div>

                {/* Card 2: Data Pengajuan PO (Incoming Stock) */}
                <div
                    onClick={() => setActiveTab("pengajuan")}
                    className={cn(
                        "bg-white border rounded-[1.75rem] p-6 relative group transition-all duration-300 hover:shadow-xl hover:shadow-amber-500/5 hover:-translate-y-0.5 overflow-hidden cursor-pointer flex flex-col justify-between gap-5",
                        activeTab === "pengajuan" ? "border-amber-400 ring-2 ring-amber-500/15 shadow-md" : "border-slate-200/90 shadow-sm"
                    )}
                >
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-[0.06] group-hover:opacity-[0.12] blur-3xl transition-all duration-500 bg-amber-500" />
                    <div className="relative flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="bg-amber-50 p-3 rounded-2xl border border-amber-100 shrink-0 group-hover:scale-105 transition-transform">
                                <FileText className="h-5 w-5 text-amber-600" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 truncate">
                                    Data Pengajuan PO
                                </p>
                                <p className="text-[10px] font-bold text-slate-400 truncate">
                                    Barang diajukan belum masuk stok
                                </p>
                            </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200/60 text-[9px] font-black uppercase tracking-widest shrink-0">
                            {warehouseMetrics.poCount} PO Pending
                        </span>
                    </div>

                    <div className="relative space-y-3">
                        <h3 className="text-2xl xl:text-3xl font-black tracking-tight leading-none text-amber-600 font-mono">
                            {isClient ? formatCurrency(warehouseMetrics.poValue) : "Rp ---"}
                        </h3>
                        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Qty Pengajuan:</span>
                                <span className="font-black text-slate-800 font-mono">{isClient ? warehouseMetrics.poQty.toLocaleString("id-ID") : "..."} Item</span>
                            </div>
                            <div className="h-3 w-[1px] bg-slate-200" />
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Dokumen:</span>
                                <span className="font-black text-slate-800 font-mono">{warehouseMetrics.poCount} Nota PR</span>
                            </div>
                        </div>
                    </div>

                    <div className="relative flex items-center gap-2 pt-1">
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-200/70 text-amber-700">
                            <span className="text-[10px] font-black uppercase tracking-wider">Incoming</span>
                            <span className="text-xs font-black font-mono">+{isClient ? warehouseMetrics.poQty.toLocaleString("id-ID") : "..."}</span>
                        </div>
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-slate-100/80 border border-slate-200 text-slate-700">
                            <span className="text-[10px] font-black uppercase tracking-wider">Est. Total</span>
                            <span className="text-xs font-black font-mono">{isClient ? (warehouseMetrics.physicalQty + warehouseMetrics.poQty).toLocaleString("id-ID") : "..."}</span>
                        </div>
                    </div>
                </div>

                {/* Card 3: Antrian Checker & Distribusi Gudang */}
                <div
                    onClick={() => setActiveTab("checker")}
                    className={cn(
                        "bg-white border rounded-[1.75rem] p-6 relative group transition-all duration-300 hover:shadow-xl hover:shadow-emerald-500/5 hover:-translate-y-0.5 overflow-hidden cursor-pointer flex flex-col justify-between gap-5",
                        activeTab === "checker" ? "border-emerald-400 ring-2 ring-emerald-500/15 shadow-md" : "border-slate-200/90 shadow-sm"
                    )}
                >
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-[0.06] group-hover:opacity-[0.12] blur-3xl transition-all duration-500 bg-emerald-500" />
                    <div className="relative flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-100 shrink-0 group-hover:scale-105 transition-transform">
                                <Layers className="h-5 w-5 text-emerald-600" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 truncate">
                                    Verifikasi Checker LPB
                                </p>
                                <p className="text-[10px] font-bold text-slate-400 truncate">
                                    Antrian pemeriksaan barang masuk
                                </p>
                            </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[9px] font-black uppercase tracking-widest shrink-0">
                            Checker Gudang
                        </span>
                    </div>

                    <div className="relative space-y-3">
                        <h3 className="text-2xl xl:text-3xl font-black tracking-tight leading-none text-emerald-600 font-mono">
                            {warehouseMetrics.checkerCount} Nota LPB
                        </h3>
                        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Qty Antrian:</span>
                                <span className="font-black text-slate-800 font-mono">{isClient ? warehouseMetrics.checkerQty.toLocaleString("id-ID") : "..."} Item</span>
                            </div>
                            <div className="h-3 w-[1px] bg-slate-200" />
                            <div className="flex items-center gap-1.5">
                                <span className="text-slate-400 font-bold">Lokasi:</span>
                                <span className="font-black text-slate-800">{warehouses.length} Gudang</span>
                            </div>
                        </div>
                    </div>

                    <div className="relative flex items-center gap-2 pt-1">
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200/70 text-emerald-700">
                            <span className="text-[10px] font-black uppercase tracking-wider">Gudang Aktif</span>
                            <span className="text-xs font-black truncate max-w-[90px]">{warehouses[0]?.name || "CIBINONG"}</span>
                        </div>
                        <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900 text-white">
                            <span className="text-[10px] font-black uppercase tracking-wider">Buka Checker</span>
                            <ChevronRight className="h-3.5 w-3.5" />
                        </div>
                    </div>
                </div>
            </div>

            {activeTab === "checker" ? (
                <ErrorBoundary fallbackTitle="Checker Module Error">
                    <CheckerBoard unverifiedReceipts={unverifiedReceipts} />
                </ErrorBoundary>
            ) : activeTab === "pengajuan" ? (
                <div className="bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden">
                    <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-amber-50/40">
                        <div>
                            <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight">Data Pengajuan PO (Belum Masuk Stok Gudang)</h3>
                            <p className="text-xs font-bold text-slate-500 mt-0.5">Daftar barang yang masih berstatus pengajuan pembelian (PO) dan belum masuk ke inventory fisik gudang.</p>
                        </div>
                        <button
                            onClick={handleExport}
                            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wider transition-all shadow-sm flex items-center gap-2"
                        >
                            <Download className="h-4 w-4" />
                            <span>Export Excel (Inventory + Pengajuan PO)</span>
                        </button>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-amber-400/90 text-slate-950 font-black uppercase text-[10px] tracking-wider border-b border-amber-500">
                                <tr>
                                    <th className="px-4 py-3">SKU</th>
                                    <th className="px-4 py-3">Barcode</th>
                                    <th className="px-4 py-3">Nama Barang</th>
                                    <th className="px-4 py-3">Kategori</th>
                                    <th className="px-4 py-3">Vendor / PT</th>
                                    <th className="px-4 py-3 text-center">Gudang</th>
                                    <th className="px-4 py-3 text-center">Sales Person</th>
                                    <th className="px-4 py-3 text-center">Satuan</th>
                                    <th className="px-4 py-3 text-right">Total Stok</th>
                                    <th className="px-4 py-3 text-right">HPP (DPP)</th>
                                    <th className="px-4 py-3 text-center">PPN (%)</th>
                                    <th className="px-4 py-3 text-right">HPP + PPN</th>
                                    <th className="px-4 py-3 text-right">Total Nilai (Inc. Tax)</th>
                                    <th className="px-4 py-3 text-center">Keterangan</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {(() => {
                                    const sortedPRs = [...(pendingPurchaseRequests || [])].sort((a: any, b: any) => String(a.number || '').localeCompare(String(b.number || '')));
                                    const rows: any[] = [];
                                    let sumQty = 0;
                                    let sumVal = 0;
                                    sortedPRs.forEach((pr: any) => {
                                        const whName = warehouses.find((w: any) => w.id === pr.warehouseId)?.name || 'CIBINONG';
                                        const taxRate = Number(pr.taxRate || 0);
                                        (pr.items || []).forEach((item: any) => {
                                            const prod = item.product || initialProducts.find((p: any) => p.id === item.productId || p.name === item.itemName);
                                            const qty = Number(item.quantity || 0);
                                            const hppDpp = Math.round(Number(item.estimatedPrice || prod?.purchasePrice || 0));
                                            const hppPlusPpn = Math.round(hppDpp * (1 + (taxRate / 100)));
                                            const totalNilai = Math.round(qty * (hppDpp * (1 + (taxRate / 100))));
                                            sumQty += qty;
                                            sumVal += totalNilai;
                                            rows.push({
                                                id: item.id,
                                                sku: prod?.sku || '-',
                                                barcode: prod?.barcode || '-',
                                                itemName: item.itemName || prod?.name || '-',
                                                category: prod?.category || '-',
                                                vendor: pr.vendorName || 'CIBINONG',
                                                gudang: whName,
                                                salesPerson: pr.salesPerson || 'PF',
                                                uom: item.uom || prod?.uom || 'KARTON',
                                                qty,
                                                hppDpp,
                                                taxRate,
                                                hppPlusPpn,
                                                totalNilai
                                            });
                                        });
                                    });
                                    if (rows.length === 0) {
                                        return (
                                            <tr>
                                                <td colSpan={14} className="px-6 py-12 text-center text-slate-400 font-bold italic">
                                                    Belum ada data pengajuan PO yang aktif.
                                                </td>
                                            </tr>
                                        );
                                    }
                                    return (
                                        <>
                                            {rows.map((r, i) => (
                                                <tr key={r.id || i} className="hover:bg-amber-50/30 transition-colors">
                                                    <td className="px-4 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">{r.sku}</td>
                                                    <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">{r.barcode}</td>
                                                    <td className="px-4 py-2.5 font-bold text-slate-800">{r.itemName}</td>
                                                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{r.category}</td>
                                                    <td className="px-4 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{r.vendor}</td>
                                                    <td className="px-4 py-2.5 text-center font-bold text-slate-700">{r.gudang}</td>
                                                    <td className="px-4 py-2.5 text-center font-bold text-slate-700">{r.salesPerson}</td>
                                                    <td className="px-4 py-2.5 text-center text-slate-600">{r.uom}</td>
                                                    <td className="px-4 py-2.5 text-right font-black text-slate-900">{r.qty.toLocaleString('id-ID')}</td>
                                                    <td className="px-4 py-2.5 text-right font-mono text-slate-700">{r.hppDpp.toLocaleString('id-ID')}</td>
                                                    <td className="px-4 py-2.5 text-center font-bold text-slate-700">{r.taxRate}</td>
                                                    <td className="px-4 py-2.5 text-right font-mono text-slate-700">{r.hppPlusPpn.toLocaleString('id-ID')}</td>
                                                    <td className="px-4 py-2.5 text-right font-mono font-black text-slate-900">{r.totalNilai.toLocaleString('id-ID')}</td>
                                                    <td className="px-4 py-2.5 text-center">
                                                        <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-black text-[10px] uppercase">PENGAJUAN</span>
                                                    </td>
                                                </tr>
                                            ))}
                                            <tr className="bg-slate-900 text-white font-black">
                                                <td colSpan={8} className="px-4 py-3 text-right uppercase tracking-wider">Total Pengajuan PO</td>
                                                <td className="px-4 py-3 text-right font-mono">{sumQty.toLocaleString('id-ID')}</td>
                                                <td colSpan={3}></td>
                                                <td className="px-4 py-3 text-right font-mono text-emerald-400">Rp {sumVal.toLocaleString('id-ID')}</td>
                                                <td></td>
                                            </tr>
                                        </>
                                    );
                                })()}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : (
                <div className="space-y-6">
                    {/* Balanced Flex-Grid Top Row: Warehouse Capacity (Left) + Recent Activity Grid (Right) — Zero Empty Space */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                        {/* Left: Warehouse Capacity Card(s) */}
                        <div className={cn("grid gap-4", warehouses.length > 1 ? "lg:col-span-5 sm:grid-cols-2" : "lg:col-span-4 grid-cols-1")}>
                            {warehouses.map((w) => {
                                const totalStock = initialProducts.reduce((acc: number, p: any) => acc + p.stocks.filter((s: any) => s.warehouseId === w.id).reduce((sacc: number, s: any) => sacc + s.quantity, 0), 0);
                                const activeSkuCount = initialProducts.filter((p: any) => p.stocks.some((s: any) => s.warehouseId === w.id && Number(s.quantity || 0) > 0)).length;
                                const capacity = 15000;
                                const percentage = Math.min(Math.round((totalStock / capacity) * 100), 100);
                                const isSelectedWh = warehouseFilter === w.id;

                                return (
                                    <div
                                        key={w.id}
                                        onClick={() => setWarehouseFilter(isSelectedWh ? "ALL" : w.id)}
                                        className={cn(
                                            "p-5 rounded-2xl border bg-white shadow-xs hover:shadow-md transition-all duration-300 group flex flex-col justify-between cursor-pointer",
                                            isSelectedWh ? "border-slate-900 ring-2 ring-slate-900/10" : "border-slate-200/80 hover:border-slate-300"
                                        )}
                                    >
                                        <div className="flex items-start justify-between gap-3 mb-4">
                                            <div className="flex items-center gap-3">
                                                <div className={cn("p-2.5 rounded-xl transition-colors", isSelectedWh ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 group-hover:bg-slate-900 group-hover:text-white")}>
                                                    <WarehouseIcon className="h-4 w-4" />
                                                </div>
                                                <div>
                                                    <h4 className="font-black text-slate-900 text-sm uppercase tracking-tight">{w.name}</h4>
                                                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{w.location || "Gudang Utama"}</p>
                                                </div>
                                            </div>
                                            <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200/60">
                                                {activeSkuCount} SKU Aktif
                                            </span>
                                        </div>

                                        <div className="space-y-2.5 mt-auto">
                                            <div className="flex justify-between items-baseline">
                                                <div>
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Total Tersimpan</span>
                                                    <span className="text-2xl font-mono font-black text-slate-900 leading-none">
                                                        {isClient ? totalStock.toLocaleString("id-ID") : "..."} <span className="text-xs font-bold text-slate-400">Unit</span>
                                                    </span>
                                                </div>
                                                <span className="text-[10px] font-black text-slate-500 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                                                    {percentage}% Kapasitas
                                                </span>
                                            </div>
                                            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                                <div
                                                    className={cn(
                                                        "h-full transition-all duration-1000 rounded-full",
                                                        percentage > 90
                                                            ? "bg-gradient-to-r from-rose-500 to-red-600"
                                                            : percentage > 70
                                                                ? "bg-gradient-to-r from-amber-500 to-orange-500"
                                                                : "bg-gradient-to-r from-emerald-500 to-teal-500"
                                                    )}
                                                    style={{ width: `${percentage}%` }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Right: Recent Activity Responsive Flex-Grid */}
                        <div className={cn("rounded-2xl border border-slate-200/80 bg-white shadow-xs overflow-hidden flex flex-col justify-between", warehouses.length > 1 ? "lg:col-span-7" : "lg:col-span-8")}>
                            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
                                <div className="flex items-center gap-2.5">
                                    <Activity className="h-4 w-4 text-indigo-600" />
                                    <h3 className="font-black text-xs uppercase tracking-wider text-slate-800">Recent Stock Activity</h3>
                                </div>
                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                                    {movements.length} Pergerakan Terakhir
                                </span>
                            </div>
                            <div className="p-4 flex-1 flex items-center">
                                {movements.length === 0 ? (
                                    <p className="w-full text-center py-6 text-slate-400 italic text-xs">Belum ada pergerakan stok terbaru.</p>
                                ) : (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5 w-full">
                                        {movements.slice(0, 6).map((m: any) => (
                                            <div key={m.id} className="p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-white hover:border-slate-200 transition-all flex flex-col justify-between gap-2">
                                                <div className="flex items-start justify-between gap-2">
                                                    <p className="text-[11px] font-black text-slate-800 line-clamp-1 uppercase leading-tight" title={m.product?.name}>
                                                        {m.product?.name || "Product"}
                                                    </p>
                                                    <span className={cn(
                                                        "px-1.5 py-0.5 rounded text-[10px] font-mono font-black shrink-0",
                                                        m.quantity > 0 ? "bg-emerald-50 text-emerald-700 border border-emerald-200/60" : "bg-rose-50 text-rose-700 border border-rose-200/60"
                                                    )}>
                                                        {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/50 text-[9px] font-bold text-slate-400">
                                                    <span className={cn(
                                                        "px-1.5 py-0.5 rounded uppercase tracking-wider font-black",
                                                        m.type === "RECEIPT" || m.type?.includes("IN") || m.type?.includes("PURCHASE")
                                                            ? "bg-emerald-100/70 text-emerald-800"
                                                            : "bg-rose-100/70 text-rose-800"
                                                    )}>
                                                        {m.type}
                                                    </span>
                                                    <span className="truncate">{m.warehouse?.name || "CIBINONG"} • {m.createdAt ? format(new Date(m.createdAt), "HH:mm") : "-"}</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Full-Width Master Stock Section */}
                    <div className="bg-white border border-slate-200/90 rounded-2xl md:rounded-3xl shadow-xs overflow-hidden md:min-h-[600px]">
                                {/* Professional Filter & Control Bar */}
                                <div className="p-4 sm:p-5 md:p-6 border-b border-slate-200/70 bg-white space-y-4">
                                    {/* Row 1: Title & Availability Status Segmented Pills */}
                                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
                                        {/* Title & SKU Metric Badge */}
                                        <div>
                                            <div className="flex items-center gap-2.5 flex-wrap">
                                                <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">Master Stock</h3>
                                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200/80">
                                                    {filteredProducts.length.toLocaleString("id-ID")} dari {initialProducts.length.toLocaleString("id-ID")} SKU
                                                </span>
                                                {isFiltered && (
                                                    <button
                                                        onClick={resetFilters}
                                                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors"
                                                        title="Klik untuk mereset seluruh filter"
                                                    >
                                                        <RotateCcw className="h-2.5 w-2.5" />
                                                        Reset Filter
                                                    </button>
                                                )}
                                            </div>
                                            <p className="text-xs text-slate-500 font-medium mt-0.5">
                                                Monitoring posisi stok fisik real-time, status barang di gudang, dan pemisahan stok supplier.
                                            </p>
                                        </div>

                                        {/* Quick Status Tabs (Single-line, smooth scroll on small devices, uniform height & paddings) */}
                                        <div className="flex items-center gap-1.5 p-1.5 bg-slate-100/90 rounded-2xl border border-slate-200/70 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden shrink-0 self-start lg:self-auto">
                                            {/* Tab 1: Semua */}
                                            <button
                                                type="button"
                                                onClick={() => setStatusFilter("ALL")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5",
                                                    statusFilter === "ALL"
                                                        ? "bg-white text-slate-900 shadow-xs font-black ring-1 ring-slate-200/70"
                                                        : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                                                )}
                                            >
                                                <span>Semua</span>
                                                <span className={cn(
                                                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                                    statusFilter === "ALL" ? "bg-slate-100 text-slate-800" : "bg-slate-200/70 text-slate-600"
                                                )}>
                                                    {initialProducts.length}
                                                </span>
                                            </button>

                                            {/* Tab 2: Ada Stok */}
                                            <button
                                                type="button"
                                                onClick={() => setStatusFilter("IN_STOCK")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5",
                                                    statusFilter === "IN_STOCK"
                                                        ? "bg-emerald-600 text-white shadow-xs font-black"
                                                        : "text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70"
                                                )}
                                            >
                                                <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", statusFilter === "IN_STOCK" ? "bg-white" : "bg-emerald-500")} />
                                                <span>Ada Stok</span>
                                                <span className={cn(
                                                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                                    statusFilter === "IN_STOCK" ? "bg-emerald-700/70 text-white" : "bg-emerald-100 text-emerald-800"
                                                )}>
                                                    {stockStats.inStock}
                                                </span>
                                            </button>

                                            {/* Tab 3: Menipis */}
                                            <button
                                                type="button"
                                                onClick={() => setStatusFilter("LOW_STOCK")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5",
                                                    statusFilter === "LOW_STOCK"
                                                        ? "bg-amber-500 text-white shadow-xs font-black"
                                                        : "text-slate-600 hover:text-amber-700 hover:bg-amber-50/70"
                                                )}
                                            >
                                                <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", statusFilter === "LOW_STOCK" ? "bg-white" : "bg-amber-500")} />
                                                <span>Menipis</span>
                                                {lowStockCount > 0 && (
                                                    <span className={cn(
                                                        "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                                        statusFilter === "LOW_STOCK" ? "bg-amber-600/70 text-white" : "bg-amber-100 text-amber-800"
                                                    )}>
                                                        {lowStockCount}
                                                    </span>
                                                )}
                                            </button>

                                            {/* Tab 4: Kosong */}
                                            <button
                                                type="button"
                                                onClick={() => setStatusFilter("OUT_OF_STOCK")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5",
                                                    statusFilter === "OUT_OF_STOCK"
                                                        ? "bg-slate-800 text-white shadow-xs font-black"
                                                        : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                                                )}
                                            >
                                                <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", statusFilter === "OUT_OF_STOCK" ? "bg-white" : "bg-slate-400")} />
                                                <span>Kosong</span>
                                                <span className={cn(
                                                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                                    statusFilter === "OUT_OF_STOCK" ? "bg-slate-900/70 text-white" : "bg-slate-200 text-slate-700"
                                                )}>
                                                    {stockStats.empty}
                                                </span>
                                            </button>

                                            {/* Tab 5: Stok Minus */}
                                            <button
                                                type="button"
                                                onClick={() => setStatusFilter("MINUS")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5",
                                                    statusFilter === "MINUS"
                                                        ? "bg-rose-600 text-white shadow-xs font-black"
                                                        : minusCount > 0
                                                            ? "text-rose-700 bg-rose-50 hover:bg-rose-100"
                                                            : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
                                                )}
                                            >
                                                <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", statusFilter === "MINUS" ? "bg-white" : "bg-rose-500")} />
                                                <span>Stok Minus</span>
                                                {minusCount > 0 && (
                                                    <span className={cn(
                                                        "px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black",
                                                        statusFilter === "MINUS" ? "bg-rose-700/70 text-white" : "bg-rose-200 text-rose-800"
                                                    )}>
                                                        {minusCount}
                                                    </span>
                                                )}
                                            </button>
                                        </div>
                                    </div>

                                    {/* Row 2: Dedicated Physical Stock Location Filter Bar */}
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-slate-50/90 rounded-2xl border border-slate-200/70">
                                        <div className="flex items-center gap-2 px-1">
                                            <MapPin className="h-4 w-4 text-slate-500 shrink-0" />
                                            <div>
                                                <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 block leading-tight">
                                                    Lokasi Fisik Barang
                                                </span>
                                                <span className="text-[10px] text-slate-400 font-semibold">
                                                    Filter barang siap kirim di gudang cibinong vs barang yang masih di supplier
                                                </span>
                                            </div>
                                        </div>

                                        {/* 3-Pill Balanced Location Grid */}
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full sm:w-auto sm:min-w-[560px]">
                                            {/* Button 1: Semua Lokasi */}
                                            <button
                                                type="button"
                                                onClick={() => setLocationFilter("ALL")}
                                                className={cn(
                                                    "flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border",
                                                    locationFilter === "ALL"
                                                        ? "bg-slate-900 text-white border-slate-900 shadow-xs font-black"
                                                        : "bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100/60"
                                                )}
                                            >
                                                <div className="flex items-center gap-2 truncate">
                                                    <div className={cn("w-2 h-2 rounded-full shrink-0", locationFilter === "ALL" ? "bg-white" : "bg-slate-400")} />
                                                    <span className="truncate">Semua Lokasi</span>
                                                </div>
                                                <span className={cn(
                                                    "px-2 py-0.5 rounded-lg text-[10px] font-mono font-black shrink-0",
                                                    locationFilter === "ALL" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-800"
                                                )}>
                                                    {isClient ? (warehouseMetrics.readyInWarehouseQty + warehouseMetrics.atSupplierQty).toLocaleString("id-ID") : "..."} Unit
                                                </span>
                                            </button>

                                            {/* Button 2: Fisik Ready di Gudang Cibinong */}
                                            <button
                                                type="button"
                                                onClick={() => setLocationFilter(locationFilter === "IN_WAREHOUSE" ? "ALL" : "IN_WAREHOUSE")}
                                                className={cn(
                                                    "flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border",
                                                    locationFilter === "IN_WAREHOUSE"
                                                        ? "bg-emerald-600 text-white border-emerald-600 shadow-xs font-black ring-2 ring-emerald-500/20"
                                                        : "bg-white text-emerald-900 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50"
                                                )}
                                            >
                                                <div className="flex items-center gap-2 truncate">
                                                    <WarehouseIcon className={cn("h-3.5 w-3.5 shrink-0", locationFilter === "IN_WAREHOUSE" ? "text-white" : "text-emerald-600")} />
                                                    <span className="truncate">Fisik di Cibinong</span>
                                                </div>
                                                <span className={cn(
                                                    "px-2 py-0.5 rounded-lg text-[10px] font-mono font-black shrink-0",
                                                    locationFilter === "IN_WAREHOUSE" ? "bg-white/20 text-white" : "bg-emerald-100 text-emerald-800"
                                                )}>
                                                    {isClient ? warehouseMetrics.readyInWarehouseQty.toLocaleString("id-ID") : "..."} Unit
                                                </span>
                                            </button>

                                            {/* Button 3: Masih di Gudang Supplier */}
                                            <button
                                                type="button"
                                                onClick={() => setLocationFilter(locationFilter === "AT_SUPPLIER" ? "ALL" : "AT_SUPPLIER")}
                                                className={cn(
                                                    "flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border",
                                                    locationFilter === "AT_SUPPLIER"
                                                        ? "bg-amber-500 text-white border-amber-500 shadow-xs font-black ring-2 ring-amber-500/20"
                                                        : "bg-white text-amber-900 border-slate-200 hover:border-amber-300 hover:bg-amber-50/50"
                                                )}
                                            >
                                                <div className="flex items-center gap-2 truncate">
                                                    <Truck className={cn("h-3.5 w-3.5 shrink-0", locationFilter === "AT_SUPPLIER" ? "text-white" : "text-amber-600")} />
                                                    <span className="truncate">Gudang Supplier</span>
                                                </div>
                                                <span className={cn(
                                                    "px-2 py-0.5 rounded-lg text-[10px] font-mono font-black shrink-0",
                                                    locationFilter === "AT_SUPPLIER" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-900"
                                                )}>
                                                    {isClient ? warehouseMetrics.atSupplierQty.toLocaleString("id-ID") : "..."} Unit
                                                </span>
                                            </button>
                                        </div>
                                    </div>

                                    {/* Row 3: Search & Extended Filter Toolbar (Strict 1-Line Row) */}
                                    <div className="flex items-center gap-1.5 xl:gap-2 pt-1 border-t border-slate-100 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                        {/* Search Input */}
                                        <div className="relative flex-1 min-w-[130px] md:min-w-[160px] shrink">
                                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                                            <input
                                                value={searchTerm}
                                                onChange={e => setSearchTerm(e.target.value)}
                                                placeholder="Cari nama, SKU, barcode..."
                                                className="w-full h-8 pl-8 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-slate-900 focus:ring-1 focus:ring-slate-900/10 outline-none transition-all"
                                            />
                                            {searchTerm && (
                                                <button
                                                    onClick={() => setSearchTerm("")}
                                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                                                    title="Bersihkan pencarian"
                                                >
                                                    <X className="h-3 w-3" />
                                                </button>
                                            )}
                                        </div>

                                        {/* Dropdown Gudang */}
                                        <select
                                            value={warehouseFilter}
                                            onChange={e => setWarehouseFilter(e.target.value)}
                                            className={cn(
                                                "h-8 px-2.5 py-1 bg-slate-50 border rounded-lg text-xs font-semibold outline-none cursor-pointer transition-all shrink-0 max-w-[130px] truncate",
                                                warehouseFilter !== "ALL"
                                                    ? "border-slate-800 text-slate-900 bg-white ring-1 ring-slate-800/10"
                                                    : "border-slate-200 text-slate-600 hover:border-slate-300 focus:bg-white"
                                            )}
                                            title="Filter Gudang"
                                        >
                                            <option value="ALL">Gudang: Semua</option>
                                            {warehouses.map(w => (
                                                <option key={w.id} value={w.id}>
                                                    Gudang: {w.name}
                                                </option>
                                            ))}
                                        </select>

                                        {/* Dropdown Kategori */}
                                        {availableCategories.length > 0 && (
                                            <select
                                                value={categoryFilter}
                                                onChange={e => setCategoryFilter(e.target.value)}
                                                className={cn(
                                                    "h-8 px-2.5 py-1 bg-slate-50 border rounded-lg text-xs font-semibold outline-none cursor-pointer transition-all shrink-0 max-w-[130px] truncate",
                                                    categoryFilter !== "ALL"
                                                        ? "border-slate-800 text-slate-900 bg-white ring-1 ring-slate-800/10"
                                                        : "border-slate-200 text-slate-600 hover:border-slate-300 focus:bg-white"
                                                )}
                                                title="Filter Kategori"
                                            >
                                                <option value="ALL">Kategori: Semua</option>
                                                {availableCategories.map(cat => (
                                                    <option key={cat} value={cat}>
                                                        Kategori: {cat}
                                                    </option>
                                                ))}
                                            </select>
                                        )}

                                        {/* Dropdown Vendor */}
                                        {availableVendors.length > 0 && (
                                            <select
                                                value={vendorFilter}
                                                onChange={e => setVendorFilter(e.target.value)}
                                                className={cn(
                                                    "h-8 px-2.5 py-1 bg-slate-50 border rounded-lg text-xs font-semibold outline-none cursor-pointer transition-all shrink-0 max-w-[135px] truncate",
                                                    vendorFilter !== "ALL"
                                                        ? "border-slate-800 text-slate-900 bg-white ring-1 ring-slate-800/10"
                                                        : "border-slate-200 text-slate-600 hover:border-slate-300 focus:bg-white"
                                                )}
                                                title="Filter Vendor / Pemasok"
                                            >
                                                <option value="ALL">Vendor: Semua</option>
                                                {availableVendors.map(v => (
                                                    <option key={v} value={v}>
                                                        Vendor: {v}
                                                    </option>
                                                ))}
                                            </select>
                                        )}

                                        {/* Dropdown Sales */}
                                        {availableSales.length > 0 && (
                                            <select
                                                value={salesFilter}
                                                onChange={e => setSalesFilter(e.target.value)}
                                                className={cn(
                                                    "h-8 px-2.5 py-1 bg-slate-50 border rounded-lg text-xs font-semibold outline-none cursor-pointer transition-all shrink-0 max-w-[110px]",
                                                    salesFilter !== "ALL"
                                                        ? "border-slate-800 text-slate-900 bg-white ring-1 ring-slate-800/10"
                                                        : "border-slate-200 text-slate-600 hover:border-slate-300 focus:bg-white"
                                                )}
                                                title="Filter Sales"
                                            >
                                                <option value="ALL">Sales: Semua</option>
                                                {availableSales.map(s => (
                                                    <option key={s} value={s}>
                                                        Sales: {s}
                                                    </option>
                                                ))}
                                            </select>
                                        )}

                                        {/* Dropdown Sortir */}
                                        <select
                                            value={sortBy}
                                            onChange={e => setSortBy(e.target.value as any)}
                                            className={cn(
                                                "h-8 px-2.5 py-1 bg-slate-50 border rounded-lg text-xs font-semibold outline-none cursor-pointer transition-all shrink-0 max-w-[155px] truncate",
                                                sortBy !== "STOCK_FIRST"
                                                    ? "border-slate-800 text-slate-900 bg-white ring-1 ring-slate-800/10"
                                                    : "border-slate-200 text-slate-600 hover:border-slate-300 focus:bg-white"
                                            )}
                                            title="Urutkan tampilan Master Stock"
                                        >
                                            <option value="STOCK_FIRST">Sortir: Ada Stok</option>
                                            <option value="QTY_DESC">Sortir: Terbanyak</option>
                                            <option value="QTY_ASC">Sortir: Terendah/Minus</option>
                                            <option value="NAME_ASC">Sortir: Nama (A-Z)</option>
                                            <option value="SKU_ASC">Sortir: SKU (A-Z)</option>
                                        </select>

                                        {/* Action: Buka / Tutup Rincian */}
                                        <button
                                            onClick={toggleAllExpand}
                                            className="h-8 px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-2xs"
                                            title={allExpanded ? "Tutup Semua Rincian Sub-Stok" : "Buka Semua Rincian Sub-Stok"}
                                        >
                                            {allExpanded ? <ChevronDown className="h-3.5 w-3.5 text-slate-500" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-500" />}
                                            <span>{allExpanded ? "Tutup Rincian" : "Buka Sub-Stok"}</span>
                                        </button>

                                        {/* Action: Reset Filter */}
                                        {isFiltered && (
                                            <button
                                                onClick={resetFilters}
                                                className="h-8 px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 shrink-0 whitespace-nowrap"
                                                title="Reset semua filter"
                                            >
                                                <RotateCcw className="h-3 w-3" />
                                                <span>Reset</span>
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* DESKTOP TABLE VIEW */}
                                <div className="hidden lg:block overflow-auto max-h-[calc(100vh-420px)] min-h-[400px] custom-scrollbar border-b border-slate-100">
                                    <table className="w-full text-xs text-left min-w-[1200px] table-fixed relative">
                                        <thead className="bg-slate-100/80 text-slate-700 border-b border-slate-200 sticky top-0 z-20 shadow-2xs">
                                            <tr>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider w-64 text-slate-700">Barang / SKU</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-left w-48 text-slate-700">Lokasi Fisik Barang</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-left w-52 text-slate-700">Vendor / Ref. LPB</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-center w-24 text-slate-700">Sales</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-right w-36 text-slate-700">Qty Tersedia</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-right w-36 text-slate-700">HPP per Unit</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-right w-36 text-slate-700">Total Nilai</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-right w-32 text-slate-700">Status Lokasi</th>
                                                <th className="px-6 py-3.5 uppercase text-[9.5px] font-extrabold tracking-wider text-center w-36 text-slate-700">Aksi</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {filteredProducts.map((p: any) => {
                                                const matchingStocks = (p.stocks || []).filter((s: any) => {
                                                    if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) return false;
                                                    if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) return false;
                                                    if (salesFilter !== "ALL") {
                                                        const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                                                        if (sp !== salesFilter.trim().toUpperCase()) return false;
                                                    }
                                                    if (locationFilter !== "ALL") {
                                                        const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                                                        if (locationFilter === "IN_WAREHOUSE" && loc.readyInWarehouseQty <= 0) return false;
                                                        if (locationFilter === "AT_SUPPLIER" && loc.atSupplierQty <= 0) return false;
                                                    }
                                                    return true;
                                                });

                                                const activeStocks = statusFilter === "OUT_OF_STOCK"
                                                    ? matchingStocks.filter((s: any) => Number(s.quantity || 0) === 0)
                                                    : statusFilter === "MINUS"
                                                        ? matchingStocks.filter((s: any) => Number(s.quantity || 0) < 0)
                                                        : statusFilter === "LOW_STOCK"
                                                            ? matchingStocks.filter((s: any) => Number(s.quantity || 0) > 0 && Number(s.quantity || 0) <= Number(p.lowStockThreshold || 10))
                                                            : matchingStocks.filter((s: any) => Number(s.quantity || 0) !== 0);

                                                const totalNetQty = matchingStocks.reduce((sum: number, s: any) => sum + Number(s.quantity || 0), 0);
                                                let parentReadyQty = 0;
                                                let parentSupplierQty = 0;
                                                matchingStocks.forEach((s: any) => {
                                                    const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                                                    parentReadyQty += loc.readyInWarehouseQty;
                                                    parentSupplierQty += loc.atSupplierQty;
                                                });

                                                const hasSubStocks = activeStocks.length > 0;
                                                const isExpanded = Boolean(expandedProducts[p.id] && hasSubStocks);
                                                const hasNegative = matchingStocks.some((s: any) => Number(s.quantity || 0) < 0);
                                                
                                                return (
                                                    <React.Fragment key={p.id}>
                                                        {/* Parent Row (Product Level) */}
                                                        <tr 
                                                            className={cn(
                                                                "transition-colors",
                                                                hasSubStocks ? "hover:bg-slate-50/80 cursor-pointer" : "cursor-default",
                                                                isExpanded ? "bg-slate-50/90" : "bg-white"
                                                            )}
                                                            onClick={() => {
                                                                if (hasSubStocks) toggleProduct(p.id);
                                                            }}
                                                        >
                                                            <td className="px-6 py-3.5" colSpan={4}>
                                                                <div className="flex items-center gap-3">
                                                                    {hasSubStocks ? (
                                                                        <div className="p-1 bg-white shadow-2xs border border-slate-200 rounded-md text-slate-500">
                                                                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                                                        </div>
                                                                    ) : (
                                                                        <div className="w-5 text-center text-slate-300 font-bold text-xs">-</div>
                                                                    )}
                                                                    <div>
                                                                        <div className="font-bold text-slate-900 text-sm flex flex-wrap items-center gap-2">
                                                                            <span>{p.name}</span>
                                                                            {hasNegative && (
                                                                                <span className="inline-flex items-center gap-1 bg-rose-50 text-rose-700 px-2 py-0.5 rounded text-[10px] font-bold border border-rose-200">
                                                                                    <AlertTriangle className="h-3 w-3" /> Minus
                                                                                </span>
                                                                            )}
                                                                            {parentReadyQty > 0 && (
                                                                                <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-md text-[10px] font-black border border-emerald-200">
                                                                                    <WarehouseIcon className="h-3 w-3" /> Fisik Cibinong: {isClient ? parentReadyQty.toLocaleString("id-ID") : "..."}
                                                                                </span>
                                                                            )}
                                                                            {parentSupplierQty > 0 && (
                                                                                <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 px-2 py-0.5 rounded-md text-[10px] font-black border border-amber-300">
                                                                                    <Truck className="h-3 w-3" /> Di Gudang Supplier: {isClient ? parentSupplierQty.toLocaleString("id-ID") : "..."}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                                                            {p.sku} {p.category ? `• ${p.category}` : ''} {hasSubStocks ? `• ${activeStocks.length} sub-stok` : ''}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-3.5 text-right">
                                                                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Total Stok Kita</div>
                                                                <div className={cn("text-base font-mono font-extrabold", totalNetQty < 0 ? "text-rose-600" : "text-slate-900")}>
                                                                    {isClient ? totalNetQty.toLocaleString("id-ID") : "..."}
                                                                    <span className="text-[10px] text-slate-400 font-normal ml-1">{p.uom}</span>
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-3.5" colSpan={2}></td>
                                                            <td className="px-6 py-3.5 text-right">
                                                                {!hasSubStocks && (
                                                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold border bg-slate-50 text-slate-500 border-slate-200 whitespace-nowrap">
                                                                        Stok Kosong
                                                                    </span>
                                                                )}
                                                            </td>
                                                            <td className="px-6 py-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                                                                <div className="flex items-center justify-center gap-1">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => { setSelectedProductIdForCard(p.id); setShowStockCard(true); }}
                                                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-indigo-600 bg-indigo-50/80 hover:bg-indigo-100 border border-indigo-200/80 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                                                                        title="Cek Kartu Stok Barang"
                                                                    >
                                                                        <FileText className="h-3.5 w-3.5" />
                                                                        <span>Kartu Stok</span>
                                                                    </button>
                                                                    {isAdmin && !hasSubStocks && warehouses[0] && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setSelectedStockForAdjustment({
                                                                                product: p,
                                                                                stock: matchingStocks[0] || {
                                                                                    warehouseId: warehouseFilter !== "ALL" ? warehouseFilter : warehouses[0].id,
                                                                                    vendorName: vendorFilter !== "ALL" ? vendorFilter : "CIBINONG",
                                                                                    quantity: 0
                                                                                }
                                                                            })}
                                                                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
                                                                            title="Penyesuaian Stok"
                                                                        >
                                                                            <Edit2 className="h-3.5 w-3.5" />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                        
                                                        {/* Child Rows (Sub-Stock Details) */}
                                                        {isExpanded && activeStocks.map((s: any) => {
                                                            const whName = warehouses.find(w => w.id === s.warehouseId)?.name || "CIBINONG";
                                                            const isLow = s.quantity > 0 && s.quantity <= p.lowStockThreshold;
                                                            const isNegative = s.quantity < 0;
                                                            const meta = getStockMetadata(p.id, s.warehouseId, s.vendorName);
                                                            const salesPerson = s.salesPerson || meta.salesPerson || "-";
                                                            const hpp = Math.round(s.hpp || meta.hpp || Number(p.purchasePrice) || 0);
                                                            const totalVal = Math.round(hpp * Number(s.quantity || 0));
                                                            const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                                                            const isAllAtSupplier = loc.atSupplierQty > 0 && loc.readyInWarehouseQty <= 0;
                                                            const isSplitLocation = loc.atSupplierQty > 0 && loc.readyInWarehouseQty > 0;
                                                            
                                                            return (
                                                                <tr key={`${p.id}-${s.id}`} className="bg-slate-50/40 hover:bg-slate-100/60 transition-colors group border-l-2 border-l-slate-300">
                                                                    <td className="px-6 py-2.5 pl-14 text-slate-400 text-xs font-semibold">
                                                                        Sub-Stok
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-left">
                                                                        {isAllAtSupplier ? (
                                                                            <div className="space-y-0.5">
                                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase">
                                                                                    <Truck className="h-3 w-3 shrink-0" /> Di Gudang Supplier
                                                                                </span>
                                                                                <div className="text-[10px] font-bold text-slate-400">
                                                                                    Tujuan: Gudang {whName}
                                                                                </div>
                                                                            </div>
                                                                        ) : isSplitLocation ? (
                                                                            <div className="space-y-1">
                                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-black uppercase">
                                                                                    <WarehouseIcon className="h-3 w-3 shrink-0" /> Di {whName}: {loc.readyInWarehouseQty.toLocaleString("id-ID")}
                                                                                </span>
                                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase">
                                                                                    <Truck className="h-3 w-3 shrink-0" /> Di Supplier: {loc.atSupplierQty.toLocaleString("id-ID")}
                                                                                </span>
                                                                            </div>
                                                                        ) : (
                                                                            <div className="space-y-0.5">
                                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-black uppercase">
                                                                                    <WarehouseIcon className="h-3 w-3 shrink-0" /> Gudang {whName}
                                                                                </span>
                                                                                <div className="text-[10px] font-bold text-emerald-600">
                                                                                    Fisik Ready di Rak
                                                                                </div>
                                                                            </div>
                                                                        )}
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-left">
                                                                        <div className="text-xs text-slate-800 font-bold truncate" title={s.vendorName || "CIBINONG"}>
                                                                            {s.vendorName || "CIBINONG"}
                                                                        </div>
                                                                        {loc.atSupplierQty > 0 && loc.lpbNumbers.length > 0 && (
                                                                            <div className="text-[10px] font-mono font-bold text-amber-700 mt-0.5 truncate" title={loc.lpbNumbers.join(", ")}>
                                                                                Ref: {loc.lpbNumbers.join(", ")}
                                                                            </div>
                                                                        )}
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-center">
                                                                        {salesPerson !== "-" ? (
                                                                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                                                                {salesPerson}
                                                                            </span>
                                                                        ) : <span className="text-slate-300">-</span>}
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-right font-mono font-bold text-xs">
                                                                        <span className={isNegative ? "text-rose-600 font-extrabold" : "text-slate-900"}>
                                                                            {isClient ? Number(s.quantity || 0).toLocaleString("id-ID") : "..."}
                                                                        </span>
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-right font-mono text-slate-600 text-xs">
                                                                        {formatCurrency(hpp)}
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-right font-mono font-bold text-slate-800 text-xs">
                                                                        {formatCurrency(totalVal)}
                                                                    </td>
                                                                    <td className="px-6 py-2.5 text-right">
                                                                        <span className={cn(
                                                                            "px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap",
                                                                            isNegative ? "bg-rose-50 text-rose-700 border-rose-200" 
                                                                            : isAllAtSupplier ? "bg-amber-50 text-amber-800 border-amber-300"
                                                                            : isSplitLocation ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                                            : isLow ? "bg-amber-50 text-amber-700 border-amber-200" 
                                                                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                                        )}>
                                                                            {isNegative ? "Minus" : isAllAtSupplier ? "Di Supplier" : isSplitLocation ? "Cibinong + Supplier" : isLow ? "Low Stock" : "Ready Cibinong"}
                                                                        </span>
                                                                    </td>
                                                                    {isAdmin ? (
                                                                        <td className="px-6 py-2.5 text-center">
                                                                            <div className="flex items-center justify-center gap-1 opacity-85 group-hover:opacity-100 transition-opacity">
                                                                                <button onClick={() => setSelectedStockForAdjustment({ product: p, stock: s })} className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded" title="Penyesuaian Stok"><Edit2 className="h-3.5 w-3.5" /></button>
                                                                                <button onClick={() => setSelectedStockForTransfer({ product: p, stock: s })} className="p-1 text-slate-500 hover:text-violet-600 hover:bg-violet-50 rounded" title="Mutasi"><ArrowLeftRight className="h-3.5 w-3.5" /></button>
                                                                                <button onClick={() => { setSelectedProductIdForCard(p.id); setShowStockCard(true); }} className="p-1 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded" title="Kartu Stok"><FileText className="h-3.5 w-3.5" /></button>
                                                                                <button onClick={() => handleDeleteProduct(p.id)} className="p-1 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded" title="Hapus Produk"><Trash2 className="h-3.5 w-3.5" /></button>
                                                                            </div>
                                                                        </td>
                                                                    ) : (
                                                                        <td className="px-6 py-2.5 text-center">
                                                                            <button onClick={() => { setSelectedProductIdForCard(p.id); setShowStockCard(true); }} className="p-1 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded" title="Kartu Stok"><FileText className="h-3.5 w-3.5" /></button>
                                                                        </td>
                                                                    )}
                                                                </tr>
                                                            );
                                                        })}
                                                    </React.Fragment>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* MOBILE & TABLET CARD VIEW */}
                                <div className="lg:hidden divide-y divide-slate-100 overflow-y-auto max-h-[70vh] custom-scrollbar">
                                    {filteredProducts.map((p: any) => {
                                        const matchingStocks = (p.stocks || []).filter((s: any) => {
                                            if (warehouseFilter !== "ALL" && s.warehouseId !== warehouseFilter) return false;
                                            if (vendorFilter !== "ALL" && String(s.vendorName || "CIBINONG").trim().toLowerCase() !== vendorFilter.trim().toLowerCase()) return false;
                                            if (salesFilter !== "ALL") {
                                                const sp = String(s.salesPerson || getStockMetadata(p.id, s.warehouseId, s.vendorName).salesPerson || "-").trim().toUpperCase();
                                                if (sp !== salesFilter.trim().toUpperCase()) return false;
                                            }
                                            if (locationFilter !== "ALL") {
                                                const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                                                if (locationFilter === "IN_WAREHOUSE" && loc.readyInWarehouseQty <= 0) return false;
                                                if (locationFilter === "AT_SUPPLIER" && loc.atSupplierQty <= 0) return false;
                                            }
                                            return true;
                                        });

                                        const activeStocks = statusFilter === "OUT_OF_STOCK"
                                            ? matchingStocks.filter((s: any) => Number(s.quantity || 0) === 0)
                                            : statusFilter === "MINUS"
                                                ? matchingStocks.filter((s: any) => Number(s.quantity || 0) < 0)
                                                : statusFilter === "LOW_STOCK"
                                                    ? matchingStocks.filter((s: any) => Number(s.quantity || 0) > 0 && Number(s.quantity || 0) <= Number(p.lowStockThreshold || 10))
                                                    : matchingStocks.filter((s: any) => Number(s.quantity || 0) !== 0);

                                        const totalNetQty = matchingStocks.reduce((sum: number, s: any) => sum + Number(s.quantity || 0), 0);
                                        let parentReadyQty = 0;
                                        let parentSupplierQty = 0;
                                        matchingStocks.forEach((s: any) => {
                                            const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                                            parentReadyQty += loc.readyInWarehouseQty;
                                            parentSupplierQty += loc.atSupplierQty;
                                        });
                                        const hasSubStocks = activeStocks.length > 0;
                                        const isExpanded = Boolean(expandedProducts[p.id] && hasSubStocks);
                                        const hasNegative = matchingStocks.some((s: any) => Number(s.quantity || 0) < 0);
                                        
                                        return (
                                            <div key={p.id} className="bg-white">
                                                {/* Parent Card */}
                                                <div 
                                                    className={cn(
                                                        "p-4 flex items-center justify-between transition-colors",
                                                        hasSubStocks ? "cursor-pointer hover:bg-slate-50" : "cursor-default"
                                                    )}
                                                    onClick={() => {
                                                        if (hasSubStocks) toggleProduct(p.id);
                                                    }}
                                                >
                                                    <div className="flex-1 min-w-0 pr-4 space-y-1">
                                                        <div className="font-bold text-slate-900 text-sm flex items-center gap-2">
                                                            <div className="truncate">{p.name}</div>
                                                            {hasNegative && <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0" />}
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            {parentReadyQty > 0 && (
                                                                <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded text-[9px] font-black border border-emerald-200">
                                                                    <WarehouseIcon className="h-2.5 w-2.5" /> Cibinong: {isClient ? parentReadyQty.toLocaleString("id-ID") : "..."}
                                                                </span>
                                                            )}
                                                            {parentSupplierQty > 0 && (
                                                                <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded text-[9px] font-black border border-amber-300">
                                                                    <Truck className="h-2.5 w-2.5" /> Di Supplier: {isClient ? parentSupplierQty.toLocaleString("id-ID") : "..."}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-[11px] font-mono text-slate-400">
                                                            {p.sku} {p.category ? `• ${p.category}` : ''} {hasSubStocks ? `• ${activeStocks.length} sub-stok` : ''}
                                                        </div>
                                                    </div>
                                                    <div className="text-right flex items-center gap-2.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                        <button
                                                            type="button"
                                                            onClick={() => { setSelectedProductIdForCard(p.id); setShowStockCard(true); }}
                                                            className="p-2 text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 rounded-lg transition-colors"
                                                            title="Cek Kartu Stok Barang"
                                                        >
                                                            <FileText className="h-3.5 w-3.5" />
                                                        </button>
                                                        {isAdmin && !hasSubStocks && warehouses[0] && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setSelectedStockForAdjustment({
                                                                    product: p,
                                                                    stock: matchingStocks[0] || {
                                                                        warehouseId: warehouseFilter !== "ALL" ? warehouseFilter : warehouses[0].id,
                                                                        vendorName: vendorFilter !== "ALL" ? vendorFilter : "CIBINONG",
                                                                        quantity: 0
                                                                    }
                                                                })}
                                                                className="p-2 text-slate-500 hover:text-slate-900 bg-white border border-slate-200 rounded-lg transition-colors"
                                                                title="Penyesuaian Stok"
                                                            >
                                                                <Edit2 className="h-3.5 w-3.5" />
                                                            </button>
                                                        )}
                                                        <div
                                                            className="text-right cursor-pointer"
                                                            onClick={() => { if (hasSubStocks) toggleProduct(p.id); }}
                                                        >
                                                            <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Total Stok</div>
                                                            <div className={cn("text-base font-mono font-bold leading-none", totalNetQty < 0 ? "text-rose-600" : "text-slate-900")}>
                                                                {isClient ? totalNetQty.toLocaleString("id-ID") : "..."}
                                                            </div>
                                                        </div>
                                                        {hasSubStocks ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => toggleProduct(p.id)}
                                                                className="text-slate-400 p-1"
                                                                aria-label="Toggle sub-stok"
                                                            >
                                                                {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                                            </button>
                                                        ) : (
                                                            <div className="w-4 text-center text-slate-300">-</div>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Child Cards (Details) */}
                                                {isExpanded && (
                                                    <div className="bg-slate-50/50 border-t border-slate-100 divide-y divide-slate-100">
                                                        {activeStocks.map((s: any) => {
                                                            const whName = warehouses.find(w => w.id === s.warehouseId)?.name || "CIBINONG";
                                                            const isLow = s.quantity > 0 && s.quantity <= p.lowStockThreshold;
                                                            const isNegative = s.quantity < 0;
                                                            const loc = getStockLocation(p.id, s.warehouseId, s.vendorName, Number(s.quantity || 0));
                                                            const isAllAtSupplier = loc.atSupplierQty > 0 && loc.readyInWarehouseQty <= 0;
                                                            const isSplitLocation = loc.atSupplierQty > 0 && loc.readyInWarehouseQty > 0;
                                                            
                                                            return (
                                                                <div key={`${p.id}-${s.id}`} className="p-4 pl-6 space-y-3 relative overflow-hidden">
                                                                    {isNegative && <div className="absolute left-0 top-0 bottom-0 w-1 bg-rose-500" />}
                                                                    <div className="flex justify-between items-start gap-3">
                                                                        <div className="flex-1 min-w-0 space-y-1">
                                                                            <div className="font-bold text-slate-800 text-xs truncate">
                                                                                {s.vendorName || "CIBINONG"}
                                                                            </div>
                                                                            {loc.atSupplierQty > 0 && loc.lpbNumbers.length > 0 && (
                                                                                <div className="text-[10px] font-mono font-bold text-amber-700 truncate">
                                                                                    Ref: {loc.lpbNumbers.join(", ")}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                        <span className={cn(
                                                                            "shrink-0 px-2 py-0.5 rounded text-[10px] font-bold border",
                                                                            isNegative ? "bg-rose-50 text-rose-700 border-rose-200"
                                                                            : isAllAtSupplier ? "bg-amber-100 text-amber-900 border-amber-300"
                                                                            : isSplitLocation ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                                                            : isLow ? "bg-amber-50 text-amber-700 border-amber-200" 
                                                                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                                        )}>
                                                                            {isNegative ? "Minus" : isAllAtSupplier ? "Di Gudang Supplier" : isSplitLocation ? `Cibinong: ${loc.readyInWarehouseQty} | Supplier: ${loc.atSupplierQty}` : `Ready di ${whName}`}
                                                                        </span>
                                                                    </div>
                                                                    
                                                                    <div className="flex items-end justify-between pt-2 border-t border-slate-200/50">
                                                                        <div>
                                                                            <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Qty Sub-Stok</div>
                                                                            <div className={cn("text-lg font-mono font-bold leading-none", isNegative ? "text-rose-600" : "text-slate-900")}>
                                                                                {isClient ? (s.quantity || 0).toLocaleString("id-ID") : "..."} 
                                                                                <span className="text-[10px] text-slate-400 font-normal ml-1">{p.uom}</span>
                                                                            </div>
                                                                        </div>
                                                                        {isAdmin && (
                                                                            <div className="flex items-center gap-1.5">
                                                                                <button onClick={() => setSelectedStockForAdjustment({ product: p, stock: s })} className="p-2 text-slate-400 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-lg shadow-2xs">
                                                                                    <Edit2 className="h-3.5 w-3.5" />
                                                                                </button>
                                                                                <button onClick={() => setSelectedStockForTransfer({ product: p, stock: s })} className="p-2 text-slate-400 hover:text-violet-600 bg-white border border-slate-200 hover:border-violet-300 rounded-lg shadow-2xs">
                                                                                    <ArrowLeftRight className="h-3.5 w-3.5" />
                                                                                </button>
                                                                                <button onClick={() => { setSelectedProductIdForCard(p.id); setShowStockCard(true); }} className="p-2 text-slate-400 hover:text-indigo-600 bg-white border border-slate-200 hover:border-indigo-300 rounded-lg shadow-2xs">
                                                                                    <FileText className="h-3.5 w-3.5" />
                                                                                </button>
                                                                                <button onClick={() => handleDeleteProduct(p.id)} className="p-2 text-slate-400 hover:text-red-600 bg-white border border-slate-200 hover:border-red-300 rounded-lg shadow-2xs">
                                                                                    <Trash2 className="h-3.5 w-3.5" />
                                                                                </button>
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>

                                {filteredProducts.length === 0 && (
                                    <div className="px-6 py-16 text-center flex flex-col items-center justify-center">
                                        <div className="p-3 bg-slate-100 text-slate-400 rounded-2xl mb-3">
                                            <Box className="h-8 w-8" />
                                        </div>
                                        <h4 className="text-sm font-bold text-slate-800">Tidak Ada Produk yang Cocok</h4>
                                        <p className="text-xs text-slate-400 mt-1 max-w-sm">
                                            Tidak ditemukan produk yang memenuhi kriteria pencarian atau filter yang dipilih.
                                        </p>
                                        {isFiltered && (
                                            <button
                                                onClick={resetFilters}
                                                className="mt-4 px-4 py-2 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-2"
                                            >
                                                <RotateCcw className="h-3.5 w-3.5" />
                                                <span>Reset Semua Filter</span>
                                            </button>
                                        )}
                                    </div>
                                )}
                    </div>

                    {showInputModal && <StockInputModal products={initialProducts} warehouses={warehouses} onClose={() => {
                        setShowInputModal(false);
                        window.location.reload();
                    }} />}

                    {selectedStockForAdjustment && (
                        <StockAdjustmentModal
                            product={selectedStockForAdjustment!.product}
                            stock={selectedStockForAdjustment!.stock}
                            onClose={() => {
                                setSelectedStockForAdjustment(null);
                                window.location.reload();
                            }}
                        />
                    )}

                    {selectedStockForTransfer && (
                        <StockTransferModal
                            products={initialProducts}
                            warehouses={warehouses}
                            preselectedProduct={selectedStockForTransfer.product}
                            preselectedStock={selectedStockForTransfer.stock}
                            onClose={() => setSelectedStockForTransfer(null)}
                            onSuccess={() => window.location.reload()}
                        />
                    )}
                </div>
            )}

            {showPreview && (
                <ReportPreviewModal
                    title={previewTitle}
                    data={previewData}
                    onClose={() => setShowPreview(false)}
                    onExport={handleExport}
                />
            )}

            {showStockCard && (
                <StockCardModal
                    initialProductId={selectedProductIdForCard}
                    products={initialProducts}
                    warehouses={warehouses}
                    onClose={() => setShowStockCard(false)}
                />
            )}
        </div>
    );
}
