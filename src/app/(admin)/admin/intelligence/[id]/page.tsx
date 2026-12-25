import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminUser } from "@/lib/admin-auth";
import { getAdminRoute } from "@/lib/admin-path";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { promoteIntelligenceProject, updateIntelligenceFollowup } from "../actions";

function safeUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export default async function IntelligenceProjectPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminUser();
  const { id } = await params;
  const db = createSupabaseAdminClient();
  const [projectResult, followupResult, accountsResult] = await Promise.all([
    db.from("intelligence_projects").select("*").eq("source_id", id).maybeSingle(),
    db.from("intelligence_followups").select("*").eq("project_source_id", id).maybeSingle(),
    db.from("crm_accounts").select("id,name").order("name"),
  ]);
  if (projectResult.error || followupResult.error || accountsResult.error) {
    throw new Error(projectResult.error?.message ?? followupResult.error?.message ?? accountsResult.error?.message);
  }
  const project = projectResult.data;
  if (!project) notFound();
  const followup = followupResult.data;
  const accounts = accountsResult.data ?? [];
  const evidence = project.source_data as Record<string, string | null>;
  const sourceFields = ["Primary project source URL", "Additional evidence URL", "Additional evidence URL 2", "Contact evidence URL"];
  const hiddenFields = new Set(["Project ID", "Project / separately marketed phase", ...sourceFields]);
  const existingAccount = accounts.find((account) => account.id === project.account_id);
  const inputClass = "w-full rounded-lg border border-[#dfe2eb] bg-white px-3 py-2 text-sm text-[#17141a]";

  return <div className="grid gap-6">
    <section className="rounded-[1.75rem] border border-[#e3e7f0] bg-white p-5 shadow-[0_14px_30px_rgba(35,31,32,0.04)] sm:p-6">
      <Link href={getAdminRoute("/intelligence")} className="text-sm text-[var(--brand)]">← Project Intelligence</Link>
      <p className="mt-5 text-[11px] uppercase tracking-[0.22em] text-[#9793a0]">UAE Research · {project.source_id}</p>
      <h1 className="mt-2 text-[1.7rem] font-semibold tracking-tight text-[#17141a] sm:text-[2rem]">{project.name}</h1>
      <p className="mt-2 text-sm text-[#6f6a75]">{[project.emirate, project.area, project.segment].filter(Boolean).join(" · ")}</p>
      <div className="mt-5 flex flex-wrap gap-2 text-xs">
        {[project.sales_priority, project.market_fit, project.target_year, project.reported_stage].filter(Boolean).map((item: string) => <span key={item} className="rounded-full bg-[#f2f3f7] px-3 py-1 text-[#444650]">{item}</span>)}
      </div>
      <div className="mt-5 flex flex-wrap gap-4 text-sm">
        {project.account_id && <Link href={getAdminRoute(`/crm/${project.account_id}`)} className="text-[var(--brand)]">Open Account ↗</Link>}
        {project.opportunity_id && <Link href={getAdminRoute(`/crm/opportunities/${project.opportunity_id}`)} className="text-[var(--brand)]">Open Opportunity ↗</Link>}
      </div>
    </section>

    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
      <div className="grid gap-6">
        <section className="rounded-[1.5rem] border border-[#e3e7f0] bg-white p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-[#17141a]">Research details</h2>
          <p className="mt-1 text-sm text-[#6f6a75]">Values are reported or assessed in the client workbook. Check evidence before outreach or pricing.</p>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            {Object.entries(evidence).filter(([key, value]) => !hiddenFields.has(key) && value).map(([key, value]) =>
              <div key={key} className="border-t border-[#edf0f6] pt-3"><dt className="text-xs text-[#827e89]">{key}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-[#242129]">{value}</dd></div>,
            )}
          </dl>
        </section>
        <section className="rounded-[1.5rem] border border-[#e3e7f0] bg-white p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-[#17141a]">Source evidence</h2>
          <div className="mt-4 grid gap-3">
            {sourceFields.map((field) => {
              const url = safeUrl(evidence[field]);
              return url ? <a key={field} href={url} target="_blank" rel="noopener noreferrer" className="break-all text-sm text-[var(--brand)]">{field} ↗</a> : null;
            })}
          </div>
        </section>
      </div>

      <div className="grid content-start gap-6">
        <section className="rounded-[1.5rem] border border-[#e3e7f0] bg-white p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-[#17141a]">Account and Opportunity</h2>
          {project.opportunity_id ? <p className="mt-3 text-sm text-[#6f6a75]">This research project is linked to an active Opportunity.</p> : <>
            <p className="mt-2 text-sm text-[#6f6a75]">Promote this project when it becomes a real sales lead. Research project values are not used as quotation values.</p>
            <form action={promoteIntelligenceProject} className="mt-4 grid gap-3">
              <input type="hidden" name="sourceId" value={project.source_id} />
              <label className="text-sm font-medium text-[#33343a]" htmlFor="accountId">Account</label>
              <select id="accountId" name="accountId" defaultValue={project.account_id ?? ""} className={inputClass}>
                <option value="">Create or match Account: {project.developer_name || "select an Account"}</option>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
              </select>
              {existingAccount && <p className="text-xs text-[#6f6a75]">Matched to {existingAccount.name}</p>}
              <button type="submit" className="rounded-lg bg-[#33343a] px-4 py-2 text-sm font-medium text-white">Promote to Opportunity</button>
            </form>
          </>}
        </section>
        {followup && <section className="rounded-[1.5rem] border border-[#e3e7f0] bg-white p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-[#17141a]">Research follow-up</h2>
          <p className="mt-2 text-sm text-[#6f6a75]">{followup.suggested_action}</p>
          <p className="mt-2 text-xs text-[#827e89]">Target: {followup.target_role ?? "Not specified"}</p>
          <form action={updateIntelligenceFollowup} className="mt-4 grid gap-3">
            <input type="hidden" name="sourceId" value={project.source_id} />
            <label className="text-xs text-[#827e89]">Status<select name="status" defaultValue={followup.status} className={inputClass}>{["Not started", "In progress", "Waiting", "Completed", "Closed"].map((status) => <option key={status}>{status}</option>)}</select></label>
            <label className="text-xs text-[#827e89]">Owner<input name="ownerName" defaultValue={followup.owner_name ?? ""} className={inputClass} /></label>
            <label className="text-xs text-[#827e89]">Next follow-up date<input type="date" name="dueDate" defaultValue={followup.due_date ?? ""} className={inputClass} /></label>
            <label className="text-xs text-[#827e89]">Notes<textarea name="notes" rows={3} defaultValue={followup.notes ?? ""} className={inputClass} /></label>
            <button type="submit" className="rounded-lg border border-[#dfe2eb] px-4 py-2 text-sm font-medium text-[#33343a]">Save follow-up</button>
          </form>
        </section>}
      </div>
    </div>
  </div>;
}
