# TradeDesk architecture

## Two stages

| | Stage 1 — this version (static) | Stage 2 — server-hosted (planned) |
|---|---|---|
| Hosting | GitHub Pages (`out/` static export) | Vercel or similar, Next.js server routes |
| Business database | Browser storage, exportable to the exact Google Sheets workbook layout | **Google Sheets** workbook "TradeDesk — Commercial Operations" |
| Documents | Browser IndexedDB, keyed by SHA-256 | **Google Drive** folder structure |
| E-mail | Drop `.eml` files or paste text into the inbox | **Gmail API** (read-only), scheduled incremental sync |
| AI extraction | Claude Haiku 5.5, API key held in tab memory only, per-session consent | Same model, key on the server |
| Auth | None (single browser) | Google OAuth with an account allow-list |

The user asked for a public URL on GitHub Pages. GitHub Pages serves static files only, so it cannot
keep OAuth tokens or an API key secret. Stage 1 therefore runs entirely in the browser and is built
around **repository interfaces** so that stage 2 swaps the storage layer without changing screens.

## Layers

```
src/lib/domain      Zod schemas = TypeScript types = Google Sheets columns (single source of truth)
src/lib/store       TradeStore: repository operations, optimistic versions, activity log, transactions
                    WorkspaceProvider: demo vs own workspace, persistence, automation loop
src/lib/engine      Pure business logic, no AI:
                      workflow.ts      7 independent tracks per deal + derived stage
                      missing.ts       what is missing on each contract, with whom, since when (opening screen)
                      lineNotes.ts     chased / put aside / not needed, kept per line in the settings
                      reminders.ts     follow-up rules, deduplicated, auto-closed when resolved
                      checklist.ts     required documents vs received versions
                      finance.ts       profitability, FX conversion, position book, exposure
                      correspondence.ts follow-up drafts (FR/EN)
                      search.ts        universal search
                      identifiers.ts   container (ISO 6346), IMO, references, dates, quantities
src/lib/pipeline    Document processing: text extraction, classification, matching, apply
src/lib/ai          Claude extraction: system prompt, output schema, cost control
src/lib/tracking    Ports, sea routes, position estimates, tracking links
src/lib/sheets      Google Sheets codec and sync logic (conflict detection, backoff)
src/lib/export      CSV / XLSX exports
src/components, src/app   Screens
```

### Records and versions

Every record has a stable id (`deal_id`, `contract_id`, …). Rows are **never** identified by their row
number, because users sort and insert rows in the spreadsheet. Each editable record carries
`record_version`, `created_at`, `updated_at` and `archived`.

* Writes go through `TradeStore.insert/update/archive`. An edit form passes the version it read
  (`expectedVersion`); if the record changed meanwhile (for example in the spreadsheet), a
  `ConflictError` is raised and nothing is overwritten.
* Every field change is appended to the **Activity Log** with previous value, new value, actor
  (you, TradeDesk, AI extraction (reviewed), import, spreadsheet edit), source and timestamp.
* `transaction()` groups multi-table writes; if any step fails, all of them are rolled back. In stage 2
  the same idea becomes a write-ahead record plus reconciliation of incomplete multi-sheet updates.

### Workflow engine

A deal is not a linear pipeline. Seven **independent tracks** are derived from the underlying records:
contract, booking, shipment, draft documents, customer approval, final documents and payment. Each
track is green (done), blue (in progress), amber (waiting), red (needs attention) or grey (not
applicable). The overall stage is the first track that still needs work; goods already at sea do not
hold the stage back. A stage override is possible but requires a written reason, and a deal cannot be
completed while any applicable track or task is outstanding unless each blocker is waived with a reason.

### What is missing

`missing.ts` answers the app's main question from the records alone: contracts, bookings, lots, document
checklists, payments and documents waiting for a check. It never reads the reminder tasks, because a task can be
ticked off and a missing B/L cannot. `actions/missing.ts` holds what he can do on a line; "it arrived" and "it is
done" write the records themselves. The notes he leaves on a line (chased, put aside, not needed) are kept in the
`line_notes` setting, so his other devices see them, and are merged when two devices wrote some.

### Reminder engine

Rules (see `docs/WORKFLOW_RULES.md`) generate tasks from the actual state, counting working days with
weekends and holidays. Each task has a dedupe key, so it is created once; when the condition disappears
(booking confirmed, document received, payment recorded) the task closes itself with the reason kept.

### Matching and extraction

Documents are matched to deals deterministically, in priority order: deal reference, contract reference,
booking, B/L, container number, e-mail thread, invoice/payment reference, supplier + customer, commodity +
quantity, destination and dates. Results are strong, probable, multiple or none. Company or commodity
alone never makes a strong match. Claude Haiku 5.5 is only called for documents that need it, with
structured outputs validated by Zod, and its proposals are reviewed before anything changes, unless the
user switches on automatic application of safe updates (strong match, no conflict, no ambiguity).

### Stage 2 target

* Next.js route handlers on the server for Google and Anthropic calls; OAuth refresh tokens encrypted at
  rest in a minimal operational store (sessions, tokens, sync cursors, job queue, locks), kept separate
  from the business data in Google Sheets.
* `SheetsRepository` implements the same repository interface: batch reads, cached snapshot, batched
  writes, exponential backoff on 429/5xx (Sheets allows 60 read and 60 write requests per minute per
  user per project), optimistic version checks, application-level write lock.
* Drive adapter: deal folders, uploads with consistent names, versions, duplicate detection by hash,
  folder moves on completion without breaking file ids, no public sharing links.
* Gmail adapter: read-only, history-based incremental sync every 5–15 minutes; on HTTP 404 for an
  expired history id, a full resync of the configured period.
