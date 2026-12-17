"""Offline tests for read-only deployment checks. No AWS or HTTP requests are made."""
import contextlib
import importlib.util
import io
import json
import pathlib
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))


def load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class OperationalChecks(unittest.TestCase):
    def test_media_preflight_requires_account_and_private_encrypted_bucket(self):
        module = load("mediaPreflight")
        flags = {
            "SADHANA_LEARNER_MEDIA_BUCKET": "test-bucket",
            "M9_STRICT_DATA_FENCE": "enabled",
            "M9_HOMEWORK_WRITES": "enabled",
            "M9_HOMEWORK_MEDIA": "enabled",
            "M9_VERIFIED_IDENTITY_LINK_WRITES": "disabled",
        }
        def aws(service, action, *args):
            if service == "sts":
                return {"Account": module.ACCOUNT}
            if service == "lambda":
                return {"State": "Active", "LastUpdateStatus": "Successful", "Environment": {"Variables": flags}}
            if action == "get-public-access-block":
                return {"PublicAccessBlockConfiguration": dict.fromkeys(("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"), True)}
            if action == "get-bucket-encryption":
                return {"ServerSideEncryptionConfiguration": {"Rules": [{}]}}
            if action == "get-bucket-cors":
                return {"CORSRules": [{"AllowedMethods": ["PUT"], "AllowedHeaders": ["Content-Type"]}]}
            raise AssertionError(action)
        with patch.object(module, "aws", side_effect=aws), contextlib.redirect_stdout(io.StringIO()) as output:
            module.main()
        self.assertTrue(json.loads(output.getvalue())["safeForMediaE2E"])
        with patch.object(module, "aws", return_value={"Account": "wrong"}):
            with self.assertRaisesRegex(RuntimeError, "Wrong AWS account"):
                module.main()
        def unsafe(service, action, *args):
            if action == "get-public-access-block":
                raise RuntimeError("Denied")
            return aws(service, action, *args)
        with patch.object(module, "aws", side_effect=unsafe), contextlib.redirect_stdout(io.StringIO()) as output:
            with self.assertRaises(SystemExit) as failure:
                module.main()
        self.assertEqual(failure.exception.code, 2)
        self.assertFalse(json.loads(output.getvalue())["checks"]["allPublicAccessBlocked"])

    def test_aws_errors_are_sanitized_and_empty_output_is_valid(self):
        module = load("mediaPreflight")
        with patch.object(module.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "", "failure")):
            with self.assertRaisesRegex(RuntimeError, "failed"):
                module.aws("sts", "get-caller-identity")
        with patch.object(module.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "", "")):
            self.assertEqual(module.aws("sts"), {})

    def test_enrolment_query_paginates_and_stops_at_limit(self):
        module = load("enrolmentPreview")
        with patch.object(module, "aws", side_effect=[
            {"Items": [{"id": "one"}], "LastEvaluatedKey": {"PK": {"S": "cursor"}}},
            {"Items": [{"id": "two"}]},
        ]) as aws:
            self.assertEqual(len(module.all_query("table", "index", "PK=:pk", {}, {})), 2)
            self.assertIn("--exclusive-start-key", aws.call_args.args)
        with patch.object(module, "aws", return_value={"Items": [{}] * 501}):
            with self.assertRaisesRegex(RuntimeError, "500"):
                module.all_query("table", "index", "PK=:pk", {}, {})
        with patch.object(module, "aws", return_value={"Account": "wrong"}):
            with self.assertRaisesRegex(RuntimeError, "Wrong AWS account"):
                module.main()
        self.assertIsNone(module.field({}, "name"))
        self.assertEqual(module.field({"name": {"S": "Class"}}, "name"), "Class")

    def test_iam_audit_rejects_drift_and_only_creates_new_reports(self):
        module = load("isolatedIamAudit")
        account = "627821644317"
        policy = module.build_policy(account)
        def aws(service, action, *args):
            if service == "sts":
                return {"Account": account}
            if service == "lambda":
                return {"Role": f"arn:aws:iam::{account}:role/sadhana-m9-isolated-e2e-role",
                        "Environment": {"Variables": {"M9_STRICT_DATA_FENCE": "enabled", "M9_VERIFIED_IDENTITY_LINK_WRITES": "disabled", "SADHANA_PARENT_PROVISIONING_ENABLED": "false"}}}
            return {"PolicyDocument": policy}
        with tempfile.TemporaryDirectory() as tmp:
            report = pathlib.Path(tmp) / "report.json"
            with patch.object(module, "aws", side_effect=aws), patch.object(sys, "argv", ["audit", "--report", str(report)]), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(module.main(), 0)
                self.assertTrue(json.loads(report.read_text())["safeToProceedWithReadOnlyChecks"])
                with self.assertRaises(FileExistsError):
                    module.main()
            policy["Statement"].append({"Sid": "extra", "Effect": "Allow", "Action": ["*"], "Resource": ["*"]})
            with patch.object(module, "aws", side_effect=aws), patch.object(sys, "argv", ["audit"]), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(module.main(), 2)

    def test_smoke_rejects_production_and_redacts_tokens(self):
        module = load("isolatedSmoke")
        with tempfile.TemporaryDirectory() as tmp:
            deployment, report = pathlib.Path(tmp) / "deployment.json", pathlib.Path(tmp) / "report.json"
            deployment.write_text(json.dumps({"apiBaseUrl": "https://example.test/prod/api"}))
            args = ["smoke", "--deployment", str(deployment), "--report", str(report)]
            with patch.object(sys, "argv", args), patch.object(module, "get") as get, contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    module.main()
                get.assert_not_called()
            deployment.write_text(json.dumps({"apiBaseUrl": "https://example.test/m9-test/api"}))
            def get(url, token):
                if token in ("raaga-secret", "sruti-secret"):
                    return (403 if "classes" in url else 200), ""
                return 403, ""
            with patch.object(sys, "argv", args), patch.object(module, "get", side_effect=get), patch.dict(module.os.environ, {"M9_RAAGA_ADMIN_TOKEN": "raaga-secret", "M9_SRUTI_ADMIN_TOKEN": "sruti-secret"}), contextlib.redirect_stdout(io.StringIO()):
                module.main()
            contents = report.read_text()
            self.assertNotIn("secret", contents)
            self.assertTrue(json.loads(contents)["crossInstitutionAuthVerified"])
            self.assertFalse(json.loads(contents)["cutoverApproved"])
