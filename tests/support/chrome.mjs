import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

export async function testExecutable(browser) {
  const override = process.env.MOUSE_USE_TEST_EXECUTABLE || process.env.MOUSE_USE_TEST_CHROME;
  if (override) return override;
  if (browser === 'edge') return '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
  const preferred = chromium.executablePath();
  if (existsSync(preferred)) return preferred;
  const cache = path.join(homedir(), 'Library/Caches/ms-playwright');
  const entries = await readdir(cache).catch(() => []);
  const builds = entries.filter(name => /^chromium-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', {numeric:true}));
  for (const build of builds) {
    const binary = preferred.replace(/chromium-\d+/, build);
    if (existsSync(binary)) return binary;
  }
  throw new Error('Set MOUSE_USE_TEST_EXECUTABLE to a Chrome for Testing binary.');
}

export async function until(check, note) {
  const end = Date.now() + 12000;
  let detail;
  do {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) { detail = error; }
    await delay(90);
  } while (Date.now() < end);
  throw new Error('Timeout: ' + note + (detail ? ': ' + detail.message : ''));
}

export async function popupToggle(target, browserSession, id, expectedButton) {
  await target.bringToFront();
  const tabs = (await browserSession.send('Target.getTargets', {filter:[{type:'tab'}]})).targetInfos;
  const tabTarget = tabs.find(t => t.url === target.url());
  assert.ok(tabTarget, JSON.stringify(tabs));
  await browserSession.send('Extensions.triggerAction', {id, targetId:tabTarget.targetId});
  const popupUrl = 'chrome-extension://' + id + '/popup.html';
  const popup = await until(async () => (await browserSession.send('Target.getTargets')).targetInfos.find(t => t.url === popupUrl), 'extension action popup');
  const {sessionId} = await browserSession.send('Target.attachToTarget', {targetId:popup.targetId, flatten:false});
  let nextId = 1;
  async function evaluate(expression, userGesture = false) {
    const requestId = nextId++;
    const params = {expression, returnByValue:true, userGesture};
    return new Promise((resolve, reject) => {
      function finish(error, value) {
        clearTimeout(timer);
        browserSession.off('Target.receivedMessageFromTarget', receive);
        if (error) reject(error);
        else resolve(value);
      }
      function receive(event) {
        if (event.sessionId !== sessionId) return;
        const msg = JSON.parse(event.message);
        if (msg.id !== requestId) return;
        if (msg.error || msg.result?.exceptionDetails) finish(new Error(JSON.stringify(msg)));
        else finish(null, msg.result.result.value);
      }
      const timer = setTimeout(() => finish(new Error('Popup script timed out')), 3000);
      browserSession.on('Target.receivedMessageFromTarget', receive);
      browserSession.send('Target.sendMessageToTarget', {sessionId,
        message:JSON.stringify({id:requestId, method:'Runtime.evaluate', params})}).catch(err => finish(err));
    });
  }
  try {
    await until(async () => await evaluate("document.querySelector('#toggle-site:not([hidden])')?.textContent") === expectedButton, expectedButton);
    await evaluate("document.querySelector('#toggle-site').click()", true);
  } finally { await browserSession.send('Target.detachFromTarget', {sessionId}); }
}
