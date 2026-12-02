/**
 * Carrier Track & Trace APIs (DCSA standard), called from the browser with the trader's own
 * credentials (held for the session only, see carrierSession.ts), and plain tracking links.
 *
 * Nothing here logs: no console output, no request or response bodies, no credentials. Error
 * messages never contain a credential, a header value or the carrier's response body.
 *
 * What was verified, and how (2026-12-02):
 *  - Endpoints, query parameters, auth header names and documented status codes: read on each
 *    carrier's official developer portal (URLs below).
 *  - CORS: a preflight (OPTIONS) request without credentials, from a test origin, was answered with
 *    Access-Control-Allow-Origin for all three hosts. Whether the real responses (including 401 and
 *    429 from the gateways) also carry it was NOT verified: if one does not, the browser reports a
 *    network error ('network').
 *  - Nothing was called with real credentials: no live response has been seen.
 */
import { normaliseContainerNumber } from '../engine/identifiers';
import { getCachedCarrierToken, setCachedCarrierToken } from './carrierSession';
import { parseDcsaEvents, type DcsaEvent } from './dcsa';
import { CARRIER_TRACKING_PAGES, validContainerNumber } from './links';

export type CarrierKey = 'hapag' | 'cmacgm' | 'maersk';
export type CredentialField = 'clientId' | 'clientSecret' | 'apiKey' | 'consumerKey';
export type CarrierCredentials = Partial<Record<CredentialField, string>>;

export type CarrierAuthField = { key: CredentialField; label: { en: string; fr: string }; secret: boolean };

export type CarrierAuth =
  /** Credentials sent as request headers on every call. */
  | { scheme: 'headers'; headers: Record<string, CredentialField> }
  /** OAuth 2.0 client credentials: a token request first, then a bearer token plus headers. */
  | { scheme: 'oauth2_client_credentials'; tokenUrl: string; clientIdField: CredentialField; clientSecretField: CredentialField; headers: Record<string, CredentialField> };

export type CarrierApi = {
  key: CarrierKey;
  name: string;
  /** Value proposed for the shipment's shipping_line. */
  shippingLine: string;
  docsUrl: string;
  standard: string;
  baseUrl: string;
  eventsPath: string;
  fields: CarrierAuthField[];
  auth: CarrierAuth;
  /** DCSA query parameter names for each reference the trader can type. */
  query: { containerNumber: string; blNumber: string; bookingNumber: string };
  /** Extra query parameters always sent. */
  extraQuery: Record<string, string>;
  /** Number of events after which the answer may have been cut (null when the default is not documented). */
  pageSize: number | null;
  rateLimit: string;
  /** Plain-language caveats to show next to the credential form. */
  caveats: string[];
  /** Details that are stated by the brief or assumed, and were not confirmed in the official documentation. */
  unverified: string[];
};

export const CARRIER_APIS: Record<CarrierKey, CarrierApi> = {
  // https://api-portal.hlag.com/products/portfolio/events-tracing-for-web-api-product-d73213?version=2
  // (read 2026-12-02): "DCSA Track & Trace API specification 2.3.3", BETA. Server
  // https://api.hlag.com/hlag/external/v2/events, operation GET "/"; the tutorials call
  // GET https://api.hlag.com/hlag/external/v2/events/?equipmentReference=…, …?carrierBookingReference=…,
  // …?transportDocumentReference=…. Security schemes (apiKey, header): X-IBM-Client-Id and
  // X-IBM-Client-Secret. Documented responses: 200, 204 No content, 400, 401 JWT expired,
  // 403 Unauthorized access, 404 container not found or no relevant events, 429 rate limit,
  // 500 internal error / ambiguous shipment data. limit: default 100.
  hapag: {
    key: 'hapag',
    name: 'Hapag-Lloyd',
    shippingLine: 'Hapag-Lloyd',
    docsUrl: 'https://api-portal.hlag.com/products/portfolio/events-tracing-for-web-api-product-d73213?version=2',
    standard: 'DCSA Track & Trace 2.3.3 (Hapag-Lloyd, beta)',
    baseUrl: 'https://api.hlag.com/hlag/external',
    eventsPath: '/v2/events/',
    fields: [
      { key: 'clientId', label: { en: 'Client ID (X-IBM-Client-Id)', fr: 'Client ID (X-IBM-Client-Id)' }, secret: false },
      { key: 'clientSecret', label: { en: 'Client secret (X-IBM-Client-Secret)', fr: 'Secret client (X-IBM-Client-Secret)' }, secret: true },
    ],
    auth: { scheme: 'headers', headers: { 'X-IBM-Client-Id': 'clientId', 'X-IBM-Client-Secret': 'clientSecret' } },
    query: { containerNumber: 'equipmentReference', blNumber: 'transportDocumentReference', bookingNumber: 'carrierBookingReference' },
    extraQuery: {},
    pageSize: 100,
    rateLimit: 'Tryout plan: 1 call per minute, 100 per day. Default plan: 10 per minute, 6,000 per day.',
    caveats: [
      'Beta API: Hapag-Lloyd says it is still in development and recommended mainly for testing.',
      'Only shipments booked with Hapag-Lloyd.',
    ],
    unverified: ['Whether error responses (401, 429) carry CORS headers.'],
  },

  // https://api-portal.cma-cgm.com/product/operation.trackandtrace.v1 (read 2026-12-02):
  // "DCSA OpenAPI specification for Track & Trace v2.2.0", STABLE. Base URL
  // https://apis.cma-cgm.net/operation/trackandtrace/v1; GET /events (DCSA compliant) with
  // equipmentReference, carrierBookingReference, transportDocumentReference, limit, cursor.
  // Security: ApiKeyAuth (apiKey, header "keyId") or OAuth2 client credentials
  // (https://auth.cma-cgm.com/as/token.oauth2). The public API-key connection returns equipment
  // moves, transhipment moves and planned vessel departure and arrival dates; shipment events
  // only when the customer is a party to the booking. FAQ: default 100 events, up to 500 with
  // limit; 404 when the booking is not confirmed or was cancelled.
  cmacgm: {
    key: 'cmacgm',
    name: 'CMA CGM',
    shippingLine: 'CMA CGM',
    docsUrl: 'https://api-portal.cma-cgm.com/product/operation.trackandtrace.v1',
    standard: 'DCSA Track & Trace 2.2.0',
    baseUrl: 'https://apis.cma-cgm.net/operation/trackandtrace/v1',
    eventsPath: '/events',
    fields: [{ key: 'apiKey', label: { en: 'API key (keyId)', fr: 'Clé API (keyId)' }, secret: true }],
    auth: { scheme: 'headers', headers: { keyId: 'apiKey' } },
    query: { containerNumber: 'equipmentReference', blNumber: 'transportDocumentReference', bookingNumber: 'carrierBookingReference' },
    extraQuery: { limit: '500' },
    pageSize: 500,
    rateLimit: 'Not stated on the product page.',
    caveats: [
      'Public API key: equipment moves, transhipments and planned vessel dates; private events need OAuth (not implemented).',
      'Searching by container alone returns its latest commercial cycle; add the booking number to target an older one.',
    ],
    unverified: [
      'That the CMA CGM API also covers APL, ANL and CNC shipments (not stated on the pages read).',
      'Whether error responses carry CORS headers.',
    ],
  },

  // https://developer.maersk.com/catalogue/Track%20and%20Trace%20Plus (read 2026-12-02):
  // "Track & Trace Events" v1.5.0, DCSA interface standard 2.2. Server
  // https://api.maersk.com/track-and-trace-private; GET /events requires one of
  // carrierBookingReference, transportDocumentReference, equipmentReference. Auth: header
  // Consumer-Key plus a bearer token. 404 when the OAuth client is not configured with a Maersk
  // customer code that is a party to the shipment. Limits: 4,000 calls per hour, 60 per minute (429).
  // Token: https://developer.maersk.com/support/authorisation: POST
  // https://api.maersk.com/customer-identity/oauth/v2/access_token, headers Cache-Control: no-cache,
  // Consumer-Key, Content-Type: application/x-www-form-urlencoded; body grant_type=client_credentials,
  // client_id (= the Consumer-Key), client_secret. Tokens live 2 hours.
  maersk: {
    key: 'maersk',
    name: 'Maersk',
    shippingLine: 'Maersk',
    docsUrl: 'https://developer.maersk.com/catalogue/Track%20and%20Trace%20Plus',
    standard: 'DCSA Track & Trace 2.2 (Maersk Track & Trace Plus 1.5.0)',
    baseUrl: 'https://api.maersk.com/track-and-trace-private',
    eventsPath: '/events',
    fields: [
      { key: 'consumerKey', label: { en: 'Consumer key (client ID)', fr: 'Consumer key (client ID)' }, secret: false },
      { key: 'clientSecret', label: { en: 'Client secret', fr: 'Secret client' }, secret: true },
    ],
    auth: {
      scheme: 'oauth2_client_credentials',
      tokenUrl: 'https://api.maersk.com/customer-identity/oauth/v2/access_token',
      clientIdField: 'consumerKey',
      clientSecretField: 'clientSecret',
      headers: { 'Consumer-Key': 'consumerKey' },
    },
    query: { containerNumber: 'equipmentReference', blNumber: 'transportDocumentReference', bookingNumber: 'carrierBookingReference' },
    extraQuery: {},
    pageSize: null,
    rateLimit: '60 calls per minute, 4,000 per hour.',
    caveats: [
      'Maersk advises against exposing the client secret in client-side code. Here it is typed by you, kept in this tab only and sent only to api.maersk.com; still, prefer a key used for nothing else.',
      'Only shipments where your Maersk customer code is a party; others return "not found".',
    ],
    unverified: [
      'Field names of the token response (standard OAuth 2.0 access_token and expires_in assumed).',
      'Whether the token and error responses carry CORS headers.',
      'The default and maximum number of events per call.',
    ],
  },
};

export const CARRIER_KEYS = Object.keys(CARRIER_APIS) as CarrierKey[];

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type CarrierErrorCode =
  | 'missing_reference'
  | 'invalid_reference'
  | 'missing_credentials'
  | 'auth_refused'
  | 'not_found'
  | 'rate_limited'
  | 'network'
  | 'bad_request'
  | 'server_error'
  | 'unexpected_payload';

export const CARRIER_ERROR_LABELS: Record<CarrierErrorCode, { en: string; fr: string }> = {
  missing_reference: { en: 'Enter a container, B/L or booking number.', fr: 'Saisissez un numéro de conteneur, de B/L ou de réservation.' },
  invalid_reference: { en: 'The reference is not valid.', fr: "La référence n'est pas valide." },
  missing_credentials: { en: 'Enter your API credentials for this carrier.', fr: 'Saisissez vos identifiants API pour ce transporteur.' },
  auth_refused: { en: 'The carrier refused your credentials.', fr: 'Le transporteur a refusé vos identifiants.' },
  not_found: { en: 'The carrier has no events for this reference.', fr: "Le transporteur n'a aucun événement pour cette référence." },
  rate_limited: { en: 'Too many requests: wait and try again.', fr: 'Trop de requêtes : patientez puis réessayez.' },
  network: {
    en: 'The carrier could not be reached from the browser (no connection, or the carrier blocks requests from web pages).',
    fr: "Le transporteur est injoignable depuis le navigateur (pas de connexion, ou il bloque les requêtes venant d'une page web).",
  },
  bad_request: { en: 'The carrier rejected the request.', fr: 'Le transporteur a rejeté la requête.' },
  server_error: { en: 'The carrier had an internal error. Try again later.', fr: 'Erreur interne chez le transporteur. Réessayez plus tard.' },
  unexpected_payload: { en: 'The carrier answered in an unexpected format.', fr: 'Le transporteur a répondu dans un format inattendu.' },
};

export class CarrierTrackingError extends Error {
  readonly code: CarrierErrorCode;
  readonly carrier: CarrierKey;
  /** HTTP status, when the carrier answered. */
  readonly status: number | null;
  /** Seconds to wait, from Retry-After, when the carrier sent it (and the browser exposed it). */
  readonly retryAfterSeconds: number | null;

  constructor(carrier: CarrierKey, code: CarrierErrorCode, message: string, status: number | null = null, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'CarrierTrackingError';
    this.code = code;
    this.carrier = carrier;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export type TrackingReferences = { containerNumber?: string | null; blNumber?: string | null; bookingNumber?: string | null };

export type CarrierFetchResult = {
  carrier: CarrierKey;
  events: DcsaEvent[];
  issues: string[];
  /** The URL called: references only, never credentials (they travel in headers). */
  requestUrl: string;
  fetchedAt: string;
};

export type FetchOptions = { timeoutMs?: number; now?: () => number };

/** The subset of fetch used here (window.fetch fits; tests pass a mock). */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** B/L and booking numbers: letters, digits and dashes, 4 to 35 characters (DCSA allows up to 35). */
function cleanDocumentReference(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z0-9][A-Z0-9-]{3,34}$/.test(s) ? s : null;
}

/** Credential values must be printable ASCII without spaces (they go into HTTP headers). */
function cleanCredential(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  return s && /^[\x21-\x7E]+$/.test(s) ? s : null;
}

function retryAfter(res: Response): number | null {
  const v = res.headers.get('Retry-After');
  if (!v) return null;
  if (/^\d+$/.test(v.trim())) return Number(v.trim());
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, Math.round((t - Date.now()) / 1000));
}

/** DCSA error bodies list { reason, message }; only short reason codes are kept (no free text, no echo). */
async function reasonCodes(res: Response): Promise<string[]> {
  try {
    const body: unknown = JSON.parse(await res.text());
    const errors = typeof body === 'object' && body !== null ? (body as { errors?: unknown }).errors : null;
    if (!Array.isArray(errors)) return [];
    return errors
      .map((e) => (typeof e === 'object' && e !== null ? (e as { reason?: unknown }).reason : null))
      .filter((r): r is string => typeof r === 'string' && /^[A-Za-z]{1,40}$/.test(r))
      .slice(0, 3);
  } catch {
    return [];
  }
}

async function errorFromStatus(carrier: CarrierApi, res: Response): Promise<CarrierTrackingError> {
  const s = res.status;
  if (s === 401 || s === 403) return new CarrierTrackingError(carrier.key, 'auth_refused', `${carrier.name} refused the credentials (HTTP ${s}).`, s);
  if (s === 404 || s === 204) {
    const hint = carrier.key === 'maersk' ? ' Maersk only answers for shipments where your customer code is a party.' : '';
    return new CarrierTrackingError(carrier.key, 'not_found', `${carrier.name} has no events for this reference (HTTP ${s}).${hint}`, s);
  }
  if (s === 429) return new CarrierTrackingError(carrier.key, 'rate_limited', `${carrier.name} rate limit reached (HTTP 429).`, s, retryAfter(res));
  if (s >= 500) return new CarrierTrackingError(carrier.key, 'server_error', `${carrier.name} internal error (HTTP ${s}).`, s);
  if (s === 400 || s === 422) {
    const reasons = await reasonCodes(res);
    return new CarrierTrackingError(carrier.key, 'bad_request', `${carrier.name} rejected the request (HTTP ${s}${reasons.length ? `: ${reasons.join(', ')}` : ''}).`, s);
  }
  return new CarrierTrackingError(carrier.key, 'unexpected_payload', `${carrier.name} answered with HTTP ${s}.`, s);
}

async function call(carrier: CarrierApi, fetchImpl: FetchLike, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, { ...init, signal: controller?.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  } catch {
    // The underlying message is deliberately dropped: it can quote a header value.
    throw new CarrierTrackingError(carrier.key, 'network', `${carrier.name} could not be reached from the browser (offline, timed out, or blocked by the carrier's CORS policy).`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function bearerToken(carrier: CarrierApi, auth: Extract<CarrierAuth, { scheme: 'oauth2_client_credentials' }>, creds: Record<CredentialField, string | null>, fetchImpl: FetchLike, timeoutMs: number, now: () => number): Promise<string> {
  const clientId = creds[auth.clientIdField] as string;
  const cached = getCachedCarrierToken(carrier.key, clientId, now());
  if (cached) return cached;
  const headers: Record<string, string> = { 'Cache-Control': 'no-cache', 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  for (const [h, field] of Object.entries(auth.headers)) headers[h] = creds[field] as string;
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: creds[auth.clientSecretField] as string }).toString();
  const res = await call(carrier, fetchImpl, auth.tokenUrl, { method: 'POST', headers, body }, timeoutMs);
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    throw new CarrierTrackingError(carrier.key, 'auth_refused', `${carrier.name} refused the credentials when issuing a token (HTTP ${res.status}).`, res.status);
  }
  if (!res.ok) throw await errorFromStatus(carrier, res);
  let json: unknown;
  try {
    json = JSON.parse(await res.text());
  } catch {
    throw new CarrierTrackingError(carrier.key, 'unexpected_payload', `${carrier.name} token answer is not JSON.`, res.status);
  }
  const token = typeof json === 'object' && json !== null ? (json as { access_token?: unknown }).access_token : null;
  if (typeof token !== 'string' || !/^[\x21-\x7E]+$/.test(token)) {
    throw new CarrierTrackingError(carrier.key, 'unexpected_payload', `${carrier.name} token answer has no access token.`, res.status);
  }
  const expiresIn = Number((json as { expires_in?: unknown }).expires_in);
  // Documented lifetime: 2 hours. Renew one minute early.
  const lifetime = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 7200;
  setCachedCarrierToken(carrier.key, clientId, token, now() + Math.max(0, lifetime - 60) * 1000);
  return token;
}

/**
 * Fetches the DCSA events of one container, B/L or booking from a carrier.
 * Several references are combined as the DCSA spec does (all must match).
 * Throws CarrierTrackingError; never logs.
 */
export async function fetchCarrierEvents(
  carrierOrKey: CarrierApi | CarrierKey,
  refs: TrackingReferences,
  credentials: CarrierCredentials,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
  opts: FetchOptions = {},
): Promise<CarrierFetchResult> {
  const carrier = typeof carrierOrKey === 'string' ? CARRIER_APIS[carrierOrKey] : carrierOrKey;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const now = opts.now ?? (() => Date.now());

  // References: validated before anything is sent.
  const params = new URLSearchParams();
  if (refs.containerNumber?.trim()) {
    const c = validContainerNumber(refs.containerNumber);
    if (!c) throw new CarrierTrackingError(carrier.key, 'invalid_reference', `${normaliseContainerNumber(refs.containerNumber)} is not a valid container number (ISO 6346 check digit).`);
    params.set(carrier.query.containerNumber, c);
  }
  for (const [field, label] of [['blNumber', 'B/L'], ['bookingNumber', 'booking']] as const) {
    const raw = refs[field];
    if (!raw?.trim()) continue;
    const v = cleanDocumentReference(raw);
    if (!v) throw new CarrierTrackingError(carrier.key, 'invalid_reference', `The ${label} number may only contain letters, digits and dashes (4 to 35 characters).`);
    params.set(carrier.query[field], v);
  }
  if (![...params.keys()].length) throw new CarrierTrackingError(carrier.key, 'missing_reference', 'Enter a container, B/L or booking number.');
  for (const [k, v] of Object.entries(carrier.extraQuery)) params.set(k, v);

  // Credentials: every field of this carrier, printable, no spaces.
  const creds = {} as Record<CredentialField, string | null>;
  for (const f of carrier.fields) {
    creds[f.key] = cleanCredential(credentials[f.key]);
    if (!creds[f.key]) throw new CarrierTrackingError(carrier.key, 'missing_credentials', `Missing or invalid ${f.label.en} for ${carrier.name}.`);
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  for (const [h, field] of Object.entries(carrier.auth.headers)) headers[h] = creds[field] as string;
  if (carrier.auth.scheme === 'oauth2_client_credentials') {
    headers.Authorization = `Bearer ${await bearerToken(carrier, carrier.auth, creds, fetchImpl, timeoutMs, now)}`;
  }

  const requestUrl = `${carrier.baseUrl}${carrier.eventsPath}?${params.toString()}`;
  const res = await call(carrier, fetchImpl, requestUrl, { method: 'GET', headers }, timeoutMs);
  // 204 (Hapag-Lloyd: "No content") counts as not found; any other 2xx carries events.
  if (!res.ok || res.status === 204) throw await errorFromStatus(carrier, res);

  let json: unknown;
  try {
    json = JSON.parse(await res.text());
  } catch {
    throw new CarrierTrackingError(carrier.key, 'unexpected_payload', `${carrier.name} answer is not JSON.`, res.status);
  }
  if (!Array.isArray(json) && !(typeof json === 'object' && json !== null && Array.isArray((json as { events?: unknown }).events))) {
    throw new CarrierTrackingError(carrier.key, 'unexpected_payload', `${carrier.name} answer is not a list of events.`, res.status);
  }
  const rawCount = Array.isArray(json) ? json.length : ((json as { events: unknown[] }).events.length);
  if (rawCount === 0) throw new CarrierTrackingError(carrier.key, 'not_found', `${carrier.name} has no events for this reference.`, res.status);

  const parsed = parseDcsaEvents(json);
  if (parsed.events.length === 0) {
    throw new CarrierTrackingError(carrier.key, 'unexpected_payload', `${carrier.name} sent ${rawCount} item(s), none readable as a DCSA event.`, res.status);
  }
  const issues = [...parsed.issues];
  if (res.status === 206) {
    issues.push(`${carrier.name} sent part of the events only (HTTP 206): later events may be missing.`);
  } else if (carrier.pageSize !== null && rawCount >= carrier.pageSize) {
    issues.push(`${carrier.name} returned ${rawCount} events, its page size: later events may be missing.`);
  }
  return { carrier: carrier.key, events: parsed.events, issues, requestUrl, fetchedAt: new Date(now()).toISOString() };
}

// ---------------------------------------------------------------------------
// Plain links
// ---------------------------------------------------------------------------

/**
 * A carrier's public tracking page. The container number is put in the URL only where that
 * format was verified (Maersk: https://www.maersk.com/tracking/{containerNumber}, verified by the
 * project before this module) and only when it passes the ISO 6346 check digit. Other carriers:
 * the tracking page without pre-fill (the trader pastes the number). Unknown carrier: null.
 */
export function carrierTrackingLink(carrierKey: string, containerNumber?: string | null): string | null {
  const page = CARRIER_TRACKING_PAGES.find((p) => p.key === carrierKey);
  if (!page) return null;
  if (carrierKey === 'maersk') {
    const c = validContainerNumber(containerNumber);
    if (c) return `https://www.maersk.com/tracking/${c}`;
  }
  return page.url;
}
