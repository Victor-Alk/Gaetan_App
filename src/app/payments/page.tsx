'use client';
/**
 * Payments: money to receive from customers and to pay to suppliers and providers.
 * Totals are shown per currency and never added across currencies.
 * ?filter=outstanding|overdue|due7|paid|all and ?dir=incoming|outgoing (used by the overview tiles).
 */
import { ArrowDownLeft, ArrowUpRight, Banknote } from 'lucide-react';
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { isOutstanding, PAYMENT_FILTERS, paymentMatches, type PaymentFilter } from '@/components/lists/data';
import { CompanyLink, CountLine, DateCell, FilterChips, ListSearch, matchesText, useQueryParam } from '@/components/lists/ListBits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Checkbox, DateField, NumberField, TextField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Dot, Figure, Notice, PageHeader, Segmented, type Tone } from '@/components/ui/ui';
import { PaymentMethod, PaymentStatus, PaymentType, label } from '@/lib/domain/enums';
import type { Payment } from '@/lib/domain/schemas';
import { companyName } from '@/lib/engine/dbIndex';
import { outstanding } from '@/lib/engine/reminders';
import { fmtMoney, sumByCurrency } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const KEYS = PAYMENT_FILTERS.map((f) => f.key);
type Dir = 'all' | 'incoming' | 'outgoing';

function RecordPayment({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const { store, today, index } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const left = payment.amount_due !== null ? outstanding(payment) : null;
  const [date, setDate] = useState<string | null>(today);
  const [amount, setAmount] = useState<number | null>(left && left > 0 ? left : null);
  const [ref, setRef] = useState<string | null>(payment.bank_reference);
  const [settled, setSettled] = useState<boolean>(left !== null);
  const [error, setError] = useState<string | null>(null);
  const over = left !== null && amount !== null && amount > left + 0.005;
  const fullAfter = left !== null && amount !== null && amount >= left - 0.005;
  const who = companyName(index, payment.counterparty_id);

  const save = () => {
    if (!date || amount === null || amount <= 0) {
      setError(t('Enter the payment date and an amount above zero.', 'Saisissez la date du paiement et un montant supérieur à zéro.'));
      return;
    }
    try {
      const paid = Math.round(((payment.amount_paid ?? 0) + amount) * 100) / 100;
      store.update(
        'payments',
        payment.payment_id,
        { amount_paid: paid, payment_date: date, bank_reference: ref ?? payment.bank_reference, payment_status: settled ? 'paid' : 'partially_paid' },
        { actor: 'user', source: 'payments-list', expectedVersion: payment.record_version },
      );
      toast(t(`Payment of ${fmtMoney(amount, payment.currency, lang)} recorded`, `Paiement de ${fmtMoney(amount, payment.currency, lang)} enregistré`));
      onClose();
    } catch (e) {
      setError(e instanceof ConflictError ? t('This payment was changed elsewhere. Close this window and try again.', 'Ce paiement a été modifié ailleurs. Fermez cette fenêtre et réessayez.') : (e as Error).message);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={payment.payment_direction === 'incoming' ? t('Record a payment received', 'Enregistrer un paiement reçu') : t('Record a payment made', 'Enregistrer un paiement effectué')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {t('Record the payment', 'Enregistrer le paiement')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="rounded-lg bg-sunken px-3 py-2 text-[14px] text-ink-2">
          <div className="font-medium text-ink">
            {payment.payment_direction === 'incoming' ? t('From', 'De') : t('To', 'À')} {who || '—'}, {index.deals.get(payment.deal_id ?? '')?.deal_reference ?? ''}
          </div>
          <div>
            {t('Amount due', 'Montant dû')} {fmtMoney(payment.amount_due, payment.currency, lang)}, {t('already paid', 'déjà payé')} {fmtMoney(payment.amount_paid ?? 0, payment.currency, lang)}
            {left !== null ? `, ${t('remaining', 'reste')} ${fmtMoney(left, payment.currency, lang)}` : ''}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <DateField label={t('Payment date', 'Date du paiement')} value={date} onChange={setDate} />
          <NumberField
            label={t('Amount', 'Montant')}
            value={amount}
            onChange={(v) => {
              setAmount(v);
              if (left !== null && v !== null) setSettled(v >= left - 0.005);
            }}
            suffix={payment.currency ?? undefined}
          />
        </div>
        <TextField label={t('Bank reference (e.g. MT103 / SWIFT)', 'Référence bancaire (ex. MT103 / SWIFT)')} value={ref} onChange={setRef} mono />
        <Checkbox
          label={t('This settles the payment in full', 'Ce paiement solde le montant dû')}
          checked={settled}
          onChange={setSettled}
          hint={left === null ? t('The amount due is not known yet: tick only if nothing more is expected.', "Le montant dû n'est pas encore connu : cochez seulement si plus rien n'est attendu.") : fullAfter ? undefined : t('Leave unticked for a partial payment.', 'Laissez décoché pour un paiement partiel.')}
        />
        {over ? <Notice tone="wait">{t('The amount is higher than what remains due. Check the figure before saving.', 'Le montant dépasse le reste dû. Vérifiez le chiffre avant d’enregistrer.')}</Notice> : null}
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}

/** Outstanding amounts as a headline figure: one line per currency, never added together. */
function MoneyFigure({ title, map, tone, href }: { title: string; map: Map<string, number>; tone: Tone; href?: string }) {
  const { lang } = useT();
  const entries = [...map.entries()].sort((a, b) => b[1] - a[1]);
  return (
    <Figure
      href={href}
      tone={entries.length ? tone : 'neutral'}
      label={title}
      value={
        entries.length ? (
          <span className="flex flex-col">
            {entries.map(([c, v]) => (
              <span key={c} className={entries.length > 1 ? 'whitespace-nowrap text-[21px] leading-[1.3] max-sm:text-[18px]' : 'whitespace-nowrap max-sm:text-[21px]'}>
                {fmtMoney(v, c, lang)}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-faint">—</span>
        )
      }
    />
  );
}

function PaymentsContent() {
  const { db, index, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [filter, setFilter] = useQueryParam<PaymentFilter>('filter', KEYS, 'outstanding');
  const [dir, setDir] = useQueryParam<Dir>('dir', ['all', 'incoming', 'outgoing'], 'all');
  const [q, setQ] = useState('');
  const [recording, setRecording] = useState<Payment | null>(null);

  const rows = useMemo(() => db.payments.filter((p) => !p.archived && (dir === 'all' || p.payment_direction === dir)), [db.payments, dir]);
  const counts = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, rows.filter((p) => paymentMatches(p, k, index, today)).length])) as Record<PaymentFilter, number>, [rows, index, today]);
  const shown = rows.filter((p) => paymentMatches(p, filter, index, today) && matchesText(q, index.deals.get(p.deal_id ?? '')?.deal_reference, companyName(index, p.counterparty_id), p.payment_reference, p.bank_reference, p.notes));

  const totals = useMemo(() => {
    const open = db.payments.filter((p) => paymentMatches(p, 'outstanding', index, today) && p.amount_due !== null);
    const sum = (ps: Payment[]) => sumByCurrency(ps.map((p) => ({ amount: outstanding(p), currency: p.currency })));
    const late = (p: Payment) => !!p.due_date && p.due_date < today;
    return {
      receive: sum(open.filter((p) => p.payment_direction === 'incoming')),
      pay: sum(open.filter((p) => p.payment_direction === 'outgoing')),
      lateIn: sum(open.filter((p) => p.payment_direction === 'incoming' && late(p))),
      lateOut: sum(open.filter((p) => p.payment_direction === 'outgoing' && late(p))),
      unknown: db.payments.filter((p) => paymentMatches(p, 'outstanding', index, today) && p.amount_due === null).length,
    };
  }, [db.payments, index, today]);

  const statusTone = (p: Payment): Tone => {
    if (p.payment_status === 'paid') return 'ok';
    if (p.payment_status === 'cancelled') return 'na';
    if (isOutstanding(p) && p.due_date && p.due_date < today) return 'alert';
    if (p.payment_status === 'partially_paid') return 'info';
    return 'wait';
  };

  const columns: Column<Payment>[] = [
    {
      key: 'deal',
      header: t('Deal', 'Affaire'),
      fixed: true,
      sort: (p) => index.deals.get(p.deal_id ?? '')?.deal_reference ?? '',
      cell: (p) => (
        <span className="flex flex-col">
          <span className="font-medium">{index.deals.get(p.deal_id ?? '')?.deal_reference ?? t('No deal', 'Sans affaire')}</span>
          <span className="max-w-[240px] truncate text-[13.5px] font-normal text-muted">{companyName(index, p.counterparty_id) || '—'}</span>
        </span>
      ),
    },
    {
      key: 'dir',
      header: t('Direction', 'Sens'),
      sort: (p) => p.payment_direction,
      cell: (p) =>
        p.payment_direction === 'incoming' ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            <ArrowDownLeft size={14} className="text-ok" /> {t('To receive', 'À recevoir')}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            <ArrowUpRight size={14} className="text-muted" /> {t('To pay', 'À payer')}
          </span>
        ),
    },
    { key: 'cp', header: t('Counterparty', 'Contrepartie'), defaultHidden: true, sort: (p) => companyName(index, p.counterparty_id), cell: (p) => <CompanyLink id={p.counterparty_id} /> },
    { key: 'type', header: t('Type', 'Type'), sort: (p) => p.payment_type ?? '', cell: (p) => (p.payment_type ? label(PaymentType, p.payment_type, lang) : '—') },
    { key: 'due_amt', header: t('Amount due', 'Montant dû'), align: 'right', sort: (p) => p.amount_due, cell: (p) => (p.amount_due === null ? <span className="text-muted">{t('not known yet', 'pas encore connu')}</span> : fmtMoney(p.amount_due, p.currency, lang)) },
    { key: 'paid', header: t('Paid', 'Payé'), align: 'right', defaultHidden: true, sort: (p) => p.amount_paid, cell: (p) => (p.amount_paid ? fmtMoney(p.amount_paid, p.currency, lang) : <span className="text-faint">—</span>) },
    {
      key: 'left',
      header: t('Outstanding', 'Reste dû'),
      align: 'right',
      sort: (p) => (isOutstanding(p) && p.amount_due !== null ? outstanding(p) : null),
      cell: (p) => (isOutstanding(p) ? (p.amount_due === null ? <span className="text-muted">?</span> : <strong className={statusTone(p) === 'alert' ? 'text-alert' : 'text-ink'}>{fmtMoney(outstanding(p), p.currency, lang)}</strong>) : <span className="text-faint">—</span>),
    },
    { key: 'due', header: t('Due date', 'Échéance'), sort: (p) => p.due_date, cell: (p) => (p.due_date ? <DateCell iso={p.due_date} late={isOutstanding(p)} soonDays={isOutstanding(p) ? 7 : 0} muted={!isOutstanding(p)} /> : <span className="text-[13px] text-muted">{p.payment_method === 'cad' ? t('on documents', 'sur documents') : t('not set', 'non fixée')}</span>) },
    {
      key: 'status',
      header: t('Status', 'Statut'),
      sort: (p) => p.payment_status,
      cell: (p) =>
        statusTone(p) === 'wait' ? (
          <span className="whitespace-nowrap text-muted">{label(PaymentStatus, p.payment_status, lang)}</span>
        ) : statusTone(p) === 'ok' || statusTone(p) === 'na' ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            <Dot tone={statusTone(p)} />
            {label(PaymentStatus, p.payment_status, lang)}
          </span>
        ) : (
          <Badge tone={statusTone(p)}>{statusTone(p) === 'alert' ? t('Overdue', 'En retard') : label(PaymentStatus, p.payment_status, lang)}</Badge>
        ),
    },
    { key: 'paydate', header: t('Paid on', 'Payé le'), defaultHidden: true, sort: (p) => p.payment_date, cell: (p) => <DateCell iso={p.payment_date} muted /> },
    { key: 'method', header: t('Method', 'Mode'), defaultHidden: true, cell: (p) => (p.payment_method ? label(PaymentMethod, p.payment_method, lang) : '—') },
    { key: 'ref', header: t('References', 'Références'), defaultHidden: true, cell: (p) => <span className="text-muted">{[p.payment_reference, p.bank_reference].filter(Boolean).join(', ') || '—'}</span> },
    {
      key: 'action',
      header: '',
      label: t('Record payment', 'Enregistrer un paiement'),
      fixed: true,
      cell: (p) =>
        p.payment_status !== 'paid' && p.payment_status !== 'cancelled' ? (
          <Button size="sm" icon={<Banknote size={14} />} onClick={() => setRecording(p)}>
            {p.payment_direction === 'incoming' ? t('Received', 'Reçu') : t('Paid', 'Payé')}
          </Button>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader title={t('Payments', 'Paiements')} subtitle={t('What customers owe you and what you owe suppliers. Each currency stands on its own.', 'Ce que les clients vous doivent et ce que vous devez aux fournisseurs. Chaque devise reste à part.')} />
      <div className="mb-3 grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        <MoneyFigure title={t('To receive', 'À recevoir')} map={totals.receive} tone="neutral" href="/payments/?dir=incoming" />
        <MoneyFigure title={t('Overdue from customers', 'En retard côté clients')} map={totals.lateIn} tone="alert" href="/payments/?filter=overdue&dir=incoming" />
        <MoneyFigure title={t('To pay', 'À payer')} map={totals.pay} tone="neutral" href="/payments/?dir=outgoing" />
        <MoneyFigure title={t('Overdue to pay', 'En retard à payer')} map={totals.lateOut} tone="alert" href="/payments/?filter=overdue&dir=outgoing" />
      </div>
      <p className="mb-6 text-[14px] text-muted">
        {t('Outstanding on open deals.', 'Reste dû sur les affaires en cours.')}
        {totals.unknown ? ` ${t(`${totals.unknown} expected payment(s) have no confirmed amount yet and are not counted.`, `${totals.unknown} paiement(s) prévu(s) sans montant confirmé ne sont pas comptés.`)}` : ''}
      </p>
      <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
        <Segmented<Dir>
          size="sm"
          value={dir}
          onChange={setDir}
          options={[
            { key: 'all', label: t('All', 'Tous') },
            { key: 'incoming', label: t('Incoming', 'Entrants') },
            { key: 'outgoing', label: t('Outgoing', 'Sortants') },
          ]}
        />
        <FilterChips value={filter} onChange={setFilter} options={PAYMENT_FILTERS.map((f) => ({ key: f.key, label: l(f.label), count: counts[f.key], tone: f.key === 'overdue' ? 'alert' : f.key === 'due7' ? 'wait' : undefined }))} />
      </div>
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(p) => p.payment_id}
        rowHref={(p) => (p.deal_id ? routes.deal(p.deal_id, 'payments') : null)}
        initialSort={{ key: 'due', dir: 'asc' }}
        storageKey="payments.v2"
        toolbar={
          <>
            <ListSearch value={q} onChange={setQ} placeholder={t('Deal, counterparty, reference…', 'Affaire, contrepartie, référence…')} />
            <CountLine shown={shown.length} total={rows.length} noun={t('payments', 'paiements')} />
          </>
        }
        empty={rows.length ? t('No payment matches this filter.', 'Aucun paiement ne correspond à ce filtre.') : t('No payment recorded yet.', 'Aucun paiement enregistré.')}
      />
      {recording ? <RecordPayment payment={recording} onClose={() => setRecording(null)} /> : null}
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <Suspense>
      <PaymentsContent />
    </Suspense>
  );
}
