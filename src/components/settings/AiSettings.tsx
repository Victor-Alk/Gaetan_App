'use client';
/**
 * AI extraction: the Anthropic API key (held in this tab's memory only, never stored or shown
 * again), explicit consent, model, budget, price table and usage.
 */
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { StatFigure } from '@/components/companies/MetricCard';
import { Checkbox, DateField, NumberField, TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, Notice, cx } from '@/components/ui/ui';
import { aiSessionSnapshot, setAiConsent, setSessionApiKey, subscribeAiSession } from '@/lib/ai/session';
import { fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { monthToDateUsd } from '@/lib/ops';
import { DEFAULT_AI_PRICING } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SaveBar, Section, Switch, useDraft } from './shared';

const usd = (n: number, lang: 'en' | 'fr') => `USD ${new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 }).format(n)}`;

function ApiKey() {
  const { t } = useT();
  const toast = useToast();
  const ai = useSyncExternalStore(subscribeAiSession, aiSessionSnapshot, aiSessionSnapshot);
  const [value, setValue] = useState('');
  const [show, setShow] = useState(false);
  const looksWrong = value.trim() !== '' && !value.trim().startsWith('sk-ant-');
  const save = () => {
    setSessionApiKey(value);
    setValue(''); // the typed key is not kept in the form once handed to the session store
    setShow(false);
    toast(t('Key held for this session only.', 'Clé gardée pour cette session uniquement.'));
  };
  return (
    <Section title={t('Anthropic API key', 'Clé API Anthropic')} description={t('Needed only for AI extraction of scanned or complex documents. Everything else works without it.', 'Nécessaire seulement pour l’extraction IA des documents scannés ou complexes. Tout le reste fonctionne sans.')}>
      <Notice tone="info" title={t('Kept in this tab’s memory only', 'Gardée uniquement dans la mémoire de cet onglet')}>
        {t('The key is never saved: not in the browser, not in backups, not in the spreadsheet. Reloading or closing the tab forgets it and you enter it again. The server-hosted version keeps it encrypted on the server instead.', 'La clé n’est jamais enregistrée : ni dans le navigateur, ni dans les sauvegardes, ni dans le tableur. Recharger ou fermer l’onglet l’oublie, il faut alors la saisir à nouveau. La version hébergée la conserve chiffrée sur le serveur.')}
      </Notice>
      <div className="mt-4">
        {ai.hasKey ? (
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="ok">
              <KeyRound size={12} /> {t('Key held for this session', 'Clé gardée pour cette session')}
            </Badge>
            <span className="font-mono text-[14px]">{ai.masked}</span>
            <Button size="sm" variant="ghost" onClick={() => setSessionApiKey(null)}>
              {t('Forget key', 'Oublier la clé')}
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-start"
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim()) save();
            }}
            autoComplete="off"
          >
            <div className="flex-1">
              <TextField label={t('API key', 'Clé API')} type={show ? 'text' : 'password'} value={value} onChange={(v) => setValue(v ?? '')} placeholder="sk-ant-…" mono hint={looksWrong ? t('Anthropic keys usually start with “sk-ant-”.', 'Les clés Anthropic commencent en général par « sk-ant- ».') : t('Create one at console.anthropic.com, under API keys.', 'Créez-en une sur console.anthropic.com, rubrique API keys.')} />
            </div>
            <div className="flex gap-2 sm:pt-6">
              <Button type="button" variant="ghost" onClick={() => setShow((s) => !s)} disabled={!value}>
                {show ? t('Hide', 'Masquer') : t('Show', 'Afficher')}
              </Button>
              <Button type="submit" variant="primary" disabled={!value.trim()}>
                {t('Use this key', 'Utiliser cette clé')}
              </Button>
            </div>
          </form>
        )}
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <Checkbox
          checked={ai.consent}
          onChange={(v) => setAiConsent(v)}
          label={t('I authorise sending commercial documents to Anthropic for extraction during this session', 'J’autorise l’envoi de documents commerciaux à Anthropic pour extraction pendant cette session')}
          hint={
            <>
              {ai.hasKey ? '' : t('Enter a key first. ', 'Saisissez d’abord une clé. ')}
              {t('Documents are sent only after this box is ticked. See ', 'Les documents ne sont envoyés qu’une fois cette case cochée. Voir ')}
              <a href="https://www.anthropic.com/legal/commercial-terms" target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
                {t('Anthropic commercial terms', 'conditions commerciales d’Anthropic')}
              </a>
              {t(' and ', ' et ')}
              <a href="https://privacy.anthropic.com" target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
                {t('privacy centre', 'centre de confidentialité')}
              </a>
              .
            </>
          }
        />
        {ai.consent ? (
          <div className="mt-2 flex items-center gap-1.5 text-[13.5px] text-ok">
            <ShieldCheck size={14} /> {t('Consent given for this session.', 'Consentement donné pour cette session.')}
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function Usage() {
  const { t, lang } = useT();
  const { ops, today, settings } = useWorkspace();
  const usage = ops.aiUsage;
  const month = today.slice(0, 7);
  const spent = monthToDateUsd(ops, today);
  const budget = settings.ai.monthly_budget_usd;
  const reached = budget > 0 && spent >= budget;
  const stats = useMemo(() => {
    const docs = new Set(usage.filter((u) => u.ok && u.document_id).map((u) => u.document_id));
    const byDay = new Map<string, number>();
    const byMonth = new Map<string, number>();
    for (const u of usage) {
      if (u.at.slice(0, 7) === month) byDay.set(u.at.slice(0, 10), (byDay.get(u.at.slice(0, 10)) ?? 0) + u.cost_usd);
      byMonth.set(u.at.slice(0, 7), (byMonth.get(u.at.slice(0, 7)) ?? 0) + u.cost_usd);
    }
    const round = (v: number) => Math.round(v * 10000) / 10000;
    return {
      documents: docs.size,
      calls: usage.length,
      failures: usage.filter((u) => !u.ok).length,
      input: usage.reduce((s, u) => s + u.input_tokens, 0),
      output: usage.reduce((s, u) => s + u.output_tokens, 0),
      byDay: [...byDay.entries()].sort().map(([d, v]) => ({ label: d.slice(8), date: d, usd: round(v) })),
      byMonth: [...byMonth.entries()].sort().slice(-12).map(([m, v]) => ({ label: m, usd: round(v) })),
    };
  }, [usage, month]);
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
  const monthName = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <Section title={t('Usage and cost', 'Consommation et coût')} description={t('Estimated from the price table above; your Anthropic console shows the amounts billed.', 'Estimé avec la grille de prix ci-dessus ; votre console Anthropic indique les montants facturés.')}>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
        <StatFigure value={stats.documents} label={t('Documents read', 'Documents lus')} />
        <StatFigure value={stats.calls} label={t('API calls', 'Appels API')} />
        <StatFigure value={stats.failures} label={t('Failures', 'Échecs')} tone={stats.failures ? 'wait' : undefined} />
        <StatFigure value={fmtNumber(stats.input, lang, 0)} label={t('Tokens in', 'Jetons en entrée')} />
        <StatFigure value={fmtNumber(stats.output, lang, 0)} label={t('Tokens out', 'Jetons en sortie')} />
      </div>
      <div className="mt-6 border-t border-line pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[14px]">
          <span>
            {t('This month', 'Ce mois-ci')} : <b className="font-tabular">{usd(spent, lang)}</b> {budget > 0 ? `/ ${usd(budget, lang)}` : t('(no budget set)', '(aucun budget fixé)')}
          </span>
          {budget > 0 ? <span className="text-muted">{fmtNumber((spent / budget) * 100, lang, 0)} %</span> : null}
        </div>
        {budget > 0 ? (
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div className={cx('h-full rounded-full', reached ? 'bg-alert' : pct >= 80 ? 'bg-wait' : 'bg-ok')} style={{ width: `${pct}%` }} />
          </div>
        ) : null}
        {reached ? (
          <div className="mt-2">
            <Notice tone="alert" title={t('Automatic extraction paused', 'Extraction automatique en pause')}>
              {t('The monthly budget is reached. You can still start an extraction by hand, or raise the budget below.', 'Le budget mensuel est atteint. Vous pouvez encore lancer une extraction à la main, ou augmenter le budget ci-dessous.')}
            </Notice>
          </div>
        ) : null}
      </div>
      {stats.calls ? (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          {[
            { title: t(`Estimated cost per day in ${monthName}`, `Coût estimé par jour en ${monthName}`), data: stats.byDay },
            { title: t('Estimated cost per month', 'Coût estimé par mois'), data: stats.byMonth },
          ].map((c) => (
            <div key={c.title}>
              <div className="mb-2 text-[14px] font-medium text-ink-2">{c.title} (USD)</div>
              {c.data.length ? (
                <div className="h-[180px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.data} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <XAxis dataKey="label" tick={{ fontSize: 12.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={{ stroke: 'var(--color-line)' }} />
                      <YAxis tick={{ fontSize: 12.5, fill: 'var(--color-faint)' }} tickLine={false} axisLine={false} width={44} tickCount={3} />
                      <Tooltip cursor={{ fill: 'var(--color-accent-soft)' }} contentStyle={{ borderRadius: 10, boxShadow: '0 12px 32px rgba(0,0,0,0.35)', background: 'var(--color-raised)', border: '1px solid var(--color-line-strong)', fontSize: 13.5 }} formatter={(v) => [usd(Number(v), lang), t('Estimated cost', 'Coût estimé')]} />
                      <Bar dataKey="usd" fill="var(--color-accent)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-6 text-center text-[13.5px] text-muted">{t('No call this month.', 'Aucun appel ce mois-ci.')}</p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-5 text-[14px] text-muted">{t('No AI call recorded yet in this workspace.', 'Aucun appel IA enregistré dans cet espace.')}</p>
      )}
    </Section>
  );
}

export function AiSettings() {
  const { t } = useT();
  const { settings, updateSettings } = useWorkspace();
  const { draft, setDraft, dirty, reset } = useDraft(settings.ai);
  const p = draft.pricing;
  const setP = (k: keyof typeof p, v: number | string | null) => setDraft((d) => ({ ...d, pricing: { ...d.pricing, [k]: v } }));
  const nums = [p.input_per_mtok, p.output_per_mtok, p.input_per_mtok_long, p.output_per_mtok_long, p.long_threshold_tokens];
  const error = !draft.model.trim()
    ? t('Enter a model id.', 'Indiquez un identifiant de modèle.')
    : !(draft.monthly_budget_usd >= 0)
      ? t('The budget must be zero or more.', 'Le budget doit être positif ou nul.')
      : nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)
        ? t('Every price must be a number, zero or more.', 'Chaque prix doit être un nombre positif ou nul.')
        : null;

  return (
    <div className="flex flex-col gap-10">
      <ApiKey />
      <Section title={t('Model and budget', 'Modèle et budget')} description={t('Which model reads the documents, and the most it may cost in a month.', 'Le modèle qui lit les documents, et ce qu’il peut coûter au plus dans le mois.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label={t('Model id', 'Identifiant du modèle')} value={draft.model} onChange={(v) => setDraft((d) => ({ ...d, model: (v ?? '').trim() }))} mono hint={t('Default: claude-haiku-5-5 (fast and inexpensive).', 'Par défaut : claude-haiku-5-5 (rapide et économique).')} />
          <NumberField label={t('Monthly budget', 'Budget mensuel')} suffix="USD" value={draft.monthly_budget_usd} onChange={(v) => setDraft((d) => ({ ...d, monthly_budget_usd: v ?? 0 }))} hint={t('Automatic extraction pauses when the estimated cost of the month reaches it.', 'L’extraction automatique s’arrête quand le coût estimé du mois l’atteint.')} />
        </div>
        <div className="mt-5 border-t border-line pt-4">
          <Switch checked={draft.auto_extract} onChange={(v) => setDraft((d) => ({ ...d, auto_extract: v }))} label={t('Apply safe updates automatically', 'Appliquer automatiquement les mises à jour sûres')} hint={t('When on, a document is applied without waiting for your review only if it matches one deal with certainty, nothing in it contradicts what is recorded, nothing is ambiguous and no suspicious instructions were found; only values written explicitly in the document are applied. Everything else waits for you. Off by default.', 'Si activé, un document est appliqué sans attendre votre vérification seulement s’il correspond avec certitude à une affaire, que rien ne contredit ce qui est enregistré, que rien n’est ambigu et qu’aucune instruction suspecte n’a été trouvée ; seules les valeurs écrites explicitement dans le document sont appliquées. Tout le reste vous attend. Désactivé par défaut.')} />
        </div>
      </Section>
      <Section title={t('Price table', 'Grille de prix')} description={t('Used to estimate costs. Check the official page and update the figures when prices change.', 'Sert à estimer les coûts. Vérifiez la page officielle et mettez à jour les chiffres si les prix changent.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumberField label={t('Input, per million tokens', 'Entrée, par million de jetons')} suffix="USD" value={p.input_per_mtok} onChange={(v) => setP('input_per_mtok', v)} />
          <NumberField label={t('Output, per million tokens', 'Sortie, par million de jetons')} suffix="USD" value={p.output_per_mtok} onChange={(v) => setP('output_per_mtok', v)} />
          <NumberField label={t('Input, long prompts', 'Entrée, longs prompts')} suffix="USD" value={p.input_per_mtok_long} onChange={(v) => setP('input_per_mtok_long', v)} />
          <NumberField label={t('Output, long prompts', 'Sortie, longs prompts')} suffix="USD" value={p.output_per_mtok_long} onChange={(v) => setP('output_per_mtok_long', v)} />
          <NumberField label={t('Long-prompt threshold', 'Seuil des longs prompts')} suffix={t('tokens', 'jetons')} step={1000} value={p.long_threshold_tokens} onChange={(v) => setP('long_threshold_tokens', v)} />
          <DateField label={t('Prices as of', 'Prix au')} value={p.as_of} onChange={(v) => setP('as_of', v ?? '')} />
          <TextField label={t('Source', 'Source')} type="url" value={p.source} onChange={(v) => setP('source', v ?? '')} className="sm:col-span-2" mono />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-[14px] text-muted">
          {p.source ? (
            <a href={p.source} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
              {t('Open the price page', 'Ouvrir la page des prix')}
            </a>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setDraft((d) => ({ ...d, pricing: { ...DEFAULT_AI_PRICING } }))}>
            {t('Restore the default prices', 'Rétablir les prix par défaut')}
          </Button>
        </div>
      </Section>
      <SaveBar dirty={dirty} onReset={reset} error={error} onSave={() => updateSettings({ ai: draft })} />
      <Usage />
    </div>
  );
}
