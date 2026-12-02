/**
 * Google connection for the static TradeDesk site: the trader's own Gmail (read-only), Drive
 * (files created by TradeDesk only, scope drive.file) and the Sheets workbook, straight from the
 * browser with his own Web OAuth client ID. No server, no Google client library, tokens in memory.
 *
 * Each module states at its top what was checked against Google's documentation (2026-12-01).
 *  - auth.ts         GoogleAuth: GIS token client, connect / getAccessToken / disconnect.
 *  - http.ts         googleFetch, NeedsReconnect, GoogleApiError, FR/EN error messages, retries.
 *  - drive.ts        folder tree, deal folders, uploads (dedup by SHA-256), move/rename, download.
 *  - spreadsheet.ts  workbook creation, lookup and header check.
 *  - sheetsSync.ts   browser sync controller around sheets/sync.ts runSync.
 *  - gmail.ts        search query, paging, raw messages, history-based incremental import.
 *  - integration.ts  what the screens call: Drive saveFile for the pipeline, filing approved
 *                    documents, Gmail import into the pipeline (Gmail ids, direction).
 *  - gmailSend.ts    the one thing TradeDesk sends (scope gmail.send, asked only when sending is
 *                    on): reimbursement requests and their follow-up to his manager (2026-12-02).
 */
export * from './http';
export * from './auth';
export * from './drive';
export * from './spreadsheet';
export * from './sheetsSync';
export * from './gmail';
export * from './gmailSend';
export * from './integration';
