const LANG_TAG_MAP: Readonly<Record<string, string>> = {
	en: "en-US",
	vi: "vi-VN",
	ja: "ja-JP",
	ko: "ko-KR",
	zh: "zh-CN",
	fr: "fr-FR",
	de: "de-DE",
	es: "es-ES",
};

export function isSpeechSynthesisSupported(): boolean {
	return (
		typeof window !== "undefined" &&
		typeof window.speechSynthesis !== "undefined" &&
		typeof window.SpeechSynthesisUtterance === "function"
	);
}

export function resolveSpeechLang(deckLang?: string | null): string {
	const cleaned = deckLang?.trim();
	if (!cleaned) return "en-US";
	const lower = cleaned.toLowerCase();
	if (Object.hasOwn(LANG_TAG_MAP, lower)) {
		return LANG_TAG_MAP[lower] ?? "en-US";
	}
	return cleaned;
}

export function cancelVocabSpeech(): void {
	if (!isSpeechSynthesisSupported()) return;
	try {
		window.speechSynthesis.cancel();
	} catch {
		// Bỏ qua lỗi từ WebView/headless SpeechSynthesis
	}
}

export function speakVocabWord(opts: {
	text: string;
	lang?: string | null;
	rate?: number;
	onEnd?: () => void;
	onError?: () => void;
}): () => void {
	const trimmed = opts.text.trim();
	if (!trimmed || !isSpeechSynthesisSupported()) {
		opts.onError?.();
		return () => undefined;
	}

	const synth = window.speechSynthesis;
	const UtteranceCtor = window.SpeechSynthesisUtterance;
	const targetLang = resolveSpeechLang(opts.lang);

	try {
		synth.cancel();
		const utterance = new UtteranceCtor(trimmed);
		utterance.lang = targetLang;
		utterance.rate = opts.rate ?? 1;

		if (typeof synth.getVoices === "function") {
			const voices = synth.getVoices();
			const baseLang = targetLang.split("-")[0]?.toLowerCase() ?? "en";
			const exact = voices.find(
				(v) => v.lang.toLowerCase() === targetLang.toLowerCase(),
			);
			const partial = voices.find((v) =>
				v.lang.toLowerCase().startsWith(`${baseLang}-`),
			);
			const matched = exact ?? partial;
			if (matched) {
				utterance.voice = matched;
			}
		}

		let cancelled = false;
		utterance.onend = () => {
			if (!cancelled) opts.onEnd?.();
		};
		utterance.onerror = () => {
			if (!cancelled) opts.onError?.();
		};
		synth.speak(utterance);

		return () => {
			cancelled = true;
			cancelVocabSpeech();
		};
	} catch {
		opts.onError?.();
		return () => undefined;
	}
}
