# Báo cáo Quality Gate độc lập (Đợt 3C — Re-Gate sau polish) — Mẫu tin nhắn lịch học & bài giảng cả tuần (`daily-lesson-weekly-prep`)

- **Dự án:** Teacher OS (`vinh19410/teacher-os`)
- **Worktree / Nhánh:** `/data/projects/teacher-os-feat-weekly-lesson-template` · `feat/weekly-lesson-template`
- **Commit HEAD:** `762cbdfd` (`762cbdfd413ef6669fdd297bb0db763371c30e0c`, nền `origin/develop @ 871ed64c`)
- **Phạm vi kiểm định:** `git diff 871ed64c..762cbdfd` — 4 commit (`4eb250bb`, `218cff29`, `11b266ea`, `762cbdfd`), 20 file thay đổi (`+17,340 / -202`), delta Đợt 3B `git diff 11b266ea..762cbdfd` (5 file, `+112 / -35`), kèm bộ `24` ảnh POT mới tại `plans/reports/weekly-template-pot/`
- **Lịch sử Gate:** Đợt 3 (`11b266ea`) → `CONCERNS` (`0 P0 · 0 P1 · 3 P2 · 3 P3`) ⇒ Đợt 3C (`762cbdfd`) → **`PASS`** (`0 P0 · 0 P1 · 0 P2 · 0 P3`)
- **Ngày kiểm định:** `2026-12-20`
- **Môi trường:** Node `v24.24.0` · pnpm `10.33.1`
- **Tài liệu đối chiếu:** [reconciliation.md](file:///data/projects/teacher-os-feat-weekly-lesson-template/plans/261220-weekly-lesson-template/reconciliation.md) (ưu tiên cao nhất), [po-spec.md](file:///data/projects/teacher-os-feat-weekly-lesson-template/plans/261220-weekly-lesson-template/po-spec.md), [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-lesson-template/plans/261220-weekly-lesson-template/tech-spec.md), [ux-spec.md](file:///data/projects/teacher-os-feat-weekly-lesson-template/plans/261220-weekly-lesson-template/ux-spec.md)

---

## Tóm tắt điều hành

| Hạng mục | Kết quả |
| --- | --- |
| **Phán quyết Quality Gate chính thức** | **`PASS`** |
| **Thống kê phát hiện còn mở** | **`0 P0` · `0 P1` · `0 P2` · `0 P3`** *(đã đóng `6/6` phát hiện từ Đợt 3 tại commit `762cbdfd`: `3 P2`, `3 P3`)* |
| **Truy vết `reconciliation.md`** | `7/7` quyết định **PASS** |
| **Truy vết `po-spec.md` (`AC-1` → `AC-14`)** | `14/14` AC **PASS** |
| **Security / RBAC TOS-17 / Migration `0140` / Deploy-Skew** | **PASS** (0 lỗ hổng, 0 rủi ro mất dữ liệu) |
| **Xác minh độc lập Đợt 3C (`762cbdfd`, 3 cổng tuần tự)** | `3/3` **PASS** (exit 0) — giữ nguyên baseline `8/8` cổng Đợt 3 (`11b266ea`) cho các gói không thay đổi (`@teacher-os/api`, `@teacher-os/db`, `server`) |
| **Kiểm tra trực quan ảnh POT mới (`24/24` ảnh)** | **PASS** (chi tiết `11/11` ảnh đại diện + kiểm chéo `13` ảnh còn lại; `0` toast chồng, `0` cắt chữ select, `0` lỗi hiển thị mới) |

**Lý do nâng cấp phán quyết từ `CONCERNS` lên `PASS`:** Đối chiếu `git diff 11b266ea..762cbdfd` (5 file, `+112 / -35`) xác nhận commit polish Đợt 3B đã đóng triệt để cả `6/6` mục (`P2-1`, `P2-2`, `P2-3`, `P3-1`, `P3-2`, `P3-3`) đúng spec và không gây hồi quy. Cả `3/3` cổng kiểm chứng độc lập trên `762cbdfd` (`web test` 4 file / `72` tests, `web check-types`, `biome check` 5 file) đều **PASS** (exit `0`), kế thừa baseline `8/8` cổng Đợt 3 cho phần `api`/`db`/`server` không đổi. Kiểm tra trực quan bộ `24/24` ảnh POT mới sạch (chụp lúc `16:03–16:04 UTC`) xác nhận hết hoàn toàn cắt chữ select, mục thứ 4 tự cuộn gọn trong khung nhìn trên `375px`/`768px`, nhìn trọn nội dung mẫu tuần (`Vocabulary` + câu nhắc cuối) trên `1440px`, `0/24` toast chồng và `0` lỗi hiển thị mới. Đủ điều kiện chuyển Đợt 4 (mở PR & Staging QC).

---

## 1. Ma trận truy vết yêu cầu (Traceability Matrix)

### 1.1. Đối chiếu 7 Quyết định trong `reconciliation.md` (7/7 PASS)

| Mã | Nội dung quyết định | Bằng chứng code & test thực tế | Trạng thái |
| --- | --- | --- | :---: |
| **QĐ-1** | Mẫu thứ 10 `daily-lesson-weekly-prep`: `category: "daily_lesson"`, `sortOrder: 3`, `seedVersion: 2` (`CURRENT_MESSAGE_TEMPLATE_SEED_VERSION = 2`), tổng `9 → 10` (`daily_lesson: 3 → 4`), giữ nguyên 100% `title` (`"Gửi lịch học & bài giảng cả tuần"`), `description`, `body` (emoji `⏰`, `🔗`, khoảng trắng dòng, câu nhắc in hoa). | [message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts#L42-L438), [message-template-contracts.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.test.ts#L40-L120) | **PASS** |
| **QĐ-2** | 4 biến tuần mới (`categories: ["daily_lesson"]`, catalog `23 → 27`, nhóm `daily_lesson: 11 → 15`): `week_schedule`, `week_lessons`, `week_vocabulary`, `week_range` đúng `token`, `label`, `sampleValue`; `template-var-group-week` đủ 4 chip; thẻ mẫu trên `/templates` hiển thị đúng `5/5` pill biến (không `+N biến`); hoãn `vocab_group_name`/`vocab_group_link` theo ADR-3. | [message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts#L221-L250), [template-editor-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-editor-modal.tsx#L329-L353), ảnh `weekly-template-editor-daily-vars-1440-light.png`, `weekly-template-editor-sample-preview-1440-light.png` & `weekly-template-templates-grid-10-1440-light.png` | **PASS** |
| **QĐ-3** | Cơ chế ẩn `{{week_vocabulary}}` trong `renderMessageTemplate(body, values, options?)`: hỗ trợ cả `omitKeys` (xóa standalone + inline = `""`, không vào `missingKeys`) và `omitStandaloneKeys` (chỉ xóa dòng khớp `/^[ \t]*\{\{\s*([a-z0-9_]+)\s*\}\}[ \t]*$/`, inline rỗng vẫn giữ token & vào `missingKeys`), tương thích ngược 100% và giữ bất biến `single-pass`. Composer truyền `omitKeys` khi chọn `"none"`, `omitStandaloneKeys` khi `auto` không khớp (đã chọn lớp), không truyền `options` khi chưa chọn lớp. | [message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts#L455-L535), [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx) | **PASS** |
| **QĐ-4** | Định dạng `{{week_schedule}}`: `${timeRange} (${days.join("+")})` (en-dash `–`, không khoảng trắng quanh `+`), đa khung giờ nối bằng `", "`, fallback `parseSchedule(cls.schedule)` cùng format (ánh xạ 0-based `days`) và giữ nguyên chuỗi legacy tự do. | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts#L298-L336), [weekly-template-context.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.test.ts) | **PASS** |
| **QĐ-5** | Bộ chọn từ vựng 3 `<optgroup>` (`class`, `suggested_pending`, `other_org`), hỗ trợ `group:<id>` & `deck:<id>`, autofill chặt trên `scope: "class"`, guard `resolveDeckLessonNumber` không nhầm `"Week 7"` / `"Tuần 7"` thành Lesson 7, `formatWeeklyVocabEntry` chống lặp tiền tố `Vocabulary` / `Vocab` / `Từ vựng`; xác nhận đủ **17/17 `data-testid` thống nhất**. | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts), [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx), [template-editor-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-editor-modal.tsx#L276-L408), [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx) | **PASS** |
| **QĐ-6** | Đủ 4 prop optional trên `TemplateComposerModalProps` (`initialDefaultSlug`, `lockedClass`, `classStudents`, `initialWeekAnchorDateISO`); `weeklyBuckets` luôn tính khi `selectedClass && activeCategory === "daily_lesson"` (không chặn bởi `sessionContext`); `<Section className="[&>div:first-child]:flex-wrap [&>div:first-child]:gap-y-2.5">`; nút `"Soạn tin lịch tuần"` đứng đầu cụm `action`, mặc định `initialStudentId={undefined}` (`"Cả lớp (các bạn)"`), lazy-mount `0` request nền. | [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx#L73-L88), [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L396-L404) | **PASS** |
| **QĐ-7** | Migration `0140`: SQL thuần cộng thêm `ALTER TABLE \`message_template_seed\` ADD \`seed_version\` integer DEFAULT 1 NOT NULL;`; `_journal.json` đặt `idx: 140`, `when: 1797936000000` (`> 0139.when: 1797849600000`); `0140_snapshot.json` đặt `prevId: "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"` khớp `0139_snapshot.json.id` và chỉ bổ sung cột `seed_version`. | [0140_message_template_seed_version.sql](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/migrations/0140_message_template_seed_version.sql), [_journal.json](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/migrations/meta/_journal.json), [0140_snapshot.json](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/migrations/meta/0140_snapshot.json), [message-templates.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/message-templates.test.ts#L964-L1046) | **PASS** |

**Kiểm chứng danh sách 17/17 `data-testid` theo QĐ-5:**
- `class-weekly-template-open-btn`, `composer-week-select`, `composer-week-schedule-hint`, `composer-week-empty-notice`, `composer-vocab-group-select`, `composer-vocab-auto-status`, `composer-vocab-empty-hint`, `composer-vocab-external-warning`, `template-composer-reset-draft-btn`, `template-var-group-common`, `template-var-group-session`, `template-var-group-week`, `template-var-chip-week_schedule`, `template-var-chip-week_lessons`, `template-var-chip-week_vocabulary`, `template-var-chip-week_range`, `template-editor-sample-preview` — đều có mặt đúng tên trong diff thực tế.

### 1.2. Đối chiếu `AC-1` → `AC-14` (`po-spec.md`, ưu tiên `reconciliation.md`)

| AC | Tóm tắt yêu cầu | Code / File thực tế | Test & Bằng chứng kiểm chứng | Trạng thái |
| --- | --- | --- | --- | :---: |
| **AC-1** | Mẫu mặc định `daily-lesson-weekly-prep`, `daily_lesson`, `sortOrder = 3`, nâng `9 → 10` (`daily_lesson: 3 → 4`), giữ nguyên `CHECK` DB, bổ sung 4 biến tuần *(đối chiếu QĐ-2 trong `reconciliation.md`: thêm `week_range` so với bản PO gốc 3 biến)* chỉ thuộc `["daily_lesson"]`. | [message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts), [message-template.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/schema/message-template.ts) | `message-template-contracts.test.ts` (10/10, baseline Đợt 3), `templates/index.test.tsx` (8/8, Đợt 3C) | **PASS** |
| **AC-2** | Giữ nguyên 100% câu chào, emoji `⏰` & `🔗`, dòng tiêu đề, `Lesson N: <url>`, `Vocabulary (<Name>): <url>`, dòng trống và câu nhắc in hoa cuối. | [message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts) | `message-template-contracts.test.ts`, `$classId.sessions.test.tsx` (46/46), `templates/index.test.tsx` (8/8), ảnh `composer-full-1440-{light,dark}.png` | **PASS** |
| **AC-3** | Tự tạo `{{week_schedule}}` dạng `HH:MM–HH:MM (T2+T4)` (đa khung giờ nối `", "`), loại `holiday`/`cancelled`/`excused_shift`/`shiftedAway`, fallback `cls.schedule`. | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts#L154-L177), [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts#L303-L336) | `weekly-template-context.test.ts` (12/12, Đợt 3C: single slot, 2–3 days, makeup, multi-range, `parseSchedule`, legacy free text) | **PASS** |
| **AC-4** | Mặc định chọn tuần ISO chứa buổi hoạt động sớm nhất `dateISO >= todayVN` (fallback tuần cuối), liệt kê `Lesson <s.index>: <url>` tăng dần qua `buildStudentClassSessionUrl` fail-closed. | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts#L238-L260), [student-portal-url.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/student-portal-url.ts) | `weekly-template-context.test.ts` (12/12, bao gồm fail-closed `"../bad"`, `supportsSessionLinks: false`, dedupe ngày, fallback `Buổi dd/MM`) | **PASS** |
| **AC-5** | Nhận diện `{{week_vocabulary}}` 2 tầng, không tự chọn nhóm rỗng/lớp khác, chặn nhầm `week`/`tuần` với `session.index`, ưu tiên `vocabGroup` trước `vocabDeck` *(theo QĐ-5 `reconciliation.md` & ADR-5 `tech-spec.md`: khóa chặt autofill trên `scope: "class"` và dùng `weekOrdinal` vì `KernelSnapshot.vocabSuggestions` chỉ trả `status = 'pending'`)*. | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts), [snapshot.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/snapshot.ts#L468-L484) | `weekly-template-context.test.ts` (12/12: Tầng 1 dedupe/multi-group/deck fallback/Week 7 guard; Tầng 2 title/module week/ordinal/ungrouped; chặn pending/other_org/empty) | **PASS** |
| **AC-6** | Cung cấp dropdown **Tuần học** + **Nhóm từ vựng** (natural sort `WEEK 2` trước `WEEK 10`), luôn có `"Không kèm từ vựng"`; lược bỏ gọn `{{week_vocabulary}}` không để dòng trống thừa, không đưa vào `missingKeys` *(dùng `omitKeys` khi chọn tay `"none"`, `omitStandaloneKeys` khi `auto` không khớp theo QĐ-3)*. | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts#L270-L302), [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx) | `weekly-template-context.test.ts` (12/12, gồm cả `crossYear` & `zeroIndex`), `$classId.sessions.test.tsx` (46/46), `message-template-contracts.test.ts`, ảnh `composer-no-vocab-and-reset-1440-light.png` | **PASS** |
| **AC-7** | Giữ nguyên `single-pass` trong `renderMessageTemplate` chống nested placeholder injection; tương thích ngược 100% khi không truyền `options`. | [message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts#L455-L535) | `message-template-contracts.test.ts` (6 case biên `omitKeys` + `omitStandaloneKeys` + nested injection, baseline Đợt 3) | **PASS** |
| **AC-8** | Điểm vào 1 — Nút `"Soạn tin lịch tuần"` ở header `ClassSessionsSection`: ẩn khi rỗng/legacy/projected/toàn hủy; lazy-fetch khi bấm; mặc định `daily-lesson-weekly-prep`, lớp hiện tại, tuần sắp tới, `"các bạn"`; đóng modal khi đổi `cls.id`. | [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L396-L404) | `$classId.sessions.test.tsx` (46/46, Đợt 3C; tái sử dụng `isActiveWeeklySession` theo `P3-2`) | **PASS** |
| **AC-9** | Điểm vào 2 — Mở `"Soạn tin"` từ buổi lẻ rồi chuyển sang mẫu tuần: chuyển sang bộ chọn tuần + từ vựng, ẩn banner buổi lẻ, neo đúng `startOfWeekMonday(sessionContext.dateISO)`; quay lại mẫu buổi lẻ khôi phục banner. | [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx) | `$classId.sessions.test.tsx` (`anchors weekly select to the single session week...`) | **PASS** |
| **AC-10** | Điểm vào 3 — Mở mẫu tuần từ `/templates`: ban đầu disabled select tuần/từ vựng & hiện `missingKeys`; chọn lớp tự chọn tuần mặc định & autofill đầy đủ. | [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx), [templates-workspace.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/templates-workspace.tsx) | `templates/index.test.tsx` (8/8, Đợt 3C), ảnh `composer-from-templates-empty-1440-light.png` | **PASS** |
| **AC-11** | Sửa tay bật `isManualEdit` bảo vệ bản nháp & hiện nút `"Đặt lại theo mẫu"`; đổi select/mẫu reset bản nháp; nút sao chép copy `draftText.trim()` & cập nhật vùng `aria-live="polite"`. | [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx) | `$classId.sessions.test.tsx` (46/46), `templates/index.test.tsx` (8/8), ảnh `composer-no-vocab-and-reset-1440-light.png` | **PASS** |
| **AC-12** | Rollout `seed_version` (`v1 → v2` & legacy org): nâng `seed_version = 2`, chỉ chèn mẫu `seedVersion > 1` với `ON CONFLICT DO NOTHING`, giữ `seededAt`, không hồi sinh mẫu v1 đã xóa, không ghi đè mẫu v1 đã sửa, xóa v2 sau rollout không mọc lại. | [message-templates.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/lib/message-templates.ts#L82-L185) | `message-templates.test.ts` (13/13, baseline Đợt 3 — không đổi trong `11b266ea..762cbdfd`) | **PASS** |
| **AC-13** | `POST /api/message-templates/reset-defaults`: `missing_only` bổ sung mẫu thiếu (v1 + v2) giữ nguyên mẫu đã sửa/tự tạo; `restore_all` khôi phục mẫu mặc định theo `category` được phép, giữ nguyên mẫu tự tạo. | [message-templates.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/lib/message-templates.ts#L254-L312), [message-templates.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/message-templates.ts#L194-L220) | `message-templates.test.ts` (baseline Đợt 3) | **PASS** |
| **AC-14** | RBAC TOS-17 & multi-tenant: `ta` xem/copy được mẫu tuần nhưng `403` mọi thao tác ghi/khôi phục; `class_teacher` & `ta` bị chặn `403` hoàn toàn nhóm `tuition`; cô lập chặt theo `ctx.orgId`. | [message-templates.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/message-templates.ts), [role.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/auth/src/role.ts#L365-L406) | `message-templates.test.ts` (full matrix `401`/`403` + cross-org + `ta` first call on new/v1 org, baseline Đợt 3) | **PASS** |

---

## 2. Kiểm toán Security / NFR / Migration / Deploy-Skew & E2E Code

| Hạng mục kiểm toán | Kết quả | Chi tiết xác minh |
| --- | :---: | --- |
| **Single-pass `renderMessageTemplate` & Nested Placeholder Injection** | **PASS** | Bước 1 tiền xử lý dòng chỉ chạy trên `body` gốc trước 1 lượt `preprocessed.replace(PLACEHOLDER_REGEX, ...)`. Dữ liệu chứa `{{week_vocabulary}}` trong `values` không bị quét lại hoặc bị xóa nhầm ở cả `omitKeys` lẫn `omitStandaloneKeys`. Khi bỏ qua `options`, hành vi giữ nguyên 100%. *(Không đổi trong `11b266ea..762cbdfd`.)* |
| **Migration `0140` & Chuỗi metadata** | **PASS** | SQL thuần cộng thêm (`ALTER TABLE \`message_template_seed\` ADD \`seed_version\` integer DEFAULT 1 NOT NULL;`), không rebuild bảng hay khóa lâu. [flat-migrations.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/infra/src/flat-migrations.ts) tự động copy mọi file `.sql`. `_journal.json` có `when: 1797936000000 > 1797849600000`. `0140_snapshot.json` nối đúng `prevId: "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"`. [feedback-migration.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/feedback-migration.test.ts#L42-L47) đã thêm `applyAfter(client, findMigration("0139_"))` trước `/readyz`. *(Không đổi trong `11b266ea..762cbdfd`.)* |
| **An toàn Deploy-Skew & Concurrent Upgrade `v1 → v2`** | **PASS** | 3 pha an toàn: DB `0140` + Worker cũ → SQLite tự điền `DEFAULT 1`; Worker mới → `db.batch` nâng `seed_version = 2` kèm điều kiện `WHERE seed_version < 2` và `ON CONFLICT DO NOTHING` theo `(org_id, default_slug)`; rollback Worker cũ → DTO không đổi. *(Không đổi trong `11b266ea..762cbdfd`.)* |
| **RBAC TOS-17 & Cô lập tổ chức** | **PASS** | Mọi truy vấn API `/api/message-templates` khóa theo `ctx.orgId`. `ta` bị `403` mọi route ghi. `class_teacher` & `ta` bị `403` nhóm `tuition`; `reset-defaults` không truyền `category` giới hạn ở `NON_FINANCE_TEMPLATE_CATEGORIES`. *(Không đổi trong `11b266ea..762cbdfd`.)* |
| **Fail-closed URL, Scope Guard & Prefixes** | **PASS** | `buildStudentClassSessionUrl`, `buildStudentVocabGroupUrl`, `buildStudentVocabDeckUrl` ([student-portal-url.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/student-portal-url.ts)) chặn control/bidi chars, `..`, `/`, `\`, `?`, `#`, ngày lịch sai, origin không hợp lệ. Autofill chỉ xét `scope: "class"`; `suggested_pending` & `other_org` chỉ chọn tay kèm banner cảnh báo amber. `ClassSessionsSection` nay tái sử dụng trực tiếp `isActiveWeeklySession` (`P3-2`). |
| **Accessibility (`aria-live="polite"`)** | **PASS** | Duy nhất 1 vùng `aria-live="polite"` (`template-composer-copy-live`, `sr-only`) trong `TemplateComposerModal`; `$classId.sessions.test.tsx` (`46/46`, Đợt 3C) assert `dialog.querySelectorAll('[aria-live="polite"]')` dài `1`. `useEffect` cuộn mục đang chọn tại `template-composer-modal.tsx` có guard `typeof window === "undefined"` và cleanup `removeEventListener("resize", ...)`. |
| **Rà code [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts)** | **PASS** | Đã sửa `waitForToastsToClear` (L147–151) sang `expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 8_000 }).catch(() => {})`, bổ sung gọi trước `editor-daily-vars-1440-light.png` (L397), thêm `window.scrollTo(0, 0)` trước cả 5 ảnh `templates-grid-10-*` (L339–357), chụp thêm `editor-sample-preview-1440-light.png` rồi cuộn lại `template-editor-category` trước khi chụp `375-light` (L399–409), và thêm `expect.poll(...)` kiểm tra bounding rect mục đang chọn nằm trọn trong `ul` ở `375×812` Light (L635–647) & Dark (L664–676). |

---

## 3. Bằng chứng thực chạy độc lập (TUẦN TỰ)

Tất cả lệnh chạy tuần tự (không chạy full E2E suite theo quy tắc tiết kiệm RAM trong [AGENTS.md](file:///data/projects/teacher-os-feat-weekly-lesson-template/AGENTS.md)):

### 3.1. Cổng Re-Gate Đợt 3C trên commit `762cbdfd` (3/3 PASS)

| # | Lệnh kiểm chứng | Exit | Kết quả |
| :-: | --- | :-: | --- |
| 1 | `pnpm --filter web test src/lib/weekly-template-context.test.ts src/lib/template-context.test.ts src/routes/_auth/templates/index.test.tsx 'src/routes/_auth/classes/$classId.sessions.test.tsx'` | `0` | **PASS** — `Test Files 4 passed (4)` · `Tests 72 passed (72)` (`template-context.test.ts`: `6`, `weekly-template-context.test.ts`: `12`, `templates/index.test.tsx`: `8`, `$classId.sessions.test.tsx`: `46`) · `11.04s` |
| 2 | `pnpm --filter web check-types` (`tsc --noEmit`) | `0` | **PASS** — `52s` |
| 3 | `pnpm exec biome check apps/web/src/lib/weekly-template-context.ts apps/web/src/lib/weekly-template-context.test.ts apps/web/src/components/templates/template-composer-modal.tsx apps/web/src/components/class-detail/class-sessions-section.tsx apps/e2e/specs/message-templates.spec.ts` | `0` | **PASS** — `Checked 5 files in 57ms. No fixes applied.` |

**Đoạn log rút gọn xác thực Đợt 3C:**
```text
# [1] web targeted tests (@ 762cbdfd)
✓ src/lib/template-context.test.ts (6 tests) 24ms
✓ src/lib/weekly-template-context.test.ts (12 tests) 34ms
✓ src/routes/_auth/templates/index.test.tsx (8 tests) 1768ms
✓ src/routes/_auth/classes/$classId.sessions.test.tsx (46 tests) 4698ms
Test Files  4 passed (4)
Tests  72 passed (72)
Duration  11.04s

# [2] web check-types (@ 762cbdfd)
tsc --noEmit → exit 0 (52s)

# [3] biome check (@ 762cbdfd, read-only, 5 changed files)
Checked 5 files in 57ms. No fixes applied.
```

### 3.2. Cổng Baseline Đợt 3 trên commit `11b266ea` (8/8 PASS — không đổi phạm vi `api`/`db`/`server` trong `11b266ea..762cbdfd`)

| # | Lệnh kiểm chứng | Exit | Kết quả |
| :-: | --- | :-: | --- |
| 1 | `pnpm --filter @teacher-os/api test` | `0` | **PASS** — `Test Files 76 passed (76)` · `Tests 923 passed \| 1 skipped (924)` (`src/message-template-contracts.test.ts`: `10/10`) · `11.80s` |
| 2 | `pnpm --filter server test src/routes/message-templates.test.ts src/study-pack-migration.test.ts src/feedback-migration.test.ts` | `0` | **PASS** — `Test Files 3 passed (3)` · `Tests 21 passed (21)` (`message-templates.test.ts`: `13`, `study-pack-migration.test.ts`: `5`, `feedback-migration.test.ts`: `3`) · `14.23s` |
| 3 | `pnpm --filter web test src/lib/weekly-template-context.test.ts src/lib/template-context.test.ts src/routes/_auth/templates/index.test.tsx 'src/routes/_auth/classes/$classId.sessions.test.tsx' src/routes/code-splitting-guard.test.ts src/routes-matcher.test.ts src/routes/_auth/route-loaders.test.ts` | `0` | **PASS** — `Test Files 7 passed (7)` · `Tests 146 passed (146)` · `12.42s` |
| 4 | `pnpm --filter @teacher-os/api check-types` (`tsc -b`) | `0` | **PASS** |
| 5 | `pnpm --filter @teacher-os/db check-types` (`tsc --noEmit`) | `0` | **PASS** |
| 6 | `pnpm --filter server check-types` (`tsc -b`) | `0` | **PASS** |
| 7 | `pnpm --filter web check-types` (`tsc --noEmit`) | `0` | **PASS** |
| 8 | `pnpm exec biome check` (read-only trên 17 file `.ts`/`.tsx` từ `git diff --name-only 871ed64c..11b266ea`) | `0` | **PASS** — `Checked 17 files in 133ms. No fixes applied.` |

---

## 4. Đánh giá trực quan bộ `24/24` ảnh POT mới (`plans/reports/weekly-template-pot/`, chụp `16:03–16:04 UTC`)

Đã xem trực tiếp độ phân giải cao toàn bộ `11/11` ảnh đại diện theo yêu cầu và kiểm chéo `13` ảnh còn lại (`24/24` ảnh sạch, **`0/24` toast chồng**, **`0` lỗi hiển thị mới**):

| Nhóm màn hình & Danh sách ảnh | Số ảnh | Kết quả trực quan |
| --- | :-: | --- |
| **`ClassSessionsSection` header** (`sessions-btn-{1440-light,1440-dark,768-light,375-light,375-dark}.png`) | `5` | **PASS:** Nút `"Soạn tin lịch tuần"` đứng đầu, wrap gọn trên mọi viewport, `0` tràn ngang, tương phản Light/Dark tốt, `0` toast chồng. |
| **`TemplateComposerModal`** (`composer-full-{1440-light,1440-dark,768-light,375-light,375-dark}.png`, `composer-external-vocab-1440-light.png`, `composer-no-vocab-and-reset-1440-light.png`, `composer-from-templates-empty-1440-light.png`, `message-templates-composer-1440-light.png`) | `9` | **PASS:** Select `"Tuần học"` hiển thị trọn **`21–27/12 · Lesson 1–2 (2b)`** và `"Nhóm từ vựng"` hiển thị trọn **`Tự động theo tuần`** ở mọi viewport (hết hoàn toàn cắt chữ). Trên `375×812` Light & Dark, mục thứ 4 (`Gửi lịch học & bài giảng cả tuần`) tự cuộn nằm trọn trong `ul` (`max-h-72`); trên `768×1024` hiển thị trọn đủ 4 mục không xén viền đáy. Trên `1440×900` Light/Dark (kể cả khi có banner amber `composer-external-vocab-1440-light.png`) và `768×1024`, textarea mẫu tuần hiển thị trọn 100% nội dung gồm **`Vocabulary (WEEK 1)` + câu nhắc in hoa cuối** không cần cuộn. Chế độ `"Không kèm từ vựng"` xóa sạch dòng không để dòng trống thừa, mở từ `/templates` chưa chọn lớp disable 2 select & hiện đúng `missingKeys`, composer hóa đơn zero-regression. |
| **`TemplateEditorModal` (`daily_lesson`)** (`editor-daily-vars-{1440-light,1440-dark,375-light,375-dark}.png`, `editor-sample-preview-1440-light.png`) | `5` | **PASS:** `0` toast chồng. 3 cụm chip biến (`Thông tin chung` 4, `Theo từng buổi học` 7, `Theo tuần học` 4) rõ nét Light/Dark, không tràn ngang `375px`. Ảnh mới `editor-sample-preview-1440-light.png` hiện trọn khối `"Xem trước với dữ liệu ví dụ"` đủ 4 biến mẫu tuần (`19:00–20:30 (T2+T4)`, `Lesson 20/21`, `Vocabulary (WEEK 7)`, `21–27/12`). |
| **`/templates` lưới 10 thẻ** (`templates-grid-10-{1440-light,1440-dark,768-light,375-light,375-dark}.png`) | `5` | **PASS:** Cả 5 ảnh mở sạch từ đầu trang (`window.scrollTo(0, 0)`), `0` toast chồng, hiện rõ tiêu đề `"Mẫu tin nhắn"`, nút khôi phục/tạo mới, chip đếm `Tất cả 10` / `Gửi học phí 3` / `Xin feedback 3` / `Gửi bài học daily 4`, lưới 3/2/1 cột không tràn ngang. |

**Danh sách `11/11` ảnh đại diện Đợt 3C đã kiểm tra chi tiết (độ phân giải cao):**
- `weekly-template-composer-full-1440-light.png` — **PASS**
- `weekly-template-composer-full-1440-dark.png` — **PASS**
- `weekly-template-composer-full-768-light.png` — **PASS**
- `weekly-template-composer-full-375-light.png` — **PASS**
- `weekly-template-composer-full-375-dark.png` — **PASS**
- `weekly-template-templates-grid-10-1440-light.png` — **PASS**
- `weekly-template-templates-grid-10-768-light.png` — **PASS**
- `weekly-template-templates-grid-10-375-light.png` — **PASS**
- `weekly-template-editor-daily-vars-1440-light.png` — **PASS**
- `weekly-template-editor-daily-vars-375-light.png` — **PASS**
- `weekly-template-editor-sample-preview-1440-light.png` — **PASS**

---

## 5. Lịch sử đối soát & đóng 6 phát hiện từ Đợt 3 tại Đợt 3B (`11b266ea..762cbdfd`)

| Mã | Mức độ gốc | Phạm vi file | Thay đổi tại `762cbdfd` | Bằng chứng xác minh lại (Đợt 3C) | Trạng thái |
| --- | :---: | --- | --- | --- | :---: |
| **`P2-1`** | **P2** | [weekly-template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.ts#L270-L302), [weekly-template-context.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/weekly-template-context.test.ts), [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx#L1056) | Rút gọn `formatWeeklyBucketOptionLabel` thành `${weekRangeLabel} · Lesson ${lessonSpan} (${count}b)` (fallback `${weekRangeLabel} (${count}b)`), thêm test `crossYear` + `zeroIndex`; rút gọn `<option value="auto">` thành `"Tự động theo tuần"`. | `weekly-template-context.test.ts` `12/12` pass; ảnh `composer-full-{1440,768,375}-{light,dark}.png` hiển thị trọn `21–27/12 · Lesson 1–2 (2b)` và `Tự động theo tuần`. | **`CLOSED`** |
| **`P2-2`** | **P2** | [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx#L162), [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx#L245-L260), [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx#L862-L875), [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts#L635-L676) | Thêm `selectedTemplateBtnRef` + `useEffect` gọi `el.scrollIntoView({ block: "nearest" })` khi mở/đổi `selectedTemplate?.id` và lắng nghe `window.resize` (có cleanup); đổi `<ul>` sang `max-h-72 ... p-0.5`, thêm `scroll-my-1`; thêm `expect.poll(...)` assert bounding rect mục đang chọn nằm trọn trong `ul` ở `375×812` Light & Dark. | Ảnh `composer-full-375-{light,dark}.png` thấy trọn mục thứ 4 trong `ul`; `composer-full-768-light.png` trọn viền đáy 4 thẻ. | **`CLOSED`** |
| **`P2-3`** | **P2** | [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts#L147-L151), [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts#L397) | Sửa `waitForToastsToClear` sang `expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 8_000 }).catch(() => {})` và bổ sung gọi trước `editor-daily-vars-1440-light.png`. | Kiểm tra trực quan `24/24` ảnh POT mới: **`0/24` ảnh dính toast chồng**. | **`CLOSED`** |
| **`P3-1`** | **P3** | [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx#L1246-L1250) | Đổi preview `Textarea` sang `rows={isWeeklyTemplate ? 14 : 9}` và class `isWeeklyTemplate ? "h-auto min-h-80" : "min-h-48"`. | Ảnh `composer-full-{1440-light,1440-dark,768-light}.png` và `composer-external-vocab-1440-light.png` hiện trọn `Vocabulary (WEEK 1)` + câu nhắc in hoa cuối không cần cuộn. | **`CLOSED`** |
| **`P3-2`** | **P3** | [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L78), [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L396-L404) | Tái sử dụng trực tiếp `isActiveWeeklySession(s, cls.id, holidayShifts) && s.index > 0 && buildStudentClassSessionUrl(cls.id, s.dateISO) !== null`. | `$classId.sessions.test.tsx` `46/46` pass; single source of truth với `weekly-template-context.ts`. | **`CLOSED`** |
| **`P3-3`** | **P3** | [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts#L339-L357), [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts#L399-L409) | Thêm `window.scrollTo(0, 0)` trước cả 5 ảnh `templates-grid-10-*` và chụp thêm `weekly-template-editor-sample-preview-1440-light.png` (tổng bộ POT `23 → 24` ảnh), sau đó cuộn lại `template-editor-category` trước khi chụp `375-light`. | Ảnh `templates-grid-10-{1440,768,375}-light.png` & dark mở từ đầu trang; `editor-sample-preview-1440-light.png` hiện đủ 4 biến mẫu tuần. | **`CLOSED`** |

**Phát hiện còn mở sau Đợt 3C:** **`0`** (**`0 P0 · 0 P1 · 0 P2 · 0 P3`**).

---

## 6. Quyết định Gate & Phạm vi chưa kiểm chứng

- **Phán quyết chính thức:** **`PASS`** (**`0 P0 · 0 P1 · 0 P2 · 0 P3`**).
- **Kết luận phát hành:** Đã đáp ứng đầy đủ tiêu chí chất lượng, truy vết yêu cầu (`7/7` quyết định `reconciliation.md`, `14/14` AC), bảo mật/RBAC/migration `0140`/deploy-skew, `3/3` cổng xác minh Đợt 3C (cùng baseline `8/8` cổng Đợt 3) và `24/24` ảnh POT sạch sau polish `762cbdfd`. Đủ điều kiện chuyển Đợt 4 (mở PR & Staging QC).

### Phạm vi chưa kiểm chứng trực tiếp trong Đợt 3C
- Chưa chạy lại Playwright E2E live (theo yêu cầu không chạy full E2E suite trong Đợt 3C; đã kiểm chứng tĩnh `git diff` trên [message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts), kiểm tra trực quan `24/24` ảnh POT mới chụp lúc `16:03–16:04 UTC` sau `762cbdfd`, và ghi nhận kết quả chạy lẻ `specs/message-templates.spec.ts` `1 passed` do Đợt 3B báo cáo).
- Chưa chạy `pnpm design:compare` và chưa kiểm thử trên môi trường Staging live (thuộc Đợt 4 / Staging QC).
