'use client';
/** Step 6: what was created, with a link to each new deal. The original file was only read. */
import { CheckCircle2, FileUp } from 'lucide-react';
import Link from 'next/link';
import { Badge, Button, ButtonLink, Figure, Notice, Section } from '@/components/ui/ui';
import { fmtQty } from '@/lib/format';
import type { ApplyResult } from '@/lib/importer';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { importText } from './translate';

export function ResultStep({ result, filename, notImported, onAnother }: { result: ApplyResult; filename: string; notImported: number; onAnother: () => void }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const c = result.counts;
  const extras = [
    c.contracts ? t(`${c.contracts} contract(s)`, `${c.contracts} contrat(s)`) : null,
    c.shipments ? t(`${c.shipments} lot(s) to ship`, `${c.shipments} lot(s) à expédier`) : null,
    c.bookings ? t(`${c.bookings} booking(s)`, `${c.bookings} réservation(s)`) : null,
    c.containers ? t(`${c.containers} container(s)`, `${c.containers} conteneur(s)`) : null,
    c.payments ? t(`${c.payments} payment(s)`, `${c.payments} paiement(s)`) : null,
    c.requiredDocuments ? t(`${c.requiredDocuments} required document(s) to collect`, `${c.requiredDocuments} document(s) requis à réunir`) : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-9">
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-2.5 text-[15px] font-semibold text-ok">
          <CheckCircle2 size={20} strokeWidth={2} />
          {t('Import finished', 'Import terminé')}
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
          <Figure value={c.deals} label={t('deals created', 'affaires créées')} />
          <Figure value={c.companiesCreated} label={t('companies created', 'sociétés créées')} hint={c.companiesUpdated ? t(`${c.companiesUpdated} existing completed`, `${c.companiesUpdated} existantes complétées`) : undefined} />
          <Figure value={notImported} label={t('rows not imported', 'lignes non importées')} />
        </div>
        {extras.length ? <p className="text-[13.5px] text-ink-2">{t(`Also created: ${extras.join(', ')}.`, `Aussi créés : ${extras.join(', ')}.`)}</p> : null}
        <Notice tone="ok">{t(`Your file “${filename}” was only read: it was not modified. Each deal notes the file and row it comes from.`, `Votre fichier « ${filename} » a seulement été lu : il n’a pas été modifié. Chaque affaire indique dans ses notes le fichier et la ligne d’origine.`)}</Notice>
        {result.warnings.length ? (
          <Notice tone="wait" title={t('To know', 'À savoir')}>
            <ul className="mt-0.5 flex flex-col gap-1">
              {result.warnings.map((w, i) => (
                <li key={i}>{importText(w, lang)}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
      </div>

      {result.deals.length ? (
        <Section title={t('Deals created', 'Affaires créées')} description={t('Open a deal to check it and complete what the sheet did not say.', 'Ouvrez une affaire pour la vérifier et compléter ce que le tableur ne disait pas.')}>
          <div className="rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
            <ul className="divide-y divide-line">
              {result.deals.map((d) => {
                const deal = index.deals.get(d.dealId);
                const supplier = deal?.supplier_id ? index.companies.get(deal.supplier_id)?.company_name : null;
                const customer = deal?.customer_id ? index.companies.get(deal.customer_id)?.company_name : null;
                const who = supplier && customer ? t(`From ${supplier} to ${customer}`, `De ${supplier} à ${customer}`) : supplier ? t(`From ${supplier}`, `De ${supplier}`) : customer ? t(`To ${customer}`, `Pour ${customer}`) : null;
                const qty = deal ? (deal.contracted_purchase_quantity ?? deal.contracted_sales_quantity) : null;
                const what = [deal?.product_description, qty !== null && qty !== undefined ? fmtQty(qty, deal?.quantity_unit, lang) : null].filter(Boolean).join(', ');
                return (
                  <li key={d.dealId}>
                    <Link href={routes.deal(d.dealId)} className="group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-canvas/60 sm:px-5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <span className="text-[14px] font-medium text-accent group-hover:underline">{d.dealReference}</span>
                          {d.referenceSource === 'generated' ? <Badge tone="neutral">{t('new reference', 'nouvelle référence')}</Badge> : null}
                        </div>
                        {who || what ? (
                          <div className="text-[13px] text-ink-2">
                            {who}
                            {who && what ? <span className="text-muted">{`, ${what}`}</span> : what}
                          </div>
                        ) : null}
                      </div>
                      <span className="shrink-0 pt-[2px] text-[12.5px] text-muted font-tabular">{t(`row ${d.rowNumber}`, `ligne ${d.rowNumber}`)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </Section>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <ButtonLink href={routes.deals()} variant="primary">
          {t('See my deals', 'Voir mes affaires')}
        </ButtonLink>
        <Button variant="ghost" icon={<FileUp size={15} />} onClick={onAnother}>
          {t('Import another file', 'Importer un autre fichier')}
        </Button>
      </div>
    </div>
  );
}
