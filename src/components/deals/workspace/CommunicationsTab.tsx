'use client';
/**
 * Communications on this deal: emails, WhatsApp messages, calls, meetings and notes. A follow-up
 * date on an entry becomes a reminder.
 */
import { ArrowDownLeft, ArrowUpRight, CalendarClock, Mail, MessageCircle, NotebookPen, Phone, Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { CommunicationChannel, label } from '@/lib/domain/enums';
import type { Communication } from '@/lib/domain/schemas';
import { fmtDate, fmtDateTime, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, Button, Card, EmptyState } from '../../ui/ui';
import { CompanyLink } from '../common';
import { CommunicationForm } from '../forms';
import type { TabProps } from './types';

const ICON = { email: Mail, whatsapp: MessageCircle, call: Phone, meeting: Users, note: NotebookPen } as const;

export function CommunicationsTab({ view }: TabProps) {
  const { index, today } = useWorkspace();
  const { t, lang } = useT();
  const [editing, setEditing] = useState<{ record: Communication | null } | null>(null);
  const [channel, setChannel] = useState<string>('all');
  const all = (index.commsByDeal.get(view.deal.deal_id) ?? []).filter((c) => !c.archived).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const list = channel === 'all' ? all : all.filter((c) => c.channel === channel);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="scroll-thin flex max-w-full gap-1 overflow-x-auto">
          {['all', ...Object.keys(CommunicationChannel.labels)].map((c) => {
            const n = c === 'all' ? all.length : all.filter((x) => x.channel === c).length;
            if (c !== 'all' && !n) return null;
            return (
              <button key={c} type="button" onClick={() => setChannel(c)} className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] ring-1 ring-inset ${channel === c ? 'bg-accent text-white ring-accent' : 'bg-surface text-ink-2 ring-line-strong hover:bg-sunken'}`}>
                {c === 'all' ? t('All', 'Tous') : label(CommunicationChannel, c as keyof typeof CommunicationChannel.labels, lang)} ({n})
              </button>
            );
          })}
        </div>
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing({ record: null })}>
          {t('Add an entry', 'Ajouter une entrée')}
        </Button>
      </div>
      <Card padded={false}>
        {list.length ? (
          <ul className="divide-y divide-line">
            {list.map((c) => {
              const Icon = ICON[c.channel] ?? NotebookPen;
              const followDue = c.follow_up_date && c.follow_up_date <= today;
              return (
                <li key={c.communication_id} className="flex gap-3 px-4 py-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-sunken text-muted">
                    <Icon size={15} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
                      <span className="inline-flex items-center gap-0.5 font-medium text-ink-2">
                        {c.communication_direction === 'incoming' ? <ArrowDownLeft size={12} /> : c.communication_direction === 'outgoing' ? <ArrowUpRight size={12} /> : null}
                        {label(CommunicationChannel, c.channel, lang)}
                        {c.communication_direction === 'incoming' ? ` · ${t('received', 'reçu')}` : c.communication_direction === 'outgoing' ? ` · ${t('sent', 'envoyé')}` : ` · ${t('internal', 'interne')}`}
                      </span>
                      <span>{fmtDateTime(c.timestamp, lang)}</span>
                      {c.company_id ? <CompanyLink id={c.company_id} /> : null}
                      {c.contact_id ? <span>· {index.contacts.get(c.contact_id)?.full_name}</span> : null}
                    </div>
                    {c.subject ? <div className="mt-0.5 text-[13px] font-medium text-ink">{c.subject}</div> : null}
                    {c.short_summary ? <div className="mt-0.5 text-[13px] text-ink-2">{c.short_summary}</div> : null}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {c.identified_action ? <Badge tone="info">{c.identified_action}</Badge> : null}
                      {c.follow_up_date ? (
                        <Badge tone={followDue ? 'wait' : 'neutral'}>
                          <CalendarClock size={11} /> {t('Follow up', 'Relancer')} {fmtDate(c.follow_up_date, lang)} · {fmtRelative(c.follow_up_date, today, lang)}
                        </Badge>
                      ) : null}
                      <button type="button" className="text-[12px] text-accent hover:underline" onClick={() => setEditing({ record: c })}>
                        {t('Edit', 'Modifier')}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState title={t('Nothing recorded yet', 'Rien d’enregistré')}>{t('Record calls, WhatsApp messages, meetings and notes so the history of the deal stays in one place.', "Enregistrez appels, messages WhatsApp, réunions et notes pour garder l'historique de l'affaire au même endroit.")}</EmptyState>
        )}
      </Card>
      {editing ? <CommunicationForm deal={view.deal} record={editing.record} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
