# Đặc tả Sản phẩm (PO Spec): Điều chỉnh hạn nộp (Deadline) bài tập đã giao

- **Mã sáng kiến:** `INIT-EAD`
- **Worktree / Nhánh:** `/data/projects/teacher-os-feat-edit-assignment-deadline` (`feat/edit-assignment-deadline`, nền `origin/develop` @ `ab1efd30`)
- **Ngày lập:** `2026-12-16`
- **Người lập:** Thảo — Product Owner (Teacher OS)
- **Trạng thái:** Sẵn sàng bàn giao cho UX Designer, System Architect, Developer và Test Architect
- **Nguồn đối chiếu codebase:**
  - `packages/db/src/schema/class-assignment.ts`, `packages/db/src/schema/quiz-attempt.ts`, `packages/db/src/schema/notification-record.ts`
  - `packages/api/src/contracts.ts`, `packages/api/src/vietnam-date.ts`
  - `packages/auth/src/role.ts`
  - `apps/server/src/app.ts`, `apps/server/src/routes/kernel.ts`, `apps/server/src/routes/snapshot.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/routes/enrollment-activation.ts`
  - `apps/server/src/lib/assignments/class-assignment-service.ts`
  - `apps/server/src/lib/notifications/emit.ts`, `apps/server/src/lib/notifications/enqueue.ts`, `apps/server/src/lib/notifications/templates.ts`, `apps/server/src/lib/notifications/daily-deadline-reminder.ts`
  - `apps/web/src/components/classes/class-assignments-tab.tsx`, `apps/web/src/components/classes/assign-class-prompt-modal.tsx`, `apps/web/src/components/assignments/recall-class-assignment-modal.tsx`, `apps/web/src/components/assignments/prompt-preview-panel.tsx`, `apps/web/src/components/assignments/assignment-status.ts`, `apps/web/src/routes/_auth/assignments/index.tsx`, `apps/web/src/components/class-detail/session-materials-modal.tsx`, `apps/web/src/routes/_auth/notifications/index.tsx`, `apps/web/src/routes/_auth/dashboard.tsx`
  - `apps/student/src/components/overview/*`, `apps/student/src/components/class/*`, `apps/student/src/components/quiz/*`, `apps/student/src/lib/assignment-status.ts`, `apps/student/src/lib/student-overview-selectors.ts`

---

## 1. Bối cảnh, Bài toán & Mục tiêu sản phẩm

### 1.1. Hiện trạng & nỗi đau người dùng
1. Trong Teacher OS hiện tại, lượt giao bài tập cho lớp (`class_assignment`) chỉ hỗ trợ tạo lượt giao (`POST /classes/:id/assignments` và `POST /classes/:id/assignments/bulk`), bổ sung học viên (`POST /classes/:id/assignments/:assignmentId/targets`) và **thu hồi hoàn toàn** (`DELETE /classes/:id/assignments/:assignmentId` qua `recallClassAssignment`). Hệ thống chưa có thao tác chỉnh sửa hạn nộp (`due` / `dueAt`).
2. Khi giáo viên chọn nhầm ngày/giờ hạn nộp hoặc phát sinh nhu cầu dời hạn (lớp nghỉ đột xuất, dời lịch học, khối lượng bài tập nặng, hỗ trợ học viên nộp bù), giáo viên buộc phải **Thu hồi bài tập rồi giao lại từ đầu**:
   - Mất nhiều thao tác chọn lại đề, chọn lại buổi học, chọn lại học viên và nhập lại ghi chú.
   - Thao tác thu hồi **xóa vĩnh viễn toàn bộ bản làm dở (`quiz_attempt.status = 'in_progress'`)**, bao gồm bài viết `essay` đang soạn dở, đáp án trắc nghiệm `answers` đã lưu tạm và file ghi âm Speaking (`mediaKey`) trên R2.
   - **Bế tắc hoàn toàn khi đã có học viên nộp bài:** `recallClassAssignment` chặn cứng bằng mã lỗi `409 ASSIGNMENT_HAS_SUBMISSIONS` ngay khi có ít nhất 1 học viên đã nộp (`class_assignment_target.submitted_at IS NOT NULL` hoặc `quiz_attempt` có `mode = 'assignment'` và `status = 'submitted'`). Giáo viên không thể điều chỉnh hạn để gia hạn cho những học viên còn lại.

### 1.2. Mục tiêu & giá trị kỳ vọng
- Cho phép giáo viên điều chỉnh ngày và giờ hạn nộp của bài tập đã giao trong **1 thao tác ngắn (< 10 giây)** tại mọi điểm quản lý bài tập đã giao.
- Hỗ trợ xuyên suốt 100% tình huống thực tế: đổi hạn khi chưa có ai nộp (`0/N`), khi đang có học viên làm dở (`in_progress`), khi đã có một phần (`0 < k < N`) hoặc toàn bộ học viên (`N/N`) nộp bài, và khi bài đã quá hạn cần gia hạn thêm — **bảo toàn tuyệt đối 100% bài làm và điểm chấm**.
- Tự động thông báo kịp thời tới học viên chưa nộp (kèm tùy chọn tắt để tránh spam khi giáo viên sửa liên tiếp nhiều lần) và tự động đồng bộ lịch cron nhắc hạn 06:00 sáng giờ Việt Nam.

---

## 2. Phạm vi (In-scope / Out-of-scope)

| Hạng mục | In-scope (v1) | Out-of-scope (không làm trong v1) | Lý do / Ghi chú đối chiếu codebase |
| :--- | :--- | :--- | :--- |
| **Loại bài tập** | Bài tập giao lớp thường (`class_assignment.class_study_pack_id IS NULL`), bao gồm:<br>- Bài tập chung cấp lớp (`sessionDate === null`)<br>- Bài tập gắn buổi học cụ thể (`sessionDate !== null`) | Bài tập thuộc Bộ đề tự học / Self Study Plan (`class_assignment.class_study_pack_id !== null`) | Bộ đề tự học có `availableAt` & `dueAt` quản lý riêng theo gói `class_study_pack` (`study-pack-assign.ts`), không nằm trong `snapshot.classAssignments`. API chỉnh hạn phải trả `404 ASSIGNMENT_NOT_FOUND` giống `recallClassAssignment` và `addTargets`. |
| **Phạm vi đối tượng (`targetScope`)** | Cả lượt giao cả lớp (`targetScope = "class"`) lẫn lượt giao cho cá nhân / nhóm học viên chọn lọc (`targetScope = "selected"`) | Gia hạn cá biệt cho từng học viên riêng lẻ (per-student deadline override) | `class_assignment_target` không có cột hạn nộp riêng; 1 lượt giao = 1 hạn nộp chung (`due`, `dueAt`). |
| **Trường dữ liệu chỉnh sửa** | Chỉ chỉnh cặp trường hạn nộp: ngày `due` (`yyyy-mm-dd`) và giờ `dueTime` (`HH:mm` giờ VN UTC+7) → đồng bộ `due` & `dueAt` | Chỉnh sửa đề (`promptId`), tiêu đề snapshot (`title`), ngày buổi học (`sessionDate`), ghi chú (`note`), hoặc xóa/thay danh sách học viên mục tiêu | Giữ thay đổi gọn, an toàn snapshot đề và không ảnh hưởng thống kê theo buổi học. |
| **Dữ liệu legacy trước #572** | Lượt giao cũ có `dueAt === null` (chỉ có `due`) — khi lưu sẽ chuẩn hóa sang đầy đủ `due` + `dueAt` | Migration hàng loạt dữ liệu cũ không qua thao tác sửa | Đảm bảo không làm sai lệch nhãn lịch sử của các bài cũ không được đụng tới. |
| **Tiến độ nộp bài & hạn hiện tại** | Mọi trạng thái:<br>- Chưa ai nộp (`0/N`)<br>- Có HV đang làm dở (`in_progress`)<br>- Đã có một phần (`0 < k < N`) hoặc toàn bộ (`N/N`) nộp bài<br>- Bài đang mở hoặc đã quá hạn muốn gia hạn | Chỉnh sửa hạn hàng loạt nhiều lượt giao cùng lúc (bulk edit deadline) | Bulk edit dễ gây nhầm lẫn về ngưỡng quá khứ/cảnh báo trễ hạn khác nhau giữa các lớp. |
| **Trạng thái lớp học** | Cả lớp `status = "active"` và `status = "paused"` | — | Đồng nhất với `recallClassAssignment`; giáo viên hay cần gia hạn khi lớp tạm nghỉ/tạm dừng. |
| **Chính sách nộp bài trên Student Portal** | Tự động cập nhật nhãn trạng thái (`Quá hạn`, `Đang mở`, `Đã nộp`, `Đã nộp · trễ hạn`) và hiển thị hạn mới theo `evaluateAssignmentDeadline` | Khóa cứng nút nộp bài khi quá hạn (hard-lock submit) | `apps/server/src/routes/student.ts` hiện không chặn submit theo `dueAt`; v1 giữ nguyên chính sách cho phép nộp trễ và gắn nhãn trễ hạn. |
| **Điểm vào UI giáo viên** | 3 điểm vào:<br>1. Tab Bài tập trong Chi tiết lớp<br>2. Tab "Lịch sử giao" trong Ngân hàng bài tập<br>3. Section "Bài tập đã giao cho buổi này" trong Modal Tài liệu buổi học | Nút sửa nhanh trực tiếp trên Teacher Dashboard hoặc TemplateComposerModal | Dashboard và composer chỉ đóng vai trò tổng hợp / chèn nội dung nhắc buổi học. |
| **Thông báo học viên** | Event type mới `assignment_deadline_updated` (gửi email + in-app cho HV active chưa nộp khi bật checkbox) + đồng bộ tự nhiên với cron 06:00 VN `daily-deadline-reminder.ts` | Thu hồi/sửa nội dung email `assignment_published` đã gửi trước đó | Giữ nguyên tính bất biến của nhật ký thông báo đã gửi. |
| **Công cụ MCP** | Thiết kế service thuần tại `class-assignment-service.ts` để tái sử dụng về sau | Bổ sung tool MCP mới trong `apps/server/src/lib/mcp/class-assignment-tools.ts` | Không bắt buộc trong phạm vi v1. |

---

## 3. Cây Ticket (Initiative → Epic → Stories), EARS & Gherkin

### Tổng quan cấu trúc cây Ticket

```text
INIT-EAD: Cho phép giáo viên điều chỉnh hạn nộp (deadline) bài tập đã giao
├── EP-EAD-01: Backend API & Dịch vụ cập nhật hạn nộp an toàn dữ liệu và phân quyền
│   ├── ST-EAD-01: Dịch vụ & API cập nhật hạn nộp (due & dueAt) và bảo toàn dữ liệu bài làm
│   └── ST-EAD-02: Phân quyền RBAC, cách ly tổ chức/lớp và bảo vệ phạm vi bài tập thường
├── EP-EAD-02: Thông báo thay đổi hạn nộp & Đồng bộ nhắc hạn học viên
│   └── ST-EAD-03: Phát thông báo đổi hạn cho học viên chưa nộp & đồng bộ cron nhắc hạn 06:00 VN
└── EP-EAD-03: Trải nghiệm UI Giáo viên (3 điểm vào) & Đồng bộ hiển thị hai chiều
    ├── ST-EAD-04: Modal dùng chung chỉnh sửa hạn nộp với validation giờ VN & cảnh báo rút ngắn hạn
    ├── ST-EAD-05: Tích hợp điểm vào "Đổi hạn" tại Tab Bài tập lớp, Lịch sử giao & Modal Buổi học
    └── ST-EAD-06: Đồng bộ hiển thị hạn nộp và trạng thái quá hạn/nộp trễ trên Teacher Web & Cổng Học viên
```

---

### Epic `EP-EAD-01`: Backend API & Dịch vụ cập nhật hạn nộp an toàn dữ liệu và phân quyền

#### Story `ST-EAD-01`: Dịch vụ & API cập nhật hạn nộp (`due` & `dueAt`) và bảo toàn dữ liệu bài làm
- **User Story:** Là giáo viên / quản trị viên lớp học, tôi muốn gọi API cập nhật ngày và giờ hạn nộp của một lượt giao bài tập bất kể trạng thái nộp bài hiện tại để điều chỉnh lịch nộp mà không làm mất bài làm dở hay điểm đã chấm của học viên.
- **Acceptance Criteria (EARS):**
  1. **[Ubiquitous]** Hệ thống chỉ cho phép lưu hạn nộp mới khi `due` là chuỗi ISO `yyyy-mm-dd` hợp lệ lịch (kiểm tra qua `parseStartDateStrict`) và `dueTime` (tùy chọn, mặc định `"23:59"`) khớp `TIME_REGEX` 24h (`00:00`–`23:59`).
  2. **[Event-driven]** Khi giáo viên gửi yêu cầu cập nhật hạn nộp hợp lệ với ngày `due >= todayVN` theo múi giờ `Asia/Ho_Chi_Minh` (`UTC+7`), dịch vụ phải tính `dueAtMs = vietnamDateTimeMs(due, effectiveDueTime)` và cập nhật nguyên tử hai cột `class_assignment.due` và `class_assignment.due_at` sao cho `vietnamDateKeyOf(dueAt) === due` và `dueAt !== null`.
  3. **[State-driven]** Khi lượt giao bài đang ở bất kỳ trạng thái tiến độ nào (chưa ai nộp, có học viên đang làm dở `in_progress`, có một phần hoặc toàn bộ học viên đã nộp, hoặc đã quá hạn so với mốc cũ) hoặc thuộc lớp đang `active` hay `paused`, hệ thống vẫn phải cho phép cập nhật hạn nộp và giữ nguyên 100% bản ghi `class_assignment_target` (kể cả `submittedAt`), `quiz_attempt` (kể cả `status`, `answers`, `essay`, `media_*`, `correctCount`, `grade_*`, `gradedAt`, `submittedAt`), `quiz_attempt_annotation`, `ai_grading_draft` và tệp media trên R2.
  4. **[Unwanted behavior]** Nếu `due` không đúng định dạng, ngày không tồn tại trên lịch (ví dụ `2026-02-31`), `dueTime` sai định dạng, hoặc `due < todayVN`, hệ thống phải từ chối cập nhật với HTTP `400`, `code: "INVALID_DATE"`, `reason: "invalid-date"`.
  5. **[Unwanted behavior]** Nếu `due === todayVN`, `effectiveDueTime !== "23:59"`, và `vietnamDateTimeMs(due, effectiveDueTime) <= now.getTime()`, hệ thống phải từ chối cập nhật với HTTP `400`, `code: "PAST_TIME"`, `reason: "past-time"`.
  6. **[State-driven]** Khi `due === todayVN` và `effectiveDueTime === "23:59"` (kể cả trong khung giờ từ `23:59:00` đến `23:59:59` VN hoặc sau khi so sánh `<= now`), hệ thống vẫn chấp nhận hạn cuối ngày `23:59` đồng nhất với luồng giao bài mới.
  7. **[Event-driven]** Khi giá trị hạn mới trùng hoàn toàn với giá trị hiện tại trên lượt giao đã có `dueAt !== null`, API phải trả `200 OK` idempotent với `changed: false`, `notifiedStudentCount: 0` và không ghi đè dữ liệu hay phát thông báo.

- **Kịch bản Gherkin:**
```gherkin
Feature: Cập nhật hạn nộp bài tập đã giao và bảo toàn dữ liệu bài làm

  Scenario: Gia hạn bài tập đã quá hạn khi đã có học viên nộp bài và có học viên đang làm dở
    Given một lượt giao bài tập thường "ca-1" có hạn cũ "2026-12-10" (dueAt "2026-12-10T16:59:00.000Z")
    And học viên A đã nộp bài với submittedAt "2026-12-10T10:00:00.000Z", điểm chấm gradeFeedback "Tốt"
    And học viên B đang có quiz_attempt trạng thái "in_progress" với bài viết essay và file R2 mediaKey "speaking/b.webm"
    And thời điểm hiện tại theo giờ Việt Nam là "2026-12-16 23:11"
    When giáo viên cập nhật hạn nộp của "ca-1" thành due "2026-12-20", dueTime "21:30"
    Then API trả về mã 200 với due "2026-12-20", dueAt "2026-12-20T14:30:00.000Z", changed true
    And bản ghi class_assignment_target của học viên A giữ nguyên submittedAt "2026-12-10T10:00:00.000Z"
    And bản ghi quiz_attempt và gradeFeedback của học viên A không bị thay đổi
    And bản ghi quiz_attempt "in_progress", essay và mediaKey của học viên B được giữ nguyên 100%

  Scenario: Từ chối hạn nộp ở ngày quá khứ hoặc giờ đã qua trong ngày hôm nay
    Given thời điểm hiện tại theo giờ Việt Nam là "2026-12-16 15:00"
    When giáo viên gửi yêu cầu đổi hạn với due "2026-12-15", dueTime "23:59"
    Then API trả về mã 400 với code "INVALID_DATE" và reason "invalid-date"
    When giáo viên gửi yêu cầu đổi hạn với due "2026-12-16", dueTime "14:00"
    Then API trả về mã 400 với code "PAST_TIME" và reason "past-time"

  Scenario: Chấp nhận hạn mặc định cuối ngày 23:59 của ngày hôm nay và chuẩn hóa dữ liệu legacy
    Given lượt giao bài tập legacy "ca-legacy" có due "2026-12-16" và dueAt null
    When giáo viên gửi yêu cầu cập nhật hạn với due "2026-12-16" và không truyền dueTime
    Then API dùng mặc định dueTime "23:59" theo giờ Việt Nam
    And lưu thành công due "2026-12-16" và dueAt "2026-12-16T16:59:00.000Z"

  Scenario: Gửi lại đúng ngày giờ hiện tại (No-op) không tạo ghi nhận thừa
    Given lượt giao bài "ca-1" đã có due "2026-12-20" và dueAt "2026-12-20T14:30:00.000Z"
    When giáo viên gửi yêu cầu cập nhật hạn thành due "2026-12-20", dueTime "21:30"
    Then API trả về mã 200 với changed false và notifiedStudentCount 0
```

---

#### Story `ST-EAD-02`: Phân quyền RBAC, cách ly tổ chức/lớp và bảo vệ phạm vi bài tập thường
- **User Story:** Là chủ trung tâm / quản trị hệ thống, tôi muốn thao tác chỉnh hạn nộp tuân thủ đúng ma trận phân quyền quản lý bài tập và cô lập nghiêm ngặt theo tổ chức/lớp/loại bài để ngăn chặn truy cập trái phép hoặc sửa nhầm bài thuộc Bộ đề tự học.
- **Acceptance Criteria (EARS):**
  1. **[Event-driven]** Khi người dùng đã xác thực có `membership.role` thuộc allowlist `canPublishGrade` (`owner`, `admin`, `teacher`, `class_teacher`) gửi yêu cầu chỉnh hạn cho bài tập thường thuộc đúng lớp và đúng `orgId` của mình, hệ thống phải cho phép thực thi.
  2. **[Unwanted behavior]** Nếu người dùng chưa đăng nhập (`!ctx`), hệ thống phải từ chối với HTTP `401` (`error: "unauthorized"`).
  3. **[Unwanted behavior]** Nếu người dùng có `membership.role` là `ta` hoặc bất kỳ giá trị ngoài allowlist `canPublishGrade`, hệ thống phải từ chối với HTTP `403`, `code: "FORBIDDEN"`.
  4. **[Unwanted behavior]** Nếu phiên đăng nhập là tài khoản cổng học viên (`session.role = "student"`) hoặc quản trị nền tảng (`session.role = "admin"`), middleware `bootstrapMiddleware` phải chặn với HTTP `403` (`STUDENT_ON_TEACHER_APP` hoặc `ADMIN_ON_TEACHER_APP`).
  5. **[Unwanted behavior]** Nếu `assignmentId` không tồn tại, thuộc `orgId` khác, thuộc `classId` khác, hoặc có `class_study_pack_id IS NOT NULL` (bài Bộ đề tự học), hệ thống phải trả HTTP `404`, `code: "ASSIGNMENT_NOT_FOUND"` và không tiết lộ sự tồn tại của bản ghi.

- **Kịch bản Gherkin:**
```gherkin
Feature: Phân quyền RBAC và cách ly phạm vi chỉnh hạn bài tập

  Scenario Outline: Vai trò thuộc nhóm quản lý bài tập được phép đổi hạn
    Given người dùng thuộc tổ chức "org-1" có vai trò "<role>"
    When người dùng gửi yêu cầu đổi hạn cho bài tập thường "ca-1" của lớp "cls-1" thuộc "org-1"
    Then hệ thống cho phép xử lý và trả về mã 200

    Examples:
      | role          |
      | owner         |
      | admin         |
      | teacher       |
      | class_teacher |

  Scenario: Trợ giảng (ta) bị chặn khi gọi API đổi hạn nộp
    Given người dùng thuộc tổ chức "org-1" có vai trò "ta"
    When người dùng gửi yêu cầu đổi hạn cho bài tập "ca-1" của lớp "cls-1"
    Then API trả về mã 403 với code "FORBIDDEN"
    And hạn nộp của "ca-1" trong cơ sở dữ liệu không thay đổi

  Scenario: Chặn chéo tổ chức, chéo lớp và bài thuộc Bộ đề tự học
    Given bài tập "ca-other" thuộc tổ chức "org-2" và bài tập "ca-pack" có classStudyPackId "pack-1" thuộc "org-1"
    When giáo viên của "org-1" gửi yêu cầu đổi hạn cho "ca-other" thuộc lớp "cls-1"
    Then API trả về mã 404 với code "ASSIGNMENT_NOT_FOUND"
    When giáo viên của "org-1" gửi yêu cầu đổi hạn cho "ca-pack" thuộc lớp "cls-1"
    Then API trả về mã 404 với code "ASSIGNMENT_NOT_FOUND"
```

---

### Epic `EP-EAD-02`: Thông báo thay đổi hạn nộp & Đồng bộ nhắc hạn học viên

#### Story `ST-EAD-03`: Phát thông báo đổi hạn cho học viên chưa nộp & đồng bộ cron nhắc hạn 06:00 VN
- **User Story:** Là giáo viên, tôi muốn hệ thống chỉ gửi thông báo cập nhật hạn cho những học viên chưa nộp (khi tôi chọn gửi) và tự động khớp lịch nhắc hạn hằng ngày để học viên nắm lịch mới kịp thời mà không làm phiền học viên đã hoàn thành bài.
- **Acceptance Criteria (EARS):**
  1. **[Event-driven]** Khi hạn nộp được cập nhật thành công (`changed === true`) và `notifyStudents !== false`, hệ thống phải phát sự kiện thông báo `assignment_deadline_updated` (nhóm `assignment`, `refType: "class_assignment"`, `refId: assignmentId`, `linkPath: "/learn/quizzes/${assignmentId}"`) tới đúng tập học viên thỏa đồng thời: nằm trong `class_assignment_target` (loại trừ `demo-student:%`), đang `enrollment.status = 'active'` trong lớp, và chưa nộp bài (`submittedAt IS NULL` và không có `quiz_attempt` `mode = 'assignment'`, `status = 'submitted'`).
  2. **[State-driven]** Khi học viên đã nộp bài hoặc đã nghỉ lớp (`enrollment.status !== 'active'`), hệ thống không được tạo bản ghi thông báo đổi hạn hay gửi email cho học viên đó.
  3. **[Optional]** Khi giáo viên truyền `notifyStudents: false` (hoặc toàn bộ học viên đều đã nộp bài), hệ thống vẫn lưu hạn nộp mới nhưng phải bỏ qua bước phát thông báo (`notifiedStudentCount = 0`).
  4. **[Ubiquitous]** Khóa `idempotencyKey` của thông báo đổi hạn phải có dạng `assignment_deadline_updated:${assignmentId}:${editedAtMs}:${studentId}` để cho phép gửi thông báo ở những lần điều chỉnh hợp lệ kế tiếp mà không bị xung đột với thông báo của lần chỉnh trước hay `assignment_published`.
  5. **[Unwanted behavior]** Khi pipeline gửi thông báo (`enqueueNotifications` hoặc Resend mailer) gặp lỗi hoặc học viên không có địa chỉ email, hệ thống phải xử lý fail-open (hạn nộp mới vẫn được giữ nguyên; học viên thiếu email vẫn nhận thông báo `in_app`).
  6. **[State-driven]** Sau khi hạn nộp `class_assignment.due_at` và `class_assignment.due` được cập nhật sang ngày `D` trong tương lai và lớp đang `active`, tác vụ cron `runDailyDeadlineReminderCron` (06:00 sáng giờ VN) vào ngày `D` phải tự động đưa bài tập này vào email nhắc hạn cho các học viên chưa nộp, đồng thời không gửi nhắc nhở ở ngày hạn cũ.

- **Kịch bản Gherkin:**
```gherkin
Feature: Thông báo đổi hạn nộp cho học viên chưa nộp và đồng bộ cron nhắc hạn

  Scenario: Chỉ gửi thông báo cho học viên đang học và chưa nộp bài khi notifyStudents=true
    Given bài tập "ca-1" giao cho 3 học viên đang active:
      | student | trạng thái bài làm | email             |
      | HV-1    | Đã nộp             | hv1@example.com   |
      | HV-2    | Đang làm dở        | hv2@example.com   |
      | HV-3    | Chưa mở bài        |                   |
    When giáo viên đổi hạn "ca-1" sang "2026-12-22 20:00" với notifyStudents true
    Then hệ thống tạo thông báo "assignment_deadline_updated" cho HV-2 (channels "email,in_app") và HV-3 (channels "in_app")
    And không tạo thông báo cho HV-1
    And kết quả trả về notifiedStudentCount là 2

  Scenario: Tắt thông báo để tránh làm phiền khi chỉnh sửa nháp nhiều lần
    Given bài tập "ca-1" còn 2 học viên chưa nộp
    When giáo viên đổi hạn "ca-1" với notifyStudents false
    Then hạn nộp mới được lưu thành công trong cơ sở dữ liệu
    And không có bản ghi "assignment_deadline_updated" nào được tạo
    And kết quả trả về notifiedStudentCount là 0

  Scenario: Cron nhắc hạn 06:00 sáng VN tự động nhắc đúng ngày hạn mới
    Given bài tập "ca-1" ở lớp active được dời hạn từ "2026-12-16" sang "2026-12-20 21:00"
    When cron runDailyDeadlineReminderCron chạy lúc 06:00 VN ngày "2026-12-16"
    Then bài tập "ca-1" không xuất hiện trong danh sách nhắc hạn ngày "2026-12-16"
    When cron runDailyDeadlineReminderCron chạy lúc 06:00 VN ngày "2026-12-20"
    Then bài tập "ca-1" xuất hiện trong email nhắc hạn của các học viên chưa nộp với mốc "21:00"
```

---

### Epic `EP-EAD-03`: Trải nghiệm UI Giáo viên (3 điểm vào) & Đồng bộ hiển thị hai chiều

#### Story `ST-EAD-04`: Modal dùng chung chỉnh sửa hạn nộp với validation giờ Việt Nam & cảnh báo rút ngắn hạn
- **User Story:** Là giáo viên, tôi muốn mở một hộp thoại gọn gàng hiển thị sẵn hạn hiện tại, nhập ngày/giờ hạn mới theo định dạng Việt Nam và thấy cảnh báo trước nếu mốc mới khiến bài đã nộp thành trễ hạn để tránh thao tác nhầm.
- **Acceptance Criteria (EARS):**
  1. **[Event-driven]** Khi modal chỉnh hạn mở cho một `ClassAssignment`, biểu mẫu phải tự điền sẵn ngày (`dd/mm/yyyy`) và giờ (`HH:mm` giờ VN, mặc định `"23:59"` nếu dữ liệu legacy có `dueAt === null`) từ hạn nộp hiện tại, kèm khối tóm tắt tên bài, tên lớp, buổi học (nếu có), hạn hiện tại, tiến độ `{submitted}/{total} đã nộp` và số học viên đang làm dở (nếu `> 0`).
  2. **[State-driven]** Khi bài tập còn ít nhất 1 học viên chưa nộp (`U > 0`), modal phải hiển thị checkbox `"Thông báo hạn nộp mới cho {U} học viên chưa nộp"` ở trạng thái mặc định bật; khi `U === 0`, ẩn checkbox và hiển thị ghi chú không gửi thông báo.
  3. **[State-driven]** Khi giáo viên chọn ngày/giờ mới hợp lệ nhưng sớm hơn `submittedAt` của `M >= 1` học viên đã nộp, modal phải hiển thị khối cảnh báo thông tin (non-blocking) nêu rõ số học viên `M` sẽ chuyển sang trạng thái `"Đã nộp · trễ hạn"`, vẫn giữ nút `"Lưu hạn nộp"` khả dụng.
  4. **[State-driven]** Khi ngày/giờ trên form trùng hoàn toàn với hạn hiện tại (với bài đã có `dueAt !== null`) hoặc ngày/giờ không hợp lệ (`< todayVN`, giờ quá khứ trong hôm nay trừ `23:59`, sai định dạng), nút `"Lưu hạn nộp"` không cho phép gửi thành công và hiển thị thông báo lỗi tiếng Việt rõ ràng ngay dưới trường nhập.
  5. **[Unwanted behavior]** Khi đang gửi yêu cầu (`saving === true`), modal phải khóa đóng ngoài ý muốn, đổi nhãn nút thành `"Đang lưu…"` và hỗ trợ cơ chế đồng bộ lại nếu gặp lỗi mạng bất định (`useKernelFormSubmit` + `KernelSubmitNotice`) hoặc chuyển sang trạng thái terminal với lỗi `403`/`404`.

- **Kịch bản Gherkin:**
```gherkin
Feature: Modal dùng chung chỉnh sửa hạn nộp bài tập

  Scenario: Mở modal và cập nhật hạn nộp thành công kèm thông báo
    Given giáo viên mở modal "Đổi hạn nộp bài tập" cho bài "Writing Task 1" có hạn hiện tại "23:59 16/12/2026" và 3/5 đã nộp
    When giáo viên nhập ngày mới "20/12/2026", giờ mới "20:00" và giữ nguyên checkbox thông báo cho 2 học viên chưa nộp
    And bấm nút "Lưu hạn nộp"
    Then hệ thống gọi API cập nhật hạn nộp với due "2026-12-20", dueTime "20:00", notifyStudents true
    And đóng modal, hiển thị toast thành công kèm số lượng học viên được thông báo

  Scenario: Cảnh báo không chặn khi rút ngắn hạn xuống trước thời điểm có học viên đã nộp
    Given bài tập có 1 học viên đã nộp vào "14:00 18/12/2026" và hạn hiện tại "23:59 22/12/2026"
    And thời điểm hiện tại là "09:00 17/12/2026"
    When giáo viên nhập hạn mới "12:00 18/12/2026"
    Then modal hiển thị hộp cảnh báo có 1 học viên đã nộp sau mốc hạn mới sẽ hiển thị là "Đã nộp · trễ hạn"
    And nút "Lưu hạn nộp" vẫn bấm được để lưu thay đổi

  Scenario: Xử lý lỗi bài tập đã bị thu hồi trước khi giáo viên bấm Lưu
    Given giáo viên đang mở modal đổi hạn cho bài "ca-1"
    And đồng nghiệp khác đã thu hồi "ca-1" trước đó
    When giáo viên bấm "Lưu hạn nộp"
    Then API trả về 404 ASSIGNMENT_NOT_FOUND
    And modal hiển thị thông báo "Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại." và nút "Đóng"
```

---

#### Story `ST-EAD-05`: Tích hợp điểm vào "Đổi hạn" tại Tab Bài tập lớp, Lịch sử giao & Modal Buổi học
- **User Story:** Là giáo viên có quyền quản lý bài tập, tôi muốn thấy nút "Đổi hạn" ở tất cả các nơi đang quản lý lượt giao bài (Tab Bài tập lớp, Tab Lịch sử giao trong Ngân hàng đề, và Modal Tài liệu buổi học) — kể cả khi bài đã có học viên nộp hoặc đã quá hạn — để thao tác trực tiếp ngay tại ngữ cảnh đang làm việc.
- **Acceptance Criteria (EARS):**
  1. **[Event-driven]** Tại Tab Bài tập của Chi tiết lớp (`class-assignments-tab.tsx`), mỗi thẻ bài đã giao phải hiển thị nút `"Đổi hạn"` cho người dùng có quyền `canPublishGrade` (kể cả khi `doneCount > 0`), đặt **ngoài** `<button aria-expanded>` của accordion và giữ nguyên trạng thái đóng/mở các accordion đang xem sau khi cập nhật.
  2. **[Event-driven]** Tại Panel/Drawer Ngân hàng bài tập → Tab `"Lịch sử giao"` (`assignments/index.tsx` + `prompt-preview-panel.tsx`), mỗi thẻ lượt giao lớp phải hiển thị nút `"Đổi hạn"` khi `canManage === true` (kể cả khi `submittedCount > 0`) để mở Modal chỉnh hạn cho lượt giao đó.
  3. **[Event-driven]** Tại Modal Tài liệu buổi học → Section `"Bài tập đã giao cho buổi này"` (`session-materials-modal.tsx`), mỗi dòng bài tập phải hiển thị nút `"Đổi hạn"` khi người dùng có quyền `canPublishGrade`; sau khi lưu xong, Modal Tài liệu buổi học vẫn giữ nguyên mở và hiển thị hạn mới ngay lập tức.
  4. **[State-driven]** Khi người dùng là Trợ giảng (`ta`), nút `"Đổi hạn"` phải bị ẩn hoàn toàn tại cả 3 điểm vào (nhưng không ảnh hưởng quyền xem danh sách bài tập).
  5. **[Ubiquitous]** Khi Modal chỉnh hạn đóng lại hoặc lưu thành công, focus bàn phím phải được trả về phần tử kích hoạt hoặc phần tử thay thế hợp lý tại đúng điểm vào (đạt chuẩn keyboard accessibility).

- **Kịch bản Gherkin:**
```gherkin
Feature: Điểm vào "Đổi hạn" tại 3 màn hình quản lý bài tập của giáo viên

  Scenario: Hiện nút "Đổi hạn" ngay cả khi đã có học viên nộp bài tại Tab Bài tập lớp và Modal Buổi học
    Given giáo viên đăng nhập với vai trò "class_teacher"
    And lớp "IELTS 6.0" có bài tập "ca-1" đã có 4/10 học viên nộp bài (nút "Thu hồi" bị ẩn)
    When giáo viên mở Tab "Bài tập" của lớp "IELTS 6.0"
    Then nút "Đổi hạn" hiển thị trên thẻ "ca-1" và nằm tách biệt ngoài nút mở rộng accordion
    When giáo viên mở Modal "Tài liệu buổi học" của buổi chứa "ca-1"
    Then nút "Đổi hạn" hiển thị trên dòng "ca-1" trong section "Bài tập đã giao cho buổi này"

  Scenario: Đổi hạn trực tiếp từ Tab Lịch sử giao trong Ngân hàng bài tập
    Given giáo viên mở màn hình Ngân hàng bài tập (/assignments) và chọn tab "Lịch sử giao"
    When giáo viên bấm nút "Đổi hạn" trên thẻ lớp "IELTS 6.0"
    And cập nhật hạn mới rồi bấm "Lưu hạn nộp"
    Then thẻ lớp "IELTS 6.0" trong tab "Lịch sử giao" cập nhật hạn hiển thị mới ngay sau khi làm mới dữ liệu

  Scenario: Trợ giảng (ta) không thấy nút Đổi hạn ở cả 3 điểm vào
    Given người dùng đăng nhập với vai trò "ta"
    When người dùng xem Tab Bài tập lớp, Lịch sử giao Ngân hàng đề và Modal Buổi học
    Then không có nút "Đổi hạn" nào được hiển thị
```

---

#### Story `ST-EAD-06`: Đồng bộ hiển thị hạn nộp và trạng thái quá hạn/nộp trễ trên Teacher Web & Cổng Học viên
- **User Story:** Là giáo viên và học viên, tôi muốn toàn bộ các màn hình hiển thị hạn nộp và bộ đếm quá hạn tự động phản ánh chính xác mốc hạn mới sau khi giáo viên chỉnh sửa để hai bên không bị lệch thông tin.
- **Acceptance Criteria (EARS):**
  1. **[Event-driven]** Ngay sau khi API cập nhật hạn nộp thành công, snapshot giáo viên (`/api/snapshot`) và các API học viên (`/api/student/...`) phải trả về cặp `due` và `dueAt` mới nhất.
  2. **[State-driven]** Trên Teacher Web (Tab Bài tập lớp, Lịch sử giao, Modal buổi học, và khối cảnh báo `overdueUnsubmittedSummary` trên Dashboard), nhãn hạn nộp (`fmtDueDisplay`), badge rollup (`Đang mở` / `Quá hạn` / `Đã nộp hết`), và nhãn từng học viên (`Chưa nộp`, `Chưa nộp · quá hạn`, `Đã nộp`, `Đã nộp · trễ hạn`) phải tự động tính lại theo `due` và `dueAt` mới qua `evaluateAssignmentDeadline`.
  3. **[State-driven]** Trên Cổng Học viên (`apps/student`: Tổng quan `greeting-header`, `next-task-hero`, `assignment-list`, `assignment-row`; Chi tiết lớp `class-assignments-tab`, `class-assignment-table`, `class-lesson-list`; và Màn làm bài `quiz-runtime-header`, `quiz-take-view`), hạn nộp hiển thị, bộ đếm số bài quá hạn, thứ tự ưu tiên việc cần làm và nhãn trạng thái phải tự động cập nhật theo `due` và `dueAt` mới khi tải/làm mới dữ liệu.
  4. **[State-driven]** Khi một lượt giao `targetScope = "class"` từng quá hạn được gia hạn sang tương lai (`dueAt > now`), học viên mới kích hoạt tài khoản vào lớp sau thời điểm gia hạn phải tự động được phân bổ bài tập này theo cơ chế catch-up ở `enrollment-activation.ts`.

- **Kịch bản Gherkin:**
```gherkin
Feature: Đồng bộ hiển thị hạn nộp và trạng thái trên Web Giáo viên & Cổng Học viên

  Scenario: Gia hạn bài quá hạn khiến trạng thái trên cả hai cổng tự động mở lại
    Given bài tập "ca-1" có hạn cũ "2026-12-10 23:59" (đã quá hạn tại ngày "2026-12-16")
    And học viên C chưa nộp bài
    When giáo viên gia hạn "ca-1" sang "2026-12-22 21:00"
    Then trên Web giáo viên, thẻ "ca-1" đổi nhãn từ "Quá hạn" sang "Đang mở" với hạn "21:00 22/12/2026"
    And trên Cổng học viên khi tải lại dữ liệu, "ca-1" không còn nằm trong bộ đếm "quá hạn" và hiển thị hạn "21:00 22/12"

  Scenario: Gia hạn sau thời điểm nộp trễ giúp học viên được ghi nhận đúng hạn
    Given bài tập "ca-2" có hạn cũ "2026-12-15 20:00"
    And học viên A đã nộp bài lúc "2026-12-15 22:00" (đang hiện "Đã nộp · trễ hạn")
    When giáo viên gia hạn "ca-2" thành "2026-12-17 23:59"
    Then học viên A giữ nguyên submittedAt "2026-12-15 22:00"
    And trạng thái hiển thị của học viên A chuyển từ "Đã nộp · trễ hạn" sang "Đã nộp"
```

---

## 4. Business Rules chi tiết

### BR-01: Khả dụng theo trạng thái bài làm & Bảo toàn 100% dữ liệu
1. **Không chặn theo tiến độ nộp bài:** Khác với `recallClassAssignment` (chặn khi đã có học viên nộp), thao tác chỉnh sửa hạn nộp **luôn được phép** bất kể:
   - Chưa có học viên nào mở bài (`0/N`).
   - Có học viên đang làm dở (`quiz_attempt.status = 'in_progress'`).
   - Đã có một phần (`0 < k < N`) hoặc toàn bộ (`N/N`) học viên nộp bài.
   - Bài tập đang mở hay đã quá hạn nhiều ngày/tuần.
2. **Bảo toàn tuyệt đối dữ liệu liên quan:** Thao tác cập nhật **CHỈ** ghi vào 2 cột `class_assignment.due` và `class_assignment.due_at` của bản ghi mục tiêu. Tuyệt đối **KHÔNG** sửa, xóa hay reset bất kỳ bảng/tệp nào sau đây:
   - `class_assignment_target` (giữ nguyên toàn bộ học viên mục tiêu và `submitted_at`).
   - `quiz_attempt` (giữ nguyên `status`, `questions_snapshot`, `option_bank_snapshot`, `answers`, `essay`, `media_key`, `media_name`, `media_type`, `media_size`, `media_uploaded_at`, `correct_count`, `grade_scores`, `grade_scale`, `grade_feedback`, `graded_at`, `started_at`, `submitted_at`).
   - `quiz_attempt_annotation` và `ai_grading_draft`.
   - File âm thanh/video Speaking của học viên đã lưu trên R2 bucket `MEDIA`.

### BR-02: Đánh giá lại trạng thái động & Tác động `targetScope`
1. Hệ thống sử dụng nguồn chân lý duy nhất `evaluateAssignmentDeadline` (`packages/api/src/vietnam-date.ts`) để tính `isOverdue` và `isLate` theo thời gian thực dựa trên `(due, dueAt, submittedAt, nowMs)`:
   - **Học viên chưa nộp:** Nếu bài đang quá hạn và được gia hạn sang tương lai (`newDueAtMs > nowMs`), trạng thái tự chuyển từ `Chưa nộp · quá hạn` / `Quá hạn` về `Chưa nộp` / `Đang mở`.
   - **Học viên đã nộp (`submittedAt` không đổi):**
     - Nếu `submittedMs <= newDueAtMs`: học viên từng nộp trễ so với hạn cũ sẽ tự chuyển sang hiển thị `Đã nộp` (đúng hạn).
     - Nếu giáo viên **rút ngắn hạn** xuống trước thời điểm học viên đã nộp (`submittedMs > newDueAtMs`): nhãn tự chuyển thành `Đã nộp · trễ hạn`, còn bài làm và điểm chấm vẫn giữ nguyên.
2. **Cảnh báo rút ngắn hạn (non-blocking):** Trên Modal chỉnh hạn, khi ngày/giờ mới đang chọn nhỏ hơn `submittedAt` (hoặc `quizAttempt.submittedAt`) của `M >= 1` học viên đã nộp, hiển thị hộp cảnh báo thông tin giải thích rõ `M` học viên sẽ hiển thị `"Đã nộp · trễ hạn"` sau khi lưu. Cảnh báo này **không khóa** nút `"Lưu hạn nộp"`.
3. **Tương tác với `targetScope = "class"` khi học viên mới kích hoạt:**
   - Theo `apps/server/src/routes/enrollment-activation.ts` (dòng 812–835), khi học viên mới kích hoạt tài khoản vào lớp, hệ thống tự động giao các bài có `targetScope = 'class'` và `due_at > nowMs`.
   - Do đó, khi một bài `targetScope = "class"` đã quá hạn được gia hạn sang tương lai, học viên kích hoạt vào lớp **sau thời điểm gia hạn** sẽ tự động được nhận bài tập này.
   - Bản thân thao tác đổi hạn **không** tự thêm hoặc xóa `class_assignment_target` hiện có; học viên cũ bị thiếu vẫn bổ sung qua nút `"Giao bổ sung"`.

### BR-03: Quy tắc Ngày & Giờ hạn nộp (giờ Việt Nam `UTC+7` / `Asia/Ho_Chi_Minh`)
1. **Bắt buộc có hạn nộp:** Không hỗ trợ bỏ hạn nộp (xóa trắng ngày hạn) vì `class_assignment.due` là cột `NOT NULL` và mọi bộ lọc/dashboard/nhắc hạn đều dựa vào hạn nộp.
2. **Định dạng & đồng bộ `due` ↔ `dueAt`:**
   - Ngày hạn (`due`): bắt buộc, ISO `yyyy-mm-dd`, kiểm tra ngày lịch hợp lệ qua `parseStartDateStrict` (từ chối ngày không tồn tại như `31/02/2026`, `29/02/2027`). Trên UI nhập kiểu Việt Nam `dd/mm/yyyy` (chấp nhận định dạng tự động như `AssignClassPromptModal`).
   - Giờ hạn (`dueTime`): tùy chọn ở tầng API (mặc định `"23:59"` để tương thích chuẩn `createClassAssignment`), bắt buộc nhập hợp lệ `HH:mm` 24h (`TIME_REGEX`, `00:00`–`23:59`) trên UI.
   - Server tính `dueAtMs = vietnamDateTimeMs(due, effectiveDueTime)` (`${due}T${effectiveDueTime}:00+07:00`) và ghi đồng bộ cả `due = input.due` lẫn `dueAt = new Date(dueAtMs)`.
   - **Bất biến đồng bộ:** Sau khi lưu, `dueAt` luôn khác `null` và `vietnamDateKeyOf(dueAt) === due` luôn đúng (nâng cấp luôn dữ liệu legacy trước #572 vốn có `dueAt === null`).
3. **Quy tắc Quá khứ / Hôm nay / Tương lai (tính theo `todayVN = vietnamTodayISO(now)`):**
   - `due < todayVN` (ngày quá khứ): **TỪ CHỐI** → `400`, `code: "INVALID_DATE"`, `reason: "invalid-date"`.
   - `due === todayVN` (hôm nay):
     - Hợp lệ nếu `dueAtMs > now.getTime()` **HOẶC** `effectiveDueTime === "23:59"` (khớp 100% quy tắc của `validateAssignmentTargetContext` trong `class-assignment-service.ts:1238-1250`).
     - Ngược lại (`dueAtMs <= now.getTime()` và `effectiveDueTime !== "23:59"`): **TỪ CHỐI** → `400`, `code: "PAST_TIME"`, `reason: "past-time"`.
   - `due > todayVN` (tương lai): **CHO PHÉP** mọi giờ `00:00`–`23:59`.
4. **Hành vi No-op (không thay đổi):**
   - Khi bài tập đã có `dueAt !== null` và giá trị mới khớp tuyệt đối (`due === currentDue` và `dueAtMs === currentDueAt.getTime()`):
     - Trên UI: nút `"Lưu hạn nộp"` bị vô hiệu hóa (`disabled`).
     - Ở API: trả `200 OK` idempotent với `changed: false`, `notifiedStudentCount: 0`, không ghi DB và không gửi thông báo.
   - Khi bài tập legacy có `dueAt === null`: nếu ngày cũ `< todayVN`, giáo viên phải chọn ngày `>= todayVN` mới lưu được; nếu ngày cũ `>= todayVN` và giáo viên bấm Lưu để chốt giờ (vd `23:59`), hệ thống cho phép lưu để chuẩn hóa `dueAt` (`changed: true` về mặt dữ liệu kỹ thuật; chỉ phát thông báo nếu có bật `notifyStudents`).

### BR-04: Trạng thái lớp học (`active` vs `paused`)
- Cho phép chỉnh sửa hạn nộp cho cả lớp `status = "active"` và lớp `status = "paused"` (đồng nhất với `recallClassAssignment`, không chặn `409 CLASS_PAUSED`), vì giáo viên thường gia hạn khi lớp tạm dừng hoặc điều chỉnh lịch nghỉ.
- Cron nhắc hạn `daily-deadline-reminder.ts` (dòng 141) vốn chỉ quét lớp `status = "active"`, nên việc đổi hạn trên lớp `paused` không phát sinh email nhắc hạn nhầm.

### BR-05: Thông báo & Nhắc hạn học viên (trên hệ thống notification hiện hữu)
1. **Loại sự kiện mới: `assignment_deadline_updated`**
   - Khai báo trong `NOTIFICATION_EVENT_TYPES` (`packages/api/src/contracts.ts`), ánh xạ `eventGroup: "assignment"` trong `NOTIFICATION_EVENT_GROUP_BY_TYPE`, và nhãn `"Đổi hạn nộp"` tại trang Nhật ký thông báo giáo viên (`apps/web/src/routes/_auth/notifications/index.tsx`).
   - Metadata sự kiện:
     - `refType: "class_assignment"`
     - `refId: assignmentId`
     - `linkPath: "/learn/quizzes/${assignmentId}"` (đồng bộ với `assignmentPublishedEvents`)
     - `idempotencyKey`: `assignment_deadline_updated:${assignmentId}:${editedAtMs}:${studentId}` (theo pattern `scheduleChangedEvents` ở `templates.ts:496` — mỗi lần sửa thực sự mang `editedAtMs` mới nên không bị nuốt thông báo khi sửa lại nhiều lần).
   - Kênh gửi (xử lý qua `enqueueNotifications` chuẩn hiện hữu): `"email,in_app"` nếu học viên có email; `"in_app"` nếu học viên trống email.
2. **Tập học viên nhận thông báo (Strict Filter):**
   - CHỈ phát thông báo cho các học viên thỏa **tất cả** điều kiện:
     1. Có mặt trong `class_assignment_target` của lượt giao (`student_id NOT LIKE 'demo-student:%'`).
     2. Có `enrollment.status = 'active'` trong lớp đó (loại học viên đã nghỉ/chuyển lớp).
     3. **Chưa nộp bài:** `class_assignment_target.submitted_at IS NULL` VÀ không tồn tại `quiz_attempt` (`mode = 'assignment'`, `status = 'submitted'`). (Bao gồm cả học viên chưa mở bài và học viên đang làm dở `in_progress`).
   - Học viên **đã nộp bài** KHÔNG nhận thông báo đổi hạn.
3. **Kiểm soát spam thông báo (`notifyStudents`):**
   - Modal cung cấp checkbox `"Thông báo hạn nộp mới cho {U} học viên chưa nộp"`, mặc định **BẬT (`true`)** khi `U > 0`. Khi `U === 0` (đã nộp hết), ẩn checkbox và hiển thị ghi chú không gửi thông báo.
   - API nhận `notifyStudents?: boolean` (mặc định `true`). Khi `changed === false`, `notifyStudents === false`, hoặc `U === 0` → `notifiedStudentCount = 0`, bỏ qua `emitNotifications`.
4. **Fail-open khi gửi thông báo:** Theo thiết kế `emitNotifications` (`apps/server/src/lib/notifications/emit.ts`), lỗi ở bước enqueue hoặc gửi email qua Resend chỉ được log lại và **không bao giờ** làm thất bại hay rollback cập nhật hạn nộp đã commit.
5. **Tương tác với Cron nhắc hạn 06:00 VN (`daily-deadline-reminder.ts`):**
   - Cron đọc trực tiếp `class_assignment.due_at` và `class_assignment.due` tại thời điểm chạy `0 23 * * *` UTC (06:00 VN):
     - Dời hạn sang ngày tương lai `D` → bài tự động biến mất khỏi ngày cũ và tự động lọt vào email nhắc hạn 06:00 VN ngày `D`.
     - Dời hạn về chính ngày hôm nay **sau 06:00 VN** → cron sáng hôm nay đã qua (khóa idempotency 1 email digest/học viên/ngày), học viên vẫn nắm được thông tin ngay qua thông báo tức thì `assignment_deadline_updated`.
   - Các bản ghi `assignment_published` đã phát khi giao bài giữ nguyên trong `notification_record` để bảo toàn lịch sử.

### BR-06: Toàn bộ điểm vào UI giáo viên & Màn hình đồng bộ

| Điểm xuất hiện trên UI | File mã nguồn liên quan | Hành vi trên v1 | Điều kiện hiển thị thao tác |
| :--- | :--- | :--- | :--- |
| **1. Chi tiết lớp → Tab Bài tập** | `apps/web/src/components/classes/class-assignments-tab.tsx` | Nút `"Đổi hạn"` đặt cạnh nút `"Thu hồi"` ở hàng action bên phải header item (**ngoài** `<button aria-expanded>` để tránh nested interactive controls). | `canPublishGrade` (hoặc `viewer.role === undefined` trong harness); hiển thị cho **mọi bài giao**, kể cả `doneCount > 0`. |
| **2. Ngân hàng bài tập → Tab Lịch sử giao** | `apps/web/src/routes/_auth/assignments/index.tsx` & `apps/web/src/components/assignments/prompt-preview-panel.tsx` | Nút `"Đổi hạn"` trên từng thẻ lớp trong danh sách `historyItems` (kể cả chế độ split panel lẫn slide-over drawer). | `canManage === true` (`canPublishGrade`); hiển thị cho **mọi bài giao**, kể cả `submittedCount > 0`. |
| **3. Chi tiết lớp → Lịch học → Modal Tài liệu buổi học** | `apps/web/src/components/class-detail/session-materials-modal.tsx` | Nút `"Đổi hạn"` cạnh nút `"Thu hồi"` trong section `"Bài tập đã giao cho buổi này"`. Khi lưu xong, giữ nguyên Modal Tài liệu buổi học mở và cập nhật hạn mới tại chỗ. | `canPublishGrade`; hiển thị cho **mọi bài giao**, kể cả `doneCount > 0`. |
| **Modal dùng chung (Shared Modal)** | Đề xuất `apps/web/src/components/assignments/edit-assignment-deadline-modal.tsx` | 1 modal dùng chung từ cả 3 điểm vào, theo chuẩn `useKernelFormSubmit` + `KernelSubmitNotice` giống `RecallClassAssignmentModal`. | Mở từ nút `"Đổi hạn"` ở 1 trong 3 điểm vào. |
| **Màn hình Read-only tự đồng bộ** | Teacher: `dashboard.tsx`, `template-composer-modal.tsx`<br>Student: `greeting-header.tsx`, `next-task-hero.tsx`, `assignment-list.tsx`, `assignment-row.tsx`, `class-assignments-tab.tsx`, `class-assignment-table.tsx`, `class-lesson-list.tsx`, `quiz-runtime-header.tsx`, `quiz-take-view.tsx` | Tự động hiển thị hạn mới và đánh giá lại trạng thái quá hạn / trễ hạn từ dữ liệu `due` & `dueAt` mới mà **không** gắn thêm nút sửa. | Tự động khi refresh snapshot / refetch API. |

### BR-07: Ma trận phân quyền RBAC (đồng nhất 100% với `kernel.ts` & `class-assignment-service.ts`)

| Vai trò / Ngữ cảnh | Tầng kiểm tra | UI Giáo viên (nút Đổi hạn) | API Server | HTTP Status & Code | Ghi chú đối chiếu codebase |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`owner`** (chủ trung tâm, cùng org) | `canPublishGrade` | Hiển thị nút | Cho phép | `200 OK` | `GRADING_PUBLISH_ROLES` (`packages/auth/src/role.ts`) |
| **`admin`** (quản trị viên org, cùng org) | `canPublishGrade` | Hiển thị nút | Cho phép | `200 OK` | `GRADING_PUBLISH_ROLES` |
| **`teacher`** (giáo viên chủ org, cùng org) | `canPublishGrade` | Hiển thị nút | Cho phép | `200 OK` | `GRADING_PUBLISH_ROLES` |
| **`class_teacher`** (giáo viên đứng lớp, cùng org) | `canPublishGrade` | Hiển thị nút | Cho phép | `200 OK` | Đồng nhất 100% với giao bài, bổ sung HV và thu hồi bài ở `kernel.ts` |
| **`ta`** (trợ giảng, cùng org) | `canPublishGrade` | **Ẩn nút** | **Chặn** | `403` (`code: "FORBIDDEN"`) | `canPublishGrade("ta") === false` |
| **`student`** (`session.role = "student"`) | `bootstrapMiddleware` | Không vào được Teacher app | **Chặn** | `403` (`STUDENT_ON_TEACHER_APP`) | `apps/server/src/app.ts:315-323` |
| **Platform `admin`** (`session.role = "admin"`) | `bootstrapMiddleware` | Không vào được Teacher kernel | **Chặn** | `403` (`ADMIN_ON_TEACHER_APP`) | `apps/server/src/app.ts:326-334` |
| **Chưa đăng nhập** (`!session` / `!ctx`) | Kernel route handler | Chuyển hướng đăng nhập | **Chặn** | `401` (`error: "unauthorized"`) | Khớp mọi route `/classes/:id/assignments*` ở `kernel.ts` |
| **Vai trò lạ / rỗng / null** (`membership.role`) | `canPublishGrade` | **Ẩn nút** | **Chặn (fail-closed)** | `403` (`code: "FORBIDDEN"`) | Allowlist nghiêm ngặt tại `role.ts`; test harness giữ ngoại lệ `ctx.role === undefined` |
| **Thành viên thuộc org khác** | Query scope `org_id` | Không thấy dữ liệu | **Chặn cách ly tenant** | `404` (`ASSIGNMENT_NOT_FOUND`) | Truy vấn lọc `eq(classAssignment.orgId, ctx.orgId)`, không lộ tồn tại |
| **Cùng org nhưng sai `classId`** | Query scope `class_id` | N/A | **Chặn** | `404` (`ASSIGNMENT_NOT_FOUND`) | Truy vấn lọc `eq(classAssignment.classId, classId)` |
| **Bài Bộ đề tự học** (`classStudyPackId !== null`) | Query scope `isNull(classStudyPackId)` | Không hiện trong danh sách bài thường | **Chặn** | `404` (`ASSIGNMENT_NOT_FOUND`) | Đồng nhất với `recallClassAssignment` và `addTargets` |

### BR-08: Hợp đồng nghiệp vụ API đề xuất (cho System Architect chốt chi tiết kỹ thuật)
- **Endpoint đề xuất:** `PATCH /api/classes/:id/assignments/:assignmentId` *(hoặc `/api/classes/:id/assignments/:assignmentId/deadline` — tuân theo quy ước route của `kernel.ts`)*.
- **Request Body Schema (strict Zod):**
  - `due`: `string` (`^\d{4}-\d{2}-\d{2}$`, bắt buộc)
  - `dueTime`: `string` (`TIME_REGEX`, tùy chọn, mặc định `"23:59"`)
  - `notifyStudents`: `boolean` (tùy chọn, mặc định `true`)
- **Response `200 OK` đề xuất:**
  - `id`: `string`
  - `classId`: `string`
  - `due`: `string` (`yyyy-mm-dd`)
  - `dueAt`: `string` (ISO 8601 UTC)
  - `previousDue`: `string`
  - `previousDueAt`: `string | null`
  - `changed`: `boolean`
  - `notifiedStudentCount`: `number` (số bản ghi thông báo mới tạo thành công)
- **Bảng mã lỗi chuẩn:**
  - `400`: `INVALID_DATE` (`reason: "invalid-date"`), `PAST_TIME` (`reason: "past-time"`)
  - `401`: `unauthorized`
  - `403`: `FORBIDDEN`
  - `404`: `ASSIGNMENT_NOT_FOUND`

---

## 5. Bảng Edge Cases

| ID | Tình huống (Edge Case) | Hành vi kỳ vọng (Backend & UI) | Dữ liệu / Trạng thái được bảo toàn |
| :--- | :--- | :--- | :--- |
| **EC-01** | **Gia hạn bài đã quá hạn nhiều ngày/tuần** | Backend cho phép cập nhật khi hạn mới `>= todayVN` (hoặc giờ tương lai / `23:59` hôm nay). Badge trên Teacher Web và Student Portal tự động đổi từ `"Quá hạn"` sang `"Đang mở"` / `"Chưa nộp"`. | Lịch sử tạo bài, học viên mục tiêu giữ nguyên. |
| **EC-02** | **Có học viên đang làm dở (`in_progress`)** | Modal hiển thị số học viên đang làm dở ở phần tóm tắt; cho phép đổi hạn bình thường. HV vẫn được báo nếu `notifyStudents = true`. | `quiz_attempt` `in_progress`, `answers`, `essay`, `questionsSnapshot`, `optionBankSnapshot`, file R2 `mediaKey` nguyên vẹn 100%. |
| **EC-03** | **Đã có một phần học viên nộp bài (`0 < k < N`)** | Cho phép đổi hạn (không chặn `HAS_SUBMISSIONS`). Nút `"Đổi hạn"` vẫn hiển thị dù nút `"Thu hồi"` bị ẩn. Thông báo chỉ gửi cho `N - k` học viên chưa nộp. | `submittedAt`, điểm trắc nghiệm `correctCount`, điểm chấm tay `grade_*` và nhận xét của `k` HV đã nộp giữ nguyên. |
| **EC-04** | **Toàn bộ học viên đã nộp bài (`N/N`)** | Vẫn cho phép đổi hạn (ví dụ chuẩn hóa mốc kiểm tra đúng/trễ hạn). Checkbox gửi thông báo tự động ẩn và hiển thị dòng ghi chú không gửi thông báo (`notifiedStudentCount = 0`). | Toàn bộ bài nộp và điểm chấm nguyên vẹn; `evaluation` tính lại đúng/trễ hạn theo mốc mới. |
| **EC-05** | **Rút ngắn hạn xuống trước `submittedAt` của học viên đã nộp** | UI hiển thị hộp cảnh báo non-blocking nêu rõ có `M` học viên sẽ chuyển sang `"Đã nộp · trễ hạn"`. Lưu vẫn được phép; nhãn trên bảng chấm/chi tiết chuyển sang `"Đã nộp · trễ hạn"`. | Không xóa bài nộp, không trừ/reset điểm đã chấm của `M` học viên. |
| **EC-06** | **Gia hạn vượt sau `submittedAt` của học viên từng nộp trễ** | Nhãn của học viên đó tự động chuyển từ `"Đã nộp · trễ hạn"` về `"Đã nộp"` (đúng hạn) nhờ `evaluateAssignmentDeadline`. | `submittedAt` thực tế của lần nộp giữ nguyên. |
| **EC-07** | **Bài tập legacy trước #572 có `dueAt === null`** | UI prefill ngày từ `due` và giờ mặc định `"23:59"`. Nếu ngày cũ `< todayVN`, nút Lưu yêu cầu chọn ngày `>= todayVN`. Sau khi lưu thành công, bản ghi có đầy đủ `due` + `dueAt !== null`. | Không làm thay đổi các bài tập legacy khác không chỉnh sửa. |
| **EC-08** | **Ranh giới múi giờ VN (`00:00`–`06:59` sáng VN) & mốc `23:59` hôm nay** | Cả UI và Backend tính `todayVN` bằng `vietnamTodayISO` (`Asia/Ho_Chi_Minh`) và đổi timestamp bằng `vietnamDateTimeMs`, tuyệt đối không cắt chuỗi `new Date().toISOString().slice(0, 10)`. Hạn `todayVN 23:59` luôn hợp lệ dù đồng hồ đang ở phút `23:59`. | Nhất quán tuyệt đối giữa Cloudflare Workers (UTC) và trình duyệt khách ở bất kỳ múi giờ nào. |
| **EC-09** | **Ngày lịch không tồn tại (`31/02/2026`, `29/02/2027`) hoặc giờ sai (`24:00`, rỗng)** | UI chặn ngay và báo lỗi tiếng Việt; API kiểm tra bằng `parseStartDateStrict` và `TIME_REGEX`, trả `400 INVALID_DATE`. | Không ghi dữ liệu lỗi vào DB. |
| **EC-10** | **Không thay đổi ngày/giờ (No-op)** | Trên UI (khi đã có `dueAt`), nút `"Lưu hạn nộp"` bị `disabled`. Nếu caller gọi API trực tiếp với giá trị y hệt, trả `200 OK` `{ changed: false, notifiedStudentCount: 0 }`. | Không tạo bản ghi DB thừa, không gửi email/in-app thừa. |
| **EC-11** | **Giáo viên chỉnh hạn liên tiếp nhiều lần (A → B → C hoặc A → B → A)** | Mỗi lần đổi giá trị thực tế đều thành công. Khóa `idempotencyKey` gắn `editedAtMs` nên lần thông báo mới (nếu giáo viên để checkbox bật) không bị chặn bởi lần trước. Checkbox cho phép giáo viên tự tắt thông báo ở các lần chỉnh vặt. | Nhật ký thông báo ghi nhận đúng lịch sử từng lần thông báo thực sự đã phát. |
| **EC-12** | **Bài vừa bị đồng nghiệp thu hồi trước lúc bấm Lưu / Lỗi mạng bất định** | API trả `404 ASSIGNMENT_NOT_FOUND` → modal chuyển trạng thái terminal thông báo dữ liệu đã tải lại và đổi nút thành `"Đóng"`. Nếu lỗi mạng bất định, `KernelSubmitNotice` cho phép bấm đồng bộ lại (`reconcile`). | Trạng thái danh sách ngoài UI đồng bộ lại theo snapshot mới nhất. |
| **EC-13** | **Học viên đang mở màn làm bài (`quiz-take-view.tsx`) khi giáo viên đổi hạn** | Học viên không bị văng ra hay mất đáp án đang gõ. Lần tải lại/điều hướng tiếp theo cập nhật hạn mới; nút Nộp bài không bị khóa vì quá hạn. | Bản nháp đang gõ và autosave trên `quiz_attempt` hoạt động bình thường. |
| **EC-14** | **Gọi API bằng ID của bài thuộc Bộ đề tự học (`classStudyPackId !== null`)** | API ép điều kiện `isNull(classAssignment.classStudyPackId)` → từ chối bằng `404 ASSIGNMENT_NOT_FOUND`. | Dữ liệu Bộ đề tự học an toàn tuyệt đối. |
| **EC-15** | **Lớp học đang ở trạng thái tạm dừng (`status = "paused"`)** | Vẫn cho phép chỉnh hạn nộp thành công. Cron nhắc hạn 06:00 VN vẫn bỏ qua lớp `paused`. | Không lỗi `409 CLASS_PAUSED`; không gửi email nhắc hạn nhầm. |
| **EC-16** | **Học viên thiếu email hoặc Resend lỗi khi gửi thông báo** | Hạn nộp mới vẫn được commit thành công; học viên thiếu email vẫn nhận `in_app` notification; lỗi Resend chỉ ghi log và có thể gửi lại từ màn Nhật ký thông báo (fail-open). | Thao tác nghiệp vụ của giáo viên không bao giờ bị rollback vì lỗi email. |
| **EC-17** | **Tranh chấp đồng thời (Race Condition)** | (a) Học viên bấm Nộp bài đúng lúc giáo viên đổi hạn: `UPDATE` chỉ chạm `due`/`due_at` trên `class_assignment`, `submit` chỉ chạm `quiz_attempt`/`class_assignment_target.submitted_at` nên không xung đột mất dữ liệu. (b) HV mới kích hoạt vào lớp `targetScope = "class"` sau khi gia hạn sang tương lai: `enrollment-activation.ts` đọc `due_at > nowMs` nên tự cấp bài cho HV mới. | Không mất bài nộp; phân bổ HV mới chính xác theo hạn mới. |

---

## 6. Copy Matrix tiếng Việt

| Vị trí / Thành phần | Ngữ cảnh | Copy tiếng Việt chuẩn | Ghi chú UX / A11y |
| :--- | :--- | :--- | :--- |
| **Nút kích hoạt (3 điểm vào)** | Nhãn nút & tooltip | `Đổi hạn` *(tooltip: `Đổi hạn nộp`)* | Đặt `aria-label="Đổi hạn nộp bài {title}"` (kèm lớp/buổi tại Lịch sử giao). |
| **Modal Header** | Tiêu đề | `Đổi hạn nộp bài tập` | — |
| **Modal Header** | Mô tả ngắn | `Thay đổi ngày giờ hạn nộp mà không ảnh hưởng đến bài làm hay điểm đã chấm của học viên.` | Giúp giáo viên an tâm khi bài đã có người nộp hoặc đang làm dở. |
| **Khối tóm tắt bài tập** | Dòng meta phụ | `Lớp {className} · Buổi {dd/mm} · Hạn hiện tại: {HH:mm dd/mm/yyyy} · {submitted}/{total} đã nộp` | Bỏ `Buổi ...` nếu `sessionDate === null`; thêm `· {inProgress} đang làm dở` nếu `> 0`; thêm tag `Quá hạn` nếu quá hạn. |
| **Input Ngày hạn** | Label & Placeholder | Label: `Ngày hạn nộp mới` · Placeholder: `dd/mm/yyyy` | Bắt buộc (`*`). |
| **Input Giờ hạn** | Label & Placeholder | Label: `Giờ hạn nộp mới` · Placeholder: `HH:mm` · Phụ đề: `Giờ Việt Nam (UTC+7)` | Bắt buộc (`*`), format 24h. |
| **Checkbox thông báo** | Còn `U > 0` HV chưa nộp | `Thông báo hạn nộp mới cho {U} học viên chưa nộp` | Phụ đề: `Gửi thông báo trong ứng dụng và email (nếu có). Học viên đã nộp sẽ không nhận thông báo.` |
| **Ghi chú thông báo** | `U === 0` (đã nộp hết) | `Tất cả học viên đã nộp bài — sẽ không gửi thông báo.` | Thay thế checkbox khi `U === 0`. |
| **Cảnh báo rút ngắn hạn** | Có `M >= 1` HV nộp sau hạn mới | `Có {M} học viên đã nộp bài sau mốc hạn mới. Sau khi lưu, trạng thái của các học viên này sẽ hiển thị là “Đã nộp · trễ hạn”; bài làm và điểm chấm vẫn giữ nguyên.` | Hộp cảnh báo nền `warn-soft`, `role="note"`. |
| **Footer Modal** | Các nút hành động | Nút phụ: `Hủy` (hoặc `Đóng` khi lỗi terminal) · Nút chính: `Lưu hạn nộp` / `Đang lưu…` | Disable `Lưu hạn nộp` khi đang lưu hoặc không có thay đổi (trừ bài legacy cần chốt `dueAt`). |
| **Lỗi Validation** | Ngày không hợp lệ / trống | `Ngày không hợp lệ — nhập theo định dạng dd/mm/yyyy (ví dụ 06/11/2026).` | Đồng nhất với `assign-class-prompt-modal.tsx`. |
| **Lỗi Validation** | Giờ không hợp lệ / trống | `Giờ không hợp lệ — nhập theo định dạng 24h HH:mm (ví dụ 23:59).` | Đồng nhất với `assign-class-prompt-modal.tsx`. |
| **Lỗi Validation** | Ngày ở quá khứ | `Chọn hạn nộp từ hôm nay trở đi.` | Đồng nhất với `assign-class-prompt-modal.tsx`. |
| **Lỗi Validation** | Giờ đã qua hôm nay | `Giờ hạn nộp hôm nay phải sau thời điểm hiện tại.` | Đồng nhất với `assign-class-prompt-modal.tsx`. |
| **Lỗi API** | `403` / `404` | `403`: `Bạn không có quyền điều chỉnh hạn nộp bài tập này.`<br>`404`: `Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại.` | Hiển thị với `role="alert"`. |
| **Toast thành công** | Có gửi thông báo (`N > 0`) | `Đã cập nhật hạn nộp thành {HH:mm dd/mm/yyyy} và gửi thông báo cho {N} học viên chưa nộp.` | — |
| **Toast thành công** | Không gửi thông báo (`N === 0`) | `Đã cập nhật hạn nộp thành {HH:mm dd/mm/yyyy}.` | — |
| **Nhật ký thông báo (Web)** | Nhãn loại sự kiện `assignment_deadline_updated` | `Đổi hạn nộp` | Thêm vào map nhãn ở `apps/web/src/routes/_auth/notifications/index.tsx`. |
| **Thông báo học viên** | Tiêu đề (`title` & Subject) | `Cập nhật hạn nộp bài tập` | — |
| **Thông báo học viên** | Nội dung (`body`) | `Hạn nộp bài tập “{title}” đã được giáo viên điều chỉnh từ {oldDueLabel} sang {newDueLabel}.` | Nếu bài cũ là legacy không có `dueAt`, `{oldDueLabel}` hiển thị `dd/mm/yyyy`. |

---

## 7. Tiêu chí kiểm thử (Test Matrix) & Definition of Done (DoD)

### 7.1. Ma trận kiểm thử đề xuất

| Nhóm kiểm thử | Kịch bản trọng tâm cần bao phủ |
| :--- | :--- |
| **Backend Unit & Integration (`apps/server`)** | 1. Validation ngày/giờ VN (`due < todayVN` → `400 INVALID_DATE`, ngày lịch ảo → `400`, `due === todayVN` với giờ quá khứ → `400 PAST_TIME`, ngoại lệ `todayVN 23:59` → `200`, ranh giới `00:00–06:59` VN tương ứng `17:00–23:59` UTC ngày hôm trước).<br>2. Nâng cấp bản ghi legacy `dueAt === null` sang `due` + `dueAt !== null`.<br>3. Bảo toàn 100% dữ liệu: `class_assignment_target.submittedAt`, `quiz_attempt` (`in_progress` + `submitted`), `essay`, `mediaKey`, `gradeScores`, `gradeFeedback`, `gradedAt`, `quiz_attempt_annotation`, `ai_grading_draft`.<br>4. Ma trận RBAC: `owner`, `admin`, `teacher`, `class_teacher` → `200`; `ta`, role lạ → `403 FORBIDDEN`; `student` / platform `admin` → `403` từ bootstrap; chưa đăng nhập → `401`; khác org / sai `classId` / `classStudyPackId !== null` → `404 ASSIGNMENT_NOT_FOUND`.<br>5. Cho phép sửa trên cả lớp `active` và `paused`.<br>6. No-op (`changed: false`) không ghi DB và `notifiedStudentCount = 0`.<br>7. Notification: `notifyStudents: true/false`, chỉ gửi cho HV active chưa nộp (bao gồm `in_progress`, bỏ qua đã nộp và nghỉ lớp), `idempotencyKey` riêng từng lần sửa, fail-open khi mailer throw hoặc HV thiếu email.<br>8. Tích hợp `daily-deadline-reminder.ts`: dời hạn sang ngày `D` thì cron ngày cũ không nhắc và cron ngày `D` nhắc đúng giờ mới. |
| **Frontend Component & Integration (`apps/web`)** | 1. `EditAssignmentDeadlineModal`: prefill hạn cũ (gồm legacy `dueAt = null`), validation `dd/mm/yyyy` & `HH:mm`, vô hiệu hóa nút Lưu khi không đổi, hiện cảnh báo non-blocking khi rút ngắn hạn trước `submittedAt`, ẩn/hiện checkbox thông báo theo số HV chưa nộp, xử lý `403` / `404` / `reconcile`.<br>2. Cả 3 điểm vào (`class-assignments-tab.tsx`, `assignments/index.tsx` + `prompt-preview-panel.tsx`, `session-materials-modal.tsx`): hiển thị nút `"Đổi hạn"` cho `canPublishGrade` kể cả khi `doneCount > 0`, ẩn với `ta`, nút nằm ngoài `<button aria-expanded>` (a11y), focus return khi đóng modal, giữ nguyên Modal buổi học mở sau khi đổi hạn. |
| **Student Portal & E2E Flow** | 1. Gia hạn bài quá hạn đang có 1 phần HV nộp và 1 phần đang làm dở → xác nhận nhãn ở Web giáo viên và Student Portal chuyển về `"Đang mở"` / `"Chưa nộp"` với hạn mới, bài làm/điểm nguyên vẹn, HV chưa nộp thấy thông báo `"Cập nhật hạn nộp bài tập"`.<br>2. Gia hạn bài có HV từng nộp trễ → xác nhận nhãn đổi thành `"Đã nộp"`. |

### 7.2. Definition of Done (DoD)
- **PO Spec (tài liệu này):** Đầy đủ Bối cảnh, Phạm vi, Cây Ticket + EARS + Gherkin, Business Rules, RBAC, Edge Cases, Copy Matrix tiếng Việt và Test Matrix; không sửa source code.
- **UX Design:** Thiết kế chi tiết bố cục `EditAssignmentDeadlineModal` và vị trí nút `"Đổi hạn"` tại đủ 3 điểm vào (bao gồm responsive mobile và focus order).
- **Architecture & Implementation:**
  - Chốt contract API + error codes trong `packages/api/src/contracts.ts`, event type `assignment_deadline_updated` trong notification pipeline.
  - Triển khai service function chuẩn tại `apps/server/src/lib/assignments/class-assignment-service.ts`, route tại `apps/server/src/routes/kernel.ts`, action tại `apps/web/src/lib/repos/kernel.ts` & `data-actions.ts`, UI tại modal dùng chung + 3 điểm vào + nhãn trang `/notifications`.
- **Verification & Quality Gate:** Toàn bộ unit test, integration test, typecheck và E2E liên quan đạt pass 100%, không hồi quy các luồng giao bài, thu hồi bài, chấm bài và học viên nộp bài.
