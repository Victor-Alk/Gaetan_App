'use client';
/**
 * When follow-ups are raised: every interval of the reminder engine, the working week and the
 * public holidays (working-day intervals skip weekends and holidays).
 */
import { Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DateField, NumberField } from '@/components/ui/fields';
import { Button, Notice, cx } from '@/components/ui/ui';
import { formatDate, ivorianHolidays, isISODate } from '@/lib/dates';
import { useT } from '@/lib/i18n';
import type { ReminderSettings } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SaveBar, Section, useDraft } from './shared';

type Unit = 'working' | 'calendar';
const INTERVALS: { key: keyof ReminderSettings; unit: Unit; en: [string, string]; fr: [string, string] }[] = [
  { key: 'send_contract_bd', unit: 'working', en: ['Send a contract being prepared', 'Reminds you to finish and send a contract this many working days after it was started (or received from the counterparty).'], fr: ['Envoyer un contrat en préparation', 'Rappel pour finir et envoyer un contrat ce nombre de jours ouvrés après son début (ou sa réception).'] },
  { key: 'contract_signature_bd', unit: 'working', en: ['Chase a signature', 'Working days a contract may wait for the manager’s or the counterparty’s signature before a follow-up.'], fr: ['Relancer une signature', 'Jours ouvrés d’attente d’une signature (responsable ou contrepartie) avant relance.'] },
  { key: 'booking_request_days_before_shipment', unit: 'calendar', en: ['Request the booking', 'Days before the expected shipment date by which the booking should be requested.'], fr: ['Demander la réservation', 'Jours avant la date d’expédition prévue pour demander la réservation.'] },
  { key: 'booking_confirmation_bd', unit: 'working', en: ['Chase the booking confirmation', 'Working days after a booking request before following up with the forwarder.'], fr: ['Relancer la confirmation de réservation', 'Jours ouvrés après la demande avant de relancer le transitaire.'] },
  { key: 'cutoff_alert_days', unit: 'calendar', en: ['Cut-off alert', 'Days before a cargo or documentation cut-off when an urgent alert is raised.'], fr: ['Alerte de clôture', 'Jours avant une clôture marchandise ou documentaire pour une alerte urgente.'] },
  { key: 'loading_update_days_before', unit: 'calendar', en: ['Ask the supplier for a loading update', 'Days before the expected loading date.'], fr: ['Demander un point chargement au fournisseur', 'Jours avant la date de chargement prévue.'] },
  { key: 'drafts_missing_bd_after_departure', unit: 'working', en: ['Chase missing draft documents', 'Working days after the vessel departs.'], fr: ['Relancer les documents provisoires', 'Jours ouvrés après le départ du navire.'] },
  { key: 'customer_approval_bd', unit: 'working', en: ['Chase the customer’s approval', 'Working days after the drafts were sent to the customer.'], fr: ['Relancer l’approbation du client', 'Jours ouvrés après l’envoi des provisoires au client.'] },
  { key: 'corrections_bd', unit: 'working', en: ['Chase a corrected document', 'Working days after corrections were requested.'], fr: ['Relancer un document corrigé', 'Jours ouvrés après la demande de correction.'] },
  { key: 'finals_missing_bd_after_approval', unit: 'working', en: ['Chase the final documents', 'Working days after the customer approved the drafts.'], fr: ['Relancer les documents définitifs', 'Jours ouvrés après l’approbation des provisoires.'] },
  { key: 'finals_to_bank_bd', unit: 'working', en: ['Send originals to the bank', 'Working days after the final documents arrive before an urgent task.'], fr: ['Envoyer les originaux à la banque', 'Jours ouvrés après réception des définitifs avant une tâche urgente.'] },
  { key: 'payment_days_before', unit: 'calendar', en: ['First payment reminder', 'Days before a due date (another reminder comes on the day).'], fr: ['Premier rappel de paiement', 'Jours avant l’échéance (un autre rappel le jour même).'] },
];

const DAYS: { dow: number; en: string; fr: string }[] = [
  { dow: 1, en: 'Monday', fr: 'Lundi' },
  { dow: 2, en: 'Tuesday', fr: 'Mardi' },
  { dow: 3, en: 'Wednesday', fr: 'Mercredi' },
  { dow: 4, en: 'Thursday', fr: 'Jeudi' },
  { dow: 5, en: 'Friday', fr: 'Vendredi' },
  { dow: 6, en: 'Saturday', fr: 'Samedi' },
  { dow: 0, en: 'Sunday', fr: 'Dimanche' },
];

export function RemindersSettings() {
  const { t, lang } = useT();
  const { settings, updateSettings, today } = useWorkspace();
  const { draft, setDraft, dirty, reset } = useDraft({ reminders: settings.reminders, weekend: settings.weekend, holidays: settings.holidays });
  const [newDate, setNewDate] = useState<string | null>(null);
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [showPast, setShowPast] = useState(false);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    const years = new Set(draft.holidays.map((d) => Number(d.slice(0, 4))));
    for (const y of years) for (const h of ivorianHolidays(y)) m.set(h.date, lang === 'fr' ? h.name_fr : h.name_en);
    return m;
  }, [draft.holidays, lang]);

  const setInterval = (k: keyof ReminderSettings, v: number | null) => setDraft((d) => ({ ...d, reminders: { ...d.reminders, [k]: v === null ? NaN : v } }));
  const badInterval = INTERVALS.find((i) => {
    const v = draft.reminders[i.key];
    return !Number.isInteger(v) || v < 0 || v > 120;
  });
  const error = badInterval ? t('Each interval must be a whole number between 0 and 120.', 'Chaque délai doit être un nombre entier entre 0 et 120.') : draft.weekend.length >= 7 ? t('At least one working day is needed.', 'Il faut au moins un jour ouvré.') : null;

  const addHolidays = (dates: string[]) => setDraft((d) => ({ ...d, holidays: [...new Set([...d.holidays, ...dates])].sort() }));
  const generated = ivorianHolidays(year).map((h) => h.date);
  const missingGenerated = generated.filter((d) => !draft.holidays.includes(d)).length;
  const visible = draft.holidays.filter((d) => showPast || d >= `${thisYear}-01-01`);

  return (
    <div className="flex flex-col gap-4">
      <Section title={t('Follow-up intervals', 'Délais de relance')} description={t('Working days skip the weekend and the holidays listed below. Changes apply to the reminders calculated from now on.', 'Les jours ouvrés excluent le week-end et les jours fériés ci-dessous. Les changements s’appliquent aux rappels calculés à partir de maintenant.')}>
        <ul className="divide-y divide-line">
          {INTERVALS.map((i) => {
            const [title, help] = lang === 'fr' ? i.fr : i.en;
            const v = draft.reminders[i.key];
            return (
              <li key={i.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-ink">{title}</div>
                  <div className="text-[12.5px] text-muted">{help}</div>
                </div>
                <NumberField label={<span className="sr-only">{title}</span>} value={Number.isFinite(v) ? v : null} onChange={(n) => setInterval(i.key, n)} step={1} suffix={i.unit === 'working' ? t('working d', 'j ouvrés') : t('days', 'jours')} className="w-40 shrink-0" />
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={t('Weekend', 'Week-end')} description={t('Days not worked. Usually Saturday and Sunday in Côte d’Ivoire.', 'Jours non travaillés. En général samedi et dimanche en Côte d’Ivoire.')}>
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map((d) => {
            const off = draft.weekend.includes(d.dow);
            return (
              <button key={d.dow} type="button" aria-pressed={off} onClick={() => setDraft((x) => ({ ...x, weekend: off ? x.weekend.filter((w) => w !== d.dow) : [...x.weekend, d.dow].sort() }))} className={cx('rounded-lg px-2.5 py-1 text-[12.5px] ring-1 ring-inset', off ? 'bg-sunken font-medium text-ink ring-line-strong' : 'text-muted ring-line hover:bg-sunken')}>
                {lang === 'fr' ? d.fr : d.en} {off ? `· ${t('off', 'repos')}` : ''}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title={t('Public holidays', 'Jours fériés')} description={t('No reminder falls due on these days.', 'Aucun rappel ne tombe ces jours-là.')}>
        <Notice tone="wait">{t('Islamic holidays (Korité / Eid al-Fitr, Tabaski / Eid al-Adha, Maouloud, Laylat al-Qadr) follow the lunar calendar: add them here once the official dates are announced each year.', 'Les fêtes musulmanes (Korité, Tabaski, Maouloud, Nuit du Destin) suivent le calendrier lunaire : ajoutez-les ici dès l’annonce officielle des dates chaque année.')}</Notice>
        <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex items-end gap-2">
            <DateField label={t('Add a holiday', 'Ajouter un jour férié')} value={newDate} onChange={setNewDate} className="w-44" />
            <Button
              icon={<Plus size={14} />}
              disabled={!newDate || !isISODate(newDate) || draft.holidays.includes(newDate)}
              onClick={() => {
                if (newDate) addHolidays([newDate]);
                setNewDate(null);
              }}
            >
              {t('Add', 'Ajouter')}
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-9 rounded-lg border border-line-strong bg-surface px-2 text-[13.5px]" aria-label={t('Year', 'Année')}>
              {[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <Button variant="subtle" onClick={() => addHolidays(generated)} disabled={!missingGenerated}>
              {t(`Add Côte d’Ivoire fixed and Easter-based holidays for ${year}`, `Ajouter les fériés fixes et de Pâques de Côte d’Ivoire pour ${year}`)}
            </Button>
          </div>
        </div>
        <ul className="mt-3 grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((d) => (
            <li key={d} className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[13px] ring-1 ring-inset ring-line">
              <span>
                <span className="font-tabular">{formatDate(d, lang)}</span> <span className="text-muted">{names.get(d) ?? ''}</span>
              </span>
              <button type="button" aria-label={t(`Remove ${d}`, `Retirer ${d}`)} onClick={() => setDraft((x) => ({ ...x, holidays: x.holidays.filter((h) => h !== d) }))} className="rounded p-0.5 text-muted hover:bg-sunken hover:text-alert">
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
        {draft.holidays.some((d) => d < `${thisYear}-01-01`) ? (
          <label className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
            <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} className="accent-[var(--color-accent)]" />
            {t('Show past years', 'Afficher les années passées')}
          </label>
        ) : null}
        {!visible.length ? <p className="mt-2 text-[13px] text-muted">{t('No holiday recorded.', 'Aucun jour férié enregistré.')}</p> : null}
      </Section>
      <SaveBar dirty={dirty} onReset={reset} error={error} onSave={() => updateSettings({ reminders: draft.reminders, weekend: draft.weekend, holidays: draft.holidays })} />
    </div>
  );
}
