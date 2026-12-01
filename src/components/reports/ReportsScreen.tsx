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

  return (
    <>
      <PageHeader
        title={t('Reports', 'Rapports')}
        subtitle={t('Profitability, positions, performance and downloads. Amounts always stay in their own currency.', 'Rentabilité, positions, performance et téléchargements. Les montants restent toujours dans leur devise.')}
        actions={
          tab === 'profitability' ? (
            <Button icon={<Printer size={15} />} onClick={() => setPrinting('profitability')}>
              {t('Print', 'Imprimer')}
            </Button>
          ) : null
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'profitability', label: t('Profitability', 'Rentabilité') },
          { key: 'positions', label: t('Positions', 'Positions') },
          { key: 'exports', label: t('Exports', 'Exports') },
          { key: 'performance', label: t('Performance', 'Performance') },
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
