import {
	SPEAKING_GRAMMAR_ISSUES_MAX,
	SPEAKING_IDEA_SUGGESTIONS_MAX,
	type SpeakingGrammarIssue,
	type SpeakingIdeaSuggestion,
} from "../contracts";

/**
 * Pure TypeScript helpers cho Transcript Speaking, Highlight Ngữ pháp & Mở rộng Ý.
 * Dùng chung giữa Server (`apps/server`) và Web (`apps/web`), không phụ thuộc DOM/Node/Cloudflare.
 */

function overlapsTaken(
	taken: ReadonlyArray<readonly [number, number]>,
	start: number,
	end: number,
): boolean {
	return taken.some(([ts, te]) => start < te && ts < end);
}

/** Kiểm tra khoảng `[start, end)` có chồng lên bất kỳ mục đã định vị nào không. */
export function overlapsSpeakingSpan(
	items: ReadonlyArray<{
		id?: string;
		start: number | null;
		end: number | null;
	}>,
	start: number,
	end: number,
	ignoreId?: string,
): number | null {
	for (let i = 0; i < items.length; i += 1) {
		const item = items[i];
		if (!item || item.id === ignoreId) continue;
		if (item.start === null || item.end === null) continue;
		if (start < item.end && item.start < end) {
			return i + 1;
		}
	}
	return null;
}

function sortBySpeakingStart<T extends { start: number | null }>(
	items: ReadonlyArray<T>,
): T[] {
	return items
		.map((item, i) => ({ item, i }))
		.sort((a, b) => {
			const as = a.item.start ?? Number.POSITIVE_INFINITY;
			const bs = b.item.start ?? Number.POSITIVE_INFINITY;
			return as === bs ? a.i - b.i : as - bs;
		})
		.map(({ item }) => item);
}

function capPreservingTeacher<
	T extends { source: "ai" | "teacher"; start: number | null },
>(items: ReadonlyArray<T>, max: number): T[] {
	const teacherItems: T[] = [];
	const aiItems: T[] = [];
	for (const item of items) {
		if (item.source === "teacher") {
			teacherItems.push(item);
		} else {
			aiItems.push(item);
		}
	}
	const keptTeacher = teacherItems.slice(0, max);
	const keptAi = aiItems.slice(0, Math.max(0, max - keptTeacher.length));
	return sortBySpeakingStart([...keptTeacher, ...keptAi]);
}

function locateQuotes<T extends { start: number | null; end: number | null }>(
	transcript: string,
	items: ReadonlyArray<T>,
	getQuote: (item: T) => string | null,
): T[] {
	const taken: Array<[number, number]> = [];
	const lower = transcript.toLowerCase();
	// Hạ chữ thường có thể đổi độ dài chuỗi (vd "İ" → "i̇"), làm lệch offset UTF-16.
	const lowerSafe = lower.length === transcript.length;

	const find = (quote: string): [number, number] | null => {
		const lowerQuote = quote.toLowerCase();
		const passes: Array<readonly [string, string]> = [[transcript, quote]];
		if (lowerSafe && lowerQuote.length === quote.length) {
			passes.push([lower, lowerQuote]);
		}
		for (const [hay, needle] of passes) {
			let from = 0;
			while (from <= hay.length) {
				const idx = hay.indexOf(needle, from);
				if (idx < 0) break;
				const end = idx + needle.length;
				if (!overlapsTaken(taken, idx, end)) return [idx, end];
				from = idx + 1;
			}
		}
		return null;
	};

	const located = items.map((item) => {
		const rawQuote = getQuote(item);
		if (rawQuote === null || rawQuote.trim().length === 0) {
			return { ...item, start: null, end: null };
		}
		const { start, end } = item;
		if (
			start !== null &&
			end !== null &&
			start >= 0 &&
			end > start &&
			end <= transcript.length &&
			transcript.slice(start, end) === rawQuote &&
			!overlapsTaken(taken, start, end)
		) {
			taken.push([start, end]);
			return item;
		}
		const hit = find(rawQuote);
		if (hit) taken.push(hit);
		return {
			...item,
			start: hit?.[0] ?? null,
			end: hit?.[1] ?? null,
		};
	});

	return sortBySpeakingStart(located);
}

/**
 * Định vị các lỗi ngữ pháp trên `transcript` bằng UTF-16 offsets không chồng lấn,
 * ưu tiên giữ offset hợp lệ sẵn có → khớp chính xác → khớp không phân biệt hoa/thường.
 */
export function locateSpeakingGrammarIssues(
	transcript: string,
	issues: ReadonlyArray<SpeakingGrammarIssue>,
): SpeakingGrammarIssue[] {
	return locateQuotes(transcript, issues, (issue) => issue.quote);
}

/**
 * Định vị các gợi ý mở rộng ý có `targetQuote !== null` trên `transcript`.
 * Không chồng lấn giữa các mục `idea` với nhau, cho phép giao/lồng với `grammarIssues`.
 */
export function locateSpeakingIdeaSuggestions(
	transcript: string,
	ideas: ReadonlyArray<SpeakingIdeaSuggestion>,
): SpeakingIdeaSuggestion[] {
	return locateQuotes(transcript, ideas, (idea) => idea.targetQuote);
}

/**
 * Hợp nhất khi "Phân tích lại" (`mode === "reanalyze"`):
 * giữ nguyên toàn bộ mục `source === "teacher"`, ưu tiên định vị span giáo viên trước
 * rồi mới ghép thêm các mục `source === "ai"` không chồng lấn hoặc trùng lặp.
 */
export function mergeTeacherAndAiGrammarIssues(
	transcript: string,
	teacherIssues: ReadonlyArray<SpeakingGrammarIssue>,
	aiIssues: ReadonlyArray<SpeakingGrammarIssue>,
): SpeakingGrammarIssue[] {
	const preserved = teacherIssues.filter((item) => item.source === "teacher");
	const locatedTeacher = locateSpeakingGrammarIssues(transcript, preserved);
	const teacherTaken: Array<[number, number]> = locatedTeacher
		.filter(
			(item): item is SpeakingGrammarIssue & { start: number; end: number } =>
				item.start !== null && item.end !== null,
		)
		.map((item) => [item.start, item.end]);
	const teacherQuotesLower = new Set(
		locatedTeacher.map((item) => item.quote.trim().toLowerCase()),
	);
	const teacherIds = new Set(locatedTeacher.map((item) => item.id));

	const candidateAi = aiIssues
		.filter((item) => item.source === "ai" && !teacherIds.has(item.id))
		.filter((item) => !teacherQuotesLower.has(item.quote.trim().toLowerCase()));

	const locatedCombined = locateSpeakingGrammarIssues(transcript, [
		...locatedTeacher,
		...candidateAi,
	]);

	// Loại bỏ các mục AI bị chồng lên span của giáo viên hoặc không định vị được trên transcript.
	const filtered = locatedCombined.filter((item) => {
		if (item.source === "teacher") return true;
		if (item.start === null || item.end === null) return false;
		return !overlapsTaken(teacherTaken, item.start, item.end);
	});

	return capPreservingTeacher(filtered, SPEAKING_GRAMMAR_ISSUES_MAX);
}

/**
 * Hợp nhất danh sách Idea khi "Phân tích lại" (`mode === "reanalyze"`):
 * giữ nguyên toàn bộ mục `source === "teacher"`, ưu tiên định vị span giáo viên trước
 * rồi ghép các mục `source === "ai"` mới không trùng tiêu đề / không overlap span ý tưởng.
 */
export function mergeTeacherAndAiIdeaSuggestions(
	transcript: string,
	teacherIdeas: ReadonlyArray<SpeakingIdeaSuggestion>,
	aiIdeas: ReadonlyArray<SpeakingIdeaSuggestion>,
): SpeakingIdeaSuggestion[] {
	const preserved = teacherIdeas.filter((item) => item.source === "teacher");
	const locatedTeacher = locateSpeakingIdeaSuggestions(transcript, preserved);
	const teacherTaken: Array<[number, number]> = locatedTeacher
		.filter(
			(item): item is SpeakingIdeaSuggestion & { start: number; end: number } =>
				item.start !== null && item.end !== null,
		)
		.map((item) => [item.start, item.end]);
	const teacherTitlesLower = new Set(
		locatedTeacher.map((item) => item.title.trim().toLowerCase()),
	);
	const teacherIds = new Set(locatedTeacher.map((item) => item.id));

	const candidateAi = aiIdeas
		.filter((item) => item.source === "ai" && !teacherIds.has(item.id))
		.filter((item) => !teacherTitlesLower.has(item.title.trim().toLowerCase()))
		.filter((item) => {
			if (
				item.start !== null &&
				item.end !== null &&
				overlapsTaken(teacherTaken, item.start, item.end)
			) {
				return false;
			}
			if (item.targetQuote !== null) {
				const [solo] = locateSpeakingIdeaSuggestions(transcript, [
					{ ...item, start: null, end: null },
				]);
				if (
					solo &&
					solo.start !== null &&
					solo.end !== null &&
					overlapsTaken(teacherTaken, solo.start, solo.end)
				) {
					return false;
				}
			}
			return true;
		});

	const locatedCombined = locateSpeakingIdeaSuggestions(transcript, [
		...locatedTeacher,
		...candidateAi,
	]);

	const filtered = locatedCombined.filter((item) => {
		if (item.source === "teacher") return true;
		if (item.start !== null && item.end !== null) {
			return !overlapsTaken(teacherTaken, item.start, item.end);
		}
		return true;
	});

	return capPreservingTeacher(filtered, SPEAKING_IDEA_SUGGESTIONS_MAX);
}

export interface SpeakingTranscriptSegment {
	start: number;
	end: number;
	text: string;
	grammar: { issue: SpeakingGrammarIssue; n: number } | null;
	idea: { idea: SpeakingIdeaSuggestion; n: number } | null;
	overlap: boolean;
	grammarEnd: { issue: SpeakingGrammarIssue; n: number; at: number } | null;
	ideaEnd: { idea: SpeakingIdeaSuggestion; n: number; at: number } | null;
}

/**
 * Chia `transcript` thành các phân đoạn atomic dựa trên ranh giới `[start, end)`
 * của cả `grammarIssues` và `ideaSuggestions`, hỗ trợ giao cắt khác loại (`overlap = true`)
 * đồng thời giữ 100% chuỗi gốc khi nối `seg.text`.
 */
export function segmentSpeakingTranscript(
	transcript: string,
	grammarIssues: ReadonlyArray<SpeakingGrammarIssue>,
	ideaSuggestions: ReadonlyArray<SpeakingIdeaSuggestion> = [],
): SpeakingTranscriptSegment[] {
	if (transcript.length === 0) return [];

	const grammarRanges: Array<{
		issue: SpeakingGrammarIssue;
		n: number;
		start: number;
		end: number;
	}> = [];
	const grammarTaken: Array<[number, number]> = [];
	grammarIssues.forEach((issue, index) => {
		const { start, end } = issue;
		if (
			start === null ||
			end === null ||
			!Number.isInteger(start) ||
			!Number.isInteger(end) ||
			start < 0 ||
			end <= start ||
			end > transcript.length ||
			overlapsTaken(grammarTaken, start, end)
		) {
			return;
		}
		grammarTaken.push([start, end]);
		grammarRanges.push({ issue, n: index + 1, start, end });
	});

	const ideaRanges: Array<{
		idea: SpeakingIdeaSuggestion;
		n: number;
		start: number;
		end: number;
	}> = [];
	const ideaTaken: Array<[number, number]> = [];
	ideaSuggestions.forEach((idea, index) => {
		const { start, end } = idea;
		if (
			start === null ||
			end === null ||
			!Number.isInteger(start) ||
			!Number.isInteger(end) ||
			start < 0 ||
			end <= start ||
			end > transcript.length ||
			overlapsTaken(ideaTaken, start, end)
		) {
			return;
		}
		ideaTaken.push([start, end]);
		ideaRanges.push({ idea, n: index + 1, start, end });
	});

	const boundarySet = new Set<number>([0, transcript.length]);
	for (const g of grammarRanges) {
		boundarySet.add(g.start);
		boundarySet.add(g.end);
	}
	for (const id of ideaRanges) {
		boundarySet.add(id.start);
		boundarySet.add(id.end);
	}
	const boundaries = [...boundarySet].sort((a, b) => a - b);

	const segments: SpeakingTranscriptSegment[] = [];
	for (let i = 0; i < boundaries.length - 1; i += 1) {
		const start = boundaries[i];
		const end = boundaries[i + 1];
		if (start === undefined || end === undefined || end <= start) continue;

		const g =
			grammarRanges.find((item) => item.start <= start && end <= item.end) ??
			null;
		const id =
			ideaRanges.find((item) => item.start <= start && end <= item.end) ?? null;

		segments.push({
			start,
			end,
			text: transcript.slice(start, end),
			grammar: g ? { issue: g.issue, n: g.n } : null,
			idea: id ? { idea: id.idea, n: id.n } : null,
			overlap: g !== null && id !== null,
			grammarEnd:
				g !== null && g.end === end
					? { issue: g.issue, n: g.n, at: g.end }
					: null,
			ideaEnd:
				id !== null && id.end === end
					? { idea: id.idea, n: id.n, at: id.end }
					: null,
		});
	}

	return segments;
}

/** Định dạng đoạn text chèn vào `#grade-feedback` từ thẻ Lỗi ngữ pháp (`ux-spec.md` §3.4). */
export function formatSpeakingGrammarFeedback(
	issue: Pick<SpeakingGrammarIssue, "quote" | "correction" | "explanation">,
): string {
	const quote = issue.quote.trim();
	const correction = issue.correction.trim();
	const explanation = issue.explanation.trim();

	if (correction && explanation) {
		return `- Ngữ pháp: "${quote}" → "${correction}" (${explanation})`;
	}
	if (correction) {
		return `- Ngữ pháp: "${quote}" → "${correction}"`;
	}
	return `- Ngữ pháp ("${quote}"): ${explanation}`;
}

/** Định dạng đoạn text chèn vào `#grade-feedback` từ thẻ Mở rộng ý (`ux-spec.md` §3.4). */
export function formatSpeakingIdeaFeedback(
	idea: Pick<SpeakingIdeaSuggestion, "title" | "suggestion" | "samplePhrase">,
): string {
	const title = idea.title.trim();
	const suggestion = idea.suggestion.trim();
	const samplePhrase = idea.samplePhrase.trim();

	if (samplePhrase) {
		return `- Mở rộng ý (${title}): ${suggestion}\n  Mẫu câu gợi ý: "${samplePhrase}"`;
	}
	return `- Mở rộng ý (${title}): ${suggestion}`;
}
