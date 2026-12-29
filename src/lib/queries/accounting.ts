import { getPrisma } from "@/lib/prisma";
import { serializeDecimal } from "@/lib/utils";

export interface AccountingReportParams {
    mode?: "MONTH" | "YEAR";
    month?: number; // 1..12
    year?: number;
    accountId?: string;
    search?: string;
    maskBankAccounts?: boolean;
}

const BANK_AND_CASH_CODES = ["101", "102", "103", "106", "107", "108", "109", "110"];

export function getAccountingPeriodBounds(params: AccountingReportParams) {
    const now = new Date();
    const mode = params.mode === "YEAR" ? "YEAR" : "MONTH";
    const year = params.year || now.getFullYear();
    const month = params.month || (now.getMonth() + 1);

    if (mode === "YEAR") {
        const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
        const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
        return { mode, year, month, start, end };
    }

    const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    return { mode, year, month, start, end };
}

export async function queryAccountingReport(params: AccountingReportParams = {}) {
    const prisma = getPrisma();
    const { mode, year, month, start, end } = getAccountingPeriodBounds(params);
    const search = (params.search || "").trim();
    const maskBank = Boolean(params.maskBankAccounts);

    const accounts = await prisma.financeAccount.findMany({
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true, type: true }
    });

    const visibleAccounts = maskBank
        ? accounts.filter((a) => !BANK_AND_CASH_CODES.includes(a.code))
        : accounts;
    const visibleIds = new Set(visibleAccounts.map((a) => a.id));

    const selectedAccountId = (params.accountId && visibleIds.has(params.accountId))
        ? params.accountId
        : (visibleAccounts[0]?.id || "");
    const selectedAccount = visibleAccounts.find((a) => a.id === selectedAccountId) || null;

    const journalWhere: any = {
        date: { gte: start, lte: end },
        ...(maskBank ? { account: { code: { notIn: BANK_AND_CASH_CODES } } } : {})
    };
    if (search) {
        journalWhere.OR = [
            { description: { contains: search, mode: "insensitive" } },
            { account: { name: { contains: search, mode: "insensitive" } } },
            { account: { code: { contains: search, mode: "insensitive" } } },
        ];
    }

    const [
        periodAgg,
        cumulativeAgg,
        openingLedgerAgg,
        ledgerEntriesRaw,
        journalEntriesRaw,
        periodDebitCreditAgg
    ] = await Promise.all([
        // 1. Period aggregation for P&L (INCOME & EXPENSE)
        prisma.journalEntry.groupBy({
            by: ["accountId", "type"],
            where: { date: { gte: start, lte: end } },
            _sum: { amount: true },
            _count: { _all: true }
        }),
        // 2. Cumulative aggregation up to period end for Balance Sheet (ALL accounts so Retained/Current Earnings is exact)
        prisma.journalEntry.groupBy({
            by: ["accountId", "type"],
            where: { date: { lte: end } },
            _sum: { amount: true },
            _count: { _all: true }
        }),
        // 3. Opening balance for selected Ledger account (strictly before period start)
        selectedAccount
            ? prisma.journalEntry.groupBy({
                by: ["type"],
                where: { accountId: selectedAccount.id, date: { lt: start } },
                _sum: { amount: true },
                _count: { _all: true }
            })
            : Promise.resolve([]),
        // 4. Ledger entries in period for selected account
        selectedAccount
            ? prisma.journalEntry.findMany({
                where: { accountId: selectedAccount.id, date: { gte: start, lte: end } },
                orderBy: [{ date: "asc" }, { id: "asc" }],
                select: {
                    id: true,
                    date: true,
                    description: true,
                    type: true,
                    amount: true,
                    accountId: true,
                    transactionId: true,
                    account: { select: { id: true, code: true, name: true, type: true } }
                }
            })
            : Promise.resolve([]),
        // 5. General Journal entries in period (full period, safe bound 5000)
        prisma.journalEntry.findMany({
            where: journalWhere,
            take: 5000,
            orderBy: [{ date: "desc" }, { id: "desc" }],
            select: {
                id: true,
                date: true,
                description: true,
                type: true,
                amount: true,
                accountId: true,
                transactionId: true,
                account: { select: { id: true, code: true, name: true, type: true } }
            }
        }),
        // 6. Period total Debit vs Credit check
        prisma.journalEntry.groupBy({
            by: ["type"],
            where: {
                date: { gte: start, lte: end },
                ...(maskBank ? { account: { code: { notIn: BANK_AND_CASH_CODES } } } : {})
            },
            _sum: { amount: true },
            _count: { _all: true }
        })
    ]);

    const buildSumMap = (rows: any[]) => {
        const map = new Map<string, { debit: number; credit: number; count: number }>();
        for (const r of rows) {
            const cur = map.get(r.accountId) || { debit: 0, credit: 0, count: 0 };
            const amt = Number(r._sum?.amount || 0);
            cur.count += Number(r._count?._all || 0);
            if (r.type === "DEBIT") cur.debit += amt;
            else cur.credit += amt;
            map.set(r.accountId, cur);
        }
        return map;
    };

    const periodMap = buildSumMap(periodAgg);
    const cumMap = buildSumMap(cumulativeAgg);

    // P&L (strictly for selected month/year)
    const revenueAccounts = accounts
        .filter((a) => a.type === "INCOME")
        .map((a) => {
            const s = periodMap.get(a.id) || { debit: 0, credit: 0, count: 0 };
            return { ...a, debit: s.debit, credit: s.credit, txCount: s.count, balance: s.credit - s.debit };
        });

    const expenseAccounts = accounts
        .filter((a) => a.type === "EXPENSE")
        .map((a) => {
            const s = periodMap.get(a.id) || { debit: 0, credit: 0, count: 0 };
            return { ...a, debit: s.debit, credit: s.credit, txCount: s.count, balance: s.debit - s.credit };
        });

    const totalRevenue = revenueAccounts.reduce((sum, a) => sum + a.balance, 0);
    const totalExpense = expenseAccounts.reduce((sum, a) => sum + a.balance, 0);
    const netIncome = totalRevenue - totalExpense;

    // Balance Sheet (cumulative up to end of selected period)
    const assetAccounts = accounts
        .filter((a) => a.type === "ASSET")
        .map((a) => {
            const s = cumMap.get(a.id) || { debit: 0, credit: 0, count: 0 };
            return { ...a, debit: s.debit, credit: s.credit, txCount: s.count, balance: s.debit - s.credit };
        });

    const liabilityAccounts = accounts
        .filter((a) => a.type === "LIABILITY")
        .map((a) => {
            const s = cumMap.get(a.id) || { debit: 0, credit: 0, count: 0 };
            return { ...a, debit: s.debit, credit: s.credit, txCount: s.count, balance: s.credit - s.debit };
        });

    const equityAccounts = accounts
        .filter((a) => a.type === "EQUITY")
        .map((a) => {
            const s = cumMap.get(a.id) || { debit: 0, credit: 0, count: 0 };
            return { ...a, debit: s.debit, credit: s.credit, txCount: s.count, balance: s.credit - s.debit };
        });

    // Cumulative net earnings up to period end (so Balance Sheet always balances!)
    const cumRevenue = accounts
        .filter((a) => a.type === "INCOME")
        .reduce((sum, a) => {
            const s = cumMap.get(a.id) || { debit: 0, credit: 0 };
            return sum + (s.credit - s.debit);
        }, 0);
    const cumExpense = accounts
        .filter((a) => a.type === "EXPENSE")
        .reduce((sum, a) => {
            const s = cumMap.get(a.id) || { debit: 0, credit: 0 };
            return sum + (s.debit - s.credit);
        }, 0);
    const cumulativeNetIncome = cumRevenue - cumExpense;

    const totalAsset = assetAccounts.reduce((sum, a) => sum + a.balance, 0);
    const totalLiability = liabilityAccounts.reduce((sum, a) => sum + a.balance, 0);
    const totalEquityRaw = equityAccounts.reduce((sum, a) => sum + a.balance, 0);
    const totalEquity = totalEquityRaw + cumulativeNetIncome;
    const balanceDiff = totalAsset - (totalLiability + totalEquity);

    // Ledger opening balance
    let openingBalance = 0;
    let openingCount = 0;
    if (selectedAccount) {
        const isDebitIncrease = selectedAccount.type === "ASSET" || selectedAccount.type === "EXPENSE";
        let openDebit = 0;
        let openCredit = 0;
        for (const r of openingLedgerAgg as any[]) {
            openingCount += Number(r._count?._all || 0);
            if (r.type === "DEBIT") openDebit += Number(r._sum?.amount || 0);
            else openCredit += Number(r._sum?.amount || 0);
        }
        openingBalance = isDebitIncrease ? openDebit - openCredit : openCredit - openDebit;
    }

    // Period journal totals
    let periodTotalDebit = 0;
    let periodTotalCredit = 0;
    let periodJournalCount = 0;
    for (const r of periodDebitCreditAgg as any[]) {
        periodJournalCount += Number(r._count?._all || 0);
        if (r.type === "DEBIT") periodTotalDebit += Number(r._sum?.amount || 0);
        else periodTotalCredit += Number(r._sum?.amount || 0);
    }

    return {
        period: { mode, month, year },
        accounts: visibleAccounts,
        selectedAccountId: selectedAccount?.id || "",
        pnl: {
            revenueAccounts,
            expenseAccounts,
            totalRevenue,
            totalExpense,
            netIncome,
        },
        balanceSheet: maskBank
            ? {
                restricted: true,
                assetAccounts: [],
                liabilityAccounts: [],
                equityAccounts: [],
                cumulativeNetIncome: 0,
                totalAsset: 0,
                totalLiability: 0,
                totalEquityRaw: 0,
                totalEquity: 0,
                balanceDiff: 0,
            }
            : {
                assetAccounts,
                liabilityAccounts,
                equityAccounts,
                cumulativeNetIncome,
                totalAsset,
                totalLiability,
                totalEquityRaw,
                totalEquity,
                balanceDiff,
            },
        ledger: {
            openingBalance,
            openingCount,
            entries: serializeDecimal(ledgerEntriesRaw),
        },
        journal: {
            totalDebit: periodTotalDebit,
            totalCredit: periodTotalCredit,
            totalCount: periodJournalCount,
            entries: serializeDecimal(journalEntriesRaw),
        },
    };
}
