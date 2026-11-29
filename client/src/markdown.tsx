import { useEffect, useState } from 'preact/hooks';

type Renderer = (text: string) => string;
let renderer: Renderer | null = null;
let loading: Promise<Renderer> | null = null;

/** marked + DOMPurify are ~45 kB gzipped; they only matter once an answer exists, so they load on first use. */
function loadRenderer(): Promise<Renderer> {
  if (renderer) return Promise.resolve(renderer);
  if (!loading) {
    loading = (async () => {
      const [{ Marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
      const marked = new Marked({ gfm: true, breaks: true });
      const options = {
        ADD_ATTR: ['target', 'rel'],
        FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'input', 'button'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick'],
      };
      renderer = (text: string) => {
        const html = marked.parse(text ?? '', { async: false }) as string;
        // Model output is never trusted as markup.
        const clean = DOMPurify.sanitize(html, options);
        return clean.replace(/<a /g, '<a target="_blank" rel="noreferrer noopener" ');
      };
      return renderer;
    })();
  }
  return loading;
}

/**
 * Model answers are markdown: tables, lists, fenced code, headings. They used to be shown as pre-wrap text, which
 * turned a table into a wall of pipes. This renders them, sanitised, opening links in a new tab.
 */
export function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadRenderer()
      .then((render) => alive && setHtml(render(text)))
      .catch(() => alive && setHtml(null));
    return () => {
      alive = false;
    };
  }, [text]);

  if (html === null) {
    // Plain text until the renderer is ready, so the first answer is never invisible.
    return <div class={'md md-plain' + (streaming ? ' md-streaming' : '')}>{text}</div>;
  }
  return <div class={'md' + (streaming ? ' md-streaming' : '')} dangerouslySetInnerHTML={{ __html: html }} />;
}
