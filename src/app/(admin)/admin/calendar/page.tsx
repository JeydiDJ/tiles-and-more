import { adminSales } from "@/lib/admin-sales";
import { getAdminRoute } from "@/lib/admin-path";
import { CrmCalendar } from "@/components/admin/crm-calendar";
import { getCrmOpportunities } from "@/services/crm.service";

export default async function AdminCalendarPage() {
  const [opportunities,sales] = await Promise.all([getCrmOpportunities(),adminSales()]);

  return (
    <div className="grid gap-6">
      {!sales && <p>Sales follow-ups unavailable. Showing CRM activity only.</p>}
      <CrmCalendar opportunities={opportunities} base={getAdminRoute()} followups={sales?.data.followups.map(({id,due,title,done})=>({id,due,title,done}))} />
    </div>
  );
}
