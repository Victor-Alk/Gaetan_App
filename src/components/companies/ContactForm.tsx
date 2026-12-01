'use client';
/**
 * Add or edit a contact person. An e-mail address can belong to only one contact: when it is
 * already used, saving is blocked and the existing contact is shown.
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChipsInput } from '@/components/settings/ChipsInput';
import { Modal, useToast } from '@/components/ui/overlay';
import { SelectField, TextArea, TextField } from '@/components/ui/fields';
import { Button, Notice } from '@/components/ui/ui';
import { blankRow } from '@/lib/domain/fields';
import type { Contact } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { findContactsByEmail } from './duplicates';

type Draft = Pick<Contact, 'full_name' | 'position' | 'email' | 'alternative_emails' | 'phone' | 'whatsapp' | 'preferred_language' | 'role' | 'notes'>;

const draftOf = (c: Contact | null): Draft => ({
  full_name: c?.full_name ?? '',
  position: c?.position ?? null,
  email: c?.email ?? null,
  alternative_emails: c?.alternative_emails ?? [],
  phone: c?.phone ?? null,
  whatsapp: c?.whatsapp ?? null,
  preferred_language: c?.preferred_language ?? null,
  role: c?.role ?? null,
  notes: c?.notes ?? null,
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ContactForm({ open, onClose, companyId, contact }: { open: boolean; onClose: () => void; companyId: string; contact?: Contact | null }) {
  const { t } = useT();
  const { db, index, store } = useWorkspace();
  const toast = useToast();
  const [d, setD] = useState<Draft>(() => draftOf(contact ?? null));
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    if (open) {
      setD(draftOf(contact ?? null));
      setError(null);
      setTried(false);
      setConfirmArchive(false);
    }
  }, [open, contact]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const emails = [d.email ?? '', ...d.alternative_emails].map((e) => e.trim()).filter(Boolean);
  const dupes = useMemo(() => findContactsByEmail(db.contacts, emails, contact?.contact_id), [db.contacts, emails.join('|'), contact?.contact_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const badEmail = emails.find((e) => !EMAIL.test(e));
  const problems = {
    name: !d.full_name.trim() ? t('Enter the person’s name.', 'Indiquez le nom de la personne.') : null,
    email: badEmail ? t(`“${badEmail}” is not a valid e-mail address.`, `« ${badEmail} » n’est pas une adresse e-mail valide.`) : null,
  };
  const blocked = dupes.length > 0;

  const save = () => {
    setTried(true);
    if (problems.name || problems.email || blocked) return;
    const values = { ...d, full_name: d.full_name.trim(), email: d.email?.trim().toLowerCase() || null, alternative_emails: d.alternative_emails.map((e) => e.trim().toLowerCase()) };
    try {
      if (contact) {
        store.update('contacts', contact.contact_id, values, { actor: 'user', source: 'ui:contact-form', expectedVersion: contact.record_version });
        toast(t('Contact updated.', 'Contact mis à jour.'));
      } else {
        store.insert('contacts', blankRow('contacts', { ...values, company_id: companyId }) as never, { actor: 'user', source: 'ui:contact-form' });
        toast(t('Contact added.', 'Contact ajouté.'));
      }
      onClose();
    } catch (e) {
      if (e instanceof ConflictError) setError(t('This contact was changed elsewhere while you were editing. Close, reopen and apply your change again.', 'Ce contact a été modifié pendant votre saisie. Fermez, rouvrez et refaites votre modification.'));
      else setError(e instanceof Error ? e.message : String(e));
    }
  };

  const archive = () => {
    if (!contact) return;
    try {
      store.archive('contacts', contact.contact_id, { actor: 'user', source: 'ui:contact-form', reason: 'Contact no longer active' });
      toast(t('Contact archived. It stays in the history.', 'Contact archivé. Il reste dans l’historique.'));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={contact ? t('Edit contact', 'Modifier le contact') : t('Add a contact', 'Ajouter un contact')}
      footer={
        <>
          {contact && !contact.archived ? (
            confirmArchive ? (
              <Button variant="danger" onClick={archive} className="mr-auto">
                {t('Confirm: archive this contact', "Confirmer l'archivage")}
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmArchive(true)} className="mr-auto">
                {t('Archive (left the company)', 'Archiver (a quitté la société)')}
              </Button>
            )
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save} disabled={blocked}>
            {contact ? t('Save changes', 'Enregistrer') : t('Add contact', 'Ajouter')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Notice tone="alert">{error}</Notice> : null}
        {blocked ? (
          <Notice tone="alert" title={t('This e-mail address is already used', 'Cette adresse e-mail est déjà utilisée')}>
            {dupes.map((c) => (
              <div key={c.contact_id}>
                {c.full_name}
                {c.company_id ? (
                  <>
                    {' — '}
                    <Link href={routes.company(c.company_id)} onClick={onClose} className="font-medium underline underline-offset-2">
                      {index.companies.get(c.company_id)?.company_name ?? c.company_id}
                    </Link>
                  </>
                ) : null}
              </div>
            ))}
            <div className="mt-1 text-[12px]">{t('Edit that contact instead: one person, one contact.', 'Modifiez plutôt ce contact : une personne, un contact.')}</div>
          </Notice>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label={t('Full name', 'Nom complet')} value={d.full_name} onChange={(v) => set('full_name', v ?? '')} error={tried ? problems.name : null} />
          <TextField label={t('Position', 'Fonction')} value={d.position} onChange={(v) => set('position', v)} />
          <TextField label={t('E-mail', 'E-mail')} type="email" value={d.email} onChange={(v) => set('email', v)} error={tried ? problems.email : null} />
          <ChipsInput label={t('Other e-mail addresses', 'Autres adresses e-mail')} values={d.alternative_emails} onChange={(v) => set('alternative_emails', v)} normalise={(s) => s.trim().toLowerCase()} />
          <TextField label={t('Phone', 'Téléphone')} type="tel" value={d.phone} onChange={(v) => set('phone', v)} />
          <TextField label="WhatsApp" type="tel" value={d.whatsapp} onChange={(v) => set('whatsapp', v)} />
          <SelectField
            label={t('Preferred language', 'Langue préférée')}
            value={d.preferred_language}
            onChange={(v) => set('preferred_language', v)}
            options={[
              { value: 'fr', label: 'Français' },
              { value: 'en', label: 'English' },
            ]}
            placeholder={t('Not stated', 'Non précisée')}
          />
          <TextField label={t('Role in our business', 'Rôle dans nos affaires')} value={d.role} onChange={(v) => set('role', v)} placeholder={t('Signs contracts, sends documents…', 'Signe les contrats, envoie les documents…')} />
        </div>
        <TextArea label={t('Notes', 'Notes')} rows={2} value={d.notes} onChange={(v) => set('notes', v)} />
      </div>
    </Modal>
  );
}
