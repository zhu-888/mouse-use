import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "playwright-core";
import {testExecutable} from "../tests/support/chrome.mjs";

test("row text scopes anonymous buttons to rendered labels without changing their names", async t => {
  const browser = await chromium.launch({executablePath:await testExecutable(process.env.MOUSE_USE_TEST_BROWSER || "chrome")});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <section aria-label="Cabins">
      <div><span>Economy</span><button id="eco"></button></div>
      <div><span> Business <i hidden>other</i><i aria-hidden="true">hidden</i></span><button id="biz"></button></div>
      <div><span>Business <b>Suite</b></span><button id="suite"></button></div>
      <div><span>Shared</span><button id="plus"></button><button id="minus"></button></div>
      <div><span style="opacity:0">Ghost</span><button></button></div>
      <section style="opacity:0"><div><span>Faded row</span><button></button></div></section>
      <div><span>Faded button</span><button style="opacity:0"></button></div>
      <div><span>One</span><span>Two</span><button></button></div>
      <div><div><span>Elsewhere</span></div><button></button></div>
      <div><button id="name">Its own name</button><button></button></div>
    </section>
    <section aria-label="Other"><ul><li><span>Business</span><button id="list"></button></li></ul></section>
    <table><tr><th> Row  A </th><td>98.50</td><td><button id="table"></button></td></tr></table>
    <table><tr><th>Outer row</th><td><div><article><button id="other-card"></button></article></div></td></tr>
      <tr><th>Second outer row</th><td><table><tr><td>Nested row</td><td><button id="nested-row"></button></td></tr></table></td></tr></table>
    <div id="component"></div>
    <output aria-label="Events"></output>`);
  await page.evaluate(() => {
    const root = document.querySelector("#component").attachShadow({mode:"open"});
    root.innerHTML = '<div><slot></slot></div>';
    document.querySelector("#component").innerHTML = '<span>Slotted</span><button id="slot"></button>';
    document.addEventListener("click", e => document.querySelector("output").textContent += e.composedPath()[0].id + " ");
  });
  await page.addScriptTag({path:"extension/dom.js"});
  const run = command => page.evaluate(cmd => globalThis.mouseUseDom(cmd), command);
  const button = {role:"button", name:""};
  const namedRow = (op, rowText, scope) => run({op, ...button, rowText, scope});
  const snap = await namedRow("snapshot","Business");
  assert.deepEqual(snap.elements.map(e => [e.name,e.rowText,e.scope]), [
    ["","Business","Cabins"], ["","Business","Other"],
  ]);
  const hints = (await run({op:"snapshot",...button,scope:"Cabins"})).elements.map(e => e.rowText);
  assert.ok(hints.includes("Business") && hints.includes("Business Suite"));
  await assert.rejects(namedRow("click","Business"), /AMBIGUOUS/);
  await assert.rejects(namedRow("click","Shared"), /AMBIGUOUS/);
  for (const missing of ["Ghost","Faded row","Faded button","Outer row","Second outer row","One","Two","Elsewhere","Its own name","Bus","hidden"])
    await assert.rejects(namedRow("click",missing), /NOT_FOUND/, missing);
  await assert.rejects(namedRow("read"," "), /BAD_TARGET/);
  await assert.rejects(namedRow("read","x".repeat(501)), /BAD_TARGET/);
  assert.equal(await page.locator("output").textContent(), "");
  assert.equal((await namedRow("click"," Business  ","Cabins")).rowText, "Business");
  await namedRow("click","Business Suite","Cabins");
  await namedRow("click","Business","Other");
  await namedRow("click","Row  A");
  await namedRow("click","Nested row");
  await namedRow("click","Slotted");
  assert.equal(await page.locator("output").textContent(), "biz suite list table nested-row slot ");
});
