"""Exercise migration checks against synthetic DynamoDB responses only."""
import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import finalTableParity as parity
import finalTableCatchup as catchup


class FakeTables:
    def __init__(self):
        self.rows = {}
        self.writes = []
        self.account = parity.EXPECTED_ACCOUNT
        self.unprotected = set()
        self.origin_mismatch = set()
        self.schema_mismatch = set()
        self.scan_pages = False
        for entity in parity.ENTITIES:
            source = f"sadhana-dev-m9-{entity}"
            target = f"sadhana-dev-{'audit-records' if entity == 'audit' else entity}"
            key = "auditId" if entity == "audit" else "id"
            row = {key: {"S": f"{entity}-1"}, "value": {"S": "original"}}
            if entity == "audit":
                row["institutionId"] = {"S": "sruti"}
            self.rows[source] = [row.copy()]
            self.rows[target] = [row.copy()]
        self.rows["sadhana-dev-main"] = []
        self.rows["sadhana-dev-audit"] = []

    def aws(self, *args):
        if args[:2] == ("sts", "get-caller-identity"):
            return {"Account": self.account}
        table = args[args.index("--table-name") + 1]
        operation = args[1]
        if operation == "describe-table":
            key = "auditId" if "audit" in table else "id"
            source = table.replace("sadhana-dev-", "sadhana-dev-m9-", 1).replace("audit-records", "audit")
            desc = {"TableArn": "arn:" + table, "TableStatus": "ACTIVE",
                    "DeletionProtectionEnabled": table not in self.unprotected,
                    "KeySchema": [{"AttributeName": key, "KeyType": "HASH"}],
                    "AttributeDefinitions": [{"AttributeName": key, "AttributeType": "S"}]}
            if "-m9-" not in table:
                desc["RestoreSummary"] = {"SourceTableArn": "arn:" + (source if table not in self.origin_mismatch else "other")}
            if table in self.schema_mismatch:
                desc["AttributeDefinitions"] = []
            return {"Table": desc}
        if operation == "describe-continuous-backups":
            status = "DISABLED" if table in self.unprotected else "ENABLED"
            return {"ContinuousBackupsDescription": {"PointInTimeRecoveryDescription": {"PointInTimeRecoveryStatus": status}}}
        if operation == "scan":
            rows = self.rows.get(table, [])
            if self.scan_pages and len(rows) > 1:
                if "--exclusive-start-key" in args:
                    return {"Items": rows[1:]}
                return {"Items": rows[:1], "LastEvaluatedKey": {"id": {"S": "cursor"}}}
            return {"Items": rows}
        if operation == "query":
            inst = json.loads(args[args.index("--expression-attribute-values") + 1])[":institution"]["S"]
            return {"Items": [r for r in self.rows[table] if r.get("institutionId", {}).get("S") == inst]}
        if operation == "put-item":
            row = json.loads(args[args.index("--item") + 1])
            self.writes.append((table, row, args))
            key = "auditId" if "auditId" in row else "id"
            existing = self.rows[table]
            existing[:] = [r for r in existing if r[key] != row[key]] + [row]
            return {}
        raise AssertionError(args)


class MigrationWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeTables()
        self.aws = patch.object(parity, "aws", side_effect=self.fake.aws)
        self.aws.start()
        self.addCleanup(self.aws.stop)

    def run_main(self, fn, *args):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            result = fn(*args)
        return result, output.getvalue()

    def test_read_only_full_parity_checks_schemas_protection_and_audit_index(self):
        self.fake.scan_pages = True
        self.fake.rows["sadhana-dev-m9-people"].append({"id": {"S": "second"}})
        self.fake.rows["sadhana-dev-people"].append({"id": {"S": "second"}})
        status, output = self.run_main(parity.main)
        self.assertEqual(status, 0)
        self.assertIn("18/18", output)
        self.assertIn("AUDIT INSTITUTION INDEX: PASS", output)
        self.assertEqual(self.fake.writes, [])
        self.fake.unprotected.add("sadhana-dev-people")
        self.fake.origin_mismatch.add("sadhana-dev-classes")
        self.fake.schema_mismatch.add("sadhana-dev-venues")
        status, output = self.run_main(parity.main)
        self.assertEqual(status, 2)
        self.assertIn("BLOCKER", output)
        self.assertIn("REVIEW REQUIRED", output)

    def test_unknown_account_is_rejected_before_any_scan(self):
        self.fake.account = "unexpected"
        for fn, args in ((parity.main, ()), (catchup.main, ([],))):
            with self.assertRaisesRegex(RuntimeError, "account"):
                fn(*args)
        self.assertEqual(self.fake.writes, [])

    def test_catchup_dry_run_then_confirmed_conditional_writes_and_recheck(self):
        self.fake.rows["sadhana-dev-people"] = [{"id": {"S": "people-1"}, "value": {"S": "old"}}]
        self.fake.rows["sadhana-dev-m9-people"].append({"id": {"S": "new"}, "value": {"S": "new"}})
        status, output = self.run_main(catchup.main, [])
        self.assertEqual(status, 0)
        self.assertIn("missing=1 changed=1", output)
        self.assertEqual(self.fake.writes, [])
        status, output = self.run_main(catchup.main, ["--apply", "--confirm-write-freeze", catchup.CONFIRM_TEXT])
        self.assertEqual(status, 0)
        self.assertIn("DATA PASS", output)
        self.assertEqual(len(self.fake.writes), 2)
        self.assertTrue(all(table == "sadhana-dev-people" for table, _, _ in self.fake.writes))
        self.assertTrue(all("--condition-expression" in args for _, _, args in self.fake.writes))
        self.assertIn("--expression-attribute-values", self.fake.writes[1][2])

    def test_target_only_or_unprotected_tables_abort_before_any_write(self):
        self.fake.rows["sadhana-dev-people"].append({"id": {"S": "extra"}})
        with self.assertRaisesRegex(RuntimeError, "target-only"):
            self.run_main(catchup.main, ["--apply", "--confirm-write-freeze", catchup.CONFIRM_TEXT])
        self.fake.rows["sadhana-dev-people"].pop()
        self.fake.unprotected.add("sadhana-dev-venues")
        with self.assertRaisesRegex(RuntimeError, "protection"):
            self.run_main(catchup.main, ["--apply", "--confirm-write-freeze", catchup.CONFIRM_TEXT])
        self.assertEqual(self.fake.writes, [])

    def test_duplicate_keys_and_conflicting_audit_sources_are_blocked(self):
        with self.assertRaisesRegex(RuntimeError, "duplicate"):
            catchup.index_records([{"id": {"S": "x"}}, {"id": {"S": "x"}}], "id")
        self.fake.rows["sadhana-dev-main"] = [{"PK": {"S": "AUDIT#raaga"}, "SK": {"S": "x"}, "at": {"S": "one"}}]
        self.fake.rows["sadhana-dev-audit"] = [{"PK": {"S": "AUDIT#raaga"}, "SK": {"S": "x"}, "at": {"S": "two"}}]
        with self.assertRaisesRegex(RuntimeError, "disagree"):
            parity.expected_audit_records()


if __name__ == "__main__":
    unittest.main()
