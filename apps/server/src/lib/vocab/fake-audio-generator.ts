import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	normalizeVieneuVoiceSlug,
	sanitizeVocabSpeechText,
	VieneuVocabAudioError,
	type VocabAudioSpeechInput,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import type {
	GeneratedVocabAudio,
	VocabAudioGenerator,
} from "./audio-generator";

function fnv1aHex(seed: string): string {
	let hash = 2166136261;
	for (let i = 0; i < seed.length; i += 1) {
		hash ^= seed.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Sinh MP3 offline tất định: header ID3v2.3 hợp lệ (10 byte) + frame `TIT2`
 * chứa hash ngắn từ `seedText` & `variant` (bytes đổi khi regenerate), nối liền
 * 10 frame MPEG-1 Layer 3 128kbps 44.1kHz (417 bytes/frame) để vượt qua
 * `matchesId3v2` và đạt `readyState >= 1` trên Chromium decoder.
 */
export function buildDeterministicTestMp3(
	seedText: string,
	variant = 0,
): Uint8Array {
	const hashText = fnv1aHex(`${seedText}:${variant}`).slice(0, 7);
	// ID3v2.3 header (10B) + TIT2 frame header (10B) + encoding byte (1B) + 7 ASCII bytes = 28B total
	const id3Header = new Uint8Array([
		0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x12,
	]);
	const tit2Header = new Uint8Array([
		0x54, 0x49, 0x54, 0x32, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00,
	]);
	const payload = new Uint8Array(8);
	payload[0] = 0x00; // ISO-8859-1 encoding
	for (let i = 0; i < 7; i += 1) {
		payload[1 + i] = hashText.charCodeAt(i);
	}

	const frameSize = 417;
	const frameCount = 10;
	const out = new Uint8Array(
		id3Header.byteLength +
			tit2Header.byteLength +
			payload.byteLength +
			frameSize * frameCount,
	);
	let offset = 0;
	out.set(id3Header, offset);
	offset += id3Header.byteLength;
	out.set(tit2Header, offset);
	offset += tit2Header.byteLength;
	out.set(payload, offset);
	offset += payload.byteLength;

	for (let f = 0; f < frameCount; f += 1) {
		out[offset] = 0xff;
		out[offset + 1] = 0xfb;
		out[offset + 2] = 0x90;
		out[offset + 3] = 0x00;
		offset += frameSize;
	}
	return out;
}

function throwFakeVieneuMarkerError(word: string): void {
	const marker = word.toLowerCase();
	if (marker.includes("__vieneu_quota__")) {
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
			"fake quota exceeded",
			429,
			undefined,
			{ tokensRemaining: 0 },
		);
	}
	if (marker.includes("__vieneu_rate_limit__")) {
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
			"fake rate limited",
			429,
			5_000,
		);
	}
	if (marker.includes("__vieneu_timeout__")) {
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT,
			"fake timeout",
		);
	}
	if (marker.includes("__vieneu_fail__")) {
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
			"fake vieneu failure",
			502,
		);
	}
}

/**
 * Fake generator offline cho E2E & unit test VieNeu Cloud TTS.
 * Marker lỗi deterministic trong `input.word`:
 * - `__vieneu_fail__` -> AUDIO_GEN_FAILED
 * - `__vieneu_rate_limit__` -> AUDIO_GEN_RATE_LIMITED (retryAfterMs: 5_000)
 * - `__vieneu_quota__` -> AUDIO_GEN_QUOTA_EXCEEDED
 * - `__vieneu_timeout__` -> AUDIO_GEN_TIMEOUT
 */
export function createFakeVocabAudioGenerator(opts?: {
	voice?: string;
}): VocabAudioGenerator & { calls: VocabAudioSpeechInput[] } {
	const voiceSlug = normalizeVieneuVoiceSlug(opts?.voice);
	const calls: VocabAudioSpeechInput[] = [];
	return {
		voiceSlug,
		calls,
		async generate(input, signal): Promise<GeneratedVocabAudio> {
			if (signal?.aborted) {
				throw signal.reason ?? new Error("aborted");
			}
			calls.push(input);
			throwFakeVieneuMarkerError(input.word);

			const spokenText = sanitizeVocabSpeechText(input.word);
			if (!spokenText) {
				throw new VieneuVocabAudioError(
					VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
					"Word has no speakable text",
				);
			}

			return {
				bytes: buildDeterministicTestMp3(input.word, calls.length),
				contentType: "audio/mpeg",
				spokenText,
				voiceSlug,
				telemetry: {
					tokensCharged: 60,
					tokensRemaining: 300_000,
					jobId: "fake-job",
					requestId: "fake-req",
				},
			};
		},
	};
}
