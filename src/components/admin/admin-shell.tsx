"use client";

import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import AdminLoading from "./admin-loading";
import { AdminSessionBar } from "@/components/admin/admin-session-bar";
import { adminNavigation } from "@/config/nav";
import { salesTitles, salesView } from "@/config/sales-navigation.mjs";
import { cn } from "@/lib/utils";

type AdminShellProps = {
  children: React.ReactNode;
  userEmail?: string;
  base: string;
  restricted: boolean;
  noSales: boolean;
};

function CollapseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M4 7h16" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M4 12h10" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M4 17h16" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="m6 6 12 12" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M18 6 6 18" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function DashboardIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M4.5 4.5h6.5v6.5H4.5Z" strokeWidth="1.7" />
      <path d="M13 4.5h6.5v4.5H13Z" strokeWidth="1.7" />
      <path d="M13 11h6.5v8.5H13Z" strokeWidth="1.7" />
      <path d="M4.5 13h6.5v6.5H4.5Z" strokeWidth="1.7" />
    </svg>
  );
}

function ProductIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M12 3.8 19 7.5v9L12 20.2 5 16.5v-9L12 3.8Z" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="m5.5 7.8 6.5 3.7 6.5-3.7" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12 11.5v8" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function CategoryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M5 6.5h14" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M5 12h14" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M5 17.5h14" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="7" cy="6.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="7" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="7" cy="17.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function CollectionIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <rect x="4.5" y="5" width="6.5" height="6.5" strokeWidth="1.7" />
      <rect x="13" y="5" width="6.5" height="6.5" strokeWidth="1.7" />
      <rect x="4.5" y="13.5" width="6.5" height="6.5" strokeWidth="1.7" />
      <rect x="13" y="13.5" width="6.5" height="6.5" strokeWidth="1.7" />
    </svg>
  );
}

function GalleryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <rect x="4.5" y="5" width="15" height="14" strokeWidth="1.7" />
      <circle cx="9" cy="10" r="1.6" strokeWidth="1.7" />
      <path d="m6.5 17 4.2-4.2 2.8 2.8 2.5-2.5 2 1.9" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function InquiryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path
        d="M5 7.5A2.5 2.5 0 0 1 7.5 5h9A2.5 2.5 0 0 1 19 7.5v6A2.5 2.5 0 0 1 16.5 16H11l-4 3v-3H7.5A2.5 2.5 0 0 1 5 13.5Z"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M8.5 9.5h7" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8.5 12.5h5" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function ReportsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M5 18.5h14" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M7.5 15V10.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 15V6.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M16.5 15v-2.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m6.5 11.5 4-4 3 2 4-4" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CrmIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M5 18.5h14" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M7.5 18.5V9.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 18.5V5.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M16.5 18.5v-6" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="7.5" cy="8" r="1.5" strokeWidth="1.7" />
      <circle cx="12" cy="4" r="1.5" strokeWidth="1.7" />
      <circle cx="16.5" cy="11" r="1.5" strokeWidth="1.7" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <rect x="4.5" y="6" width="15" height="13.5" rx="2.5" strokeWidth="1.7" />
      <path d="M8 4.5v3" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M16 4.5v3" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M4.5 9.5h15" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8.5 13h3" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8.5 16h6.5" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function AccountingIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <path d="M5 18.5h14" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M7.5 15V8.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 15V5.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M16.5 15v-4" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m6 10.5 1.5-2 2.5 2.5 3.5-4 4 2" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PreferencesIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[1.1rem] w-[1.1rem] fill-none stroke-current">
      <circle cx="12" cy="12" r="3.2" strokeWidth="1.7" />
      <path d="M12 3.8v2.1" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 18.1v2.1" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m18.2 5.8-1.5 1.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m7.3 16.7-1.5 1.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M20.2 12h-2.1" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M5.9 12H3.8" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m18.2 18.2-1.5-1.5" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m7.3 7.3-1.5-1.5" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

const salesIcons: Record<string, string> = {
  Overview: "M3 3h8v8H3zM14 3h7v5h-7zM3 14h8v7H3zM14 11h7v10h-7z",
  "Executive dashboard": "M3 20h18M5 17v-5m7 5V9m7 8V5M4 8l5-4 4 1 6-3",
  Projects: "M3 6h6l2 2h10v12H3zM3 10h18",
  Contacts: "M3 4h18v16H3zM7 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 16q3-5 6 0M15 9h3m-3 4h3",
  "Follow-ups": "M12 3a9 9 0 1 1-9 9M12 7v5l3 2M3 4l2 2 4-4",
  Branches: "M4 21V4h10v17m0-12h6v12M2 21h20M8 8h2m-2 4h2m-2 4h2",
  "Product selections": "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 18l2 2 5-6",
  Estimates: "M5 3h14v18H5zM8 7h8M9 12h1m4 0h1m-6 4h1m4 0h1",
  Quotations: "M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h5",
  "Customer POs": "M4 7h16l1 14H3zM9 9V5a3 3 0 0 1 6 0v4m-6 5 2 2 4-4",
  "Purchase orders": "M2 4h3l3 12h11l2-9H6M9 20h1m7 0h1",
  "Supply items": "M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10",
  Invoices: "M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6m-6 4h6m-3 4h3",
  "Delivery receipts":
    "M2 6h12v11H8m-4 0H2V6m12 4h4l4 4v3h-2M6 15a2 2 0 1 0 0 4 2 2 0 1 0 0-4M18 15a2 2 0 1 0 0 4 2 2 0 1 0 0-4",
  Suppliers: "M3 20V9l6 4V9l6 4 1-10h3l2 17zM7 17h1m4 0h1m4 0h1",
  Inventory: "M3 9l9-6 9 6v12H3zM7 21V11h10v10m-10-6h10",
  "Import costing": "M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
  "Accounting report": "M4 3h16v18H4zM4 9h16M4 15h16M11 9v12",
  "Receivables & payables": "M3 8h17l-4-4m5 12H4l4 4",
  "Sales report": "M3 4v16h18M7 16v-4m5 4V6m5 10V9",
  "Sales targets & KPIs": "M20 10a8 8 0 1 1-6-6M16 12a4 4 0 1 1-4-4m0 4 9-9m-4 0v4h4",
  "Project profitability": "M10 3a9 9 0 1 0 11 11H10zM14 3v7h7a9 9 0 0 0-7-7",
  "3-year forecast": "M3 17l6-7 4 4 8-9m-6 0h6v6M3 21h18",
};
function getNavIcon(label: string) {
  if (salesIcons[label])
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-[1.1rem] w-[1.1rem] fill-none stroke-current"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={salesIcons[label]} />
      </svg>
    );
  switch (label) {
    case "Dashboard":
      return <DashboardIcon />;
    case "Reports":
      return <ReportsIcon />;
    case "Products":
      return <ProductIcon />;
    case "Categories":
      return <CategoryIcon />;
    case "CRM":
    case "Accounts":
      return <CrmIcon />;
    case "Project Intelligence":
      return <ReportsIcon />;
    case "Inbox":
      return <InquiryIcon />;
    case "Calendar":
      return <CalendarIcon />;
    case "Accounting":
      return <AccountingIcon />;
    case "Preferences":
      return <PreferencesIcon />;
    case "Project Sales":
    case "Collections":
      return <CollectionIcon />;
    case "Gallery":
      return <GalleryIcon />;
    case "Inquiries":
      return <InquiryIcon />;
    default:
      return <DashboardIcon />;
  }
}

function NavigationProgress() {
  const {pending}=useLinkStatus();
  return pending ? <span role="status" className="admin-link-pending ml-auto h-4 w-4 shrink-0 rounded-full border-2 border-white/40 border-t-white motion-safe:animate-spin"><span className="sr-only">Loading page</span></span> : null;
}

export function AdminShell({ children, userEmail, base, restricted, noSales }: AdminShellProps) {
  const pathname = usePathname();
  const router=useRouter();
  const timer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [warmHref,setWarmHref]=useState("");
  const prefetched=useRef(false);
  function cancelWarmup(){clearTimeout(timer.current);}
  function warm(href:string, skip:boolean){
    cancelWarmup();
    if(skip)return;
    timer.current=setTimeout(()=>{
      prefetched.current=true;
      setWarmHref(href);
    },65);
  }
  useEffect(()=>{
    function invalidate(){
      cancelWarmup();
      if(prefetched.current){
        prefetched.current=false;
        setWarmHref("");
        router.refresh();
      }
    }
    window.addEventListener("sales-saved",invalidate);
    return ()=>{cancelWarmup();window.removeEventListener("sales-saved",invalidate);};
  },[router]);
  const params = useSearchParams();
  const isSales = pathname === base + "/sales" || pathname === "/admin/sales";
  const current = salesView(params).slug;
  const [filter, setFilter] = useState("");
  const menu = useRef<HTMLElement>(null);
  const needle = filter.trim().toLowerCase();
  const titles: Record<string, string> = {
    ...salesTitles,
    CRM: "Accounts",
    Products: "Website products",
    Reports: "Business Reports",
    Accounting: "Cash Flow",
  };
  const groups = adminNavigation(base, restricted, noSales)
    .filter(group=>!noSales || !group.items[0]?.view)
    .map((g) => ({ ...g, items: g.items.filter((i) => (g.label + " " + i.label + " " + (titles[i.label] || "")).toLowerCase().includes(needle)) }))
    .filter((g) => g.items.length);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isDesktopHoveringNav, setIsDesktopHoveringNav] = useState(false);
  const [isLargeScreen, setIsLargeScreen] = useState(false);
  const isDesktopExpanded = isLargeScreen ? !collapsed || isDesktopHoveringNav : true;

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 1024px)");
    const updateScreenSize = (event?: MediaQueryListEvent) => {
      const matches = event?.matches ?? mediaQuery.matches;

      setIsLargeScreen(matches);
      setMobileNavOpen(false);
      setIsDesktopHoveringNav(false);
      setCollapsed(false);
    };

    updateScreenSize();
    mediaQuery.addEventListener("change", updateScreenSize);

    return () => {
      mediaQuery.removeEventListener("change", updateScreenSize);
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) {
      return;
    }

    const adminScope = `/${window.location.pathname.split("/").filter(Boolean)[0] ?? ""}`.replace(/\/+$/, "");

    navigator.serviceWorker.register("/admin-sw.js", { scope: adminScope }).catch(() => {
      return undefined;
    });
  }, []);

  useEffect(() => {
    if (filter || (!mobileNavOpen && !isLargeScreen)) return;
    const active = menu.current?.querySelector<HTMLElement>('[aria-current="page"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [current, pathname, isLargeScreen, mobileNavOpen, filter]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNavOpen(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [mobileNavOpen]);
  return (
    <div
      className={cn(
        "admin-theme-root min-h-screen bg-[#f6f7fb] lg:grid lg:h-screen lg:overflow-hidden lg:transition-[grid-template-columns] lg:duration-300 lg:ease-out",
        isDesktopExpanded ? "lg:grid-cols-[292px_minmax(0,1fr)]" : "lg:grid-cols-[104px_minmax(0,1fr)]",
      )}
    >
      <div className="sticky top-0 z-30 border-b border-[#e7e9f2] bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="relative flex min-h-11 items-center justify-center">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open menu"
            className="absolute left-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-2xl border border-[#eceef5] bg-[#f7f8fc] text-[#5b5763] transition hover:border-[#d8dce8] hover:bg-white"
          >
            <CollapseIcon />
          </button>
          <Link href={base} className="mx-auto min-w-0 max-w-[calc(100%-4rem)]">
            <div className="flex items-center justify-center gap-3 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#eceef5] bg-[#f7f8fc]">
                <Image
                  src="/logo/tilesandmore-logo.png"
                  alt="Tiles and More logo"
                  width={34}
                  height={34}
                  className="h-8 w-8 object-contain"
                  priority
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[10px] uppercase tracking-[0.22em] text-[#8a8793]">Tiles & More</p>
                <p className="truncate text-sm font-semibold tracking-tight text-[#17141a]">Admin Workspace</p>
              </div>
            </div>
          </Link>
        </div>
      </div>

      <div
        className={cn(
          "fixed inset-0 z-40 bg-[#17141a]/35 transition-opacity duration-200 lg:hidden",
          mobileNavOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={() => setMobileNavOpen(false)}
      />

      <aside
        inert={!isLargeScreen && !mobileNavOpen}
        className={cn(
          "admin-sidebar fixed inset-y-0 left-0 z-50 flex w-[85vw] max-w-[320px] flex-col border-r border-[#45464a] bg-[#26272b] px-4 py-4 text-[#f6f6f7] transition-transform duration-200 sm:px-4 lg:static lg:h-screen lg:min-h-0 lg:w-auto lg:max-w-none lg:translate-x-0 lg:overflow-hidden",
          mobileNavOpen ? "translate-x-0" : "-translate-x-full",
          isLargeScreen && collapsed && "cursor-e-resize",
        )}
        onClick={isLargeScreen && collapsed ? () => setCollapsed(false) : undefined}
        onMouseEnter={() => {
          if (isLargeScreen && collapsed) {
            setIsDesktopHoveringNav(true);
          }
        }}
        onMouseLeave={() => {
          if (isLargeScreen && collapsed) {
            setIsDesktopHoveringNav(false);
          }
        }}
      >
        <div
          className={cn(
            "flex min-h-[4.25rem] items-start",
            isDesktopExpanded ? "justify-between gap-3" : "justify-center",
          )}
        >
          <Link href={base} className="transition hover:opacity-92">
            <div className={cn("flex items-center", isDesktopExpanded ? "gap-3" : "justify-center")}>
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#57585f] bg-[#f1f1f3] shadow-[0_8px_24px_rgba(35,31,32,0.06)]">
                <Image
                  src="/logo/tilesandmore-logo.png"
                  alt="Tiles and More logo"
                  width={42}
                  height={42}
                  className="h-10 w-10 object-contain"
                  priority
                />
              </div>
              {isDesktopExpanded ? (
                <div className="min-w-0 whitespace-nowrap">
                  <p className="text-[11px] uppercase tracking-[0.24em] text-[#ceced4]">Tiles & More</p>
                  <p className="mt-1 whitespace-nowrap text-xl font-semibold tracking-tight text-white">Admin</p>
                </div>
              ) : null}
            </div>
          </Link>

          {isDesktopExpanded ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-[#52535a] bg-[#35363b] text-[#f5f5f7] transition hover:border-[#74767e] hover:bg-[#46474e] lg:hidden"
              >
                <CloseIcon />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilter("");
                  setCollapsed(true);
                  setIsDesktopHoveringNav(false);
                }}
                aria-label="Collapse menu"
                className="hidden h-11 w-11 items-center justify-center rounded-2xl border border-[#52535a] bg-[#35363b] text-[#f5f5f7] transition hover:border-[#74767e] hover:bg-[#46474e] lg:inline-flex"
              >
                <CollapseIcon />
              </button>
            </div>
          ) : null}
        </div>

        {isDesktopExpanded ? (
          <label className="mb-3 flex shrink-0 items-center gap-2 rounded-xl border border-[#53545b] bg-[#1c1d20] px-3 py-2 text-[#c3c4cc] focus-within:border-[#ff8588]">
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="h-4 w-4 shrink-0 fill-none stroke-current"
              strokeWidth="2"
            >
              <circle cx="10" cy="10" r="6.5" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              type="search"
              aria-label="Search admin menu"
              placeholder="Find a page"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && filter) {
                  event.stopPropagation();
                  setFilter("");
                }
                if (event.key === "Enter") menu.current?.querySelector("a")?.click();
              }}
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-[#b7b8bf] outline-none"
            />
          </label>
        ) : (
          <button
            className="mx-auto mb-3 rounded-xl p-2"
            type="button"
            aria-label="Expand menu"
            onClick={() => setCollapsed(false)}
          >
            <CollapseIcon />
          </button>
        )}
        <nav
          ref={menu}
          aria-label="Admin navigation"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 pb-4 text-sm [scrollbar-width:thin]"
        >
          {groups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label} className="mb-4 last:mb-0">
              {isDesktopExpanded ? (
                <p className="sticky top-0 z-10 bg-[#26272b] px-3 pt-2 pb-1.5 text-[11px] font-semibold uppercase tracking-[.14em] text-[#c3c4cc]">
                  {group.label}
                </p>
              ) : (
                <hr className="mb-2 border-[#484950]" />
              )}
              {group.items.map((item) => {
                const active = item.view
                  ? isSales && current === item.view
                  : pathname === item.href || (item.href !== base && pathname.startsWith(item.href + "/"));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={active || (item.view && isSales) ? false : warmHref === item.href ? true : item.view ? false : null}
                    onMouseEnter={()=>warm(item.href,active || (!!item.view && isSales))}
                    onMouseLeave={cancelWarmup}
                    onFocus={()=>warm(item.href,active || (!!item.view && isSales))}
                    onBlur={cancelWarmup}
                    aria-current={active ? "page" : undefined}
                    aria-label={titles[item.label] || item.label}
                    title={titles[item.label] || item.label}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                      cancelWarmup();
                      setWarmHref("");
                      event.stopPropagation();
                      if (item.view && isSales) {
                        event.preventDefault();
                        if (location.pathname + location.search !== item.href)
                          window.history.pushState(null, "", item.href);
                        document.querySelector(".sales-host")?.shadowRoot?.dispatchEvent(new Event("sales-location"));
                      }
                      setFilter("");
                      setMobileNavOpen(false);
                    }}
                    className={cn(
                      "group relative flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 font-medium transition-colors hover:bg-[#393a40] focus-visible:outline-[#ff999c]",
                      !isDesktopExpanded && "justify-center",
                      active ? "bg-[#523438] text-white" : "text-[#eeeef1] hover:text-white",
                    )}
                  >
                    {active && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-[#ff7176]" />}
                    <span
                      className={cn(
                        "shrink-0 group-hover:text-white",
                        active ? "text-[#ff9397]" : "text-[#c3c4cc]",
                      )}
                    >
                      {getNavIcon(item.label)}
                    </span>
                    {isDesktopExpanded && <span>{titles[item.label] || item.label}</span>}
                    <NavigationProgress />
                  </Link>
                );
              })}
            </div>
          ))}
          {!groups.length && <p className="px-3 py-4 text-sm text-[#c3c4cc]">No matching pages</p>}
        </nav>
        <div className="mt-auto shrink-0 border-t border-[#484950] pt-3">
          <AdminSessionBar email={userEmail} compact={isLargeScreen && !isDesktopExpanded} />
        </div>
      </aside>

      <main className="min-w-0 min-h-0 overflow-y-auto p-4 sm:p-5 lg:p-8">
        <div className="admin-page-placeholder mx-auto max-w-[1500px]"><AdminLoading /></div>
        <div className="admin-page-body mx-auto max-w-[1500px]">{children}</div>
      </main>
    </div>
  );
}
