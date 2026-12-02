'use client';
/** Step 1: choose the spreadsheet. The file is only read, in this browser. */
import { FileSpreadsheet, FileUp, Loader2 } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { Button, Notice, cx } from '@/components/ui/ui';
import { fmtBytes } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { importText } from './translate';
import { StepNav } from './parts';

export const IMPORT_ACCEPT = '.xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/tab-separated-values';

export function FileStep({ current, busy, error, onFile, onNext }: { current: { name: string; size: number; sheets: number } | null; busy: boolean; error: string | null; onFile: (f: File) => void; onNext: () => void }) {
  const { t, lang } = useT();
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) onFile(f);
  };
  return (
    <div className="flex flex-col gap-6">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
        }}
        onDrop={onDrop}
        className={cx(
          'flex flex-col items-center rounded-[16px] border-[1.5px] border-dashed px-5 pb-8 pt-9 text-center transition-colors sm:px-10 sm:pb-10 sm:pt-11',
          drag ? 'border-accent bg-accent-soft/70' : 'border-line-strong bg-surface',
        )}
      >
        <span className={cx('mb-5 inline-flex size-14 items-center justify-center rounded-full transition-colors', drag ? 'bg-accent text-on-solid' : 'bg-accent-soft text-accent')}>
          {busy ? <Loader2 size={24} className="animate-spin" /> : <FileSpreadsheet size={24} strokeWidth={1.8} />}
        </span>
        <h2 className="max-w-[32ch] text-[19px] font-semibold leading-snug tracking-[-0.01em] text-ink sm:text-title">
          {drag ? t('Let go to read the file', 'Relâchez pour lire le fichier') : t('Drop your deal-tracking spreadsheet', 'Déposez votre tableur de suivi des affaires')}
        </h2>
        <p className="mt-2 max-w-[56ch] text-[15px] text-muted">
          {t(
            'TradeDesk reads it in this browser and shows you what it understood. Nothing is saved before you confirm, and your file is never modified.',
            'TradeDesk le lit dans ce navigateur et vous montre ce qu’il a compris. Rien n’est enregistré avant votre accord, et votre fichier n’est jamais modifié.',
          )}
        </p>
        <Button variant="primary" className="mt-6 h-11 sm:h-10" icon={<FileUp size={16} />} disabled={busy} onClick={() => input.current?.click()}>
          {current ? t('Choose another file', 'Choisir un autre fichier') : t('Choose a file', 'Choisir un fichier')}
        </Button>
        <p className="mt-4 text-[13.5px] text-muted">{t('Excel (.xlsx) or CSV, up to 25 MB', 'Excel (.xlsx) ou CSV, 25 Mo maximum')}</p>
        <input
          ref={input}
          type="file"
          accept={IMPORT_ACCEPT}
          className="hidden"
          aria-label={t('Spreadsheet to import', 'Tableur à importer')}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) onFile(f);
          }}
        />
      </div>

      {error ? (
        <Notice tone="alert" title={t('This file cannot be imported', 'Ce fichier ne peut pas être importé')}>
          {importText(error, lang)}
        </Notice>
      ) : null}

      {current ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 px-1">
            <FileSpreadsheet size={18} className="shrink-0 text-accent" />
            <div className="min-w-0">
              <div className="break-all text-[15px] font-medium text-ink">{current.name}</div>
              <div className="text-[13.5px] text-muted">
                {fmtBytes(current.size)}, {t(`${current.sheets} sheet(s)`, `${current.sheets} feuille(s)`)}
              </div>
            </div>
          </div>
          <StepNav onNext={onNext} />
        </div>
      ) : (
        <ul className="grid gap-x-8 gap-y-3 px-1 text-[14.5px] text-ink-2 sm:grid-cols-3">
          <li>
            <div className="font-medium text-ink">{t('You check every column', 'Vous vérifiez chaque colonne')}</div>
            <div className="text-[14px] text-muted">{t('TradeDesk suggests where each one goes and says why.', 'TradeDesk propose où va chacune et dit pourquoi.')}</div>
          </li>
          <li>
            <div className="font-medium text-ink">{t('Nothing is guessed', 'Rien n’est deviné')}</div>
            <div className="text-[14px] text-muted">{t('An unclear value is left empty and kept in the deal notes.', 'Une valeur douteuse est laissée vide et gardée dans les notes de l’affaire.')}</div>
          </li>
          <li>
            <div className="font-medium text-ink">{t('You decide at the end', 'Vous décidez à la fin')}</div>
            <div className="text-[14px] text-muted">{t('A preview lists every deal and company before anything is saved.', 'Un aperçu liste chaque affaire et société avant tout enregistrement.')}</div>
          </li>
        </ul>
      )}
    </div>
  );
}
