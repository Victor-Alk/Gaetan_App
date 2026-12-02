'use client';
/**
 * Settings → Connexions → "Google (Gmail et Drive)": paste the client ID, connect, see the
 * account, the workbook and the sync, renew or end the connection. Every state of the connection
 * has its own plain explanation (demo, not configured, not connected, connecting, to renew,
 * connected, setup or sync error).
 */
import { ExternalLink, FileSpreadsheet, FlaskConical, FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { fieldLabel } from '@/components/documents/labels';
import { TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, Dot, Notice, cx } from '@/components/ui/ui';
import { isValidClientId, SPREADSHEET_TITLE } from '@/lib/google';
import type { SyncConflict } from '@/lib/sheets/sync';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Section } from '../settings/shared';
import { useGoogle, type GoogleContextValue } from './GoogleProvider';
import { useNow } from './SyncPill';
import { displayValue, onlySendMissing, relativeTime, shortClientId, syncedLabel } from './state';

export const SETUP_GUIDE_URL = 'https://github.com/Victor-Alk/Gaetan_App/blob/main/docs/GOOGLE_SETUP.fr.md';
const PERMISSIONS_URL = 'https://myaccount.google.com/permissions';

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent underline-offset-2 hover:underline">
      {children}
      <ExternalLink size={12.5} aria-hidden />
    </a>
  );
}

/** What TradeDesk can and cannot reach in his Google account. */
function AccessList({ sending }: { sending: boolean }) {
  const { t } = useT();
  const can = [
    ...(sending
      ? [t('Send your expense requests to your manager, and their follow-up when you click. The address is the one in Expenses, Settings.', 'Envoyer vos demandes de remboursement à votre responsable, et leur relance quand vous cliquez. L’adresse est celle des réglages de Frais.')]
      : []),
    t('Read your e-mails, read-only, and only those matching your filters (Settings, E-mail).', 'Lire vos e-mails, en lecture seule, et seulement ceux qui correspondent à vos filtres (Paramètres, E-mail).'),
    t('Create and arrange its own files in your Drive: the TradeDesk folder, the documents and the workbook.', 'Créer et ranger ses propres fichiers dans votre Drive : le dossier TradeDesk, les documents et le classeur.'),
  ];
  const cannot = [
    sending
      ? t('Delete or change an e-mail. Every other message (customers, suppliers, forwarders) stays a draft that you send.', 'Supprimer ou modifier un e-mail. Tous les autres messages (clients, fournisseurs, transitaires) restent des brouillons que vous envoyez.')
      : t('Send, delete or change an e-mail.', 'Envoyer, supprimer ou modifier un e-mail.'),
    t('See the other files of your Drive, or share any file.', 'Voir les autres fichiers de votre Drive, ou partager un fichier.'),
    t('Keep the access: it lasts about an hour, stays in this tab and is never saved.', 'Garder l’accès : il dure environ une heure, reste dans cet onglet et n’est jamais enregistré.'),
  ];
  return (
    <div className="grid gap-x-8 gap-y-4 text-[14px] leading-snug sm:grid-cols-2">
      <div>
        <div className="mb-1.5 font-medium text-ink">{t('TradeDesk can', 'TradeDesk peut')}</div>
        <ul className="flex flex-col gap-1.5 text-ink-2">
          {can.map((x) => (
            <li key={x} className="flex gap-2">
              <Dot tone="ok" className="mt-[6px]" />
              <span>{x}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="mb-1.5 font-medium text-ink">{t('TradeDesk cannot', 'TradeDesk ne peut pas')}</div>
        <ul className="flex flex-col gap-1.5 text-ink-2">
          {cannot.map((x) => (
            <li key={x} className="flex gap-2">
              <Dot tone="na" className="mt-[6px]" />
              <span>{x}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-muted">
          {t('You can remove the access at any time: ', 'Vous pouvez retirer l’accès à tout moment : ')}
          <ExtLink href={PERMISSIONS_URL}>myaccount.google.com/permissions</ExtLink>
        </p>
      </div>
    </div>
  );
}

/** The client ID field (first setup, or "Modifier"). */
function ClientIdForm({ onDone }: { onDone?: () => void }) {
  const { t } = useT();
  const { settings, updateSettings } = useWorkspace();
  const toast = useToast();
  const [value, setValue] = useState<string | null>(settings.google.client_id || null);
  const [touched, setTouched] = useState(false);
  const v = (value ?? '').trim();
  const valid = isValidClientId(v);
  const removing = !v && !!settings.google.client_id;
  const save = () => {
    setTouched(true);
    if (!valid && !removing) return;
    updateSettings({ google: { ...settings.google, client_id: v } });
    toast(removing ? t('Client ID removed.', 'Identifiant retiré.') : t('Client ID saved.', 'Identifiant enregistré.'));
    onDone?.();
  };
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <TextField
        label={t('OAuth client ID', 'Identifiant client OAuth')}
        value={value}
        onChange={(x) => {
          setValue(x);
          setTouched(false);
        }}
        placeholder="1234567890-abc123.apps.googleusercontent.com"
        mono
        className="min-w-0 flex-1"
        error={touched && !valid && !removing ? t('A client ID ends with .apps.googleusercontent.com. Copy it again from Google Cloud.', 'Un identifiant client se termine par .apps.googleusercontent.com. Recopiez-le depuis Google Cloud.') : undefined}
        hint={t('Not a secret: Google accepts it only from the TradeDesk site. Never paste the “client secret”.', 'Ce n’est pas un secret : Google ne l’accepte que depuis le site TradeDesk. Ne collez jamais le « code secret du client ».')}
      />
      <div className="flex gap-2 sm:pt-[22px]">
        {onDone && settings.google.client_id ? (
          <Button variant="ghost" onClick={onDone}>
            {t('Cancel', 'Annuler')}
          </Button>
        ) : null}
        <Button variant={valid ? 'primary' : 'secondary'} onClick={save} disabled={!v && !removing}>
          {removing ? t('Remove', 'Retirer') : t('Save', 'Enregistrer')}
        </Button>
      </div>
    </div>
  );
}

/** A numbered step of the first setup. */
function SetupStep({ n, title, done, children }: { n: number; title: ReactNode; done?: boolean; children?: ReactNode }) {
  return (
    <li className="flex gap-3.5">
      <span aria-hidden className={cx('mt-[1px] inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold font-tabular', done ? 'bg-ok text-on-solid' : 'bg-ink text-canvas')}>
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium text-ink">{title}</div>
        {children ? <div className="mt-1.5 text-[14px] leading-snug text-muted">{children}</div> : null}
      </div>
    </li>
  );
}

function StatusLine({ tone, label, email, action }: { tone: 'ok' | 'wait' | 'na' | 'info'; label: string; email?: string | null; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-full text-[16px] font-semibold', tone === 'ok' ? 'bg-ok-soft text-ok' : tone === 'wait' ? 'bg-wait-soft text-wait' : tone === 'info' ? 'bg-info-soft text-info' : 'bg-sunken text-muted')}>G</span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[15px] font-medium text-ink">
            <Dot tone={tone} />
            {label}
          </div>
          {email ? <div className="truncate text-[14px] text-muted">{email}</div> : null}
        </div>
      </div>
      {action ? <div className="flex shrink-0 flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}

function ClientIdLine() {
  const { t } = useT();
  const g = useGoogle();
  const [editing, setEditing] = useState(false);
  if (editing) return <ClientIdForm onDone={() => setEditing(false)} />;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-muted">
      <span>{t('Client ID', 'Identifiant client')}</span>
      <span title={g.clientId} className="min-w-0 break-all font-mono text-[13px] text-ink-2">
        {shortClientId(g.clientId)}
      </span>
      <button type="button" onClick={() => setEditing(true)} className="font-medium text-accent hover:underline">
        {t('Change', 'Modifier')}
      </button>
    </div>
  );
}

/** Workbook, Drive folder and the synchronisation. */
function WorkbookAndSync({ g }: { g: GoogleContextValue }) {
  const { t, lang } = useT();
  const now = useNow();
  const s = g.sync;
  const connected = g.phase === 'connected';
  const working = g.setup.state === 'working';
  const syncing = s?.state === 'syncing' || working;
  const counts = s?.counts;
  const written = counts ? counts.rowsUpdated + counts.rowsAppended : 0;
  const taken = counts ? counts.patched + counts.inserted : 0;
  const mode =
    s?.mode === 'upload'
      ? t('First synchronisation: your workspace was copied into the workbook.', 'Première synchronisation : votre espace a été copié dans le classeur.')
      : s?.mode === 'import'
        ? t('First synchronisation: the workbook’s content was brought into your workspace.', 'Première synchronisation : le contenu du classeur a été repris dans votre espace.')
        : s?.mode === 'merge'
          ? t('First synchronisation: your workspace and the workbook were brought together.', 'Première synchronisation : votre espace et le classeur ont été rapprochés.')
          : null;
  const detail = [
    written ? t(`${written} row(s) written to the workbook`, `${written} ligne(s) écrite(s) dans le classeur`) : null,
    taken ? t(`${taken} change(s) taken from the workbook`, `${taken} modification(s) reprise(s) du classeur`) : null,
    counts?.failed ? t(`${counts.failed} change(s) from the workbook refused`, `${counts.failed} modification(s) du classeur refusée(s)`) : null,
  ].filter(Boolean);
  const folderUrl = g.tree ? `https://drive.google.com/drive/folders/${encodeURIComponent(g.tree.rootId)}` : null;

  return (
    <div className="flex flex-col gap-5">
      <ul className="flex flex-col gap-3">
        <li className="flex items-start gap-3">
          <FileSpreadsheet size={17} className="mt-[2px] shrink-0 text-ok" />
          <div className="min-w-0 flex-1 text-[14.5px]">
            <div className="text-ink">{t('The workbook', 'Le classeur')}</div>
            <div className="text-[14px] text-muted">
              {g.workbook ? (
                <>
                  {SPREADSHEET_TITLE}
                  {g.workbook.url ? (
                    <>
                      {', '}
                      <ExtLink href={g.workbook.url}>{t('open in Google Sheets', 'ouvrir dans Google Sheets')}</ExtLink>
                    </>
                  ) : null}
                </>
              ) : working ? (
                t('Being created in your Drive…', 'En cours de création dans votre Drive…')
              ) : (
                t('Created at the first connection.', 'Créé à la première connexion.')
              )}
            </div>
          </div>
        </li>
        <li className="flex items-start gap-3">
          <FolderOpen size={17} className="mt-[2px] shrink-0 text-info" />
          <div className="min-w-0 flex-1 text-[14.5px]">
            <div className="text-ink">{t('The TradeDesk folder in Drive', 'Le dossier TradeDesk dans Drive')}</div>
            <div className="text-[14px] text-muted">
              {folderUrl ? (
                <>
                  {t('Approved documents are filed in one folder per deal, and your expense receipts are copied there, ', 'Les documents approuvés y sont classés, un dossier par affaire, et vos justificatifs de frais y sont copiés, ')}
                  <ExtLink href={folderUrl}>{t('open in Drive', 'ouvrir dans Drive')}</ExtLink>
                </>
              ) : (
                t('Approved documents are filed there, one folder per deal, and your expense receipts are copied there.', 'Les documents approuvés y sont classés, un dossier par affaire, et vos justificatifs de frais y sont copiés.')
              )}
              {g.pendingFilings ? <span className="block text-wait">{t(`${g.pendingFilings} approved document(s) wait to be filed: they will be at the next connection.`, `${g.pendingFilings} document(s) approuvé(s) attendent d’être classés : ils le seront à la prochaine connexion.`)}</span> : null}
            </div>
          </div>
        </li>
      </ul>

      <div className="border-t border-line pt-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[15px] font-medium text-ink">
              {syncing ? <Loader2 size={14} className="animate-spin text-info" /> : <Dot tone={s?.state === 'error' ? 'alert' : s?.state === 'needs-reconnect' ? 'wait' : s?.lastSyncedAt ? 'ok' : 'na'} />}
              {syncing ? t('Synchronising…', 'Synchronisation…') : s?.lastSyncedAt ? syncedLabel(s.lastSyncedAt, now, lang) : t('Not synchronised yet', 'Pas encore synchronisé')}
            </div>
            <p className="mt-0.5 max-w-[62ch] text-[14px] leading-snug text-muted">
              {mode ? `${mode} ` : ''}
              {detail.length ? `${detail.join(', ')}.` : s?.lastSyncedAt ? t('Nothing to change.', 'Rien à changer.') : t('Every change is sent to the workbook a few seconds later, and edits made in Google Sheets come back here.', 'Chaque modification part vers le classeur quelques secondes plus tard, et ce que vous modifiez dans Google Sheets revient ici.')}
            </p>
          </div>
          <Button size="sm" icon={<RefreshCw size={13} />} disabled={!connected || syncing || !s} onClick={() => void g.syncNow()} className="shrink-0 self-start">
            {t('Synchronise now', 'Synchroniser maintenant')}
          </Button>
        </div>

        {s?.state === 'error' && s.error ? (
          <div className="mt-3">
            <Notice tone="alert" title={t('The last synchronisation failed', 'La dernière synchronisation a échoué')}>
              {s.error[lang]} {s.lastAttemptAt ? t(`Tried ${relativeTime(s.lastAttemptAt, now, lang)}. Your changes are kept in this browser.`, `Essai ${relativeTime(s.lastAttemptAt, now, lang)}. Vos modifications sont gardées dans ce navigateur.`) : null}
            </Notice>
          </div>
        ) : null}
        {s?.baseStorage === 'memory' ? (
          <p className="mt-3 text-[13.5px] text-muted">
            {t('This browser could not keep the last synchronised version: after a reload, the next synchronisation compares everything again. Nothing is lost; differences are listed as conflicts.', 'Ce navigateur n’a pas pu garder la dernière version synchronisée : après un rechargement, la prochaine synchronisation compare tout à nouveau. Rien n’est perdu ; les écarts sont listés comme conflits.')}
          </p>
        ) : null}
        {g.headerCheck && g.headerCheck.missingColumns.length ? (
          <div className="mt-3">
            <Notice tone="wait" title={t('Columns are missing in the workbook', 'Des colonnes manquent dans le classeur')}>
              {g.headerCheck.missingColumns.map((m) => `${m.sheet} : ${m.columns.join(', ')}`).join(' ; ')}.{' '}
              {t('Their values are not synchronised until the column headings are put back.', 'Leurs valeurs ne sont pas synchronisées tant que les en-têtes ne sont pas remis.')}
            </Notice>
          </div>
        ) : null}
      </div>

      {s && s.conflicts.length ? <Conflicts conflicts={s.conflicts} /> : null}
      {s && s.invalid.length ? (
        <div>
          <div className="mb-1.5 text-[15px] font-medium text-ink">{t(`${s.invalid.length} row(s) of the workbook could not be read`, `${s.invalid.length} ligne(s) du classeur illisible(s)`)}</div>
          <p className="mb-2 text-[14px] text-muted">{t('They are left as they are in the workbook and are not taken into TradeDesk. Correct them in Google Sheets.', 'Elles restent telles quelles dans le classeur et ne sont pas reprises dans TradeDesk. Corrigez-les dans Google Sheets.')}</p>
          <ul className="flex flex-col gap-1 text-[14px] text-ink-2">
            {s.invalid.slice(0, 8).map((r) => (
              <li key={`${r.sheet}-${r.rowNumber}`}>
                {t(`Tab ${r.sheet}, row ${r.rowNumber}: `, `Onglet ${r.sheet}, ligne ${r.rowNumber} : `)}
                <span className="text-muted">{r.messages.slice(0, 2).join('; ')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

const CONFLICT_REASON: Record<SyncConflict['reason'], { en: string; fr: string }> = {
  both_changed: { en: 'Changed on both sides since the last synchronisation.', fr: 'Modifiée des deux côtés depuis la dernière synchronisation.' },
  cleared_in_sheet: { en: 'Emptied in the workbook: TradeDesk never erases a value you typed.', fr: 'Effacée dans le classeur : TradeDesk n’efface jamais une valeur que vous avez saisie.' },
  no_base: { en: 'First synchronisation: the two values differ.', fr: 'Première synchronisation : les deux valeurs diffèrent.' },
};

/** Values changed on both sides: both are listed, nothing was overwritten. */
export function Conflicts({ conflicts }: { conflicts: SyncConflict[] }) {
  const { t, l, lang } = useT();
  const { index } = useWorkspace();
  const record = (c: SyncConflict): string => {
    if (c.table === 'deals') return index.deals.get(c.id)?.deal_reference ?? c.id;
    if (c.table === 'companies') return index.companies.get(c.id)?.company_name ?? c.id;
    if (c.table === 'contracts') return index.contracts.get(c.id)?.contract_reference ?? c.id;
    if (c.table === 'bookings') return index.bookings.get(c.id)?.booking_reference ?? c.id;
    if (c.table === 'shipments') return index.shipments.get(c.id)?.shipment_reference ?? c.id;
    return c.id;
  };
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-[15px] font-medium text-ink">
        {t('Different values to settle', 'Valeurs différentes à régler')}
        <Badge tone="wait">{conflicts.length}</Badge>
      </div>
      <p className="mb-3 max-w-[66ch] text-[14px] leading-snug text-muted">
        {t('Nothing was overwritten: TradeDesk keeps its value and the workbook keeps its own. Correct the wrong one, in TradeDesk or in Google Sheets, then synchronise.', 'Rien n’a été écrasé : TradeDesk garde sa valeur et le classeur garde la sienne. Corrigez celle qui est fausse, dans TradeDesk ou dans Google Sheets, puis synchronisez.')}
      </p>
      <ul className="divide-y divide-line rounded-[var(--radius-card)] bg-wait-soft/40 ring-1 ring-inset ring-wait/15">
        {conflicts.slice(0, 30).map((c) => (
          <li key={`${c.table}|${c.id}|${c.field}`} className="px-4 py-3">
            <div className="text-[14.5px] text-ink">
              <span className="font-medium">{l(fieldLabel(c.field))}</span>
              <span className="text-muted">{t(`, ${record(c)} (tab ${c.sheet})`, `, ${record(c)} (onglet ${c.sheet})`)}</span>
            </div>
            <dl className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-1 text-[14px] sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-[13px] text-muted">{t('Kept in TradeDesk', 'Gardé dans TradeDesk')}</dt>
                <dd className="break-words font-medium text-ink">{displayValue(c.localValue, lang)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[13px] text-muted">{t('Kept in the workbook', 'Gardé dans le classeur')}</dt>
                <dd className="break-words font-medium text-ink">{displayValue(c.sheetValue, lang)}</dd>
              </div>
            </dl>
            <p className="mt-1 text-[13.5px] text-muted">{CONFLICT_REASON[c.reason][lang]}</p>
          </li>
        ))}
      </ul>
      {conflicts.length > 30 ? <p className="mt-2 text-[13.5px] text-muted">{t(`And ${conflicts.length - 30} more.`, `Et ${conflicts.length - 30} autre(s).`)}</p> : null}
    </div>
  );
}

/** The whole "Google (Gmail et Drive)" block of Settings → Connexions. */
export function GoogleConnectionSection() {
  const { t, lang } = useT();
  const g = useGoogle();
  const { switchWorkspace } = useWorkspace();
  const toast = useToast();
  const [confirmOff, setConfirmOff] = useState(false);
  const { preload } = g;
  // Load the Google sign-in script now, so "Connecter Google" opens its window inside the click.
  useEffect(() => preload(), [preload]);

  const description = t(
    'Your trade e-mails arrive in “To check”, approved documents are filed in your Drive, and your deals are kept in a Google Sheets workbook you can open at any time.',
    'Vos e-mails commerciaux arrivent dans « À traiter », les documents approuvés sont classés dans votre Drive, et vos affaires sont tenues dans un classeur Google Sheets que vous pouvez ouvrir à tout moment.',
  );

  const disconnect = async () => {
    await g.disconnect();
    setConfirmOff(false);
    toast(t('Google disconnected. Your files stay in your Drive.', 'Google déconnecté. Vos fichiers restent dans votre Drive.'));
  };
  const offControl = confirmOff ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13.5px] text-muted">{t('Stop using Google here?', 'Arrêter Google ici ?')}</span>
      <Button size="sm" variant="ghost" onClick={() => setConfirmOff(false)}>
        {t('Cancel', 'Annuler')}
      </Button>
      <Button size="sm" variant="danger" onClick={() => void disconnect()}>
        {t('Disconnect', 'Déconnecter')}
      </Button>
    </div>
  ) : (
    <Button size="sm" variant="ghost" onClick={() => setConfirmOff(true)}>
      {t('Disconnect', 'Déconnecter')}
    </Button>
  );

  let body: ReactNode;
  if (g.phase === 'demo') {
    body = (
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-wait-soft text-wait">
            <FlaskConical size={18} />
          </span>
          <div className="max-w-[56ch]">
            <div className="text-[15px] font-medium text-ink">{t('Google connects to your own workspace', 'Google se connecte à votre propre espace')}</div>
            <p className="mt-0.5 text-[14px] leading-snug text-muted">
              {t('Nothing in the demonstration is linked to Google: your real e-mails and your Drive are never mixed with fictional data. Switch to your workspace to connect Google.', 'Rien dans la démonstration n’est relié à Google : vos vrais e-mails et votre Drive ne sont jamais mélangés aux données fictives. Passez à votre espace pour connecter Google.')}
            </p>
          </div>
        </div>
        <Button variant="primary" className="shrink-0" onClick={() => switchWorkspace('local')}>
          {t('Switch to my workspace', 'Passer à mon espace')}
        </Button>
      </div>
    );
  } else if (g.phase === 'unconfigured') {
    body = (
      <div className="flex flex-col gap-6">
        <ol className="flex flex-col gap-5">
          <SetupStep n={1} title={t('Create your Google client ID', 'Créez votre identifiant client Google')}>
            {t('About 15 minutes, free, once, with your Gmail account. ', 'Environ 15 minutes, gratuit, une seule fois, avec votre compte Gmail. ')}
            <ExtLink href={SETUP_GUIDE_URL}>{t('Read the step-by-step guide', 'Lire le guide pas à pas')}</ExtLink>
          </SetupStep>
          <SetupStep n={2} title={t('Paste it here', 'Collez-le ici')}>
            <div className="mt-1">
              <ClientIdForm />
            </div>
          </SetupStep>
          <SetupStep n={3} title={t('Connect Google', 'Connectez Google')}>
            {t('The button appears once the client ID is saved.', 'Le bouton apparaît une fois l’identifiant enregistré.')}
          </SetupStep>
        </ol>
      </div>
    );
  } else if (g.phase === 'disconnected' || g.phase === 'connecting') {
    const connecting = g.phase === 'connecting';
    body = (
      <div className="flex flex-col gap-4">
        <StatusLine
          tone={connecting ? 'info' : 'na'}
          label={connecting ? t('Connecting…', 'Connexion en cours…') : t('Not connected', 'Pas connecté')}
          action={
            <Button variant="primary" disabled={connecting} icon={connecting ? <Loader2 size={15} className="animate-spin" /> : null} onClick={() => void g.connect()}>
              {connecting ? t('Finish in the Google window', 'Terminez dans la fenêtre Google') : t('Connect Google', 'Connecter Google')}
            </Button>
          }
        />
        <p className="max-w-[66ch] text-[14px] leading-snug text-muted">
          {t('A Google window opens: choose your account, then allow Drive and Gmail. Google may say it “has not verified this app”: that is normal for your personal app; click Advanced, then Go to TradeDesk.', 'Une fenêtre Google s’ouvre : choisissez votre compte, puis autorisez Drive et Gmail. Google peut indiquer qu’il « n’a pas validé cette application » : c’est normal pour votre application personnelle ; cliquez sur Paramètres avancés, puis Accéder à TradeDesk.')}
        </p>
        {g.error && !connecting ? <Notice tone="alert">{g.error[lang]}</Notice> : null}
        <ClientIdLine />
      </div>
    );
  } else if (g.phase === 'expired') {
    body = (
      <div className="flex flex-col gap-5">
        <StatusLine tone="wait" label={t('Connection to renew', 'Connexion à renouveler')} email={g.email} action={offControl} />
        <Notice
          tone="wait"
          title={t('One click renews the Google connection', 'Un clic renouvelle la connexion Google')}
          action={
            <Button variant="primary" icon={<RefreshCw size={14} />} onClick={() => void g.reconnect()}>
              {t('Reconnect Google', 'Reconnecter Google')}
            </Button>
          }
        >
          {g.missingScopes.length
            ? t('A permission (Drive or Gmail) was not granted: reconnect and tick every box.', 'Une autorisation (Drive ou Gmail) n’a pas été accordée : reconnectez et cochez toutes les cases.')
            : t('For your safety, Google access lasts about an hour and is never saved. Your changes stay in this browser until then.', 'Pour votre sécurité, l’accès Google dure environ une heure et n’est jamais enregistré. Vos modifications restent dans ce navigateur d’ici là.')}
        </Notice>
        <WorkbookAndSync g={g} />
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-5">
        <StatusLine tone="ok" label={t('Connected', 'Connecté')} email={g.email ?? t('Google account', 'Compte Google')} action={offControl} />
        {g.missingScopes.length ? (
          <Notice
            tone="wait"
            title={t('A permission was not granted', 'Une autorisation n’a pas été accordée')}
            action={
              <Button size="sm" variant="primary" onClick={() => void g.connect({ consent: true })}>
                {t('Allow again', 'Autoriser de nouveau')}
              </Button>
            }
          >
            {onlySendMissing(g.missingScopes)
              ? t('Sending was not allowed: your expense requests cannot leave by themselves. Allow again and tick every box, or choose “By myself” in Expenses, Settings.', 'L’envoi n’a pas été autorisé : vos demandes de remboursement ne peuvent pas partir toutes seules. Autorisez de nouveau en cochant toutes les cases, ou choisissez « Par moi-même » dans les réglages de Frais.')
              : g.missingScopes.some((s) => s.includes('gmail')) && g.missingScopes.some((s) => s.includes('drive'))
              ? t('Drive and Gmail were not allowed. Reconnect and tick every box.', 'Drive et Gmail n’ont pas été autorisés. Reconnectez et cochez toutes les cases.')
              : g.missingScopes.some((s) => s.includes('gmail'))
                ? t('Gmail was not allowed: e-mails cannot be imported. Reconnect and tick every box.', 'Gmail n’a pas été autorisé : les e-mails ne peuvent pas être importés. Reconnectez et cochez toutes les cases.')
                : t('Drive was not allowed: nothing can be saved in your Drive. Reconnect and tick every box.', 'Drive n’a pas été autorisé : rien ne peut être enregistré dans votre Drive. Reconnectez et cochez toutes les cases.')}
          </Notice>
        ) : null}
        {g.setup.state === 'working' && !g.tree ? (
          <div role="status" className="flex items-center gap-2 text-[14.5px] text-info">
            <Loader2 size={15} className="animate-spin" />
            {t('Preparing the TradeDesk folder and the workbook in your Drive…', 'Préparation du dossier TradeDesk et du classeur dans votre Drive…')}
          </div>
        ) : null}
        {g.setup.state === 'error' && g.setup.error ? (
          <Notice
            tone="alert"
            title={t('Your Drive could not be prepared', 'Votre Drive n’a pas pu être préparé')}
            action={
              <Button size="sm" onClick={g.retrySetup}>
                {t('Try again', 'Réessayer')}
              </Button>
            }
          >
            {g.setup.error[lang]}
          </Notice>
        ) : null}
        <WorkbookAndSync g={g} />
      </div>
    );
  }

  return (
    <Section title={t('Google (Gmail and Drive)', 'Google (Gmail et Drive)')} description={description}>
      <div className="flex flex-col gap-6">
        {body}
        {g.phase !== 'demo' ? (
          <div className="border-t border-line pt-5">
            <AccessList sending={g.wantsSendPermission} />
          </div>
        ) : null}
        {g.phase === 'connected' || g.phase === 'expired' ? (
          <p className="text-[13.5px] text-muted">
            {t('Which e-mails are read is set in ', 'Les e-mails lus sont choisis dans ')}
            <Link href={routes.settings('email')} className="font-medium text-accent hover:underline">
              {t('Settings, E-mail', 'Paramètres, E-mail')}
            </Link>
            {t('. They are imported from ', '. Ils sont importés depuis ')}
            <Link href={routes.inbox()} className="font-medium text-accent hover:underline">
              {t('Documents, To check', 'Documents, À traiter')}
            </Link>
            .
          </p>
        ) : null}
      </div>
    </Section>
  );
}
