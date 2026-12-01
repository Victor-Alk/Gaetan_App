'use client';
/**
 * Small building blocks shared by the inbox and the review screen.
 */
import { Bot, Check, CircleAlert, CircleDashed, Loader2, Minus, X } from 'lucide-react';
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
        : t(`AI reading on (${settings.ai.model}) · ${fmtMoney(used, 'USD', lang)} of ${fmtMoney(budget, 'USD', lang)} used this month.`, `Lecture IA active (${settings.ai.model}) · ${fmtMoney(used, 'USD', lang)} sur ${fmtMoney(budget, 'USD', lang)} utilisés ce mois-ci.`);
  const tone = !s.hasKey || !s.consent ? 'text-muted' : over ? 'text-wait' : 'text-ok';
  return (
    <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]', tone)}>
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

export function StepList({ steps, running }: { steps: JobStep[]; running: boolean }) {
  const { l } = useT();
  const done = new Map(steps.map((s) => [s.name, s]));
  const next = STEP_ORDER.find((n) => !done.has(n));
  return (
    <ol className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px]">
      {STEP_ORDER.map((name) => {
        const s = done.get(name);
        const active = running && name === next;
        const icon = s?.status === 'ok' ? <Check size={12} className="text-ok" /> : s?.status === 'failed' ? <X size={12} className="text-alert" /> : s?.status === 'skipped' ? <Minus size={12} className="text-faint" /> : active ? <Loader2 size={12} className="animate-spin text-info" /> : <CircleDashed size={12} className="text-faint" />;
        return (
          <li key={name} className={cx('inline-flex items-center gap-1', s ? 'text-ink-2' : 'text-faint')} title={s?.note}>
            {icon}
            {l(STEP_LABELS[name])}
          </li>
        );
      })}
    </ol>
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
    <ul className={cx('flex flex-col gap-1.5 rounded-lg px-3 py-2.5 text-[12.5px] ring-1 ring-inset', tone === 'alert' ? 'bg-alert-soft text-alert ring-alert/25' : 'bg-wait-soft text-wait ring-wait/25')}>
      {items.map((a, i) => (
        <li key={i} className="flex gap-2">
          <CircleAlert size={14} className="mt-0.5 shrink-0" />
          <span className="text-ink-2">{a}</span>
        </li>
      ))}
    </ul>
  );
}
