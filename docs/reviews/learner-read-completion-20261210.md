# Learner reads and native completion — review branch

Base: `3e63e387a098836bca34f70eeeedb10b6754cf67` on canonical main.
Branch: `fix/learner-read-completion-20261210`.
Authorization: implement the two reviewed prerequisites on a separate branch and test. No merge, migration application, publication, provider operation or MCP capability exposure was performed.

## Result

- `curriculum_command('lesson')` reads the existing learning record without creating/updating it or recording a visit. The displayed lesson issues a separate, owner- and version-bound `visit`; duplicate calls retain one visit event. Historical attempt versions, child ownership, notes, grading and erasure retain their existing authorities.
- `learning_command('records')` no longer observes enrollment sources. `observe_enrollments` performs that explicit operation, checks the expected account and is called separately by the record panel. Reading/exporting records does not impersonate another learner or grant administrative access to private notes.
- Native AI completion now goes through an authenticated server function. It checks the captured account, available shipped content and existing lesson-access authority, resolves the actual locale's first mission, and calls a service-only atomic completion operation. The database checks a genuine pass or the existing intentional-skip evidence for that account/lesson/mission. Ungated lessons and the verified MFA-admin exception remain supported. Completed historical rows and idempotent retries remain valid.
- Direct authenticated writes cannot set `lesson_progress` to `completed`. Non-completion progress retains its existing write path and RLS. The client retains acknowledgement/currentness handling and retires completion effects when the locale changes.

The revised MCP report describes the owner's administrative assistant separately from the student-facing assistant. This branch does not add cross-account correction, select any of the 270 capabilities or configure an MCP client.

## Validation

- Isolated PostgreSQL intake suite: **20 passed**, including read purity, enrollment timestamps, duplicate visits, changed account/version rejection, entitlements, child isolation, notes, server grading, pinned attempts and erasure. The fixture applies the relevant real 0040 journey/position changes and 0082 before 0083; campaign catalogue changes remain covered by their separate suite.
- Final focused run: **33 passed across 8 files**, covering native completion SQL/server/client, all available shipped lesson/locale content, visit effects, UI acknowledgement/locale changes, report eligibility and private drawing ownership. One worker and a 20-second per-test ceiling were used for the local PostgreSQL fixture.
- Broader initial run: **546 passed, 3 failed across 59 files**. Failures were a one-second record-render wait, an immediate assertion before React Query's completion notification, and the drawing fixture's five-second timeout. The two relevant UI waits were corrected; all three cases passed in the final focused run. This is not a claim that the repository's entire default suite is green.
- Production build succeeded, including assistant integration and contextual visual asset verification. Warnings included route-test discovery, existing library annotations/directives, and the repository's deprecated `inputValidator` pattern (also used by the new function); no build error occurred.
- TypeScript (`tsc --noEmit`) and focused lint checks passed. Migration snapshots retain the preceding schema unchanged except their generated identity chain; changes are forward SQL functions/triggers.

## Before any later release

Migrations 0083 and 0084 are files only. They were exercised in disposable local PostgreSQL, not applied to the hosted database. The application and these forward migrations need a coordinated, separately authorized release: old clients' direct completion writes will be rejected after the guard is installed, and the new completion endpoint needs its database operation. No live-account/browser acceptance test or Lovable sync/publication claim is made by this branch.

Main, live data, billing/payment methods, course content and RAG indexes were not changed. The owner can review this branch before deciding whether to merge and release it.
