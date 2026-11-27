import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

const input = path.resolve(process.argv[2] || 'samples.json');
const dir = path.dirname(input);
const data = JSON.parse(await readFile(input, 'utf8'));
const {comparison, coverage, concurrency, environment: env} = data;
if (!data.finished || !comparison || !coverage || !concurrency) {
  throw new Error('The three suites must finish before generating the report.');
}

const count = (rows, predicate) => rows.filter(predicate).length;
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);
const ratio = (n, d) => d ? `${n}/${d}（${(100 * n / d).toFixed(1)}%）` : '—';
const success = rows => ratio(count(rows, row => row.ok), rows.length);
const ms = x => Number.isFinite(x) ? x.toFixed(1) : '—';
const rate = (n, wallMs) => wallMs > 0 ? (1000 * n / wallMs).toFixed(1) : '—';

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  if (p === 0.5 && sorted.length % 2 === 0) {
    return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  }
  return sorted[Math.ceil(p * sorted.length) - 1];
}

const time = (rows, p, field = 'ms') => ms(percentile(rows.map(row => row[field]), p));
const report = [];
const para = text => report.push(text, '');
function table(columns, rows) {
  const row = values => '| ' + values.map(x => String(x ?? '—').replaceAll('|', '\\|')).join(' | ') + ' |';
  report.push(row(columns), row(columns.map(() => '---')), ...rows.map(row), '');
}
function by(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    const value = row[field];
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(row);
  }
  return groups;
}
const display = {
  'mouse-use':'Mouse Use 扩展 + CLI', 'playwright-role':'Playwright 角色定位',
  'screenshot-ocr':'截图 + 本地 Vision OCR', ascending:'价格升序', descending:'价格降序', departure:'出发时间升序',
  'cross-tab':'分散到 8 个标签', 'same-tab-independent':'同页 8 个不同控件', 'same-control':'同页同一计数按钮',
  'filter-and-read-fares':'切换舱位、筛选并读回可售航班及价格', 'fill-and-read':'填写并读回旅客备注',
  'ambiguous-name':'同名且未指定范围', 'disabled-control':'禁用按钮', 'hidden-control':'隐藏按钮',
  'old-document-after-refresh':'刷新后使用旧页面凭据', 'timeout-exactly-one-click':'等待超时，确认只点击一次',
  'shadow-dom':'Shadow DOM 内按钮', iframe:'iframe 内按钮', canvas:'Canvas 像素按钮',
  'trusted-click-required':'需要浏览器可信手势的按钮',
};
function label(key) {
  if (display[key]) return display[key];
  if (key.startsWith('async-click-and-observe-')) return '等待两次异步更新，每次 ' + key.split('-').at(-1) + ' ms';
  if (key.startsWith('find-and-click-tail-')) return key.split('-').at(-1) + ' 个按钮中按已知名称查找并点击末项';
  return key;
}
function focusSummary(records) {
  const values = records.map(r => r.focus);
  return `${count(values, r => r.unchanged)}/${values.length} 次检查时前台标签保持原状，累计 ${sum(values, 'activations')} 次标签激活事件`;
}

para('# Mouse Use 正确率与速度实测');
const stamp = new Intl.DateTimeFormat('zh-CN', {timeZone:'Australia/Sydney', dateStyle:'short', timeStyle:'medium'});
para(`使用有标准答案的本地合成测试页。三组自动基准的运行时间为悉尼时间 ${stamp.format(new Date(data.started))} 至 ${stamp.format(new Date(data.finished))}。测试环境为 ${env.browser}、${env.cpu}（${env.arch}，${env.cores} 核）、${env.platform} ${env.osRelease}、Node ${env.node}，每组使用独立临时配置。详见[逐条原始结果](./${path.basename(input)})。`);
para('## 同一排序任务的三种操作方式');
para(`每种方式运行 ${comparison.rounds} 轮，每页 ${comparison.rowCount} 行。轮次使用相同的初始记录、按钮位置和排序条件，固定种子为 ${comparison.seed}，三种方式轮换先后顺序。每次要求只点一次指定按钮，页面全表排序正确，操作方也完整读回相同顺序。平价和同一出发时间须保持原顺序。`);
const sortGroups = by(comparison.samples, 'mode');
table(['方法','正确 / 尝试','P50 毫秒','P95 毫秒','点击正确','全表顺序正确','读回正确'], [...sortGroups].map(([mode, rows]) =>
  [label(mode), success(rows), time(rows,.5), time(rows,.95), count(rows,s=>s.correctClick), count(rows,s=>s.correctRows), count(rows,s=>s.correctRead)]));
const mouseSort = sortGroups.get('mouse-use');
const visualSort = sortGroups.get('screenshot-ocr');
if (mouseSort?.length && visualSort?.length) {
  const mouseMedian = percentile(mouseSort.map(r=>r.ms),.5);
  const visualMedian = percentile(visualSort.map(r=>r.ms),.5);
  const visualMisses = visualSort.filter(r => r.correctClick && r.correctRows && !r.correctRead);
  const missingNames = new Map();
  for (const r of visualMisses) {
    for (const name of r.expected.filter(n => !r.observed?.includes(n))) missingNames.set(name,(missingNames.get(name) || 0)+1);
  }
  const omitted = Array.from(missingNames, ([name,n]) => name + '（' + n + ' 轮）').join('、');
  para(`Mouse Use 的排序中位耗时比本地 OCR 少 ${(100*(1-mouseMedian/visualMedian)).toFixed(1)}%。OCR 有 ${visualMisses.length} 轮点击及页面排序都正确，但未能完整读回预期顺序。${omitted ? '读回记录缺少 ' + omitted + '。' : ''}`);
}
para('计时从寻找指定按钮至读完排序后的全表。Mouse Use 包含两次 CLI 启动、本机通信与结果读回。Playwright 复用浏览器连接。OCR 每轮重新截两张图，在第一张中识别文字并点击其坐标，再识别第二张中的行顺序，使用预热的 macOS Vision 英文识别。三组均剔除浏览器启动、预热、页面重置和独立裁判验证。各表 P50 是中位数，P95 取升序样本的第 ⌈0.95n⌉ 个。除特别说明外，计时包括失败尝试。');
table(['操作','方法','正确 / 尝试','P50 毫秒','P95 毫秒'], [...by(comparison.samples,'case')].flatMap(([name,group]) =>
  [...by(group,'mode')].map(([mode, rows]) => [label(name), label(mode), success(rows), time(rows,.5), time(rows,.95)])));
if (sortGroups.has('mouse-use')) para('排序期间，Mouse Use ' + focusSummary(sortGroups.get('mouse-use')) + '。');

async function optionalSamples(filename) {
  try { return JSON.parse(await readFile(path.join(dir, filename), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const modelGroups = [];
for (const [name,file] of [['模型读截图并点击坐标','model-visual.json'], ['模型读控件并调用 Mouse Use','model-semantic.json']]) {
  const payload = await optionalSamples(file);
  if (payload) modelGroups.push({name, file, samples:payload.samples});
}
if (modelGroups.length) {
  para('## 模型参与的端到端实测');
  if (modelGroups.some(r=>r.file === 'model-visual.json')) {
    para('截图路线由本次对话的视觉模型在隔离 Chrome 中读取截图，给出坐标后通过 Playwright 发送鼠标点击，再从第二张截图逐行抄回结果。工具耗时包括两次截图及坐标点击。官方 Computer Use API 的服务耗时需另外实测。');
  }
  if (modelGroups.some(r=>r.file === 'model-semantic.json')) {
    para('语义路线由模型读取控件快照，选择控件名称，经真实 Mouse Use CLI 点击并读回排序后的表格，再由模型逐行抄回结果。工具耗时包含 CLI 调用和浏览器通信。');
  }
  para('全链路计时从请求初始页面信息至模型提交完整行顺序，包含模型判断及工具往返。');
  table(['路线','正确 / 尝试','全链路 P50 秒','全链路 P95 秒','工具操作 P50 毫秒'],
    modelGroups.map(({name,samples}) => [name, success(samples),
      (percentile(samples.map(r=>r.ms),.5)/1000).toFixed(2),(percentile(samples.map(r=>r.ms),.95)/1000).toFixed(2),time(samples,.5,'browserMs')]));
  const ids = [...new Set(modelGroups.flatMap(group => group.samples.map(r=>r.round)))].sort((a,b)=>a-b);
  if (modelGroups.length === 2) {
    const paired = count(ids, id => {
      const [left, right] = modelGroups.map(g => g.samples.find(r => r.round === id));
      return left && right && left.case === right.case && Array.isArray(left.expected) &&
        JSON.stringify(left.expected) === JSON.stringify(right.expected);
    });
    para(`原始记录中，${paired}/${ids.length} 轮可以按轮次、排序条件和预期行顺序一一配对。`);
  }
  table(['轮次','任务',...modelGroups.map(g=>g.name+'，全程秒 / 结果')], ids.map(id => {
    const matches = modelGroups.map(g => g.samples.find(r => r.round === id));
    return [id, label(matches.find(Boolean).case), ...matches.map(r => r ? (r.ms/1000).toFixed(2)+' / '+(r.ok?'正确':'失败') : '—')];
  }));
  const links = modelGroups.map(({name,file}) => '['+name+'原始记录](./'+file+')').join(' · ');
  para('模型样本较少。'+(modelGroups.length > 1 ? '两条路线分开运行，执行先后未随机化。' : '')+'模型响应及工具调度都会造成波动，表中用时仅描述本次运行。'+links);
}
para('## 控件识别、业务操作与失败边界');
const cov = by(coverage.samples,'group');
const positive = cov.get('positive');
para(`按名称操作已支持的控件，完成并读回正确结果的任务为 ${success(positive)}。合成票价会随轮次变化，其中一班不提供经济舱，用于检验是否会把缺价误读成有价。`);
table(['任务','正确 / 尝试','P50 毫秒','P95 毫秒','页面实际等待 P50 毫秒'], [...by(positive,'case')].map(([name,rows]) =>
  [label(name), success(rows), time(rows,.5), time(rows,.95), time(rows,.5,'siteWaitMs')]));
para('上述延迟包含 CLI 启动和浏览器往返。异步两步的“页面实际等待”按两次真实页面回调分别计时并相加。页面可能受后台节流或系统负载影响。其余任务从已获取的文档开始，长列表末项计时还包含一次定名快照。');
table(['全量枚举','完整取回 / 尝试','取回正确名称 / 应有名称','P50 毫秒','P95 毫秒'], [...by(cov.get('discovery'),'case')].map(([,rows]) =>
  [rows[0].totalTargets + ' 个按钮', success(rows), ratio(sum(rows,'uniqueCorrect'),sum(rows,'totalTargets')),time(rows,.5),time(rows,.95)]));
para('完整枚举要求取回全部目标且顺序一致。“取回正确名称”按每次不同的正确名称求和，反映快照容量及覆盖率。');
table(['异常情形','符合预期 / 尝试','额外页面事件','P50 毫秒','P95 毫秒'], [...by(cov.get('guard'),'case')].map(([name,rows]) =>
  [label(name),success(rows),sum(rows,'unexpectedEvents'),time(rows,.5),time(rows,.95)]));
para('符合预期要求特定错误与页面副作用同时正确。歧义、禁用、隐藏和旧文档应零点击，等待读回超时的样例应只点击一次。');
table(['超出控件能力的场景','完成用户目标 / 尝试','复现该限制 / 尝试','P50 毫秒','P95 毫秒'], [...by(cov.get('unsupported'),'case')].map(([name,rows]) =>
  [label(name),ratio(count(rows,s=>s.taskCompleted),rows.length),success(rows),time(rows,.5),time(rows,.95)]));
const trusted = cov.get('unsupported').filter(r => r.case === 'trusted-click-required');
para(`需要可信手势的样例里，CLI 有 ${count(trusted, r => r.commandAcknowledged)}/${trusted.length} 次返回点击回执，网页实际确认 ${count(trusted,r=>r.taskCompleted)} 次。业务正确率按实际页面结果统计，异常拒绝和已知限制单列。此组 ${focusSummary([coverage])}。`);

para('## 并发、吞吐和后台标签');
const rawBatches = concurrency.batches.filter(b => b.case !== 'cross-tab-busy-drain');
const rawSamples = concurrency.samples.filter(b => b.case !== 'cross-tab-busy-drain');
para(`每个并发度、每种任务各跑 ${concurrency.rounds} 批，每批固定 ${concurrency.jobsPerBatch} 个请求。每次均调用真实 CLI 并要求读回页面回执。批内按指定宽度同时发起，待这一波返回后再发下一波，各轮交替测量顺序。任务完成率同时要求正确回执和独立事件记录。有效吞吐等于核实完成总数除以各批总墙钟时间。原始单次请求均不补发。`);
table(['位置','并发度','完成 / 提交','首试忙拒','正确 / 已回执','批次总秒数','有效操作/秒','成功 P50/P95 毫秒'], [...by(rawBatches,'case')].flatMap(([name,batches]) =>
  concurrency.widths.map(width => {
    const rows = batches.filter(r => r.concurrency === width);
    const done = rawSamples.filter(r=>r.case===name && r.concurrency===width && r.ok);
    const completed = sum(rows,'completed');
    const wall = sum(rows,'wallMs');
    return [label(name),width,ratio(completed,sum(rows,'attempted')),sum(rows,'firstBusy'),ratio(completed,sum(rows,'acknowledged')),
      (wall/1000).toFixed(2),rate(completed,wall),time(done,.5) + ' / ' + time(done,.95)];
  })));
para('忙拒是本机会话明确报告“浏览器忙，本条指令未发送”。本版本 native host 对同一浏览器会话实行互斥。不同按钮按各自事件核对，同一按钮的多次请求按整批累计点击数与全部回执核对。成功耗时从该请求发起时起算，批次墙钟从第一波发起至最后一波结束，包含所有失败与成功的耗时。');
const integrity = count(rawBatches,r=>r.observedMatchesAcknowledgements);
para(`原始并发的 ${integrity}/${rawBatches.length} 批中，所有核对到的点击数量和落点均与回执一致。所有原始批次 ${focusSummary(rawBatches)}。`);
const shared = rawBatches.filter(b => b.case === 'same-control');
const uniqueReceipts = count(shared, b => {
  const values = rawSamples.filter(s => s.case === b.case && s.round === b.round &&
    s.concurrency === b.concurrency && s.attempts.at(-1).acknowledged)
    .map(s => Number(s.attempts.at(-1).observed?.split('/').at(-1))).sort((a,c) => a-c);
  return values.length > 0 && values.every((x,i) => x === i + 1);
});
para(`同一按钮测试有 ${uniqueReceipts}/${shared.length} 批的成功回执覆盖连续计数 1 至该批已回执数，各值只出现一次。网页计数验证了总量。相同点击之间没有独立身份，无法还原各请求的实际执行次序。`);
const drain = concurrency.batches.filter(b => b.case === 'cross-tab-busy-drain');
if (drain.length) {
  const wall = sum(drain,'wallMs');
  const firstWall = sum(drain,'firstWallMs');
  table(['八路跨页任务','已回执或最终完成 / 提交','忙拒','补发','总秒数','每秒操作'], [
    ['首轮全部返回',ratio(sum(drain,'firstAcknowledged'),sum(drain,'attempted')),sum(drain,'firstBusy'),0,(firstWall/1000).toFixed(2),rate(sum(drain,'firstAcknowledged'),firstWall)],
    ['同批任务顺序补发后',ratio(sum(drain,'completed'),sum(drain,'attempted')),sum(drain,'finalBusy'),sum(drain,'retries'),(wall/1000).toFixed(2),rate(sum(drain,'completed'),wall)],
  ]);
  para(`补发只针对已明确拒发的请求，各顺序再试一次。超时和执行结果未知的请求保留原结果。末次核对事件与回执相符 ${count(drain,r=>r.observedMatchesAcknowledgements)}/${drain.length} 批。此组 ${focusSummary(drain)}。`);
}
const held = concurrency.blockedOverlap;
para(`另做 ${held.length} 轮确定重叠测试。先确认第一个标签已接到点击并正在等待读回，再从其他七个标签同时发起请求。旁路共提交 ${held.reduce((n,r)=>n + r.peers.length,0)} 个请求，忙拒 ${sum(held,'busyPeers')} 个，收到成功回执 ${sum(held,'acknowledgedPeers')} 个。主动释放第一个页面后，${count(held,r=>r.integrityOK)}/${held.length} 轮的主请求及旁路事件核对一致。此组 ${focusSummary(held)}。`);
para('## 结果适用范围');
para('这次测量覆盖指定本机和合成页面。模型等待、外网请求、验证码、第三方页面改版及实际机票库存都会改变真实任务的用时或完成率。一次同步点击即使收到回执，业务是否成功仍需读回页面状态。');

const output = path.join(dir,'report.md');
await writeFile(output, report.join('\n'));
console.log(output);
