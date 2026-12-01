'use client';
import { Suspense } from 'react';
import { ReportsScreen } from '@/components/reports/ReportsScreen';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ReportsScreen />
    </Suspense>
  );
}
