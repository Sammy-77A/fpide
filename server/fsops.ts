import fs from 'node:fs/promises';
import path from 'node:path';
import { root } from './config.ts';

const MAX_READ = 2 * 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', '.next', 'dist', '.cache', '__pycache__', '.venv']);
const PROTECTED = new Set(['.git']);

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

const exists = async (abs: string): Promise<boolean> => {
  try {
    await fs.lstat(abs);
    return true;
  } catch {
    return false;
  }
};

/** Paths from the UI are relative to the workspace; an absolute one is a mistake worth naming, not silently rebasing. */
function assertRelative(raw: string): string {
  const value = (raw ?? '').replace(/\\/g, '/');
  if (/^(\/|[A-Za-z]:)/.test(value.trim())) throw new PathError('Use a path relative to the workspace');
  return value;
}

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

/** Create an empty file or a folder. Refuses to overwrite, and refuses a name that escapes the parent. */
export async function createNode(rel: string, dir: boolean): Promise<{ path: string; dir: boolean }> {
  const clean = assertRelative(rel).replace(/^\/+|\/+$/g, '');
  if (!clean) throw new PathError('Give it a name');
  if (clean.split('/').some((part) => part === '..' || part === '')) throw new PathError('That name is not allowed');
  const abs = resolveInRoot(clean);
  if (abs === root()) throw new PathError('That is the workspace root');
  if (await exists(abs)) throw new PathError('Something with that name already exists');
  await fs.mkdir(path.dirname(abs), { recursive: true });
  if (dir) await fs.mkdir(abs);
  else await fs.writeFile(abs, '', 'utf8');
  return { path: relOf(abs), dir };
}

export async function renameNode(fromRel: string, toRel: string): Promise<{ from: string; to: string; dir: boolean }> {
  const from = assertRelative(fromRel);
  const to = assertRelative(toRel).replace(/^\/+|\/+$/g, '');
  if (!from || !to) throw new PathError('Both names are required');
  if (to.split('/').some((part) => part === '..' || part === '')) throw new PathError('That name is not allowed');
  const fromAbs = resolveInRoot(from);
  const toAbs = resolveInRoot(to);
  if (fromAbs === root()) throw new PathError('That is the workspace root');
  if (PROTECTED.has(path.basename(fromAbs))) throw new PathError('That folder is off limits');
  if (!(await exists(fromAbs))) throw new PathError('It is already gone');
  if (await exists(toAbs)) throw new PathError('A file or folder with that name already exists');
  const stat = await fs.lstat(fromAbs);
  await fs.mkdir(path.dirname(toAbs), { recursive: true });
  await fs.rename(fromAbs, toAbs);
  return { from, to: relOf(toAbs), dir: stat.isDirectory() };
}

/** Delete a file, or a folder and everything under it. The workspace root and .git are refused. */
export async function deleteNode(rel: string): Promise<{ path: string; dir: boolean }> {
  const clean = assertRelative(rel);
  const abs = resolveInRoot(clean);
  if (!clean) throw new PathError('Nothing named');
  if (abs === root()) throw new PathError('Refusing to delete the workspace root');
  if (PROTECTED.has(path.basename(abs))) throw new PathError('That folder is off limits');
  const stat = await fs.lstat(abs);
  await fs.rm(abs, { recursive: true, force: false });
  return { path: clean, dir: stat.isDirectory() };
}
