'use client';
/**
 * First use of his own workspace: a calm full-screen panel in four short steps, each one can be
 * skipped. 1 language, 2 his company (printed on contracts and reports), 3 the commodities he
 * trades, 4 how to start (import his spreadsheet, connect Google, a first deal from a message, or
 * start empty).
 *
 * Shown once: only in the 'local' workspace, while it has no deal, until it is dismissed. The
 * dismissal is a per-browser convenience kept in localStorage (key below), never in the data.
 */
import { Check, FilePlus2, FileSpreadsheet, Languages, MessageSquareText, Plug } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { TextField } from '@/components/ui/fields';
import { Button, cx } from '@/components/ui/ui';
import type { Commodity } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import type { WorkspaceKind } from '@/lib/store/persistence';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { RecapDealDialog } from './RecapDealDialog';

export const onboardingKey = (ws: WorkspaceKind) => `tradedesk.v1.${ws}.onboarding.dismissed`;

export function isOnboardingDismissed(ws: WorkspaceKind): boolean {
  try {
    return globalThis.localStorage?.getItem(onboardingKey(ws)) === '1';
  } catch {
    return false;
  }
}

export function dismissOnboarding(ws: WorkspaceKind): void {
  try {
    globalThis.localStorage?.setItem(onboardingKey(ws), '1');
  } catch {
    /* storage blocked: the wizard may show again next time, nothing else is affected */
  }
}

/** Whether the wizard should be on screen (pure, for the tests). */
export function shouldShowWizard(args: { workspace: WorkspaceKind; dealCount: number; dismissed: boolean | null; pathname: string | null }): boolean {
  if (args.workspace !== 'local' || args.dismissed !== false || args.dealCount > 0) return false;
  return !(args.pathname ?? '').startsWith('/import');
}

export function FirstUseWizard() {
  const { workspace, db, ready } = useWorkspace();
  const pathname = usePathname();
  // null until read in the browser, so the server render and the first paint never flash it.
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  useEffect(() => setDismissed(isOnboardingDismissed(workspace)), [workspace]);
  if (!ready || !shouldShowWizard({ workspace, dealCount: db.deals.length, dismissed, pathname })) return null;
  return (
    <Wizard
      onDismiss={() => {
        dismissOnboarding(workspace);
        setDismissed(true);
      }}
    />
  );
}

// ---------------------------------------------------------------- the panel

const STEPS = 4;

export function Wizard({ onDismiss, initialStep = 0 }: { onDismiss: () => void; initialStep?: number }) {
  const { t } = useT();
  const [step, setStep] = useState(initialStep);
  const body = useRef<HTMLDivElement>(null);
  const titles = [t('Language', 'Langue'), t('Your company', 'Votre société'), t('Commodities', 'Marchandises'), t('How to start', 'Pour commencer')];

  // One quiet moment per step: the new step fades in (skipped when reduced motion is asked).
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || typeof window === 'undefined' || !el.animate) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
    el.closest('[data-wizard-scroll]')?.scrollTo({ top: 0 });
  }, [step]);

  // The page behind stays still while the panel is open.
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.style.overflow;
    el.style.overflow = 'hidden';
    return () => {
      el.style.overflow = prev;
    };
  }, []);

  const next = () => setStep((s) => Math.min(STEPS - 1, s + 1));
  const back = () => setStep((s) => Math.max(0, s - 1));

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="wizard-title" data-wizard-scroll className="fixed inset-0 z-[55] overflow-y-auto bg-canvas">
      <div className="mx-auto flex min-h-full w-full max-w-[640px] flex-col px-5 pb-10 pt-5 sm:px-8 sm:pt-8">
        <header className="flex items-center justify-between gap-3">
          <Wordmark />
          <button type="button" onClick={onDismiss} className="-mr-2 inline-flex h-11 items-center rounded-[var(--radius-control)] px-3 text-[13.5px] font-medium text-muted hover:bg-sunken hover:text-ink">
            {t('Later', 'Plus tard')}
          </button>
        </header>

        <nav aria-label={t('Steps', 'Étapes')} className="mt-8 sm:mt-12">
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-muted">{t(`Step ${step + 1} of ${STEPS}`, `Étape ${step + 1} sur ${STEPS}`)}</span>
            <span className="hidden text-muted sm:inline">{titles.filter((_, i) => i > step).length ? t(`Next: ${titles[step + 1]?.toLowerCase()}`, `Ensuite : ${titles[step + 1]?.toLowerCase()}`) : null}</span>
          </div>
          <ol className="mt-2.5 grid grid-cols-4 gap-1.5">
            {titles.map((title, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => i < step && setStep(i)}
                  disabled={i >= step}
                  aria-current={i === step ? 'step' : undefined}
                  aria-label={title}
                  title={title}
                  className={cx('block h-1.5 w-full rounded-full transition-colors', i < step ? 'cursor-pointer bg-accent hover:bg-accent-strong' : i === step ? 'bg-accent' : 'bg-line-strong')}
                />
              </li>
            ))}
          </ol>
        </nav>

        <div ref={body} className="mt-8 flex flex-1 flex-col sm:mt-10">
          {step === 0 ? <LanguageStep onNext={next} /> : null}
          {step === 1 ? <CompanyStep onNext={next} onBack={back} /> : null}
          {step === 2 ? <CommoditiesStep onNext={next} onBack={back} /> : null}
          {step === 3 ? <StartStep onBack={back} onDismiss={onDismiss} /> : null}
        </div>
      </div>
    </div>
  );
}

function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] text-ink">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#17695e" />
        <path d="M4.5 19.2h23l-3.1 5.3H7.6z" fill="#eaf4f1" />
        <rect x="8" y="14.6" width="4.2" height="4" rx=".5" fill="#8fd3c2" />
        <rect x="12.8" y="14.6" width="4.2" height="4" rx=".5" fill="#fff" />
        <rect x="17.6" y="14.6" width="4.2" height="4" rx=".5" fill="#d9b25c" />
      </svg>
      TradeDesk
    </span>
  );
}

function StepHeading({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-7">
      <h1 id="wizard-title" className="text-[24px] font-semibold leading-tight tracking-[-0.015em] text-ink sm:text-display">
        {title}
      </h1>
      {children ? <p className="mt-2 max-w-[60ch] text-[14.5px] leading-relaxed text-muted">{children}</p> : null}
    </div>
  );
}

/** Continue on the right; back and skip quiet on the left. Large targets on phones. */
function StepActions({ onBack, onSkip, onNext, nextLabel, nextDisabled }: { onBack?: () => void; onSkip?: () => void; onNext?: () => void; nextLabel?: string; nextDisabled?: boolean }) {
  const { t } = useT();
  return (
    <div className="mt-auto flex flex-col-reverse gap-2 pt-10 sm:mt-0 sm:flex-row sm:items-center sm:pt-12">
      {onBack ? (
        <Button variant="ghost" className="h-11 sm:h-10" onClick={onBack}>
          {t('Back', 'Retour')}
        </Button>
      ) : null}
      <span className="hidden flex-1 sm:block" />
      {onSkip ? (
        <Button variant="ghost" className="h-11 text-muted sm:h-10" onClick={onSkip}>
          {t('Skip', 'Passer')}
        </Button>
      ) : null}
      {onNext ? (
        <Button variant="primary" className="h-12 text-[15px] sm:h-10 sm:min-w-[9rem] sm:text-[14px]" onClick={onNext} disabled={nextDisabled}>
          {nextLabel ?? t('Continue', 'Continuer')}
        </Button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- 1. language

function LanguageStep({ onNext }: { onNext: () => void }) {
  const { t, lang, setLanguage } = useT();
  const options: { key: 'fr' | 'en'; name: string; hint: string }[] = [
    { key: 'fr', name: 'Français', hint: 'Écrans, rapports et rappels en français' },
    { key: 'en', name: 'English', hint: 'Screens, reports and reminders in English' },
  ];
  return (
    <>
      <StepHeading title={t('Welcome to your own workspace', 'Bienvenue dans votre espace')}>
        {t(
          'A few questions so TradeDesk fits the way you work. Each one can be skipped and changed later in Settings.',
          'Quelques questions pour que TradeDesk s’adapte à votre façon de travailler. Chacune peut être passée et modifiée plus tard dans Paramètres.',
        )}
      </StepHeading>
      <fieldset>
        <legend className="mb-3 inline-flex items-center gap-2 text-[14px] font-medium text-ink-2">
          <Languages size={16} className="text-muted" aria-hidden />
          {t('Which language do you prefer?', 'Dans quelle langue préférez-vous travailler ?')}
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map((o) => (
            <ChoiceCard key={o.key} selected={lang === o.key} onSelect={() => setLanguage(o.key)} title={o.name} hint={o.hint} radio />
          ))}
        </div>
      </fieldset>
      <StepActions onSkip={onNext} onNext={onNext} />
    </>
  );
}

// ---------------------------------------------------------------- 2. company

function CompanyStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const { t } = useT();
  const { settings, updateSettings } = useWorkspace();
  const [draft, setDraft] = useState(() => ({
    user_name: settings.user_name,
    name: settings.company.name,
    city: settings.company.city,
    country: settings.company.country,
    email: settings.company.email,
    phone: settings.company.phone,
  }));
  const set = (k: keyof typeof draft) => (v: string | null) => setDraft((d) => ({ ...d, [k]: v ?? '' }));
  const emailOk = !draft.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim());
  const save = () => {
    const trim = (s: string) => s.trim();
    updateSettings({
      user_name: trim(draft.user_name),
      company: { ...settings.company, name: trim(draft.name), city: trim(draft.city), country: trim(draft.country), email: trim(draft.email), phone: trim(draft.phone) },
    });
    onNext();
  };
  return (
    <>
      <StepHeading title={t('Your company', 'Votre société')}>
        {t('Printed on the contracts and reports TradeDesk prepares for you.', 'Imprimée sur les contrats et les rapports que TradeDesk prépare pour vous.')}
      </StepHeading>
      <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
        <TextField label={t('Your first name', 'Votre prénom')} value={draft.user_name} onChange={set('user_name')} hint={t('Used in greetings and as the person responsible for new deals.', 'Utilisé pour vous saluer et comme responsable des nouvelles affaires.')} className="sm:col-span-2 sm:max-w-[50%] sm:pr-2.5" />
        <TextField label={t('Company name', 'Nom de la société')} value={draft.name} onChange={set('name')} className="sm:col-span-2" />
        <TextField label={t('City', 'Ville')} value={draft.city} onChange={set('city')} />
        <TextField label={t('Country', 'Pays')} value={draft.country} onChange={set('country')} />
        <TextField label={t('E-mail', 'E-mail')} type="email" value={draft.email} onChange={set('email')} error={emailOk ? undefined : t('This does not look like an e-mail address.', 'Cela ne ressemble pas à une adresse e-mail.')} />
        <TextField label={t('Phone', 'Téléphone')} type="tel" value={draft.phone} onChange={set('phone')} placeholder="+225 …" />
      </div>
      <StepActions onBack={onBack} onSkip={onNext} onNext={save} nextDisabled={!emailOk} />
    </>
  );
}

// ---------------------------------------------------------------- 3. commodities

function specSummary(c: Commodity, lang: 'en' | 'fr'): string {
  const lower = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
  const specs = c.specification_fields
    .filter((f) => f.key !== 'origin')
    .slice(0, 3)
    .map((f) => lower(lang === 'fr' ? f.label_fr : f.label_en));
  const unit = lang === 'fr' ? `En ${c.default_quantity_unit}` : `In ${c.default_quantity_unit}`;
  return [unit, ...specs].join(', ');
}

function CommoditiesStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const { t, lang } = useT();
  const { db, store } = useWorkspace();
  const all = db.commodities;
  // A fresh workspace has every catalogue commodity active: ask for a real choice. If some were
  // already put aside, start from the current choice.
  const [chosen, setChosen] = useState<Set<string>>(() => (all.some((c) => c.archived) ? new Set(all.filter((c) => !c.archived).map((c) => c.commodity_id)) : new Set()));
  const toggle = (id: string) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const save = () => {
    if (!chosen.size) return;
    const ctx = { actor: 'user' as const, source: 'onboarding' };
    store.transaction((s) => {
      for (const c of all) {
        const keep = chosen.has(c.commodity_id);
        if (keep === !c.archived) continue;
        s.update('commodities', c.commodity_id, { archived: !keep }, ctx);
      }
    });
    onNext();
  };
  return (
    <>
      <StepHeading title={t('What do you trade?', 'Que négociez-vous ?')}>
        {t('Tick the commodities you buy or sell. Each comes with its usual units, quality criteria and shipping documents.', 'Cochez les marchandises que vous achetez ou vendez. Chacune vient avec ses unités, ses critères de qualité et ses documents d’expédition habituels.')}
      </StepHeading>
      <div className="flex flex-col gap-3" role="group" aria-label={t('Commodities', 'Marchandises')}>
        {all.map((c) => (
          <ChoiceCard key={c.commodity_id} selected={chosen.has(c.commodity_id)} onSelect={() => toggle(c.commodity_id)} title={lang === 'fr' ? c.name_fr : c.name_en} hint={specSummary(c, lang)} />
        ))}
      </div>
      <p className="mt-3 text-[12.5px] text-muted">{t('The others stay available: they are only put aside.', 'Les autres restent disponibles : elles sont seulement mises de côté.')}</p>
      <StepActions onBack={onBack} onSkip={onNext} onNext={save} nextDisabled={!chosen.size} nextLabel={chosen.size ? t('Continue', 'Continuer') : t('Tick at least one', 'Cochez-en au moins une')} />
    </>
  );
}

// ---------------------------------------------------------------- 4. how to start

function StartStep({ onBack, onDismiss }: { onBack: () => void; onDismiss: () => void }) {
  const { t } = useT();
  const router = useRouter();
  const [recap, setRecap] = useState(false);
  const go = (href: string) => {
    onDismiss();
    router.push(href);
  };
  return (
    <>
      <StepHeading title={t('How would you like to start?', 'Comment voulez-vous commencer ?')}>{t('You can do the others later, in any order.', 'Vous pourrez faire les autres plus tard, dans n’importe quel ordre.')}</StepHeading>
      <div className="flex flex-col gap-3">
        <StartCard icon={<FileSpreadsheet size={20} />} title={t('Import my spreadsheet', 'Importer mon tableur')} hint={t('Your Excel or CSV deal tracker becomes TradeDesk deals. Your file is never modified.', 'Votre tableau de suivi Excel ou CSV devient des affaires TradeDesk. Votre fichier n’est jamais modifié.')} onClick={() => go('/import/')} />
        <StartCard icon={<Plug size={20} />} title={t('Connect Google', 'Connecter Google')} hint={t('Read your trade e-mails from Gmail and file documents in your Google Drive.', 'Lire vos e-mails commerciaux dans Gmail et classer les documents dans votre Google Drive.')} onClick={() => go(routes.settings('connections'))} />
        <StartCard icon={<MessageSquareText size={20} />} title={t('Create my first deal from a message', 'Créer ma première affaire depuis un message')} hint={t('Paste a WhatsApp or e-mail recap: TradeDesk fills in the deal for you to check.', 'Collez un récapitulatif WhatsApp ou e-mail : TradeDesk remplit l’affaire, vous vérifiez.')} onClick={() => setRecap(true)} />
        <StartCard icon={<FilePlus2 size={20} />} title={t('Start empty', 'Commencer vide')} hint={t('Add your deals one by one as they come.', 'Ajoutez vos affaires une à une, au fil de l’eau.')} onClick={onDismiss} quiet />
      </div>
      <StepActions onBack={onBack} />
      <RecapDealDialog open={recap} onClose={() => setRecap(false)} onCreated={() => onDismiss()} />
    </>
  );
}

// ---------------------------------------------------------------- choice cards

function ChoiceCard({ selected, onSelect, title, hint, radio }: { selected: boolean; onSelect: () => void; title: ReactNode; hint?: ReactNode; radio?: boolean }) {
  return (
    <button
      type="button"
      role={radio ? 'radio' : 'checkbox'}
      aria-checked={selected}
      onClick={onSelect}
      className={cx(
        'flex min-h-[60px] w-full items-center gap-3.5 rounded-[var(--radius-card)] bg-surface px-4 py-3.5 text-left transition-shadow',
        selected ? 'shadow-[0_0_0_2px_var(--color-accent)]' : 'shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.08)] hover:shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.2)]',
      )}
    >
      <span aria-hidden className={cx('inline-flex size-5 shrink-0 items-center justify-center border-[1.5px] transition-colors', radio ? 'rounded-full' : 'rounded-[5px]', selected ? 'border-accent bg-accent text-white' : 'border-line-strong bg-surface')}>
        {selected ? radio ? <span className="size-1.5 rounded-full bg-white" /> : <Check size={13} strokeWidth={3} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink">{title}</span>
        {hint ? <span className="mt-0.5 block text-[13px] leading-snug text-muted">{hint}</span> : null}
      </span>
    </button>
  );
}

function StartCard({ icon, title, hint, onClick, quiet }: { icon: ReactNode; title: ReactNode; hint: ReactNode; onClick: () => void; quiet?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'group flex min-h-[72px] w-full items-center gap-4 rounded-[var(--radius-card)] px-4 py-4 text-left transition-shadow sm:px-5',
        quiet ? 'bg-transparent ring-1 ring-inset ring-line-strong hover:bg-surface' : 'bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.08)] hover:shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1.5px_var(--color-accent)]',
      )}
    >
      <span aria-hidden className={cx('inline-flex size-10 shrink-0 items-center justify-center rounded-full', quiet ? 'bg-sunken text-muted' : 'bg-accent-soft text-accent')}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink group-hover:text-accent">{title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-muted">{hint}</span>
      </span>
    </button>
  );
}
