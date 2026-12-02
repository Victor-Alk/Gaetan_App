'use client';
/**
 * Finance: the cash forecast (default) and the bank lines (?tab=lines). The section tabs are drawn
 * by the shell (components/shell/nav.ts); this screen only reads the tab from the URL.
 */
import { useQueryParam } from '../lists/ListBits';
import { BankLinesView } from './BankLinesView';
import { CashForecastView } from './CashForecastView';

const TABS = ['cash', 'lines'] as const;

export function FinanceScreen() {
  const [tab] = useQueryParam<(typeof TABS)[number]>('tab', TABS, 'cash');
  return tab === 'lines' ? <BankLinesView /> : <CashForecastView />;
}
