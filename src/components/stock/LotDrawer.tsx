'use client';
/**
 * Everything recorded on one lot, with the actions that apply to it.
 */
import { diffDays } from '@/lib/dates';
import type { Lot } from '@/lib/domain/schemas';
import { isInStock, parentLotIds } from '@/lib/engine/stock';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { CompanyLink, DealRef } from '../lists/ListBits';
import { Drawer } from '../ui/overlay';
import { Button, DetailList, SectionTitle } from '../ui/ui';
import { LotStatusText, Num, WeightGapCell, commodityName, fmtKg, fmtMt, pctSuffix } from './bits';

export type LotAction = 'edit' | 'split' | 'allocate';

export function LotDrawer({ lot, onClose, onAction }: { lot: Lot; onClose: () => void; onAction: (a: LotAction) => void }) {
  const { t, lang } = useT();
  const { db, index, today } = useWorkspace();
  const stock = isInStock(lot);
  const contract = lot.contract_id ? index.contracts.get(lot.contract_id) : undefined;
  const shipment = lot.shipment_id ? index.shipments.get(lot.shipment_id) : undefined;
  const parents = parentLotIds(lot).map((id) => db.lots.find((l) => l.lot_id === id)?.lot_reference ?? id);
  const children = db.lots.filter((l) => parentLotIds(l).includes(lot.lot_id)).map((l) => l.lot_reference);
  const date = (iso: string | null) => (iso ? fmtDate(iso, lang, { withYear: iso.slice(0, 4) !== today.slice(0, 4) }) : null);

  return (
    <Drawer
      open
      onClose={onClose}
      title={t(`Lot ${lot.lot_reference}`, `Lot ${lot.lot_reference}`)}
      footer={
        <>
          {stock ? (
            <>
              <Button variant="ghost" onClick={() => onAction('split')}>
                {t('Split', 'Diviser')}
              </Button>
              <Button variant="ghost" onClick={() => onAction('allocate')}>
                {lot.status === 'allocated' ? t('Change allocation', "Changer d'affectation") : t('Allocate to a shipment', 'Affecter à une expédition')}
              </Button>
            </>
          ) : null}
          <Button variant="secondary" onClick={() => onAction('edit')}>
            {t('Edit', 'Modifier')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <LotStatusText lot={lot} />
          {stock ? <WeightGapCell lot={lot} /> : null}
        </div>
        <DetailList
          items={[
            { label: t('Commodity', 'Produit'), value: commodityName(index, lot.commodity_id, lang) || null },
            { label: t('Deal', 'Affaire'), value: lot.deal_id ? <DealRef id={lot.deal_id} /> : null },
            { label: t('Contract', 'Contrat'), value: contract?.contract_reference ?? null },
            { label: t('Supplier', 'Fournisseur'), value: lot.supplier_id ? <CompanyLink id={lot.supplier_id} /> : null },
            { label: t('Warehouse', 'Entrepôt'), value: lot.warehouse },
            { label: t('Place', 'Lieu'), value: lot.place },
            { label: t('Received on', 'Reçu le'), value: date(lot.received_date) },
            { label: t('Days in warehouse', 'Jours en magasin'), value: stock && lot.received_date ? <span className="font-tabular">{diffDays(lot.received_date, today)}</span> : null },
            { label: t('Shipment', 'Expédition'), value: shipment ? (shipment.shipment_reference ?? shipment.vessel_name ?? shipment.shipment_id) : null },
          ]}
        />
        <div>
          <SectionTitle>{t('Weights', 'Poids')}</SectionTitle>
          <DetailList
            items={[
              { label: t('Bags', 'Sacs'), value: lot.bags !== null ? <span className="font-tabular">{fmtNumber(lot.bags, lang, 0)}</span> : null },
              { label: t('Gross weight', 'Poids brut'), value: lot.gross_weight_kg !== null ? <span className="font-tabular">{fmtKg(lot.gross_weight_kg, lang)}</span> : null },
              { label: t('Net weight (ours)', 'Poids net (le nôtre)'), value: lot.net_weight_kg !== null ? <span className="font-tabular">{fmtKg(lot.net_weight_kg, lang)} ({fmtMt(lot.net_weight_kg, lang)})</span> : null },
              {
                label: t("Keeper's net weight", 'Poids net du magasinier'),
                value: lot.keeper_weight_kg !== null ? <span className="font-tabular">{fmtKg(lot.keeper_weight_kg, lang)}{lot.keeper_report_date ? t(`, report of ${date(lot.keeper_report_date)}`, `, rapport du ${date(lot.keeper_report_date)}`) : ''}</span> : <span className="text-muted">{t('No report yet', 'Pas encore de rapport')}</span>,
              },
            ]}
          />
        </div>
        <div>
          <SectionTitle>{t('Quality', 'Qualité')}</SectionTitle>
          <DetailList
            items={[
              { label: t('KOR (lbs per 80 kg bag)', 'KOR (lbs par sac de 80 kg)'), value: lot.kor_lbs !== null ? <Num value={lot.kor_lbs} /> : null },
              { label: t('Nut count (per kg)', 'Grainage (par kg)'), value: lot.nut_count !== null ? <Num value={lot.nut_count} digits={0} /> : null },
              { label: t('Moisture', 'Humidité'), value: lot.moisture_pct !== null ? <Num value={lot.moisture_pct} suffix={pctSuffix(lang)} /> : null },
              { label: t('Defectives', 'Défauts'), value: lot.defective_pct !== null ? <Num value={lot.defective_pct} suffix={pctSuffix(lang)} /> : null },
              { label: t('Tested on', 'Testé le'), value: date(lot.quality_test_date) ?? <span className="text-wait">{t('Not tested yet', 'Pas encore testé')}</span> },
            ]}
          />
        </div>
        {parents.length || children.length || lot.notes ? (
          <div>
            <SectionTitle>{t('History and notes', 'Historique et notes')}</SectionTitle>
            <DetailList
              columns={1}
              items={[
                ...(parents.length ? [{ label: parents.length > 1 ? t('Merged from', 'Fusion de') : t('Split from', 'Divisé de'), value: parents.join(', ') }] : []),
                ...(children.length ? [{ label: t('Lots made from it', 'Lots issus de celui-ci'), value: children.join(', ') }] : []),
                ...(lot.notes ? [{ label: t('Notes', 'Notes'), value: <span className="whitespace-pre-line">{lot.notes}</span> }] : []),
              ]}
            />
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
