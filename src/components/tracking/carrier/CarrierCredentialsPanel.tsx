'use client';
/**
 * The trader's own API credentials for one carrier: the fields the carrier registry asks for,
 * held in this tab's memory only (lib/tracking/carrierSession.ts) and shown masked once entered.
 * Nothing is written to storage, logged, or sent anywhere but the carrier's API.
 */
import { ExternalLink, KeyRound } from 'lucide-react';
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, Notice } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { credentialProblem } from '@/lib/tracking/carrierApply';
import { CARRIER_APIS, type CarrierCredentials, type CarrierKey } from '@/lib/tracking/carriers';
import { carrierSessionSnapshot, setCarrierCredentials, subscribeCarrierSession } from '@/lib/tracking/carrierSession';
import { registryText, secretWarning } from './text';

export function useCarrierSession() {
  return useSyncExternalStore(subscribeCarrierSession, carrierSessionSnapshot, carrierSessionSnapshot);
}

export function CarrierCredentialsPanel({ carrier }: { carrier: CarrierKey }) {
  const { t, lang } = useT();
  const toast = useToast();
  const session = useCarrierSession();
  const api = CARRIER_APIS[carrier];
  const held = session.carriers.includes(carrier);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<CarrierCredentials>({});
  const [show, setShow] = useState(false);
  const [tried, setTried] = useState(false);
  const warning = secretWarning(carrier);
  const caveats = api.caveats.filter((c) => c !== warning);
  const hasSecret = api.fields.some((f) => f.secret);

  const reset = () => {
    // Typed values are dropped from the form as soon as they are handed over or abandoned.
    setValues({});
    setShow(false);
    setTried(false);
    setEditing(false);
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (api.fields.some((f) => credentialProblem(values[f.key]))) {
      setTried(true);
      return;
    }
    setCarrierCredentials(carrier, values);
    reset();
    toast(t(`${api.name} credentials kept for this tab only.`, `Identifiants ${api.name} gardés pour cet onglet uniquement.`));
  };

  const forget = () => {
    setCarrierCredentials(carrier, null);
    reset();
    toast(t(`${api.name} credentials forgotten.`, `Identifiants ${api.name} oubliés.`));
  };

  if (held && !editing) {
    return (
      <div className="flex flex-col gap-1.5 rounded-lg bg-sunken/70 px-3.5 py-3 ring-1 ring-inset ring-line">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <Badge tone="ok">
            <KeyRound size={12} aria-hidden /> {t(`${api.name} credentials in this tab`, `Identifiants ${api.name} dans cet onglet`)}
          </Badge>
          <span className="font-mono text-[12.5px] text-ink-2" aria-label={t('Masked credential', 'Identifiant masqué')}>
            {session.masked[carrier]}
          </span>
          <span className="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              {t('Change', 'Modifier')}
            </Button>
            <Button size="sm" variant="ghost" onClick={forget}>
              {t('Forget', 'Oublier')}
            </Button>
          </span>
        </div>
        <p className="text-[12px] text-muted">{t('Never saved: reloading or closing the tab forgets them.', 'Jamais enregistrés : recharger ou fermer l’onglet les efface.')}</p>
      </div>
    );
  }

  const fieldError = (key: keyof CarrierCredentials) => {
    if (!tried) return undefined;
    const p = credentialProblem(values[key]);
    if (p === 'empty') return t('Required.', 'Obligatoire.');
    if (p === 'characters') return t('Contains spaces or unusual characters: copy it again from the portal.', 'Contient des espaces ou des caractères inhabituels : copiez-le à nouveau depuis le portail.');
    return undefined;
  };

  return (
    <form onSubmit={save} autoComplete="off" className="flex flex-col gap-3" aria-label={t(`${api.name} API credentials`, `Identifiants API ${api.name}`)}>
      <div>
        <h3 className="text-[13.5px] font-semibold text-ink-2">{t(`Your ${api.name} API credentials`, `Vos identifiants API ${api.name}`)}</h3>
        <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
          {t(
            'Kept in this tab only: never saved in the browser, the backups or the spreadsheet, and sent only to the carrier. Reloading or closing the tab clears them.',
            'Gardés dans cet onglet uniquement : jamais enregistrés dans le navigateur, les sauvegardes ou le tableur, et envoyés seulement au transporteur. Recharger ou fermer l’onglet les efface.',
          )}
        </p>
      </div>

      {warning ? (
        <Notice tone="wait" title={t('The client secret sits in this browser tab', 'Le secret client se trouve dans cet onglet du navigateur')}>
          {registryText(warning, lang)}
        </Notice>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {api.fields.map((f) => (
          <TextField key={f.key} label={f.label[lang]} type={f.secret && !show ? 'password' : 'text'} value={values[f.key] ?? null} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v ?? '' }))} error={fieldError(f.key)} mono />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="primary" icon={<KeyRound size={14} aria-hidden />}>
          {t('Use in this tab', 'Utiliser dans cet onglet')}
        </Button>
        {hasSecret ? (
          <Button size="sm" variant="ghost" aria-pressed={show} onClick={() => setShow((s) => !s)}>
            {show ? t('Hide secret', 'Masquer le secret') : t('Show secret', 'Afficher le secret')}
          </Button>
        ) : null}
        {editing ? (
          <Button size="sm" variant="ghost" onClick={reset}>
            {t('Cancel', 'Annuler')}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5 text-[12.5px] text-muted">
        <a href={api.docsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 self-start text-accent underline-offset-2 hover:underline">
          <ExternalLink size={12} aria-hidden />
          {t(`Get credentials on the ${api.name} developer portal`, `Obtenir des identifiants sur le portail développeur ${api.name}`)}
        </a>
        <ul className="ml-4 list-disc space-y-0.5">
          {caveats.map((c) => (
            <li key={c}>{registryText(c, lang)}</li>
          ))}
          <li>
            {t('Call limit:', 'Limite d’appels :')} {registryText(api.rateLimit, lang)}
          </li>
        </ul>
      </div>
    </form>
  );
}
