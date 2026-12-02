'use client';
/**
 * Frais: business expenses paid by the trader and the reimbursement requests to his manager.
 *  - /expenses/            Dépenses: add an expense from its receipt, the list by month, prepare a request.
 *  - /expenses/?tab=claims  Demandes de remboursement: the e-mail to send, then "have you been reimbursed?".
 * The section tabs are drawn by the shell (components/shell/nav.ts). Everything is ordinary code;
 * Claude only proposes values for the expense form when the trader asks ("Lire avec Claude").
 */
import { Suspense } from 'react';
import { ClaimsTab } from '@/components/expenses/ClaimsTab';
import { ExpensesTab } from '@/components/expenses/ExpensesTab';
import { useQueryParam } from '@/components/lists/ListBits';

const TABS = ['expenses', 'claims'] as const;
type Tab = (typeof TABS)[number];

function ExpensesScreen() {
  const [tab, setTab] = useQueryParam<Tab>('tab', TABS, 'expenses');
  return tab === 'claims' ? <ClaimsTab onGoToExpenses={() => setTab('expenses')} /> : <ExpensesTab onGoToClaims={() => setTab('claims')} />;
}

export default function ExpensesPage() {
  return (
    <Suspense fallback={null}>
      <ExpensesScreen />
    </Suspense>
  );
}
