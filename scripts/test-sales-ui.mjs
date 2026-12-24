// Run with playwright-core and Chrome installed. All requests use local fixtures.
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";
import { mergeSales, emptySales } from "../src/lib/sales-data.mjs";
import { applyChanges } from "../src/lib/sales-changes.mjs";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const api=process.argv.includes('--postgres')?await (await import('./sales-test-server.mjs')).startTestServer():null
const origin='http://127.0.0.1:57843'
const url=api?origin+'/studio-entry/sales':'http://localhost/'
const browser = await chromium.launch({ channel: "chrome", headless: true });
const p = await browser.newPage();
const errors = [];
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.stack);
});
p.on("dialog", (d) => d.accept());
p.setDefaultTimeout(api?6500:2500);
const refresh=async()=>{if(api)data=(await api.read()).data}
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
  if(api)return new URL(route.request().url()).origin===origin?route.continue():route.abort()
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
  await refresh()
};
try {
  if(api){
   const path=origin+'/api/project-sales'
   assert.equal((await p.request.get(path)).status(),401)
   assert.equal((await p.request.put(path,{data:{}})).status(),401)
   await p.goto(origin+'/studio-entry/login')
   await loc('[name=email]').fill('demo@example.test')
   await loc('[name=password]').fill('local-fixture')
   await loc('button[type=submit]').click()
   await p.waitForURL(origin+'/studio-entry')
   const res=await p.request.get(path)
   assert.equal(res.status(),200)
   const initial=await res.json()
   assert.deepEqual(initial.sources.unavailable,[])
   console.log('Authenticated local Next.js session, sources:',Object.keys(initial.sources))
   assert.equal((await p.request.put(path,{data:{revision:0,changes:{}}})).status(),409)
   const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY
   try{
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    const missing=await p.request.get(path)
    assert.equal(missing.status(),503)
    assert.match((await missing.json()).error,/server database configuration/)
   }finally{process.env.SUPABASE_SERVICE_ROLE_KEY=serviceKey}
  }
  await p.goto(url);
  await loc("#section").waitFor();
  const screens = await p.locator("#section option").allTextContents();
  assert.equal(screens.length, 23);
  for (const s of screens) {
    await section(s);
    await loc("h1").waitFor();
    assert.equal(await loc("#section").inputValue(), s);
  }
  console.log("Rendered", screens.length, "screens");
  await section("Branches")
  await act("erp-new-branch")
  await loc("#f-name").fill("Test showroom")
  await loc("#f-country").fill("Philippines")
  await save("erp-save")
  assert.equal(data.branches.length,3)
  await loc("#active-branch").selectOption("ph");
  await section("Contacts")
  await act('new-contact')
  await loc('#f-name').fill('Test contact')
  await save('save-record')
  await section('Suppliers')
  await act('erp-new-supplier')
  await loc('#f-name').fill('Supplier A')
  await save('erp-save')
  await section("Projects");
  await loc("#active-branch").selectOption("ph");
  await act("new-project");
  await loc("#f-sourceId").selectOption("op1");
  await loc('#f-contactId').selectOption(data.contacts[0].id)
  await save("save-record");
  assert.equal(data.projects[0].name, "Test project");
  await section('Follow-ups')
  await act('new-followup')
  await loc('#f-title').fill('Call builder')
  await loc('#f-projectId').selectOption(data.projects[0].id)
  await save('save-record')
  await Promise.all([p.waitForResponse(r=>r.request().method()==='PUT'),act('complete')])
  await refresh()
  assert.equal(data.followups[0].done,true)
  await section("Sales targets & KPIs")
  await act("erp-new-target")
  await loc('#f-name').fill('Showroom target')
  await loc('#f-target').fill('1200')
  await save('erp-save')
  assert.equal(data.salesTargets[0].target,1200)
  await section("Product selections");
  await act("new-product");
  await loc("#f-sourceId").selectOption("sku");
  await loc('#f-supplierId').selectOption(data.suppliers[0].id)
  await loc("#f-cost").fill("50");
  await loc("#f-price").fill("120");
  await save("save-record");
  assert.equal(data.products[0].code, "T-1");
  await section('Estimates')
  await act('new-estimate')
  await loc("#f-projectId").selectOption(data.projects[0].id);
  await loc("#product-add").selectOption(data.products[0].id);
  await act("add-product-line");
  assert.equal(await loc("[data-key=price]").inputValue(), "120");
  await loc("[data-key=qty]").fill("2");
  await loc("[data-key=price]").fill("120");
  await save("save-quote")
  assert.equal(data.quotes[0].kind,'Estimate')
  await act('edit')
  await act('convert')
  await loc("#f-status").selectOption("Accepted");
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
  await refresh()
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
  await section("Accounting report")
  await act('new-account')
  await loc('#f-type').selectOption('Supplier bill')
  await loc('#f-reference').fill('BILL-TEST')
  await loc('#f-linked').selectOption('po:'+data.purchaseOrders[0].id)
  await act('account-use-doc')
  await save('save-account')
  assert.equal(data.accountEntries[0].amount,100)
  await section("Receivables & payables")
  await act('account-settle')
  await loc('#f-reference').fill('PAY-TEST')
  await save('save-account')
  assert.equal(data.accountEntries[0].type,'Supplier payment')
  assert.equal(data.accountEntries[0].settles,data.accountEntries[1].id)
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
  await act("erp-new-movement")
  await loc("#f-warehouseId").selectOption(data.warehouses[0].id)
  await loc("#f-productId").selectOption(data.products[0].id)
  await loc("#f-type").selectOption('Issue')
  await loc("#f-qty").fill("31")
  await act('erp-save')
  assert.match(await loc('#toast').innerText(),/negative/)
  await loc("#f-qty").fill("2")
  await save("erp-save")
  assert.equal(data.stockMoves[0].type,'Issue')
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
  await refresh()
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
  await section("Follow-ups")
  await act("edit")
  await save("delete-record")
  assert.equal(data.followups.length,0)
  await Promise.all([
    p.waitForResponse((r) => r.request().method() === "PUT"),
    loc("#import-file").setInputFiles(file),
  ]);
  await refresh()
  assert.deepEqual(data, original);
  await p.goto(url+"?opportunity=op1");
  await loc("#f-name").waitFor();
  assert.equal(await loc("#f-name").inputValue(), "Test project");
  await act("close-modal");
  await p.goto(url+"?view=accounting");
  await loc("h1").waitFor();
  assert.equal(await loc("#section").inputValue(), "Accounting report");
  console.log("Round-tripped the backup and checked both cross-module links");
  if(api) assert.match(await loc('#content').textContent(),/Integration period/)
  for(const [screen,pattern] of [
   ['Sales report',/240\.00/],
   ['Project profitability',/140\.00/],
   ['Executive dashboard',/240\.00/],
   ['Sales targets & KPIs',/20(?:\.0)?%/],
   ['Supply items',/Tile/],
   ['Receivables & payables',/0\.00/],
   ['Accounting report',/OR-1/],
   ['Inventory',/Main warehouse/],
   ['Import costing',/200\.00/],
  ]){
    await section(screen)
    assert.match(await loc('#content').innerText(),pattern,screen)
  }
  for(const [screen,action] of [['Sales report','report-csv'],['Inventory','inventory-csv'],['Accounting report','report-csv'],['Project profitability','profit-csv'],['Receivables & payables','arap-csv'],['3-year forecast','report-csv']]){
    await section(screen)
    const [download]=await Promise.all([p.waitForEvent('download'),act(action)])
    assert.ok(fs.statSync(await download.path()).size>40)
  }
  console.log("Verified report values after reload and six CSV downloads")
  if(api){
    const path=origin+'/api/project-sales'
    api.user.app_metadata.sales_branches=['uae']
    const scoped=await (await p.request.get(path)).json()
    assert.equal(scoped.data.projects.length,0)
    assert.equal(scoped.sources.contacts.length,0)
    assert.equal(scoped.data.branches.length,1)
    const denied=await p.request.put(path,{data:{revision:scoped.revision,changes:{projects:{upsert:[data.projects[0]],remove:[]}}}})
    assert.equal(denied.status(),400)
    api.user.app_metadata.sales_branches=[]
    assert.equal((await p.request.get(path)).status(),403)
    delete api.user.app_metadata.sales_branches
    console.log('Verified scoped access, cross-branch write rejection and revoked access')
  }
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
  await api?.close()
}
