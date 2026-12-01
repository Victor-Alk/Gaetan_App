# Setup and deployment

## 1. Run the static version locally

Requires Node.js 22.13 or later (24 recommended).

```bash
npm ci
npm run dev          # http://localhost:3000
npm test             # unit and integration tests (Vitest)
npm run test:e2e     # browser tests (Playwright; run `npx playwright install chromium` once)
npm run build        # static export into out/
```

## 2. Publish on GitHub Pages

The workflow `.github/workflows/deploy.yml` builds and publishes on every push to `main`.
Repository → Settings → Pages → Source: **GitHub Actions**. The site is served from
`https://<user>.github.io/<repository>/`; the build sets `NEXT_PUBLIC_BASE_PATH=/<repository>`.

## 3. Anthropic API key (AI extraction)

1. Create an account at <https://platform.claude.com>, add billing, and create an API key.
2. Set a monthly spend limit in the Console as a second safety net.
3. In TradeDesk: **Settings → AI & usage**, paste the key and tick the consent box.
   In the static version the key stays in the tab's memory only and is forgotten when you reload.
4. Model: `claude-haiku-5-5` (configurable). Prices used for estimates (editable in Settings) were read
   from <https://platform.claude.com/docs/en/about-claude/pricing> on 1 December 2026:
   USD 0.10 / 0.50 per million input / output tokens for prompts up to 100,000 tokens,
   USD 0.50 / 2.50 above.

## 4. Google Cloud project (needed for the server-hosted stage)

These steps prepare Gmail, Sheets and Drive access. They are documented now; the server code that uses
them is the next phase and has **not** been tested against live Google services.

1. <https://console.cloud.google.com> → create a project, e.g. `tradedesk`.
2. **APIs & Services → Library**: enable *Gmail API*, *Google Sheets API*, *Google Drive API*.
3. **OAuth consent screen**: user type *External* (or *Internal* with a Workspace domain);
   app name TradeDesk; add the trader's Google account as a **test user**.
4. **Scopes** (least privilege):

   | Scope | Why | Google classification |
   |---|---|---|
   | `openid`, `email`, `profile` | Sign-in and allow-list | Non-sensitive |
   | `https://www.googleapis.com/auth/drive.file` | Only files TradeDesk creates or the user opens with it | Non-sensitive |
   | `https://www.googleapis.com/auth/spreadsheets` | Read and write the TradeDesk workbook | Sensitive |
   | `https://www.googleapis.com/auth/gmail.readonly` | Read commercial e-mails and attachments | **Restricted** |

   Sources: Gmail, Drive and Sheets scope pages on developers.google.com (checked 1 December 2026).
   Restricted scopes require Google verification and, if restricted data is stored or transmitted by
   servers, a security assessment. While the app stays in **Testing** status, Google issues refresh
   tokens that **expire after 7 days** for these scopes, so the user must sign in again weekly until the
   app is verified (Google OAuth 2.0 documentation).
5. **Credentials → Create OAuth client ID → Web application**: add the deployed origin and the
   redirect URI `https://<your-domain>/api/auth/callback/google`. Store the client id and secret in the
   hosting provider's secret settings (never in the repository). See `.env.example`.

## 5. Spreadsheet and Drive initialisation

* **Workbook**: Settings → Workspace & data → *Download the database workbook (.xlsx)* produces the exact
  layout (one worksheet per entity, column order from `src/lib/domain/schemas.ts`; see
  `docs/SHEETS_SCHEMA.md`). Upload it to Google Drive and open it with Google Sheets to create
  "TradeDesk — Commercial Operations". The server stage will create it automatically.
* **Drive folders**: the structure is defined in `src/lib/domain/catalog.ts`
  (`TradeDesk/00 - Master Database … 99 - Documents Awaiting Classification`, and per-deal sub-folders
  `01 - Purchase Contracts … 10 - Other Documents`). The server stage creates them automatically.

## 6. Moving from the demo to real data

The demo workspace and your own workspace are stored separately and never mixed. Settings → Workspace &
data → *Start my own workspace* opens an empty workspace with the commodity catalogue. Back up regularly
(see `docs/BACKUP.md`).
