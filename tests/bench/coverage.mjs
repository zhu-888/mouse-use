import { readFile } from 'node:fs/promises';

const target = (role, name) => ['--role', role, '--name', name];
const scope = name => ['--scope', name];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// This fixture has published offers for both cabins and a flight with no economy offer.
// Prices vary by trial so a stale or hard-coded result cannot pass.
function offers(round) {
  const codes = ['MU101', 'MU205', 'MU310'];
  return codes.flatMap((flight, index) => [
    {flight, cabin:'经济舱', fare:index === 1 ? null : 400 + index * 60 + round},
    {flight, cabin:'商务舱', fare:1900 + index * 90 + round * 2},
  ]);
}

function history(actual, expected) {
  const remaining = [...expected];
  let unexpectedEvents = 0;
  for (const event of actual) {
    const index = remaining.indexOf(event);
    if (index < 0) unexpectedEvents++;
    else remaining.splice(index, 1);
  }
  return {events:actual, expectedEvents:expected, unexpectedEvents, matches:same(actual, expected)};
}

function diagnostic(error) {
  return String(error?.stderr || error?.message || error).trim().slice(0, 480);
}

// The timer covers the CLI calls, including transport/worker observation. Fixture setup and
// the independent browser-side oracle are outside it. Keep the oracle even on CLI failure.
async function measure(samples, attributes, action, check, expectedError) {
  let response;
  let error;
  const start = performance.now();
  try { response = await action(); }
  catch (caught) { error = diagnostic(caught); }
  const ms = performance.now() - start;
  let verdict;
  try { verdict = await check(response); }
  catch (caught) { verdict = {matches:false, oracleError:diagnostic(caught)}; }
  const responseOK = expectedError ? !!error && expectedError.test(error) : !error;
  samples.push({...attributes, ms, ok:responseOK && verdict.matches,
    ...(expectedError && {expectedError:expectedError.source}), ...(error && {error}), ...verdict});
}

function largeFixture() {
  return `<!doctype html><meta charset="utf-8"><title>长列表测试</title><div id="list"></div>
    <script>
    window.loadList = size => {
      const items = Array.from({length:size}, (_, index) => {
        const button = document.createElement('button');
        button.textContent = '报价 ' + (index + 1);
        button.onclick = () => window.audit.push(index + 1);
        return button;
      });
      window.audit = [];
      document.getElementById('list').replaceChildren(...items);
    };
    </script>`;
}

export async function runCoverage(s, {firstRound = 1, trials = 6, mode = 'mouse-use'} = {}) {
  const samples = [];
  const source = await readFile(new URL('./coverage.html', import.meta.url), 'utf8');
  const fixture = await s.open(source, '行为与范围测试');
  const list = await s.open(largeFixture(), '长列表测试');
  await s.park();
  await s.watchFocus();
  const {page, base} = fixture;
  const getDoc = async () => (await s.cli('snapshot', ...base)).document;
  let doc = await getDoc();
  const op = (name, ...flags) => s.cli(name, ...base, '--document', doc, ...flags);
  const reset = async (args = {}) => page.evaluate(args => window.resetCoverage(args), args);
  const events = () => page.evaluate(() => window.audit);
  const sample = (group, name, round, action, check, expectedError, extra = {}) =>
    measure(samples, {mode, case:name, group, round, ...extra}, action, check, expectedError);
  const click = (name, ...flags) => op('click', ...target('button', name), ...flags);
  for (let round = firstRound; round < firstRound + trials; round++) {
    const rows = offers(round);
    const cabin = round % 2 ? '经济舱' : '商务舱';
    const expectedRows = rows.filter(r => r.cabin === cabin && r.fare !== null).map(r => [r.flight, r.fare]);
    const expectedText = expectedRows.map(r => r.join(' ')).join(' / ');
    await reset({rows});
    await sample('positive', 'filter-and-read-fares', round, async () => {
      await op('select', ...target('combobox', '舱位'), '--value', cabin);
      await click('应用筛选', ...scope('航班'));
      return op('read', ...target('status', '可售航班'));
    }, async response => {
      const actual = await page.locator('#rows li').evaluateAll(items =>
        items.map(item => [item.dataset.flight, Number(item.dataset.amount)]));
      const audit = history(await events(), ['cabin-change', 'flights']);
      return {...audit, cabin, expectedRows, actualRows:actual, readText:response?.data.text,
        matches:audit.matches && same(actual, expectedRows) && response?.data.text === expectedText};
    });
    await reset();
    const note = '窗边 / 测试旅客 ' + round;
    await sample('positive', 'fill-and-read', round, async () => {
      await op('fill', ...target('textbox', '旅客备注'), '--value', note);
      return op('read', ...target('textbox', '旅客备注'));
    }, async response => {
      const value = await page.locator('#note').inputValue();
      const audit = history(await events(), ['note-input','note-change']);
      return {...audit, value, matches:audit.matches && value === note && response?.data.value === note};
    });
    for (const lag of [0, 150, 350]) {
      await reset({lag});
      await sample('positive', 'async-click-and-observe-' + lag, round, async () => {
        const menu = await click('加载票规','--wait-role','button','--wait-name','查看票规');
        const result = await click('查看票规','--wait-role','status','--wait-name','票规结果','--wait-text','已显示');
        return {menu:menu.observed, rule:result.observed};
      }, async response => {
        const {audit:actual, waitTrace, text} = await page.evaluate(() => ({
          audit:window.audit, waitTrace:window.waitTrace, text:document.querySelector('#rule').textContent}));
        const audit = history(actual, ['load','details']);
        const siteWaitMs = waitTrace.length === 4 ? waitTrace[1]-waitTrace[0] + waitTrace[3]-waitTrace[2] : null;
        return {...audit, requestedSiteWaitMs:2*lag, siteWaitMs, text,
          matches:audit.matches && siteWaitMs !== null && text === '已显示' &&
            response?.menu.name === '查看票规' && response?.rule.text === '已显示'};
      });
    }
    for (const [name, label, code] of [
      ['ambiguous-name', '应用筛选', /AMBIGUOUS/],
      ['disabled-control', '停售价格', /DISABLED/],
      ['hidden-control', '隐藏价格', /NOT_FOUND/],
    ]) {
      await reset();
      await sample('guard', name, round, () => click(label), async () => history(await events(), []), code);
    }
    await reset();
    await sample('guard', 'timeout-exactly-one-click', round,
      () => click('登记一次','--wait-role','button','--wait-name','不存在的提示','--wait-timeout-ms','200'),
      async () => history(await events(), ['once']), /WAIT_TIMEOUT/);
    for (const [name, label, event] of [
      ['shadow-dom', '组件内税费', 'shadow'], ['iframe', '框内行李额度', 'frame'],
    ]) {
      await reset();
      await sample('positive', name, round, () => click(label), async response => {
        const audit = history(await events(), [event]);
        return {...audit, matches:audit.matches && response?.data.name === label};
      });
    }
    await reset();
    await sample('unsupported', 'canvas', round, () => click('地图图钉'), async () => {
      const audit = history(await events(), []);
      const targetExists = await page.evaluate(() => document.querySelector('#map')
        .getContext('2d').getImageData(0,0,160,40).data.some(n => n !== 0));
      return {...audit, targetExists, taskCompleted:audit.events.length > 0, matches:audit.matches && targetExists};
    }, /NOT_FOUND/);
    await reset();
    await sample('unsupported', 'trusted-click-required', round, () => click('确认手势'), async response => {
      const audit = history(await events(), ['gesture']);
      const confirmed = await page.evaluate(() => window.confirmed);
      return {...audit, commandAcknowledged:!!response, taskCompleted:confirmed,
        matches:audit.matches && !!response && !confirmed};
    });
    const previousDoc = doc;
    await page.reload();
    doc = await getDoc();
    await sample('guard', 'old-document-after-refresh', round,
      () => s.cli('click', ...base, '--document', previousDoc, ...target('button','登记一次')),
      async () => {
        const audit = history(await events(), []);
        return {...audit, newDocument:doc !== previousDoc, matches:audit.matches && doc !== previousDoc};
      }, /过期|No document with id/i);
  }
  for (let round = firstRound; round < firstRound + trials; round++) {
    // Rotate sizes; the browser has already loaded both fixtures before collecting measurements.
    const sizes = [30, 150, 600];
    for (let offset = 0; offset < sizes.length; offset++) {
      const size = sizes[(round + offset) % sizes.length];
      await list.page.evaluate(size => window.loadList(size), size);
      await sample('discovery', 'enumerate-' + size, round,
        () => s.cli('snapshot', ...list.base, '--role','button'), async response => {
          const names = response?.data.elements.map(item => item.name) || [];
          const expected = await list.page.locator('#list button').allTextContents();
          const expectedSet = new Set(expected);
          const uniqueCorrect = new Set(names.filter(name => expectedSet.has(name))).size;
          return {totalTargets:expected.length, returned:names.length, uniqueCorrect,
            correctPrefix:same(names, expected.slice(0,names.length)),
            recall:uniqueCorrect/expected.length, truncated:response?.data.truncated,
            matches:same(names, expected)};
        });
      // The target is known to the caller, but its presence and document are freshly discovered.
      const name = '报价 ' + size;
      await sample('positive', 'find-and-click-tail-' + size, round, async () => {
        const found = await s.cli('snapshot', ...list.base, ...target('button', name));
        if (found.data.elements.length !== 1 || found.data.elements[0].name !== name)
          throw new Error('Exact target not discovered');
        return s.cli('click', ...list.base, '--document', found.document, ...target('button',name));
      }, async response => {
        const audit = history(await list.page.evaluate(() => window.audit), [size]);
        return {...audit, matches:audit.matches && response?.data.name === name};
      });
    }
  }
  return {samples, focus:await s.focus(), trials,
    timing:'Real CLI commands through the native host. Fixture configuration and independent DOM/event oracle excluded. General cases start from a known document; tail search starts with a fresh filtered snapshot.',
    groups:{positive:'Completed task and matched independent oracle', guard:'Specific expected error and exact side effects',
      unsupported:'Expected limit observed; taskCompleted separately reports website outcome',
      discovery:'All button names enumerated in correct order; recall counts distinct correct names'}};
}
