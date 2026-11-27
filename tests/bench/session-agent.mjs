// Interactive test driver. The agent supplies both the target and the row answer.
// Start each timed trial explicitly; the agent cannot see its oracle until the run ends.
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {isDeepStrictEqual as equal} from 'node:util';
import {comparisonTask} from './compare.mjs';
import {withSandbox} from './sandbox.mjs';
import {streamClient} from '../support/stream-client.mjs';

const output = path.resolve(process.argv[2] || 'benchmarks/session-agent-' + Date.now());
await mkdir(output,{recursive:true});
const outputFile = path.join(output,'model.json');
const temp = await mkdtemp(path.join(tmpdir(),'mouse-session-agent-'));
const input = createInterface({input:process.stdin,output:process.stdout});
const samples = [];
const tasks = Array.from({length:6}, (_,i) => {
  const config = comparisonTask(60+i);
  // Vary the presented fields while preserving the precomputed stable ordering.
  const rows = config.fixture.rows.map(row=>{
    const [h,m] = row.time.split(':').map(Number);
    const minutes = h * 60 + m + i + 3;
    return {...row,cents:row.cents+173*(i+1),
      time:[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':')};
  });
  return {...config,fixture:{...config.fixture,rows},rank:[2,7,1,5,4,2][i]};
});
const descriptions = {ascending:'lowest fare first', descending:'highest fare first', departure:'earliest departure first'};
async function measure(samples,s,control,page,base,index,route,trial) {
  const task=tasks[index];
  await page.evaluate(f=>window.resetFlightTable(f),task.fixture);
  await page.evaluate(()=>document.querySelector('main').offsetHeight);
  await s.park(); await s.watchFocus();
  console.log(JSON.stringify({trial,pair:index+1,route,sort:descriptions[task.operation],row:task.rank}));
  await input.question('start > ');
  let engineMs=0, chosen, coords, answer, error;
  async function timed(fn) {
    const t=performance.now();
    try { return await fn(); } finally {engineMs+=performance.now()-t;}
  }
  async function screenshot(name) {
    const png=await timed(()=>page.screenshot({scale:'css'}));
    const image=path.join(temp,name+'.png');
    await writeFile(image,png);
    console.log(JSON.stringify({image}));
    return png;
  }
  const t0=performance.now();
  try {
    if(route==='stream') {
      const snap=await timed(()=>control.command('snapshot',...base,'--role','button'));
      console.log(JSON.stringify({buttons:snap.data.elements.map(b=>b.name)}));
      chosen=(await input.question('button > ')).trim();
      const r=await timed(()=>control.command('click',...base,'--document',snap.document,'--name',chosen,'--role','button','--wait-role','table','--wait-name','Flight list'));
      console.log(JSON.stringify({table:r.observed.text}));
    } else {
      await screenshot('before');
      coords=(await input.question('x y > ')).trim().split(/\s+/).map(Number);
      if(coords.length!==2 || !coords.every(Number.isFinite)) throw new Error('invalid coordinates');
      await timed(()=>page.mouse.click(...coords));
      const png=await screenshot('after');
      if(trial===11) await writeFile(path.join(output,'model-visual-sample.png'),png);
    }
    answer=(await input.question('flight fare(no grouping) HH:MM > ')).trim();
  } catch (e) {error=String(e.message);}
  const ms=performance.now()-t0;
  const name=task.expected[task.rank-1];
  const expectedRow=task.fixture.rows.find(r=>r.name===name);
  const expected=[name,(expectedRow.cents/100).toFixed(2),expectedRow.time].join(' ');
  const audit=await page.evaluate(()=>window.auditFlightTable());
  const focus=await s.focus();
  const checks={click:equal(audit.clicks,[task.operation]),order:equal(audit.rows,task.expected),
    answer:answer===expected,background:focus.unchanged && !focus.activations};
  samples.push({trial,pair:index+1,route,operation:task.operation,rank:task.rank,
    ms,engineMs,answer,expected,chosen,coords,...audit,expectedOrder:task.expected,focus,checks,
    ok:!error && Object.values(checks).every(Boolean),error});
}

try {
  await withSandbox(async s=>{
    const {page,base}=await s.open(await readFile(new URL('./sort.html',import.meta.url),'utf8'),'Agent follow-up');
    await page.setViewportSize({width:1040,height:680});
    const stream=streamClient(s);
    try {
      await stream.command('tabs');
      await page.screenshot({scale:'css'});
      // Six tasks, each route has the first look at three tasks. Separate both looks
      // at the same case by five other trials to reduce immediate transcription recall.
      for(let i=0;i<12;i++){
        const pair=i%6;
        const first=pair%2?'pixels':'stream';
        const route=i<6?first:(first==='stream'?'pixels':'stream');
        await measure(samples,s,stream,page,base,pair,route,i+1);
      }
      const record={browser:s.browserVersion,startedReadyMs:stream.readyMs,seedRounds:[60,61,62,63,64,65],
        timing:'Monotonic time from the first snapshot/PNG request after start until model submission of the row fields; engineMs sums the two native stream operations, or two PNG captures and one coordinate click. Startup, fixture reset and oracle excluded. Prompt, tool round trips, reading the observations and transcription are included in ms.',
        method:'Same chat-model operator. Six paired cases, three in each first-look order. The second exposure uses the same fixture as the first. The pixel route uses browser PNGs and coordinate clicks, not a hosted Computer Use API. Small descriptive sample.',
        samples};
      await writeFile(outputFile,JSON.stringify(record,null,2)+'\n',{flag:'wx'});
      console.log(JSON.stringify({outputFile,passed:samples.filter(r=>r.ok).length,total:samples.length}));
    } finally { await stream.close(); }
  });
} finally {input.close();await rm(temp,{recursive:true,force:true});}
