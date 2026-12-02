'use client';
/**
 * Frais → Dépenses. Three figures (to claim, in the request currency, with what cannot be
 * converted listed apart; requested and awaiting reimbursement; reimbursed this year), the
 * "add an expense" drop zone, then the expenses by month. Expenses still to claim can be ticked
 * and grouped into a reimbursement request ("Préparer la demande", or "Envoyer avec Gmail" when
 * Gmail may send); with automatic sending they leave by themselves (SendingBanner.tsx).
 */
import { Pencil, Receipt, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { DealRef, FilterChips, useQueryParam } from '@/components/lists/ListBits';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, EmptyState, Figure, PageHeader, Section, cx, type Tone } from '@/components/ui/ui';
import { createClaim } from '@/lib/actions/expenses';
import { ExpenseCategory, ExpensePaidWith, label } from '@/lib/domain/enums';
import type { Expense, ExpenseClaim } from '@/lib/domain/schemas';
import { claimableExpenses, claimTotals, isClaimable, totalsByCategory } from '@/lib/engine/expenses';
import { addBusinessDays } from '@/lib/dates';
import { fmtDate, fmtMoney, fmtRelative, sumByCurrency } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { workCalendar } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { AddExpense } from './AddExpense';
import { CategoryIcon, ExpenseStatusBadge, monthLabel, ReceiptLink, type ReceiptFile } from './common';
import { ExpenseDialog } from './ExpenseDialog';
import { useExpenseSender, useSendToast } from './ExpenseSender';
import { ExpenseSettingsPanel } from './ExpenseSettingsPanel';
import { SendingBanner } from './SendingBanner';

const FILTERS = ['all', 'to_claim', 'claimed', 'closed'] as const;
type Filter = (typeof FILTERS)[number];

const matches = (x: Expense, f: Filter) => (f === 'all' ? true : f === 'to_claim' ? x.status === 'to_claim' : f === 'claimed' ? x.status === 'claimed' : x.status === 'reimbursed' || x.status === 'partly_reimbursed' || x.status === 'rejected');

/** Money per currency on a figure: one line per currency, never added together. */
function MoneyLines({ map, lang, empty }: { map: Map<string, number>; lang: 'en' | 'fr'; empty: ReactNode }) {
  const entries = [...map.entries()].sort((a, b) => b[1] - a[1]);
  if (!entries.length) return <>{empty}</>;
  return (
    <span className="flex flex-col">
      {entries.map(([c, v]) => (
        <span key={c} className={entries.length > 1 ? 'whitespace-nowrap text-[21px] leading-[1.3] max-sm:text-[17px]' : 'whitespace-nowrap max-sm:text-[22px]'}>
          {fmtMoney(v, c, lang)}
        </span>
      ))}
    </span>
  );
}

export function ExpensesTab({ onGoToClaims }: { onGoToClaims: () => void }) {
  const { t, lang } = useT();
  const { db, store, settings, today } = useWorkspace();
  const toast = useToast();
  const sender = useExpenseSender();
  const report = useSendToast();
  const currency = settings.expenses.claim_currency || 'EUR';
  const [filter, setFilter] = useQueryParam<Filter>('filter', FILTERS, 'all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ expense?: Expense; receipt?: ReceiptFile } | null>(null);
  const [archiving, setArchiving] = useState<Expense | null>(null);

  const claims = useMemo(() => new Map(db.expenseClaims.filter((c) => !c.archived).map((c) => [c.claim_id, c])), [db.expenseClaims]);
  const rows = useMemo(() => db.expenses.filter((x) => !x.archived), [db.expenses]);
  const selectable = (x: Expense) => isClaimable(x) && !(x.claim_id && claims.has(x.claim_id));

  const figures = useMemo(() => {
    const ready = claimableExpenses(db).filter((x) => !(x.claim_id && claims.has(x.claim_id)));
    const toClaim = claimTotals(ready, currency, db.fxRates);
    const live = [...claims.values()];
    const sent = live.filter((c) => c.status === 'sent');
    const drafts = live.filter((c) => c.status === 'draft');
    const year = today.slice(0, 4);
    const paid = live.filter((c) => (c.status === 'reimbursed' || c.status === 'partly_reimbursed') && c.reimbursed_date?.startsWith(year));
    const cal = workCalendar(settings);
    const dueChecks = sent.filter((c) => c.sent_date && (c.next_check_date ?? addBusinessDays(c.sent_date, settings.expenses.reimbursement_check_bd, cal)) <= today).length;
    return {
      ready,
      toClaim,
      dueChecks,
      unconverted: sumByCurrency(toClaim.unconverted.map((x) => ({ amount: x.amount, currency: x.currency }))),
      oldest: ready.find((x) => x.expense_date)?.expense_date ?? null,
      sent,
      drafts,
      awaiting: sumByCurrency(sent.map((c) => ({ amount: c.total_amount, currency: c.currency }))),
      awaitingUnknown: sent.filter((c) => c.total_amount === null).length,
      paid,
      reimbursed: sumByCurrency(paid.map((c) => ({ amount: c.reimbursed_amount ?? (c.status === 'reimbursed' ? c.total_amount : null), currency: c.currency }))),
    };
  }, [db, claims, currency, today, settings]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f, rows.filter((x) => matches(x, f)).length])) as Record<Filter, number>, [rows]);
  const shown = useMemo(
    () => rows.filter((x) => matches(x, filter)).sort((a, b) => (b.expense_date ?? '').localeCompare(a.expense_date ?? '') || b.created_at.localeCompare(a.created_at)),
    [rows, filter],
  );
  const groups = useMemo(() => {
    const m = new Map<string, Expense[]>();
    for (const x of shown) {
      const k = x.expense_date?.slice(0, 7) ?? '';
      m.set(k, [...(m.get(k) ?? []), x]);
    }
    return [...m.entries()].map(([month, items]) => ({ month, items, totals: claimTotals(items, currency, db.fxRates) }));
  }, [shown, currency, db.fxRates]);

  const selectableShown = shown.filter(selectable);
  const chosen = rows.filter((x) => selected.has(x.expense_id) && selectable(x));
  const chosenTotals = claimTotals(chosen, currency, db.fxRates);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const prepare = () => {
    try {
      const claim = createClaim(store, chosen.map((x) => x.expense_id), settings, today, db.fxRates);
      setSelected(new Set());
      toast(t(`Request ${claim.claim_reference} prepared. Check the e-mail, then send it yourself.`, `Demande ${claim.claim_reference} préparée. Vérifiez l’e-mail, puis envoyez-le vous-même.`));
      onGoToClaims();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      toast(lang === 'fr' ? m.replace(/^Choose at least one expense\.$/, 'Choisissez au moins une dépense.').replace(/^(\d+) expense\(s\) are already in a request\.$/, '$1 dépense(s) sont déjà dans une demande.') : m, 'alert');
    }
  };

  const sendChosen = async () => {
    const left = report(await sender.sendExpenses(chosen.map((x) => x.expense_id)));
    setSelected(new Set());
    // Not sent: the request stays in preparation, with the reason, on the other tab.
    if (!left) onGoToClaims();
  };

  const archive = (x: Expense) => {
    store.archive('expenses', x.expense_id, { actor: 'user', source: 'expenses' });
    setSelected((s) => {
      const n = new Set(s);
      n.delete(x.expense_id);
      return n;
    });
    setArchiving(null);
    toast(t('Expense deleted.', 'Dépense supprimée.'));
  };

  const toClaimHint = [
    figures.ready.length ? t(`${figures.ready.length} expense${figures.ready.length > 1 ? 's' : ''}`, `${figures.ready.length} dépense${figures.ready.length > 1 ? 's' : ''}`) : t('nothing left to claim', 'rien à réclamer'),
    figures.oldest ? t(`oldest ${fmtRelative(figures.oldest, today, 'en')}`, `la plus ancienne ${fmtRelative(figures.oldest, today, 'fr')}`) : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div>
      <PageHeader
        title={t('Business expenses', 'Frais professionnels')}
        subtitle={
          settings.expenses.sending === 'auto'
            ? t('Add each receipt: TradeDesk sends the request to your manager and asks you when you have been reimbursed.', 'Déposez chaque justificatif : TradeDesk envoie la demande à votre responsable et vous demande si vous avez été remboursé.')
            : t('Keep each receipt, prepare the request to your manager, and know when you have been reimbursed.', 'Gardez chaque justificatif, préparez la demande à votre responsable et sachez quand vous avez été remboursé.')
        }
      />

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <div className="col-span-2 sm:col-span-1">
          <Figure
            highlight={figures.ready.length > 0}
            label={t(`To claim, in ${currency}`, `À réclamer, en ${currency}`)}
            value={fmtMoney(figures.toClaim.total, currency, lang)}
            hint={
              <span className="flex flex-col gap-0.5">
                <span>{toClaimHint}</span>
                {figures.unconverted.size ? (
                  <span className="text-wait">
                    {t('plus, with no exchange rate: ', 'plus, sans taux de change : ')}
                    <span className="font-tabular">{[...figures.unconverted.entries()].map(([c, v]) => fmtMoney(v, c, lang)).join(', ')}</span>
                  </span>
                ) : null}
                {figures.toClaim.missingAmount.length ? <span className="text-wait">{t(`${figures.toClaim.missingAmount.length} with no amount`, `${figures.toClaim.missingAmount.length} sans montant`)}</span> : null}
              </span>
            }
          />
        </div>
        <Figure
          tone={figures.dueChecks ? 'wait' : 'neutral'}
          label={t('Requested, awaiting reimbursement', 'Demandé, en attente de remboursement')}
          value={<MoneyLines map={figures.awaiting} lang={lang} empty={<span className="text-faint">—</span>} />}
          hint={
            figures.sent.length || figures.drafts.length
              ? [
                  figures.sent.length ? t(`${figures.sent.length} request${figures.sent.length > 1 ? 's' : ''} sent`, `${figures.sent.length} demande${figures.sent.length > 1 ? 's' : ''} envoyée${figures.sent.length > 1 ? 's' : ''}`) : null,
                  figures.drafts.length ? t(`${figures.drafts.length} being prepared`, `${figures.drafts.length} en préparation`) : null,
                ]
                  .filter(Boolean)
                  .join(', ')
              : t('no request waiting', 'aucune demande en attente')
          }
          href="/expenses/?tab=claims"
        />
        <Figure
          label={t(`Reimbursed in ${today.slice(0, 4)}`, `Remboursé en ${today.slice(0, 4)}`)}
          value={<MoneyLines map={figures.reimbursed} lang={lang} empty={<span className="text-faint">—</span>} />}
          hint={figures.paid.length ? t(`${figures.paid.length} request${figures.paid.length > 1 ? 's' : ''}`, `${figures.paid.length} demande${figures.paid.length > 1 ? 's' : ''}`) : t('nothing yet this year', 'rien encore cette année')}
        />
      </div>

      <SendingBanner />

      <div className="grid gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <div className="flex min-w-0 flex-col gap-8">
          <AddExpense onReceipt={(r) => setDialog({ receipt: r })} onManual={() => setDialog({})} />

          <Section
            title={t('Expenses', 'Dépenses')}
            description={t(`Amounts in other currencies are shown in ${currency} only with a recorded rate.`, `Les montants dans d’autres devises ne sont convertis en ${currency} qu’avec un taux enregistré.`)}
          >
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <FilterChips
                label={t('Show', 'Afficher')}
                value={filter}
                onChange={setFilter}
                options={[
                  { key: 'all', label: t('All', 'Toutes'), count: counts.all },
                  { key: 'to_claim', label: t('To claim', 'À réclamer'), count: counts.to_claim, tone: 'wait' },
                  { key: 'claimed', label: t('Requested', 'Demandées'), count: counts.claimed },
                  { key: 'closed', label: t('Settled', 'Réglées'), count: counts.closed },
                ]}
              />
              {selectableShown.length ? (
                <button
                  type="button"
                  onClick={() => setSelected(selectableShown.every((x) => selected.has(x.expense_id)) ? new Set() : new Set(selectableShown.map((x) => x.expense_id)))}
                  className="self-start whitespace-nowrap px-1 text-[14px] font-medium text-accent hover:underline sm:self-auto"
                >
                  {selectableShown.every((x) => selected.has(x.expense_id)) ? t('Clear the selection', 'Tout désélectionner') : t(`Select the ${selectableShown.length} to claim`, `Sélectionner les ${selectableShown.length} à réclamer`)}
                </button>
              ) : null}
            </div>

            <div className="panel overflow-hidden rounded-[var(--radius-card)]">
              {groups.length ? (
                groups.map((g) => (
                  <div key={g.month || 'none'} className="border-b border-line last:border-0">
                    <div className="flex items-baseline justify-between gap-3 bg-sunken/40 px-4 py-2 sm:px-5">
                      <h3 className="text-[14.5px] font-semibold text-ink-2">{monthLabel(g.month, lang)}</h3>
                      <span className="text-right text-[13.5px] text-muted">
                        <span className="font-tabular">{fmtMoney(g.totals.total, currency, lang)}</span>
                        {g.totals.unconverted.length ? t(` + ${g.totals.unconverted.length} not converted`, ` + ${g.totals.unconverted.length} non converties`) : ''}
                      </span>
                    </div>
                    <ul className="divide-y divide-line">
                      {g.items.map((x) => (
                        <ExpenseRow
                          key={x.expense_id}
                          expense={x}
                          claim={x.claim_id ? (claims.get(x.claim_id) ?? null) : null}
                          converted={g.totals.lines.find((l) => l.expense.expense_id === x.expense_id)?.converted ?? null}
                          currency={currency}
                          selectable={selectable(x)}
                          selectMode={selectableShown.length > 0}
                          selected={selected.has(x.expense_id)}
                          onToggle={() => toggle(x.expense_id)}
                          onEdit={() => setDialog({ expense: x })}
                          onDelete={() => setArchiving(x)}
                        />
                      ))}
                    </ul>
                  </div>
                ))
              ) : (
                <EmptyState icon={<Receipt size={26} strokeWidth={1.6} />} title={rows.length ? t('No expense matches this filter', 'Aucune dépense ne correspond à ce filtre') : t('No expense yet', 'Aucune dépense pour l’instant')}>
                  {rows.length ? null : t('Drop a receipt above, or enter an expense without one.', 'Déposez un justificatif ci-dessus, ou saisissez une dépense sans justificatif.')}
                </EmptyState>
              )}
            </div>

            {chosen.length ? (
              <div className="sticky bottom-[72px] z-20 mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-card)] bg-ink px-4 py-3 text-canvas shadow-xl shadow-black/40 lg:bottom-4">
                <span className="min-w-0 text-[14.5px]">
                  {t(`${chosen.length} selected, `, `${chosen.length} sélectionnée${chosen.length > 1 ? 's' : ''}, `)}
                  <span className="font-tabular font-semibold">{fmtMoney(chosenTotals.total, currency, lang)}</span>
                  {chosenTotals.unconverted.length ? <span className="text-canvas/75">{t(` and ${chosenTotals.unconverted.length} with no rate`, ` et ${chosenTotals.unconverted.length} sans taux`)}</span> : null}
                </span>
                <span className="ml-auto flex items-center gap-2">
                  <button type="button" onClick={() => setSelected(new Set())} className="h-9 rounded-full px-3 text-[14px] font-medium text-canvas/80 hover:bg-canvas/10">
                    {t('Clear', 'Désélectionner')}
                  </button>
                  {sender.canSendNow ? (
                    <>
                      <button type="button" onClick={prepare} className="h-9 rounded-full px-3 text-[14px] font-medium text-canvas/80 hover:bg-canvas/10">
                        {t('Prepare only', 'Préparer seulement')}
                      </button>
                      <button type="button" disabled={sender.busy} onClick={() => void sendChosen()} className="h-9 rounded-full bg-canvas px-4 text-[14.5px] font-semibold text-ink transition-colors hover:bg-accent-soft disabled:opacity-60">
                        {sender.busy ? t('Sending…', 'Envoi…') : t('Send with Gmail', 'Envoyer avec Gmail')}
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={prepare} className="h-9 rounded-full bg-canvas px-4 text-[14.5px] font-semibold text-ink transition-colors hover:bg-accent-soft">
                      {t('Prepare the request', 'Préparer la demande')}
                    </button>
                  )}
                </span>
              </div>
            ) : null}
          </Section>
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <CategoryBreakdown expenses={rows.filter((x) => x.expense_date?.startsWith(today.slice(0, 4)) && x.status !== 'not_claimable')} currency={currency} year={today.slice(0, 4)} />
          <ExpenseSettingsPanel />
        </aside>
      </div>

      {dialog ? <ExpenseDialog expense={dialog.expense ?? null} receipt={dialog.receipt ?? null} onClose={() => setDialog(null)} /> : null}
      {archiving ? (
        <Modal
          open
          width="sm"
          onClose={() => setArchiving(null)}
          title={t('Delete this expense?', 'Supprimer cette dépense ?')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setArchiving(null)}>
                {t('Keep it', 'La garder')}
              </Button>
              <Button variant="danger" icon={<Trash2 size={14} />} onClick={() => archive(archiving)}>
                {t('Delete', 'Supprimer')}
              </Button>
            </>
          }
        >
          <p className="text-[15px] text-ink-2">
            {[archiving.vendor, archiving.description].filter(Boolean).join(', ') || t('This expense', 'Cette dépense')}, {fmtMoney(archiving.amount, archiving.currency, lang)}.
          </p>
          <p className="mt-2 text-[14px] text-muted">{t('It leaves the lists and the totals; the history keeps a trace of it.', 'Elle disparaît des listes et des totaux ; l’historique en garde la trace.')}</p>
        </Modal>
      ) : null}
    </div>
  );
}

function ExpenseRow({
  expense: x,
  claim,
  converted,
  currency,
  selectable,
  selectMode,
  selected,
  onToggle,
  onEdit,
  onDelete,
}: {
  expense: Expense;
  claim: ExpenseClaim | null;
  converted: number | null;
  currency: string;
  selectable: boolean;
  selectMode: boolean;
  selected: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t, lang } = useT();
  const title = x.vendor ?? x.description ?? t('Expense', 'Dépense');
  const sub = x.vendor ? x.description : null;
  const other = !!x.currency && x.currency !== currency;
  const editable = x.status === 'to_claim' || x.status === 'not_claimable';
  const deletable = editable && !claim;
  const amountTone: Tone = x.amount === null ? 'wait' : 'neutral';
  return (
    <li className={cx('flex items-start gap-3 px-4 py-3.5 transition-colors sm:px-5', selected && 'bg-accent-soft/40')}>
      {selectMode ? (
        selectable ? (
          <label className="-m-2 flex shrink-0 cursor-pointer p-2 pt-[11px]">
            <span className="sr-only">{t(`Select ${title}`, `Sélectionner ${title}`)}</span>
            <input type="checkbox" checked={selected} onChange={onToggle} className="size-[18px] rounded border-line-strong accent-[var(--color-accent)]" />
          </label>
        ) : (
          <span aria-hidden className="w-[18px] shrink-0" />
        )
      ) : null}
      <span className={cx(selectMode && 'hidden sm:inline-flex')}>
        <CategoryIcon category={x.category} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="break-words text-[15px] font-medium leading-snug text-ink">{title}</div>
            {sub ? <div className="break-words text-[14px] leading-snug text-ink-2">{sub}</div> : null}
          </div>
          <div className="shrink-0 text-right leading-tight">
            <div className={cx('whitespace-nowrap font-tabular text-[15px] font-medium', amountTone === 'wait' ? 'text-wait' : 'text-ink')}>{x.amount === null ? t('no amount', 'sans montant') : fmtMoney(x.amount, x.currency, lang)}</div>
            {other && x.amount !== null ? (
              converted !== null ? (
                <div className="mt-0.5 whitespace-nowrap font-tabular text-[13px] text-muted">{t(`i.e. ${fmtMoney(converted, currency, lang)}`, `soit ${fmtMoney(converted, currency, lang)}`)}</div>
              ) : (
                <div className="mt-0.5 whitespace-nowrap text-[13px] text-wait">{t(`no ${x.currency}→${currency} rate`, `pas de taux ${x.currency}→${currency}`)}</div>
              )
            ) : null}
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-muted">
          <ExpenseStatusBadge expense={x} claim={claim} />
          <span className="whitespace-nowrap font-tabular">{fmtDate(x.expense_date, lang, { withYear: false })}</span>
          {x.place ? <span>{x.place}</span> : null}
          {x.category ? <span className="hidden sm:inline">{label(ExpenseCategory, x.category, lang)}</span> : null}
          {x.paid_with ? <span className="hidden md:inline">{label(ExpensePaidWith, x.paid_with, lang)}</span> : null}
          {x.deal_id ? <DealRef id={x.deal_id} className="text-ink-2" /> : null}
          <ReceiptLink expense={x} />
          {editable ? (
            <span className="ml-auto flex items-center gap-0.5">
              <button type="button" onClick={onEdit} aria-label={t(`Edit ${title}`, `Modifier ${title}`)} title={t('Edit', 'Modifier')} className="inline-flex size-8 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-ink">
                <Pencil size={14} />
              </button>
              {deletable ? (
                <button type="button" onClick={onDelete} aria-label={t(`Delete ${title}`, `Supprimer ${title}`)} title={t('Delete', 'Supprimer')} className="inline-flex size-8 items-center justify-center rounded-full text-muted hover:bg-alert-soft hover:text-alert">
                  <Trash2 size={14} />
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function CategoryBreakdown({ expenses, currency, year }: { expenses: Expense[]; currency: string; year: string }) {
  const { t, lang } = useT();
  const { db } = useWorkspace();
  const cats = useMemo(() => totalsByCategory(expenses, currency, db.fxRates), [expenses, currency, db.fxRates]);
  const max = Math.max(...cats.map((c) => c.total), 0);
  return (
    <Section title={t(`${year} by category`, `${year} par catégorie`)} description={t(`In ${currency}, at the recorded rates`, `En ${currency}, aux taux enregistrés`)}>
      {cats.length ? (
        <ul className="flex flex-col gap-3">
          {cats.map((c) => (
            <li key={c.category ?? 'none'} className="flex items-center gap-3">
              <CategoryIcon category={c.category} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2 text-[14px]">
                  <span className="truncate text-ink-2">{c.category ? label(ExpenseCategory, c.category, lang) : t('No category', 'Sans catégorie')}</span>
                  <span className="shrink-0 font-tabular text-ink">{fmtMoney(Math.round(c.total), currency, lang)}</span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-sunken">
                  <div className="h-full rounded-full bg-accent/70" style={{ width: `${max ? Math.max(3, (c.total / max) * 100) : 0}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[14px] text-muted">{t('No expense this year yet.', 'Aucune dépense cette année pour l’instant.')}</p>
      )}
    </Section>
  );
}
