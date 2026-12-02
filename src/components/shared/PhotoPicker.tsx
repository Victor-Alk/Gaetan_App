'use client';
/**
 * Add, change or remove the photo or logo of a company or a contact. The image is cropped square
 * and reduced in this browser (lib/photos.ts), kept in the browser's file store, and — when Google
 * is connected — copied to his Drive ("03 - Companies") so his phone can show it too.
 */
import { Camera, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Company, Contact } from '@/lib/domain/schemas';
import { uploadFile } from '@/lib/google/drive';
import { useT } from '@/lib/i18n';
import { AVATAR_MIME, prepareAvatar, savePhoto } from '@/lib/photos';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { useGoogle } from '../google/GoogleProvider';
import { Avatar } from '../ui/Avatar';
import { useToast } from '../ui/overlay';
import { cx } from '../ui/ui';

type Target = { kind: 'company'; row: Company } | { kind: 'contact'; row: Contact };

export function PhotoPicker({ target, size = 64, className }: { target: Target; size?: number; className?: string }) {
  const { store, workspace } = useWorkspace();
  const g = useGoogle();
  const { t } = useT();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const row = target.row;
  const name = target.kind === 'company' ? target.row.company_name : target.row.full_name;
  const id = target.kind === 'company' ? target.row.company_id : target.row.contact_id;
  const ctx = { actor: 'user' as const, source: 'photo' };

  const update = (patch: { photo_id: string | null; photo_drive_id: string | null }) => {
    if (target.kind === 'company') store.update('companies', id, patch, ctx);
    else store.update('contacts', id, patch, ctx);
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast(t('Choose an image (JPEG, PNG, HEIC…).', 'Choisissez une image (JPEG, PNG, HEIC…).'), 'alert');
    setBusy(true);
    try {
      const p = await prepareAvatar(file);
      const safe = name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'photo';
      await savePhoto(p, workspace, `${safe}.jpg`);
      let driveId: string | null = null;
      if (g.drive) {
        try {
          const up = await uploadFile(g.drive.client, { name: `${safe} (photo).jpg`, mimeType: AVATAR_MIME, bytes: p.bytes, parentId: g.drive.tree.sections['03 - Companies'], sha256: p.hash });
          driveId = up.id;
        } catch {
          toast(t('Saved in this browser; the copy to Google Drive failed and will need another try.', 'Enregistrée dans ce navigateur ; la copie vers Google Drive a échoué.'), 'wait');
        }
      }
      update({ photo_id: p.hash, photo_drive_id: driveId });
      toast(t('Photo updated', 'Photo mise à jour'));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'alert');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className={cx('group relative inline-block shrink-0', className)}>
      <Avatar name={name} id={id} photoId={row.photo_id} driveId={row.photo_drive_id} size={size} square={target.kind === 'company'} />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={busy}
        aria-label={row.photo_id ? t('Change the photo', 'Changer la photo') : t('Add a photo', 'Ajouter une photo')}
        title={row.photo_id ? t('Change the photo', 'Changer la photo') : t('Add a photo or logo', 'Ajouter une photo ou un logo')}
        className="absolute -bottom-1 -right-1 inline-flex size-7 items-center justify-center rounded-full bg-raised text-ink-2 shadow-lg ring-1 ring-line-strong transition-colors hover:text-accent"
      >
        <Camera size={14} className={busy ? 'animate-pulse' : undefined} />
      </button>
      {row.photo_id ? (
        <button
          type="button"
          onClick={() => update({ photo_id: null, photo_drive_id: null })}
          aria-label={t('Remove the photo', 'Retirer la photo')}
          title={t('Remove the photo', 'Retirer la photo')}
          className="absolute -right-1 -top-1 hidden size-6 items-center justify-center rounded-full bg-raised text-muted ring-1 ring-line-strong hover:text-alert group-hover:inline-flex"
        >
          <Trash2 size={12} />
        </button>
      ) : null}
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}
