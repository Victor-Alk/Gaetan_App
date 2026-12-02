/**
 * Bilingual wording for the carrier tracking panel. The carrier registry (lib/tracking/carriers.ts)
 * writes its caveats and rate limits in English; the French versions below are keyed by the exact
 * English text, so a registry change shows the new English text until it is translated here.
 */
import type { CarrierErrorCode, CarrierKey } from '@/lib/tracking/carriers';
import { CARRIER_APIS } from '@/lib/tracking/carriers';
import type { Classifier } from '@/lib/tracking/dcsa';
import type { Lang } from '@/lib/format';

type T = (en: string, fr: string) => string;

const FR: Record<string, string> = {
  // Caveats
  'Beta API: Hapag-Lloyd says it is still in development and recommended mainly for testing.': "API en bêta : Hapag-Lloyd indique qu'elle est encore en développement et la recommande surtout pour des essais.",
  'Only shipments booked with Hapag-Lloyd.': 'Uniquement les expéditions réservées chez Hapag-Lloyd.',
  'Public API key: equipment moves, transhipments and planned vessel dates; private events need OAuth (not implemented).':
    'Clé API publique : mouvements des conteneurs, transbordements et dates prévues des navires ; les événements privés demandent OAuth (non pris en charge ici).',
  'Searching by container alone returns its latest commercial cycle; add the booking number to target an older one.':
    'Une recherche par conteneur renvoie son dernier cycle commercial ; pour une expédition ancienne, cherchez plutôt par numéro de réservation.',
  'Maersk advises against exposing the client secret in client-side code. Here it is typed by you, kept in this tab only and sent only to api.maersk.com; still, prefer a key used for nothing else.':
    "Maersk déconseille d'exposer le secret client dans du code qui s'exécute dans le navigateur. Ici, vous le saisissez vous-même, il reste dans cet onglet et n'est envoyé qu'à api.maersk.com ; utilisez tout de même une clé réservée à cet usage.",
  'Only shipments where your Maersk customer code is a party; others return "not found".': 'Uniquement les expéditions où votre code client Maersk est partie prenante ; les autres répondent « introuvable ».',
  // Rate limits
  'Tryout plan: 1 call per minute, 100 per day. Default plan: 10 per minute, 6,000 per day.': "Offre d'essai : 1 appel par minute, 100 par jour. Offre standard : 10 par minute, 6 000 par jour.",
  'Not stated on the product page.': 'Non indiquée sur la page du produit.',
  '60 calls per minute, 4,000 per hour.': '60 appels par minute, 4 000 par heure.',
};

/** A registry sentence in the reader's language (English when no translation matches). */
export function registryText(en: string, lang: Lang): string {
  return lang === 'fr' ? (FR[en] ?? en) : en;
}

/** The registry caveat that warns the OAuth client secret sits in the browser (Maersk), if any. */
export function secretWarning(carrier: CarrierKey): string | null {
  const api = CARRIER_APIS[carrier];
  if (api.auth.scheme !== 'oauth2_client_credentials') return null;
  return api.caveats.find((c) => /client secret/i.test(c)) ?? null;
}

export const CLASSIFIER_WORDS: Record<Classifier, { en: string; fr: string }> = {
  ACT: { en: 'actual', fr: 'réel' },
  EST: { en: 'estimated', fr: 'estimé' },
  PLN: { en: 'planned', fr: 'prévu' },
};

export const CLASSIFIER_TONE: Record<Classifier, 'ok' | 'info' | 'neutral'> = { ACT: 'ok', EST: 'info', PLN: 'neutral' };

/** What to do next after a carrier error, in plain words (the title comes from CARRIER_ERROR_LABELS). */
export function errorHelp(code: CarrierErrorCode | 'unknown', carrier: CarrierKey, retryAfter: number | null, t: T, lang: Lang): string {
  const name = CARRIER_APIS[carrier].name;
  switch (code) {
    case 'network':
      // The title (CARRIER_ERROR_LABELS.network) already says "blocked from the browser, or no connection".
      return t(
        `TradeDesk has no server: it asks ${name} straight from this page, and a carrier can refuse calls coming from web pages (CORS). Check your connection and try again; if it keeps failing, open the shipment on ${name}’s site.`,
        `TradeDesk n'a pas de serveur : il interroge ${name} directement depuis cette page, et un transporteur peut refuser les appels venant d'une page web (CORS). Vérifiez votre connexion et réessayez ; si l'échec persiste, ouvrez l'expédition sur le site de ${name}.`,
      );
    case 'auth_refused':
      return t(
        `Copy the credentials again from the ${name} developer portal, check that your app is subscribed to Track & Trace, then enter them again.`,
        `Copiez à nouveau les identifiants depuis le portail développeur de ${name}, vérifiez que votre application est abonnée à Track & Trace, puis saisissez-les de nouveau.`,
      );
    case 'not_found':
      if (carrier === 'maersk') return t('Maersk only answers for shipments where your customer code is a party. Check the number, or try the B/L or booking number.', 'Maersk ne répond que pour les expéditions où votre code client est partie prenante. Vérifiez le numéro, ou essayez le numéro de B/L ou de réservation.');
      if (carrier === 'cmacgm') return t('CMA CGM answers “not found” while a booking is not confirmed, or after it was cancelled. Check the number and the carrier.', 'CMA CGM répond « introuvable » tant que la réservation n’est pas confirmée, ou après son annulation. Vérifiez le numéro et le transporteur.');
      return t('Only shipments booked with Hapag-Lloyd are found. Check the number and the carrier.', 'Seules les expéditions réservées chez Hapag-Lloyd sont trouvées. Vérifiez le numéro et le transporteur.');
    case 'rate_limited': {
      const wait = retryAfter !== null ? t(`Try again in ${retryAfter} s.`, `Réessayez dans ${retryAfter} s.`) : t('Wait a minute before trying again.', 'Patientez une minute avant de réessayer.');
      return `${wait} ${t('Limit:', 'Limite :')} ${registryText(CARRIER_APIS[carrier].rateLimit, lang)}`;
    }
    case 'bad_request':
      return t('Check the number: the carrier did not accept it for this kind of search.', "Vérifiez le numéro : le transporteur ne l'a pas accepté pour ce type de recherche.");
    case 'server_error':
      return t(`The problem is on ${name}’s side.`, `Le problème vient de ${name}.`);
    case 'unexpected_payload':
      return t(`TradeDesk could not read the answer. Open the shipment on ${name}’s site.`, `TradeDesk n'a pas pu lire la réponse. Ouvrez l'expédition sur le site de ${name}.`);
    case 'missing_credentials':
      return t('Enter them above; they stay in this tab only.', 'Saisissez-les ci-dessus ; ils restent dans cet onglet uniquement.');
    case 'missing_reference':
    case 'invalid_reference':
      return t('Check the number on the B/L or the booking confirmation.', 'Vérifiez le numéro sur le B/L ou la confirmation de réservation.');
    default:
      return t('Something went wrong before the carrier answered. Try again.', 'Un problème est survenu avant la réponse du transporteur. Réessayez.');
  }
}
