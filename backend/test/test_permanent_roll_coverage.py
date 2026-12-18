"""Exercise roll planning and guarded writes with synthetic DynamoDB responses."""
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import permanentRollBackfill as rolls


def student(person, institution="raaga", profile=None, **extra):
    return {"personId": person, "personTypes": ["student"], "institutionIds": [institution],
            "studentProfile": profile or {}, "version": 2, "displayName": person, **extra}


class PermanentRollCoverage(unittest.TestCase):
    def test_plan_preserves_origin_and_allocates_above_both_existing_and_counter(self):
        people = [
            student("p1", "raaga", {"rollNumber": "RS-042", "rollNumbers": {"raaga": "RS-042"}},
                    institutionIds=["raaga", "sruti"]),
            student("p2", "sruti", {"rollNumbers": {"sruti": "SR-008"}}),
            student("p3", "raaga"), student("p4", "sruti"),
            {"personId": "guardian", "personTypes": ["guardian"]},
        ]
        plan = rolls.choose_plan(people, {"raaga": 40, "sruti": 12})
        self.assertEqual(plan["problems"], [])
        by_id = {c["personId"]: c for c in plan["changes"]}
        self.assertEqual(by_id["p1"]["newRollNumbers"], {"raaga": "RS-042", "sruti": "RS-042"})
        self.assertEqual(by_id["p2"]["roll"], "SR-008")
        self.assertEqual(by_id["p3"]["roll"], "RS-043")
        self.assertEqual(by_id["p4"]["roll"], "SR-013")
        self.assertEqual(plan["counterFloor"], {"raaga": 43, "sruti": 13})
        self.assertEqual(rolls.origin_of({"sourceWebsiteRegistrationId": "SR-abc"}), "sruti")
        self.assertEqual(rolls.origin_of({"legacyPayload": {"createdIn": "raaga"}}), "raaga")

    def test_conflicts_and_unverifiable_origins_block_the_plan(self):
        people = [
            student("p1", "raaga", {"rollNumber": "RS-001"}),
            student("p2", "raaga", {"rollNumber": "RS-001"}),
            student("p3", "sruti", {"rollNumber": "RS-002"}),
            student("p4", institutionIds=["raaga", "sruti"]),
            student("p5", institutionIds=[]),
        ]
        plan = rolls.choose_plan(people, {"raaga": 0, "sruti": 0})
        self.assertTrue(any("DUPLICATE" in x for x in plan["problems"]))
        self.assertTrue(any("origin conflict" in x for x in plan["problems"]))
        self.assertTrue(any("Unknown originating" in x for x in plan["problems"]))
        with self.assertRaisesRegex(RuntimeError, "Invalid"):
            rolls.integer(True, "counter")
        frozen = Mock()
        frozen.get_function_concurrency.return_value = {"ReservedConcurrentExecutions": 0}
        rolls.verify_writers_frozen(frozen)
        frozen.get_function_concurrency.return_value = {}
        with self.assertRaisesRegex(RuntimeError, "freeze"):
            rolls.verify_writers_frozen(frozen)

    def test_transaction_checks_version_mapping_and_global_guard_before_writing(self):
        person = student("p1", "raaga")
        entry = rolls.choose_plan([person], {"raaga": 0, "sruti": 0})["changes"][0]
        table, client = Mock(), Mock()
        table.get_item.return_value = {"Item": person}
        rolls.transaction(client, table, entry, {})
        actions = client.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(len(actions), 3)
        self.assertIn("ConditionExpression", actions[0]["Update"])
        self.assertEqual(actions[2]["Put"]["Item"]["counterId"]["S"], "ROLL_GLOBAL#RS-001")
        client.reset_mock()
        with self.assertRaisesRegex(RuntimeError, "different person"):
            rolls.transaction(client, table, entry, {"ROLL_GLOBAL#RS-001": "other"})
        table.get_item.return_value = {"Item": {**person, "version": 3}}
        with self.assertRaisesRegex(RuntimeError, "Stale person"):
            rolls.transaction(client, table, entry, {})
        client.transact_write_items.assert_not_called()

    def test_cli_preview_and_guarded_apply_use_only_mocked_aws(self):
        person = student("p1", "raaga")
        db, table, sts, lambda_client, dynamo = Mock(), Mock(), Mock(), Mock(), Mock()
        db.Table.return_value = table
        table.scan.return_value = {"Items": [person]}
        table.get_item.side_effect = lambda Key, **kw: {"Item": person} if "personId" in Key else {}
        sts.get_caller_identity.return_value = {"Account": rolls.ACCOUNT}
        lambda_client.get_function_concurrency.return_value = {"ReservedConcurrentExecutions": 0}
        clients = {"sts": sts, "lambda": lambda_client, "dynamodb": dynamo}
        with tempfile.TemporaryDirectory() as temp, patch.object(rolls.boto3, "resource", return_value=db), \
             patch.object(rolls.boto3, "client", side_effect=lambda name, **kw: clients[name]), \
             contextlib.redirect_stdout(io.StringIO()):
            plan = Path(temp) / "plan.json"
            with patch.object(sys, "argv", ["roll", "--plan", str(plan)]):
                rolls.main()
            self.assertEqual(len(json.loads(plan.read_text())["changes"]), 1)
            dynamo.transact_write_items.assert_not_called()
            with patch.object(sys, "argv", ["roll", "--apply", "--plan", str(plan)]):
                with self.assertRaisesRegex(RuntimeError, "confirmation"):
                    rolls.main()
            with patch.object(sys, "argv", ["roll", "--apply", "--confirm", "APPLY-SADHANA-PERMANENT-ROLLS", "--plan", str(plan)]):
                rolls.main()
            dynamo.update_item.assert_called_once()
            dynamo.transact_write_items.assert_called_once()


if __name__ == "__main__":
    unittest.main()
