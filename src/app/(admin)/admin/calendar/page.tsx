import { adminSales } from "@/lib/admin-sales";
import { getAdminRoute } from "@/lib/admin-path";
import { CrmCalendar } from "@/components/admin/crm-calendar";
import { getCrmOpportunities } from "@/services/crm.service";
import { requireAdminUser } from "@/lib/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export default async function AdminCalendarPage() {
  await requireAdminUser();
  const [opportunities,sales,intelligence] = await Promise.all([
    getCrmOpportunities(undefined,false),
    adminSales("calendar"),
    createSupabaseAdminClient().from("intelligence_followups").select("project_source_id,due_date,status,intelligence_projects(name)").not("due_date","is",null),
  ]);
  if (intelligence.error) throw new Error(intelligence.error.message);
  const intelligenceFollowups = (intelligence.data ?? []).filter((item) => item.due_date).map((item) => ({
    id: item.project_source_id,
    due: item.due_date!,
    title: Array.isArray(item.intelligence_projects) ? item.intelligence_projects[0]?.name ?? item.project_source_id : (item.intelligence_projects as {name?:string} | null)?.name ?? item.project_source_id,
    done: item.status === "Completed" || item.status === "Closed",
  }));

  return (
    <div className="grid gap-6">
      {!sales && <p>Sales follow-ups unavailable. Showing CRM activity only.</p>}
      <CrmCalendar opportunities={opportunities} base={getAdminRoute()} followups={sales?.followups} intelligenceFollowups={intelligenceFollowups} />
    </div>
  );
}
