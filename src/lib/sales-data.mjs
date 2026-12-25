import { totals, round } from "./sales-math.mjs";

export const collections = [
  "contacts",
  "projects",
  "products",
  "followups",
  "quotes",
  "purchaseOrders",
  "accountEntries",
  "forecasts",
  "branches",
  "suppliers",
  "warehouses",
  "stockMoves",
  "customerOrders",
  "invoices",
  "deliveries",
  "importCostings",
  "salesTargets",
];
export function emptySales() {
  return {
    ...Object.fromEntries(collections.map((k) => [k, []])),
    branches: [
      {
        id: "ph",
        name: "Philippines showroom office",
        country: "Philippines",
        currency: "PHP",
        status: "Active",
      },
      {
        id: "uae",
        name: "UAE showroom office",
        country: "UAE",
        currency: "AED",
        status: "Planning",
      },
    ],
  };
}
function check(valid, message) {
  if (!valid) throw Error(message);
}
function branch(key, row) {
  return key === "branches" ? row.id : row.branchId;
}
export function visibleSales(data, access) {
  if (access === "*") return data;
  return Object.fromEntries(
    collections.map((k) => [
      k,
      data[k].filter((r) => access.includes(branch(k, r))),
    ]),
  );
}
export function mergeSales(previous, incoming, access) {
  check(
    incoming && collections.every((k) => Array.isArray(incoming[k])),
    "Invalid workspace collections",
  );
  const result = {};
  for (const k of collections) {
    const rows = incoming[k];
    if (access !== "*") {
      check(
        rows.every((r) => access.includes(branch(k, r))),
        "Select an authorized branch for every record",
      );
      if (k === "branches") {
        const allowed = previous[k].filter((r) => access.includes(r.id));
        check(
          JSON.stringify(allowed) === JSON.stringify(rows),
          "Only full administrators can change branches",
        );
      }
    }
    result[k] =
      access !== "*" && k === "branches"
        ? previous[k]
        : access === "*"
          ? rows
          : [
              ...previous[k].filter((r) => !access.includes(branch(k, r))),
              ...rows,
            ];
    const ids = new Set();
    for (const row of result[k]) {
      check(
        row &&
          typeof row.id === "string" &&
          /^[a-zA-Z0-9_:-]{1,150}$/.test(row.id) &&
          !ids.has(row.id),
        "Missing or duplicate ID in " + k,
      );
      ids.add(row.id);
      check(
        Object.entries(row).every(
          ([field, value]) =>
            field === "lines" ||
            value == null ||
            ["number", "boolean", "string"].includes(typeof value),
        ),
        "Invalid record fields in " + k,
      );
      if (k === "quotes")
        check(
          ["Estimate", "Quotation"].includes(row.kind),
          "Invalid quote type",
        );
      if (
        [
          "stockMoves",
          "quotes",
          "purchaseOrders",
          "invoices",
          "deliveries",
          "accountEntries",
        ].includes(k)
      ) {
        check(
          typeof row.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date),
          "Invalid date in " + k,
        );
      }
      if (k === "followups")
        check(typeof row.due === "string", "Missing follow-up date");
      if (["quotes", "purchaseOrders", "invoices", "deliveries"].includes(k)) {
        check(
          typeof row.code === "string" &&
            row.code.trim() &&
            Array.isArray(row.lines) &&
            row.lines.length &&
            row.lines.every(
              (line) =>
                typeof line?.name === "string" &&
                line.name.trim() &&
                +line.qty > 0 &&
                ["qty", "cost", "price", "discount"].every(
                  (field) =>
                    Number.isFinite(+(line[field] ?? 0)) &&
                    +(line[field] ?? 0) >= 0,
                ) &&
                +(line.discount || 0) <= 100,
            ),
          "Invalid line items in " + k,
        );
      }
    }
  }
  const index = (k) => new Map(result[k].map((row) => [row.id, row]));
  const branches = index("branches"),
    products = index("products"),
    warehouses = index("warehouses");
  for (const k of collections)
    for (const row of result[k]) {
      check(
        !row.branchId || branches.has(row.branchId),
        "Unknown branch in " + k,
      );
    }
  // Grandfather existing links, but reject new mismatches, orphaning and branch moves.
  const targets = {
    projectId: "projects",
    contactId: "contacts",
    architectId: "contacts",
    developerId: "contacts",
    designerId: "contacts",
    contractorId: "contacts",
    supplierId: "suppliers",
    quoteId: "quotes",
    invoiceId: "invoices",
    orderId: "customerOrders",
    estimateId: "quotes",
    deliveryId: "deliveries",
    productId: "products",
    warehouseId: "warehouses",
  };
  const before = Object.fromEntries(
    collections.map((k) => [k, new Map(previous[k].map((r) => [r.id, r]))]),
  );
  const after = Object.fromEntries(collections.map((k) => [k, index(k)]));
  for (const key of collections)
    for (const row of result[key]) {
      const old = before[key].get(row.id);
      for (const [field, table] of Object.entries(targets)) {
        if (!row[field]) continue;
        const parent = after[table].get(row[field]);
        const original = before[table].get(row[field]);
        if (
          old?.[field] === row[field] &&
          old.branchId === row.branchId &&
          original?.branchId === parent?.branchId &&
          !!original === !!parent
        )
          continue;
        check(
          parent &&
            (parent.branchId === row.branchId ||
              (!parent.branchId && access === "*")),
          "Check linked " +
            table +
            " in " +
            key +
            ". Use the same branch and unlink records before deleting.",
        );
      }
    }
  const issued = new Set();
  for (const move of result.stockMoves) {
    if (!move.deliveryId) continue;
    const delivery = after.deliveries.get(move.deliveryId);
    const line = delivery?.lines.find((l) => l.id === move.deliveryLine);
    const product = products.get(move.productId);
    const key = JSON.stringify([move.deliveryId, move.deliveryLine]);
    check(!issued.has(key), "Stock already issued for this delivery line");
    issued.add(key);
    check(
      line &&
        line.id &&
        product &&
        ["Dispatched", "Delivered"].includes(delivery.status) &&
        move.type === "Issue" &&
        move.branchId === delivery.branchId &&
        +move.qty === +line.qty &&
        product.unit === line.unit &&
        (!line.productId || product.id === line.productId) &&
        move.reference === delivery.code,
      "Review the linked delivery, quantity, unit and stock issue before saving.",
    );
  }
  // The offline ledger checks end-of-day balances, including same-day receipts.
  const balances = new Map();
  const removed = ["Issue", "Adjustment out"];
  for (const m of [...result.stockMoves].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(removed.includes(a.type)) - Number(removed.includes(b.type)),
  )) {
    const p = products.get(m.productId),
      w = warehouses.get(m.warehouseId);
    check(
      p &&
        w &&
        (!p.branchId || p.branchId === w.branchId) &&
        (m.branchId || "") === (w.branchId || "") &&
        ["Opening balance", "Receipt", "Adjustment in", ...removed].includes(
          m.type,
        ) &&
        Number(m.qty) > 0 &&
        Number.isFinite(+m.qty),
      "Invalid warehouse movement",
    );
    const key = JSON.stringify([p.id, w.id]);
    const balance =
      (balances.get(key) || 0) +
      Math.round(m.qty * 10000) * (removed.includes(m.type) ? -1 : 1);
    check(balance >= 0, "Insufficient stock for this movement");
    balances.set(key, balance);
  }
  const entries = index("accountEntries"),
    invoices = index("invoices"),
    posted = new Set(),
    paid = new Map();
  for (const e of result.accountEntries) {
    check(
      Number.isFinite(+e.amount) &&
        +e.amount >= 0 &&
        Number.isFinite(+(e.tax ?? 0)) &&
        +(e.tax ?? 0) >= 0,
      "Invalid transaction amount",
    );
    if (e.originInvoiceId) {
      const inv = invoices.get(e.originInvoiceId);
      check(
        inv?.status === "Issued" &&
          !posted.has(inv.id) &&
          inv.currency === e.currency &&
          (inv.branchId || "") === (e.branchId || "") &&
          e.type === "Sales invoice" &&
          totals(inv).net === +e.amount &&
          totals(inv).tax === +(e.tax || 0),
        "Invalid or duplicate invoice posting",
      );
      posted.add(inv.id);
    }
    if (e.settles) {
      const target = entries.get(e.settles);
      check(
        target &&
          ((target.type === "Sales invoice" && e.type === "Customer receipt") ||
            (target.type === "Supplier bill" &&
              e.type === "Supplier payment")) &&
          !Number(e.tax) &&
          target.currency === e.currency &&
          (target.branchId || "") === (e.branchId || ""),
        "Invalid payment allocation",
      );
      const sum = (paid.get(target.id) || 0) + Math.round(e.amount * 100);
      check(
        sum <=
          Math.round(
            round(Number(target.amount) + Number(target.tax || 0)) * 100,
          ),
        "Payment exceeds balance",
      );
      paid.set(target.id, sum);
    }
  }
  return result;
}
