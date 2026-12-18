#!/usr/bin/env python3
"""Pause or resume only the Dev Śruti intake and its billable WAF.

Usage: python3 scripts/dev-sruti-intake-switch.py status|off|on
Requires AWS CLI access to the Dev stack in the expected account.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse

ACCOUNT = "627821644317"
REGION = "us-east-1"
STACK = "dev-sadhana-sruti-public-intake"
WAF = "dev-sadhana-sruti-intake-waf"
TABLE = "dev-sruti-student-registrations"
TEMPLATE = Path(__file__).resolve().parents[1] / "infra/sruti-public-intake.yml"


def aws(*args):
    result = subprocess.run(
        ["aws", "--region", REGION, *args, "--output", "json"],
        capture_output=True, text=True, check=False,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "AWS command failed")
    return json.loads(result.stdout) if result.stdout.strip() else {}


def stack_state():
    stack = aws("cloudformation", "describe-stacks", "--stack-name", STACK)["Stacks"][0]
    params = {p["ParameterKey"]: p["ParameterValue"] for p in stack.get("Parameters", [])}
    outputs = {p["OutputKey"]: p["OutputValue"] for p in stack.get("Outputs", [])}
    if params.get("Stage") != "dev" or params.get("SourceTableName") != TABLE:
        raise RuntimeError("Unexpected Dev stack parameters; refusing to continue.")
    if stack["StackStatus"] not in ("CREATE_COMPLETE", "UPDATE_COMPLETE", "UPDATE_ROLLBACK_COMPLETE"):
        raise RuntimeError("Stack is busy or unhealthy: " + stack["StackStatus"])
    url = outputs.get("PublicIntakeUrl", "")
    parsed = urllib.parse.urlparse(url)
    if (parsed.scheme != "https" or not parsed.hostname
            or not parsed.hostname.endswith(".execute-api.us-east-1.amazonaws.com")
            or parsed.path != "/dev/register"):
        raise RuntimeError("Unexpected Dev intake URL; refusing to continue.")
    api_id = parsed.hostname.split(".")[0]
    stage_arn = f"arn:aws:apigateway:{REGION}::/restapis/{api_id}/stages/dev"
    return params, stage_arn


def waf_state(stage_arn):
    acl = aws("wafv2", "get-web-acl-for-resource", "--resource-arn", stage_arn).get("WebACL")
    if acl and acl.get("Name") != WAF:
        raise RuntimeError("Unexpected WAF association; refusing to continue.")
    return bool(acl)


def update(intake, waf=None, install=False):
    params, _ = stack_state()
    overrides = {"IntakeEnabled": intake}
    if waf is not None:
        overrides["DevWafEnabled"] = waf
    values = [
        {"ParameterKey": key, "ParameterValue": overrides[key]}
        if key in overrides else {"ParameterKey": key, "UsePreviousValue": True}
        for key in params
    ]
    if "DevWafEnabled" not in params and waf is not None:
        values.append({"ParameterKey": "DevWafEnabled", "ParameterValue": waf})
    args = ["cloudformation", "update-stack", "--stack-name", STACK,
            "--parameters", json.dumps(values), "--capabilities", "CAPABILITY_IAM"]
    args += ["--template-body", "file://" + str(TEMPLATE)] if install else ["--use-previous-template"]
    aws(*args)
    aws("cloudformation", "wait", "stack-update-complete", "--stack-name", STACK)


def run(mode):
    if aws("sts", "get-caller-identity").get("Account") != ACCOUNT:
        raise RuntimeError("Wrong AWS account; refusing to continue.")
    params, arn = stack_state()
    associated = waf_state(arn)
    if mode == "status":
        print(f"Dev intake={params.get('IntakeEnabled')} WAF_associated={associated} "
              f"switch={params.get('DevWafEnabled', 'not installed')}")
        return
    desired = "enabled" if mode == "on" else "disabled"
    if mode == "on" and params.get("IntakeEnabled") == "enabled" and associated:
        print("Dev WAF associated and intake already enabled.")
        return
    # Disable writes first, including when migrating the original template.
    if params.get("IntakeEnabled") != "disabled":
        update("disabled")
        params, arn = stack_state()
    if params.get("IntakeEnabled") != "disabled":
        raise RuntimeError("Dev intake did not disable; WAF left untouched.")
    function = aws("lambda", "get-function-configuration",
                   "--function-name", "dev-sruti-public-intake")
    env = function.get("Environment", {}).get("Variables", {})
    if (env.get("SADHANA_ENTITY_STAGE") != "dev"
            or env.get("M91_SRUTI_PUBLIC_INTAKE") != "disabled"
            or env.get("SRUTI_SOURCE_REGISTRATIONS_TABLE") != TABLE):
        raise RuntimeError("Dev Lambda is not confirmed disabled; WAF left untouched.")
    if params.get("DevWafEnabled") != desired:
        update("disabled", desired, install="DevWafEnabled" not in params)
    params, arn = stack_state()
    if mode == "off":
        if waf_state(arn):
            raise RuntimeError("Dev WAF is still associated; intake remains disabled.")
        print("Dev intake disabled; Dev WAF removed.")
        return
    # Allow association propagation before permitting writes.
    for attempt in range(12):
        if waf_state(arn):
            break
        time.sleep(5)
    else:
        raise RuntimeError("Dev WAF association not verified; intake remains disabled.")
    update("enabled", "enabled")
    params, arn = stack_state()
    if params.get("IntakeEnabled") != "enabled" or not waf_state(arn):
        raise RuntimeError("Could not confirm the protected Dev intake state.")
    print("Dev WAF associated and intake enabled.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["status", "off", "on"])
    try:
        run(parser.parse_args().mode)
    except (RuntimeError, KeyError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
