'use client';
/**
 * What to ask the carrier: a container number (picked from the shipment or typed), the B/L or the
 * booking number. Checked before any call (ISO 6346 check digit for containers). Also offers the
 * carrier's public tracking page, which needs no credentials.
 */
import { Copy, ExternalLink, Loader2, Search } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Button, ButtonLink, Segmented, cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { checkReference, isApiCarrier, type CarrierChoice, type ReferenceKind } from '@/lib/tracking/carrierApply';
import { CARRIER_APIS, carrierTrackingLink } from '@/lib/tracking/carriers';
import { CARRIER_TRACKING_PAGES, validContainerNumber } from '@/lib/tracking/links';
import type { VoyageInfo } from '@/lib/tracking/voyages';

const CHIPS_SHOWN = 6;

export function carrierDisplayName(choice: CarrierChoice): string {
  return isApiCarrier(choice) ? CARRIER_APIS[choice].name : (CARRIER_TRACKING_PAGES.find((p) => p.key === choice)?.name ?? choice);
}

function defaults(info: VoyageInfo): { kind: ReferenceKind; values: Record<ReferenceKind, string | null> } {
  const containers = info.containers.map((c) => c.container_number);
  const container = containers.find((c) => validContainerNumber(c)) ?? containers[0] ?? null;
  const bl = info.shipment.bill_of_lading_reference ?? null;
  const booking = info.booking?.booking_reference ?? null;
  const kind: ReferenceKind = container ? 'container' : bl ? 'bl' : booking ? 'booking' : 'container';
  return { kind, values: { container: container ? (validContainerNumber(container) ?? container) : null, bl, booking } };
}

export function ContainerLookup({
  info,
  carrier,
  canFetch,
  busy,
  primary,
  initial,
  onFetch,
}: {
  info: VoyageInfo;
  carrier: CarrierChoice;
  canFetch: boolean;
  busy: boolean;
  primary: boolean;
  initial?: { kind: ReferenceKind; reference: string } | null;
  onFetch: (kind: ReferenceKind, value: string) => void;
}) {
  const { t } = useT();
  const toast = useToast();
  const groupId = useId();
  const [state, setState] = useState(() => {
    const d = defaults(info);
    return initial ? { kind: initial.kind, values: { ...d.values, [initial.kind]: initial.reference } } : d;
  });
  const [tried, setTried] = useState(false);
  const [allChips, setAllChips] = useState(false);
  const { kind, values } = state;
  const value = values[kind];
  const check = checkReference(kind, value);
  const name = carrierDisplayName(carrier);
  const api = isApiCarrier(carrier);

  // Errors show after a first attempt, or as soon as a container number has all its characters.
  const showError = tried || (kind === 'container' && (value ?? '').replace(/[\s\-./]/g, '').length >= 11);
  const error =
    !showError || !check.problem
      ? undefined
      : check.problem === 'empty'
        ? kind === 'container'
          ? t('Enter a container number.', 'Saisissez un numéro de conteneur.')
          : kind === 'bl'
            ? t('Enter the B/L number.', 'Saisissez le numéro de B/L.')
            : t('Enter the booking number.', 'Saisissez le numéro de réservation.')
        : check.problem === 'container_check_digit'
          ? t('Not a valid container number: the last digit (ISO 6346 check digit) does not match. Check it on the B/L.', 'Numéro de conteneur non valide : le dernier chiffre (clé de contrôle ISO 6346) ne correspond pas. Vérifiez-le sur le B/L.')
          : check.problem === 'container_format'
            ? t('A container number is 4 letters (the 4th is U, J, Z or R) and 7 digits.', 'Un numéro de conteneur compte 4 lettres (la 4e est U, J, Z ou R) et 7 chiffres.')
            : t('Letters, digits and dashes only, 4 to 35 characters.', 'Lettres, chiffres et tirets uniquement, de 4 à 35 caractères.');

  const setValue = (v: string | null) => setState((s) => ({ ...s, values: { ...s.values, [s.kind]: v } }));
  const setKind = (k: ReferenceKind) => {
    setState((s) => ({ ...s, kind: k }));
    setTried(false);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!api || !canFetch || busy) return;
    setTried(true);
    if (check.value) onFetch(kind, check.value);
  };

  // Public tracking page: pre-filled only where the URL format was verified (Maersk containers).
  const link = carrierTrackingLink(carrier, kind === 'container' ? check.value : null);
  const prefilled = carrier === 'maersk' && kind === 'container' && !!check.value;
  const copy = async () => {
    if (!check.value) return;
    try {
      await navigator.clipboard.writeText(check.value);
      toast(t(`${check.value} copied: paste it on the ${name} page.`, `${check.value} copié : collez-le sur la page de ${name}.`));
    } catch {
      toast(t('Copy failed: select the number and copy it by hand.', 'Échec de la copie : sélectionnez le numéro et copiez-le à la main.'), 'alert');
    }
  };

  const containers = info.containers;
  // The B/L or booking reference recorded on the shipment, offered back when the field was changed.
  const recorded = kind === 'bl' ? info.shipment.bill_of_lading_reference : kind === 'booking' ? (info.booking?.booking_reference ?? null) : null;
  const chips = allChips ? containers : containers.slice(0, CHIPS_SHOWN);
  const kindLabel = kind === 'container' ? t('Container number', 'Numéro de conteneur') : kind === 'bl' ? t('B/L number', 'Numéro de B/L') : t('Carrier booking number', 'Numéro de réservation du transporteur');

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span id={groupId} className="text-[14px] font-medium text-ink-2">
          {t('Search by', 'Rechercher par')}
        </span>
        <div role="group" aria-labelledby={groupId}>
          <Segmented<ReferenceKind>
            size="sm"
            value={kind}
            onChange={setKind}
            options={[
              { key: 'container', label: t('Container', 'Conteneur') },
              { key: 'bl', label: 'B/L' },
              { key: 'booking', label: t('Booking', 'Réservation') },
            ]}
          />
        </div>
      </div>

      <TextField
        label={kindLabel}
        value={value}
        onChange={setValue}
        mono={kind === 'container'}
        placeholder={kind === 'container' ? t('e.g. MSKU1234565', 'ex. MSKU1234565') : kind === 'bl' ? t('e.g. 254123456', 'ex. 254123456') : t('e.g. 254987654', 'ex. 254987654')}
        error={error}
        hint={
          kind === 'container'
            ? t('11 characters: 4 letters and 7 digits; the last digit is a check digit.', '11 caractères : 4 lettres et 7 chiffres ; le dernier chiffre est une clé de contrôle.')
            : kind === 'booking'
              ? t('The line’s own booking number (on its booking confirmation), not the forwarder’s reference.', 'Le numéro de réservation de la compagnie (sur sa confirmation), pas la référence du transitaire.')
              : t('As printed on the bill of lading.', 'Tel qu’imprimé sur le connaissement.')
        }
      />

      {kind === 'container' && containers.length ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-muted">{t('Containers on this shipment', 'Conteneurs de cette expédition')}</span>
          <div className="flex flex-wrap gap-1.5">
            {chips.map((c) => {
              const valid = validContainerNumber(c.container_number);
              const selected = !!valid && valid === check.value;
              return (
                <button
                  key={c.container_id}
                  type="button"
                  aria-pressed={selected}
                  title={valid ? undefined : t('Check digit wrong: check the number on the B/L', 'Clé de contrôle incorrecte : vérifiez le numéro sur le B/L')}
                  onClick={() => {
                    setValue(valid ?? c.container_number);
                    setTried(true);
                  }}
                  className={cx(
                    'inline-flex h-8 items-center rounded-full px-2.5 font-mono text-[13px] ring-1 ring-inset transition-colors',
                    selected ? 'bg-accent-soft text-accent ring-accent/40' : valid ? 'bg-sunken text-ink-2 ring-line hover:text-ink hover:ring-line-strong' : 'bg-alert-soft text-alert ring-alert/30',
                  )}
                >
                  {c.container_number}
                </button>
              );
            })}
            {containers.length > CHIPS_SHOWN ? (
              <button type="button" onClick={() => setAllChips((a) => !a)} className="inline-flex h-8 items-center rounded-full px-2.5 text-[13.5px] text-accent hover:underline">
                {allChips ? t('Show fewer', 'Afficher moins') : t(`${containers.length - CHIPS_SHOWN} more`, `${containers.length - CHIPS_SHOWN} de plus`)}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {recorded && value !== recorded ? (
        <button type="button" className="self-start text-[13.5px] text-accent hover:underline" onClick={() => setValue(recorded)}>
          {kind === 'bl' ? t(`Use the shipment’s B/L (${recorded})`, `Utiliser le B/L de l’expédition (${recorded})`) : t(`Use the booking reference (${recorded})`, `Utiliser la référence de réservation (${recorded})`)}
        </button>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {api ? (
          <Button type="submit" size="sm" variant={primary ? 'primary' : 'secondary'} disabled={!canFetch || busy} icon={busy ? <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden /> : <Search size={14} aria-hidden />}>
            {busy ? t(`Asking ${name}…`, `Interrogation de ${name}…`) : t(`Ask ${name}`, `Interroger ${name}`)}
          </Button>
        ) : null}
        {link ? (
          <ButtonLink href={link} external size="sm" variant={api ? 'ghost' : 'secondary'} icon={<ExternalLink size={13} aria-hidden />}>
            {t(`Open on ${name}’s site`, `Ouvrir chez ${name}`)}
          </ButtonLink>
        ) : null}
        {link && !prefilled && check.value ? (
          <Button size="sm" variant="ghost" icon={<Copy size={13} aria-hidden />} onClick={copy}>
            {t('Copy the number', 'Copier le numéro')}
          </Button>
        ) : null}
      </div>
      {api && !canFetch ? (
        <p className="-mt-1 text-[13.5px] text-muted">{t(`Enter your ${name} credentials above to ask its API, or open its tracking page (no credentials needed).`, `Saisissez vos identifiants ${name} ci-dessus pour interroger son API, ou ouvrez sa page de suivi (sans identifiants).`)}</p>
      ) : link && !prefilled ? (
        <p className="-mt-1 text-[13.5px] text-muted">{t(`The ${name} page opens without the number: paste it there.`, `La page de ${name} s’ouvre sans le numéro : collez-le.`)}</p>
      ) : null}
    </form>
  );
}
