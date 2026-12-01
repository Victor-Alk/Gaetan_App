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
    <Section title={t('Contract clause templates', 'Modèles de clauses de contrat')} description={t('Standard wording you can insert when preparing a contract. Deleting a template does not change contracts already prepared.', 'Formulations types à insérer lors de la préparation d’un contrat. Supprimer un modèle ne change pas les contrats déjà préparés.')}>
      <div className="mb-3 flex justify-end">
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing({ id: `TPL-${Date.now().toString(36).toUpperCase()}`, name: '', text: '' })}>
          {t('New template', 'Nouveau modèle')}
        </Button>
      </div>
      {list.length ? (
        <ul className="flex flex-col gap-2">
          {list.map((tpl) => (
            <li key={tpl.id} className="rounded-lg border border-line p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-[13.5px] font-medium text-ink">{tpl.name}</div>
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
              <pre className="mt-1 max-h-32 overflow-hidden whitespace-pre-wrap font-sans text-[12.5px] text-muted">{tpl.text}</pre>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t('No template yet', 'Aucun modèle pour l’instant')}>{t('Create one for the clauses you repeat in every contract.', 'Créez-en un pour les clauses que vous répétez dans chaque contrat.')}</EmptyState>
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
