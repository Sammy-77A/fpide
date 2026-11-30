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

type Tab = { path: string; content: string; saved: string; binary: boolean };

const isDirty = (t: Tab) => t.content !== t.saved;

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
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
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
    setActive(path);
    if (tabs.some((t) => t.path === path)) return;
    try {
      const f = await getFile(path);
      setTabs((list) => [...list, { path: f.path, content: f.content, saved: f.content, binary: f.binary }]);
    } catch (e: any) {
      setTabs((list) => [...list, { path, content: `Could not open: ${e?.message ?? e}`, saved: `Could not open: ${e?.message ?? e}`, binary: false }]);
    }
  }, [tabs]);

  const closeTab = useCallback((path: string) => {
    setTabs((list) => {
      const tab = list.find((t) => t.path === path);
      if (tab && isDirty(tab) && !window.confirm(`${path} has unsaved changes.\n\nClose it anyway?`)) return list;
      const next = list.filter((t) => t.path !== path);
      setActive((current) => {
        if (current !== path) return current;
        const index = list.findIndex((t) => t.path === path);
        return next[index]?.path ?? next[index - 1]?.path ?? null;
      });
      return next;
    });
  }, []);

  const activeTab = useMemo(() => tabs.find((t) => t.path === active) ?? null, [tabs, active]);

  const save = useCallback(
    async (content: string) => {
      if (!activeTab) return;
      await putFile(activeTab.path, content);
      setTabs((list) => list.map((t) => (t.path === activeTab.path ? { ...t, content, saved: content } : t)));
      setRefreshKey((k) => k + 1);
      toast('Saved ' + activeTab.path);
    },
    [activeTab],
  );

  /** Keep a typed draft in the tab, so switching tabs never loses an unsaved buffer. */
  const draft = useCallback((path: string, content: string) => {
    setTabs((list) => list.map((t) => (t.path === path ? { ...t, content } : t)));
  }, []);

  const renamed = useCallback((from: string, to: string, dir: boolean) => {
    const moved = (p: string) => {
      if (!dir) return p === from ? to : p;
      if (p === from) return to;
      return p.startsWith(from + '/') ? to + p.slice(from.length) : p;
    };
    setTabs((list) => list.map((t) => ({ ...t, path: moved(t.path) })));
    setActive((current) => (current ? moved(current) : current));
    setRefreshKey((k) => k + 1);
  }, []);

  const deleted = useCallback((path: string, dir: boolean) => {
    setTabs((list) => list.filter((t) => !(t.path === path || (dir && t.path.startsWith(path + '/')))));
    setActive((current) => (current && (current === path || (dir && current.startsWith(path + '/'))) ? null : current));
    setRefreshKey((k) => k + 1);
  }, []);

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
      setTabs([]);
      setActive(null);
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
      setTabs([]);
      setActive(null);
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
      setTabs([]);
      setActive(null);
      setPanelEpoch((k) => k + 1);
      setSessionsKey((k) => k + 1);
      toast('Resumed session');
    } catch (e: any) {
      toast('Could not resume: ' + String(e?.message ?? e), 'err');
    }
  }, []);

  const forked = useCallback(() => {
    setTabs([]);
    setActive(null);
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
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (key === 'b') {
        if (typing) return;
        e.preventDefault();
        toggleTree();
        return;
      }
      // Ctrl+W closes the current tab; Ctrl+Tab / Ctrl+Shift+Tab walk the strip.
      if ((key === 'w' || key === 'tab') && tabs.length) {
        e.preventDefault();
        if (key === 'w' && active) {
          closeTab(active);
          return;
        }
        const index = tabs.findIndex((t) => t.path === active);
        const step = e.shiftKey ? -1 : 1;
        const next = tabs[(index + step + tabs.length) % tabs.length];
        if (next) setActive(next.path);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleTree, tabs, active, closeTab]);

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
            <Tree root={env.root} onOpen={open} activePath={active} refreshKey={refreshKey} onRenamed={renamed} onDeleted={deleted} />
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
          {tabs.length > 0 && <TabStrip tabs={tabs} active={active} onPick={setActive} onClose={closeTab} />}
          {activeTab ? (
            <Editor
              key={activeTab.path}
              path={activeTab.path}
              content={activeTab.content}
              savedContent={activeTab.saved}
              binary={activeTab.binary}
              onSave={save}
              onChange={(content) => draft(activeTab.path, content)}
            />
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
      <ToastHost />
    </div>
  );
}

/** Open files, one tab each. The dot means unsaved changes. */
function TabStrip({ tabs, active, onPick, onClose }: { tabs: Tab[]; active: string | null; onPick: (p: string) => void; onClose: (p: string) => void }) {
  const strip = useRef<HTMLDivElement>(null);

  // Keep the active tab in view when it is opened from the keyboard or the tree.
  useEffect(() => {
    const el = strip.current?.querySelector('.tab.active') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

  return (
    <div class="tabs" ref={strip}>
      {tabs.map((t) => (
        <div
          key={t.path}
          class={'tab' + (t.path === active ? ' active' : '') + (isDirty(t) ? ' dirty' : '')}
          title={t.path}
          onClick={() => onPick(t.path)}
          onAuxClick={(e) => {
            if ((e as unknown as MouseEvent).button === 1) onClose(t.path);
          }}
        >
          {isDirty(t) && <span class="dot" aria-label="unsaved">●</span>}
          <span class="tab-name">{nameOf(t.path)}</span>
          <button
            class="tab-x"
            title={'Close ' + t.path}
            onClick={(e) => {
              e.stopPropagation();
              onClose(t.path);
            }}
          >
            ×
          </button>
        </div>
      ))}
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
