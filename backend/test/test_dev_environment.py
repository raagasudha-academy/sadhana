"""Verify Dev cost controls without calling AWS."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import call, patch

spec = importlib.util.spec_from_file_location(
    "dev_environment", Path(__file__).resolve().parents[2] / "scripts/dev-environment.py"
)
environment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(environment)


class DevEnvironmentTests(unittest.TestCase):
    def test_wrong_account_blocks_worker_lookup(self):
        with patch.object(environment, "aws", return_value={"Account": "other"}) as aws:
            with self.assertRaisesRegex(RuntimeError, "Wrong AWS account"):
                environment.worker()
            aws.assert_called_once_with("sts", "get-caller-identity")

    def test_rejects_non_dev_worker_tags(self):
        def aws(*args):
            if args[:2] == ("sts", "get-caller-identity"):
                return {"Account": environment.ACCOUNT}
            if args[:2] == ("cloudformation", "describe-stacks"):
                return {"Stacks": [{"Outputs": [{"OutputKey": "WorkerInstanceId", "OutputValue": "i-test"}]}]}
            return {"Reservations": [{"Instances": [{"InstanceId": "i-test", "State": {"Name": "running"},
                                                     "Tags": [{"Key": "Environment", "Value": "prod"}]}]}]}

        with patch.object(environment, "aws", side_effect=aws):
            with self.assertRaisesRegex(RuntimeError, "Unexpected worker tags"):
                environment.worker()

    def test_start_only_stopped_worker_and_verify(self):
        with patch.object(environment, "worker", return_value=("i-test", "stopped")), \
             patch.object(environment, "aws") as aws, \
             patch.object(environment, "verify_worker") as verify:
            environment.control_worker("on")
            self.assertEqual(aws.call_args_list, [
                call("ec2", "start-instances", "--instance-ids", "i-test"),
                call("ec2", "wait", "instance-running", "--instance-ids", "i-test"),
            ])
            verify.assert_called_once_with("i-test")

    def test_stop_does_not_terminate_and_is_idempotent(self):
        with patch.object(environment, "worker", return_value=("i-test", "running")), \
             patch.object(environment, "aws") as aws:
            environment.control_worker("off")
            self.assertEqual(aws.call_args_list, [
                call("ec2", "stop-instances", "--instance-ids", "i-test"),
                call("ec2", "wait", "instance-stopped", "--instance-ids", "i-test"),
            ])
        with patch.object(environment, "worker", return_value=("i-test", "stopped")), \
             patch.object(environment, "aws") as aws:
            environment.control_worker("off")
            aws.assert_not_called()

    def test_transitional_worker_state_blocks_changes(self):
        with patch.object(environment, "worker", return_value=("i-test", "stopping")), \
             patch.object(environment, "aws") as aws:
            with self.assertRaisesRegex(RuntimeError, "transitional"):
                environment.control_worker("on")
            aws.assert_not_called()

    def test_all_orders_actions_and_stops_on_error(self):
        actions = []
        with patch.object(environment, "control_worker", side_effect=lambda mode: actions.append(("worker", mode))), \
             patch.object(environment, "control_intake", side_effect=lambda mode: actions.append(("intake", mode))):
            environment.run("on", "all")
            environment.run("off", "all")
        self.assertEqual(actions, [("worker", "on"), ("intake", "on"), ("intake", "off"), ("worker", "off")])
        with patch.object(environment, "control_worker", side_effect=RuntimeError("failed")), \
             patch.object(environment, "control_intake") as intake:
            with self.assertRaises(RuntimeError):
                environment.run("on", "all")
            intake.assert_not_called()


if __name__ == "__main__":
    unittest.main()
