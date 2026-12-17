"""Exercise release helpers with synthetic inputs and no AWS or network access."""
import base64
import contextlib
import importlib.util
import io
import json
import pathlib
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
from unittest.mock import patch

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / "scripts"


def load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


acceptance = load("finalAcceptance")
closeout = load("closeout")


class AcceptanceChecks(unittest.TestCase):
    def test_configuration_requires_correct_account_and_safety_flags(self):
        flags = {
            "M9_STRICT_DATA_FENCE": "enabled",
            "M9_VERIFIED_IDENTITY_LINK_WRITES": "disabled",
            "SADHANA_PARENT_PROVISIONING_ENABLED": "false",
            "M9_HOMEWORK_MEDIA": "enabled",
            "M9_HOMEWORK_WRITES": "enabled",
        }
        def aws(*args):
            if args[0] == "sts":
                return {"Account": acceptance.ACCOUNT}
            return {"State": "Active", "LastUpdateStatus": "Successful",
                    "CodeSha256": acceptance.EXPECTED_HASH, "Environment": {"Variables": flags}}
        with patch.object(acceptance, "aws", side_effect=aws):
            self.assertTrue(acceptance.configuration()["ready"])
            flags["M9_VERIFIED_IDENTITY_LINK_WRITES"] = "enabled"
            self.assertFalse(acceptance.configuration()["ready"])
        with patch.object(acceptance, "aws", return_value={"Account": "wrong"}):
            with self.assertRaisesRegex(acceptance.Stopped, "Incorrect AWS account"):
                acceptance.configuration()

    def test_only_fresh_matching_access_tokens_are_accepted(self):
        claims = {"iss": acceptance.ISS, "client_id": acceptance.CLIENT,
                  "token_use": "access", "exp": time.time() + 3600, "sub": acceptance.PARENT}
        def token(payload):
            encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
            return "header." + encoded + ".signature"
        valid = token(claims)
        self.assertEqual(acceptance.decode_token("Bearer " + valid), valid)
        for field, value in (("iss", "other"), ("client_id", "other"), ("token_use", "id"),
                             ("exp", 0), ("sub", "other")):
            with self.subTest(field=field), self.assertRaises(acceptance.Stopped):
                acceptance.decode_token(token({**claims, field: value}))
        with self.assertRaises(acceptance.Stopped):
            acceptance.decode_token("invalid")

    def test_http_helper_returns_rejection_status_without_exposing_response(self):
        failure = urllib.error.HTTPError("https://example.test", 403, "Forbidden", {}, io.BytesIO(b"private"))
        with patch.object(acceptance.urllib.request, "urlopen", side_effect=failure) as request:
            self.assertEqual(acceptance.req("POST", "/test", "test-token", {"size": 0}), 403)
        sent = request.call_args.args[0]
        self.assertEqual(sent.get_method(), "POST")
        self.assertEqual(json.loads(sent.data), {"size": 0})
        self.assertEqual(sent.get_header("Authorization"), "Bearer test-token")

    def test_aws_failures_stop_and_valid_json_is_decoded(self):
        with patch.object(acceptance.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "", "denied")):
            with self.assertRaisesRegex(acceptance.Stopped, "failed"):
                acceptance.aws("sts", "get-caller-identity")
        with patch.object(acceptance.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "bad", "")):
            with self.assertRaisesRegex(acceptance.Stopped, "invalid JSON"):
                acceptance.aws("sts", "get-caller-identity")
        with patch.object(acceptance.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, '{"Account":"test"}', "")):
            self.assertEqual(acceptance.aws("sts", "get-caller-identity")["Account"], "test")


class CloseoutChecks(unittest.TestCase):
    def test_readiness_keeps_unverified_release_blockers(self):
        source = dict.fromkeys(("srutiImportBlocked", "srutiSyncBlocked", "raagaOnlyGateway"), False)
        checks = {"accountCorrect": True, "isolatedLambdaActive": True, "strictFence": True,
                  "identityLinkWritesDisabled": True}
        report = closeout.evaluate(source, checks)
        self.assertFalse(report["productionCutoverReady"])
        self.assertIn("ROLLBACK_REHEARSAL", report["blockers"])
        self.assertNotIn("ISOLATED_AWS_SAFETY", report["blockers"])
        checks["strictFence"] = False
        source["srutiImportBlocked"] = True
        report = closeout.evaluate(source, checks)
        self.assertIn("ISOLATED_AWS_SAFETY", report["blockers"])
        self.assertIn("SRUTI_INTAKE_CONTRACT_AND_IMPORT", report["blockers"])

    def test_report_does_not_overwrite_existing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "report.json"
            args = ["closeout", "--report", str(path)]
            with patch.object(sys, "argv", args), contextlib.redirect_stdout(io.StringIO()), patch.object(closeout, "aws", side_effect=AssertionError("No AWS requested")):
                closeout.main()
                self.assertTrue(json.loads(path.read_text())["readOnly"])
                with self.assertRaises(FileExistsError):
                    closeout.main()


if __name__ == "__main__":
    unittest.main()
