'use client';
/**
 * Cross-document consistency: the facts approved from this deal's documents compared with each
 * other and with the booking, the shipment, the containers and the contract.
 */
import { CheckCircle2, ChevronDown, CircleHelp, FileText, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { TradeDocument } from '@/lib/domain/schemas';
import { consistencySummary, dealConsistency, type CheckStatus, type ConsistencyCheck, type FactValue } from '@/lib/engine/consistency';
import { fmtMoney, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Dot, Mono, Section, cx } from '../ui/ui';


function ValueText({ check, v }: { check: ConsistencyCheck; v: FactValue }) {
  const { lang } = useT();
  const value = v.value;
  if (Array.isArray(value)) {
    return (
      <span className="flex flex-wrap gap-1">
        {value.map((c) => (
          <Mono key={c} className="rounded bg-sunken px-1.5 py-px">
            {c}
          </Mono>
        ))}
      </span>
    );
  }
  if (typeof value === 'number') {
    if (check.kind === 'kg') return <span className="font-tabular">{fmtNumber(value, lang, 2)} kg</span>;
    if (check.kind === 'money' || check.kind === 'price') return <span className="font-tabular">{fmtMoney(value, check.unit, lang)}</span>;
    if (check.kind === 'quantity') return <span className="font-tabular">{fmtNumber(value, lang, 3)} {check.unit ?? ''}</span>;
    return <span className="font-tabular">{fmtNumber(value, lang, 3)}</span>;
  }
  return <span>{value}</span>;
}

export function ConsistencyPanel({ dealId, onOpenDocument }: { dealId: string; onOpenDocument?: (doc: TradeDocument) => void }) {
  const { index } = useWorkspace();
  const { t, l } = useT();
  const groups = useMemo(() => dealConsistency(index, dealId), [index, dealId]);
  const sum = consistencySummary(groups);
  const [showAll, setShowAll] = useState(false);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const facts = groups.reduce((n, g) => n + g.documentsWithFacts, 0);
  const statusLabel: Record<CheckStatus, string> = { pass: t('Matches', 'Concorde'), mismatch: t('Mismatch', 'Écart'), insufficient: t('Not enough data', 'Données insuffisantes') };
  const Icon = ({ s }: { s: CheckStatus }) => (s === 'pass' ? <CheckCircle2 size={15} className="text-ok" /> : s === 'mismatch' ? <XCircle size={15} className="text-alert" /> : <CircleHelp size={15} className="text-faint" />);

  return (
    <Section
      title={t('Cross-document check', 'Cohérence entre documents')}
      description={
        <>
          {sum.mismatch || sum.pass ? (
            <span className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px]">
              {sum.mismatch ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-alert">
                  <Dot tone="alert" />
                  {t(`${sum.mismatch} mismatch(es)`, `${sum.mismatch} écart(s)`)}
                </span>
              ) : null}
              {sum.pass ? (
                <span className="inline-flex items-center gap-1.5 text-ink-2">
                  <Dot tone="ok" />
                  {t(`${sum.pass} matching`, `${sum.pass} concordant(s)`)}
                </span>
              ) : null}
            </span>
          ) : null}
          <span className="block max-w-[75ch]">
            {t('Compares the facts you approved in each document with each other and with the booking, shipment, containers and contract. Nothing is guessed.', 'Compare les données approuvées de chaque document entre elles et avec la réservation, l’expédition, les conteneurs et le contrat. Rien n’est deviné.')}{' '}
            {facts ? t(`${facts} document(s) with approved facts.`, `${facts} document(s) avec données approuvées.`) : t('No document has approved facts yet.', 'Aucun document n’a encore de données approuvées.')}
          </span>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        {groups.map((g, gi) => {
          const shown = g.checks.filter((c) => showAll || c.status !== 'insufficient');
          const hidden = g.checks.length - shown.length;
          return (
            <div key={g.shipment?.shipment_id ?? `deal-${gi}`} className="flex flex-col gap-2">
              {groups.length > 1 ? <h3 className="text-[13.5px] font-semibold text-ink-2">{g.shipment ? `${t('Lot', 'Lot')} ${g.shipment.shipment_reference ?? ''}` : t('Documents without a lot', 'Documents sans lot')}</h3> : null}
              {shown.length ? (
                <div className="overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
                  {shown.map((c) => {
                    const expanded = c.status !== 'pass' || opened.has(c.key);
                    return (
                    <div key={c.key} className={cx('border-b border-line px-4 last:border-0', expanded ? 'py-3.5' : 'py-2.5', c.status === 'mismatch' && 'bg-alert-soft/35')}>
                      <div className="flex flex-wrap items-center gap-2">
                        <Icon s={c.status} />
                        {c.status === 'pass' ? (
                          <button type="button" aria-expanded={expanded} onClick={() => setOpened((o) => { const n = new Set(o); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })} className="inline-flex min-w-0 items-center gap-2 text-left hover:text-accent">
                            <span className="text-[14px] text-ink">{l(c.label)}</span>
                            <ChevronDown size={14} className={cx('shrink-0 text-muted transition-transform', expanded && 'rotate-180')} />
                          </button>
                        ) : (
                          <span className="text-[14px] font-medium text-ink">{l(c.label)}</span>
                        )}
                        <span className={cx('text-[13px]', c.status === 'mismatch' ? 'font-medium text-alert' : c.status === 'pass' ? 'text-ok' : 'text-muted')}>{statusLabel[c.status]}</span>
                        {!expanded && c.values[0] ? (
                          <span className="ml-auto text-[13px] text-muted">
                            <ValueText check={c} v={c.values[0]} />
                          </span>
                        ) : null}
                      </div>
                      {expanded && c.values.length ? (
                        <div className="mt-2 grid gap-1 pl-[23px]">
                          {c.values.map((v, i) => {
                            const doc = v.source.documentId ? index.documents.get(v.source.documentId) : undefined;
                            return (
                              <div key={i} className="grid grid-cols-1 gap-x-4 text-[13px] sm:grid-cols-[minmax(180px,260px)_1fr]">
                                <span className="flex min-w-0 items-center gap-1 text-muted">
                                  {doc && onOpenDocument ? (
                                    <button type="button" className="inline-flex min-w-0 items-center gap-1.5 text-left hover:text-accent hover:underline" onClick={() => onOpenDocument(doc)}>
                                      <FileText size={13} className="shrink-0" />
                                      <span className="truncate">{l(v.source.label)}</span>
                                    </button>
                                  ) : (
                                    <span className="truncate">{l(v.source.label)}</span>
                                  )}
                                </span>
                                <span className="min-w-0 text-ink">
                                  <ValueText check={c} v={v} />
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      {expanded && c.note ? <div className="mt-1.5 pl-[23px] text-[12.5px] text-muted">{l(c.note)}</div> : null}
                    </div>
                    );
                  })}
                </div>
              ) : null}
              {hidden ? (
                <button type="button" onClick={() => setShowAll(true)} className="self-start text-[13px] font-medium text-accent hover:underline">
                  {t(`Show ${hidden} check(s) without enough data`, `Afficher ${hidden} contrôle(s) sans données suffisantes`)}
                </button>
              ) : null}
            </div>
          );
        })}
        {showAll ? (
          <button type="button" onClick={() => setShowAll(false)} className="self-start text-[13px] font-medium text-accent hover:underline">
            {t('Hide checks without enough data', 'Masquer les contrôles sans données suffisantes')}
          </button>
        ) : null}
      </div>
    </Section>
  );
}
