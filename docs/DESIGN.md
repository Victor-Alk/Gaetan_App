# TradeDesk design guide — "calm, clear, alive"

TradeDesk is used every day by one trader moving cashew and CNSL from West Africa to Asia and Europe.
The screen's job: **who do I contact today, and where does each deal stand**. Every screen answers that
with as little reading as possible.

## Principles

1. **One focal point per screen.** Decide what the trader must see first; give it size and space;
   everything else is quieter.
2. **Colour only for state.** Green done, blue in progress, amber waiting, red needs attention, grey not
   applicable. Everything else is ink and grey. No decorative colour, no gradients.
3. **Spacing instead of boxes.** Regions are separated by space and a heading (`Section`), not by a
   bordered card. Use `Card` only for something you act on as a group (a list of follow-ups, a form).
4. **Say it once.** A company, a reference or a date appears once per row. No repeated chips.
5. **The voyage rail is the signature.** A deal is a route of seven stations (contract → booking →
   vessel → drafts → approval → originals → payment). Use `JourneyRail` wherever a deal's status is shown,
   instead of seven pills. Only one other piece of state text sits next to it: the most urgent thing.
6. **Plain French first.** Sentence case, verbs, no jargon without a "?" explanation, no ALL CAPS labels,
   no strings like "A · B · C" (use layout: two lines, or a comma), no "→" appended to links.
7. **Calm motion.** One moment per screen at most (the rail fills once on load; a done follow-up slides
   away). Motion answers an action. `prefers-reduced-motion` is respected globally.

## Tokens (src/app/globals.css)

| Token | Value | Use |
|---|---|---|
| `canvas` | #EEF1F0 chart paper | page background |
| `surface` | #FFFFFF | cards, inputs, tables |
| `sunken` | #E6EAE8 | segmented controls, quiet fills |
| `ink` / `ink-2` | #13262A / #34484B | text |
| `muted` / `faint` | #5F716D / #93A29E | secondary text, disabled |
| `sidebar` | #0F2629 harbour | sidebar |
| `accent` | #17695E lagoon | primary actions, links, active tab |
| `ok` / `wait` / `alert` / `info` / `na` | #2E7A50 / #A86B12 / #BF3B2B / #2C6797 / #8A9692 | states (each has a `-soft` background) |

Radii: `--radius-card` 12 px for surfaces, `--radius-control` 8 px for buttons/inputs, full for pills.
Shadows: hairline ring + 1–2 px soft shadow on cards only.

## Type (IBM Plex Sans; Plex Mono only for codes read character by character: container, IMO)

| Role | Class | Size |
|---|---|---|
| Display (one per screen at most) | `text-display font-semibold` | 28/35 |
| Page title | `text-title font-semibold` (PageHeader) | 21/28 |
| Section heading | `text-heading font-semibold` (Section) | 15.7/22 |
| Body | default | 14/21 |
| Secondary | `text-[13px] text-muted` | 13 |
| Caption | `text-[12px] text-muted` | 12 |

Numbers always tabular (`font-tabular`, already the body default). Line length ≤ 75 characters for prose.

## Components (src/components/ui/ui.tsx)

- `JourneyRail({ tracks, size: 'sm'|'md'|'lg', animate })` — sm in rows, md in cards, lg (with station
  labels) in the deal header. `worstTrack(tracks)` gives the one state to name next to it.
- `Section({ title, description, action })` — titled region, no box.
- `Figure({ value, label, tone, href, hint })` — a headline number set on the page (max 3–4 per screen).
- `Card` — surface for interactive groups. `PageHeader`, `Tabs`, `Segmented`, `Badge` (rounded-full,
  soft background, no ring), `Notice`, `EmptyState` (always one clear next step), `DetailList`.
- **Task row pattern** — line 1: verb + who ("Relancer Ebrié Logistics"); line 2: what and why, short
  ("Réservation DEMO-2026-0034, demandée il y a 4 jours"); right: one primary action (Message) and a
  quiet "Fait"; overflow menu for Reporter / Annuler. Overdue = red dot + "en retard de 4 j" in red on
  line 2, nothing else red.
- Section tabs come from the shell (`src/components/shell/nav.ts`); pages do not repeat them.

## Layouts

- **Aujourd'hui**: greeting and date; a one-sentence briefing written from the data; 3–4 `Figure`s;
  "À faire maintenant" grouped by counterparty (left, wide); "En mer" voyage strip with the compact map
  and the next arrivals (right); "Ce qui a changé" as a short timeline below.
- **Affaires**: rows = reference + counterparties (2 lines) · product and quantity · `JourneyRail sm` ·
  the one thing that matters now. Kanban/calendar/archive remain as views. No seven pill columns by
  default (they stay available in the "Détaillé" view and column picker).
- **Affaire (deal page)**: header = reference, counterparties, product; `JourneyRail lg`; a "Prochaine
  action" card. Five tabs: Vue d'ensemble · Contrats et réservation · Expédition et documents · Argent ·
  Historique.
- **Phone**: one column; follow-ups as large cards with Message / Fait; bottom bar Aujourd'hui · Affaires
  · Ajouter · Navires · Plus; 44 px touch targets.

## Don't

ALL-CAPS eyebrows · middle-dot meta strings · monospace for references · seven coloured pills in a row ·
nested cards · borders on every region · more than one accent colour · icons in every heading ·
decorative illustrations · gradients · scattered animations.
