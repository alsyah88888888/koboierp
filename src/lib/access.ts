export const FINANCE_BLOCKED_EMAILS = [
    "dwirismawan@kolaborasi.id",
];

export const BANK_BALANCE_VIEWER_EMAILS = [
    "admin@kola.id",            // Super Admin
    "admin@kolaborasi.id",      // Admin Utama
    "ferza@kolaborasi.id",      // Ferza (Direksi)
    "rian@kolaborasi.id",       // Riansyah
    "kusmawani@kolaborasi.id",  // Finance
];

export const ACCOUNTING_ACCESS_EMAILS = [
    ...BANK_BALANCE_VIEWER_EMAILS,
    "andi@kolaborasi.id",       // Andi (akses Laba Rugi, Jurnal Non-Bank, Export Excel)
    "andisetiandi@kolaborasi.id",
];

export function isFinanceBlockedUser(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    return FINANCE_BLOCKED_EMAILS.includes(email);
}

export function canViewBankBalances(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || FINANCE_BLOCKED_EMAILS.includes(email)) return false;
    return BANK_BALANCE_VIEWER_EMAILS.includes(email);
}

export function canAccessFinanceModule(session: any): boolean {
    return canViewBankBalances(session);
}

export function canAccessPartnerLedger(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || FINANCE_BLOCKED_EMAILS.includes(email)) return false;
    if (BANK_BALANCE_VIEWER_EMAILS.includes(email)) return true;
    const permissions: string[] = Array.isArray(session?.user?.permissions) ? session.user.permissions : [];
    return permissions.includes("PARTNER_LEDGER");
}

export function canAccessAccountingReports(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || FINANCE_BLOCKED_EMAILS.includes(email)) return false;
    return ACCOUNTING_ACCESS_EMAILS.includes(email);
}
