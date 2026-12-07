/**
 * Quy ước chấm bài IELTS Writing/Speaking (#319) — dùng chung server, web và
 * student. File thuần TypeScript, không import gì, vì package này compile cho
 * cả workerd lẫn browser.
 */

export const WRITING_CRITERIA = [
	"task",
	"coherence",
	"lexical",
	"grammar",
] as const;
export const SPEAKING_CRITERIA = [
	"fluency",
	"lexical",
	"grammar",
	"pronunciation",
] as const;

export const GRADABLE_SKILLS = ["writing", "speaking"] as const;
export type GradableSkill = (typeof GRADABLE_SKILLS)[number];

export function isGradableSkill(skill: string): skill is GradableSkill {
	return (GRADABLE_SKILLS as readonly string[]).includes(skill);
}

export const AUTO_GRADABLE_SKILLS = [
	"reading",
	"listening",
	"grammar",
	"vocabulary",
] as const;
export type AutoGradableSkill = (typeof AUTO_GRADABLE_SKILLS)[number];

export function isAutoGradableSkill(skill: string): skill is AutoGradableSkill {
	return (AUTO_GRADABLE_SKILLS as readonly string[]).includes(skill);
}

export interface PromptGradableSource {
	skill?: string | null;
	part?: string | null;
	prompt?: string | null;
	writingPart?: string | null;
	writingPrompt?: string | null;
	writing?: { part: string; prompt: string } | null;
	hasWriting?: boolean;
}

export interface EssayTaskDescriptor {
	skill: "writing";
	part: string;
	prompt: string;
	hybrid: boolean;
}

/**
 * Phân giải phần Writing của đề (#574): trả descriptor Writing cho cả đề
 * Writing thuần (`hybrid: false`) lẫn đề tự chấm có gắn phần Writing
 * (`hybrid: true`). Đề khác trả `null`.
 */
export function essayTaskOf(
	source: PromptGradableSource,
): EssayTaskDescriptor | null {
	const skill = source.skill ?? "";
	if (skill === "writing") {
		return {
			skill: "writing",
			part: source.part ?? "",
			prompt: source.prompt ?? "",
			hybrid: false,
		};
	}
	if (isAutoGradableSkill(skill)) {
		const wPart = (source.writing?.part ?? source.writingPart ?? "").trim();
		if (wPart.length > 0) {
			return {
				skill: "writing",
				part: wPart,
				prompt: source.writing?.prompt ?? source.writingPrompt ?? "",
				hybrid: true,
			};
		}
	}
	return null;
}

/** Đề có phần cần giáo viên / AI chấm tay (Writing, Speaking, hoặc đề tự chấm kèm Writing). */
export function hasGradableTask(source: PromptGradableSource): boolean {
	const skill = source.skill ?? "";
	if (isGradableSkill(skill)) return true;
	if (essayTaskOf(source) !== null) return true;
	return isAutoGradableSkill(skill) && source.hasWriting === true;
}

export function criteriaForSkill(skill: GradableSkill): readonly string[] {
	return skill === "writing" ? WRITING_CRITERIA : SPEAKING_CRITERIA;
}

/** Nhãn tĩnh của tiêu chí theo skill — `task` của Writing đổi nhãn theo
 * part nên xử lý riêng trong `criterionLabel`, không nằm ở đây. */
const CRITERION_LABELS: Record<GradableSkill, Record<string, string>> = {
	writing: {
		coherence: "Coherence & Cohesion",
		lexical: "Lexical Resource",
		grammar: "Grammatical Range & Accuracy",
	},
	speaking: {
		fluency: "Fluency & Coherence",
		lexical: "Lexical Resource",
		grammar: "Grammatical Range & Accuracy",
		pronunciation: "Pronunciation",
	},
};

/** Nhãn hiển thị của một tiêu chí. Writing `task` đổi nhãn theo part:
 * task1 là "Task Achievement", task2 là "Task Response". Key lạ → chính key. */
export function criterionLabel(
	skill: GradableSkill,
	key: string,
	part: string,
): string {
	if (skill === "writing" && key === "task") {
		return part === "task1" ? "Task Achievement" : "Task Response";
	}
	return CRITERION_LABELS[skill][key] ?? key;
}

/** Điểm một tiêu chí hợp lệ: 0–9, bước 0.5 (v*2 phải là số nguyên). */
export function isBandStep(value: number): boolean {
	return (
		Number.isFinite(value) &&
		value >= 0 &&
		value <= 9 &&
		Number.isInteger(value * 2)
	);
}

/**
 * Band tổng IELTS = trung bình các tiêu chí, làm tròn theo quy ước IELTS:
 * `.25` lên `.5`, `.75` lên số nguyên kế (`Math.round(avg * 2) / 2`).
 * Band luôn derive từ scores, không lưu DB.
 */
export function ieltsOverallBand(scores: readonly number[]): number {
	if (scores.length === 0) throw new Error("no scores");
	const sum = scores.reduce((acc, value) => acc + value, 0);
	return Math.round((sum / scores.length) * 2) / 2;
}

/** Hiển thị band luôn có 1 chữ số thập phân: `7` → `"7.0"`, `6.5` → `"6.5"`. */
export function formatBand(band: number): string {
	return band.toFixed(1);
}

/** Phương thức/thang chấm cho Writing & Speaking. */
export const GRADING_SCALES = ["ielts", "communication_100"] as const;
export type GradingScale = (typeof GRADING_SCALES)[number];

export function isGradingScale(value: unknown): value is GradingScale {
	return value === "ielts" || value === "communication_100";
}

/** Xác định thang chấm mặc định theo loại lớp (`communication` → thang 100, còn lại → IELTS). */
export function gradingScaleForClassType(
	classType: string | null | undefined,
): GradingScale {
	return classType === "communication" ? "communication_100" : "ielts";
}

/** Lấy thang chấm an toàn từ object điểm đã chấm (fallback `"ielts"` cho dữ liệu cũ). */
export function gradeScaleOf(
	grade: { scale?: GradingScale | null } | null | undefined,
): GradingScale {
	return grade?.scale === "communication_100" ? "communication_100" : "ielts";
}

/** Điểm một tiêu chí Giao tiếp hợp lệ: số nguyên 0–100. */
export function isCommunicationScore(value: number): boolean {
	return (
		Number.isFinite(value) &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= 100
	);
}

export function isScoreValidForScale(
	value: number,
	scale: GradingScale,
): boolean {
	return scale === "communication_100"
		? isCommunicationScore(value)
		: isBandStep(value);
}

/** Điểm tổng Giao tiếp (thang 100): trung bình cộng các tiêu chí, làm tròn số nguyên. */
export function communicationOverallScore(scores: readonly number[]): number {
	if (scores.length === 0) throw new Error("no scores");
	const sum = scores.reduce((acc, value) => acc + value, 0);
	return Math.round(sum / scores.length);
}

export function overallScoreForScale(
	scores: readonly number[],
	scale: GradingScale,
): number {
	return scale === "communication_100"
		? communicationOverallScore(scores)
		: ieltsOverallBand(scores);
}

export function roundScoreForScale(value: number, scale: GradingScale): number {
	if (scale === "communication_100") {
		if (!Number.isFinite(value)) return 0;
		return Math.min(100, Math.max(0, Math.round(value)));
	}
	if (!Number.isFinite(value)) return 0;
	const clamped = Math.min(9, Math.max(0, value));
	return Math.round(clamped * 2) / 2;
}

export function formatCommunicationScore(score: number): string {
	return `${Math.round(score)}/100`;
}

export function formatOverallGrade(
	score: number,
	scale: GradingScale = "ielts",
): string {
	return scale === "communication_100"
		? formatCommunicationScore(score)
		: formatBand(score);
}

export function formatOverallGradeBadge(
	score: number,
	scale: GradingScale = "ielts",
): string {
	return scale === "communication_100"
		? formatCommunicationScore(score)
		: `Band ${formatBand(score)}`;
}

export function formatCriterionScoreForScale(
	score: number,
	scale: GradingScale = "ielts",
): string {
	return scale === "communication_100"
		? formatCommunicationScore(score)
		: formatBand(score);
}

const COMMUNICATION_CRITERION_LABELS: Record<
	GradableSkill,
	Record<string, string>
> = {
	writing: {
		task: "Task Response",
		coherence: "Coherence & Cohesion",
		lexical: "Lexical Resource",
		grammar: "Grammatical Range & Accuracy",
	},
	speaking: {
		fluency: "Fluency",
		lexical: "Lexical Resource",
		grammar: "Grammatical Range & Accuracy",
		pronunciation: "Pronunciation",
	},
};

/**
 * Nhãn hiển thị tiêu chí theo thang chấm: IELTS giữ `criterionLabel` (phân biệt
 * Task Achievement / Task Response theo part), Giao tiếp dùng nhãn chuẩn PDF FOU&FT.
 */
export function criterionLabelForScale(
	skill: GradableSkill,
	key: string,
	part: string,
	scale: GradingScale = "ielts",
): string {
	if (scale === "communication_100") {
		return COMMUNICATION_CRITERION_LABELS[skill][key] ?? key;
	}
	return criterionLabel(skill, key, part);
}
