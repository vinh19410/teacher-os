import {
	ASSIGNMENT_OTHER_TYPE,
	isOtherPart,
	QUIZ_EXPLANATION_REF_SOURCES,
} from "@teacher-os/api/contracts";
import {
	CLASSIFY_TYPE,
	parseClassifyColumns,
} from "@teacher-os/api/lib/classify";
import {
	normalizeGeneratedExplanations,
	QUIZ_EXPLANATION_ERROR_CODES,
	QuizExplanationError,
	type QuizExplanationGenerator,
	type QuizExplanationPartInput,
	type QuizExplanationPollResult,
} from "./generator";
import { extractCanonicalPlainText } from "./grounding";

export const OPENAI_API_BASE = "https://api.openai.com/v1";
export const DEFAULT_OPENAI_EXPLANATION_MODEL = "gpt-6-luna";
export const OPENAI_EXPLANATION_CALL_TIMEOUT_MS = 25_000;

export interface OpenAiQuizExplanationOptions {
	apiKey: string;
	model?: string;
	/** Test inject fetch giả; mặc định `fetch` toàn cục. */
	fetch?: typeof fetch;
	timeoutMs?: number;
}

export interface QuizExplanationEnv {
	OPENAI_API_KEY?: string;
	OPENAI_EXPLANATION_MODEL?: string;
}

/**
 * Gate bật tạo giải thích AI: chỉ bật khi có `OPENAI_API_KEY`.
 * Rỗng → undefined → hệ thống không gọi AI nhưng vẫn không bao giờ rơi về `note`.
 */
export function createQuizExplanationGenerator(
	env: QuizExplanationEnv,
): QuizExplanationGenerator | undefined {
	const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
	if (!apiKey) return undefined;
	return createOpenAiQuizExplanationGenerator({
		apiKey,
		model: env.OPENAI_EXPLANATION_MODEL?.trim() || undefined,
	});
}

function buildJsonSchema() {
	return {
		name: "quiz_question_explanations",
		strict: true,
		schema: {
			type: "object",
			additionalProperties: false,
			required: ["explanations"],
			properties: {
				explanations: {
					type: "array",
					items: {
						type: "object",
						additionalProperties: false,
						required: ["index", "explanation", "refs"],
						properties: {
							index: { type: "integer" },
							explanation: { type: "string" },
							refs: {
								type: "array",
								items: {
									type: "object",
									additionalProperties: false,
									required: ["quote", "source"],
									properties: {
										quote: { type: "string" },
										source: {
											type: "string",
											enum: [...QUIZ_EXPLANATION_REF_SOURCES],
										},
									},
								},
							},
						},
					},
				},
			},
		},
	};
}

function formatQuestionBlock(
	q: QuizExplanationPartInput["questions"][number],
): string {
	const lines = [
		`- index=${q.index} (Câu ${q.number}${q.type && q.type !== ASSIGNMENT_OTHER_TYPE ? `, dạng: ${q.type}` : ""}):`,
		`  Đề câu hỏi: ${extractCanonicalPlainText(q.stem) || "(không có nội dung riêng)"}`,
	];
	if (q.opts && q.opts.length > 0) {
		const optText = q.opts
			.map((opt, idx) => `${String.fromCharCode(65 + idx)}. ${opt}`)
			.join(" | ");
		lines.push(`  Các lựa chọn: ${optText}`);
	}
	lines.push(`  Đáp án đúng: ${q.answer}`);
	if (q.alts.trim().length > 0) {
		lines.push(`  Đáp án thay thế chấp nhận: ${q.alts}`);
	}
	if (q.sourceHint) {
		lines.push(`  Đoạn nguồn liên quan (tiếng Anh): ${q.sourceHint}`);
	}
	return lines.join("\n");
}

function formatOptionBankForPrompt(
	items: readonly string[],
	isClassify: boolean,
	separator: string,
): string {
	if (!isClassify) {
		return items.map((item, idx) => `${idx + 1}. ${item}`).join(separator);
	}
	return parseClassifyColumns(items)
		.map((col) =>
			col.example
				? `${col.label}. ${col.title} (ví dụ mẫu: ${col.example})`
				: `${col.label}. ${col.title}`,
		)
		.join(separator);
}

function buildMessages(
	input: QuizExplanationPartInput,
): Array<{ role: string; content: string }> {
	const missingSet = new Set(input.missingIndices);
	const targetQuestions = input.questions.filter((q) =>
		missingSet.has(q.index),
	);
	const sections: string[] = [];
	sections.push(
		`Kỹ năng: ${input.skill}${input.part && !isOtherPart(input.part) ? ` · Phần: ${input.part}` : ""}${input.type && input.type !== ASSIGNMENT_OTHER_TYPE ? ` · Dạng chính: ${input.type}` : ""}`,
	);
	if (input.title.trim()) {
		sections.push(`Tiêu đề: ${input.title.trim()}`);
	}
	const plainIntro = extractCanonicalPlainText(input.intro);
	if (plainIntro) {
		sections.push(`Hướng dẫn đề:\n${plainIntro}`);
	}
	const plainPassage = extractCanonicalPlainText(input.passage);
	if (plainPassage) {
		sections.push(`BÀI ĐỌC:\n${plainPassage}`);
	}
	const plainTranscript = extractCanonicalPlainText(input.transcript);
	if (plainTranscript) {
		sections.push(`TRANSCRIPT BÀI NGHE:\n${plainTranscript}`);
	}
	if (input.groups && input.groups.length > 0) {
		const groupBlocks = input.groups
			.map((group, idx) => {
				const startNum = group.startIndex + 1;
				const endNum = group.startIndex + group.count;
				const rangeLabel =
					startNum === endNum ? `Câu ${startNum}` : `Câu ${startNum}–${endNum}`;
				const lines = [
					`- Nhóm ${idx + 1} (${rangeLabel}, dạng: ${group.type})`,
				];
				const plainInstruction = extractCanonicalPlainText(group.instruction);
				if (plainInstruction) {
					lines.push(`  Hướng dẫn nhóm:\n  ${plainInstruction}`);
				}
				if (group.optionBank.length > 0) {
					lines.push(
						`  Ngân hàng lựa chọn nhóm: ${formatOptionBankForPrompt(group.optionBank, group.type === CLASSIFY_TYPE, " | ")}`,
					);
				}
				return lines.join("\n");
			})
			.join("\n");
		sections.push(`CÁC NHÓM CÂU HỎI:\n${groupBlocks}`);
	}
	if (input.optionBank.length > 0) {
		const isClassifyPrompt =
			input.type === CLASSIFY_TYPE ||
			input.questions.some((q) => q.type === CLASSIFY_TYPE);
		sections.push(
			`NGÂN HÀNG LỰA CHỌN:\n${formatOptionBankForPrompt(input.optionBank, isClassifyPrompt, "\n")}`,
		);
	}
	sections.push(
		`CÁC CÂU CẦN VIẾT GIẢI THÍCH (trả về đúng các index sau: ${input.missingIndices.join(", ")}):\n${targetQuestions.map(formatQuestionBlock).join("\n")}`,
	);

	return [
		{
			role: "system",
			content: [
				"Bạn là giáo viên tiếng Anh và IELTS giàu kinh nghiệm đang biên soạn giải thích đáp án sau khi nộp bài cho học viên Việt Nam.",
				"Nhiệm vụ: với MỖI câu hỏi được liệt kê trong danh sách cần giải thích, hãy viết giải thích bằng tiếng Việt rõ ràng, súc tích (2–4 câu/câu hỏi) và trả về danh sách `refs` dẫn chứng tiếng Anh.",
				"Yêu cầu nội dung:",
				"- Giải thích trực tiếp vì sao đáp án đúng là chính xác dựa vào bài đọc / transcript / ngữ pháp / từ vựng.",
				'- Khi giải thích, hãy lồng cụm/câu tiếng Anh dẫn chứng nguyên văn trong ngoặc kép `"..."` ngay trong câu tiếng Việt để học viên dễ đối chiếu.',
				"- Trường `refs` gồm tối đa 3 cụm từ/câu tiếng Anh NGUYÊN VĂN (chép chính xác từ đề, không tự biến đổi ngữ pháp hay sửa chữ), mỗi phần tử gồm `{ quote, source }` với `source` là `passage` (bài đọc / ngữ cảnh văn bản), `transcript` (transcript bài nghe) hoặc `question` (câu hỏi / lựa chọn / hướng dẫn). Trả về `[]` cho câu hỏi gán nhãn sơ đồ pin hoặc khi không có cụm dẫn chứng nguyên văn.",
				"- Với câu trắc nghiệm nhiều lựa chọn, nêu ngắn gọn lý do loại trừ phương án nhiễu dễ nhầm nếu hữu ích.",
				"- Nếu câu có `Đoạn nguồn liên quan`, dùng nó để định vị dẫn chứng; chỉ trích cụm/câu ngắn cần thiết, không chép lại cả đoạn.",
				"- Giữ nguyên `index` đúng với `index=<số>` của từng câu yêu cầu.",
				"- Không mở đầu giải thích bằng số thứ tự câu (ví dụ 'Câu 14:') vì giao diện đã hiển thị sẵn số câu.",
				"- TUYỆT ĐỐI KHÔNG đưa đường link URL, tên miền, thẻ HTML, hay nhắc tới nguồn website bên ngoài trong lời giải thích.",
				"- TUYỆT ĐỐI KHÔNG bịa trích dẫn không có trong bài đọc/transcript/đề bài.",
			].join("\n"),
		},
		{
			role: "user",
			content: sections.join("\n\n"),
		},
	];
}

function callSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function isAbortLike(error: unknown, signal: AbortSignal): boolean {
	if (signal.aborted) return true;
	return (
		error instanceof Error &&
		(error.name === "AbortError" || error.name === "TimeoutError")
	);
}

function isTransientStatus(status: number): boolean {
	return status === 408 || status === 409 || status === 429 || status >= 500;
}

class OpenAiExplanationHttpError extends QuizExplanationError {
	readonly status: number;

	constructor(path: string, status: number) {
		super(QUIZ_EXPLANATION_ERROR_CODES.FAILED, `openai ${path} http ${status}`);
		this.status = status;
	}
}

function responseOutputText(data: unknown): string | null {
	const output = (data as { output?: unknown })?.output;
	if (!Array.isArray(output)) return null;
	const parts: string[] = [];
	for (const item of output) {
		const content = (item as { content?: unknown })?.content;
		if (!Array.isArray(content)) continue;
		for (const c of content) {
			const part = c as { type?: unknown; text?: unknown };
			if (part.type === "output_text" && typeof part.text === "string") {
				parts.push(part.text);
			}
		}
	}
	const text = parts.join("");
	return text.trim().length > 0 ? text : null;
}

/**
 * Adapter OpenAI chạy qua `fetch` thuần (Workers + Node), dùng Responses API
 * chế độ nền (`background: true`, `store: true`) với model mặc định
 * `gpt-6-luna`. Không bao giờ log API key hay raw body lỗi.
 */
export function createOpenAiQuizExplanationGenerator(
	options: OpenAiQuizExplanationOptions,
): QuizExplanationGenerator {
	const doFetch = options.fetch ?? fetch;
	const model = options.model || DEFAULT_OPENAI_EXPLANATION_MODEL;
	const timeoutMs = options.timeoutMs ?? OPENAI_EXPLANATION_CALL_TIMEOUT_MS;

	async function request(
		path: string,
		init: { method: "GET" | "POST"; body?: string },
		signal?: AbortSignal,
	): Promise<unknown> {
		const combined = callSignal(timeoutMs, signal);
		let res: Response;
		try {
			res = await doFetch(`${OPENAI_API_BASE}${path}`, {
				method: init.method,
				headers: {
					Authorization: `Bearer ${options.apiKey}`,
					...(init.body !== undefined
						? { "Content-Type": "application/json" }
						: {}),
				},
				...(init.body === undefined ? {} : { body: init.body }),
				signal: combined,
			});
		} catch (error) {
			if (isAbortLike(error, combined)) {
				throw new QuizExplanationError(
					QUIZ_EXPLANATION_ERROR_CODES.TIMEOUT,
					`openai ${path} timed out`,
				);
			}
			throw new QuizExplanationError(
				QUIZ_EXPLANATION_ERROR_CODES.FAILED,
				`openai ${path} network error`,
			);
		}
		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			throw new OpenAiExplanationHttpError(path, res.status);
		}
		try {
			return await res.json();
		} catch (error) {
			if (isAbortLike(error, combined)) {
				throw new QuizExplanationError(
					QUIZ_EXPLANATION_ERROR_CODES.TIMEOUT,
					`openai ${path} timed out`,
				);
			}
			throw new QuizExplanationError(
				QUIZ_EXPLANATION_ERROR_CODES.FAILED,
				`openai ${path} returned invalid JSON`,
			);
		}
	}

	return {
		model,

		async start(input, signal) {
			const schema = buildJsonSchema();
			const data = await request(
				"/responses",
				{
					method: "POST",
					body: JSON.stringify({
						model,
						background: true,
						store: true,
						input: buildMessages(input),
						text: {
							format: {
								type: "json_schema",
								name: schema.name,
								strict: schema.strict,
								schema: schema.schema,
							},
						},
					}),
				},
				signal,
			);
			const id = (data as { id?: unknown })?.id;
			if (typeof id !== "string" || id.length === 0) {
				throw new QuizExplanationError(
					QUIZ_EXPLANATION_ERROR_CODES.FAILED,
					"openai responses returned no id",
				);
			}
			return id;
		},

		async poll(
			responseId,
			expectedIndices,
			signal,
		): Promise<QuizExplanationPollResult> {
			let data: unknown;
			try {
				data = await request(
					`/responses/${encodeURIComponent(responseId)}`,
					{ method: "GET" },
					signal,
				);
			} catch (error) {
				if (
					error instanceof OpenAiExplanationHttpError &&
					!isTransientStatus(error.status)
				) {
					return { state: "error", code: error.code };
				}
				return { state: "pending", transient: true };
			}
			const status = (data as { status?: unknown })?.status;
			if (
				status === "failed" ||
				status === "cancelled" ||
				status === "incomplete"
			) {
				return { state: "error", code: QUIZ_EXPLANATION_ERROR_CODES.FAILED };
			}
			if (status !== "completed") {
				return { state: "pending" };
			}
			const text = responseOutputText(data);
			if (text === null) {
				return { state: "error", code: QUIZ_EXPLANATION_ERROR_CODES.FAILED };
			}
			try {
				return {
					state: "ready",
					explanations: normalizeGeneratedExplanations(
						JSON.parse(text),
						expectedIndices,
					),
				};
			} catch (error) {
				return {
					state: "error",
					code:
						error instanceof QuizExplanationError
							? error.code
							: QUIZ_EXPLANATION_ERROR_CODES.FAILED,
				};
			}
		},
	};
}
