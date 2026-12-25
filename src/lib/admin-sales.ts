import "server-only";
import { unstable_rethrow } from "next/navigation";
import { cache } from "react";
import { getAdminUser } from "./admin-auth";
import { createSupabaseAdminClient } from "./supabase/admin";
import { readSales } from "./sales-migration.mjs";
import { visibleSales } from "./sales-data.mjs";

type Section = "access" | "counts" | "accepted" | "calendar" | "payments";
type Activity = { id: string; title: string; due: string; done: boolean };
type Payment = { type: string; date: string; amount: number };
type Summary = {
  full: boolean;
  accepted?: [string, string][];
  openCount?: number;
  acceptedCount?: number;
  followups?: Activity[];
  payments?: Payment[];
};

// Keep existing deployments usable while the new RPC rolls out.
const legacySummary = cache(
  async (actor: string, scope: string[] | null): Promise<Summary | null> => {
    const state = await readSales(createSupabaseAdminClient(), actor);
    const full = scope?.[0] === "*" || (!scope && state.admin);
    if (state.revision == null || (!scope && !full)) return null;
    const data = visibleSales(state.data, full ? "*" : scope) as unknown as {
      projects: { id: string; sourceId: string }[];
      quotes: {
        kind: string;
        status: string;
        code: string;
        projectId: string;
      }[];
      followups: Activity[];
      accountEntries: (Payment & { currency?: string })[];
    };
    const links = new Map(data.projects.map((p) => [p.id, p.sourceId]));
    const quotes = data.quotes.filter(
      (q) => q.kind === "Quotation" && q.status === "Accepted",
    );
    return {
      full,
      openCount: data.followups.filter((f) => !f.done).length,
      acceptedCount: quotes.length,
      accepted: quotes.flatMap((q) => {
        const id = links.get(q.projectId);
        return id ? [[id, q.code] as [string, string]] : [];
      }),
      followups: data.followups.map(({ id, title, due, done }) => ({
        id,
        title,
        due,
        done,
      })),
      payments: full
        ? data.accountEntries
            .filter(
              (e) =>
                (!e.currency || e.currency === "PHP") &&
                ["Customer receipt", "Supplier payment"].includes(e.type),
            )
            .map(({ type, date, amount }) => ({
              type,
              date,
              amount: Number(amount),
            }))
        : undefined,
    };
  },
);

// Request-local only. Branch grants always come from the verified session.
const scopeForRequest = cache(async () => {
  const user = await getAdminUser();
  if (!user) return null;
  const grant = user.app_metadata.sales_branches;
  if (
    grant != null &&
    grant !== "*" &&
    (!Array.isArray(grant) ||
      !grant.length ||
      !grant.every((b) => typeof b === "string" && b && b !== "*"))
  )
    return null;
  return {
    actor: user.id,
    scope: (grant === "*" ? ["*"] : (grant ?? null)) as string[] | null,
  };
});
export const adminSales = cache(
  async (section: Section = "access"): Promise<Summary | null> => {
    try {
      const auth = await scopeForRequest();
      if (!auth) return null;
      const { data, error } = await createSupabaseAdminClient().rpc(
        "admin_sales_summary",
        { ...auth, section },
      );
      if (error?.code === "PGRST202")
        return await legacySummary(auth.actor, auth.scope);
      if (error) throw error;
      return data;
    } catch (error) {
      unstable_rethrow(error);
      console.warn("Sales summary unavailable", section);
      return null;
    }
  },
);
