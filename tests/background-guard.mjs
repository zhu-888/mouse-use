import assert from 'node:assert/strict';
import {withSandbox} from './bench/sandbox.mjs';
import {until} from './support/chrome.mjs';

await withSandbox(async ({cli, context, open, park, watchFocus, focus, browserVersion}) => {
  const work = await open(`<title>Background guard</title>
    <button onclick="document.querySelector('output').textContent='Clicked'">Go</button>
    <label>Name<input></label>
    <label>Cabin<select><option>Economy</option><option>Business</option></select></label>
    <output aria-label="Result">Ready</output>`);
  const args = (op, doc, role, name, ...extra) =>
    [op, ...work.base, '--document', doc, '--role', role, '--name', name, ...extra];
  const result = doc => cli(...args('read', doc, 'status', 'Result')).then(r => r.data.text);
  await park();
  const doc = (await cli('snapshot', ...work.base)).document;
  await work.page.bringToFront();
  const writes = [
    args('click', doc, 'button', 'Go'),
    args('click', doc, 'button', 'Go', '--wait-role', 'status', '--wait-name', 'Result', '--wait-text', 'Clicked'),
    args('focus', doc, 'textbox', 'Name'),
    args('fill', doc, 'textbox', 'Name', '--value', 'X'),
    args('select', doc, 'combobox', 'Cabin', '--value', 'Business'),
  ];
  for (const command of writes) await assert.rejects(cli(...command), /FOREGROUND_TAB/);
  const selected = async id => (await cli('tabs')).find(t => t.tab === id).active;
  assert.equal(await selected(work.tab), true);
  assert.equal((await cli('snapshot', ...work.base)).document, doc);
  assert.equal(await result(doc), 'Ready');
  assert.deepEqual(await work.page.evaluate(() => [
    document.querySelector('input').value, document.querySelector('select').value, document.activeElement.tagName,
  ]), ['', 'Economy', 'BODY']);

  await park();
  await watchFocus();
  assert.equal(await selected(work.tab), false);
  await cli(...writes[0]);
  assert.equal(await result(doc), 'Clicked');
  assert.deepEqual(await focus(), {unchanged:true, activations:0});

  // Tab.active is per window. The selected tab of another window is also protected.
  const worker = context.serviceWorkers()[0];
  const other = await worker.evaluate(async url => {
    const original = await chrome.windows.getLastFocused();
    const created = await chrome.windows.create({url, focused:false});
    await chrome.windows.update(original.id, {focused:true});
    return {tab:created.tabs[0].id, original:original.id};
  }, work.page.url());
  const otherPage = await until(() => context.pages().find(p => p !== work.page && p.url() === work.page.url()),
    'second window loaded the test page');
  await otherPage.waitForLoadState();
  assert.equal(await selected(other.tab), true);
  assert.equal(await worker.evaluate(async () => (await chrome.windows.getLastFocused()).id), other.original);
  const otherBase = ['--tab', String(other.tab), '--origin', work.origin];
  const otherDoc = (await cli('snapshot', ...otherBase)).document;
  await assert.rejects(cli('click', ...otherBase, '--document', otherDoc, '--role', 'button', '--name', 'Go'), /FOREGROUND_TAB/);
  assert.equal((await cli('read', ...otherBase, '--document', otherDoc, '--role', 'status', '--name', 'Result')).data.text, 'Ready');
  console.log(browserVersion, 'protected five foreground commands and the selected tab of a second window; background click completed with zero activations');
});
