'use client';
/**
 * Importer un tableur: bring the trader's own deal-tracking spreadsheet (.xlsx or .csv) into
 * TradeDesk, as a short sequence he can walk back through:
 *   1 file → 2 sheet and heading row → 3 columns → 4 options → 5 preview → 6 result.
 * The file is read in this browser with src/lib/importer and never modified; nothing is written
 * before "Importer" on the preview, and then in one store transaction (applyImportPlan).
 */
import { useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/overlay';
import { Button, Notice, PageHeader } from '@/components/ui/ui';
import {
  applyImportPlan,
  buildImportPlan,
  detectHeaderRow,
  headersOf,
  ImportError,
  MAX_IMPORT_BYTES,
  pickSheet,
  readTable,
  suggestMapping,
  type ApplyResult,
  type ColumnMapping,
  type CompanyDecision,
  type HeaderDetection,
  type ImportPlan,
  type ImportTable,
  type MappingTarget,
} from '@/lib/importer';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { FileStep } from './FileStep';
import { ambiguousDateExample, type StepKey } from './helpers';
import { MappingStep } from './MappingStep';
import { OptionsStep, type ImportChoices } from './OptionsStep';
import { Stepper } from './parts';
import { notImportedCount, PreviewStep } from './PreviewStep';
import { ResultStep } from './ResultStep';
import { SheetStep } from './SheetStep';
import { importText } from './translate';

type Source = { table: ImportTable; size: number };

const DEFAULT_CHOICES: ImportChoices = { defaultDealType: 'back_to_back', defaultCurrency: null, dayMonthOrder: null, keepIgnored: true };

/** Mapping suggested for a sheet and its heading row. */
function suggestFor(table: ImportTable, sheetIndex: number, headerRow: number): ColumnMapping[] {
  const rows = table.sheets[sheetIndex]?.rows ?? [];
  const headers = headersOf(rows[headerRow] ?? []);
  const width = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  while (headers.length < width) headers.push('');
  return suggestMapping(headers, rows.slice(headerRow + 1));
}

export function ImportScreen() {
  const { t, lang } = useT();
  const { db, store, today, workspace, switchWorkspace } = useWorkspace();
  const toast = useToast();

  const [step, setStep] = useState<StepKey>(1);
  const [reached, setReached] = useState<StepKey>(1);
  const [source, setSource] = useState<Source | null>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [detection, setDetection] = useState<HeaderDetection | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping[]>([]);
  const [touched, setTouched] = useState<Set<number>>(() => new Set());
  const [choices, setChoices] = useState<ImportChoices>(DEFAULT_CHOICES);
  const [excludeRows, setExcludeRows] = useState<number[]>([]);
  const [decisions, setDecisions] = useState<Record<string, CompanyDecision>>({});
  const [result, setResult] = useState<{ result: ApplyResult; notImported: number } | null>(null);
  const [importing, setImporting] = useState(false);
  // The first ambiguous date seen (it disappears from the plan once a date order is chosen).
  const dateInfo = useRef<{ count: number; example: string | null } | null>(null);

  const go = (s: StepKey) => {
    setStep(s);
    setReached((r) => (s > r ? s : r));
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const resetFrom = (table: ImportTable, si: number) => {
    const rows = table.sheets[si]?.rows ?? [];
    const det = detectHeaderRow(rows);
    setSheetIndex(si);
    setDetection(det);
    setHeaderRow(det.index);
    setMapping(suggestFor(table, si, det.index));
    setTouched(new Set());
    setExcludeRows([]);
    setDecisions({});
    dateInfo.current = null;
  };

  const onFile = async (file: File) => {
    setFileError(null);
    if (file.size > MAX_IMPORT_BYTES) {
      setFileError(`“${file.name}” is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB.`);
      return;
    }
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const table = readTable(bytes, file.name);
      setSource({ table, size: file.size });
      setChoices(DEFAULT_CHOICES);
      setResult(null);
      resetFrom(table, pickSheet(table));
      setReached(2);
      go(2);
    } catch (e) {
      setFileError(e instanceof ImportError ? e.message : `“${file.name}” could not be read (${e instanceof Error ? e.message : String(e)}).`);
    } finally {
      setReading(false);
    }
  };

  const onSheet = (i: number) => {
    if (!source) return;
    resetFrom(source.table, i);
    setReached(2);
  };

  const onHeader = (row: number) => {
    if (!source || row === headerRow) return;
    setHeaderRow(row);
    setMapping(suggestFor(source.table, sheetIndex, row));
    setTouched(new Set());
    setExcludeRows([]);
    setReached(2);
  };

  const onMap = (column: number, target: MappingTarget) => {
    setMapping((m) => m.map((x) => (x.column === column ? { ...x, target } : x)));
    setTouched((s) => new Set(s).add(column));
  };

  const planState = useMemo((): { plan: ImportPlan | null; error: string | null } => {
    if (!source || step < 4 || step > 5) return { plan: null, error: null };
    try {
      const plan = buildImportPlan(source.table, mapping, db, {
        today,
        sheet: sheetIndex,
        headerRowIndex: headerRow,
        defaultDealType: choices.defaultDealType,
        defaultCurrency: choices.defaultCurrency,
        dayMonthOrder: choices.dayMonthOrder,
        keepIgnoredColumnsInNotes: choices.keepIgnored,
        companyDecisions: decisions,
        excludeRows,
      });
      return { plan, error: null };
    } catch (e) {
      return { plan: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [source, step, mapping, db, today, sheetIndex, headerRow, choices, decisions, excludeRows]);
  const plan = planState.plan;
  // Ambiguous dates are only visible while no date order is chosen: remember how many there were.
  if (plan && !plan.dateOrder.chosen && (dateInfo.current?.count ?? 0) !== plan.dateOrder.ambiguous) dateInfo.current = plan.dateOrder.ambiguous ? { count: plan.dateOrder.ambiguous, example: ambiguousDateExample(plan) } : null;
  const dates = plan && dateInfo.current ? { ambiguous: dateInfo.current.count, example: dateInfo.current.example, dmy: plan.dateOrder.dmy, mdy: plan.dateOrder.mdy } : null;

  const runImport = () => {
    if (!plan || importing) return;
    setImporting(true);
    try {
      const res = applyImportPlan(store, plan, { today });
      setResult({ result: res, notImported: notImportedCount(plan) });
      setReached(6);
      go(6);
      toast(t(`${res.counts.deals} deal(s) imported.`, `${res.counts.deals} affaire(s) importée(s).`), 'ok');
    } catch (e) {
      toast(`${t('Nothing was imported: ', 'Rien n’a été importé : ')}${importText(e instanceof Error ? e.message : String(e), lang)}`, 'alert');
    } finally {
      setImporting(false);
    }
  };

  const restart = () => {
    setSource(null);
    setResult(null);
    setFileError(null);
    setMapping([]);
    setDetection(null);
    setChoices(DEFAULT_CHOICES);
    setExcludeRows([]);
    setDecisions({});
    dateInfo.current = null;
    setReached(1);
    go(1);
  };

  const sheet = source?.table.sheets[sheetIndex];

  return (
    <div className="mx-auto flex w-full max-w-[64rem] flex-col">
      <PageHeader
        title={t('Import a spreadsheet', 'Importer un tableur')}
        subtitle={t(
          'Bring in the deals you follow in Excel or a CSV file. The file is read in this browser and never modified.',
          'Reprenez les affaires que vous suivez dans Excel ou un fichier CSV. Le fichier est lu dans ce navigateur et n’est jamais modifié.',
        )}
      />

      {workspace === 'demo' && step < 6 ? (
        <div className="mb-6">
          <Notice
            tone="wait"
            title={t('You are in the demonstration', 'Vous êtes dans la démonstration')}
            action={
              <Button size="sm" variant="secondary" onClick={() => switchWorkspace('local')}>
                {t('Switch to my workspace', 'Passer à mon espace')}
              </Button>
            }
          >
            {t('Imported deals would go into the demonstration, among the fictional data. To import your real deals, switch to your own workspace first.', 'Les affaires importées iraient dans l’espace de démonstration, parmi les données fictives. Pour importer vos vraies affaires, passez d’abord à votre espace.')}
          </Notice>
        </div>
      ) : null}

      <div className="mb-8">
        <Stepper step={step} reached={reached} locked={step === 6} onGo={go} />
      </div>

      {step === 1 ? <FileStep current={source ? { name: source.table.filename, size: source.size, sheets: source.table.sheets.length } : null} busy={reading} error={fileError} onFile={(f) => void onFile(f)} onNext={() => go(2)} /> : null}

      {step === 2 && source ? <SheetStep table={source.table} sheetIndex={sheetIndex} headerRow={headerRow} detection={detection} onSheet={onSheet} onHeader={onHeader} onBack={() => go(1)} onNext={() => go(3)} /> : null}

      {step === 3 && source && sheet ? <MappingStep rows={sheet.rows} headerRow={headerRow} mapping={mapping} touched={touched} onChange={onMap} onBack={() => go(2)} onNext={() => go(4)} /> : null}

      {step === 4 && source ? <OptionsStep choices={choices} onChange={(p) => setChoices((c) => ({ ...c, ...p }))} dates={dates} onBack={() => go(3)} onNext={() => go(5)} /> : null}

      {step === 5 && source ? (
        plan ? (
          <PreviewStep
            plan={plan}
            excludeRows={excludeRows}
            onToggleRow={(n, include) => setExcludeRows((rows) => (include ? rows.filter((x) => x !== n) : [...new Set([...rows, n])]))}
            decisions={decisions}
            onDecide={(key, d) =>
              setDecisions((all) => {
                const next = { ...all };
                if (d) next[key] = d;
                else delete next[key];
                return next;
              })
            }
            busy={importing}
            onBack={() => go(4)}
            onImport={runImport}
          />
        ) : (
          <Notice tone="alert" title={t('The preview could not be made', 'L’aperçu n’a pas pu être préparé')} action={<Button size="sm" onClick={() => go(3)}>{t('Back to the columns', 'Revenir aux colonnes')}</Button>}>
            {importText(planState.error, lang)}
          </Notice>
        )
      ) : null}

      {step === 6 && result && source ? <ResultStep result={result.result} notImported={result.notImported} filename={source.table.filename} onAnother={restart} /> : null}
    </div>
  );
}
