"""Install the Mouse Use skill and its local native messaging host on macOS."""

import argparse
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent


def is_mouse_use_release(skill):
    """Recognize the installed package layout and its browser extension identity."""
    try:
        previous = json.loads((skill.parent / "extension/manifest.json").read_text())
        current = json.loads((ROOT / "extension/manifest.json").read_text())
        return (skill.name == "mouse-use" and isinstance(previous, dict)
                and previous.get("key") == current["key"] and (skill / "SKILL.md").is_file()
                and (skill / "scripts/mouse_use.py").samefile(skill.parent / "native/mouse_use.py"))
    except (OSError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chrome", "edge"), default="chrome")
    parser.add_argument("--upgrade", action="store_true", help="move an existing Mouse Use skill link to this package")
    args = parser.parse_args()
    skill = ROOT / "mouse-use"
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    target = home.expanduser() / "skills" / skill.name
    old_link = None
    if target.is_symlink():
        link_stat = target.lstat()
        try:
            previous = target.resolve(strict=True)
        except (OSError, RuntimeError):
            parser.exit(1, f"Cannot resolve the existing skill link at {target}.\n")
        if previous != skill:
            if not is_mouse_use_release(previous):
                parser.exit(1, f"Another skill exists at {target}.\n")
            if not args.upgrade:
                parser.exit(1, f"Mouse Use is installed from {previous.parent}. Run again with --upgrade to use this folder.\n")
            old_link = link_stat
    elif target.exists():
        parser.exit(1, f"Another skill exists at {target}.\n")
    subprocess.run([sys.executable, str(ROOT / "native/install.py"), "--browser", args.browser], check=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    if old_link is not None:
        with tempfile.TemporaryDirectory(dir=target.parent) as stage:
            link = Path(stage) / skill.name
            link.symlink_to(skill, target_is_directory=True)
            if not target.is_symlink() or not os.path.samestat(target.lstat(), old_link):
                parser.exit(1, f"The skill link changed during installation at {target}.\n")
            link.replace(target)
    elif not target.exists():
        target.symlink_to(skill, target_is_directory=True)
    print(f"Skill: {target}\nExtension folder: {ROOT / 'extension'}")
    check = [sys.executable, str(ROOT / "native/mouse_use.py"), "--browser", args.browser, "doctor"]
    print(f"检查扩展是否已经连上日常浏览器，可运行\n{shlex.join(check)}")


if __name__ == "__main__":
    main()
