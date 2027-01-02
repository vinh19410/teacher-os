---
phase: 3
title: "Hộp thoại, E2E và tài liệu"
status: completed
priority: P1
dependencies: [1, 2]
---

# Phase 3: Hộp thoại, E2E và tài liệu

## Goal
Giáo viên gộp được bài từ ngân hàng, ở cả hai kiểu giao diện.

## Files to Create / Modify
- Create: `apps/web/src/components/assignments/merge-prompts-modal.tsx`, `merge-prompts-modal.test.tsx`, `apps/e2e/specs/assignment-merge.spec.ts`
- Modify: `prompt-preview-panel.tsx`, `apps/web/src/routes/_auth/assignments/index.tsx`, `index-drawer.test.tsx`, `CHANGELOG.md`, `AGENTS.md`

## Tasks & Steps

### Task 3.1 — Failing tests
- Goal: có test đỏ cho hộp thoại và trang.
- Target files: `merge-prompts-modal.test.tsx`, `index-drawer.test.tsx`.
- Steps: test nút chỉ có ở bài Reading có câu hỏi; bài cùng bài đọc được chọn sẵn; đổi thứ tự đổi khoảng câu; lý do chặn khóa nút tạo; tạo xong gọi `create-assignment-prompt` một lần, chọn bài mới; bốn kết quả ghi: `refreshed` đóng và chọn bài mới, `committed` đóng và nhắc tải lại, `outcome-unknown` khóa nút và nhắc kiểm tra danh sách, lỗi chắc chắn giữ hộp thoại mở; giáo viên đứng lớp gửi `classId`.
- Success criteria: đỏ vì thiếu giao diện.
- Verify: `pnpm --filter web exec vitest run src/components/assignments/merge-prompts-modal.test.tsx` exits non-zero; a passing run is a failure.

### Task 3.2 — Dialog and wiring
- Goal: nút «Gộp bài» mở hộp thoại và tạo bản nháp.
- Target files: các file ở trên.
- Steps:
  1. Hộp thoại dùng `Modal`, `Field`, `Input`; danh sách bài có checkbox, nút lên/xuống có nhãn, khoảng câu sau khi gộp, ô chọn bài đọc kèm các từ khác nhau khi bài đọc không trùng hẳn, các `notices`, số lớp đang dùng bài gốc.
  2. Trang dùng lại cách «Nhân bản»: `dispatch`, `copyClassId`, `pendingSelectAfterDupRef`. Lớp theo mục «Quyền» của `plan.md`; test bài riêng của lớp A với lớp B, cả trong và ngoài trang lớp.
  3. Không có bài cùng bài đọc thì nói rõ và chỉ cách làm tiếp.
- Success criteria: test ở 3.1 xanh.
- Verify: `pnpm --filter web exec vitest run src/components/assignments src/routes/_auth/assignments` exits 0.

### Task 3.3 — E2E, docs, gates
- Goal: chứng minh đầu cuối và ghi tài liệu.
- Target files: `assignment-merge.spec.ts`, `CHANGELOG.md`, `AGENTS.md`.
- Steps: spec tạo hai bài qua API, gộp trên giao diện, chuyển sẵn sàng, giao, học viên làm cả hai nhóm và điểm đúng. Chụp 1440, 768, 375.
- Success criteria: AC1 đến AC6 có bằng chứng.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e assignment-merge` exits 0; `pnpm check`, `pnpm check-types`, `pnpm test` exit 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
