/**
 * FinanceTransaction categories representing non-operating balance-sheet /
 * cash-reconciliation movements and Finance-only ledger overheads (AP/AR
 * settlements, bank transfers, partner deposits, refunds, director drawings,
 * cash exchanges, bank admin fees, payroll/BPJS, taxes, utilities, etc.).
 * These must NEVER be counted as operational expenses (Beban Operasional) or
 * mixed into item Traceability OPS columns.
 */
export const NON_OPERATIONAL_FINANCE_CATEGORIES = [
    "PEMBELIAN",
    "PEMBELIAN_AP",
    "PENJUALAN",
    "PENJUALAN_AR",
    "TRANSFER",
    "TRANSFER_INTERNAL",
    "DEPOSIT_AR",
    "DEPOSIT_AP",
    "REFUND_RETUR",
    "DIREKSI_PRIVE",
    "TUKARAN_ADJUST",
    "ADMIN_BANK",
    "GAJI_SDM",
    "PAJAK",
    "BPJS",
    "LEASING_KENDARAAN",
    "OPS_TOPUP",
    "UTILITAS",
    "TANPA_KETERANGAN",
] as const;

/**
 * Categories exported into the dedicated "Mutasi Keuangan Non-Ops" financial
 * reporting sheet (excluding regular PEMBELIAN/PENJUALAN settlement records
 * already listed in Detail Pembelian/Penjualan).
 */
export const NON_OPERATIONAL_REPORT_CATEGORIES = [
    "PEMBELIAN_AP",
    "PENJUALAN_AR",
    "REFUND_RETUR",
    "TRANSFER",
    "TRANSFER_INTERNAL",
    "DEPOSIT_AR",
    "DEPOSIT_AP",
    "DIREKSI_PRIVE",
    "TUKARAN_ADJUST",
    "ADMIN_BANK",
    "GAJI_SDM",
    "PAJAK",
    "BPJS",
    "LEASING_KENDARAAN",
    "OPS_TOPUP",
    "UTILITAS",
    "TANPA_KETERANGAN",
] as const;

const NON_OPS_CATEGORY_LABELS: Record<string, string> = {
    PEMBELIAN_AP: "Pembayaran Pembelian / Hutang (AP)",
    PEMBELIAN: "Pembayaran Pembelian (Rekon)",
    PENJUALAN_AR: "Penerimaan / Koreksi Piutang (AR)",
    PENJUALAN: "Penerimaan Penjualan (Rekon)",
    REFUND_RETUR: "Refund / Retur Barang",
    TRANSFER: "Transfer Antar Rekening",
    TRANSFER_INTERNAL: "Transfer Internal Bank / Kas",
    DEPOSIT_AR: "Uang Muka / Deposit Pelanggan",
    DEPOSIT_AP: "Uang Muka / Deposit Supplier",
    DIREKSI_PRIVE: "Prive / Mutasi Direksi",
    TUKARAN_ADJUST: "Tukar Uang / Penyesuaian Kas",
    OPERASIONAL: "Mutasi Finance / Rekon Bank (Non-PR)",
    ADMIN_BANK: "Biaya Administrasi Bank",
    GAJI_SDM: "Gaji & Tunjangan SDM",
    PAJAK: "Pembayaran / Setoran Pajak",
    BPJS: "Pembayaran BPJS",
    LEASING_KENDARAAN: "Leasing / Angsuran Kendaraan",
    OPS_TOPUP: "Top Up / Dropping Kas Operasional",
    UTILITAS: "Biaya Utilitas (Listrik, Air, Internet)",
    TANPA_KETERANGAN: "Mutasi Bank Belum Teridentifikasi",
};

export function getNonOperationalCategoryLabel(category?: string | null, description?: string | null): string {
    const key = String(category || "").trim().toUpperCase();
    if (key) {
        return NON_OPS_CATEGORY_LABELS[key] || key;
    }
    if (String(description || "").includes("[Rekon Excel")) {
        return "Rekon Bank Finance";
    }
    return "Input Manual Finance";
}

/**
 * Prisma where filter for strict Operational-only transactions (Pengajuan PR /
 * biaya pengiriman), excluding all Finance reconciliation imports ([Rekon Excel ...],
 * even when tagged category='OPERASIONAL'), non-operational Finance categories,
 * and manual Finance-team entries that are not PR disbursements.
 */
export function buildOperationalFinanceWhere(extraWhere: Record<string, any> = {}): Record<string, any> {
    const conditions: Record<string, any>[] = [
        { category: { notIn: [...NON_OPERATIONAL_FINANCE_CATEGORIES] } },
        { NOT: { id: { startsWith: "ft_rex_" } } },
        { NOT: { description: { contains: "[Rekon Excel" } } },
        {
            OR: [
                { createdById: null },
                { createdBy: { role: { not: "FINANCE" } } },
                { description: { startsWith: "Payment for " } },
            ],
        },
    ];
    if (Object.keys(extraWhere).length > 0) {
        conditions.unshift(extraWhere);
    }
    return { AND: conditions };
}

/**
 * Prisma where filter for the separate Finance reporting sheet ("Mutasi Keuangan
 * Non-Ops"): captures non-operational Finance categories, all [Rekon Excel ...]
 * reconciliation imports (including OPERASIONAL/PENJUALAN rekon rows), and manual
 * non-PR entries created by Finance users (excluding standard AR/AP settlements).
 */
export function buildNonOperationalFinanceWhere(extraWhere: Record<string, any> = {}): Record<string, any> {
    const financeScope: Record<string, any> = {
        OR: [
            { category: { in: [...NON_OPERATIONAL_REPORT_CATEGORIES] } },
            { id: { startsWith: "ft_rex_" } },
            { description: { contains: "[Rekon Excel" } },
            {
                AND: [
                    { createdBy: { role: "FINANCE" } },
                    { NOT: { description: { startsWith: "Payment for " } } },
                    {
                        OR: [
                            { category: null },
                            { category: { notIn: ["PEMBELIAN", "PENJUALAN"] } },
                        ],
                    },
                ],
            },
        ],
    };
    if (Object.keys(extraWhere).length > 0) {
        return { AND: [extraWhere, financeScope] };
    }
    return financeScope;
}
