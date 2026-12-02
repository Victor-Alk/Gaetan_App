/**
 * Google sign-in for a static site: Google Identity Services (GIS) token model, in the browser.
 * The trader creates his own Web OAuth client ID (public, stored in app settings); there is no
 * server and no client secret.
 *
 * Verified against the official documentation on 2026-12-01:
 *  - Script tag <script src="https://accounts.google.com/gsi/client" async>, loaded from Google
 *    (self-hosting unsupported): https://developers.google.com/identity/oauth2/web/guides/load-3p-authorization-library
 *  - initTokenClient({ client_id, scope, callback, error_callback, include_granted_scopes, prompt,
 *    login_hint }), requestAccessToken({ prompt, login_hint, scope }) with prompt '' (consent only
 *    the first time), 'none', 'consent' or 'select_account'; TokenResponse { access_token,
 *    expires_in (seconds), scope, token_type, error, error_description }; error_callback types
 *    popup_failed_to_open | popup_closed | unknown; hasGrantedAllScopes(response, ...scopes);
 *    revoke(accessToken, done) → { successful, error, error_description }:
 *    https://developers.google.com/identity/oauth2/web/reference/js-reference
 *  - "A user gesture triggers the token flow"; tokens are short-lived and a new one is requested
 *    with requestAccessToken() from a user action; users may approve only some scopes, so check
 *    them: https://developers.google.com/identity/oauth2/web/guides/use-token-model
 *  - UserInfo endpoint https://openidconnect.googleapis.com/v1/userinfo (email claim needs the
 *    'email' scope): https://developers.google.com/identity/openid-connect/openid-connect
 *    Fallback: Gmail users.getProfile emailAddress.
 *
 * Security rules:
 *  - The access token lives ONLY in this object's memory, with its expiry. It is never written to
 *    localStorage, sessionStorage, IndexedDB, cookies or the URL.
 *  - Nothing touches window/document at import time (safe for Next.js static export / SSR).
 *  - A token cannot be renewed silently: GIS needs a user gesture for the popup. When the token
 *    expires, getAccessToken() rejects with NeedsReconnect and the UI shows "Reconnecter Google",
 *    whose click handler calls connect({ prompt: '' }).
 */
import { googleFetch, NeedsReconnect, type Bilingual, type GoogleClient, type GoogleClientOptions } from './http';

export const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
export const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GMAIL_PROFILE_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/profile';

export const SCOPES = {
  openid: 'openid',
  email: 'email',
  profile: 'profile',
  driveFile: 'https://www.googleapis.com/auth/drive.file',
  gmailReadonly: 'https://www.googleapis.com/auth/gmail.readonly',
  /** Asked only while Frais → Envoi automatique is on (setExtraScopes): "Send email on your behalf." */
  gmailSend: 'https://www.googleapis.com/auth/gmail.send',
} as const;

export const DEFAULT_SCOPES: string[] = [SCOPES.openid, SCOPES.email, SCOPES.profile, SCOPES.driveFile, SCOPES.gmailReadonly];
/** Scopes without which a feature does not work (reported as missingScopes). */
export const REQUIRED_SCOPES: string[] = [SCOPES.driveFile, SCOPES.gmailReadonly];

/** Google may answer the short OpenID names with their long URL form. */
const SCOPE_ALIASES: Record<string, string> = {
  email: 'https://www.googleapis.com/auth/userinfo.email',
  profile: 'https://www.googleapis.com/auth/userinfo.profile',
};

function normScope(s: string): string {
  return SCOPE_ALIASES[s] ?? s;
}

/** A Web client ID looks like 1234567890-abc123.apps.googleusercontent.com. */
export function isValidClientId(id: string | null | undefined): boolean {
  return typeof id === 'string' && /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id.trim());
}

// ---------------------------------------------------------------------------- GIS types (subset)

export type GisPrompt = '' | 'none' | 'consent' | 'select_account';

export type GisTokenResponse = {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
  error_uri?: string;
};

export type GisErrorType = 'popup_failed_to_open' | 'popup_closed' | 'unknown';

export type GisTokenClientConfig = {
  client_id: string;
  scope: string;
  callback: (response: GisTokenResponse) => void;
  error_callback?: (error: { type: GisErrorType | string; message?: string }) => void;
  include_granted_scopes?: boolean;
  prompt?: GisPrompt;
  login_hint?: string;
};

export type GisTokenClient = {
  requestAccessToken(overrideConfig?: { prompt?: GisPrompt; login_hint?: string; scope?: string; include_granted_scopes?: boolean }): void;
};

export type GisOAuth2 = {
  initTokenClient(config: GisTokenClientConfig): GisTokenClient;
  hasGrantedAllScopes(response: GisTokenResponse, firstScope: string, ...rest: string[]): boolean;
  revoke(accessToken: string, done?: (r: { successful: boolean; error?: string; error_description?: string }) => void): void;
};

// ---------------------------------------------------------------------------- errors

export type GoogleAuthErrorKind = 'popup_failed_to_open' | 'popup_closed' | 'access_denied' | 'oauth_error' | 'script_failed' | 'unavailable' | 'no_client_id' | 'superseded' | 'unknown';

const AUTH_MESSAGES: Record<GoogleAuthErrorKind, Bilingual> = {
  popup_failed_to_open: {
    fr: 'La fenêtre de connexion Google n’a pas pu s’ouvrir. Autorisez les fenêtres pop-up pour ce site puis réessayez.',
    en: 'The Google sign-in window could not open. Allow pop-ups for this site and try again.',
  },
  popup_closed: { fr: 'La fenêtre de connexion Google a été fermée avant la fin. Réessayez.', en: 'The Google sign-in window was closed before finishing. Try again.' },
  access_denied: { fr: 'Vous avez refusé l’accès à Google. Rien n’a été connecté.', en: 'You declined access to Google. Nothing was connected.' },
  oauth_error: {
    fr: 'Google a refusé la connexion. Vérifiez l’identifiant client OAuth et l’origine autorisée (https://victor-alk.github.io) dans Google Cloud.',
    en: 'Google refused the sign-in. Check the OAuth client ID and the authorised origin (https://victor-alk.github.io) in Google Cloud.',
  },
  script_failed: {
    fr: 'Le service de connexion Google n’a pas pu être chargé (hors ligne, ou bloqué par une extension). Réessayez.',
    en: 'The Google sign-in service could not be loaded (offline, or blocked by an extension). Try again.',
  },
  unavailable: { fr: 'La connexion Google n’est possible que dans le navigateur.', en: 'Google sign-in only works in the browser.' },
  no_client_id: {
    fr: 'Aucun identifiant client Google valide n’est enregistré. Ajoutez-le dans Paramètres → Connexions.',
    en: 'No valid Google client ID is saved. Add it in Settings → Connections.',
  },
  superseded: { fr: 'Une autre demande de connexion a remplacé celle-ci.', en: 'Another sign-in request replaced this one.' },
  unknown: { fr: 'La connexion Google a échoué. Réessayez.', en: 'Google sign-in failed. Try again.' },
};

export class GoogleAuthError extends Error {
  readonly messages: Bilingual;
  constructor(
    public readonly kind: GoogleAuthErrorKind,
    detail?: string,
  ) {
    super(detail ? `${AUTH_MESSAGES[kind].en} (${detail})` : AUTH_MESSAGES[kind].en);
    this.name = 'GoogleAuthError';
    this.messages = AUTH_MESSAGES[kind];
  }
}

// ---------------------------------------------------------------------------- script loading

type GoogleGlobal = { google?: { accounts?: { oauth2?: GisOAuth2 } } };

let gisPromise: Promise<GisOAuth2> | null = null;

/** Loads https://accounts.google.com/gsi/client once (one script tag) and returns google.accounts.oauth2. */
export function loadGoogleIdentityServices(timeoutMs = 20_000): Promise<GisOAuth2> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.reject(new GoogleAuthError('unavailable'));
  const ready = () => (window as unknown as GoogleGlobal).google?.accounts?.oauth2 ?? null;
  const existing = ready();
  if (existing) return Promise.resolve(existing);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<GisOAuth2>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = GIS_SCRIPT_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
    const timer = setTimeout(() => reject(new GoogleAuthError('script_failed', 'timeout')), timeoutMs);
    script.addEventListener('load', () => {
      clearTimeout(timer);
      const o = ready();
      if (o) resolve(o);
      else reject(new GoogleAuthError('script_failed', 'google.accounts.oauth2 missing after load'));
    });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new GoogleAuthError('script_failed'));
    });
  }).catch((e) => {
    gisPromise = null; // allow a later retry
    document.querySelector(`script[src="${GIS_SCRIPT_SRC}"]`)?.remove();
    throw e;
  });
  return gisPromise;
}

// ---------------------------------------------------------------------------- auth state

export type GoogleAuthStatus = 'disconnected' | 'connecting' | 'connected' | 'expired' | 'error';

export type GoogleAuthSnapshot = {
  status: GoogleAuthStatus;
  /** E-mail of the signed-in Google account (from the UserInfo endpoint). */
  email: string | null;
  grantedScopes: readonly string[];
  /** REQUIRED_SCOPES the person did not grant (unticked on the consent screen). */
  missingScopes: readonly string[];
  /** Epoch ms when the token stops being used (a minute before Google's expiry). */
  expiresAt: number | null;
  error: Bilingual | null;
};

const DISCONNECTED: GoogleAuthSnapshot = Object.freeze({ status: 'disconnected', email: null, grantedScopes: [], missingScopes: [], expiresAt: null, error: null }) as GoogleAuthSnapshot;

export type GoogleAuthOptions = {
  clientId: string;
  scopes?: string[];
  requiredScopes?: string[];
  /** Injected in tests; defaults to loading the GIS script. */
  loadGis?: () => Promise<GisOAuth2>;
  /** Used for the UserInfo / Gmail profile calls. */
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** The token is treated as expired this long before Google's expiry. Default 60 s. */
  expirySkewMs?: number;
  /** Flip the status to 'expired' by timer when the token runs out. Default true. */
  autoExpire?: boolean;
  /** connect() gives up after this long without an answer from the popup. Default 5 minutes. */
  connectTimeoutMs?: number;
};

export class GoogleAuth {
  readonly clientId: string;
  private readonly baseScopes: string[];
  private readonly baseRequired: string[];
  private scopes: string[];
  private required: string[];
  private readonly loadGis: () => Promise<GisOAuth2>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly skew: number;
  private readonly autoExpire: boolean;
  private readonly connectTimeoutMs: number;

  /** In memory only. Never persisted. */
  private token: { value: string; expiresAt: number } | null = null;
  private gis: GisOAuth2 | null = null;
  private tokenClient: GisTokenClient | null = null;
  private initPromise: Promise<GisTokenClient> | null = null;
  private pending: { resolve: (s: GoogleAuthSnapshot) => void; reject: (e: unknown) => void } | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: GoogleAuthSnapshot = DISCONNECTED;
  private listeners = new Set<() => void>();

  constructor(opts: GoogleAuthOptions) {
    this.clientId = opts.clientId.trim();
    this.baseScopes = opts.scopes ?? DEFAULT_SCOPES;
    this.baseRequired = opts.requiredScopes ?? REQUIRED_SCOPES;
    this.scopes = [...this.baseScopes];
    this.required = [...this.baseRequired];
    this.loadGis = opts.loadGis ?? (() => loadGoogleIdentityServices());
    this.fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.now = opts.now ?? (() => Date.now());
    this.skew = opts.expirySkewMs ?? 60_000;
    this.autoExpire = opts.autoExpire ?? true;
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 300_000;
  }

  // -- React (useSyncExternalStore)

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): GoogleAuthSnapshot => this.snapshot;

  /** Server render: always disconnected. */
  getServerSnapshot = (): GoogleAuthSnapshot => DISCONNECTED;

  private set(patch: Partial<GoogleAuthSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of this.listeners) l();
  }

  // -- setup

  /**
   * Loads the GIS script and creates the token client. Call it when the Connections screen
   * mounts, so that connect() can open the popup synchronously inside the click.
   */
  preload(): Promise<GisTokenClient> {
    if (this.tokenClient) return Promise.resolve(this.tokenClient);
    if (this.initPromise) return this.initPromise;
    if (!isValidClientId(this.clientId)) return Promise.reject(new GoogleAuthError('no_client_id'));
    this.initPromise = this.loadGis()
      .then((gis) => {
        this.gis = gis;
        this.tokenClient = gis.initTokenClient({
          client_id: this.clientId,
          scope: this.scopes.join(' '),
          include_granted_scopes: true,
          callback: (r) => void this.onTokenResponse(r),
          error_callback: (e) => this.onPopupError(e),
        });
        return this.tokenClient;
      })
      .catch((e) => {
        this.initPromise = null;
        throw e;
      });
    return this.initPromise;
  }

  /**
   * Opens Google's popup and resolves once a token is granted (rejects with GoogleAuthError).
   * Call it directly from a click handler. prompt '' asks for consent only the first time;
   * 'consent' shows the consent screen again (use it when missingScopes is not empty).
   */
  async connect(opts: { prompt?: GisPrompt; loginHint?: string } = {}): Promise<GoogleAuthSnapshot> {
    // No await before requestAccessToken when preload() already ran: the popup keeps the user gesture.
    let client = this.tokenClient;
    if (!client) {
      try {
        client = await this.preload();
      } catch (e) {
        this.set({ status: this.token ? this.snapshot.status : 'error', error: e instanceof GoogleAuthError ? e.messages : AUTH_MESSAGES.unknown });
        throw e;
      }
    }
    return new Promise<GoogleAuthSnapshot>((resolve, reject) => {
      this.pending?.reject(new GoogleAuthError('superseded'));
      // "Users may close the account chooser or sign-in windows, in which case the callback isn't
      // invoked": give up after a while so the status does not stay on 'connecting'.
      const timer = setTimeout(() => {
        if (this.pending !== entry) return;
        this.pending = null;
        this.set({ status: this.token ? 'connected' : 'disconnected', error: AUTH_MESSAGES.popup_closed });
        reject(new GoogleAuthError('popup_closed', 'no answer from Google'));
      }, this.connectTimeoutMs);
      const entry = {
        resolve: (s: GoogleAuthSnapshot) => {
          clearTimeout(timer);
          resolve(s);
        },
        reject: (e: unknown) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      this.pending = entry;
      this.set({ status: 'connecting', error: null });
      const prompt = opts.prompt ?? (this.snapshot.missingScopes.length ? 'consent' : '');
      const hint = opts.loginHint ?? this.snapshot.email ?? undefined;
      // The scope is passed on every request: scopes added later (setExtraScopes) need no new client.
      client!.requestAccessToken({ prompt, scope: this.scopes.join(' '), ...(hint ? { login_hint: hint } : {}) });
    });
  }

  private onPopupError(e: { type: string; message?: string }) {
    const kind: GoogleAuthErrorKind = e.type === 'popup_failed_to_open' || e.type === 'popup_closed' ? e.type : 'unknown';
    const err = new GoogleAuthError(kind, e.message);
    this.set({ status: this.token ? 'connected' : 'disconnected', error: err.messages });
    const p = this.pending;
    this.pending = null;
    p?.reject(err);
  }

  private async onTokenResponse(r: GisTokenResponse) {
    const p = this.pending;
    this.pending = null;
    if (r.error || !r.access_token) {
      const err = new GoogleAuthError(r.error === 'access_denied' ? 'access_denied' : 'oauth_error', r.error_description ?? r.error);
      this.set({ status: this.token ? 'connected' : 'error', error: err.messages });
      p?.reject(err);
      return;
    }
    const granted = (r.scope ?? '').split(/\s+/).filter(Boolean);
    const grantedSet = new Set(granted.map(normScope));
    const missing = this.required.filter((s) => {
      try {
        if (this.gis?.hasGrantedAllScopes) return !this.gis.hasGrantedAllScopes(r, s);
      } catch {
        /* fall back to the scope string */
      }
      return !grantedSet.has(normScope(s));
    });
    const lifetimeMs = Math.max(0, Number(r.expires_in ?? 3599) * 1000);
    const expiresAt = this.now() + lifetimeMs - this.skew;
    this.token = { value: r.access_token, expiresAt };
    this.scheduleExpiry(expiresAt);
    this.set({ status: 'connected', grantedScopes: granted, missingScopes: missing, expiresAt, error: null });
    try {
      const email = await this.fetchEmail(r.access_token, grantedSet);
      if (email) this.set({ email });
    } catch {
      /* the e-mail is informative only */
    }
    p?.resolve(this.snapshot);
  }

  private async fetchEmail(token: string, granted: Set<string>): Promise<string | null> {
    const get = async (url: string) => {
      const res = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
      return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
    };
    const info = await get(USERINFO_URL).catch(() => null);
    if (info && typeof info.email === 'string') return info.email;
    if (granted.has(SCOPES.gmailReadonly)) {
      const profile = await get(GMAIL_PROFILE_URL).catch(() => null);
      if (profile && typeof profile.emailAddress === 'string') return profile.emailAddress;
    }
    return null;
  }

  private scheduleExpiry(at: number) {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    if (!this.autoExpire) return;
    const ms = Math.max(0, at - this.now());
    this.expiryTimer = setTimeout(() => this.expire('expired'), Math.min(ms, 2 ** 31 - 1));
  }

  private expire(reason: 'expired' | 'unauthorized') {
    if (!this.token && this.snapshot.status !== 'connected') return;
    this.token = null;
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.set({ status: 'expired', expiresAt: null, error: new NeedsReconnect(reason).messages });
  }

  // -- use

  /** The current token, or NeedsReconnect when there is none or it has expired. */
  async getAccessToken(): Promise<string> {
    const t = this.token;
    if (!t) throw new NeedsReconnect(this.snapshot.status === 'expired' ? 'expired' : 'no_token');
    if (this.now() >= t.expiresAt) {
      this.expire('expired');
      throw new NeedsReconnect('expired');
    }
    return t.value;
  }

  /** Called when an API answers 401: the token is forgotten and the UI asks to reconnect. */
  markUnauthorized(): void {
    this.expire('unauthorized');
  }

  /**
   * Scopes asked on top of the default ones, and required as well (e.g. gmail.send while automatic
   * sending is on). The current token is kept; what it lacks shows in missingScopes, and the next
   * connect() asks for it (prompt 'consent').
   */
  setExtraScopes(extra: string[]): void {
    const scopes = [...new Set([...this.baseScopes, ...extra])];
    const required = [...new Set([...this.baseRequired, ...extra])];
    if (scopes.join(' ') === this.scopes.join(' ') && required.join(' ') === this.required.join(' ')) return;
    this.scopes = scopes;
    this.required = required;
    if (!this.token) return;
    const granted = new Set(this.snapshot.grantedScopes.map(normScope));
    this.set({ missingScopes: required.filter((s) => !granted.has(normScope(s))) });
  }

  /** The scopes requested at the next connect(). */
  requestedScopes(): readonly string[] {
    return this.scopes;
  }

  hasScope(scope: string): boolean {
    if (!this.token) return false;
    return this.snapshot.grantedScopes.some((s) => normScope(s) === normScope(scope));
  }

  isConnected(): boolean {
    return !!this.token && this.now() < this.token.expiresAt;
  }

  /** A fetch wrapper bound to this account (401 → token forgotten + NeedsReconnect). */
  client(opts: Omit<GoogleClientOptions, 'onUnauthorized'> = {}): GoogleClient {
    return googleFetch(() => this.getAccessToken(), { ...opts, onUnauthorized: () => this.markUnauthorized() });
  }

  /** Revokes the token at Google (consent is withdrawn) and forgets everything. */
  async disconnect(): Promise<void> {
    const t = this.token;
    this.token = null;
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.pending?.reject(new GoogleAuthError('superseded'));
    this.pending = null;
    this.snapshot = DISCONNECTED;
    for (const l of this.listeners) l();
    if (!t) return;
    try {
      const gis = this.gis ?? (await this.loadGis());
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        gis.revoke(t.value, () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } catch {
      /* the local state is cleared either way */
    }
  }

  /** Clears timers and listeners (when the client ID changes). Does not revoke. */
  dispose(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.token = null;
    this.listeners.clear();
  }
}

let shared: GoogleAuth | null = null;

/** One GoogleAuth per page, recreated when the client ID changes. */
export function getGoogleAuth(clientId: string, opts: Omit<GoogleAuthOptions, 'clientId'> = {}): GoogleAuth {
  const id = clientId.trim();
  if (!shared || shared.clientId !== id) {
    shared?.dispose();
    shared = new GoogleAuth({ ...opts, clientId: id });
  }
  return shared;
}
