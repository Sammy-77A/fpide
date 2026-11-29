import { useEffect, useRef, useState } from 'preact/hooks';
import { getTree, type Entry } from './api';

type Props = { root: string; onOpen: (path: string) => void; activePath: string | null; refreshKey: number };

function Row({ entry, depth, onOpen, activePath }: { entry: Entry; depth: number; onOpen: (p: string) => void; activePath: string | null }) {
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry.dir || !open) return;
    let alive = true;
    getTree(entry.path)
      .then((r) => alive && setKids(r.entries))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [entry.dir, entry.path, open]);

  return (
    <>
      <div
        class={'row' + (activePath === entry.path ? ' active' : '')}
        style={{ paddingLeft: 6 + depth * 12 + 'px' }}
        onClick={() => (entry.dir ? setOpen(!open) : onOpen(entry.path))}
        title={entry.path}
      >
        <span class="tw">{entry.dir ? (open ? '▾' : '▸') : '·'}</span>
        <span class={'name' + (entry.dir ? ' dir' : '')}>{entry.name}</span>
      </div>
      {entry.dir && open && kids?.map((k) => <Row key={k.path} entry={k} depth={depth + 1} onOpen={onOpen} activePath={activePath} />)}
      {entry.dir && open && error && <div class="row err" style={{ paddingLeft: 18 + depth * 12 + 'px' }}>{error}</div>}
    </>
  );
}

export function Tree({ root, onOpen, activePath, refreshKey }: Props) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    getTree('')
      .then((r) => alive && (setEntries(r.entries), setError(null)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  const shown = filter ? entries.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase())) : entries;

  return (
    <div class="tree" ref={rootRef}>
      <div class="tree-head">
        <input class="filter" placeholder="filter root…" value={filter} onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
      </div>
      <div class="tree-body">
        {error && <div class="row err">{error}</div>}
        {shown.map((e) => (
          <Row key={e.path} entry={e} depth={0} onOpen={onOpen} activePath={activePath} />
        ))}
        {!shown.length && !error && <div class="row dim">empty</div>}
      </div>
      <div class="tree-foot" title={root}>{root}</div>
    </div>
  );
}
