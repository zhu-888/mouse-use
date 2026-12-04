# Mouse Use

> 查票、比价、筛订单时，你可以继续在前台写东西。Mouse Use 默认用独立的无窗口浏览器，按控件名称操作并读回结果。需要用现有账号时，也可以明确指定已授权的日常浏览器标签页。

**[下载 macOS 安装包](https://github.com/zhu-888/mouse-use/releases/download/v0.7.0/mouse-use-0.7.0-macos.zip)** · [安装步骤](#安装) · [版本说明](https://github.com/zhu-888/mouse-use/releases/tag/v0.7.0)

## 一条命令试用

在解压目录打开终端，运行本地订单演示。程序会启动临时网页，操作两个同名「筛选」按钮中的订单按钮，并读回两个区域的结果。

```sh
python3 native/mouse_use.py demo --show-seconds 10
```

成功时输出 `ok: true`，`after.orders` 为「待处理」，`after.refunds` 仍为「全部」。这条命令会多留 10 秒，方便你在已连接的日常浏览器里查看 **Mouse Use** 标签组。省略 `--show-seconds` 即在读回后退出。演示优先使用 Chrome for Testing，找不到时尝试 Edge。要明确演示 Edge，运行 `python3 native/mouse_use.py --browser edge demo --show-seconds 10`。

## 保持桌面前台不动

要自己用自然语言操作订单页，按安装一节末尾的命令启动固定网址的订单工作台，再把这句话发给 Codex。

```text
用 $mouse-use 完全在后台打开 http://127.0.0.1:41973/orders.html，把订单列表筛成「待处理」，读回订单和退款列表的状态。
```

**无窗口模式**使用单独的临时浏览器配置。网页打开的标签或弹窗都属于这个会话。任务结束后关闭浏览器并清理配置。本次只允许操作起始网址的来源。适用于查公开信息和可从网址重新开始的任务。

**日常浏览器模式**用于你明确指定的已有标签和登录状态。所选标签可以读取，点击、填写和聚焦要求目标标签在其窗口里处于未选中状态。页面脚本仍可能影响桌面焦点。需要完全后台时，用无窗口模式；日常浏览器里的登录信息和未保存表单仅在原配置中可用。

**macOS 实测**从另一个应用处于前台开始，覆盖启动、填写、点击、网页打开并选中新标签、在新标签读回结果和退出。Chrome for Testing 156 和 Edge 158 均记录到 **0 次前台应用切换、0 次浏览器激活、0 个新增上屏浏览器窗口**。[桌面焦点验收脚本](tests/headless-e2e.py)

## 在标签栏查看任务

日常 Chrome 或 Edge 已加载新版扩展、同一浏览器只有一份日常配置连上时，无窗口任务会在已有窗口的蓝色 **Mouse Use** 标签组里放一张状态页。标签标题显示「操作中」和网站域名。实际点击和填写继续在独立浏览器中进行。任务结束时，仍在原组、未固定且未选中的状态页会自动关闭。你正在查看的状态页会显示任务已结束。日常浏览器未连接时，无窗口任务照常运行。

如果任务启动时没有日常配置连接，或同时有多份配置连接，它会每隔约 2 秒再检查一次。用户在任务进行中加载扩展，出现唯一连接后，标签组也能跟上这次任务。确定唯一配置后，会话只使用该配置。若它暂时没有普通窗口，等你自己打开窗口后才会显示分组。在无窗口会话中发送 `["activity"]` 可读取最近一次分组回执。

直接操作日常浏览器时，新开的工作页和已授权、未分组的后台目标页会进入 **Mouse Use** 组。你原有的标签组、已固定和正在查看的标签保持原位。这是本机浏览器的分组，同一网站的其他账号不会收到广播。[标签组验收脚本](tests/tab-groups-e2e.mjs)

在 Mac 桌面空闲时运行 `python3 tests/headless-e2e.py --verify-input`，可复测系统鼠标和键盘。Chrome 与 Edge 均已完成真实的表单操作和新标签读回；静置测试中，系统光标位置、鼠标按放及键盘事件计数的变化均为 **0**。用户同时打字或移动鼠标时，系统计数也会计入这些真实输入。[整机控制的下一步方案](docs/desktop-control.md)

## 两个按钮都叫「筛选」时，怎么点对？

把这条指令发给 Codex，就能复现下图。

```text
用 $mouse-use 在后台打开 http://127.0.0.1:41973/orders.html，把「订单列表」筛成「待处理」，再分别告诉我订单列表和退款列表当前的筛选值。
```

![同一个订单工作台操作前后的真实截图。订单列表由「全部」变为「待处理」，退款列表仍为「全部」。](docs/images/order-filter.png)

Mouse Use 用「订单列表」这个区域名区分两个同名按钮。从打开菜单到读回结果，浏览器记录到的前台标签切换次数为 **0**。[演示页面源码](tests/fixtures/orders.html)

## 可以直接复制给 Codex 的指令

**只读取页面**

```text
用 $mouse-use 读取订单工作台里「订单列表」和「退款列表」当前的筛选值，分两行告诉我。
```

**等异步更新完成**

```text
用 $mouse-use 打开订单列表的筛选菜单，等「已完成」出现后选中它。读回「当前筛选」，确认页面已显示「已完成」。
```

**按舱位名称选择无名按钮** · 适用于每一行都显示舱位名称、选择按钮本身没有名称的订票表单。

```text
用 $mouse-use 展开旅客与舱位菜单，选择「Business」这一行的按钮。保持乘客人数，点 Done，然后读回最终的舱位和人数。
```

## 速度实测

![两种计时口径。八行排序并读回的中位数为常驻 Mouse Use 4.57 毫秒、Playwright 33.58 毫秒、逐次启动 CLI 68.66 毫秒。同一模型完成排序并回答问题的中位数为读控件 4.685 秒、看截图点坐标 5.875 秒。](docs/images/speed-comparison.png)

- **浏览器操作的耗时**从定位排序按钮计到读回整张表。同一台 Mac、同一份本地八行表，三种方式各跑 36 轮，完整顺序均为 **36/36 正确**。常驻 Mouse Use 复用已打开的客户端，通过扩展触发 DOM 点击。Playwright 使用角色定位器和默认的点击检查。这组计时排除了模型推理和网络请求。[36 轮逐次数据](benchmarks/2026-11-26-session/samples.json)
- **从看页面到给出答案**，同一模型用两种方式分别完成 6 道配对题，要排序并读出指定行的航班名、票价和时间。两种方式均为 **6/6 正确**，读控件在 5 对中更快。截图对照由 Playwright 获取真实 PNG 并执行坐标点击，计时包含模型观察、工具往返和答案录入。样本来自一种本地页面。[测试方法与逐题结果](benchmarks/2026-11-26-stream-followup/report.md)

## 安装

需要 macOS、Python 3 和 Codex。无窗口模式使用 Chrome for Testing 或 Microsoft Edge，安装包已包含扩展。普通版 Chrome 支持连接已授权的日常浏览器标签页。[Chrome for Testing 下载](https://googlechromelabs.github.io/chrome-for-testing/)

1. 在访达中解压下载的 ZIP，把整个文件夹放在长期保留的位置，在这个目录打开终端。
2. 按浏览器运行对应命令。

   | 浏览器 | 安装命令 | 扩展管理页 |
   | --- | --- | --- |
   | Chrome | `python3 install.py` | `chrome://extensions` |
   | Edge | `python3 install.py --browser edge` | `edge://extensions` |

3. 用无窗口模式时，安装完成后在 Codex 新对话里用 `$mouse-use` 加上网址和任务即可。使用 Edge 时，在指令中写明「用 Edge」。Chrome for Testing 可以放在「应用程序」文件夹，或使用已有的 Playwright 浏览器缓存。自定义位置可用 `MOUSE_USE_HEADLESS_EXECUTABLE` 指向浏览器可执行文件。
4. 需要连接日常浏览器时，打开扩展管理页，开启「开发者模式」，点「加载已解压的扩展程序」，选择 `extension` 文件夹。在准备操作的网站点 **Mouse Use → 允许此网站**。

**核对安装进度**时，在解压目录运行 `python3 native/mouse_use.py doctor`。默认检查 Chrome，Edge 用 `python3 native/mouse_use.py --browser edge doctor`。输出分别列出 skill 链接、本机宿主、已连接的日常配置数量和无窗口浏览器文件，还会给出扩展的实际目录和下一步操作。本机宿主显示就绪但连接数为 0 时，先按提示在对应浏览器加载或重新加载扩展。脚本可用 `doctor --json` 获取结构化报告。

**手动运行订单工作台**时，在项目目录运行以下命令，再把上方含固定本地网址的指令发给 Codex。要测试异步加载，在网址末尾加 `?delayed`。体验结束后按 Ctrl-C 关闭本地服务器。[订单工作台](http://127.0.0.1:41973/orders.html) · [延迟版](http://127.0.0.1:41973/orders.html?delayed)

```sh
python3 -m http.server 41973 --bind 127.0.0.1 --directory tests/fixtures
```

**从旧包升级**时，如果新版解压在另一个目录，保留旧目录，先在新目录运行 `python3 install.py --upgrade`（Edge 加 `--browser edge`），再在扩展管理页加载新版的 `extension`。如果新版仍在原固定路径，重跑安装命令并重新加载扩展即可。

## 哪些网页适用

支持有 HTML 或 ARIA 语义的常见控件、开放式 Shadow DOM 和同源内嵌页。遇到多个同名按钮时，可以按区域、表单或框架标题缩小范围；遇到无名按钮，可用可见的同行文字区分。匹配仍不唯一时，操作会返回歧义。跨域内嵌页、封闭组件、Canvas 像素控件和只接受可信手势的网站仍有限制。网页自身的脚本也可能触发导航或弹窗。

[Skill 操作示例](mouse-use/SKILL.md) · [Python 客户端、故障排查与历次基准](docs/technical-notes.md) · [复杂控件验收记录](benchmarks/2026-11-26-complex-controls/report.md)
