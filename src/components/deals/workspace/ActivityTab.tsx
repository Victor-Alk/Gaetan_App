'use client';
/**
 * Everything that changed on this deal, newest first, in plain words, with who or what made the
 * change (you, the reminder engine, a reviewed AI extraction, a spreadsheet edit…).
 */
import { useMemo, useState } from 'react';
import { Actor, label, type Actor as ActorKey } from '@/lib/domain/enums';
import { fmtDateTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, Button, Card, EmptyState, type Tone } from '../../ui/ui';
import { activityLines } from './activity';
import type { TabProps } from './types';

const ACTOR_TONE: Record<ActorKey, Tone> = { user: 'accent', system: 'na', ai_extraction: 'info', import: 'neutral', sheet_edit: 'wait' };

export function ActivityTab({ view }: TabProps) {
  const { index, settings } = useWorkspace();
  const { t, lang } = useT();
  const lines = useMemo(() => activityLines(index, view.deal.deal_id, lang, settings), [index, view.deal.deal_id, lang, settings]);
  const [actor, setActor] = useState<string>('all');
  const [hideSystem, setHideSystem] = useState(false);
  const [limit, setLimit] = useState(60);
  const filtered = lines.filter((x) => (actor === 'all' || x.actor === actor) && (!hideSystem || x.actor !== 'system'));
  const actors = [...new Set(lines.map((x) => x.actor))];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <select value={actor} onChange={(e) => setActor(e.target.value)} className="h-8 rounded-lg border border-line-strong bg-surface px-2 text-[12.5px]">
          <option value="all">{t('Everyone', 'Tout le monde')}</option>
          {actors.map((a) => (
            <option key={a} value={a}>
              {label(Actor, a, lang)}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2">
          <input type="checkbox" checked={hideSystem} onChange={(e) => setHideSystem(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
          {t('Hide automatic reminders', 'Masquer les rappels automatiques')}
        </label>
        <span className="ml-auto text-[12px] text-muted">{t(`${filtered.length} change(s)`, `${filtered.length} modification(s)`)}</span>
      </div>
      {filtered.length ? (
        <ul className="divide-y divide-line">
          {filtered.slice(0, limit).map((a) => (
            <li key={a.key} className="px-4 py-2.5">
              <div className="flex flex-wrap items-baseline gap-x-1.5 text-[13px] text-ink">
                <span className="font-medium">{a.entityLabel}</span>
                {a.actionLabel ? <span className="text-ink-2">— {a.actionLabel}</span> : null}
              </div>
              {a.changes.length ? (
                <ul className="mt-0.5 flex flex-col gap-0.5">
                  {a.changes.map((c, i) => (
                    <li key={i} className="text-[12.5px] text-ink-2">
                      <span className="text-muted">{c.fieldLabel}:</span> <span className="text-muted line-through decoration-faint">{c.from}</span> → <span className="font-medium text-ink">{c.to}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {a.notes ? <div className="mt-0.5 text-[12px] italic text-muted">« {a.notes} »</div> : null}
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                <Badge tone={ACTOR_TONE[a.actor]}>{a.actorLabel}</Badge>
                {a.source ? <span>{a.source}</span> : null}
                <span>· {fmtDateTime(a.timestamp, lang)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t('No activity', 'Aucune activité')} />
      )}
      {filtered.length > limit ? (
        <div className="border-t border-line px-4 py-2">
          <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + 100)}>
            {t('Show more', 'Afficher plus')}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
