import { useEffect, useRef, useState } from 'preact/hooks';
import { abortChat, decideApproval, getTranscript, streamChat, type ChatEvent, type Skill } from './api';
import { SlashMenu, slashState } from './slash';
import { Markdown } from './markdown';
import { Working } from './working';
import { toast } from './toast';

export type Item =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; streaming: boolean }
  | { kind: 'tool'; id: string; name: string; args: unknown; preview?: string; ok?: boolean; ms?: number; diff?: string; patch?: string }
  | { kind: 'notice'; text: string }
  | { kind: 'approval'; id: string; tool: string; summary: string; state: 'pending' | 'allowed' | 'denied' }
  | { kind: 'error'; text: string; retry?: string };

const argLine = (args: unknown): string => {
  const a = args as any;
  if (!a || typeof a !== 'object') return '';
  const cmd = a.command ?? a.path ?? a.file_path ?? a.pattern ?? a.query;
  return typeof cmd === 'string' ? cmd : JSON.stringify(a).slice(0, 160);
};

/** Renders a diff in the shapes pi produces: its display diff (`-12 old`) or a unified patch. */
function DiffView({ diff, patch, added }: { diff?: string; patch?: string; added?: string }) {
  const lines = (() => {
    if (diff) {
      return diff.split('\n').map((line) => {
        const mark = line[0] === '+' || line[0] === '-' ? line[0] : ' ';
        return { mark, text: line.slice(1) };
      });
    }
    if (patch) {
      return patch
        .split('\n')
        .filter((l) => !l.startsWith('@@') && l !== '---' && l !== '+++')
        .map((line) => {
          const mark = line[0] === '+' ? '+' : line[0] === '-' ? '-' : ' ';
          return { mark, text: line.slice(1) };
        });
    }
    const body = (added ?? '').split('\n');
    const capped = body.length > 300 ? [...body.slice(0, 300), `… ${body.length - 300} more lines`] : body;
    return capped.map((text) => ({ mark: '+', text }));
  })();

  return (
    <pre class="diff">
      {lines.map((l, i) => (
        <div key={i} class={'dl' + (l.mark === '+' ? ' add' : l.mark === '-' ? ' del' : ' ctx')}>
          <span class="dm">{l.mark === ' ' ? ' ' : l.mark}</span>
          <span class="dt">{l.text}</span>
        </div>
      ))}
    </pre>
  );
}

type Props = { barHeight: number; bar: preact.ComponentChildren; modelLabel: string; skills: Skill[] };

export function Panel({ barHeight, bar, modelLabel, skills }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [openTools, setOpenTools] = useState<Record<string, boolean>>({});
  const [slashIndex, setSlashIndex] = useState(0);
  const [served, setServed] = useState<string | null>(null);
  const [phase, setPhase] = useState<{ label: string; since: number } | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!phase) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [phase]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stopRead = useRef<(() => void) | null>(null);
  const lastSent = useRef<string>('');

  const slash = slashState(input, skills, slashIndex);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    /**
     * Show what the session already contains. If a turn is running (started before this page loaded, or by another
     * tab) keep asking, so the answer appears instead of a frozen half-answer.
     */
    const load = async (adopt: boolean) => {
      const r = await getTranscript().catch(() => null);
      if (!alive || !r) return;
      if ((adopt || !r.busy) && r.messages.length) {
        setItems(
          r.messages.map((m) =>
            m.role === 'user'
              ? { kind: 'user', text: m.text }
              : { kind: 'assistant', text: m.text, streaming: Boolean((m as { streaming?: boolean }).streaming) },
          ),
        );
      }
      if (r.busy && !stopRead.current) {
        setBusy(true);
        // A turn that is already running looks the same as one this page started, so keep the status line honest.
        setPhase((current) => current ?? { label: 'Writing', since: Date.now() });
        timer = setTimeout(() => load(false), 1200);
      } else if (!r.busy) {
        setBusy(false);
        setPhase(null);
      }
    };

    void load(true);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items]);

  const apply = (e: ChatEvent) => {
    if (e.t === 'text') {
      setPhase((p) => (p && p.label === 'Writing' ? p : { label: 'Writing', since: p?.since ?? Date.now() }));
      setItems((prev) => {
        const next = [...prev];
        // Fill the placeholder created on send, even if notices landed after it.
        const placeholder = next.findIndex((it) => it.kind === 'assistant' && it.streaming && it.text === '');
        if (placeholder >= 0) {
          const it = next[placeholder] as Extract<Item, { kind: 'assistant' }>;
          next[placeholder] = { ...it, text: e.v };
          return next;
        }
        const last = next[next.length - 1];
        if (last?.kind === 'assistant' && last.streaming) next[next.length - 1] = { ...last, text: last.text + e.v };
        else {
          // Notices can land mid-stream; keep appending to the assistant turn that is still open.
          const open = next.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === 'assistant' && it.streaming).pop();
          if (open) {
            const it = open.it as Extract<Item, { kind: 'assistant' }>;
            next[open.i] = { ...it, text: it.text + e.v };
          } else next.push({ kind: 'assistant', text: e.v, streaming: true });
        }
        return next;
      });
      return;
    }
    if (e.t === 'tool') {
      setPhase({ label: 'Running ' + e.name, since: Date.now() });
      setItems((prev) => [...prev, { kind: 'tool', id: e.id, name: e.name, args: e.args }]);
      // A file change is worth showing straight away; shell noise is not.
      if (e.name === 'edit' || e.name === 'write') setOpenTools((p) => ({ ...p, [e.id]: true }));
      return;
    }
    if (e.t === 'tool_end') {
      setPhase((p) => (p ? { label: 'Thinking', since: p.since } : p));
      setItems((prev) =>
        prev.map((it) =>
          it.kind === 'tool' && it.id === e.id ? { ...it, preview: e.preview, ok: e.ok, ms: e.ms, diff: e.diff, patch: e.patch } : it,
        ),
      );
      return;
    }
    if (e.t === 'assistant_done') {
      setPhase(null);
      setItems((prev) =>
        prev
          .map((it) => (it.kind === 'assistant' ? { ...it, streaming: false } : it))
          .filter((it) => !(it.kind === 'assistant' && it.text === '')),
      );
      return;
    }
    if (e.t === 'served') {
      setServed(e.v);
      setItems((prev) => [...prev, { kind: 'notice', text: 'gateway served this reply from ' + e.v }]);
      return;
    }
    if (e.t === 'approval') {
      setItems((prev) => [...prev, { kind: 'approval', id: e.id, tool: e.tool, summary: e.summary, state: 'pending' }]);
      return;
    }
    if (e.t === 'notice') {
      setItems((prev) => {
        if (prev.some((it) => it.kind === 'notice' && it.text.startsWith('stopped'))) return prev;
        const item: Item = { kind: 'notice', text: e.v };
        const open = prev.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === 'assistant' && it.streaming).pop();
        // Setup notices belong above the answer; the "stopped" marker belongs after it.
        if (open && !e.v.startsWith('stopped')) {
          const next = [...prev];
          next.splice(open.i, 0, item);
          return next;
        }
        return [...prev, item];
      });
      return;
    }
    if (e.t === 'error') {
      setPhase(null);
      setItems((prev) =>
        prev
          .map((it) => (it.kind === 'assistant' ? { ...it, streaming: false } : it))
          .filter((it) => !(it.kind === 'assistant' && it.text === ''))
          .concat({ kind: 'error', text: e.v, retry: e.network ? lastSent.current : undefined }),
      );
      setBusy(false);
      return;
    }
    if (e.t === 'done') {
      setPhase(null);
      setBusy(false);
      stopRead.current = null;
      setItems((prev) =>
        prev
          .map((it) => (it.kind === 'assistant' ? { ...it, streaming: false } : it))
          .filter((it) => !(it.kind === 'assistant' && it.text === '')),
      );
    }
  };

  const answer = async (id: string, allow: boolean) => {
    setItems((prev) => prev.map((it) => (it.kind === 'approval' && it.id === id ? { ...it, state: allow ? 'allowed' : 'denied' } : it)));
    try {
      await decideApproval(id, allow);
      toast(allow ? 'Allowed' : 'Denied', allow ? 'ok' : 'info');
    } catch (e: any) {
      toast('Could not send the decision: ' + String(e?.message ?? e), 'err');
    }
  };

  const pickSkill = (skill: Skill) => {
    setInput('/' + skill.name + ' ');
    setSlashIndex(0);
    toast('Skill activated: /' + skill.name);
    inputRef.current?.focus();
  };

  const send = () => {
    const text = input.trim();
    if (!text || busy) return;
    const head = /^\/([A-Za-z0-9:_-]+)/.exec(text);
    if (head) toast('Running /' + head[1], 'info');
    setItems((prev) => [...prev, { kind: 'user', text }, { kind: 'assistant', text: '', streaming: true }]);
    lastSent.current = text;
    setInput('');
    setBusy(true);
    setPhase({ label: 'Thinking', since: Date.now() });
    setNow(Date.now());
    stopRead.current = streamChat(text, apply);
  };

  const stop = async () => {
    // Ask the server to abort the run and keep reading: its stream ends with a "stopped" notice,
    // which is the honest marker that the agent really stopped rather than just our reader giving up.
    try {
      await abortChat();
    } catch {
      stopRead.current?.();
      stopRead.current = null;
    }
    setItems((prev) => prev.map((it) => (it.kind === 'assistant' ? { ...it, streaming: false } : it)));
    setPhase(null);
    setBusy(false);
  };

  return (
    <div class="panel">
      <div class="panel-head">
        <span class="panel-title">agent</span>
        <span class="model" title={served ? "last reply was served by " + served : undefined}>
          {modelLabel}
          {served ? <span class="served"> · served by {served}</span> : null}
        </span>
      </div>
      <div class="transcript" ref={listRef}>
        {items.length === 0 && (
          <div class="hint">
            <p>Ask for something: “what does this repo do?”, “add a test for X”, “fix the bug in …”.</p>
            <p class="dim">Type <b>/</b> for a skill. The agent runs tools in the workspace folder.</p>
          </div>
        )}
        {items.map((it, i) => {
          if (it.kind === 'user') return <div key={i} class="msg user">{it.text}</div>;
          if (it.kind === 'assistant')
            return (
              <div key={i} class={'msg assistant' + (it.streaming ? ' streaming' : '')}>
                {it.text ? <Markdown text={it.text} streaming={it.streaming} /> : it.streaming ? '…' : ''}
              </div>
            );
          if (it.kind === 'approval')
            return (
              <div key={i} class={'approval ' + it.state}>
                <div class="approval-head">
                  <span class="approval-tool">{it.tool}</span>
                  <span class="approval-q">wants to run</span>
                </div>
                <div class="approval-cmd">{it.summary}</div>
                {it.state === 'pending' ? (
                  <div class="approval-actions">
                    <button class="btn allow" onClick={() => answer(it.id, true)}>Allow</button>
                    <button class="btn deny" onClick={() => answer(it.id, false)}>Deny</button>
                  </div>
                ) : (
                  <div class="approval-state">{it.state === 'allowed' ? 'allowed' : 'denied'}</div>
                )}
              </div>
            );
          if (it.kind === 'notice') return <div key={i} class="msg notice">{it.text}</div>;
          if (it.kind === 'error')
            return (
              <div key={i} class="msg error">
                {it.text}
                {it.retry ? (
                  <button
                    class="btn retry"
                    onClick={() => {
                      setItems((prev) => prev.filter((x) => x !== it));
                      setInput(it.retry!);
                      setTimeout(() => send(), 0);
                    }}
                  >
                    Retry
                  </button>
                ) : null}
              </div>
            );

          const open = openTools[it.id] ?? false;
          const changed = it.name === 'edit' || it.name === 'write';
          const written = changed && !it.diff && !it.patch ? String((it.args as any)?.content ?? '') : undefined;
          return (
            <div key={i} class={'tool' + (it.ok === false ? ' failed' : '') + (changed ? ' changed' : '')}>
              <div class="tool-head" onClick={() => setOpenTools((p) => ({ ...p, [it.id]: !open }))}>
                <span class="tool-name">{it.name}</span>
                <span class="tool-arg">{argLine(it.args)}</span>
                {changed && <span class="tool-badge">diff</span>}
                <span class="tool-meta">
                  {it.preview === undefined ? 'running…' : it.ok === false ? 'failed' : 'done'}
                  {it.ms ? ` ${Math.round(it.ms)}ms` : ''}
                </span>
              </div>
              {open && (it.diff || it.patch || written !== undefined ? (
                <DiffView diff={it.diff} patch={it.patch} added={written} />
              ) : it.preview ? (
                <pre class="tool-out">{it.preview}</pre>
              ) : null)}
            </div>
          );
        })}
      </div>
      {phase && <Working label={phase.label} since={phase.since} now={now} onStop={stop} />}
      <div class="bar-slot" style={{ height: barHeight + 'px' }}>{bar}</div>
      <div class="composer-wrap">
        {slash.open && <SlashMenu items={slash.items} index={slash.index} query={slash.query} onPick={pickSkill} onHover={setSlashIndex} />}
        <div class="composer">
          <textarea
            ref={inputRef}
            value={input}
            rows={3}
            placeholder={busy ? 'working… (Stop to interrupt)' : 'Message the agent  (Enter to send, / for skills)'}
            disabled={busy}
            onInput={(e) => {
              setInput((e.target as HTMLTextAreaElement).value);
              setSlashIndex(0);
            }}
            onKeyDown={(e) => {
              if (slash.open && slash.items.length) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSlashIndex((i) => Math.min(i + 1, slash.items.length - 1));
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashIndex((i) => Math.max(i - 1, 0));
                  return;
                }
                if (e.key === 'Tab' || e.key === 'Enter') {
                  e.preventDefault();
                  pickSkill(slash.items[slash.index]);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setInput('');
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy ? (
            <button class="btn send stop" onClick={stop} title="Stop the run">
              Stop
            </button>
          ) : (
            <button class="btn send" disabled={!input.trim()} onClick={send}>
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
