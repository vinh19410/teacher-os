export interface SpeechVoiceLike {
	name: string;
	lang: string;
	voiceURI?: string;
	default?: boolean;
	localService?: boolean;
}

const NOVELTY_VOICE_WORD_RE =
	/(?:^|[^a-z])(?:albert|bad\s*news|bahh|bells|boing|bubbles|cellos|deranged|good\s*news|hysterical|jester|junior|pipe\s*organ|organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|kathy|fred|bruce|agnes|vicki)(?:[^a-z]|$)/;

const LOW_QUALITY_ENGINE_RE = /espeak|mbrola/;

const TIER1_VOICE_RE =
	/(?:^|[^a-z])(?:natural|neural|enhanced|premium|online|siri|google\s+us\s+english|google\s+uk\s+english|samantha|ava|allison|daniel|karen|moira|tessa|aria|jenny|guy)(?:[^a-z]|$)/;

const TIER1_HIGH_FIDELITY_BOOST_RE =
	/(?:^|[^a-z])(?:natural|neural|enhanced|premium|siri|google\s+us\s+english|google\s+uk\s+english)(?:[^a-z]|$)/;

const TIER3_PREFERRED_RE =
	/(?:^|[^a-z])(?:alex|microsoft\s+zira|microsoft\s+mark)(?:[^a-z]|$)/;

const TIER3_LEGACY_MICROSOFT_RE = /(?:^|[^a-z])microsoft\s+david(?:[^a-z]|$)/;

const warmedSynths = new WeakSet<SpeechSynthesis>();

function normalizeVoiceText(raw: string): string {
	return raw
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.trim()
		.toLowerCase();
}

function normalizeLangTag(raw: string): string {
	return raw.trim().replaceAll("_", "-").toLowerCase();
}

/**
 * Lọc các giọng novelty/hài/khàn/robot (như MacInTalk Albert, Bad News, Eddy, Flo,
 * eSpeak, MBROLA...) thường bị hệ điều hành desktop chọn làm giọng fallback gây rè.
 */
export function isNoveltyOrLowQualityVoice(
	voice: Pick<SpeechVoiceLike, "name" | "voiceURI">,
): boolean {
	const normalized = normalizeVoiceText(
		`${voice.name ?? ""} ${voice.voiceURI ?? ""}`,
	);
	if (!normalized) return false;
	return (
		NOVELTY_VOICE_WORD_RE.test(normalized) ||
		LOW_QUALITY_ENGINE_RE.test(normalized)
	);
}

/**
 * Chọn giọng Web Speech tốt nhất cho ngôn ngữ đích theo hệ thống chấm điểm nhiều tầng:
 * - Ưu tiên exact BCP-47 (vd `en-US`) hơn base lang (`en-*`).
 * - Tầng 1: Natural / Neural / Enhanced / Premium / Siri / Google / các giọng macOS & Windows rõ tiếng.
 * - Tầng 2: Giọng `default: true` khớp ngôn ngữ và không thuộc denylist.
 * - Tầng 3: Giọng sạch khác (ưu tiên Alex, Microsoft Zira/Mark trước Microsoft David).
 * - Trả `null` nếu không có giọng sạch nào khớp (để OS dùng giọng mặc định an toàn).
 */
export function selectBestSpeechVoice<T extends SpeechVoiceLike>(
	voices: readonly T[],
	targetLang: string,
): T | null {
	if (!voices || voices.length === 0) return null;

	const normalizedTarget = normalizeLangTag(targetLang) || "en-us";
	const targetBase = normalizedTarget.split("-")[0] || "en";

	let bestVoice: T | null = null;
	let bestScore = -1;

	for (const voice of voices) {
		const vLang = normalizeLangTag(voice.lang ?? "");
		if (!vLang) continue;

		const isExact = vLang === normalizedTarget;
		const isBaseMatch =
			isExact || vLang === targetBase || vLang.startsWith(`${targetBase}-`);
		if (!isBaseMatch) continue;
		if (isNoveltyOrLowQualityVoice(voice)) continue;

		const label = normalizeVoiceText(
			`${voice.name ?? ""} ${voice.voiceURI ?? ""}`,
		);

		let score = isExact ? 50 : 0;
		if (TIER1_VOICE_RE.test(label)) {
			score += 300;
			if (TIER1_HIGH_FIDELITY_BOOST_RE.test(label)) {
				score += 20;
			}
			if (voice.default === true) {
				score += 10;
			}
		} else if (voice.default === true) {
			score += 200;
		} else if (TIER3_PREFERRED_RE.test(label)) {
			score += 120;
		} else if (TIER3_LEGACY_MICROSOFT_RE.test(label)) {
			score += 100;
		} else {
			score += 110;
		}

		if (score > bestScore) {
			bestScore = score;
			bestVoice = voice;
		}
	}

	return bestVoice;
}

/**
 * Kích hoạt trình duyệt nạp sẵn danh sách giọng SpeechSynthesis (trên Chrome/macOS
 * lần đầu gọi `getVoices()` thường trả rỗng cho tới khi `voiceschanged` bắn).
 */
export function warmSpeechVoices(): void {
	if (
		typeof window === "undefined" ||
		typeof window.speechSynthesis === "undefined"
	) {
		return;
	}
	const synth = window.speechSynthesis;
	if (!synth || warmedSynths.has(synth)) return;
	warmedSynths.add(synth);

	try {
		if (typeof synth.getVoices === "function") {
			synth.getVoices();
		}
		synth.addEventListener?.(
			"voiceschanged",
			() => {
				try {
					synth.getVoices?.();
				} catch {
					// Bỏ qua lỗi khi đóng tab/WebView
				}
			},
			{ once: true },
		);
	} catch {
		// Bỏ qua trên môi trường thiếu SpeechSynthesis đầy đủ
	}
}
