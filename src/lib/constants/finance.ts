/**
 * FinanceTransaction categories representing non-operating balance-sheet /
 * cash-reconciliation movements (AP/AR settlements, bank transfers, partner
 * deposits, refunds, director drawings, and cash exchanges). These must NEVER
 * be counted as operating expenses (Beban Operasional) or mixed into item
 * Traceability OPS columns.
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
] as const;

/**
 * Subset of non-operational categories exported into the dedicated
 * "Mutasi Keuangan Non-Ops" financial reporting sheet (excluding regular
 * PEMBELIAN/PENJUALAN settlement records already listed in Detail Pembelian/Penjualan).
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
] as const;

const NON_OPS_CATEGORY_LABELS: Record<string, string> = {
    PEMBELIAN_AP: "Pembayaran Pembelian / Hutang (AP)",
    PENJUALAN_AR: "Penerimaan / Koreksi Piutang (AR)",
    REFUND_RETUR: "Refund / Retur Barang",
    TRANSFER: "Transfer Antar Rekening",
    TRANSFER_INTERNAL: "Transfer Internal Bank / Kas",
    DEPOSIT_AR: "Uang Muka / Deposit Pelanggan",
    DEPOSIT_AP: "Uang Muka / Deposit Supplier",
    DIREKSI_PRIVE: "Prive / Mutasi Direksi",
    TUKARAN_ADJUST: "Tukar Uang / Penyesuaian Kas",
};

export function getNonOperationalCategoryLabel(category?: string | null): string {
    const key = String(category || "").trim().toUpperCase();
    return NON_OPS_CATEGORY_LABELS[key] || key || "-";
}
