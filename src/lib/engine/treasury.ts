/**
 * Treasury, computed by ordinary code (never by the AI):
 *  - how much of each bank facility is used today, and once the drawings planned for the coming
 *    days are made, against its alert threshold (facilityUsage, facilitiesOverview);
 *  - a weekly cash forecast of the money expected in and out, with an "Overdue" bucket
 *    (cashForecast).
 *
 * Same rules as the rest of the app (see finance.ts):
 *  - an unknown value stays null, never 0: a drawing or payment without an amount is listed apart
 *    and never counted;
 *  - money is converted only with a recorded exchange rate (findRate/convert); without one the
 *    amount is listed as "not converted", never guessed;
 *  - every figure comes with what it was computed from (lines, conversions, notes) so the screen
 *    can explain it.
 */
import { addDays, diffDays, parseISODate } from '../dates';
import type { Label } from '../domain/enums';
import type { Db, Deal, ExpenseClaim, Facility, FacilityDrawing, FxRate, Payment } from '../domain/schemas';
import { convert, type Conversion } from './finance';
import { outstanding } from './reminders';

const L = (en: string, fr: string): Label => ({ en, fr });

/** Threshold used when the facility has none recorded (percent of the limit). */
export const DEFAULT_ALERT_THRESHOLD_PCT = 80;
/** "Near" starts this many percentage points below the threshold. */
export const NEAR_MARGIN_PCT = 10;
/** A facility expiring within this many calendar days (or already expired) is flagged. */
export const EXPIRY_WARNING_DAYS = 30;

function dedupeConversions(cs: Conversion[]): Conversion[] {
  const m = new Map<string, Conversion>();
  for (const c of cs) m.set(`${c.from}>${c.to}@${c.date}`, c);
  return [...m.values()];
}

function amountText(n: number, lang: 'en' | 'fr'): string {
  return n.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US', { maximumFractionDigits: 2 });
}

/**
 * "72%" / "72 %". A value just under the threshold is never rounded up onto it (79.6 → "79.6%"),
 * so the sentence cannot say "80%, close to the 80% alert".
 */
function pctText(v: number, lang: 'en' | 'fr', threshold: number | null = null): string {
  let s = String(Math.round(v));
  if (threshold !== null && v < threshold && Math.round(v) >= threshold) s = (Math.floor(v * 10) / 10).toFixed(1);
  if (lang === 'fr') return `${s.replace('.', ',')} %`;
  return `${s}%`;
}

const EN_COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const FR_COUNT = ['Aucun', 'Un', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Sept', 'Huit', 'Neuf', 'Dix'];
const countWord = (n: number, lang: 'en' | 'fr') => (lang === 'fr' ? FR_COUNT : EN_COUNT)[n] ?? String(n);

function horizonText(days: number, lang: 'en' | 'fr'): string {
  if (days <= 1) return lang === 'fr' ? "d'ici demain" : 'by tomorrow';
  return lang === 'fr' ? `dans les ${days} prochains jours` : `in the next ${days} days`;
}

// ---------------------------------------------------------------------------
// Facility usage
// ---------------------------------------------------------------------------

/** 'unknown' when usage cannot be expressed as a share of the limit (no limit, or no facility currency). */
export type FacilityLevel = 'ok' | 'near' | 'over' | 'unknown';

export type DrawingLine = {
  drawing: FacilityDrawing;
  /** Amount in the facility currency. */
  amount: number;
  /** The recorded rate used, when the drawing is in another currency. */
  conversion: Conversion | null;
  /** The drawing has no currency recorded: it is taken in the facility currency. */
  currencyAssumed: boolean;
  /** A planned drawing whose draw date has already passed (still counted as planned). */
  late: boolean;
};

export type FacilityExpiry = { date: string; daysLeft: number; expired: boolean; message: Label };

export type FacilityUsage = {
  facility: Facility;
  currency: string | null;
  limit: number | null;
  /** Drawn and not yet repaid, in the facility currency; null when the facility has no currency. */
  used: number | null;
  usedLines: DrawingLine[];
  /** Planned drawings dated up to today + horizon (or already late), in the facility currency. */
  planned: number | null;
  plannedLines: DrawingLine[];
  /** Planned drawings after the horizon or without a draw date: shown, not counted in the projection. */
  plannedLater: FacilityDrawing[];
  /** Drawn or planned-in-horizon drawings in a currency without a recorded rate: not counted. */
  unconverted: FacilityDrawing[];
  /** Drawn or planned-in-horizon drawings without an amount: not counted (never taken as 0). */
  unknownAmount: FacilityDrawing[];
  horizonDays: number;
  usedPct: number | null;
  projectedPct: number | null;
  /** max(usedPct, projectedPct): what the level is judged on. */
  peakPct: number | null;
  threshold: number;
  thresholdIsDefault: boolean;
  level: FacilityLevel;
  /** Which figure sets the level: today's usage, or usage once the planned drawings are made. */
  levelFrom: 'used' | 'projected' | null;
  /** One sentence for the screen, e.g. "Two planned drawings in the next 7 days take usage to 91% (72% today, alert at 80%)." */
  reason: Label;
  available: number | null;
  availableAfterPlanned: number | null;
  expiry: FacilityExpiry | null;
  /** False when some drawing could not be counted (no rate or no amount): the figures are then a floor. */
  complete: boolean;
  conversions: Conversion[];
  notes: Label[];
};

function levelOf(pct: number | null, threshold: number): FacilityLevel {
  if (pct === null) return 'unknown';
  if (pct >= threshold) return 'over';
  if (pct >= threshold - NEAR_MARGIN_PCT) return 'near';
  return 'ok';
}

function drawingName(d: FacilityDrawing): string {
  return d.reference ?? d.drawing_id;
}

/**
 * Usage of one facility.
 *  - Used = drawings with status "drawn" (drawn and not repaid), converted to the facility currency.
 *  - Planned = drawings with status "planned" dated up to today + horizonDays. A planned drawing
 *    whose date has passed is still counted (it is either late or not yet recorded as drawn) and
 *    marked `late`; one with no date or a later date is listed in `plannedLater`.
 *  - Repaid and cancelled drawings are ignored. `drawings` may hold every drawing of the database:
 *    only those of this facility are used.
 *  - Level: over when max(used %, projected %) ≥ threshold, near when ≥ threshold − 10 points.
 */
export function facilityUsage(facility: Facility, drawings: FacilityDrawing[], fx: FxRate[], today: string, horizonDays = 7): FacilityUsage {
  const cur = facility.currency;
  const horizonEnd = addDays(today, horizonDays);
  const mine = drawings.filter((d) => d.facility_id === facility.facility_id && !d.archived);
  const conversions: Conversion[] = [];
  const notes: Label[] = [];
  const usedLines: DrawingLine[] = [];
  const plannedLines: DrawingLine[] = [];
  const plannedLater: FacilityDrawing[] = [];
  const unconverted: FacilityDrawing[] = [];
  const unknownAmount: FacilityDrawing[] = [];

  const line = (d: FacilityDrawing, late: boolean): DrawingLine | null => {
    if (d.amount === null) {
      unknownAmount.push(d);
      return null;
    }
    if (!cur) {
      unconverted.push(d);
      return null;
    }
    const c = convert(d.amount, d.currency ?? cur, cur, fx);
    if (c.value === null) {
      unconverted.push(d);
      return null;
    }
    if (c.conversion) conversions.push(c.conversion);
    return { drawing: d, amount: c.value, conversion: c.conversion, currencyAssumed: !d.currency, late };
  };

  for (const d of mine) {
    if (d.status === 'drawn') {
      const l = line(d, false);
      if (l) usedLines.push(l);
    } else if (d.status === 'planned') {
      if (!d.draw_date || d.draw_date > horizonEnd) {
        plannedLater.push(d);
        continue;
      }
      const l = line(d, d.draw_date < today);
      if (l) plannedLines.push(l);
    }
  }

  const used = cur ? usedLines.reduce((s, l) => s + l.amount, 0) : null;
  const planned = cur ? plannedLines.reduce((s, l) => s + l.amount, 0) : null;
  const limit = facility.limit_amount;
  const hasLimit = limit !== null && limit > 0;
  const usedPct = hasLimit && used !== null ? (used / limit) * 100 : null;
  const projectedPct = hasLimit && used !== null && planned !== null ? ((used + planned) / limit) * 100 : null;
  const peakPct = usedPct === null ? null : Math.max(usedPct, projectedPct ?? usedPct);
  const threshold = facility.alert_threshold_pct ?? DEFAULT_ALERT_THRESHOLD_PCT;
  const thresholdIsDefault = facility.alert_threshold_pct === null;
  const level = levelOf(peakPct, threshold);
  const levelFrom: FacilityUsage['levelFrom'] = level === 'unknown' ? null : levelOf(usedPct, threshold) === level ? 'used' : 'projected';

  // ---------------------------------------------------------------- the sentence
  let reason: Label;
  const n = plannedLines.length;
  const sentence = (lang: 'en' | 'fr') => {
    const u = pctText(usedPct!, lang, threshold);
    const p = pctText(projectedPct ?? usedPct!, lang, threshold);
    const t = pctText(threshold, lang);
    const h = horizonText(horizonDays, lang);
    const plannedSubject =
      lang === 'fr'
        ? `${countWord(n, 'fr')} tirage${n > 1 ? 's' : ''} prévu${n > 1 ? 's' : ''} ${h} porte${n > 1 ? 'nt' : ''} l'utilisation à ${p}`
        : `${countWord(n, 'en')} planned drawing${n > 1 ? 's' : ''} ${h} take${n > 1 ? '' : 's'} usage to ${p}`;
    const withPlanned = n ? (lang === 'fr' ? `, ${p} avec ${n > 1 ? 'les tirages prévus' : 'le tirage prévu'} ${h}` : `, ${p} with the planned drawing${n > 1 ? 's' : ''} ${h}`) : '';
    if (level === 'over') {
      if (levelFrom === 'used') return lang === 'fr' ? `L'utilisation atteint ${u} de la limite${withPlanned} (alerte à ${t}).` : `Usage is at ${u} of the limit${withPlanned} (alert at ${t}).`;
      return lang === 'fr' ? `${plannedSubject} (${u} aujourd'hui, alerte à ${t}).` : `${plannedSubject} (${u} today, alert at ${t}).`;
    }
    if (level === 'near') {
      if (levelFrom === 'used') return lang === 'fr' ? `L'utilisation atteint ${u} de la limite${withPlanned}, proche de l'alerte à ${t}.` : `Usage is at ${u} of the limit${withPlanned}, close to the ${t} alert.`;
      return lang === 'fr' ? `${plannedSubject}, proche de l'alerte à ${t} (${u} aujourd'hui).` : `${plannedSubject}, close to the ${t} alert (${u} today).`;
    }
    return lang === 'fr' ? `L'utilisation est de ${u} de la limite${withPlanned} (alerte à ${t}).` : `Usage is at ${u} of the limit${withPlanned} (alert at ${t}).`;
  };
  if (!cur) reason = L('Facility currency not recorded: drawings cannot be added up against the limit.', "Devise de la ligne non renseignée : les tirages ne peuvent pas être comparés à la limite.");
  else if (!hasLimit) reason = L('No limit recorded: usage cannot be shown as a share of the limit.', "Aucune limite enregistrée : l'utilisation ne peut pas être exprimée en part de la limite.");
  else reason = L(sentence('en'), sentence('fr'));

  // ---------------------------------------------------------------- notes
  if (thresholdIsDefault) notes.push(L(`No alert threshold recorded: ${DEFAULT_ALERT_THRESHOLD_PCT}% is used.`, `Aucun seuil d'alerte enregistré : ${DEFAULT_ALERT_THRESHOLD_PCT} % est utilisé.`));
  if (limit !== null && limit <= 0) notes.push(L(`The limit recorded (${limit}) is not a positive amount.`, `La limite enregistrée (${limit}) n'est pas un montant positif.`));
  for (const d of unconverted) {
    if (!cur) continue;
    notes.push(
      L(
        `Drawing ${drawingName(d)} (${amountText(d.amount!, 'en')} ${d.currency}) not counted: no ${d.currency}→${cur} rate recorded.`,
        `Tirage ${drawingName(d)} (${amountText(d.amount!, 'fr')} ${d.currency}) non compté : aucun taux ${d.currency}→${cur} enregistré.`,
      ),
    );
  }
  for (const d of unknownAmount) notes.push(L(`Drawing ${drawingName(d)} has no amount and is not counted.`, `Le tirage ${drawingName(d)} n'a pas de montant et n'est pas compté.`));
  for (const l of [...usedLines, ...plannedLines].filter((x) => x.currencyAssumed)) {
    notes.push(L(`Drawing ${drawingName(l.drawing)} has no currency: taken in ${cur}, the facility currency.`, `Le tirage ${drawingName(l.drawing)} n'a pas de devise : compté en ${cur}, la devise de la ligne.`));
  }
  for (const l of plannedLines.filter((x) => x.late)) {
    notes.push(L(`Planned drawing ${drawingName(l.drawing)} was due on ${l.drawing.draw_date} and is not recorded as drawn: still counted as planned.`, `Le tirage prévu ${drawingName(l.drawing)} devait avoir lieu le ${l.drawing.draw_date} et n'est pas enregistré comme tiré : toujours compté comme prévu.`));
  }

  // ---------------------------------------------------------------- expiry
  let expiry: FacilityExpiry | null = null;
  if (facility.expiry_date) {
    const date = facility.expiry_date;
    const daysLeft = diffDays(today, date);
    if (daysLeft < 0) {
      expiry = { date, daysLeft, expired: true, message: L(`Expired on ${date} (${-daysLeft} days ago): check the renewal with the bank.`, `Expirée le ${date} (il y a ${-daysLeft} j) : vérifiez le renouvellement avec la banque.`) };
    } else if (daysLeft <= EXPIRY_WARNING_DAYS) {
      expiry = {
        date,
        daysLeft,
        expired: false,
        message: daysLeft === 0 ? L(`Expires today (${date}).`, `Expire aujourd'hui (${date}).`) : L(`Expires on ${date}, in ${daysLeft} day${daysLeft > 1 ? 's' : ''}.`, `Expire le ${date}, dans ${daysLeft} j.`),
      };
    }
  }

  return {
    facility,
    currency: cur,
    limit,
    used,
    usedLines,
    planned,
    plannedLines,
    plannedLater,
    unconverted,
    unknownAmount,
    horizonDays,
    usedPct,
    projectedPct,
    peakPct,
    threshold,
    thresholdIsDefault,
    level,
    levelFrom,
    reason,
    available: hasLimit && used !== null ? limit - used : null,
    availableAfterPlanned: hasLimit && used !== null && planned !== null ? limit - used - planned : null,
    expiry,
    complete: unconverted.length === 0 && unknownAmount.length === 0,
    conversions: dedupeConversions(conversions),
    notes,
  };
}

const LEVEL_RANK: Record<FacilityLevel, number> = { over: 0, near: 1, ok: 2, unknown: 3 };

/** Every facility not archived, the most pressing first: by level (over, near, ok, unknown), then by peak usage. */
export function facilitiesOverview(db: Db, today: string, fx: FxRate[] = db.fxRates, horizonDays = 7): FacilityUsage[] {
  return db.facilities
    .filter((f) => !f.archived)
    .map((f) => facilityUsage(f, db.facilityDrawings, fx, today, horizonDays))
    .sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || (b.peakPct ?? -1) - (a.peakPct ?? -1) || a.facility.bank_name.localeCompare(b.facility.bank_name));
}

// ---------------------------------------------------------------------------
// Cash forecast
// ---------------------------------------------------------------------------

export type CashSource = 'payment' | 'drawing' | 'repayment' | 'expense_claim';

export type CashItem = {
  source: CashSource;
  direction: 'in' | 'out';
  /** payment_id, drawing_id or claim_id. */
  id: string;
  date: string | null;
  /** Which field the date was read from. */
  dateField: 'due_date' | 'draw_date' | 'expected_repayment_date' | 'next_check_date';
  /** In the item's own currency. Null when unknown: such items are listed in `unknownAmount`, never counted as 0. */
  amount: number | null;
  /** Null when no currency is recorded (on the record, its deal or its facility). */
  currency: string | null;
  /** Amount in the base currency, when a rate is recorded (or it is already in the base currency). */
  inBase: number | null;
  conversion: Conversion | null;
  deal_id: string | null;
  label: Label;
  record: Payment | FacilityDrawing | ExpenseClaim;
};

export type CurrencyFlow = { in: number; out: number; net: number };

export type CashBucket = {
  /** 'overdue', or the Monday the week starts on (YYYY-MM-DD). */
  key: string;
  kind: 'overdue' | 'week';
  /** Monday of the week; null for the overdue bucket. */
  start: string | null;
  /** Sunday of the week; for the overdue bucket, the day before today. */
  end: string | null;
  items: CashItem[];
  /** Totals in each item's own currency ('?' when the currency is not recorded). */
  byCurrency: Record<string, CurrencyFlow>;
  inBase: number;
  outBase: number;
  netBase: number;
  /** Net in the base currency of this bucket and all earlier ones (overdue first). */
  cumulativeNetBase: number;
  /** Amounts that could not be converted to the base currency, per currency. Not in inBase/outBase. */
  unconverted: Record<string, CurrencyFlow>;
  /** True when everything in the bucket was converted. */
  complete: boolean;
};

export type CashForecast = {
  base: string;
  today: string;
  weeks: number;
  /** Monday of today's week: the first weekly bucket starts here. */
  firstMonday: string;
  /** The overdue bucket first, then one bucket per week. */
  buckets: CashBucket[];
  /** Payments without a due date, reimbursements without a next check date, drawings without a date. */
  undated: CashItem[];
  /** Dated after the last weekly bucket. */
  beyond: CashItem[];
  /** Amount not recorded: listed, never counted. */
  unknownAmount: CashItem[];
  totals: { inBase: number; outBase: number; netBase: number; unconverted: Record<string, CurrencyFlow> };
  conversions: Conversion[];
  notes: Label[];
};

/** Monday of the week containing `iso` (weeks run Monday to Sunday). */
export function mondayOf(iso: string): string {
  const dow = parseISODate(iso).getUTCDay(); // 0 = Sunday
  return addDays(iso, -((dow + 6) % 7));
}

function emptyFlow(): CurrencyFlow {
  return { in: 0, out: 0, net: 0 };
}

function addFlow(m: Record<string, CurrencyFlow>, key: string, direction: 'in' | 'out', amount: number) {
  const f = (m[key] ??= emptyFlow());
  if (direction === 'in') f.in += amount;
  else f.out += amount;
  f.net = f.in - f.out;
}

/**
 * Weekly cash forecast in `base`.
 *
 * Money in:
 *  - outstanding incoming payments, on their due date;
 *  - planned facility drawings, on their draw date;
 *  - expense reimbursement requests sent and awaiting payment (status "sent"), on their
 *    next_check_date. That date is when the trader planned to ask again, not a date promised by the
 *    employer; no date is invented from the sent date, so a request without one is listed undated.
 *    Requests "partly reimbursed" are treated as settled.
 * Money out:
 *  - outstanding outgoing payments, on their due date;
 *  - repayment of drawings still owed (status drawn or planned), on their expected repayment date.
 *
 * Payments follow reminders.ts: not paid, not cancelled, not archived, outstanding = amount due −
 * amount paid; those of archived or cancelled deals are left out, as the reminders do. A payment
 * without a currency takes its deal's currency. Drawings of archived facilities are left out; a
 * drawing without a currency takes its facility's currency.
 *
 * Buckets: "overdue" (dated before today and still outstanding), then `weeks` weeks starting on the
 * Monday of today's week. Days of that first week before today are overdue, so the first week
 * holds today to Sunday.
 */
export function cashForecast(db: Db, opts: { base: string; today: string; weeks?: number; fx?: FxRate[] }): CashForecast {
  const { base, today } = opts;
  const weeks = Math.max(0, Math.floor(opts.weeks ?? 12));
  const fx = opts.fx ?? db.fxRates;
  const firstMonday = mondayOf(today);
  const deals = new Map<string, Deal>(db.deals.map((d) => [d.deal_id, d]));
  const facilities = new Map<string, Facility>(db.facilities.map((f) => [f.facility_id, f]));
  const companies = new Map<string, string>(db.companies.map((c) => [c.company_id, c.company_name]));
  const conversions: Conversion[] = [];
  const items: CashItem[] = [];

  const toBase = (amount: number | null, currency: string | null) => {
    if (amount === null || !currency) return { inBase: null, conversion: null };
    const c = convert(amount, currency, base, fx);
    if (c.conversion) conversions.push(c.conversion);
    return { inBase: c.value, conversion: c.conversion };
  };
  const join = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

  // ---------------------------------------------------------------- payments
  for (const p of db.payments) {
    if (p.archived || p.payment_status === 'paid' || p.payment_status === 'cancelled') continue;
    const deal = p.deal_id ? deals.get(p.deal_id) : undefined;
    if (deal && (deal.archived || deal.commercial_status === 'cancelled')) continue;
    const amount = p.amount_due === null ? null : outstanding(p);
    if (amount === 0) continue;
    const currency = p.currency ?? deal?.currency ?? null;
    const incoming = p.payment_direction === 'incoming';
    const who = p.counterparty_id ? companies.get(p.counterparty_id) : undefined;
    items.push({
      source: 'payment',
      direction: incoming ? 'in' : 'out',
      id: p.payment_id,
      date: p.due_date,
      dateField: 'due_date',
      amount,
      currency,
      ...toBase(amount, currency),
      deal_id: p.deal_id,
      label: L(
        join([who ? `${incoming ? 'From' : 'To'} ${who}` : incoming ? 'Incoming payment' : 'Outgoing payment', deal?.deal_reference, p.payment_reference]),
        join([who ? `${incoming ? 'De' : 'À'} ${who}` : incoming ? 'Paiement entrant' : 'Paiement sortant', deal?.deal_reference, p.payment_reference]),
      ),
      record: p,
    });
  }

  // ---------------------------------------------------------------- facility drawings
  for (const d of db.facilityDrawings) {
    if (d.archived || (d.status !== 'planned' && d.status !== 'drawn')) continue;
    const f = facilities.get(d.facility_id);
    if (f?.archived) continue;
    const currency = d.currency ?? f?.currency ?? null;
    const bank = f?.bank_name ?? d.facility_id;
    const ref = deals.get(d.deal_id ?? '')?.deal_reference;
    const conv = toBase(d.amount, currency);
    if (d.status === 'planned') {
      items.push({ source: 'drawing', direction: 'in', id: d.drawing_id, date: d.draw_date, dateField: 'draw_date', amount: d.amount, currency, ...conv, deal_id: d.deal_id, label: L(join([`Drawing on ${bank}`, ref, d.reference]), join([`Tirage sur ${bank}`, ref, d.reference])), record: d });
    }
    items.push({ source: 'repayment', direction: 'out', id: d.drawing_id, date: d.expected_repayment_date, dateField: 'expected_repayment_date', amount: d.amount, currency, ...conv, deal_id: d.deal_id, label: L(join([`Repayment to ${bank}`, ref, d.reference]), join([`Remboursement à ${bank}`, ref, d.reference])), record: d });
  }

  // ---------------------------------------------------------------- expense reimbursements
  for (const c of db.expenseClaims) {
    if (c.archived || c.status !== 'sent') continue;
    const amount = c.total_amount === null ? null : Math.max(0, c.total_amount - (c.reimbursed_amount ?? 0));
    if (amount === 0) continue;
    items.push({
      source: 'expense_claim',
      direction: 'in',
      id: c.claim_id,
      date: c.next_check_date,
      dateField: 'next_check_date',
      amount,
      currency: c.currency,
      ...toBase(amount, c.currency),
      deal_id: null,
      label: L(`Expense reimbursement ${c.claim_reference}`, `Remboursement de frais ${c.claim_reference}`),
      record: c,
    });
  }

  // ---------------------------------------------------------------- buckets
  const bucket = (key: string, kind: CashBucket['kind'], start: string | null, end: string | null): CashBucket => ({
    key,
    kind,
    start,
    end,
    items: [],
    byCurrency: {},
    inBase: 0,
    outBase: 0,
    netBase: 0,
    cumulativeNetBase: 0,
    unconverted: {},
    complete: true,
  });
  const overdue = bucket('overdue', 'overdue', null, addDays(today, -1));
  const weekly = Array.from({ length: weeks }, (_, i) => bucket(addDays(firstMonday, 7 * i), 'week', addDays(firstMonday, 7 * i), addDays(firstMonday, 7 * i + 6)));
  const undated: CashItem[] = [];
  const beyond: CashItem[] = [];
  const unknownAmount: CashItem[] = [];
  const totals = { inBase: 0, outBase: 0, netBase: 0, unconverted: {} as Record<string, CurrencyFlow> };

  const byDate = (a: CashItem, b: CashItem) => (a.date ?? '').localeCompare(b.date ?? '') || (a.direction === b.direction ? 0 : a.direction === 'in' ? -1 : 1) || a.id.localeCompare(b.id);
  for (const it of [...items].sort(byDate)) {
    if (it.amount === null) {
      unknownAmount.push(it);
      continue;
    }
    if (!it.date) {
      undated.push(it);
      continue;
    }
    let b: CashBucket;
    if (it.date < today) b = overdue;
    else {
      const w = Math.floor(diffDays(firstMonday, it.date) / 7);
      if (w >= weeks) {
        beyond.push(it);
        continue;
      }
      b = weekly[w];
    }
    b.items.push(it);
    const key = it.currency ?? '?';
    addFlow(b.byCurrency, key, it.direction, it.amount);
    if (it.inBase === null) {
      addFlow(b.unconverted, key, it.direction, it.amount);
      addFlow(totals.unconverted, key, it.direction, it.amount);
      b.complete = false;
    } else if (it.direction === 'in') {
      b.inBase += it.inBase;
      totals.inBase += it.inBase;
    } else {
      b.outBase += it.inBase;
      totals.outBase += it.inBase;
    }
  }
  const buckets = [overdue, ...weekly];
  let running = 0;
  for (const b of buckets) {
    b.netBase = b.inBase - b.outBase;
    running += b.netBase;
    b.cumulativeNetBase = running;
  }
  totals.netBase = totals.inBase - totals.outBase;

  // ---------------------------------------------------------------- notes
  const notes: Label[] = [
    L(`Weeks run Monday to Sunday, from Monday ${firstMonday}. Anything still outstanding and dated before today (${today}) is under "Overdue".`, `Les semaines vont du lundi au dimanche, à partir du lundi ${firstMonday}. Tout ce qui reste dû et daté d'avant aujourd'hui (${today}) figure sous « En retard ».`),
    L(`Amounts in another currency are converted to ${base} only with a recorded rate; the rest is shown per currency as not converted.`, `Les montants dans une autre devise ne sont convertis en ${base} qu'avec un taux enregistré ; le reste est indiqué par devise, non converti.`),
  ];
  if (items.some((i) => i.source === 'expense_claim')) {
    notes.push(L('Expense reimbursements are placed on their next check date (when you planned to ask again), not on a date promised by your employer; without one they are listed as undated.', "Les remboursements de frais sont placés à leur date de relance (quand vous avez prévu de redemander), pas à une date promise par l'employeur ; sans cette date ils sont listés sans date."));
  }
  if (undated.length) notes.push(L(`${undated.length} item${undated.length > 1 ? 's have' : ' has'} no date and ${undated.length > 1 ? 'are' : 'is'} listed apart.`, `${undated.length} élément${undated.length > 1 ? 's' : ''} sans date, listé${undated.length > 1 ? 's' : ''} à part.`));
  if (unknownAmount.length) notes.push(L(`${unknownAmount.length} item${unknownAmount.length > 1 ? 's have' : ' has'} no amount recorded and ${unknownAmount.length > 1 ? 'are' : 'is'} not counted.`, `${unknownAmount.length} élément${unknownAmount.length > 1 ? 's' : ''} sans montant enregistré, non compté${unknownAmount.length > 1 ? 's' : ''}.`));
  if (beyond.length) notes.push(L(`${beyond.length} item${beyond.length > 1 ? 's fall' : ' falls'} after the last week shown.`, `${beyond.length} élément${beyond.length > 1 ? 's tombent' : ' tombe'} après la dernière semaine affichée.`));

  return { base, today, weeks, firstMonday, buckets, undated, beyond, unknownAmount, totals, conversions: dedupeConversions(conversions), notes };
}
