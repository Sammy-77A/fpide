import { useEffect, useState } from 'preact/hooks';

export type ToastKind = 'ok' | 'info' | 'err';
type Toast = { id: number; text: string; kind: ToastKind; at: number };

let seq = 0;
let list: Toast[] = [];
const subs = new Set<(items: Toast[]) => void>();

const publish = () => subs.forEach((fn) => fn(list));

/** One line of feedback, gone in three seconds. Used for model switches, workspace changes, saves, skills. */
export function toast(text: string, kind: ToastKind = 'ok') {
  const item: Toast = { id: ++seq, text, kind, at: Date.now() };
  list = [...list.slice(-3), item];
  publish();
  setTimeout(() => {
    list = list.filter((t) => t.id !== item.id);
    publish();
  }, 3200);
}

export function ToastHost() {
  const [items, setItems] = useState<Toast[]>(list);
  useEffect(() => {
    subs.add(setItems);
    return () => {
      subs.delete(setItems);
    };
  }, []);
  if (!items.length) return null;
  return (
    <div class="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} class={'toast ' + t.kind}>
          <span class="toast-mark">{t.kind === 'err' ? '!' : t.kind === 'info' ? 'i' : '✓'}</span>
          <span class="toast-text">{t.text}</span>
        </div>
      ))}
    </div>
  );
}
