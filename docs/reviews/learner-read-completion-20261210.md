# Learner reads and native completion — review branch

Integration base: `89a02320507761d7f74b69071b9ed0552520da2b` on canonical main.
Branch: `fix/learner-read-completion-20261210`.
Scope: implement and test the prerequisites and rolling-upgrade changes on a review branch. No merge, migration application, publication, provider operation or MCP capability exposure was performed.

## Result

- `curriculum_command('lesson')` with `readOnly: true` reads the existing learning record without creating/updating it or recording a visit. The displayed lesson issues a separate, owner- and version-bound `visit`; duplicate calls retain one visit event. Historical attempt versions, child ownership, notes, grading and erasure retain their existing authorities.
- `learning_command('records')` with `readOnly: true` does not observe enrollment sources. `observe_enrollments` performs that explicit operation, checks the expected account and is called separately by the record panel. Reading/exporting records does not impersonate another learner or grant administrative access to private notes.
- Native AI completion now goes through an authenticated server function. It checks the captured account, available shipped content and existing lesson-access authority, resolves the actual locale's first mission, and calls a service-only atomic completion operation. The database checks a genuine pass or the existing intentional-skip evidence for that account/lesson/mission. Ungated lessons and the verified MFA-admin exception remain supported. Completed historical rows and idempotent retries remain valid.
- After explicit enforcement, direct authenticated writes cannot set `lesson_progress` to `completed`. Non-completion progress retains its existing write path and RLS. The client retains acknowledgement/currentness handling and retires completion effects when the locale changes.

The revised MCP report describes the owner's administrative assistant separately from the student-facing assistant. This branch does not add cross-account correction, select any of the 270 capabilities or configure an MCP client.

## Validation

- Isolated PostgreSQL intake suite: **20 passed**, including read purity, enrollment timestamps, duplicate visits, changed account/version rejection, entitlements, child isolation, notes, server grading, pinned attempts and erasure. The fixture applies the relevant real 0040 journey/position changes and 0082 before 0083; campaign catalogue changes remain covered by their separate suite.
- Final focused run: **33 passed across 8 files**, covering native completion SQL/server/client, all available shipped lesson/locale content, visit effects, UI acknowledgement/locale changes, report eligibility and private drawing ownership. One worker and a 20-second per-test ceiling were used for the local PostgreSQL fixture.
- Broader initial run: **546 passed, 3 failed across 59 files**. Failures were a one-second record-render wait, an immediate assertion before React Query's completion notification, and the drawing fixture's five-second timeout. The two relevant UI waits were corrected; all three cases passed in the final focused run. This is not a claim that the repository's entire default suite is green.
- Production build succeeded, including assistant integration and contextual visual asset verification. Warnings included route-test discovery, existing library annotations/directives, and the repository's deprecated `inputValidator` pattern (also used by the new function); no build error occurred.
- TypeScript (`tsc --noEmit`) and focused lint checks passed. Migration snapshots retain the preceding schema unchanged except their generated identity chain; changes are forward SQL functions/triggers.

## Rolling release

1. Install 0083 and 0084 first. They are forward additions for this deployment. Existing clients omit the read-only marker and retain their original first-visit and enrollment behavior. The completion trigger is installed disabled in a single statement, so already-open tabs can still save through their previous owner-scoped upsert. The service RPC checks content and mission evidence on the new application path.
2. Before deploying the application, check that the hosted database has the new completion RPC, that the trigger is disabled and that the authenticated visit and enrollment commands work for a test account. Publish the new application only after those checks. Validate an old tab kept open across rollout, a new login, a first lesson reopened after a connectivity loss, and the persisted result after reload.
3. During compatibility, direct completion writes retain their pre-release permissions. Do not mark server-only completion enforced. Once supported old clients have refreshed or been retired, run the approved enforcement step in a separately authorized release: `ALTER TABLE public.lesson_progress ENABLE TRIGGER native_completion_guard;`. If old tabs cannot be retired reliably, leave enforcement pending. Verify the normal server path still succeeds, direct completion is refused and previous records survive.
4. For an application rollback after enforcement, disable that trigger **before** restoring a compatible older application. Keep the additive database operations and existing student records. Do not roll back by restoring a database snapshot.

Transient activity failures retry on reconnect or with capped backoff while the same view, learner and content scope remain active. Opening the actual lesson component starts its visit. Authentication, content or ownership rejections are not automatically replayed. Reading a record panel remains possible during a failed enrollment observation.

No hosted migration, enforcement or publication of this learner branch was performed during local verification.

## Rolling-upgrade evidence

A disposable Chrome session opened the old lesson progress component before applying migration 0084 to the isolated PostgreSQL fixture. The open tab saved completion after migration and the completed state survived reload. The browser fixture used local test identity and transport. It did not authenticate a hosted learner. Database and component tests separately cover the first legacy visit, persistence of reading position, reconnect, account change, explicit enforcement and retries.
