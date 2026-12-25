import { unstable_rethrow } from "next/navigation";
import "server-only";
import { cache } from "react";
import { getAdminUser } from "./admin-auth";
import { createSupabaseAdminClient } from "./supabase/admin";
import { readSales } from "./sales-migration.mjs";
import { visibleSales } from "./sales-data.mjs";

type Activity = {
  id: string;
  title: string;
  due: string;
  done: boolean;
  branchId: string;
};
type Snapshot = {
  followups: Activity[];
  projects: { id: string; sourceId?: string }[];
  quotes: { kind: string; status: string; projectId: string; code: string }[];
  accountEntries: {
    type: string;
    date: string;
    amount: number | string;
    currency?: string;
  }[];
};

// Request-scoped only. Never send unfiltered rows to a client component.
export const adminSales = cache(async () => {
  try {
    const user = await getAdminUser();
    if (!user) return null;
    const state = await readSales(createSupabaseAdminClient(), user.id);
    const grant = user.app_metadata.sales_branches ?? (state.admin ? "*" : []);
    if (
      state.revision == null ||
      (grant !== "*" &&
        (!Array.isArray(grant) ||
          !grant.length ||
          !grant.every((b) => typeof b === "string" && b)))
    )
      return null;
    const data = visibleSales(state.data, grant) as unknown as Snapshot;
    const accepted = new Map<string, string>();
    const links = new Map(data.projects.map((p) => [p.id, p.sourceId]));
    for (const q of data.quotes) {
      const id = links.get(q.projectId);
      if (id && q.kind === "Quotation" && q.status === "Accepted")
        accepted.set(id, q.code);
    }
    return { data, accepted, full: grant === "*" };
  } catch (error) {
    unstable_rethrow(error);
    console.warn("Sales integration unavailable for this request");
    return null;
  }
});
