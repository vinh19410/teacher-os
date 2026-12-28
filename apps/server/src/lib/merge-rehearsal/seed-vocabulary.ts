import { applyAnswer, learned, type SrsCard } from "@teacher-os/api/srs/index";
import * as schema from "@teacher-os/db/schema/index";
import type { SeededClass } from "./seed-classes";
import type { SeedContext } from "./seed-context";
import type { SeedSize } from "./seed-sizes";

export interface SeededWord {
	id: string;
	deckId: string;
	word: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Thẻ được học rải trong từng ấy ngày, bắt đầu từ xa nhất. */
const FIRST_LEARNED_DAYS_AGO = 120;
const LEARNING_DAYS = 60;

/** Các từ xếp theo thứ tự một học viên học; mỗi người bắt đầu từ một bộ khác nhau. */
export function wordsFor(
	words: readonly SeededWord[],
	learner: number,
	{
		from,
		count,
		wordsPerDeck,
	}: { from: number; count: number; wordsPerDeck: number },
): SeededWord[] {
	return Array.from(
		{ length: Math.min(count, words.length - from) },
		(_, i) => words[((learner - 1) * wordsPerDeck + from + i) % words.length],
	).filter((word) => word !== undefined);
}

export function addDecks(
	context: SeedContext,
	size: SeedSize,
	classes: readonly SeededClass[],
): SeededWord[] {
	const groupId = context.id("vocab-group", 1);
	context.add(schema.vocabGroup, {
		id: groupId,
		orgId: context.orgId,
		name: "Nhóm từ thử",
		normalizedName: "nhóm từ thử",
	});
	const words: SeededWord[] = [];
	for (let n = 1; n <= size.decks; n += 1) {
		const deckId = context.id("deck", n);
		context.add(schema.vocabDeck, {
			id: deckId,
			orgId: context.orgId,
			classId: classes[n - 1]?.id ?? null,
			title: `Bộ từ thử ${n}`,
			lessonNumber: n,
			groupId: n % 2 === 0 ? groupId : null,
			// Bộ cuối là bản chép của bộ đầu, như khi giáo viên nhân bản.
			sourceDeckId: n === size.decks && n > 1 ? context.id("deck", 1) : null,
		});
		for (let w = 1; w <= size.wordsPerDeck; w += 1) {
			const id = context.id("word", n, w);
			const word = `testword-${n}-${w}`;
			words.push({ id, deckId, word });
			context.add(schema.vocabWord, {
				id,
				deckId,
				word,
				translation: `từ thử ${n}-${w}`,
				ipa: "/test/",
				pos: "noun",
				example: `This is ${word}.`,
				sortOrder: w,
			});
		}
	}
	return words;
}

/**
 * Một thẻ và các lượt ôn của nó. Bậc, hạn ôn và số lần quên tính bằng đúng hàm mà
 * ứng dụng dùng, nên thẻ khớp với lịch sử.
 */
export function addCard(
	context: SeedContext,
	input: {
		id: string;
		studentId: string;
		word: SeededWord;
		learnedAt: number;
		reviews: number;
	},
): void {
	const { id, studentId, word } = input;
	const latest = context.base.getTime() - DAY_MS;
	const log = (
		n: number,
		kind: "learn" | "review",
		good: boolean,
		at: number,
	) =>
		context.add(schema.vocabReviewLog, {
			id: `${id}-review-${n}`,
			studentId,
			cardId: id,
			deckId: word.deckId,
			sessionKind: kind,
			grade: good ? "good" : "again",
			durationMs: 2_000 + Math.floor(context.chance(`${id}:${n}`) * 9_000),
			reviewedAt: new Date(at),
			word: word.word,
			translation: "từ thử",
		});

	let at = input.learnedAt;
	let card: SrsCard = learned(
		{
			level: 1,
			isWarning: false,
			state: "new",
			intervalDays: 0,
			dueAt: at,
			lapses: 0,
		},
		at,
	);
	log(0, "learn", true, at);
	for (let n = 1; n < input.reviews; n += 1) {
		const next =
			card.dueAt + Math.floor(context.chance(`${id}:late:${n}`) * 9) * HOUR_MS;
		if (next > latest) break;
		at = next;
		const good = context.chance(`${id}:grade:${n}`) < 0.75;
		card = applyAnswer(card, good, at);
		log(n, "review", good, at);
	}
	context.add(
		schema.vocabCard,
		{
			id,
			studentId,
			wordId: word.id,
			level: card.level,
			isWarning: card.isWarning,
			state: card.state,
			intervalDays: card.intervalDays,
			dueAt: card.dueAt,
			lapses: card.lapses,
			updatedAt: new Date(at),
		},
		new Date(input.learnedAt),
	);
}

/** Bộ từ, thẻ của từng học viên, lượt ôn và bộ từ giáo viên gợi ý riêng. */
export function addVocabulary(
	context: SeedContext,
	size: SeedSize,
	studentIds: readonly string[],
	classes: readonly SeededClass[],
): void {
	const words = addDecks(context, size, classes);
	for (const [s, studentId] of studentIds.slice(0, size.learners).entries()) {
		const learning = wordsFor(words, s + 1, {
			from: 0,
			count: size.cardsPerLearner,
			wordsPerDeck: size.wordsPerDeck,
		});
		for (const [c, word] of learning.entries()) {
			const id = context.id("card", s + 1, c + 1);
			const daysAgo =
				FIRST_LEARNED_DAYS_AGO -
				Math.floor((c / size.cardsPerLearner) * LEARNING_DAYS);
			addCard(context, {
				id,
				studentId,
				word,
				learnedAt: context.ago(daysAgo, s % 12).getTime(),
				reviews: size.reviewsPerCard,
			});
		}
		if (s % 3 !== 0) continue;
		const accepted = s % 2 === 0;
		context.add(
			schema.vocabSuggestion,
			{
				id: context.id("suggestion", s + 1),
				orgId: context.orgId,
				teacherId: context.owner.userId,
				studentId,
				deckId: context.id("deck", size.decks),
				note: "Gợi ý thử",
				status: accepted ? "accepted" : "pending",
				respondedAt: accepted ? context.ago(12) : null,
			},
			context.ago(14),
		);
	}
}
