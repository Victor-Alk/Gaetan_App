# TradeDesk design guide — "Nuit au port"

Version 0.3 (round 3). TradeDesk is used every day by one trader moving cashew and CNSL from West
Africa to Asia and Europe. The screen's job: **who do I contact today, where does each deal and ship
stand, and what is the market doing**.

The look takes after modern trading platforms (dark, translucent, light large type, one gradient
accent) while keeping what made round 2 readable: one focal point per screen, colour for state,
partners recognisable at a glance.

## Principles

1. **Night-blue ground, panels that float.** Dark by default ("Nuit"); a light theme ("Jour") swaps
   the same tokens (`<html data-theme="light">`, toggle in the top bar). Never hard-code a colour:
   use the tokens below, so both themes work.
2. **One gradient, used sparingly.** The lagoon gradient (teal → periwinkle, `bg-lagoon`,
   `text-lagoon`, `ring-lagoon`) marks the primary action of a screen, the active place in the
   sidebar and at most one highlighted figure. Everything else is ink, grey and state colours.
3. **Colour means state.** Green done, blue in progress, amber waiting, red needs attention, grey
   not applicable. Amber is also the colour of ships at sea on maps.
4. **People and companies have faces.** Use `<Avatar>` (photo or logo if added, else initials on a
   stable tint) wherever a partner is named in a list or header. A red ring = something overdue
   with them, amber = due today. Companies are rounded squares, people are circles.
5. **WhatsApp first.** Tapping a phone number opens WhatsApp (`<ContactActions>`), calling and
   e-mail stay as quieter icons. Prepared messages can be opened in WhatsApp or the mail program;
   TradeDesk never sends anything itself.
6. **Large and light, small and clear.** Display and page titles are set light (300) and large with
   tight tracking; body text 14 px regular; numbers always tabular.
7. **Say it once, in plain French.** Sentence case, verbs, no ALL CAPS, no "A · B · C" strings, no
   "→" on links. A company, reference or date appears once per row.
8. **Calm motion.** One entrance per screen at most (`animate-rise` on the header), the voyage rail
   fills once, a done follow-up slides away. `prefers-reduced-motion` is respected.

## Tokens (src/app/globals.css)

| Token | Nuit (dark) | Jour (light) | Use |
|---|---|---|---|
| `canvas` | #070B13 | #F3F5F8 | page (with `canvas-glow` behind the work area) |
| `surface` | #0D1320 | #FFFFFF | panels (`panel` utility adds edge and shadow) |
| `raised` | #121A2A | #FFFFFF | hover, selected segment, popovers |
| `sunken` | #0A0F19 | #EAEEF3 | inputs, segmented controls |
| `line` / `line-strong` | slate 12% / 24% | slate 8% / 16% | hairlines |
| `ink` / `ink-2` / `muted` / `faint` | #E7EDF5 … #58657C | #0E1726 … #94A3B8 | text |
| `accent` / `accent-2` | #5EE6D0 / #93B4FF | #0C8A7C / #4A73E8 | lagoon gradient ends, links |
| `on-solid` | #04141A | #FFFFFF | text on any saturated fill |
| `ok` `wait` `alert` `info` `na` (+ `-soft`) | | | states |
| `tint-*` (8) | | | avatar backgrounds |
| `map-sea` `map-land` `map-coast` `ship` | | | maps |

Utilities: `panel`, `glass` (top bar, phone bar), `bg-lagoon`, `text-lagoon`, `ring-lagoon`,
`canvas-glow`. Radii: cards 18 px (`--radius-card`), controls 12 px, buttons and pills fully round.
Type: Geist (UI) and Geist Mono (container and IMO numbers only).

## Components

- `src/components/ui/ui.tsx`: `Button` (primary = lagoon gradient, one per screen), `ButtonLink`,
  `PageHeader` (light title), `Section` (titled region, no box), `Card` (panel), `Figure` (headline
  number on a panel, optional `spark` values, `highlight` for the one gradient figure), `Sparkline`,
  `Delta` (▲/▼ % change, `lowerIsBetter` for purchase prices), `Badge`, `Tabs`, `Segmented`,
  `Notice`, `EmptyState`, `DetailList`, `JourneyRail`.
- `src/components/ui/Avatar.tsx`: `Avatar`, `AvatarPair`, `usePhoto`.
- `src/components/shared/ContactActions.tsx`: WhatsApp pill + call + e-mail; `useReach`.
- Section tabs come from the shell (`src/components/shell/nav.ts`); pages do not repeat them.

## Layouts

- **Aujourd'hui**: greeting and one sentence; "À contacter aujourd'hui" avatars; four figures (overdue
  follow-ups, ships at sea, best purchase offer and best selling price from his own quotes, with
  trend lines); a bank-line alert when one nears its limit; follow-ups grouped by partner (left);
  map, quotes about to expire and documents to check (right).
- **Lists**: a panel with rows separated by hairlines; avatar + name on the left, the one thing that
  matters on the right. Tables keep tabular numbers right-aligned.
- **Record pages** (deal, company): header with avatar(s), the voyage rail for deals, a "next
  action" panel, then tabs.
- **Phone**: one column, follow-ups as cards (swipe to mark done), glass bottom bar, 44 px targets.

## Don't

Hard-coded hex colours or `text-white` (use tokens: `text-on-solid`, `text-canvas` on `bg-ink`) ·
more than one gradient element per screen region · ALL-CAPS labels · middle-dot meta strings ·
monospace for references · seven coloured pills in a row · nested panels · decorative illustrations ·
scattered animations.
