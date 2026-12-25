"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { getAdminRoute } from "@/lib/admin-path";

type Project = {
  source_id: string; name: string; emirate: string | null; area: string | null;
  segment: string | null; market_fit: string | null; developer_name: string | null;
  target_year: string | null; reported_stage: string | null; sales_priority: string | null;
  account_id: string | null; opportunity_id: string | null;
};
type Organization = {
  source_id: string; name: string; role: string | null; public_channel: string | null;
  public_email: string | null; public_phone: string | null; source_url: string | null;
  account_id: string | null;
};

function safeUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function IntelligenceExplorer({ projects, organizations }: { projects: Project[]; organizations: Organization[] }) {
  const [section, setSection] = useState<"projects" | "organizations">("projects");
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("all");
  const visibleProjects = useMemo(() => projects.filter((project) => {
    const haystack = [project.name, project.emirate, project.area, project.developer_name, project.source_id].join(" ").toLowerCase();
    return haystack.includes(search.toLowerCase()) && (priority === "all" || project.sales_priority === priority);
  }), [projects, search, priority]);
  const visibleOrganizations = useMemo(() => organizations.filter((org) =>
    [org.name, org.role, org.public_email, org.source_id].join(" ").toLowerCase().includes(search.toLowerCase()),
  ), [organizations, search]);
  const high = projects.filter((project) => project.sales_priority === "High").length;
  const promoted = projects.filter((project) => project.opportunity_id).length;

  return <div className="grid gap-6">
    <section className="rounded-[1.75rem] border border-[#e3e7f0] bg-white p-5 shadow-[0_14px_30px_rgba(35,31,32,0.04)] sm:p-6">
      <p className="text-[11px] uppercase tracking-[0.22em] text-[#9793a0]">Accounts / Research</p>
      <h1 className="mt-2 text-[1.7rem] font-semibold tracking-tight text-[#17141a] sm:text-[2rem]">Project Intelligence</h1>
      <p className="mt-2 text-sm text-[#6f6a75]">Research leads stay here until you promote them into active opportunities.</p>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        {[["Projects researched", projects.length], ["High priority", high], ["Promoted to opportunities", promoted]].map(([label, count]) =>
          <div key={label} className="rounded-xl border border-[#e7e9f2] bg-[#fafbfe] p-4"><p className="text-xs text-[#6f6a75]">{label}</p><p className="mt-2 text-2xl font-semibold text-[#17141a]">{count}</p></div>,
        )}
      </div>
    </section>
    <section className="rounded-[1.5rem] border border-[#e3e7f0] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setSection("projects")} className={`rounded-lg px-4 py-2 text-sm ${section === "projects" ? "bg-[#33343a] text-white" : "bg-[#f2f3f7] text-[#33343a]"}`}>Projects ({projects.length})</button>
        <button type="button" onClick={() => setSection("organizations")} className={`rounded-lg px-4 py-2 text-sm ${section === "organizations" ? "bg-[#33343a] text-white" : "bg-[#f2f3f7] text-[#33343a]"}`}>Organizations ({organizations.length})</button>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <input aria-label="Search research" placeholder="Search name, developer, area…" value={search} onChange={(event) => setSearch(event.target.value)} className="min-w-56 flex-1 rounded-lg border border-[#dfe2eb] px-3 py-2 text-sm text-[#17141a]" />
        {section === "projects" && <select aria-label="Priority" value={priority} onChange={(event) => setPriority(event.target.value)} className="rounded-lg border border-[#dfe2eb] px-3 py-2 text-sm text-[#17141a]"><option value="all">All priorities</option><option>High</option><option>Medium</option><option>Low</option></select>}
      </div>
      {section === "projects" ? <div className="mt-4 divide-y divide-[#edf0f6]">
        {visibleProjects.map((project) => <Link key={project.source_id} href={getAdminRoute(`/intelligence/${project.source_id}`)} className="block py-4 hover:bg-[#fafbfe] sm:px-2">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium text-[#17141a]">{project.name}</p><p className="mt-1 text-xs text-[#6f6a75]">{project.source_id} · {[project.emirate, project.area, project.developer_name].filter(Boolean).join(" · ")}</p></div><span className="rounded-full bg-[#f2f3f7] px-3 py-1 text-xs text-[#444650]">{project.opportunity_id ? "Opportunity" : project.sales_priority ?? "Unrated"}</span></div>
          <p className="mt-2 text-xs text-[#6f6a75]">{[project.target_year, project.reported_stage].filter(Boolean).join(" · ")}</p>
        </Link>)}
        {!visibleProjects.length && <p className="py-6 text-sm text-[#6f6a75]">No matching projects.</p>}
      </div> : <div className="mt-4 divide-y divide-[#edf0f6]">
        {visibleOrganizations.map((org) => <div key={org.source_id} className="py-4 sm:px-2"><div className="flex flex-wrap justify-between gap-2"><p className="font-medium text-[#17141a]">{org.name}</p><p className="text-xs text-[#6f6a75]">{org.role}</p></div><p className="mt-1 text-xs text-[#6f6a75]">{org.public_channel}</p><div className="mt-2 flex flex-wrap gap-4 text-sm">{org.public_email && <a className="text-[var(--brand)]" href={`mailto:${org.public_email}`}>{org.public_email}</a>}{org.public_phone && <span>{org.public_phone}</span>}{org.account_id && <Link className="text-[var(--brand)]" href={getAdminRoute(`/crm/${org.account_id}`)}>Open account</Link>}{safeUrl(org.source_url) && <a className="text-[var(--brand)]" href={safeUrl(org.source_url)!} target="_blank" rel="noopener noreferrer">Source ↗</a>}</div></div>)}
        {!visibleOrganizations.length && <p className="py-6 text-sm text-[#6f6a75]">No matching organizations.</p>}
      </div>}
    </section>
  </div>;
}
