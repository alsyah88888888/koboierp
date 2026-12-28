export const BANK_BALANCE_VIEWER_EMAILS = [
    "admin@kola.id",            // Super Admin
    "admin@kolaborasi.id",      // Admin Utama
    "ferza@kolaborasi.id",      // Ferza (Direksi)
    "rian@kolaborasi.id",       // Riansyah
    "kusmawani@kolaborasi.id",  // Finance
    "dwirismawan@kolaborasi.id", // Dwi Rismawan
];

export function canViewBankBalances(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    return BANK_BALANCE_VIEWER_EMAILS.includes(email);
}
