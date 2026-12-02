# TradeDesk

Commodity trade management for a physical commodity trader: deals, contracts, bookings, vessels,
shipping documents, payments and follow-ups in one place, with automatic reminders and document
extraction. Built first for raw cashew nuts, cashew kernels and CNSL; any commodity can be added.

**Live demo:** <https://victor-alk.github.io/Gaetan_App/> — demonstration mode with fictional data
(every company, vessel and figure is marked *Demo*).

## What this first version is

A complete web application that runs entirely in the browser and is published on GitHub Pages. It works
without any credentials:

* **What's missing**, the opening screen: for each contract, what is missing, with whom, since when, and one
  button to chase, check or prepare it. Also a **daily briefing** and a **calendar**.
* **All deals** in one spreadsheet-style table with seven independent status tracks per deal (contract,
  booking, shipment, draft documents, approval, final documents, payment), plus Kanban, calendar and
  archive views.
* **Deal workspace** with contracts and versions, bookings, shipments and containers, the shipping
  document checklist, cross-document consistency checks, payments and costs, profitability,
  correspondence, tasks and the full activity history.
* **Vessel tracking**: world map with estimated routes and positions, ETA slippage, free-time
  countdown, container number validation, and the live AIS position from VesselFinder for any vessel
  with an IMO number.
* **Document inbox**: drop PDFs, images, Word, Excel, CSV or e-mail (.eml) files. TradeDesk hashes them,
  detects duplicates, classifies them, extracts references deterministically, matches them to the right
  deal and proposes updates for review. With an Anthropic API key (held in memory for the session only)
  it also uses **Claude Haiku 5.5** for structured extraction.
* **Automatic follow-ups** from the real state of each deal, counted in working days, never duplicated
  and closed automatically when resolved; one-click follow-up e-mails in French or English.
* **Companies** with contacts, history and measured performance; **reports** (profitability with explicit
  FX, position book, exposure, exports to CSV/Excel and the full Google Sheets workbook layout).

**Round 2** adds a calmer design built around the voyage rail, a direct connection to the trader's **own
Gmail and Google Drive from the browser** (no server: database as a Google Sheets workbook in his Drive,
documents filed in his Drive folders, e-mail import), a first-use wizard, deals created from a pasted
message, an importer for his existing spreadsheet, and an installable phone app. The Google connection
needs a free OAuth client ID created with his Gmail: see [docs/GOOGLE_SETUP.fr.md](docs/GOOGLE_SETUP.fr.md).
See [docs/FEATURES.md](docs/FEATURES.md) for exactly what is implemented, partial or planned.

**Round 3** brings a new trading-platform design (light, with a dark theme on request), partner photos, WhatsApp
from every phone number, price quotes with history and quote-from-message, reference prices with
daily central-bank exchange rates, positions with indicative mark-to-market, warehouse stock lots,
bank lines and a cash forecast, business expenses with reimbursement requests and reminders,
container tracking through carrier APIs, and a morning summary e-mail sent by a Google Apps Script
in the trader's own account (`apps-script/TradeDesk.gs`). Reimbursement requests leave by themselves
from his Gmail to his manager only (the one automatic e-mail, see [docs/SECURITY.md](docs/SECURITY.md)). AI stays limited to filling forms from
documents the code cannot read.

**Version 0.5** answers the trader's own feedback ("trop d'infos tue l'info"): the app opens on *Ce qui manque*,
the menu has five entries and a closed "Plus", and a chase never hides something that has not arrived. See
[docs/WORKFLOW_RULES.md](docs/WORKFLOW_RULES.md) for the rules of each line.

Compared with Apollo Négoce (a CTRM for physical commodities), TradeDesk now covers contract capture
from a confirmation, positions and mark-to-market, shipment execution with missing documents, AIS and
carrier tracking, warehouse lots and keeper reports, invoice checks against contract and B/L, credit
lines and cash forecast, and freight rates. Not covered on purpose: EUDR (cashew is not in scope of
the EU regulation), futures hedging (no cashew futures market), accounting entries (kept by the
employer), and autonomous AI agents (the brief asks for code-based automation).

## Quick start

```bash
npm ci
npm run dev        # http://localhost:3000
npm test           # unit and integration tests
npm run test:e2e   # builds, then runs the browser tests (Playwright)
npm run build      # static export into out/
```

Pushing to `main` deploys to GitHub Pages through `.github/workflows/deploy.yml`.

## Project structure

```
src/app/               screens (one folder per route)
src/components/        shell, UI primitives, screen components
src/lib/domain/        entities (Zod), vocabularies, catalogue, Drive layout
src/lib/store/         store, repository interface, persistence, workspace provider
src/lib/engine/        workflow, reminders, checklist, finance, search, correspondence, identifiers
src/lib/pipeline/      document processing and matching
src/lib/ai/            Claude extraction (prompt, schema, cost control, session key)
src/lib/tracking/      ports, sea routes, position estimates, links
src/lib/sheets/        Google Sheets codec and sync logic
src/lib/google/        Browser connection to the trader's Gmail, Drive and Sheets
src/lib/importer/      Spreadsheet importer
src/lib/market/        Daily reference exchange rates
src/lib/actions/       Writes: deals, tasks, quotes, expenses
apps-script/           Optional Google Apps Script (morning summary e-mail)
src/lib/export/        CSV and XLSX
src/lib/demo/          demonstration data
public/demo-docs/      fictional sample documents for every test scenario
tests/unit/            Vitest
tests/e2e/             Playwright
docs/                  architecture, setup, security, backup, schema, rules, user manuals
```

## Documentation

* [Design guide](docs/DESIGN.md) · [Architecture](docs/ARCHITECTURE.md) · [Setup and deployment](docs/SETUP.md) · [Connecter Gmail et Drive (FR)](docs/GOOGLE_SETUP.fr.md)
* [Google Sheets schema](docs/SHEETS_SCHEMA.md) · [Workflow and reminder rules](docs/WORKFLOW_RULES.md) · [Extraction](docs/EXTRACTION.md)
* [Security](docs/SECURITY.md) · [Backup and recovery](docs/BACKUP.md)
* [Guide d'utilisation (FR)](docs/USER_MANUAL.fr.md) · [User manual (EN)](docs/USER_MANUAL.en.md)
* [Features: implemented, partial, planned](docs/FEATURES.md) · [Prior-art check](docs/PRIOR_ART.md)

## Licence

Private project. All rights reserved.
