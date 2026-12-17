"""Offline coverage for the guarded media integration runner."""
import base64
import contextlib
import datetime as dt
import importlib.util
import io
import json
import pathlib
import subprocess
import unittest
import urllib.error
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "mediaE2E", pathlib.Path(__file__).resolve().parents[1] / "scripts" / "mediaE2E.py"
)
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)


def token(**overrides):
    claims = {
        "iss": media.ISS, "client_id": media.CLIENT, "token_use": "access",
        "exp": dt.datetime.now(dt.timezone.utc).timestamp() + 3600,
        **overrides,
    }
    payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    return "header." + payload + ".signature"


class MediaRunnerGuards(unittest.TestCase):
    def test_claims_accepts_access_token_and_rejects_wrong_identity(self):
        value = token()
        self.assertEqual(media.claims("Bearer " + value)[0], value)
        for change in ({"iss": "wrong"}, {"client_id": "wrong"}, {"token_use": "id"}, {"exp": 0}):
            with self.subTest(change=change), self.assertRaisesRegex(media.Halt, "Wrong Cognito"):
                media.claims(token(**change))
        with self.assertRaisesRegex(media.Halt, "JWT"):
            media.claims("invalid")

    def test_aws_rejects_failure_and_non_json(self):
        for result, message in [
            (subprocess.CompletedProcess([], 1, "", "denied"), "AWS preflight failed"),
            (subprocess.CompletedProcess([], 0, "not-json", ""), "not JSON"),
        ]:
            with self.subTest(message=message), patch.object(media.subprocess, "run", return_value=result):
                with self.assertRaisesRegex(media.Halt, message):
                    media.aws("sts")
        with patch.object(media.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, '{"ok": true}', "")):
            self.assertTrue(media.aws("sts")["ok"])

    def test_preflight_checks_fences_and_stops_on_wrong_account(self):
        flags = {
            "M9_STRICT_DATA_FENCE": "enabled", "M9_VERIFIED_IDENTITY_LINK_WRITES": "disabled",
            "SADHANA_PARENT_PROVISIONING_ENABLED": "false", "M9_HOMEWORK_WRITES": "enabled",
            "M9_HOMEWORK_MEDIA": "enabled",
        }
        config = {"State": "Active", "LastUpdateStatus": "Successful",
                  "CodeSha256": media.EXPECTED_SHA, "Environment": {"Variables": flags}}
        with patch.object(media, "aws", side_effect=[{"Account": media.ACCOUNT}, config]):
            self.assertTrue(media.preflight()["ready"])
        flags["M9_STRICT_DATA_FENCE"] = "disabled"
        with patch.object(media, "aws", side_effect=[{"Account": media.ACCOUNT}, config]):
            self.assertFalse(media.preflight()["ready"])
        with patch.object(media, "aws", return_value={"Account": "wrong"}):
            with self.assertRaisesRegex(media.Halt, "Unexpected AWS account"):
                media.preflight()

    def test_dry_run_and_failed_preflight_never_read_tokens(self):
        with patch.object(media, "preflight", return_value={"ready": True}), patch.object(media, "clipboard_token") as clipboard, contextlib.redirect_stdout(io.StringIO()):
            media.run(False)
            clipboard.assert_not_called()
        with patch.object(media, "preflight", return_value={"ready": False}), patch.object(media, "clipboard_token") as clipboard, contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(media.Halt, "preflight failed"):
                media.run(True)
            clipboard.assert_not_called()

    def test_http_errors_and_status_mismatches_are_reported(self):
        error = urllib.error.HTTPError("https://example.test", 403, "Forbidden", {}, io.BytesIO(b'{"error":"denied"}'))
        with patch.object(media.urllib.request, "urlopen", side_effect=error):
            self.assertEqual(media.request("GET", "/test", "test-token"), (403, {"error": "denied"}))
        with patch.object(media, "request", return_value=(403, {"error": "denied"})), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(media.Halt, "denied"):
                media.check("GET", "/test", "test-token", 200)
