'use client';
/**
 * Prepares a follow-up message from known facts. Copy it or open it in your mail program;
 * TradeDesk never sends anything itself.
 */
import { Copy, Mail, MessageCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { buildDraft, MESSAGE_KINDS, mailtoHref, type DraftFocus } from '@/lib/engine/correspondence';
import { primaryContact } from '@/lib/engine/dbIndex';
import type { MessageKind } from '@/lib/engine/reminders';
import type { CompanyRole } from '@/lib/domain/enums';
import type { Deal, Task } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Checkbox, TextArea, TextField, SelectField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Badge, Button } from '../ui/ui';
import { useReach, WHATSAPP_GREEN } from './ContactActions';

/** Prepared from a line of "Ce qui manque": the recipient may be chosen here, and the line is told. */
export type ComposerLine = {
  focus: DraftFocus;
  /** No company recorded yet: choose one with this role. */
  choose?: CompanyRole;
  /** The message is itself the step (asking for the booking, sending the drafts): offer to record it. */
  recordLabel?: string;
  onPrepared: (companyId: string | null, record: boolean) => void;
};

export function FollowUpComposer({ open, onClose, deal, task, kind: initialKind, companyId, line }: { open: boolean; onClose: () => void; deal: Deal | null; task?: Task | null; kind?: MessageKind | null; companyId?: string | null; line?: ComposerLine | null }) {
  const { index, settings, today, store } = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const [kind, setKind] = useState<MessageKind>(initialKind ?? (task?.message_kind as MessageKind) ?? 'general_follow_up');
  const choices = useMemo(() => (line?.choose ? index.db.companies.filter((c) => !c.archived && c.roles.includes(line.choose!)).sort((a, b) => a.company_name.localeCompare(b.company_name)) : []), [index, line?.choose]);
  const [chosen, setChosen] = useState<string | null>(() => {
    if (!line?.choose) return null;
    if (choices.length === 1) return choices[0].company_id;
    // The forwarder used last is the likely one; he can change it.
    const last = line.choose === 'freight_forwarder' ? [...index.db.bookings].filter((b) => !b.archived && b.freight_forwarder_id).sort((a, b) => (b.request_date ?? b.created_at).localeCompare(a.request_date ?? a.created_at))[0] : undefined;
    return last?.freight_forwarder_id ?? null;
  });
  const [record, setRecord] = useState(true);
  const cid = companyId ?? (line?.choose ? chosen : null) ?? task?.related_company_id ?? null;
  const draft = useMemo(() => buildDraft({ kind, index, deal, companyId: cid, task, focus: line?.focus ?? null, settings, today }), [kind, index, deal, cid, task, line?.focus, settings, today]);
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

  const toManager = kind === 'internal_signature';
  const company = cid && !toManager ? (index.companies.get(cid) ?? null) : null;
  const contact = toManager ? null : (task?.contact_id ? index.db.contacts.find((c) => c.contact_id === task.contact_id) : null) ?? primaryContact(index, cid) ?? null;
  const reach = useReach(contact, company);

  const logIt = (how: string, channel: 'email' | 'whatsapp' = 'email') => {
    store.insert(
      'communications',
      {
        communication_id: '',
        deal_id: deal?.deal_id ?? null,
        company_id: toManager ? null : cid,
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
    if (!line) return;
    // After the click has opened WhatsApp or the mail program.
    window.setTimeout(() => {
      onClose();
      line.onPrepared(toManager ? null : cid, record);
    }, 0);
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
        {line?.choose && !companyId ? (
          <SelectField
            label={line.choose === 'bank' ? t('Which bank?', 'Quelle banque ?') : t('Which forwarder?', 'Quel transitaire ?')}
            value={chosen}
            onChange={setChosen}
            options={choices.map((c) => ({ value: c.company_id, label: c.company_name }))}
            placeholder={choices.length ? t('Choose', 'Choisir') : t('None recorded in Partners', 'Aucun enregistré dans Partenaires')}
          />
        ) : null}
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
        {line?.recordLabel ? <Checkbox label={line.recordLabel} checked={record} onChange={setRecord} hint={t('Untick it if you are not sending the message now.', 'Décochez si vous n’envoyez pas le message maintenant.')} /> : null}
      </div>
    </Modal>
  );
}
