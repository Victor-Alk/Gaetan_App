'use client';
/**
 * Forms for bank lines (facilities) and their drawings, and the quick "drawn" / "repaid" dialog.
 * Empty fields stay unknown (null): a drawing without an amount is listed, never counted as 0.
 */
import { useMemo, useState } from 'react';
import { COMMON_CURRENCIES, DrawingStatus, FacilityType, label } from '@/lib/domain/enums';
import { blankRow } from '@/lib/domain/fields';
import type { Facility, FacilityDrawing } from '@/lib/domain/schemas';
import { DEFAULT_ALERT_THRESHOLD_PCT } from '@/lib/engine/treasury';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ConflictError, ValidationError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, NumberField, SelectField, TextArea, TextField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Button, Notice } from '../ui/ui';
import { FINANCE_CTX } from './bits';

function useErrText() {
  const { t } = useT();
  return (e: unknown) =>
    e instanceof ConflictError
      ? t('This record was changed elsewhere. Close this window and open it again.', 'Cet enregistrement a été modifié ailleurs. Fermez cette fenêtre et rouvrez-la.')
      : e instanceof ValidationError
        ? t(`Some values are not valid: ${e.issues.join('; ')}`, `Certaines valeurs ne sont pas valides : ${e.issues.join(' ; ')}`)
        : (e as Error).message;
}

function currencyOptions(extra: (string | null | undefined)[]) {
  const all = [...new Set([...COMMON_CURRENCIES, ...extra.filter((c): c is string => !!c)])];
  return all.map((c) => ({ value: c, label: c }));
}

// ---------------------------------------------------------------- facility

type FacilityDraft = Pick<Facility, 'bank_name' | 'facility_name' | 'facility_type' | 'limit_amount' | 'currency' | 'alert_threshold_pct' | 'start_date' | 'expiry_date' | 'interest_terms' | 'notes'>;

export function FacilityForm({ facility, onClose }: { facility: Facility | null; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const errText = useErrText();
  const [d, setD] = useState<FacilityDraft>(() =>
    facility
      ? { bank_name: facility.bank_name, facility_name: facility.facility_name, facility_type: facility.facility_type, limit_amount: facility.limit_amount, currency: facility.currency, alert_threshold_pct: facility.alert_threshold_pct, start_date: facility.start_date, expiry_date: facility.expiry_date, interest_terms: facility.interest_terms, notes: facility.notes }
      : { bank_name: '', facility_name: null, facility_type: 'pre_export', limit_amount: null, currency: 'USD', alert_threshold_pct: null, start_date: null, expiry_date: null, interest_terms: null, notes: null },
  );
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FacilityDraft>(k: K, v: FacilityDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  const save = () => {
    setError(null);
    if (!d.bank_name.trim()) return setError(t('Enter the bank.', 'Saisissez la banque.'));
    if (d.limit_amount !== null && d.limit_amount <= 0) return setError(t('The limit must be more than zero.', 'La limite doit être supérieure à zéro.'));
    if (d.alert_threshold_pct !== null && (d.alert_threshold_pct <= 0 || d.alert_threshold_pct > 100)) return setError(t('The alert threshold is a percentage between 1 and 100.', "Le seuil d'alerte est un pourcentage entre 1 et 100."));
    if (d.start_date && d.expiry_date && d.expiry_date < d.start_date) return setError(t('The expiry date is before the start date.', "La date d'échéance est avant la date de début."));
    const values = { ...d, bank_name: d.bank_name.trim() };
    try {
      if (facility) store.update('facilities', facility.facility_id, values, { ...FINANCE_CTX, expectedVersion: facility.record_version });
      else store.insert('facilities', blankRow('facilities', values), FINANCE_CTX);
      toast(facility ? t('Bank line saved', 'Ligne bancaire enregistrée') : t('Bank line added', 'Ligne bancaire ajoutée'));
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="md"
      title={facility ? t(`Edit ${facility.bank_name}`, `Modifier ${facility.bank_name}`) : t('Add a bank line', 'Ajouter une ligne bancaire')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {facility ? t('Save the line', 'Enregistrer la ligne') : t('Add the line', 'Ajouter la ligne')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label={t('Bank', 'Banque')} value={d.bank_name} onChange={(v) => set('bank_name', v ?? '')} />
          <TextField label={t('Name of the line', 'Nom de la ligne')} value={d.facility_name} onChange={(v) => set('facility_name', v)} placeholder={t('Pre-export finance 2026 crop', 'Préfinancement campagne 2026')} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectField label={t('Type', 'Type')} value={d.facility_type} onChange={(v) => v && set('facility_type', v)} options={FacilityType.values.map((v) => ({ value: v, label: label(FacilityType, v, lang) }))} />
          <NumberField label={t('Limit', 'Limite')} value={d.limit_amount} onChange={(v) => set('limit_amount', v)} />
          <SelectField label={t('Currency', 'Devise')} value={d.currency} onChange={(v) => set('currency', v)} options={currencyOptions([d.currency])} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberField label={t('Alert threshold', "Seuil d'alerte")} value={d.alert_threshold_pct} onChange={(v) => set('alert_threshold_pct', v)} suffix="%" hint={t(`Empty: ${DEFAULT_ALERT_THRESHOLD_PCT}% is used`, `Vide : ${DEFAULT_ALERT_THRESHOLD_PCT} % est utilisé`)} />
          <DateField label={t('Start date', 'Date de début')} value={d.start_date} onChange={(v) => set('start_date', v)} />
          <DateField label={t('Expiry date', "Date d'échéance")} value={d.expiry_date} onChange={(v) => set('expiry_date', v)} />
        </div>
        <TextField label={t('Interest and fees', 'Intérêts et commissions')} value={d.interest_terms} onChange={(v) => set('interest_terms', v)} placeholder={t('e.g. SOFR + 3.5%, 0.25% commitment fee', 'ex. SOFR + 3,5 %, commission d’engagement 0,25 %')} />
        <TextArea label={t('Notes', 'Notes')} value={d.notes} onChange={(v) => set('notes', v)} rows={2} />
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- drawing

type DrawingDraft = Pick<FacilityDrawing, 'deal_id' | 'amount' | 'currency' | 'draw_date' | 'expected_repayment_date' | 'repayment_date' | 'status' | 'reference' | 'notes'>;

export function DrawingForm({ facility, drawing, onClose }: { facility: Facility; drawing: FacilityDrawing | null; onClose: () => void }) {
  const { db, store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const errText = useErrText();
  const [d, setD] = useState<DrawingDraft>(() =>
    drawing
      ? { deal_id: drawing.deal_id, amount: drawing.amount, currency: drawing.currency, draw_date: drawing.draw_date, expected_repayment_date: drawing.expected_repayment_date, repayment_date: drawing.repayment_date, status: drawing.status, reference: drawing.reference, notes: drawing.notes }
      : { deal_id: null, amount: null, currency: facility.currency, draw_date: today, expected_repayment_date: null, repayment_date: null, status: 'planned', reference: null, notes: null },
  );
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof DrawingDraft>(k: K, v: DrawingDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const deals = useMemo(() => db.deals.filter((x) => !x.archived || x.deal_id === d.deal_id).sort((a, b) => b.deal_reference.localeCompare(a.deal_reference)), [db.deals, d.deal_id]);

  const save = () => {
    setError(null);
    if (d.amount !== null && d.amount <= 0) return setError(t('The amount must be more than zero.', 'Le montant doit être supérieur à zéro.'));
    if (d.status === 'repaid' && !d.repayment_date) return setError(t('Enter the repayment date.', 'Saisissez la date de remboursement.'));
    if (d.status === 'drawn' && !d.draw_date) return setError(t('Enter the date the money was drawn.', 'Saisissez la date du tirage.'));
    try {
      if (drawing) store.update('facilityDrawings', drawing.drawing_id, d, { ...FINANCE_CTX, expectedVersion: drawing.record_version });
      else store.insert('facilityDrawings', blankRow('facilityDrawings', { ...d, facility_id: facility.facility_id }), FINANCE_CTX);
      toast(drawing ? t('Drawing saved', 'Tirage enregistré') : t('Drawing added', 'Tirage ajouté'));
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="md"
      title={drawing ? t('Edit the drawing', 'Modifier le tirage') : t(`New drawing on ${facility.bank_name}`, `Nouveau tirage sur ${facility.bank_name}`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {drawing ? t('Save the drawing', 'Enregistrer le tirage') : t('Add the drawing', 'Ajouter le tirage')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberField label={t('Amount', 'Montant')} value={d.amount} onChange={(v) => set('amount', v)} className="sm:col-span-2" hint={d.amount === null ? t('Leave empty if not known yet: it is then listed, not counted.', 'Laissez vide si inconnu : il sera listé, pas compté.') : undefined} />
          <SelectField label={t('Currency', 'Devise')} value={d.currency} onChange={(v) => set('currency', v)} options={currencyOptions([d.currency, facility.currency])} hint={d.currency && facility.currency && d.currency !== facility.currency ? t(`Converted to ${facility.currency} with a recorded rate`, `Converti en ${facility.currency} avec un taux enregistré`) : undefined} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label={t('Status', 'Statut')} value={d.status} onChange={(v) => v && set('status', v)} options={DrawingStatus.values.map((v) => ({ value: v, label: label(DrawingStatus, v, lang) }))} />
          <SelectField label={t('Deal financed', 'Affaire financée')} value={d.deal_id} onChange={(v) => set('deal_id', v)} options={deals.map((x) => ({ value: x.deal_id, label: x.deal_name ? `${x.deal_reference}, ${x.deal_name}` : x.deal_reference }))} placeholder={t('No deal', 'Sans affaire')} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <DateField label={d.status === 'planned' ? t('Planned draw date', 'Date de tirage prévue') : t('Draw date', 'Date du tirage')} value={d.draw_date} onChange={(v) => set('draw_date', v)} />
          <DateField label={t('Expected repayment', 'Remboursement prévu')} value={d.expected_repayment_date} onChange={(v) => set('expected_repayment_date', v)} />
          {d.status === 'repaid' ? <DateField label={t('Repaid on', 'Remboursé le')} value={d.repayment_date} onChange={(v) => set('repayment_date', v)} /> : null}
        </div>
        <TextField label={t('Bank reference', 'Référence bancaire')} value={d.reference} onChange={(v) => set('reference', v)} />
        <TextArea label={t('Notes', 'Notes')} value={d.notes} onChange={(v) => set('notes', v)} rows={2} />
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- drawn / repaid

export function DrawingStatusDialog({ drawing, to, onClose }: { drawing: FacilityDrawing; to: 'drawn' | 'repaid'; onClose: () => void }) {
  const { store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const errText = useErrText();
  const [date, setDate] = useState<string | null>(to === 'drawn' ? (drawing.draw_date && drawing.draw_date <= today ? drawing.draw_date : today) : today);
  const [error, setError] = useState<string | null>(null);
  const amount = drawing.amount !== null ? fmtMoney(drawing.amount, drawing.currency ?? '', lang) : t('amount not recorded', 'montant non enregistré');

  const save = () => {
    if (!date) return setError(t('Enter the date.', 'Saisissez la date.'));
    try {
      store.update('facilityDrawings', drawing.drawing_id, to === 'drawn' ? { status: 'drawn', draw_date: date } : { status: 'repaid', repayment_date: date }, { ...FINANCE_CTX, expectedVersion: drawing.record_version });
      toast(to === 'drawn' ? t('Drawing recorded as drawn', 'Tirage enregistré comme tiré') : t('Drawing recorded as repaid', 'Tirage enregistré comme remboursé'));
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={to === 'drawn' ? t('Mark as drawn', 'Marquer comme tiré') : t('Mark as repaid', 'Marquer comme remboursé')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {to === 'drawn' ? t('Record the drawing', 'Enregistrer le tirage') : t('Record the repayment', 'Enregistrer le remboursement')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="rounded-[var(--radius-control)] bg-sunken px-3 py-2 text-[13px] text-ink-2">
          <span className="font-medium text-ink">{drawing.reference ?? t('Drawing', 'Tirage')}</span> <span className="font-tabular">{amount}</span>
        </p>
        <DateField label={to === 'drawn' ? t('Date the money was drawn', 'Date du tirage') : t('Date repaid', 'Date du remboursement')} value={date} onChange={setDate} />
        {to === 'repaid' ? <p className="text-[12.5px] text-muted">{t('The amount stops counting against the limit.', 'Le montant cesse de compter dans la limite.')}</p> : <p className="text-[12.5px] text-muted">{t('The amount now counts as used on the line.', 'Le montant compte désormais comme utilisé sur la ligne.')}</p>}
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}
