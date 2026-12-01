'use client';
/**
 * Interface contract for the voyage map (implemented by the vessel-tracking module).
 * Shows one or several shipments on a world map with their sea route and estimated position.
 */
import type { Shipment } from '@/lib/domain/schemas';

export type VoyageMapProps = {
  shipments: Shipment[];
  /** Highlights one shipment (e.g. the one selected in a list). */
  selectedId?: string | null;
  onSelect?: (shipmentId: string) => void;
  height?: number;
  /** Compact map for a deal page tab; full map for the tracking screen. */
  variant?: 'compact' | 'full';
};

export function VoyageMap({ height = 320 }: VoyageMapProps) {
  return <div style={{ height }} className="rounded-lg bg-sunken" />;
}
