'use client';
/**
 * Live container tracking through the carrier's own Track & Trace API (DCSA), with the trader's
 * own credentials held in this tab only. Choose the carrier, enter the credentials once, pick a
 * container (or the B/L or booking number), ask the carrier, then tick the changes to apply.
 * Nothing is applied automatically. Without credentials, the carrier's tracking page is one click
 * away.
 */
import { useEffect, useRef, useState } from 'react';
import { SelectField } from '@/components/ui/fields';
import { Notice } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { CARRIER_CHOICES, guessCarrier, isApiCarrier, referencesFor, type CarrierChoice, type ReferenceKind } from '@/lib/tracking/carrierApply';
import { CARRIER_APIS, CARRIER_ERROR_LABELS, CarrierTrackingError, fetchCarrierEvents, type CarrierErrorCode, type CarrierKey } from '@/lib/tracking/carriers';
import { getCarrierCredentials } from '@/lib/tracking/carrierSession';
import { summarise } from '@/lib/tracking/dcsa';
import type { VoyageInfo } from '@/lib/tracking/voyages';
import { CarrierCredentialsPanel, useCarrierSession } from './CarrierCredentialsPanel';
import { CarrierResult } from './CarrierResult';
import { ContainerLookup, carrierDisplayName } from './ContainerLookup';
import { getCarrierLookup, setCarrierLookup, type CarrierLookup } from './lookupCache';
import { errorHelp } from './text';

type Failure = { code: CarrierErrorCode | 'unknown'; status: number | null; retryAfter: number | null; carrier: CarrierKey };

export function CarrierTrackingPanel({ info }: { info: VoyageInfo }) {
  const { t, lang } = useT();
  const { workspace } = useWorkspace();
  const session = useCarrierSession();
  const id = info.shipment.shipment_id;
  const line = info.effective.shipping_line;
  const guessed = guessCarrier(line);
  const [choice, setChoice] = useState<CarrierChoice | null>(() => getCarrierLookup(id)?.carrier ?? guessed ?? (session.carriers.length === 1 ? session.carriers[0] : null));
  const [lookup, setLookup] = useState<CarrierLookup | null>(() => getCarrierLookup(id));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const api = isApiCarrier(choice) ? CARRIER_APIS[choice] : null;
  const held = !!api && session.carriers.includes(api.key);

  const ask = async (kind: ReferenceKind, value: string) => {
    if (!api || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const result = await fetchCarrierEvents(api.key, referencesFor(kind, value), getCarrierCredentials(api.key) ?? {});
      const summary = summarise(result.events, { portOfLoading: info.effective.port_of_loading, portOfDischarge: info.effective.port_of_discharge });
      const next: CarrierLookup = { carrier: api.key, kind, reference: value, result, summary };
      setCarrierLookup(id, next);
      if (alive.current) setLookup(next);
    } catch (err) {
      // Never logged: the error carries a code and a status, no credential and no response body.
      const f: Failure = err instanceof CarrierTrackingError ? { code: err.code, status: err.status, retryAfter: err.retryAfterSeconds, carrier: api.key } : { code: 'unknown', status: null, retryAfter: null, carrier: api.key };
      if (alive.current) setFailure(f);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const clear = () => {
    setCarrierLookup(id, null);
    setLookup(null);
  };

  const failureTitle = failure ? (failure.code === 'unknown' ? t('The carrier could not be asked.', 'Le transporteur n’a pas pu être interrogé.') : CARRIER_ERROR_LABELS[failure.code][lang]) : null;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[14px] leading-snug text-ink-2">
        {t(
          'Ask the shipping line directly: its Track & Trace API gives the container’s steps, the vessel and the ETA. Nothing changes on the shipment until you tick and apply.',
          'Interrogez directement la compagnie maritime : son API Track & Trace donne les étapes du conteneur, le navire et l’ETA. Rien ne change sur l’expédition tant que vous n’avez pas coché et appliqué.',
        )}
      </p>

      {workspace === 'demo' ? (
        <Notice tone="neutral">{t('Demo shipments, lines and containers are fictional: a carrier will not find them. Try a real container number of your own.', 'Les expéditions, compagnies et conteneurs de démonstration sont fictifs : un transporteur ne les trouvera pas. Essayez avec un vrai numéro de conteneur.')}</Notice>
      ) : null}

      <SelectField<CarrierChoice>
        label={t('Carrier', 'Transporteur')}
        value={choice}
        placeholder={t('Choose the carrier', 'Choisissez le transporteur')}
        onChange={(v) => {
          setChoice(v);
          setFailure(null);
        }}
        options={CARRIER_CHOICES.map((c) => ({ value: c, label: isApiCarrier(c) ? carrierDisplayName(c) : t(`${carrierDisplayName(c)} (tracking page only)`, `${carrierDisplayName(c)} (page de suivi seulement)`) }))}
        hint={
          line
            ? guessed
              ? t(`Line on this shipment: ${line}.`, `Compagnie de cette expédition : ${line}.`)
              : t(`Line on this shipment: ${line} (no API known for it).`, `Compagnie de cette expédition : ${line} (aucune API connue).`)
            : t('No shipping line recorded on this shipment.', 'Aucune compagnie maritime renseignée sur cette expédition.')
        }
      />

      {api ? <CarrierCredentialsPanel key={api.key} carrier={api.key} /> : null}
      {choice === 'msc' ? <Notice tone="neutral">{t('TradeDesk has no MSC tracking API: open its tracking page and paste the number there.', 'TradeDesk n’a pas d’API de suivi MSC : ouvrez sa page de suivi et collez-y le numéro.')}</Notice> : null}

      {choice ? (
        <ContainerLookup
          key={id}
          info={info}
          carrier={choice}
          canFetch={held}
          busy={busy}
          primary={held && !lookup}
          initial={lookup ? { kind: lookup.kind, reference: lookup.reference } : null}
          onFetch={ask}
        />
      ) : (
        <p className="text-[13.5px] text-muted">{t('Choose the carrier to ask its API or open its tracking page.', 'Choisissez le transporteur pour interroger son API ou ouvrir sa page de suivi.')}</p>
      )}

      <div role="status" aria-live="polite" className="empty:hidden">
        {failure && failureTitle ? (
          <Notice tone={failure.code === 'network' || failure.code === 'rate_limited' ? 'wait' : 'alert'} title={failureTitle}>
            {errorHelp(failure.code, failure.carrier, failure.retryAfter, t, lang)}
            {failure.status !== null ? <span className="text-muted"> {t(`(HTTP ${failure.status})`, `(HTTP ${failure.status})`)}</span> : null}
          </Notice>
        ) : null}
      </div>

      {lookup ? <CarrierResult info={info} lookup={lookup} onClear={clear} /> : null}
    </div>
  );
}
