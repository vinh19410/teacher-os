import { sanitizeVocabSpeechText } from "@teacher-os/api/lib/vieneu-vocab-audio";
import {
	selectBestSpeechVoice,
	warmSpeechVoices,
} from "@teacher-os/ui/lib/speech-voice";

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

// Giữ tham chiếu utterance đang phát ở module scope tránh bị GC thu hồi sớm
// trên Chrome Desktop khiến callback `onend` bị mất.
let activeUtterance: SpeechSynthesisUtterance | null = null;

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
	activeUtterance = null;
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
	const spoken = sanitizeVocabSpeechText(opts.text);
	if (!spoken || !isSpeechSynthesisSupported()) {
		opts.onError?.();
		return () => undefined;
	}

	const synth = window.speechSynthesis;
	const UtteranceCtor = window.SpeechSynthesisUtterance;
	const targetLang = resolveSpeechLang(opts.lang);
	warmSpeechVoices();

	try {
		synth.cancel();
		const utterance = new UtteranceCtor(spoken);
		utterance.lang = targetLang;
		utterance.rate = opts.rate ?? 1;

		if (typeof synth.getVoices === "function") {
			const matched = selectBestSpeechVoice(synth.getVoices(), targetLang);
			if (matched) {
				utterance.voice = matched;
			}
		}

		activeUtterance = utterance;
		let cancelled = false;
		utterance.onend = () => {
			if (activeUtterance === utterance) {
				activeUtterance = null;
			}
			if (!cancelled) opts.onEnd?.();
		};
		utterance.onerror = () => {
			if (activeUtterance === utterance) {
				activeUtterance = null;
			}
			if (!cancelled) opts.onError?.();
		};
		synth.speak(utterance);

		return () => {
			cancelled = true;
			if (activeUtterance === utterance) {
				activeUtterance = null;
			}
			cancelVocabSpeech();
		};
	} catch {
		activeUtterance = null;
		opts.onError?.();
		return () => undefined;
	}
}
