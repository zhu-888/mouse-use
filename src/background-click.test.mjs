import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "playwright-core";

test("background clicks check the native action of links, labels and submitters", async t => {
  const browser = await chromium.launch({headless:true, channel:process.env.MOUSE_USE_TEST_BROWSER || "chrome",
    executablePath:process.env.MOUSE_USE_TEST_CHROME || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<base target="_blank">
    <a href="#ticket" target="">Open ticket</a>
    <form target=""><button aria-label="Pay"><span role="button">Confirm payment</span></button></form>
    <form target="_self"><button id="send" formtarget="" aria-label="Send">Send</button></form>
    <label for="send" role="button">Send via label</label>
    <input type="file" id="upload" aria-label="Attachment">
    <label for="upload"><span role="button">Choose attachment</span></label>
    <form target="_blank"><button formtarget="_self">Save locally</button></form>
    <label for="check" role="button">Toggle selection</label>
    <input id="check" type="checkbox" aria-label="Selected">
    <a href="#same" target="_self">Same tab</a>`);
  await page.addScriptTag({path:process.env.MOUSE_USE_TEST_DOM_BUNDLE || "extension/dom.js"});
  await page.evaluate(() => {
    window.clicked = [];
    document.addEventListener("click", event => window.clicked.push(event.target.textContent));
    document.addEventListener("submit", event => event.preventDefault());
  });
  const click = (role, name) => page.evaluate(({role, name}) => globalThis.mouseUseDom({op:"click", role, name}), {role, name});
  await assert.rejects(click("link", "Open ticket"), /NEW_TAB/);
  await assert.rejects(click("button", "Confirm payment"), /NEW_TAB/);
  await assert.rejects(click("button", "Send via label"), /NEW_TAB/);
  await assert.rejects(click("button", "Choose attachment"), /NATIVE_PICKER/);
  assert.deepEqual(await page.evaluate(() => window.clicked), []);
  await click("button", "Save locally");
  await click("button", "Toggle selection");
  await click("link", "Same tab");
  assert.equal(await page.locator("#check").isChecked(), true);
  assert.equal(new URL(page.url()).hash, "#same");
});
