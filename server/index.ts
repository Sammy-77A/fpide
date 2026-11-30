import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATEWAY, PORT, VERSION, root } from './config.ts';
import { installIdOf, loadInstallSecret } from './install.ts';
import { PathError, createNode, deleteNode, listDir, readFile, renameNode, writeFile } from './fsops.ts';
import { fetchCatalog } from './models.ts';
import { abortRun, activeSessionId, chat, currentModel, currentThinking, deleteSession, disposeAgent, forkSession, isBusy, listSessions, newSession, openSession, renameSession, setModel, setThinking, transcript } from './agent.ts';
import { decideApproval } from './approvals.ts';
import { approvalsMode, readSettings, writeSettings } from './settings.ts';
import { clearAccountCache, getAccount, pollBalanceSignIn, signOutBalance, startBalanceSignIn } from './account.ts';
import { listSkills, sortSkillsForUi } from './skills.ts';
import { pickFolder, switchWorkspace } from './workspace.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '..', 'dist');
const secret = loadInstallSecret();
process.env.FPIDE_KEY = secret;
const installId = installIdOf(secret);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.png': 'image/png',
};

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  const text = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
};

const readBody = (req: http.IncomingMessage, limit = 8 * 1024 * 1024) =>
  new Promise<string>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.replace(/^\/+/, ''));
  let abs = path.resolve(DIST, rel);
  if (!abs.startsWith(DIST)) return json(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) abs = path.join(DIST, 'index.html');
  if (!fs.existsSync(abs)) {
    res.writeHead(503, { 'content-type': 'text/plain' });
    res.end('Client bundle missing. Run: npm run build');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(abs)] ?? 'application/octet-stream',
    'cache-control': abs.endsWith('index.html') ? 'no-store' : 'public, max-age=3600',
  });
  fs.createReadStream(abs).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  try {
    if (url.pathname === '/api/env') {
      const catalog = await fetchCatalog();
      return json(res, 200, {
        version: VERSION,
        root: root(),
        gateway: GATEWAY,
        installId,
        models: catalog.models,
        defaultModel: catalog.defaultModel,
        currentModel: await currentModel(),
        catalogError: catalog.error ? String(catalog.error).slice(0, 120) : null,
        busy: isBusy(),
      });
    }
    if (url.pathname === '/api/tree') return json(res, 200, await listDir(url.searchParams.get('path') ?? ''));
    if (url.pathname === '/api/file' && req.method === 'GET') return json(res, 200, await readFile(url.searchParams.get('path') ?? ''));
    if (url.pathname === '/api/file' && req.method === 'PUT') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, await writeFile(String(body.path ?? ''), String(body.content ?? '')));
    }
    if (url.pathname === '/api/node/create' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, await createNode(String(body.path ?? ''), Boolean(body.dir)));
    }
    if (url.pathname === '/api/node/rename' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, await renameNode(String(body.from ?? ''), String(body.to ?? '')));
    }
    if (url.pathname === '/api/node/delete' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, await deleteNode(String(body.path ?? '')));
    }
    if (url.pathname === '/api/abort' && req.method === 'POST') {
      const stopped = await abortRun();
      return json(res, 200, { stopped });
    }
    if (url.pathname === '/api/sessions' && req.method === 'GET') {
      return json(res, 200, { sessions: await listSessions(), active: activeSessionId() });
    }
    if (url.pathname === '/api/sessions/new' && req.method === 'POST') {
      return json(res, 200, { id: await newSession() });
    }
    if (url.pathname === '/api/sessions/open' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, { id: await openSession(String(body.id ?? '')) });
    }
    if (url.pathname === '/api/sessions/rename' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, { name: await renameSession(String(body.id ?? ''), String(body.name ?? '')) });
    }
    if (url.pathname === '/api/sessions/fork' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, { id: await forkSession(body.id ? String(body.id) : undefined) });
    }
    if (url.pathname === '/api/sessions/delete' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      await deleteSession(String(body.id ?? ''));
      return json(res, 200, { deleted: true });
    }
    if (url.pathname === '/api/settings' && req.method === 'GET') {
      return json(res, 200, { approvals: approvalsMode(), thinking: currentThinking(), root: root(), settings: readSettings() });
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      if (body.approvals === 'ask' || body.approvals === 'auto') writeSettings({ approvals: body.approvals });
      if (body.thinking === 'off' || body.thinking === 'low' || body.thinking === 'medium' || body.thinking === 'high') {
        writeSettings({ thinking: body.thinking });
        await setThinking(body.thinking);
      }
      return json(res, 200, { approvals: approvalsMode(), thinking: currentThinking() });
    }
    if (url.pathname === '/api/approvals/decide' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, { decided: decideApproval(String(body.id ?? ''), Boolean(body.allow)) });
    }
    if (url.pathname === '/api/account/signin/start' && req.method === 'POST') {
      return json(res, 200, await startBalanceSignIn());
    }
    if (url.pathname === '/api/account/signin/poll' && req.method === 'POST') {
      return json(res, 200, await pollBalanceSignIn());
    }
    if (url.pathname === '/api/account/signout' && req.method === 'POST') {
      signOutBalance();
      clearAccountCache();
      return json(res, 200, { signedOut: true });
    }
    if (url.pathname === '/api/skills') return json(res, 200, { skills: sortSkillsForUi(url.searchParams.get('reload') === '1') });
    if (url.pathname === '/api/account') {
      const fresh = url.searchParams.get('refresh') === '1';
      if (fresh) clearAccountCache();
      return json(res, 200, await getAccount(fresh));
    }
    if (url.pathname === '/api/workspace/pick' && req.method === 'POST') {
      const picked = await pickFolder();
      if (!picked) return json(res, 200, { cancelled: true });
      return json(res, 200, { cancelled: false, ...(await switchWorkspace(picked)) });
    }
    if (url.pathname === '/api/workspace' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, { cancelled: false, ...(await switchWorkspace(String(body.path ?? ''))) });
    }
    if (url.pathname === '/api/transcript') return json(res, 200, { messages: await transcript() });
    if (url.pathname === '/api/model' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      return json(res, 200, { model: await setModel(String(body.id ?? '')) });
    }
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const message = String(body.message ?? '').trim();
      if (!message) return json(res, 400, { error: 'Empty message' });
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      let closed = false;
      req.on('close', () => {
        closed = true;
      });
      const send = (event: unknown) => {
        if (closed) return;
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      await chat(message, (e) => {
        send(e);
        if (e.t === 'done') res.end();
      });
      if (!closed && !res.writableEnded) res.end();
      return;
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'unknown endpoint' });
    return await serveStatic(req, res, url.pathname);
  } catch (error: any) {
    if (error instanceof PathError) return json(res, 400, { error: error.message });
    // Filesystem refusals are the user's problem to fix, not a server fault: report them as bad input.
    const fsMessage: Record<string, string> = {
      ENOENT: 'No such file or folder (it may have just been deleted)',
      EEXIST: 'Something with that name already exists',
      EACCES: 'Permission denied by the operating system',
      EPERM: 'Permission denied by the operating system',
      EBUSY: 'That file is in use by another program',
      EISDIR: 'That is a folder',
      ENOTDIR: 'Part of that path is a file',
    };
    if (error?.code && fsMessage[error.code]) return json(res, 400, { error: fsMessage[error.code] });
    const message = String(error?.message ?? error);
    if (!res.headersSent) return json(res, 500, { error: message });
    try {
      res.end();
    } catch {
      /* already gone */
    }
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fpide on http://127.0.0.1:${PORT}`);
  console.log(`  workspace: ${root()}`);
  console.log(`  install:   ${installId}…  (secret in ~/.fpide/install.json)`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await disposeAgent();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500);
  });
}
