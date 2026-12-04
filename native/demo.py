"""Exercise the bundled order page through a real windowless Mouse Use session."""

import contextlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import time
from urllib.parse import urlsplit


@contextlib.contextmanager
def order_page():
    fixture = Path(__file__).resolve().parents[1] / "tests/fixtures/orders.html"
    html = fixture.read_bytes()

    class OrdersHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            if urlsplit(self.path).path != "/orders.html":
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), OrdersHandler) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .05}, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/orders.html?delayed"
        finally:
            server.shutdown()
            thread.join()


def filter_orders(client, target):
    base = ["--tab", str(target["tab"]), "--origin", target["origin"]]
    deadline = time.monotonic() + 5
    while True:
        # A new tab can report its URL before its first document accepts a snapshot.
        # Retry just this read. Every action below is issued once.
        try:
            page = client.call(["snapshot", *base, "--role", "button", "--name", "筛选", "--scope", "订单列表"])
        except ValueError:
            if time.monotonic() >= deadline:
                raise
        else:
            if page["data"]["elements"]:
                break
        if time.monotonic() >= deadline:
            raise ValueError("演示页面没有在等待时间内显示订单筛选按钮。")
        time.sleep(.05)
    pinned = [*base, "--document", page["document"]]

    def filters():
        def read(scope, name):
            result = client.call(["read", *pinned, "--role", "status", "--name", name, "--scope", scope])
            return result["data"]["text"]

        return {"orders": read("订单列表", "当前筛选"), "refunds": read("退款列表", "退款筛选")}

    before = filters()
    if before != {"orders": "全部", "refunds": "全部"}:
        raise ValueError(f"Unexpected initial order demo state: {before}")
    action = ["click", *pinned, "--role", "button", "--scope", "订单列表", "--wait-scope", "订单列表"]
    client.call([*action, "--name", "筛选", "--wait-role", "button", "--wait-name", "待处理"])
    client.call([*action, "--name", "待处理", "--wait-role", "status", "--wait-name", "当前筛选",
                 "--wait-text", "待处理"])
    after = filters()
    if after != {"orders": "待处理", "refunds": "全部"}:
        raise ValueError(f"Unexpected order demo readback: {after}")
    return before, after


def run_demo(browser, show_seconds=0, *, task_session):
    if type(show_seconds) is not int or not 0 <= show_seconds <= 30:
        raise ValueError("--show-seconds must be an integer between 0 and 30")
    with order_page() as url, task_session(browser, url) as (client, target, activity):
        before, after = filter_orders(client, target)
        if show_seconds:
            time.sleep(show_seconds)
        return {"ok": True, "mode": "headless", "browser": client.browser,
                "before": before, "after": after, "activityGroup": activity()}
