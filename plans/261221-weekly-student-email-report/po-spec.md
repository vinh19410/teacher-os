# Đặc tả Sản phẩm (PO Spec) — Báo cáo học tập hằng tuần của từng học viên gửi email giáo viên mỗi Thứ 7

- **Feature / Nhánh:** `feat/weekly-student-email-report` (nền `origin/develop @ 683b8f80`, đã gồm PR #1325 thống kê dạng bài)
- **Worktree làm việc:** `/data/projects/teacher-os-feat-weekly-student-email-report`
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-21`
- **Trạng thái:** `Đợt 1 (PO) — Ready for Reconciliation với Kiến trúc (Khoa) & UX (Linh)`
- **Đối chiếu mã nguồn thực tế:**
  - `apps/server/src/lib/scheduled.ts` (`dispatchScheduledCron`, `ZOOM_RECORDING_SYNC_CRON = "*/10 * * * *"`, `isDailyDeadlineReminderWindow`)
  - `apps/server/src/index.ts` (`appOrigin`, `studentOrigin`, `scheduled()`)
  - `apps/server/src/lib/notifications/` (`daily-deadline-reminder.ts`, `org-mail-sender.ts`, `teacher-submission-notify.ts`, `deliver.ts`, `enqueue.ts`, `requeue.ts`, `recover-stuck-queued.ts`, `emit.ts`)
  - `apps/server/src/lib/question-type-stats-service.ts` & `packages/api/src/question-type-stats-contracts.ts` (PR #1325)
  - `packages/auth/src/role.ts` & `packages/auth/src/mail/mailer.ts`
  - `packages/api/src/vietnam-date.ts`, `packages/api/src/contracts.ts` (`ATTENDANCE_STATUSES`, `lessonStatusForAttendance`, `evaluateAssignmentDeadline`), `packages/api/src/lib/ielts-band.ts` (`hasGradableTask`, `AUTO_GRADABLE_SKILLS`)
  - `packages/db/src/schema/` (`student.ts`, `class.ts`, `enrollment.ts`, `lesson.ts`, `class-assignment.ts`, `study-pack.ts`, `quiz-attempt.ts`, `vocab.ts`, `settings.ts`, `notification-record.ts`, `teacher-notification.ts`, `report.ts`)
  - `apps/web/src/routes/_auth/notifications/index.tsx`, `apps/web/src/routes/_auth/reports.tsx`, `apps/web/src/routes/_auth/analytics.tsx`, `apps/web/src/routes/_auth/students/$studentId.tsx`, `apps/web/src/components/layout/sidebar.tsx`

> [!NOTE]
> **Nguyên tắc bảo mật PII:** Tài liệu này không chứa bất kỳ địa chỉ email thật hay dữ liệu cá nhân thật nào. Toàn bộ ví dụ email đều dùng địa chỉ giả lập (`teacher@example.com`, `owner@example.com`, `recipient@example.com`); tên lớp/học viên/định danh đều là dữ liệu minh họa trung tính (`Học viên A`, `IELTS Foundation K12`, `<studentId>`, `<orgId>`).

---

## 1. Tóm tắt mục tiêu sản phẩm, bối cảnh hiện trạng & phạm vi

### 1.1. Bối cảnh & nhu cầu thực tế
Giáo viên và chủ trung tâm muốn nhận định kỳ vào mỗi cuối tuần (**Thứ 7**, giờ Việt Nam `Asia/Ho_Chi_Minh`, UTC+7) một báo cáo email tổng hợp tình hình học tập trong tuần của **từng học viên đang theo học**, giúp:
- Phát hiện ngay những học viên **cần chú ý** (vắng không phép, vắng/đi trễ nhiều, bài tập/Self Study Plan quá hạn chưa nộp, độ chính xác thấp hoặc sai nặng ở dạng bài cụ thể).
- Nắm trọn vẹn bức tranh học tập tuần (chuyên cần, bài tập, điểm/band mới có, top dạng bài hay sai, ôn từ vựng) cùng số bài đang **chờ chấm** mà không phải mở thủ công từng hồ sơ học viên.
- Mở nhanh đúng hồ sơ hoặc trang thống kê dạng bài từ email khi cần can thiệp.

### 1.2. Hiện trạng hệ thống & ràng buộc kỹ thuật
Qua rà soát thực tế worktree tại `683b8f80`:
1. **Cloudflare Cron duy nhất:** Worker chỉ đăng ký **1 cron trigger** `*/10 * * * *` trong `apps/server/src/lib/scheduled.ts` (giữ dưới giới hạn 5 cron của Cloudflare Workers Free). Các tác vụ email chạy **trước** `runRecordingSyncCron` để việc tải video Zoom không cắt ngang lượt gửi email đúng giờ.
2. **Thiếu `appOrigin` trong `scheduled()`:** `apps/server/src/index.ts` hiện truyền `studentOrigin` vào `dispatchScheduledCron`, **chưa truyền `appOrigin`** (`https://<domain>/teacher`). Cần bổ sung `appOrigin` để sinh deep-link giáo viên trong email báo cáo tuần.
3. **Không tái sử dụng bảng cũ sai ngữ nghĩa:**
   - `workspace_settings` (`packages/db/src/schema/settings.ts`) đã bị gắn cờ **TOMBSTONE (#321)** — nghiêm cấm tái sử dụng cho cấu hình mới.
   - `notification_record` (`packages/db/src/schema/notification-record.ts`) có `student_id NOT NULL`, dành riêng cho thông báo gửi **tới học viên** (email + in-app cổng học viên) — không được trộn báo cáo giáo viên cấp tổ chức vào bảng này.
   - `report` (`packages/db/src/schema/report.ts`) và `/reports` (`apps/web/src/routes/_auth/reports.tsx`) đang gắn cờ ẩn `PARENT_REPORTS_ENABLED` cho **báo cáo phụ huynh qua Zalo OA** — không dùng chung và tuyệt đối không bật cờ đó.
4. **Giới hạn hạ tầng email (`packages/auth/src/mail/mailer.ts`, `deliver.ts`):** Resend giới hạn **2 req/s** (mã nguồn đang giãn nhịp `550ms` giữa 2 email), header `Idempotency-Key` tối đa 255 ký tự (cache 24h); có hỗ trợ Hybrid Cloudflare Email (`verifiedAddresses` fallback sang Resend khi có `fallbackOnCloudflareError`).
5. **Tái sử dụng lõi thống kê PR #1325:** `apps/server/src/lib/question-type-stats-service.ts` và `packages/api/src/question-type-stats-contracts.ts` đã có sẵn logic chấm lại bất biến (`gradeQuiz`), suy luận dạng câu hỏi (`inferQuestionTypes`), chuẩn hóa alias (`canonicalizeQuestionStatType`), phân loại ưu tiên và loại trừ `shadowing` / `writing` / `speaking` / `demo-student:%`.

### 1.3. Mục tiêu sản phẩm & bảo mật PII
- Thiết kế **cấu hình theo tổ chức (per-org)**, cho phép bật/tắt chủ động, nhập/sửa email đích tùy chỉnh trên giao diện (ví dụ `teacher@example.com`), và có gợi ý/fallback từ email thành viên `teacher`/`owner` tạo sớm nhất trong tổ chức (theo cùng mẫu truy vấn `resolveOrgMailSender` trong `apps/server/src/lib/notifications/org-mail-sender.ts`).
- **Tuyệt đối không hardcode** bất kỳ email thật nào của giáo viên/trung tâm trong mã nguồn, migration, spec, test fixture hoặc log hệ thống.

### 1.4. Phạm vi v1 (In-scope) & điểm vào đề xuất
- **Đề xuất điểm vào:** Trang chuyên biệt `/weekly-reports` trong nhóm **`Giảng dạy`** trên Sidebar giáo viên (nhãn **`"Báo cáo tuần"`**), tách biệt hoàn toàn khỏi `/reports` (`PARENT_REPORTS_ENABLED`) và `/notifications` (nhật ký gửi học viên). *(Ghi chú đối chiếu vị trí nav cuối cùng với UX Linh tại Phần 7.)*
- **3 khu vực chính trên màn hình:**
  1. **Cấu hình gửi tự động mỗi Thứ 7:** công tắc bật/tắt, email đích tùy chỉnh (kèm gợi ý email fallback), khung giờ Thứ 7 giờ Việt Nam (mặc định `18:00`).
  2. **Xem trước & Gửi ngay thủ công:** xem trước đúng nội dung báo cáo tuần (read-only) và nút gửi ngay có modal xác nhận.
  3. **Lịch sử các lần gửi & Gửi lại khi lỗi:** danh sách lịch sử phân trang, chi tiết lỗi đã làm sạch, nút gửi lại khi `failed`/`partial_failed`.

---

## 2. Chiến lược đóng gói email (Packaging Strategy Decision)

### 2.1. So sánh 2 phương án đóng gói

| Tiêu chí | Phương án A: **Weekly Digest (1 email tổng hợp, auto-chunk 80 KB)** | Phương án B: **Tách riêng mỗi học viên 1 email** |
|---|---|---|
| **Trải nghiệm hộp thư giáo viên (30–100 HV)** | Rất gọn: 1 email (hoặc 2 email nếu vượt 80 KB) mỗi Thứ 7; giáo viên quét nhanh nhóm **"Cần chú ý"** ngay đầu thư mà không ngập hộp thư. | Rất nhiễu: 30–100 email đổ cùng lúc mỗi Thứ 7, khó nắm bức tranh tổng thể, dễ bỏ sót học viên cần ưu tiên. |
| **Giới hạn Gmail clipping (~102 KB HTML)** | Có rủi ro nếu gửi dồn 100+ HV trong 1 HTML (tiếng Việt UTF-8 tốn 2–3 byte/ký tự). **Khắc phục triệt để** bằng thiết kế HTML gọn (~1.0–1.5 KB UTF-8/HV) + tự động chia phần khi vượt **80 KB (81,920 bytes) UTF-8**. | Không bao giờ chạm ngưỡng ~102 KB vì mỗi email chỉ có 1 học viên. |
| **Giới hạn Resend (2 req/s, quota ngày)** | Tối ưu tuyệt đối: thường chỉ tốn **1–2 email/lần gửi**; kể cả 100 HV cũng hoàn tất trong `< 1.5 giây`, không ảnh hưởng Zoom sync phía sau trong cron `*/10 * * * *` và tiết kiệm quota ngày (gói miễn phí ~100 email/ngày). | Rủi ro cao: 100 HV × 550ms ≈ **55 giây** chạy tuần tự ngay trong Worker cron, nguy cơ timeout/ngắt trước Zoom sync, dễ ăn 429 và **đốt sạch quota ngày** chỉ trong 1 org. |
| **Lịch sử gửi, xem trước & gửi lại khi lỗi** | Đơn giản, mạch lạc: 1 lượt chạy (`run`) gồm `1..N` phần (`part`); retry chỉ cần gửi lại phần lỗi, không tạo hàng trăm dòng log. | Phức tạp: 100 bản ghi/tuần/org; lỗi giữa chừng khó kiểm soát bán phần và rất rối trên UI lịch sử. |
| **Forward riêng cho từng phụ huynh** | Không tối ưu để forward trực tiếp cả thư (có dữ liệu nhiều HV), vì mục đích thư là **báo cáo nội bộ cho giáo viên**. | Dễ forward từng thư hơn nhưng dễ nhầm thông tin nội bộ giáo viên (`"Cần chú ý"`, link `/teacher/...`) cho phụ huynh. |

### 2.2. Quyết định chốt của PO (v1)
- **Chốt chọn Phương án A — Weekly Digest** làm chế độ đóng gói **duy nhất** ở v1.
- **KHÔNG** cung cấp tùy chọn chuyển sang chế độ B ở v1 để tránh phức tạp hóa quota Resend, cron timeout, lịch sử gửi và nguy cơ lẫn thông tin nội bộ. *(Ghi chú: trường hợp cần báo cáo riêng từng học viên cho phụ huynh sẽ đi theo luồng riêng, không gộp vào email giáo viên này.)*

### 2.3. Cấu trúc 4 phần cố định của email Weekly Digest
1. **Executive Summary (đầu thư — chỉ hiển thị ở Phần 1 nếu bị chia nhiều phần):**
   - Kỳ báo cáo (vd `Thứ 2 14/12/2026 00:00 → Thứ 7 19/12/2026 18:00 (giờ VN)`).
   - KPI toàn trung tâm: Tổng học viên active, Số HV **"Cần chú ý"**, Số HV **"Ổn định"**, Số HV **"Chưa phát sinh hoạt động"**, Tổng số bài đang **"Chờ chấm"**, Tỉ lệ chuyên cần tuần, Tỉ lệ hoàn thành bài tập đến hạn trong tuần.
   - Nút liên kết nhanh tới `/analytics?period=7d` và `/weekly-reports`.
2. **Nhóm 1 — "Cần chú ý" (ưu tiên hàng đầu, luôn nằm ở Phần 1):**
   - Khối báo cáo đầy đủ của từng học viên bị gắn cờ **"Cần chú ý"**, kèm danh sách tag lý do cảnh báo ngay dưới tên học viên + 2 deep-link gọn (`Hồ sơ` và `Thống kê`).
3. **Nhóm 2 — "Ổn định / Đang tiến bộ":**
   - Khối báo cáo đầy đủ các chỉ số gọn của từng học viên không bị gắn cờ cảnh báo và có phát sinh hoạt động trong tuần.
4. **Nhóm 3 — "Chưa phát sinh hoạt động trong tuần":**
   - Danh sách **siêu gọn** (tên học viên + lớp active + link `Hồ sơ`) ở cuối thư để giữ HTML nhỏ nhưng đảm bảo không bỏ sót học viên đang theo học.

### 2.4. Cơ chế tự động chia phần chống Gmail clipping (`80 KB` UTF-8)
- Dùng layout bảng HTML + inline CSS tối giản (~1.0–1.5 KB UTF-8/học viên, không nhúng ảnh base64/SVG nặng).
- Trước khi xếp hàng gửi, đo **kích thước UTF-8 byte** (không đo `.length` ký tự JS vì tiếng Việt có dấu chiếm nhiều byte) của chuỗi HTML.
- Nếu vượt **`81,920 bytes` (80 KB)**:
  - Tự động chia danh sách khối học viên thành `N` phần liên tiếp sao cho mỗi phần **≤ 80 KB UTF-8**, giữ nguyên thứ tự ưu tiên (**Nhóm 1 "Cần chú ý" luôn nằm ở Phần 1**; nếu riêng Nhóm 1 đã vượt 80 KB thì tách theo ranh giới nguyên vẹn từng học viên, tuyệt đối không cắt ngang giữa khối 1 học viên).
  - Subject và header ghi rõ hậu tố `[Phần k/N]` (vd: `[Báo cáo tuần 14/12–19/12] 42 học viên · 6 cần chú ý [Phần 1/2]`). Khi chỉ có 1 phần thì không gắn `[Phần 1/1]`.
  - Giãn nhịp **`550ms`** giữa các phần liên tiếp để tuân thủ giới hạn 2 req/s của Resend.
- Luôn kèm nội dung `text` thuần (plain-text fallback) tương ứng cho từng phần.

---

## 3. Cấu hình tự động, kỳ báo cáo & bộ chỉ số học tập

### 3.1. Cấu hình gửi tự động mỗi Thứ 7 (per-org)
- **`enabled` (boolean):** **Mặc định `false`** cho mọi tổ chức chưa cấu hình (tránh gửi nhầm/spam trên org test, staging, hoặc chạy E2E). Trên production, giáo viên/chủ trung tâm chủ động bật trong 1 thao tác trên UI `/weekly-reports`.
- **`recipientEmail` (string | null):** email đích tùy chỉnh của tổ chức.
  - Validation: trim + lowercase, độ dài tối đa 254 ký tự, khớp định dạng email hợp lệ cơ bản, cấm `\r`, `\n`, `\0` và khoảng trắng.
  - Quy tắc xác định **`effectiveRecipientEmail`**:
    1. Nếu `recipientEmail` (sau trim) khác rỗng → dùng `recipientEmail`.
    2. Ngược lại → fallback sang email của thành viên `membership.role IN ('teacher', 'owner')` được tạo sớm nhất trong org (`ORDER BY membership.createdAt ASC LIMIT 1`, cùng chuẩn `resolveOrgMailSender`).
    3. Nếu cả hai đều rỗng → không thể bật `enabled = true` hoặc gửi thủ công (UI hiển thị lỗi rõ ràng; nếu lịch chạy tự động gặp trạng thái này do user đổi email về sau thì ghi nhận bản ghi lịch sử trạng thái `skipped` kèm lý do thiếu email đích).
  - Lưu ý hiển thị trên UI: khi ô `recipientEmail` để trống, hiển thị rõ gợi ý địa chỉ fallback (vd `Mặc định khi để trống: owner@example.com`). Không prefill cứng email thật vào seed/migration.
- **`sendTime` (`HH:00` theo `Asia/Ho_Chi_Minh`, UTC+7):**
  - **Mặc định `18:00`** (sau giờ hạn nộp Self Study Plan mặc định `17:00` trong `packages/db/src/schema/study-pack.ts`, phù hợp thói quen giáo viên rà soát tối Thứ 7).
  - Cho phép chọn **mốc giờ chẵn từ `08:00` đến `22:00`** (15 mốc, bước 1 giờ — khớp sạch với cron `*/10 * * * *`).
- **Tích hợp cron `*/10 * * * *` (`apps/server/src/lib/scheduled.ts`):**
  - Chạy trong nhánh email (**trước** `runRecordingSyncCron`), cô lập lỗi `try/catch` giữa tác vụ báo cáo tuần với các tác vụ khác và cô lập lỗi từng `orgId`.
  - **Điều kiện kích hoạt tự động:**
    - Ngày hiện tại theo `Asia/Ho_Chi_Minh` là **Thứ 7** (`dayOfWeek === 6`).
    - Giờ hiện tại nằm trong cửa sổ **`[sendHour:00, sendHour:30)`** (3 tick 10 phút liên tiếp để chịu lỗi nếu 1–2 tick bị trễ, nhưng không gửi bất ngờ lúc 22:00 nếu giáo viên mới bật công tắc muộn sau giờ hẹn).
  - **Idempotency tự động:** mỗi org có khóa duy nhất theo tuần `(orgId, triggerType = 'auto', weekStartISO)` (vd `weekly_report:auto:<orgId>:<weekStartISO>`). Tối đa **1 lượt tự động mỗi tuần cho mỗi tổ chức**, bất kể cron retry hay giáo viên đổi `sendTime` sang giờ muộn hơn sau khi đã gửi thành công trong cùng ngày Thứ 7.

### 3.2. Kỳ báo cáo mặc định (`Asia/Ho_Chi_Minh`, UTC+7)
Tái sử dụng `vietnamTodayISO` và `mondayOfISO` từ `packages/api/src/vietnam-date.ts` (không dùng UTC slice tránh lệch ngày khung `00:00–06:59` VN):
- `weekStartISO` = Thứ 2 của tuần chứa ngày hiện tại (`yyyy-mm-dd`).
- `periodStart` = `${weekStartISO}T00:00:00.000+07:00`.
- `periodEnd`:
  - **Lượt tự động Thứ 7 (`auto`):** thời điểm `now` khi cron chạy vào Thứ 7 (trong `[sendHour:00, sendHour:30)`).
  - **Xem trước (`preview`) & Gửi ngay (`manual`):**
    - Nếu thao tác vào **Thứ 2 → Thứ 7**: `[Thứ 2 00:00:00.000+07:00, now]`.
    - Nếu thao tác vào **Chủ Nhật**: `[Thứ 2 00:00:00.000+07:00, Thứ 7 23:59:59.999+07:00]` của tuần vừa kết thúc (giữ đúng phạm vi T2–T7 và hiển thị rõ khoảng thời gian trên giao diện & tiêu đề email).

### 3.3. Bộ chỉ số học tập thực tế của từng học viên (từ DB hiện có, cấm N+1)

#### a. Phạm vi học viên & Lớp đang học
- Nguồn: `student` thuộc `orgId`, loại `student.id LIKE 'demo-student:%'`.
- Điều kiện active: có ít nhất 1 `enrollment.status = 'active'` liên kết với `class.status = 'active'` (cùng `orgId`).
- Mỗi học viên xuất hiện **đúng 1 lần** trong báo cáo dù học nhiều lớp; hiển thị danh sách tên các lớp active (sắp theo `localeCompare("vi")`).

#### b. Chuyên cần tuần (`lesson`)
- Phạm vi: `lesson` thuộc các `(classId, enrollmentId)` active của học viên, có `lesson.date` trong `[weekStartISO, periodEndDateISO]`.
  - Lớp legacy `lesson.date IS NULL` được bỏ qua an toàn (không gây lỗi, không đếm sai vào kỳ tuần).
  - **Loại bỏ `status IN ('cancelled', 'holiday')`** khỏi mẫu số chuyên cần.
- Quy tắc phân loại (bám sát `packages/api/src/contracts.ts` — `lessonStatusForAttendance`):
  - **Vắng không phép (`unexcused`):** `attendance = 'unexcused'`. *(Quan trọng: trong DB, `unexcused` ánh xạ `lesson.status = 'completed'` để trừ buổi gói — **bắt buộc kiểm tra `attendance = 'unexcused'` TRƯỚC** khi suy `status = 'completed'` thành Có mặt!)*
  - **Đi trễ (`late`):** `attendance = 'late'`.
  - **Vắng có phép (`excused`):** `attendance IN ('excused', 'excused_shift')` HOẶC `(attendance IS NULL AND status = 'absent')`.
  - **Có mặt (`present`):** `attendance = 'present'` HOẶC `(attendance IS NULL AND status = 'completed')`.
  - **Chưa điểm danh (`unmarked`):** `status = 'upcoming'` có ngày nằm trong kỳ báo cáo — hiển thị riêng để nhắc giáo viên nếu `> 0`, **không** tính là vắng và **không** đưa vào mẫu số tỉ lệ chuyên cần.
- Tỉ lệ chuyên cần = `((present + late) / (present + late + excused + unexcused)) * 100` (nếu mẫu số `> 0`; làm tròn số nguyên).

#### c. Bài tập về nhà (BTVN) & Self Study Plan (`class_assignment`, `class_assignment_target`, `class_study_pack`, `quiz_attempt`, `assignment_prompt`)
- Phân loại nguồn: `class_study_pack_id IS NULL` → **BTVN**; `class_study_pack_id IS NOT NULL` → **Self Study Plan**.
- Loại trừ bài không hiệu lực (nhất quán `daily-deadline-reminder.ts`):
  - Bài có `available_at > periodEnd` (chưa mở trong kỳ báo cáo).
  - Bài thuộc `class_study_pack` có `status = 'cancelled'` khi `available_at IS NULL OR cancelled_at IS NULL OR available_at > cancelled_at`.
- Chỉ số cần hiển thị cho từng học viên (tách gọn hoặc hiển thị rõ tổng + chi tiết):
  - **Đến hạn trong tuần:** số bài có `due_at` trong `[periodStart, periodEnd]`, hoặc khi `due_at IS NULL` thì `due` trong `[weekStartISO, periodEndDateISO]`.
  - **Đã nộp (trong tập đến hạn tuần):** có `class_assignment_target.submitted_at IS NOT NULL` hoặc có `quiz_attempt.status = 'submitted'` (tách ghi chú `trễ hạn` theo `evaluateAssignmentDeadline`).
  - **Quá hạn chưa nộp (trong tập đến hạn tuần):** chưa nộp tại `periodEnd` và `evaluateAssignmentDeadline(...).isOverdue === true`.
  - **Lượt nộp / tự luyện phát sinh trong tuần:** đếm số bản ghi `quiz_attempt` có `status = 'submitted'` và `submitted_at` trong `[periodStart, periodEnd]` (gồm cả `mode = 'practice'` hoặc bài nộp sớm cho hạn tuần sau) — giúp phản ánh trung thực nỗ lực kể cả khi học viên chưa có bài đến hạn đúng tuần.
  - **Chờ chấm (`pendingGrading`):** số bài đã nộp trong kỳ báo cáo (`quiz_attempt.status = 'submitted'`, `submitted_at` trong `[periodStart, periodEnd]`) có phần cần chấm tay (`hasGradableTask` — `writing`, `speaking`, hoặc bài gộp hybrid `#574`) nhưng `quiz_attempt.graded_at IS NULL`. Hiển thị dạng badge thông tin **`Chờ chấm: N`** cho giáo viên, **không** đẩy học viên vào nhóm "Cần chú ý".
  - **Điểm / Band đã có trong tuần:**
    - *Tự chấm (`reading` / `listening` / `grammar` / `vocabulary`):* tổng `đúng/tổng câu` và tỉ lệ đúng `%` trên các lượt tự chấm đã nộp trong kỳ (loại trừ `shadowing`).
    - *Chấm tay (`writing` / `speaking` / phần viết hybrid có `graded_at` trong `[periodStart, periodEnd]`):* hiển thị Band IELTS (`gradeScale = 'ielts'` với lớp dùng thang band, vd `W: 6.5`) hoặc điểm Giao Tiếp (`gradeScale = 'communication_100'`, vd `S: 82/100`). Nếu có nhiều bài được chấm trong tuần, hiển thị tối đa 2 điểm mới nhất kèm `(+k bài)` nếu vượt.

#### d. Top dạng bài hay sai trong tuần (tái sử dụng PR #1325, cấm N+1)
- Tái sử dụng lõi chấm & phân loại từ `apps/server/src/lib/question-type-stats-service.ts` và `packages/api/src/question-type-stats-contracts.ts`: `gradeQuiz`, `inferQuestionTypes`, `canonicalizeQuestionStatType`, `questionStatTypeLabel`, `classifyQuestionTypePriority`, `classifyErrorPattern`, và giữ nguyên bộ lọc loại trừ (`shadowing`, `writing`, `speaking`, `demo-student:%`, `demo-attempt:%`, JSON lỗi).
- **Quy tắc hiệu năng bắt buộc:** **Truy vấn batched 1 lượt ở phạm vi toàn tổ chức** theo cửa sổ chính xác `[periodStart, periodEnd]` rồi gom nhóm theo `studentId` trong bộ nhớ. **Nghiêm cấm** gọi `loadQuestionTypeStats` trong vòng lặp N+1 cho từng học viên.
- Hiển thị tối đa **Top 3 dạng bài hay sai nhất** (`incorrectCount > 0`) của học viên trong tuần, sắp xếp `incorrectCount DESC → errorRate DESC → totalQuestions DESC → label ASC` (định dạng gọn: `<Nhãn dạng bài> (<incorrect>/<total>, <errorRate>%)`, đánh dấu cảnh báo nếu dạng bài đạt `urgent`).

#### e. Từ vựng (`vocab_review_log`, gọn & không N+1)
- Tổng hợp bằng **1 truy vấn batched `GROUP BY student_id`** (chunk ≤ 50 `studentId` mỗi query để an toàn dưới giới hạn 100 bind params của D1) trong `[periodStart, periodEnd]`:
  - `reviewsCount = COUNT(*)`
  - `goodCount = SUM(CASE WHEN grade = 'good' THEN 1 ELSE 0 END)`
  - `retentionRate = reviewsCount > 0 ? Math.round((goodCount / reviewsCount) * 100) : null`
- Hiển thị 1 dòng ngắn: `Từ vựng: 45 lượt ôn (nhớ 84%)` khi `reviewsCount > 0`, hoặc `Từ vựng: Chưa có lượt ôn` khi `= 0`.

### 3.4. Quy tắc gắn nhãn `"Cần chú ý"` & thứ tự sắp xếp (tất định 100%)
Một học viên bị gắn nhãn **`"Cần chú ý"`** khi thỏa **ít nhất 1** trong 5 điều kiện sau trong kỳ báo cáo tuần:

| Mã lý do | Nhãn ngắn trên email/UI | Điều kiện kích hoạt |
|---|---|---|
| `unexcused_absence` | `Vắng không phép` | `unexcusedCount >= 1` |
| `high_absence` | `Vắng ≥ 2 buổi` | `(unexcusedCount + excusedCount) >= 2` |
| `frequent_late` | `Đi trễ ≥ 2 buổi` | `lateCount >= 2` |
| `overdue_homework` | `Bài quá hạn chưa nộp` | `overdueUnsubmittedCount >= 1` |
| `weak_accuracy` | `Độ chính xác thấp / dạng bài yếu` | Trong các lượt tự chấm tuần có `totalQuestions >= 5` VÀ (`errorRate >= 35%` HOẶC có `>= 1` dạng bài đạt mức `urgent` theo ngưỡng PR #1325: `totalQuestions >= 5` và (`errorRate >= 40%` hoặc (`errorRate >= 30%` và `incorrectCount >= 10`))) |

- **Quy tắc tách biệt:** `pendingGrading > 0` **không** làm học viên bị gắn cờ `"Cần chú ý"`.
- **Thứ tự sắp xếp trong email & preview:**
  - **Nhóm 1 — "Cần chú ý":** số mã lý do cảnh báo `DESC` → có `unexcused_absence` trước → `overdueUnsubmittedCount DESC` → `errorRate DESC` (null cuối) → `studentName ASC` (`localeCompare("vi")`).
  - **Nhóm 2 — "Ổn định / Đang tiến bộ":** `studentName ASC` (`localeCompare("vi")`).
  - **Nhóm 3 — "Chưa phát sinh hoạt động trong tuần":** học viên active có **đồng thời**: `0` buổi học có ngày (khác `cancelled`/`holiday`), `0` bài đến hạn tuần, `0` lượt nộp/tự luyện trong tuần, `0` bài được chấm trong tuần, `0` lượt ôn từ vựng. Sắp theo `studentName ASC` (`localeCompare("vi")`). Nhóm này **không** bị gắn cờ `"Cần chú ý"`.

### 3.5. Deep-links an toàn trong email
Mọi URL tuyệt đối đều dựng từ `appOrigin` (`https://<domain>/teacher`), đi qua kiểm tra `isSafeLinkUrl` và `escapeHtml` (tái sử dụng `apps/server/src/lib/notifications/deliver.ts`):
- **Từng học viên (Nhóm 1 & 2):**
  - Hồ sơ: `${appOrigin}/students/${encodeURIComponent(studentId)}`
  - Thống kê dạng bài: `${appOrigin}/students/${encodeURIComponent(studentId)}?tab=stats&period=7d`
- **Từng học viên (Nhóm 3):**
  - Hồ sơ: `${appOrigin}/students/${encodeURIComponent(studentId)}`
- **Header / Footer:**
  - Thống kê toàn trung tâm: `${appOrigin}/analytics?period=7d`
  - Quản lý cấu hình & lịch sử báo cáo tuần: `${appOrigin}/weekly-reports`

---

## 4. Các luồng bổ trợ bắt buộc

### 4.1. Xem trước báo cáo tuần (Preview)
- Hoàn toàn **chỉ đọc (read-only)**: không tạo bản ghi DB, không gửi email, không ảnh hưởng idempotency hay cooldown.
- Dùng đúng hàm dựng dữ liệu & HTML với lượt gửi thật để bảo đảm khớp 100% nội dung.
- Hiển thị:
  - Kỳ báo cáo (`periodStart` → `periodEnd`, giờ VN).
  - Email đích hiệu lực *(chỉ trả về cho vai trò quản trị `owner`/`teacher`/`admin`; ẩn với `class_teacher`)*.
  - KPI tổng quan + **số phần email dự kiến** (kèm cảnh báo thông tin khi vượt 80 KB và sẽ tự chia `N` phần).
  - Danh sách học viên theo đúng 3 nhóm (`Cần chú ý`, `Ổn định`, `Chưa phát sinh hoạt động`).

### 4.2. Gửi ngay thủ công (Send Now)
- Bấm nút **`"Gửi ngay"`** mở **modal xác nhận** hiển thị rõ: email đích hiệu lực, kỳ báo cáo, số học viên active và số phần email dự kiến (nếu `> 1`).
- **Độc lập hoàn toàn idempotency với lượt tự động Thứ 7:**
  - Gắn `triggerType = 'manual'` và `runId` duy nhất cho từng lần gửi thủ công.
  - Đã gửi thủ công trước đó **không** chặn cron Thứ 7 tự động gửi.
  - Cron Thứ 7 đã gửi tự động **không** chặn giáo viên bấm gửi thủ công.
- Hoạt động **kể cả khi công tắc tự động Thứ 7 đang Tắt (`enabled = false`)**, miễn org có `effectiveRecipientEmail` hợp lệ và có ≥ 1 học viên active.
- **Chống bấm trùng (double-click / race):** áp dụng **cooldown 60 giây/org** cho `triggerType = 'manual'` (trả HTTP `429` kèm số giây chờ còn lại) và khóa nút trong khi request đang xử lý.

### 4.3. Lịch sử các lần gửi & Gửi lại khi lỗi
- **Danh sách lịch sử** phân trang server-side (`20` dòng/trang, mới nhất trước), mỗi dòng hiển thị:
  - Thời điểm tạo / gửi (định dạng giờ VN `dd/mm/yyyy HH:mm`).
  - Kỳ báo cáo (vd `14/12 – 19/12/2026`).
  - Loại gửi: `Tự động Thứ 7` (`auto`) hoặc `Thủ công` (`manual`).
  - Email đích (**snapshot** tại thời điểm gửi thực tế).
  - Số học viên active & số học viên `Cần chú ý`.
  - Tiến độ phần email: `sentParts / totalParts` (vd `2/2` hoặc `1/2`).
  - Trạng thái: `queued` (`Đang chờ`) · `sent` (`Đã gửi`) · `partial_failed` (`Lỗi một phần`) · `failed` (`Lỗi gửi`) · `skipped` (`Bỏ qua`).
  - Thông báo lỗi đã làm sạch qua `sanitizeDeliveryError` (che Bearer token, Resend API key `re_*`, tham số SQL `params: ...`, cắt ≤ 500 ký tự).
- **Hành động Gửi lại (`Retry`):**
  - Chỉ hiển thị và cho phép trên lượt gửi ở trạng thái **`failed`** hoặc **`partial_failed`**.
  - **Với `partial_failed`:** chỉ gửi lại **các phần bị lỗi**, tuyệt đối không gửi trùng các phần đã `sent`.
  - **Với `Idempotency-Key` Resend:** tăng nguyên tử `resendEpoch + 1` để sinh khóa mới (tránh dính cache `409` 24 giờ của Resend khi giáo viên sửa email đích hoặc gửi lại sau lỗi, theo đúng mẫu `#904` trong `deliver.ts`).
  - **Cập nhật email đích:** đọc lại `effectiveRecipientEmail` **hiện hành** từ cấu hình org để hỗ trợ kịch bản giáo viên phát hiện gõ sai email → sửa cấu hình → bấm `Gửi lại`.
  - **Chống race condition (CAS):** cập nhật có điều kiện `status IN ('failed', 'partial_failed')` → `queued`; nếu đã có request khác chuyển trạng thái hoặc bản ghi đã `sent`, trả HTTP **`409 Conflict`**.
  - **Tự phục hồi bản ghi kẹt `queued`:** áp dụng cùng ngưỡng với `recover-stuck-queued.ts` (`> 15 phút` tự thử gửi lại trong cửa sổ `2 giờ`, quá `2 giờ` chuyển `failed` để giáo viên bấm `Gửi lại` thủ công).

### 4.4. Xử lý 0 học viên active & 0 hoạt động trong tuần
- **0 học viên active (`enrollment.status = 'active'` trong `class.status = 'active'`):**
  - Cron Thứ 7 **không gửi email rỗng**; vẫn ghi 1 dòng lịch sử trạng thái **`skipped`** kèm lý do `"Không có học viên đang theo học"` (và vẫn giữ khóa idempotency cho tuần đó để các tick sau không lặp).
  - Preview hiển thị trạng thái rỗng giải thích rõ và **vô hiệu hóa** nút `Gửi ngay`.
  - Gọi trực tiếp API `send-now` trả HTTP **`422`** với mã lỗi nghiệp vụ rõ ràng (không gọi mailer).
- **≥ 1 học viên active nhưng toàn bộ trung tâm không phát sinh hoạt động trong tuần:**
  - Vẫn gửi email bình thường để xác nhận hệ thống hoạt động đều đặn mỗi cuối tuần: Executive Summary ghi rõ `0 hoạt động trong tuần`, toàn bộ học viên active nằm gọn ở Nhóm 3 (`Chưa phát sinh hoạt động trong tuần`).

---

## 5. User Stories, Acceptance Criteria, Done-means, Edge Cases & Out-of-scope

### 5.1. User Stories
- **US-01 (Cấu hình tự động):** Là chủ trung tâm/giáo viên, tôi muốn bật/tắt việc gửi báo cáo tuần tự động mỗi Thứ 7, chọn khung giờ Việt Nam phù hợp và đặt email đích tùy chỉnh (có fallback email chủ/giáo viên org) để báo cáo đi đúng hộp thư tôi theo dõi hằng tuần.
- **US-02 (Báo cáo tổng hợp ưu tiên):** Là giáo viên, tôi muốn nhận 1 email Weekly Digest mỗi Thứ 7 đưa nhóm học viên **"Cần chú ý"** lên đầu, kèm số liệu chuyên cần, bài tập, Self Study Plan, điểm/band, top dạng bài hay sai và từ vựng để biết ngay cần hỗ trợ ai trước.
- **US-03 (Chống cắt email & bền vững Resend):** Là giáo viên của trung tâm có 30–100 học viên, tôi muốn email không bị Gmail cắt cụt nội dung và không bị Resend chặn tốc độ hay cạn quota ngày.
- **US-04 (Deep-link tức thì):** Là giáo viên, tôi muốn bấm trực tiếp từ email vào hồ sơ hoặc tab thống kê dạng bài của từng học viên (và trang thống kê toàn trung tâm) để xử lý ngay không phải tìm kiếm lại.
- **US-05 (Xem trước trước khi gửi):** Là giáo viên/giáo viên đứng lớp, tôi muốn xem trước chính xác báo cáo tuần trên web (read-only) mà không gửi email thật.
- **US-06 (Gửi ngay thủ công):** Là chủ trung tâm/giáo viên, tôi muốn bấm gửi ngay khi cần (dù Thứ 7 đã gửi tự động hoặc đang tắt tự động) mà không ảnh hưởng lịch Thứ 7.
- **US-07 (Lịch sử & gửi lại khi lỗi):** Là chủ trung tâm/giáo viên, tôi muốn xem lịch sử các lần gửi, biết nguyên nhân nếu lỗi (hoặc lỗi một phần), sửa email đích nếu nhập sai và bấm gửi lại chỉ phần lỗi.
- **US-08 (Phân quyền & bảo mật PII):** Là quản trị trung tâm, tôi muốn không có email thật nào bị hardcode, dữ liệu cô lập theo từng tổ chức (`orgId`), `class_teacher` không nhìn thấy email đích hoặc thao tác gửi, `ta` và `student` bị chặn hoàn toàn.

### 5.2. Acceptance Criteria (`AC-01`..`AC-20`, chuẩn EARS)

- **`AC-01` (Mặc định tắt & cách ly cấu hình — `US-01`):** Khi một tổ chức chưa từng cấu hình báo cáo tuần (bao gồm org mới, org test/E2E), hệ thống phải giữ `enabled = false` và không gửi bất kỳ email tự động nào; cấu hình phải lưu ở bảng riêng mới, không tái sử dụng `workspace_settings`, `notification_record` hoặc `report`.
- **`AC-02` (Email đích tùy chỉnh, fallback & không PII — `US-01`, `US-08`):** Hệ thống phải không hardcode địa chỉ email thật nào trong code, migration hay test; khi `recipientEmail` trống, hệ thống phải fallback sang email của thành viên `teacher`/`owner` tạo sớm nhất trong org (theo quy tắc `resolveOrgMailSender`); khi cả hai đều trống, hệ thống phải từ chối bật tự động hoặc gửi thủ công kèm thông báo validation rõ ràng.
- **`AC-03` (Validation email đích — `US-01`, `US-08`):** Khi người dùng lưu `recipientEmail` khác rỗng, hệ thống phải trim, lowercase, kiểm tra định dạng email hợp lệ (tối đa 254 ký tự) và từ chối mọi giá trị chứa `\r`, `\n`, `\0` hoặc khoảng trắng.
- **`AC-04` (Khung giờ Thứ 7 giờ Việt Nam — `US-01`):** Hệ thống phải mặc định `sendTime = "18:00"` theo `Asia/Ho_Chi_Minh` (UTC+7) và cho phép chọn mốc giờ chẵn từ `08:00` đến `22:00`; cron `*/10 * * * *` chỉ được kích hoạt tự động khi đúng **Thứ 7 giờ VN** và nằm trong cửa sổ `[sendHour:00, sendHour:30)`.
- **`AC-05` (Thứ tự chạy cron & cô lập lỗi — `US-01`, `US-03`):** Trong `apps/server/src/lib/scheduled.ts`, tác vụ gửi báo cáo tuần phải chạy **trước** `runRecordingSyncCron`, sử dụng `appOrigin` cho deep-link giáo viên, và cô lập lỗi `try/catch` giữa từng org cũng như với 3 tác vụ còn lại trong cron.
- **`AC-06` (Idempotency lượt tự động theo tuần — `US-01`):** Trong cùng 1 tổ chức và cùng tuần (`weekStartISO`), hệ thống phải đảm bảo tối đa **1 lượt gửi tự động (`triggerType = 'auto'`)** được tạo, kể cả khi cron retry trong cửa sổ 30 phút hoặc giáo viên thay đổi `sendTime` sang giờ muộn hơn sau khi đã gửi trong cùng ngày Thứ 7.
- **`AC-07` (Kỳ báo cáo mặc định T2–T7 — `US-02`):** Hệ thống phải tính kỳ báo cáo theo `Asia/Ho_Chi_Minh` bắt đầu từ Thứ 2 `00:00:00+07:00`; với lượt `auto` Thứ 7 kết thúc tại thời điểm gửi; với `preview`/`manual` bấm vào Thứ 2–Thứ 7 kết thúc tại `now`, và nếu bấm vào Chủ Nhật kết thúc tại Thứ 7 `23:59:59.999+07:00` của tuần vừa kết thúc.
- **`AC-08` (Đóng gói Weekly Digest 4 phần — `US-02`):** Khi gửi báo cáo tuần, hệ thống phải đóng gói theo chế độ duy nhất **Weekly Digest** (không cung cấp tùy chọn tách 1 email/HV ở v1) gồm 4 phần theo đúng thứ tự: (1) Executive Summary, (2) Nhóm 1 `"Cần chú ý"`, (3) Nhóm 2 `"Ổn định / Đang tiến bộ"`, (4) Nhóm 3 `"Chưa phát sinh hoạt động trong tuần"` (hiển thị siêu gọn).
- **`AC-09` (Tự chia phần 80 KB UTF-8 & giãn nhịp Resend — `US-03`):** Trước khi gửi, nếu dung lượng UTF-8 byte của HTML vượt `81,920 bytes` (`80 KB`), hệ thống phải tự động chia thành `N` phần nguyên vẹn theo từng học viên (không cắt giữa khối 1 HV), gắn `[Phần k/N]` vào subject & header, giữ Nhóm 1 ở Phần 1, luôn kèm plain-text fallback, và giãn nhịp tối thiểu `550ms` giữa các phần.
- **`AC-10` (Phạm vi học viên active & loại demo — `US-02`):** Hệ thống phải chỉ tổng hợp học viên thuộc `orgId`, loại `demo-student:%`, có ít nhất 1 `enrollment.status = 'active'` gắn với `class.status = 'active'`; mỗi học viên chỉ xuất hiện đúng 1 lần kèm danh sách các lớp active.
- **`AC-11` (Chuyên cần 5 trạng thái — `US-02`):** Khi tính chuyên cần trong kỳ báo cáo từ `lesson` có `lesson.date` trong tuần, hệ thống phải loại `status IN ('cancelled', 'holiday')`, kiểm tra `attendance = 'unexcused'` **trước** khi ánh xạ `status = 'completed'` sang Có mặt, tách riêng `đi trễ`, `vắng có phép` (`excused` / `excused_shift` / legacy `absent`), và không tính `status = 'upcoming'` là buổi vắng.
- **`AC-12` (Bài tập, Self Study Plan, Chờ chấm & Điểm/Band — `US-02`):** Hệ thống phải phân tách BTVN và Self Study Plan (loại bài chưa mở và bài thuộc study pack đã hủy theo đúng rule `daily-deadline-reminder.ts`), tính đúng đến hạn tuần / đã nộp / quá hạn chưa nộp (`evaluateAssignmentDeadline`), đếm lượt nộp & tự luyện phát sinh trong tuần, hiển thị badge thông tin `Chờ chấm` (`hasGradableTask` và `graded_at IS NULL`) mà không gắn cờ cảnh báo HV, và hiển thị đúng điểm tự chấm / Band IELTS / điểm Giao Tiếp đã có trong tuần.
- **`AC-13` (Top 3 dạng bài hay sai batched từ PR #1325 — `US-02`):** Khi tính top dạng bài hay sai trong tuần, hệ thống phải tái sử dụng logic chấm/chuẩn hóa của PR #1325 (`gradeQuiz`, `inferQuestionTypes`, `canonicalizeQuestionStatType`, loại `shadowing`/`writing`/`speaking`/demo) bằng **truy vấn batched cấp org (không N+1 theo từng học viên)** và hiển thị tối đa Top 3 dạng bài có `incorrectCount > 0` sắp xếp `incorrectCount DESC → errorRate DESC → totalQuestions DESC → label ASC`.
- **`AC-14` (Từ vựng gọn & batched — `US-02`):** Khi có dữ liệu `vocab_review_log` trong kỳ báo cáo, hệ thống phải tổng hợp bằng truy vấn batched `GROUP BY student_id` (chunk ≤ 50 ID an toàn với D1) và hiển thị gọn số lượt ôn kèm `% nhớ` (`good / total`).
- **`AC-15` (Quy tắc gắn nhãn "Cần chú ý" tất định — `US-02`):** Hệ thống phải gắn nhãn `"Cần chú ý"` kèm danh sách lý do cụ thể khi thỏa ≥ 1 trong 5 điều kiện (`unexcused >= 1`, tổng vắng `>= 2`, `late >= 2`, `overdueUnsubmitted >= 1`, hoặc tự chấm tuần `>= 5` câu với `errorRate >= 35%` / có dạng bài `urgent` theo ngưỡng PR #1325); `pendingGrading > 0` không được kích hoạt cờ `"Cần chú ý"`.
- **`AC-16` (Deep-links an toàn — `US-04`):** Mọi liên kết trong email phải sử dụng `appOrigin` đã cấu hình, kiểm tra qua `isSafeLinkUrl` và `escapeHtml`, trỏ đúng tới `/students/:id`, `/students/:id?tab=stats&period=7d`, `/analytics?period=7d` và `/weekly-reports`.
- **`AC-17` (Xem trước read-only — `US-05`):** Khi gọi xem trước báo cáo tuần, hệ thống phải không ghi DB và không gửi email, hiển thị đúng số liệu/nhóm/số phần email dự kiến khớp 100% logic email thật; riêng `class_teacher` không được nhận trường email đích trong payload.
- **`AC-18` (Gửi ngay độc lập idempotency & cooldown 60s — `US-06`):** Khi bấm `"Gửi ngay"` và xác nhận trong modal, hệ thống phải gửi với `triggerType = 'manual'` độc lập idempotency với lượt `auto` Thứ 7 (kể cả khi `enabled = false`), áp dụng cooldown 60 giây/org (trả HTTP `429` nếu gọi lặp trong cooldown).
- **`AC-19` (Lịch sử, Gửi lại `resendEpoch + 1`, CAS `409` & sanitize lỗi — `US-07`):** Màn hình lịch sử phải phân trang server-side (20 dòng/trang), hiển thị lỗi đã làm sạch qua `sanitizeDeliveryError`, và chỉ cho phép gửi lại bản ghi `failed` hoặc `partial_failed`; khi gửi lại phải chỉ gửi phần lỗi (với `partial_failed`), tăng `resendEpoch + 1`, đọc email đích hiện hành từ cấu hình org, và trả `409` nếu bản ghi đã đổi trạng thái qua CAS.
- **`AC-20` (0 HV active, 0 hoạt động & RBAC cô lập org — `US-06`, `US-08`):** Nếu org có 0 học viên active, cron phải bỏ qua (ghi lịch sử `skipped`) và API `send-now` phải trả `422`; nếu ≥ 1 HV active nhưng 0 hoạt động tuần, email vẫn gửi với Nhóm 3; toàn bộ API phải áp dụng fail-closed RBAC theo Phần 6 và cô lập tuyệt đối theo `ctx.orgId` (bản ghi org khác trả `404`).

### 5.3. Done-means (Điều kiện hoàn thành toàn tính năng)
- Toàn bộ `AC-01`..`AC-20` được hiện thực hóa và có bài test tự động xanh (unit test cho aggregation/chunking/cờ "Cần chú ý"/window VN, integration test server cho RBAC/CAS/idempotency/cooldown/0 HV/retry, test component UI & E2E luồng cấu hình → preview → send-now → lịch sử → retry).
- Kiểm tra quét mã nguồn & fixture không chứa bất kỳ email thật nào của giáo viên/trung tâm.
- Không phá vỡ cờ `PARENT_REPORTS_ENABLED` của `/reports`, không sửa `notification_record` hay `workspace_settings`, không làm suy giảm tốc độ các job cron hiện có.
- `appOrigin` được truyền đầy đủ vào `dispatchScheduledCron` trên Worker runtime và deep-link mở đúng route trên production.

### 5.4. Bảng Edge Cases bắt buộc xử lý

| # | Tình huống biên | Hành vi bắt buộc |
|---|---|---|
| 1 | Giáo viên đổi `sendTime` từ `18:00` sang `20:00` sau khi Thứ 7 tuần đó đã gửi tự động lúc `18:00` | Không gửi lại tự động (đã tồn tại bản ghi `auto` cho `weekStartISO`). |
| 2 | Giáo viên bật `enabled = true` lúc `20:30` tối Thứ 7 trong khi `sendTime = "18:00"` | Đã qua cửa sổ `[18:00, 18:30)` nên không gửi bất ngờ; bắt đầu tự động từ Thứ 7 tuần kế tiếp (có thể bấm `"Gửi ngay"` nếu muốn gửi luôn). |
| 3 | Cron Cloudflare bị trễ 10–20 phút (vd bỏ lỡ `18:00`, chạy lúc `18:20`) | Vẫn nằm trong cửa sổ `[18:00, 18:30)` → vẫn kích hoạt bình thường; nếu `18:00` đã chạy thành công thì idempotency chặn trùng. |
| 4 | Org có 100+ học viên làm HTML vượt `80 KB` UTF-8 | Tự chia thành `N` phần nguyên vẹn theo từng học viên, `[Phần k/N]`, Nhóm 1 ở Phần 1, giãn nhịp `550ms` giữa các phần. |
| 5 | Resend trả `429`/`5xx` ở Phần 2/2 trong khi Phần 1/2 đã gửi thành công | Lưu trạng thái **`partial_failed`** (`1/2 sent`); khi bấm `Gửi lại` chỉ gửi lại Phần 2/2 với `resendEpoch + 1`, không gửi trùng Phần 1/2. |
| 6 | Giáo viên gõ nhầm email đích → gửi lỗi → sửa lại email trong cấu hình → bấm `Gửi lại` | Lượt gửi lại đọc `effectiveRecipientEmail` mới nhất (không dùng email sai cũ) và dùng `Idempotency-Key` mới (`resendEpoch + 1`) để tránh cache `409` của Resend; cập nhật snapshot email đích của lần retry hoặc hiển thị rõ email mới đã gửi. |
| 7 | Hai tab hoặc 2 quản trị viên bấm `"Gửi ngay"` cùng giây | Chỉ 1 request đầu được tạo run và đưa vào hàng đợi; request sau bị chặn bởi cooldown 60s (`429`) hoặc CAS. |
| 8 | Học viên đăng ký đồng thời 2 lớp `active` | Xuất hiện **đúng 1 lần** trong email, hiển thị tên cả 2 lớp; số liệu chuyên cần/bài tập gom đủ từ 2 lớp, bài tự luyện `practice` chỉ tính **1 lần**. |
| 9 | Lớp đã chuyển `paused` hoặc `completed` nhưng bản ghi `enrollment` vẫn là `active` | Loại khỏi báo cáo v1 vì điều kiện lọc bắt buộc cả `class.status = 'active'` lẫn `enrollment.status = 'active'`. *(Xác nhận thêm với Khoa ở Phần 7 nếu cần ngoại lệ lớp vừa hoàn thành trong tuần.)* |
| 10 | Buổi học của lớp legacy có `lesson.date IS NULL` | Bỏ qua an toàn khi tính chuyên cần tuần; không ném lỗi và không tính nhầm sang tuần này. |
| 11 | Bài tập legacy có `due_at IS NULL` (chỉ có chuỗi `due`) | Lọc theo `due` trong `[weekStartISO, periodEndDateISO]` và đánh giá quá hạn qua `evaluateAssignmentDeadline`. |
| 12 | Buổi học `holiday` / `cancelled` hoặc `attendance = 'unexcused'` | Loại `holiday`/`cancelled` khỏi mẫu số; kiểm tra `unexcused` **trước** `status = 'completed'` để không tính nhầm thành Có mặt. |
| 13 | Lượt nộp `shadowing`, `writing`/`speaking` thuần, bài gộp hybrid `#574`, hoặc đề `practice` đã xóa (`testId IS NULL`) | Loại `shadowing` và bài tự luận thuần khỏi top dạng bài; bài hybrid `#574` lấy phần câu hỏi tự chấm cho dạng bài và phần viết cho chờ chấm/band; đề đã xóa vẫn chấm từ snapshot nếu còn xác định được hoặc bỏ qua an toàn khi corrupt/ambiguity (đúng PR #1325). |
| 14 | Thiếu `MAILER` (`undefined` hoặc lỗi cấu hình env) hoặc thiếu email đích lúc cron chạy | Không làm crash các job cron khác; ghi log đã sanitize (không lộ PII/token); thiếu email đích → ghi `skipped`, thiếu mailer → giữ `queued` / chuyển `failed` sau cửa sổ phục hồi. |
| 15 | Truy cập chéo tổ chức (`cross-org`) bằng ID run của org khác | Mọi truy vấn luôn lọc `ctx.orgId`; trả HTTP `404` và không lộ thông tin tồn tại. |

### 5.5. Out-of-scope (ngoài phạm vi v1)
- Chế độ **B** (tách riêng mỗi học viên 1 email).
- Nhập nhiều email nhận, CC/BCC, hoặc phân phối báo cáo riêng từng lớp tới email cá nhân của từng `class_teacher`.
- Báo cáo phụ huynh qua Zalo OA (màn `/reports` và cờ `PARENT_REPORTS_ENABLED` giữ nguyên).
- Xuất file PDF/CSV đính kèm trong email.
- Tóm tắt/nhận xét sinh bằng AI/LLM.
- Tùy biến ngày gửi khác Thứ 7 hoặc bật/tắt từng cột chỉ số trên UI.
- Bộ chọn quay ngược xem lại báo cáo của các tuần lịch sử quá khứ trước tuần hiện tại.

---

## 6. Ma trận RBAC chi tiết theo `packages/auth/src/role.ts`

Đề xuất bổ sung **2 helper allowlist độc lập, fail-closed** trong `packages/auth/src/role.ts` (không dùng chung `canReadAnalytics` hay `canPublishGrade` để thay đổi quyền học thuật/chấm bài không làm trôi quyền gửi email):
- `WEEKLY_REPORT_MANAGE_ROLES = ["owner", "teacher", "admin"] as const` → `canManageWeeklyReport(role)`
- `WEEKLY_REPORT_PREVIEW_ROLES = ["owner", "teacher", "admin", "class_teacher"] as const` → `canViewWeeklyReportPreview(role)`

| Hành động / API | `owner` | `teacher` | `admin` *(org)* | `class_teacher` | `ta` | `student` | Chưa đăng nhập / Role lạ |
|---|---|---|---|---|---|---|---|
| Thấy mục `"Báo cáo tuần"` trên Sidebar & mở route | Có | Có | Có | Chỉ xem Preview *(đối chiếu UX)* | Không | Không *(redirect `/student`)* | Không *(redirect `/login`)* |
| Xem cấu hình (`GET settings`) | ✅ `200` | ✅ `200` | ✅ `200` | ❌ `403` | ❌ `403` | ❌ `403` | ❌ `401` / `403` |
| Sửa cấu hình: bật/tắt, email đích, giờ gửi (`PUT/PATCH settings`) | ✅ `200` | ✅ `200` | ✅ `200` | ❌ `403` | ❌ `403` | ❌ `403` | ❌ `401` / `403` |
| Xem trước báo cáo học thuật tuần (`GET preview`) | ✅ `200` | ✅ `200` | ✅ `200` | ✅ `200` *(chỉ học thuật)* | ❌ `403` | ❌ `403` | ❌ `401` / `403` |
| Nhìn thấy email đích nhận báo cáo (trong response/UI) | ✅ Có | ✅ Có | ✅ Có | ❌ **Ẩn (`null`)** | ❌ Không | ❌ Không | ❌ Không |
| Gửi ngay thủ công (`POST send-now`) | ✅ `200/202` | ✅ `200/202` | ✅ `200/202` | ❌ `403` | ❌ `403` | ❌ `403` | ❌ `401` / `403` |
| Xem lịch sử các lần gửi (`GET runs`) | ✅ `200` | ✅ `200` | ✅ `200` | ❌ `403` | ❌ `403` | ❌ `403` | ❌ `401` / `403` |
| Gửi lại khi lỗi (`POST runs/:id/retry`) | ✅ `200/202` | ✅ `200/202` | ✅ `200/202` | ❌ `403` | ❌ `403` | ❌ `403` | ❌ `401` / `403` |

> [!IMPORTANT]
> **Lưu ý nhất quán `role` trong repo:** Trong `packages/auth/src/role.ts`, `membership.role` có 5 vai trò org (`owner`, `teacher`, `admin`, `class_teacher`, `ta`) còn `user.role` là `AppRole` (`teacher`, `student`, `admin`). Các endpoint phải mount dưới `kernelRoutes` (kiểm tra `Origin` + role gate `teacher` chặn `student`) và gọi trực tiếp helper fail-closed `canManageWeeklyReport(ctx.role)` / `canViewWeeklyReportPreview(ctx.role)` trên `membership.role` (tất cả đều lọc `ctx.orgId`, truy cập bản ghi org khác trả `404`). Với `class_teacher`, payload `GET preview` bắt buộc trả `recipientEmail: null` để tránh lộ địa chỉ email của chủ trung tâm/giáo viên khác.

---

## 7. Checklist đối chiếu với Kiến trúc (Khoa) & UX (Linh) ở bước Reconciliation

### 7.1. Checklist kỹ thuật đối chiếu với Kiến trúc (Khoa)
- [ ] **K-01 (Schema DB mới):** Chốt cấu trúc bảng cấu hình per-org (vd `weekly_report_setting`) và bảng lịch sử lần gửi + phần email (vd `weekly_report_run`, `weekly_report_part` hoặc cột JSON/con tách riêng), bảo đảm unique index `(org_id, trigger_type, week_start_iso)` cho `auto`, tuyệt đối không đụng `workspace_settings` (#321), `notification_record` và `report`.
- [ ] **K-02 (Bổ sung `appOrigin` cho cron):** Truyền `appOrigin` vào `ScheduledDispatchDeps` và `dispatchScheduledCron(...)` trong `apps/server/src/index.ts` để deep-link giáo viên hoạt động đúng trên mọi môi trường (local/staging/prod).
- [ ] **K-03 (Tái sử dụng PR #1325 batched, tránh N+1 & giới hạn scan):** Tách/mở rộng helper trong `question-type-stats-service.ts` nhận khoảng `[fromDate, toDate]` và trả gom nhóm theo `studentId` trong 1 lượt quét org; chốt giới hạn an toàn khi org có `> 500` lượt nộp/tuần (hiện `MAX_ATTEMPTS_SCAN = 500`) và chunking `≤ 50` ID cho D1.
- [ ] **K-04 (Auto-chunk `80 KB` UTF-8 & Retry từng phần lỗi):** Thống nhất cách đo UTF-8 (`TextEncoder().encode(html).byteLength`), lưu snapshot từng phần để `partial_failed` chỉ gửi lại phần lỗi, tăng `resendEpoch + 1`, CAS chống race, và quyết định hiển thị snapshot email đích khi retry sang email mới đã sửa.
- [ ] **K-05 (Cửa sổ cron Thứ 7 & phục hồi `queued` kẹt):** Xác nhận cửa sổ `[sendHour:00, sendHour:30)` trên `*/10 * * * *`, ngân sách thời gian chạy trước `runRecordingSyncCron`, và có tích hợp phục hồi bản ghi báo cáo tuần kẹt `queued > 15 phút` chung nhịp `runStuckNotificationRecoveryCron` hay tách hàm riêng.
- [ ] **K-06 (Tương tác với `createHybridMailer`):** Kiểm tra khi email đích là địa chỉ tùy chỉnh bất kỳ ngoài `verifiedAddresses` của Cloudflare Email Routing thì có tự đi qua Resend ổn định không và xử lý lỗi thiếu `RESEND_API_KEY` thế nào.
- [ ] **K-07 (Trường hợp lớp vừa `completed` trong tuần):** Xác nhận giữ quy tắc cứng `class.status = 'active'` AND `enrollment.status = 'active'` ở v1 hay có cần đưa thêm lớp vừa chuyển `completed` ngay trong `[periodStart, periodEnd]`.
- [ ] **K-08 (PII trong logs & telemetry):** Đảm bảo không log raw email đích, tên học viên hay nội dung HTML vào `console.info` / `console.error`; mọi thông báo lỗi lưu DB và trả API đều qua `sanitizeDeliveryError`.

### 7.2. Checklist trải nghiệm đối chiếu với UX (Linh)
- [ ] **U-01 (Vị trí điều hướng):** Chốt route riêng `/weekly-reports` trong nhóm **`Giảng dạy`** (nhãn `"Báo cáo tuần"`, đề xuất PO) hay đặt dạng tab trong `/notifications` / `/analytics` (nhất quyết tách rời `/reports` của Zalo OA).
- [ ] **U-02 (Trải nghiệm của `class_teacher`):** Chốt giữa (a) giữ quyền xem trước học thuật chỉ đọc cho `class_teacher` (ẩn cấu hình, lịch sử, nút gửi ngay và email đích) vs (b) ẩn hẳn mục menu để giao diện tối giản nhất (chỉ mở cho `owner`/`teacher`/`admin`).
- [ ] **U-03 (Mẫu Email HTML responsive & siêu nhẹ):** Thiết kế template tương thích Gmail Desktop/Mobile, Apple Mail, Outlook với ngân sách ~1.0–1.5 KB UTF-8/học viên, phân cấp thị giác rõ cho badge lý do `"Cần chú ý"`, badge thông tin `"Chờ chấm"` và 2 deep-link gọn.
- [ ] **U-04 (Giao diện Preview trên web):** Chọn hiển thị dạng thẻ học viên tương tác, khung xem trước HTML thực tế (sandboxed iframe), hoặc 2 tab chuyển đổi; kèm banner thông báo rõ khi báo cáo dự kiến tự chia thành `N` phần (`> 80 KB`).
- [ ] **U-05 (Trạng thái Gửi ngay, cooldown & 0 HV active):** Thiết kế modal xác nhận trước khi gửi ngay, trạng thái tiến trình (`Đang gửi` / `Đã gửi` / `Lỗi một phần` / `Lỗi gửi`), thông báo thân thiện khi đang cooldown 60 giây, và empty state khi org có 0 học viên active.
- [ ] **U-06 (Form cấu hình & helper fallback email):** Thiết kế rõ nhãn giờ Việt Nam (`UTC+7`) cho dropdown `08:00`–`22:00` (mặc định `18:00`), công tắc bật/tắt (mặc định `Tắt`), và dòng gợi ý dưới ô email đích cho biết email fallback nào sẽ được dùng khi để trống.
