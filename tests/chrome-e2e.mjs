// Uses a disposable Chrome-for-Testing profile and a private native socket.
// Chrome's site-access manager pre-approves the localhost host prompt only in that profile.
// The actual extension popup still needs to request the permission and record the exact origin.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { popupToggle, testExecutable, until } from './support/chrome.mjs';

const execute = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const browser = process.env.MOUSE_USE_TEST_BROWSER || 'chrome';
assert.ok(['chrome', 'edge'].includes(browser), 'MOUSE_USE_TEST_BROWSER must be chrome or edge');
const executable = await testExecutable(browser);
const python = process.env.MOUSE_USE_TEST_PYTHON || 'python3';
const temp = await mkdtemp('/tmp/mouse-e2e-');
const profile = path.join(temp, browser);
const sockets = path.join(temp, 'sock');
const servers = [];
let context;

async function appServer(html) {
  const server = http.createServer((request, response) => {
    response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control':'no-store'});
    response.end(html);
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

async function cli(...args) {
  const result = await execute(python, ['-B', path.join(project, 'native/mouse_use.py'),
    '--browser', browser, '--runtime-dir', sockets, ...args]);
  return JSON.parse(result.stdout);
}


try {
  const orders = await appServer(await readFile(path.join(project, 'tests/fixtures/orders.html'), 'utf8'));
  const second = await appServer('<!doctype html><title>第二个网站</title><p>工作文档</p>');
  const registration = await execute(python, ['-B', path.join(project, 'native/install.py'),
    '--browser', browser, '--manifest-dir', path.join(profile, 'NativeMessagingHosts'), '--runtime-dir', sockets]);
  const {extension: id} = JSON.parse(registration.stdout);
  const ext = path.join(project, 'extension');
  context = await chromium.launchPersistentContext(profile, {
    executablePath: executable, headless: true, ignoreDefaultArgs:['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging',
      '--disable-extensions-except=' + ext, '--load-extension=' + ext],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  let target = context.pages()[0];
  await target.goto(orders);
  const foreground = await context.newPage();
  await foreground.goto(second);
  const browserSession = await context.browser().newBrowserCDPSession();

  await until(async () => (await cli('sessions')).length === 1, 'native Chrome host connected');
  assert.deepEqual(await cli('tabs'), []);
  const activeTab = () => worker.evaluate(async () => {
    const [active] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
    return active.id;
  });
  const allTabs = await worker.evaluate(() => chrome.tabs.query({}));
  const foregroundId = await activeTab();
  const orderId = allTabs.find(tab => tab.id !== foregroundId)?.id;
  assert.ok(Number.isInteger(orderId));
  await assert.rejects(cli('snapshot','--tab',String(orderId),'--origin',orders));

  const manager = await context.newPage();
  await manager.goto('chrome://extensions');
  await manager.evaluate(id => chrome.developerPrivate.addHostPermission(id, 'http://127.0.0.1/*'), id);
  await manager.close();
  assert.deepEqual(await cli('tabs'), []);
  await popupToggle(target, browserSession, id, '允许此网站');
  const listed = await until(async () => (await cli('tabs')).find(tab => tab.origin === orders), 'per-site grant');
  assert.equal(listed.tab, orderId);
  assert.ok(!(await cli('tabs')).some(tab => tab.origin === second));
  await assert.rejects(cli('snapshot','--tab',String(foregroundId),'--origin',second));
  await foreground.bringToFront();
  await until(async () => await activeTab() === foregroundId, 'foreground tab');
  const observations = [];
  await worker.evaluate(() => {
    globalThis.mouseUseTestActivations = [];
    chrome.tabs.onActivated.addListener(({tabId}) => mouseUseTestActivations.push(tabId));
  });
  const base = ['--tab',String(orderId),'--origin',orders];
  const control = (op, doc, role, name, scope) => cli(op, ...base, '--document',doc, '--role',role,'--name', name,
    ...(scope ? ['--scope',scope] : []));
  const initial = await cli('snapshot', ...base);
  assert.equal(initial.data.elements.filter(item => item.role === 'button' && item.name === '筛选').length, 2);
  await assert.rejects(control('click',initial.document,'button','筛选'), /AMBIGUOUS/);
  assert.equal((await control('read',initial.document,'status','退款筛选')).data.text, '全部');

  for (let round = 0; round < 5; round++) {
    await control('click',initial.document,'button','重置示例');
    const start = performance.now();
    const {document: doc} = await cli('snapshot', ...base);
    await control('click',doc,'button','筛选','订单列表');
    const menu = await cli('snapshot', ...base);
    assert.ok(menu.data.elements.some(x => x.name === '待处理' && x.scope === '订单列表'));
    await control('click',menu.document,'button','待处理','订单列表');
    const result = await control('read',doc,'status','当前筛选','订单列表');
    observations.push(Math.round(performance.now() - start));
    assert.equal(result.data.text,'待处理');
    assert.equal((await control('read',doc,'status','退款筛选')).data.text, '全部');
    assert.equal(await activeTab(), foregroundId);
  }
  const activated = await worker.evaluate(() => mouseUseTestActivations);
  assert.deepEqual(activated, []);

  await target.reload();
  await assert.rejects(control('click',initial.document,'button','筛选','订单列表'));
  const current = await cli('snapshot', ...base);
  assert.notEqual(current.document, initial.document);
  assert.equal((await control('read',current.document,'status','当前筛选')).data.text,'全部');

  await target.goto(orders + '/?delayed');
  await target.evaluate(() => {
    const decoy = document.createElement('button');
    decoy.textContent = '待处理';
    document.getElementById('returns-filter').after(decoy);
    window.orderClicks = [];
    document.querySelector('[aria-labelledby="orders-title"]').addEventListener('click', event => {
      if (event.target.matches('button')) window.orderClicks.push(event.target.id);
    });
  });
  const delayedPage = await cli('snapshot', ...base);
  const delayedClick = (name, ...wait) => cli('click', ...base, '--document', delayedPage.document,
    '--role', 'button', '--name', name, '--scope', '订单列表', ...wait);
  const asyncStart = performance.now();
  const menu = await delayedClick('筛选', '--wait-role', 'button', '--wait-name', '待处理', '--wait-scope', '订单列表');
  assert.equal(menu.document, delayedPage.document);
  assert.equal(menu.data.name, '筛选');
  assert.equal(menu.observed.name, '待处理');
  assert.equal(menu.observed.scope, '订单列表');
  const receipt = await delayedClick('待处理', '--wait-role', 'status', '--wait-name', '当前筛选',
    '--wait-scope', '订单列表', '--wait-text', '待处理');
  assert.equal(receipt.observed.text, '待处理');
  const delayedMilliseconds = Math.round(performance.now() - asyncStart);
  assert.deepEqual(await target.evaluate(() => window.orderClicks), ['orders-filter','pending']);
  assert.equal((await control('read',delayedPage.document,'status','退款筛选')).data.text, '全部');

  await assert.rejects(delayedClick('筛选', '--wait-role', 'button', '--wait-name', '不存在的选项',
    '--wait-timeout-ms', '150'), /WAIT_TIMEOUT/);
  assert.deepEqual(await target.evaluate(() => window.orderClicks), ['orders-filter','pending','orders-filter']);

  // After navigation, the new document will have exactly the requested result. It must not
  // satisfy a readback that belongs to the previous document.
  await target.evaluate(() => {
    document.getElementById('orders-filter').onclick = () => { location.href = '/?replacement'; };
  });
  await assert.rejects(delayedClick('筛选', '--wait-role', 'status', '--wait-name', '当前筛选',
    '--wait-text', '全部'));
  await target.waitForURL('**/?replacement');
  const replacement = await cli('snapshot', ...base);
  assert.notEqual(replacement.document, delayedPage.document);
  assert.equal((await control('read',replacement.document,'status','当前筛选')).data.text, '全部');
  assert.equal(await activeTab(), foregroundId);
  assert.deepEqual(await worker.evaluate(() => mouseUseTestActivations), []);

  await target.close();
  target = await context.newPage();
  await target.goto(orders);
  const reopened = (await cli('tabs')).find(tab => tab.origin === orders);
  assert.ok(reopened && reopened.tab !== orderId);
  const newBase = ['--tab',String(reopened.tab),'--origin',orders];
  const newDocument = await cli('snapshot', ...newBase);
  assert.equal((await cli('read', ...newBase, '--document',newDocument.document, '--role','status',
    '--name','当前筛选')).data.text, '全部');
  await popupToggle(target, browserSession, id, '撤销网站授权');
  await until(async () => !(await cli('tabs')).length, 'per-site revocation');
  await assert.rejects(cli('click', ...newBase, '--document',newDocument.document, '--role','button',
    '--name','筛选','--scope','订单列表'));
  console.log(JSON.stringify({browser:await browserSession.send('Browser.getVersion').then(x=>x.product),
    completed: observations.length, milliseconds: observations,
    medianMs:[...observations].sort((a,b)=>a-b)[2], activationsDuringBenchmark: activated.length,
    delayedMilliseconds,
    checks:['native roundtrip','same-name order/returns','sibling port denied','stale document rejected',
      'delayed option and text observed','one click on wait timeout','wait pinned across navigation',
      'grant via extension popup','grant survives tab closing/reopening','revoked access denied']},null,2));
} finally {
  if (context) await context.close();
  for (const server of servers) await new Promise(resolve => server.close(resolve));
  await rm(temp,{recursive:true,force:true});
}
