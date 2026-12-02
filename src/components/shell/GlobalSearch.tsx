'use client';
import { Anchor, Box, Briefcase, Building2, FileSignature, FileText, LayoutGrid, Package, ScanLine, Search, UserRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { search, type SearchHit } from '@/lib/engine/search';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { cx } from '../ui/ui';
import { ALL_PAGES } from './nav';

/** Records, and the screens of the app by name (some are not in the menu). */
type Hit = Omit<SearchHit, 'kind' | 'score'> & { kind: SearchHit['kind'] | 'page' };

const ICONS: Record<Hit['kind'], typeof Search> = {
  page: LayoutGrid,
  deal: Briefcase,
  contract: FileSignature,
  booking: Anchor,
  bill_of_lading: Anchor,
  container: Box,
  invoice: FileText,
  document: FileText,
  company: Building2,
  contact: UserRound,
  commodity: Package,
  extracted_text: ScanLine,
};

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { index } = useWorkspace();
  const { t, lang } = useT();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const hits = useMemo<Hit[]>(() => {
    const plain = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const needle = plain(q.trim());
    const pages: Hit[] =
      needle.length < 3
        ? []
        : ALL_PAGES.filter((p, i) => plain(p[lang]).includes(needle) && ALL_PAGES.findIndex((x) => x.href === p.href) === i)
            .slice(0, 4)
            .map((p) => ({ kind: 'page', title: p[lang], subtitle: lang === 'fr' ? 'Écran' : 'Screen', href: p.href, dealReference: null }));
    return [...pages, ...search(index, q, lang)];
  }, [index, q, lang]);

  useEffect(() => {
    if (!open) setQ('');
    setActive(0);
  }, [open]);
  useEffect(() => setActive(0), [q]);

  if (!open) return null;
  const go = (h: Hit) => {
    onClose();
    router.push(h.href);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-3 pt-[10vh] backdrop-blur-[3px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-2xl overflow-hidden rounded-xl bg-surface shadow-2xl" role="dialog" aria-modal="true" aria-label={t('Search', 'Rechercher')}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={17} className="shrink-0 text-muted" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, hits.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              }
              if (e.key === 'Enter' && hits[active]) go(hits[active]);
            }}
            placeholder={t('Contract, booking, B/L, container, invoice, company, contact…', 'Contrat, réservation, B/L, conteneur, facture, société, contact…')}
            className="h-12 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint"
          />
          <kbd className="rounded border border-line px-1.5 text-[12px] text-muted">Esc</kbd>
        </div>
        <ul className="scroll-thin max-h-[60vh] overflow-y-auto py-1">
          {q.trim().length < 2 ? (
            <li className="px-4 py-6 text-center text-[14px] text-muted">{t('Type at least two characters.', 'Tapez au moins deux caractères.')}</li>
          ) : hits.length === 0 ? (
            <li className="px-4 py-6 text-center text-[14px] text-muted">{t('No matching record in TradeDesk.', 'Aucun enregistrement correspondant dans TradeDesk.')}</li>
          ) : (
            hits.map((h, i) => {
              const Icon = ICONS[h.kind];
              return (
                <li key={`${h.kind}-${h.title}-${h.href}`}>
                  <button type="button" onMouseEnter={() => setActive(i)} onClick={() => go(h)} className={cx('flex w-full items-center gap-3 px-4 py-2 text-left', i === active ? 'bg-accent-soft' : '')}>
                    <Icon size={16} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-medium text-ink">{h.title}</span>
                      <span className="block truncate text-[13px] text-muted">{h.subtitle}</span>
                    </span>
                    {h.dealReference ? <span className="shrink-0 font-mono text-[12.5px] text-muted">{h.dealReference}</span> : null}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
