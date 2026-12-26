---
phase: 2
title: "Phase 2: Web Modal and Back Navigation"
status: completed
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Web Modal and Back Navigation

## Goal

Cho phép giáo viên mở Modal danh sách nộp bài từng ngày từ `ClassStudyPackSection` (single-DOM responsive 0 tràn ngang), chuyển sang `/grading/$attemptId?from=study-pack` và quay lại đúng tab Self Study Plan + ngày học vừa xem.

## Files to Create / Modify

- Modify: `apps/web/src/lib/repos/study-pack.ts`
- Modify: `apps/web/src/components/ui/modal.tsx`
- Modify: `apps/web/src/components/ui/modal.test.tsx`
- Modify: `apps/web/src/components/classes/class-study-pack-section.tsx`
- Modify: `apps/web/src/components/classes/class-study-pack-section.test.tsx`
- Modify: `apps/web/src/routes/_auth/classes/$classId.tsx`
- Modify: `apps/web/src/routes/_auth/classes/$classId.test.tsx`
- Modify: `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- Modify: `apps/web/src/routes/_auth/grading/index.test.tsx`

## Tasks & Steps

### Task 2.1 — TDD Red Phase: Add failing web unit tests
- **Goal:** Viết trước các unit test cho Modal `size="lg"`, `ClassStudyPackSection` modal kết quả học viên + single-DOM + `initialAssignmentId`, `?tab=study-pack&assignmentId=` ở `$classId.tsx`, và `from=study-pack` ở `$attemptId.tsx`.
- **Target files and symbols:** `apps/web/src/components/ui/modal.test.tsx`, `apps/web/src/components/classes/class-study-pack-section.test.tsx`, `apps/web/src/routes/_auth/classes/$classId.test.tsx`, `apps/web/src/routes/_auth/grading/index.test.tsx`.
- **Steps:**
  1. Thêm test `size="lg"` (`max-w-2xl`) trong `modal.test.tsx`.
  2. Cập nhật `vi.mock("@/lib/repos/study-pack")` trong `class-study-pack-section.test.tsx` và thêm test cho nút `"Xem kết quả"` / `"Xem danh sách"`, Modal hiển thị đã nộp/trễ/flip-first/chưa nộp/quá hạn, link `/grading/$attemptId?from=study-pack`, retry lỗi, và `initialAssignmentId`.
  3. Thêm test `validateClassDetailSearch` + render `?tab=study-pack&assignmentId=ca-1` trong `$classId.test.tsx`.
  4. Thêm assertion `from: "study-pack"` -> link `"Về Self Study Plan"` trong `grading/index.test.tsx`.
- **Success criteria:** Test mới fail vì tính năng UI/route chưa được triển khai.
- **Verify:** `pnpm --filter web test src/components/classes/class-study-pack-section.test.tsx src/components/ui/modal.test.tsx src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/grading/index.test.tsx` exits non-zero.

### Task 2.2 — Implement repo client, Modal size="lg", and ClassStudyPackSection submissions Modal
- **Goal:** Triển khai client API, `Modal size="lg"`, và UI single-DOM responsive + Modal danh sách nộp bài trong `ClassStudyPackSection`.
- **Target files and symbols:** `apps/web/src/lib/repos/study-pack.ts` (`fetchClassStudyPackAssignmentSubmissions`), `apps/web/src/components/ui/modal.tsx` (`ModalProps`, `Modal`), `apps/web/src/components/classes/class-study-pack-section.tsx` (`ClassStudyPackSection`).
- **Steps:**
  1. Thêm `signal?: AbortSignal` cho `requestJson` và export `fetchClassStudyPackAssignmentSubmissions` trong `repos/study-pack.ts`.
  2. Mở rộng `ModalProps["size"]` thêm `"lg"` (`max-w-2xl`) trong `modal.tsx`.
  3. Trong `ClassStudyPackSection`, chuyển `<table>` sang single-DOM responsive rows (`hidden md:grid` header + `<ul>/<li>` grid 1 cột mobile / 6 cột `md+`, tuyệt đối không nhân đôi DOM text), giữ nguyên chuỗi `"{submittedCount}/{targetsTotal} đã nộp"` và `"({submittedLateCount} nộp trễ)"`, thêm nút `"Xem kết quả"` / `"Xem danh sách"`.
  4. Thêm `<Modal size="lg" scrollableBody ...>` với `useEffect` + `AbortController` fetch submissions, 1 vùng `aria-live="polite"`, retry khi lỗi, danh sách học viên dùng `Avatar` + `StatusTag` + `normalizeObjectiveScore` + link `"Xem bài làm"` tới `/grading/$attemptId?from=study-pack`, và hỗ trợ `initialAssignmentId` tiêu thụ 1 lần.
- **Success criteria:** Giao diện bảng và modal render chuẩn single-DOM, đầy đủ trạng thái và link xem bài làm.
- **Verify:** `pnpm --filter web test src/components/classes/class-study-pack-section.test.tsx src/components/ui/modal.test.tsx` exits 0.

### Task 2.3 — Wire bidirectional URL navigation between $classId and $attemptId
- **Goal:** Đảm bảo bấm quay lại từ bài làm Self Study Plan đưa giáo viên về đúng sub-tab Self Study Plan và mở lại đúng ngày học.
- **Target files and symbols:** `apps/web/src/routes/_auth/classes/$classId.tsx` (`validateClassDetailSearch`, `ClassDetailRoute`), `apps/web/src/routes/_auth/grading/$attemptId.tsx` (`GradingReturnSource`, `validateGradingAttemptSearch`, `renderBackLink`).
- **Steps:**
  1. Cập nhật `validateClassDetailSearch` nhận `tab: "study-pack"` và `assignmentId?: string` (chỉ thêm key khi hợp lệ), đồng bộ `practiceMode` khi `search.tab === "study-pack"` và truyền `initialAssignmentId={search.assignmentId}` xuống `ClassStudyPackSection`.
  2. Cập nhật `GradingReturnSource` & `validateGradingAttemptSearch` nhận `"study-pack"`, và trong `renderBackLink` trả link `"Về Self Study Plan"` trỏ `/classes/$classId?tab=study-pack&assignmentId=<classAssignmentId>` khi `from === "study-pack" && submission.classId`.
- **Success criteria:** Toàn bộ web unit tests và `check-types` pass.
- **Verify:** `pnpm --filter web test src/components/classes/class-study-pack-section.test.tsx src/components/ui/modal.test.tsx src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/grading/index.test.tsx` và `pnpm --filter web run check-types` exits 0.

## Verification

- `pnpm --filter web test src/components/classes/class-study-pack-section.test.tsx src/components/ui/modal.test.tsx src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/grading/index.test.tsx` exits 0.
- `pnpm --filter web run check-types` exits 0.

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
