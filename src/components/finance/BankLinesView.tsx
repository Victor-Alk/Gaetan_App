'use client';
/**
 * Lignes bancaires: each facility with its usage today and once the drawings planned within 7 days
 * are made, against its alert threshold, in the engine's own words; its expiry; and its drawings.
 */
import { Landmark, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DrawingStatus, FacilityType, label } from '@/lib/domain/enums';
import type { Facility, FacilityDrawing } from '@/lib/domain/schemas';
import { NEAR_MARGIN_PCT, facilitiesOverview, type DrawingLine, type FacilityLevel, type FacilityUsage } from '@/lib/engine/treasury';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DealRef } from '../lists/ListBits';
import { relativeDays } from '@/lib/dates';
import { Avatar } from '../ui/Avatar';
import { Badge, Button, EmptyState, Notice, PageHeader, cx, type Tone } from '../ui/ui';
import { Stat } from './bits';
import { DrawingForm, DrawingStatusDialog, FacilityForm } from './FacilityForms';

const LEVEL_TONE: Record<FacilityLevel, Tone> = { ok: 'ok', near: 'wait', over: 'alert', unknown: 'na' };
const LEVEL_FILL: Record<FacilityLevel, string> = { ok: 'var(--color-ok)', near: 'var(--color-wait)', over: 'var(--color-alert)', unknown: 'var(--color-na)' };

function pct(v: number, lang: 'en' | 'fr'): string {
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 0 }).format(v) + (lang === 'fr' ? ' %' : '%');
}

/** Used today, then the planned drawings (hatched), with the alert threshold marked. */
function UsageBar({ u }: { u: FacilityUsage }) {
  const { t, lang } = useT();
  if (u.usedPct === null) return null;
  const projected = u.projectedPct ?? u.usedPct;
  const scale = Math.max(100, projected, u.usedPct) * 1.0;
  const w = (v: number) => `${Math.max(0, Math.min(100, (v / scale) * 100))}%`;
  // Today's part takes the colour of today's level; the planned part the colour of the level it leads to.
  const todayLevel: FacilityLevel = u.usedPct >= u.threshold ? 'over' : u.usedPct >= u.threshold - NEAR_MARGIN_PCT ? 'near' : 'ok';
  const fill = LEVEL_FILL[todayLevel];
  const plannedFill = LEVEL_FILL[u.level];
  const summary = t(
    `${pct(u.usedPct, 'en')} used today${u.plannedLines.length ? `, ${pct(projected, 'en')} with the planned drawings` : ''}, alert at ${pct(u.threshold, 'en')}.`,
    `${pct(u.usedPct, 'fr')} utilisés aujourd'hui${u.plannedLines.length ? `, ${pct(projected, 'fr')} avec les tirages prévus` : ''}, alerte à ${pct(u.threshold, 'fr')}.`,
  );
  return (
    <div>
      <div className="relative pb-6 pt-1" role="img" aria-label={summary}>
        <div className="relative h-3 overflow-hidden rounded-full bg-sunken ring-1 ring-inset ring-line">
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: w(u.usedPct), background: fill }} />
          {projected > u.usedPct ? (
            <div
              className="absolute inset-y-0"
              style={{
                left: w(u.usedPct),
                width: `calc(${w(projected)} - ${w(u.usedPct)})`,
                backgroundImage: `repeating-linear-gradient(135deg, ${plannedFill} 0 4px, transparent 4px 8px)`,
                opacity: 0.75,
              }}
            />
          ) : null}
        </div>
        <div className="absolute top-0 h-5 w-0.5 -translate-x-1/2 rounded-full bg-ink" style={{ left: w(u.threshold) }} aria-hidden />
        <div className="absolute top-5 -translate-x-1/2 whitespace-nowrap text-[12.5px] text-ink-2" style={{ left: w(u.threshold) }} aria-hidden>
          {t(`alert ${pct(u.threshold, 'en')}`, `alerte ${pct(u.threshold, 'fr')}`)}
        </div>
        {scale > 100 ? (
          <div className="absolute top-0 h-5 w-px bg-line-strong" style={{ left: w(100) }} aria-hidden />
        ) : null}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-[3px]" style={{ background: fill }} />
          {t(`Used today ${pct(u.usedPct, 'en')}`, `Utilisé aujourd'hui ${pct(u.usedPct, 'fr')}`)}
        </span>
        {u.plannedLines.length ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-2.5 rounded-[3px]" style={{ backgroundImage: `repeating-linear-gradient(135deg, ${plannedFill} 0 2px, transparent 2px 4px)` }} />
            {t(`With drawings planned within ${u.horizonDays} days ${pct(projected, 'en')}`, `Avec les tirages prévus sous ${u.horizonDays} j ${pct(projected, 'fr')}`)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function levelText(u: FacilityUsage, t: (en: string, fr: string) => string): string {
  const soon = u.levelFrom === 'projected';
  if (u.level === 'over') return soon ? t(`Alert reached within ${u.horizonDays} days`, `Seuil atteint sous ${u.horizonDays} j`) : t('Alert reached', 'Seuil atteint');
  if (u.level === 'near') return soon ? t(`Close to the alert within ${u.horizonDays} days`, `Proche du seuil sous ${u.horizonDays} j`) : t('Close to the alert', 'Proche du seuil');
  return u.level === 'ok' ? t('Within the limit', 'Dans la limite') : t('Cannot be measured', 'Non mesurable');
}

type Dialog = { kind: 'facility'; facility: Facility | null } | { kind: 'drawing'; facility: Facility; drawing: FacilityDrawing | null } | { kind: 'status'; drawing: FacilityDrawing; to: 'drawn' | 'repaid' } | null;

function DrawingRow({ d, line, flags, cur, onEdit, onMark }: { d: FacilityDrawing; line: DrawingLine | undefined; flags: { unconverted: boolean; later: boolean }; cur: string | null; onEdit: () => void; onMark: (to: 'drawn' | 'repaid') => void }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  const tone: Tone = d.status === 'drawn' ? 'info' : d.status === 'planned' ? 'wait' : d.status === 'repaid' ? 'ok' : 'na';
  const date = (iso: string | null) => (iso ? fmtDate(iso, lang, { withYear: iso.slice(0, 4) !== today.slice(0, 4) }) : null);
  const when =
    d.status === 'planned'
      ? d.draw_date
        ? t(`Planned for ${date(d.draw_date)}`, `Prévu le ${date(d.draw_date)}`)
        : t('Draw date not set', 'Date de tirage non fixée')
      : d.status === 'repaid'
        ? t(`Repaid ${date(d.repayment_date) ?? ''}`.trim(), `Remboursé ${d.repayment_date ? `le ${date(d.repayment_date)}` : ''}`.trim())
        : d.draw_date
          ? t(`Drawn on ${date(d.draw_date)}`, `Tiré le ${date(d.draw_date)}`)
          : t('Draw date not recorded', 'Date de tirage non renseignée');
  return (
    <li className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <Badge tone={tone}>{label(DrawingStatus, d.status, lang)}</Badge>
          <span className="text-[14.5px] font-medium text-ink">{d.reference ?? t('No reference', 'Sans référence')}</span>
          {d.deal_id ? <DealRef id={d.deal_id} className="text-[14px] text-ink-2" /> : <span className="text-[13.5px] text-faint">{t('No deal', 'Sans affaire')}</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13.5px] text-muted">
          <span className={cx(line?.late && 'font-medium text-wait')}>{when}{line?.late ? t(', not recorded as drawn', ', pas encore enregistré comme tiré') : ''}</span>
          {d.status === 'drawn' || d.status === 'planned' ? (
            d.expected_repayment_date ? (
              <span className="inline-flex items-center gap-1">
                {t('repayment', 'remboursement')} <DateCellInline iso={d.expected_repayment_date} />
              </span>
            ) : (
              <span>{t('no repayment date', 'pas de date de remboursement')}</span>
            )
          ) : null}
          {flags.later ? <span>{t('after the 7-day horizon', "au-delà de l'horizon de 7 j")}</span> : null}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <div className="text-right">
          <div className="whitespace-nowrap text-[15px] text-ink font-tabular">{d.amount === null ? <span className="text-wait">{t('amount not recorded', 'montant non enregistré')}</span> : fmtMoney(d.amount, d.currency ?? cur ?? '', lang)}</div>
          {line?.conversion && cur ? <div className="whitespace-nowrap text-[13px] text-muted font-tabular">≈ {fmtMoney(line.amount, cur, lang)}</div> : null}
          {flags.unconverted ? <Badge tone="wait">{t(`not counted, no ${d.currency}→${cur} rate`, `non compté, pas de taux ${d.currency}→${cur}`)}</Badge> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {d.status === 'planned' ? (
            <Button size="sm" onClick={() => onMark('drawn')}>
              {t('Mark drawn', 'Marquer tiré')}
            </Button>
          ) : d.status === 'drawn' ? (
            <Button size="sm" onClick={() => onMark('repaid')}>
              {t('Mark repaid', 'Marquer remboursé')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={onEdit} aria-label={t(`Edit drawing ${d.reference ?? ''}`, `Modifier le tirage ${d.reference ?? ''}`)}>
            {t('Edit', 'Modifier')}
          </Button>
        </div>
      </div>
    </li>
  );
}

/** A date with its relative hint on one line; red once passed. */
function DateCellInline({ iso }: { iso: string }) {
  const { lang } = useT();
  const { today } = useWorkspace();
  return (
    <span className={cx('font-tabular', iso < today ? 'font-medium text-alert' : 'text-ink-2')}>
      {fmtDate(iso, lang, { withYear: iso.slice(0, 4) !== today.slice(0, 4) })} <span className="font-normal text-muted">({relativeDays(iso, today, lang)})</span>
    </span>
  );
}

function FacilityPanel({ u, onDialog }: { u: FacilityUsage; onDialog: (d: Dialog) => void }) {
  const { db, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [history, setHistory] = useState(false);
  const f = u.facility;
  const cur = u.currency;
  const lines = new Map<string, DrawingLine>([...u.usedLines, ...u.plannedLines].map((x) => [x.drawing.drawing_id, x]));
  const unconverted = new Set(u.unconverted.map((d) => d.drawing_id));
  const later = new Set(u.plannedLater.map((d) => d.drawing_id));
  const all = db.facilityDrawings.filter((d) => d.facility_id === f.facility_id && !d.archived);
  const rank: Record<FacilityDrawing['status'], number> = { planned: 0, drawn: 1, repaid: 2, cancelled: 3 };
  const sorted = [...all].sort((a, b) => rank[a.status] - rank[b.status] || (a.status === 'repaid' ? (b.repayment_date ?? '').localeCompare(a.repayment_date ?? '') : (a.draw_date ?? '9999').localeCompare(b.draw_date ?? '9999')));
  const active = sorted.filter((d) => d.status === 'planned' || d.status === 'drawn');
  const past = sorted.filter((d) => d.status === 'repaid' || d.status === 'cancelled');
  const money = (v: number | null) => (v === null ? '—' : fmtMoney(v, cur ?? '', lang));
  const expiryDate = u.expiry ? fmtDate(u.expiry.date, lang, { withYear: true }) : null;

  return (
    <section className="panel min-w-0 overflow-hidden rounded-[var(--radius-card)]" aria-label={f.bank_name}>
      <header className="flex flex-col gap-3 px-5 pb-4 pt-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={f.bank_name} id={f.facility_id} size={40} square />
          <div className="min-w-0">
            <h2 className="text-heading font-medium tracking-[-0.01em] text-ink">{f.bank_name}</h2>
            <p className="text-[14px] text-muted">{[f.facility_name, label(FacilityType, f.facility_type, lang)].filter(Boolean).join(', ')}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-start">
          <Badge tone={LEVEL_TONE[u.level]}>{levelText(u, t)}</Badge>
          <Button size="sm" variant="ghost" onClick={() => onDialog({ kind: 'facility', facility: f })}>
            {t('Edit the line', 'Modifier la ligne')}
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 pb-5 lg:grid-cols-4">
        <Stat label={t('Limit', 'Limite')} value={u.limit === null ? <span className="text-faint">—</span> : money(u.limit)} hint={u.limit === null ? t('not recorded', 'non enregistrée') : undefined} />
        <Stat label={t('Used today', "Utilisé aujourd'hui")} value={money(u.used)} hint={u.usedPct !== null ? pct(u.usedPct, lang) : undefined} tone={u.levelFrom === 'used' && u.level !== 'ok' ? (u.level === 'over' ? 'alert' : 'wait') : undefined} />
        <Stat label={t(`Planned within ${u.horizonDays} days`, `Prévu sous ${u.horizonDays} j`)} value={u.plannedLines.length ? money(u.planned) : <span className="text-faint">—</span>} hint={u.plannedLines.length ? t(`${u.plannedLines.length} drawing${u.plannedLines.length > 1 ? 's' : ''}`, `${u.plannedLines.length} tirage${u.plannedLines.length > 1 ? 's' : ''}`) : t('none', 'aucun')} />
        <Stat
          label={t('Available after planned drawings', 'Disponible après tirages prévus')}
          value={u.availableAfterPlanned === null ? <span className="text-faint">—</span> : money(u.availableAfterPlanned)}
          tone={u.availableAfterPlanned !== null && u.availableAfterPlanned < 0 ? 'alert' : undefined}
          hint={!u.complete ? t('some drawings not counted', 'certains tirages non comptés') : undefined}
        />
      </div>

      <div className="flex flex-col gap-3 px-5 pb-5">
        <UsageBar u={u} />
        <p className={cx('text-[15px] leading-relaxed', u.level === 'over' ? 'text-ink' : 'text-ink-2')}>{l(u.reason)}</p>
        {u.expiry ? (
          <Notice tone={u.expiry.expired ? 'alert' : 'wait'} title={u.expiry.expired ? t('Line expired', 'Ligne expirée') : t('Expires soon', 'Échéance proche')}>
            {u.expiry.expired
              ? t(`Expired on ${expiryDate}, ${-u.expiry.daysLeft} days ago: check the renewal with the bank.`, `Expirée le ${expiryDate}, il y a ${-u.expiry.daysLeft} j : vérifiez le renouvellement avec la banque.`)
              : u.expiry.daysLeft === 0
                ? t(`Expires today (${expiryDate}): check the renewal with the bank.`, `Expire aujourd'hui (${expiryDate}) : vérifiez le renouvellement avec la banque.`)
                : t(`Expires on ${expiryDate}, in ${u.expiry.daysLeft} days: check the renewal with the bank.`, `Expire le ${expiryDate}, dans ${u.expiry.daysLeft} j : vérifiez le renouvellement avec la banque.`)}
          </Notice>
        ) : null}
        {u.notes.length ? (
          <ul className="flex list-disc flex-col gap-1 pl-4 text-[13.5px] text-muted marker:text-faint">
            {u.notes.map((n, i) => (
              <li key={i}>{l(n)}</li>
            ))}
          </ul>
        ) : null}
        {u.conversions.length ? (
          <p className="text-[13.5px] text-muted">
            {u.conversions.map((c) => t(`Converted at 1 ${c.from} = ${c.rate} ${c.to}`, `Converti à 1 ${c.from} = ${String(c.rate).replace('.', ',')} ${c.to}`) + (c.date ? ` (${fmtDate(c.date, lang, { withYear: c.date.slice(0, 4) !== today.slice(0, 4) })})` : '')).join(' ; ')}
          </p>
        ) : null}
      </div>

      <div className="border-t border-line">
        <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          <h3 className="text-[14.5px] font-semibold text-ink-2">{t('Drawings', 'Tirages')}</h3>
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => onDialog({ kind: 'drawing', facility: f, drawing: null })}>
            {t('Add a drawing', 'Ajouter un tirage')}
          </Button>
        </div>
        {active.length ? (
          <ul className="divide-y divide-line">
            {active.map((d) => (
              <DrawingRow key={d.drawing_id} d={d} line={lines.get(d.drawing_id)} flags={{ unconverted: unconverted.has(d.drawing_id), later: later.has(d.drawing_id) }} cur={cur} onEdit={() => onDialog({ kind: 'drawing', facility: f, drawing: d })} onMark={(to) => onDialog({ kind: 'status', drawing: d, to })} />
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-4 text-[14px] text-muted">{t('Nothing drawn or planned on this line.', 'Rien de tiré ni de prévu sur cette ligne.')}</p>
        )}
        {past.length ? (
          <div className="border-t border-line">
            <button type="button" onClick={() => setHistory((h) => !h)} aria-expanded={history} className="w-full px-5 py-3 text-left text-[14px] font-medium text-accent hover:underline">
              {history ? t('Hide repaid and cancelled drawings', 'Masquer les tirages remboursés et annulés') : t(`Show ${past.length} repaid or cancelled drawing${past.length > 1 ? 's' : ''}`, `Voir ${past.length} tirage${past.length > 1 ? 's' : ''} remboursé${past.length > 1 ? 's' : ''} ou annulé${past.length > 1 ? 's' : ''}`)}
            </button>
            {history ? (
              <ul className="divide-y divide-line border-t border-line">
                {past.map((d) => (
                  <DrawingRow key={d.drawing_id} d={d} line={undefined} flags={{ unconverted: false, later: false }} cur={cur} onEdit={() => onDialog({ kind: 'drawing', facility: f, drawing: d })} onMark={(to) => onDialog({ kind: 'status', drawing: d, to })} />
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

    </section>
  );
}

export function BankLinesView() {
  const { db, today } = useWorkspace();
  const { t } = useT();
  const [dialog, setDialog] = useState<Dialog>(null);
  const overview = useMemo(() => facilitiesOverview(db, today), [db, today]);
  const alerts = overview.filter((u) => u.level === 'over' || u.level === 'near').length;

  return (
    <div>
      <PageHeader
        title={t('Bank lines', 'Lignes bancaires')}
        subtitle={
          overview.length
            ? alerts
              ? t(`${alerts} line${alerts > 1 ? 's' : ''} at or close to the alert, counting the drawings planned within 7 days.`, `${alerts} ligne${alerts > 1 ? 's' : ''} au seuil d'alerte ou proche, en comptant les tirages prévus sous 7 jours.`)
              : t('Every line is within its limit, counting the drawings planned within 7 days.', 'Toutes les lignes sont dans leur limite, en comptant les tirages prévus sous 7 jours.')
            : t('Your financing lines and what is drawn on them.', 'Vos lignes de financement et ce qui y est tiré.')
        }
        actions={
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setDialog({ kind: 'facility', facility: null })}>
            {t('Add a bank line', 'Ajouter une ligne')}
          </Button>
        }
      />
      {overview.length ? (
        <div className="flex flex-col gap-6">
          {overview.map((u) => (
            <FacilityPanel key={u.facility.facility_id} u={u} onDialog={setDialog} />
          ))}
        </div>
      ) : (
        <div className="panel rounded-[var(--radius-card)]">
          <EmptyState icon={<Landmark size={28} />} title={t('No bank line recorded yet', 'Aucune ligne bancaire enregistrée')}>
            {t('Add your pre-export finance, trade line or overdraft to follow what is drawn and the alert threshold.', 'Ajoutez votre préfinancement, ligne de négoce ou découvert pour suivre les tirages et le seuil d’alerte.')}
          </EmptyState>
        </div>
      )}

      {dialog?.kind === 'facility' ? <FacilityForm facility={dialog.facility} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'drawing' ? <DrawingForm facility={dialog.facility} drawing={dialog.drawing} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'status' ? <DrawingStatusDialog drawing={dialog.drawing} to={dialog.to} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
