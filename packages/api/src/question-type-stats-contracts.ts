import { z } from "zod";
import { QUIZ_TYPE_DISPLAY, quizTypeDisplay } from "./contracts";
import { AUTO_GRADABLE_SKILLS, type AutoGradableSkill } from "./lib/ielts-band";
import { canonicalizePracticeType } from "./lib/practice-type-catalog";

export const QUESTION_TYPE_STATS_SKILLS = AUTO_GRADABLE_SKILLS;
export type QuestionTypeStatsSkill = AutoGradableSkill;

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
	"incorrect_desc",
	"error_rate_desc",
] as const;
export type QuestionTypeStatsSort = (typeof QUESTION_TYPE_STATS_SORTS)[number];

export const QUESTION_TYPE_PRIORITIES = [
	"urgent",
	"watch",
	"stable",
	"insufficient_data",
] as const;
export type QuestionTypePriority = (typeof QUESTION_TYPE_PRIORITIES)[number];

export const QUESTION_TYPE_ERROR_PATTERNS = [
	"none",
	"skip_dominant",
	"mixed",
	"wrong_dominant",
] as const;
export type QuestionTypeErrorPattern =
	(typeof QUESTION_TYPE_ERROR_PATTERNS)[number];

export const QUESTION_TYPE_INSIGHT_ERROR_PATTERNS = [
	"skip_dominant",
	"mixed",
	"wrong_dominant",
] as const;
export type QuestionTypeInsightErrorPattern =
	(typeof QUESTION_TYPE_INSIGHT_ERROR_PATTERNS)[number];

export const QUESTION_TYPE_INSIGHTS_STATUSES = [
	"action_needed",
	"all_stable",
	"insufficient_data",
] as const;
export type QuestionTypeInsightsStatus =
	(typeof QUESTION_TYPE_INSIGHTS_STATUSES)[number];

export const AT_RISK_STUDENT_SEVERITIES = ["urgent", "watch"] as const;
export type AtRiskStudentSeverity = (typeof AT_RISK_STUDENT_SEVERITIES)[number];

export const MAX_ATTEMPTS_SCAN = 500;
export const MAX_RECENT_ATTEMPTS = 10;
export const MAX_AT_RISK_STUDENTS = 15;
export const MAX_INSIGHT_RECOMMENDATIONS = 3;
export const MIN_RELIABLE_QUESTIONS = 5;
export const URGENT_ERROR_RATE_PCT = 40;
export const URGENT_VOLUME_ERROR_RATE_PCT = 30;
export const URGENT_VOLUME_MIN_INCORRECT = 10;
export const WATCH_ERROR_RATE_PCT = 20;
export const AT_RISK_ERROR_RATE_PCT = 35;
export const AT_RISK_URGENT_ERROR_RATE_PCT = 40;
export const SKIP_DOMINANT_SHARE = 0.5;
export const MIXED_ERROR_SHARE = 0.25;
export const UNKNOWN_QUESTION_TYPE = "other";
export const DELETED_TEST_TITLE = "Đề đã xóa";

export const QUESTION_TYPE_SKILL_LABELS: Record<
	QuestionTypeStatsSkill,
	string
> = {
	reading: "Reading",
	listening: "Listening",
	grammar: "Grammar",
	vocabulary: "Vocabulary",
};

export const ERROR_PATTERN_DIAGNOSIS_LABELS: Record<
	QuestionTypeInsightErrorPattern,
	string
> = {
	skip_dominant: "Lỗi bỏ trống / thiếu giờ",
	mixed: "Sai đáp án & bỏ trống",
	wrong_dominant: "Sai đáp án / vướng bẫy",
};

export const questionTypeStatsQuerySchema = z.object({
	studentId: z.string().trim().min(1).max(128).optional(),
	classId: z.string().trim().min(1).max(128).optional(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILL_FILTERS).default("all"),
	mode: z.enum(QUESTION_TYPE_STATS_MODES).default("all"),
	period: z.enum(QUESTION_TYPE_STATS_PERIODS).default("30d"),
	sortBy: z.enum(QUESTION_TYPE_STATS_SORTS).default("incorrect_desc"),
});
export type QuestionTypeStatsQuery = z.infer<
	typeof questionTypeStatsQuerySchema
>;

export const questionTypeRecentAttemptSchema = z.object({
	attemptId: z.string(),
	mode: z.enum(["assignment", "practice"]),
	isStudyPack: z.boolean(),
	title: z.string(),
	studentId: z.string(),
	studentName: z.string(),
	classId: z.string().nullable(),
	className: z.string().nullable(),
	submittedAt: z.string(),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	incorrectCount: z.number().int().min(0),
	totalQuestions: z.number().int().min(1),
	errorRate: z.number().min(0).max(100),
	canOpenReview: z.boolean(),
});
export type QuestionTypeRecentAttempt = z.infer<
	typeof questionTypeRecentAttemptSchema
>;

export const questionTypeStatItemSchema = z.object({
	key: z.string(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	skillLabel: z.string(),
	questionType: z.string(),
	label: z.string(),
	totalQuestions: z.number().int().min(1),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	incorrectCount: z.number().int().min(0),
	accuracyRate: z.number().min(0).max(100),
	errorRate: z.number().min(0).max(100),
	skipRate: z.number().min(0).max(100),
	skippedShare: z.number().min(0).max(1),
	errorPattern: z.enum(QUESTION_TYPE_ERROR_PATTERNS),
	attemptCount: z.number().int().min(1),
	studentCount: z.number().int().min(1),
	priority: z.enum(QUESTION_TYPE_PRIORITIES),
	isReliable: z.boolean(),
	remediationHint: z.string(),
	recentAttempts: z
		.array(questionTypeRecentAttemptSchema)
		.max(MAX_RECENT_ATTEMPTS),
});
export type QuestionTypeStatItem = z.infer<typeof questionTypeStatItemSchema>;

export const questionTypeTopWeaknessSchema = z.object({
	key: z.string(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	skillLabel: z.string(),
	questionType: z.string(),
	label: z.string(),
	incorrectCount: z.number().int().min(1),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	totalQuestions: z.number().int().min(1),
	errorRate: z.number().min(0).max(100),
	priority: z.enum(QUESTION_TYPE_PRIORITIES),
	isReliable: z.boolean(),
});
export type QuestionTypeTopWeakness = z.infer<
	typeof questionTypeTopWeaknessSchema
>;

export const questionTypeSkillBreakdownSchema = z.object({
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	label: z.string(),
	totalQuestions: z.number().int().min(0),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	incorrectCount: z.number().int().min(0),
	accuracyRate: z.number().min(0).max(100),
	errorRate: z.number().min(0).max(100),
	attemptCount: z.number().int().min(0),
});
export type QuestionTypeSkillBreakdown = z.infer<
	typeof questionTypeSkillBreakdownSchema
>;

export const questionTypeInsightRecommendationSchema = z.object({
	key: z.string(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	skillLabel: z.string(),
	questionType: z.string(),
	label: z.string(),
	priority: z.enum(["urgent", "watch"]),
	errorPattern: z.enum(QUESTION_TYPE_INSIGHT_ERROR_PATTERNS),
	diagnosisLabel: z.string(),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	incorrectCount: z.number().int().min(1),
	totalQuestions: z.number().int().min(MIN_RELIABLE_QUESTIONS),
	errorRate: z.number().min(0).max(100),
	actionHint: z.string(),
});
export type QuestionTypeInsightRecommendation = z.infer<
	typeof questionTypeInsightRecommendationSchema
>;

export const questionTypeInsightsSchema = z.object({
	status: z.enum(QUESTION_TYPE_INSIGHTS_STATUSES),
	headline: z.string(),
	recommendations: z
		.array(questionTypeInsightRecommendationSchema)
		.max(MAX_INSIGHT_RECOMMENDATIONS),
});
export type QuestionTypeInsights = z.infer<typeof questionTypeInsightsSchema>;

export const questionTypeAtRiskWeakestTypeSchema = z.object({
	key: z.string(),
	skill: z.enum(QUESTION_TYPE_STATS_SKILLS),
	skillLabel: z.string(),
	questionType: z.string(),
	label: z.string(),
	incorrectCount: z.number().int().min(1),
	totalQuestions: z.number().int().min(1),
	errorRate: z.number().min(0).max(100),
	errorPattern: z.enum(QUESTION_TYPE_INSIGHT_ERROR_PATTERNS),
});
export type QuestionTypeAtRiskWeakestType = z.infer<
	typeof questionTypeAtRiskWeakestTypeSchema
>;

export const questionTypeAtRiskStudentSchema = z.object({
	studentId: z.string(),
	studentName: z.string(),
	classNames: z.array(z.string()),
	severity: z.enum(AT_RISK_STUDENT_SEVERITIES),
	totalQuestions: z.number().int().min(MIN_RELIABLE_QUESTIONS),
	correctCount: z.number().int().min(0),
	wrongCount: z.number().int().min(0),
	skippedCount: z.number().int().min(0),
	incorrectCount: z.number().int().min(0),
	accuracyRate: z.number().min(0).max(100),
	errorRate: z.number().min(0).max(100),
	attemptCount: z.number().int().min(1),
	lastSubmittedAt: z.string(),
	weakestType: questionTypeAtRiskWeakestTypeSchema.nullable(),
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
	incorrectCount: z.number().int().min(0),
	overallAccuracyRate: z.number().min(0).max(100),
	overallErrorRate: z.number().min(0).max(100),
	overallSkipRate: z.number().min(0).max(100),
	urgentTypeCount: z.number().int().min(0),
	watchTypeCount: z.number().int().min(0),
	atRiskStudentCount: z.number().int().min(0),
	topWeakness: questionTypeTopWeaknessSchema.nullable(),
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
	periodFrom: z.string().nullable(),
});
export type QuestionTypeStatsScope = z.infer<
	typeof questionTypeStatsScopeSchema
>;

export const questionTypeStatsExcludedSchema = z.object({
	shadowing: z.number().int().min(0),
	corrupt: z.number().int().min(0),
	unresolvedDeletedTest: z.number().int().min(0),
});
export type QuestionTypeStatsExcluded = z.infer<
	typeof questionTypeStatsExcludedSchema
>;

export const questionTypeStatsResponseSchema = z.object({
	scope: questionTypeStatsScopeSchema,
	filters: questionTypeStatsQuerySchema,
	scannedAttempts: z.number().int().min(0),
	truncated: z.boolean(),
	scanLimit: z.number().int().min(1),
	excludedAttempts: questionTypeStatsExcludedSchema,
	summary: questionTypeStatsSummarySchema,
	items: z.array(questionTypeStatItemSchema),
	insights: questionTypeInsightsSchema,
	atRiskStudents: z
		.array(questionTypeAtRiskStudentSchema)
		.max(MAX_AT_RISK_STUDENTS),
});
export type QuestionTypeStatsResponse = z.infer<
	typeof questionTypeStatsResponseSchema
>;

/**
 * Chuẩn hóa dạng câu hỏi cho cả 4 kỹ năng tự chấm (`reading`, `listening`,
 * `grammar`, `vocabulary`). Tái sử dụng `RAW_TO_CANONICAL_AUTO_TYPE` bên trong
 * `canonicalizePracticeType("reading", rawType)` để giữ 1 nguồn alias duy nhất.
 */
export function canonicalizeQuestionStatType(
	_skill: QuestionTypeStatsSkill,
	rawType: string,
): string {
	const normalized = rawType.trim().toLowerCase();
	if (!normalized || normalized === "shadowing") return UNKNOWN_QUESTION_TYPE;
	const canonical = canonicalizePracticeType("reading", normalized);
	if (!canonical || !Object.hasOwn(QUIZ_TYPE_DISPLAY, canonical)) {
		return UNKNOWN_QUESTION_TYPE;
	}
	return canonical;
}

export function questionStatTypeLabel(canonicalType: string): string {
	if (
		canonicalType === UNKNOWN_QUESTION_TYPE ||
		!Object.hasOwn(QUIZ_TYPE_DISPLAY, canonicalType)
	) {
		return "Dạng khác";
	}
	return quizTypeDisplay(canonicalType).label;
}

const UNAMBIGUOUS_SKILL_BY_CANONICAL_TYPE: ReadonlyMap<
	string,
	QuestionTypeStatsSkill
> = new Map([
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
	["form", "listening"],
	["map", "listening"],
	["notes", "listening"],
	["flow", "listening"],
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
 * Trả `null` khi không có dấu hiệu đơn nghĩa hoặc có >= 2 kỹ năng xung đột.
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

export function computeSkippedShare(
	skippedCount: number,
	incorrectCount: number,
): number {
	if (incorrectCount <= 0) return 0;
	return Math.round((skippedCount / incorrectCount) * 1000) / 1000;
}

export function classifyQuestionTypePriority(
	totalQuestions: number,
	errorRate: number,
	incorrectCount: number,
): QuestionTypePriority {
	if (totalQuestions < MIN_RELIABLE_QUESTIONS) return "insufficient_data";
	if (
		errorRate >= URGENT_ERROR_RATE_PCT ||
		(errorRate >= URGENT_VOLUME_ERROR_RATE_PCT &&
			incorrectCount >= URGENT_VOLUME_MIN_INCORRECT)
	) {
		return "urgent";
	}
	if (errorRate >= WATCH_ERROR_RATE_PCT) return "watch";
	return "stable";
}

export function classifyErrorPattern(
	incorrectCount: number,
	skippedCount: number,
): QuestionTypeErrorPattern {
	if (incorrectCount <= 0) return "none";
	const skippedShare = computeSkippedShare(skippedCount, incorrectCount);
	if (skippedShare >= SKIP_DOMINANT_SHARE) return "skip_dominant";
	if (skippedShare >= MIXED_ERROR_SHARE) return "mixed";
	return "wrong_dominant";
}

export function compareQuestionTypeStatItems(
	a: Pick<
		QuestionTypeStatItem,
		"incorrectCount" | "errorRate" | "totalQuestions" | "skill" | "label"
	> & { questionType?: string },
	b: Pick<
		QuestionTypeStatItem,
		"incorrectCount" | "errorRate" | "totalQuestions" | "skill" | "label"
	> & { questionType?: string },
	sortBy: QuestionTypeStatsSort,
): number {
	const tieBreak = () => {
		if (a.skill !== b.skill) return a.skill.localeCompare(b.skill, "en");
		const byLabel = a.label.localeCompare(b.label, "en", {
			sensitivity: "base",
		});
		if (byLabel !== 0) return byLabel;
		if (a.questionType && b.questionType) {
			return a.questionType.localeCompare(b.questionType, "en");
		}
		return 0;
	};
	if (sortBy === "error_rate_desc") {
		if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
		if (b.incorrectCount !== a.incorrectCount) {
			return b.incorrectCount - a.incorrectCount;
		}
		if (b.totalQuestions !== a.totalQuestions) {
			return b.totalQuestions - a.totalQuestions;
		}
		return tieBreak();
	}
	if (b.incorrectCount !== a.incorrectCount) {
		return b.incorrectCount - a.incorrectCount;
	}
	if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
	if (b.totalQuestions !== a.totalQuestions) {
		return b.totalQuestions - a.totalQuestions;
	}
	return tieBreak();
}

const REMEDIATION_HINTS: Readonly<Record<string, string>> = {
	tfng: "Luyện phân biệt rõ FALSE (mâu thuẫn trực tiếp) với NOT GIVEN (không đủ dữ kiện), gạch chân từ hạn định (only, always, most).",
	ynng: "Tập xác định quan điểm tác giả thay vì thông tin khách quan; chú ý động từ thái độ và trạng từ chỉ mức độ.",
	headings:
		"Skim câu chủ đề và câu kết mỗi đoạn để nắm ý chính thay vì bắt từ khóa trùng lặp.",
	info: "Khoanh vùng từ khóa bất biến (tên riêng, số liệu) trước khi quét chi tiết từng đoạn.",
	features:
		"Lập danh sách tên riêng/nhóm đối tượng rồi đọc lướt tất cả câu nhắc đến từng đối tượng cùng lúc.",
	sentend:
		"Đọc nửa đầu câu và dự đoán ý hoàn thành trước khi đối chiếu danh sách đáp án A–H; kiểm tra ngữ pháp nối câu.",
	mcq: "Đọc kỹ câu hỏi và loại trừ bẫy paraphrase sai phạm vi trước khi chọn đáp án cuối.",
	mcq_many:
		"Đọc kỹ yêu cầu số lượng đáp án và gạch chân sự khác biệt giữa các phương án gần nghĩa.",
	notes:
		"Dự đoán từ loại/số ít-nhiều và kiểm tra giới hạn số từ trước khi điền.",
	sent: "Dự đoán từ loại chỗ trống, kiểm tra sự hòa hợp chủ-vị và giới hạn số từ quy định.",
	summary:
		"Đọc cả đoạn tóm tắt để nắm mạch liên kết, ưu tiên bám đúng cấu trúc ngữ pháp của câu có ô trống.",
	tablecomp:
		"Đối chiếu tiêu đề hàng/cột và định dạng dữ liệu (đơn vị, ngày, số lượng) để không bỏ sót từ khóa.",
	flow: "Theo dõi trình tự bước (first, then, finally) và tín hiệu chuyển ý trong bài.",
	form: "Luyện bắt số điện thoại, mã, tên riêng đánh vần, giá tiền và đơn vị đo trước khi nghe.",
	map: "Xác định điểm xuất phát và các mốc cố định trước khi nghe hướng dẫn phương hướng.",
	diagram:
		"Quan sát nhãn đã cho sẵn trên hình và xác định quy luật đánh số/vị trí không gian.",
	shortans:
		"Gạch chân từ để hỏi (who/when/where/how many) và tuân thủ nghiêm ngặt giới hạn từ.",
	matching:
		"Nhóm các phương án tương đồng nghĩa và dùng phương pháp loại trừ sau khi chắc chắn các câu dễ.",
	match_names:
		"Đánh dấu vị trí xuất hiện của từng nhân vật trong văn bản rồi đối chiếu phát biểu.",
	fill_blank:
		"Đọc trọn câu trước khi điền, chú ý collocation và dạng từ (danh/động/tính/trạng).",
	gap: "Ôn lại quy tắc thì, giới từ, collocation và dấu hiệu ngữ pháp xung quanh chỗ trống.",
	transform:
		"Nhận diện cấu trúc tương đương (bị động, gián tiếp, câu điều kiện, mệnh đề quan hệ) và giữ nguyên nghĩa gốc.",
	classify:
		"Ôn lại tiêu chí phân loại của từng cột và luyện đối chiếu cặp từ dễ gây nhầm lẫn.",
	other:
		"Mở lại các bài làm sai gần nhất để rà soát mẫu lỗi chung và giao bài ôn tập trọng tâm.",
};

const OTHER_HINT =
	"Mở lại các bài làm sai gần nhất để rà soát mẫu lỗi chung và giao bài ôn tập trọng tâm.";

export function remediationHintForQuestionType(
	canonicalType: string,
	errorPattern?: QuestionTypeErrorPattern,
): string {
	const baseHint = Object.hasOwn(REMEDIATION_HINTS, canonicalType)
		? (REMEDIATION_HINTS[canonicalType] ?? OTHER_HINT)
		: OTHER_HINT;
	if (errorPattern === "skip_dominant") {
		return "Ưu tiên luyện quản lý thời gian (pacing), đánh dấu câu kẹt để quay lại sau và rèn thói quen đoán có cơ sở thay vì bỏ trống đáp án.";
	}
	if (errorPattern === "mixed") {
		return `Chữa mẫu 3–5 câu điển hình rồi giao bộ bài ngắn bấm giờ để tăng tốc. ${baseHint}`;
	}
	if (errorPattern === "wrong_dominant") {
		return `Mở bài làm sai gần nhất để phân tích bẫy cụ thể và giao bài bổ trợ đúng dạng. ${baseHint}`;
	}
	return baseHint;
}

export function buildQuestionTypeInsights(
	items: readonly QuestionTypeStatItem[],
	summary: Pick<
		QuestionTypeStatsSummary,
		| "totalQuestions"
		| "overallAccuracyRate"
		| "urgentTypeCount"
		| "watchTypeCount"
	>,
): QuestionTypeInsights {
	const reliableItems = items.filter(
		(item) => item.totalQuestions >= MIN_RELIABLE_QUESTIONS,
	);
	if (reliableItems.length === 0) {
		return {
			status: "insufficient_data",
			headline:
				summary.totalQuestions === 0
					? "Chưa có dữ liệu câu hỏi tự chấm trong khoảng thời gian đã chọn."
					: `Mẫu dữ liệu còn ít (${summary.totalQuestions} câu) — chưa có dạng bài nào đủ ${MIN_RELIABLE_QUESTIONS} câu để kết luận điểm yếu.`,
			recommendations: [],
		};
	}

	const actionable = reliableItems.filter(
		(
			item,
		): item is QuestionTypeStatItem & {
			priority: "urgent" | "watch";
			errorPattern: QuestionTypeInsightErrorPattern;
		} =>
			(item.priority === "urgent" || item.priority === "watch") &&
			item.incorrectCount > 0 &&
			item.errorPattern !== "none",
	);

	if (actionable.length === 0) {
		return {
			status: "all_stable",
			headline: `Các dạng bài đủ dữ liệu đều đang ổn định (${summary.overallAccuracyRate}% đúng trên ${summary.totalQuestions} câu). Có thể nâng độ khó hoặc theo dõi kỳ kế tiếp.`,
			recommendations: [],
		};
	}

	actionable.sort((a, b) => {
		if (a.priority !== b.priority) return a.priority === "urgent" ? -1 : 1;
		if (b.incorrectCount !== a.incorrectCount) {
			return b.incorrectCount - a.incorrectCount;
		}
		if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
		if (b.totalQuestions !== a.totalQuestions) {
			return b.totalQuestions - a.totalQuestions;
		}
		if (a.skill !== b.skill) return a.skill.localeCompare(b.skill, "en");
		return a.label.localeCompare(b.label, "en", { sensitivity: "base" });
	});

	const recommendations: QuestionTypeInsightRecommendation[] = actionable
		.slice(0, MAX_INSIGHT_RECOMMENDATIONS)
		.map((item) => ({
			key: item.key,
			skill: item.skill,
			skillLabel: item.skillLabel,
			questionType: item.questionType,
			label: item.label,
			priority: item.priority,
			errorPattern: item.errorPattern,
			diagnosisLabel: ERROR_PATTERN_DIAGNOSIS_LABELS[item.errorPattern],
			wrongCount: item.wrongCount,
			skippedCount: item.skippedCount,
			incorrectCount: item.incorrectCount,
			totalQuestions: item.totalQuestions,
			errorRate: item.errorRate,
			actionHint: remediationHintForQuestionType(
				item.questionType,
				item.errorPattern,
			),
		}));

	const headline =
		summary.urgentTypeCount > 0
			? `Phát hiện ${summary.urgentTypeCount} dạng cần ôn ngay và ${summary.watchTypeCount} dạng cần theo dõi (${summary.overallAccuracyRate}% đúng trên ${summary.totalQuestions} câu).`
			: `Có ${summary.watchTypeCount} dạng cần theo dõi thêm (${summary.overallAccuracyRate}% đúng trên ${summary.totalQuestions} câu).`;

	return {
		status: "action_needed",
		headline,
		recommendations,
	};
}

export interface EvaluatedQuestionTypeEntry {
	effectiveType: string;
	verdict: "correct" | "wrong" | "skipped";
}

export interface EvaluatedQuestionTypeAttempt {
	attemptId: string;
	mode: "assignment" | "practice";
	isStudyPack: boolean;
	title: string;
	studentId: string;
	studentName: string;
	classId: string | null;
	className: string | null;
	submittedAt: string;
	skill: QuestionTypeStatsSkill;
	canOpenReview: boolean;
	questions: EvaluatedQuestionTypeEntry[];
}

export interface AggregateQuestionTypeStatsOptions {
	sortBy: QuestionTypeStatsSort;
	includeAtRiskStudents: boolean;
	studentClassNames?: ReadonlyMap<string, readonly string[]>;
}

interface TypeAttemptBucket {
	attempt: EvaluatedQuestionTypeAttempt;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
}

interface TypeBucket {
	key: string;
	skill: QuestionTypeStatsSkill;
	questionType: string;
	label: string;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
	attemptIds: Set<string>;
	studentIds: Set<string>;
	perAttempt: Map<string, TypeAttemptBucket>;
}

interface StudentTypeBucket {
	key: string;
	skill: QuestionTypeStatsSkill;
	questionType: string;
	label: string;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
}

interface StudentBucket {
	studentId: string;
	studentName: string;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
	attemptIds: Set<string>;
	lastSubmittedAt: string;
	byType: Map<string, StudentTypeBucket>;
}

interface SkillBucket {
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
	attemptIds: Set<string>;
}

export function aggregateQuestionTypeStats(
	attempts: readonly EvaluatedQuestionTypeAttempt[],
	options: AggregateQuestionTypeStatsOptions,
): {
	summary: QuestionTypeStatsSummary;
	items: QuestionTypeStatItem[];
	insights: QuestionTypeInsights;
	atRiskStudents: QuestionTypeAtRiskStudent[];
} {
	const typeBuckets = new Map<string, TypeBucket>();
	const skillBuckets = new Map<QuestionTypeStatsSkill, SkillBucket>();
	const studentBuckets = new Map<string, StudentBucket>();
	const countedAttemptIds = new Set<string>();
	const assignmentAttemptIds = new Set<string>();
	const practiceAttemptIds = new Set<string>();
	const countedStudentIds = new Set<string>();

	let totalCorrect = 0;
	let totalWrong = 0;
	let totalSkipped = 0;

	for (const attempt of attempts) {
		const validQuestions = attempt.questions.filter(
			(q) => q.effectiveType.trim().toLowerCase() !== "shadowing",
		);
		if (validQuestions.length === 0) continue;

		countedAttemptIds.add(attempt.attemptId);
		if (attempt.mode === "assignment") {
			assignmentAttemptIds.add(attempt.attemptId);
		} else {
			practiceAttemptIds.add(attempt.attemptId);
		}
		countedStudentIds.add(attempt.studentId);

		let skillBucket = skillBuckets.get(attempt.skill);
		if (!skillBucket) {
			skillBucket = {
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
				attemptIds: new Set(),
			};
			skillBuckets.set(attempt.skill, skillBucket);
		}
		skillBucket.attemptIds.add(attempt.attemptId);

		let studentBucket = studentBuckets.get(attempt.studentId);
		if (!studentBucket) {
			studentBucket = {
				studentId: attempt.studentId,
				studentName: attempt.studentName,
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
				attemptIds: new Set(),
				lastSubmittedAt: attempt.submittedAt,
				byType: new Map(),
			};
			studentBuckets.set(attempt.studentId, studentBucket);
		}
		studentBucket.attemptIds.add(attempt.attemptId);
		if (attempt.submittedAt > studentBucket.lastSubmittedAt) {
			studentBucket.lastSubmittedAt = attempt.submittedAt;
		}

		for (const question of validQuestions) {
			const canonicalType = canonicalizeQuestionStatType(
				attempt.skill,
				question.effectiveType,
			);
			const key = `${attempt.skill}:${canonicalType}`;
			const label = questionStatTypeLabel(canonicalType);

			let typeBucket = typeBuckets.get(key);
			if (!typeBucket) {
				typeBucket = {
					key,
					skill: attempt.skill,
					questionType: canonicalType,
					label,
					correctCount: 0,
					wrongCount: 0,
					skippedCount: 0,
					attemptIds: new Set(),
					studentIds: new Set(),
					perAttempt: new Map(),
				};
				typeBuckets.set(key, typeBucket);
			}
			typeBucket.attemptIds.add(attempt.attemptId);
			typeBucket.studentIds.add(attempt.studentId);

			let attemptBucket = typeBucket.perAttempt.get(attempt.attemptId);
			if (!attemptBucket) {
				attemptBucket = {
					attempt,
					correctCount: 0,
					wrongCount: 0,
					skippedCount: 0,
				};
				typeBucket.perAttempt.set(attempt.attemptId, attemptBucket);
			}

			let studentType = studentBucket.byType.get(key);
			if (!studentType) {
				studentType = {
					key,
					skill: attempt.skill,
					questionType: canonicalType,
					label,
					correctCount: 0,
					wrongCount: 0,
					skippedCount: 0,
				};
				studentBucket.byType.set(key, studentType);
			}

			if (question.verdict === "correct") {
				totalCorrect += 1;
				skillBucket.correctCount += 1;
				studentBucket.correctCount += 1;
				typeBucket.correctCount += 1;
				attemptBucket.correctCount += 1;
				studentType.correctCount += 1;
			} else if (question.verdict === "wrong") {
				totalWrong += 1;
				skillBucket.wrongCount += 1;
				studentBucket.wrongCount += 1;
				typeBucket.wrongCount += 1;
				attemptBucket.wrongCount += 1;
				studentType.wrongCount += 1;
			} else {
				totalSkipped += 1;
				skillBucket.skippedCount += 1;
				studentBucket.skippedCount += 1;
				typeBucket.skippedCount += 1;
				attemptBucket.skippedCount += 1;
				studentType.skippedCount += 1;
			}
		}
	}

	const items: QuestionTypeStatItem[] = [];
	for (const bucket of typeBuckets.values()) {
		const totalQuestions =
			bucket.correctCount + bucket.wrongCount + bucket.skippedCount;
		const incorrectCount = bucket.wrongCount + bucket.skippedCount;
		const { accuracyRate, errorRate } = computeAccuracyErrorRates(
			bucket.correctCount,
			totalQuestions,
		);
		const skipRate = computeSkipRate(bucket.skippedCount, totalQuestions);
		const skippedShare = computeSkippedShare(
			bucket.skippedCount,
			incorrectCount,
		);
		const errorPattern = classifyErrorPattern(
			incorrectCount,
			bucket.skippedCount,
		);
		const priority = classifyQuestionTypePriority(
			totalQuestions,
			errorRate,
			incorrectCount,
		);
		const recentAttempts: QuestionTypeRecentAttempt[] = [
			...bucket.perAttempt.values(),
		]
			.map((entry) => {
				const entryTotal =
					entry.correctCount + entry.wrongCount + entry.skippedCount;
				const entryIncorrect = entry.wrongCount + entry.skippedCount;
				const entryRates = computeAccuracyErrorRates(
					entry.correctCount,
					entryTotal,
				);
				return {
					attemptId: entry.attempt.attemptId,
					mode: entry.attempt.mode,
					isStudyPack: entry.attempt.isStudyPack,
					title: entry.attempt.title,
					studentId: entry.attempt.studentId,
					studentName: entry.attempt.studentName,
					classId: entry.attempt.classId,
					className: entry.attempt.className,
					submittedAt: entry.attempt.submittedAt,
					correctCount: entry.correctCount,
					wrongCount: entry.wrongCount,
					skippedCount: entry.skippedCount,
					incorrectCount: entryIncorrect,
					totalQuestions: entryTotal,
					errorRate: entryRates.errorRate,
					canOpenReview: entry.attempt.canOpenReview,
				};
			})
			.sort((a, b) => {
				const aHasError = a.incorrectCount > 0;
				const bHasError = b.incorrectCount > 0;
				if (aHasError !== bHasError) return aHasError ? -1 : 1;
				if (a.submittedAt !== b.submittedAt) {
					return b.submittedAt.localeCompare(a.submittedAt);
				}
				return b.attemptId.localeCompare(a.attemptId);
			})
			.slice(0, MAX_RECENT_ATTEMPTS);

		items.push({
			key: bucket.key,
			skill: bucket.skill,
			skillLabel: QUESTION_TYPE_SKILL_LABELS[bucket.skill],
			questionType: bucket.questionType,
			label: bucket.label,
			totalQuestions,
			correctCount: bucket.correctCount,
			wrongCount: bucket.wrongCount,
			skippedCount: bucket.skippedCount,
			incorrectCount,
			accuracyRate,
			errorRate,
			skipRate,
			skippedShare,
			errorPattern,
			attemptCount: bucket.attemptIds.size,
			studentCount: bucket.studentIds.size,
			priority,
			isReliable: totalQuestions >= MIN_RELIABLE_QUESTIONS,
			remediationHint: remediationHintForQuestionType(
				bucket.questionType,
				errorPattern,
			),
			recentAttempts,
		});
	}

	items.sort((a, b) => compareQuestionTypeStatItems(a, b, options.sortBy));

	const skillBreakdown: QuestionTypeSkillBreakdown[] = [];
	for (const skill of QUESTION_TYPE_STATS_SKILLS) {
		const bucket = skillBuckets.get(skill);
		if (!bucket) continue;
		const totalQuestions =
			bucket.correctCount + bucket.wrongCount + bucket.skippedCount;
		if (totalQuestions <= 0) continue;
		const incorrectCount = bucket.wrongCount + bucket.skippedCount;
		const { accuracyRate, errorRate } = computeAccuracyErrorRates(
			bucket.correctCount,
			totalQuestions,
		);
		skillBreakdown.push({
			skill,
			label: QUESTION_TYPE_SKILL_LABELS[skill],
			totalQuestions,
			correctCount: bucket.correctCount,
			wrongCount: bucket.wrongCount,
			skippedCount: bucket.skippedCount,
			incorrectCount,
			accuracyRate,
			errorRate,
			attemptCount: bucket.attemptIds.size,
		});
	}

	const eligibleAtRisk: QuestionTypeAtRiskStudent[] = [];
	if (options.includeAtRiskStudents) {
		for (const bucket of studentBuckets.values()) {
			const totalQuestions =
				bucket.correctCount + bucket.wrongCount + bucket.skippedCount;
			if (totalQuestions < MIN_RELIABLE_QUESTIONS) continue;
			const incorrectCount = bucket.wrongCount + bucket.skippedCount;
			const { accuracyRate, errorRate } = computeAccuracyErrorRates(
				bucket.correctCount,
				totalQuestions,
			);

			const typeEntries = [...bucket.byType.values()].map((entry) => {
				const entryTotal =
					entry.correctCount + entry.wrongCount + entry.skippedCount;
				const entryIncorrect = entry.wrongCount + entry.skippedCount;
				const entryRates = computeAccuracyErrorRates(
					entry.correctCount,
					entryTotal,
				);
				const entryPriority = classifyQuestionTypePriority(
					entryTotal,
					entryRates.errorRate,
					entryIncorrect,
				);
				const entryPattern = classifyErrorPattern(
					entryIncorrect,
					entry.skippedCount,
				);
				return {
					...entry,
					totalQuestions: entryTotal,
					incorrectCount: entryIncorrect,
					errorRate: entryRates.errorRate,
					priority: entryPriority,
					errorPattern: entryPattern,
				};
			});

			const hasUrgentType = typeEntries.some(
				(entry) => entry.priority === "urgent",
			);
			if (errorRate < AT_RISK_ERROR_RATE_PCT && !hasUrgentType) continue;

			const severity: AtRiskStudentSeverity =
				errorRate >= AT_RISK_URGENT_ERROR_RATE_PCT ||
				(errorRate >= AT_RISK_ERROR_RATE_PCT && hasUrgentType)
					? "urgent"
					: "watch";

			const errorTypes = typeEntries
				.filter(
					(
						entry,
					): entry is typeof entry & {
						errorPattern: QuestionTypeInsightErrorPattern;
					} => entry.incorrectCount > 0 && entry.errorPattern !== "none",
				)
				.sort((a, b) => {
					const aUrgent = a.priority === "urgent";
					const bUrgent = b.priority === "urgent";
					if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;
					if (b.incorrectCount !== a.incorrectCount) {
						return b.incorrectCount - a.incorrectCount;
					}
					if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
					if (b.totalQuestions !== a.totalQuestions) {
						return b.totalQuestions - a.totalQuestions;
					}
					if (a.skill !== b.skill) return a.skill.localeCompare(b.skill, "en");
					return a.label.localeCompare(b.label, "en", { sensitivity: "base" });
				});

			const topWeak = errorTypes[0];
			const weakestType: QuestionTypeAtRiskWeakestType | null = topWeak
				? {
						key: topWeak.key,
						skill: topWeak.skill,
						skillLabel: QUESTION_TYPE_SKILL_LABELS[topWeak.skill],
						questionType: topWeak.questionType,
						label: topWeak.label,
						incorrectCount: topWeak.incorrectCount,
						totalQuestions: topWeak.totalQuestions,
						errorRate: topWeak.errorRate,
						errorPattern: topWeak.errorPattern,
					}
				: null;

			eligibleAtRisk.push({
				studentId: bucket.studentId,
				studentName: bucket.studentName,
				classNames: [
					...(options.studentClassNames?.get(bucket.studentId) ?? []),
				],
				severity,
				totalQuestions,
				correctCount: bucket.correctCount,
				wrongCount: bucket.wrongCount,
				skippedCount: bucket.skippedCount,
				incorrectCount,
				accuracyRate,
				errorRate,
				attemptCount: bucket.attemptIds.size,
				lastSubmittedAt: bucket.lastSubmittedAt,
				weakestType,
			});
		}

		eligibleAtRisk.sort((a, b) => {
			if (a.severity !== b.severity) return a.severity === "urgent" ? -1 : 1;
			if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
			if (b.incorrectCount !== a.incorrectCount) {
				return b.incorrectCount - a.incorrectCount;
			}
			const byName = a.studentName.localeCompare(b.studentName, "vi", {
				sensitivity: "base",
			});
			if (byName !== 0) return byName;
			return a.studentId.localeCompare(b.studentId, "en");
		});
	}

	const totalQuestions = totalCorrect + totalWrong + totalSkipped;
	const incorrectCount = totalWrong + totalSkipped;
	const { accuracyRate: overallAccuracyRate, errorRate: overallErrorRate } =
		computeAccuracyErrorRates(totalCorrect, totalQuestions);
	const overallSkipRate = computeSkipRate(totalSkipped, totalQuestions);

	const topWeakItem = [...items]
		.filter((item) => item.incorrectCount > 0)
		.sort((a, b) => compareQuestionTypeStatItems(a, b, "incorrect_desc"))[0];
	const topWeakness: QuestionTypeTopWeakness | null = topWeakItem
		? {
				key: topWeakItem.key,
				skill: topWeakItem.skill,
				skillLabel: topWeakItem.skillLabel,
				questionType: topWeakItem.questionType,
				label: topWeakItem.label,
				incorrectCount: topWeakItem.incorrectCount,
				wrongCount: topWeakItem.wrongCount,
				skippedCount: topWeakItem.skippedCount,
				totalQuestions: topWeakItem.totalQuestions,
				errorRate: topWeakItem.errorRate,
				priority: topWeakItem.priority,
				isReliable: topWeakItem.isReliable,
			}
		: null;

	const urgentTypeCount = items.filter(
		(item) => item.priority === "urgent",
	).length;
	const watchTypeCount = items.filter(
		(item) => item.priority === "watch",
	).length;

	const summary: QuestionTypeStatsSummary = {
		totalAttempts: countedAttemptIds.size,
		assignmentAttempts: assignmentAttemptIds.size,
		practiceAttempts: practiceAttemptIds.size,
		totalStudents: countedStudentIds.size,
		totalQuestions,
		correctCount: totalCorrect,
		wrongCount: totalWrong,
		skippedCount: totalSkipped,
		incorrectCount,
		overallAccuracyRate,
		overallErrorRate,
		overallSkipRate,
		urgentTypeCount,
		watchTypeCount,
		atRiskStudentCount: eligibleAtRisk.length,
		topWeakness,
		skillBreakdown,
	};

	const insights = buildQuestionTypeInsights(items, summary);
	const atRiskStudents = eligibleAtRisk.slice(0, MAX_AT_RISK_STUDENTS);

	return {
		summary,
		items,
		insights,
		atRiskStudents,
	};
}
