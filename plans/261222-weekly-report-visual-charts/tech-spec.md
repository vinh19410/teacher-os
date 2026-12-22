# Đặc tả kỹ thuật: Biểu đồ thống kê trực quan cho Báo cáo học tập hằng tuần (`weekly-report-visual-charts`)

- **Dự án:** Teacher OS (`vinh19410/teacher-os`)
- **Worktree / Nhánh nền:** `/data/projects/teacher-os-feat-weekly-report-charts` (`feat/weekly-report-visual-charts`, nền `origin/develop @ ad375dbf` — PR #1326)
- **Ngày đặc tả:** `2026-12-22`
- **Trạng thái:** Đợt 1 (Arch) — Hoàn tất đặc tả kỹ thuật (chưa chỉnh sửa mã nguồn)
- **Phạm vi file sở hữu duy nhất:** [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/tech-spec.md)

> **Vấn đề gốc cần giải quyết:** *"báo cáo tuần tôi vẫn chưa thấy có biểu đồ thống kê, chỉ toàn chữ"*

> **Ràng buộc cứng (Hard Constraints):**
> - **0 DB migration:** Không thêm, sửa hoặc xoá bảng/cột/index nào trong `packages/db/`.
> - **0 truy vấn DB phát sinh:** Tái sử dụng 100% tập kết quả hiện hành trong `aggregateWeeklyStudentReport` (giữ nguyên Q1, `db.batch` Q2/Q3/Q4A/Q4B/Q4D/Q5, và lazy fallback Q4C).
> - **Backward-compatible 100% với `weekly_student_report_run.summary_json` cũ:** Toàn bộ trường mới là additive; khi đọc lại bản ghi PR #1326 từ DB qua `Partial<WeeklyReportSummary>`, mọi consumer đều coalesce an toàn, không crash và không sinh `NaN`.
> - **Zero PII:** Tuyệt đối không hardcode địa chỉ email cá nhân thật trong spec, fixture hay test. Mọi ví dụ chỉ dùng địa chỉ giả lập (`teacher@example.com`, `owner@example.com`).
> - **Giữ nguyên hành vi cảnh báo & xếp hạng:** Không thay đổi `evaluateStudentWeeklyAttention`, `sortWeeklyReportStudents`, hay ranh giới lô retry của `renderWeeklyStudentReportFixedBatch`.

> **Non-Goals (ngoài phạm vi đợt này):**
> - Không thêm thư viện biểu đồ mới (tái sử dụng `recharts@^3.10.1` đã có sẵn ở [apps/web/package.json](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/package.json)).
> - Không dùng `<svg>`, `<script>`, `<canvas>`, external `<img>` hay dịch vụ render ảnh từ server (QuickChart/Puppeteer) trong email HTML để đảm bảo tương thích Outlook/Gmail và giữ Zero PII / Zero outbound fetch.
> - Không gọi AI sinh nhận xét; mọi số liệu biểu đồ đều **100% deterministic**.
> - Không mở rộng dữ liệu tài chính/công nợ vào báo cáo tuần.
> - Không thay đổi cấu trúc bảng `weekly_student_report_config` / `weekly_student_report_run` hay route hiện hành.

---

## Tổng quan Quyết định Kiến trúc (ADR)

| Mã | Quyết định | Lý do & Hệ quả |
| --- | --- | --- |
| **ADR-1** | **Mở rộng thuần cộng thêm (`additive`) cho `WeeklyReportSummary`** trong [weekly-student-report-contracts.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-contracts.ts), bổ sung hằng `WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6` và factory `createEmptyWeeklyReportSummary()`. Giữ nguyên `WeeklyReportRunItem.summary: Partial<WeeklyReportSummary>`. | 0 migration, tương thích ngược 100% với các dòng `summary_json` cũ đã ghi từ PR #1326. `summary_json` tăng từ ~0.5 KB lên tối đa ≤ 2.8 KB (< 0.3% giới hạn 1 MB/row của SQLite/D1). |
| **ADR-2** | **Tổng hợp in-memory trên `orgWeakTypeMap`** ngay trong vòng lặp `for (const bucket of acc.objective.byType.values())` tại [aggregate.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/lib/weekly-student-report/aggregate.ts). Bắt buộc gộp **cả** bucket đúng 100% (`incorrectCount === 0`) vào `orgWeakTypeMap` trước khi lọc hiển thị `topWeakestTypes`. | 0 truy vấn DB phát sinh, không duyệt lại danh sách câu hỏi thô, độ phức tạp O(S × T) < 0.2 ms CPU. Tránh sai số nghiêm trọng khi tính `errorRate` toàn tổ chức (mẫu số phải gồm cả học viên làm đúng 100%). |
| **ADR-3** | **Biểu đồ email dựng 100% bằng HTML `<table role="presentation">` inline CSS** + thanh ASCII (`renderAsciiBar`) cho bản plain-text tại [weekly-student-report-email.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-email.ts). | 0 `<svg>`, 0 `<script>`, 0 `<img>`/`url()`, chống XSS & BiDi. Clamp width an toàn trong `[0, 100]` (segmented bar luôn cộng đúng `100%`). Khối biểu đồ Phần 1 ≤ 4–6 KB UTF-8; ẩn mini bar khi `compact = true` (`> 40` học viên) để giữ stress 120 HV dưới target `80_000` bytes và hard ceiling `92_000` bytes. |
| **ADR-4** | **Web Frontend lazy-load Recharts** bằng `React.lazy` + `Suspense` (`weekly-report-charts-section.tsx` trong [weekly-report-preview-section.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-preview-section.tsx)), tách helper thuần `weekly-report-charts-data.ts` (unit-test không cần DOM). Nâng cấp [weekly-report-student-card.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-student-card.tsx) bằng thanh tiến độ mini CSS thuần (không nhúng Recharts trong card học viên). | Giữ bundle khởi tạo nhẹ, tái dùng cùng pattern Recharts v3 của [question-type-accuracy-chart.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-accuracy-chart.tsx), tránh `<Cell>` đã deprecated ở Recharts v3.10.1, và tránh treo render khi danh sách có 15–120 card học viên. |
| **ADR-5** | **Biểu đồ tổng quan trên Web bám `preview.summary` toàn tổ chức**, đặt ngay dưới 4 KPI card và **phía trên** `weekly-report-filter-bar`. | Đảm bảo nhất quán 100% với số liệu trong email gửi đi và chính xác tuyệt đối (vì `student.objectiveQuiz.topWeakestTypes` trên từng học viên đã bị cắt tối đa 3 dạng, không thể tái tổng hợp chính xác ở client theo bộ lọc). |

### Sơ đồ luồng dữ liệu tổng thể

```mermaid
flowchart LR
    D1["D1 hiện hữu\n(Q1 + db.batch Q2..Q5 + lazy Q4C)"] --> AGG["aggregate.ts\nacc.objective.byType + orgWeakTypeMap\n(0 DB query mới)"]
    AGG --> SUM["WeeklyReportSummary (mở rộng additive)\n+7 scalar + topWeakestTypes (≤ 6)"]
    SUM --> JSON["weekly_student_report_run.summary_json\n(~2.4 KB typical, ≤ 2.8 KB max)"]
    SUM --> EMAIL["weekly-student-report-email.ts\nHTML table charts + ASCII bars\n(Part 1 ≤ 4-6 KB, stress 120 HV ≤ 80 KB)"]
    SUM --> API["GET /api/weekly-reports/preview"]
    API --> WEB["weekly-report-preview-section.tsx\nLazy Recharts + CSS mini bars trên student card"]
    JSON --> RUNS["GET /api/weekly-reports/runs\nPartial&lt;WeeklyReportSummary&gt; (backward-compatible)"]
```

---

## 1. Contract mở rộng additive (`packages/api/src/weekly-student-report-contracts.ts`)

### 1.1. Hằng số mới

Giữ nguyên `WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX = 3` (giới hạn top dạng yếu của **từng học viên**), bổ sung hằng mới cho cấp **toàn tổ chức**:

```ts
export const WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX = 3;
export const WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6;
```

### 1.2. Mở rộng `WeeklyReportSummary`

Các trường mới chỉ được **thêm vào cuối** interface `WeeklyReportSummary` hiện hữu (không đổi tên, không đổi kiểu, không xoá bất kỳ trường nào):

```ts
export interface WeeklyReportSummary {
	// --- 19 trường hiện hữu từ PR #1326 (giữ nguyên 100%) ---
	totalStudents: number;
	attentionCount: number;
	urgentCount: number;
	watchCount: number;
	stableCount: number;
	inactiveCount: number;
	totalSessionsAttendedDenominator: number;
	totalSessionsPresentOrLate: number;
	totalSessionsLate: number;
	totalSessionsAbsent: number;
	totalSessionsUnexcused: number;
	overallAttendanceRate: number | null;
	totalAssignmentsDue: number;
	totalAssignmentsSubmitted: number;
	totalAssignmentsOverdue: number;
	overallCompletionRate: number | null;
	totalAttemptsSubmitted: number;
	totalPendingGrading: number;
	totalVocabReviews: number;

	// --- 8 trường mới additive cho biểu đồ thống kê ---
	totalQuizQuestions: number;
	totalQuizCorrect: number;
	totalQuizWrong: number;
	totalQuizSkipped: number;
	/** 0..100 (1 chữ số thập phân từ computeAccuracyErrorRates); null khi totalQuizQuestions === 0. */
	overallQuizAccuracyRate: number | null;
	totalVocabGoodReviews: number;
	/** Số nguyên làm tròn 0..100; null khi totalVocabReviews === 0. */
	overallVocabRetentionRate: number | null;
	/**
	 * Top dạng bài hay sai toàn tổ chức, tối đa WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX (6).
	 * Sắp xếp deterministic: incorrectCount DESC, errorRate DESC, totalQuestions DESC,
	 * skill ASC, label ASC (+ questionType ASC tie-break).
	 * Tái sử dụng computeAccuracyErrorRates & classifyQuestionTypePriority
	 * từ question-type-stats-contracts.ts.
	 */
	topWeakestTypes: WeeklyReportWeakQuestionType[];
}
```

### 1.3. Quy tắc tính & Factory DRY `createEmptyWeeklyReportSummary()`

Xuất factory thuần từ [weekly-student-report-contracts.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-contracts.ts) để dùng chung giữa `aggregate.ts` và test fixtures (giảm lệch kiểu khi mở rộng về sau):

```ts
export function createEmptyWeeklyReportSummary(): WeeklyReportSummary {
	return {
		totalStudents: 0,
		attentionCount: 0,
		urgentCount: 0,
		watchCount: 0,
		stableCount: 0,
		inactiveCount: 0,
		totalSessionsAttendedDenominator: 0,
		totalSessionsPresentOrLate: 0,
		totalSessionsLate: 0,
		totalSessionsAbsent: 0,
		totalSessionsUnexcused: 0,
		overallAttendanceRate: null,
		totalAssignmentsDue: 0,
		totalAssignmentsSubmitted: 0,
		totalAssignmentsOverdue: 0,
		overallCompletionRate: null,
		totalAttemptsSubmitted: 0,
		totalPendingGrading: 0,
		totalVocabReviews: 0,
		totalQuizQuestions: 0,
		totalQuizCorrect: 0,
		totalQuizWrong: 0,
		totalQuizSkipped: 0,
		overallQuizAccuracyRate: null,
		totalVocabGoodReviews: 0,
		overallVocabRetentionRate: null,
		topWeakestTypes: [],
	};
}
```

> **Ghi chú quy tắc làm tròn:**
> - `overallQuizAccuracyRate`: dùng `computeAccuracyErrorRates(totalQuizCorrect, totalQuizQuestions).accuracyRate` từ [question-type-stats-contracts.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/question-type-stats-contracts.ts) (1 chữ số thập phân, đồng bộ với `student.objectiveQuiz.accuracyRate` và tab Thống kê dạng bài).
> - `overallVocabRetentionRate`: dùng `Math.round((totalVocabGoodReviews / totalVocabReviews) * 100)` (số nguyên `0..100`, đồng bộ với `student.vocab.retentionRate`).
> - `topWeakestTypes`: dùng `computeAccuracyErrorRates`, `classifyQuestionTypePriority`, và `compareQuestionTypeStatItems(a, b, "incorrect_desc")` từ [question-type-stats-contracts.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/question-type-stats-contracts.ts).

### 1.4. Tương thích ngược với `weekly_student_report_run.summary_json` cũ

- Trong [weekly-student-report-contracts.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-contracts.ts#L443) và [service.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/lib/weekly-student-report/service.ts#L213), `WeeklyReportRunItem.summary` đã được khai báo là `Partial<WeeklyReportSummary>` và parse qua `parseRunSummaryJson(row.summaryJson)`.
- Mọi bản ghi lịch sử được tạo trước đợt nâng cấp này (PR #1326) khi đọc lại từ D1 sẽ có `undefined` ở cả 8 trường mới (`totalQuizQuestions`, `totalQuizCorrect`, `totalQuizWrong`, `totalQuizSkipped`, `overallQuizAccuracyRate`, `totalVocabGoodReviews`, `overallVocabRetentionRate`, `topWeakestTypes`).
- **Quy tắc bắt buộc cho mọi consumer:**
  - Hàm dựng biểu đồ email (`renderStatusDistributionBarHtml`, `renderWeeklyMetricsBarsHtml`, `renderOrgWeakTypesChartHtml`) nhận `summary: Partial<WeeklyReportSummary>`.
  - Hàm dựng dữ liệu biểu đồ Web (`buildStatusDistributionData`, `buildWeeklyMetricsComparisonData`, `buildOrgWeakTypesChartData`) nhận `summary: Partial<WeeklyReportSummary>`.
  - Mọi truy cập phải coalesce tường minh: `summary.totalQuizQuestions ?? 0`, `summary.overallQuizAccuracyRate ?? null`, `summary.totalVocabGoodReviews ?? 0`, `summary.overallVocabRetentionRate ?? null`, `Array.isArray(summary.topWeakestTypes) ? summary.topWeakestTypes : []`. Không giả định trường luôn tồn tại, không phát sinh `NaN` hay `TypeError`.

**4 file test hiện hữu khởi tạo literal `WeeklyReportSummary` cần cập nhật ở Đợt 2:**
1. [packages/api/src/weekly-student-report-email.test.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-email.test.ts) — hàm `summarize()`
2. [apps/web/src/components/weekly-reports/weekly-report-tab.test.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-tab.test.tsx) — hàm `makePreview()`
3. [apps/web/src/lib/repos/weekly-reports.test.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/lib/repos/weekly-reports.test.ts) — hàm `previewFixture()`
4. [apps/web/src/routes/_auth/analytics.test.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/routes/_auth/analytics.test.tsx) — mock inline `/api/weekly-reports/preview`

### 1.5. Đánh giá kích thước `weekly_student_report_run.summary_json`

| Phần dữ liệu | Số lượng / Kích thước ước tính (UTF-8 bytes) | Ghi chú |
| --- | --- | --- |
| 19 trường hiện hữu (PR #1326) | ~480–560 bytes | Chỉ gồm số nguyên/null và tên khoá JSON |
| 7 trường scalar mới | ~180–210 bytes | `totalQuiz*`, `overallQuizAccuracyRate`, `totalVocab*` |
| `topWeakestTypes` (tối đa `6` item) | ~1,400–1,900 bytes (~230–310 bytes/item) | Giới hạn cứng `WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6`, không chứa danh sách câu hỏi hay `recentAttempts` |
| **Tổng cộng 1 run** | **~2.4 KB typical · ≤ 2.8 KB worst-case** | < 0.3% giới hạn 1 MB/row của D1 SQLite |
| Trang `GET /runs` (`pageSize = 20`) | Tăng thêm ≤ ~38 KB raw (~10 KB gzipped) | Không ảnh hưởng đáng kể đến Worker CPU/bandwidth |

Kết luận: **0 DB migration** và an toàn dài hạn trên Cloudflare D1.

---

## 2. Aggregation in-memory (`apps/server/src/lib/weekly-student-report/aggregate.ts`)

### 2.1. Thuật toán gộp trên `orgWeakTypeMap`

Không chỉnh sửa bất kỳ truy vấn SQL nào (Q1, Q2, Q3, Q4A, Q4B, Q4D, Q5, Q4C giữ nguyên 100%). Toàn bộ tổng hợp diễn ra trong cùng vòng lặp dựng `studentItems` sẵn có ([aggregate.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/lib/weekly-student-report/aggregate.ts#L1216)):

```ts
// Khai báo ngay cạnh `const summary = createEmptyWeeklyReportSummary();`
const orgWeakTypeMap = new Map<string, WeakTypeCounter>();

for (const acc of accumulators.values()) {
	// ... (phần tính attendance / recentGrades giữ nguyên 100%)

	for (const bucket of acc.objective.byType.values()) {
		// 1. Giữ nguyên tính toán per-student (top 3 + hasUrgentQuestionType)
		const bucketIncorrect = bucket.wrongCount + bucket.skippedCount;
		const bucketRates = computeAccuracyErrorRates(
			bucket.correctCount,
			bucket.totalQuestions,
		);
		const priority = classifyQuestionTypePriority(
			bucket.totalQuestions,
			bucketRates.errorRate,
			bucketIncorrect,
		);
		if (priority === "urgent") {
			hasUrgentQuestionType = true;
		}
		if (bucketIncorrect > 0) {
			weakTypes.push({ /* giữ nguyên */ });
		}

		// 2. Gộp TẤT CẢ bucket (kể cả bucket đúng 100% của HV này) vào orgWeakTypeMap
		let orgBucket = orgWeakTypeMap.get(bucket.key);
		if (!orgBucket) {
			orgBucket = {
				key: bucket.key,
				skill: bucket.skill,
				questionType: bucket.questionType,
				label: bucket.label,
				totalQuestions: 0,
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
			};
			orgWeakTypeMap.set(bucket.key, orgBucket);
		}
		orgBucket.totalQuestions += bucket.totalQuestions;
		orgBucket.correctCount += bucket.correctCount;
		orgBucket.wrongCount += bucket.wrongCount;
		orgBucket.skippedCount += bucket.skippedCount;
	}

	// ... (giữ nguyên evaluation = evaluateStudentWeeklyAttention(...) & push studentItems)

	// 3. Cộng dồn các bộ đếm tổng hợp mới vào summary
	summary.totalQuizQuestions += totalQuestions;
	summary.totalQuizCorrect += acc.objective.correctCount;
	summary.totalQuizWrong += acc.objective.wrongCount;
	summary.totalQuizSkipped += acc.objective.skippedCount;
	summary.totalVocabGoodReviews += vocab.goodReviews;
}

// Sau vòng lặp học viên: tính tỉ lệ & top 6 dạng bài yếu toàn tổ chức
summary.overallQuizAccuracyRate =
	summary.totalQuizQuestions > 0
		? computeAccuracyErrorRates(
				summary.totalQuizCorrect,
				summary.totalQuizQuestions,
			).accuracyRate
		: null;

summary.overallVocabRetentionRate =
	summary.totalVocabReviews > 0
		? Math.round(
				(summary.totalVocabGoodReviews / summary.totalVocabReviews) * 100,
			)
		: null;

const orgWeakTypes: WeeklyReportWeakQuestionType[] = [];
for (const bucket of orgWeakTypeMap.values()) {
	const bucketIncorrect = bucket.wrongCount + bucket.skippedCount;
	if (bucketIncorrect <= 0) continue; // Chỉ lọc sau khi đã cộng đủ mẫu số toàn tổ chức
	const bucketRates = computeAccuracyErrorRates(
		bucket.correctCount,
		bucket.totalQuestions,
	);
	const priority = classifyQuestionTypePriority(
		bucket.totalQuestions,
		bucketRates.errorRate,
		bucketIncorrect,
	);
	orgWeakTypes.push({
		key: bucket.key,
		skill: bucket.skill,
		skillLabel: QUESTION_TYPE_SKILL_LABELS[bucket.skill],
		questionType: bucket.questionType,
		label: bucket.label,
		totalQuestions: bucket.totalQuestions,
		incorrectCount: bucketIncorrect,
		wrongCount: bucket.wrongCount,
		skippedCount: bucket.skippedCount,
		errorRate: bucketRates.errorRate,
		priority,
	});
}

orgWeakTypes.sort((a, b) => compareQuestionTypeStatItems(a, b, "incorrect_desc"));
summary.topWeakestTypes = orgWeakTypes.slice(
	0,
	WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX,
);
```

> **Bất biến đúng đắn cực kỳ quan trọng (Mẫu số toàn tổ chức):**
> Bắt buộc cộng **mọi** `bucket` trong `acc.objective.byType` vào `orgWeakTypeMap` — **kể cả** khi học viên đó làm đúng 100% (`wrongCount === 0 && skippedCount === 0`).
> *Ví dụ:* Với dạng `reading:tfng`, Học viên A làm `10/10` đúng (0 lỗi) và Học viên B làm `2/10` đúng (8 lỗi).
> - Gộp đủ mẫu số trước khi lọc → `totalQuestions = 20`, `incorrectCount = 8`, **`errorRate = 40%`** (chính xác).
> - Nếu chỉ gộp bucket có lỗi (sai) → `totalQuestions = 10`, `incorrectCount = 8`, **`errorRate = 80%`** (báo sai gấp đôi mức nghiêm trọng).

### 2.2. Bảng xử lý các biên dữ liệu

| Tình huống biên | Giá trị kỳ vọng trên `summary` |
| --- | --- |
| `cohortRows.length === 0` | Trả `createEmptyWeeklyReportSummary()` (`overallQuizAccuracyRate = null`, `overallVocabRetentionRate = null`, `topWeakestTypes = []`). |
| `totalQuizQuestions === 0` | `totalQuizCorrect = 0`, `totalQuizWrong = 0`, `totalQuizSkipped = 0`, `overallQuizAccuracyRate = null`, `topWeakestTypes = []`. |
| `totalQuizQuestions > 0` và `totalQuizWrong + totalQuizSkipped === 0` | `overallQuizAccuracyRate = 100`, `topWeakestTypes = []`. |
| `totalVocabReviews === 0` | `totalVocabGoodReviews = 0`, `overallVocabRetentionRate = null`. |
| `totalVocabReviews > 0` và `totalVocabGoodReviews === 0` | `overallVocabRetentionRate = 0`. |
| Tổ chức có `> 6` dạng bài bị sai/bỏ trống | Sắp xếp `incorrectCount DESC → errorRate DESC → totalQuestions DESC → skill ASC → label ASC → questionType ASC`, lấy đúng `6` phần tử đầu. |
| Học viên demo, removed, lớp paused, shadowing, corrupt attempt | Tiếp tục bị loại ở các bước Q1..Q5/Q4C hiện hữu — `orgWeakTypeMap` chỉ nhận dữ liệu đã qua cùng bộ lọc sạch như PR #1326. |

### 2.3. Chi phí tài nguyên Cloudflare Workers / D1

- **Số truy vấn D1 phát sinh:** `0` (bài test spy 65 học viên / 60 lớp trong `aggregate.test.ts` phải tiếp tục đạt `singleExecuteCount === 1`, `batchCallCount === 1`, `maxParams <= 100`).
- **Bộ nhớ & CPU:** Với 120 học viên × ~15 dạng bài tối đa ≈ ≤ 1,800 lần cập nhật `Map`, `< 0.2 ms` CPU, `~10 KB` heap tạm thời.
- **Không đổi logic cảnh báo:** `evaluateStudentWeeklyAttention(...)` và `sortWeeklyReportStudents(...)` không đụng tới bất kỳ dòng nào.

---

## 3. Email-safe HTML Table Charts (`packages/api/src/weekly-student-report-email.ts`)

### 3.1. Nguyên tắc bảo mật & tương thích email client

- **0** `<svg>`, **0** `<script>`, **0** `<img>` / `url(...)`, **0** `display: flex` / `grid` / `calc()`.
- Dựng 100% bằng `<table role="presentation" cellpadding="0" cellspacing="0" border="0">` và inline CSS (`bgcolor` fallback cho Outlook desktop khi vẽ thanh màu).
- Mọi nhãn động (`wt.label`, `wt.skillLabel`, tên học viên, tên lớp) đều đi qua `escapeEmailHtml(truncateText(..., maxLen))`.
- Tương thích hoàn toàn với `<iframe sandbox="">` trong `WeeklyReportEmailPreviewModal` (không cần JS/network).
- Mọi ô chiều cao mảnh (`height: 10px` hoặc `height: 4px`) đều chứa `&nbsp;` kèm `font-size:1px;line-height:1px;height:...px;` để Outlook Word engine không collapse ô `<td>` rỗng về `0px` hoặc tự phóng to theo `line-height` mặc định.

### 3.2. Đặc tả các helper thuần (export để unit-test trực tiếp)

#### (a) `clampEmailPct(value: number): number`
- Kiểm tra `!Number.isFinite(value)` → trả `0`.
- Clamp trong `[0, 100]` và làm tròn số nguyên (`Math.round`).

#### (b) `computeEmailSegmentWidths(counts: readonly number[]): number[]`
- Dùng cho mọi thanh nhiều phân đoạn (phân bổ 4 trạng thái học viên, thanh lỗi `Wrong + Skipped + Remaining`).
- Bất biến:
  - Mọi giá trị âm hoặc không hữu hạn coi như `0`.
  - Nếu tổng `sum <= 0` → trả mảng toàn `0`.
  - Nếu `counts[i] === 0` → trả đúng `0` (sẽ bỏ hẳn thẻ `<td>` này khỏi bảng để không tạo khe hở 1px trên Outlook).
  - Nếu `counts[i] > 0` → tối thiểu `1`% để người đọc vẫn nhìn thấy lát nhỏ.
  - Tính `raw = counts.map(c => (c > 0 ? Math.max(1, Math.round((c / total) * 100)) : 0))`, rồi điều chỉnh phần sai số `delta = 100 - sum(raw)` vào **phần tử lớn nhất** (`argmax`, luôn đảm bảo kết quả `>= 1`).
  - Đảm bảo **tổng `width` luôn đúng bằng `100%`**, không bao giờ `> 100%` gây vỡ bảng trên Gmail/Outlook.

#### (c) `renderAsciiBar(pct: number | null, width = 10): string`
- Nếu `pct === null` hoặc `!Number.isFinite(pct)` → trả `"—"`.
- Ngược lại clamp `pct` vào `[0, 100]`, tính `filled = Math.round((clamped / 100) * safeWidth)` (`safeWidth` tối thiểu `4`), trả `[` + `"#".repeat(filled)` + `"-".repeat(safeWidth - filled)` + `]`.
- Thuần ASCII (12 byte với `width = 10`), hiển thị thẳng hàng trên mọi client plain-text.

#### (d) `renderStatusDistributionBarHtml(summary: Partial<WeeklyReportSummary>): string`
- Chỉ render ở **Phần 1**, trả `""` nếu `(summary.totalStudents ?? 0) <= 0`.
- 4 nhóm cố định theo đúng thứ tự ưu tiên:
  1. `urgentCount` — `#dc2626` (`.chart-bar-urgent`, nhãn `Ngay`)
  2. `watchCount` — `#d97706` (`.chart-bar-watch`, nhãn `Theo dõi`)
  3. `stableCount` — `#059669` (`.chart-bar-stable`, nhãn `Ổn định`)
  4. `inactiveCount` — `#a3a3a3` (`.chart-bar-inactive`, nhãn `Chưa HĐ`)
- Dùng `computeEmailSegmentWidths([urgent, watch, stable, inactive])`; omit các `<td>` có width `0`.
- Chú thích 1 dòng gọn bên dưới: `■ Ngay: X · ■ Theo dõi: Y · ■ Ổn định: Z · ■ Chưa HĐ: W` (dùng ký tự màu vuông `&#9632;` kèm số và `%`).
- Ngân sách ước tính: **~0.9–1.1 KB UTF-8**.

#### (e) `renderWeeklyMetricsBarsHtml(summary: Partial<WeeklyReportSummary>): string`
- Chỉ render ở **Phần 1**.
- 4 thanh ngang theo thứ tự chuẩn giáo vụ:
  1. `Chuyên cần` — `summary.overallAttendanceRate ?? null`
  2. `Hoàn thành bài tập` — `summary.overallCompletionRate ?? null`
  3. `Độ chính xác Quiz` — `summary.overallQuizAccuracyRate ?? null`
  4. `Ghi nhớ Từ vựng` — `summary.overallVocabRetentionRate ?? null`
- Ngưỡng màu thống nhất toàn hệ thống (Web & Email):
  - `>= 80%`: success (`#059669` / `.chart-bar-stable` / `.chart-text-success`)
  - `60% .. < 80%`: warn (`#d97706` / `.chart-bar-watch` / `.chart-text-warn`)
  - `< 60%`: danger (`#dc2626` / `.chart-bar-urgent` / `.chart-text-danger`)
  - `null`: chữ `—` màu muted và thanh track rỗng `100%` (`.chart-track`).
- Mỗi hàng là bảng con 2 cột (`width="${fillPct}%"` fill + `width="${100 - fillPct}%"` `.chart-track`; omit ô `0%`).
- Ngân sách ước tính: **~1.5–1.8 KB UTF-8**.

#### (f) `renderOrgWeakTypesChartHtml(summary: Partial<WeeklyReportSummary>): string`
- Chỉ render ở **Phần 1**.
- Nếu `(summary.totalQuizQuestions ?? 0) <= 0` → trả `""`.
- Đọc `const weakTypes = (summary.topWeakestTypes ?? []).slice(0, WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX);`.
- Nếu `weakTypes.length === 0` (có làm quiz và đúng 100%) → render 1 dòng tích cực (~220 bytes): *"Không có câu sai trong bài tự chấm tuần này (100% chính xác)."*
- Nếu có dữ liệu lỗi:
  - Mỗi dòng hiển thị: `escapeEmailHtml(truncateText(wt.label, 38))` + `(${escapeEmailHtml(truncateText(wt.skillLabel, 12))})` + hậu tố `[Ít dữ liệu]` nếu `wt.priority === "insufficient_data"`; bên phải là `${wt.incorrectCount}/${wt.totalQuestions} (${wt.errorRate}%)`.
  - Thanh stacked 3 phần (`height: 8px`) tính bằng `computeEmailSegmentWidths([wt.wrongCount, wt.skippedCount, Math.max(0, wt.totalQuestions - wt.wrongCount - wt.skippedCount)])`:
    - Sai: `#dc2626` (`.chart-bar-urgent`)
    - Bỏ trống: `#d97706` (`.chart-bar-watch`)
    - Đúng / phần còn lại: `#e5e5e5` (`.chart-track`)
  - Chú thích 1 dòng ở chân card: `■ Sai · ■ Bỏ trống · ■ Đúng`.
- Ngân sách ước tính (6 dòng): **~1.8–2.3 KB UTF-8**.

#### (g) `renderStudentMiniBarsHtml(student: WeeklyReportStudentItem, compact: boolean): string`
- Trả `""` (**0 byte**) khi `compact === true` (`input.students.length > COMPACT_STUDENT_THRESHOLD = 40`) **hoặc** `student.group === "inactive"`.
- Khi `compact === false` và học viên có hoạt động: render 1 dòng bảng siêu gọn đặt ngay dưới dòng chỉ số trong card học viên, tối đa 3 ô ngang (`CC`, `BT`, `Quiz` khi có mẫu số > 0), thanh cao `4px`, `fillPct` clamp trong `[0, 100]`, màu theo ngưỡng `>= 80% / 60–79% / < 60%`.
  - `CC`: `student.attendance.attendanceRate`
  - `BT`: `student.assignments.dueCount > 0 ? Math.round((student.assignments.submittedCount / student.assignments.dueCount) * 100) : null`
  - `Quiz`: `student.objectiveQuiz.accuracyRate`
- Nếu cả 3 đều `null` → trả `""`.
- Ngân sách ước tính: **≤ 450 UTF-8 bytes / học viên**.

### 3.3. Quy tắc Dark Mode trong `REPORT_DARK_MODE_RULES`

Bổ sung 10 rule sau vào `REPORT_DARK_MODE_RULES` (tự động phát ra cả `@media (prefers-color-scheme: dark)` lẫn `[data-ogsc]` cho Outlook):

```ts
const REPORT_DARK_MODE_RULES = [
	...DARK_MODE_RULES,
	".badge-urgent { background-color: #450a0a !important; border-color: #b91c1c !important; color: #fecaca !important; }",
	".badge-watch { background-color: #451a03 !important; border-color: #b45309 !important; color: #fef3c7 !important; }",
	".badge-stable { background-color: #064e3b !important; border-color: #047857 !important; color: #d1fae5 !important; }",
	".badge-inactive { background-color: #262626 !important; border-color: #404040 !important; color: #d4d4d4 !important; }",
	".card-urgent { border-left-color: #ef4444 !important; }",
	// Quy tắc biểu đồ HTML table (nền tối #202020 của .bg-surface)
	".chart-card { background-color: #202020 !important; border-color: #333333 !important; }",
	".chart-track { background-color: #333333 !important; }",
	".chart-divider { border-top-color: #333333 !important; }",
	".chart-bar-urgent { background-color: #f87171 !important; }",
	".chart-bar-watch { background-color: #fbbf24 !important; }",
	".chart-bar-stable { background-color: #34d399 !important; }",
	".chart-bar-inactive { background-color: #737373 !important; }",
	".chart-text-danger { color: #fca5a5 !important; }",
	".chart-text-warn { color: #fde68a !important; }",
	".chart-text-success { color: #6ee7b7 !important; }",
] as const;
```

> Độ tương phản trên nền `#202020`: `#f87171` (6.1:1), `#fbbf24` (9.6:1), `#34d399` (8.5:1), `#737373` (3.4:1 — đạt WCAG 1.4.11 non-text ≥ 3:1), text `#fca5a5` / `#fde68a` / `#6ee7b7` đều ≥ 7:1.

### 3.4. Bản Plain-text tương đương (`renderAsciiBar`)

Trong Phần 1 của bản plain-text, ngay dưới `TỔNG QUAN TUẦN`:

```text
BIỂU ĐỒ TỔNG QUAN
- Phân bổ HV: Ngay 2 [##--------] 13% | Theo dõi 3 [##--------] 20% | Ổn định 8 [#####-----] 53% | Chưa HĐ 2 [#---------] 13%
- Chuyên cần:         [########--] 80%
- Hoàn thành bài tập: [#######---] 75%
- Độ chính xác Quiz:  [######----] 64,2%
- Ghi nhớ Từ vựng:    [#########-] 86%

TOP DẠNG BÀI HAY SAI
- True/False/Not Given (Reading): 14/25 (56% lỗi) [######----]
- Matching Headings (Reading):    9/20 (45% lỗi) [#####-----]
```

### 3.5. Phân bổ & kiểm soát ngân sách Gmail clip

| Khối HTML | Phần áp dụng | Ngân sách UTF-8 |
| --- | --- | --- |
| CSS dark mode bổ sung (10 rule × 2 selector) | Mọi phần | ~1.2–1.4 KB |
| `renderStatusDistributionBarHtml` | Chỉ Phần 1 | ~0.9–1.1 KB |
| `renderWeeklyMetricsBarsHtml` | Chỉ Phần 1 | ~1.5–1.8 KB |
| `renderOrgWeakTypesChartHtml` (6 dạng) | Chỉ Phần 1 | ~1.8–2.3 KB |
| **Tổng khối biểu đồ Phần 1** | **Chỉ Phần 1** | **~4.2–5.2 KB (≤ trần thiết kế 4–6 KB)** |
| `renderStudentMiniBarsHtml` | Phần có `compact = false` (`≤ 40` HV) | ≤ 0.45 KB/HV (`0 B` khi `compact = true` hoặc `inactive`) |

**Ước lượng stress với `makeLongStudent` (tên/lớp tiếng Việt dài):**
- `1` HV (`compact = false`): ~10–12 KB (1 phần).
- `15` HV (`compact = false`): ~36–43 KB (1 phần).
- `40` HV (`compact = false`, biên cao nhất có mini bar): ~80–86 KB → nếu Phần 1 vượt `80_000` bytes, `splitToTargetBudget` & vòng lặp tự chia đôi có sẵn trong `buildWeeklyStudentReportEmails` tự tách thành 2 phần (`[Phần 1/2]`, `[Phần 2/2]`), giữ cả hai ≤ `80_000` (+ dung sai test `2_000`) và **luôn** ≤ `GMAIL_CLIP_HARD_CEILING_BYTES = 92_000`.
- `60` HV (`compact = true`, mini bar bị ẩn → **0 byte/HV phát sinh**): tự tách thành 2 phần (mỗi phần ≤ `80_000`).
- `120` HV (`compact = true`, mini bar bị ẩn): tự tách thành 3–4 phần (`[Phần k/N]`), mỗi phần ≤ `80_000` target và ≤ `92_000` hard ceiling.
- **`renderWeeklyStudentReportFixedBatch` (retry):** giữ nguyên chữ ký và ngữ nghĩa `compact = input.students.length > COMPACT_STUDENT_THRESHOLD`; đảm bảo `partIndex / partTotal / studentIds / startRank` không đổi. Khi retry Phần 1, phần biểu đồ org được render lại bình thường; khi retry Phần 2+, không lặp lại khối biểu đồ Phần 1.

---

## 4. Web Frontend Recharts Lazy-Load & Nâng cấp Student Card (`apps/web/src/components/weekly-reports/`)

### 4.1. Helper thuần `weekly-report-charts-data.ts`

Tạo file mới `apps/web/src/components/weekly-reports/weekly-report-charts-data.ts` — **0 import React / DOM / Recharts**, chỉ dùng `@teacher-os/api/weekly-student-report-contracts` và formatter `fmtViInt` / `fmtViPct` từ [question-type-stats-search.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-stats-search.ts). Có thể unit-test 100% bằng Vitest trong `node` env.

```ts
import type {
	WeeklyReportStudentItem,
	WeeklyReportSummary,
	WeeklyReportWeakQuestionType,
} from "@teacher-os/api/weekly-student-report-contracts";

export type ChartTone = "urgent" | "watch" | "stable" | "inactive" | "empty";

export interface WeeklyStatusSegment {
	key: "urgent" | "watch" | "stable" | "inactive";
	label: string;
	count: number;
	pct: number;
	fill: string;
	dotClass: string;
}

export interface WeeklyMetricBarDatum {
	key: "attendance" | "completion" | "quiz_accuracy" | "vocab_retention";
	label: string;
	shortLabel: string;
	rate: number | null;
	barValue: number; // 0 khi null để Recharts không sinh NaN
	displayValue: string; // "80%" | "64,2%" | "—"
	detail: string;
	tone: ChartTone;
	fill: string;
}

export interface WeeklyWeakTypeChartDatum {
	key: string;
	label: string;
	skillLabel: string;
	wrongVal: number;
	skippedVal: number;
	correctVal: number;
	wrongPctDisplay: number;
	skippedPctDisplay: number;
	correctPctDisplay: number;
	endLabel: string;
	rightmostSegment: "wrong" | "skipped" | "correct";
	item: WeeklyReportWeakQuestionType;
}

export interface StudentMiniMetric {
	key: "attendance" | "assignments" | "quiz" | "vocab";
	label: string;
	rate: number;
	displayValue: string;
	tone: Exclude<ChartTone, "inactive" | "empty">;
	barClass: string;
}
```

**Các hàm thuần xuất ra:**
- `clampChartPct(value: number): number` — `Number.isFinite` guard, clamp `[0, 100]`, giữ tối đa 1 chữ số thập phân.
- `toneForRate(rate: number | null): Exclude<ChartTone, "inactive">` — `null -> "empty"`, `>= 80 -> "stable"`, `>= 60 -> "watch"`, `< 60 -> "urgent"`.
- `buildStatusDistributionData(summary: Partial<WeeklyReportSummary>): { total: number; segments: WeeklyStatusSegment[]; activeSegments: WeeklyStatusSegment[] }` — `activeSegments` loại `count === 0` để vẽ Donut sạch, `segments` luôn đủ 4 dòng cho legend.
- `buildWeeklyMetricsComparisonData(summary: Partial<WeeklyReportSummary>): WeeklyMetricBarDatum[]` — trả đúng 4 mục: `Chuyên cần`, `Hoàn thành bài tập`, `Độ chính xác Quiz`, `Ghi nhớ Từ vựng`; mọi trường undefined từ `summary_json` cũ đều coalesce về `0` / `null`.
- `buildOrgWeakTypesChartData(summary: Partial<WeeklyReportSummary>, compact: boolean): WeeklyWeakTypeChartDatum[]` — tính `wrongVal`, `skippedVal`, `correctVal` theo tỉ lệ `%` (chặn `correctVal = Math.max(0, 100 - wrongPct - skippedPct)` giống `question-type-accuracy-chart.tsx`), `rightmostSegment` bo tròn góc phải cho phân đoạn cuối cùng khác 0.
- `buildStudentMiniMetrics(student: WeeklyReportStudentItem): StudentMiniMetric[]` — trả các thanh có dữ liệu thật (ẩn khi mẫu số = 0) để `weekly-report-student-card.tsx` hiển thị trực quan.

### 4.2. Component lazy-load `weekly-report-charts-section.tsx`

- Tách riêng file `apps/web/src/components/weekly-reports/weekly-report-charts-section.tsx`.
- Trong [weekly-report-preview-section.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-preview-section.tsx), import lazy giống hệt pattern ở [question-type-stats-panel.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-stats-panel.tsx#L49):
  ```tsx
  const LazyWeeklyReportChartsSection = lazy(() =>
  	import("./weekly-report-charts-section").then((m) => ({
  		default: m.WeeklyReportChartsSection,
  	})),
  );
  ```
- Đặt **ngay dưới** lưới 4 KPI card và **phía trên** `weekly-report-filter-bar` (chỉ render khi `preview.summary.totalStudents > 0`). Bọc trong `<Suspense fallback={<WeeklyReportChartsSkeleton />}>` có `motion-reduce:animate-none`.
- Lưu ý tuân thủ [code-splitting-guard.test.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/routes/code-splitting-guard.test.ts): không thêm export nào trong `apps/web/src/routes/`.

**Bố cục 3 biểu đồ (responsive `grid-cols-1 gap-4 lg:grid-cols-12`):**

| Card & `data-testid` | Vị trí lưới | Loại biểu đồ Recharts v3 | Chi tiết kỹ thuật & Accessibility |
| --- | --- | --- | --- |
| `weekly-report-chart-status` — *Phân bổ trạng thái học viên* | `lg:col-span-5` | `PieChart` + `Pie` (Donut `innerRadius`, `outerRadius`, `paddingAngle={2}`) | Truyền màu `fill` trực tiếp trên từng phần tử `data` (tránh `<Cell>` đã deprecated ở Recharts v3.10.1). Hiển thị tổng số học viên ở tâm Donut. Legend 4 nhóm nằm **ngoài** `role="img"`. |
| `weekly-report-chart-metrics` — *Chỉ số học tập tuần* | `lg:col-span-7` | `BarChart` `layout="vertical"`, `XAxis domain={[0, 100]}` | 4 thanh ngang có `background={{ fill: "var(--muted)", radius: 4 }}`, custom `shape` vẽ `<Rectangle fill={payload.fill} radius={[0, 4, 4, 0]} />`, `LabelList` hiển thị `displayValue` (`80%` hoặc `—`), custom `Tooltip` hiện chi tiết tử/mẫu. |
| `weekly-report-chart-weak-types` — *Top dạng bài hay sai toàn trung tâm* | `lg:col-span-12` (chỉ hiện khi `(summary.totalQuizQuestions ?? 0) > 0`) | Stacked horizontal `BarChart` (tái dùng pattern [question-type-accuracy-chart.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-accuracy-chart.tsx)) | 3 `<Bar stackId="accuracy">`: `wrongVal` (`var(--destructive)`), `skippedVal` (`var(--warn)`), `correctVal` (`var(--success)`). `CustomYAxisTick`, `EndLabelContent`, legend ngoài `role="img"`, link `/analytics?period=7d`. Khi `topWeakestTypes.length === 0`, hiển thị card tích cực 1 dòng (100% đúng). |

**Quy ước bắt buộc cho cả 3 biểu đồ:**
- `isAnimationActive={false}` trên mọi `<Pie>`, `<Bar>`, `<Tooltip>` (chụp POT E2E ổn định và tôn trọng reduced motion).
- `role="img"` + `aria-label` mô tả ý nghĩa chỉ bọc vùng SVG của `ResponsiveContainer`; legend, link, nút điều khiển luôn nằm ngoài `role="img"`.
- Mọi màu dùng biến CSS của [globals.css](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/ui/src/styles/globals.css) (`--foreground`, `--muted-foreground`, `--card`, `--border`, `--muted`, `--success`, `--warn`, `--destructive`) → tự động đồng bộ Light/Dark.
- Responsive `useChartLayout()` theo breakpoint `<360`, `<640`, `<1024`, `>=1024` (giống [question-type-accuracy-chart.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-accuracy-chart.tsx#L38)) → 0 overflow ngang ở `375px`, `768px`, `1440px`.
- Ghi 1 dòng chú thích phụ ở header section: *"Thống kê toàn trung tâm (đồng bộ với email gửi đi), không đổi theo bộ lọc danh sách bên dưới."*

### 4.3. Nâng cấp `weekly-report-student-card.tsx`

- **KHÔNG** nhúng Recharts vào card học viên; chỉ dùng thanh tiến độ CSS thuần (`h-1.5 w-full overflow-hidden rounded-full bg-muted` + thanh con `style={{ width: `${pct}%` }}`, `aria-hidden="true"`).
- Các thanh mini trực quan bổ sung:
  1. Cột **Chuyên cần tuần**: thanh tiến độ khi `attendance.attendanceRate !== null` (màu `bg-success` / `bg-warn` / `bg-destructive`).
  2. Cột **Bài tập & Self Study Plan**: thanh tiến độ hoàn thành BT khi `assignments.dueCount > 0`; thanh tiến độ ghi nhớ từ vựng khi `vocab.totalReviews > 0 && vocab.retentionRate !== null`.
  3. Cột **Top dạng bài hay sai**: dưới mỗi dòng dạng yếu (tối đa 3), thêm thanh stacked lỗi cao `h-1.5` (`wrong` `bg-destructive` + `skipped` `bg-warn` trên nền `bg-muted`, tính từ `totalQuestions > 0` để luôn nằm trong `[0, 100]`).
- **Bảo toàn 100% `data-testid` của PR #1326:**
  - `weekly-report-student-card-${student.studentId}`
  - `weekly-report-student-attention-${student.studentId}`
  - `weekly-report-student-profile-link-${student.studentId}`
  - `weekly-report-student-stats-link-${student.studentId}`
- Có thể gắn `data-testid` mới cho container thanh mini (nếu cần test): `weekly-report-student-mini-bar-attendance-${id}`, `weekly-report-student-mini-bar-assignments-${id}`, `weekly-report-student-weak-bar-${id}-${wt.key}`.

---

## 5. Phân rã file ownership Đợt 2, Kế hoạch kiểm thử & Tiêu chí Done

### 5.1. Phân rã file ownership Đợt 2 (Disjoint Lanes)

| Lane | Chủ sở hữu đề xuất | Danh sách file được phép sửa / tạo | Phụ thuộc |
| --- | --- | --- | --- |
| **2A — Backend / API / Email** | Backend Dev | • `packages/api/src/weekly-student-report-contracts.ts`<br>• `packages/api/src/weekly-student-report-contracts.test.ts`<br>• `packages/api/src/weekly-student-report-email.ts`<br>• `packages/api/src/weekly-student-report-email.test.ts`<br>• `apps/server/src/lib/weekly-student-report/aggregate.ts`<br>• `apps/server/src/lib/weekly-student-report/aggregate.test.ts`<br>• `apps/server/src/routes/weekly-reports.test.ts` | Chạy trước để khoá type `WeeklyReportSummary` |
| **2B — Web Frontend** | Frontend Dev | • `apps/web/src/components/weekly-reports/weekly-report-charts-data.ts` *(mới)*<br>• `apps/web/src/components/weekly-reports/weekly-report-charts-data.test.ts` *(mới)*<br>• `apps/web/src/components/weekly-reports/weekly-report-charts-section.tsx` *(mới)*<br>• `apps/web/src/components/weekly-reports/weekly-report-charts-section.test.tsx` *(mới)*<br>• `apps/web/src/components/weekly-reports/weekly-report-preview-section.tsx`<br>• `apps/web/src/components/weekly-reports/weekly-report-student-card.tsx`<br>• `apps/web/src/components/weekly-reports/weekly-report-tab.test.tsx`<br>• `apps/web/src/lib/repos/weekly-reports.test.ts`<br>• `apps/web/src/routes/_auth/analytics.test.tsx` | Có thể song song sau khi chốt interface ở Lane 2A |
| **2C — E2E & Visual POT** | QA / E2E Dev | • `apps/e2e/specs/weekly-student-email-report.spec.ts`<br>• Ảnh POT đầu ra (chỉ lưu artifact nếu được yêu cầu): `plans/261222-weekly-report-visual-charts/pot/` | Chạy sau khi 2A + 2B hoàn tất |

### 5.2. Ma trận Unit & Integration Tests

| File test | Ca kiểm thử bắt buộc |
| --- | --- |
| `packages/api/src/weekly-student-report-contracts.test.ts` | Hằng `WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX === 6`; `createEmptyWeeklyReportSummary()` trả đủ 27 trường đúng mặc định (`null` cho rate, `[]` cho `topWeakestTypes`). |
| `packages/api/src/weekly-student-report-email.test.ts` | • `clampEmailPct`: `NaN`, `Infinity`, `-5`, `120`, số thập phân.<br>• `computeEmailSegmentWidths`: tổng luôn bằng `100`, phần tử `0` giữ `0`, phần tử dương rất nhỏ tối thiểu `1%`, mảng toàn `0`.<br>• `renderAsciiBar`: `null`, `0`, `50`, `100`, ngoài biên.<br>• `renderStatusDistributionBarHtml`, `renderWeeklyMetricsBarsHtml`, `renderOrgWeakTypesChartHtml` (cả nhánh 0 quiz, 100% đúng, 6 dạng lỗi, `insufficient_data`), `renderStudentMiniBarsHtml` (`compact=false`, `compact=true`, `inactive`).<br>• **Bảo mật:** 0 `<svg`, 0 `<script`, 0 `<img`, 0 `url(`, XSS/BiDi bị escape trên `topWeakestTypes[].label`.<br>• **Dark mode:** đủ rule `.chart-*` ở cả `@media (prefers-color-scheme: dark)` lẫn `[data-ogsc]`.<br>• **Stress 1 / 15 / 40 / 60 / 120 HV tên dài:** khối biểu đồ Phần 1 ≤ `6_144` bytes UTF-8; mọi phần ≤ `80_000 + 2_000` và ≤ `92_000` bytes; mini bar biến mất khi `count > 40`; `renderWeeklyStudentReportFixedBatch` giữ nguyên ranh giới lô retry. |
| `apps/server/src/lib/weekly-student-report/aggregate.test.ts` | • Kiểm tra đầy đủ 8 trường mới trên `summary`.<br>• Ca **chéo học viên**: HV A đúng 10/10 + HV B đúng 2/10 trên `tfng` → org `errorRate = 40%` (không phải `80%`).<br>• Ca `> 6` dạng yếu → cắt đúng top 6 deterministic.<br>• Các biên 0 quiz, 100% đúng, 0 vocab, 0% vocab retention.<br>• Test spy 65 HV / 60 lớp giữ nguyên `singleExecuteCount === 1`, `batchCallCount === 1`, `maxParams <= 100` (chứng minh **0 DB query mới**). |
| `apps/server/src/routes/weekly-reports.test.ts` | • `GET /preview` trả đủ 8 trường mới trong `summary`.<br>• `GET /runs` đọc lại bản ghi có `summary_json` legacy (chỉ 19 trường PR #1326) không lỗi và không tự bịa số liệu. |
| `apps/web/src/components/weekly-reports/weekly-report-charts-data.test.ts` | Test thuần 100% (`node` env): status segments, 0/null/100% metrics, weak types stacked math, student mini bars, `Partial<WeeklyReportSummary>` legacy. |
| `apps/web/src/components/weekly-reports/weekly-report-charts-section.test.tsx` | Mock `ResponsiveContainer` & stub `ResizeObserver` theo pattern [question-type-accuracy-chart.test.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-accuracy-chart.test.tsx). Kiểm tra `role="img"` chỉ bọc SVG, legend nằm ngoài `role="img"`, không xuất hiện `NaN`, nhánh 0 quiz & 100% đúng. |
| `weekly-report-tab.test.tsx`, `weekly-reports.test.ts`, `analytics.test.tsx` | Cập nhật fixture `WeeklyReportSummary`; stub `ResizeObserver` + mock `recharts` `ResponsiveContainer` trong `weekly-report-tab.test.tsx` để pass khi lazy chunk tải trong jsdom; xác nhận toàn bộ `data-testid` cũ của PR #1326 tiếp tục pass. |

### 5.3. Mở rộng Playwright E2E & Chụp ảnh POT (`apps/e2e/specs/weekly-student-email-report.spec.ts`)

1. Giữ nguyên toàn bộ assertion và luồng PR #1326 (tab compatibility, KPI, filter, send-now, bounce/retry `:e1:`, RBAC `ta`).
2. Bổ sung assertion trên dữ liệu đa nhóm (`urgent`, `watch`, `stable`, `inactive`) và nhiều dạng câu hỏi (`tfng`, `headings`, `form`, `mcq`) + từ vựng:
   - `weekly-report-charts-section`, `weekly-report-chart-status`, `weekly-report-chart-metrics`, `weekly-report-chart-weak-types` hiển thị SVG Recharts có kích thước > 0 (`width > 0 && height > 0`).
   - `srcdoc` trong `weekly-report-email-preview-iframe` có marker biểu đồ bảng (`.chart-track` / `BIỂU ĐỒ` / nhãn dạng bài), đồng thời **không** chứa `<svg`, `<script`, `<img`, `url(`.
   - Thanh tiến độ mini hiển thị trên card học viên active (`attention`/`stable`), không hiển thị trên `inactive`.
3. Chụp ảnh POT **3 viewport (`1440×900`, `768×1024`, `375×812`) × Light & Dark** cho:
   - Khối biểu đồ Web + card học viên (`assertNoOverflow` = null).
   - Modal Email Preview (`<iframe sandbox="">`): **lưu ý kỹ thuật bắt buộc** gọi cả `setTheme(page, mode)` **lẫn** `await page.emulateMedia({ colorScheme: mode })` trước khi chụp Modal ở Dark mode để rule `@media (prefers-color-scheme: dark)` bên trong `iframe sandbox=""` kích hoạt đúng.

### 5.4. Lệnh kiểm chứng & Tiêu chí Done

```bash
pnpm check
pnpm check-types
pnpm --filter @teacher-os/api test
pnpm --filter server test
pnpm --filter web test
pnpm test
CAPTURE_POT_DIR=plans/261222-weekly-report-visual-charts/pot \
  pnpm --filter e2e exec playwright test specs/weekly-student-email-report.spec.ts
```

**Tiêu chí Done (Definition of Done):**
- [ ] `git diff` không chạm `packages/db/` (0 migration, 0 schema change).
- [ ] Test spy `aggregate.test.ts` (65 HV / 60 lớp) vẫn đạt `singleExecuteCount === 1`, `batchCallCount === 1`, `maxParams <= 100`.
- [ ] Test `GET /runs` đọc `summary_json` legacy PR #1326 pass 100%.
- [ ] Toàn bộ khối biểu đồ email Phần 1 ≤ 6 KB UTF-8; 0 `<svg>/<script>/<img>/url()`; stress 120 HV pass target `80_000` (+2 KB tolerance) & hard ceiling `92_000`.
- [ ] Biểu đồ Web lazy-load tách chunk qua `React.lazy`, pass `code-splitting-guard.test.ts`, giữ nguyên 100% `data-testid` của PR #1326 trên student card.
- [ ] 0 PII (không có email thật trong code/spec/fixture/E2E).
- [ ] `pnpm check`, `pnpm check-types`, `pnpm test`, và Playwright E2E spec (kèm ảnh POT Web + Modal Email Preview 3 viewport Light/Dark) đều xanh.

---

## 6. Rủi ro kỹ thuật & Điểm cần đối chiếu với Linh (UX)

### 6.1. Rủi ro kỹ thuật & hướng giảm thiểu

| Rủi ro | Mức độ | Giảm thiểu trong thiết kế |
| --- | --- | --- |
| **Gmail clip ở biên `40` học viên** (vừa bật mini bar, vừa có biểu đồ Phần 1) | Cao | `splitToTargetBudget` đo động `part1BaseBytes` (đã gồm khối biểu đồ Phần 1) và tự chia đôi lô vượt `80_000` bytes; test stress bổ sung mốc chính xác `count = 40`. |
| **Outlook Desktop collapse thanh `<td>` rỗng** hoặc phóng đại chiều cao theo font size | Trung bình | Mọi ô fill/track dùng `&nbsp;`, `font-size:1px;line-height:1px;height:...px;`, thuộc tính `bgcolor` dự phòng, và lược bỏ ô `0%`. |
| **Recharts v3 deprecated `<Cell>`** (trên `recharts@^3.10.1`) | Thấp | Truyền `fill` trực tiếp trên từng object dữ liệu (`Pie`) và dùng custom `<Rectangle>` shape (`Bar`). |
| **`weekly-report-tab.test.tsx` lỗi thiếu `ResizeObserver` / `ResponsiveContainer` width=0 trong jsdom** | Trung bình | Stub `ResizeObserver` và mock `recharts` `ResponsiveContainer` giống [question-type-stats-panel.test.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/analytics/question-type-stats-panel.test.tsx). |
| **Modal Email Preview (`<iframe sandbox="">`) không đổi Dark mode khi chỉ toggle class `.dark` trên `<html>`** | Trung bình | Email HTML dùng `@media (prefers-color-scheme: dark)` độc lập với app shell. E2E cần gọi `page.emulateMedia({ colorScheme: "dark" })` để POT phản ánh đúng Dark mode email; có thể cân nhắc bổ sung note nhỏ trên UI preview ở đợt sau nếu giáo viên dùng theme app ngược với OS. |
| **Bản ghi `summary_json` cũ thiếu 8 trường mới** | Thấp | `WeeklyReportRunItem.summary` là `Partial<WeeklyReportSummary>`; toàn bộ helper chart email & web đều coalesce phòng thủ. |

### 6.2. Điểm cần đối chiếu với Linh (UX Designer) trước khi khoá Đợt 2B/2C

1. **Dạng biểu đồ phân bổ học viên trên Web (Card 1):** Đề xuất Donut (`PieChart`) có tổng số HV ở tâm vs thanh ngang xếp chồng 100% — xác nhận phương án phù hợp nhất ở viewport `375px`.
2. **Phạm vi dữ liệu biểu đồ vs bộ lọc danh sách:** Xác nhận đặt khối biểu đồ toàn trung tâm ngay dưới 4 KPI card và trên `weekly-report-filter-bar` kèm dòng chú thích *"không đổi theo bộ lọc danh sách"*.
3. **Biểu đồ Top dạng bài yếu trong Email:** Đề xuất thanh stacked 3 phần (`Sai` đỏ + `Bỏ trống` vàng + `Đúng` nền xám nhạt để đồng nhất thị giác với Web) vs chỉ vẽ 2 phần lỗi trên track trung tính.
4. **Trạng thái rỗng khi `totalQuizQuestions === 0`:** Đề xuất ẩn Card 3 (tránh rác thị giác) vs hiện thẻ rỗng gọn 1 dòng.
5. **Tuần chưa có hoạt động nào (`inactiveCount === totalStudents`):** Xác nhận giữ Card 2 với thanh rỗng + chữ `—` hay thu gọn thành banner thông báo.
6. **Ngưỡng màu thống nhất (`>= 80%` xanh / `60–79%` vàng / `< 60%` đỏ)** cho cả 4 chỉ số (Chuyên cần, Hoàn thành BT, Độ chính xác Quiz, Ghi nhớ Từ vựng).
7. **Tên tiếng Việt cuối cùng & nhãn legend** (`Ngay` / `Theo dõi` / `Ổn định` / `Chưa HĐ`, `data-testid` của 3 card biểu đồ và thanh mini trên student card).
