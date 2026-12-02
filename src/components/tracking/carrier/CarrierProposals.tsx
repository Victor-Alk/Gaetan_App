'use client';
/**
 * Changes the carrier's answer suggests for the shipment. The trader ticks the ones he accepts and
 * applies them; nothing is written before that. Values that fill a gap or revise an estimate come
 * ticked; values that would replace something recorded (vessel, IMO, voyage, line, actual dates)
 * come unticked. Applying goes through planCarrierApply (same ETA and status rules as a manual
 * update) and the store, with source "carrier:<key>".
 */
import { ArrowRight, Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, Mono, Notice } from '@/components/ui/ui';
import { blankRow } from '@/lib/domain/fields';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ConflictError, type NewRow } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DATE_FIELDS, PROPOSAL_FIELD_LABELS, kindLabel, placeName, planCarrierApply, proposalKey, proposalNotes, type ProposalNote } from '@/lib/tracking/carrierApply';
import { trackingProposals, type TrackingProposal } from '@/lib/tracking/carrierProposals';
import { CARRIER_APIS } from '@/lib/tracking/carriers';
import type { VoyageInfo } from '@/lib/tracking/voyages';
import { carrierDateTime } from './CarrierTimeline';
import type { CarrierLookup } from './lookupCache';
import { CLASSIFIER_WORDS } from './text';

export function CarrierProposals({ info, lookup }: { info: VoyageInfo; lookup: CarrierLookup }) {
  const { t, lang } = useT();
  const { store, today } = useWorkspace();
  const toast = useToast();
  const api = CARRIER_APIS[lookup.carrier];
  const proposals = useMemo(() => trackingProposals(lookup.summary, info.effective, { shippingLine: api.shippingLine, sourceName: api.name }), [lookup.summary, info.effective, api]);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const isTicked = (p: TrackingProposal) => ticks[proposalKey(p)] ?? !p.conflict;
  const selected = proposals.filter(isTicked);
  const year = today.slice(0, 4);

  const show = (p: TrackingProposal, v: string | null) => {
    if (v === null) return <span className="text-faint">{t('not recorded', 'non renseigné')}</span>;
    if (DATE_FIELDS.includes(p.field)) return fmtDate(v, lang, { withYear: v.slice(0, 4) !== year });
    if (p.field === 'vessel_imo') return <Mono>{v}</Mono>;
    return v;
  };

  const evidence = (p: TrackingProposal) => {
    const e = p.evidence;
    if (!e.kind || !e.classifier) return t(`Given by the ${api.name} API that answered`, `Donnée par l’API ${api.name} qui a répondu`);
    const word = CLASSIFIER_WORDS[e.classifier][lang];
    const what = kindLabel(e.kind, lang);
    const place = placeName(e.locode, e.locationName);
    const at = place ? t(` at ${place}`, ` à ${place}`) : '';
    const sep = lang === 'fr' ? ' : ' : ': ';
    // "Estimated: vessel arrival at Singapore, 25 Nov 14:00"
    return `${word.charAt(0).toUpperCase()}${word.slice(1)}${sep}${what.charAt(0).toLowerCase()}${what.slice(1)}${at}, ${carrierDateTime(e.time, lang, today)}`;
  };

  const noteText = (n: ProposalNote) => {
    switch (n) {
      case 'transhipment_vessel': {
        const ports = lookup.summary.transhipmentPorts.map((c) => placeName(c, null) ?? c).join(', ');
        return t(`The cargo may have changed vessel at transhipment (${ports}).`, `La marchandise a peut-être changé de navire au transbordement (${ports}).`);
      }
      case 'stale_imo':
        return t(
          `The carrier gives no valid IMO for this vessel: the recorded IMO ${info.shipment.vessel_imo} belongs to the previous vessel. Check it in the Live tab.`,
          `Le transporteur ne donne pas d’IMO valide pour ce navire : l’IMO enregistré (${info.shipment.vessel_imo}) est celui du navire précédent. Vérifiez-le dans l’onglet En direct.`,
        );
      case 'planned_only':
        return t('Planned date from the schedule: the carrier has not issued an estimate yet.', 'Date prévue au calendrier : le transporteur n’a pas encore donné d’estimation.');
    }
  };

  const apply = () => {
    if (!selected.length) return;
    const plan = planCarrierApply(info.shipment, info.effective.estimated_arrival, selected, { carrier: api.key, today, lang });
    const ctx = { actor: 'user' as const, source: `carrier:${api.key}` };
    try {
      store.transaction((tx) => {
        for (const e of plan.events) tx.insert('trackingEvents', blankRow('trackingEvents', e) as unknown as NewRow<'trackingEvents'>, ctx);
        tx.update('shipments', info.shipment.shipment_id, plan.patch, { ...ctx, expectedVersion: info.shipment.record_version });
      });
      setError(null);
      setTicks({});
      const n = plan.fields.length;
      toast(t(`${n} change(s) applied to the shipment.`, `${n} modification(s) appliquée(s) à l’expédition.`));
    } catch (err) {
      setError(
        err instanceof ConflictError
          ? t('This shipment was changed elsewhere in the meantime. Check the proposals again, then apply.', 'Cette expédition a été modifiée ailleurs entre-temps. Vérifiez à nouveau les propositions, puis appliquez.')
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
  };

  if (!proposals.length) {
    return (
      <p className="flex items-start gap-1.5 text-[13px] text-ok">
        <Check size={14} className="mt-[2px] shrink-0" aria-hidden />
        {t('The shipment already matches what the carrier says.', 'L’expédition correspond déjà à ce que dit le transporteur.')}
      </p>
    );
  }

  const vesselChanges = selected.some((p) => p.field === 'vessel_name' || p.field === 'vessel_imo');
  const etaTicked = selected.some((p) => p.field === 'estimated_arrival');

  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-line rounded-lg ring-1 ring-inset ring-line">
        {proposals.map((p) => {
          const key = proposalKey(p);
          const notes = proposalNotes(p, lookup.summary, info.shipment);
          const fromBooking = p.current !== null && info.filledFrom[p.field] === 'booking';
          return (
            <li key={key} className="px-3 py-2.5">
              <label className="flex cursor-pointer items-start gap-2.5">
                <input type="checkbox" checked={isTicked(p)} onChange={(e) => setTicks((s) => ({ ...s, [key]: e.target.checked }))} className="mt-[3px] size-4 shrink-0 rounded border-line-strong accent-[var(--color-accent)]" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-[13.5px] font-medium text-ink">{PROPOSAL_FIELD_LABELS[p.field][lang]}</span>
                    {p.conflict ? <Badge tone="wait">{t('Replaces a recorded value', 'Remplace une valeur enregistrée')}</Badge> : null}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px]">
                    <span className="text-muted">
                      {show(p, p.current)}
                      {fromBooking ? ` ${t('(booking)', '(réservation)')}` : ''}
                    </span>
                    <ArrowRight size={13} className="shrink-0 text-faint" aria-hidden />
                    <span className="sr-only">{t('becomes', 'devient')}</span>
                    <span className="break-words font-medium text-ink">{show(p, p.proposed)}</span>
                  </span>
                  <span className="mt-0.5 block text-[12px] text-muted" title={p.evidence.text}>
                    {evidence(p)}
                  </span>
                  {notes.map((n) => (
                    <span key={n} className="mt-0.5 block text-[12px] text-wait">
                      {noteText(n)}
                    </span>
                  ))}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-1 text-[12px] text-muted">
        <span>{t('Ticked: values that fill a gap or revise an estimate. Unticked: values that would replace one you recorded.', 'Cochées : les valeurs qui complètent un vide ou révisent une estimation. Non cochées : celles qui remplaceraient une valeur saisie.')}</span>
        {etaTicked ? <span>{t('The first ETA is kept to measure the delay; the change is added to the ETA history.', 'La première ETA est conservée pour mesurer le retard ; le changement s’ajoute à l’historique des ETA.')}</span> : null}
        {vesselChanges && info.shipment.vessel_mmsi ? (
          <span className="text-wait">{t(`The MMSI recorded (${info.shipment.vessel_mmsi}) may belong to the previous vessel: check it in the Live tab.`, `Le MMSI enregistré (${info.shipment.vessel_mmsi}) est peut-être celui du navire précédent : vérifiez-le dans l’onglet En direct.`)}</span>
        ) : null}
      </div>

      {error ? <Notice tone="alert">{error}</Notice> : null}

      <div className="flex justify-end">
        <Button variant={selected.length ? 'primary' : 'secondary'} size="sm" icon={<Check size={14} aria-hidden />} disabled={!selected.length} onClick={apply}>
          {selected.length ? t(`Apply ${selected.length} change(s)`, `Appliquer ${selected.length} modification(s)`) : t('Tick a change to apply', 'Cochez une modification')}
        </Button>
      </div>
    </div>
  );
}
