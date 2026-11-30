import path from 'node:path';
import { AGENT_DIR, CLIENT, TOOLS, VERSION, approvalsMode, readSettings, root, thinkingLevel, writeSettings } from './config.ts';
import { fetchCatalog, writeModelsJson } from './models.ts';
import { findSkill, skillPrompt } from './skills.ts';
import { READ_ONLY_TOOLS, denyPending, requestApproval, setApprovalEmitter, summarise, type ApprovalRequest } from './approvals.ts';
import fs from 'node:fs';

/** One record per thing the panel needs. Kept deliberately small: this is a UI feed, not a protocol. */
export type ChatEvent =
  | { t: 'text'; v: string }
  | { t: 'thinking'; v: string }
  | { t: 'tool'; id: string; name: string; args: unknown }
  | { t: 'tool_end'; id: string; name: string; ok: boolean; preview: string; ms?: number; diff?: string; patch?: string }
  | { t: 'assistant_done'; text: string; usage?: unknown }
  | { t: 'notice'; v: string }
  | { t: 'error'; v: string }
  | { t: 'served'; v: string }
  | { t: 'approval'; id: string; tool: string; summary: string }
  | { t: 'done' };

export type SessionSummary = {
  id: string;
  name: string | null;
  preview: string;
  messages: number;
  modified: string;
  created: string;
  active: boolean;
};

type Sink = (e: ChatEvent) => void;

type Runtime = {
  session: any;
  model: any;
  runtime: any;
  manager: any;
  unsubscribe: () => void;
};

const SESSIONS_DIR = path.join(AGENT_DIR, 'sessions');

let rt: Runtime | null = null;
let sdkCache: any = null;
let runtimeCache: any = null;
let sink: Sink | null = null;
let busy = false;
let servedNoted = '';
/** Assistant text of the turn that is running right now, so a page reload mid-answer still shows it. */
let liveText = '';

const loadSdk = async () => {
  if (!sdkCache) sdkCache = await import('@earendil-works/pi-coding-agent');
  return sdkCache;
};

/** Lazy: importing the agent costs ~65 MB of RSS, so an open-but-idle app never pays it. */
async function modelRuntime(sdk: any) {
  if (runtimeCache) return runtimeCache;
  const catalog = await fetchCatalog();
  await writeModelsJson(catalog);
  runtimeCache = await sdk.ModelRuntime.create({ modelsPath: (await import('./models.ts')).modelsJsonPath });
  return runtimeCache;
}

async function pickModel(runtime: any): Promise<any> {
  const catalog = await fetchCatalog();
  // The model chosen in the dropdown is remembered, so a new/forked session does not quietly fall back to the default.
  const saved = readSettings().model;
  const wanted =
    saved && catalog.models.some((m) => m.id === saved)
      ? saved
      : catalog.models.some((m) => m.id === catalog.defaultModel)
        ? catalog.defaultModel
        : catalog.models[0]?.id;
  const model = runtime.getModel('freepi', wanted) ?? runtime.getModel('freepi', catalog.defaultModel) ?? runtime.getModel('freepi', 'particle');
  if (!model) throw new Error('No model available from the gateway');
  return model;
}

async function build(makeManager: (sdk: any) => any, onEvent?: (msg: string) => void): Promise<Runtime> {
  process.env.FPIDE_KEY = process.env.FPIDE_KEY ?? '';
  onEvent?.('loading agent');
  const sdk = await loadSdk();
  const runtime = await modelRuntime(sdk);
  const model = await pickModel(runtime);
  const manager = makeManager(sdk);

  // Inline extension: the one place that can hold a tool call until the panel answers.
  const approvals = {
    name: 'fpide-approvals',
    factory: (pi: any) => {
      pi.on('tool_call', async (event: any) => {
        if (approvalsMode() === 'auto') return undefined;
        if (READ_ONLY_TOOLS.has(event.toolName)) return undefined;
        const allow = await requestApproval(event.toolName, summarise(event.toolName, event.input));
        if (allow) return undefined;
        return { block: true, reason: 'The user denied this call in the fpide panel.' };
      });
    },
  };
  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd: root(),
    agentDir: AGENT_DIR,
    extensionFactories: [approvals],
  });
  // Extensions are only live after a reload; without it the tool_call hook never runs.
  await resourceLoader.reload();

  const { session } = await sdk.createAgentSession({
    cwd: root(),
    agentDir: AGENT_DIR,
    model,
    modelRuntime: runtime,
    tools: TOOLS,
    sessionManager: manager,
    thinkingLevel: thinkingLevel(),
    resourceLoader,
  });
  const unsubscribe = session.subscribe(handleEvent);
  onEvent?.(`agent ready (${model.id})`);
  return { session, model, runtime, manager, unsubscribe };
}

async function ensureSession(onEvent?: (msg: string) => void): Promise<Runtime> {
  if (rt) return rt;
  const sdk = await loadSdk();
  rt = await build((s) => s.SessionManager.continueRecent(root(), SESSIONS_DIR), onEvent);
  return rt;
}

/** Swap the live session, disposing the previous one. Refuses while a turn is running. */
async function swap(makeManager: (sdk: any) => any, onEvent?: (msg: string) => void): Promise<Runtime> {
  if (busy) throw new Error('Stop the current run before switching sessions');
  if (rt) {
    try {
      rt.unsubscribe();
      rt.session.dispose();
    } catch {
      /* already gone */
    }
    rt = null;
  }
  servedNoted = '';
  rt = await build(makeManager, onEvent);
  return rt;
}

function handleEvent(e: any): void {
  if (!sink) return;
  if (e.type === 'message_update') {
    const a = e.assistantMessageEvent;
    if (a?.type === 'text_delta') {
      liveText += a.delta;
      sink({ t: 'text', v: a.delta });
    } else if (a?.type === 'thinking_delta') sink({ t: 'thinking', v: a.delta });
    return;
  }
  if (e.type === 'tool_execution_start') {
    sink({ t: 'tool', id: e.toolCallId, name: e.toolName, args: e.args });
    return;
  }
  if (e.type === 'tool_execution_end') {
    const details = e.result?.details ?? e.result?.structuredContent;
    sink({
      t: 'tool_end',
      id: e.toolCallId,
      name: e.toolName,
      ok: !e.isError,
      preview: previewOf(e.result),
      ms: e.durationMs,
      diff: typeof details?.diff === 'string' ? details.diff : undefined,
      patch: typeof details?.patch === 'string' ? details.patch : undefined,
    });
    return;
  }
  if (e.type === 'message_end' && e.message?.role === 'assistant') {
    const stop = e.message.stopReason;
    if (stop === 'aborted') {
      sink({ t: 'notice', v: 'stopped' });
      return;
    }
    if (e.message.errorMessage || stop === 'error') {
      sink({ t: 'error', v: friendlyError(String(e.message.errorMessage ?? stop)) });
      return;
    }
    // The gateway may answer with a different upstream model than the id we asked for; say so instead of implying
    // the dropdown's label is what produced the text.
    const served = typeof e.message.responseModel === 'string' ? e.message.responseModel : null;
    if (served && rt) {
      const key = served + '|' + rt.model.id;
      if (served !== rt.model.id && key !== servedNoted) {
        servedNoted = key;
        sink({ t: 'served', v: served });
      }
    }
    sink({ t: 'assistant_done', text: textOf(e.message), usage: e.message.usage });
  }
}

function textOf(message: any): string {
  const parts = Array.isArray(message?.content) ? message.content : [];
  return parts.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('');
}

function previewOf(result: any): string {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n');
  const structured = result?.structuredContent;
  const body = text || (structured ? JSON.stringify(structured) : '') || '';
  return body.length > 4000 ? body.slice(0, 4000) + '\n…' : body;
}

function friendlyError(raw: string): string {
  if (/unauthor|invalid or expired token|401/i.test(raw)) {
    return 'Not signed in yet. Press "Sign in with GitHub" in the FreePi bar above the composer, then send your message again.';
  }
  if (/ads_required|403/i.test(raw)) {
    return 'The FreePi bar has to be on screen for a model call. Bring this window to the front, make sure the bar is not covered, then send again.';
  }
  return raw;
}

/**
 * `/name args` runs a skill, the way `/skill:name` works in the CLI. The skill's SKILL.md travels in pi's own
 * `<skill …>` block, so the model sees a normal skill invocation; an unknown name is reported rather than sent to
 * the model as prose.
 */
function expandSkill(message: string, emit: Sink): string {
  const match = /^\/([A-Za-z0-9:_-]+)\s*([\s\S]*)$/.exec(message.trim());
  if (!match) return message;
  const skill = findSkill(match[1]);
  if (!skill) {
    emit({ t: 'notice', v: `No skill called "${match[1]}". Type / to see the installed ones.` });
    return message;
  }
  emit({ t: 'notice', v: `skill - ${skill.name}` });
  return skillPrompt(skill, match[2] ?? '');
}

export const isBusy = () => busy;
export const activeSessionId = (): string | null => rt?.session?.sessionId ?? null;

/** Stop the run in flight. The session goes idle; the stream ends with a "stopped" notice. */
export async function abortRun(): Promise<boolean> {
  if (!rt || !busy) return false;
  await rt.session.abort();
  return true;
}

export async function chat(message: string, emit: Sink): Promise<void> {
  if (busy) {
    emit({ t: 'error', v: 'The agent is still working on the previous message.' });
    emit({ t: 'done' });
    return;
  }
  busy = true;
  sink = emit;
  liveText = '';
  setApprovalEmitter((e: ApprovalRequest) => emit({ t: 'approval', id: e.id, tool: e.tool, summary: e.summary }));
  try {
    const r = await ensureSession((v) => emit({ t: 'notice', v }));
    await r.session.prompt(expandSkill(message, emit));
  } catch (error: any) {
    emit({ t: 'error', v: friendlyError(String(error?.message ?? error)) });
  } finally {
    denyPending();
    setApprovalEmitter(null);
    sink = null;
    busy = false;
    liveText = '';
    emit({ t: 'done' });
  }
}

/** Thinking level applies to the live session at once and is remembered for the next one. */
export async function setThinking(level: 'off' | 'low' | 'medium' | 'high'): Promise<string> {
  if (rt?.session) rt.session.setThinkingLevel(level);
  return level;
}

export function currentThinking(): string {
  return rt?.session?.thinkingLevel ?? thinkingLevel();
}

export async function currentModel(): Promise<string | null> {
  return rt?.model?.id ?? readSettings().model ?? null;
}

export async function setModel(id: string): Promise<string> {
  const r = await ensureSession();
  const model = r.runtime.getModel('freepi', id);
  if (!model) throw new Error(`Unknown model: ${id}`);
  await r.session.setModel(model);
  r.model = model;
  servedNoted = '';
  writeSettings({ model: id });
  return model.id;
}

/** A compact transcript so a reload (or a session switch) shows what happened. Text only. */
export async function transcript(): Promise<{ messages: Array<{ role: string; text: string; streaming?: boolean }>; busy: boolean }> {
  const messages: Array<{ role: string; text: string; streaming?: boolean }> = rt?.session ? fromRuntime() : await fromDisk();
  // A reload during a turn gets the answer so far; the panel polls until the turn ends.
  if (busy && liveText.trim()) messages.push({ role: 'assistant', text: liveText.slice(0, 20000), streaming: true });
  return { messages, busy };
}

function fromRuntime(): Array<{ role: string; text: string }> {
  const messages: any[] = rt?.session?.messages ?? [];
  return messages
    .filter((m) => m?.role === 'user' || m?.role === 'assistant')
    .map((m) => ({ role: m.role, text: textOf(m).slice(0, 20000) }))
    .filter((m) => m.text.length > 0);
}

/**
 * Read the newest session file for this workspace straight off disk.
 *
 * Without this, a page load before any turn in *this server process* got an empty transcript — which is what made the
 * conversation look like it vanished after a restart — and building the runtime just to read history costs ~65 MB.
 */
async function fromDisk(): Promise<Array<{ role: string; text: string }>> {
  const file = await newestSessionFile();
  if (!file) return [];
  try {
    const raw = await fs.promises.readFile(file, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    const out: Array<{ role: string; text: string }> = [];
    for (const line of lines) {
      let record: any;
      try {
        record = JSON.parse(line);
      } catch {
        continue; // a half-written last line is normal while a turn is running
      }
      if (record?.type !== 'message') continue;
      const message = record.message;
      if (message?.role !== 'user' && message?.role !== 'assistant') continue;
      const text = textOf(message).trim();
      if (text) out.push({ role: message.role, text: text.slice(0, 20000) });
    }
    return out.slice(-400);
  } catch {
    return [];
  }
}

/** Newest session file whose header says it belongs to this workspace. */
async function newestSessionFile(): Promise<string | null> {
  const found: Array<{ file: string; mtime: number }> = [];

  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 2) await walk(abs, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          const stat = await fs.promises.stat(abs);
          found.push({ file: abs, mtime: stat.mtimeMs });
        } catch {
          /* raced with a delete */
        }
      }
    }
  };

  await walk(SESSIONS_DIR, 0);
  if (!found.length) return null;
  found.sort((a, b) => b.mtime - a.mtime);

  const workspace = root();
  for (const candidate of found.slice(0, 20)) {
    try {
      const handle = await fs.promises.open(candidate.file, 'r');
      const buffer = Buffer.alloc(2048);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      await handle.close();
      const firstLine = buffer.subarray(0, bytesRead).toString('utf8').split('\n')[0];
      const header = JSON.parse(firstLine);
      if (!header?.cwd || path.resolve(String(header.cwd)) === path.resolve(workspace)) return candidate.file;
    } catch {
      /* unreadable or still being written */
    }
  }
  return null;
}

export async function listSessions(): Promise<SessionSummary[]> {
  const sdk = await loadSdk();
  const active = activeSessionId();
  const infos: any[] = await sdk.SessionManager.list(root(), SESSIONS_DIR);
  const rows: SessionSummary[] = infos.map((info) => ({
    id: String(info.id),
    name: info.name ? String(info.name) : null,
    preview: String(info.firstMessage ?? '').replace(/\s+/g, ' ').slice(0, 120),
    messages: Number(info.messageCount ?? 0),
    modified: new Date(info.modified).toISOString(),
    created: new Date(info.created).toISOString(),
    active: String(info.id) === active,
  }));

  // An untouched session lives only in memory until its first message, but it is the one you are sitting in:
  // show it at the top rather than pretending the app is on an older conversation.
  if (rt?.session && active && !rows.some((r) => r.id === active)) {
    const messages: any[] = rt.session.messages ?? [];
    const firstUser = messages.find((m) => m?.role === 'user');
    rows.unshift({
      id: active,
      name: rt.session.sessionName ?? null,
      preview: firstUser ? textOf(firstUser).replace(/\s+/g, ' ').slice(0, 120) : '',
      messages: messages.length,
      modified: new Date().toISOString(),
      created: new Date().toISOString(),
      active: true,
    });
  }

  // Before the first prompt there is no live session, but the next message will continue the most recent one:
  // mark that one so the list never looks like nothing is current.
  if (!rows.some((r) => r.active) && rows.length) {
    rows.sort((a, b) => b.modified.localeCompare(a.modified));
    rows[0].active = true;
  }

  return rows.sort((a, b) => Number(b.active) - Number(a.active) || b.modified.localeCompare(a.modified));
}

export async function newSession(): Promise<string> {
  const s = await swap((sdk) => sdk.SessionManager.create(root(), SESSIONS_DIR));
  return s.session.sessionId;
}

export async function openSession(id: string): Promise<string> {
  const sdk = await loadSdk();
  const file = sdk.SessionManager.findById(root(), id, SESSIONS_DIR);
  if (!file) throw new Error('Session not found in this workspace');
  const s = await swap((sdk2) => sdk2.SessionManager.open(file, SESSIONS_DIR));
  return s.session.sessionId;
}

export async function renameSession(id: string, name: string): Promise<string> {
  const clean = name.trim().slice(0, 80);
  if (!clean) throw new Error('A session name cannot be empty');
  if (rt && rt.session?.sessionId === id) {
    rt.manager.appendSessionInfo(clean);
    return clean;
  }
  const sdk = await loadSdk();
  const file = sdk.SessionManager.findById(root(), id, SESSIONS_DIR);
  if (!file) throw new Error('Session not found in this workspace');
  const manager = sdk.SessionManager.open(file, SESSIONS_DIR);
  manager.appendSessionInfo(clean);
  manager.close?.();
  return clean;
}

/** Duplicate a session's history into a new one and switch to it. */
export async function forkSession(id?: string): Promise<string> {
  const sdk = await loadSdk();
  // Before the first prompt there is no live session; fork the newest one instead of refusing.
  let sourceId = id ?? activeSessionId();
  if (!sourceId) sourceId = (await listSessions())[0]?.id ?? null;
  if (!sourceId) throw new Error('There is no session to fork yet');
  const file = sdk.SessionManager.findById(root(), sourceId, SESSIONS_DIR);
  if (!file) throw new Error('That session has no file on disk yet — send a message first');
  const s = await swap((sdk2) => sdk2.SessionManager.forkFrom(file, root(), SESSIONS_DIR));
  s.manager.appendSessionInfo('Fork of ' + path.basename(file, '.jsonl').slice(-8));
  return s.session.sessionId;
}

/** Delete a session file. The live session is refused so the app is never left without its conversation. */
export async function deleteSession(id: string): Promise<void> {
  if (busy) throw new Error('Stop the current run before deleting sessions');
  if (rt && rt.session?.sessionId === id) throw new Error('That session is active — switch to another one first');
  const sdk = await loadSdk();
  const file = sdk.SessionManager.findById(root(), id, SESSIONS_DIR);
  if (!file) throw new Error('Session not found in this workspace');
  fs.unlinkSync(file);
}

export async function disposeAgent(): Promise<void> {
  if (!rt) return;
  try {
    rt.unsubscribe();
    rt.session.dispose();
  } catch {
    /* shutting down anyway */
  }
  rt = null;
  runtimeCache = null;
  sdkCache = null;
}

export const agentIdentity = { client: CLIENT, version: VERSION };
