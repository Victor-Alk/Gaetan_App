# Workflow and reminder rules

## What is missing (the opening screen)

Source of truth: `src/lib/engine/missing.ts`. Worked out from the records each time something changes, never
from the reminder tasks. A line appears as soon as somebody has to do something; it is red once the interval
has passed. "bd" = working days. The intervals are those of **Settings → Reminders**.

| Line | Appears | With | Counted from | Red after |
|---|---|---|---|---|
| Booking, B/L, contract… received, to check | a received document waits for his check; it replaces the line it would close | me | day received | never |
| Contract(s) to prepare | deal agreed, no contract recorded, nothing loaded | me | agreement | 1 bd |
| Contract to send / received, to sign | contract being prepared / received | me | change of status | 1 bd |
| Contract not signed | waiting for the manager's signature | me | change of status | 2 bd |
| Contract not signed | sent to the supplier or the customer | them | sent date | 2 bd |
| Shipping date to set | booking needed and no date at all (first lot waiting) | me | creation | 2 bd |
| Booking to request | 21 days before the planned shipment | me | that day | 1 bd |
| Waiting for the booking | requested, not confirmed | forwarder | request | 1 bd |
| Loading not confirmed | 3 days before loading, or 2 days before the cargo cut-off | supplier | the date, once passed | the date |
| Instructions and VGM to send | 2 days before the documentation cut-off | me | (deadline) | the date |
| Vessel gone? To confirm | planned departure passed, not recorded | me | planned departure | 1 bd |
| B/L (or another document) not sent | the vessel left, or its planned departure has passed | supplier | departure | 2 bd |
| Corrected document not sent | the customer asked for corrections | supplier | request | 1 bd |
| Documents received, to send to the customer | the set of drafts is complete | me | last one received | 1 bd |
| Customer has not approved the documents | sent, not approved | customer | sent date | 1 bd |
| Originals not sent | everything approved, originals not received | supplier | approval | 2 bd |
| Originals to send to the bank / customer | originals received | me | received | 1 bd |
| Bank has not confirmed the originals | sent to the bank (CAD, collection, L/C) | bank | sent date | 5 bd |
| Payment not received | the due date has come; or, without a due date, the bank has the originals of one more lot than was paid | customer | due date / bank receipt | due date / 5 bd |
| Payment to make | 3 days before the due date | me | the date, once passed | the date |
| His own reminder | its date has come | me | its date | its date |

* **One line per contract**, or per lot when a contract has several. In bold: what arrived, then what is late or has a
  deadline within two working days, then the rest; in each group, what blocks the other steps. The others are listed below it.
* **Order of the lines**: arrived and to check; fixed deadline within two working days; past the limit, longest wait first;
  the rest; then what was chased recently, until it is time to chase again.
* **A line leaves** when its record changes, or with "no longer needed" (a reason is asked; documents are taken off the
  checklist). "Remind me on…" hides it until that day. A note (chased, aside, not needed) counts only for the wait it was
  written in.
* Not shown: deals still being negotiated (except his own reminders), cancelled, completed or archived ones.

# Tracks and reminder tasks

Source of truth: `src/lib/engine/workflow.ts` and `src/lib/engine/reminders.ts`. Intervals are editable in
**Settings → Reminders**. "bd" = working days (weekends and configured holidays skipped; Côte d'Ivoire
fixed and Easter-based holidays are pre-filled; Islamic holidays must be added once announced).

## Independent tracks per deal

| Track | Green (done) | Amber (waiting) | Red (attention) | Grey |
|---|---|---|---|---|
| Contract | every needed contract signed (purchase and/or sale by deal type) | awaiting internal or counterparty signature, amendment pending | a signature follow-up is overdue | intermediary deal with no contract |
| Booking | booking(s) confirmed for every shipment | requested, awaiting forwarder | cargo cut-off within the alert window, or follow-up overdue | not required (counterparty arranges freight) |
| Shipment | arrived | ETA slipped by ≥ the alert threshold | expected loading date passed without loading | stock purchase not planned |
| Draft documents | every required document received | some received | departure + interval passed with documents missing | no checklist |
| Approval | customer approved every draft | sent, awaiting the customer | corrections requested, or approval chase overdue | purchase-only or intermediary deal |
| Final documents | originals released | issued but not all; or to send to the bank | finals overdue after approval | no checklist |
| Payment | all paid | due within 7 days | a payment is past its due date | none recorded |

Blue means in progress. The overall stage is the first track still needing work (goods at sea do not
hold it back). A manual stage override needs a written reason. A deal cannot be completed while an
applicable track or task is outstanding unless each blocker is waived with a reason.

## Reminder rules (defaults)

| Rule | Condition | Task due | Default |
|---|---|---|---|
| Send contract | contract being prepared | status date + interval | 1 bd |
| Review received contract | contract received from counterparty | + interval | 1 bd |
| Internal signature | awaiting internal approval / manager signature | + interval | 2 bd |
| Counterparty signature | sent, not signed | sent date + interval | 2 bd |
| Request booking | booking required, none requested | expected shipment − days | 21 days |
| Booking follow-up | requested, not confirmed | request or last follow-up + interval | 1 bd |
| Cut-off alert | confirmed booking, goods not loaded | shown from cut-off − days; due on cut-off | 2 days |
| Supplier loading update | not loaded | expected loading − days | 3 days |
| Draft documents missing | departed, required drafts missing | departure + interval | 2 bd |
| Customer approval | drafts sent to customer, not approved | sent date + interval | 1 bd |
| Corrections | customer requested corrections, no corrected version | request date + interval | 1 bd |
| Final documents missing | drafts approved, finals missing | approval + interval | 2 bd |
| Originals to bank | finals received, not sent to the bank | receipt + interval | 1 bd (urgent) |
| Payment | not paid, due date known | shown 3 days before; due on the due date; urgent once overdue | 3 days |
| Conversation follow-up | a call, message or meeting has a follow-up date and nothing newer with that company | follow-up date | — |

Each rule task has a dedupe key, so it is created once. When the condition disappears (booking
confirmed, document received, payment recorded) the task is closed automatically with the reason
"Closed automatically: the condition that created this task no longer applies", and the history is kept.
Marking a follow-up as done means "I asked again": for a booking, a signature, drafts, an approval, corrections,
originals or a customer payment, the interval restarts from that day and the task comes back until the thing arrives.
Other tasks you complete yourself are not recreated for the same condition.
