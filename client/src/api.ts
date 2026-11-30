export type ModelInfo = { id: string; name: string; free: boolean; access: string };

export type Skill = { name: string; description: string; location: string; source: string; builtin: boolean };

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
  balanceLinked: boolean;
  error?: string;
};

export type Env = {
  version: string;
  root: string;
  gateway: string;
  installId: string;
  models: ModelInfo[];
  defaultModel: string;
  currentModel: string | null;
  catalogError: string | null;
  busy: boolean;
};

export type Entry = { name: string; path: string; dir: boolean; size: number };

export type ChatEvent =
  | { t: 'text'; v: string }
  | { t: 'thinking'; v: string }
  | { t: 'tool'; id: string; name: string; args: unknown }
  | { t: 'tool_end'; id: string; name: string; ok: boolean; preview: string; ms?: number; diff?: string; patch?: string }
  | { t: 'assistant_done'; text: string; usage?: unknown }
  | { t: 'notice'; v: string }
  | { t: 'error'; v: string; network?: boolean }
  | { t: 'served'; v: string }
  | { t: 'approval'; id: string; tool: string; summary: string }
  | { t: 'done' };

async function jget<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as T;
}

export const getEnv = () => jget<Env>('/api/env');
export const getSkills = (reload = false) => jget<{ skills: Skill[] }>(`/api/skills${reload ? '?reload=1' : ''}`);
export const getAccount = (refresh = false) => jget<Account>(`/api/account${refresh ? '?refresh=1' : ''}`);

/** Opens the OS folder dialog on the server and switches the workspace to whatever was picked. */
export async function pickWorkspace(): Promise<{ cancelled: boolean; root?: string; previous?: string }> {
  const r = await fetch('/api/workspace/pick', { method: 'POST' });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body;
}

export const getTree = (p: string) => jget<{ path: string; entries: Entry[] }>(`/api/tree?path=${encodeURIComponent(p)}`);
export const getFile = (p: string) => jget<{ path: string; content: string; binary: boolean; size: number }>(`/api/file?path=${encodeURIComponent(p)}`);
export const getTranscript = () =>
  jget<{ messages: Array<{ role: string; text: string; streaming?: boolean }>; busy: boolean }>('/api/transcript');

export async function putFile(path: string, content: string) {
  const r = await fetch('/api/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, content }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { path: string; size: number };
}

export async function chooseModel(id: string) {
  const r = await fetch('/api/model', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { model: string };
}

export async function abortChat() {
  const r = await fetch('/api/abort', { method: 'POST' });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { stopped: boolean };
}

/** Streams one turn. Returns a function that stops reading (the server keeps working). */
export function streamChat(message: string, onEvent: (e: ChatEvent) => void): () => void {
  const controller = new AbortController();
  (async () => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      onEvent({ t: 'error', v: (body as any).error ?? `HTTP ${res.status}` });
      onEvent({ t: 'done' });
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try {
          onEvent(JSON.parse(line.slice(6)) as ChatEvent);
        } catch {
          /* ignore malformed frame */
        }
      }
    }
    onEvent({ t: 'done' });
  })().catch((e: any) => {
    if (e?.name === 'AbortError') return;
    const raw = String(e?.message ?? e);
    const network = e instanceof TypeError || /failed to fetch|network error|load failed/i.test(raw);
    onEvent({
      t: 'error',
      v: network ? 'The connection to the fpide server dropped mid-answer (it was probably restarted).' : raw,
      network,
    });
    onEvent({ t: 'done' });
  });
  return () => controller.abort();
}

export type SessionSummary = {
  id: string;
  name: string | null;
  preview: string;
  messages: number;
  modified: string;
  created: string;
  active: boolean;
};

export const getSessions = () => jget<{ sessions: SessionSummary[]; active: string | null }>('/api/sessions');

async function post<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((json as any).error ?? `HTTP ${r.status}`);
  return json as T;
}

export const startNewSession = () => post<{ id: string }>('/api/sessions/new');
export const resumeSession = (id: string) => post<{ id: string }>('/api/sessions/open', { id });
export const renameSession = (id: string, name: string) => post<{ name: string }>('/api/sessions/rename', { id, name });

export type FpSettings = { approvals: 'ask' | 'auto'; thinking: 'off' | 'low' | 'medium' | 'high'; root: string };

export const getSettings = () => jget<FpSettings>('/api/settings');

export async function putSettings(patch: { approvals?: 'ask' | 'auto'; thinking?: 'off' | 'low' | 'medium' | 'high' }) {
  const r = await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { approvals: 'ask' | 'auto'; thinking: string };
}

export async function decideApproval(id: string, allow: boolean) {
  const r = await fetch('/api/approvals/decide', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, allow }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { decided: boolean };
}

export const forkSession = (id?: string) => post<{ id: string }>('/api/sessions/fork', id ? { id } : {});
export const deleteSession = (id: string) => post<{ deleted: boolean }>('/api/sessions/delete', { id });

/** Create an empty file (dir: false) or a folder. Refuses to overwrite. */
export const createNode = (path: string, dir: boolean) => post<{ path: string; dir: boolean }>('/api/node/create', { path, dir });
/** Rename or move a file/folder. `to` is a workspace-relative path. */
export const renameNode = (from: string, to: string) => post<{ from: string; to: string; dir: boolean }>('/api/node/rename', { from, to });
/** Delete a file, or a folder and everything under it. */
export const deleteNode = (path: string) => post<{ path: string; dir: boolean }>('/api/node/delete', { path });

export async function startBalanceSignIn() {
  const r = await fetch('/api/account/signin/start', { method: 'POST' });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { userCode: string; url: string; interval: number; expiresIn: number };
}

export async function pollBalanceSignIn() {
  const r = await fetch('/api/account/signin/poll', { method: 'POST' });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).error ?? `HTTP ${r.status}`);
  return body as { done: boolean; pending?: boolean; account?: Account };
}

export async function signOutBalance() {
  const r = await fetch('/api/account/signout', { method: 'POST' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as { signedOut: boolean };
}
