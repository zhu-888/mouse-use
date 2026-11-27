import { readFile } from 'node:fs/promises';

const widths = [1, 2, 4, 8];
const jobsPerBatch = 8;
const rounds = 5;
const milliseconds = value => Math.round(value * 100) / 100;

function message(error) {
  const output = String(error.stderr || error.message || error).trim();
  try { return JSON.parse(output).error || output; } catch { return output; }
}

async function send(s, target, key, expectedText) {
  const start = performance.now();
  const name = 'Increment ' + key;
  const receipt = 'Receipt ' + key;
  try {
    const args = ['click', ...target.base, '--document', target.document, '--role', 'button',
      '--name', name, '--wait-role', 'status', '--wait-name', receipt];
    if (expectedText !== undefined) args.push('--wait-text', expectedText);
    const reply = await s.cli(...args);
    const observed = reply.observed?.text;
    const validText = expectedText !== undefined ? observed === expectedText :
      typeof observed === 'string' && new RegExp('^tab' + target.index + '/' + key + '/[1-9][0-9]*$').test(observed);
    return {ms: milliseconds(performance.now() - start), acknowledged: true,
      receiptOK: reply.document === target.document && reply.data?.name === name &&
        reply.observed?.name === receipt && validText, observed};
  } catch (error) {
    const detail = message(error);
    return {ms: milliseconds(performance.now() - start), acknowledged: false, receiptOK: false,
      busy: detail.includes('browser is busy; this command was not sent'), error: detail};
  }
}

async function reset(targets) {
  await Promise.all(targets.map(({page, index}) =>
    page.evaluate(key => window.concurrentFixture.reset(key), 'tab' + index)));
}

async function readEvents(targets) {
  return Promise.all(targets.map(({page}) => page.evaluate(() => window.concurrentFixture.events())));
}

function planJobs(placement, round) {
  return Array.from({length: jobsPerBatch}, (_, job) => {
    const index = (job + round) % jobsPerBatch;
    return {job, tabIndex: placement === 'cross-tab' ? index : round % jobsPerBatch,
      key: placement === 'same-control' ? 'shared' : String(index), attempts: []};
  });
}

async function batch(s, targets, placement, width, round, drain = false) {
  const name = drain ? 'cross-tab-busy-drain' : placement;
  await reset(targets);
  await s.watchFocus();
  const jobs = planJobs(placement, round);
  const started = performance.now();
  async function attempt(job) {
    const target = targets[job.tabIndex];
    const expected = placement === 'same-control' ? undefined : 'tab' + target.index + '/' + job.key + '/1';
    const record = await send(s, target, job.key, expected);
    job.attempts.push(record);
    job.end = performance.now();
  }

  for (let index = 0; index < jobs.length; index += width) {
    await Promise.all(jobs.slice(index, index + width).map(job => {
      job.start = performance.now();
      return attempt(job);
    }));
  }
  const firstWallMs = milliseconds(performance.now() - started);
  if (drain) {
    // A BUSY reply explicitly certifies that no command was dispatched. No
    // timeout, unknown outcome, verification failure or other error is replayed.
    for (const job of jobs) if (job.attempts[0].busy) await attempt(job);
  }
  const wallMs = milliseconds(performance.now() - started);
  const events = await readEvents(targets);
  const focus = await s.focus();
  const acknowledged = jobs.filter(job => job.attempts.at(-1).acknowledged).length;
  const totalEvents = events.reduce((total, log) => total + log.length, 0);
  const locationCounts = jobs.map(({key, tabIndex}) => ({
    onTarget: events[tabIndex].filter(event => event === key).length,
    elsewhere: events.reduce((total, log, i) =>
      total + (i === tabIndex ? 0 : log.filter(event => event === key).length), 0),
  }));

  const samples = jobs.map((job, i) => {
    const last = job.attempts.at(-1);
    const {onTarget, elsewhere} = locationCounts[i];
    const sharedTarget = placement === 'same-control';
    const oracleOK = onTarget === (sharedTarget ? acknowledged : Number(last.acknowledged)) && elsewhere === 0;
    return {mode: 'mouse-use', case: name, round, concurrency: width, job: job.job,
      tabIndex: job.tabIndex, key: job.key, ms: milliseconds(job.end - job.start),
      ok: last.acknowledged && last.receiptOK && oracleOK, oracleOK,
      ...(!sharedTarget && {onTarget, elsewhere}), attempts: job.attempts};
  });
  const completed = samples.filter(sample => sample.ok).length;
  return {samples, batch: {case: name, round, concurrency: width, attempted: jobs.length,
    wallMs, firstWallMs, acknowledged, completed, totalEvents,
    firstAcknowledged: jobs.filter(job => job.attempts[0].acknowledged).length,
    firstBusy: jobs.filter(job => job.attempts[0].busy).length,
    finalBusy: jobs.filter(job => job.attempts.at(-1).busy).length,
    retries: jobs.reduce((count, job) => count + job.attempts.length - 1, 0),
    rejectedOrMissing: jobs.length - completed,
    observedMatchesAcknowledgements: totalEvents === acknowledged && samples.every(sample => sample.oracleOK),
    throughputPerSec: completed * 1000 / wallMs, focus, events}};
}

async function heldOperation(s, targets, round) {
  // Confirm a dispatched click has reached the page and is still waiting before
  // submitting peer commands. This separates guaranteed overlap from CLI startup jitter.
  await reset(targets);
  await s.watchFocus();
  const started = performance.now();
  const holder = send(s, targets[0], 'hold', 'Released');
  const attempts = [];
  let gateError;
  try {
    await targets[0].page.waitForFunction(() => window.concurrentFixture.events().includes('hold'),
      undefined, {timeout: 2500, polling: 20});
    await Promise.all(targets.slice(1).map(async target => {
      attempts.push({tabIndex: target.index, ...await send(s, target, String(target.index),
        'tab' + target.index + '/' + target.index + '/1')});
    }));
  } catch (error) {
    gateError = message(error);
  } finally {
    await targets[0].page.evaluate(() => window.concurrentFixture.release());
  }
  const result = await holder;
  const wallMs = milliseconds(performance.now() - started);
  const events = await readEvents(targets);
  const focus = await s.focus();
  const holdCount = events[0].filter(event => event === 'hold').length;
  const peerOracleOK = attempts.length === 7 && attempts.every(a =>
    events[a.tabIndex].length === Number(a.acknowledged) &&
    events[a.tabIndex].every(key => key === String(a.tabIndex)));
  return {round, wallMs, result, gateError, peers: attempts.sort((a, b) => a.tabIndex - b.tabIndex),
    busyPeers: attempts.filter(a => a.busy).length, acknowledgedPeers: attempts.filter(a => a.acknowledged).length,
    holdCount, integrityOK: !gateError && result.receiptOK && holdCount === 1 && events[0].length === 1 && peerOracleOK,
    events, focus};
}

export async function runConcurrency(s) {
  const html = await readFile(new URL('./concurrency.html', import.meta.url), 'utf8');
  const targets = [];
  const samples = [];
  const batches = [];
  const blockedOverlap = [];
  try {
    for (let index = 0; index < jobsPerBatch; index++) {
      const target = await s.open(html, 'Concurrency ' + index);
      targets.push({...target, index});
      const snapshot = await s.cli('snapshot', ...target.base);
      if (!snapshot.data.elements.some(item => item.role === 'button' && item.name === 'Increment shared'))
        throw new Error('Concurrency fixture controls are missing');
      targets.at(-1).document = snapshot.document;
    }
    await s.park();
    await reset(targets);
    for (const target of targets) {
      const warmup = await send(s, target, '0', 'tab' + target.index + '/0/1');
      if (!warmup.receiptOK) throw new Error('Warm-up click failed: ' + JSON.stringify(warmup));
    }
    const placements = ['cross-tab', 'same-tab-independent', 'same-control'];
    for (let round = 0; round < rounds; round++) {
      for (let i = 0; i < widths.length; i++) {
        const width = widths[(i + round) % widths.length];
        for (let k = 0; k < placements.length; k++) {
          const placement = placements[(k + round + i) % placements.length];
          const run = await batch(s, targets, placement, width, round + 1);
          samples.push(...run.samples);
          batches.push(run.batch);
        }
      }
      const recovery = await batch(s, targets, 'cross-tab', 8, round + 1, true);
      samples.push(...recovery.samples);
      batches.push(recovery.batch);
      blockedOverlap.push(await heldOperation(s, targets, round + 1));
    }
    return {samples, batches, blockedOverlap, jobsPerBatch, rounds, widths,
      method: 'One paired click+wait CLI round trip per job with a pre-established document. Fixed waves and rotated order. Batch wall time includes client process launches, native IPC and confirmation; excludes fixture setup and independent page audit. Throughput counts only confirmed clicks that matched the independent page log. Shared-counter effects are verified by group totals. First-pass runs never retry. The distinct recovery case retries only explicit pre-dispatch BUSY responses once each, serially.'};
  } finally {
    for (const target of targets) await target.page.close();
  }
}
