# Bản Chốt Hợp Nhất Triển Khai (Implementation Plan) — Hệ thống Form Feedback Học viên & Popup Trigger

- **Worktree:** `/data/projects/teacher-os-feat-student-feedback-form`
- **Nhánh:** `feat/student-feedback-form` (nền `origin/develop` @ `22edc9c1`)
- **Ngày lập:** `2026-12-18`
- **Vai trò tài liệu:** Đây là **nguồn chân lý cao nhất** hợp nhất `po-spec.md`, `ux-spec.md` và `tech-spec.md`. Khi có bất kỳ điểm lệch nào giữa 3 bản đặc tả Đợt 1, **bắt buộc tuân theo các quyết định tại tài liệu này**.
- **Tài liệu tham chiếu:**
  - `plans/261218-student-feedback-form/po-spec.md` (BR-FB-01..12, AC-01..36, EC-01..24)
  - `plans/261218-student-feedback-form/ux-spec.md` (Wireframe, Light/Dark tokens WCAG AA, Microcopy, bảng `data-testid`)
  - `plans/261218-student-feedback-form/tech-spec.md` (Schema chi tiết, Migration `0139`, Fast-path SQL, Kiến trúc 2 lớp)

---

## 10 Quyết định Hợp nhất Bắt buộc

### Quyết định 1 — Điều hướng & Route Admin (`apps/admin`)
1. **Sidebar (`apps/admin/src/components/layout/admin-shell.tsx`):**
   - Thêm mục thứ 4 vào `NAV_ITEMS`: nhãn **`"Khảo sát học viên"`**, `to="/feedback"`, icon `MessageSquareText` (`lucide-react`), `data-testid="admin-nav-feedback"`, dùng `activeProps={{ "data-active": true }}` mặc định (không đặt `exact: true`).
   - Giữ nguyên toàn bộ lớp và cấu trúc `<aside>`, `<nav>` (`flex min-w-0 max-w-full flex-row flex-wrap gap-1 md:grid md:w-full`, **không** thêm `shrink-0` vào `<nav>`), tên admin `min-w-0 truncate`, nút `Đăng xuất` giữ `shrink-0` để bảo toàn `admin-shell.test.tsx`.
   - Thêm `<ThemeToggle />` vào `<header>` bên cạnh nút `Đăng xuất` trong `<div className="flex shrink-0 items-center gap-2">` (nút `Đăng xuất` vẫn giữ `shrink-0`).
2. **3 Routes TanStack Router (`basepath: "/admin"`):**
   - `apps/admin/src/routes/_auth/feedback/index.tsx` (`/admin/feedback`): Danh sách form + lọc URL (`?status=all|draft|active|archived&orgId=&q=&page=`) + nút **`+ Tạo form khảo sát`** + nút **`Gửi khảo sát ngay`** (mở `ManualTriggerModal`).
   - `apps/admin/src/routes/_auth/feedback/new.tsx` (`/admin/feedback/new`): Tạo mới form (Form Builder + Live Preview); lưu thành công điều hướng thẳng sang `/feedback/$formId?tab=builder`.
   - `apps/admin/src/routes/_auth/feedback/$formId.tsx` (`/admin/feedback/$formId?tab=builder|rules|triggers|results`): 4 tab `CardTabs` (`Nội dung form`, `Quy tắc tự động`, `Gửi thủ công & Lịch sử`, `Kết quả & Phân tích`).
3. **Hỗ trợ Single-Org & Multi-Org:**
   - Khi hệ thống chỉ có `<= 1` tổ chức: tự chọn tổ chức mặc định hoặc form toàn hệ thống (`orgId: null`) và **ẩn** các dropdown chọn/lọc tổ chức để giao diện gọn nhẹ.
   - Khi hệ thống có `> 1` tổ chức: hiển thị bộ chọn/lọc tổ chức và luôn hiển thị rõ `orgName` bên cạnh tên lớp học / email học viên trên mọi picker, lịch sử đợt gửi và kết quả.

---

### Quyết định 2 — Hằng số Giới hạn Thống nhất Client & Server (`packages/api/src/feedback-contracts.ts`)

| Hằng số (`FEEDBACK_LIMITS`) | Giá trị chốt | Ghi chú áp dụng |
| :--- | :--- | :--- |
| `TITLE_MAX` | `150` | Tiêu đề form (`1..150` ký tự sau trim) |
| `DESCRIPTION_MAX` | `500` | Mô tả mở đầu form (`0..500` ký tự) |
| `QUESTION_LABEL_MAX` | `300` | Nội dung câu hỏi (`1..300` ký tự) |
| `QUESTION_DESC_MAX` | `200` | Ghi chú/helperText câu hỏi (`0..200` ký tự) |
| `OPTION_LABEL_MAX` | `150` | Nhãn mỗi lựa chọn (`1..150` ký tự, không trùng khi trim+lowercase) |
| `OPTIONS_MIN` | `2` | Tối thiểu 2 lựa chọn cho `single_choice`/`multiple_choice` |
| `OPTIONS_MAX` | `10` | Tối đa 10 lựa chọn/câu |
| `QUESTIONS_MAX` | `20` | Tối đa 20 câu/form (`0..20` khi `draft`, `1..20` khi `active`) |
| `RATING_MIN` / `RATING_MAX` | `1` / `5` | Thang đánh giá số nguyên `1..5` |
| `RATING_LABEL_MAX` | `50` | Nhãn đầu mút `minLabel` / `maxLabel` (`0..50` ký tự) |
| `TEXTAREA_PLACEHOLDER_MAX` | `150` | Gợi ý placeholder tự luận (`0..150` ký tự) |
| `TEXTAREA_MIN_MAX` | `100` | Giới hạn cấu hình `maxLength` tối thiểu cho `textarea` |
| `TEXTAREA_DEFAULT_MAX` | `1000` | Giới hạn ký tự mặc định cho `textarea` |
| `TEXTAREA_HARD_MAX` | `2000` | Giới hạn `maxLength` tối đa cho `textarea` |
| `MILESTONE_MIN` / `MILESTONE_MAX` | `1` / `200` | Mốc buổi học `N` từ `1..200` |
| `MILESTONES_PER_BATCH_MAX` | `10` | Tối đa `10` mốc trong một lần thêm batch rule |
| `MANUAL_NOTE_MAX` | `200` | Ghi chú đợt gửi manual (`0..200` ký tự) |
| `MANUAL_MAX_CLASSES` | `20` | Tối đa `20` lớp trong một đợt manual chế độ `class` |
| `MANUAL_MAX_STUDENTS` | `200` | Tối đa `200` học viên trong một đợt manual chế độ `students` |
| `STUDENT_PENDING_LIMIT` | `10` | Số lượng popup tối đa trả về tại `/api/student/feedback/pending` |
| `ADMIN_BODY_MAX_BYTES` | `128 * 1024` | `128 KB` body limit cho route Admin |
| `STUDENT_BODY_MAX_BYTES` | `64 * 1024` | `64 KB` body limit cho route Student |

---

### Quyết định 3 — Vòng đời Form, Nháp 0 câu, Khóa đổi loại câu hỏi, Nhân bản & Lưu trữ
1. **Cho phép `0..20` câu hỏi khi ở trạng thái `draft`:**
   - `POST /api/admin/feedback/forms` với `status: "draft"` và `PUT /api/admin/feedback/forms/:formId` trên form đang `draft` chấp nhận `questions.length` từ `0..20`.
   - Khi tạo với `status: "active"`, cập nhật form đang `active`, hoặc kích hoạt qua `PATCH /api/admin/feedback/forms/:formId/status` → `status: "active"`: bắt buộc `questions.length >= 1` (`422 FEEDBACK_FORM_EMPTY_QUESTIONS` nếu 0 câu).
2. **Khóa đổi loại câu hỏi khi form đã có phản hồi (`AC-06`):**
   - Bổ sung mã lỗi `FORM_QUESTION_TYPE_LOCKED: "FEEDBACK_QUESTION_TYPE_LOCKED"` (HTTP `409`).
   - Trong `PUT /api/admin/feedback/forms/:formId`: nếu form đã có ít nhất 1 `feedback_response` (`responseCount > 0`), mọi `question.id` đã tồn tại trong form bắt buộc giữ nguyên `type`; nếu đổi `type` → trả `409 FEEDBACK_QUESTION_TYPE_LOCKED`.
   - Vẫn cho phép sửa `title`, `description`, `allowSkip`, `label`, `description` của câu hỏi, thêm/sửa/xóa option, thêm câu mới, đổi `position`; tăng `version = expectedVersion + 1`, tuyệt đối giữ nguyên `form_snapshot_json` trong các phản hồi đã nộp trước đó.
   - Trên UI Builder: hiển thị banner guardrail khi `responseCount > 0` và disable dropdown loại câu hỏi đối với câu hỏi đã có trước khi chỉnh sửa.
3. **Nhân bản form (`AC-08`):**
   - Bổ sung endpoint **`POST /api/admin/feedback/forms/:formId/duplicate`** → `201 { form: AdminFeedbackFormDetail }`.
   - Tạo form mới với `id` UUID mới, `status: "draft"`, `version: 1`, `title` dạng `"<Tiêu đề gốc> (Bản sao)"` (cắt gọn sao cho tổng độ dài `<= 150` ký tự trước khi nối hậu tố), giữ nguyên `orgId`, `description`, `allowSkip`, sao chép toàn bộ câu hỏi & option với `id` mới hoàn toàn.
4. **Lưu trữ form (`active → archived`, `BR-FB-07`):**
   - Trong `PATCH /api/admin/feedback/forms/:formId/status` khi chuyển sang `archived`, thực thi nguyên tử trong `db.batch`:
     1. Cập nhật `feedback_form.status = 'archived'`, `updated_at = now`.
     2. Cập nhật `feedback_trigger_rule.enabled = false`, `updated_at = now` cho mọi rule thuộc `formId`.
     3. Cập nhật `feedback_dispatch` có `form_id = formId AND status = 'pending'` sang `status = 'cancelled', cancelled_at = now, snoozed_session_id = NULL, snoozed_at = NULL`.
   - Khi khôi phục `archived → active`: chỉ đổi `feedback_form.status = 'active'` (không tự bật lại các rule cũ, không khôi phục các dispatch đã `cancelled`).

---

### Quyết định 4 — Trạng thái Dispatch `cancelled` & Thu hồi Đợt Manual (`AC-21`)
1. **Schema `feedback_dispatch`:**
   - `FeedbackDispatchStatus = "pending" | "submitted" | "dismissed" | "cancelled"`.
   - Bổ sung cột `cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" })` (`cancelled_at`) vào bảng `feedback_dispatch`.
   - Ràng buộc `CHECK` (`feedback_dispatch_status_ck`):
     ```sql
     (`status` = 'pending' AND `submitted_at` IS NULL AND `dismissed_at` IS NULL AND `cancelled_at` IS NULL)
     OR (`status` = 'submitted' AND `submitted_at` IS NOT NULL AND `dismissed_at` IS NULL AND `cancelled_at` IS NULL)
     OR (`status` = 'dismissed' AND `dismissed_at` IS NOT NULL AND `submitted_at` IS NULL AND `cancelled_at` IS NULL)
     OR (`status` = 'cancelled' AND `cancelled_at` IS NOT NULL AND `submitted_at` IS NULL AND `dismissed_at` IS NULL)
     ```
2. **Endpoint thu hồi đợt gửi Manual (`AC-21`):**
   - Bổ sung **`POST /api/admin/feedback/batches/:batchId/cancel`** (bảo vệ bởi `createRequireAdmin` + CSRF `adminOrigins`).
   - Kiểm tra batch tồn tại (`404 FEEDBACK_BATCH_NOT_FOUND` nếu không có).
   - Cập nhật mọi `feedback_dispatch` có `manual_batch_id = batchId AND status = 'pending'` sang `status = 'cancelled', cancelled_at = now, snoozed_session_id = NULL, snoozed_at = NULL`; giữ nguyên 100% `submitted` và `dismissed`.
   - Trả về `200 { batchId, cancelledCount }`.
3. **Cách tính tổng lượt phát (`AC-31`):**
   - Trong `GET /forms`, `GET /batches`, `GET /forms/:formId/summary`:
     - `totalDispatches` (Tổng lượt phát hợp lệ) = `pendingCount + submittedCount + dismissedCount` (**loại trừ `cancelled`**).
     - Trả kèm trường `cancelledCount` riêng để hiển thị minh bạch trên lịch sử đợt gửi và khi thu hồi.
     - `responseRate = totalDispatches > 0 ? Math.round((submittedCount / totalDispatches) * 1000) / 10 : 0`.

---

### Quyết định 5 — Sửa xung đột "Để sau" (`scope: "session"`) vs "Bỏ qua" (`scope: "permanent"`) khi `allowSkip === false`
> **Lưu ý sửa lỗi `tech-spec.md` Mục 3.4.3:** Bản `tech-spec.md` trước đây đặt kiểm tra `form.allowSkip !== true` trước cả nhánh `scope === "session"`, làm học viên không bấm được **"Để sau"** khi `allowSkip = false`. Quy chuẩn chốt bắt buộc sửa lại như sau:

1. **Endpoint `POST /api/student/feedback/:dispatchId/dismiss` (`{ scope: "permanent" | "session" }`):**
   - Tìm `dispatch` + `form` theo `(dispatchId, ctx.orgId, ctx.student.id)` (`404 FEEDBACK_DISPATCH_NOT_FOUND` nếu không khớp).
   - Nếu `dispatch.status !== 'pending'` → `409 FEEDBACK_DISPATCH_ALREADY_RESOLVED`.
   - **Nhánh `scope === "permanent"` ("Bỏ qua"):**
     - **BẮT BUỘC** kiểm tra `form.allowSkip === true`; nếu `false` → trả `403 FEEDBACK_SKIP_NOT_ALLOWED`.
     - Cập nhật duy nhất `dispatchId` đó sang `status = 'dismissed', dismissed_at = now, snoozed_session_id = NULL, snoozed_at = NULL`.
     - Trả `200 { ok: true, dispatchId, scope: "permanent", status: "dismissed" }`.
   - **Nhánh `scope === "session"` ("Để sau" / nút `✕` / `Escape` / backdrop):**
     - **LUÔN ĐƯỢC PHÉP kể cả khi `form.allowSkip === false`** (chỉ ẩn nút "Bỏ qua", tuyệt đối không khóa học viên không cho tạm hoãn popup).
     - Giữ `status = 'pending'`.
     - Cập nhật `snoozed_session_id = currentSessionId ?? null, snoozed_at = now` cho **toàn bộ** `feedback_dispatch` đang `status = 'pending'` của `(ctx.orgId, ctx.student.id)` (để khi học viên có `N > 1` form trong hàng đợi mà bấm "Để sau", toàn bộ hàng đợi tạm hoãn trong phiên hiện tại thay vì bật ngay form tiếp theo — khớp `AC-26` và `ux-spec.md`).
     - Trả `200 { ok: true, dispatchId, scope: "session", status: "pending" }`.
2. **Phía Client (`apps/student`):**
   - Lưu danh sách `dispatchId` đã tạm hoãn trong `sessionStorage` theo key `feedback_snoozed:<userId>:<orgId>:<sessionKey>` để phản hồi `0ms` và đồng bộ qua F5/chuyển route trong cùng phiên; tự xóa sạch khi đăng xuất (`syncStudentSessionUser(null)`) hoặc đổi tài khoản.
   - Khi học viên đăng xuất và đăng nhập lại, Better-Auth tạo `session.id` mới → `snoozed_session_id !== currentSessionId` → toàn bộ dispatch `pending` tự động hiển thị lại ngay!
   - Khi `form.allowSkip === false`: **chỉ ẩn nút "Bỏ qua"**; nút **"Để sau"**, nút **`✕`** và phím **`Escape`** vẫn hoạt động bình thường gọi `scope: "session"`.

---

### Quyết định 6 — Auto-Trigger Rules: Hỗ trợ `classType`, Tạo Batch nhiều mốc/lớp & Sửa rule
1. **Schema `feedback_trigger_rule`:**
   - Bổ sung cột `classType: text("class_type").$type<"ielts" | "communication">()` (`class_type`, nullable).
   - Ràng buộc CHECK:
     - `feedback_trigger_rule_class_type_ck`: `` `class_type` IS NULL OR (`class_type` IN ('ielts', 'communication') AND `scope` IN ('global', 'org') AND `class_id` IS NULL) ``.
   - `uniquenessKey` chuẩn hóa:
     `` `${formId}:${scope}:${orgId ?? "global"}:${classId ?? "all"}:${classType ?? "all"}:${triggerType}:${milestoneSessionNumber ?? "end"}` ``.
2. **Endpoints Auto-Trigger Rules:**
   - `POST /api/admin/feedback/forms/:formId/rules`: tạo 1 rule chuẩn hóa (`201 { rule }`, `409 FEEDBACK_RULE_DUPLICATE`).
   - **`POST /api/admin/feedback/forms/:formId/rules/batch`**: phục vụ giao diện chip nhiều mốc & chọn nhiều loại lớp / nhiều lớp cụ thể từ `ux-spec.md`:
     - Payload: `{ triggerType: "session_milestone" | "course_end", milestoneSessionNumbers?: number[] (1..10 phần tử), scopeType: "all_classes" | "class_type" | "specific_classes", orgId: string | null, classTypes?: ("ielts" | "communication")[], classIds?: string[] (1..50 phần tử), enabled?: boolean }`.
     - Server mở rộng tổ hợp `(mốc × loại lớp/lớp cụ thể)`, kiểm tra cùng `orgId` với form (`400 FEEDBACK_ORG_SCOPE_MISMATCH` nếu lệch), bỏ qua các rule đã trùng `uniquenessKey` (nếu toàn bộ bị trùng → `409 FEEDBACK_RULE_DUPLICATE`), lưu nguyên tử trong `db.batch` (≤ 40 statement/batch) với `effectiveFrom = now`, trả `201 { rules, createdCount, skippedDuplicateCount }`.
   - **`PATCH /api/admin/feedback/rules/:ruleId`**: cho phép cập nhật `enabled`, và/hoặc cập nhật `triggerType`, `milestoneSessionNumber`, `scope`, `orgId`, `classId`, `classType` (tái tính `uniquenessKey`, chặn trùng `409 FEEDBACK_RULE_DUPLICATE`). Bất cứ khi nào `enabled` chuyển `false → true` hoặc thông số mốc/phạm vi thay đổi → **reset `effectiveFrom = now`** để giữ tuyệt đối tính chất Forward-only (`BR-FB-04`).
   - Ghi chú UI (theo `AC-09` & `ux-spec.md`): Khi tạo/sửa rule cho form đang `draft` hoặc `active`, được phép cấu hình rule nhưng **không** kích hoạt dispatch cho đến khi form ở trạng thái `active`; chỉ chặn kích hoạt/tạo rule mới khi form đang `archived` (`409 FEEDBACK_FORM_NOT_ACTIVE`).

---

### Quyết định 7 — Trigger Engine: Công thức `course_end` chuẩn `EC-10`, Anti-dup `EC-11` & Kiểm tra trạng thái lớp
1. **Điều kiện lớp & ghi danh (`EC-12`):**
   - Trong cả Layer 1 (Post-Attendance Hook) và Layer 2 (Lazy Reconcile): chỉ xét rule khi `form.status === 'active'`, `rule.enabled === true`, `classRow.status === 'active'`, `enrollment.status === 'active'`.
   - Nếu `rule.classType !== null`, bắt buộc `classRow.type === rule.classType`.
2. **Công thức `course_end` (`BR-FB-03`, `EC-10`):**
   - `effectiveTotalSessions`:
     - Nếu `classRow.schedulingMode !== "manual" && classRow.sessionsTotal > 0` → `(packageTotal !== null && packageTotal > 0 ? packageTotal : classRow.sessionsTotal)`
     - Ngược lại nếu `packageTotal !== null && packageTotal > 0` → `packageTotal`
     - Ngược lại → `null` (lớp `manual` không có tổng buổi cố định sẽ không tự bắn `course_end`).
   - `generatedSlotCount = rows.filter((r) => r.status !== "holiday").length` *(bao gồm `completed`, `absent`, `upcoming`, `cancelled` — chỉ loại `holiday`)*.
   - `upcomingCount = rows.filter((r) => r.status === "upcoming").length`.
   - Điều kiện kích hoạt `course_end`:
     ```ts
     effectiveTotalSessions !== null &&
     completedAfterRule >= 1 &&
     (completedTotal >= effectiveTotalSessions ||
       (upcomingCount === 0 &&
         generatedSlotCount >= effectiveTotalSessions &&
         completedTotal >= 1))
     ```
   - Kiểm chứng:
     - Lớp `auto` 10 buổi có 2 buổi bị `cancelled`, 8 buổi `completed`, `upcomingCount === 0` → `generatedSlotCount = 10 >= 10` → kích hoạt `course_end` đúng ở buổi học thực cuối cùng (`EC-10`).
     - Lớp `auto` 20 buổi có buổi 20 nghỉ `excused_shift` (sinh 1 buổi bù `upcoming`) → `upcomingCount = 1 > 0` → chờ học xong buổi bù mới kích hoạt.
     - Lớp `manual` có gói `session_package.total = 12` mới học 1 buổi → `generatedSlotCount = 1 < 12` → không bắn sớm ở buổi 1; đến buổi 12 `completedTotal = 12` → kích hoạt chuẩn xác.
3. **Chống trùng 2 rule cùng form (`EC-11`):**
   - Trước khi chèn dispatch `auto` cho `(orgId, formId, studentId, classId)`, kiểm tra danh sách dispatch `status = 'pending'` hiện có (và những dispatch vừa được chèn trong cùng lượt chạy) theo khóa `(orgId, formId, studentId, classId ?? "direct")`. Nếu đã có sẵn 1 dispatch `pending` cho cùng `(formId, studentId, classId)` thì bỏ qua không tạo thêm popup pending trùng.
4. **Đảo ngược điểm danh (`revertedEnrollmentIds`):**
   - Chỉ xóa các dòng `feedback_dispatch` có `source = 'auto' AND status = 'pending'` khi đánh giá lại thấy `eligible === false`; tuyệt đối không đụng các dòng `submitted`, `dismissed`, `cancelled` hoặc `source = 'manual'`.

---

### Quyết định 8 — Manual Trigger: Chọn nhiều lớp (`classIds: 1..20`), Giữ ngữ cảnh lớp (`EC-13`) & Dry-Run Preview
1. **Schema `feedback_manual_batch`:**
   - Giữ `classId` nullable (`class_id` gắn ID lớp khi chọn đúng 1 lớp ở chế độ `class` hoặc khi chế độ `students` gắn `classId`, để `NULL` khi chọn nhiều lớp hoặc khảo sát chung).
   - Bổ sung cột `targetClassIdsJson: text("target_class_ids_json")` (`target_class_ids_json`) lưu JSON mảng `classIds` cho chế độ `class`.
   - Sửa CHECK constraint `feedback_manual_batch_target_ck`:
     `` (`target_type` = 'class' AND `target_class_ids_json` IS NOT NULL) OR (`target_type` = 'students') ``.
2. **Hợp đồng `adminFeedbackManualTriggerSchema`:**
   - Nhánh `targetType: "class"`: `{ formId, targetType: "class", classIds: z.array(idSchema).min(1).max(20), note, dryRun: z.boolean().default(false) }`.
   - Nhánh `targetType: "students"`: `{ formId, targetType: "students", studentIds: z.array(idSchema).min(1).max(200), classId: idSchema.nullable().optional(), note, dryRun: z.boolean().default(false) }`.
3. **Hành vi thực thi & Khử trùng lặp:**
   - Với `targetType: "class"`: khử trùng lặp `classIds`, kiểm tra toàn bộ lớp tồn tại và khớp `form.orgId` (nếu `form.orgId !== null`); lấy toàn bộ `enrollment` có `status = 'active'` thuộc các lớp đó (`notLike(student.id, "demo-student:%")`).
   - Một học viên đang `active` ở 2 lớp cùng được chọn tạo 2 cặp mục tiêu `(studentId, classIdA)` và `(studentId, classIdB)` tách biệt (`manualDedupeKey = "manual:" + formId + ":" + studentId + ":" + classId`, khớp `AC-18` & `EC-13`).
   - Khi `dryRun: true`: chỉ validate & đếm, **không ghi DB**, trả `200 { preview: { targetedCount, uniqueStudentCount, netNewCount, skippedExistingCount } }`.
   - Khi `dryRun: false`:
     - Nếu `targetedCount === 0` → trả `422 FEEDBACK_TARGET_EMPTY`.
     - Với mục tiêu đã có sẵn `pending` khớp `manualDedupeKey`: không tạo bản ghi mới, tăng `skippedExistingCount`, và cập nhật `snoozed_session_id = NULL, snoozed_at = NULL, manual_batch_id = batch.id` để lần đăng nhập kế tiếp học viên thấy ngay.
     - Vẫn tạo batch và trả `201 { batch }` kể cả khi `createdCount === 0 && skippedExistingCount > 0` để UI hiển thị đúng thông báo số lượt bỏ qua (`AC-19`).

---

### Quyết định 9 — Thống kê (`GET /summary`, `GET /responses`) & Hàng đợi Học viên (`GET /pending`)
1. **Lọc đa chiều trên `GET /api/admin/feedback/forms/:formId/summary` và `GET /api/admin/feedback/forms/:formId/responses`:**
   - Hỗ trợ đồng bộ đầy đủ query params: `orgId`, `classId`, `source` (`auto | manual`), `batchId`, `q` (tìm theo tên/email học viên), `from`, `to` (timestamp ms hoặc ISO date tính theo `UTC+7`).
2. **Tổng hợp qua nhiều phiên bản form (`AC-33`):**
   - `GET /summary` ghép dữ liệu từ `feedback_question` hiện hành với các `questionId` / `singleOptionId` / `selectedOptionsJson` lịch sử trong `feedback_response_answer` thuộc `formId`.
   - Câu hỏi hoặc lựa chọn chỉ còn ở phản hồi cũ (không còn trong phiên bản mới nhất của form) vẫn được giữ lại đầy đủ số liệu kèm `isArchivedQuestion: true` / `isArchivedOption: true` để UI gắn nhãn *(Câu hỏi cũ)* / *(Lựa chọn cũ)*.
   - Câu trả lời `textarea` trả kèm `studentName`, `studentEmail`, `orgName`, `className`, `source`, `submittedAt`.
3. **Hàng đợi Student (`GET /api/student/feedback/pending`):**
   - Thiết lập header `Cache-Control: no-store`.
   - Trả kèm `orgName` trên từng item (`triggerContext` có `triggerType`, `milestoneSessionNumber`, `orgName`), `sessionKey` và sắp xếp `source = 'manual'` trước `'auto'`, cùng loại `createdAt ASC, id ASC`.

---

### Quyết định 10 — Phối hợp `PlacementPromptModal`, Safe Routes & Hợp đồng `data-testid`
1. **Gate phối hợp modal trên `apps/student`:**
   - Tạo store nhẹ `apps/student/src/lib/feedback-modal-gate.ts` (`useSyncExternalStore`) cho phép `StudentOverviewPage` (`/`) công bố trạng thái `placementBlocking` (`isLoading || placementStatusQuery.isPending || showPlacementModal` khi đang ở `/`).
   - `<StudentFeedbackPopupHost />` gắn một lần trong `AuthLayout` (`apps/student/src/routes/_auth/route.tsx`), chỉ fetch `/api/student/feedback/pending` và mở modal khi:
     - Phiên hợp lệ là `student`, `meQuery.data?.student.onboardingCompletedAt != null`, `isOrgAligned === true`, không có lỗi `TEACHER_ON_STUDENT_PORTAL` / `NOT_LINKED`.
     - Route hiện tại **không** thuộc vùng cấm: `/onboarding`, `/placement-test`, `/learn/quizzes/*`, `/practice/vocabulary/*/session`.
     - Không bị chặn bởi `placementBlocking` trên `/` và không đè lên modal khác đang mở.
2. **Tuân thủ tuyệt đối `ux-spec.md`:**
   - Mọi thành phần Admin UI và Student Popup phải gắn đúng toàn bộ `data-testid` trong bảng Mục 8.5 của `ux-spec.md`, microcopy chuẩn Mục 8.4, và chỉ dùng token Light/Dark ngữ nghĩa trong `packages/ui/src/styles/globals.css` (không màu Tailwind cứng).

---

## Thứ tự Triển khai chia 2 Đợt cho Hải (Developer)

1. **Đợt 2A — Backend (Wave 1 + Wave 2):**
   - `packages/db`: schema `lesson.completedAt` + `feedback.ts` + `0139_student_feedback_form.sql` + `_journal.json` (`when: 1797849600000`) + `0139_snapshot.json` (`prevId: "eba0b75b-2779-4f74-8cf2-443232e74abf"`).
   - `packages/api`: `feedback-contracts.ts` + re-export `contracts.ts` + unit tests.
   - `apps/server`: `session.ts`, `api-ctx-cookie.ts`, `attendance-service.ts`, `kernel.ts` (4 điểm hoàn thành buổi học), `lib/feedback/trigger-engine.ts`, `routes/admin-feedback.ts`, `routes/student-feedback.ts`, `app.ts`, cùng toàn bộ migration/readiness/trigger-engine/route tests.
   - `apps/lms/src/worker.test.ts`: regression test `/admin/feedback*`.
2. **Đợt 2B — Frontend & E2E (Wave 3 + Wave 4 — giao ngay sau khi Đợt 2A xong):**
   - `apps/admin` UI + component tests, `apps/student` popup host/modal + component tests, `apps/e2e/specs/student-feedback-form.spec.ts` + chạy spec E2E lẻ & screenshot 3 viewport.
3. **Đợt 3 — QA Gate với Trang (Test Architect) → Đợt 4 — PR & Release với Đức (PR & Release).**
