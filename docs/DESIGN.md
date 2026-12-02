# TradeDesk design guide

Version 0.5.0. TradeDesk is used every day by one trader moving cashew and CNSL from West
Africa to Asia and Europe. The app's job: **for each contract, what is missing, with whom, since when**.

Gaetan's own words after trying it (2 December 2026): "trop d'infos tue l'info". Before adding anything to a
screen, remove or fold something. Figures, prices, maps and money have their own sections.

The look takes after modern trading platforms (panels, large figures, one gradient accent), on a
**light ground**: the first version of round 3 was near-black with small grey text and the user could
not read it (2 December 2026). Readability comes before atmosphere.

## Principles

1. **Light by default, dark on request.** Pale ground, white panels, near-black text ("Jour"). The
   dark theme ("Nuit", a lifted slate blue, `<html data-theme="dark">`, toggle in the top bar) swaps
   the same tokens. Never hard-code a colour, so both themes work. **Every text colour reaches 4.5:1
   on every ground, in both themes; no text under 12 px** (checked by `tests/unit/contrast.test.ts`).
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
   TradeDesk sends nothing itself except expense requests to his manager (`docs/SECURITY.md`).
6. **Large figures, plain text sizes.** Titles and figures are set medium (500) with tight tracking;
   body text 15 px, secondary text 13.5 to 14 px; numbers always tabular.
7. **Say it once, in plain French.** Sentence case, verbs, no ALL CAPS, no "A · B · C" strings, no
   "→" on links. A company, reference or date appears once per row.
8. **Name the missing thing, not the chore.** "BL pas envoyé", not "Demander à Lagune les documents
   provisoires". His words: BL, booking, originaux. About six words, wrapped if needed, never cut.
9. **One red number in the whole app**: the lines of the opening screen. Other counts are grey.
10. **Calm motion.** One entrance per screen at most (`animate-rise` on the header), the voyage rail
   fills once, a done follow-up slides away. `prefers-reduced-motion` is respected.

## Tokens (src/app/globals.css)

| Token | Jour (light, default) | Nuit (dark) | Use |
|---|---|---|---|
| `canvas` | #F4F6F9 | #141D2E | page (with `canvas-glow` behind the work area) |
| `surface` | #FFFFFF | #1B2639 | panels (`panel` utility adds edge and shadow) |
| `raised` | #FFFFFF | #243148 | hover, selected segment, popovers |
| `sunken` | #E9EDF3 | #111927 | segmented controls, quiet blocks |
| `field` | #FFFFFF | #111927 | form fields |
| `line` / `line-strong` | slate 12% / 24% | slate 18% / 34% | hairlines |
| `ink` / `ink-2` | #0B1424 / #26344A | #F4F7FB / #D6DFEB | main text |
| `muted` / `faint` | #46556B / #5A697F | #B0BCCD / #93A2B8 | secondary text, placeholders |
| `accent` / `accent-2` | #0A7064 / #3558CC | #6EEAD6 / #A5C0FF | lagoon gradient ends, links |
| `on-solid` | #FFFFFF | #04141A | text on any saturated fill |
| `ok` `wait` `alert` `info` `na` (+ `-soft`) | | | states |
| `tint-*` (8) | | | avatar backgrounds |
| `map-sea` `map-land` `map-coast` `ship` | | | maps |

Utilities: `panel`, `glass` (top bar, phone bar), `bg-lagoon`, `text-lagoon`, `ring-lagoon`,
`canvas-glow`. Radii: cards 18 px (`--radius-card`), controls 12 px, buttons and pills fully round.
Type: Geist (UI) and Geist Mono (container and IMO numbers only).

## Components

- `src/components/ui/ui.tsx`: `Button` (primary = lagoon gradient, one per screen), `ButtonLink`,
  `PageHeader`, `Section` (titled region, no box), `Card` (panel), `Figure` (headline
  number on a panel, optional `spark` values, `highlight` for the one gradient figure), `Sparkline`,
  `Delta` (▲/▼ % change, `lowerIsBetter` for purchase prices), `Badge`, `Tabs`, `Segmented`,
  `Notice`, `EmptyState`, `DetailList`, `JourneyRail`.
- `src/components/ui/Avatar.tsx`: `Avatar`, `AvatarPair`, `usePhoto`.
- `src/components/shared/ContactActions.tsx`: WhatsApp pill + call + e-mail; `useReach`.
- Section tabs come from the shell (`src/components/shell/nav.ts`); pages do not repeat them.

## Layouts

- **Ce qui manque** (opening screen, `components/missing/`): title, one sentence, when his mail was read,
  five filters, then the list. Columns: contract, what is missing (bold), with whom, since when, one button
  and a "…" menu. A filled button is something he does himself (Vérifier, Préparer), an outlined one asks
  somebody else (Relancer). Red = past the limit; amber = fixed deadline within two working days. On a phone:
  contract in small grey, the missing thing in bold, "Fournisseur, 5 jours", button on the right. Nothing else
  goes on this screen.
- **Menu**: five places, "Plus" (closed), Paramètres (`components/shell/nav.ts`). A new screen goes under "Plus"
  or is found by the search.
- **Lists**: a panel with rows separated by hairlines; avatar + name on the left, the one thing that
  matters on the right. Tables keep tabular numbers right-aligned.
- **Record pages** (contract, company): header with avatar(s); for a contract, "Ce qui manque" (the same rows
  as the opening screen, one per missing thing) beside the voyage rail, above it on a phone; then tabs.
- **Phone**: one column, one line per missing thing, reminders as cards (swipe to mark done), glass bottom bar, 44 px targets.

## Don't

Hard-coded hex colours or `text-white` (use tokens: `text-on-solid`, `text-canvas` on `bg-ink`) ·
more than one gradient element per screen region · ALL-CAPS labels · middle-dot meta strings ·
monospace for references · seven coloured pills in a row · nested panels · decorative illustrations ·
scattered animations.
