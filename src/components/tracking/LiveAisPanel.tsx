'use client';
/**
 * Live AIS position from VesselFinder's free embeddable map (opt-in: nothing is loaded from
 * VesselFinder until the user clicks). The embed only ever receives a validated IMO or MMSI.
 */
import { ExternalLink, Radar, Search } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, ButtonLink, Notice } from '@/components/ui/ui';
import type { Shipment } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { marineTrafficUrl, normaliseImo, normaliseMmsi, vesselFinderEmbedUrl, vesselFinderUrl } from '@/lib/tracking/links';

/** Opt-in VesselFinder map for one vessel (validated IMO or MMSI). */
export function LiveAisMap({ imo, mmsi, height = 400 }: { imo: string | null; mmsi: string | null; height?: number }) {
  const { t } = useT();
  const [shown, setShown] = useState(false);
  const [track, setTrack] = useState(false);
  // Only the site address is passed as the embedding page, never the current query string.
  const page = typeof window === 'undefined' ? null : `${window.location.origin}${window.location.pathname}`;
  const doc = useMemo(() => vesselFinderEmbedUrl({ imo, mmsi, height, showTrack: track, embeddingPage: page }), [imo, mmsi, height, track, page]);
  if (!doc) return null;
  const vf = vesselFinderUrl(imo);
  if (!shown) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-lg bg-sunken/70 px-3.5 py-3 ring-1 ring-inset ring-line">
        <div className="text-[14px] text-ink-2">
          {t('See where the vessel really is, from its latest AIS signal. The map loads from VesselFinder (internet connection needed).', "Voir où se trouve réellement le navire, d'après son dernier signal AIS. La carte est chargée depuis VesselFinder (connexion internet nécessaire).")}
        </div>
        <Button variant="primary" size="sm" icon={<Radar size={14} />} onClick={() => setShown(true)}>
          {t('Show live AIS position', 'Afficher la position AIS en direct')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <iframe
        key={doc}
        title={t('Live AIS position (VesselFinder)', 'Position AIS en direct (VesselFinder)')}
        src={doc}
        // The frame is VesselFinder's own page (cross-origin): allow-same-origin gives it VesselFinder's
        // origin, never TradeDesk's, and the sandbox still blocks top-level navigation.
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="strict-origin-when-cross-origin"
        loading="lazy"
        scrolling="no"
        className="w-full rounded-lg border border-line bg-sunken"
        style={{ height: Math.max(400, height) + 6 }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
        <span>{t('Live data from VesselFinder. Their free service is for your own internal business use.', 'Données en direct de VesselFinder. Leur service gratuit est réservé à votre usage professionnel interne.')}</span>
        <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={track} onChange={(e) => setTrack(e.target.checked)} className="accent-[var(--color-accent)]" />
          {t('Show last 24 h track', 'Afficher la trace des dernières 24 h')}
        </label>
      </div>
      {vf ? (
        <div className="text-[13px] text-muted">
          {t('Map blank?', 'Carte vide ?')}{' '}
          <a href={vf} target="_blank" rel="noopener noreferrer" className="text-accent underline-offset-2 hover:underline">
            {t('Open the vessel on VesselFinder', 'Ouvrir le navire sur VesselFinder')}
          </a>
        </div>
      ) : null}
    </div>
  );
}

/** Links to public vessel pages, built only from a valid IMO. */
export function VesselLinks({ imo }: { imo: string | null }) {
  const { t } = useT();
  const vf = vesselFinderUrl(imo);
  const mt = marineTrafficUrl(imo);
  if (!vf && !mt) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {vf ? (
        <ButtonLink href={vf} external size="sm" icon={<ExternalLink size={13} />}>
          VesselFinder
        </ButtonLink>
      ) : null}
      {mt ? (
        <ButtonLink href={mt} external size="sm" icon={<ExternalLink size={13} />}>
          MarineTraffic
        </ButtonLink>
      ) : null}
      <span className="self-center text-[12.5px] text-faint">{t('Opens in a new tab', 'Ouvre un nouvel onglet')}</span>
    </div>
  );
}

type Parsed = { imo: string | null; mmsi: string | null; error: string | null };

function parseVesselId(raw: string, t: (en: string, fr: string) => string): Parsed {
  const s = raw.replace(/^\s*(IMO|MMSI)[\s:#.]*/i, '').replace(/\s+/g, '');
  if (!s) return { imo: null, mmsi: null, error: t('Enter an IMO number (7 digits) or an MMSI (9 digits).', 'Saisissez un numéro IMO (7 chiffres) ou un MMSI (9 chiffres).') };
  if (/^\d{7}$/.test(s)) {
    const imo = normaliseImo(s);
    return imo ? { imo, mmsi: null, error: null } : { imo: null, mmsi: null, error: t('This IMO number fails its check digit: there is probably a typo.', 'Ce numéro IMO ne passe pas le contrôle de la clé : il y a probablement une faute de frappe.') };
  }
  if (/^\d{9}$/.test(s)) {
    const mmsi = normaliseMmsi(s);
    return mmsi ? { imo: null, mmsi, error: null } : { imo: null, mmsi: null, error: t('A ship MMSI starts with a digit from 2 to 7.', "Le MMSI d'un navire commence par un chiffre de 2 à 7.") };
  }
  return { imo: null, mmsi: null, error: t('Enter an IMO number (7 digits) or an MMSI (9 digits).', 'Saisissez un numéro IMO (7 chiffres) ou un MMSI (9 chiffres).') };
}

/** Enter any IMO or MMSI to see the vessel live and open its public pages. Nothing is saved. */
export function TrackAnyVessel() {
  const { t } = useT();
  const [raw, setRaw] = useState<string | null>(null);
  const [result, setResult] = useState<Parsed | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setResult(parseVesselId(raw ?? '', t));
  };
  const ok = result && !result.error;
  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <TextField
          className="flex-1"
          label={t('IMO or MMSI number', 'Numéro IMO ou MMSI')}
          value={raw}
          onChange={(v) => {
            setRaw(v);
            setResult(null);
          }}
          placeholder={t('e.g. IMO 9506291', 'ex. IMO 9506291')}
          hint={t('Found on the booking confirmation or the bill of lading.', 'Indiqué sur la confirmation de réservation ou le connaissement.')}
          error={result?.error ?? undefined}
          mono
        />
        <Button type="submit" variant="secondary" icon={<Search size={14} />} className="sm:mb-[22px]">
          {t('Track', 'Suivre')}
        </Button>
      </form>
      {ok ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2 text-[14px]">
            <Badge tone="ok">{result.imo ? `IMO ${result.imo}` : `MMSI ${result.mmsi}`}</Badge>
            <span className="text-muted">{result.imo ? t('Valid IMO number (check digit correct).', 'Numéro IMO valide (clé de contrôle correcte).') : t('MMSI format is valid (the number itself cannot be checked offline).', 'Format MMSI valide (le numéro lui-même ne peut pas être vérifié hors ligne).')}</span>
          </div>
          <VesselLinks imo={result.imo} />
          <LiveAisMap key={`${result.imo}-${result.mmsi}`} imo={result.imo} mmsi={result.mmsi} />
        </div>
      ) : null}
    </div>
  );
}

/** Edit the vessel identifiers stored on a shipment (validated before saving). */
export function VesselIdForm({ shipment, onDone }: { shipment: Shipment; onDone?: () => void }) {
  const { t } = useT();
  const { store } = useWorkspace();
  const toast = useToast();
  const [imo, setImo] = useState<string | null>(shipment.vessel_imo);
  const [mmsi, setMmsi] = useState<string | null>(shipment.vessel_mmsi);
  const [version] = useState(shipment.record_version);
  const [error, setError] = useState<string | null>(null);
  const imoError = imo && !normaliseImo(imo) ? t('Not a valid IMO number (7 digits, the last one is a check digit).', 'Numéro IMO non valide (7 chiffres, le dernier est une clé de contrôle).') : null;
  const mmsiError = mmsi && !normaliseMmsi(mmsi) ? t('Not a valid ship MMSI (9 digits, starting with 2 to 7).', 'MMSI de navire non valide (9 chiffres, commençant par 2 à 7).') : null;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (imoError || mmsiError) return;
    try {
      store.update('shipments', shipment.shipment_id, { vessel_imo: imo ? normaliseImo(imo) : null, vessel_mmsi: mmsi ? normaliseMmsi(mmsi) : null }, { actor: 'user', source: 'tracking', expectedVersion: version });
      toast(t('Vessel identifiers saved.', 'Identifiants du navire enregistrés.'));
      setError(null);
      onDone?.();
    } catch (err) {
      setError(
        err instanceof ConflictError
          ? t('This shipment was changed elsewhere since you opened it. Close this form, reopen it and enter the numbers again.', "Cette expédition a été modifiée ailleurs depuis l'ouverture. Fermez ce formulaire, rouvrez-le et saisissez à nouveau les numéros.")
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={t('IMO number', 'Numéro IMO')} value={imo} onChange={setImo} placeholder="9506291" error={imoError ?? undefined} mono />
        <TextField label="MMSI" value={mmsi} onChange={setMmsi} placeholder="563012345" error={mmsiError ?? undefined} mono />
      </div>
      {error ? <Notice tone="alert">{error}</Notice> : null}
      <div className="flex justify-end gap-2">
        {onDone ? (
          <Button size="sm" variant="ghost" onClick={onDone}>
            {t('Cancel', 'Annuler')}
          </Button>
        ) : null}
        <Button type="submit" size="sm" variant="primary" disabled={!!imoError || !!mmsiError}>
          {t('Save', 'Enregistrer')}
        </Button>
      </div>
    </form>
  );
}
