# Đặc tả Sản phẩm (PO Spec) — Đồng bộ buổi học thực tế theo giáo trình mới trên lớp đang học dở

- **Feature / Nhánh:** `feat/sync-class-sessions-syllabus` (nền `origin/develop @ 87f91720`)
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-20`
- **Trạng thái:** `Wave 1 — Ready for Architect (Khoa) / UX (Linh) / QA (Trang)`
- **Đối chiếu mã nguồn chính:**
  - `apps/server/src/routes/syllabus.ts`
  - `apps/server/src/routes/syllabus-content-routes.ts`
  - `apps/server/src/lib/syllabus-curriculum.ts`
  - `apps/server/src/routes/enrollment-activation.ts`
  - `apps/server/src/routes/kernel.ts`
  - `apps/server/src/lib/class-mode.ts`
  - `apps/server/src/lib/zoom/session-zoom-service.ts`
  - `apps/web/src/components/modals/sync-curriculum-modal.tsx`
  - `apps/web/src/components/class-detail/curriculum-management-section.tsx`
  - `apps/web/src/components/class-detail/class-sessions-manage-modal.tsx`
  - `apps/web/src/components/class-detail/class-sessions-section.tsx`
  - `apps/web/src/lib/class-sessions.ts`
  - `apps/web/src/lib/repos/use-syllabus.ts`
  - `apps/web/src/lib/repos/classes.ts`
  - `apps/e2e/specs/class-sync-curriculum.spec.ts`
  - `packages/auth/src/role.ts`
  - `packages/api/src/vietnam-date.ts`
  - `packages/api/src/curriculum-overwrite.ts`
  - `packages/api/src/holiday-plan.ts`
  - `packages/api/src/contracts.ts`
  - `packages/db/src/schema/` (`class.ts`, `lesson.ts`, `syllabus.ts`, `session-package.ts`, `invoice.ts`, `organization-holiday.ts`, `class-assignment.ts`, `material.ts`, `class-session-meeting.ts`)

> [!NOTE]
> Tài liệu không chứa UUID thật, email, số điện thoại hay dữ liệu cá nhân (PII). Mọi tên gọi như `"Lớp IELTS Writing K1"`, `"Template A"`, `"Template B"`, `"Học viên A"`, `"Học viên B"` và các placeholder `<classId>`, `<templateId>` đều là dữ liệu minh họa trung tính.

---

## 1. Bối cảnh, Người dùng mục tiêu & 2 Luồng sử dụng thực tế

### 1.1. Bối cảnh & Vấn đề thực tế

Trên lớp học chế độ tự động (`scheduling_mode = 'auto'`) đã khai giảng và đã sinh các dòng buổi học thực tế (`lesson`) cùng gói buổi (`session_package`), khi giáo viên thay đổi giáo trình giữa chừng (ví dụ lớp `"Lớp IELTS Writing K1"` đã học được 2 buổi rồi đổi từ giáo trình 12 buổi sang giáo trình 15 buổi hoặc rút còn 10 buổi), hệ thống hiện chưa đồng bộ lại lịch buổi thực tế:

1. **Gỡ giáo trình cũ + nhập template mới:** `removeCurriculumHandler` (`POST /api/classes/:id/curriculum/remove`) và `importCurriculumHandler` (`POST /api/classes/:id/curriculum/import`) cố tình giữ nguyên `class.sessions_total`, các dòng `lesson` và `session_package.total` khi lớp đã tồn tại `lesson`. Đồng thời `buildImportBatch` đặt lại toàn bộ `syllabus_lesson.status = 'upcoming'`, làm mất trạng thái tiến độ của các bài đã học qua.
2. **Thêm/xóa bài học hoặc module trong "Quản lý buổi":** Các route trong `apps/server/src/routes/syllabus-content-routes.ts` chỉ cập nhật bảng `syllabus_module` / `syllabus_lesson`, không đồng bộ ngược sang `class.sessions_total`, `lesson` hay `session_package.total`.
3. **Đồng bộ từ template qua `SyncCurriculumModal` (`#700`):** `syncCurriculumHandler` (`POST /api/classes/:id/curriculum/sync`) chỉ cập nhật cây bản sao giáo trình của lớp (`syllabus`) và giữ nguyên `lesson`, `class.sessions_total`, `session_package.total` khi lớp đã có dòng `lesson` thực tế. Trên UI, `SyncCurriculumModal` hiện chỉ cho chọn một template khác khi template gốc đã bị xóa (`missing-source-template`), chưa hỗ trợ chủ động đổi sang template khác khi template gốc vẫn còn tồn tại.

**Hệ quả:** Con số hiển thị trên thẻ tiến độ (`buổi đã diễn ra X/Y`), số dòng buổi học thực tế trong bảng lịch, trạng thái tiến độ giáo trình (`syllabus_lesson.status`), và tổng số buổi trong gói học (`session_package.total`) bị lệch nhau; giáo viên phải tự sửa thủ công hoặc tạo lớp mới.

### 1.2. Người dùng mục tiêu (Actors)

- **Giáo viên phụ trách / Quản trị viên (`canManageClassStatus`):** Gồm `teacher`, `owner`, `admin` (cấp org), `class_teacher` — được phép xem trước (Preview) và thực thi (Execute) đồng bộ buổi học thực tế theo giáo trình trên lớp `auto`.
- **Trợ giảng (`ta`):** Chỉ được giữ hành vi `#700` cũ (nếu hiện hành cho phép đồng bộ nội dung giáo trình thuần không đổi lịch buổi); **bị chặn** (`403 FORBIDDEN`) với thao tác Preview và Execute đồng bộ buổi học thực tế.
- **Học viên (`student`) / Quản trị cổng hệ thống (`admin` app-level) / Chưa đăng nhập:** Bị chặn tại lớp xác thực & middleware (`401` / `403`).

### 1.3. Hai luồng sử dụng thực tế

#### Luồng 1 — Đồng bộ buổi học thực tế theo giáo trình hiện tại của lớp
Áp dụng khi bản sao giáo trình của lớp (`syllabus` với `class_id = <classId>`) đã là giáo trình mới mà giáo viên mong muốn, chỉ cần khớp lại buổi học thực tế, tiến độ bài học, `sessions_total` và `session_package.total`.

- **Tình huống 1a:** Giáo viên đã gỡ giáo trình cũ rồi nhập template mới (`Template B`), dẫn tới số bài giáo trình (`sy.totalLessons`) lệch với số buổi thực tế (`cls.sessionsTotal` / số buổi dạy trong `lesson`), hoặc cùng số bài nhưng `syllabus_lesson.status` vừa bị reset toàn bộ về `upcoming` dù lớp đã học qua một số buổi.
- **Tình huống 1b:** Giáo viên đã thêm/xóa bài học hoặc module trực tiếp trong modal **"Quản lý buổi của lớp"** (`ClassSessionsManageModal`), làm số bài giáo trình lệch với `class.sessions_total` và danh sách `lesson`.
- **Trường hợp lớp `auto` 0 học viên active (0 dòng `lesson`):** Vẫn hỗ trợ đồng bộ `class.sessions_total` bằng số bài giáo trình hiện tại để lịch chiếu dự kiến (`projectClassSessions`) khớp giáo trình mới.
- **Điểm vào UI:**
  - Cảnh báo lệch + CTA `"Đồng bộ buổi học theo giáo trình"` tại **Tab Giáo trình** (`CurriculumManagementSection`).
  - Banner/CTA tại đầu modal **"Quản lý buổi của lớp"** (`ClassSessionsManageModal`).
  - Banner nhẹ trên **Tab Buổi học & luyện tập** (`ClassSessionsSection`) khi phát hiện lệch.
  - Ngoài ra vẫn cho phép mở từ **Tab Giáo trình** trên lớp `auto` đã có buổi thực tế kể cả khi `sy.totalLessons === cls.sessionsTotal` nhưng tiến độ `syllabus_lesson.status` hoặc các buổi quá khứ đang bị lệch.
- **Hành trình:** Nhấn CTA → gọi **Preview** (trả diff chi tiết + `syncHash`) → hiển thị hộp thoại Xem trước kèm tùy chọn `markElapsedAsCompleted` (**mặc định bật `true`**) → nhấn xác nhận → gọi **Execute** kèm `syncHash` → làm mới snapshot qua `useKernelFormSubmit`.

#### Luồng 2 — Đồng bộ ngay trong `SyncCurriculumModal` (Đồng bộ lại template gốc hoặc đổi sang template khác)
Áp dụng khi giáo viên muốn cập nhật nội dung giáo trình của lớp từ template nguồn (hoặc chủ động đổi sang template khác) và đồng thời chọn có đồng bộ lại buổi học thực tế hay không.

- **Tình huống 2a:** Template gốc có thay đổi (`out-of-sync`) → giáo viên bấm **"Đồng bộ lại"** mở `SyncCurriculumModal`.
- **Tình huống 2b:** Giáo viên muốn **đổi sang một template khác** ngay trong `SyncCurriculumModal`, không chỉ khi template gốc đã bị xóa (`missing-source-template`) mà cả khi template gốc vẫn còn tồn tại (lớp đang `synced` hoặc `out-of-sync`). Điểm vào dùng nút/hành động riêng (ví dụ `"Đổi template"` trên Tab Giáo trình hoặc chế độ chọn template khác trong modal) **mà KHÔNG làm thay đổi trạng thái `disabled` của nút `"Đồng bộ lại"` khi `synced`** (giữ tương thích tuyệt đối với E2E `#700` test #1).
- **Tùy chọn tương thích ngược `#700` trong `SyncCurriculumModal`:**
  - Khi lớp đã có buổi thực tế (`hasRealSessions = true`): hiển thị tùy chọn (checkbox/toggle) **"Đồng bộ cả buổi học thực tế theo giáo trình mới"** — **mặc định TẮT (`false`)** khi mở modal ở chế độ `#700` để bảo toàn 100% kỳ vọng hiện tại, unit test `sync-curriculum-modal.test.tsx` và E2E `#700` test #2.
  - Khi **tắt** (mặc định): giữ nguyên 100% câu lưu ý và hành vi `#700` (chỉ cập nhật cây giáo trình, gửi payload `{}` hoặc `{ templateId }`, không đụng `lesson` / `class.sessions_total` / `session_package.total`).
  - Khi **bật** (và user có quyền `canManageClassStatus`): tải **Preview** cho template đích (kèm `syncHash`), hiển thị vùng xem trước thay đổi buổi học + checkbox con **"Đánh dấu 'Đã học' cho các buổi đã qua giờ kết thúc (giờ VN) nhưng chưa điểm danh"** (**mặc định BẬT `true`**), và khi xác nhận sẽ đồng bộ **nguyên tử** cả nội dung giáo trình lẫn buổi học thực tế trong cùng một giao dịch.

---

## 2. Quy tắc Nghiệp vụ (Business Rules)

### 2.1. Bảng tóm tắt Business Rules

| Mã Rule | Tên quy tắc | Tóm tắt nguyên tắc | Mức độ |
|---|---|---|---|
| `BR-SYN-001` | Phân nhóm buổi thực tế & buổi chiếm slot giáo trình | Gom `lesson` theo `(classId, date)`, tách `non-teaching` (`holiday` / `absent+excused_shift`) khỏi `teaching` (`settled` / `elapsed-unmarked` / đang diễn ra / `trimmable-future`) | Bắt buộc |
| `BR-SYN-002` | Bất biến lịch sử buổi đã học / đã điểm danh / bảo vệ | Giữ nguyên ngày, giờ, thời lượng và lịch sử điểm danh của mọi buổi `settled`, đang diễn ra, `elapsed-unmarked`, `holiday`, và buổi liên quan `attendance_absence_shift`; chặn nếu `target < protectedCount` | Bắt buộc |
| `BR-SYN-003` | Đánh dấu "Đã học" cho buổi quá khứ chưa điểm danh (default `true`) | Khi bật, chuyển các dòng `upcoming` chưa điểm danh đã qua `vietnamSessionEndMs` (UTC+7) sang `completed` + `completedAt = now`, không ghi đè dòng đã có điểm danh/ghi chú hoặc enrollment `removed` | Bắt buộc |
| `BR-SYN-004` | Đồng bộ `syllabus_lesson.status` (`done` / `upcoming`) | Ánh xạ 1-1 thứ tự phẳng `1..M` với buổi dạy sau đồng bộ: `done` cho buổi đã học/đã qua/đã xử lý, `upcoming` cho phần còn lại; không để sót `current` khi đồng bộ buổi thực tế | Bắt buộc |
| `BR-SYN-005` | Mở rộng buổi `Sắp tới` từ phần tương lai (Expand) | Quét từ `max(maxExistingLessonDate, todayVN) + 1`, theo `schedule` chuẩn, bỏ qua `organization_holiday` và `occupiedDates`, chỉ chèn cho `active` enrollments | Bắt buộc |
| `BR-SYN-006` | Cắt bớt buổi `Sắp tới` từ cuối lịch (Shrink) | Chỉ chọn từ `trimmable-future` theo `date DESC`, kiểm tra đủ guardrails, chỉ xóa dòng `lesson` của `active` enrollments | Bắt buộc |
| `BR-SYN-007` | Đồng bộ `class.sessions_total` & `session_package.total` | `sessions_total = targetLessonCount`; `session_package.total` khớp số buổi dạy hợp lệ của từng `active` enrollment (kể cả tái ghi danh `priorDates`); không sửa `invoice` hay enrollment `removed` | Bắt buộc |
| `BR-SYN-008` | Tương thích ngược hoàn toàn với `#700` | Không bật `syncSessions` → giữ 100% hành vi `#700` BE & FE (`sync-curriculum.test.ts`, `class-status.test.ts`, `sync-curriculum-modal.test.tsx`, E2E `#700` test #1/#2/#3) | Bắt buộc |
| `BR-SYN-009` | Bảo toàn recording R2 / external / expired khi cắt ngày | Ngày bị cắt có recording thì giữ dòng `class_session_meeting` & file R2 (chỉ clear thông tin Zoom tương lai); ngày không có recording thì xóa kèm guard SQL; xóa phòng Zoom sau commit | Bắt buộc |
| `BR-SYN-010` | Preview → Confirm với `syncHash` & Atomic CAS | Mọi lệnh Execute đồng bộ buổi thực tế bắt buộc kèm `syncHash` SHA-256; lệch hash/CAS → `409` rollback toàn phần; client dùng `useKernelFormSubmit` + `KernelSubmitNotice` | Bắt buộc |
| `BR-SYN-011` | Lớp `auto` 0 học viên active & tính Idempotent | Khi 0 dòng `lesson`, cập nhật `class.sessions_total = targetLessonCount`; gọi lặp khi đã khớp không gây thay đổi sai | Bắt buộc |
| `BR-SYN-012` | Bảo mật, Phân quyền (`canManageClassStatus`), Multi-tenant & CSRF | Mount trong `kernelRoutes`; kiểm tra `canManageClassStatus` cho Preview/Execute buổi thực tế; lọc `ctx.orgId` toàn bộ truy vấn (Anti-IDOR `404`) | Bắt buộc |

---

### 2.2. Đặc tả chi tiết từng Business Rule

#### `BR-SYN-001` — Xác định buổi dạy thực tế chiếm slot giáo trình & phân nhóm buổi
1. Trên lớp chế độ tự động (`scheduling_mode = 'auto'`) đã gắn ngày đầy đủ (`date IS NOT NULL` trên mọi dòng `lesson`), mỗi tập dòng `lesson` có cùng `(classId, date)` là một buổi vật lý (`occurrence`), sắp xếp tăng dần theo `date ASC`.
2. **Nhóm không chiếm slot giáo trình (`non-teaching`):** Ngày mà toàn bộ dòng `lesson` của `active` enrollments đều có `status = 'holiday'` (buổi gốc đã dời bởi `organization_holiday` chế độ `shift`) **hoặc** đều có `status = 'absent' AND attendance = 'excused_shift'` (buổi vắng cá nhân đã sinh buổi bù cuối khóa). Định nghĩa này nhất quán 100% với `isNonTeachingBucket` tại `apps/web/src/lib/class-sessions.ts`. Các ngày `non-teaching` không được đếm vào `currentTeachingCount` và luôn giữ nguyên.
3. **Nhóm buổi dạy chiếm slot giáo trình (`teaching occurrences`, đánh số `1..currentTeachingCount`):** Mọi ngày dạy còn lại có ít nhất 1 dòng `lesson` của `active` enrollment, phân loại thành 4 trạng thái nghiệp vụ:
   - **`settled` (đã học / đã điểm danh / đã hủy):** Có ít nhất 1 dòng `lesson` của `active` enrollment mang `status IN ('completed', 'absent', 'cancelled')`, HOẶC `attendance IS NOT NULL`, HOẶC `attendanceNote IS NOT NULL AND trim(attendanceNote) != ''`.
   - **`elapsed-unmarked` (đã qua giờ kết thúc nhưng chưa điểm danh):** Toàn bộ dòng `active` đang `status = 'upcoming'`, `attendance IS NULL`, `attendanceNote` rỗng/null, và `vietnamSessionEndMs(date, time, dur) <= nowMs` theo múi giờ `Asia/Ho_Chi_Minh` (UTC+7).
   - **`in-progress` (đang diễn ra):** Toàn bộ dòng `active` đang `status = 'upcoming'`, chưa có điểm danh/ghi chú, và `vietnamDateTimeMs(date, time) <= nowMs < vietnamSessionEndMs(date, time, dur)`. Buổi này **không** tự đánh dấu hoàn thành, nhưng **vẫn được bảo vệ** không cho cắt.
   - **`trimmable-future` (buổi tương lai có thể cắt):** Toàn bộ dòng `active` đều `status = 'upcoming'`, `attendance IS NULL`, `attendanceNote` rỗng/null, chưa bắt đầu theo giờ VN (`vietnamDateTimeMs(date, time) > nowMs`), và không thuộc nhóm `non-teaching`.
4. Nếu một dòng `lesson` có `vietnamSessionEndMs === null` (dữ liệu `time` bất thường không chuẩn `HH:MM`), áp dụng **fail-closed**: không tự đánh dấu hoàn thành và không tự cắt bỏ.

#### `BR-SYN-002` — Bất biến lịch sử các buổi đã học / đã điểm danh / được bảo vệ
1. Mọi buổi thuộc các nhóm `settled`, `elapsed-unmarked` (kể cả khi giáo viên tắt `markElapsedAsCompleted`), `in-progress`, `non-teaching` (`holiday` / `excused_shift`), và buổi liên quan `attendance_absence_shift` (`source_lesson_id` hoặc `makeup_lesson_id`) đều thuộc tập **được bảo vệ (`protected`)**.
2. Hệ thống tuyệt đối không xóa, không dời `date`/`time`/`dur`, không ghi đè `attendance` hay `attendanceNote` của các buổi/dòng thuộc tập `protected`.
3. **Cận dưới bắt buộc:** Gọi `protectedTeachingCount` là số buổi dạy chiếm slot thuộc nhóm không thể cắt (`settled` + `elapsed-unmarked` + `in-progress` + buổi tương lai có ràng buộc bảo vệ). Nếu `targetLessonCount < protectedTeachingCount`, server từ chối `409` (`SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS`).

#### `BR-SYN-003` — Tùy chọn mặc định bật: Đánh dấu "Đã học" cho buổi quá khứ chưa điểm danh (`markElapsedAsCompleted`, default `true`)
1. **Khi `markElapsedAsCompleted = true` (mặc định ở Luồng 1 và ở Luồng 2 khi bật đồng bộ buổi thực tế):**
   - Với mọi dòng `lesson` của `active` enrollment đang `status = 'upcoming'`, `attendance IS NULL`, `attendanceNote` rỗng/null, nằm trên buổi dạy đã qua thời điểm kết thúc theo giờ VN (`vietnamSessionEndMs(date, time, dur) <= nowMs`): cập nhật `status = 'completed'`, `completedAt = now`, giữ nguyên `attendance = NULL` (khớp quy ước 1-click check-in tại `packages/db/src/schema/lesson.ts`).
   - Trên cùng một ngày dạy có nhiều học viên, nếu học viên A đã có `status != 'upcoming'` hoặc đã có `attendance`/`attendanceNote` (ví dụ `absent`), còn học viên B vẫn `upcoming` chưa ghi chú → **chỉ chuyển dòng của học viên B** sang `completed`, giữ nguyên dữ liệu của học viên A.
   - Tuyệt đối không cập nhật dòng `lesson` của enrollment `removed`.
2. **Khi `markElapsedAsCompleted = false`:**
   - Giữ nguyên mọi dòng `elapsed-unmarked` ở trạng thái `upcoming`.
   - Vẫn giữ các buổi quá khứ đó trong tập `protected` (không được cắt ngược về trước).
3. Buổi `in-progress` (`startMs <= nowMs < endMs`) không được tự động chuyển `completed` dù `markElapsedAsCompleted = true`.

#### `BR-SYN-004` — Đồng bộ `syllabus_lesson.status` (`done` / `upcoming`)
1. Khi đồng bộ buổi học thực tế, danh sách bài học giáo trình được trải phẳng theo thứ tự chuẩn `flattenSyllabusLessons(modules, lessons)` (`1..M`, với `M = targetLessonCount`) và ánh xạ 1-1 với danh sách buổi dạy chiếm slot sau đồng bộ (`1..M`, sắp xếp `date ASC`).
2. Với bài học thứ `k` (`1 <= k <= M`):
   - Đặt `status = 'done'` nếu buổi dạy thứ `k` sau đồng bộ đã được xử lý/đã học qua (có ít nhất 1 dòng `lesson` của `active` enrollment mang `status IN ('completed', 'absent', 'cancelled')` — bao gồm các buổi `elapsed-unmarked` vừa chuyển sang `completed` khi `markElapsedAsCompleted = true`).
   - Đặt `status = 'upcoming'` cho các buổi dạy còn lại (các buổi tương lai `upcoming`, buổi đang diễn ra chưa điểm danh, và buổi quá khứ còn giữ `upcoming` khi giáo viên tắt `markElapsedAsCompleted`).
   - **Không để sót** trạng thái `'current'` mồ côi trên bản copy giáo trình sau khi đồng bộ buổi học thực tế.
3. Khi chạy ở Luồng 2 với `syncSessions = false` (chế độ `#700` thuần), giữ nguyên 100% quy tắc ánh xạ `previousStatuses` 1..N của `#700`.

#### `BR-SYN-005` — Tạo thêm buổi `Sắp tới` từ phần tương lai (Expand: `targetLessonCount > currentTeachingCount`)
1. Cần sinh thêm `delta = targetLessonCount - currentTeachingCount` ngày dạy mới.
2. Bắt buộc `parseStoredSchedule(cls.schedule)` hợp lệ (có `days`, `start`, `end`, `dur > 0`). Nếu không hợp lệ → trả `422 CURRICULUM_INVALID_CLASS_SCHEDULE`.
3. Con trỏ quét ngày bắt đầu từ `cursor = addDaysISO(max(maxExistingLessonDate, todayVN), 1)` (luôn nằm ở tương lai sau buổi cuối cùng hiện có và sau ngày hôm nay theo giờ VN; không chen ngược vào khe trống trong quá khứ).
4. **Tôn trọng lịch nghỉ lễ `organization_holiday`:** Tải toàn bộ kỳ nghỉ áp dụng cho lớp qua `loadClassHolidays(db, orgId, classId)` (gồm cả `scope = 'org'` và `scope = 'classes'`). Khi quét ngày khớp `schedule.days`, bỏ qua mọi ngày nằm trong `[fromDate..toDate]` của bất kỳ kỳ nghỉ áp dụng nào, đồng thời bỏ qua mọi ngày nằm trong `occupiedDates` (mọi `lesson.date` đã tồn tại của lớp bất kể `status` hay `enrollment`).
5. **Giới hạn quét an toàn:** Áp dụng trần `SCAN_CAP_DAYS` (nhất quán `packages/api/src/holiday-plan.ts`); nếu vượt trần (kỳ nghỉ lễ phủ kín lịch) → trả `422 CURRICULUM_HOLIDAY_SCAN_CAP`.
6. Chèn dòng `lesson` mới cho từng ngày được chọn **chỉ đối với các `active` enrollments**:
   - `status = 'upcoming'`, `day = isoToLessonWeekday(date)`, `time = parsed.start`, `dur = scheduleDurationMinutes(parsed)`, `attendance = null`, `attendanceNote = null`, `topic = ''`, `zoom = existingMeetingJoinUrl ?? ''` (đọc từ `class_session_meeting` nếu ngày đó từng có `joinUrl` sẵn).

#### `BR-SYN-006` — Cắt bớt buổi `Sắp tới` từ cuối lịch (Shrink: `targetLessonCount < currentTeachingCount`)
1. Cần cắt `delta = currentTeachingCount - targetLessonCount` buổi.
2. Chỉ lấy ứng viên từ tập `trimmable-future`, sắp theo `date DESC` (**ưu tiên cắt từ cuối lịch về trước**), chọn đúng `delta` ngày đầu tiên làm `candidateTrimDates`.
3. Nếu `trimmable-future.length < delta` (nghĩa là `targetLessonCount < protectedTeachingCount`): chặn `409 SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS`.
4. Kiểm tra toàn bộ guardrail trên `candidateTrimDates`:
   - `class_assignment.session_date` (`TRIM_DATES_HAVE_ASSIGNMENTS`).
   - `lesson_material.date` (`TRIM_DATES_HAVE_MATERIALS`).
   - `attendance_absence_shift` (`source_lesson_id` hoặc `makeup_lesson_id`, `TRIM_DATES_HAVE_ABSENCE_SHIFT`).
   - Kiểm tra recording trên `class_session_meeting` theo `BR-SYN-009` (bảo toàn, không xóa).
5. Khi thực thi, chỉ xóa các dòng `lesson` trên `candidateTrimDates` thuộc các **`active` enrollments** (tuyệt đối không xóa dòng lịch sử của `removed` enrollments).

#### `BR-SYN-007` — Đồng bộ `class.sessions_total` & `session_package.total` (Bất biến tài chính & enrollment)
1. Cập nhật `class.sessions_total = targetLessonCount` (`1..52`).
2. Với mỗi `active` enrollment có bản ghi `session_package`: cập nhật `session_package.total` bằng tổng số dòng buổi dạy hợp lệ (không tính `holiday`, không tính `absent + excused_shift`) của chính enrollment đó sau đồng bộ:
   - Học viên học từ đầu: `session_package.total = targetLessonCount`.
   - Học viên tái ghi danh có `priorDates` từ lần ghi danh `removed` trước đó (theo cơ chế của `enrollment-activation.ts`): `session_package.total` khớp đúng số dòng dạy thực tế của enrollment `active` hiện tại (tăng/giảm đúng `delta`, không cộng trùng buổi cũ đã tách).
   - Bất biến: `session_package.total` sau đồng bộ luôn `>=` số dòng `completed` của chính enrollment đó.
3. **Không động tới enrollment `removed`:** Giữ nguyên toàn bộ dòng `lesson` lịch sử và trạng thái `session_package` cũ của học viên đã rời lớp.
4. **Enrollment `invited`:** Chưa có `lesson`/`session_package` nên không tạo trước; khi kích hoạt sau này tự động đọc `class.sessions_total` mới.
5. **Bất biến hóa đơn & công nợ:** Tuyệt đối không tạo, sửa, hủy hay tính lại bất kỳ bản ghi `invoice` hoặc `payment_transaction` đã phát hành nào.

#### `BR-SYN-008` — Tương thích ngược hoàn toàn với `#700`
1. **Backend (`POST /api/classes/:id/curriculum/sync`):**
   - Schema `syncCurriculumSchema` vẫn giữ `.strict()`.
   - Khi `syncSessions` vắng mặt hoặc `false`: giữ nguyên 100% hành vi `#700` hiện tại — không sửa `lesson`, không sửa `class.sessions_total` khi lớp đã có `lesson`, không sửa `session_package.total`, giữ `previousStatuses` 1..N, giữ response `{ ok: true, id: copyId }`, giữ hành vi không chặn lớp `paused` cho sync nội dung thuần (tương thích `apps/server/src/class-status.test.ts` lines 1988–2017) và toàn bộ 11 test trong `apps/server/src/sync-curriculum.test.ts`.
2. **Frontend (`SyncCurriculumModal` & `CurriculumManagementSection`):**
   - Nút `"Đồng bộ lại"` giữ nguyên điều kiện `disabled` khi `syncState.kind === "synced"` (bảo toàn E2E `#700` test #1).
   - Khi mở `SyncCurriculumModal` ở chế độ mặc định (`out-of-sync` hoặc `missing-source-template`), checkbox **"Đồng bộ cả buổi học thực tế theo giáo trình mới"** mặc định **TẮT (`false`)**.
   - Khi checkbox đang tắt, giữ nguyên câu lưu ý `"Lưu ý: Lớp đã có lịch buổi học thực tế (N buổi) — lịch điểm danh và gói buổi của học viên vẫn giữ nguyên."` và submit đúng payload `{}` hoặc `{ templateId }` (bảo toàn 100% `sync-curriculum-modal.test.tsx` và E2E `#700` test #2, #3).
   - Nút `"Đổi template"` (khi template gốc vẫn còn tồn tại) được đặt tách biệt/opt-in rõ ràng, không ghi đè label hay trạng thái nút `"Đồng bộ lại"`.

#### `BR-SYN-009` — Xử lý `class_session_meeting` (Zoom & Recording R2 / external / expired) khi cắt ngày
Áp dụng đúng tiêu chí `hasPreservedRecording` hiện hữu trong `apps/server/src/routes/syllabus.ts`:
`recordingStorageKey !== null || trim(recordingUrl) !== '' || recordingStatus === 'expired'`.

1. **Ngày bị cắt CÓ recording cần bảo toàn (R2, external URL, hoặc `expired`):**
   - **KHÔNG** chặn lỗi thao tác đồng bộ.
   - **KHÔNG** xóa dòng `class_session_meeting` và **KHÔNG** xóa object video trên R2.
   - Chỉ xóa các trường phòng họp tương lai: `zoomMeetingId = null`, `zoomAccountId = null`, `scheduledStartMs = null`, `scheduledEndMs = null`, `joinUrl = ""`, `recordingZoomTrashNextRetryAt = null`.
   - Giữ nguyên toàn bộ metadata recording: `recordingStorageKey`, `recordingUrl`, `recordingExpiresAt`, `recordingStatus` (giữ `'expired'` nếu đang `'expired'`, ngược lại giữ trạng thái recording hiện có).
   - Hiển thị thông báo minh bạch ngay trong Preview về các ngày có recording sẽ được giữ lại.
2. **Ngày bị cắt KHÔNG có recording cần bảo toàn:**
   - Xóa dòng `class_session_meeting` trong batch kèm điều kiện guard SQL `trim(recordingUrl) = '' AND recordingStorageKey IS NULL AND recordingStatus != 'expired'` để chống race với cron đồng bộ recording chạy song song.
3. **Đồng bộ Zoom Cloud:** Mọi ngày bị cắt có `zoomMeetingId` khác null được đưa vào kế hoạch `deletedZoomMeetingIds` và gọi `syncZoomMeetingsAfterReschedule` sau khi DB commit thành công (bất đồng bộ/best-effort, tuyệt đối không xóa recording R2).

#### `BR-SYN-010` — Preview → Confirm với `syncHash` & Atomic CAS (`db.batch`)
1. Mọi lệnh thực thi đồng bộ buổi học thực tế bắt buộc gửi kèm `syncHash` (chuỗi SHA-256 tính phía server).
2. Đầu vào băm `syncHash` phải phủ đủ trạng thái ảnh hưởng đến kết quả kế hoạch: `classId`, `class.status`, `schedulingMode`, `schedule`, `startDate`, `sessionsTotal`, định danh & số bài giáo trình đích (kể cả nội dung/links nếu Luồng 2), tùy chọn `markElapsedAsCompleted`, tập `lesson` (id, date, status, attendance, attendanceNote, enrollmentId), tập `active` enrollments, kỳ nghỉ `organization_holiday` áp dụng, tập `class_assignment.session_date`, tập `lesson_material.date`, tập `attendance_absence_shift`, và tập recording trên `class_session_meeting`.
3. Khi Execute, server đọc tươi dữ liệu và tính lại kế hoạch + `freshSyncHash`. Nếu `freshSyncHash !== body.syncHash` hoặc vừa xuất hiện điều kiện chặn mới → trả **`409`** (`SYNC_HASH_MISMATCH` hoặc mã lỗi chặn mới), tuyệt đối không ghi DB. UI hiển thị thông báo dữ liệu vừa thay đổi và tự động tải lại Preview mới.
4. Bên trong `db.batch`: đặt Statement 0 CAS nguyên tử khóa `class.status = 'active'`, `scheduling_mode = 'auto'`, `sessions_total`, `schedule`, `start_date`, số lượng `lesson` / `class_session` / `active` enrollments / `class_assignment` / `lesson_material` / `attendance_absence_shift` / bản ghi recording để đóng kín cửa sổ TOCTOU.
5. Phía client dùng `useKernelFormSubmit` + `KernelSubmitNotice` để chặn double-submit và phản ánh trung thực kết quả `committed` / `outcome-unknown` (giữ modal mở, khóa nút submit, cho phép bấm tải lại để kiểm tra).

#### `BR-SYN-011` — Lớp `auto` 0 học viên active (0 dòng `lesson`) & tính Idempotent
1. Lớp `auto` có 0 dòng `lesson` (chưa có học viên active hoặc mới có `invited`): ở Luồng 1, Preview và Execute cập nhật `class.sessions_total = targetLessonCount` (khi lệch); không có buổi quá khứ nào cần đánh dấu. Nếu tồn tại active enrollment bị kẹt ở 0 `lesson` và `session_package.total = 0`, giữ nhất quán với cơ chế `backfillStuckEnrollments`.
2. Khi số buổi thực tế, `class.sessions_total`, `session_package.total`, trạng thái buổi quá khứ và `syllabus_lesson.status` đều đã khớp: Preview báo trạng thái đã đồng bộ (0 thay đổi) để giáo viên không bấm thừa; nếu vẫn gọi Execute trực tiếp với hash khớp, thao tác vẫn an toàn idempotent.

#### `BR-SYN-012` — Bảo mật, Phân quyền (`canManageClassStatus`), Multi-tenant & CSRF
1. Mọi endpoint Preview và Execute đều đăng ký bên trong `kernelRoutes` để hưởng bảo vệ của `bootstrapMiddleware` (`kernelCtx`) và guard CSRF (`Origin` + `Content-Type: application/json`).
2. Thiếu `kernelCtx` → `401 { error: "unauthorized" }`.
3. Mọi vai trò không thỏa `canManageClassStatus(ctx.role)` (như `ta`) → `403 FORBIDDEN` cho cả Preview lẫn Execute đồng bộ buổi học thực tế; `student` và app-level `admin` bị chặn `403` từ middleware.
4. Mọi câu truy vấn đọc/ghi đều kèm `eq(..., ctx.orgId)`. `classId` hoặc `templateId` thuộc org khác, hoặc `templateId` trỏ vào bản copy của lớp (`class_id IS NOT NULL`), đều trả **`404`** (Anti-IDOR, không làm lộ sự tồn tại).

---

## 3. Phân quyền & Ma trận Chặn An toàn (Guardrails)

### 3.1. Phân quyền theo vai trò

| Vai trò | Đồng bộ nội dung giáo trình thuần (`#700`, `syncSessions = false`) | Đồng bộ buổi học thực tế (Preview & Execute — Luồng 1 & Luồng 2) | Ghi chú |
|---|---|---|---|
| `teacher`, `owner`, `admin` (org), `class_teacher` | Cho phép (giữ nguyên `#700`) | **Cho phép** (`canManageClassStatus = true`) | Đầy đủ quyền Preview, chọn tùy chọn, Execute |
| `ta` (Trợ giảng) | Giữ nguyên hành vi `#700` hiện hành | **Bị chặn** (`403 FORBIDDEN`) | Ẩn/khóa CTA đồng bộ buổi thực tế trên UI |
| `student` | **Bị chặn** (`403 STUDENT_ON_TEACHER_APP`) | **Bị chặn** (`403 STUDENT_ON_TEACHER_APP`) | Chặn tại middleware ứng dụng giáo viên |
| `admin` (app-level) | **Bị chặn** (`403 ADMIN_ON_TEACHER_APP`) | **Bị chặn** (`403 ADMIN_ON_TEACHER_APP`) | Chặn tại middleware ứng dụng giáo viên |
| Chưa đăng nhập | **Bị chặn** (`401 unauthorized`) | **Bị chặn** (`401 unauthorized`) | Chặn trước khi vào handler |

### 3.2. Ma trận Chặn An toàn (Guardrails Matrix)

| # | Điều kiện chặn / Tình huống biên | Hành vi | HTTP & Mã lỗi (dự kiến chuẩn hóa) | Ghi chú & Thông tin trả về |
|---|---|---|---|---|
| 1 | Vai trò không thỏa `canManageClassStatus` (ví dụ `ta`) | Chặn | `403` `FORBIDDEN` | Chặn cả Preview & Execute đồng bộ buổi thực tế |
| 2 | `classId` / `templateId` không tồn tại, khác `orgId`, hoặc `templateId` là class copy | Chặn | `404` | Anti-IDOR |
| 3 | Lớp chưa có bản sao giáo trình (`syllabus.class_id = <classId>`) | Chặn | `409` `CURRICULUM_NOT_FOUND` | Hướng dẫn nhập giáo trình trước |
| 4 | Lớp đang tạm dừng (`class.status = 'paused'`) | Chặn | `409` `CLASS_PAUSED` | Riêng `#700` thuần (`syncSessions = false`) vẫn giữ `200` theo `class-status.test.ts` |
| 5 | Lớp chế độ thủ công (`scheduling_mode = 'manual'`) hoặc có bất kỳ dòng `class_session` | Chặn | `409` `MANUAL_SESSIONS_EXIST` / `MANUAL_CLASS_NOT_SUPPORTED` | Không tự chuyển đổi hay ghi đè lịch thủ công |
| 6 | Lớp legacy có ít nhất 1 dòng `lesson.date IS NULL` | Chặn | `409` hoặc `422` `LEGACY_UNDATED_CLASS` | Không suy đoán ngày cho dữ liệu legacy |
| 7 | Lịch học cấu trúc không hợp lệ (`parseStoredSchedule === null`) khi cần tạo thêm buổi | Chặn | `422` `CURRICULUM_INVALID_CLASS_SCHEDULE` | Yêu cầu cấu hình lịch hợp lệ trước |
| 8 | Giáo trình đích có `0` bài / `> 52` bài / `> 500` nodes / thiếu `material` / template gốc đã xóa | Chặn | `422` (`CURRICULUM_EMPTY_TEMPLATE`, `CURRICULUM_TOO_MANY_LESSONS`, `CURRICULUM_TEMPLATE_TOO_LARGE`, `CURRICULUM_MATERIAL_NOT_FOUND`, `CURRICULUM_SOURCE_TEMPLATE_MISSING`) | Tái sử dụng đúng mã lỗi sẵn có trong `@teacher-os/api/contracts` |
| 9 | Số bài giáo trình mới `<` số buổi đã học/đã điểm danh/được bảo vệ (`targetLessonCount < protectedTeachingCount`) | Chặn | `409` `SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS` | Trả kèm `protectedCount`, `targetLessonCount`, `protectedDates` |
| 10 | Ngày dự kiến bị cắt có bài tập (`class_assignment.session_date IN candidateTrimDates`) | Chặn | `409` `TRIM_DATES_HAVE_ASSIGNMENTS` | Trả kèm `blockingDates`; giáo viên tự gỡ/đổi ngày bài tập trước |
| 11 | Ngày dự kiến bị cắt có tài liệu buổi học (`lesson_material.date IN candidateTrimDates`) | Chặn | `409` `TRIM_DATES_HAVE_MATERIALS` | Trả kèm `blockingDates`; giáo viên tự gỡ tài liệu khỏi buổi trước |
| 12 | Ngày dự kiến bị cắt liên quan vắng dời buổi (`attendance_absence_shift` qua `source_lesson_id` hoặc `makeup_lesson_id`) | Chặn | `409` `TRIM_DATES_HAVE_ABSENCE_SHIFT` | Trả kèm `blockingDates`; bảo vệ buổi gốc & buổi bù cá nhân |
| 13 | Kỳ nghỉ lễ phủ kín lịch (`SCAN_CAP_DAYS` khi cần tạo thêm buổi) | Chặn | `422` `CURRICULUM_HOLIDAY_SCAN_CAP` | Không sinh ngày giả khi không tìm được ngày trống |
| 14 | Ngày bị cắt có `class_session_meeting` mang recording R2, external URL, hoặc `recordingStatus = 'expired'` | **Không chặn — Bảo toàn** | `200` (kèm danh sách cảnh báo bảo toàn) | Giữ dòng meeting & file R2; chỉ clear `zoomMeetingId`/`zoomAccountId`/`scheduledStartMs`/`scheduledEndMs`/`joinUrl`/`recordingZoomTrashNextRetryAt`; xóa phòng Zoom tương lai sau commit |
| 15 | Cạnh tranh dữ liệu (`syncHash` cũ giữa Preview & Execute hoặc CAS thất bại trong `db.batch`) | Chặn & Rollback | `409` `SYNC_HASH_MISMATCH` / `CLASS_STATE_CHANGED` | Rollback nguyên tử 100%; UI hiển thị thông báo và tự tải lại Preview mới |

---

## 4. Ngoài phạm vi (Non-goals)

- **Không** tự tạo mới, chỉnh sửa, hủy hoặc tính lại hóa đơn (`invoice`), giao dịch thanh toán (`payment_transaction`), học phí hay công nợ của học viên/lớp.
- **Không** chạy đồng bộ buổi học thực tế trên lớp `manual` hoặc lớp đang có buổi thủ công (`class_session`).
- **Không** thay đổi ngày, khung giờ, thời lượng hay lịch sử điểm danh của bất kỳ buổi học nào đã học, đã điểm danh, đã hủy, đang diễn ra, đã qua giờ kết thúc hoặc đã dời lễ.
- **Không** chỉnh sửa hay xóa dữ liệu thuộc `enrollment` có trạng thái `removed` (bao gồm dòng `lesson` lịch sử và `session_package` cũ).
- **Không** tự gỡ bài tập (`class_assignment`), tài liệu gắn theo ngày (`lesson_material`), hay hoàn tác buổi bù vắng (`attendance_absence_shift`) trên các ngày bị cắt.
- **Không** hỗ trợ lớp legacy có `lesson.date IS NULL`.
- **Không** tự động tạo phòng Zoom hàng loạt cho các buổi học tương lai mới được thêm trong cùng giao dịch đồng bộ.

---

## 5. Cây Ticket (Initiative → Epic → User Stories) & Bảng Acceptance Criteria (`AC-1..AC-20`)

### 5.1. Phân cấp cây Ticket

- **Initiative:** `INIT-CLASS-CURRICULUM-LIFECYCLE` — Quản trị đồng bộ vòng đời giáo trình và lịch học lớp đang vận hành
- **Epic:** `EPIC-SYNC-CLASS-SESSIONS-SYLLABUS` — Đồng bộ buổi học thực tế theo giáo trình mới trên lớp đang học dở
  - `US-SYN-01`: Đồng bộ buổi học thực tế theo giáo trình hiện tại của lớp (Luồng 1)
  - `US-SYN-02`: Đồng bộ giáo trình kèm tùy chọn đồng bộ buổi thực tế và đổi template ngay trong `SyncCurriculumModal` (Luồng 2) — tương thích ngược `#700`
  - `US-SYN-03`: Đánh dấu "Đã học" cho buổi quá khứ theo giờ VN (mặc định bật) & đồng bộ `syllabus_lesson.status` (`done`/`upcoming`)
  - `US-SYN-04`: Mở rộng/cắt bớt buổi tương lai (tôn trọng `organization_holiday`, cắt từ cuối), đồng bộ `sessions_total` & `session_package.total` mà không đụng `invoice`/`removed`
  - `US-SYN-05`: Ma trận chặn an toàn (guardrails), bảo toàn recording R2/external/expired và chống cạnh tranh bằng `syncHash` + Atomic CAS
  - `US-SYN-06`: Phân quyền `canManageClassStatus`, Multi-tenant (Anti-IDOR) và UI/UX Responsive (320px/375px/768px/1440px, Light/Dark, A11y)

### 5.2. User Stories theo chuẩn EARS

#### `US-SYN-01` — Đồng bộ buổi học thực tế theo giáo trình hiện tại của lớp (Luồng 1)
> **Là** giáo viên phụ trách lớp `auto`, **tôi muốn** đồng bộ lại danh sách buổi học thực tế theo giáo trình hiện tại sau khi gỡ+nhập template mới hoặc thêm/xóa bài trong "Quản lý buổi", **để** số buổi học, tiến độ bài học và gói buổi học viên luôn nhất quán.

- **Event-driven:** Khi giáo viên nhấn CTA đồng bộ buổi học từ Tab Giáo trình, modal Quản lý buổi hoặc banner Tab Buổi học & luyện tập, hệ thống phải gọi Preview và hiển thị số buổi trước→sau, các buổi quá khứ sẽ đánh dấu Đã học, các ngày thêm mới, các ngày bị cắt và `syncHash` tương ứng.
- **Event-driven:** Khi giáo viên xác nhận với `syncHash` hợp lệ, hệ thống phải thực thi nguyên tử trong 1 `db.batch`, làm mới snapshot và cập nhật ngay StatCard `buổi đã diễn ra`, danh sách buổi học, tiến độ giáo trình và `session_package.total`.
- **State-driven:** Khi lớp `auto` có 0 học viên active (0 dòng `lesson`), thao tác đồng bộ Luồng 1 vẫn phải cập nhật `class.sessions_total = targetLessonCount` để lịch chiếu dự kiến khớp giáo trình.

#### `US-SYN-02` — Đồng bộ ngay trong `SyncCurriculumModal` (Luồng 2) & Tương thích ngược `#700`
> **Là** giáo viên đang xem lớp có giáo trình liên kết template, **tôi muốn** vừa có thể giữ hành vi `#700` chỉ đồng bộ nội dung vừa có thể chủ động bật đồng bộ buổi học thực tế hoặc đổi sang template khác, **để** rút gọn thao tác đổi giáo trình giữa chừng mà không làm hỏng quy trình cũ.

- **Ubiquitous:** Nút `"Đồng bộ lại"` phải giữ trạng thái `disabled` khi `syncState.kind === "synced"`, và hành động `"Đổi template"` (khi template gốc còn tồn tại) phải tách biệt không ghi đè hành vi nút này.
- **State-driven:** Khi mở `SyncCurriculumModal` ở lớp có `hasRealSessions = true`, tùy chọn đồng bộ buổi học thực tế phải mặc định **TẮT (`false`)** và giữ nguyên câu lưu ý + payload `#700` (`{}` hoặc `{ templateId }`).
- **Event-driven:** Khi giáo viên bật tùy chọn đồng bộ buổi thực tế (với `canManageClassStatus = true`), modal phải tải Preview kèm checkbox con `markElapsedAsCompleted` (mặc định BẬT `true`); khi xác nhận phải cập nhật nguyên tử cả nội dung giáo trình, `sourceTemplateId` (nếu đổi template) lẫn lịch buổi thực tế.

#### `US-SYN-03` — Đánh dấu "Đã học" cho buổi quá khứ theo giờ VN & đồng bộ `syllabus_lesson.status`
> **Là** giáo viên quên điểm danh vài buổi đã dạy trước khi đổi giáo trình, **tôi muốn** hệ thống mặc định đề xuất đánh dấu "Đã học" cho các buổi đã qua giờ kết thúc theo giờ VN và đồng bộ lại trạng thái `Đã dạy`/`Sắp tới` trên giáo trình, **để** tiến độ khóa học phản ánh đúng thực tế.

- **State-driven:** Khi `markElapsedAsCompleted = true` (mặc định), hệ thống phải chuyển mọi dòng `upcoming` chưa điểm danh/chưa ghi chú của `active` enrollments trên buổi có `vietnamSessionEndMs <= nowMs` sang `completed` kèm `completedAt = now` (giữ `attendance = NULL`), không ghi đè dòng đã có `attendance`/`attendanceNote` hay dòng của `removed` enrollments.
- **If-then:** Nếu `markElapsedAsCompleted = false`, hệ thống phải giữ nguyên trạng thái `upcoming` cho buổi quá khứ chưa điểm danh và vẫn bảo vệ không cắt ngược buổi đó.
- **Ubiquitous:** Sau khi đồng bộ buổi thực tế, `syllabus_lesson.status` thứ `k` (`1..M`) phải mang `'done'` nếu buổi dạy thứ `k` đã được xử lý/hoàn thành/hủy và `'upcoming'` nếu chưa; không được còn giá trị `'current'` mồ côi.

#### `US-SYN-04` — Mở rộng/cắt bớt buổi tương lai, `sessions_total` & `session_package.total`
> **Là** giáo viên điều chỉnh độ dài giáo trình giữa khóa, **tôi muốn** hệ thống tự thêm buổi tương lai né ngày nghỉ lễ hoặc cắt buổi `Sắp tới` từ cuối lịch và cập nhật gói buổi học viên active, **để** không phải tạo/xóa tay từng buổi và không làm sai lệch hóa đơn đã thu.

- **Event-driven:** Khi `targetLessonCount > currentTeachingCount`, hệ thống phải sinh `delta` buổi `upcoming` từ `addDaysISO(max(maxExistingLessonDate, todayVN), 1)`, bỏ qua mọi ngày `organization_holiday` áp dụng và `occupiedDates`, chỉ chèn cho `active` enrollments.
- **Event-driven:** Khi `targetLessonCount < currentTeachingCount`, hệ thống phải cắt `delta` buổi từ tập `trimmable-future` theo `date DESC`, chỉ xóa dòng `lesson` của `active` enrollments.
- **Unwanted Behavior:** Hệ thống không được chỉnh sửa `invoice`, `payment_transaction`, `enrollment` `removed`, hay lịch sử `lesson` của học viên đã rời lớp.

#### `US-SYN-05` — Ma trận chặn an toàn, bảo toàn recording & chống race
> **Là** chủ hệ thống Teacher OS, **tôi muốn** mọi tình huống rủi ro đều bị chặn minh bạch kèm danh sách ngày vướng, recording được bảo toàn tuyệt đối và race condition bị rollback nguyên tử, **để** không mất dữ liệu dạy học hay video ghi hình.

- **If-then:** Nếu lớp `paused`, `manual`, có `class_session`, legacy `date IS NULL`, lịch không hợp lệ, giáo trình không đạt chuẩn, `target < protectedCount`, hoặc ngày bị cắt dính `class_assignment` / `lesson_material` / `attendance_absence_shift`, hệ thống phải từ chối bằng đúng mã lỗi trong Mục 3.2 và không ghi DB.
- **If-then:** Nếu ngày bị cắt có `class_session_meeting` mang recording R2, external URL hoặc `expired`, hệ thống phải giữ nguyên dòng meeting và file R2, chỉ xóa thông tin phòng Zoom tương lai và lên lịch xóa phòng Zoom sau commit.
- **Unwanted Behavior:** Nếu `syncHash` không khớp hoặc CAS trong `db.batch` thất bại, hệ thống phải trả `409`, rollback toàn bộ thay đổi và buộc UI tải lại Preview mới.

#### `US-SYN-06` — Phân quyền, Multi-tenant & UI/UX Responsive
> **Là** quản trị viên trung tâm, **tôi muốn** chỉ giáo viên phụ trách/admin mới được đồng bộ buổi thực tế, dữ liệu giữa các tổ chức cách ly hoàn toàn và giao diện dễ dùng trên cả mobile 320px/375px lẫn desktop, **để** đảm bảo an toàn vận hành.

- **Ubiquitous:** Mọi yêu cầu Preview/Execute đồng bộ buổi thực tế không có quyền `canManageClassStatus` phải bị chặn `403 FORBIDDEN`; mọi truy cập chéo tổ chức hoặc class-copy làm `templateId` phải trả `404`.
- **Ubiquitous:** Mọi modal và banner mới phải tuân thủ semantic tokens Light/Dark của `DESIGN.md`, hỗ trợ phím `Escape` đúng stack modal và không tràn ngang ở `320px`, `375px`, `768px`, `1440px`.

---

### 5.3. Bảng Acceptance Criteria (`AC-1..AC-20`)

| Mã AC | Tầng | Liên kết BR | Điều kiện đầu vào & Thao tác | Kết quả mong đợi có thể kiểm chứng |
|---|---|---|---|---|
| `AC-1` | BE | `BR-SYN-001`, `BR-SYN-005`, `BR-SYN-007` | Lớp `auto` có 2 buổi đã học, tổng 10 buổi, có 1 kỳ nghỉ `organization_holiday` (scope `org` hoặc `classes`) nằm trong vùng ngày tiếp theo; giáo trình hiện tại có 14 bài. Gọi Preview rồi Execute Luồng 1. | Tạo thêm đúng 4 buổi `upcoming` từ sau `max(maxExistingLessonDate, todayVN)`, bỏ qua đúng ngày nghỉ lễ và ngày đã có lịch; `class.sessions_total = 14`; `session_package.total = 14` cho mọi `active` enrollment. |
| `AC-2` | BE | `BR-SYN-001`, `BR-SYN-002`, `BR-SYN-006`, `BR-SYN-007` | Lớp `auto` có 12 buổi (2 buổi `settled`, 10 buổi `upcoming` tương lai không vướng bài tập/tài liệu/bù vắng); giáo trình hiện tại có 8 bài. Gọi Preview rồi Execute Luồng 1. | Cắt đúng 4 buổi `upcoming` cuối cùng (`date DESC`); giữ nguyên 100% ngày, giờ, trạng thái và điểm danh của 2 buổi `settled`; `class.sessions_total = 8`; `session_package.total = 8`. |
| `AC-3` | BE | `BR-SYN-003`, `BR-SYN-004` | Lớp có 2 học viên active; buổi 1 HV A `absent`, HV B còn `upcoming` (đã qua giờ kết thúc theo UTC+7); buổi 2 cả hai `upcoming` (đã qua giờ kết thúc); buổi 3 đang diễn ra (`start <= now < end`); buổi 4 tương lai. Execute với `markElapsedAsCompleted = true` (mặc định). | Buổi 1: HV A giữ nguyên `absent`, HV B chuyển `completed` (`attendance = NULL`, `completedAt` khác null). Buổi 2: cả hai chuyển `completed`. Buổi 3 & 4: giữ nguyên `upcoming`. `syllabus_lesson.status` lần lượt `['done', 'done', 'upcoming', 'upcoming']`, không sót `'current'`. |
| `AC-4` | BE | `BR-SYN-002`, `BR-SYN-003`, `BR-SYN-004` | Cùng dữ liệu buổi quá khứ chưa điểm danh như `AC-3`, gọi Preview & Execute với `markElapsedAsCompleted = false` (kể cả khi thử cắt ngắn hơn số buổi đã qua giờ). | Các dòng `elapsed-unmarked` giữ nguyên `status = 'upcoming'`; `syllabus_lesson.status` tương ứng đặt `'upcoming'`; nếu giáo trình đích ít hơn số buổi đã học/đã qua giờ/đang diễn ra → chặn `409 SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS`. |
| `AC-5` | BE | `BR-SYN-004`, `BR-SYN-005`, `BR-SYN-007` | Luồng 2: lớp `auto` đang có buổi thực tế, gọi Execute trên endpoint sync với `syncSessions = true`, `syncHash` hợp lệ, cùng (a) template gốc đã cập nhật hoặc (b) `templateId` của template khác còn tồn tại. | Cập nhật nguyên tử trong 1 batch: nội dung cây giáo trình, `sourceTemplateId`, `lesson` (thêm/cắt + đánh dấu quá khứ nếu bật), `syllabus_lesson.status`, `class.sessions_total`, và `session_package.total`. |
| `AC-6` | BE | `BR-SYN-008` | Gọi `POST /api/classes/:id/curriculum/sync` với `{}` hoặc `{ templateId }` (không truyền `syncSessions` hoặc truyền `false`), bao gồm cả tình huống lớp đang `paused`. | Giữ nguyên 100% hành vi `#700`: không đổi `lesson`, không đổi `class.sessions_total` khi lớp có `lesson`, không đổi `session_package.total`, giữ `previousStatuses` 1..N, không chặn lớp `paused` cho sync nội dung thuần; toàn bộ `sync-curriculum.test.ts` và `class-status.test.ts` pass không sửa kỳ vọng. |
| `AC-7` | BE | `BR-SYN-007` | Lớp có 1 `invoice` đã phát hành (`paid` hoặc `unpaid`), 1 `enrollment` `removed` có 2 buổi lịch sử, 1 `enrollment` `invited`, và 1 học viên tái ghi danh có `priorDates` từ lần `removed` trước. Thực hiện mở rộng rồi cắt bớt buổi. | Mọi `invoice`/`payment_transaction` không thay đổi từng trường; enrollment `removed` cùng `lesson` lịch sử & `session_package` cũ không bị đụng; học viên tái ghi danh cập nhật `session_package.total` khớp đúng số dòng dạy `active` của chính mình (không cộng trùng `priorDates`); `invited` khi kích hoạt sau này nhận `sessions_total` mới. |
| `AC-8` | BE | `BR-SYN-012` | Gọi Preview & Execute đồng bộ buổi thực tế khi: (a) thiếu session, (b) vai trò `ta`, (c) `classId` khác org, (d) `templateId` khác org, (e) `templateId` là ID bản copy của lớp. | (a) `401`; (b) `403 FORBIDDEN`; (c)(d)(e) `404` không làm lộ tồn tại dữ liệu. |
| `AC-9` | BE | `BR-SYN-001`, `BR-SYN-005` | Thực hiện Preview/Execute đồng bộ buổi thực tế trên: (a) lớp `paused`, (b) lớp `manual` / có `class_session`, (c) lớp legacy `lesson.date IS NULL`, (d) lịch cấu trúc không hợp lệ khi cần expand, (e) giáo trình đích 0 bài / 53 bài / >500 nodes / kỳ nghỉ phủ kín lịch (`SCAN_CAP_DAYS`). | Trả đúng mã lỗi chặn: (a) `409 CLASS_PAUSED`; (b) `409 MANUAL_SESSIONS_EXIST` / `MANUAL_CLASS_NOT_SUPPORTED`; (c) `409`/`422 LEGACY_UNDATED_CLASS`; (d) `422 CURRICULUM_INVALID_CLASS_SCHEDULE`; (e) `422` (`CURRICULUM_EMPTY_TEMPLATE`, `CURRICULUM_TOO_MANY_LESSONS`, `CURRICULUM_TEMPLATE_TOO_LARGE`, `CURRICULUM_HOLIDAY_SCAN_CAP`). DB không đổi. |
| `AC-10` | BE | `BR-SYN-002` | Lớp có 4 buổi bảo vệ (gồm `completed`, `absent`, `cancelled`, dòng chỉ có `attendanceNote`, hoặc buổi đã qua giờ/đang diễn ra); giáo trình đích có 3 bài. Gọi Preview/Execute. | Trả `409 SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS` kèm `protectedCount >= 4`, `targetLessonCount = 3` và `protectedDates`; DB không đổi. |
| `AC-11` | BE | `BR-SYN-006` | Ngày nằm trong `candidateTrimDates` có: (a) `class_assignment.session_date`, (b) `lesson_material.date`, hoặc (c) `attendance_absence_shift` (`source_lesson_id` hoặc `makeup_lesson_id`). Gọi Preview/Execute. | Trả `409` đúng mã (`TRIM_DATES_HAVE_ASSIGNMENTS`, `TRIM_DATES_HAVE_MATERIALS`, `TRIM_DATES_HAVE_ABSENCE_SHIFT`) kèm danh sách `blockingDates`; DB không đổi. |
| `AC-12` | BE | `BR-SYN-009` | Ngày trong `candidateTrimDates` có `class_session_meeting` gồm: ngày A có `recordingStorageKey` (R2), ngày B có `recordingUrl` (external), ngày C có `recordingStatus = 'expired'`, ngày D chỉ có `zoomMeetingId` (không recording). Thực hiện Execute cắt buổi. | Ngày A/B/C: giữ dòng `class_session_meeting` và file R2, giữ metadata recording (C giữ `'expired'`), xóa `zoomMeetingId`, `zoomAccountId`, `scheduledStartMs`, `scheduledEndMs`, `joinUrl`, `recordingZoomTrashNextRetryAt`. Ngày D: xóa dòng meeting (có guard SQL). Các phòng Zoom cũ được đưa vào `syncZoomMeetingsAfterReschedule` sau commit. |
| `AC-13` | BE | `BR-SYN-010` | Lấy `syncHash` từ Preview, sau đó thay đổi dữ liệu lớp (điểm danh, đổi `startDate`/`schedule`, pause lớp, gắn bài tập/tài liệu, đồng bộ recording, hoặc sửa giáo trình) trước khi gửi Execute — và mô phỏng race song song ngay trước `db.batch`. | Trả `409 SYNC_HASH_MISMATCH` hoặc `CLASS_STATE_CHANGED`; rollback nguyên tử 100%, không tạo trạng thái nửa vời giữa `lesson`, `syllabus`, `sessions_total` và `session_package`. |
| `AC-14` | BE | `BR-SYN-011` | Lớp `auto` có 0 dòng `lesson` (0 học viên active), `sessions_total = 4`, giáo trình có 6 bài; sau đó gọi lặp lại Preview & Execute khi mọi thứ đã khớp. | Lần 1 cập nhật `class.sessions_total = 6` sạch sẽ; lần 2 Preview báo 0 thay đổi và Execute giữ nguyên trạng thái idempotent. |
| `AC-15` | FE | `BR-SYN-001`, `BR-SYN-003`, `BR-SYN-012` | Lớp `auto` có độ lệch giữa giáo trình và `sessionsTotal` (hoặc sau gỡ+nhập / thêm/xóa bài trong "Quản lý buổi"). Kiểm tra với `teacher` và `ta`, lớp `active` và `paused`/`manual`. | Với `teacher` trên lớp `active` `auto`: hiển thị cảnh báo lệch + CTA mở hộp thoại Xem trước (hiển thị số buổi trước→sau, ngày đánh dấu Đã học với checkbox mặc định bật, ngày thêm/cắt, cảnh báo giữ recording nếu có, ghi chú không đổi hóa đơn). Với `ta`, lớp `paused` hoặc `manual`: ẩn/khóa CTA đồng bộ buổi thực tế. |
| `AC-16` | FE | `BR-SYN-008` | Mở `SyncCurriculumModal` trên lớp có `hasRealSessions = true` ở 3 trạng thái (`synced`, `out-of-sync`, `missing-source-template`). | Mặc định checkbox đồng bộ buổi thực tế TẮT, giữ đúng copy lưu ý `#700` (pass `sync-curriculum-modal.test.tsx`); khi bật lên tự gọi Preview, hiển thị diff + checkbox `markElapsedAsCompleted` mặc định bật; nút `"Đồng bộ lại"` vẫn `disabled` khi `synced`, còn CTA `"Đổi template"` vẫn cho chọn template khác kể cả khi template gốc chưa bị xóa. |
| `AC-17` | FE | `BR-SYN-010` | Mô phỏng server trả các mã chặn (`CLASS_PAUSED`, `SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS`, `TRIM_DATES_HAVE_ASSIGNMENTS`, `TRIM_DATES_HAVE_MATERIALS`, `TRIM_DATES_HAVE_ABSENCE_SHIFT`, `SYNC_HASH_MISMATCH`) và tình huống `committed`/`outcome-unknown`. | Hiển thị thông báo tiếng Việt rõ ràng kèm danh sách ngày bị vướng; khi `SYNC_HASH_MISMATCH` tự tải lại Preview mới; khi `saving` chặn double-submit; khi `committed`/`outcome-unknown` giữ modal mở, khóa nút submit và hiển thị `KernelSubmitNotice`. |
| `AC-18` | E2E | `BR-SYN-001`..`BR-SYN-007` | Lớp `auto` có học viên active, đã qua 2 buổi chưa điểm danh, có 1 kỳ nghỉ lễ phía trước và 1 hóa đơn. Giáo viên gỡ giáo trình cũ + nhập template mới dài hơn (hoặc thêm/xóa bài trong "Quản lý buổi") → mở đồng bộ buổi học → xem trước → xác nhận. | Xem trước hiển thị đúng 2 buổi quá khứ sẽ đánh dấu Đã học và các ngày mới né ngày nghỉ lễ; sau xác nhận: StatCard `buổi đã diễn ra`, danh sách buổi, `syllabus_lesson.status` trong "Quản lý buổi", và gói buổi học viên đều khớp giáo trình mới; hóa đơn không đổi. |
| `AC-19` | E2E | `BR-SYN-008` | Chạy lại `apps/e2e/specs/class-sync-curriculum.spec.ts` (`#700` test #1, #2, #3) và thêm kịch bản E2E mới bật tùy chọn đồng bộ buổi thực tế + đổi sang template khác trong `SyncCurriculumModal`. | Cả 3 test `#700` cũ PASS nguyên vẹn (test #1 nút `"Đồng bộ lại"` disabled khi synced; test #2 giữ nguyên `0/3` và 3 dòng buổi khi tắt tùy chọn); kịch bản mới bật tùy chọn đồng bộ thành công cả nội dung lẫn lịch buổi. |
| `AC-20` | E2E | `BR-SYN-002`, `BR-SYN-006`, `BR-SYN-010` | Kiểm chứng tình huống chặn (cắt buổi có bài tập hoặc ít hơn số buổi bảo vệ) và quét layout modal/banner ở 320px, 375px, 768px, 1440px cả Light & Dark. | Hiển thị đúng ngày bị vướng khi chặn; không tràn ngang (`scrollWidth <= innerWidth`) ở cả 4 viewport Light & Dark; phím `Escape` đóng đúng modal trên cùng theo stack và tuân thủ chuẩn `DESIGN.md`. |

---

## 6. Điểm mở cần thống nhất với Khoa (System Architect) & Linh (UX Designer)

1. **(Khoa) Hình thái API & tính nguyên tử Luồng 2:** Tách cặp endpoint `preview`/`apply` cho Luồng 1 và mở rộng `POST /api/classes/:id/curriculum/sync` (kèm endpoint `preview` nhận optional `templateId`) hay thống nhất chung một endpoint `curriculum/sync-sessions`?
   - *Đề xuất PO:* Luồng 2 khi bật `syncSessions` chạy nguyên tử trong **1 `db.batch`** cùng thao tác cập nhật giáo trình để tránh lỗi nửa chừng giữa nội dung giáo trình và lịch buổi.
2. **(Khoa) Xử lý `holiday_session_shift.makeup_date` nằm trong tập ngày bị cắt:** Nếu lớp từng bị dời lễ (`D3 → D13`), sau đó cắt từ 12 xuống 10 buổi khiến `D13` rơi vào cuối lịch cần cắt — chốt giữa:
   - (a) Chặn cắt ngày là `holiday_session_shift.makeup_date` ở v1 (an toàn tuyệt đối cho hoàn tác lễ TOS-13), hay
   - (b) Remap/cập nhật `holiday_session_shift` để lớp từng có nghỉ lễ vẫn cắt bớt buổi được.
   - *Đề xuất PO:* Ưu tiên hỗ trợ nếu không gây rủi ro toàn vẹn cho TOS-13 & `materializeScheduleForEnrollment`; nếu quá phức tạp cho v1 thì chặn rõ kèm hướng dẫn để Khoa chốt kỹ thuật.
3. **(Khoa) Ranh giới buổi đang diễn ra (`startMs <= nowMs < endMs`):** Đề xuất PO là không tự động đánh dấu `completed` (chưa qua giờ kết thúc `endMs`), đồng thời đưa vào tập `protected` không cho cắt buổi đang dạy.
4. **(Khoa) Side-effects & trần D1 batch:**
   - (a) Đề xuất PO: **bỏ qua** `runFeedbackAutoTriggerHook` đối với các buổi quá khứ được đánh dấu `completed` hàng loạt khi đồng bộ để tránh bắn popup khảo sát bất ngờ.
   - (b) Đề xuất PO: chưa tự động phát thông báo `schedule_changed` cho học viên khi thêm/cắt buổi tương lai ở v1 (ghi chú rõ trong modal để giáo viên chủ động thông báo nếu cần).
   - (c) Xác nhận giới hạn & chunking câu lệnh `db.batch` trên Cloudflare D1 khi lớp có nhiều học viên active nhân với nhiều buổi thêm/cắt.
5. **(Linh) Điểm vào UI cho Luồng 1 & nút "Đổi template" ở Luồng 2:**
   - (a) Thống nhất vị trí hiển thị banner lệch buổi (Tab Giáo trình + modal Quản lý buổi là bắt buộc; cân nhắc thêm banner nhẹ ở Tab Buổi học & luyện tập) và lối mở thủ công khi `totalLessons === sessionsTotal` nhưng `syllabus_lesson.status`/buổi quá khứ đang lệch.
   - (b) Thiết kế CTA `"Đổi template"` tách biệt khỏi nút `"Đồng bộ lại"` (đảm bảo E2E `#700` test #1 giữ nguyên) và bố cục vùng Preview diff + danh sách ngày bị vướng đáp ứng reflow tốt ở `320px` (Light/Dark).
