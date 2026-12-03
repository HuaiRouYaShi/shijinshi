import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const chrome = process.env.SHIJINSHI_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const root = new URL('../', import.meta.url);

test('real IndexedDB: native result confirmation waits for commit and keeps concurrent edits', { skip: !existsSync(chrome), timeout: 45000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'shijinshi-idb-test-'));
  const hashFiles = new Set(['sha2.js', 'utils.js', '_md.js', '_u64.js'].map(file => `/node_modules/@noble/hashes/${file}`));
  const importMap = '<script type="importmap">{"imports":{"@noble/hashes/sha2.js":"/node_modules/@noble/hashes/sha2.js","@noble/hashes/utils.js":"/node_modules/@noble/hashes/utils.js"}}</script>';
  const allowed = path => /^\/lib\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:ts|mjs)$/.test(path) || path === '/tests/fixtures/project-persistence-browser.mjs' || hashFiles.has(path);
  const server = createServer(async (req, res) => {
    try {
      const rawPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (rawPath.split(/[\\/]/).includes('..') || rawPath.includes('\0')) { res.writeHead(403); res.end(); return; }
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/index.html') {
        res.setHeader('Content-Type', 'text/html');
        res.end(`<!doctype html><body>${importMap}<script type="module">import {runSuite} from "/tests/fixtures/project-persistence-browser.mjs"; window.runSuite=runSuite;</script></body>`);
      } else if (url.pathname === '/frame.html') {
        res.setHeader('Content-Type', 'text/html');
        res.end(`<!doctype html><body>${importMap}<script type="module">import {createDraftDatabase} from "/lib/draft-database.ts"; window.client=createDraftDatabase(${JSON.stringify(url.searchParams.get('database'))});</script></body>`);
      } else if (allowed(url.pathname)) {
        const source = await readFile(new URL(url.pathname.slice(1), root), 'utf8');
        res.setHeader('Content-Type', 'text/javascript');
        res.end(url.pathname.endsWith('.ts') ? stripTypeScriptTypes(source) : source);
      } else { res.writeHead(404); res.end(); }
    } catch { res.writeHead(500); res.end('Fixture could not load'); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', 'about:blank'], { stdio: 'ignore' });
  let socket;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await delay(100); }
    }
    assert.ok(port, 'isolated Chrome must start');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let nextId = 0;
    const requests = new Map();
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (requests.has(message.id)) {
        const { resolve, reject } = requests.get(message.id);
        requests.delete(message.id);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId; requests.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await send('Runtime.evaluate', { expression: 'typeof window.runSuite === "function"', returnByValue: true });
      if (result.result.value) { ready = true; break; }
      await delay(50);
    }
    assert.ok(ready, 'browser fixture must load');
    const evaluated = await send('Runtime.evaluate', { expression: 'window.runSuite()', awaitPromise: true, returnByValue: true });
    assert.equal(evaluated.exceptionDetails, undefined, evaluated.exceptionDetails?.exception?.description);
    assert.equal(evaluated.result.value.checks.length, 10);
    assert.ok(evaluated.result.value.browsingContexts >= 2);
    // The persisted test output includes concrete checks and the browser engine.
    process.stdout.write(`${JSON.stringify(evaluated.result.value)}\n`);
  } finally {
    socket?.close();
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
