// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	cancelVocabSpeech,
	isSpeechSynthesisSupported,
	resolveSpeechLang,
	speakVocabWord,
} from "./vocab-speech";

describe("vocab-speech helper (#1149)", () => {
	const originalSpeech = window.speechSynthesis;
	const originalUtterance = window.SpeechSynthesisUtterance;

	afterEach(() => {
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: originalSpeech,
		});
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: originalUtterance,
		});
		vi.restoreAllMocks();
	});

	it("maps short language codes to BCP-47 speech tags", () => {
		expect(resolveSpeechLang("en")).toBe("en-US");
		expect(resolveSpeechLang("vi")).toBe("vi-VN");
		expect(resolveSpeechLang("en-GB")).toBe("en-GB");
		expect(resolveSpeechLang(null)).toBe("en-US");
	});

	it("reports unsupported when speechSynthesis is absent without throwing", () => {
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: undefined,
		});
		expect(isSpeechSynthesisSupported()).toBe(false);
		expect(() => cancelVocabSpeech()).not.toThrow();
		const onError = vi.fn();
		speakVocabWord({ text: "hello", onError });
		expect(onError).toHaveBeenCalledTimes(1);
	});

	it("speaks with matched voice and rate, and cancels cleanly", () => {
		const speak = vi.fn();
		const cancel = vi.fn();
		const voices = [{ lang: "en-US", name: "US English" }];
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				speak,
				cancel,
				getVoices: () => voices,
			},
		});

		class FakeUtterance {
			text: string;
			lang = "";
			rate = 1;
			voice: unknown = null;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(text: string) {
				this.text = text;
			}
		}
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: FakeUtterance,
		});

		expect(isSpeechSynthesisSupported()).toBe(true);
		const onEnd = vi.fn();
		const stop = speakVocabWord({
			text: "resilient",
			lang: "en",
			rate: 0.6,
			onEnd,
		});

		expect(cancel).toHaveBeenCalledTimes(1);
		expect(speak).toHaveBeenCalledTimes(1);
		const utt = speak.mock.calls[0]?.[0] as FakeUtterance;
		expect(utt.text).toBe("resilient");
		expect(utt.lang).toBe("en-US");
		expect(utt.rate).toBe(0.6);
		expect(utt.voice).toEqual(voices[0]);

		utt.onend?.();
		expect(onEnd).toHaveBeenCalledTimes(1);

		stop();
		expect(cancel).toHaveBeenCalledTimes(2);
	});
});
