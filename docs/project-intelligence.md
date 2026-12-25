# UAE Project Intelligence

The client's workbook is imported as research, separate from the active CRM pipeline.

| Workbook sheet | Supabase table | Admin location |
| --- | --- | --- |
| Projects | `intelligence_projects` | Project Intelligence > Projects |
| Contacts | `intelligence_organizations` | Project Intelligence > Organizations |
| Follow-up | `intelligence_followups` | Project detail; dated items also appear in Calendar |

`Dashboard` and `Start Here` are workbook summaries and guidance. They are not imported as records. Every project and organization retains its original column values in `source_data`, including verification notes and evidence links.

Project Intelligence uses the workbook IDs as stable keys. Reimporting updates research fields but preserves Account and Opportunity links and manually edited follow-up owner, date, status, and notes. Only exact, unambiguous Account names are matched automatically. A user can choose an existing Account or create one when promoting a researched project to an Opportunity. The promotion stores the research ID on the Opportunity to prevent duplicates and provides links back to evidence from Account and Opportunity pages. Reported project value and unit prices are never inserted as Opportunity estimated value.

The original workbook can be reimported by running `python scripts/import-project-intelligence.py <workbook.xlsx>` and passing its UTF-8 SQL output to `psql` after applying both Project Intelligence migrations. On Windows PowerShell, write the output to a UTF-8 file before passing it to `psql -f` to avoid pipe encoding changes.

All three research tables have row level security enabled and are accessed through authenticated admin pages using the server-side Supabase service client.
