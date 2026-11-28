"use client";

import { useState, useEffect, useMemo } from "react";
import { X, Plus, Trash2, ShoppingCart, Tag, Loader2, AlertCircle, ChevronRight, CheckCircle, FileText } from "lucide-react";
import { callAction } from "@/proxy";
import { useDialog } from "@/components/ui/DialogProvider";
import { cn } from "@/lib/utils";

interface PurchaseOrderModalProps {
    products: any[];
    vendors: any[];
    warehouses: any[];
    initialData?: any;
    onClose: () => void;
}

export default function PurchaseOrderModal({ products = [], vendors = [], warehouses = [], initialData, onClose }: PurchaseOrderModalProps) {
    const { alert, prompt } = useDialog();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Form Header State
    const [vendorName, setVendorName] = useState(initialData?.vendorName || (vendors?.[0]?.name || ""));
    const [warehouseId, setWarehouseId] = useState(initialData?.warehouseId || (warehouses?.[0]?.id || ""));
    const [date, setDate] = useState(initialData?.date ? new Date(initialData.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    const [salesPerson, setSalesPerson] = useState(initialData?.salesPerson || "UMUM");
    const [notes, setNotes] = useState(initialData?.notes || "");

    // Items State
    const [items, setItems] = useState<any[]>(
        initialData?.items?.length > 0
            ? initialData.items.map((i: any) => ({
                productId: i.productId || "",
                sku: i.product?.sku || "",
                itemName: i.itemName || i.product?.name || "",
                quantity: i.quantity || 1,
                purchasePrice: Number(i.estimatedPrice || i.purchasePrice || 0),
                discount: Number(i.discount || 0),
                uom: i.uom || i.product?.uom || "KARTON"
            }))
            : [{ productId: "", sku: "", itemName: "", quantity: 1, purchasePrice: 0, discount: 0, uom: "KARTON" }]
    );

    // Tax & Discount State
    const [isPKP, setIsPKP] = useState(Number(initialData?.taxRate || 0) > 0);
    const [taxRate, setTaxRate] = useState<number>(Number(initialData?.taxRate || 0));
    const [isInputIncludePPN, setIsInputIncludePPN] = useState(false);
    const [totalDiscount, setTotalDiscount] = useState<number>(Number(initialData?.totalDiscount || 0));
    const [totalDiscountPercent, setTotalDiscountPercent] = useState<number>(0);
    const [showDiscount, setShowDiscount] = useState<boolean>(
        initialData?.items?.some((i: any) => Number(i.discount || 0) > 0) || false
    );

    const addItem = () => {
        setItems(prev => [...prev, { productId: "", sku: "", itemName: "", quantity: 1, purchasePrice: 0, discount: 0, uom: "KARTON" }]);
    };

    const removeItem = (index: number) => {
        setItems(prev => prev.filter((_, i) => i !== index));
    };

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...items];

        if (field === "sku") {
            newItems[index].sku = value;
            const product = products.find(p => p.sku === value || p.name === value);
            if (product) {
                newItems[index].productId = product.id;
                newItems[index].itemName = product.name;
                newItems[index].uom = product.uom || "KARTON";
                if (!newItems[index].purchasePrice && product.purchasePrice) {
                    newItems[index].purchasePrice = Number(product.purchasePrice);
                }
            }
        } else if (field === "quantity" || field === "purchasePrice" || field === "discount") {
            const raw = String(value).replace(/[^0-9.]/g, "");
            newItems[index][field] = raw === "" ? 0 : Number(raw);
        } else {
            newItems[index][field] = value;
        }

        setItems(newItems);
    };

    // Calculation logic matching SalesOrderModal
    const getActualPrice = (p: number) => {
        return (isPKP && isInputIncludePPN) ? (p / 1.11) : p;
    };

    const grossAmount = items.reduce((acc, item) => acc + (Number(item.quantity || 0) * getActualPrice(Number(item.purchasePrice || 0))), 0);
    const totalItemDiscounts = items.reduce((acc, item) => acc + Number(item.discount || 0), 0);
    const subtotal = grossAmount - totalItemDiscounts;
    const totalDiscountNominal = Number(totalDiscount) || 0;
    const dpp = Math.max(0, subtotal - totalDiscountNominal);
    const dppNilaiLain = taxRate === 12 ? (dpp * (11 / 12)) : dpp;
    const taxAmount = taxRate > 0 ? (dppNilaiLain * (taxRate / 100)) : 0;
    const grandTotal = Math.round(dpp + taxAmount);
    const totalQty = items.reduce((acc, item) => acc + Number(item.quantity || 0), 0);

    useEffect(() => {
        if (totalDiscountPercent > 0) {
            const calculated = Math.round((totalDiscountPercent / 100) * subtotal);
            setTotalDiscount(calculated);
        }
    }, [totalDiscountPercent, subtotal]);

    const handleSubmit = async () => {
        if (!vendorName?.trim()) {
            setError("Nama Supplier / Vendor wajib diisi.");
            return;
        }
        if (!warehouseId) {
            setError("Gudang Tujuan wajib dipilih.");
            return;
        }
        if (items.some(i => !i.itemName?.trim() && !i.sku?.trim())) {
            setError("Ada produk yang belum dipilih atau nama produk kosong.");
            return;
        }
        if (items.some(i => Number(i.quantity) <= 0)) {
            setError("Quantity setiap barang harus lebih dari 0.");
            return;
        }

        setLoading(true);
        setError(null);

        try {
            const payload = {
                date: new Date(date + 'T12:00:00Z'),
                category: "PEMBELIAN",
                salesPerson,
                vendorName: vendorName.trim(),
                warehouseId,
                notes: notes.trim(),
                taxRate: isPKP ? (taxRate > 0 ? taxRate : 11) : 0,
                totalDiscount: totalDiscountNominal,
                items: items.map(i => ({
                    productId: i.productId || null,
                    itemName: i.itemName || i.sku,
                    quantity: Number(i.quantity),
                    estimatedPrice: Math.round(getActualPrice(Number(i.purchasePrice || 0))),
                    discount: Number(i.discount || 0),
                    uom: i.uom || "KARTON"
                }))
            };

            let res;
            if (initialData?.id) {
                res = await callAction("updatePurchaseRequest", initialData.id, payload);
            } else {
                res = await callAction("createPurchaseRequest", payload);
            }

            if (res?.error) throw new Error(res.error);

            await alert({
                title: "Pengajuan Berhasil Disimpan",
                message: `Pengajuan pembelian berhasil ${initialData?.id ? "diperbarui" : "dibuat: " + (res?.prNumber || "")}.\n\nAlur Selanjutnya:\n1. Menunggu ACC Admin\n2. Menunggu ACC Finance (Menjadi PO / LPB)\n3. Barang fisik masuk gudang setelah diverifikasi oleh Gudang.`,
                type: "success"
            });

            onClose();
            window.location.reload();
        } catch (e: any) {
            setError(e.message || "Terjadi kesalahan saat menyimpan pengajuan.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-6xl rounded-[2.5rem] shadow-2xl flex flex-col max-h-[95vh] overflow-hidden border border-slate-200 scale-in-center">
                
                {/* Header */}
                <div className="p-6 lg:p-8 border-b flex justify-between items-center bg-white shrink-0">
                    <div className="flex items-center gap-5">
                        <div className="p-4 bg-indigo-600 rounded-[1.5rem] text-white shadow-xl shadow-indigo-100">
                            <ShoppingCart className="h-7 w-7" />
                        </div>
                        <div>
                            <h2 className="text-2xl font-black text-slate-900 tracking-tight uppercase">
                                {initialData ? "Update Pengajuan Pembelian Barang" : "Buat Pengajuan Pembelian Barang (PO)"}
                            </h2>
                            <div className="flex items-center gap-2 mt-1 flex-wrap">
                                <span className="text-slate-400 text-[10px] font-black uppercase tracking-widest">Alur Pembelian:</span>
                                <span className="px-2 py-0.5 text-[9px] font-black rounded uppercase border bg-indigo-50 text-indigo-600 border-indigo-100">
                                    Pengajuan (PR)
                                </span>
                                <ChevronRight className="h-3 w-3 text-slate-300" />
                                <span className="px-2 py-0.5 text-[9px] font-black rounded uppercase border bg-slate-50 text-slate-400 border-slate-100">
                                    ACC Admin
                                </span>
                                <ChevronRight className="h-3 w-3 text-slate-300" />
                                <span className="px-2 py-0.5 text-[9px] font-black rounded uppercase border bg-slate-50 text-slate-400 border-slate-100">
                                    ACC Finance (PO/LPB)
                                </span>
                                <ChevronRight className="h-3 w-3 text-slate-300" />
                                <span className="px-2 py-0.5 text-[9px] font-black rounded uppercase border bg-slate-50 text-slate-400 border-slate-100">
                                    Verifikasi Gudang
                                </span>
                            </div>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-3 hover:bg-rose-50 hover:text-rose-500 rounded-2xl transition-all group">
                        <X className="h-6 w-6 text-slate-300 group-hover:rotate-90 transition-transform duration-300" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto bg-slate-50/30 custom-scrollbar p-4 lg:p-8 space-y-8">
                    
                    {/* Guidance Alert */}
                    <div className="bg-gradient-to-r from-indigo-50 to-blue-50 border border-indigo-200 rounded-[2rem] p-6 flex items-start gap-5 shadow-sm ring-1 ring-indigo-500/10">
                        <div className="bg-indigo-600 text-white p-3 rounded-2xl shrink-0 shadow-lg shadow-indigo-200">
                            <AlertCircle className="h-5 w-5" />
                        </div>
                        <div className="space-y-1">
                            <p className="text-[11px] font-black text-indigo-900 uppercase tracking-widest flex items-center gap-2">
                                PENTING: ALUR PENGAJUAN PEMBELIAN BARANG (PO)
                            </p>
                            <p className="text-xs text-indigo-800 leading-relaxed font-medium">
                                • Sebelum barang dibeli, Admin/Staff wajib membuat pengajuan pembelian terlebih dahulu.<br/>
                                • Pengajuan akan melalui proses persetujuan (ACC Admin $\rightarrow$ ACC Finance). Setelah di-ACC penuh oleh Finance, resmi diterbitkan nomor PO/LPB.<br/>
                                • <span className="font-bold underline text-indigo-950">Stok fisik gudang TIDAK AKAN bertambah</span> sampai bagian Gudang melakukan verifikasi fisik masuk gudang.
                            </p>
                        </div>
                    </div>

                    {/* Basic Info Grid */}
                    <div className="bg-white border border-slate-200 rounded-[2rem] p-6 shadow-sm">
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                            
                            {/* Supplier / Vendor */}
                            <div className="space-y-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Supplier / Vendor</label>
                                <input
                                    list="vendor-list-orders"
                                    value={vendorName}
                                    onChange={e => setVendorName(e.target.value)}
                                    className="w-full bg-slate-50 border border-slate-100 px-4 py-2.5 rounded-xl text-sm font-black focus:border-indigo-500 outline-none transition-all"
                                    placeholder="Pilih / ketik nama supplier..."
                                />
                                <datalist id="vendor-list-orders">
                                    {vendors.map(v => <option key={v.id} value={v.name} />)}
                                </datalist>
                            </div>

                            {/* Tanggal Pengajuan */}
                            <div className="space-y-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Tanggal Pengajuan</label>
                                <input 
                                    type="date"
                                    value={date}
                                    onChange={e => setDate(e.target.value)}
                                    className="w-full bg-slate-50 border border-slate-100 px-4 py-2.5 rounded-xl text-sm font-black focus:border-indigo-500 outline-none transition-all"
                                />
                            </div>

                            {/* Gudang & Purchasing/Sales */}
                            <div className="space-y-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Gudang Tujuan & PIC</label>
                                <div className="flex gap-2">
                                    <select 
                                        value={warehouseId} 
                                        onChange={e => setWarehouseId(e.target.value)} 
                                        className="w-full bg-slate-50 border border-slate-100 px-3 py-2.5 rounded-xl text-xs font-black focus:border-indigo-500 outline-none"
                                    >
                                        {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                    </select>
                                    <select 
                                        value={salesPerson} 
                                        onChange={e => setSalesPerson(e.target.value)} 
                                        className="w-full bg-slate-50 border border-slate-100 px-3 py-2.5 rounded-xl text-xs font-black focus:border-indigo-500 outline-none"
                                    >
                                        <option value="UMUM">UMUM</option>
                                        <option value="BC">BC</option>
                                        <option value="PF">PF</option>
                                        <option value="OWEN">OWEN</option>
                                    </select>
                                </div>
                            </div>

                            {/* Notes */}
                            <div className="space-y-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">
                                    Catatan / Referensi
                                </label>
                                <input
                                    value={notes}
                                    onChange={e => setNotes(e.target.value)}
                                    placeholder="Catatan pengajuan pembelian..."
                                    className="w-full bg-slate-50 border border-slate-100 px-4 py-2.5 rounded-xl text-sm font-bold focus:border-indigo-500 outline-none transition-all"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Items Section */}
                    <div className="space-y-4">
                        <div className="flex justify-between items-center px-2">
                            <div className="flex items-center gap-3">
                                <div className="bg-slate-900 text-white h-6 w-6 rounded-lg flex items-center justify-center text-[10px] font-black">2</div>
                                <h3 className="font-black text-slate-800 tracking-tight uppercase text-xs">Daftar Barang yang Diajukan</h3>
                            </div>
                            <div className="flex items-center gap-2">
                                <button type="button" onClick={addItem} className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider hover:bg-slate-900 transition-all flex items-center gap-2 shadow-lg shadow-indigo-100 active:scale-95">
                                    <Plus className="h-4 w-4" /> Item Baru
                                </button>
                                <button 
                                    type="button" 
                                    onClick={() => setShowDiscount(!showDiscount)} 
                                    className={cn(
                                        "px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border flex items-center gap-2",
                                        showDiscount ? "bg-orange-600 border-orange-600 text-white shadow-lg shadow-orange-100" : "bg-white border-slate-200 text-slate-500 hover:border-orange-400"
                                    )}
                                >
                                    <Tag className="h-4 w-4" /> Diskon Item
                                </button>
                                {isPKP && (
                                    <button 
                                        type="button" 
                                        onClick={() => setIsInputIncludePPN(!isInputIncludePPN)} 
                                        className={cn(
                                            "px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border flex items-center gap-2",
                                            isInputIncludePPN ? "bg-emerald-600 border-emerald-600 text-white shadow-lg shadow-emerald-100" : "bg-white border-slate-200 text-slate-500 hover:border-emerald-400"
                                        )}
                                    >
                                        Harga Include PPN
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Table Header */}
                        <div className="hidden lg:flex items-center gap-4 px-6 py-3 bg-slate-100/80 rounded-2xl text-[9px] font-black uppercase text-slate-500 tracking-widest border border-slate-200/50">
                            <div className="flex-[3] min-w-0">Product / SKU</div>
                            <div className="flex-[3] min-w-0">Nama Barang</div>
                            <div className="w-20 text-center">Qty</div>
                            <div className="w-24 text-center">Satuan</div>
                            <div className="flex-[2] text-right pr-4">Estimasi Harga Beli</div>
                            {showDiscount && <div className="w-20 text-right pr-2">Disc</div>}
                            <div className={cn(showDiscount ? "flex-[2]" : "flex-[3]", "text-right pr-6")}>Subtotal</div>
                            <div className="w-12 text-center text-rose-400">Del</div>
                        </div>

                        {/* Items Rows */}
                        <div className="space-y-2 lg:space-y-1">
                            {items.map((item, index) => (
                                <div key={index} className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-4 px-4 py-3 lg:p-2 bg-white border border-slate-100 lg:border-slate-200 rounded-2xl lg:rounded-xl hover:border-indigo-300 transition-all group shadow-sm">
                                    
                                    {/* SKU with Datalist */}
                                    <div className="w-full lg:flex-[3] min-w-0">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block">SKU / Cari Produk</label>
                                        <input
                                            list={`product-list-po-${index}`}
                                            value={item.sku}
                                            onChange={e => updateItem(index, 'sku', e.target.value)}
                                            className={cn("w-full bg-slate-50 border px-3 py-2 rounded-lg text-sm font-black outline-none transition-all", item.productId ? "border-transparent focus:bg-white focus:border-indigo-500" : "border-amber-300 focus:border-amber-500")}
                                            placeholder="SKU dari Master..."
                                        />
                                        <datalist id={`product-list-po-${index}`}>
                                            {products.map(p => <option key={p.id} value={p.sku}>{p.name}</option>)}
                                        </datalist>
                                    </div>

                                    {/* Nama Barang */}
                                    <div className="w-full lg:flex-[3] min-w-0">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Nama Barang</label>
                                        <input
                                            value={item.itemName}
                                            onChange={e => updateItem(index, 'itemName', e.target.value)}
                                            className="w-full bg-slate-50 border border-transparent px-3 py-2 rounded-lg text-xs font-bold outline-none focus:bg-white focus:border-indigo-500"
                                            placeholder="Nama barang..."
                                        />
                                    </div>

                                    {/* Qty */}
                                    <div className="w-full lg:w-20">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block text-center">Qty</label>
                                        <input
                                            type="number"
                                            value={item.quantity}
                                            onChange={e => updateItem(index, "quantity", e.target.value)}
                                            className="w-full bg-slate-50 border border-transparent px-1 py-2 rounded-lg text-sm font-black text-center focus:bg-white focus:border-indigo-500"
                                        />
                                    </div>

                                    {/* UOM */}
                                    <div className="w-full lg:w-24">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block text-center">Satuan</label>
                                        <input
                                            value={item.uom}
                                            onChange={e => updateItem(index, "uom", e.target.value)}
                                            className="w-full bg-slate-50 border border-transparent px-2 py-2 rounded-lg text-xs font-bold text-center focus:bg-white focus:border-indigo-500 uppercase"
                                            placeholder="KARTON"
                                        />
                                    </div>

                                    {/* Purchase Price */}
                                    <div className="w-full lg:flex-[2]">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block text-right">Harga Beli</label>
                                        <input
                                            type="number"
                                            value={item.purchasePrice}
                                            onChange={e => updateItem(index, "purchasePrice", e.target.value)}
                                            className="w-full bg-slate-50 border border-transparent px-3 py-2 rounded-lg text-sm font-black text-right focus:bg-white focus:border-indigo-500 pr-4"
                                            placeholder="0"
                                        />
                                    </div>

                                    {/* Item Discount */}
                                    {showDiscount && (
                                        <div className="w-full lg:w-20">
                                            <label className="lg:hidden text-[9px] font-black text-orange-400 uppercase tracking-widest mb-1 block text-right">Disc</label>
                                            <input
                                                type="number"
                                                value={item.discount}
                                                onChange={e => updateItem(index, "discount", e.target.value)}
                                                className="w-full bg-orange-50 border border-transparent px-1 py-2 rounded-lg text-xs font-black text-right text-orange-600 focus:bg-white focus:border-orange-500 pr-2"
                                            />
                                        </div>
                                    )}

                                    {/* Subtotal */}
                                    <div className={cn("hidden lg:flex items-center justify-end pr-6", showDiscount ? "lg:flex-[2]" : "lg:flex-[3]")}>
                                        <div className="text-sm font-black text-slate-800 text-right font-mono">
                                            {((Number(item.quantity) * getActualPrice(Number(item.purchasePrice))) - Number(item.discount || 0)).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </div>
                                    </div>

                                    {/* Delete Button */}
                                    <div className="w-full lg:w-12 flex justify-center">
                                        <button
                                            type="button"
                                            onClick={() => removeItem(index)}
                                            className="p-2 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                                            disabled={items.length === 1}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        
                        {error && (
                            <div className="p-4 bg-rose-50 border border-rose-100 rounded-2xl text-rose-600 text-[11px] font-black uppercase flex items-center gap-3 animate-fade-up">
                                <div className="h-2 w-2 bg-rose-500 rounded-full animate-ping"></div>
                                {error}
                            </div>
                        )}
                    </div>

                    {/* Summary Card */}
                    <div className="mt-6">
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
                            <div className="lg:col-span-2 hidden lg:block">
                                <div className="bg-white border border-slate-200 rounded-[2.5rem] p-10 h-full flex flex-col justify-center items-center text-slate-400 shadow-sm">
                                    <FileText className="h-16 w-16 mb-4 opacity-10" />
                                    <p className="text-[11px] font-black uppercase tracking-[0.3em] text-center opacity-40 italic">
                                        Pastikan data pengajuan barang dan supplier sudah sesuai sebelum mengajukan ke Admin.
                                    </p>
                                </div>
                            </div>

                            <div className="bg-slate-900 text-white p-8 rounded-[2.5rem] shadow-2xl relative overflow-hidden ring-1 ring-white/10">
                                <div className="absolute top-0 right-0 w-40 h-40 bg-indigo-500/20 rounded-full blur-[60px] -translate-y-1/2 translate-x-1/2"></div>
                                <div className="relative z-10 space-y-6">
                                    <h3 className="text-[11px] font-black uppercase tracking-[0.2em] text-slate-500 border-b border-white/5 pb-3 font-mono">
                                        Financial Summary
                                    </h3>
                                    
                                    <div className="flex justify-between items-center pb-6 border-b border-white/5">
                                        <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">Total (Gross)</span>
                                        <span className="text-base font-black font-mono">Rp {grossAmount.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-[11px] font-bold text-orange-400 uppercase tracking-widest flex justify-between ml-1">
                                            Disc (Item + Global)
                                            <span className="text-[10px] lowercase opacity-40 cursor-pointer hover:opacity-100 transition-opacity" onClick={async () => {
                                                const p = await prompt({ title: "Diskon %", message: "Masukkan % diskon:", defaultValue: String(totalDiscountPercent) || "0", showSlider: true });
                                                if(p !== null) setTotalDiscountPercent(Number(p));
                                            }}> {totalDiscountPercent ? `${totalDiscountPercent}%` : "set %"} </span>
                                        </label>
                                        <div className="flex items-center bg-white/5 border border-white/10 rounded-2xl px-4 font-mono">
                                            <span className="text-slate-600 font-black mr-2 text-sm">Rp</span>
                                            <input type="number" value={totalDiscount} onChange={e => setTotalDiscount(Number(e.target.value))} className="w-full bg-transparent py-3 text-base font-black text-white outline-none" placeholder="0" />
                                        </div>
                                        {totalItemDiscounts > 0 && (
                                            <div className="text-[10px] text-right text-orange-300 font-mono mt-1 opacity-80">
                                                (Termasuk Disc Item: Rp {totalItemDiscounts.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex justify-between items-center">
                                        <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">DPP (Total - Disc)</span>
                                        <span className="text-base font-black font-mono">Rp {dpp.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>

                                    {taxRate > 0 && taxRate === 12 && (
                                        <div className="flex justify-between items-center">
                                            <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">DPP Nilai Lain</span>
                                            <span className="text-base font-black font-mono">Rp {dppNilaiLain.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                    )}

                                    {taxRate > 0 && (
                                        <div className="flex justify-between items-center">
                                            <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">PPN</span>
                                            <span className="text-base font-black font-mono text-rose-400">Rp {taxAmount.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                    )}

                                    <div className="space-y-3">
                                        <label className="text-[11px] font-bold text-indigo-400 uppercase tracking-widest ml-1">Tipe Faktur</label>
                                        <div className="flex gap-3">
                                            <button 
                                                type="button" 
                                                onClick={() => { setIsPKP(true); setTaxRate(11); }} 
                                                className={cn("flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border", isPKP ? 'bg-indigo-600 border-indigo-500 text-white shadow-xl shadow-indigo-600/30' : 'bg-white/5 border-white/10 text-slate-600')}
                                            > 
                                                PKP (PPN) 
                                            </button>
                                            <button 
                                                type="button" 
                                                onClick={() => { setIsPKP(false); setTaxRate(0); }} 
                                                className={cn("flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border", !isPKP ? 'bg-slate-700 border-slate-600 text-white shadow-xl shadow-slate-700/30' : 'bg-white/5 border-white/10 text-slate-600')}
                                            > 
                                                Non PKP 
                                            </button>
                                        </div>
                                    </div>

                                    <div className="pt-6 mt-4 border-t border-white/10">
                                        <div className="flex justify-between items-end mb-1.5">
                                            <label className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">Total Netto (DPP + PPN)</label>
                                            <span className="text-[10px] text-slate-600 font-black uppercase tracking-widest mb-1">{totalQty} Items</span>
                                        </div>
                                        <p className="text-4xl font-black text-emerald-400 tracking-tighter leading-none font-mono">Rp {grandTotal.toLocaleString('id-ID')}</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer Buttons */}
                <div className="p-8 border-t flex flex-col md:flex-row justify-end gap-4 bg-white shrink-0">
                    <button onClick={onClose} disabled={loading} className="px-8 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest text-slate-400 hover:bg-slate-100 transition-all">
                        Batal
                    </button>
                    <button 
                        onClick={handleSubmit} 
                        disabled={loading}
                        className="px-8 py-4 rounded-2xl bg-primary text-white text-[10px] font-black uppercase tracking-widest hover:bg-slate-900 transition-all flex items-center justify-center gap-2 shadow-xl shadow-primary/20 active:scale-95 group"
                    >
                        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle className="h-5 w-5 group-hover:scale-110 transition-transform" />}
                        {initialData ? "Simpan Perubahan Pengajuan" : "Ajukan Pembelian Barang (PO)"}
                    </button>
                </div>
            </div>
        </div>
    );
}
