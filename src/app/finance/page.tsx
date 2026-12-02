'use client';
/**
 * Finance: cash forecast and bank lines (?tab=lines). See components/finance.
 */
import { Suspense } from 'react';
import { FinanceScreen } from '@/components/finance/FinanceScreen';

export default function FinancePage() {
  return (
    <Suspense>
      <FinanceScreen />
    </Suspense>
  );
}
