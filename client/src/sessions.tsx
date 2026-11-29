import { useEffect, useRef, useState } from 'preact/hooks';
import { deleteSession, forkSession, getSessions, renameSession, type SessionSummary } from './api';
import { toast } from './toast';

const ago = (iso: string): string => {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d}d ago`;
};

type Props = {
  refreshKey: number;
  onNew: () => void;
  onResume: (id: string) => void;
  onForked: () => void;
  busy?: boolean;
  onChanged: () => void;
};

export function Sessions({ refreshKey, onNew, onResume, onForked, busy, onChanged }: Props) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    getSessions()
      .then((r) => {
        if (!alive) return;
        setSessions(r.sessions);
        setError(null);
      })
      .catch((e) => alive && setError(String(e?.message ?? e)));
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const skipBlur = useRef(false);

  const fork = async (s: SessionSummary) => {
    try {
      await forkSession(s.id);
      toast('Forked “' + (s.name ?? (s.preview || 'session')) + '”');
      onChanged();
      onForked();
    } catch (e: any) {
      toast('Fork failed: ' + String(e?.message ?? e), 'err');
    }
  };

  const remove = async (s: SessionSummary) => {
    if (confirmDelete !== s.id) {
      setConfirmDelete(s.id);
      setTimeout(() => setConfirmDelete((cur) => (cur === s.id ? null : cur)), 3500);
      return;
    }
    setConfirmDelete(null);
    try {
      await deleteSession(s.id);
      toast('Session deleted');
      onChanged();
    } catch (e: any) {
      toast('Delete failed: ' + String(e?.message ?? e), 'err');
    }
  };

  const beginRename = (s: SessionSummary) => {
    setEditing(s.id);
    setDraft(s.name ?? (s.preview || 'New session').slice(0, 60));
    skipBlur.current = false;
  };

  const commit = async (s: SessionSummary) => {
    if (skipBlur.current) {
      skipBlur.current = false;
      return;
    }
    const name = draft.trim();
    setEditing(null);
    if (!name || name === (s.name ?? '')) return;
    try {
      await renameSession(s.id, name);
      setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, name } : x)));
      toast('Renamed to “' + name + '”');
      onChanged();
    } catch (e: any) {
      toast('Rename failed: ' + String(e?.message ?? e), 'err');
    }
  };

  return (
    <div class="sessions">
      <div class="sessions-head">
        <span class="sessions-title">sessions</span>
        <span class="sessions-count">{sessions.length}</span>
        <button class="btn ghost new-session" title={busy ? 'Stop the run first' : 'Start a new session'} onClick={onNew} disabled={busy}>
          + new
        </button>
      </div>
      <div class="sessions-body">
        {error && <div class="sess-err">{error}</div>}
        {!sessions.length && !error && <div class="sess-empty">No past sessions in this folder yet.</div>}
        {sessions.map((s) => {
          const label = s.name ?? (s.preview || 'New session');
          return (
            <div
              key={s.id}
              class={'sess' + (s.active ? ' active' : '')}
              title={s.name ? s.preview : label}
              onDblClick={() => beginRename(s)}
            >
              <div class="sess-row">
                {editing === s.id ? (
                  <input
                    ref={input}
                    class="sess-input"
                    value={draft}
                    onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        (e.currentTarget as HTMLInputElement).blur();
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        skipBlur.current = true;
                        setEditing(null);
                      }
                    }}
                    onBlur={() => commit(s)}
                  />
                ) : (
                  <span class="sess-name" onClick={() => !s.active && onResume(s.id)}>
                    {label}
                  </span>
                )}
                {s.active && <span class="sess-badge">active</span>}
                {editing !== s.id && (
                  <span class="sess-actions">
                    <button
                      class="sess-edit"
                      title="Rename"
                      onClick={(e) => {
                        e.stopPropagation();
                        beginRename(s);
                      }}
                    >
                      ✎
                    </button>
                    <button class="sess-edit" title="Fork this session" onClick={(e) => { e.stopPropagation(); fork(s); }}>
                      ⑂
                    </button>
                    <button
                      class={'sess-edit del' + (confirmDelete === s.id ? ' armed' : '')}
                      title={confirmDelete === s.id ? 'Click again to delete' : 'Delete session'}
                      onClick={(e) => {
                        e.stopPropagation();
                        remove(s);
                      }}
                    >
                      {confirmDelete === s.id ? '✕?' : '✕'}
                    </button>
                  </span>
                )}
              </div>
              <div class="sess-meta">
                {ago(s.modified)} · {s.messages} msg{s.messages === 1 ? '' : 's'}
                {s.name && s.preview ? <span class="sess-preview"> · {s.preview.slice(0, 46)}</span> : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
