# Phase 2: Docs, review, and ship beta

## Overview
- Thực hiện review code local bằng subagent `code-reviewer` độc lập, sửa mọi phát hiện Critical/Important (nếu có) và tham vấn `kongming`.
- Cập nhật tài liệu `DESIGN.md`, `CHANGELOG.md` (`[Unreleased]`), và journal.
- Mở PR beta nhắm `develop`, review/fix/reply, chạy mandatory `kongming` post-PR gate, gắn label `ready to ship beta`, merge vào `develop`, theo dõi `CI` và `Deploy Staging` đến khi xanh, và đăng comment POT lên issue #1178.

## Tasks

### Task 2.1 — Local code review and test audit
- **Goal:** Rà soát diff bằng subagent `code-reviewer` độc lập (read-only) và xử lý triệt để mọi finding Critical/Important.
- **Target files and symbols:** Toàn bộ `git diff origin/develop` trong worktree.
- **Steps:**
  1. Spawn `code-reviewer` review `git diff origin/develop` về correctness, strict weak ordering, React hook deps, regressions và chất lượng test.
  2. Khắc phục mọi phát hiện Critical/Important và chạy lại gate bị ảnh hưởng.
  3. Spawn `kongming` checkpoint sau review local.
- **Success criteria:** 0 Critical / 0 Important unresolved findings; `kongming` xác nhận go.
- **Verify:** `PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$PATH" bash -lc 'pnpm --filter web exec vitest run src/components/vocab/ && pnpm check-types && pnpm exec biome check .'` exits 0.

### Task 2.2 — Docs sync (beta mode) and journal
- **Goal:** Ghi nhận quy ước sắp xếp #1178 vào `DESIGN.md`, `CHANGELOG.md` và journal (nếu không opt-out).
- **Target files and symbols:**
  - `DESIGN.md` (mục `## Thư mục bộ từ vựng giáo viên (VocabDeckList) (#1164)`)
  - `CHANGELOG.md` (mục `[Unreleased]`)
  - `plans/journals/261229-1178-teacher-vocab-lesson-sort.md` (nếu `journal.auto` không phải `false`)
- **Steps:**
  1. Bổ sung 1 bullet tiếng Việt ngắn gọn vào `DESIGN.md` mô tả quy ước sắp xếp #1178.
  2. Bổ sung 1 bullet tiếng Việt vào `CHANGELOG.md` (không bump `package.json` version cho PR beta).
  3. Kiểm tra `ak config prefs resolve --json` cho `journal.auto`; nếu không `false` thì ghi journal.
- **Success criteria:** Tài liệu đồng bộ với code; không chạm ngoài phạm vi.
- **Verify:** `PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$PATH" pnpm exec biome check .` exits 0.

### Task 2.3 — Ship beta PR, merge, watch CI/staging, and post POT
- **Goal:** Đưa thay đổi lên `develop`, hội tụ CI + Deploy Staging, đóng plan trong index và đăng POT lên issue #1178.
- **Target files and symbols:** Git branch `fix/1178-teacher-vocab-lesson-sort`, GitHub PR nhắm `develop`, GitHub issue `#1178`.
- **Steps:**
  1. `git fetch origin develop && git merge origin/develop` (nếu kéo thêm commit mới thì re-run test + check-types + biome).
  2. Spawn `code-reviewer` read-only cho merge-risk card (Step 5b) và spawn `kongming` checkpoint trước commit/PR.
  3. Đánh dấu phase hoàn tất (`ak plan check`), `ak plan update --status completed`, stage đúng file sở hữu, commit `fix(web): sort teacher vocab decks by class and lesson order (#1178)`, push và tạo PR nhắm `develop` kèm `Refs #1178`.
  4. Liên kết PR (`ak plan update --linked-pr <pr-number>`).
  5. Chờ `gh pr checks <pr-number> --watch` xanh; chạy review PR + reply; chạy mandatory `kongming` post-PR gate và đăng comment lên cả PR lẫn issue #1178.
  6. Gắn label `ready to ship beta` lên PR & issue #1178, gỡ `in progress`.
  7. Merge PR (`gh pr merge <pr-number> --squash --delete-branch`), theo dõi `CI` và `Deploy Staging` cho merge commit SHA đến khi xanh.
  8. Chạy `ak plan close`, đăng comment POT tiếng Việt lên issue #1178 và xác minh qua `gh issue view 1178 --comments`.
- **Success criteria:** PR đã merge vào `develop`, `CI` và `Deploy Staging` terminal green, comment POT đã hiện trên issue #1178.
- **Verify:** `gh pr view <pr-number> --json state,mergeCommit` returns `state: "MERGED"` and `gh run list --branch develop --commit <merge-sha> --json status,conclusion` reports `conclusion: "success"` for CI and Deploy Staging runs (or documents exact external blocker).

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
