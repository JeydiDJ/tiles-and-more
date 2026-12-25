import { salesGroups, salesQuery } from "./sales-navigation.mjs";

export const mainNav = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/catalog", label: "Catalog" },
  { href: "/projects", label: "Projects" },
  { href: "/gallery", label: "Gallery" },
  { href: "/contact", label: "Contact" },
  { href: "/quote", label: "Request Quote" },
];

export const legalNav = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
];

export function adminNavigation(base: string, restricted: boolean, noSales = false) {
  const item = (label: string, path: string, view = "") => ({ label, href: base + path, view });
  return [
    {
      label: "Workspace",
      items: [
        item("Dashboard", ""),
        item("Accounts", "/crm"),
        item("Project Intelligence", "/intelligence"),
        item("Calendar", "/calendar"),
        item("Accounting", "/accounting"),
        item("Reports", "/reports"),
        ...(!restricted && !noSales ? [item("Branches", "/sales" + salesQuery("Branches"), "branches")] : []),
      ],
    },
    ...salesGroups.map((group) => ({
      label: group.label,
      items: group.items
        .filter((v) => v.slug !== "branches")
        .map((v) => item(v.name, "/sales" + salesQuery(v.name), v.slug)),
    })),
    {
      label: "Website",
      items: [
        item("Products", "/products"),
        item("Categories", "/categories"),
        item("Collections", "/collections"),
        item("Gallery", "/gallery"),
      ],
    },
    { label: "Settings", items: [item("Preferences", "/preferences")] },
  ];
}
