'use client';
/**
 * Cross-document consistency: the facts approved from this deal's documents compared with each
 * other and with the booking, the shipment, the containers and the contract.
 */
import { CheckCircle2, CircleHelp, FileText, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { TradeDocument } from '@/lib/domain/schemas';
import { consistencySummary, dealConsistency, type CheckStatus, type ConsistencyCheck, type FactValue } from '@/lib/engine/consistency';
import { fmtMoney, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, Card, Mono, cx, type Tone } from '../ui/ui';

const TONE: Record<CheckStatus, Tone> = { pass: 'ok', mismatch: 'alert', insufficient: 'na' };

function ValueText({ check, v }: { check: ConsistencyCheck; v: FactValue }) {
  const { lang } = useT();
  const value = v.value;
  if (Array.isArray(value)) {
    return (
      <span className="flex flex-wrap gap-1">
        {value.map((c) => (
          <Mono key={c} className="rounded bg-sunken px-1">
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
  const facts = groups.reduce((n, g) => n + g.documentsWithFacts, 0);
  const statusLabel: Record<CheckStatus, string> = { pass: t('Matches', 'Concorde'), mismatch: t('Mismatch', 'Écart'), insufficient: t('Not enough data', 'Données insuffisantes') };
  const Icon = ({ s }: { s: CheckStatus }) => (s === 'pass' ? <CheckCircle2 size={15} className="text-ok" /> : s === 'mismatch' ? <XCircle size={15} className="text-alert" /> : <CircleHelp size={15} className="text-faint" />);

  return (
    <Card
      title={t('Cross-document check', 'Cohérence entre documents')}
      action={
        <div className="flex flex-wrap items-center gap-1">
          {sum.mismatch ? <Badge tone="alert">{t(`${sum.mismatch} mismatch(es)`, `${sum.mismatch} écart(s)`)}</Badge> : null}
          {sum.pass ? <Badge tone="ok">{t(`${sum.pass} match`, `${sum.pass} concordant(s)`)}</Badge> : null}
        </div>
      }
    >
      <p className="mb-3 text-[12.5px] text-muted">
        {t(
          'Uses only facts you approved in the review of each document, plus the booking, shipment, containers and contract recorded here. Nothing is guessed.',
          'Utilise uniquement les données que vous avez approuvées lors de la vérification de chaque document, ainsi que la réservation, l’expédition, les conteneurs et le contrat enregistrés ici. Rien n’est deviné.',
        )}{' '}
        {facts ? t(`${facts} document(s) with approved facts.`, `${facts} document(s) avec données approuvées.`) : t('No document has approved facts yet.', 'Aucun document n’a encore de données approuvées.')}
      </p>
      <div className="flex flex-col gap-4">
        {groups.map((g, gi) => {
          const shown = g.checks.filter((c) => showAll || c.status !== 'insufficient');
          const hidden = g.checks.length - shown.length;
          return (
            <div key={g.shipment?.shipment_id ?? `deal-${gi}`} className="flex flex-col gap-2">
              {groups.length > 1 ? <div className="text-[12px] font-semibold uppercase tracking-wide text-muted">{g.shipment ? `${t('Lot', 'Lot')} ${g.shipment.shipment_reference ?? ''}` : t('Documents without a lot', 'Documents sans lot')}</div> : null}
              {shown.map((c) => (
                <div key={c.key} className={cx('rounded-lg border p-2.5', c.status === 'mismatch' ? 'border-alert/40 bg-alert-soft/40' : 'border-line')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon s={c.status} />
                    <span className="text-[13px] font-medium text-ink">{l(c.label)}</span>
                    <Badge tone={TONE[c.status]}>{statusLabel[c.status]}</Badge>
                  </div>
                  {c.values.length ? (
                    <div className="mt-1.5 grid gap-1">
                      {c.values.map((v, i) => {
                        const doc = v.source.documentId ? index.documents.get(v.source.documentId) : undefined;
                        return (
                          <div key={i} className="grid grid-cols-1 gap-x-3 text-[12.5px] sm:grid-cols-[minmax(160px,240px)_1fr]">
                            <span className="flex min-w-0 items-center gap-1 text-muted">
                              {doc && onOpenDocument ? (
                                <button type="button" className="inline-flex min-w-0 items-center gap-1 text-left hover:text-accent hover:underline" onClick={() => onOpenDocument(doc)}>
                                  <FileText size={12} className="shrink-0" />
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
                  {c.note ? <div className="mt-1 text-[11.5px] text-muted">{l(c.note)}</div> : null}
                </div>
              ))}
              {hidden ? (
                <button type="button" onClick={() => setShowAll(true)} className="self-start text-[12.5px] font-medium text-accent hover:underline">
                  {t(`Show ${hidden} check(s) without enough data`, `Afficher ${hidden} contrôle(s) sans données suffisantes`)}
                </button>
              ) : null}
            </div>
          );
        })}
        {showAll ? (
          <button type="button" onClick={() => setShowAll(false)} className="self-start text-[12.5px] font-medium text-accent hover:underline">
            {t('Hide checks without enough data', 'Masquer les contrôles sans données suffisantes')}
          </button>
        ) : null}
      </div>
    </Card>
  );
}
