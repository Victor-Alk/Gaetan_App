'use client';
/**
 * Downloads: every report as CSV or Excel, the whole database as one workbook laid out like the
 * Google Sheets template, and printable reports. One line of explanation each.
 */
import { Download, Printer } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { DateField, SelectField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Button, Card, Section } from '@/components/ui/ui';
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

/** One row of a download list: what it is, one line on what is in it, and the action on the right. */
function Line({ title, description, children, actions }: { title: string; description: ReactNode; children?: ReactNode; actions: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 md:flex-row md:items-center md:justify-between md:gap-6">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-ink">{title}</div>
        <div className="text-[13px] text-muted">{description}</div>
        {children ? <div className="mt-2.5 flex flex-wrap items-end gap-2">{children}</div> : null}
      </div>
      <div className="flex shrink-0 gap-2">{actions}</div>
    </li>
  );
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
    <Line
      title={title}
      description={description}
      actions={
        <>
          <Button size="sm" variant="secondary" icon={<Download size={14} />} onClick={() => run('xlsx')} disabled={disabled} title={t('Excel workbook (.xlsx)', 'Classeur Excel (.xlsx)')}>
            Excel
          </Button>
          <Button size="sm" variant="ghost" onClick={() => run('csv')} disabled={disabled} title={t('Comma-separated text (.csv)', 'Texte séparé par des virgules (.csv)')}>
            CSV
          </Button>
        </>
      }
    >
      {children}
    </Line>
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
    <div className="flex flex-col gap-12">
      <Section title={t('Everything at once', 'Tout d’un coup')}>
        <Card padded={false}>
          <ul>
            <Line
              title={t('The whole database (.xlsx)', 'Toute la base (.xlsx)')}
              description={t(`One sheet per table, with the tabs and columns of the Google Sheets template “${SPREADSHEET_TITLE}”, computed columns filled in.`, `Un onglet par table, avec les onglets et colonnes du modèle Google Sheets « ${SPREADSHEET_TITLE} », colonnes calculées remplies.`)}
              actions={
                <Button variant="primary" icon={<Download size={16} />} onClick={workbook}>
                  {t('Download the workbook', 'Télécharger le classeur')}
                </Button>
              }
            />
          </ul>
        </Card>
      </Section>

      <Section title={t('Reports to download', 'Rapports à télécharger')} description={t('Excel keeps the columns in place; CSV is plain text for other software.', 'Excel garde les colonnes en place ; le CSV est du texte simple pour d’autres logiciels.')}>
        <Card padded={false}>
          <ul className="divide-y divide-line">
            <ExportLine title={t('Open deals', 'Affaires en cours')} description={t('Every open deal with parties, quantities, prices, stage and next action.', 'Chaque affaire en cours avec parties, quantités, prix, étape et prochaine action.')} build={() => activeDealsReport(ctx)} />
            <ExportLine title={t('Deals by period', 'Affaires par période')} description={t('Deals agreed in the period (creation date if not yet agreed), archived ones included.', 'Affaires conclues sur la période (date de création si pas encore conclues), archivées comprises.')} build={() => dealsByPeriodReport(ctx, from, to)} disabled={!!from && !!to && from > to}>
              <DateField label={t('From', 'Du')} value={from} onChange={setFrom} className="w-40" />
              <DateField label={t('To', 'Au')} value={to} onChange={setTo} className="w-40" error={from && to && from > to ? t('Before the start date', 'Avant la date de début') : null} />
            </ExportLine>
            <ExportLine title={t('Deals by commodity', 'Affaires par marchandise')} description={t('All deals for one commodity.', 'Toutes les affaires d’une marchandise.')} build={() => dealsByCommodityReport(ctx, commodity!)} disabled={!commodity}>
              <SelectField label={<span className="sr-only">{t('Commodity', 'Marchandise')}</span>} value={commodity} onChange={setCommodity} options={db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }))} placeholder={t('Choose a commodity', 'Choisir une marchandise')} className="w-full sm:w-64" />
            </ExportLine>
            <ExportLine title={t('Deals by supplier', 'Affaires par fournisseur')} description={t('All deals bought from one supplier.', 'Toutes les affaires achetées à un fournisseur.')} build={() => dealsByCompanyReport(ctx, supplier!, 'supplier')} disabled={!supplier}>
              <SelectField label={<span className="sr-only">{t('Supplier', 'Fournisseur')}</span>} value={supplier} onChange={setSupplier} options={suppliers.map((c) => ({ value: c.company_id, label: c.company_name }))} placeholder={t('Choose a supplier', 'Choisir un fournisseur')} className="w-full sm:w-64" />
            </ExportLine>
            <ExportLine title={t('Deals by customer', 'Affaires par client')} description={t('All deals sold to one customer.', 'Toutes les affaires vendues à un client.')} build={() => dealsByCompanyReport(ctx, customer!, 'customer')} disabled={!customer}>
              <SelectField label={<span className="sr-only">{t('Customer', 'Client')}</span>} value={customer} onChange={setCustomer} options={customers.map((c) => ({ value: c.company_id, label: c.company_name }))} placeholder={t('Choose a customer', 'Choisir un client')} className="w-full sm:w-64" />
            </ExportLine>
            <ExportLine title={t('Documents still expected', 'Documents encore attendus')} description={t('Checklist documents not yet complete on open deals, with who must act.', 'Documents de la liste non terminés sur les affaires en cours, avec qui doit agir.')} build={() => outstandingDocumentsReport(ctx)} />
            <ExportLine title={t('Overdue follow-ups', 'Relances en retard')} description={t('Open tasks past their deadline.', 'Tâches ouvertes dont l’échéance est passée.')} build={() => overdueTasksReport(ctx)} />
            <ExportLine title={t('Payments still due', 'Paiements en attente')} description={t('Money to receive or to pay, each amount in its own currency.', 'Sommes à recevoir ou à payer, chaque montant dans sa devise.')} build={() => outstandingPaymentsReport(ctx)} />
            <ExportLine title={t('Shipment schedule', 'Planning des expéditions')} description={t('Loading, departure and arrival dates, vessel, B/L and ports.', 'Dates de chargement, départ et arrivée, navire, B/L et ports.')} build={() => shipmentScheduleReport(ctx)} />
            <ExportLine title={t('Profitability', 'Rentabilité')} description={t('Per deal, in the deal currency, with completeness and warnings. Cancelled deals left out.', 'Par affaire, dans sa devise, avec complétude et avertissements. Affaires annulées exclues.')} build={() => profitabilityReport(ctx, true)} />
            <ExportLine title={t('Supplier and forwarder performance', 'Performance fournisseurs et transitaires')} description={t('Averages with their sample size. Excel: one sheet each; CSV: two files.', 'Moyennes avec leur effectif. Excel : un onglet chacun ; CSV : deux fichiers.')} build={() => [supplierPerformanceReport(ctx), forwarderPerformanceReport(ctx)]} />
          </ul>
        </Card>
      </Section>

      <Section title={t('To print', 'À imprimer')} description={t('Opens your browser’s print window; choose “Save as PDF” to keep a file.', 'Ouvre la fenêtre d’impression du navigateur ; choisissez « Enregistrer au format PDF » pour garder un fichier.')}>
        <Card padded={false}>
          <ul className="divide-y divide-line">
            <Line
              title={t('Profitability of open deals', 'Rentabilité des affaires en cours')}
              description={t('A4 landscape, one line per deal and the totals per currency.', 'A4 paysage, une ligne par affaire et les totaux par devise.')}
              actions={
                <Button size="sm" icon={<Printer size={14} />} onClick={() => onPrint('profitability')}>
                  {t('Print', 'Imprimer')}
                </Button>
              }
            />
            <Line
              title={t('List of open deals', 'Liste des affaires en cours')}
              description={t('Parties, quantities, prices, stage, next action and arrival dates.', 'Parties, quantités, prix, étape, prochaine action et dates d’arrivée.')}
              actions={
                <Button size="sm" icon={<Printer size={14} />} onClick={() => onPrint('active')}>
                  {t('Print', 'Imprimer')}
                </Button>
              }
            />
          </ul>
        </Card>
      </Section>

      <p className="max-w-[75ch] text-[12.5px] leading-relaxed text-muted">
        {t('With a French version of Excel, open the .xlsx file: a CSV may appear in a single column. CSV files are UTF-8 and comma-separated; text that looks like a formula starts with an apostrophe for safety.', 'Avec Excel en français, ouvrez le fichier .xlsx : un CSV peut s’afficher dans une seule colonne. Les CSV sont en UTF-8, séparés par des virgules ; le texte qui ressemble à une formule commence par une apostrophe, par sécurité.')}
      </p>
    </div>
  );
}
