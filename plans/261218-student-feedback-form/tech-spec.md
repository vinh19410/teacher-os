# Technical Specification — Hệ thống Form Feedback Học viên & Popup Trigger (Auto + Manual)

- **Worktree:** `/data/projects/teacher-os-feat-student-feedback-form`
- **Nhánh:** `feat/student-feedback-form` (nền `origin/develop` @ `22edc9c1`)
- **Ngày lập:** `2026-12-18`
- **System Architect:** Khoa (System Architect)
- **Migration mới:** `0139_student_feedback_form.sql` (`idx: 139`, `when: 1797849600000`, nối sau `0138_quiz_attempt_media` @ `when: 1797763200000`, `prevId: "eba0b75b-2779-4f74-8cf2-443232e74abf"`)
- **Tài liệu đồng bộ (soạn song song):** `plans/261218-student-feedback-form/po-spec.md`, `plans/261218-student-feedback-form/ux-spec.md` *(lưu ý tại thời điểm lập đặc tả kỹ thuật, hai tài liệu này đang được soạn song song; đối chiếu lại tên `data-testid` và microcopy UI ở pha tích hợp nếu có điều chỉnh)*.
- **Phạm vi v1:**
  - **Cổng Quản trị (`apps/admin`):** mục `/feedback`, API `/api/admin/feedback/*` bảo vệ bởi `createRequireAdmin` + CSRF `adminOrigins`; soạn/sửa/lưu trữ biểu mẫu với 4 dạng câu hỏi (`single_choice`, `multiple_choice`, `rating` 1–5, `textarea`), cấu hình auto-trigger (mốc buổi `N` & cuối khóa `course_end`), gửi manual trigger ngay (cả lớp hoặc cá nhân), xem lịch sử đợt gửi & thống kê/danh sách phản hồi, hỗ trợ đa tổ chức (`orgId` tường minh).
  - **Cổng Học viên (`apps/student`):** host popup toàn cục trong shell đăng nhập `_auth`, API `/api/student/feedback/*` bảo vệ bởi `createStudentGuard` + cô lập `activeStudentOrgId`; tự động bật popup ở lần đăng nhập / mở cổng tiếp theo, nộp câu trả lời, **"Để sau"** (snooze theo phiên đăng nhập) hoặc **"Bỏ qua"** vĩnh viễn (nếu `allowSkip = true`).
  - **Ngoài phạm vi v1:** gửi email/Zalo nhắc điền feedback, câu hỏi có nhánh rẽ điều kiện (conditional branching), đính kèm ảnh/file trong phản hồi học viên, xuất CSV/Excel trực tiếp, phân quyền cho giáo viên trên `apps/web`.

---

## Tóm tắt Quyết định Kiến trúc (ADR)

### ADR-001: Tách quản trị hoàn toàn tại Cổng Admin (`apps/admin` + `/api/admin/feedback/*`) & Mô hình Multi-Org tường minh
- **Bối cảnh:** `apps/admin` là console quản trị toàn hệ thống (`createRequireAdmin`, `ADMIN_EMAILS`, CSRF `adminOrigins` — tham chiếu `apps/server/src/routes/admin-library.ts`, `admin-zoom.ts`), tách biệt khỏi cổng Giáo viên `apps/web` (nơi mỗi session gắn chặt với 1 `membership.orgId`). Trong khi đó, dữ liệu `class`, `enrollment`, `student`, `lesson` đều gắn khóa ngoại `org_id` tới `organization.id`.
- **Quyết định:**
  1. Quản trị biểu mẫu, trigger rule, manual trigger và xem thống kê đặt hoàn toàn tại `apps/admin` (`/feedback` và `/feedback/$formId`) gọi `/api/admin/feedback/*` (bảo vệ bằng `createRequireAdmin` + kiểm `Origin` thuộc `adminOrigins` trên mọi method ghi). Tuyệt đối không gắn vào `kernelRoutes` (`apps/web`).
  2. `feedback_form.org_id` **nullable**: `NULL` = biểu mẫu dùng chung toàn hệ thống (áp dụng cho mọi tổ chức); giá trị cụ thể = biểu mẫu riêng của 1 tổ chức (chỉ được cấu hình rule/manual trigger cho đúng `org_id` đó).
  3. `feedback_trigger_rule` có cột `scope ∈ {'global', 'org', 'class'}` kèm ràng buộc `CHECK` chặt chẽ:
     - `scope = 'global'` ⇒ `org_id IS NULL AND class_id IS NULL` (chỉ hợp lệ khi `feedback_form.org_id IS NULL`)
     - `scope = 'org'` ⇒ `org_id IS NOT NULL AND class_id IS NULL`
     - `scope = 'class'` ⇒ `org_id IS NOT NULL AND class_id IS NOT NULL` (`class.org_id` phải khớp `org_id`).
  4. `feedback_dispatch`, `feedback_response`, `feedback_response_answer` **bắt buộc `org_id NOT NULL`**, luôn suy xuất từ DB (`student.org_id` / `class.org_id`), không bao giờ tin `orgId` từ payload client.
  5. Mọi route `/api/student/feedback/*` lọc kép theo `(ctx.orgId, ctx.student.id)` sau `createStudentGuard` (`x-student-org-id`), đảm bảo học viên đa tổ chức khi đổi org qua `org-switcher` chỉ thấy và nộp đúng feedback của org đang chọn.
- **Hệ quả:** Vận hành mượt mà ở cả chế độ single-org hiện tại (mặc định tạo biểu mẫu `orgId: null`) lẫn multi-org thực thụ, không bao giờ rò rỉ dữ liệu hoặc gán nhầm rule chéo tổ chức.

### ADR-002: Kiến trúc 7 bảng chuẩn hóa + Snapshot bất biến khi nộp (`form_snapshot_json`) + Bảng `feedback_response_answer` tối ưu thống kê D1
- **Bối cảnh:** Admin có thể chỉnh sửa câu chữ câu hỏi, thêm/bớt phương án chọn, đổi thứ tự hoặc xóa câu hỏi trên một biểu mẫu đã từng thu thập nhiều phản hồi. Nếu chỉ lưu `optionId` mà không đóng băng định nghĩa biểu mẫu tại thời điểm nộp, báo cáo lịch sử sẽ mất nhãn hoặc sai lệch. Đồng thời, trên Cloudflare Workers + D1, không được đọc toàn bộ cột JSON lớn về RAM Worker để tính điểm trung bình hay tỷ lệ phần trăm.
- **Quyết định:**
  1. Thiết kế 7 bảng mới trong `packages/db/src/schema/feedback.ts`: `feedback_form`, `feedback_question`, `feedback_trigger_rule`, `feedback_manual_batch`, `feedback_dispatch`, `feedback_response`, `feedback_response_answer`.
  2. Bổ sung cột nullable `lesson.completed_at` (`integer`, `timestamp_ms`) vào `packages/db/src/schema/lesson.ts` (O(1) `ALTER TABLE`, không cần backfill, tương thích 100% các test insert `lesson` hiện có) để làm mốc thời gian chính xác cho cơ chế chống spam ngược.
  3. `feedback_form.version` (bắt đầu từ `1`) tăng đơn điệu (`version = version + 1`) theo CAS (`expectedVersion`) mỗi khi lưu chỉnh sửa metadata/câu hỏi; mỗi câu hỏi (`feedback_question.id`) và mỗi phương án (`options_json[].id`) giữ ID bền vững qua các lần sửa.
  4. Dispatch đang ở trạng thái `pending` luôn render theo phiên bản mới nhất của form `active`, đồng thời trả `formVersion` xuống client để chặn nộp lệch phiên bản (`409 FEEDBACK_FORM_VERSION_CHANGED`). Khi form bị chuyển sang `archived`, popup ngừng hiển thị và mọi auto-rule thuộc form bị tắt (`enabled = false`).
  5. Khi học viên nộp bài (`POST /api/student/feedback/:dispatchId/submit`), server đóng băng **bất biến** `form_version`, `form_snapshot_json`, `answers_json` trên `feedback_response` VÀ ghi đồng thời các dòng đã chuẩn hóa kèm `question_label_snapshot`, `single_option_label_snapshot` vào `feedback_response_answer`. Nhờ đó `GET /forms/:formId/summary` chạy hoàn toàn bằng SQL có index (`AVG`/`GROUP BY rating_value`, `GROUP BY single_option_id`, `json_each` chỉ trên tập dòng `multiple_choice`).
  6. Chặn xóa cứng (`DELETE /forms/:formId` trả `409 FEEDBACK_FORM_IN_USE`) nếu form đã phát sinh `feedback_dispatch` hoặc `feedback_response`; Admin dùng `PATCH /status` → `'archived'` để bảo toàn toàn vẹn lịch sử.
- **Hệ quả:** Sửa form không bao giờ làm hỏng phản hồi cũ; đọc thống kê trên D1 nhanh, không tốn bộ nhớ Worker và không chạm full-scan.

### ADR-003: Auto-Trigger Lai 2 Lớp (Post-Attendance Background Hook + Lazy Idempotent Reconciliation có Fast-Path), chống spam ngược bằng `lesson.completed_at` + `rule.effective_from`, và chuẩn hóa `course_end`
- **Bối cảnh:** Cloudflare Workers + D1 không có background queue riêng, còn cron quét toàn bộ `lesson`/`enrollment` sẽ vi phạm nguyên tắc hiệu năng PR #1298/#1299 (full-table scan, tiêu tốn rows-read D1). Ngoài ra:
  - Trong repo hiện tại, `lesson.status = 'completed'` được ghi từ **4 điểm** (2 đường điểm danh qua `applyAttendanceChanges` trong `attendance-service.ts` và 2 đường check-in trong `kernel.ts`).
  - Trạng thái điểm danh ánh xạ qua `lessonStatusForAttendance` (`present`, `late`, `unexcused` → `'completed'`; `excused`, `excused_shift` → `'absent'`); các buổi `holiday` và `cancelled` không bao giờ tính là buổi học đã hoàn thành.
  - Lớp `schedulingMode = 'manual'` (issue #649) có `class.sessionsTotal = 0`, lịch sinh từ `class_session` và gói học nằm ở `session_package.total` (nếu có).
- **Quyết định:**
  1. **Lớp 1 — Eager Post-Attendance Hook (đường chính, 0ms latency cộng thêm cho GV):** Ngay sau khi cập nhật buổi học thành công tại cả 4 điểm (`PUT /api/classes/:id/sessions/:date/attendance`, `PUT /api/lessons/:id/attendance`, `POST /api/classes/:id/sessions/:date/check-in`, `POST /api/lessons/:id/check-in`), gọi `evaluateFeedbackAutoTriggersForEnrollments` qua `deps.runInBackground` (`waitUntil` trên Workers, bọc `try/catch` không bao giờ làm lỗi request điểm danh của giáo viên). Bước đầu tiên chạy fast-path 1 query index trên `feedback_trigger_rule_active_scope_idx`; nếu `0` rule khớp thì kết thúc ngay. Nếu giáo viên sửa điểm danh từ `'completed'` về `'absent'`, hook kiểm tra lại và xóa có điều kiện các dispatch `auto` còn `status = 'pending'` khi số buổi tụt xuống dưới ngưỡng (tuyệt đối không xóa `submitted`/`dismissed`).
  2. **Lớp 2 — Lazy Idempotent Reconciliation (lưới an toàn trên `GET /api/student/feedback/pending`):** Bù đắp mọi trường hợp hook nền chưa kịp chạy, deploy lệch nhịp, hoặc Admin vừa tạo `course_end` / rule mới ngay khi học viên mở cổng:
     - *Fast-path 1:* Nếu học viên có `0` enrollment `active` hoặc `0` rule `active` khớp `(global | org | class)` ⇒ **0 query vào bảng `lesson`**.
     - *Fast-path 2:* Tính tập khóa `auto_dedupe_key = "auto:" + ruleId + ":" + enrollmentId`, kiểm tra bằng `inArray` trên unique index `feedback_dispatch_auto_dedupe_uq`. Nếu mọi cặp `(rule, enrollment)` đều đã có bản ghi dispatch ⇒ **0 query vào bảng `lesson`**, trả thẳng danh sách `pending`!
     - *Reconcile:* Chỉ khi còn cặp `(rule, enrollment)` chưa có dispatch mới đọc các dòng `lesson` của đúng `enrollment_id` đó (dùng index sẵn có `lesson_enrollment_idx (enrollment_id, status)`) và `INSERT OR IGNORE` vào `feedback_dispatch`.
  3. **Chống spam ngược (`rule.effective_from` + `lesson.completed_at`):**
     - Mỗi rule lưu `effective_from` lúc tạo mới và cập nhật lại `effective_from = now` khi admin bật lại rule từ `enabled = false` → `true`.
     - Mọi dòng `lesson` cũ trước migration `0139` có `completed_at = NULL` (quy ước hoàn thành **trước** mọi `effective_from` của rule mới). Từ `0139`, khi `status` chuyển sang `'completed'` thì ghi `completed_at = COALESCE(completed_at, nowMs)` (xóa về `NULL` nếu đảo ngược sang `'absent'`).
     - Với `session_milestone` (mốc buổi `N`):
       - `completedBeforeRule = COUNT(status = 'completed' AND (completed_at IS NULL OR completed_at < rule.effective_from))`
       - `completedTotal = COUNT(status = 'completed')`
       - Điều kiện kích hoạt: `completedBeforeRule < N && completedTotal >= N`.
       - *Chứng minh:* Học viên đã qua buổi 5 trước khi tạo rule mốc buổi 3 có `completedBeforeRule = 5 >= 3` → **không bị spam ngược** khi học buổi 6. Học viên đang ở buổi 2 và hoàn thành buổi 3 sau `effective_from` có `completedBeforeRule = 2 < 3 && completedTotal = 3 >= 3` → kích hoạt đúng 1 lần duy nhất.
     - Với `course_end` (cuối khóa):
       - Xác định `effectiveTotalSessions`: nếu `class.schedulingMode !== 'manual' && class.sessionsTotal > 0` ⇒ lấy `class.sessionsTotal`; ngược lại nếu enrollment có `session_package.total > 0` ⇒ lấy `session_package.total`; ngược lại ⇒ `null` (**không** tự bắn `course_end` cho lớp manual mở không có tổng số buổi cố định để tránh kích hoạt nhầm ngay sau buổi 1; lớp này dùng mốc buổi N hoặc Manual Trigger).
       - Điều kiện kích hoạt: `effectiveTotalSessions !== null && completedAfterRule >= 1 && (completedTotal >= effectiveTotalSessions || (upcomingCount === 0 && nonHolidayCount >= effectiveTotalSessions && completedTotal >= 1))`. Tôn trọng tuyệt đối `excused_shift` (vì còn buổi bù `status = 'upcoming'` nên `upcomingCount >= 1`, chờ học xong buổi bù mới bắn `course_end`) và vẫn kích hoạt ở buổi học thực cuối cùng nếu có buổi vắng `excused`/`cancelled` không bù (`upcomingCount === 0`).
- **Hệ quả:** Không quét toàn bảng, 0ms ảnh hưởng hiệu năng điểm danh giáo viên, idempotent tuyệt đối qua `feedback_dispatch_auto_dedupe_uq`, không bao giờ bắn trùng hoặc spam ngược lịch sử cũ.

### ADR-004: Manual Trigger theo lô (chunk `50`) & Cơ chế "Để sau" (Snooze) gắn Better-Auth `session.id` kết hợp `sessionStorage`
- **Bối cảnh:** Admin có thể trigger manual cho cả lớp (có thể vượt 50 học viên, trong khi Cloudflare D1 giới hạn 100 bound parameters/statement) hoặc một tập học viên được chọn, để popup bật lên ở lần đăng nhập / mở cổng tiếp theo. Học viên bấm **"Để sau"** phải ẩn popup trong phiên hiện tại, nhưng **khi đăng xuất và đăng nhập lại phải hiển thị lại ngay**.
- **Quyết định:**
  1. **Manual Trigger Batch & Dedupe thông minh:**
     - Tạo bản ghi `feedback_manual_batch`, nạp danh sách mục tiêu (`targetType: 'class' | 'students'`), loại bỏ `demo-student:%`, chỉ nhắm các enrollment `status = 'active'` (nếu target là lớp), cắt `inArray` theo `FEEDBACK_D1_IN_ARRAY_CHUNK = 50` và `db.batch` theo lô ≤ `40` statement.
     - Dùng khóa `manual_dedupe_key = "manual:" + formId + ":" + studentId + ":" + (classId ?? "direct")` với **partial unique index** `WHERE status = 'pending' AND manual_dedupe_key IS NOT NULL`:
       - Chưa có dispatch `pending` cùng khóa → tạo dispatch mới (`createdCount += 1`).
       - Đã có dispatch `pending` cùng khóa → **không tạo 2 popup trùng**, tăng `skippedExistingCount += 1`, đồng thời **xóa `snoozed_session_id = NULL, snoozed_at = NULL`** trên bản ghi `pending` hiện có để đảm bảo lần mở/đăng nhập kế tiếp học viên thấy ngay.
       - Nếu học viên đã `submitted` hoặc `dismissed` đợt trước → dòng cũ không nằm trong partial index nên Admin vẫn gửi lại đợt khảo sát mới bình thường.
  2. **So sánh phương án cho cơ chế "Để sau" (Snooze):**

     | Tiêu chí | `sessionStorage` thuần phía Client | `snoozed_session_id` (Better-Auth `session.id`) phía Server | Giải pháp Kết hợp (Chốt) |
     | --- | --- | --- | --- |
     | Đăng xuất → Đăng nhập lại cùng tab | Rủi ro giữ lại nếu `signOut` lỗi/timeout hoặc không xóa kịp | **Hiện lại ngay 100%** (Better-Auth sinh `session.id` mới) | **Hiện lại ngay 100%** |
     | Refresh (`F5`) trong cùng phiên | Ẩn đúng | Ẩn đúng | **Ẩn đúng** |
     | Mở tab mới cùng phiên đăng nhập | Không đồng bộ sang tab mới | **Đồng bộ mọi tab cùng phiên** | **Đồng bộ mọi tab** |
     | Đổi trình duyệt/thiết bị (session khác) | Không đồng bộ | Đúng định nghĩa "lần đăng nhập mới → hiện lại" | **Đúng chuẩn** |
     | Chống bypass `allowSkip = false` | Dễ bị bypass trên DOM | **Server kiểm `allowSkip === true` (403 nếu false)** | **An toàn server-side** |
     | Trễ mạng / test harness không có `sessionId` | Phản hồi 0ms | Cần `sessionId` | **Optimistic `sessionStorage` + DB `snoozed_session_id`** |

  3. **Mở rộng `SessionUser` & `ApiCtxPayload` tương thích ngược:**
     - Tại `apps/server/src/session.ts`: thêm `sessionId?: string` vào `SessionUser` và đọc `sessionId: session.session?.id` từ kết quả `auth.api.getSession(...)`.
     - Tại `apps/server/src/lib/api-ctx-cookie.ts`: thêm trường tùy chọn `sid?: string` vào `ApiCtxPayload` (giữ `v: 1` để tương thích rolling deploy; cookie `api_ctx` cũ tối đa 5 phút nếu thiếu `sid` fallback an toàn sang `payload.th`).
     - `POST /api/student/feedback/:dispatchId/dismiss` nhận `{ scope: "permanent" | "session" }` (mặc định `"permanent"`): bắt buộc `form.allowSkip === true` (`403 FEEDBACK_SKIP_NOT_ALLOWED` nếu `false`). Với `scope = "session"`, ghi `snoozed_session_id = ctx.sessionUser.sessionId ?? null, snoozed_at = now` và giữ `status = 'pending'`.
     - `GET /api/student/feedback/pending` lọc bỏ các dòng có `snoozed_session_id = currentSessionId`. Client (`apps/student`) lưu kèm optimistic key `feedback_snoozed:<userId>:<sessionId>` trong `sessionStorage` và tự xóa sạch khi `syncStudentSessionUser` chuyển người dùng hoặc đăng xuất.

### ADR-005: Atomic Commit `db.batch` chống Double-Submit / Version Drift & Hợp đồng `.strict()` tương thích ngược
- **Bối cảnh:** Học viên có thể bấm Gửi hai lần liên tiếp, mở hai tab cùng nộp 1 dispatch, hoặc nộp đúng lúc Admin vừa chỉnh sửa form ở cổng Admin.
- **Quyết định:**
  1. `POST /api/student/feedback/:dispatchId/submit` validate toàn bộ câu trả lời khớp `feedback_question` trước khi ghi, sau đó thực thi **1 lệnh `db.batch`** duy nhất:
     - *Statement 1:* `UPDATE feedback_dispatch SET status = 'submitted', submitted_at = ?, snoozed_session_id = NULL, snoozed_at = NULL WHERE id = ? AND org_id = ? AND student_id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM feedback_form WHERE id = ? AND status = 'active' AND version = ?) RETURNING id`.
     - *Statement 2:* `INSERT INTO feedback_response (...) SELECT ... WHERE (SELECT changes() = 1)` *(được bảo vệ kép bởi `UNIQUE(dispatch_id)`)*.
     - *Statement 3..K:* `INSERT INTO feedback_response_answer (...) SELECT ... WHERE EXISTS (SELECT 1 FROM feedback_response WHERE id = ?)` *(không dùng `(SELECT changes() = 1)` cho nhiều câu `INSERT` nối tiếp để tránh bẫy `changes()` tích lũy trên SQLite/D1)*.
  2. Toàn bộ Zod schema đặt tại `packages/api/src/feedback-contracts.ts` dùng `.strict()`, export qua `@teacher-os/api/feedback-contracts` (đã mở sẵn qua `"./*"` trong `packages/api/package.json`) và re-export qua `packages/api/src/contracts.ts`.

### ADR-006: Điều phối Hiển thị Popup trên `apps/student` & Xác minh Routing `apps/lms`
- **Bối cảnh:** Học viên có thể đăng nhập rồi đi thẳng tới `/` hoặc đi qua deep-link `?returnUrl=/student/classes/...`, hoặc đang làm bài thi tính giờ (`/learn/quizzes/*`, `/placement-test`), đang onboarding (`/onboarding`), hoặc đang thấy `PlacementPromptModal` trên trang chủ `/`. Ngoài ra cần xác minh gateway `apps/lms` có chặn đường dẫn mới `/admin/feedback` hay không.
- **Quyết định:**
  1. **Xác minh thực tế `apps/lms/src/worker.ts` & `routes-matcher.ts`:** Tại `apps/lms/src/worker.ts:321-327`, mọi request HTML `GET`/`HEAD` có `pathname === "/admin" || pathname.startsWith("/admin/")` được phục vụ trực tiếp qua `serveShell(request, env, "/admin/", 200)` mà không lọc qua whitelist `routes-matcher.ts` (whitelist chỉ áp cho `/teacher/*` và root LMS). Đồng thời `apps/admin/src/worker.ts:112-123` cũng fallback `index.html` cho mọi deep-link HTML. Vì vậy `/admin/feedback` và `/admin/feedback/$formId` **tự động hoạt động** không cần sửa code router gateway (chỉ bổ sung regression test trong `apps/lms/src/worker.test.ts`).
  2. **Vị trí gắn Popup Host trên `apps/student`:** Mount `<StudentFeedbackPopupHost />` một lần duy nhất trong `AuthLayout` của `apps/student/src/routes/_auth/route.tsx`, theo dõi `meQuery`, `activeOrgId`, `pathname` hiện tại, và danh sách `pending` từ `GET /api/student/feedback/pending`.
  3. **Quy tắc suppress & ưu tiên hiển thị:**
     - Chặn hiển thị trên các route: `/onboarding` (hoặc khi `onboardingCompletedAt == null`), `/placement-test`, `/learn/quizzes/*`, `/practice/vocabulary/*/session` (và mọi route đang tải/lỗi role).
     - Trên `/` (trang chủ), nếu `PlacementPromptModal` đang mở (`showPlacementModal === true`), tạm nhường và mở feedback popup ngay sau khi `PlacementPromptModal` đóng (không bao giờ mở 2 modal chồng nhau).
     - Khi có `N > 1` feedback đang chờ, sắp xếp **manual trước auto, cùng loại `createdAt ASC`** (FIFO) và chỉ render 1 form mỗi lần (`items[0]`) kèm chỉ báo `1 / N`; nộp hoặc bỏ qua xong tự chuyển ngay sang form tiếp theo.

---

## 1. Database Schema & Migration `0139`

### 1.1. Mở rộng bảng `lesson` (`packages/db/src/schema/lesson.ts`)

Bổ sung cột `completedAt` nullable ngay sau `attendanceNote`:

```ts
// Trong packages/db/src/schema/lesson.ts
/** Thời điểm buổi học chuyển sang `completed` (dùng làm mốc so sánh với
 * `feedback_trigger_rule.effective_from` để không spam ngược mốc đã qua trước khi tạo rule).
 * NULL với dòng cũ trước migration 0139 (coi là hoàn thành trước mọi rule mới)
 * và đặt lại NULL nếu giáo viên đảo điểm danh về `absent`. */
completedAt: integer("completed_at", { mode: "timestamp_ms" }),
```

### 1.2. Schema 7 bảng mới (`packages/db/src/schema/feedback.ts`)

Tạo file `packages/db/src/schema/feedback.ts` và export theo thứ tự alphabet trong `packages/db/src/schema/index.ts` (`export * from "./feedback";` giữa `exam-import-job` và `grading-feedback-audio-draft`):

```ts
import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { classTable } from "./class";
import { enrollment } from "./enrollment";
import { organization } from "./organization";
import { student } from "./student";

export type FeedbackFormStatus = "draft" | "active" | "archived";
export type FeedbackQuestionType =
	| "single_choice"
	| "multiple_choice"
	| "rating"
	| "textarea";
export type FeedbackTriggerType = "session_milestone" | "course_end";
export type FeedbackRuleScope = "global" | "org" | "class";
export type FeedbackDispatchSource = "auto" | "manual";
export type FeedbackDispatchStatus = "pending" | "submitted" | "dismissed";

/**
 * Biểu mẫu xin feedback từ học viên, quản trị tập trung tại Cổng Admin.
 * `orgId = NULL` biểu thị biểu mẫu dùng chung toàn hệ thống;
 * `orgId != NULL` giới hạn sử dụng riêng cho một tổ chức cụ thể.
 */
export const feedbackForm = sqliteTable(
	"feedback_form",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id").references(() => organization.id, {
			onDelete: "cascade",
		}),
		title: text("title").notNull(),
		description: text("description").notNull().default(""),
		status: text("status")
			.$type<FeedbackFormStatus>()
			.notNull()
			.default("draft"),
		allowSkip: integer("allow_skip", { mode: "boolean" })
			.notNull()
			.default(true),
		version: integer("version").notNull().default(1),
		questionCount: integer("question_count").notNull().default(0),
		createdByUserId: text("created_by_user_id").notNull(),
		createdByEmail: text("created_by_email").notNull(),
		updatedByUserId: text("updated_by_user_id").notNull(),
		updatedByEmail: text("updated_by_email").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("feedback_form_status_updated_idx").on(
			table.status,
			table.updatedAt,
			table.id,
		),
		index("feedback_form_org_status_idx").on(
			table.orgId,
			table.status,
			table.updatedAt,
		),
		check(
			"feedback_form_status_ck",
			sql`${table.status} IN ('draft', 'active', 'archived')`,
		),
		check(
			"feedback_form_version_ck",
			sql`${table.version} >= 1 AND ${table.questionCount} >= 0`,
		),
	],
);

/**
 * Từng câu hỏi thuộc `feedback_form`. Giữ `id` bền vững giữa các lần sửa
 * để tổng hợp thống kê lịch sử theo `question_id`.
 */
export const feedbackQuestion = sqliteTable(
	"feedback_question",
	{
		id: text("id").primaryKey(),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		type: text("type").$type<FeedbackQuestionType>().notNull(),
		label: text("label").notNull(),
		description: text("description").notNull().default(""),
		required: integer("required", { mode: "boolean" }).notNull().default(true),
		/** JSON array string `[{"id":"opt-1","label":"Rất hài lòng"}, ...]` cho single/multiple choice; NULL cho rating/textarea. */
		optionsJson: text("options_json"),
		/** JSON string cho config từng loại (`{ minLabel, maxLabel, ratingMin, ratingMax }` hoặc `{ placeholder, maxLength }`). */
		configJson: text("config_json"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("feedback_question_form_pos_idx").on(
			table.formId,
			table.position,
			table.id,
		),
		check(
			"feedback_question_type_ck",
			sql`${table.type} IN ('single_choice', 'multiple_choice', 'rating', 'textarea')`,
		),
		check("feedback_question_position_ck", sql`${table.position} >= 0`),
	],
);

/**
 * Quy tắc tự động bật popup theo mốc buổi `N` (`session_milestone`) hoặc cuối khóa (`course_end`).
 * `effectiveFrom` chống spam ngược các mốc đã hoàn thành trước khi bật rule.
 * `uniquenessKey` chuẩn hóa dạng `<formId>:<scope>:<orgId|global>:<classId|all>:<triggerType>:<milestone|end>`
 * giúp chặn tạo trùng rule bằng ràng buộc UNIQUE.
 */
export const feedbackTriggerRule = sqliteTable(
	"feedback_trigger_rule",
	{
		id: text("id").primaryKey(),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		triggerType: text("trigger_type").$type<FeedbackTriggerType>().notNull(),
		milestoneSessionNumber: integer("milestone_session_number"),
		scope: text("scope").$type<FeedbackRuleScope>().notNull(),
		orgId: text("org_id").references(() => organization.id, {
			onDelete: "cascade",
		}),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "cascade",
		}),
		uniquenessKey: text("uniqueness_key").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		effectiveFrom: integer("effective_from", {
			mode: "timestamp_ms",
		}).notNull(),
		createdByUserId: text("created_by_user_id").notNull(),
		createdByEmail: text("created_by_email").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("feedback_trigger_rule_uniqueness_uq").on(table.uniquenessKey),
		index("feedback_trigger_rule_form_idx").on(table.formId, table.createdAt),
		index("feedback_trigger_rule_active_scope_idx").on(
			table.enabled,
			table.scope,
			table.orgId,
			table.classId,
		),
		check(
			"feedback_trigger_rule_type_ck",
			sql`(${table.triggerType} = 'session_milestone' AND ${table.milestoneSessionNumber} IS NOT NULL AND ${table.milestoneSessionNumber} >= 1 AND ${table.milestoneSessionNumber} <= 200) OR (${table.triggerType} = 'course_end' AND ${table.milestoneSessionNumber} IS NULL)`,
		),
		check(
			"feedback_trigger_rule_scope_ck",
			sql`(${table.scope} = 'global' AND ${table.orgId} IS NULL AND ${table.classId} IS NULL) OR (${table.scope} = 'org' AND ${table.orgId} IS NOT NULL AND ${table.classId} IS NULL) OR (${table.scope} = 'class' AND ${table.orgId} IS NOT NULL AND ${table.classId} IS NOT NULL)`,
		),
	],
);

/**
 * Nhật ký từng đợt trigger manual từ Cổng Admin (cho cả lớp hoặc danh sách học viên).
 */
export const feedbackManualBatch = sqliteTable(
	"feedback_manual_batch",
	{
		id: text("id").primaryKey(),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		orgId: text("org_id").references(() => organization.id, {
			onDelete: "set null",
		}),
		targetType: text("target_type").$type<"class" | "students">().notNull(),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		note: text("note").notNull().default(""),
		targetedCount: integer("targeted_count").notNull().default(0),
		createdCount: integer("created_count").notNull().default(0),
		skippedExistingCount: integer("skipped_existing_count")
			.notNull()
			.default(0),
		triggeredByUserId: text("triggered_by_user_id").notNull(),
		triggeredByEmail: text("triggered_by_email").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("feedback_manual_batch_form_created_idx").on(
			table.formId,
			table.createdAt,
			table.id,
		),
		index("feedback_manual_batch_created_idx").on(table.createdAt, table.id),
		index("feedback_manual_batch_org_created_idx").on(
			table.orgId,
			table.createdAt,
			table.id,
		),
		check(
			"feedback_manual_batch_target_ck",
			sql`(${table.targetType} = 'class' AND ${table.classId} IS NOT NULL AND ${table.orgId} IS NOT NULL) OR (${table.targetType} = 'students')`,
		),
	],
);

/**
 * Hàng đợi giao form feedback cho từng học viên (thống nhất cả `auto` và `manual`).
 * - `auto_dedupe_key` (`auto:<ruleId>:<enrollmentId>`) + unique index chặn tuyệt đối trùng auto-trigger.
 * - `manual_dedupe_key` (`manual:<formId>:<studentId>:<classId|direct>`) + partial unique index `WHERE status = 'pending'`
 *   chặn mở 2 popup manual giống hệt nhau cùng lúc, nhưng vẫn cho phép gửi lại sau khi học viên đã nộp/bỏ qua.
 * - `snoozed_session_id` lưu Better-Auth `session.id` khi học viên chọn "Để sau"; đăng xuất & đăng nhập lại sẽ có session mới → hiện lại ngay.
 */
export const feedbackDispatch = sqliteTable(
	"feedback_dispatch",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		enrollmentId: text("enrollment_id").references(() => enrollment.id, {
			onDelete: "set null",
		}),
		source: text("source").$type<FeedbackDispatchSource>().notNull(),
		triggerRuleId: text("trigger_rule_id").references(
			() => feedbackTriggerRule.id,
			{ onDelete: "set null" },
		),
		manualBatchId: text("manual_batch_id").references(
			() => feedbackManualBatch.id,
			{ onDelete: "set null" },
		),
		autoDedupeKey: text("auto_dedupe_key"),
		manualDedupeKey: text("manual_dedupe_key"),
		/** JSON ngữ cảnh hiển thị: `{"triggerType":"session_milestone","milestoneSessionNumber":3,"className":"IELTS 6.5"}`. */
		triggerContextJson: text("trigger_context_json").notNull().default("{}"),
		status: text("status")
			.$type<FeedbackDispatchStatus>()
			.notNull()
			.default("pending"),
		snoozedSessionId: text("snoozed_session_id"),
		snoozedAt: integer("snoozed_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" }),
		dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("feedback_dispatch_auto_dedupe_uq")
			.on(table.autoDedupeKey)
			.where(sql`${table.autoDedupeKey} IS NOT NULL`),
		uniqueIndex("feedback_dispatch_pending_manual_uq")
			.on(table.orgId, table.manualDedupeKey)
			.where(
				sql`${table.status} = 'pending' AND ${table.manualDedupeKey} IS NOT NULL`,
			),
		index("feedback_dispatch_student_pending_idx").on(
			table.orgId,
			table.studentId,
			table.status,
			table.createdAt,
		),
		index("feedback_dispatch_form_status_idx").on(
			table.formId,
			table.status,
			table.createdAt,
		),
		index("feedback_dispatch_batch_idx").on(table.manualBatchId, table.status),
		index("feedback_dispatch_rule_idx").on(table.triggerRuleId, table.status),
		index("feedback_dispatch_org_class_idx").on(
			table.orgId,
			table.classId,
			table.status,
		),
		check(
			"feedback_dispatch_source_ck",
			sql`(${table.source} = 'auto' AND ${table.autoDedupeKey} IS NOT NULL AND ${table.manualDedupeKey} IS NULL) OR (${table.source} = 'manual' AND ${table.manualDedupeKey} IS NOT NULL AND ${table.autoDedupeKey} IS NULL)`,
		),
		check(
			"feedback_dispatch_status_ck",
			sql`(${table.status} = 'pending' AND ${table.submittedAt} IS NULL AND ${table.dismissedAt} IS NULL) OR (${table.status} = 'submitted' AND ${table.submittedAt} IS NOT NULL AND ${table.dismissedAt} IS NULL) OR (${table.status} = 'dismissed' AND ${table.dismissedAt} IS NOT NULL AND ${table.submittedAt} IS NULL)`,
		),
	],
);

/**
 * Phản hồi hoàn chỉnh của học viên (1:1 với dispatch đã submitted).
 * Đóng băng bất biến `formSnapshotJson` và `answersJson` tại thời điểm nộp.
 */
export const feedbackResponse = sqliteTable(
	"feedback_response",
	{
		id: text("id").primaryKey(),
		dispatchId: text("dispatch_id")
			.notNull()
			.references(() => feedbackDispatch.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		formVersion: integer("form_version").notNull(),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		enrollmentId: text("enrollment_id").references(() => enrollment.id, {
			onDelete: "set null",
		}),
		source: text("source").$type<FeedbackDispatchSource>().notNull(),
		formSnapshotJson: text("form_snapshot_json").notNull(),
		answersJson: text("answers_json").notNull(),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("feedback_response_dispatch_uq").on(table.dispatchId),
		index("feedback_response_form_submitted_idx").on(
			table.formId,
			table.submittedAt,
			table.id,
		),
		index("feedback_response_form_org_class_idx").on(
			table.formId,
			table.orgId,
			table.classId,
			table.submittedAt,
		),
		index("feedback_response_student_idx").on(
			table.orgId,
			table.studentId,
			table.submittedAt,
		),
	],
);

/**
 * Chi tiết từng câu trả lời đã chuẩn hóa để thống kê SQL thuần trên D1 không cần quét JSON.
 */
export const feedbackResponseAnswer = sqliteTable(
	"feedback_response_answer",
	{
		id: text("id").primaryKey(),
		responseId: text("response_id")
			.notNull()
			.references(() => feedbackResponse.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		questionId: text("question_id").notNull(),
		questionType: text("question_type").$type<FeedbackQuestionType>().notNull(),
		questionLabelSnapshot: text("question_label_snapshot").notNull(),
		ratingValue: integer("rating_value"),
		singleOptionId: text("single_option_id"),
		singleOptionLabelSnapshot: text("single_option_label_snapshot"),
		/** JSON array string các option ID đã chọn (`["opt-1","opt-2"]`) khi `questionType = 'multiple_choice'`. */
		selectedOptionsJson: text("selected_options_json"),
		textValue: text("text_value"),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		uniqueIndex("feedback_response_answer_response_question_uq").on(
			table.responseId,
			table.questionId,
		),
		index("feedback_response_answer_form_q_rating_idx").on(
			table.formId,
			table.questionId,
			table.ratingValue,
		),
		index("feedback_response_answer_form_q_opt_idx").on(
			table.formId,
			table.questionId,
			table.singleOptionId,
		),
		index("feedback_response_answer_form_type_q_idx").on(
			table.formId,
			table.questionType,
			table.questionId,
			table.submittedAt,
		),
		check(
			"feedback_response_answer_type_ck",
			sql`(${table.questionType} = 'rating' AND ${table.ratingValue} BETWEEN 1 AND 5 AND ${table.singleOptionId} IS NULL AND ${table.selectedOptionsJson} IS NULL AND ${table.textValue} IS NULL) OR (${table.questionType} = 'single_choice' AND ${table.singleOptionId} IS NOT NULL AND ${table.ratingValue} IS NULL AND ${table.selectedOptionsJson} IS NULL AND ${table.textValue} IS NULL) OR (${table.questionType} = 'multiple_choice' AND ${table.selectedOptionsJson} IS NOT NULL AND ${table.ratingValue} IS NULL AND ${table.singleOptionId} IS NULL AND ${table.textValue} IS NULL) OR (${table.questionType} = 'textarea' AND ${table.textValue} IS NOT NULL AND ${table.ratingValue} IS NULL AND ${table.singleOptionId} IS NULL AND ${table.selectedOptionsJson} IS NULL)`,
		),
	],
);
```

### 1.3. Migration SQL `0139` (`packages/db/src/migrations/0139_student_feedback_form.sql`)

```sql
ALTER TABLE `lesson` ADD `completed_at` integer;--> statement-breakpoint
CREATE TABLE `feedback_form` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`allow_skip` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`question_count` integer DEFAULT 0 NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_by_email` text NOT NULL,
	`updated_by_user_id` text NOT NULL,
	`updated_by_email` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `feedback_form_status_ck` CHECK(`status` IN ('draft', 'active', 'archived')),
	CONSTRAINT `feedback_form_version_ck` CHECK(`version` >= 1 AND `question_count` >= 0)
);--> statement-breakpoint
CREATE INDEX `feedback_form_status_updated_idx` ON `feedback_form` (`status`,`updated_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_form_org_status_idx` ON `feedback_form` (`org_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `feedback_question` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`label` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`options_json` text,
	`config_json` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `feedback_question_type_ck` CHECK(`type` IN ('single_choice', 'multiple_choice', 'rating', 'textarea')),
	CONSTRAINT `feedback_question_position_ck` CHECK(`position` >= 0)
);--> statement-breakpoint
CREATE INDEX `feedback_question_form_pos_idx` ON `feedback_question` (`form_id`,`position`,`id`);--> statement-breakpoint
CREATE TABLE `feedback_trigger_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`trigger_type` text NOT NULL,
	`milestone_session_number` integer,
	`scope` text NOT NULL,
	`org_id` text,
	`class_id` text,
	`uniqueness_key` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`effective_from` integer NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_by_email` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `feedback_trigger_rule_type_ck` CHECK((`trigger_type` = 'session_milestone' AND `milestone_session_number` IS NOT NULL AND `milestone_session_number` >= 1 AND `milestone_session_number` <= 200) OR (`trigger_type` = 'course_end' AND `milestone_session_number` IS NULL)),
	CONSTRAINT `feedback_trigger_rule_scope_ck` CHECK((`scope` = 'global' AND `org_id` IS NULL AND `class_id` IS NULL) OR (`scope` = 'org' AND `org_id` IS NOT NULL AND `class_id` IS NULL) OR (`scope` = 'class' AND `org_id` IS NOT NULL AND `class_id` IS NOT NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_trigger_rule_uniqueness_uq` ON `feedback_trigger_rule` (`uniqueness_key`);--> statement-breakpoint
CREATE INDEX `feedback_trigger_rule_form_idx` ON `feedback_trigger_rule` (`form_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_trigger_rule_active_scope_idx` ON `feedback_trigger_rule` (`enabled`,`scope`,`org_id`,`class_id`);--> statement-breakpoint
CREATE TABLE `feedback_manual_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`org_id` text,
	`target_type` text NOT NULL,
	`class_id` text,
	`note` text DEFAULT '' NOT NULL,
	`targeted_count` integer DEFAULT 0 NOT NULL,
	`created_count` integer DEFAULT 0 NOT NULL,
	`skipped_existing_count` integer DEFAULT 0 NOT NULL,
	`triggered_by_user_id` text NOT NULL,
	`triggered_by_email` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT `feedback_manual_batch_target_ck` CHECK((`target_type` = 'class' AND `class_id` IS NOT NULL AND `org_id` IS NOT NULL) OR (`target_type` = 'students'))
);--> statement-breakpoint
CREATE INDEX `feedback_manual_batch_form_created_idx` ON `feedback_manual_batch` (`form_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_manual_batch_created_idx` ON `feedback_manual_batch` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_manual_batch_org_created_idx` ON `feedback_manual_batch` (`org_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `feedback_dispatch` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`student_id` text NOT NULL,
	`class_id` text,
	`enrollment_id` text,
	`source` text NOT NULL,
	`trigger_rule_id` text,
	`manual_batch_id` text,
	`auto_dedupe_key` text,
	`manual_dedupe_key` text,
	`trigger_context_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`snoozed_session_id` text,
	`snoozed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`submitted_at` integer,
	`dismissed_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`enrollment_id`) REFERENCES `enrollment`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`trigger_rule_id`) REFERENCES `feedback_trigger_rule`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`manual_batch_id`) REFERENCES `feedback_manual_batch`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT `feedback_dispatch_source_ck` CHECK((`source` = 'auto' AND `auto_dedupe_key` IS NOT NULL AND `manual_dedupe_key` IS NULL) OR (`source` = 'manual' AND `manual_dedupe_key` IS NOT NULL AND `auto_dedupe_key` IS NULL)),
	CONSTRAINT `feedback_dispatch_status_ck` CHECK((`status` = 'pending' AND `submitted_at` IS NULL AND `dismissed_at` IS NULL) OR (`status` = 'submitted' AND `submitted_at` IS NOT NULL AND `dismissed_at` IS NULL) OR (`status` = 'dismissed' AND `dismissed_at` IS NOT NULL AND `submitted_at` IS NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_dispatch_auto_dedupe_uq` ON `feedback_dispatch` (`auto_dedupe_key`) WHERE `auto_dedupe_key` IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_dispatch_pending_manual_uq` ON `feedback_dispatch` (`org_id`,`manual_dedupe_key`) WHERE `status` = 'pending' AND `manual_dedupe_key` IS NOT NULL;--> statement-breakpoint
CREATE INDEX `feedback_dispatch_student_pending_idx` ON `feedback_dispatch` (`org_id`,`student_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_form_status_idx` ON `feedback_dispatch` (`form_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_batch_idx` ON `feedback_dispatch` (`manual_batch_id`,`status`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_rule_idx` ON `feedback_dispatch` (`trigger_rule_id`,`status`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_org_class_idx` ON `feedback_dispatch` (`org_id`,`class_id`,`status`);--> statement-breakpoint
CREATE TABLE `feedback_response` (
	`id` text PRIMARY KEY NOT NULL,
	`dispatch_id` text NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`form_version` integer NOT NULL,
	`student_id` text NOT NULL,
	`class_id` text,
	`enrollment_id` text,
	`source` text NOT NULL,
	`form_snapshot_json` text NOT NULL,
	`answers_json` text NOT NULL,
	`submitted_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`dispatch_id`) REFERENCES `feedback_dispatch`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`enrollment_id`) REFERENCES `enrollment`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_response_dispatch_uq` ON `feedback_response` (`dispatch_id`);--> statement-breakpoint
CREATE INDEX `feedback_response_form_submitted_idx` ON `feedback_response` (`form_id`,`submitted_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_response_form_org_class_idx` ON `feedback_response` (`form_id`,`org_id`,`class_id`,`submitted_at`);--> statement-breakpoint
CREATE INDEX `feedback_response_student_idx` ON `feedback_response` (`org_id`,`student_id`,`submitted_at`);--> statement-breakpoint
CREATE TABLE `feedback_response_answer` (
	`id` text PRIMARY KEY NOT NULL,
	`response_id` text NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`question_id` text NOT NULL,
	`question_type` text NOT NULL,
	`question_label_snapshot` text NOT NULL,
	`rating_value` integer,
	`single_option_id` text,
	`single_option_label_snapshot` text,
	`selected_options_json` text,
	`text_value` text,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`response_id`) REFERENCES `feedback_response`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `feedback_response_answer_type_ck` CHECK((`question_type` = 'rating' AND `rating_value` BETWEEN 1 AND 5 AND `single_option_id` IS NULL AND `selected_options_json` IS NULL AND `text_value` IS NULL) OR (`question_type` = 'single_choice' AND `single_option_id` IS NOT NULL AND `rating_value` IS NULL AND `selected_options_json` IS NULL AND `text_value` IS NULL) OR (`question_type` = 'multiple_choice' AND `selected_options_json` IS NOT NULL AND `rating_value` IS NULL AND `single_option_id` IS NULL AND `text_value` IS NULL) OR (`question_type` = 'textarea' AND `text_value` IS NOT NULL AND `rating_value` IS NULL AND `single_option_id` IS NULL AND `selected_options_json` IS NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_response_answer_response_question_uq` ON `feedback_response_answer` (`response_id`,`question_id`);--> statement-breakpoint
CREATE INDEX `feedback_response_answer_form_q_rating_idx` ON `feedback_response_answer` (`form_id`,`question_id`,`rating_value`);--> statement-breakpoint
CREATE INDEX `feedback_response_answer_form_q_opt_idx` ON `feedback_response_answer` (`form_id`,`question_id`,`single_option_id`);--> statement-breakpoint
CREATE INDEX `feedback_response_answer_form_type_q_idx` ON `feedback_response_answer` (`form_id`,`question_type`,`question_id`,`submitted_at`);
```

#### Yêu cầu cập nhật `_journal.json` & `0139_snapshot.json`
- Entry cuối hiện tại trong `packages/db/src/migrations/meta/_journal.json`: `idx: 138`, `when: 1797763200000`, `tag: "0138_quiz_attempt_media"`.
- Entry mới **bắt buộc**:
  ```json
  {
    "idx": 139,
    "version": "6",
    "when": 1797849600000,
    "tag": "0139_student_feedback_form",
    "breakpoints": true
  }
  ```
- Snapshot `packages/db/src/migrations/meta/0139_snapshot.json` phải đặt `"prevId": "eba0b75b-2779-4f74-8cf2-443232e74abf"` (UUID `id` của `0138_snapshot.json`).
- **Pitfall quan trọng khi chạy `drizzle-kit generate`:** `1797763200000` là mốc thời gian tương lai so với đồng hồ thực `2026-12-18` (~`179759xxxx000`). Khi chạy `pnpm --filter @teacher-os/db db:generate`, `drizzle-kit` tự lấy `Date.now()` cho `when` làm `when < 1797763200000` và Drizzle migrator sẽ **bỏ qua** migration `0139`! Bắt buộc kiểm tra và đặt tay lại `"when": 1797849600000` trong `_journal.json` và đối chiếu DDL SQL ở trên (nhất là 2 partial unique index của `feedback_dispatch`).

### 1.4. Tương thích `/readyz` (`apps/server/src/routes/readiness.ts`)

- `REQUIRED_OBJECTS` tự động thu thập thêm `7` bảng + `21` index = `+28` object từ `@teacher-os/db/schema/index`.
- `REQUIRED_COLUMN_TOTAL` tự động cộng thêm `1` cột trên `lesson` (`completed_at`) + tổng số cột của 7 bảng mới.
- `PROBE_QUERY` vẫn giữ **1 bound parameter** duy nhất qua `json_each(?)` (< trần 100 tham số của D1) → không cần sửa `readiness.ts`, chỉ cần bổ sung tên bảng/index mới vào assertions trong `apps/server/src/readiness.test.ts`.

---

## 2. Trigger Engine (Auto-Trigger, Manual Trigger & Cơ chế Snooze)

### 2.1. Sơ đồ Luồng Hoạt động End-to-End

```mermaid
flowchart TD
    A["GV Điểm danh / Check-in buổi học<br/>(4 endpoints kernel & attendance-service)"] --> B["Ghi lesson.status & lesson.completed_at<br/>(COALESCE nếu completed, NULL nếu absent)"]
    B --> C["runInBackground / waitUntil:<br/>evaluateFeedbackAutoTriggersForEnrollments"]
    C --> D{"Fast-path:<br/>Có rule active khớp scope?"}
    D -->|"Không"| E["Kết thúc (< 2ms)"]
    D -->|"Có"| F["Kiểm eligible & chống spam ngược<br/>(completedBeforeRule < N && completedTotal >= N)"]
    F -->|"Đủ điều kiện"| G["INSERT OR IGNORE feedback_dispatch<br/>(auto_dedupe_key = auto:ruleId:enrollmentId)"]
    F -->|"Tụt mốc do sửa điểm danh"| H["DELETE dispatch auto đang pending<br/>(giữ nguyên submitted / dismissed)"]

    M["Admin POST /api/admin/feedback/triggers/manual<br/>(Cả lớp hoặc DS học viên)"] --> N["Tạo feedback_manual_batch<br/>+ chunk inArray=50 / batch=40"]
    N --> O["INSERT OR IGNORE feedback_dispatch<br/>hoặc reset snooze trên pending hiện hữu"]

    S1["Học viên mở cổng / đăng nhập"] --> S2["GET /api/student/feedback/pending"]
    S2 --> S3["Layer 2 Reconcile (idempotent)<br/>Fast-path 0 query lesson nếu đã đủ dispatch"]
    S3 --> S4["Lọc status='pending' & form='active'<br/>& (snoozed_session_id IS NULL OR != sid)"]
    S4 -->|"N = 0"| S5["Không hiển thị popup"]
    S4 -->|"N >= 1"| S6["Render StudentFeedbackPopupHost<br/>(manual trước, FIFO, 1 / N)"]
    S6 -->|"Gửi"| S7["db.batch atomic -> submitted + response + answers"]
    S6 -->|"Để sau"| S8["POST /dismiss scope='session'<br/>(ghi snoozed_session_id = sid; đăng nhập lại hiện ngay)"]
    S6 -->|"Bỏ qua (allowSkip=true)"| S9["POST /dismiss scope='permanent'<br/>(status = 'dismissed')"]
```

### 2.2. Cập nhật `lesson.completed_at` & Điểm gắn Auto-Trigger Hook

Ghi nhận chính xác cả **4 điểm** tạo/đảo trạng thái `lesson.status = 'completed'`:

1. **`apps/server/src/lib/attendance-service.ts` (`applyAttendanceChanges`):**
   - Mở rộng `ApplyAttendanceResult`: thêm `completedEnrollmentIds: string[]` và `revertedEnrollmentIds: string[]`.
   - Tại cả 4 lệnh `db.update(lesson).set(...)` trong `applyAttendanceChanges`:
     - Khi `targetStatus === "completed"` (`present`, `late`, `unexcused` theo `lessonStatusForAttendance`): đặt `completedAt: sql\`COALESCE(${lesson.completedAt}, ${nowMs})\`` (giữ nguyên timestamp cũ nếu giáo viên sửa ghi chú trên buổi đã `completed`).
     - Khi `targetStatus === "absent"` (`excused`, `excused_shift`): đặt `completedAt: null`.
   - Nếu `row.status !== "completed" && targetStatus === "completed"` ⇒ thêm `row.enrollmentId` vào `completedEnrollmentIds`.
   - Nếu `row.status === "completed" && targetStatus !== "completed"` ⇒ thêm `row.enrollmentId` vào `revertedEnrollmentIds`.

2. **`apps/server/src/routes/kernel.ts` (4 endpoints gọi sau commit DB):**
   - `PUT /api/classes/:id/sessions/:date/attendance` (`kernel.ts:5581`) và `PUT /api/lessons/:id/attendance` (`kernel.ts:5650`): nếu `completedEnrollmentIds.length > 0 || revertedEnrollmentIds.length > 0`, gọi qua `deps.runInBackground?.(...)` (hoặc async fire-and-forget bọc `try/catch` khi `runInBackground` vắng mặt như trong unit test):
     ```ts
     runFeedbackAutoTriggerHook(deps, {
     	orgId: ctx.orgId,
     	classId,
     	enrollmentIds: result.completedEnrollmentIds,
     	revertedEnrollmentIds: result.revertedEnrollmentIds,
     	now,
     });
     ```
   - `POST /api/classes/:id/sessions/:date/check-in` (`kernel.ts:5520` → `occurrenceStatusAction` tại `kernel.ts:5435` → `occurrenceUpdate` tại `kernel.ts:3915`):
     - Khi `nextStatus === "completed"`: set `{ status: "completed", completedAt: new Date(nowMs) }` trong `occurrenceUpdate`, mở rộng `.returning({ id: lesson.id, enrollmentId: lesson.enrollmentId })`, và gọi `runFeedbackAutoTriggerHook` cho tập `rows.map((r) => r.enrollmentId)`.
   - `POST /api/lessons/:id/check-in` (`kernel.ts:4117` → `lessonStatusAction` tại `kernel.ts:4024`):
     - Khi `checkingIn`: set `{ status: "completed", completedAt: new Date(nowMs) }` và gọi `runFeedbackAutoTriggerHook` cho `[row.enrollmentId]`.

### 2.3. Thuật toán Thuần & Chống Spam Ngược (`apps/server/src/lib/feedback/trigger-engine.ts`)

Tách hàm thuần `evaluateEnrollmentRuleEligibility(params)` để test đơn vị phủ 100% logic không cần D1:

- **Xác định tập buổi học của một `enrollment` (chỉ đọc từ `lesson` với `enrollment_id = ?`):**
  - Bỏ qua hoàn toàn các dòng `status IN ('holiday', 'cancelled')`.
  - `completedRows = rows.filter(r => r.status === 'completed')`
  - `completedTotal = completedRows.length`
  - `completedBeforeRule = completedRows.filter(r => r.completedAtMs === null || r.completedAtMs < rule.effectiveFromMs).length`
  - `completedAfterRule = completedTotal - completedBeforeRule`
  - `upcomingCount = rows.filter(r => r.status === 'upcoming').length`
  - `nonHolidayCount = rows.length` *(sau khi đã loại `'holiday'` & `'cancelled'`)*

- **Điều kiện đạt ngưỡng:**
  - **Loại `session_milestone` (`milestoneSessionNumber = N`):**
    ```ts
    eligible = completedBeforeRule < N && completedTotal >= N
    ```
  - **Loại `course_end`:**
    ```ts
    // Xác định tổng số buổi kỳ vọng:
    // - Lớp auto: class.sessionsTotal (> 0)
    // - Lớp manual có gói: sessionPackage.total (> 0)
    // - Lớp manual không gói cố định: null (không auto bắn course_end tránh bắn nhầm ở buổi 1)
    const effectiveTotalSessions =
    	classRow.schedulingMode !== "manual" && classRow.sessionsTotal > 0
    		? classRow.sessionsTotal
    		: packageTotal !== null && packageTotal > 0
    			? packageTotal
    			: null;

    eligible =
    	effectiveTotalSessions !== null &&
    	completedAfterRule >= 1 &&
    	(completedTotal >= effectiveTotalSessions ||
    		(upcomingCount === 0 &&
    			nonHolidayCount >= effectiveTotalSessions &&
    			completedTotal >= 1));
    ```

#### Ma trận kiểm chứng 10 kịch bản Edge Case

| # | Kịch bản thực tế | Số liệu đếm | Kết quả `eligible` | Giải thích |
| :-: | :--- | :--- | :---: | :--- |
| 1 | Học viên đã học xong buổi 5 (`completed_at < effectiveFrom` hoặc `NULL`), Admin tạo rule **buổi 3**, sau đó GV điểm danh buổi 6 | `completedBeforeRule = 5`, `completedTotal = 6`, `N = 3` | **`false`** | `5 < 3` sai → **không spam ngược** cho học viên đã vượt mốc. |
| 2 | Học viên đang ở buổi 2 (`completedBeforeRule = 2`), GV điểm danh buổi 3 `present` sau khi rule **buổi 3** có hiệu lực | `completedBeforeRule = 2`, `completedTotal = 3`, `N = 3` | **`true`** | `2 < 3 && 3 >= 3` → bật popup đúng 1 lần (`auto_dedupe_key`). |
| 3 | Lớp có 2 buổi đầu là `holiday` và `cancelled`, buổi thứ 3 thực tế mới là buổi `present` đầu tiên; rule **buổi 3** | `completedTotal = 1`, `N = 3` | **`false`** | `holiday`/`cancelled` bị loại hoàn toàn khỏi bộ đếm. |
| 4 | Buổi 3 học viên xin nghỉ **`excused_shift`** (tạo 1 buổi bù `upcoming` cuối khóa) | `completedTotal = 2`, `upcomingCount >= 1` | **`false`** | `excused_shift` đặt `status = 'absent'`; chỉ khi học xong buổi thứ 3 `completed` mới kích hoạt. |
| 5 | Lớp 20 buổi (`auto`), buổi 20 học viên dùng `excused_shift` (còn 1 buổi bù `upcoming` ở tuần sau); rule **`course_end`** | `completedTotal = 19`, `upcomingCount = 1` | **`false`** | Chưa kết thúc khóa thật sự vì còn buổi bù `upcoming`; xong buổi bù mới đạt `completedTotal = 20`. |
| 6 | Lớp 20 buổi (`auto`), 19 buổi `completed` + 1 buổi cuối `excused` (bảo lưu không bù), `upcomingCount = 0`; rule **`course_end`** | `completedTotal = 19`, `upcomingCount = 0`, `nonHolidayCount = 20`, `completedAfterRule >= 1` | **`true`** | Khi buổi cuối cùng khép lại (`upcomingCount = 0`), vẫn nhận popup cuối khóa. |
| 7 | GV điểm danh nhầm buổi 3 là `present`, sau đó sửa ngay thành `excused` trước khi học viên mở cổng | `completedTotal = 2 < 3` | **`false` + xóa `pending`** | Hook đảo ngược xóa dispatch `auto` còn `pending` (`submitted`/`dismissed` giữ nguyên). |
| 8 | Lớp `schedulingMode = 'manual'`, `sessionsTotal = 0`, chưa gắn `session_package`; có rule **`course_end`** | `effectiveTotalSessions = null` | **`false`** | Tránh bắn nhầm `course_end` sau buổi 1 khi GV thêm buổi lẻ dần. |
| 9 | Lớp `schedulingMode = 'manual'`, học viên có `session_package.total = 12`; GV điểm danh buổi `completed` thứ 12 | `effectiveTotalSessions = 12`, `completedTotal = 12` | **`true`** | Đọc tổng số buổi từ gói học `session_package`. |
| 10 | Admin tắt rule (`enabled = false`), học viên vượt qua mốc 3; Admin bật lại rule (`enabled = true`, cập nhật `effectiveFrom = now`) | `completedBeforeRule = 4 >= 3` | **`false`** | Reset `effectiveFrom = now` khi bật lại giúp không xả ngược hàng loạt học viên cũ. |

#### Chiến lược Fast-Path ở Layer 2 (`GET /api/student/feedback/pending`)
1. Truy vấn các `enrollment` `status = 'active'` của `(ctx.orgId, ctx.student.id)` kèm thông tin lớp (`classId`, `className`, `sessionsTotal`, `schedulingMode`, `classStatus`). Nếu `0` enrollment → bỏ qua hoàn toàn reconcile (**0 query `lesson`**).
2. Truy vấn `feedback_trigger_rule` `enabled = true` nối `feedback_form` `status = 'active'` khớp `(scope = 'global' OR (scope = 'org' AND rule.orgId = ctx.orgId) OR (scope = 'class' AND rule.classId IN (...)))` (lọc thêm `form.orgId IS NULL OR form.orgId = ctx.orgId`). Nếu `0` rule → bỏ qua hoàn toàn (**0 query `lesson`**).
3. Tính tập `auto_dedupe_key` ứng viên (`auto:${rule.id}:${enr.id}`). Truy vấn `feedback_dispatch` theo `inArray(feedbackDispatch.autoDedupeKey, keys)` (chunk `50`) dùng covering unique index `feedback_dispatch_auto_dedupe_uq`.
4. Nếu **100%** cặp đã có bản ghi trong `feedback_dispatch` → **0 query `lesson`**, đi thẳng sang câu `SELECT` các dispatch `pending`!
5. Chỉ cho những `enrollmentId` còn thiếu dispatch mới tải `lesson` (`WHERE org_id = ? AND enrollment_id IN (...)`) + `session_package` (`WHERE org_id = ? AND enrollment_id IN (...)`) và `INSERT OR IGNORE` theo chunk `40`.

### 2.4. Cơ chế Manual Trigger & Chunking D1 (`FEEDBACK_D1_IN_ARRAY_CHUNK = 50`)

Khi Admin gọi `POST /api/admin/feedback/triggers/manual`:
1. Kiểm tra form tồn tại và `form.status === "active"` (`409 FEEDBACK_FORM_NOT_ACTIVE` nếu `draft`/`archived`).
2. **Xác định danh sách học viên mục tiêu (không chứa `demo-student:%`):**
   - Nhánh `targetType = "class"`: tải `classTable` theo `classId` (`404` nếu không tồn tại); kiểm tra `form.orgId === null || form.orgId === cls.orgId` (`400 FEEDBACK_ORG_SCOPE_MISMATCH`); lấy toàn bộ `enrollment` `status = 'active'` thuộc `classId` join `student` (`notLike(student.id, "demo-student:%")`).
   - Nhánh `targetType = "students"`: nhận mảng `studentIds` (`1..200` phần tử, khử trùng lặp), chunk `inArray` theo `50` truy vấn `student` (`notLike(student.id, "demo-student:%")`). Nếu có ID không tồn tại → `404 FEEDBACK_TARGET_NOT_FOUND`. Nếu `form.orgId !== null`, kiểm tra mọi học viên đều thuộc `form.orgId` (`400 FEEDBACK_ORG_SCOPE_MISMATCH`). Nếu gửi kèm `classId` tùy chọn, kiểm tra từng học viên có enrollment `active` trong `classId` đó (`400 FEEDBACK_TARGET_NOT_IN_CLASS`).
3. **Tạo `feedback_manual_batch` trước** (hoặc trong batch đầu tiên) để lấy `batchId`.
4. **Dedupe & Reset Snooze cho mỗi học viên (theo chunk `50` cho `SELECT` và `40` cho `db.batch`):**
   - Tính `manualDedupeKey = "manual:" + form.id + ":" + target.studentId + ":" + (target.classId ?? "direct")`.
   - Truy vấn các `feedback_dispatch` đang `status = 'pending'` khớp `manual_dedupe_key` trên partial index `feedback_dispatch_pending_manual_uq`.
   - Tập **chưa có pending**: chạy `db.insert(feedbackDispatch).values(chunk).onConflictDoNothing(...)` theo chunk tối đa 8 bản ghi/statement (giữ số bind params mỗi INSERT ≤ 8 × 12 = 96 < 100 của D1) hoặc gói ≤ 40 statement đơn trong `db.batch`.
   - Tập **đang có pending cùng khóa**: chạy `UPDATE feedback_dispatch SET snoozed_session_id = NULL, snoozed_at = NULL, manual_batch_id = ? WHERE id IN (...)` (chunk 50) để ép popup bật lại ngay ở lần tải/đăng nhập kế tiếp, không tạo trùng popup.
   - Cập nhật lại `createdCount` & `skippedExistingCount` thực tế vào `feedback_manual_batch` và trả về kết quả tổng hợp cho Admin.

### 2.5. Cơ chế "Để sau" (Snooze theo Phiên Đăng nhập)

1. **`apps/server/src/session.ts`:**
   ```ts
   export interface SessionUser {
   	userId: string;
   	userName: string;
   	email?: string;
   	emailVerified?: boolean;
   	role: "teacher" | "student" | "admin";
   	/** ID phiên Better-Auth (`session.session.id`), phục vụ snooze popup theo từng lần đăng nhập. */
   	sessionId?: string;
   }
   ```
   Trong `getSessionUser`: đọc `sessionId: session.session?.id` (vì `auth.api.getSession` đã trả về `{ session, user }`).

2. **`apps/server/src/lib/api-ctx-cookie.ts`:**
   - Thêm trường tùy chọn `sid?: string` vào `ApiCtxPayload` (giữ `v: 1` để zero rolling-deploy breakage với cookie cũ đang lưu trên trình duyệt).
   - Khi ký cookie `signApiCtxToken`: nhúng `...(input.session.sessionId ? { sid: input.session.sessionId } : {})`.
   - Khi xác thực `verifyApiCtxCookie`: kiểm tra `if (record.sid !== undefined && (typeof record.sid !== "string" || record.sid.length === 0)) return null;`.
   - Trong `payloadToSessionUser`: gán `sessionId: payload.sid ?? payload.th` (trường hợp hiếm cookie cũ trong tối đa 5 phút TTL chưa có `sid` vẫn phân biệt được phiên qua `th` = SHA-256 của `session_token`).

3. **Phía `apps/student`:**
   - `GET /api/student/feedback/pending` trả kèm `sessionKey` (chuỗi opaque hoặc `sessionId ?? null` chỉ dùng nội bộ để phân mảnh `sessionStorage`) và đã lọc sẵn các dòng có `snoozedSessionId === currentSessionId`.
   - Bấm **"Để sau"** gọi `POST /api/student/feedback/:dispatchId/dismiss` với `{ scope: "session" }` **và** ghi ngay vào `sessionStorage` (`feedback_snoozed:<userId>:<sessionKey>`) để popup đóng ngay với 0ms và không nháy lại khi chuyển route nội bộ.
   - Khi học viên bấm **Đăng xuất** hoặc đổi tài khoản (`syncActiveStudentUser`), `sessionStorage` liên quan bị xóa sạch, đồng thời lần đăng nhập tiếp theo Better-Auth cấp `session.id` mới nên server tự động trả lại dispatch trong `GET /api/student/feedback/pending`.

---

## 3. Hợp đồng API Chi tiết (`packages/api/src/feedback-contracts.ts`)

Tạo file `packages/api/src/feedback-contracts.ts` (tự động khả dụng tại `@teacher-os/api/feedback-contracts` qua cấu hình `"./*"` của `packages/api/package.json`), đồng thời thêm `export * from "./feedback-contracts";` trong `packages/api/src/contracts.ts`. Tất cả schema đầu vào dùng `.strict()`.

### 3.1. Hằng số, Giới hạn & Error Codes

```ts
export const FEEDBACK_QUESTION_TYPES = [
	"single_choice",
	"multiple_choice",
	"rating",
	"textarea",
] as const;
export type FeedbackQuestionType = (typeof FEEDBACK_QUESTION_TYPES)[number];

export const FEEDBACK_FORM_STATUSES = [
	"draft",
	"active",
	"archived",
] as const;
export type FeedbackFormStatus = (typeof FEEDBACK_FORM_STATUSES)[number];

export const FEEDBACK_TRIGGER_TYPES = [
	"session_milestone",
	"course_end",
] as const;
export type FeedbackTriggerType = (typeof FEEDBACK_TRIGGER_TYPES)[number];

export const FEEDBACK_RULE_SCOPES = ["global", "org", "class"] as const;
export type FeedbackRuleScope = (typeof FEEDBACK_RULE_SCOPES)[number];

export const FEEDBACK_DISPATCH_SOURCES = ["auto", "manual"] as const;
export type FeedbackDispatchSource = (typeof FEEDBACK_DISPATCH_SOURCES)[number];

export const FEEDBACK_DISPATCH_STATUSES = [
	"pending",
	"submitted",
	"dismissed",
] as const;
export type FeedbackDispatchStatus =
	(typeof FEEDBACK_DISPATCH_STATUSES)[number];

export const FEEDBACK_DISMISS_SCOPES = ["permanent", "session"] as const;
export type FeedbackDismissScope = (typeof FEEDBACK_DISMISS_SCOPES)[number];

export const FEEDBACK_LIMITS = {
	TITLE_MAX: 200,
	DESCRIPTION_MAX: 1000,
	QUESTION_LABEL_MAX: 500,
	QUESTION_DESC_MAX: 500,
	OPTION_LABEL_MAX: 200,
	OPTIONS_MIN: 2,
	OPTIONS_MAX: 10,
	QUESTIONS_MIN: 1,
	QUESTIONS_MAX: 20,
	RATING_MIN: 1,
	RATING_MAX: 5,
	RATING_LABEL_MAX: 60,
	TEXTAREA_DEFAULT_MAX: 1000,
	TEXTAREA_HARD_MAX: 2000,
	TEXTAREA_PLACEHOLDER_MAX: 200,
	MILESTONE_MIN: 1,
	MILESTONE_MAX: 200,
	MANUAL_NOTE_MAX: 300,
	MANUAL_MAX_STUDENTS: 200,
	STUDENT_PENDING_LIMIT: 10,
	ADMIN_BODY_MAX_BYTES: 128 * 1024,
	STUDENT_BODY_MAX_BYTES: 64 * 1024,
} as const;

export const FEEDBACK_ERROR_CODES = {
	FORM_NOT_FOUND: "FEEDBACK_FORM_NOT_FOUND",
	FORM_VERSION_CONFLICT: "FEEDBACK_FORM_VERSION_CONFLICT",
	FORM_IN_USE: "FEEDBACK_FORM_IN_USE",
	FORM_NOT_ACTIVE: "FEEDBACK_FORM_NOT_ACTIVE",
	FORM_EMPTY_QUESTIONS: "FEEDBACK_FORM_EMPTY_QUESTIONS",
	RULE_NOT_FOUND: "FEEDBACK_RULE_NOT_FOUND",
	RULE_DUPLICATE: "FEEDBACK_RULE_DUPLICATE",
	ORG_NOT_FOUND: "FEEDBACK_ORG_NOT_FOUND",
	CLASS_NOT_FOUND: "FEEDBACK_CLASS_NOT_FOUND",
	ORG_SCOPE_MISMATCH: "FEEDBACK_ORG_SCOPE_MISMATCH",
	TARGET_NOT_FOUND: "FEEDBACK_TARGET_NOT_FOUND",
	TARGET_NOT_IN_CLASS: "FEEDBACK_TARGET_NOT_IN_CLASS",
	TARGET_EMPTY: "FEEDBACK_TARGET_EMPTY",
	DISPATCH_NOT_FOUND: "FEEDBACK_DISPATCH_NOT_FOUND",
	DISPATCH_ALREADY_RESOLVED: "FEEDBACK_DISPATCH_ALREADY_RESOLVED",
	FORM_VERSION_CHANGED: "FEEDBACK_FORM_VERSION_CHANGED",
	SKIP_NOT_ALLOWED: "FEEDBACK_SKIP_NOT_ALLOWED",
	INVALID_ANSWERS: "FEEDBACK_INVALID_ANSWERS",
	REQUIRED_QUESTION_MISSING: "FEEDBACK_REQUIRED_QUESTION_MISSING",
} as const;
```

### 3.2. Zod Schemas Input & Output (`packages/api/src/feedback-contracts.ts`)

```ts
import { z } from "zod";
import { hasControlOrBidiChars } from "./material-contracts";

/** Chặn ký tự điều khiển & bidi override trên chuỗi 1 dòng; loại control/bidi nhưng giữ \n, \t cho textarea. */
const singleLineText = (max: number, min = 1) =>
	z
		.string()
		.trim()
		.min(min)
		.max(max)
		.refine((v) => !hasControlOrBidiChars(v), {
			message: "Văn bản chứa ký tự điều khiển không hợp lệ.",
		});

const optionalSingleLineText = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.refine((v) => v.length === 0 || !hasControlOrBidiChars(v), {
			message: "Văn bản chứa ký tự điều khiển không hợp lệ.",
		});

const multiLineText = (max: number, min = 0) =>
	z
		.string()
		.trim()
		.min(min)
		.max(max)
		.refine((v) => !/[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(v), {
			message: "Văn bản chứa ký tự điều khiển không hợp lệ.",
		});

const idSchema = z.string().trim().min(1).max(128);

export const feedbackQuestionOptionSchema = z
	.object({
		id: idSchema,
		label: singleLineText(FEEDBACK_LIMITS.OPTION_LABEL_MAX),
	})
	.strict();

function ensureUniqueOptions(
	options: Array<{ id: string; label: string }>,
	ctx: z.RefinementCtx,
) {
	const seenIds = new Set<string>();
	const seenLabels = new Set<string>();
	for (const [idx, opt] of options.entries()) {
		if (seenIds.has(opt.id)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["options", idx, "id"],
				message: "ID phương án bị trùng lặp.",
			});
		}
		seenIds.add(opt.id);
		const norm = opt.label.trim().toLowerCase();
		if (seenLabels.has(norm)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["options", idx, "label"],
				message: "Nội dung phương án bị trùng lặp.",
			});
		}
		seenLabels.add(norm);
	}
}

const baseQuestionFields = {
	id: idSchema,
	label: singleLineText(FEEDBACK_LIMITS.QUESTION_LABEL_MAX),
	description: multiLineText(FEEDBACK_LIMITS.QUESTION_DESC_MAX, 0).default(""),
	required: z.boolean().default(true),
};

export const feedbackQuestionInputSchema = z.discriminatedUnion("type", [
	z
		.object({
			...baseQuestionFields,
			type: z.literal("single_choice"),
			options: z
				.array(feedbackQuestionOptionSchema)
				.min(FEEDBACK_LIMITS.OPTIONS_MIN)
				.max(FEEDBACK_LIMITS.OPTIONS_MAX),
		})
		.strict()
		.superRefine((val, ctx) => ensureUniqueOptions(val.options, ctx)),
	z
		.object({
			...baseQuestionFields,
			type: z.literal("multiple_choice"),
			options: z
				.array(feedbackQuestionOptionSchema)
				.min(FEEDBACK_LIMITS.OPTIONS_MIN)
				.max(FEEDBACK_LIMITS.OPTIONS_MAX),
		})
		.strict()
		.superRefine((val, ctx) => ensureUniqueOptions(val.options, ctx)),
	z
		.object({
			...baseQuestionFields,
			type: z.literal("rating"),
			minLabel: optionalSingleLineText(FEEDBACK_LIMITS.RATING_LABEL_MAX).default(""),
			maxLabel: optionalSingleLineText(FEEDBACK_LIMITS.RATING_LABEL_MAX).default(""),
		})
		.strict(),
	z
		.object({
			...baseQuestionFields,
			type: z.literal("textarea"),
			placeholder: optionalSingleLineText(
				FEEDBACK_LIMITS.TEXTAREA_PLACEHOLDER_MAX,
			).default(""),
			maxLength: z
				.number()
				.int()
				.min(50)
				.max(FEEDBACK_LIMITS.TEXTAREA_HARD_MAX)
				.default(FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX),
		})
		.strict(),
]);

function validateQuestionsList(
	questions: Array<{ id: string }>,
	ctx: z.RefinementCtx,
) {
	const seen = new Set<string>();
	for (const [idx, q] of questions.entries()) {
		if (seen.has(q.id)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["questions", idx, "id"],
				message: "ID câu hỏi bị trùng lặp.",
			});
		}
		seen.add(q.id);
	}
}

export const adminFeedbackFormCreateSchema = z
	.object({
		orgId: idSchema.nullable().default(null),
		title: singleLineText(FEEDBACK_LIMITS.TITLE_MAX),
		description: multiLineText(FEEDBACK_LIMITS.DESCRIPTION_MAX, 0).default(""),
		allowSkip: z.boolean().default(true),
		status: z.enum(["draft", "active"]).default("draft"),
		questions: z
			.array(feedbackQuestionInputSchema)
			.min(FEEDBACK_LIMITS.QUESTIONS_MIN)
			.max(FEEDBACK_LIMITS.QUESTIONS_MAX),
	})
	.strict()
	.superRefine((val, ctx) => validateQuestionsList(val.questions, ctx));

export const adminFeedbackFormUpdateSchema = z
	.object({
		expectedVersion: z.number().int().min(1),
		orgId: idSchema.nullable(),
		title: singleLineText(FEEDBACK_LIMITS.TITLE_MAX),
		description: multiLineText(FEEDBACK_LIMITS.DESCRIPTION_MAX, 0).default(""),
		allowSkip: z.boolean(),
		questions: z
			.array(feedbackQuestionInputSchema)
			.min(FEEDBACK_LIMITS.QUESTIONS_MIN)
			.max(FEEDBACK_LIMITS.QUESTIONS_MAX),
	})
	.strict()
	.superRefine((val, ctx) => validateQuestionsList(val.questions, ctx));

export const adminFeedbackFormStatusPatchSchema = z
	.object({
		status: z.enum(FEEDBACK_FORM_STATUSES),
	})
	.strict();

export const adminFeedbackRuleCreateSchema = z
	.object({
		triggerType: z.enum(FEEDBACK_TRIGGER_TYPES),
		milestoneSessionNumber: z
			.number()
			.int()
			.min(FEEDBACK_LIMITS.MILESTONE_MIN)
			.max(FEEDBACK_LIMITS.MILESTONE_MAX)
			.nullable(),
		scope: z.enum(FEEDBACK_RULE_SCOPES),
		orgId: idSchema.nullable(),
		classId: idSchema.nullable(),
		enabled: z.boolean().default(true),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (
			val.triggerType === "session_milestone" &&
			val.milestoneSessionNumber === null
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["milestoneSessionNumber"],
				message: "Cần nhập số buổi N cho rule theo mốc buổi.",
			});
		}
		if (val.triggerType === "course_end" && val.milestoneSessionNumber !== null) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["milestoneSessionNumber"],
				message: "Rule cuối khóa không được truyền milestoneSessionNumber.",
			});
		}
		if (val.scope === "global" && (val.orgId !== null || val.classId !== null)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["scope"],
				message: "Phạm vi toàn hệ thống không được gắn orgId hay classId.",
			});
		}
		if (val.scope === "org" && (val.orgId === null || val.classId !== null)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["orgId"],
				message: "Phạm vi tổ chức cần orgId và không được gắn classId.",
			});
		}
		if (val.scope === "class" && (val.orgId === null || val.classId === null)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["classId"],
				message: "Phạm vi lớp học cần cả orgId và classId.",
			});
		}
	});

export const adminFeedbackRuleUpdateSchema = z
	.object({
		enabled: z.boolean(),
	})
	.strict();

export const adminFeedbackManualTriggerSchema = z.discriminatedUnion(
	"targetType",
	[
		z
			.object({
				formId: idSchema,
				targetType: z.literal("class"),
				classId: idSchema,
				note: optionalSingleLineText(FEEDBACK_LIMITS.MANUAL_NOTE_MAX).default(""),
			})
			.strict(),
		z
			.object({
				formId: idSchema,
				targetType: z.literal("students"),
				studentIds: z
					.array(idSchema)
					.min(1)
					.max(FEEDBACK_LIMITS.MANUAL_MAX_STUDENTS),
				classId: idSchema.nullable().optional(),
				note: optionalSingleLineText(FEEDBACK_LIMITS.MANUAL_NOTE_MAX).default(""),
			})
			.strict(),
	],
);

export const studentFeedbackAnswerInputSchema = z.discriminatedUnion("type", [
	z
		.object({
			questionId: idSchema,
			type: z.literal("single_choice"),
			optionId: idSchema,
		})
		.strict(),
	z
		.object({
			questionId: idSchema,
			type: z.literal("multiple_choice"),
			optionIds: z.array(idSchema).min(1).max(FEEDBACK_LIMITS.OPTIONS_MAX),
		})
		.strict()
		.refine((v) => new Set(v.optionIds).size === v.optionIds.length, {
			message: "optionIds bị trùng.",
		}),
	z
		.object({
			questionId: idSchema,
			type: z.literal("rating"),
			rating: z
				.number()
				.int()
				.min(FEEDBACK_LIMITS.RATING_MIN)
				.max(FEEDBACK_LIMITS.RATING_MAX),
		})
		.strict(),
	z
		.object({
			questionId: idSchema,
			type: z.literal("textarea"),
			text: multiLineText(FEEDBACK_LIMITS.TEXTAREA_HARD_MAX, 1),
		})
		.strict(),
]);

export const studentFeedbackSubmitSchema = z
	.object({
		formVersion: z.number().int().min(1),
		answers: z
			.array(studentFeedbackAnswerInputSchema)
			.max(FEEDBACK_LIMITS.QUESTIONS_MAX),
	})
	.strict()
	.refine(
		(v) => new Set(v.answers.map((a) => a.questionId)).size === v.answers.length,
		{ message: "Mỗi câu hỏi chỉ được trả lời một lần." },
	);

export const studentFeedbackDismissSchema = z
	.object({
		scope: z.enum(FEEDBACK_DISMISS_SCOPES).default("permanent"),
	})
	.strict();
```

### 3.3. Admin Endpoints (`/api/admin/feedback/*`)

Mount trong `apps/server/src/app.ts` ngay sau `adminZoomRoutes`:
```ts
app.route(
	"/api/admin/feedback",
	adminFeedbackRoutes({
		getDb: deps.getDb,
		getSessionUser: wrappedGetSessionUser,
		adminEmails: deps.adminEmails ?? [],
		adminOrigins: deps.adminOrigins ?? [],
		now: deps.now,
	}),
);
```
Middleware dùng chung cho toàn router `adminFeedbackRoutes`:
- `createRequireAdmin(deps)` (401 khi chưa đăng nhập, 403 `ACCOUNT_NOT_ADMIN` khi role khác `admin` / email chưa verify / email ngoài `ADMIN_EMAILS`).
- Với mọi method thuộc `["POST", "PUT", "PATCH", "DELETE"]`:
  - Kiểm `Origin` khớp exact trong `adminOrigins` (`403 { error: "origin not allowed" }`).
  - Nếu method khác `DELETE` → bắt buộc `Content-Type: application/json` (`415`) + `bodyLimit({ maxSize: FEEDBACK_LIMITS.ADMIN_BODY_MAX_BYTES })` (`413`).

| Method & Path | Query / Request Body | Response (`2xx`) | Mã lỗi nghiệp vụ & HTTP Status |
| :--- | :--- | :--- | :--- |
| `GET /api/admin/feedback/forms` | `?status=draft\|active\|archived&orgId=&q=&page=1&pageSize=20` | `{ items: AdminFeedbackFormListItem[], total, page, pageSize }` *(kèm `orgName`, `activeRuleCount`, `pendingDispatchCount`, `responseCount`)* | `400` query sai |
| `POST /api/admin/feedback/forms` | `adminFeedbackFormCreateSchema` | `201 { form: AdminFeedbackFormDetail }` | `400`, `404 FEEDBACK_ORG_NOT_FOUND` |
| `GET /api/admin/feedback/forms/:formId` | — | `200 { form: AdminFeedbackFormDetail, rules: AdminFeedbackRuleView[] }` | `404 FEEDBACK_FORM_NOT_FOUND` |
| `PUT /api/admin/feedback/forms/:formId` | `adminFeedbackFormUpdateSchema` (có `expectedVersion`) | `200 { form: AdminFeedbackFormDetail }` *(tăng `version = expectedVersion + 1`, thay thế danh sách câu hỏi trong `db.batch`)* | `400`, `404 FEEDBACK_FORM_NOT_FOUND`, `409 FEEDBACK_FORM_VERSION_CONFLICT`, `400 FEEDBACK_ORG_SCOPE_MISMATCH` *(khi form đã gắn rule của org khác với `orgId` mới)* |
| `PATCH /api/admin/feedback/forms/:formId/status` | `adminFeedbackFormStatusPatchSchema` | `200 { form: AdminFeedbackFormDetail }` *(nếu chuyển `archived`: tự động set `enabled = false` cho mọi rule thuộc form trong cùng `db.batch`; chuyển `active`: đòi hỏi `questionCount >= 1`)* | `404 FEEDBACK_FORM_NOT_FOUND`, `422 FEEDBACK_FORM_EMPTY_QUESTIONS` |
| `DELETE /api/admin/feedback/forms/:formId` | — | `200 { deleted: true, id }` *(chỉ xóa khi chưa có dispatch/response nào)* | `404 FEEDBACK_FORM_NOT_FOUND`, `409 FEEDBACK_FORM_IN_USE` |
| `GET /api/admin/feedback/forms/:formId/rules` | — | `200 { rules: AdminFeedbackRuleView[] }` *(kèm `orgName`, `className`)* | `404 FEEDBACK_FORM_NOT_FOUND` |
| `POST /api/admin/feedback/forms/:formId/rules` | `adminFeedbackRuleCreateSchema` | `201 { rule: AdminFeedbackRuleView }` *(set `effectiveFrom = now` để không spam ngược)* | `400 FEEDBACK_ORG_SCOPE_MISMATCH`, `404` (form/org/class không tồn tại), `409 FEEDBACK_RULE_DUPLICATE`, `409 FEEDBACK_FORM_NOT_ACTIVE` *(nếu form đã `archived`)* |
| `PATCH /api/admin/feedback/rules/:ruleId` | `adminFeedbackRuleUpdateSchema` (`{ enabled }`) | `200 { rule: AdminFeedbackRuleView }` *(khi chuyển `false -> true`: cập nhật `effectiveFrom = now`; không thể bật nếu form đang `archived`)* | `404 FEEDBACK_RULE_NOT_FOUND`, `409 FEEDBACK_FORM_NOT_ACTIVE` |
| `DELETE /api/admin/feedback/rules/:ruleId` | — | `200 { deleted: true, id }` *(các dispatch đã tạo trước đó có `trigger_rule_id SET NULL` vẫn giữ nguyên lịch sử)* | `404 FEEDBACK_RULE_NOT_FOUND` |
| `GET /api/admin/feedback/targets/orgs` | `?q=` | `200 { items: Array<{ id, name, activeClassCount, activeStudentCount }> }` | — |
| `GET /api/admin/feedback/targets/classes` | `?orgId=&q=&status=active&page=1&pageSize=20` | `200 { items: Array<{ id, orgId, orgName, name, level, type, status, sessionsTotal, activeStudentCount }>, total, page, pageSize }` | — |
| `GET /api/admin/feedback/targets/students` | `?orgId=&classId=&q=&page=1&pageSize=20` | `200 { items: Array<{ id, orgId, orgName, name, email, activeClasses: Array<{ id, name }> }>, total, page, pageSize }` *(loại `demo-student:%`)* | — |
| `POST /api/admin/feedback/triggers/manual` | `adminFeedbackManualTriggerSchema` | `201 { batch: AdminFeedbackBatchView }` *(gồm `targetedCount`, `createdCount`, `skippedExistingCount`)* | `400`, `404`, `409 FEEDBACK_FORM_NOT_ACTIVE`, `422 FEEDBACK_TARGET_EMPTY` |
| `GET /api/admin/feedback/batches` | `?formId=&orgId=&page=1&pageSize=20` | `200 { items: AdminFeedbackBatchView[], total, page, pageSize }` *(join realtime count `submittedCount`/`pendingCount`/`dismissedCount`)* | — |
| `GET /api/admin/feedback/dispatches` | `?formId=&batchId=&orgId=&classId=&status=&source=&page=1&pageSize=20` | `200 { items: AdminFeedbackDispatchView[], total, page, pageSize }` | — |
| `GET /api/admin/feedback/forms/:formId/summary` | `?orgId=&classId=&source=&from=&to=` | `200 AdminFeedbackSummaryResponse` *(gồm `totalDispatches`, `pendingCount`, `submittedCount`, `dismissedCount`, `responseRate`, và mảng `questions[]` tổng hợp trực tiếp từ `feedback_response_answer` + `options` hiện hành & option lịch sử còn tồn tại trong câu trả lời)* | `404 FEEDBACK_FORM_NOT_FOUND` |
| `GET /api/admin/feedback/forms/:formId/responses` | `?orgId=&classId=&source=&page=1&pageSize=20` | `200 { items: AdminFeedbackResponseListItem[], total, page, pageSize }` *(kèm `studentName`, `studentEmail`, `orgName`, `className`, `formSnapshot`, `answers`)* | `404 FEEDBACK_FORM_NOT_FOUND` |

### 3.4. Student Endpoints (`/api/student/feedback/*`)

Mount trong `apps/server/src/app.ts` ngay sau `studentDictionaryRoutes`:
```ts
app.route("/api/student", studentFeedbackRoutes(cachedSessionDeps));
```
Middleware dùng chung cho `studentFeedbackRoutes`:
- Auth session check + `session.role === "student"` (`403 ACCOUNT_TEACHER_ON_STUDENT_PORTAL`) + `session.emailVerified === true` (`403 STUDENT_EMAIL_UNVERIFIED`) + `createStudentGuard(deps)` (gán `studentCtx` với `orgId`, `student`, `sessionUser`).
- Với mọi `POST` dưới `/feedback/*`: kiểm `Origin` thuộc `corsOrigin` (`403 origin not allowed`), `Content-Type: application/json` (`415`), `bodyLimit({ maxSize: FEEDBACK_LIMITS.STUDENT_BODY_MAX_BYTES })` (`413`).

#### 1. `GET /api/student/feedback/pending`
- **Hành vi:**
  1. Chạy `reconcileStudentAutoFeedbackDispatches(db, { orgId: ctx.orgId, studentId: ctx.student.id, now, currentSessionId: ctx.sessionUser.sessionId })` (fast-path 0 query `lesson` nếu không có rule hoặc đã có dispatch).
  2. Truy vấn tối đa `FEEDBACK_LIMITS.STUDENT_PENDING_LIMIT` (`10`) dòng `feedback_dispatch` thỏa mãn:
     - `dispatch.orgId = ctx.orgId` AND `dispatch.studentId = ctx.student.id`
     - `dispatch.status = 'pending'`
     - `form.status = 'active'`
     - `dispatch.snoozedSessionId IS NULL OR dispatch.snoozedSessionId != currentSessionId` (khi `currentSessionId` có giá trị; nếu không có `currentSessionId` thì lọc `snoozedSessionId IS NULL`).
  3. Sắp xếp: `CASE WHEN source = 'manual' THEN 0 ELSE 1 END ASC, created_at ASC, id ASC`.
  4. Chỉ nạp `feedback_question` của tập `formId` thực sự có trong kết quả (`ORDER BY position ASC, id ASC`).
- **Response `200`:**
  ```ts
  {
  	orgId: string;
  	sessionKey: string | null;
  	items: Array<{
  		dispatchId: string;
  		source: "auto" | "manual";
  		classId: string | null;
  		className: string | null;
  		triggerContext: {
  			triggerType?: "session_milestone" | "course_end";
  			milestoneSessionNumber?: number;
  		};
  		createdAt: string;
  		form: {
  			id: string;
  			version: number;
  			title: string;
  			description: string;
  			allowSkip: boolean;
  			questions: StudentFeedbackQuestionView[];
  		};
  	}>;
  }
  ```

#### 2. `POST /api/student/feedback/:dispatchId/submit`
- **Request body:** `studentFeedbackSubmitSchema` (`{ formVersion, answers }`).
- **Thứ tự kiểm tra & Ghi nguyên tử:**
  1. Đọc `dispatch` + `form` với điều kiện `dispatch.id = dispatchId AND dispatch.orgId = ctx.orgId AND dispatch.studentId = ctx.student.id`:
     - Không tìm thấy → `404 FEEDBACK_DISPATCH_NOT_FOUND` *(không phân biệt không tồn tại và của học viên/org khác để chống lộ IDOR)*.
     - `dispatch.status !== 'pending'` → `409 FEEDBACK_DISPATCH_ALREADY_RESOLVED`.
     - `form.status !== 'active'` → `409 FEEDBACK_FORM_NOT_ACTIVE`.
     - `form.version !== body.formVersion` → `409 FEEDBACK_FORM_VERSION_CHANGED` (kèm `latestFormVersion: form.version`).
  2. Tải toàn bộ `feedback_question` của `form.id` (`ORDER BY position ASC, id ASC`).
  3. Validate từng câu trả lời:
     - Mọi `answer.questionId` đều phải tồn tại trong form và `answer.type === question.type` (`400 FEEDBACK_INVALID_ANSWERS`).
     - Mọi câu `question.required === true` bắt buộc có câu trả lời hợp lệ (`422 FEEDBACK_REQUIRED_QUESTION_MISSING`).
     - `single_choice`: `optionId` tồn tại trong `question.optionsJson`.
     - `multiple_choice`: mọi `optionId` trong `optionIds` tồn tại trong `question.optionsJson`.
     - `rating`: số nguyên `1..5`.
     - `textarea`: độ dài `1..maxLength` (mặc định `1000`, tối đa `2000`).
     - Các câu `required = false` nếu bị bỏ qua không cần gửi trong `answers`.
  4. Tạo `formSnapshotJson` (chứa `{ id, version, title, description, questions }`) và chạy **1 `db.batch`** (ADR-005). Nếu `dispatch` bị race nộp song song → kiểm tra lại trạng thái và trả `409`.
- **Response `201`:** `{ submitted: true, dispatchId, responseId, submittedAt }`.

#### 3. `POST /api/student/feedback/:dispatchId/dismiss`
- **Request body:** `studentFeedbackDismissSchema` (`{ scope: "permanent" | "session" }`).
- **Kiểm tra:**
  - Tìm `dispatch` + `form` theo `(dispatchId, ctx.orgId, ctx.student.id)` (`404` nếu không khớp).
  - Nếu `dispatch.status !== 'pending'` → `409 FEEDBACK_DISPATCH_ALREADY_RESOLVED`.
  - Nếu `form.allowSkip !== true` → `403 FEEDBACK_SKIP_NOT_ALLOWED`.
  - `scope === "session"`:
    - `UPDATE feedback_dispatch SET snoozed_session_id = ?, snoozed_at = ? WHERE id = ? AND org_id = ? AND student_id = ? AND status = 'pending' RETURNING id`
    - Trả `200 { ok: true, dispatchId, scope: "session", status: "pending" }`.
  - `scope === "permanent"`:
    - `UPDATE feedback_dispatch SET status = 'dismissed', dismissed_at = ?, snoozed_session_id = NULL, snoozed_at = NULL WHERE id = ? AND org_id = ? AND student_id = ? AND status = 'pending' RETURNING id`
    - Trả `200 { ok: true, dispatchId, scope: "permanent", status: "dismissed" }`.

---

## 4. Tích hợp Frontend (`apps/admin`, `apps/student`) & Xác minh Routing (`apps/lms`)

### 4.1. Xác minh Gateway `apps/lms` & Worker `apps/admin`
- **`apps/lms/src/worker.ts` (dòng 321–327):**
  ```ts
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
  	if (isGetOrHead && acceptsHtml) {
  		return serveShell(request, env, "/admin/", 200);
  	}
  	return plainTextNotFound(request, env);
  }
  ```
  Không gọi `routes-matcher.ts` cho `/admin/*`. Do đó `/admin/feedback` và `/admin/feedback/$formId` tự động trả `200 ADMIN_SHELL` kèm `Content-Security-Policy` hợp lệ (`connect-src 'self' <apiOrigin>`).
- **`apps/admin/src/worker.ts` (dòng 110–123):** tự fallback `/` (SPA `index.html`) cho mọi route con trên domain standalone của Admin.
- **Kết luận:** Không cần sửa `apps/lms/src/routes-matcher.ts` hay `apps/lms/src/worker.ts`; chỉ bổ sung test case `/admin/feedback` và `/admin/feedback/form-1` trong `apps/lms/src/worker.test.ts`.

### 4.2. Kiến trúc UI Cổng Admin (`apps/admin`)
- **Sidebar (`apps/admin/src/components/layout/admin-shell.tsx`):** bổ sung item `{ to: "/feedback", label: "Khảo sát học viên", icon: MessageSquareText }` vào `NAV_ITEMS`.
- **Repo (`apps/admin/src/lib/repos/feedback.ts`):** dùng chung `apiJson` từ `@/lib/api`, phân cấp query key:
  - `["admin", "feedback", "forms", filters]`
  - `["admin", "feedback", "form", formId]`
  - `["admin", "feedback", "summary", formId, filters]`
  - `["admin", "feedback", "responses", formId, filters]`
  - `["admin", "feedback", "batches", filters]`
  - `["admin", "feedback", "targets", kind, filters]`
- **Routes TanStack Router:**
  - `apps/admin/src/routes/_auth/feedback/index.tsx`: Danh sách biểu mẫu (lọc theo trạng thái/org/từ khóa, nút tạo biểu mẫu, nút mở nhanh Trigger thủ công, tab Lịch sử đợt gửi thủ công).
  - `apps/admin/src/routes/_auth/feedback/$formId.tsx`: 4 tab sạch rõ:
    1. **Nội dung biểu mẫu:** Form Builder hỗ trợ thêm/xóa/di chuyển lên-xuống câu hỏi thuộc 4 loại (`single_choice`, `multiple_choice`, `rating`, `textarea`), bật/tắt `allowSkip`, chuyển trạng thái `draft ↔ active ↔ archived`, kèm bản xem trước trực tiếp (Preview).
    2. **Quy tắc tự động:** Bảng rule (`session_milestone` buổi N, `course_end`) gắn phạm vi `global` / `org` / `class`, toggle bật/tắt, xóa rule.
    3. **Gửi thủ công & Lịch sử:** Nút mở Manual Trigger Dialog (chọn **Theo lớp** hoặc **Theo học viên**, picker có search debounce ~300ms, hiển thị badge tổ chức `orgName` & sĩ số `active` enrollment) + bảng theo dõi trạng thái dispatch (`pending` / `submitted` / `dismissed`).
    4. **Kết quả & Thống kê:** Tỷ lệ hoàn thành, điểm trung bình & phân bố sao 1–5 (cho `rating`), tỷ lệ % từng lựa chọn (cho `single_choice`/`multiple_choice`), danh sách trích đoạn câu trả lời `textarea` + bảng từng phản hồi chi tiết (lọc theo org, lớp, nguồn `auto`/`manual`, khoảng ngày).

### 4.3. Kiến trúc UI Cổng Học viên (`apps/student`)
- **Repo (`apps/student/src/lib/repos/feedback.ts`):**
  - Tái dùng `getApiBaseUrl`, `getStudentHeaders`, `throwStudentHttpError` (bảo toàn luồng tự động xử lý `401 reauth`, `403 TEACHER_ON_STUDENT_PORTAL`, và tự chữa `403 STUDENT_ORG_MISMATCH` cho `org-switcher`).
  - Query key gắn `activeOrgId`: `["student", "feedback", "pending", activeOrgId ?? "default"]`, `staleTime: 5 * 60_000`, `refetchOnWindowFocus: false`.
- **Host & Modal (`apps/student/src/components/feedback/`):**
  - `student-feedback-popup-host.tsx`: mount trong `AuthLayout` (`apps/student/src/routes/_auth/route.tsx`). Chỉ kích hoạt query khi user đã đăng nhập với role `student`, đã hoàn thành onboarding (`onboardingCompletedAt != null`), và không ở các route cấm (`/onboarding`, `/placement-test`, `/learn/quizzes/*`, `/practice/vocabulary/*/session`). Trên trang chủ `/`, phối hợp tín hiệu tránh mở đè khi `PlacementPromptModal` đang hiển thị.
  - `student-feedback-popup-modal.tsx`: bám chuẩn `DESIGN.md` và mô hình accessibility của `PlacementPromptModal` (focus trap Tab/Shift+Tab, `role="dialog"`, `aria-modal="true"`, keyboard navigation cho rating 1–5 sao, hiển thị badge `1 / N` khi có nhiều hơn 1 form chờ, vô hiệu hóa đóng bằng Escape/backdrop/nút `✕` khi `allowSkip === false`).
  - Khi gặp `409 FEEDBACK_FORM_VERSION_CHANGED`: tự động refetch `/pending`, thông báo nhẹ cho học viên và giữ lại các câu trả lời đã nhập có cùng `questionId`.

---

## 5. Bảo mật, Hiệu năng & Ràng buộc D1

### 5.1. Ma trận Kiểm soát Bảo mật

| Rủi ro | Biện pháp kiểm soát bắt buộc |
| :--- | :--- |
| **IDOR chéo học viên / chéo org** | Mọi query trên `feedback_dispatch` phía học viên lọc chặt `WHERE id = ? AND org_id = ctx.orgId AND student_id = ctx.student.id`. Không khớp trả đồng nhất `404` để không lộ sự tồn tại ID của học viên/org khác. |
| **Admin Bypass / CSRF** | `/api/admin/feedback/*` gắn `createRequireAdmin` (`role === 'admin'`, `emailVerified === true`, `ADMIN_EMAILS`) + kiểm `Origin` thuộc `adminOrigins` trên mọi `POST`/`PUT`/`PATCH`/`DELETE` + `Content-Type: application/json`. |
| **Student CSRF & Role Mixing** | `/api/student/feedback/*` qua guard `role === 'student'`, `emailVerified === true`, `createStudentGuard` (`x-student-org-id`), `Origin` thuộc `corsOrigin`, `Content-Type: application/json` trên mọi `POST`. |
| **Giả mạo câu trả lời / Bypass `required` / `allowSkip`** | Server đối chiếu từng câu trả lời theo `feedback_question` thật trong DB, kiểm khớp `formVersion`, từ chối `422` nếu thiếu câu bắt buộc, từ chối `403 FEEDBACK_SKIP_NOT_ALLOWED` nếu gọi `/dismiss` trên form có `allowSkip = false`. |
| **XSS / Ký tự điều khiển BiDi** | Validate bằng `hasControlOrBidiChars` trên các trường single-line và lọc control/BiDi cho multi-line; tuyệt đối không dùng `dangerouslySetInnerHTML`. |
| **Payload Amplification / DoS** | `bodyLimit` `128 KB` (Admin) và `64 KB` (Student), giới hạn ≤ `20` câu hỏi/form, ≤ `10` lựa chọn/câu, ≤ `200` học viên/đợt manual, `LIMIT 10` tại `/pending`. |
| **Rò rỉ dữ liệu nội bộ** | Không trả `feedback_manual_batch.note`, `triggeredByEmail`, `snoozedSessionId` hay thông tin học viên khác xuống `/api/student/feedback/*`. Loại trừ `demo-student:%` ở mọi API target & trigger. |

### 5.2. Ma trận Hiệu năng SQL trên Cloudflare D1 (`EXPLAIN QUERY PLAN`)

| Truy vấn nóng | Index sử dụng | `EXPLAIN QUERY PLAN` kỳ vọng |
| :--- | :--- | :--- |
| Fast-path kiểm rule theo `(scope, orgId, classId)` | `feedback_trigger_rule_active_scope_idx` | `SEARCH feedback_trigger_rule USING INDEX feedback_trigger_rule_active_scope_idx (enabled=? AND scope=?)` |
| Kiểm tra trùng `auto_dedupe_key` ở Layer 2 | `feedback_dispatch_auto_dedupe_uq` | `SEARCH feedback_dispatch USING COVERING INDEX feedback_dispatch_auto_dedupe_uq (auto_dedupe_key=?)` |
| Đọc các buổi học của 1 enrollment khi chưa có dispatch | `lesson_enrollment_idx` *(sẵn có)* | `SEARCH lesson USING INDEX lesson_enrollment_idx (enrollment_id=?)` |
| Tải danh sách popup pending của học viên | `feedback_dispatch_student_pending_idx` | `SEARCH feedback_dispatch USING INDEX feedback_dispatch_student_pending_idx (org_id=? AND student_id=? AND status=?)` |
| Chặn trùng `pending` khi Admin gửi manual | `feedback_dispatch_pending_manual_uq` | `SEARCH feedback_dispatch USING COVERING INDEX feedback_dispatch_pending_manual_uq (org_id=? AND manual_dedupe_key=?)` |
| Tổng hợp điểm rating trung bình & phân bố sao | `feedback_response_answer_form_q_rating_idx` | `SEARCH feedback_response_answer USING COVERING INDEX feedback_response_answer_form_q_rating_idx (form_id=? AND question_id=?)` |
| Tổng hợp phân bố phương án `single_choice` | `feedback_response_answer_form_q_opt_idx` | `SEARCH feedback_response_answer USING COVERING INDEX feedback_response_answer_form_q_opt_idx (form_id=? AND question_id=?)` |
| Danh sách phản hồi phân trang theo form | `feedback_response_form_submitted_idx` | `SEARCH feedback_response USING INDEX feedback_response_form_submitted_idx (form_id=?)` |

- Toàn bộ `inArray(...)` cắt chunk tối đa **`50`** phần tử (`FEEDBACK_D1_IN_ARRAY_CHUNK = 50`), mọi `db.batch(...)` cắt lô ≤ **`40`** câu lệnh để luôn nằm dưới trần **100 bound parameters** của Cloudflare D1.

---

## 6. Kế hoạch Kiểm thử Chi tiết

Theo quy ước trong `AGENTS.md`, bộ kiểm thử cục bộ chạy đầy đủ lint, check-types, vitest và **chỉ chạy spec E2E lẻ liên quan** (không chạy full E2E suite trên máy local).

### 6.1. Tầng 1 — Contract Unit Tests (`packages/api/src/feedback-contracts.test.ts`)
- Kiểm tra validate đủ 4 dạng câu hỏi (`single_choice`, `multiple_choice`, `rating`, `textarea`).
- Kiểm tra từ chối option `< 2` hoặc `> 10`, trùng `option.id` hoặc trùng `option.label` sau chuẩn hóa khoảng trắng/chữ hoa, ký tự điều khiển/BiDi.
- Kiểm tra `.strict()` từ chối field lạ trên mọi schema Admin và Student.
- Kiểm tra refinement `triggerType ↔ milestoneSessionNumber`, `scope ↔ orgId/classId`, discriminated union `targetType: "class" | "students"`.

### 6.2. Tầng 2 — Migration & Readiness Tests (`apps/server/src/feedback-migration.test.ts` & `apps/server/src/readiness.test.ts`)
- Kiểm tra `_journal.json`: entry `139` (`when: 1797849600000`, `tag: "0139_student_feedback_form"`) và toàn bộ chuỗi `entries` tăng dần nghiêm ngặt; `0139_snapshot.json` nối đúng `prevId` từ `0138_snapshot.json`.
- Áp `0000`..`0138` trên `:memory:` libsql, seed dữ liệu cũ (`organization`, `class`, `student`, `enrollment`, `lesson` trạng thái `completed`/`upcoming`), áp `0139_student_feedback_form.sql` và kiểm chứng:
  - Dữ liệu `lesson` cũ giữ nguyên trạng thái và có `completed_at === null`.
  - Toàn bộ ràng buộc `CHECK` (status, question type, rule scope, dispatch source/status, response answer type) từ chối dữ liệu sai.
  - `feedback_dispatch_auto_dedupe_uq` chặn 2 dispatch trùng rule+enrollment; `feedback_dispatch_pending_manual_uq` chỉ chặn khi `status = 'pending'` và cho phép tạo đợt mới sau khi đã `submitted`/`dismissed`.
  - Chạy `EXPLAIN QUERY PLAN` xác minh các truy vấn nóng đều dùng đúng index (không `SCAN` toàn bảng).
  - `/readyz` chuyển từ `503` → `200 {"ok":true}`, và test mới trong `apps/server/src/readiness.test.ts` xác nhận `PROBE_QUERY` giữ `params.length <= 100` và chứa đủ 7 bảng + 21 index mới.

### 6.3. Tầng 3 — Server Integration & Engine Tests
1. **`apps/server/src/lib/feedback/trigger-engine.test.ts`:**
   - Phủ đủ 10 kịch bản edge-case ở Bảng Mục 2.3 (buổi `3`/`20`, `course_end` lớp `auto` & `manual` có/không `session_package`, `holiday`/`cancelled`/`excused`/`excused_shift` + buổi bù, chống spam ngược `effectiveFrom`, đảo ngược điểm danh xóa `pending` chưa nộp, idempotency).
2. **`apps/server/src/routes/admin-feedback.test.ts`:**
   - RBAC (`401`, teacher/student `403 ACCOUNT_NOT_ADMIN`), CSRF (`403` sai `Origin`), `Content-Type` (`415`), payload > 128 KB (`413`).
   - CRUD form + câu hỏi 4 loại, `409 FEEDBACK_FORM_VERSION_CONFLICT`, `archived` tự động tắt auto-rule, chặn xóa cứng `409 FEEDBACK_FORM_IN_USE`.
   - CRUD rule, chống trùng `409 FEEDBACK_RULE_DUPLICATE`, lệch org `400 FEEDBACK_ORG_SCOPE_MISMATCH`.
   - Target pickers (`/targets/orgs`, `/targets/classes`, `/targets/students`): đếm đúng active enrollment, loại `demo-student:%`.
   - Manual trigger lớp **65 học viên** (chứng minh chunk `50` / `db.batch` vượt ngưỡng 50 của D1), manual trigger trùng `pending` không tạo trùng và xóa `snoozed_session_id`.
   - Summary & Responses: tính đúng điểm trung bình, tỷ lệ %, và **bất biến snapshot** khi sửa/xóa câu hỏi trên form sau khi học viên đã nộp.
3. **`apps/server/src/routes/student-feedback.test.ts`:**
   - Guard học viên + `x-student-org-id` multi-org isolation; chống IDOR cross-student & cross-org (`404`).
   - Auto-trigger end-to-end qua `PUT /attendance` và `POST /check-in` + fallback reconcile trên `GET /pending`.
   - Validate câu trả lời đủ 4 loại (`422` thiếu câu bắt buộc, `400` option sai, `409` lệch `formVersion`).
   - Race double-submit đồng thời (`Promise.all` 2 request → `1 × 201` + `1 × 409`).
   - `dismiss` với `scope: "session"` (ẩn trong cùng `sessionId` → đổi `sessionId` hiện lại ngay!) và `scope: "permanent"`, plus `403 FEEDBACK_SKIP_NOT_ALLOWED` khi `allowSkip = false`.
4. **`apps/server/src/lib/api-ctx-cookie.test.ts`:** bổ sung test `sid` round-trip và tương thích ngược với cookie thiếu `sid`.
5. **`apps/lms/src/worker.test.ts`:** bổ sung assertion `/admin/feedback` và `/admin/feedback/form-123` trả `200 ADMIN_SHELL`.

### 6.4. Tầng 4 — Frontend Unit & Component Tests
- **`apps/admin/src/components/layout/admin-shell.test.tsx`:** xác minh mục sidebar "Khảo sát học viên" trỏ `/feedback`.
- **`apps/admin/src/components/feedback/*.test.tsx`:** test Form Builder (4 loại câu hỏi, validate options, đảo thứ tự), Rule Editor, Manual Trigger Dialog (chọn lớp/học viên, hiển thị kết quả created/skipped), Summary & Responses panel.
- **`apps/student/src/components/feedback/student-feedback-popup.test.tsx`:** test render đủ 4 loại câu hỏi, validate lỗi câu bắt buộc, hàng đợi tuần tự `1 / N`, **"Để sau"** (snooze `scope = 'session'` + `sessionStorage`), **"Bỏ qua"** ẩn khi `allowSkip = false`, suppress trên `/onboarding`, `/placement-test`, `/learn/quizzes/*`, và nhường `PlacementPromptModal`.

### 6.5. Tầng 5 — E2E Spec (`apps/e2e/specs/student-feedback-form.spec.ts`)
- Lệnh chạy độc lập:
  ```bash
  E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 \
    pnpm --filter e2e e2e student-feedback-form.spec.ts
  ```
- Kịch bản trọng tâm:
  1. Admin đăng nhập `/admin/feedback`, soạn form có đủ 4 câu (`single_choice`, `multiple_choice`, `rating` 1–5, `textarea`), chuyển `active`, tạo auto-rule kết thúc buổi `3` cho lớp vừa tạo.
  2. Giáo viên điểm danh buổi 1, 2 (`present`), 1 buổi `excused_shift` (xác nhận chưa bật popup ở học viên), rồi điểm danh buổi 3 (`present`).
  3. Học viên đăng nhập `/student/` thấy popup tự động xuất hiện → bấm **"Để sau"** → `F5` kiểm tra popup vẫn ẩn trong cùng phiên → **đăng xuất và đăng nhập lại** → xác nhận popup **hiện lại ngay** → điền đủ 4 câu và gửi.
  4. Admin mở `/admin/feedback/$formId` kiểm tra tỷ lệ lựa chọn, điểm trung bình, nội dung `textarea`; sửa câu hỏi trên form và xác nhận phản hồi lịch sử vẫn giữ nguyên nhãn cũ; thực hiện **Manual Trigger** cho cả lớp & cá nhân → học viên đăng nhập nhận popup manual và nộp thành công.
  5. Kiểm tra 3 viewport (`1440×900`, `768×1024`, `375×812`), không tràn ngang và focus trap bàn phím hợp lệ.

---

## 7. Thứ tự Triển khai Đề xuất (Implementation Waves)

1. **Wave 1 — Data & API Contracts:** `packages/db` (`lesson.ts`, `feedback.ts`, `index.ts`, migration `0139`, `_journal.json`, `0139_snapshot.json`) + `packages/api` (`feedback-contracts.ts`, re-export ở `contracts.ts`, contract unit tests).
2. **Wave 2 — Backend Server & Trigger Engine:** `apps/server` (`session.ts`, `api-ctx-cookie.ts`, `attendance-service.ts`, `kernel.ts`, `lib/feedback/trigger-engine.ts`, `routes/admin-feedback.ts`, `routes/student-feedback.ts`, gắn route tại `app.ts`, migration/readiness/route integration tests).
3. **Wave 3 — Frontend Admin & Student:** `apps/admin` (nav item `/feedback`, repo, route `/feedback` & `/feedback/$formId`, UI components + tests) + `apps/student` (repo, snooze storage, `<StudentFeedbackPopupHost />` trong `_auth/route.tsx`, modal UI + tests).
4. **Wave 4 — Gateway Regression, E2E & Quality Gates:** cập nhật `apps/lms/src/worker.test.ts`, viết & chạy `apps/e2e/specs/student-feedback-form.spec.ts`, chạy đầy đủ `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`.
