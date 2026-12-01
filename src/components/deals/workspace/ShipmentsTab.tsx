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
import { Badge, Button, ButtonLink, Card, EmptyState, Mono, cx, type Tone } from '../../ui/ui';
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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] text-muted">{t(`${view.shipments.length} lot(s)`, `${view.shipments.length} lot(s)`)}</div>
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing({ record: null })}>
          {t('Add a lot', 'Ajouter un lot')}
        </Button>
      </div>
      {view.shipments.length === 0 ? (
        <Card>
          <EmptyState title={t('No shipment planned yet', 'Aucune expédition planifiée')}>{t('Add a lot when the loading is being organised.', 'Ajoutez un lot quand le chargement s’organise.')}</EmptyState>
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
          <Card key={s.shipment_id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Mono className="text-[13px] font-semibold">{s.shipment_reference ?? t('Lot', 'Lot')}</Mono>
                  <Badge tone={shipmentTone(s.shipment_status)}>{label(ShipmentStatus, s.shipment_status, lang)}</Badge>
                  {lateLoading ? <Badge tone="alert">{t('Loading date passed', 'Date de chargement dépassée')}</Badge> : null}
                  {slip !== null && slip > 0 ? <Badge tone="wait">{t(`ETA +${slip} days`, `ETA +${slip} j`)}</Badge> : null}
                </div>
                <div className="mt-0.5 text-[12.5px] text-muted">
                  {[s.commodity, s.expected_quantity !== null ? `${t('expected', 'prévu')} ${fmtQty(s.expected_quantity, s.quantity_unit, lang)}` : null, s.shipped_quantity !== null ? `${t('shipped', 'expédié')} ${fmtQty(s.shipped_quantity, s.quantity_unit, lang)}` : null].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <ButtonLink size="sm" href={routes.tracking(s.shipment_id)} icon={<MapPinned size={13} />}>
                  {t('Vessel tracking', 'Suivi du navire')}
                </ButtonLink>
                <Button size="sm" icon={<PenLine size={13} />} onClick={() => setEditing({ record: s })}>
                  {t('Edit', 'Modifier')}
                </Button>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-5">
              <div className="grid grid-cols-2 content-start gap-x-4 gap-y-2.5 sm:grid-cols-3 lg:col-span-3">
                <Fact label={t('Vessel / voyage', 'Navire / voyage')}>{s.vessel_name ? `${s.vessel_name}${s.voyage_number ? ` / ${s.voyage_number}` : ''}` : null}</Fact>
                <Fact label="B/L">{s.bill_of_lading_reference ? <Mono>{s.bill_of_lading_reference}</Mono> : null}</Fact>
                <Fact label={t('Booking', 'Réservation')}>{booking ? (booking.booking_reference ?? t('(no reference)', '(sans référence)')) : null}</Fact>
                <Fact label={t('Route', 'Trajet')} className="col-span-2 sm:col-span-3">
                  {s.port_of_loading || s.port_of_discharge ? [portLabel(s.port_of_loading) || '?', s.transhipment_port ? `${portLabel(s.transhipment_port)} (${t('transhipment', 'transbordement')})` : null, portLabel(s.port_of_discharge) || '?'].filter(Boolean).join(' → ') : null}
                </Fact>
                <Fact label={s.actual_loading_date ? t('Loaded on', 'Chargé le') : t('Expected loading', 'Chargement prévu')}>
                  {s.actual_loading_date ? fmtDate(s.actual_loading_date, lang) : s.expected_loading_date ? <span className={cx(lateLoading && 'text-alert')}>{`${fmtDate(s.expected_loading_date, lang)} · ${fmtRelative(s.expected_loading_date, today, lang)}`}</span> : null}
                </Fact>
                <Fact label={s.actual_departure ? t('Departed (ATD)', 'Parti (ATD)') : 'ETD'}>{s.actual_departure ? fmtDate(s.actual_departure, lang) : s.estimated_departure ? fmtDate(s.estimated_departure, lang) : null}</Fact>
                <Fact label={s.actual_arrival ? t('Arrived (ATA)', 'Arrivé (ATA)') : 'ETA'}>
                  {s.actual_arrival ? fmtDate(s.actual_arrival, lang) : s.estimated_arrival ? `${fmtDate(s.estimated_arrival, lang)}${s.original_eta && s.original_eta !== s.estimated_arrival ? ` (${t('first', 'initiale')} ${fmtDate(s.original_eta, lang, { withYear: false })})` : ''}` : null}
                </Fact>
                <Fact label={t('Shipping line', 'Compagnie')}>{s.shipping_line}</Fact>
                <Fact label={t('Free days at destination', 'Franchise à destination')}>{s.free_time_days !== null ? `${fmtNumber(s.free_time_days, lang)} ${t('days', 'j')}` : null}</Fact>
                <Fact label={t('Last supplier contact', 'Dernier contact fournisseur')}>{s.supplier_last_contact_date ? fmtDate(s.supplier_last_contact_date, lang) : null}</Fact>
              </div>
              <div className="min-w-0 lg:col-span-2">
                <VoyageMap shipments={[s]} variant="compact" height={200} />
              </div>
            </div>

            <div className="mt-4">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-muted">
                  {t('Containers', 'Conteneurs')} ({containers.length}
                  {s.container_count !== null && s.container_count !== containers.length ? ` / ${fmtNumber(s.container_count, lang)} ${t('expected', 'prévus')}` : ''})
                  {invalid ? <Badge tone="wait">{t(`${invalid} to check`, `${invalid} à vérifier`)}</Badge> : null}
                </div>
                <Button size="sm" icon={<Plus size={13} />} onClick={() => setContainer({ shipment: s, record: null })}>
                  {t('Add container', 'Ajouter un conteneur')}
                </Button>
              </div>
              {containers.length ? (
                <div className="scroll-thin overflow-x-auto rounded-lg border border-line">
                  <table className="w-full min-w-[620px] border-collapse text-[12.5px]">
                    <thead>
                      <tr className="border-b border-line bg-[#f8f9f7] text-left text-[11.5px] text-muted">
                        <th className="px-2.5 py-1.5 font-medium">{t('Number', 'Numéro')}</th>
                        <th className="px-2.5 py-1.5 font-medium">ISO 6346</th>
                        <th className="px-2.5 py-1.5 font-medium">{t('Seal', 'Scellé')}</th>
                        <th className="px-2.5 py-1.5 font-medium">{t('Type', 'Type')}</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">{t('Packages', 'Colis')}</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">{t('Net kg', 'Net kg')}</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">{t('Gross kg', 'Brut kg')}</th>
                        <th className="px-2.5 py-1.5" />
                      </tr>
                    </thead>
                    <tbody className="font-tabular">
                      {containers.map((c) => {
                        const ok = isValidContainerNumber(c.container_number);
                        return (
                          <tr key={c.container_id} className="border-b border-line last:border-0">
                            <td className="px-2.5 py-1.5">
                              <Mono>{c.container_number}</Mono>
                            </td>
                            <td className="px-2.5 py-1.5">{ok ? <Badge tone="ok">{t('Valid', 'Valide')}</Badge> : <Badge tone="wait" title={t('The check digit does not match: verify the number on the B/L or packing list.', 'Le chiffre de contrôle ne correspond pas : vérifiez le numéro sur le B/L ou la liste de colisage.')}>{t('Check digit wrong', 'Clé incorrecte')}</Badge>}</td>
                            <td className="px-2.5 py-1.5">{c.seal_number ? <Mono>{c.seal_number}</Mono> : <span className="text-faint">—</span>}</td>
                            <td className="px-2.5 py-1.5">{c.container_type ?? <span className="text-faint">—</span>}</td>
                            <td className="px-2.5 py-1.5 text-right">{c.packages !== null ? `${fmtNumber(c.packages, lang)}${c.package_type ? ` ${c.package_type}` : ''}` : <span className="text-faint">—</span>}</td>
                            <td className="px-2.5 py-1.5 text-right">{fmtNumber(c.net_weight_kg, lang)}</td>
                            <td className="px-2.5 py-1.5 text-right">{fmtNumber(c.gross_weight_kg, lang)}</td>
                            <td className="px-2.5 py-1.5 text-right">
                              <button type="button" className="text-[12px] font-medium text-accent hover:underline" onClick={() => setContainer({ shipment: s, record: c })}>
                                {t('Edit', 'Modifier')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-canvas/60 font-medium">
                        <td className="px-2.5 py-1.5" colSpan={4}>
                          {t('Total', 'Total')}
                        </td>
                        <td className="px-2.5 py-1.5 text-right">{sum('packages') !== null ? fmtNumber(sum('packages'), lang) : <span className="text-faint" title={t('Some containers have no figure', 'Certains conteneurs n’ont pas de valeur')}>—</span>}</td>
                        <td className="px-2.5 py-1.5 text-right">{sum('net_weight_kg') !== null ? fmtNumber(sum('net_weight_kg'), lang) : <span className="text-faint">—</span>}</td>
                        <td className="px-2.5 py-1.5 text-right">{sum('gross_weight_kg') !== null ? fmtNumber(sum('gross_weight_kg'), lang) : <span className="text-faint">—</span>}</td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[12.5px] text-muted">{t('No container recorded for this lot.', 'Aucun conteneur enregistré pour ce lot.')}</div>
              )}
            </div>
            {s.notes ? <div className="mt-2 text-[12.5px] text-ink-2">{s.notes}</div> : null}
            {s.tracking_url && /^https?:\/\//i.test(s.tracking_url) ? (
              <a href={s.tracking_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-[12.5px] text-accent hover:underline">
                {t('Carrier tracking page', 'Page de suivi du transporteur')}
              </a>
            ) : null}
          </Card>
        );
      })}
      {editing ? <ShipmentForm deal={deal} record={editing.record} onClose={() => setEditing(null)} /> : null}
      {container ? <ContainerForm shipment={container.shipment} record={container.record} onClose={() => setContainer(null)} /> : null}
    </div>
  );
}
