/**
 * Voyage estimates computed from the schedule only: where the vessel should be today, how the
 * ETA has moved, and how much free time is left at destination.
 *
 * Nothing here is a live AIS position. The position is interpolated along the estimated sea
 * route (searoute.ts) by the share of the voyage time that has elapsed between the actual
 * departure and the current ETA. The UI must always label it "estimated from the schedule —
 * not a live AIS position".
 */
import { addDays, diffDays, isISODate } from '../dates';
import type { Shipment, TrackingEvent } from '../domain/schemas';
import { hasDeparted } from '../engine/checklist';
import { pointAtDistance, type LonLat, type SeaRoute } from './searoute';

/** Speeds outside this band make the ETA look inconsistent with the distance to sail. */
export const MIN_PLAUSIBLE_SPEED_KN = 6;
export const MAX_PLAUSIBLE_SPEED_KN = 22;

export type VoyagePhase =
  | 'not_departed' // still at the port of loading
  | 'at_sea' // departed, ETA in the future
  | 'eta_passed' // departed, ETA has passed but no arrival recorded
  | 'arrived'; // arrival recorded

/** How the position was obtained. */
export type PositionMethod =
  | 'port' // at the port of loading or discharge
  | 'schedule' // interpolated between departure and ETA
  | 'assumed_speed' // departed but no usable ETA: distance sailed at the typical speed from settings
  | 'unknown_departure'; // marked as departed but no departure date at all: shown at the port of loading

export type PositionEstimate = {
  lon: number;
  lat: number;
  /** Share of the route sailed, 0..1. */
  progress: number;
  phase: VoyagePhase;
  /** Always 'schedule': the estimate comes from dates, never from AIS. */
  basis: 'schedule';
  method: PositionMethod;
  distanceNm: number;
  distanceSailedNm: number;
  distanceRemainingNm: number;
  /** Average speed needed to sail the route between departure and ETA (includes port stays). */
  impliedSpeedKn: number | null;
  /** False when the implied speed is above 22 kn or below 6 kn; null when it cannot be computed. */
  etaConsistent: boolean | null;
  /** Departure date used (actual, or the estimate when no actual date is recorded). */
  departureDate: string | null;
  departureIsActual: boolean;
  /** ETA used (current estimated arrival). */
  eta: string | null;
  /** Days from today to the ETA (negative when passed); null once arrived or without ETA. */
  daysToEta: number | null;
  /** Speed assumed when there is no usable ETA. */
  assumedSpeedKn: number | null;
};

export function isArrived(s: Shipment): boolean {
  return !!s.actual_arrival || s.shipment_status === 'arrived' || s.shipment_status === 'delivered';
}

function speed(distanceNm: number, from: string, to: string): number | null {
  const days = diffDays(from, to);
  if (days <= 0 || distanceNm <= 0) return null;
  return distanceNm / (days * 24);
}

export function isConsistentSpeed(kn: number | null): boolean | null {
  if (kn === null) return null;
  return kn >= MIN_PLAUSIBLE_SPEED_KN && kn <= MAX_PLAUSIBLE_SPEED_KN;
}

/**
 * Estimated position of a shipment along its route on `today`.
 * - before departure: at the port of loading;
 * - departed and not arrived: interpolated by elapsed time between actual departure and the ETA;
 * - after arrival: at the port of discharge.
 */
export function estimatePosition(s: Shipment, route: SeaRoute, today: string, opts: { defaultSpeedKn?: number } = {}): PositionEstimate {
  const distanceNm = route.distanceNm;
  const eta = s.estimated_arrival ?? null;
  const departureIsActual = !!s.actual_departure;
  const departureDate = s.actual_departure ?? s.estimated_departure ?? null;
  const base = { basis: 'schedule' as const, distanceNm, departureDate, departureIsActual, eta, assumedSpeedKn: null as number | null };
  const at = (progress: number): LonLat => pointAtDistance(route, progress * distanceNm).point;
  const result = (progress: number, phase: VoyagePhase, method: PositionMethod, impliedSpeedKn: number | null, extra: Partial<PositionEstimate> = {}): PositionEstimate => {
    const [lon, lat] = at(progress);
    return {
      ...base,
      lon,
      lat,
      progress,
      phase,
      method,
      distanceSailedNm: progress * distanceNm,
      distanceRemainingNm: (1 - progress) * distanceNm,
      impliedSpeedKn,
      etaConsistent: isConsistentSpeed(impliedSpeedKn),
      daysToEta: phase === 'arrived' || !eta ? null : diffDays(today, eta),
      ...extra,
    };
  };

  if (isArrived(s)) {
    const arrival = s.actual_arrival ?? eta;
    const kn = s.actual_departure && arrival ? speed(distanceNm, s.actual_departure, arrival) : null;
    return result(1, 'arrived', 'port', kn);
  }

  if (!hasDeparted(s)) {
    // Planned speed between the estimated departure and the ETA, to flag an implausible schedule early.
    const kn = s.estimated_departure && eta ? speed(distanceNm, s.estimated_departure, eta) : null;
    return result(0, 'not_departed', 'port', kn);
  }

  if (!departureDate) return result(0, 'at_sea', 'unknown_departure', null);

  const elapsed = Math.max(0, diffDays(departureDate, today));
  if (eta && diffDays(departureDate, eta) > 0) {
    const total = diffDays(departureDate, eta);
    const progress = Math.min(1, elapsed / total);
    const phase: VoyagePhase = diffDays(today, eta) <= 0 && progress >= 1 ? 'eta_passed' : 'at_sea';
    return result(progress, phase, 'schedule', speed(distanceNm, departureDate, eta));
  }

  // Departed without a usable ETA: distance sailed at the typical speed.
  const kn = opts.defaultSpeedKn ?? 14;
  const progress = distanceNm > 0 ? Math.min(1, (elapsed * 24 * kn) / distanceNm) : 1;
  return result(progress, 'at_sea', 'assumed_speed', null, { assumedSpeedKn: kn });
}

// ---------------------------------------------------------------------------
// ETA history
// ---------------------------------------------------------------------------

export type EtaPoint = {
  /** When the ETA was reported. */
  reportedOn: string | null;
  eta: string;
  kind: 'original' | 'update';
  source: TrackingEvent['source'] | null;
  notes: string | null;
  eventId: string | null;
  /** Change versus the previous ETA in the list, in days (positive = later). */
  changeDays: number | null;
};

export type EtaHistory = {
  points: EtaPoint[];
  originalEta: string | null;
  currentEta: string | null;
  /** Days between the original and current ETA while the vessel is at sea (null once arrived). */
  slipDays: number | null;
  /** Days between the original ETA and the actual arrival. */
  arrivalDelayDays: number | null;
};

function etaValue(v: string | null): string | null {
  if (!v) return null;
  const d = v.trim().slice(0, 10);
  return isISODate(d) ? d : null;
}

/** ETA history from eta_update tracking events and the original ETA kept on the shipment. */
export function etaHistory(s: Shipment, events: TrackingEvent[]): EtaHistory {
  const updates = events
    .filter((e) => !e.archived && e.event_type === 'eta_update' && etaValue(e.value))
    .sort((a, b) => a.event_date.localeCompare(b.event_date) || a.created_at.localeCompare(b.created_at));
  const originalEta = s.original_eta ?? etaValue(updates[0]?.value ?? null);
  const points: EtaPoint[] = [];
  let first = true;
  for (const e of updates) {
    const eta = etaValue(e.value)!;
    // The first update usually restates the original ETA: label it as the original.
    const kind = first && originalEta === eta ? 'original' : 'update';
    first = false;
    points.push({ reportedOn: e.event_date.slice(0, 10), eta, kind, source: e.source, notes: e.notes, eventId: e.event_id, changeDays: null });
  }
  if (originalEta && !points.some((p) => p.kind === 'original')) {
    points.unshift({ reportedOn: null, eta: originalEta, kind: 'original', source: null, notes: null, eventId: null, changeDays: null });
  }
  const currentEta = s.estimated_arrival ?? (points.length ? points[points.length - 1].eta : null);
  for (let i = 1; i < points.length; i++) points[i].changeDays = diffDays(points[i - 1].eta, points[i].eta);
  const arrived = isArrived(s);
  const slipDays = !arrived && originalEta && s.estimated_arrival ? diffDays(originalEta, s.estimated_arrival) : null;
  const arrivalDelayDays = s.actual_arrival && originalEta ? diffDays(originalEta, s.actual_arrival) : null;
  return { points, originalEta: originalEta ?? null, currentEta, slipDays, arrivalDelayDays };
}

// ---------------------------------------------------------------------------
// Free time at destination
// ---------------------------------------------------------------------------

export type FreeTimeState =
  | 'not_applicable' // not arrived and no ETA or no free time agreed
  | 'projected' // not arrived: free time would end on ETA + free days
  | 'running'
  | 'ending_soon'
  | 'over' // beyond free time: demurrage/detention may apply (never estimated here)
  | 'days_unknown' // arrived but the free days are not recorded
  | 'arrival_date_missing' // marked as arrived but no arrival date recorded
  | 'closed'; // delivered: containers collected, free time no longer followed here

export type FreeTimeStatus = {
  state: FreeTimeState;
  freeDays: number | null;
  /** Arrival date used as the start of free time (actual, or ETA when projected). */
  startDate: string | null;
  /** Last free day (approximation: start + free days; the line's exact counting rule may differ). */
  endDate: string | null;
  daysRemaining: number | null;
  daysOver: number | null;
};

/**
 * Free time after arrival. Counted from the arrival date: free-time end = arrival + free days.
 * Lines count free time differently (from discharge, calendar or working days), so the UI says
 * "check with the line". No demurrage cost is ever estimated.
 */
export function freeTimeStatus(s: Shipment, today: string, soonDays = 3): FreeTimeStatus {
  const freeDays = s.free_time_days ?? null;
  const none = { freeDays, startDate: null, endDate: null, daysRemaining: null, daysOver: null };
  if (s.shipment_status === 'delivered') return { ...none, state: 'closed', startDate: s.actual_arrival ?? null };
  if (s.actual_arrival) {
    if (freeDays === null) return { ...none, state: 'days_unknown', startDate: s.actual_arrival };
    const endDate = addDays(s.actual_arrival, freeDays);
    const remaining = diffDays(today, endDate);
    if (remaining < 0) return { state: 'over', freeDays, startDate: s.actual_arrival, endDate, daysRemaining: 0, daysOver: -remaining };
    return { state: remaining <= soonDays ? 'ending_soon' : 'running', freeDays, startDate: s.actual_arrival, endDate, daysRemaining: remaining, daysOver: null };
  }
  if (isArrived(s)) return { ...none, state: 'arrival_date_missing' };
  if (freeDays !== null && s.estimated_arrival) {
    return { state: 'projected', freeDays, startDate: s.estimated_arrival, endDate: addDays(s.estimated_arrival, freeDays), daysRemaining: null, daysOver: null };
  }
  return { ...none, state: 'not_applicable' };
}
