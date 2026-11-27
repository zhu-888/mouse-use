const groupName = 'Mouse Use';
const taskPrefix = 'mouse-use-task:';
const leaseMs = 90_000;
const exclusive = action => navigator.locks.request('mouse-use:work-groups', action);

function taskKey(task) {
  if (typeof task !== 'string' || !/^[0-9a-f]{32}$/u.test(task))
    throw new Error('任务编号无效。');
  return taskPrefix + task;
}

function markerURL(task) {
  return chrome.runtime.getURL('group-status.html') + '#' + task;
}

async function originalMarker(id, task) {
  if (!Number.isInteger(id)) return null;
  const tab = await chrome.tabs.get(id).catch(() => null);
  return tab && (tab.pendingUrl || tab.url) === markerURL(task) ? tab : null;
}

async function inOriginalGroup(tab, state) {
  if (!tab || tab.pinned || !Number.isInteger(state.groupId) || tab.groupId !== state.groupId) return false;
  const group = await chrome.tabGroups.get(state.groupId).catch(() => null);
  return group?.title === groupName && !group.shared && group.windowId === state.windowId;
}

// The lock covers first use in a window and concurrent task starts/ends. Group
// IDs in session storage identify groups we created; a matching name alone never does.
async function groupTab(id) {
  let tab = await chrome.tabs.get(id);
  if (tab.active !== false || tab.groupId !== -1 || tab.pinned || tab.incognito)
    return {grouped:false};
  const windowId = tab.windowId;
  const win = await chrome.windows.get(windowId);
  if (win.type !== 'normal') return {grouped:false};

  const key = 'mouse-use-group:' + windowId;
  const stored = (await chrome.storage.session.get(key))[key];
  const group = Number.isInteger(stored) ? await chrome.tabGroups.get(stored).catch(() => null) : null;
  // The user may have selected, pinned, moved or grouped the tab while we were waiting.
  tab = await chrome.tabs.get(id);
  if (tab.windowId !== windowId || tab.active !== false || tab.groupId !== -1 || tab.pinned || tab.incognito)
    return {grouped:false};
  if (group?.windowId === windowId && group.title === groupName && !group.shared) {
    const groupId = await chrome.tabs.group({tabIds:id, groupId:group.id});
    return {grouped:true, groupId};
  }
  const groupId = await chrome.tabs.group({tabIds:id, createProperties:{windowId}});
  await chrome.tabGroups.update(groupId, {title:groupName, color:'blue'});
  await chrome.storage.session.set({[key]:groupId});
  return {grouped:true, groupId};
}

export function groupWorkTab(tabId) {
  return exclusive(() => groupTab(tabId));
}

export function groupStart(task, origin) {
  const key = taskKey(task);
  const url = new URL(origin);
  if (!['https:', 'http:'].includes(url.protocol) || url.origin !== origin)
    throw new Error('网站来源无效。');
  return exclusive(async () => {
    const previous = (await chrome.storage.session.get(key))[key];
    if (previous && previous.origin !== origin) throw new Error('任务来源已改变。');
    const state = {...previous, origin, expires:Date.now() + leaseMs};
    if (!previous) {
      const windows = (await chrome.windows.getAll({windowTypes:['normal']})).filter(win => !win.incognito);
      const win = windows.find(win => win.focused) || windows[0];
      if (!win) return {visible:false, reason:'no-window'};
      // Publish before creating the page so its very first read sees a live lease.
      await chrome.storage.session.set({[key]:state});
      try {
        const tab = await chrome.tabs.create({windowId:win.id, active:false, url:markerURL(task)});
        state.tab = tab.id;
        state.windowId = win.id;
        const grouped = await groupTab(tab.id).catch(() => ({grouped:false}));
        if (grouped.grouped) state.groupId = grouped.groupId;
      } catch (error) {
        await chrome.storage.session.remove(key);
        throw error;
      }
    }
    // A user who closes or visits another URL in a live marker has dismissed
    // it. Retain the lease so a heartbeat cannot create another tab behind them.
    await chrome.storage.session.set({[key]:state});
    await chrome.alarms.create(key, {when:state.expires});
    const tab = await originalMarker(state.tab, task);
    if (!tab) return {visible:false, reason:'status-closed'};
    if (!await inOriginalGroup(tab, state)) return {visible:false, reason:'status-ungrouped'};
    return {visible:true, tab:tab.id};
  });
}

async function finish(task, onlyIfExpired) {
  const key = taskKey(task);
  const state = (await chrome.storage.session.get(key))[key];
  if (!state) return {ended:false};
  if (onlyIfExpired && state.expires > Date.now()) {
    await chrome.alarms.create(key, {when:state.expires});
    return {ended:false};
  }
  await chrome.storage.session.remove(key);
  await chrome.alarms.clear(key);
  if (await inOriginalGroup(await originalMarker(state.tab, task), state)) {
    // Selection, ownership and URL can change while the group lookup is pending.
    const tab = await originalMarker(state.tab, task);
    if (tab?.active === false && !tab.pinned && tab.groupId === state.groupId)
      await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return {ended:true};
}

export function groupEnd(task) {
  taskKey(task);
  return exclusive(() => finish(task, false));
}

export function installGroupCleanup() {
  chrome.alarms.onAlarm.addListener(({name}) => {
    if (name.startsWith(taskPrefix))
      void exclusive(() => finish(name.slice(taskPrefix.length), true)).catch(() => {});
  });
}
