import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Everything fpide remembers between runs, in ~/.fpide/settings.json. */
export const HOME = process.env.FPIDE_HOME ?? path.join(os.homedir(), '.fpide');
export const SETTINGS_PATH = path.join(HOME, 'settings.json');

export type Approvals = 'ask' | 'auto';
export type Thinking = 'off' | 'low' | 'medium' | 'high';

export type Settings = { root?: string; approvals?: Approvals; thinking?: Thinking; model?: string };

export function readSettings(): Settings {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) as Settings;
  } catch {
    return {};
  }
}

export function writeSettings(patch: Settings): Settings {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2));
  return next;
}

export const approvalsMode = (): Approvals => (readSettings().approvals === 'auto' ? 'auto' : 'ask');
export const thinkingLevel = (): Thinking => {
  const value = readSettings().thinking;
  return value === 'off' || value === 'low' || value === 'medium' || value === 'high' ? value : 'medium';
};
