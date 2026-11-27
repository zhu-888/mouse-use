import errno
import shutil
import unittest
from unittest.mock import patch

from headless import temporary_profile


class ProfileCleanupTests(unittest.TestCase):
    def test_late_chromium_write_retried(self):
        remove = shutil.rmtree
        calls = []

        def racing(path):
            calls.append(path)
            if len(calls) == 1:
                (path / "late-write").touch()
                raise OSError(errno.ENOTEMPTY, "directory not empty")
            remove(path)

        with patch("headless.shutil.rmtree", side_effect=racing):
            with temporary_profile() as profile:
                self.assertTrue(profile.is_dir())
        self.assertEqual(calls, [profile, profile])
        self.assertFalse(profile.exists())

    def test_other_cleanup_errors_reported(self):
        error = PermissionError(errno.EACCES, "permission denied")
        try:
            with self.assertRaises(PermissionError):
                with patch("headless.shutil.rmtree", side_effect=error) as remove:
                    with temporary_profile() as profile:
                        pass
            remove.assert_called_once_with(profile)
        finally:
            shutil.rmtree(profile)
