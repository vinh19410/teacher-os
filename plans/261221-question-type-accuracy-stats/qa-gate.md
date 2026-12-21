# Báo cáo Quality Gate độc lập (Đợt 3 — RAM-Safe) — Thống kê dạng bài học viên làm đúng/sai & Biểu đồ phân tích lỗi sớm

- **Feature / Nhánh:** `feat/question-type-accuracy-stats`
- **Commit kiểm định (`HEAD`):** `863bc611` (nền `origin/develop @ 4f03370b`, `39` files thay đổi, `+12,983 / -28`)
- **Worktree cô lập:** `/data/projects/teacher-os-feat-question-type-stats`
- **Người thực hiện QA:** Trang (Test Architect) — Đợt 3 độc lập, chạy tuần tự tiết kiệm RAM (`node v24.24.0`, Vitest `--maxWorkers=1`)
- **Ngày kiểm định:** `2026-12-21`
- **Phạm vi tuân thủ:** `0` sửa code sản phẩm/test, `0` commit/push, không chạm `/data/projects/teacher-os`, không chạy full suite/full E2E, không chạy `pnpm --filter web build` riêng lẻ (dùng bản build của E2E preview).
- **Phán quyết chính thức:** **`PASS`**

---

## Tóm tắt điều hành

| Hạng mục | Kết quả | Bằng chứng chính |
|---|---|---|
| Đối chiếu `reconciliation.md` | **10/10 PASS** | Khóa `${skill}:${questionType}`, `incorrectCount` / `incorrect_desc`, ngưỡng ưu tiên, insights deterministic, `atRiskStudents`, drill-down, lọc `active` cả 2 nhánh, 3 điểm vào, 0 migration, `data-testid` |
| Đối chiếu `po-spec.md` (`AC-01`..`AC-18`) | **18/18 PASS** | 100% đáp ứng (ghi chú `reconciliation.md §1` ghi đè chuẩn cho `AC-14` về `testId IS NULL`) |
| Kiểm toán Security / D1 / RBAC TOS-17 / A11y / 0 Migration / 0 PII | **PASS** | `git diff origin/develop..HEAD -- packages/db` rỗng; `ANALYTICS_READ_ROLES` fail-closed; cross-org `404`; `inArray` chunk ≤ `50`; `LIMIT 501`; `0` hex cứng; `1` vùng `aria-live="polite"`; `0` PII thật |
| Kiểm thử đơn vị, tích hợp & drift guards (`--maxWorkers=1`) | **5/5 gói PASS** | `auth` (`37/37`), `api` (`17/17`), `server` (`11/11`), `lms` (`8 files / 70/70`), `web` mục tiêu (`12 files / 231/231`) |
| `check-types` (5 packages tuần tự) | **5/5 PASS** | `@teacher-os/api`, `server`, `web`, `lms`, `e2e` — exit `0` |
| `biome check` (42 files, read-only) | **PASS** | `0` error (`1` warning có sẵn ngoài phạm vi tại `apps/web/src/routes/_auth/grading/index.test.tsx:1607`) |
| E2E mục tiêu + xuất POT | **1/1 PASS** | `specs/question-type-accuracy-stats.spec.ts` pass (`21.8s`, tổng `1.2m`), xuất đủ `18/18` PNG (`1.5M`) |
| Tách chunk lazy Recharts | **PASS** | `BarChart-D9XjCmVd.js` (`358K`) tách riêng; `0` tham chiếu `BarChart` trong entry `index-C8veIV_K.js` (`501K`) |
| Duyệt trực quan bộ ảnh POT | **18/18 PASS** | 3 điểm vào × 3 viewport (`1440×900`, `768×1024`, `375×812`) × Light/Dark, duyệt theo 6 lô × 3 ảnh (`MediaResolution: "low"`) |
| Phát hiện (`P0 / P1 / P2 / P3`) | **0 / 0 / 0 / 3** | Chỉ có 3 ghi nhận `P3` không chặn phát hành |

---

## 1. Ma trận truy vết yêu cầu (Traceability Matrix)

### 1.1. Đối chiếu 10/10 quyết định trong `reconciliation.md`

| # | Quyết định (`reconciliation.md`) | Kết quả | Bằng chứng mã nguồn / kiểm thử |
|---|---|---|---|
| 1 | Khóa nhóm `${skill}:${questionType}` & đề `practice` đã xóa (`testId IS NULL`) | **PASS** | `packages/api/src/question-type-stats-contracts.ts` dùng `key = "${attempt.skill}:${canonicalType}"`, `inferSkillFromQuestionTypes`, `DELETED_TEST_TITLE = "Đề đã xóa"`. `apps/server/src/lib/question-type-stats-service.ts:575-626` tổng hợp đề đơn nghĩa với `canOpenReview: false` và đếm đề mơ hồ vào `excludedAttempts.unresolvedDeletedTest` (0 lỗi `500`). Verify: `server` test #9. |
| 2 | Trường `incorrectCount`, `sortBy` (`incorrect_desc` mặc định / `error_rate_desc`), công thức bất biến | **PASS** | `question-type-stats-contracts.ts` thống nhất `incorrectCount = wrongCount + skippedCount`, tie-break `incorrectCount/errorRate → totalQuestions → skill → label`, `accuracyRate + errorRate === 100.0`, `skipRate`, `skippedShare`, `errorPattern`. Verify: `api` contract tests (`17/17`). |
| 3 | Enum `priority` (`urgent`, `watch`, `stable`, `insufficient_data`) & KPI #3 `topWeakness` | **PASS** | `QUESTION_TYPE_PRIORITIES`, `classifyQuestionTypePriority` (`<5` ít dữ liệu; `>=40` hoặc `>=30 && incorrectCount>=10` urgent; `>=20` watch; `<20` stable), `summary.urgentTypeCount/watchTypeCount/atRiskStudentCount/topWeakness` (`null` khi `incorrectCount === 0`). Verify: `api` contract tests. |
| 4 | Khối `insights` 100% deterministic (tối đa 3 khuyến nghị, 0 AI) | **PASS** | `buildQuestionTypeInsights` trong `question-type-stats-contracts.ts` (3 trạng thái `action_needed` / `all_stable` / `insufficient_data`, `diagnosisLabel`, `actionHint`, kèm `summary.skillBreakdown`). Verify: `api` + `server` test #14-15. |
| 5 | `atRiskStudents` (tối đa 15, giữ `atRiskStudentCount` tổng, `classNames` active) | **PASS** | Trả `[]` và `atRiskStudentCount = 0` khi có `studentId`; lọc `totalQuestions >= 5 && (errorRate >= 35 || hasUrgentType)`; `urgent`/`watch`; `MAX_AT_RISK_STUDENTS = 15`; `loadActiveStudentClassNames` chunk `50`. Verify: `api` + `server` test #14-15. |
| 6 | Drill-down `recentAttempts` (tối đa 10) & mở rộng `GradingReturnSource` | **PASS** | Sắp lỗi trước rồi `submittedAt DESC, attemptId DESC`, có `isStudyPack`, `canOpenReview`. `apps/web/src/routes/_auth/grading/$attemptId.tsx:74-165` thêm `"student-stats" | "class-stats" | "analytics"` + `classId` tùy chọn, giữ nguyên 4 giá trị cũ (`grading`, `class`, `student`, `study-pack`). Verify: `grading/index.test.tsx`, E2E Flow 3. |
| 7 | Chính sách `classId` + `enrollment.status = 'active'` trên CẢ Branch A & Branch B | **PASS** | `question-type-stats-service.ts:283-530` kiểm tra cross-org `404` trước, lấy `activeStudentIds` (`enrollment.status = 'active'`, loại `demo-student:%`), truyền `activeStudentChunks` (≤ `50`) vào cả `buildAssignmentQuery` và `buildPracticeQuery`. UI `/classes/$classId?tab=stats` mặc định `mode = "assignment"`, dropdown lấy từ `cls.studentIds` (`apps/web/src/lib/repos/classes.ts:97`, active-only). Verify: `server` test #8, #13; `classes/$classId.test.tsx`. |
| 8 | 3 điểm vào, Sidebar không đưa vào `FINANCE_NAV_KEY_MAP`, Recharts lazy, CTA `/assignments` | **PASS** | `students/$studentId.tsx` (tab `stats` sau `assign`), `classes/$classId.tsx` (tab `stats` sau `roster`, 7 tab), `sidebar.tsx` (`analytics` cuối nhóm `IELTS`, không nằm trong `FINANCE_NAV_KEY_MAP`), `app-shell.tsx` (`ROUTE_CRUMBS`), đồng bộ `routes-matcher.ts` (`apps/web` & `apps/lms`). `question-type-accuracy-chart.tsx` là file analytics duy nhất import `recharts`, `React.lazy()`, `isAnimationActive={false}`, thứ tự `Sai → Bỏ trống → Đúng`, `role="img"` chỉ bọc chart. `buildPracticeSearchLink` khớp `SKILLS` preset labels, bỏ `q` khi `other`/không khớp, không ép `status=ready`. |
| 9 | 0 DB migration, TOS-17, D1 Safety, cache `60_000`, tách search helper | **PASS** | `git diff origin/develop..HEAD -- packages/db` rỗng; `ANALYTICS_READ_ROLES` / `canReadAnalytics`; `kernel.ts:6609`; alias `.as(...)` tường minh; cột tối thiểu; chunk ≤ `50`; `LIMIT 501`; `safeParseAnswersStrict`; UTC+7 (`periodStartUtc` + `deps.now`); `Cache-Control: private, no-store`; `staleTime: 60_000` + `keepPreviousData`; search helper nằm ngoài `apps/web/src/routes/`. |
| 10 | Chuẩn hóa `data-testid` dòng chi tiết theo `item.key` & tách desktop/mobile | **PASS** | `question-type-stats-detail.tsx` dùng `stats-detail-row-${item.key}`, `stats-detail-expand-${item.key}`, `stats-detail-attempts-${item.key}`, `stats-practice-link-${item.key}` cho desktop và `stats-detail-mobile-*` cho mobile. Verify: `question-type-stats-panel.test.tsx`, E2E. |

### 1.2. Đối chiếu `18/18` Acceptance Criteria (`po-spec.md`)

| AC | Nội dung tóm tắt | Trạng thái | Bằng chứng |
|---|---|---|---|
| `AC-01` | 3 điểm vào dùng chung 1 component & 1 API; `/analytics` nhóm `IELTS`, ngoài `FINANCE_NAV_KEY_MAP` | **PASS** | `analytics.tsx`, `students/$studentId.tsx`, `classes/$classId.tsx`, `sidebar.tsx`, `app-shell.tsx`, `routes-matcher.ts`, `sidebar.test.tsx`, `app-shell.test.tsx`, `worker.test.ts`, POT 18 ảnh |
| `AC-02` | Lọc `orgId`, `submitted`, 4 kỹ năng tự chấm, `classify`, Hybrid `#574`, `Self Study Plan`; loại `in_progress`, `demo-*`, `writing`/`speaking`, `shadowing` | **PASS** | `question-type-stats-service.ts`, `server` test #5, #6-7 |
| `AC-03` | Chấm lại bất biến `gradeQuiz` trên snapshot đóng băng (`answerSet`, `mcq_many`), công thức 6 chỉ số & bất biến `accuracy + error === 100.0` | **PASS** | `question-type-stats-contracts.ts`, `question-type-stats-service.ts`, `api` tests, `server` test #5 |
| `AC-04` | `inferQuestionTypes`, 5 nhóm alias (`mcq`, `notes`, `sent`, `flow`, `matching`), fallback `"other"` (`"Dạng khác"`) | **PASS** | `question-type-stats-contracts.ts`, `api` tests (`canonicalizeQuestionStatType`) |
| `AC-05` | Mặc định `incorrect_desc`; chuyển đổi sang `error_rate_desc` đúng tie-break | **PASS** | `compareQuestionTypeStatItems`, `api` tests, `server` test #14-15, E2E |
| `AC-06` | Stacked Horizontal BarChart `recharts`, đồng bộ thứ tự với bảng chi tiết | **PASS** | `question-type-accuracy-chart.tsx`, `question-type-accuracy-chart.test.tsx`, POT `analytics-*` & `student-stats-*` |
| `AC-07` | Bộ lọc đa chiều (`period` UTC+7, `skill`, `mode`, `classId`, `studentId`, `sortBy`) đồng bộ URL & tự reset `studentId` khi đổi `classId` | **PASS** | `question-type-stats-search.ts`, `analytics.tsx`, `analytics.test.tsx`, `server` test #11 |
| `AC-08` | Phạm vi lớp lọc `active` (loại `invited`/`removed`) trên cả 2 nhánh; `/analytics` không đếm trùng HV nhiều lớp | **PASS** | `question-type-stats-service.ts:340-530`, `server` test #8, E2E Flow 2 |
| `AC-09` | Ngưỡng ưu tiên `insufficient_data` / `urgent` / `watch` / `stable` đúng biên | **PASS** | `classifyQuestionTypePriority`, `api` tests |
| `AC-10` | Khối Nhận định nhanh deterministic, tối đa 3 thẻ, 3 mẫu hình `skip_dominant`/`mixed`/`wrong_dominant`, `all_stable`, `insufficient_data` | **PASS** | `buildQuestionTypeInsights`, `question-type-stats-actions.tsx`, `api` + `server` test #14-15 |
| `AC-11` | `"Học viên cần hỗ trợ sớm"` (ngưỡng `35%`/`urgent`, `urgent` trước `watch`, `"Lọc tại đây"` ở lớp, ẩn ở HV/khi lọc 1 HV) | **PASS** | `question-type-stats-actions.tsx`, `question-type-stats-panel.tsx`, `api` + `server` test #14-15, E2E |
| `AC-12` | Drill-down tối đa 10 lượt nộp (ưu tiên bài lỗi), `/grading/$attemptId?from=...` bảo toàn 4 giá trị cũ | **PASS** | `question-type-stats-detail.tsx`, `grading/$attemptId.tsx`, `grading/index.test.tsx`, E2E Flow 3 |
| `AC-13` | CTA `"Giao bài bổ trợ"` → `/assignments` khớp `SKILLS` preset, bỏ `q` với `other`, không ép `status=ready` | **PASS** | `buildPracticeSearchLink` trong `question-type-stats-search.ts`, `question-type-stats-search.test.ts`, E2E |
| `AC-14` | Xử lý `testId IS NULL` không lỗi `500`, nhãn `"Đề đã xóa"`, khóa link drill-down *(theo `reconciliation.md §1`: suy luận kỹ năng đơn nghĩa để tổng hợp, mơ hồ vào `unresolvedDeletedTest`)* | **PASS** | `question-type-stats-service.ts:575-626`, `server` test #9 |
| `AC-15` | Trần quét `500` lượt nộp (`LIMIT 501`), trả `truncated: true`, `scanLimit: 500`, banner cảnh báo trên UI | **PASS** | `question-type-stats-service.ts`, `question-type-stats-panel.tsx`, `server` test #12 |
| `AC-16` | Biên `0` bài nộp, đúng `100%`, bỏ trống `100%`, `<5` câu không sinh `NaN`/lỗi render | **PASS** | `question-type-stats-panel.tsx`, `question-type-stats-panel.test.tsx`, `api` tests |
| `AC-17` | Cross-org `404` cho cả `studentId` lẫn `classId`, không lộ thông tin org khác | **PASS** | `question-type-stats-service.ts:283-336`, `server` test #3-4 |
| `AC-18` | Phân quyền TOS-17 (`owner`, `admin`, `teacher`, `class_teacher`, `ta` được đọc; chặn `401`/`403` `student`/lạ; 0 trường tài chính) | **PASS** | `packages/auth/src/role.ts`, `apps/server/src/routes/question-type-stats.ts`, `role.test.ts`, `server` test #1-2 |

---

## 2. Kiểm toán Security / NFR / D1 Safety / RBAC TOS-17 / A11y / 0 Migration / 0 PII

- **0 DB Migration:** `git diff origin/develop..HEAD -- packages/db` hoàn toàn rỗng (`0` file schema/migration bị tạo hoặc chỉnh sửa).
- **RBAC TOS-17:**
  - `packages/auth/src/role.ts` định nghĩa `ANALYTICS_READ_ROLES = ["teacher", "owner", "admin", "class_teacher", "ta"]` và `canReadAnalytics` fail-closed.
  - `apps/server/src/routes/question-type-stats.ts` trả `401` khi thiếu `kernelCtx`, `403` khi `ctx.role !== undefined && !canReadAnalytics(ctx.role)`. Trên production, `bootstrapMiddleware` (`apps/server/src/app.ts:580,624`) luôn gắn `role` thật cho `kernelCtx` (ngoại lệ `role === undefined` chỉ dành cho test harness cục bộ theo đúng convention repo).
  - `apps/web/src/components/layout/sidebar.tsx:155-161`: `FINANCE_NAV_KEY_MAP` chỉ gồm `tuition`, `debts`, `leads`, `placement-test`, `courses` — **không** có `analytics`.
- **Org isolation & Cross-org `404`:** Kiểm tra cả `studentId` và `classId` theo `orgId` ngay ở Step 1 trước mọi early empty return; trả `404` trung tính không lộ dữ liệu.
- **Lọc `enrollment.status = 'active'`:** Áp dụng cả Branch A (`assignment`) lẫn Branch B (`practice`) khi có `classId`, loại `invited`/`removed`, đồng thời lọc `notLike(id, "demo-attempt:%")`, `notLike(studentId, "demo-student:%")` và `isShadowingQuiz`.
- **D1 Safety:**
  - Alias tường minh `.as(...)` trên mọi cột join dễ trùng tên (`attempt_id`, `test_id`, `student_id`, `student_name`, `class_id`, `class_name`, `assignment_title`, `prompt_skill`, `prompt_type`, `test_title`, `test_skill`, `part_test_id`, `part_prompt_type`, `enr_student_id`, `enr_class_name`, `scope_student_id`, `scope_class_id`).
  - Select cột tối thiểu — **không** select `essay`, `passage`, `transcript`, `optionBankSnapshot`.
  - Mọi `inArray` dùng `chunkArray(..., 50)` (`D1_IN_ARRAY_CHUNK = 50`), bao gồm `activeStudentChunks`, `loadFallbackPromptTypesByTestId`, `loadActiveStudentClassNames`.
  - `fetchLimit = scanLimit + 1` (`501`) để phát hiện `truncated`.
  - `safeParseAnswersStrict` và `safeParseQuestionsSnapshot` đẩy JSON hỏng vào `excludedAttempts.corrupt`, không ép `{}` thành bỏ trống.
  - `Cache-Control: private, no-store` trên mọi response; cửa sổ `period` theo giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7) có hỗ trợ inject `deps.now`.
- **Frontend Performance & A11y:**
  - Recharts chỉ được import tại duy nhất `apps/web/src/components/analytics/question-type-accuracy-chart.tsx` (kiểm chứng `grep -rn 'recharts' apps/web/src/`).
  - Chunk tách riêng (`BarChart-D9XjCmVd.js` `358K`), `0` tham chiếu `BarChart` trong entry `index-C8veIV_K.js` (`501K`).
  - `staleTime: 60_000`, `placeholderData: keepPreviousData`.
  - `0` request nền `/api/analytics/question-types` khi chưa mở tab `stats` (đã verify trong `students/$studentId.test.tsx:1541` và `classes/$classId.test.tsx:219`).
  - Đúng **`1`** vùng `aria-live="polite"` (`stats-live-region`).
  - `role="img"` chỉ bọc `<ResponsiveContainer>` (`stats-chart-img`), legend và toggle nằm ngoài.
  - `isAnimationActive={false}` trên Recharts `<Bar>` và `<Tooltip>`.
  - `0` mã màu hex cứng (`grep -rnE '#[0-9a-fA-F]{3,8}\b' apps/web/src/components/analytics apps/web/src/routes/_auth/analytics.tsx` → `0 hex found`).
  - Tách biệt `data-testid` desktop (`stats-detail-row-*`, `stats-detail-expand-*`) và mobile (`stats-detail-mobile-row-*`, `stats-detail-mobile-expand-*`).
  - Đồng bộ `VALID_EXACT_ROUTES` giữa `apps/web/src/routes-matcher.ts` và `apps/lms/src/routes-matcher.ts` (drift test tại `apps/lms/src/worker.test.ts:731`).
- **0 PII thật:** Quét mã nguồn/spec/seed và duyệt 18 ảnh POT chỉ chứa dữ liệu synthetic (`Học viên Minh An`, `0900000101`–`0900000103`, `*.test.local`, `analytics.teacher.mxx...`).

---

## 3. Bằng chứng thực chạy độc lập (TUẦN TỰ, `node v24.24.0`)

| # | Lệnh | Exit | Thời lượng | Kết quả |
|---|---|---|---|---|
| 1 | `pnpm --filter @teacher-os/auth test src/role.test.ts --maxWorkers=1` | `0` | `487ms` | **1 file / 37 tests passed** |
| 2 | `pnpm --filter @teacher-os/api test src/question-type-stats-contracts.test.ts --maxWorkers=1` | `0` | `1.77s` | **1 file / 17 tests passed** |
| 3 | `pnpm --filter server test src/routes/question-type-stats.test.ts --maxWorkers=1` | `0` | `15.03s` | **1 file / 11 tests passed** |
| 4 | `pnpm --filter lms test --maxWorkers=1` | `0` | `11.21s` | **8 files / 70 tests passed** (gồm drift test `worker.test.ts`) |
| 5 | `pnpm --filter web test` (12 file mục tiêu + `code-splitting-guard.test.ts` + `routes-matcher.test.ts`, `--maxWorkers=1`) | `0` | `44.69s` | **12 files / 231 tests passed** |
| 6 | `pnpm --filter @teacher-os/api check-types && pnpm --filter server check-types && pnpm --filter web check-types && pnpm --filter lms check-types && pnpm --filter e2e check-types` | `0` | `1m47s` | **5/5 packages PASS** |
| 7 | `pnpm exec biome check ...` (danh sách file tính năng, read-only) | `0` | `391ms` | **42 files checked, 0 errors**, `1` warning có sẵn ngoài phạm vi (`apps/web/src/routes/_auth/grading/index.test.tsx:1607`) |
| 8 | `CAPTURE_POT_DIR=plans/reports/question-type-stats-pot E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/question-type-accuracy-stats.spec.ts` | `0` | `1.2m` (`21.8s` test) | **1/1 passed**, xuất `18/18` ảnh POT |
| 9 | `ls -lh apps/web/dist/assets/ \| grep -iE 'BarChart\|question-type\|analytics\|index-'` + `grep -c 'BarChart' apps/web/dist/assets/index-*.js` + `ls -lh plans/reports/question-type-stats-pot/` | `0` | `<1s` | `BarChart-D9XjCmVd.js` (`358K`), `question-type-accuracy-chart-BZ_tSZjA.js` (`21K`), `question-type-stats-panel-DyKy2syg.js` (`62K`), `question-type-stats-search-DvsPvwBj.js` (`7.9K`), `analytics-31V6vzFt.js` (`2.0K`), `index-C8veIV_K.js` (`501K`), `index-BCFuWffe.css` (`203K`), **`0` ref `BarChart` trong entry** |

---

## 4. Duyệt trực quan bộ `18/18` ảnh POT (`plans/reports/question-type-stats-pot/`)

Tất cả ảnh được mở bằng `read_file` theo **6 lô × 3 ảnh** với `MediaResolution: "low"`. Không có ảnh nào có dấu hiệu cắt chữ lỗi, tràn ngang hoặc tương phản yếu nên không cần nâng `"medium"`.

| Điểm vào | Viewport | Theme | Dung lượng | Đánh giá trực quan |
|---|---|---|---|---|
| `/analytics` | `1440×900` | Light | `122K` | **PASS** — Sidebar `Thống kê` active cuối nhóm `IELTS`, 2 hàng bộ lọc mở sẵn, 4 KPI (`63`, `46,0%`, `True / False / Not Given`, `5 dạng`), biểu đồ xếp chồng 6 thanh sắc nét (`15 / 26`..`1 / 10`), 0 PII thật |
| `/analytics` | `768×1024` | Light | `72K` | **PASS** — Bộ lọc gập sau nút `Bộ lọc 30 ngày`, KPI 2×2, biểu đồ rõ + legend ngoài chart, nhãn dài rút gọn `…` đúng thiết kế (`maxChars: 22`) |
| `/analytics` | `375×812` | Light | `45K` | **PASS** — Bộ lọc gập, KPI 2×2, 2 toggle xếp dọc full-width, 0 tràn ngang |
| `/analytics` | `1440×900` | Dark | `123K` | **PASS** — Tương phản nền/card/chữ/biểu đồ tốt, 3 màu `Sai/Bỏ trống/Đúng` tách biệt rõ |
| `/analytics` | `768×1024` | Dark | `73K` | **PASS** — Đồng nhất Dark Mode, legend và trục X rõ nét |
| `/analytics` | `375×812` | Dark | `45K` | **PASS** — Rõ nét, 0 tràn ngang |
| `/classes/$classId?tab=stats` | `1440×900` | Light | `126K` | **PASS** — 7 tab đúng thứ tự (`Thống kê dạng bài` sau `Học viên`), mặc định `Bài tập lớp`, dropdown chỉ HV active, 4 KPI (`37`, `45,9%`, `True / False / Not Given`, `4 dạng`, `1 HV cần hỗ trợ sớm`) |
| `/classes/$classId?tab=stats` | `768×1024` | Light | `69K` | **PASS** — Tab bar cuộn ngang nội bộ, bộ lọc gập, KPI 2×2, 0 tràn ngang toàn trang |
| `/classes/$classId?tab=stats` | `375×812` | Light | `37K` | **PASS** — Tab `Thống kê dạng bài` hiển thị gọn, bộ lọc gập, header lớp cân đối |
| `/classes/$classId?tab=stats` | `1440×900` | Dark | `127K` | **PASS** — Tương phản Dark Mode tốt, rõ mọi chip và KPI |
| `/classes/$classId?tab=stats` | `768×1024` | Dark | `69K` | **PASS** — Sạch đẹp, 0 lỗi hiển thị |
| `/classes/$classId?tab=stats` | `375×812` | Dark | `38K` | **PASS** — Sạch đẹp, 0 tràn ngang |
| `/students/$studentId?tab=stats` | `1440×900` | Light | `117K` | **PASS** — 5 tab (`Thống kê dạng bài` sau `Bài tập`), không có dropdown lớp/HV, không có dòng `HV cần hỗ trợ sớm`, biểu đồ 3 thanh đầu sắc nét (`7 / 10`, `5 / 6`, `4 / 6`) |
| `/students/$studentId?tab=stats` | `768×1024` | Light | `70K` | **PASS** — 5 tab gọn 1 hàng, bộ lọc gập, KPI 2×2, biểu đồ rõ |
| `/students/$studentId?tab=stats` | `375×812` | Light | `42K` | **PASS** — Tab cuộn ngang gọn, bộ lọc gập, KPI 2×2, 0 tràn ngang |
| `/students/$studentId?tab=stats` | `1440×900` | Dark | `118K` | **PASS** — Tương phản Dark Mode tốt, 3 màu biểu đồ rõ nét |
| `/students/$studentId?tab=stats` | `768×1024` | Dark | `70K` | **PASS** — Rõ nét, 0 cắt nhãn |
| `/students/$studentId?tab=stats` | `375×812` | Dark | `43K` | **PASS** — Rõ nét, 0 tràn ngang |

---

## 5. Phân loại phát hiện (`P0 / P1 / P2 / P3`)

- **P0 (Blocker):** `0`
- **P1 (Critical):** `0`
- **P2 (Major):** `0`
- **P3 (Minor / Quan sát không chặn phát hành):** `3`
  1. **`P3-1` — Nút `"Lọc tại đây"` ở `/analytics`:** Trong `StatsAttentionStudents`, nút `"Lọc tại đây"` chỉ hiện ở ngữ cảnh lớp (`scopeKind === "class"`), còn `/analytics` hiện `"Xem chi tiết"` (người dùng vẫn lọc tại chỗ được bằng dropdown `stats-filter-student`). Khớp đúng `AC-11`, ghi nhận nếu sau này muốn mở rộng UX đồng nhất.
  2. **`P3-2` — Browser Back từ `?tab=stats` về URL gốc không `?tab=`:** Tại `students/$studentId.tsx:266` và `classes/$classId.tsx:252`, `useEffect` chỉ đồng bộ `tab` khi `search.tab` truthy (pattern có sẵn của 2 route này); bấm Back về URL không tham số không tự đặt lại state `tab` cục bộ.
  3. **`P3-3` — Phạm vi chụp POT `fullPage: false`:** Helper `capturePot` trong `apps/e2e/specs/question-type-accuracy-stats.spec.ts` chụp khung above-the-fold, nên phần `Nhận định nhanh`, `Học viên cần hỗ trợ sớm`, bảng chi tiết desktop và card list mobile (cũng như chart trên `class-stats`/`375px`) không xuất hiện trong PNG tĩnh dù đã được Playwright assertions kiểm tra trực tiếp trong lúc chạy E2E. Khuyến nghị đợt sau bổ sung ảnh scroll/section hoặc `fullPage: true` nếu muốn lưu bằng chứng ảnh toàn trang.

---

## 6. Quyết định Gate & Phạm vi chưa kiểm chứng

- **Phán quyết chính thức:** **`PASS`** — Đủ điều kiện bàn giao sang Đợt 4 (PR / Release).
- **Phạm vi chưa kiểm chứng trực tiếp trong Đợt 3 này (giữ rõ theo nguyên tắc trung thực):**
  - Không chạy full unit test suite toàn monorepo và không chạy full E2E regression suite (theo đúng chỉ thị tiết kiệm RAM Đợt 3).
  - Không đo độ trễ thực tế trên Cloudflare D1 production ở tải lớn (`500` lượt nộp thực trên edge network).
  - Không chụp riêng ảnh POT cho reflow `320×568` và các phần below-the-fold (bảng chi tiết, khối nhận định, khối học viên cần hỗ trợ sớm, drill-down mở rộng, và màn `/grading/$attemptId?from=...`), dù các hành vi tương ứng đã được test tự động (`unit`, `component`, `E2E`).
  - Không kiểm tra cảnh báo Biome có sẵn ngoài phạm vi tính năng (`apps/web/src/routes/_auth/grading/index.test.tsx:1607`).
