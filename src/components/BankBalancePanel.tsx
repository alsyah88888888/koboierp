import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canViewBankBalances } from "@/lib/access";
import { formatCurrency } from "@/lib/utils";
import BankBalanceWhatsAppButton from "@/components/BankBalanceWhatsAppButton";
import BankBalanceHistoryButton from "@/components/BankBalanceHistoryButton";

const BANK_ROWS = [
    { code: "101", label: "Kas Tunai (Petty Cash)", rekening: "-" },
    { code: "108", label: "Bank BCA PKP", rekening: "6825671718" },
    { code: "106", label: "Bank BCA Non PKP", rekening: "5475036678" },
    { code: "107", label: "Bank BCA Non PKP", rekening: "5720867461" },
    { code: "109", label: "Maybank PKP (OD)", rekening: "2736001269" },
    { code: "110", label: "Maybank 736", rekening: "-" },
];
const OD_LIMIT = 1_100_000_000;

export default async function BankBalancePanel() {
    const session = (await getServerSession(getAuthOptions())) as any;
    // Server-side gate: nominal tidak pernah dikirim ke browser user yang tidak berhak
    if (!canViewBankBalances(session)) return null;

    const prisma = getPrisma();
    const accounts = await prisma.financeAccount.findMany({
        where: { code: { in: [...BANK_ROWS.map((b) => b.code), "206"] } },
        select: { id: true, code: true },
    });
    const agg = await prisma.journalEntry.groupBy({
        by: ["accountId", "type"],
        where: { accountId: { in: accounts.map((a) => a.id) } },
        _sum: { amount: true },
    });
    const balanceOf = (code: string, isLiability = false) => {
        const acc = accounts.find((a) => a.code === code);
        if (!acc) return 0;
        let d = 0, c = 0;
        for (const r of agg) {
            if (r.accountId !== acc.id) continue;
            if (r.type === "DEBIT") d += Number(r._sum.amount || 0);
            else c += Number(r._sum.amount || 0);
        }
        return isLiability ? c - d : d - c;
    };

    const rows = BANK_ROWS.map((b) => ({ ...b, balance: balanceOf(b.code) })).filter((r) => r.code !== "110" || r.balance !== 0);
    const total = rows.reduce((s, r) => s + r.balance, 0);
    const odUsed = balanceOf("206", true);
    const odAvailable = Math.max(0, OD_LIMIT - odUsed);
    const odUsagePct = Math.min(100, Math.max(0, Math.round((odUsed / OD_LIMIT) * 100)));
    const updatedAtLabel =
        new Intl.DateTimeFormat("id-ID", {
            timeZone: "Asia/Jakarta",
            day: "2-digit",
            month: "long",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
        }).format(new Date()) + " WIB";

    return (
        <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden mb-6">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">Posisi Saldo Kas &amp; Bank</h3>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-200/70 text-slate-700">
                            Akses Terbatas: Direksi &amp; Finance
                        </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">Diperbarui {updatedAtLabel}</p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4 lg:gap-6">
                    <div className="sm:text-right">
                        <div className="flex items-center sm:justify-end gap-2">
                            <p className="text-[11px] font-medium text-slate-500">Total Likuiditas</p>
                            <BankBalanceHistoryButton />
                        </div>
                        <p className="text-xl font-bold font-mono tabular-nums text-slate-900 tracking-tight">
                            {formatCurrency(total)}
                        </p>
                    </div>
                    <div className="border-t sm:border-t-0 sm:border-l border-slate-200 pt-3 sm:pt-0 sm:pl-6 min-w-[240px]">
                        <div className="flex items-center justify-between text-[11px] mb-1.5">
                            <span className="font-medium text-slate-500">Sisa Plafon OD Maybank</span>
                            <span className="font-mono font-semibold text-slate-800">{formatCurrency(odAvailable)}</span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-slate-700 rounded-full"
                                style={{ width: `${odUsagePct}%` }}
                            />
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                            Terpakai {formatCurrency(odUsed)} / Limit {formatCurrency(OD_LIMIT)}
                        </p>
                    </div>
                </div>
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {rows.map((r) => (
                    <div
                        key={r.code}
                        className="rounded-lg border border-slate-200 bg-white px-4 py-3.5 hover:border-slate-300 transition-colors flex flex-col justify-between"
                    >
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-800 truncate">{r.label}</p>
                                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                                    {r.rekening !== "-" ? `No. Rek ${r.rekening}` : `Akun ${r.code}`}
                                </p>
                            </div>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] font-medium text-slate-600 shrink-0">
                                {r.code}
                            </span>
                        </div>
                        <p className={`text-lg font-bold font-mono tabular-nums mt-3 ${r.balance < 0 ? "text-rose-600" : "text-slate-900"}`}>
                            {formatCurrency(r.balance)}
                        </p>
                    </div>
                ))}
                <BankBalanceWhatsAppButton
                    rows={rows}
                    total={total}
                    odAvailable={odAvailable}
                    odUsed={odUsed}
                    odLimit={OD_LIMIT}
                    reporterName={session?.user?.name || session?.user?.email || null}
                    updatedAtLabel={updatedAtLabel}
                />
            </div>
        </section>
    );
}
