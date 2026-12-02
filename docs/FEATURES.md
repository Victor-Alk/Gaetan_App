# Features: implemented, partial, planned

## Version 0.5.0, 2 December 2026: "Ce qui manque"

From Gaetan's feedback: too much information, and above all "what is missing where" for each contract.

| Area | What changed | Tested |
|---|---|---|
| Opening screen | **Ce qui manque**: one line per contract (or per lot) with what is missing, with whom, since when and one button. Filters: Moi, Fournisseur, Client, Transitaire, Banque. Wording never cut. Greeting, figures, prices, map, bank alert and expenses left this screen | Unit + browser: the three examples he gave are on the first laptop screen and within two phone screens |
| The engine behind it | `src/lib/engine/missing.ts` works from the records, never from the reminder tasks. New steps that nobody followed: drafts to send to the customer, originals the bank has not confirmed, payment due once the bank has the documents, departure date passed without confirmation, contracts and shipping date of a new contract. Waits are counted from the real event. Rules in `docs/WORKFLOW_RULES.md` | Unit, one test per fault found in the review |
| A chase does not hide anything | "Relancer" keeps the line ("relancé aujourd'hui"). "Fait" on a reminder no longer closes it for good: it comes back after its interval until the document, approval or payment arrives | Unit + browser |
| Arrived, not checked | A received document waiting for his check replaces the line it would close ("Booking reçu, à vérifier"): nobody is chased for something that has arrived | Unit + browser |
| "…" on each line | Received another way (contract signed, booking, documents without a file, approval, originals, payment), remind me on a day, no longer needed (with a reason). Each one writes the records, so every screen agrees | Unit: the first answer of every demo line closes it |
| Menu | Five places (Ce qui manque, Contrats, Documents reçus, Navires, Partenaires), then "Plus", closed (Argent, Prix, Stock, Frais, Relances), and Paramètres. One red number: the lines of the opening screen. Screens that left the menu keep their address and are found by name in the search | Browser |
| Contracts | "Affaires" is called "Contrats" in the everyday screens. The list and the contract page say what is missing in the same words as the opening screen | Unit + browser |
| Messages | A signature reminder is addressed to his manager (before, it was prepared for the supplier). New messages: drafts to the customer, "has the bank received the originals?" | Unit + browser |
| Several devices | Chases noted on the phone and on the laptop are put together when they synchronise, without a question | Unit |

Not done yet: reading his mailbox safely (approvals, attachments that follow their e-mail, "BL"), which comes
before connecting it. The check screen, the spreadsheet import and the reports still say "affaire".

## Version 0.4.1, 2 December 2026

| Area | What changed | Tested |
|---|---|---|
| Sending with several devices | Before a request leaves, the workbook is read: what the phone added joins the same e-mail, and what was already sent from the phone is not sent again. If the workbook cannot be read, the request leaves all the same | Browser: a laptop reconnecting after a break while the phone was used (simulated Google) |
| Receipts | A photo copied to Drive is found even when the phone closed before telling the workbook; its arrival no longer restarts the 10 minutes; "Envoyer sans justificatif" for an expense that waits for its receipt | Unit + browser |
| Workbook | Two devices that agree no longer rewrite each other's rows at every reading | Unit |

## Version 0.4.0, 2 December 2026

| Area | What changed | Tested |
|---|---|---|
| Receipts on every device | Each receipt is copied to his own Drive (`07 - Expense Receipts`) while Google is connected, so a photo taken on the phone opens on the laptop and is attached to the request it sends. The expense waits while its receipt is still on the other device; a file changed in Drive is never attached | Unit + browser: a phone and a laptop (two separate browsers) sharing a simulated Drive, workbook and Gmail — **not run with a real Google account yet** (`docs/GOOGLE_SETUP.fr.md`, step 6) |
| Several devices | The workbook is read again every 3 minutes and when he comes back to the tab (before: only after a local change). A second device takes over the settings of the first (manager, sending device…) instead of listing them as conflicts. Two tabs no longer add the same new row to the workbook twice | Unit + browser |
| Messages | Short messages at the bottom of the screen have a solid background and stay above the phone's menu; warnings stay 7 seconds | Browser (phone screenshots checked) |

## Version 0.3.2, 2 December 2026

| Area | What changed | Tested |
|---|---|---|
| Expense requests sent automatically | Requests leave from his Gmail to his manager (and to nobody else) 10 minutes after the last expense, weekly or monthly, with the Excel file and the receipts; one sending device; never sent twice (Sent mail is checked); held back when a rate or an amount is missing; "Envoyer avec Gmail" and the follow-up to the manager on his click; or all by himself as before. Rules and limits: `docs/SECURITY.md` | Unit (32) + browser against a simulated Gmail, including two open tabs — **not sent from a real Gmail account yet** (needs the client ID, see `docs/GOOGLE_SETUP.fr.md`, step 6) |
| Two open tabs | TradeDesk open in two tabs of one browser now shares each change; before, the last tab to save could overwrite the other | Browser |

## Round 3 (version 0.3.0, 2 December 2026)

| Area | What changed | Tested |
|---|---|---|
| Design | Design system (`docs/DESIGN.md`) inspired by modern trading platforms: panels, large figures (Geist), one lagoon gradient, partner photos everywhere, trend lines on figures. **0.3.1: light by default** (the first version was near-black and hard to read), dark theme on request, larger text, every text colour at 4.5:1 or more in both themes | Browser (desktop, phone, both themes); `tests/unit/contrast.test.ts` |
| Today | Partners to contact (photos, red ring when overdue), best purchase offer and best selling price from his quotes with trend and change, bank-line alert, quotes about to expire | Unit + browser |
| Quotes (Marché) | Purchase offers, customer bids and freight rates, dated; price chart per partner; best live prices and indicative spread; change from the previous quote; quote from a pasted WhatsApp/e-mail message (no AI, "15e le kilo" understood); accepted quote → deal in one click; freight rate → estimated cost on a deal | Unit (40+) + browser |
| Reference prices | Daily central-bank exchange rates (api.frankfurter.dev, no key, can be switched off), fixed EUR/XOF parity kept; market reference prices with source; 2026 official CCA floor prices offered as a suggestion | Unit + browser (live rates fetched once in development) |
| Positions | Physical position by shipment month and indicative mark-to-market against the latest reference price, with exclusions explained | Unit + browser |
| Stock | Warehouse lots (bags, weights, KOR, nut count, moisture), weighted quality, keeper-report reconciliation with weight gaps, split, merge, allocation to a shipment | Unit + browser (every dialog) |
| Finance | Bank lines with usage, planned drawings and an 80 % alert; 12-week cash forecast in the base currency | Unit + browser |
| Expenses (Frais) | Receipts read by code (total, VAT, date, currency, category) and, on request, by Claude Haiku 5.5; reimbursement requests with the e-mail to the manager, Excel file and receipts; "As-tu été remboursé ?" reminders; Expenses and Expense Claims sheets in his workbook | Unit + browser (Claude call simulated, no real request) |
| Partners | Photos and logos (cropped, kept in the browser, copied to his Drive when connected); tapping a number opens WhatsApp; "Envoyer par WhatsApp" in the follow-up composer | Unit + browser |
| Vessels | Container tracking through carrier APIs (Hapag-Lloyd, CMA CGM, Maersk; DCSA Track & Trace) with his own keys, held for the session; proposals to review; the vessel IMO read from booking confirmations and B/Ls is now proposed for the shipment | Unit + browser against simulated carrier answers — **not tested against a live carrier API** |
| Automation | Morning summary e-mail by a Google Apps Script in his own account (follow-ups, reimbursements to check, quotes expiring) | Unit (script checked against the schema) — **not run in a real Google account yet** |

Apollo Négoce comparison: see the table in the round 3 notes of `README.md`. Not done on purpose:
EUDR compliance (cashew is not covered), futures hedging (no cashew futures), accounting entries.

## Round 2 (version 0.2.0, 2 December 2026)

| Area | What changed | Tested |
|---|---|---|
| Design | New design system (`docs/DESIGN.md`): calmer type scale, colour only for state, spacing instead of boxes, the **voyage rail** (7 stations, contract → payment) replacing seven pills per deal; 7 sidebar sections with tabs instead of 17 entries; redesigned Today, Deals, deal page (5 tabs), Documents, review, Vessels, Partners, Reports, Settings | Browser (every screen, desktop and 375 px), visual review |
| Gaetan's own Gmail & Drive | Browser-only Google connection (no server): his public OAuth client ID, Google Identity Services token in memory only; TradeDesk folder tree and the "TradeDesk — Commercial Operations" workbook created in his Drive; two-way Sheets sync with conflict reporting; originals uploaded to Drive and filed into the deal folder on approval; "Importer mes e-mails" (incremental, history id, full resync on 404), optional automatic import; sync status in the top bar | Unit (mocked Google, 100+ tests) and a browser run against a simulated Google — **not yet run against real Google** (needs the client ID, see `docs/GOOGLE_SETUP.fr.md`) |
| First use | Welcome wizard for his own workspace (language, company, commodities, how to start) | Browser |
| Deal from a message | Paste a WhatsApp or e-mail recap; every value shown with its excerpt; missing choices asked, never guessed | Unit + browser |
| Spreadsheet import | XLSX/CSV, header detection, column mapping with French/English synonyms, ambiguous dates and numbers never guessed, possible duplicate companies to decide, preview, one-transaction import; the original file is never modified | Unit + browser (fictional fixture) |
| Phone app | Installable (manifest, icons), opens offline (service worker), swipe a follow-up to mark it done or prepare the message, "Photographier un document" | Browser (manifest, icons, service worker registration) |

Waiting on you: a copy of Gaetan's real spreadsheet to tune the column mapping, and the Google client ID
(15 minutes, free) to run the live Google checklist.

## Round 1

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
| Google Sheets as the live database | Since round 2: connected from the browser to his own Drive (see above) | Live run with his client ID |
| Google Drive | Since round 2: folders, uploads, filing on approval from the browser | Live run; moving completed deals to `02 - Completed Deals` |
| Gmail | Since round 2: import from his Gmail from the browser, sent mail included | Live run; background sync while the app is closed needs a server |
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
