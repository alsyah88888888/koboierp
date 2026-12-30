"use client";

import { useEffect, useTransition } from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

function isDeployOrChunkMismatch(error: Error): boolean {
    const msg = String(error?.message || "");
    const name = String(error?.name || "");
    return (
        name === "ChunkLoadError" ||
        msg.includes("ChunkLoadError") ||
        msg.includes("Loading chunk") ||
        msg.includes("Failed to fetch dynamically imported module") ||
        msg.includes("Failed to find Server Action") ||
        msg.includes("An unexpected response was received from the server")
    );
}

export default function GlobalModuleError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    const router = useRouter();
    const [isPending, startTransition] = useTransition();

    useEffect(() => {
        console.error("[ERP Runtime Error]:", error);
        if (typeof window !== "undefined" && isDeployOrChunkMismatch(error)) {
            const key = `erp_auto_reload_${window.location.pathname}`;
            const lastReload = Number(sessionStorage.getItem(key) || 0);
            if (!lastReload || Date.now() - lastReload > 30000) {
                sessionStorage.setItem(key, String(Date.now()));
                window.location.reload();
            }
        }
    }, [error]);

    const handleRetry = () => {
        if (typeof window !== "undefined" && isDeployOrChunkMismatch(error)) {
            window.location.reload();
            return;
        }
        startTransition(() => {
            router.refresh();
            reset();
        });
    };

    return (
        <div className="min-h-[70vh] flex items-center justify-center p-6">
            <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-xl p-8 text-center space-y-5">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
                    <AlertTriangle className="h-7 w-7" />
                </div>
                <div className="space-y-2">
                    <h2 className="text-xl font-black text-slate-900 uppercase tracking-tight">
                        Terjadi Kendala Memuat Halaman
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                        Sistem mendeteksi gangguan sementara saat memproses data. Silakan muat ulang halaman atau kembali ke Dashboard.
                    </p>
                    {error?.digest && (
                        <p className="text-[10px] font-mono text-slate-400 pt-1">
                            Kode Referensi: {error.digest}
                        </p>
                    )}
                </div>
                <div className="flex items-center justify-center gap-3 pt-2">
                    <button
                        type="button"
                        onClick={handleRetry}
                        disabled={isPending}
                        className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 hover:bg-slate-800 transition-all disabled:opacity-60"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
                        Coba Lagi
                    </button>
                    <Link
                        href="/"
                        className="px-5 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-black uppercase tracking-wider flex items-center gap-2 hover:bg-slate-200 transition-all"
                    >
                        <Home className="h-3.5 w-3.5" />
                        Dashboard
                    </Link>
                </div>
            </div>
        </div>
    );
}
