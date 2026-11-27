import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {withSandbox} from './sandbox.mjs';
import {streamClient} from '../support/stream-client.mjs';
import {until} from '../support/chrome.mjs';

const widths = [1, 2, 4, 8];
const tabCount = 8;
const ms = value => Number(value.toFixed(3));
const fixture = await readFile(new URL('./concurrency.html', import.meta.url), 'utf8');
const out = path.resolve(process.argv[2] || 'benchmarks/session-stress-' + Date.now(), 'stress.json');

async function reset(targets) {
  await Promise.all(targets.map(({page}, i) => page.evaluate(i => window.concurrentFixture.reset('tab' + i), i)));
}

async function readEvents(targets) {
  return Promise.all(targets.map(({page}) => page.evaluate(() => window.concurrentFixture.events())));
}

async function click(client, target, key, expected) {
  const start = performance.now();
  const name = 'Increment ' + key;
  const receipt = 'Receipt ' + key;
  try {
    const reply = await client.command('click', ...target.base, '--document', target.document,
      '--role', 'button', '--name', name, '--wait-role', 'status', '--wait-name', receipt,
      '--wait-text', expected, '--wait-timeout-ms', '5000');
    const correct = reply.document === target.document && reply.data?.name === name &&
      reply.observed?.name === receipt && reply.observed?.text === expected;
    return {ms: ms(performance.now() - start), status: correct ? 'ok' : 'bad-receipt', observed: reply.observed?.text};
  } catch (error) {
    const detail = error.message;
    const status = detail.includes('browser is busy; this command was not sent') ? 'busy' : 'error';
    return {ms: ms(performance.now() - start), status, error: detail};
  }
}

function timing(records) {
  if (!records.length) return {n: 0, p50: null, p95: null};
  const sorted = records.map(record => record.ms).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return {n: sorted.length, p50: ms(sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid]) / 2),
    p95: sorted[Math.ceil(.95 * sorted.length) - 1]};
}

// A wave never addresses a tab twice. Each result can be checked against the next
// exact receipt on that tab. A separate browser-side log also catches extra effects.
async function batch(s, targets, clients, {width, count, round, mode}) {
  await reset(targets);
  await s.watchFocus();
  const expectedEvents = Array.from({length: tabCount}, () => []);
  const counts = Array.from({length: tabCount}, () => Array(tabCount).fill(0));
  const samples = [];
  const start = performance.now();
  for (let first = 0; first < count; first += width) {
    const tasks = [];
    for (let lane = 0; lane < width; lane++) {
      const seq = first + lane;
      const tab = (seq + round) % tabCount;
      const key = (Math.floor(seq / tabCount) + tab) % tabCount;
      const expected = 'tab' + tab + '/' + key + '/' + (counts[tab][key] + 1);
      tasks.push(click(clients[lane], targets[tab], String(key), expected)
        .then(reply => ({seq, lane, tab, key: String(key), expected, ...reply})));
    }
    for (const sample of await Promise.all(tasks)) {
      samples.push(sample);
      if (sample.status === 'ok' || sample.status === 'bad-receipt') {
        expectedEvents[sample.tab].push(sample.key);
        counts[sample.tab][Number(sample.key)]++;
      }
    }
  }
  const wallMs = ms(performance.now() - start);
  const events = await readEvents(targets);
  const focus = await s.focus();
  let extra = 0, missing = 0;
  for (const [i, log] of events.entries()) {
    for (const key of new Set([...log, ...expectedEvents[i]])) {
      const difference = log.filter(k => k === key).length - expectedEvents[i].filter(k => k === key).length;
      extra += Math.max(0, difference);
      missing += Math.max(0, -difference);
    }
  }
  return {mode, width, round, wallMs, samples, events, extra, missing,
    exactEventOrder: isDeepStrictEqual(events, expectedEvents), focus};
}

function summarize(batches) {
  const records = batches.flatMap(b => b.samples);
  const accepted = records.filter(r => r.status === 'ok');
  const busy = records.filter(r => r.status === 'busy');
  const wallMs = ms(batches.reduce((sum, b) => sum + b.wallMs, 0));
  return {attempts: records.length, correctReceipts: accepted.length, busy: busy.length,
    otherErrors: records.length - busy.length - accepted.length, wallMs,
    extraClicks: batches.reduce((sum,b) => sum + b.extra, 0), missingClicks: batches.reduce((sum,b) => sum + b.missing, 0),
    exactLogOrder: batches.every(b => b.exactEventOrder),
    focusPreserved: batches.every(b => b.focus.unchanged && b.focus.activations === 0),
    correctReceiptsPerSecond: ms(accepted.length * 1000 / wallMs),
    attemptedPerSecond: ms(records.length * 1000 / wallMs), latencyMs: timing(records),
    acceptedLatencyMs: timing(accepted), busyLatencyMs: timing(busy)};
}

async function disconnect(s, targets, clients) {
  await reset(targets);
  await s.watchFocus();
  // Capture only the process spawned for this disposable client. A real click
  // reaches Chrome before its waiting caller is terminated; no signal goes to Chrome.
  let child;
  const disconnected = streamClient({spawnClient(...args) {
    child = s.spawnClient(...args);
    return child;
  }});
  try {
    await disconnected.command('tabs');
    const pending = click(disconnected, targets[0], 'hold', 'Released');
    await targets[0].page.waitForFunction(() => window.concurrentFixture.events().includes('hold'), undefined,
      {timeout: 3000, polling: 15});
    const peers = await Promise.all(targets.slice(1).map((target, i) =>
      click(clients[i], target, String(i + 1), 'tab' + (i + 1) + '/' + (i + 1) + '/1')));
    if (!child.kill('SIGTERM')) throw new Error('The test stream exited before disconnection');
    const interrupted = await pending;
    const beforeRelease = await readEvents(targets);
    await targets[0].page.evaluate(() => window.concurrentFixture.release());
    // Poll an inert read until the native host is ready. Never replay the lost click.
    await until(() => clients[0].command('snapshot', ...targets[0].base).then(() => true), 'host after held action');
    const recovered = await click(clients[0], targets[7], 'shared', 'tab7/shared/1');
    const events = await readEvents(targets);
    const focus = await s.focus();
    const expected = Array.from({length:tabCount}, () => []);
    expected[0].push('hold');
    const beforeOK = isDeepStrictEqual(beforeRelease, expected);
    expected[7].push('shared');
    const ok = beforeOK && isDeepStrictEqual(events, expected) && interrupted.status === 'error' &&
      recovered.status === 'ok' && peers.every(r => r.status === 'busy') && focus.unchanged && !focus.activations;
    return {signal: 'SIGTERM on own in-flight stream client', interrupted, peers, recovered, beforeRelease, events, focus, ok};
  } finally {
    await disconnected.close();
  }
}

const report = await withSandbox(async s => {
  const clients = Array.from({length: tabCount}, () => streamClient(s));
  const targets = [];
  try {
    for (let i = 0; i < tabCount; i++) {
      const target = await s.open(fixture, 'Session stress ' + i);
      target.document = (await clients[i].command('snapshot', ...target.base)).document;
      targets.push(target);
    }
    await s.park();
    const soak = await batch(s, targets, clients, {mode:'continuous', width:1, round:0, count:1024});
    const comparisons = [];
    for (let round = 0; round < widths.length; round++) {
      for (let i = 0; i < widths.length; i++) {
        const width = widths[(round + i) % widths.length];
        comparisons.push(await batch(s, targets, clients, {mode:'concurrency', width, round, count:64}));
      }
    }
    const interruptedClient = await disconnect(s, targets, clients);
    await s.context.close();
    let afterClose;
    try { await clients[0].command('tabs'); afterClose = 'unexpected success'; }
    catch (error) { afterClose = error.message; }
    const closedBrowser = {command: 'tabs', error: afterClose, ok: afterClose.includes('pinned session has closed')};
    return {timestamp: new Date().toISOString(), browser: s.browserVersion, tabCount,
      method: 'One already-open stream per lane. Click + exact receipt per attempt. Same eight background tabs and same 256 attempted jobs per width, rotated across four rounds. No BUSY retries. Timing excludes setup and the independent audit. Percentiles use median and nearest-rank P95.',
      summary: {continuous: {...summarize([soak]), quarters: [0, 256, 512, 768].map(offset => ({
        firstCommand: offset + 1, lastCommand: offset + 256, latencyMs: timing(soak.samples.slice(offset, offset + 256))
      }))}, widths: Object.fromEntries(widths.map(w => [w,
        summarize(comparisons.filter(b => b.width === w))]))},
      interruptedClient, closedBrowser, batches: [soak, ...comparisons]};
  } finally {
    await Promise.all(clients.map(c => c.close()));
  }
});
await mkdir(path.dirname(out), {recursive: true});
await writeFile(out, JSON.stringify(report, null, 2) + '\n', {flag:'wx'});
console.log(JSON.stringify({out, browser:report.browser, ...report.summary, clientDisconnect:report.interruptedClient.ok,
  browserDisconnect:report.closedBrowser}, null, 2));
if (Object.values({continuous:report.summary.continuous, ...report.summary.widths}).some(r =>
  !r.exactLogOrder || !r.focusPreserved || r.otherErrors) || report.summary.continuous.correctReceipts !== 1024 ||
  report.summary.widths[1].correctReceipts !== 256 || !report.interruptedClient.ok || !report.closedBrowser.ok) process.exitCode = 1;
