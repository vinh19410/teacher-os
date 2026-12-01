import type { CurrentLevelOption, ExamInterest } from "./contracts";

export interface ParsedIeltsBand {
	value: number;
	isPlus: boolean;
	display: string;
}

export type CefrCode = "Pre-A1" | "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

export interface ParsedCefrLevel {
	code: CefrCode;
	rank: number;
	maxRank: number;
	isPlus: boolean;
	isOpenEnded: boolean;
	display: string;
}

export type OnboardingConsistencyIssueCode =
	| "LEVEL_ENTRY_SCORE_MISMATCH"
	| "TARGET_BELOW_ENTRY_SCORE"
	| "TARGET_BELOW_CURRENT_LEVEL";

export interface OnboardingConsistencyIssue {
	code: OnboardingConsistencyIssueCode;
	field: "entryScore" | "targetScore";
	message: string;
}

export interface OnboardingConsistencyInput {
	examInterest: ExamInterest;
	currentLevel?: CurrentLevelOption | null;
	entryScore?: string | null;
	targetScore?: string | null;
}

export interface OnboardingTargetConstraint {
	minTargetScore: string | null;
	reason: "entryScore" | "currentLevel" | null;
	hintMessage: string | null;
	isAllowed: (option: string) => boolean;
}

const NON_IELTS_SCALE_RE = /\b(toeic|cefr|pre[-\s]?a1|a1|a2|b1|b2|c1|c2)\b/i;
const IELTS_BAND_RE =
	/^(?:(?:ielts\s+band|band\s+ielts|band|ielts)\s*)?(\d(?:[.,]\d)?)(\+|(?:\s+trở\s+lên))?(?:\s*(?:ielts\s+band|band\s+ielts|ielts|band))?$/i;

const NON_CEFR_SCALE_RE = /\b(ielts|toeic|band)\b/i;
const CEFR_LEVEL_RE =
	/^(?:cefr\s*)?(pre[-\s]?a1|a1|a2|b1|b2|c1|c2)(?:(\+)|(\s+trở\s+lên))?(?:\s*cefr)?$/i;

const CEFR_RANKS: Record<CefrCode, number> = {
	"Pre-A1": 0,
	A1: 1,
	A2: 2,
	B1: 3,
	B2: 4,
	C1: 5,
	C2: 6,
};

export const IELTS_TARGET_BANDS = [
	"5.0",
	"5.5",
	"6.0",
	"6.5",
	"7.0",
	"7.5",
	"8.0+",
] as const;

/** Mục tiêu cho hướng Giao Tiếp — thang CEFR. */
export const CEFR_TARGET_LEVELS = ["A2", "B1", "B2", "C1", "C2"] as const;

const IELTS_LEVEL_INTERVALS: Record<
	CurrentLevelOption,
	readonly [number, number] | null
> = {
	beginner: [0, 4.0],
	basic: [0, 4.0],
	intermediate: [4.5, 5.5],
	"upper-intermediate": [6.0, 6.5],
	advanced: [7.0, 9.0],
	unsure: null,
};

const IELTS_LEVEL_DISPLAY: Record<CurrentLevelOption, string> = {
	beginner: '"Mới bắt đầu" (dưới 4.5)',
	basic: '"Dưới 4.5"',
	intermediate: '"4.5 – 5.5"',
	"upper-intermediate": '"6.0 – 6.5"',
	advanced: '"7.0 trở lên"',
	unsure: '"Chưa rõ"',
};

const CEFR_LEVEL_INTERVALS: Record<
	CurrentLevelOption,
	readonly [number, number] | null
> = {
	beginner: [0, 1],
	basic: [0, 2],
	intermediate: [3, 3],
	"upper-intermediate": [4, 4],
	advanced: [5, 6],
	unsure: null,
};

const CEFR_LEVEL_DISPLAY: Record<CurrentLevelOption, string> = {
	beginner: '"Mới bắt đầu" (Pre-A1 – A1)',
	basic: '"A1 – A2"',
	intermediate: '"B1"',
	"upper-intermediate": '"B2"',
	advanced: '"C1 trở lên"',
	unsure: '"Chưa rõ"',
};

function normalizeCefrCode(rawToken: string): CefrCode {
	const compact = rawToken.replace(/\s+/g, "-").toUpperCase();
	if (compact === "PRE-A1" || compact === "PREA1") return "Pre-A1";
	return compact as CefrCode;
}

/**
 * Parse band IELTS hợp lệ trong `[0.0, 9.0]` bước `0.5` (`"7"`, `"6,5"`, `"8.0+"`,
 * `"7 trở lên"`, `"Band 5.5"`, `"6.5 IELTS"`, `"IELTS Band 7.0"`).
 * Từ chối mọi chuỗi TOEIC / CEFR / ngoài thang / bước lẻ / khoảng điểm.
 */
export function parseIeltsBand(
	raw: string | null | undefined,
): ParsedIeltsBand | null {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed || NON_IELTS_SCALE_RE.test(trimmed)) return null;
	const match = IELTS_BAND_RE.exec(trimmed);
	if (!match) return null;
	const normalizedNumber = (match[1] ?? "").replace(",", ".");
	const value = Number.parseFloat(normalizedNumber);
	if (!Number.isFinite(value) || value < 0 || value > 9) return null;
	if (Math.round(value * 2) !== value * 2) return null;
	const isPlus = Boolean(match[2]);
	return {
		value,
		isPlus,
		display: `${value.toFixed(1)}${isPlus ? "+" : ""}`,
	};
}

/**
 * Parse trình độ CEFR đơn nghĩa (`"Pre-A1"`, `"A1"`, `"A2+"`, `"B1 trở lên"`, `"CEFR B2"`).
 * Phân biệt `+` (giới hạn trên `min(rank + 1, 6)`) với `"trở lên"` (mở tới C2 = 6).
 * Fail-open (`null`) với chuỗi ghép (`"A2+ / B1 thấp"`) hoặc thang IELTS/TOEIC.
 */
export function parseCefrLevel(
	raw: string | null | undefined,
): ParsedCefrLevel | null {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed || NON_CEFR_SCALE_RE.test(trimmed)) return null;
	const match = CEFR_LEVEL_RE.exec(trimmed);
	if (!match) return null;
	const code = normalizeCefrCode(match[1] ?? "");
	const rank = CEFR_RANKS[code];
	const isPlus = Boolean(match[2]);
	const isOpenEnded = Boolean(match[3]);
	const maxRank = isOpenEnded ? 6 : isPlus ? Math.min(rank + 1, 6) : rank;
	const display = isOpenEnded ? `${code} trở lên` : isPlus ? `${code}+` : code;
	return {
		code,
		rank,
		maxRank,
		isPlus,
		isOpenEnded,
		display,
	};
}

function intervalsOverlap(
	a: readonly [number, number],
	b: readonly [number, number],
): boolean {
	return a[0] <= b[1] && b[0] <= a[1];
}

function suggestIeltsLevelLabel(band: number): string {
	if (band < 4.5) return "Dưới 4.5";
	if (band <= 5.5) return "4.5 – 5.5";
	if (band <= 6.5) return "6.0 – 6.5";
	return "7.0 trở lên";
}

function suggestCefrLevelLabel(rank: number): string {
	if (rank <= 1) return "Mới bắt đầu";
	if (rank === 2) return "A1 – A2";
	if (rank === 3) return "B1";
	if (rank === 4) return "B2";
	return "C1 trở lên";
}

function findMinIeltsOption(floor: number): string | null {
	for (const opt of IELTS_TARGET_BANDS) {
		const parsed = parseIeltsBand(opt);
		if (!parsed) continue;
		const maxVal = parsed.isPlus ? 9.0 : parsed.value;
		if (maxVal >= floor) return opt;
	}
	return null;
}

function findMinCefrOption(floorRank: number): string | null {
	for (const opt of CEFR_TARGET_LEVELS) {
		const parsed = parseCefrLevel(opt);
		if (!parsed) continue;
		if (parsed.rank >= floorRank) return opt;
	}
	return null;
}

function formatIeltsRequirementPhrase(minOpt: string): string {
	return minOpt === "8.0+"
		? "chọn Band 8.0+"
		: `chọn từ Band ${minOpt} trở lên`;
}

function formatCefrRequirementPhrase(minOpt: string): string {
	return minOpt === "C2" ? "chọn C2" : `chọn từ ${minOpt} trở lên`;
}

export function validateOnboardingConsistency(
	input: OnboardingConsistencyInput,
): OnboardingConsistencyIssue[] {
	const issues: OnboardingConsistencyIssue[] = [];
	const { examInterest, currentLevel, entryScore, targetScore } = input;

	if (examInterest === "ielts") {
		const entryIelts = parseIeltsBand(entryScore);
		const targetIelts = parseIeltsBand(targetScore);
		const levelInterval =
			currentLevel && currentLevel !== "unsure"
				? IELTS_LEVEL_INTERVALS[currentLevel]
				: null;

		if (currentLevel && levelInterval && entryIelts) {
			const entryInterval: readonly [number, number] = [
				entryIelts.value,
				entryIelts.isPlus ? 9.0 : entryIelts.value,
			];
			if (!intervalsOverlap(entryInterval, levelInterval)) {
				issues.push({
					code: "LEVEL_ENTRY_SCORE_MISMATCH",
					field: "entryScore",
					message: `Điểm đầu vào ${entryIelts.display} không khớp với trình độ ${IELTS_LEVEL_DISPLAY[currentLevel]}. Gợi ý chọn "${suggestIeltsLevelLabel(entryIelts.value)}" hoặc "Chưa rõ".`,
				});
			}
		}

		if (entryIelts && targetIelts) {
			const targetMax = targetIelts.isPlus ? 9.0 : targetIelts.value;
			if (targetMax < entryIelts.value) {
				const minOpt = findMinIeltsOption(entryIelts.value) ?? "8.0+";
				issues.push({
					code: "TARGET_BELOW_ENTRY_SCORE",
					field: "targetScore",
					message: `Mục tiêu Band ${targetIelts.display} không thể thấp hơn điểm đầu vào ${entryIelts.display} (${formatIeltsRequirementPhrase(minOpt)}).`,
				});
			}
		}

		if (currentLevel && levelInterval && targetIelts) {
			const targetMax = targetIelts.isPlus ? 9.0 : targetIelts.value;
			if (targetMax < levelInterval[0]) {
				const minOpt = findMinIeltsOption(levelInterval[0]) ?? "8.0+";
				issues.push({
					code: "TARGET_BELOW_CURRENT_LEVEL",
					field: "targetScore",
					message: `Mục tiêu Band ${targetIelts.display} không thể thấp hơn trình độ hiện tại ${IELTS_LEVEL_DISPLAY[currentLevel]} (${formatIeltsRequirementPhrase(minOpt)}).`,
				});
			}
		}

		return issues;
	}

	// Communication (CEFR)
	const entryCefr = parseCefrLevel(entryScore);
	const targetCefr = parseCefrLevel(targetScore);
	const levelInterval =
		currentLevel && currentLevel !== "unsure"
			? CEFR_LEVEL_INTERVALS[currentLevel]
			: null;

	if (currentLevel && levelInterval && entryCefr) {
		const entryInterval: readonly [number, number] = [
			entryCefr.rank,
			entryCefr.maxRank,
		];
		if (!intervalsOverlap(entryInterval, levelInterval)) {
			issues.push({
				code: "LEVEL_ENTRY_SCORE_MISMATCH",
				field: "entryScore",
				message: `Điểm đầu vào ${entryCefr.display} không khớp với trình độ ${CEFR_LEVEL_DISPLAY[currentLevel]}. Gợi ý chọn "${suggestCefrLevelLabel(entryCefr.rank)}" hoặc "Chưa rõ".`,
			});
		}
	}

	if (entryCefr && targetCefr && targetCefr.rank < entryCefr.rank) {
		const minOpt = findMinCefrOption(entryCefr.rank) ?? "C2";
		issues.push({
			code: "TARGET_BELOW_ENTRY_SCORE",
			field: "targetScore",
			message: `Mục tiêu ${targetCefr.display} không thể thấp hơn điểm đầu vào ${entryCefr.display} (${formatCefrRequirementPhrase(minOpt)}).`,
		});
	}

	if (currentLevel && levelInterval && targetCefr) {
		if (targetCefr.rank < levelInterval[0]) {
			const minOpt = findMinCefrOption(levelInterval[0]) ?? "C2";
			issues.push({
				code: "TARGET_BELOW_CURRENT_LEVEL",
				field: "targetScore",
				message: `Mục tiêu ${targetCefr.display} không thể thấp hơn trình độ hiện tại ${CEFR_LEVEL_DISPLAY[currentLevel]} (${formatCefrRequirementPhrase(minOpt)}).`,
			});
		}
	}

	return issues;
}

export function getOnboardingTargetConstraint(input: {
	examInterest: ExamInterest;
	currentLevel?: CurrentLevelOption | null;
	entryScore?: string | null;
}): OnboardingTargetConstraint {
	const { examInterest, currentLevel, entryScore } = input;

	if (examInterest === "ielts") {
		const entryIelts = parseIeltsBand(entryScore);
		const levelInterval =
			currentLevel && currentLevel !== "unsure"
				? IELTS_LEVEL_INTERVALS[currentLevel]
				: null;
		const entryFloor = entryIelts?.value ?? null;
		const levelFloor = levelInterval ? levelInterval[0] : null;
		const floor = Math.max(entryFloor ?? 0, levelFloor ?? 0);

		const isAllowed = (option: string): boolean => {
			const parsed = parseIeltsBand(option);
			if (!parsed) return true;
			const maxVal = parsed.isPlus ? 9.0 : parsed.value;
			return maxVal >= floor;
		};

		if (floor <= 5.0) {
			return {
				minTargetScore: null,
				reason: null,
				hintMessage: null,
				isAllowed,
			};
		}

		const minOpt = findMinIeltsOption(floor);
		if (!minOpt) {
			return {
				minTargetScore: null,
				reason: null,
				hintMessage: null,
				isAllowed,
			};
		}

		const reason: "entryScore" | "currentLevel" =
			entryFloor !== null && (levelFloor === null || entryFloor >= levelFloor)
				? "entryScore"
				: "currentLevel";
		const sourceLabel =
			reason === "entryScore" && entryIelts
				? `điểm đầu vào ${entryIelts.display}`
				: `trình độ hiện tại ${IELTS_LEVEL_DISPLAY[currentLevel ?? "unsure"]}`;
		const hintMessage =
			minOpt === "8.0+"
				? `Với ${sourceLabel}, mục tiêu phù hợp là Band 8.0+.`
				: `Với ${sourceLabel}, mục tiêu cần từ Band ${minOpt} trở lên.`;

		return {
			minTargetScore: minOpt,
			reason,
			hintMessage,
			isAllowed,
		};
	}

	// Communication (CEFR)
	const entryCefr = parseCefrLevel(entryScore);
	const levelInterval =
		currentLevel && currentLevel !== "unsure"
			? CEFR_LEVEL_INTERVALS[currentLevel]
			: null;
	const entryFloor = entryCefr?.rank ?? null;
	const levelFloor = levelInterval ? levelInterval[0] : null;
	const floor = Math.max(entryFloor ?? 0, levelFloor ?? 0);

	const isAllowed = (option: string): boolean => {
		const parsed = parseCefrLevel(option);
		if (!parsed) return true;
		return parsed.rank >= floor;
	};

	if (floor <= 2) {
		return {
			minTargetScore: null,
			reason: null,
			hintMessage: null,
			isAllowed,
		};
	}

	const minOpt = findMinCefrOption(floor);
	if (!minOpt) {
		return {
			minTargetScore: null,
			reason: null,
			hintMessage: null,
			isAllowed,
		};
	}

	const reason: "entryScore" | "currentLevel" =
		entryFloor !== null && (levelFloor === null || entryFloor >= levelFloor)
			? "entryScore"
			: "currentLevel";
	const sourceLabel =
		reason === "entryScore" && entryCefr
			? `điểm đầu vào ${entryCefr.display}`
			: `trình độ hiện tại ${CEFR_LEVEL_DISPLAY[currentLevel ?? "unsure"]}`;
	const hintMessage =
		minOpt === "C2"
			? `Với ${sourceLabel}, mục tiêu phù hợp là C2.`
			: `Với ${sourceLabel}, mục tiêu cần từ ${minOpt} trở lên.`;

	return {
		minTargetScore: minOpt,
		reason,
		hintMessage,
		isAllowed,
	};
}
