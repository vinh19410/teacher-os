# Chốt đối chiếu liên vai trò (Reconciliation) — Thống kê dạng bài học viên làm đúng/sai & Biểu đồ phân tích lỗi sớm

- **Feature / Nhánh:** `feat/question-type-accuracy-stats` (nền `origin/develop @ 4f03370b`)
- **Worktree cô lập:** `/data/projects/teacher-os-feat-question-type-stats`
- **Ngày chốt:** `2026-12-21`
- **Tài liệu nguồn:** [po-spec.md](./po-spec.md) (Thảo), [tech-spec.md](./tech-spec.md) (Khoa), [ux-spec.md](./ux-spec.md) (Linh)
- **Mức độ ưu tiên:** Tài liệu này là **nguồn chân lý duy nhất** cho mọi điểm giao thoa/xung đột giữa PO / Architect / UX — dùng chung cho Đợt 2A (Hải), Đợt 2B (Hải), Đợt 2C (Hải), Đợt 3 (Trang) và Đợt 4 (Đức).

---

## 10 Quyết định đối chiếu đã chốt

### 1. Khóa nhóm dạng bài (`key = "${skill}:${questionType}"`)
- **Chốt theo `tech-spec.md` (ADR-4):** Khóa nhóm là cặp **`(skill, questionType)`** (ví dụ `reading:mcq`, `listening:mcq`, `grammar:mcq`, `vocabulary:mcq` tách riêng 4 dòng, không trộn khác kỹ năng).
- **Lý do:** Biện pháp can thiệp sư phạm cho MCQ Reading khác hoàn toàn MCQ Listening/Grammar/Vocabulary, đồng thời mỗi dòng luôn có duy nhất 1 `skill` để điều hướng CTA `"Giao bài bổ trợ"` sang `/assignments?skill=...` chính xác.
- Khi `skill = "all"`, mỗi dòng trên biểu đồ và bảng hiển thị nhãn kỹ năng `item.skillLabel` (`Reading`, `Listening`, `Grammar`, `Vocabulary`).
- Bài `mode = "practice"` có `testId IS NULL` (đề đã xóa): dùng `inferSkillFromQuestionTypes(effectiveTypes)` suy luận kỹ năng đơn nghĩa. Nếu suy ra được → tổng hợp đầy đủ dưới kỹ năng đó với `title: "Đề đã xóa"`, `canOpenReview: false`; nếu mơ hồ (`null`) → bỏ qua an toàn và tăng `excludedAttempts.unresolvedDeletedTest` (không crash `500`).

### 2. Tên trường số liệu & thứ tự sắp xếp mặc định (`incorrectCount` + `incorrect_desc`)
- **Chốt theo yêu cầu gốc ("sort từ dạng sai nhiều nhất đến ít nhất") & `po-spec.md` / `ux-spec.md`:**
  - Dùng thống nhất **`incorrectCount`** (`= wrongCount + skippedCount`) trong toàn bộ contract API & UI (thay cho `errorCount` trong `tech-spec.md`).
  - `sortBy` chấp nhận đúng **2 giá trị**:
    - **`"incorrect_desc"` (mặc định)** — nhãn UI `"Sai nhiều nhất"`: `incorrectCount DESC → errorRate DESC → totalQuestions DESC → skill ASC → label ASC` (`localeCompare("en", { sensitivity: "base" })`).
    - **`"error_rate_desc"`** — nhãn UI `"Tỉ lệ sai cao nhất"`: `errorRate DESC → incorrectCount DESC → totalQuestions DESC → skill ASC → label ASC`.
  - Công thức bảo toàn bất biến:
    - `accuracyRate = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 1000) / 10 : 0`
    - `errorRate = totalQuestions > 0 ? Math.round((100 - accuracyRate) * 10) / 10 : 0` (`accuracyRate + errorRate === 100.0` khi `totalQuestions > 0`)
    - `skipRate = totalQuestions > 0 ? Math.round((skippedCount / totalQuestions) * 1000) / 10 : 0`
    - `skippedShare = incorrectCount > 0 ? Math.round((skippedCount / incorrectCount) * 1000) / 1000 : 0`
    - `errorPattern: "none" | "skip_dominant" | "mixed" | "wrong_dominant"` (`incorrectCount === 0` → `"none"`, `skippedShare >= 0.5` → `"skip_dominant"`, `skippedShare >= 0.25` → `"mixed"`, ngược lại → `"wrong_dominant"`).

### 3. Mức ưu tiên can thiệp sớm (`priority`) & KPI #3 (`topWeakness`)
- **Chốt theo `po-spec.md §5.1` & `ux-spec.md §3` (thay cho `critical`/`warning`/`good` ở `tech-spec.md`):**
  - Enum `QUESTION_TYPE_PRIORITIES = ["urgent", "watch", "stable", "insufficient_data"] as const` (field tên `priority`).
  - Quy tắc ngưỡng:
    - `insufficient_data` (`Ít dữ liệu`): `totalQuestions < 5`
    - `urgent` (`Cần ôn ngay`): `totalQuestions >= 5 && (errorRate >= 40 || (errorRate >= 30 && incorrectCount >= 10))`
    - `watch` (`Cần theo dõi`): `totalQuestions >= 5 && !urgent && errorRate >= 20`
    - `stable` (`Ổn định`): `totalQuestions >= 5 && errorRate < 20`
  - Trên `summary`: dùng `urgentTypeCount`, `watchTypeCount`, `atRiskStudentCount`, và `topWeakness`:
    - `{ key, skill, skillLabel, questionType, label, incorrectCount, wrongCount, skippedCount, totalQuestions, errorRate, priority, isReliable } | null`
    - Lấy item đầu tiên có `incorrectCount > 0` sau khi sort theo `incorrect_desc`; chỉ `null` khi `incorrectCount === 0` / không có lỗi.

### 4. Khối `"Nhận định nhanh & Gợi ý giải pháp sớm"` (`insights`)
- **Chốt theo `po-spec.md §5.2` & `ux-spec.md §5.1` (100% deterministic từ backend, không gọi AI):**
  - Shape:
    ```ts
    insights: {
      status: "action_needed" | "all_stable" | "insufficient_data",
      headline: string,
      recommendations: Array<{ // tối đa 3 mục
        key: string,
        skill: QuestionTypeStatsSkill,
        skillLabel: string,
        questionType: string,
        label: string,
        priority: "urgent" | "watch",
        errorPattern: "skip_dominant" | "mixed" | "wrong_dominant",
        diagnosisLabel: string, // "Lỗi bỏ trống / thiếu giờ" | "Sai đáp án & bỏ trống" | "Sai đáp án / vướng bẫy"
        wrongCount: number,
        skippedCount: number,
        incorrectCount: number,
        totalQuestions: number,
        errorRate: number,
        actionHint: string, // kết hợp mẫu hình lỗi + bảng gợi ý bẫy theo họ dạng bài
      }>
    }
    ```
  - Chọn tối đa **3 mục** từ các item `totalQuestions >= 5` có `priority IN ("urgent", "watch")`, sắp `urgent` trước `watch` → `incorrectCount DESC → errorRate DESC → totalQuestions DESC → skill ASC → label ASC`.
  - Khi mọi dạng `>= 5` câu đều `stable` → `status: "all_stable"`, `recommendations: []`.
  - Khi mọi dạng đều `< 5` câu (hoặc `totalQuestions === 0`) → `status: "insufficient_data"`, `recommendations: []`.
  - Giữ `summary.skillBreakdown` cho các chip đếm theo kỹ năng (`reading`, `listening`, `grammar`, `vocabulary`).

### 5. Danh sách `"Học viên cần hỗ trợ sớm"` (`atRiskStudents`)
- **Chốt theo `po-spec.md §5.3` & `ux-spec.md §5.3`:**
  - Trả khi `studentId` không được chỉ định (`org` hoặc `class`); trả `[]` và `summary.atRiskStudentCount = 0` khi đã lọc 1 học viên.
  - Điều kiện: học viên hợp lệ có `totalQuestions >= 5` VÀ (`errorRate >= 35` HOẶC có ≥ 1 dạng bài mức `urgent`).
  - Phân mức `severity`:
    - `"urgent"` (`Cần hỗ trợ ngay`): `errorRate >= 40` HOẶC (`errorRate >= 35` && có ≥ 1 dạng `urgent`).
    - `"watch"` (`Cần theo dõi`): phần còn lại.
  - Sắp xếp: `urgent` trước `watch` → `errorRate DESC → incorrectCount DESC → studentName ASC`.
  - Cắt tối đa `MAX_AT_RISK_STUDENTS = 15` (còn `summary.atRiskStudentCount` giữ tổng số HV đạt ngưỡng).
  - Mỗi entry gồm: `studentId`, `studentName`, `classNames: string[]` (tên các lớp `enrollment.status = 'active'` của HV trong org để `/analytics` hiển thị tên lớp hoặc `"Chưa xếp lớp"`), `severity`, `totalQuestions`, `correctCount`, `wrongCount`, `skippedCount`, `incorrectCount`, `accuracyRate`, `errorRate`, `attemptCount`, `lastSubmittedAt`, `weakestType` (`{ key, skill, skillLabel, questionType, label, incorrectCount, totalQuestions, errorRate, errorPattern } | null`).

### 6. Drill-down bài làm gần nhất (`recentAttempts`) & Back-link `/grading/$attemptId`
- **Chốt theo `po-spec.md §5.5` + `ADR-4` (`canOpenReview`):**
  - Mỗi item trong `items` gắn mảng `recentAttempts` tối đa **`MAX_RECENT_ATTEMPTS = 10`**.
  - Sắp xếp: ưu tiên lượt nộp có `incorrectCount > 0` ở riêng dạng bài đó lên trước, trong cùng nhóm sắp theo `submittedAt DESC, attemptId DESC`.
  - Trường của mỗi `recentAttempt`: `attemptId`, `mode` (`"assignment" | "practice"`), `isStudyPack: boolean` (`classAssignment.classStudyPackId !== null`), `title` (`"Đề đã xóa"` khi `mode === "practice" && testId === null`), `studentId`, `studentName`, `classId`, `className`, `submittedAt`, `correctCount`, `wrongCount`, `skippedCount`, `incorrectCount`, `totalQuestions`, `errorRate`, `canOpenReview: boolean`.
  - Mở rộng `GradingReturnSource` tại `apps/web/src/routes/_auth/grading/$attemptId.tsx` thêm `"student-stats" | "class-stats" | "analytics"` (giữ nguyên 4 giá trị cũ `grading | class | student | study-pack`).

### 7. Chính sách lọc `classId` + `enrollment.status = 'active'` (vá thiếu sót Branch A của `tech-spec.md`)
- **Mặc định `mode` theo ngữ cảnh:**
  - API `GET /api/analytics/question-types`: mặc định `mode = "all"` khi không truyền.
  - UI `/classes/$classId?tab=stats`: mặc định gửi `mode = "assignment"` (tránh lẫn tự luyện của HV học nhiều lớp); giáo viên đổi được sang `"all"` / `"practice"` kèm chú thích rõ.
  - UI `/students/$studentId?tab=stats` và `/analytics`: mặc định `mode = "all"`.
- **Ràng buộc `active` ở cấp lớp (`AC-08`):**
  - Khi `query.classId` được truyền: **LUÔN** lấy danh sách `activeStudentIds` (`enrollment.class_id = classId AND enrollment.org_id = orgId AND enrollment.status = 'active'`) trước, và áp dụng lọc `inArray(quizAttempt.studentId, slice)` (chunk ≤ 50) cho **CẢ Branch A (`assignment`) LẪN Branch B (`practice`)** để loại tuyệt đối học viên `invited` / `removed` khỏi thống kê lớp.
  - Nếu `activeStudentIds.length === 0` (hoặc khi có cả `query.studentId` nhưng `studentId` không nằm trong `activeStudentIds`): trả response rỗng hợp lệ (`200`, `0` attempts) sau khi đã kiểm tra cross-org `404` cho cả `classId` và `studentId`.

### 8. Ba điểm vào, Vị trí Tab, Biểu đồ Recharts & Token màu
- `/students/$studentId?tab=stats`: tab `"Thống kê dạng bài"` (`id: "stats"`, `testId: "student-tab-stats"`) sau `"Bài tập"`.
- `/classes/$classId?tab=stats`: tab `"Thống kê dạng bài"` (`id: "stats"`, `testId: "class-tab-stats"`) ngay sau `"Học viên"` (`roster`). Cập nhật `classes/$classId.test.tsx:170` thành 7 tab: `["Buổi học & luyện tập", "Học viên", "Thống kê dạng bài", "Giáo trình", "Tài liệu chung", "Từ vựng", "Ghi chú"]`.
- `/analytics`: mục `"Thống kê"` (`icon: BarChart3`) cuối nhóm `IELTS` trên Sidebar (`sidebar.tsx`), KHÔNG đưa vào `FINANCE_NAV_KEY_MAP`; cập nhật `ACTIVE_KEY_BY_PREFIX`, `ROUTE_CRUMBS` (`app-shell.tsx`), và `VALID_EXACT_ROUTES` (`routes-matcher.ts` + `routes-matcher.test.ts`).
- Biểu đồ `QuestionTypeAccuracyChart` (file duy nhất import `recharts`, `React.lazy()`): Horizontal Stacked BarChart (`layout="vertical"`, `isAnimationActive={false}`), trái → phải: **Sai** (`var(--destructive)`) → **Bỏ trống** (`var(--warn)`) → **Đúng** (`var(--success)`), mặc định hiện Top 10 kèm nút `"Xem tất cả N dạng bài"` (`stats-chart-toggle-all`), đơn vị `Số câu` (`count`, mặc định) / `Tỉ lệ %` (`percent`), `role="img"` chỉ bọc biểu đồ.
- CTA `"Giao bài bổ trợ"` sang `/assignments`: dùng `buildPracticeSearchLink` khớp label trong `SKILLS` (`assignment-presets.ts`, vd `tfng` → `"True / False / NG"`), bỏ `q` cho `other` hoặc type không khớp preset, không ép `status=ready`.

### 9. Ràng buộc kỹ thuật bắt buộc (0 DB Migration & D1 Safety)
- **0 DB migration** (tận dụng index hiện hữu trên `quiz_attempt`, `class_assignment`, `enrollment`).
- Thêm `ANALYTICS_READ_ROLES` & `canReadAnalytics` trong `packages/auth/src/role.ts` (`teacher`, `owner`, `admin`, `class_teacher`, `ta`).
- Mount `GET /api/analytics/question-types` qua `kernel.route("/analytics", questionTypeStatsRoutes(deps))` trong `apps/server/src/routes/kernel.ts`.
- D1 Safety: alias tường minh mọi cột trùng tên (`sql<...>.as(...)`), chỉ select cột tối thiểu (cấm `essay`/`passage`/`transcript`/`optionBankSnapshot`), mọi `inArray` chunk ≤ `50` (kể cả truy vấn lấy `classNames` cho `atRiskStudents`!), `LIMIT 501` để phát hiện `truncated` (`MAX_ATTEMPTS_SCAN = 500`, `scanLimit: 500`), `safeParseAnswersStrict` bỏ qua row JSON hỏng vào `excludedAttempts.corrupt` (không ép `{}`), loại `demo-attempt:%`, `demo-student:%`, `isShadowingQuiz`, cửa sổ `period` theo giờ VN (`Asia/Ho_Chi_Minh`, UTC+7) + hỗ trợ inject `deps.now`, header `Cache-Control: private, no-store`.
- Frontend: `staleTime: 60_000`, `placeholderData: keepPreviousData`, lazy mount panel chỉ khi mở tab `stats`, tách helper URL search ra ngoài `apps/web/src/routes/` để xanh `code-splitting-guard.test.ts`.

### 10. Chuẩn hóa `data-testid`
- Giữ trọn bảng `ux-spec.md §7.3`; riêng 4 `data-testid` dòng chi tiết dùng **`item.key`** (`${skill}:${questionType}`, vd `reading:tfng`) thay cho `{canonicalType}` để duy nhất tuyệt đối khi `skill=all`:
  - `stats-detail-row-${item.key}`
  - `stats-detail-expand-${item.key}`
  - `stats-detail-attempts-${item.key}`
  - `stats-practice-link-${item.key}`
