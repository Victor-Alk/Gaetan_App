'use client';
/**
 * "En mer": the compact voyage map of the shipments at sea and the next arrivals (vessel,
 * destination, ETA with its slip, deal). Positions are estimated from the schedule.
 */
import Link from 'next/link';
import { useMemo } from 'react';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { shortPortName, voyageInfo, type VoyageInfo } from '@/lib/tracking/voyages';
import { shipmentMatches } from '../lists/data';
import { VoyageMap } from '../tracking/VoyageMap';
import { cx, Section } from '../ui/ui';

export function useAtSea(): VoyageInfo[] {
  const { db, index, today, settings } = useWorkspace();
  return useMemo(
    () =>
      db.shipments
        .filter((s) => !s.archived && shipmentMatches(s, 'at_sea', index, today, settings))
        .map((s) => voyageInfo(s, index, today, settings))
        .sort((a, b) => (a.effective.estimated_arrival ?? '9999').localeCompare(b.effective.estimated_arrival ?? '9999')),
    [db.shipments, index, today, settings],
  );
}

function Arrival({ v }: { v: VoyageInfo }) {
  const { today } = useWorkspace();
  const { t, lang } = useT();
  const s = v.effective;
  const eta = s.estimated_arrival;
  const port = v.routing.pod?.name ?? s.port_of_discharge;
  const slip = v.eta.slipDays ?? 0;
  const passed = !!eta && eta < today;
  return (
    <li className="py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <Link href={routes.tracking(v.shipment.shipment_id)} className="min-w-0 truncate text-[15px] font-medium text-ink hover:text-accent">
          {s.vessel_name ?? t('Vessel not named yet', 'Navire pas encore nommé')}
        </Link>
        <span className={cx('shrink-0 font-tabular text-[14.5px]', passed ? 'font-medium text-wait' : 'text-ink')}>{eta ? fmtDate(eta, lang, { withYear: eta.slice(0, 4) !== today.slice(0, 4) }) : '—'}</span>
      </div>
      <div className="mt-0.5 flex items-baseline justify-between gap-3 text-[14px] text-muted">
        <span className="flex min-w-0 items-baseline gap-x-3">
          {port ? <span className="truncate">{t(`to ${shortPortName(port)}`, `vers ${shortPortName(port)}`)}</span> : null}
          {v.deal ? (
            <Link href={routes.deal(v.deal.deal_id)} className="shrink-0 text-ink-2 hover:text-accent hover:underline">
              {v.deal.deal_reference}
            </Link>
          ) : null}
        </span>
        <span className="shrink-0">
          {eta ? (passed ? <span className="text-wait">{t('ETA passed', 'ETA dépassée')}</span> : fmtRelative(eta, today, lang)) : null}
          {slip > 0 && !passed ? (
            <span className="text-wait" title={t(`ETA moved ${slip} day(s) later than first announced`, `ETA repoussée de ${slip} jour(s) par rapport à l'annonce initiale`)}>
              {t(`, ${slip} d late`, `, +${slip} j`)}
            </span>
          ) : null}
        </span>
      </div>
    </li>
  );
}

export function AtSea({ voyages, max = 4 }: { voyages: VoyageInfo[]; max?: number }) {
  const { t } = useT();
  const next = voyages.slice(0, max);
  return (
    <Section
      title={t('At sea', 'En mer')}
      action={
        <Link href={routes.tracking()} className="text-[14px] font-medium text-accent hover:underline">
          {t('All vessels', 'Tous les navires')}
        </Link>
      }
    >
      {voyages.length ? (
        <>
          <VoyageMap shipments={voyages.map((v) => v.shipment)} variant="compact" height={196} />
          <h3 className="mt-5 text-[14.5px] font-semibold text-ink-2">{t('Next arrivals', 'Prochaines arrivées')}</h3>
          <ul className="mt-1 divide-y divide-line">
            {next.map((v) => (
              <Arrival key={v.shipment.shipment_id} v={v} />
            ))}
          </ul>
        </>
      ) : (
        <p className="text-[14.5px] text-muted">{t('No vessel at sea right now.', 'Aucun navire en mer pour le moment.')}</p>
      )}
    </Section>
  );
}
