import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {withSandbox} from './bench/sandbox.mjs';
import {until} from './support/chrome.mjs';
import {streamClient} from './support/stream-client.mjs';

// Both browsers are disposable. The regular-profile socket is genuinely absent
// at first and appears when the second browser registers its existing host.
const script = fileURLToPath(new URL('../native/mouse_use.py', import.meta.url));
let task;
try {
  await withSandbox(async ({context, origin, browserVersion}) => {
    await until(async () => (await task.command('activity')).visible, 'status group connected during task');
    const worker = context.serviceWorkers()[0];
    const marker = await worker.evaluate(async () => {
      const statusURL = chrome.runtime.getURL('group-status.html') + '#';
      const tabs = (await chrome.tabs.query({})).filter(tab => tab.url?.startsWith(statusURL));
      if (tabs.length !== 1) return null;
      const [tab] = tabs;
      return {id:tab.id, active:tab.active, group:(await chrome.tabGroups.get(tab.groupId)).title};
    });
    assert.ok(marker);
    assert.equal(marker.active, false);
    assert.equal(marker.group, 'Mouse Use');
    assert.equal((await task.command('tabs')).filter(tab => tab.origin === origin).length, 1);
    assert.equal(await task.close(), 0);
    task = undefined;
    await until(() => worker.evaluate(async id => !(await chrome.tabs.query({})).some(tab => tab.id === id),
      marker.id), 'status page removed after the same task ends');
    console.log(browserVersion, 'headless session stayed live across extension connection; inactive group created and cleaned up');
  }, {beforeBrowserLaunch:async ({browser, origin, socketDir, executablePath}) => {
    task = streamClient({spawnClient:() => spawn(process.env.MOUSE_USE_TEST_PYTHON || 'python3',
      ['-B', script, '--browser', browser, 'headless', '--url', origin + '/'], {
        stdio:['pipe', 'pipe', 'inherit'],
        env:{...process.env, MOUSE_USE_RUNTIME_DIR:socketDir, MOUSE_USE_HEADLESS_EXECUTABLE:executablePath},
      })});
    assert.deepEqual(await task.command('activity'), {visible:false, reason:'not-connected'});
  }});
} finally {
  await task?.close();
}
