'use client';
/**
 * The deal's history as one timeline, newest first: the conversations you recorded (emails,
 * WhatsApp, calls, meetings, notes) and every change, with who or what made it (you, the reminder
 * engine, a reviewed AI extraction, a spreadsheet edit…). A follow-up date on a conversation
 * becomes a reminder.
 */
import { ArrowDownLeft, ArrowUpRight, CalendarClock, Mail, MessageCircle, NotebookPen, Phone, Plus, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Actor, CommunicationChannel, label } from '@/lib/domain/enums';
import type { Communication } from '@/lib/domain/schemas';
import { diffDays } from '@/lib/dates';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, Button, EmptyState, Segmented, cx } from '../../ui/ui';
import { CompanyLink } from '../common';
import { CommunicationForm } from '../forms';
import { activityLines, type ActivityLine } from './activity';
import type { TabProps } from './types';

const ICON = { email: Mail, whatsapp: MessageCircle, call: Phone, meeting: Users, note: NotebookPen } as const;

type Entry = { kind: 'comm'; ts: string; c: Communication } | { kind: 'change'; ts: string; a: ActivityLine };
type Filter = 'all' | 'comms' | 'changes';

const time = (ts: string) => (ts.length >= 16 ? `${ts.slice(11, 16)} GMT` : '');

export function HistoryTab({ view, initialFilter = 'all' }: TabProps & { initialFilter?: Filter }) {
  const { index, today, settings } = useWorkspace();
  const { t, lang } = useT();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [actor, setActor] = useState<string>('all');
  const [hideSystem, setHideSystem] = useState(false);
  const [limit, setLimit] = useState(60);
  const [editing, setEditing] = useState<{ record: Communication | null } | null>(null);

  const lines = useMemo(() => activityLines(index, view.deal.deal_id, lang, settings), [index, view.deal.deal_id, lang, settings]);
  const comms = (index.commsByDeal.get(view.deal.deal_id) ?? []).filter((c) => !c.archived);
  const actors = [...new Set(lines.map((x) => x.actor))];

  const entries: Entry[] = [
    ...(filter !== 'changes' ? comms.map((c) => ({ kind: 'comm' as const, ts: c.timestamp, c })) : []),
    ...(filter !== 'comms' ? lines.filter((x) => (actor === 'all' || x.actor === actor) && (!hideSystem || x.actor !== 'system')).map((a) => ({ kind: 'change' as const, ts: a.timestamp, a })) : []),
  ].sort((x, y) => y.ts.localeCompare(x.ts));
  const shown = entries.slice(0, limit);
  const days = new Map<string, Entry[]>();
  for (const e of shown) days.set(e.ts.slice(0, 10), [...(days.get(e.ts.slice(0, 10)) ?? []), e]);

  const dayTitle = (d: string) => {
    const n = diffDays(d, today);
    if (n === 0) return t('Today', "Aujourd'hui");
    if (n === 1) return t('Yesterday', 'Hier');
    return fmtDate(d, lang, { withYear: d.slice(0, 4) !== today.slice(0, 4) });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<Filter>
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'all', label: t('Everything', 'Tout') },
            { key: 'comms', label: t(`Conversations (${comms.length})`, `Échanges (${comms.length})`) },
            { key: 'changes', label: t('Changes', 'Modifications') },
          ]}
        />
        {filter !== 'comms' ? (
          <>
            <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label={t('Made by', 'Fait par')} className="h-8 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2 text-[13px] text-ink">
              <option value="all">{t('Made by anyone', 'Par tout le monde')}</option>
              {actors.map((a) => (
                <option key={a} value={a}>
                  {label(Actor, a, lang)}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-2 text-[13px] text-ink-2">
              <input type="checkbox" checked={hideSystem} onChange={(e) => setHideSystem(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
              {t('Hide automatic reminders', 'Masquer les rappels automatiques')}
            </label>
          </>
        ) : null}
        <Button size="sm" className="ml-auto" icon={<Plus size={14} />} onClick={() => setEditing({ record: null })}>
          {t('Record a conversation', 'Noter un échange')}
        </Button>
      </div>

      {shown.length ? (
        <div className="flex flex-col gap-8">
          {[...days.entries()].map(([day, list]) => (
            <section key={day}>
              <h3 className="mb-3 text-[13px] font-medium text-muted">{dayTitle(day)}</h3>
              <ol className="relative ml-3.5 flex flex-col gap-5 border-l border-line pl-6">
                {list.map((e) =>
                  e.kind === 'comm' ? (
                    commEntry(e.c)
                  ) : (
                    <li key={`a-${e.a.key}`} className="relative">
                      <span aria-hidden className={cx('absolute -left-[29px] top-[7px] size-[9px] rounded-full ring-4 ring-canvas', e.a.actor === 'user' ? 'bg-accent' : e.a.actor === 'ai_extraction' ? 'bg-info' : 'bg-line-strong')} />
                      <div className="text-[14px] text-ink">
                        <span className="font-medium">{e.a.entityLabel}</span>
                        {e.a.actionLabel ? <span className="text-ink-2"> {e.a.actionLabel}</span> : null}
                      </div>
                      {e.a.changes.length ? (
                        <ul className="mt-1 flex flex-col gap-0.5">
                          {e.a.changes.map((c, i) => (
                            <li key={i} className="text-[13px] text-ink-2">
                              <span className="text-muted">{c.fieldLabel}</span>
                              {lang === 'fr' ? ' : ' : ': '}
                              <span className="text-muted line-through decoration-line-strong">{c.from}</span> <span aria-hidden className="text-faint">→</span> <span className="font-medium text-ink">{c.to}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {e.a.notes ? <div className="mt-1 text-[13px] italic text-muted">« {e.a.notes} »</div> : null}
                      <div className="mt-1 text-[12.5px] text-muted">
                        {e.a.actorLabel}
                        {e.a.source ? `, ${e.a.source}` : ''}, {time(e.a.timestamp)}
                      </div>
                    </li>
                  ),
                )}
              </ol>
            </section>
          ))}
          {entries.length > limit ? (
            <div>
              <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + 100)}>
                {t('Show more', 'Afficher plus')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          title={filter === 'comms' ? t('No conversation recorded yet', 'Aucun échange enregistré') : t('Nothing yet', 'Rien pour le moment')}
          action={
            <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing({ record: null })}>
              {t('Record a conversation', 'Noter un échange')}
            </Button>
          }
        >
          {t('Record calls, WhatsApp messages, meetings and notes so the history of the deal stays in one place.', "Notez appels, messages WhatsApp, réunions et notes pour garder l'historique de l'affaire au même endroit.")}
        </EmptyState>
      )}
      {editing ? <CommunicationForm deal={view.deal} record={editing.record} onClose={() => setEditing(null)} /> : null}
    </div>
  );

  function commEntry(c: Communication) {
    const Icon = ICON[c.channel] ?? NotebookPen;
    const followDue = !!c.follow_up_date && c.follow_up_date <= today;
    const dir = c.communication_direction === 'incoming' ? t('received', 'reçu') : c.communication_direction === 'outgoing' ? t('sent', 'envoyé') : t('internal', 'interne');
    const contact = c.contact_id ? index.contacts.get(c.contact_id)?.full_name : null;
    return (
      <li key={`c-${c.communication_id}`} className="relative">
        <span aria-hidden className="absolute -left-[39px] top-0 flex size-7 items-center justify-center rounded-full bg-surface text-muted ring-4 ring-canvas shadow-[0_0_0_1px_rgba(19,38,42,0.1)]">
          <Icon size={14} />
        </span>
        <div className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted">
          {c.communication_direction === 'incoming' ? <ArrowDownLeft size={13} /> : c.communication_direction === 'outgoing' ? <ArrowUpRight size={13} /> : null}
          <span className="font-medium text-ink-2">
            {label(CommunicationChannel, c.channel, lang)} {dir}
          </span>
          {c.company_id ? (
            <>
              <span>{c.communication_direction === 'incoming' ? t('from', 'de') : t('with', 'avec')}</span>
              <CompanyLink id={c.company_id} quiet />
            </>
          ) : null}
          {contact ? <span>({contact})</span> : null}
          <span>, {time(c.timestamp)}</span>
        </div>
        {c.subject ? <div className="mt-1 text-[14px] font-medium text-ink">{c.subject}</div> : null}
        {c.short_summary ? <div className="mt-0.5 max-w-[75ch] text-[13.5px] text-ink-2">{c.short_summary}</div> : null}
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {c.identified_action ? <Badge tone="info">{c.identified_action}</Badge> : null}
          {c.follow_up_date ? (
            <Badge tone={followDue ? 'wait' : 'neutral'}>
              <CalendarClock size={11} /> {t(`Follow up ${fmtDate(c.follow_up_date, 'en', { withYear: false })}, ${fmtRelative(c.follow_up_date, today, 'en')}`, `Relancer le ${fmtDate(c.follow_up_date, 'fr', { withYear: false })}, ${fmtRelative(c.follow_up_date, today, 'fr')}`)}
            </Badge>
          ) : null}
          <button type="button" className="text-[13px] text-accent hover:underline" onClick={() => setEditing({ record: c })}>
            {t('Edit', 'Modifier')}
          </button>
        </div>
      </li>
    );
  }
}
