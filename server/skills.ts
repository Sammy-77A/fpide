import fs from 'node:fs';
import path from 'node:path';
import { root, skillDirs } from './config.ts';

export type Skill = { name: string; description: string; location: string; source: string; builtin: boolean };

/** Minimal frontmatter reader: `key: value` pairs between --- markers, quotes stripped. */
function frontmatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const out: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let value = kv[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[kv[1]] = value;
  }
  return out;
}

let cache: { at: number; skills: Skill[] } | null = null;

/** Skills pi/Claude/agents layouts use: <dir>/<name>/SKILL.md, and loose <dir>/<name>.md files. */
export function listSkills(force = false): Skill[] {
  if (!force && cache && Date.now() - cache.at < 10_000) return cache.skills;
  const found = new Map<string, Skill>();
  for (const dir of skillDirs()) {
    if (!fs.existsSync(dir)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const file = entry.isDirectory() ? path.join(full, 'SKILL.md') : entry.name.endsWith('.md') ? full : null;
      if (!file || !fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const meta = frontmatter(text);
      if (meta['disable-model-invocation'] === 'true' || meta.hidden === 'true') continue;
      const name = (meta.name ?? entry.name.replace(/\.md$/, '')).trim();
      if (!name || found.has(name)) continue;
      const builtin = file.toLowerCase().includes('free-pi-cli');
      found.set(name, {
        name,
        description: (meta.description ?? '').slice(0, 300),
        location: file,
        source: builtin ? 'free-pi' : path.basename(dir),
        builtin,
      });
    }
  }
  const skills = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  cache = { at: Date.now(), skills };
  return skills;
}

export const findSkill = (name: string): Skill | undefined =>
  listSkills().find((s) => s.name.toLowerCase() === name.toLowerCase());

/**
 * The same block shape pi uses for `/skill:name` (parseSkillBlock in the agent session), so the model sees a skill
 * invocation it already understands rather than prose we invented.
 */
export function skillPrompt(skill: Skill, args: string): string {
  const body = fs.readFileSync(skill.location, 'utf8');
  const block = `<skill name="${skill.name}" location="${skill.location}">\n${body}\n</skill>`;
  return args.trim() ? `${block}\n\n${args.trim()}` : block;
}

export const skillNames = (): string[] => listSkills().map((s) => s.name);

/** Workspace skills first, then the user's own, then the rest — the order the slash menu shows. */
export function sortSkillsForUi(reload = false): Skill[] {
  const skills = listSkills(reload);
  const here = root().toLowerCase() + path.sep;
  const rank = (s: Skill) => (s.location.toLowerCase().startsWith(here) ? 0 : 1);
  return [...skills].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export function clearSkillCache(): void {
  cache = null;
}
