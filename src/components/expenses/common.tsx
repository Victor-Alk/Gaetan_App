'use client';
/**
 * Small pieces shared by the two Frais screens: category icons, status badges, the stored receipt
 * (open it, prepare it from a dropped file), AI availability and the notes of the receipt reading
 * in French.
 */
import { BedDouble, CarTaxiFront, FlaskConical, Fuel, Paperclip, PenLine, Plane, Receipt, Smartphone, Stamp, UtensilsCrossed, Wine, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { translateError } from '@/components/documents/translate';
import { useGoogle } from '@/components/google/GoogleProvider';
import { useToast } from '@/components/ui/overlay';
import { Badge, cx, type Tone } from '@/components/ui/ui';
import { aiAvailability, type AiAvailability, type AiRunContext } from '@/lib/ai/client';
import { aiSessionSnapshot, subscribeAiSession } from '@/lib/ai/session';
import { ClaimStatus, ExpenseCategory, ExpenseStatus, label, type ExpenseCategory as Category } from '@/lib/domain/enums';
import type { Expense, ExpenseClaim } from '@/lib/domain/schemas';
import { readReceipt, type ReceiptReading } from '@/lib/engine/expenses';
import { useT } from '@/lib/i18n';
import type { Ops } from '@/lib/ops';
import { detectFileKind, extractText, mimeOf, type FileKind } from '@/lib/pipeline/extractText';
import { readPdfInBrowser } from '@/lib/pipeline/pdfText';
import { loadReceipt, type ReceiptBytes } from '@/lib/receipts';
import { putFile, sha256Hex, type WorkspaceKind } from '@/lib/store/persistence';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

// ---------------------------------------------------------------- categories

const CATEGORY_ICON: Record<Category, LucideIcon> = {
  travel: Plane,
  lodging: BedDouble,
  meals: UtensilsCrossed,
  local_transport: CarTaxiFront,
  fuel: Fuel,
  telecom: Smartphone,
  samples: FlaskConical,
  fees: Stamp,
  entertainment: Wine,
  office: PenLine,
  other: Receipt,
};

export function CategoryIcon({ category, size = 'md' }: { category: Category | null; size?: 'sm' | 'md' }) {
  const { lang } = useT();
  const Icon = category ? CATEGORY_ICON[category] : Receipt;
  return (
    <span title={category ? label(ExpenseCategory, category, lang) : undefined} aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-[10px] bg-sunken text-ink-2 ring-1 ring-inset ring-line', size === 'sm' ? 'size-7' : 'size-9')}>
      <Icon size={size === 'sm' ? 14 : 17} strokeWidth={1.7} />
    </span>
  );
}

export const categoryOptions = (lang: 'en' | 'fr') => ExpenseCategory.values.map((v) => ({ value: v, label: label(ExpenseCategory, v, lang) }));

// ---------------------------------------------------------------- statuses

export function expenseTone(x: Expense, claim: ExpenseClaim | null | undefined): Tone {
  if (x.status === 'to_claim') return claim ? 'info' : 'wait';
  if (x.status === 'claimed') return 'info';
  if (x.status === 'reimbursed') return 'ok';
  if (x.status === 'partly_reimbursed') return 'ok';
  if (x.status === 'rejected') return 'alert';
  return 'na';
}

export function ExpenseStatusBadge({ expense, claim }: { expense: Expense; claim: ExpenseClaim | null | undefined }) {
  const { t, lang } = useT();
  if (expense.status === 'to_claim' && claim) return <Badge tone="info">{t(`In ${claim.claim_reference}`, `Dans ${claim.claim_reference}`)}</Badge>;
  return <Badge tone={expenseTone(expense, claim)}>{label(ExpenseStatus, expense.status, lang)}</Badge>;
}

export function claimTone(c: ExpenseClaim): Tone {
  if (c.status === 'draft') return 'info';
  if (c.status === 'sent') return 'wait';
  if (c.status === 'reimbursed') return 'ok';
  if (c.status === 'partly_reimbursed') return 'wait';
  return 'alert';
}

export function ClaimStatusBadge({ claim, tone }: { claim: ExpenseClaim; tone: Tone }) {
  const { t, lang } = useT();
  const text = claim.status === 'sent' ? t('Awaiting reimbursement', 'En attente du remboursement') : label(ClaimStatus, claim.status, lang);
  return <Badge tone={tone}>{text}</Badge>;
}

// ---------------------------------------------------------------- receipts

type ReceiptRef = Pick<Expense, 'receipt_id' | 'receipt_drive_id' | 'receipt_filename'>;

/** The receipt's file: from this browser, or from his Drive (lib/receipts.ts). Throws when Drive does not answer. */
export function useLoadReceipt(): (x: ReceiptRef) => Promise<ReceiptBytes | null> {
  const { workspace } = useWorkspace();
  const { client } = useGoogle();
  return useCallback((x) => loadReceipt(x, client, { workspace }), [client, workspace]);
}

const driveViewUrl = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;

/** Opens the receipt in a new tab: the file itself, or its page in his Drive when TradeDesk cannot fetch it. */
export function useOpenReceipt() {
  const toast = useToast();
  const { t } = useT();
  const load = useLoadReceipt();
  return useCallback(
    async (x: ReceiptRef) => {
      // Open the tab first, inside the click, so pop-up blockers let it through.
      const win = window.open('', '_blank');
      const go = (url: string) => {
        if (win) win.location.href = url;
        else window.location.href = url;
      };
      const f = await load(x).catch(() => null);
      if (f) {
        const url = URL.createObjectURL(new Blob([f.bytes.slice()], { type: f.type }));
        go(url);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else if (x.receipt_drive_id) go(driveViewUrl(x.receipt_drive_id));
      else {
        win?.close();
        toast(
          t(
            'This receipt is on the device where you added it. Open TradeDesk there with Google connected: it will be copied to your Drive.',
            'Ce justificatif est sur l’appareil où vous l’avez ajouté. Ouvrez-y TradeDesk avec Google connecté : il sera copié dans votre Drive.',
          ),
          'wait',
        );
      }
    },
    [load, toast, t],
  );
}

/** A receipt link on an expense row: opens the file, or names one that was never stored. */
export function ReceiptLink({ expense }: { expense: Expense }) {
  const { t } = useT();
  const open = useOpenReceipt();
  if (expense.receipt_id)
    return (
      <button type="button" onClick={() => void open(expense)} className="inline-flex max-w-full items-center gap-1 text-accent hover:underline" title={expense.receipt_filename ?? undefined}>
        <Paperclip size={12.5} className="shrink-0" />
        <span className="truncate">{t('Receipt', 'Justificatif')}</span>
      </button>
    );
  if (expense.receipt_drive_id)
    return (
      <a href={driveViewUrl(expense.receipt_drive_id)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
        <Paperclip size={12.5} className="shrink-0" />
        {t('Receipt (Drive)', 'Justificatif (Drive)')}
      </a>
    );
  if (expense.receipt_filename)
    return (
      <span className="inline-flex max-w-full items-center gap-1 text-muted" title={t('The file was not stored.', 'Le fichier n’a pas été enregistré.')}>
        <Paperclip size={12.5} className="shrink-0" />
        <span className="truncate">{expense.receipt_filename}</span>
      </span>
    );
  return null;
}

export const RECEIPT_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

export type ReceiptFile = {
  hash: string;
  name: string;
  type: string;
  kind: FileKind;
  bytes: Uint8Array;
  /** Text read from the file (PDFs with text; empty for photos and scans). */
  text: string;
  pageCount: number | null;
  /** Kept in this browser (IndexedDB). */
  stored: boolean;
  reading: ReceiptReading | null;
};

export class ReceiptError extends Error {}

/** Checks the file, keeps it in this browser under its SHA-256, reads its text and the receipt. */
export async function prepareReceipt(file: File, workspace: WorkspaceKind, defaultCurrency: string | null): Promise<ReceiptFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectFileKind(file.name, file.type, bytes.subarray(0, 8), bytes.length);
  if (kind !== 'pdf' && kind !== 'jpeg' && kind !== 'png') throw new ReceiptError(`“${file.name}” is not a PDF or a photo (JPEG, PNG).`);
  const hash = await sha256Hex(bytes.slice().buffer);
  const type = file.type || mimeOf(kind);
  const stored = await putFile({ hash, name: file.name, type, size: bytes.length, data: new Blob([bytes.slice()], { type }), workspace, addedAt: new Date().toISOString() });
  let text = '';
  let pageCount: number | null = kind === 'pdf' ? null : 1;
  if (kind === 'pdf') {
    const r = await extractText('pdf', bytes, readPdfInBrowser);
    text = r.text.pages.join('\n');
    pageCount = r.text.pageCount;
  }
  const reading = text.replace(/\s+/g, '').length >= 10 ? readReceipt(text, { dayFirst: true, defaultCurrency }) : null;
  return { hash, name: file.name, type, kind, bytes, text, pageCount, stored, reading };
}

/** Photos are shrunk before they go to Claude (it does not read finer than ~1,600 px anyway). */
export async function photoForAi(bytes: Uint8Array, type: string): Promise<{ bytes: Uint8Array; mediaType: 'image/jpeg' | 'image/png' }> {
  const mediaType = type === 'image/png' ? 'image/png' : 'image/jpeg';
  try {
    const bmp = await createImageBitmap(new Blob([bytes.slice()], { type }));
    const max = 1600;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && bytes.length < 3.5 * 1024 * 1024) return { bytes, mediaType };
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) return { bytes, mediaType };
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mediaType: 'image/jpeg' };
  } catch {
    return { bytes, mediaType };
  }
}

// ---------------------------------------------------------------- AI

/** Whether "Lire avec Claude" can run now, and the context to run it (fresh ops each call). */
export function useReceiptAi(): { availability: AiAvailability; ctx: () => AiRunContext } {
  const { settings, ops, today, updateOps } = useWorkspace();
  // Re-render when the key or the consent of this session changes.
  useSyncExternalStore(subscribeAiSession, aiSessionSnapshot, aiSessionSnapshot);
  const opsRef = useRef<Ops>(ops);
  useEffect(() => {
    opsRef.current = ops;
  }, [ops]);
  const availability = aiAvailability(settings, ops, today);
  const ctx = useCallback(
    (): AiRunContext => ({
      settings,
      today,
      ops: () => opsRef.current,
      updateOps: (fn) => {
        opsRef.current = fn(opsRef.current);
        updateOps(fn);
      },
      simulateOutage: opsRef.current.simulateOutage.anthropic,
    }),
    [settings, today, updateOps],
  );
  return { availability, ctx };
}

// ---------------------------------------------------------------- French notes of the reading

const NOTE_FR: [RegExp, string][] = [
  [/^first line of the receipt$/, 'première ligne du reçu'],
  [/^read as day\/month\/year: check it$/, 'lu jour/mois/année : à vérifier'],
  [/^read as day\/month\/year \(day above 12\)$/, 'lu jour/mois/année (jour supérieur à 12)'],
  [/^read as month\/day\/year \(day above 12\)$/, 'lu mois/jour/année (jour supérieur à 12)'],
  [/^several currencies on the receipt: the most frequent one was taken$/, 'plusieurs devises sur le reçu : la plus fréquente a été retenue'],
  [/^the word “(.+)”$/, 'le mot « $1 »'],
  [/^No currency written on the receipt\.$/, 'Aucune devise écrite sur le reçu.'],
  [/^No total found on the receipt\.$/, 'Aucun total trouvé sur le reçu.'],
  [/^The date (.+) was read as day\/month\/year\.$/, 'La date $1 a été lue jour/mois/année.'],
  [/^The date (.+) could be read two ways: enter it yourself\.$/, 'La date $1 peut se lire de deux façons : saisissez-la vous-même.'],
  [/^The date “(.+)” is not a valid YYYY-MM-DD date and was left out\.$/, 'La date « $1 » n’est pas une date valable : elle n’a pas été reprise.'],
  [/^The currency “(.+)” is not an ISO code and was left out\.$/, 'La devise « $1 » n’est pas un code ISO : elle n’a pas été reprise.'],
  [/^The total read was not a positive amount and was left out\.$/, 'Le total lu n’était pas un montant positif : il n’a pas été repris.'],
  [/^The VAT read is not below the total and was left out\.$/, 'La TVA lue n’est pas inférieure au total : elle n’a pas été reprise.'],
];

const ERROR_FR: [RegExp, string][] = [
  [/^“(.+)” is not a PDF or a photo \(JPEG, PNG\)\.$/, '« $1 » n’est ni un PDF ni une photo (JPEG, PNG).'],
  [/^No API key in this session$/, 'Aucune clé API dans cette session.'],
  [/^Sending documents to Anthropic is not allowed in this session$/, 'L’envoi des documents à Anthropic n’est pas autorisé dans cette session.'],
  [/^Nothing to read: no file and no text$/, 'Rien à lire : ni fichier ni texte.'],
  [/^Monthly AI budget reached \(USD ([\d.]+) of ([\d.]+)\)\..*$/, 'Budget IA du mois atteint (USD $1 sur $2). Augmentez-le dans Paramètres → IA, ou remplissez le formulaire à la main.'],
  [/^The AI service is busy.*$/, 'Le service IA est saturé. Réessayez dans une minute.'],
  [/^No connection to the AI service\..*$/, 'Pas de connexion au service IA. Réessayez une fois en ligne.'],
  [/^The AI service is temporarily unavailable\..*$/, 'Le service IA est temporairement indisponible. Réessayez plus tard.'],
  [/^The AI service declined to read this receipt\..*$/, 'Le service IA a refusé de lire ce justificatif. Remplissez le formulaire à la main.'],
  [/^The AI answer was cut short\..*$/, 'La réponse de l’IA a été coupée. Remplissez le formulaire à la main.'],
  [/^The AI answer did not match the expected structure\..*$/, 'La réponse de l’IA n’a pas la forme attendue. Remplissez le formulaire à la main.'],
  [/^The AI answer could not be read.*$/, 'La réponse de l’IA est illisible. Remplissez le formulaire à la main.'],
  [/^The AI service could not process this receipt \((.*)\)\.$/, 'Le service IA n’a pas pu traiter ce justificatif ($1).'],
  [/^This photo is too large to send to the AI service.*$/, 'Cette photo est trop lourde pour le service IA (5 Mo au plus).'],
  [/^This PDF is too large to send to the AI service\.$/, 'Ce PDF est trop lourd pour le service IA.'],
  [/^The AI model “(.+)” is not available\..*$/, 'Le modèle IA « $1 » n’est pas disponible. Choisissez-en un autre dans Paramètres → IA.'],
  [/^This API key is not allowed to use the AI model\..*$/, 'Cette clé API n’a pas accès au modèle IA. Vérifiez votre compte Anthropic.'],
  [/^The AI service returned an error \((\d+)\)\.$/, 'Le service IA a renvoyé une erreur ($1).'],
];

/** French for the messages of the receipt reading (falls back to the document pipeline's list). */
export function receiptError(text: string, lang: 'en' | 'fr'): string {
  if (lang === 'en') return text;
  for (const [re, fr] of ERROR_FR) if (re.test(text)) return text.replace(re, fr);
  return translateError(text, lang);
}

export function readingNote(text: string | null, lang: 'en' | 'fr'): string | null {
  if (!text || lang === 'en') return text;
  for (const [re, fr] of NOTE_FR) if (re.test(text)) return text.replace(re, fr);
  return text;
}

/** Month heading: "Novembre 2026". */
export function monthLabel(ym: string, lang: 'en' | 'fr'): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return lang === 'fr' ? 'Sans date' : 'No date';
  const s = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}
