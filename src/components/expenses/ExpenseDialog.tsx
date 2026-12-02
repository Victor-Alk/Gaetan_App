'use client';
/**
 * The expense form, in a dialog. Prefilled from the receipt's text (ordinary code, readReceipt):
 * under each value, the words it was read from. When that reading is incomplete (a photo, a scan)
 * and AI is allowed in this session, "Lire avec Claude" asks Claude for the missing values; they
 * only fill empty fields, are marked "proposed" and are saved only once the trader saves the form.
 */
import { BookOpenText, FileUp, Loader2, Paperclip, ScanText, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DateField, NumberField, SelectField, TextArea, TextField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, Notice, cx } from '@/components/ui/ui';
import { refreshClaimTotal } from '@/lib/actions/expenses';
import { runReceiptExtraction, type ReceiptExtraction, type ReceiptField } from '@/lib/ai/receipt';
import { COMMON_CURRENCIES, ExpensePaidWith, label, type ExpenseCategory, type ExpensePaidWith as PaidWith } from '@/lib/domain/enums';
import { blankRow } from '@/lib/domain/fields';
import type { Expense } from '@/lib/domain/schemas';
import type { ReceiptReading } from '@/lib/engine/expenses';
import { autoSendPlan, nextSendText } from '@/lib/engine/expenseSending';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { FileKind } from '@/lib/pipeline/extractText';
import { routes } from '@/lib/routes';
import { ConflictError, type NewRow } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { categoryOptions, photoForAi, prepareReceipt, readingNote, RECEIPT_ACCEPT, receiptError, useLoadReceipt, useOpenReceipt, useReceiptAi, type ReceiptFile } from './common';
import { useExpenseSender } from './ExpenseSender';

type Draft = {
  expense_date: string | null;
  vendor: string | null;
  description: string | null;
  category: ExpenseCategory | null;
  amount: number | null;
  currency: string | null;
  vat_amount: number | null;
  paid_with: PaidWith | null;
  place: string | null;
  deal_id: string | null;
  notes: string | null;
};
type Key = keyof Draft;
type Prov = { source: 'text' | 'ai'; evidence: string | null; note: string | null };

const EMPTY: Draft = { expense_date: null, vendor: null, description: null, category: null, amount: null, currency: null, vat_amount: null, paid_with: null, place: null, deal_id: null, notes: null };

const AI_FIELD: Partial<Record<Key, ReceiptField>> = {
  vendor: 'vendor',
  expense_date: 'expense_date',
  amount: 'total_amount',
  currency: 'currency',
  vat_amount: 'vat_amount',
  category: 'category',
  description: 'description',
  place: 'place',
  paid_with: 'payment_hint',
};

const PAYMENT_HINT: Record<NonNullable<ReceiptExtraction['payment_hint']>, PaidWith> = { card: 'personal_card', cash: 'cash', mobile_money: 'mobile_money', bank_transfer: 'bank_transfer' };

const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

/**
 * The words a value was read from, kept short: when the reading quotes a long stretch of text, the
 * receipt line inside it that carries the value is shown instead.
 */
function tighten(evidence: string, text: string, tokens: string[]): string {
  if (evidence.length <= 64) return evidence;
  const flat = evidence.replace(/\s+/g, ' ');
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && flat.includes(l));
  const best = lines.map((l) => ({ l, score: tokens.filter((tk) => tk && l.toLowerCase().includes(tk.toLowerCase())).length })).sort((a, b) => b.score - a.score)[0];
  if (best?.score) return best.l;
  return evidence.length > 90 ? `${evidence.slice(0, 88).trim()}…` : evidence;
}

function tokensFor(k: Key, value: unknown, note: string | null): string[] {
  if (k === 'expense_date' && typeof value === 'string') return [String(Number(value.slice(8, 10))), value.slice(0, 4)];
  if (k === 'category') return [note?.match(/“(.+)”/)?.[1] ?? ''];
  return [String(value ?? '')];
}

/** Values read from the receipt's text, with their evidence. Only fills empty fields. */
function fromReading(r: ReceiptReading, draft: Draft, text: string): { draft: Draft; prov: Partial<Record<Key, Prov>> } {
  const next = { ...draft };
  const prov: Partial<Record<Key, Prov>> = {};
  const put = <K extends Key>(k: K, v: { value: Draft[K]; evidence: string; note: string | null } | null) => {
    if (!v || !isEmpty(next[k])) return;
    next[k] = v.value;
    prov[k] = { source: 'text', evidence: tighten(v.evidence, text, tokensFor(k, v.value, v.note)), note: v.note };
  };
  put('vendor', r.vendor);
  put('expense_date', r.expense_date);
  put('amount', r.amount);
  put('currency', r.currency);
  put('vat_amount', r.vat_amount);
  put('category', r.category);
  return { draft: next, prov };
}

function kindOfType(type: string): FileKind {
  return type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : 'jpeg';
}

/**
 * The version his change applies to: the one he opened. The Drive copy of the receipt may have been
 * noted on the expense meanwhile, which is no reason to refuse his change.
 */
export function versionToUpdate(now: Expense | undefined, opened: Expense): number {
  if (!now) return opened.record_version;
  const ignored = new Set<keyof Expense>(['receipt_drive_id', 'record_version', 'updated_at']);
  const same = (Object.keys(now) as (keyof Expense)[]).every((k) => ignored.has(k) || now[k] === opened[k]);
  return same ? now.record_version : opened.record_version;
}

export function ExpenseDialog({ expense, receipt: initialReceipt, onClose }: { expense?: Expense | null; receipt?: ReceiptFile | null; onClose: () => void }) {
  const { t, lang } = useT();
  const { store, db, views, today, workspace, settings } = useWorkspace();
  const toast = useToast();
  const sender = useExpenseSender();
  // No automatic request leaves while he is filling in or correcting an expense.
  const pauseSending = sender.pause;
  useEffect(() => pauseSending(), [pauseSending]);
  const ai = useReceiptAi();
  const openReceipt = useOpenReceipt();
  const loadReceipt = useLoadReceipt();

  const init = useMemo(() => {
    if (expense) {
      const d: Draft = { expense_date: expense.expense_date, vendor: expense.vendor, description: expense.description, category: expense.category, amount: expense.amount, currency: expense.currency, vat_amount: expense.vat_amount, paid_with: expense.paid_with, place: expense.place, deal_id: expense.deal_id, notes: expense.notes };
      return { draft: d, prov: {} as Partial<Record<Key, Prov>> };
    }
    if (initialReceipt?.reading) return fromReading(initialReceipt.reading, EMPTY, initialReceipt.text);
    return { draft: initialReceipt ? EMPTY : { ...EMPTY, expense_date: today }, prov: {} as Partial<Record<Key, Prov>> };
    // Computed once, from the props the dialog opened with.
  }, []);

  const [draft, setDraft] = useState<Draft>(init.draft);
  const [prov, setProv] = useState<Partial<Record<Key, Prov>>>(init.prov);
  const [receipt, setReceipt] = useState<ReceiptFile | null>(initialReceipt ?? null);
  const [reading, setReading] = useState<ReceiptReading | null>(initialReceipt?.reading ?? null);
  const [aiState, setAiState] = useState<{ running: boolean; done: number | null; warnings: string[]; error: string | null }>({ running: false, done: null, warnings: [], error: null });
  const [attaching, setAttaching] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // An expense edited later: load its receipt (from his Drive when another device added it) for the
  // preview and for Claude. `recorded`: what the strip says while it is not there.
  const [recorded, setRecorded] = useState<'loading' | 'elsewhere' | null>(expense?.receipt_id && !initialReceipt ? 'loading' : null);
  const loadRef = useRef(loadReceipt);
  loadRef.current = loadReceipt;
  useEffect(() => {
    if (!expense?.receipt_id || initialReceipt) return;
    const hash = expense.receipt_id;
    let alive = true;
    void loadRef
      .current(expense)
      .catch(() => null)
      .then((f) => {
        if (!alive) return;
        setRecorded(f ? null : 'elsewhere');
        // A file he attached meanwhile stays.
        if (f) setReceipt((now) => now ?? { hash, name: f.name, type: f.type, kind: kindOfType(f.type), bytes: f.bytes, text: '', pageCount: null, stored: true, reading: null });
      });
    return () => {
      alive = false;
    };
  }, [expense, initialReceipt]);

  const preview = usePreviewUrl(receipt);

  const set = <K extends Key>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setProv((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      return n;
    });
  };

  const duplicate = useMemo(() => {
    if (!receipt) return null;
    return db.expenses.find((x) => !x.archived && x.receipt_id === receipt.hash && x.expense_id !== expense?.expense_id) ?? null;
  }, [db.expenses, receipt, expense]);

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setAttaching(true);
    try {
      const r = await prepareReceipt(file, workspace, settings.expenses.claim_currency);
      setReceipt(r);
      setReading(r.reading);
      if (r.reading) {
        const res = fromReading(r.reading, draft, r.text);
        setDraft(res.draft);
        setProv((p) => ({ ...p, ...res.prov }));
      }
      if (!r.stored) toast(t('The receipt could not be stored in this browser (storage full or blocked).', 'Le justificatif n’a pas pu être enregistré dans ce navigateur (stockage plein ou bloqué).'), 'wait');
    } catch (e) {
      toast(receiptError(e instanceof Error ? e.message : String(e), lang), 'alert');
    } finally {
      setAttaching(false);
    }
  };

  const keyMissing = isEmpty(draft.amount) || isEmpty(draft.currency) || isEmpty(draft.expense_date);
  const canAskClaude = !!receipt && keyMissing && aiState.done === null;

  const askClaude = async () => {
    if (!receipt) return;
    setAiState({ running: true, done: null, warnings: [], error: null });
    const photo = receipt.kind === 'pdf' ? null : await photoForAi(receipt.bytes, receipt.type);
    const out = await runReceiptExtraction(
      {
        hash: receipt.hash,
        fileKind: receipt.kind,
        filename: receipt.name,
        bytes: photo ? photo.bytes : receipt.bytes,
        mediaType: photo ? photo.mediaType : 'application/pdf',
        text: receipt.text,
        pageCount: receipt.pageCount,
      },
      ai.ctx(),
    );
    if (out.status !== 'ok') {
      const msg = out.status === 'skipped' ? out.reason : out.message;
      setAiState({ running: false, done: null, warnings: [], error: receiptError(msg, lang) });
      return;
    }
    const r = out.reading;
    const values: Partial<Draft> = {
      vendor: r.vendor,
      expense_date: r.expense_date,
      amount: r.total_amount,
      currency: r.currency,
      vat_amount: r.vat_amount,
      category: r.category,
      description: r.description,
      place: r.place,
      paid_with: r.payment_hint ? PAYMENT_HINT[r.payment_hint] : null,
    };
    let filled = 0;
    const nextDraft = { ...draft };
    const nextProv = { ...prov };
    for (const [k, v] of Object.entries(values) as [Key, Draft[Key]][]) {
      if (isEmpty(v) || !isEmpty(nextDraft[k])) continue;
      (nextDraft as Record<Key, unknown>)[k] = v;
      const ev = r.evidence.find((e) => e.field === AI_FIELD[k]);
      nextProv[k] = { source: 'ai', evidence: ev?.excerpt ?? null, note: null };
      filled++;
    }
    setDraft(nextDraft);
    setProv(nextProv);
    setAiState({ running: false, done: filled, warnings: r.warnings, error: null });
  };

  /** After saving: when the automatic request leaves, if it does from here. */
  const savedText = () => {
    if (sender.active) {
      const now = new Date().toISOString();
      const when = nextSendText(autoSendPlan(store.getDb(), settings.expenses, now, today, sender.receiptHolds), now, lang);
      const who = settings.manager_name.trim() || settings.expenses.manager_email;
      if (when) return t(`Expense saved. It leaves by itself ${when}, to ${who}.`, `Dépense enregistrée. Envoi automatique ${when}, à ${who}.`);
    }
    return t('Expense saved. It will go into your next request.', 'Dépense enregistrée. Elle ira dans votre prochaine demande.');
  };

  const save = () => {
    setTried(true);
    if (isEmpty(draft.expense_date) || isEmpty(draft.amount) || isEmpty(draft.currency) || (draft.amount ?? 0) <= 0) {
      setError(t('Enter the date, the amount and the currency before saving.', 'Saisissez la date, le montant et la devise avant d’enregistrer.'));
      return;
    }
    if (isEmpty(draft.vendor) && isEmpty(draft.description)) {
      setError(t('Say who was paid or what for.', 'Indiquez qui a été payé ou pour quoi.'));
      return;
    }
    const sources = Object.values(prov).map((p) => p?.source);
    const filledBy: Expense['filled_by'] = sources.includes('ai') ? 'ai' : sources.includes('text') ? 'text' : (expense?.filled_by ?? 'manual');
    const ctx = { actor: 'user' as const, source: filledBy === 'ai' ? 'expenses:ai-proposal-checked' : 'expenses' };
    // Another file than the recorded one: its copy in Drive is not this receipt any more.
    const receiptFields: Partial<Expense> = !receipt || receipt.hash === expense?.receipt_id ? {} : { receipt_id: receipt.stored ? receipt.hash : null, receipt_drive_id: null, receipt_filename: receipt.name };
    try {
      if (expense) {
        const status = expense.claim_id || (expense.status !== 'to_claim' && expense.status !== 'not_claimable') ? expense.status : draft.paid_with === 'company_card' ? 'not_claimable' : 'to_claim';
        store.update('expenses', expense.expense_id, { ...draft, ...receiptFields, status, filled_by: filledBy }, { ...ctx, expectedVersion: versionToUpdate(store.get('expenses', expense.expense_id), expense) });
        if (expense.claim_id) refreshClaimTotal(store, expense.claim_id, store.getDb().fxRates);
        toast(t('Expense updated.', 'Dépense mise à jour.'));
      } else {
        store.insert('expenses', blankRow('expenses', { ...draft, ...receiptFields, status: draft.paid_with === 'company_card' ? 'not_claimable' : 'to_claim', filled_by: filledBy }) as unknown as NewRow<'expenses'>, ctx);
        toast(draft.paid_with === 'company_card' ? t('Expense saved (company card: not to claim).', 'Dépense enregistrée (carte de l’entreprise : à ne pas réclamer).') : savedText());
      }
      onClose();
    } catch (e) {
      setError(e instanceof ConflictError ? t('This expense was changed elsewhere. Close and try again.', 'Cette dépense a été modifiée ailleurs. Fermez et réessayez.') : (e as Error).message);
    }
  };

  const deals = useMemo(() => [...views].sort((a, b) => b.deal.deal_reference.localeCompare(a.deal.deal_reference)).map((v) => ({ value: v.deal.deal_id, label: v.deal.deal_name ? `${v.deal.deal_reference}, ${v.deal.deal_name}` : v.deal.deal_reference })), [views]);
  if (draft.deal_id && !deals.some((d) => d.value === draft.deal_id)) deals.unshift({ value: draft.deal_id, label: db.deals.find((d) => d.deal_id === draft.deal_id)?.deal_reference ?? draft.deal_id });
  const currencies = [...new Set([...COMMON_CURRENCIES, settings.expenses.claim_currency, draft.currency].filter((c): c is string => !!c))].map((c) => ({ value: c, label: c }));
  const paidOptions = ExpensePaidWith.values.map((v) => ({ value: v, label: label(ExpensePaidWith, v, lang) }));
  const hint = (k: Key, fallback?: ReactNode) => (prov[k] ? <Provenance p={prov[k]!} /> : fallback);
  const need = (k: Key) => (tried && isEmpty(draft[k]) ? t('Required', 'Obligatoire') : undefined);
  const wide = !!preview && receipt?.kind !== 'pdf';

  const form = (
    <div className="flex min-w-0 flex-col gap-4">
      <ReceiptStrip receipt={receipt} attaching={attaching} onAttach={() => fileRef.current?.click()} recorded={recorded ? { name: expense?.receipt_filename ?? t('Receipt', 'Justificatif'), state: recorded } : null} onOpen={() => (receipt?.stored ? void openReceipt({ receipt_id: receipt.hash, receipt_drive_id: null, receipt_filename: receipt.name }) : undefined)} />
      <input ref={fileRef} type="file" accept={RECEIPT_ACCEPT} className="hidden" aria-label={t('Attach a receipt', 'Joindre un justificatif')} onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        void attach(f);
      }} />

      {duplicate ? (
        <Notice tone="wait" title={t('This receipt is already recorded', 'Ce justificatif est déjà enregistré')}>
          {[duplicate.vendor, duplicate.description].filter(Boolean).join(', ') || t('Another expense', 'Une autre dépense')}
          {duplicate.expense_date ? `, ${fmtDate(duplicate.expense_date, lang, { withYear: true })}` : ''}. {t('Save only if it is a different expense.', 'N’enregistrez que s’il s’agit d’une autre dépense.')}
        </Notice>
      ) : null}

      {receipt ? <ReadingStatus receipt={receipt} reading={reading} keyMissing={keyMissing} canAskClaude={canAskClaude} ai={ai.availability} aiState={aiState} onAsk={() => void askClaude()} /> : null}

      <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
        <TextField label={t('Paid to', 'Payé à')} value={draft.vendor} onChange={(v) => set('vendor', v)} hint={hint('vendor')} placeholder={t('Hotel, airline, taxi…', 'Hôtel, compagnie aérienne, taxi…')} />
        <DateField label={t('Date', 'Date')} value={draft.expense_date} onChange={(v) => set('expense_date', v)} hint={hint('expense_date')} error={need('expense_date')} />
        <NumberField label={t('Amount paid, taxes included', 'Montant payé TTC')} value={draft.amount} onChange={(v) => set('amount', v)} hint={hint('amount')} error={need('amount')} suffix={draft.currency ?? undefined} />
        <SelectField label={t('Currency', 'Devise')} value={draft.currency} onChange={(v) => set('currency', v)} options={currencies} hint={hint('currency')} error={need('currency')} placeholder={t('Choose', 'Choisir')} />
        <NumberField label={t('Of which VAT', 'Dont TVA')} value={draft.vat_amount} onChange={(v) => set('vat_amount', v)} hint={hint('vat_amount', t('If printed on the receipt.', 'Si elle figure sur le reçu.'))} suffix={draft.currency ?? undefined} />
        <SelectField label={t('Category', 'Catégorie')} value={draft.category} onChange={(v) => set('category', v)} options={categoryOptions(lang)} hint={hint('category')} placeholder={t('Choose', 'Choisir')} />
        <TextField label={t('What for', 'Pour quoi')} value={draft.description} onChange={(v) => set('description', v)} hint={hint('description')} placeholder={t('e.g. supplier visit, 2 nights', 'ex. : visite fournisseur, 2 nuits')} className="sm:col-span-2" />
        <SelectField
          label={t('Paid with', 'Payé avec')}
          value={draft.paid_with}
          onChange={(v) => set('paid_with', v)}
          options={paidOptions}
          hint={hint('paid_with', draft.paid_with === 'company_card' ? t('Paid by the company: kept for the record, not claimed.', 'Payé par l’entreprise : gardé pour mémoire, non réclamé.') : undefined)}
          placeholder={t('Choose', 'Choisir')}
        />
        <TextField label={t('Town', 'Ville')} value={draft.place} onChange={(v) => set('place', v)} hint={hint('place')} />
        <SelectField label={t('Deal (optional)', 'Contrat (facultatif)')} value={draft.deal_id} onChange={(v) => set('deal_id', v)} options={deals} placeholder={t('No deal', 'Sans contrat')} className="sm:col-span-2" />
        <TextArea label={t('Note', 'Note')} value={draft.notes} onChange={(v) => set('notes', v)} rows={2} className="sm:col-span-2" />
      </div>
      {receipt?.text.trim() ? (
        <details className="group rounded-[var(--radius-control)] bg-sunken/60 ring-1 ring-inset ring-line">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[14px] text-ink-2 [&::-webkit-details-marker]:hidden">
            <BookOpenText size={14} className="text-muted" />
            {t('Text read on the receipt', 'Texte lu sur le justificatif')}
          </summary>
          <pre className="scroll-thin max-h-56 overflow-auto whitespace-pre-wrap break-words border-t border-line px-3 py-2 font-sans text-[13.5px] leading-snug text-muted">{receipt.text}</pre>
        </details>
      ) : null}
      {error ? <Notice tone="alert">{error}</Notice> : null}
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      width={wide ? 'xl' : 'lg'}
      title={expense ? t('Edit the expense', 'Modifier la dépense') : t('New expense', 'Nouvelle dépense')}
      footer={
        <>
          <Button variant="ghost" icon={<X size={14} />} onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save} disabled={aiState.running || attaching}>
            {expense ? t('Save the changes', 'Enregistrer les modifications') : t('Save the expense', 'Enregistrer la dépense')}
          </Button>
        </>
      }
    >
      {wide ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
          <div className="min-w-0">
            <img src={preview!} alt={t('Photo of the receipt', 'Photo du justificatif')} className="max-h-[260px] w-full rounded-[var(--radius-control)] bg-sunken object-contain ring-1 ring-inset ring-line lg:sticky lg:top-0 lg:max-h-[68vh]" />
          </div>
          {form}
        </div>
      ) : (
        form
      )}
    </Modal>
  );
}

function usePreviewUrl(receipt: ReceiptFile | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!receipt || receipt.kind === 'pdf') {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(new Blob([receipt.bytes.slice()], { type: receipt.type }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [receipt]);
  return url;
}

function Provenance({ p }: { p: Prov }) {
  const { t, lang } = useT();
  const note = readingNote(p.note, lang);
  return (
    <span title={p.evidence ?? undefined} className={cx('flex min-w-0 items-start gap-1', p.source === 'ai' ? 'text-info' : 'text-muted')}>
      {p.source === 'ai' ? <Sparkles size={12} className="mt-[2px] shrink-0" /> : <ScanText size={12} className="mt-[2px] shrink-0" />}
      <span className="min-w-0 break-words">
        <span className="font-medium">{p.source === 'ai' ? t('Proposed by Claude, check it', 'Proposé par Claude, à vérifier') : t('Read', 'Lu')}</span>
        {p.evidence ? <>{lang === 'fr' ? ' : ' : ': '}{lang === 'fr' ? `« ${p.evidence} »` : `“${p.evidence}”`}</> : null}
        {note ? <span className="text-muted"> ({note})</span> : null}
      </span>
    </span>
  );
}

function ReceiptStrip({ receipt, recorded, attaching, onAttach, onOpen }: { receipt: ReceiptFile | null; /** The expense has a receipt whose file is not here (yet). */ recorded: { name: string; state: 'loading' | 'elsewhere' } | null; attaching: boolean; onAttach: () => void; onOpen: () => void }) {
  const { t } = useT();
  if (!receipt)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] bg-sunken/60 px-3 py-2 ring-1 ring-inset ring-line">
        <span className="min-w-0 text-[14px] text-muted">
          {recorded ? (
            <>
              <span className="break-words text-ink-2">{recorded.name}</span>
              {recorded.state === 'loading' ? t(', loading…', ', chargement…') : t(', on another device or unreadable in your Drive.', ', sur un autre appareil ou illisible dans votre Drive.')}
            </>
          ) : (
            t('No receipt attached.', 'Aucun justificatif joint.')
          )}
        </span>
        <Button size="sm" variant="ghost" icon={attaching ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />} disabled={attaching} onClick={onAttach}>
          {t('Attach a receipt', 'Joindre un justificatif')}
        </Button>
      </div>
    );
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-[var(--radius-control)] bg-sunken/60 px-3 py-2 ring-1 ring-inset ring-line">
      <Paperclip size={14} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink-2" title={receipt.name}>
        {receipt.name}
      </span>
      {receipt.stored ? (
        <button type="button" onClick={onOpen} className="shrink-0 text-[14px] font-medium text-accent hover:underline">
          {t('Open', 'Ouvrir')}
        </button>
      ) : (
        <span className="shrink-0 text-[13.5px] text-wait">{t('Not stored', 'Non enregistré')}</span>
      )}
    </div>
  );
}

function ReadingStatus({
  receipt,
  reading,
  keyMissing,
  canAskClaude,
  ai,
  aiState,
  onAsk,
}: {
  receipt: ReceiptFile;
  reading: ReceiptReading | null;
  keyMissing: boolean;
  canAskClaude: boolean;
  ai: { ready: boolean; reason: 'no_key' | 'no_consent' | 'budget' | null };
  aiState: { running: boolean; done: number | null; warnings: string[]; error: string | null };
  onAsk: () => void;
}) {
  const { t, lang } = useT();
  const warnings = (reading?.warnings ?? []).map((w) => readingNote(w, lang) ?? w);

  if (aiState.done !== null)
    return (
      <Notice tone="info" title={aiState.done ? t(`Claude proposed ${aiState.done} value(s)`, `Claude a proposé ${aiState.done} valeur(s)`) : t('Claude found nothing more', 'Claude n’a rien trouvé de plus')}>
        {aiState.done ? t('They are marked “proposed”: check each one against the receipt before saving.', 'Elles sont marquées « proposé » : vérifiez chacune sur le justificatif avant d’enregistrer.') : t('Fill in the missing values by hand.', 'Complétez les valeurs manquantes à la main.')}
        {aiState.warnings.length ? (
          <ul className="mt-1 list-disc pl-4">
            {aiState.warnings.map((w, i) => (
              <li key={i}>{readingNote(w, lang)}</li>
            ))}
          </ul>
        ) : null}
      </Notice>
    );

  const photo = receipt.kind !== 'pdf' || !reading;
  const title = !keyMissing
    ? t('Amount, date and currency read on the receipt', 'Montant, date et devise lus sur le justificatif')
    : photo
      ? receipt.kind === 'pdf'
        ? t('No text in this PDF (a scan)', 'Pas de texte dans ce PDF (un scan)')
        : t('A photo: TradeDesk does not read its text by itself', 'Une photo : TradeDesk n’en lit pas le texte lui-même')
      : t('Reading incomplete', 'Lecture incomplète');
  const tone = !keyMissing ? 'ok' : 'wait';
  const action =
    canAskClaude && ai.ready ? (
      <Button size="sm" variant="subtle" icon={aiState.running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} disabled={aiState.running} onClick={onAsk}>
        {aiState.running ? t('Claude is reading…', 'Claude lit…') : t('Read with Claude', 'Lire avec Claude')}
      </Button>
    ) : undefined;
  const why =
    canAskClaude && !ai.ready ? (
      <span className="mt-1 block">
        {ai.reason === 'no_key'
          ? t('To have Claude read it, enter your API key in Settings (kept for this session only). ', 'Pour que Claude le lise, saisissez votre clé API dans les paramètres (gardée pour cette session seulement). ')
          : ai.reason === 'no_consent'
            ? t('To have Claude read it, allow sending documents to Anthropic in Settings. ', 'Pour que Claude le lise, autorisez l’envoi des documents à Anthropic dans les paramètres. ')
            : t('The monthly AI budget is used up. ', 'Le budget IA du mois est atteint. ')}
        <Link href={routes.settings('ai')} className="font-medium text-accent hover:underline">
          {t('AI settings', 'Réglages IA')}
        </Link>
      </span>
    ) : null;
  return (
    <Notice tone={tone} title={title} action={action}>
      {!keyMissing ? t('Check each value against the receipt, then save.', 'Vérifiez chaque valeur sur le justificatif, puis enregistrez.') : warnings.length ? warnings.join(' ') : t('Fill in what is missing, or let Claude propose it.', 'Complétez ce qui manque, ou laissez Claude le proposer.')}
      {why}
      {aiState.error ? <span className="mt-1 block text-alert">{aiState.error}</span> : null}
    </Notice>
  );
}
