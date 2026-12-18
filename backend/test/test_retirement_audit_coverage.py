"""Read-only release and retirement gates must fail closed without runtime evidence."""
import contextlib
import io
import json
import pathlib
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / "scripts"


class RetirementAuditTests(unittest.TestCase):
    def test_source_audit_reports_blockers_without_approving_cutover(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            result = runpy.run_path(str(SCRIPTS / "releaseBlockerAudit.py"))
        report = json.loads(output.getvalue())
        self.assertTrue(report["readOnly"])
        self.assertFalse(report["productionCutoverReady"])
        self.assertTrue(report["sourceChecks"]["rollbackRehearsalRequired"])
        self.assertIn("rollbackRehearsal", {b["id"] for b in report["knownBlockers"]})
        self.assertIn("checks", result)

    def test_inventory_alone_never_authorizes_legacy_deletion(self):
        with tempfile.TemporaryDirectory() as directory:
            report = pathlib.Path(directory) / "inventory.json"
            report.write_text(json.dumps({"tables": ["synthetic-legacy"]}))
            output = io.StringIO()
            with patch.object(sys, "argv", ["retirement_readiness.py", "--report", str(report)]):
                with contextlib.redirect_stdout(output), self.assertRaises(SystemExit) as exit_info:
                    runpy.run_path(str(SCRIPTS / "retirement_readiness.py"))
            self.assertEqual(exit_info.exception.code, 2)
            self.assertIn("NO LEGACY DELETION AUTHORISED", output.getvalue())
            self.assertEqual(json.loads(report.read_text()), {"tables": ["synthetic-legacy"]})


if __name__ == "__main__":
    unittest.main()
