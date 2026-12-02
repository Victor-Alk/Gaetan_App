'use client';
/**
 * Step 2: which sheet (only when the file has several) and which row holds the column headings.
 * The first rows are shown as they are in the file; the heading row is highlighted.
 */
import { Check } from 'lucide-react';
import { Section, cx } from '@/components/ui/ui';
import type { HeaderDetection, ImportTable } from '@/lib/importer';
import { useT } from '@/lib/i18n';
import { cellDisplay, columnLetter, filledRows } from './helpers';
import { StepNav } from './parts';
import { importText } from './translate';

const PREVIEW_COLUMNS = 12;

export function SheetStep({ table, sheetIndex, headerRow, detection, onSheet, onHeader, onBack, onNext }: { table: ImportTable; sheetIndex: number; headerRow: number; detection: HeaderDetection | null; onSheet: (i: number) => void; onHeader: (row: number) => void; onBack: () => void; onNext: () => void }) {
  const { t, lang } = useT();
  const sheet = table.sheets[sheetIndex];
  const rows = sheet?.rows ?? [];
  const last = Math.min(rows.length, Math.max(headerRow + 5, 8));
  const shown = rows.slice(0, last);
  const width = Math.min(PREVIEW_COLUMNS, Math.max(0, ...shown.map((r) => r.length)));
  const hiddenCols = Math.max(0, Math.max(0, ...rows.map((r) => r.length)) - width);
  const autoHeader = detection?.index === headerRow;

  return (
    <div className="flex flex-col gap-9">
      {table.sheets.length > 1 ? (
        <Section title={t('Which sheet?', 'Quelle feuille ?')} description={t('Your file has several sheets. TradeDesk chose the first one that holds a table.', 'Votre fichier a plusieurs feuilles. TradeDesk a choisi la première qui contient un tableau.')}>
          <div role="radiogroup" aria-label={t('Sheet', 'Feuille')} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {table.sheets.map((s, i) => {
              const n = filledRows(s.rows);
              const on = i === sheetIndex;
              return (
                <button
                  key={`${s.name}-${i}`}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onSheet(i)}
                  className={cx(
                    'flex min-w-0 items-center gap-3 rounded-[var(--radius-card)] px-4 py-3 text-left transition-colors sm:min-w-[200px]',
                    on ? 'bg-surface shadow-[0_0_0_2px_var(--color-accent)]' : 'bg-surface/60 shadow-[0_0_0_1px_rgba(19,38,42,0.08)] hover:bg-surface',
                  )}
                >
                  <span aria-hidden className={cx('inline-flex size-[18px] shrink-0 items-center justify-center rounded-full', on ? 'bg-accent text-white' : 'ring-1 ring-inset ring-line-strong')}>
                    {on ? <Check size={12} strokeWidth={3} /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium text-ink">{s.name}</span>
                    <span className="block text-[12.5px] text-muted">
                      {t(`${n} filled row(s)`, `${n} ligne(s) remplie(s)`)}
                      {s.hidden ? t(', hidden in Excel', ', masquée dans Excel') : ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      <Section
        title={t('Row of column headings', 'Ligne des intitulés de colonnes')}
        description={
          autoHeader && detection
            ? `${importText(detection.reason, lang)} ${t('Click another row if the headings are elsewhere.', 'Cliquez sur une autre ligne si les intitulés sont ailleurs.')}`
            : t(`You chose row ${headerRow + 1}. The rows above it are left out.`, `Vous avez choisi la ligne ${headerRow + 1}. Les lignes au-dessus sont laissées de côté.`)
        }
      >
        {rows.length ? (
          <div className="scroll-thin overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-[11.5px] text-faint">
                  <th className="w-14 px-2 py-1.5 text-right font-normal" />
                  {Array.from({ length: width }, (_, c) => (
                    <th key={c} className="px-2.5 py-1.5 text-left font-normal">
                      {columnLetter(c)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => {
                  const isHeader = i === headerRow;
                  const above = i < headerRow;
                  return (
                    <tr
                      key={i}
                      onClick={() => onHeader(i)}
                      className={cx('cursor-pointer border-t border-line transition-colors', isHeader ? 'bg-accent-soft' : 'hover:bg-canvas')}
                      aria-selected={isHeader}
                    >
                      <td className="whitespace-nowrap px-2 py-2 text-right align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onHeader(i);
                          }}
                          aria-label={t(`Row ${i + 1} holds the headings`, `La ligne ${i + 1} contient les intitulés`)}
                          className={cx('inline-flex h-6 min-w-8 items-center justify-center rounded-full px-1.5 text-[12px] font-tabular', isHeader ? 'bg-accent font-semibold text-white' : 'text-muted ring-1 ring-inset ring-line hover:ring-accent')}
                        >
                          {i + 1}
                        </button>
                      </td>
                      {!isHeader && r[0] !== null && r[0] !== undefined && r.slice(1).every((c) => c === null) ? (
                        // A title or a note in the first cell: shown whole, across the columns.
                        <td colSpan={Math.max(1, width)} className={cx('px-2.5 py-2 align-top', above ? 'text-muted' : 'text-ink-2')}>
                          {cellDisplay(r[0], lang)}
                        </td>
                      ) : (
                        Array.from({ length: width }, (_, c) => (
                          <td key={c} className={cx('max-w-[16ch] truncate px-2.5 py-2 align-top', isHeader ? 'font-semibold text-ink' : above ? 'text-faint' : 'text-ink-2')} title={cellDisplay(r[c], lang)}>
                            {cellDisplay(r[c], lang)}
                          </td>
                        ))
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[13.5px] text-muted">{t('This sheet is empty. Choose another sheet.', 'Cette feuille est vide. Choisissez une autre feuille.')}</p>
        )}
        <p className="mt-2.5 text-[12.5px] text-muted">
          {t(`First ${shown.length} of ${rows.length} rows`, `${shown.length} premières lignes sur ${rows.length}`)}
          {hiddenCols ? t(`, first ${width} columns (${hiddenCols} more in the next step)`, `, ${width} premières colonnes (${hiddenCols} autres à l’étape suivante)`) : ''}.
        </p>
      </Section>

      <StepNav onBack={onBack} onNext={onNext} nextDisabled={!rows.length} />
    </div>
  );
}
