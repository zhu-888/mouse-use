import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {withSandbox} from './bench/sandbox.mjs';
import {until} from './support/chrome.mjs';

const execute = promisify(execFile);
const post = `import json,sys
from native.mouse_use import request
from native.transport import runtime_dir,session_paths
sessions=session_paths(runtime_dir(sys.argv[1]),sys.argv[2])
assert len(sessions)==1
print(json.dumps(request(next(iter(sessions.values())),json.loads(sys.argv[3]))))
`;

await withSandbox(async s => {
  const worker = s.context.serviceWorkers()[0];
  const raw = async data => JSON.parse((await execute(process.env.MOUSE_USE_TEST_PYTHON || 'python3',
    ['-B','-c',post,s.runtimeDir,s.browser,JSON.stringify(data)])).stdout);
  const task = 'a'.repeat(32);
  const start = (id = task) => raw({op:'groupStart', task:id, origin:s.origin});
  const end = (id = task) => raw({op:'groupEnd', task:id});
  const get = id => worker.evaluate(id => chrome.tabs.get(id).catch(() => null), id);
  const group = id => worker.evaluate(id => chrome.tabGroups.get(id), id);

  const manual = await s.open('<title>Manually grouped</title><button>Go</button>');
  const own = await worker.evaluate(async id => {
    const group = await chrome.tabs.group({tabIds:id});
    await chrome.tabGroups.update(group, {title:'Mouse Use',color:'red'});
    return group;
  }, manual.tab);
  await s.park();
  await s.watchFocus();
  const work = await s.cli('open','--url',manual.page.url());
  const grouped = await get(work.tab);
  assert.equal(grouped.active, false);
  assert.notEqual(grouped.groupId, -1);
  assert.notEqual(grouped.groupId, own);
  assert.equal((await group(grouped.groupId)).title, 'Mouse Use');
  assert.equal((await group(own)).color, 'red');
  assert.equal((await get(manual.tab)).groupId, own);

  const first = await start();
  assert.equal(first.visible, true);
  assert.deepEqual(await start(), first);
  assert.equal((await get(first.tab)).groupId, grouped.groupId);
  const page = await until(() => s.context.pages().find(p => p.url().endsWith('group-status.html#' + task)), 'task marker');
  await page.waitForFunction(() => document.querySelector('#activity')?.textContent === '正在后台操作网页');
  assert.equal(await page.locator('#site').textContent(), s.origin);
  assert.deepEqual(await s.focus(), {unchanged:true, activations:0});
  await page.bringToFront(); // User is inspecting the marker in this disposable browser.
  assert.equal((await end()).ended, true);
  await page.waitForFunction(() => document.querySelector('#activity').textContent === '当前没有活动任务');
  assert.equal((await get(first.tab)).active, true);

  await s.park();
  await s.watchFocus();
  const secondId = 'b'.repeat(32);
  const second = await start(secondId);
  const secondPage = await until(() => s.context.pages().find(p => p.url().endsWith(secondId)), 'second marker');
  await secondPage.goto(manual.page.url());
  assert.deepEqual(await start(secondId), {visible:false, reason:'status-closed'});
  await end(secondId);
  assert.equal((await get(second.tab)).url, manual.page.url());

  const movedId = 'd'.repeat(32);
  const moved = await start(movedId);
  await worker.evaluate(({id, groupId}) => chrome.tabs.group({tabIds:id, groupId}), {id:moved.tab, groupId:own});
  assert.deepEqual(await start(movedId), {visible:false, reason:'status-ungrouped'});
  await end(movedId);
  assert.equal((await get(moved.tab)).groupId, own);

  const pinnedId = 'e'.repeat(32);
  const pinned = await start(pinnedId);
  await worker.evaluate(id => chrome.tabs.update(id, {pinned:true}), pinned.tab);
  await end(pinnedId);
  assert.equal((await get(pinned.tab)).pinned, true);

  const expiredId = 'c'.repeat(32);
  const expired = await start(expiredId);
  const key = 'mouse-use-task:' + expiredId;
  await worker.evaluate(async key => {
    const state = (await chrome.storage.session.get(key))[key];
    await chrome.storage.session.set({[key]:{...state, expires:Date.now() - 1}});
    await chrome.alarms.create(key, {when:Date.now() + 1});
  }, key);
  await until(async () => !await get(expired.tab), 'expired task tab removed');
  assert.deepEqual(await s.focus(), {unchanged:true, activations:0});
  console.log(s.browserVersion, 'native tab group, idempotent mirror, preserved manual group, selected or repurposed markers, and lease expiry passed');
});
