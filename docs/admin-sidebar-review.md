# Admin sidebar review before changes

This records the original findings. See [the updated workflow](project-sales.md) for the implemented connections and setup.

All 33 destinations had distinct URLs and opened in an isolated Chrome session with full admin access. The largest risk is losing a relationship during an edit. The largest source of navigation confusion is that similar labels lead to different data.

## Findings in priority order

1. **A branch filter can silently erase a project link.** Reproduced in local PostgreSQL. Create a Philippines project. Under All branches, save a UAE follow-up linked to it. The database retains the project ID. Filter to UAE and edit the follow-up. The project selector now shows no project. Save without touching that selector and the project ID is cleared. The project itself survives. The selector uses the visible branch while the form saves every field ([options](../src/components/admin/sales/sales.js#L1277), [form](../src/components/admin/sales/sales.js#L1462), [save](../src/components/admin/sales/sales.js#L2108)). Preserve existing references on unrelated edits, validate branch compatibility on save, and check existing links before enforcing a new rule. Never expose names from an unauthorized branch.
2. **Sales follow-ups are missing from Calendar.** [Calendar](../src/app/(admin)/admin/calendar/page.tsx) loads CRM opportunities only. Sales Overview reads sales follow-ups. A salesperson checking Calendar alone can miss a call. Add a permission-aware sales layer with links back to each follow-up and a source filter.
3. **Sales and CRM can disagree.** An opportunity can open a linked project. Sales saves go to [project_sales_commit](../src/app/api/project-sales/route.ts#L174). Accepting a sales quotation does not set CRM's quotation flag, which drives the [Dashboard watchlist](../src/app/(admin)/admin/page.tsx#L108). Show the linked quote status in CRM and agree on the precise event that marks a quotation finished before changing CRM stages.
4. **Accounting totals have different meanings.** [Accounting report](../src/components/admin/sales/sales.js#L170) compares whole overlapping accounting periods only for full admins viewing all branches in PHP. Sales postings do not update cash-flow periods. [Reports](../src/app/(admin)/admin/reports/page.tsx#L1) reads the original business sources. Label cash flow and the sales ledger separately. Reconcile posted payments against periods before automating entries to avoid double counting.
5. **Some website tools are view-only.** Categories, Collections and Gallery render static lists. [Image Upload](../src/components/admin/image-upload.tsx#L1) is a placeholder. Label these as reference pages or implement editing and publishing.
6. **Role visibility can mislead users.** The [menu](../src/config/nav.ts#L19) hides Branches for array grants, including an empty array. The [API](../src/app/api/project-sales/route.ts#L103) rejects empty grants entirely. Derive visible sales links from the effective grant. Branch-scoped sales sessions also intentionally omit CRM and accounting source lists.

## What each destination does

| Sidebar destinations | Connection and recommendation |
| --- | --- |
| Dashboard, Overview, Executive dashboard | Site and CRM activity, daily sales work, and year-to-date management metrics respectively. Keep the three views and label their scope. |
| CRM, Contacts, Projects | CRM supplies contact and opportunity details. Sales stores linked copies by branch. Provide links back to the source and an explicit refresh option. |
| Calendar, Follow-ups | Separate activity lists. Combine discovery in Calendar and keep Follow-ups for editing. |
| Branches | Controls sales scope. An all-branch administrator can create unassigned records that disappear under specific branch filters. |
| Products, Product selections, Import costing | Website catalog items seed private selections. Applying landed costs updates the private price only. Rename “Apply prices to catalog” to “Update sales selection prices”. |
| Estimates, Quotations | Shared editor with distinct document types. Conversion creates a new quote and retains the estimate. Track the originating estimate to flag repeated conversions. |
| Customer POs, Purchase orders, Suppliers | Customer commitments and supplier purchases are opposite sides of a sale. Both can link to a quotation. Call the latter “Supplier POs”. |
| Supply items, Inventory, Delivery receipts | Supply items shows accepted quotation lines. Delivery receipts can link to invoices. Stock requires a separate movement. Offer a confirmed, duplicate-checked stock issue from dispatch. |
| Invoices, Accounting report, Receivables & payables | Posting an issued invoice creates a receivable. Payments settle entries. Supplier bills can use PO amounts and create payables. Keep explicit posting and settlement. |
| Accounting, Reports | Period cash flow and business reporting. Distinguish these from the sales ledger and sales metrics. |
| Sales report, Sales targets & KPIs, Project profitability, 3-year forecast | Performance, goals, project margins and planning. Profitability separates accepted estimates of cost from posted actual costs. Forecast assumptions can be seeded from actuals. |
| Categories, Collections, Gallery | Website reference lists with no editing workflow on these screens. |
| Preferences | Admin workspace theme. Independent of business records. |

The sales dropdown and group buttons repeat destinations already in the sidebar ([sales navigation](../src/components/admin/sales/sales.js#L53)). Keep one primary desktop menu and the mobile drawer. Keep the branch selector visible because it changes the records shown.

## Verification scope

The expanded [browser test](../scripts/test-sales-ui.mjs) checks unique URLs, opens the 23 sales views and verifies the ten other headings, then returns to Projects. It also checks search, Back, reload, mobile navigation, record creation, document links, posting, settlement, inventory validation, costing, forecasting, backup restore, report values, six downloads and access restrictions. The branch-loss reproduction was a separate diagnostic run.

The test used local Next.js and disposable PostgreSQL with fixture authentication, CRM, website and accounting sources. Seven sales unit tests passed. Opening a page does not establish that every edit or upload works. Production and live third-party integrations were outside this review.
