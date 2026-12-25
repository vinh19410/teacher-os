# Đặc tả Sản phẩm (PO Spec): Hệ thống Form Feedback Học viên & Popup Trigger (Auto + Manual)

- **Tính năng:** Xây dựng hệ thống quản trị form feedback học viên trên Admin Console (đa dạng câu hỏi: chọn 1, chọn nhiều, đánh giá sao, tự luận), cấu hình trigger tự động theo mốc buổi học / cuối khóa, trigger thủ công (cả lớp / cá nhân) và luồng hiển thị popup thu thập phản hồi trên cổng Học viên.
- **Yêu cầu gốc:** *"Team triển khai phần hiển thị form feedback từ học viên, admin có thể soạn form xin feedback, các câu xin feedback sẽ có nhiều dạng (multiple choice, textarea), admin được phép setup popup sẽ hiển thị khi nào ví dụ như học viên kết thuc buổi 3, 20, cuối khóa, ..., admin vẫn có thể trigger manual hiển thị popup ngay (lần login tiếp theo học viên được chỉ định sẽ hiển thị popup) có thể trigger cả lớp hoặc cá nhân."*
- **Nhánh làm việc:** `feat/student-feedback-form` (worktree `/data/projects/teacher-os-feat-student-feedback-form`, commit nền `22edc9c1`)
- **Ngày lập:** `2026-12-18`
- **Product Owner:** Thảo (Product Owner)
- **Trạng thái:** Ready for UX Spec (`ux-spec.md`) & Tech Spec (`tech-spec.md`)

---

## Cây Ticket (Initiative → Epic → Story)

- **Initiative:** Hệ thống Thu thập & Quản trị Phản hồi Học viên (Student Feedback System) trên Teacher OS
  - **Epic:** Quản trị Form Feedback, Auto/Manual Popup Trigger & Báo cáo Phản hồi (`feat/student-feedback-form`)
    - **Story 1:** Quản lý Form Feedback, Bộ câu hỏi đa dạng (`single_choice`, `multiple_choice`, `rating`, `textarea`), Vòng đời `draft`/`active`/`archived` & Snapshot bảo toàn dữ liệu cũ (`AC-01` .. `AC-08`)
    - **Story 2:** Thiết lập Quy tắc Hiển thị Popup Tự động (Auto-trigger theo mốc buổi N & Cuối khóa `course_end`, Forward-only & Idempotency) (`AC-09` .. `AC-15`)
    - **Story 3:** Kích hoạt Popup Thủ công (Manual Trigger cho Cả lớp / Cá nhân), Re-trigger có kiểm soát, Lịch sử & Thu hồi Đợt gửi (`AC-16` .. `AC-21`)
    - **Story 4:** Trải nghiệm Popup Feedback phía Học viên (Điều kiện hiển thị, Chặn cắt ngang bài thi, Thứ tự ưu tiên với `PlacementPromptModal`, Hàng đợi & Phân biệt "Để sau" / "Bỏ qua" / "Gửi phản hồi") (`AC-22` .. `AC-29`)
    - **Story 5:** Xem, Lọc & Tổng hợp Thống kê Phản hồi trong Admin Console và Thực thi Phân quyền / Cách ly Multi-Org (`AC-30` .. `AC-36`)

---

## Phần 1: Bối cảnh, Mục tiêu, Phạm vi & Quyết định Kiến trúc Sản phẩm

### 1.1 Bối cảnh & Khảo sát Codebase hiện có

Qua khảo sát trực tiếp mã nguồn trên worktree `feat/student-feedback-form`:

1. **Cổng Admin (`apps/admin` & `/api/admin/*`):**
   - `apps/admin/src/components/layout/admin-shell.tsx` (`AdminShell`) hiện có 3 mục điều hướng cấp 1: `Thư viện đề` (`/library/tests`), `Self Study Plan` (`/library/packs`), và `Tài khoản Zoom` (`/zoom`).
   - `apps/admin/src/routes/_auth/route.tsx` xác thực phiên qua `GET /api/admin/me`; backend bảo vệ mọi route `/api/admin/*` qua `createRequireAdmin` (`apps/server/src/lib/require-admin.ts`: yêu cầu `role === "admin"`, `emailVerified === true` và email nằm trong `ADMIN_EMAILS`).
   - Các router admin như `apps/server/src/routes/admin-zoom.ts` và `apps/server/src/routes/admin-library.ts` được mount tại `apps/server/src/app.ts` kèm kiểm tra CSRF `Origin` theo danh sách `adminOrigins` và ràng buộc `Content-Type: application/json` cho các phương thức ghi (`POST`, `PUT`, `PATCH`, `DELETE`).
2. **Cổng Học viên (`apps/student` & `/api/student/*`):**
   - `apps/student/src/routes/_auth/route.tsx` bảo vệ toàn bộ route học viên (`isStudentSession`); `apps/student/src/components/layout/student-shell.tsx` (`StudentShell`) bọc giao diện chung và tích hợp `useStudentTeam` (`apps/student/src/components/layout/org-switcher.tsx`) hỗ trợ chuyển đổi tổ chức (`x-student-org-id`).
   - Sau đăng nhập, học viên chưa hoàn tất onboarding bị điều hướng về `/onboarding` (`apps/student/src/routes/_auth/onboarding.tsx`, kiểm tra `student.onboardingCompletedAt == null`). Khi đã xong onboarding, trang chủ `/` (`apps/student/src/routes/_auth/index.tsx`) hiển thị `PlacementPromptModal` (`apps/student/src/components/placement/placement-prompt-modal.tsx`) nếu học viên chưa làm bài kiểm tra đầu vào và `placementPromptDismissedAt === null`.
   - Các route làm bài tập trung có nguy cơ bị gián đoạn trải nghiệm nếu bật popup giữa chừng gồm: `/onboarding`, `/placement-test`, `/learn/quizzes/$assignmentId`, `/learn/quizzes/practice/$testId`, `/learn/quizzes/attempt/$attemptId*`, và `/practice/vocabulary/$deckId/session`.
   - Phía backend, `createStudentGuard` (`apps/server/src/routes/student.ts`) xác thực phiên học viên, map hồ sơ `student` theo email đã xác thực, chọn đúng `orgId` qua header `x-student-org-id` (fail-closed `403 STUDENT_ORG_MISMATCH` nếu sai tổ chức).
3. **Mô hình Lớp học, Ghi danh & Hoàn thành Buổi học (`packages/db`, `packages/api`, `apps/server`):**
   - `packages/db/src/schema/organization.ts` (`organization`): định danh đơn vị/tổ chức; toàn bộ dữ liệu nghiệp vụ (`class`, `student`, `enrollment`, `lesson`, `session_package`) đều có cột `orgId`.
   - `packages/db/src/schema/class.ts` (`classTable`): có `type` (`"ielts"` | `"communication"` theo `CLASS_TYPES`), `status` (`"active"` | `"paused"` theo `CLASS_STATUSES`), `schedulingMode` (`"auto"` | `"manual"`), `sessionsTotal`.
   - `packages/db/src/schema/enrollment.ts` (`enrollment`): vòng đời `'invited' | 'active' | 'removed'`.
   - `packages/db/src/schema/session-package.ts` (`sessionPackage`): gói buổi học của từng học viên gắn `enrollmentId`, giữ cột `total`.
   - `packages/db/src/schema/lesson.ts` (`lesson`): lưu từng buổi học theo `(enrollmentId, classId)` với `status` (`upcoming | completed | absent | cancelled | holiday`), `attendance` (`present | late | excused_shift | unexcused | excused`) và index `(enrollmentId, status)`.
   - Hàm duy nhất `lessonStatusForAttendance` (`packages/api/src/contracts.ts`) quy đổi trạng thái điểm danh: `present` / `late` / `unexcused` (`UNEXCUSED_CONSUMES_SESSION = true`) → `lesson.status = 'completed'`; `excused` / `excused_shift` → `lesson.status = 'absent'`.
   - 4 con đường đưa `lesson.status` sang `'completed'` trong codebase nằm tại `apps/server/src/lib/attendance-service.ts` (`applyAttendanceChanges`) và `apps/server/src/routes/kernel.ts`:
     1. `PUT /api/classes/:id/sessions/:date/attendance` (điểm danh theo buổi)
     2. `PUT /api/lessons/:id/attendance` (điểm danh từng học viên)
     3. `POST /api/classes/:id/sessions/:date/check-in` (`occurrenceStatusAction(..., "completed")`)
     4. `POST /api/lessons/:id/check-in` (`lessonStatusAction(..., "completed")`)

### 1.2 Quyết định Sản phẩm đã chốt & Mục tiêu

1. **Vị trí quản trị duy nhất tại Cổng Admin (`apps/admin`):**
   - Toàn bộ tính năng soạn form, cấu hình auto-trigger, thực hiện manual trigger và xem báo cáo feedback đặt tại `/admin/feedback` (`apps/admin`, route `/feedback`) và API `/api/admin/feedback/*` (bảo vệ bởi `createRequireAdmin` + CSRF `adminOrigins`).
   - **Tách biệt hoàn toàn khỏi Cổng Giáo viên (`apps/web`):** Giáo viên (`teacher`, `owner`, `class_teacher`) và Trợ giảng (`ta`) không được xem cấu hình, kích hoạt popup hay xem kết quả phản hồi của học viên nhằm bảo đảm **tính khách quan tuyệt đối** khi học viên đánh giá chất lượng lớp học và giáo viên.
2. **Kênh thu thập phía Học viên (`apps/student`):**
   - Học viên tương tác qua popup (`StudentFeedbackModal`) và API `/api/student/feedback/*` (bảo vệ bởi `createStudentGuard` + cách ly `orgId`).
3. **Hỗ trợ mượt cả Single-Org lẫn Multi-Org:**
   - Mọi thực thể feedback (`form`, `auto_rule`, `trigger_batch`, `delivery`, `response`) đều lưu `orgId`.
   - Trên `/admin/feedback`, nếu hệ thống chỉ có **1 tổ chức**, tự động chọn tổ chức đó và **ẩn** bộ chọn/lọc tổ chức để giao diện gọn nhẹ; nếu có **> 1 tổ chức**, hiển thị bộ chọn/lọc tổ chức rõ ràng và bắt buộc đồng nhất `orgId` giữa form, lớp học và học viên.

### 1.3 Phạm vi In-Scope & Thông số mặc định (v1)

| Hạng mục | Quyết định & Thông số mặc định (v1) |
| :--- | :--- |
| **Vị trí Admin UI & API** | Route `/feedback` trên `apps/admin` (`/admin/feedback`), 4 tab: **Danh sách Form**, **Quy tắc Tự động**, **Gửi Thủ công & Lịch sử**, **Kết quả & Thống kê**. API prefix `/api/admin/feedback/*`. |
| **Vị trí Student UI & API** | Popup toàn cục trong `apps/student` (hiển thị tại các route an toàn sau onboarding). API prefix `/api/student/feedback/*`. |
| **Thuộc tính Form Feedback** | - `title`: bắt buộc, `1..150` ký tự (sau trim).<br>- `description`: tùy chọn, `0..500` ký tự.<br>- `allowSkip`: boolean, mặc định `true` (cho phép học viên bấm **"Bỏ qua"** vĩnh viễn không làm lại; nếu `false` học viên chỉ có thể **"Để sau"** hoặc **"Gửi phản hồi"**).<br>- `status`: `draft` (nháp), `active` (đang hoạt động), `archived` (lưu trữ).<br>- Số câu hỏi: `0..20` khi `draft`; bắt buộc `1..20` khi chuyển sang `active`. |
| **4 Dạng Câu hỏi** | - `single_choice`: chọn đúng 1 đáp án trong `2..10` lựa chọn (`label` mỗi lựa chọn `1..150` ký tự, không trùng nhãn khi trim + lowercase).<br>- `multiple_choice`: chọn 1 hoặc nhiều đáp án trong `2..10` lựa chọn (`label` mỗi lựa chọn `1..150` ký tự, không trùng nhãn); nếu `required = true` phải chọn `≥ 1` lựa chọn.<br>- `rating`: thang số nguyên `1..5`; nhãn đầu mút tùy chọn `minLabel` (≤ 50 ký tự, mặc định *"Rất chưa hài lòng"*) và `maxLabel` (≤ 50 ký tự, mặc định *"Rất hài lòng"*).<br>- `textarea`: tự luận nhiều dòng; `placeholder` tùy chọn (≤ 150 ký tự), `maxLength` cấu hình `100..2000` (mặc định `1000` ký tự).<br>- **Thuộc tính chung:** `label` (`1..300` ký tự), `helperText` (`0..200` ký tự), `required` (`boolean`), `order` (thứ tự hiển thị). |
| **Auto-Trigger Rules** | - Loại trigger:<br>  1. `session_milestone`: `1..10` mốc/rule, mỗi mốc là số nguyên `1..200`, không trùng nhau trong 1 rule (ví dụ: `[3, 20]`).<br>  2. `course_end`: khi học viên hoàn thành khóa học (lớp `auto`).<br>- Phạm vi lớp áp dụng: `all_classes` (toàn tổ chức), `class_type` (`ielts` hoặc `communication`), hoặc `specific_classes` (`1..50` lớp cùng `orgId`).<br>- Trạng thái: `isActive` (`boolean`), kèm `activatedAt` phục vụ **Forward-only** (chống spam ngược). |
| **Manual Trigger** | - Chỉ chọn được Form đang `active`.<br>- Chế độ **Cả lớp (`class`)**: chọn `1..20` lớp cùng `orgId` (chỉ tạo delivery cho học viên có `enrollment.status = 'active'`, gắn ngữ cảnh `classId`).<br>- Chế độ **Cá nhân (`student`)**: chọn `1..100` học viên cùng `orgId`, tùy chọn gắn `classId` cùng `orgId`.<br>- `note` (ghi chú đợt gửi của Admin): tùy chọn `0..200` ký tự.<br>- Hỗ trợ xem lịch sử đợt gửi và **Thu hồi** các lượt đang `pending`. |
| **Hàng đợi & Hành động Popup** | - Độ ưu tiên: `PlacementPromptModal` trước `StudentFeedbackModal` (không bao giờ mở 2 modal chồng lên nhau).<br>- Thứ tự hàng đợi feedback: **Manual trước Auto**, trong cùng loại xếp `createdAt ASC, id ASC`.<br>- Hành động: **"Gửi phản hồi"** (submit), **"Để sau"** (hoãn trong phiên hiện tại, hiện lại ở lần đăng nhập kế tiếp), **"Bỏ qua"** (chỉ hiện khi `allowSkip = true`). |
| **Thống kê & Xem phản hồi** | - Lọc theo: Tổ chức (khi > 1 org), Form, Lớp, Học viên, Nguồn (`auto` / `manual`), Quy tắc / Đợt gửi, Khoảng thời gian (`UTC+7`).<br>- Chỉ số KPI: Tổng lượt phát (không tính `cancelled`), Đã phản hồi, Tỷ lệ hoàn thành (`%`), Đã bỏ qua, Đang chờ.<br>- Biểu đồ/số liệu theo từng câu hỏi + danh sách câu trả lời tự luận + chi tiết từng phiếu phản hồi. |

### 1.4 Phạm vi Out-of-Scope (v1)

- Không hiển thị form, rule, nút gửi hay bất kỳ kết quả phản hồi nào trên cổng Giáo viên (`apps/web`).
- Không gửi thông báo đa kênh ngoài cổng học viên (Email, Zalo, SMS, Push) cho đợt xin feedback ở v1 (chỉ hiển thị popup ngay trong `apps/student`).
- Không hỗ trợ câu hỏi rẽ nhánh có điều kiện (conditional logic), tùy chọn *"Khác (nhập thêm)"* trong câu trắc nghiệm, hoặc đính kèm ảnh/file trong phiếu phản hồi.
- Không xuất báo cáo ra file CSV/Excel/PDF (có thể mở rộng ở v2).
- Không triển khai chế độ ẩn danh tuyệt đối không lưu `studentId`: v1 gắn `studentId` (để lọc theo học viên, tính tỷ lệ hoàn thành và tránh gửi trùng), đồng thời hiển thị thông báo rõ trên popup rằng *"Phản hồi được gửi trực tiếp tới Bộ phận Quản trị để cải thiện chất lượng khóa học"*.

---

## Phần 2: Quy tắc Nghiệp vụ Cốt lõi (`BR-FB-01` .. `BR-FB-12`)

| Mã BR | Tên Quy tắc | Mô tả Nghiệp vụ Chính xác |
| :--- | :--- | :--- |
| **`BR-FB-01`** | **Tách biệt Cổng Giáo viên & Quyền Quản trị Độc quyền** | Chỉ tài khoản đạt chuẩn Admin (`createRequireAdmin`: `role = 'admin'`, `emailVerified = true`, email nằm trong `ADMIN_EMAILS`) thông qua `apps/admin` và `/api/admin/feedback/*` mới được tạo/sửa/lưu trữ form, cấu hình auto-trigger, kích hoạt manual trigger, thu hồi đợt gửi và xem phản hồi. Mọi vai trò trên `apps/web` (`teacher`, `owner`, `class_teacher`, `ta`) tuyệt đối không có quyền xem hay thao tác dữ liệu feedback. |
| **`BR-FB-02`** | **Định nghĩa Chuẩn "Kết thúc Buổi thứ N"** | Số buổi hoàn thành tích lũy của một học viên trong một lớp được tính theo số dòng `lesson` của chính `enrollmentId` đó (với `enrollment.status = 'active'` và `class.status = 'active'`) có `lesson.status = 'completed'`. Các trạng thái `upcoming`, `cancelled`, `holiday` và `absent` (bao gồm `excused` và `excused_shift` đã ánh xạ qua `lessonStatusForAttendance`) **không** được tính vào số buổi hoàn thành. Mọi con đường đánh dấu `completed` (điểm danh chi tiết `present`/`late`/`unexcused` hoặc 1-click `check-in`) đều phải kích hoạt đánh giá mốc. |
| **`BR-FB-03`** | **Định nghĩa Chuẩn Mốc Cuối khóa (`course_end`)** | Với lớp có `schedulingMode = 'auto'`, tổng số buổi mục tiêu của học viên (`effectiveTotal`) là `session_package.total` gắn với `enrollmentId` (nếu thiếu bản ghi package thì fallback về `class.sessionsTotal`), khi `effectiveTotal > 0`. Học viên chạm mốc `course_end` khi đạt **một trong hai** điều kiện trong một lần hoàn thành buổi học (`lesson.status` chuyển thành `'completed'`): (a) `completedCount >= effectiveTotal`, **hoặc** (b) toàn bộ lịch học của enrollment không còn buổi `'upcoming'` nào (`upcomingCount === 0` — xảy ra khi có một số buổi bị `'cancelled'`) và `completedCount >= 1`. Lớp `schedulingMode = 'manual'` có `sessionsTotal = 0` không tự kích hoạt `course_end` (Admin dùng `session_milestone` hoặc Manual Trigger cho các lớp này). |
| **`BR-FB-04`** | **Chống Spam Ngược (Forward-Only)** | Khi Admin tạo mới rule, bật lại rule từ tắt sang bật (`isActive: false → true`), hoặc mở rộng phạm vi / thêm mốc mới cho rule đang bật, hệ thống chỉ áp dụng cho các buổi được ghi nhận hoàn thành **từ thời điểm kích hoạt rule đó trở đi (`activatedAt`)** — tuyệt đối **không** backfill gửi hàng loạt cho các lớp/học viên đã đi qua mốc trước đó. Khi một buổi học chuyển sang `completed` khiến `completedCount` của enrollment tăng từ `prevCount` lên `newCount`: mốc `N` chỉ kích hoạt nếu `prevCount < N && newCount >= N`. |
| **`BR-FB-05`** | **Idempotency Chống Hiện trùng Auto-Trigger** | Mỗi lượt kích hoạt tự động phải có khóa duy nhất `(ruleId, enrollmentId, triggerKey)` với `triggerKey` là `'session:<N>'` (ví dụ `'session:3'`, `'session:20'`) hoặc `'course_end'`. Nếu giáo viên lưu điểm danh lặp lại, đổi trạng thái giữa `present` ↔ `late` ↔ `unexcused`, hoặc đánh dấu nhầm `completed` rồi sửa về `absent`/`upcoming` và sau đó chấm lại `completed`, hệ thống không tạo thêm bản ghi trùng. Ngoài ra, nếu học viên đã có sẵn một delivery đang `pending` cho cùng `(formId, studentId, classId)` thì không tạo thêm delivery `pending` trùng lặp. |
| **`BR-FB-06`** | **Snapshot Câu hỏi & Bảo toàn Dữ liệu Lịch sử** | Form có số nguyên `version` tăng dần mỗi lần chỉnh sửa sau khi đã có phản hồi. Khi học viên nộp phản hồi, server lưu kèm `formVersion` và bản chụp đầy đủ cấu trúc câu hỏi tại thời điểm nộp (`questionsSnapshot`) trong `feedback_response`. Khi form đã có ít nhất 1 phản hồi (`responseCount > 0`): (a) không được đổi `type` của câu hỏi đã tồn tại; (b) không được xóa vĩnh viễn form (`409 FORM_HAS_RESPONSES`) — Admin lưu trữ (`archived`) hoặc nhân bản (`duplicate`) sang form mới; (c) thống kê tổng hợp hợp nhất theo `questionId`/`optionId` ổn định và giữ nhãn lịch sử cho câu hỏi/lựa chọn đã xóa hoặc đổi chữ. |
| **`BR-FB-07`** | **Hiệu lực Lưu trữ Form (`archived`)** | Khi Form chuyển sang `archived`: (a) không thể chọn form đó trong Manual Trigger hoặc gắn vào Auto-trigger rule mới; (b) mọi Auto-trigger rule gắn form đó tự động ngừng sinh delivery mới; (c) toàn bộ delivery đang ở trạng thái `pending` của form đó tự động chuyển sang `cancelled` để học viên không bị hỏi form đã đóng; (d) toàn bộ dữ liệu `submitted` và `skipped` trước đó vẫn được bảo toàn nguyên vẹn trong thống kê. |
| **`BR-FB-08`** | **Chính sách Manual Trigger & Re-trigger** | Manual Trigger chọn chế độ **Cả lớp** chỉ phát tới học viên đang `enrollment.status = 'active'` (loại bỏ `invited` và `removed`). Khi Admin gửi lại cùng một form trong một đợt Manual mới: nếu học viên trước đó đã `submitted` hoặc `skipped` đợt cũ, hệ thống **cho phép tạo lượt mới** (tính cho đợt mới, không ghi đè phản hồi cũ); nếu học viên hiện **đang có một lượt `pending` chưa hoàn thành** cho cùng `(formId, studentId, classId)` (với `classId` so khớp cả trường hợp `null`), hệ thống **bỏ qua** học viên đó trong đợt mới để tránh xếp 2 popup giống hệt nhau và báo rõ số lượng đã bỏ qua trong kết quả tạo đợt. |
| **`BR-FB-09`** | **Điều kiện & Vùng An toàn Hiển thị Popup Học viên** | Popup chỉ hiển thị khi: (1) học viên đã đăng nhập đúng phiên `student` và đã hoàn tất onboarding (`student.onboardingCompletedAt !== null`); (2) danh sách pending khớp đúng `orgId` đang active; (3) học viên **không** đang đứng tại các route tập trung gồm `/onboarding`, `/placement-test`, `/learn/quizzes/*` (làm bài tập, tự luyện, xem kết quả), và `/practice/vocabulary/*/session`. Khi thỏa mãn điều kiện, popup hiển thị ngay tại lần đăng nhập hoặc mở cổng học viên kế tiếp trên bất kỳ trang an toàn nào (như `/`, `/classes`, `/schedule`, `/assignments`, `/tuition`, `/practice/vocabulary`). |
| **`BR-FB-10`** | **Thứ tự Ưu tiên Modal & Hàng đợi Popup** | Tại mọi thời điểm chỉ hiển thị tối đa **1 modal** trên màn hình học viên. Nếu `PlacementPromptModal` đang đủ điều kiện mở trên trang chủ `/`, **`PlacementPromptModal` luôn ưu tiên hiển thị trước**; `StudentFeedbackModal` chỉ mở sau khi học viên đã đóng `PlacementPromptModal` (bấm *"Để sau"* / ✕ / Escape) mà không điều hướng sang `/placement-test`. Khi học viên có nhiều popup feedback `pending` (`N > 1`), thứ tự hiển thị là **Manual trước Auto**, trong cùng loại xếp theo `createdAt ASC, id ASC`. |
| **`BR-FB-11`** | **Ngữ nghĩa 3 Hành động của Học viên & `allowSkip`** | - **"Gửi phản hồi"**: validate đầy đủ câu hỏi bắt buộc, phạm vi giá trị và độ dài ký tự; chuyển delivery từ `pending` → `submitted` nguyên tử (CAS chống nộp 2 lần ở nhiều tab); chuyển sang popup tiếp theo nếu còn trong hàng đợi.<br>- **"Để sau"** (hoặc nút ✕ / phím `Escape`): giữ nguyên trạng thái `pending` trên máy chủ, đánh dấu tạm hoãn trong phiên đăng nhập hiện tại (`sessionStorage` theo `userId + orgId`, hoãn hiển thị toàn bộ hàng đợi feedback trong phần còn lại của phiên trình duyệt hiện tại để không làm phiền liên tục), và **tự động hiện lại ở lần đăng nhập kế tiếp** (cờ phiên bị xóa khi đăng xuất hoặc đóng phiên).<br>- **"Bỏ qua"**: chỉ hiển thị khi `form.allowSkip === true` (kèm xác nhận ngắn để tránh nhầm với "Để sau"); chuyển delivery từ `pending` → `skipped` vĩnh viễn trên máy chủ; nếu client cố gọi API bỏ qua trên form có `allowSkip = false`, server chặn `403 FEEDBACK_SKIP_NOT_ALLOWED`. |
| **`BR-FB-12`** | **Cách ly Multi-Org & An toàn Dữ liệu** | Mọi truy vấn Admin phải phạm vi hóa theo `orgId` được chọn, từ chối `400`/`404` nếu ghép `formId`, `classId`, `studentId` khác `orgId`. Mọi truy vấn Student dùng `studentId` và `orgId` lấy từ `createStudentGuard`; cố truy cập/nộp/bỏ qua delivery của học viên khác hoặc org khác trả `404` (chống IDOR). Mọi nội dung văn bản (`title`, `description`, `label`, câu trả lời `textarea`) render dạng plain-text an toàn, tuyệt đối không dùng `dangerouslySetInnerHTML` để chống XSS. |

---

## Phần 3: Phân rã User Stories & Acceptance Criteria (Chuẩn EARS)

### Story 1 — Quản lý Form Feedback, Bộ câu hỏi đa dạng & Vòng đời Form

> **Là** Admin của Teacher OS (`apps/admin`), **tôi muốn** soạn, xem trước, chỉnh sửa, nhân bản và quản lý vòng đời các form feedback với nhiều dạng câu hỏi (`single_choice`, `multiple_choice`, `rating`, `textarea`), **để** chủ động thu thập đúng thông tin từ học viên mà không làm sai lệch dữ liệu phản hồi đã thu trước đó.

#### Acceptance Criteria (Story 1)

- **`AC-01` (Điều hướng Admin & Hỗ trợ Single-Org / Multi-Org):**
  **Khi** Admin đăng nhập hợp lệ vào `apps/admin` (`AdminShell`), **hệ thống phải** hiển thị mục điều hướng **"Feedback học viên"** (`/feedback`) trên thanh điều hướng bên cạnh `Thư viện đề`, `Self Study Plan` và `Tài khoản Zoom`. Trang `/admin/feedback` gồm 4 khu vực/tab: **Danh sách Form**, **Quy tắc Tự động**, **Gửi Thủ công & Lịch sử**, và **Kết quả & Thống kê**. **Nếu** hệ thống chỉ có `1` tổ chức, **hệ thống phải** tự động chọn tổ chức đó và ẩn bộ chọn tổ chức; **nếu** hệ thống có `> 1` tổ chức, **hệ thống phải** hiển thị bộ chọn tổ chức rõ ràng và cô lập dữ liệu các tab theo tổ chức đang chọn.
- **`AC-02` (Tạo mới & Lưu nháp Form Feedback):**
  **Khi** Admin tạo form mới và nhập `title` (`1..150` ký tự sau trim), `description` tùy chọn (`0..500` ký tự), tùy chọn `allowSkip` (mặc định bật `true`), cùng `0..20` câu hỏi hợp lệ, **hệ thống phải** lưu form ở trạng thái `draft` và hiển thị trong Danh sách Form kèm số câu hỏi, phiên bản (`v1`), trạng thái và số lượt phản hồi (`0`). **Nếu** `title` rỗng hoặc vượt `150` ký tự, **hệ thống phải** chặn lưu và báo lỗi tiếng Việt rõ ràng cạnh trường nhập.
- **`AC-03` (Cấu hình 4 Dạng Câu hỏi & Validate Chi tiết):**
  **Trong khi** soạn thảo hoặc chỉnh sửa form, Admin được phép thêm, chỉnh sửa, nhân đôi câu, sắp xếp lại thứ tự (lên/xuống hoặc kéo-thả) và xóa câu hỏi (tối đa `20` câu/form) thuộc 4 loại sau:
  1. `single_choice` (Chọn 1 đáp án): `2..10` lựa chọn; mỗi lựa chọn dài `1..150` ký tự; không chấp nhận lựa chọn rỗng hoặc trùng nhãn (không phân biệt hoa/thường sau trim) trong cùng câu hỏi.
  2. `multiple_choice` (Chọn nhiều đáp án): `2..10` lựa chọn; cấu trúc validate nhãn giống `single_choice`; khi `required = true` học viên phải chọn ít nhất `1` lựa chọn.
  3. `rating` (Đánh giá thang `1..5`): hỗ trợ tùy biến `minLabel` (≤ 50 ký tự, mặc định *"Rất chưa hài lòng"*) và `maxLabel` (≤ 50 ký tự, mặc định *"Rất hài lòng"*).
  4. `textarea` (Tự luận): hỗ trợ `placeholder` (≤ 150 ký tự) và `maxLength` cấu hình từ `100..2000` ký tự (mặc định `1000`).
  Mỗi câu hỏi bắt buộc có `label` (`1..300` ký tự), tùy chọn `helperText` (`0..200` ký tự) và cờ `required` (`boolean`).
- **`AC-04` (Xem trước Giao diện Popup học viên):**
  **Khi** Admin bấm **"Xem trước popup"** trong màn hình soạn/chi tiết form, **hệ thống phải** mở modal mô phỏng đúng giao diện `StudentFeedbackModal` (tiêu đề, mô tả, toàn bộ câu hỏi theo đúng thứ tự, đánh dấu `*` cho câu bắt buộc, nút *"Để sau"*, nút *"Bỏ qua"* nếu `allowSkip = true`, nút *"Gửi phản hồi"*) để Admin kiểm tra trước khi kích hoạt.
- **`AC-05` (Vòng đời `draft` / `active` / `archived`):**
  **Hệ thống phải** thực thi vòng đời trạng thái chuẩn cho mỗi form:
  - **Chuyển `draft → active` (Kích hoạt):** **nếu** form chưa có câu hỏi nào (`0` câu) hoặc có câu hỏi không hợp lệ, **hệ thống phải** chặn kích hoạt và thông báo *"Form cần ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt"*; **khi** hợp lệ, chuyển sang `active` để dùng cho Auto-trigger và Manual trigger.
  - **Chuyển `active → archived` (Lưu trữ):** áp dụng đúng `BR-FB-07` — ngừng nhận mọi Manual/Auto trigger mới, tự động chuyển các delivery đang `pending` của form đó sang `cancelled`, và giữ nguyên 100% phản hồi đã `submitted`/`skipped`. Khi xác nhận lưu trữ form đang có rule hoạt động hoặc delivery chờ, hộp thoại xác nhận phải cảnh báo rõ số lượng bị ảnh hưởng.
  - **Chuyển `archived → active` (Khôi phục):** cho phép kích hoạt lại form để tiếp tục dùng cho các đợt gửi mới (không tự khôi phục lại các delivery đã bị `cancelled` trước đó).
- **`AC-06` (Chỉnh sửa An toàn Form đã có Phản hồi — `BR-FB-06`):**
  **Khi** Admin mở chỉnh sửa một form **đã có ít nhất 1 phản hồi (`responseCount > 0`)**:
  1. **Hệ thống phải** hiển thị banner cảnh báo rõ đây là form đã có dữ liệu phản hồi.
  2. **Hệ thống không được** cho phép đổi `type` của các câu hỏi đã tồn tại (vô hiệu hóa lựa chọn đổi loại trên UI và server từ chối `409 FORM_QUESTION_TYPE_LOCKED`).
  3. Admin được phép sửa câu chữ tiêu đề, mô tả, `allowSkip`, nhãn/mô tả câu hỏi, thêm/ẩn lựa chọn, thêm câu hỏi mới hoặc đổi thứ tự; khi lưu thành công **hệ thống phải** tăng `version` của form và **tuyệt đối không** sửa đổi `questionsSnapshot` của các phản hồi đã nộp trước đó.
- **`AC-07` (Xóa Form có Bảo vệ Dữ liệu):**
  **Khi** Admin bấm **"Xóa"** một form chưa từng có phản hồi và chưa có delivery phát ra (hoặc form `draft` mới tạo), **hệ thống phải** yêu cầu xác nhận và xóa form sạch sẽ. **Nếu** form đã có phản hồi (`responseCount > 0`) hoặc đã phát sinh lịch sử delivery, **hệ thống phải** chặn xóa (server trả `409 FORM_HAS_RESPONSES`) và hướng dẫn Admin sử dụng thao tác **"Lưu trữ (`archived`)"**.
- **`AC-08` (Nhân bản Form):**
  **Khi** Admin bấm **"Nhân bản"** trên bất kỳ form nào (`draft`, `active`, hay `archived`), **hệ thống phải** tạo một form mới ở trạng thái `draft`, `version = 1`, `responseCount = 0`, tiêu đề mặc định dạng `"<Tên gốc> (Bản sao)"` (cắt gọn an toàn nếu vượt 150 ký tự) kèm toàn bộ bản sao độc lập của các câu hỏi để Admin chỉnh sửa tự do.

---

### Story 2 — Setup Quy tắc Hiển thị Popup Tự động (Auto-trigger)

> **Là** Admin của Teacher OS, **tôi muốn** cấu hình các quy tắc tự động bật popup khảo sát khi học viên kết thúc buổi học thứ `N` (ví dụ buổi 3, buổi 20) hoặc khi kết thúc khóa học (`course_end`) cho toàn bộ lớp, theo loại lớp, hoặc từng lớp cụ thể, **để** việc thu thập ý kiến diễn ra đều đặn theo hành trình học mà không cần nhớ thao tác tay mỗi ngày.

#### Acceptance Criteria (Story 2)

- **`AC-09` (Quản trị Danh sách Quy tắc Tự động):**
  **Khi** Admin mở tab **Quy tắc Tự động** trên `/admin/feedback`, **hệ thống phải** hiển thị danh sách quy tắc thuộc tổ chức đang chọn (tên quy tắc, form liên kết & trạng thái form, loại mốc kích hoạt, phạm vi lớp, trạng thái Bật/Tắt, tổng số lượt đã kích hoạt) và cho phép Tạo mới, Chỉnh sửa, Bật/Tắt (`isActive`) hoặc Xóa quy tắc (xóa quy tắc không xóa các phản hồi đã thu trước đó). **Hệ thống chỉ cho phép** gắn quy tắc với form đang ở trạng thái `active` thuộc cùng `orgId`.
- **`AC-10` (Cấu hình Mốc & Phạm vi Áp dụng):**
  **Khi** Admin tạo hoặc sửa một quy tắc tự động, **hệ thống phải** cho phép cấu hình:
  1. **Loại điều kiện kích hoạt (`triggerType`):**
     - `session_milestone`: nhập `1..10` mốc số nguyên dương trong khoảng `1..200`, không trùng lặp (ví dụ: `3`, `20`).
     - `course_end`: mốc cuối khóa. Giao diện phải hiển thị ghi chú rõ ràng rằng mốc `course_end` áp dụng tự động cho các lớp có lịch định sẵn (`schedulingMode = "auto"`), lớp tạo buổi thủ công (`manual`) cần dùng mốc buổi `N` hoặc gửi thủ công.
  2. **Phạm vi lớp (`scopeType`):** `all_classes` (tất cả lớp thuộc `orgId`), `class_type` (`ielts` hoặc `communication`), hoặc `specific_classes` (chọn `1..50` lớp cụ thể thuộc `orgId`).
- **`AC-11` (Đánh giá & Kích hoạt Đúng Chuẩn "Kết thúc Buổi thứ N" — `BR-FB-02`):**
  **Khi** một buổi học chuyển sang `lesson.status = 'completed'` thông qua **bất kỳ** luồng nghiệp vụ nào (`PUT /api/classes/:id/sessions/:date/attendance`, `PUT /api/lessons/:id/attendance`, `POST /api/classes/:id/sessions/:date/check-in`, `POST /api/lessons/:id/check-in`), đối với từng `enrollment` có `status = 'active'` trong lớp có `status = 'active'`:
  1. **Hệ thống phải** đếm số buổi đã hoàn thành (`lesson.status = 'completed'`, khớp `lessonStatusForAttendance`: gồm `present`, `late`, `unexcused` và loại trừ `holiday`, `cancelled`, `upcoming`, `absent` gồm `excused`/`excused_shift`) trước và sau thao tác (`prevCount` → `newCount`).
  2. **Nếu** quy tắc `session_milestone` đang bật (`isActive = true`), form gắn kèm đang `active`, lớp thuộc phạm vi áp dụng, và tồn tại mốc `N` thỏa mãn `prevCount < N && newCount >= N`, **hệ thống phải** phát hành ngay `1` delivery `pending` gắn `ruleId`, `classId`, `enrollmentId` và `triggerKey = "session:<N>"` cho học viên đó.
  3. **Lưu ý học viên lệch tiến độ:** vì mỗi học viên trong lớp có dòng `lesson` riêng (ví dụ 1 bạn nghỉ bảo lưu `excused` hoặc `excused_shift` trong khi các bạn khác học bình thường), **hệ thống phải** đánh giá mốc độc lập theo `enrollmentId` của từng học viên.
- **`AC-12` (Kích hoạt Mốc Cuối khóa `course_end` — `BR-FB-03`):**
  **Khi** một lớp có `schedulingMode = 'auto'` và `status = 'active'` có buổi học vừa chuyển sang `lesson.status = 'completed'` cho `enrollment` `active`, **hệ thống phải** kiểm tra điều kiện `course_end` dựa trên `effectiveTotal` (`session_package.total` fallback `class.sessionsTotal`, với `effectiveTotal > 0`):
  - Nếu trước thao tác chưa đạt `course_end` và sau thao tác đạt `newCount >= effectiveTotal` **hoặc** `upcomingCount === 0 && newCount >= 1` (trường hợp có buổi bị `cancelled`), **hệ thống phải** tạo delivery `pending` với `triggerKey = "course_end"`.
  - **Hệ thống không được** tự động kích hoạt `course_end` trên lớp có `schedulingMode = 'manual'` (`sessionsTotal === 0`).
- **`AC-13` (Chống Spam Ngược / Forward-only khi Tạo/Sửa/Bật Rule — `BR-FB-04`):**
  **Khi** Admin tạo mới một quy tắc tự động, bật lại quy tắc từ `false` → `true`, thêm mốc mới (ví dụ thêm mốc `3` khi nhiều lớp đang ở buổi `10`), hoặc bổ sung thêm lớp vào phạm vi áp dụng:
  - **Hệ thống tuyệt đối không được** tự động tạo popup hồi tố cho các lớp/học viên đã đi qua mốc đó trước thời điểm quy tắc/mốc bắt đầu hiệu lực.
  - **Khi** lớp đã ở buổi `10` hoàn thành tiếp buổi `11`, rule mốc `3` vẫn **không được** kích hoạt nhầm vì `prevCount = 10` không còn thỏa mãn `prevCount < 3`.
- **`AC-14` (Idempotency Chống Hiện trùng Auto-trigger — `BR-FB-05`):**
  **Khi** xảy ra các thao tác lặp hoặc đồng thời như: giáo viên bấm Lưu điểm danh lại cho buổi đã chấm, đổi trạng thái giữa `present` ↔ `late` ↔ `unexcused`, chấm nhầm buổi 3 thành `completed` rồi sửa về `absent`/`upcoming` và sau đó chấm lại `completed`, hoặc 2 request điểm danh chạy đồng thời:
  - **Hệ thống phải** đảm bảo tối đa `1` bản ghi auto-trigger cho mỗi bộ `(ruleId, enrollmentId, triggerKey)` trong DB (unique constraint), không sinh popup lặp.
  - **Nếu** cùng lúc 2 rule khác nhau cùng form (hoặc mốc `session:20` và `course_end` của khóa 20 buổi cùng form) đều khớp cho cùng `(formId, studentId, classId)` khi học viên đang có `1` delivery `pending`, **hệ thống không được** tạo thêm delivery `pending` trùng lặp.
  - **Lưu ý toàn vẹn điểm danh:** Mọi lỗi hoặc xung đột ở bước đánh giá feedback **không được** làm hỏng giao dịch điểm danh/check-in chính của giáo viên.
- **`AC-15` (Ngừng kích hoạt khi Form Lưu trữ hoặc Rule Tạm tắt):**
  **Khi** một quy tắc bị tắt (`isActive = false`) hoặc form liên kết chuyển sang `archived`, **hệ thống không được** tạo thêm delivery tự động mới từ quy tắc đó. Trên danh sách quy tắc tại `/admin/feedback`, **nếu** form liên kết đang ở trạng thái `archived`, **hệ thống phải** hiển thị nhãn cảnh báo trực quan *"Form đã lưu trữ — quy tắc đang tạm dừng"*.

---

### Story 3 — Trigger Manual (Cả lớp / Cá nhân), Lịch sử & Thu hồi Đợt gửi

> **Là** Admin của Teacher OS, **tôi muốn** chọn một form đang hoạt động để gửi popup ngay cho **cả lớp** hoặc **từng học viên cá nhân** để hiển thị ở lần đăng nhập / mở cổng kế tiếp, đồng thời theo dõi lịch sử và thu hồi khi gửi nhầm, **để** chủ động khảo sát đột xuất bất cứ lúc nào cần thiết.

#### Acceptance Criteria (Story 3)

- **`AC-16` (Trigger Manual Chế độ Cả lớp):**
  **Khi** Admin chọn chế độ **"Gửi cho Cả lớp"** trên tab **Gửi Thủ công & Lịch sử**, **hệ thống phải**:
  1. Chỉ liệt kê các form đang `active` và các lớp thuộc cùng `orgId`.
  2. Cho phép chọn `1..20` lớp (tìm kiếm theo tên lớp, hiển thị trạng thái lớp `active`/`paused` và số lượng học viên `enrollment.status = 'active'` hiện có trong lớp).
  3. Hiển thị tóm tắt dự kiến số học viên hợp lệ trước khi bấm xác nhận gửi. **Nếu** các lớp đã chọn có `0` học viên `enrollment.status = 'active'` (chỉ có `invited` hoặc `removed` hoặc lớp trống), **hệ thống phải** chặn gửi và thông báo rõ *"Không có học viên đang học (active) nào trong các lớp đã chọn."* (bắt buộc không gửi tới học viên `invited` hoặc `removed`).
- **`AC-17` (Trigger Manual Chế độ Cá nhân):**
  **Khi** Admin chọn chế độ **"Gửi cho Cá nhân"**, **hệ thống phải**:
  1. Chỉ liệt kê các form đang `active` và học viên thuộc cùng `orgId`.
  2. Cho phép tìm kiếm (theo tên, email, số điện thoại) và chọn `1..100` học viên.
  3. Cho phép Admin tùy chọn gắn **Ngữ cảnh lớp học** (`classId` thuộc cùng `orgId`, hoặc để trống *"Khảo sát chung"*), cùng ô **Ghi chú đợt gửi** (`0..200` ký tự) để tiện đối chiếu sau này.
- **`AC-18` (Hiệu lực Ngay tại Lần Đăng nhập / Mở Cổng Kế tiếp):**
  **Khi** Admin xác nhận gửi Manual Trigger thành công, **hệ thống phải** tạo `1` bản ghi đợt gửi (`batch`) và các bản ghi delivery ở trạng thái `pending` ngay lập tức, để học viên được chỉ định nhìn thấy popup ở lần đăng nhập hoặc mở cổng học viên kế tiếp. **Nếu** trong chế độ Cả lớp, một học viên đang `active` ở 2 lớp cùng được chọn trong đợt gửi (ví dụ Lớp A và Lớp B), **hệ thống phải** tạo 2 delivery với ngữ cảnh `classId` riêng biệt (trừ trường hợp đã có sẵn `pending` trùng ngữ cảnh đó).
- **`AC-19` (Chính sách Re-trigger & Chống gửi đè `pending` — `BR-FB-08`):**
  **Khi** Admin thực hiện một đợt Manual Trigger mới với cùng một Form cho học viên đã từng nhận Form đó trước đây:
  1. **Nếu** các lượt trước của học viên đã ở trạng thái `submitted`, `skipped` hoặc `cancelled`, **hệ thống phải** cho phép tạo lượt delivery `pending` mới cho đợt gửi mới (giữ nguyên toàn bộ phản hồi cũ, không ghi đè).
  2. **Nếu** học viên hiện đang có sẵn `1` delivery ở trạng thái `pending` cho đúng cặp `(formId, classId)` (so khớp cả trường hợp `classId = null`), **hệ thống phải** tự động bỏ qua học viên đó trong đợt mới để tránh chồng 2 popup giống nhau, và hiển thị tóm tắt rõ ngay sau khi gửi (ví dụ: *"Đã gửi tới 12 học viên (bỏ qua 2 học viên đang có khảo sát này chờ hoàn thành)"*). Nếu tất cả học viên được chọn đều đang `pending`, vẫn thông báo rõ *"0 lượt gửi mới — toàn bộ học viên đã chọn đang có khảo sát này chờ hoàn thành"*.
- **`AC-20` (Lịch sử Các đợt Manual Trigger):**
  **Khi** Admin xem bảng **Lịch sử đợt gửi Thủ công**, **hệ thống phải** hiển thị danh sách từ mới nhất đến cũ nhất gồm: thời gian gửi (`UTC+7`), người gửi (Admin email/tên), tên form, chế độ (`Cả lớp` / `Cá nhân`), tóm tắt đối tượng nhận & ghi chú đợt, cùng bộ đếm thực tế (`Đã phát`, `Đã trả lời`, `Đã bỏ qua`, `Đang chờ`, `Đã thu hồi`), và nút mở nhanh danh sách phản hồi được lọc theo chính đợt gửi đó.
- **`AC-21` (Thu hồi Đợt gửi Thủ công đang Chờ):**
  **Khi** Admin bấm **"Thu hồi phần đang chờ"** trên một đợt Manual Trigger còn ít nhất 1 delivery `pending` và xác nhận thao tác, **hệ thống phải** chuyển toàn bộ delivery đang `pending` thuộc đợt đó sang trạng thái `cancelled` để học viên chưa mở/chưa nộp không thấy popup nữa, đồng thời **giữ nguyên 100%** các delivery đã `submitted` hoặc `skipped` trước thời điểm thu hồi.

---

### Story 4 — Trải nghiệm Popup Feedback phía Học viên

> **Là** học viên trên cổng Học viên (`apps/student`), **tôi muốn** nhận popup khảo sát đúng lúc mà không bị cắt ngang khi đang làm bài kiểm tra, dễ dàng điền nhiều loại câu hỏi hoặc tạm hoãn/bỏ qua rõ ràng, **để** gửi góp ý thuận tiện cho Bộ phận Quản trị.

#### Acceptance Criteria (Story 4)

- **`AC-22` (Điều kiện & Phạm vi Tuyến đường Hiển thị Popup — `BR-FB-09`):**
  **Khi** học viên đăng nhập hoặc mở cổng học viên `apps/student`:
  1. **Nếu** học viên chưa hoàn tất onboarding (`student.onboardingCompletedAt === null`), **hệ thống tuyệt đối không được** gọi hay hiển thị popup feedback.
  2. **Nếu** học viên đang ở các route làm bài / kiểm tra / xem bài thi tập trung gồm `/onboarding`, `/placement-test`, `/learn/quizzes/*`, và `/practice/vocabulary/*/session`, **hệ thống tuyệt đối không được** mở popup feedback cắt ngang (hàng đợi vẫn giữ trạng thái `pending` trên server và sẽ tự động bật ngay khi học viên điều hướng sang route an toàn như `/`, `/classes`, `/schedule`, `/assignments`, `/tuition`, `/practice/vocabulary`).
  3. **Khi** học viên hoàn thành onboarding và vào bất kỳ route an toàn nào (khi vừa đăng nhập xong hoặc mở phiên mới), **hệ thống phải** tải hàng đợi `pending` thuộc đúng `orgId` hiện hành và hiển thị popup ngay nếu có bản ghi chờ.
- **`AC-23` (Thứ tự Ưu tiên với `PlacementPromptModal` — `BR-FB-10`):**
  **Trong khi** học viên đang đứng ở trang chủ `/` và đồng thời đủ điều kiện mở cả `PlacementPromptModal` lẫn `StudentFeedbackModal`:
  - **Hệ thống tuyệt đối không được** render đồng thời 2 modal chồng lên nhau.
  - **Hệ thống phải** hiển thị `PlacementPromptModal` trước.
  - **Khi** học viên đóng `PlacementPromptModal` (bấm *"Để sau"*, ✕ hoặc `Escape`) mà không chuyển sang `/placement-test`, **hệ thống phải** hiển thị `StudentFeedbackModal` ngay sau đó (nếu chưa hoãn trong phiên).
- **`AC-24` (Hiển thị Đầy đủ Nội dung Popup & 4 Dạng Câu hỏi):**
  **Khi** `StudentFeedbackModal` mở, **hệ thống phải** hiển thị rõ ràng:
  1. Tiêu đề form, mô tả (nếu có), thẻ ngữ cảnh tên lớp học (nếu delivery gắn `classId`, ẩn nếu khảo sát cá nhân chung), thông báo ngắn minh bạch *"Phản hồi được gửi trực tiếp tới Bộ phận Quản trị"* và chỉ báo hàng đợi dạng *"Khảo sát 1 / N"* khi học viên có `N > 1` popup đang chờ.
  2. Danh sách câu hỏi theo đúng thứ tự, đánh dấu `*` và chỉ dẫn rõ cho câu bắt buộc:
     - `single_choice`: nhóm radio button chọn 1.
     - `multiple_choice`: nhóm checkbox chọn nhiều.
     - `rating`: 5 nút/sao tương tác `1..5` (có trạng thái focus/hover/selected và label đầu mút `minLabel` / `maxLabel`).
     - `textarea`: ô nhập văn bản nhiều dòng kèm placeholder (nếu có) và bộ đếm ký tự `đã nhập / maxLength`.
- **`AC-25` (Thứ tự Hàng đợi Nhiều Popup — `BR-FB-10`):**
  **Khi** học viên có nhiều delivery `pending` cùng lúc trong một tổ chức, **hệ thống phải** sắp xếp hàng đợi theo thứ tự: **đợt `manual` trước đợt `auto`**, trong cùng loại xếp theo thời điểm tạo cũ nhất trước (`createdAt ASC, id ASC`). Sau khi học viên gửi thành công hoặc bỏ qua popup hiện tại, **nếu** còn popup tiếp theo trong hàng đợi và chưa hết danh sách, **hệ thống phải** hiển thị popup tiếp theo (hoặc thông báo hoàn tất toàn bộ nếu là popup cuối cùng).
- **`AC-26` (Hành động "Để sau" — Tạm ẩn Phiên Hiện tại, Hiện lại Lần Đăng nhập Kế tiếp — `BR-FB-11`):**
  **Khi** học viên bấm nút **"Để sau"**, nút đóng `✕`, bấm nền tối hoặc nhấn phím `Escape`:
  1. **Hệ thống không được** thay đổi trạng thái `pending` trên máy chủ.
  2. **Hệ thống phải** ghi cờ tạm hoãn phiên hiện tại vào `sessionStorage` gắn khóa theo `(userId, orgId)`, đóng popup và không bật lại các popup feedback khác khi học viên chuyển trang hoặc tải lại trang (`F5`) trong **cùng phiên đăng nhập trình duyệt đó**.
  3. **Khi** học viên đăng xuất rồi đăng nhập lại (hoặc mở một phiên đăng nhập mới khi `sessionStorage` mới trống), **hệ thống phải** hiển thị lại các popup còn đang `pending` đó.
- **`AC-27` (Hành động "Bỏ qua" — Điều kiện `allowSkip` & Xác nhận — `BR-FB-11`):**
  **Khi** `form.allowSkip === true`, modal hiển thị tùy chọn **"Bỏ qua khảo sát"** tách biệt rõ với nút **"Để sau"**; **khi** học viên bấm bỏ qua và xác nhận ngắn, **hệ thống phải** gọi `POST /api/student/feedback/deliveries/:deliveryId/skip` chuyển trạng thái sang `skipped` để popup đó không bao giờ hiện lại nữa. **Khi** `form.allowSkip === false`, UI ẩn hoàn toàn tùy chọn bỏ qua, và nếu có request trực tiếp gọi endpoint skip, server **phải** từ chối với HTTP `403` (`FEEDBACK_SKIP_NOT_ALLOWED`).
- **`AC-28` (Hành động "Gửi phản hồi", Validate & Chống Mất Dữ liệu):**
  **Khi** học viên bấm **"Gửi phản hồi"**:
  1. Validate phía client và server: mọi câu `required = true` phải có câu trả lời hợp lệ (`single_choice` chọn 1 `optionId` thuộc câu hỏi; `multiple_choice` chọn `≥ 1` `optionId` thuộc câu hỏi; `rating` nguyên từ `1..5`; `textarea` sau trim không rỗng và `<= maxLength`). Với câu không bắt buộc có nhập liệu, vẫn phải validate đúng định dạng, `optionId` hợp lệ và `<= maxLength`.
  2. **Nếu** thiếu hoặc sai hợp lệ, **hệ thống phải** hiển thị lỗi tiếng Việt trực tiếp bên dưới từng câu hỏi lỗi, đặt focus/cuộn tới câu hỏi lỗi đầu tiên, và giữ nguyên các câu trả lời đã nhập.
  3. **Khi** gửi thành công (`POST /api/student/feedback/deliveries/:deliveryId/submit`), server lưu `feedback_response` kèm `questionsSnapshot`, cập nhật delivery `pending → submitted` theo CAS, và UI hiện toast cảm ơn ngắn gọn. **Nếu** mất mạng hoặc lỗi server (`5xx`), modal giữ nguyên toàn bộ nội dung học viên đã điền để bấm gửi lại.
- **`AC-29` (Chuyển Tổ chức `OrgSwitcher`, Mở nhiều Tab & Accessibility / Responsive):**
  1. **Khi** học viên đa tổ chức chuyển tổ chức qua `OrgSwitcher`, **hệ thống phải** làm mới hàng đợi popup theo đúng `orgId` mới (không lẫn popup của org cũ và không dùng chung cờ "Để sau" của org cũ).
  2. **Nếu** học viên mở 2 tab và đã gửi/bỏ qua popup ở tab 1 hoặc Admin đã thu hồi/lưu trữ form trong lúc học viên đang mở modal, khi tab 2 gửi lên nhận HTTP `409`, **hệ thống phải** thông báo êm ái *"Khảo sát này đã được hoàn thành hoặc đã đóng."* và tự động làm mới hàng đợi thay vì báo lỗi vỡ trang.
  3. Modal phải hỗ trợ đầy đủ focus trap (`Tab` / `Shift+Tab`), `role="dialog"`, `aria-modal="true"`, hoạt động chuẩn và không tràn ngang trên 3 viewport (`1440×900`, `768×1024`, `375×812`), vùng câu hỏi cuộn độc lập trong khi tiêu đề và thanh nút hành động luôn dễ bấm trên màn hình nhỏ.

---

### Story 5 — Xem, Tổng hợp Thống kê Phản hồi & RBAC / Multi-Org

> **Là** Admin của Teacher OS, **tôi muốn** lọc, xem các chỉ số tổng hợp theo từng câu hỏi và đọc chi tiết từng phiếu phản hồi của học viên trong `apps/admin`, đồng thời đảm bảo giáo viên và các vai trò khác không thể tiếp cận dữ liệu này, **để** đánh giá khách quan chất lượng lớp học và đưa ra hành động cải thiện kịp thời.

#### Acceptance Criteria (Story 5)

- **`AC-30` (Bộ lọc Đa chiều Đồng bộ URL trên Tab Kết quả & Thống kê):**
  **Khi** Admin mở tab **Kết quả & Thống kê** trên `/admin/feedback`, **hệ thống phải** hỗ trợ lọc kết hợp theo: Tổ chức (ẩn khi chỉ có 1 org), Form feedback, Lớp học, Tìm học viên (debounce ~300ms theo `AGENTS.md`), Nguồn trigger (`Tất cả` / `Tự động (Auto)` / `Thủ công (Manual)`), Quy tắc/Đợt gửi cụ thể, và Khoảng thời gian (tính theo giờ Việt Nam `UTC+7`). Toàn bộ trạng thái bộ lọc phải đồng bộ trên URL search params để Admin chia sẻ link hoặc tải lại trang không bị mất ngữ cảnh.
- **`AC-31` (Chỉ số KPI Tổng quan Chính xác theo Bộ lọc):**
  **Hệ thống phải** hiển thị 5 thẻ chỉ số khớp với bộ lọc hiện tại:
  1. **Tổng lượt phát:** số delivery hợp lệ có trạng thái `pending | submitted | skipped` (loại trừ `cancelled` do thu hồi hoặc lưu trữ form).
  2. **Đã phản hồi (`submitted`):** tổng số phiếu học viên đã nộp.
  3. **Tỷ lệ hoàn thành:** `(submitted / tổng lượt phát) × 100%` (làm tròn 1 chữ số thập phân; hiển thị `0%` hoặc `—` khi mẫu số bằng `0`).
  4. **Đã bỏ qua (`skipped`):** số lượt học viên chọn bỏ qua.
  5. **Đang chờ (`pending`):** số lượt chưa trả lời, sẽ tiếp tục hiện ở lần đăng nhập kế tiếp.
- **`AC-32` (Thống kê Theo Câu hỏi & Câu trả lời Tự luận):**
  **Khi** Admin chọn một Form cụ thể để xem tổng hợp câu hỏi (khi đã chọn Form hoặc trong khối phân tích chi tiết của Form đó), **hệ thống phải** hiển thị tổng hợp cho từng câu hỏi:
  1. `rating`: điểm trung bình (1 chữ số thập phân, ví dụ `4.6 / 5`), tổng số lượt trả lời và phân bố số lượng + `%` cho từng mức `1★ .. 5★`.
  2. `single_choice`: số lượng và tỷ lệ `%` chọn cho từng lựa chọn (mẫu số là số người đã trả lời câu hỏi đó).
  3. `multiple_choice`: số lượng và tỷ lệ `%` trên số người đã trả lời câu hỏi đó (có chú thích rõ học viên có thể chọn nhiều đáp án nên tổng `%` có thể vượt `100%`).
  4. `textarea`: tổng số câu trả lời có chữ và danh sách các phản hồi văn bản gần nhất kèm tên học viên, tên lớp (nếu có), nguồn trigger và thời điểm nộp (`UTC+7`), có tìm kiếm/mở rộng đầy đủ khi nội dung dài.
- **`AC-33` (Thống kê Chính xác qua Các Phiên bản Chỉnh sửa Form):**
  **Khi** một form đã được chỉnh sửa sau khi có phản hồi (`version >= 2`), **hệ thống phải** tổng hợp câu trả lời theo `questionId` và `optionId` từ `questionsSnapshot` của mỗi phản hồi: các lựa chọn hoặc câu hỏi cũ đã bị ẩn/xóa ở phiên bản mới vẫn phải được giữ lại số liệu trong thống kê với nhãn ghi chú nhẹ *(Lựa chọn cũ)* hoặc *(Câu hỏi cũ)*, tuyệt đối không bị gộp nhầm hoặc rơi mất số liệu.
- **`AC-34` (Bảng Danh sách Phiếu Phản hồi & Chi tiết từng Phiếu):**
  **Hệ thống phải** hiển thị bảng danh sách các lượt phát/phản hồi (phân trang, mặc định mới nhất trước) gồm: Học viên, Lớp học (hoặc *Khảo sát chung*), Tên Form (+ version), Nguồn (`Auto · Buổi 3` / `Auto · Cuối khóa` / `Manual`), Trạng thái (`Đã phản hồi` / `Đang chờ` / `Đã bỏ qua` / `Đã thu hồi`), và Thời điểm cập nhật (`UTC+7`). **Khi** bấm vào một dòng đã nộp (`submitted`), **hệ thống phải** mở drawer/modal xem toàn bộ câu hỏi và câu trả lời đúng theo `questionsSnapshot` tại lúc học viên nộp (render plain-text an toàn chống XSS).
- **`AC-35` (Thực thi RBAC Nghiêm ngặt — `BR-FB-01`):**
  **Hệ thống phải** gắn `createRequireAdmin` + kiểm tra CSRF `Origin` (`adminOrigins`) + `Content-Type: application/json` cho toàn bộ `/api/admin/feedback/*`:
  - Tài khoản chưa đăng nhập: trả HTTP `401`.
  - Tài khoản `teacher`, `owner`, `class_teacher`, `ta`, `student`, hoặc `admin` chưa verify email / ngoài danh sách `ADMIN_EMAILS`: trả HTTP `403` (`ACCOUNT_NOT_ADMIN`).
  - Không thêm bất kỳ route, API hay menu nào liên quan đến feedback học viên trong `apps/web` hay `/api/kernel/*`.
- **`AC-36` (Cách ly Multi-Org & Chống IDOR phía Học viên — `BR-FB-12`):**
  1. Trên `/api/admin/feedback/*`, mọi thao tác ghi (gắn rule cho lớp, gửi manual tới lớp/học viên) phải xác thực mọi entity thuộc đúng `orgId` mục tiêu (từ chối `400`/`404` nếu lệch org).
  2. Trên `/api/student/feedback/*` (bảo vệ bởi `createStudentGuard`), học viên chỉ nhìn thấy và thao tác được trên các delivery thuộc đúng `(studentId, orgId)` đang chọn; truyền `x-student-org-id` không thuộc hồ sơ học viên trả `403 STUDENT_ORG_MISMATCH`; truy cập `deliveryId` của học viên khác hoặc org khác trả `404`.

---

## Phần 4: Edge Cases, Ma trận RBAC, Ghi chú Đồng bộ, Tiêu chí Kiểm thử & Định nghĩa Done

### 4.1 Bảng tổng hợp Edge Cases (`EC-01` .. `EC-24`)

| Mã | Tình huống biên (Edge Case) | Điều kiện kích hoạt | Hành vi mong đợi (UI & API/DB) | AC / BR liên kết |
| :--- | :--- | :--- | :--- | :--- |
| **`EC-01`** | **Kích hoạt form rỗng câu hỏi** | Admin bấm kích hoạt (`draft → active`) khi form có `0` câu hỏi | Chặn chuyển trạng thái (`400`), UI báo rõ *"Form cần ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt"*. | `AC-05` |
| **`EC-02`** | **Câu hỏi trắc nghiệm thiếu hoặc trùng nhãn lựa chọn** | Câu `single_choice`/`multiple_choice` có `< 2` lựa chọn, `> 10` lựa chọn, hoặc 2 lựa chọn cùng chữ (`"Tốt"` vs `" tốt "`) | Validate chặn lưu cả client & server, chỉ rõ dòng lựa chọn bị rỗng hoặc trùng. | `AC-03` |
| **`EC-03`** | **Sửa hoặc xóa form đã có phản hồi** | Form có `responseCount > 0`, Admin thử đổi `type` câu hỏi hoặc bấm xóa form | Khóa đổi `type` câu hỏi (`409 FORM_QUESTION_TYPE_LOCKED`); chặn xóa (`409 FORM_HAS_RESPONSES`); nâng `version` khi lưu sửa và giữ nguyên `questionsSnapshot` cũ; gợi ý **Lưu trữ** hoặc **Nhân bản**. | `AC-06`, `AC-07`, `AC-08`, `BR-FB-06` |
| **`EC-04`** | **Lưu trữ (`archived`) form khi đang còn rule & delivery `pending`** | Form đang `active` được gắn bởi auto-rule và còn `15` học viên ở trạng thái `pending` được bấm Lưu trữ | Modal xác nhận cảnh báo số rule & lượt chờ bị ảnh hưởng; xác nhận xong rule ngừng sinh mới, `15` delivery `pending` chuyển sang `cancelled`, dữ liệu đã `submitted`/`skipped` giữ nguyên. | `AC-05`, `AC-15`, `BR-FB-07` |
| **`EC-05`** | **Tạo / bật lại / mở rộng auto-rule cho lớp đã đi qua mốc** | Lớp đã hoàn thành buổi 5; Admin tạo rule mốc `3`, hoặc bật lại rule mốc `3`, hoặc thêm mốc `3` | Không backfill cho lớp đã qua buổi 3; khi lớp học xong buổi 6 (`prevCount=5 → newCount=6`), rule mốc `3` vẫn không kích hoạt nhầm. | `AC-13`, `BR-FB-04` |
| **`EC-06`** | **Buổi nghỉ lễ `holiday`, hủy `cancelled`, bảo lưu `excused` / `excused_shift`** | Giáo viên chuyển buổi 3 sang `holiday`, `cancelled`, hoặc điểm danh học viên `excused` / `excused_shift` | Vì `lesson.status` không phải `'completed'`, mốc buổi 3 **chưa** kích hoạt cho học viên đó; chỉ kích hoạt khi học viên thực sự đạt buổi `'completed'` thứ 3 (kể cả qua buổi bù). | `AC-11`, `BR-FB-02` |
| **`EC-07`** | **Học viên trong cùng lớp có tiến độ buổi hoàn thành khác nhau** | Lớp có 5 buổi `completed` cho bạn A, nhưng bạn B từng có 2 buổi `excused_shift` nên mới có 3 buổi `completed` | Bạn A nhận popup mốc 3 ở buổi chung thứ 3; bạn B chỉ nhận popup mốc 3 khi đạt đủ 3 buổi `completed` của riêng `enrollmentId` B. | `AC-11`, `BR-FB-02` |
| **`EC-08`** | **Lưu điểm danh lặp lại hoặc chấm nhầm rồi sửa lại** | GV bấm lưu `present` → sửa thành `late` / `unexcused`; hoặc chấm `completed` buổi 3 → sửa thành `excused` → chấm lại `completed` | Unique constraint `(ruleId, enrollmentId, triggerKey)` chặn sinh trùng; tuyệt đối không tạo popup thứ 2 cho cùng mốc buổi 3. | `AC-14`, `BR-FB-05` |
| **`EC-09`** | **Điểm danh qua 4 con đường khác nhau** | GV dùng 1-click `check-in` buổi/học viên hoặc `PUT .../attendance` buổi/học viên | Cả 4 endpoint cùng gọi cơ chế đánh giá mốc auto-trigger; lỗi phụ không làm rollback điểm danh chính. | `AC-11`, `AC-14` |
| **`EC-10`** | **Lớp `auto` kết thúc sớm do hủy buổi vs Lớp `manual`** | Lớp `auto` 10 buổi nhưng hủy 2 buổi (`cancelled`), còn 8 buổi hoàn thành và `upcomingCount = 0`; vs Lớp `manual` có `sessionsTotal = 0` | Lớp `auto` vẫn kích hoạt `course_end` khi xong buổi học thực tế cuối (`upcomingCount = 0, completed >= 1`); lớp `manual` không tự kích hoạt `course_end` (Admin dùng mốc buổi `N` hoặc Manual Trigger). | `AC-10`, `AC-12`, `BR-FB-03` |
| **`EC-11`** | **Mốc `session_milestone` trùng thời điểm với `course_end`** | Lớp 20 buổi khớp đồng thời rule mốc `20` và rule `course_end` dùng chung 1 form | Nếu dùng chung `(formId, studentId, classId)` đang `pending`, hệ thống chỉ giữ `1` delivery `pending` chờ học viên làm, không dựng 2 popup y hệt nhau. | `AC-14`, `BR-FB-05` |
| **`EC-12`** | **Lớp đang tạm dừng (`paused`) & Học viên `invited` / `removed`** | Lớp đang `paused`, hoặc có học viên trạng thái `invited` / `removed` | Auto-trigger chỉ chạy trên lớp `active` và `enrollment.status = 'active'`; Manual Trigger chế độ Cả lớp chỉ chọn `enrollment.status = 'active'` (từ chối nếu lớp chọn có 0 học viên `active`). | `AC-11`, `AC-16`, `BR-FB-08` |
| **`EC-13`** | **Một học viên đang học 2 lớp cùng được chọn Manual Trigger** | Học viên X `active` ở cả Lớp A và Lớp B; Admin chọn cả 2 lớp trong 1 đợt gửi Manual | Tạo 2 delivery tách biệt gắn `classId = A` và `classId = B` để học viên đánh giá đúng từng lớp trong hàng đợi. | `AC-18`, `AC-25` |
| **`EC-14`** | **Re-trigger Manual khi 1 số học viên đang `pending`, số khác đã `submitted`/`skipped`** | Đợt 1 đã gửi form F cho 10 bạn (7 bạn đã nộp, 1 bạn bỏ qua, 2 bạn chưa làm vẫn `pending`); Admin gửi đợt 2 cùng form F cho cả 10 bạn | Tạo mới `8` delivery cho 7 bạn đã nộp + 1 bạn đã bỏ qua (không ghi đè bài cũ); tự động bỏ qua `2` bạn đang `pending` và báo rõ *"8 đã gửi, 2 bỏ qua (đang chờ)"*. | `AC-19`, `BR-FB-08` |
| **`EC-15`** | **Thu hồi batch hoặc Lưu trữ form đúng lúc học viên đang mở popup** | Học viên đang mở sẵn modal trên tab, Admin bấm Thu hồi batch hoặc Lưu trữ form; sau đó học viên bấm **"Gửi phản hồi"** | Server CAS từ chối bằng HTTP `409` (delivery không còn `pending`); UI báo êm *"Khảo sát này đã đóng hoặc không còn hiệu lực"* và làm mới hàng đợi. | `AC-21`, `AC-29`, `BR-FB-07` |
| **`EC-16`** | **Học viên chưa hoàn tất onboarding** | Học viên đăng nhập lần đầu, `onboardingCompletedAt === null` | Route `/onboarding` và `/_auth` không fetch và không mở popup feedback; popup chỉ kích hoạt sau khi onboarding hoàn tất. | `AC-22`, `BR-FB-09` |
| **`EC-17`** | **Học viên đang làm bài kiểm tra / từ vựng hoặc vừa từ bài thi thoát ra** | Học viên đang ở `/placement-test`, `/learn/quizzes/*`, `/practice/vocabulary/*/session`, sau đó hoàn thành quay về `/` hoặc `/assignments` | Tuyệt đối không bật popup khi đang làm bài; ngay khi điều hướng về route an toàn, popup tự động hiển thị theo hàng đợi. | `AC-22`, `BR-FB-09` |
| **`EC-18`** | **Xung đột với `PlacementPromptModal` trên trang chủ `/`** | Học viên vừa xong onboarding vào `/`, đồng thời có cả `PlacementPromptModal` và `StudentFeedbackModal` `pending` | Chỉ mở `PlacementPromptModal` trước; nếu bấm *"Làm bài ngay"* đi tới `/placement-test` thì chưa bật feedback; nếu bấm *"Để sau"* đóng modal tại `/` thì mới mở `StudentFeedbackModal`. | `AC-23`, `BR-FB-10` |
| **`EC-19`** | **Hành vi "Để sau" khi chuyển trang / F5 vs Đăng xuất đăng nhập lại** | Học viên bấm **"Để sau"** (hoặc ✕ / `Escape`), sau đó F5 trang hoặc sang `/schedule`, rồi cuối cùng đăng xuất & đăng nhập lại | Khi F5 / đổi trang trong cùng phiên: `sessionStorage` giữ trạng thái hoãn nên popup không bật lại gây phiền; khi đăng xuất & đăng nhập lại (phiên mới): popup `pending` hiện lại đúng như cam kết. | `AC-26`, `BR-FB-11` |
| **`EC-20`** | **Học viên mở 2 tab cùng lúc và submit/skip đúp** | Tab 1 và Tab 2 cùng mở chung 1 `deliveryId`; Tab 1 bấm Gửi xong, Tab 2 bấm Gửi hoặc Bỏ qua | DB CAS cập nhật `WHERE id = :id AND status = 'pending'` bảo đảm chỉ 1 lượt thành công; Tab 2 nhận `409`, UI báo êm và refetch hàng đợi không tạo 2 response trùng. | `AC-28`, `AC-29` |
| **`EC-21`** | **Gọi API bỏ qua trên form `allowSkip = false` hoặc giả mạo `optionId` / vượt `maxLength`** | Client gửi request `POST .../skip` khi `allowSkip = false`, hoặc gửi `rating = 99`, `optionId` của câu khác, `textarea` > `maxLength` | Server từ chối `403 FEEDBACK_SKIP_NOT_ALLOWED` hoặc `400` kèm chi tiết validation; UI không hiển thị nút bỏ qua khi `allowSkip = false`. | `AC-27`, `AC-28`, `BR-FB-11` |
| **`EC-22`** | **Rớt mạng, 5xx hoặc hết phiên (`401`) khi học viên bấm gửi hoặc Admin lưu form** | Mạng chập chờn hoặc cookie hết hạn ngay lúc bấm submit | Học viên được giữ nguyên toàn bộ nội dung vừa điền trong modal để bấm thử lại; hết phiên `401` chuyển hướng `/login` chuẩn mà không treo spinner. | `AC-28`, `AC-35`, `AC-36` |
| **`EC-23`** | **Multi-Org: Admin chọn sai org hoặc Student chuyển `OrgSwitcher`** | Admin truyền `formId` của Org A với `classId` của Org B; hoặc Học viên có hồ sơ ở Org A & Org B chuyển org trên header | Admin API chặn ghép chéo org (`400`/`404`); Student `OrgSwitcher` đổi org tự làm mới hàng đợi & reset cờ phiên của org mới, API từ chối `403 STUDENT_ORG_MISMATCH` nếu org không khớp. | `AC-01`, `AC-29`, `AC-36`, `BR-FB-12` |
| **`EC-24`** | **Form dài tối đa `20` câu trên màn hình di động `375×812` & XSS payload** | Học viên mở form 20 câu (`textarea` chứa `<script>alert(1)</script>`) trên mobile `375×812`, Admin xem lại chi tiết | Modal giới hạn chiều cao theo viewport, header và footer nút hành động bám cố định dễ chạm, vùng câu hỏi cuộn mượt không tràn ngang; cả Student lẫn Admin render plain-text không thực thi mã độc. | `AC-29`, `AC-34`, `BR-FB-12` |

---

### 4.2 Ma trận Phân quyền (RBAC) & Ranh giới Bảo mật Multi-Org

| Hành động / Nhóm Endpoint | Admin (`createRequireAdmin` + `adminOrigins`) | Teacher / Owner / Class Teacher / TA (`apps/web`) | Student chính chủ (đúng `studentId` & `orgId` qua `createStudentGuard`) | Student khác / Sai `orgId` | Guest (Chưa đăng nhập) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Truy cập `/admin/feedback` & `GET/POST/PUT/DELETE /api/admin/feedback/*` | **Được phép** *(theo `orgId` hợp lệ)* | **Bị chặn** (`403 ACCOUNT_NOT_ADMIN`, không có UI trên `apps/web`) | **Bị chặn** (`403 ACCOUNT_NOT_ADMIN`) | **Bị chặn** (`403 ACCOUNT_NOT_ADMIN`) | **Bị chặn** (`401`) |
| Soạn, sửa, kích hoạt, lưu trữ, nhân bản, xóa Form Feedback | **Được phép** | **Bị chặn** | **Bị chặn** | **Bị chặn** | **Bị chặn** |
| Cấu hình, bật/tắt, xóa Quy tắc Auto-trigger | **Được phép** *(chỉ lớp & form cùng `orgId`)* | **Bị chặn** | **Bị chặn** | **Bị chặn** | **Bị chặn** |
| Thực hiện Manual Trigger (Cả lớp / Cá nhân) & Thu hồi đợt gửi | **Được phép** *(chỉ lớp/HV & form cùng `orgId`)* | **Bị chặn** | **Bị chặn** | **Bị chặn** | **Bị chặn** |
| Xem tổng hợp thống kê & chi tiết phiếu phản hồi | **Được phép** | **Bị chặn** *(`BR-FB-01` bảo vệ tính khách quan)* | **Bị chặn** | **Bị chặn** | **Bị chặn** |
| Lấy hàng đợi popup pending (`GET /api/student/feedback/pending`) | **Không thuộc cổng HV** | **Bị chặn** (`403` wrong portal) | **Được phép** *(chỉ trả khi `onboardingCompletedAt != null`)* | **Bị chặn** (`403 STUDENT_ORG_MISMATCH` nếu sai org) | **Bị chặn** (`401`) |
| Gửi phản hồi (`POST .../deliveries/:id/submit`) & Bỏ qua (`POST .../skip`) | **Không thuộc cổng HV** | **Bị chặn** | **Được phép** *(`skip` chỉ chạy nếu `allowSkip = true`, ngược lại `403 FEEDBACK_SKIP_NOT_ALLOWED`)* | **Bị chặn** (`404` IDOR / `403` sai org) | **Bị chặn** (`401`) |
| Kích hoạt đánh giá Auto-trigger ngầm khi điểm danh / check-in buổi học | N/A | **Chạy ngầm server-side** *(GV chỉ điểm danh bình thường, không thấy bất kỳ thông tin feedback nào)* | N/A | N/A | N/A |

---

### 4.3 Ghi chú Đồng bộ Thiết kế gửi Khoa (`tech-spec.md`) & Linh (`ux-spec.md`)

1. **Gửi Khoa (System Architect — `tech-spec.md`):**
   - **Mô hình dữ liệu đề xuất (D1/SQLite, mọi bảng có `orgId` + index):**
     - `feedback_form`: `id`, `orgId`, `title`, `description`, `allowSkip`, `status` (`draft | active | archived`), `version`, `questionsJson`, `createdByEmail`, `createdAt`, `updatedAt`.
     - `feedback_auto_rule`: `id`, `orgId`, `name`, `formId`, `triggerType` (`session_milestone | course_end`), `milestonesJson` (mảng số nguyên tăng dần), `scopeType` (`all_classes | class_type | specific_classes`), `scopeClassType`, `scopeClassIdsJson`, `isActive`, `activatedAt`, `createdByEmail`, `createdAt`, `updatedAt`.
     - `feedback_trigger_batch`: `id`, `orgId`, `formId`, `formVersion`, `mode` (`class | student`), `targetClassIdsJson`, `targetStudentIdsJson`, `contextClassId`, `note`, `triggeredByEmail`, `createdAt`.
     - `feedback_delivery`: `id`, `orgId`, `formId`, `sourceType` (`auto | manual`), `ruleId`, `batchId`, `triggerKey` (ví dụ `session:3` hoặc `course_end` khi auto; nullable khi manual), `studentId`, `classId`, `enrollmentId`, `status` (`pending | submitted | skipped | cancelled`), `respondedAt`, `cancelledAt`, `createdAt`. Cần unique index chống trùng auto-trigger theo `(ruleId, enrollmentId, triggerKey)` khi `ruleId IS NOT NULL AND triggerKey IS NOT NULL`, và tối ưu query hàng đợi theo `(orgId, studentId, status)`.
     - `feedback_response`: `id`, `orgId`, `deliveryId` (unique), `formId`, `formVersion`, `studentId`, `classId`, `questionsSnapshotJson`, `answersJson`, `submittedAt`.
   - **Hook Auto-trigger an toàn tại 4 điểm hoàn thành buổi học:**
     - Gắn sau khi ghi điểm danh/check-in thành công ở `applyAttendanceChanges` (`apps/server/src/lib/attendance-service.ts`) và `lessonStatusAction` / `occurrenceStatusAction` (`apps/server/src/routes/kernel.ts`).
     - Tính chính xác `prevCompleted` và `newCompleted` từ `lesson` + `session_package.total` + `classTable` (`status = 'active'`, `enrollment.status = 'active'`). Đảm bảo `try/catch` cô lập lỗi phụ hoặc chạy idempotent trong luồng hậu xử lý để không làm hỏng thao tác điểm danh của giáo viên.
   - **Hỗ trợ Single-Org & Multi-Org trong Admin API:**
     - Bổ sung endpoint lấy danh sách tổ chức (`organizations`) + tìm kiếm lớp học (`classes`) và học viên (`students`) scoped theo `orgId` ngay trong router `/api/admin/feedback/*` để giao diện `/admin/feedback` vận hành độc lập không cần rò sang `/api/kernel/*`.
     - Áp dụng nghiêm `createRequireAdmin`, kiểm tra `Origin` theo `adminOrigins` trên mọi request ghi (`POST`/`PUT`/`PATCH`/`DELETE`), `.strict()` trên Zod schema tại `packages/api`, và kiểm tra CSRF/IDOR/XSS.
   - **Chú ý hiệu năng Student Portal:** `GET /api/student/feedback/pending` trả gọn danh sách tối đa hàng đợi pending kèm câu hỏi hiện hành của form đang `active`; dùng `Cache-Control: no-store`.

2. **Gửi Linh (UX Designer — `ux-spec.md`):**
   - **Cấu trúc `/admin/feedback` (tuân thủ `DESIGN.md` & `AGENTS.md`):**
     - Dùng `AdminShell` (`sidebar-07` / design v2, light theme mặc định, Be Vietnam Pro + Geist Mono).
     - Khi hệ thống chỉ có 1 tổ chức: tự chọn & ẩn dropdown tổ chức; khi có > 1 tổ chức: đặt bộ chọn tổ chức ở đầu trang.
     - 4 tab rõ ràng: **Danh sách Form**, **Quy tắc Tự động**, **Gửi Thủ công & Lịch sử**, **Kết quả & Thống kê**. Bộ lọc tab Kết quả sync URL search params, ô tìm học viên debounce ~300ms.
     - Form Builder trực quan: thêm/kéo-thả/sắp xếp câu hỏi, panel hoặc modal **Xem trước popup**, cảnh báo rõ khi sửa form đã có phản hồi (disable đổi loại câu hỏi).
   - **Thiết kế `StudentFeedbackModal` (`apps/student`):**
     - Kế thừa chuẩn focus trap, backdrop, ARIA dialog và phím `Escape` từ `PlacementPromptModal`.
     - Phân cấp nút hành động thật rõ ràng để học viên **không bấm nhầm**:
       - Nút chính (`primary`): **"Gửi phản hồi"**
       - Nút phụ (`outline`/`ghost`): **"Để sau"** (giải thích nhẹ hoặc tooltip ngầm nghĩa nhắc lại ở lần đăng nhập sau)
       - Hành động phụ tách rời (`text`/`subtle` khi `allowSkip = true`): **"Bỏ qua khảo sát"** kèm bước xác nhận nhỏ *"Bạn chắc chắn muốn bỏ qua? Khảo sát này sẽ không hiển thị lại."*
     - Khung cuộn thân thiện trên mobile `375×812` (header + footer cố định, thân form cuộn riêng, nút rating đủ vùng chạm `≥ 44px`).
   - **Hiển thị Thống kê:**
     - Thanh phân bố 1★..5★ cho `rating`, thanh tiến trình `%` sạch sẽ cho `single_choice`/`multiple_choice` (gắn nhãn chú thích cho `multiple_choice` và nhãn nhẹ cho *(Câu hỏi cũ)* / *(Lựa chọn cũ)*), danh sách thẻ tự luận dễ đọc kèm drawer chi tiết phiếu.

---

### 4.4 Tiêu chí Kiểm thử & Nghiệm thu E2E

1. **Unit & Contract Tests:**
   - Validate schema Zod (`.strict()`) cho form (`0..20` câu khi `draft`, `1..20` khi `active`), 4 loại câu hỏi, chống trùng nhãn lựa chọn, validate quy tắc auto (`1..10` mốc `1..200`, scope), manual trigger (`1..20` lớp / `1..100` học viên), và payload submit/skip của học viên.
   - Unit test logic tính ngưỡng vượt mốc (`prevCount < N && newCount >= N`), `course_end` (`auto` có `cancelled` vs `manual` bị bỏ qua), sắp xếp hàng đợi (Manual trước Auto, `createdAt ASC`), và quy đổi `lessonStatusForAttendance`.
2. **Server Integration Tests:**
   - CRUD form + chuyển `draft → active → archived`, chặn xóa `409 FORM_HAS_RESPONSES`, khóa đổi `type` `409 FORM_QUESTION_TYPE_LOCKED`, tăng `version` và bảo toàn `questionsSnapshot`.
   - Auto-trigger integration test qua cả 4 endpoint (`PUT .../attendance` theo buổi & học viên, `POST .../check-in` theo buổi & học viên): Forward-only không spam ngược, loại trừ `holiday`/`cancelled`/`excused`/`excused_shift`, độc lập từng enrollment lệch tiến độ, idempotent khi lưu lặp/sửa ngược, và `archived` hủy toàn bộ `pending`.
   - Manual trigger Cả lớp (chỉ lọc `enrollment.status = 'active'`, 2 lớp cùng 1 SV) & Cá nhân, Re-trigger (cho phép sau `submitted`/`skipped`, bỏ qua `pending` cùng ngữ cảnh), Thu hồi đợt gửi.
   - Student API `/api/student/feedback/*`: chặn `allowSkip = false` (`403 FEEDBACK_SKIP_NOT_ALLOWED`), CAS 2 tab submit đúp (`409`), thống kê ghép đúng theo `questionId`/`optionId` qua nhiều `version`.
   - RBAC & Multi-Org isolation test: Guest (`401`), Teacher/TA/Student vào `/api/admin/feedback/*` (`403 ACCOUNT_NOT_ADMIN`), CSRF Origin check (`403`), Student IDOR (`404`), sai `x-student-org-id` (`403 STUDENT_ORG_MISMATCH`).
3. **Admin & Student Component Tests:**
   - Admin Form Builder (4 loại câu hỏi, validate, preview modal, cảnh báo khóa đổi type khi đã có phản hồi), Auto Rule editor, Manual Trigger form + preview số lượng SV, Tab Kết quả (URL filter, 5 KPI, thống kê câu hỏi + nhãn cũ, drawer chi tiết).
   - `StudentFeedbackModal`: 4 loại câu hỏi, validate & cuộn tới câu lỗi, giữ nguyên dữ liệu khi lỗi mạng, phân tách nút "Để sau" vs "Bỏ qua", hiển thị bộ đếm hàng đợi `1 / N`, ưu tiên sau `PlacementPromptModal`, cờ `sessionStorage` "Để sau" theo `(userId, orgId)`, chặn hiển thị trên `/onboarding` và route bài thi.
4. **Kịch bản Nghiệm thu E2E (Spec lẻ Playwright):**
   - **Luồng 1 (Admin soạn form + Preview + Vòng đời):** Admin vào `/admin/feedback` → tạo form đủ cả 4 loại (`single_choice`, `multiple_choice`, `rating`, `textarea`) → xem trước popup → kích hoạt `active`.
   - **Luồng 2 (Auto-trigger buổi 3 & Cuối khóa + Chống spam ngược):** Setup rule mốc buổi 3 và cuối khóa → kiểm tra lớp đã qua buổi 4 không bị spam ngược → giáo viên điểm danh học viên qua buổi 1, 2, 3 (có xen buổi `excused_shift` / `holiday`) → học viên đăng nhập thấy popup đúng sau buổi 3.
   - **Luồng 3 (Manual Trigger Cả lớp & Cá nhân + Hành vi Học viên):** Admin trigger manual cho cả lớp (và cá nhân) → học viên đăng nhập thấy popup ngay → bấm **"Để sau"** (F5 vẫn ẩn, đăng xuất đăng nhập lại hiện lại) → nộp hoàn tất popup 1, bỏ qua popup 2 → Admin thu hồi 1 đợt gửi khác còn `pending`.
   - **Luồng 4 (Chặn cắt ngang & Ưu tiên Placement):** Học viên chưa xong onboarding hoặc đang ở `/learn/quizzes/*` không bị popup bật cắt ngang; khi xong onboarding ở `/`, `PlacementPromptModal` hiện trước rồi mới tới `StudentFeedbackModal`.
   - **Luồng 5 (Thống kê, Sửa form có dữ liệu, RBAC & Responsive 3 viewport):** Admin sửa form đã có phản hồi → xem thống kê KPI + biểu đồ + chi tiết phiếu phản hồi; xác minh tài khoản `teacher` không thấy hay gọi được endpoint admin (`403`); chụp screenshot kiểm tra 3 viewport (`1440×900`, `768×1024`, `375×812`).

---

### 4.5 Định nghĩa Done (Definition of Done)

Tính năng được xem là hoàn thành khi đạt toàn bộ điều kiện sau:

1. Đáp ứng 100% tiêu chí chấp nhận `AC-01` .. `AC-36`, toàn bộ quy tắc nghiệp vụ `BR-FB-01` .. `BR-FB-12` và đủ 24 Edge Cases `EC-01` .. `EC-24`.
2. Bảo đảm ranh giới phân quyền tuyệt đối (`BR-FB-01`, `BR-FB-12`): tách biệt hoàn toàn khỏi cổng Giáo viên (`apps/web`), mọi endpoint Admin qua `createRequireAdmin` + CSRF `adminOrigins`, mọi endpoint Student qua `createStudentGuard` + cách ly `orgId`, hỗ trợ mượt cả single-org lẫn multi-org.
3. Toàn bộ dữ liệu phản hồi cũ được bảo toàn bất biến qua `questionsSnapshot` & `formVersion`; cơ chế Auto-trigger forward-only và idempotent qua cả 4 điểm hoàn thành buổi học.
4. Vượt qua toàn bộ gate kỹ thuật của repo:
   - `pnpm exec biome check .` sạch lỗi.
   - `pnpm check-types` pass toàn workspace.
   - `pnpm test` (unit + integration + component) pass đầy đủ.
   - Spec E2E lẻ liên quan pass ở local kèm Proof of Test (POT) và ảnh chụp kiểm tra 3 viewport (`1440×900`, `768×1024`, `375×812`) trên cả `apps/admin` lẫn `apps/student` (không chạy full E2E suite ở local theo `AGENTS.md`).
