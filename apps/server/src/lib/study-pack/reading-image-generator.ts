import {
	GLM_READING_IMAGE_DEFAULT_SIZE,
	generateGlmReadingIllustration,
	type ReadingIllustrationPromptInput,
} from "@teacher-os/api/lib/glm-reading-image";
import {
	parseGlmImageQuality,
	parseGlmWatermarkEnv,
} from "@teacher-os/api/lib/glm-vocab-image";
import type { VocabImageMime } from "@teacher-os/api/lib/vocab-media";
import {
	generateWorkersAiReadingIllustration,
	resolveActiveImageProvider,
	type WorkersAiImageBinding,
} from "@teacher-os/api/lib/workers-ai-image";

export interface GeneratedReadingIllustration {
	bytes: Uint8Array;
	contentType: VocabImageMime;
	prompt: string;
}

export interface ReadingIllustrationGenerator {
	generate(
		input: ReadingIllustrationPromptInput,
		signal?: AbortSignal,
	): Promise<GeneratedReadingIllustration>;
}

export interface GlmReadingImageEnv {
	GLM_API_KEY?: string;
	GLM_IMAGE_API_BASE_URL?: string;
	GLM_IMAGE_MODEL?: string;
	GLM_READING_IMAGE_SIZE?: string;
	GLM_IMAGE_QUALITY?: string;
	GLM_IMAGE_WATERMARK_ENABLED?: string;
}

export interface ReadingImageEnv extends GlmReadingImageEnv {
	AI?: WorkersAiImageBinding;
	IMAGE_GEN_PROVIDER?: string;
	WORKERS_AI_IMAGE_MODEL?: string;
	WORKERS_AI_READING_IMAGE_SIZE?: string;
}

/**
 * Gate tạo ảnh minh họa bài đọc Self Study qua GLM Image API (tỉ lệ 16:9 `1728x960`).
 * Chỉ bật khi có `GLM_API_KEY` và cố ý không đọc `GLM_IMAGE_SIZE` (1280x1280 của vocab).
 */
export function createGlmReadingIllustrationGenerator(
	env: GlmReadingImageEnv,
): ReadingIllustrationGenerator | undefined {
	const apiKey = env.GLM_API_KEY?.trim() ?? "";
	if (!apiKey) return undefined;

	const baseUrl = env.GLM_IMAGE_API_BASE_URL?.trim() || undefined;
	const model = env.GLM_IMAGE_MODEL?.trim() || undefined;
	const size =
		env.GLM_READING_IMAGE_SIZE?.trim() || GLM_READING_IMAGE_DEFAULT_SIZE;
	const quality = env.GLM_IMAGE_QUALITY?.trim()
		? parseGlmImageQuality(env.GLM_IMAGE_QUALITY)
		: undefined;
	const watermarkEnabled = parseGlmWatermarkEnv(
		env.GLM_IMAGE_WATERMARK_ENABLED,
	);

	return {
		generate(input, signal) {
			return generateGlmReadingIllustration(input, {
				apiKey,
				baseUrl,
				model,
				size,
				quality,
				watermarkEnabled,
				signal,
			});
		},
	};
}

/**
 * Factory thống nhất cho tạo ảnh minh họa Reading Self Study Plan:
 * mặc định ưu tiên Cloudflare Workers AI (`env.AI`, 1024x576 tỷ lệ 16:9),
 * giữ fallback GLM khi cấu hình `IMAGE_GEN_PROVIDER=glm` hoặc thiếu `env.AI`.
 */
export function createReadingIllustrationGenerator(
	env: ReadingImageEnv,
): ReadingIllustrationGenerator | undefined {
	const selected = resolveActiveImageProvider({
		providerRaw: env.IMAGE_GEN_PROVIDER,
		hasAiBinding: Boolean(env.AI),
		hasGlmKey: Boolean(env.GLM_API_KEY?.trim()),
	});

	if (selected === "workers-ai" && env.AI) {
		const ai = env.AI;
		const model = env.WORKERS_AI_IMAGE_MODEL?.trim() || undefined;
		const size = env.WORKERS_AI_READING_IMAGE_SIZE?.trim() || undefined;
		return {
			generate(input, signal) {
				return generateWorkersAiReadingIllustration({
					ai,
					input,
					model,
					size,
					signal,
				});
			},
		};
	}

	if (selected === "glm") {
		return createGlmReadingIllustrationGenerator(env);
	}

	return undefined;
}
