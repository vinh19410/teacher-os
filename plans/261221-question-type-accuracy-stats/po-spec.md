# Đặc tả Sản phẩm (PO Spec) — Thống kê các dạng bài học viên làm đúng/sai & Biểu đồ phân tích lỗi sớm

- **Feature / Nhánh:** `feat/question-type-accuracy-stats` (nền `origin/develop @ 4f03370b`)
- **Worktree cô lập:** `/data/projects/teacher-os-feat-question-type-stats`
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-21`
- **Trạng thái:** `Wave 1 — Ready for Architect (Khoa) / UX (Linh) / QA (Trang)`
- **Đối chiếu mã nguồn thực tế:**
  - `packages/api/src/contracts.ts` (`ASSIGNMENT_SKILLS`, `ASSIGNMENT_PART_TYPES`, `ASSIGNMENT_TEST_PRESETS`, `QUIZ_TYPE_DISPLAY`, `quizTypeDisplay`, `answerKindByType`)
  - `packages/api/src/lib/practice-type-catalog.ts` (`AUTO_SKILL_TYPE_ALIAS_GROUPS`, `canonicalizePracticeType`, `expandPracticeTypeFilter`, `practiceTypeLabel`)
  - `packages/api/src/lib/grade-quiz.ts` (`gradeQuiz`, `QuizVerdict`, `resolveAnswerSetGroups`)
  - `packages/api/src/lib/infer-question-types.ts` (`inferQuestionTypes`, `CLOZE_EDITOR_TYPES`)
  - `packages/api/src/lib/ielts-band.ts` (`AUTO_GRADABLE_SKILLS`, `isAutoGradableSkill`, `essayTaskOf`)
  - `packages/api/src/lib/classify.ts` (`CLASSIFY_TYPE`, `isClassifyQuiz`)
  - `packages/api/src/lib/shadowing.ts` (`isShadowingQuiz`)
  - `packages/api/src/vietnam-date.ts` (`vietnamDateKeyOf`, `vietnamTodayISO`, `addDaysISO`)
  - `packages/auth/src/role.ts` (`OrgMemberRole`, `canAccessFinance`, `canReviewGrade`, `canPublishGrade`)
  - `packages/db/src/schema/quiz-attempt.ts`, `assignment-prompt.ts`, `assignment-test.ts`, `class-assignment.ts`, `enrollment.ts`
  - `apps/server/src/lib/quiz-review.ts` (`buildQuizReviewEvaluation`)
  - `apps/server/src/routes/grading.ts` (`loadAutoGradableAttempt`, `DEMO_ATTEMPT_PREFIX`)
  - `apps/web/src/routes/_auth/students/$studentId.tsx`, `classes/$classId.tsx`, `grading/$attemptId.tsx`, `assignments/index.tsx`
  - `apps/web/src/components/assignments/assignment-bank-helpers.ts` (`promptMatchesQuery`, `validateAssignmentsSearch`)
  - `apps/web/src/components/layout/sidebar.tsx` (`TEACHER_NAV`, `FINANCE_NAV_KEY_MAP`, `ACTIVE_KEY_BY_PREFIX`)
  - `apps/web/src/components/layout/app-shell.tsx` (`ROUTE_CRUMBS`)
  - `apps/web/package.json` (`recharts: ^3.10.1` đã sẵn sàng)

> [!NOTE]
> Tài liệu không chứa dữ liệu cá nhân (PII) hay định danh thật. Mọi tên gọi, mã lớp/học viên/lượt làm bài (`Học viên A`, `IELTS Foundation K12`, `<studentId>`, `<classId>`, `<attemptId>`) đều là dữ liệu minh họa trung tính.

> [!IMPORTANT]
> **Ghi chú đường dẫn worktree:** Trên ổ đĩa thực tế, worktree cho nhánh `feat/question-type-accuracy-stats` nằm tại `/data/projects/teacher-os-feat-question-type-stats` (thư mục `plans/261221-question-type-accuracy-stats/` đã được tạo sẵn). Đường dẫn `/data/projects/teacher-os-feat-question-type-accuracy-stats/...` trong brief ban đầu không tồn tại trên hệ thống tệp; đặc tả này được lưu duy nhất tại `/data/projects/teacher-os-feat-question-type-stats/plans/261221-question-type-accuracy-stats/po-spec.md`.

---

## 1. Mục tiêu sản phẩm, Bối cảnh & User Stories

### 1.1. Bối cảnh & Vấn đề hiện tại
Hiện tại trên cổng Giáo viên (`apps/web`), dữ liệu kết quả làm bài trắc nghiệm/tự chấm chỉ xuất hiện dưới dạng điểm tổng từng lượt nộp lẻ (`correctCount/totalQuestions` hoặc `~Band`) ở tab `"Bài tập"` của học viên (`/students/$studentId?tab=assign`), tab `"Buổi học & luyện tập"` của lớp (`/classes/$classId`) hoặc hàng chờ chấm (`/grading`).

Cách hiển thị này gây ra 3 khoảng trống lớn khi giáo viên muốn đánh giá năng lực và can thiệp sớm:
1. **Không nhìn được bức tranh lỗi theo dạng bài:** Giáo viên phải mở từng bài làm rồi tự cộng nhẩm xem học viên đang sai nhiều ở `True / False / Not Given`, `Matching headings`, `Note completion`, `Multiple choice` hay `Classify into columns`.
2. **Không tách được lỗi kiến thức với lỗi bỏ trống/thiếu thời gian:** Hai học viên cùng đúng `20/40` nhưng một người làm hết và sai `20` câu (hổng kỹ năng đọc hiểu/bẫy dạng bài), còn người kia bỏ trống `15` câu (thiếu tốc độ/quản lý thời gian) đòi hỏi giải pháp hoàn toàn khác nhau.
3. **Không có cảnh báo sớm tập trung ở cấp lớp & trung tâm:** Giáo viên khó phát hiện ngay học viên nào đang tụt lại hoặc dạng bài nào cả lớp cùng mắc lỗi để điều chỉnh giáo án và giao bài bổ trợ kịp thời trước khi tới kỳ thi.

### 1.2. Mục tiêu sản phẩm
1. **Thống kê đúng/sai/bỏ trống trực quan theo dạng bài:** Tổng hợp mọi lượt làm bài tự chấm đã nộp (`quiz_attempt`), mặc định sắp xếp từ dạng bài **sai nhiều nhất đến ít nhất** (`incorrectCount DESC`), trình bày bằng **biểu đồ cột ngang xếp chồng (Stacked Horizontal Bar Chart)** sử dụng `recharts` (đã có sẵn trong `apps/web/package.json`) đồng bộ hoàn toàn với **bảng số liệu chi tiết**.
2. **Một kiến trúc dùng chung cho 3 điểm vào:** Tái sử dụng **1 component phân tích thống kê duy nhất** và **1 bộ API backend duy nhất** trên 3 ngữ cảnh (`/students/$studentId?tab=stats`, `/classes/$classId?tab=stats`, `/analytics`).
3. **Hỗ trợ can thiệp sớm có hành động cụ thể:**
   - Gắn mức ưu tiên (`Cần ôn ngay`, `Cần theo dõi`, `Ổn định`, `Ít dữ liệu` khi `< 5` câu).
   - Tự sinh khối **`"Nhận định nhanh & Đề xuất giải pháp sớm"`** (rule-based deterministic, phân biệt rõ lỗi trả lời sai vs lỗi bỏ trống/thiếu giờ).
   - Hiển thị danh sách **`"Học viên cần hỗ trợ sớm"`** ở cấp lớp và toàn trung tâm.
   - Cho phép **drill-down** từ từng dạng bài xuống các lượt nộp gần nhất và mở thẳng `/grading/$attemptId` (kèm đường quay lại đúng ngữ cảnh thống kê).
   - Cung cấp CTA **giao bài bổ trợ** dẫn thẳng sang `/assignments` đã lọc sẵn kỹ năng/từ khóa dạng bài.

### 1.3. Người dùng mục tiêu (Actors) theo TOS-17 (`packages/auth/src/role.ts`)

| Vai trò (`membership.role`) | Quyền xem thống kê dạng bài | Ghi chú phân quyền |
|---|---|---|
| `owner`, `admin`, `teacher` | Đầy đủ cả 3 điểm vào | Không hiển thị dữ liệu tài chính trong mô-đun này |
| `class_teacher` | Đầy đủ cả 3 điểm vào | Dữ liệu học thuật không thuộc nhóm `FINANCE_NAV_KEY_MAP`; không lộ doanh thu/công nợ |
| `ta` (Trợ giảng) | Chỉ xem cả 3 điểm vào | Được mở drill-down `/grading/$attemptId` để rà bài (`canReviewGrade`); khi bấm CTA sang `/assignments` vẫn bị ràng buộc bởi `canPublishGrade` hiện hành |
| `student` / chưa đăng nhập | Bị chặn (`401`/`403`) | Cổng giáo viên không cho phép học viên truy cập |

### 1.4. User Stories

- **US-01 (Cá nhân học viên):** Là giáo viên, tôi muốn mở tab `"Thống kê dạng bài"` trong hồ sơ học viên (`/students/$studentId?tab=stats`) để nhìn tổng quan trình độ hiện tại (KPI tỉ lệ đúng, tổng câu đã làm, số lượt nộp, dạng bài yếu nhất) và biểu đồ đúng/sai/bỏ trống của riêng học viên đó.
- **US-02 (Sắp xếp phát hiện lỗ hổng):** Là giáo viên, tôi muốn bảng và biểu đồ mặc định sắp xếp từ dạng bài có **tổng câu chưa đúng cao nhất đến thấp nhất** (`incorrectCount DESC`), và có thể chuyển sang sắp xếp theo **tỉ lệ sai cao nhất** (`errorRate DESC`) để không bỏ sót dạng bài ít câu nhưng sai nặng.
- **US-03 (Chẩn đoán & hành động sớm):** Là giáo viên, tôi muốn đọc khối **`"Nhận định nhanh & Đề xuất giải pháp sớm"`** để biết ngay lỗi đến từ sai đáp án (hổng kiến thức/bẫy dạng bài) hay bỏ trống (thiếu giờ/tốc độ), rồi bấm CTA **`"Giao bài bổ trợ"`** sang `/assignments` với bộ lọc phù hợp.
- **US-04 (Drill-down bài làm thật):** Là giáo viên, tôi muốn bấm mở rộng một dạng bài đang sai nhiều để xem các lượt nộp gần nhất chứa dạng bài đó, mở thẳng trang xem bài `/grading/$attemptId` để rà lỗi thực tế, và quay lại đúng trang/tab thống kê ban đầu.
- **US-05 (Cấp lớp học):** Là giáo viên đứng lớp, tôi muốn mở tab `"Thống kê dạng bài"` tại `/classes/$classId?tab=stats` để biết cả lớp đang sai dạng bài nào nhiều nhất, xem danh sách **`"Học viên cần hỗ trợ sớm"`** và lọc nhanh xuống từng học viên ngay trong lớp.
- **US-06 (Toàn trung tâm):** Là chủ trung tâm/quản trị viên/giáo viên, tôi muốn mở mục **`"Thống kê"`** (`/analytics`) trong nhóm **`IELTS`** trên Sidebar để xem toàn cảnh chất lượng học thuật toàn trung tâm, lọc chéo theo Lớp, Học viên, Kỹ năng, Nguồn bài và Khoảng thời gian.
- **US-07 (An toàn & phân quyền):** Là quản trị trung tâm, tôi muốn mọi truy vấn thống kê đều cô lập nghiêm ngặt theo tổ chức (`orgId`, `cross-org 404`) và tuân thủ đúng vai trò TOS-17 (`owner`, `admin`, `teacher`, `class_teacher`, `ta`).

---

## 2. Phạm vi 3 điểm vào & Sự khác biệt giữa 3 ngữ cảnh

Cả 3 điểm vào dùng chung **1 component giao diện thống kê** (nhận ngữ cảnh `scope: "student" | "class" | "org"`) và **1 bộ API phân tích thống kê** ở server để bảo đảm công thức tính, chuẩn hóa dạng bài, ngưỡng cảnh báo và thứ tự sắp xếp hoàn toàn nhất quán.

### 2.1. Chi tiết từng điểm vào

1. **`/students/$studentId?tab=stats` — Phân tích sâu 1 học viên**
   - Vị trí: Tab **`"Thống kê dạng bài"`** trong `apps/web/src/routes/_auth/students/$studentId.tsx`.
   - Mở rộng `StudentDetailTab` thành `"profile" | "history" | "tuition" | "assign" | "stats"`, đặt tab `"stats"` ngay sau tab `"assign"` (`"Bài tập"`).
   - Cập nhật `validateStudentDetailSearch` chấp nhận `tab: "stats"` và giữ tương thích ngược với 4 tab cũ.
   - Tập trung hoàn toàn vào **1 học viên**: không hiển thị bộ lọc Lớp/Học viên và không hiển thị khối `"Học viên cần hỗ trợ sớm"`.

2. **`/classes/$classId?tab=stats` — Tổng quan lỗi sai cả lớp & lọc nhanh học viên**
   - Vị trí: Tab **`"Thống kê dạng bài"`** trong `apps/web/src/routes/_auth/classes/$classId.tsx`.
   - Thêm `"stats"` vào `CLASS_DETAIL_TABS` ngay sau `"roster"` (`"Học viên"`), cập nhật `validateClassDetailSearch` hỗ trợ `tab=stats` và tham số tùy chọn `studentId` để deep-link/lọc nhanh học viên trong lớp.
   - Giữ nguyên toàn bộ giá trị tab legacy (`sessions`, `assignments`, `study-pack`).
   - Tập trung vào **học viên đang học (`enrollment.status = 'active'`)** của lớp: hiển thị thêm bộ lọc nhanh học viên trong lớp (chỉ liệt kê học viên `active`), danh sách **`"Học viên cần hỗ trợ sớm"`** (khi đang xem cả lớp, tự ẩn khi đã lọc xuống 1 học viên), và cột tên học viên trong drill-down bài làm.

3. **`/analytics` — Tổng quan toàn trung tâm**
   - Vị trí: Route mới `/_auth/analytics`, bổ sung mục **`"Thống kê"`** vào nhóm **`IELTS`** trong `TEACHER_NAV` tại `apps/web/src/components/layout/sidebar.tsx`:
     - `{ key: "analytics", label: "Thống kê", icon: BarChart3, href: "/analytics" }` (đặt sau `"vocab"` hoặc nhóm `IELTS` theo thứ tự trực quan; không thêm vào `FINANCE_NAV_KEY_MAP`).
     - Cập nhật `ACTIVE_KEY_BY_PREFIX["/analytics"] = "analytics"` trong `sidebar.tsx` và `ROUTE_CRUMBS["/_auth/analytics"] = ["Thống kê"]` trong `apps/web/src/components/layout/app-shell.tsx`.
     - Hiển thị cho mọi vai trò nhân sự trong org (`owner`, `admin`, `teacher`, `class_teacher`, `ta`).
   - Lưu ý: Mục `"Báo cáo"` (`/reports`, nhóm `Kinh doanh`) vẫn giữ nguyên trạng thái gắn cờ `PARENT_REPORTS_ENABLED` và **không** bị ảnh hưởng.
   - Cho phép lọc đa chiều toàn bộ tổ chức theo `classId`, `studentId`, `skill`, `mode`, `period`, `sortBy`.

### 2.2. Ma trận so sánh 3 ngữ cảnh

| Tiêu chí | `/students/$studentId?tab=stats` | `/classes/$classId?tab=stats` | `/analytics` |
|---|---|---|---|
| **Vai trò ngữ cảnh** | Cá nhân 1 học viên | Cấp 1 lớp học | Toàn trung tâm (`orgId`) |
| **Điều hướng / Tab** | Tab `"Thống kê dạng bài"` (sau `"Bài tập"`) | Tab `"Thống kê dạng bài"` (sau `"Học viên"`) | Sidebar nhóm `IELTS` → `"Thống kê"` |
| **Phạm vi `quiz_attempt`** | Mọi lượt nộp (`assignment` gồm bài lớp + Self Study Plan, và `practice`) của `studentId` | Chỉ học viên có `enrollment.status = 'active'` trong lớp:<br>• `assignment`: chỉ `class_assignment.class_id = classId`<br>• `practice`: bài tự luyện của học viên `active` thuộc lớp | Mọi lượt nộp của học viên thật trong `orgId`. Nếu lọc `classId`: áp dụng đúng phạm vi lớp; nếu không lọc `classId`: **mỗi lượt nộp chỉ tính đúng 1 lần** dù học viên học nhiều lớp |
| **Bộ lọc hiển thị** | `period`, `skill`, `mode`, `sortBy` | `period`, `skill`, `mode`, `studentId` (chỉ HV `active` trong lớp), `sortBy` | `period`, `classId`, `studentId` (thu hẹp theo `classId` nếu có), `skill`, `mode`, `sortBy` |
| **KPI tổng quan** | Tỉ lệ đúng %, Tổng câu đã làm (Đúng/Sai/Bỏ trống), Số bài đã nộp, Dạng bài sai nhiều nhất | Tỉ lệ đúng %, Tổng câu cả lớp, Số bài đã nộp, Số học viên cần hỗ trợ sớm (khi xem cả lớp) | Tỉ lệ đúng %, Tổng câu toàn trung tâm, Số bài đã nộp, Số học viên cần hỗ trợ sớm (khi chưa lọc 1 HV) |
| **Biểu đồ & Bảng dạng bài** | Có (dùng chung) | Có (dùng chung) | Có (dùng chung) |
| **Nhận định nhanh & Đề xuất sớm** | Có (giọng điệu hỗ trợ cá nhân hóa cho học viên đó) | Có (giọng điệu định hướng chữa bài & giáo án lớp) | Có (giọng điệu phát hiện điểm nghẽn toàn trung tâm) |
| **Khối `"Học viên cần hỗ trợ sớm"`** | Không hiển thị | **Hiển thị** khi `studentId` chưa chọn; ẩn khi đang lọc 1 học viên | **Hiển thị** khi `studentId` chưa chọn; ẩn khi đang lọc 1 học viên |
| **Cột tên học viên trong drill-down** | Không (đã ở trong trang HV) | Có | Có (kèm tên lớp nếu là `assignment`, hoặc nhãn `"Tự luyện"` nếu là `practice`) |
| **Giá trị `from` sang `/grading/$attemptId`** | `from=student-stats` | `from=class-stats` (kèm ngữ cảnh quay lại `classId`) | `from=analytics` |
| **CTA `"Giao bài bổ trợ"`** | `/assignments` (kèm `skill` & `q` phù hợp) | `/assignments` (kèm `skill` & `q` phù hợp) | `/assignments` (kèm `skill` & `q` phù hợp) |

---

## 3. Quy tắc Dữ liệu Nghiệp vụ (Business Rules)

| Mã Rule | Tên quy tắc | Mức độ |
|---|---|---|
| `BR-01` | Nguồn bản ghi `quiz_attempt` hợp lệ | Bắt buộc |
| `BR-02` | Kỹ năng áp dụng, `classify`, bài gộp hybrid `#574` và ngoại lệ loại trừ | Bắt buộc |
| `BR-03` | Chấm lại bất biến & công thức 6 chỉ số cốt lõi | Bắt buộc |
| `BR-04` | Suy luận dạng câu hỏi, chuẩn hóa alias và fallback `"Dạng khác"` | Bắt buộc |
| `BR-05` | Xử lý đề/prompt đã xóa hoặc thiếu metadata | Bắt buộc |
| `BR-06` | Múi giờ Việt Nam (UTC+7) và trần quét `500` lượt nộp | Bắt buộc |

### `BR-01`: Nguồn bản ghi `quiz_attempt`
- Chỉ đọc bản ghi từ bảng `quiz_attempt` thỏa mãn đồng thời:
  - `quiz_attempt.org_id = ctx.orgId` (cô lập tổ chức tuyệt đối).
  - `quiz_attempt.status = 'submitted'` và `quiz_attempt.submitted_at IS NOT NULL`.
  - `quiz_attempt.mode IN ('assignment', 'practice')`:
    - `mode = 'assignment'`: bao gồm **cả** bài giao lớp thường (`class_study_pack_id IS NULL`) **lẫn** bài thuộc `Self Study Plan` (`class_study_pack_id IS NOT NULL`).
    - `mode = 'practice'`: bao gồm lượt tự luyện từ thư viện `assignment_test`.
- **Loại trừ tuyệt đối:**
  - Mọi lượt đang làm dở (`status = 'in_progress'`).
  - Mọi tài khoản/bài nộp demo (`student_id LIKE 'demo-student:%'` hoặc `quiz_attempt.id LIKE 'demo-attempt:%'`).
  - Ở phạm vi lớp (`classId`): bỏ qua học viên có `enrollment.status IN ('invited', 'removed')`; chỉ giữ học viên có `enrollment.status = 'active'`.

### `BR-02`: Kỹ năng áp dụng & quy tắc bao gồm / loại trừ
- **Bao gồm:**
  - 4 kỹ năng tự chấm thuộc `AUTO_GRADABLE_SKILLS` (`packages/api/src/lib/ielts-band.ts`): `reading`, `listening`, `grammar`, `vocabulary`.
  - Dạng câu hỏi kéo-thả phân loại cột **`classify`** (`CLASSIFY_TYPE` trong `packages/api/src/lib/classify.ts`) trên mọi kỹ năng tự chấm có chứa câu này.
  - **Phần câu hỏi tự chấm** (`questions_snapshot` + `answers`) của **bài gộp hybrid `#574`** (`assignment_prompt.writing_part IS NOT NULL` đi kèm kỹ năng gốc là `reading`, `listening`, `grammar`, hoặc `vocabulary`), tính vào đúng kỹ năng gốc đó. Bỏ qua hoàn toàn phần bài viết `essay` và điểm chấm tay `grade_scores` của bài gộp.
- **Loại trừ:**
  - **`shadowing`:** Kiểm tra snapshot-first bằng `isShadowingQuiz(questions, promptType)` (`packages/api/src/lib/shadowing.ts`) — nếu toàn bộ đề là shadowing thì loại bỏ cả lượt nộp; nếu đề trộn có lẫn câu lẻ `effectiveType === 'shadowing'` thì bỏ qua riêng các câu đó khỏi mẫu số thống kê.
  - Bài tự luận thuần: `writing` và `speaking`.
  - Lượt nộp có `questions_snapshot` rỗng (`""`, `"[]"`) hoặc JSON không hợp lệ / `0` câu hợp lệ sau khi lọc `shadowing`.
  - Không gộp dữ liệu từ `vocab_review_log` (ôn thẻ SRS) và `placement_submission` (bài test đầu vào).

### `BR-03`: Chấm lại bất biến & Định nghĩa chính xác 6 chỉ số
- Nguồn chấm điểm duy nhất: chạy hàm thuần `gradeQuiz(questions, answers, { promptType })` (`packages/api/src/lib/grade-quiz.ts`) trên bản chụp đóng băng `(quiz_attempt.questions_snapshot, quiz_attempt.answers)` — **không** đọc đáp án live từ `assignment_prompt`.
  - Với `mode = 'assignment'`: truyền `promptType = assignmentPrompt.type` (hoặc `undefined` nếu thiếu metadata).
  - Với `mode = 'practice'`: truyền `promptType = undefined` (khớp logic `buildQuizReviewEvaluation` trong `apps/server/src/lib/quiz-review.ts` vì đề practice nhiều part không dùng 1 `promptType` chung).
  - Cách này bảo toàn chính xác kết quả cho cả câu đơn, nhóm không thứ tự `answerSet`, và cụm `mcq_many` (Kuhn maximum bipartite matching).
- **Định nghĩa 6 chỉ số cốt lõi (tính cho từng dạng bài, từng học viên và tổng quan KPI):**

| Tên hiển thị | Field chuẩn | Công thức / Định nghĩa |
|---|---|---|
| **Đúng** | `correctCount` | Số câu có `verdict === "correct"` |
| **Sai** | `wrongCount` | Số câu có `verdict === "wrong"` (học viên đã nhập/chọn đáp án nhưng không khớp đáp án chấp nhận) |
| **Bỏ trống** | `skippedCount` | Số câu có `verdict === "skipped"` (không có giá trị hoặc chỉ toàn khoảng trắng) |
| **Tổng câu** | `totalQuestions` | `correctCount + wrongCount + skippedCount` |
| **Tổng chưa đúng (Sai + Bỏ trống)** | `incorrectCount` | `wrongCount + skippedCount` *(luôn bằng `totalQuestions - correctCount`)* |
| **Tỉ lệ đúng %** | `accuracyRate` | `totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 1000) / 10 : null` *(1 chữ số thập phân)* |
| **Tỉ lệ sai %** *(Tỉ lệ chưa đúng %)* | `errorRate` | `totalQuestions > 0 ? Math.round((100 - accuracyRate) * 10) / 10 : null` *(bảo toàn bất biến `accuracyRate + errorRate === 100.0` khi `totalQuestions > 0`)* |

- **Chỉ số phụ chẩn đoán nguyên nhân lỗi (phục vụ Phần 5):**
  - `skippedShare = incorrectCount > 0 ? skippedCount / incorrectCount : 0`
  - `wrongShare = incorrectCount > 0 ? wrongCount / incorrectCount : 0`
  - Ghi chú ngữ nghĩa: `Tỉ lệ sai %` trên UI luôn có chú thích/tooltip rõ là **tỉ lệ chưa đúng (`(Sai + Bỏ trống) / Tổng câu`)** để tránh hiểu nhầm rằng bỏ trống không bị tính vào tỉ lệ sai.

### `BR-04`: Suy luận type từng câu, chuẩn hóa alias & fallback `Dạng khác`
1. **Suy luận `rawType` từng câu (đồng nhất với `buildQuizReviewEvaluation`):**
   - `mode = 'assignment'`: dùng `inferQuestionTypes(questions, promptType)` (`packages/api/src/lib/infer-question-types.ts`) để nhận diện đúng cụm câu `tfng` / `ynng` ẩn trong editor cloze (`sent`, `note`, `summary`, `flowchart`, `form`, `notes`, `sent4`, `flow`).
   - `mode = 'practice'`: dùng `inferQuestionTypes(questions, "")` (ưu tiên `question.type` đóng băng trong snapshot; câu không có `type` trả về `""` để không bị gán nhầm part khác).
2. **Chuẩn hóa chuỗi & gộp nhóm alias:**
   - Chuẩn hóa `trimmed = rawType.trim().toLowerCase()`.
   - Áp dụng nhóm alias thống nhất cho **cả 4 kỹ năng tự chấm** (kế thừa `AUTO_SKILL_TYPE_ALIAS_GROUPS` trong `packages/api/src/lib/practice-type-catalog.ts`):

| `canonicalType` | Các `rawType` được gộp | Nhãn hiển thị (`QUIZ_TYPE_DISPLAY`) |
|---|---|---|
| `mcq` | `mcq`, `mcq1`, `mcq3` | `Multiple choice (One answer)` |
| `notes` | `notes`, `note` | `Note completion` |
| `sent` | `sent`, `sent4` | `Sentence completion` |
| `flow` | `flow`, `flowchart` | `Flow-chart completion` |
| `matching` | `matching`, `match2`, `match` | `Matching` |

3. **Các `canonicalType` chuẩn giữ nguyên từ `QUIZ_TYPE_DISPLAY`:**
   - `tfng` (`True / False / Not Given`)
   - `ynng` (`Yes / No / Not Given`)
   - `mcq_many` (`Multiple choice (Multiple answers)`)
   - `headings` (`Matching headings`)
   - `info` (`Matching information`)
   - `features` (`Matching features`)
   - `match_names` (`Matching names`)
   - `sentend` (`Matching sentence endings`)
   - `summary` (`Summary completion`)
   - `tablecomp` (`Table completion`)
   - `form` (`Form completion`)
   - `shortans` (`Short-answer questions`)
   - `fill_blank` (`Fill in the blank`)
   - `diagram` (`Map / Diagram labelling`)
   - `map` (`Map labelling` — không xung đột với `map` của Writing Task 1 vì kỹ năng Writing đã bị loại trừ tại `BR-02`)
   - `gap` (`Gap-fill`)
   - `transform` (`Sentence transformation`)
   - `classify` (`Classify into columns`)
4. **Fallback `"Dạng khác"`:**
   - Mọi câu có `trimmed === ""` hoặc không nằm trong `QUIZ_TYPE_DISPLAY` (trừ `shadowing` đã bị loại ở `BR-02`) được gom vào nhóm `canonicalType = "other"` với nhãn hiển thị **`"Dạng khác"`**.
   - **Bất biến:** Không bao giờ làm rơi câu hỏi khỏi tổng thống kê và không hiển thị mã kỹ thuật thô (kiểu `legacy_xyz`) ra giao diện giáo viên.

### `BR-05`: Xử lý đề / prompt đã xóa
- **`mode = 'practice'` có `testId IS NULL` (FK `ON DELETE SET NULL` khi giáo viên xóa đề trong `assignment_test`):**
  - Nếu `questions_snapshot` rỗng / JSON lỗi / toàn `shadowing` → bỏ qua.
  - Nếu có câu tự chấm hợp lệ:
    - Khi bộ lọc `skill = 'all'`: vẫn tính điểm Đúng/Sai/Bỏ trống của từng câu vào dạng bài tương ứng (`question.type` không rõ → `"other"` / `"Dạng khác"`). Trong drill-down hiển thị tên bài **`"Đề đã xóa"`** và **vô hiệu hóa liên kết** sang `/grading/$attemptId` (vì `loadAutoGradableAttempt` trả `400` khi không tìm thấy `assignmentTest`).
    - Khi lọc một `skill` cụ thể (`reading`, `listening`, `grammar`, `vocabulary`): loại trừ bản ghi này do không còn xác định được kỹ năng gốc từ `assignment_test`.
- **`mode = 'assignment'`:** Bình thường `ON DELETE CASCADE` đã xóa `quiz_attempt` khi xóa prompt/bài giao. Trường hợp phòng thủ metadata `prompt.type` rỗng hoặc thiếu vẫn fallback theo `question.type` rồi `"other"` (`"Dạng khác"`), không gây lỗi `500`.

### `BR-06`: Múi giờ Việt Nam (UTC+7) & Trần quét `500` lượt nộp
- Mốc thời gian lọc `period` tính theo múi giờ **`Asia/Ho_Chi_Minh` (UTC+7)** dùng helper `vietnamTodayISO` / `addDaysISO` (`packages/api/src/vietnam-date.ts`), không dùng UTC slice để tránh lệch ngày trong khung `00:00–06:59` giờ Việt Nam.
- Áp dụng **trần quét an toàn `SCAN_LIMIT = 500`** lượt nộp khớp điều kiện mới nhất (`ORDER BY submitted_at DESC, id DESC`, kiểm tra bằng `LIMIT 501`):
  - Khi số lượt khớp `<= 500`: `truncated = false`.
  - Khi số lượt khớp `> 500`: chỉ tổng hợp `500` lượt mới nhất, trả `truncated = true`, `scanLimit = 500`, `scannedAttempts = 500` và hiển thị banner cảnh báo minh bạch trên UI (khuyến nghị thu hẹp bộ lọc Lớp/Kỹ năng/Khoảng thời gian).

---

## 4. Quy tắc Sắp xếp & Bộ lọc

### 4.1. Quy tắc sắp xếp (`sortBy`)
Thứ tự sắp xếp áp dụng đồng bộ cho cả **Biểu đồ** (dạng trên cùng là dạng ưu tiên cao nhất) lẫn **Bảng chi tiết**:

| Giá trị `sortBy` | Nhãn UI | Chuỗi tiêu chí sắp xếp |
|---|---|---|
| `incorrect_desc` *(mặc định)* | `Sai nhiều nhất` | `incorrectCount DESC` → `errorRate DESC` → `totalQuestions DESC` → `label ASC` (`localeCompare("en", { sensitivity: "base" })`) |
| `error_rate_desc` | `Tỉ lệ sai cao nhất` | `errorRate DESC` → `incorrectCount DESC` → `totalQuestions DESC` → `label ASC` |

- Các dòng có `totalQuestions < 5` **vẫn giữ trong danh sách** theo đúng khóa sắp xếp (không ẩn dữ liệu của giáo viên) nhưng gắn rõ badge **`"Ít dữ liệu"`** để tránh ngộ nhận mẫu nhỏ (ví dụ sai `1/1 = 100%`).

### 4.2. Danh sách bộ lọc

| Tham số | Giá trị hợp lệ | Mặc định | Quy tắc chi tiết |
|---|---|---|---|
| `period` | `7d` \| `30d` \| `90d` \| `all` | `30d` | Tính theo ngày Việt Nam (UTC+7), bao gồm hôm nay (`todayVN = vietnamTodayISO()`):<br>• `7d`: `[addDaysISO(todayVN, -6) 00:00+07:00, addDaysISO(todayVN, 1) 00:00+07:00)`<br>• `30d`: `[addDaysISO(todayVN, -29) 00:00+07:00, ...)`<br>• `90d`: `[addDaysISO(todayVN, -89) 00:00+07:00, ...)`<br>• `all`: không giới hạn `submitted_at` |
| `skill` | `all` \| `reading` \| `listening` \| `grammar` \| `vocabulary` | `all` | Khi `skill = 'all'`, mỗi dòng thống kê hiển thị kèm tag kỹ năng hoặc nhóm theo cặp `(canonicalType, skill)` nếu trùng dạng bài giữa nhiều kỹ năng; khi chọn 1 kỹ năng cụ thể, chỉ lấy các lượt nộp thuộc kỹ năng đó |
| `mode` | `all` \| `assignment` \| `practice` | `all` | • `all`: gộp bài giao lớp (gồm `Self Study Plan`) + tự luyện<br>• `assignment`: chỉ bài giao lớp (gồm `Self Study Plan`)<br>• `practice`: chỉ lượt tự luyện |
| `classId` | `""` (tất cả) \| `<classId>` | `""` *(trừ `/classes/$classId?tab=stats` khóa cứng)* | Chỉ hiển thị ở `/analytics`. Khi đổi `classId`, danh sách học viên thu hẹp theo `enrollment.status = 'active'` của lớp mới; nếu `studentId` hiện tại không thuộc lớp mới thì **tự reset `studentId` về `""`** |
| `studentId` | `""` (tất cả) \| `<studentId>` | `""` *(trừ `/students/$studentId?tab=stats` khóa cứng)* | Hiển thị ở `/classes/$classId?tab=stats` và `/analytics`. Ở `/classes/$classId?tab=stats` chỉ liệt kê học viên `active` của lớp |
| `sortBy` | `incorrect_desc` \| `error_rate_desc` | `incorrect_desc` | Đồng bộ tức thì giữa Biểu đồ và Bảng chi tiết |

- **Đồng bộ URL & Đặt lại bộ lọc:** Toàn bộ bộ lọc đồng bộ vào URL search params (giá trị mặc định có thể lược gọn khỏi URL) để giáo viên reload hoặc chia sẻ link cho đồng nghiệp giữ nguyên góc nhìn. Có nút **`"Đặt lại bộ lọc"`** khi có bất kỳ bộ lọc nào khác mặc định.
- **Định danh dòng thống kê khi `skill = 'all'`:** Một số dạng bài xuất hiện ở nhiều kỹ năng (ví dụ `mcq`, `classify`, `notes`, `matching`). Trong phạm vi `skill = 'all'`, thống kê gộp theo **`canonicalType`** và trả kèm danh sách `skills: AutoGradableSkill[]` để hiển thị tag kỹ năng (nhằm giữ biểu đồ cô đọng, đúng yêu cầu nhìn dạng bài sai nhiều nhất toàn cục); khi giáo viên lọc `skill = 'reading'` (hoặc kỹ năng khác), mọi số liệu tách riêng chính xác cho kỹ năng đó.

---

## 5. Ngưỡng Can thiệp sớm, Nhận định nhanh, Học viên cần hỗ trợ sớm, Drill-down & CTA

### 5.1. Ngưỡng phân loại mức ưu tiên cho từng dạng bài (`priority`)

| Mức ưu tiên (`priority`) | Nhãn UI | Điều kiện định lượng | Ngữ nghĩa sư phạm |
|---|---|---|---|
| `insufficient_data` | `Ít dữ liệu` | `totalQuestions < 5` | Mẫu quá nhỏ, chưa đủ tin cậy để kết luận hổng kiến thức |
| `urgent` | `Cần ôn ngay` | `totalQuestions >= 5` VÀ (`errorRate >= 40` HOẶC (`errorRate >= 30` VÀ `incorrectCount >= 10`)) | Sai cao hoặc sai nhiều câu lặp lại — ưu tiên can thiệp đầu tiên |
| `watch` | `Cần theo dõi` | `totalQuestions >= 5`, không thuộc `urgent`, VÀ `errorRate >= 20` | Chưa đến mức báo động nhưng cần giao thêm bài kiểm chứng |
| `stable` | `Ổn định` | `totalQuestions >= 5` VÀ `errorRate < 20` | Độ chính xác tốt, duy trì nhịp luyện hiện tại |

**Điểm biên minh họa:**
- `4/4` sai (`totalQuestions = 4`, `errorRate = 100%`) → `Ít dữ liệu`.
- `5` câu, sai `2` (`errorRate = 40.0%`) → `Cần ôn ngay`.
- `30` câu, sai `9` (`errorRate = 30.0%`, `incorrectCount = 9`) → `Cần theo dõi`.
- `30` câu, sai `10` (`errorRate = 33.3%`, `incorrectCount = 10`) → `Cần ôn ngay`.
- `10` câu, sai `2` (`errorRate = 20.0%`) → `Cần theo dõi`.
- `10` câu, sai `1` (`errorRate = 10.0%`) → `Ổn định`.

### 5.2. Khối `"Nhận định nhanh & Đề xuất giải pháp sớm"`
Khối này được sinh hoàn toàn bằng **quy tắc tất định (deterministic rule-based)** — không gọi AI, phản hồi tức thì và nhất quán giữa backend/frontend.

- **Chọn dạng bài trọng tâm:** Lấy tối đa **3 dạng bài** ưu tiên nhóm `totalQuestions >= 5` ở mức `urgent` rồi `watch`, theo đúng thứ tự `incorrectCount DESC → errorRate DESC → totalQuestions DESC → label ASC`.
- **Phân loại nguyên nhân lỗi (áp dụng khi `incorrectCount > 0`):**

| Mẫu hình (`pattern`) | Điều kiện | Chẩn đoán chính | Hướng giải pháp sớm gợi ý |
|---|---|---|---|
| `skip_dominant` | `skippedShare >= 0.5` *(≥ 50% câu chưa đúng là bỏ trống)* | **Lỗi bỏ trống / thiếu thời gian** | Nhấn mạnh chiến thuật quản lý thời gian (pacing), đánh dấu câu kẹt để quay lại sau, tập thói quen đoán có cơ sở thay vì bỏ trống đáp án |
| `mixed` | `0.25 <= skippedShare < 0.5` *(25%–<50% bỏ trống)* | **Vừa hổng dạng bài vừa thiếu tốc độ** | Chữa mẫu 3–5 câu điển hình để nắm lại phương pháp, sau đó giao bộ bài ngắn bấm giờ để tăng tốc độ xử lý |
| `wrong_dominant` | `skippedShare < 0.25` *(< 25% bỏ trống)* | **Lỗi trả lời sai / vướng bẫy dạng bài** | Mở bài làm sai gần nhất để phân tích lỗi sai cụ thể, rà soát bẫy đặc thù của nhóm dạng bài và giao bài bổ trợ đúng dạng |

- **Gợi ý bẫy đặc thù cho nhánh `wrong_dominant` / `mixed`:**
  - `tfng` / `ynng`: phân biệt thông tin `False`/`No` (mâu thuẫn) với `Not Given` (không được đề cập), bám paraphrase.
  - Completion & Gap-fill (`notes`, `sent`, `summary`, `tablecomp`, `form`, `flow`, `shortans`, `fill_blank`, `gap`): rà giới hạn số từ, dạng từ loại (word form), chính tả và số ít/số nhiều.
  - Matching & Headings (`headings`, `info`, `features`, `match_names`, `sentend`, `matching`): luyện đọc ý chính (skimming), đối chiếu từ khóa đồng nghĩa/paraphrase thay vì bắt chữ giống nhau.
  - `mcq` / `mcq_many`: loại trừ đáp án nhiễu (distractors), chú ý từ chỉ mức độ/phủ định.
  - `classify`: rà tiêu chí phân biệt giữa các cột phân loại và đọc/nghe kỹ lại từ khóa dễ nhầm.
  - `transform`: kiểm tra cấu trúc ngữ pháp đích, thì động từ và từ bắt buộc giữ nguyên.
  - Nhóm còn lại / `other`: rà trực tiếp các câu sai gần nhất trong danh sách drill-down.

- **3 kịch bản đầu ra của khối nhận định:**
  1. **Có dạng bài `urgent` hoặc `watch`:** Hiện 1 câu tóm tắt điểm nóng (tổng câu, tỉ lệ đúng hiện tại, số dạng cần ưu tiên) + tối đa **3 thẻ đề xuất** kèm số liệu (`Sai X · Bỏ trống Y / Tổng Z`), tag nguyên nhân và nút **`"Giao bài bổ trợ"`**.
  2. **Mọi dạng bài `>= 5` câu đều `Ổn định` (bao gồm đúng 100%):** Hiện nhận định tích cực (chưa ghi nhận dạng bài vượt ngưỡng cảnh báo trong khoảng thời gian đã chọn; có thể nâng độ khó hoặc theo dõi kỳ kế tiếp).
  3. **Toàn bộ dạng bài đều `< 5` câu (`Ít dữ liệu`):** Hiện lưu ý mẫu còn nhỏ, chưa đủ dữ liệu để kết luận điểm yếu — gợi ý giao thêm bài luyện để tích lũy tối thiểu `5` câu mỗi dạng.

### 5.3. Danh sách `"Học viên cần hỗ trợ sớm"`
- **Phạm vi hiển thị:** Hiện trên **`/classes/$classId?tab=stats`** và **`/analytics`** khi **chưa lọc xuống 1 học viên** (`studentId` rỗng). Ẩn trên `/students/$studentId?tab=stats` và ẩn khi giáo viên đã lọc 1 học viên cụ thể.
- **Điều kiện đưa học viên vào danh sách:** Học viên trong phạm vi hiện tại (ở lớp: chỉ `enrollment.status = 'active'`; ở trung tâm: mọi học viên không phải `demo-student:%`) thỏa mãn **đồng thời**:
  - `studentTotalQuestions >= 5`
  - VÀ (`studentErrorRate >= 35` **HOẶC** có ít nhất **1 dạng bài** đạt mức `urgent`).
- **Mức độ cảnh báo học viên & thứ tự sắp xếp:**
  - `urgent` (nguy cơ cao): `studentErrorRate >= 40` HOẶC (thỏa cả `studentErrorRate >= 35` và có ≥ 1 dạng bài `urgent`).
  - `watch` (cần theo dõi sớm): các học viên còn lại thỏa điều kiện vào danh sách.
  - Sắp xếp: `urgent` trước `watch` → `studentErrorRate DESC` → `studentIncorrectCount DESC` → `studentName ASC`.
- **Thông tin mỗi dòng:**
  - Họ tên học viên (ở `/analytics` hiện thêm lớp đang học `active` hoặc `"Chưa xếp lớp"` nếu chỉ có bài tự luyện).
  - Badge mức độ (`Cần hỗ trợ ngay` / `Cần theo dõi`).
  - Tỉ lệ đúng (`correct/total`, `accuracyRate%`) và số lượt nộp.
  - Dạng bài yếu nhất (ưu tiên dạng `urgent`, rồi `incorrectCount DESC`) kèm tag nguyên nhân ngắn gọn (`"Hay bỏ trống"` khi `skip_dominant`, `"Sai & bỏ trống"` khi `mixed`, `"Sai đáp án"` khi `wrong_dominant`).
  - Hành động:
    - Ở `/classes/$classId?tab=stats`: nút **`"Lọc tại đây"`** (gán `studentId` ngay trong tab lớp) và liên kết **`"Xem chi tiết"`** sang `/students/$studentId?tab=stats`.
    - Ở `/analytics`: liên kết **`"Xem chi tiết"`** sang `/students/$studentId?tab=stats` (và hỗ trợ lọc nhanh tại chỗ).
- **Trạng thái rỗng tích cực:** Khi không có học viên nào vượt ngưỡng cảnh báo (nhưng có dữ liệu), hiển thị thông điệp *"Chưa có học viên nào cần cảnh báo sớm trong phạm vi đã chọn."*

### 5.4. Biểu đồ & Bảng số liệu chi tiết
- **Biểu đồ chính:** **Stacked Horizontal Bar Chart** (`recharts`) — mỗi thanh ngang đại diện 1 dạng bài (thứ tự khớp 100% với bảng theo `sortBy`), chia 3 đoạn màu tương phản rõ (hỗ trợ cả light/dark mode và không phụ thuộc duy nhất vào màu sắc):
  1. **`Đúng`** (`correctCount`)
  2. **`Sai`** (`wrongCount`)
  3. **`Bỏ trống`** (`skippedCount`)
  - Tooltip khi hover/focus hiển thị đầy đủ: Dạng bài, Tổng câu, Đúng (`n`, `%`), Sai (`n`, `%`), Bỏ trống (`n`, `%`), Tỉ lệ chưa đúng (`%`).
  - Legend rõ ràng phía trên biểu đồ.
- **Bảng chi tiết dạng bài:**
  - Các cột: `Dạng bài` (+ tag kỹ năng khi `skill = 'all'`), `Tổng câu`, `Đúng`, `Sai`, `Bỏ trống`, `Chưa đúng`, `Tỉ lệ đúng %`, `Tỉ lệ sai %`, `Ưu tiên`, `Hành động`.
  - Hỗ trợ nhấn vào dòng hoặc nút mở rộng để xem danh sách drill-down bài làm gần nhất ngay bên dưới dòng đó.

### 5.5. Drill-down sang `/grading/$attemptId`
- Khi mở rộng 1 dòng dạng bài, hiển thị tối đa **10 lượt nộp gần nhất** có chứa dạng bài đó:
  - **Thứ tự:** ưu tiên các lượt nộp có `incorrectCount > 0` ở riêng dạng bài đang xem trước (để giáo viên bắt ngay bài sai thật), trong cùng nhóm sắp theo `submittedAt DESC, attemptId DESC`.
  - **Thông tin mỗi lượt:** Tên bài đề, Nhãn nguồn (`Tên lớp` hoặc `"Tự luyện"` / `"Self Study Plan"`), Tên học viên (ở cấp lớp và toàn trung tâm), Ngày nộp theo giờ VN (`dd/mm/yyyy`), Kết quả riêng dạng bài đó (`X đúng · Y sai · Z bỏ trống`).
- **Tương thích nút quay lại tại `/grading/$attemptId`:**
  - Mở rộng kiểu `GradingReturnSource` trong `apps/web/src/routes/_auth/grading/$attemptId.tsx` thêm `"student-stats" | "class-stats" | "analytics"` (giữ nguyên 4 giá trị cũ `grading | class | student | study-pack`).
  - Hành vi quay lại:
    - `from=student-stats` → `/students/$studentId?tab=stats` (nhãn `"← Về thống kê học viên"`).
    - `from=class-stats` → `/classes/$classId?tab=stats` (nhãn `"← Về thống kê lớp"`).
    - `from=analytics` → `/analytics` (nhãn `"← Về thống kê"`).
- **An toàn với đề đã xóa:** Lượt nộp `practice` có `testId IS NULL` hiển thị `"Đề đã xóa"` và **không gắn link** sang `/grading/$attemptId`.

### 5.6. CTA `"Giao bài bổ trợ"` sang `/assignments`
- Mỗi thẻ nhận định trọng tâm và mỗi dòng bảng dạng bài (khi phù hợp) có nút **`"Giao bài bổ trợ"`**.
- Điều hướng sang `/assignments` với query params khớp `validateAssignmentsSearch` (`apps/web/src/components/assignments/assignment-bank-helpers.ts`):
  - `skill`: gán khi đang lọc 1 kỹ năng cụ thể, hoặc khi dạng bài chỉ thuộc duy nhất 1 kỹ năng trong tập dữ liệu (`skills.length === 1`). Bỏ qua nếu không xác định được duy nhất 1 kỹ năng.
  - `q`: dùng nhãn/từ khóa dạng bài khớp `promptMatchesQuery` (ví dụ `"True / False"`, `"Matching headings"`, `"Note completion"`, `"Sentence completion"`, `"Flow-chart"`, `"Classify"`). Bỏ qua `q` khi dòng là **`"Dạng khác"` (`other`)**.
  - **Không** ép `status=ready` để giáo viên có thể chọn cả đề `ready` (chưa giao) lẫn đề `used` (đang giao lớp khác) để giao tiếp cho lớp/học viên hiện tại.
- Đối với vai trò `ta`: nút chỉ điều hướng sang kho bài tập `/assignments` để tham khảo; mọi thao tác giao bài/ghi vẫn chịu rào chắn `canPublishGrade` hiện hành của `/assignments`.

---

## 6. Bộ Acceptance Criteria (`AC-01`..`AC-18`), Bảng Edge Cases & Non-Goals

### 6.1. Acceptance Criteria (chuẩn EARS)

- **`AC-01` (3 điểm vào & điều hướng — `US-01`, `US-05`, `US-06`):** Hệ thống phải cung cấp đầy đủ 3 điểm vào dùng chung 1 component thống kê và 1 bộ API: (1) tab `"Thống kê dạng bài"` tại `/students/$studentId?tab=stats`, (2) tab `"Thống kê dạng bài"` tại `/classes/$classId?tab=stats`, và (3) route `/analytics` xuất hiện với nhãn `"Thống kê"` trong nhóm `IELTS` trên Sidebar (không nằm trong `FINANCE_NAV_KEY_MAP`), đồng thời highlight đúng trạng thái active và breadcrumb.
- **`AC-02` (Nguồn dữ liệu & lọc kỹ năng — `BR-01`, `BR-02`):** Khi tổng hợp thống kê, hệ thống phải chỉ lấy bản ghi `quiz_attempt` thuộc `ctx.orgId` có `status = 'submitted'` và `submitted_at IS NOT NULL` (gồm `mode = 'assignment'` cả bài thường lẫn `Self Study Plan`, và `mode = 'practice'`), thuộc 4 kỹ năng `reading`, `listening`, `grammar`, `vocabulary`, bao gồm dạng `classify` và phần câu hỏi tự chấm của bài gộp hybrid `#574` (tính theo kỹ năng gốc, bỏ qua phần `essay` và điểm chấm tay); đồng thời loại trừ tuyệt đối `in_progress`, `demo-student:%`, `demo-attempt:%`, bài tự luận thuần `writing`/`speaking`, và `shadowing` (cả mức toàn đề lẫn câu lẻ).
- **`AC-03` (Chấm lại bất biến & công thức 6 chỉ số — `BR-03`):** Khi chấm từng lượt nộp để tổng hợp, hệ thống phải dùng `gradeQuiz` trên `(questions_snapshot, answers)` đóng băng (hỗ trợ đúng `answerSet` và `mcq_many` qua Kuhn matching, không đọc đáp án live) và bảo đảm mọi dòng thống kê lẫn KPI đều thỏa mãn: `totalQuestions === correctCount + wrongCount + skippedCount`, `incorrectCount === wrongCount + skippedCount`, `accuracyRate = Math.round((correctCount / totalQuestions) * 1000) / 10`, `errorRate = Math.round((100 - accuracyRate) * 10) / 10`, và `accuracyRate + errorRate === 100.0` (khi `totalQuestions > 0`).
- **`AC-04` (Suy luận type, chuẩn hóa alias & fallback — `BR-04`):** Khi phân loại dạng câu hỏi, hệ thống phải dùng `inferQuestionTypes` nhất quán với `buildQuizReviewEvaluation`, gộp đủ 5 nhóm alias (`mcq`←`mcq|mcq1|mcq3`, `notes`←`notes|note`, `sent`←`sent|sent4`, `flow`←`flow|flowchart`, `matching`←`matching|match2|match`) về cùng 1 dòng với nhãn `QUIZ_TYPE_DISPLAY`, và gom mọi mã type rỗng/lạ (khác `shadowing`) vào `canonicalType = "other"` với nhãn `"Dạng khác"` mà không làm mất câu hỏi hay lộ mã thô.
- **`AC-05` (Quy tắc sắp xếp — `US-02`):** Mặc định khi mở trang thống kê, hệ thống phải sắp xếp dạng bài theo `incorrectCount DESC → errorRate DESC → totalQuestions DESC → label ASC`; khi giáo viên chuyển sang tùy chọn `"Tỉ lệ sai cao nhất"` (`error_rate_desc`), hệ thống phải sắp xếp lại theo `errorRate DESC → incorrectCount DESC → totalQuestions DESC → label ASC`.
- **`AC-06` (Biểu đồ đồng bộ bảng — `US-01`, `US-02`):** Khi có ít nhất 1 dạng bài trong kết quả, hệ thống phải hiển thị biểu đồ cột ngang xếp chồng 3 phần (`Đúng`, `Sai`, `Bỏ trống`) bằng `recharts` có legend và tooltip chi tiết, với thứ tự thanh biểu đồ khớp 100% với thứ tự dòng trong bảng chi tiết bên dưới.
- **`AC-07` (Bộ lọc đa chiều & đồng bộ URL — `US-05`, `US-06`, `BR-06`):** Khi người dùng thay đổi bất kỳ bộ lọc nào (`period`: `7d`/`30d`/`90d`/`all` tính theo giờ Việt Nam UTC+7, `skill`, `mode`: `all`/`assignment`/`practice`, `classId`, `studentId`, `sortBy`), hệ thống phải cập nhật đồng bộ URL search params và tải lại đúng dữ liệu; riêng tại `/analytics`, khi đổi `classId` sang lớp mà `studentId` hiện tại không có `enrollment.status = 'active'`, hệ thống phải tự reset `studentId` về tất cả.
- **`AC-08` (Phạm vi lớp & không đếm trùng — `US-05`, `US-06`):** Trong ngữ cảnh `/classes/$classId?tab=stats`, hệ thống phải chỉ tính học viên có `enrollment.status = 'active'` (loại `invited` và `removed`), chỉ lấy `assignment` của `classId` đó và `practice` của học viên `active` trong lớp; trong ngữ cảnh `/analytics` không lọc `classId`, mỗi bản ghi `quiz_attempt` phải chỉ được đếm đúng 1 lần dù học viên đang theo học nhiều lớp.
- **`AC-09` (Ngưỡng ưu tiên can thiệp sớm — `Mục 5.1`):** Hệ thống phải gắn đúng nhãn mức ưu tiên cho từng dạng bài: `totalQuestions < 5` → `Ít dữ liệu`; `totalQuestions >= 5` và (`errorRate >= 40` hoặc (`errorRate >= 30` và `incorrectCount >= 10`)) → `Cần ôn ngay`; `totalQuestions >= 5`, không thuộc `Cần ôn ngay`, và `errorRate >= 20` → `Cần theo dõi`; còn lại (`totalQuestions >= 5` và `errorRate < 20`) → `Ổn định`.
- **`AC-10` (Khối Nhận định nhanh & phân biệt nguyên nhân — `US-03`, `Mục 5.2`):** Hệ thống phải sinh tối đa 3 nhận định trọng tâm theo rule-based deterministic từ nhóm dạng bài `totalQuestions >= 5` mức `Cần ôn ngay`/`Cần theo dõi`, phân biệt đúng 3 mẫu hình (`skippedShare >= 0.5` → bỏ trống/thiếu giờ; `0.25 <= skippedShare < 0.5` → hỗn hợp; `skippedShare < 0.25` → trả lời sai/bẫy dạng bài); nếu toàn bộ dạng `>= 5` câu đều `Ổn định` thì hiển thị thông điệp tích cực; nếu mọi dạng đều `< 5` câu thì hiển thị lưu ý mẫu còn nhỏ.
- **`AC-11` (Danh sách `"Học viên cần hỗ trợ sớm"` — `US-05`, `US-06`, `Mục 5.3`):** Khi xem cấp lớp hoặc toàn trung tâm với `studentId` rỗng, hệ thống phải liệt kê đúng các học viên có `totalQuestions >= 5` và (`errorRate >= 35` hoặc có ≥ 1 dạng bài `Cần ôn ngay`), sắp nhóm nguy cơ cao (`errorRate >= 40` hoặc thỏa cả 2 điều kiện) lên trước rồi `errorRate DESC → incorrectCount DESC → studentName ASC`, kèm nút hành động `"Lọc tại đây"` (cấp lớp) và `"Xem chi tiết"` (sang `/students/$studentId?tab=stats`); khối này phải ẩn trên trang cá nhân hoặc khi đã lọc 1 học viên.
- **`AC-12` (Drill-down sang `/grading/$attemptId` — `US-04`, `Mục 5.5`):** Khi giáo viên mở rộng 1 dạng bài, hệ thống phải hiển thị tối đa 10 lượt nộp gần nhất chứa dạng bài đó (ưu tiên lượt có câu chưa đúng ở dạng bài đó, sau đó `submittedAt DESC`), cho phép mở `/grading/$attemptId` với tham số `from` (`student-stats` | `class-stats` | `analytics`), và tại `/grading/$attemptId` nút quay lại phải trả về đúng trang/tab thống kê nguồn mà không làm vỡ 4 giá trị `from` hiện có (`grading`, `class`, `student`, `study-pack`).
- **`AC-13` (CTA giao bài bổ trợ sang `/assignments` — `US-03`, `Mục 5.6`):** Khi bấm `"Giao bài bổ trợ"` trên thẻ nhận định hoặc dòng dạng bài, hệ thống phải điều hướng sang `/assignments` kèm query `skill` (khi xác định duy nhất 1 kỹ năng) và `q` (nhãn/từ khóa dạng bài, bỏ qua nếu là `Dạng khác`), không ép `status=ready`.
- **`AC-14` (Xử lý đề/prompt đã xóa — `BR-05`):** Nếu một lượt nộp `practice` có `testId IS NULL` (đề đã bị xóa), hệ thống không được trả lỗi `500`: khi `skill = 'all'` vẫn tổng hợp câu hợp lệ vào dạng bài (`"Đề đã xóa"`, vô hiệu hóa link drill-down sang `/grading/$attemptId`); khi lọc 1 kỹ năng cụ thể thì loại trừ bản ghi đó khỏi kết quả.
- **`AC-15` (Trần quét 500 lượt nộp — `BR-06`):** Nếu số lượt nộp khớp bộ lọc vượt quá `500`, hệ thống phải chỉ tổng hợp `500` lượt mới nhất (`submitted_at DESC, id DESC`), trả kèm `truncated: true`, `scanLimit: 500`, `scannedAttempts: 500`, và hiển thị banner cảnh báo rõ ràng trên UI nhắc giáo viên thu hẹp bộ lọc.
- **`AC-16` (Trạng thái biên hiển thị — `US-01`..`US-06`):** Trong các tình huống `0` bài nộp khớp bộ lọc, đúng `100%` (`incorrectCount = 0`), bỏ trống `100%` (`wrongCount = 0, skippedCount = totalQuestions`), hoặc tất cả dạng bài đều `< 5` câu, hệ thống không được phát sinh `NaN`, chia cho `0`, lỗi render biểu đồ hay màn hình trắng; đồng thời phải hiển thị trạng thái rỗng/thông báo rõ ràng phù hợp từng kịch bản.
- **`AC-17` (Cô lập tổ chức `cross-org 404` — `US-07`):** Khi người dùng truyền `studentId` hoặc `classId` thuộc tổ chức khác hoặc không tồn tại, API phải trả về `404` và tuyệt đối không tiết lộ thông tin tồn tại, tên hay dữ liệu của tổ chức khác.
- **`AC-18` (Phân quyền TOS-17 — `US-07`):** Khi truy cập API và 3 điểm vào UI thống kê, hệ thống phải cho phép `owner`, `admin`, `teacher`, `class_teacher`, `ta` xem dữ liệu học thuật (không chứa bất kỳ trường tài chính nào), từ chối request chưa đăng nhập (`401`) hoặc role `student` (`403`), và giữ nguyên rào chắn quyền ghi `canPublishGrade` cho `ta` tại `/assignments`.

### 6.2. Bảng Edge Cases

| # | Tình huống biên | Hành vi kỳ vọng |
|---|---|---|
| 1 | `0` bài nộp khớp bộ lọc | Hiển thị empty state rõ nghĩa (phân biệt giữa chưa có dữ liệu vs không khớp bộ lọc), có nút `"Đặt lại bộ lọc"`, KPI `—`/`0`, không render biểu đồ lỗi |
| 2 | Đúng `100%` (`0` sai, `0` bỏ trống) | `accuracyRate = 100.0%`, `errorRate = 0.0%`, thanh biểu đồ chỉ có phần `Đúng`; nếu `>= 5` câu thì mức `Ổn định`, khối nhận định hiện thông điệp tích cực, không tạo đề xuất khắc phục giả |
| 3 | Bỏ trống `100%` (`wrongCount = 0, skippedCount = totalQuestions`) | `incorrectCount = totalQuestions`, `errorRate = 100.0%`, `skippedShare = 1.0` → nếu `>= 5` câu thì mức `Cần ôn ngay` và khối nhận định bắt buộc chẩn đoán **`skip_dominant`** (lỗi bỏ trống / thiếu thời gian) |
| 4 | Câu thuộc cụm `answerSet` hoặc `mcq_many` | Chấm qua `gradeQuiz` (Kuhn bipartite matching) bảo đảm khớp đúng số câu đúng/sai/bỏ trống giống màn review học viên & `/grading/$attemptId` |
| 5 | Đề `practice` đã xóa (`testId IS NULL`) hoặc prompt thiếu `type` | Không lỗi `500`; `skill = 'all'` vẫn thống kê câu hợp lệ (type thiếu → `"Dạng khác"`), nhãn `"Đề đã xóa"`, khóa link drill-down; lọc 1 kỹ năng cụ thể thì loại trừ |
| 6 | Bài gộp hybrid `#574` (`writing_part IS NOT NULL`) | Chỉ tính phần câu hỏi tự chấm dưới kỹ năng gốc (`reading`/`listening`/`grammar`/`vocabulary`); bỏ qua `essay` và `grade_scores` |
| 7 | Đề `shadowing` thuần hoặc đề trộn có lẫn câu `shadowing` | Snapshot-first `isShadowingQuiz` loại bỏ toàn đề; nếu đề trộn thì bỏ qua riêng câu lẻ `shadowing` khỏi thống kê và mẫu số |
| 8 | Dạng bài kéo-thả `classify` (`CLASSIFY_TYPE`) | Tính đầy đủ Đúng/Sai/Bỏ trống theo `gradeQuiz`, hiển thị nhãn `"Classify into columns"`, có gợi ý bẫy riêng trong khối nhận định khi sai nhiều |
| 9 | Mẫu nhỏ `< 5` câu (ví dụ sai `1/1 = 100%`) | Vẫn hiển thị trong biểu đồ và bảng nhưng gắn badge `"Ít dữ liệu"`, **không** tự đưa vào cảnh báo `Cần ôn ngay` hay danh sách `"Học viên cần hỗ trợ sớm"`, và **không** được chọn làm thẻ nhận định chính nếu còn dạng `>= 5` câu |
| 10 | Vượt trần quét `500` lượt nộp | Cắt tại `500` lượt mới nhất (`submitted_at DESC, id DESC`), trả `truncated: true`, hiện banner cảnh báo minh bạch |
| 11 | Học viên học đồng thời nhiều lớp | Tại `/analytics` (không lọc `classId`), mọi lượt nộp `assignment`/`practice` của học viên chỉ tính **1 lần** duy nhất; khi lọc 1 `classId`, chỉ lấy bài `assignment` của lớp đó + bài `practice` của học viên |
| 12 | Học viên `removed` hoặc `invited` trong lớp | Loại khỏi tab `/classes/$classId?tab=stats`, dropdown lọc học viên của lớp và danh sách `"Học viên cần hỗ trợ sớm"` của lớp; lịch sử học tập vẫn xem được tại `/students/$studentId?tab=stats` và `/analytics` (khi lọc theo học viên thật) |
| 13 | Dữ liệu `demo-student:%`, `demo-attempt:%` hoặc `in_progress` | Bị loại tuyệt đối ở mọi ngữ cảnh và mọi API |
| 14 | Truy cập `studentId` / `classId` chéo tổ chức (`cross-org`) | API trả `404`, UI hiển thị trạng thái không tìm thấy trung tính, không lộ dữ liệu |
| 15 | Phân quyền TOS-17 (`owner`/`admin`/`teacher`/`class_teacher`/`ta`) | Cả 5 role đều xem được 3 màn thống kê học thuật; không có dữ liệu học phí/công nợ; `ta` vẫn bị chặn ghi/giao bài theo `canPublishGrade` khi chuyển sang `/assignments` |
| 16 | Đổi `classId` khi đang chọn `studentId` ở `/analytics` | Nếu học viên đó không có `enrollment.status = 'active'` ở lớp mới, `studentId` tự reset về `""` (tất cả) để tránh kết quả rỗng vô nghĩa |
| 17 | Bài nộp trong khung `00:00–06:59` giờ VN (ngày trước UTC) | Mốc `period` (`7d`/`30d`/`90d`) tính theo `Asia/Ho_Chi_Minh` (UTC+7) nên bài nộp luôn rơi vào đúng ngày lịch Việt Nam |

### 6.3. Non-Goals (Không thuộc phạm vi đợt này)
1. **Không gom luồng của plan `261213-0732-reading-listening-progress-tracker`:** Không triển khai mục tiêu `/40`, form học viên tự phân tích lỗi/sổ lỗi, bảng Paraphrase, nhận xét từng câu lỗi (`teacherComment`), hay trang `/tracker` phía cổng học viên.
2. **Không mở rộng sang chấm tự luận / nói:** Không thống kê tiêu chí Writing/Speaking thuần (`Task`, `Coherence`, `Lexical`, `Grammar`, `Fluency`, `Pronunciation`) và không thống kê `shadowing`.
3. **Không gộp Vocab SRS / Placement Test:** Không tính dữ liệu từ `vocab_review_log` hay bài kiểm tra đầu vào `placement_submission`.
4. **Không dùng AI sinh nhận định:** Khối `"Nhận định nhanh & Đề xuất giải pháp sớm"` hoàn toàn rule-based deterministic (0 chi phí token/Credit, 0 độ trễ AI).
5. **Không xuất file / báo cáo phụ huynh:** Không bao gồm export PDF/Excel/CSV hoặc tích hợp vào `/reports` (đang gắn cờ `PARENT_REPORTS_ENABLED`).
6. **Không hỗ trợ nhập kết quả ngoài hệ thống:** Chỉ dựa trên `quiz_attempt` đã nộp trên Teacher OS.
7. **Không thay đổi mô hình phân quyền lớp riêng:** Chỉ tuân thủ mô hình `orgId` + TOS-17 hiện hữu; không tự thiết kế cơ chế phân công giáo viên phụ trách từng lớp mới trong đợt này.

### 6.4. Gợi ý bàn giao Wave 1 → Architect / UX / QA
- **Architect (Khoa):** Thiết kế endpoint API phân tích thống kê dùng chung (ví dụ nhận `scope`/`classId`/`studentId`/`period`/`skill`/`mode`/`sortBy`), bảo đảm chia chunk `IN` ≤ 50 cho Cloudflare D1, tận dụng index sẵn có trên `quiz_attempt(org_id, status, mode)` / `(org_id, student_id, mode, submitted_at)` (đánh giá thêm nhu cầu index nếu cần), và định nghĩa contract Zod nghiêm ngặt trong `packages/api/src/`.
- **UX Designer (Linh):** Thiết kế layout dùng chung cho 3 ngữ cảnh với `recharts` Stacked Horizontal Bar Chart, bảng màu Đúng/Sai/Bỏ trống đạt chuẩn tương phản trên cả light/dark mode (kèm pattern/nhãn chữ cho người mù màu), responsive mobile/tablet cho bảng & drill-down, và trạng thái loading/empty/truncated banner rõ ràng.
- **Test Architect (Trang):** Xây dựng ma trận kiểm thử unit (`gradeQuiz` alias, `inferQuestionTypes`, ngưỡng ưu tiên, rule nhận định `skip_dominant`/`mixed`/`wrong_dominant`, ranh giới ngày VN), integration server (`cross-org 404`, TOS-17 5 roles, `testId IS NULL`, hybrid `#574`, `shadowing`, `classify`, cap `500`), và E2E bao phủ `AC-01`..`AC-18`.
