"""Read the local installation and count connected hosts without inspecting tabs."""

import json
import os
from pathlib import Path
import shlex
import stat

if __package__:
    from . import headless, install, transport
else:
    import headless
    import install
    import transport

ROOT = Path(__file__).resolve().parents[1]


def _points_to(value, expected):
    return isinstance(value, str) and Path(value).is_absolute() and Path(value).resolve() == expected.resolve()


def _host_status(browser, extension_id):
    directory = install.default_manifest_dir(browser)
    manifest = directory / (install.HOST + ".json")
    support = directory / ".mouse-use"
    launcher = support / "launch"
    report = {"manifest": str(manifest), "launcher": str(launcher), "ready": False}
    try:
        if not stat.S_ISREG(manifest.stat().st_mode):
            return {**report, "state": "conflict", "detail": "本机注册路径并非普通文件。"}
        try:
            config = json.loads(manifest.read_text())
        except ValueError:
            return {**report, "state": "conflict", "detail": "宿主注册文件的 JSON 无法解析。"}
        if not isinstance(config, dict) or config.get("name") != install.HOST or config.get("type") != "stdio":
            return {**report, "state": "invalid", "detail": "宿主注册文件的名称或通信类型无效。"}
        if not _points_to(config.get("path"), launcher) or config.get("allowed_origins") != [f"chrome-extension://{extension_id}/"]:
            return {**report, "state": "conflict", "detail": "注册的启动器路径或允许的扩展 ID 与本包不符。"}
        if not launcher.is_file() or not os.access(launcher, os.X_OK):
            return {**report, "state": "incomplete", "detail": "本机启动器缺失或没有执行权限。"}
        if not all((support / name).is_file() for name in ("host.py", "transport.py")):
            return {**report, "state": "incomplete", "detail": "启动器旁缺少宿主程序文件。"}
        # The installer pins the Python executable; Homebrew upgrades can remove it.
        lines = launcher.read_text().splitlines()
        command = shlex.split(lines[1]) if len(lines) == 2 and lines[0] == "#!/bin/sh" else []
        if (len(command) < 7 or command[0] != "exec" or command[2] != "-B" or
                not _points_to(command[3], support / "host.py") or command[4:6] != ["--browser", browser]):
            return {**report, "state": "invalid", "detail": "启动器与本包的浏览器和宿主路径不匹配。"}
        if not Path(command[1]).is_file() or not os.access(command[1], os.X_OK):
            return {**report, "state": "incomplete", "detail": "启动器记录的 Python 已不可执行，请重新运行安装命令。"}
    except FileNotFoundError:
        return {**report, "state": "missing", "detail": "未找到本机宿主注册文件或启动器。"}
    except (ValueError, OSError, RuntimeError) as exc:
        return {**report, "state": "invalid", "detail": f"无法核实宿主安装（{type(exc).__name__}）。"}
    return {**report, "ready": True, "state": "ready", "detail": "本机注册文件和启动器已就绪。"}


def doctor(browser="chrome", runtime_dir=None):
    if browser not in transport.BROWSERS:
        raise ValueError("unknown browser")
    ext_dir = ROOT / "extension"
    page = browser + "://extensions/"
    steps = []
    command = "python3 " + shlex.quote(str(ROOT / "install.py")) + " --browser " + browser
    cli = "python3 " + shlex.quote(str(ROOT / "native/mouse_use.py")) + " --browser " + browser
    if runtime_dir is not None:
        cli += " --runtime-dir " + shlex.quote(str(runtime_dir))
    try:
        ext_id = install.extension_id()
        version = json.loads((ext_dir / "manifest.json").read_text())["version"]
    except (ValueError, OSError, KeyError, TypeError) as exc:
        raise ValueError(f"无法读取本包扩展清单，请重新解压完整安装包：{ext_dir}") from exc
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser()
    skill = home / "skills/mouse-use"
    try:
        linked = ((skill / "SKILL.md").samefile(ROOT / "mouse-use/SKILL.md")
                  and (skill / "scripts/mouse_use.py").samefile(ROOT / "native/mouse_use.py"))
    except (OSError, RuntimeError):
        linked = False
    host = _host_status(browser, ext_id)
    if host["state"] == "conflict":
        steps.append(f"先核对本机注册文件 {host['manifest']} 的归属、启动器路径和本包扩展 ID。")
    if not linked and (skill.exists() or skill.is_symlink()):
        steps.append(f"核对技能路径 {skill}。如指向旧版 Mouse Use，保留旧目录并运行 {command} --upgrade。")
    elif not linked:
        steps.append(f"安装本包的 Codex 技能，运行 {command}。")
    if host["state"] not in ("conflict", "ready") and linked:
        steps.append(f"修复 {browser} 本机宿主，运行 {command}。")
    try:
        count = len(transport.session_paths(transport.runtime_dir(runtime_dir), browser))
        state = {0: "not-connected", 1: "connected"}.get(count, "multiple-profiles")
        connection = {"count": count, "state": state}
        if count == 0:
            steps.append(f"打开 {page}。已有 Mouse Use 时启用或重新加载。首次安装时开启开发者模式，"
                         f"点「加载已解压的扩展程序」，选择 {ext_dir}。然后打开一次扩展弹窗，再运行 {cli} doctor。")
        elif count > 1:
            steps.append(f"运行 {cli} sessions 获取配置编号，用 --session 指定日常浏览器操作的目标。"
                         "自动显示无窗口任务组需要同款浏览器只有一个已连接配置。")
    except (ValueError, OSError) as exc:
        connection = {"count": None, "state": "unknown", "detail": str(exc)}
        steps.append(f"核对本机套接字目录后重新运行 {cli} doctor。")
    try:
        binary = headless.executable(browser)
        hidden = {"available": True, "executable": str(binary)}
    except (ValueError, OSError):
        hidden = {"available": False, "executable": None}
        product = "Chrome for Testing" if browser == "chrome" else "Microsoft Edge"
        steps.append(f"要用 {browser} 无窗口模式，请安装 {product}，或用 MOUSE_USE_HEADLESS_EXECUTABLE 指定其可执行文件。")
    return {"browser": browser, "extension": {"path": str(ext_dir), "id": ext_id, "packageVersion": version,
                                             "managementPage": page},
            "skill": {"path": str(skill), "ready": linked}, "nativeHost": host,
            "connection": connection, "headless": hidden, "nextSteps": steps}


def format_report(report) -> str:
    product = {"chrome": "Chrome", "edge": "Edge"}[report["browser"]]
    ext = report["extension"]
    skill = report["skill"]
    host = report["nativeHost"]
    connection = report["connection"]
    if connection["state"] == "unknown":
        live = "无法检查。" + connection["detail"]
    else:
        live = f'{connection["count"]} 个已连接配置'
        if connection["state"] == "multiple-profiles":
            live += "，需要选择目标配置"
    hidden = report["headless"]
    binary = "找到可执行文件 " + hidden["executable"] if hidden["available"] else "未找到可执行文件"
    lines = [
        f"Mouse Use 安装诊断 · {product}",
        f"本包扩展    {ext['packageVersion']}  {ext['path']}",
        f"Codex 技能  {'已链接到本包' if skill['ready'] else '未链接到本包'}  {skill['path']}",
        f"本机宿主    {host['detail']}",
        f"日常浏览器  {live}",
        f"无窗口模式  {binary}",
    ]
    if report["nextSteps"]:
        lines.append("")
        lines.extend(f"{i}. {step}" for i, step in enumerate(report["nextSteps"], 1))
    return "\n".join(lines)
