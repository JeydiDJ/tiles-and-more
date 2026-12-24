import { legacySalesStore } from "./sales-store.mjs";
import { emptySales, mergeSales, collections } from "./sales-data.mjs";
import { changesSince } from "./sales-changes.mjs";

/** @param {string|null} [actor] */
export async function readSales(client, actor = null) {
  const { data, error } = await client.rpc("project_sales_read", { actor });
  if (error)
    throw Error(
      error.code === "PGRST202"
        ? "Apply the project_sales SQL migration first."
        : error.message,
    );
  return data;
}

// Only called for a newly created schema. The database serializes competing first visits.
/** @param {string|null} [actor] */
export async function initializeSales(client, actor = null) {
  const legacy = legacySalesStore(client);
  const admins = await legacy.read("initial-admins.bin");
  if (actor !== null && !admins.includes(actor)) return null;
  const original = await legacy.latest();
  if (!original.data) throw Error("Original sales revision missing");
  const data = mergeSales(emptySales(), original.data, "*");
  const { data: revision, error } = await client.rpc("project_sales_commit", {
    expected: original.revision,
    actor,
    bootstrap: admins,
    changes: changesSince(null, data),
  });
  if (error) throw Error(error.message);
  const result = await readSales(client, actor ?? admins[0]);
  if (!result.admin || result.revision == null)
    throw Error("Access or revision verification failed");
  if (revision === result.revision) {
    for (const k of collections) {
      const ids = new Set(result.data[k].map((row) => row.id));
      if (
        data[k].length !== ids.size ||
        data[k].some((row) => !ids.has(row.id))
      )
        throw Error("Verify imported " + k);
    }
    mergeSales(emptySales(), result.data, "*");
  }
  return result;
}
