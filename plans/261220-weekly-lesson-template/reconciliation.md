# Chốt đối chiếu liên vai trò (Reconciliation) — Mẫu tin nhắn lịch học & bài giảng cả tuần

- **Feature / Nhánh:** `feat/weekly-lesson-template` (nền `origin/develop @ 871ed64c`)
- **Ngày chốt:** `2026-12-20`
- **Tài liệu nguồn:** `po-spec.md` (Thảo), `tech-spec.md` (Khoa), `ux-spec.md` (Linh)
- **Mức độ ưu tiên:** Tài liệu này là **nguồn chân lý duy nhất** cho mọi điểm giao thoa giữa PO / Architect / UX — dùng chung cho Đợt 2A (Hải), Đợt 2B (Hải), Đợt 3 (Trang) và Đợt 4 (Đức).

---

## 7 Quyết định đối chiếu đã chốt

### 1. Tiêu đề, mô tả & nội dung mẫu mặc định thứ 10 (`daily-lesson-weekly-prep`)
- **`category`:** `"daily_lesson"` (giữ nguyên DB `CHECK` constraint `('tuition', 'feedback', 'daily_lesson')` và RBAC TOS-17).
- **`defaultSlug`:** `"daily-lesson-weekly-prep"` (`WEEKLY_LESSON_DEFAULT_SLUG`).
- **`sortOrder`:** `3` (đứng sau `daily-lesson-recap` = 0, `daily-lesson-prep` = 1, `daily-lesson-checkin` = 2 để giữ `categoryTemplates[0]` khi mở từ 1 buổi lẻ).
- **`seedVersion`:** `2` (9 mẫu mặc định hiện hữu mang `seedVersion: 1`; tổng mẫu mặc định `9 → 10`, riêng `daily_lesson`: `3 → 4`).
- **`title`:** `"Gửi lịch học & bài giảng cả tuần"`
- **`description`:** `"Gửi học viên đầu tuần gồm khung giờ học trong tuần, link bài giảng từng buổi và nhóm từ vựng của tuần."`
- **`body`:** giữ nguyên 100% mẫu người dùng gửi:
  ```text
  Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰

  🔗 Xem trước bài giảng & tài liệu tại:
  {{week_lessons}}
  {{week_vocabulary}}

  NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
  ```

### 2. Bốn biến tuần mới (`categories: ["daily_lesson"]`, tổng catalog `23 → 27`, nhóm `daily_lesson`: `11 → 15`)

| `key` | `token` | `label` | `sampleValue` |
| --- | --- | --- | --- |
| `week_schedule` | `{{week_schedule}}` | `Lịch học trong tuần` | `"19:00–20:30 (T2+T4)"` |
| `week_lessons` | `{{week_lessons}}` | `Danh sách bài học trong tuần` | `"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21\nLesson 21: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-23"` |
| `week_vocabulary` | `{{week_vocabulary}}` | `Từ vựng trong tuần` | `"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7"` |
| `week_range` | `{{week_range}}` | `Khoảng ngày trong tuần` | `"21–27/12"` |

- Trong `TemplateEditorModal`, cụm `template-var-group-week` (`"Theo tuần học"`) hiển thị đủ **4 chip** trên.
- Thẻ mẫu mặc định `daily-lesson-weekly-prep` trên `/templates` vẫn dùng đúng **5 biến** (`student_name`, `class_name`, `week_schedule`, `week_lessons`, `week_vocabulary`) nên hiển thị đủ `5/5` pill biến, không bị `+N biến`.
- Tạm hoãn `vocab_group_name` / `vocab_group_link` theo ADR-3 trong `tech-spec.md`.

### 3. Cơ chế ẩn `{{week_vocabulary}}` trong `renderMessageTemplate(body, values, options?)`
Hỗ trợ đồng thời 2 tùy chọn trong `RenderMessageTemplateOptions` (tương thích ngược 100% khi bỏ trống `options`):
- **`omitKeys?: ReadonlySet<string> | readonly string[]`:** xóa cả dòng đứng độc lập (cùng tối đa 1 dòng trống liền kề dư thừa) lẫn token inline (thay bằng `""`), **không bao giờ** đưa vào `missingKeys`. Dùng khi giáo viên chủ động chọn `"Không kèm từ vựng"`.
- **`omitStandaloneKeys?: ReadonlySet<string> | readonly string[]`:** **CHỈ** xóa dòng đứng độc lập khớp `/^[ \t]*\{\{\s*([a-z0-9_]+)\s*\}\}[ \t]*$/` (cùng tối đa 1 dòng trống liền kề dư thừa) mà không báo `missingKeys`. Nếu giáo viên tự sửa mẫu đặt `{{week_vocabulary}}` nằm giữa câu (inline) và không có giá trị, vẫn giữ nguyên token và đưa vào `missingKeys` để tránh câu cụt nghĩa. Dùng khi đã chọn lớp, đang ở chế độ `"auto"` và không khớp nhóm từ vựng nào của lớp.
- Khi chưa chọn lớp (mở từ `/templates`), không truyền `omitKeys` lẫn `omitStandaloneKeys` → `{{week_vocabulary}}` vẫn báo thiếu biến bình thường.
- **Bất biến bắt buộc:** giữ nguyên cơ chế `single-pass` (chỉ tiền xử lý dòng trên `body` gốc trước 1 lượt `replace` duy nhất) để chống nested placeholder injection.

### 4. Định dạng đa khung giờ của `{{week_schedule}}`
- Thống nhất dạng `${timeRange} (${days.join("+")})` (en-dash `–` U+2013, không khoảng trắng quanh `+`), nhiều khung giờ nối bằng `", "`:
  - 1 khung giờ: `"19:00–20:30 (T2+T4)"`
  - Đa khung giờ: `"19:00–20:30 (T2), 20:00–21:30 (T5)"`
- Fallback khi không có buổi dạy hoạt động: `parseSchedule(cls.schedule)` cùng format `HH:MM–HH:MM (T2+T4)`, nếu legacy text thì trả nguyên `cls.schedule.trim()`.

### 5. Thống nhất bộ chọn từ vựng & `data-testid` duy nhất cho Đợt 2B / QA
- Giữ kiến trúc **3 `<optgroup>`** theo `tech-spec.md`:
  1. `scope: "class"` (`Từ vựng của lớp (học viên mở được ngay)`) — duy nhất scope được phép autofill.
  2. `scope: "suggested_pending"` (`Đang gợi ý cho học viên (chờ xác nhận)`) — chỉ chọn tay, kèm cảnh báo `pending_suggestion`.
  3. `scope: "other_org"` (`Nhóm từ vựng khác trong trung tâm (chưa giao cho lớp)`) — chỉ chọn tay, kèm cảnh báo `not_assigned_to_class`.
  - Hỗ trợ cả `group:<id>` và `deck:<id>`. Guard `resolveDeckLessonNumber` không nhầm `"Week 7"` thành `Lesson 7`; format `formatWeeklyVocabEntry` chống lặp tiền tố `Vocabulary`.
- Danh sách **`data-testid` thống nhất duy nhất**:
  - `class-weekly-template-open-btn`
  - `composer-week-select`
  - `composer-week-schedule-hint`
  - `composer-week-empty-notice`
  - `composer-vocab-group-select`
  - `composer-vocab-auto-status`
  - `composer-vocab-empty-hint`
  - `composer-vocab-external-warning`
  - `template-composer-reset-draft-btn`
  - `template-var-group-common`
  - `template-var-group-session`
  - `template-var-group-week`
  - `template-var-chip-week_schedule`
  - `template-var-chip-week_lessons`
  - `template-var-chip-week_vocabulary`
  - `template-var-chip-week_range`
  - `template-editor-sample-preview`

### 6. Props `TemplateComposerModalProps` & Header `ClassSessionsSection`
- Props optional mới trên `TemplateComposerModalProps`:
  - `initialDefaultSlug?: string`
  - `lockedClass?: boolean`
  - `classStudents?: Array<{ id: string; name: string; phone: string; zalo: string }>`
  - `initialWeekAnchorDateISO?: string`
- `weeklyBuckets` **luôn** được tính khi `selectedClass && activeCategory === "daily_lesson"` (kể cả khi đang có `sessionContext`, để chuyển từ buổi lẻ sang mẫu tuần vẫn có đủ danh sách tuần & từ vựng).
- `<Section>` trong `ClassSessionsSection` đổi class sang `"[&>div:first-child]:flex-wrap [&>div:first-child]:gap-y-2.5"`.
- Nút `"Soạn tin lịch tuần"` (`class-weekly-template-open-btn`) đặt đầu cụm `action`, mặc định mở với `initialStudentId={undefined}` (`"Cả lớp (các bạn)"` kể cả lớp 1-1), lazy-mount modal để giữ `0` request nền khi tải trang lớp.

### 7. Pitfall Migration `0140`
- `packages/db/src/migrations/0140_message_template_seed_version.sql` là migration cộng thêm thuần:
  `ALTER TABLE \`message_template_seed\` ADD \`seed_version\` integer DEFAULT 1 NOT NULL;`
- `packages/db/src/migrations/meta/_journal.json` **bắt buộc** đặt `"when": 1797936000000` (lớn hơn `1797849600000` của `0139`, tránh bị migrator bỏ qua im lặng vì đồng hồ ngày `2026-12-20` nhỏ hơn `0139.when`).
- `packages/db/src/migrations/meta/0140_snapshot.json` **bắt buộc** đặt `"prevId": "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"` (trùng `id` của `0139_snapshot.json`) và thêm cột `seed_version` vào `tables.message_template_seed.columns`.
