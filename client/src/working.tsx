import { useEffect, useState } from 'preact/hooks';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/** One line of honest status while a turn runs: what it is doing, and for how long. */
export function Working({ label, since, now, onStop }: { label: string; since: number; now: number; onStop: () => void }) {
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setFrame((f) => (f + 1) % FRAMES.length), 90);
    return () => clearInterval(t);
  }, []);

  const seconds = Math.max(0, Math.floor((now - since) / 1000));

  return (
    <div class="working" role="status" aria-live="polite">
      <span class="spin">{FRAMES[frame]}</span>
      <span class="working-label">{label}</span>
      <span class="dots">
        <i />
        <i />
        <i />
      </span>
      <span class="elapsed">{seconds}s</span>
      <button class="working-stop" onClick={onStop}>
        stop
      </button>
    </div>
  );
}
