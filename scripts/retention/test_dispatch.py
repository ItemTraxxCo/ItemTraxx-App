import datetime as dt
import unittest
from unittest.mock import patch

import dispatch


def run_at(stamp, **kwargs):
    return dict({"created_at": stamp, "event": "schedule", "head_branch": "main",
                 "head_repository": {"full_name": dispatch.REPO}}, **kwargs)


class DispatchTests(unittest.TestCase):
    def test_slots(self):
        now = dt.datetime(2027, 1, 2, 0, 26, tzinfo=dt.timezone.utc)
        self.assertTrue(dispatch.covered([], now.replace(minute=25, second=59)))
        self.assertFalse(dispatch.covered([], now))
        self.assertFalse(dispatch.covered([run_at("2027-01-02T00:20:59Z")], now))
        self.assertTrue(dispatch.covered([run_at("2027-01-02T00:21:00Z")], now))
        self.assertTrue(dispatch.covered([run_at("2027-01-01T23:26:00Z", event="workflow_dispatch")],
                                         now.replace(minute=6)))
        for changes in [{"head_branch": "staging"}, {"head_repository": None}, {"event": "pull_request"}]:
            self.assertFalse(dispatch.covered([run_at("2027-01-02T00:22:00Z", **changes)], now))

    def setUp(self):
        self.install = {"id": 1, "account": {"login": "ItemTraxxCo"}, "repository_selection": "selected",
                        "app_slug": "itemtraxx-retention-timer", "suspended_at": None,
                        "permissions": {"actions": "write", "metadata": "read"}}
        self.repos = {"total_count": 1, "repositories": [{"full_name": dispatch.REPO}]}
        self.setup_calls = [self.install, {"token": "reader"}, self.repos, {"state": "active"},
                            {"total_count": 0, "workflow_runs": []}]

    @patch("dispatch.covered", return_value=False)
    @patch("dispatch.api")
    def test_dispatch_and_revoke_even_on_error(self, api, _):
        api.side_effect = self.setup_calls + [{"token": "writer"}, OSError(), {}, {}]
        with self.assertRaises(OSError):
            dispatch.check("app")
        calls = api.call_args_list
        self.assertEqual(calls[5].args[2], {"repositories": ["ItemTraxx-App"], "permissions": {"actions": "write"}})
        self.assertEqual(calls[6].args, (dispatch.WORKFLOW + "/dispatches", "writer", {"ref": "main"}))
        self.assertEqual([c.args[1] for c in calls if c.kwargs.get("method") == "DELETE"], ["writer", "reader"])

    @patch("dispatch.api")
    def test_scope_drift(self, api):
        self.repos["total_count"] = 2
        api.side_effect = self.setup_calls[:3] + [{}]
        with self.assertRaises(ValueError):
            dispatch.check("app")
        self.assertEqual(api.call_args.kwargs, {"method": "DELETE"})
        self.install["repository_selection"] = "all"
        api.side_effect = [self.install]
        with self.assertRaises(ValueError):
            dispatch.check("app")

    @patch("dispatch.api")
    def test_no_writer_on_probe_or_current_slot(self, api):
        for covered, probe in [(True, False), (False, True)]:
            api.side_effect = self.setup_calls + [{}]
            with patch("dispatch.covered", return_value=covered):
                dispatch.check("app", probe=probe)
            self.assertEqual(api.call_args.kwargs, {"method": "DELETE"})
            self.assertEqual(api.call_args_list[1].args[2], {"permissions": {"actions": "read"}})
            api.reset_mock()
