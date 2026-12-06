# Phase 6 — Contextual Triggers on Invoice, Session & Student Pages (TDD)

## Goal
Gắn nút mở nhanh `<TemplateComposerModal>` vào đúng 3 điểm vận hành (`/tuition/$invoiceId`, `ClassSessionsSection`, `/students/$studentId`) với điều kiện **0 network call khi modal chưa mở**, không làm gãy bất kỳ selector/test hiện có nào, và kiểm chứng bằng behavioral tests mới.

## Files to Create or Modify
- `apps/web/src/routes/_auth/tuition/$invoiceId.tsx` (modify)
- `apps/web/src/routes/_auth/tuition/$invoiceId.test.tsx` (modify)
- `apps/web/src/components/class-detail/class-sessions-section.tsx` (modify)
- `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx` (modify)
- `apps/web/src/routes/_auth/students/$studentId.tsx` (modify)
- `apps/web/src/routes/_auth/students/$studentId.test.tsx` (modify)

## Tasks & Steps

### Task 6.1 — Gắn nút "Soạn tin học phí" tại `/tuition/$invoiceId`
- **Goal:** Mở nhanh `<TemplateComposerModal>` với ngữ cảnh hóa đơn + payment instructions đã prefetch (không duplicate polling).
- **Target files and symbols:** `apps/web/src/routes/_auth/tuition/$invoiceId.tsx`, `apps/web/src/routes/_auth/tuition/$invoiceId.test.tsx`.
- **Steps:**
  1. Thêm state `templateModalOpen` trong `InvoiceDetailContent`.
  2. Trong `PageHead.action`, đặt `<Button variant="outline" onClick={() => setTemplateModalOpen(true)} data-testid="invoice-open-template-btn">Soạn tin học phí</Button>` cạnh `"Đã nhận"` (hiển thị cả khi hóa đơn đã `paid` để giáo viên xác nhận đã nhận tiền). Không sửa `InvoicePaymentActions`.
  3. Mount `{templateModalOpen && <TemplateComposerModal ... initialCategory="tuition" lockedCategory="tuition" lockedInvoice initialStudentId={inv.sid} initialClassId={cls?.id} initialInvoiceId={inv.id} prefetchedPayment={payment.data} prefetchedPayLink={payLink} />}`.
  4. Viết test trong `$invoiceId.test.tsx` chứng minh không fetch `/api/message-templates` trước khi bấm nút, khi bấm mở modal đã điền sẵn tên học viên, số tiền, mã hóa đơn và link thanh toán `/pay/...` (không gọi thêm `GET /api/invoices/:id/payment`), và copy hoạt động.
- **Success criteria:** Toàn bộ test cũ và mới trong `$invoiceId.test.tsx` pass.
- **Verify:** `pnpm --filter web test src/routes/_auth/tuition/\$invoiceId.test.tsx` exits 0.

### Task 6.2 — Gắn nút "Soạn tin" trên từng buổi học ở `ClassSessionsSection`
- **Goal:** Giáo viên mở nhanh modal gửi bài học daily ngay từ dòng buổi học đang hoạt động với dữ liệu buổi, mục tiêu, bài tập gắn buổi, link buổi học và link Zoom có sẵn.
- **Target files and symbols:** `apps/web/src/components/class-detail/class-sessions-section.tsx`, `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`.
- **Steps:**
  1. Thêm state `templateSessionDateISO` (reset khi `cls.id` đổi cùng pattern `copiedTarget`).
  2. Trong thanh inline action bar (ngay sau `showCopyLink`), khi `showCopyLink` (`supportsMaterials && rowActive && !allShiftedAbsent && buildStudentClassSessionUrl(cls.id, s.dateISO) !== null`, giữ ẩn với buổi dự kiến `isProjected`, `cancelled`, `holiday`, `shiftedAway`, `allShiftedAbsent`), render `<button type="button" data-testid={`session-template-open-${s.dateISO}`} aria-label={`Soạn tin buổi ${dateLabel}`} onKeyDown={stopActionKeyPropagation} ...><MessageSquareText aria-hidden="true" className="size-3.5 shrink-0" />Soạn tin</button>`.
  3. Khi `templateSessionDateISO` khớp buổi active, map `sessionStudents(s)` (mảng `studentId`) qua `studentById(id)` để lấy danh sách `Student`, và mount `<TemplateComposerModal open ... initialCategory="daily_lesson" lockedCategory="daily_lesson" initialClassId={cls.id} sessionContext={...} />` với `info.title`, `info.objectives`, session-matched `classAssignments`, `sessionTimeRange(s)`, `rowJoinUrl`, và danh sách học viên đã map.
  4. Viết test trong `$classId.sessions.test.tsx` xác nhận: render trang KHÔNG làm tăng `server.writes`, nút ẩn trên buổi `cancelled`/`holiday`, bấm nút mở modal điền sẵn chủ đề, ngày/giờ, bài tập và link buổi học, và copy hoạt động.
- **Success criteria:** Toàn bộ test cũ (`server.writes` strict!) và test mới trong `$classId.sessions.test.tsx` & `$classId.test.tsx` pass.
- **Verify:** `pnpm --filter web test src/routes/_auth/classes/\$classId.sessions.test.tsx src/routes/_auth/classes/\$classId.test.tsx` exits 0.

### Task 6.3 — Gắn nút "Soạn tin mẫu" tại `/students/$studentId`
- **Goal:** Mở modal soạn tin từ hồ sơ học viên (mặc định `feedback`, cho phép đổi giữa các nhóm được phép, tự chọn lớp active và hóa đơn mở mới nhất khi có quyền tài chính).
- **Target files and symbols:** `apps/web/src/routes/_auth/students/$studentId.tsx`, `apps/web/src/routes/_auth/students/$studentId.test.tsx`.
- **Steps:**
  1. Giữ nguyên hoàn toàn nút `"Nhắn Zalo"` và `aria-label` của nó. Thêm `<Button variant="outline" size="sm" onClick={() => setTemplateModalOpen(true)} data-testid="student-open-template-btn">Soạn tin mẫu</Button>` (luôn bật kể cả khi chưa có SĐT).
  2. Suy ra `defaultClassId` (ưu tiên `c.status === "active" && c.enrollmentStatus === "active"` → `c.status === "active"` → phần tử đầu tiên từ `classesByStudent(data, studentId)`) và `defaultInvoiceId` (chỉ khi `canAccessFinance`, dùng `effectiveInvoiceStatus(inv, todayVN)` lọc `!== "paid"`, ưu tiên `"overdue"` rồi sắp xếp `createdAt` giảm dần).
  3. Mount `{templateModalOpen && <TemplateComposerModal open ... initialCategory="feedback" initialStudentId={student.id} initialClassId={defaultClassId} initialInvoiceId={defaultInvoiceId} />}`.
  4. Viết test trong `$studentId.test.tsx` kiểm tra nút bật cả khi thiếu SĐT, mở modal điền tên học viên + lớp + tiến độ buổi, và ẩn nhóm `Gửi học phí` khi `viewer.canAccessFinance === false`.
- **Success criteria:** Toàn bộ test cũ và mới trong `$studentId.test.tsx` pass.
- **Verify:** `pnpm --filter web test src/routes/_auth/students/\$studentId.test.tsx` exits 0.

## Verification
- `pnpm --filter web test src/routes/_auth/tuition/\$invoiceId.test.tsx src/routes/_auth/classes/\$classId.sessions.test.tsx src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/students/\$studentId.test.tsx` exits 0.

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
