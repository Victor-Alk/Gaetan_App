'use client';
/**
 * Briefing du jour: a readable, printable document generated from the records. Sections are
 * headings, urgent actions and follow-ups are numbered sequences, and an empty section says
 * "Rien à signaler" instead of inventing content. Copy puts the plain-text version on the
 * clipboard (for an e-mail or WhatsApp); Print uses the browser's print dialog.
 */
import { Copy, Printer } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { dayFacts, daySentence } from '@/components/dashboard/summary';
import { useToast } from '@/components/ui/overlay';
import { Button, cx, Dot, type Tone } from '@/components/ui/ui';
import type { Label } from '@/lib/domain/enums';
import { actionableTasks, briefingText, buildBriefing, longDate, NOTHING_TO_REPORT, type BriefingLine, type BriefingSection, type BriefingSectionKey, type BriefingTone } from '@/lib/engine/briefing';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

/** Section headings in sentence case (the engine's plain-text titles are in capitals). */
const HEADINGS: Record<BriefingSectionKey, Label> = {
  urgent: { en: 'Urgent actions', fr: 'Actions urgentes' },
  developments: { en: 'Recent developments', fr: 'Évolutions récentes' },
  deadlines: { en: 'Upcoming deadlines', fr: 'Échéances à venir' },
  missing_documents: { en: 'Missing documents', fr: 'Documents manquants' },
  awaiting_approval: { en: 'Awaiting customer approval', fr: "En attente d'approbation du client" },
  supplier_overdue: { en: 'Overdue supplier actions', fr: 'Actions fournisseurs en retard' },
  payments: { en: 'Outstanding payments', fr: 'Paiements en attente' },
  follow_ups: { en: "Today's follow-ups", fr: 'Relances du jour' },
};

const LINE_TONE: Record<BriefingTone, Tone> = { alert: 'alert', wait: 'wait', ok: 'ok', info: 'info', neutral: 'na' };

function LineText({ line }: { line: BriefingLine }) {
  const { l } = useT();
  return (
    <>
      {line.href ? (
        <Link href={line.href} className="text-ink decoration-line-strong underline-offset-[3px] hover:text-accent hover:underline print:no-underline">
          {l(line.text)}
        </Link>
      ) : (
        <span className="text-ink">{l(line.text)}</span>
      )}
      {line.details.map((d, k) => (
        <span key={k} className="mt-1 block text-[13.5px] leading-snug text-muted">
          {l(d)}
        </span>
      ))}
    </>
  );
}

function BriefingBlock({ s, id }: { s: BriefingSection; id: string }) {
  const { l } = useT();
  const urgent = s.key === 'urgent';
  return (
    <section aria-labelledby={id} className="mt-10 break-inside-avoid-page first:mt-0">
      <h2 id={id} className="flex items-baseline gap-2.5 text-[18px] font-semibold leading-snug tracking-[-0.01em] text-ink">
        {l(HEADINGS[s.key] ?? s.title)}
        {s.lines.length ? <span className={cx('font-tabular text-[14px] font-normal', urgent ? 'text-alert' : 'text-muted')}>{s.lines.length}</span> : null}
      </h2>
      {s.note ? <p className="mt-1 text-[13.5px] text-muted">{l(s.note)}</p> : null}
      {!s.lines.length ? (
        <p className="mt-3 text-[15px] text-muted">{l(NOTHING_TO_REPORT)}</p>
      ) : s.numbered ? (
        <ol className="mt-4 flex flex-col gap-4">
          {s.lines.map((line, j) => (
            <li key={j} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 text-[15px] leading-[1.55]">
              <span aria-hidden className={cx('mt-px inline-flex size-6 items-center justify-center rounded-full font-tabular text-[12px] font-semibold print:ring-1 print:ring-ink', urgent ? 'bg-alert-soft text-alert' : 'bg-sunken text-ink-2')}>
                {j + 1}
              </span>
              <span className="min-w-0">
                <LineText line={line} />
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {s.lines.map((line, j) => (
            <li key={j} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 text-[15px] leading-[1.55]">
              <span className="flex justify-center pt-[9px]">
                <Dot tone={LINE_TONE[line.tone]} />
              </span>
              <span className="min-w-0">
                <LineText line={line} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function BriefingPage() {
  const { index, views, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const toast = useToast();
  const briefing = useMemo(() => buildBriefing(index, settings, today, views), [index, settings, today, views]);
  const lead = useMemo(() => daySentence(dayFacts(index, settings, today, actionableTasks(index, today), briefing.activeDeals)), [index, settings, today, briefing.activeDeals]);
  const date = longDate(briefing.date, lang);
  const n = briefing.activeDeals;
  const a = briefing.attentionDeals;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(briefingText(briefing, lang));
      toast(t('Briefing copied as plain text', 'Briefing copié en texte simple'));
    } catch {
      toast(t('Could not copy. Select the text and copy it by hand.', 'Copie impossible. Sélectionnez le texte et copiez-le.'), 'alert');
    }
  };

  return (
    <div className="mx-auto max-w-[860px]">
      <div className="no-print mb-4 flex items-center justify-end gap-2">
        <Button icon={<Copy size={15} />} onClick={copy}>
          {t('Copy as text', 'Copier en texte')}
        </Button>
        <Button variant="primary" icon={<Printer size={15} />} onClick={() => window.print()}>
          {t('Print', 'Imprimer')}
        </Button>
      </div>

      <article className="rounded-[var(--radius-card)] bg-surface px-5 py-9 shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)] sm:px-14 sm:py-14 print:rounded-none print:px-0 print:py-0 print:shadow-none">
        <div className="mx-auto max-w-[68ch]">
          <header className="mb-10 border-b border-line pb-8">
            <p className="text-[13.5px] text-muted">{date.charAt(0).toUpperCase() + date.slice(1)}</p>
            <h1 className="mt-1 text-display font-semibold tracking-[-0.02em] text-ink">{t('Daily briefing', 'Briefing du jour')}</h1>
            <p className="mt-4 text-[16.5px] leading-[1.6] text-ink-2">
              {n
                ? t(`${n} active deal${n > 1 ? 's' : ''}${a ? `, ${a} of which need${a === 1 ? 's' : ''} your attention` : ''}.`, `${n} affaire${n > 1 ? 's' : ''} active${n > 1 ? 's' : ''}${a ? `, dont ${a} ${a > 1 ? 'demandent' : 'demande'} votre attention` : ''}.`)
                : null}{' '}
              {l(lead)}
            </p>
          </header>

          {briefing.sections.map((s) => (
            <BriefingBlock key={s.key} s={s} id={`briefing-${s.key}`} />
          ))}

          <p className="mt-12 border-t border-line pt-4 text-[12.5px] leading-relaxed text-muted">
            {t(
              `Prepared by TradeDesk on ${date} from deals, tasks, documents, payments and the activity log. Nothing is invented: an empty section says so. Developments are counted from ${longDate(briefing.since, lang)}.`,
              `Préparé par TradeDesk le ${date} à partir des affaires, relances, documents, paiements et de l’historique des modifications. Rien n’est inventé : une section vide le dit. Les évolutions sont comptées depuis le ${longDate(briefing.since, lang)}.`,
            )}
          </p>
        </div>
      </article>
    </div>
  );
}
