import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "playwright-core";

test("focus opens a named control once and verifies the DOM focus chain", async t => {
  const browser = await chromium.launch({headless:true, channel:process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath:process.env.MOUSE_USE_TEST_CHROME || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<button id="other">Other</button><div style="height:2500px"></div>
    <div id="host"></div><iframe title="Cabin" srcdoc='<input aria-label="Passenger">'></iframe>
    <div role="combobox" aria-label="Not focusable"></div><button disabled>Disabled</button>
    <input aria-label="Redirect" onfocus="document.querySelector('#other').focus({preventScroll:true})">
    <input aria-label="Duplicate"><input aria-label="Duplicate">`);
  await page.evaluate(() => {
    window.controlEvents = [];
    const host = document.querySelector("#host");
    const shadow = host.attachShadow({mode:"open"});
    shadow.innerHTML = '<div role="combobox" aria-label="Cabin selector" tabindex="0" aria-expanded="false"></div>';
    const box = shadow.firstChild;
    box.onfocus = () => { window.controlEvents.push("focus"); box.setAttribute("aria-expanded","true"); };
    box.onclick = () => window.controlEvents.push("click");
  });
  await page.addScriptTag({path:process.env.MOUSE_USE_TEST_DOM_BUNDLE || "extension/dom.js"});
  const run = (role, name) => page.evaluate(({role,name}) =>
    globalThis.mouseUseDom({op:"focus",role,name}), {role,name});
  const result = await run("combobox", "Cabin selector");
  assert.equal(result.focused, true);
  assert.equal(result.expanded, true);
  assert.deepEqual(await page.evaluate(() => ({
    target:document.activeElement.shadowRoot.activeElement.getAttribute("aria-label"),
    events:window.controlEvents, scroll:window.scrollY,
  })), {target:"Cabin selector",events:["focus"],scroll:0});
  await assert.rejects(run("combobox","Not focusable"), /FOCUS_NOT_CONFIRMED/);
  await assert.rejects(run("button","Disabled"), /DISABLED/);
  await assert.rejects(run("textbox","Duplicate"), /AMBIGUOUS/);
  await assert.rejects(run("textbox","Redirect"), /FOCUS_NOT_CONFIRMED/);
  assert.equal(await page.evaluate(() => document.activeElement.id), "other");

  const child = await page.evaluate(() => {
    const frame = document.querySelector("iframe");
    const doc = frame.contentDocument;
    const response = globalThis.mouseUseDom({op:"focus",role:"textbox",name:"Passenger"}, doc);
    return {focused:response.focused, activeFrame:document.activeElement === frame,
      activeChild:doc.activeElement.getAttribute("aria-label"), events:window.controlEvents};
  });
  assert.deepEqual(child, {focused:true,activeFrame:true,activeChild:"Passenger",events:["focus"]});
  await assert.rejects(page.evaluate(() => {
    const frame = document.querySelector("iframe");
    const doc = frame.contentDocument;
    const control = doc.createElement("input");
    control.setAttribute("aria-label","Remove frame");
    control.onfocus = () => frame.remove();
    doc.body.append(control);
    return globalThis.mouseUseDom({op:"focus",role:"textbox",name:"Remove frame"}, doc);
  }), /FOCUS_NOT_CONFIRMED/);
});
