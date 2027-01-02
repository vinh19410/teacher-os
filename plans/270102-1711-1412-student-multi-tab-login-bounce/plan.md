---
title: "fix(student): keep tabs signed in when several open at once (#1412)"
description: "Stop treating another tab's localStorage write of the same student as a sign-out, and re-ask the server instead of aborting a running session check."
status: completed
priority: P1
effort: "3h"
tags: [bugfix, student, auth, multi-tab]
created: 2027-01-02
---

# fix(student): keep tabs signed in when several open at once (#1412)

## Overview

Opening several student tabs at once sends some of them to `/login?returnUrl=…` and back, up to five times. After this change a tab only leaves for `/login` when the server says there is no session.

## Root cause (proved by failing tests)

1. Tab B finishes `get-session` and writes `active_student_user_id`. Tab A receives a `storage` event while its own `get-session` is running.
2. The listener in `apps/student/src/lib/auth-client.ts` calls `clearSessionCache()`, which aborts the request. The waiting caller gets `{ data: null, error: null }`.
3. `_auth.beforeLoad` reads that as "no session": it removes `active_student_user_id` and redirects to `/login`.
4. Removing the key fires another `storage` event, which aborts the checks of the remaining tabs. This is why six tabs bounce repeatedly instead of once.
5. The listener in `apps/student/src/lib/query-client.ts` also clears the whole `QueryClient` on the same event, so a query that is already running loses its result and the page keeps its spinner.

Three material-preview listeners react to the same key and close or restart the preview for a same-student write.

## Design

- `packages/auth/src/session-cache.ts`: add `peekSession()` (last verified session or `null`) and `forgetSession()` (drop everything known, leave a running check alone). `clearSessionCache()` keeps its behaviour: it still aborts, and sign-in, sign-out and password reset still use it.
- `apps/student/src/lib/auth-client.ts`: on a `storage` event for the key, do nothing if the written student is the one this tab has verified. Otherwise call `forgetSession()` and remember what was announced. The session fetcher asks the server once more when an announcement arrived while it was waiting, unless the answer is already the announced student. The server decides; no tab is signed out because of an aborted request.
- `apps/student/src/lib/query-client.ts`: export `isStudentChangedInOtherTab(event)`; its own listener and the three material listeners react only when it is true.

## Accepted limits

- A tab only writes the key when it is missing or different, so the race starts when the key is missing (first sign-in, or a tab that really lost its session removed it).
- `_auth.beforeLoad` still removes the shared key when a session check fails for good. Other tabs then drop their cached data and ask the server again, but they are no longer sent to `/login`.
- `reauth()` removes the key before it signs out. A tab in the middle of a check can keep the same student until its next API call returns 401.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | A same-student write neither clears the session nor aborts a running check | P1 |
| 2 | A different student or a sign-out in another tab is still noticed | P1 |
| 3 | Unit and two-tab browser tests cover tabs opened together | P1 |

## Non-goals

- No change to teacher or admin portals: they have no such listener.
- No change to cookie, server session or `/login` behaviour.
- No change to the timeout and retry limits from #890.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Start](./phase-01-start.md) | Completed |

## Success Criteria

- [x] Same-student write: no cleared session, no aborted check.
- [x] Other student or sign-out in another tab still recognised.
- [x] Two-tab test exists and fails on the old code.

<!-- slug: 1412-student-multi-tab-login-bounce -->
