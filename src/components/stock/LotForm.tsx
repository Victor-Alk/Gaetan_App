'use client';
/**
 * Add or edit a lot. Empty fields stay unknown (null), never 0. Allocation to a shipment is done with
 * the "Allocate" action, not here, so a lot is never marked allocated without its shipment.
 */
import { useId, useMemo, useState } from 'react';
import { LotStatus, label } from '@/lib/domain/enums';
import { blankRow } from '@/lib/domain/fields';
import type { Lot } from '@/lib/domain/schemas';
import { nextLotReference } from '@/lib/engine/stock';
import { useT } from '@/lib/i18n';
import { ConflictError, ValidationError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, FieldShell, NumberField, SelectField, TextArea, TextField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Button, Notice, SectionTitle } from '../ui/ui';
import { STOCK_CTX, commodityName, fmtKg } from './bits';

type Draft = Pick<
  Lot,
  | 'lot_reference'
  | 'commodity_id'
  | 'deal_id'
  | 'contract_id'
  | 'warehouse'
  | 'place'
  | 'received_date'
  | 'bags'
  | 'gross_weight_kg'
  | 'net_weight_kg'
  | 'keeper_weight_kg'
  | 'keeper_report_date'
  | 'kor_lbs'
  | 'nut_count'
  | 'moisture_pct'
  | 'defective_pct'
  | 'quality_test_date'
  | 'status'
  | 'notes'
>;

const FIELDS: (keyof Draft)[] = [
  'lot_reference',
  'commodity_id',
  'deal_id',
  'contract_id',
  'warehouse',
  'place',
  'received_date',
  'bags',
  'gross_weight_kg',
  'net_weight_kg',
  'keeper_weight_kg',
  'keeper_report_date',
  'kor_lbs',
  'nut_count',
  'moisture_pct',
  'defective_pct',
  'quality_test_date',
  'status',
  'notes',
];

export function LotForm({ lot, onClose, defaults }: { lot: Lot | null; onClose: () => void; defaults?: Partial<Draft> }) {
  const { db, index, store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const listId = useId();
  const [draft, setDraft] = useState<Draft>(() => {
    if (lot) return Object.fromEntries(FIELDS.map((k) => [k, lot[k]])) as Draft;
    const used = db.lots.filter((l) => !l.archived);
    return {
      lot_reference: nextLotReference(db, Number(today.slice(0, 4))),
      commodity_id: used[used.length - 1]?.commodity_id ?? db.commodities[0]?.commodity_id ?? null,
      deal_id: null,
      contract_id: null,
      warehouse: null,
      place: null,
      received_date: today,
      bags: null,
      gross_weight_kg: null,
      net_weight_kg: null,
      keeper_weight_kg: null,
      keeper_report_date: null,
      kor_lbs: null,
      nut_count: null,
      moisture_pct: null,
      defective_pct: null,
      quality_test_date: null,
      status: 'in_warehouse',
      notes: null,
      ...defaults,
    };
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const warehouses = useMemo(() => [...new Set(db.lots.map((l) => l.warehouse?.trim()).filter((w): w is string => !!w))].sort(), [db.lots]);
  const deals = useMemo(() => db.deals.filter((d) => !d.archived || d.deal_id === draft.deal_id).sort((a, b) => b.deal_reference.localeCompare(a.deal_reference)), [db.deals, draft.deal_id]);
  const contracts = useMemo(() => (draft.deal_id ? (index.contractsByDeal.get(draft.deal_id) ?? []).filter((c) => !c.archived || c.contract_id === draft.contract_id) : []), [index, draft.deal_id, draft.contract_id]);
  // "Allocated" is set by the Allocate action (it needs a shipment); keep it only if the lot already is.
  const statuses = LotStatus.values.filter((s) => s !== 'allocated' || lot?.status === 'allocated');
  const refTaken = db.lots.some((l) => l.lot_id !== lot?.lot_id && l.lot_reference.trim().toUpperCase() === (draft.lot_reference ?? '').trim().toUpperCase());
  const netOverGross = draft.net_weight_kg !== null && draft.gross_weight_kg !== null && draft.net_weight_kg > draft.gross_weight_kg;

  const save = () => {
    setError(null);
    const ref = draft.lot_reference?.trim();
    if (!ref) return setError(t('Enter a lot reference.', 'Saisissez une référence de lot.'));
    if (refTaken) return setError(t(`The reference ${ref} is already used: lot references are never reused.`, `La référence ${ref} est déjà utilisée : une référence de lot n'est jamais réutilisée.`));
    for (const k of ['bags', 'gross_weight_kg', 'net_weight_kg', 'keeper_weight_kg'] as const) {
      const v = draft[k];
      if (v !== null && v < 0) return setError(t('Weights and bags cannot be negative.', 'Les poids et le nombre de sacs ne peuvent pas être négatifs.'));
    }
    const contract = draft.contract_id ? index.contracts.get(draft.contract_id) : undefined;
    const deal = draft.deal_id ? index.deals.get(draft.deal_id) : undefined;
    const values: Partial<Lot> = {
      ...draft,
      lot_reference: ref,
      warehouse: draft.warehouse?.trim() || null,
      shipment_id: draft.status === 'in_warehouse' || draft.status === 'sold_locally' || draft.status === 'written_off' ? null : (lot?.shipment_id ?? null),
    };
    try {
      if (lot) {
        store.update('lots', lot.lot_id, values, { ...STOCK_CTX, expectedVersion: lot.record_version });
        toast(t(`Lot ${ref} saved`, `Lot ${ref} enregistré`));
      } else {
        store.insert('lots', blankRow('lots', { ...values, supplier_id: contract?.supplier_id ?? deal?.supplier_id ?? null }), STOCK_CTX);
        toast(t(`Lot ${ref} added`, `Lot ${ref} ajouté`));
      }
      onClose();
    } catch (e) {
      if (e instanceof ConflictError) setError(t('This lot was changed elsewhere. Close this window and open it again.', 'Ce lot a été modifié ailleurs. Fermez cette fenêtre et rouvrez-la.'));
      else if (e instanceof ValidationError) setError(t(`Some values are not valid: ${e.issues.join('; ')}`, `Certaines valeurs ne sont pas valides : ${e.issues.join(' ; ')}`));
      else setError((e as Error).message);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="lg"
      title={lot ? t(`Edit lot ${lot.lot_reference}`, `Modifier le lot ${lot.lot_reference}`) : t('Add a lot', 'Ajouter un lot')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {lot ? t('Save the lot', 'Enregistrer le lot') : t('Add the lot', 'Ajouter le lot')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label={t('Reference', 'Référence')} value={draft.lot_reference} onChange={(v) => set('lot_reference', v ?? '')} error={refTaken ? t('Already used', 'Déjà utilisée') : undefined} hint={lot ? undefined : t('Next free number for the year', "Prochain numéro libre de l'année")} />
          <SelectField label={t('Commodity', 'Produit')} value={draft.commodity_id} onChange={(v) => set('commodity_id', v)} options={db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: commodityName(index, c.commodity_id, lang) }))} />
          <SelectField label={t('Status', 'Statut')} value={draft.status} onChange={(v) => v && set('status', v)} options={statuses.map((s) => ({ value: s, label: label(LotStatus, s, lang) }))} hint={lot?.status === 'allocated' ? t('Use "Allocate" to change the shipment.', "Utilisez « Affecter » pour changer d'expédition.") : undefined} />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <FieldShell label={t('Warehouse', 'Entrepôt')} htmlFor={`${listId}-wh`}>
            <input
              id={`${listId}-wh`}
              list={`${listId}-whs`}
              value={draft.warehouse ?? ''}
              onChange={(e) => set('warehouse', e.target.value || null)}
              autoComplete="off"
              className="h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-sunken px-3 text-[15px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            <datalist id={`${listId}-whs`}>
              {warehouses.map((w) => (
                <option key={w} value={w} />
              ))}
            </datalist>
          </FieldShell>
          <TextField label={t('Place', 'Lieu')} value={draft.place} onChange={(v) => set('place', v)} placeholder="Vridi, Abidjan" />
          <DateField label={t('Received on', 'Reçu le')} value={draft.received_date} onChange={(v) => set('received_date', v)} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label={t('Deal', 'Affaire')}
            value={draft.deal_id}
            onChange={(v) => setDraft((d) => ({ ...d, deal_id: v, contract_id: null }))}
            options={deals.map((d) => ({ value: d.deal_id, label: d.deal_name ? `${d.deal_reference}, ${d.deal_name}` : d.deal_reference }))}
            placeholder={t('No deal (stock)', 'Sans affaire (stock)')}
          />
          <SelectField
            label={t('Contract', 'Contrat')}
            value={draft.contract_id}
            onChange={(v) => set('contract_id', v)}
            disabled={!draft.deal_id}
            options={contracts.map((c) => ({ value: c.contract_id, label: `${c.contract_reference ?? c.contract_id} (${c.contract_direction === 'purchase' ? t('purchase', 'achat') : t('sale', 'vente')})` }))}
            hint={!draft.deal_id ? t('Choose the deal first', "Choisissez d'abord l'affaire") : undefined}
          />
        </div>

        <div>
          <SectionTitle>{t('Weights', 'Poids')}</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-3">
            <NumberField label={t('Bags', 'Sacs')} value={draft.bags} onChange={(v) => set('bags', v)} step={1} />
            <NumberField label={t('Gross weight', 'Poids brut')} value={draft.gross_weight_kg} onChange={(v) => set('gross_weight_kg', v)} suffix="kg" />
            <NumberField label={t('Net weight', 'Poids net')} value={draft.net_weight_kg} onChange={(v) => set('net_weight_kg', v)} suffix="kg" error={netOverGross ? t('Higher than the gross weight', 'Supérieur au poids brut') : undefined} hint={t('From your weighbridge ticket', 'Selon votre ticket de pesée')} />
          </div>
        </div>

        <div>
          <SectionTitle>{t('Quality', 'Qualité')}</SectionTitle>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <NumberField label="KOR" value={draft.kor_lbs} onChange={(v) => set('kor_lbs', v)} suffix="lbs" hint={t('per 80 kg bag', 'par sac de 80 kg')} />
            <NumberField label={t('Nut count', 'Grainage')} value={draft.nut_count} onChange={(v) => set('nut_count', v)} suffix="/kg" />
            <NumberField label={t('Moisture', 'Humidité')} value={draft.moisture_pct} onChange={(v) => set('moisture_pct', v)} suffix="%" />
            <NumberField label={t('Defectives', 'Défauts')} value={draft.defective_pct} onChange={(v) => set('defective_pct', v)} suffix="%" />
            <DateField label={t('Tested on', 'Testé le')} value={draft.quality_test_date} onChange={(v) => set('quality_test_date', v)} className="col-span-2 sm:col-span-1" />
          </div>
        </div>

        <div>
          <SectionTitle>{t("Warehouse keeper's report", 'Rapport du magasinier')}</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField label={t("Keeper's net weight", 'Poids net du magasinier')} value={draft.keeper_weight_kg} onChange={(v) => set('keeper_weight_kg', v)} suffix="kg" hint={draft.net_weight_kg !== null ? t(`Ours: ${fmtKg(draft.net_weight_kg, lang)}`, `Le nôtre : ${fmtKg(draft.net_weight_kg, lang)}`) : undefined} />
            <DateField label={t('Report date', 'Date du rapport')} value={draft.keeper_report_date} onChange={(v) => set('keeper_report_date', v)} />
          </div>
        </div>

        <TextArea label={t('Notes', 'Notes')} value={draft.notes} onChange={(v) => set('notes', v)} rows={3} />
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}
