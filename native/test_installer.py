"""Exercise the skill link lifecycle without registering a browser host on the user's Mac."""

import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("skill_installer", ROOT / "install.py")
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name).resolve()
        self.target = self.temp / "user" / ".codex" / "skills" / "mouse-use"
        self.target.parent.mkdir(parents=True)
        self.old = self.temp / "old-release"
        shutil.copytree(ROOT / "mouse-use", self.old / "mouse-use", symlinks=True)
        (self.old / "extension").mkdir()
        shutil.copy(ROOT / "extension" / "manifest.json", self.old / "extension")
        (self.old / "native").mkdir()
        shutil.copy(ROOT / "native" / "mouse_use.py", self.old / "native")
        self.old_skill = self.old / "mouse-use"
        patches = ExitStack()
        self.addCleanup(patches.close)
        self.host = patches.enter_context(patch.object(installer.subprocess, "run"))
        patches.enter_context(patch.object(Path, "home", return_value=self.temp / "user"))
        patches.enter_context(patch.object(installer.os, "environ", {}))

    def install(self, *flags):
        with patch.object(sys, "argv", ["install.py", *flags]), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            installer.main()

    def test_install_rerun_and_upgrade_from_a_versioned_directory(self):
        self.install()
        self.assertEqual(self.target.resolve(), ROOT / "mouse-use")
        self.install()
        self.target.unlink()
        self.target.symlink_to(self.old_skill)
        self.host.reset_mock()
        with self.assertRaises(SystemExit):
            self.install()
        self.host.assert_not_called()
        self.assertEqual(self.target.resolve(), self.old_skill)
        self.install("--upgrade", "--browser", "edge")
        self.host.assert_called_once_with([sys.executable, str(ROOT / "native/install.py"), "--browser", "edge"], check=True)
        self.assertEqual(self.target.resolve(), ROOT / "mouse-use")
        self.assertTrue(self.old_skill.is_dir())
        self.install("--upgrade")

    def test_unrelated_destination_and_failed_native_registration_preserve_old_link(self):
        self.target.symlink_to(self.old_skill)
        self.host.side_effect = subprocess.CalledProcessError(1, "native installer")
        with self.assertRaises(subprocess.CalledProcessError):
            self.install("--upgrade")
        self.assertEqual(self.target.resolve(), self.old_skill)
        (self.old / "extension" / "manifest.json").write_text(json.dumps({"key": "unrelated"}))
        self.host.reset_mock()
        with self.assertRaises(SystemExit):
            self.install("--upgrade")
        self.assertEqual(self.target.resolve(), self.old_skill)
        self.target.unlink()
        self.target.symlink_to(self.temp / "missing")
        with self.assertRaises(SystemExit):
            self.install("--upgrade")
        self.assertEqual(os.readlink(self.target), str(self.temp / "missing"))
        self.target.unlink()
        self.target.mkdir()
        with self.assertRaises(SystemExit):
            self.install("--upgrade")
        self.assertTrue(self.target.is_dir())
        self.host.assert_not_called()

    def test_replacement_during_host_installation_is_preserved(self):
        self.target.symlink_to(self.old_skill)
        unrelated = self.temp / "unrelated"
        unrelated.mkdir()

        def replace_link(*_, **__):
            alternate = self.target.with_name("alternate")
            alternate.symlink_to(unrelated)
            alternate.replace(self.target)

        self.host.side_effect = replace_link
        with self.assertRaises(SystemExit):
            self.install("--upgrade")
        self.assertEqual(self.target.resolve(), unrelated)
