import assert from 'node:assert/strict';
import {withSandbox} from './bench/sandbox.mjs';
import {until} from './support/chrome.mjs';

// Test through the real CLI and native host. All browser surfaces are headless
// and disposable; these events describe Chromium focus, not macOS app focus.
await withSandbox(async sandbox => {
  const {cli, context, origin} = sandbox;
  const worker = context.serviceWorkers()[0];
  const sentinel = context.pages().find(page => page.url() === 'about:blank');
  const source = await sandbox.open(`<!doctype html><title>Private report</title>
    <label>Customer <input></label>
    <button onclick="result.value='updated'">Update</button>
    <button onclick="result.value=window.open('/opened')?'opened':'blocked'">Popup</button>
    <output id="result" aria-label="Status">initial</output>`);
  const initial = await cli('snapshot', ...source.base);
  const selected = [...source.base, '--document', initial.document];
  await assert.rejects(cli('click', ...selected, '--role', 'button', '--name', 'Update'), /FOREGROUND_TAB/);
  assert.equal((await cli('read', ...selected, '--role', 'status', '--name', 'Status')).data.text, 'initial');

  await sandbox.park();
  await sentinel.setContent('<label>Foreground draft <input value="meeting notes"></label>');
  await sentinel.evaluate(() => {
    const input = document.querySelector('input');
    input.focus();
    input.setSelectionRange(2, 7);
    globalThis.interruptions = [];
    for (const event of ['blur', 'visibilitychange']) {
      window.addEventListener(event, () => globalThis.interruptions.push(event), true);
    }
  });
  const focusedWindow = await worker.evaluate(async () => {
    globalThis.focusChanges = {tabs: [], windows: [], created: []};
    chrome.tabs.onActivated.addListener(event => focusChanges.tabs.push(event.tabId));
    chrome.windows.onFocusChanged.addListener(id => focusChanges.windows.push(id));
    chrome.windows.onCreated.addListener(win => focusChanges.created.push(win.id));
    return (await chrome.windows.getLastFocused()).id;
  });
  const ids = () => worker.evaluate(async () => (await chrome.tabs.query({})).map(tab => tab.id));
  const previousTabs = await ids();
  // The browser host permission covers all ports; the exact origin grant doesn't.
  const ungranted = new URL(origin);
  ungranted.port = ungranted.port === '41973' ? '41974' : '41973';
  await assert.rejects(cli('open', '--url', ungranted.href), /授权|permission|grant/i);
  assert.deepEqual(await ids(), previousTabs);

  const opened = await cli('open', '--url', source.page.url());
  assert.equal(opened.active, false);
  assert.equal(opened.origin, origin);
  assert.ok(!previousTabs.includes(opened.tab));
  const base = ['--tab', String(opened.tab), '--origin', origin];
  const page = await until(async () => {
    const state = await cli('snapshot', ...base);
    return state.data.elements.some(el => el.role === 'button' && el.name === 'Update') && state;
  }, 'new background page ready');
  const pinned = [...base, '--document', page.document];
  await cli('focus', ...pinned, '--role', 'textbox', '--name', 'Customer');
  await cli('fill', ...pinned, '--role', 'textbox', '--name', 'Customer', '--value', 'Ada');
  assert.equal((await cli('read', ...pinned, '--role', 'textbox', '--name', 'Customer')).data.value, 'Ada');
  const click = (name, expected) => cli('click', ...pinned, '--role', 'button', '--name', name,
    '--wait-role', 'status', '--wait-name', 'Status', '--wait-text', expected);
  assert.equal((await click('Update', 'updated')).observed.text, 'updated');
  assert.equal((await click('Popup', 'blocked')).observed.text, 'blocked');

  const finalTabs = await ids();
  assert.deepEqual(finalTabs.filter(id => id !== opened.tab), previousTabs);
  assert.equal(finalTabs.length, previousTabs.length + 1);
  const browser = await worker.evaluate(async id => {
    const tab = await chrome.tabs.get(id);
    return {active: tab.active, focusedWindow: (await chrome.windows.getLastFocused()).id,
      changes: globalThis.focusChanges};
  }, opened.tab);
  assert.deepEqual(browser, {active:false, focusedWindow, changes:{tabs:[], windows:[], created:[]}});
  const draft = await sentinel.evaluate(() => {
    const input = document.querySelector('input');
    return {focused:document.hasFocus() && document.activeElement === input, value:input.value,
      selection:[input.selectionStart, input.selectionEnd], interruptions:globalThis.interruptions};
  });
  assert.deepEqual(draft, {focused:true, value:'meeting notes', selection:[2, 7], interruptions:[]});
  console.log(JSON.stringify({browser:sandbox.browserVersion, headless:true, foregroundDraft:draft,
    events:browser.changes, inactiveTabCreated:true, defaultPopupBlocked:true}));
}, {blockPopups:true});
