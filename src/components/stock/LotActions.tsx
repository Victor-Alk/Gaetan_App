'use client';
/**
 * Split, merge and allocate dialogs. Each write goes through the stock engine in one transaction,
 * with the record versions the trader saw, so a lot changed elsewhere meanwhile aborts the write.
 */
import { useMemo, useState } from 'react';
import { ShipmentStatus, label } from '@/lib/domain/enums';
import type { Lot, Shipment } from '@/lib/domain/schemas';
import { QUALITY_FIELDS, allocateLots, isInStock, lotNetKg, mergeLots, splitLot, warehouseKey, weightedQuality, type QualityField } from '@/lib/engine/stock';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Checkbox, NumberField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Button, DetailList, Notice, cx } from '../ui/ui';
import { STOCK_CTX, commodityName, fmtFixed, fmtKg, fmtMt, pctSuffix } from './bits';

function versions(lots: Lot[]): Record<string, number> {
  return Object.fromEntries(lots.map((l) => [l.lot_id, l.record_version]));
}

function useErrorText() {
  const { t } = useT();
  return (e: unknown) =>
    e instanceof ConflictError ? t('One of these lots was changed elsewhere. Close this window and try again.', 'Un de ces lots a été modifié ailleurs. Fermez cette fenêtre et réessayez.') : (e as Error).message;
}

// ---------------------------------------------------------------- split

export function SplitDialog({ lot, onClose, onDone }: { lot: Lot; onClose: () => void; onDone?: (newId: string) => void }) {
  const { store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const errText = useErrorText();
  const ours = lotNetKg(lot);
  const [partKg, setPartKg] = useState<number | null>(null);
  const [bags, setBags] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const valid = ours !== null && partKg !== null && partKg > 0 && partKg < ours;
  const ratio = valid ? partKg / ours : null;
  const partBags = bags ?? (ratio !== null && lot.bags !== null ? Math.round(lot.bags * ratio) : null);

  const save = () => {
    setError(null);
    if (ours === null) return setError(t('This lot has no net weight: enter it first (Edit).', "Ce lot n'a pas de poids net : saisissez-le d'abord (Modifier)."));
    if (!valid) return setError(t(`Enter a weight above 0 and below ${fmtKg(ours, 'en')}.`, `Saisissez un poids supérieur à 0 et inférieur à ${fmtKg(ours, 'fr')}.`));
    if (bags !== null && lot.bags !== null && (bags <= 0 || bags >= lot.bags)) return setError(t(`Bags must be between 1 and ${lot.bags - 1}.`, `Le nombre de sacs doit être entre 1 et ${lot.bags - 1}.`));
    try {
      const id = splitLot(store, lot.lot_id, { net_weight_kg: partKg!, bags }, { ...STOCK_CTX, expectedVersions: versions([lot]) }, today);
      const ref = store.get('lots', id)?.lot_reference ?? id;
      toast(t(`${ref} split off ${lot.lot_reference}`, `${ref} séparé de ${lot.lot_reference}`));
      onDone?.(id);
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={t(`Split lot ${lot.lot_reference}`, `Diviser le lot ${lot.lot_reference}`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save} disabled={ours === null}>
            {t('Split the lot', 'Diviser le lot')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14.5px] text-ink-2">
          {t('The part you take off becomes a new lot with the same quality, warehouse and deal. It starts unallocated.', "La partie retirée devient un nouveau lot avec la même qualité, le même entrepôt et la même affaire. Il n'est affecté à aucune expédition.")}
        </p>
        <div className="rounded-[var(--radius-control)] bg-sunken px-3 py-2 text-[14px] text-ink-2">
          {t('Now', 'Actuellement')} : <span className="font-tabular text-ink">{fmtKg(ours, lang)}</span>, {lot.bags !== null ? t(`${fmtNumber(lot.bags, lang, 0)} bags`, `${fmtNumber(lot.bags, lang, 0)} sacs`) : t('bags unknown', 'sacs inconnus')}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField label={t('Net weight taken off', 'Poids net retiré')} value={partKg} onChange={setPartKg} suffix="kg" />
          <NumberField label={t('Bags taken off', 'Sacs retirés')} value={bags} onChange={setBags} step={1} hint={t('Empty: shared by weight', 'Vide : réparti au prorata du poids')} />
        </div>
        {valid ? (
          <DetailList
            items={[
              { label: t('New lot', 'Nouveau lot'), value: <span className="font-tabular">{fmtKg(partKg, lang)}{partBags !== null ? t(`, ${fmtNumber(partBags, lang, 0)} bags`, `, ${fmtNumber(partBags, lang, 0)} sacs`) : ''}</span> },
              { label: t(`${lot.lot_reference} keeps`, `${lot.lot_reference} garde`), value: <span className="font-tabular">{fmtKg(ours! - partKg!, lang)}{partBags !== null && lot.bags !== null ? t(`, ${fmtNumber(lot.bags - partBags, lang, 0)} bags`, `, ${fmtNumber(lot.bags - partBags, lang, 0)} sacs`) : ''}</span> },
            ]}
          />
        ) : null}
        {ours === null ? <Notice tone="wait">{t('This lot has no net weight, so it cannot be split. Enter its net weight first.', "Ce lot n'a pas de poids net, il ne peut donc pas être divisé. Saisissez d'abord son poids net.")}</Notice> : null}
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- merge

/** Why these lots cannot be merged, in the trader's words; null when they can. */
function mergeProblem(lots: Lot[], t: (en: string, fr: string) => string): string | null {
  if (lots.length < 2) return t('Choose at least two lots.', 'Choisissez au moins deux lots.');
  const refs = (ls: Lot[]) => ls.map((l) => l.lot_reference).join(', ');
  const out = lots.filter((l) => !isInStock(l));
  if (out.length) return t(`Only lots in stock can be merged (${refs(out)}).`, `Seuls les lots en stock peuvent être fusionnés (${refs(out)}).`);
  if (lots.some((l) => !l.commodity_id) || new Set(lots.map((l) => l.commodity_id)).size > 1) return t('Only lots of the same commodity can be merged.', 'Seuls des lots du même produit peuvent être fusionnés.');
  if (lots.some((l) => !warehouseKey(l.warehouse)) || new Set(lots.map((l) => warehouseKey(l.warehouse))).size > 1) return t('Only lots in the same warehouse can be merged.', 'Seuls des lots du même entrepôt peuvent être fusionnés.');
  const noNet = lots.filter((l) => lotNetKg(l) === null);
  if (noNet.length) return t(`Every lot needs a net weight (missing on ${refs(noNet)}).`, `Chaque lot doit avoir un poids net (manquant sur ${refs(noNet)}).`);
  if (new Set(lots.map((l) => (l.status === 'allocated' ? (l.shipment_id ?? '') : null))).size > 1) return t('These lots are not allocated alike: allocate or release them first.', "Ces lots ne sont pas affectés de la même façon : affectez-les ou libérez-les d'abord.");
  return null;
}

const Q_LABEL: Record<QualityField, { en: string; fr: string; suffix: string; digits: number }> = {
  kor_lbs: { en: 'KOR', fr: 'KOR', suffix: ' lbs', digits: 1 },
  nut_count: { en: 'Nut count', fr: 'Grainage', suffix: '/kg', digits: 0 },
  moisture_pct: { en: 'Moisture', fr: 'Humidité', suffix: '%', digits: 1 },
  defective_pct: { en: 'Defectives', fr: 'Défauts', suffix: '%', digits: 1 },
};

export function MergeDialog({ lots, onClose, onDone }: { lots: Lot[]; onClose: () => void; onDone?: () => void }) {
  const { store, today, index } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const errText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const problem = mergeProblem(lots, t);
  const sum = (vals: (number | null)[]) => (vals.every((v) => v !== null) ? vals.reduce<number>((s, v) => s + v!, 0) : null);
  const net = sum(lots.map(lotNetKg));
  const bags = sum(lots.map((l) => l.bags));

  const save = () => {
    setError(null);
    try {
      const id = mergeLots(store, lots.map((l) => l.lot_id), { ...STOCK_CTX, expectedVersions: versions(lots) }, today);
      toast(t(`Merged into ${store.get('lots', id)?.lot_reference ?? id}`, `Fusionnés dans ${store.get('lots', id)?.lot_reference ?? id}`));
      onDone?.();
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="md"
      title={t(`Merge ${lots.length} lots`, `Fusionner ${lots.length} lots`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save} disabled={!!problem}>
            {t('Merge into a new lot', 'Fusionner en un nouveau lot')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ul className="divide-y divide-line rounded-[var(--radius-control)] bg-sunken">
          {lots.map((l) => (
            <li key={l.lot_id} className="flex items-center justify-between gap-3 px-3 py-2 text-[14.5px]">
              <span className="min-w-0 truncate text-ink">
                {l.lot_reference} <span className="text-muted">{l.warehouse ?? t('no warehouse', 'sans entrepôt')}</span>
              </span>
              <span className="shrink-0 font-tabular text-ink-2">{fmtKg(lotNetKg(l), lang)}</span>
            </li>
          ))}
        </ul>
        {problem ? (
          <Notice tone="wait">{problem}</Notice>
        ) : (
          <>
            <DetailList
              items={[
                { label: t('Commodity', 'Produit'), value: commodityName(index, lots[0].commodity_id, lang) },
                { label: t('Net weight', 'Poids net'), value: <span className="font-tabular">{fmtKg(net, lang)} ({fmtMt(net, lang)})</span> },
                { label: t('Bags', 'Sacs'), value: bags === null ? t('Unknown: a lot has no bag count', "Inconnu : un lot n'a pas de nombre de sacs") : <span className="font-tabular">{fmtNumber(bags, lang, 0)}</span> },
                {
                  label: t('Quality (weighted by net weight)', 'Qualité (pondérée par le poids net)'),
                  value: (
                    <span className="flex flex-wrap gap-x-4 gap-y-1">
                      {QUALITY_FIELDS.map((f) => {
                        const all = lots.every((l) => l[f] !== null);
                        const v = all ? weightedQuality(lots, f).value : null;
                        return (
                          <span key={f} className="whitespace-nowrap">
                            <span className="text-muted">{t(Q_LABEL[f].en, Q_LABEL[f].fr)}</span> <span className="font-tabular">{v === null ? '—' : `${fmtFixed(v, lang, Q_LABEL[f].digits)}${Q_LABEL[f].suffix === '%' ? pctSuffix(lang) : Q_LABEL[f].suffix}`}</span>
                          </span>
                        );
                      })}
                    </span>
                  ),
                  wide: true,
                },
              ]}
            />
            <p className="text-[13.5px] text-muted">
              {t('A quality value is kept only when every lot has it, so a partly tested lot is never shown as tested. The original lots are archived and stay linked to the new one.', "Une valeur de qualité n'est gardée que si chaque lot l'a : un lot testé en partie n'apparaît jamais comme testé. Les lots d'origine sont archivés et restent liés au nouveau lot.")}
            </p>
          </>
        )}
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- allocate

const CLOSED_SHIPMENTS = new Set(['delivered', 'arrived', 'cancelled']);

export function AllocateDialog({ lots, onClose, onDone }: { lots: Lot[]; onClose: () => void; onDone?: () => void }) {
  const { db, store, index } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const errText = useErrorText();
  const dealIds = [...new Set(lots.map((l) => l.deal_id).filter((d): d is string => !!d))];
  const dealKey = dealIds.join(',');
  const [showAll, setShowAll] = useState(dealIds.length === 0);
  const current = new Set(lots.map((l) => l.shipment_id).filter(Boolean));
  const [choice, setChoice] = useState<string | null>(current.size === 1 ? [...current][0] : null);
  const [error, setError] = useState<string | null>(null);
  const allocated = lots.filter((l) => l.status === 'allocated');
  const notInStock = lots.filter((l) => !isInStock(l));

  const shipments = useMemo(() => {
    const pool = showAll ? db.shipments : dealKey.split(',').filter(Boolean).flatMap((id) => index.shipmentsByDeal.get(id) ?? []);
    return pool
      .filter((s) => !s.archived && (!CLOSED_SHIPMENTS.has(s.shipment_status) || current.has(s.shipment_id)))
      .sort((a, b) => (a.expected_loading_date ?? '9999').localeCompare(b.expected_loading_date ?? '9999') || (a.shipment_reference ?? '').localeCompare(b.shipment_reference ?? ''));
  }, [db.shipments, index, showAll, dealKey]);

  const run = (shipmentId: string | null) => {
    setError(null);
    try {
      allocateLots(store, lots.map((l) => l.lot_id), shipmentId, { ...STOCK_CTX, expectedVersions: versions(lots) });
      const ref = shipmentId ? (index.shipments.get(shipmentId)?.shipment_reference ?? shipmentId) : null;
      toast(
        ref
          ? t(`${lots.length > 1 ? `${lots.length} lots` : lots[0].lot_reference} allocated to ${ref}`, `${lots.length > 1 ? `${lots.length} lots affectés` : `${lots[0].lot_reference} affecté`} à ${ref}`)
          : t(`${lots.length > 1 ? `${lots.length} lots` : lots[0].lot_reference} back in the warehouse`, `${lots.length > 1 ? `${lots.length} lots remis` : `${lots[0].lot_reference} remis`} en entrepôt`),
      );
      onDone?.();
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  const line = (s: Shipment) => {
    const deal = s.deal_id ? index.deals.get(s.deal_id) : undefined;
    const bits = [s.vessel_name, s.expected_loading_date ? t(`loading ${fmtDate(s.expected_loading_date, lang)}`, `chargement le ${fmtDate(s.expected_loading_date, lang)}`) : null].filter(Boolean).join(', ');
    return { title: s.shipment_reference ?? deal?.deal_reference ?? s.shipment_id, detail: [showAll || dealIds.length > 1 ? deal?.deal_reference : null, bits || null].filter(Boolean).join(', '), status: label(ShipmentStatus, s.shipment_status, lang) };
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="md"
      title={lots.length > 1 ? t(`Allocate ${lots.length} lots to a shipment`, `Affecter ${lots.length} lots à une expédition`) : t(`Allocate ${lots[0].lot_reference} to a shipment`, `Affecter ${lots[0].lot_reference} à une expédition`)}
      footer={
        <>
          {allocated.length ? (
            <Button variant="ghost" onClick={() => run(null)} className="mr-auto">
              {t('Release to the warehouse', "Remettre en entrepôt")}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={() => choice && run(choice)} disabled={!choice || notInStock.length > 0}>
            {t('Allocate', 'Affecter')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {notInStock.length ? (
          <Notice tone="wait">{t(`Only lots in stock can be allocated: ${notInStock.map((l) => l.lot_reference).join(', ')} left the warehouse.`, `Seuls les lots en stock peuvent être affectés : ${notInStock.map((l) => l.lot_reference).join(', ')} a quitté l'entrepôt.`)}</Notice>
        ) : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[14px] font-medium text-ink-2">
            {showAll
              ? t('Open shipments', 'Expéditions en cours')
              : dealIds.length === 1
                ? t(`Shipments of ${index.deals.get(dealIds[0])?.deal_reference ?? 'the deal'}`, `Expéditions de ${index.deals.get(dealIds[0])?.deal_reference ?? "l'affaire"}`)
                : t('Shipments of these deals', 'Expéditions de ces affaires')}
          </legend>
          {shipments.length === 0 ? (
            <p className="rounded-[var(--radius-control)] bg-sunken px-3 py-3 text-[14px] text-muted">
              {showAll ? t('No open shipment is recorded.', "Aucune expédition en cours n'est enregistrée.") : t('No open shipment on this deal yet. Show all shipments, or create the shipment from the deal first.', "Aucune expédition en cours sur cette affaire. Affichez toutes les expéditions, ou créez d'abord l'expédition depuis l'affaire.")}
            </p>
          ) : (
            shipments.map((s) => {
              const x = line(s);
              return (
                <label key={s.shipment_id} className={cx('flex cursor-pointer items-start gap-3 rounded-[var(--radius-control)] px-3 py-2.5 ring-1 ring-inset transition-colors', choice === s.shipment_id ? 'bg-accent-soft ring-accent/40' : 'ring-line hover:bg-raised')}>
                  <input type="radio" name="shipment" value={s.shipment_id} checked={choice === s.shipment_id} onChange={() => setChoice(s.shipment_id)} className="mt-1 accent-[var(--color-accent)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-medium text-ink">{x.title}</span>
                    <span className="block text-[13.5px] text-muted">{[x.detail, x.status].filter(Boolean).join(', ')}</span>
                  </span>
                  {current.has(s.shipment_id) ? <span className="shrink-0 text-[13px] text-info">{t('current', 'actuelle')}</span> : null}
                </label>
              );
            })
          )}
        </fieldset>
        {dealIds.length ? <Checkbox label={t('Show the shipments of every deal', 'Afficher les expéditions de toutes les affaires')} checked={showAll} onChange={setShowAll} /> : null}
        {lots.length > 1 ? <p className="text-[13.5px] text-muted">{t('If one lot cannot be allocated, none is.', "Si un lot ne peut pas être affecté, aucun ne l'est.")}</p> : null}
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}
