# Test coverage audit

Measured locally on 17 December 2026 against the group-source-manager branch, with the tests in this change applied.

| Area                                                     | Executed lines                | Tests passed |
| -------------------------------------------------------- | ----------------------------- | ------------ |
| Sadhana portal TypeScript/TSX unit tests                 | 2,175 / 8,974 (24.24%)        | 151          |
| Sadhana backend TypeScript/MJS unit and local HTTP tests | 26,005 / 46,522 (55.89%)      | 1,056        |
| Sadhana browser tests                                    | Not measured as line coverage | 71           |
| Sadhana Python helpers and operational scripts           | 620 / 1,555 (39.87%)          | 79           |
| SwaraMitra TypeScript tests                              | 5,426 / 8,149 (66.58%)        | 68           |

The requested Sadhana baseline is 85% for each area. All three are below target. Run `npm run check:coverage:baseline` after generating all three reports to check the target. It exits with status 1 while any area is below 85%. CI publishes the reports and tests the checker. The baseline is not yet a required deployment gate because the existing code is below target.

The reports include unimported production source files and exclude test files and TypeScript declarations. Python coverage includes all scripts under `backend/scripts`, including operational scripts that require separately controlled integration tests. Portal browser tests exercise additional UI paths. Their results are not included in the portal unit percentage. The browser run used local fixtures. CSS, infrastructure, live AWS, real WhatsApp delivery and external websites are outside these line figures. Line coverage does not establish correctness or security.

## Run locally

- Portal: `npm run test:coverage`
- Backend: `npm --prefix backend run test:coverage`
- Browser: `npm run test:frontend:playwright`
- Python: `npm run test:python` (requires boto3). For line coverage install `coverage` and run `npm run test:python:coverage`.
- SwaraMitra, in its repository: `npm run test:coverage`

HTML and JSON reports are written under `coverage/` in each package. CI uploads JSON reports as artifacts.

## Added in this audit

- Portal tests for time zones and daylight saving, scheduling warnings, homework media rules, phone fields, practice reporting and attendance.
- Portal checks for family profiles, group-source editing, API retries and concurrency, authentication, class and venue forms, teacher navigation, and student controller actions.
- Backend behavior tests for guardian phone inheritance, shared events, notification outbox leases, resource folders, learner workflows and calendar persistence.
- Python tests for deployment preflight and permanent-roll migration safeguards using mocks.

## Remaining work

1. Exercise portal routing, registration, timetable editing, teacher workspace, student controller and admin drawers with component tests. Large registration, timetable and admin modules still have substantial uncovered paths; extend browser scenarios for critical flows.
2. Add mocked DynamoDB behavior tests for `studentLearning.ts`, `learningResources.ts`, `homework.ts`, `websiteRegistrationImport.ts`, `academyOperations.ts`, `familyAccess.ts` and `scheduleStore.ts`. Cover allowed access, denied access, stale versions, retries and failed writes.
3. Test SwaraMitra role routing, public-page failures and worker message handling. See the SwaraMitra audit for details.
4. Raise all three areas to 85%, then make the baseline checker a required CI gate. Track branch coverage and security paths separately from line coverage.

Prefer tests of observable behavior and authorization over assertions that merely search source text.
