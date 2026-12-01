/**
 * Everything the tracking screen and the voyage map know about one shipment's voyage, derived
 * from the records (never typed in): route, estimated position, ETA history, free time, status.
 */
import type { Label } from '../domain/enums';
import type { Booking, Container, Deal, Shipment, TrackingEvent } from '../domain/schemas';
import { hasDeparted } from '../engine/checklist';
import type { DbIndex } from '../engine/dbIndex';
import type { AppSettings } from '../settings';
import { estimatePosition, etaHistory, freeTimeStatus, isArrived, type EtaHistory, type FreeTimeStatus, type PositionEstimate } from './estimate';
import { routeForPorts, type ShipmentRoute } from './searoute';

export type VoyageStatus = 'preparing' | 'in_transit' | 'delayed' | 'arrived';

export const VOYAGE_STATUS_LABEL: Record<VoyageStatus, Label> = {
  preparing: { en: 'Awaiting departure', fr: 'En attente de départ' },
  in_transit: { en: 'In transit', fr: 'En mer' },
  delayed: { en: 'Delayed', fr: 'Retardé' },
  arrived: { en: 'Arrived', fr: 'Arrivé' },
};

/** Status colours: blue in transit, amber delayed, green arrived, grey awaiting departure. */
export const VOYAGE_STATUS_TONE = { preparing: 'na', in_transit: 'info', delayed: 'wait', arrived: 'ok' } as const;

const CONFIRMED = ['confirmed', 'received', 'amended'];

export type VoyageInfo = {
  shipment: Shipment;
  /** Shipment with gaps filled from its booking and deal (vessel, ports, ETD/ETA). Read-only view. */
  effective: Shipment;
  /** Fields of `effective` that came from the booking or the deal rather than the shipment. */
  filledFrom: Partial<Record<keyof Shipment, 'booking' | 'deal'>>;
  deal: Deal | null;
  booking: Booking | null;
  bookingConfirmed: boolean;
  departed: boolean;
  arrived: boolean;
  routing: ShipmentRoute;
  estimate: PositionEstimate | null;
  eta: EtaHistory;
  freeTime: FreeTimeStatus;
  containers: Container[];
  /** Tracking events, oldest first. */
  events: TrackingEvent[];
  status: VoyageStatus;
};

function bookingFor(s: Shipment, index: DbIndex): Booking | null {
  const candidates = index.db.bookings.filter((b) => !b.archived && (b.shipment_id === s.shipment_id || b.booking_id === s.booking_id));
  return candidates.find((b) => CONFIRMED.includes(b.booking_status)) ?? candidates.find((b) => b.booking_id === s.booking_id) ?? candidates[0] ?? null;
}

const FILLABLE = ['vessel_name', 'voyage_number', 'port_of_loading', 'port_of_discharge', 'estimated_departure', 'estimated_arrival'] as const;

export function voyageInfo(s: Shipment, index: DbIndex, today: string, settings: AppSettings): VoyageInfo {
  const deal = s.deal_id ? (index.deals.get(s.deal_id) ?? null) : null;
  const booking = bookingFor(s, index);
  const filledFrom: VoyageInfo['filledFrom'] = {};
  const effective: Shipment = { ...s };
  for (const f of FILLABLE) {
    if (effective[f]) continue;
    const fromBooking = booking?.[f] ?? null;
    if (fromBooking) {
      (effective as Record<string, unknown>)[f] = fromBooking;
      filledFrom[f] = 'booking';
      continue;
    }
    if ((f === 'port_of_loading' || f === 'port_of_discharge') && deal?.[f]) {
      effective[f] = deal[f];
      filledFrom[f] = 'deal';
    }
  }
  const routing = routeForPorts(effective.port_of_loading, effective.port_of_discharge, effective.transhipment_port);
  const estimate = routing.route ? estimatePosition(effective, routing.route, today, { defaultSpeedKn: settings.tracking.default_speed_knots }) : null;
  const events = (index.trackingByShipment.get(s.shipment_id) ?? []).filter((e) => !e.archived).sort((a, b) => a.event_date.localeCompare(b.event_date) || a.created_at.localeCompare(b.created_at));
  const eta = etaHistory(effective, events);
  const departed = hasDeparted(s);
  const arrived = isArrived(s);
  let status: VoyageStatus = 'preparing';
  if (arrived) status = 'arrived';
  else if (departed) {
    const slip = eta.slipDays ?? 0;
    const etaPassed = estimate?.phase === 'eta_passed';
    status = slip >= settings.tracking.eta_slip_alert_days || etaPassed ? 'delayed' : 'in_transit';
  }
  return {
    shipment: s,
    effective,
    filledFrom,
    deal,
    booking,
    bookingConfirmed: !!booking && CONFIRMED.includes(booking.booking_status),
    departed,
    arrived,
    routing,
    estimate,
    eta,
    freeTime: freeTimeStatus(s, today),
    containers: (index.containersByShipment.get(s.shipment_id) ?? []).filter((c) => !c.archived),
    events,
    status,
  };
}

/** Shipments shown on the tracking screen: of open deals, departed or with a confirmed booking. */
export function isTracked(info: VoyageInfo): boolean {
  if (info.shipment.archived) return false;
  if (info.deal?.archived) return false;
  return info.departed || info.bookingConfirmed;
}

const STATUS_ORDER: Record<VoyageStatus, number> = { delayed: 0, in_transit: 1, preparing: 2, arrived: 3 };

/** Tracked voyages, most pressing first (delayed, at sea by ETA, awaiting departure, arrived). */
export function trackedVoyages(index: DbIndex, today: string, settings: AppSettings): VoyageInfo[] {
  return index.db.shipments
    .map((s) => voyageInfo(s, index, today, settings))
    .filter(isTracked)
    .sort((a, b) => {
      const so = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      if (so) return so;
      const da = a.status === 'preparing' ? a.effective.estimated_departure : a.status === 'arrived' ? a.shipment.actual_arrival : a.effective.estimated_arrival;
      const db = b.status === 'preparing' ? b.effective.estimated_departure : b.status === 'arrived' ? b.shipment.actual_arrival : b.effective.estimated_arrival;
      const cmp = (da ?? '9999').localeCompare(db ?? '9999');
      return a.status === 'arrived' ? -cmp : cmp;
    });
}

/** Short port name for labels: "Ho Chi Minh City (Cat Lai)" → "Ho Chi Minh City". */
export function shortPortName(name: string): string {
  return name.split(' (')[0];
}
