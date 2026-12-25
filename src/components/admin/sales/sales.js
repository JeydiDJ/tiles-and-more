import {
  salesGroups,
  salesQuery,
  salesView,
  salesTitles,
} from "../../../config/sales-navigation.mjs";
import { num, pct, round, lines, totals } from "../../../lib/sales-math.mjs";
import DOMPurify from "dompurify";
import { emptySales, mergeSales } from "../../../lib/sales-data.mjs";
import { changesSince, submitChanges } from "../../../lib/sales-changes.mjs";

// Keep the client's document editor, print layouts and event delegation local to this mount.
// One short-lived, in-memory snapshot. Never read it without a fresh API authorization.
let recent;
let expiry;
function remember(key, data) {
  clearTimeout(expiry);
  recent = key ? { key, data: structuredClone(data) } : undefined;
  if (recent)
    expiry = setTimeout(() => {
      recent = undefined;
    }, 60000);
}
export function mountSales(root, accountingUrl) {
  const controller = new AbortController(),
    { signal } = controller;
  const main = root.host.closest("main");
  const listen = (type, handler) =>
    root.addEventListener(type, handler, { signal });
  let sources = {},
    restricted = false;
  function paint(target, markup) {
    if (signal.aborted) return;
    // Parse in the target context so table fragments retain their rows and cells.
    const box = target.cloneNode(false);
    box.innerHTML = markup;
    DOMPurify.sanitize(box, {
      IN_PLACE: true,
      USE_PROFILES: { html: true },
      FORBID_TAGS: [
        "style",
        "link",
        "img",
        "video",
        "audio",
        "iframe",
        "object",
        "embed",
      ],
      FORBID_ATTR: ["formaction", "action"],
    });
    // Restore generated field names like "name" and "title" after sanitization.
    for (const field of box.querySelectorAll(
      'input[id^="f-"],select[id^="f-"],textarea[id^="f-"]',
    )) {
      if (!field.name && /^f-[a-zA-Z]+$/.test(field.id))
        field.name = field.id.slice(2);
    }
    target.replaceChildren(...box.childNodes);
  }
  root.innerHTML = `<link rel="stylesheet" href="/project-sales.css">
 <div class="sales-screen">
 <div id="toolbar" hidden>
 <div class="sales-tools">
 <div class="sales-field"><label for="section">Project sales</label><select id="section"></select></div>
 <div class="sales-field" id="branch-switch"></div>
 <div class="sales-actions"><span id="sync" role="status"></span>
 <button id="export-data" class="btn outline small">Backup</button>
 <button id="import-data" class="btn outline small">Restore</button>
 <input type="file" id="import-file" accept=".json" hidden>
 <button class="btn small" data-action="new-quote">+ New quotation</button></div>
 </div>

 </div>
 <div id="content" class="content"><div role="status" class="sales-loading">
  Opening project sales…<div></div><div></div><div></div>
 </div></div></div>
 <div id="modal" class="modal-backdrop" hidden></div><div id="toast" role="status"></div><div id="print-area"></div>`;
  function renderNavigation() {
    const groups = navGroups.map(([label, items]) => [
      label,
      items.filter(([p]) => !restricted || p !== "Branches"),
    ]);
    paint(
      $("#section"),
      groups
        .map(
          ([label, items]) =>
            '<optgroup label="' +
            esc(label) +
            '">' +
            opt(
              items.map(([name]) => [name, salesTitles[name] || name]),
              page,
            ) +
            "</optgroup>",
        )
        .join(""),
    );
    $("#section").value = page;
  }
  function picker(type, v) {
    if (!sources[type]?.length)
      return v.sourceId
        ? '<input type="hidden" name="sourceId" value="' +
            esc(v.sourceId) +
            '">'
        : "";
    const label =
      type === "products"
        ? "Catalog product"
        : type === "projects"
          ? "opportunity"
          : "account contact";
    const src = sources[type].find((x) => x.id === v.sourceId);
    const path =
      src &&
      (type === "products"
        ? "/products/" + encodeURIComponent(src.id)
        : type === "projects"
          ? "/crm/opportunities/" + encodeURIComponent(src.id)
          : "/crm/" + encodeURIComponent(src.accountId));
    return (
      (src
        ? '<div class="full">' +
          btn("refresh-source", "Refresh linked details", "outline small") +
          ' <a href="' +
          esc(accountingUrl.replace(/\/accounting$/, "") + path) +
          '">Open ' +
          label +
          "</a></div>"
        : "") +
      select(
        "sourceId",
        label,
        v.sourceId,
        [
          ["", "Enter manually"],
          ...(v.sourceId && !sources[type].some((x) => x.id === v.sourceId)
            ? [[v.sourceId, "Previously linked record"]]
            : []),
          ...sources[type].map((x) => [
            x.id,
            [x.code, x.name, x.company || x.client].filter(Boolean).join(" · "),
          ]),
        ],
        true,
      )
    );
  }
  listen("change", ({ target }) => {
    if (target.id === "section") goto(target.value);
    if (target.name !== "sourceId") return;
    const src = sources[modalType].find((x) => x.id === target.value);
    if (!src) return;
    const values = { ...src };
    if (modalType === "projects") {
      values.stage =
        stages[
          {
            new_lead: 0,
            opportunity: 1,
            bidding: 2,
            negotiation: 4,
            awarded: 5,
            ongoing: 5,
            completed: 6,
            lost: 7,
          }[src.stage] ?? 0
        ];
      values.contactId = S.contacts.find(
        (c) =>
          c.sourceId === src.contact &&
          branchOf(c) === target.form.elements.branchId.value,
      )?.id;
      if (editing) {
        delete values.stage;
        delete values.notes;
      }
      values.currency = "PHP";
    }
    if (
      editing &&
      modalType === "projects" &&
      target.form.elements.currency.value !== "PHP"
    ) {
      delete values.value;
      delete values.currency;
    }
    for (const [key, value] of Object.entries(values)) {
      const input = target.form.elements.namedItem(key);
      if (input && value != null) {
        if (
          input.tagName === "SELECT" &&
          ![...input.options].some((o) => o.value === value)
        )
          continue;
        input.value = value;
      }
    }
  });
  function periodComparison(r) {
    if (
      restricted ||
      r.currency !== "PHP" ||
      activeBranch !== "all" ||
      !sources.periods.length
    )
      return "";
    const rows = sources.periods.filter(
      (p) => (!p.start || p.start <= r.end) && (!p.end || p.end >= r.start),
    );
    return (
      '<details class="periods"><summary>Compare with accounting periods (' +
      rows.length +
      ')</summary><p>Full period totals from <a href="' +
      esc(accountingUrl) +
      '">Accounting</a> are shown separately from posted sales entries.</p>' +
      table(
        ["Period", "Cash in", "Cash out", "Net cash flow"],
        rows.map(
          (p) =>
            "<tr><td>" +
            esc(p.label) +
            "</td><td>" +
            money(p.cashIn, "PHP") +
            "</td><td>" +
            money(p.cashOut, "PHP") +
            "</td><td>" +
            money(p.netCashFlow, "PHP") +
            "</td></tr>",
        ),
      ) +
      "</details>"
    );
  }

  const $ = (s) => root.querySelector(s),
    esc = (v) =>
      String(v ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      ),
    uid = () => crypto.randomUUID(),
    today = () =>
      new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }),
    addDays = (n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    },
    currencyCode = (v) => (currencyOptions.some((x) => x[0] === v) ? v : "PHP"),
    money = (v, currency = "PHP") =>
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currencyCode(currency),
        currencyDisplay: "code",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(Number(v) || 0),
    qtyfmt = (v) =>
      new Intl.NumberFormat("en-PH", { maximumFractionDigits: 4 }).format(
        v || 0,
      ),
    fmt = (v) =>
      v
        ? new Date(v + "T12:00:00").toLocaleDateString("en-PH", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })
        : "—";
  const currencyOptions = [
    ["PHP", "PHP — Philippine Peso"],
    ["AED", "AED — UAE Dirham"],
    ["USD", "USD — US Dollar"],
    ["EUR", "EUR — Euro"],
    ["GBP", "GBP — Pound Sterling"],
    ["SAR", "SAR — Saudi Riyal"],
    ["QAR", "QAR — Qatari Riyal"],
    ["SGD", "SGD — Singapore Dollar"],
    ["CNY", "CNY — Chinese Yuan"],
    ["HKD", "HKD — Hong Kong Dollar"],
    ["AUD", "AUD — Australian Dollar"],
    ["CAD", "CAD — Canadian Dollar"],
  ];
  const categories = [
      "Italian tiles",
      "Porcelain & ceramic tiles",
      "Sanitary fixtures",
      "Mosaics / Sonite surfaces",
      "Quartz / solid surface",
      "Natural marble & stone",
      "Sintered stone / large-format slabs",
      "Other construction materials",
    ],
    roles = [
      "Prospect",
      "Architect",
      "Interior designer",
      "Contractor",
      "Developer",
      "Key account",
      "Other",
    ],
    stages = [
      "Prospecting",
      "Specification / selection",
      "Estimates",
      "Quotation submitted",
      "Negotiation",
      "Awarded / supply",
      "Completed",
      "Lost",
    ],
    statuses = [
      "Draft",
      "Submitted",
      "Under review",
      "Accepted",
      "Rejected",
      "Cancelled",
    ],
    units = ["sqm", "pc", "set", "box", "slab", "lm", "lot", "unit"];
  const initialWorkspace = emptySales;
  function normalizeWorkspace(data) {
    return {
      ...initialWorkspace(),
      ...Object.fromEntries(
        Object.keys(initialWorkspace())
          .filter((k) => Array.isArray(data?.[k]))
          .map((k) => [k, data[k]]),
      ),
    };
  }
  let S = initialWorkspace(),
    rev = 0,
    page = "Overview",
    filter = "All",
    search = "",
    board = false,
    busy = false,
    modalType = "",
    editing = null,
    draft = null,
    notice = "",
    toastTimer;
  const navGroups = salesGroups.map(({ label, items }) => [
    label,
    items.map(({ name }) => [name]),
  ]);
  let loaded = false;
  function openLocation() {
    if (!loaded) return;
    const query = new URLSearchParams(location.search);
    const view = salesView(query);
    const name =
      restricted && view.slug === "branches" ? "Overview" : view.name;
    if (name !== page) {
      if (!$("#modal").hidden) closeModal();
      goto(name, "All", false);
    }
  }
  listen("sales-location", openLocation);
  window.addEventListener("popstate", openLocation, { signal });
  function showToast(s) {
    $("#toast").textContent = s;
    $("#toast").className = "show";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("#toast").className = ""), 4200);
  }
  function sync(t, cls = "") {
    $("#sync").textContent = t;
    $("#sync").className = "sync " + cls;
  }
  async function load() {
    try {
      const cached = recent;
      const r = await fetch("/api/project-sales", {
        headers: cached ? { "x-sales-snapshot": cached.key } : {},
        cache: "no-store",
        signal,
      });
      if (!r.ok) throw Error((await r.json()).error || "Unable to open sales");
      const j = await r.json();
      if (signal.aborted) return;
      if (j.reuse && (!cached || cached.key !== j.key))
        throw Error("Reload the sales workspace.");
      S = normalizeWorkspace(j.reuse ? structuredClone(cached.data) : j.data);
      if (!j.reuse) remember(j.key, S);
      rev = j.revision;
      sources = j.sources;
      restricted = j.restricted;
      sync("Saved", "ok");
      notice = sources.unavailable.length
        ? "Unavailable data: " + sources.unavailable.join(", ")
        : "";
      if (restricted && !S.branches.length)
        throw Error("No available branches");
      $("#toolbar").hidden = false;
      $("#import-data").hidden = restricted;
      changeBranch(restricted ? S.branches[0].id : "all");
      const query = new URLSearchParams(location.search);
      loaded = true;
      openLocation();
      const followup =
        query.get("view") === "follow-ups" &&
        find("followups", query.get("record"));
      if (followup) {
        if (followup.branchId) changeBranch(followup.branchId);
        record("followups", followup.id);
      }
      const catalog = query.get("product");
      if (catalog && page === "Product selections") {
        const linked = S.products.filter((p) => p.sourceId === catalog);
        if (linked.length === 1) record("products", linked[0].id);
        else if (linked.length > 1)
          showToast("Choose the sales product for your branch.");
        else if (sources.products.some((p) => p.id === catalog)) {
          record("products");
          const picker = $("#f-sourceId");
          picker.value = catalog;
          picker.dispatchEvent(new Event("change", { bubbles: true }));
        } else showToast("This website product is unavailable.");
      }
      const opportunity = query.get("opportunity");
      if (opportunity) {
        goto("Projects", "All", false);
        const linked = S.projects.filter((p) => p.sourceId === opportunity);
        if (linked.length === 1) record("projects", linked[0].id);
        else if (linked.length > 1)
          showToast("Select the project for the relevant branch.");
        else if (sources.projects.some((p) => p.id === opportunity)) {
          record("projects");
          const picker = $("#f-sourceId");
          picker.value = opportunity;
          picker.dispatchEvent(new Event("change", { bubbles: true }));
        } else showToast("The requested opportunity is unavailable.");
      }
    } catch (e) {
      if (!signal.aborted) {
        sync("Not connected", "bad");
        paint(
          $("#content"),
          '<div class="notice">' +
            esc(e.message) +
            " " +
            btn("reload", "Retry", "outline small") +
            "</div>",
        );
      }
    }
  }
  async function commit(next, message) {
    if (busy) return false;
    next = normalizeWorkspace(next);
    if (
      !restricted &&
      activeBranch === "all" &&
      Object.keys(initialWorkspace()).some((key) => {
        if (key === "branches" || key === "forecasts" || next[key] === S[key])
          return false;
        const existing = new Set(S[key].map((old) => old.id));
        return next[key].some(
          (row) => row.branchId === "" && !existing.has(row.id),
        );
      }) &&
      !confirm(
        "Save without a branch? This record will only appear under All branches or Unassigned.",
      )
    )
      return false;
    busy = true;
    sync("Saving…", "warn");
    try {
      const r = await submitChanges(rev, changesSince(S, next));
      if (r.status === 409)
        throw Error(
          "Another session changed this workspace. Reload before saving to avoid overwriting it.",
        );
      if (!r.ok) throw Error((await r.json()).error || "Save failed");
      const j = await r.json();
      remember();
      window.dispatchEvent(new Event("sales-saved"));
      if (signal.aborted) return false;
      S = next;
      rev = j.revision;
      sync("Saved", "ok");
      showToast(message || "Saved");
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      sync("Save failed", "bad");
      showToast(e.message);
      return false;
    } finally {
      busy = false;
    }
  }
  function upsert(key, obj) {
    let a = S[key].slice(),
      i = a.findIndex((x) => x.id === obj.id);
    if (i >= 0) a[i] = obj;
    else a.unshift(obj);
    return { ...S, [key]: a };
  }
  function goto(p, f = "All", navigate = true) {
    if (
      navigate &&
      (salesView(new URLSearchParams(location.search)).name !== p ||
        new URLSearchParams(location.search).has("opportunity"))
    ) {
      window.history.pushState(null, "", location.pathname + salesQuery(p));
    }
    page = p;
    filter = f;
    search = "";
    render();
    root.host.closest("main")?.scrollTo(0, 0);
  }
  function find(key, id) {
    return S[key].find((x) => x.id === id);
  }
  function projectName(id) {
    return find("projects", id)?.name || "—";
  }
  function contactName(id) {
    const c = find("contacts", id);
    return c ? c.name + (c.company ? " · " + c.company : "") : "—";
  }
  function tag(t) {
    let c = [
      "Accepted",
      "Awarded / supply",
      "Completed",
      "Complete",
      "Delivered",
    ].includes(t)
      ? "green"
      : [
            "Submitted",
            "Quotation submitted",
            "Specification / selection",
          ].includes(t)
        ? "blue"
        : [
              "Under review",
              "Negotiation",
              "Estimates",
              "Due today",
              "In transit",
            ].includes(t)
          ? "amber"
          : ["Rejected", "Lost", "Cancelled", "Expired", "Overdue"].includes(t)
            ? "red"
            : t === "Key account"
              ? "purple"
              : "";
    return '<span class="pill ' + c + '">' + esc(t) + "</span>";
  }
  function quoteStatus(q) {
    return q.validUntil &&
      q.validUntil < today() &&
      ["Draft", "Submitted", "Under review"].includes(q.status)
      ? "Expired"
      : q.status;
  }
  function nextCode(kind) {
    let n = 1;
    const prefix = kind === "Estimate" ? "EST" : "QT",
      year = today().slice(0, 4);
    while (
      S.quotes.some(
        (q) =>
          q.code === prefix + "-" + year + "-" + String(n).padStart(3, "0"),
      )
    )
      n++;
    return prefix + "-" + year + "-" + String(n).padStart(3, "0");
  }
  function tab(t) {
    return (
      '<button class="tab ' +
      (filter === t ? "active" : "") +
      '" data-filter="' +
      esc(t) +
      '">' +
      esc(t) +
      "</button>"
    );
  }
  function btn(a, t, cls = "", data = "") {
    return (
      '<button type="button" class="btn ' +
      cls +
      '" data-action="' +
      a +
      '" ' +
      data +
      ">" +
      esc(t) +
      "</button>"
    );
  }
  function editBtn(type, id) {
    return btn(
      "edit",
      "Edit",
      "outline small",
      'data-type="' + type + '" data-id="' + esc(id) + '"',
    );
  }
  function head(title, desc, action = "", label = "") {
    return (
      '<div class="page-head"><div><p class="eyebrow">Project sales</p><h1>' +
      esc(title) +
      "</h1><p>" +
      esc(desc) +
      "</p></div>" +
      (action ? btn(action, label) : "") +
      "</div>"
    );
  }
  function empty(title, desc, a = "", label = "") {
    return (
      '<div class="empty"><div class="symbol">＋</div><b>' +
      esc(title) +
      "</b><p>" +
      esc(desc) +
      "</p>" +
      (a ? btn(a, label) : "") +
      "</div>"
    );
  }
  function searchbar(placeholder, extras = "") {
    return (
      '<div class="toolbar"><input class="search" id="search" type="search" placeholder="' +
      esc(placeholder) +
      '" value="' +
      esc(search) +
      '">' +
      extras +
      "</div>"
    );
  }
  function match(...a) {
    return a.some((v) =>
      String(v ?? "")
        .toLowerCase()
        .includes(search.toLowerCase()),
    );
  }
  function table(headers, rows) {
    return (
      '<div class="table-wrap"><table class="data-table"><thead><tr>' +
      headers.map((h) => "<th>" + esc(h) + "</th>").join("") +
      "</tr></thead><tbody>" +
      rows.join("") +
      "</tbody></table></div>"
    );
  }
  function card(title, desc, content, action = "") {
    return (
      '<section class="card"><div class="card-head"><div><h2>' +
      esc(title) +
      "</h2>" +
      (desc ? "<p>" + esc(desc) + "</p>" : "") +
      "</div>" +
      action +
      "</div>" +
      content +
      "</section>"
    );
  }
  function stat(label, val, sub, icon) {
    return (
      '<div class="stat"><div class="stat-label">' +
      esc(label) +
      '<span class="stat-icon">' +
      icon +
      "</span></div><strong>" +
      esc(val) +
      "</strong><small>" +
      esc(sub) +
      "</small></div>"
    );
  }
  const td = (x) => "<td>" + x + "</td>",
    name = (x, y) =>
      '<span class="name">' +
      esc(x) +
      "</span><small>" +
      esc(y || "") +
      "</small>",
    row = (...cells) => "<tr>" + cells.map(td).join("") + "</tr>",
    cardList = (list, headers, view, emptytext, act, label) =>
      list.length
        ? table(headers, list.map(view))
        : empty("No matching records", emptytext, act, label);
  function quoteValueGroups(quotes) {
    const groups = {};
    for (const q of quotes) {
      const cur = currencyCode(q.currency);
      groups[cur] = round((groups[cur] || 0) + totals(q).total);
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }
  function openQuotationStat(open) {
    const groups = quoteValueGroups(open);
    if (groups.length <= 1) {
      const [cur, v] = groups[0] || ["PHP", 0];
      return stat(
        "Open quotation value",
        money(v, cur),
        open.length + " open quotations",
        "¤",
      );
    }
    return (
      '<div class="stat"><div class="stat-label">Open quotation value<span class="stat-icon">¤</span></div><div class="currency-totals">' +
      groups.map(([cur, v]) => "<b>" + esc(money(v, cur)) + "</b>").join("") +
      "</div><small>" +
      open.length +
      " open quotations · shown by currency</small></div>"
    );
  }
  function dashboard() {
    const quotes = scope(S.quotes).filter((q) => q.kind === "Quotation"),
      open = quotes.filter((q) =>
        ["Submitted", "Under review", "Draft"].includes(quoteStatus(q)),
      ),
      follow = scope(S.followups)
        .filter((x) => !x.done)
        .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")),
      active = scope(S.projects).filter(
        (p) => !["Completed", "Lost"].includes(p.stage),
      );
    let welcome =
      !scope(S.projects).length && !scope(S.contacts).length && !S.quotes.length
        ? '<div class="strip"><div><strong>Start your project sales pipeline</strong><small>Choose an existing opportunity or create a project.</small></div><div class="actions">' +
          btn("new-project", "Add project", "small") +
          "</div></div>"
        : "";
    let bars = stages
      .map((st) => {
        const n = scope(S.projects).filter((p) => p.stage === st).length;
        return (
          '<div class="progress-row"><span>' +
          esc(st) +
          '</span><div class="track"><span style="width:' +
          (scope(S.projects).length
            ? (n / scope(S.projects).length) * 100
            : 0) +
          '%"></span></div><b>' +
          n +
          "</b></div>"
        );
      })
      .join("");
    let tasks = follow.length
      ? '<div class="card-body slim">' +
        follow
          .slice(0, 5)
          .map(
            (f) =>
              '<div class="task-row"><div><b>' +
              esc(f.title) +
              "</b><small>" +
              esc(projectName(f.projectId)) +
              " · " +
              fmt(f.due) +
              "</small></div><div>" +
              tag(
                f.due && f.due < today()
                  ? "Overdue"
                  : f.due === today()
                    ? "Due today"
                    : "Scheduled",
              ) +
              " " +
              btn(
                "complete",
                "✓",
                "outline small",
                'data-id="' + esc(f.id) + '"',
              ) +
              "</div></div>",
          )
          .join("") +
        "</div>"
      : empty(
          "No pending follow-ups",
          "Schedule your next call, site visit or sample submission.",
          "new-followup",
          "Add follow-up",
        );
    return (
      head(
        "Sales overview",
        "Manage premium finishing-material projects, from specification to confirmed supply.",
        "new-project",
        "+ New project",
      ) +
      welcome +
      '<div class="stats">' +
      stat(
        "Active projects",
        String(active.length),
        scope(S.projects).length + " total project records",
        "▤",
      ) +
      openQuotationStat(open) +
      stat(
        "Follow-ups due",
        String(follow.filter((f) => f.due && f.due <= today()).length),
        follow.length + " pending follow-ups",
        "◷",
      ) +
      stat(
        "Key accounts",
        String(
          scope(S.contacts).filter((c) => c.role === "Key account").length,
        ),
        scope(S.contacts).length + " total contacts",
        "◎",
      ) +
      '</div><div class="dashboard-grid">' +
      card(
        "Project stages",
        "Track every opportunity from prospecting to supply",
        '<div class="card-body">' + bars + "</div>",
        btn("jump", "View projects", "outline small", 'data-page="Projects"'),
      ) +
      card(
        "Follow-ups",
        "Next activities and deadlines",
        tasks,
        btn("jump", "View all", "outline small", 'data-page="Follow-ups"'),
      ) +
      "</div>" +
      card(
        "Recent estimates & quotations",
        "Commercial activity across all projects",
        scope(S.quotes).length
          ? quoteTable(scope(S.quotes).slice(0, 5))
          : empty(
              "No estimates or quotations yet",
              "Create an estimate or quotation, add supply items, and calculate your pricing.",
              "new-quote",
              "Create quotation",
            ),
        btn(
          "jump",
          "All quotations",
          "outline small",
          'data-page="Quotations"',
        ),
      )
    );
  }
  function contacts() {
    let list = scope(S.contacts).filter(
      (c) =>
        (filter === "All" || c.role === filter) &&
        match(c.name, c.company, c.role, c.email, c.phone, c.notes),
    );
    return (
      head(
        "Project Contacts",
        "Organize prospects, architects, interior designers, contractors and developers.",
        "new-contact",
        "+ Add contact",
      ) +
      '<div class="tabs">' +
      ["All", ...roles].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search contacts…") +
      cardList(
        list,
        ["Name / company", "Category", "Email / phone", "Notes", ""],
        (c) =>
          row(
            name(c.name, c.company || "Independent"),
            tag(c.role),
            name(c.email || "—", c.phone),
            esc(c.notes || "—"),
            editBtn("contacts", c.id),
          ),
        "Add a contact and assign their role.",
        "new-contact",
        "Add contact",
      ) +
      "</div>"
    );
  }
  function projects() {
    const list = scope(S.projects).filter(
      (p) =>
        (filter === "All" || p.stage === filter) &&
        match(
          p.name,
          p.location,
          p.stage,
          p.client,
          p.notes,
          contactName(p.contactId),
        ),
    );
    return (
      head(
        "Project pipeline",
        "Track design specification, estimates, quotations, award and supply.",
        "new-project",
        "+ New project",
      ) +
      '<div class="tabs">' +
      ["All", ...stages].map(tab).join("") +
      '</div><div class="card">' +
      searchbar(
        "Search projects…",
        '<div class="spacer"></div>' +
          btn(
            "toggle-board",
            board ? "List view" : "Board view",
            "outline small",
          ),
      ) +
      (list.length && board
        ? '<div class="card-body"><div class="board">' +
          stages
            .filter((x) => filter === "All" || x === filter)
            .map(
              (st) =>
                '<div class="lane"><div class="lane-head">' +
                esc(st) +
                "<span>" +
                list.filter((p) => p.stage === st).length +
                "</span></div>" +
                list
                  .filter((p) => p.stage === st)
                  .map(
                    (p) =>
                      '<button class="project-tile" data-action="edit" data-type="projects" data-id="' +
                      esc(p.id) +
                      '"><b>' +
                      esc(p.name) +
                      "</b><small>" +
                      esc(p.location || "No location") +
                      "</small><small>" +
                      esc(p.client || contactName(p.contactId)) +
                      "</small><strong>" +
                      money(p.value, p.currency) +
                      "</strong></button>",
                  )
                  .join("") +
                "</div>",
            )
            .join("") +
          "</div></div>"
        : cardList(
            list,
            [
              "Project / location",
              "Client / contact",
              "Stage",
              "Potential value",
              "Next action",
              "",
            ],
            (p) =>
              row(
                name(p.name, p.location),
                esc(p.client || contactName(p.contactId)),
                tag(p.stage),
                money(p.value, p.currency),
                esc(p.next || "—"),
                editBtn("projects", p.id) +
                  " " +
                  btn(
                    "quote-project",
                    "Quote",
                    "outline small",
                    'data-id="' + esc(p.id) + '"',
                  ),
              ),
            "Create a project, select its stage, and link contacts.",
            "new-project",
            "New project",
          )) +
      "</div>"
    );
  }
  function followups() {
    const list = scope(S.followups)
      .filter(
        (f) =>
          (filter === "All" ||
            (filter === "Complete"
              ? f.done
              : filter === "Overdue"
                ? !f.done && f.due && f.due < today()
                : !f.done)) &&
          match(
            f.title,
            projectName(f.projectId),
            contactName(f.contactId),
            f.notes,
          ),
      )
      .sort(
        (a, b) =>
          Number(a.done) - Number(b.done) ||
          (a.due || "9999").localeCompare(b.due || "9999"),
      );
    return (
      head(
        "Follow-ups",
        "Plan calls, visits, sample submittals, approvals and quotation follow-ups.",
        "new-followup",
        "+ Add follow-up",
      ) +
      '<div class="tabs">' +
      ["All", "Pending", "Overdue", "Complete"].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search follow-ups…") +
      cardList(
        list,
        ["Activity", "Project / contact", "Due", "Status", "Notes", ""],
        (f) =>
          row(
            name(f.title, f.kind),
            name(projectName(f.projectId), contactName(f.contactId)),
            fmt(f.due),
            tag(
              f.done
                ? "Complete"
                : f.due < today()
                  ? "Overdue"
                  : f.due === today()
                    ? "Due today"
                    : "Scheduled",
            ),
            esc(f.notes || "—"),
            editBtn("followups", f.id) +
              " " +
              btn(
                "complete",
                f.done ? "Reopen" : "Complete",
                "outline small",
                'data-id="' + esc(f.id) + '"',
              ),
          ),
        "Add a next activity and due date.",
        "new-followup",
        "Add follow-up",
      ) +
      "</div>"
    );
  }
  function products() {
    const list = scope(S.products).filter(
      (p) =>
        (filter === "All" || p.category === filter) &&
        match(p.name, p.brand, p.code, p.spec, p.notes),
    );
    return (
      head(
        "Product selections",
        "Maintain reusable material specifications and pricing inputs for estimates and supply.",
        "new-product",
        "+ Add product",
      ) +
      '<div class="tabs">' +
      ["All", ...categories].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search products, brands, codes…") +
      cardList(
        list,
        [
          "Material / code",
          "Category / brand",
          "Specification",
          "Unit",
          "Cost",
          "Selling price",
          "",
        ],
        (p) =>
          row(
            name(p.name, p.code),
            name(p.category, p.brand),
            esc(p.spec || "—"),
            esc(p.unit),
            money(p.cost, p.currency),
            money(p.price, p.currency),
            editBtn("products", p.id),
          ),
        "Add Italian tiles, Sonite surfaces, sanitary fixtures, quartz, marble or other materials.",
        "new-product",
        "Add product",
      ) +
      "</div>"
    );
  }
  function quoteTable(list) {
    return table(
      ["Reference / project", "Client", "Status", "Valid until", "Total", ""],
      list.map((q) =>
        row(
          name(q.code, customerProject(q)),
          esc(q.client || "—"),
          tag(quoteStatus(q)),
          fmt(q.validUntil),
          "<b>" + money(totals(q).total, q.currency) + "</b>",
          editBtn("quotes", q.id) +
            " " +
            btn(
              "summary",
              "Summary",
              "outline small",
              'data-id="' + esc(q.id) + '"',
            ) +
            (q.kind === "Quotation" && q.status === "Accepted"
              ? " " +
                btn(
                  "po-from-quote",
                  "Supplier PO",
                  "outline small",
                  'data-id="' + esc(q.id) + '"',
                ) +
                " " +
                btn(
                  "erp-customer-from-quote",
                  "Customer PO",
                  "outline small",
                  'data-id="' + esc(q.id) + '"',
                ) +
                " " +
                btn(
                  "invoice-from-quote",
                  "Invoice",
                  "outline small",
                  'data-id="' + esc(q.id) + '"',
                )
              : ""),
        ),
      ),
    );
  }
  function quotes() {
    const kind = page === "Estimates" ? "Estimate" : "Quotation";
    const list = scope(S.quotes).filter(
      (q) =>
        q.kind === kind &&
        (filter === "All" || quoteStatus(q) === filter) &&
        match(
          q.code,
          q.client,
          projectName(q.projectId),
          q.projectName,
          q.notes,
          (q.lines || []).map((l) => l.name).join(" "),
        ),
    );
    const pdfs =
      kind === "Quotation"
        ? (sources.opportunityFiles || [])
            .map((file) => ({
              ...file,
              opportunity: sources.projects.find(
                (project) => project.id === file.opportunityId,
              ),
              project: S.projects.find(
                (project) =>
                  project.sourceId === file.opportunityId &&
                  (activeBranch === "all" ||
                    branchOf(project) ===
                      (activeBranch === "unassigned" ? "" : activeBranch)),
              ),
            }))
            .filter(
              (file) =>
                file.opportunity &&
                match(file.name, file.opportunity.name, file.opportunity.client),
            )
        : [];
    return (
      head(
        page,
        kind === "Estimate"
          ? "Prepare itemized estimates, review costs and convert to quotations."
          : "Manage values, discounts, validity and status. Generate customer-ready summaries.",
        kind === "Estimate" ? "new-estimate" : "new-quote",
        kind === "Estimate" ? "+ New estimate" : "+ New quotation",
      ) +
      '<div class="tabs">' +
      ["All", ...statuses, "Expired"].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search references, projects, materials…") +
      (list.length
        ? quoteTable(list)
        : empty(
            "No matching " + page.toLowerCase(),
            "Create a " +
              kind.toLowerCase() +
              " and insert itemized material quantities and prices.",
            kind === "Estimate" ? "new-estimate" : "new-quote",
            "Create " + kind.toLowerCase(),
          )) +
      "</div>" +
      (kind === "Quotation" && !restricted
        ? '<div class="card"><div class="card-head"><div><h2>Opportunity PDFs</h2><p>Files from Accounts. Open the original PDF, then enter its details in a new editable quotation when needed. PDF amounts do not appear in sales totals.</p></div></div>' +
          (pdfs.length
            ? table(
                ["File", "Opportunity", "Added", ""],
                pdfs.map((file) =>
                  row(
                    esc(file.name),
                    esc(file.opportunity.name),
                    fmt(file.createdAt?.slice(0, 10)),
                    '<a class="btn outline small" target="_blank" rel="noopener noreferrer" href="/api/project-sales/opportunity-file?id=' +
                      encodeURIComponent(file.id) +
                      '">Open PDF</a> <a class="btn outline small" href="' +
                      esc(
                        accountingUrl.replace(/\/accounting$/, "") +
                          "/crm/opportunities/" +
                          encodeURIComponent(file.opportunityId),
                      ) +
                      '">Opportunity</a>' +
                      (file.project
                        ? " " +
                          btn(
                            "quote-project",
                            "Create editable quote",
                            "outline small",
                            'data-id="' + esc(file.project.id) + '"',
                          )
                        : ""),
                  ),
                ),
              )
            : '<p class="help">No opportunity PDF files match this search.</p>') +
          "</div>"
        : "")
    );
  }
  function supply() {
    let list = scope(S.quotes)
      .filter((q) => q.kind === "Quotation" && q.status === "Accepted")
      .flatMap((q) => lines(q).map((l) => ({ q, l })))
      .filter(({ q, l }) =>
        match(q.code, q.client, customerProject(q), l.name, l.category),
      );
    return (
      head(
        "Supply items",
        "Track materials from accepted quotations; update supply progress in the quotation editor.",
      ) +
      '<div class="card">' +
      searchbar("Search supply items…") +
      cardList(
        list,
        [
          "Supply item",
          "Project / quotation",
          "Quantity",
          "Net item value",
          "Supply status",
          "",
        ],
        ({ q, l }) =>
          row(
            name(l.name, l.category),
            name(customerProject(q), q.code),
            qtyfmt(l.qty) + " " + esc(l.unit),
            money(l.net, q.currency),
            tag(l.supplyStatus || "Pending"),
            editBtn("quotes", q.id),
          ),
        "Set a quotation to Accepted to populate supply items.",
        "new-quote",
        "New quotation",
      ) +
      "</div>"
    );
  }
  function render() {
    renderNavigation();
    renderBranchSwitch();
    if (reportState[page]) reportState[page].branch = activeBranch;
    let fn = {
      Overview: dashboard,
      Projects: projects,
      Contacts: contacts,
      "Follow-ups": followups,
      "Product selections": products,
      Estimates: quotes,
      Quotations: quotes,
      "Supply items": supply,
      "Purchase orders": purchaseOrders,
      "Accounting report": accountingReport,
      "Sales report": salesReport,
      "3-year forecast": forecastReport,
      "Executive dashboard": executiveDashboard,
      Branches: branchesPage,
      Suppliers: suppliersPage,
      Inventory: inventoryPage,
      "Customer POs": customerOrdersPage,
      Invoices: invoicesPage,
      "Delivery receipts": deliveriesPage,
      "Import costing": costingPage,
      "Receivables & payables": arApPage,
      "Sales targets & KPIs": targetsPage,
      "Project profitability": profitPage,
    }[page];
    paint(
      $("#content"),
      (notice
        ? '<div class="notice">' +
          esc(notice) +
          " " +
          btn("reload", "Retry connection", "outline small") +
          "</div>"
        : "") + fn(),
    );
  }

  function opt(items, value) {
    return items
      .map((x) => {
        const a = Array.isArray(x) ? x : [x, x];
        return (
          '<option value="' +
          esc(a[0]) +
          '" ' +
          (String(value ?? "") === String(a[0]) ? "selected" : "") +
          ">" +
          esc(a[1]) +
          "</option>"
        );
      })
      .join("");
  }
  function field(
    name,
    label,
    val = "",
    type = "text",
    full = false,
    extra = "",
  ) {
    return (
      '<div class="field ' +
      (full ? "full" : "") +
      '"><label for="f-' +
      name +
      '">' +
      esc(label) +
      "</label>" +
      (type === "textarea"
        ? '<textarea id="f-' +
          name +
          '" name="' +
          name +
          '" ' +
          extra +
          ">" +
          esc(val) +
          "</textarea>"
        : '<input id="f-' +
          name +
          '" name="' +
          name +
          '" type="' +
          type +
          '" value="' +
          esc(val) +
          '" ' +
          extra +
          ">") +
      "</div>"
    );
  }
  function select(name, label, val, items, full = false) {
    if (
      val &&
      /Id$/.test(name) &&
      !items.some((x) => (Array.isArray(x) ? x[0] : x) === val)
    )
      items = [...items, [val, "Existing link outside current filter"]];
    return (
      '<div class="field ' +
      (full ? "full" : "") +
      '"><label for="f-' +
      name +
      '">' +
      esc(label) +
      '</label><select id="f-' +
      name +
      '" name="' +
      name +
      '">' +
      opt(items, val) +
      "</select></div>"
    );
  }
  const projectOptions = () => [
      ["", "No linked project"],
      ...scope(S.projects).map((p) => [p.id, p.name]),
    ],
    contactOptions = (role) => [
      ["", "No linked contact"],
      ...scope(S.contacts)
        .filter((c) => !role || c.role === role)
        .map((c) => [
          c.id,
          c.name + " · " + c.role + (c.company ? " · " + c.company : ""),
        ]),
    ];
  function openModal(title, subtitle, body, foot, wide = false) {
    $("#modal").hidden = false;
    paint(
      $("#modal"),
      '<section class="modal ' +
        (wide ? "wide" : "") +
        '" role="dialog" aria-modal="true" aria-label="' +
        esc(title) +
        '"><div class="modal-head"><div><h2>' +
        esc(title) +
        "</h2>" +
        (subtitle ? "<small>" + esc(subtitle) + "</small>" : "") +
        '</div><button class="icon" data-action="close-modal" aria-label="Close">✕</button></div><div class="modal-content">' +
        body +
        '</div><div class="modal-foot">' +
        foot +
        "</div></section>",
    );
    root.host.closest("main")?.classList.add("sales-open");
    $(
      "#modal .modal-content input:not([type=hidden]), #modal .modal-content select",
    )?.focus({ preventScroll: true });
  }
  function closeModal() {
    $("#modal").hidden = true;
    paint($("#modal"), "");
    root.host.closest("main")?.classList.remove("sales-open");
    modalType = "";
    editing = null;
    draft = null;
  }
  function record(type, id = null) {
    modalType = type;
    editing = id;
    const v = find(type, id) || {};
    let title, body;
    if (type === "contacts") {
      title = "Contact";
      body =
        branchSelect(id ? branchOf(v) : branchIdForNew()) +
        field("name", "Contact name", v.name, "text", false, "required") +
        field("company", "Company / firm", v.company) +
        select("role", "Category", v.role || "Prospect", roles) +
        field("position", "Position / designation", v.position) +
        field("email", "Email", v.email, "email") +
        field("phone", "Phone / mobile", v.phone, "tel") +
        field("address", "Office / location", v.address, "text", true) +
        field("notes", "Notes", v.notes, "textarea", true);
    }
    if (type === "projects") {
      title = "Project";
      body =
        branchSelect(id ? branchOf(v) : branchIdForNew()) +
        field("salesperson", "Sales representative", v.salesperson) +
        field("name", "Project name", v.name, "text", false, "required") +
        field("location", "Project location", v.location) +
        field("client", "Client / account name", v.client) +
        select("contactId", "Primary contact", v.contactId, contactOptions()) +
        select(
          "architectId",
          "Architect",
          v.architectId,
          contactOptions("Architect"),
        ) +
        select(
          "designerId",
          "Interior designer",
          v.designerId,
          contactOptions("Interior designer"),
        ) +
        select(
          "contractorId",
          "Contractor",
          v.contractorId,
          contactOptions("Contractor"),
        ) +
        select(
          "developerId",
          "Developer",
          v.developerId,
          contactOptions("Developer"),
        ) +
        select("stage", "Project stage", v.stage || stages[0], stages) +
        select(
          "currency",
          "Currency",
          id ? currencyCode(v.currency) : branchCurrency(branchIdForNew()),
          currencyOptions,
        ) +
        field(
          "value",
          "Potential value",
          v.value ?? 0,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field("next", "Next action", v.next, "text", true) +
        field("notes", "Notes / specifications", v.notes, "textarea", true);
    }
    if (type === "products") {
      title = "Product selection";
      body =
        branchSelect(id ? branchOf(v) : branchIdForNew()) +
        select(
          "supplierId",
          "Preferred supplier",
          v.supplierId,
          supplierOptions(),
        ) +
        field(
          "reorderLevel",
          "Reorder point (product unit)",
          v.reorderLevel ?? 0,
          "number",
          false,
          'min="0" step="0.0001"',
        ) +
        field(
          "name",
          "Product / material name",
          v.name,
          "text",
          false,
          "required",
        ) +
        select(
          "category",
          "Material category",
          v.category || categories[0],
          categories,
        ) +
        field("brand", "Brand (e.g., Sonite surfaces)", v.brand) +
        field("code", "Product code / SKU", v.code) +
        field(
          "spec",
          "Size / finish / color / specification",
          v.spec,
          "text",
          true,
        ) +
        select("unit", "Unit of measure", v.unit || "sqm", units) +
        select(
          "currency",
          "Pricing currency",
          id ? currencyCode(v.currency) : branchCurrency(branchIdForNew()),
          currencyOptions,
        ) +
        field(
          "cost",
          "Unit cost",
          v.cost ?? 0,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field(
          "price",
          "Selling price",
          v.price ?? 0,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field(
          "notes",
          "Notes / supplier / lead time",
          v.notes,
          "textarea",
          true,
        );
    }
    if (type === "followups") {
      title = "Follow-up";
      body =
        branchSelect(id ? branchOf(v) : branchIdForNew()) +
        field(
          "title",
          "Activity / next action",
          v.title,
          "text",
          true,
          "required",
        ) +
        select("kind", "Activity type", v.kind || "Call", [
          "Call",
          "Email",
          "Showroom office meeting",
          "Site visit",
          "Sample submittal",
          "Specification approval",
          "Quotation follow-up",
          "Supply coordination",
          "Other",
        ]) +
        field("due", "Due date", v.due || today(), "date", false, "required") +
        select("projectId", "Project", v.projectId, projectOptions()) +
        select("contactId", "Contact", v.contactId, contactOptions()) +
        field("notes", "Notes", v.notes, "textarea", true) +
        '<div class="full check-row"><input type="checkbox" name="done" id="done" ' +
        (v.done ? "checked" : "") +
        '><label for="done">Mark activity complete</label></div>';
    }
    openModal(
      (id ? "Edit " : "New ") + title.toLowerCase(),
      "Add or update the details below.",
      '<form id="record-form" class="form-grid">' +
        picker(type, v) +
        body +
        "</form>",
      (id
        ? '<div class="left">' +
          btn("delete-record", "Delete", "ghost danger") +
          "</div>"
        : "") +
        btn("close-modal", "Cancel", "outline") +
        btn("save-record", "Save " + title.toLowerCase()),
    );
  }
  function blankLine() {
    return {
      id: uid(),
      name: "",
      category: categories[0],
      brand: "",
      spec: "",
      unit: "sqm",
      qty: 1,
      cost: 0,
      price: 0,
      discount: 0,
      supplyStatus: "Pending",
    };
  }
  function newQuote(kind = "Quotation", pid = "") {
    const p = find("projects", pid);
    return {
      id: uid(),
      kind,
      code: nextCode(kind),
      projectId: pid,
      branchId: p ? branchOf(p) : branchIdForNew(),
      salesperson: p?.salesperson || "",
      currency: p ? currencyCode(p.currency) : branchCurrency(branchIdForNew()),
      projectName: p?.name || "",
      client: p?.client || "",
      clientAddress: p?.location || "",
      date: today(),
      validUntil: addDays(30),
      status: "Draft",
      terms: "40% upon order confirmation; 60% prior to delivery.",
      discount: 0,
      tax: 0,
      notes: "",
      internalNotes: "",
      lines: [blankLine()],
    };
  }
  function quoteForm(id = null, kind = "Quotation", pid = "") {
    modalType = "quote";
    editing = id;
    draft = id ? structuredClone(find("quotes", id)) : newQuote(kind, pid);
    draft.currency = currencyCode(draft.currency);
    draft.branchId = branchOf(draft);
    draft.salesperson = draft.salesperson || "";
    renderQuoteForm();
  }
  function quoteInputs() {
    return (
      '<div class="form-grid">' +
      field("code", "Reference no.", draft.code, "text", false, "required") +
      select("kind", "Document type", draft.kind, ["Estimate", "Quotation"]) +
      branchSelect(draft.branchId) +
      field("salesperson", "Sales representative", draft.salesperson) +
      select(
        "currency",
        "Quotation currency",
        currencyCode(draft.currency),
        currencyOptions,
      ) +
      select("projectId", "Linked project", draft.projectId, projectOptions()) +
      field("projectName", "Project name (if unlinked)", draft.projectName) +
      field(
        "client",
        "Prepared for / client",
        draft.client,
        "text",
        false,
        "required",
      ) +
      field(
        "clientAddress",
        "Project location / address",
        draft.clientAddress,
      ) +
      field("date", "Issue date", draft.date, "date", false, "required") +
      field(
        "validUntil",
        "Valid until",
        draft.validUntil,
        "date",
        false,
        "required",
      ) +
      select("status", "Quotation status", draft.status, statuses) +
      field("terms", "Payment terms", draft.terms, "text", true, "required") +
      "</div>"
    );
  }
  function linput(l, i, key, type, extra = "") {
    return (
      '<input aria-label="' +
      esc(key) +
      " row " +
      (i + 1) +
      '" data-row="' +
      i +
      '" data-key="' +
      key +
      '" type="' +
      type +
      '" value="' +
      esc(l[key] ?? "") +
      '" ' +
      extra +
      ">"
    );
  }
  function lselect(l, i, key, items) {
    return (
      '<select aria-label="' +
      esc(key) +
      " row " +
      (i + 1) +
      '" data-row="' +
      i +
      '" data-key="' +
      key +
      '">' +
      opt(items, l[key]) +
      "</select>"
    );
  }
  function lineRows() {
    return draft.lines
      .map((l, i) => {
        const calculated = lines({ lines: [l] })[0],
          margin = l.price > 0 ? ((l.price - l.cost) / l.price) * 100 : 0;
        return (
          '<tr><td class="desc">' +
          linput(
            l,
            i,
            "name",
            "text",
            'placeholder="Material / item" required',
          ) +
          linput(l, i, "brand", "text", 'placeholder="Brand"') +
          linput(
            l,
            i,
            "spec",
            "text",
            'placeholder="Size / finish / specification"',
          ) +
          lselect(l, i, "category", categories) +
          "</td><td>" +
          lselect(l, i, "unit", units) +
          "</td><td>" +
          linput(l, i, "qty", "number", 'min="0" step="0.0001"') +
          "</td><td>" +
          linput(l, i, "cost", "number", 'min="0" step="0.01"') +
          "</td><td>" +
          linput(l, i, "price", "number", 'min="0" step="0.01"') +
          '</td><td><input aria-label="Target margin row ' +
          (i + 1) +
          '" data-row="' +
          i +
          '" data-key="margin" type="number" step="any" value="' +
          esc(Math.round(margin * 10) / 10) +
          '"><div class="help">Pre-discount</div></td><td>' +
          linput(l, i, "discount", "number", 'min="0" max="100" step="0.1"') +
          "</td><td>" +
          lselect(l, i, "supplyStatus", [
            "Pending",
            "Ordered",
            "In transit",
            "Delivered",
            "Complete",
          ]) +
          '</td><td><span class="net" id="net-' +
          i +
          '">' +
          money(calculated.net, draft.currency) +
          '</span> <button type="button" class="icon danger" aria-label="Remove line ' +
          (i + 1) +
          '" data-action="remove-line" data-row="' +
          i +
          '">✕</button></td></tr>'
        );
      })
      .join("");
  }
  function totalsMarkup(q) {
    const t = totals(q);
    return (
      '<div class="amount-row"><span>Gross line value</span><b>' +
      money(t.gross, q.currency) +
      '</b></div><div class="amount-row"><span>Line discounts</span><b>− ' +
      money(t.lineDiscount, q.currency) +
      '</b></div><div class="amount-row"><span>Quotation discount</span><b>− ' +
      money(t.discount, q.currency) +
      '</b></div><div class="amount-row"><span>Net before tax</span><b>' +
      money(t.net, q.currency) +
      '</b></div><div class="amount-row"><span>Tax (' +
      pct(q.tax) +
      "%)</span><b>" +
      money(t.tax, q.currency) +
      '</b></div><div class="amount-row total"><span>Total</span><span>' +
      money(t.total, q.currency) +
      '</span></div><div class="amount-row"><span>Internal cost</span><b>' +
      money(t.cost, q.currency) +
      '</b></div><div class="amount-row highlight"><span>Gross profit / margin</span><b>' +
      money(t.profit, q.currency) +
      " · " +
      t.margin.toFixed(1) +
      "%</b></div>" +
      (t.profit < 0
        ? '<div class="warnbox">Negative gross profit. Review costs, discounts and prices.</div>'
        : "")
    );
  }
  function renderQuoteForm() {
    const items = [
      ["", "Choose a saved product…"],
      ...scope(S.products).map((p) => [
        p.id,
        "[" +
          currencyCode(p.currency) +
          "] " +
          p.name +
          (p.brand ? " · " + p.brand : ""),
      ]),
    ];
    openModal(
      editing
        ? "Edit " + draft.kind.toLowerCase()
        : "New " + draft.kind.toLowerCase(),
      "Select the transaction currency. Enter costs and prices in that currency; amounts are not converted automatically. Internal costs and margins never appear in the customer summary.",
      '<form id="quote-form">' +
        quoteInputs() +
        '<div class="section-caption">Estimates &amp; supply items <div class="actions">' +
        btn("add-line", "+ Blank item", "outline small") +
        '</div></div><div class="toolbar" style="padding:0 0 10px;border:0"><select id="product-add" style="max-width:410px" aria-label="Select catalog product">' +
        opt(items, "") +
        "</select>" +
        btn("add-product-line", "Add selected product", "outline small") +
        '</div><div class="line-table"><table><thead><tr><th>Material &amp; specification</th><th>Unit</th><th>Qty</th><th>Cost / unit (<span class="quote-currency">' +
        esc(currencyCode(draft.currency)) +
        '</span>)</th><th>Price / unit (<span class="quote-currency">' +
        esc(currencyCode(draft.currency)) +
        '</span>)</th><th>Margin %</th><th>Disc. %</th><th>Supply status</th><th>Net amount</th></tr></thead><tbody id="line-rows">' +
        lineRows() +
        '</tbody></table></div><p class="help">Margin is a target gross margin before discounts. Editing it recalculates unit selling price as cost ÷ (1 − margin). Actual margin below includes discounts and excludes tax.</p><div class="section-caption">Commercial summary</div><div class="quote-grid"><div class="form-grid">' +
        field(
          "discount",
          "Overall discount (%)",
          draft.discount,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field(
          "tax",
          "Tax / VAT (%)",
          draft.tax,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field(
          "notes",
          "Customer notes / inclusions / exclusions",
          draft.notes,
          "textarea",
          true,
        ) +
        field(
          "internalNotes",
          "Internal notes (not shown to client)",
          draft.internalNotes,
          "textarea",
          true,
        ) +
        '</div><div id="quote-totals" class="quote-totals">' +
        totalsMarkup(draft) +
        "</div></div></form>",
      (editing
        ? '<div class="left">' +
          btn("delete-record", "Delete", "ghost danger") +
          "</div>"
        : "") +
        (editing && draft.kind === "Estimate"
          ? btn("convert", "Convert to quotation", "outline")
          : "") +
        btn("preview-draft", "Preview summary", "outline") +
        btn("save-quote", "Save " + draft.kind.toLowerCase()),
      true,
    );
  }
  function refreshQuote() {
    if (!draft) return;
    root
      .querySelectorAll(".quote-currency")
      .forEach((el) => (el.textContent = currencyCode(draft.currency)));
    lines(draft).forEach((l, i) => {
      const el = $("#net-" + i);
      if (el) el.textContent = money(l.net, draft.currency);
    });
    paint($("#quote-totals"), totalsMarkup(draft));
  }
  function quoteChange(e) {
    if (!draft || modalType !== "quote") return;
    const el = e.target;
    if (el.dataset.row !== undefined) {
      const i = +el.dataset.row,
        l = draft.lines[i],
        k = el.dataset.key;
      if (!l) return;
      if (k === "margin") {
        const m = Math.max(-999, Math.min(99.9, Number(el.value) || 0));
        l.price = round(num(l.cost) / (1 - m / 100));
        const p = $('[data-row="' + i + '"][data-key="price"]');
        if (p) p.value = l.price;
      } else {
        l[k] = ["qty", "cost", "price", "discount"].includes(k)
          ? num(el.value)
          : el.value;
        if (k === "cost" || k === "price") {
          const m = $('[data-row="' + i + '"][data-key="margin"]');
          if (m)
            m.value = l.price
              ? Math.round(((l.price - l.cost) / l.price) * 100 * 10) / 10
              : 0;
        }
      }
      refreshQuote();
      return;
    }
    const name = el.name;
    if (name && name in draft) {
      if (name === "currency") {
        const before = currencyCode(draft.currency),
          after = currencyCode(el.value);
        if (
          before !== after &&
          draft.lines.some((l) => num(l.cost) > 0 || num(l.price) > 0) &&
          !confirm(
            "Changing " +
              before +
              " to " +
              after +
              " does not convert existing amounts. Continue and review your prices?",
          )
        ) {
          el.value = before;
          return;
        }
        draft.currency = after;
        refreshQuote();
        return;
      }
      draft[name] = ["discount", "tax"].includes(name)
        ? pct(el.value)
        : el.value;
      if (name === "projectId" && el.value) {
        const p = find("projects", el.value);
        if (!draft.lines.some((l) => num(l.cost) > 0 || num(l.price) > 0)) {
          draft.currency = currencyCode(p.currency);
          const currencyField = $("#f-currency");
          if (currencyField) currencyField.value = draft.currency;
        }
        draft.branchId = branchOf(p);
        draft.salesperson = p.salesperson || draft.salesperson;
        $("#f-branchId").value = draft.branchId;
        $("#f-salesperson").value = draft.salesperson;
        draft.projectName = p.name;
        draft.client =
          p.client ||
          find("contacts", p.contactId)?.company ||
          find("contacts", p.contactId)?.name ||
          "";
        draft.clientAddress = p.location || "";
        ["projectName", "client", "clientAddress"].forEach((k) => {
          const f = $("#f-" + k);
          if (f) f.value = draft[k];
        });
      }
      refreshQuote();
    }
  }
  function quoteValid() {
    let f = $("#quote-form");
    if (f && !f.reportValidity()) return false;
    if (
      !draft.lines.length ||
      draft.lines.some((l) => !l.name.trim() || num(l.qty) <= 0)
    ) {
      showToast("Add at least one named supply item and positive quantity.");
      return false;
    }
    if (draft.validUntil < draft.date) {
      showToast("Validity date must not precede the issue date.");
      return false;
    }
    if (S.quotes.some((q) => q.id !== draft.id && q.code === draft.code)) {
      showToast("This reference number is already in use.");
      return false;
    }
    return true;
  }
  function customerProject(q) {
    return find("projects", q.projectId)?.name || q.projectName || "—";
  }

  function paper(q) {
    const t = totals(q);
    return (
      '<article class="quote-paper"><div class="paper-brand">' +
      logoWordmark() +
      "<aside><strong>" +
      esc(q.kind.toUpperCase()) +
      "</strong><small>" +
      esc(q.code) +
      '</small></aside></div><div class="paper-info"><div><b>Prepared for</b>' +
      esc(q.client || "—") +
      "</div><div><b>Project</b>" +
      esc(customerProject(q)) +
      "</div><div><b>Business branch</b>" +
      esc(branchName(branchOf(q))) +
      "</div><div><b>Project location</b>" +
      esc(q.clientAddress || "—") +
      "</div><div><b>Issue date / valid until</b>" +
      fmt(q.date) +
      " / " +
      fmt(q.validUntil) +
      '</div></div><div class="table-wrap"><table class="paper-table"><thead><tr><th>Material / supply specification</th><th>Unit</th><th>Quantity</th><th>Unit price</th><th>Disc.</th><th>Amount</th></tr></thead><tbody>' +
      lines(q)
        .map(
          (l) =>
            "<tr><td><b>" +
            esc(l.name) +
            "</b><small>" +
            esc([l.category, l.brand, l.spec].filter(Boolean).join(" · ")) +
            "</small></td><td>" +
            esc(l.unit) +
            "</td><td>" +
            qtyfmt(l.qty) +
            "</td><td>" +
            money(l.price, q.currency) +
            "</td><td>" +
            pct(l.discount) +
            "%</td><td>" +
            money(l.net, q.currency) +
            "</td></tr>",
        )
        .join("") +
      '</tbody></table></div><div class="paper-summary"><div class="amount-row"><span>Subtotal after item discounts</span><b>' +
      money(t.subtotal, q.currency) +
      '</b></div><div class="amount-row"><span>Overall discount (' +
      pct(q.discount) +
      "%)</span><b>− " +
      money(t.discount, q.currency) +
      '</b></div><div class="amount-row"><span>Net before tax</span><b>' +
      money(t.net, q.currency) +
      '</b></div><div class="amount-row"><span>Tax (' +
      pct(q.tax) +
      "%)</span><b>" +
      money(t.tax, q.currency) +
      '</b></div><div class="amount-row total"><span>Total (' +
      esc(currencyCode(q.currency)) +
      ")</span><b>" +
      money(t.total, q.currency) +
      '</b></div></div><div class="paper-terms"><b>Payment terms</b>' +
      esc(q.terms || "To be agreed") +
      (q.notes
        ? "<b>Notes / inclusions &amp; exclusions</b>" + esc(q.notes)
        : "") +
      "<b>Quotation validity</b>Valid until " +
      fmt(q.validUntil) +
      '.</div><div class="paper-footer">TILES &amp; MORE Construction Materials Trading · All amounts in ' +
      esc(currencyCode(q.currency)) +
      "</div></article>"
    );
  }
  function summaryText(q) {
    const t = totals(q);
    return [
      "TILES & MORE CONSTRUCTION MATERIALS TRADING",
      "Showroom office",
      "",
      q.kind.toUpperCase() + " " + q.code,
      "Prepared for: " + q.client,
      "Project: " + customerProject(q),
      "Location: " + (q.clientAddress || "—"),
      "Issue date: " + fmt(q.date),
      "Valid until: " + fmt(q.validUntil),
      "Currency: " + currencyCode(q.currency),
      "",
      "ESTIMATES / SUPPLY ITEMS",
      ...lines(q).map(
        (l) =>
          "- " +
          l.name +
          " | " +
          [l.category, l.brand, l.spec].filter(Boolean).join(" · ") +
          " | " +
          qtyfmt(l.qty) +
          " " +
          l.unit +
          " @ " +
          money(l.price, q.currency) +
          " | " +
          pct(l.discount) +
          "% discount | " +
          money(l.net, q.currency),
      ),
      "",
      "Subtotal: " + money(t.subtotal, q.currency),
      "Overall discount: " + money(t.discount, q.currency),
      "Net before tax: " + money(t.net, q.currency),
      "Tax (" + pct(q.tax) + "%): " + money(t.tax, q.currency),
      "TOTAL " + currencyCode(q.currency) + ": " + money(t.total, q.currency),
      "",
      "Payment terms: " + q.terms,
      "Notes: " + q.notes,
    ].join("\n");
  }
  let currentSummary = null,
    returnDraft = null;
  function summary(q, fromDraft = false) {
    currentSummary = structuredClone(q);
    returnDraft = fromDraft ? { draft: structuredClone(draft), editing } : null;
    modalType = "summary";
    openModal(
      q.kind + " summary",
      "Customer-facing document · no internal costs or margins",
      paper(q),
      btn(
        fromDraft ? "back-quote" : "close-modal",
        fromDraft ? "Back to editor" : "Close",
        "outline",
      ) +
        btn("copy-summary", "Copy summary", "outline") +
        btn("print-summary", "Print / Save PDF"),
      true,
    );
  }

  async function handle(a, el) {
    const id = el.dataset.id;
    switch (a) {
      case "refresh-source": {
        const picker = $("#f-sourceId");
        if (
          !picker?.value ||
          !confirm("Reload matching details from the linked record?")
        )
          break;
        const reply = await fetch("/api/project-sales", {
          cache: "no-store",
          signal,
        });
        if (!reply.ok) throw Error("Unable to refresh this link.");
        const updated = await reply.json();
        if (!picker.isConnected) break;
        sources = updated.sources;
        if (!sources[modalType]?.some((x) => x.id === picker.value))
          throw Error("Source record is unavailable.");
        picker.dispatchEvent(new Event("change", { bubbles: true }));
        showToast("Details refreshed. Review and save your changes.");
        break;
      }
      case "jump":
        goto(el.dataset.page);
        break;
      case "reload":
        location.reload();
        break;
      case "new-contact":
        record("contacts");
        break;
      case "new-project":
        record("projects");
        break;
      case "new-product":
        record("products");
        break;
      case "new-followup":
        record("followups");
        break;
      case "new-quote":
        quoteForm();
        break;
      case "new-estimate":
        quoteForm(null, "Estimate");
        break;
      case "quote-project":
        quoteForm(null, "Quotation", id);
        break;
      case "edit":
        if (el.dataset.type === "quotes") quoteForm(id);
        else record(el.dataset.type, id);
        break;
      case "toggle-board":
        board = !board;
        render();
        break;
      case "summary":
        summary(find("quotes", id));
        break;
      case "close-modal":
        if (modalType === "erp-doc-summary" && docBack) {
          await erpHandle("doc-back", el);
          break;
        }
        if (modalType === "po-summary" && poReturn) {
          await operationsHandle("po-back", el);
          break;
        }
        if (modalType === "summary" && returnDraft) {
          const r = returnDraft;
          draft = r.draft;
          editing = r.editing;
          modalType = "quote";
          returnDraft = null;
          renderQuoteForm();
        } else closeModal();
        break;
      case "save-record": {
        let form = $("#record-form");
        if (!form.reportValidity()) break;
        let d = Object.fromEntries(new FormData(form));
        if (
          d.sourceId &&
          S[modalType].some(
            (r) =>
              r.id !== editing &&
              r.sourceId === d.sourceId &&
              branchOf(r) === d.branchId,
          )
        ) {
          showToast("Already linked in this branch. Edit the existing record.");
          break;
        }
        d.id = editing || uid();
        if ((modalType === "projects" || modalType === "products") && editing) {
          const old = find(modalType, editing);
          if (
            currencyCode(old.currency) !== currencyCode(d.currency) &&
            (num(old.value) || num(old.cost) || num(old.price)) &&
            !confirm(
              "Changing currency does not convert existing amounts. Continue and review the numbers?",
            )
          )
            break;
        }
        if (modalType === "followups") d.done = !!form.elements.done.checked;
        if (modalType === "products") {
          d.cost = num(d.cost);
          d.price = num(d.price);
          d.reorderLevel = num(d.reorderLevel);
          const old = find("products", d.id);
          if (
            old &&
            S.stockMoves.some((m) => m.productId === d.id) &&
            (d.unit !== old.unit || branchOf(old) !== d.branchId)
          ) {
            showToast(
              "Product has inventory history. Create a new catalog item instead of changing its unit or branch.",
            );
            break;
          }
        }
        if (modalType === "projects") d.value = num(d.value);
        if (await commit(upsert(modalType, d), "Record saved")) {
          closeModal();
          render();
        }
        break;
      }
      case "delete-record": {
        const type = modalType === "quote" ? "quotes" : modalType,
          id2 = editing;
        if (!id2 || !confirm("Delete this record? This cannot be undone."))
          break;
        if (
          type === "products" &&
          (S.stockMoves.some((m) => m.productId === id2) ||
            S.importCostings.some((c) => c.productId === id2))
        ) {
          showToast(
            "Unlink product from costing and inventory history before deleting.",
          );
          break;
        }
        if (
          (type === "projects" &&
            S.followups.some((x) => x.projectId === id2)) ||
          (type === "contacts" &&
            S.followups.some((x) => x.contactId === id2)) ||
          (type === "quotes" && S.quotes.some((x) => x.estimateId === id2))
        ) {
          showToast(
            "Unlink follow-ups or converted quotations before deleting.",
          );
          break;
        }
        if (
          type === "quotes" &&
          (S.customerOrders.some((x) => x.quoteId === id2) ||
            S.invoices.some((x) => x.quoteId === id2) ||
            S.deliveries.some((x) => x.quoteId === id2) ||
            S.purchaseOrders.some((p) => p.quoteId === id2) ||
            S.accountEntries.some((e) => e.linked === "q:" + id2))
        ) {
          showToast(
            "Unlink this quotation from purchase orders and accounting entries before deleting.",
          );
          break;
        }
        if (
          type === "projects" &&
          (S.quotes.some((q) => q.projectId === id2) ||
            S.purchaseOrders.some((p) => p.projectId === id2) ||
            S.customerOrders.some((p) => p.projectId === id2) ||
            S.invoices.some((p) => p.projectId === id2) ||
            S.deliveries.some((p) => p.projectId === id2) ||
            S.accountEntries.some((p) => p.projectId === id2))
        ) {
          showToast("Unlink the project from its quotations before deleting.");
          break;
        }
        if (
          type === "contacts" &&
          S.projects.some((p) =>
            [
              p.contactId,
              p.architectId,
              p.designerId,
              p.contractorId,
              p.developerId,
            ].includes(id2),
          )
        ) {
          showToast("Unlink contact from projects before deleting.");
          break;
        }
        if (
          await commit(
            { ...S, [type]: S[type].filter((x) => x.id !== id2) },
            "Deleted",
          )
        ) {
          closeModal();
          render();
        }
        break;
      }
      case "complete": {
        const f = find("followups", id);
        if (
          await commit(
            upsert("followups", { ...f, done: !f.done }),
            f.done ? "Follow-up reopened" : "Follow-up completed",
          )
        )
          render();
        break;
      }

      case "add-line":
        draft.lines.push(blankLine());
        paint($("#line-rows"), lineRows());
        refreshQuote();
        break;
      case "add-product-line": {
        const p = find("products", $("#product-add").value);
        if (!p) {
          showToast("Select a saved product first.");
          break;
        }
        if (currencyCode(p.currency) !== currencyCode(draft.currency)) {
          showToast(
            "Product is priced in " +
              currencyCode(p.currency) +
              ". Select a product priced in " +
              currencyCode(draft.currency) +
              " or add a blank item and enter prices manually.",
          );
          break;
        }
        const l = {
          ...blankLine(),
          productId: p.id,
          name: p.name,
          category: p.category,
          brand: p.brand,
          spec: p.spec,
          unit: p.unit,
          cost: num(p.cost),
          price: num(p.price),
        };
        if (draft.lines.length === 1 && !draft.lines[0].name) draft.lines = [l];
        else draft.lines.push(l);
        paint($("#line-rows"), lineRows());
        refreshQuote();
        break;
      }
      case "remove-line":
        draft.lines.splice(+el.dataset.row, 1);
        paint($("#line-rows"), lineRows());
        refreshQuote();
        break;
      case "save-quote":
        if (
          quoteValid() &&
          (await commit(
            upsert("quotes", structuredClone(draft)),
            draft.kind + " saved",
          ))
        ) {
          let dest = draft.kind === "Estimate" ? "Estimates" : "Quotations";
          closeModal();
          goto(dest);
        }
        break;
      case "preview-draft":
        if (quoteValid()) summary(draft, true);
        break;
      case "back-quote": {
        const r = returnDraft;
        draft = r.draft;
        editing = r.editing;
        modalType = "quote";
        returnDraft = null;
        renderQuoteForm();
        break;
      }
      case "convert": {
        if (!quoteValid()) break;
        const prior = S.quotes.find((q) => q.estimateId === draft.id);
        if (
          prior &&
          !confirm(
            "Already converted to " +
              prior.code +
              ". Create another quotation?",
          )
        )
          break;
        draft = {
          ...structuredClone(draft),
          estimateId: editing || "",
          id: uid(),
          kind: "Quotation",
          code: nextCode("Quotation"),
          status: "Draft",
          date: today(),
          validUntil: addDays(30),
        };
        editing = null;
        renderQuoteForm();
        showToast("Quotation created from estimate. Save to retain it.");
        break;
      }
      case "copy-summary": {
        try {
          await navigator.clipboard.writeText(summaryText(currentSummary));
          showToast("Quotation summary copied");
        } catch {
          const n = document.createElement("textarea");
          n.value = summaryText(currentSummary);
          document.body.appendChild(n);
          n.select();
          const ok = document.execCommand("copy");
          n.remove();
          showToast(
            ok
              ? "Quotation summary copied"
              : "Copy unavailable; use Print / Save PDF",
          );
        }
        break;
      }
      case "print-summary":
        paint($("#print-area"), paper(currentSummary));
        window.print();
        break;
      default:
        await operationsHandle(a, el);
        break;
    }
  }
  listen("click", (e) => {
    const el = e.target.closest("button");
    if (!el) return;
    if (el.closest("form")) e.preventDefault();
    if (el.dataset.filter !== undefined) {
      filter = el.dataset.filter;
      render();
      return;
    }
    if (el.dataset.action) {
      e.preventDefault();
      handle(el.dataset.action, el).catch((e) => showToast(e.message));
    }
  });
  listen("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "record-form") handle("save-record", e.target);
    else if (e.target.id === "quote-form") handle("save-quote", e.target);
  });
  listen("input", (e) => {
    if (e.target.id === "search") {
      const start = e.target.selectionStart;
      search = e.target.value;
      render();
      const s = $("#search");
      s.focus();
      try {
        s.setSelectionRange(start, start);
      } catch {}
    } else quoteChange(e);
  });
  listen("change", quoteChange);
  listen("keydown", (e) => {
    if (e.key === "Escape" && !$("#modal").hidden)
      handle("close-modal", $("#modal"));
  });

  const poStatuses = [
    "Draft",
    "Issued",
    "Acknowledged",
    "Partially delivered",
    "Delivered",
    "Cancelled",
  ];
  const accountingTypes = [
    "Sales invoice",
    "Customer receipt",
    "Supplier bill",
    "Supplier payment",
    "Cost of goods sold",
    "Operating expense (paid)",
    "Other cash inflow",
    "Other cash outflow",
  ];
  const reportState = {
    "Sales report": {
      currency: "PHP",
      start: today().slice(0, 4) + "-01-01",
      end: today(),
    },
    "Accounting report": {
      currency: "PHP",
      start: today().slice(0, 4) + "-01-01",
      end: today(),
    },
  };
  let poDraft = null,
    poEditing = null,
    poPrint = null,
    poReturn = null,
    accountEditing = null,
    forecastCurrency = "PHP",
    forecastDraft = null;
  const sum = (a, f) => round(a.reduce((s, x) => s + (Number(f(x)) || 0), 0)),
    inPeriod = (d, r) => !!d && d >= r.start && d <= r.end,
    sameCurrency = (x, c) => currencyCode(x.currency) === currencyCode(c);
  const poValue = (p) =>
    totals({ ...p, lines: (p.lines || []).map((l) => ({ ...l, cost: 0 })) });
  function poCode() {
    const y = today().slice(0, 4);
    let i = 1;
    while (
      S.purchaseOrders.some(
        (p) => p.code === "PO-" + y + "-" + String(i).padStart(3, "0"),
      )
    )
      i++;
    return "PO-" + y + "-" + String(i).padStart(3, "0");
  }
  function poLine() {
    return {
      id: uid(),
      name: "",
      spec: "",
      unit: "sqm",
      qty: 1,
      price: 0,
      discount: 0,
    };
  }
  function poNew(qid = "") {
    const q = find("quotes", qid);
    return {
      id: uid(),
      code: poCode(),
      branchId: q ? branchOf(q) : branchIdForNew(),
      supplierId: "",
      currency: q ? currencyCode(q.currency) : branchCurrency(branchIdForNew()),
      quoteId: qid,
      projectId: q?.projectId || "",
      projectName: q ? customerProject(q) : "",
      supplier: "",
      supplierEmail: "",
      customerPO: "",
      supplierRef: "",
      date: today(),
      deliveryDate: addDays(30),
      deliveryAddress: q?.clientAddress || "",
      status: "Draft",
      terms: "To be agreed",
      discount: 0,
      tax: 0,
      notes: "",
      lines: q
        ? q.lines.map((l) => ({
            ...poLine(),
            name: l.name,
            spec: [l.brand, l.spec].filter(Boolean).join(" · "),
            unit: l.unit,
            qty: l.qty,
            price: num(l.cost),
          }))
        : [poLine()],
    };
  }
  function purchaseOrders() {
    let list = scope(S.purchaseOrders).filter(
      (p) =>
        (filter === "All" || p.status === filter) &&
        match(
          p.code,
          p.supplier,
          p.projectName,
          p.customerPO,
          p.supplierRef,
          p.notes,
          p.lines.map((l) => l.name).join(" "),
        ),
    );
    return (
      head(
        "Purchase orders",
        "Prepare and track supplier purchase orders for accepted project quotations and direct supply.",
        "new-po",
        "+ New purchase order",
      ) +
      '<div class="tabs">' +
      ["All", ...poStatuses].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search purchase orders, suppliers, projects…") +
      cardList(
        list,
        [
          "Purchase order / project",
          "Supplier",
          "Order date",
          "Expected delivery",
          "Status",
          "Order total",
          "",
        ],
        (p) =>
          row(
            name(p.code, p.projectName),
            name(p.supplier, p.supplierRef),
            fmt(p.date),
            fmt(p.deliveryDate),
            tag(p.status),
            "<b>" + money(poValue(p).total, p.currency) + "</b>",
            btn(
              "edit-po",
              "Edit",
              "outline small",
              'data-id="' + esc(p.id) + '"',
            ) +
              " " +
              btn(
                "preview-po",
                "Summary",
                "outline small",
                'data-id="' + esc(p.id) + '"',
              ),
          ),
        "Create a supplier purchase order manually or import supply items from an accepted quotation.",
        "new-po",
        "Create purchase order",
      ) +
      "</div>"
    );
  }
  function openPO(id = null, qid = "") {
    poEditing = id;
    poDraft = id ? structuredClone(find("purchaseOrders", id)) : poNew(qid);
    poDraft.currency = currencyCode(poDraft.currency);
    poDraft.branchId = branchOf(poDraft);
    poDraft.supplierId = poDraft.supplierId || "";
    modalType = "po";
    renderPO();
  }
  function poRowHTML() {
    return poDraft.lines
      .map((l, i) => {
        const a = round(
          num(l.qty) * num(l.price) * (1 - pct(l.discount) / 100),
        );
        const input = (k, t, extra = "") =>
          '<input aria-label="' +
          esc(k) +
          " item " +
          (i + 1) +
          '" data-po-row="' +
          i +
          '" data-po-key="' +
          k +
          '" type="' +
          t +
          '" value="' +
          esc(l[k]) +
          '" ' +
          extra +
          ">";
        return (
          '<tr><td class="desc">' +
          input("name", "text", 'required placeholder="Material / item"') +
          input("spec", "text", 'placeholder="Brand, code, size, finish"') +
          '</td><td><select aria-label="Unit item ' +
          (i + 1) +
          '" data-po-row="' +
          i +
          '" data-po-key="unit">' +
          opt(units, l.unit) +
          "</select></td><td>" +
          input("qty", "number", 'min="0.0001" step="0.0001" required') +
          "</td><td>" +
          input("price", "number", 'min="0" step="0.01" required') +
          "</td><td>" +
          input("discount", "number", 'min="0" max="100" step="0.1"') +
          '</td><td><b id="po-net-' +
          i +
          '">' +
          money(a, poDraft.currency) +
          '</b></td><td><button type="button" class="icon danger" data-action="po-remove-line" data-row="' +
          i +
          '" aria-label="Remove item">×</button></td></tr>'
        );
      })
      .join("");
  }
  function poTotalsHTML(p) {
    const t = poValue(p);
    return (
      '<div class="amount-row"><span>Gross supply value</span><b>' +
      money(t.gross, p.currency) +
      '</b></div><div class="amount-row"><span>Item discounts</span><b>− ' +
      money(t.lineDiscount, p.currency) +
      '</b></div><div class="amount-row"><span>Order discount</span><b>− ' +
      money(t.discount, p.currency) +
      '</b></div><div class="amount-row"><span>Net before tax</span><b>' +
      money(t.net, p.currency) +
      '</b></div><div class="amount-row"><span>Tax (' +
      pct(p.tax) +
      "%)</span><b>" +
      money(t.tax, p.currency) +
      '</b></div><div class="amount-row total"><span>Total</span><b>' +
      money(t.total, p.currency) +
      "</b></div>"
    );
  }
  function renderPO() {
    const p = poDraft,
      accepted = scope(S.quotes).filter(
        (q) => q.kind === "Quotation" && q.status === "Accepted",
      ),
      qopts = [
        ["", "No linked quotation"],
        ...accepted.map((q) => [
          q.id,
          q.code +
            " · " +
            customerProject(q) +
            " · " +
            currencyCode(q.currency),
        ]),
      ];
    if (p.quoteId && !accepted.some((q) => q.id === p.quoteId)) {
      const q = find("quotes", p.quoteId);
      if (q)
        qopts.push([
          q.id,
          q.code + " · " + customerProject(q) + " (not accepted)",
        ]);
    }
    const catopts = [
      ["", "Choose a saved product…"],
      ...scope(S.products).map((x) => [
        x.id,
        "[" + currencyCode(x.currency) + "] " + x.name,
      ]),
    ];
    openModal(
      poEditing ? "Edit purchase order" : "New purchase order",
      "Supplier-facing supply document. Purchase prices are separate from selling prices.",
      '<form id="po-form"><div class="form-grid">' +
        field(
          "code",
          "Purchase order number",
          p.code,
          "text",
          false,
          "required",
        ) +
        select("status", "Order status", p.status, poStatuses) +
        branchSelect(p.branchId) +
        select(
          "supplierId",
          "Saved supplier",
          p.supplierId,
          supplierOptions(),
        ) +
        select("currency", "Purchase currency", p.currency, currencyOptions) +
        select("quoteId", "Linked sales quotation", p.quoteId, qopts) +
        select("projectId", "Project", p.projectId, projectOptions()) +
        field("projectName", "Project name", p.projectName) +
        field(
          "supplier",
          "Supplier / company",
          p.supplier,
          "text",
          false,
          "required",
        ) +
        field("supplierEmail", "Supplier email", p.supplierEmail, "email") +
        field("customerPO", "Customer PO / order reference", p.customerPO) +
        field("supplierRef", "Supplier quotation / reference", p.supplierRef) +
        field("date", "Order date", p.date, "date", false, "required") +
        field(
          "deliveryDate",
          "Required delivery date",
          p.deliveryDate,
          "date",
        ) +
        field(
          "deliveryAddress",
          "Delivery address",
          p.deliveryAddress,
          "textarea",
          true,
        ) +
        field("terms", "Payment terms", p.terms, "text", true, "required") +
        '</div><div class="section-caption">Purchase order supply items<div class="actions">' +
        btn(
          "po-import-quote",
          "Import linked quotation cost items",
          "outline small",
        ) +
        btn("po-add-line", "+ Blank item", "outline small") +
        '</div></div><div class="toolbar" style="padding:0 0 10px;border:0"><select id="po-product" style="max-width:410px" aria-label="Select catalog product">' +
        opt(catopts, "") +
        "</select>" +
        btn("po-add-product", "Add selected product cost", "outline small") +
        '</div><div class="line-table po-lines"><table><thead><tr><th>Supply item / specification</th><th>Unit</th><th>Quantity</th><th>Purchase unit price (<span class="po-currency">' +
        esc(p.currency) +
        '</span>)</th><th>Discount %</th><th>Amount</th><th></th></tr></thead><tbody id="po-lines">' +
        poRowHTML() +
        '</tbody></table></div><p class="help">Import uses the quotation’s recorded internal unit costs, not customer prices. Verify supplier rates and quantities before issuing.</p><div class="section-caption">Commercial terms</div><div class="quote-grid"><div class="form-grid">' +
        field(
          "discount",
          "Overall PO discount (%)",
          p.discount,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field(
          "tax",
          "Tax / VAT (%)",
          p.tax,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field(
          "notes",
          "Delivery instructions / notes",
          p.notes,
          "textarea",
          true,
        ) +
        '</div><div id="po-totals" class="quote-totals">' +
        poTotalsHTML(p) +
        "</div></div></form>",
      (poEditing
        ? '<div class="left">' +
          btn("delete-po", "Delete", "ghost danger") +
          "</div>"
        : "") +
        btn("po-preview-draft", "Preview purchase order", "outline") +
        btn("save-po", "Save purchase order"),
      true,
    );
  }
  function refreshPO() {
    root
      .querySelectorAll(".po-currency")
      .forEach((e) => (e.textContent = poDraft.currency));
    poDraft.lines.forEach((l, i) => {
      const x = $("#po-net-" + i);
      if (x)
        x.textContent = money(
          round(num(l.qty) * num(l.price) * (1 - pct(l.discount) / 100)),
          poDraft.currency,
        );
    });
    paint($("#po-totals"), poTotalsHTML(poDraft));
  }
  function poChange(e) {
    if (modalType !== "po" || !poDraft || !e.target.closest("#po-form")) return;
    const el = e.target;
    if (el.dataset.poRow !== undefined) {
      const l = poDraft.lines[+el.dataset.poRow],
        k = el.dataset.poKey;
      l[k] = ["qty", "price", "discount"].includes(k)
        ? num(el.value)
        : el.value;
      refreshPO();
      return;
    }
    const k = el.name;
    if (!(k in poDraft)) return;
    if (k === "currency") {
      const old = poDraft.currency,
        newC = currencyCode(el.value);
      if (
        old !== newC &&
        poDraft.lines.some((l) => num(l.price) > 0) &&
        !confirm(
          "Changing currency does not convert prices. Continue and verify all rates?",
        )
      ) {
        el.value = old;
        return;
      }
    }
    poDraft[k] = ["discount", "tax"].includes(k) ? pct(el.value) : el.value;
    if (k === "supplierId" && el.value) {
      const sup = find("suppliers", el.value);
      if (sup) {
        poDraft.supplier = sup.name;
        poDraft.supplierEmail = sup.email || "";
        if (sup.terms) poDraft.terms = sup.terms;
        ["supplier", "supplierEmail", "terms"].forEach((k) => {
          const f = $("#f-" + k);
          if (f) f.value = poDraft[k];
        });
      }
    }
    if (k === "projectId" && el.value) {
      const p = find("projects", el.value);
      if (p) {
        poDraft.projectName = p.name;
        poDraft.branchId = branchOf(p);
        $("#f-projectName").value = p.name;
        $("#f-branchId").value = poDraft.branchId;
      }
    }
    refreshPO();
  }
  function poValid() {
    if (!$("#po-form").reportValidity()) return false;
    if (poDraft.deliveryDate && poDraft.deliveryDate < poDraft.date) {
      showToast("Required delivery cannot precede order date.");
      return false;
    }
    if (
      !poDraft.lines.length ||
      poDraft.lines.some((l) => !l.name.trim() || num(l.qty) <= 0)
    ) {
      showToast("Add at least one named supply item and positive quantity.");
      return false;
    }
    if (
      S.purchaseOrders.some(
        (p) => p.id !== poDraft.id && p.code === poDraft.code,
      )
    ) {
      showToast("The purchase order number is already used.");
      return false;
    }
    return true;
  }
  function poPaper(p) {
    return (
      '<article class="quote-paper"><div class="paper-brand">' +
      logoWordmark() +
      "<aside><strong>PURCHASE ORDER</strong><small>" +
      esc(p.code) +
      '</small></aside></div><div class="paper-info"><div><b>Supplier</b>' +
      esc(p.supplier) +
      "<br>" +
      esc(p.supplierEmail || "") +
      "</div><div><b>Project</b>" +
      esc(p.projectName || projectName(p.projectId)) +
      "</div><div><b>Business branch</b>" +
      esc(branchName(branchOf(p))) +
      "</div><div><b>Order date / expected delivery</b>" +
      fmt(p.date) +
      " / " +
      fmt(p.deliveryDate) +
      "</div><div><b>Order / supplier reference</b>" +
      esc([p.customerPO, p.supplierRef].filter(Boolean).join(" / ") || "—") +
      "</div><div><b>Delivery address</b>" +
      esc(p.deliveryAddress || "—") +
      "</div><div><b>Currency</b>" +
      esc(currencyCode(p.currency)) +
      '</div></div><div class="table-wrap">' +
      table(
        [
          "Material / specification",
          "Unit",
          "Quantity",
          "Unit price",
          "Disc.",
          "Amount",
        ],
        p.lines.map((l) =>
          row(
            name(l.name, l.spec),
            esc(l.unit),
            qtyfmt(l.qty),
            money(l.price, p.currency),
            pct(l.discount) + "%",
            money(
              round(num(l.qty) * num(l.price) * (1 - pct(l.discount) / 100)),
              p.currency,
            ),
          ),
        ),
      ) +
      '</div><div class="paper-summary">' +
      poTotalsHTML(p) +
      '</div><div class="paper-terms"><b>Payment terms</b>' +
      esc(p.terms) +
      (p.notes ? "<b>Delivery instructions / notes</b>" + esc(p.notes) : "") +
      '</div><div class="paper-footer">TILES &amp; MORE Construction Materials Trading · All amounts in ' +
      esc(currencyCode(p.currency)) +
      "</div></article>"
    );
  }
  function previewPO(p, fromDraft = false) {
    poPrint = structuredClone(p);
    poReturn = fromDraft
      ? { draft: structuredClone(poDraft), editing: poEditing }
      : null;
    modalType = "po-summary";
    openModal(
      "Purchase order summary",
      "Supplier-facing purchase order",
      poPaper(p),
      btn(
        fromDraft ? "po-back" : "close-modal",
        fromDraft ? "Back to editor" : "Close",
        "outline",
      ) +
        btn("po-copy", "Copy summary", "outline") +
        btn("po-print", "Print / Save PDF"),
      true,
    );
  }
  function poText(p) {
    let t = poValue(p);
    return [
      "TILES & MORE CONSTRUCTION MATERIALS TRADING",
      "Showroom office",
      "PURCHASE ORDER " + p.code,
      "Supplier: " + p.supplier,
      "Project: " + p.projectName,
      "Date: " + fmt(p.date),
      "Delivery date: " + fmt(p.deliveryDate),
      "Address: " + p.deliveryAddress,
      "Currency: " + p.currency,
      "",
      ...p.lines.map(
        (l) =>
          l.name +
          " | " +
          l.spec +
          " | " +
          qtyfmt(l.qty) +
          " " +
          l.unit +
          " @ " +
          money(l.price, p.currency) +
          " | " +
          pct(l.discount) +
          "% discount",
      ),
      "",
      "Net before tax: " + money(t.net, p.currency),
      "Tax: " + money(t.tax, p.currency),
      "TOTAL: " + money(t.total, p.currency),
      "Payment terms: " + p.terms,
      "Notes: " + p.notes,
    ].join("\n");
  }
  function reportFilters(r) {
    return (
      '<div class="report-controls"><div class="field"><label for="report-currency">Report currency</label><select id="report-currency">' +
      opt(currencyOptions, r.currency) +
      '</select></div><div class="field"><label for="report-start">From</label><input type="date" id="report-start" value="' +
      esc(r.start) +
      '"></div><div class="field"><label for="report-end">To</label><input type="date" id="report-end" value="' +
      esc(r.end) +
      '"></div><div class="actions">' +
      btn("report-csv", "Export CSV", "outline") +
      btn("report-print", "Print / Save PDF", "outline") +
      "</div></div>"
    );
  }
  function reportTop(title, r, sub) {
    return (
      '<div class="report-heading"><div>' +
      logoMarkup("report-logo") +
      '<p class="eyebrow">TILES &amp; MORE · Showroom office</p><h2>' +
      esc(title) +
      "</h2><p>" +
      esc(sub) +
      '</p></div><div class="report-period">' +
      esc(r.currency) +
      "<br>" +
      esc(
        r.branch === "all" || !r.branch
          ? "All branches"
          : branchName(r.branch === "unassigned" ? "" : r.branch),
      ) +
      "<br>" +
      fmt(r.start) +
      " – " +
      fmt(r.end) +
      "</div></div>"
    );
  }
  function chartBars(label, entries, currency) {
    const max = Math.max(1, ...entries.map((e) => Math.abs(e[1])));
    return card(
      label,
      "Amounts in " + currency,
      '<div class="card-body">' +
        (entries.length
          ? entries
              .map(
                ([x, v]) =>
                  '<div class="report-bar"><span>' +
                  esc(x) +
                  '</span><div class="track"><span style="width:' +
                  Math.min(100, (Math.abs(v) / max) * 100) +
                  "%;background:" +
                  (v < 0 ? "#a82739" : "#37695c") +
                  '"></span></div><b>' +
                  money(v, currency) +
                  "</b></div>",
              )
              .join("")
          : empty(
              "No data for this period",
              "Add records or change the report criteria.",
            )) +
        "</div>",
    );
  }
  function reportAmount(label, value, currency, sub = "") {
    return stat(label, money(value, currency), sub, "¤");
  }
  function downloadCsv(filename, rows) {
    const encode = (v) => {
      if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
      let t = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
      return '"' + t.replaceAll('"', '""') + '"';
    };
    const blob = new Blob(
        ["\uFEFF" + rows.map((r) => r.map(encode).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8" },
      ),
      a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    showToast("CSV exported");
  }

  function salesData(r, data = S) {
    const records = scope(data.quotes, r.branch || "all").filter(
      (q) =>
        q.kind === "Quotation" &&
        inPeriod(q.date, r) &&
        sameCurrency(q, r.currency),
    );
    const active = records.filter((q) =>
        ["Draft", "Submitted", "Under review"].includes(quoteStatus(q)),
      ),
      awards = records.filter((q) => q.status === "Accepted"),
      lost = records.filter((q) => q.status === "Rejected");
    const categoriesMap = {};
    for (const q of awards) {
      let t = totals(q),
        ls = lines(q),
        left = t.net;
      ls.forEach((l, i) => {
        const net =
          i === ls.length - 1
            ? left
            : round(l.net * (1 - pct(q.discount) / 100));
        left = round(left - net);
        const k = l.category || "Other construction materials";
        const x = categoriesMap[k] || { category: k, net: 0, cost: 0 };
        x.net = round(x.net + net);
        x.cost = round(x.cost + l.costTotal);
        categoriesMap[k] = x;
      });
    }
    const statusMap = {};
    for (const q of records) {
      const k = quoteStatus(q),
        x = statusMap[k] || { status: k, count: 0, net: 0 };
      x.count++;
      x.net = round(x.net + totals(q).net);
      statusMap[k] = x;
    }
    const monthly = {};
    for (const q of awards) {
      const k = q.date.slice(0, 7);
      monthly[k] = round((monthly[k] || 0) + totals(q).net);
    }
    const invoices = scope(data.accountEntries, r.branch || "all").filter(
      (e) =>
        sameCurrency(e, r.currency) &&
        inPeriod(e.date, r) &&
        e.type === "Sales invoice",
    );
    return {
      records,
      awards,
      active,
      lost,
      awardNet: sum(awards, (q) => totals(q).net),
      openNet: sum(active, (q) => totals(q).net),
      quotedNet: sum(
        records.filter((q) => q.status !== "Cancelled"),
        (q) => totals(q).net,
      ),
      awardCost: sum(awards, (q) => totals(q).cost),
      invoiceNet: sum(invoices, (e) => e.amount),
      winRate:
        awards.length + lost.length
          ? (awards.length / (awards.length + lost.length)) * 100
          : 0,
      categoryRows: Object.values(categoriesMap).sort((a, b) => b.net - a.net),
      statusRows: Object.values(statusMap),
      monthRows: Object.entries(monthly).sort(),
    };
  }
  function salesReportBody(r, print = false) {
    const d = salesData(r),
      c = r.currency,
      cardStats =
        '<div class="stats report-stats">' +
        reportAmount(
          "Awarded quotations",
          d.awardNet,
          c,
          d.awards.length + " accepted · before tax",
        ) +
        reportAmount(
          "Open quotation value",
          d.openNet,
          c,
          d.active.length + " open · before tax",
        ) +
        stat(
          "Win rate",
          d.winRate.toFixed(1) + "%",
          d.awards.length +
            " accepted / " +
            (d.awards.length + d.lost.length) +
            " decided",
          "%",
        ) +
        reportAmount(
          "Invoiced sales",
          d.invoiceNet,
          c,
          "From recorded accounting entries",
        ) +
        "</div>";
    const cat = card(
      "Awarded supply by product category",
      "Net values after quotation and item discounts, before tax",
      d.categoryRows.length
        ? table(
            [
              "Material category",
              "Awarded value",
              "Internal cost",
              "Estimated gross profit",
              "Margin",
            ],
            d.categoryRows.map((x) =>
              row(
                esc(x.category),
                money(x.net, c),
                money(x.cost, c),
                money(x.net - x.cost, c),
                (x.net ? ((x.net - x.cost) / x.net) * 100 : 0).toFixed(1) + "%",
              ),
            ),
          )
        : empty(
            "No awarded supply items",
            "Accepted quotations in the report period will appear here.",
          ),
    );
    const status = card(
      "Quotation status breakdown",
      "Current status of quotations issued within the report period",
      d.statusRows.length
        ? table(
            ["Status", "Documents", "Net value"],
            d.statusRows.map((x) =>
              row(tag(x.status), String(x.count), money(x.net, c)),
            ),
          )
        : empty(
            "No quotations",
            "Set a report period containing quotation issue dates.",
          ),
    );
    const monthly = chartBars(
      "Awarded quotation value by issue month",
      d.monthRows,
      c,
    );
    const detail = card(
      "Quotation register",
      "Amounts before tax · status as of today",
      d.records.length
        ? table(
            [
              "Reference",
              "Project / client",
              "Issued",
              "Status",
              "Net value",
              "Estimated profit",
            ],
            d.records
              .slice()
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((q) =>
                row(
                  esc(q.code),
                  name(customerProject(q), q.client),
                  fmt(q.date),
                  tag(quoteStatus(q)),
                  money(totals(q).net, c),
                  money(totals(q).profit, c),
                ),
              ),
          )
        : empty(
            "No quotations for this report",
            "Create quotations and set their status to begin tracking project sales.",
          ),
    );
    return (
      (print
        ? reportTop(
            "Sales report",
            r,
            "Project sales performance · quotation issue-date basis",
          )
        : "") +
      cardStats +
      '<div class="dashboard-grid report-grid">' +
      status +
      monthly +
      "</div>" +
      cat +
      '<div class="report-gap"></div>' +
      detail +
      '<p class="help report-note">Sales quotation values are opportunities or awarded orders, not recognized revenue. Invoiced sales are calculated from manually entered sales invoice records; taxes are excluded from these metrics.</p>'
    );
  }
  function salesReport() {
    const r = reportState["Sales report"];
    return (
      head(
        "Sales report",
        "Review quotation performance, awarded project value, product mix and invoiced sales by currency.",
      ) +
      reportFilters(r) +
      salesReportBody(r)
    );
  }
  function accountingData(r, data = S) {
    const all = scope(data.accountEntries, r.branch || "all").filter(
        (e) => sameCurrency(e, r.currency) && e.date && e.date <= r.end,
      ),
      rows = all.filter((e) => inPeriod(e.date, r));
    const amt = (arr, type, withTax = false) =>
      sum(
        arr.filter((e) => e.type === type),
        (e) => num(e.amount) + (withTax ? num(e.tax) : 0),
      );
    const revenue = amt(rows, "Sales invoice"),
      cogs = amt(rows, "Cost of goods sold"),
      opex = amt(rows, "Operating expense (paid)"),
      grossProfit = round(revenue - cogs),
      profit = round(grossProfit - opex);
    const collected = amt(rows, "Customer receipt"),
      paidSup = amt(rows, "Supplier payment"),
      paidOpex = amt(rows, "Operating expense (paid)", true),
      otherIn = amt(rows, "Other cash inflow"),
      otherOut = amt(rows, "Other cash outflow");
    const cashIn = round(collected + otherIn),
      cashOut = round(paidSup + paidOpex + otherOut);
    const receivable = round(
        amt(all, "Sales invoice", true) - amt(all, "Customer receipt"),
      ),
      payable = round(
        amt(all, "Supplier bill", true) - amt(all, "Supplier payment"),
      );
    return {
      rows,
      revenue,
      cogs,
      opex,
      grossProfit,
      profit,
      collected,
      paidSup,
      paidOpex,
      otherIn,
      otherOut,
      cashIn,
      cashOut,
      cashNet: round(cashIn - cashOut),
      receivable,
      payable,
      bills: amt(rows, "Supplier bill"),
      invoiceTax: sum(
        rows.filter((e) => e.type === "Sales invoice"),
        (e) => num(e.tax),
      ),
      billTax: sum(
        rows.filter((e) => e.type === "Supplier bill"),
        (e) => num(e.tax),
      ),
    };
  }
  function accountingReportBody(r, print = false) {
    const d = accountingData(r),
      c = r.currency;
    const v = (label, val) => row(esc(label), "<b>" + money(val, c) + "</b>");
    const stats =
      '<div class="stats report-stats">' +
      reportAmount("Invoiced revenue", d.revenue, c, "Excludes tax") +
      reportAmount(
        "Operating profit",
        d.profit,
        c,
        "Before interest and income tax",
      ) +
      reportAmount(
        "Net cash movement",
        d.cashNet,
        c,
        "Receipts less recorded payments",
      ) +
      reportAmount(
        "Gross profit",
        d.grossProfit,
        c,
        d.revenue
          ? ((d.grossProfit / d.revenue) * 100).toFixed(1) + "% gross margin"
          : "No invoice revenue",
      ) +
      "</div>";
    const profit = card(
      "Management income statement",
      "Period amounts · excludes transaction taxes",
      table(
        ["Account", "Amount"],
        [
          v("Sales invoices", d.revenue),
          v("Cost of goods sold", -d.cogs),
          v("Gross profit", d.grossProfit),
          v("Operating expenses", -d.opex),
          v("Operating profit", d.profit),
        ],
      ),
    );
    const cash = card(
      "Cash movement",
      "Recorded inflows and outflows during period",
      table(
        ["Cash account", "Amount"],
        [
          v("Customer receipts", d.collected),
          v("Other cash inflows", d.otherIn),
          v("Supplier payments", -d.paidSup),
          v("Paid operating expenses incl. tax", -d.paidOpex),
          v("Other cash outflows", -d.otherOut),
          v("Net movement", d.cashNet),
        ],
      ),
    );
    const balances = card(
      "Customer and supplier balances",
      "Cumulative balances from all recorded entries through " + fmt(r.end),
      table(
        ["Balance / tax tracking", "Amount"],
        [
          v("Net customer balance (invoice less receipts)", d.receivable),
          v("Net supplier balance (bills less payments)", d.payable),
          v("Supplier bills recorded in period, excl. tax", d.bills),
          v("Invoice tax entered in period", d.invoiceTax),
          v("Supplier bill tax entered in period", d.billTax),
        ],
      ),
    );
    const entries = card(
      "Accounting entry register",
      "Actual entries, not estimated quote values",
      d.rows.length
        ? table(
            [
              "Date",
              "Type / reference",
              "Counterparty / category",
              "Net / payment amount",
              "Tax entered",
              "Total",
              ...(print ? [] : [""]),
            ],
            d.rows
              .slice()
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((e) =>
                row(
                  fmt(e.date),
                  name(e.type, e.reference),
                  name(e.counterparty || "—", e.category),
                  money(e.amount, c),
                  money(e.tax, c),
                  money(num(e.amount) + num(e.tax), c),
                  ...(print
                    ? []
                    : [
                        btn(
                          "edit-account",
                          "Edit",
                          "outline small",
                          'data-id="' + esc(e.id) + '"',
                        ),
                      ]),
                ),
              ),
          )
        : empty(
            "No accounting entries",
            "Record invoices, receipts, supplier bills, payments, costs and expenses for this currency and period.",
            print ? "" : "new-account",
            "Record entry",
          ),
      print ? "" : btn("new-account", "+ Record entry", "outline small"),
    );
    return (
      (print
        ? reportTop(
            "Accounting report",
            r,
            "Internal management accounts · manually recorded transactions",
          )
        : "") +
      stats +
      '<div class="dashboard-grid report-grid">' +
      profit +
      cash +
      "</div>" +
      balances +
      '<div class="report-gap"></div>' +
      entries +
      '<p class="help report-note">This is a management summary, not a statutory accounting system or a tax filing. Supplier bills establish payables; record cost of goods sold separately when materials are recognized as sold. A customer receipt or supplier payment reduces its net balance and is not counted again as revenue or cost. Negative balances may indicate advances. Opening balances must be represented by your own entries. Operating expenses in this report are paid expenses.</p>'
    );
  }
  function accountingReport() {
    const r = reportState["Accounting report"];
    return (
      head(
        "Accounting report",
        "Record actual transactions and monitor revenue, gross profit, operating expenses, cash movements, receivables and payables.",
        "new-account",
        "+ Record entry",
      ) +
      reportFilters(r) +
      periodComparison(r) +
      accountingReportBody(r)
    );
  }
  function accountLinks() {
    return [
      ["", "No linked document"],
      ...scope(S.quotes)
        .filter((q) => q.kind === "Quotation")
        .map((q) => [
          "q:" + q.id,
          q.code +
            " · " +
            customerProject(q) +
            " · " +
            currencyCode(q.currency),
        ]),
      ...scope(S.purchaseOrders).map((p) => [
        "po:" + p.id,
        p.code + " · " + p.supplier + " · " + currencyCode(p.currency),
      ]),
      ...scope(S.invoices).map((i) => [
        "inv:" + i.id,
        i.code + " · " + i.client + " · " + currencyCode(i.currency),
      ]),
    ];
  }
  function openAccount(id = null, seed = {}) {
    if (id && find("accountEntries", id)?.originInvoiceId) {
      showToast(
        "This entry was posted from a commercial invoice. Unpost the invoice before changing it.",
      );
      return;
    }
    accountEditing = id;
    modalType = "account";
    let e = find("accountEntries", id) || {
      date: today(),
      dueDate: addDays(30),
      type: "Sales invoice",
      branchId: branchIdForNew(),
      currency: reportState["Accounting report"].currency,
      amount: 0,
      tax: 0,
      ...seed,
    };
    openModal(
      id ? "Edit accounting entry" : "New accounting entry",
      "Record actual, documented business transactions. Linking a document never posts it automatically.",
      '<form id="account-form" class="form-grid">' +
        select("type", "Transaction type", e.type, accountingTypes) +
        branchSelect(id ? branchOf(e) : e.branchId) +
        select(
          "projectId",
          "Project / direct expense",
          entryProject(e),
          projectOptions(),
        ) +
        field("salesperson", "Sales representative", e.salesperson) +
        select(
          "currency",
          "Transaction currency",
          currencyCode(e.currency),
          currencyOptions,
        ) +
        field("date", "Transaction date", e.date, "date", false, "required") +
        field("dueDate", "Due date (invoices / bills)", e.dueDate, "date") +
        field(
          "reference",
          "Invoice / receipt / transaction reference",
          e.reference,
          "text",
          false,
          "required",
        ) +
        field("counterparty", "Client / supplier / payee", e.counterparty) +
        field("category", "Account category / description", e.category) +
        select(
          "linked",
          "Linked quotation, invoice or purchase order",
          e.linked,
          accountLinks(),
          true,
        ) +
        select(
          "settles",
          "Allocate payment to invoice / supplier bill",
          e.settles,
          settlementOptions(),
          true,
        ) +
        '<div class="full">' +
        btn("account-use-doc", "Use linked document amount", "outline small") +
        '<p class="help">Optional: copy the linked document’s amount into this entry for review. Record only the actual transaction amount.</p></div>' +
        field(
          "amount",
          "Net amount / cash amount",
          e.amount ?? 0,
          "number",
          false,
          'min="0.01" step="0.01" required',
        ) +
        field(
          "tax",
          "Tax amount (not percentage)",
          e.tax ?? 0,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        '<p class="help full">For invoices and supplier bills, enter the pre-tax amount and separate tax. For receipts/payments, enter the actual cash amount and leave tax at 0. Cost of goods sold is the recognized material cost; paid operating expense is net expense plus tax paid, if any.</p>' +
        field(
          "notes",
          "Notes / supporting reference",
          e.notes,
          "textarea",
          true,
        ) +
        "</form>",
      (id
        ? '<div class="left">' +
          btn("delete-account", "Delete", "ghost danger") +
          "</div>"
        : "") +
        btn("close-modal", "Cancel", "outline") +
        btn("save-account", "Save entry"),
    );
  }
  function accountAmounts(type, ref) {
    if (!ref) return null;
    const [kind, id] = ref.split(":"),
      q =
        kind === "q"
          ? find("quotes", id)
          : kind === "po"
            ? find("purchaseOrders", id)
            : kind === "inv"
              ? find("invoices", id)
              : null;
    if (!q) return null;
    let t = kind === "po" ? poValue(q) : totals(q),
      p = {
        currency: currencyCode(q.currency),
        counterparty: kind === "po" ? q.supplier : q.client,
        branchId: branchOf(q),
        projectId: q.projectId || "",
        salesperson: q.salesperson || "",
      };
    if ((kind === "q" || kind === "inv") && type === "Sales invoice")
      return { ...p, amount: t.net, tax: t.tax };
    if ((kind === "q" || kind === "inv") && type === "Customer receipt")
      return { ...p, amount: t.total, tax: 0 };
    if (kind === "q" && type === "Cost of goods sold")
      return { ...p, amount: t.cost, tax: 0 };
    if (kind === "po" && type === "Supplier bill")
      return { ...p, amount: t.net, tax: t.tax };
    if (kind === "po" && type === "Supplier payment")
      return { ...p, amount: t.total, tax: 0 };
    return null;
  }
  function salesCsv(r) {
    const d = salesData(r);
    return [
      ["TILES & MORE – Sales report", r.currency, r.start, r.end],
      ["Metric", "Amount"],
      ["Awarded quotation net", d.awardNet],
      ["Open quotation net", d.openNet],
      ["Invoiced revenue excl. tax", d.invoiceNet],
      ["Win rate (%)", round(d.winRate)],
      [],
      [
        "Material category",
        "Awarded net value",
        "Estimated cost",
        "Estimated gross profit",
      ],
      ...d.categoryRows.map((x) => [
        x.category,
        x.net,
        x.cost,
        round(x.net - x.cost),
      ]),
      [],
      [
        "Quotation",
        "Project",
        "Client",
        "Issue date",
        "Status",
        "Currency",
        "Net before tax",
        "Internal cost",
        "Estimated gross profit",
      ],
      ...d.records.map((q) => [
        q.code,
        customerProject(q),
        q.client,
        q.date,
        quoteStatus(q),
        r.currency,
        totals(q).net,
        totals(q).cost,
        totals(q).profit,
      ]),
    ];
  }
  function accountingCsv(r) {
    const d = accountingData(r);
    return [
      ["TILES & MORE – Accounting report", r.currency, r.start, r.end],
      ["Metric", "Amount"],
      ["Invoiced revenue", d.revenue],
      ["Cost of goods sold", d.cogs],
      ["Gross profit", d.grossProfit],
      ["Paid operating expense excl. tax", d.opex],
      ["Operating profit", d.profit],
      ["Customer receipts", d.collected],
      ["Supplier payments", d.paidSup],
      ["Cash inflows", d.cashIn],
      ["Cash outflows", d.cashOut],
      ["Net cash movement", d.cashNet],
      ["Cumulative net customer balance", d.receivable],
      ["Cumulative net supplier balance", d.payable],
      [],
      [
        "Date",
        "Type",
        "Reference",
        "Counterparty",
        "Category",
        "Currency",
        "Net/payment amount",
        "Tax",
        "Notes",
      ],
      ...d.rows.map((e) => [
        e.date,
        e.type,
        e.reference,
        e.counterparty,
        e.category,
        r.currency,
        e.amount,
        e.tax,
        e.notes,
      ]),
    ];
  }

  function defaultForecast(c) {
    return {
      id: currencyCode(c),
      currency: currencyCode(c),
      startYear: Number(today().slice(0, 4)) + 1,
      revenue: 0,
      growth2: 10,
      growth3: 10,
      margin: 30,
      opex: 0,
      opexGrowth: 5,
    };
  }
  function forecastKey(c) {
    return activeBranch + ":" + currencyCode(c);
  }
  function forecastSettings(c) {
    const f = structuredClone(
      find("forecasts", forecastKey(c)) ||
        (activeBranch === "all" ? find("forecasts", currencyCode(c)) : null) ||
        defaultForecast(c),
    );
    f.branchId =
      activeBranch === "all" || activeBranch === "unassigned"
        ? ""
        : activeBranch;
    f.scope = activeBranch;
    f.id = forecastKey(c);
    return f;
  }
  const growth = (v) => Math.max(-100, Math.min(1000, Number(v) || 0));
  function forecastCalc(f) {
    let rows = [],
      revenue = num(f.revenue),
      opex = num(f.opex),
      year = Math.max(
        1900,
        Math.min(
          2097,
          Math.trunc(num(f.startYear)) || Number(today().slice(0, 4)) + 1,
        ),
      );
    for (let i = 0; i < 3; i++) {
      if (i) {
        revenue = round(
          revenue * (1 + growth(i === 1 ? f.growth2 : f.growth3) / 100),
        );
        opex = round(opex * (1 + growth(f.opexGrowth) / 100));
      }
      const cogs = round(revenue * (1 - pct(f.margin) / 100)),
        gross = round(revenue - cogs),
        profit = round(gross - opex);
      rows.push({
        year: year + i,
        revenue,
        cogs,
        gross,
        opex,
        profit,
        margin: revenue ? (profit / revenue) * 100 : 0,
      });
    }
    return rows;
  }
  function forecastBody(f, print = false) {
    const rows = forecastCalc(f),
      c = f.currency,
      totRev = sum(rows, (r) => r.revenue),
      totProf = sum(rows, (r) => r.profit),
      y3 = rows[2];
    const cell = (label, k, formatter = (v) => money(v, c)) =>
      row(esc(label), ...rows.map((r) => formatter(r[k])));
    return (
      (print
        ? '<div class="report-heading"><div>' +
          logoMarkup("report-logo") +
          '<p class="eyebrow">TILES &amp; MORE · Showroom office</p><h2>Three-year forecast</h2><p>Editable planning assumptions · not guaranteed outcomes</p></div><div class="report-period">' +
          esc(c) +
          "<br>" +
          rows[0].year +
          " – " +
          rows[2].year +
          "</div></div>" +
          card(
            "Planning assumptions",
            "",
            table(
              ["Assumption", "Value"],
              [
                row("Year 1 sales revenue", money(f.revenue, c)),
                row("Year 2 revenue growth", growth(f.growth2) + "%"),
                row("Year 3 revenue growth", growth(f.growth3) + "%"),
                row("Gross margin target", pct(f.margin) + "%"),
                row("Year 1 operating expenses", money(f.opex, c)),
                row("Annual expense growth", growth(f.opexGrowth) + "%"),
              ],
            ),
          )
        : "") +
      '<div class="stats report-stats">' +
      reportAmount(
        "3-year projected revenue",
        totRev,
        c,
        "Sum of projected annual sales",
      ) +
      reportAmount(
        "3-year operating profit",
        totProf,
        c,
        "Projected · before interest and tax",
      ) +
      reportAmount("Year 3 revenue", y3.revenue, c, String(y3.year)) +
      stat(
        "Year 3 operating margin",
        y3.margin.toFixed(1) + "%",
        "Projected operating margin",
        "%",
      ) +
      "</div>" +
      card(
        "Projected income statement",
        "Annual projections, excluding transaction and income taxes",
        table(
          ["Financial line", ...rows.map((r) => String(r.year))],
          [
            cell("Revenue", "revenue"),
            cell("Direct material costs / COGS", "cogs"),
            cell("Gross profit", "gross"),
            cell("Operating expenses", "opex"),
            cell("Operating profit", "profit"),
            cell("Operating margin", "margin", (v) => v.toFixed(1) + "%"),
          ],
        ),
      ) +
      '<div class="report-gap"></div><div class="dashboard-grid report-grid">' +
      chartBars(
        "Projected revenue",
        rows.map((r) => [String(r.year), r.revenue]),
        c,
      ) +
      chartBars(
        "Projected operating profit",
        rows.map((r) => [String(r.year), r.profit]),
        c,
      ) +
      '</div><p class="help report-note">This is a scenario based on your inputs, not a guaranteed forecast. Revenue and costs are in one currency, with no exchange-rate conversion. Operating profit excludes financing costs, taxes, capital expenditure and working capital changes.</p>'
    );
  }
  function forecastReport() {
    if (
      !forecastDraft ||
      forecastDraft.currency !== forecastCurrency ||
      forecastDraft.scope !== activeBranch
    )
      forecastDraft = forecastSettings(forecastCurrency);
    const f = forecastDraft;
    return (
      head(
        "Three-year forecast",
        "Plan three consecutive financial years using adjustable sales, margin and overhead assumptions.",
      ) +
      '<div class="card forecast-controls"><div class="card-head"><div><h2>Forecast assumptions</h2><p>Change the assumptions, review the projection, then save by branch and currency.</p></div><div class="actions">' +
      btn(
        "forecast-use-actual",
        "Use recorded prior-year sales",
        "outline small",
      ) +
      btn("forecast-save", "Save assumptions", "small") +
      '</div></div><div class="card-body"><form id="forecast-form" class="forecast-form">' +
      select("currency", "Forecast currency", f.currency, currencyOptions) +
      field(
        "startYear",
        "First forecast year",
        f.startYear,
        "number",
        false,
        'min="1900" max="2097" step="1" required',
      ) +
      field(
        "revenue",
        "Year 1 sales revenue",
        f.revenue,
        "number",
        false,
        'min="0" step="0.01"',
      ) +
      field(
        "growth2",
        "Year 2 sales growth (%)",
        f.growth2,
        "number",
        false,
        'min="-100" max="1000" step="0.1"',
      ) +
      field(
        "growth3",
        "Year 3 sales growth (%)",
        f.growth3,
        "number",
        false,
        'min="-100" max="1000" step="0.1"',
      ) +
      field(
        "margin",
        "Gross margin target (%)",
        f.margin,
        "number",
        false,
        'min="0" max="100" step="0.1"',
      ) +
      field(
        "opex",
        "Year 1 operating expenses",
        f.opex,
        "number",
        false,
        'min="0" step="0.01"',
      ) +
      field(
        "opexGrowth",
        "Annual expense growth (%)",
        f.opexGrowth,
        "number",
        false,
        'min="-100" max="1000" step="0.1"',
      ) +
      '</form><div class="help">Defaults are illustrative planning assumptions, not actual financial results. Enter your own annual sales and expense figures.</div></div></div><div class="report-output-actions actions">' +
      btn("report-csv", "Export forecast CSV", "outline") +
      btn("report-print", "Print / Save PDF", "outline") +
      '</div><div id="forecast-output">' +
      forecastBody(f) +
      "</div>"
    );
  }
  function forecastCsv(f) {
    const rr = forecastCalc(f);
    return [
      ["TILES & MORE – 3-year forecast", f.currency],
      ["Assumptions", "Value"],
      ["Year 1 revenue", f.revenue],
      ["Year 2 growth (%)", f.growth2],
      ["Year 3 growth (%)", f.growth3],
      ["Gross margin (%)", f.margin],
      ["Year 1 expenses", f.opex],
      ["Expense growth (%)", f.opexGrowth],
      [],
      [
        "Year",
        "Currency",
        "Revenue",
        "Direct material costs",
        "Gross profit",
        "Operating expenses",
        "Operating profit",
        "Operating margin (%)",
      ],
      ...rr.map((r) => [
        r.year,
        f.currency,
        r.revenue,
        r.cogs,
        r.gross,
        r.opex,
        r.profit,
        round(r.margin),
      ]),
    ];
  }
  function forecastChange(e) {
    if (!forecastDraft || !e.target.closest("#forecast-form")) return;
    const k = e.target.name;
    if (k === "currency") {
      forecastCurrency = currencyCode(e.target.value);
      forecastDraft = forecastSettings(forecastCurrency);
      render();
      return;
    }
    if (
      ![
        "startYear",
        "revenue",
        "growth2",
        "growth3",
        "margin",
        "opex",
        "opexGrowth",
      ].includes(k)
    )
      return;
    forecastDraft[k] = Number(e.target.value) || 0;
    paint($("#forecast-output"), forecastBody(forecastDraft));
  }
  function reportChange(e) {
    const r = reportState[page];
    if (!r) return;
    if (
      !["report-currency", "report-start", "report-end"].includes(e.target.id)
    )
      return;
    const k = e.target.id.slice(7),
      old = r[k];
    r[k] = e.target.value;
    if (r.start > r.end || !r.start || !r.end) {
      r[k] = old;
      e.target.value = old;
      showToast("Choose a valid date range.");
      return;
    }
    render();
  }
  async function copyText(text, success) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(success);
    } catch {
      const n = document.createElement("textarea");
      n.value = text;
      document.body.appendChild(n);
      n.select();
      const ok = document.execCommand("copy");
      n.remove();
      showToast(ok ? success : "Copy unavailable; use Print / Save PDF");
    }
  }
  async function operationsHandle(a, el) {
    const id = el.dataset.id;
    switch (a) {
      case "new-po":
        openPO();
        break;
      case "po-from-quote":
        openPO(null, id);
        break;
      case "edit-po":
        openPO(id);
        break;
      case "preview-po":
        previewPO(find("purchaseOrders", id));
        break;
      case "po-import-quote": {
        const q = find("quotes", poDraft.quoteId);
        if (!q || q.status !== "Accepted") {
          showToast("Select an accepted quotation first.");
          break;
        }
        if (
          poDraft.lines.some((l) => l.name.trim() || num(l.price) > 0) &&
          !confirm(
            "Replace the purchase order supply items with the selected quotation’s quantities and costs?",
          )
        )
          break;
        poDraft.currency = currencyCode(q.currency);
        poDraft.branchId = branchOf(q);
        poDraft.projectId = q.projectId || "";
        poDraft.projectName = customerProject(q);
        if (!poDraft.deliveryAddress)
          poDraft.deliveryAddress = q.clientAddress || "";
        poDraft.lines = q.lines.map((l) => ({
          ...poLine(),
          name: l.name,
          spec: [l.brand, l.spec].filter(Boolean).join(" · "),
          unit: l.unit,
          qty: l.qty,
          price: num(l.cost),
        }));
        renderPO();
        showToast(
          "Quotation supply items imported. Verify supplier costs and currency.",
        );
        break;
      }
      case "po-add-line":
        poDraft.lines.push(poLine());
        paint($("#po-lines"), poRowHTML());
        refreshPO();
        break;
      case "po-add-product": {
        const p = find("products", $("#po-product").value);
        if (!p) {
          showToast("Choose a product first.");
          break;
        }
        if (!sameCurrency(p, poDraft.currency)) {
          showToast(
            "Product cost is in " +
              currencyCode(p.currency) +
              ". Add a blank item and enter the purchase price manually.",
          );
          break;
        }
        const l = {
          ...poLine(),
          name: p.name,
          spec: [p.brand, p.code, p.spec].filter(Boolean).join(" · "),
          unit: p.unit,
          price: num(p.cost),
        };
        if (poDraft.lines.length === 1 && !poDraft.lines[0].name)
          poDraft.lines = [l];
        else poDraft.lines.push(l);
        paint($("#po-lines"), poRowHTML());
        refreshPO();
        break;
      }
      case "po-remove-line":
        poDraft.lines.splice(+el.dataset.row, 1);
        paint($("#po-lines"), poRowHTML());
        refreshPO();
        break;
      case "save-po":
        if (
          poValid() &&
          (await commit(
            upsert("purchaseOrders", structuredClone(poDraft)),
            "Purchase order saved",
          ))
        ) {
          closeModal();
          goto("Purchase orders");
        }
        break;
      case "delete-po":
        if (
          poEditing &&
          confirm("Delete this purchase order? This cannot be undone.")
        ) {
          if (S.accountEntries.some((x) => x.linked === "po:" + poEditing)) {
            showToast(
              "Unlink the purchase order from related accounting entries first.",
            );
            break;
          }
          if (
            await commit(
              {
                ...S,
                purchaseOrders: S.purchaseOrders.filter(
                  (p) => p.id !== poEditing,
                ),
              },
              "Purchase order deleted",
            )
          ) {
            closeModal();
            render();
          }
        }
        break;
      case "po-preview-draft":
        if (poValid()) previewPO(poDraft, true);
        break;
      case "po-back":
        if (poReturn) {
          poDraft = poReturn.draft;
          poEditing = poReturn.editing;
          poReturn = null;
          modalType = "po";
          renderPO();
        }
        break;
      case "po-print":
        paint($("#print-area"), poPaper(poPrint));
        window.print();
        break;
      case "po-copy":
        await copyText(poText(poPrint), "Purchase order summary copied");
        break;
      case "new-account":
        openAccount();
        break;
      case "edit-account":
        openAccount(id);
        break;
      case "account-use-doc": {
        const form = $("#account-form"),
          a = accountAmounts(
            form.elements.type.value,
            form.elements.linked.value,
          );
        if (!a) {
          showToast(
            "Choose a compatible quotation or purchase order and transaction type.",
          );
          break;
        }
        if (
          form.elements.currency.value !== a.currency &&
          !confirm(
            "Change the entry currency to " +
              a.currency +
              " and copy linked document values?",
          )
        )
          break;
        form.elements.currency.value = a.currency;
        form.elements.amount.value = a.amount;
        form.elements.tax.value = a.tax;
        form.elements.branchId.value = a.branchId;
        form.elements.projectId.value = a.projectId;
        form.elements.salesperson.value = a.salesperson;
        if (!form.elements.counterparty.value)
          form.elements.counterparty.value = a.counterparty || "";
        showToast(
          "Review the copied amounts against the actual invoice, receipt or bill.",
        );
        break;
      }
      case "save-account": {
        const form = $("#account-form");
        if (!form.reportValidity()) break;
        const e = Object.fromEntries(new FormData(form));
        e.id = accountEditing || uid();
        e.amount = round(num(e.amount));
        e.tax = round(num(e.tax));
        if (
          ![
            "Sales invoice",
            "Supplier bill",
            "Operating expense (paid)",
          ].includes(e.type) &&
          e.tax
        ) {
          showToast(
            "Set tax to zero for cash receipts, payments and direct cost entries.",
          );
          break;
        }
        if (e.linked) {
          const [kind, ref] = e.linked.split(":"),
            doc =
              kind === "q"
                ? find("quotes", ref)
                : kind === "inv"
                  ? find("invoices", ref)
                  : find("purchaseOrders", ref);
          if (
            kind === "inv" &&
            e.type === "Sales invoice" &&
            postedEntry(ref)
          ) {
            showToast(
              "This invoice has already been posted. Do not duplicate revenue.",
            );
            break;
          }
          if (
            doc &&
            (!sameCurrency(doc, e.currency) || branchOf(doc) !== e.branchId)
          ) {
            showToast(
              "Linked document uses " +
                currencyCode(doc.currency) +
                ". Change the entry currency or remove the link.",
            );
            break;
          }
        }
        if (!settlementValid(e)) break;
        if (
          await commit(upsert("accountEntries", e), "Accounting entry saved")
        ) {
          closeModal();
          reportState["Accounting report"].currency = e.currency;
          if (e.date < reportState["Accounting report"].start)
            reportState["Accounting report"].start = e.date;
          if (e.date > reportState["Accounting report"].end)
            reportState["Accounting report"].end = e.date;
          goto("Accounting report");
        }
        break;
      }
      case "delete-account":
        if (
          accountEditing &&
          confirm("Delete this accounting entry? This cannot be undone.")
        ) {
          if (allocatedFor(accountEditing) > 0) {
            showToast(
              "Unallocate related payments before deleting this entry.",
            );
            break;
          }
          if (
            await commit(
              {
                ...S,
                accountEntries: S.accountEntries.filter(
                  (e) => e.id !== accountEditing,
                ),
              },
              "Accounting entry deleted",
            )
          ) {
            closeModal();
            render();
          }
        }
        break;
      case "forecast-use-actual": {
        const yr = Number(forecastDraft.startYear) - 1;
        const d = accountingData({
          currency: forecastDraft.currency,
          branch: activeBranch,
          start: yr + "-01-01",
          end: yr + "-12-31",
        });
        if (!d.rows.some((e) => e.type === "Sales invoice")) {
          showToast(
            "No sales invoice records for " +
              yr +
              " in " +
              forecastDraft.currency +
              ". Enter a manual forecast.",
          );
          break;
        }
        forecastDraft.revenue = d.revenue;
        render();
        showToast(
          "Prior-year recorded invoiced revenue copied as Year 1 baseline. Adjust for expected growth.",
        );
        break;
      }
      case "forecast-save":
        if ($("#forecast-form").reportValidity()) {
          const f = {
            ...forecastDraft,
            id: forecastKey(forecastDraft.currency),
          };
          if (
            await commit(upsert("forecasts", f), "Forecast assumptions saved")
          )
            render();
        }
        break;
      case "report-csv":
        if (page === "3-year forecast") {
          if (!$("#forecast-form").reportValidity()) break;
          downloadCsv(
            "Tiles_More_Forecast_" + forecastCurrency + ".csv",
            forecastCsv(forecastDraft),
          );
        } else {
          const r = reportState[page];
          downloadCsv(
            "Tiles_More_" +
              (page === "Sales report" ? "Sales" : "Accounting") +
              "_" +
              r.currency +
              "_" +
              r.end +
              ".csv",
            page === "Sales report" ? salesCsv(r) : accountingCsv(r),
          );
        }
        break;
      case "report-print": {
        let body;
        if (page === "3-year forecast") {
          if (!$("#forecast-form").reportValidity()) break;
          body = forecastBody(forecastDraft, true);
        } else {
          const r = reportState[page];
          body =
            page === "Sales report"
              ? salesReportBody(r, true)
              : accountingReportBody(r, true);
        }
        paint(
          $("#print-area"),
          '<article class="report-print">' + body + "</article>",
        );
        window.print();
        break;
      }
      default:
        await erpHandle(a, el);
        break;
    }
  }
  listen("input", (e) => {
    poChange(e);
    forecastChange(e);
  });
  listen("change", (e) => {
    poChange(e);
    reportChange(e);
    if (e.target.name === "currency" && e.target.closest("#forecast-form"))
      forecastChange(e);
  });
  listen("submit", (e) => {
    if (e.target.id === "po-form") operationsHandle("save-po", e.target);
    if (e.target.id === "account-form")
      operationsHandle("save-account", e.target);
  });

  let activeBranch = "all",
    erpType = "",
    erpEditing = null,
    inventoryWarehouse = "all",
    execCurrency = "PHP",
    profitCurrency = "PHP";
  const branchIdForNew = () =>
    activeBranch === "all" || activeBranch === "unassigned" ? "" : activeBranch;
  function branchOf(x) {
    if (!x) return "";
    if (Object.hasOwn(x, "branchId")) return x.branchId || "";
    if (x.warehouseId) return find("warehouses", x.warehouseId)?.branchId || "";
    if (x.quoteId) {
      const q = find("quotes", x.quoteId);
      if (q && q !== x)
        return q.branchId || find("projects", q.projectId)?.branchId || "";
    }
    if (x.projectId) return find("projects", x.projectId)?.branchId || "";
    return "";
  }
  function branchName(id) {
    return find("branches", id)?.name || "Unassigned";
  }
  function scope(a, b = activeBranch) {
    return (a || []).filter(
      (x) =>
        b === "all" ||
        b === undefined ||
        branchOf(x) === (b === "unassigned" ? "" : b),
    );
  }
  function branchOptions() {
    if (restricted) return S.branches.map((b) => [b.id, b.name]);
    return [
      ["", "Unassigned (legacy / not yet assigned)"],
      ...S.branches.map((b) => [b.id, b.name]),
    ];
  }
  function branchCurrency(id) {
    return currencyCode(find("branches", id)?.currency);
  }
  function branchSelect(v) {
    return select(
      "branchId",
      "Business branch",
      v ?? branchIdForNew(),
      branchOptions(),
    );
  }
  function renderBranchSwitch() {
    const e = $("#branch-switch");
    if (e) {
      paint(
        e,
        '<label for="active-branch">Business branch</label><select id="active-branch">' +
          opt(
            restricted
              ? branchOptions()
              : [
                  ["all", "All branches"],
                  ["unassigned", "Unassigned"],
                  ...S.branches.map((b) => [b.id, b.name]),
                ],
            activeBranch,
          ) +
          "</select>",
      );
    }
  }
  function logoMarkup(cls = "") {
    return (
      '<span class="tm-logo ' +
      cls +
      '" role="img" aria-label="TILES &amp; MORE red, black and grey diamond logo"><i></i><i></i><i></i></span>'
    );
  }
  function logoWordmark() {
    return (
      '<div class="document-brand">' +
      logoMarkup("doc-logo") +
      "<div><h2>TILES <span>&amp;</span> MORE</h2><small>CONSTRUCTION MATERIALS TRADING<br>Showroom office · Premium finishing materials &amp; supply</small></div></div>"
    );
  }
  function getOptions(key, placeholder, formatter) {
    return [
      ["", placeholder],
      ...scope(S[key]).map((x) => [x.id, formatter(x)]),
    ];
  }
  const supplierOptions = () =>
    getOptions(
      "suppliers",
      "Select supplier or leave blank",
      (s) => s.name + (s.brand ? " · " + s.brand : ""),
    );
  const acceptedOptions = () => [
    ["", "No linked accepted quotation"],
    ...scope(S.quotes)
      .filter((q) => q.kind === "Quotation" && q.status === "Accepted")
      .map((q) => [
        q.id,
        q.code + " · " + customerProject(q) + " · " + currencyCode(q.currency),
      ]),
  ];
  const productOptions = () =>
    getOptions(
      "products",
      "Select catalog product",
      (p) => p.name + (p.code ? " · " + p.code : "") + " · " + p.unit,
    );
  const warehouseOptions = () =>
    getOptions(
      "warehouses",
      "Select warehouse",
      (w) => w.name + " · " + branchName(w.branchId),
    );
  const customerStatuses = [
    "Received",
    "Confirmed",
    "Procurement",
    "Partially delivered",
    "Delivered",
    "Cancelled",
  ];
  const stockTypes = [
    "Opening balance",
    "Receipt",
    "Issue",
    "Adjustment in",
    "Adjustment out",
  ];
  const stockSign = (t) => (["Issue", "Adjustment out"].includes(t) ? -1 : 1),
    qround = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
  function stockQty(productId, warehouseId, movements = S.stockMoves) {
    return qround(
      movements
        .filter(
          (m) => m.productId === productId && m.warehouseId === warehouseId,
        )
        .reduce((a, m) => a + stockSign(m.type) * num(m.qty), 0),
    );
  }
  function stockConsistent(movements, productId, warehouseId) {
    const days = {};
    for (const m of movements.filter(
      (m) => m.productId === productId && m.warehouseId === warehouseId,
    ))
      days[m.date] = qround(
        (days[m.date] || 0) + stockSign(m.type) * num(m.qty),
      );
    let n = 0;
    return Object.keys(days)
      .sort()
      .every((d) => (n = qround(n + days[d])) >= 0);
  }
  function inventoryRows(warehouseFilter = inventoryWarehouse) {
    const warehouses = scope(S.warehouses).filter(
      (w) => warehouseFilter === "all" || w.id === warehouseFilter,
    );
    return warehouses.flatMap((w) =>
      S.products
        .filter((p) => !branchOf(p) || branchOf(p) === branchOf(w))
        .map((p) => ({
          w,
          p,
          qty: stockQty(p.id, w.id),
          reorder: num(p.reorderLevel),
        })),
    );
  }
  function branchesPage() {
    return (
      head(
        "Business branches",
        "Manage your Philippines and UAE showroom offices and scope records, currency-specific reports and targets.",
        "erp-new-branch",
        "+ Add branch",
      ) +
      '<div class="card">' +
      cardList(
        S.branches,
        ["Branch / country", "Currency", "Status", "Address / contact", ""],
        (b) =>
          row(
            name(b.name, b.country),
            esc(currencyCode(b.currency)),
            tag(b.status),
            name(b.address || "—", b.email || b.phone || ""),
            btn(
              "erp-edit",
              "Edit",
              "outline small",
              'data-type="branches" data-id="' + esc(b.id) + '"',
            ) +
              " " +
              btn(
                "select-branch",
                "Use branch",
                "outline small",
                'data-id="' + esc(b.id) + '"',
              ),
          ),
        "Create an operating branch.",
        "erp-new-branch",
        "Add branch",
      ) +
      '</div><p class="help report-note">The Philippines and UAE profiles are starter profiles, not confirmed legal registrations. Existing records are unassigned until you select a branch in the record. Use the sidebar to filter, or select All branches for consolidated views without currency conversion.</p>'
    );
  }
  function suppliersPage() {
    const list = scope(S.suppliers).filter((x) =>
      match(x.name, x.brand, x.country, x.contact, x.notes),
    );
    return (
      head(
        "Supplier management",
        "Manage suppliers, brands, terms, lead times, contacts and catalog purchase costs.",
        "erp-new-supplier",
        "+ Add supplier",
      ) +
      '<div class="card">' +
      searchbar("Search suppliers and brands…") +
      cardList(
        list,
        [
          "Supplier / location",
          "Brands",
          "Contact",
          "Currency / terms",
          "Lead time",
          "Catalog items",
          "",
        ],
        (x) =>
          row(
            name(
              x.name,
              [x.country, branchName(branchOf(x))].filter(Boolean).join(" · "),
            ),
            esc(x.brand || "—"),
            name(x.contact, x.email || x.phone),
            name(currencyCode(x.currency), x.terms),
            esc(x.leadTime || "—"),
            String(S.products.filter((p) => p.supplierId === x.id).length),
            btn(
              "erp-edit",
              "Edit",
              "outline small",
              'data-type="suppliers" data-id="' + esc(x.id) + '"',
            ),
          ),
        "Create a supplier and link it to your product catalog and purchase orders.",
        "erp-new-supplier",
        "Add supplier",
      ) +
      "</div>"
    );
  }
  function inventoryPage() {
    const all = inventoryRows(),
      rows = all.filter(({ w, p }) => match(w.name, p.name, p.code, p.brand)),
      low = rows.filter((x) => x.reorder > 0 && x.qty <= x.reorder),
      moves = scope(S.stockMoves)
        .filter(
          (m) =>
            (inventoryWarehouse === "all" ||
              m.warehouseId === inventoryWarehouse) &&
            match(
              find("products", m.productId)?.name,
              find("warehouses", m.warehouseId)?.name,
              m.reference,
              m.notes,
            ),
        )
        .sort((a, b) => b.date.localeCompare(a.date));
    return (
      head(
        "Inventory management",
        "Maintain quantity balances by warehouse, receive or issue materials, and monitor reorder alerts.",
        "erp-new-movement",
        "+ Stock movement",
      ) +
      '<div class="stats report-stats">' +
      stat(
        "Warehouses",
        String(scope(S.warehouses).length),
        "Active locations",
        "▣",
      ) +
      stat(
        "Product-location balances",
        String(rows.length),
        "Stock records",
        "▧",
      ) +
      stat(
        "Reorder alerts",
        String(low.length),
        "At or below reorder point",
        "!",
      ) +
      stat(
        "Stock movements",
        String(moves.length),
        "Recorded receipts and issues",
        "▥",
      ) +
      '</div><section class="card"><div class="card-head"><div><h2>Warehouse locations</h2><p>Set up showroom stockrooms and project warehouses</p></div>' +
      btn("erp-new-warehouse", "+ Add warehouse", "outline small") +
      "</div>" +
      cardList(
        scope(S.warehouses),
        ["Warehouse", "Business branch", "Address", ""],
        (w) =>
          row(
            esc(w.name),
            esc(branchName(branchOf(w))),
            esc(w.address || "—"),
            btn(
              "erp-edit",
              "Edit",
              "outline small",
              'data-type="warehouses" data-id="' + esc(w.id) + '"',
            ),
          ),
        "Add a warehouse location first.",
        "erp-new-warehouse",
        "Add warehouse",
      ) +
      '</section><div class="report-gap"></div><div class="card"><div class="card-head"><h2>Stock balances</h2>' +
      btn("inventory-csv", "Export balances", "outline small") +
      "</div>" +
      searchbar(
        "Search products or warehouse…",
        '<select id="inventory-warehouse" style="max-width:230px">' +
          opt(
            [
              ["all", "All locations"],
              ...scope(S.warehouses).map((w) => [w.id, w.name]),
            ],
            inventoryWarehouse,
          ) +
          "</select>",
      ) +
      cardList(
        rows,
        [
          "Product",
          "Warehouse",
          "In stock",
          "Reorder point",
          "Stock alert",
          "",
        ],
        ({ w, p, qty, reorder }) =>
          row(
            name(p.name, p.code || p.brand),
            esc(w.name),
            qtyfmt(qty) + " " + esc(p.unit),
            qtyfmt(reorder),
            tag(
              reorder > 0 && qty <= reorder
                ? "Reorder"
                : qty === 0
                  ? "Out of stock"
                  : "Available",
            ),
            btn(
              "erp-movement-for",
              "Movement",
              "outline small",
              'data-product="' +
                esc(p.id) +
                '" data-warehouse="' +
                esc(w.id) +
                '"',
            ),
          ),
        "Add warehouse locations and product selections.",
        "erp-new-warehouse",
        "Add warehouse",
      ) +
      '</div><div class="report-gap"></div>' +
      card(
        "Stock movement history",
        "Inventory is changed by recorded movements; purchase and delivery documents do not automatically change stock.",
        moves.length
          ? table(
              [
                "Date",
                "Type",
                "Product / location",
                "Quantity",
                "Reference / notes",
                "",
              ],
              moves.map((m) =>
                row(
                  fmt(m.date),
                  tag(m.type),
                  name(
                    find("products", m.productId)?.name || "Unknown",
                    find("warehouses", m.warehouseId)?.name,
                  ),
                  qtyfmt(m.qty) +
                    " " +
                    esc(find("products", m.productId)?.unit || ""),
                  name(m.reference || "—", m.notes),
                  btn(
                    "erp-edit",
                    "Edit",
                    "outline small",
                    'data-type="stockMoves" data-id="' + esc(m.id) + '"',
                  ),
                ),
              ),
            )
          : empty(
              "No stock movements",
              "Record received quantities, issues, opening balances, or adjustments.",
              "erp-new-movement",
              "Record movement",
            ),
      )
    );
  }
  function customerOrdersPage() {
    const rows = scope(S.customerOrders).filter(
      (o) =>
        (filter === "All" || filter === o.status) &&
        match(o.reference, o.client, o.projectName, o.notes),
    );
    return (
      head(
        "Customer purchase orders",
        "Track customer PO references, confirmed orders, supply progress and delivery schedules.",
        "erp-new-customer",
        "+ Customer PO",
      ) +
      '<div class="tabs">' +
      ["All", ...customerStatuses].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search customer PO, client, project…") +
      cardList(
        rows,
        [
          "Customer PO / project",
          "Customer",
          "Order date",
          "Required delivery",
          "Order amount",
          "Status",
          "",
        ],
        (o) =>
          row(
            name(o.reference, o.projectName),
            name(o.client, branchName(branchOf(o))),
            fmt(o.date),
            fmt(o.deliveryDate),
            money(o.amount, o.currency),
            tag(o.status),
            btn(
              "erp-edit",
              "Edit",
              "outline small",
              'data-type="customerOrders" data-id="' + esc(o.id) + '"',
            ) +
              " " +
              btn(
                "invoice-from-order",
                "Invoice",
                "outline small",
                'data-id="' + esc(o.id) + '"',
              ),
          ),
        "Record the client’s confirmed purchase order, including the linked quotation and required delivery date.",
        "erp-new-customer",
        "Record customer PO",
      ) +
      "</div>"
    );
  }
  function customerSeed(qid) {
    const q = find("quotes", qid);
    return q
      ? {
          quoteId: qid,
          projectId: q.projectId,
          branchId: branchOf(q),
          projectName: customerProject(q),
          client: q.client,
          currency: currencyCode(q.currency),
          amount: totals(q).total,
        }
      : {};
  }
  function issueButtons(d) {
    if (!["Delivered", "Dispatched"].includes(d.status)) return "";
    return d.lines
      .map((line, i) => {
        const existing = S.stockMoves.find(
          (m) => m.deliveryId === d.id && m.deliveryLine === line.id,
        );
        return (
          " " +
          btn(
            existing ? "erp-edit" : "issue-delivery",
            (existing ? "View issue · " : "Issue stock · ") + line.name,
            "outline small",
            'data-type="stockMoves" data-id="' +
              esc(existing?.id || d.id) +
              '" data-index="' +
              i +
              '"',
          )
        );
      })
      .join("");
  }
  function erpRecord(type, id = null, seed = {}) {
    erpType = type;
    erpEditing = id;
    modalType = "erp-record";
    const v = {
      ...(id
        ? find(type, id)
        : {
            branchId: branchIdForNew(),
            currency: branchCurrency(branchIdForNew()),
            ...seed,
          }),
    };
    let title = "",
      fields = "";
    if (type === "branches") {
      title = "Business branch";
      fields =
        field("name", "Branch name", v.name, "text", false, "required") +
        field(
          "country",
          "Country / market",
          v.country,
          "text",
          false,
          "required",
        ) +
        select(
          "currency",
          "Default currency",
          currencyCode(v.currency),
          currencyOptions,
        ) +
        select("status", "Operating status", v.status || "Planning", [
          "Planning",
          "Active",
          "Inactive",
        ]) +
        field(
          "address",
          "Showroom office address",
          v.address,
          "textarea",
          true,
        ) +
        field("email", "Business email", v.email, "email") +
        field("phone", "Business phone", v.phone, "tel") +
        field("notes", "Notes", v.notes, "textarea", true);
    }
    if (type === "suppliers") {
      title = "Supplier";
      fields =
        field(
          "name",
          "Supplier / company name",
          v.name,
          "text",
          false,
          "required",
        ) +
        branchSelect(v.branchId) +
        field("brand", "Brands / range represented", v.brand) +
        field("country", "Country of origin", v.country) +
        field("contact", "Contact person", v.contact) +
        field("email", "Email", v.email, "email") +
        field("phone", "Phone", v.phone, "tel") +
        field("website", "Website (optional)", v.website) +
        select(
          "currency",
          "Pricing currency",
          currencyCode(v.currency),
          currencyOptions,
        ) +
        field("terms", "Payment terms / Incoterms", v.terms) +
        field("leadTime", "Typical lead time", v.leadTime) +
        field(
          "notes",
          "Pricing notes / terms / performance",
          v.notes,
          "textarea",
          true,
        );
    }
    if (type === "warehouses") {
      title = "Warehouse";
      fields =
        field(
          "name",
          "Warehouse / location name",
          v.name,
          "text",
          false,
          "required",
        ) +
        branchSelect(v.branchId) +
        field("address", "Location / address", v.address, "textarea", true) +
        field("contact", "Warehouse contact", v.contact) +
        field("notes", "Notes", v.notes, "textarea", true);
    }
    if (type === "stockMoves") {
      title = "Stock movement";
      fields =
        (v.deliveryId
          ? '<input type="hidden" name="deliveryId" value="' +
            esc(v.deliveryId) +
            '"><input type="hidden" name="deliveryLine" value="' +
            esc(v.deliveryLine) +
            '"><p class="full help">Verify product, warehouse and previous manual issues before saving this dispatch.</p>'
          : "") +
        select("warehouseId", "Warehouse", v.warehouseId, warehouseOptions()) +
        select(
          "productId",
          "Product / catalog item",
          v.productId,
          productOptions(),
        ) +
        select("type", "Movement type", v.type || "Receipt", stockTypes) +
        field(
          "qty",
          "Quantity (product unit)",
          v.qty ?? 1,
          "number",
          false,
          'required min="0.0001" step="0.0001"',
        ) +
        field(
          "date",
          "Movement date",
          v.date || today(),
          "date",
          false,
          "required",
        ) +
        field("reference", "PO / DR / adjustment reference", v.reference) +
        field("notes", "Notes / reason", v.notes, "textarea", true);
    }
    if (type === "customerOrders") {
      title = "Customer purchase order";
      fields =
        field(
          "reference",
          "Customer PO number",
          v.reference,
          "text",
          false,
          "required",
        ) +
        branchSelect(v.branchId) +
        select(
          "quoteId",
          "Linked accepted quotation",
          v.quoteId,
          acceptedOptions(),
        ) +
        '<div class="field"><label>Quotation data</label>' +
        btn("customer-import", "Import linked quotation", "outline") +
        "</div>" +
        select("projectId", "Project", v.projectId, projectOptions()) +
        field("projectName", "Project name", v.projectName) +
        field(
          "client",
          "Customer / account",
          v.client,
          "text",
          false,
          "required",
        ) +
        select(
          "currency",
          "Order currency",
          currencyCode(v.currency),
          currencyOptions,
        ) +
        field(
          "amount",
          "Customer PO total (incl. tax, if applicable)",
          v.amount ?? 0,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field(
          "date",
          "Order date",
          v.date || today(),
          "date",
          false,
          "required",
        ) +
        field(
          "deliveryDate",
          "Required delivery date",
          v.deliveryDate || addDays(30),
          "date",
        ) +
        select(
          "status",
          "Order stage",
          v.status || "Received",
          customerStatuses,
        ) +
        field(
          "notes",
          "Delivery instructions / order notes",
          v.notes,
          "textarea",
          true,
        );
    }
    if (type === "salesTargets") {
      title = "Sales target";
      fields =
        field(
          "name",
          "Target name (e.g., UAE Q1 project sales)",
          v.name,
          "text",
          false,
          "required",
        ) +
        branchSelect(v.branchId) +
        select(
          "currency",
          "Target currency",
          currencyCode(v.currency),
          currencyOptions,
        ) +
        field(
          "start",
          "Period from",
          v.start || today().slice(0, 4) + "-01-01",
          "date",
          false,
          "required",
        ) +
        field(
          "end",
          "Period to",
          v.end || today().slice(0, 4) + "-12-31",
          "date",
          false,
          "required",
        ) +
        select("basis", "Revenue basis", v.basis || "Awarded quotations", [
          "Awarded quotations",
          "Invoiced sales",
        ]) +
        field(
          "target",
          "Revenue target (before tax)",
          v.target ?? 0,
          "number",
          false,
          'min="0" step="0.01" required',
        ) +
        field(
          "quoteTarget",
          "Quotation count target",
          v.quoteTarget ?? 0,
          "number",
          false,
          'min="0" step="1"',
        ) +
        field(
          "winTarget",
          "Win-rate target (%)",
          v.winTarget ?? 0,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field("salesperson", "Salesperson (blank = all)", v.salesperson) +
        field("notes", "Notes", v.notes, "textarea", true);
    }
    openModal(
      (id ? "Edit " : "New ") + title.toLowerCase(),
      "Update the record and save it to your workspace.",
      '<form id="erp-form" class="form-grid">' + fields + "</form>",
      (id
        ? '<div class="left">' +
          btn("erp-delete", "Delete", "ghost danger") +
          "</div>"
        : "") +
        btn("close-modal", "Cancel", "outline") +
        btn("erp-save", "Save " + title.toLowerCase()),
      false,
    );
  }
  function erpRecordData() {
    const f = $("#erp-form");
    if (!f.reportValidity()) return null;
    const d = Object.fromEntries(new FormData(f));
    d.id = erpEditing || uid();
    if (erpType === "stockMoves") {
      const p = find("products", d.productId),
        w = find("warehouses", d.warehouseId);
      if (!p || !w) {
        showToast("Choose a warehouse and a product.");
        return null;
      }
      if (branchOf(p) && branchOf(p) !== branchOf(w)) {
        showToast("Product branch does not match warehouse branch.");
        return null;
      }
      d.qty = qround(d.qty);
      d.branchId = branchOf(w);
      const next = [...S.stockMoves.filter((m) => m.id !== d.id), d];
      const old = find("stockMoves", d.id);
      if (
        !stockConsistent(next, d.productId, d.warehouseId) ||
        (old && !stockConsistent(next, old.productId, old.warehouseId))
      ) {
        showToast(
          "Movement would make the recorded stock balance negative. Check quantities and dates.",
        );
        return null;
      }
    }
    if (erpType === "customerOrders") {
      d.amount = round(num(d.amount));
      if (d.deliveryDate && d.deliveryDate < d.date) {
        showToast("Delivery date is before order date.");
        return null;
      }
      const q = find("quotes", d.quoteId);
      if (
        q &&
        (currencyCode(q.currency) !== currencyCode(d.currency) ||
          branchOf(q) !== d.branchId)
      ) {
        showToast(
          "The order must use the linked quotation’s branch and currency.",
        );
        return null;
      }
    }
    if (erpType === "salesTargets") {
      if (d.end < d.start) {
        showToast("The target period is invalid.");
        return null;
      }
      d.target = round(num(d.target));
      d.quoteTarget = Math.floor(num(d.quoteTarget));
      d.winTarget = pct(d.winTarget);
    }
    return d;
  }

  let docDraft = null,
    docType = "invoices",
    docEditing = null,
    docPreview = null,
    docBack = null,
    arCurrency = "PHP";
  const docStatuses = {
    invoices: ["Draft", "Issued", "Void"],
    deliveries: ["Draft", "Dispatched", "Delivered", "Cancelled"],
  };
  function docCode(type) {
    const prefix = type === "invoices" ? "INV" : "DR",
      year = today().slice(0, 4);
    let n = 1;
    while (
      S[type].some(
        (d) =>
          d.code === prefix + "-" + year + "-" + String(n).padStart(3, "0"),
      )
    )
      n++;
    return prefix + "-" + year + "-" + String(n).padStart(3, "0");
  }
  function docLine() {
    return {
      id: uid(),
      name: "",
      spec: "",
      unit: "sqm",
      qty: 1,
      price: 0,
      discount: 0,
    };
  }
  function copyDocLines(q) {
    return (q.lines || []).map((l) => ({
      ...docLine(),
      productId: l.productId || "",
      name: l.name,
      spec: [l.brand, l.spec].filter(Boolean).join(" · "),
      unit: l.unit,
      qty: num(l.qty),
      price: num(l.price),
      discount: pct(l.discount),
    }));
  }
  function docNew(type, link = "") {
    const q = link ? find("quotes", link) : null,
      inv = link ? find("invoices", link) : null,
      order = link ? find("customerOrders", link) : null,
      source = q || inv || (order ? find("quotes", order.quoteId) : null);
    if (order && !source) {
      return {
        ...docNew(type),
        orderId: order.id,
        branchId: branchOf(order),
        currency: currencyCode(order.currency),
        projectId: order.projectId,
        projectName: order.projectName,
        client: order.client,
        customerPO: order.reference,
      };
    }
    return {
      id: uid(),
      code: docCode(type),
      branchId: order
        ? branchOf(order)
        : source
          ? branchOf(source)
          : branchIdForNew(),
      currency: source
        ? currencyCode(source.currency)
        : branchCurrency(branchIdForNew()),
      quoteId: q?.id || order?.quoteId || inv?.quoteId || "",
      invoiceId: inv?.id || "",
      orderId: order?.id || "",
      projectId: source?.projectId || order?.projectId || "",
      projectName: q
        ? customerProject(q)
        : source?.projectName || order?.projectName || "",
      client: source?.client || order?.client || "",
      clientAddress: source?.clientAddress || "",
      customerPO: order?.reference || source?.customerPO || "",
      salesperson: source?.salesperson || "",
      date: today(),
      dueDate: addDays(30),
      status: "Draft",
      terms:
        source?.terms || "40% upon order confirmation; 60% prior to delivery.",
      discount: source?.discount || 0,
      tax: source?.tax || 0,
      notes: "",
      receivedBy: "",
      vehicle: "",
      warehouseId: "",
      lines: source ? copyDocLines(source) : [docLine()],
    };
  }
  function postedEntry(invId) {
    return S.accountEntries.find(
      (e) => e.originInvoiceId === invId && e.type === "Sales invoice",
    );
  }
  function allocatedFor(entryId, data = S, exclude = "") {
    return sum(
      data.accountEntries.filter(
        (e) => e.settles === entryId && e.id !== exclude,
      ),
      (e) => e.amount,
    );
  }
  function dueAmount(e) {
    return round(num(e.amount) + num(e.tax));
  }
  function balanceOf(e, data = S) {
    return round(dueAmount(e) - allocatedFor(e.id, data));
  }
  function salesDocPage(type) {
    const inv = type === "invoices",
      list = scope(S[type]).filter(
        (d) =>
          (filter === "All" || d.status === filter) &&
          match(d.code, d.client, d.projectName, d.customerPO, d.notes),
      );
    return (
      head(
        inv ? "Invoices" : "Delivery receipts",
        inv
          ? "Prepare customer commercial invoices, track due dates, and post issued invoices to management accounting."
          : "Prepare customer delivery receipts from quotations or invoices and track dispatch and receipt.",
        "doc-new",
        inv ? "+ New invoice" : "+ New delivery receipt",
      ) +
      '<div class="tabs">' +
      ["All", ...docStatuses[type]].map(tab).join("") +
      '</div><div class="card">' +
      searchbar("Search documents, client or project…") +
      cardList(
        list,
        inv
          ? [
              "Invoice / project",
              "Customer",
              "Issued / due",
              "Status",
              "Invoice total",
              "Outstanding",
              "",
            ]
          : [
              "Receipt / project",
              "Customer",
              "Delivery date",
              "Status",
              "Received by",
              "",
            ],
        (d) => {
          const e = inv ? postedEntry(d.id) : null;
          return inv
            ? row(
                name(d.code, d.projectName),
                name(d.client, branchName(branchOf(d))),
                name(fmt(d.date), fmt(d.dueDate)),
                tag(d.status) + (e ? " " + tag("Posted") : ""),
                money(totals(d).total, d.currency),
                e ? money(balanceOf(e), d.currency) : "Not posted",
                btn(
                  "doc-edit",
                  "Edit",
                  "outline small",
                  'data-id="' + esc(d.id) + '" data-type="invoices"',
                ) +
                  " " +
                  btn(
                    "doc-summary",
                    "Summary",
                    "outline small",
                    'data-id="' + esc(d.id) + '" data-type="invoices"',
                  ) +
                  " " +
                  (e
                    ? btn(
                        "invoice-unpost",
                        "Unpost",
                        "outline small",
                        'data-id="' + esc(d.id) + '"',
                      )
                    : d.status === "Issued"
                      ? btn(
                          "invoice-post",
                          "Post invoice",
                          "outline small",
                          'data-id="' + esc(d.id) + '"',
                        )
                      : "") +
                  " " +
                  btn(
                    "delivery-from-invoice",
                    "Delivery",
                    "outline small",
                    'data-id="' + esc(d.id) + '"',
                  ),
              )
            : row(
                name(d.code, d.projectName),
                name(d.client, branchName(branchOf(d))),
                fmt(d.date),
                tag(d.status),
                esc(d.receivedBy || "—"),
                btn(
                  "doc-edit",
                  "Edit",
                  "outline small",
                  'data-id="' + esc(d.id) + '" data-type="deliveries"',
                ) +
                  " " +
                  btn(
                    "doc-summary",
                    "Summary",
                    "outline small",
                    'data-id="' + esc(d.id) + '" data-type="deliveries"',
                  ) +
                  issueButtons(d),
              );
        },
        inv
          ? "Create an invoice for an accepted quotation or customer order."
          : "Create a delivery receipt for supply materials and quantities.",
        "doc-new",
        inv ? "Create invoice" : "Create delivery receipt",
      ) +
      '</div><p class="help report-note">' +
      (inv
        ? "These documents support your internal commercial workflow; configure compliant official invoice requirements with your accountant and relevant local authority. Posting is explicit and does not record cash receipt."
        : "Use Issue stock on dispatched or delivered receipts. Check existing manual movements first.") +
      "</p>"
    );
  }
  function invoicesPage() {
    return salesDocPage("invoices");
  }
  function deliveriesPage() {
    return salesDocPage("deliveries");
  }
  function openDoc(type, id = null, link = "") {
    if (type === "invoices" && id && postedEntry(id)) {
      showToast(
        "This invoice is posted to accounting. Unpost it before editing; allocated receipts must first be unlinked.",
      );
      return;
    }
    docType = type;
    docEditing = id;
    docDraft = id ? structuredClone(find(type, id)) : docNew(type, link);
    docDraft.currency = currencyCode(docDraft.currency);
    modalType = "erp-doc";
    renderDoc();
  }
  function docLineRows() {
    const inv = docType === "invoices";
    return docDraft.lines
      .map((l, i) => {
        const input = (k, t, extra = "") =>
          '<input aria-label="' +
          esc(k) +
          " item " +
          (i + 1) +
          '" data-doc-row="' +
          i +
          '" data-doc-key="' +
          k +
          '" type="' +
          t +
          '" value="' +
          esc(l[k]) +
          '" ' +
          extra +
          ">";
        return (
          '<tr><td class="desc">' +
          input("name", "text", 'required placeholder="Supply material"') +
          input("spec", "text", 'placeholder="Brand, size and finish"') +
          '</td><td><select aria-label="Unit" data-doc-row="' +
          i +
          '" data-doc-key="unit">' +
          opt(units, l.unit) +
          "</select></td><td>" +
          input("qty", "number", 'required min="0.0001" step="0.0001"') +
          "</td>" +
          (inv
            ? "<td>" +
              input("price", "number", 'required min="0" step="0.01"') +
              "</td><td>" +
              input("discount", "number", 'min="0" max="100" step="0.1"') +
              '</td><td><b id="doc-line-' +
              i +
              '">' +
              money(
                round(num(l.qty) * num(l.price) * (1 - pct(l.discount) / 100)),
                docDraft.currency,
              ) +
              "</b></td>"
            : "") +
          '<td><button type="button" class="icon danger" data-action="doc-remove-line" data-row="' +
          i +
          '" aria-label="Remove item">×</button></td></tr>'
        );
      })
      .join("");
  }
  function invoiceTotals(d) {
    const t = totals(d);
    return (
      '<div class="amount-row"><span>Item subtotal</span><b>' +
      money(t.subtotal, d.currency) +
      '</b></div><div class="amount-row"><span>Discount</span><b>− ' +
      money(t.discount, d.currency) +
      '</b></div><div class="amount-row"><span>Net before tax</span><b>' +
      money(t.net, d.currency) +
      '</b></div><div class="amount-row"><span>Tax (' +
      pct(d.tax) +
      "%)</span><b>" +
      money(t.tax, d.currency) +
      '</b></div><div class="amount-row total"><span>Total</span><b>' +
      money(t.total, d.currency) +
      "</b></div>"
    );
  }
  function renderDoc() {
    const d = docDraft,
      inv = docType === "invoices",
      type = inv ? "invoice" : "delivery receipt",
      linkOpts = inv
        ? acceptedOptions()
        : [
            ["", "No linked invoice"],
            ...scope(S.invoices).map((i) => [i.id, i.code + " · " + i.client]),
          ];
    openModal(
      (docEditing ? "Edit " : "New ") + type,
      "Create a customer-facing " +
        type +
        ". Verify all commercial and delivery details before issuing.",
      '<form id="sales-doc-form"><div class="form-grid">' +
        field("code", "Document number", d.code, "text", false, "required") +
        branchSelect(d.branchId) +
        select("status", "Document status", d.status, docStatuses[docType]) +
        select(
          "currency",
          "Currency",
          currencyCode(d.currency),
          currencyOptions,
        ) +
        select(
          "quoteId",
          "Linked accepted quotation",
          d.quoteId,
          acceptedOptions(),
        ) +
        select(
          inv ? "orderId" : "invoiceId",
          inv ? "Customer PO record" : "Linked invoice",
          inv ? d.orderId : d.invoiceId,
          inv
            ? [
                ["", "No customer PO"],
                ...scope(S.customerOrders).map((o) => [
                  o.id,
                  o.reference + " · " + o.client,
                ]),
              ]
            : linkOpts,
        ) +
        '<div class="full">' +
        btn(
          "doc-import",
          "Import linked document supply items",
          "outline small",
        ) +
        "</div>" +
        select("projectId", "Project", d.projectId, projectOptions()) +
        field("projectName", "Project name", d.projectName) +
        field(
          "client",
          "Customer / company",
          d.client,
          "text",
          false,
          "required",
        ) +
        field("customerPO", "Customer PO / reference", d.customerPO) +
        field("salesperson", "Sales representative", d.salesperson) +
        field(
          "date",
          inv ? "Invoice date" : "Delivery date",
          d.date,
          "date",
          false,
          "required",
        ) +
        (inv
          ? field(
              "dueDate",
              "Payment due date",
              d.dueDate,
              "date",
              false,
              "required",
            )
          : select(
              "warehouseId",
              "Dispatch warehouse (optional)",
              d.warehouseId,
              warehouseOptions(),
            ) +
            field("receivedBy", "Received by / consignee", d.receivedBy) +
            field("vehicle", "Vehicle / delivery reference", d.vehicle)) +
        field(
          "clientAddress",
          inv ? "Billing / project address" : "Delivery address",
          d.clientAddress,
          "textarea",
          true,
        ) +
        (inv
          ? field("terms", "Payment terms", d.terms, "text", true, "required")
          : "") +
        '</div><div class="section-caption">Supply items ' +
        btn("doc-add-line", "+ Add item", "outline small") +
        '</div><div class="line-table po-lines"><table><thead><tr><th>Material / specification</th><th>Unit</th><th>Quantity</th>' +
        (inv
          ? '<th>Unit price (<span class="doc-currency">' +
            esc(d.currency) +
            "</span>)</th><th>Discount %</th><th>Amount</th>"
          : "") +
        '<th></th></tr></thead><tbody id="doc-lines">' +
        docLineRows() +
        '</tbody></table></div><div class="section-caption">Notes &amp; terms</div><div class="quote-grid"><div class="form-grid">' +
        (inv
          ? field(
              "discount",
              "Overall discount (%)",
              d.discount,
              "number",
              false,
              'min="0" max="100" step="0.1"',
            ) +
            field(
              "tax",
              "Tax / VAT (%)",
              d.tax,
              "number",
              false,
              'min="0" max="100" step="0.1"',
            )
          : "") +
        field("notes", "Notes / instructions", d.notes, "textarea", true) +
        "</div>" +
        (inv
          ? '<div class="quote-totals" id="doc-totals">' +
            invoiceTotals(d) +
            "</div>"
          : '<p class="help">Record actual inventory issues separately after dispatch. This delivery document does not adjust stock.</p>') +
        "</div></form>",
      (docEditing
        ? '<div class="left">' +
          btn("doc-delete", "Delete", "ghost danger") +
          "</div>"
        : "") +
        btn("doc-preview", "Preview document", "outline") +
        btn("doc-save", "Save " + type),
      true,
    );
  }
  function refreshDoc() {
    if (!docDraft) return;
    root
      .querySelectorAll(".doc-currency")
      .forEach((e) => (e.textContent = docDraft.currency));
    if (docType === "invoices") {
      docDraft.lines.forEach((l, i) => {
        const e = $("#doc-line-" + i);
        if (e)
          e.textContent = money(
            round(num(l.qty) * num(l.price) * (1 - pct(l.discount) / 100)),
            docDraft.currency,
          );
      });
      paint($("#doc-totals"), invoiceTotals(docDraft));
    }
  }
  function docChange(e) {
    if (
      modalType !== "erp-doc" ||
      !docDraft ||
      !e.target.closest("#sales-doc-form")
    )
      return;
    const el = e.target;
    if (el.dataset.docRow !== undefined) {
      let l = docDraft.lines[+el.dataset.docRow],
        k = el.dataset.docKey;
      l[k] = ["qty", "price", "discount"].includes(k)
        ? num(el.value)
        : el.value;
      refreshDoc();
      return;
    }
    const k = el.name;
    if (!(k in docDraft)) return;
    if (
      k === "currency" &&
      docType === "invoices" &&
      docDraft.currency !== el.value &&
      docDraft.lines.some((l) => num(l.price)) &&
      !confirm("Changing currency does not convert prices. Continue?")
    ) {
      el.value = docDraft.currency;
      return;
    }
    docDraft[k] = ["discount", "tax"].includes(k) ? pct(el.value) : el.value;
    refreshDoc();
  }
  function docValid() {
    if (!$("#sales-doc-form").reportValidity()) return false;
    if (
      !docDraft.lines.length ||
      docDraft.lines.some((l) => !l.name.trim() || num(l.qty) <= 0)
    ) {
      showToast("Add at least one named supply item with positive quantity.");
      return false;
    }
    if (docType === "invoices" && docDraft.dueDate < docDraft.date) {
      showToast("Due date cannot precede invoice date.");
      return false;
    }
    if (docDraft.quoteId) {
      const q = find("quotes", docDraft.quoteId);
      if (q && branchOf(q) !== docDraft.branchId) {
        showToast("Linked quotation must use the same business branch.");
        return false;
      }
    }
    if (docDraft.orderId) {
      const o = find("customerOrders", docDraft.orderId);
      if (
        o &&
        (branchOf(o) !== docDraft.branchId ||
          !sameCurrency(o, docDraft.currency))
      ) {
        showToast(
          "Linked customer order must use the same branch and currency.",
        );
        return false;
      }
    }
    if (docDraft.invoiceId) {
      const i = find("invoices", docDraft.invoiceId);
      if (i && branchOf(i) !== docDraft.branchId) {
        showToast("Linked invoice must use the same branch.");
        return false;
      }
    }
    if (
      S[docType].some((d) => d.code === docDraft.code && d.id !== docDraft.id)
    ) {
      showToast("Document number already used.");
      return false;
    }
    return true;
  }
  function docPaper(d, type) {
    const inv = type === "invoices",
      label = inv ? "COMMERCIAL INVOICE" : "DELIVERY RECEIPT";
    return (
      '<article class="quote-paper"><div class="paper-brand">' +
      logoWordmark() +
      "<aside><strong>" +
      label +
      "</strong><small>" +
      esc(d.code) +
      '</small></aside></div><div class="paper-info"><div><b>Customer</b>' +
      esc(d.client) +
      "</div><div><b>Project</b>" +
      esc(d.projectName || projectName(d.projectId)) +
      "</div><div><b>Business branch</b>" +
      esc(branchName(branchOf(d))) +
      "</div><div><b>Customer PO / reference</b>" +
      esc(d.customerPO || "—") +
      "</div><div><b>" +
      (inv ? "Invoice date / payment due" : "Delivery date") +
      "</b>" +
      fmt(d.date) +
      (inv ? " / " + fmt(d.dueDate) : "") +
      "</div><div><b>" +
      (inv ? "Project / billing address" : "Delivery address") +
      "</b>" +
      esc(d.clientAddress || "—") +
      "</div></div>" +
      table(
        inv
          ? [
              "Material / specification",
              "Unit",
              "Quantity",
              "Unit price",
              "Discount",
              "Amount",
            ]
          : ["Material / specification", "Unit", "Quantity"],
        d.lines.map((l) =>
          inv
            ? row(
                name(l.name, l.spec),
                esc(l.unit),
                qtyfmt(l.qty),
                money(l.price, d.currency),
                pct(l.discount) + "%",
                money(
                  round(
                    num(l.qty) * num(l.price) * (1 - pct(l.discount) / 100),
                  ),
                  d.currency,
                ),
              )
            : row(name(l.name, l.spec), esc(l.unit), qtyfmt(l.qty)),
        ),
      ) +
      (inv
        ? '<div class="paper-summary">' +
          invoiceTotals(d) +
          '</div><div class="paper-terms"><b>Payment terms</b>' +
          esc(d.terms) +
          "</div>"
        : '<div class="paper-info" style="margin-top:24px"><div><b>Received by</b>' +
          esc(d.receivedBy || "________________________") +
          "</div><div><b>Vehicle / reference</b>" +
          esc(d.vehicle || "________________________") +
          '</div></div><div class="signature-grid"><div>Delivered by: _______________________</div><div>Received in good condition by: _______________________</div></div>') +
      (d.notes
        ? '<div class="paper-terms"><b>Notes / instructions</b>' +
          esc(d.notes) +
          "</div>"
        : "") +
      '<div class="paper-footer">TILES &amp; MORE Construction Materials Trading' +
      (inv
        ? " · All amounts in " + esc(currencyCode(d.currency))
        : " · Quantity acknowledgment") +
      "</div></article>"
    );
  }
  function previewDoc(d, type, fromDraft = false) {
    docPreview = { d: structuredClone(d), type };
    docBack = fromDraft
      ? { draft: structuredClone(docDraft), type: docType, editing: docEditing }
      : null;
    modalType = "erp-doc-summary";
    openModal(
      type === "invoices" ? "Invoice summary" : "Delivery receipt summary",
      "Print or save a PDF of the customer-facing document.",
      docPaper(d, type),
      btn(
        fromDraft ? "doc-back" : "close-modal",
        fromDraft ? "Back to editor" : "Close",
        "outline",
      ) + btn("doc-print", "Print / Save PDF"),
      true,
    );
  }
  function invoiceEntry(d) {
    const t = totals(d);
    return {
      id: uid(),
      type: "Sales invoice",
      originInvoiceId: d.id,
      linked: "inv:" + d.id,
      branchId: branchOf(d),
      projectId: d.projectId || "",
      salesperson: d.salesperson || "",
      date: d.date,
      dueDate: d.dueDate,
      currency: currencyCode(d.currency),
      reference: d.code,
      counterparty: d.client,
      category: "Commercial invoice",
      amount: t.net,
      tax: t.tax,
      notes: "Posted from commercial invoice " + d.code,
    };
  }
  function arApData(r, data = S) {
    data = {
      ...data,
      accountEntries: data.accountEntries.filter((e) => e.date <= today()),
    };
    let rows = scope(data.accountEntries, r.branch).filter((e) =>
        sameCurrency(e, r.currency),
      ),
      docs = rows
        .filter((e) => ["Sales invoice", "Supplier bill"].includes(e.type))
        .map((e) => ({
          e,
          balance: balanceOf(e, data),
          overdue: !!e.dueDate && e.dueDate < today() && balanceOf(e, data) > 0,
          allocated: allocatedFor(e.id, data),
        })),
      ar = docs.filter((x) => x.e.type === "Sales invoice"),
      ap = docs.filter((x) => x.e.type === "Supplier bill"),
      unallocated = rows.filter(
        (e) =>
          ["Customer receipt", "Supplier payment"].includes(e.type) &&
          !e.settles,
      );
    return {
      ar,
      ap,
      receivables: sum(ar, (x) => x.balance),
      payables: sum(ap, (x) => x.balance),
      overdueAR: sum(
        ar.filter((x) => x.overdue),
        (x) => x.balance,
      ),
      overdueAP: sum(
        ap.filter((x) => x.overdue),
        (x) => x.balance,
      ),
      unallocated,
    };
  }
  function arApPage() {
    let r = { currency: arCurrency, branch: activeBranch },
      d = arApData(r),
      c = r.currency;
    const balanceTable = (list, label) =>
      card(
        label,
        "Balances from posted/recorded invoices and bills, less allocated payments",
        list.length
          ? table(
              [
                "Reference / counterparty",
                "Due date",
                "Total document",
                "Allocated payments",
                "Outstanding",
                "Status",
                "",
              ],
              list.map(({ e, balance, overdue, allocated }) =>
                row(
                  name(e.reference, e.counterparty),
                  fmt(e.dueDate),
                  money(dueAmount(e), c),
                  money(allocated, c),
                  money(balance, c),
                  tag(
                    balance <= 0
                      ? "Settled"
                      : overdue
                        ? "Overdue"
                        : "Outstanding",
                  ),
                  balance > 0
                    ? btn(
                        "account-settle",
                        e.type === "Sales invoice"
                          ? "Record receipt"
                          : "Record payment",
                        "outline small",
                        'data-id="' + esc(e.id) + '"',
                      )
                    : "—",
                ),
              ),
            )
          : empty(
              "No documents",
              "Post sales invoices or record supplier bills in accounting.",
            ),
      );
    return (
      head(
        "Receivables & payables",
        "Monitor due dates and track customer receipts and supplier settlements against specific accounting documents.",
      ) +
      '<div class="report-controls"><div class="field"><label for="ar-currency">Currency</label><select id="ar-currency">' +
      opt(currencyOptions, c) +
      '</select></div><div class="actions">' +
      btn("arap-csv", "Export balances", "outline") +
      '</div></div><div class="stats report-stats">' +
      reportAmount(
        "Accounts receivable",
        d.receivables,
        c,
        "Document-level balances",
      ) +
      reportAmount(
        "Accounts payable",
        d.payables,
        c,
        "Document-level balances",
      ) +
      reportAmount(
        "Overdue receivable",
        d.overdueAR,
        c,
        "Past expected due date",
      ) +
      reportAmount(
        "Overdue payable",
        d.overdueAP,
        c,
        "Past expected due date",
      ) +
      "</div>" +
      balanceTable(d.ar, "Customer invoices") +
      '<div class="report-gap"></div>' +
      balanceTable(d.ap, "Supplier bills") +
      '<div class="report-gap"></div>' +
      card(
        "Unallocated payments",
        "Unallocated receipts or supplier payments affect accounting cash balances but do not settle specific invoices or bills.",
        d.unallocated.length
          ? table(
              ["Date", "Type", "Reference", "Party", "Amount", ""],
              d.unallocated.map((e) =>
                row(
                  fmt(e.date),
                  esc(e.type),
                  esc(e.reference),
                  esc(e.counterparty || "—"),
                  money(e.amount, c),
                  btn(
                    "edit-account",
                    "Allocate / edit",
                    "outline small",
                    'data-id="' + esc(e.id) + '"',
                  ),
                ),
              ),
            )
          : empty(
              "No unallocated payments",
              "Every allocated payment is matched to an invoice or bill.",
            ),
      )
    );
  }
  function settlementOptions() {
    return [
      ["", "Unallocated / not settling a document"],
      ...scope(S.accountEntries)
        .filter((e) => ["Sales invoice", "Supplier bill"].includes(e.type))
        .map((e) => [
          e.id,
          e.type +
            " · " +
            (e.reference || "") +
            " · " +
            (e.counterparty || "") +
            " · " +
            currencyCode(e.currency) +
            " · balance " +
            money(balanceOf(e), e.currency),
        ]),
    ];
  }
  function settlementValid(e) {
    if (e.settles) {
      const target = find("accountEntries", e.settles);
      const correct =
        e.type === "Customer receipt"
          ? "Sales invoice"
          : e.type === "Supplier payment"
            ? "Supplier bill"
            : "";
      if (
        !target ||
        target.type !== correct ||
        !sameCurrency(target, e.currency) ||
        branchOf(target) !== e.branchId
      ) {
        showToast(
          "Select a matching invoice or bill in the same branch and currency.",
        );
        return false;
      }
      if (
        num(e.amount) >
        round(dueAmount(target) - allocatedFor(target.id, S, e.id))
      ) {
        showToast(
          "Allocated payment exceeds the remaining document balance. Record any advance as unallocated.",
        );
        return false;
      }
      e.projectId = target.projectId || e.projectId;
      if (!e.counterparty) e.counterparty = target.counterparty;
    }
    if (["Sales invoice", "Supplier bill"].includes(e.type)) {
      if (e.dueDate && e.dueDate < e.date) {
        showToast("Due date cannot precede transaction date.");
        return false;
      }
      if (allocatedFor(e.id) > dueAmount(e)) {
        showToast(
          "Document amount cannot be less than payments already allocated.",
        );
        return false;
      }
    }
    return true;
  }

  let costingDraft = null,
    costingEditing = null;
  function importCalc(c) {
    const qty = num(c.qty),
      rate = num(c.fx),
      goods = round(qty * num(c.foreignUnit) * rate),
      freight = round(num(c.freight)),
      insurance = round(num(c.insurance)),
      basis = round(goods + freight + insurance),
      duty = round((basis * pct(c.dutyRate)) / 100),
      tax = round(((basis + duty) * pct(c.taxRate)) / 100),
      clearance = round(num(c.clearance)),
      other = round(num(c.other)),
      cash = round(basis + duty + tax + clearance + other),
      landed = round(cash - (c.recoverableTax ? tax : 0)),
      unit = qty ? round(landed / qty) : 0,
      margin = Math.min(99.9, pct(c.margin)),
      price = round(unit / (1 - margin / 100));
    return {
      qty,
      goods,
      freight,
      insurance,
      basis,
      duty,
      tax,
      clearance,
      other,
      cash,
      landed,
      unit,
      price,
      margin,
    };
  }
  function importNew() {
    return {
      id: uid(),
      name: "",
      branchId: branchIdForNew(),
      supplierId: "",
      productId: "",
      foreignCurrency: "USD",
      currency: branchCurrency(branchIdForNew()),
      fx: 1,
      qty: 1,
      unit: "sqm",
      foreignUnit: 0,
      freight: 0,
      insurance: 0,
      dutyRate: 0,
      taxRate: 0,
      clearance: 0,
      other: 0,
      recoverableTax: false,
      margin: 25,
      date: today(),
      notes: "",
    };
  }
  function costingPage() {
    const rows = scope(S.importCostings).filter((c) =>
      match(
        c.name,
        find("suppliers", c.supplierId)?.name,
        find("products", c.productId)?.name,
        c.notes,
      ),
    );
    return (
      head(
        "Import costing",
        "Calculate landed costs and indicative selling prices from supplier quotes, freight, customs and exchange-rate inputs.",
        "costing-new",
        "+ New import costing",
      ) +
      '<div class="card">' +
      searchbar("Search import costings…") +
      cardList(
        rows,
        [
          "Shipment / product",
          "Supplier",
          "Quantity",
          "Exchange rate",
          "Landed unit cost",
          "Target price",
          "",
        ],
        (c) =>
          row(
            name(c.name, find("products", c.productId)?.name),
            esc(find("suppliers", c.supplierId)?.name || "—"),
            qtyfmt(c.qty) + " " + esc(c.unit),
            esc(c.foreignCurrency + " 1 = " + c.currency + " " + c.fx),
            money(importCalc(c).unit, c.currency),
            money(importCalc(c).price, c.currency),
            btn(
              "costing-edit",
              "Edit",
              "outline small",
              'data-id="' + esc(c.id) + '"',
            ) +
              " " +
              btn(
                "costing-export",
                "CSV",
                "outline small",
                'data-id="' + esc(c.id) + '"',
              ),
          ),
        "Create an import cost estimate with your actual supplier and logistics figures.",
        "costing-new",
        "New import costing",
      ) +
      '</div><p class="help report-note">This is a planning calculator using a simplified customs-base assumption. Confirm actual customs value, duties, tax treatment and applicable exchange rate with your broker or accountant. No exchange rates or tax rates are fetched automatically.</p>'
    );
  }
  function costingTotals(c) {
    const t = importCalc(c),
      m = (v) => money(v, c.currency),
      r = (label, value) =>
        '<div class="amount-row"><span>' +
        esc(label) +
        "</span><b>" +
        m(value) +
        "</b></div>";
    return (
      r("Goods converted to costing currency", t.goods) +
      r("Freight + insurance", t.freight + t.insurance) +
      r("Illustrative customs value", t.basis) +
      r("Customs duty", t.duty) +
      r("Import tax", t.tax) +
      r("Clearance + other costs", t.clearance + t.other) +
      r("Total cash outlay", t.cash) +
      r("Recoverable tax excluded", c.recoverableTax ? t.tax : 0) +
      '<div class="amount-row total"><span>Landed cost</span><b>' +
      m(t.landed) +
      "</b></div>" +
      r("Landed cost per " + c.unit, t.unit) +
      '<div class="amount-row highlight"><span>Target selling price / ' +
      esc(c.unit) +
      "</span><b>" +
      m(t.price) +
      '</b></div><p class="help">Selling price = landed unit cost ÷ (1 − ' +
      t.margin.toFixed(1) +
      "% gross margin). Excludes sales tax.</p>"
    );
  }
  function openCosting(id = null) {
    costingEditing = id;
    costingDraft = id
      ? structuredClone(find("importCostings", id))
      : importNew();
    modalType = "erp-costing";
    renderCosting();
  }
  function renderCosting() {
    const d = costingDraft;
    openModal(
      costingEditing ? "Edit import costing" : "New import costing",
      "Enter supplier currency and a manual exchange rate, then estimate the landed cost and target selling price.",
      '<form id="costing-form"><div class="form-grid">' +
        field(
          "name",
          "Import costing reference / shipment",
          d.name,
          "text",
          false,
          "required",
        ) +
        branchSelect(d.branchId) +
        select("supplierId", "Supplier", d.supplierId, supplierOptions()) +
        select(
          "productId",
          "Catalog product (optional)",
          d.productId,
          productOptions(),
        ) +
        field("date", "Cost estimate date", d.date, "date", false, "required") +
        select("unit", "Quantity unit", d.unit, units) +
        select(
          "foreignCurrency",
          "Supplier invoice currency",
          d.foreignCurrency,
          currencyOptions,
        ) +
        select(
          "currency",
          "Landed cost currency",
          d.currency,
          currencyOptions,
        ) +
        field(
          "fx",
          "Exchange rate (costing currency per 1 supplier currency)",
          d.fx,
          "number",
          false,
          'required min="0.000001" step="any"',
        ) +
        field(
          "qty",
          "Quantity",
          d.qty,
          "number",
          false,
          'required min="0.0001" step="0.0001"',
        ) +
        field(
          "foreignUnit",
          "Supplier price / unit (supplier invoice currency)",
          d.foreignUnit,
          "number",
          false,
          'required min="0" step="0.01"',
        ) +
        field(
          "margin",
          "Target gross margin (%)",
          d.margin,
          "number",
          false,
          'min="0" max="99.9" step="0.1"',
        ) +
        '</div><div class="section-caption">Freight and import expenses (landed cost currency)</div><div class="quote-grid"><div class="form-grid">' +
        field(
          "freight",
          "Freight",
          d.freight,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field(
          "insurance",
          "Insurance",
          d.insurance,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field(
          "dutyRate",
          "Duty rate (%)",
          d.dutyRate,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field(
          "taxRate",
          "Import tax (%)",
          d.taxRate,
          "number",
          false,
          'min="0" max="100" step="0.1"',
        ) +
        field(
          "clearance",
          "Clearance / broker",
          d.clearance,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        field(
          "other",
          "Other local expenses",
          d.other,
          "number",
          false,
          'min="0" step="0.01"',
        ) +
        '<div class="full check-row"><input type="checkbox" name="recoverableTax" id="recoverable-tax" ' +
        (d.recoverableTax ? "checked" : "") +
        '><label for="recoverable-tax">Exclude recoverable import tax from landed cost</label></div>' +
        field(
          "notes",
          "Incoterms / assumptions / notes",
          d.notes,
          "textarea",
          true,
        ) +
        '</div><div class="quote-totals" id="costing-totals">' +
        costingTotals(d) +
        "</div></div></form>",
      (costingEditing
        ? '<div class="left">' +
          btn("costing-delete", "Delete", "ghost danger") +
          "</div>"
        : "") +
        btn("costing-apply", "Update sales selection prices", "outline") +
        btn("costing-save", "Save costing"),
      true,
    );
  }
  function costingChange(e) {
    if (
      modalType !== "erp-costing" ||
      !costingDraft ||
      !e.target.closest("#costing-form")
    )
      return;
    const k = e.target.name;
    if (!(k in costingDraft)) return;
    costingDraft[k] =
      k === "recoverableTax"
        ? e.target.checked
        : [
              "fx",
              "qty",
              "foreignUnit",
              "freight",
              "insurance",
              "dutyRate",
              "taxRate",
              "clearance",
              "other",
              "margin",
            ].includes(k)
          ? num(e.target.value)
          : e.target.value;
    if (k === "productId") {
      const p = find("products", costingDraft.productId);
      if (p) {
        costingDraft.unit = p.unit;
        $("#f-unit").value = p.unit;
      }
    }
    paint($("#costing-totals"), costingTotals(costingDraft));
  }
  function costingCsv(c) {
    const t = importCalc(c);
    return [
      ["TILES & MORE – Import costing", c.name, c.date],
      ["Supplier currency", c.foreignCurrency],
      ["Landed currency", c.currency],
      ["Exchange rate", c.fx],
      ["Quantity", c.qty],
      ["Unit", c.unit],
      ["Supplier unit price", c.foreignUnit],
      ["Goods converted", t.goods],
      ["Freight", t.freight],
      ["Insurance", t.insurance],
      ["Assumed customs value", t.basis],
      ["Duty", t.duty],
      ["Import tax", t.tax],
      ["Clearance", t.clearance],
      ["Other costs", t.other],
      ["Recoverable tax excluded", c.recoverableTax ? t.tax : 0],
      ["Cash outlay", t.cash],
      ["Landed cost", t.landed],
      ["Landed unit cost", t.unit],
      ["Target gross margin %", t.margin],
      ["Target selling price", t.price],
      ["Notes", c.notes],
    ];
  }
  function targetPerformance(t, data = S) {
    const b = t.branchId || "unassigned",
      r = {
        currency: t.currency,
        branch: b,
        start: t.start,
        end: t.end < today() ? t.end : today(),
      },
      who = (t.salesperson || "").trim().toLowerCase(),
      quotes = scope(data.quotes, b).filter(
        (q) =>
          q.kind === "Quotation" &&
          inPeriod(q.date, r) &&
          sameCurrency(q, t.currency) &&
          (!who || (q.salesperson || "").toLowerCase() === who),
      ),
      invoices = scope(data.accountEntries, b).filter(
        (e) =>
          e.type === "Sales invoice" &&
          inPeriod(e.date, r) &&
          sameCurrency(e, t.currency) &&
          (!who || (e.salesperson || "").toLowerCase() === who),
      ),
      accepted = quotes.filter((q) => q.status === "Accepted"),
      decided = quotes.filter((q) =>
        ["Accepted", "Rejected"].includes(q.status),
      ),
      revenue =
        t.basis === "Invoiced sales"
          ? sum(invoices, (e) => e.amount)
          : sum(accepted, (q) => totals(q).net),
      count = quotes.filter((q) => q.status !== "Cancelled").length,
      win = decided.length ? (accepted.length / decided.length) * 100 : 0;
    return {
      revenue,
      count,
      win,
      achievement: num(t.target) ? (revenue / num(t.target)) * 100 : 0,
      quoteAchievement: num(t.quoteTarget)
        ? (count / num(t.quoteTarget)) * 100
        : 0,
    };
  }
  function targetsPage() {
    const targets = scope(S.salesTargets).filter((t) =>
      match(t.name, t.salesperson, t.notes),
    );
    return (
      head(
        "Sales targets & KPIs",
        "Set monthly, quarterly or annual revenue, quotation-count and win-rate targets by branch, currency and sales representative.",
        "erp-new-target",
        "+ Sales target",
      ) +
      '<div class="card">' +
      searchbar("Search targets, sales representative…") +
      cardList(
        targets,
        [
          "Target / period",
          "Branch / basis",
          "Revenue target",
          "Actual to date",
          "Achievement",
          "Quote count / target",
          "Win rate / target",
          "",
        ],
        (t) => {
          const a = targetPerformance(t);
          return row(
            name(t.name, fmt(t.start) + " – " + fmt(t.end)),
            name(
              branchName(branchOf(t)),
              t.basis + (t.salesperson ? " · " + t.salesperson : ""),
            ),
            money(t.target, t.currency),
            money(a.revenue, t.currency),
            '<div class="mini-progress"><div class="track"><span style="width:' +
              Math.min(100, a.achievement) +
              '%"></span></div><b>' +
              a.achievement.toFixed(1) +
              "%</b></div>",
            a.count + " / " + num(t.quoteTarget),
            a.win.toFixed(1) + "% / " + pct(t.winTarget) + "%",
            btn(
              "erp-edit",
              "Edit",
              "outline small",
              'data-type="salesTargets" data-id="' + esc(t.id) + '"',
            ),
          );
        },
        "Set an annual, quarterly or monthly performance target. Actuals are calculated by your selected basis.",
        "erp-new-target",
        "Create target",
      ) +
      "</div>"
    );
  }
  function entryProject(e) {
    if (e.projectId) return e.projectId;
    if (!e.linked) return "";
    const [k, id] = e.linked.split(":"),
      doc =
        k === "q"
          ? find("quotes", id)
          : k === "po"
            ? find("purchaseOrders", id)
            : k === "inv"
              ? find("invoices", id)
              : null;
    return doc?.projectId || "";
  }
  function projectProfitData(currency, branch = activeBranch) {
    const groups = {},
      ensure = (id, n) =>
        groups[id] ||
        (groups[id] = {
          id,
          name: n,
          estimatedRevenue: 0,
          estimatedCost: 0,
          actualRevenue: 0,
          actualCost: 0,
          expense: 0,
          invoices: 0,
          costEntries: 0,
          quoteCount: 0,
        });
    for (const q of scope(S.quotes, branch).filter(
      (q) =>
        q.kind === "Quotation" &&
        q.status === "Accepted" &&
        sameCurrency(q, currency),
    )) {
      const id = q.projectId || "unassigned",
        x = ensure(
          id,
          q.projectId ? projectName(q.projectId) : "Unlinked projects",
        );
      const t = totals(q);
      x.estimatedRevenue = round(x.estimatedRevenue + t.net);
      x.estimatedCost = round(x.estimatedCost + t.cost);
      x.quoteCount++;
    }
    for (const e of scope(S.accountEntries, branch).filter(
      (e) =>
        sameCurrency(e, currency) &&
        [
          "Sales invoice",
          "Cost of goods sold",
          "Operating expense (paid)",
        ].includes(e.type),
    )) {
      const id = entryProject(e) || "unassigned",
        x = ensure(
          id,
          id === "unassigned" ? "Unlinked projects" : projectName(id),
        );
      if (e.type === "Sales invoice") {
        x.actualRevenue = round(x.actualRevenue + num(e.amount));
        x.invoices++;
      }
      if (e.type === "Cost of goods sold") {
        x.actualCost = round(x.actualCost + num(e.amount));
        x.costEntries++;
      }
      if (e.type === "Operating expense (paid)")
        x.expense = round(x.expense + num(e.amount));
    }
    return Object.values(groups).map((x) => ({
      ...x,
      estimatedGross: round(x.estimatedRevenue - x.estimatedCost),
      actualGross: round(x.actualRevenue - x.actualCost),
      actualOperating: round(x.actualRevenue - x.actualCost - x.expense),
    }));
  }
  function profitPage() {
    const c = profitCurrency,
      r = projectProfitData(c),
      valid = r.filter((x) => x.costEntries > 0);
    return (
      head(
        "Project profitability",
        "Compare awarded quotation economics against recorded invoiced sales, recognized material costs and paid expenses.",
      ) +
      '<div class="report-controls"><div class="field"><label for="profit-currency">Currency</label><select id="profit-currency">' +
      opt(currencyOptions, c) +
      "</select></div>" +
      btn("profit-csv", "Export profitability", "outline") +
      '</div><div class="stats report-stats">' +
      reportAmount(
        "Awarded net sales",
        sum(r, (x) => x.estimatedRevenue),
        c,
        "Accepted quotation value",
      ) +
      reportAmount(
        "Estimated gross profit",
        sum(r, (x) => x.estimatedGross),
        c,
        "Quotation cost basis",
      ) +
      reportAmount(
        "Actual invoiced sales",
        sum(r, (x) => x.actualRevenue),
        c,
        "Accounting entries excl. tax",
      ) +
      reportAmount(
        "Recorded gross profit",
        sum(valid, (x) => x.actualGross),
        c,
        "Projects with COGS entries only",
      ) +
      "</div>" +
      card(
        "Project profitability comparison",
        "All-time figures in selected currency · no exchange-rate conversion",
        r.length
          ? table(
              [
                "Project",
                "Awarded revenue",
                "Estimated COGS",
                "Estimated gross profit",
                "Invoiced revenue",
                "Actual COGS",
                "Actual gross profit",
                "Paid project expense",
                "Operating contribution",
              ],
              r.map((x) =>
                row(
                  name(x.name, x.quoteCount + " accepted quote(s)"),
                  money(x.estimatedRevenue, c),
                  money(x.estimatedCost, c),
                  money(x.estimatedGross, c),
                  money(x.actualRevenue, c),
                  x.costEntries ? money(x.actualCost, c) : "Not recorded",
                  x.costEntries ? money(x.actualGross, c) : "Pending COGS",
                  money(x.expense, c),
                  x.costEntries ? money(x.actualOperating, c) : "Incomplete",
                ),
              ),
            )
          : empty(
              "No project profitability data",
              "Accept a quotation and record invoices and direct material costs with project links.",
            ),
      ) +
      '<p class="help report-note">All accepted quotations are included, so mark superseded documents appropriately. Actual figures require accounting entries linked to the project. No actual gross profit is shown for projects without recorded cost of goods sold. Operating contribution excludes unallocated overheads, financing and taxes.</p>'
    );
  }
  function executiveDashboard() {
    const c = execCurrency,
      r = {
        currency: c,
        branch: activeBranch,
        start: today().slice(0, 4) + "-01-01",
        end: today(),
      },
      s = salesData(r),
      a = accountingData(r),
      bal = arApData(r),
      orders = scope(S.customerOrders).filter(
        (o) =>
          sameCurrency(o, c) && !["Delivered", "Cancelled"].includes(o.status),
      ),
      pos = scope(S.purchaseOrders).filter(
        (p) =>
          sameCurrency(p, c) &&
          !["Delivered", "Cancelled", "Draft"].includes(p.status),
      ),
      low = inventoryRows("all").filter(
        (x) => x.reorder > 0 && x.qty <= x.reorder,
      ),
      ts = scope(S.salesTargets).filter(
        (t) => sameCurrency(t, c) && t.start <= today() && t.end >= today(),
      );
    return (
      head(
        "Executive dashboard",
        "Your consolidated project sales, accounting, purchasing, inventory and commercial targets in one selected currency.",
      ) +
      '<div class="report-controls"><div class="field"><label for="exec-currency">Reporting currency</label><select id="exec-currency">' +
      opt(currencyOptions, c) +
      '</select></div><div class="field"><label>Period</label><span>' +
      fmt(r.start) +
      " – " +
      fmt(r.end) +
      '</span></div><div class="actions">' +
      btn("exec-print", "Print / Save PDF", "outline") +
      '</div></div><div class="stats report-stats">' +
      reportAmount(
        "Awarded project sales",
        s.awardNet,
        c,
        "Accepted quotations YTD",
      ) +
      reportAmount(
        "Invoiced revenue",
        a.revenue,
        c,
        "Actual recorded invoices YTD",
      ) +
      reportAmount("Operating profit", a.profit, c, "Management accounts YTD") +
      reportAmount(
        "Open supply orders",
        sum(pos, (p) => poValue(p).total),
        c,
        pos.length + " issued supplier orders",
      ) +
      reportAmount(
        "Customer order pipeline",
        sum(orders, (o) => o.amount),
        c,
        orders.length + " open customer orders",
      ) +
      reportAmount(
        "Receivables",
        bal.receivables,
        c,
        "Allocated document balances",
      ) +
      reportAmount("Payables", bal.payables, c, "Allocated document balances") +
      stat(
        "Reorder alerts",
        String(low.length),
        "All stock quantities, regardless of currency",
        "!",
      ) +
      '</div><div class="dashboard-grid report-grid">' +
      chartBars("Awarded quotations by month", s.monthRows, c) +
      card(
        "Commercial operations",
        "Current activity in the selected branch scope",
        table(
          ["Metric", "Count"],
          [
            row(
              "Active projects",
              String(
                scope(S.projects).filter(
                  (p) => !["Completed", "Lost"].includes(p.stage),
                ).length,
              ),
            ),
            row("Open customer orders", String(orders.length)),
            row("Issued supplier purchase orders", String(pos.length)),
            row(
              "Unposted issued invoices",
              String(
                scope(S.invoices).filter(
                  (d) =>
                    sameCurrency(d, c) &&
                    d.status === "Issued" &&
                    !postedEntry(d.id),
                ).length,
              ),
            ),
            row("Stock reorder alerts", String(low.length)),
          ],
        ),
      ) +
      "</div>" +
      card(
        "Active sales targets",
        "Targets covering the current date",
        ts.length
          ? table(
              ["Target", "Revenue goal", "Actual", "Completion"],
              ts.map((t) => {
                const a = targetPerformance(t);
                return row(
                  esc(t.name),
                  money(t.target, c),
                  money(a.revenue, c),
                  a.achievement.toFixed(1) + "%",
                );
              }),
            )
          : empty(
              "No active targets",
              "Create a target for your branch and currency.",
              "erp-new-target",
              "Set a target",
            ),
      ) +
      '<p class="help report-note">Quotation totals represent commercial opportunities; invoiced sales and profit come from accounting records. Balances and open orders are not restricted to the YTD date range.</p>'
    );
  }

  const erpDest = {
    branches: "Branches",
    suppliers: "Suppliers",
    warehouses: "Inventory",
    stockMoves: "Inventory",
    customerOrders: "Customer POs",
    salesTargets: "Sales targets & KPIs",
  };
  function changeBranch(id) {
    activeBranch = id;
    inventoryWarehouse = "all";
    forecastDraft = null;
    if (id !== "all" && id !== "unassigned") {
      const c = branchCurrency(id);
      execCurrency = profitCurrency = arCurrency = c;
      forecastCurrency = c;
      for (const r of Object.values(reportState)) r.currency = c;
    }
    render();
  }
  async function deleteERP() {
    const id = erpEditing,
      type = erpType;
    if (!id || !confirm("Delete this record? This cannot be undone.")) return;
    if (
      type === "branches" &&
      Object.keys(initialWorkspace()).some(
        (k) => k !== "branches" && S[k].some((x) => branchOf(x) === id),
      )
    ) {
      showToast("Reassign records from this branch before deleting it.");
      return;
    }
    if (
      type === "warehouses" &&
      S.stockMoves.some((m) => m.warehouseId === id)
    ) {
      showToast("Warehouse has inventory history; cannot delete it.");
      return;
    }
    if (
      type === "suppliers" &&
      (S.products.some((p) => p.supplierId === id) ||
        S.purchaseOrders.some((p) => p.supplierId === id) ||
        S.importCostings.some((c) => c.supplierId === id))
    ) {
      showToast(
        "Unlink the supplier from products, POs and costing records first.",
      );
      return;
    }
    if (type === "customerOrders" && S.invoices.some((d) => d.orderId === id)) {
      showToast("Unlink the customer PO from its invoices first.");
      return;
    }
    if (type === "stockMoves") {
      const m = find(type, id),
        remaining = S[type].filter((x) => x.id !== id);
      if (!stockConsistent(remaining, m.productId, m.warehouseId)) {
        showToast(
          "Removing this movement would cause a negative historical stock balance.",
        );
        return;
      }
    }
    if (
      await commit(
        { ...S, [type]: S[type].filter((x) => x.id !== id) },
        "Record deleted",
      )
    ) {
      if (type === "branches" && activeBranch === id) activeBranch = "all";
      closeModal();
      render();
    }
  }
  async function erpHandle(a, el) {
    const id = el.dataset.id;
    switch (a) {
      case "issue-delivery": {
        const d = find("deliveries", id),
          line = d.lines[Number(el.dataset.index)];
        if (!line?.id) {
          showToast("Review this legacy line in Inventory.");
          break;
        }
        if (
          S.stockMoves.some(
            (m) =>
              !m.deliveryId &&
              m.type === "Issue" &&
              m.reference === d.code &&
              branchOf(m) === branchOf(d),
          ) &&
          !confirm(
            "Manual issues already reference this receipt. Issue additional stock?",
          )
        )
          break;
        changeBranch(branchOf(d) || "unassigned");
        erpRecord("stockMoves", null, {
          deliveryId: id,
          deliveryLine: line.id,
          type: "Issue",
          reference: d.code,
          date: d.date,
          qty: line.qty,
          productId: line.productId || "",
          notes: line.name,
        });
        break;
      }
      case "erp-new-branch":
        erpRecord("branches");
        break;
      case "erp-new-supplier":
        erpRecord("suppliers");
        break;
      case "erp-new-warehouse":
        erpRecord("warehouses");
        break;
      case "erp-new-movement":
        erpRecord("stockMoves");
        break;
      case "erp-new-customer":
        erpRecord("customerOrders");
        break;
      case "erp-new-target":
        erpRecord("salesTargets");
        break;
      case "erp-customer-from-quote":
        erpRecord("customerOrders", null, customerSeed(id));
        break;
      case "erp-edit":
        erpRecord(el.dataset.type, id);
        break;
      case "erp-movement-for":
        erpRecord("stockMoves", null, {
          productId: el.dataset.product,
          warehouseId: el.dataset.warehouse,
        });
        break;
      case "select-branch":
        changeBranch(id);
        break;
      case "erp-delete":
        await deleteERP();
        break;
      case "erp-save": {
        const d = erpRecordData();
        if (d && (await commit(upsert(erpType, d), "Record saved"))) {
          const dest = erpDest[erpType];
          closeModal();
          goto(dest);
        }
        break;
      }
      case "customer-import": {
        const f = $("#erp-form"),
          q = find("quotes", f.elements.quoteId.value);
        if (!q || q.status !== "Accepted") {
          showToast("Select an accepted quotation.");
          break;
        }
        const v = customerSeed(q.id);
        for (const [k, val] of Object.entries(v)) {
          if (f.elements[k]) f.elements[k].value = val ?? "";
        }
        showToast(
          "Quotation details copied. Verify the customer PO number, total and dates.",
        );
        break;
      }
      case "inventory-csv":
        downloadCsv("Tiles_More_Inventory_" + today() + ".csv", [
          [
            "Product",
            "SKU",
            "Warehouse",
            "Branch",
            "Unit",
            "Stock",
            "Reorder point",
          ],
          ...inventoryRows().map((x) => [
            x.p.name,
            x.p.code,
            x.w.name,
            branchName(branchOf(x.w)),
            x.p.unit,
            x.qty,
            x.reorder,
          ]),
        ]);
        break;
      case "doc-new":
        openDoc(page === "Delivery receipts" ? "deliveries" : "invoices");
        break;
      case "invoice-from-quote":
        openDoc("invoices", null, id);
        break;
      case "invoice-from-order":
        if (find("customerOrders", id)?.status === "Cancelled") {
          showToast("Cancelled customer POs cannot be invoiced.");
          break;
        }
        openDoc("invoices", null, id);
        break;
      case "delivery-from-invoice":
        openDoc("deliveries", null, id);
        break;
      case "doc-edit":
        openDoc(el.dataset.type, id);
        break;
      case "doc-summary":
        previewDoc(find(el.dataset.type, id), el.dataset.type);
        break;
      case "doc-preview":
        if (docValid()) previewDoc(docDraft, docType, true);
        break;
      case "doc-add-line":
        docDraft.lines.push(docLine());
        paint($("#doc-lines"), docLineRows());
        refreshDoc();
        break;
      case "doc-remove-line":
        docDraft.lines.splice(+el.dataset.row, 1);
        paint($("#doc-lines"), docLineRows());
        refreshDoc();
        break;
      case "doc-import": {
        const d = docDraft,
          link =
            docType === "invoices"
              ? d.orderId || d.quoteId
              : d.invoiceId || d.quoteId;
        if (!link) {
          showToast(
            "Select a linked quotation, customer purchase order or invoice.",
          );
          break;
        }
        if (
          d.lines.some((l) => l.name.trim()) &&
          !confirm(
            "Replace current supply items and commercial data with the linked document?",
          )
        )
          break;
        const next = docNew(docType, link);
        docDraft = {
          ...d,
          ...next,
          id: d.id,
          code: d.code,
          date: d.date,
          dueDate: d.dueDate,
          status: d.status,
          notes: d.notes,
        };
        renderDoc();
        showToast(
          "Linked document details imported — verify quantities and prices.",
        );
        break;
      }
      case "doc-save":
        if (
          docValid() &&
          (await commit(
            upsert(docType, structuredClone(docDraft)),
            "Document saved",
          ))
        ) {
          const dest =
            docType === "invoices" ? "Invoices" : "Delivery receipts";
          closeModal();
          goto(dest);
        }
        break;
      case "doc-delete":
        if (docEditing && confirm("Delete this document?")) {
          if (
            docType === "invoices" &&
            (postedEntry(docEditing) ||
              S.deliveries.some((d) => d.invoiceId === docEditing) ||
              S.accountEntries.some((e) => e.linked === "inv:" + docEditing))
          ) {
            showToast(
              "Unpost and unlink accounting or delivery records before deleting.",
            );
            break;
          }
          if (
            await commit(
              {
                ...S,
                [docType]: S[docType].filter((d) => d.id !== docEditing),
              },
              "Document deleted",
            )
          ) {
            closeModal();
            render();
          }
        }
        break;
      case "doc-back":
        if (docBack) {
          docDraft = docBack.draft;
          docType = docBack.type;
          docEditing = docBack.editing;
          docBack = null;
          modalType = "erp-doc";
          renderDoc();
        }
        break;
      case "doc-print":
        paint($("#print-area"), docPaper(docPreview.d, docPreview.type));
        window.print();
        break;
      case "invoice-post": {
        const d = find("invoices", id);
        if (!d || d.status !== "Issued" || postedEntry(id)) {
          showToast("Only unposted issued invoices can be posted.");
          break;
        }
        if (
          S.accountEntries.some(
            (e) =>
              e.type === "Sales invoice" &&
              ((e.reference === d.code &&
                sameCurrency(e, d.currency) &&
                branchOf(e) === branchOf(d)) ||
                e.linked === "inv:" + id),
          )
        ) {
          showToast(
            "A corresponding accounting entry already exists. Review duplicate invoice references.",
          );
          break;
        }
        if (
          !confirm(
            "Post " +
              d.code +
              " to management accounting as invoiced revenue? This does not record payment.",
          )
        )
          break;
        if (
          await commit(
            upsert("accountEntries", invoiceEntry(d)),
            "Invoice posted",
          )
        )
          render();
        break;
      }
      case "invoice-unpost": {
        const e = postedEntry(id);
        if (!e) break;
        if (allocatedFor(e.id) > 0) {
          showToast(
            "Remove or unallocate the linked customer receipts before unposting.",
          );
          break;
        }
        if (
          confirm(
            "Remove the accounting entry for this invoice? The invoice document will remain.",
          )
        ) {
          if (
            await commit(
              {
                ...S,
                accountEntries: S.accountEntries.filter((x) => x.id !== e.id),
              },
              "Invoice unposted",
            )
          )
            render();
        }
        break;
      }
      case "account-settle": {
        const target = find("accountEntries", id);
        if (!target) break;
        openAccount(null, {
          type:
            target.type === "Sales invoice"
              ? "Customer receipt"
              : "Supplier payment",
          currency: currencyCode(target.currency),
          branchId: branchOf(target),
          projectId: entryProject(target),
          counterparty: target.counterparty,
          amount: balanceOf(target),
          tax: 0,
          settles: target.id,
          reference: "",
          notes: "Settlement of " + target.reference,
        });
        break;
      }
      case "arap-csv": {
        const d = arApData({ currency: arCurrency, branch: activeBranch });
        downloadCsv("Tiles_More_AR_AP_" + arCurrency + ".csv", [
          [
            "Type",
            "Reference",
            "Party",
            "Date",
            "Due",
            "Currency",
            "Gross amount",
            "Allocated payments",
            "Balance",
            "Overdue",
          ],
          ...[...d.ar, ...d.ap].map((x) => [
            x.e.type,
            x.e.reference,
            x.e.counterparty,
            x.e.date,
            x.e.dueDate,
            arCurrency,
            dueAmount(x.e),
            x.allocated,
            x.balance,
            x.overdue ? "Yes" : "No",
          ]),
          [],
          ["Unallocated payment type", "Reference", "Amount"],
          ...d.unallocated.map((e) => [e.type, e.reference, e.amount]),
        ]);
        break;
      }
      case "costing-new":
        openCosting();
        break;
      case "costing-edit":
        openCosting(id);
        break;
      case "costing-export": {
        const c = find("importCostings", id);
        downloadCsv(
          "Tiles_More_Import_Costing_" + c.date + ".csv",
          costingCsv(c),
        );
        break;
      }
      case "costing-save":
        if (
          $("#costing-form").reportValidity() &&
          (await commit(
            upsert("importCostings", structuredClone(costingDraft)),
            "Import costing saved",
          ))
        ) {
          closeModal();
          render();
        }
        break;
      case "costing-delete":
        if (
          costingEditing &&
          confirm("Delete this costing estimate?") &&
          (await commit(
            {
              ...S,
              importCostings: S.importCostings.filter(
                (c) => c.id !== costingEditing,
              ),
            },
            "Import costing deleted",
          ))
        ) {
          closeModal();
          render();
        }
        break;
      case "costing-apply": {
        if (!$("#costing-form").reportValidity()) break;
        const p = find("products", costingDraft.productId);
        if (!p) {
          showToast("Select a catalog product first.");
          break;
        }
        if (
          p.unit !== costingDraft.unit ||
          !sameCurrency(p, costingDraft.currency) ||
          branchOf(p) !== branchOf(costingDraft)
        ) {
          showToast(
            "The product unit, branch and currency must match the costing. No price was changed.",
          );
          break;
        }
        const t = importCalc(costingDraft);
        if (
          confirm(
            "Update " +
              p.name +
              " purchase cost to " +
              money(t.unit, p.currency) +
              " and selling price to " +
              money(t.price, p.currency) +
              "?",
          )
        ) {
          if (
            await commit(
              upsert("products", { ...p, cost: t.unit, price: t.price }),
              "Sales selection prices updated",
            )
          )
            showToast(
              "Prices updated. Save the costing record to keep the calculation.",
            );
        }
        break;
      }
      case "profit-csv":
        downloadCsv(
          "Tiles_More_Project_Profitability_" + profitCurrency + ".csv",
          [
            [
              "Project",
              "Currency",
              "Awarded net sales",
              "Estimated COGS",
              "Estimated GP",
              "Actual invoices",
              "Recorded COGS",
              "Actual GP",
              "Project expense",
              "Operating contribution",
            ],
            ...projectProfitData(profitCurrency).map((x) => [
              x.name,
              profitCurrency,
              x.estimatedRevenue,
              x.estimatedCost,
              x.estimatedGross,
              x.actualRevenue,
              x.costEntries ? x.actualCost : "Not recorded",
              x.costEntries ? x.actualGross : "Incomplete",
              x.expense,
              x.costEntries ? x.actualOperating : "Incomplete",
            ]),
          ],
        );
        break;
      case "exec-print": {
        const clone = document.createElement("div");
        paint(clone, executiveDashboard());
        clone
          .querySelectorAll(".report-controls,button")
          .forEach((x) => x.remove());
        paint(
          $("#print-area"),
          '<article class="report-print">' +
            logoWordmark() +
            clone.innerHTML +
            "</article>",
        );
        window.print();
        break;
      }
    }
  }
  listen("input", (e) => {
    docChange(e);
    costingChange(e);
  });
  listen("change", (e) => {
    docChange(e);
    costingChange(e);
    const k = e.target.id,
      v = e.target.value;
    if (k === "active-branch") {
      changeBranch(v);
      return;
    }
    if (k === "inventory-warehouse") {
      inventoryWarehouse = v;
      render();
    }
    if (k === "ar-currency") {
      arCurrency = currencyCode(v);
      render();
    }
    if (k === "profit-currency") {
      profitCurrency = currencyCode(v);
      render();
    }
    if (k === "exec-currency") {
      execCurrency = currencyCode(v);
      render();
    }
  });
  listen("submit", (e) => {
    if (e.target.id === "erp-form") erpHandle("erp-save", e.target);
    if (e.target.id === "sales-doc-form") erpHandle("doc-save", e.target);
    if (e.target.id === "costing-form") erpHandle("costing-save", e.target);
  });

  load();
  listen("click", (e) => {
    if (e.target.id === "export-data") {
      const blob = new Blob(
        [JSON.stringify({ format: "tiles-more-offline-v1", data: S }, null, 2)],
        { type: "application/json" },
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "TILES_MORE_Backup_" + today() + ".json";
      a.click();
      URL.revokeObjectURL(a.href);
    }
    if (e.target.id === "import-data")
      root.querySelector("#import-file").click();
  });
  root.querySelector("#import-file").addEventListener("change", async (e) => {
    const input = e.currentTarget;
    const f = input.files[0];
    if (!f) return;
    try {
      const b = JSON.parse(await f.text());
      if (
        b.format !== "tiles-more-offline-v1" ||
        !["projects", "contacts", "products", "followups", "quotes"].every(
          (k) => Array.isArray(b.data?.[k]),
        )
      )
        throw Error("Invalid backup");
      if (
        confirm(
          "Replace ALL shared Project Sales records with this backup? Your account directory and public catalog will stay unchanged.",
        )
      ) {
        if (await commit(mergeSales(S, b.data, "*"), "Backup restored")) {
          forecastDraft = null;
          changeBranch("all");
        }
      }
    } catch (err) {
      showToast(err.message);
    }
    input.value = "";
  });
  return () => {
    controller.abort();
    clearTimeout(toastTimer);
    main?.classList.remove("sales-open");
    root.replaceChildren();
  };
}
