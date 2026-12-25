import { adminSales } from "@/lib/admin-sales";
import { getAdminRoute } from "@/lib/admin-path";
import { AccountingWorkspace } from "@/components/admin/accounting-workspace";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { getAccountingPeriods } from "@/services/accounting.service";
import type { AccountingPeriod } from "@/types/accounting";

export default async function AdminAccountingPage() {
  let periods: AccountingPeriod[] = [];
  let isDatabaseReady = hasSupabaseEnv();

  if (hasSupabaseEnv()) {
    try {
      periods = await getAccountingPeriods();
    } catch {
      isDatabaseReady = false;
    }
  }

  const sales = await adminSales();
  const payments = sales?.full ? sales.data.accountEntries.filter(e=>
    (!e.currency || e.currency==="PHP") && ["Customer receipt","Supplier payment"].includes(e.type)
  ).map(({type,date,amount})=>({type,date,amount:Number(amount)})) : null;
  return <AccountingWorkspace base={getAdminRoute()} payments={payments} periods={periods} isDatabaseReady={isDatabaseReady} />;
}
