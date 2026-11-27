"""Mirror a windowless task into one already connected regular browser profile."""

import contextlib
import os
import secrets
import threading
import time

if __package__:
    from . import transport
else:
    import transport

RENEW_SECONDS = 30
BUSY = "browser is busy; this command was not sent"
RETRY_SECONDS = .25


@contextlib.contextmanager
def mirrored_group(browser, origin, send):
    """Publish a leased status group without routing any page action to this host."""
    task = secrets.token_hex(16)
    stop = threading.Event()
    first_reply = threading.Event()
    state = {"visible": False, "reason": "pending"}

    def update():
        nonlocal state
        path = None
        original = None
        may_have_marker = False
        try:
            # Private headless sockets are never in this regular-profile directory.
            paths = transport.session_paths(transport.runtime_dir(), browser)
            if len(paths) != 1:
                reason = "multiple-profiles" if paths else "not-connected"
                state = {"visible": False, "reason": reason}
                return
            path, = paths.values()
            original = path.lstat()
            while not stop.is_set() and os.path.samestat(original, path.lstat()):
                try:
                    reply = send(path, {"op": "groupStart", "task": task, "origin": origin})
                except (ValueError, OSError) as error:
                    if str(error) == BUSY:
                        if not may_have_marker:
                            state = {"visible": False, "reason": "profile-busy"}
                        stop.wait(RETRY_SECONDS)
                        continue
                    # A reply can be lost after the marker was created.
                    may_have_marker = True
                    raise
                if isinstance(reply, dict) and reply.get("visible") is True:
                    may_have_marker = True
                    state = {"visible": True}
                else:
                    reason = reply.get("reason") if isinstance(reply, dict) else None
                    state = {"visible": False, "reason": reason if reason in (
                        "no-window", "status-closed") else "group-unavailable"}
                    break
                first_reply.set()
                # Reuse the task ID to renew the extension's lease, including while idle.
                # A crashed CLI stops renewing and the extension removes its stale marker.
                stop.wait(RENEW_SECONDS)
        except (ValueError, OSError):
            state = {"visible": False, "reason": "extension-unavailable"}
        finally:
            first_reply.set()
            if may_have_marker:
                deadline = time.monotonic() + .4
                with contextlib.suppress(ValueError, OSError):
                    while os.path.samestat(original, path.lstat()):
                        try:
                            send(path, {"op": "groupEnd", "task": task})
                            break
                        except ValueError as error:
                            if str(error) != BUSY or time.monotonic() >= deadline:
                                break
                            time.sleep(min(RETRY_SECONDS, max(0, deadline - time.monotonic())))

    worker = threading.Thread(target=update, name="mouse-use-tab-group", daemon=True)
    worker.start()
    try:
        # A stalled or occupied personal browser must never stall the headless task.
        first_reply.wait(.4)
        yield state
    finally:
        stop.set()
        worker.join(timeout=.5)
