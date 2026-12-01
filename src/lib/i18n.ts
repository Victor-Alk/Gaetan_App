'use client';
/**
 * Bilingual text. Components write both languages inline: t('Active deals', 'Affaires actives').
 * Keeping both strings at the point of use avoids a shared dictionary file that every screen edits.
 */
import { useWorkspace } from './store/WorkspaceProvider';
import type { Label } from './domain/enums';

export function useT() {
  const { settings, setLanguage } = useWorkspace();
  const lang = settings.language;
  const t = (en: string, fr: string) => (lang === 'fr' ? fr : en);
  const l = (label: Label | null | undefined) => (label ? label[lang] : '');
  return { t, l, lang, setLanguage };
}
