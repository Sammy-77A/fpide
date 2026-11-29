import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.ts';

const FILE = path.join(HOME, 'install.json');
const BACKUP = FILE + '.bak';
const KEY_RE = /^fpi_[A-Za-z0-9_-]{32,96}$/;

const readKey = (file: string): string | null => {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')).secret;
    return typeof value === 'string' && KEY_RE.test(value) ? value : null;
  } catch {
    return null;
  }
};

/** Write both copies through a temp file, so a crash or a half write cannot lose the identity. */
function store(secret: string): void {
  fs.mkdirSync(HOME, { recursive: true });
  const body = JSON.stringify({ secret });
  for (const target of [FILE, BACKUP]) {
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, body, { mode: 0o600 });
    fs.renameSync(temp, target);
  }
}

/**
 * The install secret is what the gateway sees instead of an account token. It buys nothing on its own: the server
 * serves a model request only once someone signs in on the FreePi bar of this installation, and only while that bar
 * is visibly on screen. The same scheme the official DeepSeek Harness plugin uses.
 *
 * It must survive restarts unchanged — the bar's sign-in is bound to this key, so a new key means signing in again.
 * Hence the backup copy: a damaged primary file falls back instead of silently minting a new installation.
 */
export function loadInstallSecret(): string {
  const primary = readKey(FILE);
  if (primary) return primary;

  const backup = readKey(BACKUP);
  if (backup) {
    try {
      fs.copyFileSync(BACKUP, FILE);
    } catch {
      /* read-only disk: the backup still works in memory */
    }
    return backup;
  }

  const secret = `fpi_${crypto.randomBytes(32).toString('base64url')}`;
  store(secret);
  return secret;
}

/** The public half: what the browser is allowed to see. One-way, so the key itself never reaches the page. */
export const installIdOf = (secret: string): string =>
  crypto.createHash('sha256').update(secret).digest('hex').slice(0, 32);
