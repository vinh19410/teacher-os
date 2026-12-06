# Phase 5 — `/templates` Workspace & Shared `TemplateComposerModal` (TDD)

## Goal
Xây dựng toàn bộ giao diện Ngân hàng mẫu tin nhắn (`/templates`) và hộp thoại soạn/chọn/sao chép dùng chung `<TemplateComposerModal>` tuân thủ DESIGN.md (light/dark, WCAG AA, responsive 375px), quy tắc code-splitting route của TanStack Router, và chặn `tuition` cho role không có quyền tài chính.

## Files to Create or Modify
- `apps/web/src/components/templates/template-editor-modal.tsx` (create)
- `apps/web/src/components/templates/template-reset-modal.tsx` (create)
- `apps/web/src/components/templates/template-composer-modal.tsx` (create)
- `apps/web/src/components/templates/templates-workspace.tsx` (create)
- `apps/web/src/routes/_auth/templates/index.tsx` (create)
- `apps/web/src/routes/_auth/templates/index.test.tsx` (create)
- `apps/web/src/routes/_auth/route-loaders.test.ts` (modify)
- `apps/web/src/routeTree.gen.ts` (regenerate via Vite build)

## Tasks & Steps

### Task 5.1 — Tạo `TemplateEditorModal` và `TemplateResetModal`
- **Goal:** Có modal tạo/sửa mẫu với chip chèn biến tại vị trí con trỏ + xem trước dữ liệu mẫu, và modal khôi phục mẫu mặc định (`missing_only` mặc định, `restore_all` tùy chọn).
- **Target files and symbols:** `apps/web/src/components/templates/template-editor-modal.tsx` (`TemplateEditorModal`), `apps/web/src/components/templates/template-reset-modal.tsx` (`TemplateResetModal`).
- **Steps:**
  1. Trong `TemplateEditorModal`, dùng `<Modal size="xl" scrollableBody>`, import `{ Field, Input, Select, Textarea } from "@/components/ui/field"` (KHÔNG import `@/components/ui/select`), chọn danh mục (`Select`, ẩn `tuition` khi `!canAccessFinance`), input tiêu đề/mô tả, `<textarea>` nội dung kèm nhóm chip chèn biến `{{key}}` (chèn đúng vị trí `selectionStart`/`selectionEnd`), và khối xem trước mẫu bằng `renderMessageTemplate(body, buildSampleTemplateValues(category))`.
  2. Trong `TemplateResetModal`, dùng `<Modal>` với 2 lựa chọn radio: `missing_only` ("Chỉ bổ sung mẫu mặc định bị thiếu — giữ nguyên mẫu bạn đã sửa") là mặc định, và `restore_all` ("Khôi phục toàn bộ mẫu mặc định về nội dung gốc"), kèm tùy chọn phạm vi danh mục.
- **Success criteria:** Component render sạch không cảnh báo a11y, tôn trọng `canAccessFinance` và focus trap của `Modal`.
- **Verify:** `no verification needed` (file component mới, kiểm chứng typecheck + runtime ở Task 5.3 & 5.4).

### Task 5.2 — Tạo `<TemplateComposerModal>` dùng chung (lazy fetch)
- **Goal:** Modal cho phép chọn mẫu, điền biến từ ngữ cảnh thật (học viên, lớp, hóa đơn, buổi học), chỉnh sửa nháp trước khi gửi, cảnh báo biến thiếu (`missingKeys`), và sao chép 1-click.
- **Target files and symbols:** `apps/web/src/components/templates/template-composer-modal.tsx` (`TemplateComposerModal`).
- **Steps:**
  1. Đọc `viewer` từ `useData().data.viewer` (`canAccessFinance = viewer?.canAccessFinance ?? true`, `canWrite = canWriteMessageTemplates(viewer?.role ?? "teacher")`). Đặt `enabled: open` cho `useQuery(messageTemplatesQueryOptions())` và `enabled: open && canAccessFinance && activeCategory === "tuition" && Boolean(selectedInvoiceId) && !isPrefetchedInvoiceActive` (với `isPrefetchedInvoiceActive = Boolean(prefetchedPayment) && selectedInvoiceId === initialInvoiceId`, `staleTime: 30_000`, **KHÔNG** `refetchInterval`) cho payment instructions; hỗ trợ `lockedInvoice` khi mở từ `/tuition/$invoiceId`.
  2. Hỗ trợ filter category (tôn trọng `lockedCategory` và `canAccessFinance`), chọn template bên trái (`border-primary bg-muted ring-1 ring-primary` + `<Check />`), chọn ngữ cảnh bên phải (Student/Class/Invoice/Session nếu chưa khóa ngữ cảnh), `<textarea data-testid="template-composer-preview">` cho phép chỉnh sửa trực tiếp, callout `border-warn/60 bg-warn-soft` khi `missingKeys.length > 0`, nút `"Đặt lại theo mẫu"`, nút `"Mở Zalo"` (khi có SĐT hợp lệ), và nút chính `"Sao chép tin nhắn"` (`data-testid="template-composer-copy-btn"`, quản lý timer `2000ms` dọn sạch khi unmount + `aria-live="polite"`).
- **Success criteria:** Không phát sinh request mạng khi `open === false`; layout stack gọn ở 375px.
- **Verify:** `no verification needed` (file component mới, kiểm chứng đầy đủ bằng unit/behavioral test ở Task 5.4).

### Task 5.3 — Tạo `TemplatesWorkspace`, route `/_auth/templates/` và regenerate `routeTree.gen.ts`
- **Goal:** Hoàn thiện trang `/templates` với URL filter `?category=&q=` (debounce 300ms), `ChipFilter` (`aria-hidden` counts), CRUD, và vượt qua `code-splitting-guard.test.ts` + `route-loaders.test.ts`.
- **Target files and symbols:** `apps/web/src/components/templates/templates-workspace.tsx` (`TemplatesWorkspace`), `apps/web/src/routes/_auth/templates/index.tsx` (`validateTemplatesSearch`, `Route`), `apps/web/src/routeTree.gen.ts`, `apps/web/src/routes/_auth/route-loaders.test.ts`.
- **Steps:**
  1. Tạo `templates-workspace.tsx` với `PageHead`, thanh tìm kiếm debounce 300ms, `ChipFilter` (`Tất cả`, `Gửi học phí` nếu `canAccessFinance`, `Xin feedback`, `Gửi bài học daily`), danh sách card mẫu kèm nút `Dùng & sao chép` (và `Sửa`, `Nhân bản`, `Xóa` khi `canWriteMessageTemplates`), modal xác nhận xóa, và mount `<TemplateComposerModal>` **chỉ khi `composerOpen === true`**.
  2. Tạo `apps/web/src/routes/_auth/templates/index.tsx` chỉ export `export interface TemplatesSearch` (chỉ type), `validateTemplatesSearch` và `Route`; `loader` return sớm khi `preload || typeof window === "undefined"`, nếu không prefetch `messageTemplatesQueryOptions()`.
  3. Chạy `VITE_SERVER_URL=http://localhost:8000 pnpm --filter web exec vite build` để cập nhật `routeTree.gen.ts` và xác nhận `routes-matcher.test.ts` drift guard pass.
  4. Cập nhật `apps/web/src/routes/_auth/route-loaders.test.ts` kiểm tra `TemplatesRouteDef`: bỏ qua prefetch khi `preload: true` và prefetch đúng key `messageTemplatesQueryKey` khi `preload: false`.
- **Success criteria:** `code-splitting-guard`, `routes-matcher`, và `route-loaders` pass 100%.
- **Verify:** `pnpm --filter web test src/routes/code-splitting-guard.test.ts src/routes-matcher.test.ts src/routes/_auth/route-loaders.test.ts` exits 0.

### Task 5.4 — Red/Green: Viết unit/behavioral test cho `/templates` và `TemplateComposerModal`
- **Goal:** Kiểm chứng đầy đủ UI `/templates`, URL filter, CRUD, reset defaults, TA read-only, ẩn `tuition` khi `!canAccessFinance`, và copy + missing variable warning trong `TemplateComposerModal`.
- **Target files and symbols:** `apps/web/src/routes/_auth/templates/index.test.tsx`.
- **Steps:**
  1. Dùng `startKernelServer` + `renderWithKernel` từ `@/test/kernel-harness` (không mount trần bằng `QueryClientProvider`). Test `validateTemplatesSearch` với giá trị hợp lệ, `"all"`, giá trị lạ, `q` rỗng.
  2. Test render `/templates`, lọc theo category chip, tìm kiếm debounce 300ms cập nhật URL, tạo mẫu mới (có bấm chip chèn biến), sửa, nhân bản, xóa, khôi phục mặc định (`missing_only` và `restore_all`).
  3. Test phân quyền: `ta` thấy mẫu nhưng không có nút Tạo/Sửa/Nhân bản/Xóa/Khôi phục; `class_teacher` (`canAccessFinance: false`) không thấy chip `"Gửi học phí"` và không thấy mẫu `tuition`.
  4. Test `TemplateComposerModal`: điền biến thật từ student/class/invoice, cảnh báo khi thiếu `zoom_link`/`bank_name`, copy thành công & lỗi clipboard.
- **Success criteria:** Toàn bộ test trong `templates/index.test.tsx` pass.
- **Verify:** `pnpm --filter web test src/routes/_auth/templates/index.test.tsx` exits 0 and reports all tests passed.

## Verification
- `pnpm --filter web test src/routes/code-splitting-guard.test.ts src/routes-matcher.test.ts src/routes/_auth/route-loaders.test.ts src/routes/_auth/templates/index.test.tsx` exits 0.
- `pnpm --filter web check-types` exits 0.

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
