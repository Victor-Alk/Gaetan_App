# TradeDesk — user manual

## At a glance

Open TradeDesk: the **What's missing** screen has one line per contract (or per lot): what is missing, with
whom, since when, and one button. For example: "B/L not sent, Supplier, 5 days, **Chase**".

- Red: the limit has passed. Amber: a fixed deadline within two working days.
- The filters **Me, Supplier, Customer, Forwarder, Bank** show what each one has to do.
- **Chase** opens the message, already written (e-mail or WhatsApp): you send it. The line stays, with "chased
  today", until the thing arrives.
- **Check** opens a received document. **Prepare**: you have something to do.
- The **…** menu: *Received another way* (by WhatsApp, by hand: tick what you received), *Remind me on…*,
  *No longer needed*.
- Click the line to open the contract at the right place.

The menu: **What's missing, Contracts, Received documents, Vessels, Partners**. Everything else is under **More**
(Money, Prices, Stock, Expenses, Follow-ups). A screen that left the menu is found with the search (type
"bookings", "shipments"…).

Each contract has seven independent steps: **Contract, Booking, Shipment, Draft docs, Approval,
Final docs, Payment**.
Green = done · blue = in progress · amber = waiting · red = needs attention · grey = not applicable.

## Daily work

1. Start with **What's missing**, from the top: the most pressing comes first. Messages are written in French or
   English depending on the contact. TradeDesk does not send these messages itself.
2. Lines **close themselves**: once the booking is confirmed or the document recorded, the line moves to the next
   step ("Documents received, to send to the customer").
3. **Add a document** (*Received documents*): drop a PDF, a photo, a Word or Excel file, or a saved e-mail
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

## New in version 0.5

- **What's missing** replaces the home screen. Prices, the map, bank lines and expenses are in their own sections.
- **Short menu**: five entries, then **More** and **Settings**. One red number: the lines of "What's missing".
- "Deals" is now called **Contracts**.
- **Done** on a follow-up means "I asked again": it comes back until the document, approval or payment arrives.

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

## New in version 0.3

- **New look**: light ground and easy-to-read text; a dark theme, if you prefer it, with the moon button at the top right.
- **Partner photos**: on a customer's or supplier's page, tap the camera on its logo (or on a contact)
  and choose an image. It shows everywhere in the app.
- **WhatsApp**: tapping a number opens WhatsApp. In "Prepare a follow-up", **Send on WhatsApp** opens
  the chat with the message ready: you send it yourself.
- **Market → Quotes**: record every price you receive (supplier offer, customer bid, freight rate).
  **From a message**: paste the WhatsApp message and TradeDesk fills in the quote (it understands
  "15e le kilo"). The chart shows how each partner's prices move; "Accepted: create the deal" creates
  the deal in one step.
- **Market → Reference prices**: the day's exchange rates (updated daily), the reference prices you
  follow, and the official 2026 floor prices to add in one click.
- **Market → Positions**: what you bought and sold by shipment month, valued at the latest reference
  price (indicative).
- **Stock**: your warehouse lots (bags, weights, KOR, nut count, moisture), the keeper's report
  compared with your weights, split, merge, allocate a lot to a shipment.
- **Finance**: the cash forecast for the next 12 weeks and your bank lines, with an alert at 80 % use.
- **Expenses**: add a bill (photo or PDF); TradeDesk reads the total, VAT and date, and Claude can
  complete it if you ask. The request then leaves **by itself** to your manager, from your Gmail, with
  the Excel file and the receipts. TradeDesk then asks **"Have you been reimbursed?"** until it is done.
  - *First time*: in **Settings** (on the Expenses page), enter your manager's address, then click
    **Send from this device**. It is the only address TradeDesk writes to.
  - *When*: 10 minutes after the last expense saved, to leave time for corrections. You can choose once
    a week or the 1st of the month, or **Send now**.
  - *Conditions*: TradeDesk open and Google connected. Otherwise the request waits, and the screen says so.
  - *Receipts photographed on the phone*: connect Google on the phone too (same account). Each receipt is
    copied to your Drive, and your computer attaches it. If a photo has not arrived yet, the expense waits
    for it, or you click **Send without the receipt**.
  - *You prefer to send them yourself?* Settings → **By myself**: TradeDesk prepares the e-mail and the
    attachments, you send them.
  - *Reminding your manager*: the message is shown to you and leaves only when you click.
- **Vessels**: with your carrier API access (Hapag-Lloyd, CMA CGM, Maersk), the container number is
  enough to get the vessel, IMO and ETA; you approve the updates.
- **Morning summary by e-mail**: *Settings → Connections*, copy the script into your Google workbook
  (3 steps). Every morning at 7:00 you receive the day's follow-ups, even with TradeDesk closed.
