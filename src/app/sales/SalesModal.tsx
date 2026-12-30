"use client";
import { useState, useEffect, useRef, useMemo } from "react";
import { X, Plus, Trash2, Loader2, Save, Tag, ShoppingCart, FileCheck, Search, Truck, FileText, Eye } from "lucide-react";
import { callAction } from "@/proxy";

import { formatCurrency, cn } from "@/lib/utils";
import {
    NON_ELIGIBLE_SJ_STATUSES,
    computeOrderShipmentProgress,
    type OrderShipmentProgress,
} from "@/lib/utils/sales-order-progress";
import { useDialog } from "@/components/ui/DialogProvider";

interface SalesItem {
    productId: string;
    sku: string;
    quantity: number | string;
    salesPrice: number | string;
    discount: number | string; // Nominal discount per line
    discountPercent?: number | string; // Percentage discount per line
    uom: string;
    vendorName: string;
    orderItemId?: string;
    selectedLotId?: string;
}

export default function SalesModal({ products, warehouses, customers, orders = [], onClose, initialData }: { products: any[], warehouses: any[], customers: any[], orders?: any[], onClose: () => void, initialData?: any }) {
    const { prompt } = useDialog();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    // Header
    const [recipient, setRecipient] = useState("");
    const [buyerName, setBuyerName] = useState("");
    const [warehouseId, setWarehouseId] = useState(Array.isArray(warehouses) && warehouses.length > 0 ? warehouses[0]?.id : "");
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [salesPerson, setSalesPerson] = useState("BC");
    const [poNumber, setPoNumber] = useState("");
    const [invoiceNumber, setInvoiceNumber] = useState("");
    const [taxInvoiceNumber, setTaxInvoiceNumber] = useState(initialData?.taxInvoiceNumber || "");
    const [taxInvoiceDate, setTaxInvoiceDate] = useState(initialData?.taxInvoiceDate ? new Date(initialData.taxInvoiceDate).toISOString().split('T')[0] : "");
    const [vehicleNumber, setVehicleNumber] = useState("");
    const [isManualBuyer, setIsManualBuyer] = useState(false);
    const [selectedOrderId, setSelectedOrderId] = useState(initialData?.orderId || "");

    // Body (Items)
    const [items, setItems] = useState<SalesItem[]>([{ productId: "", sku: "", quantity: 1, salesPrice: 0, discount: 0, discountPercent: "", uom: "", vendorName: "UMUM" }]);

    // Financials
    const [showDiscount, setShowDiscount] = useState(false);
    const [totalDiscount, setTotalDiscount] = useState<number | string>(0);
    const [totalDiscountPercent, setTotalDiscountPercent] = useState<number | string>("");
    const [taxRate, setTaxRate] = useState<number | "">(0);
    const [isPKP, setIsPKP] = useState(false); // false = Non-PKP (KB-TRD), true = PKP (KB-TRN)
    const [isInputIncludePPN, setIsInputIncludePPN] = useState(false); // Mode Input Include PPN
    const [result, setResult] = useState<any>(null);
    const { eligibleOrders, orderProgressById } = useMemo(() => {
        const list = Array.isArray(orders) ? orders : [];
        const progressMap = new Map<string, OrderShipmentProgress>();
        const eligible: Array<{ order: any; progress: OrderShipmentProgress }> = [];

        for (const order of list) {
            if (!order?.id) continue;
            const progress = computeOrderShipmentProgress(order);
            progressMap.set(order.id, progress);
            const status = String(order.status || "").trim().toUpperCase();
            if (!NON_ELIGIBLE_SJ_STATUSES.has(status) && progress.hasRemainingItems) {
                eligible.push({ order, progress });
            }
        }

        return { eligibleOrders: eligible, orderProgressById: progressMap };
    }, [orders]);

    const getOrderItemRemaining = (order: any, orderItem: any): number => {
        const progress = order?.id ? orderProgressById.get(order.id) : undefined;
        if (progress && orderItem?.id && progress.remainingByItemId.has(orderItem.id)) {
            return progress.remainingByItemId.get(orderItem.id) ?? 0;
        }
        return Math.max(0, Number(orderItem?.quantity || 0) - Number(orderItem?.shippedQuantity || 0));
    };

    const [lotsCache, setLotsCache] = useState<Record<string, any[]>>({});
    const fetchedLotsRef = useRef<Set<string>>(new Set());

    // Helper to parse Indonesian numbers (remove dots, replace comma with dot)
    const parseIndoNumber = (val: string | number): number => {
        if (typeof val === 'number') return val;
        if (!val) return 0;
        
        let s = String(val).trim();
        const commaCount = (s.match(/,/g) || []).length;
        
        if (commaCount > 0) {
            return Number(s.replace(/\./g, "").replace(",", ".")) || 0;
        }
        
        const dotCount = (s.match(/\./g) || []).length;
        if (dotCount > 0) {
            const parts = s.split('.');
            const isThousandSeparator = parts.every((part, i) => i === 0 ? (part.length > 0 && part.length <= 3) : part.length === 3);
            if (isThousandSeparator) {
                return Number(s.replace(/\./g, "")) || 0;
            } else {
                return parseFloat(s) || 0;
            }
        }
        
        return Number(s) || 0;
    };

    useEffect(() => {
        if (initialData) {
            setRecipient(initialData.recipient || "");
            setBuyerName(initialData.buyerName || "");
            setWarehouseId(initialData.warehouseId || "");
            setSalesPerson(initialData.salesPerson || "BC");
            setDate(new Date(initialData.createdAt).toISOString().split('T')[0]);
            setPoNumber(initialData.poNumber || "");
            setInvoiceNumber(initialData.invoiceNumber || "");
            setTaxInvoiceNumber(initialData.taxInvoiceNumber || "");
            setTaxInvoiceDate(initialData.taxInvoiceDate ? new Date(initialData.taxInvoiceDate).toISOString().split('T')[0] : "");
            setTotalDiscount(initialData.totalDiscount ? String(initialData.totalDiscount).replace('.', ',') : "0");
            const initTax = Number(initialData.taxRate || 0);
            setTaxRate(initTax);
            setIsPKP(initTax > 0);
            setVehicleNumber(initialData.vehicleNumber || "");

            if (initialData.items && initialData.items.length > 0) {
                setItems(initialData.items.map((i: any) => {
                    const qty = Number(i.quantity) || 0;
                    const price = Number(i.salesPrice) || 0;
                    const discNominal = Number(i.discount || 0);
                    const gross = qty * price;
                    const discPercent = gross > 0 && discNominal > 0 ? Number(((discNominal / gross) * 100).toFixed(2)) : "";

                    return {
                        productId: i.productId,
                        selectedLotId: i.lotAllocations?.[0]?.lotId || "",
                        sku: i.product?.sku || "",
                        quantity: String(i.quantity).replace('.', ','),
                        salesPrice: String(Number(i.salesPrice)).replace('.', ','),
                        discount: String(discNominal).replace('.', ','),
                        discountPercent: String(discPercent).replace('.', ','),
                        uom: i.uom || i.product?.uom || "",
                        vendorName: i.vendorName || "UMUM"
                    };
                }));
            }
            if (Number(initialData.totalDiscount) > 0 || initialData.items.some((i: any) => Number(i.discount) > 0)) {
                setShowDiscount(true);
            }
        }
    }, [initialData?.id]); // Depend on id to prevent re-run on every render

    useEffect(() => {
        items.forEach(async (item) => {
            if (item.productId && !fetchedLotsRef.current.has(item.productId)) {
                fetchedLotsRef.current.add(item.productId);
                try {
                    const lots = await callAction("getAvailableLotsForProductAction", item.productId, item.selectedLotId);
                    if (!lots?.error) {
                        setLotsCache(prev => ({ ...prev, [item.productId]: lots }));
                    }
                } catch (e) {
                    console.error(e);
                }
            }
        });
    }, [items]);

    const addItem = () => setItems([...items, { productId: "", sku: "", quantity: 1, salesPrice: 0, discount: 0, discountPercent: "", uom: "", vendorName: "UMUM" }]);
    const removeItem = (index: number) => setItems(items.filter((_, i) => i !== index));

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...items];

        if (field === 'quantity' || field === 'salesPrice' || field === 'discount') {
            const userDisplayValue = String(value).replace(/[^0-9,.]/g, '');
            (newItems[index] as any)[field] = userDisplayValue;

            if (field === 'quantity' && selectedOrderId && newItems[index].orderItemId) {
                const order = orders.find(o => o.id === selectedOrderId);
                const orderItem = order?.items.find((i: any) => i.id === newItems[index].orderItemId);
                if (orderItem) {
                    const outstanding = getOrderItemRemaining(order, orderItem);
                    const parsedQty = parseIndoNumber(userDisplayValue);
                    if (parsedQty > outstanding) {
                        setError(`Jumlah pengiriman (${parsedQty}) melebihi sisa pesanan (outstanding: ${outstanding}) untuk ${orderItem.product?.name || newItems[index].sku}`);
                    } else {
                        setError("");
                    }
                }
            }

            if (field !== 'discount' && newItems[index].discountPercent !== "" && newItems[index].discountPercent !== undefined) {
                const qty = parseIndoNumber(newItems[index].quantity);
                const price = parseIndoNumber(newItems[index].salesPrice);
                const gross = qty * price;
                newItems[index].discount = Math.round(gross * (Number(newItems[index].discountPercent) / 100));
            }

            if (field === 'discount') {
                newItems[index].discountPercent = "";
            }
        } else if (field === 'discountPercent') {
            newItems[index].discountPercent = value;
            const numVal = Number(value) || 0;
            const qty = parseIndoNumber(newItems[index].quantity);
            const price = parseIndoNumber(newItems[index].salesPrice);
            const gross = qty * price;
            newItems[index].discount = Math.round(gross * (numVal / 100));
        } else if (field === 'sourceLpb') {
            const lot = lotsCache[newItems[index].productId]?.find((l: any) => l.id === value);
            if (lot) {
                newItems[index].selectedLotId = value;
                newItems[index].vendorName = lot.supplierName || "UMUM";
            } else {
                newItems[index].selectedLotId = "";
                newItems[index].vendorName = value; // fallback to vendorName
            }
        } else {
            (newItems[index] as any)[field] = value;
        }

        if (field === "sku") {
            const valStr = String(value).trim().toLowerCase();
            const product = Array.isArray(products) ? products.find(p =>
                (p.sku && p.sku.toLowerCase() === valStr) ||
                (p.barcode && p.barcode.toLowerCase() === valStr) ||
                (p.name && p.name.toLowerCase() === valStr)
            ) : null;
            
            if (product) {
                newItems[index].productId = product.id;
                newItems[index].sku = product.sku;
                newItems[index].uom = product.uom || "";
                if (parseIndoNumber(newItems[index].salesPrice) === 0) {
                    newItems[index].salesPrice = Number(product.price || 0);
                }
                if (product.stocks && product.stocks.length > 0) {
                    newItems[index].vendorName = product.stocks[0].vendorName;
                } else {
                    newItems[index].vendorName = "UMUM";
                }
            } else {
                newItems[index].productId = "";
                newItems[index].vendorName = "UMUM";
            }
        }

        setItems(newItems);
    };

    const handleOrderSelect = (orderId: string) => {
        setSelectedOrderId(orderId);
        const order = orders.find(o => o.id === orderId);
        if (order) {
            setBuyerName(order.buyerName);
            setRecipient(order.recipient);
            setWarehouseId(order.warehouseId);
            setSalesPerson(order.salesPerson || "BC");
            setIsPKP(Number(order.taxRate) > 0);
            setPoNumber(order.poNumber || "");

            const progress = orderProgressById.get(order.id) || computeOrderShipmentProgress(order);
            const newItems = progress.items
                .filter((entry) => entry.remainingQty > 0)
                .map(({ item: i, remainingQty }) => ({
                    productId: i.productId,
                    sku: i.product?.sku || "",
                    quantity: remainingQty,
                    salesPrice: Number(i.salesPrice),
                    discount: Number(i.discount),
                    discountPercent: "",
                    uom: i.uom || i.product?.uom || "",
                    vendorName: "UMUM",
                    orderItemId: i.id
                }));
            if (newItems.length > 0) {
                setItems(newItems);
            }
        }
    };

    const totalQty = useMemo(() => {
        return items.reduce((acc, item) => acc + parseIndoNumber(item.quantity), 0);
    }, [items]);

    const getActualPrice = (p: number) => {
        return (isPKP && isInputIncludePPN) ? (p / 1.11) : p;
    };

    const grossAmount = items.reduce((sum, item) => {
        const q = parseIndoNumber(item.quantity);
        const p = parseIndoNumber(item.salesPrice);
        return sum + (q * getActualPrice(p));
    }, 0);

    const itemDiscounts = items.reduce((sum, item) => {
        return sum + parseIndoNumber(item.discount);
    }, 0);

    const subtotal = grossAmount - itemDiscounts;

    const finalDiscountNominal = useMemo(() => {
        if (totalDiscountPercent !== "" && Number(totalDiscountPercent) > 0) {
            return (subtotal * (Number(totalDiscountPercent) / 100));
        }
        return parseIndoNumber(totalDiscount);
    }, [subtotal, totalDiscountPercent, totalDiscount]);

    const dpp = subtotal - finalDiscountNominal;
    const dppNilaiLain = isPKP ? (dpp * 0.916666666666667) : 0;
    const taxAmount = isPKP ? (dppNilaiLain * 0.12) : 0;
    const grandTotal = Math.round(dpp + taxAmount);

    const handleSubmit = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const hasEmptyItems = items.some(i => !i.productId || !i.quantity);
        if (!recipient || !buyerName || hasEmptyItems) {
            setError("Mohon lengkapi semua data dan isi qty.");
            return;
        }

        // Check for outstanding quantities validation
        if (selectedOrderId) {
            const order = orders.find(o => o.id === selectedOrderId);
            if (order) {
                for (const item of items) {
                    if (item.orderItemId) {
                        const orderItem = order.items.find((i: any) => i.id === item.orderItemId);
                        if (orderItem) {
                            const outstanding = getOrderItemRemaining(order, orderItem);
                            const parsedQty = parseIndoNumber(item.quantity);
                            if (parsedQty > outstanding) {
                                const prodName = orderItem.product?.name || item.sku;
                                setError(`Jumlah pengiriman (${parsedQty}) untuk ${prodName} melebihi sisa pesanan (outstanding: ${outstanding}).`);
                                return;
                            }
                        }
                    }
                }
            }
        }

        setLoading(true);
        setError("");

        try {
            const data = {
                orderId: selectedOrderId,
                recipient,
                buyerName,
                poNumber,
                invoiceNumber: invoiceNumber || null,
                vehicleNumber,
                warehouseId,
                salesPerson,
                isPKP: isPKP,
                totalDiscount: Number(finalDiscountNominal) || 0,
                taxRate: isPKP ? 11 : 0,
                createdAt: new Date(date + 'T12:00:00Z'),
                items: items.map(i => ({
                    productId: i.productId,
                    quantity: parseIndoNumber(i.quantity),
                    salesPrice: getActualPrice(parseIndoNumber(i.salesPrice)),
                    discount: parseIndoNumber(i.discount || 0),
                    uom: i.uom,
                    vendorName: i.vendorName,
                    orderItemId: i.orderItemId,
                    selectedLotId: i.selectedLotId
                }))
            };

            let res;
            if (initialData) {
                res = await callAction("updateSalesDelivery", initialData.id, data);
            } else {
                res = await callAction("createSalesDelivery", data);
            }

            if (res && res.error) {
                setError(res.error);
                setLoading(false);
            } else {
                setResult(res);
            }
        } catch (err: any) {
            setError(err.message || "Gagal menyimpan data.");
            setLoading(false);
        }
    };

    if (result) {
        return (
            <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[110] p-4 backdrop-blur-sm">
                <div className="bg-white border-2 border-primary rounded-xl shadow-2xl w-full max-w-md p-8 text-center space-y-4 animate-in fade-in zoom-in duration-300">
                    <div className="mx-auto w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center border-2 border-emerald-500">
                        <FileCheck className="h-8 w-8 text-emerald-600" />
                    </div>
                    <h2 className="text-2xl font-bold text-slate-900">Penjualan Berhasil!</h2>
                    <p className="text-slate-500 font-medium">No. Form Tracking Anda:</p>
                    <div className="p-4 bg-slate-100 border-2 border-slate-200 rounded-lg font-mono text-xl font-bold text-primary">
                        {result.deliveryNumber}
                    </div>
                    <button
                        onClick={onClose}
                        className="w-full bg-primary text-white py-3 rounded-md hover:bg-primary/90 mt-4 font-bold shadow-lg"
                    >
                        Tutup
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-md z-[100] flex items-start justify-center p-2 sm:p-4 overflow-y-auto custom-scrollbar animate-in fade-in duration-300">
            <div className="bg-white shadow-2xl rounded-3xl w-full max-w-7xl h-auto max-h-[90vh] min-h-[400px] overflow-hidden flex flex-col border border-slate-200 mt-4 sm:mt-10 mb-4 animate-in zoom-in duration-300">
                <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-white shrink-0">
                    <div className="flex items-center gap-5">
                        <div className="p-3.5 bg-primary text-white rounded-2xl shadow-xl shadow-primary/20">
                            <ShoppingCart className="h-6 w-6" />
                        </div>
                        <h2 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-3 uppercase">
                            {initialData ? "Edit Surat Jalan" : "Input Surat Jalan (SJ)"}
                        </h2>
                    </div>
                    <button onClick={onClose} className="p-3 hover:bg-rose-50 hover:text-rose-500 rounded-2xl transition-all">
                        <X className="h-6 w-6 text-slate-400" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto bg-slate-50/30 custom-scrollbar">
                    <div className="p-4 lg:p-6 space-y-6">
                        {!initialData && (
                            <div className="bg-indigo-50 p-6 rounded-[2rem] border border-indigo-100 flex flex-col md:flex-row items-center gap-6">
                                <div className="bg-white p-3 rounded-2xl shadow-sm border border-indigo-100 shrink-0">
                                    <ShoppingCart className="h-6 w-6 text-indigo-600" />
                                </div>
                                <div className="flex-1 space-y-1">
                                    <div className="flex items-center gap-2 mb-1">
                                        <p className="text-[10px] font-black uppercase tracking-widest text-indigo-400">Pilih dari SO Penjualan (Sangat Disarankan)</p>
                                        <div className="bg-indigo-600 text-white px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest">Recommended</div>
                                    </div>
                                    <p className="text-[10px] text-indigo-800/60 mb-2 font-bold uppercase italic">* Tarik data SO agar otomatis mengisi daftar barang dan mengurangi kesalahan input.</p>
                                    <select 
                                        value={selectedOrderId}
                                        onChange={e => handleOrderSelect(e.target.value)}
                                        className="w-full bg-white/80 border-2 border-indigo-100 focus:border-indigo-500 rounded-xl px-4 py-2 text-sm font-black text-slate-900 outline-none transition-all shadow-sm"
                                    >
                                        <option value="">-- BUAT SJ MANUAL (Tanpa Referensi SO) --</option>
                                        {eligibleOrders.map(({ order: o, progress }) => (
                                            <option key={o.id} value={o.id}>
                                                {o.orderNumber} - {o.buyerName} (Sisa {progress.remainingItemsCount}/{progress.totalItems} item • {progress.totalRemainingQty} qty)
                                            </option>
                                        ))}
                                        {eligibleOrders.length === 0 && (
                                            <option value="" disabled>
                                                — Semua PO / SO sudah terkirim penuh —
                                            </option>
                                        )}
                                    </select>
                                </div>
                            </div>
                        )}

                        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
                            <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
                                <div className="lg:col-span-2 space-y-1.5">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Buyer / Customer</label>
                                    <input
                                        list={isManualBuyer ? undefined : "customer-list-sales"}
                                        value={buyerName}
                                        onChange={e => {
                                            const val = e.target.value;
                                            setBuyerName(val);
                                            if (!isManualBuyer) {
                                                const customer = customers.find(c => c.name === val);
                                                if (customer && customer.address) setRecipient(customer.address);
                                            }
                                        }}
                                        onBlur={e => {
                                            const val = e.target.value.trim();
                                            if (val) setBuyerName(val);
                                        }}
                                        className="w-full bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                                        placeholder={isManualBuyer ? "Manual Buyer..." : "Search customer..."}
                                        required
                                    />
                                    {!isManualBuyer && (
                                        <datalist id="customer-list-sales">
                                            {Array.isArray(customers) && customers.map(c => <option key={c.id} value={c.name} />)}
                                        </datalist>
                                    )}
                                </div>
                                <div className="lg:col-span-3 space-y-1.5">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1 flex justify-between items-center">
                                        Ship To / Address
                                        <button 
                                            type="button"
                                            onClick={() => setIsManualBuyer(!isManualBuyer)}
                                            className="text-[9px] bg-slate-100 hover:bg-slate-200 text-slate-500 px-2.5 py-1 rounded-md font-bold uppercase transition-colors flex items-center gap-1"
                                        >
                                            {isManualBuyer ? "Mode Otomatis" : "Input Manual"}
                                        </button>
                                    </label>
                                    <input
                                        value={recipient}
                                        onChange={e => setRecipient(e.target.value)}
                                        placeholder="Address..."
                                        className="w-full bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-medium focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                                        required
                                    />
                                </div>
                            </div>
                            
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="space-y-1.5 min-w-0">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">PO Number / SJ Date</label>
                                    <div className="flex gap-2">
                                        <input
                                            value={poNumber}
                                            onChange={e => setPoNumber(e.target.value)}
                                            placeholder="PO Number"
                                            className="w-full flex-[3] bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all placeholder:text-slate-300 min-w-0"
                                        />
                                        <input
                                            type="date"
                                            value={date}
                                            onChange={e => setDate(e.target.value)}
                                            className="w-full flex-[2] bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2 py-2 rounded-xl text-[13px] font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none cursor-pointer transition-all min-w-0"
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">No. Kendaraan & Invoice</label>
                                    <div className="flex gap-2">
                                        <input
                                            list="vehicle-list-sales"
                                            value={vehicleNumber}
                                            onChange={e => setVehicleNumber(e.target.value)}
                                            placeholder="F 0000 XX"
                                            className="w-full flex-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all placeholder:text-slate-300 min-w-0"
                                        />
                                        <input
                                            value={invoiceNumber}
                                            onChange={e => setInvoiceNumber(e.target.value)}
                                            placeholder="No. Invoice"
                                            className="w-full flex-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all placeholder:text-slate-300 min-w-0"
                                        />
                                    </div>
                                    <datalist id="vehicle-list-sales">
                                        <option value="F 8840 GY - Karno" />
                                        <option value="B 9198 FCM - Kuswara" />
                                        <option value="F 8744 MA - Rahmat. H" />
                                        <option value="F 8065 HI - Carsika" />
                                        <option value="B 9918 TIT - Heru" />
                                        <option value="B 9639 ZAD - Tiyo" />
                                    </datalist>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Gudang & Sales</label>
                                    <div className="flex gap-2">
                                        <select 
                                            value={warehouseId} 
                                            onChange={e => setWarehouseId(e.target.value)} 
                                            className="w-full flex-[2] bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none cursor-pointer transition-all min-w-0" 
                                            required
                                        >
                                            {Array.isArray(warehouses) && warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                        </select>
                                        <select 
                                            value={salesPerson} 
                                            onChange={e => setSalesPerson(e.target.value)} 
                                            className="w-full flex-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-sm font-bold focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none cursor-pointer transition-all min-w-0"
                                        >
                                            <option value="BC">BC</option>
                                            <option value="PF">PF</option>
                                            <option value="OWEN">OWEN</option>
                                        </select>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-between items-center px-1">
                            <div className="flex items-center gap-2">
                                <span className="bg-primary text-white h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-black">2</span>
                                <h3 className="font-black text-slate-800 tracking-tight uppercase text-xs">Daftar Barang</h3>
                            </div>
                            <div className="flex items-center gap-2">
                                <button type="button" onClick={addItem} className="bg-primary text-white px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider hover:bg-slate-900 transition-all flex items-center gap-1.5">
                                    <Plus className="h-3.5 w-3.5" /> Item Baru
                                </button>
                                <button 
                                    type="button" 
                                    onClick={() => setShowDiscount(!showDiscount)} 
                                    className={cn(
                                        "px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all border flex items-center gap-1.5",
                                        showDiscount ? "bg-orange-600 border-orange-600 text-white" : "bg-white border-slate-200 text-slate-500 hover:border-orange-400"
                                    )}
                                >
                                    <Tag className="h-3.5 w-3.5" /> Diskon Item
                                </button>
                                {isPKP && (
                                    <button 
                                        type="button" 
                                        onClick={() => setIsInputIncludePPN(!isInputIncludePPN)} 
                                        className={cn(
                                            "px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all border flex items-center gap-1.5",
                                            isInputIncludePPN ? "bg-emerald-600 border-emerald-600 text-white" : "bg-white border-slate-200 text-slate-500 hover:border-emerald-400"
                                        )}
                                    >
                                        Harga Include PPN
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="hidden lg:flex items-center gap-4 px-4 py-2.5 bg-slate-100/80 rounded-xl text-[9px] font-black uppercase text-slate-500 tracking-widest border border-slate-200">
                            <div className="flex-[4] min-w-0">Product / SKU</div>
                            <div className="flex-[3] min-w-0">Source LPB / Vendor</div>
                            <div className="w-16 text-center">Qty</div>
                            <div className="flex-[2] text-right pr-4">Price</div>
                            {showDiscount && <div className="w-16 text-right pr-2">Disc</div>}
                            <div className={cn(showDiscount ? "flex-[2]" : "flex-[3]", "text-right pr-4")}>Subtotal</div>
                            <div className="w-10 text-center">Del</div>
                        </div>

                        <div className="space-y-1.5 lg:space-y-0.5">
                            {items.map((item, index) => (
                                <div key={index} className="flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-4 px-3 py-2 lg:p-1.5 bg-white lg:bg-transparent lg:border-b border-slate-100 group relative hover:bg-slate-50/50 transition-colors">
                                    <div className="w-full lg:flex-[4] min-w-0">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Product</label>
                                        <div className="relative w-full">
                                            <input
                                                list={`product-list-sales-${index}`}
                                                value={item.sku}
                                                onChange={e => updateItem(index, 'sku', e.target.value)}
                                                className="w-full bg-white border border-slate-200 lg:border-slate-100 px-3 py-1.5 rounded-lg lg:rounded-md text-[13px] font-black outline-none focus:border-primary focus:bg-white focus:shadow-sm transition-all"
                                                placeholder="SKU"
                                                required
                                            />
                                            <datalist id={`product-list-sales-${index}`}>
                                                {Array.isArray(products) && products.map((p: any) => (
                                                    <option key={p.id} value={p.sku}>{p.name} - {p.uom}</option>
                                                ))}
                                            </datalist>
                                            {(() => {
                                                if (selectedOrderId && item.orderItemId) {
                                                    const order = orders.find(o => o.id === selectedOrderId);
                                                    const orderItem = order?.items.find((i: any) => i.id === item.orderItemId);
                                                    if (orderItem) {
                                                        const progress = order?.id ? orderProgressById.get(order.id) : undefined;
                                                        const itemProg = progress?.items.find((p) => p.item?.id === orderItem.id);
                                                        const total = Number(orderItem.quantity);
                                                        const shipped = itemProg ? itemProg.effectiveShipped : Number(orderItem.shippedQuantity || 0);
                                                        const outstanding = itemProg ? itemProg.remainingQty : Math.max(0, total - shipped);
                                                        return (
                                                            <div className="mt-1.5 flex flex-wrap gap-1.5 items-center text-[10px] font-bold">
                                                                <span className="bg-sky-50 text-sky-600 px-1.5 py-0.5 rounded border border-sky-100/80">SO: {total}</span>
                                                                <span className="bg-emerald-50 text-emerald-600 px-1.5 py-0.5 rounded border border-emerald-100/80">Kirim: {shipped}</span>
                                                                <span className="bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded border border-amber-100/80">Sisa: {outstanding}</span>
                                                            </div>
                                                        );
                                                    }
                                                }
                                                return null;
                                            })()}
                                        </div>
                                    </div>

                                    <div className="w-full lg:flex-[3] min-w-0">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Source LPB</label>
                                        <select
                                            value={item.selectedLotId || item.vendorName || ""}
                                            onChange={e => updateItem(index, 'sourceLpb', e.target.value)}
                                            className="w-full lg:bg-white border border-slate-200 lg:border-slate-100 px-2 py-1.5 rounded-lg lg:rounded-md text-[11px] font-bold outline-none focus:border-primary"
                                            required
                                        >
                                            <option value="">Pilih Sumber...</option>
                                            {item.productId && lotsCache[item.productId] && lotsCache[item.productId].length > 0 && (
                                                <optgroup label="Dari Pembelian (LPB)">
                                                    {lotsCache[item.productId]
                                                        .filter((lot: any) => lot.remainingQty > 0 || lot.id === item.selectedLotId)
                                                        .map((lot: any) => (
                                                            <option key={lot.id} value={lot.id}>
                                                                {lot.grNumber} ({lot.remainingQty} {item.uom}) - {lot.supplierName}
                                                            </option>
                                                        ))}
                                                </optgroup>
                                            )}
                                            <optgroup label="Vendor Default">
                                                {item.productId && Array.isArray(products) && products.find(p => p.id === item.productId)?.stocks
                                                    ?.filter((s: any) => s.quantity > 0 || s.vendorName === item.vendorName)
                                                    ?.map((s: any) => (
                                                        <option key={`vendor-${s.vendorName}`} value={s.vendorName}>
                                                            {s.vendorName} (Stok: {s.quantity})
                                                        </option>
                                                    ))}
                                                {!item.productId && <option value="UMUM">UMUM</option>}
                                            </optgroup>
                                        </select>
                                    </div>

                                    <div className="w-full lg:w-16">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block text-center">Qty</label>
                                        <input
                                            type="text"
                                            value={item.quantity}
                                            onChange={e => updateItem(index, "quantity", e.target.value)}
                                            className="w-full bg-white border border-slate-200 lg:border-slate-100 px-1 py-1.5 rounded-lg lg:rounded-md text-[13px] font-black text-center focus:border-primary"
                                            required
                                        />
                                    </div>

                                    <div className="w-full lg:flex-[2]">
                                        <label className="lg:hidden text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 block text-right">Price</label>
                                        <input
                                            type="text"
                                            value={item.salesPrice}
                                            onChange={e => updateItem(index, "salesPrice", e.target.value)}
                                            className="w-full bg-white border border-slate-200 lg:border-slate-100 px-3 py-1.5 rounded-lg lg:rounded-md text-[13px] font-black text-right focus:border-primary pr-4"
                                            required
                                        />
                                    </div>

                                    {showDiscount && (
                                        <div className="w-full lg:w-16">
                                            <label className="lg:hidden text-[9px] font-black text-orange-400 uppercase tracking-widest mb-1 block text-right">Disc</label>
                                            <input
                                                type="text"
                                                value={item.discount}
                                                onChange={e => updateItem(index, "discount", e.target.value)}
                                                className="w-full bg-orange-50 border border-orange-200 lg:border-orange-100 px-1 py-1.5 rounded-lg lg:rounded-md text-[12px] font-black text-right text-orange-600 focus:border-orange-400 pr-2"
                                            />
                                        </div>
                                    )}

                                    <div className={cn("hidden lg:flex items-center justify-end pr-4", showDiscount ? "lg:flex-[2]" : "lg:flex-[3]")}>
                                        <div className="text-[14px] font-black text-slate-800 text-right">
                                            {Math.round(((Number(String(item.quantity).replace(/\./g, '').replace(',', '.')) || 0) * getActualPrice(Number(String(item.salesPrice).replace(/\./g, '').replace(',', '.')) || 0)) - (Number(String(item.discount || 0).replace(/\./g, '').replace(',', '.')) || 0)).toLocaleString('id-ID')}
                                        </div>
                                    </div>

                                    <div className="w-full lg:w-10 flex justify-center">
                                        <button
                                            type="button"
                                            onClick={() => removeItem(index)}
                                            className="p-2 text-rose-300 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-all"
                                            disabled={items.length === 1}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        {error && (
                            <div className="p-3 bg-rose-50 border border-rose-100 rounded-xl text-rose-600 text-[10px] font-black uppercase flex items-center gap-3 animate-fade-up">
                                <div className="h-1.5 w-1.5 bg-rose-500 rounded-full animate-ping"></div>
                                {error}
                            </div>
                        )}

                        <div className="mt-8 border-t-2 border-slate-200 pt-8">
                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                                <div className="lg:col-span-2 hidden lg:block">
                                    <div className="bg-white border border-slate-200 rounded-2xl p-6 h-full flex flex-col justify-center items-center text-slate-400">
                                        <ShoppingCart className="h-12 w-12 mb-2 opacity-20" />
                                        <p className="text-[10px] font-black uppercase tracking-widest text-center">Data Pesanan Penjualan Siap Diproses</p>
                                    </div>
                                </div>

                                <div className="bg-slate-900 text-white p-6 rounded-3xl shadow-2xl relative overflow-hidden">
                                    <div className="absolute top-0 right-0 w-32 h-32 bg-primary/20 rounded-full blur-[40px] -translate-y-1/2 translate-x-1/2"></div>
                                    <div className="relative z-10 space-y-4">
                                        <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500 border-b border-white/5 pb-2 font-mono">Financial Summary</h3>
                                        
                                        <div className="flex justify-between items-center pb-6 border-b border-white/5">
                                        <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">Total (Gross)</span>
                                        <span className="text-base font-black font-mono">Rp {grossAmount.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>

                                        <div className="space-y-1">
                                            <label className="text-[10px] font-bold text-orange-400 uppercase tracking-widest flex justify-between ml-1">
                                                Disc (Item + Global)
                                                <span 
                                                    className="text-[9px] lowercase opacity-50 cursor-pointer"
                                                    onClick={async () => {
                                                        const p = await prompt({
                                                            title: "Diskon Persentase",
                                                            message: "Masukkan nilai persentase diskon untuk paket penjualan ini:",
                                                            defaultValue: String(totalDiscountPercent) || "0",
                                                            showSlider: true
                                                        });
                                                        if(p !== null) setTotalDiscountPercent(Number(p));
                                                    }}
                                                >
                                                    {totalDiscountPercent ? `${totalDiscountPercent}%` : "set freq"}
                                                </span>
                                            </label>
                                            <div className="flex items-center bg-white/5 border border-white/10 rounded-xl px-3 focus-within:border-orange-500/50 transition-all font-mono">
                                                <span className="text-slate-500 font-bold mr-2 text-xs">Rp</span>
                                                <input
                                                    type="text"
                                                    value={totalDiscount}
                                                    onChange={e => setTotalDiscount(e.target.value)}
                                                    className="w-full bg-transparent py-2 text-sm font-black text-white outline-none"
                                                    placeholder="0"
                                                />
                                            </div>
                                            {itemDiscounts > 0 && (
                                                <div className="text-[9px] text-right text-orange-300 font-mono mt-1 opacity-80">
                                                    (Termasuk Disc Item: Rp {itemDiscounts.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex justify-between items-center">
                                        <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">DPP (Total - Disc)</span>
                                        <span className="text-base font-black font-mono">Rp {dpp.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>

                                    {isPKP && (
                                        <>
                                            <div className="flex justify-between items-center">
                                                <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">DPP Nilai Lain</span>
                                                <span className="text-base font-black font-mono">Rp {dppNilaiLain.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                            </div>
                                            <div className="flex justify-between items-center">
                                                <span className="text-[10px] font-black uppercase text-slate-500 tracking-widest">PPN</span>
                                                <span className="text-base font-black font-mono text-rose-400">Rp {taxAmount.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                            </div>
                                        </>
                                    )}


                                        <div className="space-y-2">
                                            <label className="text-[10px] font-bold text-blue-400 uppercase tracking-widest ml-1">Tipe Faktur</label>
                                            <div className="flex gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => { setIsPKP(true); setTaxRate(11); }}
                                                    className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all border ${
                                                        isPKP 
                                                            ? 'bg-blue-500 border-blue-400 text-white shadow-lg shadow-blue-500/30' 
                                                            : 'bg-white/5 border-white/10 text-slate-500 hover:border-blue-400/50'
                                                    }`}
                                                >
                                                    PKP
                                                    <span className="block text-[8px] font-bold opacity-70 mt-0.5">KB-TRN • PPN 12%</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => { setIsPKP(false); setTaxRate(0); }}
                                                    className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all border ${
                                                        !isPKP 
                                                            ? 'bg-slate-600 border-slate-500 text-white shadow-lg shadow-slate-600/30' 
                                                            : 'bg-white/5 border-white/10 text-slate-500 hover:border-slate-400/50'
                                                    }`}
                                                >
                                                    Non PKP
                                                    <span className="block text-[8px] font-bold opacity-70 mt-0.5">KB-TRD • 0%</span>
                                                </button>
                                            </div>
                                        </div>

                                        <div className="pt-4 mt-2 border-t border-white/10">
                                            <div className="flex justify-between items-end mb-1">
                                                <label className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">Total Netto (DPP + PPN)</label>
                                                <span className="text-[9px] text-slate-500 font-bold uppercase tracking-widest mb-1">{totalQty} Items</span>
                                            </div>
                                            <p className="text-3xl font-black text-emerald-400 tracking-tighter leading-none mb-4 font-mono">Rp {grandTotal.toLocaleString('id-ID')}</p>
                                            
                                            <button
                                                onClick={handleSubmit}
                                                disabled={loading}
                                                className="w-full bg-primary text-white py-4 rounded-2xl font-black shadow-2xl shadow-primary/20 hover:bg-slate-800 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-3 overflow-hidden group"
                                            >
                                                {loading ? (
                                                    <Loader2 className="h-5 w-5 animate-spin" />
                                                ) : (
                                                    <>
                                                        <Save className="h-5 w-5 group-hover:scale-110 transition-transform" />
                                                        <span className="text-xs tracking-widest">KONFIRMASI PROSES</span>
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
