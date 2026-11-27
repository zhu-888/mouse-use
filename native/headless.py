"""Run the existing extension and native host in a disposable windowless browser."""

import contextlib
import errno
import ipaddress
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

if __package__:
    from . import transport
else:
    import transport

ROOT = Path(__file__).resolve().parents[1]


def executable(browser):
    override = os.environ.get("MOUSE_USE_HEADLESS_EXECUTABLE")
    if override:
        candidates = [Path(override)]
    elif browser == "edge":
        candidates = [Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")]
    else:
        binary = Path("Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")
        candidates = [Path("/Applications") / binary]
        cache = Path.home() / "Library/Caches/ms-playwright"
        builds = (p for p in cache.glob("chromium-*") if p.name[9:].isdigit())
        for build in sorted(builds, key=lambda p: int(p.name[9:]), reverse=True):
            candidates.extend(build.glob("chrome-mac*/" + str(binary)))
    for path in candidates:
        if path.is_file() and os.access(path, os.X_OK):
            return path.resolve()
    raise ValueError("Install Chrome for Testing or Microsoft Edge, or set MOUSE_USE_HEADLESS_EXECUTABLE to its executable.")


def site_for(url):
    # Generate a literal host permission. Chromium host patterns ignore ports;
    # the extension also checks the exact, canonical web origin for every call.
    page = urlsplit(url)
    if (page.scheme not in ("http", "https") or not page.hostname or page.username is not None
            or any(c in url for c in "\\\r\n\t") or "*" in page.netloc or "%" in page.netloc):
        raise ValueError("headless requires an HTTP(S) URL with a literal hostname and no credentials")
    host = page.hostname
    if not host.isascii():
        raise ValueError("use the ASCII (Punycode) hostname for this internationalized URL")
    last_label = host.rstrip(".").split(".")[-1]
    if ":" in host:
        host = "[" + str(ipaddress.IPv6Address(host)) + "]"
    elif last_label.isdigit() or (last_label.startswith("0x") and all(c in "0123456789abcdef" for c in last_label[2:])):
        host = str(ipaddress.IPv4Address(host.rstrip(".")))
    base = page.scheme + "://" + host
    port = page.port
    origin = base if port is None or port == (443 if page.scheme == "https" else 80) else f"{base}:{port}"
    return origin, base + "/*"


def prepare_profile(directory, browser, origin, pattern):
    ext = directory / "extension"
    shutil.copytree(ROOT / "extension", ext)
    manifest_path = ext / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest.pop("optional_host_permissions", None)
    manifest["host_permissions"] = [pattern]
    manifest["background"]["service_worker"] = "windowless-worker.js"
    manifest_path.write_text(json.dumps(manifest))
    (ext / "windowless-worker.js").write_text(
        "import './worker.js';\nchrome.storage.local.set({" + json.dumps("site:" + origin) + ": true});\n")
    profile = directory / "profile"
    default = profile / "Default"
    default.mkdir(parents=True)
    downloads = directory / "downloads"
    downloads.mkdir()
    (default / "Preferences").write_text(json.dumps({"download": {
        "default_directory": str(downloads), "prompt_for_download": False,
    }}))
    sockets = directory / "sockets"
    subprocess.run([sys.executable, "-B", str(ROOT / "native/install.py"), "--browser", browser,
                    "--manifest-dir", str(profile / "NativeMessagingHosts"), "--runtime-dir", str(sockets)],
                   stdout=subprocess.DEVNULL, check=True)
    return ext, profile, sockets


@contextlib.contextmanager
def temporary_profile():
    directory = Path(tempfile.mkdtemp(prefix="mouse-hidden-", dir="/tmp"))
    try:
        yield directory
    finally:
        # Chromium helpers can finish a profile write just after the main process
        # exits, between rmtree listing the directory and removing it.
        deadline = time.monotonic() + 1.5
        while True:
            try:
                shutil.rmtree(directory)
                break
            except OSError as error:
                if error.errno != errno.ENOTEMPTY or time.monotonic() >= deadline:
                    raise
                time.sleep(.05)


@contextlib.contextmanager
def windowless_session(browser, url, client_type):
    if sys.platform != "darwin":
        raise ValueError("windowless browser setup currently supports macOS")
    origin, pattern = site_for(url)
    try:
        binary = executable(browser or "chrome")
        browser = browser or "chrome"
    except ValueError:
        if browser or os.environ.get("MOUSE_USE_HEADLESS_EXECUTABLE"):
            raise
        browser = "edge"
        binary = executable(browser)
    with temporary_profile() as tmp:
        ext, profile, sockets = prepare_profile(tmp, browser, origin, pattern)
        args = [str(binary), "--headless", "--no-first-run", "--no-default-browser-check",
                "--use-mock-keychain", "--password-store=basic", "--disable-background-networking",
                "--user-data-dir=" + str(profile), "--load-extension=" + str(ext),
                "--disable-extensions-except=" + str(ext), "about:blank"]
        def interrupt(signum, frame):
            raise SystemExit(128 + signum)

        with contextlib.ExitStack() as stack:
            for sig in (signal.SIGHUP, signal.SIGTERM):
                stack.callback(signal.signal, sig, signal.signal(sig, interrupt))
            process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL, start_new_session=True)
            try:
                until = time.monotonic() + 15
                while not transport.session_paths(sockets, browser):
                    if process.poll() is not None or time.monotonic() >= until:
                        raise ValueError("windowless browser could not connect its extension; check the configured executable")
                    time.sleep(.05)
                client = client_type(browser=browser, runtime_dir=sockets)
                while True:
                    try:
                        target = client.call(["open", "--url", url])
                        break
                    except ValueError as exc:
                        # The temporary worker's explicit grant may still be committing.
                        if not str(exc).startswith("SITE_NOT_GRANTED:") or time.monotonic() >= until:
                            raise
                        time.sleep(.05)
                # tabs.create acknowledges creation before the first navigation commits.
                until = time.monotonic() + 20
                while not any(t["tab"] == target["tab"] and t["origin"] == origin for t in client.call(["tabs"])):
                    if time.monotonic() >= until:
                        raise ValueError("the new tab did not reach the authorized origin; check the URL or its redirect")
                    time.sleep(.05)
                yield client, target
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait()
