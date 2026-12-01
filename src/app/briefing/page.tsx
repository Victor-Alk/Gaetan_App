'use client';
/**
 * Daily briefing: a clean, printable summary of the day generated from the records.
 * Copy puts the plain-text version on the clipboard (for an e-mail or WhatsApp); Print uses the
 * browser's print dialog (navigation is hidden when printing).
 */
import { Copy, Printer } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { useToast } from '@/components/ui/overlay';
import { Button, cx, PageHeader } from '@/components/ui/ui';
import { briefingText, buildBriefing, longDate, NOTHING_TO_REPORT, type BriefingTone } from '@/lib/engine/briefing';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const TONE_BAR: Record<BriefingTone, string> = {
  alert: 'bg-alert',
  wait: 'bg-wait',
  ok: 'bg-ok',
  info: 'bg-info',
  neutral: 'bg-line-strong',
};

export default function BriefingPage() {
  const { index, views, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const toast = useToast();
  const briefing = useMemo(() => buildBriefing(index, settings, today, views), [index, settings, today, views]);
  const date = longDate(briefing.date, lang);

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
      <div className="no-print">
        <PageHeader
          title={t('Daily briefing', 'Briefing du jour')}
          subtitle={t('Generated from your records. Nothing is invented: an empty section says so.', 'Généré à partir de vos données. Rien n’est inventé : une section vide le dit.')}
          actions={
            <>
              <Button icon={<Copy size={15} />} onClick={copy}>
                {t('Copy as text', 'Copier en texte')}
              </Button>
              <Button variant="primary" icon={<Printer size={15} />} onClick={() => window.print()}>
                {t('Print', 'Imprimer')}
              </Button>
            </>
          }
        />
      </div>

      <article className="rounded-[var(--radius-card)] border border-line bg-surface px-5 py-6 shadow-[0_1px_0_rgba(16,37,31,0.03)] sm:px-9 sm:py-8 print:border-0 print:px-0 print:py-0 print:shadow-none">
        <div className="border-b-2 border-ink pb-3">
          <div className="text-[18px] font-bold tracking-wide text-ink sm:text-[20px]">{l(briefing.title)}</div>
          <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-[14px] capitalize text-ink-2">{date}</span>
            <span className="text-[13.5px] text-ink-2">
              {t('Active deals:', 'Affaires actives :')} <strong className="font-tabular">{briefing.activeDeals}</strong>
              {briefing.attentionDeals ? <span className="text-alert"> {t(`(${briefing.attentionDeals} need your attention)`, `(dont ${briefing.attentionDeals} à traiter)`)}</span> : null}
            </span>
          </div>
        </div>

        {briefing.sections.map((s, i) => (
          <section key={s.key} className="mt-6 break-inside-avoid-page">
            <h2 className="flex items-baseline gap-2 text-[13.5px] font-bold uppercase tracking-wide text-ink">
              <span className="font-tabular text-muted">{i + 1}.</span>
              {l(s.title)}
              {s.lines.length ? <span className="font-tabular text-[12px] font-medium text-muted">({s.lines.length})</span> : null}
            </h2>
            {s.note ? <p className="mt-0.5 text-[12.5px] text-muted">{l(s.note)}</p> : null}
            {s.lines.length ? (
              <ol className="mt-2 flex flex-col gap-2">
                {s.lines.map((line, j) => (
                  <li key={j} className="flex gap-2.5 text-[13.5px] leading-snug">
                    <span className={cx('mt-1 w-1 shrink-0 self-stretch rounded-full', TONE_BAR[line.tone])} aria-hidden />
                    <span className="w-5 shrink-0 font-tabular text-[12.5px] text-muted">{s.numbered ? `${j + 1})` : '–'}</span>
                    <span className="min-w-0 flex-1">
                      {line.href ? (
                        <Link href={line.href} className="text-ink hover:text-accent hover:underline print:no-underline">
                          {l(line.text)}
                        </Link>
                      ) : (
                        <span className="text-ink">{l(line.text)}</span>
                      )}
                      {line.details.map((d, k) => (
                        <span key={k} className="mt-0.5 block text-[12.5px] text-muted">
                          {l(d)}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-[13.5px] italic text-muted">{l(NOTHING_TO_REPORT)}</p>
            )}
          </section>
        ))}

        <p className="mt-8 border-t border-line pt-3 text-[11.5px] text-faint">
          {t(
            `Prepared by TradeDesk on ${date} from deals, tasks, documents, payments and the activity log. Developments are counted from ${longDate(briefing.since, lang)}.`,
            `Préparé par TradeDesk le ${date} à partir des affaires, tâches, documents, paiements et de l’historique des modifications. Les évolutions sont comptées depuis le ${longDate(briefing.since, lang)}.`,
          )}
        </p>
      </article>
    </div>
  );
}
