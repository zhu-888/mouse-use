const task = location.hash.slice(1);
const key = 'mouse-use-task:' + task;
const activity = document.querySelector('#activity');
const site = document.querySelector('#site');
let timer;

async function refresh() {
  const state = (await chrome.storage.session.get(key))[key];
  const live = state && state.expires > Date.now();
  activity.textContent = live ? '正在后台操作网页' : '当前没有活动任务';
  if (state) site.textContent = state.origin;
  document.title = live ? '操作中 · ' + new URL(state.origin).host : '任务已结束 · Mouse Use';
  clearTimeout(timer);
  if (live) timer = setTimeout(refresh, state.expires - Date.now() + 1);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && key in changes) void refresh();
});
void refresh();
