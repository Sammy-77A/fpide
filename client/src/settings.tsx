import { useEffect, useRef, useState } from 'preact/hooks';
import { getSettings, putSettings, type FpSettings } from './api';

const THINKING: Array<{ id: FpSettings['thinking']; label: string }> = [
  { id: 'off', label: 'off — fastest' },
  { id: 'low', label: 'low' },
  { id: 'medium', label: 'medium' },
  { id: 'high', label: 'high — slowest, thinks most' },
];

type Props = { onToast: (text: string, kind?: 'ok' | 'info' | 'err') => void };

/** Gear menu: the two settings that change how the agent behaves, stored in ~/.fpide/settings.json. */
export function SettingsMenu({ onToast }: Props) {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<FpSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getSettings()
      .then(setSettings)
      .catch(() => setSettings(null));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const patch = async (next: { approvals?: 'ask' | 'auto'; thinking?: FpSettings['thinking'] }) => {
    setBusy(true);
    try {
      const applied = await putSettings(next);
      setSettings((s) => (s ? { ...s, approvals: applied.approvals, thinking: applied.thinking as FpSettings['thinking'] } : s));
      if (next.approvals) onToast(next.approvals === 'ask' ? 'Approvals on: you will be asked before changes' : 'Approvals off: the agent acts without asking', 'ok');
      if (next.thinking) onToast('Thinking level: ' + next.thinking, 'ok');
    } catch (e: any) {
      onToast('Setting failed: ' + String(e?.message ?? e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="settings" ref={box}>
      <button class={'btn ghost' + (open ? ' on' : '')} title="Settings" onClick={() => setOpen(!open)}>
        ⚙
      </button>
      {open && (
        <div class="settings-pop">
          <div class="pop-head">
            <strong>Settings</strong>
            <span class="dim">~/.fpide/settings.json</span>
          </div>

          <label class="set-row">
            <input
              type="checkbox"
              checked={settings?.approvals === 'ask'}
              disabled={busy || !settings}
              onChange={(e) => patch({ approvals: (e.target as HTMLInputElement).checked ? 'ask' : 'auto' })}
            />
            <span>
              Ask before <b>bash</b>, <b>edit</b> and <b>write</b>
              <em>{settings?.approvals === 'ask' ? 'Each such call waits for Allow or Deny.' : 'The agent acts on its own.'}</em>
            </span>
          </label>

          <label class="set-row">
            <span class="set-label">
              Thinking
              <em>How long the model reasons before answering.</em>
            </span>
            <select
              class="set-select"
              value={settings?.thinking ?? 'medium'}
              disabled={busy || !settings}
              onChange={(e) => patch({ thinking: (e.target as HTMLSelectElement).value as FpSettings['thinking'] })}
            >
              {THINKING.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
