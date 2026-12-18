"""Exercise operational entry points using synthetic files and mocked AWS/HTTP only."""
import base64
import contextlib
import importlib.util
import io
import json
import pathlib
import runpy
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
from unittest.mock import Mock, patch

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))


def load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class SmokeEntryPointTests(unittest.TestCase):
    def test_read_only_smoke_checks_auth_and_cors_without_leaking_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            token = pathlib.Path(tmp) / 'token'
            token.write_text('synthetic-token')
            calls = []
            class Response:
                def __init__(self, status):
                    self.status = status
                    self.headers = {'Access-Control-Allow-Origin': 'https://portal.example.test'}
                def __enter__(self): return self
                def __exit__(self, *args): return False
                def read(self, size): return b'{}'
            def request(req, timeout):
                calls.append(req)
                if req.method == 'OPTIONS' or req.get_header('Authorization'):
                    return Response(204 if req.method == 'OPTIONS' else 200)
                raise urllib.error.HTTPError(req.full_url, 401, 'Unauthorized',
                    {'Access-Control-Allow-Origin': 'https://portal.example.test'}, io.BytesIO())
            args = ['smoke', '--base-url', 'https://api.example.test', '--origin',
                    'https://portal.example.test', '--token-file', str(token), '--institution', 'sruti']
            with patch.object(sys, 'argv', args), patch('urllib.request.urlopen', side_effect=request), \
                 contextlib.redirect_stdout(io.StringIO()) as out, self.assertRaises(SystemExit) as result:
                runpy.run_path(str(SCRIPTS / 'final_live_smoke.py'), run_name='__main__')
            self.assertEqual(result.exception.code, 0)
            self.assertEqual(len(calls), 11)
            self.assertTrue(all(r.method in ('GET', 'OPTIONS') for r in calls))
            self.assertNotIn('synthetic-token', out.getvalue())

    def test_missing_cors_and_transport_failure_make_smoke_fail(self):
        with patch.object(sys, 'argv', ['smoke', '--origin', 'https://portal.example.test']), \
             patch('urllib.request.urlopen', side_effect=OSError('offline')), \
             contextlib.redirect_stdout(io.StringIO()) as out, self.assertRaises(SystemExit) as result:
            runpy.run_path(str(SCRIPTS / 'final_live_smoke.py'), run_name='__main__')
        self.assertEqual(result.exception.code, 1)
        self.assertIn('transport', out.getvalue())


class IsolatedDeploymentTests(unittest.TestCase):
    def test_new_resources_only_and_retry_when_role_propagates(self):
        module = load('isolatedDeploy')
        calls = []
        def aws(profile, *args):
            calls.append(args)
            if args[:2] == ('iam', 'create-role'):
                return {'Role': {'Arn': 'arn:aws:iam::627821644317:role/' + module.ROLE_NAME}}
            if args[:2] == ('apigatewayv2', 'get-api'):
                return {'CorsConfiguration': {'AllowOrigins': ['https://example.test']}}
            if args[:2] == ('apigatewayv2', 'create-api'):
                return {'ApiId': 'new-api', 'ApiEndpoint': 'https://new.example.test'}
            if args[:2] == ('apigatewayv2', 'create-integration'):
                return {'IntegrationId': 'integration'}
            if args[:2] == ('apigatewayv2', 'create-authorizer'):
                return {'AuthorizerId': 'authorizer'}
            return {}
        responses = [
            subprocess.CompletedProcess([], 1, '', 'role cannot be assumed by lambda'),
            subprocess.CompletedProcess([], 0, '{"FunctionArn":"arn:aws:lambda:us-east-1:627821644317:function:new"}', ''),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            artifact = pathlib.Path(tmp) / 'lambda.mjs'
            artifact.write_text('synthetic build')
            discovered = {'account': '627821644317', 'env': {'SADHANA_TABLE_NAME': 'legacy',
                'SADHANA_COGNITO_USER_POOL_ID': 'us-east-1_nyQjIQasG', 'UNRELATED': 'do-not-copy'},
                'jwt': {'JwtConfiguration': {'Audience': ['client'], 'Issuer': 'issuer'}}, 'sha256': 'abc'}
            with patch.object(module, 'aws', side_effect=aws), \
                 patch.object(module.subprocess, 'run', side_effect=responses) as cli, \
                 patch.object(module.time, 'sleep') as sleep:
                result = module.deploy('offline', artifact, discovered)
            self.assertTrue(result['productionApiUntouched'])
            self.assertFalse(result['legacyDynamoDbAccessGranted'])
            self.assertEqual(sleep.call_count, 1)
            cmd = cli.call_args.args[0]
            variables = json.loads(cmd[cmd.index('--environment') + 1])['Variables']
            self.assertEqual(variables['M9_STRICT_DATA_FENCE'], 'enabled')
            self.assertNotIn('UNRELATED', variables)
            self.assertEqual(cmd[cmd.index('--function-name') + 1], module.NAME)
            self.assertTrue((artifact.parent / 'm9-isolated-lambda.zip').is_file())
            self.assertFalse(any('update' in a[1] or 'delete' in a[1] for a in calls))
            routes = [a for a in calls if a[:2] == ('apigatewayv2', 'create-route')]
            self.assertEqual(len(routes), 2)
            self.assertTrue(all('new-api' in a and module.LIVE_API not in a for a in routes))

    def test_non_propagation_error_stops_without_creating_api(self):
        module = load('isolatedDeploy')
        def aws(profile, *args):
            if args[:2] == ('iam', 'create-role'): return {'Role': {'Arn': 'test-role'}}
            return {}
        with tempfile.TemporaryDirectory() as tmp:
            artifact = pathlib.Path(tmp) / 'lambda.mjs'
            artifact.write_text('synthetic')
            with patch.object(module, 'aws', side_effect=aws) as calls, patch.object(
                module.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, '', 'quota exceeded')
            ), self.assertRaisesRegex(RuntimeError, 'create-function failed'):
                module.deploy('offline', artifact, {'account': '627821644317', 'env': {'SADHANA_TABLE_NAME': 'legacy'}})
            self.assertFalse(any(c.args[1] == 'apigatewayv2' for c in calls.call_args_list))


class PermanentRollWriteTests(unittest.TestCase):
    def test_transaction_preserves_legacy_roll_and_guards_identity(self):
        module = load('permanentRollBackfill')
        person = {'personId': 'person-1', 'version': 2, 'institutionIds': ['raaga', 'sruti'],
                  'studentProfile': {'rollNumbers': {'raaga': '001-001'}, 'legacyRollNumbers': {'raaga': 'older'}}}
        entry = {'personId': 'person-1', 'version': 2, 'origin': 'raaga', 'roll': 'RS-005',
                 'oldRollNumber': None, 'oldRollNumbers': {'raaga': '001-001'},
                 'membership': ['raaga', 'sruti'], 'newRollNumbers': {'raaga': 'RS-005', 'sruti': 'RS-005'}}
        table, client = Mock(), Mock()
        table.get_item.return_value = {'Item': person}
        module.transaction(client, table, entry, {})
        actions = client.transact_write_items.call_args.kwargs['TransactItems']
        self.assertEqual(len(actions), 3)
        profile = actions[0]['Update']['ExpressionAttributeValues'][':profile']['M']
        self.assertEqual(profile['legacyRollNumbers']['M']['raaga'], {'S': '001-001'})
        self.assertEqual(actions[2]['Put']['Item']['counterId'], {'S': 'ROLL_GLOBAL#RS-005'})
        client.reset_mock()
        with self.assertRaisesRegex(RuntimeError, 'different person'):
            module.transaction(client, table, entry, {'ROLL_GLOBAL#RS-005': 'other'})
        client.transact_write_items.assert_not_called()
        person['version'] = 3
        with self.assertRaisesRegex(RuntimeError, 'Stale person'):
            module.transaction(client, table, entry, {})
        client.transact_write_items.assert_not_called()

    def test_writer_freeze_is_required_for_apply(self):
        module = load('permanentRollBackfill')
        client = Mock()
        client.get_function_concurrency.return_value = {'ReservedConcurrentExecutions': 0}
        module.verify_writers_frozen(client)
        client.get_function_concurrency.return_value = {}
        with self.assertRaisesRegex(RuntimeError, 'maintenance freeze'):
            module.verify_writers_frozen(client)


if __name__ == '__main__':
    unittest.main()
