# Reconciliation — Đối chiếu & Chốt quyết định liên vai trò (`weekly-student-email-report`)

- **Feature / Nhánh:** `feat/weekly-student-email-report` (nền `origin/develop @ 683b8f80`, đã gồm PR #1325 thống kê dạng bài)
- **Worktree:** `/data/projects/teacher-os-feat-weekly-student-email-report`
- **Ngày chốt:** `2026-12-21`
- **Nguồn đối chiếu:**
  - [po-spec.md](file:///data/projects/teacher-os-feat-weekly-student-email-report/plans/261221-weekly-student-email-report/po-spec.md) (Thảo — PO)
  - [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-student-email-report/plans/261221-weekly-student-email-report/tech-spec.md) (Khoa — System Architect)
  - [ux-spec.md](file:///data/projects/teacher-os-feat-weekly-student-email-report/plans/261221-weekly-student-email-report/ux-spec.md) (Linh — UX Designer)
- **Trạng thái:** `ĐÃ CHỐT — Nguồn chân lý tối cao cho Đợt 2 (2A → 2B → 2C) & Đợt 3 (QA Gate)`

> [!IMPORTANT]
> **Nguyên tắc bảo mật PII:** Toàn bộ đặc tả, mã nguồn, migration, test fixture và E2E spec **tuyệt đối không hardcode** địa chỉ email thật của giáo viên/trung tâm. Chỉ dùng địa chỉ giả lập (`teacher@example.com`, `owner@example.com`, `@test.local`) trong tài liệu và test.

---

## Bảng 12 quyết định đã chốt (`R-01`..`R-12`)

### `R-01` — Điểm vào UI & Deep-links
- **Chốt:** **Tab thứ 2 trong `/analytics`** (theo UX Linh):
  - Tab 1 *(mặc định)*: **`Thống kê dạng bài`** tại `/analytics` (không gắn `?tab=`, giữ nguyên `<h1>` `"Thống kê dạng bài"` và 100% test/deep-link PR #1325).
  - Tab 2: **`Báo cáo email tuần`** tại `/analytics?tab=weekly-report` (`<h1>` `"Báo cáo học tập hằng tuần"`).
- **Tác động tối thiểu:** **0 thay đổi** `apps/web/src/components/layout/sidebar.tsx`, `apps/web/src/components/layout/app-shell.tsx`, `apps/web/src/routes-matcher.ts`, `apps/lms/src/routes-matcher.ts`.
- **Bảo toàn cờ cũ:** Giữ nguyên tuyệt đối `PARENT_REPORTS_ENABLED = false` và route `/reports` (báo cáo phụ huynh Zalo OA).
- **Deep-links trong email** (dựng từ `appOrigin` đã gồm prefix `/teacher`, qua `isSafeEmailUrl` + `escapeEmailHtml`):
  - Trang cấu hình & báo cáo tuần: `${appOrigin}/analytics?tab=weekly-report`
  - Hồ sơ học viên: `${appOrigin}/students/${encodeURIComponent(studentId)}`
  - Thống kê dạng bài 7 ngày: `${appOrigin}/students/${encodeURIComponent(studentId)}?tab=stats&period=7d`
  - Thống kê toàn trung tâm: `${appOrigin}/analytics?period=7d`

### `R-02` — Chế độ đóng gói email (v1)
- **Chốt:** V1 chỉ hỗ trợ **duy nhất chế độ `digest`** (1 email tổng hợp toàn bộ học viên đang học, tự chia phần `Phần k/N` khi vượt ngưỡng `80 KB` UTF-8). Không ship `by_class` hoặc `per_student` ở v1.
- **Schema DB:** Vẫn giữ cột `delivery_mode` với `CHECK (delivery_mode IN ('digest', 'by_class')) DEFAULT 'digest'` để sẵn sàng mở rộng sau mà không cần migration.
- **Contract API & UI:**
  - Contract API v1 dùng `deliveryMode: z.literal("digest").default("digest")`.
  - UI hiển thị dạng thông tin tĩnh read-only: `"1 email tổng hợp toàn bộ học viên (tự chia phần nếu > 80 KB)"`, **không** hiển thị `<Select>` 1 mục.

### `R-03` — Kỳ báo cáo tuần (`Asia/Ho_Chi_Minh`, UTC+7)
- **Chốt:** Tái sử dụng trực tiếp `vietnamDateKeyOf`, `mondayOfISO`, `addDaysISO`, `vietnamDateTimeMs`, `evaluateAssignmentDeadline` từ `packages/api/src/vietnam-date.ts`.
- `weekStartISO = mondayOfISO(vietnamDateKeyOf(now))` (Thứ 2).
- `weekEndISO = addDaysISO(weekStartISO, 5)` (Thứ 7).
- `periodStartAt = ${weekStartISO}T00:00:00.000+07:00`, `sundayStartAt = ${addDaysISO(weekStartISO, 6)}T00:00:00.000+07:00` (khoảng nửa mở `[periodStartAt, periodEndAt)`).
- Quy tắc `periodEndAt` & `isPartialWeek`:
  - **Lượt `cron` (Thứ 7):** `[periodStartAt, now)`, `isPartialWeek = false`.
  - **Lượt `preview` / `manual` vào Thứ 2–Thứ 6:** `[periodStartAt, now)`, `isPartialWeek = true` (gắn rõ nhãn `"Tạm tính đến HH:MM dd/mm (giờ VN)"`).
  - **Lượt `preview` / `manual` vào Thứ 7:** `[periodStartAt, now)`, `isPartialWeek = false`.
  - **Lượt `preview` / `manual` vào Chủ Nhật:** `[periodStartAt, sundayStartAt)` (trọn Thứ 2 `00:00` → hết Thứ 7 `23:59:59.999` của tuần vừa kết thúc), `isPartialWeek = false`.
  - **Tuần quá khứ qua `?weekStart=YYYY-MM-DD` (nếu truyền):** chuẩn hóa về Thứ 2, `[periodStartAt, sundayStartAt)`, `isPartialWeek = false`; tuần tương lai (`> currentMondayISO`) trả `400 INVALID_WEEK_RANGE`. UI v1 chỉ hiển thị tuần hiện tại.

### `R-04` — Phạm vi học viên & lớp `active`
- Chỉ gồm học viên thuộc `orgId`, `student.id NOT LIKE 'demo-student:%'`, có **≥ 1** `enrollment.status = 'active'` liên kết với `class.status = 'active'` (cùng `orgId`).
- Mỗi học viên xuất hiện **đúng 1 lần** với mảng `classes` sắp theo `localeCompare("vi")`.
- Loại lớp `paused`/`completed`, học viên `invited`/`removed`, demo attempts (`demo-attempt:%`). **Không** tạo nhóm `"Chưa xếp lớp"`.

### `R-05` — Phân nhóm 3 nhóm & Quy tắc `"Cần chú ý"` (100% Deterministic)
- Đặt hàm thuần `evaluateStudentWeeklyAttention` và `sortWeeklyReportStudents` tại `packages/api/src/weekly-student-report-contracts.ts` để server, preview API và test dùng chung 1 nguồn chân lý.
- **3 nhóm hiển thị trên Email & UI:**
  1. **`attention`** (`"Cần chú ý"`, kèm `severity: "urgent" | "watch"` để sắp ưu tiên nội bộ)
  2. **`stable`** (`"Ổn định"`)
  3. **`inactive`** (`"Chưa có hoạt động"` — khi đồng thời: `0` buổi đã diễn ra/đã điểm danh khác `holiday`/`cancelled`, `0` bài đến hạn tuần, `0` lượt nộp/tự luyện, `0` bài được chấm, `0` lượt ôn từ vựng → **KHÔNG** gắn cờ `attention`, hiển thị siêu gọn cuối email).
- **5 điều kiện kích hoạt `attention`:**
  1. `unexcused_absence` (`urgent`): `attendance.unexcusedCount >= 1`
  2. `overdue_assignments` (`urgent` nếu `>= 2`, `watch` nếu `=== 1`): `assignments.overdueUnsubmittedCount >= 1`
  3. `low_accuracy` (`urgent` nếu `errorRate >= 40%` hoặc có ≥ 1 dạng bài `urgent` theo ngưỡng PR #1325; `watch` nếu `errorRate >= 35%`): khi tổng câu tự chấm tuần `>= 5` (`MIN_RELIABLE_QUESTIONS = 5`) VÀ (`errorRate >= 35%` HOẶC có ≥ 1 dạng bài đạt mức `urgent` PR #1325: `totalQuestions >= 5 && (errorRate >= 40 || (errorRate >= 30 && incorrectCount >= 10))`).
  4. `high_absence` (`watch`): `(attendance.unexcusedCount + attendance.excusedCount + attendance.excusedShiftCount) >= 2`
  5. `frequent_late` (`watch`): `attendance.lateCount >= 2`
- **Bất biến bắt buộc:**
  - `pendingGradingCount > 0` **KHÔNG** kích hoạt `attention` (chỉ hiển thị badge thông tin `"Chờ chấm: N"`).
  - **KHÔNG** gắn cờ `attention` theo mức Band Writing/Speaking cố định.
- **Thứ tự sắp xếp xác định:**
  1. Nhóm `attention`: `urgent` trước `watch` → `reasons.length DESC` → có `unexcused_absence` trước → `overdueUnsubmittedCount DESC` → `objectiveQuiz.errorRate DESC` (null cuối) → `studentName.localeCompare(other, "vi", { sensitivity: "base" })` → `studentId ASC`.
  2. Nhóm `stable`: `studentName vi ASC` → `studentId ASC`.
  3. Nhóm `inactive`: `studentName vi ASC` → `studentId ASC`.
- **Top dạng bài hay sai (PR #1325):** tối đa **Top 3** dạng bài `incorrectCount > 0`, sort `incorrectCount DESC → errorRate DESC → totalQuestions DESC → skill ASC → label ASC`. Truy vấn batched cấp org (cấm N+1), tái sử dụng helper export từ `apps/server/src/lib/question-type-stats-service.ts`.

### `R-06` — Chuyên cần 5 trạng thái (`lesson`)
- Lọc `lesson.enrollmentId` thuộc active cohort & `lesson.date` trong `[weekStartISO, effectiveEndDateISO]` (bỏ qua `lesson.date IS NULL`).
- Loại `status IN ('cancelled', 'holiday')`.
- **Bắt buộc kiểm tra `attendance` TRƯỚC `status`** (vì trong DB `attendance = 'unexcused'` ánh xạ `status = 'completed'` để trừ buổi):
  - `attendance === 'unexcused'` → `unexcusedCount`
  - `attendance === 'late'` → `lateCount`
  - `attendance === 'excused_shift'` → `excusedShiftCount`
  - `attendance === 'excused'` hoặc `(attendance == null && status === 'absent')` → `excusedCount`
  - `attendance === 'present'` hoặc `(attendance == null && status === 'completed')` → `presentCount`
  - `status === 'upcoming'`: đã qua giờ kết thúc buổi theo giờ VN → `unmarkedCount`, chưa qua → `upcomingRemainingCount` *(cả hai KHÔNG tính là vắng và KHÔNG đưa vào mẫu số tỉ lệ chuyên cần)*.
- `attendedDenominator = presentCount + lateCount + excusedCount + excusedShiftCount + unexcusedCount`.
- `attendanceRate = attendedDenominator > 0 ? Math.round(((presentCount + lateCount) / attendedDenominator) * 100) : null`.

### `R-07` — DB Schema & Migration `0141_weekly_student_email_report.sql`
- Thuần cộng thêm, an toàn deploy-skew 3 pha. Tuyệt đối **KHÔNG** tái sử dụng `workspace_settings` (#321), `report`, `notification_record`, `teacher_notification`.
- 2 bảng mới theo [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-student-email-report/plans/261221-weekly-student-email-report/tech-spec.md):
  1. `weekly_student_report_config`: `org_id` PK, `enabled DEFAULT false`, `recipient_email` nullable, `send_hour_vn DEFAULT 18`, `send_minute_vn DEFAULT 0`, `delivery_mode DEFAULT 'digest'`, `last_manual_send_at`, `updated_by_user_id`, `created_at`, `updated_at` + CHECK constraints & index `(enabled, send_hour_vn, send_minute_vn)`.
  2. `weekly_student_report_run`: `id` PK, `org_id`, `trigger_source` (`'cron' | 'manual'`), `idempotency_key`, `week_start_iso`, `week_end_iso`, `period_start_at`, `period_end_at`, `recipient_email`, `delivery_mode`, `status` (`'running' | 'sent' | 'partial_failed' | 'failed' | 'skipped'`), `student_count`, `attention_count`, `batch_count`, `batches_sent`, `batches_json`, `summary_json`, `retry_count`, `retry_epoch`, `last_error`, `triggered_by_user_id`, `started_at`, `sent_at`, `finished_at`, `created_at`, `updated_at` + `UNIQUE(org_id, idempotency_key)` + index `(org_id, created_at, id)`, `(org_id, week_start_iso, trigger_source, status)`, `(status, updated_at)` + CHECK constraints (`batches_sent <= batch_count`, v.v.).
- Cập nhật `packages/db/src/schema/index.ts` và `packages/db/src/migrations/meta/_journal.json` (`idx: 141`).
- `/readyz` tiếp tục giữ đúng **1 bind param `json_each`** và kiểm đủ 2 bảng + 5 index + cột mới.

### `R-08` — Cron Thứ 7, Cửa sổ 30 phút & Thu hồi run kẹt
- Không thêm cron trigger mới trong `packages/infra/alchemy.run.ts` (giữ duy nhất `crons: ["*/10 * * * *"]`).
- Tách `appOrigin` ra module scope trong `apps/server/src/index.ts` và truyền vào cả `buildApp` lẫn `dispatchScheduledCron`.
- Thứ tự thực thi trong `dispatchScheduledCron`:
  1. `isDailyDeadlineReminderWindow` → `executeDailyReminder`
  2. `executeSessionLinkReminder`
  3. **`isVietnamSaturday` → `executeWeeklyStudentReport`** *(chạy trước `runZoomSync`, cô lập lỗi `try/catch` từng org và giữa các job, redact log qua `sanitizeDeliveryError`)*
  4. `executeStuckNotificationRecovery`
  5. `runZoomSync`
- Điều kiện kích hoạt: đúng **Thứ 7 giờ VN** (`weekday === 6`, dùng `Intl.DateTimeFormat` với `hourCycle: "h23"`) VÀ cửa sổ chịu trễ **30 phút** (`0 <= nowMinutesOfDayVN - scheduledMinutesOfDayVN < 30`). UI cho chọn giờ chẵn `08:00`–`22:00`, mặc định `18:00` VN (`sendMinuteVn = 0`).
- Idempotency auto-cron nguyên tử: `idempotency_key = "auto:<weekStartISO>"` + `INSERT ... ON CONFLICT DO NOTHING` → tối đa **1 lượt auto/tuần/org**.
- Thu hồi run kẹt `running > 15 phút` (`partial_failed` nếu `batches_sent > 0`, ngược lại `failed`) ở đầu `runWeeklyStudentReportCron`, và lazy trên `GET /runs` & `POST /send-now` (phạm vi `ctx.orgId`).

### `R-09` — Email Renderer (`packages/api/src/weekly-student-report-email.ts`), Chống Gmail Clip `80 KB` & Shared Preview HTML
- Table-based (`<table role="presentation">`), inline CSS, tái sử dụng `packages/api/src/email-html.ts` (`escapeEmailHtml`, `sanitizeSingleLine`, `isSafeEmailUrl`, `EMAIL_FONT_STACK`, `DEFAULT_BRAND_NAME`, `DARK_MODE_RULES`), kèm plain-text fallback đầy đủ (100% parity).
- Ngân sách chống Gmail clip: **`GMAIL_CLIP_TARGET_HTML_BYTES = 80_000`** UTF-8 bytes (`GMAIL_CLIP_HARD_CEILING_BYTES = 92_000`), không cắt giữa khối 1 học viên, nhóm `attention` luôn bắt đầu từ Phần 1, gắn `[Phần k/N]` vào subject & header khi `N > 1` (ẩn khi `N === 1`).
- Pacing Resend `sendIntervalMs = 550` (inject `0` trong test), Resend `Idempotency-Key`: `wsr:${runId}:e${retryEpoch}:p${partIndex}`, ngân sách cron `25_000ms`, lưu tiến độ `batches_json` + `batches_sent` sau từng lô (crash-safe).
- **Shared Preview HTML (1 nguồn chân lý):** `GET /api/weekly-reports/preview` mặc định không kèm chuỗi HTML thô để nhẹ payload; khi truyền `?includeHtml=1` (chỉ gọi khi user mở Modal Xem trước khung email) sẽ trả thêm mảng `emailParts: { partIndex, partTotal, subject, htmlBytes, html, text }[]` dựng từ đúng hàm server gửi đi. Khi `!canManageWeeklyReports`, **không nhúng `recipientEmail`** vào footer HTML/text.

### `R-10` — Ma trận RBAC fail-closed & Bảo mật PII
- Thêm 2 allowlist độc lập vào `packages/auth/src/role.ts`:
  - `WEEKLY_REPORT_MANAGE_ROLES = ["owner", "teacher", "admin"] as const` → `canManageWeeklyReports(role)`
  - `WEEKLY_REPORT_READ_ROLES = ["owner", "teacher", "admin", "class_teacher", "ta"] as const` → `canReadWeeklyReports(role)`
- Phân quyền endpoint dưới `kernelRoutes` (`/api/weekly-reports/*` — thừa hưởng Origin CSRF guard, `Content-Type: application/json` cho POST, `Cache-Control: private, no-store` cho GET, cô lập `ctx.orgId`):
  - `PUT /config`, `POST /send-now`, `GET /runs`, `POST /runs/:runId/retry`: **chỉ `canManageWeeklyReports`** (`403` với `class_teacher`, `ta`).
  - `GET /config`: cho `canReadWeeklyReports`; nếu `!canManageWeeklyReports` thì bắt buộc trả `canManage: false`, **`recipientEmail: null`, `fallbackEmail: null`, `effectiveRecipientEmail: null`**.
  - `GET /preview`: cho `canReadWeeklyReports`; nếu `!canManageWeeklyReports` thì không trả/nhúng email đích.
  - Cross-org `runId` trả `404`.
- Cấm override email trên `POST /send-now` (`.strict()`). DB-backed atomic CAS cooldown `60_000ms` trên `last_manual_send_at` (rollback về giá trị cũ nếu `422`/`503`; hỗ trợ inject `weeklyReportManualCooldownMs` trong `AppDeps` cho test/E2E). Mọi lỗi lưu DB & trả UI đều đi qua `sanitizeDeliveryError`.

### `R-11` — Hành vi Retry & 0 Học viên active
- **Retry (`POST /api/weekly-reports/runs/:runId/retry`):**
  - Chỉ hợp lệ với `failed` / `partial_failed` (`409 RUN_IN_PROGRESS` nếu `running`; `409 RUN_NOT_RETRYABLE` nếu `sent`/`skipped`; `429 RETRY_LIMIT_REACHED` nếu `retryCount >= 5`; `422 RUN_NOT_RETRYABLE` nếu `now - periodEndAt > 30 ngày`).
  - Đọc lại `effectiveRecipientEmail` hiện hành từ config org (tránh gửi lại vào email sai cũ).
  - Atomic CAS: tăng nguyên tử `retry_count + 1` & `retry_epoch + 1`, chỉ gửi lại các lô chưa `sent` (giữ nguyên `batch_count` và `studentIds` từng lô để bảo toàn bất biến `batches_sent <= batch_count` và không gửi trùng học viên đã gửi).
- **0 học viên active:** cron Thứ 7 ghi 1 dòng `skipped` (vẫn giữ idempotency tuần), `POST /send-now` trả `422 WEEKLY_REPORT_NO_ACTIVE_STUDENTS` và rollback `last_manual_send_at`. ≥ 1 HV active nhưng 0 hoạt động tuần: vẫn gửi bình thường với toàn bộ HV nằm ở nhóm `inactive`.
- **Sync vs Background:** `pendingBatches <= 3` (hoặc không có `runInBackground`) → await đồng bộ trả `200 OK`; `> 3` và có `runInBackground` → chạy nền trả `202 Accepted`.

### `R-12` — Quy tắc Zero PII & Lộ trình triển khai
- Tuyệt đối không hardcode email thật ở bất kỳ file nào trong repo; sau khi deploy lên staging/production, giáo viên nhập email đích mong muốn và bật công tắc ngay trên `/analytics?tab=weekly-report` (hoặc dùng runbook D1 bằng placeholder ngoài repo).
- **Lộ trình thực thi:**
  1. **Đợt 2A (Backend — Hải):** `packages/auth`, `packages/db` (+ migration `0141`), `packages/api`, `apps/server` + tests.
  2. **Đợt 2B (Frontend — Hải/Linh):** tab `/analytics?tab=weekly-report`, 4 khu vực UI, modal `<iframe sandbox="">`, responsive 3 viewport Light/Dark + tests.
  3. **Đợt 2C (E2E — Hải):** spec lẻ `apps/e2e/specs/weekly-student-email-report.spec.ts` + hook POT.
  4. **Đợt 3 (Quality Gate — Trang):** nghiệm thu độc lập & duyệt ảnh POT.
  5. **Đợt 4 (PR & Release — Đức):** đẩy nhánh, mở PR vào `develop` & review độc lập.

---

## Bảng ánh xạ `data-testid` cần chú ý khi triển khai Đợt 2B
- Dùng đúng danh mục trong [ux-spec.md](file:///data/projects/teacher-os-feat-weekly-student-email-report/plans/261221-weekly-student-email-report/ux-spec.md#L4), điều chỉnh tối thiểu khớp `R-02` & `R-10`:
  - `weekly-report-delivery-mode-info` (hiển thị tĩnh chế độ `digest` thay cho `<select>` 1 mục).
  - Ẩn toàn bộ bảng lịch sử gửi (`weekly-report-history-section`) khi `canManage === false` (khớp `R-10`: `GET /runs` chỉ cho `canManageWeeklyReports`).
  - Các `data-testid` của tab `/analytics`, config card, preview KPI/filter/thẻ học viên, modal xem trước `<iframe sandbox="">`, modal gửi ngay và lịch sử/retry giữ nguyên 100%.
