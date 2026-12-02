'use client';
/**
 * Positions: bought against sold by shipment month for each commodity, then an indicative
 * mark-to-market of the open contracts against the latest market reference. Nothing here is a
 * valuation: basis and Incoterm differences are not adjusted, and the screen says so.
 */
import { CandlestickChart, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { markToMarket, positionsByMonth, type MonthPosition } from '@/lib/engine/positions';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ButtonLink, EmptyState, Notice, PageHeader, Section } from '../ui/ui';
import { MonthTable } from './MonthTables';
import { MtmCommodity } from './MtmSection';

export function PositionsScreen() {
  const { db, index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const base = settings.base_currency || 'USD';
  const months = useMemo(() => positionsByMonth(index), [index]);
  const mtm = useMemo(() => markToMarket(index, { base, fx: db.fxRates, today }), [index, base, db.fxRates, today]);
  const name = (id: string) => {
    const c = index.commodities.get(id);
    return c ? (lang === 'fr' ? c.name_fr : c.name_en) : id;
  };

  const groups = useMemo(() => {
    const m = new Map<string, { commodity: string; unit: string; rows: MonthPosition[] }>();
    for (const r of months) {
      const k = `${r.commodity_id}|${r.unit}`;
      const g = m.get(k);
      if (g) g.rows.push(r);
      else m.set(k, { commodity: r.commodity_id, unit: r.unit, rows: [r] });
    }
    return [...m.values()];
  }, [months]);
  const multiUnit = new Set(groups.map((g) => g.commodity)).size < groups.length;

  return (
    <div>
      <PageHeader
        title={t('Positions', 'Positions')}
        subtitle={t('What you have bought and sold by shipment month, and an indicative market value of the open contracts.', "Ce que vous avez acheté et vendu par mois d'embarquement, et une valeur de marché indicative des contrats ouverts.")}
        actions={
          <ButtonLink href={routes.market()} icon={<Plus size={16} />}>
            {t('Add a reference price', 'Ajouter un prix de référence')}
          </ButtonLink>
        }
      />

      <div className="flex flex-col gap-12">
        <Section
          title={t('By shipment month', "Par mois d'embarquement")}
          description={t(
            'Signed contracts and those still pending, from the shipment period of each contract (or the deal’s expected shipment). Net above zero: bought and not yet sold. Below zero, in amber: sold and not yet covered.',
            "Contrats signés et en attente, selon la période d'embarquement de chaque contrat (ou l'embarquement prévu de l'affaire). Net positif : acheté et pas encore vendu. Négatif, en orange : vendu et pas encore couvert.",
          )}
        >
          {groups.length ? (
            <div className="flex flex-col gap-6">
              {groups.map((g) => (
                <MonthTable key={`${g.commodity}|${g.unit}`} rows={g.rows} unit={g.unit} title={multiUnit ? `${name(g.commodity)} (${g.unit})` : name(g.commodity)} />
              ))}
            </div>
          ) : (
            <div className="panel rounded-[var(--radius-card)]">
              <EmptyState icon={<CandlestickChart size={28} />} title={t('No open position', 'Aucune position ouverte')}>
                {t('Positions come from the contracts of your deals that have a quantity.', 'Les positions viennent des contrats de vos affaires qui ont une quantité.')}
              </EmptyState>
            </div>
          )}
        </Section>

        <Section title={t('Indicative market value', 'Valeur de marché indicative')} description={t(`Open contracts against the latest market reference, per tonne in ${base}.`, `Contrats ouverts comparés au dernier prix de référence, par tonne en ${base}.`)}>
          <div className="flex flex-col gap-6">
            <Notice tone="info" title={t('Not a valuation', 'Pas une valorisation')}>
              {l(mtm.notes[0])} {mtm.notes[1] ? l(mtm.notes[1]) : null}
            </Notice>
            {mtm.totals.length ? (
              mtm.totals.map((tot) => <MtmCommodity key={tot.commodity_id} total={tot} lines={mtm.lines.filter((x) => x.commodity_id === tot.commodity_id)} base={base} commodity={name(tot.commodity_id)} />)
            ) : (
              <div className="panel rounded-[var(--radius-card)]">
                <EmptyState title={t('No open contract to value', 'Aucun contrat ouvert à valoriser')}>{t('Contracts of finished, cancelled or intermediary deals are not valued.', 'Les contrats des affaires terminées, annulées ou en intermédiaire ne sont pas valorisés.')}</EmptyState>
              </div>
            )}
          </div>
        </Section>
      </div>
    </div>
  );
}
