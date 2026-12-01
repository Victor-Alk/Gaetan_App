# Features: implemented, partial, planned

Status on 1 December 2026, version 0.1.0 (static first version on GitHub Pages).
"Tested" means covered by automated tests (202 unit and integration tests, 62 browser tests).

## Implemented

| Area | What works | Tested |
|---|---|---|
| Data model | 19 entities (deals, contracts, bookings, shipments, containers, tracking events, documents, required documents, payments, costs, exchange rates, companies, contacts, tasks, communications, commodities, extraction reviews, activity log, settings), one Zod schema each = TypeScript types = Google Sheets columns | Unit |
| Records | Stable ids, record versions, optimistic conflict detection, append-only activity log with previous/new values, actor and source, rollback of multi-table updates | Unit |
| Workflow | 7 independent tracks per deal, derived stage, manual override with reason, completion blocked until requirements are met or waived | Unit |
| Reminders | 15 rules, working days with Côte d'Ivoire holidays, deduplicated, auto-closed when resolved, snooze, configurable intervals | Unit + browser |
| Overview, briefing, calendar | Indicators linked to filtered lists, today's priorities, who to contact, developments since the previous working day, daily briefing (copy/print), month and agenda calendar with holidays | Unit + browser |
| Deals | Spreadsheet-style table (compact/detailed), Kanban, calendar, archive, filters, saved views, column visibility and widths, new-deal form | Unit + browser |
| Deal workspace | Overview with finances, contracts and versions, bookings, shipments and containers, document checklist, cross-document consistency check, payments and costs, communications, tasks, history | Unit + browser |
| Contract generator | Templates with placeholders, [MISSING: …] for unknown values, print to PDF, clause-by-clause comparison with the approved template | Unit |
| Vessel tracking | Estimated sea routes (118 waypoints, Cape rule for West Africa → Asia), schedule-based positions, ETA slippage, free-time countdown, ISO 6346 container check, carrier pages, live AIS map from VesselFinder for any vessel with an IMO/MMSI | Unit + browser (live map checked by hand with a real IMO) |
| Document inbox | PDF, JPEG, PNG, DOCX, XLSX, CSV, EML (attachments processed as their own documents), pasted text; SHA-256 duplicate detection; classification; deterministic extraction; deal matching (strong/probable/multiple/none); event detection; review queue; retry of failed jobs | Unit + browser (scenarios A, D, G→H, J, K, O) |
| Review screen | PDF viewer (pages, zoom, download), proposed deal and reasons, fields with evidence and conflicts, approve selected / all safe, choose another deal, create a deal, reject, mark unrelated, reread, history | Browser |
| Applying reviews | New contract versions, signed copies, bookings, shipments, ETA history, document versions, approvals of exact versions, corrections, bank dispatch/receipt/release, payments only from explicit payment evidence | Unit |
| Prompt-injection protection | Detector, warnings, nothing auto-applied, AI output only proposes | Unit + browser |
| Claude Haiku 5.5 extraction | Structured outputs, system prompt, schema validation, merge rules (AI never overrides explicit text), cache, token and cost tracking, monthly budget, session-only key with consent | Unit with the SDK mocked — **no live call made** |
| Follow-up messages | Drafts in French or English from known facts; copy or open in the mail program; logged | Unit |
| Companies | Customers, suppliers, forwarders; contacts with duplicate warnings; history; exposure vs credit limit; measured performance with formula and sample size | Unit |
| Reports | Profitability (estimated vs invoiced vs paid, missing costs flagged, FX shown), position book, exposure, performance, CSV and Excel exports, the full database workbook, print to PDF | Unit + browser |
| Settings | Language, company, reminders and holidays, exchange rates, e-mail preferences, contract templates, AI key/consent/budget/prices/usage, outage simulation, workspaces, backup and restore | Browser |
| Demo | 14 fictional deals at every stage, 17 sample documents for the test scenarios, separate from your own workspace | Unit + browser |
| French and English | Every screen | Browser |
| Mobile | Every screen at 375 px without horizontal scroll; bottom bar for today, deals, upload, follow-ups, vessels | Browser |

## Partly implemented

| Area | What exists | What is missing |
|---|---|---|
| Google Sheets as the live database | Exact workbook layout, codec, sync logic with conflict detection and backoff (tested with an in-memory transport), REST transport written | Google sign-in and a server; the REST transport has **not been run against Google** |
| Google Drive | Folder structure and file naming implemented; files stored in the browser by hash | Uploading to Drive, folder creation, moving completed deals |
| Gmail | `.eml` files and pasted e-mails go through the full pipeline; Gmail filters configurable | Gmail API sync (history-based, every 5–15 minutes), sent-mail monitoring |
| Scanned documents | Classified as "no readable text" and sent to review; Claude can read them | Without an API key, nothing is extracted from scans |
| Backups | Daily automatic (7 kept), JSON export/restore, workbook export | Server-side backups to Drive |

## Planned

* Server-hosted stage (Next.js server routes): Google sign-in with an allow-list, encrypted refresh tokens,
  Sheets/Drive/Gmail adapters, scheduled synchronisation, Gmail draft creation (with separate consent),
  daily briefing by e-mail (opt-in), Google Calendar export.
* Paid AIS data feed for live positions inside the app (today: estimated positions plus VesselFinder's map).
* Phase 4 market intelligence (prices, trade statistics, news), only with identified sources.
* Multi-user and multi-company: tenant isolation, roles, security review before any commercial release.

## Known limitations

* The static version keeps data in one browser profile; use backups. No login.
* The Anthropic key must be entered again after each reload (by design).
* Demo sample files carry fixed references (`DEMO-2026-…`) and dates: scenario matching relies on references,
  so the samples match a demo generated in 2026. The seeded booking review in the inbox matches its PDF only
  for a demo generated on 1 December 2026 (dates in static files cannot follow "today").
* Islamic public holidays are not computed; add them in Settings once announced.
* Port coordinates are approximate; routes and positions are estimates, never for navigation.
