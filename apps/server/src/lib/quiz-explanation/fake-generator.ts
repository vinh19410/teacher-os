import {
	QUIZ_EXPLANATION_REF_QUOTE_MAX,
	type QuizExplanationRef,
	type QuizExplanationRefSource,
} from "@teacher-os/api/contracts";
import {
	normalizeGeneratedExplanations,
	QUIZ_EXPLANATION_ERROR_CODES,
	QuizExplanationError,
	type QuizExplanationGenerator,
	type QuizExplanationPartInput,
	type QuizExplanationPollResult,
} from "./generator";
import { extractCanonicalPlainText } from "./grounding";
import { DEFAULT_OPENAI_EXPLANATION_MODEL } from "./openai-generator";

function pickVerbatimRef(
	input: QuizExplanationPartInput,
	q: QuizExplanationPartInput["questions"][number] | undefined,
	idx: number,
): QuizExplanationRef | null {
	const passage =
		input.skill !== "listening" ? extractCanonicalPlainText(input.passage) : "";
	const transcript = extractCanonicalPlainText(input.transcript);
	const stem = q ? extractCanonicalPlainText(q.stem) : "";

	let source: QuizExplanationRefSource | null = null;
	let corpus = "";
	if (passage.length >= 4) {
		source = "passage";
		corpus = passage;
	} else if (transcript.length >= 4) {
		source = "transcript";
		corpus = transcript;
	} else if (
		stem.length >= 4 &&
		!/_{2,}/.test(stem) &&
		!/^\[table\]/i.test(stem)
	) {
		source = "question";
		corpus = stem;
	}
	if (!source || !corpus) return null;

	const sentences = corpus
		.split(/(?<=[.!?])\s+|\n+/)
		.map((s) => s.trim())
		.filter((s) => s.replace(/[^a-z0-9]/gi, "").length >= 4);
	if (sentences.length === 0) return null;

	const keywords = new Set(
		`${stem} ${q?.answer ?? ""}`
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter((w) => w.length >= 3),
	);
	const firstSentence = sentences[0];
	if (!firstSentence) return null;
	let chosen = sentences[idx % sentences.length] ?? firstSentence;
	let bestScore = -1;
	for (const candidate of sentences) {
		let score = 0;
		for (const word of candidate.toLowerCase().split(/[^a-z0-9]+/)) {
			if (keywords.has(word)) score += 1;
		}
		if (score > bestScore) {
			bestScore = score;
			chosen = candidate;
		}
	}

	let quote = chosen.trim();
	if (quote.length > QUIZ_EXPLANATION_REF_QUOTE_MAX) {
		const truncated = quote.slice(0, QUIZ_EXPLANATION_REF_QUOTE_MAX);
		const lastSpace = truncated.lastIndexOf(" ");
		quote = (lastSpace > 20 ? truncated.slice(0, lastSpace) : truncated).trim();
	}
	return quote.length >= 4 ? { quote, source } : null;
}

export interface FakeQuizExplanationGeneratorOptions {
	model?: string;
	pendingPolls?: number;
	transientPoll?: boolean;
	failStart?: boolean;
	failPoll?: boolean;
	delayMs?: number;
	calls?: {
		start: number;
		poll: number;
		inputs: QuizExplanationPartInput[];
	};
}

/**
 * Generator giả lập deterministic chạy offline cho unit test và E2E (`boot.ts`).
 * Sinh giải thích tiếng Việt theo từng câu hỏi được yêu cầu, không chứa URL ngoài.
 */
export function createFakeQuizExplanationGenerator(
	options: FakeQuizExplanationGeneratorOptions = {},
): QuizExplanationGenerator {
	const jobs = new Map<
		string,
		{ input: QuizExplanationPartInput; pollsLeft: number }
	>();
	let seq = 0;

	return {
		model: options.model ?? DEFAULT_OPENAI_EXPLANATION_MODEL,

		async start(input) {
			if (options.calls) {
				options.calls.start += 1;
				options.calls.inputs.push(input);
			}
			if (options.delayMs) {
				await new Promise((resolve) => setTimeout(resolve, options.delayMs));
			}
			if (options.failStart) {
				throw new QuizExplanationError(
					QUIZ_EXPLANATION_ERROR_CODES.FAILED,
					"fake explanation start failed",
				);
			}
			seq += 1;
			const id = `fake-exp-${seq}`;
			jobs.set(id, {
				input,
				pollsLeft: options.pendingPolls ?? 0,
			});
			return id;
		},

		async poll(
			responseId,
			expectedIndices,
		): Promise<QuizExplanationPollResult> {
			if (options.calls) {
				options.calls.poll += 1;
			}
			if (options.transientPoll) {
				return { state: "pending", transient: true };
			}
			if (options.failPoll) {
				jobs.delete(responseId);
				return { state: "error", code: QUIZ_EXPLANATION_ERROR_CODES.FAILED };
			}
			const job = jobs.get(responseId);
			if (!job) {
				return { state: "error", code: QUIZ_EXPLANATION_ERROR_CODES.FAILED };
			}
			if (job.pollsLeft > 0) {
				job.pollsLeft -= 1;
				return { state: "pending" };
			}
			jobs.delete(responseId);
			const byIndex = new Map(job.input.questions.map((q) => [q.index, q]));
			const list = expectedIndices.map((idx) => {
				const q = byIndex.get(idx);
				const number = q?.number ?? idx + 1;
				const answer = q?.answer?.trim() || "đáp án đúng";
				const ref = pickVerbatimRef(job.input, q, idx);
				return {
					index: idx,
					explanation: ref
						? `Giải thích AI (GPT-6 Luna) cho câu ${number}: Đáp án đúng là ${answer} dựa trên dẫn chứng "${ref.quote}" trong bài.`
						: `Giải thích AI (GPT-6 Luna) cho câu ${number}: Đáp án đúng là ${answer} dựa trên ngữ cảnh bài làm.`,
					refs: ref ? [ref] : [],
				};
			});
			return {
				state: "ready",
				explanations: normalizeGeneratedExplanations(
					{ explanations: list },
					expectedIndices,
				),
			};
		},
	};
}
