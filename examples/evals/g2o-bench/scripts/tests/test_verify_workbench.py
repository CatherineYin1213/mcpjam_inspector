"""End-state checks on synthetic snapshots, without connecting to a server."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from verify_workbench import verify


class VerifyWorkbench(unittest.TestCase):
    def setUp(self):
        self.row = dict(task_id="1", task_name="Update docs", list_name="Backlog",
                        assigned_to_email="aya.example@atlas.com", due_date=None, board="Design")
        self.fixture = {"tasks": [self.row]}
        self.truth = {"changed": {}, "created": [], "deleted": []}
        self.task = {"goal_id": "example", "ground_truth": self.truth}

    def check_snapshot(self, snapshot):
        return verify(self.task, self.fixture, snapshot)["pass"]

    def test_created_issue_must_match_all_fields(self):
        new = dict(self.row, task_id="NEW1", task_name="Add tests")
        self.truth["created"] = [new]
        actual = dict(new, task_id="server-id")
        del actual["assigned_to_email"]
        actual["owner"] = "owner:aya"
        snapshot = {"1": self.row, "new:2": actual}
        self.assertTrue(self.check_snapshot(snapshot))
        for field in ("task_name", "owner", "list_name", "due_date", "board"):
            with self.subTest(field=field):
                wrong = dict(actual, **{field: "wrong"})
                self.assertFalse(self.check_snapshot({"1": self.row, "new:2": wrong}))

    def test_unassigned_created_issue_is_a_mismatch(self):
        self.truth["created"] = [self.row]
        actual = dict(self.row, owner=None)
        del actual["assigned_to_email"]
        self.assertFalse(self.check_snapshot({"1": self.row, "new:2": actual}))

    def test_created_rows_form_a_multiset(self):
        other = dict(self.row, task_name="Add tests")
        self.truth["created"] = [self.row, other]
        self.assertTrue(self.check_snapshot({"1": self.row, "b": other, "a": self.row}))
        self.assertFalse(self.check_snapshot({"1": self.row, "b": other, "a": other}))

    def test_noop_rejects_collateral_edits(self):
        self.assertTrue(self.check_snapshot({"1": self.row}))
        self.assertFalse(self.check_snapshot({"1": dict(self.row, list_name="Done")}))
        self.assertFalse(self.check_snapshot({}))

    def test_matches_missing_from_the_loaded_fixture_cannot_pass(self):
        self.truth["changed"] = {"2": {"list_name": "Done"}}
        self.assertFalse(self.check_snapshot({"1": self.row}))
