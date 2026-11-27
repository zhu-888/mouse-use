# Mouse Use

> 如果你经常在网页里筛订单、填表单，可以把这些操作交给 Codex。Mouse Use 能在已授权的 Chrome 或 Edge 标签页里按名称找按钮，点完后读回网页上的结果。你可以继续用前台标签做自己的事。

**[下载 macOS 安装包](https://github.com/zhu-888/mouse-use/releases/download/v0.4.1/mouse-use-0.4.1-macos.zip)** · [安装步骤](#安装) · [版本说明](https://github.com/zhu-888/mouse-use/releases/tag/v0.4.1)

## 两个按钮都叫「筛选」时，怎么点对？

把这条指令发给 Codex，就能复现下图。

```text
用 $mouse-use 把订单工作台里「订单列表」筛成「待处理」，再分别告诉我订单列表和退款列表当前的筛选值。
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

需要 macOS、Python 3、Codex，以及 Chrome 或 Edge。安装包已经包含预构建扩展。

1. 在访达中解压下载的 ZIP，把整个文件夹放在长期保留的位置，在这个目录打开终端。
2. 按浏览器运行对应命令。

   | 浏览器 | 安装命令 | 扩展管理页 |
   | --- | --- | --- |
   | Chrome | `python3 install.py` | `chrome://extensions` |
   | Edge | `python3 install.py --browser edge` | `edge://extensions` |

3. 打开表中对应的扩展管理页，开启「开发者模式」，点「加载已解压的扩展程序」，选择刚解压目录里的 `extension` 文件夹。
4. 打开准备操作的网站，在扩展菜单选择 **Mouse Use → 允许此网站**。回到 Codex，在新对话中用 `$mouse-use` 加上你的指令。使用 Edge 时，在指令中写明「用 Edge」。

**试跑订单演示**时，在项目目录运行以下命令，再用浏览器打开订单工作台，给该页面授权，然后试试上面的第一条指令。延迟版更适合试等待读回。体验结束后按 Ctrl-C 关闭本地服务器。[订单工作台](http://127.0.0.1:41973/orders.html) · [延迟版](http://127.0.0.1:41973/orders.html?delayed)

```sh
python3 -m http.server 41973 --bind 127.0.0.1 --directory tests/fixtures
```

**从旧包升级**时，如果新版解压在另一个目录，保留旧目录，先在新目录运行 `python3 install.py --upgrade`（Edge 加 `--browser edge`），再在扩展管理页加载新版的 `extension`。如果新版仍在原固定路径，重跑安装命令并重新加载扩展即可。

## 哪些网页适用

支持有 HTML 或 ARIA 语义的常见控件、开放式 Shadow DOM 和同源内嵌页。遇到多个同名按钮时，可以按区域、表单或框架标题缩小范围；遇到无名按钮，可用可见的同行文字区分。匹配仍不唯一时，操作会返回歧义。跨域内嵌页、封闭组件、Canvas 像素控件和只接受可信手势的网站仍有限制。网页自身的脚本也可能触发导航或弹窗。

[Skill 操作示例](mouse-use/SKILL.md) · [Python 客户端、故障排查与历次基准](docs/technical-notes.md) · [复杂控件验收记录](benchmarks/2026-11-26-complex-controls/report.md)
