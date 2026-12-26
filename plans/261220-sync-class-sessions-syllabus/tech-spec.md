# Đặc tả Kỹ thuật (Tech Spec) — Đồng bộ buổi học thực tế theo giáo trình mới trên lớp đang học dở

- **Feature / Nhánh:** `feat/sync-class-sessions-syllabus` (nền `origin/develop @ 87f91720`)
- **Worktree:** `/data/projects/teacher-os-feat-sync-class-sessions-syllabus`
- **Tác giả:** Khoa (System Architect)
- **Ngày lập:** `2026-12-20`
- **Trạng thái:** `Wave 1 — Ready for Wave 2 Implementation & PO/UX/QA Sign-off`
- **Tài liệu liên quan trong cùng thư mục:**
  - `plans/261220-sync-class-sessions-syllabus/po-spec.md` (`BR-SYN-001..012`, `AC-1..AC-20`)
  - `plans/261220-sync-class-sessions-syllabus/ux-spec.md` (Phần 0..7)
  - Tiền lệ kỹ thuật đã đối chiếu: `plans/261113-700-sync-class-curriculum/plan.md` (`#700`), `plans/261126-1447-overwrite-manual-sessions-on-curriculum-import/plan.md` (`#995`), `plans/261218-duplicate-syllabus/tech-spec.md`
- **Mã nguồn đã đọc & xác minh trực tiếp:**
  - `apps/server/src/routes/syllabus.ts` (`syncCurriculumHandler`, `importCurriculumHandler`, `computeOverwriteHash`, `backfillStuckEnrollments`, `MANUAL_DATE_CAS_CHUNK`)
  - `apps/server/src/lib/syllabus-curriculum.ts` (`buildSyncBatch`, `buildTreeInsertStatements`, `flattenSyllabusLessons`, `selectTemplateTree`, `MAX_IMPORT_NODES`, `findClassCurriculum`, `findTemplate`, `findExistingMaterialIds`)
  - `apps/server/src/routes/enrollment-activation.ts` (`materializeScheduleForEnrollment`, `loadClassHolidays`, `loadClassShifts`, `loadClassCancels`)
  - `apps/server/src/routes/kernel.ts` (`lessonStatusAction`, công thức `sessionPackage.total`)
  - `apps/server/src/routes/holidays.ts` (ràng buộc hoàn tác `holiday_session_shift` / `holiday_session_cancel` TOS-13)
  - `apps/server/src/lib/zoom/session-zoom-service.ts` (`syncZoomMeetingsAfterReschedule`, `liveR2RecordingSql`, `nonLiveR2RecordingSql`, `hasLiveR2Recording`)
  - `apps/server/src/lib/class-start-date-reschedule.ts` (`applyClassStartDateChange`, mẫu CAS & chunking D1)
  - `apps/server/src/lib/feedback/trigger-engine.ts` (quy tắc `effectiveFromMs` chống spam ngược)
  - `apps/server/src/class-status.test.ts` (test `#700` pure sync trên lớp tạm dừng)
  - `packages/api/src/curriculum-overwrite.ts`, `packages/api/src/class-start-date.ts`, `packages/api/src/holiday-plan.ts`, `packages/api/src/absence-shift.ts`, `packages/api/src/vietnam-date.ts`, `packages/api/src/skeleton.ts`, `packages/api/src/contracts.ts`
  - `packages/auth/src/role.ts` (`canManageClassStatus`)
  - `packages/db/src/schema/` (`class.ts`, `syllabus.ts`, `lesson.ts`, `session-package.ts`, `organization-holiday.ts`, `material.ts`, `class-assignment.ts`, `class-session-meeting.ts`, `enrollment.ts`, `class-session.ts`)
  - `apps/web/src/lib/class-sessions.ts` (`isNonTeachingBucket`), `apps/web/src/components/modals/sync-curriculum-modal.tsx`, `apps/web/src/components/class-detail/curriculum-management-section.tsx`, `apps/web/src/components/class-detail/class-sessions-manage-modal.tsx`, `apps/web/src/lib/data-actions.ts`, `apps/web/src/lib/repos/kernel.ts`

> [!NOTE]
> Tài liệu dành cho repo public: **không** chứa UUID lớp/tổ chức thật, email, số điện thoại hay PII. Toàn bộ định danh như `cl-demo-01`, `org-demo-1`, `tpl-demo-a`, `tpl-demo-b`, `sy-copy-01`, `enr-demo-1`, `les-demo-1`, `hol-demo-1`, `mtg-demo-1`, `2027-01-12` đều là dữ liệu minh họa giả lập.

---

## 0. Tóm tắt Phạm vi, Xác nhận 0 DB Migration & Bảng ADRs (`ADR-1..ADR-10`)

### 0.1. Tóm tắt 2 luồng sử dụng hợp nhất

| Luồng | Mục đích | Endpoint & Chế độ | Payload chính |
|---|---|---|---|
| **Luồng 1** *(Class copy → buổi học thực tế)* | Đồng bộ lịch buổi học thực tế, `syllabus_lesson.status`, `class.sessions_total`, và `session_package.total` trực tiếp theo bản sao giáo trình hiện tại của lớp (`syllabus.class_id = :classId`). | `POST /api/classes/:id/curriculum/sync-sessions` (`mode: "preview" \| "apply"`, `source: "class-copy"`) | Preview: `{ mode: "preview", source: "class-copy", markPastCompleted?: boolean }` · Apply: `{ mode: "apply", source: "class-copy", markPastCompleted?: boolean, syncHash }` |
| **Luồng 2** *(Template → class copy + tùy chọn đồng bộ buổi thực tế nguyên tử)* | Cập nhật cây giáo trình từ template gốc hoặc **template khác cùng org** (kể cả khi `sourceTemplateId` vẫn tồn tại). Khi `syncSessions` vắng/`false`, giữ **100% tương thích ngược `#700`**. Khi `syncSessions: true`, chạy **nguyên tử cả nội dung lẫn lịch buổi trong 1 `db.batch`**. | Preview: `POST /api/classes/:id/curriculum/sync-sessions` (`mode: "preview"`, `source: "template"`, `templateId?`)<br>Apply: `POST /api/classes/:id/curriculum/sync` (`syncSessions: true`, `templateId?`, `markPastCompleted?`, `syncHash`) | `#700` thuần: `{}` hoặc `{ templateId }` · Kèm đồng bộ buổi: `{ templateId?, syncSessions: true, markPastCompleted?: boolean, syncHash }` |

### 0.2. Xác nhận **0 DB Migration** (Kiểm toán schema hiện hành)

| Bảng | Nguồn Schema | Cột / Khóa tái sử dụng | Đủ cho tính năng? |
|---|---|---|---|
| `class` | `packages/db/src/schema/class.ts` | `id`, `org_id`, `syllabus_id`, `schedule`, `start_date`, `sessions_total`, `scheduling_mode`, `status` | **Đủ.** Không thêm cột mới. (`sessions_done` là cột tĩnh cũ không còn ghi theo bất biến 6.) |
| `syllabus` | `packages/db/src/schema/syllabus.ts` | `id`, `org_id`, `class_id` (partial unique `syllabus_class_unique`), `source_template_id`, `total_lessons`, `name`, `level`, `type`, `skills`, `description` | **Đủ.** `sync` cập nhật in-place giữ nguyên `copy.id`. |
| `syllabus_module` | `packages/db/src/schema/syllabus.ts` | `id`, `org_id`, `syllabus_id`, `title`, `description`, `position`, `created_at` | **Đủ.** |
| `syllabus_lesson` | `packages/db/src/schema/syllabus.ts` | `id`, `org_id`, `module_id`, `title`, `objectives`, `materials`, `kind`, `status` (`done \| current \| upcoming`), `position`, `created_at` | **Đủ.** |
| `syllabus_lesson_material` | `packages/db/src/schema/material.ts` | PK `(syllabus_lesson_id, material_id)`, `org_id`, `position` | **Đủ.** |
| `enrollment` | `packages/db/src/schema/enrollment.ts` | `id`, `org_id`, `class_id`, `student_id`, `status` (`invited \| active \| removed`) | **Đủ.** |
| `lesson` | `packages/db/src/schema/lesson.ts` | `id`, `org_id`, `class_id`, `enrollment_id`, `day`, `time`, `dur`, `date`, `type`, `status`, `attendance`, `attendance_note`, `completed_at`, `topic`, `zoom` | **Đủ.** Có sẵn `lesson_class_date_idx`, `lesson_enrollment_idx`. |
| `attendance_absence_shift` | `packages/db/src/schema/lesson.ts` | `id`, `org_id`, `class_id`, `enrollment_id`, `source_lesson_id`, `makeup_lesson_id`, `original_date`, `makeup_date` | **Đủ.** Có sẵn unique index + `attendance_absence_shift_class_idx`. |
| `session_package` | `packages/db/src/schema/session-package.ts` | `id`, `org_id`, `enrollment_id` (unique), `total` | **Đủ.** |
| `organization_holiday`, `organization_holiday_class`, `holiday_session_shift`, `holiday_session_cancel` | `packages/db/src/schema/organization-holiday.ts` | `scope`, `mode`, `from_date`, `to_date`; unique `(class_id, original_date)`, `(class_id, makeup_date)`, `(class_id, date)` | **Đủ.** |
| `lesson_material` | `packages/db/src/schema/material.ts` | PK `(class_id, date, material_id)`, `org_id` | **Đủ.** |
| `class_assignment` | `packages/db/src/schema/class-assignment.ts` | `id`, `org_id`, `class_id`, `session_date` (indexed `class_assignment_class_session_idx`) | **Đủ.** |
| `class_session_meeting` | `packages/db/src/schema/class-session-meeting.ts` | Unique `(class_id, date)`, `zoom_meeting_id`, `zoom_account_id`, `scheduled_start_ms`, `scheduled_end_ms`, `join_url`, `recording_url`, `recording_storage_key`, `recording_expires_at`, `recording_status`, `recording_zoom_trash_next_retry_at` | **Đủ.** |
| `class_session` | `packages/db/src/schema/class-session.ts` | `id`, `org_id`, `class_id`, `date` | **Đủ.** Chỉ đọc để chặn lớp `manual` / có buổi thủ công. |

**Kết luận:** **0 DB migration** — tái sử dụng 100% schema và index hiện tại.

### 0.3. Phạm vi dữ liệu bất biến (Tuyệt đối KHÔNG ghi đè / đụng tới)

- `invoice`, `payment_transaction`, và các cột tài chính trên `session_package` (`price`, `mode`, `start`, `expiry`, `status`).
- `enrollment` có `status = 'removed'` cùng toàn bộ dòng `lesson` lịch sử và `session_package` cũ của học viên đã rời lớp.
- `enrollment` có `status = 'invited'` (chưa có `lesson`/`session_package`; khi kích hoạt sau sẽ tự động đọc `class.sessions_total` mới).
- Template gốc (`syllabus` với `class_id IS NULL`), ngân hàng tài liệu (`material`), tài liệu chung của lớp (`class_material`).
- Cột tĩnh legacy `class.sessions_done` (luôn tính suy diễn khi đọc theo invariant 6).

### 0.4. Quyết định Kiến trúc (`ADR-1..ADR-10`)

| ADR | Quyết định | Lý do & Đối chiếu mã nguồn |
|---|---|---|
| **ADR-1** | **Tách đôi endpoint apply, dùng chung 1 endpoint preview & 1 chuẩn `syncHash`:** `POST /api/classes/:id/curriculum/sync-sessions` xử lý `preview` cho cả `source: "class-copy"` (Luồng 1) lẫn `source: "template"` (Luồng 2 dry-run), và `apply` cho `source: "class-copy"`. `POST /api/classes/:id/curriculum/sync` xử lý `#700` thuần (`syncSessions` vắng/`false`) và apply nguyên tử Luồng 2 (`syncSessions: true`, 1 `db.batch`) nhận đúng `syncHash` từ bước preview. | Đáp ứng nguyên tử Luồng 2 (PO Mục 6 #1), không nhân đôi logic preview/hash, không làm thay đổi response/hành vi `#700` khi không bật `syncSessions`. |
| **ADR-2** | **Phân loại buổi 4 tầng theo cutoff giờ Việt Nam (`vietnamDateTimeMs` / `vietnamSessionEndMs`, UTC+7):**<br>• `settled`: có `>= 1` dòng active `status IN ('completed','absent','cancelled')` (trừ `holiday_session_cancel` tương lai) HOẶC `attendance IS NOT NULL` HOẶC `trim(attendance_note) != ''`.<br>• `elapsed-unmarked`: mọi dòng active `upcoming` chưa attendance/note và `endMs <= nowMs` → **protected (`past-ended`)**, đủ điều kiện `markPastCompleted`.<br>• `in-progress`: `startMs <= nowMs < endMs` → **protected (`in-progress`)**, **không** tự chuyển `completed`.<br>• `trimmable-future`: `startMs > nowMs`, mọi dòng active `upcoming` chưa attendance/note (hoặc bucket `holiday_session_cancel` tương lai `startMs > nowMs` chưa attendance/note).<br>• Lỗi định dạng giờ (`endMs === null` hoặc `!Number.isFinite(startMs)`) → fail-closed **protected (`invalid-time`)**, không tự đánh dấu và không cắt. | Chốt đề xuất PO Mục 6 #3 và `BR-SYN-001..003`. Dùng cùng nguồn toán học với `apps/server/src/routes/student-class.ts:155` và `packages/api/src/zoom-window.ts:135`. |
| **ADR-3** | **Chuẩn hóa tên field wire & mặc định:** Dùng `syncSessions?: boolean` (mặc định `false` trên `POST /curriculum/sync`) và `markPastCompleted?: boolean` (mặc định `true` trên `sync-sessions` và khi `syncSessions === true` trên `sync`). | `markPastCompleted` khớp chính xác brief kiến trúc; ánh xạ tương ứng với `markElapsedAsCompleted` (`po-spec.md`) và `markPastSessionsDone` (`ux-spec.md`). Giữ `syncSessions` mặc định `false` bảo đảm 100% tương thích `#700`. |
| **ADR-4** | **`completed_at = new Date(sessionEndMs)` và KHÔNG gọi `runFeedbackAutoTriggerHook` / `schedule_changed`:** Khi `markPastCompleted: true` chuyển dòng `upcoming` → `completed`, giữ `attendance = null` (quy ước 1-click check-in ở `packages/db/src/schema/lesson.ts:66`), gán `completed_at = new Date(sessionEndMs)` (khác `NULL` theo `AC-3` **và** neo đúng thời điểm quá khứ `< rule.effectiveFromMs` ở `apps/server/src/lib/feedback/trigger-engine.ts:99` để tránh bắn popup khảo sát hồi tố về sau). Không phát `schedule_changed` ở v1. | Giải quyết triệt để rủi ro spam khảo sát ngược (PO Mục 6 #4a/b) mà không cần thêm flag DB mới. |
| **ADR-5** | **Quy tắc tính `syllabus_lesson.status`:** Khi đồng bộ buổi thực tế trên lớp **đã có dòng `lesson`**, trải phẳng bài học đích `1..M` qua `flattenSyllabusLessons` và ghép 1-1 với buổi dạy sau đồng bộ `1..M` (`date ASC`): đặt `"done"` nếu buổi thứ `k` có `>= 1` dòng active `status IN ('completed','absent','cancelled')` (sau `markPastCompleted`), ngược lại `"upcoming"`; **không** để sót `"current"`. Trên lớp **0 dòng `lesson`**, Luồng 1 **giữ nguyên** `syllabus_lesson.status` hiện có (chỉ cập nhật `class.sessions_total` / `syllabus.total_lessons`). Chế độ `#700` thuần (`syncSessions: false`) giữ nguyên `previousStatuses[idx] ?? "upcoming"`. | Nhất quán `BR-SYN-004`, `BR-SYN-011`, và test E2E `#700` (không báo lệch giả trên lớp 0 buổi thật). |
| **ADR-6** | **Guardrail cắt buổi, `attendance_absence_shift` & dọn đuôi `holiday_session_shift`/`cancel`:**<br>• Chặn `409` nếu `allRemovedDates` vướng: `class_assignment.session_date` (`TRIM_DATES_HAVE_ASSIGNMENTS`), `lesson_material.date` (`TRIM_DATES_HAVE_MATERIALS`), hoặc `attendance_absence_shift` (`source_lesson_id` hoặc `makeup_lesson_id`, `TRIM_DATES_HAVE_ABSENCE_SHIFT`).<br>• Bucket thuần `personal-makeup` ở lớp nhóm (mọi dòng đều là `makeup_lesson_id`, trong khi ngày gốc đã có HV khác học nên đã được tính là 1 teaching slot) được **tách khỏi `currentTeachingCount` và không bị cắt** → bảo toàn công thức gói buổi chính xác cho cả hai học viên. Ở lớp 1:1 (ngày gốc là `isNonTeachingBucket`), bucket bù được tính là 1 teaching slot và sẽ kích hoạt `409 TRIM_DATES_HAVE_ABSENCE_SHIFT` nếu rơi vào `candidateTrimDates`.<br>• Khi cắt ngày `makeupDate` của `holiday_session_shift`: xóa bản ghi `holiday_session_shift` treo ở đuôi **và** dọn các bucket thuần `holiday` nằm ở đuôi sau `maxKeptTeachingDate` (kể cả chuỗi shift nối tiếp trỏ vào chúng); giữ nguyên các dòng `holiday` giữa khóa (`<= maxKeptTeachingDate`).<br>• Bucket `holiday_session_cancel` tương lai (`startMs > nowMs`, chưa có attendance/note) được coi là `trimmable-future`; khi cắt xóa cả `holiday_session_cancel` lẫn các dòng `lesson` của nó (buổi hủy tay không thuộc `holiday_session_cancel` luôn `protected`). | Chốt câu hỏi mở PO Mục 6 #2: giữ toàn vẹn TOS-13 Undo (`apps/server/src/routes/holidays.ts:1596`) và ngăn `enrollment-activation.ts` dựng lại buổi bù ma từ shift treo khi có HV mới vào lớp. |
| **ADR-7** | **Xử lý `class_session_meeting` & bảo toàn recording theo `#995` + PO `BR-SYN-009`:** Tiêu chí `hasPreservedRecording = (recordingStorageKey !== null \|\| trim(recordingUrl) !== '' \|\| recordingStatus === 'expired')`. **Không chặn cắt buổi** đối với ngày có recording cần bảo toàn — chỉ xóa các cột phòng họp tương lai (`zoomMeetingId`, `zoomAccountId`, `scheduledStartMs`, `scheduledEndMs`, `joinUrl`, `recordingZoomTrashNextRetryAt`) và giữ nguyên toàn bộ cột recording (`recordingStatus`: giữ `'expired'` nếu đang `'expired'`, ngược lại giữ trạng thái hiện có). Ngày bị cắt không có recording → `DELETE` kèm SQL guard `trim(recording_url) = '' AND recording_storage_key IS NULL AND recording_status != 'expired'`. Sau commit, gọi `syncZoomMeetingsAfterReschedule`: xóa phòng Zoom tương lai trên các ngày bị cắt (trừ hàng có `recordingStatus === 'pending'` để tránh đứt sync recording đang chạy) và cập nhật `topic`/agenda cho các phòng Zoom tương lai được giữ lại nếu tiêu đề bài giáo trình đổi (và buổi không có `lesson.topic` ghi đè). | Khớp chính xác Brief #3, PO `BR-SYN-009` / `AC-12`, và pattern đã kiểm chứng ở `#995` (`apps/server/src/routes/syllabus.ts:950-1115`). *(Điểm cần chốt lại với Linh tại Mục 6.2 do UX Mục 3.1 #9 hiện đang ghi chặn cứng `RECORDING_LOCKED`.)* |
| **ADR-8** | **Thuật toán Expand dùng lại `planHolidayShift`:** Khi `targetLessonCount > currentTeachingCount`, sinh `delta` ngày ứng viên từ `cursor = addDaysISO(max(maxOccupiedDate, todayVN), 1)` theo `parseStoredSchedule(cls.schedule)`, bỏ qua `occupiedDates`, và chạy qua `planHolidayShift` (`packages/api/src/holiday-plan.ts`) theo thứ tự `loadClassHolidays` (`createdAt ASC, id ASC`). Kỳ nghỉ `mode: "shift"` sinh buổi `holiday` + `holiday_session_shift` + buổi bù `upcoming` (đảm bảo tổng số buổi dạy hiệu lực mới tăng đúng `delta`). Bắt lỗi `SCAN_CAP_DAYS` (364 ngày) → `422 CURRICULUM_HOLIDAY_SCAN_CAP`. | Tái sử dụng 100% logic kỳ nghỉ hiện có (`enrollment-activation.ts:470-530`). *(Xem lưu ý `mode: "cancel"` tại Mục 6.2 #3.)* |
| **ADR-9** | **Tối ưu trần D1 (≤ 100 bind params/statement, `<< 500` statements/batch):**<br>• Thêm buổi mới bằng `INSERT INTO lesson (...) SELECT ... FROM enrollment` (1 statement / ngày thêm, `O(1)` theo số học viên, 19 binds/statement).<br>• Tính lại `session_package.total` bằng **1 câu `UPDATE`** duy nhất (5 binds), chỉ cập nhật `active` enrollment có `>= 1` dòng `lesson` (không ghi đè enrollment 0-lesson bị kẹt để `backfillStuckEnrollments` vẫn nhận diện được).<br>• Nâng cấp `buildTreeInsertStatements` (`apps/server/src/lib/syllabus-curriculum.ts`) sang multi-row chunked inserts (modules chunk `12` = 84 binds, lessons chunk `9` = 90 binds, links chunk `20` = 80 binds) để Luồng 2 với 500 node + 52 buổi vẫn gọn trong `< 130` statements. | Đáp ứng chặt trần 100 bind params và hiệu năng D1 thực tế khi lớp đông học viên hoặc giáo trình tối đa 500 node. |
| **ADR-10** | **RBAC & Multi-tenant Anti-IDOR:** Tái sử dụng `canManageClassStatus(ctx.role)` (`teacher`, `owner`, `admin`, `class_teacher` được phép; `ta` nhận `403 FORBIDDEN` cho cả `preview` và `apply` đồng bộ buổi thực tế). Chế độ `#700` thuần (`syncSessions` vắng/`false`) giữ nguyên quyền hiện tại. Mọi truy vấn lọc `eq(..., ctx.orgId)`; `classId`/`templateId` khác org hoặc `templateId` trỏ bản copy lớp (`class_id IS NOT NULL`) → `404`. | Khớp `BR-SYN-012`, `packages/auth/src/role.ts:345-355`. |

---

## 1. Module Thuật toán Thuần dùng chung (`packages/api/src/curriculum-session-sync.ts`)

Đường dẫn import: **`@teacher-os/api/curriculum-session-sync`** (đã khớp cấu hình `"exports": { "./*": { "default": "./src/*.ts" } }` tại `packages/api/package.json`).

**Ràng buộc cô lập:**
- **Không** import DB, Hono, React, server, web hay `Date.now()` ngầm. Mọi timestamp/date được caller truyền vào (`nowMs`, `todayVN`).
- Chỉ tái sử dụng helper thuần cùng package: `./contracts`, `./curriculum-overwrite`, `./holiday-plan`, `./skeleton`, `./vietnam-date`.
- Output hoàn toàn **deterministic** (mọi mảng kết quả đều được sắp xếp canonical theo `date ASC`, `id ASC`).
- Dùng chung cho: server (`preview`, `apply`, `syncHash`), web (`computeSessionSyncDrift` cho banner/modal), và CLI tương lai (nếu cần).

### 1.1. Hằng số & Types đầu vào / đầu ra

```ts
import type { HolidayMode, SyllabusLessonStatus } from "./contracts";
import type { CurriculumOverwriteHoliday } from "./curriculum-overwrite";

export const MAX_CURRICULUM_SYNC_SESSIONS = 52;
export const SYNC_HASH_ALGO = "SHA-256";
export const SYNC_HASH_VERSION = 1;

export type SyncBucketProtectedReason =
	| "settled"
	| "past-ended"
	| "in-progress"
	| "cancelled-manual"
	| "invalid-time";

export interface SyncLessonInput {
	id: string;
	enrollmentId: string;
	date: string | null;
	day: number; // 1 = Mon .. 7 = Sun
	time: string; // HH:MM
	dur: number; // minutes
	status: string; // upcoming | completed | absent | cancelled | holiday
	attendance: string | null;
	attendanceNote: string | null;
	topic: string;
}

export interface SyncHolidayShiftInput {
	id: string;
	holidayId: string;
	originalDate: string;
	makeupDate: string;
}

export interface SyncHolidayCancelInput {
	id: string;
	holidayId: string;
	date: string;
}

export interface SyncAbsenceShiftInput {
	id: string;
	enrollmentId: string;
	sourceLessonId: string;
	makeupLessonId: string;
	originalDate: string;
	makeupDate: string;
}

export interface SyncMeetingInput {
	id: string;
	date: string;
	joinUrl: string;
	zoomMeetingId: string | null;
	zoomAccountId: string | null;
	recordingUrl: string;
	recordingStorageKey: string | null;
	recordingStatus: string;
}

export interface SyncEnrollmentInput {
	id: string;
	studentId: string;
	currentPackageTotal: number | null;
	/** true nếu enrollment đang kẹt ở 0 dòng lesson (sẽ do backfillStuckEnrollments xử lý). */
	hasLessons: boolean;
}

export interface SyncTargetLessonMeta {
	id: string;
	title: string;
	currentStatus: SyllabusLessonStatus;
}

export interface PlanCurriculumSessionSyncInput {
	classId: string;
	schedule: string;
	startDate: string;
	currentSessionsTotal: number;
	targetLessons: ReadonlyArray<SyncTargetLessonMeta>; // đã flattenSyllabusLessons
	activeEnrollments: ReadonlyArray<SyncEnrollmentInput>;
	/** CHỈ gồm lesson của active enrollments (removed giữ bất biến). */
	activeLessons: ReadonlyArray<SyncLessonInput>;
	/** Ngày đã học ở lần ghi danh removed trước của cùng học viên (nếu có) — chỉ để loại khỏi slot mới khi grow. */
	priorDatesByEnrollment?: ReadonlyMap<string, ReadonlySet<string>>;
	/** Mọi ngày đang có bất kỳ dòng lesson nào (kể cả removed) để tránh đè ngày khi grow. */
	allOccupiedDates: ReadonlySet<string> | ReadonlyArray<string>;
	holidays: ReadonlyArray<CurriculumOverwriteHoliday>;
	holidayShifts: ReadonlyArray<SyncHolidayShiftInput>;
	holidayCancels: ReadonlyArray<SyncHolidayCancelInput>;
	absenceShifts: ReadonlyArray<SyncAbsenceShiftInput>;
	meetings: ReadonlyArray<SyncMeetingInput>;
	materialCountsByDate: ReadonlyMap<string, number>;
	assignmentCountsByDate: ReadonlyMap<string, number>;
	markPastCompleted: boolean;
	/** Thời điểm neo UTC epoch ms (caller truyền deps.now()). */
	nowMs: number;
	/** Hôm nay theo Asia/Ho_Chi_Minh (yyyy-mm-dd). */
	todayVN: string;
	/** true khi có đổi nội dung template (Luồng 2) để xét zoomUpdatedCount. */
	syllabusTopicsChanged?: boolean;
	/** Tiêu đề bài cũ để phát hiện đổi tiêu đề Zoom (Luồng 2). */
	previousLessonTitles?: ReadonlyArray<string>;
}
```

### 1.2. Helper chuẩn hóa dùng chung (`isNonTeachingBucket`, `hasPreservedRecording`)

```ts
/**
 * Nguồn chân lý DUY NHẤT (di chuyển từ apps/web/src/lib/class-sessions.ts:414
 * để server, web và CLI cùng dùng):
 * - Bucket toàn `holiday` (buổi gốc bị kỳ nghỉ dời lịch)
 * - HOẶC toàn `absent + excused_shift` (dời buổi cá nhân #948)
 * đều KHÔNG tiêu thụ slot giáo trình.
 */
export function isNonTeachingBucket(
	rows: ReadonlyArray<{ status: string; attendance?: string | null }>,
): boolean {
	return (
		rows.length > 0 &&
		rows.every(
			(row) =>
				row.status === "holiday" ||
				(row.status === "absent" && row.attendance === "excused_shift"),
		)
	);
}

/**
 * Tiêu chí bảo toàn recording đồng nhất với #995 (apps/server/src/routes/syllabus.ts):
 * bảo toàn R2, link URL ngoài, và bản ghi đã hết hạn lưu trữ (`expired`).
 */
export function hasPreservedRecording(meeting: {
	recordingUrl: string;
	recordingStorageKey: string | null;
	recordingStatus: string;
}): boolean {
	return (
		meeting.recordingStorageKey !== null ||
		meeting.recordingUrl.trim() !== "" ||
		meeting.recordingStatus === "expired"
	);
}
```

### 1.3. Kiểu trả về (`PlanCurriculumSessionSyncResult`) & Lý do chặn

```ts
export type PlanCurriculumSessionSyncFailReason =
	| "empty-template"
	| "too-many-lessons"
	| "legacy-undated"
	| "invalid-schedule"
	| "invalid-start-date"
	| "holiday-scan-cap"
	| "target-below-protected"
	| "trim-has-assignments"
	| "trim-has-materials"
	| "trim-has-absence-shift";

export interface PlannedAddedSlot {
	date: string;
	day: number;
	time: string;
	dur: number;
	/** "upcoming" (buổi dạy mới) | "holiday" (rơi đúng kỳ nghỉ mode=shift) | "cancelled" (mode=cancel). */
	status: "upcoming" | "holiday" | "cancelled";
	/** Join URL kế thừa từ class_session_meeting sẵn có nếu ngày đó từng có phòng họp & status === "upcoming". */
	joinUrl: string;
}

export interface PlannedPastCompletion {
	date: string;
	completedAtMs: number; // = vietnamSessionEndMs(date, time, dur)
	lessonIds: string[]; // chỉ dòng active upcoming, attendance IS NULL, note rỗng
}

export interface CurriculumSessionSyncPlan {
	isZeroLessonClass: boolean;
	direction: "grow" | "shrink" | "same";
	currentTeachingCount: number;
	targetLessonCount: number;
	nonTeachingCount: number;
	protectedTeachingCount: number;
	/** Mọi ngày dạy (teaching) sau đồng bộ, tăng dần. */
	finalTeachingDates: string[];
	/** Các buổi quá khứ chưa điểm danh được bảo vệ (gồm cả khi markPastCompleted = false). */
	pastUpcomingSessions: Array<{
		date: string;
		time: string;
		dur: number;
		unmarkedActiveCount: number;
		willMarkCompleted: boolean;
		completedAtMs: number | null;
	}>;
	/** Lệnh cập nhật điểm danh quá khứ (rỗng khi markPastCompleted = false). */
	pastCompletions: PlannedPastCompletion[];
	/** Danh sách buổi bảo vệ (chi tiết cho preview UI). */
	protectedSessions: Array<{
		date: string;
		reason: SyncBucketProtectedReason;
	}>;
	/** Ngày thêm mới (Grow). */
	addedSlots: PlannedAddedSlot[];
	newHolidayShifts: Array<{
		holidayId: string;
		originalDate: string;
		makeupDate: string;
	}>;
	newHolidayCancels: Array<{
		holidayId: string;
		date: string;
	}>;
	/** Ngày bị cắt (Shrink). */
	trimmedTeachingDates: string[];
	/** Bucket thuần `holiday` nằm ở đuôi sau buổi dạy cuối cùng sau khi cắt. */
	trimmedTrailingHolidayDates: string[];
	/** Hợp của trimmedTeachingDates ∪ trimmedTrailingHolidayDates, sắp xếp tăng dần. */
	allRemovedDates: string[];
	deletedHolidayShiftIds: string[];
	deletedHolidayCancelIds: string[];
	/** Thao tác trên class_session_meeting ở allRemovedDates. */
	meetingDatesToDelete: string[];
	meetingDatesToClearJoin: string[];
	preservedRecordingDates: string[];
	/** Kế hoạch hậu commit cho Zoom Cloud. */
	zoomDeletedMeetings: Array<{
		zoomMeetingId: string;
		zoomAccountId: string | null;
		dateISO: string;
	}>;
	zoomUpdatedMeetings: Array<{
		zoomMeetingId: string;
		zoomAccountId: string | null;
		newDateISO: string;
		time: string;
		dur: number;
		topic: string;
	}>;
	/** Danh sách bài giáo trình đích theo thứ tự phẳng 1..M kèm status sau đồng bộ. */
	syllabusLessonStatuses: Array<{
		id: string;
		nextStatus: "done" | "upcoming";
		changed: boolean;
	}>;
	/** Tác động gói buổi cho các active enrollment có >= 1 lesson. */
	packageImpact: {
		affectedEnrollmentCount: number;
		beforeMin: number | null;
		beforeMax: number | null;
		afterMin: number | null;
		afterMax: number | null;
		items: Array<{
			enrollmentId: string;
			beforeTotal: number | null;
			afterTotal: number;
		}>;
	};
	/** Dùng cho 0-lesson class khi số bài giảm so với lịch dự kiến cũ. */
	surplusProjectedDates: string[];
	/** true khi DB không cần ghi thay đổi nào (idempotent no-op). */
	isNoOp: boolean;
}

export type PlanCurriculumSessionSyncResult =
	| { ok: true; plan: CurriculumSessionSyncPlan }
	| {
			ok: false;
			reason: PlanCurriculumSessionSyncFailReason;
			/** Các ngày liên quan khi bị chặn (tăng dần, duy nhất). */
			blockingDates?: string[];
			protectedCount?: number;
			targetLessonCount?: number;
			/** Chi tiết khi vượt giới hạn do bật markPastCompleted (để UI gợi ý tắt checkbox 2). */
			pastUnmarkedCount?: number;
			settledCount?: number;
	  };
```

### 1.4. Các bước thuật toán thuần `planCurriculumSessionSync(input)`

1. **Kiểm tra hợp lệ đầu vào:**
   - `targetLessonCount = input.targetLessons.length`.
   - Nếu `targetLessonCount === 0` → `{ ok: false, reason: "empty-template" }`.
   - Nếu `targetLessonCount > MAX_CURRICULUM_SYNC_SESSIONS` → `{ ok: false, reason: "too-many-lessons" }`.
   - Nếu có bất kỳ `lesson` trong `input.activeLessons` mang `date === null || date.trim() === ""` → `{ ok: false, reason: "legacy-undated" }`.
2. **Nhánh lớp 0 dòng `lesson` (`input.activeLessons.length === 0`):**
   - `isZeroLessonClass = true`, không đánh dấu quá khứ, không cắt/thêm `lesson`.
   - Gọi `projectCurriculumDates` cho cả `currentSessionsTotal` và `targetLessonCount` (nếu `schedule` & `startDate` hợp lệ) để tính `surplusProjectedDates` phục vụ thông tin preview (không chặn đổi `class.sessions_total` khi `schedule` chưa hoàn chỉnh nếu `currentSessionsTotal !== targetLessonCount`, **nhưng** vẫn chặn `holiday-scan-cap` nếu kỳ nghỉ phủ kín).
   - Giữ nguyên `syllabus_lesson.status` hiện có (`changed = false` cho mọi bài — `ADR-5`).
   - `isNoOp = (input.currentSessionsTotal === targetLessonCount && !input.syllabusTopicsChanged)`.
3. **Phân nhóm occurrence (`date ASC`):**
   - Gom `activeLessons` theo `date`.
   - Sắp xếp mọi ngày tăng dần `compareISO`.
   - Tính `absenceMakeupIds = new Set(input.absenceShifts.map(s => s.makeupLessonId))`.
   - Tính `holidayCancelByDate = new Map(input.holidayCancels.map(c => [c.date, c]))`.
   - Với mỗi `date`:
     - Nếu `isNonTeachingBucket(rows)` → đưa vào `nonTeachingDates` (không đếm vào `currentTeachingCount`, giữ nguyên — trừ trường hợp đuôi `holiday` thuần ở bước 5a).
     - Nếu `rows.every(r => absenceMakeupIds.has(r.id))` và ngày gốc của các shift đó **không** phải `isNonTeachingBucket` (tức buổi bù cá nhân của 1 học viên trong lớp nhóm) → đưa vào `groupPersonalMakeupDates` (không chiếm slot giáo trình và luôn protected để giữ đúng invariant `session_package.total` cho cả lớp).
     - Còn lại → đưa vào `teachingBuckets`.
4. **Phân loại 4 tầng & xác định `markPastCompleted`:**
   - Với từng bucket trong `teachingBuckets`:
     - Kiểm tra `hasAttendanceOrNote = rows.some(r => r.attendance !== null || (r.attendanceNote?.trim() ?? "") !== "")`.
     - Kiểm tra `hasManualCancel = rows.some(r => r.status === "cancelled") && !holidayCancelByDate.has(bucket.date)`.
     - Tính `startMs = vietnamDateTimeMs(date, head.time)` và `endMs = vietnamSessionEndMs(date, head.time, head.dur)`. *(Nếu bucket có nhiều dòng lệch `time`/`dur`, lấy `min(startMs)` và `max(endMs)` để fail-safe.)*
     - Phân loại theo đúng thứ tự:
       1. Nếu `rows.some(r => r.status === "completed" || r.status === "absent")` hoặc `hasAttendanceOrNote` → `settled` (**protected**). Riêng nếu có dòng active vẫn `upcoming` (chưa attendance/note) trong cùng bucket `settled` **và** `endMs !== null && endMs <= nowMs` → vẫn đưa các dòng `upcoming` đó vào ứng viên `pastUpcoming` (khớp `AC-3`: HV A `absent`, HV B `upcoming` trên buổi đã qua giờ).
       2. Else nếu `hasManualCancel` → `cancelled-manual` (**protected**).
       3. Else nếu `endMs === null || !Number.isFinite(startMs)` → `invalid-time` (**protected**, không tự `completed`, không cắt).
       4. Else nếu `endMs <= nowMs`:
          - Bucket `holiday_session_cancel` trong quá khứ → `settled` (**protected**).
          - Bucket `upcoming` → `past-ended` (**protected**), toàn bộ dòng active `upcoming` (attendance null & note rỗng) vào ứng viên `pastUpcoming`.
       5. Else nếu `startMs <= nowMs` → `in-progress` (**protected**, **không** vào `pastUpcoming`).
       6. Else (`startMs > nowMs`) → **`trimmable-future`**. *(Chú ý: nếu bucket có dòng nằm trong `absenceShifts` làm `sourceLessonId` hoặc `makeupLessonId`, vẫn đánh dấu `hasAbsenceShift = true` để bước 5a trả đúng `409 trim-has-absence-shift` nếu bị chọn cắt, thay vì im lặng bỏ qua làm lệch số lượng.)*
   - Tạo `pastCompletions` nếu `input.markPastCompleted === true`: nhóm theo `date`, `completedAtMs = endMs`, chỉ chứa `lessonIds` thỏa `status === "upcoming" && attendance === null && (attendanceNote ?? "").trim() === ""`.
5. **Nhánh hướng đồng bộ (`direction`):**
   - `currentTeachingCount = teachingBuckets.length`, `protectedTeachingCount = teachingBuckets.filter(b => b.tier !== "trimmable-future").length`.
   - **5a. `shrink` (`targetLessonCount < currentTeachingCount`):**
     - `delta = currentTeachingCount - targetLessonCount`.
     - Nếu `targetLessonCount < protectedTeachingCount`:
       - Trả `{ ok: false, reason: "target-below-protected", protectedCount: protectedTeachingCount, targetLessonCount, blockingDates: protectedDates, settledCount, pastUnmarkedCount }`.
     - Lấy `trimmedTeachingDates` = `delta` ngày cuối cùng của `trimmable-future` (`date DESC`), sau đó sort tăng dần.
     - Kiểm tra 3 guardrail theo thứ tự ưu tiên rõ ràng trên `trimmedTeachingDates`:
       - Có `date` thuộc `source`/`makeup` trong `input.absenceShifts` → `{ ok: false, reason: "trim-has-absence-shift", blockingDates }`.
       - Có `date` với `assignmentCountsByDate.get(date) > 0` → `{ ok: false, reason: "trim-has-assignments", blockingDates }`.
       - Có `date` với `materialCountsByDate.get(date) > 0` → `{ ok: false, reason: "trim-has-materials", blockingDates }`.
     - **Dọn đuôi `holiday_session_shift` & `holiday_session_cancel` (ADR-6):**
       - `keptTeachingDates = teachingBuckets.filter(b => !trimmedSet.has(b.date)).map(b => b.date)`.
       - `maxKeptTeachingDate = keptTeachingDates.at(-1) ?? ""`.
       - Khởi tạo `allRemovedSet = new Set(trimmedTeachingDates)`.
       - Lặp đến điểm bất động (tối đa số lượng shift): nếu shift `s` có `allRemovedSet.has(s.makeupDate)`, thêm `s.id` vào `deletedHolidayShiftIds`; nếu `s.originalDate > maxKeptTeachingDate` và bucket tại `s.originalDate` là thuần `holiday` (không có attendance/note, không có assignment/material/absenceShift), thêm `s.originalDate` vào `trimmedTrailingHolidayDates` và `allRemovedSet` (lặp lại cho chuỗi shift nối tiếp). Nếu `s.originalDate` có assignment/material → trả đúng mã lỗi guardrail tương ứng.
       - Mọi `holiday_session_cancel` có `allRemovedSet.has(c.date)` → thêm `c.id` vào `deletedHolidayCancelIds`.
     - **Xử lý `class_session_meeting` trên `allRemovedDates` (ADR-7):**
       - Với từng meeting có `allRemovedSet.has(m.date)`:
         - Nếu `m.zoomMeetingId` khác null và `m.recordingStatus !== "pending"` → đẩy vào `zoomDeletedMeetings`.
         - Nếu `hasPreservedRecording(m)` → đẩy `m.date` vào `meetingDatesToClearJoin` và `preservedRecordingDates`.
         - Ngược lại → đẩy `m.date` vào `meetingDatesToDelete`.
     - **Chú ý cho các ngày có recording cần bảo toàn:** giữ nguyên dòng meeting (không delete), chỉ clear các trường phòng họp tương lai.
   - **5b. `grow` (`targetLessonCount > currentTeachingCount`):**
     - `delta = targetLessonCount - currentTeachingCount`.
     - `parsed = parseStoredSchedule(input.schedule)`; nếu `null` → `{ ok: false, reason: "invalid-schedule" }`.
     - `dur = scheduleDurationMinutes(parsed)`; nếu `dur <= 0` → `{ ok: false, reason: "invalid-schedule" }`.
     - Tính `maxOccupiedDate` trên hợp `input.allOccupiedDates` ∪ `input.activeLessons.map(l => l.date)`.
     - Con trỏ quét ngày bắt đầu từ `cursor = maxOccupiedDate && maxOccupiedDate > input.todayVN ? addDaysISO(maxOccupiedDate, 1) : addDaysISO(input.todayVN, 1)`.
     - Quét tìm đủ `delta` ngày khớp `parsed.days`, bỏ qua mọi ngày thuộc `allOccupiedDates` (giới hạn quét `SCAN_CAP_DAYS = 364` × `delta`, vượt trả `{ ok: false, reason: "holiday-scan-cap" }`).
     - Chạy `planHolidayShift` lần lượt qua `input.holidays` (đã sort `createdAt ASC, id ASC`) trên tập ảo gồm `existingLessonDates` (status `"holiday"` hoặc `"completed"` — **không** bị shift lại) + `delta` dòng mới (status `"upcoming"`). Bọc `try/catch` để bắt lỗi `SCAN_CAP_DAYS` → `{ ok: false, reason: "holiday-scan-cap" }`.
     - Thu hoạch `addedSlots` (mọi dòng phát sinh mới: `upcoming` / `holiday` / `cancelled`), `newHolidayShifts`, `newHolidayCancels`. Với slot `upcoming`, gán `joinUrl` từ `meetings` nếu ngày đó đã có sẵn `joinUrl`.
   - **5c. `same`:** `addedSlots = []`, `allRemovedDates = []`.
6. **Cập nhật `syllabus_lesson.status` (ADR-5):**
   - Với `i = 0..targetLessonCount - 1`, xét `date = finalTeachingDates[i]`:
     - Buổi thứ `i` được coi là `isDone` nếu tồn tại dòng active trên `date` mang `status IN ("completed","absent","cancelled")` **hoặc** `date` có trong `pastCompletions` (khi `markPastCompleted === true`).
     - `nextStatus = isDone ? "done" : "upcoming"`. (Không bao giờ phát sinh `"current"`.)
7. **Tính `packageImpact` (invariant chính xác):**
   - Với mỗi `enr` trong `input.activeEnrollments` có `enr.hasLessons === true`:
     - Đếm số dòng `lesson` hiện tại thỏa `status !== "holiday" && !(status === "absent" && attendance === "excused_shift")`.
     - Trừ số dòng của `enr` nằm trong `allRemovedDates` thỏa điều kiện trên.
     - Cộng số `addedSlots` có `status !== "holiday"` **không** nằm trong `priorDatesByEnrollment?.get(enr.id)`.
8. **Tính `zoomUpdatedMeetings`:**
   - Với từng meeting trên `keptTeachingDate` (chưa kết thúc, `startMs > nowMs`, có `zoomMeetingId`): nếu tiêu đề bài giáo trình tại slot đó đổi (và buổi không có `lesson.topic` ghi đè tay), đưa vào `zoomUpdatedMeetings`.
9. **Tính `isNoOp`:**
   - `pastCompletions.length === 0 && addedSlots.length === 0 && allRemovedDates.length === 0 && deletedHolidayShiftIds.length === 0 && deletedHolidayCancelIds.length === 0 && syllabusLessonStatuses.every(s => !s.changed) && currentSessionsTotal === targetLessonCount && packageImpact.items.every(i => i.beforeTotal === i.afterTotal) && !input.syllabusTopicsChanged`.

### 1.5. Helper `computeSessionSyncDrift(input)` (dùng chung cho Web banner)

Đầu vào tối giản từ `/api/kernel` snapshot (`cls`, `lessons`, `classSessions`, `curriculum`, `todayVN`, `nowMs`). Trả về:
```ts
export interface SessionSyncDriftSummary {
	supported: boolean;
	unsupportedReason: "manual" | "legacy-undated" | "invalid-schedule" | null;
	hasRealSessions: boolean;
	currentTeachingCount: number;
	targetLessonCount: number;
	countMismatch: boolean;
	pastUpcomingCount: number;
	lessonStatusMismatch: boolean;
	hasSessionDrift: boolean;
}
```
Dùng cùng hàm `isNonTeachingBucket` và `vietnamSessionEndMs` (riêng `hasRealSessions === false` thì `pastUpcomingCount = 0` và `lessonStatusMismatch = false`, chỉ bật `countMismatch` khi `cls.sessionsTotal !== curriculum.totalLessons` để giữ nguyên E2E `#700` test #1).

### 1.6. Quy chuẩn SHA-256 `syncHash` (`buildSyncHashPayload`)

Tương tự `computeOverwriteHash` (`apps/server/src/routes/syllabus.ts:144-174`) nhưng bao phủ **đầy đủ mọi phụ thuộc mutable** để chống TOCTOU giữa `preview` và `apply`:

```ts
export interface SyncHashPayloadInput {
	classId: string;
	classStatus: string;
	schedulingMode: string;
	schedule: string;
	startDate: string;
	sessionsTotal: number;
	source: "class-copy" | "template";
	targetSyllabusId: string; // copy.id (Luồng 1) hoặc tpl.id (Luồng 2)
	targetSyllabusDigest: string; // SHA-256 canonical của name/type/level/skills/desc + ordered modules/lessons/bankMaterials
	copySyllabusId: string;
	copyLessonStatusesDigest: string; // ordered status array của bản copy hiện tại
	markPastCompleted: boolean;
	manualSessionCount: number;
	activeEnrollmentFingerprints: string[]; // sorted "${id}:${packageTotal ?? 'null'}"
	activeLessonFingerprints: string[]; // sorted "${id}:${enrollmentId}:${date ?? 'null'}:${time}:${dur}:${status}:${attendance ?? ''}:${noteHash}"
	holidayFingerprints: string[]; // sorted "${id}:${fromDate}:${toDate}:${mode}"
	holidayShiftFingerprints: string[]; // sorted "${id}:${holidayId}:${originalDate}:${makeupDate}"
	holidayCancelFingerprints: string[]; // sorted "${id}:${holidayId}:${date}"
	absenceShiftFingerprints: string[]; // sorted "${id}:${enrollmentId}:${sourceLessonId}:${makeupLessonId}:${originalDate}:${makeupDate}"
	meetingFingerprints: string[]; // sorted "${id}:${date}:${zoomMeetingId ?? ''}:${recordingStorageKey ?? ''}:${recordingUrl}:${recordingStatus}:${recordingExpiresAtMs ?? ''}"
	materialDateFingerprints: string[]; // sorted "${date}:${count}"
	assignmentDateFingerprints: string[]; // sorted "${date}:${count}"
	planDigest: string; // JSON canonical của pastCompletions, addedSlots, allRemovedDates, deletedShiftIds, deletedCancelIds, syllabusLessonStatuses
}
```
Tính `SHA-256` hex 64 ký tự lowercase qua `crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({ v: SYNC_HASH_VERSION, ... })))`.

> **Lưu ý:** Vì `planDigest` nằm trong payload băm, nếu đồng hồ bước qua mốc `endMs` của một buổi học giữa lúc `preview` và `apply`, `freshSyncHash` sẽ tự động đổi → trả `409 SYNC_HASH_MISMATCH` buộc người dùng xem trước lại thay vì âm thầm đánh dấu thêm 1 buổi chưa có trên màn hình Preview!

---

## 2. API & Zod Contracts (`packages/api/src/contracts.ts`)

### 2.1. Hằng số mã lỗi chuẩn (`CURRICULUM_SESSION_SYNC_ERROR_CODES`)

```ts
export const CURRICULUM_SESSION_SYNC_ERROR_CODES = {
	...CURRICULUM_IMPORT_ERROR_CODES,
	CURRICULUM_NOT_FOUND: "CURRICULUM_NOT_FOUND",
	CURRICULUM_SOURCE_TEMPLATE_MISSING: "CURRICULUM_SOURCE_TEMPLATE_MISSING",
	CLASS_PAUSED: CLASS_ERROR_CODES.CLASS_PAUSED,
	FORBIDDEN: "FORBIDDEN",
	MANUAL_CLASS_NOT_SUPPORTED: "MANUAL_CLASS_NOT_SUPPORTED",
	LEGACY_UNDATED_CLASS: "LEGACY_UNDATED_CLASS",
	SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS:
		"SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS",
	TRIM_DATES_HAVE_ASSIGNMENTS: "TRIM_DATES_HAVE_ASSIGNMENTS",
	TRIM_DATES_HAVE_MATERIALS: "TRIM_DATES_HAVE_MATERIALS",
	TRIM_DATES_HAVE_ABSENCE_SHIFT: "TRIM_DATES_HAVE_ABSENCE_SHIFT",
	SYNC_HASH_MISMATCH: "SYNC_HASH_MISMATCH",
} as const;

export type CurriculumSessionSyncErrorCode =
	(typeof CURRICULUM_SESSION_SYNC_ERROR_CODES)[keyof typeof CURRICULUM_SESSION_SYNC_ERROR_CODES];
```

### 2.2. Request Schemas (`.strict()`)

```ts
const SYNC_HASH_REGEX = /^[a-f0-9]{64}$/;

/**
 * Endpoint mới: POST /api/classes/:id/curriculum/sync-sessions
 * - mode: "preview" hỗ trợ cả source "class-copy" (Luồng 1) và "template" (Luồng 2 dry-run).
 * - mode: "apply" chỉ cho source "class-copy" (Luồng 2 apply đi qua POST /curriculum/sync để
 *   đảm bảo 1 db.batch nguyên tử giữa nội dung giáo trình & buổi học).
 */
export const syncClassSessionsSchema = z
	.object({
		mode: z.enum(["preview", "apply"]),
		source: z.enum(["class-copy", "template"]).default("class-copy"),
		templateId: z.string().min(1).optional(),
		markPastCompleted: z.boolean().default(true),
		syncHash: z.string().regex(SYNC_HASH_REGEX).optional(),
	})
	.strict()
	.superRefine((input, ctx) => {
		if (input.mode === "apply") {
			if (input.source !== "class-copy") {
				ctx.addIssue({
					code: "custom",
					path: ["source"],
					message:
						"Chế độ apply tại endpoint sync-sessions chỉ hỗ trợ giáo trình hiện tại của lớp.",
				});
			}
			if (!input.syncHash) {
				ctx.addIssue({
					code: "custom",
					path: ["syncHash"],
					message: "Thiếu syncHash xác nhận xem trước.",
				});
			}
		} else if (input.syncHash !== undefined) {
			ctx.addIssue({
				code: "custom",
				path: ["syncHash"],
				message: "Không gửi syncHash trong chế độ preview.",
			});
		}
		if (input.source === "class-copy" && input.templateId !== undefined) {
			ctx.addIssue({
				code: "custom",
				path: ["templateId"],
				message: "Không truyền templateId khi đồng bộ từ bản copy của lớp.",
			});
		}
	});
export type SyncClassSessionsInput = z.infer<typeof syncClassSessionsSchema>;

/**
 * Mở rộng endpoint sẵn có: POST /api/classes/:id/curriculum/sync
 * - Tương thích ngược 100% với #700 khi syncSessions vắng mặt hoặc false.
 * - Cho phép truyền templateId khác kể cả khi copy.sourceTemplateId còn tồn tại.
 */
export const syncCurriculumSchema = z
	.object({
		templateId: z.string().min(1).optional(),
		syncSessions: z.boolean().optional(),
		markPastCompleted: z.boolean().optional(),
		syncHash: z.string().regex(SYNC_HASH_REGEX).optional(),
	})
	.strict()
	.superRefine((input, ctx) => {
		if (input.syncSessions === true) {
			if (!input.syncHash) {
				ctx.addIssue({
					code: "custom",
					path: ["syncHash"],
					message: "Thiếu syncHash xác nhận xem trước khi bật syncSessions.",
				});
			}
		} else {
			if (input.syncHash !== undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["syncHash"],
					message: "Không gửi syncHash khi syncSessions chưa bật.",
				});
			}
			if (input.markPastCompleted !== undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["markPastCompleted"],
					message: "markPastCompleted chỉ dùng khi syncSessions = true.",
				});
			}
		}
	});
export type SyncCurriculum = z.infer<typeof syncCurriculumSchema>;
```

### 2.3. Response Schemas (`preview` / `apply`)

```ts
export const syncClassSessionsSummarySchema = z
	.object({
		source: z.enum(["class-copy", "template"]),
		targetSyllabusId: z.string(),
		targetSyllabusName: z.string(),
		isZeroLessonClass: z.boolean(),
		direction: z.enum(["grow", "shrink", "same"]),
		beforeSessionsTotal: z.number().int().min(0),
		afterSessionsTotal: z.number().int().min(1).max(52),
		beforeTeachingCount: z.number().int().min(0),
		afterTeachingCount: z.number().int().min(1).max(52),
		nonTeachingCount: z.number().int().min(0),
		protectedTeachingCount: z.number().int().min(0),
		syllabusProgress: z
			.object({
				doneBefore: z.number().int().min(0),
				doneAfter: z.number().int().min(0),
				currentBefore: z.number().int().min(0),
				currentAfter: z.number().int().min(0),
				upcomingBefore: z.number().int().min(0),
				upcomingAfter: z.number().int().min(0),
			})
			.strict(),
		packageImpact: z
			.object({
				affectedEnrollmentCount: z.number().int().min(0),
				beforeMin: z.number().int().min(0).nullable(),
				beforeMax: z.number().int().min(0).nullable(),
				afterMin: z.number().int().min(0).nullable(),
				afterMax: z.number().int().min(0).nullable(),
			})
			.strict(),
		addedSessions: z.array(
			z
				.object({
					date: z.string(),
					time: z.string(),
					dur: z.number().int().positive(),
					status: z.enum(["upcoming", "holiday", "cancelled"]),
				})
				.strict(),
		),
		trimmedTeachingDates: z.array(z.string()),
		trimmedTrailingHolidayDates: z.array(z.string()),
		pastUpcomingSessions: z.array(
			z
				.object({
					date: z.string(),
					time: z.string(),
					dur: z.number().int().positive(),
					unmarkedActiveCount: z.number().int().min(0),
					willMarkCompleted: z.boolean(),
				})
				.strict(),
		),
		protectedSessions: z.array(
			z
				.object({
					date: z.string(),
					reason: z.enum([
						"settled",
						"past-ended",
						"in-progress",
						"cancelled-manual",
						"invalid-time",
					]),
				})
				.strict(),
		),
		preservedRecordingDates: z.array(z.string()),
		zoomDeletedDates: z.array(z.string()),
		zoomUpdatedCount: z.number().int().min(0),
		surplusProjectedDates: z.array(z.string()),
		isNoOp: z.boolean(),
	})
	.strict();

export const syncClassSessionsPreviewResponseSchema = z
	.object({
		ok: z.literal(true),
		mode: z.literal("preview"),
		markPastCompleted: z.boolean(),
		todayVN: z.string(),
		cutoffAtISO: z.string(),
		syncHash: z.string().regex(SYNC_HASH_REGEX),
		preview: syncClassSessionsSummarySchema,
	})
	.strict();

export const syncClassSessionsApplyResponseSchema = z
	.object({
		ok: z.literal(true),
		mode: z.literal("apply"),
		applied: z.boolean(), // false khi isNoOp = true
		sessionsTotal: z.number().int().min(1).max(52),
		markedCompletedLessonCount: z.number().int().min(0),
		addedTeachingCount: z.number().int().min(0),
		trimmedTeachingCount: z.number().int().min(0),
		preservedRecordingDates: z.array(z.string()),
		updatedPackageCount: z.number().int().min(0),
	})
	.strict();

/**
 * Response POST /api/classes/:id/curriculum/sync:
 * - Chế độ #700 thuần (syncSessions vắng/false): { ok: true, id: copyId } (giữ nguyên 100%).
 * - Chế độ syncSessions: true: bổ sung field `sessionSync` (đồng shape apply).
 */
export const syncCurriculumResponseSchema = z
	.object({
		ok: z.literal(true),
		id: z.string().min(1),
		sessionSync: syncClassSessionsApplyResponseSchema
			.omit({ ok: true, mode: true })
			.optional(),
	})
	.strict();
```

### 2.4. Mở rộng Command Bus phía Web (`apps/web/src/lib/`)

- `apps/web/src/lib/data-actions.ts`:
  - Thêm `{ type: "sync-class-sessions"; classId: string; markPastCompleted: boolean; syncHash: string }`.
  - Mở rộng `{ type: "sync-curriculum"; classId: string; templateId?: string; syncSessions?: boolean; markPastCompleted?: boolean; syncHash?: string }`.
- `apps/web/src/lib/repos/kernel.ts`:
  - `sync-class-sessions` → `POST /api/classes/${encodeURIComponent(action.classId)}/curriculum/sync-sessions` với body `{ mode: "apply", source: "class-copy", markPastCompleted: action.markPastCompleted, syncHash: action.syncHash }`.
  - `sync-curriculum` → `POST /api/classes/${encodeURIComponent(action.classId)}/curriculum/sync` (chỉ đính kèm `syncSessions`, `markPastCompleted`, `syncHash` khi `syncSessions === true` để payload `#700` mặc định vẫn là `{}` hoặc `{ templateId }`).
- Request `preview` gọi trực tiếp API helper (`fetchSessionSyncPreview`), **không** đi qua `useKernelFormSubmit` vì dry-run không ghi DB và cần hỗ trợ `AbortController` + sequence guard khi giáo viên bật/tắt checkbox 2.

---

## 3. Thiết kế D1 Atomic `db.batch`, CAS Guards & Ngân sách `≤ 100` Bind Params

### 3.1. Pre-read không chạm trần 100 bind params

Tất cả truy vấn pre-read dùng `eq` / `INNER JOIN` (không truyền mảng `lessonIds` hay `moduleIds` > 50 phần tử vào `inArray`):

1. `findClassRow(db, classId, orgId)` + `findClassCurriculum(db, classId, orgId)`.
2. `selectTemplateTree(db, targetSyllabusId, orgId)` (đã dùng `INNER JOIN` trong 1 `db.batch` theo `#1313`).
3. Truy vấn song song theo `(orgId, classId)`: `classSession` (count), `enrollment` (`status = 'active'`), `lesson` (chỉ `active` enrollments qua `INNER JOIN`, kèm `selectDistinct date` cho `allOccupiedDates`), `priorDateRows` (học viên tái ghi danh có `removed` enrollment cùng `classId`), `loadClassHolidays`, `loadClassShifts`, `loadClassCancels`, `attendanceAbsenceShift`, `classSessionMeeting`, `lessonMaterial` (`GROUP BY date` đếm count), `classAssignment` (`WHERE session_date IS NOT NULL GROUP BY session_date`).
4. Nếu có `syllabus_lesson_material` links trên template đích (Luồng 2): `findExistingMaterialIds` (đã chunk lô `50` tại `syllabus-curriculum.ts:575`).

### 3.2. Thứ tự câu lệnh trong 1 `db.batch` nguyên tử

Toàn bộ Luồng 1 (`apply`) và Luồng 2 (`syncSessions: true`) chạy trong **một lời gọi `await db.batch(statements)` duy nhất**:

#### Nhóm 0 — Chuỗi CAS khóa trạng thái TRƯỚC mọi lệnh ghi/xóa

| Thứ tự | Mục đích bảo vệ | Binds tối đa |
|---|---|---|
| **Stmt 0a** | `UPDATE class SET syllabus_id = copy.id, sessions_total = targetCount, scheduling_mode = CASE WHEN <guard0a> THEN 'auto' ELSE NULL END WHERE id = ? AND org_id = ?`<br>Điều kiện `<guard0a>`: `status = 'active'`, `scheduling_mode = 'auto'`, `schedule = cls.schedule`, `start_date = cls.startDate`, `sessions_total = cls.sessionsTotal`, `EXISTS (copy syllabus)`, không có `class_session`, không có `lesson.date IS NULL` trên active enrollment, `count(active enrollment) = N`, `count(active lesson) = M`, `count(settled active lesson) = S`, `count(target syllabus_lesson) = targetCount` (Luồng 2 kiểm thêm `count(template module/lesson)` khớp pre-read), `class.syllabus_id IS cls.syllabusId`. | **≤ 42** |
| **Stmt 0b** | `UPDATE class SET scheduling_mode = CASE WHEN <guard0b> THEN 'auto' ELSE NULL END WHERE id = ? AND org_id = ?`<br>Điều kiện `<guard0b>`: khớp `count(*)` của `organization_holiday` áp dụng (`org` + `class`), `holiday_session_shift`, `holiday_session_cancel`, `attendance_absence_shift`, `class_session_meeting`, số dòng **preserved recording** (`trim(recording_url) != '' OR recording_storage_key IS NOT NULL OR recording_status = 'expired'`), số dòng **live R2 recording** (`liveR2RecordingSql(nowMs)`), `lesson_material` (`class_id`), và `class_assignment` (`session_date IS NOT NULL`). | **≤ 38** |
| **Stmt 0c-1** *(chunk 40)* | Khóa đúng tập ID `active` enrollment (`count(*) WHERE id IN (...) = chunk.length`). | **≤ 46** |
| **Stmt 0c-2** *(chunk 40)* | Khóa chính xác số dòng `lesson` active trên từng `date` (`count(*) WHERE date IN (...) = sumChunkRows`). Chống race `moveDate`, `add`, `delete`, đổi điểm danh. | **≤ 47** |
| **Stmt 0c-3** *(chunk 40)* | Khóa đúng tập ID `syllabus_lesson` nguồn (Luồng 1: `copy.id`; Luồng 2: `tpl.id`). Chống race thêm/xóa bài học song song. | **≤ 46** |
| **Stmt 0c-4** *(chunk 25, chỉ khi `allRemovedDates.length > 0`)* | Guard an toàn trên `allRemovedDates`: không phát sinh dòng `settled` mới, không có `attendance`/`attendance_note`, không có `attendance_absence_shift` (`original_date`/`makeup_date` thuộc chunk hoặc `source_lesson_id`/`makeup_lesson_id` thuộc lesson trên chunk), không có `lesson_material`, không có `class_assignment.session_date`. | **≤ 65** |
| **Stmt 0c-5** *(chunk 40, chỉ khi có `newHolidayShifts`/`Cancels`)* | Guard các `holidayId` mới tham chiếu vẫn tồn tại trong `organization_holiday` của `orgId`. | **≤ 45** |

*(Cơ chế thất bại nguyên tử của D1/SQLite: cột `class.scheduling_mode` là `NOT NULL`, nên bất kỳ nhánh `ELSE NULL END` nào trong `Stmt 0a..0c` lập tức ném lỗi `NOT NULL constraint failed`, rollback toàn bộ `db.batch` — cùng pattern đã kiểm chứng ở `syllabus.ts:1043`, `enrollment-activation.ts:615`, `class-start-date-reschedule.ts:600`.)*

> **Đóng lỗ hổng race đổi `recording` trên ngày bị cắt:** Ngoài `count(preserved recording)` ở Stmt 0b, bản thân câu `DELETE class_session_meeting` ở Nhóm 3 luôn kèm `WHERE trim(recording_url) = '' AND recording_storage_key IS NULL AND recording_status != 'expired'`. Nếu cron R2 vừa kịp ghi `recording_storage_key` giữa lúc đọc và lúc xóa, câu `DELETE` bỏ qua an toàn thay vì xóa mất metadata recording!

> **Đóng lỗ hổng race điểm danh giữa `preview` và `apply`:** Stmt 0a kiểm `count(settled active lesson)` và khi `markPastCompleted = true`, Nhóm 2 kèm `WHERE status = 'upcoming' AND attendance IS NULL AND (attendance_note IS NULL OR attendance_note = '')`. Để khóa chặt hơn nữa cả trường hợp HV A đổi `present` → `absent` (số `settled` không đổi nhưng nội dung khác `preview`), **Stmt 0a kiểm thêm `count(*)` theo từng nhóm `(completed, absent, cancelled, holiday, attendance IS NOT NULL)`**. Tổng số binds chỉ tăng thêm ~6 binds, vẫn `≤ 48`.

#### Nhóm 1 — Cập nhật giáo trình

- **Luồng 2 (`syncSessions: true`, `buildSyncBatch`):**
  1. `DELETE syllabus_lesson_material` qua subquery (4 binds).
  2. `DELETE syllabus_lesson` qua subquery (3 binds).
  3. `DELETE syllabus_module` (`syllabus_id = copy.id AND org_id = ?`, 2 binds).
  4. `UPDATE syllabus SET name, level, type, skills, description, total_lessons = targetCount, source_template_id = tpl.id WHERE id = copy.id AND org_id = ?` (9 binds).
  5. **Nâng cấp `buildTreeInsertStatements` (`apps/server/src/lib/syllabus-curriculum.ts`)** sang multi-row chunked inserts (tái dùng cho cả `import`, `sync`, `duplicate`):
     - `syllabus_module`: **7 cột/dòng → chunk `12` dòng = 84 binds** (tối đa 500 modules → 42 stmt; thực tế thường 1–2 stmt).
     - `syllabus_lesson`: **10 cột/dòng → chunk `9` dòng = 90 binds** (tối đa 52 lessons trên lớp `auto` → tối đa **6 stmt**!).
     - `syllabus_lesson_material`: **4 cột/dòng → chunk `20` dòng = 80 binds** (tối đa 448 links → 23 stmt; thường 1–5 stmt).
     *(Gán sẵn `status` = `'done'` hoặc `'upcoming'` từ `plan.syllabusLessonStatuses` ngay lúc insert!)*
- **Luồng 1 (`source: "class-copy"`):**
  1. `UPDATE syllabus SET total_lessons = targetCount WHERE id = copy.id AND org_id = ?` (3 binds).
  2. Với lớp có `lesson`: gom ID bài học cần chuyển sang `'done'` (chunk `40` → ≤ 43 binds/stmt) và sang `'upcoming'` (chunk `40` → ≤ 43 binds/stmt). Tổng tối đa **2–3 statements**.

#### Nhóm 2 — Đánh dấu buổi quá khứ `completed` (khi `markPastCompleted === true`)

- Gom theo từng `date` trong `plan.pastCompletions` (mỗi ngày có cùng `completedAtMs = vietnamSessionEndMs(date, time, dur)`):
  ```sql
  UPDATE lesson
  SET status = 'completed', completed_at = ?
  WHERE org_id = ?
    AND class_id = ?
    AND date = ?
    AND status = 'upcoming'
    AND attendance IS NULL
    AND (attendance_note IS NULL OR attendance_note = '')
    AND EXISTS (
      SELECT 1 FROM enrollment e
      WHERE e.id = lesson.enrollment_id AND e.org_id = ? AND e.status = 'active'
    )
  ```
  - **7 binds/ngày**, `O(1)` theo số học viên, tự loại trừ dòng của `removed` enrollment và dòng đã có điểm danh/ghi chú (thỏa mãn hoàn toàn `AC-3` HV A `absent`, HV B `upcoming`).
  - Xử lý tối đa 52 buổi → tối đa 52 stmt nhỏ; thực tế lớp học dở thường 1–10 stmt.

#### Nhóm 3 — Cắt bớt buổi tương lai (Shrink — `allRemovedDates.length > 0`)

Thứ tự nghiêm ngặt **child/link metadata → meeting → lesson**:

1. `DELETE FROM holiday_session_shift WHERE org_id = ? AND class_id = ? AND id IN (...)` (chunk `50` → ≤ 52 binds).
2. `DELETE FROM holiday_session_cancel WHERE org_id = ? AND class_id = ? AND id IN (...)` (chunk `50` → ≤ 52 binds).
3. `DELETE FROM class_session_meeting WHERE org_id = ? AND class_id = ? AND date IN (...) AND trim(recording_url) = '' AND recording_storage_key IS NULL AND recording_status != 'expired'` (chunk `30` → ≤ 32 binds).
4. `UPDATE class_session_meeting SET zoom_meeting_id = NULL, zoom_account_id = NULL, scheduled_start_ms = NULL, scheduled_end_ms = NULL, join_url = '', recording_zoom_trash_next_retry_at = NULL, recording_status = CASE WHEN recording_status = 'expired' THEN 'expired' ELSE recording_status END WHERE org_id = ? AND class_id = ? AND date IN (...)` (chunk `30` → ≤ 32 binds).
5. `DELETE FROM lesson WHERE org_id = ? AND class_id = ? AND date IN (...) AND EXISTS (SELECT 1 FROM enrollment e WHERE e.id = lesson.enrollment_id AND e.org_id = ? AND e.status = 'active') AND NOT EXISTS (SELECT 1 FROM attendance_absence_shift aas WHERE aas.org_id = ? AND (aas.source_lesson_id = lesson.id OR aas.makeup_lesson_id = lesson.id))` (chunk `30` → ≤ 34 binds).

#### Nhóm 4 — Thêm buổi tương lai (Grow — `addedSlots.length > 0`)

1. `INSERT INTO holiday_session_shift (id, org_id, holiday_id, class_id, original_date, makeup_date)` (multi-row chunk `10` → ≤ 60 binds).
2. `INSERT INTO holiday_session_cancel (id, org_id, holiday_id, class_id, date)` (multi-row chunk `15` → ≤ 75 binds).
3. Với mỗi `slot` trong `plan.addedSlots`, **1 câu `INSERT ... SELECT`** duy nhất (`O(1)` theo số học viên — giải quyết lớp 50–100 HV mà không vượt trần 500 statement!):
   ```sql
   INSERT INTO lesson (
     id, org_id, class_id, enrollment_id,
     day, time, dur, date, type, status,
     topic, zoom, created_at
   )
   SELECT
     'syn-' || lower(hex(randomblob(12))),
     ?, ?, e.id,
     ?, ?, ?, ?, '1:1', ?,
     '', ?, ?
   FROM enrollment e
   WHERE e.org_id = ?
     AND e.class_id = ?
     AND e.status = 'active'
     AND EXISTS (
       SELECT 1 FROM lesson l_any
       WHERE l_any.org_id = ? AND l_any.enrollment_id = e.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM lesson l_dup
       WHERE l_dup.org_id = ? AND l_dup.enrollment_id = e.id AND l_dup.date = ?
     )
     AND NOT EXISTS (
       SELECT 1 FROM lesson l_prior
       INNER JOIN enrollment e_rem ON e_rem.id = l_prior.enrollment_id
       WHERE l_prior.org_id = ? AND l_prior.class_id = ?
         AND l_prior.date = ?
         AND e_rem.org_id = ? AND e_rem.class_id = ?
         AND e_rem.student_id = e.student_id AND e_rem.status = 'removed'
     )
   ```
   - **19 binds/slot** (không phụ thuộc số học viên!). Lưu ý kiểm tra `e_rem.student_id` để học viên tái ghi danh không nhận trùng `priorDates` (`AC-7`), đồng thời điều kiện `EXISTS (l_any)` giữ nguyên các enrollment đang kẹt ở 0 lesson cho `backfillStuckEnrollments`.
4. Nếu `newHolidayShifts` khác rỗng và ngày `originalDate` có `lesson_material` / `class_assignment`, chạy pair dọn trùng + `UPDATE` giống `materialMoveStatements` (`enrollment-activation.ts:628-660`, ≤ 10 binds/stmt).

#### Nhóm 5 — Đồng bộ `session_package.total` bằng **1 câu `UPDATE`** duy nhất

```sql
UPDATE session_package
SET total = (
  SELECT count(*) FROM lesson
  WHERE lesson.org_id = ?
    AND lesson.enrollment_id = session_package.enrollment_id
    AND lesson.status != 'holiday'
    AND NOT (lesson.status = 'absent' AND lesson.attendance = 'excused_shift')
)
WHERE org_id = ?
  AND enrollment_id IN (
    SELECT id FROM enrollment
    WHERE org_id = ? AND class_id = ? AND status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM lesson l_has
    WHERE l_has.org_id = ? AND l_has.enrollment_id = session_package.enrollment_id
  )
```
- **5 binds**, **1 statement**, bất biến chính xác `COUNT(*) WHERE status != 'holiday' AND NOT (status = 'absent' AND attendance = 'excused_shift')` khớp `kernel.ts:5000,5301`.
- Không động tới `enrollment.status = 'removed'` hoặc `session_package` của học viên kẹt 0-lesson (giữ `total = 0` để `backfillStuckEnrollments` tự phục hồi sau).

### 3.3. Bảng kiểm chứng Ngân sách Bind Params (`≤ 100`) & Số lượng Statement (`<< 500`)

| Nhóm lệnh | Số binds / statement | Worst-case số statement (52 buổi, 500 node template, 100 HV) |
|---|---|---|
| Stmt 0a (class + syllabus + lesson counts CAS) | ≤ 48 | 1 |
| Stmt 0b (holidays + meetings + recordings + materials + assignments CAS) | ≤ 38 | 1 |
| Stmt 0c-1..5 (exact-set chunks) | ≤ 65 | 10 (≤ 100 HV → 3, ≤ 52 ngày → 2, ≤ 52 bài → 2, trim → 2, holiday → 1) |
| Nhóm 1 (Luồng 2 tree replace, multi-row chunked) | ≤ 90 | ≤ 45 (worst-case 500 node hỗn hợp; thực tế 52 bài + 10 module + 200 links ≈ 17 stmt) |
| Nhóm 2 (`markPastCompleted` theo ngày) | 7 | ≤ 51 |
| Nhóm 3 (Shrink chunks) | ≤ 52 | ≤ 10 |
| Nhóm 4 (Grow `INSERT...SELECT` + shifts/cancels) | ≤ 75 (lesson: 19) | ≤ 55 |
| Nhóm 5 (`session_package.total`) | 5 | 1 |
| **Tổng worst-case thực tế** | **MAX = 90 ≤ 100 ✅** | **≤ ~130 statements (`<< 500` ceiling D1) ✅** |

*(Lưu ý: với 1 lớp cụ thể, không thể vừa cắt 51 buổi vừa thêm 51 buổi trong cùng request — tổng thực tế cho cả Luồng 2 cực đoan hiếm khi vượt ~90 statements.)*

### 3.4. Side-effects hậu commit & Xử lý lỗi `db.batch`

1. **Sau khi `db.batch` thành công:**
   - Nếu `zoomDeletedMeetings.length > 0 || zoomUpdatedMeetings.length > 0`: gọi `runZoomSyncTask(deps, () => syncZoomMeetingsAfterReschedule(zoomDepsFrom(deps), { orgId: ctx.orgId, classId, className: cls.name, plan: zoomSyncPlan }))` (best-effort, không làm fail HTTP response, không xóa object R2).
   - Đọc lại `clsAfter`: nếu `clsAfter.status === "active"` và có enrollment active kẹt ở 0 `lesson` (`total = 0`) → gọi `backfillStuckEnrollments(db, ctx.orgId, classId)`.
   - **Không** gọi `runFeedbackAutoTriggerHook`; **không** phát notification `schedule_changed`.
2. **Khi `db.batch` ném lỗi:**
   - Nếu **không** phải `isRollbackableConstraintError(err)` → rethrow.
   - Đọc tươi lại (`class`, `copy`, `template` nếu Luồng 2, `classSession`, `activeLessons`, `materials`, `assignments`, `absenceShifts`, `holidays`).
   - Ánh xạ chính xác nguyên nhân thất bại thay vì trả `500`:
     - `FOREIGN KEY` trên `links` thiếu tài liệu → `422 CURRICULUM_MATERIAL_NOT_FOUND`.
     - Mất `class` hoặc `template` (Luồng 2) → `404`.
     - Mất `copy` → `409 CURRICULUM_NOT_FOUND`.
     - `cls.status !== "active"` → `409 CLASS_PAUSED`.
     - Xuất hiện `class_session` → `409 MANUAL_CLASS_NOT_SUPPORTED`.
     - Xuất hiện `lesson.date IS NULL` → `422 LEGACY_UNDATED_CLASS`.
     - Chạy lại `planCurriculumSessionSync`: nếu trả lỗi chặn (`target-below-protected`, `trim-has-*`, `holiday-scan-cap`…) → trả đúng mã lỗi mới nhất; nếu thành công nhưng hash khác → `409 SYNC_HASH_MISMATCH` kèm `error` rõ ràng; còn lại → `409 CLASS_STATE_CHANGED`.
   - **Lost ACK:** Vì thao tác `sync` giữ nguyên `copy.id`, nếu mạng đứt ngay sau khi D1 đã commit thì phía server không tự suy đoán bằng marker mà trả lỗi rollbackable (`409 SYNC_HASH_MISMATCH`) để client chuyển sang trạng thái `outcome-unknown` / tải lại preview kiểm tra (không ghi đè lần 2).

---

## 4. Danh sách Mã lỗi Chuẩn (`400` / `401` / `403` / `404` / `409` / `422`) & Mapping Liên Spec

| HTTP | `code` (Canonical) | `reason` | Payload bổ sung | Điều kiện kích hoạt | Xử lý trên Web UI (`ux-spec.md`) | Ánh xạ tên cũ trong PO/UX |
|---:|---|---|---|---|---|---|
| `400` | *(default)* | *(default)* | — | JSON lỗi hoặc vi phạm Zod `.strict()` / `.superRefine()` | Báo lỗi chung, không đóng modal | — |
| `401` | *(default)* | *(default)* | — | Thiếu `kernelCtx` (chưa đăng nhập) | Redirect / yêu cầu đăng nhập | — |
| `403` | `FORBIDDEN` | `forbidden` | — | Vai trò không thỏa `canManageClassStatus(ctx.role)` (vd `ta`) ở `preview`/`apply` đồng bộ buổi thực tế | Disable CTA / Checkbox 1; nếu 403 giữa chừng → khóa xác nhận | UX #1 |
| `404` | *(default)* | *(default)* | — | `classId` / `templateId` không tồn tại, khác `orgId`, hoặc `templateId` là class copy (`class_id IS NOT NULL`) | Anti-IDOR, không lộ tồn tại dữ liệu | — |
| `409` | `CLASS_PAUSED` | `CLASS_PAUSED` | — | Lớp đang `paused` (chỉ chặn khi đồng bộ buổi thực tế; `#700` thuần vẫn `200`) | Tự `refresh()`, disable Xác nhận | UX #2 |
| `409` | `CURRICULUM_NOT_FOUND` | `curriculum-not-found` | — | Lớp chưa có bản sao giáo trình (`syllabus.class_id = :id`) | Thông báo nhập giáo trình trước | UX #16 |
| `409` | `MANUAL_CLASS_NOT_SUPPORTED` | `manual-class-not-supported` | — | Lớp `scheduling_mode = 'manual'` hoặc có `>= 1` dòng `class_session` (riêng `#700` thuần giữ nguyên `409 MANUAL_SESSIONS_EXIST`) | Ẩn banner CTA, disable Checkbox 1 | UX #3 (`CLASS_MANUAL_MODE_UNSUPPORTED`) |
| `409` | `SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS` | `target-below-protected` | `protectedCount`, `targetLessonCount`, `blockingDates`, `settledCount`, `pastUnmarkedCount` | Số bài giáo trình đích `< protectedTeachingCount` (kể cả `past-ended` & `in-progress`) | Khóa Xác nhận; nếu `pastUnmarkedCount > 0` làm vượt trần → gợi ý bỏ tick Checkbox 2 ngay tại chỗ | UX #5 (`SYNC_TARGET_LESS_THAN_COMPLETED`, **chuẩn hóa thành `409`** theo `BR-SYN-002` / `AC-10`) |
| `409` | `TRIM_DATES_HAVE_ASSIGNMENTS` | `trim-has-assignments` | `blockingDates` | Ngày bị cắt (hoặc ngày `holiday` đuôi bị dọn) có `class_assignment.session_date` | Hiện tối đa 6 ngày (`+N buổi khác`), khóa Xác nhận | UX #6 (`SYNC_REMOVED_SESSIONS_HAVE_ASSIGNMENTS`) |
| `409` | `TRIM_DATES_HAVE_MATERIALS` | `trim-has-materials` | `blockingDates` | Ngày bị cắt có `lesson_material.date` | Hiện tối đa 6 ngày (`+N buổi khác`), khóa Xác nhận | UX #7 (`SYNC_REMOVED_SESSIONS_HAVE_MATERIALS`) |
| `409` | `TRIM_DATES_HAVE_ABSENCE_SHIFT` | `trim-has-absence-shift` | `blockingDates` | Ngày bị cắt dính `attendance_absence_shift` (`source_lesson_id` hoặc `makeup_lesson_id`) | Hiện tối đa 6 ngày (`+N buổi khác`), khóa Xác nhận | UX #8 (`SYNC_REMOVED_SESSIONS_HAVE_SHIFTS`) |
| `409` | `SYNC_HASH_MISMATCH` | `sync-hash-mismatch` | — | `syncHash` gửi lên khác `freshSyncHash` hoặc CAS phát hiện lệch sau preview | Hiện nút **`[Tải lại xem trước]`**, khóa Xác nhận đến khi preview mới về | UX #10 (`SYNC_HASH_CONFLICT`) |
| `409` | `CLASS_STATE_CHANGED` | `class-state-changed` | — | Race `db.batch` rollback khi trạng thái lớp vừa đổi không khớp các mã trên | Hiện nút **`[Tải lại xem trước]`**, khóa Xác nhận | UX #10 |
| `422` | `LEGACY_UNDATED_CLASS` | `legacy-undated` | — | Có ít nhất 1 dòng `lesson` của active enrollment mang `date IS NULL` | Disable Checkbox 1; thông báo lịch dạng cũ | UX #4 (`CLASS_LEGACY_SCHEDULE_UNSUPPORTED`, **chuẩn hóa `422`**) |
| `422` | `CURRICULUM_INVALID_CLASS_SCHEDULE` | `invalid-class-schedule` | — | `parseStoredSchedule(cls.schedule) === null` hoặc `dur <= 0` khi cần thêm buổi | Hướng dẫn sửa lịch học của lớp | UX #4 |
| `422` | `CURRICULUM_HOLIDAY_SCAN_CAP` | `holiday-scan-cap` | — | Kỳ nghỉ phủ kín lịch (`SCAN_CAP_DAYS` = 364 ngày) | Hướng dẫn kiểm tra lịch nghỉ lễ | UX #11 |
| `422` | `CURRICULUM_EMPTY_TEMPLATE` | `empty-template` | — | Giáo trình đích có `0` bài học | Giữ nguyên message `#700` | UX #12 |
| `422` | `CURRICULUM_TOO_MANY_LESSONS` | `too-many-lessons` | — | Giáo trình đích có `> 52` bài học | Giữ nguyên message `#700` | UX #13 |
| `422` | `CURRICULUM_TEMPLATE_TOO_LARGE` | `template-too-large` | — | `modules + lessons + links > 500` | Giữ nguyên message `#700` | UX #14 |
| `422` | `CURRICULUM_MATERIAL_NOT_FOUND` | `material-not-found` | `materialId` | Tài liệu ngân hàng gắn trên template đã bị xóa | Giữ nguyên message `#700` | UX #15 |
| `422` | `CURRICULUM_SOURCE_TEMPLATE_MISSING` | `source-template-missing` | — | `sourceTemplateId` NULL hoặc template gốc đã xóa khi không truyền `templateId` | Giữ nguyên message `#700`; chuyển về chọn template khác | UX #17 |

*(Ghi chú: Ngày bị cắt có recording R2 / external / `expired` **KHÔNG** trả `409 RECORDING_LOCKED` — trả `200` kèm `preservedRecordingDates` và bảo toàn recording theo ADR-7 / PO `BR-SYN-009` / `#995`.)*

---

## 5. Kế hoạch Kiểm thử Chi tiết

*(Lưu ý: không chạy full E2E suite ở local; chỉ chạy các spec lẻ mục tiêu.)*

### 5.1. Unit Tests — `@teacher-os/api`

- **`packages/api/src/curriculum-session-sync.test.ts`:**
  - `isNonTeachingBucket` (toàn `holiday`, toàn `absent + excused_shift`, hỗn hợp `present + excused_shift`, rỗng).
  - `hasPreservedRecording` (R2, external URL, `expired`, rỗng).
  - Cutoff giờ VN (`vietnamDateTimeMs` / `vietnamSessionEndMs`): `endMs === nowMs` (`past-ended`), `startMs <= nowMs < endMs` (`in-progress`), buổi qua nửa đêm `23:30 + 90m`, giờ sai format (`invalid-time` fail-closed).
  - `markPastCompleted = true` vs `false`, bucket hỗn hợp HV A `absent` + HV B `upcoming` (chỉ HV B vào `pastCompletions`, `completedAtMs = endMs`).
  - Nhánh `shrink`: cắt đúng `delta` buổi cuối theo `date DESC`, chặn `target-below-protected` (phân biệt `settledCount` vs `pastUnmarkedCount`), 3 guardrail (`absence-shift`, `assignments`, `materials`), dọn đuôi `holiday_session_shift` + chuỗi shift nối tiếp + pure `holiday` sau `maxKeptTeachingDate`, giữ `holiday` giữa khóa, bucket `holiday_session_cancel` tương lai cắt được còn hủy tay được bảo vệ, `preservedRecordingDates` (R2/external/expired) vs `meetingDatesToDelete` (không recording), `zoomDeletedMeetings` loại trừ `recordingStatus === 'pending'`.
  - Nhánh `grow`: bắt đầu từ `max(maxOccupiedDate, todayVN) + 1`, né `occupiedDates` và `organization_holiday` (`mode: "shift"`), bắt lỗi `SCAN_CAP_DAYS`, tái sử dụng `joinUrl` nếu meeting sẵn có.
  - Bucket `personal-makeup` lớp nhóm vs lớp 1:1 (invariant `packageImpact`).
  - Lớp 0 dòng `lesson` (`isZeroLessonClass = true`, giữ nguyên `syllabus_lesson.status`).
  - Suy diễn `syllabus_lesson.status` (`done` / `upcoming`, zero `'current'`).
  - Tính deterministic & idempotent (`isNoOp = true`, `buildSyncHashPayload` thay đổi khi đổi bất kỳ input nào kể cả `completedAt` vượt mốc hoặc `recordingStatus`).
  - `computeSessionSyncDrift` (0-lesson class đổi `syllabus_lesson.status = "done"` không báo drift giả).
- **`packages/api/src/sync-class-sessions-contracts.test.ts`:**
  - Strict validation `.strict()` / `.superRefine()` cho `syncClassSessionsSchema` (từ chối `source: "template"` ở `apply`, yêu cầu 64-hex `syncHash` ở `apply`, cấm `syncHash` ở `preview`, cấm `templateId` với `class-copy`).
  - Tương thích ngược `syncCurriculumSchema` (`{}`, `{ templateId }`, `{ syncSessions: true, syncHash }`, từ chối `syncHash` khi `syncSessions` vắng/`false`, từ chối `markPastCompleted` khi `syncSessions` vắng/`false`).

### 5.2. Server Integration Tests — `apps/server/src/` (Vitest + libsql in-memory)

- **`apps/server/src/sync-class-sessions.test.ts`:**
  - Bao phủ toàn bộ **`AC-1..AC-14`** trong `po-spec.md`.
  - Kiểm thử bảo mật: `401` không session, `403 FORBIDDEN` với vai trò `ta` (cả preview & apply), `403` từ CSRF Origin sai, `404` Anti-IDOR chéo org và khi truyền class-copy làm `templateId`.
  - Đổi `templateId` khác ngay cả khi `copy.sourceTemplateId` vẫn tồn tại (cập nhật `source_template_id` mới + nội dung + lịch buổi trong 1 batch).
  - Kiểm chứng `invoice`, `payment_transaction`, `enrollment = 'removed'`, `lesson` lịch sử của HV đã rời lớp, `session_package` cũ, và template gốc **không đổi từng cột** (`AC-7`).
  - Học viên tái ghi danh có `priorDates`: `session_package.total` không cộng trùng buổi cũ (`AC-7`).
  - Bảo toàn recording R2 / external / `expired` + xóa meeting không recording + xác minh stub `zoomClient.deleteMeeting` / `updateMeeting` được gọi đúng sau commit (`AC-12`).
  - Kiểm chứng **`completed_at`** của buổi quá khứ `= sessionEndMs` và **không** kích hoạt `feedback_trigger_rule` mới (ADR-4).
  - Kiểm chứng `POST /api/holidays/:id/undo` (TOS-13) vẫn chạy sạch sau khi shrink cắt đuôi `holiday_session_shift` (ADR-6).
  - **7 bài test race/CAS dùng `setDbWriteInterceptor`:**
    1. Điểm danh đồng thời (`upcoming → absent`) giữa preview và apply → `409 SYNC_HASH_MISMATCH`.
    2. Pause lớp đồng thời → `409 CLASS_PAUSED`.
    3. Sửa `startDate` / `schedule` đồng thời → `409`.
    4. Thêm/xóa `enrollment` active đồng thời → `409`.
    5. Thêm/xóa bài trong `syllabus_lesson` đồng thời → `409`.
    6. Tạo phòng Zoom / sync recording R2 trên ngày bị cắt đồng thời → recording không bị xóa, rollback `409`.
    7. Gắn `class_assignment.session_date` / `lesson_material.date` lên ngày bị cắt đồng thời → `409 TRIM_DATES_HAVE_*`.
  - **Stress test trần D1 (ADR-9):** Lớp 25 học viên active × 52 buổi, template tối đa 500 node (10 modules + 52 lessons + 200 `syllabus_lesson_material` links), instrument Đếm max bind params mỗi câu lệnh (assert `<= 100`) và tổng statements trong batch (assert `< 500`).
- **Regression bắt buộc không sửa kỳ vọng:**
  - `apps/server/src/sync-curriculum.test.ts` (toàn bộ `#700`).
  - `apps/server/src/class-status.test.ts` (test `#700` pure sync trên lớp `paused`).
  - `apps/server/src/duplicate-syllabus.test.ts` (do nâng cấp `buildTreeInsertStatements` multi-row chunking).

### 5.3. Web Component / Unit Tests — `apps/web/src/` (Vitest + RTL)

- `apps/web/src/lib/repos/kernel.test.ts`: serialization cho `sync-class-sessions` và `sync-curriculum` (`encodeURIComponent(classId)`, không gửi field thừa ở chế độ `#700`).
- `apps/web/src/components/modals/sync-curriculum-modal.test.tsx`: giữ nguyên toàn bộ test `#700` cũ (Checkbox 1 mặc định TẮT, gửi `{}` / `{ templateId }`), bổ sung test đổi template khi gốc còn tồn tại, bật Checkbox 1 → tự bật Checkbox 2 → gọi preview → toggle Checkbox 2 giữ nguyên focus & cancel request cũ bằng `AbortController`, `SYNC_HASH_MISMATCH` khóa xác nhận & hiện `"Tải lại xem trước"`, `useKernelFormSubmit` (`committed` / `outcome-unknown` / reopen guard không xóa `notice`).
- `apps/web/src/components/modals/sync-class-sessions-modal.test.tsx` (mới): Luồng 1 preview/apply, thu gọn 6 ngày + `<details>` xem tất cả, hiển thị cảnh báo `preservedRecordingDates` và lưu ý hóa đơn, mapping đầy đủ bảng lỗi Mục 4, `isNoOp` disable Xác nhận.
- `apps/web/src/components/class-detail/curriculum-management-section.test.tsx` & `class-sessions-manage-modal.test.tsx` (mới/mở rộng): nút `"Đồng bộ lại"` vẫn `disabled` khi `synced`, nút `"Đổi template"` tách biệt, banner `curriculum-session-sync-banner` / `manage-modal-session-sync-banner` ẩn trên `manual`/`legacy` và ẩn khi `synced` 0-lesson, phân quyền `ta` disable CTA, **Escape stack** (sibling dialog: `manageDialog.contains(syncDialog) === false`, Escape khi rảnh chỉ đóng con, Escape khi `saving` không đóng cả hai).

### 5.4. Targeted E2E Tests — `apps/e2e/specs/` (Playwright — **không chạy full suite ở local**)

- Chạy regression spec lẻ: `apps/e2e/specs/class-sync-curriculum.spec.ts` (`#700` test #1, #2, #3 phải pass nguyên vẹn).
- Thêm spec lẻ mới: `apps/e2e/specs/class-sync-sessions-syllabus.spec.ts` bao phủ **`AC-18..AC-20`**:
  - Luồng 1: lớp `auto` có 2 buổi quá khứ chưa điểm danh + 1 kỳ nghỉ lễ + 1 hóa đơn → đồng bộ mở rộng → xác nhận `StatCard`, bảng buổi, `syllabus_lesson.status`, `session_package.total` cập nhật, hóa đơn bất biến.
  - Luồng 2: từ `"Đổi template"`, chọn template ngắn hơn (khi template gốc vẫn tồn tại), bật Checkbox 1 → Preview → cắt buổi `upcoming` cuối cùng → xác nhận thành công.
  - Tình huống chặn: cắt ngắn hơn buổi bảo vệ hoặc vướng bài tập → hiển thị đúng ngày vướng, khóa nút xác nhận.
  - Escape stack từ `ClassSessionsManageModal` → `SyncClassSessionsModal`.
  - Ảnh chụp kiểm chứng Light & Dark tại `1440×900`, `768×1024`, `375×812` và reflow **`320×812`** (`scrollWidth <= innerWidth`, không tràn nút CTA `"Đồng bộ buổi học theo giáo trình"`).

---

## 6. Bản đồ File cho Wave 2 & Điểm cần Đồng thuận với Thảo / Linh

### 6.1. Thứ tự triển khai khuyến nghị (cho Hải)

1. **Phase 1 — `@teacher-os/api`:**
   - Thêm `packages/api/src/curriculum-session-sync.ts` + `curriculum-session-sync.test.ts`.
   - Cập nhật `packages/api/src/contracts.ts` (`CURRICULUM_SESSION_SYNC_ERROR_CODES`, `syncClassSessionsSchema`, mở rộng `syncCurriculumSchema`, response schemas) + `sync-class-sessions-contracts.test.ts`.
2. **Phase 2 — `apps/server`:**
   - Nâng cấp `buildTreeInsertStatements` (multi-row chunked inserts, giữ nguyên hành vi cũ) và `buildSyncBatch` (hỗ trợ optional `statusOverrides` cho Luồng 2) tại `apps/server/src/lib/syllabus-curriculum.ts`.
   - Tạo helper `apps/server/src/lib/curriculum-session-sync-service.ts` (pre-read, `syncHash`, D1 `db.batch` builder, error recovery, Zoom sync plan).
   - Mount `POST /classes/:id/curriculum/sync-sessions` và mở rộng `syncCurriculumHandler` tại `apps/server/src/routes/syllabus.ts` (giữ 100% nhánh `#700` thuần).
   - Viết `apps/server/src/sync-class-sessions.test.ts`, chạy kèm `sync-curriculum.test.ts`, `class-status.test.ts`, `duplicate-syllabus.test.ts`.
3. **Phase 3 — `apps/web`:**
   - Tái dùng `isNonTeachingBucket` từ `@teacher-os/api/curriculum-session-sync` trong `apps/web/src/lib/class-sessions.ts` (tránh drift 2 bản).
   - Cập nhật `apps/web/src/lib/data-actions.ts`, `apps/web/src/lib/repos/kernel.ts`.
   - Xây `<SessionSyncPreviewPanel />`, `<SyncClassSessionsModal />`; nâng cấp `<SyncCurriculumModal />`, `<CurriculumManagementSection />`, `<ClassSessionsManageModal />`, và (nếu thống nhất) banner nhẹ trên `<ClassSessionsSection />`.
   - Đảm bảo `Modal` footer hỗ trợ `flex-wrap`, `scrollableBody={true}`, và nút CTA nhãn dài override `whitespace-normal` cho `320px`.
   - Viết/mở rộng RTL tests.
4. **Phase 4 — Targeted E2E & Gates:**
   - Chạy `class-sync-curriculum.spec.ts` + `class-sync-sessions-syllabus.spec.ts` + chụp ảnh 4 viewport Light/Dark.

### 6.2. 4 điểm nhỏ cần đồng thuận nhanh với Thảo (PO) & Linh (UX) trước khi Hải code

1. **Recording trên ngày bị cắt (Linh — cập nhật nhỏ trong `ux-spec.md`):** Brief #3, PO `BR-SYN-009` / `AC-12` và chuẩn `#995` đều quy định **bảo toàn** recording R2 / external / `expired` (không chặn lỗi, chỉ clear trường Zoom tương lai), và gọi `syncZoomMeetingsAfterReschedule` xóa phòng Zoom Cloud sau commit (best-effort, bỏ qua hàng đang `pending` sync recording). Đề nghị **Linh** sửa dòng #9 Mục 3.1 của `ux-spec.md` từ chặn cứng `RECORDING_LOCKED` sang khối thông báo bảo toàn recording (`preservedRecordingDates`), đồng thời chốt câu chữ cảnh báo Zoom Mục 2.2 (có gọi xóa meeting trên Zoom best-effort sau khi áp dụng).
2. **Chuẩn hóa tên wire field & mã lỗi (Thảo & Linh):** Đã gom về `markPastCompleted` (thay cho `markElapsedAsCompleted` / `markPastSessionsDone`) và bộ mã chuẩn tại Mục 4 (`409 SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS`, `422 LEGACY_UNDATED_CLASS`, `409 MANUAL_CLASS_NOT_SUPPORTED`, `409 TRIM_DATES_HAVE_*`, `409 SYNC_HASH_MISMATCH`).
3. **Kỳ nghỉ `mode: "cancel"` khi mở rộng lịch giữa khóa (Thảo):** `ADR-8` dùng lại `planHolidayShift` nên nếu lớp mở rộng đụng kỳ nghỉ `mode: "cancel"`, ngày đó được ghi `holiday_session_cancel` + `cancelled` giống `enrollment-activation.ts` (đếm là 1 buổi chiếm slot). Nếu Thảo muốn nhánh `grow` **bỏ qua** cả ngày `mode: "cancel"` để luôn thêm đủ `delta` buổi học `upcoming`, Hải chỉ cần lọc thêm `cancelHolidayDates` trước khi gọi `planHolidayShift`.
4. **Dọn đuôi `holiday_session_shift` & cắt `holiday_session_cancel` tương lai (Thảo):** Xác nhận đồng ý phương án `ADR-6` (để lớp từng có nghỉ lễ vẫn cắt được buổi cuối mà không hỏng TOS-13 Undo).
