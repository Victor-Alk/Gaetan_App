'use client';
/**
 * Step 3: where each column of the trader's sheet goes in TradeDesk. One line per column: his
 * heading and a few values, the TradeDesk field (grouped picker, or "ignore"), and why it was
 * suggested. A wide grid on a computer, a stacked list on a phone.
 */
import { Badge, Section, cx } from '@/components/ui/ui';
import { IMPORT_FIELD_BY_KEY, type Cell, type ColumnMapping, type MappingTarget } from '@/lib/importer';
import { useT } from '@/lib/i18n';
import { cellDisplay, columnLetter, fieldGroups, GROUP_LABELS, sampleValues, takenBy } from './helpers';
import { ConfidenceBadge, StepNav } from './parts';
import { importText } from './translate';

const SELECT =
  'h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 pr-8 text-[14px] text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20';

export function MappingStep({ rows, headerRow, mapping, touched, onChange, onBack, onNext }: { rows: Cell[][]; headerRow: number; mapping: ColumnMapping[]; touched: Set<number>; onChange: (column: number, target: MappingTarget) => void; onBack: () => void; onNext: () => void }) {
  const { t, l, lang } = useT();
  const groups = fieldGroups();
  // Columns with neither a heading nor a value are noise: leave them out of the list.
  const visible = mapping.filter((m) => m.header || sampleValues(rows, headerRow, m.column, 1).length);
  const hiddenEmpty = mapping.length - visible.length;
  const used = visible.filter((m) => m.target !== 'ignore').length;
  const taken = takenBy(mapping);
  const hasIdentity = mapping.some((m) => m.target === 'supplier' || m.target === 'customer');
  // The chosen field is already in the picker: a usual heading needs no more than that.
  const reasonText = (reason: string) => {
    const usual = /^“.*” is a usual heading for .+?\.( The heading is generic: check it\.)?$/.exec(reason);
    if (!usual) return importText(reason, lang);
    return usual[1] ? t('Usual heading, but generic: check it.', 'Intitulé habituel mais général : vérifiez-le.') : t('Usual heading for this field.', 'Intitulé habituel pour ce champ.');
  };

  return (
    <div className="flex flex-col gap-6">
      <Section
        title={t('Where each column goes', 'Où va chaque colonne')}
        description={t(
          'TradeDesk suggests a field from the heading and the values. Change any choice; an ignored column can still be kept in the deal notes (next step).',
          'TradeDesk propose un champ d’après l’intitulé et les valeurs. Changez n’importe quel choix ; une colonne ignorée peut quand même être gardée dans les notes de l’affaire (étape suivante).',
        )}
      >
        <p className="mb-3 text-[13.5px] text-ink-2">
          {t(`${used} of ${visible.length} columns will be imported.`, `${used} colonnes sur ${visible.length} seront importées.`)}
          {hiddenEmpty ? <span className="text-muted">{t(` ${hiddenEmpty} empty column(s) left out.`, ` ${hiddenEmpty} colonne(s) vide(s) laissée(s) de côté.`)}</span> : null}
        </p>
        <div className="rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
          <div className="hidden grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1.15fr)] gap-6 border-b border-line px-5 py-2.5 text-[12.5px] text-muted md:grid">
            <span>{t('Your column', 'Votre colonne')}</span>
            <span>{t('TradeDesk field', 'Champ TradeDesk')}</span>
            <span>{t('Why', 'Pourquoi')}</span>
          </div>
          <ul className="divide-y divide-line">
            {visible.map((m) => {
              const samples = sampleValues(rows, headerRow, m.column);
              const mine = touched.has(m.column);
              const def = m.target !== 'ignore' ? IMPORT_FIELD_BY_KEY[m.target] : null;
              const takenFrom = taken.get(m.column);
              return (
                <li key={m.column} className={cx('grid grid-cols-1 gap-x-6 gap-y-2.5 px-4 py-3.5 sm:px-5 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1.15fr)] md:items-start', m.target === 'ignore' && 'bg-canvas/40')}>
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-[11.5px] text-faint font-tabular">{columnLetter(m.column)}</span>
                      <span className={cx('min-w-0 break-words text-[14px] font-medium', m.header ? 'text-ink' : 'italic text-muted')}>{m.header || t('No heading', 'Sans intitulé')}</span>
                    </div>
                    {samples.length ? (
                      <div className="mt-0.5 truncate pl-5 text-[12.5px] text-muted" title={samples.map((c) => cellDisplay(c, lang)).join(', ')}>
                        {samples.map((c) => cellDisplay(c, lang)).join(', ')}
                      </div>
                    ) : (
                      <div className="mt-0.5 pl-5 text-[12.5px] text-faint">{t('No values', 'Aucune valeur')}</div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <select
                      className={cx(SELECT, m.target === 'ignore' && 'text-muted')}
                      value={m.target}
                      aria-label={t(`TradeDesk field for “${m.header || columnLetter(m.column)}”`, `Champ TradeDesk pour « ${m.header || columnLetter(m.column)} »`)}
                      onChange={(e) => onChange(m.column, e.target.value as MappingTarget)}
                    >
                      <option value="ignore">{t('Ignore this column', 'Ignorer cette colonne')}</option>
                      {groups.map((g) => (
                        <optgroup key={g.group} label={l(GROUP_LABELS[g.group])}>
                          {g.fields.map((f) => (
                            <option key={f.key} value={f.key}>
                              {l(f.label)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    {def?.help ? <p className="mt-1 text-[12px] leading-snug text-muted">{l(def.help)}</p> : null}
                    {takenFrom ? (
                      <p className="mt-1 text-[12px] leading-snug text-wait">
                        {t(`Also chosen for “${takenFrom}”: in each row the first filled column is used.`, `Aussi choisi pour « ${takenFrom} » : dans chaque ligne, la première colonne remplie est utilisée.`)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 text-[12.5px] leading-snug text-muted md:pt-2">
                    {mine ? <Badge tone="neutral">{t('Your choice', 'Votre choix')}</Badge> : m.target === 'ignore' ? <Badge tone="na">{t('Ignored', 'Ignorée')}</Badge> : <ConfidenceBadge confidence={m.confidence} />}
                    {mine ? null : <span className="min-w-0 flex-1">{reasonText(m.reason)}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        {!hasIdentity ? (
          <p className="mt-3 text-[13px] text-wait">{t('No column gives the supplier or the customer: the deals would have no counterparty.', 'Aucune colonne ne donne le fournisseur ou le client : les affaires n’auraient pas de contrepartie.')}</p>
        ) : null}
      </Section>
      <StepNav sticky onBack={onBack} onNext={onNext} nextDisabled={!used} note={t('Nothing is saved yet.', 'Rien n’est encore enregistré.')} />
    </div>
  );
}
