import { useEffect, useRef } from 'preact/hooks';

const MIN_HEIGHT = 76;
const MAX_HEIGHT = 168;

type Props = { installId: string; version: string; onHeight: (h: number) => void };

/**
 * The official FreePi bar, served by the gateway and embedded by URL — the same arrangement the official
 * DeepSeek Harness plugin uses. It owns sign-in, the ad, and the "is it really on screen" heartbeat, so the
 * ad deal is kept intact rather than worked around. The gateway's CSP allows framing from http://127.0.0.1:*.
 */
export function FreePiBar({ installId, version, onHeight }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== 'https://api.freepi.ai' && e.origin !== location.origin) return;
      const data = e.data as { type?: string; height?: number } | undefined;
      if (data?.type !== 'freepi:height' || !data.height) return;
      const next = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(data.height)));
      onHeight(next);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onHeight]);

  const src = `https://api.freepi.ai/dsh/frame?install_id=${encodeURIComponent(installId)}&theme=dark&v=${encodeURIComponent(version)}`;

  return (
    <iframe
      ref={frame}
      id="freepi-bar"
      title="FreePi: sponsored"
      class="bar-frame"
      src={src}
      allow=""
    />
  );
}
