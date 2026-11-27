import {allowed, hostPattern} from './popup-site.js';
import {groupWorkTab} from './work-groups.js';

export async function openBackgroundTab(url, checkConnection) {
  let page;
  try { page = new URL(url); } catch { throw new Error('请指定完整的 HTTP(S) 网址。'); }
  if (!['https:', 'http:'].includes(page.protocol) || page.username || page.password)
    throw new Error('请使用不含登录凭据的 HTTP(S) 网址。');
  return navigator.locks.request(hostPattern(page.origin), {mode: 'shared'}, async () => {
    if (!await allowed(page.origin)) throw new Error('SITE_NOT_GRANTED: 请先为这个网站授权。');
    const windows = await chrome.windows.getAll({windowTypes: ['normal']});
    const normal = windows.filter(win => !win.incognito);
    const win = normal.find(win => win.focused) || normal[0];
    if (!win) throw new Error('没有可用的普通窗口，无法新建后台标签。');
    checkConnection();
    const tab = await chrome.tabs.create({windowId: win.id, active: false, url: page.href});
    // The page was already opened. A grouping failure must never trigger another open.
    if (tab.active === false) await groupWorkTab(tab.id).catch(() => {});
    return {tab: tab.id, origin: page.origin, title: tab.title || '', active: tab.active};
  });
}
