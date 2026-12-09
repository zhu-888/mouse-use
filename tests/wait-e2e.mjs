import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {withSandbox} from './bench/sandbox.mjs';
import {streamClient} from './support/stream-client.mjs';

const orders = await readFile(new URL('./fixtures/orders.html', import.meta.url), 'utf8');

await withSandbox(async sandbox => {
  const {page, base} = await sandbox.open(orders);
  const stream = streamClient(sandbox);
  try {
    const snapshot = await stream.command('snapshot', ...base);
    const wait = (doc, ...criteria) => stream.command('wait', ...base, '--document', doc, ...criteria);
    const status = ['--role', 'status', '--name', '当前筛选', '--scope', '订单列表'];
    const current = await wait(snapshot.document, ...status, '--text', '全部');
    assert.equal(current.document, snapshot.document);
    assert.equal(current.observed.text, '全部', 'reading a user-selected tab is allowed');

    await sandbox.park();
    await sandbox.watchFocus();
    await page.evaluate(() => {
      const otherPending = document.createElement('button');
      otherPending.textContent = '待处理';
      document.querySelector('[aria-labelledby="returns-title"]').append(otherPending);
      const input = document.createElement('input');
      input.setAttribute('aria-label', '订单号');
      document.querySelector('main').append(input);
      window.waitInputEvents = [];
      for (const type of ['click', 'focusin', 'input', 'change']) {
        document.addEventListener(type, () => window.waitInputEvents.push(type), true);
      }
    });

    // Apply the update from the test runner to avoid background tab timer throttling.
    const [button] = await Promise.all([
      wait(snapshot.document, '--role', 'button', '--name', '待处理', '--scope', '订单列表'),
      delay(200).then(() => page.evaluate(() => { document.querySelector('#options').hidden = false; })),
    ]);
    assert.equal(button.observed.name, '待处理');
    assert.equal(button.observed.scope, '订单列表');
    await assert.rejects(wait(snapshot.document, '--role', 'button', '--name', '待处理'), /AMBIGUOUS/);

    const [field] = await Promise.all([
      wait(snapshot.document, '--role', 'textbox', '--name', '订单号', '--value', 'A123'),
      delay(200).then(() => page.evaluate(() => { document.querySelector('input').value = 'A123'; })),
    ]);
    assert.equal(field.observed.value, 'A123');
    await assert.rejects(wait(snapshot.document, ...status, '--text', '待处理', '--timeout-ms', '180'), error => {
      assert.match(error.message, /WAIT_TIMEOUT/);
      assert.doesNotMatch(error.message, /点击已发出/);
      return true;
    });
    const events = await page.evaluate(() => window.waitInputEvents);
    assert.deepEqual(events, []);

    // Only the replacement document has the requested state. The old request
    // must fail instead of reading through the navigation or waiting until timeout.
    await page.evaluate(() => { document.querySelector('#result').value = '已完成'; });
    await Promise.all([
      assert.rejects(wait(snapshot.document, ...status, '--text', '全部'), error => {
        assert.match(error.message, /document|frame|页面|凭据/i);
        assert.doesNotMatch(error.message, /WAIT_TIMEOUT|点击已发出/);
        return true;
      }),
      delay(200).then(() => page.reload()),
    ]);
    const replacement = await stream.command('snapshot', ...base);
    assert.notEqual(replacement.document, snapshot.document);
    assert.equal((await wait(replacement.document, ...status, '--text', '全部')).observed.text, '全部');

    // Revoking the exact origin must interrupt an already pending observation.
    const worker = sandbox.context.serviceWorkers()[0];
    await Promise.all([
      assert.rejects(wait(replacement.document, ...status, '--text', '待处理'), /授权|permission|grant/i),
      delay(200).then(() => worker.evaluate(origin => chrome.storage.local.remove('site:' + origin), sandbox.origin)),
    ]);
    assert.deepEqual(await sandbox.focus(), {unchanged:true, activations:0});
    console.log(sandbox.browserVersion, 'wait passed: delayed button and input value, timeout, document replacement,',
      'revocation, zero input events and zero tab activations');
  } finally {
    await stream.close();
  }
});
