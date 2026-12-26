---
title: "Phase 2: Review, Docs, Ship Beta & Stable + POT"
status: todo
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Review, Docs, Ship Beta & Stable + POT

## Goal
Hoàn tất local code review, cập nhật `DESIGN.md`, `CHANGELOG.md`, journal, ship tuần tự Beta PR (`develop`) và Stable PR (`main`) theo chuẩn `--ship --both --advice`, đăng comment POT theo `<MAIN_MERGE_SHA>` và đóng issue.

## Files to Create / Modify
- Modify: `DESIGN.md`
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-05-remove-teacher-session-materials-1158.md`
- Modify: `plans/261205-1558-remove-teacher-session-materials/plan.md`

## Todo

- [x] Task 2.1: Fresh-context local code review, cập nhật `DESIGN.md`, `CHANGELOG.md`, journal, check Phase 1 (`ak plan check`) và chạy Kongming checkpoint 3
- [x] Task 2.2: Finalize plan status (`completed`) cho ship commit, Ship Beta PR vào `develop` (`Relates to #1158`), `/ak-review-pr --fix --reply --advice`, gắn `ready to ship beta`, merge & chờ `CI` + `Deploy Staging` xanh
- [x] Task 2.3: Tạo nhánh release từ `origin/main`, cherry-pick commit Beta, ship Stable PR vào `main` (`Closes #1158`), `/ak-review-pr --fix --reply --advice`, gắn `ready to ship stable`, merge & chờ `CI` + `Deploy Production` xanh
- [x] Task 2.4: Đóng plan index (`ak plan close`), đăng comment POT với 6 ảnh permalink theo `<MAIN_MERGE_SHA>` và đóng issue `#1158`

## Tasks & Steps

### Task 2.1 — Local review, docs, journal & pre-ship advice checkpoint
- **Goal:** Đảm bảo thay đổi sạch về chất lượng code, tài liệu đồng bộ và đã qua kiểm duyệt `kongming` trước khi commit/push.
- **Target files and symbols:** `DESIGN.md` (mục `#391`), `CHANGELOG.md` (mục `## 2026-12-05`), `plans/journals/2026-12-05-remove-teacher-session-materials-1158.md`, `plans/261205-1558-remove-teacher-session-materials/phase-01-start.md`.
- **Steps:**
  1. Spawn `code-reviewer` kiểm tra toàn bộ diff pending (`git diff origin/develop` + untracked files) và xử lý mọi finding Critical/Important nếu có.
  2. Cập nhật `DESIGN.md` dưới mục `## Lệch có chủ đích so với design v2 — trang chi tiết lớp teacher (#391)` ghi nhận bỏ khối mở rộng `Tài liệu:` / `Mục tiêu:` và chevron toggle.
  3. Cập nhật `CHANGELOG.md` dưới `## 2026-12-05` → `### Changed`.
  4. Tạo journal kỹ thuật tại `plans/journals/2026-12-05-remove-teacher-session-materials-1158.md`.
  5. Đánh dấu Phase 1 xong bằng `ak plan check plans/261205-1558-remove-teacher-session-materials/phase-01-start.md` và cập nhật trạng thái đang chạy: `ak plan update teacher-os/261205-1558 --status in-progress` (chưa chuyển `completed` tới bước ship commit ở Task 2.2).
  6. Chạy lại `pnpm exec biome check .` và `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
  7. Spawn `kongming` (`Model="pro"`) cho Checkpoint 3 (post-review / pre-ship go/no-go).
- **Success criteria:** Không còn finding Critical/Important, docs & Phase 1 status chuẩn xác, lint + typecheck pass, Kongming cho `GO`.
- **Verify:** `pnpm exec biome check .` exits 0; `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` exits 0; `ak plan status plans/261205-1558-remove-teacher-session-materials` reports `in-progress` với Phase 1 checked.

### Task 2.2 — Beta Stage (`develop`)
- **Goal:** Finalize plan files cho ship commit (theo `ak-ship` Step 9b), mở Beta PR từ `vinh19410/remove-teacher-session-materials` vào `develop`, hoàn tất review/reply/advice, merge squash và đợi `CI` + `Deploy Staging` xanh.
- **Target files and symbols:** Git branch `vinh19410/remove-teacher-session-materials` → `develop`.
- **Steps:**
  1. `git fetch origin develop && git merge origin/develop --no-edit` (nếu có commit mới trên `develop`, chạy lại affected checks).
  2. Theo `ak-ship` Step 9b (`plan-state-files-first.md`), chạy `ak plan check plans/261205-1558-remove-teacher-session-materials/phase-02-review-docs-ship-both.md` và `ak plan update teacher-os/261205-1558 --status completed` ngay trước khi stage ship commit (chưa chạy `ak plan close`).
  3. Stage chỉ các file sở hữu của task, kiểm tra `git diff --cached` không có secret/unrelated edits, commit conventional (`refactor(web): remove expandable materials and objectives section from teacher session cards (#1158)`) và `git push -u origin vinh19410/remove-teacher-session-materials`.
  4. Tạo Beta PR (`--base develop`) bằng tiếng Việt theo `ak-ship/references/pr-template.md`, dùng `Relates to #1158` (KHÔNG dùng `Closes #...`). Chạy `ak plan update teacher-os/261205-1558 --linked-pr <BETA_PR_NUM>`.
  5. Theo dõi `gh pr checks <BETA_PR_NUM> --watch`, chạy PR review (`code-reviewer`), chạy Kongming pre-reply & pre-merge checkpoints, post formal review (self-PR `COMMENT` fallback), gắn label `ready to ship beta` cho PR & issue, gỡ `in progress`.
  6. Sau khi Beta PR checks xanh, chạy Kongming mandatory post-PR-CI-green review và post comment lên Beta PR + `#1158`.
  7. Merge Beta PR (`gh pr merge <BETA_PR_NUM> --squash`), ghi nhận `<BETA_MERGE_SHA>`, sau đó poll `gh run list --branch develop --commit <BETA_MERGE_SHA>` tới khi xuất hiện đủ **2 workflow** (`CI` và `Deploy Staging`) và chạy `gh run watch <run-id> --exit-status` cho từng run tới khi cả hai đạt `completed` + `success`.
- **Success criteria:** Beta PR merged và cả workflow `CI` lẫn `Deploy Staging` cho `<BETA_MERGE_SHA>` trên `develop` đều đạt `completed` + `success`.
- **Verify:** `gh run list --branch develop --commit <BETA_MERGE_SHA> --json name,status,conclusion` cho thấy cả `CI` và `Deploy Staging` đều có `status: "completed"` và `conclusion: "success"`.

### Task 2.3 — Stable Stage (`main`)
- **Goal:** Tạo PR phát hành sạch vào `main` chỉ mang commit của issue này, qua đủ `quality` + 6-shard `e2e.yml` + review/advice, merge squash và đợi `CI` + `Deploy Production` xanh.
- **Target files and symbols:** Git branch `release/1158-remove-teacher-session-materials-main` → `main`.
- **Steps:**
  1. `git fetch origin main develop && git checkout -b release/1158-remove-teacher-session-materials-main origin/main && git cherry-pick <BETA_MERGE_SHA>`.
  2. Kiểm tra `git log origin/main..HEAD --oneline` chỉ có đúng 1 commit. Nếu có conflict (ví dụ `CHANGELOG.md` hoặc `DESIGN.md` do PR khác vừa vào `develop`), giải quyết chỉ giữ nội dung `origin/main` + thay đổi của `#1158`, chạy lại `pnpm exec biome check .` và `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
  3. Push nhánh release và tạo Stable PR (`--base main`) dùng `Closes #1158` và liên kết Beta PR `#<BETA_PR_NUM>`.
  4. Theo dõi `gh pr checks <STABLE_PR_NUM> --watch` (`CI` + 6 shards `E2E`), chạy PR review + Kongming pre-reply & pre-merge checkpoints, post formal review, gắn `ready to ship stable` cho PR & issue, gỡ `ready to ship beta`.
  5. Sau khi Stable PR checks xanh, chạy Kongming mandatory post-PR-CI-green review và post comment lên Stable PR + `#1158`.
  6. Merge Stable PR (`gh pr merge <STABLE_PR_NUM> --squash`), ghi nhận `<MAIN_MERGE_SHA>`, sau đó poll `gh run list --branch main --commit <MAIN_MERGE_SHA>` tới khi xuất hiện đủ **2 workflow** (`CI` và `Deploy Production`) và chạy `gh run watch <run-id> --exit-status` cho từng run tới khi cả hai đạt `completed` + `success`.
- **Success criteria:** Stable PR merged và cả `CI` lẫn `Deploy Production` (gồm `quality`, 6-shard `e2e`, deploy + smoke checks) trên `main` đều đạt `completed` + `success`.
- **Verify:** `gh run list --branch main --commit <MAIN_MERGE_SHA> --json name,status,conclusion` cho thấy cả `CI` và `Deploy Production` đều có `status: "completed"` và `conclusion: "success"`.

### Task 2.4 — Đóng plan index, đăng POT cuối cùng & đóng issue
- **Goal:** Hoàn tất sổ sách (`ak plan close`), đăng bằng chứng POT dùng `<MAIN_MERGE_SHA>` permalinks và xác nhận issue `#1158` đã đóng.
- **Target files and symbols:** GitHub issue `#1158`, `ak` plan index.
- **Steps:**
  1. Chạy `ak plan close teacher-os/261205-1558`.
  2. Xác nhận 6 file ảnh POT tồn tại tại `<MAIN_MERGE_SHA>` (`git fetch origin main && git cat-file -e <MAIN_MERGE_SHA>:plans/reports/1158-...`).
  3. Đăng comment POT lên `#1158` (`gh issue comment 1158 --body-file /tmp/pot.md`) kèm link Beta PR, Stable PR, runs CI/Staging/Prod, bảng kết quả test/gates và 6 ảnh nhúng theo `<MAIN_MERGE_SHA>`.
  4. Xác nhận comment và trạng thái issue qua `gh issue view 1158 --json state,labels,comments` (đóng issue nếu chưa tự đóng, gắn `shipped` nếu cần).
  5. Dọn về nhánh `vinh19410/remove-teacher-session-materials` với working tree sạch và kiểm tra không còn process e2e nào treo.
- **Success criteria:** Issue `#1158` ở trạng thái `CLOSED`, chứa comment POT hợp lệ với 6 ảnh link tới `<MAIN_MERGE_SHA>`, và plan index ở trạng thái `closed`.
- **Verify:** `gh issue view 1158 --json state --jq .state` trả về `CLOSED` và `git status` sạch.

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
