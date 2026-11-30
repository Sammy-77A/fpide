import { useEffect, useRef, useState } from 'preact/hooks';

type SaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'error';

type Cm = {
  EditorView: any;
  basicSetup: any;
  oneDark: any;
  langFor: (path: string) => any[];
};

let cmPromise: Promise<Cm> | null = null;
/** CodeMirror costs ~30 MB of renderer memory, so it is only fetched the first time a file is opened. */
function loadCm(): Promise<Cm> {
  if (!cmPromise) {
    cmPromise = (async () => {
      const [{ EditorView, basicSetup }, { oneDark }, js, json, md] = await Promise.all([
        import('codemirror'),
        import('@codemirror/theme-one-dark'),
        import('@codemirror/lang-javascript'),
        import('@codemirror/lang-json'),
        import('@codemirror/lang-markdown'),
      ]);
      const langFor = (p: string) => {
        const ext = p.split('.').pop()?.toLowerCase() ?? '';
        if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(ext))
          return [js.javascript({ typescript: ext.startsWith('ts'), jsx: ext.endsWith('x') })];
        if (ext === 'json') return [json.json()];
        if (['md', 'markdown'].includes(ext)) return [md.markdown()];
        return [];
      };
      return { EditorView, basicSetup, oneDark, langFor };
    })();
  }
  return cmPromise;
}

type Props = {
  path: string;
  content: string;
  /** What is on disk; a draft that differs from it is dirty. */
  savedContent: string;
  binary: boolean;
  onSave: (content: string) => Promise<void>;
  /** Called on every edit so the tab keeps the draft and switching tabs never drops it. */
  onChange?: (content: string) => void;
};

export function Editor({ path, content, savedContent, binary, onSave, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<any>(null);
  const [state, setState] = useState<SaveState>('clean');
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(content);
  /** What is on disk. Dirty is decided by comparing against it, so remounting a tab cannot lie about it. */
  const saved = useRef(savedContent);

  // The document belongs to this component; `content` is the buffer it starts from. Rebuilding the view on every
  // keystroke (because the parent stored the draft) would reset the cursor, so this only runs per path.
  useEffect(() => {
    latest.current = content;
    saved.current = savedContent;
    setState(content === savedContent ? 'clean' : 'dirty');
    setError(null);
  }, [path]);

  useEffect(() => {
    if (binary || !host.current) return;
    let disposed = false;
    loadCm()
      .then(({ EditorView, basicSetup, oneDark, langFor }) => {
        sessionStorage.removeItem('fpide.editorReload');
        if (disposed || !host.current) return;
        view.current?.destroy();
        view.current = new EditorView({
          doc: latest.current,
          extensions: [
            basicSetup,
            oneDark,
            ...langFor(path),
            EditorView.updateListener.of((u: any) => {
              if (!u.docChanged) return;
              const text = u.state.doc.toString();
              latest.current = text;
              setState(text === saved.current ? 'clean' : 'dirty');
              onChange?.(text);
            }),
          ],
          parent: host.current,
        });
      })
      .catch((e: any) => {
        const message = String(e?.message ?? e);
        if (/dynamically imported module|Importing a module script failed/i.test(message)) {
          // The page was loaded from an older build and its editor chunk is gone: reload once automatically.
          if (!sessionStorage.getItem('fpide.editorReload')) {
            sessionStorage.setItem('fpide.editorReload', '1');
            location.reload();
            return;
          }
          setError('The editor bundle changed on disk while this page was open (the app was rebuilt). Reload with Ctrl+R.');
          return;
        }
        setError(message);
      });
    return () => {
      disposed = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [path, binary]);

  const save = async () => {
    setState('saving');
    setError(null);
    try {
      await onSave(latest.current);
      saved.current = latest.current;
      setState('saved');
      setTimeout(() => setState((s) => (s === 'saved' ? 'clean' : s)), 1500);
    } catch (e: any) {
      setState('error');
      setError(String(e?.message ?? e));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state === 'dirty' || state === 'error') void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, path]);

  return (
    <div class="editor">
      <div class="editor-head">
        <span class="path">{path}</span>
        <span class={'state s-' + state}>{state === 'clean' ? '' : state}</span>
        <button class="btn" disabled={state !== 'dirty' && state !== 'error'} onClick={save}>
          Save
        </button>
      </div>
      {error && <div class="editor-error">{error}</div>}
      {binary ? <div class="editor-note">Binary file — not shown.</div> : <div class="cm-host" ref={host} />}
    </div>
  );
}

export function EmptyEditor({ root }: { root: string }) {
  return (
    <div class="editor empty">
      <div>
        <h2>fpide</h2>
        <p>Pick a file on the left. The AI panel on the right runs free-pi's models through its ad bar.</p>
        <p class="dim">{root}</p>
      </div>
    </div>
  );
}
