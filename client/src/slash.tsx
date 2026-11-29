import type { Skill } from './api';

export type SlashState = { open: boolean; query: string; items: Skill[]; index: number };

/** `/` at the start of an empty-ish composer opens the skill list; anything after the slash filters it. */
export function slashState(value: string, skills: Skill[], index: number): SlashState {
  const match = /^\/([A-Za-z0-9:_-]*)$/.exec(value);
  if (!match) return { open: false, query: '', items: [], index: 0 };
  const query = match[1].toLowerCase();
  const items = skills.filter((s) => s.name.toLowerCase().includes(query)).slice(0, 20);
  return { open: true, query, items, index: items.length ? Math.min(index, items.length - 1) : 0 };
}

type Props = { items: Skill[]; index: number; query: string; onPick: (skill: Skill) => void; onHover: (i: number) => void };

export function SlashMenu({ items, index, query, onPick, onHover }: Props) {
  if (!items.length) {
    return (
      <div class="slash empty">
        <div class="slash-empty">
          {query ? `No skill matches “${query}”` : 'No skills installed — add one under .agents/skills/ or ~/.agents/skills/'}
        </div>
      </div>
    );
  }
  return (
    <div class="slash" role="listbox">
      {items.map((s, i) => (
        <div
          key={s.name}
          role="option"
          aria-selected={i === index}
          class={'slash-row' + (i === index ? ' active' : '')}
          onMouseEnter={() => onHover(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(s);
          }}
        >
          <span class="slash-name">/{s.name}</span>
          <span class="slash-desc">{s.description || s.source}</span>
          {s.builtin ? <span class="slash-tag">free-pi</span> : null}
        </div>
      ))}
      <div class="slash-foot">↑↓ to choose · Enter to activate · Esc to dismiss</div>
    </div>
  );
}
