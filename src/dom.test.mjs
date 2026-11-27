import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

test("semantic controls resolve labels, scope, visibility and current state", async (t) => {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath: process.env.MOUSE_USE_TEST_CHROME || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <section aria-label="退货"><button>筛选</button></section>
    <section><h2>订单列表</h2><button aria-label="筛选" onclick="this.setAttribute('aria-expanded','true')">⌄</button></section>
    <section hidden><button>筛选</button></section><div inert><button>忽略</button></div>
    <details><summary>更多</summary><button>隐藏</button></details>
    <label>筛选状态 <select><option>全部</option><option>待处理</option><option disabled>关闭</option></select></label>
    <fieldset disabled><button>锁定</button></fieldset>
    <label>密码 <input type="password" value="do-not-echo"></label>
    <label id="order-id">订单号</label><input aria-labelledby="order-id" oninput="document.querySelector('output').textContent=this.value">
    <output aria-label="结果"></output><a href="/other" target="_blank">另开</a>`);
  await page.addScriptTag({path:"extension/dom.js"});
  const run = (cmd) => page.evaluate(c => globalThis.mouseUseDom(c), cmd);
  const snapshot = await run({op:"snapshot"});
  assert.equal(snapshot.elements.filter(x => x.name === "筛选").length, 2);
  assert.ok(!snapshot.elements.some(x => ["隐藏", "忽略"].includes(x.name)));
  assert.ok(!JSON.stringify(snapshot).includes("do-not-echo"));
  await assert.rejects(run({op:"click",role:"button",name:"筛选"}), /AMBIGUOUS/);
  await assert.rejects(run({op:"click",role:"button",name:"筛选",scope:"订单列表",deadline:1}), /EXPIRED/);
  assert.equal((await run({op:"read",role:"button",name:"筛选",scope:"订单列表"})).expanded, undefined);
  assert.equal((await run({op:"click",role:"button",name:"筛选",scope:"订单列表"})).expanded,true);
  assert.equal((await run({op:"select",role:"combobox",name:"筛选状态",value:"待处理"})).value,"待处理");
  await assert.rejects(run({op:"select",role:"combobox",name:"筛选状态",value:"关闭"}), /DISABLED/);
  assert.equal((await run({op:"read",role:"option",name:"待处理"})).selected,true);
  await assert.rejects(run({op:"click",role:"button",name:"锁定"}), /DISABLED/);
  await assert.rejects(run({op:"click",role:"link",name:"另开"}), /NEW_TAB/);
  await run({op:"fill",role:"textbox",name:"订单号",value:"5530"});
  assert.equal((await run({op:"read",role:"status",name:"结果"})).text,"5530");
  await assert.rejects(run({op:"read",role:"status",origin:"https://elsewhere.test"}), /ORIGIN_CHANGED/);
});

test("a wait probe reads exactly one visible target and compares its full current state", async (t) => {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath: process.env.MOUSE_USE_TEST_CHROME || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <section aria-label="订单"><button hidden>待处理</button><output aria-label="当前筛选">待   处理</output></section>
    <section aria-label="退款"><button>待处理</button></section>
    <label>流水号<input></label>
    <label>状态<select><option value="pending">待处理</option></select></label>
    <label>口令<input type="password" value="secret"></label>`);
  await page.addScriptTag({path: "extension/dom.js"});
  const run = (cmd) => page.evaluate(c => globalThis.mouseUseDom(c), cmd);
  const probe = (target) => run({op: "probe", ...target});
  const pending = {role: "button", name: "待处理", scope: "订单"};
  assert.deepEqual(await probe(pending), {matched: false});
  await page.locator("button[hidden]").evaluate(e => { e.hidden = false; });
  assert.deepEqual(await probe(pending), {matched: true, observed: await run({op: "read", ...pending})});
  await assert.rejects(probe({role: "button", name: "待处理"}), /AMBIGUOUS/);
  assert.deepEqual(await probe({...pending, value: ""}), {matched: false});
  const status = {role: "status", name: "当前筛选", scope: "订单"};
  assert.equal((await probe({...status, text: "待  处理"})).observed.text, "待 处理");
  assert.deepEqual(await probe({...status, text: "处理"}), {matched: false});

  const prefix = "甲".repeat(500);
  await page.locator("output").evaluate((e, text) => { e.textContent = text; }, prefix + "乙");
  assert.deepEqual(await probe({...status, text: prefix}), {matched: false});
  assert.equal((await probe({...status, text: prefix + "乙"})).observed.text, prefix);
  const textbox = {role: "textbox", name: "流水号"};
  assert.equal((await probe({...textbox, value: ""})).matched, true);
  await page.getByLabel("流水号").fill(prefix + " 乙");
  assert.deepEqual(await probe({...textbox, value: prefix}), {matched: false});
  assert.equal((await probe({...textbox, value: prefix + " 乙"})).observed.value, prefix);
  const select = {role: "combobox", name: "状态"};
  assert.equal((await probe({...select, value: "待处理"})).matched, true);
  assert.deepEqual(await probe({...select, value: "pending"}), {matched: false});
  const password = {role: "textbox", name: "口令"};
  assert.deepEqual(await probe({...password, value: "secret"}), {matched: false});
  assert.equal(Object.hasOwn((await probe(password)).observed, "value"), false);
});

test("open components resolve scoped and slotted controls and preserve interaction guards", async (t) => {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath: process.env.MOUSE_USE_TEST_CHROME || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <section aria-label="主页面"><button>筛选</button></section>
    <section aria-label="航班"><div id="component"><button slot="action">筛选</button><button>未分配</button></div></section>
    <article id="headed"><h2 slot="title">乘客资料</h2></article>
    <div inert id="inert"></div><div aria-hidden="true" id="hidden"></div><div id="disabled" aria-disabled="true"></div>
    <div id="closed"></div><details><summary>展开</summary><div id="folded"></div></details>
    <a target="_blank" href="/next"><span id="outbound"></span></a>`);
  await page.evaluate(() => {
    window.clicks = [];
    document.querySelector("#component").attachShadow({mode:"open"}).innerHTML =
      '<section aria-label="舱位"><div id="nested"></div><slot name="action"><button>未显示后备</button></slot></section>';
    document.querySelector("#component").shadowRoot.querySelector("#nested").attachShadow({mode:"open"}).innerHTML =
      '<label>乘客<input></label><output aria-label="回执">未开始</output><dialog aria-label="旅客"><button>确认</button></dialog>';
    document.querySelector("#headed").attachShadow({mode:"open"}).innerHTML =
      '<header><slot name="title"></slot></header><button>编辑资料</button>';
    for (const id of ["inert", "hidden", "disabled", "folded", "outbound", "closed"]) {
      document.getElementById(id).attachShadow({mode:id === "closed" ? "closed" : "open"}).innerHTML =
        '<button>' + id + '</button>';
    }
    for (const button of document.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        window.clicks.push(button.getAttribute("slot") || "main");
        const component = document.querySelector("#component").shadowRoot;
        component.querySelector("#nested").shadowRoot.querySelector("output").textContent = "已筛选";
      });
    }
  });
  await page.addScriptTag({path:"extension/dom.js"});
  const run = command => page.evaluate(c => globalThis.mouseUseDom(c), command);
  const snapshot = await run({op:"snapshot"});
  const dupes = snapshot.elements.filter(el => el.name === "筛选");
  assert.equal(dupes.length, 2);
  assert.deepEqual(dupes.map(el => el.scope), ["主页面", "舱位"]);
  assert.deepEqual(dupes[1].scopes, ["舱位", "航班"]);
  assert.equal(snapshot.elements.find(el => el.name === "编辑资料").scope, "乘客资料");
  assert.ok(!snapshot.elements.some(el => ["inert","hidden","closed","folded","未分配","未显示后备","确认"].includes(el.name)));
  assert.equal(snapshot.elements.find(el => el.name === "disabled").disabled, true);
  await assert.rejects(run({op:"click",role:"button",name:"筛选"}), /AMBIGUOUS/);
  await assert.rejects(run({op:"click",role:"button",name:"disabled"}), /DISABLED/);
  await assert.rejects(run({op:"click",role:"button",name:"outbound"}), /NEW_TAB/);
  await run({op:"click",role:"button",name:"筛选",scope:"舱位"});
  assert.deepEqual(await page.evaluate(() => window.clicks), ["action"]);
  assert.equal((await run({op:"probe",role:"status",name:"回执",scope:"舱位",text:"已筛选"})).matched,true);
  await run({op:"fill",role:"textbox",name:"乘客",value:"Ada",scope:"航班"});
  assert.equal((await run({op:"read",role:"textbox",name:"乘客"})).value,"Ada");
  await page.evaluate(() => document.querySelector("#component").shadowRoot.querySelector("#nested")
    .shadowRoot.querySelector("dialog").showModal());
  assert.deepEqual((await run({op:"snapshot",role:"button"})).elements.map(el => el.name), ["确认"]);
  await assert.rejects(run({op:"click",role:"button",name:"筛选",scope:"主页面"}), /NOT_FOUND/);
});

test("child documents retain native input state and frame scopes across an open root", async (t) => {
  const browser = await chromium.launch({
    headless:true, channel:process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath:process.env.MOUSE_USE_TEST_CHROME || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("http://site.test/", route => route.fulfill({
    contentType:"text/html; charset=utf-8", body:'<section aria-label="航班"><div id="host"></div></section>',
  }));
  await page.goto("http://site.test/");
  await page.evaluate(async () => {
    const root = document.querySelector("#host").attachShadow({mode:"open"});
    const frame = document.createElement("iframe");
    frame.title = "详情";
    frame.srcdoc = '<label>乘客<input></label><label>舱位<select><option>经济</option><option>商务</option></select></label><button>关闭详情</button>';
    const loaded = new Promise(resolve => frame.addEventListener("load", resolve, {once:true}));
    root.append(frame);
    await loaded;
  });
  await page.addScriptTag({path:"extension/dom.js"});
  const child = (command, inheritedDisabled = false) => page.evaluate(({command, inheritedDisabled}) => {
    const [frame] = globalThis.mouseUseFrames();
    return globalThis.mouseUseDom({...command, origin:location.origin},
      frame.element.contentDocument, frame.scopes, inheritedDisabled, frame.regions);
  }, {command, inheritedDisabled});
  assert.deepEqual(await page.evaluate(() => globalThis.mouseUseFrames().map(f => f.scopes)), [["详情","航班"]]);
  assert.deepEqual((await child({op:"snapshot",role:"textbox"})).elements[0].scopes, ["详情","航班"]);
  assert.deepEqual((await child({op:"snapshot",role:"textbox"})).elements[0].scopeRoles, ["iframe","region"]);
  assert.equal((await child({op:"snapshot",role:"textbox",scope:"航班",scopeRole:"iframe"})).elements.length,0);
  assert.equal((await child({op:"snapshot",role:"textbox",scope:"航班",scopeRole:"region"})).elements.length,1);
  assert.equal((await child({op:"fill",role:"textbox",name:"乘客",scope:"航班",value:"Ada"})).value,"Ada");
  assert.equal((await child({op:"select",role:"combobox",name:"舱位",scope:"详情",value:"商务"})).value,"商务");
  await assert.rejects(child({op:"fill",role:"textbox",name:"乘客",value:"Ben"}, true), /DISABLED/);
  assert.equal((await child({op:"read",role:"textbox",name:"乘客"})).value,"Ada");
  await page.locator("#host").evaluate(e => { e.inert = true; });
  assert.equal(await page.evaluate(() => globalThis.mouseUseFrames().length),0);
  await page.locator("#host").evaluate(host => {
    host.inert = false;
    const frame = host.shadowRoot.querySelector("iframe");
    frame.contentDocument.querySelector("button").addEventListener("click", () => frame.remove(), {once:true});
  });
  assert.deepEqual(await child({op:"click",role:"button",name:"关闭详情",scope:"详情"}),{
    role:"button",name:"关闭详情",scope:"详情",scopes:["详情","航班"],scopeRoles:["iframe","region"],detached:true,
  });
  assert.equal(await page.evaluate(() => globalThis.mouseUseFrames().length),0);
});

test("scopeRole distinguishes an unnamed booking form and preserves ambiguity across forms", async (t) => {
  const browser = await chromium.launch({
    headless:true, channel:process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath:process.env.MOUSE_USE_TEST_CHROME || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <nav aria-label="Site"><button id="site">Search</button></nav>
    <section aria-label="Flights"><form id="booking"><button type="button" id="fare">Search</button></form></section>`);
  await page.evaluate(() => {
    window.actions = [];
    document.addEventListener("click", event => window.actions.push(event.target.id));
  });
  await page.addScriptTag({path:"extension/dom.js"});
  const search = params => page.evaluate(p => globalThis.mouseUseDom({role:"button",name:"Search",...p}),params);
  const controls = (await search({op:"snapshot"})).elements;
  assert.deepEqual(controls.map(el => el.scopeRoles), [["navigation"],["form","region"]]);
  assert.equal((await search({op:"snapshot",scopeRole:"form"})).elements.length,1);
  await assert.rejects(search({op:"click"}), /AMBIGUOUS/);
  await assert.rejects(search({op:"click",scope:"Flights",scopeRole:"form"}), /NOT_FOUND/);
  await search({op:"click",scopeRole:"form"});
  assert.deepEqual(await page.evaluate(() => window.actions),["fare"]);
  await page.evaluate(() => {
    const form = document.createElement("form");
    form.innerHTML = '<button type="button" id="second">Search</button>';
    document.body.append(form);
  });
  await assert.rejects(search({op:"click",scopeRole:"form"}), /AMBIGUOUS/);
  assert.deepEqual(await page.evaluate(() => window.actions),["fare"]);
  await page.locator("#booking").evaluate(el => el.setAttribute("aria-label","Flight search"));
  await search({op:"click",scope:"Flight search",scopeRole:"form"});
  await search({op:"click",scope:"Site",scopeRole:"navigation"});
  assert.deepEqual(await page.evaluate(() => window.actions),["fare","fare","site"]);
});

test("component button names and light children of closed components agree with Chromium accessibility", async (t) => {
  const browser = await chromium.launch({
    headless:true, channel:process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath:process.env.MOUSE_USE_TEST_CHROME || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <button><x-caption>过期字样</x-caption></button>
    <x-action role="button">旧文本</x-action>
    <button aria-label="明确名称"><x-caption></x-caption></button>
    <h3 id="label">引用名称</h3><button aria-labelledby="label"><x-caption></x-caption></button>
    <div id="closed"><button>未投影</button><button slot="control">已投影</button></div>
    <button style="display:contents">无独立布局盒</button><select><option>可见选项</option></select>`);
  await page.evaluate(() => {
    for (const host of document.querySelectorAll("x-caption,x-action")) {
      host.attachShadow({mode:"open"}).innerHTML = '<span aria-hidden="true">装饰</span><span>实际</span><span>名称</span>';
    }
    document.querySelector("#closed").attachShadow({mode:"closed"}).innerHTML = '<slot name="control"></slot>';
    window.clickedNames = [];
    document.querySelectorAll("button,x-action").forEach(el => el.addEventListener("click", () => window.clickedNames.push(el)));
  });
  await page.addScriptTag({path:"extension/dom.js"});
  const run = command => page.evaluate(c => globalThis.mouseUseDom(c), command);
  const actual = (await run({op:"snapshot",role:"button"})).elements.map(el => el.name).sort();
  const cdp = await page.context().newCDPSession(page);
  const ax = await cdp.send("Accessibility.getFullAXTree");
  const accessible = ax.nodes.filter(n => !n.ignored && n.role.value === "button").map(n => n.name.value).sort();
  assert.deepEqual(actual, accessible);
  assert.deepEqual(actual, ["实际名称","实际名称","明确名称","引用名称","已投影","无独立布局盒"].sort());
  await assert.rejects(run({op:"click",role:"button",name:"未投影"}), /NOT_FOUND/);
  await assert.rejects(run({op:"click",role:"button",name:"旧文本"}), /NOT_FOUND/);
  await assert.rejects(run({op:"click",role:"button",name:"实际名称"}), /AMBIGUOUS/);
  for (const name of ["已投影","无独立布局盒"]) await run({op:"click",role:"button",name});
  assert.deepEqual(await page.evaluate(() => window.clickedNames.map(el => el.textContent)), ["已投影","无独立布局盒"]);
  assert.equal((await run({op:"read",role:"option",name:"可见选项"})).selected,true);
});
