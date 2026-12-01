'use client';
/**
 * Workspaces (demo or your own), backups and restores, the workbook download and resets.
 * Restoring validates every row first and asks for confirmation before replacing anything.
 */
import { Download, FileSpreadsheet, FlaskConical, HardDrive, RotateCcw, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, Notice } from '@/components/ui/ui';
import { formatDate } from '@/lib/dates';
import { TABLES } from '@/lib/domain/schemas';
import { backupFilename, backupJson, checkBackup, type BackupCheck } from '@/lib/export/backup';
import { downloadBlob } from '@/lib/export/download';
import { databaseWorkbook, workbookFilename } from '@/lib/export/workbook';
import { XLSX_MIME } from '@/lib/export/xlsx';
import { useT } from '@/lib/i18n';
import { listBackups, readBackup } from '@/lib/store/persistence';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Section } from './shared';

type Pending = { source: string; check: BackupCheck };

function RestorePreview({ pending, onCancel, onConfirm }: { pending: Pending; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useT();
  const [accept, setAccept] = useState(false);
  const { check } = pending;
  const invalid = check.issues.length;
  const total = check.counts.reduce((s, c) => s + c.valid, 0);
  if (!check.ok)
    return (
      <Notice tone="alert" title={t('This file cannot be restored', 'Ce fichier ne peut pas être restauré')} action={<Button size="sm" onClick={onCancel}>{t('Close', 'Fermer')}</Button>}>
        {check.error}
      </Notice>
    );
  return (
    <div className="rounded-lg border border-wait/40 bg-wait-soft/40 p-3 text-[13px]">
      <div className="font-semibold text-ink">{t(`Ready to restore: ${pending.source}`, `Prêt à restaurer : ${pending.source}`)}</div>
      {check.meta?.exported_at ? (
        <div className="text-muted">
          {t('Saved on', 'Enregistrée le')} {check.meta.exported_at.slice(0, 10)}
          {check.meta.workspace ? ` · ${check.meta.workspace === 'demo' ? t('demo workspace', 'espace de démonstration') : t('your workspace', 'votre espace')}` : ''}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {check.counts
          .filter((c) => c.total)
          .map((c) => (
            <Badge key={c.table} tone={c.valid < c.total ? 'alert' : 'neutral'}>
              {TABLES[c.table].sheet}: {c.valid}
              {c.valid < c.total ? ` / ${c.total}` : ''}
            </Badge>
          ))}
      </div>
      {invalid ? (
        <div className="mt-3">
          <div className="font-medium text-alert">{t(`${invalid} row(s) do not pass validation and would not be restored:`, `${invalid} ligne(s) ne passent pas la validation et ne seraient pas restaurées :`)}</div>
          <ul className="mt-1 max-h-48 overflow-y-auto text-[12px] text-ink-2">
            {check.issues.slice(0, 50).map((i, n) => (
              <li key={n}>
                <b>{TABLES[i.table].sheet}</b> #{i.index + 1}
                {i.id ? ` (${i.id})` : ''}: {i.messages.slice(0, 3).join('; ')}
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} className="accent-[var(--color-accent)]" />
            {t('I understand that these rows will be left out.', 'Je comprends que ces lignes seront écartées.')}
          </label>
        </div>
      ) : null}
      {check.unknownTables.length ? <div className="mt-2 text-[12px] text-muted">{t(`Ignored sections: ${check.unknownTables.join(', ')}`, `Sections ignorées : ${check.unknownTables.join(', ')}`)}</div> : null}
      <p className="mt-3 text-[12.5px]">{t(`Everything currently in this workspace will be replaced by these ${total} rows. Download a backup first if you may need today’s data.`, `Tout le contenu actuel de cet espace sera remplacé par ces ${total} lignes. Téléchargez d’abord une sauvegarde si vous pourriez avoir besoin des données actuelles.`)}</p>
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t('Cancel', 'Annuler')}
        </Button>
        <Button size="sm" variant="danger" disabled={invalid > 0 && !accept} onClick={onConfirm}>
          {t('Replace with this backup', 'Remplacer par cette sauvegarde')}
        </Button>
      </div>
    </div>
  );
}

export function WorkspaceSettings() {
  const { t, lang } = useT();
  const { workspace, meta, db, today, settings, switchWorkspace, resetDemo, resetLocal, replaceDb, saveError } = useWorkspace();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [backups, setBackups] = useState<string[]>([]);
  const [resetText, setResetText] = useState('');
  const [confirmDemoReset, setConfirmDemoReset] = useState(false);

  useEffect(() => setBackups(listBackups(workspace)), [workspace, db]);

  const downloadBackup = () => {
    downloadBlob(backupJson(db, workspace, new Date().toISOString()), backupFilename(workspace, today), 'application/json');
    toast(t('Backup downloaded. Keep it somewhere safe.', 'Sauvegarde téléchargée. Gardez-la en lieu sûr.'));
  };
  const downloadWorkbook = () => {
    downloadBlob(databaseWorkbook(db, today, settings) as BlobPart, workbookFilename(workspace, today), XLSX_MIME);
    toast(t('Workbook downloaded.', 'Classeur téléchargé.'));
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) {
      toast(t('This file is too large to be a TradeDesk backup.', 'Ce fichier est trop volumineux pour une sauvegarde TradeDesk.'), 'alert');
      return;
    }
    const text = await f.text();
    setPending({ source: f.name, check: checkBackup(text) });
    if (fileRef.current) fileRef.current.value = '';
  };
  const restoreAuto = (date: string) => {
    const snapshot = readBackup(workspace, date);
    if (!snapshot) {
      toast(t('This automatic backup could not be read.', 'Cette sauvegarde automatique est illisible.'), 'alert');
      return;
    }
    setPending({ source: t(`automatic backup of ${formatDate(date, lang)}`, `sauvegarde automatique du ${formatDate(date, lang)}`), check: checkBackup(JSON.stringify(snapshot)) });
  };
  const confirmRestore = () => {
    if (!pending?.check.ok) return;
    replaceDb(pending.check.db, `Restored from ${pending.source}`);
    toast(t('Backup restored.', 'Sauvegarde restaurée.'));
    setPending(null);
  };

  return (
    <div className="flex flex-col gap-4">
      {saveError ? (
        <Notice tone="alert" title={t('This browser is not saving your changes', 'Ce navigateur n’enregistre pas vos modifications')} action={<Button size="sm" variant="danger" icon={<Download size={14} />} onClick={downloadBackup}>{t('Download a backup now', 'Télécharger une sauvegarde')}</Button>}>
          {t('Storage is blocked or full (', 'Le stockage est bloqué ou plein (')}
          {saveError}
          {t('). Download a backup now, then free some space or allow site storage.', '). Téléchargez une sauvegarde maintenant, puis libérez de l’espace ou autorisez le stockage du site.')}
        </Notice>
      ) : null}

      <Section title={t('Current workspace', 'Espace actuel')}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            {workspace === 'demo' ? <FlaskConical size={20} className="mt-0.5 text-wait" /> : <HardDrive size={20} className="mt-0.5 text-accent" />}
            <div>
              <div className="text-[14px] font-semibold text-ink">{workspace === 'demo' ? t('Demonstration workspace', 'Espace de démonstration') : t('Your workspace', 'Votre espace')}</div>
              <div className="text-[12.5px] text-muted">
                {workspace === 'demo' ? t('Fictional companies, vessels and figures, to explore TradeDesk safely.', 'Sociétés, navires et montants fictifs, pour découvrir TradeDesk sans risque.') : t('Your real data, saved in this browser on this computer.', 'Vos vraies données, enregistrées dans ce navigateur sur cet ordinateur.')}{' '}
                {t('Created', 'Créé le')} {formatDate(meta.createdOn, lang)}.
              </div>
            </div>
          </div>
          {workspace === 'demo' ? (
            <Button variant="primary" onClick={() => switchWorkspace('local')}>
              {t('Start my own workspace', 'Démarrer mon propre espace')}
            </Button>
          ) : (
            <Button onClick={() => switchWorkspace('demo')}>{t('Open the demo', 'Ouvrir la démo')}</Button>
          )}
        </div>
        <p className="mt-2 text-[12px] text-muted">{t('Your own workspace starts empty the first time. The demo is kept separately: switching never mixes or deletes data.', 'Votre espace démarre vide la première fois. La démo est gardée à part : changer d’espace ne mélange ni ne supprime aucune donnée.')}</p>
      </Section>

      <Section title={t('Backups', 'Sauvegardes')} description={t('A backup is one JSON file holding every table of this workspace. It never contains your API key.', 'Une sauvegarde est un fichier JSON contenant toutes les tables de cet espace. Elle ne contient jamais votre clé API.')}>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<Download size={15} />} onClick={downloadBackup}>
            {t('Download a backup (.json)', 'Télécharger une sauvegarde (.json)')}
          </Button>
          <Button icon={<Upload size={15} />} onClick={() => fileRef.current?.click()}>
            {t('Restore from a backup file…', 'Restaurer depuis un fichier…')}
          </Button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
          <Button icon={<FileSpreadsheet size={15} />} onClick={downloadWorkbook}>
            {t('Download the workbook (.xlsx)', 'Télécharger le classeur (.xlsx)')}
          </Button>
        </div>
        {pending ? (
          <div className="mt-3">
            <RestorePreview pending={pending} onCancel={() => setPending(null)} onConfirm={confirmRestore} />
          </div>
        ) : null}
        <div className="mt-4">
          <div className="mb-1 text-[12.5px] font-medium text-ink-2">{t('Automatic daily backups in this browser (last 7 days)', 'Sauvegardes quotidiennes automatiques dans ce navigateur (7 derniers jours)')}</div>
          {backups.length ? (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {backups.map((d) => (
                <li key={d} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[13px]">
                  <span className="font-tabular">{formatDate(d, lang)}</span>
                  <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => restoreAuto(d)}>
                    {t('Restore…', 'Restaurer…')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12.5px] text-muted">{t('None yet: the first one is made today.', 'Aucune pour l’instant : la première est faite aujourd’hui.')}</p>
          )}
          <p className="mt-1 text-[12px] text-muted">{t('Automatic backups stay in this browser: they are lost if the browser data is cleared. Download a file regularly.', 'Les sauvegardes automatiques restent dans ce navigateur : elles disparaissent si les données du navigateur sont effacées. Téléchargez régulièrement un fichier.')}</p>
        </div>
      </Section>

      <Section title={t('Start again', 'Recommencer')}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-[13.5px] font-medium">{t('Reset the demo', 'Réinitialiser la démo')}</div>
              <div className="text-[12.5px] text-muted">{t('Rebuilds the fictional data with dates around today. Your own workspace is not touched.', 'Recrée les données fictives avec des dates autour d’aujourd’hui. Votre espace n’est pas touché.')}</div>
            </div>
            {confirmDemoReset ? (
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  onClick={() => {
                    resetDemo();
                    setConfirmDemoReset(false);
                    toast(t('Demo reset.', 'Démo réinitialisée.'));
                  }}
                >
                  {t('Confirm reset', 'Confirmer')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDemoReset(false)}>
                  {t('Cancel', 'Annuler')}
                </Button>
              </div>
            ) : (
              <Button onClick={() => setConfirmDemoReset(true)}>{t('Reset the demo…', 'Réinitialiser la démo…')}</Button>
            )}
          </div>
          <div className="rounded-lg border border-alert/30 p-3">
            <div className="text-[13.5px] font-medium text-alert">{t('Erase my workspace', 'Effacer mon espace')}</div>
            <div className="text-[12.5px] text-muted">{t('Deletes every deal, company, document and backup of your own workspace in this browser. This cannot be undone. Download a backup first.', 'Supprime toutes les affaires, sociétés, documents et sauvegardes de votre espace dans ce navigateur. Action irréversible. Téléchargez d’abord une sauvegarde.')}</div>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
              <TextField label={t('Type RESET to confirm', 'Tapez RESET pour confirmer')} value={resetText} onChange={(v) => setResetText(v ?? '')} mono className="sm:w-56" />
              <Button
                variant="danger"
                disabled={resetText !== 'RESET'}
                onClick={async () => {
                  await resetLocal();
                  setResetText('');
                  toast(t('Your workspace was erased.', 'Votre espace a été effacé.'));
                }}
              >
                {t('Erase my workspace', 'Effacer mon espace')}
              </Button>
            </div>
          </div>
        </div>
      </Section>
    </div>
  );
}
