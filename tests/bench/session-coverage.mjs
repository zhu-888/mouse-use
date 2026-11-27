import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {runCoverage} from './coverage.mjs';
import {withSandbox} from './sandbox.mjs';
import {streamClient} from '../support/stream-client.mjs';

const started = new Date();
const output = path.resolve(process.argv[2] || 'benchmarks/session-coverage-' + started.toISOString().replaceAll(':','-'));
await mkdir(output, {recursive: true});

// Both modes see the same six trial numbers (including changing fare data).
// Reverse their block order halfway through, and reset the browser for each block.
const order = [['one-shot', 1], ['stream', 1], ['stream', 4], ['one-shot', 4]];
const blocks = [];
for (const [mode, firstRound] of order) {
  const block = await withSandbox(async s => {
    const client = mode === 'stream' ? streamClient(s) : null;
    const commands = client ? {...s, cli:client.command} : s;
    let result, exitCode;
    try {
      result = await runCoverage(commands, {firstRound, trials:3, mode});
    } finally {
      if (client) exitCode = await client.close();
    }
    return {mode, firstRound, browser:s.browserVersion, ...(client && {readyMs:client.readyMs, exitCode}),
      ...result};
  });
  blocks.push(block);
  console.log(mode + ' rounds ' + firstRound + '–' + (firstRound + 2) + ': ' + block.samples.length);
}

function observedAsExpected(row) {
  if (row.group === 'unsupported') return row.ok && row.taskCompleted === false;
  if (row.group === 'discovery' && row.truncated) {
    return row.totalTargets === 600 && row.returned === 150 && row.uniqueCorrect === 150 && row.correctPrefix;
  }
  return row.ok;
}

const summary = {};
for (const mode of ['one-shot', 'stream']) {
  const run = blocks.filter(block => block.mode === mode);
  const samples = run.flatMap(block => block.samples);
  const group = name => samples.filter(row => row.group === name);
  const numerator = rows => rows.filter(row => row.ok).length;
  const positive = group('positive'), guard = group('guard'), unsupported = group('unsupported'), discovery = group('discovery');
  summary[mode] = {
    positive:{tasks:positive.length, completed:numerator(positive)},
    guard:{tasks:guard.length, expectedRefusals:numerator(guard)},
    unsupported:{tasks:unsupported.length, reachedWebsiteGoal:unsupported.filter(row => row.taskCompleted).length,
      confirmedLimit:numerator(unsupported)},
    discovery:{tasks:discovery.length, fullyEnumerated:numerator(discovery),
      correctlyTruncated:discovery.filter(row => row.truncated && observedAsExpected(row)).length},
    focus:run.map(block => block.focus),
    unexpected:samples.filter(row => !observedAsExpected(row)).map(row => ({round:row.round, case:row.case})),
  };
}
const keys = mode => blocks.filter(block => block.mode === mode).flatMap(block =>
  block.samples.map(row => row.case + '/' + row.round)).sort();
const oneshotKeys = keys('one-shot'), streamKeys = keys('stream');
const allPaired = oneshotKeys.length === 120 && new Set(oneshotKeys).size === 120 &&
  JSON.stringify(oneshotKeys) === JSON.stringify(streamKeys);
const data = {started:started.toISOString(), finished:new Date().toISOString(),
  design:'Four serial fresh Chrome profiles in A/B/B/A order. Matched round numbers/cases and fixture values. One stream per block; initial snapshot outside the task timers. Guards and known limits are not completed positive tasks.',
  allPaired, summary, blocks};
const file = path.join(output, 'coverage.json');
await writeFile(file, JSON.stringify(data,null,2) + '\n', {flag:'wx'});
console.log(JSON.stringify({file,allPaired,summary}, null, 2));
if (!allPaired || Object.values(summary).some(row => row.unexpected.length ||
    row.focus.some(value => !value.unchanged || value.activations)) ||
    blocks.some(block => block.mode === 'stream' && block.exitCode !== 0)) process.exitCode = 1;
