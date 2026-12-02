'use client';
/**
 * Prepares a follow-up message from known facts. Copy it or open it in your mail program;
 * TradeDesk never sends anything itself.
 */
import { Copy, Mail, MessageCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { buildDraft, MESSAGE_KINDS, mailtoHref } from '@/lib/engine/correspondence';
import { primaryContact } from '@/lib/engine/dbIndex';
import type { MessageKind } from '@/lib/engine/reminders';
import type { Deal, Task } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { TextArea, TextField, SelectField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Badge, Button } from '../ui/ui';
import { useReach, WHATSAPP_GREEN } from './ContactActions';

export function FollowUpComposer({ open, onClose, deal, task, kind: initialKind, companyId }: { open: boolean; onClose: () => void; deal: Deal | null; task?: Task | null; kind?: MessageKind | null; companyId?: string | null }) {
  const { index, settings, today, store } = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const [kind, setKind] = useState<MessageKind>(initialKind ?? (task?.message_kind as MessageKind) ?? 'general_follow_up');
  const draft = useMemo(() => buildDraft({ kind, index, deal, companyId: companyId ?? task?.related_company_id ?? null, task, settings, today }), [kind, index, deal, companyId, task, settings, today]);
  const [to, setTo] = useState<string | null>(draft.to);
  const [subject, setSubject] = useState<string | null>(draft.subject);
  const [body, setBody] = useState<string | null>(draft.body);
  useEffect(() => {
    setTo(draft.to);
    setSubject(draft.subject);
    setBody(draft.body);
  }, [draft]);
  useEffect(() => {
    if (open) setKind(initialKind ?? (task?.message_kind as MessageKind) ?? 'general_follow_up');
  }, [open, initialKind, task]);

  const cid = companyId ?? task?.related_company_id ?? null;
  const company = cid ? (index.companies.get(cid) ?? null) : null;
  const contact = (task?.contact_id ? index.db.contacts.find((c) => c.contact_id === task.contact_id) : null) ?? primaryContact(index, cid) ?? null;
  const reach = useReach(contact, company);

  const logIt = (how: string, channel: 'email' | 'whatsapp' = 'email') => {
    store.insert(
      'communications',
      {
        communication_id: '',
        deal_id: deal?.deal_id ?? null,
        company_id: companyId ?? task?.related_company_id ?? null,
        gmail_message_id: null,
        thread_id: null,
        sender: settings.company.email || null,
        recipients: to,
        subject,
        timestamp: new Date().toISOString(),
        short_summary: `${t('Follow-up prepared', 'Relance préparée')} (${how})`,
        communication_direction: 'outgoing',
        identified_action: null,
        source_link: null,
        associated_document_ids: [],
        channel,
        contact_id: task?.contact_id ?? contact?.contact_id ?? null,
        follow_up_date: null,
      } as never,
      { actor: 'user', source: 'follow-up-composer' },
    );
  };

  const final = { ...draft, to, subject: subject ?? '', body: body ?? '' };
  // WhatsApp gets the message only (a subject line reads oddly in a chat).
  const waHref = reach.wa(final.body);
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="lg"
      title={t('Prepare a follow-up', 'Préparer une relance')}
      footer={
        <>
          <span className="mr-auto text-[13px] text-muted">{t('Nothing is sent automatically. Review before sending.', "Rien n'est envoyé automatiquement. Relisez avant d'envoyer.")}</span>
          <Button
            icon={<Copy size={15} />}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(`${final.subject}\n\n${final.body}`);
                toast(t('Copied to the clipboard', 'Copié dans le presse-papiers'));
                logIt('copied');
              } catch {
                toast(t('Could not copy. Select the text and copy it by hand.', 'Copie impossible. Sélectionnez le texte et copiez-le.'), 'alert');
              }
            }}
          >
            {t('Copy', 'Copier')}
          </Button>
          {waHref ? (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => logIt('WhatsApp', 'whatsapp')}
              className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[14.5px] font-medium text-ink ring-1 ring-inset ring-line-strong hover:bg-raised"
            >
              <MessageCircle size={15} style={{ color: WHATSAPP_GREEN }} /> {t('Send on WhatsApp', 'Envoyer par WhatsApp')}
            </a>
          ) : null}
          <a
            href={mailtoHref(final)}
            onClick={() => logIt('mail program')}
            className="bg-lagoon inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[14.5px] font-semibold text-on-solid hover:brightness-110"
          >
            <Mail size={15} /> {t('Open in my mail program', 'Ouvrir dans ma messagerie')}
          </a>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label={t('Message', 'Message')} value={kind} onChange={(v) => v && setKind(v)} options={MESSAGE_KINDS.map((m) => ({ value: m.kind, label: t(m.en, m.fr) }))} />
          <TextField label={t('To', 'À')} value={to} onChange={setTo} type="email" hint={draft.contactName ?? undefined} />
        </div>
        {draft.facts.length ? (
          <div className="flex flex-wrap gap-1.5">
            {draft.facts.map((f) => (
              <Badge key={f}>{f}</Badge>
            ))}
            <Badge tone="info">{draft.lang === 'fr' ? 'Français' : 'English'}</Badge>
          </div>
        ) : null}
        <TextField label={t('Subject', 'Objet')} value={subject} onChange={setSubject} />
        <TextArea label={t('Message', 'Message')} value={body} onChange={setBody} rows={12} />
      </div>
    </Modal>
  );
}
