import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { getAuthOptions } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access";
import { getAllCmsContentsForAdminAction } from "@/actions/cms";
import CmsModuleDashboard from "@/app/cms/CmsModuleDashboard";

export const dynamic = "force-dynamic";

export default async function CmsModulePage() {
    await headers();
    const session = await getServerSession(getAuthOptions()) as any;

    if (!session) {
        redirect("/login");
    }
    if (!hasModuleAccess(session, "CMS")) {
        redirect("/");
    }

    const items = await getAllCmsContentsForAdminAction();

    return (
        <CmsModuleDashboard 
            initialItems={items} 
            currentUser={session.user} 
        />
    );
}
