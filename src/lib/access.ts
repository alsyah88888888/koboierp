export const BANK_BALANCE_VIEWER_EMAILS = [
    "admin@kola.id",            // Super Admin
    "admin@kolaborasi.id",      // Admin Utama
    "ferza@kolaborasi.id",      // Ferza (Direksi)
    "rian@kolaborasi.id",       // Riansyah
    "kusmawani@kolaborasi.id",  // Finance
    "dwirismawan@kolaborasi.id", // Dwi Rismawan
];

export const ACCOUNTING_ACCESS_EMAILS = [
    ...BANK_BALANCE_VIEWER_EMAILS,
    "andi@kolaborasi.id",       // Andi (akses Laba Rugi, Jurnal Non-Bank, Export Excel)
    "andisetiandi@kolaborasi.id",
];

export function canViewBankBalances(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    return BANK_BALANCE_VIEWER_EMAILS.includes(email);
}

export function canAccessAccountingReports(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    return ACCOUNTING_ACCESS_EMAILS.includes(email);
}
