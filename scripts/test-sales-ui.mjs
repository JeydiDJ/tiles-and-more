// Run with playwright-core and Chrome installed. All requests use local fixtures.
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";
import { mergeSales, emptySales } from "../src/lib/sales-data.mjs";
import { applyChanges } from "../src/lib/sales-changes.mjs";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const p = await browser.newPage();
const errors = [];
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.stack);
});
p.on("dialog", (d) => d.accept());
p.setDefaultTimeout(2500);
let data = emptySales(),
  revision = 0;
const sources = {
  unavailable: [],
  projects: [
    { id: "op1", name: "Test project", client: "Builder", stage: "bidding" },
  ],
  contacts: [],
  products: [{ id: "sku", name: "Tile", code: "T-1" }],
  periods: [],
};
const files = {
  "/sales.js": "src/components/admin/sales/sales.js",
  "/lib/sales-data.mjs": "src/lib/sales-data.mjs",
  "/lib/sales-changes.mjs": "src/lib/sales-changes.mjs",
  "/purify.js": "node_modules/dompurify/dist/purify.es.mjs",
  "/project-sales.css": "public/project-sales.css",
};
files["/lib/sales-math.mjs"] = "src/lib/sales-math.mjs";
await p.route("**/*", async (route) => {
  const req = route.request(),
    path = new URL(req.url()).pathname;
  if (path === "/api/project-sales") {
    if (req.method() === "PUT") {
      const body = req.postDataJSON();
      assert.equal(body.revision, revision);
      try {
        data = mergeSales(data, applyChanges(data, body.changes), "*");
        revision++;
      } catch (e) {
        console.error(e);
        return route.fulfill({ status: 400, json: { error: e.message } });
      }
    }
    return route.fulfill({ json: { data, revision, sources } });
  }
  if (files[path])
    return route.fulfill({
      contentType: path.endsWith("css") ? "text/css" : "text/javascript",
      body: fs
        .readFileSync(files[path], "utf8")
        .replace('"dompurify"', '"/purify.js"'),
    });
  return route.fulfill({
    contentType: "text/html",
    body: '<main><div id="host"></div></main><script type="module">import {mountSales} from "/sales.js";mountSales(document.querySelector("#host").attachShadow({mode:"open"}),"/accounting")</script>',
  });
});
const loc = (s) => p.locator(s).first();
const act = (a) => loc('[data-action="' + a + '"]').click();
const section = (s) => loc("#section").selectOption({ label: s });
const save = async (a) => {
  await act(a);
  await loc("#modal").waitFor({ state: "hidden" });
};
try {
  await p.goto("http://localhost/");
  await loc("#section").waitFor();
  const screens = await p.locator("#section option").allTextContents();
  assert.equal(screens.length, 23);
  for (const s of screens) {
    await section(s);
    await loc("h1").waitFor();
    assert.equal(await loc("#section").inputValue(), s);
  }
  console.log("Rendered", screens.length, "screens");
  await section("Projects");
  await loc("#active-branch").selectOption("ph");
  await act("new-project");
  await loc("#f-sourceId").selectOption("op1");
  await save("save-record");
  assert.equal(data.projects[0].name, "Test project");
  await section("Product selections");
  await act("new-product");
  await loc("#f-sourceId").selectOption("sku");
  await loc("#f-cost").fill("50");
  await loc("#f-price").fill("120");
  await save("save-record");
  assert.equal(data.products[0].code, "T-1");
  await act("new-quote");
  await loc("#f-projectId").selectOption(data.projects[0].id);
  await loc("#f-status").selectOption("Accepted");
  await loc("#product-add").selectOption(data.products[0].id);
  await act("add-product-line");
  assert.equal(await loc("[data-key=price]").inputValue(), "120");
  await loc("[data-key=qty]").fill("2");
  await loc("[data-key=price]").fill("120");
  await save("save-quote");
  await act("summary");
  assert.ok(!(await loc("#modal").innerText()).includes("Unit cost"));
  await act("close-modal");
  await act("erp-customer-from-quote");
  await loc("#f-reference").fill("CUSTOMER-01");
  await save("erp-save");
  assert.equal(data.customerOrders[0].quoteId, data.quotes[0].id);
  await section("Quotations");
  await act("po-from-quote");
  await loc("#f-supplier").fill("Supplier A");
  await save("save-po");
  assert.equal(data.purchaseOrders[0].quoteId, data.quotes[0].id);
  await section("Quotations");
  await act("invoice-from-quote");
  await loc("#f-status").selectOption("Issued");
  await save("doc-save");
  await section("Invoices");
  await act("invoice-post");
  await loc("[data-action=invoice-unpost]").waitFor();
  assert.equal(data.accountEntries[0].amount, 240);
  await act("delivery-from-invoice");
  await save("doc-save");
  assert.equal(data.deliveries[0].invoiceId, data.invoices[0].id);
  console.log(
    "Saved CRM project, catalog item, accepted quotation, invoice, posting, delivery",
  );
  await section("Receivables & payables");
  await act("account-settle");
  await loc("#f-reference").fill("OR-1");
  await save("save-account");
  assert.equal(data.accountEntries[0].amount, 240);
  assert.equal(data.accountEntries[0].settles, data.accountEntries[1].id);
  await section("Inventory");
  await act("erp-new-warehouse");
  await loc("#f-name").fill("Main warehouse");
  await save("erp-save");
  await act("erp-new-movement");
  await loc("#f-warehouseId").selectOption(data.warehouses[0].id);
  await loc("#f-productId").selectOption(data.products[0].id);
  await loc("#f-qty").fill("30");
  await save("erp-save");
  assert.equal(data.stockMoves[0].qty, 30);
  await section("Import costing");
  await act("costing-new");
  await loc("#f-name").fill("Tile shipment");
  await loc("#f-foreignUnit").fill("4");
  await loc("#f-fx").fill("50");
  await save("costing-save");
  assert.equal(data.importCostings[0].fx, 50);
  await section("3-year forecast");
  await loc("#f-revenue").fill("25000");
  await Promise.all([
    p.waitForResponse((r) => r.request().method() === "PUT"),
    act("forecast-save"),
  ]);
  assert.equal(data.forecasts[0].revenue, 25000);
  console.log(
    "Verified purchase orders, payment, inventory, costing and forecast",
  );
  const [backup] = await Promise.all([
    p.waitForEvent("download"),
    loc("#export-data").click(),
  ]);
  const file = await backup.path();
  const original = structuredClone(data);
  if (process.env.SALES_SQL_FIXTURE)
    fs.writeFileSync(process.env.SALES_SQL_FIXTURE, JSON.stringify(original));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).data, original);
  await Promise.all([
    p.waitForResponse((r) => r.request().method() === "PUT"),
    loc("#import-file").setInputFiles(file),
  ]);
  assert.deepEqual(data, original);
  await p.goto("http://localhost/?opportunity=op1");
  await loc("#f-name").waitFor();
  assert.equal(await loc("#f-name").inputValue(), "Test project");
  await act("close-modal");
  await p.goto("http://localhost/?view=accounting");
  await loc("h1").waitFor();
  assert.equal(await loc("#section").inputValue(), "Accounting report");
  console.log("Round-tripped the backup and checked both cross-module links");
  await section("Overview");
  if (process.env.SALES_PREVIEW)
    await p.screenshot({ path: process.env.SALES_PREVIEW });
  await p.setViewportSize({ width: 375, height: 810 });
  for (const s of screens) {
    await section(s);
    const width = await p.evaluate(() => document.body.scrollWidth);
    assert.ok(width <= 375, s + " overflowed at mobile width");
  }
  assert.deepEqual(errors, []);
} catch (e) {
  console.log(
    await loc("#content")
      .innerText()
      .catch(() => ""),
    await loc("#toast")
      .textContent()
      .catch(() => ""),
    await p
      .locator(":invalid")
      .evaluateAll((nodes) => nodes.map((n) => n.name || n.id)),
  );
  throw e;
} finally {
  await browser.close();
}
