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
| `GET /sources` | | `sources`: organizations that can be chosen, `truncated` |
| `POST /sources` | `search` (optional, at most 200 characters) | the same, only those that match |
| `POST /dry-run` | `sourceOrgId`, `targetOrgId`, `studentPairs` | `report`, `check`, `studentPairs`, `state` |
| `POST /apply` | `batchId` | `state` |
| `POST /finish` | `batchId`, `acceptedChanges` (optional) | `state` |
| `POST /undo-check` | `batchId` | `report`, `check`, `details`, `state` |
| `POST /undo` | `batchId`, `checkId` | `state` |
| `POST /cancel` | `batchId` | `state` |
| `POST /release` | `batchId`, `reason` (10 to 500 characters) | `state` |
| `POST /resume` | `batchId` | `state` |

`sources` holds at most 200 organizations, ordered by the name of the teacher.
`truncated: true` says that more of them match: tell the admin to search. `search`
matches part of the name of the teacher, the name of the organization or the e-mail,
without regard to accents and capitals. It is a `POST` that changes nothing, because
a name or an e-mail must not be in a logged path.

## State

`state.teacherEmail` tells apart two teachers of the same name. Show it on the
screen only.

`state.actions` lists the steps that work now; show buttons for those only.
`phase` says where the batch is. Everything is read from the database, so the
screen can be closed at any point and opened again, by anyone.

```text
dry-run -> checked -> apply -> settling -> to-verify -> finish -> merged
merged (or settling, to-verify) -> undo-check -> undo
        -> undo-settling -> undo-to-verify -> finish -> undone

to-verify      -> release -> released      -> resume -> settling
undo-to-verify -> release -> undo-released -> resume -> undo-settling
```

- **Nothing continues by itself.** `apply` and `undo` lock the teacher and change
  the data in one request. `finish` works from `continueAt`, 330 seconds later,
  and unlocks after checking. If nobody calls it, the teacher can read but not
  write, for as long as it takes: `teacherLocked` stays `true` and the batch stays
  first in the list. Show this clearly. `finish`, taking back and, as a last resort,
  `release` are open.
- **`interrupted` and `undo-interrupted`** mean the step is running right now or
  stopped before changing any data. Reload after a minute (`lockedAt`); then call
  the same step again or `cancel`.
- `undo-settling` and `undo-to-verify` offer no way back to the center: finish
  them.
- **The 330 seconds start when the data has moved**, not when the button was
  pressed. If the server stopped right after moving it, the first `finish`
  answers `TOO_EARLY` and starts the wait.

### Releasing the teacher without the check

`release` is for a `finish` or `undo` that cannot get through: a statement that is
too slow, or a difference that nobody can repair. It unlocks the teacher and
changes no data. It works in `to-verify` and `undo-to-verify`, so never before the
330 seconds are over (`TOO_EARLY`), and nothing in the data can stop it.

- **`released` and `undo-released` are not finished.** The data was not checked,
  and rows written late may still be in the wrong organization. Show them as open
  work, not next to `merged` and `undone`. The only action is `resume`.
- `state.release` is present in these two phases only: `releasedAt`, `releasedBy`
  (a name, or `null`), `reason`, `lastFailure` (`step`, `code`, `at`,
  `differences`, or `null` when no run failed) and `rowsLeft` (`table`, `rows`).
  `rowsLeft: null` means that counting failed or took more than 10 seconds,
  **not** that nothing is left; an empty list means that nothing is left.
- `lastFailure.differences` (`check`, `rows`, at most 100) are the differences of
  the last comparison that nobody could accept. That comparison can be older than
  the failure next to it, for example when a later `finish` died. `null` means
  that nothing has been compared since the data moved. Show it as "not known".
- `reason: null` means that the stored details cannot be read. `lastFailure` and
  `rowsLeft` are then `null` too and mean "not known". The batch is still
  released and `resume` works.
- `resume` locks the teacher again and starts a new wait of 330 seconds; then
  `finish` as usual. After a merge, taking back is open again too. While another
  batch holds the lock it answers `ANOTHER_RUN_ACTIVE`.
- The teacher worked in between. When the release was during the take-back,
  `finish` therefore also marks its differences as `acceptable` when the teacher
  can have caused them: deleted rows, removed enrollments, survey rules, and the
  bank link. A release during the merge has no effect on a later take-back: the
  teacher is locked during all of it.
- A difference that `finish` had already refused before the release stays refused
  as long as it is exactly the same: the same check, number and rows. Only
  repairing the data closes it.
- Until the batch is finished, a dry-run for the same teacher or the same center
  answers the blocker `RELEASED_MERGE_UNVERIFIED`. Merges of others can run.
- The reason is stored with the batch and never logged. Ask for a reason without
  names or contact data.

## Checks before a run

- A dry-run without blockers creates a batch and is good for 15 minutes. A new
  dry-run for the same source cancels the earlier unused batch.
- Without a batch (`state` is `null`) show `report.blockers`. For
  `LINKED_WITH_CENTER` and `REFERENCES_LEFT_BEHIND`, `report.references` names
  the columns and the counts. Use `ORG_MERGE_REFERENCE_HEADINGS` as the headings of
  `intoCenter` and `fromCenter`; the message of the blocker names them.
- `report.notices.openInvoices` and `openInvoiceAmount` are the invoices that move
  and are not fully paid: how many, and the sum still owed in VND.
- `report.notices.libraryTestsWithOwnPrompts` counts copies of library tests in
  which the teacher replaced a part. They stay private to the teacher, and the
  center gets a clean copy from the library. They are included in `privateTests`.
- `report.cost.takeBackLoad` is the size of the take-back; `TOO_MANY_ROWS` says
  that it would not fit into one batch. It is the number of rows that the batch
  handles, each row once even when several of its cells change, plus one eighth of
  the other rows of the center. Rows of a paired student count like all others.
- `studentPairs` in the answer are profiles that look like the same person. A
  `required` pair must be approved. Send the approved pairs in a new dry-run.
- `undo-check` with `report.state = "clean"` gives `check` (`checkId`,
  `expiresAt`), also good for 15 minutes. With `"manual"` it is `null`, and
  `report.reasons` says what to do first.
- `check` belongs to the report next to it. Send `check.checkId` to `undo`, and
  `check.batchId` of `dry-run` to `apply`. **Never send `state.check`:** `state` is
  read afterwards and can already hold the check of another admin, whose report
  this screen has not shown.
- `details` of `undo-check` holds names for the person who decides, at most 200
  rows per list: students who study on both sides (with their classes), new
  students who will leave the center, and invoices that are not fully paid. Show
  them on the screen only. `report` has the counts and no names.
- `report.takeBackLoad` of `undo-check` is the size of the take-back measured now,
  in the same unit; the center and the teacher's own data grow after a merge. Right
  after a merge it is a little higher than in the preview, because the merge itself
  adds rows, such as "read" marks of notifications. Later it also holds what the
  preview cannot know: new rows that go home, rows of the center that point to
  something that goes home, and the copies made for them. Rows of students who now
  study only in the center count too: they stay, but the batch looks at each. New
  vocabulary reviews of a paired student belong to the center's profile, stay there
  and do not count. Above `report.maxTakeBackLoad`, show `ORG_MERGE_LOAD_WARNING`.
  It is a warning only: a batch that is too slow changes nothing.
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
| `CHECK_EXPIRED` | no | check again |
| `CHECK_REPLACED` | no | say that someone else checked later; show `state`, then check again |
| `ANOTHER_RUN_ACTIVE` | no | open the first batch of the list and finish it |
| `WRONG_PHASE` | no | show `state`; someone else may have taken a step, for example cancelled |
| `TOO_EARLY` | no | wait until `state.continueAt` |
| `VERIFICATION_FAILED` | earlier step stays | show `differences`; the teacher stays locked |
| `LATE_ROWS_REFUSED` | earlier step stays | show `lateRows`; the teacher stays locked |
| `OUTCOME_UNKNOWN` | unknown | reload the list; `phase` tells |

### Differences and accepting them

`differences` is always the complete current list. Each entry has `check`, `rows`
and `direction`: `more` or `fewer` than when the data moved, or `changed` when the
rows are in a wrong state or changed both ways. `rows` is always positive, and its
unit depends on the check:

| `check` | `rows` counts |
| --- | --- |
| `total:invoiceAmount`, `total:transactionAmount` | money, in VND |
| `money:wallet-source`, `money:wallet-center` | credits in the wallet |
| every other `money:*` | invoices or payments |
| `packages:changed` | enrollments whose session package has another number of sessions, or is gone |
| `packages:price` | enrollments whose session package has another price |
| everything else | rows |

An entry with `acceptable: true` can come from people who deleted or edited
something during the wait: those of the center after a merge, the teacher or a
student after a take-back. It also has `seen`, a fingerprint of exactly the
rows behind it. After reading the entry, the super admin may call `finish` again
with `{ check, rows, seen }` of every entry in `acceptedChanges`.

- `finish` succeeds only when every current difference is acceptable and has a
  matching entry in this request. Otherwise it changes nothing and returns the
  complete list again, also the entries whose confirmation matched, with fresh
  `seen` values. Ask for all of them again: nothing is remembered between calls.
- An entry for a difference that is gone is ignored.
- `examples` names at most five of the rows, so that the admin knows whom to ask:
  students with their class for `students:active`, survey forms with their class for
  `surveys:enabled-rules`, students with their class for `packages:changed`, and the
  changed fields for `bank:sourceLink`. It is absent
  when nothing can be named, which is always so for `rows:*`: those rows are gone.
  It can hold names, is never logged or stored, and is not part of the confirmation.
- A difference without `acceptable` is damage and cannot be accepted. That holds
  for everything about payments, invoices and students, and after a take-back for
  everything except recordings that students deleted, unless the teacher was
  released during the take-back.
- Three cases stay damage also then:
  - a session package with another price (`packages:price`), because the app never
    changes the price of an existing package;
  - a session package that is gone while its enrollment is still there
    (`rows:session_package` and `packages:changed`, both without `acceptable`);
  - a bank link that was not given back (`bank:sourceLink`). A link that the teacher
    removed or replaced in the app is recognized by the old account in the list of
    former accounts, and is acceptable. So is an empty virtual account next to the
    old account, because the form allows it.
- What the last check before the release already found stays damage until it is
  repaired, also when the teacher deleted or changed more rows of the same kind
  since. Such an entry has `refusedBefore`: the `rows` of that earlier check. For
  example `rows: 3, refusedBefore: 1` means one row lost before the release and two
  since. After the one row is back, the other two have `acceptable: true`. The
  number does not shrink while only some of the rows are repaired.
- That earlier check remembers up to 5,000 row IDs in all. A longer list is judged by
  its count: the entry stays damage until `rows` is below `refusedBefore`.
- Damage includes `money:paid-without-payment`, an invoice that became paid without
  money. `POST /api/invoices/:id/mark-paid` would cause it, because it writes only
  the status and the method, not who did it or when. So that route answers
  `409 ORG_MERGE_UNVERIFIED` in both organizations from the move until `finish`
  has passed, also while released. For an invoice already in that state, the way
  out is in
  [the runbook](production-release-runbook.md#an-invoice-was-marked-as-paid-during-the-wait).
- For the same time, super admin actions that delete survey rows of either
  organization answer `409` with the same `code` and another sentence: deleting a
  rule, deleting a form, also a common form that carries a rule of the organization,
  and saving a form without one of its questions. Nobody could create the same row
  again, so `finish` would never pass. Changes that can be reversed are allowed.
- The accepted entries of the merge and of the take-back are both kept with the
  batch.

### What `finish` checks

| Checked | Not checked |
| --- | --- |
| no row of the teacher is left in, or points back to, the old organization | which student, class or exercise a row belongs to |
| every table still has the rows that were moved; a new row of the same parent can hide a lost one in tables without their own organization | the content of rows: scores, answers, comments, titles, dates, file keys |
| the amount of each invoice and payment, and that no payment lost its invoice | names and contact data of students and parents |
| the paid sum and status of each invoice against its payments, and that no invoice became `paid` without money | changes that the center made to its own rows |
| active enrollments and enabled survey rules, per row | |
| price and number of sessions of the package of each enrollment | the same of a package that belongs to no enrollment |
| membership and role of the teacher, their classes, bank link, wallet balance | |
| no private content lost its owner, and no common test contains a private exercise | |

The center may work during the wait, so an edited score is no reason to refuse.
Comparing two exports is the only check that finds an edited cell; on staging it
is mandatory.

`lateRows` names a table, or `table.column` for a link that would be cut, with the
number of rows and at most ten IDs. Show the IDs to the super admin; never log
them.

Two admins can work at once. `apply` and `undo` run only on the newest check:
`undo` compares `checkId` before and after it locks the teacher, and refuses when
more students would leave than that check showed. The server does not record who read
a check, so the screen must send only the `check` that came with the `details` it has
shown. The `differences` of `finish` need no such ID: `seen` comes from the same run
as the rows it stands for, and `finish` compares both again.

Repeating a step after a lost answer is safe: a step that is already done answers
200 with the current state and changes nothing.
