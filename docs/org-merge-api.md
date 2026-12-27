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
| `POST /finish` | `batchId` | `state` |
| `POST /undo-check` | `batchId` | `report`, `state` |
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
- Both runs count again under the lock and refuse if any number differs from the
  one shown.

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
| `OUTCOME_UNKNOWN` | unknown | reload the list; `phase` tells |

Repeating a step after a lost answer is safe: a step that is already done answers
200 with the current state and changes nothing.
