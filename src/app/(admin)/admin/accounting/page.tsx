import { adminSales } from "@/lib/admin-sales";
import { getAdminRoute } from "@/lib/admin-path";
import { AccountingWorkspace } from "@/components/admin/accounting-workspace";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { getAccountingPeriods } from "@/services/accounting.service";


export default async function AdminAccountingPage() {
  const [periods,sales]=await Promise.all([
    hasSupabaseEnv()?getAccountingPeriods().catch(()=>null):null,
    adminSales("payments")
  ]);
  return <AccountingWorkspace base={getAdminRoute()} payments={sales?.payments??null} periods={periods??[]} isDatabaseReady={periods!==null} />;
}
