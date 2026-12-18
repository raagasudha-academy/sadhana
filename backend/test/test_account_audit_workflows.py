"""Run the read-only identity audit against synthetic AWS responses."""
import contextlib
import importlib.util
import io
import json
import pathlib
import sys
import types
import unittest
from unittest.mock import Mock, patch

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / "scripts"
spec = importlib.util.spec_from_file_location("account_audit_workflow", SCRIPTS / "finalRaagaAccountLinkAudit.py")
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class ClientError(Exception):
    def __init__(self, code):
        self.response = {"Error": {"Code": code}}


class AccountAuditWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.reference = "RS-2026-TEST"
        self.registration_id = "web_" + audit.hash_parts("raaga", self.reference)
        self.subject = "synthetic-subject"
        self.records = {
            ("registrations", self.registration_id): {
                "registrationId": self.registration_id, "institutionId": "raaga",
                "externalRegistrationId": self.reference, "source": "website",
                "familyId": "family_test", "studentIds": ["student_test"],
                "importStatus": "imported", "provisioningStatus": "EXISTING_ACCOUNT_LINKED",
            },
            ("families", "family_test"): {"primaryContactPersonId": "guardian_test", "status": "active"},
            ("people", "guardian_test"): {"personId": "guardian_test", "familyId": "family_test",
                "status": "active", "institutionIds": ["raaga"], "personTypes": ["guardian"],
                "cognitoSub": self.subject},
            ("people", "student_test"): {"personId": "student_test", "familyId": "family_test",
                "status": "active", "institutionIds": ["raaga"], "personTypes": ["student"]},
            ("counters", "COGNITO_SUB#" + audit.hashlib.sha256(self.subject.encode()).hexdigest()):
                {"personId": "guardian_test"},
            ("family-links", "link_" + audit.hash_parts("raaga", "guardian_test", "student_test")):
                {"guardianPersonId": "guardian_test", "studentId": "student_test",
                 "familyId": "family_test", "institutionId": "raaga",
                 "accessStatus": "approved", "relationshipVerified": True},
        }
        self.session = Mock()
        self.session.client.side_effect = self.client
        self.session.resource.return_value.Table.side_effect = self.table
        self.sts = Mock()
        self.sts.get_caller_identity.return_value = {"Account": audit.ACCOUNT}
        self.lambda_client = Mock()
        self.lambda_client.get_function_configuration.return_value = {
            "Environment": {"Variables": {"SADHANA_COGNITO_USER_POOL_ID": "pool-test"}}}
        self.cognito = Mock()
        self.cognito.list_users.return_value = {"Users": [{
            "Enabled": True, "UserStatus": "CONFIRMED",
            "Attributes": [{"Name": "sub", "Value": self.subject}],
        }]}
        self.reads = []
        boto = types.ModuleType("boto3")
        boto.session = types.SimpleNamespace(Session=Mock(return_value=self.session))
        errors = types.ModuleType("botocore.exceptions")
        errors.ClientError = ClientError
        self.modules = {"boto3": boto, "botocore.exceptions": errors}

    def client(self, name):
        return {"sts": self.sts, "lambda": self.lambda_client, "cognito-idp": self.cognito}[name]

    def table(self, name):
        table = Mock()
        def get_item(Key, ConsistentRead):
            self.assertTrue(ConsistentRead)
            key = next(iter(Key.values()))
            self.reads.append((name, key))
            return {"Item": self.records.get((name.removeprefix("sadhana-dev-"), key))}
        table.get_item.side_effect = get_item
        return table

    def run_audit(self, *extra):
        output = io.StringIO()
        with patch.dict(sys.modules, self.modules), patch.object(sys, "argv", [
            "audit", "--registration", self.reference, *extra,
        ]), contextlib.redirect_stdout(output):
            result = audit.run()
        self.assertNotIn(self.subject, output.getvalue())
        return result, json.loads(output.getvalue())

    def test_verified_link_and_cognito_are_read_only(self):
        code, summary = self.run_audit("--check-cognito")
        self.assertEqual(code, 0)
        self.assertTrue(summary["account_access_ready_for_role_smoke_test"])
        self.assertFalse(summary["final_mode_approved"])
        self.assertEqual(summary["cognito_user_check"], "CONFIRMED_ENABLED")
        self.assertEqual(summary["guardian_link_counts"]["approved_and_verified"], 1)
        self.assertEqual(self.cognito.list_users.call_args.kwargs["UserPoolId"], "pool-test")

    def test_pending_revoked_and_cross_family_links_fail_closed(self):
        link = next(value for (table, _), value in self.records.items() if table == "family-links")
        for status, family in [("pending", "family_test"), ("revoked", "family_test"),
                               ("approved", "another_family")]:
            with self.subTest(status=status, family=family):
                link.update(accessStatus=status, familyId=family)
                code, summary = self.run_audit()
                self.assertEqual(code, 2)
                self.assertFalse(summary["account_access_ready_for_role_smoke_test"])

    def test_invalid_registration_and_wrong_account_stop_before_data_reads(self):
        self.sts.get_caller_identity.return_value = {"Account": "wrong"}
        with self.assertRaisesRegex(SystemExit, "Incorrect AWS account"), patch.dict(sys.modules, self.modules), \
             patch.object(sys, "argv", ["audit", "--registration", self.reference]):
            audit.run()
        self.assertEqual(self.reads, [])
        self.sts.get_caller_identity.return_value = {"Account": audit.ACCOUNT}
        self.records[("registrations", self.registration_id)]["studentIds"] = ["student_test", "student_test"]
        code, summary = self.run_audit()
        self.assertEqual((code, summary["student_ids"]), (2, "INVALID_OR_MISSING"))

    def test_cognito_errors_and_missing_pool_are_reported(self):
        self.cognito.list_users.side_effect = ClientError("AccessDenied")
        code, summary = self.run_audit("--check-cognito")
        self.assertEqual((code, summary["cognito_user_check"]), (2, "NOT_VERIFIED_AccessDenied"))
        self.lambda_client.get_function_configuration.return_value = {}
        code, summary = self.run_audit("--check-cognito")
        self.assertEqual((code, summary["cognito_user_check"]), (2, "COGNITO_POOL_NOT_CONFIGURED"))
