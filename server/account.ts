import fs from 'node:fs';
import path from 'node:path';
import { CLIENT, GATEWAY, HOME, VERSION } from './config.ts';
import { loadInstallSecret } from './install.ts';

export type Account = {
  signedIn: boolean;
  handle: string | null;
  tier: string | null;
  allowanceCredits: number | null;
  remainingToday: number | null;
  bonusWallet: number | null;
  purchased: number | null;
  premium: number | null;
  premiumGifted: number | null;
  remainingUsdToday: number | null;
  capUsdToday: number | null;
  refillAt: string | null;
  buyUrl: string | null;
  dashboardUrl: string;
  requestsToday: number | null;
  /** True when a balance token is on disk, i.e. this app can read /me/stats. */
  balanceLinked: boolean;
  error?: string;
};

const DASHBOARD = 'https://freepi.ai/dashboard';
const TOKEN_PATH = path.join(HOME, 'account-token.json');
const CONSENT_VERSION = '4';

const EMPTY: Account = {
  signedIn: false,
  handle: null,
  tier: null,
  allowanceCredits: null,
  remainingToday: null,
  bonusWallet: null,
  purchased: null,
  premium: null,
  premiumGifted: null,
  remainingUsdToday: null,
  capUsdToday: null,
  refillAt: null,
  buyUrl: null,
  dashboardUrl: DASHBOARD,
  requestsToday: null,
  balanceLinked: false,
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const headers = (): Record<string, string> => ({
  'content-type': 'application/json',
  'x-freepi-client': CLIENT,
  'x-freepi-client-version': VERSION,
});

function readToken(): string | null {
  try {
    const value = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8')).token;
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

function storeToken(token: string): void {
  fs.mkdirSync(HOME, { recursive: true });
  const temp = `${TOKEN_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ token }), { mode: 0o600 });
  fs.renameSync(temp, TOKEN_PATH);
}

export const balanceLinked = (): boolean => readToken() !== null;

export function signOutBalance(): void {
  try {
    fs.rmSync(TOKEN_PATH, { force: true });
  } catch {
    /* nothing to remove */
  }
  cache = null;
}

async function stats(token: string): Promise<any | null> {
  try {
    const res = await fetch(`${GATEWAY}/me/stats`, {
      headers: { ...headers(), authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

let cache: { at: number; value: Account } | null = null;

/**
 * Balance for the header. `/me/stats` only answers a *user* session token, never the install key the bar uses for
 * inference, so this needs the one-time device sign-in below. Until then the popover explains that and links out.
 */
export async function getAccount(force = false): Promise<Account> {
  if (!force && cache && Date.now() - cache.at < 30_000) return cache.value;

  const token = readToken();
  if (!token) {
    cache = {
      at: Date.now(),
      value: { ...EMPTY, error: 'Link your free-pi account once to show the balance here.' },
    };
    return cache.value;
  }

  const json = await stats(token);
  if (!json) {
    cache = { at: Date.now(), value: { ...EMPTY, balanceLinked: true, error: 'The saved balance sign-in expired — link it again.' } };
    return cache.value;
  }

  const value: Account = {
    signedIn: true,
    balanceLinked: true,
    handle: str(json.handle),
    tier: str(json.tier),
    allowanceCredits: num(json.allowance_credits),
    remainingToday: num(json.remaining_credits_today),
    bonusWallet: num(json.bonus_wallet_credits),
    purchased: num(json.credit_credits),
    premium: num(json.premium_credits),
    premiumGifted: num(json.premium_gifted_credits),
    remainingUsdToday: num(json.remaining_usd_today),
    capUsdToday: num(json.cap_usd_today),
    refillAt: str(json.refill_at),
    buyUrl: str(json.buy_url),
    dashboardUrl: DASHBOARD,
    requestsToday: num(json.request_count_today),
  };
  cache = { at: Date.now(), value };
  return value;
}

export function clearAccountCache(): void {
  cache = null;
}

// ── one-time device sign-in for the balance ─────────────────────────────────────────────────────────────────────

type SignIn = { sessionId: string; pollSecret: string; started: number; expiresIn: number };
let signIn: SignIn | null = null;

export type SignInStart = { userCode: string; url: string; interval: number; expiresIn: number };

/** Same GitHub device flow the CLI and the bar use; the poll secret stays on this machine. */
export async function startBalanceSignIn(): Promise<SignInStart> {
  const deviceRes = await fetch(`${GATEWAY}/auth/github/device`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ poll_secret: true }),
  });
  if (!deviceRes.ok) throw new Error(`Gateway refused the sign-in (${deviceRes.status})`);
  const device: any = await deviceRes.json();
  if (!device?.session_id) throw new Error('Gateway sent no sign-in session');

  await fetch(`${GATEWAY}/auth/consent`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ session_id: device.session_id, consent_version: CONSENT_VERSION }),
  }).catch(() => undefined);

  signIn = { sessionId: device.session_id, pollSecret: device.poll_secret, started: Date.now(), expiresIn: device.expires_in ?? 900 };
  return {
    userCode: String(device.user_code ?? ''),
    url: String(device.verification_uri_complete ?? device.verification_uri ?? 'https://github.com/login/device'),
    interval: Number(device.interval ?? 5),
    expiresIn: signIn.expiresIn,
  };
}

export async function pollBalanceSignIn(): Promise<{ done: boolean; pending?: boolean; account?: Account }> {
  if (!signIn) throw new Error('No sign-in in progress');
  if (Date.now() - signIn.started > signIn.expiresIn * 1000) {
    signIn = null;
    throw new Error('The sign-in code expired — start again');
  }
  const res = await fetch(`${GATEWAY}/auth/token`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ session_id: signIn.sessionId, poll_secret: signIn.pollSecret }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (json?.token) {
    storeToken(String(json.token));
    signIn = null;
    clearAccountCache();
    return { done: true, account: await getAccount(true) };
  }
  const code = String(json?.code ?? '');
  if (json?.status === 'pending' || code === 'authorization_pending' || code === 'slow_down' || code === 'rate_limited') {
    return { done: false, pending: true };
  }
  if (code === 'expired' || code === 'expired_token') {
    signIn = null;
    throw new Error('The sign-in code expired — start again');
  }
  if (code === 'access_denied') {
    signIn = null;
    throw new Error('Sign-in was cancelled');
  }
  return { done: false, pending: true };
}

/** Kept for the header when the install key alone is all we have. */
export const installKeyFingerprint = (): string => loadInstallSecret().slice(0, 8);
