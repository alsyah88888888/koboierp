import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { MasterDataDashboard } from "./MasterDataDashboard";

import { headers } from "next/headers";

export default async function MasterDataPage() {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const session = await getServerSession(getAuthOptions()) as any;


    if (!session?.user) {
        redirect("/login");
    }

    const userRole = session.user.role?.toUpperCase() || "";
    const userPermissions: string[] = session.user.permissions || [];

    if (!["ADMIN", "PURCHASE", "WAREHOUSE"].includes(userRole) && !userPermissions.includes("MASTER")) {
        redirect("/");
    }

    return (
        <div className="p-4 md:p-8">
            <MasterDataDashboard />
        </div>
    );
}
