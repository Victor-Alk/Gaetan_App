'use client';
/** Reusable contract clauses (quality, payment, force majeure, arbitration…). */
import { Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { TextArea, TextField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, EmptyState } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import type { ClauseTemplate } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Section } from './shared';

export function TemplatesSettings() {
  const { t } = useT();
  const { settings, updateSettings } = useWorkspace();
  const toast = useToast();
  const [editing, setEditing] = useState<ClauseTemplate | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const list = settings.clause_templates;
  const nameTaken = (tpl: ClauseTemplate) => list.some((x) => x.id !== tpl.id && x.name.trim().toLowerCase() === tpl.name.trim().toLowerCase());

  const save = () => {
    if (!editing) return;
    const tpl = { ...editing, name: editing.name.trim(), text: editing.text.trim() };
    const next = list.some((x) => x.id === tpl.id) ? list.map((x) => (x.id === tpl.id ? tpl : x)) : [...list, tpl];
    updateSettings({ clause_templates: next });
    toast(t('Template saved.', 'Modèle enregistré.'));
    setEditing(null);
  };
  const remove = (id: string) => {
    updateSettings({ clause_templates: list.filter((x) => x.id !== id) });
    toast(t('Template deleted.', 'Modèle supprimé.'));
    setConfirmDelete(null);
  };

  return (
    <Section
      bare
      title={t('Clause templates', 'Modèles de clauses')}
      description={t('Deleting a template does not change contracts already prepared.', 'Supprimer un modèle ne change pas les contrats déjà préparés.')}
      action={
        <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={() => setEditing({ id: `TPL-${Date.now().toString(36).toUpperCase()}`, name: '', text: '' })}>
          {t('New template', 'Nouveau modèle')}
        </Button>
      }
    >
      {list.length ? (
        <ul className="divide-y divide-line rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
          {list.map((tpl) => (
            <li key={tpl.id} className="px-4 py-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="pt-1 text-[14px] font-medium text-ink">{tpl.name}</div>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setEditing({ ...tpl })}>
                    {t('Edit', 'Modifier')}
                  </Button>
                  {confirmDelete === tpl.id ? (
                    <>
                      <Button size="sm" variant="danger" onClick={() => remove(tpl.id)}>
                        {t('Confirm delete', 'Confirmer')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                        {t('Keep', 'Garder')}
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={() => setConfirmDelete(tpl.id)}>
                      {t('Delete', 'Supprimer')}
                    </Button>
                  )}
                </div>
              </div>
              <p className="mt-1 line-clamp-3 whitespace-pre-line text-[13px] leading-snug text-muted">{tpl.text}</p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
          <EmptyState
            title={t('No template yet', 'Aucun modèle pour l’instant')}
            action={
              <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing({ id: `TPL-${Date.now().toString(36).toUpperCase()}`, name: '', text: '' })}>
                {t('New template', 'Nouveau modèle')}
              </Button>
            }
          >
            {t('Create one for the clauses you repeat in every contract.', 'Créez-en un pour les clauses que vous répétez dans chaque contrat.')}
          </EmptyState>
        </div>
      )}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        width="lg"
        title={editing && list.some((x) => x.id === editing.id) ? t('Edit template', 'Modifier le modèle') : t('New template', 'Nouveau modèle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              {t('Cancel', 'Annuler')}
            </Button>
            <Button variant="primary" onClick={save} disabled={!editing?.name.trim() || !editing?.text.trim() || (editing ? nameTaken(editing) : false)}>
              {t('Save template', 'Enregistrer le modèle')}
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="flex flex-col gap-3">
            <TextField label={t('Name', 'Nom')} value={editing.name} onChange={(v) => setEditing({ ...editing, name: v ?? '' })} error={nameTaken(editing) ? t('Another template has this name.', 'Un autre modèle porte ce nom.') : null} />
            <TextArea label={t('Clauses', 'Clauses')} rows={14} value={editing.text} onChange={(v) => setEditing({ ...editing, text: v ?? '' })} hint={t('One clause per paragraph. Plain text.', 'Une clause par paragraphe. Texte simple.')} />
          </div>
        ) : null}
      </Modal>
    </Section>
  );
}
