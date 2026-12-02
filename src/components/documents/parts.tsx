'use client';
/**
 * Small building blocks shared by the inbox and the review screen.
 */
import { Bot, CircleAlert, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Mail, MessageSquareText } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { Badge, cx } from '@/components/ui/ui';
import { aiSessionSnapshot, subscribeAiSession } from '@/lib/ai/session';
import {
  BookingStatus,
  CommercialStatus,
  ContractDirection,
  ContractStatus,
  ContractType,
  DealType,
  DocumentStatus,
  DocumentType,
  PaymentDirection,
  PaymentStatus,
  ShipmentStatus,
  SignatureStatus,
  label,
} from '@/lib/domain/enums';
import { fmtDate, fmtNumber, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { monthToDateUsd, type JobStep } from '@/lib/ops';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { portLabel } from '@/lib/tracking/ports';
import { MATCH, STEP_LABELS, STEP_ORDER } from './labels';

export function MatchBadge({ level }: { level: string }) {
  const { l } = useT();
  const m = MATCH[level] ?? MATCH.none;
  return (
    <Badge tone={m.tone} title={l(m.hint)}>
      {l(m.label)}
    </Badge>
  );
}

export function AiStatusLine({ compact = false }: { compact?: boolean }) {
  const { t, lang } = useT();
  const { settings, ops, today } = useWorkspace();
  const s = useSyncExternalStore(subscribeAiSession, aiSessionSnapshot, aiSessionSnapshot);
  const used = monthToDateUsd(ops, today);
  const budget = settings.ai.monthly_budget_usd;
  const over = used >= budget;
  const text = !s.hasKey
    ? t('AI reading is off: no API key in this session. Text-based reading still works.', 'Lecture IA désactivée : aucune clé API dans cette session. La lecture du texte fonctionne quand même.')
    : !s.consent
      ? t('API key entered, but sending documents to Anthropic is not allowed yet.', 'Clé API saisie, mais l’envoi des documents à Anthropic n’est pas encore autorisé.')
      : over
        ? t(`Monthly AI budget reached (${fmtMoney(used, 'USD', 'en')} of ${fmtMoney(budget, 'USD', 'en')}).`, `Budget IA du mois atteint (${fmtMoney(used, 'USD', 'fr')} sur ${fmtMoney(budget, 'USD', 'fr')}).`)
        : t(`AI reading on (${settings.ai.model}): ${fmtMoney(used, 'USD', lang)} of ${fmtMoney(budget, 'USD', lang)} used this month.`, `Lecture IA active (${settings.ai.model}) : ${fmtMoney(used, 'USD', lang)} sur ${fmtMoney(budget, 'USD', lang)} utilisés ce mois-ci.`);
  const tone = !s.hasKey || !s.consent ? 'text-muted' : over ? 'text-wait' : 'text-ok';
  return (
    <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px]', tone)}>
      <Bot size={15} className="shrink-0" />
      <span>{text}</span>
      {!compact ? (
        <Link href={routes.settings('ai')} className="font-medium text-accent underline-offset-2 hover:underline">
          {t('AI settings', 'Réglages IA')}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The processing steps of a job as one compact line: a thin bar that fills step by step and the
 * name of the step in progress (or the step that failed). The full list is in the bar's tooltip.
 */
export function JobProgress({ steps, running }: { steps: JobStep[]; running: boolean }) {
  const { t, l } = useT();
  const done = new Map(steps.map((s) => [s.name, s]));
  const finished = STEP_ORDER.filter((n) => done.has(n)).length;
  const failed = steps.find((s) => s.status === 'failed');
  const next = STEP_ORDER.find((n) => !done.has(n));
  const pct = Math.round((finished / STEP_ORDER.length) * 100);
  const summary = STEP_ORDER.map((n) => {
    const s = done.get(n);
    const mark = s?.status === 'ok' ? '✓' : s?.status === 'failed' ? '✗' : s?.status === 'skipped' ? '–' : '○';
    return `${mark} ${l(STEP_LABELS[n])}`;
  }).join('\n');
  const now = failed ? t(`Stopped at: ${l(STEP_LABELS[failed.name] ?? { en: failed.name, fr: failed.name })}`, `Arrêté à l’étape : ${l(STEP_LABELS[failed.name] ?? { en: failed.name, fr: failed.name })}`) : running && next ? `${l(STEP_LABELS[next])}…` : null;
  return (
    <div className="flex min-w-0 items-center gap-2.5" title={summary}>
      <span className="relative h-1 w-24 shrink-0 overflow-hidden rounded-full bg-sunken sm:w-32" role="progressbar" aria-valuemin={0} aria-valuemax={STEP_ORDER.length} aria-valuenow={finished} aria-label={t('Processing steps', 'Étapes du traitement')}>
        <span className={cx('absolute inset-y-0 left-0 rounded-full transition-[width] duration-500', failed ? 'bg-alert' : 'bg-info')} style={{ width: `${Math.max(pct, 6)}%` }} />
      </span>
      <span className={cx('min-w-0 truncate text-[13.5px]', failed ? 'text-alert' : 'text-muted')}>
        {running && !failed ? <Loader2 size={12} className="mr-1 inline animate-spin align-[-2px] text-info" /> : null}
        {now ?? t(`${finished} of ${STEP_ORDER.length} steps`, `${finished} étapes sur ${STEP_ORDER.length}`)}
      </span>
    </div>
  );
}

/** A quiet glyph for the kind of file: PDF or Word page, spreadsheet, picture, e-mail, pasted text. */
export function FileGlyph({ name, className }: { name: string | null | undefined; className?: string }) {
  const n = (name ?? '').toLowerCase();
  const Icon = !name ? MessageSquareText : n.endsWith('.eml') ? Mail : /\.(jpe?g|png)$/.test(n) ? ImageIcon : /\.(xlsx|csv)$/.test(n) ? FileSpreadsheet : FileText;
  return (
    <span aria-hidden className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-sunken text-muted', className)}>
      <Icon size={17} strokeWidth={1.7} />
    </span>
  );
}

/** Human-readable value of a proposed or stored field. */
export function useFieldDisplay() {
  const { index } = useWorkspace();
  const { lang } = useT();
  return (name: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return '—';
    const s = String(v);
    const vocab: Record<string, { labels: Record<string, { en: string; fr: string }> }> = {
      document_status: DocumentStatus,
      booking_status: BookingStatus,
      payment_status: PaymentStatus,
      shipment_status: ShipmentStatus,
      contract_status: ContractStatus,
      internal_signature_status: SignatureStatus,
      counterparty_signature_status: SignatureStatus,
      deal_type: DealType,
      commercial_status: CommercialStatus,
      contract_direction: ContractDirection,
      contract_type: ContractType,
      payment_direction: PaymentDirection,
    };
    if (vocab[name]) return label(vocab[name] as never, s as never, lang);
    if (name === 'email_direction') return s === 'outgoing' ? (lang === 'fr' ? 'Envoyé par vous' : 'Sent by you') : lang === 'fr' ? 'Reçu' : 'Received';
    if (name === 'required_documents') return s.split(/\s*;\s*/).map((x) => label(DocumentType, x as never, lang)).join(', ');
    if (name === 'commodity_id') {
      const c = index.commodities.get(s);
      return c ? (lang === 'fr' ? c.name_fr : c.name_en) : s;
    }
    if (/(^|_)(supplier|customer|counterparty|freight_forwarder|company)_id$/.test(name)) return index.companies.get(s)?.company_name ?? s;
    if (name === 'deal_id') return index.deals.get(s)?.deal_reference ?? s;
    if (/^port_of_|transhipment/.test(name)) return portLabel(s);
    if (typeof v === 'number') return fmtNumber(v, lang, 3);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fmtDate(s, lang, { withYear: true });
    if (typeof v === 'boolean') return v ? (lang === 'fr' ? 'Oui' : 'Yes') : lang === 'fr' ? 'Non' : 'No';
    return s;
  };
}

export function WarningList({ items, tone }: { items: string[]; tone: 'alert' | 'wait' }) {
  if (!items.length) return null;
  return (
    <ul className={cx('flex flex-col gap-2 rounded-[10px] px-3.5 py-3 text-[14px] leading-snug', tone === 'alert' ? 'bg-alert-soft text-alert' : 'bg-wait-soft text-wait')}>
      {items.map((a, i) => (
        <li key={i} className="flex gap-2">
          <CircleAlert size={15} className="mt-[1px] shrink-0" />
          <span className="text-ink-2">{a}</span>
        </li>
      ))}
    </ul>
  );
}
