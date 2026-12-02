'use client';
import { Printer } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, PageHeader, Tabs } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { ExportsPanel } from './ExportsPanel';
import { PerformanceReport } from './PerformanceReport';
import { PositionsReport } from './PositionsReport';
import { PrintArea } from './PrintViews';
import { ProfitabilityReport } from './ProfitabilityReport';

type Tab = 'profitability' | 'positions' | 'exports' | 'performance';
const TABS: Tab[] = ['profitability', 'positions', 'exports', 'performance'];

export function ReportsScreen() {
  const { t } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params?.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'profitability';
  const [printing, setPrinting] = useState<'profitability' | 'active' | null>(null);

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(null);
    window.addEventListener('afterprint', done);
    // The print area stays mounted (invisible on screen) until the browser reports the end of printing.
    const id = window.setTimeout(() => window.print(), 80);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);

  const setTab = (k: Tab) => router.replace(`${pathname}${k === 'profitability' ? '' : `?tab=${k}`}`, { scroll: false });
  const subtitles: Record<Tab, string> = {
    profitability: t('What each open deal should earn, and what has already been invoiced. Amounts stay in their own currency.', 'Ce que chaque affaire en cours doit rapporter, et ce qui est déjà facturé. Les montants restent dans leur devise.'),
    positions: t('What is bought and not yet sold, and how much each customer owes against their limit.', 'Ce qui est acheté sans être encore vendu, et ce que chaque client doit au regard de sa limite.'),
    exports: t('Every report as a file to keep, share or print.', 'Chaque rapport en fichier à garder, partager ou imprimer.'),
    performance: t('How suppliers, forwarders and customers keep to their dates.', 'Comment fournisseurs, transitaires et clients tiennent leurs délais.'),
  };

  return (
    <>
      <PageHeader
        title={t('Reports', 'Rapports')}
        subtitle={subtitles[tab]}
        actions={
          tab === 'profitability' ? (
            <Button icon={<Printer size={15} />} onClick={() => setPrinting('profitability')}>
              {t('Print', 'Imprimer')}
            </Button>
          ) : null
        }
      />
      <Tabs
        className="mb-8"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'profitability', label: t('Profitability', 'Rentabilité') },
          { key: 'positions', label: t('Positions', 'Positions') },
          { key: 'performance', label: t('Performance', 'Performance') },
          { key: 'exports', label: t('Downloads', 'Téléchargements') },
        ]}
      />
      {tab === 'profitability' ? <ProfitabilityReport /> : null}
      {tab === 'positions' ? <PositionsReport /> : null}
      {tab === 'exports' ? <ExportsPanel onPrint={setPrinting} /> : null}
      {tab === 'performance' ? <PerformanceReport /> : null}
      <PrintArea kind={printing} />
    </>
  );
}
