import { COMMENT_SUGGESTION_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	type CommentSuggester,
	type CommentSuggesterOutput,
	type CommentSuggestionContext,
	CommentSuggestionError,
} from "./suggester";

export interface FakeCommentSuggesterOptions {
	model?: string;
	/** Giả lập lỗi timeout / failed để kiểm thử đường lỗi offline. */
	failWith?: "timeout" | "failed";
	/** Ép nội dung trả về (vd chuỗi vượt 2000/5000 ký tự để test truncation). */
	overrideComment?: string;
	/** Độ trễ giả lập (ms) để kiểm thử abort/timeout. */
	delayMs?: number;
	/** Hook ghi lại context đã gửi vào suggester (kiểm tra 0 PII / khớp snapshot). */
	onSuggest?: (context: CommentSuggestionContext) => void;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(
				new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
					"fake suggester aborted",
				),
			);
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(
				new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
					"fake suggester aborted",
				),
			);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function buildDeterministicComment(ctx: CommentSuggestionContext): string {
	const tonePrefix =
		ctx.tone === "detailed"
			? "Nhận xét chi tiết:"
			: ctx.tone === "encouraging"
				? "Nhận xét khích lệ:"
				: "Nhận xét ngắn gọn:";

	if (ctx.kind === "placement") {
		const scoreBits: string[] = [
			`trắc nghiệm đạt ${ctx.objective.averagePct}%`,
		];
		if (ctx.writing.overallBand !== null) {
			scoreBits.push(`Writing Band ${ctx.writing.overallBand}`);
		}
		if (ctx.speaking.included && ctx.speaking.overallBand !== null) {
			scoreBits.push(`Speaking Band ${ctx.speaking.overallBand}`);
		}
		const courseBit = ctx.computedSummary.recommendedCourse
			? ` Phù hợp lộ trình ${ctx.computedSummary.recommendedCourse}.`
			: "";
		const viBody = `${tonePrefix} Học viên đạt mức dự kiến ${ctx.computedSummary.cefr} (${scoreBits.join(", ")}). Cần tiếp tục củng cố độ chính xác ngữ pháp và vốn từ học thuật.${courseBit}`;
		if (ctx.language === "bilingual") {
			return `${viBody}\n\nEnglish summary: Estimated level ${ctx.computedSummary.cefr} (${scoreBits.join(", ")}). Keep strengthening grammatical accuracy and vocabulary range.`;
		}
		return viBody;
	}

	const scaleTag =
		ctx.gradingScale === "communication_100"
			? "thang Giao tiếp 100"
			: "thang IELTS";
	const overallPart = ctx.overallFormatted
		? ` Điểm tổng hiện tại: ${ctx.overallFormatted}.`
		: "";
	const skillLabel = ctx.skill === "writing" ? "Writing" : "Speaking";
	const transcriptNote =
		ctx.skill === "speaking" && ctx.speakingTranscriptExcerpt
			? ` Dựa trên transcript bài nói${ctx.speakingGrammarIssues?.length ? ` (${ctx.speakingGrammarIssues.length} điểm ngữ pháp)` : ""}${ctx.speakingIdeaSuggestions?.length ? ` và ${ctx.speakingIdeaSuggestions.length} hướng mở rộng ý` : ""},`
			: "";
	const viBody = `${tonePrefix} Bài ${skillLabel} (${scaleTag}) thể hiện ý tưởng rõ ràng.${overallPart}${transcriptNote} Học viên nên rà lại độ chính xác ngữ pháp và mở rộng diễn đạt tự nhiên hơn.`;
	if (ctx.language === "bilingual") {
		return `${viBody}\n\nEnglish summary: Clear ideas in ${skillLabel} (${ctx.gradingScale}). Focus on accuracy and more natural phrasing.`;
	}
	return viBody;
}

/**
 * Fake offline 100% cho unit/route/E2E tests — không bao giờ gọi mạng.
 */
export function createFakeCommentSuggester(
	options: FakeCommentSuggesterOptions = {},
): CommentSuggester {
	const model = options.model ?? "fake-comment-suggester-v1";
	return {
		async suggest(
			context: CommentSuggestionContext,
			signal?: AbortSignal,
		): Promise<CommentSuggesterOutput> {
			options.onSuggest?.(context);
			if (options.delayMs && options.delayMs > 0) {
				await sleepWithAbort(options.delayMs, signal);
			}
			if (options.failWith === "timeout") {
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
					"simulated timeout",
				);
			}
			if (options.failWith === "failed") {
				throw new CommentSuggestionError(
					COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					"simulated upstream failure",
				);
			}
			const comment =
				options.overrideComment !== undefined
					? options.overrideComment
					: buildDeterministicComment(context);
			return { comment, model };
		},
	};
}
