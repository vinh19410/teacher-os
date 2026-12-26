# Đặc tả Sản phẩm (PO Spec) — Mẫu tin nhắn gửi lịch & bài học cả tuần (Autofill tối đa)

- **Feature / Nhánh:** `feat/weekly-lesson-template` (nền `origin/develop @ 871ed64c`)
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-20`
- **Trạng thái:** `Wave 1 — Ready for Architect (Khoa) / UX (Linh) / QA (Trang)`
- **Đối chiếu mã nguồn chính:**
  - `packages/api/src/message-template-contracts.ts`
  - `packages/api/src/format-schedule.ts`
  - `packages/api/src/curriculum-session-sync.ts`
  - `packages/api/src/lib/vocab-sort.ts`
  - `packages/api/src/contracts.ts`
  - `packages/auth/src/role.ts`
  - `packages/db/src/schema/message-template.ts`
  - `packages/db/src/schema/vocab.ts`
  - `apps/server/src/lib/message-templates.ts`
  - `apps/server/src/routes/message-templates.ts`
  - `apps/server/src/routes/snapshot.ts`
  - `apps/server/src/lib/vocab-provision.ts`
  - `apps/web/src/lib/template-context.ts`
  - `apps/web/src/lib/student-portal-url.ts`
  - `apps/web/src/lib/class-sessions.ts`
  - `apps/web/src/lib/week-grid.ts`
  - `apps/web/src/lib/use-template-permissions.ts`
  - `apps/web/src/components/templates/template-composer-modal.tsx`
  - `apps/web/src/components/templates/template-editor-modal.tsx`
  - `apps/web/src/components/templates/template-reset-modal.tsx`
  - `apps/web/src/components/templates/templates-workspace.tsx`
  - `apps/web/src/components/class-detail/class-sessions-section.tsx`
  - `apps/student/src/components/vocab/vocab-overview-helpers.ts`

> [!NOTE]
> Tài liệu không chứa dữ liệu cá nhân (PII) hay định danh thật của học viên/lớp học. Mọi tên gọi và đường dẫn minh họa (`[IB] IELTS K12`, `<classId>`, `<groupId>`, `cls-1`, `grp-week-1`, `grp-week-7`) đều là dữ liệu mẫu trung tính.

---

## 1. Mục tiêu nghiệp vụ, Bối cảnh & Người dùng mục tiêu

### 1.1. Bối cảnh & Vấn đề hiện tại
Ngân hàng mẫu tin nhắn (`message_template`) hiện có **9 mẫu mặc định** chia đều cho 3 nhóm cố định (`tuition`: 3, `feedback`: 3, `daily_lesson`: 3). Toàn bộ 3 mẫu trong nhóm `daily_lesson` (`daily-lesson-recap`, `daily-lesson-prep`, `daily-lesson-checkin`) hiện chỉ hỗ trợ ngữ cảnh **một buổi học đơn lẻ** (`session_date`, `session_time`, `session_topic`, `session_objectives`, `homework`, `session_link`, `zoom_link`).

Khi giáo viên cần gửi tin nhắn đầu tuần để học viên xem trước toàn bộ lịch học, link bài giảng từng buổi (`Lesson N`) và link nhóm từ vựng của tuần đó, giáo viên phải tự mở từng buổi học và từng nhóm từ vựng để sao chép rồi ghép thủ công thành một tin nhắn hoàn chỉnh. Thao tác này tốn thời gian, dễ dán nhầm link buổi cũ/buổi đã hủy hoặc gửi nhầm nhóm từ vựng của lớp khác.

### 1.2. Mục tiêu nghiệp vụ
1. **Bổ sung mẫu chuẩn gửi lịch & bài học cả tuần** ngay trong nhóm `daily_lesson` hiện có (giữ nguyên ràng buộc DB `CHECK (category IN ('tuition', 'feedback', 'daily_lesson'))` và phân quyền tài chính TOS-17). Nâng tổng số mẫu mặc định từ **9 → 10** (riêng `daily_lesson`: **3 → 4**).
2. **Tự động điền tối đa từ `KernelSnapshot` hiện có:** tự suy lời chào cả lớp/học viên, tên lớp, lịch học thực tế trong tuần đã chọn, danh sách link từng buổi dạy hoạt động (`Lesson <index>: <url>`), và nhóm/bộ từ vựng mà học viên của lớp thực sự mở được (`Vocabulary (<Name>): <url>`).
3. **Cung cấp 3 điểm vào mượt mà** cùng 2 bộ chọn ngữ cảnh (**Tuần học** và **Nhóm từ vựng** với tùy chọn `"Không kèm từ vựng"` không để dòng trống thừa):
   - Nút `"Soạn tin lịch tuần"` ở header `ClassSessionsSection`.
   - Mở `"Soạn tin"` từ một buổi lẻ rồi chuyển sang mẫu tuần (bám đúng tuần ISO chứa buổi đó).
   - Mở từ trang `/templates` rồi chọn lớp là tự điền toàn bộ.
4. **Rollout tự động an toàn cho tổ chức cũ (Production/Staging)** thông qua cơ chế `seed_version` (`v1 → v2`): tự chèn mẫu mới cho tổ chức đã tồn tại mà **không bao giờ hồi sinh mẫu v1 giáo viên đã xóa**, **không ghi đè mẫu v1 đã sửa**, và nếu giáo viên xóa mẫu v2 sau này thì mẫu v2 cũng **không tự mọc lại**.

### 1.3. Người dùng mục tiêu (Actors)
- **Giáo viên / Chủ tổ chức / Quản trị tổ chức (`teacher`, `owner`, `admin`):** Xem, autofill, sao chép, CRUD và khôi phục mẫu mặc định ở cả 3 nhóm (`tuition`, `feedback`, `daily_lesson`).
- **Giáo viên đứng lớp (`class_teacher`):** Xem, autofill, sao chép, CRUD và khôi phục mẫu mặc định cho `feedback` và `daily_lesson` (bao gồm mẫu lịch tuần); bị chặn hoàn toàn nhóm `tuition` (TOS-17).
- **Trợ giảng (`ta`):** Xem, autofill và sao chép mẫu `feedback` và `daily_lesson` (bao gồm mẫu lịch tuần); bị chặn tạo/sửa/nhân bản/xóa/khôi phục mẫu và bị chặn hoàn toàn nhóm `tuition`.

---

## 2. Nội dung Mẫu chuẩn & Danh mục Biến mới

### 2.1. Thông số mẫu mặc định mới (`DEFAULT_MESSAGE_TEMPLATES`)

| Thuộc tính | Giá trị |
|---|---|
| `category` | `"daily_lesson"` (nhãn: `"Gửi bài học daily"`) |
| `defaultSlug` | `"daily-lesson-weekly-prep"` |
| `sortOrder` | `3` (đứng sau `daily-lesson-recap` = 0, `daily-lesson-prep` = 1, `daily-lesson-checkin` = 2) |
| `seedVersion` | `2` (9 mẫu mặc định hiện hữu mang `seedVersion: 1`) |
| `title` | `"Gửi lịch & bài học cả tuần"` *(26 ký tự, ≤ 120)* |
| `description` | `"Gửi học viên lịch học, danh sách bài giảng các buổi và từ vựng cần chuẩn bị của cả tuần."` *(87 ký tự, ≤ 240)* |

**Nội dung `body` chuẩn (bám sát 100% mẫu người dùng gửi — giữ nguyên emoji `⏰`, `🔗`, dấu câu, xuống dòng và câu nhắc in hoa):**

```text
Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰

🔗 Xem trước bài giảng & tài liệu tại:
{{week_lessons}}
{{week_vocabulary}}

NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
```

> Lưu ý kiểm soát độ dài: tổng số ký tự `body` ≈ 256 ký tự (≤ `MESSAGE_TEMPLATE_BODY_MAX = 4000`).

### 2.2. Ví dụ kết quả render chuẩn (dữ liệu minh họa trung tính)

**Trường hợp có nhóm từ vựng khớp (hoặc giáo viên chọn thủ công):**
```text
Chào các bạn, lớp [IB] IELTS K12 có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰

🔗 Xem trước bài giảng & tài liệu tại:
Lesson 20: https://lms.msmy.io.vn/student/classes/<classId>/sessions/2026-12-21
Lesson 21: https://lms.msmy.io.vn/student/classes/<classId>/sessions/2026-12-23
Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/<groupId>

NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
```

**Trường hợp chọn `"Không kèm từ vựng"` (không để dòng trống thừa — chỉ còn đúng 1 dòng trống trước câu nhắc cuối):**
```text
Chào các bạn, lớp [IB] IELTS K12 có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰

🔗 Xem trước bài giảng & tài liệu tại:
Lesson 20: https://lms.msmy.io.vn/student/classes/<classId>/sessions/2026-12-21
Lesson 21: https://lms.msmy.io.vn/student/classes/<classId>/sessions/2026-12-23

NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
```

### 2.3. Danh mục 3 biến mới (`MESSAGE_TEMPLATE_VARIABLES`)

Cả 3 biến chỉ gắn phạm vi `categories: ["daily_lesson"]` (hiển thị trong `TemplateEditorModal` khi tạo/sửa mẫu `daily_lesson`; không xuất hiện ở nhóm `tuition` hoặc `feedback`):

| `key` | `token` | `label` | `categories` | `sampleValue` |
|---|---|---|---|---|
| `week_schedule` | `{{week_schedule}}` | `Lịch học trong tuần` | `["daily_lesson"]` | `19:00–20:30 (T2+T4)` |
| `week_lessons` | `{{week_lessons}}` | `Danh sách bài học trong tuần` | `["daily_lesson"]` | `Lesson 1: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21\nLesson 2: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-23` |
| `week_vocabulary` | `{{week_vocabulary}}` | `Từ vựng tuần học` | `["daily_lesson"]` | `Vocabulary (WEEK 1): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-1` |

*Ghi chú:* Trong `sampleValue` của `week_lessons`, `\n` là ký tự xuống dòng thật. `buildSampleTemplateValues("daily_lesson")` phải điền đủ 100% biến cho cả 4 mẫu mặc định thuộc `daily_lesson` (`missingKeys = []`).

### 2.4. Cơ chế lược bỏ có chủ đích (`omitKeys`) trong `renderMessageTemplate`
- Mở rộng `renderMessageTemplate(body, values, options?)` với tham số tùy chọn `options?: { omitKeys?: readonly string[] }` (tương thích ngược 100% với mọi caller hiện có).
- Khi một biến (ví dụ `week_vocabulary`) nằm trong `omitKeys`:
  1. Nếu token `{{week_vocabulary}}` đứng **độc lập trên một dòng riêng** (chỉ có khoảng trắng xung quanh trên dòng đó): xóa gọn cả dòng đó cùng ký tự xuống dòng tương ứng, không tạo ra cụm 3 dấu xuống dòng (`\n\n\n`) hay dòng trống thừa.
  2. Nếu token đứng **chung dòng với văn bản khác** (inline, ví dụ giáo viên tự sửa mẫu thành `"Ôn từ: {{week_vocabulary}} nhé"`): chỉ xóa token (và dọn khoảng trắng kép nếu phát sinh quanh vị trí vừa xóa), giữ nguyên phần văn bản còn lại của dòng.
  3. **Tuyệt đối không** đưa biến nằm trong `omitKeys` vào `missingKeys` (không hiện banner cảnh báo thiếu biến).
  4. Giữ nguyên cơ chế thay thế **một lượt (`single-pass`)** để tránh nested template injection.

---

## 3. User Stories

- **US-1 (Mở nhanh từ chi tiết lớp):** Là giáo viên đang xem tab *"Buổi học & luyện tập"* của một lớp học, tôi muốn bấm nút **`"Soạn tin lịch tuần"`** ở header `ClassSessionsSection` để mở ngay mẫu gửi lịch & bài học cả tuần với lớp hiện tại, tuần gần nhất sắp tới và lời chào `"các bạn"` đã điền sẵn, sao chép gửi học viên trong 1–2 cú nhấp.
- **US-2 (Chuyển từ buổi lẻ sang mẫu tuần):** Là giáo viên đang mở `"Soạn tin"` từ một buổi học lẻ, tôi muốn khi chọn mẫu lịch tuần thì nội dung tự chuyển sang lịch, danh sách bài giảng và từ vựng của đúng **tuần ISO chứa buổi học lẻ đó** mà không cần đóng modal để chọn lại lớp hay tuần.
- **US-3 (Mở từ trang `/templates`):** Là giáo viên hoặc trợ giảng mở mẫu lịch tuần trực tiếp tại `/templates`, tôi muốn chỉ cần chọn lớp học là toàn bộ biến tuần (lịch tuần, link từng buổi, nhóm từ vựng khớp) tự động điền đầy đủ.
- **US-4 (Đổi tuần học & tùy chỉnh từ vựng):** Là người soạn tin, tôi muốn chủ động chọn tuần học khác (tuần trước/tuần sau), đổi sang nhóm/bộ từ vựng khác hoặc chọn **`"Không kèm từ vựng"`** mà nội dung đầu ra vẫn gọn gàng, không còn dòng trống thừa.
- **US-5 (Rollout an toàn cho tổ chức cũ):** Là chủ trung tâm đang vận hành trên Production/Staging, khi tính năng được phát hành tôi muốn tổ chức của mình tự nhận mẫu mới mà không bị khôi phục lại các mẫu cũ tôi đã chủ động xóa, không bị ghi đè mẫu tôi đã sửa, và nếu tôi xóa mẫu mới thì mẫu đó cũng không tự mọc lại.
- **US-6 (Bảo mật & phân quyền):** Là quản trị trung tâm, tôi muốn phân quyền đọc/ghi ngân hàng mẫu và rào chắn nhóm `tuition` (TOS-17) tiếp tục áp dụng nhất quán cho cả mẫu lịch tuần mới đối với `teacher`, `owner`, `admin`, `class_teacher` và `ta`.

---

## 4. Quy tắc Nghiệp vụ & Autofill chi tiết

### Bảng tóm tắt Business Rules

| Mã Rule | Tên quy tắc | Mức độ |
|---|---|---|
| `BR-WLT-001` | Phân loại buổi dạy hoạt động & nhóm tuần ISO | Bắt buộc |
| `BR-WLT-002` | Xác định Tuần học mặc định | Bắt buộc |
| `BR-WLT-003` | Autofill `{{student_name}}` & `{{class_name}}` | Bắt buộc |
| `BR-WLT-004` | Autofill `{{week_schedule}}` & fallback | Bắt buộc |
| `BR-WLT-005` | Autofill `{{week_lessons}}` & deep-link an toàn | Bắt buộc |
| `BR-WLT-006` | Autofill 2 tầng `{{week_vocabulary}}`, quyền mở link & bộ chọn Nhóm từ vựng | Bắt buộc |
| `BR-WLT-007` | Nhận diện mẫu tuần (`isWeeklyTemplate`) & 3 điểm vào | Bắt buộc |
| `BR-WLT-008` | Sửa tay, đặt lại theo mẫu, cảnh báo thiếu biến & sao chép | Bắt buộc |
| `BR-WLT-009` | Rollout tự động `seed_version` (v1 → v2) & tương thích khôi phục mẫu mặc định | Bắt buộc |
| `BR-WLT-010` | Bảo mật multi-tenant, fail-closed URL & RBAC TOS-17 | Bắt buộc |

### `BR-WLT-001` — Phân loại buổi dạy hoạt động & nhóm tuần ISO
1. Nguồn dữ liệu buổi học dùng chung `resolveClassSessions({ cls, lessons, syllabus, classSessions })` từ `apps/web/src/lib/class-sessions.ts` để đảm bảo nhất quán 100% giữa bảng buổi học và tin nhắn soạn ra.
2. Một buổi `s` **bị loại khỏi danh sách buổi dạy hoạt động của tuần** nếu thỏa **bất kỳ** điều kiện nào sau đây:
   - `sessionStatus(s) === "holiday"` hoặc `s.rows.some((r) => r.status === "holiday")`;
   - Buổi lớp thủ công (`s.rows.length === 0`) đã bị dời lịch lễ (`makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null`, chuẩn `#665`);
   - `sessionStatus(s) === "cancelled"` (toàn bộ dòng đều `cancelled`);
   - Toàn bộ dòng là vắng cá nhân dời lịch: `s.rows.length > 0 && s.rows.every((r) => r.status === "absent" && r.attendance === "excused_shift")` (chuẩn `#948` / `isNonTeachingBucket`);
   - `s.index <= 0` (bất kỳ bucket non-teaching nào không mang số thứ tự bài dạy).
3. Mọi buổi còn lại (gồm `upcoming`, `completed`, hoặc buổi lớp nhóm có một phần học viên vắng/`excused_shift` nhưng vẫn còn học viên học) là **buổi dạy hoạt động**.
4. Gom các buổi dạy hoạt động theo khóa tuần ISO `weekStartISO = startOfWeekMonday(s.dateISO)` (Thứ Hai → Chủ Nhật, neo UTC midnight qua `week-grid.ts`).
5. Sắp xếp các tuần theo `weekStartISO ASC`; trong cùng một tuần sắp xếp các buổi theo `dateISO ASC`, `time ASC`, `index ASC`.

### `BR-WLT-002` — Xác định Tuần học mặc định
1. Mốc ngày hôm nay luôn dùng giờ Việt Nam `todayVN = todayISOVietnam()` (UTC+7).
2. **Điểm vào 1 (`"Soạn tin lịch tuần"`) & Điểm vào 3 (`/templates`):**
   - Tìm buổi dạy hoạt động đầu tiên có `dateISO >= todayVN` → chọn `startOfWeekMonday(dateISO)`.
   - Nếu toàn bộ buổi dạy hoạt động của lớp đều `< todayVN` (lớp đã kết thúc khóa) → fallback sang tuần hoạt động cuối cùng của lớp.
3. **Điểm vào 2 (mở `"Soạn tin"` từ buổi lẻ có `sessionContext` rồi chuyển sang mẫu tuần):**
   - Neo tuần mặc định vào `startOfWeekMonday(sessionContext.dateISO)`.
   - Nếu tuần của `sessionContext.dateISO` có buổi hoạt động thì chọn đúng tuần đó; người dùng vẫn có thể chủ động đổi sang tuần khác qua bộ chọn **Tuần học**.
4. **Nhãn hiển thị trong bộ chọn Tuần học:**
   - Gồm khoảng ngày theo `formatWeekRange(weekStartISO)` (ví dụ `21–27/12`, qua tháng `31/08–06/09`, qua năm `28/12–03/01`) và tóm tắt buổi học trong tuần (ví dụ `21–27/12 · Lesson 20–21 (2 buổi)`, hoặc 1 buổi `21–27/12 · Lesson 20 (1 buổi)`).

### `BR-WLT-003` — Autofill `{{student_name}}` & `{{class_name}}`
1. `{{student_name}}`:
   - Khi đang chọn `"Cả lớp (các bạn)"` (`selectedStudentId === ""`) ở nhóm `daily_lesson` → trả `"các bạn"`.
   - Khi chọn một học viên cụ thể → trả `student.name.trim()`, đồng thời hiển thị nút `"Mở Zalo"` nếu học viên có SĐT hoặc Zalo hợp lệ (≥ 9 chữ số qua `buildStudentZaloHref`).
2. Khi mở từ Điểm vào 1 (`"Soạn tin lịch tuần"`): luôn mặc định `selectedStudentId = ""` (`"Cả lớp (các bạn)"`) **kể cả với lớp 1-1** (đúng với tinh thần mẫu gốc gửi chung); giáo viên có thể đổi sang tên học viên cụ thể trong dropdown.
3. `{{class_name}}`: trả `cls.name.trim()` (rỗng `""` nếu chưa chọn lớp).

### `BR-WLT-004` — Autofill `{{week_schedule}}` & Fallback
1. Khi tuần đã chọn có ít nhất 1 buổi dạy hoạt động:
   - Mỗi buổi `s` có khung giờ `timeRange = sessionTimeRange(s)` (`${s.time}–${addMinutes(s.time, s.dur)}`, dấu en-dash `–`, hỗ trợ bọc qua nửa đêm) và nhãn thứ `SCHEDULE_DAY_NAMES[s.day - 1]` (`T2`, `T3`, `T4`, `T5`, `T6`, `T7`, `CN`).
   - Gom theo `timeRange`, giữ nguyên thứ tự xuất hiện sớm nhất của mỗi khung giờ trong tuần.
   - Trong mỗi khung giờ, liệt kê nhãn thứ không trùng lặp theo thứ tự ngày tăng dần trong tuần, nối bằng dấu `+` **không có khoảng trắng**: `${timeRange} (${days.join("+")})`.
   - Nhiều khung giờ khác nhau nối bằng `", "`. Ví dụ:
     - 1 buổi T2 19:00–20:30 → `19:00–20:30 (T2)`
     - 2 buổi cùng giờ T2 và T4 → `19:00–20:30 (T2+T4)`
     - 3 buổi cùng giờ T2, T4, T6 → `19:00–20:30 (T2+T4+T6)`
     - 2 buổi khác giờ → `19:00–20:30 (T2), 20:00–21:30 (T5)`
   - Nếu có buổi bị loại vì nghỉ lễ / hủy / `excused_shift`, `{{week_schedule}}` tự rút gọn còn đúng các buổi thực sự diễn ra trong tuần.
2. **Fallback khi không có buổi dạy hoạt động nào** (ví dụ lớp legacy chưa gắn ngày):
   - Nếu đã chọn lớp và `parseSchedule(cls.schedule)` hợp lệ → chuẩn hóa thành `${start}–${end} (${days.map((d) => SCHEDULE_DAY_NAMES[d]).join("+")})`.
   - Nếu `cls.schedule` là chuỗi text tự do legacy → dùng `cls.schedule.trim()` nguyên bản.
   - Nếu chưa chọn lớp hoặc `cls.schedule` rỗng → trả `""` (cảnh báo thiếu biến).

### `BR-WLT-005` — Autofill `{{week_lessons}}`
1. Duyệt các buổi dạy hoạt động trong tuần đã chọn theo thứ tự `dateISO ASC`, `time ASC`, `index ASC`.
2. Với mỗi buổi, tạo URL qua `buildStudentClassSessionUrl(cls.id, s.dateISO, origin)` (fail-closed, dùng `resolveStudentPortalOrigin` ưu tiên `window.location.origin` hợp lệ, fallback `https://lms.msmy.io.vn`).
3. Mỗi buổi có URL hợp lệ xuất đúng 1 dòng theo định dạng:
   ```text
   Lesson <s.index>: <url>
   ```
   Nối các dòng bằng ký tự xuống dòng `\n`.
4. Nếu chưa chọn lớp hoặc không có buổi dạy hoạt động nào tạo được URL hợp lệ → trả `""` (giữ nguyên `{{week_lessons}}` và đưa vào `missingKeys`).

### `BR-WLT-006` — Autofill 2 tầng `{{week_vocabulary}}` & Bộ chọn Nhóm từ vựng

#### A. Điều kiện quyền mở thực sự của học viên (Student Accessibility Guard)
Đối chiếu `studentCanAccessDeckCondition` (`apps/server/src/lib/vocab-provision.ts`) và `resolveStudentVocabGroupDetail` (`apps/student/src/components/vocab/vocab-overview-helpers.ts`):
- Học viên đang `active` trong lớp `cls.id` **luôn mở được**:
  - Mọi `vocabDeck` có `deck.classId === cls.id` (`classDecks`);
  - Mọi `vocabGroup` chứa **ít nhất 1 deck có `deck.classId === cls.id`** (`classVocabGroups`).
- Hệ thống **tuyệt đối KHÔNG** tự động chọn:
  - `vocabGroup` rỗng (0 deck);
  - `vocabGroup` chỉ chứa deck của lớp khác (`classId !== cls.id`) hoặc deck độc lập (`classId === null`) không gắn gợi ý với học viên của lớp (tránh gửi link 404).
- Mọi URL đều phải sinh qua `buildStudentVocabGroupUrl(group.id, origin)` hoặc `buildStudentVocabDeckUrl(deck.id, origin)` (fail-closed).
- *Lưu ý kỹ thuật cho Architect (Khoa):* Trong `KernelSnapshot` hiện tại (`apps/server/src/routes/snapshot.ts`), mảng `vocabSuggestions` chỉ trả các dòng `status = 'pending'`, còn cổng học viên chỉ cho truy cập deck gợi ý sau khi học viên đã `'accepted'`. Do đó nguồn ưu tiên hàng đầu luôn là `classVocabGroups` / `classDecks`; đối với ứng viên lấy từ `vocabSuggestions` ở Tầng 2 cần gắn nhãn `(Gợi ý)` rõ ràng (hoặc Architect quyết định có bổ sung dữ liệu gợi ý `accepted` vào snapshot hay giữ nguyên phạm vi hiện tại).

#### B. Thuật toán nhận diện 2 tầng (chạy trên tập buổi dạy hoạt động `W` của tuần đang chọn)

- **Tầng 1 (Ưu tiên cao nhất — Khớp `classId` + `lessonNumber` / số bài trong `title` với `session.index`):**
  1. Xét các deck trong `classDecks` (`deck.classId === cls.id`).
  2. Một deck khớp tuần `W` khi:
     - `deck.lessonNumber` khác null và nằm trong tập `lessonIndices(W) = { s.index | s ∈ W }`; **HOẶC**
     - Khi `deck.lessonNumber == null`, trích số bài từ `deck.title` theo tiền tố bài (`lesson`, `buổi`, `bài`, `unit`, `day`, hoặc số đầu dòng). **Quan trọng:** không dùng từ khóa tuần (`week`, `tuần`) để khớp với `session.index` (tránh lỗi regex dùng chung của `packages/api/src/lib/vocab-sort.ts` nhầm `WEEK 7` thành `Lesson 7`).
  3. Nếu các deck khớp có thuộc `vocabGroup` hợp lệ (`groupId != null` và group nằm trong `classVocabGroups`): **ưu tiên chọn `vocabGroup`**. Nếu có nhiều nhóm cùng khớp, phá hòa (tie-break) theo thứ tự:
     1. Số lượng deck khớp tuần `W` trong nhóm giảm dần;
     2. Tên nhóm khớp `moduleTitle` hoặc số tuần của `W`;
     3. Nhóm chứa deck ứng với buổi sớm nhất trong tuần `W`;
     4. `name` (sắp xếp `Intl.Collator("vi", { numeric: true })`), rồi `id` tăng dần.
     - Định dạng output: `Vocabulary (${group.name}): ${buildStudentVocabGroupUrl(group.id, origin)}`.
  4. Nếu không có nhóm nào chứa deck khớp (tất cả deck khớp đều `groupId == null`): fallback sang **deck** khớp đầu tiên theo thứ tự buổi trong tuần (sau đó `compareVocabDecksByLesson`).
     - Định dạng output: `Vocabulary (${deck.title}): ${buildStudentVocabDeckUrl(deck.id, origin)}`.

- **Tầng 2 (Chỉ chạy khi Tầng 1 không tìm thấy kết quả — Khớp `moduleTitle` syllabus / số tuần khóa học):**
  1. **Tầng 2a (Khớp `moduleTitle` syllabus):** Chuẩn hóa văn bản qua `normalizeVietnameseSearch` giữa tên nhóm/deck với `moduleTitle` của các buổi trong `W` (trùng chính xác, chứa nhau, hoặc cùng số tuần trích bằng `/(?:week|tuần|tuan|wk)\s*#?\s*0*(\d+)\b/iu`).
  2. **Tầng 2b (Khớp số tuần khóa học):** Trích số tuần từ tên nhóm/deck bằng regex tuần ở trên và đối chiếu với:
     - **Ưu tiên:** thứ tự tuần dạy thực tế (`teachingWeekOrdinal`, 1-based trong danh sách các tuần hoạt động của lớp — chống lệch khi có tuần nghỉ lễ trọn tuần);
     - **Fallback:** số tuần lịch kể từ tuần khai giảng (`calendarWeekOrdinal`, 1-based tính từ `startOfWeekMonday(cls.startDate)` đến `weekStartISO`).
  3. Thứ tự ưu tiên phạm vi tìm kiếm ở Tầng 2:
     1. `classVocabGroups` (nhóm chứa ≥ 1 deck của `cls.id`);
     2. `classDecks` đơn lẻ (`deck.classId === cls.id`, chưa phân nhóm);
     3. Nhóm/deck từ `vocabSuggestions` gắn với `selectedStudent` (hoặc bất kỳ học viên `active` nào của lớp khi đang chọn `"Cả lớp"`).
  4. Tie-breaker xác định (deterministic) khi có nhiều ứng viên ngang điểm ở Tầng 2: tên chứa tên lớp → số deck thuộc lớp nhiều hơn → `createdAt ASC` → `id ASC`.

#### C. Bộ chọn Nhóm từ vựng & `"Không kèm từ vựng"`
- Các lựa chọn trong dropdown (sắp xếp tự nhiên `Intl.Collator("vi", { numeric: true, sensitivity: "base" })` để `WEEK 2` luôn đứng trước `WEEK 10`):
  1. `"Không kèm từ vựng"` (luôn có sẵn);
  2. Các nhóm từ vựng của lớp (`classVocabGroups`, hiển thị kèm số bộ từ của lớp, ví dụ `WEEK 7 (2 bộ từ)`);
  3. Các bộ từ vựng của lớp (`classDecks`, đặc biệt các bộ chưa thuộc nhóm);
  4. Các nhóm/bộ từ gợi ý cho học viên lớp (nếu có, gắn nhãn `(Gợi ý)`).
- Khi **cả 2 tầng đều không khớp**: tự đặt bộ chọn về `"Không kèm từ vựng"` (**tuyệt đối không đoán bừa** nhóm của tuần khác), hiển thị dòng gợi ý nhẹ để giáo viên biết có thể chọn thủ công hoặc lớp chưa có nhóm từ vựng khả dụng.
- Khi đã chọn lớp và bộ chọn đang là `"Không kèm từ vựng"`: đưa `"week_vocabulary"` vào `omitKeys` khi gọi `renderMessageTemplate` → dòng `{{week_vocabulary}}` được xóa sạch không để dòng trống thừa và không cảnh báo thiếu biến.
- Khi người dùng đổi **Tuần học** hoặc **Lớp học**: reset lựa chọn override thủ công về kết quả auto-detect của tuần/lớp mới.

### `BR-WLT-007` — Nhận diện mẫu tuần (`isWeeklyTemplate`) & 3 điểm vào
1. **Nhận diện mẫu tuần:** `isWeeklyTemplate(template)` trả `true` khi:
   - `template.defaultSlug === "daily-lesson-weekly-prep"`, **HOẶC**
   - `extractTemplateVariables(template.body)` chứa ít nhất 1 biến trong `["week_schedule", "week_lessons", "week_vocabulary"]`.
   Quy tắc này áp dụng đồng nhất cho mẫu mặc định, mẫu mặc định đã sửa nội dung, mẫu nhân bản (`defaultSlug = null`) và mẫu tự tạo mới.
2. **Hiển thị ngữ cảnh trong `TemplateComposerModal`:**
   - Khi `isWeeklyTemplate === true` và đã chọn lớp (`selectedClass !== null`): hiển thị bộ chọn **Tuần học** + **Nhóm từ vựng**, đồng thời ẩn bộ chọn **Buổi học** lẻ (và ẩn banner tóm tắt buổi lẻ).
   - Khi chuyển sang mẫu buổi lẻ (`isWeeklyTemplate === false`): khôi phục nguyên trạng UI buổi lẻ hiện tại.
3. **3 điểm vào bắt buộc:**
   - **Điểm vào 1 — Nút `"Soạn tin lịch tuần"` ở header `ClassSessionsSection`:**
     - Chỉ hiển thị khi lớp **không rỗng**, **không phải** legacy undated (`sessions !== null`), **không phải** lịch dự kiến (`!isProjected`) và có **ít nhất 1 buổi dạy hoạt động**.
     - Không tải API `/api/message-templates` cho đến khi người dùng bấm mở modal (giữ nguyên nguyên tắc lazy fetch).
     - Khi bấm: mở `TemplateComposerModal` với `initialCategory = "daily_lesson"`, `lockedCategory = "daily_lesson"`, chọn sẵn mẫu có `defaultSlug === "daily-lesson-weekly-prep"` (fallback mẫu tuần đầu tiên nếu mẫu mặc định đã bị xóa/sửa), `initialClassId = cls.id`, `selectedStudentId = ""` (`"Cả lớp (các bạn)"`), và tuần mặc định theo `BR-WLT-002`.
     - Nếu `cls.id` thay đổi khi modal đang mở → tự động đóng modal và dọn state (đồng nhất hành vi buổi lẻ hiện tại).
   - **Điểm vào 2 — Mở `"Soạn tin"` từ buổi lẻ rồi chuyển sang mẫu tuần:**
     - Bấm `"Soạn tin"` ở dòng buổi lẻ → mở modal với `sessionContext` của buổi đó (giữ nguyên hành vi buổi lẻ hiện tại).
     - Khi giáo viên chọn sang mẫu tuần trong danh sách mẫu bên trái → modal chuyển sang UI tuần, neo tuần mặc định vào `startOfWeekMonday(sessionContext.dateISO)`, tự suy `{{week_schedule}}`, `{{week_lessons}}` và `{{week_vocabulary}}` của đúng tuần đó. Danh sách học viên trong dropdown tiếp tục dùng học viên của lớp (giữ lựa chọn `"Cả lớp (các bạn)"` nếu chưa chọn học viên lẻ hoặc giữ học viên đang chọn nếu phù hợp).
   - **Điểm vào 3 — Mở từ trang `/templates`:**
     - Giáo viên/trợ giảng bấm `"Dùng & sao chép"` trên card mẫu `"Gửi lịch & bài học cả tuần"` (hoặc bất kỳ mẫu tuần nào) → mở `TemplateComposerModal` không bị khóa danh mục.
     - Ngay khi chọn một lớp học trong dropdown **Lớp học** → hệ thống tự chọn tuần mặc định (`BR-WLT-002`), tự điền `{{student_name}}` (`"các bạn"`), `{{class_name}}`, `{{week_schedule}}`, `{{week_lessons}}` và tự nhận diện `{{week_vocabulary}}`.

### `BR-WLT-008` — Sửa tay, Đặt lại theo mẫu, Thiếu biến & Sao chép
1. Khi giáo viên gõ chỉnh sửa trực tiếp trong ô xem trước (`template-composer-preview`), bật `isManualEdit = true`; nội dung đã sửa không bị ghi đè khi query refetch hoặc component re-render, đồng thời hiển thị nút **`"Đặt lại theo mẫu"`** để khôi phục đúng văn bản render hiện tại.
2. Khi giáo viên đổi **mẫu**, **học viên**, **lớp**, **tuần học** hoặc **nhóm từ vựng** → đặt `isManualEdit = false` và đồng bộ lại nội dung theo dữ liệu mới.
3. Khi `rendered.missingKeys.length > 0 && !isManualEdit` → hiển thị banner cảnh báo với nhãn tiếng Việt thân thiện từ `MESSAGE_TEMPLATE_VARIABLE_MAP[key]?.label ?? "{{key}}"` (không liệt kê `week_vocabulary` nếu biến này nằm trong `omitKeys`).
4. Nút **`"Sao chép tin nhắn"`** sao chép đúng `draftText.trim()`, hiển thị trạng thái `"Đã sao chép"` trong 2 giây, toast thành công và cập nhật vùng `aria-live="polite"`; nếu clipboard bị từ chối/không khả dụng → hiện toast lỗi, không làm crash modal.

### `BR-WLT-009` — Rollout tự động `seed_version` (v1 → v2) & Khôi phục mẫu mặc định
1. **Schema & migration không mất dữ liệu:**
   - Bổ sung cột `seed_version INTEGER NOT NULL DEFAULT 1` vào bảng `message_template_seed` (`packages/db/src/schema/message-template.ts`).
   - Mọi bản ghi `message_template_seed` đã tồn tại trên Production/Staging tự động mang `seed_version = 1`.
   - Khai báo `CURRENT_MESSAGE_TEMPLATE_SEED_VERSION = 2`. 9 mẫu mặc định hiện có mang `seedVersion: 1`; mẫu `"daily-lesson-weekly-prep"` mang `seedVersion: 2`.
2. **Ma trận hành vi idempotent trong `ensureDefaultMessageTemplates(db, orgId)`:**

| Trạng thái org hiện tại | Hành vi bắt buộc | Hồi sinh mẫu v1 đã xóa? | Ghi đè mẫu v1 đã sửa? |
|---|---|---|---|
| **Org mới** (chưa có dòng `message_template_seed` và chưa có dòng `message_template`) | Trong cùng `db.batch`: chèn `message_template_seed (orgId, seedVersion = 2)` và chèn toàn bộ **10 mẫu** (`v1 + v2`) với `ON CONFLICT DO NOTHING` | Không áp dụng | Không áp dụng |
| **Org cũ** (`message_template_seed.seedVersion = 1`) | Trong cùng `db.batch`: chỉ chèn các mẫu có `seedVersion > 1` (hiện tại là `daily-lesson-weekly-prep`) với `ON CONFLICT DO NOTHING` theo `(org_id, default_slug)`, đồng thời nâng `seed_version = 2` có điều kiện `WHERE seed_version < 2` | **Không** | **Không** |
| **Org legacy** (đã có ít nhất 1 dòng `message_template` nhưng chưa có dòng `message_template_seed`) | Xử lý an toàn tương đương nâng cấp `v1 → v2`: ghi `message_template_seed (orgId, seedVersion = 2)` với `ON CONFLICT DO NOTHING` và chỉ chèn mẫu `seedVersion > 1` (`ON CONFLICT DO NOTHING`) | **Không** | **Không** |
| **Org đã nâng cấp** (`message_template_seed.seedVersion >= 2`) | Trả về ngay (no-op). Nếu giáo viên đã xóa mẫu v2 sau khi nâng cấp → **không bao giờ tự mọc lại** | **Không** | **Không** |

3. **Tương thích `POST /api/message-templates/reset-defaults`:**
   - Gọi `ensureDefaultMessageTemplates` trước, sau đó áp dụng trên tập `DEFAULT_MESSAGE_TEMPLATES` (nay gồm **10 mẫu**):
     - `mode = "missing_only"`: chèn lại mọi mẫu mặc định còn thiếu (cả v1 lẫn v2) thuộc phạm vi `category` được phép; giữ nguyên nội dung các mẫu mặc định hiện có và giữ nguyên mẫu tự tạo.
     - `mode = "restore_all"`: đặt lại nội dung gốc cho tất cả mẫu mặc định (cả v1 lẫn v2) thuộc phạm vi `category` được phép (kể cả khôi phục mẫu đã xóa); giữ nguyên mọi mẫu tự tạo (`defaultSlug = null`).
   - Khi truyền `category = "daily_lesson"`, chỉ thao tác trên **4 mẫu** `daily_lesson`; khi không truyền `category`:
     - Vai trò có quyền tài chính (`teacher`, `owner`, `admin`): thao tác trên **10 mẫu**;
     - `class_teacher`: chỉ thao tác trên **7 mẫu** (`feedback`: 3 + `daily_lesson`: 4), tuyệt đối không đụng `tuition`.

### `BR-WLT-010` — Bảo mật Multi-tenant & Fail-closed URL
- Mọi truy vấn API `/api/message-templates` tiếp tục khóa chặt theo `ctx.orgId` và giữ CSRF Origin/Content-Type từ `kernelRoutes`.
- Mọi URL buổi học và URL từ vựng chỉ được tạo bằng `buildStudentClassSessionUrl`, `buildStudentVocabGroupUrl`, `buildStudentVocabDeckUrl` (loại bỏ path traversal, control/bidi chars và fallback origin hợp lệ).
- Render `single-pass` giữ nguyên tính chống nested placeholder injection khi dữ liệu người dùng (tên lớp, tên nhóm từ vựng, tên học viên) vô tình chứa chuỗi `{{...}}`.

---

## 5. Ma trận Edge Cases đầy đủ

| # | Kịch bản / Edge case | Đầu vào đặc trưng | Hành vi mong đợi |
|---|---|---|---|
| 1 | Tuần có **1 buổi** học | T2 19:00–20:30 (`Lesson 20`) | `{{week_schedule}}` = `19:00–20:30 (T2)`; `{{week_lessons}}` = 1 dòng `Lesson 20: <url>` |
| 2 | Tuần có **2 buổi cùng giờ** | T2 & T4 19:00–20:30 (`Lesson 20`, `21`) | `{{week_schedule}}` = `19:00–20:30 (T2+T4)`; `{{week_lessons}}` = 2 dòng tăng dần theo ngày |
| 3 | Tuần có **3+ buổi cùng giờ** | T2, T4, T6 19:00–20:30 (`Lesson 20`, `21`, `22`) | `{{week_schedule}}` = `19:00–20:30 (T2+T4+T6)`; `{{week_lessons}}` = 3 dòng tăng dần theo ngày |
| 4 | **Buổi dời giờ trong cùng tuần** | T2 19:00–20:30, T5 dời sang 20:00–21:30 | `{{week_schedule}}` = `19:00–20:30 (T2), 20:00–21:30 (T5)` (không gộp sai) |
| 5 | **Buổi dời ngày sang tuần khác** | Buổi T4 tuần này bị dời sang T2 tuần sau | Tuần này chỉ còn buổi T2; tuần sau hiển thị thêm buổi vừa dời sang (đúng `dateISO` thực tế) |
| 6 | **1 buổi trong tuần bị nghỉ lễ (`holiday`) / hủy (`cancelled`) / toàn lớp `excused_shift`** | T2 bình thường, T4 `holiday` (hoặc `cancelled` / all `excused_shift`) | Loại T4 khỏi cả `{{week_schedule}}` lẫn `{{week_lessons}}`; không sinh dòng `Lesson 0` |
| 7 | **Buổi lớp manual bị dời lễ (`shiftedAway`)** | `s.rows.length === 0` và có bản ghi `holidayShifts` tại ngày đó | Loại buổi đó giống `holiday` (`#665`), không đưa vào lịch tuần hay danh sách link |
| 8 | **Cả tuần bị nghỉ lễ / hủy / `excused_shift`** | Mọi buổi trong tuần ISO đều non-teaching/cancelled | Tuần đó **không xuất hiện** trong bộ chọn Tuần học; tuần mặc định chọn tuần hoạt động kế tiếp có `dateISO >= todayVN` |
| 9 | **Lớp nhóm chỉ có 1 học viên vắng `excused_shift`** | Buổi có 2 học viên: A `upcoming`/`completed`, B `absent + excused_shift` | Không thỏa `every(...)` → buổi vẫn là buổi dạy hoạt động và vẫn hiển thị bình thường |
| 10 | **Tuần hiện tại đang học dở (có buổi `completed`)** | T2 `completed`, T4 `upcoming` (hôm nay là T3 VN) | Buổi T2 vẫn nằm trong tuần (`dateISO` cùng tuần ISO với T4) → tin nhắn đủ cả T2 và T4 |
| 11 | **Lớp đã kết thúc toàn bộ khóa học** | Mọi buổi dạy hoạt động đều `< todayVN` | Tuần mặc định fallback về tuần hoạt động **cuối cùng** của lớp |
| 12 | **Lớp không có `vocabGroup` nhưng có `vocabDeck`** | `classDecks` có deck `lessonNumber = 20`, `groupId = null` | Tầng 1 fallback sang link deck: `Vocabulary (<deck.title>): .../student/practice/vocabulary/<deckId>` |
| 13 | **Lớp hoàn toàn không có từ vựng (hoặc không có khớp ở cả 2 tầng)** | 0 `classVocabGroups`, 0 `classDecks` (hoặc chỉ có tuần khác) | Tự đặt `"Không kèm từ vựng"`, lược bỏ gọn dòng `{{week_vocabulary}}` (không dòng trống thừa, không cảnh báo thiếu biến), hiển thị gợi ý nhẹ |
| 14 | **Lớp có nhiều `vocabGroup`** | Lớp có `WEEK 6`, `WEEK 7`, `WEEK 8` đều có deck của lớp | Ưu tiên nhóm có nhiều deck khớp `session.index` tuần nhất (Tầng 1) → khớp `moduleTitle` / `teachingWeekOrdinal` (Tầng 2); dropdown liệt kê đủ để giáo viên đổi tay |
| 15 | **`vocabGroup` thuộc lớp khác trong cùng org** | `group X` chỉ chứa deck có `classId = cls-other` hoặc `classId = null` không gắn gợi ý | Tuyệt đối không auto-detect chọn `group X` (tránh gửi link 404 cho học viên lớp hiện tại) |
| 16 | **Chọn `"Không kèm từ vựng"` (standalone vs inline)** | (a) `{{week_vocabulary}}` đứng 1 dòng riêng; (b) `"Ôn: {{week_vocabulary}} nhé"` | (a) Xóa nguyên dòng, giữ đúng 1 dòng trống trước câu nhắc cuối; (b) Xóa token gọn gàng, không phá câu chữ còn lại; cả hai đều không có trong `missingKeys` |
| 17 | **Sửa tay rồi đổi ngữ cảnh / đặt lại** | Giáo viên gõ sửa nội dung, sau đó đổi Tuần học hoặc bấm `"Đặt lại theo mẫu"` | Khi chưa đổi ngữ cảnh: giữ nguyên nội dung sửa tay (kể cả khi refetch nền); khi đổi Tuần/Lớp/Nhóm từ vựng/Mẫu hoặc bấm `"Đặt lại theo mẫu"`: cập nhật lại theo dữ liệu render hiện tại và tắt `isManualEdit` |
| 18 | **Giáo viên xóa/sửa mẫu mặc định rồi reload hoặc nâng cấp** | Org v1 đã xóa `daily-lesson-prep` và sửa `daily-lesson-recap`; sau đó nâng lên v2 rồi xóa `daily-lesson-weekly-prep` | Lần tải đầu ở v2 chỉ thêm `daily-lesson-weekly-prep` (giữ nguyên việc đã xóa `daily-lesson-prep` và giữ bản sửa `daily-lesson-recap`); xóa `daily-lesson-weekly-prep` rồi tải lại thì **không tự mọc lại** |
| 19 | **Lớp legacy undated / projected / paused / rỗng** | `sessions === null`, `isProjected === true`, hoặc 0 buổi hoạt động | Ẩn nút `"Soạn tin lịch tuần"` ở header `ClassSessionsSection`. Tại `/templates`, nếu chọn lớp legacy undated: `{{week_schedule}}` fallback `cls.schedule`, `{{week_lessons}}` để trống và hiện cảnh báo thiếu biến |
| 20 | **Lớp 1-1 mở từ header vs buổi lẻ** | Lớp có đúng 1 học viên active | Mở từ `"Soạn tin lịch tuần"` → mặc định `"Cả lớp (các bạn)"` (`{{student_name}}` = `"các bạn"`); giáo viên vẫn chọn được học viên đó để đổi sang tên riêng & hiện nút `"Mở Zalo"` |

---

## 6. Ma trận Phân quyền RBAC (TOS-17)

| Hành động / Quyền | `teacher` | `owner` | `admin` (org) | `class_teacher` | `ta` | Role lạ / `student` / Chưa đăng nhập |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Thấy & bấm nút `"Soạn tin lịch tuần"` trên lớp có buổi hoạt động | Có | Có | Có | Có | Có | Không (chặn route / API) |
| Xem, autofill & sao chép mẫu `daily_lesson` (kể cả mẫu lịch tuần) | Có | Có | Có | Có | Có | Không (`401` / `403`) |
| Tự kích hoạt nâng cấp `seed_version` (v1 → v2) khi gọi `GET /api/message-templates` lần đầu | Có | Có | Có | Có | Có *(chỉ seed đủ 10 mẫu ở DB, response vẫn lọc bỏ `tuition`)* | Không (`401` / `403`) |
| Tạo / Sửa / Nhân bản / Xóa mẫu `daily_lesson` & `feedback` | Có | Có | Có | Có | **Không (`403`)** | Không (`401` / `403`) |
| Khôi phục mẫu mặc định (`missing_only` / `restore_all`) cho `daily_lesson` & `feedback` | Có | Có | Có | Có *(tối đa 7 mẫu)* | **Không (`403`)** | Không (`401` / `403`) |
| Xem, chọn, tạo, sửa, nhân bản, xóa, khôi phục nhóm `tuition` | Có | Có | Có | **Không (`403`)** | **Không (`403`)** | Không (`401` / `403`) |

> **Lưu ý nhất quán TOS-17:** Khi thành viên đầu tiên của một tổ chức `v1` mở `/templates` hoặc modal soạn tin là `ta` hoặc `class_teacher`, backend vẫn seed đủ dữ liệu hệ thống (vẫn ghi `seed_version = 2` và chèn `daily-lesson-weekly-prep`), đồng thời response trả về luôn lọc bỏ tuyệt đối mọi mẫu thuộc `tuition`.

---

## 7. Tiêu chí Chấp nhận (Acceptance Criteria — Chuẩn EARS)

- **AC-1 (Mẫu mặc định & danh mục biến):** Hệ thống phải cung cấp mẫu mặc định `defaultSlug = "daily-lesson-weekly-prep"` thuộc nhóm `daily_lesson`, `sortOrder = 3`, nâng tổng số mẫu trong `DEFAULT_MESSAGE_TEMPLATES` từ `9` lên `10` (`daily_lesson`: `3` → `4`), không thay đổi `CHECK` constraint danh mục trong DB, và khai báo 3 biến mới (`week_schedule`, `week_lessons`, `week_vocabulary`) chỉ thuộc scope `["daily_lesson"]`.
- **AC-2 (Đúng chuẩn nội dung mẫu người dùng gửi):** Khi render mẫu `"daily-lesson-weekly-prep"` với dữ liệu đầy đủ, Hệ thống phải giữ nguyên 100% câu chào, emoji `⏰` và `🔗`, dòng tiêu đề `Xem trước bài giảng & tài liệu tại:`, các dòng `Lesson N: <url>`, dòng `Vocabulary (<Name>): <url>`, khoảng trắng dòng và câu nhắc in hoa cuối `NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!`.
- **AC-3 (Suy diễn `{{week_schedule}}`):** Khi tuần học đã chọn có các buổi dạy hoạt động, Hệ thống phải tự tạo `{{week_schedule}}` theo khung giờ thực tế dạng `HH:MM–HH:MM (T2+T4)` (hoặc nối bằng `", "` nếu có nhiều khung giờ khác nhau), tự loại bỏ buổi nghỉ lễ/hủy/`excused_shift`/`shiftedAway`, và khi không có buổi hoạt động nào thì phải fallback về `cls.schedule`.
- **AC-4 (Suy diễn `{{week_lessons}}` & tuần mặc định):** Khi mở mẫu tuần cho một lớp có buổi dạy hoạt động, Hệ thống phải mặc định chọn tuần ISO chứa buổi dạy hoạt động sớm nhất có `dateISO >= todayVN` (fallback tuần hoạt động cuối nếu mọi buổi đều đã qua), chỉ liệt kê các buổi dạy hoạt động trong tuần đó theo thứ tự ngày tăng dần dưới dạng `Lesson <s.index>: <url>` được sinh fail-closed qua `buildStudentClassSessionUrl`.
- **AC-5 (Nhận diện `{{week_vocabulary}}` 2 tầng & quyền mở link):** Khi xác định từ vựng mặc định cho tuần học, Hệ thống phải chỉ xét các nhóm/bộ từ vựng học viên lớp thực sự mở được (không tự chọn nhóm rỗng hoặc nhóm chỉ thuộc lớp khác), ưu tiên Tầng 1 (`classId` + `lessonNumber` / số bài trong `title` khớp `session.index`, KHÔNG nhầm từ khóa `week`/`tuần` với số buổi, ưu tiên `vocabGroup` rồi mới fallback `vocabDeck`), rồi mới đến Tầng 2 (khớp `moduleTitle` syllabus / số tuần khóa học theo `teachingWeekOrdinal` trước `calendarWeekOrdinal`).
- **AC-6 (Override Nhóm từ vựng & `"Không kèm từ vựng"`):** Khi người dùng mở mẫu tuần cho một lớp, Hệ thống phải cung cấp bộ chọn **Tuần học** và bộ chọn **Nhóm từ vựng** (sắp xếp tự nhiên `WEEK 2` trước `WEEK 10`), luôn có lựa chọn `"Không kèm từ vựng"`; nếu chọn `"Không kèm từ vựng"` (hoặc auto-detect không khớp ở cả 2 tầng), Hệ thống phải lược bỏ gọn token `{{week_vocabulary}}` qua `omitKeys` mà không để dòng trống thừa và không thêm vào `missingKeys`.
- **AC-7 (Single-pass & tương thích ngược `renderMessageTemplate`):** Trong khi xử lý biến và `omitKeys`, Hệ thống phải giữ nguyên cơ chế `single-pass` (không quét lại giá trị đã thay để chống nested template injection) và đảm bảo các caller cũ không truyền `options` vẫn hoạt động không đổi.
- **AC-8 (Điểm vào 1 — Header `ClassSessionsSection`):** Khi lớp có ít nhất 1 buổi dạy hoạt động (không rỗng, không legacy undated, không projected), Hệ thống phải hiển thị nút `"Soạn tin lịch tuần"` ở header `ClassSessionsSection` (lazy-load template khi bấm), mở sẵn mẫu `"daily-lesson-weekly-prep"` (fallback mẫu tuần đầu tiên), lớp hiện tại, tuần mặc định sắp tới và lời chào `"các bạn"`; khi lớp chuyển sang `cls.id` khác, modal phải tự đóng.
- **AC-9 (Điểm vào 2 — Chuyển từ buổi lẻ sang mẫu tuần):** Khi giáo viên mở `"Soạn tin"` từ một buổi học lẻ rồi chọn sang bất kỳ mẫu tuần nào (`isWeeklyTemplate === true`), Hệ thống phải chuyển sang bộ chọn **Tuần học** + **Nhóm từ vựng**, neo tuần mặc định đúng vào `startOfWeekMonday(sessionContext.dateISO)` và ẩn bộ chọn buổi lẻ.
- **AC-10 (Điểm vào 3 — Từ trang `/templates`):** Khi người dùng mở mẫu tuần trực tiếp từ `/templates` và chọn một lớp học, Hệ thống phải tự chọn tuần mặc định và tự điền toàn bộ biến `{{student_name}}`, `{{class_name}}`, `{{week_schedule}}`, `{{week_lessons}}` và `{{week_vocabulary}}`.
- **AC-11 (Sửa tay, đặt lại theo mẫu & sao chép):** Khi người dùng sửa tay nội dung tin nhắn, Hệ thống phải bảo vệ bản nháp khỏi bị ghi đè nền và hiển thị nút `"Đặt lại theo mẫu"`; khi đổi mẫu/học viên/lớp/tuần/nhóm từ vựng hoặc bấm `"Đặt lại theo mẫu"`, Hệ thống phải cập nhật lại bản xem trước theo dữ liệu mới; khi bấm `"Sao chép tin nhắn"`, Hệ thống phải sao chép đúng `draftText.trim()` và phát thông báo `aria-live="polite"`.
- **AC-12 (Rollout tự động `seed_version` v1 → v2):** Khi tổ chức cũ có `message_template_seed.seed_version = 1` (hoặc legacy chưa có dòng seed nhưng đã có template) gọi `ensureDefaultMessageTemplates`, Hệ thống phải nâng `seed_version` lên `2` và chỉ chèn thêm mẫu `seedVersion > 1` với `ON CONFLICT DO NOTHING` mà không hồi sinh bất kỳ mẫu v1 nào đã xóa và không ghi đè mẫu v1 đã sửa; nếu sau đó mẫu v2 bị xóa, các lần tải kế tiếp không được tự chèn lại mẫu v2.
- **AC-13 (Khôi phục mẫu mặc định `missing_only` / `restore_all`):** Khi người dùng gọi `POST /api/message-templates/reset-defaults`, chế độ `missing_only` phải chỉ bổ sung các mẫu mặc định đang thiếu (gồm cả v1 lẫn v2) mà giữ nguyên mẫu đã sửa/tự tạo; chế độ `restore_all` phải khôi phục toàn bộ mẫu mặc định thuộc `category` được phép về nội dung gốc và giữ nguyên mẫu tự tạo.
- **AC-14 (Phân quyền RBAC TOS-17 & cô lập tổ chức):** Hệ thống phải đảm bảo `ta` xem/sao chép được mẫu lịch tuần nhưng bị chặn `403` với mọi thao tác ghi/khôi phục; `class_teacher` và `ta` bị chặn `403` hoàn toàn với nhóm `tuition`; và mọi thao tác đều cô lập nghiêm ngặt theo `ctx.orgId`.

---

## 8. Phạm vi không làm (Out of Scope)

1. Không tích hợp gửi tin nhắn trực tiếp qua API Zalo / Messenger / SMS (chỉ tạo bản nháp xem trước, sao chép clipboard và mở link `zalo.me` khi chọn học viên lẻ có SĐT/Zalo).
2. Không thêm `category` mới vào DB (giữ nguyên `'tuition' | 'feedback' | 'daily_lesson'`).
3. Không tạo bảng hoặc cột DB mới để lưu ánh xạ cố định giữa tuần học và nhóm từ vựng.
4. Không tự động gán lớp, tự tạo nhóm từ vựng hay tự động `accept` `vocab_suggestion` cho học viên từ luồng soạn tin.
5. Không sinh danh sách `{{week_lessons}}` theo ngày cho các lớp legacy chưa gắn ngày (`sessions === null`).
6. Không hỗ trợ chọn đồng thời nhiều nhóm từ vựng (multi-select) trong một lần tự điền (giáo viên vẫn có thể gõ thêm trực tiếp vào ô xem trước nếu cần).
7. Không xây dựng cron job hay thông báo đẩy tự động gửi lịch học đầu tuần.
8. Không chỉnh sửa giao diện hoặc routing phía cổng học viên (`apps/student`).

---

## 9. Ghi chú bàn giao Wave 1

- **Khoa (System Architect):**
  - Thiết kế migration bổ sung `seed_version INTEGER NOT NULL DEFAULT 1` trên `message_template_seed` và batch CAS upgrade nguyên tử `v1 → v2` trong `ensureDefaultMessageTemplates`.
  - Thiết kế chữ ký tùy chọn `omitKeys` trong `renderMessageTemplate` đảm bảo xử lý gọn cả dòng đứng riêng lẫn inline mà giữ nguyên `single-pass`.
  - Lưu ý sự khác biệt trạng thái `vocabSuggestions` trong `KernelSnapshot` (`status = 'pending'`) so với điều kiện truy cập phía học viên (`status = 'accepted'`), và **không** tái sử dụng regex `week`/`tuần` của `vocab-sort.ts` cho bước khớp số buổi ở Tầng 1.
- **Linh (UX Designer):**
  - Định vị nút `"Soạn tin lịch tuần"` ở header `ClassSessionsSection` gọn gàng trên cả desktop lẫn mobile (tránh chồng chéo với `"Cắt sách theo buổi"`, `"Tạo link Zoom tự động"`, `"+ Thêm buổi thủ công"`).
  - Bố trí 2 bộ chọn **Tuần học** và **Nhóm từ vựng** trong `TemplateComposerModal` khi `isWeeklyTemplate === true`, hạn chế giật bố cục khi người dùng chuyển qua lại giữa mẫu buổi lẻ và mẫu tuần.
  - Thiết kế trạng thái gợi ý nhẹ khi cả 2 tầng không tự khớp được từ vựng (và nhãn `(Gợi ý)` đối với ứng viên `vocabSuggestions`), đảm bảo accessibility (`label`/`htmlFor`, `aria-live`, focus ring).
- **Trang (Test Architect):**
  - Cập nhật các assert số lượng mẫu mặc định cũ (`9` → `10`, `daily_lesson`: `3` → `4`) trong `message-template-contracts.test.ts` và `message-templates.test.ts`.
  - Bổ sung unit test cho `renderMessageTemplate` (`omitKeys` dòng riêng / inline / không vào `missingKeys` / single-pass), unit test resolver tuần/`week_schedule`/`week_lessons`/`week_vocabulary` (2 tầng + toàn bộ edge case Mục 5), integration test DB rollout `seed_version` `v1 → v2` (không hồi sinh mẫu v1/v2 đã xóa, org legacy, đồng thời nhiều request), test RBAC `ta`/`class_teacher` (TOS-17), và test UI/E2E cho cả 3 điểm vào.
