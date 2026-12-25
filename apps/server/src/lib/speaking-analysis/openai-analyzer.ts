import {
	isOtherPart,
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_GRAMMAR_CATEGORIES,
	SPEAKING_GRAMMAR_ISSUES_AI_MAX,
	SPEAKING_IDEA_CATEGORIES,
	SPEAKING_IDEA_SUGGESTIONS_AI_MAX,
	SPEAKING_TRANSCRIPT_MAX,
} from "@teacher-os/api/contracts";
import {
	callSignal,
	DEFAULT_OPENAI_GRADING_MODEL,
	DEFAULT_OPENAI_TRANSCRIBE_MODEL,
	isAbortLike,
	OPENAI_API_BASE,
	OPENAI_CALL_TIMEOUT_MS,
	type PlacementAiEnv,
	responseOutputText,
} from "../placement-ai/openai-grader";
import {
	normalizeSpeakingAnalysisOutput,
	SpeakingAnalysisError,
	type SpeakingAnalysisPollResult,
	type SpeakingAnalysisPromptContext,
	type SpeakingTranscriptAnalyzer,
} from "./analyzer";

export interface OpenAiSpeakingAnalyzerOptions {
	apiKey: string;
	transcribeModel?: string;
	analysisModel?: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
}

/**
 * Gate kích hoạt theo `OPENAI_API_KEY` (độc lập `AI_ENABLED` của Workers AI).
 * Rỗng → `undefined` → pipeline fail-closed `SPEAKING_ANALYSIS_DISABLED`.
 */
export function createSpeakingTranscriptAnalyzer(
	env: PlacementAiEnv,
): SpeakingTranscriptAnalyzer | undefined {
	const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
	if (!apiKey) return undefined;
	return createOpenAiSpeakingAnalyzer({
		apiKey,
		transcribeModel: env.OPENAI_TRANSCRIBE_MODEL?.trim() || undefined,
		analysisModel: env.OPENAI_GRADING_MODEL?.trim() || undefined,
	});
}

function isTransientStatus(status: number): boolean {
	return status === 408 || status === 409 || status === 429 || status >= 500;
}

class OpenAiSpeakingHttpError extends SpeakingAnalysisError {
	readonly status: number;

	constructor(path: string, status: number) {
		super(
			status === 429
				? SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED
				: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
			`openai ${path} http ${status}`,
		);
		this.status = status;
	}
}

function speakingAnalysisJsonSchema() {
	return {
		name: "speaking_transcript_analysis",
		strict: true,
		schema: {
			type: "object",
			additionalProperties: false,
			required: ["grammarIssues", "ideaSuggestions"],
			properties: {
				grammarIssues: {
					type: "array",
					items: {
						type: "object",
						additionalProperties: false,
						required: ["category", "quote", "correction", "explanation"],
						properties: {
							category: {
								type: "string",
								enum: [...SPEAKING_GRAMMAR_CATEGORIES],
							},
							quote: { type: "string" },
							correction: { type: "string" },
							explanation: { type: "string" },
						},
					},
				},
				ideaSuggestions: {
					type: "array",
					items: {
						type: "object",
						additionalProperties: false,
						required: [
							"category",
							"title",
							"currentGap",
							"suggestion",
							"samplePhrase",
							"targetQuote",
						],
						properties: {
							category: {
								type: "string",
								enum: [...SPEAKING_IDEA_CATEGORIES],
							},
							title: { type: "string" },
							currentGap: { type: "string" },
							suggestion: { type: "string" },
							samplePhrase: { type: "string" },
							targetQuote: { type: ["string", "null"] },
						},
					},
				},
			},
		},
	};
}

function buildSpeakingAnalysisMessages(
	input: SpeakingAnalysisPromptContext,
): Array<{ role: string; content: string }> {
	const scaleGuide =
		input.gradingScale === "communication_100"
			? "Thang chấm Giao tiếp (0–100): chú trọng độ tự nhiên trong giao tiếp thực tế, phản xạ, cụm từ thông dụng và cách phát triển câu chuyện gần gũi."
			: "Thang chấm IELTS Speaking (Band 0–9): chú trọng cấu trúc ngữ pháp đa dạng/chính xác, từ vựng học thuật/collocations tự nhiên, và độ sâu ý tưởng theo Part 1/2/3.";

	const systemLines = [
		"Bạn là trợ lý sư phạm tiếng Anh cho giáo viên Việt Nam phân tích bài nói SPEAKING của học viên.",
		"Bạn CHỈ có transcript văn bản chuyển từ giọng nói, KHÔNG nghe trực tiếp audio.",
		scaleGuide,
		"",
		`1. "grammarIssues" (tối đa ${SPEAKING_GRAMMAR_ISSUES_AI_MAX} lỗi thực sự nổi bật, trả mảng rỗng nếu bài nói tốt không có lỗi rõ ràng):`,
		'   - "category": "grammar" (ưu tiên cao nhất), "lexical", "fluency", hoặc "pronunciation" (chỉ dùng khi transcript cho thấy sai từ/âm rõ rệt, không suy đoán).',
		'   - "quote": trích NGUYÊN VĂN NGẮN NHẤT từ transcript (giữ nguyên hoa/thường và dấu câu, không dùng dấu "...").',
		'   - "correction": cụm/câu tiếng Anh sửa tự nhiên, đúng ngữ pháp.',
		'   - "explanation": giải thích ngắn 1–2 câu bằng tiếng Việt cho giáo viên tham khảo và chia sẻ với học viên.',
		"",
		`2. "ideaSuggestions" (từ 2 đến ${SPEAKING_IDEA_SUGGESTIONS_AI_MAX} gợi ý thực chất, đối chiếu chặt transcript với đề bài/cue card/word bank):`,
		'   - "category": "expand" | "example" | "follow_up" | "vocabulary" | "structure".',
		'   - "title": tiêu đề ngắn gọn tiếng Việt (≤ 160 ký tự).',
		'   - "currentGap": phân tích ngắn điểm đang thiếu ý/trả lời còn mỏng bằng tiếng Việt (≤ 400 ký tự, có thể rỗng nếu là gợi ý nâng cao chung).',
		'   - "suggestion": hướng dẫn mở rộng ý cụ thể bằng tiếng Việt theo trục lý do, ví dụ, trải nghiệm cá nhân hoặc nâng cấp từ vựng (≤ 800 ký tự).',
		'   - "samplePhrase": 1–2 câu hoặc cụm từ tiếng Anh mẫu tự nhiên để học viên áp dụng (≤ 400 ký tự).',
		'   - "targetQuote": trích đoạn nguyên văn ngắn trong transcript nơi có thể mở rộng ý, hoặc null nếu là ý học viên chưa đề cập / góp ý toàn bài.',
		'- Nếu transcript được chia theo các đoạn đánh dấu [File 1], [File 2]..., hãy phân tích tổng thể toàn bài và KHÔNG trích các nhãn [File N] làm "quote" hay "targetQuote".',
		"",
		"CẤM TUYỆT ĐỐI:",
		"- KHÔNG chấm điểm, KHÔNG dự đoán band hay điểm số.",
		"- KHÔNG chèn HTML, URL/domain ngoài hay thông tin cá nhân (PII).",
	];

	const promptLines: string[] = [];
	if (input.title.trim()) {
		promptLines.push(`Tiêu đề bài tập: ${input.title.trim()}`);
	}
	if (input.part.trim() && !isOtherPart(input.part.trim())) {
		promptLines.push(`Phần mặc định: ${input.part.trim()}`);
	}
	if (input.promptParts.length > 0) {
		promptLines.push("Chi tiết đề bài Speaking:");
		input.promptParts.forEach((p, idx) => {
			const headerParts = [
				`Phần ${idx + 1}${p.part && !isOtherPart(p.part) ? ` (${p.part})` : ""}`,
				p.title ? p.title : "",
			].filter(Boolean);
			promptLines.push(`- ${headerParts.join(" — ")}`);
			if (p.prompt.trim()) {
				promptLines.push(`  Câu hỏi/Đề: ${p.prompt.trim()}`);
			}
			if (p.cueTopic.trim()) {
				promptLines.push(`  Cue Card Topic: ${p.cueTopic.trim()}`);
			}
			if (p.cuePoints.trim()) {
				promptLines.push(`  Cue Points:\n  ${p.cuePoints.trim()}`);
			}
			if (p.wordBank.length > 0) {
				promptLines.push(`  Word Bank gợi ý: ${p.wordBank.join(" · ")}`);
			}
		});
	}

	const clippedTranscript = input.transcript.slice(0, SPEAKING_TRANSCRIPT_MAX);

	return [
		{ role: "system", content: systemLines.join("\n") },
		{
			role: "user",
			content: `${promptLines.join("\n")}\n\nTRANSCRIPT BÀI NÓI CỦA HỌC VIÊN:\n${clippedTranscript}`,
		},
	];
}

/**
 * Adapter OpenAI thuần `fetch` (Workers + Node) cho STT (`/audio/transcriptions`)
 * và phân tích nền (`POST /responses` `background: true, store: true`).
 * Zero-PII: không gửi filename gốc hay thông tin học viên, không log raw body/key.
 */
export function createOpenAiSpeakingAnalyzer(
	options: OpenAiSpeakingAnalyzerOptions,
): SpeakingTranscriptAnalyzer {
	const doFetch = options.fetch ?? fetch;
	const transcribeModel =
		options.transcribeModel || DEFAULT_OPENAI_TRANSCRIBE_MODEL;
	const analysisModel = options.analysisModel || DEFAULT_OPENAI_GRADING_MODEL;
	const timeoutMs = options.timeoutMs ?? OPENAI_CALL_TIMEOUT_MS;

	async function request(
		path: string,
		init: { method: "GET" | "POST"; body?: BodyInit; json?: boolean },
		signal?: AbortSignal,
	): Promise<unknown> {
		const combined = callSignal(timeoutMs, signal);
		let res: Response;
		try {
			res = await doFetch(`${OPENAI_API_BASE}${path}`, {
				method: init.method,
				headers: {
					Authorization: `Bearer ${options.apiKey}`,
					...(init.json ? { "Content-Type": "application/json" } : {}),
				},
				...(init.body === undefined ? {} : { body: init.body }),
				signal: combined,
			});
		} catch (error) {
			if (isAbortLike(error, combined)) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
					`openai ${path} timed out`,
				);
			}
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				`openai ${path} network error`,
			);
		}
		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			throw new OpenAiSpeakingHttpError(path, res.status);
		}
		try {
			return await res.json();
		} catch (error) {
			if (isAbortLike(error, combined)) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
					`openai ${path} timed out`,
				);
			}
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				`openai ${path} returned invalid JSON`,
			);
		}
	}

	return {
		transcribeModel,
		analysisModel,

		async transcribe(audio, signal) {
			const form = new FormData();
			const bytes =
				audio.bytes instanceof Uint8Array
					? audio.bytes
					: new Uint8Array(audio.bytes);
			form.append(
				"file",
				new Blob([bytes as Uint8Array<ArrayBuffer>], { type: audio.mime }),
				audio.filename,
			);
			form.append("model", transcribeModel);
			form.append("language", "en");
			form.append("response_format", "json");

			const data = await request(
				"/audio/transcriptions",
				{ method: "POST", body: form },
				signal,
			);
			const text = (data as { text?: unknown })?.text;
			if (typeof text !== "string") {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
					"openai transcription has no text",
				);
			}
			const trimmed = text.trim();
			if (trimmed.length === 0) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
					"openai transcription returned empty text",
				);
			}
			return trimmed.slice(0, SPEAKING_TRANSCRIPT_MAX);
		},

		async startAnalysis(input, signal) {
			const schema = speakingAnalysisJsonSchema();
			const data = await request(
				"/responses",
				{
					method: "POST",
					json: true,
					body: JSON.stringify({
						model: analysisModel,
						background: true,
						store: true,
						input: buildSpeakingAnalysisMessages(input),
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
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
					"openai responses returned no id",
				);
			}
			return id;
		},

		async poll(id, transcript, signal): Promise<SpeakingAnalysisPollResult> {
			let data: unknown;
			try {
				data = await request(
					`/responses/${encodeURIComponent(id)}`,
					{ method: "GET" },
					signal,
				);
			} catch (error) {
				if (
					error instanceof OpenAiSpeakingHttpError &&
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
				return {
					state: "error",
					code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				};
			}
			if (status !== "completed") {
				return { state: "pending" };
			}

			const outputText = responseOutputText(data);
			if (outputText === null) {
				return {
					state: "error",
					code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				};
			}

			try {
				const parsed = JSON.parse(outputText) as unknown;
				return {
					state: "ready",
					result: normalizeSpeakingAnalysisOutput(parsed, transcript),
				};
			} catch (error) {
				return {
					state: "error",
					code:
						error instanceof SpeakingAnalysisError
							? error.code
							: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				};
			}
		},
	};
}
