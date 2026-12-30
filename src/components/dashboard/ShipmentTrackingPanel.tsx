"use client";

import React, { useState, useEffect } from "react";
import {
    Search,
    Truck,
    Package,
    CheckCircle2,
    Clock,
    MapPin,
    AlertTriangle,
    Plus,
    Trash2,
    Copy,
    Check,
    RefreshCw,
    X,
    ArrowRight,
    FileText,
    User as UserIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { callAction } from "@/proxy";

export type DeliveryStage =
    | "ISSUED"
    | "PREPARING"
    | "ON_DELIVERY"
    | "ARRIVED"
    | "DELIVERED"
    | "DELAYED";

export interface TrackingEventItem {
    id: string;
    status: string;
    title: string;
    location: string | null;
    actorName: string | null;
    notes: string | null;
    eventTime: string;
    operatorName: string | null;
    isSystem: boolean;
}

export interface ShipmentTrackingRecord {
    id: string;
    deliveryNumber: string;
    invoiceNumber: string | null;
    poNumber: string | null;
    buyerName: string;
    recipient: string;
    salesPerson: string;
    vehicleNumber: string;
    warehouseName: string;
    date: string;
    createdAt: string | null;
    paymentStatus: string;
    deliveryStatus: DeliveryStage;
    totalQty: number;
    items: Array<{
        id: string;
        name: string;
        sku: string;
        quantity: number;
        uom: string;
    }>;
    latestEventTime: string;
    latestEventTitle: string;
    timeline: TrackingEventItem[];
}

export const STAGE_CONFIG: Record<
    DeliveryStage,
    {
        label: string;
        shortLabel: string;
        badgeClass: string;
        dotClass: string;
        actorLabel: string;
        actorPlaceholder: string;
        locationPlaceholder: string;
        nextStage?: DeliveryStage;
    }
> = {
    ISSUED: {
        label: "Surat Jalan Diterbitkan",
        shortLabel: "SJ Terbit",
        badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
        dotClass: "bg-slate-500",
        actorLabel: "Petugas Admin",
        actorPlaceholder: "Nama admin penerbit SJ",
        locationPlaceholder: "Gudang Cibinong",
        nextStage: "PREPARING",
    },
    PREPARING: {
        label: "Disiapkan / Muat di Gudang",
        shortLabel: "Disiapkan",
        badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
        dotClass: "bg-amber-500",
        actorLabel: "Petugas Gudang / Checker",
        actorPlaceholder: "Contoh: Fatia / Tim Muat Gudang",
        locationPlaceholder: "Gudang Cibinong",
        nextStage: "ON_DELIVERY",
    },
    ON_DELIVERY: {
        label: "Dalam Perjalanan (On Delivery)",
        shortLabel: "Di Jalan",
        badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
        dotClass: "bg-blue-600",
        actorLabel: "Supir / Ekspedisi & Plat Mobil",
        actorPlaceholder: "Contoh: Rohman (B 9123 KBI) / Ekspedisi",
        locationPlaceholder: "Contoh: Tol Jagorawi menuju Tangerang",
        nextStage: "ARRIVED",
    },
    ARRIVED: {
        label: "Tiba di Tujuan / Bongkar",
        shortLabel: "Tiba / Bongkar",
        badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
        dotClass: "bg-indigo-600",
        actorLabel: "Supir / Helper",
        actorPlaceholder: "Contoh: Rohman + Helper",
        locationPlaceholder: "Kota / Gudang Customer",
        nextStage: "DELIVERED",
    },
    DELIVERED: {
        label: "Diterima Customer (Delivered)",
        shortLabel: "Diterima",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
        dotClass: "bg-emerald-600",
        actorLabel: "Nama Penerima Barang",
        actorPlaceholder: "Contoh: Bu Tania / Kepala Gudang",
        locationPlaceholder: "Contoh: Tangerang / Sunter",
    },
    DELAYED: {
        label: "Tertunda / Kendala Pengiriman",
        shortLabel: "Kendala",
        badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
        dotClass: "bg-rose-600",
        actorLabel: "Supir / PIC",
        actorPlaceholder: "Nama supir / petugas",
        locationPlaceholder: "Lokasi kendala",
        nextStage: "ON_DELIVERY",
    },
};

function formatDateTimeID(iso: string) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "-";
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${dd}-${mm}-${yyyy} ${hh}:${min}`;
}

function toLocalDateTimeInput(date = new Date()) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function ShipmentTimelineDetail({
    shipment,
    canUpdate,
    onShipmentUpdated,
}: {
    shipment: ShipmentTrackingRecord;
    canUpdate: boolean;
    onShipmentUpdated: (updated: ShipmentTrackingRecord) => void;
}) {
    const [showUpdateForm, setShowUpdateForm] = useState(false);
    const [formStatus, setFormStatus] = useState<DeliveryStage>("PREPARING");
    const [formLocation, setFormLocation] = useState("");
    const [formActor, setFormActor] = useState("");
    const [formNotes, setFormNotes] = useState("");
    const [formTime, setFormTime] = useState(toLocalDateTimeInput());
    const [submitting, setSubmitting] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        setShowUpdateForm(false);
    }, [shipment.id]);

    const currentMeta = STAGE_CONFIG[shipment.deliveryStatus] || STAGE_CONFIG.ISSUED;
    const nextStage = currentMeta.nextStage;

    const openFormForStage = (stage: DeliveryStage) => {
        setFormStatus(stage);
        setFormTime(toLocalDateTimeInput());
        setFormNotes("");
        if (stage === "PREPARING") {
            setFormLocation(shipment.warehouseName || "GUDANG CIBINONG");
            setFormActor("");
        } else if (stage === "ON_DELIVERY") {
            setFormLocation("");
            setFormActor(shipment.vehicleNumber && shipment.vehicleNumber !== "-" ? shipment.vehicleNumber : "");
        } else if (stage === "ARRIVED" || stage === "DELIVERED") {
            const addrHint = (shipment.recipient || "").split("\n")[0].slice(0, 60);
            setFormLocation(addrHint || shipment.buyerName);
            setFormActor("");
        } else {
            setFormLocation("");
            setFormActor("");
        }
        setShowUpdateForm(true);
    };

    const handleSubmitUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (formStatus === "DELIVERED" && !formActor.trim()) {
            alert("Mohon isi Nama Penerima Barang saat menandai status Diterima Customer.");
            return;
        }
        setSubmitting(true);
        try {
            const res = await callAction("addDeliveryTrackingEvent", {
                deliveryId: shipment.id,
                status: formStatus,
                location: formLocation.trim(),
                actorName: formActor.trim(),
                notes: formNotes.trim(),
                eventTime: formTime ? new Date(formTime).toISOString() : new Date().toISOString(),
            });
            if (res?.error) {
                alert(res.error);
                return;
            }
            if (res?.shipment) {
                onShipmentUpdated(res.shipment);
            }
            setShowUpdateForm(false);
        } catch (err: any) {
            alert(err?.message || "Gagal memperbarui status pengiriman.");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDeleteCheckpoint = async (eventId: string) => {
        if (!confirm("Hapus riwayat checkpoint pengiriman ini?")) return;
        setDeletingId(eventId);
        try {
            const res = await callAction("deleteDeliveryTrackingEvent", eventId);
            if (res?.error) {
                alert(res.error);
                return;
            }
            if (res?.shipment) {
                onShipmentUpdated(res.shipment);
            }
        } catch (err: any) {
            alert(err?.message || "Gagal menghapus checkpoint.");
        } finally {
            setDeletingId(null);
        }
    };

    const handleCopyTracking = () => {
        const lines = [
            `*STATUS PENGIRIMAN — PT. KOLA BORASI INDONESIA*`,
            `No. SJ: ${shipment.deliveryNumber}`,
            shipment.invoiceNumber ? `No. Invoice: ${shipment.invoiceNumber}` : null,
            `Customer: ${shipment.buyerName}`,
            `Status Terkini: ${currentMeta.label}`,
            ``,
            `*Riwayat Pengiriman:*`,
            ...shipment.timeline.map(
                (ev) => `• ${formatDateTimeID(ev.eventTime)} — ${ev.title}${ev.notes ? ` (${ev.notes})` : ""}`
            ),
        ].filter((v) => v !== null);
        navigator.clipboard?.writeText(lines.join("\n"));
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const activeFormMeta = STAGE_CONFIG[formStatus] || STAGE_CONFIG.PREPARING;

    return (
        <div className="flex flex-col h-full">
            {/* Shipment Header Info */}
            <div className="p-5 md:p-6 border-b border-slate-100 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-black text-slate-900 bg-white px-2.5 py-1 rounded-lg border border-slate-200">
                                {shipment.deliveryNumber}
                            </span>
                            {shipment.invoiceNumber && (
                                <span className="font-mono text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100">
                                    {shipment.invoiceNumber}
                                </span>
                            )}
                            <span
                                className={cn(
                                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border",
                                    currentMeta.badgeClass
                                )}
                            >
                                <span className={cn("h-1.5 w-1.5 rounded-full", currentMeta.dotClass)} />
                                {currentMeta.label}
                            </span>
                        </div>
                        <h4 className="text-base md:text-lg font-black text-slate-900 mt-2 leading-snug">
                            {shipment.buyerName}
                        </h4>
                        <p className="text-[11px] text-slate-500 font-medium flex items-start gap-1.5 mt-0.5">
                            <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span className="line-clamp-2">{shipment.recipient}</span>
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={handleCopyTracking}
                        className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-all shadow-xs"
                        title="Salin riwayat tracking untuk dibagikan ke WhatsApp"
                    >
                        {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied ? "Tersalin!" : "Salin WA"}
                    </button>
                </div>

                {/* Compact Items & Fleet Strip */}
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[10px] font-bold text-slate-600">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200">
                        <Truck className="h-3 w-3 text-slate-400" />
                        Armada: <strong className="text-slate-900">{shipment.vehicleNumber || "-"}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200">
                        <Package className="h-3 w-3 text-slate-400" />
                        Total: <strong className="text-slate-900">{shipment.totalQty} Unit</strong> ({shipment.items.length} SKU)
                    </span>
                    {shipment.poNumber && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-mono">
                            <FileText className="h-3 w-3 text-slate-400" />
                            PO: {shipment.poNumber}
                        </span>
                    )}
                </div>

                {shipment.items.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {shipment.items.slice(0, 4).map((item) => (
                            <span
                                key={item.id}
                                className="text-[10px] bg-white/80 text-slate-600 border border-slate-200/80 px-2 py-0.5 rounded-md truncate max-w-[260px]"
                                title={`${item.name} (${item.quantity} ${item.uom})`}
                            >
                                {item.name} • <strong className="font-mono text-slate-900">{item.quantity} {item.uom}</strong>
                            </span>
                        ))}
                        {shipment.items.length > 4 && (
                            <span className="text-[10px] text-slate-400 font-bold px-1.5 py-0.5">
                                +{shipment.items.length - 4} item lainnya
                            </span>
                        )}
                    </div>
                )}
            </div>

            {/* 1-Click Action Bar for ADMIN / WAREHOUSE */}
            {canUpdate && (
                <div className="px-5 md:px-6 py-3.5 bg-indigo-50/60 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        {nextStage && (
                            <button
                                type="button"
                                onClick={() => openFormForStage(nextStage)}
                                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 shadow-sm transition-all"
                            >
                                <ArrowRight className="h-3.5 w-3.5" />
                                Update: {STAGE_CONFIG[nextStage].shortLabel}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => openFormForStage(nextStage || "DELIVERED")}
                            className="px-3 py-2 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-all"
                        >
                            <Plus className="h-3.5 w-3.5" />
                            Tambah Checkpoint
                        </button>
                    </div>
                    {shipment.deliveryStatus !== "DELIVERED" && (
                        <button
                            type="button"
                            onClick={() => openFormForStage("DELAYED")}
                            className="px-3 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-all"
                        >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Lapor Kendala
                        </button>
                    )}
                </div>
            )}

            {/* Inline Update Status Form */}
            {showUpdateForm && canUpdate && (
                <form
                    onSubmit={handleSubmitUpdate}
                    className="p-5 md:p-6 bg-white border-b-2 border-indigo-200 space-y-4 animate-in fade-in duration-200"
                >
                    <div className="flex items-center justify-between">
                        <h5 className="text-xs font-black text-indigo-900 uppercase tracking-wider">
                            Tambah Status Checkpoint Pengiriman
                        </h5>
                        <button
                            type="button"
                            onClick={() => setShowUpdateForm(false)}
                            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                Tahapan Status
                            </label>
                            <select
                                value={formStatus}
                                onChange={(e) => {
                                    const st = e.target.value as DeliveryStage;
                                    setFormStatus(st);
                                    if (st === "PREPARING") setFormLocation(shipment.warehouseName || "GUDANG CIBINONG");
                                    else if (st === "ARRIVED" || st === "DELIVERED") {
                                        const addrHint = (shipment.recipient || "").split("\n")[0].slice(0, 60);
                                        setFormLocation(addrHint || shipment.buyerName);
                                    }
                                }}
                                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                            >
                                <option value="PREPARING">Disiapkan / Muat di Gudang</option>
                                <option value="ON_DELIVERY">Berangkat / Dalam Perjalanan (On Delivery)</option>
                                <option value="ARRIVED">Tiba di Lokasi Customer / Proses Bongkar</option>
                                <option value="DELIVERED">Diterima Customer (DELIVERED)</option>
                                <option value="DELAYED">Tertunda / Kendala Pengiriman</option>
                            </select>
                        </div>

                        <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                Tanggal & Jam Aktual
                            </label>
                            <input
                                type="datetime-local"
                                value={formTime}
                                onChange={(e) => setFormTime(e.target.value)}
                                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-mono font-bold text-slate-800 outline-none focus:border-indigo-500"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                {activeFormMeta.actorLabel} {formStatus === "DELIVERED" && <span className="text-rose-500">*</span>}
                            </label>
                            <input
                                type="text"
                                value={formActor}
                                onChange={(e) => setFormActor(e.target.value)}
                                placeholder={activeFormMeta.actorPlaceholder}
                                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                Lokasi / Kota
                            </label>
                            <input
                                type="text"
                                value={formLocation}
                                onChange={(e) => setFormLocation(e.target.value)}
                                placeholder={activeFormMeta.locationPlaceholder}
                                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500"
                            />
                        </div>
                    </div>

                    <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                            Catatan (Opsional)
                        </label>
                        <input
                            type="text"
                            value={formNotes}
                            onChange={(e) => setFormNotes(e.target.value)}
                            placeholder="Contoh: Barang diterima lengkap 320 karton, SJ sudah ditandatangani & dicap"
                            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500"
                        />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                            type="button"
                            onClick={() => setShowUpdateForm(false)}
                            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100"
                        >
                            Batal
                        </button>
                        <button
                            type="submit"
                            disabled={submitting}
                            className={cn(
                                "px-5 py-2 rounded-xl text-xs font-black uppercase tracking-wider text-white shadow-sm disabled:opacity-50",
                                formStatus === "DELIVERED"
                                    ? "bg-emerald-600 hover:bg-emerald-700"
                                    : formStatus === "DELAYED"
                                    ? "bg-rose-600 hover:bg-rose-700"
                                    : "bg-indigo-600 hover:bg-indigo-700"
                            )}
                        >
                            {submitting ? "Menyimpan..." : "Simpan Status"}
                        </button>
                    </div>
                </form>
            )}

            {/* Vertical JNE-Style Shipment Timeline */}
            <div className="p-6 md:p-7 flex-1 overflow-y-auto custom-scrollbar bg-white">
                <div className="relative pl-8 space-y-6">
                    {/* Continuous Vertical Line */}
                    <div
                        className="absolute left-[11px] top-3 bottom-3 w-[2px] bg-indigo-900/20"
                        aria-hidden="true"
                    />

                    {(shipment.timeline || []).map((ev, idx) => {
                        const isLast = idx === (shipment.timeline || []).length - 1;
                        const isDelivered = ev.status === "DELIVERED";
                        const isDelayed = ev.status === "DELAYED";

                        return (
                            <div key={ev.id} className="relative group">
                                {/* Timeline Circle Node (JNE-style ring, highlighted on latest) */}
                                <span
                                    className={cn(
                                        "absolute -left-8 top-0.5 h-6 w-6 rounded-full border-2 flex items-center justify-center bg-white transition-all",
                                        isDelivered
                                            ? "border-emerald-600 bg-emerald-600 text-white shadow-md shadow-emerald-200"
                                            : isDelayed
                                            ? "border-rose-600 bg-rose-50 text-rose-600"
                                            : isLast
                                            ? "border-indigo-700 ring-4 ring-indigo-100"
                                            : "border-indigo-900/70"
                                    )}
                                >
                                    {isDelivered ? (
                                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                                    ) : isLast ? (
                                        <span className="h-2 w-2 rounded-full bg-indigo-700 animate-pulse" />
                                    ) : (
                                        <span className="h-2 w-2 rounded-full bg-white" />
                                    )}
                                </span>

                                <div className="flex items-start justify-between gap-3">
                                    <div className="space-y-1">
                                        <p
                                            className={cn(
                                                "text-xs md:text-[13px] font-black tracking-wide leading-snug uppercase",
                                                isDelivered
                                                    ? "text-emerald-800"
                                                    : isDelayed
                                                    ? "text-rose-700"
                                                    : isLast
                                                    ? "text-slate-900"
                                                    : "text-slate-700"
                                            )}
                                        >
                                            {ev.title}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono font-bold text-slate-400">
                                            <span>{formatDateTimeID(ev.eventTime)}</span>
                                            {ev.operatorName && (
                                                <span className="inline-flex items-center gap-1 font-sans text-[10px] font-semibold text-slate-400">
                                                    • <UserIcon className="h-2.5 w-2.5" /> {ev.operatorName}
                                                </span>
                                            )}
                                        </div>
                                        {ev.notes && (
                                            <p className="text-[11px] text-slate-500 font-medium leading-relaxed bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 mt-1">
                                                {ev.notes}
                                            </p>
                                        )}
                                    </div>

                                    {canUpdate && !ev.isSystem && (
                                        <button
                                            type="button"
                                            disabled={deletingId === ev.id}
                                            onClick={() => handleDeleteCheckpoint(ev.id)}
                                            className="p-1.5 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                                            title="Hapus checkpoint ini"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

export function ShipmentTrackingPanel({
    initialShipments = [],
    initialCounts = { ALL: 0, ISSUED: 0, PREPARING: 0, ON_DELIVERY: 0, ARRIVED: 0, DELIVERED: 0, DELAYED: 0 },
    role = "USER",
}: {
    initialShipments?: ShipmentTrackingRecord[];
    initialCounts?: Record<string, number>;
    role?: string;
}) {
    const [shipments, setShipments] = useState<ShipmentTrackingRecord[]>(initialShipments);
    const [counts, setCounts] = useState<Record<string, number>>(initialCounts);
    const [searchQuery, setSearchQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState<string>("ALL");
    const [selectedId, setSelectedId] = useState<string | null>(initialShipments[0]?.id || null);
    const [loading, setLoading] = useState(false);

    const upperRole = String(role || "").toUpperCase();
    const canUpdate = upperRole === "ADMIN" || upperRole === "WAREHOUSE";

    const selectedShipment = shipments.find((s) => s.id === selectedId) || shipments[0] || null;

    const fetchTrackings = async (nextSearch = searchQuery, nextStatus = statusFilter) => {
        setLoading(true);
        try {
            const res = await callAction("getShipmentTrackings", {
                search: nextSearch,
                status: nextStatus,
                limit: 40,
            });
            if (res && Array.isArray(res.shipments)) {
                setShipments(res.shipments);
                if (res.counts) setCounts(res.counts);
                if (res.shipments.length > 0) {
                    setSelectedId((prev) =>
                        res.shipments.some((s: any) => s.id === prev) ? prev : res.shipments[0].id
                    );
                } else {
                    setSelectedId(null);
                }
            }
        } catch (err) {
            console.error("Failed to fetch shipment trackings:", err);
        } finally {
            setLoading(false);
        }
    };

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        fetchTrackings(searchQuery, statusFilter);
    };

    const handleStatusPillClick = (st: string) => {
        setStatusFilter(st);
        fetchTrackings(searchQuery, st);
    };

    const handleShipmentUpdated = (updated: ShipmentTrackingRecord) => {
        setShipments((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        // Refresh counts silently
        callAction("getShipmentTrackings", { search: searchQuery, status: statusFilter, limit: 40 })
            .then((res: any) => {
                if (res?.counts) setCounts(res.counts);
            })
            .catch(() => {});
    };

    const filterPills: Array<{ key: string; label: string }> = [
        { key: "ALL", label: "Semua" },
        { key: "ISSUED", label: "SJ Terbit" },
        { key: "PREPARING", label: "Disiapkan" },
        { key: "ON_DELIVERY", label: "Di Jalan" },
        { key: "ARRIVED", label: "Tiba / Bongkar" },
        { key: "DELIVERED", label: "Diterima" },
        { key: "DELAYED", label: "Kendala" },
    ];

    return (
        <section className="space-y-4">
            {/* Section Title */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-2">
                <div className="flex items-center gap-3">
                    <div className="h-5 w-2 bg-gradient-to-b from-indigo-500 to-blue-600 rounded-full" />
                    <div>
                        <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">
                            Lacak Status Pengiriman Barang
                        </h2>
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                            Live Shipment Tracking Timeline — Surat Jalan ke Customer
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => fetchTrackings(searchQuery, statusFilter)}
                    disabled={loading}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-all"
                >
                    <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                    Refresh
                </button>
            </div>

            <div className="erp-card overflow-hidden border-indigo-200/50 bg-white">
                {/* Search Bar + Filter Pills */}
                <div className="p-4 md:p-5 border-b border-slate-100 bg-slate-50/50 space-y-3">
                    <form onSubmit={handleSearchSubmit} className="flex gap-2">
                        <div className="relative flex-1">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Masukkan No. SJ, No. Invoice, No. PO, Nama Customer, atau Plat Armada..."
                                className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500 shadow-xs"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchQuery("");
                                        fetchTrackings("", statusFilter);
                                    }}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            )}
                        </div>
                        <button
                            type="submit"
                            disabled={loading}
                            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black uppercase tracking-wider shadow-sm transition-all shrink-0"
                        >
                            {loading ? "..." : "Lacak"}
                        </button>
                    </form>

                    {/* Status Filter Pills */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        {filterPills.map((pill) => {
                            const active = statusFilter === pill.key;
                            const countVal = counts[pill.key] ?? 0;
                            return (
                                <button
                                    key={pill.key}
                                    type="button"
                                    onClick={() => handleStatusPillClick(pill.key)}
                                    className={cn(
                                        "px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all inline-flex items-center gap-1.5",
                                        active
                                            ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                                            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                                    )}
                                >
                                    <span>{pill.label}</span>
                                    <span
                                        className={cn(
                                            "px-1.5 py-0.2 rounded text-[9px] font-mono",
                                            active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                                        )}
                                    >
                                        {countVal}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Split View: List (Left) + JNE Vertical Timeline (Right) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[460px] max-h-[680px]">
                    {/* Left: Shipment List */}
                    <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-100 overflow-y-auto custom-scrollbar divide-y divide-slate-100 max-h-[280px] lg:max-h-[680px]">
                        {shipments.length === 0 ? (
                            <div className="p-10 text-center text-slate-400 space-y-2">
                                <Truck className="h-8 w-8 mx-auto opacity-30" />
                                <p className="text-xs font-bold">Tidak ada pengiriman ditemukan.</p>
                            </div>
                        ) : (
                            shipments.map((s) => {
                                const meta = STAGE_CONFIG[s.deliveryStatus] || STAGE_CONFIG.ISSUED;
                                const isSelected = selectedShipment?.id === s.id;
                                return (
                                    <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => setSelectedId(s.id)}
                                        className={cn(
                                            "w-full text-left p-4 transition-all hover:bg-slate-50/90 flex flex-col gap-1.5",
                                            isSelected && "bg-indigo-50/70 border-l-4 border-l-indigo-600"
                                        )}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-mono text-[11px] font-black text-slate-900 truncate">
                                                {s.deliveryNumber}
                                            </span>
                                            <span
                                                className={cn(
                                                    "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border shrink-0",
                                                    meta.badgeClass
                                                )}
                                            >
                                                <span className={cn("h-1.5 w-1.5 rounded-full", meta.dotClass)} />
                                                {meta.shortLabel}
                                            </span>
                                        </div>
                                        <div className="text-xs font-black text-slate-800 truncate">{s.buyerName}</div>
                                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 font-semibold">
                                            <span className="truncate font-mono">
                                                {s.invoiceNumber || s.poNumber || "-"} • {s.totalQty} Unit
                                            </span>
                                            <span className="font-mono shrink-0 flex items-center gap-1">
                                                <Clock className="h-2.5 w-2.5" />
                                                {formatDateTimeID(s.latestEventTime)}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>

                    {/* Right: Vertical Timeline Detail */}
                    <div className="lg:col-span-7 overflow-hidden flex flex-col max-h-[680px]">
                        {selectedShipment ? (
                            <ShipmentTimelineDetail
                                shipment={selectedShipment}
                                canUpdate={canUpdate}
                                onShipmentUpdated={handleShipmentUpdated}
                            />
                        ) : (
                            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center text-slate-400 space-y-2">
                                <CheckCircle2 className="h-10 w-10 opacity-20" />
                                <p className="text-xs font-bold">Pilih salah satu Surat Jalan di sebelah kiri untuk melihat timeline pengiriman.</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </section>
    );
}

/**
 * Standalone Modal version for opening Shipment Tracking directly from /delivery (Surat Jalan)
 */
export function ShipmentTrackingModal({
    deliveryNumber,
    canUpdate,
    onClose,
    onUpdated,
}: {
    deliveryNumber: string;
    canUpdate: boolean;
    onClose: () => void;
    onUpdated?: (updated: ShipmentTrackingRecord) => void;
}) {
    const [shipment, setShipment] = useState<ShipmentTrackingRecord | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let active = true;
        setLoading(true);
        callAction("getShipmentTrackings", { search: deliveryNumber, status: "ALL", limit: 10 })
            .then((res: any) => {
                if (!active) return;
                const found =
                    (res?.shipments || []).find((s: any) => s.deliveryNumber === deliveryNumber) ||
                    (res?.shipments || [])[0] ||
                    null;
                setShipment(found);
            })
            .catch(() => {})
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [deliveryNumber]);

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="absolute inset-0" onClick={onClose} />
            <div className="relative w-full max-w-2xl max-h-[90vh] bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-slate-200">
                <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2.5">
                        <Truck className="h-5 w-5 text-indigo-400" />
                        <div>
                            <h3 className="text-sm font-black uppercase tracking-wider">
                                Lacak Status Pengiriman
                            </h3>
                            <p className="text-[10px] font-mono text-slate-400">{deliveryNumber}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar">
                    {loading ? (
                        <div className="p-12 text-center text-slate-400 text-xs font-bold">
                            Memuat timeline pengiriman...
                        </div>
                    ) : shipment ? (
                        <ShipmentTimelineDetail
                            shipment={shipment}
                            canUpdate={canUpdate}
                            onShipmentUpdated={(updated) => {
                                setShipment(updated);
                                onUpdated?.(updated);
                            }}
                        />
                    ) : (
                        <div className="p-12 text-center text-slate-400 text-xs font-bold">
                            Data pengiriman tidak ditemukan.
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
