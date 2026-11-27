// The agent chooses a target from a PNG or semantic snapshot, then transcribes all eight rows.
// Run separately from run.mjs so agent deliberation cannot perturb the paired benchmark.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { comparisonTask } from './compare.mjs';
import { withSandbox } from './sandbox.mjs';

const output = path.resolve(process.argv[2] || 'benchmarks/' + new Date().toISOString().replaceAll(':','-'));
await mkdir(output, {recursive:true});
const scratch = await mkdtemp('/tmp/mouse-visual-');
const input = createInterface({input:process.stdin, output:process.stdout});
const samples = [];
const semantic = process.argv[3] === '--semantic';
const filename = semantic ? 'model-semantic' : 'model-visual';
const timing = semantic
  ? 'From requesting the unfiltered button snapshot until submission of all eight names read by the agent. Includes model and tool round trips. BrowserMs includes both native CLI calls.'
  : 'From first screenshot request until submission of all eight names read by the visual agent from the result PNG. Includes model and tool round trips. BrowserMs includes only two PNG acquisitions and the coordinate click. Excludes fixture setup, oracle and file writes from browserMs.';
const method = semantic ? 'Model reads button names from the real CLI snapshot, chooses the name and transcribes rows returned by click-and-wait.'
  : 'Visual model in this chat reading browser PNGs and returning CSS coordinates through a Playwright mouse in an isolated Chrome. This is a model-and-pixel path, not OpenAI Computer Use API or OS desktop automation.';
try {
  await withSandbox(async s => {
    const {page, base} = await s.open(await readFile(new URL('./sort.html', import.meta.url), 'utf8'), 'Interactive trials');
    await page.setViewportSize({width:1040,height:680});
    await s.park();
    for (let i = 0; i < 6; i++) {
      const task = comparisonTask(i);
      await page.evaluate(fixture => window.resetFlightTable(fixture), task.fixture);
      await page.evaluate(() => document.querySelector('main').offsetHeight);
      const started = performance.now();
      let browserMs, coords, chosen, finalImage;
      if (semantic) {
        const snap = await s.cli('snapshot',...base,'--role','button');
        browserMs = performance.now() - started;
        console.log(JSON.stringify({round:i+1,label:task.label,buttons:snap.data.elements.map(e=>e.name)}));
        chosen = (await input.question('button > ')).trim();
        const action = performance.now();
        const result = await s.cli('click',...base,'--document',snap.document,'--role','button','--name',chosen,
          '--wait-role','table','--wait-name','Flight list');
        browserMs += performance.now() - action;
        console.log(JSON.stringify({round:i+1,table:result.observed.text}));
      } else {
        const before = await page.screenshot({scale:'css'});
        browserMs = performance.now() - started;
        const beforePath = path.join(scratch,'before-' + (i+1) + '.png');
        await writeFile(beforePath,before);
        console.log(JSON.stringify({round:i+1,label:task.label,image:beforePath}));
        coords = (await input.question('x y > ')).trim().split(/\s+/).map(Number);
        if (coords.length !== 2 || !coords.every(Number.isFinite)) throw new Error('Expected two coordinates');
        const action = performance.now();
        await page.mouse.click(coords[0],coords[1]);
        finalImage = await page.screenshot({scale:'css'});
        browserMs += performance.now() - action;
        const afterPath = path.join(scratch,'after-' + (i+1) + '.png');
        await writeFile(afterPath,finalImage);
        console.log(JSON.stringify({round:i+1,image:afterPath}));
      }
      const observed = (await input.question('eight names > ')).trim().split(/\s+/);
      const ms = performance.now() - started;
      const audit = await page.evaluate(() => window.auditFlightTable());
      const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
      const ok = equal(audit.clicks,[task.operation]) && equal(audit.rows,task.expected) && equal(observed,task.expected);
      samples.push({round:i+1,case:task.operation,ms,browserMs,ok,coords,chosen,observed,...audit,expected:task.expected});
      if (i === 5 && finalImage) await writeFile(path.join(output,'model-visual-final.png'), finalImage);
      await writeFile(path.join(output,filename + '.json'),JSON.stringify({method,timing,browser:s.browserVersion,samples},null,2)+'\n');
    }
  });
} finally {
  input.close();
  await rm(scratch,{recursive:true,force:true});
}
