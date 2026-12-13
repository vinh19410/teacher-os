export const VOCAB_DECK_SORT_MODES = ["lesson", "due"] as const;
export type VocabDeckSortMode = (typeof VOCAB_DECK_SORT_MODES)[number];

export interface SortableVocabDeck {
	deckId?: string;
	title: string;
	lessonNumber?: number | null;
	dueCount?: number;
	newCount?: number;
	sortOrder?: number;
}

const VI_NUMERIC_COLLATOR = new Intl.Collator("vi", {
	numeric: true,
	sensitivity: "base",
});

const LESSON_NUMBER_IN_TITLE_RE =
	/\b(?:lesson|buổi|bài|unit|day|week|chủ\s*đề)\s*#?\s*0*(\d+)\b/iu;
const LEADING_NUMBER_RE = /^0*(\d+)(?:\s*[-–—.:)\]]|\s)/;

/**
 * Trích xuất số thứ tự bài học tự nhiên từ tiêu đề bộ từ khi `lessonNumber` bị null
 * (ví dụ `"Lesson 03 — Travel"` → `3`, `"Buổi 11: Environment"` → `11`).
 */
export function extractLessonNumberFromTitle(title: string): number | null {
	const trimmed = title.trim();
	if (trimmed.length === 0) return null;
	const explicit = LESSON_NUMBER_IN_TITLE_RE.exec(trimmed);
	if (explicit?.[1]) {
		const parsed = Number.parseInt(explicit[1], 10);
		if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
	}
	const leading = LEADING_NUMBER_RE.exec(trimmed);
	if (leading?.[1]) {
		const parsed = Number.parseInt(leading[1], 10);
		if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
	}
	return null;
}

function finiteLessonNumber(value: number | null | undefined): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Sắp xếp bộ từ theo thứ tự Lesson tự nhiên (LMS-FB-5 / #1178):
 * 1. `lessonNumber ASC NULLS LAST`
 * 2. Số lesson trích xuất tự nhiên từ `title` ASC NULLS LAST (`Lesson 3` < `Lesson 8` < `Lesson 11` < `Lesson 18`)
 * 3. `Intl.Collator("vi", { numeric: true, sensitivity: "base" })` theo `title`
 * 4. Tie-breaker ổn định theo `sortOrder` rồi `deckId`
 */
export function compareVocabDecksByLesson(
	a: SortableVocabDeck,
	b: SortableVocabDeck,
): number {
	const aLesson = finiteLessonNumber(a.lessonNumber);
	const bLesson = finiteLessonNumber(b.lessonNumber);
	if (aLesson !== null || bLesson !== null) {
		if (aLesson === null) return 1;
		if (bLesson === null) return -1;
		if (aLesson !== bLesson) return aLesson - bLesson;
	}

	const aTitleNum = extractLessonNumberFromTitle(a.title);
	const bTitleNum = extractLessonNumberFromTitle(b.title);
	if (aTitleNum !== null || bTitleNum !== null) {
		if (aTitleNum === null) return 1;
		if (bTitleNum === null) return -1;
		if (aTitleNum !== bTitleNum) return aTitleNum - bTitleNum;
	}

	const titleCmp = VI_NUMERIC_COLLATOR.compare(a.title, b.title);
	if (titleCmp !== 0) return titleCmp;

	const sortDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
	if (sortDiff !== 0) return sortDiff;

	return (a.deckId ?? "").localeCompare(b.deckId ?? "");
}

/**
 * Comparator dùng chung cho danh sách bộ từ vựng:
 * - `"lesson"` (mặc định): thứ tự Lesson tự nhiên.
 * - `"due"`: ưu tiên `dueCount DESC → newCount DESC → lesson order`.
 */
export function compareVocabDecks(
	a: SortableVocabDeck,
	b: SortableVocabDeck,
	sort: VocabDeckSortMode = "lesson",
): number {
	if (sort === "due") {
		const dueDiff = (b.dueCount ?? 0) - (a.dueCount ?? 0);
		if (dueDiff !== 0) return dueDiff;
		const newDiff = (b.newCount ?? 0) - (a.newCount ?? 0);
		if (newDiff !== 0) return newDiff;
	}
	return compareVocabDecksByLesson(a, b);
}
