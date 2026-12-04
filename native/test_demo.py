import unittest
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.request import urlopen

from demo import filter_orders, order_page


class DemoTests(unittest.TestCase):
    def test_loading_document_only_retries_the_initial_snapshot(self):
        target = {"tab": 1, "origin": "http://127.0.0.1"}
        initial = {"data": {"text": "全部"}}
        client = Mock()
        client.call.side_effect = [
            ValueError("网页尚未准备好。"),
            {"document": "page-1", "data": {"elements": [{"name": "筛选"}]}},
            initial, initial, {}, {}, {"data": {"text": "待处理"}}, initial,
        ]
        before, after = filter_orders(client, target)
        self.assertEqual(before, {"orders": "全部", "refunds": "全部"})
        self.assertEqual(after, {"orders": "待处理", "refunds": "全部"})
        operations = [call.args[0][0] for call in client.call.call_args_list]
        self.assertEqual(operations, ["snapshot", "snapshot", "read", "read", "click", "click", "read", "read"])

    def test_server_only_exposes_the_order_fixture(self):
        with order_page() as url:
            with urlopen(url, timeout=3) as response:
                self.assertIn("订单工作台", response.read().decode())
            origin = url.rsplit("/", 1)[0]
            for path in ("/", "/README.md"):
                with self.assertRaises(HTTPError) as error:
                    urlopen(origin + path, timeout=3)
                self.assertEqual(error.exception.code, 404)
                error.exception.close()

    def test_changed_refund_filter_fails_even_after_successful_clicks(self):
        target = {"tab": 1, "origin": "http://127.0.0.1"}
        initial = {"data": {"text": "全部"}}
        client = Mock()
        client.call.side_effect = [
            {"document": "page-1", "data": {"elements": [{"name": "筛选"}]}},
            initial, initial, {}, {},
            {"data": {"text": "待处理"}}, {"data": {"text": "已展开"}},
        ]
        with self.assertRaisesRegex(ValueError, "Unexpected order demo readback"):
            filter_orders(client, target)
