# Test coverage audit

Measured locally on 17 December 2026 on the coverage branch with these tests applied.

| Area                                           | Executed lines                | Tests passed           |
| ---------------------------------------------- | ----------------------------- | ---------------------- |
| Sadhana portal TypeScript/TSX                  | 5,515 / 8,992 (61.33%)        | 234                    |
| Sadhana backend TypeScript/MJS and local HTTP  | 27,385 / 46,522 (58.86%)      | 1,071                  |
| Sadhana Python helpers and operational scripts | 782 / 1,555 (50.29%)          | 93                     |
| Sadhana Playwright browser suite               | Not measured as line coverage | 71 in the previous run |
| SwaraMitra TypeScript, separate repository     | 5,493 / 8,202 (66.97%)        | 76                     |

The Sadhana target is 85% per area. All three measured areas remain below target. Run `npm run check:coverage:baseline` after generating the three reports. It exits with status 1 while an area is below target. CI publishes the reports and tests the checker. The target remains advisory until the shortfall is addressed.

Reports include unimported production source files and exclude test files and TypeScript declarations. Python coverage includes all scripts under `backend/scripts`, including operational scripts that need separately controlled integration tests. CSS, infrastructure, live AWS, real WhatsApp delivery and external websites are outside these line figures. Line coverage alone does not establish correctness or security.

## Important workflows

The following matrix points to behavior tests. Portal tests use mocked APIs, and the backend workflow tests use in-memory DynamoDB doubles. These tests verify application behavior and requests without sending real messages or modifying cloud data.

| Workflow                                                       | Examples of behavioral coverage                                                                                                                                                   |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in, password challenge, recovery and refresh              | `app/tests/shared/coverageChecks/authAndStaffWorkflows.test.tsx`                                                                                                                  |
| Family registration, enrolment and guardian approval           | `backend/src/__tests__/coreHappyWorkflows.test.ts`, `app/tests/shared/coverageChecks/authAndStaffWorkflows.test.tsx`                                                              |
| Website application approval and import                        | `app/tests/shared/coverageChecks/registrationWorkflow.test.tsx`, `app/tests/admin/registrations/srutiImport.test.tsx`                                                             |
| Add sessions and apply dated weekday, teacher and time changes | `app/tests/shared/coverageChecks/calendarWorkflows.test.tsx`, `backend/src/__tests__/scheduleSeriesWorkflow.test.ts`, `backend/src/__tests__/schedulePersistenceCoverage.test.ts` |
| Class and venue creation                                       | `app/tests/shared/coverageChecks/classAndVenueForms.test.tsx`                                                                                                                     |
| Attendance and class notes                                     | `app/tests/shared/coverageChecks/attendanceRegister.test.tsx`, `app/tests/shared/coverageChecks/teacherWorkflows.test.tsx`, `backend/src/__tests__/coreHappyWorkflows.test.ts`    |
| Publish homework, submit as learner and provide feedback       | `app/tests/shared/coverageChecks/teacherWorkflows.test.tsx`, `app/tests/shared/coverageChecks/studentController.test.tsx`, `backend/src/__tests__/coreHappyWorkflows.test.ts`     |
| RSVP and practice entry                                        | `app/tests/shared/coverageChecks/studentController.test.tsx`, `app/tests/shared/coverageChecks/practiceReporting.test.ts`                                                         |
| Syllabus, shared folders and resource lifecycle                | `app/tests/shared/coverageChecks/resourceWorkflows.test.tsx`, `backend/src/__tests__/resourceFoldersCoverage.test.ts`                                                             |
| In-app conversations and marking notifications read            | `app/tests/messages/messagesPage.test.tsx`, `app/tests/shared/coverageChecks/notificationWorkflows.test.tsx`                                                                      |
| Registration and enrolment review                             | `app/tests/shared/coverageChecks/familyRegistrationWorkflow.test.tsx`                                                                                                              |
| Admin access, dashboards and academy operations             | `app/tests/shared/coverageChecks/adminAccessWorkflow.test.tsx`, `app/tests/shared/coverageChecks/dashboardWorkflow.test.tsx`, `app/tests/shared/coverageChecks/academyOperationsWorkflow.test.tsx` |
| Calendar editing and reminder settings                       | `app/tests/shared/coverageChecks/timetableEditorWorkflow.test.tsx`, `app/tests/shared/coverageChecks/reminderSettingsWorkflow.test.tsx` |
| Practice, student profiles and records                       | `app/tests/shared/coverageChecks/practiceModuleWorkflow.test.tsx`, `app/tests/shared/coverageChecks/profileScreenWorkflow.test.tsx`, `app/tests/shared/coverageChecks/recordsWorkflow.test.tsx` |
| Family profile and cross-academy roll display                  | `app/tests/profile/familyProfiles.test.tsx`                                                                                                                                       |
| Parent phone inheritance and identity checks                   | `backend/src/__tests__/guardianPhoneInheritanceCoverage.test.ts`, `backend/src/__tests__/verifiedPhoneSync.test.ts`                                                               |
| WhatsApp group source management                               | `app/tests/admin/swaramitraGroupSources.test.tsx`                                                                                                                                 |
| Safe academy roll planning and guarded writes                  | `backend/test/test_academy_roll_workflow.py`                                                                                                                                      |

The latest additions cover registration and enrolment lifecycle, website import confirmation, student recovery, teacher homework and private attachments, sign-in authorization, WhatsApp pairing, and teacher and shared calendar event permissions. Backend route contracts and offline Python release checks are also exercised.

Additional tests cover student work, shared calendar events, resource lifecycle, media runner safeguards and SwaraMitra staff workflows. The existing local HTTP suite includes five API scenarios. The existing Playwright suite uses synthetic fixtures and is tracked separately from unit line coverage. New browser end-to-end scenarios are deferred until the Sadhana and SwaraMitra PRs are merged and WhatsApp and group activation is completed as requested.

## Run locally

- Portal `npm run test:coverage`
- Backend `npm --prefix backend run test:coverage`
- Browser `npm run test:frontend:playwright`
- Python `npm run test:python` requires boto3. Install `coverage` and run `npm run test:python:coverage` for line coverage.
- SwaraMitra, in its repository, `npm run test:coverage`

HTML and JSON reports are written under `coverage/` in each package. CI uploads JSON reports as artifacts.

## Remaining work

1. Portal coverage improved from 53.98% to 61.33% with 234 passing tests. Backend improved from 58.69% to 58.86%, and Python from 48.04% to 50.29%. It remains below the 85% target. Extend behavioral tests for large portal modules and backend services, especially role-specific permissions, profile changes, schedule conflicts, resource attachments and notification retries. Review the unexecuted lines in each report and add cases by workflow.
2. Add edge cases for stale versions, denied access, partial failures and operational scripts after the critical successful paths are covered. Some existing tests already cover these cases.
3. Complete SwaraMitra role and worker coverage in its separate repository.
4. Raise all three Sadhana areas to 85%, then consider making the checker a required CI gate. Track branch coverage and security paths separately.
5. Expand end-to-end coverage in the later phase. Live integrations and destructive operations require isolated environments and explicit controls.
