#!/usr/bin/env python3
"""Start, pause or inspect the cost-controlled Dev resources only."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import time

ACCOUNT = "627821644317"
REGION = "us-east-1"
WORKER_STACK = "dev-swaramitra-worker"
WORKER_NAME = "dev-swaramitra-whatsapp-worker"
INTAKE_SWITCH = Path(__file__).with_name("dev-sruti-intake-switch.py")


def aws(*args):
    result = subprocess.run(
        ["aws", "--region", REGION, *args, "--output", "json"],
        capture_output=True, text=True, check=False,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "AWS command failed")
    return json.loads(result.stdout) if result.stdout.strip() else {}


def worker():
    if aws("sts", "get-caller-identity").get("Account") != ACCOUNT:
        raise RuntimeError("Wrong AWS account; refusing to continue.")
    stack = aws("cloudformation", "describe-stacks", "--stack-name", WORKER_STACK)["Stacks"][0]
    outputs = {item["OutputKey"]: item["OutputValue"] for item in stack.get("Outputs", [])}
    instance_id = outputs.get("WorkerInstanceId", "")
    if not instance_id.startswith("i-"):
        raise RuntimeError("Missing Dev worker instance ID; refusing to continue.")
    reservations = aws("ec2", "describe-instances", "--instance-ids", instance_id)["Reservations"]
    instances = [instance for reservation in reservations for instance in reservation["Instances"]]
    if len(instances) != 1 or instances[0]["InstanceId"] != instance_id:
        raise RuntimeError("Unexpected EC2 instance; refusing to continue.")
    instance = instances[0]
    tags = {tag["Key"]: tag["Value"] for tag in instance.get("Tags", [])}
    if (tags.get("Name") != WORKER_NAME or tags.get("Environment") != "dev"
            or tags.get("Application") != "SwaraMitra"
            or tags.get("aws:cloudformation:stack-name") != WORKER_STACK):
        raise RuntimeError("Unexpected worker tags; refusing to continue.")
    return instance_id, instance["State"]["Name"]


def verify_worker(instance_id):
    for _ in range(60):
        info = aws("ssm", "describe-instance-information", "--filters",
                   f"Key=InstanceIds,Values={instance_id}")["InstanceInformationList"]
        if info and info[0].get("PingStatus") == "Online":
            break
        time.sleep(5)
    else:
        raise RuntimeError("Dev worker is running but SSM is offline. Check EC2 and SSM.")
    commands = [
        "for attempt in $(seq 1 40); do "
        "if mountpoint -q /var/lib/swaramitra && "
        "systemctl is-active --quiet swaramitra-worker.service && "
        "test \"$(docker inspect --format '{{.State.Running}}' swaramitra-whatsapp-worker 2>/dev/null)\" = true; "
        "then exit 0; fi; sleep 5; done; exit 1"
    ]
    command = aws("ssm", "send-command", "--instance-ids", instance_id,
                  "--document-name", "AWS-RunShellScript", "--parameters",
                  json.dumps({"commands": commands}), "--comment", "Verify Dev worker readiness")
    command_id = command["Command"]["CommandId"]
    for _ in range(60):
        result = aws("ssm", "list-command-invocations", "--command-id", command_id,
                     "--instance-id", instance_id)["CommandInvocations"]
        if result and result[0]["Status"] == "Success":
            return
        if result and result[0]["Status"] in ("Failed", "Cancelled", "TimedOut"):
            raise RuntimeError("Dev worker service or auth mount is not ready. Inspect SSM and worker logs.")
        time.sleep(5)
    raise RuntimeError("Timed out verifying Dev worker. Inspect SSM and worker logs.")


def control_worker(mode):
    instance_id, state = worker()
    print(f"Dev SwaraMitra worker {instance_id}: {state}", flush=True)
    if mode == "status":
        return
    if mode == "on":
        if state == "stopped":
            aws("ec2", "start-instances", "--instance-ids", instance_id)
            aws("ec2", "wait", "instance-running", "--instance-ids", instance_id)
        elif state != "running":
            raise RuntimeError("Worker is in a transitional or unexpected state. Retry after checking status.")
        verify_worker(instance_id)
        print("Dev worker service, container and auth mount verified.")
    else:
        if state == "running":
            aws("ec2", "stop-instances", "--instance-ids", instance_id)
            aws("ec2", "wait", "instance-stopped", "--instance-ids", instance_id)
        elif state != "stopped":
            raise RuntimeError("Worker is in a transitional or unexpected state. Retry after checking status.")
        print("Dev worker stopped. Its volumes and linked-device data are retained.")


def control_intake(mode):
    subprocess.run([sys.executable, str(INTAKE_SWITCH), mode], check=True)


def run(mode, component):
    # Pause intake first, and restore the worker first. Each component verifies its own scope.
    if component == "all":
        actions = (control_worker, control_intake) if mode == "on" else (control_intake, control_worker)
    elif component == "worker":
        actions = (control_worker,)
    else:
        actions = (control_intake,)
    for action in actions:
        action(mode)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["status", "on", "off"])
    parser.add_argument("--only", choices=["all", "worker", "intake"], default="all")
    args = parser.parse_args()
    try:
        run(args.mode, args.only)
    except (RuntimeError, KeyError, ValueError, OSError, subprocess.CalledProcessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
