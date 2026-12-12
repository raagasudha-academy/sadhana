# Production bootstrap settings

The single production entrypoint is `.github/workflows/deploy-prod.yml`. Choose the
`backend-bootstrap` target for the initial stack setup. It runs verification first and requests
approval through GitHub's `production` environment before assuming an AWS role. Keep the
existing required reviewer rule enabled.

## AWS role trust

Create a dedicated GitHub IAM role and a separate CloudFormation execution role. Do not reuse
the Sruti-bot deployment role; its trust is restricted to a different repository. The account
already has the GitHub OIDC provider
`arn:aws:iam::627821644317:oidc-provider/token.actions.githubusercontent.com`.

Use `infra/github-production-bootstrap-trust.json` as the GitHub role trust policy and attach
`infra/iam/github-production-bootstrap-permissions.json`. The subject is restricted to
`raagasudha-academy/sadhana` jobs that declare the `production` environment. It accepts both
the classic name-based subject and GitHub's immutable organization/repository ID subject, each
restricted to that same environment. Its permissions are limited to the three new production
stacks, passing only the dedicated CloudFormation role, reading the current production Cognito
pool and Sruti table metadata, and packaging artifacts in the production deployment bucket. The
additional policy in `infra/iam/github-production-cognito-deployment-permissions.json` grants
deployment access only to the existing `sadhana-prod-cognito` stack. Do not attach
`AdministratorAccess` or grant this GitHub role access to development resources or DynamoDB item
contents.

`cloudformation:DescribeStacks` is granted separately for the production stacks because
the bootstrap's stack lookups do not include a `cloudformation:RoleArn` request condition.
Change-set inspection and execution actions are also granted separately, scoped to the three
named production stacks, because those API requests do not carry the role parameter. Stack
creation, updates, and change-set creation remain conditioned on the dedicated CloudFormation
execution role. Change-set execution can only be reached after the GitHub `production` environment
review succeeds.

Create the CloudFormation role `prod-sadhana-cloudformation-execution` with trust from
`infra/iam/prod-cloudformation-execution-trust.json` and permissions from
`infra/iam/prod-cloudformation-execution-permissions.json`. Create the two execution-role
permissions boundaries from `infra/iam/sadhana-prod-lambda-boundary.json` and
`infra/iam/sruti-prod-intake-boundary.json` first. The app and intake templates apply the
boundaries only for `Stage=prod`; the deployment policy requires those exact boundaries for all
Lambda roles it creates or passes. The `ProductionCognitoUpdates` inline policy in
`infra/iam/prod-cognito-cloudformation-execution-permissions.json` grants updates to the existing
production user pool only. Review CloudFormation change sets before approving the environment job.

The parallel replacement pool uses separate additive policies:
`infra/iam/github-production-cognito-v2-deployment-permissions.json` belongs on
`sadhana-github-production-bootstrap`, and
`infra/iam/prod-cognito-v2-cloudformation-execution-permissions.json` belongs on
`prod-sadhana-cloudformation-execution`. Do not replace the existing managed GitHub bootstrap
policy with a generated copy: the live policy contains portal publishing and other grants that
are not represented by older source snapshots. These V2 policies only add deployment rights for
the `sadhana-prod-cognito-v2` stack and Cognito pools tagged `Generation=v2`. The production app
and API now use that replacement pool; retain the original pool and its sign-in domain until the
new portal login and staff workflows are verified. The replacement pool uses direct AWS End User
Messaging SMS through the registered `SADHANA` sender ID for Great Britain; its Cognito role can
send only through that identity. The bootstrap verifies the sender ID, region, and role ARN.

## GitHub environment

In repository **Settings → Environments → production**, keep the required reviewer protection
and add these environment variables after the IAM role exists:

| Variable                            | Value                                               |
| ----------------------------------- | --------------------------------------------------- |
| `AWS_ROLE_ARN`                      | ARN of the dedicated Sadhana GitHub OIDC role       |
| `AWS_REGION`                        | `us-east-1`                                         |
| `CLOUDFORMATION_EXECUTION_ROLE_ARN` | ARN of `prod-sadhana-cloudformation-execution` role |

These are configuration values, not secrets. Do not add AWS access keys. The workflow checks
that the assumed role belongs to account `627821644317` and supplies the execution role to each
production CloudFormation deployment.

API Gateway's IAM control-plane ARNs identify APIs by generated API ID rather than by name.
The execution policy therefore scopes those control-plane actions to `us-east-1`; the GitHub
role can use the execution role only on the three named production stacks.

## Run

Create the CloudFormation execution role and boundary policies with the AWS administrator
session, attach the GitHub policy to the OIDC role, and set all three environment variables
above before dispatching the workflow.

After this branch is merged or pushed to `main`, run **Sadhana production deployment** from
**Actions → Run workflow** and select `backend-bootstrap`. The workflow runs the frontend,
backend, Python, and production table-name checks before its protected job can request approval. It updates
the existing production Cognito pool and its custom invitation Lambda, creates the prefixed
production tables and Sadhana API resources, and deploys a disabled Sruti intake stack. It does
not copy selected development data, publish the portal, or switch the live Sruti intake.

The portal release remains blocked until production data, authenticated canaries, intake
routing, and rollback checks are verified.
