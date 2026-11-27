import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {streamClient} from '../support/stream-client.mjs';
import {comparisonTask, sortByControl} from './compare.mjs';
import {withSandbox} from './sandbox.mjs';

const firstSeedIndex = 7000;
const rounds = 24;
const modes = ['python-import', 'warm-stream'];
const output = path.resolve(process.argv[2] || 'benchmarks/python-direct-' + Date.now(), 'python.json');
const driver = fileURLToPath(new URL('./direct_driver.py', import.meta.url));
const html = await readFile(new URL('./sort.html', import.meta.url), 'utf8');

function summarize(numbers) {
  const sorted = [...numbers].sort((a,b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return {n:sorted.length, p50:sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    p95:sorted[Math.ceil(.95 * sorted.length) - 1]};
}

const report = await withSandbox(async s => {
  const {base, page} = await s.open(html, 'Python import vs warm stream');
  const stream = streamClient(s);
  const direct = streamClient({spawnClient:() => spawn(process.env.MOUSE_USE_TEST_PYTHON || 'python3',
    ['-B', driver, s.browser, s.runtimeDir], {stdio:['pipe', 'pipe', 'inherit']})});
  const started = new Date().toISOString();
  const samples = [];
  const warmups = [];
  let exits;
  await s.park();
  try {
    for (let pair = -1; pair < rounds; pair++) {
      const seedIndex = firstSeedIndex + pair;
      const task = comparisonTask(seedIndex);
      const flightNames = task.fixture.rows.map(row => row.name).sort();
      const order = pair % 2 === 0 ? modes : [...modes].reverse();
      for (const mode of order) {
        await page.evaluate(f => window.resetFlightTable(f), task.fixture);
        await page.evaluate(() => document.querySelector('main').offsetHeight);
        await s.watchFocus();
        let observed, error, python;
        const start = performance.now();
        try {
          if (mode === 'python-import') {
            const {rows, ...timing} = await direct.command({base, label: task.label, flightNames});
            observed = rows;
            python = timing;
          } else {
            observed = await sortByControl(stream.command, base, task.label);
          }
        } catch (cause) { error = cause.message; }
        const ms = performance.now() - start;
        const focus = await s.focus();
        const audit = await page.evaluate(() => window.auditFlightTable());
        const ok = !error && isDeepStrictEqual(observed, task.expected) && isDeepStrictEqual(audit.rows, task.expected) &&
          isDeepStrictEqual(audit.clicks, [task.operation]) && focus.unchanged && !focus.activations;
        const sample = {pair:pair + 1, seedIndex, mode, operation:task.operation, label:task.label, ms, observed,
          expected:task.expected, audit, focus, ok, error, python,
          ...(python && {harnessMs:ms - python.pythonTaskMs})};
        (pair < 0 ? warmups : samples).push(sample);
      }
    }
  } finally {
    exits = await Promise.all([direct.close(), stream.close()]);
  }
  const python = samples.filter(row => row.python);
  return {started, finished:new Date().toISOString(), browser:s.browserVersion, firstSeedIndex, rounds,
    method:'24 paired fresh fixture seeds, alternating first controller. A warm Python program imports native.mouse_use.Client once and performs both API calls in-process. Its test harness sends one task and receives one ordered list. A warm stream receives two production JSONL commands via its existing process. Outer time includes the controller round trips and full row extraction in both modes; setup, audit, foreground checks and the recorded warmup are excluded. Python internal time includes both native socket requests and row extraction. Outer-minus-internal is benchmark framing/IPC. No new process launches occur in measured pairs.',
    summaries:Object.fromEntries(modes.map(mode => {
      const rows = samples.filter(row => row.mode === mode);
      return [mode, {correct:rows.filter(row => row.ok).length, endToEndMs:summarize(rows.map(row => row.ms))}];
    })),
    pythonTaskMs:summarize(python.map(row => row.python.pythonTaskMs)),
    pythonAPIMs:summarize(python.map(row => row.python.snapshotMs + row.python.clickAndReadMs)),
    pythonHarnessMs:summarize(python.map(row => row.harnessMs)),
    exits, warmups, samples};
});
await mkdir(path.dirname(output),{recursive:true});
await writeFile(output, JSON.stringify(report,null,2) + '\n', {flag:'wx'});
console.log(JSON.stringify({output, summaries:report.summaries, pythonTaskMs:report.pythonTaskMs,
  pythonAPIMs:report.pythonAPIMs, pythonHarnessMs:report.pythonHarnessMs, exits:report.exits},null,2));
if (report.exits.some(code => code !== 0) || [...report.samples, ...report.warmups].some(row => !row.ok))
  process.exitCode = 1;
