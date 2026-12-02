/**
 * Google REST calls from the browser: plain fetch with a Bearer token, no Google client library.
 *
 * Verified against the official documentation on 2026-12-01:
 *  - Error body { error: { code, message, status, errors: [{ domain, reason, message }] } } and
 *    which errors to retry: https://developers.google.com/workspace/drive/api/guides/handle-errors
 *    (401 authError → new token; 403 rateLimitExceeded / userRateLimitExceeded, 429 and 5xx →
 *    exponential backoff; dailyLimitExceeded, sharingRateLimitExceeded, authError → no retry).
 *  - Bearer header on every call: https://developers.google.com/identity/oauth2/web/guides/use-token-model
 *
 * Rules:
 *  - 401 (and a missing or expired token) → NeedsReconnect, so the UI shows "Reconnecter Google".
 *  - 403 with an insufficient-scope reason → NeedsReconnect('scope_missing'): the person unticked a
 *    permission on the consent screen; reconnecting with prompt 'consent' fixes it.
 *  - 429, 5xx, 403 rate limits and network failures are retried with the backoff of
 *    sheets/transport.ts (exponential, full jitter, Retry-After honoured).
 *  - Every error carries a plain-language message in French and English for the UI.
 */
import { backoffDelay, SheetsHttpError, type RetryOptions } from '../sheets/transport';

export type Bilingual = { fr: string; en: string };

export type GoogleService = 'auth' | 'drive' | 'sheets' | 'gmail' | 'userinfo' | 'google';

export type ReconnectReason = 'no_token' | 'expired' | 'unauthorized' | 'scope_missing' | 'revoked';

const RECONNECT_MESSAGES: Record<ReconnectReason, Bilingual> = {
  no_token: { fr: 'Google n’est pas connecté. Cliquez sur « Reconnecter Google ».', en: 'Google is not connected. Click “Reconnect Google”.' },
  expired: { fr: 'La connexion Google a expiré (elle dure environ une heure). Cliquez sur « Reconnecter Google ».', en: 'The Google connection has expired (it lasts about an hour). Click “Reconnect Google”.' },
  unauthorized: { fr: 'Google a refusé l’accès : la connexion n’est plus valable. Cliquez sur « Reconnecter Google ».', en: 'Google refused access: the connection is no longer valid. Click “Reconnect Google”.' },
  scope_missing: {
    fr: 'Une autorisation n’a pas été accordée (Drive ou Gmail). Cliquez sur « Reconnecter Google » et cochez toutes les cases.',
    en: 'A permission was not granted (Drive or Gmail). Click “Reconnect Google” and tick every box.',
  },
  revoked: { fr: 'L’accès Google a été retiré. Cliquez sur « Reconnecter Google » pour le rétablir.', en: 'Google access was removed. Click “Reconnect Google” to restore it.' },
};

/** The token is missing, expired or refused: the UI must offer "Reconnecter Google". */
export class NeedsReconnect extends Error {
  readonly messages: Bilingual;
  constructor(
    public readonly reason: ReconnectReason,
    detail?: string,
  ) {
    super(detail ? `${RECONNECT_MESSAGES[reason].en} (${detail})` : RECONNECT_MESSAGES[reason].en);
    this.name = 'NeedsReconnect';
    this.messages = RECONNECT_MESSAGES[reason];
  }
}

export function isNeedsReconnect(e: unknown): e is NeedsReconnect {
  return e instanceof NeedsReconnect || (e instanceof Error && e.name === 'NeedsReconnect');
}

/**
 * An HTTP error from a Google API. Extends SheetsHttpError so the Sheets sync engine (withRetry,
 * isRetryable) treats errors from both layers the same way.
 */
export class GoogleApiError extends SheetsHttpError {
  readonly messages: Bilingual;
  constructor(
    status: number,
    public readonly service: GoogleService,
    public readonly reason: string | null,
    detail: string,
    retryAfterMs: number | null = null,
  ) {
    super(status, `${service} answered HTTP ${status}${reason ? ` (${reason})` : ''}${detail ? `: ${detail}` : ''}`, retryAfterMs);
    this.name = 'GoogleApiError';
    this.messages = messagesFor(status, service, reason);
  }
}

const SERVICE_LABEL: Record<GoogleService, Bilingual> = {
  auth: { fr: 'Google', en: 'Google' },
  drive: { fr: 'Google Drive', en: 'Google Drive' },
  sheets: { fr: 'Google Sheets', en: 'Google Sheets' },
  gmail: { fr: 'Gmail', en: 'Gmail' },
  userinfo: { fr: 'Google', en: 'Google' },
  google: { fr: 'Google', en: 'Google' },
};

const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED']);
const SCOPE_REASONS = new Set(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'PERMISSION_DENIED_SCOPE']);

function messagesFor(status: number, service: GoogleService, reason: string | null): Bilingual {
  const s = SERVICE_LABEL[service];
  if (status === 429 || (status === 403 && reason && RATE_LIMIT_REASONS.has(reason)))
    return { fr: `${s.fr} limite le nombre de demandes. TradeDesk réessaiera dans un instant.`, en: `${s.en} is limiting requests. TradeDesk will try again in a moment.` };
  if (status >= 500) return { fr: `${s.fr} est momentanément indisponible. Réessayez dans quelques minutes.`, en: `${s.en} is temporarily unavailable. Try again in a few minutes.` };
  if (status === 404) return { fr: `Introuvable dans ${s.fr} : l’élément a été supprimé ou n’a pas été créé par TradeDesk.`, en: `Not found in ${s.en}: it was deleted or was not created by TradeDesk.` };
  if (status === 403 && reason === 'storageQuotaExceeded') return { fr: 'Votre espace Google Drive est plein. Libérez de la place puis réessayez.', en: 'Your Google Drive storage is full. Free some space and try again.' };
  if (status === 403 && reason === 'dailyLimitExceeded') return { fr: `Le quota quotidien de ${s.fr} est atteint. Réessayez demain.`, en: `The daily ${s.en} quota is used up. Try again tomorrow.` };
  if (status === 403 && (reason === 'appNotAuthorizedToFile' || reason === 'insufficientFilePermissions'))
    return { fr: `TradeDesk n’a pas accès à ce fichier ${s.fr} (il n’a pas été créé par TradeDesk).`, en: `TradeDesk has no access to this ${s.en} file (it was not created by TradeDesk).` };
  if (status === 403) return { fr: `${s.fr} a refusé l’opération (autorisation manquante).`, en: `${s.en} refused the operation (permission missing).` };
  if (status === 400) return { fr: `${s.fr} a refusé la demande comme invalide. Signalez-le avec le détail technique.`, en: `${s.en} rejected the request as invalid. Report it with the technical detail.` };
  return { fr: `${s.fr} a répondu par une erreur (HTTP ${status}).`, en: `${s.en} answered with an error (HTTP ${status}).` };
}

const NETWORK_MESSAGES: Bilingual = {
  fr: 'Pas de connexion internet, ou Google est injoignable. Vérifiez la connexion puis réessayez.',
  en: 'No internet connection, or Google cannot be reached. Check the connection and try again.',
};

/** Plain-language FR/EN message for any error thrown by this library (or anything else). */
export function describeGoogleError(e: unknown): Bilingual {
  if (e && typeof e === 'object' && 'messages' in e) {
    const m = (e as { messages: unknown }).messages;
    if (m && typeof m === 'object' && 'fr' in m && 'en' in m) return m as Bilingual;
  }
  if (e instanceof SheetsHttpError) return messagesFor(e.status, 'sheets', null);
  if (e instanceof TypeError) return NETWORK_MESSAGES;
  const detail = e instanceof Error ? e.message : String(e);
  return { fr: `Erreur inattendue : ${detail}`, en: `Unexpected error: ${detail}` };
}

/** Retry policy for Google calls: 429, 5xx, 403 rate limits and network failures. */
export function isRetryableGoogle(e: unknown): boolean {
  if (e instanceof GoogleApiError) return e.status === 429 || e.status >= 500 || (e.status === 403 && !!e.reason && RATE_LIMIT_REASONS.has(e.reason));
  if (e instanceof SheetsHttpError) return e.status === 429 || e.status >= 500;
  return e instanceof TypeError; // fetch() rejects with a TypeError when the network is unreachable
}

/** Same loop as sheets/transport withRetry, with the Google retry rules above. */
export async function withGoogleRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 5;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || !isRetryableGoogle(e)) throw e;
      const delay = backoffDelay(attempt, opts, e instanceof SheetsHttpError ? e.retryAfterMs : null);
      opts.onRetry?.(attempt + 1, delay, e);
      await sleep(delay);
    }
  }
}

// ---------------------------------------------------------------------------- client

export type TokenGetter = () => Promise<string>;

export type QueryValue = string | number | boolean | null | undefined | (string | number)[];

export type GoogleRequest = Omit<RequestInit, 'body' | 'headers'> & {
  headers?: Record<string, string>;
  /** Appended to the URL; arrays become repeated parameters; null/undefined are skipped. */
  query?: Record<string, QueryValue>;
  /** Serialised as JSON with Content-Type application/json; charset=UTF-8. */
  json?: unknown;
  body?: BodyInit | null;
  /** Which API this is, for error messages. Guessed from the URL when absent. */
  service?: GoogleService;
};

export type GoogleClient = {
  /** The response, already checked (throws on non-2xx). Retries per the rules above. */
  request(url: string, init?: GoogleRequest): Promise<Response>;
  json<T>(url: string, init?: GoogleRequest): Promise<T>;
  bytes(url: string, init?: GoogleRequest): Promise<Uint8Array>;
};

export type GoogleClientOptions = {
  fetchImpl?: typeof fetch;
  retry?: RetryOptions;
  /** Called on HTTP 401 so the auth layer can forget the token. */
  onUnauthorized?: () => void;
};

export function withQuery(url: string, query: Record<string, QueryValue> | undefined): string {
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === null || v === undefined) continue;
    if (Array.isArray(v)) for (const x of v) params.append(k, String(x));
    else params.append(k, String(v));
  }
  const s = params.toString();
  if (!s) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${s}`;
}

export function serviceOf(url: string): GoogleService {
  if (url.includes('sheets.googleapis.com')) return 'sheets';
  if (url.includes('gmail.googleapis.com')) return 'gmail';
  if (url.includes('/drive/')) return 'drive';
  if (url.includes('userinfo')) return 'userinfo';
  return 'google';
}

function retryAfter(res: Response): number | null {
  const ra = res.headers.get('Retry-After');
  return ra && /^\d+$/.test(ra) ? Number(ra) * 1000 : null;
}

/** Turns a non-2xx response into NeedsReconnect or GoogleApiError. */
export async function errorFromResponse(res: Response, service: GoogleService): Promise<Error> {
  let reason: string | null = null;
  let detail = '';
  try {
    const body = (await res.json()) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string; error_description?: string };
    if (body && typeof body.error === 'object') {
      detail = body.error.message ?? '';
      reason = body.error.errors?.[0]?.reason ?? body.error.status ?? null;
    } else if (typeof body?.error === 'string') {
      reason = body.error;
      detail = body.error_description ?? '';
    }
  } catch {
    /* no JSON body */
  }
  if (res.status === 401) return new NeedsReconnect('unauthorized', detail || undefined);
  if (res.status === 403 && reason && SCOPE_REASONS.has(reason)) return new NeedsReconnect('scope_missing', detail || undefined);
  return new GoogleApiError(res.status, service, reason, detail, retryAfter(res));
}

/** A small fetch wrapper that adds the Bearer token, checks the status and retries. */
export function googleFetch(getToken: TokenGetter, opts: GoogleClientOptions = {}): GoogleClient {
  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  async function once(url: string, init: GoogleRequest): Promise<Response> {
    const token = await getToken();
    const { query, json, service, headers, body, ...rest } = init;
    const h: Record<string, string> = { ...(headers ?? {}), Authorization: `Bearer ${token}` };
    let payload: BodyInit | null | undefined = body;
    if (json !== undefined) {
      h['Content-Type'] = 'application/json; charset=UTF-8';
      payload = JSON.stringify(json);
    }
    const res = await fetchImpl(withQuery(url, query), { ...rest, headers: h, body: payload });
    if (!res.ok) {
      const err = await errorFromResponse(res, service ?? serviceOf(url));
      if (err instanceof NeedsReconnect && err.reason === 'unauthorized') opts.onUnauthorized?.();
      throw err;
    }
    return res;
  }

  const request = (url: string, init: GoogleRequest = {}) => withGoogleRetry(() => once(url, init), opts.retry);

  return {
    request,
    async json<T>(url: string, init: GoogleRequest = {}) {
      return withGoogleRetry(async () => {
        const res = await once(url, init);
        if (res.status === 204) return undefined as T;
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }, opts.retry);
    },
    async bytes(url: string, init: GoogleRequest = {}) {
      return withGoogleRetry(async () => new Uint8Array(await (await once(url, init)).arrayBuffer()), opts.retry);
    },
  };
}

/** Escapes a value for a Drive search query string literal ('…'). */
export function driveQuoted(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}
