# Project Sales

Open **Project Sales** from the admin sidebar. Use the first selector for all 23 views and the adjacent selector for the working branch. Choosing a branch before adding records sets the default currency. The Philippines and UAE profiles come from the offline template. Confirm the branch details before using customer-facing documents.

## Day-to-day workflow

1. In CRM, open an opportunity and select **Open in Project Sales**. Review the project and save it. You can also start from Projects or Contacts and select an existing record. Product selections use a similar picker for website products. The picker copies values and keeps the source ID. A sale retains its own specifications, costs, selling prices and contact details when the original changes.
2. Prepare an estimate or quotation. Review discounts, currency and tax. Print the customer preview to PDF. Accept a quotation to prepare customer and supplier orders.
3. Create the invoice and delivery receipt. **Post** an issued invoice to record the receivable. Record customer receipts and supplier payments against the appropriate invoice or bill. Remove allocations before unposting.
4. Enter physical receipts and issues in Inventory with a warehouse and document reference. Printing a receipt or creating a PO has no effect on stock. Use Import costing to calculate landed cost before applying a price to a matching product.
5. In Accounting report, choose all branches and PHP to compare overlapping period summaries. These are whole periods from the existing Accounting module. They are excluded from transaction totals to avoid counting sales twice. Reports, targets and forecasts operate in the selected currency without automatic exchange translation.

## Data and access

The server uses the site's authenticated session and the private PostgreSQL schema `project_sales`. The one-time import preserves the original administrator list. A newly created login receives no sales access by default. Set **server-managed** `app_metadata.sales_branches` to `"*"` for full access, a list of branch IDs like `["ph"]` for scoped access, or `[]` to revoke access. Scoped users only see assigned sales records and cannot manage branches. Global CRM and accounting pickers are excluded for those users. These permissions apply to the sales API only. The original admin modules retain their own access rules.

Apply [the database migration](../supabase/migrations/20261224072931_project_sales.sql) to the existing project once. Stop writes in the previous version first. Open Project Sales as an original full administrator, or run `node --env-file=.env.local scripts/setup-sales.mjs --initialize`. This reads the latest encrypted legacy snapshot and admin list, validates the data and imports into empty tables in one transaction. Subsequent requests use PostgreSQL only. Keep the original private bucket and its encryption input available for recovery. Run the same script without flags to verify the active revision and row counts.

The schema contains 17 business tables and four document line tables, with deferred foreign keys, indexes and service-only access. Each transaction checks the expected revision and logs the author, time and affected IDs. The revision log is not a full backup. Use database backups and periodic JSON exports for recovery.

Individual saves transmit changed records and deleted IDs. Large imports are staged in ordered chunks, validated and committed together. Abandoned chunks are cleaned on a future upload after one hour. No fixed workspace byte limit is enforced. The editor still loads the complete visible dataset and server validation reads the current workspace, so memory, execution time and database capacity remain practical constraints.

## Migration and tests

Export a JSON backup in the original offline browser. As a full admin, back up the current sales workspace, choose **Restore**, select the JSON file and confirm. This replaces the shared sales records across all branches, including financial history in the current view. Existing CRM records, catalog products and accounting periods are unchanged. Backups contain private business information in plain text.

- `node --test scripts/sales.test.mjs` checks calculations, access, malformed imports, inventory and settlements.
- With Chrome and `playwright-core` available, `node scripts/test-sales-ui.mjs` runs the sales UI in an isolated browser with intercepted fixture requests. It never writes to Supabase.
- `npm run build` checks the production application.

