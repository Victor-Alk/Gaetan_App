'use client';
import { Suspense } from 'react';
import { CompanyProfile } from '@/components/companies/CompanyProfile';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <CompanyProfile />
    </Suspense>
  );
}
