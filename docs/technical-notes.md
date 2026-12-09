# 客户端用法与历次实测

从项目根目录执行本文中的命令。[返回安装与演示](../README.md)

## 安装诊断与本地演示

`python3 native/mouse_use.py doctor` 默认检查日常 Chrome，`python3 native/mouse_use.py --browser edge doctor` 检查 Edge。两者都可在 `doctor` 后加 `--json`。诊断只读取本包的 skill 链接、对应浏览器的 Native Messaging 注册与启动器、可连接的本地会话数量以及无窗口浏览器路径。宿主就绪且连接数为 0 时，按报告里的实际路径加载扩展。已加载时在扩展管理页重新加载。可用 `demo` 实测网站操作链路。

`python3 native/mouse_use.py demo` 在本机随机端口提供随包的延迟订单页，自动选择 Chrome for Testing，其次是 Edge。它点击「订单列表」内的筛选按钮，等到选项出现后点击「待处理」，然后分别读取订单、退款两区的状态并核对。`--show-seconds 10` 让任务在读回后再保持 10 秒，便于查看已连接浏览器中的标签组。允许 0 至 30 秒，默认 0。正常退出前采样的 `activityGroup` 与 `before`、`after` 一起输出。

## 查询任务分组状态

在正在运行的 `headless` 会话输入一行 `["activity"]`。例如收到 `{"ok":true,"result":{"visible":false,"reason":"not-connected"}}` 表示最近一次检查时尚无日常配置连接。启动时找不到唯一配置，会话每隔约 2 秒再查一次。出现唯一连接并成功创建状态页后，同一条查询会返回 `{"ok":true,"result":{"visible":true}}`。选定配置后会固定同一个套接字。首次创建状态页时若收到 `no-window`，会话保持该配置并继续等待，直到用户自行打开普通窗口。状态更新来自创建和后续续期回执，正常续期间隔约 30 秒。

## 桌面焦点与两种连接方式

用 `python3 native/mouse_use.py headless --url 'https://example.org/'` 启动一次独立的无窗口会话。自动选择已安装的 Chrome for Testing，其次是 Edge。可在子命令前加 `--browser edge` 来指定 Edge。国际化域名使用 Punycode 写法。就绪消息给出 `target.tab` 和 `target.origin`，后续命令与 stream 的格式相同。退出时发送 EOF，本次会话的扩展、本机宿主、下载和临时配置一起清理。

连接日常浏览器时，`tabs` 的 `active` 表示该页是否在自己的窗口中被选中。`open --url URL` 在已有窗口为已授权来源创建未选中的工作标签。写入前扩展重新检查目标。用户已切到目标页时，命令返回 `FOREGROUND_TAB`。后台标签上的站点脚本可能在点击时动态更改链接目标并唤起新标签，要求桌面焦点隔离的任务使用 headless。

运行 `python3 tests/headless-e2e.py` 可在 macOS 同时检查网页结果和桌面焦点。它在启动浏览器前订阅应用激活事件，并在测试期间采样上屏窗口。Chrome 与 Edge 使用单独的临时配置。运行 `node tests/foreground-e2e.mjs` 可复测已连接浏览器中的前台输入框、选区和窗口事件。

## 一个任务复用一个客户端

在 Codex 中使用 Mouse Use 时，多步任务会启动一次客户端。脚本也可以运行 `python3 native/mouse_use.py stream`。看到带有 `ready` 和浏览器会话标识的 JSON 后，每行输入一个 JSON 参数数组，例如 `["tabs"]`。每条指令收到回执后再发下一条。管道关闭输入或在终端按 Ctrl-D 即结束，下一次任务可重新连接。浏览器同时连接多个配置时，在 `stream` 前传 `--session ID`。

在已有的 Python 程序中可以直接调用。以下示例从项目根目录运行，后续命令沿用同一个 `client`。

```python
from native.mouse_use import Client

client = Client()
tabs = client.call(["tabs"])
```

从其他项目调用时，也可以将已安装 skill 的 `scripts/` 加入 Python 模块搜索路径，再用 `from mouse_use import Client`。这两种调用方式均选择一次浏览器会话。每条网页命令都通过本机套接字发送给扩展，网页重载后重新获取文档编号。[筛选和结果读回示例](../mouse-use/SKILL.md)

## 只读等待

查询已提交或页面正在自行加载时，先取一次 `snapshot`，再把实际的标签编号、来源、文档编号传给 `wait`。下例等到「查询状态」的可见文字变为「已完成」，然后返回页面实际读到的控件。

```json
["wait","--tab","TAB","--origin","ORIGIN","--document","DOC","--role","status","--name","查询状态","--text","已完成","--timeout-ms","5000"]
```

只等控件出现时，省略 `--text`。输入框或下拉选项可用 `--value`。同名控件用 `--scope` 指定区域。默认等待 3000 毫秒，支持 1 至 5000 毫秒。回执里的 `observed` 是实际读值。若网页已重新加载，先获取新快照，确认还是原任务的页面，再继续。

## 点击后等待结果

从 0.2.0 起，`click` 可以在同一次调用里点击并等待读回。例如点开“筛选”后，等“订单列表”下的“待处理”按钮出现；点选它后，等“当前筛选”显示“待处理”。这两次调用各只点击一次。已加载过旧版开发扩展的浏览器可在扩展管理页点“重新加载”。

等待目标用 `--wait-role`、`--wait-name` 和独立的 `--wait-scope` 指定。只指定控件时，找到唯一可见匹配就返回。如需核对内容，可加 `--wait-text` 匹配读回的文本，或用 `--wait-value` 匹配文本框的值或单选下拉框的选项显示名。成功响应中的 `data` 是被点击的控件，`observed` 是条件满足时读到的控件。默认等待 3000 毫秒，`--wait-timeout-ms` 支持 1 至 5000 毫秒。若返回 `WAIT_TIMEOUT`，先读页面确认点击后的状态。[完整命令示例](../mouse-use/SKILL.md)

## 连接与适用范围

0.4.0 支持通过 `focus` 让有名称的控件取得页面内的焦点。自定义组合框展开后，用 `snapshot --role button --name ''` 可查看无名按钮的同行文字。在回执里核对 `rowText` 后，用 `click --role button --name '' --row-text Business` 选择对应按钮，再从网页核对舱位和人数。以上命令省略了标签、来源及文档参数。[完整示例](../mouse-use/SKILL.md)

- 扩展与 Codex 在本机通过 Chrome Native Messaging 和当前用户的 Unix 套接字通信。CLI 的 `sessions` 列出已连接的会话，`tabs` 只列出已授权来源的标签。显示没有连接时，重新运行安装命令，在 Chrome 中启用扩展并打开一次弹窗。
- 每个来源按协议、主机和端口单独记录。页面重新加载后，先取新快照。后台操作沿用指定的标签页；页面自身的脚本仍可能发起导航或调用浏览器界面。
- 0.3.0 可以按名称定位开放 Shadow DOM、分配到插槽的控件，以及同源 iframe 里的控件。主页面和组件里按钮重名时，按快照返回的区域名用 `--scope` 区分；框架标题也可作为区域。跨域 iframe、封闭组件内部、Canvas 像素控件和仅接受可信手势的动作仍有限制。
- 快照返回的 `document` 同时标识主页面与当前可见的同源内嵌文档。内嵌页加载或替换后重新取快照；若发生在点击后的等待期间，先读取页面状态，核实点击是否已生效。
- 若同页有两个 Search，快照里可用 `scopeRoles` 区分所属区域。例如仅一个按钮在预订表单中时，加 `--scope-role form` 可选择该按钮。若两个都在表单内，仍返回歧义。`--scope-role` 与 `--scope` 同时传入时，两者必须对应同一祖先区域。
- Edge 使用同一份扩展。需要启用时运行 `python3 install.py --browser edge`，再到 `edge://extensions` 加载 `extension` 文件夹，为目标站点授权。CLI 在子命令前使用 `--browser edge`。

## 实现与验证

网页控件识别复用 MIT 许可的 `dom-accessibility-api`，许可证保存在打包文件里。后台脚本复用了本地能力卡 `pdd-ext-catalog-rawdata` 中按标签和文档定位的做法。运行时直接调用 Chrome 提供的扩展接口，不需要远程调试端口。

开发时使用 `npm ci && npm run build` 重新生成扩展的 DOM 脚本。运行 `npm run test:dom` 检查控件定位，运行 `python3 -m unittest discover -s native -p 'test_*.py'` 检查本机通信。

运行 `node tests/bench/complex-controls.mjs` 可在临时 Chrome 配置中核对主页面、组件和内嵌页的三个同名按钮。脚本也会检查子框重载、不同来源和后台标签状态。用 `MOUSE_USE_TEST_BROWSER=edge` 可复跑同一组检查。[复杂控件与马航官网验收](../benchmarks/2026-11-26-complex-controls/report.md)

运行 `node tests/bench/cabin-controls.mjs` 可复测聚焦与同行定位。Chrome 156 和 Edge 158 分别测试了三个舱位的六种排列，全部只点中 Business 一次。仅有 Business Suite 或有两个 Business 时，均没有点击。另测了主页面与子框出现同名行时按框架标题区分。两种浏览器均记录到零次前台标签激活。[Chrome 结果](../benchmarks/2026-11-26-cabin-controls/chrome.json) · [Edge 结果](../benchmarks/2026-11-26-cabin-controls/edge.json)

### 可复跑的沙盒基准

运行 `node tests/bench/run.mjs`，在命令输出的目录中读取 `samples.json`。运行 `node tests/bench/report.mjs <样本文件路径>` 生成中文报告。三组测试依次启动独立 Chrome 配置，只给随机端口的本机样例授权。macOS 上的截图对照需要 `swiftc` 和系统 Vision 框架；Chrome for Testing 的路径支持 `MOUSE_USE_TEST_EXECUTABLE`。

基准覆盖票价与时间排序、读回顺序、表单和延迟更新、长列表发现，以及单个浏览器会话内并发 1、2、4、8 个命令。每次请求均与样例页面的独立状态或事件核对。固定种子让不同方法遇到同样的按钮位置、重复价格和输入行序。模型端到端对照另行运行 `node tests/bench/visual-session.mjs <输出目录>`（看图选坐标）以及 `node tests/bench/visual-session.mjs <输出目录> --semantic`（读控件选名称）。两种方式均需按终端提示抄回六轮结果行序，完成后重新生成报告。[本机实测报告与原始记录](../benchmarks/2026-11-26/report.md)

### 复用客户端后的排序耗时 · 2026-11-26

使用同一台 Mac 的独立 Chrome 156，按相同种子轮换测试三种方式。每轮更换按钮位置及航班初始顺序，核对一次点击与八行顺序，三组均为 36/36 正确，前台标签激活均为 0。两种 Mouse Use 方式都先查控件，再点击并读回；常驻版本复用了客户端进程。

| 调用方式 | 中位耗时 | P95 |
| --- | ---: | ---: |
| Mouse Use 每条命令启动一次 CLI | 68.66 毫秒 | 101.74 毫秒 |
| Mouse Use 复用客户端 | 4.57 毫秒 | 6.40 毫秒 |
| Playwright 按角色定位 | 33.58 毫秒 | 37.55 毫秒 |

上表计客户端就绪后的浏览器操作。单独测得客户端从启动至就绪为 31.79 毫秒，含启动的第一轮完整排序为 36.91 毫秒，各一次。页面同步完成排序，计时排除了模型判断和网络请求。Mouse Use 触发 DOM 点击，Playwright 还执行其鼠标点击所需的可操作性检查。复跑命令为 `node tests/bench/session.mjs`。[最终版逐轮数据](../benchmarks/2026-11-26-session/samples.json)

后续在 Chrome 做了 24 对新客户端与常驻客户端的排序，从启动计到完整读回的中位数为 35.93 毫秒，复用后为 4.35 毫秒。另测了模型看图与读控件、网页延迟、八标签并发、途中断线和 Edge 排序。[扩展测试与逐次记录](../benchmarks/2026-11-26-stream-followup/report.md)

### 0.2.0 后台等待验收 · 2026-11-26

在独立 Chrome 和 Edge 配置里，测试页将菜单展开与订单状态更新各延迟 300 毫秒。两条带等待条件的点击命令分别返回目标选项和最终状态。订单区两个按钮各收到一次点击，退款仍显示“全部”，前台标签激活次数为 0。另测了等待超时和点击后导航的情况。使用 `orders.html?delayed` 可在样例页体验延迟更新。

在同一独立 Chrome 的即时更新样例中，交替运行普通点击和带条件的点击各 5 轮，从读取初始快照计到读回“待处理”。普通流程需要 5 次 CLI 调用（193、166、314、215、184 毫秒，中位数 193）；新版需要 3 次（101、99、111、103、106 毫秒，中位数 103）。计时含 CLI 启动和浏览器通信，不含模型思考和聊天时间。

### 0.1.0 本机验收记录 · 2026-11-26

每轮从“全部”开始，把订单列表筛成“待处理”并读回，退款列表保留“全部”。以下为本次交付复测的五轮原始耗时。

| 方式 | 五轮耗时，毫秒 | 中位数 | 成功 |
| --- | --- | --- | --- |
| Mouse Use，Chrome for Testing 156 | 178、200、194、183、176 | 183 毫秒 | 5/5 |
| Mouse Use，Edge 158 | 169、166、160、175、399 | 169 毫秒 | 5/5 |
| Computer Use，日常 Chrome，截图与坐标点击 | 1408、973、924、948、1060 | 973 毫秒 | 5/5 |

Mouse Use 两组都通过真实扩展和本机 CLI 执行五条命令：读控件、点“筛选”、读展开的选项、点“待处理”、读回结果。整个过程另一个标签保持激活，记录到的标签激活事件均为 0。

截图对照在相同 HTML 样例上先校准两处坐标，每轮读取三张截图、点击两次，并对照已确认的结果截图。三组均计浏览器操作链路，排除安装、重置样例、模型推理和对话往返。两种 Chrome 配置不同，耗时反映本机这个任务。

运行 `node tests/chrome-e2e.mjs` 可重跑 Chrome 验收。用 `MOUSE_USE_TEST_EXECUTABLE` 指定 Chrome for Testing 的可执行文件；Edge 使用 `MOUSE_USE_TEST_BROWSER=edge node tests/chrome-e2e.mjs`。脚本创建独立的浏览器配置，预先允许 localhost 的浏览器系统提示，实际点击扩展的授权和撤销按钮。还验证了关掉标签再开仍有授权、不同端口独立，以及刷新后拒绝旧文档指令。
