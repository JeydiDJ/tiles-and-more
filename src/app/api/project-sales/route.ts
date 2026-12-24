import { readSales, initializeSales } from "@/lib/sales-migration.mjs";
import { requireAdminApiUser } from "@/lib/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { applyChanges, changesSince } from "@/lib/sales-changes.mjs";
import { visibleSales, mergeSales } from "@/lib/sales-data.mjs";
import {
  getCrmContacts,
  getCrmAccounts,
  getCrmOpportunities,
} from "@/services/crm.service";
import { getSupabaseProducts } from "@/services/product.service";
import { getAccountingPeriods } from "@/services/accounting.service";
import { getAccountingPeriodTotals } from "@/lib/accounting";

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function sources(full: boolean) {
  const unavailable: string[] = [];
  const optional = async <T>(name: string, query: Promise<T[]>) =>
    query.catch(() => {
      unavailable.push(name);
      return [];
    });
  const [products, accounts, contacts, projects, periods] = await Promise.all([
    optional("Catalog", getSupabaseProducts()),
    full ? optional("Accounts", getCrmAccounts()) : [],
    full ? optional("Contacts", getCrmContacts()) : [],
    full ? optional("Projects", getCrmOpportunities()) : [],
    full ? optional("Accounting", getAccountingPeriods()) : [],
  ]);
  const companies = new Map(accounts.map((a) => [a.id, a]));
  return {
    unavailable,
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      brand: p.brandName,
      code: p.productCode,
      spec: [p.material, p.finish].filter(Boolean).join(" / "),
      category: p.category,
    })),
    contacts: contacts.map((c) => ({
      id: c.id,
      name: c.fullName,
      company: companies.get(c.accountId)?.name,
      position: c.jobTitle,
      email: c.primaryEmail || c.email,
      phone: c.primaryPhone || c.phone,
      address: companies.get(c.accountId)?.address,
    })),
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      client: p.accountName,
      location: p.location,
      value: p.estimatedValue,
      stage: p.stage,
      contact: p.primaryContactId,
      notes: p.notes,
    })),
    periods: periods.map((p) => ({
      label: p.label,
      start: p.periodStart,
      end: p.periodEnd,
      ...getAccountingPeriodTotals(p),
    })),
  };
}

async function workspace(request: Request) {
  const { error, user } = await requireAdminApiUser();
  if (error) return error;
  try {
    const db = createSupabaseAdminClient();
    const actor = user.id;
    let current = await readSales(db, actor);
    if (
      current.revision === null &&
      request.method === "GET" &&
      (user.app_metadata.sales_branches ?? "*") === "*"
    ) {
      current = await initializeSales(db, actor);
    }
    if (current?.revision == null)
      return reply(
        {
          error:
            "The original sales administrator must initialize this workspace.",
        },
        403,
      );
    const grants =
      user.app_metadata.sales_branches ?? (current.admin ? "*" : []);
    if (
      grants !== "*" &&
      (!Array.isArray(grants) ||
        !grants.length ||
        !grants.every((x) => typeof x === "string" && x))
    )
      return reply({ error: "Sales access required." }, 403);
    const data = visibleSales(current.data, grants);
    if (request.method === "GET") {
      const response = {
        data,
        revision: current.revision,
        restricted: grants !== "*",
        sources: await sources(grants === "*"),
      };
      // Stream large responses through the hosting layer without a fixed response body length.
      const stream = new Blob([JSON.stringify(response)], {
        type: "application/json",
      }).stream();
      return new Response(stream, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
        },
      });
    }
    if (
      !request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return reply({ error: "Invalid request" }, 403);
    const conflict = () =>
      reply({ error: "Reload to get newer changes." }, 409);
    let changes;
    try {
      let input = await request.json();
      if (input.revision !== current.revision) return conflict();
      if (input.token) {
        const { token, seq, chunk, finish } = input;
        if (
          typeof chunk !== "string" ||
          typeof finish !== "boolean" ||
          !Number.isSafeInteger(seq) ||
          seq < 0
        )
          return reply({ error: "Invalid part" }, 400);
        const { data: assembled, error: partError } = await db.rpc(
          "project_sales_part",
          { actor, token, seq, chunk, finish },
        );
        if (partError)
          return reply({ error: "Upload interrupted. Retry the import." }, 400);
        if (!finish) return reply({ received: seq });
        input = JSON.parse(assembled);
        if (input.revision !== current.revision) return conflict();
      }
      const proposed = applyChanges(data, input.changes);
      const verified = mergeSales(current.data, proposed, grants);
      // Recompute after scoping. A submitted deletion must never affect a hidden branch.
      changes = changesSince(current.data, verified);
    } catch (e) {
      return reply(
        { error: e instanceof Error ? e.message : "Invalid changes" },
        400,
      );
    }
    if (!Object.keys(changes).length)
      return reply({ revision: current.revision });
    const { data: revision, error: writeError } = await db.rpc(
      "project_sales_commit",
      { expected: current.revision, actor, changes },
    );
    if (writeError) {
      if (writeError.code === "23503")
        return reply(
          { error: "A linked record is missing or still in use." },
          422,
        );
      if (writeError.code === "23505")
        return reply({ error: "Duplicate reference in this branch." }, 422);
      return reply(
        { error: "Database rejected the changes. Nothing was saved." },
        422,
      );
    }
    return revision == null ? conflict() : reply({ revision });
  } catch {
    return reply(
      {
        error:
          "Cannot access sales tables. Check the project_sales migration and database connection.",
      },
      503,
    );
  }
}
export { workspace as GET, workspace as PUT };
