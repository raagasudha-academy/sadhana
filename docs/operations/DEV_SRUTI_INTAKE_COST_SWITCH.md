# Dev Śruti intake cost switch

The Dev intake and its WAF can be paused together. The production intake and
WAF are unaffected. While paused, Dev registration submissions are unavailable.

From the repository root, with AWS CLI access to account 627821644317 in
us-east-1, run:

```sh
AWS_PROFILE=raagasudha python3 scripts/dev-sruti-intake-switch.py status
AWS_PROFILE=raagasudha python3 scripts/dev-sruti-intake-switch.py off
AWS_PROFILE=raagasudha python3 scripts/dev-sruti-intake-switch.py on
```

The off command disables the intake before removing the Web ACL. The on
command restores and verifies the Web ACL association before enabling the
intake. CloudFormation updates may take several minutes. If an update fails,
inspect stack events and run the status command before retrying.

The Dev endpoint accepts browser origins http://localhost:5173 and
http://localhost:5174. The Dev website must use the Dev endpoint for testing.
The `--apply` deployment mode pauses intake and preserves the current Dev WAF
setting. Use the switch's `on` command after deploying when testing is needed.
Production releases continue to require their existing approval flow and always
retain a WAF.

The switch retains the API, DynamoDB table and other Dev data. Their applicable
usage and storage charges continue.
