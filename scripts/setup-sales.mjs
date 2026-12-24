import { createClient } from "@supabase/supabase-js";
import { readSales, initializeSales } from "../src/lib/sales-migration.mjs";
import { collections } from "../src/lib/sales-data.mjs";
const client = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);
async function main() {
  let result = await readSales(client);
  if (result.revision === null && process.argv.includes("--initialize"))
    result = await initializeSales(client);
  console.log({
    revision: result.revision,
    rows: Object.fromEntries(
      collections.map((k) => [k, result.data[k].length]),
    ),
  });
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
