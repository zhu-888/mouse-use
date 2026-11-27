"""Stream protocol tests against actual native hosts in a temporary profile."""

import json
import os
import pty
import select
import subprocess
import sys
import termios
import time
from concurrent.futures import ThreadPoolExecutor

from test_transport import NATIVE, NativeHostFixture
from transport import encode


class StreamTest(NativeHostFixture):
    def start(self, *options, terminal=None):
        args = [sys.executable, "-B", str(NATIVE / "mouse_use.py"), "--runtime-dir", self.runtime,
                *options, "stream"]
        device = subprocess.PIPE if terminal is None else terminal
        process = subprocess.Popen(args, stdin=device, stdout=device, stderr=subprocess.PIPE, text=True)

        def stop():
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=3)

        self.addCleanup(stop)
        return process

    def reply(self, client):
        self.assertTrue(select.select([client.stdout], [], [], 3)[0], "missing JSON line")
        return json.loads(client.stdout.readline())

    def send(self, client, *argv):
        client.stdin.write(json.dumps(argv, ensure_ascii=False) + "\n")
        client.stdin.flush()

    def complete(self, host, data, result):
        message = self.read_command(host)
        self.assertEqual(message["command"], data)
        host.stdin.write(encode({"id": message["id"], "ok": True, "result": result}))
        host.stdin.flush()

    def test_line_errors_are_recoverable_and_commands_use_existing_validation(self):
        host = self.open_host()
        session, = self.await_hosts(1)
        client = self.start()
        self.assertEqual(self.reply(client), {"ready": True, "session": session})

        for line in (
            "invalid json", "{}", '["tabs", 1]', '["--help"]', '["click", "--help"]',
            '["stream"]', '["--session", "another", "tabs"]',
            '["--browser", "edge", "tabs"]', '["--runtime-dir", "/tmp", "tabs"]',
            '["click", "--tab", "1", "--origin", "https://example.com", "--role", "button"]',
            '["snapshot", "--tab", "-1", "--origin", "https://example.com"]',
        ):
            with self.subTest(line=line):
                client.stdin.write(line + "\n")
                client.stdin.flush()
                error = self.reply(client)
                self.assertIs(error.get("ok"), False)
                self.assertTrue(error.get("error"))

        self.send(client, "click", "--tab", "1", "--origin", "https://example.com", "--document",
                  "doc", "--role", "button", "--name", "筛选", "--wait-name", "待处理")
        self.complete(host, {"op": "clickAndWait", "tab": 1, "origin": "https://example.com",
                            "document": "doc", "role": "button", "name": "筛选",
                            "waitFor": {"name": "待处理"}}, {"document": "doc"})
        self.assertEqual(self.reply(client), {"ok": True, "result": {"document": "doc"}})
        out, err = client.communicate(timeout=3)
        self.assertEqual((client.returncode, out), (0, ""), err)

    def test_stays_on_initial_session_and_does_not_replay_after_disconnect(self):
        first = self.open_host()
        session, = self.await_hosts(1)
        client = self.start()
        self.assertEqual(self.reply(client)["session"], session)
        second = self.open_host()
        self.await_hosts(2)
        self.send(client, "tabs")
        self.complete(first, {"op": "tabs"}, [{"tab": 4}])
        self.assertEqual(self.reply(client), {"ok": True, "result": [{"tab": 4}]})

        self.send(client, "click", "--tab", "4", "--origin", "https://example.com",
                  "--document", "doc", "--role", "button")
        self.assertEqual(self.read_command(first)["command"]["op"], "click")
        first.stdin.close()
        error = self.reply(client)
        self.assertIs(error["ok"], False)
        self.assertIn("outcome unknown", error["error"])
        self.await_hosts(1)

        self.send(client, "tabs")
        self.assertIs(self.reply(client)["ok"], False)
        self.assertFalse(select.select([second.stdout], [], [], 0.2)[0], "command reached the wrong session")

    def test_multiple_profiles_need_explicit_selection_at_start(self):
        self.open_host()
        first, = self.await_hosts(1)
        second = self.open_host()
        session = next(key for key in self.await_hosts(2) if key != first)
        ambiguous = self.start()
        out, err = ambiguous.communicate(timeout=3)
        self.assertNotEqual(ambiguous.returncode, 0)
        self.assertIn("multiple profiles", out + err)

        client = self.start("--session", session)
        self.assertEqual(self.reply(client), {"ready": True, "session": session})
        self.send(client, "tabs")
        self.complete(second, {"op": "tabs"}, [])
        self.assertEqual(self.reply(client), {"ok": True, "result": []})

    def test_imported_client_reuses_session_for_multiple_calls(self):
        from mouse_use import Client

        host = self.open_host()
        session, = self.await_hosts(1)
        client = Client(session=session, runtime_dir=self.runtime)
        with ThreadPoolExecutor(max_workers=1) as thread:
            for round_number in range(2):
                result = thread.submit(client.call, ["tabs"])
                self.complete(host, {"op": "tabs"}, [{"tab": round_number}])
                self.assertEqual(result.result(timeout=3), [{"tab": round_number}])

    def test_terminal_preserves_long_utf8_input_and_exits_on_ctrl_d(self):
        host = self.open_host()
        session, = self.await_hosts(1)
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        original = termios.tcgetattr(slave)
        client = self.start(terminal=slave)

        def terminal_reply():
            line = bytearray()
            until = time.monotonic() + 3
            while b"\n" not in line:
                self.assertTrue(select.select([master], [], [], max(0, until - time.monotonic()))[0],
                                "missing complete JSON frame on the terminal")
                line.extend(os.read(master, 8192))
            return json.loads(line)

        self.assertEqual(terminal_reply(), {"ready": True, "session": session})
        # This exceeds the default canonical TTY line limit on macOS and Linux.
        value = "旅客备注" * 400
        argv = ["fill", "--tab", "2", "--origin", "https://example.com", "--document", "doc",
                "--role", "textbox", "--name", "留言", "--value", value]
        packet = (json.dumps(argv, ensure_ascii=False) + "\n").encode()
        while packet:
            packet = packet[os.write(master, packet):]
        self.complete(host, {"op": "fill", "tab": 2, "origin": "https://example.com", "document": "doc",
                             "role": "textbox", "name": "留言", "value": value}, {"saved": True})
        self.assertEqual(terminal_reply(), {"ok": True, "result": {"saved": True}})
        os.write(master, b"\x04")
        self.assertEqual(client.wait(timeout=3), 0)
        restored = termios.tcgetattr(slave)
        # Darwin sets the transient PENDIN flag when canonical input is re-enabled.
        pending = getattr(termios, "PENDIN", 0)
        restored[3] &= ~pending
        original[3] &= ~pending
        self.assertEqual(restored, original)
