'use client';
/**
 * Shows the original file of a document: PDF pages (pdf.js canvas) with page navigation and zoom,
 * images, e-mails and text. Download and "Open in Google Drive" when a Drive link exists.
 * Records without a file show a clear note.
 */
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileX2, Loader2, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, cx } from '@/components/ui/ui';
import type { TradeDocument } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { detectFileKind, extractText, PipelineError, type FileKind } from '@/lib/pipeline/extractText';
import { loadPdfJs, pdfErrorMessage, readPdfInBrowser } from '@/lib/pipeline/pdfText';
import { loadOriginal, type OriginalFile } from '@/lib/pipeline/originals';

export type DocumentViewerProps = {
  document: TradeDocument;
  height?: number | string;
};

type Loaded =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'error'; message: string }
  | { state: 'ready'; file: OriginalFile; kind: FileKind; url: string };

function useOriginal(doc: TradeDocument): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const key = `${doc.document_id}|${doc.file_hash ?? ''}|${doc.drive_file_url ?? ''}`;
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setLoaded({ state: 'loading' });
    loadOriginal(doc)
      .then((file) => {
        if (!alive) return;
        if (!file) return setLoaded({ state: 'none' });
        let kind: FileKind;
        try {
          kind = doc.mime_type === 'text/plain' ? 'text' : detectFileKind(file.name || doc.original_filename || 'file', file.type, file.bytes.subarray(0, 8), file.bytes.length);
        } catch (e) {
          return setLoaded({ state: 'error', message: e instanceof Error ? e.message : String(e) });
        }
        url = URL.createObjectURL(new Blob([file.bytes.slice()], { type: file.type || 'application/octet-stream' }));
        setLoaded({ state: 'ready', file, kind, url });
      })
      .catch((e) => alive && setLoaded({ state: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return loaded;
}

function driveLink(doc: TradeDocument): string | null {
  return doc.drive_file_url && /^https?:\/\//i.test(doc.drive_file_url) ? doc.drive_file_url : null;
}

export function DocumentViewer({ document: doc, height = 480 }: DocumentViewerProps) {
  const { t } = useT();
  const loaded = useOriginal(doc);
  const drive = driveLink(doc);

  const toolbarExtras = (
    <>
      {loaded.state === 'ready' ? (
        <a href={loaded.url} download={doc.original_filename ?? loaded.file.name ?? 'document'} className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium text-ink-2 hover:bg-surface/80" title={t('Download the original', 'Télécharger l’original')}>
          <Download size={14} />
          <span className="hidden sm:inline">{t('Download', 'Télécharger')}</span>
        </a>
      ) : null}
      {drive ? (
        <a href={drive} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium text-accent hover:bg-accent-soft">
          <ExternalLink size={14} />
          {t('Open in Google Drive', 'Ouvrir dans Google Drive')}
        </a>
      ) : null}
    </>
  );

  return (
    <div className="flex flex-col overflow-hidden rounded-[var(--radius-card)] bg-sunken" style={{ height }}>
      {loaded.state === 'loading' ? (
        <Centered>
          <Loader2 size={18} className="animate-spin" />
          {t('Loading the document…', 'Chargement du document…')}
        </Centered>
      ) : loaded.state === 'none' ? (
        <Centered>
          <FileX2 size={22} />
          <span className="font-medium text-ink-2">{drive ? t('The file is in Google Drive', 'Le fichier est dans Google Drive') : t('Demonstration record: no file attached', 'Enregistrement de démonstration : aucun fichier joint')}</span>
          {drive ? toolbarExtras : <span className="max-w-xs text-[12px]">{t('Only the details recorded in TradeDesk are available.', 'Seules les informations enregistrées dans TradeDesk sont disponibles.')}</span>}
        </Centered>
      ) : loaded.state === 'error' ? (
        <Centered>
          <FileX2 size={22} />
          <span className="max-w-sm">{loaded.message}</span>
        </Centered>
      ) : loaded.kind === 'pdf' ? (
        <PdfView bytes={loaded.file.bytes} extras={toolbarExtras} />
      ) : loaded.kind === 'jpeg' || loaded.kind === 'png' ? (
        <>
          <Toolbar>{toolbarExtras}</Toolbar>
          <div className="scroll-thin flex-1 overflow-auto px-4 pb-4 pt-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={loaded.url} alt={doc.original_filename ?? t('Document image', 'Image du document')} className="mx-auto max-w-full rounded-[3px] shadow-[0_1px_3px_rgba(19,38,42,0.12),0_8px_24px_rgba(19,38,42,0.06)]" />
          </div>
        </>
      ) : (
        <TextView file={loaded.file} kind={loaded.kind} extras={toolbarExtras} />
      )}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-muted">{children}</div>;
}

function Toolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 text-muted">{children}</div>;
}

function TextView({ file, kind, extras }: { file: OriginalFile; kind: FileKind; extras: ReactNode }) {
  const { t } = useT();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    extractText(kind, file.bytes, readPdfInBrowser)
      .then(({ text: x, attachments }) => {
        if (!alive) return;
        const att = attachments.length ? `\n\n— ${attachments.length} ${attachments.length > 1 ? 'attachments' : 'attachment'}: ${attachments.map((a) => a.filename).join(', ')}` : '';
        setText(x.pages.join('\n\n') + att);
      })
      .catch((e) => alive && setError(e instanceof PipelineError || e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [file, kind]);
  return (
    <>
      <Toolbar>
        <span className="px-2 text-[12.5px] text-muted">{kind === 'eml' ? t('E-mail', 'E-mail') : kind === 'text' ? t('Text', 'Texte') : kind.toUpperCase()}</span>
        <span className="ml-auto" />
        {extras}
      </Toolbar>
      <div className="scroll-thin mx-3 mb-3 flex-1 overflow-auto rounded-[8px] bg-surface p-5 shadow-[0_1px_3px_rgba(19,38,42,0.08)]">
        {error ? <p className="text-[13px] text-alert">{error}</p> : text === null ? <p className="text-[13px] text-muted">{t('Reading…', 'Lecture…')}</p> : <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-ink">{text}</pre>}
      </div>
    </>
  );
}

function PdfView({ bytes, extras }: { bytes: Uint8Array; extras: ReactNode }) {
  const { t } = useT();
  type PdfDoc = Awaited<ReturnType<Awaited<ReturnType<typeof loadPdfJs>>['getDocument']>['promise']>;
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let destroy: (() => void) | null = null;
    setPdf(null);
    setError(null);
    setPage(1);
    loadPdfJs()
      .then((pdfjs) => {
        const task = pdfjs.getDocument({ data: bytes.slice() });
        destroy = () => void task.destroy();
        return task.promise;
      })
      .then((d) => alive && setPdf(d))
      .catch((e) => alive && setError(pdfErrorMessage(e).message));
    return () => {
      alive = false;
      destroy?.();
    };
  }, [bytes]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || !canvasRef.current || !width) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    pdf.getPage(page).then((p) => {
      if (cancelled || !canvasRef.current) return;
      const base = p.getViewport({ scale: 1 });
      const fit = Math.max(0.2, (width - 24) / base.width);
      const viewport = p.getViewport({ scale: fit * zoom });
      const ratio = window.devicePixelRatio || 1;
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      task = p.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
      task.promise.catch(() => undefined);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, zoom, width]);

  const pages = pdf?.numPages ?? 0;
  return (
    <>
      <Toolbar>
        <Button size="sm" variant="ghost" className="w-8 px-0 hover:bg-surface/80" aria-label={t('Previous page', 'Page précédente')} disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} icon={<ChevronLeft size={15} />} />
        <span className="min-w-[56px] text-center text-[12.5px] font-tabular text-ink-2">{pages ? `${page} / ${pages}` : '…'}</span>
        <Button size="sm" variant="ghost" className="w-8 px-0 hover:bg-surface/80" aria-label={t('Next page', 'Page suivante')} disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))} icon={<ChevronRight size={15} />} />
        <span className="mx-1 h-4 w-px bg-line-strong/60" />
        <Button size="sm" variant="ghost" className="w-8 px-0 hover:bg-surface/80" aria-label={t('Zoom out', 'Réduire')} disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))} icon={<ZoomOut size={15} />} />
        <span className="w-10 text-center text-[12px] font-tabular text-muted">{Math.round(zoom * 100)}%</span>
        <Button size="sm" variant="ghost" className="w-8 px-0 hover:bg-surface/80" aria-label={t('Zoom in', 'Agrandir')} disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))} icon={<ZoomIn size={15} />} />
        <Button size="sm" variant="ghost" className="w-8 px-0 hover:bg-surface/80" aria-label={t('Fit to width', 'Ajuster à la largeur')} onClick={() => setZoom(1)} icon={<Maximize2 size={14} />} />
        <span className="ml-auto" />
        {extras}
      </Toolbar>
      <div ref={boxRef} className={cx('scroll-thin flex-1 overflow-auto px-3 pb-3 pt-0.5', error && 'flex items-center justify-center')}>
        {error ? <p className="max-w-sm text-center text-[13px] text-alert">{error}</p> : <canvas ref={canvasRef} className="mx-auto block rounded-[3px] bg-white shadow-[0_1px_3px_rgba(19,38,42,0.12),0_8px_24px_rgba(19,38,42,0.06)]" />}
      </div>
    </>
  );
}
