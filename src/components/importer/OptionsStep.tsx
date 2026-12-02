'use client';
/**
 * Step 4: the few choices the file itself cannot answer. The date order is asked only when some
 * dates could be read two ways (04/03/2026); the defaults apply only where the sheet says nothing.
 */
import { Check } from 'lucide-react';
import { Checkbox, SelectField } from '@/components/ui/fields';
import { Section, cx } from '@/components/ui/ui';
import { COMMON_CURRENCIES, DealType, label, type DealType as DealTypeKey } from '@/lib/domain/enums';
import { fmtDate } from '@/lib/format';
import type { DayMonthOrder } from '@/lib/importer';
import { useT } from '@/lib/i18n';
import { readingsOf } from './helpers';
import { StepNav } from './parts';

export type ImportChoices = {
  defaultDealType: DealTypeKey;
  defaultCurrency: string | null;
  dayMonthOrder: DayMonthOrder | null;
  keepIgnored: boolean;
};

export function OptionsStep({
  choices,
  onChange,
  dates,
  onBack,
  onNext,
}: {
  choices: ImportChoices;
  onChange: (patch: Partial<ImportChoices>) => void;
  /** Present when some dates are ambiguous: how many, an example, and what the other dates show. */
  dates: { ambiguous: number; example: string | null; dmy: number; mdy: number } | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t, lang } = useT();
  const readings = dates?.example ? readingsOf(dates.example) : { dmy: null, mdy: null };
  const evidence =
    dates && dates.dmy && !dates.mdy
      ? t(`The other dates of your file are written day/month/year (${dates.dmy} found).`, `Les autres dates de votre fichier sont écrites jour/mois/année (${dates.dmy} trouvées).`)
      : dates && dates.mdy && !dates.dmy
        ? t(`The other dates of your file are written month/day/year (${dates.mdy} found).`, `Les autres dates de votre fichier sont écrites mois/jour/année (${dates.mdy} trouvées).`)
        : null;
  const ex = dates?.example ?? '04/03/2026';
  const choicesList: { key: DayMonthOrder | null; title: string; hint: string }[] = [
    { key: 'dmy', title: t('Day/month/year', 'Jour/mois/année'), hint: readings.dmy ? t(`${ex} is ${fmtDate(readings.dmy, lang, { withYear: true })}`, `${ex} est le ${fmtDate(readings.dmy, lang, { withYear: true })}`) : t('As in France and Côte d’Ivoire', 'Comme en France et en Côte d’Ivoire') },
    { key: 'mdy', title: t('Month/day/year', 'Mois/jour/année'), hint: readings.mdy ? t(`${ex} is ${fmtDate(readings.mdy, lang, { withYear: true })}`, `${ex} est le ${fmtDate(readings.mdy, lang, { withYear: true })}`) : t('As in the United States', 'Comme aux États-Unis') },
    { key: null, title: t('Leave these dates empty', 'Laisser ces dates vides'), hint: t('You fill them in later on each deal', 'Vous les complétez ensuite sur chaque affaire') },
  ];

  return (
    <div className="flex flex-col gap-9">
      {dates ? (
        <Section
          title={t('How are dates written in this file?', 'Comment les dates sont-elles écrites dans ce fichier ?')}
          description={`${t(`${dates.ambiguous} date(s) such as “${ex}” can be read two ways.`, `${dates.ambiguous} date(s) comme « ${ex} » peuvent se lire de deux façons.`)}${evidence ? ` ${evidence}` : ''}`}
        >
          <div role="radiogroup" aria-label={t('Date order', 'Ordre des dates')} className="grid gap-2 sm:grid-cols-3">
            {choicesList.map((c) => {
              const on = choices.dayMonthOrder === c.key;
              return (
                <button
                  key={String(c.key)}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onChange({ dayMonthOrder: c.key })}
                  className={cx('flex items-start gap-3 rounded-[var(--radius-card)] px-4 py-3 text-left transition-colors', on ? 'bg-surface shadow-[0_0_0_2px_var(--color-accent)]' : 'bg-surface/60 shadow-[0_0_0_1px_rgba(19,38,42,0.08)] hover:bg-surface')}
                >
                  <span aria-hidden className={cx('mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center rounded-full', on ? 'bg-accent text-white' : 'ring-1 ring-inset ring-line-strong')}>
                    {on ? <Check size={12} strokeWidth={3} /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium text-ink">{c.title}</span>
                    <span className="block text-[12.5px] text-muted">{c.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      <Section title={t('When the sheet does not say', 'Quand le tableur ne le dit pas')} description={t('Used only for rows where the information is missing. Everything written in the sheet wins.', 'Utilisé seulement pour les lignes où l’information manque. Tout ce qui est écrit dans le tableur l’emporte.')}>
        <div className="grid gap-4 rounded-[var(--radius-card)] bg-surface p-5 shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)] sm:grid-cols-2">
          <SelectField
            label={t('Type of deal', 'Type d’affaire')}
            value={choices.defaultDealType}
            onChange={(v) => onChange({ defaultDealType: (v ?? 'back_to_back') as DealTypeKey })}
            options={DealType.values.map((v) => ({ value: v, label: label(DealType, v, lang) }))}
            hint={t('Purchase and sale is the usual trading deal.', 'Achat et vente pour un négoce habituel.')}
          />
          <SelectField
            label={t('Currency', 'Devise')}
            value={choices.defaultCurrency}
            onChange={(v) => onChange({ defaultCurrency: v })}
            placeholder={t('None: leave it empty', 'Aucune : laisser vide')}
            options={COMMON_CURRENCIES.map((c) => ({ value: c, label: c }))}
            hint={t('Only when neither the cell, the heading nor a currency column states one.', 'Seulement si ni la cellule, ni l’intitulé, ni une colonne devise ne l’indique.')}
          />
          <div className="sm:col-span-2">
            <Checkbox
              label={t('Keep the ignored columns in each deal’s notes', 'Garder les colonnes ignorées dans les notes de chaque affaire')}
              hint={t('Nothing written in your sheet is lost, even what TradeDesk has no field for.', 'Rien de ce qui est écrit dans votre tableur n’est perdu, même ce qui n’a pas de champ dans TradeDesk.')}
              checked={choices.keepIgnored}
              onChange={(v) => onChange({ keepIgnored: v })}
            />
          </div>
        </div>
      </Section>

      <StepNav onBack={onBack} onNext={onNext} nextLabel={t('See the preview', 'Voir l’aperçu')} />
    </div>
  );
}
