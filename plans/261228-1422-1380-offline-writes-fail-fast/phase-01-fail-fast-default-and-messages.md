---
phase: 1
title: "Đổi mặc định và câu báo lỗi"
status: completed
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Đổi mặc định và câu báo lỗi

## Goal
Mutation của web và admin lỗi ngay khi mất mạng, và mọi nút ghi hiện một câu tiếng Việt.

## Tasks

### Task 1.1 — Test đỏ cho mặc định
- Goal: có test chứng minh lỗi trên client thật của hai app.
- Target files: `apps/web/src/lib/query-client.test.ts`, `apps/admin/src/lib/query-client.test.ts`.
- Steps:
  1. Tạo client bằng `createKernelQueryClient` / `createAdminQueryClient`, gọi `client.mount()`, `onlineManager.setOnline(false)`, chạy một mutation có `mutationFn` ném `TypeError`. Không `await execute()` vì trước khi sửa nó treo.
  2. Khi còn mất mạng: kiểm tra trạng thái `error` và 1 lần gọi. Rồi `setOnline(true)`, chờ một nhịp, kiểm tra `mutationFn` chỉ được gọi 1 lần. Dọn bằng `unmount()` và `setOnline(true)`.
- Success criteria: test mới đỏ khi chưa sửa.
- Verify: `pnpm --filter web exec vitest run src/lib/query-client.test.ts` và lệnh tương tự với `--filter admin` thoát khác 0 vì assertion của test mới. Test xanh ở bước này là thất bại.

### Task 1.2 — Đổi mặc định
- Goal: một nơi quyết định cho mỗi app.
- Target files: `apps/web/src/lib/query-client.ts`, `apps/admin/src/lib/query-client.ts`, `apps/web/src/components/content/share-to-bank-button.tsx`, `apps/admin/src/components/centers/center-ui.tsx`.
- Steps:
  1. Thêm `mutations: { networkMode: "always" }` vào `defaultOptions` của hai client, kèm chú thích lý do.
  2. Bỏ `networkMode: "always"` và chú thích đi kèm ở hai component.
- Success criteria: test của Task 1.1 xanh; test mất mạng có sẵn của nút «Đưa vào kho chung», trang Trung tâm và gộp giáo viên vẫn xanh.
- Verify: hai lệnh của Task 1.1, `pnpm --filter web exec vitest run src/test/shared-content-pages.test.tsx`, `pnpm --filter admin exec vitest run src/routes/_auth/centers` đều thoát 0.

### Task 1.3 — Câu báo lỗi ở admin
- Goal: lỗi mạng ở trang admin không hiện câu tiếng Anh của trình duyệt.
- Target files: `apps/admin/src/lib/api.ts` (`apiJson`), test mới `apps/admin/src/lib/api.test.ts`.
- Steps:
  1. Bọc riêng lời gọi `fetch`: gặp `TypeError` thì ném `NetworkError` (lớp mới, kế thừa `Error`) với câu "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại." và `cause`. Lỗi khác (kể cả hủy yêu cầu) ném nguyên.
  2. `libraryErrorMessage` (`components/library/library-error.ts`) và bốn handler ở `library/packs/index.tsx` (tạo, xóa bộ đề; tạo, xóa bài tập) dùng câu về mạng khi gặp `NetworkError` hoặc `HttpError(0)`.
  3. Test mất mạng trên client thật cho Zoom, giao diện giáo viên, khảo sát, thư viện: hiện câu về mạng, có mạng lại không gửi.
  4. Không ném `HttpError`: `center-dialogs.tsx:95` và `org-merge.ts:148` coi lỗi không phải `HttpError` là "chưa rõ kết quả".
- Success criteria: Zoom, giao diện giáo viên và khảo sát (đều gọi `apiJson` và hiện `err.message`) hiện câu tiếng Việt.
- Verify: `pnpm --filter admin exec vitest run src/lib/api.test.ts src/routes/_auth` thoát 0.

### Task 1.4 — Câu báo lỗi ở web
- Goal: các nút đang hiện `err.message` hoặc không báo gì đều có câu tiếng Việt.
- Target files: mới `apps/web/src/lib/network-error.ts`; `components/modals/invite-student-modal.tsx`, `components/students/pending-invitations-list.tsx`, `components/students/pending-invite-callout.tsx`, `routes/_auth/grading/$attemptId.tsx`, `components/modals/invoice-payment-modal.tsx`, `lib/repos/teacher-notifications.ts` (đều trong `apps/web/src`).
- Steps:
  1. `network-error.ts` xuất `NETWORK_ERROR_MESSAGE` và `isNetworkError(error)` (đúng khi là `TypeError`, như `kernel-load-state.ts:175`).
  2. Ba chỗ lời mời học viên, và `saveError` cùng `draftError` ở trang chấm bài: lỗi mạng thì dùng `NETWORK_ERROR_MESSAGE`.
  3. Nút «Thử chấm lại AI», «Xác nhận tạo link mới» và «đánh dấu đã đọc tất cả» chưa báo lỗi: thêm toast cho lỗi khác 401 (lỗi mạng dùng `NETWORK_ERROR_MESSAGE`).
- Success criteria: từng nút có test mất mạng với câu tiếng Việt.
- Verify: `pnpm --filter web exec vitest run src/components/modals src/components/students src/routes/_auth/grading src/components/layout` thoát 0.

### Task 1.5 — Gate
- Goal: không hỏng chỗ khác.
- Steps: chạy lint, kiểm tra kiểu, toàn bộ test của web, admin và ui.
- Verify: `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter web test`, `pnpm --filter admin test`, `pnpm --filter @teacher-os/ui test` đều thoát 0.

## Rủi ro và lùi lại
- Rủi ro chính: nút từng "chờ" giờ báo lỗi mà màn hình không hiện. Đã rà từng `useMutation`; các chỗ thiếu nằm ở Task 1.3 và 1.4.
- Lùi lại: revert PR. Không có migration hay thay đổi API.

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
