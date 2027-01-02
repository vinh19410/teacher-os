/**
 * Pure domain logic for Shadowing exercises: normalization, legacy LCS scoring,
 * per-sentence state transitions, and compact UTF-16 bounded serialization for
 * `quiz_attempt.answers` (<= 500 chars per key). Zero runtime/DOM dependencies
 * so packages/api, apps/server, packages/ui, and apps/* share one source of truth.
 */

export const SHADOWING_TYPE = "shadowing";
/** Ngưỡng đạt của cách chấm theo phiên âm. */
export const SHADOWING_PASS_SCORE = 80;
/** Ngưỡng của cách chấm theo chữ, chỉ còn dùng để đọc lượt luyện cũ. */
export const SHADOWING_LEGACY_PASS_SCORE = 75;
export const SHADOWING_MAX_SERIALIZED_LENGTH = 500;
export const SHADOWING_PROGRESS_VERSION = 1 as const;
/**
 * Cách chấm theo phiên âm. Lưu ở khóa riêng chứ không tăng `v`, vì bản đọc cũ từ
 * chối mọi `v` khác 1: lùi bản triển khai sẽ làm học viên mất tiến độ.
 */
export const SHADOWING_SCORING_VERSION = 2 as const;

export type ShadowingStatus = "todo" | "pass" | "retry";
export type ShadowingMode = "speech" | "typed" | "self";

export interface ShadowingLastAttempt {
	mode: ShadowingMode;
	passed: boolean;
	score?: number;
	text?: string;
	/** Phán quyết từng từ (`c`, `s`, `m`) lúc chấm; lượt cũ và lượt tự đánh giá không có. */
	verdicts?: string;
}

export interface ShadowingSentenceProgress {
	status: ShadowingStatus;
	best: number | null;
	attempts: number;
	last: ShadowingLastAttempt | null;
	/** Cách chấm của lượt gần nhất; không có nghĩa là cách chấm cũ theo chữ. */
	scoring?: typeof SHADOWING_SCORING_VERSION;
	/** `best` đã đạt theo ngưỡng cũ nhưng chưa tới ngưỡng mới. */
	legacyPass?: true;
}

export interface ShadowingWordToken {
	raw: string;
	normalized: string;
	index: number;
	isPunctuationOnly: boolean;
}

export interface ShadowingScoreResult {
	score: number;
	passed: boolean;
	matchedIndices: number[];
	tokens: ShadowingWordToken[];
}

export interface ShadowingProgressSummary {
	totalCount: number;
	passedCount: number;
	retryCount: number;
	todoCount: number;
	practicedCount: number;
	totalAttempts: number;
	averageBest: number | null;
	retryIndices: number[];
	weakIndices: number[];
	/** Ngưỡng chung của các câu đã luyện; `null` khi trộn hai ngưỡng hoặc chưa luyện. */
	passScore: number | null;
}

interface WireShadowingLast {
	m: ShadowingMode;
	p: boolean;
	sc?: number;
	w?: string;
	t?: string;
}

interface WireShadowingProgressV1 {
	v: typeof SHADOWING_PROGRESS_VERSION;
	s: Exclude<ShadowingStatus, "todo">;
	b: number | null;
	n: number;
	k?: typeof SHADOWING_SCORING_VERSION;
	bp?: true;
	l: WireShadowingLast;
}

/**
 * Snapshot-first detection: returns true only when every question in the
 * frozen snapshot resolves to `"shadowing"` (prevents historical `mcq1`
 * attempts from rendering as shadowing when a live prompt changes).
 */
export function isShadowingQuiz(
	questions: ReadonlyArray<{ type?: string | null }>,
	promptType?: string | null,
): boolean {
	if (questions.length === 0) return false;
	const fallback = promptType?.trim() ?? "";
	return questions.every(
		(question) => (question.type?.trim() || fallback) === SHADOWING_TYPE,
	);
}

/** Khoảng của một câu trong video và file MP3 của bài, tính bằng mili giây. */
export interface ShadowingTiming {
	startMs: number;
	endMs: number;
}

/** Đọc mốc của một câu từ dữ liệu chưa kiểm; `null` khi thiếu một mốc hoặc mốc sai. */
export function readShadowingTiming(
	value: { startMs?: unknown; endMs?: unknown } | null | undefined,
): ShadowingTiming | null {
	const { startMs, endMs } = value ?? {};
	if (
		typeof startMs !== "number" ||
		typeof endMs !== "number" ||
		!Number.isInteger(startMs) ||
		!Number.isInteger(endMs) ||
		startMs < 0 ||
		startMs >= endMs
	) {
		return null;
	}
	return { startMs, endMs };
}

/**
 * Lượt làm đã bắt đầu giữ câu hỏi trong bản chụp, còn video và MP3 luôn đọc từ
 * đề hiện hành. Mốc vì vậy cũng lấy từ đề hiện hành, để mốc và media luôn khớp
 * nhau. Câu đã đổi chữ, hoặc lượt làm bắt đầu khi bài chưa có mốc, thì không có mốc.
 */
export function withLiveShadowingTimings<
	T extends { stem: string; startMs?: number; endMs?: number },
>(
	started: readonly T[],
	live: ReadonlyArray<{ stem: string; startMs?: number; endMs?: number }>,
): T[] {
	return started.map((question, index) => {
		const { startMs: _startMs, endMs: _endMs, ...rest } = question;
		const current = live[index];
		const timing =
			readShadowingTiming(question) && current?.stem === question.stem
				? readShadowingTiming(current)
				: null;
		return { ...rest, ...(timing ?? {}) } as T;
	});
}

/**
 * Mốc và mã video được phép gửi cho học viên. Chỉ bài shadowing mới có: bundle
 * học viên cũ đọc payload bằng schema `.strict()`, nên bài khác giữ nguyên shape.
 * Video chỉ đi kèm khi có ít nhất một câu có mốc.
 */
export function resolveShadowingMedia(
	questions: ReadonlyArray<{
		type?: string | null;
		startMs?: number;
		endMs?: number;
	}>,
	promptType: string,
	youtubeId: string | null | undefined,
): { timings: (ShadowingTiming | null)[]; youtubeId: string | null } {
	const isShadowing = isShadowingQuiz(questions, promptType);
	const timings = questions.map((question) =>
		isShadowing ? readShadowingTiming(question) : null,
	);
	return {
		timings,
		youtubeId: timings.some((timing) => timing !== null)
			? (youtubeId ?? null)
			: null,
	};
}

/**
 * Bài có nghe được bằng video hay không, tức là không cần thêm file audio. Video
 * mà không câu nào có mốc thì học viên không thấy video, nên chưa tính.
 */
export function hasShadowingVideo(exercise: {
	type: string;
	youtubeId?: string | null;
	questions: ReadonlyArray<{ startMs?: unknown; endMs?: unknown }>;
}): boolean {
	return (
		exercise.type === SHADOWING_TYPE &&
		Boolean(exercise.youtubeId) &&
		exercise.questions.some(
			(question) => readShadowingTiming(question) !== null,
		)
	);
}

export const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

const YOUTUBE_HOSTS = new Set([
	"youtube.com",
	"www.youtube.com",
	"m.youtube.com",
	"music.youtube.com",
	"youtube-nocookie.com",
	"www.youtube-nocookie.com",
]);

/** Lấy mã video từ link YouTube hoặc từ chính mã đó; `null` khi không nhận ra. */
export function parseYoutubeId(raw: string): string | null {
	const trimmed = raw.trim();
	if (YOUTUBE_ID_REGEX.test(trimmed)) return trimmed;
	let url: URL;
	try {
		url = new URL(
			/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`,
		);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const host = url.hostname.toLowerCase();
	const segments = url.pathname.split("/").filter(Boolean);
	let candidate: string | null | undefined = null;
	if (host === "youtu.be") {
		candidate = segments[0];
	} else if (YOUTUBE_HOSTS.has(host)) {
		candidate =
			segments[0] === "watch"
				? url.searchParams.get("v")
				: ["embed", "shorts", "live", "v"].includes(segments[0] ?? "")
					? segments[1]
					: null;
	}
	return candidate && YOUTUBE_ID_REGEX.test(candidate) ? candidate : null;
}

/** Normalize curly apostrophes, hyphens/dashes, case, and non-word punctuation. */
export function normalizeShadowingText(input: string): string {
	return input
		.replace(/[\u2018\u2019\u02BC]/g, "'")
		.replace(/[-–—]/g, " ")
		.toLowerCase()
		.replace(/[^a-z0-9'\s]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function tokenizeShadowingSentence(
	targetEn: string,
): ShadowingWordToken[] {
	const rawParts = targetEn.trim().split(/\s+/).filter(Boolean);
	return rawParts.map((raw, index) => {
		const normalized = normalizeShadowingText(raw);
		return {
			raw,
			normalized,
			index,
			isPunctuationOnly: normalized.length === 0,
		};
	});
}

function lcsMatchedTargetPositions(
	targetWords: readonly string[],
	spokenWords: readonly string[],
): Set<number> {
	const m = targetWords.length;
	const n = spokenWords.length;
	const matched = new Set<number>();
	if (m === 0 || n === 0) return matched;

	const cols = n + 1;
	const dp = new Uint16Array((m + 1) * cols);
	for (let i = 1; i <= m; i += 1) {
		const tWord = targetWords[i - 1];
		const rowOffset = i * cols;
		const prevRowOffset = (i - 1) * cols;
		for (let j = 1; j <= n; j += 1) {
			if (tWord === spokenWords[j - 1]) {
				dp[rowOffset + j] = (dp[prevRowOffset + j - 1] ?? 0) + 1;
			} else {
				const up = dp[prevRowOffset + j] ?? 0;
				const left = dp[rowOffset + j - 1] ?? 0;
				dp[rowOffset + j] = up >= left ? up : left;
			}
		}
	}

	let i = m;
	let j = n;
	while (i > 0 && j > 0) {
		if (targetWords[i - 1] === spokenWords[j - 1]) {
			matched.add(i - 1);
			i -= 1;
			j -= 1;
		} else {
			const up = dp[(i - 1) * cols + j] ?? 0;
			const left = dp[i * cols + (j - 1)] ?? 0;
			if (up >= left) {
				i -= 1;
			} else {
				j -= 1;
			}
		}
	}
	return matched;
}

/**
 * Cách chấm cũ theo chữ, giữ nguyên để tô lại lượt luyện cũ cho khớp điểm đã lưu.
 * Lượt mới dùng `scoreShadowingPhonetic`.
 *
 * Deterministic token-level LCS alignment & percentage scoring.
 * Hyphenated display tokens (e.g. `well-paid`, `9-to-5`) expand to sub-words
 * during LCS so spoken forms (`well paid`, `9 to 5`) match smoothly.
 * Punctuation-only tokens never count in the denominator or missed indices.
 */
export function scoreShadowingAttempt(
	targetEn: string,
	spoken: string,
): ShadowingScoreResult {
	const tokens = tokenizeShadowingSentence(targetEn);
	const wordTokens = tokens.filter((token) => !token.isPunctuationOnly);
	const spokenNormalized = normalizeShadowingText(spoken);
	const spokenWords = spokenNormalized ? spokenNormalized.split(" ") : [];

	if (wordTokens.length === 0) {
		return {
			score: spokenWords.length > 0 ? 100 : 0,
			passed: spokenWords.length > 0,
			matchedIndices: [],
			tokens,
		};
	}

	if (spokenWords.length === 0) {
		return {
			score: 0,
			passed: false,
			matchedIndices: [],
			tokens,
		};
	}

	const flatSubWords: string[] = [];
	const subWordRangeByTokenIndex = new Map<
		number,
		{ start: number; count: number }
	>();
	for (const token of wordTokens) {
		const subWords = token.normalized.split(" ").filter(Boolean);
		const start = flatSubWords.length;
		for (const word of subWords) flatSubWords.push(word);
		subWordRangeByTokenIndex.set(token.index, {
			start,
			count: subWords.length,
		});
	}

	const matchedFlat = lcsMatchedTargetPositions(flatSubWords, spokenWords);
	const matchedIndices: number[] = [];
	for (const token of wordTokens) {
		const range = subWordRangeByTokenIndex.get(token.index);
		if (!range || range.count === 0) continue;
		let allMatched = true;
		for (let offset = 0; offset < range.count; offset += 1) {
			if (!matchedFlat.has(range.start + offset)) {
				allMatched = false;
				break;
			}
		}
		if (allMatched) {
			matchedIndices.push(token.index);
		}
	}

	const score = Math.round((matchedIndices.length / wordTokens.length) * 100);
	return {
		score,
		passed: score >= SHADOWING_LEGACY_PASS_SCORE,
		matchedIndices,
		tokens,
	};
}

/**
 * Ngưỡng đạt của cách chấm đã dùng cho câu này; `null` khi câu đạt theo ngưỡng cũ
 * rồi mới có lượt theo ngưỡng mới, vì không con số nào đúng cho cả hai.
 */
export function shadowingPassScore(
	progress: Pick<ShadowingSentenceProgress, "scoring" | "legacyPass">,
): number | null {
	if (progress.legacyPass) return null;
	return progress.scoring === undefined
		? SHADOWING_LEGACY_PASS_SCORE
		: SHADOWING_PASS_SCORE;
}

/** Câu đạt 75–79% bằng cách chấm cũ không được thành câu yếu sau một lượt mới. */
function keepsLegacyPass(
	prev: ShadowingSentenceProgress | null | undefined,
	best: number | null,
): boolean {
	if (!prev || best === null || best >= SHADOWING_PASS_SCORE) return false;
	return (
		prev.legacyPass === true ||
		(prev.scoring === undefined &&
			prev.best !== null &&
			prev.best >= SHADOWING_LEGACY_PASS_SCORE)
	);
}

export function commitShadowingAttempt(
	prev: ShadowingSentenceProgress | null | undefined,
	input: {
		mode: "speech" | "typed";
		text: string;
		score: number;
		verdicts?: string;
	},
): ShadowingSentenceProgress {
	const clampedScore = Math.max(
		0,
		Math.min(100, Math.round(Number.isFinite(input.score) ? input.score : 0)),
	);
	const passed = clampedScore >= SHADOWING_PASS_SCORE;
	const best =
		prev?.best != null ? Math.max(prev.best, clampedScore) : clampedScore;
	const attempts = (prev?.attempts ?? 0) + 1;
	const status: ShadowingStatus =
		prev?.status === "pass" || passed ? "pass" : "retry";
	const cleanText = input.text.trim();
	return {
		status,
		best,
		attempts,
		last: {
			mode: input.mode,
			passed,
			score: clampedScore,
			...(cleanText ? { text: cleanText } : {}),
			...(input.verdicts ? { verdicts: input.verdicts } : {}),
		},
		scoring: SHADOWING_SCORING_VERSION,
		...(keepsLegacyPass(prev, best) ? { legacyPass: true as const } : {}),
	};
}

export function commitShadowingSelfAssessment(
	prev: ShadowingSentenceProgress | null | undefined,
	passed: boolean,
): ShadowingSentenceProgress {
	const attempts = (prev?.attempts ?? 0) + 1;
	const best = prev?.best ?? null;
	return {
		status: passed ? "pass" : "retry",
		best,
		attempts,
		last: {
			mode: "self",
			passed,
		},
		scoring: SHADOWING_SCORING_VERSION,
		...(keepsLegacyPass(prev, best) ? { legacyPass: true as const } : {}),
	};
}

/** Truncate without splitting a UTF-16 surrogate pair. */
function truncateUtf16Safe(input: string, maxLen: number): string {
	if (maxLen <= 0) return "";
	if (input.length <= maxLen) return input;
	let end = maxLen;
	const lastCode = input.charCodeAt(end - 1);
	const nextCode = input.charCodeAt(end);
	if (
		lastCode >= 0xd800 &&
		lastCode <= 0xdbff &&
		nextCode >= 0xdc00 &&
		nextCode <= 0xdfff
	) {
		end -= 1;
	}
	return input.slice(0, end);
}

function clampInt(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.max(min, Math.min(max, Math.round(value)));
}

/** Câu dài hơn mức này (tính bằng từ) nhường chỗ cho chữ nhận diện được. */
const MAX_SERIALIZED_VERDICTS = 300;

function buildWirePayload(
	progress: ShadowingSentenceProgress,
	textOverride?: string,
): WireShadowingProgressV1 {
	const status: "pass" | "retry" =
		progress.status === "pass" ? "pass" : "retry";
	const best = progress.best === null ? null : clampInt(progress.best, 0, 100);
	const attempts = Math.max(1, Math.round(progress.attempts));
	const lastMode: ShadowingMode = progress.last?.mode ?? "self";
	const lastPassed = progress.last?.passed ?? status === "pass";
	const wireLast: WireShadowingLast = {
		m: lastMode,
		p: lastPassed,
		...(progress.last?.score !== undefined
			? { sc: clampInt(progress.last.score, 0, 100) }
			: {}),
		...(progress.last?.verdicts &&
		progress.last.verdicts.length <= MAX_SERIALIZED_VERDICTS
			? { w: progress.last.verdicts }
			: {}),
		...(textOverride ? { t: textOverride } : {}),
	};
	return {
		v: SHADOWING_PROGRESS_VERSION,
		s: status,
		b: best,
		n: attempts,
		...(progress.scoring === undefined ? {} : { k: progress.scoring }),
		...(progress.legacyPass ? { bp: true as const } : {}),
		l: wireLast,
	};
}

/**
 * Serialize per-sentence progress to compact JSON v1 capped strictly at
 * `<= 500` UTF-16 code units AFTER JSON escaping (safe for `QUIZ_ANSWER_VALUE_MAX`).
 * Returns `""` when status is `todo` or attempts <= 0.
 */
export function serializeShadowingProgress(
	progress: ShadowingSentenceProgress,
): string {
	if (progress.status === "todo" || progress.attempts <= 0) {
		return "";
	}
	const rawText = progress.last?.text?.trim() ?? "";
	const withoutText = JSON.stringify(buildWirePayload(progress));
	if (!rawText) {
		return withoutText;
	}

	const initialCandidate = truncateUtf16Safe(rawText, 360);
	const initialWire = JSON.stringify(
		buildWirePayload(progress, initialCandidate),
	);
	if (initialWire.length <= SHADOWING_MAX_SERIALIZED_LENGTH) {
		return initialWire;
	}

	let lo = 0;
	let hi = initialCandidate.length;
	let bestWire = withoutText;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const sliced = truncateUtf16Safe(initialCandidate, mid);
		const candidateWire = JSON.stringify(
			buildWirePayload(progress, sliced || undefined),
		);
		if (candidateWire.length <= SHADOWING_MAX_SERIALIZED_LENGTH) {
			bestWire = candidateWire;
			lo = mid + 1;
		} else {
			hi = mid - 1;
		}
	}
	return bestWire;
}

function isValidMode(value: unknown): value is ShadowingMode {
	return value === "speech" || value === "typed" || value === "self";
}

function isValidScore(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value >= 0 &&
		value <= 100
	);
}

/** Strict parser returning `null` for blank, legacy (`"A"`), or corrupt values. */
export function parseShadowingProgress(
	raw: string | null | undefined,
): ShadowingSentenceProgress | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed.startsWith("{")) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object") return null;
	const record = parsed as Record<string, unknown>;
	if (record.v !== SHADOWING_PROGRESS_VERSION) return null;
	if (record.s !== "pass" && record.s !== "retry") return null;
	if (record.b !== null && !isValidScore(record.b)) return null;
	if (
		typeof record.n !== "number" ||
		!Number.isInteger(record.n) ||
		record.n < 1
	) {
		return null;
	}

	let last: ShadowingLastAttempt | null = null;
	if (record.l !== null && record.l !== undefined) {
		if (typeof record.l !== "object") return null;
		const lRec = record.l as Record<string, unknown>;
		if (!isValidMode(lRec.m) || typeof lRec.p !== "boolean") return null;
		if (lRec.sc !== undefined && !isValidScore(lRec.sc)) return null;
		if (lRec.t !== undefined && typeof lRec.t !== "string") return null;
		const verdicts =
			typeof lRec.w === "string" && /^[csm]+$/.test(lRec.w) ? lRec.w : null;
		last = {
			mode: lRec.m,
			passed: lRec.p,
			...(lRec.sc !== undefined ? { score: Math.round(lRec.sc) } : {}),
			...(lRec.t && lRec.t.length > 0 ? { text: lRec.t } : {}),
			...(verdicts ? { verdicts } : {}),
		};
	}

	return {
		status: record.s,
		best: record.b === null ? null : Math.round(record.b),
		attempts: record.n,
		last,
		...(record.k === SHADOWING_SCORING_VERSION
			? { scoring: SHADOWING_SCORING_VERSION }
			: {}),
		...(record.bp === true ? { legacyPass: true as const } : {}),
	};
}

export function summarizeShadowingProgress(
	totalCount: number,
	progressByIndex:
		| ReadonlyMap<number, ShadowingSentenceProgress | undefined>
		| Readonly<Record<number, ShadowingSentenceProgress | undefined>>,
): ShadowingProgressSummary {
	const safeTotal = Math.max(0, Math.floor(totalCount));
	let passedCount = 0;
	let retryCount = 0;
	let todoCount = 0;
	let totalAttempts = 0;
	let scoreSum = 0;
	let scoreCount = 0;
	const retryIndices: number[] = [];
	const weakIndices: number[] = [];
	const passScores = new Set<number | null>();

	const isMap = progressByIndex instanceof Map;
	const readEntry = (index: number): ShadowingSentenceProgress | undefined =>
		isMap
			? (
					progressByIndex as ReadonlyMap<
						number,
						ShadowingSentenceProgress | undefined
					>
				).get(index)
			: (
					progressByIndex as Readonly<
						Record<number, ShadowingSentenceProgress | undefined>
					>
				)[index];

	for (let i = 0; i < safeTotal; i += 1) {
		const p = readEntry(i);
		if (!p || p.status === "todo" || p.attempts <= 0) {
			todoCount += 1;
			weakIndices.push(i);
			continue;
		}
		totalAttempts += p.attempts;
		const passAt = shadowingPassScore(p);
		passScores.add(passAt);
		if (p.best !== null) {
			scoreSum += p.best;
			scoreCount += 1;
		}
		if (p.status === "pass") {
			passedCount += 1;
			if (p.best !== null && passAt !== null && p.best < passAt) {
				weakIndices.push(i);
			}
		} else {
			retryCount += 1;
			retryIndices.push(i);
			weakIndices.push(i);
		}
	}

	const [passScore = null] = passScores;
	return {
		totalCount: safeTotal,
		passedCount,
		retryCount,
		todoCount,
		practicedCount: passedCount + retryCount,
		totalAttempts,
		averageBest: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
		retryIndices,
		weakIndices,
		passScore: passScores.size === 1 ? passScore : null,
	};
}
