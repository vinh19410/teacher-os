/** Lượng dữ liệu của một nơi. */
export interface SeedSize {
	classes: number;
	studentsPerClass: number;
	/** Số học viên học thêm lớp thứ hai. */
	secondClassStudents: number;
	sessionsPerClass: number;
	assignmentsPerClass: number;
	decks: number;
	wordsPerDeck: number;
	/** Số học viên học từ vựng, số thẻ mỗi người và số lượt ôn nhiều nhất mỗi thẻ. */
	learners: number;
	cardsPerLearner: number;
	reviewsPerCard: number;
	leads: number;
}

export const SIZE_NAMES = ["real", "large", "one-student"] as const;
export type SizeName = (typeof SIZE_NAMES)[number];

/**
 * `large` chỉ lớn gấp vài lần `real`: lớn hơn nữa thì lô hoàn tác vượt mức cho phép,
 * nhất là khi còn cộng thêm việc phát sinh sau khi gộp.
 */
export const SIZES: Readonly<Record<SizeName, SeedSize>> = {
	real: {
		classes: 10,
		studentsPerClass: 10,
		secondClassStudents: 8,
		sessionsPerClass: 24,
		assignmentsPerClass: 5,
		decks: 12,
		wordsPerDeck: 12,
		learners: 30,
		cardsPerLearner: 12,
		reviewsPerCard: 3,
		leads: 12,
	},
	large: {
		classes: 32,
		studentsPerClass: 10,
		secondClassStudents: 32,
		sessionsPerClass: 30,
		assignmentsPerClass: 7,
		decks: 32,
		wordsPerDeck: 15,
		learners: 100,
		cardsPerLearner: 15,
		reviewsPerCard: 3,
		leads: 40,
	},
	"one-student": {
		classes: 1,
		studentsPerClass: 1,
		secondClassStudents: 0,
		sessionsPerClass: 24,
		assignmentsPerClass: 10,
		decks: 40,
		wordsPerDeck: 25,
		learners: 1,
		cardsPerLearner: 750,
		reviewsPerCard: 6,
		leads: 0,
	},
};

/** Trung tâm đang dạy vài lớp của riêng mình. */
export const CENTER_SIZE: SeedSize = {
	classes: 3,
	studentsPerClass: 8,
	secondClassStudents: 0,
	sessionsPerClass: 24,
	assignmentsPerClass: 3,
	decks: 3,
	wordsPerDeck: 10,
	learners: 8,
	cardsPerLearner: 10,
	reviewsPerCard: 3,
	leads: 5,
};
