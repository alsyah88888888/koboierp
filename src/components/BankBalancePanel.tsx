import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canViewBankBalances } from "@/lib/access";
import { formatCurrency } from "@/lib/utils";
import BankBalanceWhatsAppButton from "@/components/BankBalanceWhatsAppButton";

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
        <div className="erp-card p-6 mb-6 border-emerald-100">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-2 mb-4">
                <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.15em] text-emerald-600">Saldo Kas &amp; Bank (Rahasia — Direksi &amp; Finance)</p>
                    <h3 className="text-2xl font-black text-slate-900 tracking-tight">{formatCurrency(total)}</h3>
                </div>
                <p className="text-[11px] font-bold text-slate-500">
                    Sisa Plafon OD Maybank: <span className="text-emerald-700">{formatCurrency(odAvailable)}</span> dari {formatCurrency(OD_LIMIT)}
                </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {rows.map((r) => (
                    <div key={r.code} className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
                        <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">{r.label}</p>
                        <p className="text-[10px] font-mono text-slate-400">{r.rekening !== "-" ? `No. Rek ${r.rekening}` : `Akun ${r.code}`}</p>
                        <p className={`text-lg font-black mt-1 ${r.balance < 0 ? "text-rose-600" : "text-slate-900"}`}>{formatCurrency(r.balance)}</p>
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
        </div>
    );
}
