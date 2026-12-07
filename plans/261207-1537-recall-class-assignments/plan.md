---
title: "Cho phép giáo viên thu hồi bài tập đã giao dư/giao trùng"
description: "Bổ sung API DELETE /api/classes/:id/assignments/:assignmentId (guard 0 bài đã nộp nguyên tử, xoá bản nháp dở & media R2, thu hồi âm thầm notification_record), trường inProgressCount trong kernel snapshot, modal xác nhận dùng chung RecallClassAssignmentModal và nút Thu hồi trên 3 bề mặt giáo viên."
status: completed
priority: P1
effort: "4h"
issue: 1217
branch: vinh19410/feat-recall-assignments
tags: [feature, fullstack, web, server, api, assignments]
created: 2026-12-07
---

# Cho phép giáo viên thu hồi bài tập đã giao dư/giao trùng

## Overview

Khi giáo viên lỡ giao dư hoặc giao trùng đề bài tập cho lớp học (ví dụ 2 lượt giao cùng đề trong `Bài đã giao lớp này`), hệ thống hiện chưa có thao tác thu hồi lượt giao nhầm. Kế hoạch này bổ sung đầy đủ luồng thu hồi an toàn với **0 DB migration** và **0 thay đổi schema**:

- **Chặn khi đã có học viên nộp bài (`409 ASSIGNMENT_HAS_SUBMISSIONS`):** Cho phép thu hồi khi `0` học viên đã nộp (kể cả khi có học viên đang làm dở `in_progress`, hiển thị cảnh báo màu amber trong modal xác nhận trước khi xoá bản nháp). Khi có `>= 1` học viên đã nộp (trên `class_assignment_target.submitted_at` hoặc `quiz_attempt` `mode='assignment'`, `status='submitted'`, loại trừ `demo-student:%`), chặn thu hồi ở cả UI lẫn nguyên tử ở tầng SQL.
- **Thu hồi âm thầm (Silent recall):** Gỡ bài khỏi danh sách học viên, huỷ email giao bài đang xếp hàng/lỗi (`queued`/`failed`) và xoá thông báo `in_app` đơn lẻ, đồng thời chuyển các bản ghi `sent`/`read` có kênh `email,in_app` sang `email` để ẩn link chết trong hộp thư học viên mà vẫn giữ nguyên audit log email đã gửi; không gửi thông báo/email mới.
- **3 bề mặt UI dùng chung 1 modal & 1 endpoint:** Đặt nút `"Thu hồi"` trên từng bài (khi `0` đã nộp và người dùng có quyền `canPublishGrade`) tại:
  1. `Bài đã giao lớp này` (`apps/web/src/components/classes/class-assignments-tab.tsx`)
  2. `Bài tập đã giao cho buổi này` trong `SessionMaterialsModal` (`apps/web/src/components/class-detail/session-materials-modal.tsx`)
  3. Tab `Lịch sử giao` trong `PromptPreviewPanel` (`apps/web/src/components/assignments/prompt-preview-panel.tsx`)

## Locked Decisions & Non-Goals

- **Submission guard (A1):** Chặn thu hồi khi `>= 1` học viên đã nộp bài (`409 ASSIGNMENT_HAS_SUBMISSIONS`); cho phép thu hồi khi `0` đã nộp (kể cả có bản nháp đang làm dở `in_progress`, cảnh báo rõ trong modal).
- **UI entry points (A2):** Đặt nút `"Thu hồi"` trên từng lượt giao ở cả 3 bề mặt (`ClassAssignmentsTab`, `SessionMaterialsModal`, tab `Lịch sử giao` của `PromptPreviewPanel`), dùng chung 1 modal xác nhận `RecallClassAssignmentModal` và 1 endpoint `DELETE /api/classes/:id/assignments/:assignmentId`.
- **Notification handling (A3):** Thu hồi âm thầm — không gửi thông báo mới; dọn `notification_record` của `event_type='assignment_published'`, `ref_type='class_assignment'`, `ref_id=assignmentId`.
- **Explicit Non-Goals:**
  - Không thêm DB migration hay thay đổi schema Drizzle.
  - Không đụng tới bài tập thuộc Self Study Plan (`classStudyPackId IS NOT NULL` → trả `404` anti-oracle).
  - Không xoá/sửa đề gốc `assignment_prompt` trong Ngân hàng bài tập hay `quiz_explanation_cache`.
  - Không làm chọn nhiều để thu hồi hàng loạt và không thêm MCP tool.
  - Không chạy full E2E suite ở local (`AGENTS.md`); không bump version `package.json`.

## Architecture & Invariants

```mermaid
flowchart TD
    S1["ClassAssignmentsTab (Bài đã giao lớp này)"] --> Modal["RecallClassAssignmentModal"]
    S2["SessionMaterialsModal (Bài tập đã giao cho buổi này)"] --> Modal
    S3["PromptPreviewPanel (Tab Lịch sử giao)"] --> Modal
    Modal --> Bus["DataProvider / kernelCommand (DELETE)"]
    Bus --> Route["DELETE /api/classes/:id/assignments/:assignmentId"]
    Route --> Svc["class-assignment-service.ts: recallClassAssignment"]
    Svc --> Batch["1 db.batch + canRecallGuard: quiz_attempt_annotation -> ai_grading_draft -> quiz_attempt -> class_assignment_target -> notification_record -> class_assignment"]
    Batch --> R2["MediaStore.delete(mediaKey) (runInBackground / await in tests)"]
```

- **TOCTOU & FK Cascade Safety:** Kiểm tra điều kiện `canRecallGuard` (thuộc org + lớp + `class_study_pack_id IS NULL` + chưa có target/attempt nộp bài) gắn trực tiếp vào mọi câu `DELETE`/`UPDATE` trong 1 `db.batch` duy nhất, xoá tường minh theo thứ tự bảng con → cha, không phụ thuộc `ON DELETE CASCADE` và không dùng `inArray` vượt ngưỡng 100 bind params của D1.
- **Accessible Name Isolation:** Trong `ClassAssignmentsTab`, nút `"Thu hồi"` là sibling của `<button aria-expanded>` (không lồng nút trong nút) và **không** chứa `ca.title` trong accessible name (dùng `aria-describedby` trỏ vào title/meta) để không làm trùng với matcher `getByRole("button", { name: /<title>/ })` của các test hiện có.
- **R2 Cleanup vs 15s Timeout:** Dùng `deps.runInBackground` (`waitUntil`) ở production để dọn file `mediaKey` Speaking nháp ở nền; `await` đồng bộ khi `runInBackground` vắng mặt trong test.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Contracts, Snapshot inProgressCount & Atomic Server Recall](./phase-01-contracts-and-server-recall.md) | Completed |
| 2 | [Phase 2: Web Store, Shared Modal & 3 UI Surfaces](./phase-02-web-store-modal-and-ui-surfaces.md) | Completed |
| 3 | [Phase 3: Targeted E2E, Visual Audit, Docs & Dual-Stage Ship](./phase-03-qa-e2e-visual-audit-docs-and-dual-ship.md) | Completed |

## Validation Log

### Session — 2026-12-07 (Validate & Red-Team Gate via `research` subagent)
- Verified all referenced file paths, Drizzle schemas (`class_assignment`, `class_assignment_target`, `quiz_attempt`, `quiz_attempt_annotation`, `ai_grading_draft`, `notification_record`), contracts (`packages/api/src/contracts.ts`), test suites (`class-assignments-tab.test.tsx`, `class-assignments.test.ts`, `session-materials-modal.test.tsx`, `index-drawer.test.tsx`), and `Modal` stacking (`openModalStack`).
- Accepted and applied all 9 findings across `plan.md`, `phase-01`, and `phase-02`.

## Red Team Review

### Session — 2026-12-07
**Reviewer:** Fresh-context `research` subagent (`3ab3201e`) across Path/Symbol Verification, DB/D1/Security/Race Conditions, and Frontend/A11y/State/Test Regression lenses.
**Findings:** 9 accepted (1 Critical, 4 High, 3 Medium, 1 Low), 0 rejected.

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `snapshot.ts` đếm `inProgressCount` cần join đủ `(orgId, assignmentId, studentId)` + `isNull(classAssignmentTarget.submittedAt)` + `groupBy` tại cuối `baseQueries` (tránh tích Đề-các) | Critical | Accept | `phase-01` |
| 2 | `SessionMaterialsModal` tính `doneCount` chỉ kiểm tra `submittedAt !== null` — chuyển sang `isSubmissionTargetSubmitted(t)` (`submittedAt !== null || attemptId != null`) khớp cửa sổ flip-first | High | Accept | `phase-02` |
| 3 | `class-assignments-tab.test.tsx` mock `useData()` thiếu `dispatch`/`refresh`, và `class-assignments.test.ts` dùng `.toEqual` strict → bổ sung mock và spread `inProgressCount` có điều kiện | High | Accept | `phase-02` |
| 4 | Thêm `CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND` (`404`) vào `contracts.ts` + `useKernelFormSubmit`; 3 bề mặt giữ snapshot `recallTarget` trong state (không tra `.find()` từ store) và gọi `submit.reset()` khi mở/đổi item | High | Accept | `phase-01`, `phase-02` |
| 5 | `ClassAssignmentsTab`: tách `canRecall` khỏi `classGroup.status === "paused"`, không dùng `position: absolute` hay `opacity-0` cho nút `"Thu hồi"`, giữ `flex-col` (`#1196`) và isolated accessible name `"Thu hồi"` | High | Accept | `phase-02` |
| 6 | Xử lý trả focus tường minh (`onRecalled`) cho `SessionMaterialsModal` và `PromptPreviewPanel` / mobile drawer khi nút `"Thu hồi"` bị unmount sau `refresh()` | Medium | Accept | `phase-02` |
| 7 | `quiz_attempt_annotation` & `ai_grading_draft` xoá qua subquery `quizAttempt.id`; bảng con xoá sạch cả `demo-student:%`; `notification_record` match kênh bằng `instr(',' \|\| channels \|\| ',', ',in_app,') > 0` / `',email,'` | Medium | Accept | `phase-01` |
| 8 | Parse `deletedDraftCount` trong `KernelWriteEnvelope` / `KernelCommandPayload` (`repos/kernel.ts`); thống nhất check `ctx.role !== undefined && !canPublishGrade(ctx.role)` trong `kernel.ts` | Medium | Accept | `phase-01`, `phase-02` |
| 9 | Giữ optional prop `className?` (`SessionMaterialsModal`), `onRecallAssignment?` (`PromptPreviewPanel`), không thêm `aria-live="polite"`, hỗ trợ `0/0` targets | Low | Accept | `phase-02` |

## Success Criteria

- [x] `packages/api`, `apps/server`, `apps/web` TDD unit & integration tests pass.
- [x] Targeted E2E `apps/e2e/specs/class-assign.spec.ts` passes với port override `8100..8105` + screenshot 3 viewport (`1440×900`, `768×1024`, `375×812`) Light/Dark sạch overflow & overlap.
- [x] Full local gates (`pnpm check`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm test`, `pnpm design:compare`) pass 100%.
- [x] Local `code-reviewer` + `DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md` cập nhật.
- [ ] Beta PR merged vào `develop` (CI & Staging Deploy green), clean cherry-pick Stable PR merged vào `main` (CI, E2E & Prod Deploy green), POT comment đăng đầy đủ trên GitHub issue.

<!-- slug: recall-class-assignments -->
