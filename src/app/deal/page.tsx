'use client';
import { Suspense } from 'react';
import { DealWorkspace } from '@/components/deals/workspace/DealWorkspace';

export default function Page() {
  return (
    <Suspense>
      <DealWorkspace />
    </Suspense>
  );
}
