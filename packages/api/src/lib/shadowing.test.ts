import { describe, expect, test } from "vitest";
import {
	commitShadowingAttempt,
	commitShadowingSelfAssessment,
	isShadowingQuiz,
	normalizeShadowingText,
	parseShadowingProgress,
	parseYoutubeId,
	readShadowingTiming,
	SHADOWING_LEGACY_PASS_SCORE,
	SHADOWING_MAX_SERIALIZED_LENGTH,
	scoreShadowingAttempt,
	serializeShadowingProgress,
	shadowingPassScore,
	summarizeShadowingProgress,
	tokenizeShadowingSentence,
	withLiveShadowingTimings,
} from "./shadowing";

describe("isShadowingQuiz — snapshot-first detection", () => {
	test("returns true when non-empty questions resolve to shadowing", () => {
		expect(
			isShadowingQuiz([{ type: "shadowing" }, { type: "shadowing" }], "mcq1"),
		).toBe(true);
		expect(
			isShadowingQuiz([{ type: null }, { type: undefined }], "shadowing"),
		).toBe(true);
	});

	test("returns false for empty, mixed, or historical non-shadowing snapshots even if promptType is shadowing", () => {
		expect(isShadowingQuiz([], "shadowing")).toBe(false);
		expect(
			isShadowingQuiz([{ type: "shadowing" }, { type: "mcq1" }], "shadowing"),
		).toBe(false);
		expect(
			isShadowingQuiz([{ type: "mcq1" }, { type: "mcq1" }], "shadowing"),
		).toBe(false);
		expect(isShadowingQuiz([{ type: null }], "")).toBe(false);
	});
});

describe("normalizeShadowingText & tokenizeShadowingSentence", () => {
	test("normalizes curly apostrophes, hyphens, punctuation, and whitespace", () => {
		expect(normalizeShadowingText("It’s 9-to-5 — laid-back!")).toBe(
			"it's 9 to 5 laid back",
		);
	});

	test("marks punctuation-only tokens with isPunctuationOnly=true", () => {
		const tokens = tokenizeShadowingSentence("Well — ... excuse me?");
		expect(
			tokens.map((t) => [t.raw, t.normalized, t.isPunctuationOnly]),
		).toEqual([
			["Well", "well", false],
			["—", "", true],
			["...", "", true],
			["excuse", "excuse", false],
			["me?", "me", false],
		]);
	});
});

describe("scoreShadowingAttempt — LCS word scoring", () => {
	test("scores 100 and passes on exact match regardless of case/punctuation", () => {
		const res = scoreShadowingAttempt(
			"It’s a well-paid 9-to-5 job!",
			"its a well paid 9 to 5 job",
		);
		// Wait: "its" vs "it's" preserves apostrophe in normalize, test exact apostrophe too:
		const exact = scoreShadowingAttempt(
			"It’s a well-paid 9-to-5 job!",
			"it's a well paid 9 to 5 job",
		);
		expect(exact.score).toBe(100);
		expect(exact.passed).toBe(true);
		expect(exact.matchedIndices).toEqual([0, 1, 2, 3, 4]);
		expect(res.score).toBeLessThan(100);
	});

	test("ignores punctuation-only target tokens in denominator and missed indices", () => {
		const res = scoreShadowingAttempt(
			"All right ... well — thanks.",
			"all right well thanks",
		);
		expect(res.score).toBe(100);
		expect(res.passed).toBe(true);
		expect(res.matchedIndices).toEqual([0, 1, 3, 5]);
		expect(res.tokens[2]?.isPunctuationOnly).toBe(true);
		expect(res.tokens[4]?.isPunctuationOnly).toBe(true);
	});

	test("handles repeated words and omissions accurately using LCS", () => {
		const res = scoreShadowingAttempt(
			"You don't speak any English at all?",
			"you speak English",
		);
		// Target word tokens: you, don't, speak, any, english, at, all (7)
		// Matched: you (0), speak (2), english (4) -> 3 / 7 = 43%
		expect(res.score).toBe(43);
		expect(res.passed).toBe(false);
		expect(res.matchedIndices).toEqual([0, 2, 4]);
	});

	test("handles empty spoken text and threshold boundary (75)", () => {
		const empty = scoreShadowingAttempt("Do you speak English?", "   ");
		expect(empty.score).toBe(0);
		expect(empty.passed).toBe(false);
		expect(empty.matchedIndices).toEqual([]);

		// 3 / 4 = 75 -> pass
		const border = scoreShadowingAttempt(
			"Do you speak English?",
			"do you speak",
		);
		expect(border.score).toBe(SHADOWING_LEGACY_PASS_SCORE);
		expect(border.passed).toBe(true);
	});
});

describe("commitShadowingAttempt & commitShadowingSelfAssessment", () => {
	test("preserves pass status when later retry scores below the threshold while tracking latest attempt", () => {
		const first = commitShadowingAttempt(null, {
			mode: "speech",
			text: "do you speak english",
			score: 100,
		});
		expect(first).toEqual({
			status: "pass",
			best: 100,
			attempts: 1,
			last: {
				mode: "speech",
				passed: true,
				score: 100,
				text: "do you speak english",
			},
			scoring: 2,
		});

		const second = commitShadowingAttempt(first, {
			mode: "typed",
			text: "do you",
			score: 50,
		});
		expect(second).toEqual({
			status: "pass",
			best: 100,
			attempts: 2,
			last: { mode: "typed", passed: false, score: 50, text: "do you" },
			scoring: 2,
		});
	});

	test("self assessment toggles status while preserving existing best score", () => {
		const prior = commitShadowingAttempt(null, {
			mode: "typed",
			text: "do you speak english",
			score: 80,
		});
		const markedRetry = commitShadowingSelfAssessment(prior, false);
		expect(markedRetry).toEqual({
			status: "retry",
			best: 80,
			attempts: 2,
			last: { mode: "self", passed: false },
			scoring: 2,
		});

		const markedPass = commitShadowingSelfAssessment(markedRetry, true);
		expect(markedPass).toEqual({
			status: "pass",
			best: 80,
			attempts: 3,
			last: { mode: "self", passed: true },
			scoring: 2,
		});
	});
});

describe("serializeShadowingProgress & parseShadowingProgress — Invariant #1 bounds", () => {
	test("returns empty string for todo or 0-attempt progress", () => {
		expect(
			serializeShadowingProgress({
				status: "todo",
				best: null,
				attempts: 0,
				last: null,
			}),
		).toBe("");
	});

	test("roundtrips normal progress and rejects legacy/non-shadowing answers", () => {
		const entry = commitShadowingAttempt(null, {
			mode: "speech",
			text: "Excuse me, do you speak English?",
			score: 86,
		});
		const wire = serializeShadowingProgress(entry);
		expect(wire.length).toBeLessThanOrEqual(SHADOWING_MAX_SERIALIZED_LENGTH);
		expect(parseShadowingProgress(wire)).toEqual(entry);

		expect(parseShadowingProgress("")).toBeNull();
		expect(parseShadowingProgress("A")).toBeNull();
		expect(parseShadowingProgress("PASS")).toBeNull();
		expect(parseShadowingProgress('{"v":2}')).toBeNull();
		expect(parseShadowingProgress("{broken")).toBeNull();
	});

	test("strictly caps serialized length <= 500 UTF-16 code units with quotes, backslashes, Vietnamese accents, and emoji surrogates", () => {
		const nasty =
			'Xin chào "bạn" \\ kiểm tra \n nhiều dấu ngoặc """\\\\\\ ' +
			"😀🎉👍🏽🚀".repeat(90) +
			" long transcript word ".repeat(40);
		const entry = commitShadowingAttempt(null, {
			mode: "speech",
			text: nasty,
			score: 92,
		});
		const wire = serializeShadowingProgress(entry);
		expect(wire.length).toBeLessThanOrEqual(SHADOWING_MAX_SERIALIZED_LENGTH);
		const parsed = parseShadowingProgress(wire);
		expect(parsed).not.toBeNull();
		expect(parsed?.status).toBe("pass");
		expect(parsed?.best).toBe(92);
		expect(parsed?.attempts).toBe(1);
		// Ensure valid UTF-16 (no dangling high/low surrogate) when text is present
		const t = parsed?.last?.text ?? "";
		for (let i = 0; i < t.length; i += 1) {
			const code = t.charCodeAt(i);
			if (code >= 0xd800 && code <= 0xdbff) {
				const next = t.charCodeAt(i + 1);
				expect(next).toBeGreaterThanOrEqual(0xdc00);
				expect(next).toBeLessThanOrEqual(0xdfff);
				i += 1;
			} else if (code >= 0xdc00 && code <= 0xdfff) {
				throw new Error(`Dangling low surrogate at index ${i}`);
			}
		}
	});
});

describe("summarizeShadowingProgress", () => {
	test("aggregates pass, retry, todo, averageBest, and weakIndices", () => {
		const p0 = commitShadowingAttempt(null, {
			mode: "speech",
			text: "a",
			score: 100,
		});
		const p1 = commitShadowingAttempt(null, {
			mode: "typed",
			text: "b",
			score: 50,
		});
		const p2 = commitShadowingSelfAssessment(null, true);
		const summary = summarizeShadowingProgress(4, { 0: p0, 1: p1, 2: p2 });
		expect(summary).toEqual({
			totalCount: 4,
			passedCount: 2,
			retryCount: 1,
			todoCount: 1,
			practicedCount: 3,
			totalAttempts: 3,
			averageBest: 75,
			retryIndices: [1],
			weakIndices: [1, 3],
			passScore: 80,
		});
	});
});

describe("results scored before phonetic scoring", () => {
	// Chuỗi chép nguyên từ bản trước khi có cách chấm theo phiên âm.
	const OLD_PASS =
		'{"v":1,"s":"pass","b":78,"n":2,"l":{"m":"speech","p":true,"sc":78,"t":"there dog is big"}}';
	const OLD_RETRY =
		'{"v":1,"s":"retry","b":74,"n":1,"l":{"m":"typed","p":false,"sc":74,"t":"there dog"}}';
	const read = (wire: string) => {
		const progress = parseShadowingProgress(wire);
		if (!progress) throw new Error("unreadable progress");
		return progress;
	};

	test("keep their threshold, status and exact wire form", () => {
		const passed = read(OLD_PASS);
		expect(shadowingPassScore(passed)).toBe(75);
		expect(serializeShadowingProgress(passed)).toBe(OLD_PASS);
		const summary = summarizeShadowingProgress(2, {
			0: passed,
			1: read(OLD_RETRY),
		});
		expect(summary).toMatchObject({
			passedCount: 1,
			weakIndices: [1],
			passScore: 75,
		});
	});

	test("an old 78% pass never turns weak after a worse new attempt", () => {
		const practised = commitShadowingAttempt(read(OLD_PASS), {
			mode: "speech",
			text: "dog",
			score: 25,
			verdicts: "mcmm",
		});
		const stored = read(serializeShadowingProgress(practised));
		expect(stored).toEqual(practised);
		expect(stored).toMatchObject({ status: "pass", best: 78 });
		expect(summarizeShadowingProgress(1, { 0: stored }).weakIndices).toEqual(
			[],
		);
		const selfAssessed = commitShadowingSelfAssessment(stored, true);
		expect(
			summarizeShadowingProgress(1, { 0: selfAssessed }).weakIndices,
		).toEqual([]);
	});

	test("a new 78% stays weak even when the student marks it as passed", () => {
		const attempt = commitShadowingAttempt(null, {
			mode: "speech",
			text: "dog",
			score: 78,
		});
		expect(attempt.status).toBe("retry");
		const marked = commitShadowingSelfAssessment(attempt, true);
		expect(summarizeShadowingProgress(1, { 0: marked }).weakIndices).toEqual([
			0,
		]);
	});

	test("drops the single threshold when old and new results are mixed", () => {
		const fresh = commitShadowingAttempt(null, {
			mode: "typed",
			text: "a",
			score: 90,
		});
		expect(
			summarizeShadowingProgress(2, { 0: read(OLD_PASS), 1: fresh }).passScore,
		).toBeNull();
		expect(summarizeShadowingProgress(2, {}).passScore).toBeNull();
	});

	test("states no threshold for an old pass that was practised again", () => {
		const again = commitShadowingAttempt(read(OLD_PASS), {
			mode: "typed",
			text: "a",
			score: 60,
		});
		expect(again).toMatchObject({ status: "pass", legacyPass: true });
		expect(shadowingPassScore(again)).toBeNull();
		const summary = summarizeShadowingProgress(1, { 0: again });
		expect(summary).toMatchObject({ passScore: null, weakIndices: [] });
	});

	test("a build that predates the new keys can rewrite a new result and it still reads", () => {
		const fresh = commitShadowingAttempt(null, {
			mode: "speech",
			text: "there dog is big",
			score: 100,
			verdicts: "cccc",
		});
		const wire = JSON.parse(serializeShadowingProgress(fresh));
		expect(wire).toMatchObject({ v: 1, k: 2, l: { w: "cccc" } });
		const { k: _k, bp: _bp, ...kept } = wire;
		const { w: _w, ...last } = kept.l;
		const rewritten = read(JSON.stringify({ ...kept, l: last }));
		expect(rewritten).toMatchObject({ status: "pass", best: 100 });
		expect(shadowingPassScore(rewritten)).toBe(75);
	});

	test("keeps word verdicts and shortens the transcript when space runs out", () => {
		const entry = commitShadowingAttempt(null, {
			mode: "speech",
			text: "word ".repeat(200),
			score: 50,
			verdicts: "csm".repeat(60),
		});
		const wire = serializeShadowingProgress(entry);
		expect(wire.length).toBeLessThanOrEqual(SHADOWING_MAX_SERIALIZED_LENGTH);
		expect(read(wire).last?.verdicts).toBe("csm".repeat(60));
		expect(read(wire).last?.text).toMatch(/^word word/);

		const huge = commitShadowingAttempt(entry, {
			mode: "speech",
			text: "word",
			score: 50,
			verdicts: "c".repeat(600),
		});
		const hugeWire = serializeShadowingProgress(huge);
		expect(hugeWire.length).toBeLessThanOrEqual(
			SHADOWING_MAX_SERIALIZED_LENGTH,
		);
		expect(read(hugeWire).last).toMatchObject({ text: "word", score: 50 });
	});
});

describe("readShadowingTiming", () => {
	test("returns both marks only for a valid integer pair", () => {
		expect(readShadowingTiming({ startMs: 0, endMs: 1200 })).toEqual({
			startMs: 0,
			endMs: 1200,
		});
		for (const bad of [
			{},
			{ startMs: 10 },
			{ endMs: 10 },
			{ startMs: -1, endMs: 10 },
			{ startMs: 10, endMs: 10 },
			{ startMs: 20, endMs: 10 },
			{ startMs: 1.5, endMs: 10 },
			{ startMs: "1", endMs: 10 },
			{ startMs: Number.NaN, endMs: 10 },
		]) {
			expect(readShadowingTiming(bad)).toBeNull();
		}
	});
});

describe("parseYoutubeId", () => {
	test.each([
		["t6-fT0hjTvc"],
		["https://www.youtube.com/watch?v=t6-fT0hjTvc"],
		["https://www.youtube.com/watch?list=abc&v=t6-fT0hjTvc&t=10s"],
		["https://m.youtube.com/watch?v=t6-fT0hjTvc"],
		["https://youtu.be/t6-fT0hjTvc?si=xyz"],
		["https://www.youtube.com/embed/t6-fT0hjTvc?rel=0"],
		["https://www.youtube-nocookie.com/embed/t6-fT0hjTvc"],
		["https://www.youtube.com/shorts/t6-fT0hjTvc"],
		["youtube.com/watch?v=t6-fT0hjTvc"],
		["  https://youtu.be/t6-fT0hjTvc  "],
	])("reads the video id from %s", (raw) => {
		expect(parseYoutubeId(raw)).toBe("t6-fT0hjTvc");
	});

	test.each([
		[""],
		["too-short"],
		["https://evil.example/watch?v=t6-fT0hjTvc"],
		["https://youtube.com.evil.example/watch?v=t6-fT0hjTvc"],
		["https://www.youtube.com/watch?v=short"],
		["https://www.youtube.com/@channel"],
		["javascript:alert(1)//t6-fT0hjTvc"],
		['<iframe src="https://www.youtube.com/embed/t6-fT0hjTvc"></iframe>'],
	])("rejects %s", (raw) => {
		expect(parseYoutubeId(raw)).toBeNull();
	});
});

describe("withLiveShadowingTimings", () => {
	const live = [
		{ stem: "One.", startMs: 100, endMs: 900 },
		{ stem: "Two.", startMs: 1000, endMs: 1900 },
	];

	test("uses the live marks when the started sentence had marks and its text is unchanged", () => {
		expect(
			withLiveShadowingTimings(
				[
					{ stem: "One.", startMs: 5, endMs: 6 },
					{ stem: "Two.", startMs: 7, endMs: 8 },
				],
				live,
			),
		).toEqual(live);
	});

	test("drops marks when the text changed or the sentence is gone", () => {
		expect(
			withLiveShadowingTimings(
				[
					{ stem: "One!", startMs: 5, endMs: 6 },
					{ stem: "Two.", startMs: 7, endMs: 8 },
					{ stem: "Three.", startMs: 9, endMs: 10 },
				],
				live,
			),
		).toEqual([{ stem: "One!" }, live[1], { stem: "Three." }]);
	});

	test("keeps an attempt that started without marks unchanged", () => {
		expect(
			withLiveShadowingTimings([{ stem: "One." }, { stem: "Two." }], live),
		).toEqual([{ stem: "One." }, { stem: "Two." }]);
	});
});
