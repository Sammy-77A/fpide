import fs from 'node:fs/promises';
import path from 'node:path';
import { root } from './config.ts';

const MAX_READ = 2 * 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', '.next', 'dist', '.cache', '__pycache__', '.venv']);

export class PathError extends Error {}

/** Resolve a client-supplied relative path, refusing anything outside the workspace. */
export function resolveInRoot(rel: string): string {
  const clean = (rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
  const base = root();
  const abs = path.resolve(base, clean);
  const rootWithSep = base.endsWith(path.sep) ? base : base + path.sep;
  if (abs !== base && !abs.startsWith(rootWithSep)) throw new PathError('Path is outside the workspace');
  return abs;
}

export const relOf = (abs: string): string => path.relative(root(), abs).replace(/\\/g, '/');

export type Entry = { name: string; path: string; dir: boolean; size: number };

export async function listDir(rel: string): Promise<{ path: string; entries: Entry[] }> {
  const abs = resolveInRoot(rel);
  const dirents = await fs.readdir(abs, { withFileTypes: true });
  const entries: Entry[] = [];
  for (const d of dirents) {
    if (SKIP.has(d.name)) continue;
    const childAbs = path.join(abs, d.name);
    let size = 0;
    if (!d.isDirectory()) {
      try {
        size = (await fs.stat(childAbs)).size;
      } catch {
        continue;
      }
    }
    entries.push({ name: d.name, path: relOf(childAbs), dir: d.isDirectory(), size });
  }
  entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  return { path: rel, entries };
}

export async function readFile(rel: string): Promise<{ path: string; content: string; binary: boolean; size: number }> {
  const abs = resolveInRoot(rel);
  const stat = await fs.stat(abs);
  if (stat.isDirectory()) throw new PathError('That is a directory');
  if (stat.size > MAX_READ) throw new PathError(`File is too large to open (${(stat.size / 1048576).toFixed(1)} MB)`);
  const buf = await fs.readFile(abs);
  const binary = buf.includes(0);
  return { path: rel, content: binary ? '' : buf.toString('utf8'), binary, size: stat.size };
}

export async function writeFile(rel: string, content: string): Promise<{ path: string; size: number }> {
  const abs = resolveInRoot(rel);
  await fs.writeFile(abs, content, 'utf8');
  const stat = await fs.stat(abs);
  return { path: rel, size: stat.size };
}

export async function statFile(rel: string): Promise<{ path: string; size: number; mtimeMs: number }> {
  const abs = resolveInRoot(rel);
  const s = await fs.stat(abs);
  return { path: rel, size: s.size, mtimeMs: s.mtimeMs };
}
