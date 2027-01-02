import { describe, expect, it } from "vitest";
import { commitShadowingAttempt, parseShadowingProgress } from "./shadowing";
import {
	comparePhones,
	readShadowingVerdicts,
	type ShadowingIpaLookup,
	scoreShadowingPhonetic,
	splitPhones,
} from "./shadowing-phonetic";

const IPA: Record<string, string[]> = {
	a: ["ə"],
	alot: ["əˈlɑːt"],
	an: ["ən"],
	art: ["ɑːrt"],
	bat: ["bæt"],
	bet: ["bet"],
	big: ["bɪɡ"],
	bit: ["bɪt"],
	can: ["kæn"],
	cannot: ["ˈkænɑːt"],
	car: ["kɑːr"],
	cat: ["kæt"],
	dog: ["dɔːɡ"],
	doctor: ["ˈdɑːktər"],
	dr: ["ˈdɑːktər"],
	five: ["faɪv"],
	"9": ["naɪn"],
	"5": ["faɪv"],
	here: ["hiːr"],
	i: ["aɪ"],
	in: ["ɪn"],
	is: ["ɪz"],
	it: ["ɪt"],
	"it's": ["ɪts"],
	its: ["ɪts"],
	like: ["laɪk"],
	lot: ["lɑːt"],
	nine: ["naɪn"],
	not: ["nɑːt"],
	now: ["naʊ"],
	nowhere: ["ˈnoʊwer"],
	of: ["ʌv"],
	park: ["pɑːrk"],
	read: ["riːd", "red"],
	red: ["red"],
	s: ["es"],
	sheep: ["ʃiːp"],
	ship: ["ʃɪp"],
	sink: ["sɪŋk"],
	smith: ["smɪθ"],
	state: ["steɪt"],
	the: ["ðə"],
	their: ["ðer"],
	there: ["ðer"],
	think: ["θɪŋk"],
	thinking: ["ˈθɪŋkɪŋ"],
	to: ["tuː"],
	u: ["juː"],
	us: ["ʌs"],
	"we'll": ["wiːl"],
	we: ["wiː"],
	well: ["wel"],
	you: ["juː"],
};
const lookup: ShadowingIpaLookup = (word) =>
	IPA[word.toLowerCase().replace(/[.,!?]+$/, "")] ?? null;
const score = (target: string, spoken: string, ipa = lookup) =>
	scoreShadowingPhonetic(target, spoken, ipa);

describe("splitPhones & comparePhones", () => {
	it("keeps diphthongs and affricates whole and drops stress and length", () => {
		expect(splitPhones("ˈtʃaɪnə")).toEqual(["tʃ", "aɪ", "n", "ə"]);
		expect(splitPhones("dʒoʊ wɜːr ʌs")).toEqual([
			"dʒ",
			"oʊ",
			"w",
			"ə",
			"r",
			"ə",
			"s",
		]);
	});

	it("names the kind of sound that differs, or nothing when both do", () => {
		expect(comparePhones("ʃɪp", "ʃiːp")).toEqual({
			distance: 1 / 3,
			reason: "vowel",
		});
		expect(comparePhones("θɪŋk", "sɪŋk")).toEqual({
			distance: 0.25,
			reason: "consonant",
		});
		expect(comparePhones("bɪt", "ket").reason).toBeNull();
		expect(comparePhones("ðer", "ðer")).toEqual({ distance: 0, reason: null });
	});
});

describe("scoreShadowingPhonetic — fixed cases", () => {
	it.each([
		["fully correct", "The cat is big.", "the cat is big", 100, "cccc"],
		["homophone", "Their dog is big.", "there dog is big", 100, "cccc"],
		["one wrong vowel", "The ship is big.", "the sheep is big", 88, "cscc"],
		["one wrong consonant", "I think it is.", "I sink it is", 88, "cscc"],
		["missing word", "The big cat is here.", "the cat is here", 80, "cmccc"],
		["extra word", "The cat is big.", "the cat is not big", 100, "cccc"],
		["initials as one word", "I like the U.S.", "I like the US", 100, "cccc"],
		["initials heard apart", "I like the US", "I like the U.S.", 100, "cccc"],
		["abbreviation", "Dr. Smith is here.", "doctor smith is here", 100, "cccc"],
		["word without IPA", "Zorblax is big.", "zorblax is big", 100, "ccc"],
		[
			"word without IPA, misheard",
			"Zorblax is big.",
			"zorblap is big",
			67,
			"mcc",
		],
		["missing apostrophe", "We'd like it.", "wed like it", 100, "ccc"],
		["split word", "You read alot.", "you read a lot", 100, "ccc"],
		["merged word", "You read a lot.", "you read alot", 100, "cccc"],
		["doubled sound at a join", "I can not.", "I cannot", 100, "ccc"],
		[
			"hyphenated numbers",
			"9-to-5 is here.",
			"nine to five is here",
			100,
			"ccc",
		],
		[
			"long hyphenated word",
			"State-of-the-art car",
			"state of the art car",
			100,
			"cc",
		],
		["second reading", "I read it.", "I red it", 100, "ccc"],
		["nothing heard", "The cat is big.", " ", 0, "mmmm"],
	])("%s", (_name, target, spoken, expected, verdicts) => {
		const result = score(target, spoken);
		expect(result.verdicts).toBe(verdicts);
		expect(result.score).toBe(expected);
		expect(result.passed).toBe(expected >= 80);
	});

	it("gives 90% for eight correct and two similar words out of ten", () => {
		const result = score(
			"I think the ship is here in the big park.",
			"I sink the sheep is here in the big park",
		);
		expect(result).toMatchObject({
			score: 90,
			passed: true,
			verdicts: "cscscccccc",
		});
	});

	it("gives 75% and no pass for seven correct, one similar and two missing", () => {
		const result = score(
			"I think the ship is here in the big park.",
			"I sink the is here in the big",
		);
		expect(result).toMatchObject({
			score: 75,
			passed: false,
			verdicts: "cscmcccccm",
		});
	});

	it("compares by spelling when no IPA is available at all", () => {
		const noIpa = () => null;
		expect(score("Their dog is big.", "there dog is big", noIpa).verdicts).toBe(
			"mccc",
		);
		expect(
			scoreShadowingPhonetic("You read a lot.", "you read alot", null).score,
		).toBe(100);
	});
});

describe("scoreShadowingPhonetic — no undeserved credit, no arbitrary ties", () => {
	it("does not accept words that only share letters", () => {
		expect(score("now here", "nowhere").verdicts).not.toContain("c");
		expect(score("we'll", "well")).toMatchObject({
			verdicts: "s",
			details: [{ reason: "vowel" }],
		});
	});

	it("prefers the closest pairing, then the leftmost word", () => {
		expect(score("thinking", "think in").details).toEqual([
			{
				index: 0,
				expectedIpa: "ˈθɪŋkɪŋ",
				heard: "think in",
				heardIpa: "θɪŋk ɪn",
				reason: "consonant",
			},
		]);
		expect(score("bit bat", "bet").verdicts).toBe("sm");
	});

	it("reports extra words and skips punctuation-only tokens", () => {
		const result = score("The cat — is big.", "the cat is not very big");
		expect(result.verdicts).toBe("cccc");
		expect(result.extras).toEqual(["not", "very"]);
		expect(result.tokens).toHaveLength(5);
	});

	it("folds accents instead of cutting the word", () => {
		expect(score("Café", "cafe").score).toBe(100);
	});
});

describe("readShadowingVerdicts", () => {
	const target = "Their ship is big.";

	it("colours old results with the old scorer", () => {
		const old = parseShadowingProgress(
			'{"v":1,"s":"pass","b":75,"n":1,"l":{"m":"speech","p":true,"sc":75,"t":"there ship is big"}}',
		);
		const view = readShadowingVerdicts(target, old, lookup);
		expect([...(view?.byIndex.values() ?? [])]).toEqual([
			"missing",
			"correct",
			"correct",
			"correct",
		]);
		expect(view?.details).toEqual([]);
	});

	it("colours new results from the stored verdicts, with or without IPA", () => {
		const spoken = "there sheep is big";
		const { score: points, verdicts } = score(target, spoken);
		const progress = commitShadowingAttempt(null, {
			mode: "speech",
			text: spoken,
			score: points,
			verdicts,
		});
		const expected = ["correct", "similar", "correct", "correct"];
		const withIpa = readShadowingVerdicts(target, progress, lookup);
		expect([...(withIpa?.byIndex.values() ?? [])]).toEqual(expected);
		expect(withIpa?.details).toMatchObject([
			{ index: 1, expectedIpa: "ʃɪp", heardIpa: "ʃiːp", reason: "vowel" },
		]);
		const withoutIpa = readShadowingVerdicts(target, progress, null);
		expect([...(withoutIpa?.byIndex.values() ?? [])]).toEqual(expected);
		expect(withoutIpa?.details).toEqual([]);
	});

	it("does not explain a word whose stored verdict differs", () => {
		const progress = commitShadowingAttempt(null, {
			mode: "speech",
			text: "their sheep is big",
			score: 75,
			verdicts: "cmcc",
		});
		const view = readShadowingVerdicts(target, progress, lookup);
		expect(view?.byIndex.get(1)).toBe("missing");
		expect(view?.details).toEqual([]);
	});

	it("colours the right words when the sentence has a lone accented letter", () => {
		const sentence = "We ate à la carte";
		const { score, verdicts } = scoreShadowingPhonetic(
			sentence,
			"we ate la car",
			null,
		);
		const progress = commitShadowingAttempt(null, {
			mode: "speech",
			text: "we ate la car",
			score,
			verdicts,
		});
		const view = readShadowingVerdicts(sentence, progress, null);
		expect(verdicts).toHaveLength(4);
		expect(view?.byIndex.get(3)).toBe("correct");
	});
});
