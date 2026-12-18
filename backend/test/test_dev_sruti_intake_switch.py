"""Exercise the Dev-only cost switch without making AWS calls."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "dev_intake_switch", Path(__file__).resolve().parents[2] / "scripts/dev-sruti-intake-switch.py"
)
switch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(switch)


class DevIntakeSwitchTests(unittest.TestCase):
    def exercise(self, mode, initial, verify_disabled=True):
        state = dict(initial)
        updates = []

        def stack_state():
            return dict(state), "arn:aws:apigateway:us-east-1::/restapis/test/stages/dev"

        def update(intake, waf=None, install=False):
            updates.append((intake, waf, install))
            state["IntakeEnabled"] = intake
            if waf is not None:
                state["DevWafEnabled"] = waf

        def aws(*args):
            if args[:2] == ("sts", "get-caller-identity"):
                return {"Account": switch.ACCOUNT}
            if args[:2] == ("lambda", "get-function-configuration"):
                return {"Environment": {"Variables": {
                    "SADHANA_ENTITY_STAGE": "dev",
                    "M91_SRUTI_PUBLIC_INTAKE": state["IntakeEnabled"] if verify_disabled else "enabled",
                    "SRUTI_SOURCE_REGISTRATIONS_TABLE": switch.TABLE,
                }}}
            raise AssertionError(args)

        def waf_state(_):
            return state.get("DevWafEnabled", "enabled") == "enabled"

        with patch.object(switch, "aws", side_effect=aws), \
             patch.object(switch, "stack_state", side_effect=stack_state), \
             patch.object(switch, "update", side_effect=update), \
             patch.object(switch, "waf_state", side_effect=waf_state):
            switch.run(mode)
        return updates, state

    def test_off_disables_before_removing_legacy_waf(self):
        updates, state = self.exercise("off", {"IntakeEnabled": "enabled"})
        self.assertEqual(updates, [("disabled", None, False), ("disabled", "disabled", True)])
        self.assertEqual(state["DevWafEnabled"], "disabled")

    def test_on_restores_waf_before_enabling(self):
        updates, state = self.exercise("on", {"IntakeEnabled": "disabled", "DevWafEnabled": "disabled"})
        self.assertEqual(updates, [("disabled", "enabled", False), ("enabled", "enabled", False)])
        self.assertEqual(state["IntakeEnabled"], "enabled")

    def test_does_not_remove_waf_when_lambda_is_still_enabled(self):
        with self.assertRaisesRegex(RuntimeError, "not confirmed disabled"):
            self.exercise("off", {"IntakeEnabled": "enabled"}, verify_disabled=False)

    def test_on_never_enables_when_association_is_missing(self):
        state = {"IntakeEnabled": "disabled", "DevWafEnabled": "disabled"}
        updates = []

        def update(intake, waf=None, install=False):
            updates.append((intake, waf))
            state["IntakeEnabled"] = intake
            state["DevWafEnabled"] = waf

        def aws(*args):
            if args[:2] == ("sts", "get-caller-identity"):
                return {"Account": switch.ACCOUNT}
            return {"Environment": {"Variables": {
                "SADHANA_ENTITY_STAGE": "dev",
                "M91_SRUTI_PUBLIC_INTAKE": "disabled",
                "SRUTI_SOURCE_REGISTRATIONS_TABLE": switch.TABLE,
            }}}

        with patch.object(switch, "aws", side_effect=aws),              patch.object(switch, "stack_state", side_effect=lambda: (dict(state), "dev-arn")),              patch.object(switch, "update", side_effect=update),              patch.object(switch, "waf_state", return_value=False),              patch.object(switch.time, "sleep"):
            with self.assertRaisesRegex(RuntimeError, "association not verified"):
                switch.run("on")
        self.assertEqual(updates, [("disabled", "enabled")])
        self.assertEqual(state["IntakeEnabled"], "disabled")

    def test_already_enabled_is_idempotent(self):
        updates, _ = self.exercise("on", {"IntakeEnabled": "enabled", "DevWafEnabled": "enabled"})
        self.assertEqual(updates, [])

    def test_wrong_account_is_blocked(self):
        with patch.object(switch, "aws", return_value={"Account": "other"}), \
             patch.object(switch, "stack_state") as stack:
            with self.assertRaisesRegex(RuntimeError, "Wrong AWS account"):
                switch.run("off")
            stack.assert_not_called()


if __name__ == "__main__":
    unittest.main()
