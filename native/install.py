"""Register the extension's private native messaging host for one macOS browser."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shlex
import sys
import tempfile

if __package__:
    from .transport import BROWSERS, runtime_dir
else:
    from transport import BROWSERS, runtime_dir

NATIVE = Path(__file__).resolve().parent
HOST = "local.mouse_use"
VENDORS = {"chrome": "Google/Chrome", "edge": "Microsoft Edge"}


def default_manifest_dir(browser):
    return Path.home() / "Library/Application Support" / VENDORS[browser] / "NativeMessagingHosts"


def extension_id():
    manifest = json.loads((NATIVE.parent / "extension/manifest.json").read_text())
    digest = hashlib.sha256(base64.b64decode(manifest["key"], validate=True)).hexdigest()[:32]
    return digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))


def put(path, payload, mode):
    if path.is_file() and not path.is_symlink() and path.read_bytes() == payload:
        path.chmod(mode)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        scratch = Path(tmp.name)
        try:
            tmp.write(payload)
            tmp.flush()
            os.fchmod(tmp.fileno(), mode)
            os.replace(scratch, path)
        finally:
            scratch.unlink(missing_ok=True)


def install(args):
    if sys.platform != "darwin" and not args.manifest_dir:
        raise ValueError("set --manifest-dir for this platform; automatic registration targets macOS")
    directory = (Path(args.manifest_dir).expanduser().resolve() if args.manifest_dir else
                 default_manifest_dir(args.browser))
    directory.mkdir(parents=True, exist_ok=True)
    support = directory / ".mouse-use"
    launcher = support / "launch"
    path = directory / f"{HOST}.json"
    ident = extension_id()
    config = {"name": HOST, "description": "Mouse Use local browser connection",
              "path": str(launcher), "type": "stdio", "allowed_origins": [f"chrome-extension://{ident}/"]}
    if path.exists():
        current = json.loads(path.read_text())
        if current.get("path") != str(launcher) or current.get("allowed_origins") != config["allowed_origins"]:
            raise ValueError(f"a different native host is already registered at {path}")
    support.mkdir(mode=0o700, exist_ok=True)
    if support.is_symlink():
        raise ValueError(f"native host directory must not be a symlink: {support}")
    for name in ("host.py", "transport.py"):
        put(support / name, (NATIVE / name).read_bytes(), 0o600)
    command = [sys.executable, "-B", str(support / "host.py"), "--browser", args.browser]
    if args.runtime_dir:
        command += ["--runtime-dir", str(runtime_dir(args.runtime_dir, create=True))]
    script = '#!/bin/sh\nexec ' + shlex.join(command) + ' "$@"\n'
    put(launcher, script.encode(), 0o700)
    put(path, (json.dumps(config, indent=2) + "\n").encode(), 0o600)
    return {"browser": args.browser, "extension": ident, "manifest": str(path), "launcher": str(launcher)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--manifest-dir", help="override the browser's NativeMessagingHosts directory")
    parser.add_argument("--runtime-dir", help="use a separate private socket directory (testing)")
    try:
        print(json.dumps(install(parser.parse_args()), ensure_ascii=False))
    except (OSError, ValueError, KeyError) as exc:
        print(f"mouse-use native install: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
