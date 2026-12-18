"""Exercise operational runners offline with synthetic AWS and HTTP responses."""
import contextlib
import importlib.util
import io
import json
import pathlib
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


class DeploymentRunnerTests(unittest.TestCase):
    def test_preflight_checks_every_table_and_never_creates_resources(self):
        deploy = load("isolatedDeploy")
        with tempfile.TemporaryDirectory() as tmp:
            artifact = pathlib.Path(tmp) / "lambda.mjs"
            report = pathlib.Path(tmp) / "report.json"
            artifact.write_text("synthetic artifact")
            report.write_text('{"decision":{"infrastructurePreflightPassed":true}}')

            def aws(profile, service, action, *args):
                if service == "sts":
                    return {"Account": "627821644317"}
                if service == "lambda":
                    return {"Environment": {"Variables": {"SADHANA_TABLE_NAME": "legacy"}}}
                if service == "apigatewayv2":
                    return {"Items": [{"AuthorizerType": "JWT", "JwtConfiguration": {
                        "Audience": ["client"], "Issuer": "issuer"}}]}
                if service == "dynamodb":
                    return {"Table": {"TableStatus": "ACTIVE", "DeletionProtectionEnabled": True}}
                raise AssertionError(service)

            absent = subprocess.CompletedProcess([], 254, "", "ResourceNotFound")
            with patch.object(deploy, "aws", side_effect=aws) as reads, patch.object(
                deploy.subprocess, "run", return_value=absent
            ) as cli:
                result = deploy.preflight("test", artifact, report)
            self.assertEqual(result["account"], "627821644317")
            self.assertEqual(sum(c.args[1] == "dynamodb" for c in reads.call_args_list), len(deploy.TABLES))
            self.assertEqual(cli.call_count, 2)
            with patch.object(deploy, "aws", side_effect=aws), patch.object(
                deploy.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "{}", "")
            ):
                with self.assertRaisesRegex(RuntimeError, "already exists"):
                    deploy.preflight("test", artifact, report)
            report.write_text('{"decision":{}}')
            with patch.object(deploy, "aws", side_effect=AssertionError("unexpected AWS")):
                with self.assertRaisesRegex(RuntimeError, "preflight has not passed"):
                    deploy.preflight("test", artifact, report)

    def test_bridge_dry_run_and_fence_rejection(self):
        bridge = load("bridgeDeploy")
        config = {"FunctionName": bridge.LAMBDA,
                  "Role": f"arn:aws:iam::{bridge.ACCOUNT}:role/{bridge.ROLE}",
                  "Environment": {"Variables": {"M9_STRICT_DATA_FENCE": "enabled",
                      "M95_COMPAT_MODE": "off", "SADHANA_PARENT_PROVISIONING_ENABLED": "false"}}}
        with tempfile.TemporaryDirectory() as tmp:
            artifact = pathlib.Path(tmp) / "lambda.mjs"
            artifact.write_text("synthetic")
            args = ["bridge", "--artifact", str(artifact)]
            with patch.object(sys, "argv", args), patch.object(bridge, "aws", return_value=config) as aws, \
                 contextlib.redirect_stdout(io.StringIO()) as output:
                bridge.main()
            self.assertTrue(json.loads(output.getvalue())["dryRun"])
            self.assertEqual(aws.call_count, 1)
            config["Environment"]["Variables"]["M9_STRICT_DATA_FENCE"] = "disabled"
            with patch.object(sys, "argv", args), patch.object(bridge, "aws", return_value=config), \
                 contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                bridge.main()

    def test_bridge_exec_preserves_unrelated_environment(self):
        bridge = load("bridgeDeploy")
        config = {"FunctionName": bridge.LAMBDA,
                  "Role": f"arn:aws:iam::{bridge.ACCOUNT}:role/{bridge.ROLE}",
                  "Environment": {"Variables": {"M9_STRICT_DATA_FENCE": "enabled",
                      "M95_COMPAT_MODE": "off", "SADHANA_PARENT_PROVISIONING_ENABLED": "false",
                      "UNRELATED": "keep"}}}
        with tempfile.TemporaryDirectory() as tmp:
            artifact = pathlib.Path(tmp) / "lambda.mjs"
            artifact.write_text("synthetic")
            def aws(profile, *args):
                return config if args[:2] == ("lambda", "get-function-configuration") else {}
            with patch.object(sys, "argv", ["bridge", "--execute", "--artifact", str(artifact)]), \
                 patch.object(bridge, "aws", side_effect=aws) as calls, \
                 patch.object(bridge.subprocess, "run") as wait, contextlib.redirect_stdout(io.StringIO()):
                bridge.main()
            requests = [c.args[1:] for c in calls.call_args_list]
            update = next(r for r in requests if r[:2] == ("lambda", "update-function-configuration"))
            variables = json.loads(update[update.index("--environment") + 1])["Variables"]
            self.assertEqual(variables["UNRELATED"], "keep")
            self.assertEqual(variables["M95_WEBSITE_IMPORT_WRITES"], "disabled")
            self.assertEqual(wait.call_count, 2)
            self.assertTrue((artifact.parent / "m9-bridge-lambda.zip").is_file())


class GuardedRunnerTests(unittest.TestCase):
    def test_learning_workflow_uses_verified_roles_and_records(self):
        runner = load("learningE2E")
        safe = {"flags": {"M9_LEARNER_WRITES": "enabled", "M9_HOMEWORK_WRITES": "enabled"}}
        def request(method, path, token, expected, body=None):
            if path.startswith("/learner/") and path.split("?")[0].endswith("/dashboard"):
                return {"classes": [{"classId": runner.CLASS}]}
            if method == "POST" and path.startswith("/learner/"):
                return {"record": {"id": "practice-test"}}
            if method == "POST" and path.startswith("/homework/") and "/feedback/" not in path:
                return {"record": {"id": "homework-test"}}
            if method == "GET" and "/homework?" in path:
                return {"records": [{"id": "homework-test"}]}
            if method == "PUT":
                return {"record": {"version": 1}}
            if "/submissions/" in path:
                return {"records": [{"studentId": runner.STUDENTS["001-001"]}]}
            return {}
        with patch.object(runner, "preflight", return_value=safe), \
             patch.object(runner.subprocess, "check_output", side_effect=["a.b.c", "d.e.f"]), \
             patch.object(runner.subprocess, "run"), \
             patch.object(runner, "token_claims", side_effect=[
                 ("parent-token", {"sub": runner.PARENT}),
                 ("staff-token", {"sub": "teacher", "cognito:groups": ["raaga-admin"]})]), \
             patch("builtins.input", side_effect=["", "", "CREATE M91 TEXT E2E"]), \
             patch.object(runner, "require", side_effect=request) as calls, \
             contextlib.redirect_stdout(io.StringIO()) as output:
            runner.run(True)
        self.assertIn('"textWorkflowPassed": true', output.getvalue())
        self.assertTrue(any("/feedback/" in c.args[1] for c in calls.call_args_list))

    def test_media_workflow_with_mocked_upload_and_download(self):
        runner = load("mediaE2E")
        def request(method, path, token, status, body=None):
            if status in (400, 403):
                return {}
            if method == "POST" and path.startswith("/homework/"):
                return {"record": {"id": "HOMEWORK-test"}}
            if path.endswith("/evidence/start?institution=raaga"):
                return {"attachmentId": "MEDIA-test", "uploadUrl": "https://example.test/upload", "headers": {}}
            if "/evidence/finish" in path:
                return {"ready": True}
            if method == "PUT":
                return {"record": {"attachmentIds": ["MEDIA-test"], "version": 1}}
            if method == "GET" and "/evidence" in path:
                return {"records": [{"id": "MEDIA-test", "url": "https://example.test/download"}]}
            return {}
        response = unittest.mock.MagicMock()
        response.__enter__.return_value.status = 200
        with patch.object(runner, "preflight", return_value={"ready": True}), \
             patch.object(runner, "clipboard_token", side_effect=[
                 ("parent", {"sub": runner.PARENT}), ("staff", {"sub": "teacher"})]), \
             patch.object(runner, "check", side_effect=request), \
             patch.object(runner.urllib.request, "urlopen", return_value=response), \
             patch.object(runner, "download", return_value=runner.PNG), \
             patch("builtins.input", return_value="CREATE M91 MEDIA E2E"), \
             contextlib.redirect_stdout(io.StringIO()) as output:
            runner.run(True)
        self.assertIn('"mediaE2EPassed": true', output.getvalue())

    def test_runners_stop_before_writes_on_wrong_identity_or_confirmation(self):
        learning, media = load("learningE2E"), load("mediaE2E")
        safe = {"flags": {"M9_LEARNER_WRITES": "enabled", "M9_HOMEWORK_WRITES": "enabled"}}
        with patch.object(learning, "preflight", return_value=safe), \
             patch.object(learning.subprocess, "check_output", return_value="a.b.c"), \
             patch.object(learning.subprocess, "run"), \
             patch.object(learning, "token_claims", return_value=("token", {"sub": "wrong"})), \
             patch("builtins.input", return_value=""), patch.object(learning, "require") as requests, \
             contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(learning.Stop, "Parent identity mismatch"):
                learning.run(True)
            requests.assert_not_called()
        with patch.object(media, "preflight", return_value={"ready": True}), \
             patch.object(media, "clipboard_token", side_effect=[
                 ("parent", {"sub": media.PARENT}), ("staff", {"sub": "teacher"})]), \
             patch.object(media, "check") as requests, patch("builtins.input", return_value="cancel"), \
             contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(media.Halt, "Cancelled"):
                media.run(True)
            self.assertTrue(all(c.args[0] == "GET" for c in requests.call_args_list))


if __name__ == "__main__":
    unittest.main()
