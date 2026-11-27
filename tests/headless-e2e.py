"""Exercise the real Mouse Use CLI under a read-only macOS foreground observer."""

import argparse
import json
import os
from pathlib import Path
import re
import select
import subprocess
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
PAGE = b"""<!doctype html><title>Mouse Use headless test</title>
<label>Name <input></label>
<button id="save">Save</button><output aria-label="Saved">No</output>
<button id="popup">Try popup</button><output aria-label="Popup">Untested</output>
<a href="/popup" onclick="this.target='_blank'">Open details</a>
<script>
save.onclick = () => { document.querySelector('[aria-label=Saved]').value = document.querySelector('input').value; };
popup.onclick = () => {
  const child = window.open('/popup', '_blank');
  if (child) child.focus();
  document.querySelector('[aria-label=Popup]').value = child ? 'Opened' : 'Blocked';
};
</script>"""
DETAILS = b"""<!doctype html><title>Popup details</title>
<button onclick="document.querySelector('output').value='Done'">Confirm</button>
<output aria-label="Details">Pending</output>"""


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        body = DETAILS if self.path == "/popup" else PAGE
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def line(process, timeout=20):
    if not select.select([process.stdout], [], [], timeout)[0]:
        raise RuntimeError("timed out waiting for a response")
    reply = process.stdout.readline()
    if not reply:
        raise RuntimeError(f"process ended with code {process.poll()}")
    return reply.strip()


def browser_child(cli):
    # Inspect only the children of this test's CLI; retain its profile path for the cleanup check.
    children = subprocess.check_output(["pgrep", "-P", str(cli.pid)], text=True).split()
    for pid in children:
        args = subprocess.check_output(["ps", "-p", pid, "-o", "command="], text=True)
        match = re.search(r"--user-data-dir=(/tmp/mouse-hidden-[^ ]+)/profile(?: |$)", args)
        if match:
            return int(pid), Path(match[1])
    raise AssertionError("no temporary browser child found")


def exercise(browser, observer, temp, origin):
    stop = temp / f"stop-{browser}"
    watcher = subprocess.Popen([str(observer), str(os.getpid()), str(stop)], stdout=subprocess.PIPE, text=True)
    try:
        assert line(watcher) == "ready"
        # Keep the observer test isolated from any attached day-to-day browser.
        empty_runtime = temp / f"no-attached-{browser}"
        empty_runtime.mkdir(mode=0o700)
        cli = subprocess.Popen(
            [sys.executable, "-B", str(ROOT / "native/mouse_use.py"), "--browser", browser,
             "headless", "--url", origin + "/"],
            env={**os.environ, "MOUSE_USE_RUNTIME_DIR": str(empty_runtime)},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        try:
            ready = json.loads(line(cli))
            assert ready["ready"] and ready["session"] and ready["mode"] == "headless", ready
            tab = ready["target"]
            assert tab["origin"] == origin and tab["active"] is False, tab
            child_pid, staging = browser_child(cli)
            base = ["--tab", str(tab["tab"]), "--origin", origin]

            def call(*args):
                cli.stdin.write(json.dumps(args) + "\n")
                cli.stdin.flush()
                reply = json.loads(line(cli))
                if not reply["ok"]:
                    raise ValueError(reply["error"])
                return reply["result"]

            # The background tab may still be committing its initial navigation.
            deadline = time.monotonic() + 8
            while True:
                try:
                    snapshot = call("snapshot", *base)
                    if any(item["name"] == "Save" for item in snapshot["data"]["elements"]):
                        break
                except ValueError as error:
                    if time.monotonic() >= deadline:
                        raise AssertionError("snapshot never became available") from error
                if time.monotonic() >= deadline:
                    raise AssertionError("test form never appeared")
                time.sleep(0.05)
            doc = [*base, "--document", snapshot["document"]]
            call("fill", *doc, "--role", "textbox", "--name", "Name", "--value", "Ada")
            saved = call("click", *doc, "--role", "button", "--name", "Save", "--wait-role", "status",
                         "--wait-name", "Saved", "--wait-text", "Ada")
            assert saved["observed"]["text"] == "Ada", saved
            call("click", *doc, "--role", "button", "--name", "Try popup")
            popup = call("read", *doc, "--role", "status", "--name", "Popup")["data"]["text"]
            assert popup in ("Opened", "Blocked"), popup
            previous_tabs = {t["tab"] for t in call("tabs")}
            call("click", *doc, "--role", "link", "--name", "Open details")
            deadline = time.monotonic() + 8
            while True:
                new_tabs = [t for t in call("tabs") if t["tab"] not in previous_tabs and t["title"] == "Popup details"]
                if new_tabs:
                    break
                if time.monotonic() >= deadline:
                    raise AssertionError("the page-created tab never appeared")
                time.sleep(0.05)
            assert len(new_tabs) == 1, new_tabs
            details = new_tabs[0]
            assert details["origin"] == origin and details["active"] is True, details
            details_base = ["--tab", str(details["tab"]), "--origin", origin]
            details_doc = call("snapshot", *details_base)["document"]
            receipt = call("click", *details_base, "--document", details_doc, "--role", "button", "--name",
                           "Confirm", "--wait-role", "status", "--wait-name", "Details", "--wait-text", "Done")
            assert receipt["observed"]["text"] == "Done", receipt
            cli.stdin.close()
            assert cli.wait(timeout=10) == 0
            assert not staging.exists(), "temporary profile, extension or sockets left behind"
            try:
                os.kill(child_pid, 0)
            except ProcessLookupError:
                pass
            else:
                raise AssertionError("headless browser still running after EOF")
        finally:
            if cli.poll() is None:
                cli.terminate()
                cli.wait(timeout=10)
    finally:
        stop.touch()
        report = json.loads(line(watcher))
        assert watcher.wait(timeout=4) == 0
    assert report["samples"] > 1 and report["desktopWindowsObservable"] and report["observedDescendants"], report
    assert all(report[key] == 0 for key in (
        "onScreenChildWindows", "newOnScreenBrowserWindows", "childActivations", "browserActivations",
        "foregroundChanges",
    )) and report["foregroundPreserved"], report
    return {"browser": browser, "form": "saved and read back", "popup": popup,
            "pageCreatedTab": "selected, confirmed and read back", "cleaned": True, **report}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chrome", "edge", "both"), default="both")
    parser.add_argument("--verify-input", action="store_true",
                        help="require an idle desktop while testing system pointer and keyboard events")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="mouse-os-watch-") as folder:
        temp = Path(folder)
        observer = temp / "foreground"
        subprocess.run(["xcrun", "swiftc", str(ROOT / "tests/support/foreground.swift"), "-o", str(observer)], check=True)
        with ThreadingHTTPServer(("127.0.0.1", 0), Page) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for browser in ("chrome", "edge") if args.browser == "both" else (args.browser,):
                    result = exercise(browser, observer, temp, f"http://127.0.0.1:{server.server_port}")
                    print(json.dumps(result), flush=True)
                    if args.verify_input:
                        assert result["sessionCountersObservable"], "system input counters could not be validated"
                        assert (result["sampledPointerChanges"] == 0 and not any(result["sessionInputEvents"].values())
                                and not any(result["hidInputEvents"].values())), (
                            "System input occurred during the test. These session-wide counters cannot "
                            "attribute input to a process; repeat on an idle desktop.")
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    main()
