'use client';
/**
 * The voyage rail at the top of a deal, with clickable stations (each opens the matching tab). What
 * is missing stands next to it (components/missing/DealMissing.tsx).
 */
import type { TrackKey } from '@/lib/engine/reminders';
import { TRACK_ORDER, type DealView } from '@/lib/engine/workflow';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Dot, JourneyRail, cx, trackTone, worstTrack } from '../../ui/ui';
import { trackSentence } from '../status';

// Geometry of JourneyRail (ui.tsx): station centres are at pad + gap * i.
const GEOMETRY = { lg: { pad: 9, gap: 64, height: 18 }, md: { pad: 7.5, gap: 26, height: 15 } } as const;

function Stations({ view, size, onOpen }: { view: DealView; size: 'lg' | 'md'; onOpen: (k: TrackKey) => void }) {
  const { lang } = useT();
  const { today } = useWorkspace();
  const g = GEOMETRY[size];
  return (
    <div className={cx('relative w-fit', size === 'lg' ? 'px-5' : 'px-1')}>
      {/* The station buttons come first so their readable state precedes the drawing; z-10 keeps them on top. */}
      {TRACK_ORDER.map((k, i) => {
        const s = trackSentence(view.tracks[k], lang, today);
        const tone = trackTone(view.tracks[k].state);
        return (
          <button
            key={k}
            type="button"
            onClick={() => onOpen(k)}
            className={cx('group absolute z-10 -translate-x-1/2 rounded-lg transition-colors hover:bg-ink/[0.05] focus-visible:bg-ink/[0.05]', size === 'lg' ? '-top-2 h-[52px] w-[60px]' : '-top-2 h-[31px] w-[26px]')}
            style={{ left: (size === 'lg' ? 20 : 4) + g.pad + g.gap * i }}
          >
            {size === 'lg' ? (
              // The station's state, shown on hover or focus (and read as the button's name).
              <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-3 py-2 text-left text-[13.5px] leading-snug text-canvas opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <span className="block font-medium">{s.title}</span>{' '}
                <span className="flex items-center gap-1.5 text-canvas/85">
                  <Dot tone={tone} className={tone === 'na' ? 'bg-canvas/40' : undefined} />
                  {s.state}
                  {s.detail ? `, ${s.detail}` : ''}
                </span>
              </span>
            ) : (
              <span className="sr-only">{`${s.title}${lang === 'fr' ? ' : ' : ': '}${s.state}${s.detail ? `, ${s.detail}` : ''}`}</span>
            )}
          </button>
        );
      })}
      <JourneyRail tracks={view.tracks} size={size} animate />
    </div>
  );
}

/** The voyage rail of the deal (each station opens its tab), and under it the one most urgent state. */
export function DealRoute({ view, onOpen }: { view: DealView; onOpen: (k: TrackKey) => void }) {
  const { lang } = useT();
  const { today } = useWorkspace();
  const cell = worstTrack(view.tracks);
  const s = trackSentence(cell, lang, today);
  const allDone = cell.state === 'done' || cell.state === 'na';
  return (
    <div className="flex min-w-0 flex-col">
      <div className="-ml-[7px] hidden sm:block">
        <Stations view={view} size="lg" onOpen={onOpen} />
      </div>
      <div className="-ml-1 sm:hidden">
        <Stations view={view} size="md" onOpen={onOpen} />
      </div>
      <p className="mt-3 flex min-h-[21px] items-baseline gap-2 text-[14.5px]">
        <Dot tone={trackTone(cell.state)} className="translate-y-[-1px] self-center" />
        {allDone ? (
          <span className="text-ink-2">{lang === 'fr' ? 'Toutes les étapes sont terminées.' : 'Every station is done.'}</span>
        ) : (
          <span className="min-w-0">
            <span className="font-medium text-ink">{s.title}</span>
            <span className="text-ink-2">
              {lang === 'fr' ? ' : ' : ': '}
              {s.state}
            </span>
            {s.detail ? <span className="text-muted">, {s.detail}</span> : null}
          </span>
        )}
      </p>
    </div>
  );
}
