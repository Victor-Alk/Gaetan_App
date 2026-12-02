'use client';
/**
 * "C'est arrivé" or "c'est fait", with its date: the small window behind the "…" menu of a line of
 * "Ce qui manque" and behind its "Noter" buttons. It writes the records (actions/missing.ts).
 */
import { useState } from 'react';
import { dismissLine, resolveLine, type ResolveOption } from '@/lib/actions/missing';
import type { DocumentType } from '@/lib/domain/enums';
import { docName, type MissingItem } from '@/lib/engine/missing';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ErrorNotice, useSaver } from '../deals/common';
import { Checkbox, DateField, NumberField, SelectField, TextArea, TextField } from '../ui/fields';
import { Modal } from '../ui/overlay';
import { Button } from '../ui/ui';

function DocumentTicks({ types, value, onChange, label }: { types: DocumentType[]; value: DocumentType[]; onChange: (v: DocumentType[]) => void; label?: string }) {
  const { t, lang } = useT();
  const every = value.length === types.length;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={label ? 'mb-1 text-[14px] font-medium text-ink-2' : 'sr-only'}>{label ?? t('Documents', 'Documents')}</legend>
      {types.map((d) => (
        <Checkbox key={d} label={docName(d, lang)} checked={value.includes(d)} onChange={(on) => onChange(on ? types.filter((x) => x === d || value.includes(x)) : value.filter((x) => x !== d))} />
      ))}
      {types.length > 2 ? (
        <button type="button" onClick={() => onChange(every ? [] : types)} className="mt-0.5 self-start text-[14px] font-medium text-accent hover:underline">
          {every ? t('Untick all', 'Tout décocher') : t('Tick all', 'Tout cocher')}
        </button>
      ) : null}
    </fieldset>
  );
}

export function ResolveDialog({ item, option, title, onClose, onDone }: { item: MissingItem; option: ResolveOption; title: string; onClose: () => void; onDone: (message: string) => void }) {
  const { store, index, today } = useWorkspace();
  const { t, l } = useT();
  const { error, run } = useSaver();
  const types = option.types ?? [];
  const has = (f: ResolveOption['fields'][number]) => option.fields.includes(f);
  const [date, setDate] = useState<string | null>(option.dateDefault !== undefined ? option.dateDefault : today);
  const [picked, setPicked] = useState<DocumentType[]>(option.tickNone ? [] : types);
  const [amount, setAmount] = useState<number | null>(option.amount ?? null);
  const [reference, setReference] = useState<string | null>(null);
  const [forwarder, setForwarder] = useState<string | null>(item.companyId && index.companies.get(item.companyId)?.roles.includes('freight_forwarder') ? item.companyId : null);
  const [details, setDetails] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const future = !option.future && !!date && date > today;
  const ok = !!date && !future && (!has('types') || picked.length > 0) && (!has('amount') || !!amount) && (!has('details') || !!details?.trim()) && (!option.check || sure);
  const forwarders = index.db.companies.filter((c) => !c.archived && c.roles.includes('freight_forwarder')).sort((a, b) => a.company_name.localeCompare(b.company_name));
  const save = () => {
    if (run(() => resolveLine(store, item, option.id, { date: date!, types: has('types') ? picked : types, amount, reference, forwarder, details }, today))) {
      onDone(t('Noted. The line is up to date.', 'C’est noté. La ligne est à jour.'));
      onClose();
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={l(option.title)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" disabled={!ok} onClick={save}>
            {t('Save', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14.5px] text-muted">{title}</p>
        {has('types') ? <DocumentTicks types={types} value={picked} onChange={setPicked} /> : null}
        {has('details') ? <TextArea label={option.detailsLabel ? l(option.detailsLabel) : t('Details', 'Précisions')} value={details} onChange={setDetails} rows={3} /> : null}
        {has('amount') ? <NumberField label={t('Amount', 'Montant')} value={amount} onChange={setAmount} suffix={option.currency ?? undefined} /> : null}
        {has('reference') ? <TextField label={t('Booking number (optional)', 'Numéro de booking (facultatif)')} value={reference} onChange={setReference} /> : null}
        {has('forwarder') ? <SelectField label={t('Forwarder (optional)', 'Transitaire (facultatif)')} value={forwarder} onChange={setForwarder} options={forwarders.map((c) => ({ value: c.company_id, label: c.company_name }))} /> : null}
        <DateField label={l(option.dateLabel)} value={date} onChange={setDate} error={future ? t('This date is in the future.', 'Cette date est dans le futur.') : undefined} />
        {option.check ? <Checkbox label={l(option.check)} checked={sure} onChange={setSure} /> : null}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

/** "Plus nécessaire": a reason is always asked, and the documents concerned when there are several. */
export function DismissDialog({ item, title, onClose, onDone }: { item: MissingItem; title: string; onClose: () => void; onDone: (message: string) => void }) {
  const { store, today } = useWorkspace();
  const { t } = useT();
  const { error, run } = useSaver();
  const docs = item.kind === 'drafts_missing' || item.kind === 'finals_missing' ? item.docTypes : [];
  const [picked, setPicked] = useState<DocumentType[]>(docs.length === 1 ? docs : []);
  const [reason, setReason] = useState<string | null>(null);
  const ok = !!reason?.trim() && (!docs.length || picked.length > 0);
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={t('No longer needed', 'Plus nécessaire')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Keep it', 'Garder')}
          </Button>
          <Button
            variant="danger"
            disabled={!ok}
            onClick={() => {
              if (run(() => dismissLine(store, item, reason!, picked, today))) {
                onDone(t('Taken off the list', 'Retiré de la liste'));
                onClose();
              }
            }}
          >
            {t('Take it off the list', 'Retirer de la liste')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14.5px] text-muted">{title}</p>
        {docs.length > 1 ? <DocumentTicks types={docs} value={picked} onChange={setPicked} label={t('Which documents are not needed?', 'Quels documents ne sont pas nécessaires ?')} /> : null}
        <TextArea label={t('Why?', 'Pourquoi ?')} value={reason} onChange={setReason} rows={2} hint={t('Kept in the history.', "Gardé dans l'historique.")} />
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}
