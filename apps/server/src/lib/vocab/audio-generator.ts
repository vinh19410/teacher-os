import {
	generateVieneuVocabAudio,
	normalizeVieneuVoiceSlug,
	type VieneuVocabAudioTelemetry,
	type VocabAudioSpeechInput,
} from "@teacher-os/api/lib/vieneu-vocab-audio";

export interface GeneratedVocabAudio {
	bytes: Uint8Array;
	contentType: "audio/mpeg";
	spokenText: string;
	voiceSlug: string;
	telemetry: VieneuVocabAudioTelemetry;
}

export interface VocabAudioGenerator {
	readonly voiceSlug: string;
	generate(
		input: VocabAudioSpeechInput,
		signal?: AbortSignal,
	): Promise<GeneratedVocabAudio>;
}

export interface VieneuVocabAudioEnv {
	VIENEU_API_KEY?: string;
	VIENEU_API_BASE_URL?: string;
	VIENEU_TTS_MODEL?: string;
	VIENEU_TTS_VOICE?: string;
}

export function resolveVieneuVoiceSlug(
	env: Pick<VieneuVocabAudioEnv, "VIENEU_TTS_VOICE">,
): string {
	return normalizeVieneuVoiceSlug(env.VIENEU_TTS_VOICE);
}

/**
 * Factory tạo giọng đọc từ vựng qua VieNeu Cloud TTS (Phương án 1, giọng mặc định `michael`).
 * Rỗng `VIENEU_API_KEY` → undefined → route trả 503 VOCAB_AUDIO_GEN_DISABLED, auto-audio bỏ qua êm.
 */
export function createVieneuVocabAudioGenerator(
	env: VieneuVocabAudioEnv,
): VocabAudioGenerator | undefined {
	const apiKey = env.VIENEU_API_KEY?.trim() ?? "";
	if (!apiKey) return undefined;

	const baseUrl = env.VIENEU_API_BASE_URL?.trim() || undefined;
	const model = env.VIENEU_TTS_MODEL?.trim() || undefined;
	const voice = env.VIENEU_TTS_VOICE?.trim() || undefined;
	const voiceSlug = resolveVieneuVoiceSlug(env);

	return {
		voiceSlug,
		async generate(input, signal) {
			const res = await generateVieneuVocabAudio(input, {
				apiKey,
				baseUrl,
				model,
				voice,
				signal,
			});
			return {
				...res,
				voiceSlug,
			};
		},
	};
}
