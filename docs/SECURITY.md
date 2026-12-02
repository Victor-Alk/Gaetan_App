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
  copied to his own Drive: receipts in `07 - Expense Receipts`, partner photos in `03 - Companies`.
  TradeDesk never shares a Drive file. Deleting an expense in TradeDesk does not delete its copy in
  Drive: he deletes it there. Partner logos are never fetched from the internet (no favicon service),
  so partner names do not leave the app. A receipt is sent to Anthropic only when he clicks "Lire avec
  Claude", with the session key and the consent already required for documents.
* **Morning summary (Google Apps Script)**: runs in his own Google account, only reads his workbook
  and e-mails only him (`Session.getEffectiveUser()`); no AI, no third party. Installed and removed by
  him (`apps-script/TradeDesk.gs`).
* **No automatic sending, with one exception** (next section): follow-ups to customers, suppliers and
  forwarders, contracts and WhatsApp messages are prepared; he sends them himself.

## Sending the expense requests (decided on 2 December 2026)

The original brief says "Never automatically send an email without Gaetan's approval". The project
owner decided one exception: **reimbursement requests to his manager leave from his Gmail by
themselves**. Everything else in the brief stands. The exception is kept narrow in code
(`src/lib/actions/sendClaim.ts`, `src/lib/engine/expenseSending.ts`, `src/lib/google/gmailSend.ts`):

* **One recipient.** Only the manager address saved in Frais → Réglages: one plain address, checked
  again at each send. No copy, no blind copy; line breaks are removed from every header value.
* **One kind of message.** The request (details, Excel summary, receipts) is built by ordinary code
  from expenses he saved himself after checking the form. No AI takes part. The follow-up to the
  manager ("Relancer mon responsable") is shown in full and leaves only on his click.
* **Off until he allows it.** Nothing leaves before he enters the address, connects Google with the
  send permission and clicks "Envoyer depuis cet appareil". He can switch to "Par moi-même" at any
  time. The demo never sends.
* **Smallest permission.** `gmail.send` is requested only while automatic sending is on. Google calls
  it a *sensitive* scope; technically it allows any e-mail, so the limit to the manager is TradeDesk's
  own code, stated on the Connexions screen. The token stays in memory for about an hour, so a request
  leaves only while TradeDesk is open with Google connected.
* **Time to correct.** By default a request leaves 10 minutes after the last expense was saved or
  changed, and never while an expense form is open. Expenses without an amount or an exchange rate are
  held back, never guessed.
* **Never twice.** One device sends (its random id is kept in that browser; the settings name it). Two
  tabs share their data and send one at a time (Web Locks). The workbook is read just before sending,
  so a request already sent from the other device is known. A send is never retried blindly: an attempt
  without an answer is looked up in Sent mail first. Before any automatic send, Sent mail is also
  searched for the reference; if it is there (an old backup was restored, for example), TradeDesk stops
  and leaves the request to him.
* **The right receipt.** Receipts are attached from the sending browser, or from his Drive when another
  device added them. A file from Drive is used only if it is exactly the one recorded on the expense
  (SHA-256): one replaced or edited in Drive is never attached in its place. An expense whose receipt
  cannot be had yet waits, and the screen says what to do; an automatic request never leaves without a
  receipt that exists (he can send it without, on his click), unless the attachments exceed 18 MB (the e-mail then names the missing ones).
* **Traceable.** Attempts, errors and sends are written to the history, with who sent (TradeDesk or
  him) and the Gmail message ids. E-mail bodies are not logged.

Not tested with a real Gmail account yet: the tests use a simulated Gmail. To check with the first real
connection: that a request arrives with its attachments, that a photo taken on the phone reaches the
laptop through Drive, the sender name Gmail shows, and that
searching Sent mail by reference finds it.

## Server-hosted stage (required before real multi-device use)

* Google sign-in with an allow-list of accounts; secure, http-only session cookies.
* OAuth refresh tokens encrypted at rest (AES-256-GCM, key from the hosting secret store).
* Least-privilege scopes (`drive.file`, `spreadsheets`, `gmail.readonly`; `gmail.send` only for the
  expense requests above).
* All Google and Anthropic calls server-side; nothing secret in client code.
* Rate limiting, audit logs, security headers (CSP, HSTS), backup of the workbook to
  `06 - Backups`, retention and deletion controls.
* No logging of document contents or e-mail bodies in deployment logs.
* Before any commercial release: tenant isolation, organisation-level permissions and an independent
  security review. Restricted Gmail scopes require Google verification.

Commercial data is never used to train models or build shared datasets. Review Anthropic's commercial
terms (<https://www.anthropic.com/legal/commercial-terms>) and Google's Workspace API user data policy
(<https://developers.google.com/workspace/workspace-api-user-data-developer-policy>) before going live.
