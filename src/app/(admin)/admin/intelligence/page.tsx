import { IntelligenceExplorer } from "@/components/admin/intelligence-explorer";
import { requireAdminUser } from "@/lib/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export default async function IntelligencePage() {
  await requireAdminUser();
  const db = createSupabaseAdminClient();
  const [projectsResult, organizationsResult] = await Promise.all([
    db.from("intelligence_projects").select("source_id,name,emirate,area,segment,market_fit,developer_name,target_year,reported_stage,sales_priority,account_id,opportunity_id").order("source_id"),
    db.from("intelligence_organizations").select("source_id,name,role,public_channel,public_email,public_phone,source_url,account_id").order("name"),
  ]);
  if (projectsResult.error || organizationsResult.error) {
    throw new Error(projectsResult.error?.message ?? organizationsResult.error?.message);
  }
  return <IntelligenceExplorer projects={projectsResult.data ?? []} organizations={organizationsResult.data ?? []} />;
}
