# Backup and recovery

## Static version (browser)

| Backup | How | Where |
|---|---|---|
| Automatic | Once a day when the app saves; the last 7 are kept | This browser |
| Manual JSON | Settings → Workspace & data → *Download a backup* | A file you keep (e.g. in Google Drive) |
| Workbook | Settings or Reports → *Download the database workbook (.xlsx)* | A file you keep; opens in Google Sheets |

**Restore**: Settings → Workspace & data → *Restore from a backup* (JSON). Each table is validated
before anything is replaced; you confirm the replacement; the restore is written to the activity log.
Automatic daily backups can be restored from the same screen.

Uploaded files are stored in the browser (IndexedDB) by SHA-256 hash. Keep the originals: the JSON backup
contains the records, not the files.

**If the browser stops saving** (private window, storage full or blocked), a red banner appears at the
top of every screen. Download a backup immediately.

## Server-hosted stage

* Google Sheets is the database: Google keeps its version history.
* A scheduled job copies the workbook to `TradeDesk/06 - Backups/` daily.
* Drive files are never overwritten; corrected documents are stored as new versions.
* Incomplete multi-sheet updates are reconciled from the operation journal on the next sync.
