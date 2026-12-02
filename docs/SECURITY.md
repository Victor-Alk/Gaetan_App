# Security and confidentiality

TradeDesk handles customer and supplier identities, prices, margins, contracts and banking documents.

## What this static version does

| Risk | Measure |
|---|---|
| Leaking the Anthropic key | The key is held in the tab's memory only (`src/lib/ai/session.ts`): never written to localStorage, IndexedDB, cookies, exports, the spreadsheet or logs; masked after entry; forgotten on reload. |
| Sending confidential documents to a third party without approval | Documents go to Anthropic only after an explicit per-session consent in Settings, and only when a deterministic pre-filter finds them relevant. |
| Prompt injection inside documents | Document text is treated as data. A deterministic detector flags instruction-like text ("ignore previous instructions", "mark as paid", …) as a warning. The AI only proposes values; the application validates them with Zod and applies only permitted field updates, after review unless safe auto-apply is switched on. |
| Fabricated data | Unknown values stay empty. Signatures, approvals, departures and payments are recorded only from explicit evidence. |
| Spreadsheet formula injection | CSV, XLSX and Sheets writers prefix values starting with `=`, `+`, `-`, `@` so they are never executed as formulas. |
| Malicious or oversized files | Type and size validation (25 MB), hashing before processing, no file is executed; PDFs are rendered with pdf.js. |
| Mixing demo and real data | Separate workspaces; every demo record is marked "Demo"; demo vessels have no IMO number. |
| Losing data | Append-only activity log, daily automatic backups (7 kept), JSON backup and restore, workbook export. |
| Third-party content | The VesselFinder live map loads only when the user asks for it, inside a sandboxed frame, with a validated IMO/MMSI. |
| Search engines | `robots: noindex`. |

**Limits of the static version.** Data lives in the browser profile: anyone with access to that
computer account can read it. There is no login. Do not put real commercial data in it on a shared
computer. GitHub Pages cannot set HTTP security headers.

## Round 3 additions (December 2026)

* **Carrier tracking keys** (Hapag-Lloyd, CMA CGM, Maersk): typed by the trader, held in memory for
  the browser tab only (`src/lib/tracking/carrierSession.ts`), never stored, synced or logged; errors
  never include a key, header or response body. Maersk's OAuth secret would sit in the browser: the
  screen says so, and a server is the right place for it later.
* **Exchange rates**: once a day the app asks api.frankfurter.dev for reference rates. Only currency
  codes are sent; the request can be switched off (Marché → Prix de référence). EUR ↔ XOF always uses
  the fixed BCEAO parity.
* **Receipts and photos**: kept in the browser's file store (IndexedDB) and, when Google is connected,
  copied to his own Drive. Partner logos are never fetched from the internet (no favicon service), so
  partner names do not leave the app. A receipt is sent to Anthropic only when he clicks "Lire avec
  Claude", with the session key and the consent already required for documents.
* **Morning summary (Google Apps Script)**: runs in his own Google account, only reads his workbook
  and e-mails only him (`Session.getEffectiveUser()`); no AI, no third party. Installed and removed by
  him (`apps-script/TradeDesk.gs`).
* **No automatic sending**: reimbursement requests, follow-ups and WhatsApp messages are prepared;
  he sends them himself from his mail program or WhatsApp.

## Server-hosted stage (required before real multi-device use)

* Google sign-in with an allow-list of accounts; secure, http-only session cookies.
* OAuth refresh tokens encrypted at rest (AES-256-GCM, key from the hosting secret store).
* Least-privilege scopes (`drive.file`, `spreadsheets`, `gmail.readonly`); Gmail read-only.
* All Google and Anthropic calls server-side; nothing secret in client code.
* Rate limiting, audit logs, security headers (CSP, HSTS), backup of the workbook to
  `06 - Backups`, retention and deletion controls.
* No logging of document contents or e-mail bodies in deployment logs.
* Before any commercial release: tenant isolation, organisation-level permissions and an independent
  security review. Restricted Gmail scopes require Google verification.

Commercial data is never used to train models or build shared datasets. Review Anthropic's commercial
terms (<https://www.anthropic.com/legal/commercial-terms>) and Google's Workspace API user data policy
(<https://developers.google.com/workspace/workspace-api-user-data-developer-policy>) before going live.
