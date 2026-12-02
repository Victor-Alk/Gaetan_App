/**
 * The last carrier answer per shipment, kept in this tab's memory only (like the credentials in
 * lib/tracking/carrierSession.ts): switching tabs or voyages does not lose it, reloading does.
 * It holds the parsed events and the references asked for, never a credential.
 */
import type { ReferenceKind } from '@/lib/tracking/carrierApply';
import type { CarrierFetchResult, CarrierKey } from '@/lib/tracking/carriers';
import type { TrackingSummary } from '@/lib/tracking/dcsa';

export type CarrierLookup = {
  carrier: CarrierKey;
  kind: ReferenceKind;
  reference: string;
  result: CarrierFetchResult;
  summary: TrackingSummary;
};

const lookups = new Map<string, CarrierLookup>();

export function getCarrierLookup(shipmentId: string): CarrierLookup | null {
  return lookups.get(shipmentId) ?? null;
}

export function setCarrierLookup(shipmentId: string, lookup: CarrierLookup | null) {
  if (lookup) lookups.set(shipmentId, lookup);
  else lookups.delete(shipmentId);
}
