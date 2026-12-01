'use client';
/**
 * Downloads: every report as CSV or Excel, the whole database as one workbook laid out like the
 * Google Sheets template, and printable reports.
 */
import { Database, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { DateField, SelectField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Button, Card, Notice } from '@/components/ui/ui';
import { downloadBlob, downloadCsv, downloadXlsx } from '@/lib/export/download';
import {
  activeDealsReport,
  dealsByCommodityReport,
  dealsByCompanyReport,
  dealsByPeriodReport,
  forwarderPerformanceReport,
  outstandingDocumentsReport,
  outstandingPaymentsReport,
  overdueTasksReport,
  profitabilityReport,
  reportFilename,
  shipmentScheduleReport,
  supplierPerformanceReport,
  toSheet,
  type ReportContext,
  type ReportTable,
} from '@/lib/export/reports';
import { databaseWorkbook, SPREADSHEET_TITLE, workbookFilename } from '@/lib/export/workbook';
import { XLSX_MIME } from '@/lib/export/xlsx';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export function useReportContext(): ReportContext {
  const { db, index, allViews, today, settings } = useWorkspace();
  const { lang } = useT();
  return useMemo(() => ({ db, index, allViews, today, settings, lang }), [db, index, allViews, today, settings, lang]);
}

function ExportLine({ title, description, build, children, disabled }: { title: string; description: string; build: () => ReportTable | ReportTable[]; children?: ReactNode; disabled?: boolean }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  const toast = useToast();
  const run = (kind: 'csv' | 'xlsx') => {
    try {
      const built = build();
      const reports = Array.isArray(built) ? built : [built];
      if (kind === 'xlsx') downloadXlsx(reports.map((r) => toSheet(r, lang)), reportFilename(reports[0], lang, today));
      else for (const r of reports) downloadCsv(toSheet(r, lang), reportFilename(r, lang, today));
      const rows = reports.reduce((s, r) => s + r.rows.length, 0);
      toast(t(`Downloaded: ${rows} row(s).`, `Téléchargé : ${rows} ligne(s).`));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'alert');
    }
  };
  return (
    <li className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="text-[13.5px] font-medium text-ink">{title}</div>
        <div className="text-[12.5px] text-muted">{description}</div>
        {children ? <div className="mt-2 flex flex-wrap items-end gap-2">{children}</div> : null}
      </div>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" icon={<FileText size={14} />} onClick={() => run('csv')} disabled={disabled}>
          CSV
        </Button>
        <Button size="sm" variant="subtle" icon={<FileSpreadsheet size={14} />} onClick={() => run('xlsx')} disabled={disabled}>
          Excel
        </Button>
      </div>
    </li>
  );
}

export function ExportsPanel({ onPrint }: { onPrint: (kind: 'profitability' | 'active') => void }) {
  const { t, lang } = useT();
  const { db, today, settings, workspace } = useWorkspace();
  const toast = useToast();
  const ctx = useReportContext();
  const [from, setFrom] = useState<string | null>(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState<string | null>(today);
  const [commodity, setCommodity] = useState<string | null>(db.commodities[0]?.commodity_id ?? null);
  const suppliers = db.companies.filter((c) => !c.archived && c.roles.includes('supplier'));
  const customers = db.companies.filter((c) => !c.archived && c.roles.includes('customer'));
  const [supplier, setSupplier] = useState<string | null>(suppliers[0]?.company_id ?? null);
  const [customer, setCustomer] = useState<string | null>(customers[0]?.company_id ?? null);

  const workbook = () => {
    try {
      downloadBlob(databaseWorkbook(db, today, settings) as BlobPart, workbookFilename(workspace, today), XLSX_MIME);
      toast(t('Workbook downloaded.', 'Classeur téléchargé.'));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'alert');
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Database size={16} className="text-accent" />
              {t('Download the whole database workbook (.xlsx)', 'Télécharger tout le classeur de la base (.xlsx)')}
            </div>
            <p className="mt-0.5 text-[12.5px] text-muted">
              {t(`One worksheet per table, with the same tabs and columns as the Google Sheets template “${SPREADSHEET_TITLE}”. Computed columns (expected gross profit, stage, next action…) are filled in.`, `Un onglet par table, avec les mêmes onglets et colonnes que le modèle Google Sheets « ${SPREADSHEET_TITLE} ». Les colonnes calculées (marge prévue, étape, prochaine action…) sont remplies.`)}
            </p>
          </div>
          <Button variant="primary" icon={<FileSpreadsheet size={16} />} onClick={workbook} className="shrink-0">
            {t('Download workbook', 'Télécharger le classeur')}
          </Button>
        </div>
      </Card>

      <Card title={t('Printable reports', 'Rapports imprimables')}>
        <div className="flex flex-wrap gap-2">
          <Button icon={<Printer size={15} />} onClick={() => onPrint('profitability')}>
            {t('Print profitability', 'Imprimer la rentabilité')}
          </Button>
          <Button icon={<Printer size={15} />} onClick={() => onPrint('active')}>
            {t('Print active deals list', 'Imprimer la liste des affaires en cours')}
          </Button>
        </div>
        <p className="mt-2 text-[12px] text-muted">{t('Opens the print window of your browser; choose “Save as PDF” to keep a file.', 'Ouvre la fenêtre d’impression du navigateur ; choisissez « Enregistrer au format PDF » pour garder un fichier.')}</p>
      </Card>

      <Card title={t('Reports', 'Rapports')} padded={false}>
        <ul className="divide-y divide-line">
          <ExportLine title={t('All active deals', 'Toutes les affaires en cours')} description={t('Every open deal with parties, quantities, prices, stage and next action.', 'Chaque affaire en cours avec parties, quantités, prix, étape et prochaine action.')} build={() => activeDealsReport(ctx)} />
          <ExportLine title={t('Deals by period', 'Affaires par période')} description={t('Deals agreed in the period (creation date when not yet agreed), archived ones included.', 'Affaires conclues sur la période (date de création si pas encore conclues), archivées comprises.')} build={() => dealsByPeriodReport(ctx, from, to)} disabled={!!from && !!to && from > to}>
            <DateField label={t('From', 'Du')} value={from} onChange={setFrom} className="w-40" />
            <DateField label={t('To', 'Au')} value={to} onChange={setTo} className="w-40" />
          </ExportLine>
          <ExportLine title={t('Deals by commodity', 'Affaires par marchandise')} description={t('All deals for one commodity.', 'Toutes les affaires d’une marchandise.')} build={() => dealsByCommodityReport(ctx, commodity!)} disabled={!commodity}>
            <SelectField label={t('Commodity', 'Marchandise')} value={commodity} onChange={setCommodity} options={db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }))} className="w-64" />
          </ExportLine>
          <ExportLine title={t('Deals by supplier', 'Affaires par fournisseur')} description={t('All deals bought from one supplier.', 'Toutes les affaires achetées à un fournisseur.')} build={() => dealsByCompanyReport(ctx, supplier!, 'supplier')} disabled={!supplier}>
            <SelectField label={t('Supplier', 'Fournisseur')} value={supplier} onChange={setSupplier} options={suppliers.map((c) => ({ value: c.company_id, label: c.company_name }))} className="w-64" />
          </ExportLine>
          <ExportLine title={t('Deals by customer', 'Affaires par client')} description={t('All deals sold to one customer.', 'Toutes les affaires vendues à un client.')} build={() => dealsByCompanyReport(ctx, customer!, 'customer')} disabled={!customer}>
            <SelectField label={t('Customer', 'Client')} value={customer} onChange={setCustomer} options={customers.map((c) => ({ value: c.company_id, label: c.company_name }))} className="w-64" />
          </ExportLine>
          <ExportLine title={t('Outstanding documents', 'Documents en attente')} description={t('Checklist documents not yet completed on open deals, with who must act.', 'Documents de la liste non terminés sur les affaires en cours, avec qui doit agir.')} build={() => outstandingDocumentsReport(ctx)} />
          <ExportLine title={t('Overdue tasks', 'Tâches en retard')} description={t('Open tasks past their deadline.', 'Tâches ouvertes dont l’échéance est passée.')} build={() => overdueTasksReport(ctx)} />
          <ExportLine title={t('Outstanding payments', 'Paiements en attente')} description={t('Money still to receive or to pay, each amount in its own currency.', 'Sommes à recevoir ou à payer, chaque montant dans sa devise.')} build={() => outstandingPaymentsReport(ctx)} />
          <ExportLine title={t('Shipment schedule', 'Planning des expéditions')} description={t('Loading, departure and arrival dates, vessel, B/L and ports.', 'Dates de chargement, départ et arrivée, navire, B/L et ports.')} build={() => shipmentScheduleReport(ctx)} />
          <ExportLine title={t('Profitability', 'Rentabilité')} description={t('Per deal, in the deal currency, with completeness and warnings. Cancelled deals excluded.', 'Par affaire, dans la devise de l’affaire, avec complétude et avertissements. Affaires annulées exclues.')} build={() => profitabilityReport(ctx, true)} />
          <ExportLine title={t('Supplier and forwarder performance', 'Performance fournisseurs et transitaires')} description={t('Averages with their sample size n. Excel: one sheet each; CSV: two files.', 'Moyennes avec leur effectif n. Excel : un onglet chacun ; CSV : deux fichiers.')} build={() => [supplierPerformanceReport(ctx), forwarderPerformanceReport(ctx)]} />
        </ul>
      </Card>
      <Notice tone="info">{t('Tip: with a French version of Excel, open the .xlsx file — a CSV may appear in a single column. CSV files are UTF-8, comma-separated, and text that looks like a formula is prefixed with an apostrophe for safety.', 'Astuce : avec Excel en français, ouvrez le fichier .xlsx — un CSV peut s’afficher dans une seule colonne. Les CSV sont en UTF-8, séparés par des virgules, et le texte ressemblant à une formule est précédé d’une apostrophe par sécurité.')}</Notice>
    </div>
  );
}
