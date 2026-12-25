import { getAdminRoute } from "@/lib/admin-path";
import { notFound } from "next/navigation";
import Link from "next/link";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { CrmOpportunityDetail } from "@/components/admin/crm-opportunity-detail";
import {
  getCrmContacts,
  getCrmOpportunityActivity,
  getCrmOpportunityAttachments,
  getCrmOpportunityById,
} from "@/services/crm.service";

export default async function AdminCrmOpportunityDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const opportunity = await getCrmOpportunityById(id);

  if (!opportunity) {
    notFound();
  }

  const [contacts, activity, attachments] = await Promise.all([
    getCrmContacts(opportunity.accountId),
    getCrmOpportunityActivity(opportunity.id),
    getCrmOpportunityAttachments(opportunity.id),
  ]);

  const { data: research, error: researchError } = await createSupabaseAdminClient()
    .from("intelligence_projects").select("source_id,name").eq("opportunity_id", id).maybeSingle();
  if (researchError) throw new Error(researchError.message);
  return <div className="grid gap-4">
    {research && <Link href={getAdminRoute(`/intelligence/${research.source_id}`)} className="rounded-xl border border-[#e3e7f0] bg-white px-5 py-3 text-sm text-[var(--brand)]">View UAE research and source evidence for {research.name} ↗</Link>}
    <CrmOpportunityDetail base={getAdminRoute()} opportunity={opportunity} contacts={contacts} activity={activity} attachments={attachments} />
  </div>;
}
