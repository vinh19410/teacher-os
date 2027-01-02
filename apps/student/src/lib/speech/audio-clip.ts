/** Tần số lấy mẫu mà Whisper nhận. */
export const SPEECH_SAMPLE_RATE = 16_000;

const FRAME_SAMPLES = SPEECH_SAMPLE_RATE * 0.03;
/** Biên độ hiệu dụng của một khung được coi là có tiếng. */
const VOICED_RMS = 0.006;
/** Cần khoảng 0,25 giây có tiếng; ngắn hơn thì chỉ là tiếng chạm hay tiếng thở. */
const MIN_VOICED_FRAMES = 8;
/** Nói rất nhanh cũng chỉ khoảng 5 từ mỗi giây. */
const MAX_WORDS_PER_SECOND = 6;

/** Giải mã bản ghi thành một kênh 16 kHz. */
export async function decodeClip(clip: Blob): Promise<Float32Array> {
	const context = new OfflineAudioContext(1, 1, SPEECH_SAMPLE_RATE);
	const audio = await context.decodeAudioData(await clip.arrayBuffer());
	const mono = new Float32Array(audio.length);
	for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
		const samples = audio.getChannelData(channel);
		for (let i = 0; i < mono.length; i += 1) {
			mono[i] = (mono[i] ?? 0) + (samples[i] ?? 0) / audio.numberOfChannels;
		}
	}
	return mono;
}

/** Whisper bịa ra chữ khi nghe khoảng lặng, nên phải chặn từ trước. */
export function hasSpeech(samples: Float32Array): boolean {
	let voiced = 0;
	for (
		let start = 0;
		start + FRAME_SAMPLES <= samples.length;
		start += FRAME_SAMPLES
	) {
		let sum = 0;
		for (let i = start; i < start + FRAME_SAMPLES; i += 1) {
			sum += (samples[i] ?? 0) ** 2;
		}
		if (Math.sqrt(sum / FRAME_SAMPLES) >= VOICED_RMS) voiced += 1;
		if (voiced >= MIN_VOICED_FRAMES) return true;
	}
	return false;
}

/**
 * Bỏ chú thích như `[BLANK_AUDIO]`, `(music)`. Trả chuỗi rỗng khi số từ nhiều
 * hơn mức nói kịp trong thời lượng đó: mô hình đang lặp, không phải lời thật.
 */
export function cleanTranscript(text: string, seconds: number): string {
	const spoken = text
		.replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const words = spoken.split(" ").filter((word) => /[\p{L}\p{N}]/u.test(word));
	return words.length === 0 || words.length > 3 + seconds * MAX_WORDS_PER_SECOND
		? ""
		: spoken;
}
