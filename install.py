"""Install the Mouse Use skill and its local native messaging host on macOS."""

import argparse
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chrome", "edge"), default="chrome")
    args = parser.parse_args()
    skill = ROOT / "mouse-use"
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    target = home.expanduser() / "skills" / skill.name
    if (target.exists() or target.is_symlink()) and target.resolve() != skill:
        parser.exit(1, f"Another skill exists at {target}. Choose a different CODEX_HOME or resolve the conflict.\n")
    subprocess.run([sys.executable, str(ROOT / "native/install.py"), "--browser", args.browser], check=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        target.symlink_to(skill, target_is_directory=True)
    print(f"Skill: {target}\nExtension folder: {ROOT / 'extension'}")


if __name__ == "__main__":
    main()
