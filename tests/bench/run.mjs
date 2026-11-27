import { mkdir, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runComparison } from './compare.mjs';
import { runConcurrency } from './concurrency.mjs';
import { runCoverage } from './coverage.mjs';
import { withSandbox } from './sandbox.mjs';

const started = new Date();
const output = path.resolve(process.argv[2] || 'benchmarks/' + started.toISOString().replaceAll(':','-'));
await mkdir(output, {recursive:true});
const data = {started:started.toISOString(), environment:{platform:os.platform(), arch:os.arch(),
  osRelease:os.release(), cpu:os.cpus()[0]?.model, cores:os.cpus().length, node:process.version}};
async function checkpoint() {
  const destination = path.join(output, 'samples.json');
  await writeFile(destination + '.tmp', JSON.stringify(data, null, 2) + '\n');
  await rename(destination + '.tmp', destination);
}
// Suites run serially. A fresh profile per suite prevents previous test tabs or
// foreground listeners from influencing later measurements.
for (const [name, suite] of Object.entries({comparison:runComparison, coverage:runCoverage, concurrency:runConcurrency})) {
  console.log('Running ' + name);
  data[name] = await withSandbox(async s => {
    data.environment.browser = s.browserVersion;
    return suite(s);
  });
  await checkpoint();
  console.log(name + ': ' + data[name].samples.length + ' recorded samples');
}
data.finished = new Date().toISOString();
await checkpoint();
console.log(path.join(output, 'samples.json'));
