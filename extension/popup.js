import {allowed, hostPattern, siteOrigin} from './popup-site.js';

const originLabel = document.getElementById('origin');
const status = document.getElementById('status');
const toggle = document.getElementById('toggle-site');
let tabId;
let origin;
let enabled = false;

async function refresh() {
  enabled = await allowed(origin);
  status.textContent = enabled ? '已允许 Codex 在后台操作此网站。' : '授权后，Codex 可以在后台操作此网站。';
  toggle.textContent = enabled ? '撤销网站授权' : '允许此网站';
  toggle.hidden = false;
}

toggle.addEventListener('click', async () => {
  toggle.disabled = true;
  try {
    // Request directly from the button gesture, before any asynchronous tab lookup.
    if (!enabled && !await chrome.permissions.request({origins: [hostPattern(origin)]})) {
      status.textContent = '你已取消授权。';
      return;
    }
    const reply = await chrome.runtime.sendMessage({
      op: enabled ? 'disableSite' : 'enableSite', tab: tabId, origin
    });
    if (!reply?.ok) throw new Error(reply?.error ?? '网站授权未更新。');
    await refresh();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    toggle.disabled = false;
  }
});

async function open() {
  chrome.runtime.sendMessage({op: 'wake'}).catch(() => {});
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  tabId = tab?.id;
  origin = siteOrigin(tab?.url);
  if (!origin) {
    status.textContent = '请在要操作的网站上打开此扩展。';
    return;
  }
  originLabel.textContent = origin;
  await refresh();
}

open().catch(error => { status.textContent = error.message; });
