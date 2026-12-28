"use client";

import React, { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Eye, X } from "lucide-react";
import { formatCurrency } from "@/lib/utils";

export interface BankBalanceRowItem {
    code: string;
    label: string;
    rekening: string;
    balance: number;
}

interface BankBalanceWhatsAppButtonProps {
    rows: BankBalanceRowItem[];
    total: number;
    odAvailable: number;
    odUsed: number;
    odLimit: number;
    reporterName?: string | null;
    updatedAtLabel: string;
}

const TARGET_WA_PHONE = "6281386175161";
const TARGET_WA_DISPLAY = "+62 813-8617-5161";

function WhatsAppIcon({ className = "h-4 w-4" }: { className?: string }) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.6 5.95L0 24l6.33-1.66a11.87 11.87 0 0 0 5.73 1.46h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.9-9.89 2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.9 7c0 5.45-4.44 9.89-9.88 9.89Zm5.42-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z" />
        </svg>
    );
}

export default function BankBalanceWhatsAppButton({
    rows,
    total,
    odAvailable,
    odUsed,
    odLimit,
    reporterName,
    updatedAtLabel,
}: BankBalanceWhatsAppButtonProps) {
    const [copied, setCopied] = useState(false);
    const [showPreview, setShowPreview] = useState(false);

    const waMessage = useMemo(() => {
        const lines = rows.map((r) => {
            const rekLabel = r.rekening !== "-" ? `No. Rek ${r.rekening}` : `Akun ${r.code}`;
            return `• *${r.label}* (${rekLabel}): *${formatCurrency(r.balance)}*`;
        });

        return [
            `*LAPORAN SALDO KAS & BANK (REAL-TIME)*`,
            `*PT. Kola Borasi Indonesia*`,
            `Per: ${updatedAtLabel}`,
            ``,
            `*Rincian Rekening:*`,
            ...lines,
            ``,
            `*TOTAL SALDO KAS & BANK:* *${formatCurrency(total)}*`,
            ``,
            `*Fasilitas OD Maybank (2736001269):*`,
            `• Plafon Terpakai: ${formatCurrency(odUsed)}`,
            `• Sisa Plafon OD: ${formatCurrency(odAvailable)} (dari ${formatCurrency(odLimit)})`,
            reporterName ? `\n_Dilaporkan via ERP oleh: ${reporterName}_` : ``,
        ]
            .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
            .join("\n")
            .trim();
    }, [rows, total, odAvailable, odUsed, odLimit, reporterName, updatedAtLabel]);

    const waHref = useMemo(() => {
        return `https://wa.me/${TARGET_WA_PHONE}?text=${encodeURIComponent(waMessage)}`;
    }, [waMessage]);

    const handleSendWA = () => {
        window.open(waHref, "_blank", "noopener,noreferrer");
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(waMessage);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            // Ignore clipboard errors in restricted contexts
        }
    };

    return (
        <>
            <div className="lg:col-start-3 rounded-xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/70 px-4 py-3 flex flex-col justify-between shadow-xs hover:shadow-md hover:border-emerald-300 transition-all duration-200">
                <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="h-7 w-7 rounded-lg bg-[#25D366] text-white flex items-center justify-center shrink-0 shadow-sm shadow-emerald-500/25">
                            <WhatsAppIcon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                            <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700 truncate">
                                Broadcast Saldo WA
                            </p>
                            <p className="text-[10px] font-mono text-slate-500 truncate">
                                Tujuan: {TARGET_WA_DISPLAY}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowPreview(true)}
                        title="Lihat format pesan WhatsApp"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-100/70 transition-colors cursor-pointer shrink-0"
                    >
                        <Eye className="h-3.5 w-3.5" />
                    </button>
                </div>

                <div className="flex items-center gap-2 mt-2.5">
                    <button
                        type="button"
                        onClick={handleSendWA}
                        title={`Kirim laporan saldo kas & bank ke ${TARGET_WA_DISPLAY}`}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-gradient-to-r from-[#25D366] to-emerald-600 hover:from-emerald-500 hover:to-emerald-700 active:scale-[0.98] text-white text-[11px] font-black uppercase tracking-wider shadow-sm shadow-emerald-600/25 transition-all cursor-pointer"
                    >
                        <span className="relative flex h-2 w-2 shrink-0">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
                        </span>
                        <WhatsAppIcon className="h-3.5 w-3.5 shrink-0" />
                        <span>Kirim Saldo WA</span>
                        <ExternalLink className="h-3 w-3 opacity-80 shrink-0" />
                    </button>
                    <button
                        type="button"
                        onClick={handleCopy}
                        title="Salin format laporan ke clipboard"
                        className="px-2.5 py-2 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-all cursor-pointer shrink-0"
                    >
                        {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-slate-500" />}
                        <span>{copied ? "Disalin" : "Salin"}</span>
                    </button>
                </div>
            </div>

            {showPreview && (
                <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
                        <div className="px-5 py-4 bg-gradient-to-r from-[#0f172a] to-slate-800 text-white flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <span className="h-8 w-8 rounded-xl bg-[#25D366] text-white flex items-center justify-center">
                                    <WhatsAppIcon className="h-4 w-4" />
                                </span>
                                <div>
                                    <h4 className="text-xs font-black uppercase tracking-wider">Preview Laporan WhatsApp</h4>
                                    <p className="text-[11px] font-mono text-emerald-300">Kirim ke {TARGET_WA_DISPLAY}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowPreview(false)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="p-5 bg-slate-50">
                            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700 bg-white border border-slate-200 rounded-xl p-4 shadow-xs max-h-72 overflow-y-auto">
                                {waMessage}
                            </pre>
                        </div>

                        <div className="px-5 py-3.5 bg-white border-t border-slate-100 flex items-center gap-2.5">
                            <button
                                type="button"
                                onClick={handleCopy}
                                className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                            >
                                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                                {copied ? "Tersalin!" : "Salin Teks"}
                            </button>
                            <button
                                type="button"
                                onClick={handleSendWA}
                                className="flex-1 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#25D366] to-emerald-600 hover:from-emerald-500 hover:to-emerald-700 text-white text-[11px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 cursor-pointer"
                            >
                                <WhatsAppIcon className="h-4 w-4" />
                                Buka WhatsApp &amp; Kirim
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
