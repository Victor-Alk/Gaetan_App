'use client';
/**
 * A carrier's answer for one shipment: where things stand (vessel, voyage, departure, arrival,
 * latest event), the changes it suggests, the steps of the journey, and the vessel's live AIS
 * position when the carrier gives a valid IMO number.
 */
import { useMemo } from 'react';
import { Badge, Button, DetailList, Mono, Notice, SectionTitle } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { buildMilestones, kindLabel, placeName } from '@/lib/tracking/carrierApply';
import { CARRIER_APIS } from '@/lib/tracking/carriers';
import type { Sourced } from '@/lib/tracking/dcsa';
import { normaliseImo } from '@/lib/tracking/links';
import type { VoyageInfo } from '@/lib/tracking/voyages';
import { LiveAisMap, VesselLinks } from '../LiveAisPanel';
import { CarrierProposals } from './CarrierProposals';
import { CarrierTimeline, carrierDateTime } from './CarrierTimeline';
import type { CarrierLookup } from './lookupCache';
import { CLASSIFIER_WORDS } from './text';

export function CarrierResult({ info, lookup, onClear }: { info: VoyageInfo; lookup: CarrierLookup; onClear: () => void }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  const api = CARRIER_APIS[lookup.carrier];
  const s = lookup.summary;
  const milestones = useMemo(() => buildMilestones(lookup.result.events, s), [lookup.result.events, s]);
  const imo = normaliseImo(s.vessel.imo?.value);
  const received = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(lookup.result.fetchedAt));
  const issues = [...lookup.result.issues, ...s.issues];

  const when = (v: Sourced<string> | null) =>
    v ? (
      <span>
        {carrierDateTime(v.value, lang, today)}
        {v.event.classifier !== 'ACT' ? <span className="text-muted"> ({CLASSIFIER_WORDS[v.event.classifier][lang]})</span> : null}
      </span>
    ) : null;

  const last = s.lastMilestone;
  const lastPlace = last ? placeName(last.locode, last.locationName) : null;
  const polMissing = !!info.effective.port_of_loading && !s.portOfLoading;
  const podMissing = !!info.effective.port_of_discharge && !s.portOfDischarge;
  const reference = lookup.kind === 'container' ? <Mono className="text-[14px]">{lookup.reference}</Mono> : lookup.reference;

  return (
    <div className="flex flex-col gap-5 border-t border-line pt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-ink">
            {t(`${api.name} answer for `, `Réponse de ${api.name} pour `)}
            <span className="inline-block max-w-full break-words">{reference}</span>
          </div>
          <div className="text-[13px] text-muted">{t(`Received at ${received}, ${lookup.result.events.length} event(s). Times are local to each place.`, `Reçue à ${received}, ${lookup.result.events.length} événement(s). Heures locales de chaque lieu.`)}</div>
        </div>
        <Button size="sm" variant="ghost" onClick={onClear}>
          {t('Clear', 'Effacer')}
        </Button>
      </div>

      <DetailList
        items={[
          {
            label: t('Vessel', 'Navire'),
            value: s.vessel.name ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {s.vessel.name.value}
                {imo ? <Badge tone="neutral">IMO {imo}</Badge> : null}
              </span>
            ) : null,
          },
          { label: t('Voyage', 'Voyage'), value: s.voyage?.value ?? null },
          { label: s.atd ? t('Departed (ATD)', 'Parti (ATD)') : t('Departure (ETD)', 'Départ prévu (ETD)'), value: when(s.atd ?? s.etd) },
          { label: s.ata ? t('Arrived (ATA)', 'Arrivé (ATA)') : t('Arrival (ETA)', 'Arrivée prévue (ETA)'), value: when(s.ata ?? s.eta) },
          {
            label: t('Latest event', 'Dernier événement'),
            value: last ? `${kindLabel(last.kind, lang)}${lastPlace ? t(` at ${lastPlace}`, ` à ${lastPlace}`) : ''}, ${carrierDateTime(last.time, lang, today)}` : t('Nothing has happened yet', 'Rien ne s’est encore produit'),
          },
          ...(s.transhipmentPorts.length ? [{ label: t('Transhipment', 'Transbordement'), value: s.transhipmentPorts.map((c) => placeName(c, null) ?? c).join(', ') }] : []),
        ]}
      />

      {polMissing || podMissing ? (
        <Notice tone="wait" title={t('Ports do not match', 'Les ports ne correspondent pas')}>
          {polMissing && podMissing
            ? t('Neither port of the shipment appears in the carrier’s events: no date is proposed. Check the reference and the ports.', 'Aucun des deux ports de l’expédition n’apparaît dans les événements du transporteur : aucune date n’est proposée. Vérifiez la référence et les ports.')
            : polMissing
              ? t(`The port of loading (${info.effective.port_of_loading}) does not appear in the carrier’s events: no departure date is proposed.`, `Le port de chargement (${info.effective.port_of_loading}) n’apparaît pas dans les événements du transporteur : aucune date de départ n’est proposée.`)
              : t(`The port of discharge (${info.effective.port_of_discharge}) does not appear in the carrier’s events: no arrival date is proposed.`, `Le port de déchargement (${info.effective.port_of_discharge}) n’apparaît pas dans les événements du transporteur : aucune date d’arrivée n’est proposée.`)}
        </Notice>
      ) : null}

      <div>
        <SectionTitle>{t('Proposed changes to the shipment', 'Modifications proposées pour l’expédition')}</SectionTitle>
        <CarrierProposals info={info} lookup={lookup} />
      </div>

      <div>
        <SectionTitle>{t('Steps reported by the carrier', 'Étapes signalées par le transporteur')}</SectionTitle>
        <CarrierTimeline milestones={milestones} showSingleContainer={lookup.kind !== 'container'} />
      </div>

      {imo ? (
        <div className="flex flex-col gap-2.5">
          <SectionTitle>{t('Live AIS position', 'Position AIS en direct')}</SectionTitle>
          <p className="-mt-1 text-[13.5px] text-muted">{t(`${s.vessel.name?.value ?? 'The vessel'} (IMO ${imo}), as named by ${api.name}.`, `${s.vessel.name?.value ?? 'Le navire'} (IMO ${imo}), selon ${api.name}.`)}</p>
          <VesselLinks imo={imo} />
          <LiveAisMap key={imo} imo={imo} mmsi={null} />
        </div>
      ) : null}

      <details className="group text-[13px] text-muted">
        <summary className="cursor-pointer select-none text-[13.5px] text-ink-2 hover:text-ink">{t('Technical details', 'Détails techniques')}</summary>
        <div className="mt-2 flex flex-col gap-1.5">
          <div>
            {t('Standard:', 'Norme :')} {api.standard}
          </div>
          <div className="break-all">
            {t('Request (no credentials in the address):', 'Requête (aucun identifiant dans l’adresse) :')} {lookup.result.requestUrl}
          </div>
          {issues.length ? (
            <div>
              {t('Notes from reading the answer (in English):', 'Remarques sur la lecture de la réponse (en anglais) :')}
              <ul className="ml-4 mt-0.5 list-disc space-y-0.5">
                {issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div>{t('Every event of the answer was read.', 'Tous les événements de la réponse ont été lus.')}</div>
          )}
        </div>
      </details>
    </div>
  );
}
