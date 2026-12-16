# Đặc tả Kỹ thuật (Tech Spec): Điều chỉnh hạn nộp (Deadline) bài tập đã giao

- **Mã sáng kiến:** `INIT-EAD`
- **Worktree / Nhánh:** `/data/projects/teacher-os-feat-edit-assignment-deadline` (`feat/edit-assignment-deadline`, nền `origin/develop` @ `ab1efd30`)
- **Ngày lập:** `2026-12-16`
- **Người lập:** Khoa — System Architect (Teacher OS)
- **Tài liệu đầu vào:** [`po-spec.md`](./po-spec.md) *(Thảo — Product Owner)*
- **Trạng thái:** Sẵn sàng bàn giao cho Developer (`Hải`) và Test Architect (`Trang`)

---

## 0. Tổng quan, Ma trận truy vết `po-spec.md` & Phát hiện kỹ thuật bổ sung

### 0.1. Ma trận truy vết yêu cầu sản phẩm → thiết kế kỹ thuật

| Ticket / Rule (`po-spec.md`) | Mô tả ngắn | Thành phần kỹ thuật chịu trách nhiệm |
| :--- | :--- | :--- |
| **`ST-EAD-01` / `BR-01`, `BR-03`** | Cập nhật `due` + `dueAt` giờ VN (`UTC+7`), validate ngày/giờ quá khứ, idempotent no-op `changed: false`, nâng cấp legacy `dueAt === null`, bảo toàn 100% bài làm/điểm/R2 | `validateAssignmentDeadline` + `updateClassAssignmentDeadline` (`apps/server/src/lib/assignments/class-assignment-service.ts`), `classAssignmentDeadlineUpdateSchema` (`packages/api/src/contracts.ts`) |
| **`ST-EAD-02` / `BR-04`, `BR-07`** | RBAC `canPublishGrade` (`owner`, `admin`, `teacher`, `class_teacher`; chặn `ta` `403 FORBIDDEN`), `401` chưa login, `403` từ `bootstrapMiddleware`, cô lập `orgId` + `classId` + `isNull(classStudyPackId)` (`404 ASSIGNMENT_NOT_FOUND`), cho phép cả lớp `active` và `paused` | `kernel.patch("/classes/:id/assignments/:assignmentId", ...)` (`apps/server/src/routes/kernel.ts`), `apps/server/src/app.ts` |
| **`ST-EAD-03` / `BR-05`** | Event `assignment_deadline_updated` gửi in-app + email (hoặc chỉ in-app nếu thiếu email) tới HV `active` chưa nộp (gồm `in_progress`, loại `demo-student:%`), `notifyStudents` toggle, `idempotencyKey` riêng từng lần sửa, fail-open, đồng bộ cron 06:00 VN | `NOTIFICATION_EVENT_TYPES` (`packages/api/src/contracts.ts`), `assignmentDeadlineUpdatedEvents` (`templates.ts`), `emitNotifications` (`emit.ts`), `daily-deadline-reminder.ts` |
| **`ST-EAD-04`** | Modal dùng chung prefill hạn cũ (`dd/mm/yyyy`, `HH:mm`), tóm tắt lớp/buổi/tiến độ, preset chips, checkbox thông báo, cảnh báo non-blocking rút ngắn hạn, xử lý `403`/`404`/`KernelSubmitNotice` | `EditAssignmentDeadlineModal` (`apps/web/src/components/assignments/edit-assignment-deadline-modal.tsx`), `useKernelFormSubmit` (`use-kernel-form-submit.ts`) |
| **`ST-EAD-05` / `BR-06`** | Điểm vào nút `"Đổi hạn"` tại Tab Bài tập lớp, Lịch sử giao Ngân hàng đề, Modal Tài liệu buổi học; ẩn với `ta`; giữ mở accordion & giữ mở `SessionMaterialsModal`; trả focus chuẩn a11y | `class-assignments-tab.tsx`, `prompt-preview-panel.tsx`, `routes/_auth/assignments/index.tsx`, `session-materials-modal.tsx` |
| **`ST-EAD-06` / `BR-02`** | Đồng bộ `due`/`dueAt` trên Teacher Web (gồm Dashboard, Grading) & Student Portal (Overview, Class detail, Quiz runtime) + catch-up `targetScope = "class"` khi HV mới kích hoạt | `snapshot.ts`, `student.ts`, `student-class.ts`, `enrollment-activation.ts`, `evaluateAssignmentDeadline` (`packages/api/src/vietnam-date.ts`), cache invalidation |

---

### 0.2. 4 phát hiện kỹ thuật bổ sung từ kiểm tra codebase

1. **Dọn thông báo `assignment_deadline_updated` mồ côi trong `recallClassAssignment`:**
   - Tại `apps/server/src/lib/assignments/class-assignment-service.ts` (dòng `1795` và `1811`), `recallClassAssignment` hiện chỉ dọn `notification_record` có `eventType = "assignment_published"`.
   - Nếu giáo viên **đổi hạn** (phát `assignment_deadline_updated` với `linkPath: "/learn/quizzes/${assignmentId}"`) khi chưa có ai nộp bài, rồi sau đó **thu hồi** bài tập đó:
     - Các email `assignment_deadline_updated` đang `queued`/`failed` cần được xóa;
     - Các bản ghi `sent`/`read` có kênh `in_app` cần rút về `"email"` (giữ nguyên nhật ký email đã gửi, ẩn khỏi inbox học viên để không bấm vào link chết `404`).
   - **Giải pháp:** Đổi điều kiện lọc ở 2 câu lệnh batch trong `recallClassAssignment` sang `inArray(notificationRecord.eventType, ["assignment_published", "assignment_deadline_updated"])`. Tận dụng trực tiếp index `notification_record_org_event_ref_idx` (`org_id, event_type, ref_type, ref_id`), không phát sinh migration.

2. **Ranh giới 2 tầng Validation (`readBody` ở route vs `validateAssignmentDeadline` ở service) & đồng bộ mã lỗi lên `contracts.ts`:**
   - Hiện tại `CLASS_ASSIGNMENT_ERROR_CODES` ở `packages/api/src/contracts.ts` (dòng `2009–2019`) mới có 7 mã và **chưa** export `INVALID_DATE`, `PAST_TIME` (hai mã này đang khai báo riêng trong `CLASS_ASSIGNMENT_SERVICE_CODES` ở `class-assignment-service.ts:71-72`). Cần bổ sung `INVALID_DATE: "INVALID_DATE"` và `PAST_TIME: "PAST_TIME"` vào `CLASS_ASSIGNMENT_ERROR_CODES` làm nguồn chân lý chung giữa `server` và `web`.
   - Trong `apps/server/src/routes/kernel.ts` (dòng `544–569`), helper `readBody(c, schema)` chạy **trước** service:
     - Thiếu `Content-Type: application/json` → `415 { error: "content-type must be application/json" }`.
     - JSON malformed → `400 { error: "invalid json" }`.
     - Lỗi Zod schema / `.strict()` (ví dụ: field lạ ngoài `{ due, dueTime, notifyStudents }`, thiếu `due`, `due` không khớp `/^\d{4}-\d{2}-\d{2}$/`, `dueTime` không khớp `TIME_REGEX` như `"24:00"` hay `""`) → `readBody` trả `400 { error: "invalid body" }`.
   - Lỗi ngữ nghĩa ngày lịch không tồn tại (`"2026-02-31"`), `due < todayVN` → service trả `400 { error: "invalid due date", code: "INVALID_DATE", reason: "invalid-date" }`.
   - Lỗi `due === todayVN`, `effectiveDueTime !== "23:59"`, và `dueAtMs <= now.getTime()` → service trả `400 { error: "invalid due time", code: "PAST_TIME", reason: "past-time" }`.
   - **Lưu ý quan trọng khi triển khai:** Với lỗi cú pháp từ API client (`"24:00"` hoặc field lạ), Zod `.strict()` trong `readBody` chặn ở tầng HTTP `400 { error: "invalid body" }`; đồng thời `validateAssignmentDeadline` vẫn kiểm tra `parseStartDateStrict` + `TIME_REGEX` để bảo vệ các caller nội bộ (như MCP tool trong tương lai) gọi thẳng service không qua `readBody`.

3. **Khớp số đếm `{U}` học viên chưa nộp trên Modal với bộ lọc thực tế của Server:**
   - Trong `apps/server/src/routes/snapshot.ts` (dòng `600–620`), `classAssignments[].targets` lấy toàn bộ dòng `class_assignment_target` (đã loại `demo-student:%`) nhưng **không** lọc theo `enrollment.status = 'active'`. Trong khi đó, bộ lọc thông báo của Server (`BR-05`) chỉ gửi cho học viên có `enrollment.status = 'active'`.
   - Trên client (`apps/web/src/lib/repos/classes.ts:97`), `classGroup.studentIds` chính là danh sách `studentId` đang `enrollment.status = 'active'` trong lớp đó.
   - **Giải pháp:** `EditAssignmentDeadlineModal` nhận optional prop `activeStudentIds?: readonly string[]` (truyền từ `classGroup.studentIds` tại cả 3 điểm vào). Khi tính `activeUnsubmittedCount` (`U`):
     - Nếu có `activeStudentIds`: chỉ đếm target có `!isSubmissionTargetSubmitted(t) && activeStudentIdSet.has(t.studentId)`.
     - Nếu `activeStudentIds === undefined` (ví dụ fallback trong unit test harness tối giản): đếm `!isSubmissionTargetSubmitted(t)`.
     - Phân biệt hiển thị khi `U === 0`:
       - Nếu `submittedCount === totalTargets`: hiển thị `"Tất cả học viên đã nộp bài — sẽ không gửi thông báo."` (khớp `po-spec.md`).
       - Nếu `submittedCount < totalTargets` nhưng `U === 0` (toàn bộ target chưa nộp đều đã nghỉ/chuyển lớp): vẫn ẩn checkbox và hiển thị `"Không còn học viên đang học nào chưa nộp — sẽ không gửi thông báo."` để số `{U}` trên UI không bao giờ lệch với `notifiedStudentCount`.

4. **Invalidate thêm cache ngoài `['kernel']` cho `/grading` và `/notifications` trên `apps/web`:**
   - `DataProvider` (`apps/web/src/lib/data-provider.tsx:126-147`) sau mỗi write chỉ refetch `['kernel']` và invalidate 4 prefix (`attendance`, `reminders`, `sessionMaterials`, `classStudyPacks`).
   - Tuy nhiên:
     - Màn `/grading` và `/grading/$attemptId` đọc `classAssignment.due` trực tiếp từ `/api/grading` (`apps/server/src/routes/grading.ts:269,831,1437`) và cache dưới prefix `["kernel", "grading"]` (`apps/web/src/lib/repos/grading.ts:30-33`).
     - Màn `/notifications` đọc từ `/api/notification-logs` và cache dưới `notificationLogsAllQueryKey` (`["kernel", "notification-logs"]`).
   - **Giải pháp:** Khi `update-class-assignment-deadline` trả `res.kind === "refreshed"`, modal gọi thêm:
     - `if (res.changed !== false) void queryClient.invalidateQueries({ queryKey: ["kernel", "grading"] });`
     - `if ((res.notifiedStudentCount ?? 0) > 0) void queryClient.invalidateQueries({ queryKey: notificationLogsAllQueryKey });`

---

## 1. Architecture Decision Records (ADRs) & Bản đồ Read/Write `due` / `dueAt`

### 1.1. ADR-01: Không thay đổi DB Schema (`0 DB Schema Migration`)
- **Bối cảnh:** Cần lưu chỉnh sửa hạn nộp (ngày + giờ VN) và phát thông báo `assignment_deadline_updated` đa lần khi giáo viên sửa nhiều lượt.
- **Quyết định:** Giữ nguyên 100% schema hiện hữu trong D1/SQLite (`0` file migration mới).
- **Cơ sở xác minh từ schema:**
  - `packages/db/src/schema/class-assignment.ts` (dòng `21–64`): đã có sẵn `due: text("due").notNull()`, `dueAt: integer("due_at", { mode: "timestamp_ms" })`, `classStudyPackId: text("class_study_pack_id")`, kèm các index `class_assignment_org_pack_idx`, `class_assignment_due_idx`, `class_assignment_due_at_idx`.
  - `packages/db/src/schema/notification-record.ts` (dòng `19–91`): `eventType: text("event_type").notNull()` và `eventGroup: text("event_group").notNull()` không bị ràng buộc `CHECK (...)` ở tầng SQL; đã có `uniqueIndex("notification_record_org_idempotency_key")` trên `(org_id, idempotency_key)` và `index("notification_record_org_event_ref_idx")` trên `(org_id, event_type, ref_type, ref_id)`.
- **Hệ quả:** An toàn tuyệt đối với rollback/rolling deploy, không cần downtime hay backfill hàng loạt các bản ghi cũ trước `#572`.

### 1.2. ADR-02: Chọn endpoint `PATCH /api/classes/:id/assignments/:assignmentId`
- **Các phương án cân nhắc:**
  - *Phương án A (Chọn):* `PATCH /api/classes/:id/assignments/:assignmentId`
  - *Phương án B:* `PATCH /api/classes/:id/assignments/:assignmentId/deadline`
- **Quyết định:** Chọn **Phương án A** (`PATCH /api/classes/:id/assignments/:assignmentId`).
- **Lý do đối chiếu codebase:**
  - Đối xứng RESTful trực tiếp với `DELETE /api/classes/:id/assignments/:assignmentId` (`apps/server/src/routes/kernel.ts:2495`) và các route resource `PATCH /classes/:id` (`kernel.ts:2783`), `PATCH /students/:id/placement-submission` (`kernel.ts:6175`).
  - `apps/server/src/app.ts:479` đã cấu hình sẵn `"PATCH"` trong CORS `allowMethods`.
  - Schema đầu vào dùng `.strict()` khóa chặt payload ở v1 chỉ gồm `{ due, dueTime?, notifyStudents? }`; khi v2 cần mở rộng sửa thêm `note` hoặc `sessionDate` có thể bổ sung trực tiếp trên cùng endpoint mà không làm phình bảng route.

### 1.3. ADR-03: Tách `validateAssignmentDeadline` dùng chung & Atomic `UPDATE ... RETURNING`
- **Quyết định:**
  1. Tách logic kiểm tra ngày/giờ hạn nộp VN tại `validateAssignmentTargetContext` (`apps/server/src/lib/assignments/class-assignment-service.ts:1208-1251`) thành helper thuần `validateAssignmentDeadline(input, now)` dùng chung cho `createClassAssignment`, `createClassAssignmentsBulk` và `updateClassAssignmentDeadline`.
  2. Thống nhất nhánh kiểm tra quá khứ hôm nay theo `effectiveDueTime = input.dueTime ?? "23:59"`: từ chối `PAST_TIME` khi `!(input.due === todayVN && effectiveDueTime === "23:59") && dueAtMs <= now.getTime()`. Do đó, `due === todayVN` + bỏ trống `dueTime` (mặc định `"23:59"`) hoặc truyền `dueTime: "23:59"` đều hợp lệ cả trong phút `23:59:00..23:59:59` VN (`ST-EAD-01 AC 6`).
  3. Cập nhật DB bằng đúng 1 câu lệnh `UPDATE class_assignment SET due = ?, due_at = ? WHERE id = ? AND class_id = ? AND org_id = ? AND class_study_pack_id IS NULL RETURNING ...`.
- **Lý do:**
  - SQLite/D1 đảm bảo tính nguyên tử trên single-row `UPDATE`, loại bỏ hoàn toàn cửa sổ TOCTOU nếu đồng nghiệp vừa gọi `recallClassAssignment` song song (khi đó `RETURNING` trả về 0 dòng → service trả `404 ASSIGNMENT_NOT_FOUND` và tuyệt đối không phát thông báo).
  - Không đụng bất kỳ dòng nào của `class_assignment_target`, `quiz_attempt`, `quiz_attempt_annotation`, `ai_grading_draft` hay R2 `MEDIA`.

### 1.4. ADR-04: Thiết kế Event `assignment_deadline_updated` tối giản & Fail-open
- **Quyết định:**
  - Dùng plain renderer mặc định của pipeline (`htmlBody: null`, `textBody: null`, giống `assignmentPublishedEvents` tại `templates.ts:219-242`).
  - Lọc danh sách học viên nhận thông báo bằng 1 câu SQL `SELECT` duy nhất (loại `demo-student:%`, ép `enrollment.status = 'active'`, ép `submitted_at IS NULL` và `NOT EXISTS` `quiz_attempt` `mode = 'assignment'` & `status = 'submitted'`).
  - Toàn bộ khối truy vấn người nhận + `emitNotifications` được bọc trong `try/catch` sau khi `UPDATE class_assignment` đã commit.
- **Lý do:** Nội dung thông báo chỉ gồm 1 câu thông báo rõ mốc cũ → mốc mới + CTA `/learn/quizzes/${assignmentId}`, không cần sinh HTML phức tạp dễ chạm ngưỡng 100 bind params/stmt hoặc giới hạn kích thước batch D1; đồng thời lỗi email/mailer không bao giờ làm hỏng thao tác cập nhật hạn của giáo viên (`EC-16`).

### 1.5. ADR-05: Modal dùng chung + Reactive Snapshot Refresh
- **Quyết định:** Tạo 1 modal dùng chung `EditAssignmentDeadlineModal` gắn vào cả 3 điểm vào (`ClassAssignmentsTab`, `assignments/index.tsx` + `PromptPreviewPanel`, `SessionMaterialsModal`), đi qua `useKernelFormSubmit` + `KernelAction` `"update-class-assignment-deadline"` và cơ chế refetch `['kernel']` chuẩn của `DataProvider`.
- **Lý do:** Tránh nhân bản logic validation giờ Việt Nam và tránh tự vá state cache cục bộ dễ lệch giữa 3 màn hình; nhờ `DataProvider` refetch toàn bộ `['kernel']`, `SessionMaterialsModal` nhận `sessionAssignments` reactive từ `ClassSessionsSection` nên tự hiển thị hạn mới ngay tại chỗ mà không cần đóng modal cha.

---

### 1.6. Bản đồ kiểm tra toàn diện mọi nơi Đọc / Ghi `due` và `dueAt` của `class_assignment`

| Tầng / File | Dòng tham chiếu | Vai trò | Cách xử lý `due` & `dueAt` | Tác động khi đổi hạn nộp |
| :--- | :--- | :--- | :--- | :--- |
| **Server Write** `apps/server/src/lib/assignments/class-assignment-service.ts` | `1208-1251`, `1523-1524`, `2056-2057` | Ghi mới (`create`, `createBulk`) & **Sửa hạn (`updateClassAssignmentDeadline`)** | Dùng `parseStartDateStrict` + `TIME_REGEX` + `vietnamDateTimeMs` → ghi đồng bộ `due` & `dueAt`. | Đã thống nhất cùng nguồn `validateAssignmentDeadline`. |
| **Server Write** `apps/server/src/lib/study-pack-assign.ts` | `420-431` | Ghi bài Bộ đề tự học | Chỉ chạm `classStudyPackId IS NOT NULL`. | Ngoài phạm vi (`isNull(classStudyPackId)` chặn). |
| **Server Read** `apps/server/src/routes/snapshot.ts` | `575-576`, `1127-1128` | Projection Teacher Kernel Snapshot | Lọc `isNull(classStudyPackId)`, trả `due` & `dueAt?.toISOString() ?? null`. | Tự động phản ánh hạn mới sau refetch `['kernel']`. |
| **Server Read** `apps/server/src/routes/kernel.ts` | `2361-2362`, `2485-2486` | Bổ sung HV (`POST .../targets`) | Đọc `ca.due`, `ca.dueAt` để phát `assignmentPublishedEvents` cho HV mới thêm. | HV bổ sung về sau tự nhận hạn mới nhất. |
| **Server Read** `apps/server/src/routes/enrollment-activation.ts` | `828-835` | `backfillClassAssignmentTargetsForStudent` | `dueAt IS NOT NULL AND dueAt > nowMs` (hoặc legacy `dueAt IS NULL AND due >= todayVN`). | Gia hạn bài `targetScope="class"` sang tương lai → HV kích hoạt mới tự động được giao bài (`EC-17b`). |
| **Server Cron** `apps/server/src/lib/notifications/daily-deadline-reminder.ts` | `122`, `178-185`, `232-235` | Cron 06:00 VN (`0 23 * * *` UTC) | Lọc `dueAt >= todayStart && dueAt < tomorrowStart` (hoặc legacy `dueAt IS NULL AND due = todayISO`), chỉ lớp `active`, chưa nộp. | Tự động chuyển ngày nhắc sang `D` mới và hiển thị đúng `HH:mm` mới. |
| **Server Read** `apps/server/src/routes/student-class.ts` | `251-252`, `494` | API Student Overview & Class Detail | Trả `due` và `dueAt?.toISOString() ?? null` trực tiếp từ D1. | Tự động cập nhật ngay mỗi lần client query/refetch. |
| **Server Read** `apps/server/src/routes/student.ts` | `2583-2584`, `2677-2680` | `GET /api/student/quizzes/:assignmentId` | Trả `due` và `dueAt?.toISOString() ?? null` từ D1. | Trang làm bài đọc hạn mới khi tải/refetch. |
| **Server Read** `apps/server/src/routes/grading.ts` | `269`, `831`, `1437` | Hàng đợi chấm & chi tiết bài chấm (`/api/grading`) | Chỉ đọc `due: classAssignment.due` (hiển thị ngày `dd/mm/yyyy`). | Đồng bộ `due` mới nhờ invalidate `["kernel", "grading"]`. |
| **Server Read (MCP)** `apps/server/src/lib/assignments/class-assignment-service.ts` | `936-937`, `1033` | `listClassAssignments` | Đọc `due` & `dueAt?.toISOString() ?? null`. | Tự động đồng bộ theo D1. |
| **Web Read** `apps/web/src/lib/repos/class-assignments.ts` | `15-16` | Map `snapshot.classAssignments` | Truyền nguyên `due` và `dueAt ?? null`. | Đồng bộ qua `['kernel']`. |
| **Web Read** `apps/web/src/components/assignments/assignment-status.ts` | `51-59`, `137-198` | `fmtDueDisplay`, `rollupStatus`, `studentSubmissionStatus` | Dùng `evaluateAssignmentDeadline` + `formatVietnamTimeHHMM`. | Tự tính lại `Đang mở` / `Quá hạn` / `Đã nộp` / `Đã nộp · trễ hạn`. |
| **Web Read** `apps/web/src/components/classes/class-assignments-tab.tsx` | `321`, `403`, `499-504` | Danh sách bài giao lớp | Gọi `rollupStatus`, `fmtDueDisplay`, `studentSubmissionStatus`. | Tự cập nhật & giữ nguyên `userOpenIds` accordion. |
| **Web Read** `apps/web/src/components/assignments/assignment-bank-helpers.ts` + `prompt-preview-panel.tsx` | `358`, `377` / `381` | Tab Lịch sử giao Ngân hàng đề | `buildHistoryItemView` gọi `rollupStatus` + `fmtDueDisplay`. | Tự cập nhật badge & hạn hiển thị ngay sau refetch. |
| **Web Read** `apps/web/src/components/class-detail/session-materials-modal.tsx` | `945` | Section bài tập trong Modal buổi học | Hiển thị `fmtDueDisplay(ca.due, ca.dueAt)`. | Tự cập nhật tại chỗ từ `sessionAssignments` reactive. |
| **Web Read** `apps/web/src/lib/dashboard-from-kernel.ts` + `routes/_auth/dashboard.tsx` | `237-244`, `761` / `118` | `atRiskRows` & `overdueUnsubmittedSummary` | Đánh giá quá hạn bằng `evaluateAssignmentDeadline`, bỏ lớp `paused`. | Bài gia hạn sang tương lai tự thoát khỏi danh sách cảnh báo quá hạn. |
| **Web Read** `apps/web/src/routes/_auth/students/$studentId.tsx` + `student-assignments.ts` | `141-146`, `186` / `26-28` | Hồ sơ học viên → Bài tập | Dùng `studentSubmissionStatus` + `fmtDueDisplay`. | Tự cập nhật hạn và nhãn trễ/quá hạn. |
| **Web Read** `apps/web/src/components/templates/template-composer-modal.tsx` | `342` | Chèn biến bài tập vào tin nhắn | Truyền `ca.due` (read-only). | Tự lấy `due` mới sau refetch `['kernel']`. |
| **Web Read** `apps/web/src/routes/_auth/grading/index.tsx` & `$attemptId.tsx` | `740-742` / `556`, `696` | Trang chấm điểm | Hiển thị `fmtDue(item.due)` / `fmtDue(data.due)`. | Đồng bộ sau invalidate `["kernel", "grading"]`. |
| **Student Read** `apps/student/src/lib/assignment-status.ts` | `102-123`, `142-250` | `formatQuizDueText`, `deriveAssignmentStatus` | Dùng `evaluateAssignmentDeadline` (`legacyDateLate: false` cho legacy `dueAt = null`). | Tự tính `overdue` / `due-soon` / `submitted` / `Nộp trễ`. |
| **Student Read** `apps/student/src/lib/student-overview-selectors.ts` | `204-246` | Hàng đợi việc cần làm (`NextTaskHero`, `GreetingHeader`) | Dùng `evaluateAssignmentDeadline` tính thứ tự ưu tiên & `remaining`. | Tự cập nhật bộ đếm quá hạn và thứ tự hero card. |
| **Student Read** `apps/student/src/components/overview/*`, `class/*`, `quiz/*` | Toàn bộ card/table/header | Hiển thị hạn, nhãn và bộ đếm | Đều đi qua `deriveAssignmentStatus`, `formatQuizDueText` hoặc `evaluateAssignmentDeadline`. | Tự đồng bộ khi query `student` (`staleTime` 60s) refetch/reload. |

*(Ghi chú thêm: `apps/student/src/components/class/class-detail-helpers.ts:310` dùng `resolveStudyPackExpectedDate` chủ yếu cho lộ trình Self Study Plan `classStudyPackId !== null`, nhưng cũng fallback đọc `due` rồi `dueAt` nếu `availableAt` trống — hoàn toàn tương thích khi `due` và `dueAt` đồng bộ nhau).*

---

## 2. Hợp đồng API `PATCH` & `packages/api/src/contracts.ts`

### 2.1. Endpoint & Quy ước HTTP
- **Method & Path:** `PATCH /api/classes/:id/assignments/:assignmentId`
- **Authentication & App Gate:** Cookie session qua `bootstrapMiddleware` (`/api/*`) + `kernelCtx` (`!ctx` → `401`).
- **Content-Type:** `application/json` (bắt buộc bởi `readBody`, thiếu → `415`).

### 2.2. Cập nhật `packages/api/src/contracts.ts`

1. **Bổ sung mã lỗi vào `CLASS_ASSIGNMENT_ERROR_CODES` (dòng `2009–2021`):**

```ts
export const CLASS_ASSIGNMENT_ERROR_CODES = {
	ASSIGNMENT_LIMIT_REACHED: "ASSIGNMENT_LIMIT_REACHED",
	PROMPT_NOT_READY: "PROMPT_NOT_READY",
	PROMPT_NOT_FOUND: "PROMPT_NOT_FOUND",
	DUPLICATE_PROMPTS: "DUPLICATE_PROMPTS",
	INVALID_SESSION: "INVALID_SESSION",
	/** Ngày hạn nộp không hợp lệ lịch, sai định dạng hoặc ở quá khứ theo giờ VN. */
	INVALID_DATE: "INVALID_DATE",
	/** Giờ hạn nộp trong ngày hôm nay đã trôi qua so với thời điểm hiện tại (trừ 23:59). */
	PAST_TIME: "PAST_TIME",
	/** Lượt giao đã có ít nhất một học viên nộp bài nên không thể thu hồi. */
	HAS_SUBMISSIONS: "ASSIGNMENT_HAS_SUBMISSIONS",
	/** Lượt giao không tồn tại hoặc không thuộc lớp/tổ chức. */
	NOT_FOUND: "ASSIGNMENT_NOT_FOUND",
} as const;
```

2. **Thêm Request & Response Zod `.strict()` Schemas (đặt ngay sau `ClassAssignmentRecallResponse`, dòng `2090`):**

```ts
/**
 * Cập nhật hạn nộp (ngày + giờ VN) cho lượt giao bài tập thường (`class_study_pack_id IS NULL`).
 * - `due`: ISO `yyyy-mm-dd` bắt buộc; kiểm tra ngày lịch thực & >= todayVN ở service.
 * - `dueTime`: giờ 24h `HH:MM` theo múi giờ Việt Nam (tùy chọn, mặc định `"23:59"`).
 * - `notifyStudents`: tùy chọn, mặc định `true` — gửi thông báo `assignment_deadline_updated`
 *   cho học viên đang học chưa nộp bài khi có thay đổi thực sự.
 */
export const classAssignmentDeadlineUpdateSchema = z
	.object({
		due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		dueTime: z.string().regex(TIME_REGEX).optional(),
		notifyStudents: z.boolean().optional(),
	})
	.strict();
export type ClassAssignmentDeadlineUpdate = z.infer<
	typeof classAssignmentDeadlineUpdateSchema
>;

export const classAssignmentDeadlineUpdateResponseSchema = z
	.object({
		id: z.string().min(1),
		classId: z.string().min(1),
		due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		dueAt: z.string().datetime(),
		previousDue: z.string(),
		previousDueAt: z.string().datetime().nullable(),
		changed: z.boolean(),
		notifiedStudentCount: z.number().int().min(0),
	})
	.strict();
export type ClassAssignmentDeadlineUpdateResponse = z.infer<
	typeof classAssignmentDeadlineUpdateResponseSchema
>;
```

### 2.3. Bảng mã HTTP Status & Response Shapes

| HTTP Status | Điều kiện kích hoạt | Response Body |
| :--- | :--- | :--- |
| **`200 OK`** | Cập nhật thành công hoặc no-op idempotent | `{ id, classId, due, dueAt, previousDue, previousDueAt, changed, notifiedStudentCount }` |
| **`400 Bad Request`** | Lỗi tầng `readBody`: JSON hỏng hoặc sai Zod `.strict()` (`field` lạ, thiếu `due`, `due` không khớp `\d{4}-\d{2}-\d{2}`, `dueTime` không khớp `TIME_REGEX`, sai kiểu `notifyStudents`) | `{ "error": "invalid json" }` hoặc `{ "error": "invalid body" }` |
| **`400 Bad Request`** | Ngày không tồn tại trên lịch (`"2026-02-31"`), hoặc `due < todayVN` | `{ "error": "invalid due date", "code": "INVALID_DATE", "reason": "invalid-date" }` |
| **`400 Bad Request`** | `due === todayVN`, `effectiveDueTime !== "23:59"`, và `vietnamDateTimeMs(due, effectiveDueTime) <= now.getTime()` | `{ "error": "invalid due time", "code": "PAST_TIME", "reason": "past-time" }` |
| **`401 Unauthorized`** | Chưa đăng nhập (`!ctx`) | `{ "error": "unauthorized" }` |
| **`403 Forbidden`** | `session.role === "student"` / `"admin"` (`bootstrapMiddleware`) hoặc `ctx.role` ngoài `canPublishGrade` (như `"ta"`, role lạ) | `{ "error": "forbidden", "code": "FORBIDDEN" }` *(hoặc mã bootstrap `STUDENT_ON_TEACHER_APP` / `ADMIN_ON_TEACHER_APP`)* |
| **`404 Not Found`** | `assignmentId` không tồn tại, thuộc `orgId` khác, thuộc `classId` khác, hoặc `class_study_pack_id IS NOT NULL` | `{ "error": "assignment not found", "code": "ASSIGNMENT_NOT_FOUND" }` |
| **`415 Unsupported Media Type`** | `Content-Type` không bắt đầu bằng `application/json` | `{ "error": "content-type must be application/json" }` |

### 2.4. Chuẩn đồng bộ `due` ↔ `dueAt`, No-op & Legacy `dueAt === null`

1. **Tính toán mốc giờ VN (`packages/api/src/vietnam-date.ts`):**
   - `todayVN = vietnamTodayISO(now)`
   - `effectiveDueTime = input.dueTime ?? "23:59"`
   - `dueAtMs = vietnamDateTimeMs(input.due, effectiveDueTime)` (tức `Date.parse("${due}T${effectiveDueTime}:00+07:00")`)
   - `dueAtDate = new Date(dueAtMs)` → bất biến sau lưu: `dueAt !== null` và `vietnamDateKeyOf(dueAtDate) === input.due`.
2. **Kiểm tra No-op idempotent:**
   - Điều kiện khớp: `existing.due === input.due && existing.dueAt !== null && existing.dueAt.getTime() === dueAtMs`.
   - Khi khớp: **không** chạy `UPDATE`, **không** gửi thông báo, trả `200 OK` với `changed: false`, `notifiedStudentCount: 0`, `previousDue: existing.due`, `previousDueAt: existing.dueAt.toISOString()`, `due: existing.due`, `dueAt: existing.dueAt.toISOString()`.
3. **Nâng cấp bản ghi legacy (`existing.dueAt === null`):**
   - Do `existing.dueAt === null`, điều kiện no-op ở trên trả về `false` ngay cả khi giáo viên giữ nguyên ngày `due` (`>= todayVN`) và dùng `dueTime: "23:59"` để chốt giờ.
   - Hệ thống ghi `due` và `dueAt = new Date(dueAtMs)` (`changed: true`, `previousDueAt: null`). Nếu giáo viên chọn `notifyStudents !== false`, thông báo hiển thị `{oldDueLabel}` dạng `dd/mm/yyyy` nhờ fallback của `formatAssignmentDueLabel(previousDue, null)`.

---

## 3. Thiết kế Service `updateClassAssignmentDeadline` & Route `kernel.ts`

### 3.1. Route handler trong `apps/server/src/routes/kernel.ts`

Import thêm từ `@teacher-os/api/contracts`: `classAssignmentDeadlineUpdateSchema`, `type ClassAssignmentDeadlineUpdateResponse`.  
Import thêm từ `../lib/assignments/class-assignment-service`: `updateClassAssignmentDeadline`.

Đặt ngay sau `kernel.delete("/classes/:id/assignments/:assignmentId", ...)` (tại dòng `2517`):

```ts
	kernel.patch("/classes/:id/assignments/:assignmentId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classAssignmentDeadlineUpdateSchema);
		if (!body.ok) return body.response;
		const classId = c.req.param("id");
		const assignmentId = c.req.param("assignmentId");

		const result = await updateClassAssignmentDeadline(
			deps.getDb(),
			ctx.orgId,
			classId,
			assignmentId,
			body.data,
			{
				getNotificationDeps: () => notificationDepsFrom(deps),
				now: deps.now,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					code: result.code,
					...(result.reason ? { reason: result.reason } : {}),
				},
				result.status,
			);
		}
		return c.json(
			result.data satisfies ClassAssignmentDeadlineUpdateResponse,
			200,
		);
	});
```

### 3.2. Thiết kế Service trong `apps/server/src/lib/assignments/class-assignment-service.ts`

#### a. Đồng bộ `CLASS_ASSIGNMENT_SERVICE_CODES`
Đổi dòng `71–72`:
```ts
	INVALID_DATE: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
	PAST_TIME: CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME,
```

#### b. Tách helper thuần `validateAssignmentDeadline` dùng chung
Trích đoạn `1208–1251` của `validateAssignmentTargetContext` thành helper thuần (và thay thế đoạn tương ứng trong `validateAssignmentTargetContext` bằng lời gọi helper này):

```ts
export interface ValidatedAssignmentDeadline {
	todayVN: string;
	effectiveDueTime: string;
	dueAtMs: number;
	dueAtDate: Date;
}

export function validateAssignmentDeadline(
	input: { due: string; dueTime?: string },
	now: Date = new Date(),
): ClassAssignmentServiceResult<ValidatedAssignmentDeadline> {
	const todayVN = vietnamTodayISO(now);
	if (!parseStartDateStrict(input.due) || input.due < todayVN) {
		return {
			ok: false,
			status: 400,
			error: "invalid due date",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			reason: "invalid-date",
		};
	}
	if (input.dueTime !== undefined && !TIME_REGEX.test(input.dueTime)) {
		return {
			ok: false,
			status: 400,
			error: "invalid due time",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			reason: "invalid-date",
		};
	}
	const effectiveDueTime = input.dueTime ?? "23:59";
	const dueAtMs = vietnamDateTimeMs(input.due, effectiveDueTime);
	if (Number.isNaN(dueAtMs)) {
		return {
			ok: false,
			status: 400,
			error: "invalid due date",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			reason: "invalid-date",
		};
	}
	if (
		!(input.due === todayVN && effectiveDueTime === "23:59") &&
		dueAtMs <= now.getTime()
	) {
		return {
			ok: false,
			status: 400,
			error: "invalid due time",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.PAST_TIME,
			reason: "past-time",
		};
	}
	return {
		ok: true,
		data: {
			todayVN,
			effectiveDueTime,
			dueAtMs,
			dueAtDate: new Date(dueAtMs),
		},
	};
}
```
*Lưu ý kỹ thuật:* So với code cũ ở dòng `1239` (có `input.dueTime !== undefined &&`), biểu thức mới nhất quán `!(input.due === todayVN && effectiveDueTime === "23:59") && dueAtMs <= now.getTime()`. Khi bỏ trống `dueTime`, `effectiveDueTime` là `"23:59"`, nên vẫn luôn hợp lệ cho `todayVN` theo đúng `ST-EAD-01 AC 6`, không làm thay đổi hành vi của `createClassAssignment` / `createClassAssignmentsBulk`.

#### c. Hàm `updateClassAssignmentDeadline`

```ts
export interface UpdateClassAssignmentDeadlineInput {
	due: string;
	dueTime?: string;
	notifyStudents?: boolean;
}

export interface UpdateClassAssignmentDeadlineDeps {
	getNotificationDeps?: () => NotificationDeps;
	now?: () => Date;
}

export async function updateClassAssignmentDeadline(
	db: Db,
	orgId: string,
	classId: string,
	assignmentId: string,
	input: UpdateClassAssignmentDeadlineInput,
	deps?: UpdateClassAssignmentDeadlineDeps,
): Promise<ClassAssignmentServiceResult<ClassAssignmentDeadlineUpdateResponse>> {
	const now = deps?.now ? deps.now() : new Date();
	const validated = validateAssignmentDeadline(
		{ due: input.due, dueTime: input.dueTime },
		now,
	);
	if (!validated.ok) return validated;

	const { dueAtMs, dueAtDate } = validated.data;

	// 1. Pre-read có lọc orgId + classId + classStudyPackId IS NULL.
	//    KHÔNG lọc classTable.status = 'active' để cho phép gia hạn ở cả lớp active & paused (BR-04).
	const [existing] = await db
		.select({
			id: classAssignment.id,
			classId: classAssignment.classId,
			title: classAssignment.title,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
		})
		.from(classAssignment)
		.where(
			and(
				eq(classAssignment.id, assignmentId),
				eq(classAssignment.classId, classId),
				eq(classAssignment.orgId, orgId),
				isNull(classAssignment.classStudyPackId),
			),
		)
		.limit(1);

	if (!existing) {
		return {
			ok: false,
			status: 404,
			error: "assignment not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_NOT_FOUND,
		};
	}

	const previousDue = existing.due;
	const previousDueAt = existing.dueAt ? existing.dueAt.toISOString() : null;

	// 2. Idempotent No-op (chỉ tính no-op khi bản ghi đã có dueAt khác null).
	if (
		existing.due === input.due &&
		existing.dueAt !== null &&
		existing.dueAt.getTime() === dueAtMs
	) {
		return {
			ok: true,
			data: {
				id: existing.id,
				classId: existing.classId,
				due: existing.due,
				dueAt: existing.dueAt.toISOString(),
				previousDue,
				previousDueAt,
				changed: false,
				notifiedStudentCount: 0,
			},
		};
	}

	// 3. Atomic single-statement UPDATE (chỉ chạm 2 cột due & due_at, giữ nguyên 100% targets/attempts/media).
	const [updated] = await db
		.update(classAssignment)
		.set({
			due: input.due,
			dueAt: dueAtDate,
		})
		.where(
			and(
				eq(classAssignment.id, assignmentId),
				eq(classAssignment.classId, classId),
				eq(classAssignment.orgId, orgId),
				isNull(classAssignment.classStudyPackId),
			),
		)
		.returning({
			id: classAssignment.id,
			classId: classAssignment.classId,
			title: classAssignment.title,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
		});

	// Phòng thủ race condition nếu bài vừa bị recallClassAssignment xóa giữa Pre-read và UPDATE.
	if (!updated) {
		return {
			ok: false,
			status: 404,
			error: "assignment not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_NOT_FOUND,
		};
	}

	const newDueAtIso = (updated.dueAt ?? dueAtDate).toISOString();

	// 4. Phát thông báo cho học viên active chưa nộp (fail-open tuyệt đối).
	let notifiedStudentCount = 0;
	if (input.notifyStudents !== false && deps?.getNotificationDeps) {
		try {
			const unsubmittedRows = await db
				.select({ studentId: classAssignmentTarget.studentId })
				.from(classAssignmentTarget)
				.innerJoin(
					enrollment,
					and(
						eq(enrollment.orgId, orgId),
						eq(enrollment.classId, classId),
						eq(enrollment.studentId, classAssignmentTarget.studentId),
						eq(enrollment.status, "active"),
					),
				)
				.where(
					and(
						eq(classAssignmentTarget.orgId, orgId),
						eq(classAssignmentTarget.assignmentId, assignmentId),
						isNull(classAssignmentTarget.submittedAt),
						notLike(classAssignmentTarget.studentId, "demo-student:%"),
						sql`NOT EXISTS (
							SELECT 1 FROM ${quizAttempt}
							WHERE ${quizAttempt.orgId} = ${orgId}
								AND ${quizAttempt.assignmentId} = ${assignmentId}
								AND ${quizAttempt.studentId} = ${classAssignmentTarget.studentId}
								AND ${quizAttempt.mode} = 'assignment'
								AND ${quizAttempt.status} = 'submitted'
						)`,
					),
				);

			const recipientIds = [...new Set(unsubmittedRows.map((r) => r.studentId))];
			if (recipientIds.length > 0) {
				const enqueued = await emitNotifications(
					deps.getNotificationDeps(),
					orgId,
					assignmentDeadlineUpdatedEvents({
						classAssignmentId: updated.id,
						title: updated.title,
						previousDue,
						previousDueAt,
						due: updated.due,
						dueAt: newDueAtIso,
						editedAtMs: now.getTime(),
						studentIds: recipientIds,
					}),
				);
				notifiedStudentCount = enqueued.createdIds.length;
			}
		} catch (error) {
			console.error(
				"[class-assignment] deadline update notification failed (update preserved):",
				error,
			);
		}
	}

	return {
		ok: true,
		data: {
			id: updated.id,
			classId: updated.classId,
			due: updated.due,
			dueAt: newDueAtIso,
			previousDue,
			previousDueAt,
			changed: true,
			notifiedStudentCount,
		},
	};
}
```

#### d. Mở rộng dọn thông báo trong `recallClassAssignment`
Tại dòng `1795` và `1811` của `class-assignment-service.ts`, đổi:
```ts
eq(notificationRecord.eventType, "assignment_published")
```
thành:
```ts
inArray(notificationRecord.eventType, [
	"assignment_published",
	"assignment_deadline_updated",
])
```

#### e. Cam kết bảo toàn dữ liệu (`BR-01`)
Thao tác `updateClassAssignmentDeadline` **KHÔNG** `UPDATE` hoặc `DELETE` trên:
- `class_assignment_target` (giữ nguyên danh sách học viên và `submitted_at`).
- `quiz_attempt` (giữ nguyên `status`, `questions_snapshot`, `option_bank_snapshot`, `answers`, `essay`, `media_key`, `media_name`, `media_type`, `media_size`, `media_uploaded_at`, `correct_count`, `grade_scores`, `grade_scale`, `grade_feedback`, `graded_at`, `started_at`, `submitted_at`).
- `quiz_attempt_annotation`, `ai_grading_draft`.
- R2 bucket `MEDIA`.

---

## 4. Thiết kế Event `assignment_deadline_updated` & Đồng bộ Cron Nhắc hạn

### 4.1. Contract & Nhãn hiển thị
1. `packages/api/src/contracts.ts`:
   - `NOTIFICATION_EVENT_TYPES` (dòng `6084`): thêm `"assignment_deadline_updated"` ngay sau `"assignment_published"`.
   - `NOTIFICATION_EVENT_GROUP_BY_TYPE` (dòng `6110`): thêm `assignment_deadline_updated: "assignment"`.
2. `apps/web/src/routes/_auth/notifications/index.tsx`:
   - `EVENT_TYPE_LABELS` (dòng `137`): thêm `assignment_deadline_updated: "Đổi hạn nộp"`.
3. **Kiểm tra Exhaustiveness trên toàn repo:** Toàn bộ các consumer khác (`enqueue.ts`, `deliver.ts`, `notification-logs.ts`, `student.ts` `/api/student/inbox`, `notification-bell.tsx`) đọc động từ `NOTIFICATION_EVENT_TYPES` / `NOTIFICATION_EVENT_GROUP_BY_TYPE` hoặc không switch cứng trên `NotificationEventType`. Không có chỗ nào khác bị lỗi compile TS.

### 4.2. Template Builder trong `apps/server/src/lib/notifications/templates.ts`

Tái sử dụng `formatAssignmentDueLabel` hiện có (dòng `249–254`):

```ts
/**
 * Sự kiện "đổi hạn nộp bài tập" — 1 sự kiện mỗi học viên đang active chưa nộp bài.
 * `editedAtMs` gắn vào `idempotencyKey` (giống `scheduleChangedEvents`) để các lần
 * chỉnh sửa hợp lệ kế tiếp không bị chặn trùng khóa với lần sửa trước hoặc `assignment_published`.
 */
export function assignmentDeadlineUpdatedEvents(input: {
	classAssignmentId: string;
	title: string;
	previousDue: string;
	previousDueAt?: string | null;
	due: string;
	dueAt?: string | null;
	editedAtMs: number;
	studentIds: readonly string[];
}): NotificationEvent[] {
	const oldDueLabel = formatAssignmentDueLabel(
		input.previousDue,
		input.previousDueAt,
	);
	const newDueLabel = formatAssignmentDueLabel(input.due, input.dueAt);

	return input.studentIds.map((studentId) => ({
		studentId,
		eventType: "assignment_deadline_updated",
		idempotencyKey: `assignment_deadline_updated:${input.classAssignmentId}:${input.editedAtMs}:${studentId}`,
		title: "Cập nhật hạn nộp bài tập",
		body: `Hạn nộp bài tập “${input.title}” đã được giáo viên điều chỉnh từ ${oldDueLabel} sang ${newDueLabel}.`,
		linkPath: `/learn/quizzes/${input.classAssignmentId}`,
		refType: "class_assignment",
		refId: input.classAssignmentId,
	}));
}
```

- **Kênh gửi (`channels`):** Không truyền `channels` trong event để `enqueueNotifications` (`enqueue.ts:78-102`) tự suy:
  - Học viên có `student.email` hợp lệ → `channels = "email,in_app"`, `status = "queued"`, đẩy qua `deliverNotifications` gửi email ngay (hoặc nền qua `runInBackground`).
  - Học viên trống email → `channels = "in_app"`, `status = "sent"`, `sentAt = now` (hiển thị ngay trong chuông thông báo cổng học viên).
- **Lọc đối tượng chặt:**
  - `demo-student:%`: bị loại ở SQL query (`notLike(..., "demo-student:%")`).
  - Học viên `enrollment.status !== 'active'`: bị loại bởi `INNER JOIN enrollment`.
  - Học viên đã nộp (`submitted_at IS NOT NULL` hoặc có `quiz_attempt` `mode = 'assignment'` & `status = 'submitted'`): bị loại ở SQL `WHERE`.
  - Học viên đang làm dở (`quiz_attempt.status = 'in_progress'`, `submitted_at IS NULL`): **được** nhận thông báo.
- **Fail-open:** Bọc trong `emitNotifications` (và `try/catch` vòng ngoài tại service) nên lỗi Resend hay DB enqueue không làm thất bại request `PATCH`.

### 4.3. Đồng bộ tự nhiên với Cron nhắc hạn 06:00 VN (`daily-deadline-reminder.ts`)

`runDailyDeadlineReminderCron` (`apps/server/src/lib/notifications/daily-deadline-reminder.ts:101-187`) chạy tại `0 23 * * *` UTC (`06:00` sáng giờ Việt Nam) và truy vấn trực tiếp bảng `class_assignment`:
- **Dời hạn sang ngày tương lai `D`:** Khi cron chạy ở ngày hạn cũ, `class_assignment.due_at` đã nằm ngoài `[todayStart, tomorrowStart)` nên bài không còn xuất hiện trong digest cũ; tới 06:00 VN ngày `D`, bài tự động lọt vào nhóm `homework` với `dueTimeLabel = formatVietnamTimeHHMM(row.dueAt)` đúng giờ mới.
- **Dời hạn về chính hôm nay sau 06:00 VN:** Cron 06:00 sáng hôm nay đã qua (và `daily_deadline_reminder:${studentId}:${dateISO}` giữ trần 1 email digest/học viên/ngày), nên học viên vẫn nắm mốc mới tức thì qua thông báo `assignment_deadline_updated`.
- **Lớp `paused`:** Cron inner-join `eq(classTable.status, "active")` (dòng `141`) nên đổi hạn ở lớp tạm dừng không phát sinh nhắc hạn tự động nhầm.
- **Bất biến lịch sử:** Không sửa/xóa bản ghi `assignment_published` đã gửi trước đó khi đổi hạn.

---

## 5. Chiến lược Cache Invalidation, Command Bus & UI State Sync

### 5.1. Wiring trong `apps/web` Command Bus

1. **`apps/web/src/lib/data-actions.ts`:** Thêm vào union `KernelAction`:
```ts
	| {
			/** Điều chỉnh hạn nộp (ngày/giờ VN) cho lượt giao bài tập thường. */
			type: "update-class-assignment-deadline";
			classId: string;
			assignmentId: string;
			due: string;
			dueTime?: string;
			notifyStudents?: boolean;
	  }
```

2. **`apps/web/src/lib/repos/kernel.ts`:**
   - Thêm case vào `kernelCommand(action)` (ngay sau `recall-class-assignment` ở dòng `275`):
     ```ts
		case "update-class-assignment-deadline":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/assignments/${encodeURIComponent(action.assignmentId)}`,
				method: "PATCH",
				body: {
					due: action.due,
					...(action.dueTime ? { dueTime: action.dueTime } : {}),
					...(action.notifyStudents !== undefined
						? { notifyStudents: action.notifyStudents }
						: {}),
				},
			};
     ```
   - Mở rộng `KernelCommandPayload` (dòng `522`), `KernelWriteEnvelope` (dòng `569`), `parseWriteEnvelope` (dòng `583`), và `createKernelCommandBus.runOne` (dòng `1034–1059`) với các trường tùy chọn:
     - `due?: string`
     - `dueAt?: string`
     - `changed?: boolean`
     - `notifiedStudentCount?: number`
     *(Chú ý kiểm tra kiểu rõ ràng trong `parseWriteEnvelope`: `typeof record.changed === "boolean"`, `typeof record.notifiedStudentCount === "number"`, `typeof record.due === "string"`, `typeof record.dueAt === "string"` — tránh mất dữ liệu trả về từ 200 OK).*

3. **`apps/web/src/lib/use-kernel-form-submit.ts`:**
   - Bổ sung vào `lockFailureMessage` (dòng `57`):
     - `case CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE:` → `"Chọn hạn nộp từ hôm nay trở đi."`
     - `case CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME:` → `"Giờ hạn nộp hôm nay phải sau thời điểm hiện tại."`
   - **Không** thêm `INVALID_DATE` / `PAST_TIME` vào khối `void refresh()` ở dòng `112–128` (chỉ có `NOT_FOUND` kích hoạt `void refresh()` để đồng bộ lại danh sách khi bài vừa bị đồng nghiệp thu hồi).

### 5.2. Ma trận Cache Invalidation (`apps/web` & `apps/student`)

| Cổng | Query / Cache | Cơ chế đồng bộ sau `PATCH` | Ghi chú |
| :--- | :--- | :--- | :--- |
| **`apps/web`** | `['kernel']` (`DataProvider`) | `createKernelCommandBus` tự `refetchQueries(kernelQueryKey, { throwOnError: true })` trước khi resolve `{ kind: "refreshed" }` | Tự động cập nhật `ClassAssignmentsTab`, `PromptPreviewPanel` (`historyItems`), `SessionMaterialsModal` (`sessionAssignments`), `Dashboard` (`overdueUnsubmittedSummary`), `Students/$studentId`, `TemplateComposerModal`. |
| **`apps/web`** | `attendance`, `reminders`, `sessionMaterials`, `classStudyPacks` | `DataProvider` tự invalidate ngay sau khi `['kernel']` refetch xong (`data-provider.tsx:133-146`) | Đảm bảo `dashboard-reminders` khớp ngay. |
| **`apps/web`** | `["kernel", "grading"]` | Modal gọi `queryClient.invalidateQueries({ queryKey: ["kernel", "grading"] })` khi `res.changed !== false` | Cập nhật nhãn `Hạn dd/mm/yyyy` ở `/grading` và `/grading/$attemptId`. |
| **`apps/web`** | `notificationLogsAllQueryKey` (`["kernel", "notification-logs"]`) | Modal gọi `queryClient.invalidateQueries({ queryKey: notificationLogsAllQueryKey })` khi `(res.notifiedStudentCount ?? 0) > 0` | Màn `/notifications` hiện ngay dòng log `assignment_deadline_updated` (`"Đổi hạn nộp"`). |
| **`apps/student`** | `["student", "overview"]`, `["student", "class", ...]`, `["student", "quiz", ...]`, `["student", "inbox"]` | **0 file bắt buộc sửa ở v1.** Server đọc trực tiếp D1; `staleTime` = `60_000` (overview/class/quiz) và `10_000` (inbox). Reload hoặc điều hướng mới tự lấy hạn mới & badge mới. | Cải tiến tùy chọn không chặn v1: trong `NotificationBell.handleInboxItemClick`, nếu `item.eventType === "assignment_deadline_updated"`, có thể invalidate `["student", "overview"]`, `["student", "class"]`, `["student", "quiz"]` để HV mở từ chuông thông báo trong cùng tab đang mở thấy hạn mới ngay dù chưa hết 60s. |

---

### 5.3. Thiết kế Chi tiết `EditAssignmentDeadlineModal` (`apps/web/src/components/assignments/edit-assignment-deadline-modal.tsx`)

1. **Props & Signature:**
```ts
export interface EditAssignmentDeadlineModalProps {
	open: boolean;
	assignment: ClassAssignment | null;
	className?: string;
	/** Raw JSON/legacy schedule string của lớp để bật chip "Cuối buổi" nếu có buổi tương lai. */
	classSchedule?: string;
	/** Danh sách studentId đang enrollment.status = 'active' trong lớp (khớp filter server). */
	activeStudentIds?: readonly string[];
	onClose: () => void;
	onUpdated?: (info: {
		assignmentId: string;
		due: string;
		dueAt?: string;
		changed: boolean;
		notifiedStudentCount: number;
	}) => void;
}
```

2. **Prefill & Reset State:**
   - Hàm suy giá trị khởi tạo từ `assignment`:
     - `parsedDueAtMs = assignment.dueAt ? Date.parse(assignment.dueAt) : Number.NaN`
     - `hasValidDueAt = Number.isFinite(parsedDueAtMs)`
     - `initialDue = hasValidDueAt ? vietnamDateKeyOf(new Date(parsedDueAtMs)) : assignment.due`
     - `initialDueTime = hasValidDueAt ? formatVietnamTimeHHMM(parsedDueAtMs) : "23:59"`
   - Khi `open` chuyển `false → true` hoặc `assignment?.id` thay đổi:
     - Reset `due = initialDue`, `dueTime = initialDueTime`, `duePreset = null`, `dueDateInvalid = false`, `dueTimeInvalid = false`, `dueTouched = false`, `dueTimeTouched = false`, `notifyStudents = true`, `validationNowMs = Date.now()`, `formResetKey += 1`, và `submit.reset()`.
   - `formResetKey` truyền làm `key` cho `DatePickerInput` và `TimeInput24h` (tăng cả khi bấm `DuePresetChips`) để ép 2 input reset `draftText` đồng bộ theo state mới (tránh lệch buffer nội bộ của `DatePickerInput`).

3. **Preset Chips, Validation VN & Trạng thái `isUnchanged`:**
   - Tái sử dụng `DuePresetChips`, `dueChoiceForPreset`, `nextSessionDue`, `parseSchedule` (`@teacher-os/api/format-schedule`) khi có `classSchedule` hợp lệ (fallback `schedule` rỗng → tắt chip `"Cuối buổi"`).
   - Logic kiểm tra hợp lệ theo chuẩn `AssignClassPromptModal` (`assign-class-prompt-modal.tsx:375-403`):
     - `todayVN = vietnamTodayISO(new Date(validationNowMs))`
     - `dueValidDate = !dueDateInvalid && Boolean(due && parseStartDateStrict(due) !== null)`
     - `dueTimeValid = !dueTimeInvalid && Boolean(dueTime && parseTimeHHMM(dueTime) !== null)`
     - `normalizedDueTime = parseTimeHHMM(dueTime) ?? dueTime`
     - `dueAtMs = dueValidDate && dueTimeValid ? vietnamDateTimeMs(due, normalizedDueTime) : Number.NaN`
     - `dueDateNotPast = dueValidDate && due >= todayVN`
     - `dueTimeNotPast = dueDateNotPast && (due > todayVN || normalizedDueTime === "23:59" || (Number.isFinite(dueAtMs) && dueAtMs > validationNowMs))`
     - `dueOk = dueValidDate && dueTimeValid && dueDateNotPast && dueTimeNotPast`
   - Bổ sung check thay đổi:
     - `isUnchanged = hasValidDueAt && due === initialDue && normalizedDueTime === initialDueTime`
   - Điều kiện disable nút `"Lưu hạn nộp"`:
     - `submit.saving || submit.submitBlocked || terminalBlocked || !dueOk || isUnchanged`
   - Khi bấm Submit (`handleSubmit`): lấy lại `clickNowMs = Date.now()`, `setValidationNowMs(clickNowMs)` và kiểm tra lại `clickTimeOk` với `clickNowMs` trước khi gọi `submit.run` (chống race khi giáo viên mở modal để qua phút).

4. **Tính toán khối Thông báo & Cảnh báo rút ngắn hạn:**
   - `totalTargets = assignment.targets.length`
   - `submittedCount = assignment.targets.filter((t) => isSubmissionTargetSubmitted(t)).length`
   - `inProgressCount = assignment.inProgressCount ?? 0`
   - `activeSet = activeStudentIds ? new Set(activeStudentIds) : null`
   - `activeUnsubmittedCount = assignment.targets.filter((t) => !isSubmissionTargetSubmitted(t) && (activeSet === null || activeSet.has(t.studentId))).length`
   - **Cảnh báo rút ngắn hạn (`newlyLateCount`):**
     - Khi `dueOk && Number.isFinite(dueAtMs)`: đếm số target có `target.submittedAt !== null` và `Number.isFinite(Date.parse(target.submittedAt)) && Date.parse(target.submittedAt) > dueAtMs`.
     - Nếu `newlyLateCount > 0`: hiển thị hộp cảnh báo non-blocking (`role="note"`, `border-warn/60 bg-warn-soft`) với copy chuẩn `po-spec.md`.
   - **Checkbox thông báo:**
     - Nếu `activeUnsubmittedCount > 0`: hiển thị `<input type="checkbox" checked={notifyStudents} onChange={...} />` kèm nhãn `"Thông báo hạn nộp mới cho {U} học viên chưa nộp"`.
     - Nếu `activeUnsubmittedCount === 0`: ẩn checkbox và hiển thị ghi chú (nếu `submittedCount === totalTargets`: `"Tất cả học viên đã nộp bài — sẽ không gửi thông báo."`; ngược lại `"Không còn học viên đang học nào chưa nộp — sẽ không gửi thông báo."`).

5. **Xử lý Lỗi, Reconcile & Toast:**
   - `terminalBlocked = failureStatus === 403 || failureStatus === 404 || failureCode === CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND` (khi `true`, ẩn nút `"Lưu hạn nộp"`, đổi nút `"Hủy"` thành `"Đóng"`).
   - Fallback cho `404` nếu không có `code`: `"Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại."` kèm `void refresh()`.
   - Fallback cho `403`: `"Bạn không có quyền điều chỉnh hạn nộp bài tập này."`
   - `submit.notice` → render `<KernelSubmitNotice>` với `onReconcile`, nút đồng bộ lại chạy `submit.reconcile()`.
   - Khi `res.kind === "refreshed"`:
     - Invalidate `["kernel", "grading"]` (nếu `res.changed !== false`) và `notificationLogsAllQueryKey` (nếu `(res.notifiedStudentCount ?? 0) > 0`).
     - Hiện `toast.success(...)` theo đúng Copy Matrix của `po-spec.md`.
     - Gọi `onUpdated?.(...)` và `onClose()`.

---

### 5.4. Tích hợp 3 điểm vào UI, giữ trạng thái & Focus Return (`ST-EAD-05`)

1. **Điểm vào 1 — `apps/web/src/components/classes/class-assignments-tab.tsx`:**
   - Đổi tên/bổ sung biến quyền `canManageAssignments = data.viewer?.role === undefined || canPublishGrade(data.viewer.role)`.
   - State `editingAssignment: ClassAssignment | null` và ref map `editBtnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map())` + `lastEditedTriggerIdRef = useRef<string | null>(null)`.
   - Trong hàng header mỗi bài (dòng `470–490`):
     - Hiện nút `"Đổi hạn"` (icon `CalendarClock` từ `lucide-react`, `data-testid={`edit-deadline-btn-${ca.id}`}`, `aria-label={`Đổi hạn nộp bài ${ca.title}`}`) cho **mọi bài** khi `canManageAssignments` (kể cả `doneCount > 0` và lớp `paused`).
     - Đặt **cùng container action bên phải**, nằm hoàn toàn **ngoài** `<button aria-expanded>` của accordion (tránh nested interactive controls).
     - Cập nhật điều kiện bo góc `<button aria-expanded>`: dùng `hasRowActions = canManageAssignments` thay vì `canRecallItem` để bo tròn `rounded-l-lg` chuẩn khi có nút `"Đổi hạn"` nhưng không có nút `"Thu hồi"`.
   - **Giữ nguyên trạng thái accordion:** Không chạm `userOpenIds` khi đóng/lưu modal.
   - **Focus return:** Khi modal đóng (`onClose` hoặc `onUpdated`), ưu tiên focus lại `editBtnRefs.current.get(lastEditedTriggerIdRef.current)`; nếu nút không còn (bài vừa bị thu hồi ở 404) thì fallback về `focusFirstAssignmentOrTrigger()`.

2. **Điểm vào 2 — `apps/web/src/components/assignments/prompt-preview-panel.tsx` & `apps/web/src/routes/_auth/assignments/index.tsx`:**
   - `PromptPreviewPanelProps`: thêm `onEditDeadline?: (assignment: ClassAssignment, className: string) => void` và `editDeadlineBtnRefs?: MutableRefObject<Map<string, HTMLButtonElement | null>>` (hoặc callback ref).
   - Trong thẻ `historyItems` (dòng `384–418` của `prompt-preview-panel.tsx`):
     - Cập nhật điều kiện hiển thị dòng footer cuối thẻ: hiển thị khi `item.assignment.sessionDate || (canManage && (onEditDeadline || (item.submittedCount === 0 && onRecallAssignment)))`.
     - Hiển thị nút `"Đổi hạn"` (`data-testid={`history-edit-deadline-btn-${item.assignment.id}`}`, `aria-label={`Đổi hạn nộp ${item.className} · Hạn ${item.dueDisplay}${...}`}`) khi `canManage && onEditDeadline` — **không** phụ thuộc `submittedCount === 0`.
   - Trong `apps/web/src/routes/_auth/assignments/index.tsx`:
     - Thêm state `deadlineTarget: { assignment: ClassAssignment; className: string; classSchedule?: string; activeStudentIds?: readonly string[] } | null` (lấy `classGroup` từ `classes.find((c) => c.id === assignment.classId)`).
     - Render `<EditAssignmentDeadlineModal>` tương tự `RecallClassAssignmentModal` (dòng `1147`), nhưng **không** đổi `selectedId`, **không** đổi `previewTab` (`"history"`), và **không** đóng `drawerOpen` khi lưu xong.
     - Focus return: trả focus về nút `"Đổi hạn"` vừa bấm (lưu ref theo `assignment.id`), fallback `historyTabRef.current ?? searchInputRef.current`.

3. **Điểm vào 3 — `apps/web/src/components/class-detail/session-materials-modal.tsx`:**
   - Đổi/tái sử dụng quyền `canManageAssignments = data.viewer?.role === undefined || canPublishGrade(data.viewer.role)`.
   - Tra `currentClass = data.classes.find((c) => c.id === classId)` để truyền `classSchedule={currentClass?.schedule}` và `activeStudentIds={currentClass?.studentIds}` vào `EditAssignmentDeadlineModal`.
   - Trong section `"Bài tập đã giao cho buổi này"` (dòng `949–970`):
     - Hiển thị nút `"Đổi hạn"` (`data-testid={`session-edit-deadline-btn-${ca.id}`}`, `aria-label={`Đổi hạn nộp ${ca.title}`}`) cạnh nút `"Thu hồi"` (nếu có) khi `canManageAssignments`, **kể cả `doneCount > 0`**.
   - Render `{editingAssignment && <EditAssignmentDeadlineModal ... />}` ngang hàng với `<RecallClassAssignmentModal>` (bên ngoài `<Modal>` của `SessionMaterialsModal`).
   - **Stacked Modal & Giữ nguyên mở:** Nhờ cơ chế `openModalStack` trong `apps/web/src/components/ui/modal.tsx:20`, nhấn `Escape` chỉ đóng `EditAssignmentDeadlineModal` phía trên cùng; `SessionMaterialsModal` giữ nguyên `materialsDateISO` mở và `sessionAssignments` tự cập nhật hạn mới ngay sau refetch `['kernel']`.
   - **Focus return:** Lưu ref nút `"Đổi hạn"` theo `ca.id`; khi đóng `EditAssignmentDeadlineModal`, trả focus về đúng nút `"Đổi hạn"` đó (fallback `closeBtnRef.current?.focus()` nếu bài không còn).

---

## 6. Sơ đồ Kiến trúc & Luồng xử lý (Mermaid)

### 6.1. Sơ đồ Kiến trúc tổng thể & Đồng bộ đa cổng

```mermaid
flowchart TD
    E1["Diem vao 1: Tab Bai tap lop (class-assignments-tab)"] --> M["EditAssignmentDeadlineModal (dung chung)"]
    E2["Diem vao 2: Lich su giao Ngan hang de (prompt-preview-panel)"] --> M
    E3["Diem vao 3: Modal Tai lieu buoi hoc (session-materials-modal)"] --> M

    M -->|"useKernelFormSubmit + KernelAction"| BUS["Kernel Command Bus (apps/web/src/lib/repos/kernel.ts)"]
    BUS -->|"PATCH /api/classes/:id/assignments/:assignmentId"| ROUTE["kernel.ts Route + canPublishGrade"]
    ROUTE --> SVC["updateClassAssignmentDeadline (class-assignment-service.ts)"]

    SVC -->|"1. Validate VN TZ"| VAL["validateAssignmentDeadline (vietnam-date.ts)"]
    SVC -->|"2. Atomic UPDATE due, due_at"| D1["D1: bang class_assignment"]
    SVC -->|"3. Filter HV active chua nop & fail-open"| NOTIF["emitNotifications -> notification_record + Resend"]

    BUS -->|"4. Refetch ['kernel'] + invalidate grading & logs"| WEB["Teacher Web (Class, History, Session Modal, Dashboard, Grading)"]
    D1 -->|"Query truc tiep khi tai/refetch"| STU["Student Portal (Overview, Class Detail, Quiz Runtime, Inbox)"]
    D1 -->|"06:00 VN (0 23 * * * UTC)"| CRON["runDailyDeadlineReminderCron"]
    D1 -->|"backfill khi kich hoat moi"| ACT["enrollment-activation.ts"]
```

### 6.2. Sơ đồ Tuần tự (Sequence Diagram) — Happy Path, No-op, 404 Đồng thời & Fail-open

```mermaid
sequenceDiagram
    actor GV as Giao vien
    participant UI as EditAssignmentDeadlineModal
    participant Bus as KernelCommandBus
    participant API as PATCH /classes/:id/assignments/:assignmentId
    participant Svc as updateClassAssignmentDeadline
    participant DB as D1 SQLite
    participant Mail as emitNotifications / Resend

    GV->>UI: Nhap ngay dd/mm/yyyy, gio HH:mm, bam "Luu han nop"
    UI->>UI: Re-sample nowMs & validate gio VN
    UI->>Bus: dispatch(update-class-assignment-deadline)
    Bus->>API: PATCH JSON { due, dueTime, notifyStudents }
    API->>API: Kiem tra session + canPublishGrade + readBody(.strict)
    API->>Svc: updateClassAssignmentDeadline(db, orgId, classId, id, body)
    Svc->>Svc: validateAssignmentDeadline(due, dueTime, now)
    Svc->>DB: SELECT class_assignment (orgId, classId, classStudyPackId IS NULL)

    alt Khong tim thay hoac la Study Pack
        DB-->>Svc: Empty
        Svc-->>API: 404 ASSIGNMENT_NOT_FOUND
        API-->>Bus: definite-failure (404)
        Bus-->>UI: Hien loi terminal & refresh()
    else Trung han hien tai & da co dueAt
        Svc-->>API: 200 OK { changed: false, notifiedStudentCount: 0 }
    else Co thay doi hoac chuan hoa legacy dueAt === null
        Svc->>DB: UPDATE class_assignment SET due, due_at RETURNING ...
        alt Bi thu hoi dong thoi (0 dong RETURNING)
            Svc-->>API: 404 ASSIGNMENT_NOT_FOUND
        else Cap nhat thanh cong
            opt notifyStudents !== false
                Svc->>DB: SELECT HV active chua nop (loai demo-student:%, submitted)
                Svc->>Mail: emitNotifications (assignment_deadline_updated)
                Note over Svc,Mail: Fail-open try/catch — loi email khong rollback DB
            end
            Svc-->>API: 200 OK { changed: true, notifiedStudentCount }
        end
    end

    API-->>Bus: 200 OK envelope
    Bus->>API: Refetch GET /api/snapshot (['kernel'])
    Bus-->>UI: { kind: "refreshed", changed, notifiedStudentCount }
    UI->>UI: Invalidate grading & notification-logs -> toast -> onClose()
```

### 6.3. Cây Quyết định Validation Ngày & Giờ Việt Nam (`validateAssignmentDeadline`)

```mermaid
flowchart TD
    Start["Nhan due, dueTime (mac dinh 23:59) & now"] --> CheckDate{"parseStartDateStrict(due) hop le va due >= todayVN?"}
    CheckDate -->|"Khong"| ErrDate["400 INVALID_DATE (reason: invalid-date)"]
    CheckDate -->|"Co"| CheckTime{"TIME_REGEX.test(effectiveDueTime)?"}
    CheckTime -->|"Khong"| ErrDate
    CheckTime -->|"Co"| CalcMs["dueAtMs = vietnamDateTimeMs(due, effectiveDueTime)"]
    CalcMs --> IsToday{"due === todayVN?"}
    IsToday -->|"Khong (due > todayVN)"| CheckNoop
    IsToday -->|"Co"| IsEod{"effectiveDueTime === 23:59?"}
    IsEod -->|"Co"| CheckNoop
    IsEod -->|"Khong"| CheckFuture{"dueAtMs > now.getTime()?"}
    CheckFuture -->|"Khong"| ErrPast["400 PAST_TIME (reason: past-time)"]
    CheckFuture -->|"Co"| CheckNoop

    CheckNoop{"existing.due === due va existing.dueAt !== null va dueAt.getTime() === dueAtMs?"}
    CheckNoop -->|"Co"| Noop["200 OK No-op (changed: false, notifiedStudentCount: 0)"]
    CheckNoop -->|"Khong"| Commit["Atomic UPDATE due, due_at (changed: true)"]
```

---

## 7. Manifest File Chỉnh sửa / Tạo mới

### 7.1. Code sản phẩm (13 file: 1 tạo mới, 12 chỉnh sửa)

| # | Trạng thái | Đường dẫn file | Thay đổi chi tiết |
| :--- | :--- | :--- | :--- |
| 1 | Chỉnh sửa | `packages/api/src/contracts.ts` | Bổ sung `INVALID_DATE`, `PAST_TIME` vào `CLASS_ASSIGNMENT_ERROR_CODES`; thêm `classAssignmentDeadlineUpdateSchema` & `classAssignmentDeadlineUpdateResponseSchema` + types; thêm `"assignment_deadline_updated"` vào `NOTIFICATION_EVENT_TYPES` & `NOTIFICATION_EVENT_GROUP_BY_TYPE`. |
| 2 | Chỉnh sửa | `apps/server/src/lib/notifications/templates.ts` | Thêm `assignmentDeadlineUpdatedEvents` dùng lại `formatAssignmentDueLabel`, `idempotencyKey` gắn `editedAtMs`. |
| 3 | Chỉnh sửa | `apps/server/src/lib/assignments/class-assignment-service.ts` | Đồng bộ `INVALID_DATE`/`PAST_TIME` từ `CLASS_ASSIGNMENT_ERROR_CODES`; tách `validateAssignmentDeadline` dùng chung; thêm `updateClassAssignmentDeadline`; mở rộng `recallClassAssignment` dọn cả `assignment_deadline_updated`. |
| 4 | Chỉnh sửa | `apps/server/src/routes/kernel.ts` | Thêm route `kernel.patch("/classes/:id/assignments/:assignmentId", ...)` với guard `canPublishGrade` và `readBody`. |
| 5 | Chỉnh sửa | `apps/web/src/lib/data-actions.ts` | Thêm action `"update-class-assignment-deadline"` vào union `KernelAction`. |
| 6 | Chỉnh sửa | `apps/web/src/lib/repos/kernel.ts` | Map `"update-class-assignment-deadline"` sang `PATCH` trong `kernelCommand`; mở rộng `KernelCommandPayload`, `KernelWriteEnvelope`, `parseWriteEnvelope`, `createKernelCommandBus.runOne` với `due`, `dueAt`, `changed`, `notifiedStudentCount`. |
| 7 | Chỉnh sửa | `apps/web/src/lib/use-kernel-form-submit.ts` | Thêm copy tiếng Việt cho `CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE` và `PAST_TIME` trong `lockFailureMessage`. |
| 8 | **Tạo mới** | `apps/web/src/components/assignments/edit-assignment-deadline-modal.tsx` | Tạo modal dùng chung `EditAssignmentDeadlineModal` (prefill, preset chips, VN validation, cảnh báo rút ngắn hạn, checkbox thông báo, xử lý lỗi/reconcile, cache invalidation). |
| 9 | Chỉnh sửa | `apps/web/src/components/classes/class-assignments-tab.tsx` | Thêm nút `"Đổi hạn"` ngoài `<button aria-expanded>` cho `canManageAssignments` (kể cả `doneCount > 0`), giữ `userOpenIds`, gắn `EditAssignmentDeadlineModal` + focus return. |
| 10 | Chỉnh sửa | `apps/web/src/components/assignments/prompt-preview-panel.tsx` | Thêm prop `onEditDeadline` & nút `"Đổi hạn"` trên mỗi thẻ `historyItems` khi `canManage`. |
| 11 | Chỉnh sửa | `apps/web/src/routes/_auth/assignments/index.tsx` | Quản lý `deadlineTarget`, gắn `EditAssignmentDeadlineModal`, giữ nguyên tab `"history"` và drawer, trả focus chuẩn. |
| 12 | Chỉnh sửa | `apps/web/src/components/class-detail/session-materials-modal.tsx` | Thêm nút `"Đổi hạn"` trong section `"Bài tập đã giao cho buổi này"`, gắn `EditAssignmentDeadlineModal`, giữ nguyên mở `SessionMaterialsModal` + focus return. |
| 13 | Chỉnh sửa | `apps/web/src/routes/_auth/notifications/index.tsx` | Bổ sung `assignment_deadline_updated: "Đổi hạn nộp"` vào `EVENT_TYPE_LABELS`. |

*(Tổng hợp lại chính xác: **1 file tạo mới** `#8` + **12 file chỉnh sửa** `#1..7, #9..13` = **13 file source**; **`apps/student/` = 0 file bắt buộc sửa ở v1**.)*

### 7.2. File kiểm thử tương ứng (Tests)

| Nhóm | File test tạo mới / mở rộng |
| :--- | :--- |
| **API / Templates** | `apps/server/src/lib/notifications/templates.test.ts`, test contract schema trong `packages/api` (nếu có) |
| **Server Service & Routes** | `apps/server/src/kernel.test.ts` (hoặc tạo mới `apps/server/src/routes/class-assignment-deadline.test.ts` tương tự `class-assignment-recall.test.ts`), `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts`, `apps/server/src/routes/enrollment-activation.test.ts` *(nếu cần case backfill sau gia hạn)* |
| **Web Repo & UI** | `apps/web/src/lib/repos/kernel.test.ts`, `apps/web/src/lib/repos/kernel-command.test.ts`, **`apps/web/src/components/assignments/edit-assignment-deadline-modal.test.tsx` (tạo mới)**, `apps/web/src/components/classes/class-assignments-tab.test.tsx`, `apps/web/src/routes/_auth/assignments/index-drawer.test.tsx`, `apps/web/src/components/class-detail/session-materials-modal.test.tsx`, `apps/web/src/routes/_auth/notifications/index.test.tsx` |
| **E2E** | `apps/e2e/specs/*` (bổ sung kịch bản gia hạn đồng bộ Teacher ↔ Student) |

---

## 8. Pitfalls & Risk Mitigation

| # | Pitfall tiềm ẩn | Nguyên nhân gốc từ codebase | Biện pháp phòng tránh bắt buộc |
| :--- | :--- | :--- | :--- |
| **1** | **Thông báo `assignment_deadline_updated` thành link chết sau Thu hồi** | `recallClassAssignment` (`class-assignment-service.ts:1795,1811`) hiện chỉ lọc `eventType = "assignment_published"`. | Đổi cả 2 query `delete` và `update` trong `recallClassAssignment` sang `inArray(notificationRecord.eventType, ["assignment_published", "assignment_deadline_updated"])`. |
| **2** | **`kernel.ts` client nuốt mất `notifiedStudentCount` / `changed`** | `parseWriteEnvelope` (`apps/web/src/lib/repos/kernel.ts:583`) và `runOne` (`1034`) chỉ whitelist từng field cụ thể. | Bổ sung tường minh `due`, `dueAt`, `changed`, `notifiedStudentCount` vào `KernelCommandPayload`, `KernelWriteEnvelope`, `parseWriteEnvelope` và `runOne`. |
| **3** | **Nhầm lẫn mã lỗi `400` giữa `readBody` và Service** | `readBody` (`kernel.ts:568`) trả `{ error: "invalid body" }` không có `code`/`reason` khi regex Zod fail (như `"24:00"` hay field lạ). | Test API phải phân biệt rõ: sai format/strictness → `400 invalid body`; sai ngày lịch (`2026-02-31`) / quá khứ → `400 INVALID_DATE`; sai giờ hôm nay → `400 PAST_TIME`. |
| **4** | **`DatePickerInput` / `TimeInput24h` kẹt `draftText` cũ** | `DatePickerInput` (`packages/ui/src/components/date-picker-input.tsx:95-118`) giữ `draftText` nội bộ khi user đang nhập dở hoặc chuỗi không hợp lệ. | Tăng `formResetKey` khi mở modal, đổi bài tập, hoặc bấm preset chip, và gán `key={`due-date-${formResetKey}`}` / `key={`due-time-${formResetKey}`}` giống `AssignClassPromptModal`. |
| **5** | **Race phút giao thừa khi mở modal lâu rồi mới bấm Lưu** | Giáo viên mở modal lúc `13:58`, chần chừ đến `14:01` mới bấm Lưu mốc `14:00` hôm nay. | Re-sample `clickNowMs = Date.now()` trong `handleSubmit` trước khi dispatch; đồng thời map `INVALID_DATE`/`PAST_TIME` trong `useKernelFormSubmit` để hiển thị lỗi tiếng Việt chuẩn nếu server từ chối. |
| **6** | **Số `{U}` trên checkbox lệch với `notifiedStudentCount`** | `snapshot.classAssignments[].targets` gồm cả HV đã chuyển lớp/nghỉ học, còn server chỉ gửi HV `enrollment.status = 'active'`. | Tính `{U}` bằng giao của `!isSubmissionTargetSubmitted(t)` với `classGroup.studentIds` tại cả 3 điểm vào. |
| **7** | **Hiểu đúng điều kiện xuất hiện cảnh báo rút ngắn hạn (`newlyLateCount`)** | Nếu `submittedAt <= now` và API yêu cầu `newDueAtMs > now`, thì bình thường `submittedAt < newDueAtMs`. Cảnh báo `submittedMs > newDueAtMs` trong thực tế chủ yếu xảy ra ở cửa sổ đặc biệt `todayVN 23:59:xx` (khi nộp lúc `23:59:10` và gia hạn/chốt lại `23:59:00`), lệch đồng hồ client/server, hoặc dữ liệu test. | Vẫn triển khai chính xác so sánh `Date.parse(t.submittedAt) > dueAtMs` theo `ST-EAD-04 AC 3`, kèm chú thích rõ điều kiện kiểm thử bằng fake clock ở `23:59:10` VN hoặc fixture `submittedAt > newDueAtMs`. |
| **8** | **Test `EC-11` sửa liên tiếp A → B → C bị trùng `idempotencyKey` trong fake timer** | `idempotencyKey` gắn `editedAtMs = now.getTime()`; nếu test đóng băng `vi.setSystemTime` ở cùng 1 ms cho 2 request, lượt 2 bị `onConflictDoNothing` nuốt! | Test unit/integration cho nhiều lần sửa liên tiếp phải tiến đồng hồ giữa các lượt (`vi.advanceTimersByTime(1000)` hoặc truyền `deps.now` khác nhau). |
| **9** | **Vi phạm A11y Nested Interactive Controls** | Đặt `<Button>Đổi hạn</Button>` vào trong `<button aria-expanded>` ở `ClassAssignmentsTab`. | Bắt buộc đặt nút `"Đổi hạn"` trong `<div className="flex shrink-0 ...">` anh em ngoài `<button aria-expanded>`. |
| **10** | **Lệch ngày ở khung `00:00–06:59` sáng VN** | Cloudflare Workers chạy múi giờ `UTC`; dùng `.toISOString().slice(0, 10)` hoặc `new Date().getHours()` sẽ sai ngày. | Mọi tính toán/so sánh/hiển thị ngày giờ bắt buộc dùng `@teacher-os/api/vietnam-date` (`vietnamTodayISO`, `vietnamDateKeyOf`, `vietnamDateTimeMs`, `formatVietnamTimeHHMM`). |

---

## 9. Kế hoạch kiểm thử 4 tầng (4-Tier Testing Plan)

### Tầng 1 — Contract & Pure Unit Tests
- `packages/api`: Verify `classAssignmentDeadlineUpdateSchema.strict()` từ chối field lạ, thiếu `due`, sai regex `due` / `dueTime`; chấp nhận `notifyStudents` optional; `NOTIFICATION_EVENT_GROUP_BY_TYPE.assignment_deadline_updated === "assignment"`.
- `apps/server/src/lib/notifications/templates.test.ts`:
  - `assignmentDeadlineUpdatedEvents`: format đúng `{oldDueLabel}` (cả khi có `previousDueAt` lẫn legacy `previousDueAt: null`) → `{newDueLabel}`; `idempotencyKey` theo `editedAtMs`; `linkPath: "/learn/quizzes/<id>"`; `refType: "class_assignment"`.
- `apps/server` unit (`validateAssignmentDeadline`):
  - Kiểm tra đầy đủ `due < todayVN`, ngày ảo `2026-02-31`, `due === todayVN` với giờ quá khứ (`PAST_TIME`), ngoại lệ `todayVN 23:59` kể cả lúc `23:59:30` VN và khi bỏ trống `dueTime`, ranh giới `00:00–06:59` VN (`17:00–23:59` UTC hôm trước).
- `apps/web/src/lib/repos/kernel-command.test.ts` & `kernel.test.ts`:
  - `kernelCommand` map `update-class-assignment-deadline` → `PATCH /api/classes/:id/assignments/:assignmentId` với body strict đúng chuẩn; `parseWriteEnvelope` + bus bảo toàn `changed`, `notifiedStudentCount`, `due`, `dueAt`.

### Tầng 2 — Backend Service & Route Integration Tests (`apps/server`)
- **Bảo toàn dữ liệu tuyệt đối (`BR-01`):** Tạo lượt giao có HV A đã nộp + điểm chấm `gradeScores`/`gradeFeedback`/`gradedAt` + `quiz_attempt_annotation` + `ai_grading_draft`, HV B đang `in_progress` có `essay` + `mediaKey`, HV C chưa mở bài → đổi hạn → verify mọi cột dữ liệu của HV A, B, C giữ nguyên 100%, chỉ `class_assignment.due` & `due_at` đổi.
- **RBAC & Isolation (`ST-EAD-02`, `BR-07`):** `owner`, `admin`, `teacher`, `class_teacher` → `200`; `ta`, role lạ → `403 FORBIDDEN`; `student` / platform `admin` → `403` từ `bootstrapMiddleware`; không session → `401`; khác `orgId` / sai `classId` / bài Bộ đề tự học (`classStudyPackId !== null`) → `404 ASSIGNMENT_NOT_FOUND`.
- **Trạng thái lớp & Legacy & No-op:** Cho phép lớp `active` và `paused` (`EC-15`); nâng cấp `dueAt === null` → `dueAt !== null` (`EC-07`); gọi lại cùng hạn → `200` `changed: false`, `notifiedStudentCount: 0`, không sinh record notification (`EC-10`).
- **Thông báo & Thu hồi (`BR-05` + Phát hiện #1):**
  - Chỉ tạo record cho HV `active` chưa nộp (gồm `in_progress`, bỏ qua HV đã nộp, HV `enrollment.status !== 'active'`, `demo-student:%`); HV thiếu email nhận `channels = "in_app"` (`status = "sent"`); `notifyStudents: false` → `0` thông báo; sửa 2 lần cách nhau 1s → tạo 2 record tách biệt (`EC-11`); mailer throw → `PATCH` vẫn `200` (`EC-16`).
  - Thu hồi bài sau khi đã đổi hạn (0 nộp) → verify record `assignment_deadline_updated` `queued`/`failed` bị xóa và `sent`/`read` rút kênh `in_app`.
- **Cron & Backfill:**
  - `daily-deadline-reminder.test.ts`: Bài dời từ `2026-12-16` sang `2026-12-20 21:00` → cron ngày `16` không nhắc, cron ngày `20` nhắc đúng `21:00`.
  - `enrollment-activation.test.ts`: Bài `targetScope = "class"` quá hạn được gia hạn sang tương lai → HV mới kích hoạt nhận tự động bản ghi `class_assignment_target`.

### Tầng 3 — Frontend Component & Integration Tests (`apps/web`)
- **`edit-assignment-deadline-modal.test.tsx` (tạo mới):**
  - Prefill đúng hạn cũ (gồm legacy `dueAt = null` → `"23:59"`), tính `{U}` khớp `activeStudentIds`, ẩn checkbox khi `U === 0`.
  - Vô hiệu hóa `"Lưu hạn nộp"` khi không thay đổi (nhưng cho lưu bài legacy `dueAt === null`), validate lỗi tiếng Việt dưới field.
  - Hiện hộp cảnh báo `role="note"` khi có `M >= 1` HV nộp sau mốc mới nhưng vẫn cho bấm Lưu.
  - Xử lý `403`, `404` (`terminalBlocked` + nút `"Đóng"` + `refresh()`), `committed`/`outcome-unknown` (`KernelSubmitNotice` + `reconcile`).
  - Invalidate `["kernel", "grading"]` và `notificationLogsAllQueryKey` đúng điều kiện.
- **3 điểm vào (`class-assignments-tab.test.tsx`, `index-drawer.test.tsx`, `session-materials-modal.test.tsx`):**
  - Hiện nút `"Đổi hạn"` với `canPublishGrade` kể cả khi `doneCount > 0` (nút `"Thu hồi"` bị ẩn) và lớp `paused`; ẩn hoàn toàn với `ta`.
  - Xác nhận nút `"Đổi hạn"` nằm ngoài `<button aria-expanded>` trong `ClassAssignmentsTab`, giữ nguyên `userOpenIds` sau khi lưu.
  - Xác nhận `SessionMaterialsModal` vẫn giữ mở và hiển thị hạn mới ngay sau khi lưu; trả focus đúng nút `"Đổi hạn"` khi đóng modal.
- **`notifications/index.test.tsx`:** Render row `assignment_deadline_updated` với nhãn `"Đổi hạn nộp"`.

### Tầng 4 — Cross-Portal E2E (`apps/e2e`)
- Kịch bản trọng tâm: Giáo viên gia hạn một bài tập đã quá hạn (đang có 1 HV đã nộp trễ, 1 HV đang `in_progress`, 1 HV chưa làm) từ Tab Bài tập lớp với `notifyStudents = true` → kiểm tra:
  1. Web giáo viên: badge đổi từ `"Quá hạn"` sang `"Đang mở"`, HV nộp trễ trước đó (nếu hạn mới vượt qua `submittedAt`) chuyển về `"Đã nộp"`, bài viết/audio nháp `in_progress` còn nguyên, Nhật ký thông báo có dòng `"Đổi hạn nộp"`.
  2. Student Portal: badge đổi khỏi `"Quá hạn"`, bộ đếm quá hạn giảm, `NotificationBell` nhận thông báo `"Cập nhật hạn nộp bài tập"` bấm vào mở đúng `/learn/quizzes/:assignmentId`.
