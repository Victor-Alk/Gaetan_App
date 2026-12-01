/**
 * What a manual tracking update changes. Pure: the form applies the result through the store.
 *  - eta_update: new estimated arrival; the first ETA received is kept in original_eta;
 *  - departure: actual departure date, status "departed" (never moves a later status back);
 *  - arrival: actual arrival date, status "arrived" (unless already delivered);
 *  - transhipment: recorded; fills the shipment's transhipment port if empty and recognised;
 *  - position_report, note: recorded in the tracking log only.
 */
import type { ShipmentStatus } from '../domain/enums';
import type { Shipment, TrackingEvent } from '../domain/schemas';
import { findPort } from './ports';

export const UPDATE_TYPES = ['eta_update', 'departure', 'arrival', 'transhipment', 'position_report', 'note'] as const;
export type UpdateType = (typeof UPDATE_TYPES)[number];

const AT_SEA_OR_LATER: ShipmentStatus[] = ['departed', 'in_transit', 'arrived', 'delivered'];

export type TrackingUpdateInput = {
  type: UpdateType;
  date: string;
  /** New ETA (eta_update), port (transhipment) or place (position_report). */
  value: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
};

/**
 * @param effectiveEta the ETA the user saw before the update (the shipment's, or the booking's
 *   when the shipment has none); becomes original_eta when no original ETA is recorded yet.
 */
export function planTrackingUpdate(s: Shipment, effectiveEta: string | null, input: TrackingUpdateInput, today: string): { event: Partial<TrackingEvent>; patch: Partial<Shipment> } {
  const patch: Partial<Shipment> = { last_update: today };
  let location: string | null = null;
  let value: string | null = null;
  switch (input.type) {
    case 'eta_update':
      value = input.value;
      location = s.port_of_discharge;
      patch.estimated_arrival = input.value;
      if (!s.original_eta) patch.original_eta = effectiveEta ?? input.value;
      break;
    case 'departure':
      location = s.port_of_loading;
      patch.actual_departure = input.date;
      if (!AT_SEA_OR_LATER.includes(s.shipment_status)) patch.shipment_status = 'departed';
      break;
    case 'arrival':
      location = s.port_of_discharge;
      patch.actual_arrival = input.date;
      if (s.shipment_status !== 'delivered') patch.shipment_status = 'arrived';
      break;
    case 'transhipment': {
      value = input.value;
      const port = findPort(input.value);
      location = port?.code ?? input.value;
      if (!s.transhipment_port && port) patch.transhipment_port = port.code;
      break;
    }
    case 'position_report':
      value = input.value;
      location = input.value;
      break;
    case 'note':
      break;
  }
  return {
    event: {
      shipment_id: s.shipment_id,
      deal_id: s.deal_id,
      event_type: input.type,
      event_date: input.date,
      value,
      location,
      latitude: input.type === 'position_report' ? input.latitude : null,
      longitude: input.type === 'position_report' ? input.longitude : null,
      source: 'manual',
      notes: input.notes,
    },
    patch,
  };
}
