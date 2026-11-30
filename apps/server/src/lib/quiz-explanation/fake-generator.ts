import {
	normalizeGeneratedExplanations,
	QUIZ_EXPLANATION_ERROR_CODES,
	QuizExplanationError,
	type QuizExplanationGenerator,
	type QuizExplanationPartInput,
	type QuizExplanationPollResult,
} from "./generator";
import { DEFAULT_OPENAI_EXPLANATION_MODEL } from "./openai-generator";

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
				return {
					index: idx,
					explanation: `Giải thích AI (GPT-6 Luna) cho câu ${number}: Đáp án đúng là ${answer} dựa trên ngữ cảnh bài làm.`,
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
