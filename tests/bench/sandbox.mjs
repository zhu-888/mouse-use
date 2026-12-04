import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { popupToggle, testExecutable, until } from '../support/chrome.mjs';

const execute = promisify(execFile);
const project = fileURLToPath(new URL('../../', import.meta.url));

// The only site grant is a new loopback origin. Both the host registration
// and the CLI socket live under this disposable profile's temporary directory.
export async function withSandbox(run, {blockPopups = false, beforeBrowserLaunch} = {}) {
  const browser = process.env.MOUSE_USE_TEST_BROWSER || 'chrome';
  assert.ok(['chrome', 'edge'].includes(browser));
  const executablePath = await testExecutable(browser);
  const python = process.env.MOUSE_USE_TEST_PYTHON || 'python3';
  const temp = await mkdtemp('/tmp/mouse-bench-');
  const profile = path.join(temp, 'profile');
  const socketDir = path.join(temp, 'sockets');
  const cliArgs = ['-B', path.join(project, 'native/mouse_use.py'), '--browser', browser, '--runtime-dir', socketDir];
  const fixtures = new Map([['/', '<title>Mouse Use · 授权测试页</title>']]);
  const server = http.createServer((req, res) => {
    const body = fixtures.get(new URL(req.url, 'http://localhost').pathname);
    res.writeHead(body === undefined ? 404 : 200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store'});
    res.end(body);
  });
  let context;
  async function cli(...args) {
    try {
      const response = await execute(python, [...cliArgs, ...args], {maxBuffer: 4 * 1024 * 1024});
      return JSON.parse(response.stdout);
    } catch (error) {
      const stderr = error.stderr?.trim() || '';
      let message = stderr || error.message;
      try { message = JSON.parse(stderr).error || message; } catch { /* non-JSON CLI failure */ }
      const failure = new Error(message, {cause: error});
      failure.code = message.match(/\b([A-Z][A-Z_]+):/)?.[1] ||
        (message.includes('browser is busy; this command was not sent') ? 'BUSY' : 'CLI_ERROR');
      throw failure;
    }
  }
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const result = await execute(python, ['-B', path.join(project, 'native/install.py'), '--browser', browser,
      '--manifest-dir', path.join(profile, 'NativeMessagingHosts'), '--runtime-dir', socketDir]);
    const id = JSON.parse(result.stdout).extension;
    const ext = path.join(project, 'extension');
    if (beforeBrowserLaunch) await beforeBrowserLaunch({browser, origin, socketDir, executablePath});
    context = await chromium.launchPersistentContext(profile, {executablePath, headless: true,
      viewport:{width:1280,height:900}, deviceScaleFactor:1,
      ignoreDefaultArgs:['--disable-extensions', ...(blockPopups ? ['--disable-popup-blocking'] : [])],
      args:['--enable-unsafe-extension-debugging',
        '--disable-extensions-except=' + ext, '--load-extension=' + ext]});
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const browserSession = await context.browser().newBrowserCDPSession();
    const target = context.pages()[0];
    await target.goto(origin);
    await until(async () => (await cli('sessions')).length === 1, 'private native host');
    const manager = await context.newPage();
    await manager.goto('chrome://extensions');
    await manager.evaluate(id => chrome.developerPrivate.addHostPermission(id, 'http://127.0.0.1/*'), id);
    await manager.close();
    await popupToggle(target, browserSession, id, '允许此网站');
    await until(async () => (await cli('tabs')).some(tab => tab.origin === origin), 'loopback permission');
    const foreground = await context.newPage();
    await foreground.goto('about:blank');
    const active = () => worker.evaluate(async () => (await chrome.tabs.query({active:true, lastFocusedWindow:true}))[0].id);
    await foreground.bringToFront();
    const sentinel = await active();
    await worker.evaluate(() => {
      globalThis.benchActivations = 0;
      chrome.tabs.onActivated.addListener(() => { globalThis.benchActivations++; });
    });
    async function park() {
      await foreground.bringToFront();
      await until(async () => (await active()) === sentinel, 'foreground sentinel');
    }
    async function open(html, title) {
      const location = '/fixture-' + fixtures.size;
      fixtures.set(location, html);
      const page = await context.newPage();
      await page.goto(origin + location);
      if (title) await page.evaluate(title => { document.title = title; }, title);
      const tab = await worker.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url)?.id, page.url());
      assert.ok(Number.isInteger(tab), 'test tab ID');
      return {page, tab, origin, base:['--tab',String(tab),'--origin',origin]};
    }
    return await run({context, cli, open, park, origin, browser, runtimeDir:socketDir,
      spawnClient:(...args) => spawn(python, [...cliArgs, ...args], {stdio:['pipe','pipe','inherit']}),
      browserVersion:(await browserSession.send('Browser.getVersion')).product,
      watchFocus:() => worker.evaluate(() => { globalThis.benchActivations = 0; }),
      focus:async () => ({unchanged:(await active()) === sentinel, activations:await worker.evaluate(() => globalThis.benchActivations)}),
    });
  } finally {
    try { await context?.close(); }
    finally {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await rm(temp, {recursive:true, force:true});
    }
  }
}
