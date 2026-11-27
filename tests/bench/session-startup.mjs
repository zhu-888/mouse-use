import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {withSandbox} from './sandbox.mjs';
import {comparisonTask, sortByControl} from './compare.mjs';
import {streamClient} from '../support/stream-client.mjs';

const output = path.resolve(process.argv[2] || 'benchmarks/startup-' + Date.now());
await mkdir(output, {recursive:true});
const started = new Date().toISOString();
const data = await withSandbox(async s => {
  const {page, base} = await s.open(await readFile(new URL('./sort.html',import.meta.url),'utf8'), 'Cold and warm task');
  await s.park();
  const warm = streamClient(s);
  const samples = [];
  try {
    // Warm up both the extension in this document and the long-lived client.
    const practice = comparisonTask(5999);
    await page.evaluate(f => window.resetFlightTable(f),practice.fixture);
    await sortByControl(warm.command, base, practice.label);
    for (let i = 0; i < 24; i++) {
      const task = comparisonTask(6000 + i);
      const order = i % 2 === 0 ? ['new-client','existing-client'] : ['existing-client','new-client'];
      for (const mode of order) {
        const client = mode === 'new-client' ? streamClient(s) : warm;
        await page.evaluate(f => window.resetFlightTable(f), task.fixture);
        await page.evaluate(() => document.querySelector('main').offsetHeight);
        await s.watchFocus();
        const t = performance.now();
        let observed, error;
        try { observed = await sortByControl(client.command,base,task.label); }
        catch (e) { error = String(e.message); }
        const ms = performance.now() - t;
        const focus = await s.focus();
        const audit = await page.evaluate(() => window.auditFlightTable());
        const exit = mode === 'new-client' ? await client.close() : undefined;
        const ok = !error && isDeepStrictEqual(observed, task.expected) &&
          isDeepStrictEqual(audit.rows, task.expected) && isDeepStrictEqual(audit.clicks, [task.operation]) &&
          focus.unchanged && focus.activations === 0 && (exit === undefined || exit === 0);
        samples.push({round:i+1, mode, operation:task.operation, ms, readyMs:mode === 'new-client' ? client.readyMs : undefined,
          exit, ok, error, expected:task.expected, observed, audit, focus});
      }
    }
  } finally {
    if (await warm.close() !== 0) throw new Error('Warm client failed to close cleanly');
  }
  return {started, finished:new Date().toISOString(), browser:s.browserVersion, samples,
    timing:'Existing isolated browser, already-authorized tab and warm extension. Fresh process each new-client sample; same process across existing-client samples. Elapsed includes a targeted snapshot, one click and full-order readback. Pairs alternate order; fixture reset, independent audit and client shutdown excluded.'};
});
await writeFile(path.join(output,'startup.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
console.log('Startup samples: %d/%d verified', data.samples.filter(x=>x.ok).length,data.samples.length);
if (data.samples.some(x=>!x.ok)) process.exitCode = 1;
