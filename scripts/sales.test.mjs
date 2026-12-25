import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptySales,
  mergeSales,
  visibleSales,
} from "../src/lib/sales-data.mjs";
import { totals } from "../src/lib/sales-math.mjs";
import {
  changesSince,
  applyChanges,
  submitChanges,
} from "../src/lib/sales-changes.mjs";

test("saves only changed records in a workspace larger than four MB", () => {
  const before = emptySales();
  before.contacts = Array.from({ length: 1100 }, (_, i) => ({
    id: String(i),
    notes: "x".repeat(4000),
  }));
  const next = { ...before, projects: [{ id: "a", name: "New project" }] };
  const changes = changesSince(before, next);
  assert.deepEqual(Object.keys(changes), ["projects"]);
  assert.ok(JSON.stringify(changes).length < 150);
  assert.deepEqual(applyChanges(before, changes), next);
});
test("large restores round-trip through ordered bounded requests", async (t) => {
  const changes = {
    contacts: {
      upsert: [{ id: "a", notes: "Tile 🧱".repeat(600000) }],
      remove: [],
    },
  };
  let body = "",
    seq = 0,
    finished = false;
  t.mock.method(globalThis, "fetch", async (_, req) => {
    assert.ok(Buffer.byteLength(req.body) < 4000000);
    const part = JSON.parse(req.body);
    assert.equal(part.seq, seq++);
    assert.equal(finished, false);
    finished = part.finish;
    body += part.chunk;
    return Response.json({});
  });
  await submitChanges(12, changes);
  assert.ok(finished && seq > 1);
  assert.deepEqual(JSON.parse(body), { revision: 12, changes });
});
const sale = {
  id: "sale",
  date: "2026-12-24",
  branchId: "ph",
  currency: "PHP",
  code: "INV-1",
  status: "Issued",
  discount: 10,
  tax: 12,
  lines: [{ name: "Tile", qty: 2, cost: 30, price: 100, discount: 10 }],
};
test("line discount, document discount, tax and profit use the correct bases", () => {
  const t = totals(sale);
  assert.deepEqual(
    [t.gross, t.subtotal, t.net, t.tax, t.total, t.profit],
    [200, 180, 162, 19.44, 181.44, 102],
  );
});
test("branch staff cannot see or replace records outside their scope", () => {
  const before = emptySales();
  before.projects = [
    { id: "p1", branchId: "ph" },
    { id: "p2", branchId: "uae" },
    { id: "p3" },
  ];
  const subset = structuredClone(visibleSales(before, ["ph"]));
  assert.deepEqual(
    subset.projects.map((p) => p.id),
    ["p1"],
  );
  subset.projects = [];
  const saved = mergeSales(before, subset, ["ph"]);
  assert.deepEqual(saved.projects, before.projects.slice(1));
  assert.deepEqual(saved.branches, before.branches);
  subset.projects.push({ id: "other", branchId: "uae" });
  assert.throws(() => mergeSales(before, subset, ["ph"]), /authorized/);
  subset.projects = [];
  subset.branches[0].name = "Changed";
  assert.throws(() => mergeSales(before, subset, ["ph"]), /administrators/);
});
test("backup validation rejects missing collections and malformed lines", () => {
  assert.throws(() => mergeSales(emptySales(), {}, "*"), /collections/);
  const data = emptySales();
  data.invoices = [{ ...sale, lines: [{}] }];
  assert.throws(() => mergeSales(emptySales(), data, "*"), /line items/);
});
test("stock is checked by warehouse at each day end", () => {
  const data = emptySales();
  data.products = [{ id: "tile", branchId: "ph" }];
  data.warehouses = [{ id: "store", branchId: "ph" }];
  const m = {
    branchId: "ph",
    warehouseId: "store",
    productId: "tile",
    qty: 5,
    date: "2026-12-24",
  };
  data.stockMoves = [
    { ...m, id: "a", type: "Issue" },
    { ...m, id: "b", type: "Receipt" },
  ];
  mergeSales(emptySales(), data, "*");
  data.stockMoves[0].date = "2026-12-23";
  assert.throws(() => mergeSales(emptySales(), data, "*"), /Insufficient/);
});
test("issued invoices cannot post twice or settle above the gross total", () => {
  const data = emptySales();
  data.invoices = [sale];
  const entry = {
    id: "a",
    type: "Sales invoice",
    originInvoiceId: "sale",
    amount: 162,
    tax: 19.44,
    date: sale.date,
    branchId: "ph",
    currency: "PHP",
  };
  data.accountEntries = [entry, { ...entry, id: "b" }];
  assert.throws(() => mergeSales(emptySales(), data, "*"), /duplicate/);
  data.accountEntries[1] = {
    id: "payment",
    type: "Customer receipt",
    settles: "a",
    date: sale.date,
    branchId: "ph",
    currency: "PHP",
    amount: 181.44,
  };
  mergeSales(emptySales(), data, "*");
  data.accountEntries[1].amount = 181.45;
  assert.throws(() => mergeSales(emptySales(), data, "*"), /balance/);
  entry.amount = 150;
  assert.throws(() => mergeSales(emptySales(), data, "*"), /posting/);
});

test("preserve legacy cross-branch references but reject new ones", () => {
  const previous = emptySales();
  previous.projects = [{ id: "p", branchId: "ph" }];
  previous.followups = [
    { id: "f", branchId: "uae", projectId: "p", due: "2026-12-24" },
  ];
  const updated = visibleSales(previous, ["uae"]);
  updated.followups = [{ ...updated.followups[0], title: "Updated" }];
  assert.equal(
    mergeSales(previous, updated, ["uae"]).followups[0].projectId,
    "p",
  );
  updated.followups.push({ ...updated.followups[0], id: "new" });
  assert.throws(() => mergeSales(previous, updated, ["uae"]), /same branch/);
});
test("reject issuing a delivery line twice or changing dispatched quantities", () => {
  const data = emptySales();
  const date = "2026-12-24",
    branchId = "ph",
    productId = "tile",
    warehouseId = "store";
  data.products = [{ id: productId, branchId, unit: "sqm" }];
  data.warehouses = [{ id: warehouseId, branchId }];
  data.deliveries = [
    {
      id: "dr",
      branchId,
      date,
      code: "DR-1",
      status: "Delivered",
      lines: [{ id: "line", name: "Tile", productId, unit: "sqm", qty: 2 }],
    },
  ];
  const move = { date, branchId, productId, warehouseId };
  data.stockMoves = [
    { ...move, id: "start", type: "Receipt", qty: 20 },
    {
      ...move,
      id: "issue",
      type: "Issue",
      qty: 2,
      reference: "DR-1",
      deliveryId: "dr",
      deliveryLine: "line",
    },
  ];
  mergeSales(emptySales(), data, "*");
  data.stockMoves.push({ ...data.stockMoves[1], id: "repeat" });
  assert.throws(() => mergeSales(emptySales(), data, "*"), /already issued/);
  data.stockMoves.pop();
  data.deliveries[0].lines[0].qty = 3;
  assert.throws(() => mergeSales(emptySales(), data, "*"), /linked delivery/);
});
