"""Cover click and read-only conditional observations through the CLI parser."""

import contextlib
import io
import sys
import unittest
from unittest.mock import patch

from mouse_use import build_parser, make_command, parse_args


class ClickCommandTest(unittest.TestCase):
    def command(self, *options):
        argv = ["mouse_use.py", "click", "--tab", "8", "--origin", "https://example.com",
                "--document", "doc-1", "--role", "button", "--name", "筛选", "--scope", "订单", *options]
        with patch.object(sys, "argv", argv), contextlib.redirect_stderr(io.StringIO()):
            return make_command(parse_args())

    def test_wait_is_separate_from_click_target(self):
        ordinary = {"op": "click", "tab": 8, "origin": "https://example.com", "document": "doc-1",
                    "role": "button", "name": "筛选", "scope": "订单"}
        self.assertEqual(self.command(), ordinary)
        wait = self.command("--wait-role", "status", "--wait-name", "当前筛选",
                            "--wait-scope", "结果", "--wait-text", "待处理", "--wait-timeout-ms", "5000")
        self.assertEqual(wait, {**ordinary, "op": "clickAndWait", "waitFor": {
            "role": "status", "name": "当前筛选", "scope": "结果", "text": "待处理", "timeoutMs": 5000}})
        self.assertEqual(self.command("--wait-name", "待处理")["waitFor"], {"name": "待处理"})

    def test_empty_name_with_role_and_empty_expected_values_are_preserved(self):
        for option in ("text", "value"):
            with self.subTest(option=option):
                result = self.command("--wait-role", "textbox", "--wait-name", "", "--wait-" + option, "")
                self.assertEqual(result["waitFor"], {"role": "textbox", "name": "", option: ""})

    def test_role_of_action_scope_is_independent_of_the_observation_scope(self):
        action = self.command("--scope-role", "form", "--wait-role", "status", "--wait-scope-role", "region")
        self.assertEqual(action["scopeRole"], "form")
        self.assertEqual(action["waitFor"], {"role": "status", "scopeRole": "region"})
        with self.assertRaises(ValueError):
            self.command("--wait-scope-role", "form")

    def test_focus_and_row_filters_use_the_same_cli_and_client_arguments(self):
        base = ["--tab", "8", "--origin", "https://example.com", "--document", "doc-1"]
        for pinned in (False, True):
            parser = build_parser(pinned=pinned)
            result = make_command(parser.parse_args(["focus", *base, "--role", "combobox", "--name", "Cabin"]))
            self.assertEqual((result["op"], result["name"], result["document"]), ("focus", "Cabin", "doc-1"))
            read = make_command(parser.parse_args(["snapshot", *base, "--role", "button", "--row-text", "  Business\nClass "]))
            self.assertEqual(read["rowText"], "Business Class")
        result = self.command("--row-text", "Business", "--wait-role", "button", "--wait-row-text", "Economy")
        self.assertEqual(result["rowText"], "Business")
        self.assertEqual(result["waitFor"], {"role": "button", "rowText": "Economy"})
        for value in ("  ", "x" * 501):
            with self.assertRaises(ValueError):
                build_parser(pinned=True).parse_args(["click", *base, "--role", "button", "--row-text", value])

    def test_invalid_wait_conditions_fail_before_dispatch(self):
        for options in (("--wait-scope", "结果"), ("--wait-name", "  "), ("--wait-text", ""),
                        ("--wait-timeout-ms", "1"), ("--wait-role", "status", "--wait-timeout-ms", "0"),
                        ("--wait-role", "status", "--wait-timeout-ms", "5001"),
                        ("--wait-role", "status", "--wait-text", "A", "--wait-value", "B")):
            with self.subTest(options=options), self.assertRaises((SystemExit, ValueError)):
                self.command(*options)

    def test_standalone_wait_uses_the_same_condition_in_both_parsers(self):
        base = ["wait", "--tab", "8", "--origin", "https://example.com", "--document", "doc-1"]
        target = ["--role", "textbox", "--name", "", "--scope", "预订", "--scope-role", "form",
                  "--row-text", " Business  Class ", "--value", "", "--timeout-ms", "5000"]
        for pinned in (False, True):
            parser = build_parser(pinned=pinned)
            command = make_command(parser.parse_args([*base, *target]))
            self.assertEqual(command, {"op": "wait", "tab": 8, "origin": "https://example.com",
                                       "document": "doc-1", "waitFor": {"role": "textbox", "name": "",
                                       "scope": "预订", "scopeRole": "form", "rowText": "Business Class",
                                       "value": "", "timeoutMs": 5000}})
            ready = make_command(parser.parse_args([*base, "--name", "Ready"]))
            self.assertEqual(ready["waitFor"], {"name": "Ready"})

    def test_standalone_wait_rejects_invalid_conditions_before_dispatch(self):
        parser = build_parser(pinned=True)
        base = ["wait", "--tab", "8", "--origin", "https://example.com", "--document", "doc-1"]
        for options in ([], ["--name", "  "], ["--role", "status", "--timeout-ms", "0"],
                        ["--name", "Ready", "--timeout-ms", "5001"],
                        ["--role", "status", "--text", "A", "--value", "A"]):
            with self.subTest(options=options), self.assertRaises(ValueError):
                make_command(parser.parse_args([*base, *options]))
