"""A headless job may mirror status, but never control a regular browser page."""

import os
from pathlib import Path
import socket
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from activity import BUSY, mirrored_group


class GroupMirrorTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name)
        env = patch.dict(os.environ, {"MOUSE_USE_RUNTIME_DIR": directory.name})
        env.start()
        self.addCleanup(env.stop)
        self.origin = "https://example.org"

    def host(self, name):
        sock = socket.socket(socket.AF_UNIX)
        self.addCleanup(sock.close)
        path = self.base / (name + ".sock")
        sock.bind(str(path))
        sock.listen()
        return path

    def wait_status(self, read, expected):
        deadline = time.monotonic() + 2
        while read() != expected and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertEqual(read(), expected)

    def test_profile_can_connect_after_headless_task_is_ready(self):
        messages = []

        def send(target, command):
            messages.append((target, command))
            return {"visible": True}

        with patch("activity.DISCOVER_SECONDS", .02):
            with mirrored_group("chrome", self.origin, send, live=True) as current:
                initial = current()
                self.assertEqual(initial, {"visible": False, "reason": "not-connected"})
                path = self.host("chrome-late")
                self.wait_status(current, {"visible": True})
                # Snapshots are detached from both the worker and earlier reads.
                current().clear()
                self.assertEqual(current(), {"visible": True})
                self.assertFalse(initial["visible"])
        self.assertEqual([op["op"] for _, op in messages], ["groupStart", "groupEnd"])
        self.assertEqual([p for p, _ in messages], [path, path])
        self.assertEqual(messages[0][1]["task"], messages[-1][1]["task"])

    def test_waits_for_ambiguity_to_resolve_and_never_switches_after_pinning(self):
        first = self.host("chrome-first")
        chosen = self.host("chrome-second")
        contacted = []

        def send(target, command):
            contacted.append(target)
            return {"visible": True}

        with patch("activity.DISCOVER_SECONDS", .015), patch("activity.RENEW_SECONDS", .015):
            with mirrored_group("chrome", self.origin, send, live=True) as current:
                self.assertEqual(current(), {"visible": False, "reason": "multiple-profiles"})
                first.unlink()
                self.wait_status(current, {"visible": True})
                self.host("chrome-third")
                chosen.unlink()
                self.wait_status(current, {"visible": False, "reason": "extension-unavailable"})
        self.assertTrue(contacted)
        self.assertEqual(set(contacted), {chosen})

    def test_discovery_stops_on_eof_before_a_profile_connects(self):
        workers = []

        def discover(*args):
            workers.append(threading.current_thread())
            return {}

        with patch("activity.DISCOVER_SECONDS", 60), patch("activity.transport.session_paths", discover):
            with mirrored_group("chrome", self.origin, self.fail, live=True) as current:
                self.assertEqual(current()["reason"], "not-connected")
        self.assertEqual(len(workers), 1)
        self.assertFalse(workers[0].is_alive())

    def test_dismissed_group_is_not_reopened(self):
        self.host("chrome-a")
        commands = []

        def send(_path, command):
            commands.append(command["op"])
            return {"visible": True} if len(commands) == 1 else {"visible":False, "reason":"status-closed"}

        with patch("activity.RENEW_SECONDS", .03), patch("activity.DISCOVER_SECONDS", .01):
            with mirrored_group("chrome", self.origin, send, live=True) as current:
                self.wait_status(current, {"visible": False, "reason": "status-closed"})
        self.assertEqual(commands, ["groupStart", "groupStart", "groupEnd"])

    def test_absent_or_ambiguous_profiles_do_not_receive_messages(self):
        def unexpected(*args):
            raise AssertionError(args)

        self.host("edge-a")
        with mirrored_group("chrome", self.origin, unexpected) as state:
            self.assertEqual(state, {"visible": False, "reason": "not-connected"})
        self.host("chrome-a")
        self.host("chrome-b")
        with mirrored_group("chrome", self.origin, unexpected) as state:
            self.assertEqual(state, {"visible": False, "reason": "multiple-profiles"})

    def test_renewals_and_end_remain_on_the_same_profile_and_task(self):
        path = self.host("chrome-a")
        messages = []
        renewed = threading.Event()

        def send(target, command):
            self.assertEqual(target, path)
            messages.append(command)
            if len(messages) == 2:
                renewed.set()
            return {"visible": True}

        with patch("activity.RENEW_SECONDS", .01):
            with mirrored_group("chrome", self.origin, send) as state:
                self.assertEqual(state, {"visible": True})
                self.assertTrue(renewed.wait(1))
        task = messages[0]["task"]
        self.assertRegex(task, r"^[0-9a-f]{32}$")
        for msg in messages[:-1]:
            self.assertEqual(msg, {"op":"groupStart", "origin":self.origin, "task":task})
        self.assertEqual(messages[-1], {"op":"groupEnd", "task":task})

    def test_unknown_result_cleans_up_without_retrying_creation(self):
        self.host("chrome-a")
        messages = []

        def fail_send(_path, command):
            messages.append(command)
            raise ValueError("connection interrupted")

        with mirrored_group("chrome", self.origin, fail_send) as state:
            self.assertEqual(state, {"visible": False, "reason": "extension-unavailable"})
        self.assertEqual([m["op"] for m in messages], ["groupStart", "groupEnd"])

    def test_transient_busy_retries_start_renewal_and_end(self):
        self.host("chrome-a")
        commands = {"groupStart": [], "groupEnd": []}
        renewed = threading.Event()

        def send(path, cmd):
            seen = commands[cmd["op"]]
            seen.append(cmd)
            if len(seen) in (1, 3):
                raise ValueError(BUSY)
            if len(seen) == 4:
                renewed.set()
            return {"visible": True}

        with patch("activity.RENEW_SECONDS", .01), patch("activity.RETRY_SECONDS", .005):
            with mirrored_group("chrome", self.origin, send) as state:
                self.assertEqual(state, {"visible": True})
                self.assertTrue(renewed.wait(1))
        self.assertEqual(len(commands["groupEnd"]), 2)
        self.assertEqual(len({m["task"] for group in commands.values() for m in group}), 1)

    def test_busy_start_cancels_without_sending_end_or_late_start(self):
        self.host("chrome-a")
        messages = []

        def send(path, cmd):
            messages.append(cmd["op"])
            raise ValueError(BUSY)

        with mirrored_group("chrome", self.origin, send) as state:
            self.assertEqual(state, {"visible": False, "reason": "profile-busy"})
        self.assertGreaterEqual(len(messages), 1)
        self.assertEqual(set(messages), {"groupStart"})

    def test_no_window_is_reported_without_opening_one(self):
        self.host("chrome-a")
        messages = []
        workers = []

        def send(path, cmd):
            messages.append(cmd["op"])
            workers.append(threading.current_thread())
            return {"visible": False, "reason": "no-window"}

        with patch("activity.DISCOVER_SECONDS", 60):
            with mirrored_group("chrome", self.origin, send) as state:
                self.assertEqual(state, {"visible": False, "reason": "no-window"})
        self.assertEqual(messages, ["groupStart"])
        self.assertFalse(workers[0].is_alive())

    def test_window_opened_later_is_mirrored_on_the_original_profile(self):
        chosen = self.host("chrome-a")
        window = threading.Event()
        messages = []

        def send(path, cmd):
            messages.append((path, cmd))
            return {"visible": True} if window.is_set() else {"visible": False, "reason": "no-window"}

        with patch("activity.DISCOVER_SECONDS", .02):
            with mirrored_group("chrome", self.origin, send, live=True) as current:
                self.assertEqual(current(), {"visible": False, "reason": "no-window"})
                self.host("chrome-b")
                window.set()
                self.wait_status(current, {"visible": True})
        self.assertEqual({path for path, _ in messages}, {chosen})
        self.assertEqual({cmd["task"] for _, cmd in messages}, {messages[0][1]["task"]})
        self.assertTrue(all(cmd["op"] == "groupStart" for _, cmd in messages[:-1]))
        self.assertEqual(messages[-1][1]["op"], "groupEnd")

    def test_replaced_socket_cannot_receive_end(self):
        path = self.host("chrome-a")
        messages = []

        def send(_path, command):
            messages.append(command)
            return {"visible": True}

        with mirrored_group("chrome", self.origin, send):
            path.unlink()
            self.host("chrome-a")
        self.assertEqual([m["op"] for m in messages], ["groupStart"])

    def test_slow_response_does_not_hold_up_the_job(self):
        self.host("chrome-a")
        unblock = threading.Event()
        done = threading.Event()

        def send(_path, command):
            if command["op"] == "groupStart":
                unblock.wait(5)
            else:
                done.set()
            return {"visible": True}

        try:
            with mirrored_group("chrome", self.origin, send) as state:
                self.assertEqual(state, {"visible": False, "reason": "pending"})
        finally:
            unblock.set()
        self.assertTrue(done.wait(1))
