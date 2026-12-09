"""Operate web controls through Mouse Use or check a local installation."""

import argparse
import contextlib
import json
import os
import socket
import sys
from urllib.parse import urlsplit

if __package__:
    from . import transport
else:
    import transport


class _RequestParser(argparse.ArgumentParser):
    """Report a bad request without printing or exiting its caller's process."""

    def __init__(self, **kwargs):
        super().__init__(add_help=False, **kwargs)

    def error(self, message):
        raise ValueError(message)


def row_text(value):
    text = " ".join(value.split())
    if not 1 <= len(text) <= 500:
        raise argparse.ArgumentTypeError("row text must contain 1–500 characters after whitespace normalization")
    return text


def build_parser(*, pinned=False):
    if pinned:
        parser = _RequestParser(prog="mouse-use")
    else:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--browser", choices=transport.BROWSERS)
        parser.add_argument("--session", help="connection ID from sessions (needed with multiple profiles)")
        parser.add_argument("--runtime-dir", help="private socket directory; defaults to MOUSE_USE_RUNTIME_DIR")
    commands = parser.add_subparsers(dest="op", required=True)
    if not pinned:
        diagnostics = commands.add_parser("doctor", help="check local installation and connection without launching a browser")
        diagnostics.add_argument("--json", action="store_true", help="return the detailed report as JSON")
        demo = commands.add_parser("demo", help="run the background order filter demo on a temporary local page")
        demo.add_argument("--show-seconds", type=int, choices=range(31), metavar="0..30", default=0,
                          help="keep the demo session available for viewing before it exits (default: 0)")
        commands.add_parser("sessions", help="list connected native browser sessions")
        commands.add_parser("stream", help="pin one session; one JSON argument array per input line")
        hidden = commands.add_parser("headless", help="start a windowless, disposable browser with its own stream")
        hidden.add_argument("--url", required=True, help="page to open; grants this exact origin in this session")
    commands.add_parser("tabs", help="list tabs on sites you have granted")
    opening = commands.add_parser("open", help="open an authorized URL in a new inactive tab")
    opening.add_argument("--url", required=True)
    for op in ("snapshot", "click", "focus", "read", "fill", "select", "wait"):
        cmd = commands.add_parser(op)
        cmd.add_argument("--tab", type=int, required=True)
        cmd.add_argument("--origin", required=True, help="exact origin returned by tabs")
        cmd.add_argument("--document", required=op != "snapshot", help="document ID returned by snapshot")
        cmd.add_argument("--scope", help="exact name of the surrounding region")
        cmd.add_argument("--scope-role", dest="scopeRole", help="role of the surrounding region, such as form")
        cmd.add_argument("--role", help="accessible role")
        cmd.add_argument("--name", help="exact accessible name")
        cmd.add_argument("--row-text", dest="rowText", type=row_text, help="exact visible text in the same row")
        if op == "click":
            cmd.add_argument("--wait-role", help="role of the control to read after clicking")
            cmd.add_argument("--wait-name", help="exact accessible name of the control to read")
            cmd.add_argument("--wait-scope", help="surrounding region of the control to read")
            cmd.add_argument("--wait-scope-role", help="role of the surrounding region of the control to read")
            cmd.add_argument("--wait-row-text", type=row_text, help="exact row text of the control to read")
        if op in ("click", "wait"):
            prefix = "--wait-" if op == "click" else "--"
            expected = cmd.add_mutually_exclusive_group()
            expected.add_argument(prefix + "text", help="required text of the observed control")
            expected.add_argument(prefix + "value", help="required value of the observed control")
            cmd.add_argument(prefix + "timeout-ms", type=int, metavar="MS",
                             help="time to wait for the control, 1–5000 ms (default 3000)")
        if op in ("fill", "select"):
            cmd.add_argument("--value", required=True, help="text to fill or displayed option to select")
    return parser


def parse_args():
    args = build_parser().parse_args()
    if args.op not in ("headless", "demo") and args.browser is None:
        args.browser = "chrome"
    return args


def make_command(args):
    command = {k: v for k, v in vars(args).items()
               if k not in ("session", "browser", "runtime_dir") and v is not None}
    if "tab" in command:
        origin = urlsplit(args.origin)
        if (origin.scheme not in ("http", "https") or not origin.hostname
                or origin.username is not None or origin.password is not None
                or args.origin != f"{origin.scheme}://{origin.netloc}"):
            raise ValueError("--origin must match the HTTP(S) origin returned by tabs")
        if args.tab < 0:
            raise ValueError("--tab must be a non-negative tab ID")
    if args.op not in ("tabs", "snapshot", "open") and args.name is None and args.role is None:
        raise ValueError("specify --role or --name for this operation")
    if args.op in ("click", "wait"):
        if args.op == "click":
            wait_fields = {"wait_role": "role", "wait_name": "name", "wait_scope": "scope", "wait_scope_role": "scopeRole",
                           "wait_row_text": "rowText", "wait_text": "text", "wait_value": "value", "wait_timeout_ms": "timeoutMs"}
            prefix = "--wait-"
        else:
            wait_fields = {key: key for key in ("role", "name", "scope", "scopeRole", "rowText", "text", "value")}
            wait_fields["timeout_ms"] = "timeoutMs"
            prefix = "--"
        wait = {key: command.pop(flag) for flag, key in wait_fields.items() if flag in command}
        if wait:
            if not wait.get("role", "").strip() and not wait.get("name", "").strip():
                raise ValueError(f"specify {prefix}role or {prefix}name for the control to read")
            if "timeoutMs" in wait and not 1 <= wait["timeoutMs"] <= 5000:
                raise ValueError(f"{prefix}timeout-ms must be between 1 and 5000")
            command["waitFor"] = wait
            if args.op == "click":
                command["op"] = "clickAndWait"
    return command


def request(path, command):
    packet = transport.encode(command)
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(transport.REPLY_TIMEOUT + 3)
        conn.connect(str(path))
        try:
            conn.sendall(packet)
            with conn.makefile("rb") as stream:
                header = stream.read(transport.HEADER.size)
                if len(header) != transport.HEADER.size:
                    raise ConnectionError("missing response header")
                size = transport.payload_size(header)
                payload = stream.read(size)
                if len(payload) != size:
                    raise ConnectionError("incomplete response")
                response = json.loads(payload)
        except (OSError, ValueError) as exc:
            raise ValueError("connection interrupted; outcome unknown, inspect the page before retrying") from exc
    if not isinstance(response, dict) or response.get("ok") is not True:
        raise ValueError(response.get("error", "invalid browser reply") if isinstance(response, dict)
                         else "invalid browser reply")
    return response["result"]


def choose_session(paths, browser, session):
    if not paths:
        raise ValueError(f"no connected {browser} extension; install the host and open the Mouse Use extension")
    if session is not None:
        if session not in paths:
            raise ValueError("session has closed or does not exist; run sessions")
        return session, paths[session]
    if len(paths) == 1:
        return next(iter(paths.items()))
    raise ValueError(f"multiple profiles connected; choose --session from: {', '.join(paths)}")


class Client:
    """Task-scoped Python client. Each call contacts only the originally chosen host."""

    def __init__(self, browser="chrome", session=None, runtime_dir=None):
        if browser not in transport.BROWSERS:
            raise ValueError("unknown browser")
        directory = transport.runtime_dir(runtime_dir)
        self.browser = browser
        self.session, self._path = choose_session(transport.session_paths(directory, browser), browser, session)
        self._socket_stat = self._path.lstat()
        self._parser = build_parser(pinned=True)

    def call(self, argv):
        """Accept the same operation and option strings as the one-shot CLI."""
        if not isinstance(argv, (tuple, list)) or not all(isinstance(arg, str) for arg in argv):
            raise ValueError("expected an array of command-line strings")
        command = make_command(self._parser.parse_args(argv))
        try:
            # A warm caller must retain the one-shot client's private-directory
            # check and must not follow a replacement socket at the same path.
            transport.runtime_dir(self._path.parent)
            if not os.path.samestat(self._socket_stat, self._path.lstat()):
                raise ValueError("pinned session has changed; command was not sent")
            return request(self._path, command)
        except (FileNotFoundError, ConnectionRefusedError) as exc:
            # request() reports interrupted in-flight work as an unknown outcome.
            raise ValueError("pinned session has closed; command was not sent") from exc


@contextlib.contextmanager
def _stream_input():
    """Pipes use ordinary lines. A PTY also needs no echo or canonical line-length cap."""
    source = sys.stdin.buffer
    if not source.isatty():
        yield source
        return
    import termios
    import tty

    fd = source.fileno()
    saved = termios.tcgetattr(fd)
    try:
        tty.setcbreak(fd, termios.TCSANOW)
        # In cbreak mode Ctrl-D is a byte. Check for it before blocking for a newline.
        yield iter(lambda: b"" if source.peek(1).startswith(b"\x04") else source.readline(), b"")
    finally:
        termios.tcsetattr(fd, termios.TCSANOW, saved)


def _write_reply(reply):
    payload = json.dumps(reply, ensure_ascii=False).encode("utf-8", errors="backslashreplace")
    sys.stdout.buffer.write(payload + b"\n")
    sys.stdout.buffer.flush()


def serve_stream(client, *, activity=None, **metadata):
    with _stream_input() as source:
        if activity is not None:
            metadata["activityGroup"] = activity()
        _write_reply({"ready": True, "session": client.session, **metadata})
        for raw in source:
            try:
                argv = json.loads(raw)
                if argv == ["activity"] and activity is not None:
                    result = activity()
                else:
                    result = client.call(argv)
                reply = {"ok": True, "result": result}
            except (ValueError, OSError, RecursionError) as exc:
                reply = {"ok": False, "error": str(exc)}
            _write_reply(reply)


def run(args):
    paths = transport.session_paths(transport.runtime_dir(args.runtime_dir), args.browser)
    if args.op == "sessions":
        return list(paths)
    command = make_command(args)
    _, path = choose_session(paths, args.browser, args.session)
    return request(path, command)


@contextlib.contextmanager
def headless_task(browser, url):
    if __package__:
        from .activity import mirrored_group
        from .headless import windowless_session
    else:
        from activity import mirrored_group
        from headless import windowless_session
    with windowless_session(browser, url, Client) as (client, target):
        with mirrored_group(client.browser, target["origin"], request, live=True) as activity:
            yield client, target, activity


def main():
    args = parse_args()
    try:
        if args.op in ("headless", "demo") and (args.session or args.runtime_dir):
            raise ValueError(f"{args.op} uses a dedicated session and runtime directory")
        if args.op == "demo":
            if __package__:
                from .demo import run_demo
            else:
                from demo import run_demo
            _write_reply(run_demo(args.browser, args.show_seconds, task_session=headless_task))
        elif args.op == "doctor":
            if args.session:
                raise ValueError("doctor checks all connected sessions for the selected browser")
            if __package__:
                from .doctor import doctor, format_report
            else:
                from doctor import doctor, format_report
            report = doctor(args.browser, args.runtime_dir)
            if args.json:
                _write_reply(report)
            else:
                print(format_report(report))
        elif args.op == "headless":
            with headless_task(args.browser, args.url) as (client, target, activity):
                serve_stream(client, mode="headless", target=target, activity=activity)
        elif args.op == "stream":
            serve_stream(Client(args.browser, args.session, args.runtime_dir))
        else:
            print(json.dumps(run(args), ensure_ascii=False))
    except (ValueError, OSError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
