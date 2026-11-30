import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createNode, deleteNode, getTree, renameNode, type Entry } from './api';
import { toast } from './toast';

type Edit =
  | { kind: 'new'; parent: string; dir: boolean }
  | { kind: 'rename'; path: string; name: string };

type Menu = { x: number; y: number; entry: Entry };

type Ctx = {
  onOpen: (path: string) => void;
  activePath: string | null;
  version: number;
  edit: Edit | null;
  setEdit: (e: Edit | null) => void;
  commit: (value: string) => void;
  openMenu: (e: MouseEvent, entry: Entry) => void;
};

const join = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);

function NameInput({ initial, placeholder, onSubmit, onCancel }: { initial: string; placeholder: string; onSubmit: (v: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // Select the stem when renaming. For a new name, selecting would swallow the first typed character.
    if (initial) {
      const dot = initial.lastIndexOf('.');
      if (dot > 0) el.setSelectionRange(0, dot);
      else el.select();
    }
  }, []);

  const finish = (submit: boolean, from?: string) => {
    if (done.current) return;
    done.current = true;
    // Read the input's own value: a remount mid-typing would otherwise commit an empty state.
    if (submit) onSubmit((from ?? value).trim());
    else onCancel();
  };

  return (
    <input
      ref={ref}
      class="tree-input"
      value={value}
      placeholder={placeholder}
      onInput={(e) => setValue((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => {
        // Keep the tree's own key handling out of the way while typing a name.
        e.stopPropagation();
        if (e.key === 'Enter') finish(true, (e.currentTarget as HTMLInputElement).value);
        if (e.key === 'Escape') finish(false);
      }}
      onBlur={(e) => finish(true, (e.currentTarget as HTMLInputElement).value)}
    />
  );
}

function Row({ entry, depth, ctx }: { entry: Entry; depth: number; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const renaming = ctx.edit?.kind === 'rename' && ctx.edit.path === entry.path;
  const creating = ctx.edit?.kind === 'new' && ctx.edit.parent === entry.path;

  // A new item inside this folder needs the folder open, or the input would be invisible.
  useEffect(() => {
    if (creating) setOpen(true);
  }, [creating]);

  useEffect(() => {
    if (!entry.dir || !open) return;
    let alive = true;
    getTree(entry.path)
      .then((r) => alive && (setKids(r.entries), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [entry.dir, entry.path, open, ctx.version]);

  return (
    <>
      <div
        class={'row' + (ctx.activePath === entry.path ? ' active' : '')}
        style={{ paddingLeft: 6 + depth * 12 + 'px' }}
        onClick={() => (entry.dir ? setOpen(!open) : ctx.onOpen(entry.path))}
        onContextMenu={(e) => {
          e.preventDefault();
          ctx.openMenu(e as unknown as MouseEvent, entry);
        }}
        title={entry.path}
      >
        <span class="tw">{entry.dir ? (open ? '▾' : '▸') : '·'}</span>
        {renaming ? (
          <NameInput
            initial={ctx.edit?.kind === 'rename' ? ctx.edit.name : entry.name}
            placeholder="new name"
            onSubmit={(v) => ctx.commit(v)}
            onCancel={() => ctx.setEdit(null)}
          />
        ) : (
          <span class={'name' + (entry.dir ? ' dir' : '')}>{entry.name}</span>
        )}
      </div>
      {entry.dir && open && creating && (
        <div style={{ paddingLeft: 18 + depth * 12 + 'px' }}>
          <NameInput initial="" placeholder={ctx.edit?.kind === 'new' && ctx.edit.dir ? 'folder name' : 'file name'} onSubmit={(v) => ctx.commit(v)} onCancel={() => ctx.setEdit(null)} />
        </div>
      )}
      {entry.dir && open && kids?.map((k) => <Row key={k.path} entry={k} depth={depth + 1} ctx={ctx} />)}
      {entry.dir && open && error && (
        <div class="row err" style={{ paddingLeft: 18 + depth * 12 + 'px' }}>
          {error}
        </div>
      )}
    </>
  );
}

type Props = {
  root: string;
  onOpen: (path: string) => void;
  activePath: string | null;
  refreshKey: number;
  onRenamed: (from: string, to: string, dir: boolean) => void;
  onDeleted: (path: string, dir: boolean) => void;
};

export function Tree({ root, onOpen, activePath, refreshKey, onRenamed, onDeleted }: Props) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [version, setVersion] = useState(0);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);

  useEffect(() => {
    let alive = true;
    getTree('')
      .then((r) => alive && (setEntries(r.entries), setError(null), setLoading(false)))
      .catch((e) => alive && (setError(String(e.message ?? e)), setLoading(false)));
    return () => {
      alive = false;
    };
  }, [refreshKey, version]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const bump = () => setVersion((v) => v + 1);

  const commit = async (value: string) => {
    const current = edit;
    setEdit(null);
    if (!current || !value) return;
    try {
      if (current.kind === 'new') {
        const made = await createNode(join(current.parent, value), current.dir);
        bump();
        toast(`Created ${made.path}`, 'ok');
        if (!made.dir) onOpen(made.path);
      } else {
        const parent = current.path.includes('/') ? current.path.slice(0, current.path.lastIndexOf('/')) : '';
        const res = await renameNode(current.path, join(parent, value));
        bump();
        onRenamed(res.from, res.to, res.dir);
        toast(`Renamed to ${res.to}`, 'ok');
      }
    } catch (e: any) {
      toast(String(e?.message ?? e), 'err');
    }
  };

  const remove = async (entry: Entry) => {
    const what = entry.dir ? `the folder "${entry.name}" and everything in it` : `"${entry.name}"`;
    if (!window.confirm(`Delete ${what}?\n\nThis cannot be undone.`)) return;
    try {
      await deleteNode(entry.path);
      bump();
      onDeleted(entry.path, entry.dir);
      toast(`Deleted ${entry.path}`, 'ok');
    } catch (e: any) {
      toast(String(e?.message ?? e), 'err');
    }
  };

  const copyPath = async (entry: Entry) => {
    try {
      await navigator.clipboard.writeText(entry.path);
      toast('Copied path', 'ok');
    } catch {
      toast('Could not copy to the clipboard', 'err');
    }
  };

  const openMenu = (e: MouseEvent, entry: Entry) => setMenu({ x: e.clientX, y: e.clientY, entry });

  const ctx: Ctx = { onOpen, activePath, version, edit, setEdit, commit, openMenu };

  const shown = filter ? entries.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase())) : entries;

  return (
    <div class="tree">
      <div class="tree-head">
        <input
          class="filter"
          placeholder="filter root…"
          value={filter}
          onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <button class="btn ghost tiny" title="New file in the workspace root" onClick={() => setEdit({ kind: 'new', parent: '', dir: false })}>
          +file
        </button>
        <button class="btn ghost tiny" title="New folder in the workspace root" onClick={() => setEdit({ kind: 'new', parent: '', dir: true })}>
          +dir
        </button>
      </div>
      <div class="tree-body">
        {error && <div class="row err">{error}</div>}
        {edit?.kind === 'new' && edit.parent === '' && (
          <div style={{ paddingLeft: 18 }}>
            <NameInput initial="" placeholder={edit.dir ? 'folder name' : 'file name'} onSubmit={(v) => commit(v)} onCancel={() => setEdit(null)} />
          </div>
        )}
        {shown.map((e) => (
          <Row key={e.path} entry={e} depth={0} ctx={ctx} />
        ))}
        {!shown.length && !error && <div class="row dim">{loading ? 'loading…' : 'empty — right-click for actions, or use +file'}</div>}
      </div>
      <div class="tree-foot" title={root}>
        {root}
      </div>
      {menu && <ContextMenu menu={menu} close={() => setMenu(null)} edit={setEdit} remove={remove} copyPath={copyPath} onOpen={onOpen} />}
    </div>
  );
}

function ContextMenu({
  menu,
  close,
  edit,
  remove,
  copyPath,
  onOpen,
}: {
  menu: Menu;
  close: () => void;
  edit: (e: Edit | null) => void;
  remove: (entry: Entry) => void;
  copyPath: (entry: Entry) => void;
  onOpen: (path: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });

  // Keep the menu inside the window when it is opened near an edge.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos({
      left: Math.min(menu.x, window.innerWidth - box.width - 6),
      top: Math.min(menu.y, window.innerHeight - box.height - 6),
    });
  }, [menu.x, menu.y]);

  const item = (label: string, run: () => void, danger = false) => (
    <button
      class={'menu-item' + (danger ? ' danger' : '')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        close();
        run();
      }}
    >
      {label}
    </button>
  );

  return (
    <div class="menu" ref={ref} style={{ left: pos.left + 'px', top: pos.top + 'px' }} onPointerDown={(e) => e.stopPropagation()}>
      {!menu.entry.dir && item('Open', () => onOpen(menu.entry.path))}
      {menu.entry.dir && item('New file…', () => edit({ kind: 'new', parent: menu.entry.path, dir: false }))}
      {menu.entry.dir && item('New folder…', () => edit({ kind: 'new', parent: menu.entry.path, dir: true }))}
      {item('Rename…', () => edit({ kind: 'rename', path: menu.entry.path, name: menu.entry.name }))}
      {item('Copy path', () => copyPath(menu.entry))}
      {item('Delete', () => remove(menu.entry), true)}
    </div>
  );
}
