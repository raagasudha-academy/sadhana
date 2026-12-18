"""Exercise guarded test runners with synthetic tokens and mocked I/O."""
import base64
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))


def load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def token(module, sub, groups=()):
    payload = {"iss": module.POOL, "client_id": module.CLIENT, "token_use": "access",
               "exp": 4102444800, "sub": sub, "cognito:groups": list(groups)}
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    return "header." + encoded + ".signature"


class GuardedLearningRunnerTests(unittest.TestCase):
    def setUp(self):
        self.m = load("learningE2E")

    def config(self, **overrides):
        flags = {"M9_STRICT_DATA_FENCE": "enabled", "M9_VERIFIED_IDENTITY_LINK_WRITES": "disabled",
                 "SADHANA_PARENT_PROVISIONING_ENABLED": "false", "M9_LEARNER_WRITES": "enabled",
                 "M9_HOMEWORK_WRITES": "enabled"}
        flags.update(overrides)
        return {"State": "Active", "LastUpdateStatus": "Successful", "FunctionName": self.m.LAMBDA,
                "Environment": {"Variables": flags}}

    def test_dry_run_only_reads_configuration_and_rejects_wrong_account(self):
        with patch.object(self.m, "aws", side_effect=[{"Account": self.m.ACCOUNT}, self.config()]), \
             patch.object(self.m, "fetch", side_effect=AssertionError("HTTP forbidden")), \
             contextlib.redirect_stdout(io.StringIO()):
            self.m.run(False)
        with patch.object(self.m, "aws", return_value={"Account": "other"}):
            with self.assertRaisesRegex(self.m.Stop, "Wrong AWS account"):
                self.m.preflight()
        with patch.object(self.m, "aws", side_effect=[{"Account": self.m.ACCOUNT}, self.config(M9_STRICT_DATA_FENCE="disabled")]):
            with self.assertRaisesRegex(self.m.Stop, "guards"):
                self.m.preflight()

    def test_apply_stops_before_tokens_if_write_flags_disabled(self):
        with patch.object(self.m, "preflight", return_value={"flags": {"M9_LEARNER_WRITES": "disabled"}}), \
             patch("builtins.input", side_effect=AssertionError("no prompt")), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(self.m.Stop, "not enabled"):
                self.m.run(True)

    def test_complete_text_workflow_uses_only_mocked_isolated_api(self):
        calls = []
        parent = token(self.m, self.m.PARENT)
        staff = token(self.m, "staff-sub", ["raagasudha-admin"])
        def fetch(method, path, auth, body=None):
            calls.append((method, path, auth, body))
            if path.endswith("/dashboard?institution=raaga"):
                return 200, {"classes": [{"classId": self.m.CLASS}]}
            if method == "GET" and "/homework/" in path and "/submissions/" not in path:
                return 200, {}
            if method == "GET" and "/homework?" in path:
                return 200, {"records": [{"id": "hw"}]}
            if method == "POST" and "/homework/" + self.m.CLASS + "?" in path:
                return 201, {"record": {"id": "hw"}}
            if method == "POST" and "/practice?" in path:
                return 201, {"record": {"id": "practice"}}
            if method == "GET" and "/submissions/" in path:
                return 200, {"records": [{"studentId": self.m.STUDENTS["001-001"]}]}
            if method == "PUT":
                return 200, {"record": {"version": 1}}
            if method == "POST" and "/feedback/" in path:
                return 200, {}
            raise AssertionError((method, path))
        with patch.object(self.m, "preflight", return_value={"flags": {"M9_LEARNER_WRITES": "enabled", "M9_HOMEWORK_WRITES": "enabled"}}), \
             patch.object(self.m, "fetch", side_effect=fetch), \
             patch.object(self.m.subprocess, "check_output", side_effect=[parent, staff]), \
             patch.object(self.m.subprocess, "run") as copy, \
             patch("builtins.input", side_effect=["", "", "CREATE M91 TEXT E2E"]), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            self.m.run(True)
        self.assertIn('"textWorkflowPassed": true', out.getvalue())
        self.assertNotIn(parent, out.getvalue())
        self.assertEqual([c[0] for c in calls], ["GET", "GET", "GET", "POST", "POST", "GET", "PUT", "GET", "POST"])
        self.assertEqual(copy.call_count, 2)
        self.assertTrue(all(c[2] in (parent, staff) for c in calls))

    def test_token_and_response_failures_do_not_expose_tokens(self):
        self.assertEqual(self.m.token_claims("Bearer " + token(self.m, "user"))[1]["sub"], "user")
        for bad in ("bad", "a.e30.b", token(self.m, "user").replace(".", "", 1)):
            with self.assertRaises(self.m.Stop):
                self.m.token_claims(bad)
        with patch.object(self.m, "fetch", return_value=(403, {"error": "denied"})), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(self.m.Stop, "403"):
                self.m.require("GET", "/test", "secret", 200)


class EnrolmentRunnerTests(unittest.TestCase):
    def setUp(self):
        self.m = load("middlesbroughEnrol")

    def test_live_validation_and_conditional_plan(self):
        def get(table, key, value):
            if table == "classes":
                return {"teacherPersonIds": [self.m.TEACHER_ID]}
            if table == "people":
                return {"status": "active", "institutionIds": ["raaga"], "personTypes": ["teacher" if value == self.m.TEACHER_ID else "student"]}
            return None
        with patch.object(self.m, "aws", return_value={"Account": self.m.ACCOUNT}), \
             patch.object(self.m, "get", side_effect=get), patch.object(self.m, "query_all", return_value=[]), \
             patch.object(self.m, "assess", return_value=[]):
            self.assertEqual(self.m.validate_live(), [])
        actions = self.m.plan_transactions("2027-01-05T12:00:00Z")
        self.assertTrue(all("ConditionExpression" in next(iter(a.values())) for a in actions))
        self.assertEqual(sum("Put" in a for a in actions), 4)
        self.assertEqual(self.m.enrolment_id("one"), self.m.enrolment_id("one"))

    def test_confirmation_and_recheck_prevent_unintended_writes(self):
        with patch.object(sys, "argv", ["enrol", "--apply"]), patch.object(self.m, "validate_live", side_effect=[[], ["changed"]]), \
             patch("builtins.input", return_value="ENROL BOTH M91"), \
             patch.object(self.m, "execute_transaction", side_effect=AssertionError("write forbidden")), \
             contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, "Pre-write gate changed"):
                self.m.main()
        with patch.object(sys, "argv", ["enrol", "--apply"]), patch.object(self.m, "validate_live", return_value=[]), \
             patch("builtins.input", return_value="no"), patch.object(self.m, "execute_transaction") as write, \
             contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, "Confirmation"):
                self.m.main()
            write.assert_not_called()

    def test_transaction_uses_private_temporary_file_and_cleans_up_on_failure(self):
        observed = []
        def run(args, **kwargs):
            path = Path(args[args.index("--cli-input-json") + 1].removeprefix("file://"))
            observed.append(path)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(path.read_text())["TransactItems"], [{"test": 1}])
            return subprocess.CompletedProcess(args, 1, "", "conditional conflict")
        with patch.object(self.m.subprocess, "run", side_effect=run):
            with self.assertRaisesRegex(RuntimeError, "Transaction rejected"):
                self.m.execute_transaction([{"test": 1}])
        self.assertFalse(observed[0].exists())


class ReadOnlyGateTests(unittest.TestCase):
    def test_complete_gate_and_blockers(self):
        m = load("middlesbroughGate")
        def get(table, key, value):
            if table == "classes":
                return {"institutionId": "raaga", "status": "active", "name": "Class", "teacherPersonIds": ["teacher"]}
            return {"status": "active", "institutionIds": ["raaga"], "personTypes": ["teacher" if value == "teacher" else "student"]}
        with patch.object(m, "aws", return_value={"Account": m.ACCOUNT}), patch.object(m, "get", side_effect=get), \
             patch.object(m, "query_all", return_value=[]), contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(m.run(), 0)
        self.assertTrue(json.loads(output.getvalue())["readyForExplicitEnrolmentReview"])
        self.assertIn("CLASS_NOT_FOUND", m.assess(None, [], {"1": None}, {"1": []}))
        with patch.object(m, "aws", return_value={"Account": "other"}):
            with self.assertRaisesRegex(RuntimeError, "Wrong AWS account"):
                m.run()

    def test_cli_empty_and_malformed_responses_are_distinguished(self):
        m = load("middlesbroughGate")
        for action, response, expected in [("get-item", "", {}), ("query", "", RuntimeError), ("query", "{", RuntimeError)]:
            with patch.object(m.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, response, "")):
                if expected is RuntimeError:
                    with self.assertRaises(RuntimeError):
                        m.aws("dynamodb", action)
                else:
                    self.assertEqual(m.aws("dynamodb", action), expected)


if __name__ == "__main__":
    unittest.main()
