"""Mirror a windowless task into one regular browser profile when it connects."""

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
DISCOVER_SECONDS = 2
BUSY = "browser is busy; this command was not sent"
RETRY_SECONDS = .25


@contextlib.contextmanager
def mirrored_group(browser, origin, send, *, live=False):
    """Yield the initial status, or a thread-safe status reader when live=True."""
    task = secrets.token_hex(16)
    stop = threading.Event()
    first_reply = threading.Event()
    state_lock = threading.Lock()
    state = {"visible": False, "reason": "pending"}

    def publish(reason=None):
        nonlocal state
        with state_lock:
            state = {"visible": True} if reason is None else {"visible": False, "reason": reason}

    def snapshot():
        with state_lock:
            return state.copy()

    def update():
        path = None
        original = None
        may_have_marker = False
        try:
            # Private headless sockets are never in this regular-profile directory.
            while not stop.is_set():
                paths = transport.session_paths(transport.runtime_dir(), browser)
                if len(paths) == 1:
                    break
                publish("multiple-profiles" if paths else "not-connected")
                first_reply.set()
                stop.wait(DISCOVER_SECONDS)
            else:
                return
            path, = paths.values()
            original = path.lstat()
            # Once chosen, this profile remains the only possible destination.
            while not stop.is_set():
                if not os.path.samestat(original, path.lstat()):
                    publish("extension-unavailable")
                    return
                try:
                    reply = send(path, {"op": "groupStart", "task": task, "origin": origin})
                except (ValueError, OSError) as error:
                    if str(error) == BUSY:
                        if not may_have_marker:
                            publish("profile-busy")
                        stop.wait(RETRY_SECONDS)
                        continue
                    # A reply can be lost after the marker was created.
                    may_have_marker = True
                    raise
                if isinstance(reply, dict) and reply.get("visible") is True:
                    may_have_marker = True
                    publish()
                else:
                    reason = reply.get("reason") if isinstance(reply, dict) else None
                    publish(reason if reason in ("no-window", "status-closed", "status-ungrouped")
                            else "group-unavailable")
                    if reason == "no-window" and not may_have_marker:
                        # The extension never creates a window. It can use one the
                        # user opens later, under the same pinned profile and task.
                        first_reply.set()
                        stop.wait(DISCOVER_SECONDS)
                        continue
                    break
                first_reply.set()
                # Reuse the task ID to renew the extension's lease, including while idle.
                # A crashed CLI stops renewing and the extension removes its stale marker.
                stop.wait(RENEW_SECONDS)
        except (ValueError, OSError):
            publish("extension-unavailable")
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
        yield snapshot if live else snapshot()
    finally:
        stop.set()
        worker.join(timeout=.5)
