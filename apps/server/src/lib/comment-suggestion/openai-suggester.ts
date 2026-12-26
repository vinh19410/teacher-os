import {
	COMMENT_SUGGESTION_ERROR_CODES,
	type CommentSuggestionLanguage,
	type CommentSuggestionTone,
	isOtherPart,
} from "@teacher-os/api/contracts";
import {
	criterionLabelForScale,
	formatCriterionScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import {
	callSignal,
	DEFAULT_OPENAI_GRADING_MODEL,
	isAbortLike,
	OPENAI_API_BASE,
	type PlacementAiEnv,
	responseOutputText,
} from "../placement-ai/openai-grader";
import {
	type CommentSuggester,
	type CommentSuggestionContext,
	CommentSuggestionError,
	type GradingCommentSuggestionContext,
	type PlacementCommentSuggestionContext,
} from "./suggester";

export const COMMENT_SUGGESTION_MAX_OUTPUT_TOKENS = 450;
export const COMMENT_SUGGESTION_TIMEOUT_MS = 20_000;

export interface OpenAiCommentSuggesterOptions {
	apiKey: string;
	model?: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
}

/**
 * Gate bật gợi ý nhận xét AI (#1180): chỉ bật khi có `OPENAI_API_KEY`, tái dùng
 * cấu hình model từ `PlacementAiEnv` (`OPENAI_GRADING_MODEL`).
 */
export function createCommentSuggester(
	env: PlacementAiEnv,
): CommentSuggester | undefined {
	const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
	if (!apiKey) return undefined;
	return createOpenAiCommentSuggester({
		apiKey,
		model: env.OPENAI_GRADING_MODEL?.trim() || undefined,
	});
}

function toneInstruction(tone: CommentSuggestionTone): string {
	if (tone === "detailed") {
		return "Giọng điệu CHI TIẾT: phân tích rõ điểm mạnh, 2–3 lỗi/điểm cần cải thiện cụ thể và gợi ý bước luyện tập tiếp theo (khoảng 5–8 câu hoặc gạch đầu dòng ngắn gọn).";
	}
	if (tone === "encouraging") {
		return "Giọng điệu KHÍCH LỆ: ấm áp, tích cực, ghi nhận nỗ lực và điểm sáng trước, nêu điểm cần cải thiện một cách xây dựng và tạo động lực học tiếp (khoảng 3–5 câu).";
	}
	return "Giọng điệu NGẮN GỌN: súc tích, đi thẳng vào điểm mạnh nổi bật, điểm yếu chính cần sửa và định hướng luyện tập (khoảng 2–4 câu).";
}

function languageInstruction(language: CommentSuggestionLanguage): string {
	if (language === "bilingual") {
		return "Ngôn ngữ SONG NGỮ (Việt + Anh): viết nhận xét chính bằng tiếng Việt tự nhiên kèm phần tóm tắt/nhận xét tiếng Anh ngắn gọn tương ứng để phụ huynh và học viên dễ đối chiếu thuật ngữ.";
	}
	return "Ngôn ngữ TIẾNG VIỆT: viết hoàn toàn bằng tiếng Việt tự nhiên, chuyên nghiệp của giáo viên tiếng Anh (có thể giữ nguyên tên tiêu chí chấm tiếng Anh như Task Response, Fluency nếu hữu ích).";
}

function buildPlacementUserPrompt(
	ctx: PlacementCommentSuggestionContext,
): string {
	const fmtPct = (v: number | null) => (v === null ? "—" : `${v}%`);
	const lines: string[] = [
		"BỐI CẢNH BÀI KIỂM TRA ĐẦU VÀO (KHÔNG chứa danh tính học viên):",
		`- Phần trắc nghiệm tự động: Listening ${fmtPct(ctx.objective.listeningPct)}, Grammar & Vocab ${fmtPct(ctx.objective.vocabGrammarPct)}, Reading ${fmtPct(ctx.objective.readingPct)} (trung bình trắc nghiệm ${ctx.objective.averagePct}%, dự kiến ${ctx.objective.provisionalCefr}).`,
		`- Kết quả tổng hợp hiện tại: CEFR ${ctx.computedSummary.cefr} (${ctx.computedSummary.averagePct}%)${ctx.computedSummary.recommendedCourse ? `, khóa học đề xuất: ${ctx.computedSummary.recommendedCourse}` : ""}.`,
	];

	if (ctx.computedSummary.speakingFloorNote) {
		lines.push(`- Lưu ý Speaking: ${ctx.computedSummary.speakingFloorNote}`);
	}

	const writingRubricParts = Object.entries(ctx.writing.rubric)
		.filter(([, value]) => typeof value === "number")
		.map(([k, value]) => `${k}: ${value}`);
	lines.push(
		`- Writing (${ctx.writing.wordCount} từ)${ctx.writing.overallBand !== null ? ` — Band ${ctx.writing.overallBand}/9` : ""}${writingRubricParts.length > 0 ? ` [${writingRubricParts.join(", ")}]` : ""}`,
	);
	const writingComments = Object.entries(ctx.writing.criterionComments)
		.filter(([, text]) => typeof text === "string" && text.trim().length > 0)
		.map(([k, text]) => `  + ${k}: ${text?.trim()}`);
	if (writingComments.length > 0) {
		lines.push("  Nhận xét tiêu chí Writing của giáo viên:");
		lines.push(...writingComments);
	}
	if (ctx.writing.errorHighlights.length > 0) {
		lines.push("  Một số lỗi Writing nổi bật:");
		for (const err of ctx.writing.errorHighlights.slice(0, 8)) {
			lines.push(
				`  + [${err.category}] ${err.explanation || err.correction}`.trimEnd(),
			);
		}
	}
	if (ctx.writing.excerpt) {
		lines.push(`  Trích đoạn bài viết:\n  ${ctx.writing.excerpt}`);
	}

	if (ctx.speaking.included) {
		const speakingRubricParts = ctx.speaking.rubric
			? Object.entries(ctx.speaking.rubric)
					.filter(([, value]) => typeof value === "number")
					.map(([k, value]) => `${k}: ${value}`)
			: [];
		lines.push(
			`- Speaking (trạng thái: ${ctx.speaking.status})${ctx.speaking.overallBand !== null ? ` — Band ${ctx.speaking.overallBand}/9` : ""}${speakingRubricParts.length > 0 ? ` [${speakingRubricParts.join(", ")}]` : ""}`,
		);
		const speakingComments = ctx.speaking.criterionComments
			? Object.entries(ctx.speaking.criterionComments)
					.filter(
						([, text]) => typeof text === "string" && text.trim().length > 0,
					)
					.map(([k, text]) => `  + ${k}: ${text?.trim()}`)
			: [];
		if (speakingComments.length > 0) {
			lines.push("  Nhận xét tiêu chí Speaking của giáo viên:");
			lines.push(...speakingComments);
		}
		if (ctx.speaking.errorHighlights.length > 0) {
			lines.push("  Một số lỗi Speaking nổi bật:");
			for (const err of ctx.speaking.errorHighlights.slice(0, 8)) {
				lines.push(
					`  + [${err.category}] ${err.explanation || err.correction}`.trimEnd(),
				);
			}
		}
		if (ctx.speaking.transcriptExcerpt) {
			lines.push(
				`  Trích đoạn transcript bài nói:\n  ${ctx.speaking.transcriptExcerpt}`,
			);
		}
	} else {
		lines.push("- Speaking: không tính điểm trong lần đánh giá này.");
	}

	if (ctx.existingFeedback.trim()) {
		lines.push(
			`- Ghi chú nháp giáo viên đang có (tham khảo ý, không sao chép máy móc):\n  ${ctx.existingFeedback.trim()}`,
		);
	}

	return lines.join("\n");
}

function buildGradingUserPrompt(ctx: GradingCommentSuggestionContext): string {
	const scaleLabel =
		ctx.gradingScale === "communication_100"
			? "Giao tiếp (thang điểm 0–100)"
			: "IELTS (thang Band 0–9)";
	const lines: string[] = [
		"BỐI CẢNH BÀI TẬP CHẤM ĐIỂM (KHÔNG chứa danh tính học viên):",
		`- Kỹ năng: ${ctx.skill === "writing" ? "Writing" : "Speaking"}${ctx.part && !isOtherPart(ctx.part) ? ` · Phần: ${ctx.part}` : ""}`,
		`- Phương thức/thang chấm: ${scaleLabel}`,
	];
	if (ctx.promptTitle) {
		lines.push(`- Tiêu đề bài: ${ctx.promptTitle}`);
	}
	if (ctx.promptSummary) {
		lines.push(`- Yêu cầu đề bài: ${ctx.promptSummary}`);
	}
	const scoreEntries = Object.entries(ctx.scores);
	if (scoreEntries.length > 0) {
		const formatted = scoreEntries
			.map(
				([key, val]) =>
					`${criterionLabelForScale(ctx.skill, key, ctx.part, ctx.gradingScale)}: ${formatCriterionScoreForScale(val, ctx.gradingScale)}`,
			)
			.join(" | ");
		lines.push(
			`- Điểm từng tiêu chí giáo viên đang chấm: ${formatted}${ctx.overallFormatted ? ` → Tổng: ${ctx.overallFormatted}` : ""}`,
		);
	} else {
		lines.push(
			"- Điểm từng tiêu chí: giáo viên chưa nhập đủ điểm, hãy nhận xét dựa trên nội dung bài làm và ghi chú hiện có (không tự bịa điểm số).",
		);
	}

	if (ctx.skill === "writing" && ctx.essayExcerpt) {
		lines.push(`- Trích đoạn bài viết:\n  ${ctx.essayExcerpt}`);
	}
	if (ctx.skill === "speaking") {
		if (ctx.speakingTranscriptExcerpt) {
			lines.push(
				`- Transcript bài nói của học viên:\n  ${ctx.speakingTranscriptExcerpt}`,
			);
			if (ctx.speakingGrammarIssues && ctx.speakingGrammarIssues.length > 0) {
				lines.push("- Các lỗi ngữ pháp / diễn đạt cần lưu ý:");
				for (const item of ctx.speakingGrammarIssues) {
					const fixPart = item.correction ? ` → "${item.correction}"` : "";
					const explainPart = item.explanation ? ` (${item.explanation})` : "";
					lines.push(
						`  + [${item.category}] "${item.quote}"${fixPart}${explainPart}`,
					);
				}
			}
			if (
				ctx.speakingIdeaSuggestions &&
				ctx.speakingIdeaSuggestions.length > 0
			) {
				lines.push("- Các gợi ý mở rộng ý:");
				for (const item of ctx.speakingIdeaSuggestions) {
					lines.push(
						`  + [${item.category}] ${item.title}: ${item.suggestion}`,
					);
				}
			}
			lines.push(
				"Lưu ý: AI phân tích dựa trên transcript văn bản (không đánh giá ngữ điệu/âm sắc trực tiếp từ audio).",
			);
		} else {
			lines.push(
				`- File bài nói: ${ctx.hasSpeakingMedia ? "học viên đã nộp bản ghi âm/video (AI không nghe audio trực tiếp, bám sát điểm và ghi chú của giáo viên)" : "chưa có file ghi âm"}.`,
			);
		}
	}
	if (ctx.teacherAnnotations.length > 0) {
		lines.push("- Ghi chú bôi màu trên bài làm:");
		for (const ann of ctx.teacherAnnotations.slice(0, 12)) {
			lines.push(`  + "${ann.quote}" → ${ann.note}`);
		}
	}
	if (ctx.aiDraftFeedbackExcerpt) {
		lines.push(`- Tóm tắt nháp AI sẵn có:\n  ${ctx.aiDraftFeedbackExcerpt}`);
	}
	if (ctx.existingFeedback.trim()) {
		lines.push(
			`- Ghi chú nháp giáo viên đang viết:\n  ${ctx.existingFeedback.trim()}`,
		);
	}

	return lines.join("\n");
}

function buildMessages(
	ctx: CommentSuggestionContext,
): Array<{ role: string; content: string }> {
	const systemLines = [
		"Bạn là trợ lý soạn bản nháp nhận xét tổng quan cho giáo viên tiếng Anh gửi học viên (Human-in-the-Loop — giáo viên sẽ xem lại và chỉnh sửa trước khi gửi).",
		toneInstruction(ctx.tone),
		languageInstruction(ctx.language),
		`Giới hạn độ dài tuyệt đối: không vượt quá ${ctx.maxLength} ký tự.`,
		"Nguyên tắc bắt buộc:",
		"- Bám sát chính xác điểm số, thang điểm và ghi chú giáo viên cung cấp; KHÔNG tự bịa điểm số, tên học viên, số điện thoại hay thông tin cá nhân.",
		"- Gọi người học chung là 'học viên' hoặc 'em/bạn' một cách lịch sự, tự nhiên.",
		"- Không dùng markdown rườm rà (không tiêu đề `#`, không code fence); dùng văn bản thuần dễ đọc, có thể xuống dòng hoặc gạch đầu dòng đơn giản.",
		"- Không nhắc đến hệ thống AI, prompt hay quy trình chấm nội bộ.",
	];

	return [
		{ role: "system", content: systemLines.join("\n") },
		{
			role: "user",
			content:
				ctx.kind === "placement"
					? buildPlacementUserPrompt(ctx)
					: buildGradingUserPrompt(ctx),
		},
	];
}

function commentJsonSchema() {
	return {
		name: "teacher_overall_comment_suggestion",
		strict: true,
		schema: {
			type: "object",
			additionalProperties: false,
			required: ["comment"],
			properties: {
				comment: { type: "string" },
			},
		},
	};
}

/**
 * Adapter OpenAI Responses API đồng bộ (`store: false`, `max_output_tokens: 450`,
 * timeout 20s) tái sử dụng hạ tầng `placement-ai/openai-grader.ts`.
 * Không bao giờ log API key hay raw body/PII.
 */
export function createOpenAiCommentSuggester(
	options: OpenAiCommentSuggesterOptions,
): CommentSuggester {
	const doFetch = options.fetch ?? fetch;
	const model = options.model || DEFAULT_OPENAI_GRADING_MODEL;
	const timeoutMs = options.timeoutMs ?? COMMENT_SUGGESTION_TIMEOUT_MS;

	return {
		async suggest(context, signal) {
			const combined = callSignal(timeoutMs, signal);
			const schema = commentJsonSchema();
			let res: Response;
			try {
				res = await doFetch(`${OPENAI_API_BASE}/responses`, {
					method: "POST",
					headers: {
						Authorization: `Bearer ${options.apiKey}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						model,
						store: false,
						max_output_tokens: COMMENT_SUGGESTION_MAX_OUTPUT_TOKENS,
						input: buildMessages(context),
						text: {
							format: {
								type: "json_schema",
								name: schema.name,
								strict: schema.strict,
								schema: schema.schema,
							},
						},
					}),
					signal: combined,
				});
			} catch (error) {
				if (isAbortLike(error, combined)) {
					throw new CommentSuggestionError(
						COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
						"openai comment suggestion timed out",
					);
				}
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					"openai comment suggestion network error",
				);
			}

			if (!res.ok) {
				// Bỏ body: không đọc hay log nội dung lỗi upstream.
				await res.body?.cancel().catch(() => {});
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					`openai /responses http ${res.status}`,
				);
			}

			let data: unknown;
			try {
				data = await res.json();
			} catch (error) {
				if (isAbortLike(error, combined)) {
					throw new CommentSuggestionError(
						COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
						"openai comment suggestion timed out",
					);
				}
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					"openai /responses returned invalid JSON",
				);
			}

			const status = (data as { status?: unknown })?.status;
			if (status === "failed" || status === "cancelled") {
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					`openai response status ${String(status)}`,
				);
			}

			const outputText = responseOutputText(data);
			if (!outputText) {
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					"openai /responses returned empty output",
				);
			}

			let comment = "";
			try {
				const parsed = JSON.parse(outputText) as { comment?: unknown };
				if (typeof parsed.comment === "string") {
					comment = parsed.comment;
				}
			} catch {
				// Fallback an toàn nếu model trả plain text thay vì JSON bọc.
				comment = outputText;
			}

			if (comment.trim().length === 0) {
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					"openai comment suggestion returned blank text",
				);
			}

			const responseModel =
				typeof (data as { model?: unknown })?.model === "string" &&
				((data as { model?: string }).model ?? "").trim().length > 0
					? (data as { model: string }).model.trim()
					: model;

			return {
				comment,
				model: responseModel,
			};
		},
	};
}
