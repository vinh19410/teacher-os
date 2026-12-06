import {
	generateGlmVocabImage,
	parseGlmImageQuality,
	parseGlmWatermarkEnv,
	type VocabImagePromptInput,
} from "@teacher-os/api/lib/glm-vocab-image";
import type { VocabImageMime } from "@teacher-os/api/lib/vocab-media";

export interface GeneratedVocabImage {
	bytes: Uint8Array;
	contentType: VocabImageMime;
	prompt: string;
}

export interface VocabImageGenerator {
	generate(
		input: VocabImagePromptInput,
		signal?: AbortSignal,
	): Promise<GeneratedVocabImage>;
}

export interface GlmVocabImageEnv {
	GLM_API_KEY?: string;
	GLM_IMAGE_API_BASE_URL?: string;
	GLM_IMAGE_MODEL?: string;
	GLM_IMAGE_SIZE?: string;
	GLM_IMAGE_QUALITY?: string;
	GLM_IMAGE_WATERMARK_ENABLED?: string;
}

/**
 * Gate tạo ảnh minh họa từ vựng qua GLM Image API (#1171):
 * chỉ bật khi có `GLM_API_KEY`; rỗng → undefined → route trả 503 VOCAB_IMAGE_GEN_DISABLED.
 */
export function createGlmVocabImageGenerator(
	env: GlmVocabImageEnv,
): VocabImageGenerator | undefined {
	const apiKey = env.GLM_API_KEY?.trim() ?? "";
	if (!apiKey) return undefined;

	const baseUrl = env.GLM_IMAGE_API_BASE_URL?.trim() || undefined;
	const model = env.GLM_IMAGE_MODEL?.trim() || undefined;
	const size = env.GLM_IMAGE_SIZE?.trim() || undefined;
	const quality = env.GLM_IMAGE_QUALITY?.trim()
		? parseGlmImageQuality(env.GLM_IMAGE_QUALITY)
		: undefined;
	const watermarkEnabled = parseGlmWatermarkEnv(
		env.GLM_IMAGE_WATERMARK_ENABLED,
	);

	return {
		generate(input, signal) {
			return generateGlmVocabImage(input, {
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
