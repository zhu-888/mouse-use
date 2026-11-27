"""Bridge browser native messaging stdio to this user's private Unix socket."""

import argparse
import asyncio
import contextlib
import json
import os
import secrets
import sys
import time

from transport import BROWSERS, HEADER, REPLY_TIMEOUT, encode, payload_size, runtime_dir


async def receive(reader):
    size = payload_size(await reader.readexactly(HEADER.size))
    return json.loads(await reader.readexactly(size))


async def serve(browser, base):
    directory = runtime_dir(base, create=True)
    path = directory / f"{browser}-{secrets.token_hex(6)}.sock"
    incoming = asyncio.StreamReader()
    pipe, _ = await asyncio.get_running_loop().connect_read_pipe(
        lambda: asyncio.StreamReaderProtocol(incoming), sys.stdin.buffer
    )
    pending = {}
    clients = set()
    operation = asyncio.Lock()
    disconnected = False

    async def relay(reader, writer):
        task = asyncio.current_task()
        clients.add(task)
        request_id = secrets.token_hex(16)
        response = None
        try:
            command = await asyncio.wait_for(receive(reader), timeout=3)
            if not isinstance(command, dict) or not isinstance(command.get("op"), str):
                raise ValueError("expected a command object with an op")
            # Don't queue a mutation for later execution after its caller may have timed out.
            if operation.locked():
                raise ValueError("browser is busy; this command was not sent")
            async with operation:
                if disconnected:
                    raise ValueError("browser disconnected before this command was sent")
                packet = encode({"id": request_id, "command": command,
                                 "deadline": round((time.time() + REPLY_TIMEOUT - 1) * 1000)})
                reply = asyncio.get_running_loop().create_future()
                pending[request_id] = reply
                try:
                    sys.stdout.buffer.write(packet)
                    sys.stdout.buffer.flush()
                    message = await asyncio.wait_for(reply, timeout=REPLY_TIMEOUT)
                except (TimeoutError, BrokenPipeError, ConnectionError):
                    raise ValueError("no browser reply; outcome unknown, inspect the page before retrying")
                finally:
                    pending.pop(request_id, None)
            if message.get("ok") is True and "result" in message:
                response = {"ok": True, "result": message["result"]}
            else:
                response = {"ok": False, "error": message.get("error", "invalid browser reply")}
        except asyncio.IncompleteReadError:
            # Discovery connects then closes without sending a command.
            return
        except (ValueError, OSError, TimeoutError) as exc:
            response = {"ok": False, "error": str(exc) or "client request timed out"}
        finally:
            if response is not None:
                with contextlib.suppress(OSError, ValueError):
                    writer.write(encode(response))
                    await writer.drain()
            writer.close()
            with contextlib.suppress(OSError):
                await writer.wait_closed()
            clients.discard(task)

    try:
        server = await asyncio.start_unix_server(relay, path=str(path))
        os.chmod(path, 0o600)
        async with server:
            try:
                while True:
                    message = await receive(incoming)
                    if isinstance(message, dict) and isinstance(message.get("id"), str):
                        waiter = pending.get(message["id"])
                        if waiter and not waiter.done():
                            waiter.set_result(message)
            except asyncio.IncompleteReadError:
                pass  # Closing the extension port ends this host.
            finally:
                disconnected = True
                server.close()
                for waiter in pending.values():
                    if not waiter.done():
                        waiter.set_exception(ConnectionError("browser closed"))
                if clients:
                    await asyncio.gather(*tuple(clients), return_exceptions=True)
    finally:
        pipe.close()
        path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=BROWSERS, required=True)
    parser.add_argument("--runtime-dir")
    # Chrome may append the extension origin and platform-specific flags.
    args, _ = parser.parse_known_args()
    os.umask(0o077)
    try:
        asyncio.run(serve(args.browser, args.runtime_dir))
    except (OSError, ValueError) as exc:
        print(f"mouse-use native host: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
