"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminUser } from "@/lib/admin-auth";
import { getAdminRoute } from "@/lib/admin-path";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function promoteIntelligenceProject(formData: FormData) {
  await requireAdminUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();
  const selectedAccountId = String(formData.get("accountId") ?? "").trim();
  if (!/^UAE-\d{3,}$/.test(sourceId)) throw new Error("Invalid project ID.");
  const db = createSupabaseAdminClient();
  const { data: project, error } = await db.from("intelligence_projects").select("*").eq("source_id", sourceId).single();
  if (error || !project) throw new Error(error?.message ?? "Project not found.");
  if (project.opportunity_id) redirect(getAdminRoute(`/crm/opportunities/${project.opportunity_id}`));
  const { data: recovered, error: recoveryError } = await db.from("crm_opportunities").select("id,account_id").eq("intelligence_source_id", sourceId).maybeSingle();
  if (recoveryError) throw new Error(recoveryError.message);
  if (recovered) {
    const { error: linkError } = await db.from("intelligence_projects").update({ account_id: recovered.account_id, opportunity_id: recovered.id, updated_at: new Date().toISOString() }).eq("source_id", sourceId);
    if (linkError) throw new Error(linkError.message);
    redirect(getAdminRoute(`/crm/opportunities/${recovered.id}`));
  }

  let accountId: string = selectedAccountId || project.account_id || "";
  if (selectedAccountId) {
    const { data: account, error: accountError } = await db.from("crm_accounts").select("id").eq("id", selectedAccountId).maybeSingle();
    if (accountError || !account) throw new Error("Selected Account is unavailable.");
  }
  if (!accountId) {
    const name = String(project.developer_name ?? "").trim();
    if (!name || name.toLowerCase() === "not verified") throw new Error("Choose an Account before promoting this project.");
    const { data: matchingAccounts, error: matchError } = await db.from("crm_accounts").select("id,name").ilike("name", name);
    if (matchError) throw new Error(matchError.message);
    if (matchingAccounts.length === 1 && matchingAccounts[0].name.toLowerCase() === name.toLowerCase()) {
      accountId = matchingAccounts[0].id;
    } else {
      const { data: account, error: createError } = await db.from("crm_accounts").insert({ name, industry: "Developer", notes: `Created from Project Intelligence ${sourceId}. Verify company details before outreach.` }).select("id").single();
      if (createError || !account) throw new Error(createError?.message ?? "Could not create Account.");
      accountId = account.id;
    }
  }

  const original = project.source_data as Record<string, string | null>;
  const location = [project.area, project.emirate].filter(Boolean).join(", ") || null;
  const { data: insertedOpportunity, error: opportunityError } = await db.from("crm_opportunities").insert({
    account_id: accountId,
    intelligence_source_id: sourceId,
    name: project.name,
    location,
    architect_designer_firm: original["Architect / design team"] === "Not verified" ? null : original["Architect / design team"],
    owner_name: project.developer_name,
    stage: "new_lead",
    source: "project_intelligence",
    notes: `Research source: ${sourceId}\n${project.primary_source_url ?? ""}\n${project.priority_rationale ?? ""}`.trim(),
  }).select("id").single();
  let opportunity = insertedOpportunity;
  if (opportunityError?.code === "23505") {
    const { data: existing, error: existingError } = await db.from("crm_opportunities").select("id,account_id").eq("intelligence_source_id", sourceId).maybeSingle();
    if (existingError || !existing) throw new Error(existingError?.message ?? "Could not recover the existing Opportunity.");
    opportunity = existing;
    accountId = existing.account_id;
  } else if (opportunityError || !opportunity) {
    throw new Error(opportunityError?.message ?? "Could not create Opportunity.");
  }
  const { error: linkError } = await db.from("intelligence_projects").update({ account_id: accountId, opportunity_id: opportunity.id, updated_at: new Date().toISOString() }).eq("source_id", sourceId);
  if (linkError) throw new Error(linkError.message);
  if (project.developer_name) {
    const { error: organizationError } = await db.from("intelligence_organizations").update({ account_id: accountId, updated_at: new Date().toISOString() }).ilike("name", project.developer_name).is("account_id", null);
    if (organizationError) throw new Error(organizationError.message);
  }
  revalidatePath(getAdminRoute("/intelligence"));
  redirect(getAdminRoute(`/crm/opportunities/${opportunity.id}`));
}

export async function updateIntelligenceFollowup(formData: FormData) {
  await requireAdminUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();
  if (!/^UAE-\d{3,}$/.test(sourceId)) throw new Error("Invalid project ID.");
  const status = String(formData.get("status") ?? "Not started");
  if (!["Not started", "In progress", "Waiting", "Completed", "Closed"].includes(status)) throw new Error("Invalid status.");
  const dueDate = String(formData.get("dueDate") ?? "").trim();
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new Error("Invalid date.");
  const db = createSupabaseAdminClient();
  const { error } = await db.from("intelligence_followups").update({
    owner_name: String(formData.get("ownerName") ?? "").trim() || null,
    due_date: dueDate || null,
    status,
    notes: String(formData.get("notes") ?? "").trim() || null,
    updated_at: new Date().toISOString(),
  }).eq("project_source_id", sourceId);
  if (error) throw new Error(error.message);
  revalidatePath(getAdminRoute(`/intelligence/${sourceId}`));
}
