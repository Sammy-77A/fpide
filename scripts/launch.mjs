// Launches fpide the way the desktop shortcut does: start the server if it is not already listening, then open
// the app in the browser. Kept in Node so the shortcut needs no console window and no shell of its own.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.FPIDE_PORT ?? 7420);
const URL = `http://127.0.0.1:${PORT}/`;
const LOG_DIR = process.env.FPIDE_HOME ?? path.join(os.homedir(), '.fpide');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const listening = () =>
  new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: PORT });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(600, () => done(false));
  });

async function main() {
  if (await listening()) {
    console.log(`fpide already running on ${URL}`);
  } else {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const log = fs.openSync(path.join(LOG_DIR, 'server.log'), 'a');
    const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
      env: process.env,
    });
    child.unref();
    let up = false;
    for (let i = 0; i < 120; i++) {
      await sleep(250);
      if (await listening()) {
        up = true;
        break;
      }
    }
    if (!up) {
      console.error(`fpide did not start; see ${path.join(LOG_DIR, 'server.log')}`);
      process.exit(1);
    }
    console.log(`fpide started on ${URL}`);
  }
  spawn('cmd.exe', ['/c', 'start', '', URL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

await main();
