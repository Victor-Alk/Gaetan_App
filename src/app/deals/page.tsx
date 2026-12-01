'use client';
import { Suspense } from 'react';
import { DealsOverview } from '@/components/deals/overview/DealsOverview';

export default function Page() {
  return (
    <Suspense>
      <DealsOverview />
    </Suspense>
  );
}
