'use client';
/**
 * Payments in and out, what is still outstanding (per currency, never added across currencies),
 * costs (estimated or confirmed) and the exchange rates used.
 */
import { Banknote, CheckCheck, PenLine, Plus } from 'lucide-react';
import { useState } from 'react';
import { addFxRate, recordPayment, saveCost } from '@/lib/actions/deals';
import { CostCategory, FigureStatus, PaymentMethod, PaymentStatus, PaymentType, label, type PaymentDirection as PayDirection } from '@/lib/domain/enums';
import type { Cost, Payment } from '@/lib/domain/schemas';
import { dealFinance, findRate } from '@/lib/engine/finance';
import { outstanding } from '@/lib/engine/reminders';
import { fmtCurrencyMap, fmtDate, fmtMoney, fmtNumber, fmtRelative, sumByCurrency } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, NumberField, SelectField, TextField } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Badge, Button, Card, EmptyState, Mono, cx, type Tone } from '../../ui/ui';
import { CompanyLink, ErrorNotice, useQuickAction, useSaver } from '../common';
import { CostForm, PaymentForm } from '../forms';
import { CurrencyInput, vocabOptions } from '../RecordForm';
import type { TabProps } from './types';

function paymentTone(p: Payment, today: string): Tone {
  if (p.payment_status === 'paid') return 'ok';
  if (p.payment_status === 'cancelled') return 'na';
  if (p.due_date && p.due_date < today) return 'alert';
  if (p.payment_status === 'partially_paid') return 'info';
  return 'wait';
}

function RecordPaymentDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const { store, today } = useWorkspace();
  const { t, lang } = useT();
  const rest = payment.amount_due !== null ? outstanding(payment) : null;
  const [amount, setAmount] = useState<number | null>(rest && rest > 0 ? rest : null);
  const [date, setDate] = useState<string | null>(today);
  const [bankRef, setBankRef] = useState<string | null>(null);
  const [method, setMethod] = useState<Payment['payment_method']>(payment.payment_method);
  const { error, run } = useSaver();
  const incoming = payment.payment_direction === 'incoming';
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={incoming ? t('Record payment received', 'Enregistrer un encaissement') : t('Record payment made', 'Enregistrer un paiement effectué')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button
            variant="primary"
            disabled={!amount || !date}
            onClick={() => run(() => recordPayment(store, payment, { amount: amount!, date: date!, bankReference: bankRef, method }, { source: 'deal-payments', expectedVersion: payment.record_version }), t('Payment recorded', 'Paiement enregistré')) && onClose()}
          >
            {t('Record', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="text-[13px] text-ink-2">
          {payment.payment_reference ? <Mono>{payment.payment_reference}</Mono> : null} {t('Due', 'Dû')}: {fmtMoney(payment.amount_due, payment.currency, lang)}
          {payment.amount_paid ? ` · ${t('already paid', 'déjà payé')} ${fmtMoney(payment.amount_paid, payment.currency, lang)}` : ''}
        </div>
        <NumberField label={`${t('Amount', 'Montant')} (${payment.currency ?? '?'})`} value={amount} onChange={setAmount} />
        <DateField label={incoming ? t('Received on', 'Reçu le') : t('Paid on', 'Payé le')} value={date} onChange={setDate} />
        <TextField label={t('Bank reference (MT103, transfer number…)', 'Référence bancaire (MT103, numéro de virement…)')} value={bankRef} onChange={setBankRef} mono />
        <SelectField label={t('Method', 'Mode')} value={method} onChange={setMethod} options={vocabOptions(PaymentMethod).map((o) => ({ value: o.value as NonNullable<Payment['payment_method']>, label: o.label[lang] }))} />
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

function FxDialog({ from, to, onClose }: { from: string | null; to: string | null; onClose: () => void }) {
  const { store, today } = useWorkspace();
  const { t } = useT();
  const [f, setF] = useState<string | null>(from);
  const [tt, setTt] = useState<string | null>(to);
  const [rate, setRate] = useState<number | null>(null);
  const [date, setDate] = useState<string | null>(today);
  const [source, setSource] = useState<string | null>(null);
  const { error, run } = useSaver();
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={t('Add an exchange rate', 'Ajouter un taux de change')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" disabled={!f || !tt || !rate || !source?.trim()} onClick={() => run(() => addFxRate(store, { from_currency: f!, to_currency: tt!, rate: rate!, rate_date: date, source: source! }, { source: 'deal-payments' }), t('Rate saved', 'Taux enregistré')) && onClose()}>
            {t('Save', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <CurrencyInput label={t('From', 'De')} value={f} onChange={setF} />
          <CurrencyInput label={t('To', 'Vers')} value={tt} onChange={setTt} />
        </div>
        <NumberField label={`1 ${f ?? '…'} = ? ${tt ?? '…'}`} value={rate} onChange={setRate} />
        <DateField label={t('Date of the rate', 'Date du taux')} value={date} onChange={setDate} />
        <TextField label={t('Source (required)', 'Source (obligatoire)')} value={source} onChange={setSource} hint={t('e.g. rate applied by your bank on the transfer', 'ex. taux appliqué par votre banque sur le virement')} />
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

export function PaymentsTab({ view }: TabProps) {
  const { index, today, store } = useWorkspace();
  const { t, l, lang } = useT();
  const quick = useQuickAction();
  const deal = view.deal;
  const [editing, setEditing] = useState<{ record: Payment | null; direction: PayDirection } | null>(null);
  const [recording, setRecording] = useState<Payment | null>(null);
  const [costEditing, setCostEditing] = useState<{ record: Cost | null } | null>(null);
  const [fx, setFx] = useState<{ from: string | null; to: string | null } | null>(null);
  const payments = (index.paymentsByDeal.get(deal.deal_id) ?? []).filter((p) => !p.archived);
  const costs = (index.costsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived);
  const fin = dealFinance(index, deal);

  const section = (dir: PayDirection) => {
    const list = payments.filter((p) => p.payment_direction === dir).sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
    const open = list.filter((p) => p.payment_status !== 'paid' && p.payment_status !== 'cancelled');
    const owed = sumByCurrency(open.map((p) => ({ amount: p.amount_due !== null ? outstanding(p) : null, currency: p.currency })));
    const unknown = open.filter((p) => p.amount_due === null).length;
    const overdue = open.filter((p) => p.due_date && p.due_date < today).length;
    const incoming = dir === 'incoming';
    return (
      <Card
        key={dir}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {incoming ? t('Money in (from the customer)', 'Encaissements (du client)') : t('Money out (to the supplier and providers)', 'Décaissements (fournisseur et prestataires)')}
            {overdue ? <Badge tone="alert">{t(`${overdue} overdue`, `${overdue} en retard`)}</Badge> : null}
          </span>
        }
        action={
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing({ record: null, direction: dir })}>
            {t('Add', 'Ajouter')}
          </Button>
        }
        padded={false}
      >
        <div className="flex flex-wrap items-baseline gap-x-2 border-b border-line px-4 py-2 text-[12.5px]">
          <span className="text-muted">{incoming ? t('Still to receive', 'Reste à encaisser') : t('Still to pay', 'Reste à payer')}:</span>
          <span className="font-semibold font-tabular text-ink">{owed.size ? fmtCurrencyMap(owed, lang) : fmtMoney(0, deal.currency, lang)}</span>
          {unknown ? <span className="text-wait">{t(`+ ${unknown} payment(s) without an amount`, `+ ${unknown} paiement(s) sans montant`)}</span> : null}
        </div>
        {list.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-line bg-[#f8f9f7] text-left text-[11.5px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{incoming ? t('From', 'De') : t('To', 'À')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Type / reference', 'Type / référence')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Due', 'Échéance')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Amount due', 'Montant dû')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Paid', 'Payé')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Outstanding', 'Reste')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Status', 'Statut')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Bank reference', 'Référence bancaire')}</th>
                  <th className="px-3 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {list.map((p) => {
                  const isOpen = p.payment_status !== 'paid' && p.payment_status !== 'cancelled';
                  const late = isOpen && !!p.due_date && p.due_date < today;
                  return (
                    <tr key={p.payment_id} className="border-b border-line last:border-0">
                      <td className="px-3 py-1.5">
                        <CompanyLink id={p.counterparty_id} />
                      </td>
                      <td className="px-3 py-1.5">
                        <div>{p.payment_type ? label(PaymentType, p.payment_type, lang) : <span className="text-faint">—</span>}</div>
                        {p.payment_reference ? <Mono className="text-[11.5px] text-muted">{p.payment_reference}</Mono> : null}
                        {p.notes ? <div className="max-w-[220px] truncate text-[11.5px] text-muted" title={p.notes}>{p.notes}</div> : null}
                      </td>
                      <td className="px-3 py-1.5 font-tabular">
                        {p.due_date ? (
                          <>
                            <div className={cx(late && 'font-medium text-alert')}>{fmtDate(p.due_date, lang)}</div>
                            {isOpen ? <div className="text-[11.5px] text-muted">{fmtRelative(p.due_date, today, lang)}</div> : null}
                          </>
                        ) : (
                          <span className="text-faint">{t('not set', 'non fixée')}</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(p.amount_due, p.currency, lang)}</td>
                      <td className="px-3 py-1.5 text-right font-tabular">
                        {p.amount_paid !== null ? fmtMoney(p.amount_paid, p.currency, lang) : <span className="text-faint">—</span>}
                        {p.payment_date ? <div className="text-[11.5px] text-muted">{fmtDate(p.payment_date, lang)}</div> : null}
                      </td>
                      <td className="px-3 py-1.5 text-right font-tabular">{p.amount_due !== null && isOpen ? fmtMoney(outstanding(p), p.currency, lang) : <span className="text-faint">—</span>}</td>
                      <td className="px-3 py-1.5">
                        <Badge tone={paymentTone(p, today)}>{late ? t('Overdue', 'En retard') : label(PaymentStatus, p.payment_status, lang)}</Badge>
                      </td>
                      <td className="px-3 py-1.5">{p.bank_reference ? <Mono className="text-[11.5px]">{p.bank_reference}</Mono> : <span className="text-faint">—</span>}</td>
                      <td className="px-3 py-1.5 text-right">
                        <div className="flex justify-end gap-1">
                          {isOpen ? (
                            <Button size="sm" variant="subtle" icon={<Banknote size={13} />} onClick={() => setRecording(p)}>
                              {incoming ? t('Received', 'Reçu') : t('Paid', 'Payé')}
                            </Button>
                          ) : null}
                          <Button size="sm" variant="ghost" icon={<PenLine size={13} />} onClick={() => setEditing({ record: p, direction: dir })}>
                            {t('Edit', 'Modifier')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title={t('No payment recorded', 'Aucun paiement enregistré')} />
        )}
      </Card>
    );
  };

  const currencies = new Set<string>([...payments.map((p) => p.currency), ...costs.map((c) => c.currency)].filter((c): c is string => !!c && c !== deal.currency));
  const neededRates = [...currencies].map((c) => ({ from: c, rate: deal.currency ? findRate(index.db.fxRates, c, deal.currency) : null }));

  return (
    <div className="flex flex-col gap-4">
      {deal.deal_type !== 'purchase' ? section('incoming') : null}
      {section('outgoing')}
      {deal.deal_type === 'purchase' && payments.some((p) => p.payment_direction === 'incoming') ? section('incoming') : null}

      <Card
        title={t('Costs', 'Coûts')}
        action={
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setCostEditing({ record: null })}>
            {t('Add cost', 'Ajouter un coût')}
          </Button>
        }
        padded={false}
      >
        {fin.missingCategories.length ? (
          <div className="border-b border-line px-4 py-2 text-[12.5px] text-wait">
            {t('Expected under the Incoterms but not recorded:', 'Attendus selon les Incoterms mais non saisis :')} {fin.missingCategories.map((c) => label(CostCategory, c, lang)).join(', ')}
          </div>
        ) : null}
        {costs.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-line bg-[#f8f9f7] text-left text-[11.5px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{t('Category', 'Catégorie')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Description', 'Description')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Paid to', 'Payé à')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Amount', 'Montant')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Figure', 'Montant')}</th>
                  <th className="px-3 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {costs.map((c) => {
                  const line = fin.costLines.find((x) => x.cost.cost_id === c.cost_id);
                  const lot = c.shipment_id ? index.shipments.get(c.shipment_id)?.shipment_reference : null;
                  return (
                    <tr key={c.cost_id} className="border-b border-line last:border-0">
                      <td className="px-3 py-1.5">{label(CostCategory, c.category, lang)}</td>
                      <td className="px-3 py-1.5">
                        {c.description ?? <span className="text-faint">—</span>}
                        {lot ? <div className="text-[11.5px] text-muted">{t('Lot', 'Lot')} {lot}</div> : null}
                      </td>
                      <td className="px-3 py-1.5">
                        <CompanyLink id={c.counterparty_id} />
                      </td>
                      <td className="px-3 py-1.5 text-right font-tabular">
                        {c.amount !== null ? fmtMoney(c.amount, c.currency, lang) : <span className="text-wait">{t('not known', 'inconnu')}</span>}
                        {line?.conversion && line.inDealCurrency !== null ? <div className="text-[11.5px] text-muted">≈ {fmtMoney(line.inDealCurrency, deal.currency, lang)}</div> : null}
                        {c.amount !== null && c.currency !== deal.currency && line?.inDealCurrency === null ? <div className="text-[11.5px] text-wait">{t('no rate', 'pas de taux')}</div> : null}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge tone={c.figure_status === 'confirmed' ? 'ok' : 'wait'}>{label(FigureStatus, c.figure_status, lang)}</Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <div className="flex justify-end gap-1">
                          {c.figure_status === 'estimated' && c.amount !== null ? (
                            <Button size="sm" variant="subtle" icon={<CheckCheck size={13} />} title={t('Mark as confirmed (same amount)', 'Marquer confirmé (même montant)')} onClick={() => quick(() => saveCost(store, { figure_status: 'confirmed' }, c, { source: 'deal-payments' }), t('Cost confirmed', 'Coût confirmé'))}>
                              {t('Confirm', 'Confirmer')}
                            </Button>
                          ) : null}
                          <Button size="sm" variant="ghost" icon={<PenLine size={13} />} onClick={() => setCostEditing({ record: c })}>
                            {t('Edit', 'Modifier')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title={t('No cost recorded', 'Aucun coût enregistré')}>{t('Missing costs are never counted as zero: the profit is shown as incomplete until they are recorded.', 'Les coûts manquants ne sont jamais comptés comme zéro : la marge reste incomplète tant qu’ils ne sont pas saisis.')}</EmptyState>
        )}
      </Card>

      <Card
        title={t('Exchange rates', 'Taux de change')}
        action={
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setFx({ from: neededRates.find((r) => !r.rate)?.from ?? null, to: deal.currency })}>
            {t('Add rate', 'Ajouter un taux')}
          </Button>
        }
      >
        {!deal.currency ? (
          <div className="text-[13px] text-muted">{t('Set the deal currency to convert other currencies.', 'Définissez la devise de l’affaire pour convertir les autres devises.')}</div>
        ) : neededRates.length ? (
          <ul className="flex flex-col gap-1.5 text-[12.5px]">
            {neededRates.map((r) => (
              <li key={r.from} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {r.from} → {deal.currency}
                </span>
                {r.rate ? (
                  <span className="font-tabular text-ink-2">
                    1 {r.from} = {fmtNumber(r.rate.rate, lang, 6)} {deal.currency} — {r.rate.source}
                    {r.rate.date ? ` (${fmtDate(r.rate.date, lang)})` : ''}
                  </span>
                ) : (
                  <Badge tone="wait">{t('No rate recorded: amounts are not converted', 'Aucun taux enregistré : montants non convertis')}</Badge>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-[13px] text-muted">{t(`Everything is in ${deal.currency}: no conversion needed.`, `Tout est en ${deal.currency} : aucune conversion nécessaire.`)}</div>
        )}
        {fin.warnings.length ? (
          <ul className="mt-2 flex flex-col gap-0.5 text-[12px] text-wait">
            {fin.warnings.map((w, i) => (
              <li key={i}>{l(w)}</li>
            ))}
          </ul>
        ) : null}
      </Card>

      {editing ? <PaymentForm deal={deal} record={editing.record} direction={editing.direction} onClose={() => setEditing(null)} /> : null}
      {recording ? <RecordPaymentDialog payment={recording} onClose={() => setRecording(null)} /> : null}
      {costEditing ? <CostForm deal={deal} record={costEditing.record} onClose={() => setCostEditing(null)} /> : null}
      {fx ? <FxDialog from={fx.from} to={fx.to} onClose={() => setFx(null)} /> : null}
    </div>
  );
}
