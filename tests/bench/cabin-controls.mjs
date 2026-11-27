import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {withSandbox} from './sandbox.mjs';
import {streamClient} from '../support/stream-client.mjs';

const output = path.resolve(process.argv[2] || 'benchmarks/cabin-' + Date.now());
const report = await withSandbox(async s => {
  const {page, base} = await s.open(`
    <form aria-label="Manage trip">
      <div tabindex="0" role="combobox" aria-label="Cabin" aria-expanded="false">Choose cabin</div>
      <div id="menu" hidden></div>
      <output aria-label="Selection"></output>
    </form>`, 'Cabin choices');
  await page.evaluate(() => {
    const combo = document.querySelector('[role=combobox]');
    const menu = document.getElementById('menu');
    const status = document.querySelector('output');
    window.resetCabins = names => {
      combo.blur();
      combo.setAttribute('aria-expanded','false');
      menu.hidden = true;
      status.textContent = '1 x Economy';
      window.events = [];
      menu.replaceChildren(...names.map(name => {
        const row = document.createElement('div');
        const label = document.createElement('span');
        const button = document.createElement('button');
        label.textContent = name;
        button.type = 'button';
        button.innerHTML = '<svg aria-hidden="true" width="12" height="12"><circle r="5" cx="6" cy="6"/></svg>';
        button.onclick = () => {
          window.events.push('click ' + name);
          status.textContent = '1 x ' + name;
        };
        row.append(label,button);
        return row;
      }));
    };
    combo.onfocus = () => {
      window.events.push('focus');
      combo.setAttribute('aria-expanded','true');
      menu.hidden = false;
    };
    combo.onclick = () => window.events.push('click combobox');
  });
  await s.park();
  await s.watchFocus();
  const stream = streamClient(s);
  try {
    const runs = [];
    const snapshot = (...flags) => stream.command('snapshot', ...base, ...flags);
    const blankButton = ['--role','button','--name',''];
    async function openMenu(names) {
      await page.evaluate(labels => window.resetCabins(labels), names);
      const doc = (await snapshot('--role','combobox','--name','Cabin')).document;
      const focused = await stream.command('focus', ...base,'--document',doc,'--role','combobox','--name','Cabin');
      assert.equal(focused.data.expanded, true);
      assert.deepEqual(await page.evaluate(() => window.events), ['focus']);
      return doc;
    }
    const cabins = ['Economy','Business','Business Suite'];
    for (let a=0; a<cabins.length; a++) {
      const others = cabins.filter(name => name !== cabins[a]);
      for (const order of [[cabins[a], ...others], [cabins[a], ...others.slice().reverse()]]) {
        const doc = await openMenu(order);
        const rows = (await snapshot(...blankButton)).data.elements;
        assert.deepEqual(rows.map(button => button.rowText), order);
        assert.ok(rows.every(button => button.name === ''));
        const receipt = await stream.command('click', ...base,'--document',doc,...blankButton,'--row-text','Business',
          '--wait-role','status','--wait-name','Selection','--wait-text','1 x Business');
        const events = await page.evaluate(() => window.events);
        assert.deepEqual(events, ['focus','click Business']);
        assert.equal(receipt.observed.text, '1 x Business');
        runs.push({order, events, observed:receipt.observed.text});
      }
    }
    const rejections = [];
    for (const [names, expectedError] of [
      [['Business Suite','Economy'],/NOT_FOUND/],
      [['Business','Business Suite','Business'],/AMBIGUOUS/],
    ]) {
      const doc = await openMenu(names);
      await assert.rejects(stream.command('click', ...base,'--document',doc,...blankButton,'--row-text','Business'),expectedError);
      const state = await page.evaluate(() => ({events:window.events, cabin:document.querySelector('output').textContent}));
      assert.deepEqual(state,{events:['focus'], cabin:'1 x Economy'});
      rejections.push({names, error:expectedError.source, ...state});
    }
    await openMenu(cabins);
    await page.evaluate(async () => {
      const child = document.createElement('iframe');
      child.title = 'Second cabin';
      child.srcdoc = '<div><span>Business</span><button type="button" aria-pressed="false"></button></div>';
      await new Promise(resolve => { child.onload = resolve; document.body.append(child); });
      const button = child.contentDocument.querySelector('button');
      button.onclick = () => {
        window.events.push('child click');
        button.setAttribute('aria-pressed','true');
      };
    });
    const duplicate = await snapshot(...blankButton,'--row-text','Business');
    assert.equal(duplicate.data.elements.length, 2);
    const click = (...args) => stream.command('click', ...base,'--document',duplicate.document,...blankButton,'--row-text','Business',...args);
    await assert.rejects(click(),/AMBIGUOUS/);
    const inFrame = await click('--scope','Second cabin','--wait-role','button','--wait-name','',
      '--wait-row-text','Business','--wait-scope','Second cabin');
    assert.equal(inFrame.observed.pressed, true);
    const frameEvents = await page.evaluate(() => window.events);
    assert.deepEqual(frameEvents,['focus','child click']);
    const focus = await s.focus();
    assert.deepEqual(focus,{unchanged:true, activations:0});
    return {browser:s.browserVersion, finished:new Date().toISOString(), runs, rejections, frameEvents, focus};
  } finally { await stream.close(); }
});
await mkdir(output,{recursive:true});
const file = path.join(output,(process.env.MOUSE_USE_TEST_BROWSER || 'chrome') + '.json');
await writeFile(file, JSON.stringify(report,null,2) + '\n',{flag:'wx'});
console.log(report.browser, report.runs.length, 'orders and', report.rejections.length, 'rejections passed', file);
