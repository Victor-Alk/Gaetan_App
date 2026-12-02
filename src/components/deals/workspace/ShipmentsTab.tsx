'use client';
/**
 * Shipments (lots): status, dates, vessel, B/L, containers with ISO 6346 check, and a small
 * voyage map for each lot.
 */
import { MapPinned, PenLine, Plus } from 'lucide-react';
import { useState } from 'react';
import { VoyageMap } from '@/components/tracking/VoyageMap';
import { ShipmentStatus, label, type ShipmentStatus as SStatus } from '@/lib/domain/enums';
import type { Container, Shipment } from '@/lib/domain/schemas';
import { isLoaded } from '@/lib/engine/checklist';
import { isValidContainerNumber } from '@/lib/engine/identifiers';
import { etaSlipDays } from '@/lib/engine/workflow';
import { fmtDate, fmtNumber, fmtQty, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { portLabel } from '@/lib/tracking/ports';
import { Badge, Button, ButtonLink, Card, Dot, EmptyState, Mono, Section, cx, type Tone } from '../../ui/ui';
import { Fact } from '../common';
import { ContainerForm, ShipmentForm } from '../forms';
import type { TabProps } from './types';

export function shipmentTone(s: SStatus): Tone {
  if (s === 'arrived' || s === 'delivered') return 'ok';
  if (s === 'departed' || s === 'in_transit' || s === 'container_loaded' || s === 'awaiting_departure') return 'info';
  return 'neutral';
}

export function ShipmentsTab({ view }: TabProps) {
  const { index, today } = useWorkspace();
  const { t, lang } = useT();
  const deal = view.deal;
  const [editing, setEditing] = useState<{ record: Shipment | null } | null>(null);
  const [container, setContainer] = useState<{ shipment: Shipment; record: Container | null } | null>(null);

  return (
    <Section
      id="deal-shipments"
      title={t('Shipment', 'Expédition')}
      description={view.shipments.length > 1 ? t(`${view.shipments.length} lots`, `${view.shipments.length} lots`) : undefined}
      action={
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setEditing({ record: null })}>
          {t('Add a lot', 'Ajouter un lot')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
      {view.shipments.length === 0 ? (
        <Card>
          <EmptyState
            title={t('No shipment planned yet', 'Aucune expédition planifiée')}
            action={
              <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing({ record: null })}>
                {t('Add a lot', 'Ajouter un lot')}
              </Button>
            }
          >
            {t('Add a lot when the loading is being organised.', 'Ajoutez un lot quand le chargement s’organise.')}
          </EmptyState>
        </Card>
      ) : null}
      {view.shipments.map((s) => {
        const containers = (index.containersByShipment.get(s.shipment_id) ?? []).filter((c) => !c.archived);
        const booking = s.booking_id ? index.bookings.get(s.booking_id) : undefined;
        const slip = etaSlipDays(s);
        const lateLoading = !isLoaded(s) && !!s.expected_loading_date && s.expected_loading_date < today;
        const sum = (f: 'net_weight_kg' | 'gross_weight_kg' | 'packages') => (containers.length && containers.every((c) => c[f] !== null) ? containers.reduce((a, c) => a + (c[f] ?? 0), 0) : null);
        const invalid = containers.filter((c) => !isValidContainerNumber(c.container_number)).length;
        return (
          <Card key={s.shipment_id} padded={false}>
            <div className="px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <h3 className="text-[15.5px] font-semibold text-ink">{s.shipment_reference ?? t('Lot', 'Lot')}</h3>
                  <Badge tone={lateLoading ? 'alert' : slip !== null && slip > 0 ? 'wait' : shipmentTone(s.shipment_status)}>{label(ShipmentStatus, s.shipment_status, lang)}</Badge>
                  {lateLoading ? <span className="text-[14px] font-medium text-alert">{t('loading date passed', 'date de chargement dépassée')}</span> : null}
                  {slip !== null && slip > 0 ? <span className="text-[14px] text-wait">{t(`ETA moved by ${slip} days`, `ETA décalée de ${slip} j`)}</span> : null}
                </div>
                <div className="mt-0.5 text-[14px] text-muted">
                  {[s.commodity, s.expected_quantity !== null ? `${t('expected', 'prévu')} ${fmtQty(s.expected_quantity, s.quantity_unit, lang)}` : null, s.shipped_quantity !== null ? `${t('shipped', 'expédié')} ${fmtQty(s.shipped_quantity, s.quantity_unit, lang)}` : null].filter(Boolean).join(', ')}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                <ButtonLink size="sm" variant="ghost" href={routes.tracking(s.shipment_id)} icon={<MapPinned size={14} />}>
                  {t('Vessel tracking', 'Suivi du navire')}
                </ButtonLink>
                <Button size="sm" variant="ghost" icon={<PenLine size={14} />} onClick={() => setEditing({ record: s })}>
                  {t('Edit', 'Modifier')}
                </Button>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-5">
              <div className="grid grid-cols-2 content-start gap-x-6 gap-y-3.5 sm:grid-cols-3 lg:col-span-3">
                <Fact label={t('Vessel and voyage', 'Navire et voyage')}>{s.vessel_name ? `${s.vessel_name}${s.voyage_number ? `, ${s.voyage_number}` : ''}` : null}</Fact>
                <Fact label={t('Bill of lading', 'Connaissement (B/L)')}>{s.bill_of_lading_reference}</Fact>
                <Fact label={t('Booking', 'Réservation')}>{booking ? (booking.booking_reference ?? t('(no reference)', '(sans référence)')) : null}</Fact>
                <Fact label={t('Route', 'Trajet')} className="col-span-2 sm:col-span-3">
                  {s.port_of_loading || s.port_of_discharge ? [portLabel(s.port_of_loading) || '?', s.transhipment_port ? `${portLabel(s.transhipment_port)} (${t('transhipment', 'transbordement')})` : null, portLabel(s.port_of_discharge) || '?'].filter(Boolean).join(' → ') : null}
                </Fact>
                <Fact label={s.actual_loading_date ? t('Loaded on', 'Chargé le') : t('Expected loading', 'Chargement prévu')}>
                  {s.actual_loading_date ? fmtDate(s.actual_loading_date, lang) : s.expected_loading_date ? <span className={cx(lateLoading && 'text-alert')}>{`${fmtDate(s.expected_loading_date, lang)}, ${fmtRelative(s.expected_loading_date, today, lang)}`}</span> : null}
                </Fact>
                <Fact label={s.actual_departure ? t('Departed (ATD)', 'Parti le (ATD)') : t('Departure (ETD)', 'Départ (ETD)')}>{s.actual_departure ? fmtDate(s.actual_departure, lang) : s.estimated_departure ? fmtDate(s.estimated_departure, lang) : null}</Fact>
                <Fact label={s.actual_arrival ? t('Arrived (ATA)', 'Arrivé le (ATA)') : t('Arrival (ETA)', 'Arrivée (ETA)')}>
                  {s.actual_arrival ? fmtDate(s.actual_arrival, lang) : s.estimated_arrival ? `${fmtDate(s.estimated_arrival, lang)}${s.original_eta && s.original_eta !== s.estimated_arrival ? ` (${t('first', 'initiale')} ${fmtDate(s.original_eta, lang, { withYear: false })})` : ''}` : null}
                </Fact>
                <Fact label={t('Shipping line', 'Compagnie')}>{s.shipping_line}</Fact>
                <Fact label={t('Free days at destination', 'Franchise à destination')}>{s.free_time_days !== null ? `${fmtNumber(s.free_time_days, lang)} ${t('days', 'j')}` : null}</Fact>
                <Fact label={t('Last supplier contact', 'Dernier contact fournisseur')}>{s.supplier_last_contact_date ? fmtDate(s.supplier_last_contact_date, lang) : null}</Fact>
              </div>
              <div className="min-w-0 overflow-hidden rounded-[10px] lg:col-span-2">
                <VoyageMap shipments={[s]} variant="compact" height={200} />
              </div>
            </div>

            <div className="mt-6 border-t border-line pt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 text-[14.5px] font-semibold text-ink-2">
                  {t('Containers', 'Conteneurs')}
                  <span className="font-normal text-muted">
                    {containers.length}
                    {s.container_count !== null && s.container_count !== containers.length ? t(` of ${fmtNumber(s.container_count, 'en')} expected`, ` sur ${fmtNumber(s.container_count, 'fr')} prévus`) : ''}
                  </span>
                  {invalid ? <Badge tone="wait">{t(`${invalid} to check`, `${invalid} à vérifier`)}</Badge> : null}
                </h4>
                <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setContainer({ shipment: s, record: null })}>
                  {t('Add a container', 'Ajouter un conteneur')}
                </Button>
              </div>
              {containers.length ? (
                <div className="scroll-thin -mx-5 overflow-x-auto px-5">
                  <table className="w-full min-w-[620px] border-collapse text-[14px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[13.5px] text-muted">
                        <th className="py-2 pr-3 font-normal">{t('Number', 'Numéro')}</th>
                        <th className="px-3 py-2 font-normal">{t('Check digit', 'Clé ISO 6346')}</th>
                        <th className="px-3 py-2 font-normal">{t('Seal', 'Scellé')}</th>
                        <th className="px-3 py-2 font-normal">{t('Type', 'Type')}</th>
                        <th className="px-3 py-2 text-right font-normal">{t('Packages', 'Colis')}</th>
                        <th className="px-3 py-2 text-right font-normal">{t('Net kg', 'Net kg')}</th>
                        <th className="px-3 py-2 text-right font-normal">{t('Gross kg', 'Brut kg')}</th>
                        <th className="py-2 pl-3" />
                      </tr>
                    </thead>
                    <tbody className="font-tabular">
                      {containers.map((c) => {
                        const ok = isValidContainerNumber(c.container_number);
                        return (
                          <tr key={c.container_id} className="border-b border-line last:border-0">
                            <td className="py-2.5 pr-3">
                              <Mono className="text-[14px]">{c.container_number}</Mono>
                            </td>
                            <td className="px-3 py-2.5">
                              {ok ? (
                                <span className="inline-flex items-center gap-1.5 text-ink-2">
                                  <Dot tone="ok" />
                                  {t('Valid', 'Valide')}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-wait" title={t('The check digit does not match: verify the number on the B/L or packing list.', 'Le chiffre de contrôle ne correspond pas : vérifiez le numéro sur le B/L ou la liste de colisage.')}>
                                  <Dot tone="wait" />
                                  {t('Check digit wrong', 'Clé incorrecte')}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">{c.seal_number ?? <span className="text-faint">—</span>}</td>
                            <td className="px-3 py-2.5">{c.container_type ?? <span className="text-faint">—</span>}</td>
                            <td className="px-3 py-2.5 text-right">{c.packages !== null ? `${fmtNumber(c.packages, lang)}${c.package_type ? ` ${c.package_type}` : ''}` : <span className="text-faint">—</span>}</td>
                            <td className="px-3 py-2.5 text-right">{fmtNumber(c.net_weight_kg, lang)}</td>
                            <td className="px-3 py-2.5 text-right">{fmtNumber(c.gross_weight_kg, lang)}</td>
                            <td className="py-2.5 pl-3 text-right">
                              <button type="button" className="text-[14px] text-accent hover:underline" onClick={() => setContainer({ shipment: s, record: c })}>
                                {t('Edit', 'Modifier')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="font-medium">
                        <td className="py-2.5 pr-3" colSpan={4}>
                          {t('Total', 'Total')}
                        </td>
                        <td className="px-3 py-2.5 text-right">{sum('packages') !== null ? fmtNumber(sum('packages'), lang) : <span className="text-faint" title={t('Some containers have no figure', 'Certains conteneurs n’ont pas de valeur')}>—</span>}</td>
                        <td className="px-3 py-2.5 text-right">{sum('net_weight_kg') !== null ? fmtNumber(sum('net_weight_kg'), lang) : <span className="text-faint">—</span>}</td>
                        <td className="px-3 py-2.5 text-right">{sum('gross_weight_kg') !== null ? fmtNumber(sum('gross_weight_kg'), lang) : <span className="text-faint">—</span>}</td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-2 text-[14.5px] text-muted">{t('No container recorded for this lot.', 'Aucun conteneur enregistré pour ce lot.')}</p>
              )}
            </div>
            {s.notes ? <p className="mt-3 max-w-[75ch] whitespace-pre-line text-[14.5px] text-ink-2">{s.notes}</p> : null}
            {s.tracking_url && /^https?:\/\//i.test(s.tracking_url) ? (
              <a href={s.tracking_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-[14px] text-accent hover:underline">
                {t('Carrier tracking page', 'Page de suivi du transporteur')}
              </a>
            ) : null}
            </div>
          </Card>
        );
      })}
      </div>
      {editing ? <ShipmentForm deal={deal} record={editing.record} onClose={() => setEditing(null)} /> : null}
      {container ? <ContainerForm shipment={container.shipment} record={container.record} onClose={() => setContainer(null)} /> : null}
    </Section>
  );
}
