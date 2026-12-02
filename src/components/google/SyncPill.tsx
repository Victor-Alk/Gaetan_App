'use client';
/**
 * The Google status in the top bar: quiet when all is well, amber when the connection must be
 * renewed (one click), red when the sync failed (opens Settings → Connexions). Hidden in the demo
 * and when Google is not configured.
 */
import { Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useGoogle } from './GoogleProvider';
import { syncedLabel } from './state';

/** The current time, refreshed every `everyMs` (for "il y a 2 min"). */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

const BASE = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] transition-colors';

export function SyncPill() {
  const { t, lang } = useT();
  const g = useGoogle();
  const now = useNow();
  const { kind, at } = g.pill;
  if (kind === 'hidden') return null;
  const settings = routes.settings('connections');

  if (kind === 'reconnect') {
    return (
      <button
        type="button"
        onClick={() => void g.reconnect()}
        title={t('The Google connection lasts about an hour. One click renews it.', 'La connexion Google dure environ une heure. Un clic la renouvelle.')}
        className={cx(BASE, 'bg-wait-soft font-medium text-wait hover:brightness-[0.97]')}
      >
        <RefreshCw size={13} strokeWidth={2.2} />
        <span className="sm:hidden">{t('Reconnect', 'Reconnecter')}</span>
        <span className="hidden sm:inline">{t('Reconnect Google', 'Reconnecter Google')}</span>
      </button>
    );
  }
  if (kind === 'error') {
    return (
      <Link href={settings} className={cx(BASE, 'bg-alert-soft font-medium text-alert hover:brightness-[0.97]')} title={g.error ? g.error[lang] : undefined}>
        <span aria-hidden className="size-2 rounded-full bg-alert" />
        <span className="sm:hidden">{t('Sync error', 'Erreur sync')}</span>
        <span className="hidden sm:inline">{t('Sync error', 'Erreur de synchronisation')}</span>
      </Link>
    );
  }
  const label =
    kind === 'connecting'
      ? t('Connecting to Google…', 'Connexion à Google…')
      : kind === 'syncing'
        ? t('Synchronising…', 'Synchronisation…')
        : kind === 'synced' && at
          ? syncedLabel(at, now, lang)
          : kind === 'connected'
            ? t('Connected to Google', 'Connecté à Google')
            : t('Google not connected', 'Google non connecté');
  const busy = kind === 'connecting' || kind === 'syncing';
  return (
    <Link href={settings} aria-label={label} title={label} className={cx(BASE, 'text-muted hover:bg-sunken hover:text-ink-2')}>
      {busy ? <Loader2 size={13} className="animate-spin text-info" /> : <span aria-hidden className={cx('size-2 rounded-full', kind === 'off' ? 'bg-faint' : 'bg-ok')} />}
      <span className="hidden sm:inline">{label}</span>
    </Link>
  );
}
