import {execFile, spawn} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const actions = {ascending: 'Price ascending', descending: 'Price descending', departure: 'Departure time'};
const names = ['Atlas', 'Birch', 'Cedar', 'Delta', 'Maple', 'Pearl', 'Robin', 'Tiger'];
const cents = [82525, 145000, 82525, 60000, 129935, 47000, 47000, 109995];
const times = ['10:00', '06:45', '16:30', '11:50', '06:45', '22:15', '18:05', '09:55'];
const permutations = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [2, 1, 0], [1, 0, 2]];
const same = (left, right) => Array.isArray(left) && left.length === right.length &&
  left.every((value, index) => value === right[index]);

export function comparisonTask(round) {
  let seed = 20261201 + (round + 1) * 613;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function shuffled(values) {
    const copy = [...values];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  const index = (round + 3) % 3;
  const operation = Object.keys(actions)[index];
  const rows = shuffled(names.map((name, i) => ({name, cents: cents[i], time: times[i]})));
  const key = row => operation === 'departure' ? row.time : row.cents;
  // Oracle uses the input data only. Ties preserve order in the seeded input.
  // The fixture sorts rendered cells using a different implementation.
  const buckets = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!buckets.has(value)) buckets.set(value, []);
    buckets.get(value).push(row.name);
  }
  const keys = [...buckets.keys()].sort((a, b) => a < b ? -1 : 1);
  if (operation === 'descending') keys.reverse();
  return {
    operation, label: actions[operation], expected: keys.flatMap(k => buckets.get(k)),
    fixture: {rows, positions: shuffled(Object.keys(actions)), left: 12 + Math.floor(random() * 90),
      top: 8 + Math.floor(random() * 45)},
  };
}

function parseRows(text) {
  const words = text.match(/[A-Za-z]+/g) || [];
  return words.map(word => names.find(name => name.toLowerCase() === word.toLowerCase())).filter(Boolean);
}

export async function sortByControl(cli, base, label) {
  const snapshot = await cli('snapshot', ...base, '--role', 'button', '--name', label);
  if (snapshot.data.elements.length !== 1) throw new Error('Expected exactly one sort button');
  const result = await cli('click', ...base, '--document', snapshot.document,
    '--role', 'button', '--name', label, '--wait-role', 'table', '--wait-name', 'Flight list');
  return parseRows(result.observed.text);
}

async function startVision() {
  const directory = await mkdtemp(path.join(tmpdir(), 'mouse-bench-vision-'));
  let child;
  try {
    const executable = path.join(directory, 'vision');
    await promisify(execFile)('swiftc', ['-O', fileURLToPath(new URL('./vision.swift', import.meta.url)),
      '-o', executable]);
    child = spawn(executable, [], {stdio: ['pipe', 'pipe', 'inherit']});
    const ended = new Promise((resolve, reject) => {
      child.once('close', resolve);
      child.once('error', reject);
    });
    const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
    return {
      async read(screenshot) {
        await new Promise((resolve, reject) => {
          child.stdin.write(screenshot.toString('base64') + '\n', error => error ? reject(error) : resolve());
        });
        const {value, done} = await lines.next();
        if (done) throw new Error('Vision exited before responding');
        const response = JSON.parse(value);
        if (response.error) throw new Error(response.error);
        return response.words;
      },
      async close() {
        child.stdin.end();
        try { await ended; } finally { await rm(directory, {recursive: true, force: true}); }
      },
    };
  } catch (error) {
    child?.kill();
    await rm(directory, {recursive: true, force: true});
    throw error;
  }
}

export async function runComparison(s, {stream, rounds = Number(process.env.MOUSE_BENCH_COMPARE_ROUNDS || 36)} = {}) {
  if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error('Invalid comparison round count');
  const modes = ['mouse-use', 'playwright-role', stream ? 'mouse-use-stream' : 'screenshot-ocr'];
  const target = await s.open(await readFile(new URL('./sort.html', import.meta.url), 'utf8'), 'Flight table');
  const {page, base} = target;
  await page.setViewportSize({width: 1040, height: 680});
  await s.park();
  const vision = stream ? null : await startVision();
  async function visibleText() {
    return await vision.read(await page.screenshot({scale: 'css', timeout: 5000}));
  }
  async function act(mode, current) {
    const {label} = current;
    if (mode === 'mouse-use' || mode === 'mouse-use-stream') {
      const cli = mode === 'mouse-use' ? s.cli : stream;
      return sortByControl(cli, base, label);
    }
    if (mode === 'playwright-role') {
      await page.getByRole('button', {name: label, exact: true}).click({timeout: 4000});
      const text = await page.getByRole('table', {name: 'Flight list', exact: true}).innerText({timeout: 4000});
      return parseRows(text);
    }
    const before = await visibleText();
    const targets = before.filter(hit => hit.text.trim().toLowerCase() === label.toLowerCase());
    if (targets.length !== 1) throw new Error('OCR found ' + targets.length + ' labels matching ' + label);
    await page.mouse.click(targets[0].x, targets[0].y);
    const after = await visibleText();
    return after.sort((a, b) => a.y - b.y).flatMap(hit => parseRows(hit.text));
  }
  const samples = [];
  const warmups = [];
  try {
    // Every six groups of three rounds exercise all six method orders for every task.
    for (let round = -1; round < rounds; round++) {
      const current = comparisonTask(round);
      const order = permutations[Math.floor(Math.max(round, 0) / 3) % 6];
      for (const index of order) {
        const mode = modes[index];
        await s.park();
        await page.evaluate(data => window.resetFlightTable(data), current.fixture);
        // Make the initial pixels observable before any timed controller starts.
        // The layout read is shared setup only; no coordinates reach a controller.
        await page.evaluate(() => document.querySelector('main').offsetHeight);
        await s.watchFocus();
        const start = performance.now();
        let observed, error;
        try { observed = await act(mode, current); }
        catch (failure) { error = String(failure.message).slice(0, 350); }
        const ms = performance.now() - start;
        const focus = await s.focus();
        const audit = await page.evaluate(() => window.auditFlightTable());
        const correctRows = same(audit.rows, current.expected);
        const correctRead = same(observed, current.expected);
        const correctClick = same(audit.clicks, [current.operation]);
        const sample = {mode, case: current.operation, round: round + 1, ms,
          ok: correctClick && correctRows && correctRead && !error, correctClick, correctRows, correctRead,
          expected: current.expected, observed: observed ?? null, actual: audit.rows, clicks: audit.clicks, focus,
          ...(error ? {error} : {})};
        (round < 0 ? warmups : samples).push(sample);
      }
    }
  } finally {
    try { await vision?.close(); } finally { await page.close(); }
  }
  return {
    samples, warmups, rounds, seed: 20261201, rowCount: names.length,
    methods: {
      'mouse-use': 'Native CLI exact button snapshot then click with synchronous named table readback.',
      'playwright-role': 'Persistent Playwright role/name click then named table innerText.',
      ...(stream
        ? {'mouse-use-stream': 'Same two commands over stdin/stdout of one session-pinned CLI process.'}
        : {'screenshot-ocr': 'Two fresh viewport PNGs; warm local macOS Vision accurate English OCR detects button center and reads result row identities, with a browser-coordinate mouse click. No DOM action or row extraction, no model inference, no operating-system pointer, and no screenshot/position cache.'}),
    },
    timing: 'Monotonic elapsed time from locating the named button to reading back all row identities. Excludes test resets, independent full-order/click oracle, browser startup and one per-method warmup. Includes per-command CLI startup as applicable. Foreground tab parked before each sample and its state checked afterwards; all methods receive the same target tab.' +
      (stream ? ' The stream first starts in its separately recorded warmup.' : ' OCR includes screenshot acquisition, recognition and input, excluding Swift compilation.'),
  };
}
