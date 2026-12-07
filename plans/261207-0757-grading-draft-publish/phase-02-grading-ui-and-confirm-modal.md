---
title: "Phase 2: Grading UI and Confirm Modal"
status: done
---

# Phase 2: Grading UI and Confirm Modal

## Goal
Tách nút **Lưu nháp** (cho phép chấm dang dở, không gửi điểm cho học viên) và **Gửi điểm** / **Cập nhật điểm** trên `/grading/$attemptId`, thêm popup xác nhận `PublishGradeConfirmModal`, sửa hydration + `AiDraftPanel` cho partial draft, và gắn badge **Đã lưu nháp** trên hàng chờ `/grading`.

## Files to Create / Modify
- Create: `apps/web/src/components/grading/publish-grade-confirm-modal.tsx`
- Create: `apps/web/src/components/grading/publish-grade-confirm-modal.test.tsx`
- Modify: `apps/web/src/components/grading/grade-form.tsx`
- Modify: `apps/web/src/components/grading/grade-form.test.tsx`
- Modify: `apps/web/src/components/grading/ai-draft-panel.tsx`
- Modify: `apps/web/src/components/grading/ai-draft-panel.test.tsx`
- Modify: `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- Modify: `apps/web/src/routes/_auth/grading/index.tsx`
- Modify: `apps/web/src/routes/_auth/grading/index.test.tsx`

## Tasks & Steps

### Task 2.1 — Tạo `PublishGradeConfirmModal` kèm unit test
- **Goal:** Hiển thị popup xác nhận trước khi gửi/cập nhật điểm cuối cùng cho học viên, khóa đóng khi đang submit, và hỗ trợ cuộn nhận xét dài trên mobile.
- **Target files and symbols:** `apps/web/src/components/grading/publish-grade-confirm-modal.tsx` (`PublishGradeConfirmModal`), `apps/web/src/components/grading/publish-grade-confirm-modal.test.tsx`.
- **Steps:**
  1. Tạo `PublishGradeConfirmModal` dùng `Modal` (`scrollableBody`), khóa `onClose` khi `submitting`, hiển thị tên học viên, đề bài, Band tổng (`data-testid="confirm-publish-band"`), 4 tiêu chí, nhận xét (`max-h-40 overflow-y-auto whitespace-pre-wrap break-words`), số highlight (nếu có), cảnh báo lỗi `role="alert"` và 2 nút `Hủy` (`cancel-publish-grade`) / `Xác nhận gửi điểm` (`confirm-publish-grade`, hoặc `Xác nhận cập nhật` khi `isUpdate`).
  2. Viết unit test trong `publish-grade-confirm-modal.test.tsx`.
- **Success criteria:** Popup render đầy đủ thông tin, chặn Escape/Cancel khi `submitting=true`, gọi đúng callback khi xác nhận/hủy.
- **Verify:** `pnpm --filter web test src/components/grading/publish-grade-confirm-modal.test.tsx` exits 0.

### Task 2.2 — Cập nhật `GradeForm`, `AiDraftPanel`, `$attemptId.tsx` và `/grading` queue
- **Goal:** Tách 2 nút riêng biệt, hỗ trợ lưu nháp dang dở ở mọi chế độ, nối popup xác nhận khi bấm Gửi điểm / Cập nhật điểm, và hiển thị badge `Đã lưu nháp` không trùng trên `/grading`.
- **Target files and symbols:** `grade-form.tsx`, `ai-draft-panel.tsx`, `$attemptId.tsx`, `grading/index.tsx`, và các file `.test.tsx` tương ứng.
- **Steps:**
  1. Cập nhật `grade-form.tsx`: thêm nút `Lưu nháp` (`save-draft`) khi `!isPublished`, bật khi có ≥1 tiêu chí hoặc nhận xét hoặc `hasExistingDraft` (chỉ true khi `status === "teacher_reviewing"`), hiển thị `draft-status-banner`, giữ `grade-saved` cho cả nháp và gửi điểm, đổi nhãn nút chính thành `Gửi điểm` / `Cập nhật điểm`.
  2. Cập nhật `ai-draft-panel.tsx`: hỗ trợ partial `reviewedScores` (`keys.some(...)`, hiển thị `"—"` cho tiêu chí chưa chấm).
  3. Cập nhật `$attemptId.tsx`: sửa `draftInitialGrade` cho `teacher_reviewing` (không fallback về `aiScores`/`aiFeedback` khi đã lưu nháp), ẩn `AiDraftPanel` khi `draft.gradingMode === "manual"`, sửa `draftError` bỏ chữ "AI", xử lý `pendingPublish` + `PublishGradeConfirmModal` (đóng confirm modal trước khi mở conflict modal khi `409 E-011`, cập nhật cache `aiDraft.version + 1` đồng bộ trong `mutation.onSuccess`).
  4. Cập nhật `grading/index.tsx`: thêm badge `Đã lưu nháp` (`data-testid="grading-draft-badge"`) cho item chưa gửi có `aiStatus === "teacher_reviewing"` khi `!AI_ENABLED || item.aiGradingMode === null`, và gate `AiDraftStatusBadge` bằng `item.aiGradingMode !== null`.
  5. Cập nhật và bổ sung unit tests trong `grade-form.test.tsx`, `ai-draft-panel.test.tsx`, `grading/index.test.tsx`.
- **Success criteria:** Toàn bộ grading UI tests và typecheck xanh.
- **Verify:** `pnpm --filter web test src/components/grading/ src/routes/_auth/grading/ && pnpm check-types` exits 0.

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
