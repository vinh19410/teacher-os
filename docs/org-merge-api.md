# Merge API (`/api/admin/org-merge`)

Contract for the super admin screen that merges one teacher's own organization
into a center and takes it back. Types, request schemas and Vietnamese messages:
[org-merge-contracts.ts](../packages/api/src/org-merge-contracts.ts). Operating
steps: "Merging a teacher into a center" in the
[production release runbook](production-release-runbook.md).

Every route needs a super admin session (401, 403 `ACCOUNT_NOT_ADMIN`); a `POST`
also needs the console's `Origin`. IDs travel only in the JSON body, never in the
path, because the server logs paths.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /` | | `merges`: every batch, the one holding a lock first |
| `GET /sources` | | `sources`: organizations that can be chosen |
| `POST /dry-run` | `sourceOrgId`, `targetOrgId`, `studentPairs` | `report`, `studentPairs`, `state` |
| `POST /apply` | `batchId` | `state` |
| `POST /finish` | `batchId`, `acceptedChanges` (optional) | `state` |
| `POST /undo-check` | `batchId` | `report`, `details`, `state` |
| `POST /undo` | `batchId`, `checkId` | `state` |
| `POST /cancel` | `batchId` | `state` |

## State

`state.actions` lists the steps that work now; show buttons for those only.
`phase` says where the batch is. Everything is read from the database, so the
screen can be closed at any point and opened again, by anyone.

```text
dry-run -> checked -> apply -> settling -> to-verify -> finish -> merged
merged (or settling, to-verify) -> undo-check -> undo
        -> undo-settling -> undo-to-verify -> finish -> undone
```

- **Nothing continues by itself.** `apply` and `undo` lock the teacher and change
  the data in one request. `finish` works from `continueAt`, 330 seconds later,
  and unlocks after checking. If nobody calls it, the teacher can read but not
  write, for as long as it takes: `teacherLocked` stays `true` and the batch stays
  first in the list. Show this clearly. Both `finish` and taking back are open.
- **`interrupted` and `undo-interrupted`** mean the step is running right now or
  stopped before changing any data. Reload after a minute (`lockedAt`); then call
  the same step again or `cancel`.
- `undo-settling` and `undo-to-verify` offer no way back: finish them.
- **The 330 seconds start when the data has moved**, not when the button was
  pressed. If the server stopped right after moving it, the first `finish`
  answers `TOO_EARLY` and starts the wait.

## Checks before a run

- A dry-run without blockers creates a batch and is good for 15 minutes. A new
  dry-run for the same source cancels the earlier unused batch.
- Without a batch (`state` is `null`) show `report.blockers`. For
  `LINKED_WITH_CENTER` and `REFERENCES_LEFT_BEHIND`, `report.references` names
  the columns and the counts.
- `studentPairs` in the answer are profiles that look like the same person. A
  `required` pair must be approved. Send the approved pairs in a new dry-run.
- `undo-check` with `report.state = "clean"` gives `state.check.checkId`, also
  good for 15 minutes. With `"manual"`, `report.reasons` says what to do first.
- `details` of `undo-check` holds names for the person who decides, at most 200
  rows per list: students who study on both sides (with their classes), new
  students who will leave the center, and invoices that are not fully paid. Show
  them on the screen only. `report` has the counts and no names.
- Both runs check again under the lock. `apply` compares the blockers, the
  approved pairs, the conditions about money and the row limit; new rows in a
  workspace that is in use do not stop it. `undo` also refuses with
  `DATA_CHANGED` when more students would leave than the list showed.

## Errors

A failed step answers `{ error, code, state }`: 404 for `MERGE_NOT_FOUND`, 500
for `OUTCOME_UNKNOWN`, 409 for the rest. An invalid body answers 400 without a
`code`.

| Code | Data changed | What the screen does |
| --- | --- | --- |
| `BLOCKED` | no | show `mergeReport.blockers` or `undoReport.reasons` |
| `DATA_CHANGED` | not by this step | show `state`, then check again |
| `CHECK_EXPIRED` | no | check again; also sent when someone else checked later |
| `ANOTHER_RUN_ACTIVE` | no | open the first batch of the list and finish it |
| `WRONG_PHASE` | no | show `state` |
| `TOO_EARLY` | no | wait until `state.continueAt` |
| `VERIFICATION_FAILED` | earlier step stays | show `differences`; the teacher stays locked |
| `LATE_ROWS_REFUSED` | earlier step stays | show `lateRows`; the teacher stays locked |
| `OUTCOME_UNKNOWN` | unknown | reload the list; `phase` tells |

`differences` with `acceptable: true` can come from people of the center who
deleted or edited something during the wait. After reading them the super admin
may call `finish` again with exactly those `{ check, rows }` in
`acceptedChanges`; if a number has changed since, the answer is
`VERIFICATION_FAILED` again. A difference without that flag is damage and cannot
be accepted. Accepted differences are kept with the batch.

`lateRows` names a table, or `table.column` for a link that would be cut, with the
number of rows and at most ten IDs. Show the IDs to the super admin; never log
them.

Repeating a step after a lost answer is safe: a step that is already done answers
200 with the current state and changes nothing.
