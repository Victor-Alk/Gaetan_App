'use client';
/**
 * Positions by shipment month and indicative mark-to-market. See components/positions.
 */
import { Suspense } from 'react';
import { PositionsScreen } from '@/components/positions/PositionsScreen';

export default function PositionsPage() {
  return (
    <Suspense>
      <PositionsScreen />
    </Suspense>
  );
}
