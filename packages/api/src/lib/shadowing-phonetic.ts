import {
	normalizeShadowingText,
	SHADOWING_PASS_SCORE,
	type ShadowingSentenceProgress,
	type ShadowingWordToken,
	scoreShadowingAttempt,
	tokenizeShadowingSentence,
} from "./shadowing";

/** Các cách đọc IPA của một từ, cách phổ biến đứng trước; `null` khi không có. */
export type ShadowingIpaLookup = (word: string) => readonly string[] | null;

/** Loại âm bị lệch; `null` khi lệch cả hai loại hoặc không xác định được. */
export type ShadowingMismatch = "vowel" | "consonant" | null;

/** Từ gần đúng khi khoảng cách phiên âm không quá mức này. */
export const SHADOWING_SIMILAR_DISTANCE = 0.34;

export interface ShadowingWordDetail {
	/** Vị trí của từ trong `tokens`. */
	index: number;
	expectedIpa: string;
	heard: string;
	heardIpa: string;
	reason: ShadowingMismatch;
}

export interface ShadowingPhoneticResult {
	score: number;
	passed: boolean;
	tokens: ShadowingWordToken[];
	/** Mỗi từ (không tính dấu câu) một ký tự: `c` đúng, `s` gần đúng, `m` chưa đúng. */
	verdicts: string;
	/** Chi tiết của các từ gần đúng. */
	details: ShadowingWordDetail[];
	/** Từ nghe được mà câu mẫu không có. */
	extras: string[];
}

const PHONE_PATTERN = /tʃ|dʒ|aɪ|aʊ|ɔɪ|eɪ|oʊ|\S/gu;
const VOWEL_PATTERN = /^[aeiouæɑɒɔəɛɜɪʊʌ]/u;
const MAX_GROUP = 3;
const MAX_GROUP_READINGS = 8;

/** Tách IPA thành âm vị. `ɜ`, `ʌ` và `ə` chỉ khác nhau ở trọng âm nên coi là một. */
export function splitPhones(ipa: string): string[] {
	return (
		ipa.replace(/[ˈˌː]/gu, "").replace(/[ɜʌ]/gu, "ə").match(PHONE_PATTERN) ?? []
	);
}

interface PhoneComparison {
	distance: number;
	reason: ShadowingMismatch;
}

function comparePhoneLists(
	expected: readonly string[],
	heard: readonly string[],
): PhoneComparison {
	const longest = Math.max(expected.length, heard.length);
	if (longest === 0) return { distance: 1, reason: null };
	const cols = heard.length + 1;
	// Mỗi chỗ lệch tốn EDIT. Thay nguyên âm bằng phụ âm tốn thêm 1, để khi bằng
	// nhau thì chọn cách ghép nêu được lý do.
	const EDIT = 1000;
	const costs = new Int32Array((expected.length + 1) * cols);
	const isVowel = (phone: string) => VOWEL_PATTERN.test(phone);
	const substitution = (left: string, right: string) =>
		left === right ? 0 : EDIT + (isVowel(left) === isVowel(right) ? 0 : 1);
	const at = (row: number, col: number) => costs[row * cols + col] ?? 0;
	for (let row = 0; row <= expected.length; row += 1) {
		for (let col = 0; col <= heard.length; col += 1) {
			if (row === 0 || col === 0) {
				costs[row * cols + col] = (row + col) * EDIT;
				continue;
			}
			costs[row * cols + col] = Math.min(
				at(row - 1, col - 1) +
					substitution(expected[row - 1] ?? "", heard[col - 1] ?? ""),
				at(row - 1, col) + EDIT,
				at(row, col - 1) + EDIT,
			);
		}
	}

	let vowels = 0;
	let consonants = 0;
	const note = (phone: string) => {
		if (isVowel(phone)) vowels += 1;
		else consonants += 1;
	};
	let row = expected.length;
	let col = heard.length;
	while (row > 0 || col > 0) {
		const left = expected[row - 1] ?? "";
		const right = heard[col - 1] ?? "";
		if (
			row > 0 &&
			col > 0 &&
			at(row, col) === at(row - 1, col - 1) + substitution(left, right)
		) {
			if (left !== right) {
				note(left);
				note(right);
			}
			row -= 1;
			col -= 1;
		} else if (row > 0 && at(row, col) === at(row - 1, col) + EDIT) {
			note(left);
			row -= 1;
		} else {
			note(right);
			col -= 1;
		}
	}
	const edits = Math.floor(at(expected.length, heard.length) / EDIT);
	return {
		distance: edits / longest,
		reason:
			vowels > 0 && consonants === 0
				? "vowel"
				: consonants > 0 && vowels === 0
					? "consonant"
					: null,
	};
}

/** So hai phiên âm: 0 là giống hệt, 1 là khác hoàn toàn. */
export function comparePhones(
	expectedIpa: string,
	heardIpa: string,
): PhoneComparison {
	return comparePhoneLists(splitPhones(expectedIpa), splitPhones(heardIpa));
}

interface Reading {
	ipa: string;
	phones: string[];
}

interface Word {
	text: string;
	readings: Reading[];
}

/** Một hoặc vài từ liền nhau được so như một khối. */
interface Group {
	size: number;
	text: string;
	letters: string;
	isInitials: boolean;
	readings: Reading[];
}

function readWords(
	normalized: string,
	raw: string,
	lookupIpa: ShadowingIpaLookup | null,
): Word[] {
	const parts = normalized.split(" ").filter(Boolean);
	return parts.map((part) => {
		const ipa =
			lookupIpa?.(part) ?? (parts.length === 1 ? lookupIpa?.(raw) : null) ?? [];
		return {
			text: part,
			readings: ipa.map((reading) => ({
				ipa: reading,
				phones: splitPhones(reading),
			})),
		};
	});
}

function joinReadings(left: Reading[], right: Reading[]): Reading[] {
	const joined: Reading[] = [];
	for (const a of left) {
		for (const b of right) {
			if (joined.length >= MAX_GROUP_READINGS) return joined;
			// Hai âm giống nhau ở chỗ nối đọc thành một: `can not` và `cannot`.
			const overlap = a.phones.at(-1) === b.phones[0] ? 1 : 0;
			joined.push({
				ipa: `${a.ipa} ${b.ipa}`,
				phones: [...a.phones, ...b.phones.slice(overlap)],
			});
		}
	}
	return joined;
}

/** `groups[i][k]` là khối gồm `k + 1` từ bắt đầu từ từ thứ `i`. */
function buildGroups(words: readonly Word[]): Group[][] {
	return words.map((first, start) => {
		const letters = (text: string) => text.replace(/^'+|'+$/g, "");
		const groups: Group[] = [
			{
				size: 1,
				text: first.text,
				letters: letters(first.text),
				isInitials: first.text.length === 1,
				readings: first.readings,
			},
		];
		for (let size = 2; size <= MAX_GROUP; size += 1) {
			const next = words[start + size - 1];
			const previous = groups[size - 2];
			if (!next || !previous) break;
			groups.push({
				size,
				text: `${previous.text} ${next.text}`,
				letters: previous.letters + letters(next.text),
				isInitials: previous.isInitials && next.text.length === 1,
				readings: joinReadings(previous.readings, next.readings),
			});
		}
		return groups;
	});
}

interface GroupMatch extends PhoneComparison {
	verdict: "c" | "s";
	expectedIpa: string;
	heardIpa: string;
}

function matchGroups(target: Group, spoken: Group): GroupMatch | null {
	const sameLetters = target.letters === spoken.letters;
	let best: GroupMatch | null = null;
	for (const expected of target.readings) {
		for (const heard of spoken.readings) {
			const longest = Math.max(expected.phones.length, heard.phones.length);
			const gap = Math.abs(expected.phones.length - heard.phones.length);
			// Chỉ riêng chênh lệch độ dài đã vượt ngưỡng thì khỏi so từng âm.
			const compared: PhoneComparison =
				gap > longest * SHADOWING_SIMILAR_DISTANCE
					? { distance: 1, reason: null }
					: comparePhoneLists(expected.phones, heard.phones);
			if (!best || compared.distance < best.distance) {
				best = {
					...compared,
					verdict: compared.distance === 0 ? "c" : "s",
					expectedIpa: expected.ipa,
					heardIpa: heard.ipa,
				};
			}
		}
	}
	const exact: GroupMatch = {
		verdict: "c",
		distance: 0,
		reason: null,
		expectedIpa: best?.expectedIpa ?? "",
		heardIpa: best?.heardIpa ?? "",
	};
	const isSingle = target.size === 1 && spoken.size === 1;
	// `U.S.` hay được nhận diện thành `US`, mà `us` là một từ đọc khác hẳn.
	const sameInitials =
		sameLetters &&
		((target.size > 1 && target.isInitials) ||
			(spoken.size > 1 && spoken.isInitials));
	if (sameInitials || (isSingle && sameLetters)) return exact;
	if (!best) {
		// Gõ thiếu dấu nháy (`ive`) thì từ đó không có phiên âm để so.
		const bare = (text: string) => text.replace(/'/g, "");
		return bare(target.letters) === bare(spoken.letters) ? exact : null;
	}
	if (best.distance > SHADOWING_SIMILAR_DISTANCE) return null;
	if (sameLetters || best.verdict === "c") return exact;
	// Nhiều từ mẫu ghép lại mà chỉ gần đúng thì không biết từ nào bị lệch.
	return target.size === 1 ? best : null;
}

// Thứ tự ưu tiên khi ghép: tổng điểm, số từ đúng, khoảng cách nhỏ, ít từ bị gộp.
const POINT_WEIGHT = 1e11;
const CORRECT_WEIGHT = 1e8;
const DISTANCE_WEIGHT = 1e5;

interface Step {
	targetSize: number;
	spokenSize: number;
	match: GroupMatch | null;
}

function matchValue(target: Group, spoken: Group, match: GroupMatch): number {
	const grouped =
		target.size + spoken.size === 2 ? 0 : target.size + spoken.size;
	return (
		target.size * (match.verdict === "c" ? 2 : 1) * POINT_WEIGHT +
		(match.verdict === "c" ? target.size : 0) * CORRECT_WEIGHT -
		Math.round(match.distance * 100) * DISTANCE_WEIGHT -
		grouped
	);
}

function alignWords(target: readonly Word[], spoken: readonly Word[]): Step[] {
	const targetGroups = buildGroups(target);
	const spokenGroups = buildGroups(spoken);
	const cols = spoken.length + 1;
	const values = new Float64Array((target.length + 1) * cols);
	const best: (Step | undefined)[] = new Array(values.length);
	const known = new Map<string, GroupMatch | null>();
	const matchOnce = (left: Group, right: Group) => {
		const key = `${left.text}|${right.text}`;
		const found = known.get(key);
		if (found !== undefined) return found;
		const match = matchGroups(left, right);
		known.set(key, match);
		return match;
	};
	const value = (row: number, col: number) => values[row * cols + col] ?? 0;

	for (let row = target.length - 1; row >= 0; row -= 1) {
		for (let col = spoken.length - 1; col >= 0; col -= 1) {
			let top = Number.NEGATIVE_INFINITY;
			let step: Step | undefined;
			const consider = (candidate: number, next: Step) => {
				if (candidate <= top) return;
				top = candidate;
				step = next;
			};
			for (const targetGroup of targetGroups[row] ?? []) {
				for (const spokenGroup of spokenGroups[col] ?? []) {
					const match = matchOnce(targetGroup, spokenGroup);
					if (!match) continue;
					consider(
						matchValue(targetGroup, spokenGroup, match) +
							value(row + targetGroup.size, col + spokenGroup.size),
						{
							targetSize: targetGroup.size,
							spokenSize: spokenGroup.size,
							match,
						},
					);
				}
			}
			consider(value(row, col + 1), {
				targetSize: 0,
				spokenSize: 1,
				match: null,
			});
			consider(value(row + 1, col), {
				targetSize: 1,
				spokenSize: 0,
				match: null,
			});
			values[row * cols + col] = top;
			best[row * cols + col] = step;
		}
	}

	const steps: Step[] = [];
	let row = 0;
	let col = 0;
	while (row < target.length || col < spoken.length) {
		const step = best[row * cols + col] ?? {
			targetSize: row < target.length ? 1 : 0,
			spokenSize: row < target.length ? 0 : 1,
			match: null,
		};
		steps.push(step);
		row += step.targetSize;
		col += step.spokenSize;
	}
	return steps;
}

/**
 * Chấm chữ nhận diện được so với câu mẫu theo phiên âm. Từ không có phiên âm
 * (hoặc khi `lookupIpa` là `null`) được so theo chữ. Từ thừa không trừ điểm.
 */
export function scoreShadowingPhonetic(
	targetEn: string,
	spoken: string,
	lookupIpa: ShadowingIpaLookup | null,
): ShadowingPhoneticResult {
	const fold = (text: string) =>
		text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
	const tokens = tokenizeShadowingSentence(targetEn);
	const targetWords: Word[] = [];
	const ownerByWord: number[] = [];
	const displayWords: ShadowingWordToken[] = [];
	for (const token of tokens) {
		// Nơi tô màu cũng bỏ các token này, nên hai bên phải đếm từ như nhau.
		if (token.isPunctuationOnly) continue;
		const words = readWords(
			normalizeShadowingText(fold(token.raw)),
			token.raw,
			lookupIpa,
		);
		if (words.length === 0) continue;
		for (const word of words) {
			targetWords.push(word);
			ownerByWord.push(displayWords.length);
		}
		displayWords.push(token);
	}
	const spokenWords = fold(spoken)
		.split(/\s+/)
		.flatMap((raw) => readWords(normalizeShadowingText(raw), raw, lookupIpa));

	if (displayWords.length === 0) {
		const passed = spokenWords.length > 0;
		return {
			score: passed ? 100 : 0,
			passed,
			tokens,
			verdicts: "",
			details: [],
			extras: [],
		};
	}

	const verdictsByDisplay: ("c" | "s" | "m")[] = displayWords.map(() => "c");
	const matchesByDisplay: { match: GroupMatch; heard: string }[][] =
		displayWords.map(() => []);
	const extras: string[] = [];
	let row = 0;
	let col = 0;
	for (const { targetSize, spokenSize, match } of alignWords(
		targetWords,
		spokenWords,
	)) {
		const heard = spokenWords
			.slice(col, col + spokenSize)
			.map((word) => word.text)
			.join(" ");
		if (targetSize === 0) extras.push(heard);
		for (let offset = 0; offset < targetSize; offset += 1) {
			const owner = ownerByWord[row + offset] ?? 0;
			if (!match) verdictsByDisplay[owner] = "m";
			else if (match.verdict === "s" && verdictsByDisplay[owner] === "c") {
				verdictsByDisplay[owner] = "s";
			}
			if (match && (offset === 0 || ownerByWord[row + offset - 1] !== owner)) {
				matchesByDisplay[owner]?.push({ match, heard });
			}
		}
		row += targetSize;
		col += spokenSize;
	}

	const details: ShadowingWordDetail[] = [];
	displayWords.forEach((token, position) => {
		if (verdictsByDisplay[position] !== "s") return;
		const parts = matchesByDisplay[position] ?? [];
		const reasons = new Set(
			parts
				.filter((part) => part.match.verdict === "s")
				.map((part) => part.match.reason),
		);
		const [reason = null] = reasons;
		details.push({
			index: token.index,
			expectedIpa: parts.map((part) => part.match.expectedIpa).join(" "),
			heard: parts.map((part) => part.heard).join(" "),
			heardIpa: parts.map((part) => part.match.heardIpa).join(" "),
			reason: reasons.size === 1 ? reason : null,
		});
	});

	const points = verdictsByDisplay.reduce(
		(sum, verdict) => sum + (verdict === "c" ? 1 : verdict === "s" ? 0.5 : 0),
		0,
	);
	const score = Math.round((points / displayWords.length) * 100);
	return {
		score,
		passed: score >= SHADOWING_PASS_SCORE,
		tokens,
		verdicts: verdictsByDisplay.join(""),
		details,
		extras,
	};
}

export type ShadowingWordVerdict = "correct" | "similar" | "missing";

export interface ShadowingVerdictView {
	/** Trạng thái theo vị trí từ trong câu; dấu câu đứng riêng không có mặt. */
	byIndex: ReadonlyMap<number, ShadowingWordVerdict>;
	details: ShadowingWordDetail[];
	extras: string[];
}

const VERDICT_BY_CODE: Record<string, ShadowingWordVerdict> = {
	c: "correct",
	s: "similar",
	m: "missing",
};

/**
 * Trạng thái từng từ của lượt gần nhất, để tô màu. Lượt cũ được chấm lại bằng cách
 * chấm cũ; lượt mới đọc phán quyết đã lưu nên màu luôn khớp điểm, kể cả khi chưa
 * có phiên âm. `lookupIpa` chỉ dùng để giải thích các từ gần đúng. Trả `null` khi
 * lượt đó không có chữ để tô (tự đánh giá).
 */
export function readShadowingVerdicts(
	targetEn: string,
	progress: ShadowingSentenceProgress | null | undefined,
	lookupIpa: ShadowingIpaLookup | null,
): ShadowingVerdictView | null {
	const last = progress?.last;
	if (!progress || !last || last.mode === "self") return null;
	const text = last.text ?? "";
	if (progress.scoring === undefined) {
		if (!text) return null;
		const legacy = scoreShadowingAttempt(targetEn, text);
		const matched = new Set(legacy.matchedIndices);
		return {
			byIndex: new Map(
				legacy.tokens
					.filter((token) => !token.isPunctuationOnly)
					.map((token) => [
						token.index,
						matched.has(token.index) ? "correct" : "missing",
					]),
			),
			details: [],
			extras: [],
		};
	}
	if (!text && !last.verdicts) return null;
	const scored = scoreShadowingPhonetic(targetEn, text, lookupIpa);
	const words = scored.tokens.filter((token) => !token.isPunctuationOnly);
	const verdicts =
		last.verdicts?.length === words.length ? last.verdicts : scored.verdicts;
	const byIndex = new Map(
		words.map((token, position) => [
			token.index,
			VERDICT_BY_CODE[verdicts[position] ?? "m"] ?? "missing",
		]),
	);
	return {
		byIndex,
		// Chữ có thể đã bị cắt và phiên âm có thể đã đổi, nên chỉ giải thích những từ
		// mà lần tính lại cho cùng phán quyết.
		details: scored.details.filter(
			(detail) => byIndex.get(detail.index) === "similar",
		),
		extras: verdicts === scored.verdicts ? scored.extras : [],
	};
}
