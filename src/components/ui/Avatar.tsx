'use client';
/**
 * Partner avatar: the photo or logo when one was added (from this browser, or fetched once from his
 * Drive), otherwise initials on a stable colour. A ring can carry one state (red: overdue follow-up,
 * amber: due today), like a story ring.
 */
import { useEffect, useState } from 'react';
import { avatarTint, initials, photoUrl, type AvatarTint } from '@/lib/photos';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { useGoogle } from '../google/GoogleProvider';
import { download } from '@/lib/google/drive';
import { cx } from './ui';

const TINT: Record<AvatarTint, string> = {
  teal: 'bg-tint-teal',
  sky: 'bg-tint-sky',
  violet: 'bg-tint-violet',
  amber: 'bg-tint-amber',
  rose: 'bg-tint-rose',
  lime: 'bg-tint-lime',
  indigo: 'bg-tint-indigo',
  sand: 'bg-tint-sand',
};

const RING = { alert: 'ring-2 ring-alert ring-offset-2 ring-offset-canvas', wait: 'ring-2 ring-wait ring-offset-2 ring-offset-canvas', accent: 'ring-2 ring-accent ring-offset-2 ring-offset-canvas', none: '' } as const;

export function usePhoto(photoId: string | null | undefined, driveId?: string | null): string | null {
  const { workspace } = useWorkspace();
  const g = useGoogle();
  const client = g.drive?.client ?? null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!photoId) {
      setUrl(null);
      return;
    }
    void photoUrl(photoId, { workspace, fetchMissing: driveId && client ? () => download(client, driveId) : undefined }).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [photoId, driveId, client, workspace]);
  return url;
}

export function Avatar({
  name,
  id,
  photoId,
  driveId,
  size = 36,
  ring = 'none',
  square = false,
  className,
  title,
}: {
  name: string;
  /** Stable key for the colour (company or contact id). */
  id?: string | null;
  photoId?: string | null;
  driveId?: string | null;
  size?: number;
  ring?: keyof typeof RING;
  /** Companies are shown with rounded squares (logos), people with circles. */
  square?: boolean;
  className?: string;
  title?: string;
}) {
  const url = usePhoto(photoId, driveId);
  const shape = square ? 'rounded-[28%]' : 'rounded-full';
  const fontSize = Math.max(10, Math.round(size * 0.36));
  return (
    <span
      title={title ?? name}
      className={cx('relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden font-semibold text-white/95', shape, RING[ring], !url && TINT[avatarTint(id ?? name)], className)}
      style={{ width: size, height: size, fontSize, letterSpacing: '-0.02em' }}
    >
      {url ? <img src={url} alt="" className="size-full object-cover" draggable={false} /> : <span aria-hidden>{initials(name)}</span>}
      <span className={cx('pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/10', shape)} aria-hidden />
    </span>
  );
}

/** A row of overlapping avatars (e.g. the counterparties of a deal). */
export function AvatarPair({ a, b, size = 30 }: { a: { name: string; id?: string | null; photoId?: string | null; driveId?: string | null } | null; b: { name: string; id?: string | null; photoId?: string | null; driveId?: string | null } | null; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center">
      {a ? <Avatar {...a} size={size} square className="ring-2 ring-canvas" /> : null}
      {b ? <Avatar {...b} size={size} square className={cx('ring-2 ring-canvas', a && '-ml-2.5')} /> : null}
    </span>
  );
}
