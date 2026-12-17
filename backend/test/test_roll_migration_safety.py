"""Exercise migration guards with in-memory mocks only."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location(
    "roll_safety", Path(__file__).resolve().parents[1] / "scripts/permanentRollBackfill.py"
)
roll = importlib.util.module_from_spec(spec)
spec.loader.exec_module(roll)


class RollMigrationSafetyTests(unittest.TestCase):
    def setUp(self):
        self.entry = {
            "personId": "person-1", "roll": "RS-003", "version": 2, "origin": "raaga",
            "membership": ["raaga", "sruti"], "oldRollNumber": None,
            "oldRollNumbers": {"raaga": "001-001"},
            "newRollNumbers": {"raaga": "RS-003", "sruti": "RS-003"},
        }
        self.person = {
            "version": 2, "institutionIds": ["raaga", "sruti"],
            "studentProfile": {"rollNumbers": {"raaga": "001-001"}},
        }
        self.table = Mock()
        self.table.get_item.return_value = {"Item": self.person}
        self.client = Mock()

    def test_transaction_preserves_legacy_and_writes_guard_and_audit(self):
        roll.transaction(self.client, self.table, self.entry, {})
        actions = self.client.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(len(actions), 3)
        profile = actions[0]["Update"]["ExpressionAttributeValues"][":profile"]["M"]
        self.assertEqual(profile["rollNumber"]["S"], "RS-003")
        self.assertEqual(profile["legacyRollNumbers"]["M"]["raaga"]["S"], "001-001")
        self.assertIn("ConditionExpression", actions[0]["Update"])
        self.assertEqual(actions[2]["Put"]["Item"]["counterId"]["S"], "ROLL_GLOBAL#RS-003")

    def test_matching_guard_is_reused_and_foreign_guard_blocks(self):
        key = "ROLL_GLOBAL#RS-003"
        roll.transaction(self.client, self.table, self.entry, {key: "person-1"})
        self.assertEqual(len(self.client.transact_write_items.call_args.kwargs["TransactItems"]), 2)
        self.client.reset_mock()
        with self.assertRaisesRegex(RuntimeError, "different person"):
            roll.transaction(self.client, self.table, self.entry, {key: "other"})
        self.client.transact_write_items.assert_not_called()

    def test_stale_version_membership_or_roll_cannot_write(self):
        for change, message in [
            ({"version": 3}, "Stale person"),
            ({"institutionIds": ["raaga"]}, "memberships changed"),
            ({"studentProfile": {"rollNumber": "RS-002"}}, "Stale roll mapping"),
        ]:
            self.table.get_item.return_value = {"Item": {**self.person, **change}}
            with self.assertRaisesRegex(RuntimeError, message):
                roll.transaction(self.client, self.table, self.entry, {})
        self.client.transact_write_items.assert_not_called()

    def test_writers_must_all_be_frozen(self):
        lambdas = Mock()
        lambdas.get_function_concurrency.return_value = {"ReservedConcurrentExecutions": 0}
        roll.verify_writers_frozen(lambdas)
        lambdas.get_function_concurrency.assert_called_once_with(FunctionName="dev-sadhana-api")
        for concurrency in [{}, {"ReservedConcurrentExecutions": 1}]:
            lambdas.get_function_concurrency.return_value = concurrency
            with self.assertRaisesRegex(RuntimeError, "maintenance freeze"):
                roll.verify_writers_frozen(lambdas)
        lambdas.get_function_concurrency.side_effect = RuntimeError("function unavailable")
        with self.assertRaisesRegex(RuntimeError, "function unavailable"):
            roll.verify_writers_frozen(lambdas)

    def test_transaction_uses_canonical_dev_tables(self):
        roll.transaction(self.client, self.table, self.entry, {})
        actions = self.client.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(actions[0]["Update"]["TableName"], "dev-sadhana-people")
        self.assertEqual(actions[1]["Put"]["TableName"], "dev-sadhana-audit-records")
        self.assertEqual(actions[2]["Put"]["TableName"], "dev-sadhana-counters")

    def test_scan_paginates_and_origin_does_not_guess(self):
        table = Mock()
        table.scan.side_effect = [
            {"Items": [{"personId": "a"}], "LastEvaluatedKey": {"personId": "a"}},
            {"Items": [{"personId": "b"}]},
        ]
        self.assertEqual(len(roll.scan(table)), 2)
        self.assertEqual(table.scan.call_args.kwargs["ExclusiveStartKey"], {"personId": "a"})
        self.assertIsNone(roll.origin_of({"institutionIds": ["raaga", "sruti"]}))
        self.assertEqual(roll.origin_of({"sourceWebsiteRegistrationId": "SR-123"}), "sruti")


if __name__ == "__main__":
    unittest.main()
