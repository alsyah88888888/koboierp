export const SUPER_ADMIN_EMAILS = [
    "admin@kola.id",
    "admin@kolaborasi.id",
];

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
    if (!session?.user) return false;
    const email = String(session.user.email || "").trim().toLowerCase();
    const role = String(session.user.role || "").trim().toUpperCase();
    if (!email || FINANCE_BLOCKED_EMAILS.includes(email)) return false;
    if (SUPER_ADMIN_EMAILS.includes(email) || BANK_BALANCE_VIEWER_EMAILS.includes(email)) return true;

    const perms: string[] = Array.isArray(session.user.permissions) ? session.user.permissions : [];
    if (perms.length > 0) {
        return perms.includes("FINANCE");
    }
    return role === "FINANCE" || role === "ADMIN";
}

export function canAccessPartnerLedger(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || FINANCE_BLOCKED_EMAILS.includes(email)) return false;
    const perms: string[] = Array.isArray(session?.user?.permissions) ? session.user.permissions : [];
    if (SUPER_ADMIN_EMAILS.includes(email)) return true;
    if (perms.includes("PARTNER_LEDGER")) return true;
    if (perms.length === 0 && BANK_BALANCE_VIEWER_EMAILS.includes(email)) return true;
    return false;
}

export function canAccessAccountingReports(session: any): boolean {
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || FINANCE_BLOCKED_EMAILS.includes(email)) return false;
    if (!ACCOUNTING_ACCESS_EMAILS.includes(email)) return false;
    const perms: string[] = Array.isArray(session?.user?.permissions) ? session.user.permissions : [];
    if (SUPER_ADMIN_EMAILS.includes(email)) return true;
    return perms.length === 0 || perms.includes("ACCOUNTING");
}

export function hasModuleAccess(session: any, permissionKey: string): boolean {
    const user = session?.user;
    if (!user) return false;
    const email = String(user.email || "").trim().toLowerCase();
    const role = String(user.role || "").trim().toUpperCase();
    const perms: string[] = Array.isArray(user.permissions) ? user.permissions : [];

    if (
        FINANCE_BLOCKED_EMAILS.includes(email) &&
        ["FINANCE", "PARTNER_LEDGER", "ACCOUNTING", "SETTINGS"].includes(permissionKey)
    ) {
        return false;
    }

    if (permissionKey === "FINANCE") return canAccessFinanceModule(session);
    if (permissionKey === "PARTNER_LEDGER") return canAccessPartnerLedger(session);
    if (permissionKey === "ACCOUNTING") return canAccessAccountingReports(session);
    if (permissionKey === "DASHBOARD") return true;

    if (SUPER_ADMIN_EMAILS.includes(email)) {
        return true;
    }

    if (perms.length > 0) {
        if (perms.includes(permissionKey)) return true;
        if (
            permissionKey === "DELIVERY" &&
            (perms.includes("SALES") || perms.includes("WAREHOUSE") || perms.includes("PURCHASE"))
        ) {
            return true;
        }
        return false;
    }

    if (permissionKey === "DELIVERY" && ["ADMIN", "WAREHOUSE", "SALES", "PURCHASE", "DRIVER"].includes(role)) {
        return true;
    }

    return role === "ADMIN";
}

export function canManageUsers(session: any): boolean {
    if (!session?.user?.id) return false;
    if (isFinanceBlockedUser(session)) return false;
    const role = String(session.user.role || "").trim().toUpperCase();
    if (role !== "ADMIN") return false;
    return hasModuleAccess(session, "SETTINGS");
}
