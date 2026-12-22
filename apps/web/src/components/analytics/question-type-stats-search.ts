import { expandPracticeTypeFilter } from "@teacher-os/api/lib/practice-type-catalog";
import {
	type AtRiskStudentSeverity,
	QUESTION_TYPE_STATS_MODES,
	QUESTION_TYPE_STATS_PERIODS,
	QUESTION_TYPE_STATS_SKILL_FILTERS,
	QUESTION_TYPE_STATS_SORTS,
	type QuestionTypeInsightErrorPattern,
	type QuestionTypePriority,
	type QuestionTypeStatItem,
	type QuestionTypeStatsMode,
	type QuestionTypeStatsPeriod,
	type QuestionTypeStatsSkill,
	type QuestionTypeStatsSkillFilter,
	type QuestionTypeStatsSort,
	UNKNOWN_QUESTION_TYPE,
} from "@teacher-os/api/question-type-stats-contracts";
import { SKILLS } from "@/components/assignments/assignment-presets";

export const QUESTION_TYPE_STATS_METRICS = ["count", "percent"] as const;
export type QuestionTypeStatsMetric =
	(typeof QUESTION_TYPE_STATS_METRICS)[number];

export interface QuestionTypeStatsSearchParams {
	period?: QuestionTypeStatsPeriod;
	skill?: QuestionTypeStatsSkillFilter;
	mode?: QuestionTypeStatsMode;
	sortBy?: QuestionTypeStatsSort;
	metric?: QuestionTypeStatsMetric;
	classId?: string;
	studentId?: string;
}

export interface QuestionTypeStatsFilterState {
	period: QuestionTypeStatsPeriod;
	skill: QuestionTypeStatsSkillFilter;
	mode: QuestionTypeStatsMode;
	sortBy: QuestionTypeStatsSort;
	metric: QuestionTypeStatsMetric;
	classId: string;
	studentId: string;
}

const DEFAULT_PERIOD: QuestionTypeStatsPeriod = "30d";
const DEFAULT_SKILL: QuestionTypeStatsSkillFilter = "all";
const DEFAULT_SORT: QuestionTypeStatsSort = "incorrect_desc";
const DEFAULT_METRIC: QuestionTypeStatsMetric = "count";
const MAX_ID_LENGTH = 128;

const VI_INT_FORMATTER = new Intl.NumberFormat("vi-VN");
const VI_PCT_FORMATTER = new Intl.NumberFormat("vi-VN", {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
});

export function fmtViInt(value: number): string {
	return VI_INT_FORMATTER.format(Number.isFinite(value) ? value : 0);
}

export function fmtViPct(value: number): string {
	return VI_PCT_FORMATTER.format(Number.isFinite(value) ? value : 0);
}

export const PERIOD_LABELS: Record<QuestionTypeStatsPeriod, string> = {
	"7d": "7 ngày",
	"30d": "30 ngày",
	"90d": "90 ngày",
	all: "Tất cả",
};

export const PERIOD_WINDOW_DESCRIPTIONS: Record<
	QuestionTypeStatsPeriod,
	string
> = {
	"7d": "7 ngày gần nhất",
	"30d": "30 ngày gần nhất",
	"90d": "90 ngày gần nhất",
	all: "toàn bộ thời gian",
};

export const SKILL_LABELS: Record<QuestionTypeStatsSkillFilter, string> = {
	all: "Tất cả",
	reading: "Reading",
	listening: "Listening",
	grammar: "Grammar",
	vocabulary: "Vocabulary",
};

export const MODE_LABELS: Record<QuestionTypeStatsMode, string> = {
	all: "Tất cả",
	assignment: "Bài tập lớp",
	practice: "Luyện tập",
};

export const CLASS_MODE_LABELS: Record<QuestionTypeStatsMode, string> = {
	assignment: "Bài tập lớp",
	all: "Tất cả (gồm tự luyện HV lớp)",
	practice: "Chỉ tự luyện HV lớp",
};

export const SORT_LABELS: Record<QuestionTypeStatsSort, string> = {
	incorrect_desc: "Sai nhiều nhất",
	error_rate_desc: "Tỉ lệ sai cao nhất",
};

export const PRIORITY_LABELS: Record<QuestionTypePriority, string> = {
	urgent: "Cần ôn ngay",
	watch: "Cần theo dõi",
	stable: "Ổn định",
	insufficient_data: "Ít dữ liệu",
};

export const PRIORITY_BADGE_CLASSES: Record<QuestionTypePriority, string> = {
	urgent: "border-destructive/40 bg-destructive-soft text-foreground",
	watch: "border-warn/50 bg-warn-soft text-foreground",
	stable: "border-success/40 bg-success-soft text-foreground",
	insufficient_data: "border-border bg-muted text-muted-foreground",
};

export const PRIORITY_DOT_CLASSES: Record<QuestionTypePriority, string> = {
	urgent: "bg-destructive",
	watch: "bg-warn",
	stable: "bg-success",
	insufficient_data: "bg-muted-foreground",
};

export const ATTENTION_SEVERITY_LABELS: Record<AtRiskStudentSeverity, string> =
	{
		urgent: "Cần hỗ trợ ngay",
		watch: "Cần theo dõi",
	};

export const ATTENTION_SEVERITY_BADGE_CLASSES: Record<
	AtRiskStudentSeverity,
	string
> = {
	urgent: "border-destructive/40 bg-destructive-soft text-foreground",
	watch: "border-warn/50 bg-warn-soft text-foreground",
};

export const ATTENTION_SEVERITY_DOT_CLASSES: Record<
	AtRiskStudentSeverity,
	string
> = {
	urgent: "bg-destructive",
	watch: "bg-warn",
};

export const ERROR_PATTERN_SHORT_LABELS: Record<
	QuestionTypeInsightErrorPattern,
	string
> = {
	skip_dominant: "Hay bỏ trống",
	mixed: "Sai & bỏ trống",
	wrong_dominant: "Sai đáp án",
};

function isInEnum<T extends string>(
	values: readonly T[],
	raw: unknown,
): raw is T {
	return typeof raw === "string" && (values as readonly string[]).includes(raw);
}

function parseScopedId(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed.length > MAX_ID_LENGTH) return undefined;
	return trimmed;
}

/**
 * Parse URL search params không ném lỗi: mọi giá trị lạ rơi về undefined
 * để component dùng giá trị mặc định. Đặt ngoài `apps/web/src/routes/`
 * để giữ sạch allowlist của `code-splitting-guard.test.ts`.
 */
export function parseStatsFilterSearch(
	search: Record<string, unknown>,
	options?: { includeClassId?: boolean; includeStudentId?: boolean },
): QuestionTypeStatsSearchParams {
	const result: QuestionTypeStatsSearchParams = {};
	if (isInEnum(QUESTION_TYPE_STATS_PERIODS, search.period)) {
		result.period = search.period;
	}
	if (isInEnum(QUESTION_TYPE_STATS_SKILL_FILTERS, search.skill)) {
		result.skill = search.skill;
	}
	if (isInEnum(QUESTION_TYPE_STATS_MODES, search.mode)) {
		result.mode = search.mode;
	}
	if (isInEnum(QUESTION_TYPE_STATS_SORTS, search.sortBy)) {
		result.sortBy = search.sortBy;
	}
	if (isInEnum(QUESTION_TYPE_STATS_METRICS, search.metric)) {
		result.metric = search.metric;
	}
	if (options?.includeClassId) {
		const classId = parseScopedId(search.classId);
		if (classId) result.classId = classId;
	}
	if (options?.includeStudentId) {
		const studentId = parseScopedId(search.studentId);
		if (studentId) result.studentId = studentId;
	}
	return result;
}

export function resolveStatsFilterState(
	search: QuestionTypeStatsSearchParams,
	defaults?: { mode?: QuestionTypeStatsMode },
): QuestionTypeStatsFilterState {
	return {
		period: search.period ?? DEFAULT_PERIOD,
		skill: search.skill ?? DEFAULT_SKILL,
		mode: search.mode ?? defaults?.mode ?? "all",
		sortBy: search.sortBy ?? DEFAULT_SORT,
		metric: search.metric ?? DEFAULT_METRIC,
		classId: search.classId ?? "",
		studentId: search.studentId ?? "",
	};
}

export function serializeStatsFilterSearch(
	state: QuestionTypeStatsFilterState,
	options?: {
		defaultMode?: QuestionTypeStatsMode;
		includeClassId?: boolean;
		includeStudentId?: boolean;
	},
): QuestionTypeStatsSearchParams {
	const defaultMode = options?.defaultMode ?? "all";
	const out: QuestionTypeStatsSearchParams = {};
	if (state.period !== DEFAULT_PERIOD) out.period = state.period;
	if (state.skill !== DEFAULT_SKILL) out.skill = state.skill;
	if (state.mode !== defaultMode) out.mode = state.mode;
	if (state.sortBy !== DEFAULT_SORT) out.sortBy = state.sortBy;
	if (state.metric !== DEFAULT_METRIC) out.metric = state.metric;
	if (options?.includeClassId && state.classId.trim()) {
		out.classId = state.classId.trim();
	}
	if (options?.includeStudentId && state.studentId.trim()) {
		out.studentId = state.studentId.trim();
	}
	return out;
}

export function countActiveDataFilters(
	state: QuestionTypeStatsFilterState,
	options?: {
		defaultMode?: QuestionTypeStatsMode;
		includeClassId?: boolean;
		includeStudentId?: boolean;
	},
): number {
	const defaultMode = options?.defaultMode ?? "all";
	let count = 0;
	if (state.period !== DEFAULT_PERIOD) count += 1;
	if (state.skill !== DEFAULT_SKILL) count += 1;
	if (state.mode !== defaultMode) count += 1;
	if (options?.includeClassId && state.classId.trim() !== "") count += 1;
	if (options?.includeStudentId && state.studentId.trim() !== "") count += 1;
	return count;
}

export function hasActiveDataFilters(
	state: QuestionTypeStatsFilterState,
	options?: {
		defaultMode?: QuestionTypeStatsMode;
		includeClassId?: boolean;
		includeStudentId?: boolean;
	},
): boolean {
	return countActiveDataFilters(state, options) > 0;
}

/**
 * Xây search params điều hướng sang `/assignments` cho CTA "Giao bài bổ trợ".
 * Khớp nhãn preset trong `SKILLS` (`assignment-presets.ts`) để tương thích
 * `promptMatchesQuery`, không ép `status=ready`, bỏ `q` khi `other` hoặc không
 * có nhãn preset tương ứng trong kỹ năng đó.
 */
export function buildPracticeSearchLink(
	item: Pick<QuestionTypeStatItem, "skill" | "questionType">,
	_activeSkill?: QuestionTypeStatsSkillFilter,
): { skill: QuestionTypeStatsSkill; q?: string } {
	const skill = item.skill;
	const canonicalType = item.questionType.trim().toLowerCase();
	if (!canonicalType || canonicalType === UNKNOWN_QUESTION_TYPE) {
		return { skill };
	}

	const skillPreset = SKILLS.find((entry) => entry.id === skill);
	if (!skillPreset) {
		return { skill };
	}

	const aliasSet = new Set(expandPracticeTypeFilter("reading", canonicalType));
	for (const part of skillPreset.parts) {
		for (const typePreset of part.types) {
			if (aliasSet.has(typePreset.id)) {
				return { skill, q: typePreset.label };
			}
		}
	}

	return { skill };
}
