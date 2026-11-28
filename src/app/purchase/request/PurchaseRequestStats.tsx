"use client";

import { useEffect, useState } from "react";
import { Clock, CheckCircle2, ShieldCheck, Calculator } from "lucide-react";
import { callAction } from "@/proxy";

import { formatCurrency } from "@/lib/utils";

export function PurchaseRequestStats({ requests }: { requests?: any[] }) {
    const [stats, setStats] = useState<any>(null);

    useEffect(() => {
        if (requests) {
            const pending = requests.filter(r => r.status === "PENDING").length;
            const approved = requests.filter(r => r.status === "APPROVED_BY_ADMIN").length;
            const verified = requests.filter(r => r.status === "VERIFIED_BY_FINANCE").length;
            const totalEstimation = requests
                .filter(r => r.status !== "REJECTED")
                .reduce((acc, r) => {
                    const lineTotal = (r.items || []).reduce((sum: number, item: any) => {
                        return sum + (Number(item.quantity || 0) * Number(item.estimatedPrice || 0));
                    }, 0);
                    return acc + lineTotal;
                }, 0);
            setStats({ pending, approved, verified, totalEstimation });
            return;
        }

        const loadStats = async () => {
            const data = await callAction("getPurchaseRequestSummary");
            setStats(data);
        };

        loadStats();
    }, [requests]);

    if (!stats) return (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 animate-pulse">
            {[1, 2, 3, 4].map(i => (
                <div key={i} className="h-24 bg-muted rounded-xl" />
            ))}
        </div>
    );

    const items = [
        {
            label: "Menunggu Admin",
            value: stats.pending,
            icon: Clock,
            color: "text-amber-600",
            bg: "bg-amber-50",
            border: "border-amber-100",
            suffix: " Dok"
        },
        {
            label: "Menunggu Finance",
            value: stats.approved,
            icon: ShieldCheck,
            color: "text-blue-600",
            bg: "bg-blue-50",
            border: "border-blue-100",
            suffix: " Dok"
        },
        {
            label: "Terverifikasi",
            value: stats.verified,
            icon: CheckCircle2,
            color: "text-emerald-600",
            bg: "bg-emerald-50",
            border: "border-emerald-100",
            suffix: " Dok"
        },
        {
            label: "Total Estimasi Diajukan",
            value: formatCurrency(stats.totalEstimation),
            icon: Calculator,
            color: "text-indigo-600",
            bg: "bg-indigo-50",
            border: "border-indigo-100"
        }
    ];

    return (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {items.map((item, i) => (
                <div key={i} className={`p-4 rounded-xl border-2 ${item.border} ${item.bg} flex items-start justify-between shadow-sm transition-all hover:scale-[1.02]`}>
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1">{item.label}</p>
                        <h3 className={`text-xl font-black ${item.color}`}>
                            {item.value}{item.suffix}
                        </h3>
                    </div>
                    <div className={`${item.bg} p-2 rounded-lg border ${item.border}`}>
                        <item.icon className={`h-5 w-5 ${item.color}`} />
                    </div>
                </div>
            ))}
        </div>
    );
}
