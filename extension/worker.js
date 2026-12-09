import {allowed, hostPattern, siteKey, siteOrigin} from './popup-site.js';
import {openBackgroundTab} from './background-tab.js';
import {groupEnd, groupStart, groupWorkTab, installGroupCleanup} from './work-groups.js';

const operations = new Set(['snapshot', 'click', 'clickAndWait', 'focus', 'read', 'fill', 'select', 'wait']);
// Only the CLI's disposable headless profile ships this worker entry point.
const windowless = chrome.runtime.getManifest().background.service_worker === 'windowless-worker.js';
if (!windowless) installGroupCleanup();
const waitFields = new Set(['role', 'name', 'scope', 'scopeRole', 'rowText', 'text', 'value']);
const observed = new Map();
const retryDelays = [350, 1200, 3500, 8000, 16000];
let nativePort;
let retryTimer;
let attempts = 0;

async function listTabs() {
  const [tabs, grants] = await Promise.all([chrome.tabs.query({}), chrome.storage.local.get(null)]);
  const origins = Object.keys(grants).filter(key => key.startsWith('site:') && grants[key] === true)
    .map(key => key.slice(5));
  const permitted = new Set((await Promise.all(origins.map(async origin =>
    await chrome.permissions.contains({origins: [hostPattern(origin)]}) ? origin : null
  ))).filter(Boolean));
  return tabs.flatMap(tab => {
    const origin = siteOrigin(tab.url);
    if (!permitted.has(origin) || tab.incognito) return [];
    return [{tab: tab.id, origin, title: tab.title || '', active: tab.active}];
  });
}

// Chrome serializes this function into the top document's isolated world. Resolve
// and act synchronously, so two frames cannot each receive the same click.
function inDocument(command, deadline, freshCredential) {
  const stale = 'STALE_DOCUMENT: 页面或内嵌页凭据已过期，请重新读取此标签页的 snapshot。';
  function checkTime() {
    if (Date.now() >= deadline) throw new Error('指令已过期，请重新读取页面。');
  }
  try {
    if (window !== window.top || location.origin !== command.origin || document.prerendering)
      throw new Error(stale);
    checkTime();
    const tree = [{doc: document, scopes: [], regions: [], disabled: false, scopeKey: ''}];
    for (const parent of tree) {
      checkTime();
      for (const frame of globalThis.mouseUseFrames(parent.doc)) {
        // contentDocument is unavailable across origins. Check the effective origin
        // too: about:blank/srcdoc may inherit it, sandboxed frames may have an opaque one.
        const doc = frame.element.contentDocument;
        if (!doc || doc.defaultView?.origin !== command.origin || doc.prerendering) continue;
        const scopes = [...new Set([...frame.scopes, ...parent.scopes])];
        const regions = [...frame.regions, ...parent.regions];
        tree.push({doc, scopes, regions, disabled: frame.disabled || parent.disabled,
          scopeKey: JSON.stringify([scopes, regions])});
      }
    }
    const previous = globalThis.mouseUseFrameSnapshot;
    // A document's isolated-world expando survives while that document is live.
    // Keeping only stamp values also lets the browser collect detached documents.
    const stamp = Symbol.for('local.mouse_use.snapshot.document');
    const sameTree = previous && previous.frames.length === tree.length &&
      tree.every(({doc, scopeKey}, i) => doc[stamp] === previous.credential + '/' + i &&
        scopeKey === previous.frames[i]);
    if (command.op !== 'snapshot' && (!sameTree || previous.credential !== command.document)) {
      if (!sameTree) delete globalThis.mouseUseFrameSnapshot;
      throw new Error(stale);
    }
    const credential = sameTree ? previous.credential : freshCredential;
    const run = (entry, op) => {
      checkTime();
      return globalThis.mouseUseDom({...command, op, deadline}, entry.doc, entry.scopes, entry.disabled, entry.regions);
    };
    let data;
    if (tree.length === 1) {
      data = run(tree[0], command.op);
    } else if (command.op === 'snapshot') {
      // Share the existing snapshot budget across all visible documents.
      const elements = [];
      let truncated = false;
      for (const entry of tree) {
        const portion = run(entry, 'snapshot');
        const available = 150 - elements.length;
        elements.push(...portion.elements.slice(0, available));
        if (portion.truncated || portion.elements.length > available) {
          truncated = true;
          break;
        }
      }
      data = {elements, truncated};
    } else {
      const matches = [];
      let target;
      for (const entry of tree) {
        const portion = run(entry, 'snapshot');
        if (portion.elements.length) {
          target = entry;
          matches.push(...portion.elements.slice(0, 6 - matches.length));
        }
        if (matches.length > 1) throw new Error('AMBIGUOUS: ' + JSON.stringify(matches));
      }
      if (target) data = run(target, command.op);
      else if (command.op === 'probe') data = {matched: false};
      else throw new Error('NOT_FOUND: No visible matching control was found');
    }
    if (command.op === 'snapshot' && !sameTree) {
      const frames = tree.map(({doc, scopeKey}, i) => {
        doc[stamp] = credential + '/' + i;
        return scopeKey;
      });
      globalThis.mouseUseFrameSnapshot = {credential, frames};
    }
    return {ok: true, credential, data};
  } catch (error) {
    return {ok: false, error: error.message || String(error)};
  }
}

async function operate(command, deadline, port) {
  const {tab: tabId, origin, op} = command;
  if (!await allowed(origin)) throw new Error('请先在该网站的扩展图标中授权。');
  // Check at dispatch even if the previous snapshot was taken in a background tab.
  // A selected tab in an unfocused browser window is still the user's visible page.
  const tab = await chrome.tabs.get(tabId);
  if (tab.incognito || siteOrigin(tab.url) !== origin || (tab.pendingUrl && tab.pendingUrl !== tab.url))
    throw new Error('目标标签页已改变，或此网站未获授权。请重新列出标签页。');
  if (tab.discarded || tab.frozen)
    throw new Error('此标签页已被浏览器休眠。请恢复页面后重试。');
  if (!windowless && tab.active !== false && !['snapshot', 'read', 'probe'].includes(op))
    throw new Error('FOREGROUND_TAB: 此标签页已在窗口中选中，本次未操作。请使用未选中的目标标签页。');

  // Adapted from the isolated top-frame and document pinning used by
  // the local capability pdd-ext-catalog-rawdata (background.mjs).
  let documentId;
  let freshCredential = null;
  if (op === 'snapshot') {
    // A first snapshot adopts an existing background work tab; leave selected,
    // pinned and manually grouped tabs where the user put them.
    if (!windowless && !tab.active && !tab.pinned && tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) {
      await groupWorkTab(tabId).catch(() => {});
    }
    const [installed] = await chrome.scripting.executeScript({
      target: {tabId, frameIds: [0]}, world: 'ISOLATED', files: ['dom.js'], injectImmediately: true
    });
    if (!installed?.documentId || installed.frameId !== 0) throw new Error('网页尚未准备好。');
    documentId = installed.documentId;
    freshCredential = crypto.randomUUID();
  } else {
    const snapshot = observed.get(tabId);
    if (typeof command.document !== 'string' || snapshot?.credential !== command.document ||
        snapshot?.origin !== origin)
      throw new Error('页面凭据已过期，请先重新读取此标签页的 snapshot。');
    documentId = snapshot.document;
  }

  if (Date.now() >= deadline || port !== nativePort) throw new Error('指令已过期或连接已断开。');
  const [response] = await chrome.scripting.executeScript({
    target: {tabId, documentIds: [documentId]}, world: 'ISOLATED',
    func: inDocument, args: [command, deadline, freshCredential], injectImmediately: true
  });
  if (response?.documentId !== documentId || response.frameId !== 0)
    throw new Error('目标页面已改变，请重新读取页面。');
  if (!response.result?.ok) throw new Error(response.result?.error || '页面未返回执行结果。');
  if (op === 'snapshot' && Date.now() < deadline && port === nativePort)
    observed.set(tabId, {document: documentId, credential: response.result.credential, origin});
  return {document: response.result.credential, data: response.result.data};
}

async function withDeadline(promise, deadline, message) {
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), Math.max(0, deadline - Date.now()));
    });
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function runInTab(command, deadline, port) {
  // Release the locks between observations so site revocation can take effect while waiting.
  return navigator.locks.request(hostPattern(command.origin), {mode: 'shared'}, () =>
    navigator.locks.request('tab:' + command.tab, {ifAvailable: true}, lock => {
      if (!lock) throw new Error('此标签页正在执行另一条指令。');
      if (Date.now() >= deadline || port !== nativePort) throw new Error('指令已过期或连接已断开。');
      // Frozen pages may never resolve executeScript. Bound each lock holder.
      return withDeadline(operate(command, deadline, port), deadline, '网页响应超时，请先核对页面状态。');
    })
  );
}

function checkRowText(value) {
  if (value === undefined) return;
  const text = typeof value === 'string' && value.trim().replace(/\s+/gu, ' ');
  if (!text || [...text].length > 500) throw new Error('同行文字应包含 1 至 500 个字符。');
}

function parseWait(waitFor) {
  if (!waitFor || typeof waitFor !== 'object' || Array.isArray(waitFor))
    throw new Error('等待条件无效。');
  const {timeoutMs = 3000, ...target} = waitFor;
  checkRowText(target.rowText);
  if (!Object.entries(target).every(([key, value]) => waitFields.has(key) && typeof value === 'string') ||
      !(target.role?.trim() || target.name?.trim()) ||
      (target.text !== undefined && target.value !== undefined))
    throw new Error('请指定等待控件的角色或名称，并选择一种结果匹配方式。');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000)
    throw new Error('等待时限应为 1 至 5000 毫秒。');
  return {target, timeoutMs};
}

const waitTimeout = 'WAIT_TIMEOUT: 等待条件未在时限内满足。';

async function waitForObservation(probe, deadline, port) {
  while (Date.now() < deadline) {
    const result = await runInTab(probe, deadline, port);
    if (Date.now() >= deadline) break;
    if (result.data.matched) return result.data.observed;
    // The service worker timer also works when the target page throttles its own timers.
    await new Promise(resolve => setTimeout(resolve, Math.min(80, deadline - Date.now())));
  }
  throw new Error(waitTimeout);
}

async function dispatch(port, message) {
  const {command} = message;
  if (command?.op === 'groupStart' || command?.op === 'groupEnd') {
    if (windowless || typeof command.task !== 'string' || !/^[a-f0-9]{32}$/.test(command.task) ||
        (command.op === 'groupStart' && (!command.origin || siteOrigin(command.origin) !== command.origin)))
      throw new Error('分组状态请求无效。');
    if (port !== nativePort || Date.now() >= message.deadline) throw new Error('分组状态请求已过期。');
    return command.op === 'groupStart' ? groupStart(command.task, command.origin) : groupEnd(command.task);
  }
  if (command?.op === 'tabs') return listTabs();
  if (command?.op === 'open') return openBackgroundTab(command.url, () => {
    if (port !== nativePort || Date.now() >= message.deadline) throw new Error('指令已过期或连接已断开。');
  });
  if (!command || !operations.has(command.op) || !Number.isInteger(command.tab) ||
      typeof command.origin !== 'string' || siteOrigin(command.origin) !== command.origin)
    throw new Error('无效指令。请指定操作、标签页和网站来源。');
  checkRowText(command.rowText);
  const now = Date.now();
  const deadline = Number.isFinite(message.deadline) ? Math.min(now + 9000, message.deadline) : now + 7000;
  if (command.op !== 'clickAndWait' && command.op !== 'wait') return runInTab(command, deadline, port);

  const {waitFor, ...action} = command;
  const {target, timeoutMs} = parseWait(waitFor);
  const clicked = command.op === 'clickAndWait' ? await runInTab({...action, op: 'click'}, deadline, port) : null;
  const receipt = clicked || {document: action.document};
  const until = Math.min(Date.now() + timeoutMs, deadline);
  const probe = {op: 'probe', tab: action.tab, origin: action.origin, document: receipt.document, ...target};
  try {
    const observed = await withDeadline(waitForObservation(probe, until, port), until, waitTimeout);
    return {...receipt, observed};
  } catch (error) {
    const reason = Date.now() >= until ? waitTimeout : error.message;
    throw new Error(clicked ? `点击已发出。 ${reason} 请先读取页面状态，再决定下一步。` : reason);
  }
}

function connect() {
  if (nativePort) return;
  clearTimeout(retryTimer);
  const port = chrome.runtime.connectNative('local.mouse_use');
  nativePort = port;
  const started = Date.now();
  port.onMessage.addListener(async message => {
    if (message?.id == null) return;
    let response;
    try {
      response = {id: message.id, ok: true, result: await dispatch(port, message)};
    } catch (error) {
      response = {id: message.id, ok: false, error: error.message || String(error)};
    }
    if (nativePort === port) {
      try { port.postMessage(response); } catch { /* Native host exited during execution. */ }
    }
  });
  port.onDisconnect.addListener(() => {
    // Reading lastError acknowledges the expected case that setup has not run yet.
    void chrome.runtime.lastError;
    if (nativePort !== port) return;
    nativePort = undefined;
    if (Date.now() - started > 20000) attempts = 0;
    if (attempts < retryDelays.length) retryTimer = setTimeout(connect, retryDelays[attempts++]);
  });
}

function wake() {
  attempts = 0;
  connect();
}

chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(wake);

async function dropUnusedHostPermission(pattern) {
  // Browser match patterns span all ports. Preserve permission for sibling origins.
  const grants = await chrome.storage.local.get(null);
  const stillUsed = Object.keys(grants).some(key => key.startsWith('site:') && grants[key] === true &&
    hostPattern(key.slice(5)) === pattern);
  if (!stillUsed) await chrome.permissions.remove({origins: [pattern]});
}

async function forgetSite(origin) {
  for (const [tabId, snapshot] of observed) {
    if (snapshot.origin === origin) observed.delete(tabId);
  }
  await chrome.storage.local.remove(siteKey(origin));
}

async function changeSite({op, origin, tab: tabId}) {
  if (typeof origin !== 'string' || siteOrigin(origin) !== origin || !Number.isInteger(tabId))
    throw new Error('网站来源无效。');
  const pattern = hostPattern(origin);
  return navigator.locks.request(pattern, async () => {
    if (op === 'enableSite') {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.incognito || siteOrigin(tab.url) !== origin || (tab.pendingUrl && tab.pendingUrl !== tab.url))
          throw new Error('标签页已经改变，请重新打开扩展。');
        if (!await chrome.permissions.contains({origins: [pattern]})) throw new Error('浏览器未授予此网站权限。');
        await chrome.storage.local.set({[siteKey(origin)]: true});
      } catch (error) {
        await dropUnusedHostPermission(pattern);
        throw error;
      }
      return;
    }
    await forgetSite(origin);
    await dropUnusedHostPermission(pattern);
  });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return;
  if (message?.op === 'wake') { wake(); reply({ok: true}); return; }
  if (message?.op !== 'enableSite' && message?.op !== 'disableSite') return;
  changeSite(message).then(() => reply({ok: true}), error => reply({ok: false, error: error.message}));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => observed.delete(tabId));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') observed.delete(tabId);
});
chrome.permissions.onRemoved.addListener(async () => {
  const grants = await chrome.storage.local.get(null);
  await Promise.all(Object.keys(grants).filter(key => key.startsWith('site:')).map(key => {
    const pattern = hostPattern(key.slice(5));
    return navigator.locks.request(pattern, async () => {
      if (!await chrome.permissions.contains({origins: [pattern]})) await forgetSite(key.slice(5));
    });
  }));
});
