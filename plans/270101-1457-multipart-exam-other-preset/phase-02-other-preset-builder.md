---
title: "Phase 2: Trình soạn preset Other"
status: todo
---

# Phase 2: Trình soạn preset Other

## Goal
Giáo viên tạo và sửa bộ đề Other trên web.

## Tasks & Steps

### Task 2.1 — Failing tests
- Goal: mô tả hành vi mới bằng test.
- Target files: test cạnh `apps/web/src/components/assignment-tests/*`, `apps/web/src/lib/repos/assignment-tests.ts`, `apps/web/src/lib/assignment-test-preview-draft.ts`.
- Steps: test cho: chọn Other hiện 1 phần trống; «Thêm part» tới 10 rồi khóa; ✕ trên phần có đề gỡ đề, ✕ trên phần trống bỏ phần, không bỏ được phần cuối; không có «Soạn mới»; tải bộ có mã phần rời rạc giữ đúng thứ tự; hộp chọn lọc theo kỹ năng, tìm không dấu, khóa đề đã dùng; xem trước đúng kỹ năng từng phần, kể cả bản nháp dạng tham chiếu và phần Writing đi kèm; số câu mỗi phần tính từ 1; đồng bộ từ máy chủ không làm mất phần trống vừa thêm; bộ chưa có phần nào vẫn hiện một phần trống; đề đã bị xóa không được khôi phục từ bản nháp; chọn đề rồi bấm xem trước ngay không mất lựa chọn; lưu phần thất bại thì lựa chọn còn nguyên.
- Success criteria: test đỏ vì thiếu hành vi.
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests` exits non-zero with assertion failures; a passing run is a failure.

### Task 2.2 — Header, slot state, payload
- Goal: shell dùng danh sách phần động.
- Target files: `test-header-form.tsx` (`PRESET_LABELS`), `test-builder-shell.tsx`, `test-part-slot.tsx`, `lib/repos/assignment-tests.ts` (`partsSetPayload`), `lib/assignment-test-draft-store.ts`.
- Steps:
  1. Thêm preset Other.
  2. Thêm trạng thái `otherSlots: string[]`; `slots` lấy từ đó khi Other. Phần mới lấy mã `oN` nhỏ nhất chưa dùng.
  3. Nhãn dạng đề, khung sửa và tiêu đề dùng kỹ năng và `part` của chính đề đã gắn.
  4. `partsSetPayload` gửi theo thứ tự hiển thị. Đồng bộ từ máy chủ dựng lại `otherSlots` theo `position`.
  5. Giới hạn thời gian mặc định để trống khi chọn Other. Câu dẫn ở `routes/_auth/assignments/tests/new.tsx` không hứa «soạn mới» với Other.
  6. Nút bỏ phần ghi rõ tên phần («Gỡ đề khỏi Part 2», «Bỏ Part 2»); preset cũ giữ nguyên «Gỡ khỏi test» vì E2E bấm theo tên. Thêm phần thì focus vào phần mới; bỏ phần thì focus vào phần liền trước.
  7. Bản nháp tự lưu giữ thêm `otherSlots` và đề đã chọn (trường tùy chọn, không đổi `schemaVersion`); bỏ mã đề không còn trong ngân hàng; đề đã chọn tính là có nội dung; ghi ngay trước khi mở xem trước; chỉ xóa bản nháp sau khi các phần đã lưu.
- Success criteria: test thêm, bớt, lưu, tải lại xanh.
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests/test-builder-shell` exits 0.

### Task 2.3 — Picker
- Goal: chọn được mọi đề trong ngân hàng.
- Target files: `prompt-picker-dialog.tsx`.
- Steps: chỉ với Other hiện ô tìm (`promptMatchesQuery`) và `ChipFilter` kỹ năng, giới hạn 50 kết quả kèm dòng báo còn lại, khóa đề đã dùng với lý do; câu trống không nhắc «Soạn mới».
- Success criteria: test hộp chọn xanh, hộp chọn của preset cũ không đổi.
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests/prompt-picker-dialog` exits 0.

### Task 2.4 — Preview and usage labels
- Goal: xem trước và hộp thoại xóa nháp đúng với Other.
- Target files: `test-preview-paper.tsx`, `lib/assignment-test-preview-draft.ts`, `routes/_auth/assignments/tests/preview.tsx`, `components/assignments/delete-draft-prompt-modal.tsx`.
- Steps: thêm kỹ năng và `part` của từng đề vào bản xem trước; bản tham chiếu mang thứ tự phần; `computeTestRanges` bắt đầu lại từ 1 ở mỗi phần của Other, câu dẫn trang xem trước theo đó; nhãn dùng `assignmentTestPartLabel`; điều kiện đề thay thế khớp phase 1.
- Success criteria: mọi test ở 2.1 xanh.
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests src/components/assignments src/lib` exits 0.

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
