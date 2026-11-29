import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME, readSettings, writeSettings } from './settings.ts';

export { HOME, SETTINGS_PATH, readSettings, writeSettings, approvalsMode, thinkingLevel } from './settings.ts';

let currentRoot = path.resolve(process.env.FPIDE_ROOT ?? readSettings().root ?? process.cwd());

/** The folder the file tree and the agent work in. Switchable at runtime. */
export const root = (): string => currentRoot;

export function setRoot(dir: string): string {
  const abs = path.resolve(dir);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new Error(`Folder not found: ${abs}`);
  }
  if (!stat.isDirectory()) throw new Error(`Not a folder: ${abs}`);
  currentRoot = abs;
  writeSettings({ root: abs });
  return abs;
}

/** Loopback only: the FreePi bar's CSP allows exactly http://127.0.0.1:* and http://localhost:*. */
export const PORT = Number(process.env.FPIDE_PORT ?? 7420);

/** free-pi gateway. */
export const GATEWAY = (process.env.FPIDE_GATEWAY ?? 'https://api.freepi.ai').replace(/\/+$/, '');

/** How this client identifies itself to the gateway. */
export const CLIENT = process.env.FPIDE_CLIENT ?? 'local-ide';
export const VERSION = '0.1.0';

export const AGENT_DIR = path.join(HOME, 'agent');
export const MODELS_PATH = path.join(AGENT_DIR, 'models.json');

/** The pi built-in tools this app exposes. */
export const TOOLS = ['bash', 'read', 'write', 'edit', 'grep', 'find', 'ls'];

/** Install roots of the free-pi CLI, whose own bundled skills we also list. */
function freePiRoots(): string[] {
  const home = os.homedir();
  const roots = [
    process.env.FPIDE_FREEPI_DIR,
    path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'npm', 'node_modules', 'free-pi-cli'),
    path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'npm', 'node_modules', 'free-pi-cli'),
    path.join(path.dirname(process.execPath), 'node_modules', 'free-pi-cli'),
    path.join(root(), 'node_modules', 'free-pi-cli'),
  ];
  return roots.filter((r): r is string => typeof r === 'string' && fs.existsSync(r) && fs.statSync(r).isDirectory());
}

/** Skills shipped inside the free-pi CLI itself: its own folder plus the gated ones. */
export const freePiSkillDirs = (): string[] => {
  const dirs: string[] = [];
  for (const base of freePiRoots()) {
    for (const sub of ['skills', 'skills-gated']) {
      const dir = path.join(base, sub);
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) dirs.push(dir);
    }
  }
  return dirs;
};

/** Where skills come from, in the order pi itself uses: yours first, free-pi's bundled ones last. */
export const skillDirs = (): string[] => [
  path.join(HOME, 'agent', 'skills'),
  path.join(os.homedir(), '.agents', 'skills'),
  path.join(os.homedir(), '.claude', 'skills'),
  path.join(os.homedir(), '.pi', 'agent', 'skills'),
  path.join(root(), '.agents', 'skills'),
  path.join(root(), '.claude', 'skills'),
  path.join(root(), '.pi', 'skills'),
  ...freePiSkillDirs(),
];
