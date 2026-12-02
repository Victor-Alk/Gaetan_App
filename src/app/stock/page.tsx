'use client';
/**
 * Stock: lots in each warehouse, the keeper's weights and quality tests. See components/stock.
 */
import { Suspense } from 'react';
import { StockScreen } from '@/components/stock/StockScreen';

export default function StockPage() {
  return (
    <Suspense>
      <StockScreen />
    </Suspense>
  );
}
