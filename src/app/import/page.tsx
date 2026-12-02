'use client';
/** Importer un tableur: the trader's own deal-tracking spreadsheet (.xlsx, .csv) into TradeDesk. */
import { Suspense } from 'react';
import { ImportScreen } from '@/components/importer/ImportScreen';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ImportScreen />
    </Suspense>
  );
}
