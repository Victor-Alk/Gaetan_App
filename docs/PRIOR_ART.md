# Prior-art check (1 December 2026)

A quick check of what already exists before building TradeDesk: 6 web searches, GitHub and Hugging Face
searches, and the product pages of the closest matches. Google Play and package registries were not
searched in depth.

| Product | What it does | Gap compared with TradeDesk | Status / price / licence |
|---|---|---|---|
| [Apollo Negoce](https://apollonegoce.com/) | CTRM for physical trading: contracts, positions, shipments, invoices; AI drafts contracts from e-mail/WhatsApp confirmations and flags missing documents | Enterprise CTRM; no Google Sheets/Drive storage stated | © 2026; demo on request; proprietary |
| [Chinsay](https://www.chinsay.com/) | Contract intelligence: extracts terms from PDFs/e-mails, clause comparison with risk scoring, obligations | Contract-focused; automatic Gmail ingestion not stated | © 2026; demo on request; proprietary |
| [CommodityAI](https://commodityai.com/platform) | AI agents classify trade documents and sync with CTRM/ERP | Sits on top of systems a solo trader does not have | © 2026; demo on request; proprietary |
| [Cogito AI](https://www.cogitoai.tech/) | Deal capture from e-mails, invoice and broker reconciliation | Same | © 2026; proprietary |
| [Commod](https://commod.ai/) | Counterparty, shipment and delivery-commitment checks | Little detail published | © 2026; access on request |
| [Tradyon](https://apps.apple.com/app/tradyon/id6757229241) | iPhone app for agri traders: contacts, notes, follow-ups | No contract/booking/document pipeline | Free + in-app plans (USD 29–249) |
| [AgriMargin](https://github.com/Raviteja0707200/agrimargin) | Single-user web app with server storage | Tiny, no licence (cannot be reused) | 6 commits |
| [bol-bench](https://huggingface.co/datasets/sleepyheeler/bol-bench) | 25 synthetic bills of lading with ground truth | A test set, not an application | Apache-2.0 |

**Conclusion.** Nothing found combines a light single-trader tool, Google Sheets as the database, Drive
filing, Gmail ingestion and document-by-document tracking to payment. No open-source base worth forking.

**Features adopted from these products** (re-implemented, no code or branding copied): position book
(Apollo), cross-document consistency checks (TradDocs/Apollo), clause comparison against an approved
template and deal recap from pasted text (Chinsay), invoice/contract reconciliation and counterparty
exposure (Cogito/Commod), contact-level interaction log with follow-up dates (Tradyon), and vessel tracking.
