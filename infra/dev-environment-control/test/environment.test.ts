import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CloudFormationClient } from '@aws-sdk/client-cloudformation';
import { EC2Client } from '@aws-sdk/client-ec2';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { SSMClient } from '@aws-sdk/client-ssm';
import { WAFV2Client } from '@aws-sdk/client-wafv2';

process.env.DEV_INTAKE_API_ID = 'r8qniwjgf8';
const { advanceOperation, initialOperation, environmentStatus } =
  await import('../src/environment.ts');
const account = '627821644317';
const stackId = (name: string) =>
  'arn:aws:cloudformation:us-east-1:' + account + ':stack/' + name + '/id';
const workerStack = 'dev-swaramitra-worker';
const intakeStack = 'dev-sadhana-sruti-public-intake';
const apiId = 'r8qniwjgf8';
const instanceId = 'i-0123456789abcdef0';
const tags = Object.entries({
  Name: 'dev-swaramitra-whatsapp-worker',
  Application: 'SwaraMitra',
  Environment: 'dev',
  'aws:cloudformation:stack-name': workerStack,
}).map(([Key, Value]) => ({ Key, Value }));

function fixture() {
  const state = {
    worker: 'stopped',
    intake: 'disabled',
    waf: 'disabled',
    associated: false,
    stage: 'dev',
    owner: account,
    updates: [] as any[],
    commands: [] as string[],
    token: '',
  };
  mock.method(CloudFormationClient.prototype, 'send', async (command: any) => {
    const name = command.input.StackName;
    if (command.constructor.name === 'DescribeStacksCommand') {
      if (name === workerStack)
        return {
          Stacks: [
            {
              StackId: stackId(name),
              StackStatus: 'UPDATE_COMPLETE',
              Outputs: [{ OutputKey: 'WorkerInstanceId', OutputValue: instanceId }],
            },
          ],
        };
      return {
        Stacks: [
          {
            StackId: stackId(intakeStack),
            StackStatus: 'UPDATE_COMPLETE',
            Parameters: Object.entries({
              Stage: state.stage,
              SourceTableName: 'dev-sruti-student-registrations',
              IntakeEnabled: state.intake,
              DevWafEnabled: state.waf,
              CodeKey: 'keep-this',
            }).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })),
            Outputs: [
              {
                OutputKey: 'PublicIntakeUrl',
                OutputValue:
                  'https://' + apiId + '.execute-api.us-east-1.amazonaws.com/dev/register',
              },
            ],
          },
        ],
      };
    }
    if (command.constructor.name === 'UpdateStackCommand') {
      state.updates.push(command.input);
      state.token = command.input.ClientRequestToken;
      for (const p of command.input.Parameters) {
        if (p.ParameterKey === 'IntakeEnabled' && p.ParameterValue) state.intake = p.ParameterValue;
        if (p.ParameterKey === 'DevWafEnabled' && p.ParameterValue) {
          state.waf = p.ParameterValue;
          state.associated = state.waf === 'enabled';
        }
      }
      return {};
    }
    if (command.constructor.name === 'DescribeStackEventsCommand')
      return {
        StackEvents: [
          {
            ClientRequestToken: state.token,
            ResourceType: 'AWS::CloudFormation::Stack',
            ResourceStatus: 'UPDATE_COMPLETE',
          },
        ],
      };
    throw new Error('Unexpected CloudFormation command');
  });
  mock.method(EC2Client.prototype, 'send', async (command: any) => {
    if (command.constructor.name === 'DescribeInstancesCommand')
      return {
        Reservations: [
          {
            OwnerId: state.owner,
            Instances: [{ InstanceId: instanceId, State: { Name: state.worker }, Tags: tags }],
          },
        ],
      };
    state.commands.push(command.constructor.name);
    if (command.constructor.name === 'StartInstancesCommand') state.worker = 'running';
    else if (command.constructor.name === 'StopInstancesCommand') state.worker = 'stopped';
    else throw new Error('Unexpected EC2 command');
    return {};
  });
  mock.method(SSMClient.prototype, 'send', async (command: any) => {
    if (command.constructor.name === 'DescribeInstanceInformationCommand')
      return { InstanceInformationList: [{ PingStatus: 'Online' }] };
    if (command.constructor.name === 'SendCommandCommand') return { Command: { CommandId: 'cmd' } };
    if (command.constructor.name === 'GetCommandInvocationCommand') return { Status: 'Success' };
    throw new Error('Unexpected SSM command');
  });
  mock.method(LambdaClient.prototype, 'send', async () => ({
    FunctionArn: 'arn:aws:lambda:us-east-1:' + account + ':function:dev-sruti-public-intake',
    State: 'Active',
    LastUpdateStatus: 'Successful',
    Environment: {
      Variables: {
        SADHANA_ENTITY_STAGE: 'dev',
        SRUTI_SOURCE_REGISTRATIONS_TABLE: 'dev-sruti-student-registrations',
        M91_SRUTI_PUBLIC_INTAKE: state.intake,
      },
    },
  }));
  mock.method(WAFV2Client.prototype, 'send', async () =>
    state.associated
      ? {
          WebACL: {
            Name: 'dev-sadhana-sruti-intake-waf',
            ARN:
              'arn:aws:wafv2:us-east-1:' +
              account +
              ':regional/webacl/dev-sadhana-sruti-intake-waf/id',
          },
        }
      : {},
  );
  return state;
}

async function finish(component: 'all' | 'worker' | 'intake', enabled: boolean) {
  let op = initialOperation('test-id', { component, enabled });
  for (let i = 0; i < 30 && !op.done; i++) op = await advanceOperation(op);
  assert.equal(op.done, true);
}

test('starts worker before restoring WAF and opening intake; pauses in reverse order', async () => {
  const state = fixture();
  try {
    await finish('all', true);
    assert.equal(state.worker, 'running');
    assert.equal(state.intake, 'enabled');
    assert.equal(state.associated, true);
    assert.deepEqual(state.commands, ['StartInstancesCommand']);
    assert.deepEqual(
      state.updates.map((x) =>
        x.Parameters.filter((p: any) => p.ParameterValue).map((p: any) => [
          p.ParameterKey,
          p.ParameterValue,
        ]),
      ),
      [
        [
          ['IntakeEnabled', 'disabled'],
          ['DevWafEnabled', 'enabled'],
        ],
        [
          ['IntakeEnabled', 'enabled'],
          ['DevWafEnabled', 'enabled'],
        ],
      ],
    );
    assert.ok(
      state.updates.every(
        (x) =>
          x.UsePreviousTemplate &&
          x.Parameters.some((p: any) => p.ParameterKey === 'CodeKey' && p.UsePreviousValue),
      ),
    );
    state.updates.length = 0;
    await finish('all', false);
    assert.equal(state.worker, 'stopped');
    assert.equal(state.intake, 'disabled');
    assert.equal(state.associated, false);
    assert.deepEqual(
      state.updates.map((x) =>
        x.Parameters.filter((p: any) => p.ParameterValue).map((p: any) => [
          p.ParameterKey,
          p.ParameterValue,
        ]),
      ),
      [
        [['IntakeEnabled', 'disabled']],
        [
          ['IntakeEnabled', 'disabled'],
          ['DevWafEnabled', 'disabled'],
        ],
      ],
    );
  } finally {
    mock.restoreAll();
  }
});

test('refuses mismatched accounts or intake stages before mutating', async () => {
  const state = fixture();
  try {
    state.owner = '123456789012';
    await assert.rejects(
      advanceOperation(initialOperation('x', { component: 'worker', enabled: true })),
      /tags do not match/,
    );
    state.stage = 'prod';
    await assert.rejects(
      advanceOperation(initialOperation('x', { component: 'intake', enabled: true })),
      /parameters do not match/,
    );
    assert.deepEqual(state.commands, []);
    assert.deepEqual(state.updates, []);
    const status = await environmentStatus();
    assert.equal(status.worker.state, 'unavailable');
    assert.equal(status.intake.state, 'unavailable');
  } finally {
    mock.restoreAll();
  }
});
