/**
 * Notes on the lines of "Ce qui manque": when he last chased, until when a line is put aside, and
 * that something is no longer needed. Shared by the overview (missing.ts) and by the reminder engine
 * (reminders.ts), so a chase recorded on one screen counts on the other. See LineNote in settings.ts.
 */
import type { Task } from '../domain/schemas';
import type { AppSettings, LineNote } from '../settings';

/** The day he chased this line, if that was during the current wait (which began on `since`). */
export function chasedSince(settings: Pick<AppSettings, 'line_notes'>, key: string, since: string | null): string | null {
  const c = settings.line_notes[key]?.chased ?? null;
  return c && (!since || c >= since) ? c : null;
}

export function dismissedSince(settings: Pick<AppSettings, 'line_notes'>, key: string, since: string | null): LineNote | null {
  const n = settings.line_notes[key];
  return n?.off && (!since || n.off >= since) ? n : null;
}

export function snoozedUntil(settings: Pick<AppSettings, 'line_notes'>, key: string, today: string): string | null {
  const u = settings.line_notes[key]?.until ?? null;
  return u && u > today ? u : null;
}

/**
 * The line a reminder task is about, for the reminders that mean "ask them again". Marking such a
 * task as done records a chase: the reminder comes back after its interval until the thing arrives.
 */
export function chaseKeyOfTask(task: Pick<Task, 'rule_id' | 'related_entity_id' | 'shipment_id'>): string | null {
  switch (task.rule_id) {
    case 'internal_signature':
    case 'counterparty_signature':
      return task.related_entity_id ? `${task.rule_id}:${task.related_entity_id}` : null;
    case 'drafts_missing':
    case 'corrections':
    case 'finals_missing':
      return task.shipment_id ? `${task.rule_id}:${task.shipment_id}` : null;
    case 'customer_approval':
      return task.shipment_id ? `approval:${task.shipment_id}` : null;
    case 'payment_due':
      return task.related_entity_id ? `payment_in:${task.related_entity_id}` : null;
    default:
      return null;
  }
}

const KEEP = 200;

const lastDay = (n: LineNote) => [n.chased, n.until, n.off].filter(Boolean).sort().pop() ?? '';

/** Always written in the same order, so two devices with the same notes have the same text. */
function tidy(notes: Record<string, LineNote>): Record<string, LineNote> {
  let keys = Object.keys(notes);
  if (keys.length > KEEP) keys = keys.sort((a, b) => lastDay(notes[b]).localeCompare(lastDay(notes[a])) || a.localeCompare(b)).slice(0, KEEP);
  return Object.fromEntries(keys.sort().map((k) => [k, notes[k]]));
}

/** Adds to a note. Past `KEEP` notes, the oldest are dropped (their lines are long gone). */
export function withNote(notes: Record<string, LineNote>, key: string, patch: Partial<LineNote>): Record<string, LineNote> {
  const merged: LineNote = { ...notes[key], ...patch };
  for (const k of Object.keys(merged) as (keyof LineNote)[]) if (!merged[k]) delete merged[k];
  const next = { ...notes };
  delete next[key];
  if (Object.keys(merged).length) next[key] = merged;
  return tidy(next);
}

function parse(v: unknown): Record<string, LineNote> | null {
  try {
    const o = typeof v === 'string' && v.trim() ? JSON.parse(v) : {};
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, LineNote>) : null;
  } catch {
    return null;
  }
}

/**
 * The notes written on two devices since they last agreed (`base`), put together: a chase noted on
 * the phone and another on the laptop are both kept, and for the same line the later date wins. Null
 * when one side cannot be read (the usual question is then asked).
 */
export function mergeLineNotes(mine: unknown, theirs: unknown, base: unknown): string | null {
  const a = parse(mine);
  const b = parse(theirs);
  const o = parse(base) ?? {};
  if (!a || !b) return null;
  const out: Record<string, LineNote> = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const note: LineNote = {};
    for (const f of ['chased', 'until', 'off', 'why'] as const) {
      const x = a[key]?.[f];
      const y = b[key]?.[f];
      const was = o[key]?.[f];
      const v = x === y ? x : x === was ? y : y === was ? x : f === 'why' ? (x ?? y) : [x, y].filter(Boolean).sort().pop();
      if (v) note[f] = v;
    }
    if (Object.keys(note).length) out[key] = note;
  }
  return JSON.stringify(tidy(out));
}
