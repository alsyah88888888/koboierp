"use client";

import { useState, useMemo, useEffect } from "react";
import { callAction } from "@/proxy";

import { Plus, Trash2, X, ClipboardList, Calculator } from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";

interface RequestItem {
    productId?: string;
    itemName: string;
    quantity: number | "";
    estimatedPrice: string;
    discount?: number | "";
    uom?: string;
}

function formatIndoNumber(val: number | string | undefined | null): string {
    if (val === "" || val === undefined || val === null) return "";
    if (typeof val === "number") {
        if (isNaN(val)) return "";
        const parts = String(val).split(".");
        const intFormatted = Number(parts[0]).toLocaleString("id-ID");
        return parts.length > 1 ? `${intFormatted},${parts[1]}` : intFormatted;
    }
    // Indonesian input format: '.' is thousand separator (stripped), ',' is decimal separator
    const cleaned = String(val).replace(/[^\d,]/g, "");
    if (!cleaned) return "";
    const commaIdx = cleaned.indexOf(",");
    if (commaIdx !== -1) {
        const intRaw = cleaned.slice(0, commaIdx);
        const decRaw = cleaned.slice(commaIdx + 1).replace(/,/g, "").slice(0, 6);
        const intNum = intRaw ? parseInt(intRaw, 10) : 0;
        const intFormatted = isNaN(intNum) ? "0" : intNum.toLocaleString("id-ID");
        return `${intFormatted},${decRaw}`;
    }
    const intNum = parseInt(cleaned, 10);
    return isNaN(intNum) ? "" : intNum.toLocaleString("id-ID");
}

function parseNumber(val: string | number | undefined | null): number {
    if (typeof val === "number") return isNaN(val) ? 0 : val;
    if (!val) return 0;
    const s = String(val).trim().replace(/\./g, "").replace(",", ".");
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
}

export function PurchaseRequestModal({ 
    onClose, 
    initialPr,
    products = [],
    warehouses = [],
    vendors = [],
    defaultCategory = "OPERASIONAL"
}: { 
    onClose: () => void,
    initialPr?: any,
    products?: any[],
    warehouses?: any[],
    vendors?: any[],
    defaultCategory?: "OPERASIONAL" | "PEMBELIAN"
}) {
    const isEditing = !!initialPr;
    const [category, setCategory] = useState<"OPERASIONAL" | "PEMBELIAN">(
        initialPr?.category || defaultCategory || "OPERASIONAL"
    );
    const [date, setDate] = useState(initialPr?.date ? new Date(initialPr.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    const [salesPerson, setSalesPerson] = useState(initialPr?.salesPerson || "UMUM");
    const [invoiceNumber, setInvoiceNumber] = useState(initialPr?.invoiceNumber || "");
    const [receiptNumber, setReceiptNumber] = useState(initialPr?.receiptNumber || "");
    const [notes, setNotes] = useState(initialPr?.notes || "");
    const [vendorName, setVendorName] = useState(initialPr?.vendorName || (vendors?.[0]?.name || ""));
    const [warehouseId, setWarehouseId] = useState(initialPr?.warehouseId || (warehouses?.[0]?.id || ""));
    const [taxRate, setTaxRate] = useState<number | "">(initialPr?.taxRate !== undefined ? Number(initialPr.taxRate) : 0);
    const [totalDiscount, setTotalDiscount] = useState<number | "">(initialPr?.totalDiscount !== undefined ? Number(initialPr.totalDiscount) : 0);
    const [salesRefs, setSalesRefs] = useState<any[]>([]);
    const [purchaseRefs, setPurchaseRefs] = useState<any[]>([]);
    const [isSalesDropdownOpen, setIsSalesDropdownOpen] = useState(false);
    const [isPurchaseDropdownOpen, setIsPurchaseDropdownOpen] = useState(false);
    const [salesSearch, setSalesSearch] = useState("");
    const [purchaseSearch, setPurchaseSearch] = useState("");

    // Fetch refs on mount
    useEffect(() => {
        const loadRefs = async () => {
            try {
                const sRes = await callAction("getRecentSalesReferences");
                if (Array.isArray(sRes)) setSalesRefs(sRes);
                const pRes = await callAction("getRecentPurchaseReferences");
                if (Array.isArray(pRes)) setPurchaseRefs(pRes);
            } catch (err) {
                console.error("Error loading refs:", err);
            }
        };
        loadRefs();
    }, []);

    const filteredSalesRefs = salesRefs.filter(r => 
        (r.invoiceNumber || "").toLowerCase().includes(salesSearch.toLowerCase()) || 
        (r.buyerName || "").toLowerCase().includes(salesSearch.toLowerCase())
    ).slice(0, 50);

    const filteredPurchaseRefs = purchaseRefs.filter(r => 
        (r.receiptNumber || "").toLowerCase().includes(purchaseSearch.toLowerCase()) || 
        (r.supplierName || "").toLowerCase().includes(purchaseSearch.toLowerCase())
    ).slice(0, 50);

    const [items, setItems] = useState<RequestItem[]>(
        initialPr?.items?.length > 0 
            ? initialPr.items.map((i: any) => ({
                productId: i.productId || "",
                itemName: i.itemName,
                quantity: i.quantity,
                estimatedPrice: formatIndoNumber(Number(i.estimatedPrice)),
                discount: Number(i.discount || 0),
                uom: i.uom || i.product?.uom || "KARTON"
            }))
            : [{ productId: "", itemName: "", quantity: 1, estimatedPrice: "", discount: 0, uom: "KARTON" }]
    );
    const [isSubmitting, setIsSubmitting] = useState(false);

    const addItem = () => setItems([...items, { productId: "", itemName: "", quantity: 1, estimatedPrice: "", discount: 0, uom: "KARTON" }]);
    const removeItem = (index: number) => setItems(items.filter((_, i) => i !== index));

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...items];
        if (field === 'quantity') {
            const raw = String(value).replace(/\D/g, "");
            (newItems[index] as any)[field] = raw ? parseInt(raw, 10) : "";
        } else if (field === 'estimatedPrice') {
            (newItems[index] as any)[field] = formatIndoNumber(value);
        } else {
            (newItems[index] as any)[field] = value;
        }

        setItems(newItems);
    };

    const totalEstimation = useMemo(() => {
        let gross = 0;
        let itemDiscounts = 0;
        items.forEach(it => {
            const q = Number(it.quantity) || 0;
            const p = parseNumber(it.estimatedPrice);
            const d = Number(it.discount) || 0;
            gross += (q * p);
            itemDiscounts += d;
        });
        const subtotal = gross - itemDiscounts;
        const discNominal = Number(totalDiscount) || 0;
        const dpp = Math.max(0, subtotal - discNominal);
        const taxPercent = Number(taxRate) || 0;
        const taxAmount = taxPercent > 0 ? (taxPercent === 12 ? (dpp * 11 / 12 * 0.12) : (dpp * taxPercent / 100)) : 0;
        return Math.round(dpp + taxAmount);
    }, [items, totalDiscount, taxRate]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const hasEmptyItems = items.some(i => !i.itemName || i.quantity === "" || i.estimatedPrice === "");
        if (hasEmptyItems) {
            alert("Mohon lengkapi nama barang, quantity, dan estimasi harga.");
            return;
        }

        setIsSubmitting(true);
        try {
            const payload = {
                date,
                notes,
                category,
                salesPerson,
                vendorName: category === "PEMBELIAN" ? vendorName : undefined,
                warehouseId: category === "PEMBELIAN" ? warehouseId : undefined,
                taxRate: category === "PEMBELIAN" ? Number(taxRate || 0) : 0,
                totalDiscount: category === "PEMBELIAN" ? Number(totalDiscount || 0) : 0,
                invoiceNumber: invoiceNumber || undefined,
                receiptNumber: receiptNumber || undefined,
                items: items.map(i => ({
                    productId: i.productId || undefined,
                    itemName: i.itemName,
                    quantity: Number(i.quantity),
                    estimatedPrice: parseNumber(i.estimatedPrice),
                    discount: Number(i.discount || 0),
                    uom: i.uom || undefined
                }))
            };

            const res = isEditing 
                ? await callAction("updatePurchaseRequest", initialPr.id, payload)
                : await callAction("createPurchaseRequest", payload);

            if (res.success) {
                alert(res.message || (isEditing ? "Pengajuan diperbarui." : `Pengajuan berhasil dibuat: ${res.prNumber}`));
                onClose();
            } else {
                alert(res.error || "Gagal memproses pengajuan");
            }
        } catch (error: any) {
            alert(error.message || "Gagal memproses pengajuan");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="p-6 border-b flex justify-between items-center bg-slate-50">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-primary/10 rounded-lg">
                            <ClipboardList className="h-6 w-6 text-primary" />
                        </div>
                        <div>
                            <h2 className="text-xl font-bold text-slate-800 uppercase tracking-tight">Pengajuan Pembelian Barang</h2>
                            <p className="text-xs text-slate-500">Pengajuan PO / rencana pembelian barang dagang sebelum menjadi LPB.</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-slate-200 rounded-full transition-colors">
                        <X className="h-6 w-6 text-slate-400" />
                    </button>
                </div>
                <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">

                    <div className="grid md:grid-cols-2 gap-6">
                        {/* Date Picker */}
                        <div className="space-y-2">
                            <label className="text-xs font-black uppercase tracking-widest text-slate-400">Tanggal Pengajuan</label>
                            <input
                                type="date"
                                value={date}
                                onChange={e => setDate(e.target.value)}
                                className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold focus:border-primary outline-none transition-all"
                            />
                        </div>

                        {/* Type Indicator / Category Selector */}
                        <div className="space-y-2">
                            <label className="text-xs font-black uppercase tracking-widest text-slate-400">Tipe Dokumen</label>
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={() => setCategory("OPERASIONAL")}
                                    className={cn(
                                        "p-3.5 rounded-xl border-2 font-black text-xs transition-all flex items-center justify-center gap-2",
                                        category === "OPERASIONAL"
                                            ? "bg-slate-900 border-slate-900 text-white shadow-sm"
                                            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                    )}
                                >
                                    💼 Pengajuan Operasional
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setCategory("PEMBELIAN")}
                                    className={cn(
                                        "p-3.5 rounded-xl border-2 font-black text-xs transition-all flex items-center justify-center gap-2",
                                        category === "PEMBELIAN"
                                            ? "bg-primary border-primary text-white shadow-sm"
                                            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                    )}
                                >
                                    📦 Pembelian Barang (PO)
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Additional Fields for PEMBELIAN */}
                    {category === "PEMBELIAN" && (
                        <div className="space-y-4 p-4 bg-primary/5 rounded-2xl border border-primary/10 animate-in fade-in slide-in-from-top-2 duration-300">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="space-y-1">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Supplier / Vendor</label>
                                    <input
                                        list="vendor-list"
                                        type="text"
                                        placeholder="Ketik / Pilih Supplier..."
                                        value={vendorName}
                                        onChange={e => setVendorName(e.target.value)}
                                        className="w-full p-3 bg-white border-2 border-slate-200 rounded-xl text-sm font-bold focus:border-primary outline-none"
                                    />
                                    <datalist id="vendor-list">
                                        {vendors.map((v: any) => (
                                            <option key={v.id || v.name} value={v.name} />
                                        ))}
                                    </datalist>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Gudang Tujuan</label>
                                    <select
                                        value={warehouseId}
                                        onChange={e => setWarehouseId(e.target.value)}
                                        className="w-full p-3 bg-white border-2 border-slate-200 rounded-xl text-sm font-bold focus:border-primary outline-none"
                                    >
                                        <option value="">Pilih Gudang...</option>
                                        {warehouses.map((w: any) => (
                                            <option key={w.id} value={w.id}>{w.name}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Sales Person</label>
                                    <div className="flex gap-2">
                                        {["BC", "PF", "OWEN", "UMUM"].map((sp) => (
                                            <button
                                                key={sp}
                                                type="button"
                                                onClick={() => setSalesPerson(sp)}
                                                className={cn(
                                                    "flex-1 py-2.5 rounded-xl border-2 font-black text-xs transition-all",
                                                    salesPerson === sp
                                                        ? "bg-slate-900 border-slate-900 text-white shadow-md"
                                                        : "bg-white border-slate-200 text-slate-500 hover:border-slate-300"
                                                )}
                                            >
                                                {sp}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-primary/10">
                                <div className="space-y-1">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">PPN (%)</label>
                                    <div className="flex gap-2">
                                        {[0, 11, 12].map((rate) => (
                                            <button
                                                key={rate}
                                                type="button"
                                                onClick={() => setTaxRate(rate)}
                                                className={cn(
                                                    "flex-1 py-2 rounded-xl border-2 font-bold text-xs transition-all",
                                                    taxRate === rate
                                                        ? "bg-primary border-primary text-white"
                                                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                                )}
                                            >
                                                {rate === 0 ? "Non-PPN (0%)" : rate + "%"}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Diskon Nota / Potongan Total (Rp)</label>
                                    <input
                                        type="text"
                                        placeholder="0"
                                        value={totalDiscount ? Number(totalDiscount).toLocaleString("id-ID") : ""}
                                        onChange={e => {
                                            const raw = e.target.value.replace(/\D/g, "");
                                            setTotalDiscount(raw ? parseInt(raw, 10) : 0);
                                        }}
                                        className="w-full p-2.5 bg-white border-2 border-slate-200 rounded-xl text-sm font-bold text-right font-mono focus:border-primary outline-none"
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Sales Person Selection for Operasional */}
                    {category === "OPERASIONAL" && (
                        <div className="space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                            <div className="space-y-2">
                                <label className="text-xs font-black uppercase tracking-widest text-slate-400">Klasifikasi Operasional</label>
                                <div className="flex flex-wrap gap-3">
                                    {["BC", "PF", "OWEN", "UMUM"].map((sp) => (
                                        <button
                                            key={sp}
                                            type="button"
                                            onClick={() => setSalesPerson(sp)}
                                            className={cn(
                                                "px-6 py-3 rounded-xl border-2 font-black transition-all",
                                                salesPerson === sp
                                                    ? "bg-slate-900 border-slate-900 text-white shadow-lg"
                                                    : "bg-white border-slate-100 text-slate-400 hover:border-slate-200"
                                            )}
                                        >
                                            {sp}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="space-y-2 relative">
                                <label className="text-xs font-black uppercase tracking-widest text-slate-400">No. Penjualan / Invoice (Opsional)</label>
                                <div className="relative">
                                    <button
                                        type="button"
                                        onClick={() => setIsSalesDropdownOpen(!isSalesDropdownOpen)}
                                        className="w-full text-left bg-slate-50 border-2 border-slate-100 rounded-xl p-4 text-sm focus:border-primary focus:ring-4 focus:ring-primary/5 transition-all flex justify-between items-center cursor-pointer min-h-[56px]"
                                    >
                                        <span className="truncate">
                                            {invoiceNumber || "Cari No. Penjualan / SJ..."}
                                        </span>
                                        <span className="text-[10px] text-slate-400">▼</span>
                                    </button>

                                    {isSalesDropdownOpen && (
                                        <>
                                            <div 
                                                className="fixed inset-0 z-40 cursor-default" 
                                                onClick={() => setIsSalesDropdownOpen(false)}
                                            />
                                            <div className="absolute right-0 left-0 mt-1 bg-white border-2 border-slate-200 shadow-2xl rounded-2xl p-2 z-50 max-h-60 overflow-y-auto space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
                                                <input
                                                    type="text"
                                                    placeholder="Cari Invoice/Customer..."
                                                    className="w-full bg-slate-50 border-2 border-slate-100 rounded-lg py-2 px-3 text-sm font-semibold focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                                                    value={salesSearch}
                                                    onChange={(e) => setSalesSearch(e.target.value)}
                                                    onClick={(e) => e.stopPropagation()}
                                                />
                                                <div className="flex justify-between items-center px-1 mb-1">
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Bisa pilih lebih dari satu</span>
                                                    <button type="button" onClick={() => {setIsSalesDropdownOpen(false); setIsPurchaseDropdownOpen(false);}} className="text-xs font-bold text-primary hover:text-primary/80">Tutup</button>
                                                </div>
                                                <div className="space-y-1 max-h-48 overflow-y-auto">
                                                    {filteredSalesRefs.length === 0 ? (
                                                        <div className="p-3 text-[10px] font-bold text-slate-400 text-center uppercase tracking-wider">
                                                            Data tidak ditemukan
                                                        </div>
                                                    ) : (
                                                        filteredSalesRefs.map((ref) => (
                                                            <button
                                                                key={ref.invoiceNumber}
                                                                type="button"
                                                                onClick={() => {
                                                                    const currentInvoices = invoiceNumber ? invoiceNumber.split(',').map((s: string) => s.trim()) : [];
                                                                    if (currentInvoices.includes(ref.invoiceNumber)) {
                                                                        const newInvoices = currentInvoices.filter((r: string) => r !== ref.invoiceNumber);
                                                                        setInvoiceNumber(newInvoices.join(', '));
                                                                    } else {
                                                                        currentInvoices.push(ref.invoiceNumber);
                                                                        setInvoiceNumber(currentInvoices.join(', '));
                                                                        setSalesPerson(ref.salesPerson || salesPerson);
                                                                    }
                                                                    // Keep dropdown open for multiple selections
                                                                }}
                                                                className={`w-full text-left p-3 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer flex flex-col gap-1 border ${(invoiceNumber || '').includes(ref.invoiceNumber) ? 'bg-primary/5 border-primary shadow-sm' : 'border-transparent hover:border-slate-100'}`}
                                                            >
                                                                <span className="text-sm font-bold text-slate-800 tracking-tight">
                                                                    {ref.invoiceNumber}
                                                                </span>
                                                                <span className="text-xs font-medium text-slate-500 leading-none">
                                                                    {ref.buyerName || "No Customer"} • Sales: {ref.salesPerson || "No Sales"}
                                                                </span>
                                                            </button>
                                                        ))
                                                    )}
                                                </div>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>
                            <div className="space-y-2 relative">
                                <label className="text-xs font-black uppercase tracking-widest text-slate-400">No. LPB / Pembelian (Opsional)</label>
                                <div className="relative">
                                    <button
                                        type="button"
                                        onClick={() => setIsPurchaseDropdownOpen(!isPurchaseDropdownOpen)}
                                        className="w-full text-left bg-slate-50 border-2 border-slate-100 rounded-xl p-4 text-sm focus:border-primary focus:ring-4 focus:ring-primary/5 transition-all flex justify-between items-center cursor-pointer min-h-[56px]"
                                    >
                                        <span className="truncate">
                                            {receiptNumber || "Cari No. LPB..."}
                                        </span>
                                        <span className="text-[10px] text-slate-400">▼</span>
                                    </button>

                                    {isPurchaseDropdownOpen && (
                                        <>
                                            <div 
                                                className="fixed inset-0 z-40 cursor-default" 
                                                onClick={() => setIsPurchaseDropdownOpen(false)}
                                            />
                                            <div className="absolute right-0 left-0 mt-1 bg-white border-2 border-slate-200 shadow-2xl rounded-2xl p-2 z-50 max-h-60 overflow-y-auto space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
                                                <input
                                                    type="text"
                                                    placeholder="Cari LPB/Supplier..."
                                                    className="w-full bg-slate-50 border-2 border-slate-100 rounded-lg py-2 px-3 text-sm font-semibold focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                                                    value={purchaseSearch}
                                                    onChange={(e) => setPurchaseSearch(e.target.value)}
                                                    onClick={(e) => e.stopPropagation()}
                                                />
                                                <div className="flex justify-between items-center px-1 mb-1">
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Bisa pilih lebih dari satu</span>
                                                    <button type="button" onClick={() => {setIsSalesDropdownOpen(false); setIsPurchaseDropdownOpen(false);}} className="text-xs font-bold text-primary hover:text-primary/80">Tutup</button>
                                                </div>
                                                <div className="space-y-1 max-h-48 overflow-y-auto">
                                                    {filteredPurchaseRefs.length === 0 ? (
                                                        <div className="p-3 text-[10px] font-bold text-slate-400 text-center uppercase tracking-wider">
                                                            Data tidak ditemukan
                                                        </div>
                                                    ) : (
                                                        filteredPurchaseRefs.map((ref) => (
                                                            <button
                                                                key={ref.receiptNumber}
                                                                type="button"
                                                                onClick={() => {
                                                                    const currentReceipts = receiptNumber ? receiptNumber.split(',').map((s: string) => s.trim()) : [];
                                                                    if (currentReceipts.includes(ref.receiptNumber)) {
                                                                        const newReceipts = currentReceipts.filter((r: string) => r !== ref.receiptNumber);
                                                                        setReceiptNumber(newReceipts.join(', '));
                                                                    } else {
                                                                        currentReceipts.push(ref.receiptNumber);
                                                                        setReceiptNumber(currentReceipts.join(', '));
                                                                    }
                                                                    // Keep dropdown open for multiple selections
                                                                }}
                                                                className={`w-full text-left p-3 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer flex flex-col gap-1 border ${(receiptNumber || '').includes(ref.receiptNumber) ? 'bg-emerald-50 border-emerald-400 shadow-sm' : 'border-transparent hover:border-slate-100'}`}
                                                            >
                                                                <span className="text-sm font-bold text-slate-800 tracking-tight">
                                                                    {ref.receiptNumber}
                                                                </span>
                                                                <span className="text-xs font-medium text-slate-500 leading-none">
                                                                    {ref.supplierName || "No Supplier"} • {ref.date ? new Date(ref.date).toLocaleDateString('id-ID') : ""}
                                                                </span>
                                                            </button>
                                                        ))
                                                    )}
                                                </div>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>
                            <div className="col-span-full">
                                <p className="text-[10px] font-medium text-emerald-600 bg-emerald-50 p-3 rounded-lg border border-emerald-100 flex items-center gap-2">
                                    <span className="text-sm">💡</span> Jika No. Penjualan atau LPB diisi, maka biaya pengajuan ini akan otomatis memotong margin barang di menu Traceability sebagai biaya "Ops".
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Notes Area */}
                    <div className="space-y-2">
                        <label htmlFor="pr-notes" className="text-xs font-black uppercase tracking-widest text-slate-400 cursor-pointer">Keterangan / Alasan Pengajuan</label>
                        <textarea
                            id="pr-notes"
                            name="notes"
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                            placeholder="Contoh: Stok barang sisa sedikit, kebutuhan proyek X..."
                            className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm focus:border-primary focus:ring-4 focus:ring-primary/5 transition-all outline-none min-h-[100px]"
                        />
                    </div>

                    {/* Table Area */}
                    <div className="space-y-4">
                        <div className="flex justify-between items-center">
                            <label className="text-xs font-black uppercase tracking-widest text-slate-400">Daftar Barang yang Diajukan</label>
                            <button
                                type="button"
                                onClick={addItem}
                                className="text-xs font-bold text-primary hover:underline flex items-center gap-1"
                            >
                                <Plus className="h-3 w-3" /> Tambah Baris
                            </button>
                        </div>

                        {/* Desktop Table View */}
                        <div className="hidden md:block table-responsive border-2 border-slate-100 rounded-xl">
                            <table className="w-full text-sm min-w-[600px]">
                                <thead className="bg-slate-50 border-b-2 border-slate-100 uppercase text-[10px] font-black tracking-widest text-slate-400">
                                    <tr>
                                        <th className="px-4 py-4 text-left">Nama Barang</th>
                                        <th className="px-4 py-4 text-right w-24">Qty</th>
                                        <th className="px-4 py-4 text-right w-40">Estimasi</th>
                                        <th className="px-4 py-4 text-right w-40">Total</th>
                                        <th className="w-12"></th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {items.map((item, index) => (
                                        <tr key={index} className="hover:bg-slate-50/50 transition-colors">
                                            <td className="px-4 py-2">
                                                <input
                                                    placeholder="Contoh: Kertas A4..."
                                                    className="w-full p-2 bg-transparent border-none focus:ring-0 text-sm font-medium"
                                                    value={item.itemName}
                                                    onChange={e => updateItem(index, 'itemName', e.target.value)}
                                                />
                                            </td>
                                            <td className="px-4 py-2">
                                                <input
                                                    type="text"
                                                    value={item.quantity ? item.quantity.toLocaleString('id-ID') : ""}
                                                    onChange={e => updateItem(index, 'quantity', e.target.value)}
                                                    className="w-full p-2 bg-transparent border-none text-right focus:ring-0 font-mono"
                                                />
                                            </td>
                                            <td className="px-4 py-2">
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    placeholder="0"
                                                    value={item.estimatedPrice}
                                                    onChange={e => updateItem(index, 'estimatedPrice', e.target.value)}
                                                    className="w-full p-2 bg-transparent border-none text-right focus:ring-0 font-mono"
                                                />
                                            </td>
                                            <td className="px-4 py-2 text-right font-bold text-slate-700">
                                                {formatCurrency(Number(item.quantity || 0) * parseNumber(item.estimatedPrice))}
                                            </td>
                                            <td className="px-2">
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(index)}
                                                    className="p-2 text-slate-300 hover:text-red-500 transition-colors disabled:opacity-30"
                                                    disabled={items.length === 1}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Card View */}
                        <div className="md:hidden space-y-4">
                            {items.map((item, index) => (
                                <div key={index} className="bg-slate-50 p-4 rounded-xl border-2 border-slate-100 space-y-3 relative group">
                                    <div className="space-y-1">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Nama Barang</label>
                                        <input
                                            placeholder="Nama barang..."
                                            className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm font-bold outline-none focus:border-primary"
                                            value={item.itemName}
                                            onChange={e => updateItem(index, 'itemName', e.target.value)}
                                        />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Kuantitas</label>
                                            <input
                                                type="text"
                                                value={item.quantity ? item.quantity.toLocaleString('id-ID') : ""}
                                                onChange={e => updateItem(index, 'quantity', e.target.value)}
                                                className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm font-black outline-none focus:border-primary"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Est. Harga</label>
                                            <input
                                                type="text"
                                                inputMode="decimal"
                                                placeholder="0"
                                                value={item.estimatedPrice}
                                                onChange={e => updateItem(index, 'estimatedPrice', e.target.value)}
                                                className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm font-black outline-none focus:border-primary"
                                            />
                                        </div>
                                    </div>
                                    <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-tighter">Subtotal</span>
                                        <span className="text-sm font-black text-primary">
                                            {formatCurrency(Number(item.quantity || 0) * parseNumber(item.estimatedPrice))}
                                        </span>
                                    </div>
                                    {items.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => removeItem(index)}
                                            className="absolute -top-2 -right-2 bg-white border-2 border-slate-200 p-2 rounded-full text-rose-300 hover:text-rose-500 shadow-sm"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>

                </form>

                {/* Footer */}
                <div className="p-6 border-t bg-slate-50 flex flex-col md:flex-row justify-between items-center gap-4">
                    <div className="flex items-center gap-4">
                        <div className="p-3 bg-white border-2 border-slate-100 rounded-xl flex items-center gap-3">
                            <Calculator className="h-5 w-5 text-slate-400" />
                            <div>
                                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 leading-none">Total Estimasi Pengajuan</p>
                                <p className="text-xl font-black text-primary mt-1">{formatCurrency(totalEstimation)}</p>
                            </div>
                        </div>
                    </div>

                    <div className="flex gap-3 w-full md:w-auto">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 md:flex-none px-8 py-3 rounded-xl font-bold bg-white border-2 border-slate-200 text-slate-600 hover:bg-slate-50 transition-all"
                        >
                            Batal
                        </button>
                        <button
                            onClick={handleSubmit}
                            disabled={isSubmitting}
                            className="flex-1 md:flex-none px-8 py-3 rounded-xl font-bold bg-primary text-white hover:bg-primary/90 shadow-lg shadow-primary/20 transition-all active:scale-95 disabled:opacity-50"
                        >
                            {isSubmitting ? "Mengirim..." : "Kirim Pengajuan"}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
