"""Local wire format, session naming and browser-independent transport bounds."""

import json
import os
from pathlib import Path
import socket
import stat
import struct


HEADER = struct.Struct("=I")  # Chrome prefixes each UTF-8 message in native byte order.
MAX_MESSAGE = 1024 * 1024
REPLY_TIMEOUT = 10
BROWSERS = ("chrome", "edge")


def encode(message):
    payload = json.dumps(message, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    if not 0 < len(payload) <= MAX_MESSAGE:
        raise ValueError("message exceeds the native messaging limit")
    return HEADER.pack(len(payload)) + payload


def payload_size(header):
    size, = HEADER.unpack(header)
    if not 0 < size <= MAX_MESSAGE:
        raise ValueError("invalid native message length")
    return size


def runtime_dir(override=None, *, create=False):
    path = Path(override or os.getenv("MOUSE_USE_RUNTIME_DIR") or f"/tmp/mouse-use-{os.getuid()}").absolute()
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    if not path.exists() and not path.is_symlink():
        return path
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError(f"runtime directory must be owned by you and private (0700): {path}")
    return path


def session_paths(directory, browser):
    """Skip unavailable sockets. Only the host may unlink its socket."""
    result = {}
    for path in sorted(directory.glob(f"{browser}-*.sock")):
        try:
            mode = path.lstat().st_mode
        except FileNotFoundError:
            continue
        if not stat.S_ISSOCK(mode):
            continue
        with socket.socket(socket.AF_UNIX) as probe:
            probe.settimeout(0.3)
            try:
                probe.connect(str(path))
            except (ConnectionRefusedError, FileNotFoundError):
                # bind() publishes a path before listen(). A discovery request can
                # arrive in that interval; deleting the path would strand the host.
                continue
            except TimeoutError:
                pass
        result[path.stem[len(browser) + 1:]] = path
    return result
