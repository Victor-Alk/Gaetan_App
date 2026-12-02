'use client';
/**
 * Detail of one voyage: progress and ETA history, route facts, containers, live AIS position and
 * the tracking log. Everything about position is labelled as estimated from the schedule.
 */
import { Anchor, Check, Copy, ExternalLink, Info, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, ButtonLink, DetailList, Mono, Notice, SectionTitle, Tabs, cx } from '@/components/ui/ui';
import { diffDays } from '@/lib/dates';
import { label, ShipmentStatus, TrackingEventType } from '@/lib/domain/enums';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { MAX_PLAUSIBLE_SPEED_KN, MIN_PLAUSIBLE_SPEED_KN } from '@/lib/tracking/estimate';
import { CARRIER_TRACKING_PAGES, normaliseImo, normaliseMmsi, safeExternalUrl, validContainerNumber } from '@/lib/tracking/links';
import { WEST_AFRICAN_PORTS } from '@/lib/tracking/searoute';
import { shortPortName, type VoyageInfo } from '@/lib/tracking/voyages';
import { CarrierTrackingPanel } from './carrier/CarrierTrackingPanel';
import { LiveAisMap, TrackAnyVessel, VesselIdForm, VesselLinks } from './LiveAisPanel';
import { RouteProgress, SlipBadge, StatusBadge, daysText, routeIssueText } from './parts';

type TabKey = 'voyage' | 'containers' | 'carrier' | 'live' | 'log';

export function VoyageDetail({ info, onAddUpdate }: { info: VoyageInfo; onAddUpdate: () => void }) {
  const { t, lang } = useT();
  const { settings } = useWorkspace();
  const [tab, setTab] = useState<TabKey>('voyage');
  const s = info.effective;
  const r = info.routing.route;
  const from = r?.from ?? info.routing.pol;
  const to = r?.to ?? info.routing.pod;
  const filled = Object.entries(info.filledFrom).filter(([, v]) => v === 'booking').map(([k]) => k);
  const e = info.estimate;
  const dep = info.shipment.actual_departure ?? s.estimated_departure;
  const arr = info.shipment.actual_arrival ?? s.estimated_arrival;
  const pct = info.arrived ? 100 : e ? Math.round(e.progress * 100) : null;
  const { today } = useWorkspace();
  const day = (iso: string | null | undefined) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
  const elapsed = e?.departureDate && e.eta && e.phase === 'at_sea' ? { day: Math.max(0, diffDays(e.departureDate, today)), of: diffDays(e.departureDate, e.eta) } : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 truncate text-[18px] font-semibold tracking-[-0.01em] text-ink">{s.vessel_name ?? t('Vessel not named yet', 'Navire pas encore nommé')}</h2>
          <StatusBadge info={info} />
        </div>
        <div className="text-[13px] text-muted">
          {t('Voyage', 'Voyage')} {s.voyage_number ?? '—'}
          {s.shipping_line ? `, ${s.shipping_line}` : ''}
        </div>
      </div>

      {/* The voyage as a line from port to port */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13.5px]">
          <span className="font-medium text-ink">{from ? shortPortName(from.name) : (s.port_of_loading ?? '—')}</span>
          {r?.transhipment ? <span className="text-[12.5px] text-muted" title={t('Transhipment port', 'Port de transbordement')}>{t(`via ${shortPortName(r.transhipment.name)}`, `via ${shortPortName(r.transhipment.name)}`)}</span> : null}
          <span className="font-medium text-ink">{to ? shortPortName(to.name) : (s.port_of_discharge ?? '—')}</span>
        </div>
        <RouteProgress info={info} size="md" />
        <div className="flex items-start justify-between gap-3 text-[12.5px]">
          <span className="whitespace-nowrap text-muted">
            {info.shipment.actual_departure ? t(`Sailed ${day(dep)}`, `Parti le ${day(dep)}`) : t(`Departs ${day(dep)}`, `Départ le ${day(dep)}`)}
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            {info.arrived ? t(`Arrived ${day(arr)}`, `Arrivé le ${day(arr)}`) : `ETA ${day(arr)}`}
            {!info.arrived ? <SlipBadge days={info.eta.slipDays} alertDays={settings.tracking.eta_slip_alert_days} /> : null}
          </span>
        </div>
        {elapsed ? <div className="text-[12.5px] text-muted font-tabular">{t(`Day ${elapsed.day} of ${elapsed.of} at sea, ${pct}% of the route`, `Jour ${elapsed.day} sur ${elapsed.of} en mer, ${pct} % du trajet`)}</div> : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={onAddUpdate}>
          {t('Add update', 'Ajouter une mise à jour')}
        </Button>
        {info.deal ? (
          <ButtonLink size="sm" href={routes.deal(info.deal.deal_id, 'shipments')}>
            {t('Deal', 'Affaire')} {info.deal.deal_reference}
          </ButtonLink>
        ) : null}
      </div>
      {filled.length ? (
        <div className="-mt-2 text-[12.5px] text-muted">
          {t('Vessel, ports or dates missing on the shipment are taken from the booking.', "Le navire, les ports ou les dates absents de l'expédition sont repris de la réservation.")}
        </div>
      ) : null}

      <div className="flex flex-col gap-4">
        <Tabs<TabKey>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'voyage', label: t('Voyage', 'Voyage') },
            { key: 'containers', label: t('Containers', 'Conteneurs'), count: info.containers.length },
            { key: 'carrier', label: t('Carrier', 'Transporteur') },
            { key: 'live', label: t('Live', 'En direct') },
            { key: 'log', label: t('Updates', 'Mises à jour'), count: info.events.length },
          ]}
        />

        {tab === 'voyage' ? <VoyageTab info={info} /> : null}
        {tab === 'containers' ? <ContainersTab info={info} /> : null}
        {tab === 'carrier' ? <CarrierTrackingPanel info={info} /> : null}
        {tab === 'live' ? <LiveTab info={info} /> : null}
        {tab === 'log' ? <LogTab info={info} onAddUpdate={onAddUpdate} /> : null}
      </div>
    </div>
  );
}

function VoyageTab({ info }: { info: VoyageInfo }) {
  const { t, lang } = useT();
  const { settings } = useWorkspace();
  const s = info.effective;
  const e = info.estimate;
  const r = info.routing.route;
  const alertDays = settings.tracking.eta_slip_alert_days;
  const dep = info.shipment.actual_departure;
  const nm = (v: number | null | undefined) => (v === null || v === undefined ? null : `${fmtNumber(Math.round(v), lang, 0)} ${t('nm', 'nq')}`);
  const westAfricaCape = r && r.passages.some((p) => p.en === 'Cape of Good Hope') && (WEST_AFRICAN_PORTS.has(r.from.code) || WEST_AFRICAN_PORTS.has(r.to.code));
  const method =
    e?.method === 'assumed_speed' && e.assumedSpeedKn
      ? t(`No usable ETA: distance sailed assumes ${e.assumedSpeedKn} kn.`, `Pas d'ETA exploitable : la distance parcourue suppose ${e.assumedSpeedKn} nœuds.`)
      : e?.method === 'unknown_departure'
        ? t('No departure date recorded: shown at the port of loading.', 'Aucune date de départ enregistrée : affiché au port de chargement.')
        : e && !e.departureIsActual && info.departed
          ? t('Departure date not confirmed: the planned date is used.', 'Date de départ non confirmée : la date prévue est utilisée.')
          : '';

  return (
    <div className="flex flex-col gap-6">
      <DetailList
        items={[
          { label: dep ? t('Departed (ATD)', 'Parti (ATD)') : t('Departure (ETD)', 'Départ prévu (ETD)'), value: fmtDate(dep ?? s.estimated_departure, lang) },
          {
            label: info.shipment.actual_arrival ? t('Arrived (ATA)', 'Arrivé (ATA)') : t('Arrival (ETA)', 'Arrivée prévue (ETA)'),
            value: (
              <span className="flex flex-col gap-0.5">
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {fmtDate(info.shipment.actual_arrival ?? s.estimated_arrival, lang)}
                  <SlipBadge days={info.eta.slipDays} alertDays={alertDays} />
                </span>
                {!info.arrived && e?.daysToEta !== null && e?.daysToEta !== undefined ? <span className={cx('text-[12.5px]', e.daysToEta < 0 ? 'font-medium text-alert' : 'text-muted')}>{daysText(e.daysToEta, lang)}</span> : null}
                {info.eta.originalEta && info.eta.originalEta !== (info.shipment.actual_arrival ?? s.estimated_arrival) ? (
                  <span className="text-[12.5px] text-muted">
                    {t('First announced', 'Annoncée au départ')} {fmtDate(info.eta.originalEta, lang)}
                  </span>
                ) : null}
                {info.eta.arrivalDelayDays ? (
                  <span className="text-[12.5px] text-muted">{info.eta.arrivalDelayDays > 0 ? t(`${info.eta.arrivalDelayDays} day(s) later than first announced`, `${info.eta.arrivalDelayDays} jour(s) plus tard qu'annoncé`) : t(`${-info.eta.arrivalDelayDays} day(s) earlier than first announced`, `${-info.eta.arrivalDelayDays} jour(s) plus tôt qu'annoncé`)}</span>
                ) : null}
              </span>
            ),
          },
        ]}
      />

      {e?.phase === 'eta_passed' ? (
        <Notice tone="wait" title={t('ETA passed, arrival not recorded', 'ETA dépassée, arrivée non enregistrée')}>
          {t('Ask the line or the forwarder for the arrival date or a new ETA, then add an update.', "Demandez la date d'arrivée ou une nouvelle ETA à la compagnie ou au transitaire, puis ajoutez une mise à jour.")}
        </Notice>
      ) : null}

      {/* Route facts */}
      <div>
        <SectionTitle>{t('Estimated route', 'Route estimée')}</SectionTitle>
        {r && e ? (
          <div className="flex flex-col gap-4">
            <p className="flex gap-2 text-[12.5px] leading-snug text-muted">
              <Info size={14} className="mt-[1px] shrink-0 text-info" />
              <span>
                {t('Position estimated from the schedule, not a live AIS position.', "Position estimée d'après le calendrier, pas une position AIS en direct.")} {method}
              </span>
            </p>
            <DetailList
              items={[
                { label: t('Distance (estimated)', 'Distance (estimée)'), value: nm(r.distanceNm) },
                { label: t('Sailed / remaining', 'Parcouru / restant'), value: info.departed && !info.arrived ? `${nm(e.distanceSailedNm)} / ${nm(e.distanceRemainingNm)}` : info.arrived ? t('Voyage completed', 'Voyage terminé') : t('Not departed yet', 'Pas encore parti') },
                {
                  label: info.departed ? t('Average speed needed for this ETA', 'Vitesse moyenne nécessaire pour cette ETA') : t('Average speed implied by the schedule', 'Vitesse moyenne impliquée par le calendrier'),
                  value: e.impliedSpeedKn !== null ? `${fmtNumber(e.impliedSpeedKn, lang, 1)} ${t('kn', 'nœuds')}` : null,
                },
                { label: t('Via', 'Via'), value: r.passages.length ? r.passages.map((p) => p[lang]).join(', ') : t('Direct coastal route', 'Route côtière directe') },
              ]}
            />
            {e.etaConsistent === false && e.impliedSpeedKn !== null ? (
              <Notice tone="wait" title={t('Check this ETA', 'Vérifiez cette ETA')}>
                {e.impliedSpeedKn > MAX_PLAUSIBLE_SPEED_KN
                  ? t(
                      `To arrive on this date the vessel would have to average ${fmtNumber(e.impliedSpeedKn, lang, 1)} kn, faster than cargo ships usually sail (${MIN_PLAUSIBLE_SPEED_KN}–${MAX_PLAUSIBLE_SPEED_KN} kn). The ETA or the departure date may be wrong.`,
                      `Pour arriver à cette date, le navire devrait faire en moyenne ${fmtNumber(e.impliedSpeedKn, lang, 1)} nœuds, plus vite qu'un cargo n'avance habituellement (${MIN_PLAUSIBLE_SPEED_KN}–${MAX_PLAUSIBLE_SPEED_KN} nœuds). L'ETA ou la date de départ est peut-être erronée.`,
                    )
                  : t(
                      `This ETA means an average of only ${fmtNumber(e.impliedSpeedKn, lang, 1)} kn (usual range ${MIN_PLAUSIBLE_SPEED_KN}–${MAX_PLAUSIBLE_SPEED_KN} kn). It may include long port stays or a transhipment wait; confirm with the line.`,
                      `Cette ETA correspond à une moyenne de seulement ${fmtNumber(e.impliedSpeedKn, lang, 1)} nœuds (habituellement ${MIN_PLAUSIBLE_SPEED_KN}–${MAX_PLAUSIBLE_SPEED_KN} nœuds). Elle inclut peut-être de longues escales ou une attente de transbordement ; confirmez auprès de la compagnie.`,
                    )}
              </Notice>
            ) : null}
            <p className="text-[12.5px] leading-snug text-muted">
              {westAfricaCape
                ? t('Estimated route round the Cape of Good Hope, the usual routing of container services between West Africa and Asia. The real track depends on the line’s service.', 'Route estimée par le cap de Bonne-Espérance, l’itinéraire habituel des services conteneurs entre l’Afrique de l’Ouest et l’Asie. Le trajet réel dépend du service de la compagnie.')
                : t('Estimated route: shortest sea route between the ports. The real track depends on the line’s service.', 'Route estimée : route maritime la plus courte entre les ports. Le trajet réel dépend du service de la compagnie.')}
              {info.routing.transhipmentUnknown ? ` ${t(`Transhipment port “${info.effective.transhipment_port}” is not in the catalogue: drawn direct.`, `Port de transbordement « ${info.effective.transhipment_port} » absent du catalogue : tracé en direct.`)}` : ''}
            </p>
          </div>
        ) : (
          <Notice tone="neutral">{routeIssueText(info.routing.issue ?? 'unreachable', info, t)}</Notice>
        )}
      </div>

      <FreeTimeBlock info={info} />
      <EtaTimeline info={info} />
    </div>
  );
}

function FreeTimeBlock({ info }: { info: VoyageInfo }) {
  const { t, lang } = useT();
  const f = info.freeTime;
  if (f.state === 'not_applicable' && info.shipment.free_time_days === null) return null;
  let tone: 'ok' | 'wait' | 'alert' | 'neutral' | 'info' = 'neutral';
  let title = '';
  let body = '';
  switch (f.state) {
    case 'running':
      tone = 'ok';
      title = t(`${f.daysRemaining} day(s) of free time left`, `${f.daysRemaining} jour(s) de temps libre restant(s)`);
      body = t(`Free time ends around ${fmtDate(f.endDate, lang)} (${f.freeDays} days from arrival).`, `Le temps libre se termine vers le ${fmtDate(f.endDate, lang)} (${f.freeDays} jours après l'arrivée).`);
      break;
    case 'ending_soon':
      tone = 'wait';
      title = f.daysRemaining === 0 ? t('Free time ends today', "Le temps libre se termine aujourd'hui") : t(`Free time ends in ${f.daysRemaining} day(s)`, `Le temps libre se termine dans ${f.daysRemaining} jour(s)`);
      body = t(`Last free day around ${fmtDate(f.endDate, lang)}. Make sure the containers are collected and returned in time.`, `Dernier jour libre vers le ${fmtDate(f.endDate, lang)}. Assurez-vous que les conteneurs sont retirés et restitués à temps.`);
      break;
    case 'over':
      tone = 'alert';
      title = t(`${f.daysOver} day(s) beyond free time: check demurrage with the line`, `${f.daysOver} jour(s) au-delà du temps libre : vérifiez les surestaries avec la compagnie`);
      body = t(`Free time ended around ${fmtDate(f.endDate, lang)}.`, `Le temps libre s'est terminé vers le ${fmtDate(f.endDate, lang)}.`);
      break;
    case 'projected':
      tone = 'info';
      title = t(`${f.freeDays} days of free time after arrival`, `${f.freeDays} jours de temps libre après l'arrivée`);
      body = t(`If the vessel arrives on its ETA, free time would end around ${fmtDate(f.endDate, lang)}.`, `Si le navire arrive à l'ETA, le temps libre se terminerait vers le ${fmtDate(f.endDate, lang)}.`);
      break;
    case 'days_unknown':
      title = t('Free time not recorded', 'Temps libre non renseigné');
      body = t('Add the free days agreed with the line on the shipment to follow the deadline.', "Ajoutez sur l'expédition les jours libres convenus avec la compagnie pour suivre l'échéance.");
      break;
    case 'arrival_date_missing':
      title = t('Arrival date not recorded', "Date d'arrivée non enregistrée");
      body = t('Add an arrival update to start counting free time.', 'Ajoutez une mise à jour « Arrivée » pour commencer le décompte du temps libre.');
      break;
    case 'closed':
      tone = 'ok';
      title = t('Delivered', 'Livré');
      body = t('Containers delivered: free time is no longer followed here.', "Conteneurs livrés : le temps libre n'est plus suivi ici.");
      break;
    default:
      title = t(`${info.shipment.free_time_days} days of free time after arrival`, `${info.shipment.free_time_days} jours de temps libre après l'arrivée`);
      body = t('The end date will show once an ETA or the arrival is known.', "La date de fin s'affichera dès qu'une ETA ou l'arrivée sera connue.");
  }
  const note = f.state !== 'closed' ? t('Counted from the arrival date; lines count differently, so check the exact terms with the line.', "Compté à partir de la date d'arrivée ; chaque compagnie compte différemment, vérifiez les conditions exactes avec elle.") : '';
  return (
    <div>
      <SectionTitle>{t('Free time at destination', 'Temps libre à destination')}</SectionTitle>
      {tone === 'wait' || tone === 'alert' ? (
        <Notice tone={tone} title={title}>
          {body} {note}
        </Notice>
      ) : (
        <div className="text-[13.5px]">
          <div className={cx('font-medium', tone === 'ok' ? 'text-ok' : 'text-ink')}>{title}</div>
          <p className="mt-0.5 text-[13px] text-ink-2">{body}</p>
          {note ? <p className="mt-1 text-[12.5px] text-muted">{note}</p> : null}
        </div>
      )}
    </div>
  );
}

function EtaTimeline({ info }: { info: VoyageInfo }) {
  const { t, lang } = useT();
  const { settings } = useWorkspace();
  const pts = info.eta.points;
  return (
    <div>
      <SectionTitle>{t('ETA history', 'Historique des ETA')}</SectionTitle>
      {pts.length === 0 ? (
        <p className="text-[13px] text-muted">{t('No ETA received yet.', 'Aucune ETA reçue pour le moment.')}</p>
      ) : (
        <ol className="relative ml-1.5 border-l border-line pl-4">
          {pts.map((p, i) => (
            <li key={`${p.eventId ?? 'orig'}-${i}`} className="relative pb-3 last:pb-0">
              <span className={cx('absolute -left-[21px] top-1 size-2.5 rounded-full ring-2 ring-surface', i === pts.length - 1 ? 'bg-accent' : 'bg-line-strong')} />
              <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                <span className="font-medium text-ink">ETA {fmtDate(p.eta, lang)}</span>
                {p.kind === 'original' ? <Badge tone="neutral">{t('first announced', 'annonce initiale')}</Badge> : <SlipBadge days={p.changeDays} alertDays={settings.tracking.eta_slip_alert_days} />}
              </div>
              <div className="text-[12px] text-muted">
                {p.reportedOn ? t(`Received ${fmtDate(p.reportedOn, lang)}`, `Reçue le ${fmtDate(p.reportedOn, lang)}`) : t('Date received not recorded', 'Date de réception non enregistrée')}
                {p.source ? `, ${sourceLabel(p.source, t)}` : ''}
              </div>
              {p.notes ? <div className="text-[12px] text-ink-2">{p.notes}</div> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function sourceLabel(source: string, t: (en: string, fr: string) => string): string {
  switch (source) {
    case 'manual':
      return t('entered by you', 'saisie par vous');
    case 'document':
      return t('from a document', "d'un document");
    case 'email':
      return t('from an email', "d'un e-mail");
    case 'ais':
      return 'AIS';
    case 'carrier':
      return t('from the line', 'de la compagnie');
    default:
      return source;
  }
}

function useCopy() {
  const { t } = useT();
  const toast = useToast();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      toast(t(`${value} copied`, `${value} copié`));
      setTimeout(() => setCopied((c) => (c === value ? null : c)), 2000);
    } catch {
      toast(t('Copy failed: select the number and copy it by hand.', 'Échec de la copie : sélectionnez le numéro et copiez-le à la main.'), 'alert');
    }
  };
  return { copy, copied };
}

function ContainersTab({ info }: { info: VoyageInfo }) {
  const { t } = useT();
  const { copy, copied } = useCopy();
  const link = safeExternalUrl(info.shipment.tracking_url);
  const count = info.containers.length;
  const declared = info.shipment.container_count;
  return (
    <div className="flex flex-col gap-4">
      {count === 0 ? (
        <Notice tone="neutral">
          {t('No container numbers recorded yet. They appear on the bill of lading and the packing list.', 'Aucun numéro de conteneur enregistré pour le moment. Ils figurent sur le connaissement et la liste de colisage.')}
          {declared ? ` ${t(`${declared} container(s) expected.`, `${declared} conteneur(s) prévu(s).`)}` : ''}
        </Notice>
      ) : (
        <ul className="divide-y divide-line rounded-lg ring-1 ring-inset ring-line">
          {info.containers.map((c) => {
            const valid = validContainerNumber(c.container_number);
            return (
              <li key={c.container_id} className="flex items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Mono className="text-[13px] text-ink">{c.container_number}</Mono>
                    {valid ? (
                      <Badge tone="ok" title={t('ISO 6346 check digit is correct', 'La clé de contrôle ISO 6346 est correcte')}>
                        <Check size={11} /> ISO 6346
                      </Badge>
                    ) : (
                      <Badge tone="alert" title={t('The ISO 6346 check digit does not match: check the number on the B/L', 'La clé de contrôle ISO 6346 ne correspond pas : vérifiez le numéro sur le B/L')}>
                        {t('Check digit wrong', 'Clé incorrecte')}
                      </Badge>
                    )}
                  </div>
                  <div className="truncate text-[12px] text-muted">
                    {[c.container_type, c.seal_number ? `${t('seal', 'scellé')} ${c.seal_number}` : null].filter(Boolean).join(', ') || '—'}
                  </div>
                </div>
                <Button size="sm" variant="ghost" icon={copied === c.container_number ? <Check size={13} /> : <Copy size={13} />} onClick={() => copy(valid ?? c.container_number)} aria-label={t(`Copy container number ${c.container_number}`, `Copier le numéro de conteneur ${c.container_number}`)}>
                  <span className="hidden sm:inline">{t('Copy', 'Copier')}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {count && declared && count !== declared ? (
        <div className="text-[12px] text-wait">{t(`${count} container number(s) recorded, ${declared} expected on the shipment.`, `${count} numéro(s) de conteneur enregistré(s), ${declared} prévu(s) sur l'expédition.`)}</div>
      ) : null}

      <div>
        <SectionTitle>{t('Track a container with the line', 'Suivre un conteneur auprès de la compagnie')}</SectionTitle>
        <p className="mb-2 text-[13px] text-ink-2">
          {t('Copy a container number, open the shipping line’s tracking page and paste it there.', 'Copiez un numéro de conteneur, ouvrez la page de suivi de la compagnie maritime et collez-le.')}
          {info.effective.shipping_line ? ` ${t('Line on this shipment:', 'Compagnie de cette expédition :')} ${info.effective.shipping_line}.` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          {CARRIER_TRACKING_PAGES.map((c) => (
            <ButtonLink key={c.key} href={c.url} external size="sm" icon={<ExternalLink size={13} />}>
              {c.name}
            </ButtonLink>
          ))}
        </div>
        {link ? (
          <div className="mt-3">
            <ButtonLink href={link} external size="sm" variant="subtle" icon={<Anchor size={13} />}>
              {t('Tracking link saved on this shipment', 'Lien de suivi enregistré sur cette expédition')}
            </ButtonLink>
          </div>
        ) : null}
      </div>
      {info.shipment.bill_of_lading_reference ? (
        <div className="text-[12.5px] text-muted">
          {t('Bill of lading', 'Connaissement')} <Mono className="text-ink-2">{info.shipment.bill_of_lading_reference}</Mono>
          <button type="button" className="ml-2 text-accent hover:underline" onClick={() => copy(info.shipment.bill_of_lading_reference!)}>
            {t('Copy', 'Copier')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function LiveTab({ info }: { info: VoyageInfo }) {
  const { t } = useT();
  const { workspace } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const rawImo = info.shipment.vessel_imo;
  const rawMmsi = info.shipment.vessel_mmsi;
  const imo = normaliseImo(rawImo);
  const mmsi = normaliseMmsi(rawMmsi);
  const has = !!(imo || mmsi);
  const idBadge = (raw: string | null, ok: string | null) =>
    !raw ? <span className="text-faint">{t('not recorded', 'non renseigné')}</span> : ok ? <Badge tone="ok">{ok}</Badge> : <Badge tone="alert">{`${raw} — ${t('not valid', 'non valide')}`}</Badge>;
  return (
    <div className="flex flex-col gap-4">
      <DetailList
        items={[
          { label: t('IMO number', 'Numéro IMO'), value: idBadge(rawImo, imo) },
          { label: 'MMSI', value: idBadge(rawMmsi, mmsi) },
        ]}
      />
      {imo ? <VesselLinks imo={imo} /> : null}
      {has ? (
        <LiveAisMap key={`${imo}-${mmsi}`} imo={imo} mmsi={mmsi} />
      ) : (
        <Notice tone="neutral" title={workspace === 'demo' ? t('Demo vessels have no IMO number', "Les navires de démonstration n'ont pas de numéro IMO") : t('No vessel number recorded', 'Aucun numéro de navire enregistré')}>
          {workspace === 'demo'
            ? t('They are fictional, so no live position can be shown. Try the live map with any real vessel below.', "Ils sont fictifs : aucune position en direct ne peut être affichée. Essayez la carte en direct avec n'importe quel navire réel ci-dessous.")
            : t('Add the IMO number (on the booking confirmation or the B/L) to see the vessel’s live AIS position.', 'Ajoutez le numéro IMO (sur la confirmation de réservation ou le B/L) pour voir la position AIS en direct du navire.')}
        </Notice>
      )}
      <div>
        <SectionTitle
          action={
            !editing ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                {has ? t('Change', 'Modifier') : t('Add IMO / MMSI', 'Ajouter IMO / MMSI')}
              </Button>
            ) : null
          }
        >
          {t('Vessel identifiers', 'Identifiants du navire')}
        </SectionTitle>
        {editing ? <VesselIdForm key={info.shipment.record_version} shipment={info.shipment} onDone={() => setEditing(false)} /> : <p className="text-[12.5px] text-muted">{t('The IMO number never changes during a ship’s life; the MMSI can change with the flag.', "Le numéro IMO ne change jamais pendant la vie d'un navire ; le MMSI peut changer avec le pavillon.")}</p>}
      </div>
      {!has ? (
        <div>
          <SectionTitle>{t('Track any vessel', "Suivre n'importe quel navire")}</SectionTitle>
          <TrackAnyVessel />
        </div>
      ) : null}
    </div>
  );
}

function LogTab({ info, onAddUpdate }: { info: VoyageInfo; onAddUpdate: () => void }) {
  const { t, lang } = useT();
  const events = [...info.events].reverse();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] text-muted">
          {t('Status', 'Statut')} : {label(ShipmentStatus, info.shipment.shipment_status, lang)}
          {info.shipment.last_update ? `, ${t('last update', 'dernière mise à jour le')} ${fmtDate(info.shipment.last_update, lang)}` : ''}
        </span>
        <Button size="sm" icon={<Plus size={13} />} onClick={onAddUpdate}>
          {t('Add update', 'Ajouter')}
        </Button>
      </div>
      {events.length === 0 ? (
        <p className="text-[13px] text-muted">{t('No tracking update recorded yet.', 'Aucune mise à jour de suivi enregistrée.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg ring-1 ring-inset ring-line">
          {events.map((e) => (
            <li key={e.event_id} className="px-3 py-2 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-ink">{label(TrackingEventType, e.event_type, lang)}</span>
                <span className="text-[12px] text-muted">{fmtDate(e.event_date, lang)}</span>
              </div>
              <div className="text-[12.5px] text-ink-2">
                {[e.event_type === 'eta_update' && e.value ? `ETA ${fmtDate(e.value, lang)}` : e.value, e.location, e.latitude !== null && e.longitude !== null ? `${fmtNumber(e.latitude, lang, 3)}, ${fmtNumber(e.longitude, lang, 3)}` : null]
                  .filter(Boolean)
                  .join(', ') || null}
              </div>
              <div className="text-[12px] text-muted">
                {sourceLabel(e.source, t)}
                {e.notes ? `, ${e.notes}` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
      {info.deal ? (
        <Link href={routes.deal(info.deal.deal_id, 'shipments')} className="text-[12.5px] text-accent hover:underline">
          {t('Open the shipment in its deal', "Ouvrir l'expédition dans son affaire")}
        </Link>
      ) : null}
    </div>
  );
}
