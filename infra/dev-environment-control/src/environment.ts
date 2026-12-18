import { randomUUID } from 'node:crypto';
import {
  CloudFormationClient,
  DescribeStackEventsCommand,
  DescribeStacksCommand,
  UpdateStackCommand,
  type Stack,
} from '@aws-sdk/client-cloudformation';
import {
  EC2Client,
  DescribeInstancesCommand,
  StartInstancesCommand,
  StopInstancesCommand,
} from '@aws-sdk/client-ec2';
import { GetFunctionConfigurationCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  DescribeInstanceInformationCommand,
  GetCommandInvocationCommand,
  SendCommandCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { GetWebACLForResourceCommand, WAFV2Client } from '@aws-sdk/client-wafv2';

export type Component = 'all' | 'worker' | 'intake';
export type ControlRequest = { component: Component; enabled: boolean };
export type EnvironmentStatus = {
  worker: { state: string };
  intake: { state: string; waf: boolean; switchInstalled: boolean };
};

const ACCOUNT = '627821644317';
const REGION = 'us-east-1';
const WORKER_STACK = 'dev-swaramitra-worker';
const WORKER_NAME = 'dev-swaramitra-whatsapp-worker';
const INTAKE_STACK = 'dev-sadhana-sruti-public-intake';
const INTAKE_FUNCTION = 'dev-sruti-public-intake';
const TABLE = 'dev-sruti-student-registrations';
const WAF = 'dev-sadhana-sruti-intake-waf';
const INTAKE_API_ID = process.env.DEV_INTAKE_API_ID || '';
const stable = new Set(['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE']);
const cf = new CloudFormationClient({ region: REGION });
const ec2 = new EC2Client({ region: REGION });
const ssm = new SSMClient({ region: REGION });
const lambda = new LambdaClient({ region: REGION });
const waf = new WAFV2Client({ region: REGION });

function requireSafe(condition: unknown, message: string): asserts condition {
  if (!condition) {
    const error = new Error(message);
    error.name = 'DevEnvironmentError';
    throw error;
  }
}
const paramsOf = (stack: Stack) =>
  Object.fromEntries(
    (stack.Parameters || []).map((p) => [p.ParameterKey || '', p.ParameterValue || '']),
  );

async function stackNamed(name: string, allowUpdating = false): Promise<Stack> {
  const stack = (await cf.send(new DescribeStacksCommand({ StackName: name }))).Stacks?.[0];
  requireSafe(
    stack &&
      stack.StackId?.startsWith(
        'arn:aws:cloudformation:' + REGION + ':' + ACCOUNT + ':stack/' + name + '/',
      ),
    'Unexpected AWS stack. No changes were made.',
  );
  requireSafe(
    allowUpdating || stable.has(stack.StackStatus || ''),
    'The Dev stack is busy or unhealthy. Check CloudFormation and retry when it is stable.',
  );
  return stack;
}

export async function readWorker() {
  const stack = await stackNamed(WORKER_STACK);
  const id = stack.Outputs?.find((o) => o.OutputKey === 'WorkerInstanceId')?.OutputValue || '';
  requireSafe(/^i-[0-9a-f]+$/.test(id), 'The Dev worker instance ID could not be verified.');
  const result = await ec2.send(new DescribeInstancesCommand({ InstanceIds: [id] }));
  const instances = (result.Reservations || []).flatMap((r) => r.Instances || []);
  const instance = instances[0];
  const tags = Object.fromEntries((instance?.Tags || []).map((t) => [t.Key || '', t.Value || '']));
  requireSafe(
    result.Reservations?.every((r) => r.OwnerId === ACCOUNT) &&
      instances.length === 1 &&
      instance?.InstanceId === id &&
      tags.Name === WORKER_NAME &&
      tags.Environment === 'dev' &&
      tags.Application === 'SwaraMitra' &&
      tags['aws:cloudformation:stack-name'] === WORKER_STACK,
    'The Dev worker tags do not match. No changes were made.',
  );
  return { id, state: instance.State?.Name || 'unknown' };
}

async function readIntake(allowUpdating = false) {
  const stack = await stackNamed(INTAKE_STACK, allowUpdating);
  const params = paramsOf(stack);
  requireSafe(
    params.Stage === 'dev' && params.SourceTableName === TABLE,
    'The Dev intake stack parameters do not match. No changes were made.',
  );
  const url = stack.Outputs?.find((o) => o.OutputKey === 'PublicIntakeUrl')?.OutputValue || '';
  const match =
    /^https:\/\/([a-z0-9]+)\.execute-api\.us-east-1\.amazonaws\.com\/dev\/register$/.exec(url);
  requireSafe(
    match && /^[a-z0-9]+$/.test(INTAKE_API_ID) && match[1] === INTAKE_API_ID,
    'The Dev intake URL could not be verified.',
  );
  const stageArn = 'arn:aws:apigateway:' + REGION + '::/restapis/' + match[1] + '/stages/dev';
  return { stack, params, stageArn };
}

async function readWaf(stageArn: string) {
  const acl = (await waf.send(new GetWebACLForResourceCommand({ ResourceArn: stageArn }))).WebACL;
  requireSafe(
    !acl ||
      (acl.Name === WAF &&
        acl.ARN?.startsWith(
          'arn:aws:wafv2:' + REGION + ':' + ACCOUNT + ':regional/webacl/' + WAF + '/',
        )),
    'An unexpected WAF is associated with the Dev intake. No changes were made.',
  );
  return Boolean(acl);
}

async function verifyIntakeFunction(enabled: boolean) {
  const fn = await lambda.send(
    new GetFunctionConfigurationCommand({ FunctionName: INTAKE_FUNCTION }),
  );
  const env = fn.Environment?.Variables || {};
  requireSafe(
    fn.FunctionArn ===
      'arn:aws:lambda:' + REGION + ':' + ACCOUNT + ':function:' + INTAKE_FUNCTION &&
      fn.State === 'Active' &&
      fn.LastUpdateStatus !== 'InProgress' &&
      env.SADHANA_ENTITY_STAGE === 'dev' &&
      env.SRUTI_SOURCE_REGISTRATIONS_TABLE === TABLE &&
      env.M91_SRUTI_PUBLIC_INTAKE === (enabled ? 'enabled' : 'disabled'),
    'The Dev intake Lambda state could not be verified. Check the Dev stack before retrying.',
  );
}

export async function environmentStatus(): Promise<EnvironmentStatus> {
  const [worker, intake] = await Promise.allSettled([
    readWorker(),
    readIntake(true).then(async (value) => ({
      state: value.params.IntakeEnabled || 'unknown',
      waf: await readWaf(value.stageArn),
      switchInstalled: 'DevWafEnabled' in value.params,
    })),
  ]);
  return {
    worker: { state: worker.status === 'fulfilled' ? worker.value.state : 'unavailable' },
    intake:
      intake.status === 'fulfilled'
        ? intake.value
        : { state: 'unavailable', waf: false, switchInstalled: false },
  };
}

type Phase =
  | 'begin'
  | 'worker-wait'
  | 'worker-ssm'
  | 'worker-command'
  | 'intake-wait'
  | 'intake-disabled'
  | 'intake-waf'
  | 'intake-final';
export type Operation = ControlRequest & {
  id: string;
  index: number;
  phase: Phase;
  attempts: number;
  instanceId?: string;
  commandId?: string;
  token?: string;
  next?: Phase;
  done?: boolean;
  failure?: boolean;
  commandRetries?: number;
};

const sequence = (r: ControlRequest): Exclude<Component, 'all'>[] =>
  r.component === 'all' ? (r.enabled ? ['worker', 'intake'] : ['intake', 'worker']) : [r.component];

function nextComponent(op: Operation): Operation {
  const index = op.index + 1;
  return {
    id: op.id,
    component: op.component,
    enabled: op.enabled,
    index,
    phase: 'begin',
    attempts: 0,
    done: index >= sequence(op).length,
  };
}
function transition(op: Operation, phase: Phase, extra: Partial<Operation> = {}): Operation {
  return { ...op, ...extra, phase, attempts: 0 };
}
function retry(op: Operation, limit: number): Operation {
  requireSafe(
    op.attempts < limit,
    'The Dev operation timed out. Check AWS status before retrying.',
  );
  return { ...op, attempts: op.attempts + 1 };
}
export function initialOperation(id: string, request: ControlRequest): Operation {
  return { id, ...request, index: 0, phase: 'begin', attempts: 0 };
}

async function updateIntake(op: Operation, overrides: Record<string, string>, next: Phase) {
  const { stack, params } = await readIntake();
  requireSafe(
    'DevWafEnabled' in params,
    'The Dev WAF switch is not installed. Apply the Dev intake switch template first.',
  );
  requireSafe(
    !stack.RoleARN,
    'The Dev intake stack has an execution role. Review its permissions before using the switch.',
  );
  const parameters = Object.keys(params).map((key) =>
    key in overrides
      ? { ParameterKey: key, ParameterValue: overrides[key] }
      : { ParameterKey: key, UsePreviousValue: true },
  );
  const token = 'dev-ui-' + randomUUID();
  await cf.send(
    new UpdateStackCommand({
      StackName: stack.StackId,
      UsePreviousTemplate: true,
      Parameters: parameters,
      Capabilities: ['CAPABILITY_IAM'],
      ClientRequestToken: token,
    }),
  );
  return transition(op, 'intake-wait', { token, next });
}

const readinessCommand =
  'mountpoint -q /var/lib/swaramitra && systemctl is-active --quiet swaramitra-worker.service && test "$(docker inspect --format \'{{.State.Running}}\' swaramitra-whatsapp-worker 2>/dev/null)" = true';

export function operationMessage(op: Operation) {
  if (op.done) return 'Dev operation completed.';
  const component = sequence(op)[op.index];
  if (component === 'worker')
    return op.enabled
      ? 'Starting and checking the Dev WhatsApp worker…'
      : 'Stopping the Dev WhatsApp worker…';
  return op.enabled
    ? 'Restoring the Dev Śruti WAF and intake…'
    : 'Pausing Dev Śruti intake and removing its WAF…';
}

// Each invocation performs one short step. Step Functions waits between polls.
export async function advanceOperation(op: Operation): Promise<Operation> {
  requireSafe(!op.done && sequence(op)[op.index], 'Invalid Dev operation state.');
  const component = sequence(op)[op.index];
  if (component === 'worker') {
    if (op.phase === 'begin') {
      const { id, state } = await readWorker();
      requireSafe(
        state === 'running' || state === 'stopped',
        'The Dev worker is changing state. Wait for EC2 and retry.',
      );
      if (op.enabled && state === 'stopped')
        await ec2.send(new StartInstancesCommand({ InstanceIds: [id] }));
      if (!op.enabled && state === 'running')
        await ec2.send(new StopInstancesCommand({ InstanceIds: [id] }));
      return transition(op, 'worker-wait', { instanceId: id });
    }
    requireSafe(op.instanceId, 'Missing Dev worker ID.');
    const worker = await readWorker();
    requireSafe(
      worker.id === op.instanceId,
      'The Dev worker instance changed during the operation.',
    );
    if (op.phase === 'worker-wait') {
      if (worker.state === (op.enabled ? 'running' : 'stopped'))
        return op.enabled ? transition(op, 'worker-ssm') : nextComponent(op);
      requireSafe(
        ['pending', 'running', 'stopping', 'stopped'].includes(worker.state),
        'Unexpected EC2 state.',
      );
      return retry(op, 90);
    }
    requireSafe(op.enabled && worker.state === 'running', 'The Dev worker stopped unexpectedly.');
    if (op.phase === 'worker-ssm') {
      const info = await ssm.send(
        new DescribeInstanceInformationCommand({
          Filters: [{ Key: 'InstanceIds', Values: [op.instanceId] }],
        }),
      );
      if (info.InstanceInformationList?.[0]?.PingStatus !== 'Online') return retry(op, 60);
      const command = await ssm.send(
        new SendCommandCommand({
          InstanceIds: [op.instanceId],
          DocumentName: 'AWS-RunShellScript',
          Parameters: { commands: [readinessCommand] },
          TimeoutSeconds: 300,
          Comment: 'Verify Dev SwaraMitra worker readiness',
        }),
      );
      requireSafe(command.Command?.CommandId, 'SSM did not return a readiness command ID.');
      return transition(op, 'worker-command', { commandId: command.Command.CommandId });
    }
    requireSafe(op.phase === 'worker-command' && op.commandId, 'Invalid worker check state.');
    try {
      const result = await ssm.send(
        new GetCommandInvocationCommand({
          CommandId: op.commandId,
          InstanceId: op.instanceId,
        }),
      );
      if (result.Status === 'Success') return nextComponent(op);
      // The service can still be starting after SSM comes online.
      if (['Failed', 'Cancelled', 'TimedOut'].includes(result.Status || '')) {
        if (result.Status === 'Failed' && (op.commandRetries || 0) < 12) {
          const command = await ssm.send(
            new SendCommandCommand({
              InstanceIds: [op.instanceId],
              DocumentName: 'AWS-RunShellScript',
              Parameters: { commands: [readinessCommand] },
              TimeoutSeconds: 300,
              Comment: 'Verify Dev SwaraMitra worker readiness',
            }),
          );
          requireSafe(command.Command?.CommandId, 'SSM did not return a readiness command ID.');
          return transition(op, 'worker-command', {
            commandId: command.Command.CommandId,
            commandRetries: (op.commandRetries || 0) + 1,
          });
        }
        requireSafe(false, 'The Dev worker service or auth mount is not ready. Check SSM logs.');
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'InvocationDoesNotExist')) throw error;
    }
    return retry(op, 60);
  }

  if (op.phase === 'intake-wait') {
    const stack = await stackNamed(INTAKE_STACK, true);
    if (!stable.has(stack.StackStatus || '')) {
      requireSafe(
        !(stack.StackStatus || '').includes('FAILED'),
        'The Dev intake stack failed. Check CloudFormation.',
      );
      return retry(op, 180);
    }
    const events = await cf.send(new DescribeStackEventsCommand({ StackName: stack.StackId }));
    const final = events.StackEvents?.find(
      (e) =>
        e.ClientRequestToken === op.token &&
        e.ResourceType === 'AWS::CloudFormation::Stack' &&
        ['UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE', 'UPDATE_ROLLBACK_FAILED'].includes(
          e.ResourceStatus || '',
        ),
    );
    if (!final) return retry(op, 180);
    requireSafe(
      final.ResourceStatus === 'UPDATE_COMPLETE',
      'The Dev intake update rolled back. Check CloudFormation events.',
    );
    requireSafe(op.next, 'Missing intake continuation.');
    return transition(op, op.next);
  }
  const intake = await readIntake();
  requireSafe(
    'DevWafEnabled' in intake.params,
    'The Dev WAF switch is not installed. Apply the Dev intake switch template first.',
  );
  const associated = await readWaf(intake.stageArn);
  if (op.phase === 'begin') {
    if (
      op.enabled &&
      intake.params.IntakeEnabled === 'enabled' &&
      intake.params.DevWafEnabled === 'enabled' &&
      associated
    ) {
      await verifyIntakeFunction(true);
      return nextComponent(op);
    }
    if (intake.params.IntakeEnabled !== 'disabled')
      return updateIntake(op, { IntakeEnabled: 'disabled' }, 'intake-disabled');
    return transition(op, 'intake-disabled');
  }
  if (op.phase === 'intake-disabled') {
    requireSafe(
      intake.params.IntakeEnabled === 'disabled',
      'Dev intake was not disabled. WAF left untouched.',
    );
    await verifyIntakeFunction(false);
    const desired = op.enabled ? 'enabled' : 'disabled';
    if (intake.params.DevWafEnabled !== desired)
      return updateIntake(op, { IntakeEnabled: 'disabled', DevWafEnabled: desired }, 'intake-waf');
    return transition(op, 'intake-waf');
  }
  if (op.phase === 'intake-waf') {
    requireSafe(intake.params.IntakeEnabled === 'disabled', 'Dev intake changed unexpectedly.');
    if (associated !== op.enabled) return retry(op, 12);
    if (!op.enabled) {
      await verifyIntakeFunction(false);
      return nextComponent(op);
    }
    await verifyIntakeFunction(false);
    return updateIntake(op, { IntakeEnabled: 'enabled', DevWafEnabled: 'enabled' }, 'intake-final');
  }
  requireSafe(
    op.phase === 'intake-final' &&
      op.enabled &&
      intake.params.IntakeEnabled === 'enabled' &&
      associated,
    'The protected Dev intake state could not be verified. Check CloudFormation.',
  );
  await verifyIntakeFunction(true);
  return nextComponent(op);
}
