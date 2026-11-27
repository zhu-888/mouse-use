"""A Python application using Mouse Use directly. Stdio is the benchmark harness."""

import json
import re
import sys
from pathlib import Path
from time import perf_counter_ns

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from native.mouse_use import Client


def sort_flights(client, base, label, flight_names):
    started = perf_counter_ns()
    snapshot = client.call(["snapshot", *base, "--role", "button", "--name", label])
    read_end = perf_counter_ns()
    buttons = snapshot["data"]["elements"]
    if len(buttons) != 1 or buttons[0].get("name") != label:
        raise ValueError("Expected exactly one named sort button")
    click_start = perf_counter_ns()
    receipt = client.call(["click", *base, "--document", snapshot["document"], "--role", "button",
                           "--name", label, "--wait-role", "table", "--wait-name", "Flight list"])
    click_end = perf_counter_ns()
    # Same vocabulary as the fixture, supplied alphabetically without the row order.
    table = receipt["observed"]["text"]
    words = re.findall(r"[A-Za-z]+", table)
    ordered = [word for word in words if word in flight_names]
    return {"rows": ordered, "snapshotMs": (read_end - started) / 1e6,
            "clickAndReadMs": (click_end - click_start) / 1e6,
            "pythonTaskMs": (perf_counter_ns() - started) / 1e6}


def reply(payload):
    print(json.dumps(payload), flush=True)


if __name__ == "__main__":
    client = Client(browser=sys.argv[1], runtime_dir=sys.argv[2])
    reply({"ready": True, "session": client.session})
    for line in sys.stdin:
        try:
            [job] = json.loads(line)
            result = sort_flights(client, job["base"], job["label"], job["flightNames"])
            reply({"ok": True, "result": result})
        except (ValueError, KeyError, OSError) as error:
            reply({"ok": False, "error": str(error)})
