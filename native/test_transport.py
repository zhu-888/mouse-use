"""Exercise real native framing and separate CLI processes without a user browser."""

import json
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time
import unittest

from transport import HEADER, encode, payload_size, session_paths

NATIVE = Path(__file__).resolve().parent


class NativeHostFixture(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(temporary.cleanup)
        self.runtime = temporary.name

    def open_host(self):
        host = subprocess.Popen(
            [sys.executable, "-B", str(NATIVE / "host.py"), "--runtime-dir", self.runtime, "--browser", "chrome"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )

        def stop():
            host.stdin.close()
            host.wait(timeout=5)
            stderr = host.stderr.read().decode()
            host.stdout.close()
            host.stderr.close()
            self.assertEqual(host.returncode, 0, stderr)

        self.addCleanup(stop)
        return host

    def cli(self, *args):
        return subprocess.Popen(
            [sys.executable, "-B", str(NATIVE / "mouse_use.py"), "--runtime-dir", self.runtime, *args],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )

    def await_hosts(self, count):
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            out, err = self.cli("sessions").communicate(timeout=3)
            self.assertFalse(err)
            sessions = json.loads(out)
            if len(sessions) == count:
                return sessions
            time.sleep(0.02)
        self.fail("host did not become available")

    def read_command(self, host):
        self.assertTrue(select.select([host.stdout], [], [], 3)[0], "missing native command")
        size = payload_size(host.stdout.read(HEADER.size))
        return json.loads(host.stdout.read(size))


class NativeHostTest(NativeHostFixture):
    def test_success_and_unicode_frame(self):
        host = self.open_host()
        self.await_hosts(1)
        client = self.cli("click", "--tab", "8", "--origin", "https://example.com",
                          "--document", "doc-1", "--name", "筛选", "--scope", "订单")
        frame = self.read_command(host)
        self.assertEqual(frame["command"]["name"], "筛选")
        self.assertGreater(frame["deadline"], time.time() * 1000)
        host.stdin.write(encode({"id": frame["id"], "ok": True, "result": {"value": "待处理"}}))
        host.stdin.flush()
        out, err = client.communicate(timeout=3)
        self.assertEqual((client.returncode, json.loads(out), err), (0, {"value": "待处理"}, ""))

    def test_disconnect_does_not_repeat_action(self):
        host = self.open_host()
        self.await_hosts(1)
        client = self.cli("click", "--tab", "1", "--origin", "https://example.com",
                          "--document", "doc-2", "--role", "button")
        self.read_command(host)
        host.stdin.close()
        out, err = client.communicate(timeout=3)
        self.assertEqual((client.returncode, out), (1, ""))
        self.assertIn("outcome unknown", json.loads(err)["error"])

    def test_multiple_profiles_require_explicit_session(self):
        self.open_host()
        first, = self.await_hosts(1)
        second = self.open_host()
        sessions = self.await_hosts(2)
        client = self.cli("tabs")
        _, err = client.communicate(timeout=3)
        self.assertIn("multiple profiles", json.loads(err)["error"])
        target = next(session for session in sessions if session != first)
        client = self.cli("--session", target, "tabs")
        frame = self.read_command(second)
        second.stdin.write(encode({"id": frame["id"], "ok": True, "result": []}))
        second.stdin.flush()
        out, err = client.communicate(timeout=3)
        self.assertEqual((json.loads(out), err), ([], ""))
        self.assertEqual(os.stat(Path(self.runtime) / f"chrome-{target}.sock").st_mode & 0o777, 0o600)

    def test_discovery_during_bind_does_not_unlink_a_starting_host(self):
        root = Path(self.runtime)
        path = root / "chrome-new.sock"
        with socket.socket(socket.AF_UNIX) as listener:
            listener.bind(str(path))
            self.assertEqual(session_paths(root, "chrome"), {})
            listener.listen()
            self.assertEqual(session_paths(root, "chrome"), {"new": path})


if __name__ == "__main__":
    unittest.main()
