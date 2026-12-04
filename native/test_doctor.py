"""Exercise diagnostics against a private HOME with real native manifests and sockets."""

import json
import os
from pathlib import Path
import socket
import sys
import tempfile
from types import SimpleNamespace
import unittest
from contextlib import ExitStack
from unittest.mock import patch

import doctor


class DoctorTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        self.codex = self.home / "user skills"
        self.sockets = self.home / "runtime"
        patches = ExitStack()
        self.addCleanup(patches.close)
        patches.enter_context(patch.object(Path, "home", return_value=self.home))
        patches.enter_context(patch.dict(os.environ, {
            "CODEX_HOME": str(self.codex), "MOUSE_USE_HEADLESS_EXECUTABLE": sys.executable,
        }))

    def register(self, browser):
        directory = doctor.install.default_manifest_dir(browser)
        return doctor.install.install(SimpleNamespace(browser=browser, manifest_dir=str(directory), runtime_dir=None))

    def listener(self, browser, sid):
        self.sockets.mkdir(mode=0o700, exist_ok=True)
        listener = socket.socket(socket.AF_UNIX)
        self.addCleanup(listener.close)
        listener.bind(str(self.sockets / f"{browser}-{sid}.sock"))
        listener.listen()
        listener.settimeout(1)
        return listener

    def test_missing_install_prints_exact_folder_and_leaves_home_untouched(self):
        result = doctor.doctor("chrome", self.sockets)
        self.assertFalse(result["skill"]["ready"])
        self.assertEqual(result["nativeHost"]["state"], "missing")
        self.assertEqual(result["connection"], {"count": 0, "state": "not-connected"})
        self.assertEqual(result["extension"]["packageVersion"],
                         json.loads((doctor.ROOT / "extension/manifest.json").read_text())["version"])
        self.assertIn("chrome://extensions/", " ".join(result["nextSteps"]))
        self.assertIn(str(doctor.ROOT / "extension"), " ".join(result["nextSteps"]))
        self.assertEqual(list(self.home.iterdir()), [])

    def test_host_registered_but_extension_offline_then_online(self):
        self.register("edge")
        link = self.codex / "skills/mouse-use"
        link.parent.mkdir(parents=True)
        link.symlink_to(doctor.ROOT / "mouse-use")
        result = doctor.doctor("edge", self.sockets)
        self.assertTrue(result["nativeHost"]["ready"])
        self.assertTrue(result["skill"]["ready"])
        self.assertEqual(result["connection"]["state"], "not-connected")
        self.assertIn("Microsoft Edge", result["nativeHost"]["manifest"])
        self.assertIn("edge://extensions/", result["nextSteps"][0])
        self.listener("chrome", "other")
        edge = self.listener("edge", "first")
        result = doctor.doctor("edge", self.sockets)
        self.assertEqual(result["connection"], {"count": 1, "state": "connected"})
        self.assertEqual(result["nextSteps"], [])
        with edge.accept()[0] as probe:
            self.assertEqual(probe.recv(8), b"")  # No tab request was sent.
        self.listener("edge", "second")
        self.assertEqual(doctor.doctor("edge", self.sockets)["connection"], {"count": 2, "state": "multiple-profiles"})

    def test_wrong_origin_and_broken_launcher_report_distinct_causes(self):
        data = self.register("chrome")
        manifest = Path(data["manifest"])
        original = manifest.read_text()
        config = json.loads(original)
        config["allowed_origins"] = ["chrome-extension://other/"]
        manifest.write_text(json.dumps(config))
        result = doctor.doctor("chrome", self.sockets)
        self.assertEqual(result["nativeHost"]["state"], "conflict")
        self.assertEqual(json.loads(manifest.read_text()), config)
        manifest.write_text(original)
        launcher = Path(data["launcher"])
        launcher.chmod(0o600)
        self.assertEqual(doctor.doctor("chrome", self.sockets)["nativeHost"]["state"], "incomplete")
        launcher.chmod(0o700)
        launcher.write_text(launcher.read_text().replace(sys.executable, "/missing/python"))
        status = doctor.doctor("chrome", self.sockets)["nativeHost"]
        self.assertFalse(status["ready"])
        self.assertIn("Python", status["detail"])

    def test_unsafe_runtime_and_missing_browser_preserve_other_results(self):
        self.sockets.mkdir()
        self.sockets.chmod(0o755)
        with patch.dict(os.environ, {"MOUSE_USE_HEADLESS_EXECUTABLE": str(self.home / "missing")}):
            result = doctor.doctor("chrome", self.sockets)
        self.assertIsNone(result["connection"]["count"])
        self.assertEqual(result["connection"]["state"], "unknown")
        self.assertFalse(result["headless"]["available"])
        self.assertIn("Chrome for Testing", result["nextSteps"][-1])

    def test_human_report_separates_a_local_version_from_live_connections(self):
        self.register("chrome")
        report = doctor.doctor("chrome", self.sockets)
        text = doctor.format_report(report)
        self.assertIn("0 个已连接配置", text)
        self.assertIn("本机注册文件和启动器已就绪", text)
        self.assertIn("本包扩展    " + report["extension"]["packageVersion"], text)
        self.assertIn(report["extension"]["path"], text)
        self.assertIn("加载已解压的扩展程序", text)
        self.listener("chrome", "first")
        self.listener("chrome", "second")
        self.assertIn("2 个已连接配置，需要选择目标配置", doctor.format_report(doctor.doctor("chrome", self.sockets)))
        self.sockets.chmod(0o755)
        self.assertIn("无法检查", doctor.format_report(doctor.doctor("edge", self.sockets)))
