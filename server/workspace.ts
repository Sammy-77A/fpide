import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root, setRoot } from './config.ts';
import { disposeAgent } from './agent.ts';
import { clearSkillCache } from './skills.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PICKER = path.resolve(HERE, '..', 'scripts', 'pick-folder.ps1');

/**
 * A real Windows folder dialog (the shell's own FolderBrowserDialog), not an in-page list. The dialog is owned by a
 * topmost hidden form so it opens in front of the browser instead of behind it.
 */
export function pickFolder(title = 'Choose a workspace folder'): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', PICKER, '-Title', title],
      { windowsHide: true },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (err += d.toString()));
    const timer = setTimeout(() => child.kill(), 5 * 60 * 1000);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const line = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
      if (code !== 0 && !line) {
        if (/DialogResult|Cancell?ed/i.test(err)) return resolve(null);
        return reject(new Error(err.trim() || `Folder picker exited with ${code}`));
      }
      resolve(line ? line : null);
    });
  });
}

/** Switch the workspace: rebind the tree, drop the agent session so it starts in the new folder. */
export async function switchWorkspace(dir: string): Promise<{ root: string; previous: string }> {
  const previous = root();
  const next = setRoot(dir);
  await disposeAgent();
  clearSkillCache();
  return { root: next, previous };
}
