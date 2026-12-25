import { adminSales } from "@/lib/admin-sales";
import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { getAdminRoute } from "@/lib/admin-path";
import { createPageMetadata } from "@/lib/seo";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = createPageMetadata({
  title: "Admin",
  description: "Private admin area.",
  path: getAdminRoute(),
  noIndex: true,
});

metadata.manifest = getAdminRoute("/manifest");
metadata.appleWebApp = {
  capable: true,
  title: "TILES & MORE Admin",
  statusBarStyle: "default",
};

export default async function AdminWorkspaceLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let userEmail: string | undefined;
  let restricted = false;
  let noSales = false;

  if (hasSupabaseEnv()) {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    userEmail = user?.email;
    const grant = user?.app_metadata.sales_branches;
    restricted = Array.isArray(grant);
    noSales = restricted ? !grant.length || !grant.every((id:unknown)=>typeof id==="string" && id) :
      grant == null ? !(await adminSales()) : grant !== "*";
  }

  return (
    <AdminShell userEmail={userEmail} base={getAdminRoute()} restricted={restricted} noSales={noSales}>
      {children}
    </AdminShell>
  );
}
