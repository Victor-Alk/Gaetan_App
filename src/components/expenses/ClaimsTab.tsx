'use client';
/**
 * Frais → Demandes de remboursement. The requests in progress first (being prepared, then sent
 * and awaiting reimbursement, oldest first), then the settled ones. On the side: the Excel export
 * of every expense, a word on the Google workbook, and the settings.
 */
import { FileSpreadsheet, Send } from 'lucide-react';
import { useMemo } from 'react';
import { useGoogle } from '@/components/google/GoogleProvider';
import { Button, EmptyState, PageHeader, Section } from '@/components/ui/ui';
import { ClaimStatus, label } from '@/lib/domain/enums';
import type { ExpenseClaim } from '@/lib/domain/schemas';
import { claimTotals, expensesSheet } from '@/lib/engine/expenses';
import { downloadXlsx } from '@/lib/export/download';
import type { XlsxSheet } from '@/lib/export/xlsx';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ClaimPanel } from './ClaimPanel';
import { ExpenseSettingsPanel } from './ExpenseSettingsPanel';
import { SendingBanner } from './SendingBanner';

const RANK: Record<ExpenseClaim['status'], number> = { draft: 0, sent: 1, partly_reimbursed: 2, reimbursed: 3, rejected: 3 };

export function ClaimsTab({ onGoToExpenses }: { onGoToExpenses: () => void }) {
  const { t } = useT();
  const { db, settings } = useWorkspace();
  const auto = settings.expenses.sending === 'auto';
  const claims = useMemo(
    () =>
      db.expenseClaims
        .filter((c) => !c.archived)
        .sort((a, b) => {
          const r = RANK[a.status] - RANK[b.status];
          if (r) return r;
          if (a.status === 'sent') return (a.sent_date ?? '').localeCompare(b.sent_date ?? '');
          return (b.reimbursed_date ?? b.sent_date ?? b.prepared_date ?? '').localeCompare(a.reimbursed_date ?? a.sent_date ?? a.prepared_date ?? '');
        }),
    [db.expenseClaims],
  );
  const open = claims.filter((c) => RANK[c.status] < 3);
  const settled = claims.filter((c) => RANK[c.status] === 3);

  return (
    <div>
      <PageHeader
        title={t('Reimbursement requests', 'Demandes de remboursement')}
        subtitle={
          auto
            ? t('TradeDesk sends your requests from your Gmail with the receipts attached, then asks you when the money arrives.', 'TradeDesk envoie vos demandes depuis votre Gmail, justificatifs joints, puis vous demande quand l’argent arrive.')
            : t('TradeDesk prepares the e-mail and the attachments; you send it from your own mail program, then tell TradeDesk when the money arrives.', 'TradeDesk prépare l’e-mail et les pièces jointes ; vous l’envoyez depuis votre messagerie, puis vous indiquez quand l’argent arrive.')
        }
      />
      <SendingBanner />
      <div className="grid gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <div className="flex min-w-0 flex-col gap-10">
          <Section title={t('In progress', 'En cours')}>
            {open.length ? (
              <div className="flex flex-col gap-4">
                {open.map((c) => (
                  <ClaimPanel key={c.claim_id} claim={c} />
                ))}
              </div>
            ) : (
              <div className="panel rounded-[var(--radius-card)]">
                <EmptyState
                  icon={<Send size={26} strokeWidth={1.6} />}
                  title={t('No request in progress', 'Aucune demande en cours')}
                  action={
                    <Button variant="secondary" onClick={onGoToExpenses}>
                      {t('Choose the expenses to claim', 'Choisir les dépenses à réclamer')}
                    </Button>
                  }
                >
                  {auto
                    ? t('Save an expense: its request appears here when it leaves. You can also choose the expenses yourself.', 'Enregistrez une dépense : sa demande apparaît ici quand elle part. Vous pouvez aussi choisir les dépenses vous-même.')
                    : t('Tick the expenses to claim in the list, then “Prepare the request”.', 'Cochez les dépenses à réclamer dans la liste, puis « Préparer la demande ».')}
                </EmptyState>
              </div>
            )}
          </Section>
          {settled.length ? (
            <Section title={t('Settled', 'Réglées')}>
              <div className="flex flex-col gap-4">
                {settled.map((c) => (
                  <ClaimPanel key={c.claim_id} claim={c} />
                ))}
              </div>
            </Section>
          ) : null}
        </div>
        <aside className="flex min-w-0 flex-col gap-6">
          <ExportPanel claims={claims} />
          <ExpenseSettingsPanel />
        </aside>
      </div>
    </div>
  );
}

function ExportPanel({ claims }: { claims: ExpenseClaim[] }) {
  const { t, lang } = useT();
  const { db, settings, today } = useWorkspace();
  const google = useGoogle();
  const currency = settings.expenses.claim_currency || 'EUR';
  const count = db.expenses.filter((x) => !x.archived).length;
  const exportAll = () => {
    const all = db.expenses.filter((x) => !x.archived).sort((a, b) => (a.expense_date ?? '').localeCompare(b.expense_date ?? ''));
    const totals = claimTotals(all, currency, db.fxRates);
    const fr = lang === 'fr';
    const requests: XlsxSheet = {
      name: fr ? 'Demandes' : 'Requests',
      headers: fr ? ['Référence', 'Statut', 'Préparée le', 'Envoyée le', 'Montant demandé', 'Devise', 'Montant remboursé', 'Remboursée le', 'Note'] : ['Reference', 'Status', 'Prepared on', 'Sent on', 'Amount requested', 'Currency', 'Amount reimbursed', 'Reimbursed on', 'Note'],
      rows: claims.map((c) => [c.claim_reference, label(ClaimStatus, c.status, lang), c.prepared_date, c.sent_date, c.total_amount, c.currency, c.reimbursed_amount, c.reimbursed_date, c.notes]),
    };
    downloadXlsx([expensesSheet(totals.lines, currency, lang, fr ? 'Dépenses' : 'Expenses'), requests], fr ? `TradeDesk frais ${today}` : `TradeDesk expenses ${today}`);
  };
  const connected = google.phase === 'connected' && !!google.workbook;
  return (
    <section className="panel rounded-[var(--radius-card)] px-5 py-4">
      <h2 className="text-[15px] font-medium text-ink">{t('Spreadsheet', 'Tableau')}</h2>
      <p className="mt-1 text-[14px] text-muted">{t(`Every expense and request in one Excel file, with the amounts in ${currency} at the recorded rates.`, `Toutes les dépenses et demandes dans un fichier Excel, avec les montants en ${currency} aux taux enregistrés.`)}</p>
      <Button size="sm" className="mt-3" icon={<FileSpreadsheet size={14} />} disabled={!count} onClick={exportAll}>
        {t('Export all expenses (Excel)', 'Exporter toutes les dépenses (Excel)')}
      </Button>
      {connected ? (
        <p className="mt-3 border-t border-line pt-3 text-[13.5px] text-muted">
          {t('They are also kept in the “Expenses” and “Expense Claims” sheets of your Google workbook.', 'Elles sont aussi tenues dans les onglets « Expenses » et « Expense Claims » de votre classeur Google.')}{' '}
          {google.workbook?.url ? (
            <a href={google.workbook.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">
              {t('Open the workbook', 'Ouvrir le classeur')}
            </a>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
