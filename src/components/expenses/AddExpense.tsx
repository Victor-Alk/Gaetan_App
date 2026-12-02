'use client';
/**
 * "Ajouter une dépense": drop the bill (PDF or photo) or photograph it on the phone. The file is
 * kept in this browser under its SHA-256, its text is read by ordinary code and the form opens
 * prefilled. A plain form is one click away for an expense without a receipt.
 */
import { Camera, FileUp, Loader2, PenLine, ReceiptText } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useToast } from '@/components/ui/overlay';
import { Button, cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { prepareReceipt, RECEIPT_ACCEPT, receiptError, type ReceiptFile } from './common';

function usePhone(): boolean {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(max-width: 639px), (pointer: coarse)');
    setMatch(m.matches);
    const h = (e: MediaQueryListEvent) => setMatch(e.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return match;
}

export function AddExpense({ onReceipt, onManual }: { onReceipt: (r: ReceiptFile) => void; onManual: () => void }) {
  const { t, lang } = useT();
  const { workspace, settings } = useWorkspace();
  const toast = useToast();
  const phone = usePhone();
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const take = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (files.length > 1) toast(t('One receipt at a time: the first file is read.', 'Un justificatif à la fois : le premier fichier est lu.'), 'info');
    setBusy(true);
    try {
      const r = await prepareReceipt(f, workspace, settings.expenses.claim_currency);
      if (!r.stored) toast(t('The receipt could not be stored in this browser (storage full or blocked).', 'Le justificatif n’a pas pu être enregistré dans ce navigateur (stockage plein ou bloqué).'), 'wait');
      onReceipt(r);
    } catch (e) {
      toast(receiptError(e instanceof Error ? e.message : String(e), lang), 'alert');
    } finally {
      setBusy(false);
    }
  };
  const fromInput = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = '';
    void take(files);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void take([...e.dataTransfer.files]);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={onDrop}
      className={cx('flex flex-col gap-4 rounded-[var(--radius-card)] border-[1.5px] border-dashed px-5 py-5 transition-colors sm:flex-row sm:items-center sm:gap-5 sm:px-6', drag ? 'border-accent bg-accent-soft/70' : 'border-line-strong bg-surface')}
    >
      <span aria-hidden className={cx('hidden size-12 shrink-0 items-center justify-center rounded-full transition-colors sm:inline-flex', drag ? 'bg-accent text-on-solid' : 'bg-accent-soft text-accent')}>
        {busy ? <Loader2 size={22} className="animate-spin" /> : <ReceiptText size={22} strokeWidth={1.8} />}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-heading font-medium tracking-[-0.01em] text-ink">{drag ? t('Let go to read the receipt', 'Relâchez pour lire le justificatif') : t('Add an expense', 'Ajouter une dépense')}</h2>
        <p className="mt-0.5 text-[13.5px] text-muted">
          {busy
            ? t('Reading the receipt…', 'Lecture du justificatif…')
            : t('Drop the bill or the receipt (PDF or photo). TradeDesk reads the amount, the date and the currency; you check them.', 'Déposez la facture ou le reçu (PDF ou photo). TradeDesk lit le montant, la date et la devise ; vous vérifiez.')}
        </p>
      </div>
      <div className={cx('flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end', busy && 'opacity-60')}>
        {phone ? (
          <Button variant="primary" className="h-11 sm:h-10" icon={<Camera size={17} />} disabled={busy} onClick={() => cameraRef.current?.click()}>
            {t('Take a photo', 'Prendre une photo')}
          </Button>
        ) : null}
        <Button variant={phone ? 'secondary' : 'primary'} className={phone ? 'h-11 sm:h-10' : undefined} icon={<FileUp size={16} />} disabled={busy} onClick={() => fileRef.current?.click()}>
          {t('Choose a file', 'Choisir un fichier')}
        </Button>
        <Button variant="ghost" className={phone ? 'h-11 sm:h-10' : undefined} icon={<PenLine size={15} />} disabled={busy} onClick={onManual}>
          {t('Without a receipt', 'Sans justificatif')}
        </Button>
      </div>
      <input ref={fileRef} type="file" accept={RECEIPT_ACCEPT} className="hidden" aria-label={t('Choose a receipt', 'Choisir un justificatif')} onChange={(e) => fromInput(e.target)} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" aria-label={t('Take a photo of the receipt', 'Photographier le justificatif')} onChange={(e) => fromInput(e.target)} />
    </div>
  );
}
