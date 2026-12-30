import React from "react";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { canAccessFinanceModule } from "@/lib/access";

export default async function AgingLayout({ children }: { children: React.ReactNode }) {
    const session = (await getServerSession(getAuthOptions())) as any;
    if (!session) {
        redirect("/login");
    }
    if (!canAccessFinanceModule(session)) {
        redirect("/");
    }
    return <>{children}</>;
}
