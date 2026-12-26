# Phase 03 — Review, Ship Beta, Merge & POT

## Goal

Hoàn tất local code review, cập nhật `CHANGELOG.md` và journal, tạo PR vào `develop`, review/fix/reply PR + post-PR `kongming` review gate, gắn nhãn `ready to ship beta`, merge vào `develop`, theo dõi CI + `Deploy Staging` xanh, đóng plan và đăng comment POT theo commit SHA lên issue #967.

## Files to Create or Modify

- `CHANGELOG.md`
- `plans/journals/2026-11-30-hide-teacher-personal-email-967.md`
- `plans/261130-1325-967-hide-teacher-personal-email/plan.md`

## Tasks & Steps

### Task 3.1 — Local code review (`code-reviewer` + `kongming` checkpoint)
- **Goal:** Đảm bảo không còn finding mức Critical hoặc Important trước khi ship.
- **Target files and symbols:** Toàn bộ `git diff` hiện tại.
- **Steps:**
  1. Spawn subagent `code-reviewer` với fresh context để review toàn bộ diff đối chiếu issue #967, `REVIEW.md`, `DESIGN.md`, `AGENTS.md`.
  2. Sửa toàn bộ Critical/Important findings (nếu có) và chạy lại các gate liên quan.
  3. Spawn `kongming` cho checkpoint `advice: post-local-review`.
- **Success criteria:** Review verdict sạch Critical/Important.
- **Verify:** `pnpm exec biome check . && pnpm check-types` exits 0 after any review fixes.

### Task 3.2 — Finalize changelog, journal, plan status & ship beta PR
- **Goal:** Đồng bộ `origin/develop`, cập nhật `CHANGELOG.md`, journal, plan status, commit và tạo PR vào `develop`.
- **Target files and symbols:** `CHANGELOG.md`, `plans/journals/2026-11-30-hide-teacher-personal-email-967.md`, `plans/261130-1325-967-hide-teacher-personal-email/plan.md`.
- **Steps:**
  1. Chạy `git fetch origin develop && git merge origin/develop` (nếu kéo thêm commit mới thì chạy lại gates).
  2. Thêm mục Fixed cho issue #967 dưới `## 2026-11-30` trong `CHANGELOG.md`. Không bump `package.json`.
  3. Viết journal `plans/journals/2026-11-30-hide-teacher-personal-email-967.md` (nếu `ak config prefs resolve` không opt-out).
  4. Cập nhật `status: completed` trong `plan.md` (và `ak plan update --status completed` nếu có).
  5. Spawn `kongming` checkpoint `advice: pre-ship`.
  6. Kiểm tra `git status`, stage các file thuộc task, commit theo conventional commit (`fix(student,server,api): stop exposing teacher login email on student class views (#967)`), push lên `origin`, tạo PR vào `develop` bằng tiếng Việt (`gh pr create --base develop ...`), liên kết PR với plan index (`ak plan update --linked-pr <pr>` nếu có).
- **Success criteria:** PR mở trên `develop`, chứa đầy đủ summary, kiểm chứng và liên kết #967.
- **Verify:** `gh pr view --json number,url,baseRefName,state` exits 0 with `baseRefName: "develop"` and `state: "OPEN"`.

### Task 3.3 — PR checks, review/reply, mandatory `kongming` post-PR gate & ready label
- **Goal:** PR checks terminal xanh, review/reply hoàn tất, có nhận xét từ `kongming` trên PR & issue #967, và gắn label `ready to ship beta`.
- **Target files and symbols:** PR và Issue #967 trên GitHub.
- **Steps:**
  1. Theo dõi checks với `gh pr checks <pr> --watch`.
  2. Thực hiện review diff PR, fix nếu có finding mới, và post review/comment lên PR.
  3. Khi checks đã xanh, spawn `kongming` (`advice: post-pr-review`) đánh giá toàn bộ implementation và đăng nhận xét + bước tiếp theo lên **cả PR và Issue #967**.
  4. Gắn label `ready to ship beta` lên PR và Issue #967; gỡ `in progress` và `ready to cook` khỏi Issue #967.
- **Success criteria:** PR checks xanh, có comment review + comment `kongming` trên PR và Issue #967, label `ready to ship beta` đã gắn.
- **Verify:** `gh pr checks <pr>` shows all checks passing and `gh issue view 967 --json labels` contains `ready to ship beta`.

### Task 3.4 — Merge to `develop`, watch CI/Staging, close plan & post POT
- **Goal:** Merge PR vào `develop`, xác nhận CI + Deploy Staging xanh, đóng plan trong index và đăng POT có ảnh permalink theo merge SHA lên issue #967.
- **Target files and symbols:** PR, branch `develop`, Issue #967.
- **Steps:**
  1. Kiểm tra merge method (`gh repo view --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed`) và merge bằng `gh pr merge <pr> --squash`.
  2. Lấy merge commit SHA (`gh pr view <pr> --json mergeCommit --jq .mergeCommit.oid`).
  3. Watch toàn bộ runs trên `develop` cho merge commit đó (`gh run list --branch develop --commit <sha>` và `gh run watch <id>`).
  4. Đóng plan index bằng `ak plan close` (nếu có trong index; không xóa file plan).
  5. Kiểm tra ảnh `plans/reports/967-*.png` tồn tại trong `<sha>`, đăng comment POT tiếng Việt kèm permalink SHA lên Issue #967 qua `gh issue comment 967 --body-file ...`, kiểm tra lại bằng `gh issue view 967 --comments`.
- **Success criteria:** Merge thành công, CI & Deploy Staging trên `develop` xanh, comment POT đầy đủ ảnh và SHA hiển thị đúng trên Issue #967.
- **Verify:** `gh issue view 967 --comments` shows the POT comment with valid SHA permalinks and `gh run list --branch develop --commit <sha> --json status,conclusion` shows all runs `completed` / `success`.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
