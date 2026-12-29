import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { canViewBankBalances } from "@/lib/access";
import { getPrisma } from "@/lib/prisma";

const LIQUIDITY_CODES = ["101", "106", "107", "108", "109", "110"];

function toWibDateKey(d: Date): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(d);
}

export async function GET(req: NextRequest) {
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canViewBankBalances(session)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const prisma = getPrisma();
    const accounts = await prisma.financeAccount.findMany({
        where: { code: { in: LIQUIDITY_CODES } },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
    });

    const accIds = accounts.map((a) => a.id);
    const accById = new Map(accounts.map((a) => [a.id, a]));

    // Target month filter (default: current WIB month, e.g. "2026-12")
    const monthParam = req.nextUrl.searchParams.get("month");
    const defaultMonth = toWibDateKey(new Date()).slice(0, 7);
    const targetMonth = /^\d{4}-\d{2}$/.test(monthParam || "") ? String(monthParam) : defaultMonth;
    const [yStr, mStr] = targetMonth.split("-");
    const yearNum = Number(yStr);
    const monthNum = Number(mStr);
    const monthStartBoundary = new Date(`${targetMonth}-01T00:00:00+07:00`);
    const nextMonthYear = monthNum === 12 ? yearNum + 1 : yearNum;
    const nextMonthNum = monthNum === 12 ? 1 : monthNum + 1;
    const monthEndBoundary = new Date(
        `${nextMonthYear}-${String(nextMonthNum).padStart(2, "0")}-01T00:00:00+07:00`
    );

    const [totalAgg, beforeMonthAgg, monthEntries, recentEntries, recentAudits] = await Promise.all([
        prisma.journalEntry.groupBy({
            by: ["accountId", "type"],
            where: { accountId: { in: accIds } },
            _sum: { amount: true },
        }),
        prisma.journalEntry.groupBy({
            by: ["type"],
            where: {
                accountId: { in: accIds },
                date: { lt: monthStartBoundary },
            },
            _sum: { amount: true },
        }),
        prisma.journalEntry.findMany({
            where: {
                accountId: { in: accIds },
                date: { gte: monthStartBoundary, lt: monthEndBoundary },
            },
            select: {
                id: true,
                date: true,
                type: true,
                amount: true,
                accountId: true,
            },
            orderBy: { date: "asc" },
        }),
        prisma.journalEntry.findMany({
            where: { accountId: { in: accIds } },
            include: {
                account: { select: { code: true, name: true } },
                createdBy: { select: { name: true } },
                transaction: { select: { createdAt: true, referenceNumber: true, transactionType: true } },
            },
            orderBy: { id: "desc" },
            take: 50,
        }),
        prisma.auditLog.findMany({
            where: {
                action: {
                    in: [
                        "EDIT_SETTLED_PAYMENT",
                        "VOID_SETTLED_PAYMENT",
                        "CREATE_PARTNER_DEPOSIT",
                        "APPLY_PARTNER_DEPOSIT",
                        "DELETE_PARTNER_DEPOSIT",
                        "DELETE_FINANCE_TRANSACTION",
                        "DELETE_JOURNAL_ENTRY",
                    ],
                },
            },
            include: { user: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
            take: 30,
        }),
    ]);

    const accountBalances = accounts
        .map((a) => {
            let debit = 0;
            let credit = 0;
            for (const row of totalAgg) {
                if (row.accountId !== a.id) continue;
                if (row.type === "DEBIT") debit += Number(row._sum.amount || 0);
                else credit += Number(row._sum.amount || 0);
            }
            return {
                code: a.code,
                name: a.name,
                balance: debit - credit,
            };
        })
        .filter((a) => a.code !== "110" || a.balance !== 0);

    const currentTotalLiquidity = accountBalances.reduce((sum, a) => sum + a.balance, 0);

    let openingBeforeMonth = 0;
    for (const row of beforeMonthAgg) {
        const amt = Number(row._sum.amount || 0);
        if (row.type === "DEBIT") openingBeforeMonth += amt;
        else openingBeforeMonth -= amt;
    }

    const dailyMap = new Map<
        string,
        { dateKey: string; debit: number; credit: number; count: number; byCode: Record<string, number> }
    >();

    for (const je of monthEntries) {
        const key = toWibDateKey(je.date);
        const cur = dailyMap.get(key) || { dateKey: key, debit: 0, credit: 0, count: 0, byCode: {} };
        const amt = Number(je.amount || 0);
        const code = accById.get(je.accountId)?.code || "";
        if (je.type === "DEBIT") {
            cur.debit += amt;
            cur.byCode[code] = (cur.byCode[code] || 0) + amt;
        } else {
            cur.credit += amt;
            cur.byCode[code] = (cur.byCode[code] || 0) - amt;
        }
        cur.count += 1;
        dailyMap.set(key, cur);
    }

    const sortedDays = Array.from(dailyMap.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    let runningBalance = openingBeforeMonth;
    const dailyRows = sortedDays.map((day) => {
        const startBalance = runningBalance;
        const net = day.debit - day.credit;
        runningBalance += net;
        return {
            ...day,
            net,
            startBalance,
            endBalance: runningBalance,
        };
    });

    const formattedRecentEntries = recentEntries.map((je) => {
        const amt = Number(je.amount || 0);
        const isInflow = je.type === "DEBIT";
        const suspiciousTiny =
            isInflow &&
            amt > 0 &&
            amt < 1000 &&
            /pelunasan|penjualan|deposit|uang muka/i.test(je.description || "");
        return {
            id: je.id,
            postingDate: toWibDateKey(je.date),
            createdAt: je.transaction?.createdAt ? je.transaction.createdAt.toISOString() : null,
            accountCode: je.account.code,
            accountName: je.account.name,
            type: je.type,
            signedAmount: isInflow ? amt : -amt,
            amount: amt,
            description: je.description,
            actorName: je.createdBy?.name || "-",
            referenceNumber: je.transaction?.referenceNumber || null,
            suspiciousTiny,
        };
    });

    const formattedAudits = recentAudits.map((a) => ({
        id: a.id,
        createdAt: a.createdAt.toISOString(),
        action: a.action,
        resourceId: a.resourceId,
        actorName: a.user?.name || "-",
        details: a.details,
    }));

    return NextResponse.json({
        targetMonth,
        currentTotalLiquidity,
        accountBalances,
        openingBeforeMonth,
        closingAtMonthEnd: runningBalance,
        dailyRows: dailyRows.reverse(),
        recentEntries: formattedRecentEntries,
        recentAudits: formattedAudits,
    });
}
