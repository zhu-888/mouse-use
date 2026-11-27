import {mkdir, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {streamClient} from '../support/stream-client.mjs';
import {isDeepStrictEqual} from 'node:util';
import {runComparison} from './compare.mjs';
import {withSandbox} from './sandbox.mjs';

function summarize(rows) {
  const times = rows.map(row => row.ms).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return {
    attempts: rows.length, correct: rows.filter(row => row.ok).length,
    medianMs: times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2,
    p95Ms: times[Math.ceil(times.length * .95) - 1],
    foregroundUnchanged: rows.filter(row => row.focus.unchanged).length,
    activations: rows.reduce((total, row) => total + row.focus.activations, 0),
  };
}

const started = new Date();
const dir = path.resolve(process.argv[2] || 'benchmarks/session-' + started.toISOString().replaceAll(':','-'));
await mkdir(dir, {recursive:true});
const data = await withSandbox(async s => {
  const client = streamClient(s);
  let result, exitCode;
  try { result = await runComparison(s, {stream:client.command, rounds:36}); }
  finally { exitCode = await client.close(); }
  const summary = Object.fromEntries(Object.keys(result.methods).map(mode =>
    [mode, summarize(result.samples.filter(row => row.mode === mode))]));
  const firstTask = result.warmups.find(row => row.mode === 'mouse-use-stream');
  return {started:started.toISOString(), finished:new Date().toISOString(), browser:s.browserVersion,
    os:os.platform() + ' ' + os.release(), cpu:os.cpus()[0].model, node:process.version,
    readyMs:client.readyMs ?? null, coldFirstTaskMs:firstTask.ms, coldFirstTaskOK:firstTask.ok, streamExitCode:exitCode,
    summary, ...result};
});
const raw = path.join(dir, 'samples.json');
await writeFile(raw, JSON.stringify(data, null, 2) + '\n', {flag:'wx'});
console.log(JSON.stringify({raw, readyMs:data.readyMs, coldFirstTaskMs:data.coldFirstTaskMs,
  coldFirstTaskOK:data.coldFirstTaskOK, streamExitCode:data.streamExitCode, summary:data.summary}, null, 2));
const pairs = new Map();
for (const row of data.samples) {
  if (pairs.has(row.round) && !isDeepStrictEqual(row.expected, pairs.get(row.round)))
    throw new Error('Mismatched paired tasks in round ' + row.round);
  pairs.set(row.round,row.expected);
}
if (!data.coldFirstTaskOK || data.streamExitCode !== 0 ||
    data.samples.some(row => !row.ok || !row.focus.unchanged || row.focus.activations))
  process.exitCode = 1;
