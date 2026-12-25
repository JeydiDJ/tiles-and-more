// Shared by the admin sidebar and the sales editor. Keep published slugs stable.
/**
 * @param {string} label
 * @param {[string, string][]} items
 */
function group(label, items) {
  return { label, items: items.map(([name, slug]) => ({ name, slug })) };
}

export const salesGroups = [
  group("Project Sales", [
    ["Overview", "overview"],
    ["Executive dashboard", "executive"],
    ["Projects", "projects"],
    ["Contacts", "contacts"],
    ["Follow-ups", "follow-ups"],
    ["Branches", "branches"],
  ]),
  group("Sales & supply", [
    ["Product selections", "product-selections"],
    ["Estimates", "estimates"],
    ["Quotations", "quotations"],
    ["Customer POs", "customer-pos"],
    ["Purchase orders", "purchase-orders"],
    ["Supply items", "supply-items"],
    ["Invoices", "invoices"],
    ["Delivery receipts", "delivery-receipts"],
  ]),
  group("Operations", [
    ["Suppliers", "suppliers"],
    ["Inventory", "inventory"],
    ["Import costing", "import-costing"],
  ]),
  group("Sales reports", [
    ["Accounting report", "accounting"],
    ["Receivables & payables", "balances"],
    ["Sales report", "sales-report"],
    ["Sales targets & KPIs", "targets"],
    ["Project profitability", "profitability"],
    ["3-year forecast", "forecast"],
  ]),
];

const views = salesGroups.flatMap((g) => g.items);
export function salesView(query) {
  const slug = query.has("opportunity") ? "projects" : query.get("view");
  return views.find((view) => view.slug === slug) ?? views[0];
}
export function salesQuery(name) {
  const slug = views.find((view) => view.name === name)?.slug;
  return slug && slug !== "overview" ? "?view=" + slug : "";
}

// Display names can change independently of the saved view and URL.
export const salesTitles = {
  Overview: "Sales overview",
  Contacts: "Project Contacts",
  "Accounting report": "Sales ledger",
  "Purchase orders": "Supplier POs",
  "Product selections": "Sales products",
};
