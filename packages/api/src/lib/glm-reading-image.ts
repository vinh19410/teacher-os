import { collapseWhitespace, htmlToPlainText } from "../rich-text";
import {
	executeGlmImageGeneration,
	type GlmVocabImageOptions,
	type GlmVocabImageResult,
} from "./glm-vocab-image";

export const GLM_READING_IMAGE_DEFAULT_SIZE = "1728x960";
export const GLM_READING_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export interface ReadingIllustrationPromptInput {
	title: string;
	passage?: string | null;
	level?: string | null;
	customPrompt?: string | null;
}

const TITLE_LESSON_PREFIX_RE = /^(?:Buổi|Day|Lesson|Unit)\s+\d+\s*[—–:-]\s*/i;

function stripControlChars(input: string): string {
	let out = "";
	for (let i = 0; i < input.length; i += 1) {
		const code = input.charCodeAt(i);
		out += code < 0x20 || code === 0x7f ? " " : input.charAt(i);
	}
	return out;
}

function cleanText(raw: string | null | undefined, maxChars: number): string {
	if (!raw) return "";
	const stripped = stripControlChars(raw).replace(/\s+/g, " ").trim();
	if (stripped.length <= maxChars) return stripped;
	return `${stripped.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/**
 * Gỡ tiền tố đánh số buổi học (`Buổi 1 — ...`, `Day 3: ...`) để prompt tạo ảnh
 * tập trung vào chủ đề thực sự của bài đọc.
 */
export function stripReadingTitlePrefix(raw: string): string {
	const cleaned = cleanText(raw, 200);
	return cleaned.replace(TITLE_LESSON_PREFIX_RE, "").trim() || cleaned;
}

/**
 * Xây dựng prompt tạo ảnh minh hoạ tỉ lệ 16:9 cho bài Reading Self Study:
 * - Khi có `customPrompt`, ưu tiên mô tả cảnh của admin kết hợp khung editorial 16:9.
 * - Khi không có `customPrompt`, trích xuất tiêu đề + đoạn đọc plain-text để tạo ảnh sát nội dung.
 * - Luôn kèm quy tắc cấm tuyệt đối chữ, số, watermark và logo.
 */
export function buildReadingIllustrationPrompt(
	input: ReadingIllustrationPromptInput,
): string {
	const cleanTitle =
		cleanText(stripReadingTitlePrefix(input.title), 160) ||
		"English reading passage";
	const cleanCustom = cleanText(input.customPrompt, 600);
	const cleanLevel = cleanText(input.level, 40);
	const passagePlain = input.passage
		? cleanText(collapseWhitespace(htmlToPlainText(input.passage)), 550)
		: "";

	const lines = [
		"Create a clean 16:9 widescreen editorial magazine illustration for an English reading lesson.",
		cleanCustom
			? `Visual scene requested by editorial curator: "${cleanCustom}". Topic context: "${cleanTitle}".`
			: `Article topic: "${cleanTitle}".`,
		!cleanCustom && cleanLevel ? `Target learner level: ${cleanLevel}.` : "",
		!cleanCustom && passagePlain
			? `Key scene context from the passage: "${passagePlain}".`
			: "",
		"Visual style: modern editorial illustration with rich warm natural lighting, cohesive focal composition, crisp foreground and background depth, calm educational textbook aesthetic, balanced 16:9 horizontal framing.",
		"Strict negative rules: NO text, NO letters, NO words, NO numbers, NO signs, NO captions, NO speech bubbles, NO watermarks, NO logos, NO signatures.",
	];

	return lines.filter((line) => line.length > 0).join(" ");
}

/**
 * Prompt tiếng Anh tối giản, an toàn cho auto prompt khi GLM 1301 chặn từ khoá nhạy cảm trong passage.
 * KHÔNG dùng cho `customPrompt` của admin (admin cần nhận 422 để tự sửa mô tả).
 */
export function buildSafeFallbackReadingPrompt(
	input: ReadingIllustrationPromptInput,
): string {
	const cleanTitle =
		cleanText(stripReadingTitlePrefix(input.title), 140) ||
		"everyday learning topic";
	return `Create a calm, bright 16:9 widescreen modern editorial textbook illustration depicting an everyday scene related to "${cleanTitle}", warm natural lighting, clean composition, strictly NO text, NO letters, NO numbers, NO logos, and NO watermarks.`;
}

/**
 * Gọi GLM Image API tỉ lệ 16:9 (`1728x960` mặc định, độc lập với size vuông của vocab).
 * Nếu admin tự nhập `customPrompt`, tắt fallback 1301 để trả lỗi 422 rõ ràng thay vì tự ý bỏ mô tả của admin.
 */
export async function generateGlmReadingIllustration(
	input: ReadingIllustrationPromptInput,
	options: GlmVocabImageOptions,
): Promise<GlmVocabImageResult> {
	const hasCustomPrompt = cleanText(input.customPrompt, 600).length > 0;
	const primaryPrompt = buildReadingIllustrationPrompt(input);
	const maxBytes = options.maxBytes ?? GLM_READING_IMAGE_MAX_BYTES;
	const effectiveOptions: GlmVocabImageOptions = hasCustomPrompt
		? { ...options, maxBytes, enableContentBlockFallback: false }
		: { ...options, maxBytes };

	return executeGlmImageGeneration({
		primaryPrompt,
		fallbackPrompt: hasCustomPrompt
			? undefined
			: buildSafeFallbackReadingPrompt(input),
		options: effectiveOptions,
		defaultSize: GLM_READING_IMAGE_DEFAULT_SIZE,
	});
}
