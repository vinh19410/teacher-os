import {
	computeEmailSegmentWidths,
	WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX,
	type WeeklyReportAttentionSeverity,
	type WeeklyReportStudentGroup,
	type WeeklyReportStudentItem,
	type WeeklyReportSummary,
	type WeeklyReportWeakQuestionType,
} from "@teacher-os/api/weekly-student-report-contracts";
import {
	fmtViInt,
	fmtViPct,
} from "@/components/analytics/question-type-stats-search";

export const WEEKLY_STUDENT_PROGRESS_DEFAULT_LIMIT = 10;
export const NO_DATA_LABEL = "Chưa có dữ liệu";
export const MIN_RELIABLE_SAMPLE = 5;

export type ChartTone = "urgent" | "watch" | "stable" | "inactive" | "empty";
export type RateTone = Exclude<ChartTone, "inactive">;
export type WeeklyStudentProgressMetric = "completion" | "attendance" | "quiz";

export interface WeeklyStatusSegment {
	key: "urgent" | "watch" | "stable" | "inactive";
	label: string;
	count: number;
	pct: number;
	fill: string;
	dotClass: string;
	description: string;
}

export interface WeeklyStatusDistributionData {
	total: number;
	segments: WeeklyStatusSegment[];
	activeSegments: WeeklyStatusSegment[];
	allInactive: boolean;
}

export interface WeeklyMetricBarDatum {
	key: "attendance" | "completion" | "quiz_accuracy" | "vocab_retention";
	label: string;
	shortLabel: string;
	rate: number | null;
	barValue: number;
	displayValue: string;
	numerator: number;
	denominator: number;
	detail: string;
	tone: RateTone;
	fill: string;
	isZeroActual: boolean;
}

export interface WeeklyWeakTypeChartDatum {
	key: string;
	label: string;
	skillLabel: string;
	totalQuestions: number;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
	incorrectCount: number;
	wrongVal: number;
	skippedVal: number;
	correctVal: number;
	wrongPctDisplay: number;
	skippedPctDisplay: number;
	correctPctDisplay: number;
	errorRate: number;
	accuracyRate: number;
	isReliable: boolean;
	endLabel: string;
	rightmostSegment: "wrong" | "skipped" | "correct";
	item: WeeklyReportWeakQuestionType;
}

export interface WeeklyStudentProgressDatum {
	studentId: string;
	studentName: string;
	classNames: string[];
	group: WeeklyReportStudentGroup;
	attentionSeverity: WeeklyReportAttentionSeverity | null;
	groupLabel: string;
	rate: number | null;
	barValue: number;
	displayValue: string;
	detail: string;
	contextNote: string;
	tone: RateTone;
	fill: string;
	isZeroActual: boolean;
}

export interface WeeklyStudentProgressChartResult {
	metric: WeeklyStudentProgressMetric;
	metricLabel: string;
	metricNamePlain: string;
	items: WeeklyStudentProgressDatum[];
	totalCount: number;
	allInactive: boolean;
	hasAnyMetricData: boolean;
}

export interface StudentCardBarMetric {
	rate: number;
	ariaValueNow: number;
	widthPct: number;
	isZeroActual: boolean;
	displayValue: string;
	tone: Exclude<RateTone, "empty">;
	barClass: string;
	ariaLabel: string;
}

export interface StudentCardMiniBars {
	attendance: StudentCardBarMetric | null;
	assignments: StudentCardBarMetric | null;
	quiz: StudentCardBarMetric | null;
}

function safeNonNegInt(value: number | undefined): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return 0;
	}
	return Math.round(value);
}

function safeFiniteRate(value: number | null | undefined): number | null {
	if (typeof value !== "number" || !Number.isFinite(value)) return null;
	return value;
}

export function clampChartPct(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	if (value >= 100) return 100;
	return Math.round(value * 10) / 10;
}

export function formatRatePct(rate: number): string {
	const clamped = clampChartPct(rate);
	if (Number.isInteger(clamped)) {
		return `${fmtViInt(clamped)}%`;
	}
	return `${fmtViPct(clamped)}%`;
}

export function toneForRate(rate: number | null): RateTone {
	if (rate === null || !Number.isFinite(rate)) return "empty";
	const clamped = clampChartPct(rate);
	if (clamped >= 80) return "stable";
	if (clamped >= 60) return "watch";
	return "urgent";
}

export function fillForTone(tone: ChartTone): string {
	if (tone === "stable") return "var(--success)";
	if (tone === "watch") return "var(--warn)";
	if (tone === "urgent") return "var(--destructive)";
	if (tone === "inactive") return "var(--muted-foreground)";
	return "var(--border)";
}

export function barClassForTone(tone: Exclude<RateTone, "empty">): string {
	if (tone === "stable") return "bg-success";
	if (tone === "watch") return "bg-warn";
	return "bg-destructive";
}

export function buildStatusDistributionData(
	summary: Partial<WeeklyReportSummary>,
): WeeklyStatusDistributionData {
	const urgent = safeNonNegInt(summary.urgentCount);
	const watch = safeNonNegInt(summary.watchCount);
	const stable = safeNonNegInt(summary.stableCount);
	const inactive = safeNonNegInt(summary.inactiveCount);
	const groupSum = urgent + watch + stable + inactive;
	const total = Math.max(safeNonNegInt(summary.totalStudents), groupSum);
	const widths = computeEmailSegmentWidths([urgent, watch, stable, inactive]);

	const segments: WeeklyStatusSegment[] = [
		{
			key: "urgent",
			label: "Cần chú ý ngay",
			count: urgent,
			pct: urgent > 0 ? (widths[0] ?? 0) : 0,
			fill: fillForTone("urgent"),
			dotClass: "bg-destructive",
			description:
				"Vắng không bù, ≥ 2 bài quá hạn hoặc dạng bài sai nghiêm trọng",
		},
		{
			key: "watch",
			label: "Cần theo dõi",
			count: watch,
			pct: watch > 0 ? (widths[1] ?? 0) : 0,
			fill: fillForTone("watch"),
			dotClass: "bg-warn",
			description:
				"Đi trễ nhiều, vắng ≥ 2 buổi, 1 bài quá hạn hoặc độ chính xác cần lưu ý",
		},
		{
			key: "stable",
			label: "Ổn định",
			count: stable,
			pct: stable > 0 ? (widths[2] ?? 0) : 0,
			fill: fillForTone("stable"),
			dotClass: "bg-success",
			description: "Tham gia học và nộp bài đều đặn trong tuần",
		},
		{
			key: "inactive",
			label: "Chưa có hoạt động",
			count: inactive,
			pct: inactive > 0 ? (widths[3] ?? 0) : 0,
			fill: fillForTone("inactive"),
			dotClass: "bg-muted-foreground",
			description: "Chưa ghi nhận buổi học, bài nộp hoặc luyện tập trong tuần",
		},
	];

	return {
		total,
		segments,
		activeSegments: segments.filter((segment) => segment.count > 0),
		allInactive:
			total > 0 && inactive > 0 && urgent === 0 && watch === 0 && stable === 0,
	};
}

function buildMetricBarDatum(input: {
	key: WeeklyMetricBarDatum["key"];
	label: string;
	shortLabel: string;
	numeratorRaw: number | undefined;
	denominatorRaw: number | undefined;
	rateRaw: number | null | undefined;
	unit: string;
	emptyDetail: string;
}): WeeklyMetricBarDatum {
	const numerator = safeNonNegInt(input.numeratorRaw);
	const denominator = safeNonNegInt(input.denominatorRaw);
	const hasDenominatorField = input.denominatorRaw !== undefined;
	const rawRate = safeFiniteRate(input.rateRaw);
	const effectiveRate =
		hasDenominatorField && denominator === 0 ? null : rawRate;

	if (effectiveRate === null) {
		return {
			key: input.key,
			label: input.label,
			shortLabel: input.shortLabel,
			rate: null,
			barValue: 0,
			displayValue: NO_DATA_LABEL,
			numerator,
			denominator,
			detail: input.emptyDetail,
			tone: "empty",
			fill: fillForTone("empty"),
			isZeroActual: false,
		};
	}

	const clamped = clampChartPct(effectiveRate);
	const tone = toneForRate(clamped);
	return {
		key: input.key,
		label: input.label,
		shortLabel: input.shortLabel,
		rate: clamped,
		barValue: clamped,
		displayValue: formatRatePct(clamped),
		numerator,
		denominator,
		detail:
			denominator > 0
				? `${fmtViInt(numerator)}/${fmtViInt(denominator)} ${input.unit}`
				: input.emptyDetail,
		tone,
		fill: fillForTone(tone),
		isZeroActual: clamped === 0,
	};
}

export function buildWeeklyMetricsComparisonData(
	summary: Partial<WeeklyReportSummary>,
): WeeklyMetricBarDatum[] {
	return [
		buildMetricBarDatum({
			key: "attendance",
			label: "Chuyên cần",
			shortLabel: "Chuyên cần",
			numeratorRaw: summary.totalSessionsPresentOrLate,
			denominatorRaw: summary.totalSessionsAttendedDenominator,
			rateRaw: summary.overallAttendanceRate,
			unit: "buổi",
			emptyDetail: "Chưa có buổi học đã điểm danh trong tuần",
		}),
		buildMetricBarDatum({
			key: "completion",
			label: "Hoàn thành bài tập",
			shortLabel: "Hoàn thành BT",
			numeratorRaw: summary.totalAssignmentsSubmitted,
			denominatorRaw: summary.totalAssignmentsDue,
			rateRaw: summary.overallCompletionRate,
			unit: "bài",
			emptyDetail: "Chưa có bài tập đến hạn trong tuần",
		}),
		buildMetricBarDatum({
			key: "quiz_accuracy",
			label: "Độ chính xác Quiz",
			shortLabel: "Chính xác Quiz",
			numeratorRaw: summary.totalQuizCorrect,
			denominatorRaw: summary.totalQuizQuestions,
			rateRaw: summary.overallQuizAccuracyRate,
			unit: "câu",
			emptyDetail: "Chưa có bài tự chấm trong tuần",
		}),
		buildMetricBarDatum({
			key: "vocab_retention",
			label: "Tỷ lệ nhớ từ vựng",
			shortLabel: "Nhớ từ vựng",
			numeratorRaw: summary.totalVocabGoodReviews,
			denominatorRaw: summary.totalVocabReviews,
			rateRaw: summary.overallVocabRetentionRate,
			unit: "lượt",
			emptyDetail: "Chưa có lượt ôn từ vựng trong tuần",
		}),
	];
}

export function buildOrgWeakTypesChartData(
	summary: Partial<WeeklyReportSummary>,
	compact = false,
): WeeklyWeakTypeChartDatum[] {
	const rawList = Array.isArray(summary.topWeakestTypes)
		? summary.topWeakestTypes
		: [];
	const results: WeeklyWeakTypeChartDatum[] = [];

	for (const wt of rawList.slice(0, WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX)) {
		const totalQuestions = safeNonNegInt(wt.totalQuestions);
		if (totalQuestions <= 0) continue;

		const wrongCount = safeNonNegInt(wt.wrongCount);
		const skippedCount = safeNonNegInt(wt.skippedCount);
		const correctCount = Math.max(
			0,
			totalQuestions - wrongCount - skippedCount,
		);
		const incorrectCount =
			typeof wt.incorrectCount === "number" &&
			Number.isFinite(wt.incorrectCount) &&
			wt.incorrectCount >= 0
				? Math.round(wt.incorrectCount)
				: wrongCount + skippedCount;

		const wrongVal = (wrongCount / totalQuestions) * 100;
		const skippedVal = (skippedCount / totalQuestions) * 100;
		const correctVal = Math.max(0, 100 - wrongVal - skippedVal);

		const isReliable =
			wt.priority !== "insufficient_data" &&
			totalQuestions >= MIN_RELIABLE_SAMPLE;
		const rawErrorRate =
			typeof wt.errorRate === "number" && Number.isFinite(wt.errorRate)
				? wt.errorRate
				: ((wrongCount + skippedCount) / totalQuestions) * 100;
		const errorRate = clampChartPct(rawErrorRate);
		const accuracyRate = clampChartPct(100 - errorRate);
		const star = isReliable ? "" : "*";
		const endLabel = compact
			? `${fmtViPct(errorRate)}%${star}`
			: `${fmtViPct(errorRate)}% sai${star}`;

		const rightmostSegment: WeeklyWeakTypeChartDatum["rightmostSegment"] =
			correctCount > 0 ? "correct" : skippedCount > 0 ? "skipped" : "wrong";

		results.push({
			key: wt.key,
			label: wt.label,
			skillLabel: wt.skillLabel,
			totalQuestions,
			correctCount,
			wrongCount,
			skippedCount,
			incorrectCount,
			wrongVal,
			skippedVal,
			correctVal,
			wrongPctDisplay: Math.round(wrongVal * 10) / 10,
			skippedPctDisplay: Math.round(skippedVal * 10) / 10,
			correctPctDisplay: Math.round(correctVal * 10) / 10,
			errorRate,
			accuracyRate,
			isReliable,
			endLabel,
			rightmostSegment,
			item: wt,
		});
	}

	return results;
}

const PROGRESS_METRIC_META: Record<
	WeeklyStudentProgressMetric,
	{ metricLabel: string; metricNamePlain: string }
> = {
	completion: {
		metricLabel: "Hoàn thành BT (%)",
		metricNamePlain: "Hoàn thành bài tập",
	},
	attendance: {
		metricLabel: "Chuyên cần (%)",
		metricNamePlain: "Chuyên cần",
	},
	quiz: {
		metricLabel: "Độ chính xác Quiz (%)",
		metricNamePlain: "Độ chính xác Quiz",
	},
};

function groupLabelForStudent(student: WeeklyReportStudentItem): string {
	if (student.group === "attention" && student.attentionSeverity === "urgent") {
		return "Cần chú ý ngay";
	}
	if (student.group === "attention") {
		return "Cần theo dõi";
	}
	if (student.group === "inactive") {
		return "Chưa có hoạt động";
	}
	return "Ổn định";
}

function progressTierRank(datum: WeeklyStudentProgressDatum): number {
	if (datum.group === "attention" && datum.attentionSeverity === "urgent") {
		return 0;
	}
	if (datum.group === "attention") return 1;
	if (datum.group === "stable") return 2;
	return 3;
}

function extractStudentMetric(
	student: WeeklyReportStudentItem,
	metric: WeeklyStudentProgressMetric,
): { rate: number | null; detail: string } {
	if (metric === "completion") {
		const due = safeNonNegInt(student.assignments.dueCount);
		const submitted = safeNonNegInt(student.assignments.submittedCount);
		if (due <= 0) {
			return { rate: null, detail: "Chưa có bài tập đến hạn" };
		}
		return {
			rate: clampChartPct(Math.round((submitted / due) * 100)),
			detail: `${fmtViInt(submitted)}/${fmtViInt(due)} bài đã nộp`,
		};
	}

	if (metric === "attendance") {
		const denom = safeNonNegInt(student.attendance.attendedDenominator);
		const rawRate = safeFiniteRate(student.attendance.attendanceRate);
		if (denom <= 0 || rawRate === null) {
			return { rate: null, detail: "Chưa có buổi đã điểm danh" };
		}
		const presentOrLate =
			safeNonNegInt(student.attendance.presentCount) +
			safeNonNegInt(student.attendance.lateCount);
		return {
			rate: clampChartPct(rawRate),
			detail: `${fmtViInt(presentOrLate)}/${fmtViInt(denom)} buổi có mặt`,
		};
	}

	const totalQ = safeNonNegInt(student.objectiveQuiz.totalQuestions);
	const rawQuizRate = safeFiniteRate(student.objectiveQuiz.accuracyRate);
	if (totalQ <= 0 || rawQuizRate === null) {
		return { rate: null, detail: "Chưa có bài tự chấm" };
	}
	return {
		rate: clampChartPct(rawQuizRate),
		detail: `Đúng ${fmtViInt(safeNonNegInt(student.objectiveQuiz.correctCount))}/${fmtViInt(totalQ)} câu`,
	};
}

function buildContextNote(student: WeeklyReportStudentItem): string {
	const parts: string[] = [];
	const overdue = safeNonNegInt(student.assignments.overdueUnsubmittedCount);
	const unexcused = safeNonNegInt(student.attendance.unexcusedCount);
	const late = safeNonNegInt(student.attendance.lateCount);
	if (overdue > 0) parts.push(`${fmtViInt(overdue)} quá hạn`);
	if (unexcused > 0) parts.push(`${fmtViInt(unexcused)} vắng không bù`);
	if (late > 0) parts.push(`${fmtViInt(late)} đi trễ`);
	return parts.join(" · ");
}

export function buildStudentProgressChartData(
	students: readonly WeeklyReportStudentItem[],
	metric: WeeklyStudentProgressMetric,
): WeeklyStudentProgressChartResult {
	const meta = PROGRESS_METRIC_META[metric];
	const items: WeeklyStudentProgressDatum[] = students.map((student) => {
		const { rate, detail } = extractStudentMetric(student, metric);
		const tone = toneForRate(rate);
		return {
			studentId: student.studentId,
			studentName: student.studentName,
			classNames: student.classes.map((cls) => cls.className),
			group: student.group,
			attentionSeverity: student.attentionSeverity,
			groupLabel: groupLabelForStudent(student),
			rate,
			barValue: rate ?? 0,
			displayValue: rate === null ? NO_DATA_LABEL : formatRatePct(rate),
			detail,
			contextNote: buildContextNote(student),
			tone,
			fill: fillForTone(tone),
			isZeroActual: rate === 0,
		};
	});

	items.sort((a, b) => {
		const tierDiff = progressTierRank(a) - progressTierRank(b);
		if (tierDiff !== 0) return tierDiff;

		if (a.group !== "inactive") {
			const aNull = a.rate === null;
			const bNull = b.rate === null;
			if (aNull !== bNull) return aNull ? 1 : -1;
			if (a.rate !== null && b.rate !== null && a.rate !== b.rate) {
				return a.rate - b.rate;
			}
		}

		const nameDiff = a.studentName.localeCompare(b.studentName, "vi", {
			sensitivity: "base",
		});
		if (nameDiff !== 0) return nameDiff;
		return a.studentId.localeCompare(b.studentId);
	});

	return {
		metric,
		metricLabel: meta.metricLabel,
		metricNamePlain: meta.metricNamePlain,
		items,
		totalCount: items.length,
		allInactive:
			items.length > 0 && items.every((item) => item.group === "inactive"),
		hasAnyMetricData: items.some((item) => item.rate !== null),
	};
}

function makeStudentBarMetric(
	rawRate: number | null | undefined,
	ariaLabelPrefix: string,
	studentName: string,
): StudentCardBarMetric | null {
	const safe = safeFiniteRate(rawRate);
	if (safe === null) return null;
	const rate = clampChartPct(safe);
	const tone = toneForRate(rate);
	if (tone === "empty") return null;
	const displayValue = formatRatePct(rate);
	return {
		rate,
		ariaValueNow: Math.round(rate),
		widthPct: rate,
		isZeroActual: rate === 0,
		displayValue,
		tone,
		barClass: barClassForTone(tone),
		ariaLabel: `${ariaLabelPrefix} của ${studentName}: ${displayValue}`,
	};
}

export function buildStudentCardMiniBars(
	student: WeeklyReportStudentItem,
): StudentCardMiniBars {
	if (student.group === "inactive") {
		return { attendance: null, assignments: null, quiz: null };
	}

	const attendance =
		safeNonNegInt(student.attendance.attendedDenominator) > 0
			? makeStudentBarMetric(
					student.attendance.attendanceRate,
					"Tỷ lệ chuyên cần tuần",
					student.studentName,
				)
			: null;

	const assignmentDue = safeNonNegInt(student.assignments.dueCount);
	const assignments =
		assignmentDue > 0
			? makeStudentBarMetric(
					Math.round(
						(safeNonNegInt(student.assignments.submittedCount) /
							assignmentDue) *
							100,
					),
					"Tỷ lệ hoàn thành bài tập tuần",
					student.studentName,
				)
			: null;

	const quiz =
		safeNonNegInt(student.objectiveQuiz.totalQuestions) > 0
			? makeStudentBarMetric(
					student.objectiveQuiz.accuracyRate,
					"Độ chính xác bài tự chấm tuần",
					student.studentName,
				)
			: null;

	return { attendance, assignments, quiz };
}
