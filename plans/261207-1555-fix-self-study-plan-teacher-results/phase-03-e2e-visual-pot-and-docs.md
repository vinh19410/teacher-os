---
phase: 3
title: "Phase 3: E2E, Visual POT, Docs & Gates"
status: completed
priority: P1
effort: "1h"
dependencies: [2]
---

# Phase 3: E2E, Visual POT, Docs & Gates

## Goal

Kiểm chứng luồng đầu-cuối qua spec E2E `study-pack.spec.ts`, chụp ảnh POT 3 viewport + light/dark không tràn ngang, cập nhật tài liệu kiến trúc và chạy đủ bộ quality gates local.

## Files to Create / Modify

- Modify: `apps/e2e/specs/study-pack.spec.ts`
- Modify: `docs/system-architecture.md`
- Create: `plans/reports/<issue>-self-study-results-*.png` (via E2E `CAPTURE_POT_ISSUE`)

## Tasks & Steps

### Task 3.1 — Extend E2E spec and capture 3-viewport POT screenshots
- **Goal:** Xác minh luồng giáo viên mở kết quả Self Study Plan -> xem bài làm -> quay về Self Study Plan và kiểm tra reflow 1440/768/375/320px light/dark.
- **Target files and symbols:** `apps/e2e/specs/study-pack.spec.ts`.
- **Steps:**
  1. Ở cuối test 1 của `study-pack.spec.ts`, bấm `"Xem kết quả"` trên Day 1, kiểm tra Modal hiển thị `STUDENT_1_NAME` (`Tự chấm · 1/1`, link `"Xem bài làm"`) và `STUDENT_2_NAME` (`Chưa nộp`).
  2. Chụp ảnh POT theo `CAPTURE_POT_ISSUE` ở 3 viewport (1440×900, 768×1024, 375×812) × light/dark và check 320px reflow không tràn ngang.
  3. Bấm `"Xem bài làm"` -> kiểm tra `auto-submission-view` + `auto-submission-score` = `1/1`, bấm `"Về Self Study Plan"` -> xác nhận quay về `?tab=study-pack&assignmentId=` và Modal tự mở lại đúng Day 1.
- **Success criteria:** Spec `study-pack.spec.ts` pass sạch trên port 8100–8105 và ảnh POT sắc nét, không lỗi hiển thị.
- **Verify:** `CAPTURE_POT_ISSUE=<ISSUE_NUM> E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e apps/e2e/specs/study-pack.spec.ts` exits 0.

### Task 3.2 — Update docs and run full local quality gates
- **Goal:** Đồng bộ `docs/system-architecture.md` (beta mode) và xác nhận toàn bộ lint/typecheck/unit tests/design:compare xanh.
- **Target files and symbols:** `docs/system-architecture.md`.
- **Steps:**
  1. Bổ sung mô tả `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` và luồng xem bài Self Study Plan từ `ClassStudyPackSection` vào `docs/system-architecture.md`.
  2. Chạy `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter @teacher-os/api test`, `pnpm --filter server test`, `pnpm --filter web test`, và `pnpm design:compare`.
  3. Spawn `kongming` cho Checkpoint #3 (Post-implementation & Verification).
- **Success criteria:** Mọi local gate và visual check exit 0; Kongming xác nhận Go.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter web test && pnpm design:compare` exits 0.

## Verification

- `CAPTURE_POT_ISSUE=<ISSUE_NUM> E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e apps/e2e/specs/study-pack.spec.ts` exits 0.
- `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter web test && pnpm design:compare` exits 0.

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
