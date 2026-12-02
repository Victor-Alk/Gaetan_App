import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SCOPES,
  describeGoogleError,
  GoogleApiError,
  GoogleAuth,
  GoogleAuthError,
  googleFetch,
  isValidClientId,
  NeedsReconnect,
  SCOPES,
  USERINFO_URL,
  withQuery,
  type GisOAuth2,
  type GisTokenClientConfig,
} from '@/lib/google';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';

const quiet = { sleep: async () => {}, random: () => 0.5 };
const CLIENT_ID = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';
const TOKEN = 'ya29.secret-token-value';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

type Call = { url: string; init: RequestInit };

/** The rejection of a promise that must fail. */
const rejection = <E>(p: Promise<unknown>): Promise<E> =>
  p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e as E,
  );

function scripted(responses: (() => Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error(`Unexpected request ${String(url)}`);
    return next();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe('googleFetch', () => {
  it('adds the Bearer token and the query string', async () => {
    const { calls, fetchImpl } = scripted([() => json(200, { ok: true })]);
    const client = googleFetch(async () => TOKEN, { fetchImpl, retry: quiet });
    const out = await client.json<{ ok: boolean }>('https://www.googleapis.com/drive/v3/files', { query: { q: "name = 'a'", pageSize: 10, skip: undefined, ranges: ['A', 'B'] } });
    expect(out.ok).toBe(true);
    expect(calls[0].url).toBe('https://www.googleapis.com/drive/v3/files?q=name+%3D+%27a%27&pageSize=10&ranges=A&ranges=B');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(withQuery('https://x.example/a?b=1', { c: 2 })).toBe('https://x.example/a?b=1&c=2');
  });

  it('turns 401 into NeedsReconnect and tells the auth layer', async () => {
    const onUnauthorized = vi.fn();
    const { calls, fetchImpl } = scripted([() => json(401, { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } })]);
    const client = googleFetch(async () => TOKEN, { fetchImpl, retry: quiet, onUnauthorized });
    const err = await rejection<NeedsReconnect>(client.json('https://gmail.googleapis.com/gmail/v1/users/me/profile'));
    expect(err).toBeInstanceOf(NeedsReconnect);
    expect(err.reason).toBe('unauthorized');
    expect(err.messages.fr).toMatch(/Reconnecter Google/);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1); // never retried
  });

  it('turns an insufficient-scope 403 into NeedsReconnect("scope_missing")', async () => {
    const { fetchImpl } = scripted([() => json(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', errors: [{ reason: 'insufficientPermissions' }] } })]);
    const err = await rejection<NeedsReconnect>(googleFetch(async () => TOKEN, { fetchImpl, retry: quiet }).json('https://www.googleapis.com/drive/v3/files'));
    expect(err).toBeInstanceOf(NeedsReconnect);
    expect(err.reason).toBe('scope_missing');
  });

  it('retries 429 (honouring Retry-After), 403 rate limits, 5xx and network errors', async () => {
    const { calls, fetchImpl } = scripted([
      () => json(429, { error: { code: 429, message: 'Too many', errors: [{ reason: 'rateLimitExceeded' }] } }, { 'Retry-After': '2' }),
      () => json(403, { error: { code: 403, message: 'User rate limit', errors: [{ reason: 'userRateLimitExceeded' }] } }),
      () => json(503, { error: { code: 503, message: 'Unavailable' } }),
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => json(200, { done: 1 }),
    ]);
    const delays: number[] = [];
    const client = googleFetch(async () => TOKEN, { fetchImpl, retry: { ...quiet, onRetry: (_a, ms) => delays.push(ms) } });
    expect(await client.json('https://www.googleapis.com/drive/v3/files')).toEqual({ done: 1 });
    expect(calls).toHaveLength(5);
    expect(delays).toEqual([2000, 500, 1000, 2000]); // Retry-After 2 s, then 0.5 × 500 ms × 2^attempt
  });

  it('does not retry other errors and explains them in French and English', async () => {
    const { calls, fetchImpl } = scripted([() => json(404, { error: { code: 404, message: 'File not found: x', errors: [{ reason: 'notFound' }] } })]);
    const err = await rejection<GoogleApiError>(googleFetch(async () => TOKEN, { fetchImpl, retry: quiet }).json('https://www.googleapis.com/drive/v3/files/x'));
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(404);
    expect(err.service).toBe('drive');
    expect(err.messages.en).toMatch(/Not found in Google Drive/);
    expect(err.messages.fr).toMatch(/Introuvable dans Google Drive/);
    expect(calls).toHaveLength(1);
    const dailyLimit = new GoogleApiError(403, 'gmail', 'dailyLimitExceeded', '');
    expect(describeGoogleError(dailyLimit).en).toMatch(/daily Gmail quota/);
    expect(describeGoogleError(new TypeError('Failed to fetch')).fr).toMatch(/connexion internet/);
  });

  it('passes a NeedsReconnect from the token getter through without calling Google', async () => {
    const { calls, fetchImpl } = scripted([]);
    const err = await rejection<NeedsReconnect>(googleFetch(async () => Promise.reject(new NeedsReconnect('expired')), { fetchImpl, retry: quiet }).json('https://www.googleapis.com/drive/v3/files'));
    expect(err).toBeInstanceOf(NeedsReconnect);
    expect(calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- auth

const ALL_GRANTED = 'email profile openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.readonly';

function fakeGis(opts: { scope?: string; expiresIn?: number; error?: string; popupError?: string } = {}) {
  const state = { config: null as GisTokenClientConfig | null, requests: [] as unknown[], revoked: [] as string[], inits: 0 };
  const gis: GisOAuth2 = {
    initTokenClient(config) {
      state.inits++;
      state.config = config;
      return {
        requestAccessToken(o) {
          state.requests.push(o);
          queueMicrotask(() => {
            if (opts.popupError) config.error_callback?.({ type: opts.popupError });
            else if (opts.error) config.callback({ error: opts.error, error_description: 'denied by user' });
            else config.callback({ access_token: TOKEN, expires_in: opts.expiresIn ?? 3599, scope: opts.scope ?? ALL_GRANTED, token_type: 'Bearer' });
          });
        },
      };
    },
    hasGrantedAllScopes(r, ...scopes) {
      const granted = new Set((r.scope ?? '').split(' '));
      return scopes.every((s) => granted.has(s));
    },
    revoke(token, done) {
      state.revoked.push(token);
      done?.({ successful: true });
    },
  };
  return { gis, state };
}

function recordingStorage() {
  const writes: [string, string][] = [];
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writes.push([k, v]);
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: () => null,
    get length() {
      return data.size;
    },
  };
  return { storage, writes };
}

function userinfoFetch(email = 'gaetan.trader@example.com') {
  return scripted([() => json(200, { sub: '1', email, email_verified: true })]);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GoogleAuth', () => {
  it('connects, keeps the token in memory only, and reads the account e-mail', async () => {
    const local = recordingStorage();
    const session = recordingStorage();
    vi.stubGlobal('localStorage', local.storage);
    vi.stubGlobal('sessionStorage', session.storage);
    const { gis, state } = fakeGis();
    const { calls, fetchImpl } = userinfoFetch();
    let now = 1_000_000;
    const auth = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => gis, fetchImpl, now: () => now, autoExpire: false });
    const seen: string[] = [];
    auth.subscribe(() => seen.push(auth.getSnapshot().status));

    await auth.preload();
    const pending = auth.connect();
    // The popup was requested synchronously inside the "click" (no await before it).
    expect(state.requests).toEqual([{ prompt: '', scope: DEFAULT_SCOPES.join(' ') }]);
    const snap = await pending;

    expect(state.config?.client_id).toBe(CLIENT_ID);
    expect(state.config?.scope).toBe(DEFAULT_SCOPES.join(' '));
    expect(state.config?.include_granted_scopes).toBe(true);
    expect(snap.status).toBe('connected');
    expect(snap.email).toBe('gaetan.trader@example.com');
    expect(snap.missingScopes).toEqual([]);
    expect(calls[0].url).toBe(USERINFO_URL);
    expect(await auth.getAccessToken()).toBe(TOKEN);
    expect(auth.hasScope(SCOPES.driveFile)).toBe(true);
    expect(auth.hasScope('email')).toBe(true);
    expect(seen).toContain('connecting');

    // The token is never written anywhere, nor exposed in the snapshot.
    expect(local.writes).toEqual([]);
    expect(session.writes).toEqual([]);
    expect(JSON.stringify(auth.getSnapshot())).not.toContain(TOKEN);
    expect(auth.getServerSnapshot().status).toBe('disconnected');

    // Expiry (a minute early): NeedsReconnect, status "expired".
    now += 3599 * 1000;
    const err = await auth.getAccessToken().catch((e) => e);
    expect(err).toBeInstanceOf(NeedsReconnect);
    expect(err.reason).toBe('expired');
    expect(auth.getSnapshot().status).toBe('expired');
    expect(auth.getSnapshot().error?.fr).toMatch(/Reconnecter Google/);
  });

  it('reconnects with the account as login hint, and asks consent again when a scope is missing', async () => {
    const { gis, state } = fakeGis({ scope: 'email profile openid https://www.googleapis.com/auth/drive.file' });
    const auth = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => gis, fetchImpl: userinfoFetch().fetchImpl, autoExpire: false });
    const snap = await auth.connect();
    expect(snap.missingScopes).toEqual([SCOPES.gmailReadonly]);
    expect(auth.hasScope(SCOPES.gmailReadonly)).toBe(false);
    auth.markUnauthorized();
    expect(auth.getSnapshot().status).toBe('expired');
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(NeedsReconnect);
    const again = auth.connect().catch(() => null);
    expect(state.requests.at(-1)).toEqual({ prompt: 'consent', scope: DEFAULT_SCOPES.join(' '), login_hint: 'gaetan.trader@example.com' });
    await again;
    expect(state.inits).toBe(1);
  });

  it('asks for the permission to send only while it is wanted, and keeps the current connection', async () => {
    const { gis, state } = fakeGis();
    const auth = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => gis, fetchImpl: userinfoFetch().fetchImpl, autoExpire: false });
    expect(auth.requestedScopes()).not.toContain(SCOPES.gmailSend);
    await auth.connect();
    expect(auth.getSnapshot().missingScopes).toEqual([]);

    auth.setExtraScopes([SCOPES.gmailSend]);
    expect(auth.getSnapshot()).toMatchObject({ status: 'connected', missingScopes: [SCOPES.gmailSend] });
    expect(await auth.getAccessToken()).toBe(TOKEN);
    void auth.connect().catch(() => null);
    expect(state.requests.at(-1)).toMatchObject({ prompt: 'consent', scope: [...DEFAULT_SCOPES, SCOPES.gmailSend].join(' ') });

    auth.setExtraScopes([]);
    expect(auth.requestedScopes()).toEqual(DEFAULT_SCOPES);
    expect(auth.getSnapshot().missingScopes).toEqual([]);
  });

  it('reports a closed popup and a refused consent in plain language', async () => {
    const closed = fakeGis({ popupError: 'popup_closed' });
    const a1 = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => closed.gis, autoExpire: false });
    const e1 = await a1.connect().catch((e) => e);
    expect(e1).toBeInstanceOf(GoogleAuthError);
    expect(e1.kind).toBe('popup_closed');
    expect(a1.getSnapshot().status).toBe('disconnected');
    expect(a1.getSnapshot().error?.fr).toMatch(/fermée/);

    const denied = fakeGis({ error: 'access_denied' });
    const a2 = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => denied.gis, autoExpire: false });
    const e2 = await a2.connect().catch((e) => e);
    expect(e2.kind).toBe('access_denied');
    await expect(a2.getAccessToken()).rejects.toMatchObject({ reason: 'no_token' });
  });

  it('gives up when the popup never answers, instead of staying on "connecting"', async () => {
    vi.useFakeTimers();
    const silent: GisOAuth2 = { ...fakeGis().gis, initTokenClient: () => ({ requestAccessToken: () => undefined }) };
    const auth = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => silent, autoExpire: false, connectTimeoutMs: 1_000 });
    await auth.preload();
    const pending = rejection<GoogleAuthError>(auth.connect());
    expect(auth.getSnapshot().status).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await pending).kind).toBe('popup_closed');
    expect(auth.getSnapshot().status).toBe('disconnected');
    vi.useRealTimers();
  });

  it('refuses an invalid client ID before loading anything', async () => {
    const loadGis = vi.fn();
    const auth = new GoogleAuth({ clientId: 'not-a-client-id', loadGis, autoExpire: false });
    const err = await auth.connect().catch((e) => e);
    expect(err.kind).toBe('no_client_id');
    expect(loadGis).not.toHaveBeenCalled();
    expect(isValidClientId(CLIENT_ID)).toBe(true);
    expect(isValidClientId('abc.apps.example.com')).toBe(false);
  });

  it('revokes the token on disconnect and forgets everything', async () => {
    const { gis, state } = fakeGis();
    const auth = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => gis, fetchImpl: userinfoFetch().fetchImpl, autoExpire: false });
    await auth.connect();
    await auth.disconnect();
    expect(state.revoked).toEqual([TOKEN]);
    expect(auth.getSnapshot()).toMatchObject({ status: 'disconnected', email: null, grantedScopes: [] });
    await expect(auth.getAccessToken()).rejects.toMatchObject({ reason: 'no_token' });
  });

  it('gives a fetch client that forgets the token on 401', async () => {
    const { gis } = fakeGis();
    const api = scripted([() => json(200, { email: 'g@example.com' }), () => json(401, { error: { code: 401, message: 'expired' } })]);
    const auth = new GoogleAuth({ clientId: CLIENT_ID, loadGis: async () => gis, fetchImpl: api.fetchImpl, autoExpire: false });
    await auth.connect();
    const client = auth.client({ fetchImpl: api.fetchImpl, retry: quiet });
    await expect(client.json('https://www.googleapis.com/drive/v3/files')).rejects.toBeInstanceOf(NeedsReconnect);
    expect(auth.getSnapshot().status).toBe('expired');
    expect(auth.isConnected()).toBe(false);
  });
});

describe('Google settings', () => {
  it('defaults to no client ID, are stored in the Settings rows and merge partial values', () => {
    const today = '2026-12-01';
    const d = defaultSettings(today);
    expect(d.google).toEqual({ client_id: '', spreadsheet_id: null, spreadsheet_url: null, root_folder_id: null, auto_import_email: false });
    const rows = settingsToRows({ ...d, google: { ...d.google, client_id: CLIENT_ID, spreadsheet_id: 'ss-1' } });
    const row = rows.find((r) => r.key === 'google')!;
    expect(JSON.parse(row.value)).toMatchObject({ client_id: CLIENT_ID, spreadsheet_id: 'ss-1' });
    expect(readSettings(rows, today).google).toMatchObject({ client_id: CLIENT_ID, spreadsheet_id: 'ss-1', auto_import_email: false });
    // An older or hand-edited row with only some keys keeps the defaults for the others.
    const partial = readSettings([{ key: 'google', value: JSON.stringify({ client_id: CLIENT_ID }), notes: null }], today).google;
    expect(partial).toEqual({ ...d.google, client_id: CLIENT_ID });
    expect(isValidClientId(partial.client_id)).toBe(true);
    // Nothing but the public client ID: no token or secret field exists.
    expect(Object.keys(partial).some((k) => /token|secret/i.test(k))).toBe(false);
  });
});
