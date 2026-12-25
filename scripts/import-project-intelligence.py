"""Print idempotent SQL for the client's Project Intelligence workbook.

Usage: python scripts/import-project-intelligence.py path/to/workbook.xlsx | psql ...
The workbook is source material. Existing CRM links and manually changed follow-up
status, owner, dates, and notes are retained on subsequent imports.
"""

import json
import sys
from datetime import date, datetime

import openpyxl


def clean(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    if value is None:
        return None
    value = str(value).strip()
    return value or None


def sql(value):
    if value is None:
        return "NULL"
    if isinstance(value, dict):
        return sql(json.dumps(value, ensure_ascii=False)) + "::jsonb"
    return "'" + str(value).replace("'", "''") + "'"


def rows(sheet):
    cells = sheet.iter_rows(values_only=True)
    headers = next(cells)
    for cell_row in cells:
        row = {str(header): clean(value) for header, value in zip(headers, cell_row) if header}
        if row.get(str(headers[0])):
            yield row


def insert(table, columns, values, updates):
    assignments = ", ".join(f"{column}=excluded.{column}" for column in updates)
    print(
        f"insert into public.{table} ({', '.join(columns)}) values "
        f"({', '.join(sql(value) for value in values)}) "
        f"on conflict ({columns[0]}) do update set {assignments}, updated_at=now();"
    )


def main(path):
    workbook = openpyxl.load_workbook(path, read_only=True, data_only=True)
    expected = {"Projects", "Contacts", "Follow-up"}
    if not expected.issubset(workbook.sheetnames):
        raise ValueError(f"Missing sheets: {expected - set(workbook.sheetnames)}")
    projects = list(rows(workbook["Projects"]))
    organizations = list(rows(workbook["Contacts"]))
    followups = list(rows(workbook["Follow-up"]))
    project_ids = {row["Project ID"] for row in projects}
    if len(project_ids) != len(projects) or len({row["Contact ID"] for row in organizations}) != len(organizations):
        raise ValueError("Duplicate source IDs in workbook")
    if any(row["Project ID"] not in project_ids for row in followups):
        raise ValueError("Follow-up references an unknown project")

    print("begin;")
    for row in organizations:
        columns = ["source_id", "name", "role", "public_channel", "public_email", "public_phone", "source_url", "research_checked", "scope_note", "source_data"]
        email = row.get("Public email")
        values = [row.get("Contact ID"), row.get("Organization"), row.get("Role"), row.get("Public contact channel"), email if email and "@" in email else None, row.get("Published telephone"), row.get("Official contact source URL"), row.get("Research checked"), row.get("Scope note"), row]
        insert("intelligence_organizations", columns, values, columns[1:])
    for row in projects:
        columns = ["source_id", "name", "emirate", "area", "segment", "market_fit", "developer_name", "target_year", "reported_stage", "sales_priority", "priority_rationale", "suggested_next_action", "primary_source_url", "research_checked", "source_data"]
        values = [row.get("Project ID"), row.get("Project / separately marketed phase"), row.get("Emirate"), row.get("Area / community"), row.get("Segment"), row.get("Market fit (assessment)"), row.get("Developer / owner"), row.get("Target year"), row.get("Construction stage (reported)"), row.get("Sales priority (assessment)"), row.get("Priority rationale"), row.get("Suggested next action"), row.get("Primary project source URL"), row.get("Research checked"), row]
        insert("intelligence_projects", columns, values, columns[1:])
    for row in followups:
        columns = ["project_source_id", "suggested_action", "target_role", "owner_name", "due_date", "status", "notes", "source_data"]
        values = [row.get("Project ID"), row.get("Suggested next action"), row.get("Target role / firm"), row.get("Sales owner"), row.get("Next follow-up date"), row.get("Status") or "Not started", row.get("Outcome / notes"), row]
        # Suggested research may change, while active workflow fields remain user-owned.
        insert("intelligence_followups", columns, values, ["suggested_action", "target_role", "source_data"])
    # Link only exact, unambiguous existing account names; never create pipeline records during import.
    print("""
update public.intelligence_organizations o set account_id=a.id
from public.crm_accounts a
where o.account_id is null and lower(btrim(o.name))=lower(btrim(a.name))
and (select count(*) from public.crm_accounts x where lower(btrim(x.name))=lower(btrim(o.name)))=1;
update public.intelligence_projects p set account_id=a.id
from public.crm_accounts a
where p.account_id is null and lower(btrim(p.developer_name))=lower(btrim(a.name))
and (select count(*) from public.crm_accounts x where lower(btrim(x.name))=lower(btrim(p.developer_name)))=1;
commit;
""")
    print(f"-- Imported {len(projects)} projects, {len(organizations)} organizations, {len(followups)} follow-ups.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: import-project-intelligence.py workbook.xlsx")
    main(sys.argv[1])
