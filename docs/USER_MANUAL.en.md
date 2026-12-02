# TradeDesk — user manual

## At a glance

Open TradeDesk: the **Overview** tells you how many deals are active, which need your attention, whom to
contact today and why. Every indicator links to the matching list. The **Daily briefing** sums it up on
one page you can copy or print.

Each deal has seven independent status pills: **Contract, Booking, Shipment, Draft docs, Approval,
Final docs, Payment**.
Green = done · blue = in progress · amber = waiting · red = needs attention · grey = not applicable.

## Daily work

1. **Today's priorities** (Overview or *Tasks & follow-ups*): for each follow-up, click **Message** to get
   a ready e-mail (French or English depending on the contact), then **Copy** or **Open in my mail
   program**. TradeDesk never sends anything itself. Click **Done** when settled, or **Snooze**.
2. Follow-ups **create and close themselves**: once the booking is confirmed, the forwarder follow-up
   disappears (it stays visible under "Completed", with the reason).
3. **Add a document** (*Document inbox*): drop a PDF, a photo, a Word or Excel file, or a saved e-mail
   (.eml). You can also paste the text of an e-mail or WhatsApp message. TradeDesk recognises the
   document, finds the deal and proposes the updates.
4. **Review**: the document on the left, what was read on the right, with the excerpt behind each value.
   Red lines contradict what is already recorded. Tick what is right and click **Approve ticked**.
   Nothing is saved before you approve. If a document could belong to two deals, TradeDesk asks you to
   choose: it does not guess.

## A deal

*All deals* → click the reference. Tabs: Overview (to do, money), Contracts (versions, signatures,
contract generator), Booking, Shipments (containers, map), Documents (required documents, versions,
approvals, cross-document consistency check), Payments, Communications, Tasks, History (who changed
what, and when).

A document is never overwritten: a corrected version becomes version 2. A customer approval is recorded
only when it is explicit, and against the version approved.

## Vessel tracking

*Vessel tracking* shows where your goods are according to the schedule (estimated route, ETA, delays).
To see a vessel's real position, enter its IMO number (from the booking confirmation or the bill of
lading) and click **Show live AIS position** (VesselFinder map).

## Money

Amounts stay in their currency. For a total in another currency, record the rate in *Settings →
Exchange rates* with its source. An unknown cost is never counted as zero: it is flagged.

## Artificial intelligence (optional)

*Settings → AI & usage*: paste your Anthropic key and tick the consent box. The key is kept only while
the tab stays open. A monthly budget caps spending. Without a key, TradeDesk already reads the text of
PDFs and e-mails; the key mainly helps with scanned documents.

## Demo and real data

The site opens in **demonstration mode** (fictional companies and figures). For your real deals:
*Settings → Workspace & data → Start my own workspace*. The demo stays separate. Your data stays in this
browser: **download a backup regularly** (same screen).

## New in version 0.2

- **Seven sections** in the sidebar: Today, Deals, Documents, Vessels, Partners, Reports, Settings. The
  former screens (contracts, bookings, follow-ups, calendar…) are tabs at the top of each section.
- **The voyage rail**: each deal is a route of seven stations (contract → payment). A red station needs
  your attention; click it on the deal page to open the right tab.
- **Gaetan's Gmail and Google Drive**: *Settings → Connections → Google* (guide:
  `docs/GOOGLE_SETUP.fr.md`). Then *Documents → Import my e-mails*; approved documents are filed in the
  deal's Drive folder, and deals are saved to a Google Sheets workbook you can open.
- **Deal from a message**: *Deals → From a message*, paste the WhatsApp recap.
- **Import a spreadsheet**: *Deals → Import a spreadsheet* (your file is never modified).
- **On the phone**: *More → Install TradeDesk*; swipe a follow-up left to mark it done; *Documents →
  Take a photo of a document*.
