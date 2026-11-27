import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {withSandbox} from './bench/sandbox.mjs';
import {testExecutable, until} from './support/chrome.mjs';

const script = fileURLToPath(new URL('../native/mouse_use.py', import.meta.url));

// Use one disposable profile as the connected browser. A second real headless
// CLI can discover only that profile's private socket, never a personal browser.
await withSandbox(async s => {
  const worker = s.context.serviceWorkers()[0];
  const sentinel = s.context.pages().find(page => page.url() === 'about:blank');
  await s.park();
  await sentinel.setContent('<input value="notes in progress">');
  await sentinel.evaluate(() => {
    const draft = document.querySelector('input');
    draft.focus();
    draft.setSelectionRange(2, 6);
  });
  const groupOf = id => worker.evaluate(async id => {
    const tab = await chrome.tabs.get(id);
    const group = tab.groupId >= 0 ? await chrome.tabGroups.get(tab.groupId) : null;
    return {active:tab.active, group, url:tab.url};
  }, id);
  const ids = () => worker.evaluate(async () => (await chrome.tabs.query({})).map(tab => tab.id));
  await s.watchFocus();
  const manual = await worker.evaluate(async origin => {
    const tab = await chrome.tabs.create({url:origin + '/?manual', active:false});
    const groupId = await chrome.tabs.group({tabIds:[tab.id]});
    await chrome.tabGroups.update(groupId, {title:'Mouse Use', color:'red'});
    return {tabId:tab.id, groupId};
  }, s.origin);
  const first = await s.cli('open', '--url', s.origin + '/');
  const second = await s.cli('open', '--url', s.origin + '/');
  const work = await groupOf(first.tab);
  assert.equal(work.active, false);
  assert.ok(work.group, 'the newly opened work page must belong to a real browser group');
  assert.equal(work.group.title, 'Mouse Use');
  assert.notEqual(work.group.id, manual.groupId, 'never adopt a user group with the same name');
  assert.equal((await groupOf(second.tab)).group?.id, work.group.id);
  assert.equal((await groupOf(second.tab)).active, false);

  const existing = await worker.evaluate(async origin =>
    (await chrome.tabs.create({url:origin + '/?existing', active:false})).id, s.origin);
  assert.equal((await groupOf(existing)).group, null);
  for (const tab of [manual.tabId, existing]) {
    await until(() => s.cli('snapshot', '--tab', String(tab), '--origin', s.origin), 'existing work page snapshot');
  }
  assert.equal((await groupOf(manual.tabId)).group?.id, manual.groupId);
  assert.equal((await groupOf(existing)).group?.id, work.group.id);

  const baseline = new Set(await ids());
  const python = process.env.MOUSE_USE_TEST_PYTHON || 'python3';
  const hidden = spawn(python, ['-B', script, '--browser', s.browser, 'headless', '--url', s.origin + '/'],
    {stdio:['pipe', 'pipe', 'inherit'], env:{...process.env, MOUSE_USE_RUNTIME_DIR:s.runtimeDir,
      MOUSE_USE_HEADLESS_EXECUTABLE:await testExecutable(s.browser)}});
  const lines = createInterface({input:hidden.stdout});
  const exit = once(hidden, 'exit');
  try {
    const [line] = await Promise.race([
      once(lines, 'line', {signal:AbortSignal.timeout(45000)}),
      exit.then(([code, signal]) => { throw new Error('Windowless CLI exited before ready: ' + (code ?? signal)); }),
    ]);
    const ready = JSON.parse(line);
    assert.equal(ready.mode, 'headless');
    assert.ok(ready.activityGroup.visible || ready.activityGroup.reason === 'pending', JSON.stringify(ready.activityGroup));
    const marker = await until(async () => {
      const created = (await ids()).filter(id => !baseline.has(id));
      assert.ok(created.length <= 1, 'only one status tab may be added for this task');
      if (!created.length) return false;
      const info = await groupOf(created[0]);
      return info.group && {...info, tab:created[0]};
    }, 'visible browser status group');
    assert.equal(marker.active, false);
    assert.notEqual(marker.group.id, manual.groupId);
    assert.equal(marker.group.id, work.group.id);
    assert.equal(marker.group.title, 'Mouse Use');
    assert.ok(marker.url.startsWith('chrome-extension://'), 'the marker should not load the website again');
    const status = await until(() => s.context.pages().find(page => page.url() === marker.url), 'status tab document');
    await until(async () => await status.locator('#activity').textContent() === '正在后台操作网页' &&
      await status.locator('#site').textContent() === s.origin, 'activity and page origin');
    hidden.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
    await until(async () => !(await ids()).includes(marker.tab), 'temporary status tab removed at EOF');
  } finally {
    lines.close();
    if (hidden.exitCode === null && hidden.signalCode === null) hidden.kill();
    await exit;
  }
  assert.deepEqual(new Set(await ids()), baseline);
  assert.equal((await groupOf(first.tab)).group?.id, work.group.id);
  const original = await groupOf(manual.tabId);
  assert.equal(original.group.id, manual.groupId);
  assert.equal(original.group.color, 'red');
  assert.equal(original.group.title, 'Mouse Use');
  assert.deepEqual(await s.focus(), {unchanged:true, activations:0});
  const draft = await sentinel.evaluate(() => {
    const element = document.querySelector('input');
    return [document.activeElement === element, element.value, element.selectionStart, element.selectionEnd];
  });
  assert.deepEqual(draft, [true, 'notes in progress', 2, 6]);
  console.log(s.browserVersion, 'two background pages in one owned group; a hidden task created and removed its status tab; manual group and foreground draft preserved');
});
