import { createHash } from "node:crypto";
import { readSales, initializeSales } from "@/lib/sales-migration.mjs";
import { requireAdminApiUser } from "@/lib/admin-auth";
import {
  createSupabaseAdminClient,
  hasSupabaseServiceRoleEnv,
} from "@/lib/supabase/admin";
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
  const optional = async <T>(name: string, query: PromiseLike<T[]>) =>
    Promise.resolve(query).catch(() => {
      unavailable.push(name);
      return [];
    });
  const [products, accounts, contacts, projects, periods, opportunityFiles] = await Promise.all([
    optional("Catalog", getSupabaseProducts()),
    full ? optional("Accounts", getCrmAccounts()) : [],
    full ? optional("Contacts", getCrmContacts()) : [],
    full ? optional("Projects", getCrmOpportunities(undefined, false)) : [],
    full ? optional("Accounting", getAccountingPeriods()) : [],
    full
      ? optional(
          "Opportunity PDFs",
          createSupabaseAdminClient()
            .from("crm_opportunity_attachments")
            .select("id,opportunity_id,file_name,file_type,created_at")
            .order("created_at", { ascending: false })
            .then(({ data, error }) => {
              if (error) throw error;
              return (data ?? []).filter(
                (file) =>
                  file.file_type === "application/pdf" ||
                  file.file_name?.toLowerCase().endsWith(".pdf"),
              );
            }),
        )
      : [],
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
      accountId: c.accountId,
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
    opportunityFiles: opportunityFiles
      .filter((file) => projects.some((project) => project.id === file.opportunity_id))
      .map((file) => ({
        id: file.id,
        opportunityId: file.opportunity_id,
        name: file.file_name,
        createdAt: file.created_at,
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
  if (!hasSupabaseServiceRoleEnv()) {
    console.error(
      "[project-sales] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY",
    );
    return reply(
      {
        error:
          "Project Sales is missing its server database configuration. Check the Supabase URL and service role key for this deployment.",
      },
      503,
    );
  }
  let stage = "read";
  try {
    const db = createSupabaseAdminClient();
    const actor = user.id;
    const grant = user.app_metadata.sales_branches;
    const reading = request.method === "GET";
    if (
      grant != null &&
      grant !== "*" &&
      (!Array.isArray(grant) ||
        !grant.length ||
        !grant.every((x) => typeof x === "string" && x && x !== "*"))
    )
      return reply({ error: "Sales access required." }, 403);
    const keyFor = (revision: number, full: boolean) =>
      createHash("sha256")
        .update(JSON.stringify([actor, grant, full, revision]))
        .digest("hex");
    // Validate the session and current revision before reusing an editor snapshot.
    // CRM, catalog and period sources change independently and are always refreshed.
    const known = reading && request.headers.get("x-sales-snapshot");
    const linked = reading && grant != null ? sources(grant === "*") : null;
    if (known) {
      const { data: meta, error: metaError } = await db.rpc(
        "admin_sales_summary",
        {
          actor,
          scope: grant === "*" ? ["*"] : (grant ?? null),
          section: "access",
        },
      );
      if (!metaError && meta && known === keyFor(meta.revision, meta.full)) {
        return reply({
          reuse: true,
          key: known,
          revision: meta.revision,
          restricted: !meta.full,
          sources: await (linked ?? sources(meta.full)),
        });
      }
    }
    let current = await readSales(db, actor);
    if (
      current.revision === null &&
      request.method === "GET" &&
      (user.app_metadata.sales_branches ?? "*") === "*"
    ) {
      stage = "initialize";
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
      stage = "sources";
      const response = {
        data,
        revision: current.revision,
        restricted: grants !== "*",
        key: keyFor(current.revision, grants === "*"),
        sources: await (linked ?? sources(grants === "*")),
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
    stage = "commit";
    const { data: revision, error: writeError } = await db.rpc(
      "project_sales_commit",
      { expected: current.revision, actor, changes },
    );
    if (writeError) {
      console.error("[project-sales] Commit failed", writeError.code);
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
  } catch (err) {
    const code =
      err instanceof Error && "code" in err ? String(err.code) : "UNKNOWN";
    const status =
      err instanceof Error && "status" in err ? Number(err.status) : undefined;
    console.error("[project-sales] Request failed", { stage, code, status });
    const message =
      code === "PGRST202"
        ? "Sales functions are missing. Check the deployment’s Supabase project and migration."
        : status === 401 || status === 403 || code === "42501"
          ? "Supabase rejected the server credentials or sales permissions. Check the deployment’s service role key."
          : stage === "sources"
            ? "Sales records loaded, but the linked CRM, catalog or accounting data could not be prepared."
            : stage === "initialize"
              ? "The initial import failed. Check the original workspace and admin list."
              : "The sales database request failed. Check the server logs and retry.";
    return reply({ error: message }, 503);
  }
}
export { workspace as GET, workspace as PUT };
