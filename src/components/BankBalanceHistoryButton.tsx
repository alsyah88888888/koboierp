"use client";

import React, { useCallback, useState } from "react";
import {
    AlertTriangle,
    ArrowDownLeft,
    ArrowUpRight,
    Calendar,
    Clock,
    History,
    RefreshCw,
    X,
} from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";

interface AccountBalanceItem {
    code: string;
    name: string;
    balance: number;
}

interface DailyLiquidityRow {
    dateKey: string;
    debit: number;
    credit: number;
    net: number;
    count: number;
    startBalance: number;
    endBalance: number;
}

interface RecentJournalItem {
    id: string;
    postingDate: string;
    createdAt: string | null;
    accountCode: string;
    accountName: string;
    type: string;
    signedAmount: number;
    amount: number;
    description: string;
    actorName: string;
    referenceNumber: string | null;
    suspiciousTiny: boolean;
}

interface AuditItem {
    id: string;
    createdAt: string;
    action: string;
    resourceId: string | null;
    actorName: string;
    details: Record<string, any> | null;
}

interface LiquidityHistoryPayload {
    targetMonth: string;
    currentTotalLiquidity: number;
    accountBalances: AccountBalanceItem[];
    openingBeforeMonth: number;
    closingAtMonthEnd: number;
    dailyRows: DailyLiquidityRow[];
    recentEntries: RecentJournalItem[];
    recentAudits: AuditItem[];
}

function formatWibDateTime(iso: string | null): string {
    if (!iso) return "-";
    try {
        return (
            new Intl.DateTimeFormat("id-ID", {
                timeZone: "Asia/Jakarta",
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
            }).format(new Date(iso)) + " WIB"
        );
    } catch {
        return iso;
    }
}

function formatAuditSummary(item: AuditItem): { label: string; deltaText?: string; isWarning?: boolean } {
    const d = item.details || {};
    if (item.action === "EDIT_SETTLED_PAYMENT") {
        const prevAmt = Number(d.previousPaidAmount || 0);
        const newAmt = Number(d.newPaidAmount || 0);
        const isAR = d.type === "SALE";
        const bankDelta = isAR ? newAmt - prevAmt : prevAmt - newAmt;
        const sign = bankDelta >= 0 ? "+" : "-";
        return {
            label: `Edit Pelunasan ${isAR ? "Piutang" : "Hutang"} • ${d.refNumber || item.resourceId || "-"} (${formatCurrency(prevAmt)} → ${formatCurrency(newAmt)})`,
            deltaText: `${sign}${formatCurrency(Math.abs(bankDelta))} ke Bank`,
            isWarning: isAR && newAmt > 0 && newAmt < 1000,
        };
    }
    if (item.action === "VOID_SETTLED_PAYMENT") {
        const prevAmt = Number(d.previousPaidAmount || 0);
        const isAR = d.type === "SALE";
        return {
            label: `Batal Pelunasan ${isAR ? "Piutang" : "Hutang"} • ${d.refNumber || item.resourceId || "-"}`,
            deltaText: `${isAR ? "-" : "+"}${formatCurrency(prevAmt)} ke Bank`,
        };
    }
    if (item.action === "CREATE_PARTNER_DEPOSIT") {
        const amt = Number(d.amount || 0);
        const isAR = d.accountCode === "205";
        return {
            label: `Input Uang Muka ${d.partnerName || ""} (${d.referenceNumber || "-"})`,
            deltaText: `${isAR ? "+" : "-"}${formatCurrency(amt)} di ${d.bankName || "Bank"}`,
        };
    }
    if (item.action === "APPLY_PARTNER_DEPOSIT") {
        return {
            label: `Potong Deposit ${d.partnerName || ""} → ${d.targetRef || item.resourceId || "-"} (${formatCurrency(Number(d.appliedAmount || 0))})`,
            deltaText: "Non-Kas (205/111)",
        };
    }
    if (item.action === "DELETE_PARTNER_DEPOSIT") {
        const amt = Number(d.amount || 0);
        const isAR = d.accountCode === "205";
        return {
            label: `Hapus Uang Muka ${d.partnerName || ""} (${d.referenceNumber || item.resourceId || "-"})`,
            deltaText: `${isAR ? "-" : "+"}${formatCurrency(amt)} dari ${d.bankName || "Bank"}`,
        };
    }
    if (item.action === "DELETE_FINANCE_TRANSACTION") {
        return {
            label: `Hapus Transaksi Keuangan • ${d.description || d.referenceNumber || item.resourceId || "-"}`,
            deltaText: `Nominal ${formatCurrency(Number(d.amount || 0))}`,
        };
    }
    return {
        label: `${item.action} • ${item.resourceId || "-"}`,
    };
}

export default function BankBalanceHistoryButton() {
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<"DAILY" | "MUTATIONS" | "AUDITS">("MUTATIONS");
    const [selectedMonth, setSelectedMonth] = useState(() =>
        new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()).slice(0, 7)
    );
    const [data, setData] = useState<LiquidityHistoryPayload | null>(null);

    const fetchHistory = useCallback(async (monthValue: string) => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(`/api/finance/liquidity-history?month=${encodeURIComponent(monthValue)}`);
            if (!res.ok) {
                throw new Error(res.status === 403 ? "Akses ditolak." : "Gagal memuat riwayat likuiditas.");
            }
            const json = (await res.json()) as LiquidityHistoryPayload;
            setData(json);
        } catch (err: any) {
            setError(err?.message || "Gagal memuat riwayat likuiditas.");
        } finally {
            setLoading(false);
        }
    }, []);

    const handleOpen = () => {
        setOpen(true);
        fetchHistory(selectedMonth);
    };

    const handleMonthChange = (val: string) => {
        setSelectedMonth(val);
        fetchHistory(val);
    };

    return (
        <>
            <button
                type="button"
                onClick={handleOpen}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                title="Lihat riwayat perubahan Total Likuiditas"
            >
                <History className="h-3 w-3" />
                <span>Riwayat</span>
            </button>

            {open && (
                <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-4 bg-slate-900/50">
                    <div className="absolute inset-0" onClick={() => setOpen(false)} />
                    <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
                        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-4">
                            <div>
                                <div className="flex items-center gap-2">
                                    <History className="h-4 w-4 text-slate-700" />
                                    <h3 className="text-base font-semibold text-slate-900">
                                        Riwayat Perubahan Total Likuiditas
                                    </h3>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Rekap harian tanggal posting &amp; jejak mutasi rekening 101, 106, 107, 108, dan 109
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <input
                                    type="month"
                                    value={selectedMonth}
                                    onChange={(e) => handleMonthChange(e.target.value)}
                                    className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 outline-none focus:border-slate-900"
                                />
                                <button
                                    type="button"
                                    onClick={() => fetchHistory(selectedMonth)}
                                    disabled={loading}
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-50"
                                    title="Muat Ulang"
                                >
                                    <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setOpen(false)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        </div>

                        <div className="p-6 overflow-y-auto space-y-5 flex-1">
                            {loading && !data ? (
                                <div className="py-16 text-center text-sm text-slate-500">Memuat riwayat likuiditas...</div>
                            ) : error ? (
                                <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                                    {error}
                                </div>
                            ) : data ? (
                                <>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                                            <p className="text-[11px] font-medium text-slate-500">
                                                Saldo Akumulasi Sebelum {data.targetMonth}
                                            </p>
                                            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
                                                {formatCurrency(data.openingBeforeMonth)}
                                            </p>
                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                Sesuai tanggal posting jurnal &lt; awal bulan
                                            </p>
                                        </div>
                                        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                                            <p className="text-[11px] font-medium text-slate-500">
                                                Posisi Akhir Bulan ({data.targetMonth})
                                            </p>
                                            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
                                                {formatCurrency(data.closingAtMonthEnd)}
                                            </p>
                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                {data.dailyRows.length} hari dengan transaksi kas/bank
                                            </p>
                                        </div>
                                        <div className="p-3.5 rounded-lg border border-slate-900 bg-slate-900 text-white">
                                            <p className="text-[11px] font-medium text-slate-300">Total Likuiditas Real-Time</p>
                                            <p className="text-lg font-bold font-mono tabular-nums mt-1">
                                                {formatCurrency(data.currentTotalLiquidity)}
                                            </p>
                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                Gabungan seluruh tanggal posting hingga saat ini
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => setActiveTab("MUTATIONS")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors",
                                                    activeTab === "MUTATIONS"
                                                        ? "bg-slate-900 text-white"
                                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                                )}
                                            >
                                                Mutasi Kas/Bank Terbaru ({data.recentEntries.length})
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setActiveTab("AUDITS")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors",
                                                    activeTab === "AUDITS"
                                                        ? "bg-slate-900 text-white"
                                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                                )}
                                            >
                                                Riwayat Edit / Deposit / Hapus ({data.recentAudits.length})
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setActiveTab("DAILY")}
                                                className={cn(
                                                    "px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors",
                                                    activeTab === "DAILY"
                                                        ? "bg-slate-900 text-white"
                                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                                )}
                                            >
                                                Rekap Harian {data.targetMonth} ({data.dailyRows.length})
                                            </button>
                                        </div>
                                    </div>

                                    {activeTab === "MUTATIONS" && (
                                        <div className="overflow-x-auto border border-slate-200 rounded-lg">
                                            <table className="w-full text-left border-collapse">
                                                <thead>
                                                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                                                        <th className="py-2.5 px-3">Posting / Waktu</th>
                                                        <th className="py-2.5 px-3">Akun</th>
                                                        <th className="py-2.5 px-3">Keterangan</th>
                                                        <th className="py-2.5 px-3">Oleh</th>
                                                        <th className="py-2.5 px-3 text-right">Mutasi</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-100 text-xs">
                                                    {data.recentEntries.map((row) => (
                                                        <tr
                                                            key={row.id}
                                                            className={cn(
                                                                "hover:bg-slate-50",
                                                                row.suspiciousTiny && "bg-amber-50/70"
                                                            )}
                                                        >
                                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                                <p className="font-mono font-medium text-slate-800">{row.postingDate}</p>
                                                                {row.createdAt && (
                                                                    <p className="text-[11px] text-slate-400">
                                                                        {formatWibDateTime(row.createdAt)}
                                                                    </p>
                                                                )}
                                                            </td>
                                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] text-slate-700">
                                                                    {row.accountCode}
                                                                </span>
                                                            </td>
                                                            <td className="py-2.5 px-3 max-w-sm">
                                                                <p className="text-slate-800 font-medium break-words">
                                                                    {row.description}
                                                                </p>
                                                                {row.suspiciousTiny && (
                                                                    <p className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium text-amber-800">
                                                                        <AlertTriangle className="h-3 w-3 shrink-0" />
                                                                        Nominal penerimaan sangat kecil — periksa apakah terjadi salah ketik titik ribuan.
                                                                    </p>
                                                                )}
                                                            </td>
                                                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                                                                {row.actorName}
                                                            </td>
                                                            <td className="py-2.5 px-3 text-right whitespace-nowrap font-mono font-semibold tabular-nums">
                                                                <span
                                                                    className={cn(
                                                                        "inline-flex items-center gap-0.5",
                                                                        row.signedAmount >= 0 ? "text-emerald-700" : "text-rose-600"
                                                                    )}
                                                                >
                                                                    {row.signedAmount >= 0 ? (
                                                                        <ArrowDownLeft className="h-3.5 w-3.5" />
                                                                    ) : (
                                                                        <ArrowUpRight className="h-3.5 w-3.5" />
                                                                    )}
                                                                    {row.signedAmount >= 0 ? "+" : "-"}
                                                                    {formatCurrency(row.amount)}
                                                                </span>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}

                                    {activeTab === "AUDITS" && (
                                        <div className="space-y-2">
                                            {data.recentAudits.length === 0 ? (
                                                <p className="text-center py-8 text-xs text-slate-500">
                                                    Belum ada log perubahan pelunasan/deposit/hapus terbaru.
                                                </p>
                                            ) : (
                                                data.recentAudits.map((a) => {
                                                    const summary = formatAuditSummary(a);
                                                    return (
                                                        <div
                                                            key={a.id}
                                                            className={cn(
                                                                "p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs",
                                                                summary.isWarning
                                                                    ? "bg-amber-50 border-amber-200"
                                                                    : "bg-white border-slate-200"
                                                            )}
                                                        >
                                                            <div>
                                                                <p className="font-medium text-slate-900">{summary.label}</p>
                                                                <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-0.5">
                                                                    <span className="inline-flex items-center gap-1">
                                                                        <Clock className="h-3 w-3" />
                                                                        {formatWibDateTime(a.createdAt)}
                                                                    </span>
                                                                    <span>Oleh: {a.actorName}</span>
                                                                </div>
                                                            </div>
                                                            {summary.deltaText && (
                                                                <span className="font-mono font-semibold text-slate-800 shrink-0">
                                                                    {summary.deltaText}
                                                                </span>
                                                            )}
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    )}

                                    {activeTab === "DAILY" && (
                                        <div className="overflow-x-auto border border-slate-200 rounded-lg">
                                            <table className="w-full text-left border-collapse">
                                                <thead>
                                                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                                                        <th className="py-2.5 px-3">Tanggal Posting</th>
                                                        <th className="py-2.5 px-3 text-right">Saldo Awal</th>
                                                        <th className="py-2.5 px-3 text-right">Masuk (+)</th>
                                                        <th className="py-2.5 px-3 text-right">Keluar (-)</th>
                                                        <th className="py-2.5 px-3 text-right">Netto</th>
                                                        <th className="py-2.5 px-3 text-right">Saldo Akhir</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                                                    {data.dailyRows.map((d) => (
                                                        <tr key={d.dateKey} className="hover:bg-slate-50">
                                                            <td className="py-2.5 px-3 font-sans">
                                                                <span className="inline-flex items-center gap-1.5 font-mono font-medium text-slate-800">
                                                                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                                                                    {d.dateKey}
                                                                </span>
                                                                <span className="ml-2 text-[11px] text-slate-400">
                                                                    ({d.count} entri)
                                                                </span>
                                                            </td>
                                                            <td className="py-2.5 px-3 text-right text-slate-600">
                                                                {formatCurrency(d.startBalance)}
                                                            </td>
                                                            <td className="py-2.5 px-3 text-right text-emerald-700">
                                                                {d.debit > 0 ? `+${formatCurrency(d.debit)}` : "-"}
                                                            </td>
                                                            <td className="py-2.5 px-3 text-right text-rose-600">
                                                                {d.credit > 0 ? `-${formatCurrency(d.credit)}` : "-"}
                                                            </td>
                                                            <td
                                                                className={cn(
                                                                    "py-2.5 px-3 text-right font-semibold",
                                                                    d.net >= 0 ? "text-emerald-700" : "text-rose-600"
                                                                )}
                                                            >
                                                                {d.net >= 0 ? "+" : "-"}
                                                                {formatCurrency(Math.abs(d.net))}
                                                            </td>
                                                            <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                                                                {formatCurrency(d.endBalance)}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </>
                            ) : null}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
