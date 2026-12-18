# Start and pause Dev testing

Use this runbook for occasional Sadhana and SwaraMitra testing. Production stays
online. The cost controls apply only to the Dev Śruti intake and its WAF, and
the Dev SwaraMitra WhatsApp worker. The other Dev services remain provisioned.

## Before starting

Run commands from the Sadhana repository root. Install Python 3 and AWS CLI,
authenticate the `raagasudha` AWS profile, and use account `627821644317` in
`us-east-1`. If your profile has another name, substitute it below. Never put
access keys, WhatsApp sessions or service-account keys in this repository.

```sh
export AWS_PROFILE=raagasudha AWS_DEFAULT_REGION=us-east-1
aws sts get-caller-identity --query Account --output text
python3 scripts/dev-environment.py status
```

The account must match. The helper verifies the account and the Dev stack and
worker tags before changing resources. It requires permission to manage the Dev
CloudFormation stack, inspect the WAF and Lambda, start/stop the Dev EC2
instance, and run and inspect the worker readiness check through SSM.

## Start testing

```sh
python3 scripts/dev-environment.py on
python3 scripts/dev-environment.py status
```

This starts the Dev SwaraMitra EC2 worker, verifies its encrypted auth mount,
systemd service and Docker container, then restores the Dev intake WAF and
enables intake after verifying the association. CloudFormation can take several
minutes. The worker may need WhatsApp re-pairing if its linked session has
expired. Pair only the Dev number from the Sadhana Dev admin page under
Systems → WhatsApp pairing. Check the Dev worker logs and pairing status if
the readiness check fails. Do not replace the auth volume to troubleshoot.

For just one part, use either command:

```sh
python3 scripts/dev-environment.py on --only intake
python3 scripts/dev-environment.py on --only worker
```

For the local Sadhana portal, copy `.env.example` to `.env.local`, fill in the
Dev Cognito hosted-login domain and the Dev SwaraMitra API base URL if testing
pairing, and check `VITE_SADHANA_API_URL` points to the Dev API. Use the
`HttpApiUrl` output of the Dev SwaraMitra stack for the pairing API base URL.
Then run `npm ci`, `npm ci --prefix backend`, and `npm run dev` from the root.
Open `http://localhost:5173`. The local portal uses the Dev API proxy. For
Śruti intake testing use the Dev website configured to the Dev registration
endpoint, with an allowed localhost origin. Do not point tests at production.
The normal GitHub Dev workflows deploy code separately. Start the worker before
running a SwaraMitra worker deployment. Starting resources alone does not deploy
new code. Some deployment workflows can also start or reconfigure Dev resources,
so check status again after a deployment.

## Pause after testing

```sh
python3 scripts/dev-environment.py off
python3 scripts/dev-environment.py status
```

This disables Dev intake before removing its WAF, then stops the Dev EC2
instance. The worker's encrypted session volume and root disk remain attached
and are billed for storage. No production resources, registration data, secrets,
images or logs are deleted. To pause one component, use `off --only intake` or
`off --only worker` with the same command. Expected status is intake `disabled`,
`WAF_associated=False`, `switch=disabled`, and worker `stopped`.

## Recovery and remaining costs

- If a command fails, run `status` and inspect the Dev stack's CloudFormation
  events. Updates can still be in progress. Retry after the stack is stable.
  The intake stays disabled until WAF association is verified. If worker
  verification fails after startup, the instance remains running for diagnosis;
  use `off --only worker` when finished.
- If the Dev worker stack output is missing or its instance tags do not match,
  the helper refuses to act. Inspect the stack output and EC2 tags before
  updating the helper.
- Dev Lambda/API Gateway, DynamoDB, ECR, S3, secrets, logs and EBS storage remain
  provisioned. Usage and storage charges can continue. This is not a full Dev
  teardown. Do not delete persistent data or production resources to save cost.
- The WAF is recreated on startup and incurs charges while enabled. The EC2
  instance and public IPv4 can incur charges while running. No automatic timer
  pauses them. Run `off` when finished.

## Portal controls

In the Dev portal, sign in as a super administrator and open **Systems → WhatsApp pairing**. The Dev environment card offers all-resources, WhatsApp worker, and Śruti intake/WAF switches. Confirm a change in the dialog and wait for the status to settle. The card reads AWS state on refresh. A partially running environment can be controlled with the individual switches.

Starting all resources checks the worker's auth mount and service before restoring the WAF and opening intake. Pausing all closes intake before removing the WAF and stopping the worker. The linked auth volume is retained. Other Dev infrastructure may still incur charges. Production has no switch on this page.

The controls use the separate `dev-sadhana-environment-control` stack in account `627821644317`, region `us-east-1`. It provides a Cognito-protected API, a state machine, a worker function and an on-demand operation lock. The portal build reads `VITE_DEV_ENVIRONMENT_API_URL` from the GitHub `github-pages` environment. The API accepts only fixed Dev actions and requires a Sadhana super administrator. The intake stack must retain its `DevWafEnabled` parameter and have no CloudFormation execution role. Review IAM and target checks before changing either condition.

To rebuild the control stack, install AWS SAM CLI and Node 22, run `npm ci --prefix infra/dev-environment-control`, then build with `sam build --template-file infra/dev-environment-control/template.yaml --build-dir /tmp/sadhana-dev-control-build`. Review a change set before executing it. Use the existing Dev Cognito issuer and client ID from the `github-pages` environment, the Dev portal origin, and the verified Dev intake API ID from the intake stack output. The stack output `ControlApiUrl` supplies the portal variable. Changes to this stack are deployed separately from the portal workflow. Keep production deployment and intake parameters unchanged.
