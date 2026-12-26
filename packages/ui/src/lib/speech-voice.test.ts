// @vitest-environment jsdom
import {
	isNoveltyOrLowQualityVoice,
	type SpeechVoiceLike,
	selectBestSpeechVoice,
	warmSpeechVoices,
} from "@teacher-os/ui/lib/speech-voice";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("speech-voice smart picker", () => {
	const originalSpeech = window.speechSynthesis;

	afterEach(() => {
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: originalSpeech,
		});
		vi.restoreAllMocks();
	});

	it("rejects macOS novelty/MacInTalk voices and low-quality robotic engines without false positives", () => {
		const badVoices = [
			{ name: "Albert", voiceURI: "com.apple.speech.synthesis.voice.Albert" },
			{ name: "Bad News", voiceURI: "BadNews" },
			{
				name: "Pipe Organ",
				voiceURI: "com.apple.speech.synthesis.voice.Organ",
			},
			{
				name: "Eddy (English (US))",
				voiceURI: "com.apple.eloquence.en-US.Eddy",
			},
			{ name: "Flo (English (US))", voiceURI: "com.apple.eloquence.en-US.Flo" },
			{ name: "Grandma", voiceURI: "com.apple.eloquence.en-US.Grandma" },
			{ name: "Zarvox", voiceURI: "com.apple.speech.synthesis.voice.Zarvox" },
			{ name: "Fred", voiceURI: "com.apple.speech.synthesis.voice.Fred" },
			{ name: "eSpeak-ng English", voiceURI: "espeak-en" },
			{ name: "English MBROLA", voiceURI: "mbrola-en1" },
		];
		for (const v of badVoices) {
			expect(isNoveltyOrLowQualityVoice(v), v.name).toBe(true);
		}

		const cleanVoices = [
			{ name: "Samantha", voiceURI: "com.apple.voice.compact.en-US.Samantha" },
			{ name: "Daniel", voiceURI: "com.apple.voice.compact.en-GB.Daniel" },
			{ name: "Morgan", voiceURI: "com.example.Morgan" },
			{ name: "Florence", voiceURI: "com.example.Florence" },
			{ name: "Alfred", voiceURI: "com.example.Alfred" },
			{ name: "Google US English", voiceURI: "Google US English" },
			{
				name: "Microsoft Aria Online (Natural) - English (United States)",
				voiceURI: "Microsoft Aria Online (Natural)",
			},
		];
		for (const v of cleanVoices) {
			expect(isNoveltyOrLowQualityVoice(v), v.name).toBe(false);
		}
	});

	it("selects highest-tier matching voice (exact BCP-47 + natural/enhanced > default > tier 3) and skips Albert even when default", () => {
		const voices: SpeechVoiceLike[] = [
			{ name: "Albert", lang: "en-US", default: true },
			{ name: "Eddy", lang: "en-US" },
			{ name: "Microsoft David - English (United States)", lang: "en-US" },
			{ name: "Microsoft Zira - English (United States)", lang: "en-US" },
			{ name: "Daniel", lang: "en-GB" },
			{ name: "Samantha", lang: "en-US" },
			{ name: "Samantha (Enhanced)", lang: "en-US" },
		];

		expect(selectBestSpeechVoice(voices, "en-US")?.name).toBe(
			"Samantha (Enhanced)",
		);
		expect(selectBestSpeechVoice(voices, "en-GB")?.name).toBe("Daniel");

		// Tier 2 default sạch thắng Tier 3 (Zira/David)
		const windowsVoices: SpeechVoiceLike[] = [
			{ name: "Microsoft David", lang: "en-US" },
			{ name: "Microsoft Zira", lang: "en-US" },
			{ name: "OS Default Voice", lang: "en-US", default: true },
		];
		expect(selectBestSpeechVoice(windowsVoices, "en-US")?.name).toBe(
			"OS Default Voice",
		);

		// Không có Tier 1/2 -> ưu tiên Zira/Mark/Alex trước David
		const legacyWindows: SpeechVoiceLike[] = [
			{ name: "Microsoft David", lang: "en-US" },
			{ name: "Microsoft Zira", lang: "en-US" },
		];
		expect(selectBestSpeechVoice(legacyWindows, "en-US")?.name).toBe(
			"Microsoft Zira",
		);
	});

	it("returns null when all matching voices are in the denylist or list is empty", () => {
		expect(selectBestSpeechVoice([], "en-US")).toBeNull();
		expect(
			selectBestSpeechVoice(
				[
					{ name: "Albert", lang: "en-US", default: true },
					{ name: "Zarvox", lang: "en-US" },
					{ name: "Samantha", lang: "fr-FR" },
				],
				"en-US",
			),
		).toBeNull();
	});

	it("warmSpeechVoices attaches voiceschanged at most once per SpeechSynthesis instance", () => {
		const getVoices = vi.fn(() => []);
		const addEventListener = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				getVoices,
				addEventListener,
			},
		});

		warmSpeechVoices();
		warmSpeechVoices();

		expect(getVoices).toHaveBeenCalledTimes(1);
		expect(addEventListener).toHaveBeenCalledTimes(1);
		expect(addEventListener).toHaveBeenCalledWith(
			"voiceschanged",
			expect.any(Function),
			{ once: true },
		);
	});
});
