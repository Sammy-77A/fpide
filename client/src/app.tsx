import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  chooseModel,
  getEnv,
  getFile,
  getSkills,
  pickWorkspace,
  putFile,
  resumeSession,
  startNewSession,
  type Env,
  type Skill,
} from './api';
import { Tree } from './tree';
import { Editor, EmptyEditor } from './editor';
import { Panel } from './panel';
import { FreePiBar } from './bar';
import { AccountChip } from './account';
import { SettingsMenu } from './settings';
import { Sessions } from './sessions';
import { ToastHost, toast } from './toast';

type OpenFile = { path: string; content: string; binary: boolean };

const DEFAULT_TREE = 240;
const DEFAULT_PANEL = 584;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

const storedNumber = (key: string, fallback: number) => {
  const raw = Number(localStorage.getItem(key));
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
};

export function App() {
  const [env, setEnv] = useState<Env | null>(null);
  const [envError, setEnvError] = useState<string | null>(null);
  const [file, setFile] = useState<OpenFile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [barHeight, setBarHeight] = useState(96);
  const [refreshKey, setRefreshKey] = useState(0);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [panelEpoch, setPanelEpoch] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [sessionsKey, setSessionsKey] = useState(0);
  const [treeOpen, setTreeOpen] = useState(() => localStorage.getItem('fpide.treeOpen') !== '0');
  const [treeW, setTreeW] = useState(() => storedNumber('fpide.treeW', DEFAULT_TREE));
  const [panelW, setPanelW] = useState(() => storedNumber('fpide.panelW', DEFAULT_PANEL));

  useEffect(() => localStorage.setItem('fpide.treeOpen', treeOpen ? '1' : '0'), [treeOpen]);
  useEffect(() => localStorage.setItem('fpide.treeW', String(treeW)), [treeW]);
  useEffect(() => localStorage.setItem('fpide.panelW', String(panelW)), [panelW]);

  useEffect(() => {
    getEnv()
      .then(setEnv)
      .catch((e) => setEnvError(String(e.message ?? e)));
  }, []);

  useEffect(() => {
    if (!env) return;
    getSkills(true)
      .then((r) => setSkills(r.skills))
      .catch(() => setSkills([]));
  }, [env?.root]);

  const open = useCallback(async (path: string) => {
    try {
      const f = await getFile(path);
      setFile({ path: f.path, content: f.content, binary: f.binary });
    } catch (e: any) {
      setFile({ path, content: `Could not open: ${e?.message ?? e}`, binary: false });
    }
  }, []);

  const save = useCallback(
    async (content: string) => {
      if (!file) return;
      await putFile(file.path, content);
      setRefreshKey((k) => k + 1);
      toast('Saved ' + file.path);
    },
    [file],
  );

  const pickModel = useCallback(
    async (id: string) => {
      const name = env?.models.find((m) => m.id === id)?.name ?? id;
      try {
        const r = await chooseModel(id);
        setEnv((e) => (e ? { ...e, currentModel: r.model } : e));
        toast('Now using ' + name);
      } catch (e: any) {
        toast('Model switch failed: ' + String(e?.message ?? e), 'err');
      }
    },
    [env],
  );

  const switchWorkspace = useCallback(async () => {
    if (switching) return;
    setSwitching(true);
    toast('Choose a folder in the dialog…', 'info');
    try {
      const r = await pickWorkspace();
      if (r.cancelled || !r.root) {
        toast('Workspace unchanged', 'info');
        return;
      }
      setEnv((e) => (e ? { ...e, root: r.root! } : e));
      setFile(null);
      setDirty(false);
      setRefreshKey((k) => k + 1);
      setPanelEpoch((k) => k + 1);
      setSessionsKey((k) => k + 1);
      toast('Workspace: ' + r.root);
    } catch (e: any) {
      toast('Could not switch workspace: ' + String(e?.message ?? e), 'err');
    } finally {
      setSwitching(false);
    }
  }, [switching]);

  const newSession = useCallback(async () => {
    try {
      await startNewSession();
      setFile(null);
      setDirty(false);
      setPanelEpoch((k) => k + 1);
      setSessionsKey((k) => k + 1);
      toast('New session started');
    } catch (e: any) {
      toast('Could not start a session: ' + String(e?.message ?? e), 'err');
    }
  }, []);

  const resume = useCallback(async (id: string) => {
    try {
      await resumeSession(id);
      setFile(null);
      setDirty(false);
      setPanelEpoch((k) => k + 1);
      setSessionsKey((k) => k + 1);
      toast('Resumed session');
    } catch (e: any) {
      toast('Could not resume: ' + String(e?.message ?? e), 'err');
    }
  }, []);

  const forked = useCallback(() => {
    setFile(null);
    setPanelEpoch((k) => k + 1);
    setSessionsKey((k) => k + 1);
  }, []);

  const resizeTree = useCallback((dx: number) => {
    setTreeW((w) => {
      const next = clamp(w + dx, 0, 480);
      if (next < 120) {
        setTreeOpen(false);
        return DEFAULT_TREE;
      }
      setTreeOpen(true);
      return next;
    });
  }, []);

  const resizePanel = useCallback((dx: number) => {
    setPanelW((w) => clamp(w - dx, 320, 960));
  }, []);

  const toggleTree = useCallback(() => {
    setTreeOpen((open) => {
      toast(open ? 'File tree hidden' : 'File tree shown', 'info');
      return !open;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        e.preventDefault();
        toggleTree();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleTree]);

  const modelLabel = useMemo(() => {
    if (!env) return '';
    const id = env.currentModel ?? env.defaultModel;
    return env.models.find((m) => m.id === id)?.name ?? id;
  }, [env]);

  if (envError) {
    return (
      <div class="fatal">
        <h2>Can't reach the fpide server</h2>
        <p>{envError}</p>
        <p class="dim">Start it with: npm run serve</p>
      </div>
    );
  }
  if (!env) return <div class="fatal dim">loading…</div>;

  return (
    <div class="app">
      <header class="top">
        <span class="brand">fpide</span>
        <button
          class={'btn ghost tree-toggle' + (treeOpen ? ' on' : '')}
          onClick={toggleTree}
          title={treeOpen ? 'Hide the file tree (Ctrl+B)' : 'Show the file tree (Ctrl+B)'}
        >
          ☰
        </button>
        <button class="ws-btn" onClick={switchWorkspace} disabled={switching} title="Open another folder in the native dialog">
          <span class="ws-path">{env.root}</span>
          <span class="ws-action">{switching ? '…' : 'Open folder…'}</span>
        </button>
        <span class="spacer" />
        <SettingsMenu onToast={(text, kind) => toast(text, kind ?? 'ok')} />
        <AccountChip onToast={(text, kind) => toast(text, kind ?? 'ok')} />
        <select class="model-select" value={env.currentModel ?? env.defaultModel} onChange={(e) => pickModel((e.target as HTMLSelectElement).value)}>
          {env.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          class="btn ghost"
          onClick={() => {
            setRefreshKey((k) => k + 1);
            getSkills(true)
              .then((r) => setSkills(r.skills))
              .catch(() => undefined);
            toast('Reloaded files and skills', 'info');
          }}
          title="Reload the file tree and skills"
        >
          ⟳
        </button>
      </header>
      {env.catalogError && <div class="banner">Model list came from cache: {env.catalogError}</div>}
      <div class="main" style={{ gridTemplateColumns: treeOpen ? `${treeW}px 5px minmax(0, 1fr) 5px ${panelW}px` : `minmax(0, 1fr) 5px ${panelW}px` }}>
        {treeOpen && (
          <div class="left">
            <Tree root={env.root} onOpen={open} activePath={file?.path ?? null} refreshKey={refreshKey} />
            <Sessions
              refreshKey={sessionsKey + refreshKey}
              onNew={newSession}
              onResume={resume}
              onForked={forked}
              onChanged={() => setSessionsKey((k) => k + 1)}
            />
          </div>
        )}
        {treeOpen && <Splitter onDelta={resizeTree} onReset={() => setTreeW(DEFAULT_TREE)} label="Resize the file tree" />}
        <div class="center">
          {file ? (
            <Editor path={file.path} content={file.content} binary={file.binary} onSave={save} onDirty={setDirty} />
          ) : (
            <EmptyEditor root={env.root} />
          )}
        </div>
        <Splitter onDelta={resizePanel} onReset={() => setPanelW(DEFAULT_PANEL)} label="Resize the agent panel" />
        <Panel
          key={env.root + ':' + panelEpoch}
          barHeight={barHeight}
          modelLabel={modelLabel}
          skills={skills}
          bar={<FreePiBar installId={env.installId} version={env.version} onHeight={setBarHeight} />}
        />
      </div>
      {dirty && <div class="unsaved">unsaved changes</div>}
      <ToastHost />
    </div>
  );
}

/** A 5px column that can be dragged; double-click restores the default width. */
function Splitter({ onDelta, onReset, label }: { onDelta: (dx: number) => void; onReset: () => void; label: string }) {
  const active = useRef(false);
  const startX = useRef(0);
  const lastX = useRef(0);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!active.current) return;
      // Only start dragging after a few pixels, so a plain click still counts as a click and double-click works.
      if (Math.abs(e.clientX - startX.current) <= 3) return;
      document.body.classList.add('resizing');
      const dx = e.clientX - lastX.current;
      lastX.current = e.clientX;
      onDelta(dx);
    };
    const up = () => {
      active.current = false;
      document.body.classList.remove('resizing');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [onDelta]);

  return (
    <div
      class="splitter"
      title={label + ' — drag, double-click to reset'}
      onDblClick={onReset}
      onPointerDown={(e) => {
        active.current = true;
        startX.current = e.clientX;
        lastX.current = e.clientX;
      }}
    />
  );
}
