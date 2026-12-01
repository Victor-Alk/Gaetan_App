# Workflow and reminder rules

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
A task you complete yourself is not recreated for the same condition; marking a booking follow-up as
done restarts the interval from today.
