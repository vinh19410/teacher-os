# Đặc tả kỹ thuật: Thống kê dạng bài học viên làm đúng/sai & biểu đồ phân tích lỗi sớm (`question-type-accuracy-stats`)

- **Dự án:** Teacher OS (`vinh19410/teacher-os`)
- **Worktree / Nhánh nền:** `/data/projects/teacher-os-feat-question-type-stats` (`feat/question-type-accuracy-stats`, nền `origin/develop @ 4f03370b`)
- **Ngày đặc tả:** 2026-12-21
- **Trạng thái:** Đợt 1 — Hoàn tất đặc tả kỹ thuật (**0 DB migration**, chưa sửa code nguồn)
- **Mục tiêu:** Cung cấp bảng thống kê và biểu đồ phân tích dạng câu hỏi học viên làm đúng/sai/bỏ trống, sắp xếp mặc định từ dạng sai nhiều nhất đến ít nhất, giúp giáo viên nắm nhanh trình độ hiện tại, nhận diện sớm điểm yếu/học viên cần hỗ trợ và drill-down ngay sang bài làm gốc mà không phát sinh N+1 request.

> **Yêu cầu gốc từ người dùng:** "Làm bản thống kê các dạng bài học viên làm đúng/sai sort từ dạng sai nhiều nhất đến ít nhất, thông kê dạng biểu đồ để giáo viên có cái nhìn tổng quát về trình độ hiện tại và lỗi học viên mắc nhiều để đưa ra giải pháp sớm cho học viên"

> **Non-Goals (chốt ranh giới Đợt này):**
> - Không gom luồng học viên tự chữa lỗi, mục tiêu `/40`, hay sổ Paraphrase của plan [261213-0732-reading-listening-progress-tracker](file:///data/projects/teacher-os-feat-question-type-stats/plans/261213-0732-reading-listening-progress-tracker/plan.md) vào đợt này. Tab học viên dùng `tab=stats`, tách biệt hoàn toàn với `tab=tracker` dự kiến của plan `261213-0732`.
> - Không thống kê bài Writing/Speaking chấm rubric band 0–9 (hoặc thang 100) trong biểu đồ đúng/sai theo dạng câu hỏi.
> - Không gọi AI để sinh nhận xét/insight — toàn bộ `insights` và `remediationHint` là 100% deterministic từ số liệu và bảng tra chuẩn.
> - Không thêm bất kỳ bảng mới, cột mới hay migration DB nào.

---

## 1. Quyết định kiến trúc (ADR) & Xác nhận 0 DB Migration

### 1.1. Phân tích index hiện hữu trên schema thực tế

| Bảng & file schema | Index hiện hữu | Mức độ tận dụng cho tính năng |
| --- | --- | --- |
| `quiz_attempt` ([quiz-attempt.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/quiz-attempt.ts)) | `quiz_attempt_assignment_student_uq (assignment_id, student_id)` | Đảm bảo mỗi lượt giao chỉ có tối đa 1 attempt/học viên. |
| `quiz_attempt` | `quiz_attempt_practice_in_progress_uq (org_id, student_id, test_id) WHERE mode = 'practice' AND status = 'in_progress' AND test_id IS NOT NULL` | Không dùng cho read-path thống kê (chỉ đọc `status = 'submitted'`). |
| `quiz_attempt` | `quiz_attempt_org_idx (org_id)` | Fallback cô lập org. |
| `quiz_attempt` | `quiz_attempt_org_status_mode_idx (org_id, status, mode)` | **Index chính cho scope org & lớp**: khớp equality 3 cột `(org_id, 'submitted', 'assignment' \| 'practice')`. |
| `quiz_attempt` | `quiz_attempt_student_mode_idx (org_id, student_id, mode, submitted_at)` | **Index chính cho scope học viên**: khớp equality prefix `(org_id, student_id, mode)` + range/order `submitted_at DESC`. |
| `class_assignment` ([class-assignment.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/class-assignment.ts)) | `class_assignment_class_idx (class_id)`, `class_assignment_org_idx (org_id)`, `class_assignment_org_prompt_idx (prompt_id, org_id)` | Phục vụ join lọc `class_assignment.class_id = classId AND class_assignment.org_id = orgId` (không lọc `class_study_pack_id`). |
| `enrollment` ([enrollment.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/enrollment.ts)) | `enrollment_class_student_uq (class_id, student_id) WHERE status != 'removed'`, `enrollment_org_idx (org_id)`, `enrollment_student_idx (student_id)` | Lấy nhanh tập học viên đang học (`status = 'active'`) khi lọc `classId` với bài tự luyện `mode = 'practice'`. |
| `student` ([student.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/student.ts)) | `student_org_idx (org_id)` | Guard cross-org `404` & join lấy `student.name`. |
| `class` ([class.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/class.ts)) | `class_org_idx (org_id)` | Guard cross-org `404` & join lấy `class.name`. |
| `assignment_prompt` ([assignment-prompt.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/assignment-prompt.ts)) | `assignment_prompt_org_idx (org_id)` | Join theo PK `id` + `org_id` lấy `skill`, `type`. |
| `assignment_test` ([assignment-test.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/db/src/schema/assignment-test.ts)) | `assignment_test_org_idx (org_id)` | `LEFT JOIN` theo PK `id` + `org_id` lấy `title`, `skill` (giữ an toàn cả khi `test_id IS NULL`). |

### 1.2. Bảng quyết định kiến trúc (ADR)

| Mã | Quyết định | Lý do & Hệ quả |
| --- | --- | --- |
| **ADR-1** | **Xác nhận 0 DB Migration.** Tận dụng trọn bộ index hiện hữu trên `quiz_attempt`, `class_assignment`, `enrollment` bằng cách tách 2 nhánh truy vấn `mode = 'assignment'` và `mode = 'practice'` (cùng tiền lệ [student-history.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/student-history.ts) và `loadGradingQueue` trong [grading.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/grading.ts)), chặn trần `MAX_ATTEMPTS_SCAN = 500`, không select cột payload lớn (`essay`, `passage`, `transcript`, `option_bank_snapshot`, `grade_feedback`, `media_*`). | Triển khai nhanh, không khóa bảng/migration rủi ro trên D1 production. **Future Migration Trigger:** `quiz_attempt_org_status_mode_idx` chưa có cột `submitted_at` ở vị trí thứ 4 nên truy vấn toàn org `/analytics` cần temp B-Tree sort theo `submitted_at DESC` trong phạm vi 1 org. Khi một org vượt mốc `> 10.000` submitted attempts, có thể thêm 1 migration tạo index `(org_id, status, mode, submitted_at DESC)` mà không đổi bất kỳ query hay API contract nào. |
| **ADR-2** | **Chính sách lọc `classId` giữa `assignment` và `practice`:** <br>• `mode = 'assignment'`: lấy mọi submitted attempts gắn `class_assignment.class_id = classId` (gồm bài lớp thường lẫn Self Study Plan `class_study_pack_id IS NOT NULL`). <br>• `mode = 'practice'`: vì `quiz_attempt` tự luyện không có `class_id`, lấy bài tự luyện đã nộp của các học viên đang học (`enrollment.status = 'active'`) trong lớp đó (loại trừ `invited` và `removed`), chunk `inArray(quizAttempt.studentId, slice)` ≤ 50. <br>• **Mặc định UI theo ngữ cảnh:** tại `/classes/$classId?tab=stats`, **mặc định `mode = 'assignment'`** để không lẫn bài tự luyện của học viên học nhiều lớp; giáo viên có thể chủ động chuyển sang `mode = 'all'` (*"Tất cả (gồm tự luyện của HV lớp)"*) hoặc `mode = 'practice'` (*"Chỉ tự luyện của HV lớp"*) kèm dòng chú thích minh bạch. Tại `/students/$studentId?tab=stats` và `/analytics`, **mặc định `mode = 'all'`**. <br>• Khi truyền đồng thời cả `classId` và `studentId`: kiểm tra cả 2 thuộc `ctx.orgId` (`404` nếu thiếu 1 trong 2); nhánh `assignment` lọc cả `class_assignment.class_id = classId AND quiz_attempt.student_id = studentId`; nhánh `practice` chỉ lấy bài tự luyện của `studentId` nếu học viên đang `active` trong `classId` (nếu đã rời lớp/mới mời → nhánh `practice` trả 0 dòng). | Tránh hiểu nhầm số liệu lớp học khi học viên học song song nhiều lớp, đồng thời vẫn cho phép giáo viên mở rộng góc nhìn khi cần theo dõi nỗ lực tự luyện của học viên trong lớp. Response trả tường minh `scope.classPracticeRule: "active_enrolled_students" \| null` và tách `summary.assignmentAttempts` / `summary.practiceAttempts`. |
| **ADR-3** | **Phạm vi 4 kỹ năng tự chấm, Study Pack, Hybrid, Shadowing, Classify & loại trừ demo:** <br>• 4 kỹ năng từ `AUTO_GRADABLE_SKILLS` ([ielts-band.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/api/src/lib/ielts-band.ts)): `"reading" \| "listening" \| "grammar" \| "vocabulary"`. <br>• **Bao gồm** bài Self Study Plan (`class_assignment.class_study_pack_id IS NOT NULL`) — KHÔNG áp dụng `isNull(classStudyPackId)` như `snapshot.ts`/`grading.ts`. <br>• **Bao gồm** phần câu hỏi trắc nghiệm của bài gộp Hybrid (`assignment_prompt.writing_part IS NOT NULL` trên prompt thuộc 4 kỹ năng trên). <br>• **Loại trừ hoàn toàn Shadowing** bằng `isShadowingQuiz(questions, promptType)` ở cấp attempt + phòng thủ `effectiveType === "shadowing"` ở cấp câu (khớp `estimateObjectiveIeltsBand` và plan `261213-0732`). <br>• **Giữ nguyên dạng `classify`** (`Classify into columns`) trong cả 4 kỹ năng. <br>• **Loại trừ dữ liệu mẫu hệ thống**: `notLike(quizAttempt.id, "demo-attempt:%")` và `notLike(quizAttempt.studentId, "demo-student:%")`. | Self Study Plan và Hybrid là nguồn bài luyện tập cốt lõi của trung tâm; Shadowing là bài luyện phát âm/đọc nhại, không phản ánh năng lực hiểu bài trắc nghiệm. |
| **ADR-4** | **Chuẩn hóa Canonical Type cho 4 kỹ năng, khóa nhóm `(skill, questionType)` & xử lý `testId IS NULL`:** <br>• `canonicalizePracticeType(skill: PracticeSkill, rawType)` trong [practice-type-catalog.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/api/src/lib/practice-type-catalog.ts) hiện chỉ nhận `"reading" \| "listening" \| "writing" \| "speaking"`, chưa nhận `"grammar" \| "vocabulary"`. Bọc bằng `canonicalizeQuestionStatType(skill: QuestionTypeStatsSkill, rawType)` gọi lại `canonicalizePracticeType("reading", rawType)` cho cả 4 kỹ năng auto-gradable (tận dụng nguyên bảng `RAW_TO_CANONICAL_AUTO_TYPE`: `mcq/mcq1/mcq3 → mcq`, `notes/note → notes`, `sent/sent4 → sent`, `flow/flowchart → flow`, `matching/match2/match → matching`, giữ nguyên `gap`, `transform`, `classify`, `tfng`, `ynng`, `headings`, `info`, `features`, `match_names`, `sentend`, `summary`, `tablecomp`, `shortans`, `diagram`, `form`, `map`, `mcq_many`, `fill_blank`). Type rỗng → `UNKNOWN_QUESTION_TYPE = "other"` (`"Dạng khác"`). <br>• **Khóa nhóm là `(skill, questionType)`** (KHÔNG gộp khác kỹ năng): `reading:mcq`, `listening:mcq`, `grammar:mcq`, `vocabulary:mcq` tách riêng 4 dòng. <br>• **Xử lý bài `practice` có `testId IS NULL` (đề đã xóa, FK `ON DELETE SET NULL`):** Dùng `LEFT JOIN assignment_test` kèm lọc SQL `ne(quizAttempt.questionsSnapshot, "[]")` và `ne(quizAttempt.questionsSnapshot, "")`. Vì `buildMergedQuestions` ([student-practice.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/student-practice.ts#L289-L334)) đã đóng băng `q.type` vào từng câu trong `questions_snapshot`, server dùng `inferSkillFromQuestionTypes(effectiveTypes)` suy luận kỹ năng khi các type không mơ hồ cùng trỏ về 1 kỹ năng duy nhất; nếu mơ hồ (vd chỉ có `mcq`/`classify`) thì bỏ qua an toàn và tăng `excludedAttempts.unresolvedDeletedTest`. Vì `loadAutoGradableAttempt` ([grading.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/grading.ts#L1612-L1614)) trả `400` khi `testId === null`, từng `recentErrorAttempts` gắn cờ `canOpenReview: boolean` (`false` khi `mode === "practice" && testId === null`) để UI hiển thị nhãn `"Đề đã xóa"`, không gắn link chết `400`. | Giữ nguyên nguồn sự thật canonical alias duy nhất trong `practice-type-catalog.ts`, không trộn lỗi giữa 4 kỹ năng khác bản chất, và không gãy dữ liệu hay tạo link lỗi khi giáo viên xóa đề tự luyện cũ. |
| **ADR-5** | **Định lượng lỗi, ngưỡng ưu tiên (`priorityLevel`), Sorting & Insights Deterministic:** <br>• `errorCount = wrongCount + skippedCount` (bỏ trống cũng mất điểm trong IELTS), đồng thời tách rõ `wrongCount`, `skippedCount`, `skipRate`. <br>• `accuracyRate = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 1000) / 10 : 0` và `errorRate = totalQuestions > 0 ? Math.round((100 - accuracyRate) * 10) / 10 : 0` (đảm bảo `accuracyRate + errorRate === 100.0` khi `totalQuestions > 0`). <br>• `priorityLevel` (`MIN_RELIABLE_QUESTIONS = 5`): `< 5` câu → `"insufficient_data"`; `>= 5` câu & `errorRate >= 40` → `"critical"`; `>= 5` câu & `errorRate >= 25` → `"warning"`; còn lại → `"good"`. <br>• `sortBy`: `"error_rate"` (mặc định — `errorRate DESC → errorCount DESC → totalQuestions DESC → skill ASC → questionType ASC`), `"error_count"`, `"total_questions"`. <br>• `insights` (tối đa 4 mục deterministic, 0 AI call): `top_weakness`, `high_skip_rate`, `weakest_skill`, `at_risk_students`, `low_sample_notice`. | Không sai số làm tròn `99.9%`/`100.1%`, phân biệt rõ *"hổng kiến thức"* vs *"thiếu thời gian/bỏ trống"*, tránh báo động đỏ sai trên mẫu quá ít (`1/1` câu sai). |
| **ADR-6** | **Giới hạn quét `MAX_ATTEMPTS_SCAN = 500`, `db.batch`, Alias D1 & Chống crash JSON hỏng:** <br>• Mỗi nhánh/chunk query lấy `LIMIT 501` (`MAX_ATTEMPTS_SCAN + 1`), gộp theo `submittedAt DESC, attemptId DESC`; nếu có bất kỳ nhánh/chunk nào trả `501` dòng hoặc tổng gộp `> 500` → đặt `truncated = true` và cắt lấy đúng `500` bài mới nhất. <br>• Toàn bộ cột trùng tên SQL (`id`, `name`, `title`, `type`, `skill`) bắt buộc dùng alias tường minh qua `sql<...>.as(...)` để an toàn với `Object.keys` của Cloudflare D1 `db.batch()`. <br>• Mọi `inArray` chunk ≤ `D1_IN_ARRAY_CHUNK = 50` (tránh trần 100 bind variables của D1). <br>• Row có `questions_snapshot` hoặc `answers` lỗi JSON (không parse được / sai kiểu) bị bỏ qua có `console.warn` + tăng `excludedAttempts.corrupt`. **Tuyệt đối không** ép `answers` hỏng thành `{}` (tránh bịa 100% `skipped`) và **không** để 1 row hỏng làm crash `500` cả báo cáo. | Đảm bảo độ trễ ổn định trên Workers/D1, dữ liệu trung thực kể cả khi gặp bản ghi lịch sử hỏng. |
| **ADR-7** | **RBAC (TOS-17) & Org Isolation:** <br>• Thêm `ANALYTICS_READ_ROLES = ["teacher", "owner", "admin", "class_teacher", "ta"]` và `canReadAnalytics(role)` trong [role.ts](file:///data/projects/teacher-os-feat-question-type-stats/packages/auth/src/role.ts) (tách độc lập khỏi `GRADING_*` và `MATERIAL_*`, cùng nguyên tắc `#646`). <br>• Route chặn `if (!ctx) return 401`, và `if (ctx.role !== undefined && !canReadAnalytics(ctx.role)) return 403` (giữ `ctx.role === undefined` tương thích test harness cục bộ như `kernel.ts`). <br>• Cross-org `studentId` / `classId` trả `404` không lộ sự tồn tại; mọi bảng `JOIN` đều kẹp `org_id = ctx.orgId`. <br>• Sidebar KHÔNG thêm `"analytics"` vào `FINANCE_NAV_KEY_MAP` → cả `class_teacher` lẫn `ta` đều xem được `/analytics`. | Khớp chặt mô hình phân quyền học vụ hiện hữu trên Teacher OS (`grading.ts` mở GET cho mọi staff trong org; tài chính/leads mới bị giới hạn). |
| **ADR-8** | **Cửa sổ thời gian `period` theo giờ Việt Nam (UTC+7) & `deps.now`:** <br>• `period: "7d" \| "30d" \| "90d" \| "all"` (mặc định `"30d"`). Dùng `vietnamTodayISO(now)` + `addDaysISO` → `new Date(\`${startIso}T00:00:00+07:00\`)` (cùng quy ước [student-history.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/student-history.ts#L103-L110)). | Bài nộp lúc 23:30 VN không bị trượt sang ngày khác khi Worker chạy UTC; dễ kiểm thử biên ngày bằng inject `deps.now`. |
| **ADR-9** | **Kiến trúc Frontend, Lazy-load Recharts, Token màu & Code-Splitting Guard:** <br>• 1 component dùng chung `QuestionTypeStatsPanel` cho cả 3 điểm vào; riêng `QuestionTypeAccuracyChart` (file duy nhất import `recharts ^3.10.1`) được `React.lazy()` + `<Suspense>` ngay trong panel (tiền lệ [revenue-chart.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/tuition/revenue-chart.tsx) & [tuition/index.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/_auth/tuition/index.tsx#L32-L38)). <br>• Tái sử dụng token màu đã kiểm duyệt WCAG AA/1.4.11 trong [globals.css](file:///data/projects/teacher-os-feat-question-type-stats/packages/ui/src/styles/globals.css): Sai = `var(--danger)`, Bỏ trống = `var(--warn)`, Đúng = `var(--success)` (KHÔNG dùng `--chart-3`/`--chart-4` vì `globals.css` chỉ định nghĩa `--chart-1`, `--chart-2`). <br>• Tách helper parse URL dùng chung ra `apps/web/src/components/analytics/question-type-stats-search.ts` (ngoài `routes/`) để giữ nguyên allowlist của [code-splitting-guard.test.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/code-splitting-guard.test.ts). <br>• Cập nhật [routes-matcher.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes-matcher.ts) & [routes-matcher.test.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes-matcher.test.ts) (drift guard quét `routeTree.gen.ts`), [app-shell.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/layout/app-shell.tsx) (`ROUTE_CRUMBS`), [sidebar.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/layout/sidebar.tsx) (`TEACHER_NAV` + `ACTIVE_KEY_BY_PREFIX`). <br>• Override `staleTime: 60_000` trong React Query (vì [query-client.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/lib/query-client.ts#L53) đặt mặc định `POSITIVE_INFINITY` cho kernel snapshot) + `placeholderData: keepPreviousData`. | Không phình entry bundle, 0 tải Recharts và 0 gọi API nền khi chưa mở tab `stats`, tuân thủ hoàn toàn theme light/dark và guard code-splitting. |
| **ADR-10** | **Ranh giới tách biệt với plan `261213-0732-reading-listening-progress-tracker`:** <br>• Tab học viên đặt tên `stats` (`?tab=stats`), route API đặt ở `/api/analytics/question-types`, thuần đọc từ `quiz_attempt`, không tạo bảng `student_tracker_goal` hay `quiz_mistake_reflection`. | Hai tính năng phát triển và merge hoàn toàn độc lập, không xung đột URL, API hay schema. |

---

## 2. Shared Contracts & Pure Aggregation Engine (`packages/api`)

Tạo mới file: `packages/api/src/question-type-stats-contracts.ts`  
(Tự động export thành `@teacher-os/api/question-type-stats-contracts` nhờ `"./*": { "default": "./src/*.ts" }` trong [packages/api/package.json](file:///data/projects/teacher-os-feat-question-type-stats/packages/api/package.json)).

### 2.1. Hằng số, Enums & Zod Schemas

```ts
import { z } from "zod";
import { quizTypeDisplay } from "./contracts";
import { AUTO_GRADABLE_SKILLS, type AutoGradableSkill } from "./lib/ielts-band";
import { canonicalizePracticeType } from "./lib/practice-type-catalog";

export const QUESTION_TYPE_STATS_SKILLS = AUTO_GRADABLE_SKILLS;
export type QuestionTypeStatsSkill = AutoGradableSkill; // "reading" | "listening" | "grammar" | "vocabulary"

export const QUESTION_TYPE_STATS_SKILL_FILTERS = [
	"all",
	...AUTO_GRADABLE_SKILLS,
] as const;
export type QuestionTypeStatsSkillFilter =
	(typeof QUESTION_TYPE_STATS_SKILL_FILTERS)[number];

export const QUESTION_TYPE_STATS_MODES = [
	"all",
	"assignment",
	"practice",
] as const;
export type QuestionTypeStatsMode = (typeof QUESTION_TYPE_STATS_MODES)[number];

export const QUESTION_TYPE_STATS_PERIODS = ["7d", "30d", "90d", "all"] as const;
export type QuestionTypeStatsPeriod =
	(typeof QUESTION_TYPE_STATS_PERIODS)[number];

export const QUESTION_TYPE_STATS_SORTS = [
	"error_rate",
	"error_count",
	"total_questions",
] as const;
export type QuestionTypeStatsSort = (typeof QUESTION_TYPE_STATS_SORTS)[number];

export const QUESTION_TYPE_PRIORITY_LEVELS = [
	"critical",
	"warning",
	"good",
	"insufficient_data",
] as const;
export type QuestionTypePriorityLevel =
	(typeof QUESTION_TYPE_PRIORITY_LEVELS)[number];

export const QUESTION_TYPE_INSIGHT_KINDS = [
	"top_weakness",
	"high_skip_rate",
	"weakest_skill",
	"at_risk_students",
	"low_sample_notice",
] as const;
export type QuestionTypeInsightKind =
	(typeof QUESTION_TYPE_INSIGHT_KINDS)[number];

export const QUESTION_TYPE_INSIGHT_SEVERITIES = [
	"critical",
	"warning",
	"info",
] as const;
export type QuestionTypeInsightSeverity =
	(typeof QUESTION_TYPE_INSIGHT_SEVERITIES)[number];

export const MAX_ATTEMPTS_SCAN = 500;
export const MAX_RECENT_ERROR_ATTEMPTS = 5;
export const MAX_AT_RISK_STUDENTS = 10;
export const MAX_INSIGHTS = 4;
export const MIN_RELIABLE_QUESTIONS = 5;
export const CRITICAL_ERROR_RATE_PCT = 40;
export const WARNING_ERROR_RATE_PCT = 25;
export const HIGH_SKIP_RATE_PCT = 15;
export const TYPE_HIGH_SKIP_RATE_PCT = 25;
export const TYPE_HIGH_SKIP_MIN_COUNT = 3;
export const SKILL_GAP_INSIGHT_THRESHOLD_PCT = 10;
export const AT_RISK_ACCURACY_THRESHOLD_PCT = 60;
export const UNKNOWN_QUESTION_TYPE = "other";

export const QUESTION_TYPE_SKILL_LABELS: Record<
	QuestionTypeStatsSkill,
	string
> = {
	reading: "Reading",
	listening: "Listening",
	grammar: "Grammar",
	vocabulary: "Vocabulary",
};

/**
 * Query schema nghiêm ngặt cho `GET /api/analytics/question-types`.
 * Route chuyển `""` (empty query param) thành `undefined` trước khi parse;
 * mọi giá trị toàn khoảng trắng, sai enum hoặc vượt 128 ký tự trả 400.
 */
export const questionTypeStatsQuerySchema = z.object({
	studentId: z.string().trim().min(1).max(128).optional(),
	classId: z.string().trim().min(1).max(128).optional(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILL_FILTERS).default("all"),
	mode: z.enum(QUESTION_TYPE_STATS_MODES).default("all"),
	period: z.enum(QUESTION_TYPE_STATS_PERIODS).default("30d"),
	sortBy: z.enum(QUESTION_TYPE_STATS_SORTS).default("error_rate"),
});
export type QuestionTypeStatsQuery = z.infer<
	typeof questionTypeStatsQuerySchema
>;

export const questionTypeRecentErrorAttemptSchema = z.object({
	attemptId: z.string(),
	mode: z.enum(["assignment", "practice"]),
	title: z.string(),
	studentId: z.string(),
	studentName: z.string(),
	classId: z.string().nullable(),
	className: z.string().nullable(),
	submittedAt: z.string(), // ISO 8601
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	totalQuestions: z.number().int().min(1),
	errorRate: z.number().min(0).max(100),
	/** `false` khi `mode === "practice" && testId === null` (GET /api/grading/:id trả 400). */
	canOpenReview: z.boolean(),
});
export type QuestionTypeRecentErrorAttempt = z.infer<
	typeof questionTypeRecentErrorAttemptSchema
>;

export const questionTypeStatItemSchema = z.object({
	/** Khóa duy nhất `<skill>:<questionType>` — tách riêng giữa 4 kỹ năng. */
	key: z.string(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	skillLabel: z.string(),
	questionType: z.string(),
	label: z.string(),
	totalQuestions: z.number().int().min(1),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	errorCount: z.number().int().min(0),
	accuracyRate: z.number().min(0).max(100),
	errorRate: z.number().min(0).max(100),
	skipRate: z.number().min(0).max(100),
	attemptCount: z.number().int().min(1),
	studentCount: z.number().int().min(1),
	priorityLevel: z.enum(QUESTION_TYPE_PRIORITY_LEVELS),
	remediationHint: z.string(),
	recentErrorAttempts: z
		.array(questionTypeRecentErrorAttemptSchema)
		.max(MAX_RECENT_ERROR_ATTEMPTS),
});
export type QuestionTypeStatItem = z.infer<typeof questionTypeStatItemSchema>;

export const questionTypeSkillBreakdownSchema = z.object({
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	label: z.string(),
	totalQuestions: z.number().int().min(0),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	errorCount: z.number().int().min(0),
	accuracyRate: z.number().min(0).max(100),
	errorRate: z.number().min(0).max(100),
	attemptCount: z.number().int().min(0),
});
export type QuestionTypeSkillBreakdown = z.infer<
	typeof questionTypeSkillBreakdownSchema
>;

export const questionTypeWeakestTypeRefSchema = z.object({
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	questionType: z.string(),
	label: z.string(),
	errorRate: z.number().min(0).max(100),
	errorCount: z.number().int().min(0),
	totalQuestions: z.number().int().min(1),
});
export type QuestionTypeWeakestTypeRef = z.infer<
	typeof questionTypeWeakestTypeRefSchema
>;

export const questionTypeInsightSchema = z.object({
	kind: z.enum(QUESTION_TYPE_INSIGHT_KINDS),
	severity: z.enum(QUESTION_TYPE_INSIGHT_SEVERITIES),
	title: z.string(),
	description: z.string(),
	action: z.string(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS).optional(),
	questionType: z.string().optional(),
});
export type QuestionTypeInsight = z.infer<typeof questionTypeInsightSchema>;

export const questionTypeAtRiskStudentSchema = z.object({
	studentId: z.string(),
	studentName: z.string(),
	totalQuestions: z.number().int().min(MIN_RELIABLE_QUESTIONS),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	errorCount: z.number().int().min(0),
	accuracyRate: z.number().min(0).max(100),
	errorRate: z.number().min(0).max(100),
	attemptCount: z.number().int().min(1),
	lastSubmittedAt: z.string(),
	weakestType: questionTypeWeakestTypeRefSchema.nullable(),
});
export type QuestionTypeAtRiskStudent = z.infer<
	typeof questionTypeAtRiskStudentSchema
>;

export const questionTypeStatsSummarySchema = z.object({
	totalAttempts: z.number().int().min(0),
	assignmentAttempts: z.number().int().min(0),
	practiceAttempts: z.number().int().min(0),
	totalStudents: z.number().int().min(0),
	totalQuestions: z.number().int().min(0),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	errorCount: z.number().int().min(0),
	overallAccuracyRate: z.number().min(0).max(100),
	overallErrorRate: z.number().min(0).max(100),
	overallSkipRate: z.number().min(0).max(100),
	criticalTypeCount: z.number().int().min(0),
	warningTypeCount: z.number().int().min(0),
	weakestType: questionTypeWeakestTypeRefSchema.nullable(),
	skillBreakdown: z.array(questionTypeSkillBreakdownSchema),
});
export type QuestionTypeStatsSummary = z.infer<
	typeof questionTypeStatsSummarySchema
>;

export const questionTypeStatsScopeSchema = z.object({
	kind: z.enum(["org", "class", "student", "class_student"]),
	studentId: z.string().nullable(),
	studentName: z.string().nullable(),
	classId: z.string().nullable(),
	className: z.string().nullable(),
	classPracticeRule: z.enum(["active_enrolled_students"]).nullable(),
	periodFrom: z.string().nullable(), // ISO 8601 UTC start of VN day, null when period="all"
});

export const questionTypeStatsExcludedSchema = z.object({
	shadowing: z.number().int().min(0),
	corrupt: z.number().int().min(0),
	unresolvedDeletedTest: z.number().int().min(0),
});

export const questionTypeStatsResponseSchema = z.object({
	scope: questionTypeStatsScopeSchema,
	filters: questionTypeStatsQuerySchema,
	scannedAttempts: z.number().int().min(0),
	truncated: z.boolean(),
	maxAttemptsScan: z.number().int().min(1),
	excludedAttempts: questionTypeStatsExcludedSchema,
	summary: questionTypeStatsSummarySchema,
	items: z.array(questionTypeStatItemSchema),
	insights: z.array(questionTypeInsightSchema).max(MAX_INSIGHTS),
	atRiskStudents: z
		.array(questionTypeAtRiskStudentSchema)
		.max(MAX_AT_RISK_STUDENTS),
});
export type QuestionTypeStatsResponse = z.infer<
	typeof questionTypeStatsResponseSchema
>;
```

### 2.2. Normalization, Suy luận skill cho `testId IS NULL`, Priority & Sorting thuần

```ts
/**
 * Chuẩn hóa dạng câu hỏi cho cả 4 kỹ năng tự chấm (`reading`, `listening`,
 * `grammar`, `vocabulary`). Tái sử dụng `RAW_TO_CANONICAL_AUTO_TYPE` bên trong
 * `canonicalizePracticeType("reading", rawType)` để chỉ có 1 nguồn alias duy nhất.
 */
export function canonicalizeQuestionStatType(
	_skill: QuestionTypeStatsSkill,
	rawType: string,
): string {
	const canonical = canonicalizePracticeType("reading", rawType.trim().toLowerCase());
	return canonical || UNKNOWN_QUESTION_TYPE;
}

export function questionStatTypeLabel(canonicalType: string): string {
	if (canonicalType === UNKNOWN_QUESTION_TYPE) return "Dạng khác";
	return quizTypeDisplay(canonicalType).label;
}

/**
 * Bản đồ chỉ chứa các canonical type ĐƠN NGHĨA thuộc đúng 1 kỹ năng.
 * Các dạng dùng chung nhiều kỹ năng (`mcq`, `classify`, `matching`, `gap`,
 * `fill_blank`, `match_names`, `mcq_many`, `other`) cố ý KHÔNG nằm ở đây
 * để không đoán bừa khi `assignment_test` đã bị xóa (`testId IS NULL`).
 */
const UNAMBIGUOUS_SKILL_BY_CANONICAL_TYPE: ReadonlyMap<
	string,
	QuestionTypeStatsSkill
> = new Map([
	// Reading
	["tfng", "reading"],
	["ynng", "reading"],
	["headings", "reading"],
	["info", "reading"],
	["features", "reading"],
	["sentend", "reading"],
	["diagram", "reading"],
	["summary", "reading"],
	["tablecomp", "reading"],
	["shortans", "reading"],
	// Listening (lưu ý: `mcq1`/`mcq3` canonicalize về `mcq` nên kiểm tra raw trước)
	["form", "listening"],
	["map", "listening"],
	["notes", "listening"],
	["flow", "listening"],
	// Grammar
	["transform", "grammar"],
]);

const UNAMBIGUOUS_RAW_LISTENING_TYPES: ReadonlySet<string> = new Set([
	"mcq1",
	"mcq3",
	"match2",
	"notes",
	"sent4",
	"flow",
]);

const UNAMBIGUOUS_RAW_READING_TYPES: ReadonlySet<string> = new Set([
	"note",
	"sent",
	"flowchart",
]);

/**
 * Suy luận kỹ năng duy nhất cho bài `mode = 'practice'` có `testId IS NULL`.
 * Trả `null` nếu không có dấu hiệu đơn nghĩa hoặc có >= 2 kỹ năng xung đột.
 */
export function inferSkillFromQuestionTypes(
	effectiveTypes: readonly string[],
): QuestionTypeStatsSkill | null {
	const detected = new Set<QuestionTypeStatsSkill>();
	for (const raw of effectiveTypes) {
		const trimmed = raw.trim().toLowerCase();
		if (!trimmed || trimmed === "shadowing") continue;
		if (UNAMBIGUOUS_RAW_LISTENING_TYPES.has(trimmed)) {
			detected.add("listening");
			continue;
		}
		if (UNAMBIGUOUS_RAW_READING_TYPES.has(trimmed)) {
			detected.add("reading");
			continue;
		}
		const canonical = canonicalizeQuestionStatType("reading", trimmed);
		const skill = UNAMBIGUOUS_SKILL_BY_CANONICAL_TYPE.get(canonical);
		if (skill) detected.add(skill);
	}
	if (detected.size !== 1) return null;
	return [...detected][0] ?? null;
}

/** Tính cặp tỷ lệ (đúng%, sai%) đảm bảo `accuracyRate + errorRate === 100` khi `total > 0`. */
export function computeAccuracyErrorRates(
	correctCount: number,
	totalQuestions: number,
): { accuracyRate: number; errorRate: number } {
	if (totalQuestions <= 0) return { accuracyRate: 0, errorRate: 0 };
	const accuracyRate = Math.round((correctCount / totalQuestions) * 1000) / 10;
	const errorRate = Math.round((100 - accuracyRate) * 10) / 10;
	return { accuracyRate, errorRate };
}

export function computeSkipRate(
	skippedCount: number,
	totalQuestions: number,
): number {
	if (totalQuestions <= 0) return 0;
	return Math.round((skippedCount / totalQuestions) * 1000) / 10;
}

export function classifyQuestionTypePriority(
	totalQuestions: number,
	errorRate: number,
): QuestionTypePriorityLevel {
	if (totalQuestions < MIN_RELIABLE_QUESTIONS) return "insufficient_data";
	if (errorRate >= CRITICAL_ERROR_RATE_PCT) return "critical";
	if (errorRate >= WARNING_ERROR_RATE_PCT) return "warning";
	return "good";
}

export function compareQuestionTypeStatItems(
	a: Pick<
		QuestionTypeStatItem,
		"errorRate" | "errorCount" | "totalQuestions" | "skill" | "questionType"
	>,
	b: Pick<
		QuestionTypeStatItem,
		"errorRate" | "errorCount" | "totalQuestions" | "skill" | "questionType"
	>,
	sortBy: QuestionTypeStatsSort,
): number {
	const tieBreak = () => {
		if (a.skill !== b.skill) return a.skill.localeCompare(b.skill, "en");
		return a.questionType.localeCompare(b.questionType, "en");
	};
	if (sortBy === "error_count") {
		if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
		if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
		if (b.totalQuestions !== a.totalQuestions) {
			return b.totalQuestions - a.totalQuestions;
		}
		return tieBreak();
	}
	if (sortBy === "total_questions") {
		if (b.totalQuestions !== a.totalQuestions) {
			return b.totalQuestions - a.totalQuestions;
		}
		if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
		if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
		return tieBreak();
	}
	// Mặc định: "error_rate" — sai nhiều nhất lên đầu
	if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
	if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
	if (b.totalQuestions !== a.totalQuestions) {
		return b.totalQuestions - a.totalQuestions;
	}
	return tieBreak();
}

const REMEDIATION_HINTS: Readonly<Record<string, string>> = {
	tfng: "Luyện phân biệt rõ FALSE (mâu thuẫn trực tiếp) với NOT GIVEN (không đủ dữ kiện), gạch chân từ hạn định (only, always, most).",
	ynng: "Tập xác định quan điểm tác giả thay vì thông tin khách quan; chú ý động từ thái độ và trạng từ chỉ mức độ.",
	headings: "Skim câu chủ đề và câu kết mỗi đoạn để nắm ý chính thay vì bắt từ khóa trùng lặp.",
	info: "Khoanh vùng từ khóa bất biến (tên riêng, số liệu) trước khi quét chi tiết từng đoạn.",
	features: "Lập danh sách tên riêng/nhóm đối tượng rồi đọc lướt tất cả câu nhắc đến từng đối tượng cùng lúc.",
	sentend: "Đọc nửa đầu câu và dự đoán ý hoàn thành trước khi đối chiếu danh sách đáp án A–H; kiểm tra ngữ pháp nối câu.",
	mcq: "Đọc kỹ câu hỏi và loại trừ bẫy paraphrase sai phạm vi trước khi chọn đáp án cuối.",
	mcq_many: "Đọc kỹ yêu cầu số lượng đáp án và gạch chân sự khác biệt giữa các phương án gần nghĩa.",
	notes: "Dự đoán từ loại/số ít-nhiều và kiểm tra giới hạn số từ trước khi điền.",
	sent: "Dự đoán từ loại chỗ trống, kiểm tra sự hòa hợp chủ-vị và giới hạn số từ quy định.",
	summary: "Đọc cả đoạn tóm tắt để nắm mạch liên kết, ưu tiên bám đúng cấu trúc ngữ pháp của câu có ô trống.",
	tablecomp: "Đối chiếu tiêu đề hàng/cột và định dạng dữ liệu (đơn vị, ngày, số lượng) để không bỏ sót từ khóa.",
	flow: "Theo dõi trình tự bước (first, then, finally) và tín hiệu chuyển ý trong bài.",
	form: "Luyện bắt số điện thoại, mã, tên riêng đánh vần, giá tiền và đơn vị đo trước khi nghe.",
	map: "Xác định điểm xuất phát và các mốc cố định trước khi nghe hướng dẫn phương hướng.",
	diagram: "Quan sát nhãn đã cho sẵn trên hình và xác định quy luật đánh số/vị trí không gian.",
	shortans: "Gạch chân từ để hỏi (who/when/where/how many) và tuân thủ nghiêm ngặt giới hạn từ.",
	matching: "Nhóm các phương án tương đồng nghĩa và dùng phương pháp loại trừ sau khi chắc chắn các câu dễ.",
	match_names: "Đánh dấu vị trí xuất hiện của từng nhân vật trong văn bản rồi đối chiếu phát biểu.",
	fill_blank: "Đọc trọn câu trước khi điền, chú ý collocation và dạng từ (danh/động/tính/trạng).",
	gap: "Ôn lại quy tắc thì, giới từ, collocation và dấu hiệu ngữ pháp xung quanh chỗ trống.",
	transform: "Nhận diện cấu trúc tương đương (bị động, gián tiếp, câu điều kiện, mệnh đề quan hệ) và giữ nguyên nghĩa gốc.",
	classify: "Ôn lại tiêu chí phân loại của từng cột và luyện đối chiếu cặp từ dễ gây nhầm lẫn.",
	other: "Mở lại các bài làm sai gần nhất để rà soát mẫu lỗi chung và giao bài ôn tập trọng tâm.",
};

export function remediationHintForQuestionType(canonicalType: string): string {
	return REMEDIATION_HINTS[canonicalType] ?? REMEDIATION_HINTS.other;
}
```

### 2.3. Pure Aggregation Engine (`aggregateQuestionTypeStats` & `buildQuestionTypeInsights`)

```ts
export interface EvaluatedQuestionTypeEntry {
	effectiveType: string; // Sau inferQuestionTypes
	verdict: "correct" | "wrong" | "skipped";
}

export interface EvaluatedQuestionTypeAttempt {
	attemptId: string;
	mode: "assignment" | "practice";
	title: string;
	studentId: string;
	studentName: string;
	classId: string | null;
	className: string | null;
	submittedAt: string; // ISO 8601
	skill: QuestionTypeStatsSkill;
	canOpenReview: boolean;
	questions: EvaluatedQuestionTypeEntry[];
}

export interface AggregateQuestionTypeStatsOptions {
	sortBy: QuestionTypeStatsSort;
	/** `true` ở scope org/class; `false` ở scope 1 học viên (`studentId` đã chọn). */
	includeAtRiskStudents: boolean;
}
```

**Thuật toán `aggregateQuestionTypeStats` (O(N tổng số câu hỏi), thuần JS, không side-effect):**
1. Khởi tạo các `Map`:
   - `typeBuckets`: key = `${attempt.skill}:${canonicalType}` → `{ skill, questionType, correctCount, wrongCount, skippedCount, attemptIds: Set, studentIds: Set, perAttempt: Map<attemptId, { attempt, correct, wrong, skipped, total }> }`.
   - `skillBuckets`: key = `QuestionTypeStatsSkill` → `{ correctCount, wrongCount, skippedCount, attemptIds: Set }`.
   - `studentBuckets`: key = `studentId` → `{ studentName, correctCount, wrongCount, skippedCount, attemptIds: Set, lastSubmittedAt, byType: Map<typeKey, { skill, questionType, correct, wrong, skipped, total }> }`.
   - `countedAttemptIds`, `assignmentAttemptIds`, `practiceAttemptIds`, `countedStudentIds` (`Set<string>`).
2. Với mỗi `attempt` trong `attempts`:
   - Lọc bỏ câu có `q.effectiveType.trim().toLowerCase() === "shadowing"` (phòng thủ cấp câu).
   - Nếu sau lọc không còn câu nào → bỏ qua `attempt` này.
   - Cộng vào `countedAttemptIds`, `assignmentAttemptIds`/`practiceAttemptIds`, `countedStudentIds`, `skillBuckets`, `studentBuckets`.
   - Với mỗi câu `q`: tính `canonicalType = canonicalizeQuestionStatType(attempt.skill, q.effectiveType)` → cộng vào `typeBuckets` và `perAttempt` của bucket đó.
3. Dựng `items`:
   - Với từng bucket: tính `totalQuestions`, `errorCount = wrong + skipped`, `accuracyRate`, `errorRate`, `skipRate`, `priorityLevel`, `remediationHint`.
   - Dựng `recentErrorAttempts`: lọc các entry trong `perAttempt` có `wrong + skipped > 0`, sort `submittedAt DESC, attemptId DESC`, cắt `.slice(0, MAX_RECENT_ERROR_ATTEMPTS)`.
   - Sort toàn bộ `items` bằng `compareQuestionTypeStatItems(a, b, options.sortBy)`.
4. Dựng `skillBreakdown`: sắp theo thứ tự chuẩn `QUESTION_TYPE_STATS_SKILLS` (chỉ gồm kỹ năng có `totalQuestions > 0`).
5. Dựng `atRiskStudents`:
   - Khi `options.includeAtRiskStudents === false` → trả `[]`.
   - Khi `true`: lọc các học viên có `totalQuestions >= MIN_RELIABLE_QUESTIONS` và `accuracyRate < AT_RISK_ACCURACY_THRESHOLD_PCT` (`< 60%`, tức `errorRate > 40%`), tính `weakestType` (dạng có `errorCount > 0`, ưu tiên `total >= 2` rồi `errorRate DESC, errorCount DESC`). Sort `accuracyRate ASC → errorCount DESC → lastSubmittedAt DESC → studentId ASC`, cắt `.slice(0, MAX_AT_RISK_STUDENTS)`.
6. Dựng `summary`:
   - `weakestType`: lấy item đầu tiên có `totalQuestions >= MIN_RELIABLE_QUESTIONS` (sort theo `error_rate`), hoặc `null` nếu chưa đủ mẫu (không ép `1/1` sai thành dạng yếu nhất trên KPI).
   - `criticalTypeCount` / `warningTypeCount`: đếm từ `items` theo `priorityLevel`.
7. Dựng `insights = buildQuestionTypeInsights(...)` (tối đa `MAX_INSIGHTS = 4`, theo thứ tự ưu tiên):
   - **`top_weakness`:** Nếu có item `totalQuestions >= MIN_RELIABLE_QUESTIONS && errorRate >= WARNING_ERROR_RATE_PCT` → `severity = errorRate >= 40 ? "critical" : "warning"`, nêu rõ dạng bài, kỹ năng, `%` sai, `errorCount/totalQuestions`, và `action = remediationHint`.
   - **`high_skip_rate`:** Khi toàn thể `totalQuestions >= MIN_RELIABLE_QUESTIONS && overallSkipRate >= HIGH_SKIP_RATE_PCT (15%)` **hoặc** có dạng bài `skippedCount >= TYPE_HIGH_SKIP_MIN_COUNT (3) && skipRate >= TYPE_HIGH_SKIP_RATE_PCT (25%)` → `severity = "warning"`, gợi ý kiểm tra áp lực thời gian / hướng dẫn chiến lược đoán có căn cứ.
   - **`weakest_skill`:** Khi có `>= 2` kỹ năng đạt `totalQuestions >= MIN_RELIABLE_QUESTIONS` và chênh lệch `highest.accuracyRate - lowest.accuracyRate >= SKILL_GAP_INSIGHT_THRESHOLD_PCT (10)` → `severity = "info"`, gợi ý cân đối lại thời lượng ôn kỹ năng lệch.
   - **`at_risk_students`:** Khi `includeAtRiskStudents && atRiskStudents.length > 0` → `severity = "critical"`, nêu số lượng học viên đạt `< 60%` đúng và gợi ý kèm cặp sớm.
   - **`low_sample_notice`:** Khi `items.length > 0` và không có dạng nào đạt `totalQuestions >= MIN_RELIABLE_QUESTIONS` → `severity = "info"`, khuyến nghị mở rộng kỳ lọc sang `90 ngày`/`Toàn bộ` hoặc giao thêm bài.

### 2.4. Danh sách Unit Tests (`packages/api/src/question-type-stats-contracts.test.ts`)

1. `canonicalizeQuestionStatType` cho cả 4 kỹ năng: `mcq1/mcq3 → mcq`, `note → notes`, `sent4 → sent`, `flowchart → flow`, `match/match2 → matching`, giữ nguyên `gap`, `transform`, `classify`, `tfng`, `ynng`, `"" → other`.
2. Không gộp khác kỹ năng: `reading:mcq`, `listening:mcq`, `grammar:mcq`, `vocabulary:mcq` tạo 4 item riêng biệt.
3. `classifyQuestionTypePriority` đúng các mốc biên: `4` câu (`insufficient_data`), `5` câu + `24.9%` (`good`), `25.0%` (`warning`), `39.9%` (`warning`), `40.0%` (`critical`).
4. `compareQuestionTypeStatItems` cho đủ 3 giá trị `sortBy` (`error_rate`, `error_count`, `total_questions`) và tie-break deterministic.
5. `computeAccuracyErrorRates`: luôn thỏa `accuracyRate + errorRate === 100` khi `totalQuestions > 0` (kể cả `1/3`, `2/3`, `1/7`).
6. `recentErrorAttempts`: chỉ lấy bài có `wrong + skipped > 0`, tối đa `5`, mới nhất trước, giữ nguyên cờ `canOpenReview`.
7. `atRiskStudents`: lọc đúng `totalQuestions >= 5 && accuracyRate < 60`, tối đa `10`, trả `[]` khi `includeAtRiskStudents = false`.
8. `buildQuestionTypeInsights`: phủ đủ 5 loại insight (`top_weakness`, `high_skip_rate`, `weakest_skill`, `at_risk_students`, `low_sample_notice`) và trường hợp rỗng (`attempts = []`).
9. `inferSkillFromQuestionTypes`: nhận đúng dạng đơn nghĩa Reading/Listening/Grammar, trả `null` khi chỉ có `mcq`/`classify` mơ hồ hoặc trộn 2 kỹ năng xung đột.
10. `questionTypeStatsQuerySchema`: validate enum, trim `studentId`/`classId`, reject chuỗi trắng hoặc `> 128` ký tự.

---

## 3. Thiết kế API Server (`apps/server`)

### 3.1. Phân quyền RBAC TOS-17 (`packages/auth/src/role.ts`)

Thêm allowlist độc lập (theo mẫu `MATERIAL_READ_ROLES` / `MESSAGE_TEMPLATE_READ_ROLES` — không copy `GRADING_*` hay `FINANCE_*`):

```ts
/**
 * Quyền đọc thống kê học vụ (dạng bài đúng/sai, biểu đồ phân tích lỗi sớm):
 * mở cho toàn bộ thành viên giảng dạy trong org (`teacher`, `owner`, `admin`,
 * `class_teacher`, `ta`). Allowlist fail-closed theo chuẩn TOS-17.
 */
export const ANALYTICS_READ_ROLES = [
	"teacher",
	"owner",
	"admin",
	"class_teacher",
	"ta",
] as const;

const ANALYTICS_READ_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
	class_teacher: true,
	ta: true,
};

export function canReadAnalytics(role: string | null | undefined): boolean {
	return typeof role === "string" && ANALYTICS_READ_ROLE_MAP[role] === true;
}
```

### 3.2. Route & Mount (`apps/server/src/routes/question-type-stats.ts`)

- Mount trong [kernel.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/kernel.ts#L6576-L6619):
  ```ts
  kernel.route("/analytics", questionTypeStatsRoutes(deps));
  ```
- Endpoint: **`GET /api/analytics/question-types`** (thừa hưởng `bootstrapMiddleware`, `kernelCtx`, Origin/session guard của `kernelRoutes`).
- Query params:
  - `studentId?` (string, trim, 1..128)
  - `classId?` (string, trim, 1..128)
  - `skill?` (`"all" | "reading" | "listening" | "grammar" | "vocabulary"`, mặc định `"all"`)
  - `mode?` (`"all" | "assignment" | "practice"`, mặc định `"all"`)
  - `period?` (`"7d" | "30d" | "90d" | "all"`, mặc định `"30d"`)
  - `sortBy?` (`"error_rate" | "error_count" | "total_questions"`, mặc định `"error_rate"`)
- Quy ước parse query param:
  ```ts
  function optionalQueryParam(raw: string | undefined): string | undefined {
  	if (raw === undefined || raw === "") return undefined;
  	return raw; // Chuỗi toàn khoảng trắng ("   ") giữ nguyên để Zod reject 400.
  }
  ```
- Guard trong handler:
  1. `const ctx = c.get("kernelCtx"); if (!ctx) return c.json({ error: "unauthorized" }, 401);`
  2. `if (ctx.role !== undefined && !canReadAnalytics(ctx.role)) return c.json({ error: "forbidden" }, 403);`
  3. Parse `questionTypeStatsQuerySchema.safeParse(...)`; fail → `return c.json({ error: "invalid query parameters", issues: parsed.error.issues }, 400)`.
  4. Gọi `loadQuestionTypeStats(deps.getDb(), ctx.orgId, parsed.data, getNow())`.
  5. `c.header("Cache-Control", "private, no-store");`
  6. Trả `404` nếu scope không thuộc `ctx.orgId`, ngược lại `200` JSON khớp `questionTypeStatsResponseSchema`.

### 3.3. Service (`apps/server/src/lib/question-type-stats-service.ts`)

#### Bước 1 — Scope & Cross-Org Guard (`404`)
- Nếu có `studentId`, select `{ id, name }` từ `student` với `and(eq(student.id, studentId), eq(student.orgId, orgId))`.
- Nếu có `classId`, select `{ id, name }` từ `classTable` với `and(eq(classTable.id, classId), eq(classTable.orgId, orgId))`.
- Gộp vào 1 `db.batch` khi truyền cả 2. Thiếu `student` → `{ ok: false, status: 404, error: "student not found" }`; thiếu `class` → `{ ok: false, status: 404, error: "class not found" }`.
- Xác định `scope.kind`:
  - Có cả `classId` + `studentId` → `"class_student"`
  - Chỉ `classId` → `"class"`
  - Chỉ `studentId` → `"student"`
  - Không có cả 2 → `"org"`

#### Bước 2 — Cửa sổ thời gian `period` theo giờ Việt Nam (UTC+7)
```ts
const PERIOD_DAYS: Record<Exclude<QuestionTypeStatsPeriod, "all">, number> = {
	"7d": 7,
	"30d": 30,
	"90d": 90,
};

function periodStartUtc(period: QuestionTypeStatsPeriod, now: Date): Date | null {
	if (period === "all") return null;
	const todayIso = vietnamTodayISO(now);
	const startIso = addDaysISO(todayIso, -(PERIOD_DAYS[period] - 1));
	return new Date(`${startIso}T00:00:00+07:00`);
}
```

#### Bước 3 — Học viên active trong lớp (chỉ khi `classId && mode !== "assignment"`)
- Query `enrollment`:
  ```ts
  const enrollmentConds = [
  	eq(enrollment.orgId, orgId),
  	eq(enrollment.classId, query.classId),
  	eq(enrollment.status, "active"),
  	notLike(enrollment.studentId, "demo-student:%"),
  ];
  if (query.studentId) {
  	enrollmentConds.push(eq(enrollment.studentId, query.studentId));
  }
  const activeRows = await db
  	.select({ studentId: enrollment.studentId })
  	.from(enrollment)
  	.where(and(...enrollmentConds));
  ```
- Lưu `activeStudentIds = [...new Set(activeRows.map((r) => r.studentId))]`.
- Nếu `activeStudentIds.length === 0` → bỏ qua nhánh `practice` (0 dòng, không phát query thừa).

#### Bước 4 — Truy vấn D1 tối thiểu, alias tường minh & chunk `inArray ≤ 50`

**Cột ĐƯỢC select:** `id`, `mode`, `testId`, `studentId`, `submittedAt`, `questionsSnapshot`, `answers`, `student.name`, `classAssignment.classId`, `classAssignment.title`, `classTable.name`, `assignmentPrompt.skill`, `assignmentPrompt.type`, `assignmentTest.title`, `assignmentTest.skill`.  
**Cột CẤM select (giảm I/O D1 & tránh overflow page):** `essay`, `passage`, `transcript`, `prompt`, `optionBankSnapshot`, `gradeFeedback`, `gradeScores`, `mediaKey`, `mediaName`, `mediaType`, `mediaSize`, `feedbackAudioKey`.

```ts
const D1_IN_ARRAY_CHUNK = 50;
const FETCH_LIMIT = MAX_ATTEMPTS_SCAN + 1; // 501 để phát hiện chính xác `truncated`
const skillFilterList =
	query.skill === "all" ? [...AUTO_GRADABLE_SKILLS] : [query.skill];

const submittedConds = [
	eq(quizAttempt.orgId, orgId),
	eq(quizAttempt.status, "submitted"),
	isNotNull(quizAttempt.submittedAt),
	notLike(quizAttempt.id, "demo-attempt:%"),
	notLike(quizAttempt.studentId, "demo-student:%"),
	ne(quizAttempt.questionsSnapshot, ""),
	ne(quizAttempt.questionsSnapshot, "[]"),
];
if (periodFrom) submittedConds.push(gte(quizAttempt.submittedAt, periodFrom));
if (query.studentId) submittedConds.push(eq(quizAttempt.studentId, query.studentId));

// Branch A — mode = 'assignment' (bao gồm cả Self Study Plan và Hybrid!)
const assignmentQuery =
	query.mode === "practice"
		? null
		: db
				.select({
					attemptId: sql<string>`${quizAttempt.id}`.as("attempt_id"),
					testId: sql<string | null>`${quizAttempt.testId}`.as("test_id"),
					studentId: sql<string>`${student.id}`.as("student_id"),
					studentName: sql<string>`${student.name}`.as("student_name"),
					submittedAt: quizAttempt.submittedAt,
					questionsSnapshot: quizAttempt.questionsSnapshot,
					answers: quizAttempt.answers,
					classId: sql<string>`${classAssignment.classId}`.as("class_id"),
					className: sql<string>`${classTable.name}`.as("class_name"),
					title: sql<string>`${classAssignment.title}`.as("assignment_title"),
					promptSkill: sql<string>`${assignmentPrompt.skill}`.as("prompt_skill"),
					promptType: sql<string>`${assignmentPrompt.type}`.as("prompt_type"),
				})
				.from(quizAttempt)
				.innerJoin(
					classAssignment,
					and(
						eq(classAssignment.id, quizAttempt.assignmentId),
						eq(classAssignment.orgId, orgId),
					),
				)
				.innerJoin(
					assignmentPrompt,
					and(
						eq(assignmentPrompt.id, classAssignment.promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.innerJoin(
					classTable,
					and(
						eq(classTable.id, classAssignment.classId),
						eq(classTable.orgId, orgId),
					),
				)
				.innerJoin(
					student,
					and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
				)
				.where(
					and(
						...submittedConds,
						eq(quizAttempt.mode, "assignment"),
						inArray(assignmentPrompt.skill, skillFilterList),
						...(query.classId ? [eq(classAssignment.classId, query.classId)] : []),
					),
				)
				.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id))
				.limit(FETCH_LIMIT);

// Branch B — mode = 'practice' (LEFT JOIN assignment_test giữ lại đề đã xóa testId IS NULL)
function buildPracticeQuery(studentIdChunk?: readonly string[]) {
	return db
		.select({
			attemptId: sql<string>`${quizAttempt.id}`.as("attempt_id"),
			testId: sql<string | null>`${quizAttempt.testId}`.as("test_id"),
			studentId: sql<string>`${student.id}`.as("student_id"),
			studentName: sql<string>`${student.name}`.as("student_name"),
			submittedAt: quizAttempt.submittedAt,
			questionsSnapshot: quizAttempt.questionsSnapshot,
			answers: quizAttempt.answers,
			testTitle: sql<string | null>`${assignmentTest.title}`.as("test_title"),
			testSkill: sql<string | null>`${assignmentTest.skill}`.as("test_skill"),
		})
		.from(quizAttempt)
		.leftJoin(
			assignmentTest,
			and(
				eq(assignmentTest.id, quizAttempt.testId),
				eq(assignmentTest.orgId, orgId),
			),
		)
		.innerJoin(
			student,
			and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
		)
		.where(
			and(
				...submittedConds,
				eq(quizAttempt.mode, "practice"),
				or(
					isNull(quizAttempt.testId),
					inArray(assignmentTest.skill, skillFilterList),
				),
				...(studentIdChunk
					? [inArray(quizAttempt.studentId, [...studentIdChunk])]
					: []),
			),
		)
		.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id))
		.limit(FETCH_LIMIT);
}
```

- Khi `query.classId` được truyền và `query.mode !== "assignment"`: chia `activeStudentIds` thành các chunk ≤ `D1_IN_ARRAY_CHUNK` (50), tạo 1 query `buildPracticeQuery(chunk)` mỗi chunk.
- Khi KHÔNG có `query.classId` và `query.mode !== "assignment"`: tạo 1 query `buildPracticeQuery()`.
- Chạy tất cả query (Branch A + các chunk Branch B) trong `db.batch([...])` (guard rỗng để không gọi `db.batch([])`).
- Gộp toàn bộ kết quả, kiểm tra `anyBranchHitLimit = results.some((rows) => rows.length > MAX_ATTEMPTS_SCAN)`, sort theo `submittedAt DESC, attemptId DESC`, tính `truncated = anyBranchHitLimit || merged.length > MAX_ATTEMPTS_SCAN`, cắt `selected = merged.slice(0, MAX_ATTEMPTS_SCAN)`.

> **Lưu ý hiệu năng edge case (`testId IS NULL`):** Nếu `query.mode !== "assignment"` và trong DB có nhiều bài Writing/Speaking practice đã xóa đề nhưng `questions_snapshot` không rỗng, nhánh `LEFT JOIN` vẫn bị chặn an toàn bởi `FETCH_LIMIT = 501` và sẽ lọc sạch ở Bước 6 nhờ `inferSkillFromQuestionTypes` (loại các dạng Writing/Speaking hoặc dạng mơ hồ). Không bao giờ trả 500 hoặc sai số liệu.

#### Bước 5 — Lazy Fallback cho Practice Legacy thiếu `q.type` (0 query trong 99.9% trường hợp)
- Duyệt `selected` sau khi safe-parse `questionsSnapshot`: chỉ thu thập `testId` của các row `mode === "practice" && testId !== null` có **ít nhất 1 câu** thiếu `type` (`!q.type?.trim()`).
- Nếu danh sách `missingTypeTestIds` rỗng → **0 query bổ sung**.
- Nếu không rỗng → chunk `inArray(assignmentTestPart.testId, slice)` ≤ 50, `INNER JOIN assignmentPrompt` (kẹp `orgId`), `ORDER BY position ASC`, lấy `prompt.type` của part đầu tiên làm `fallbackPromptType` (cùng cách `loadGradingQueue` lấy `firstPartByTestId`).

#### Bước 6 — Safe JSON Parse, Chấm bằng `gradeQuiz` & Tổng hợp
```ts
function safeParseQuestionsSnapshot(raw: string, attemptId: string):
	| { ok: true; questions: AssignmentQuestion[] }
	| { ok: false } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		console.warn(`[analytics] corrupt questions_snapshot JSON for ${attemptId}`);
		return { ok: false };
	}
	if (!Array.isArray(parsed)) {
		console.warn(`[analytics] non-array questions_snapshot for ${attemptId}`);
		return { ok: false };
	}
	// Tái sử dụng sanitizeAnswerSetKeys giống parseQuizQuestions (student.ts:435)
	// nhưng KHÔNG nuốt phần tử hỏng âm thầm thành [] nếu mảng không có object hợp lệ.
	const questions = parseQuizQuestions(raw, attemptId);
	if (questions.length === 0) return { ok: false };
	return { ok: true, questions };
}

function safeParseAnswersStrict(raw: string, attemptId: string):
	| { ok: true; answers: Record<string, string> }
	| { ok: false } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		console.warn(`[analytics] corrupt answers JSON for ${attemptId}`);
		return { ok: false };
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		console.warn(`[analytics] non-object answers JSON for ${attemptId}`);
		return { ok: false };
	}
	const answers: Record<string, string> = {};
	for (const [k, v] of Object.entries(parsed)) {
		if (typeof v === "string") answers[k] = v;
	}
	return { ok: true, answers };
}
```
> **Lưu ý:** Không tái sử dụng `parseQuizAnswers` trực tiếp vì [student.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/student.ts#L505-L519) trả `{}` khi JSON hỏng — nếu dùng thẳng sẽ biến toàn bộ câu hỏi của attempt lỗi thành `skipped`, làm lệch tỷ lệ lỗi.

Với mỗi row trong `selected`:
1. Gọi `safeParseQuestionsSnapshot` và `safeParseAnswersStrict`. Nếu 1 trong 2 `!ok` → `excluded.corrupt += 1; continue;`.
2. Tính `promptType`: với `assignment` dùng `row.promptType`; với `practice` dùng `fallbackTypeByTestId.get(row.testId) ?? ""`.
3. Gọi `isShadowingQuiz(questions, promptType || undefined)` → nếu `true`: `excluded.shadowing += 1; continue;`.
4. Gọi `effectiveTypes = inferQuestionTypes(questions, promptType)` (khớp chính xác [quiz-review.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/lib/quiz-review.ts#L314-L320)).
5. Xác định `skill`:
   - `assignment`: `row.promptSkill` (đã ép thuộc `AUTO_GRADABLE_SKILLS` ở SQL).
   - `practice` + `testSkill` có mặt: `row.testSkill`.
   - `practice` + `testId === null` (đề đã xóa): `inferSkillFromQuestionTypes(effectiveTypes)`. Nếu `null` → `excluded.unresolvedDeletedTest += 1; continue;`. Nếu `query.skill !== "all"` và `inferredSkill !== query.skill` → bỏ qua (không tính vào `unresolvedDeletedTest`).
6. Chấm điểm chính xác bằng `gradeQuiz(questions, answers, { promptType: isPractice ? (promptType || undefined) : (row.promptType || undefined) })` (giữ nguyên toàn bộ logic Kuhn unordered `answerSet`, `mcq_many`, `ALT_SEPARATOR`, `classify`).
7. Dựng `EvaluatedQuestionTypeAttempt` với:
   - `title`: với `assignment` dùng `row.title`; với `practice` dùng `row.testTitle ?? "Đề tự luyện đã xóa"`.
   - `classId`/`className`: với `assignment` lấy từ `classAssignment`/`classTable`; với `practice` là `null`.
   - `canOpenReview`: `!(row.mode === "practice" && row.testId === null)`.
   - `questions`: map từng câu `{ effectiveType: effectiveTypes[i] ?? promptType, verdict: grade.verdicts[i] ?? "skipped" }`.
8. Gọi `aggregateQuestionTypeStats(evaluated, { sortBy: query.sortBy, includeAtRiskStudents: !query.studentId })` và validate đầu ra bằng `questionTypeStatsResponseSchema.parse(...)`.

### 3.4. Ma trận HTTP Status & Ví dụ Payload JSON

| Tình huống | HTTP | Body |
| --- | --- | --- |
| Chưa đăng nhập | `401` | `{ "error": "unauthorized" }` |
| Role ngoài `ANALYTICS_READ_ROLES` | `403` | `{ "error": "forbidden" }` |
| Sai enum `skill`/`mode`/`period`/`sortBy`, `studentId`/`classId` toàn whitespace hoặc > 128 ký tự | `400` | `{ "error": "invalid query parameters", "issues": [...] }` |
| `studentId` hoặc `classId` không tồn tại / thuộc org khác | `404` | `{ "error": "student not found" \| "class not found" }` |
| Hợp lệ (kể cả org chưa có bài nào) | `200` | `QuestionTypeStatsResponse` (`Cache-Control: private, no-store`) |

**Ví dụ Response `200 OK`:**

```json
{
	"scope": {
		"kind": "class",
		"studentId": null,
		"studentName": null,
		"classId": "cls-ielts-60",
		"className": "IELTS Intensive 6.0",
		"classPracticeRule": null,
		"periodFrom": "2026-11-21T17:00:00.000Z"
	},
	"filters": {
		"classId": "cls-ielts-60",
		"skill": "all",
		"mode": "assignment",
		"period": "30d",
		"sortBy": "error_rate"
	},
	"scannedAttempts": 42,
	"truncated": false,
	"maxAttemptsScan": 500,
	"excludedAttempts": {
		"shadowing": 3,
		"corrupt": 0,
		"unresolvedDeletedTest": 0
	},
	"summary": {
		"totalAttempts": 39,
		"assignmentAttempts": 39,
		"practiceAttempts": 0,
		"totalStudents": 8,
		"totalQuestions": 312,
		"correctCount": 218,
		"wrongCount": 76,
		"skippedCount": 18,
		"errorCount": 94,
		"overallAccuracyRate": 69.9,
		"overallErrorRate": 30.1,
		"overallSkipRate": 5.8,
		"criticalTypeCount": 1,
		"warningTypeCount": 2,
		"weakestType": {
			"skill": "reading",
			"questionType": "tfng",
			"label": "True / False / Not Given",
			"errorRate": 48.0,
			"errorCount": 24,
			"totalQuestions": 50
		},
		"skillBreakdown": [
			{
				"skill": "reading",
				"label": "Reading",
				"totalQuestions": 180,
				"correctCount": 120,
				"wrongCount": 48,
				"skippedCount": 12,
				"errorCount": 60,
				"accuracyRate": 66.7,
				"errorRate": 33.3,
				"attemptCount": 22
			},
			{
				"skill": "listening",
				"label": "Listening",
				"totalQuestions": 132,
				"correctCount": 98,
				"wrongCount": 28,
				"skippedCount": 6,
				"errorCount": 34,
				"accuracyRate": 74.2,
				"errorRate": 25.8,
				"attemptCount": 17
			}
		]
	},
	"items": [
		{
			"key": "reading:tfng",
			"skill": "reading",
			"skillLabel": "Reading",
			"questionType": "tfng",
			"label": "True / False / Not Given",
			"totalQuestions": 50,
			"correctCount": 26,
			"wrongCount": 20,
			"skippedCount": 4,
			"errorCount": 24,
			"accuracyRate": 52.0,
			"errorRate": 48.0,
			"skipRate": 8.0,
			"attemptCount": 10,
			"studentCount": 8,
			"priorityLevel": "critical",
			"remediationHint": "Luyện phân biệt rõ FALSE (mâu thuẫn trực tiếp) với NOT GIVEN (không đủ dữ kiện), gạch chân từ hạn định (only, always, most).",
			"recentErrorAttempts": [
				{
					"attemptId": "att-901",
					"mode": "assignment",
					"title": "Cambridge 18 · Test 1 · Passage 1",
					"studentId": "st-1",
					"studentName": "Nguyễn Minh Anh",
					"classId": "cls-ielts-60",
					"className": "IELTS Intensive 6.0",
					"submittedAt": "2026-12-20T14:20:00.000Z",
					"correctCount": 2,
					"wrongCount": 3,
					"skippedCount": 0,
					"totalQuestions": 5,
					"errorRate": 60.0,
					"canOpenReview": true
				}
			]
		}
	],
	"insights": [
		{
			"kind": "top_weakness",
			"severity": "critical",
			"title": "Dạng bài yếu nhất: True / False / Not Given (Reading)",
			"description": "Sai/bỏ trống 24/50 câu (48.0%) qua 10 lượt làm của 8 học viên.",
			"action": "Luyện phân biệt rõ FALSE (mâu thuẫn trực tiếp) với NOT GIVEN (không đủ dữ kiện), gạch chân từ hạn định (only, always, most).",
			"skill": "reading",
			"questionType": "tfng"
		}
	],
	"atRiskStudents": [
		{
			"studentId": "st-1",
			"studentName": "Nguyễn Minh Anh",
			"totalQuestions": 25,
			"correctCount": 12,
			"wrongCount": 10,
			"skippedCount": 3,
			"errorCount": 13,
			"accuracyRate": 48.0,
			"errorRate": 52.0,
			"attemptCount": 4,
			"lastSubmittedAt": "2026-12-20T14:20:00.000Z",
			"weakestType": {
				"skill": "reading",
				"questionType": "tfng",
				"label": "True / False / Not Given",
				"errorRate": 75.0,
				"errorCount": 6,
				"totalQuestions": 8
			}
		}
	]
}
```

### 3.5. Danh sách Integration Tests (`apps/server/src/routes/question-type-stats.test.ts`)

1. Auth `401` khi không có session.
2. RBAC TOS-17: `teacher`, `owner`, `admin`, `class_teacher`, `ta` đều trả `200`; role lạ (`"guest"`) trả `403`.
3. Validation `400` cho `skill=writing`, `mode=bad`, `period=1y`, `sortBy=bad`, `studentId=%20%20`, `classId` dài > 128 ký tự.
4. Cross-org `404` khi `studentId` hoặc `classId` thuộc org khác hoặc không tồn tại.
5. Tính đúng verdict qua `gradeQuiz`: bao gồm `answerSet` unordered (Kuhn matching), `mcq_many` implicit clustering, `ALT_SEPARATOR` (`" / "`), `classify`, và `inferQuestionTypes` (câu TFNG/YNNG nằm trong prompt cloze).
6. Loại trừ `isShadowingQuiz`, loại trừ `demo-attempt:%` & `demo-student:%`; **bao gồm** Self Study Plan (`classStudyPackId IS NOT NULL`) và phần tự chấm của đề Hybrid (`writingPart IS NOT NULL`).
7. Lọc `classId`:
   - `mode=assignment` chỉ lấy bài lớp & Self Study Plan của lớp đó.
   - `mode=practice` chỉ lấy bài tự luyện của HV có `enrollment.status = 'active'` (loại `invited`, `removed`), kèm `classPracticeRule: "active_enrolled_students"`.
   - Truyền đồng thời `classId + studentId` (cả trường hợp HV active và HV đã `removed`).
8. Practice attempt `testId IS NULL`: suy luận được skill (`tfng`/`form`/`transform`) → vẫn tính thống kê với `title: "Đề tự luyện đã xóa"` và `canOpenReview: false`; dạng mơ hồ (`mcq`) → bỏ qua an toàn + tăng `excludedAttempts.unresolvedDeletedTest`.
9. Row có `questions_snapshot` hoặc `answers` JSON hỏng (kể cả chuỗi `"{"` hoặc mảng scalar `[1,2]`) → không crash `500`, các row hợp lệ vẫn tính đúng, `excludedAttempts.corrupt` tăng chính xác (không biến `answers` hỏng thành 100% skipped).
10. Biên múi giờ Việt Nam (UTC+7) với `deps.now`: bài nộp lúc `2026-12-14T16:59:59Z` (23:59 VN ngày 14) vs `17:00:00Z` (00:00 VN ngày 15) với `period=7d`.
11. Trần `MAX_ATTEMPTS_SCAN = 500` (cho phép inject option nội bộ `maxAttemptsScan` trong unit test service để chạy nhanh) trả `truncated: true`, `scannedAttempts: 500`, lấy đúng 500 bài mới nhất.
12. Lớp có `> 50` (vd 65) học viên active test chunking `inArray ≤ 50` không vượt trần bind variables D1.

---

## 4. Kiến trúc Frontend (`apps/web`)

### 4.1. React Query Repo (`apps/web/src/lib/repos/question-type-stats.ts`)

```ts
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
	type QuestionTypeStatsQuery,
	type QuestionTypeStatsResponse,
	questionTypeStatsResponseSchema,
} from "@teacher-os/api/question-type-stats-contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const questionTypeStatsBaseQueryKey = [
	"kernel",
	"analytics",
	"question-types",
] as const;

export const questionTypeStatsQueryKey = (
	params: Partial<QuestionTypeStatsQuery>,
) =>
	[
		...questionTypeStatsBaseQueryKey,
		{
			studentId: params.studentId ?? null,
			classId: params.classId ?? null,
			skill: params.skill ?? "all",
			mode: params.mode ?? "all",
			period: params.period ?? "30d",
			sortBy: params.sortBy ?? "error_rate",
		},
	] as const;

export function buildQuestionTypeStatsSearchString(
	params: Partial<QuestionTypeStatsQuery>,
): string {
	const search = new URLSearchParams();
	if (params.studentId) search.set("studentId", params.studentId);
	if (params.classId) search.set("classId", params.classId);
	if (params.skill && params.skill !== "all") search.set("skill", params.skill);
	if (params.mode && params.mode !== "all") search.set("mode", params.mode);
	if (params.period && params.period !== "30d") search.set("period", params.period);
	if (params.sortBy && params.sortBy !== "error_rate") {
		search.set("sortBy", params.sortBy);
	}
	const qs = search.toString();
	return qs ? `?${qs}` : "";
}

export async function fetchQuestionTypeStats(
	params: Partial<QuestionTypeStatsQuery>,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<QuestionTypeStatsResponse> {
	const qs = buildQuestionTypeStatsSearchString(params);
	const res = await fetch(`${baseUrl}/api/analytics/question-types${qs}`, {
		credentials: "include",
		signal,
	});
	if (!res.ok) {
		throw new HttpError(res.status, `Failed to load question-type stats: ${res.status}`);
	}
	return questionTypeStatsResponseSchema.parse(await res.json());
}

export function questionTypeStatsQueryOptions(
	params: Partial<QuestionTypeStatsQuery>,
	options?: { enabled?: boolean; baseUrl?: string },
) {
	return queryOptions({
		queryKey: questionTypeStatsQueryKey(params),
		queryFn: ({ signal }) =>
			fetchQuestionTypeStats(params, options?.baseUrl, signal),
		// Ghi đè mặc định `staleTime: Number.POSITIVE_INFINITY` của query-client.ts
		staleTime: 60_000,
		placeholderData: keepPreviousData,
		enabled: options?.enabled ?? true,
	});
}
```

### 4.2. URL Search Helper dùng chung ngoài `routes/`

Tạo `apps/web/src/components/analytics/question-type-stats-search.ts` để cả 3 route `/analytics`, `/students/$studentId`, `/classes/$classId` dùng chung mà **không** vi phạm [code-splitting-guard.test.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/code-splitting-guard.test.ts):
- `export interface QuestionTypeStatsFilterSearch { skill?: QuestionTypeStatsSkillFilter; mode?: QuestionTypeStatsMode; period?: QuestionTypeStatsPeriod; sortBy?: QuestionTypeStatsSort; }`
- `export function parseStatsFilterSearch(search: Record<string, unknown>): QuestionTypeStatsFilterSearch` (non-throw: giá trị lạ rơi về `undefined` theo tiền lệ `tuition/index.tsx`).
- `export function cleanStatsSearchParam<T extends string>(value: T | undefined, defaultValue: T): T | undefined` (loại bỏ giá trị mặc định khỏi URL để link gọn sạch).

### 4.3. Biểu đồ Recharts Lazy-Load (`apps/web/src/components/analytics/question-type-accuracy-chart.tsx`)

- **File DUY NHẤT import `recharts` (`^3.10.1`)** trong tính năng này, nạp qua `React.lazy()` + `<Suspense fallback={<ChartSkeleton />} />` bên trong `question-type-stats-panel.tsx`.
- **Dạng biểu đồ:** **Horizontal Stacked BarChart (`layout="vertical"`)** khớp trực tiếp thứ tự `items` từ trên xuống (mặc định: dạng sai nhiều nhất ở trên cùng).
  - Hiển thị tối đa `15` dạng đầu tiên (`MAX_CHART_ITEMS = 15`); nếu `items.length > 15`, hiển thị chú thích *"Đang hiển thị 15/N dạng đầu — xem đầy đủ ở bảng chi tiết bên dưới"*.
  - Toggle đơn vị ngay ở header card (nằm ngoài `role="img"` theo quy tắc ARIA trong [revenue-chart.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/tuition/revenue-chart.tsx#L153-L185)): `"%"` (Tỷ lệ %) | `"Số câu"` (Số lượng tuyệt đối).
  - 3 series xếp chồng theo thứ tự nhấn mạnh lỗi từ trái qua phải:
    1. `wrong` — `fill="var(--danger)"` (Sai)
    2. `skipped` — `fill="var(--warn)"` (Bỏ trống)
    3. `correct` — `fill="var(--success)"` (Đúng)
  - `isAnimationActive={false}` (tắt entrance animation theo chuẩn DESIGN.md của repo).
  - `role="img"` + `aria-label` tóm tắt (ví dụ: `"Biểu đồ phân bố đúng, sai và bỏ trống theo dạng bài, dạng sai nhiều nhất là True / False / Not Given với 48% sai"`) **chỉ bọc khối SVG biểu đồ**.
  - Custom Tooltip hiển thị rõ nhãn dạng bài + kỹ năng, Đúng / Sai / Bỏ trống (cả số câu lẫn `%`), tổng số câu, số lượt làm.
  - Click một cột gọi `onSelectItem(item.key)` để highlight và tự động mở rộng accordion dòng tương ứng ở bảng chi tiết.
  - Responsive `360px+`: giới hạn/rút gọn nhãn trục Y bằng CSS/tick formatter, bọc trong `min-w-0` tránh tràn ngang.

### 4.4. Component dùng chung (`apps/web/src/components/analytics/question-type-stats-panel.tsx`)

Props:
- `scope: { kind: "org" } | { kind: "student"; studentId: string } | { kind: "class"; classId: string }`
- `filters: QuestionTypeStatsFilterState` (bao gồm `classId?`, `studentId?` khi `scope.kind === "org"`, cùng `skill`, `mode`, `period`, `sortBy`)
- `onFiltersChange: (next: QuestionTypeStatsFilterState) => void`
- `classes?: ReadonlyArray<{ id: string; name: string }>` (dropdown Lớp ở `/analytics`)
- `students?: ReadonlyArray<{ id: string; name: string; classIds: readonly string[] }>` (dropdown Học viên ở `/analytics`, tự lọc theo lớp đang chọn)
- `returnSource: "analytics" | "student-stats" | "class-stats"`
- `onSelectStudent?: (studentId: string) => void` (chuyển sang `/students/$studentId?tab=stats` từ `atRiskStudents`)

Bố cục 7 khối theo thứ tự dọc:
1. **Thanh lọc + nút Làm mới (`refetch`):**
   - Scope selectors (chỉ hiện ở `/analytics`): Lớp học, Học viên.
   - Kỹ năng (`ChipFilter` hoặc `Select`): Tất cả / Reading / Listening / Grammar / Vocabulary.
   - Nguồn bài: Tất cả / Bài tập lớp / Tự luyện (ở `scope.kind === "class"`, mặc định là `"assignment"` — `"Bài tập lớp"`, ghi rõ nhãn `"Tất cả (gồm tự luyện HV lớp)"` và `"Chỉ tự luyện HV lớp"`).
   - Thời gian: `7 ngày` / `30 ngày` / `90 ngày` / `Toàn bộ`.
   - Sắp xếp: `Tỷ lệ sai (cao → thấp)` / `Số câu sai (nhiều → ít)` / `Số câu làm (nhiều → ít)`.
2. **Banner ngữ cảnh (hiển thị có điều kiện):**
   - `truncated === true` → `<Alert>` nhắc số liệu đang tính trên **500 lượt nộp gần nhất**.
   - `scope.kind === "class" && filters.mode !== "assignment"` → `<Alert>` giải thích bài tự luyện được tính cho các học viên đang học (`active`) trong lớp.
   - `excludedAttempts.corrupt > 0` → dòng chú thích nhỏ trong footer metadata (không gây hoang mang nhưng minh bạch).
3. **4 KPI Tiles (`StatCard`) + Dải kỹ năng (`skillBreakdown`):**
   - *Tổng câu đã làm* (`sub`: số bài nộp & số HV).
   - *Tỷ lệ đúng chung* (`%`, `sub`: `correct/total` câu, `skipped` câu bỏ trống).
   - *Dạng sai nhiều nhất* (tên dạng + `%` sai, `hot` khi `priorityLevel === "critical"`, `"Chưa đủ mẫu"` nếu `weakestType === null`).
   - *Dạng cần can thiệp sớm* (`criticalTypeCount`, `hot={criticalTypeCount > 0}`, `sub`: `${warningTypeCount} dạng cần củng cố`).
   - Khi `skill === "all"` và `skillBreakdown.length >= 2`: dải chip/card tóm tắt `%` đúng theo từng kỹ năng, click chip lọc nhanh kỹ năng đó.
4. **Nhận diện sớm & Đề xuất can thiệp (`insights`):** Card hiển thị 1–4 đề xuất có `Badge` theo `severity` (`critical` / `warning` / `info`), tiêu đề, số liệu ngắn và hành động sư phạm gợi ý.
5. **Biểu đồ phân bố Đúng / Sai / Bỏ trống:** `<Suspense fallback={<ChartSkeleton />}><QuestionTypeAccuracyChart ... /></Suspense>`.
6. **Bảng chi tiết theo dạng bài + Drill-down nội tuyến (`recentErrorAttempts`):**
   - Cột: `Dạng bài` (kèm `Tag` kỹ năng), `Mức ưu tiên` (`Badge`: Cần can thiệp / Cần củng cố / Ổn định / Ít dữ liệu), `Tỷ lệ sai` (`tabular-nums`, đậm), `Đúng / Sai / Bỏ trống`, `Tổng câu` (kèm số lượt làm), `Gợi ý xử lý`.
   - Bấm mở rộng dòng (Accordion inline, `aria-expanded`) hiển thị top 5 `recentErrorAttempts` lấy sẵn từ cùng response (0 gọi thêm API).
   - Khi `attempt.canOpenReview === true` → `<Link to="/grading/$attemptId" params={{ attemptId }} search={{ from: returnSource }}>Xem bài làm</Link>`. Khi `false` → hiển thị badge `"Đề đã xóa"` (không gắn link).
7. **Học viên cần chú ý sớm (`atRiskStudents`):** Chỉ hiện ở scope lớp và toàn trung tâm khi `atRiskStudents.length > 0`. Liệt kê tên học viên, tỷ lệ đúng/sai, dạng yếu nhất, link nhanh sang `/students/$studentId?tab=stats`.
8. **Trạng thái Loading / Empty / Error:**
   - Loading: skeleton giữ khung để tránh giật layout (khi đổi filter dùng `placeholderData` + làm mờ nhẹ kèm indicator).
   - Empty: nêu rõ chưa có bài Reading/Listening/Grammar/Vocabulary đã nộp trong khoảng lọc, kèm nút *"Xem toàn bộ thời gian"* / *"Xóa bộ lọc"*.
   - Error: xử lý `401` qua `reauth`; lỗi khác hiển thị thông báo tiếng Việt thân thiện + nút *"Thử lại"*.

### 4.5. Ba điểm vào, Đồng bộ URL & Lazy Fetch

| Điểm vào | File route | Mặc định `mode` | Query params trên URL | Lazy fetch / Lazy chunk |
| --- | --- | --- | --- | --- |
| **`/analytics`** | `apps/web/src/routes/_auth/analytics.tsx` | `"all"` | `classId?`, `studentId?`, `skill?`, `mode?`, `period?`, `sortBy?` | Fetch ngay khi vào route; chỉ export `validateAnalyticsSearch` và `Route`. Khi đổi `classId` mà `studentId` không thuộc lớp mới → tự reset `studentId`. |
| **`/students/$studentId?tab=stats`** | [students/$studentId.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/_auth/students/$studentId.tsx) | `"all"` | `tab?`, `skill?`, `mode?`, `period?`, `sortBy?` | Render `<QuestionTypeStatsPanel />` **chỉ bên trong `{tab === "stats" && ...}`** → **0 request nền và 0 tải Recharts** khi mở `profile`/`history`/`tuition`/`assign`. |
| **`/classes/$classId?tab=stats`** | [classes/$classId.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/_auth/classes/$classId.tsx) | `"assignment"` | `tab?`, `assignmentId?`, `skill?`, `mode?`, `period?`, `sortBy?` | Render `<QuestionTypeStatsPanel />` **chỉ bên trong `{tab === "stats" && ...}`** → **0 request nền và 0 tải Recharts** khi chưa mở tab `stats`. Giữ nguyên `LEGACY_TAB_VALUES` (`sessions`/`assignments`/`study-pack`) không normalize URL. |

**Chi tiết đồng bộ nhỏ ở các file layout & grading:**
- [sidebar.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/layout/sidebar.tsx):
  - Thêm mục `{ key: "analytics", label: "Thống kê", icon: BarChart3, href: "/analytics" }` vào cuối nhóm `"IELTS"` (sau `"Từ vựng"`). Icon `BarChart3` đã được import sẵn ở dòng 7.
  - Thêm `"/analytics": "analytics"` vào `ACTIVE_KEY_BY_PREFIX`.
  - **KHÔNG** thêm `"analytics"` vào `FINANCE_NAV_KEY_MAP` (để `ta` và `class_teacher` truy cập được theo TOS-17).
  - `command-search/search-index.ts` tự động lấy từ `teacherNavForViewer`, nên `"Thống kê"` tự hiện trong `⌘K` mà không cần sửa `search-index.ts`.
- [app-shell.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/layout/app-shell.tsx):
  - Thêm `"/_auth/analytics": ["Thống kê"]` và `"/_auth/analytics/": ["Thống kê"]` vào `ROUTE_CRUMBS`.
- [routes-matcher.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes-matcher.ts):
  - Thêm `"/analytics": true` vào `VALID_EXACT_ROUTES`.
- [grading/$attemptId.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/_auth/grading/$attemptId.tsx):
  - Mở rộng `GradingReturnSource` thêm `"analytics" | "student-stats" | "class-stats"`.
  - Thêm 3 nhánh trong `renderBackLink`:
    - `from === "analytics"` → `<Link to="/analytics">Về thống kê</Link>`
    - `from === "student-stats"` → `<Link to="/students/$studentId" params={{ studentId }} search={{ tab: "stats" }}>Về thống kê học viên</Link>`
    - `from === "class-stats" && submission.classId` → `<Link to="/classes/$classId" params={{ classId }} search={{ tab: "stats" }}>Về thống kê lớp</Link>`
- Giữ local state `useState` + `useEffect` sync với `search.tab` ở `$studentId.tsx` và `$classId.tsx` đồng thời gọi `navigate(..., replace: true)` trong `handleTabChange` để đảm bảo tương thích với `routerMock()` trong unit test.

### 4.6. Kết quả rà soát tác động lên test hiện hữu

| File test | Kết quả rà soát thực tế | Hành động Đợt 2B |
| --- | --- | --- |
| [code-splitting-guard.test.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/code-splitting-guard.test.ts) | PASS nếu route chỉ export `Route` và `validate*Search`. | Đưa helper URL dùng chung ra `components/analytics/question-type-stats-search.ts`. |
| [routes-matcher.test.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes-matcher.test.ts) | **Sẽ GÃY drift guard** (`routeTree.gen.ts`) nếu thiếu `"/analytics"` trong `routes-matcher.ts`. | Thêm `"/analytics": true` ở `routes-matcher.ts` và thêm `"/analytics"` vào `validStaticRoutes`. |
| [sidebar.test.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/layout/sidebar.test.tsx) | Không gãy test cũ (`TEACHER_NAV v2` chỉ check `groupByKey.vocab === "IELTS"`, không assert độ dài). | Bổ sung test cho mục `"Thống kê"`, `teacherNavForViewer(false)` vẫn có `"analytics"`, và `teacherActiveKey("/analytics")` + `"/teacher/analytics"`. |
| [app-shell.test.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/layout/app-shell.test.tsx) | Không gãy test cũ. | Bổ sung test breadcrumb `"Thống kê"` cho `/_auth/analytics`. |
| [search-index.test.ts](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/components/command-search/search-index.test.ts) | Không gãy (so sánh động với `TEACHER_NAV`). | Giữ nguyên. |
| [classes/$classId.test.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/_auth/classes/$classId.test.tsx#L170-L177) | **Sẽ GÃY** vì dòng 170 assert exact mảng 6 tab! | Cập nhật mảng thành 7 tab (thêm `"Thống kê"` sau `"Từ vựng"`, trước `"Ghi chú"`) + thêm test `?tab=stats` và test 0 gọi API `/api/analytics/question-types` khi chưa mở tab `stats`. |
| [students/$studentId.test.tsx](file:///data/projects/teacher-os-feat-question-type-stats/apps/web/src/routes/_auth/students/$studentId.test.tsx) | Không gãy test cũ (không có exact tab array). | Thêm test `?tab=stats` và test 0 gọi API `/api/analytics/question-types` khi ở tab `profile`/`assign`. |
| `apps/e2e/specs/` (`sidebar-collapse.spec.ts`, `global-search.spec.ts`, `404-branded-status.spec.ts`, `account-role-separation.spec.ts`) | Không có spec nào hardcode số lượng mục trong nhóm `IELTS`. | Không cần sửa spec cũ. |

---

## 5. Kế hoạch chia pha triển khai, File Ownership & Rủi ro / Pitfalls

### 5.1. Chia pha triển khai & Verification Gates

- **Đợt 2A — Contracts, RBAC & Server API + Tests:**
  - Triển khai `ANALYTICS_READ_ROLES`/`canReadAnalytics`, `question-type-stats-contracts.ts`, `question-type-stats-service.ts`, route `question-type-stats.ts`, mount 1 dòng vào `kernel.ts`, kèm đầy đủ unit/integration tests.
  - **Verification Gate:**
    ```bash
    pnpm --filter @teacher-os/auth test && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm check-types && pnpm exec biome check .
    ```
- **Đợt 2B — Web Repo, Lazy Recharts Chart, Shared Panel, 3 Routes & Tests:**
  - Triển khai repo React Query, helper search URL ngoài `routes/`, chart Recharts lazy-load, panel dùng chung, route `/analytics`, tab `stats` ở `$studentId` và `$classId`, back-link ở `/grading/$attemptId`, cập nhật `sidebar.tsx`, `app-shell.tsx`, `routes-matcher.ts` cùng toàn bộ unit tests.
  - Lưu ý: `apps/web/src/routeTree.gen.ts` là file gitignored, tự sinh khi chạy `vite dev` / `vite build`.
  - **Verification Gate:**
    ```bash
    pnpm --filter web check-types && pnpm --filter web test && pnpm --filter web build && pnpm exec biome check .
    ```
    Xác nhận thư mục `apps/web/dist/assets/` có chunk riêng cho `question-type-accuracy-chart` / `recharts` (không nằm trong entry bundle).
- **Đợt 2C — E2E Spec lẻ & Full Release Gate:**
  - Viết `apps/e2e/specs/question-type-accuracy-stats.spec.ts` kiểm thử end-to-end:
    1. Giáo viên bấm mục `"Thống kê"` trên Sidebar vào `/analytics`, thấy KPI + biểu đồ + bảng sắp xếp dạng sai nhiều → ít.
    2. Lọc theo kỹ năng, nguồn bài, thời gian, lớp, học viên và reload trang giữ nguyên filter trên URL.
    3. Mở `/classes/$classId?tab=stats` thấy mặc định `mode = 'assignment'`, chuyển sang `'all'` thấy kèm bài tự luyện của HV active.
    4. Mở `/students/$studentId?tab=stats` xác minh 0 request `/api/analytics/question-types` trước khi mở tab, mở tab thấy thống kê, drill-down sang `/grading/$attemptId` rồi bấm quay lại đúng tab `stats`.
    5. Xác minh bài `shadowing` bị loại trừ và tài khoản `ta` đọc được `/analytics` (TOS-17).
  - **Verification Gate:** chạy spec E2E lẻ + full CI (`pnpm exec biome check . && pnpm check-types && pnpm test && pnpm build`).

### 5.2. Bảng File Ownership (không trùng lặp giữa 2A / 2B / 2C)

| File | Đợt | Loại | Trách nhiệm chính |
| --- | --- | --- | --- |
| `packages/auth/src/role.ts` | 2A | Sửa | Thêm `ANALYTICS_READ_ROLES` & `canReadAnalytics`. |
| `packages/auth/src/role.test.ts` | 2A | Sửa | Unit test allowlist `canReadAnalytics`. |
| `packages/api/src/question-type-stats-contracts.ts` | 2A | Tạo mới | Zod query/response schemas, constants, canonical type wrapper, priority, comparator, remediation hints, pure aggregation engine & insights. |
| `packages/api/src/question-type-stats-contracts.test.ts` | 2A | Tạo mới | Unit test toàn bộ hàm thuần & Zod schema. |
| `apps/server/src/lib/question-type-stats-service.ts` | 2A | Tạo mới | Org/404 guard, VN window, D1 queries an toàn (`LIMIT 501`, chunk ≤ 50, alias tường minh), safe JSON parse, `gradeQuiz` + `inferQuestionTypes` + `isShadowingQuiz`. |
| `apps/server/src/routes/question-type-stats.ts` | 2A | Tạo mới | Hono router `GET /question-types` (validate 400, auth 401/403, `no-store`). |
| `apps/server/src/routes/question-type-stats.test.ts` | 2A | Tạo mới | Integration test đủ 12 kịch bản ở mục 3.5. |
| `apps/server/src/routes/kernel.ts` | 2A | Sửa | Mount `kernel.route("/analytics", questionTypeStatsRoutes(deps))` (1 dòng). |
| `apps/web/src/lib/repos/question-type-stats.ts` | 2B | Tạo mới | Fetcher + queryKey + `questionTypeStatsQueryOptions` (`staleTime: 60_000`). |
| `apps/web/src/lib/repos/question-type-stats.test.ts` | 2B | Tạo mới | Test build URL query string, Zod parse & xử lý lỗi HTTP. |
| `apps/web/src/components/analytics/question-type-stats-search.ts` | 2B | Tạo mới | Helper parse/serialize filter URL dùng chung ngoài `routes/`. |
| `apps/web/src/components/analytics/question-type-accuracy-chart.tsx` | 2B | Tạo mới | Horizontal Stacked BarChart (file duy nhất import `recharts`), lazy-loaded. |
| `apps/web/src/components/analytics/question-type-accuracy-chart.test.tsx` | 2B | Tạo mới | Unit test chart (stub `ResizeObserver`), toggle `%`/`Số câu`, empty state, ARIA. |
| `apps/web/src/components/analytics/question-type-stats-panel.tsx` | 2B | Tạo mới | Dashboard panel dùng chung (filters, KPI, insights, Suspense chart, bảng + accordion drill-down, at-risk students). |
| `apps/web/src/components/analytics/question-type-stats-panel.test.tsx` | 2B | Tạo mới | Test các state loading/empty/error/truncated, sort, accordion, `canOpenReview: false`. |
| `apps/web/src/routes/_auth/analytics.tsx` | 2B | Tạo mới | Trang `/analytics` toàn trung tâm, đồng bộ URL search params. |
| `apps/web/src/routes/_auth/analytics.test.tsx` | 2B | Tạo mới | Unit test route `/analytics` & reset `studentId` khi đổi lớp. |
| `apps/web/src/routes/_auth/students/$studentId.tsx` | 2B | Sửa | Thêm tab `stats`, URL sync, lazy render panel. |
| `apps/web/src/routes/_auth/students/$studentId.test.tsx` | 2B | Sửa | Test `?tab=stats` và 0 gọi API khi chưa mở tab `stats`. |
| `apps/web/src/routes/_auth/classes/$classId.tsx` | 2B | Sửa | Thêm tab `stats` (mặc định `mode = 'assignment'`), URL sync, lazy render panel. |
| `apps/web/src/routes/_auth/classes/$classId.test.tsx` | 2B | Sửa | Cập nhật exact tab list dòng 170 + test `?tab=stats` và lazy fetch. |
| `apps/web/src/routes/_auth/grading/$attemptId.tsx` | 2B | Sửa | Mở rộng `GradingReturnSource` thêm `"analytics" \| "student-stats" \| "class-stats"`. |
| `apps/web/src/components/layout/sidebar.tsx` | 2B | Sửa | Thêm mục `"Thống kê"` vào nhóm `IELTS` + `ACTIVE_KEY_BY_PREFIX`. |
| `apps/web/src/components/layout/sidebar.test.tsx` | 2B | Sửa | Test mục `"Thống kê"`, TOS-17 & `teacherActiveKey`. |
| `apps/web/src/components/layout/app-shell.tsx` | 2B | Sửa | Thêm `ROUTE_CRUMBS` cho `/_auth/analytics`. |
| `apps/web/src/components/layout/app-shell.test.tsx` | 2B | Sửa | Test breadcrumb `"Thống kê"`. |
| `apps/web/src/routes-matcher.ts` | 2B | Sửa | Thêm `"/analytics": true` vào `VALID_EXACT_ROUTES`. |
| `apps/web/src/routes-matcher.test.ts` | 2B | Sửa | Thêm `"/analytics"` vào `validStaticRoutes` (drift guard). |
| `apps/e2e/specs/question-type-accuracy-stats.spec.ts` | 2C | Tạo mới | E2E flow end-to-end cho cả 3 điểm vào, lazy fetch, filter URL, shadowing & TA. |

### 5.3. Danh sách rủi ro & pitfalls đã kiểm chứng từ codebase

1. **D1 `db.batch()` đụng tên cột trùng (`id`, `name`, `title`, `type`, `skill`):** D1 flatten row theo `Object.keys`, dẫn đến ghi đè âm thầm nếu không alias. Mọi cột trùng bắt buộc dùng `sql<...>.as("...")` tường minh.
2. **D1 giới hạn 100 bind variables:** Mọi `inArray(...)` (`activeStudentIds`, `missingTypeTestIds`) bắt buộc chunk ≤ `50` (`D1_IN_ARRAY_CHUNK = 50`).
3. **`routes-matcher.ts` & drift guard:** Quên thêm `"/analytics": true` sẽ khiến reload trực tiếp `/teacher/analytics` trả HTTP `404` và làm fail `routes-matcher.test.ts`.
4. **`code-splitting-guard.test.ts`:** Route file chỉ được export `Route` và `validate*Search` (+ allowlist cố định). Mọi helper URL/UI dùng chung phải đặt ngoài `apps/web/src/routes/`.
5. **`classes/$classId.test.tsx:170`:** Đang assert mảng exact 6 tab (`["Buổi học & luyện tập", "Học viên", "Giáo trình", "Tài liệu chung", "Từ vựng", "Ghi chú"]`). Bắt buộc cập nhật cùng Đợt 2B.
6. **`router-mock.tsx` trong unit test web:** `routerState.navigate` chỉ là `vi.fn()` không tự cập nhật `routerState.search`. Route `$studentId.tsx` và `$classId.tsx` phải giữ local `useState` + `useEffect` sync với `search.tab` để thao tác click tab trong test hoạt động thật.
7. **`query-client.ts` đặt `staleTime: Number.POSITIVE_INFINITY` toàn cục:** Phải override `staleTime: 60_000` trong `questionTypeStatsQueryOptions`, nếu không số liệu sẽ bị cache vô hạn khi học viên mới nộp bài.
8. **Token CSS Recharts trong `globals.css`:** Chỉ có `--chart-1` và `--chart-2` (không tồn tại `--chart-3`/`--chart-4`). Bắt buộc dùng `--danger`, `--warn`, `--success` đã được kiểm duyệt tương phản cho cả light/dark mode.
9. **Practice attempt có `testId IS NULL` trả `400` trên `GET /api/grading/:attemptId`:** `loadAutoGradableAttempt` ([grading.ts:1612](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/grading.ts#L1612)) reject khi thiếu `assignment_test`. Bắt buộc phát `canOpenReview: false` để UI không render link chết.
10. **JSON hỏng trong `answers` không được ép thành `{}`:** Nếu dùng thẳng `parseQuizAnswers` ([student.ts:505](file:///data/projects/teacher-os-feat-question-type-stats/apps/server/src/routes/student.ts#L505)), attempt lỗi sẽ bị tính thành 100% `skipped` làm méo biểu đồ. Phải dùng `safeParseAnswersStrict`, bỏ qua row hỏng + log warn + tăng `excludedAttempts.corrupt`.
11. **`canonicalizePracticeType` chưa nhận `"grammar"`/`"vocabulary"`:** Bắt buộc gọi qua wrapper `canonicalizeQuestionStatType` và giữ khóa nhóm `(skill, questionType)` để không trộn lỗi MCQ Reading với MCQ Grammar/Listening/Vocabulary.
12. **jsdom thiếu `ResizeObserver` khi unit test Recharts:** Cần stub `ResizeObserver` (hoặc mock `ResponsiveContainer` theo tiền lệ `assign-class-prompt-modal.test.tsx` / `command-search.test.tsx`) trong `question-type-accuracy-chart.test.tsx`.
