import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {withSandbox} from './sandbox.mjs';
import {streamClient} from '../support/stream-client.mjs';

const output = path.resolve(process.argv[2] || 'benchmarks/complex-' + Date.now());
const report = await withSandbox(async s => {
  const sameSite = await s.open('<button>Only behind external parent</button>', 'Nested document');
  // A different port has the same browser host permission, but a different exact origin.
  const foreign = createServer((req, res) => {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    res.end('<button>Other origin</button><iframe src="' + sameSite.page.url() + '"></iframe>');
  });
  foreign.listen(0, '127.0.0.1');
  await once(foreign, 'listening');
  const stream = streamClient(s);
  try {
    const {page, base} = await s.open(`<section aria-label="Main controls"><button>Apply</button><button id="reload">Refresh cabin</button></section>
      <header><button id="siteSearch">Search</button></header><form><button type="button" id="flightSearch">Search</button><output aria-label="Result"></output></form>
      <div id="host"></div><iframe title="Cabin selector" id="cabin"></iframe>`, 'Complex controls');
    await page.evaluate(async port => {
      window.audit = [];
      document.querySelector('button').onclick = () => window.audit.push('main');
      document.querySelector('#siteSearch').onclick = () => window.audit.push('site search');
      document.querySelector('#flightSearch').onclick = event => {
        window.audit.push('flight search');
        event.target.form.querySelector('output').textContent = 'Flights found';
      };
      const shadow = document.querySelector('#host').attachShadow({mode:'open'});
      shadow.innerHTML = '<section aria-label="Component controls"><button>Apply</button><output aria-label="Selection">initial</output></section>';
      shadow.querySelector('button').onclick = () => {
        window.audit.push('shadow');
        shadow.querySelector('output').textContent = 'component selected';
      };
      const cabin = document.querySelector('#cabin');
      const child = '<button onclick="parent.audit.push(\'frame\');document.querySelector(\'output\').textContent=\'frame selected\'">Apply</button><output aria-label="Selection">initial</output><label>Traveler<input></label>';
      window.replaceCabin = () => new Promise(resolve => {
        cabin.onload = resolve;
        cabin.srcdoc = child;
      });
      document.querySelector('#reload').onclick = () => {
        window.audit.push('refresh');
        window.replaceCabin();
      };
      await window.replaceCabin();
      async function embed(parent, options) {
        const frame = document.createElement('iframe');
        for (const [key,value] of Object.entries(options)) frame.setAttribute(key, value);
        await new Promise(resolve => { frame.onload = resolve; parent.append(frame); });
      }
      await embed(cabin.contentDocument.body, {title:'Nested cabin', srcdoc:'<button onclick="top.audit.push(\'nested\')">Inside nested cabin</button>'});
      await embed(document.body, {title:'Foreign', src:'http://127.0.0.1:' + port});
      await embed(document.body, {title:'Opaque', sandbox:'', srcdoc:'<button>Inside opaque sandbox</button>'});
      await embed(document.body, {title:'Hidden frame', hidden:'', srcdoc:'<button>Hidden frame control</button>'});
    }, foreign.address().port);
    await s.park();
    await s.watchFocus();
    const tests = [];
    let doc;
    const snapshot = async (...args) => stream.command('snapshot', ...base, ...args);
    const op = (operation, role, name, ...args) =>
      stream.command(operation, ...base, '--document', doc, '--role', role, '--name', name, ...args);
    async function check(name, expectedClicks, verify) {
      const before = await page.evaluate(() => window.audit.length);
      await verify();
      const events = await page.evaluate(start => window.audit.slice(start), before);
      assert.deepEqual(events, expectedClicks, name);
      tests.push({name, events});
    }

    await check('List matching controls across main document, component and frame', [], async () => {
      const snap = await snapshot('--role','button','--name','Apply');
      doc = snap.document;
      assert.equal(snap.data.elements.length, 3);
      for (const scope of ['Main controls','Component controls','Cabin selector'])
        assert.ok(snap.data.elements.some(item => item.scope?.includes(scope)), scope);
    });
    await check('Unscoped duplicate rejected before clicking', [], () =>
      assert.rejects(op('click','button','Apply'), /AMBIGUOUS/));
    await check('Two Search buttons have different observable ancestor roles', [], async () => {
      const snap = await snapshot('--role','button','--name','Search');
      assert.equal(snap.data.elements.length, 2);
      assert.equal(snap.data.elements.filter(item => item.scopeRoles?.includes('form')).length, 1);
      await assert.rejects(op('click','button','Search'), /AMBIGUOUS/);
    });
    await check('Submit the unnamed flight form and read its own result', ['flight search'], async () => {
      const clicked = await op('click','button','Search','--scope-role','form','--wait-role','status',
        '--wait-name','Result','--wait-scope-role','form','--wait-text','Flights found');
      assert.equal(clicked.observed.text, 'Flights found');
    });
    for (const [scope, event, text] of [
      ['Component controls','shadow','component selected'], ['Cabin selector','frame','frame selected'],
    ]) {
      await check('Click and observe in ' + scope, [event], async () => {
        const clicked = await op('click','button','Apply','--scope',scope,'--wait-role','status',
          '--wait-name','Selection','--wait-scope',scope,'--wait-text',text);
        assert.equal(clicked.observed.text, text);
      });
    }
    await check('Click independently in main document', ['main'], () => op('click','button','Apply','--scope','Main controls'));
    await check('Fill and read child input', [], async () => {
      await op('fill','textbox','Traveler','--scope','Cabin selector','--value','Alex');
      assert.equal((await op('read','textbox','Traveler','--scope','Cabin selector')).data.value, 'Alex');
      assert.equal(await page.frameLocator('#cabin').getByLabel('Traveler').inputValue(), 'Alex');
    });
    await check('Click in nested same-origin frame', ['nested'], () => op('click','button','Inside nested cabin','--scope','Nested cabin'));
    for (const [label, boundary] of [
      ['Other origin', 'other port'], ['Only behind external parent','same-origin grandchild behind other port'],
      ['Inside opaque sandbox','opaque sandbox'], ['Hidden frame control','hidden iframe'],
    ]) {
      await check('Exclude ' + boundary, [], async () => {
        // Confirm the fixture actually mounted the control independently of Mouse Use.
        let count = 0;
        for (const frame of page.frames()) count += await frame.getByText(label, {exact:true}).count();
        assert.ok(count > 0);
        assert.equal((await snapshot('--role','button','--name',label)).data.elements.length, 0);
      });
    }
    const previous = (await snapshot('--role','button','--name','Apply')).document;
    await page.evaluate(() => window.replaceCabin());
    doc = previous;
    const stale = /过期|已改变|STALE|changed|重新.*快照/i;
    await check('Old snapshot rejected after child reload', [], () =>
      assert.rejects(op('click','button','Apply','--scope','Cabin selector'), stale));
    const fresh = (await snapshot('--role','button','--name','Apply')).document;
    await check('Refresh does not revive the old snapshot', [], () =>
      assert.rejects(op('click','button','Apply','--scope','Cabin selector'), stale));
    doc = fresh;
    await check('Fresh snapshot operates on replacement document', ['frame'], () =>
      op('click','button','Apply','--scope','Cabin selector'));
    await check('Child reload during observation cannot confirm a replacement result', ['refresh'], () =>
      assert.rejects(op('click','button','Refresh cabin','--wait-role','status','--wait-name','Selection',
        '--wait-scope','Cabin selector','--wait-text','initial'), stale));
    const focus = await s.focus();
    assert.deepEqual(focus, {unchanged:true, activations:0});
    return {browser:s.browserVersion, finished:new Date().toISOString(), tests, focus};
  } finally {
    try { await stream.close(); }
    finally { await new Promise(resolve => foreign.close(resolve)); }
  }
});
await mkdir(output, {recursive:true});
const file = path.join(output, (process.env.MOUSE_USE_TEST_BROWSER || 'chrome') + '.json');
await writeFile(file, JSON.stringify(report,null,2) + '\n', {flag:'wx'});
console.log(report.browser, report.tests.length + ' checks passed', file);
