// Run with playwright-core and Chrome installed. All requests use local fixtures.
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";
import { mergeSales, emptySales } from "../src/lib/sales-data.mjs";
import { applyChanges } from "../src/lib/sales-changes.mjs";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const api = process.argv.includes("--postgres")
  ? await (await import("./sales-test-server.mjs")).startTestServer()
  : null;
const origin = "http://127.0.0.1:57843";
const url = api ? origin + "/studio-entry/sales" : "http://localhost/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const p = await browser.newPage();
const errors = [];
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.stack);
});
p.on("dialog", (d) => d.accept());
p.setDefaultTimeout(api ? 6500 : 2500);
const refresh = async () => {
  if (api) data = (await api.read()).data;
};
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
  "/config/sales-navigation.mjs": "src/config/sales-navigation.mjs",
  "/lib/sales-data.mjs": "src/lib/sales-data.mjs",
  "/lib/sales-changes.mjs": "src/lib/sales-changes.mjs",
  "/purify.js": "node_modules/dompurify/dist/purify.es.mjs",
  "/project-sales.css": "public/project-sales.css",
};
files["/lib/sales-math.mjs"] = "src/lib/sales-math.mjs";
await p.route("**/*", async (route) => {
  if (api)
    return new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort();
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
const menu = p.getByRole("navigation", { name: "Admin navigation" });
const names = {
  CRM: "Accounts",
  Contacts: "Project Contacts",
  Overview: "Sales overview",
  Reports: "Business Reports",
  Accounting: "Cash Flow",
  "Accounting report": "Sales ledger",
  "Purchase orders": "Supplier POs",
  Products: "Website products",
  "Product selections": "Sales products",
};
const link = (label) =>
  menu.getByRole("link", { name: names[label] || label, exact: true });
const section = async (s) => {
  if (!api || p.viewportSize().width < 1024)
    return loc("#section").selectOption({ value: s });
  await link(s).click();
  await link(s).and(p.locator("[aria-current=page]")).waitFor();
};
const save = async (a) => {
  await act(a);
  await loc("#modal").waitFor({ state: "hidden" });
  await refresh();
};
try {
  if (api) {
    const path = origin + "/api/project-sales";
    assert.equal((await p.request.get(path)).status(), 401);
    assert.equal((await p.request.get(origin + "/api/project-sales/opportunity-file?id=11111111-1111-4111-8111-111111111111")).status(), 401);
    assert.equal((await p.request.put(path, { data: {} })).status(), 401);
    await p.goto(origin + "/studio-entry/login");
    await loc("[name=email]").fill("demo@example.test");
    await loc("[name=password]").fill("local-fixture");
    await loc("button[type=submit]").click();
    await p.waitForURL(origin + "/studio-entry");
    const res = await p.request.get(path);
    assert.equal(res.status(), 200);
    const initial = await res.json();
    assert.deepEqual(initial.sources.unavailable, []);
    console.log(
      "Authenticated local Next.js session, sources:",
      Object.keys(initial.sources),
    );
    assert.equal(
      (
        await p.request.put(path, { data: { revision: 0, changes: {} } })
      ).status(),
      409,
    );
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      const missing = await p.request.get(path);
      assert.equal(missing.status(), 503);
      assert.match(
        (await missing.json()).error,
        /server database configuration/,
      );
    } finally {
      process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey;
    }
  }
  if (api) {
    const rail = p.locator("aside.admin-sidebar");
    for (const theme of ["light", "dark"]) {
      await p.evaluate(
        (t) => (document.documentElement.dataset.adminTheme = t),
        theme,
      );
      assert.equal(
        await rail.evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgb(38, 39, 43)",
      );
      const ratio = await link("Invoices").evaluate((el) => {
        const luminance = (color) =>
          color
            .match(/\d+/g)
            .slice(0, 3)
            .reduce((total, v, i) => {
              const x = Number(v) / 255;
              return (
                total +
                [0.2126, 0.7152, 0.0722][i] *
                  (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
              );
            }, 0);
        return (
          (luminance(getComputedStyle(el).color) + 0.05) /
          (luminance(getComputedStyle(el.closest("aside")).backgroundColor) +
            0.05)
        );
      });
      assert.ok(ratio >= 4.5, theme + " sidebar contrast");
    }
    await link("Invoices").click();
    await loc("#active-branch").waitFor();
    assert.equal(await loc("#section").inputValue(), "Invoices");
    assert.equal(new URL(p.url()).searchParams.get("view"), "invoices");
    await p.reload();
    await loc("#active-branch").waitFor();
    assert.equal(await loc("#section").inputValue(), "Invoices");
    const search = p.getByRole("searchbox", { name: "Search admin menu" });
    for (const [query, title] of [
      ["accounts", "Accounts"],
      ["crm", "Accounts"],
      ["project contacts", "Project Contacts"],
    ]) {
      await search.fill(query);
      assert.equal(
        await menu.getByRole("link", { name: title, exact: true }).count(),
        1,
      );
    }
    await search.fill("invent");
    assert.equal(await menu.getByRole("link").count(), 1);
    await link("Inventory").click();
    await p.goBack();
    await link("Invoices").and(p.locator("[aria-current=page]")).waitFor();
    assert.equal(await loc("#section").inputValue(), "Invoices");
  } else await p.goto(url);
  await loc("#active-branch").waitFor();
  const screens = await p
    .locator("#section option")
    .evaluateAll((options) => options.map((option) => option.value));
  assert.equal(screens.length, 23);
  if (api) {
    for (const screen of screens) {
      await link(screen).click();
      await link(screen).and(p.locator("[aria-current=page]")).waitFor();
      assert.equal(await loc("#section").inputValue(), screen);
    }
    assert.equal(await menu.getByRole("link").count(), 33);
    const destinations = await menu
      .getByRole("link")
      .evaluateAll((links) => links.map((a) => a.href));
    assert.equal(new Set(destinations).size, 33);
    console.log(
      "Verified 23 sales destinations, 33 unique URLs, search, reload and Back",
    );
  }
  for (const s of screens) {
    await section(s);
    await loc("h1").waitFor();
    assert.equal(await loc("#section").inputValue(), s);
  }
  console.log("Rendered", screens.length, "screens");
  await section("Branches");
  await act("erp-new-branch");
  await loc("#f-name").fill("Test showroom");
  await loc("#f-country").fill("Philippines");
  await save("erp-save");
  assert.equal(data.branches.length, 3);
  await loc("#active-branch").selectOption("ph");
  await section("Contacts");
  await act("new-contact");
  await loc("#f-name").fill("Test contact");
  await save("save-record");
  await section("Suppliers");
  await act("erp-new-supplier");
  await loc("#f-name").fill("Supplier A");
  await save("erp-save");
  await section("Projects");
  await loc("#active-branch").selectOption("ph");
  await act("new-project");
  await loc("#f-sourceId").selectOption("op1");
  await loc("#f-contactId").selectOption(data.contacts[0].id);
  await save("save-record");
  assert.equal(data.projects[0].name, "Test project");
  if (api) {
    await section("Quotations");
    await loc("#content").getByText("Opportunity PDFs").waitFor();
    await loc("#content").getByText("Existing quotation.pdf").waitFor();
    assert.equal(
      await loc("#content").getByRole("link", { name: "Open PDF" }).getAttribute("href"),
      "/api/project-sales/opportunity-file?id=11111111-1111-4111-8111-111111111111",
    );
    const fileResponse = await p.request.get(
      origin + "/api/project-sales/opportunity-file?id=11111111-1111-4111-8111-111111111111",
      { maxRedirects: 0 },
    );
    assert.equal(fileResponse.status(), 302);
    await loc("#content").getByRole("button", { name: "Create editable quote" }).click();
    assert.equal(await loc("#f-projectId").inputValue(), data.projects[0].id);
    await act("close-modal");
  }
  await section("Follow-ups");
  await act("new-followup");
  await loc("#f-title").fill("Call builder");
  await loc("#f-projectId").selectOption(data.projects[0].id);
  await save("save-record");
  await Promise.all([
    p.waitForResponse((r) => r.request().method() === "PUT"),
    act("complete"),
  ]);
  await refresh();
  assert.equal(data.followups[0].done, true);
  await section("Sales targets & KPIs");
  await act("erp-new-target");
  await loc("#f-name").fill("Showroom target");
  await loc("#f-target").fill("1200");
  await save("erp-save");
  assert.equal(data.salesTargets[0].target, 1200);
  await section("Product selections");
  await act("new-product");
  await loc("#f-sourceId").selectOption("sku");
  await loc("#f-supplierId").selectOption(data.suppliers[0].id);
  await loc("#f-cost").fill("50");
  await loc("#f-price").fill("120");
  await save("save-record");
  assert.equal(data.products[0].code, "T-1");
  await section("Estimates");
  await act("new-estimate");
  await loc("#f-projectId").selectOption(data.projects[0].id);
  await loc("#product-add").selectOption(data.products[0].id);
  await act("add-product-line");
  assert.equal(await loc("[data-key=price]").inputValue(), "120");
  await loc("[data-key=qty]").fill("2");
  await loc("[data-key=price]").fill("120");
  await save("save-quote");
  assert.equal(data.quotes[0].kind, "Estimate");
  await act("edit");
  await act("convert");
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
  await refresh();
  assert.equal(data.accountEntries[0].amount, 240);
  assert.ok(
    data.quotes.some(
      (q) => q.estimateId === data.quotes.find((e) => e.kind === "Estimate").id,
    ),
  );
  await act("delivery-from-invoice");
  await loc("#f-status").selectOption("Dispatched");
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
  await section("Accounting report");
  await act("new-account");
  await loc("#f-type").selectOption("Supplier bill");
  await loc("#f-reference").fill("BILL-TEST");
  await loc("#f-linked").selectOption("po:" + data.purchaseOrders[0].id);
  await act("account-use-doc");
  await save("save-account");
  assert.equal(data.accountEntries[0].amount, 100);
  await section("Receivables & payables");
  await act("account-settle");
  await loc("#f-reference").fill("PAY-TEST");
  await save("save-account");
  assert.equal(data.accountEntries[0].type, "Supplier payment");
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
  await act("erp-new-movement");
  await loc("#f-warehouseId").selectOption(data.warehouses[0].id);
  await loc("#f-productId").selectOption(data.products[0].id);
  await loc("#f-type").selectOption("Issue");
  await loc("#f-qty").fill("31");
  await act("erp-save");
  assert.match(await loc("#toast").innerText(), /negative/);
  await loc("#f-qty").fill("2");
  await save("erp-save");
  assert.equal(data.stockMoves[0].type, "Issue");
  await section("Delivery receipts");
  await act("issue-delivery");
  assert.equal(await loc("#f-productId").inputValue(), data.products[0].id);
  await loc("#f-warehouseId").selectOption(data.warehouses[0].id);
  await save("erp-save");
  assert.equal(data.stockMoves[0].deliveryId, data.deliveries[0].id);
  assert.equal(data.stockMoves[0].qty, 2);
  await section("Delivery receipts");
  assert.equal(await p.locator("[data-action=issue-delivery]").count(), 0);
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
  await refresh();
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
  await section("Follow-ups");
  await act("edit");
  await save("delete-record");
  assert.equal(data.followups.length, 0);
  await Promise.all([
    p.waitForResponse((r) => r.request().method() === "PUT"),
    loc("#import-file").setInputFiles(file),
  ]);
  await refresh();
  assert.deepEqual(data, original);
  await p.goto(url + "?opportunity=op1");
  await loc("#f-name").waitFor();
  assert.equal(await loc("#f-name").inputValue(), "Test project");
  await act("close-modal");
  await p.goto(url + "?view=accounting");
  await loc("h1").waitFor();
  assert.equal(await loc("#section").inputValue(), "Accounting report");
  console.log("Round-tripped the backup and checked both cross-module links");
  if (api)
    assert.match(await loc("#content").textContent(), /Integration period/);
  for (const [screen, pattern] of [
    ["Sales report", /240\.00/],
    ["Project profitability", /140\.00/],
    ["Executive dashboard", /240\.00/],
    ["Sales targets & KPIs", /20(?:\.0)?%/],
    ["Supply items", /Tile/],
    ["Receivables & payables", /0\.00/],
    ["Accounting report", /OR-1/],
    ["Inventory", /Main warehouse/],
    ["Import costing", /200\.00/],
  ]) {
    await section(screen);
    assert.match(await loc("#content").innerText(), pattern, screen);
  }
  for (const [screen, action] of [
    ["Sales report", "report-csv"],
    ["Inventory", "inventory-csv"],
    ["Accounting report", "report-csv"],
    ["Project profitability", "profit-csv"],
    ["Receivables & payables", "arap-csv"],
    ["3-year forecast", "report-csv"],
  ]) {
    await section(screen);
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      act(action),
    ]);
    assert.ok(fs.statSync(await download.path()).size > 40);
  }
  console.log("Verified report values after reload and six CSV downloads");
  if (api) {
    const path = origin + "/api/project-sales";
    const first = await (await p.request.get(path)).json();
    const headers = { "x-sales-snapshot": first.key };
    const repeated = await (await p.request.get(path, { headers })).json();
    assert.equal(repeated.reuse, true);
    assert.equal(repeated.data, undefined);
    api.user.app_metadata.sales_branches = ["uae"];
    const scoped = await (await p.request.get(path, { headers })).json();
    assert.notEqual(scoped.key, first.key);
    assert.ok(!scoped.reuse);
    assert.equal(scoped.data.projects.length, 0);
    assert.equal(scoped.sources.contacts.length, 0);
    assert.equal(scoped.data.branches.length, 1);
    const denied = await p.request.put(path, {
      data: {
        revision: scoped.revision,
        changes: { projects: { upsert: [data.projects[0]], remove: [] } },
      },
    });
    assert.equal(denied.status(), 400);
    api.user.app_metadata.sales_branches = [];
    assert.equal((await p.request.get(path)).status(), 403);
    delete api.user.app_metadata.sales_branches;
    for (const [name, heading] of Object.entries({
      Dashboard: "Operations Overview",
      CRM: "Accounts and Opportunities",
      Calendar: "Opportunity Activity Calendar",
      Accounting: "Accounting",
      Reports: "Business Reporting",
      Products: "Products",
      Categories: "Categories",
      Collections: "Collections",
      Gallery: "Gallery",
      Preferences: "Admin Workspace Theme",
    })) {
      await p.evaluate((target) => {
        document.addEventListener(
          "click",
          () => {
            const start = performance.now();
            const sample = () => {
              const ms = Math.round(performance.now() - start);
              const visible = (el) => el && el.getClientRects().length > 0;
              if (
                !window.feedback &&
                document.querySelector(".admin-link-pending")
              )
                window.feedback = ms;
              if (
                [...document.querySelectorAll("main h1,main h2")].some(
                  (el) => el.textContent.trim() === target && visible(el),
                )
              )
                window.ready = ms;
              else if (ms < 5000) requestAnimationFrame(sample);
            };
            window.feedback = window.ready = 0;
            requestAnimationFrame(sample);
          },
          { once: true, capture: true },
        );
      }, heading);
      const offset = api.requests.length;
      if (process.env.TEST_HOVER_MS) {
        await link(name).hover();
        await p.waitForTimeout(Number(process.env.TEST_HOVER_MS));
      }
      const warmed = api.requests.length - offset;
      await link(name).click();
      await link(name).and(p.locator("[aria-current=page]")).waitFor();
      await p
        .getByRole("heading", { name: heading, exact: true })
        .first()
        .waitFor();
      await p.waitForFunction(() => window.ready > 0);
      console.log(
        "Opened",
        name,
        await p.evaluate(() => [window.feedback, window.ready]),
        "prefetch requests",
        warmed,
      );
      assert.ok(
        !api.requests.slice(offset).includes("project_sales_read"),
        name + " loaded the entire sales workspace",
      );
      if (name === "CRM") {
        await p.goto(origin + "/studio-entry/crm/opportunities/op1");
        await p
          .getByText(/Accepted · QT-/)
          .first()
          .waitFor();
      }
      if (name === "Reports")
        await p.getByText("1 accepted quotations").waitFor();
      if (name === "Products") {
        await p
          .getByRole("link", { name: "Sales product", exact: true })
          .first()
          .click();
        assert.equal(await loc("#f-price").inputValue(), "120");
        await act("refresh-source");
        await p.getByText(/Details refreshed/).waitFor();
        assert.equal(await loc("#f-price").inputValue(), "120");
        await act("close-modal");
      }
      if (name === "Calendar") {
        await p.getByLabel("Calendar source").selectOption("sales");
        await p.getByRole("link", { name: /Call builder/ }).click();
        assert.equal(await loc("#f-title").inputValue(), "Call builder");
        await act("close-modal");
      }
      if (name === "Accounting") {
        const date = data.accountEntries[0].date;
        await loc("input[type=date][name=periodStart]").fill(date);
        await loc("input[type=date][name=periodEnd]").fill(date);
        await p
          .getByRole("button", { name: "Compare sales payments" })
          .first()
          .click();
        assert.equal(
          await loc("input[name=receivablesCollected]").inputValue(),
          "240.00",
        );
        assert.equal(
          await loc("input[name=inventoryPurchases]").inputValue(),
          "100.00",
        );
      }
      if (["Categories", "Collections", "Gallery"].includes(name)) {
        if (name === "Gallery")
          await p.getByRole("button", { name: "Add image" }).click();
        else
          await p
            .getByRole("button", { name: "Edit", exact: true })
            .first()
            .click();
        await p.getByLabel("Title", { exact: true }).fill("Published " + name);
        if (name === "Gallery")
          await loc("input[type=file]").setInputFiles({
            name: "example.png",
            mimeType: "image/png",
            buffer: Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a47sAAAAASUVORK5CYII=",
              "base64",
            ),
          });
        await p.getByRole("button", { name: "Publish", exact: true }).click();
        await p.getByText("Published", { exact: true }).first().waitFor();
        for (const path of name === "Gallery"
          ? ["/gallery", "/projects", "/"]
          : ["/catalog"]) {
          const response = await p.request.get(origin + path);
          assert.equal(response.status(), 200);
          assert.ok(
            (await response.text()).includes("Published " + name),
            path,
          );
        }
      }
    }
    const returning = p.waitForResponse(
      (r) =>
        r.url() === origin + "/api/project-sales" &&
        r.request().method() === "GET",
    );
    await link("Projects").click();
    const reply = await returning;
    if (reply.request().headers()["x-sales-snapshot"])
      assert.equal((await reply.json()).reuse, true);
    await loc("#active-branch").waitFor();
    assert.equal(await loc("#section").inputValue(), "Projects");
    console.log(
      "Verified scoped access, cross-branch write rejection and revoked access",
    );
  }
  await section("Follow-ups");
  await loc("#active-branch").selectOption("all");
  await act("new-followup");
  await loc("#f-title").fill("Branch test");
  await loc("#f-branchId").selectOption("uae");
  await loc("#f-projectId").selectOption(data.projects[0].id);
  const [invalid] = await Promise.all([
    p.waitForResponse((r) => r.request().method() === "PUT"),
    act("save-record"),
  ]);
  assert.equal(invalid.status(), 400);
  await act("close-modal");
  await refresh();
  assert.equal(data.followups.length, 1);
  console.log(
    "Verified branch rejection, linked dispatch and estimate provenance",
  );
  if (api) {
    const path = origin + "/api/project-sales";
    const { key } = await (await p.request.get(path)).json();
    await api.seedLegacy();
    const fresh = await (
      await p.request.get(path, { headers: { "x-sales-snapshot": key } })
    ).json();
    assert.ok(
      !fresh.reuse && fresh.data.followups.some((f) => f.id === "old-link"),
    );
    console.log(
      "Verified snapshot reuse, changed permissions and stale revision rejection",
    );
    api.user.app_metadata.sales_branches = ["uae"];
    await p.goto(url + "?view=follow-ups&record=old-link");
    await loc("#f-title").fill("Legacy edit");
    assert.equal(await loc("#f-projectId").inputValue(), data.projects[0].id);
    assert.ok(!(await loc("#modal").innerText()).includes("Test project"));
    await save("save-record");
    assert.equal(
      data.followups.find((f) => f.id === "old-link").projectId,
      data.projects[0].id,
    );
    assert.equal(await menu.getByRole("link").count(), 32);
    api.user.app_metadata.sales_branches = [];
    await p.goto(origin + "/studio-entry/calendar");
    assert.equal(await menu.getByRole("link").count(), 10);
    assert.equal(
      (
        await p.request.post(origin + "/api/website", {
          form: { kind: "gallery", title: "Denied" },
        })
      ).status(),
      403,
    );
    delete api.user.app_metadata.sales_branches;
    await p.goto(url);
    await loc("#active-branch").waitFor();
    console.log("Verified legacy edit and scoped menu permissions");
  }
  await section("Overview");
  if (process.env.SALES_PREVIEW)
    await p.screenshot({ path: process.env.SALES_PREVIEW });
  await p.setViewportSize({ width: 375, height: 810 });
  if (api) {
    await p.getByRole("button", { name: "Open menu" }).click();
    assert.equal(await menu.getByRole("link").count(), 33);
    await link("Quotations").click();
    assert.equal(await loc("#section").inputValue(), "Quotations");
    await p.waitForFunction(
      () => document.querySelector("aside").getBoundingClientRect().right < 1,
    );
  }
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
  await api?.close();
}
