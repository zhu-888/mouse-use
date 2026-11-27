"""A headless job may mirror status, but never control a regular browser page."""

import os
from pathlib import Path
import socket
import tempfile
import threading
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

        def send(path, cmd):
            messages.append(cmd["op"])
            return {"visible": False, "reason": "no-window"}

        with mirrored_group("chrome", self.origin, send) as state:
            self.assertEqual(state, {"visible": False, "reason": "no-window"})
        self.assertEqual(messages, ["groupStart"])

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
