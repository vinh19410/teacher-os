import {
	ASSIGNMENT_PART_TYPES,
	type AssignmentPromptCreate,
	type AssignmentQuestion,
	answerKindByType,
	assignmentPromptCreateSchema,
	isImageBasedType,
	isOptionBankable,
	otherPartOf,
	quizTypeDisplay,
} from "@teacher-os/api/contracts";
import { CLASSIFY_TYPE } from "@teacher-os/api/lib/classify";
import {
	CLOZE_EDITOR_TYPES,
	inferQuestionTypes,
} from "@teacher-os/api/lib/infer-question-types";
import {
	guardIntroMarkers,
	splitQuizIntro,
} from "@teacher-os/api/lib/quiz-intro-sections";
import { buildQuizParts, type QuizPart } from "@teacher-os/api/lib/quiz-parts";
import {
	collapseWhitespace,
	htmlToPlainText,
	isEmptyRichText,
} from "@teacher-os/api/rich-text";
import { TABLECOMP_TYPE } from "@teacher-os/ui/lib/cloze";
import { renumberInlineMarkers } from "@teacher-os/ui/lib/inline-instruction";
import {
	COMPLETION_TYPE_REGEX,
	deduplicateGroupIntroPreamble,
	isEffectivelyEmptyInstruction,
	resolvePartInstruction,
	scopeFlattenedOptionBank,
} from "@teacher-os/ui/lib/quiz-instruction";
import {
	inlineEligibleQuestions,
	resolveQuizPaperInline,
} from "@teacher-os/ui/lib/quiz-paper-inline";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { looksLikeHtml, normalizeLegacyRichText } from "@/lib/rich-text-legacy";
import { buildDuplicatePromptPayload } from "./assignment-bank-helpers";
import { missingRequirementsForPrompt } from "./new-assignment-helpers";

const SKILL = "reading";
const QUESTION_MAX = 40;
const RICH_TEXT_MAX = 2000;
/** Giới hạn tính cả thẻ định dạng, khớp mặc định của `richTextField`. */
const RICH_TEXT_RAW_MAX = RICH_TEXT_MAX * 2.5;
const TITLE_MAX = 200;
/** Tỉ lệ cụm ba từ liên tiếp trùng nhau để coi hai bài đọc là một. */
const SIMILAR_PASSAGE_MIN = 0.85;
const DIFF_WORDS_MAX = 8;

export interface MergedGroup {
	promptId: string;
	typeLabel: string;
	start: number;
	end: number;
}

export type MergeResult =
	| {
			ok: true;
			payload: AssignmentPromptCreate;
			groups: MergedGroup[];
			/** Điều giáo viên nên biết trước khi tạo; không chặn. */
			notices: string[];
	  }
	| { ok: false; error: string };

export interface MergeCandidate {
	prompt: AssignmentPrompt;
	match: "same" | "similar";
}

const nameOf = (prompt: AssignmentPrompt) =>
	`“${prompt.title.trim() || "Chưa đặt tên đề"}”`;
const plainLength = (html: string) =>
	collapseWhitespace(htmlToPlainText(html)).length;

// ---------------------------------------------------------------------------
// Bài đọc
// ---------------------------------------------------------------------------

function passageWords(prompt: AssignmentPrompt): string[] {
	return (
		htmlToPlainText(prompt.passage ?? "")
			.normalize("NFKC")
			.match(/[\p{L}\p{N}]+/gu) ?? []
	);
}

function countOf(values: readonly string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
	return counts;
}

/** Cụm ba từ giữ được thứ tự, nên bài dùng cùng vốn từ không bị coi là một. */
function trigrams(words: readonly string[]): string[] {
	if (words.length < 3) return [words.join(" ")];
	return words
		.slice(2)
		.map((_, index) => words.slice(index, index + 3).join(" "));
}

function similarity(a: readonly string[], b: readonly string[]): number {
	const [shorter, longer] = [a.length, b.length].sort((x, y) => x - y);
	if (!shorter || !longer || shorter / longer < SIMILAR_PASSAGE_MIN) return 0;
	const left = trigrams(a);
	const right = trigrams(b);
	const remaining = countOf(right);
	let shared = 0;
	for (const gram of left) {
		const count = remaining.get(gram) ?? 0;
		if (count === 0) continue;
		remaining.set(gram, count - 1);
		shared += 1;
	}
	return shared / Math.max(left.length, right.length);
}

const lower = (words: readonly string[]) =>
	words.map((word) => word.toLowerCase());

/** Bài có đủ bài đọc và câu hỏi để đem gộp. */
export function canMergePrompt(prompt: AssignmentPrompt): boolean {
	return (
		prompt.skill === SKILL &&
		(prompt.questions?.length ?? 0) > 0 &&
		!isEmptyRichText(prompt.passage ?? "")
	);
}

/** Các bài Reading dùng chung bài đọc với `anchor`, bài trùng hẳn đứng trước. */
export function findMergeCandidates(
	anchor: AssignmentPrompt,
	prompts: readonly AssignmentPrompt[],
): MergeCandidate[] {
	if (!canMergePrompt(anchor)) return [];
	const anchorWords = lower(passageWords(anchor));
	const anchorText = anchorWords.join(" ");
	const same: MergeCandidate[] = [];
	const similar: MergeCandidate[] = [];
	for (const prompt of prompts) {
		if (prompt.id === anchor.id || !canMergePrompt(prompt)) continue;
		const words = lower(passageWords(prompt));
		if (words.join(" ") === anchorText) same.push({ prompt, match: "same" });
		else if (similarity(anchorWords, words) >= SIMILAR_PASSAGE_MIN)
			similar.push({ prompt, match: "similar" });
	}
	return [...same, ...similar];
}

/** Hai bài có cùng bài đọc, không kể chữ hoa và định dạng. */
export function hasSamePassage(
	first: AssignmentPrompt,
	second: AssignmentPrompt,
): boolean {
	return (
		lower(passageWords(first)).join(" ") ===
		lower(passageWords(second)).join(" ")
	);
}

/** Vài từ chỉ có ở một trong hai bài đọc; rỗng cả hai khi bài đọc trùng nhau. */
export function passageWordDiff(
	first: AssignmentPrompt,
	second: AssignmentPrompt,
): { onlyFirst: string[]; onlySecond: string[] } {
	const a = passageWords(first);
	const b = passageWords(second);
	const only = (words: string[], other: string[]) => {
		const remaining = countOf(lower(other));
		return words
			.filter((word) => {
				const key = word.toLowerCase();
				const count = remaining.get(key) ?? 0;
				if (count > 0) remaining.set(key, count - 1);
				return count === 0;
			})
			.slice(0, DIFF_WORDS_MAX);
	};
	return { onlyFirst: only(a, b), onlySecond: only(b, a) };
}

/** Câu Matching Headings/Information trỏ tới nhãn đoạn, nên bài đọc đi kèm
 * chúng là bản có đủ nhãn. */
export function defaultPassageId(
	prompts: readonly AssignmentPrompt[],
): string | undefined {
	const usesParagraphLabels = (prompt: AssignmentPrompt) =>
		[prompt.type, ...(prompt.questions ?? []).map((item) => item.type)].some(
			(type) => type === "headings" || type === "info",
		);
	return (prompts.find(usesParagraphLabels) ?? prompts[0])?.id;
}

/** Hai bài có câu hỏi giống hệt nhau, ví dụ bài gộp và một bài gốc của nó. */
export function sharesQuestions(
	first: AssignmentPrompt,
	second: AssignmentPrompt,
): boolean {
	const key = (item: AssignmentQuestion) =>
		`${collapseWhitespace(item.stem).toLowerCase()}|${item.answer.trim()}`;
	const seen = new Set((first.questions ?? []).map(key));
	return (second.questions ?? []).some((item) => seen.has(key(item)));
}

export function suggestMergedTitle(
	prompts: readonly AssignmentPrompt[],
): string {
	const titles = prompts.map((prompt) => prompt.title.trim());
	const bases = titles.map((title) => title.replace(/\s*\([^()]*\)$/, ""));
	const shared = bases[0] && bases.every((base) => base === bases[0]);
	return ((shared ? bases[0] : titles[0]) ?? "").slice(0, TITLE_MAX);
}

// ---------------------------------------------------------------------------
// Nhóm câu và hướng dẫn
// ---------------------------------------------------------------------------

/** Mỗi dòng chữ thuần thành một `<p>`, để dòng "Questions X–Y" và phần hướng
 * dẫn của nhóm là các khối riêng. */
function introToHtml(intro: string): string {
	if (!intro.trim() || looksLikeHtml(intro)) return intro;
	return intro
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => `<p>${normalizeLegacyRichText(line.trim())}</p>`)
		.join("");
}

interface SourceGroup {
	typeId: string;
	count: number;
	instruction: string;
	questions: TypedQuestion[];
	/** Số của câu đầu nhóm trong bài gốc. */
	sourceStart: number;
}

type TypedQuestion = AssignmentQuestion & { type: string };

interface Source {
	prompt: AssignmentPrompt;
	payload: AssignmentPromptCreate;
	questions: TypedQuestion[];
	parts: QuizPart[];
	intro: string;
}

function toSource(
	prompt: AssignmentPrompt,
	payload: AssignmentPromptCreate,
): Source {
	const plain = payload.questions.map((question) => ({
		...question,
		opts: question.opts ?? null,
	}));
	const types = inferQuestionTypes(plain, payload.type);
	const questions = plain.map((question, index) => ({
		...question,
		type: types[index] ?? payload.type,
	}));
	const intro = introToHtml(payload.intro);
	return {
		prompt,
		payload,
		questions,
		intro,
		parts: buildQuizParts(questions, payload.type, intro),
	};
}

/** Nhóm câu của một bài gốc đúng như học viên đang thấy, kèm phần mở đầu chung. */
function groupsOf(
	source: Source,
	offset: number,
): { preamble: string; context: string; groups: SourceGroup[] } {
	const { parts, intro, payload } = source;
	const split = splitQuizIntro(intro, source.questions.length);
	let preamble = "";
	let instructionOf = (part: QuizPart) => part.instructionHtml ?? "";
	if (split) {
		preamble = split.preamble;
	} else if (parts.length === 1) {
		instructionOf = () => intro;
	} else {
		const matched = deduplicateGroupIntroPreamble(intro, parts);
		preamble = matched.cleanedPreamble;
		instructionOf = (part) =>
			introToHtml(matched.matchedInstructionsByPartId.get(part.id) ?? "");
	}
	const groups = parts.map((part) => {
		const numbers = new Map(
			part.questions.map((question) => [question.q, offset + question.q + 1]),
		);
		const instruction = renumberInlineMarkers(
			instructionOf(part),
			inlineEligibleQuestions(part, payload.type, false),
			numbers,
		);
		return {
			typeId: part.typeId,
			count: part.questions.length,
			questions: part.questions.flatMap(
				(question) => source.questions[question.q] ?? [],
			),
			sourceStart: (part.questions[0]?.q ?? 0) + 1,
			instruction: isEffectivelyEmptyInstruction(instruction)
				? ""
				: guardIntroMarkers(instruction),
		};
	});
	const shared = isEffectivelyEmptyInstruction(preamble)
		? ""
		: guardIntroMarkers(introToHtml(preamble));
	// Cùng điều kiện màn học viên dùng để lấy giới hạn số từ từ phần mở đầu.
	const completionParts = parts.filter(
		(part) => part.typeId in COMPLETION_TYPE_REGEX,
	);
	return {
		preamble: shared,
		context: split || completionParts.length === 1 ? shared : "",
		groups,
	};
}

/** Câu lệnh chuẩn mà học viên thấy ở nhóm không có hướng dẫn riêng; `context`
 * là phần mở đầu cho biết giới hạn số từ. */
const standardInstruction = (
	group: SourceGroup,
	bank: readonly string[],
	context: string,
) =>
	`<p>${resolvePartInstruction(
		group.typeId,
		group.questions,
		quizTypeDisplay(group.typeId).instruction,
		{
			// Câu Summary của đề lấy từ trong bài đọc, không từ ngân hàng.
			partBank: group.typeId === "summary" ? [] : bank,
			isBankScoped: true,
			contextIntro: context,
		},
	)}</p>`;

const NUMBER_MENTION_RE =
	/(?:questions?|box(?:es)?|câu|ô)\s+(\d{1,3})(?:\s*(?:[-–—]|to|and|đến|và)\s*(\d{1,3}))?/giu;

/** Chỗ đầu tiên trong `html` nhắc số câu không còn đúng sau khi đánh số lại. */
function staleNumberMention(
	html: string,
	isCurrent: (from: number, to: number) => boolean,
): string | null {
	for (const match of htmlToPlainText(html).matchAll(NUMBER_MENTION_RE)) {
		const from = Number(match[1]);
		if (!isCurrent(from, Number(match[2] ?? from)))
			return collapseWhitespace(match[0]);
	}
	return null;
}

// ---------------------------------------------------------------------------
// Ngân hàng lựa chọn
// ---------------------------------------------------------------------------

function mergeOptionBanks(
	sources: readonly Source[],
): { ok: true; bank: string[] } | { ok: false; error: string } {
	let owner: Source | null = null;
	const kinds = new Set<string>();
	let bankQuestions = 0;
	for (const source of sources) {
		const bankable = source.questions.filter((question) =>
			isOptionBankable(SKILL, question.type),
		);
		if (bankable.length === 0) continue;
		if (source.payload.optionBank.length === 0) {
			return {
				ok: false,
				error: `${nameOf(source.prompt)} còn thiếu ngân hàng lựa chọn. Mở bài đó, nhập ngân hàng lựa chọn rồi gộp lại.`,
			};
		}
		if (
			owner &&
			JSON.stringify(owner.payload.optionBank) !==
				JSON.stringify(source.payload.optionBank)
		) {
			return {
				ok: false,
				error: `${nameOf(owner.prompt)} và ${nameOf(source.prompt)} có hai ngân hàng lựa chọn khác nhau, mà một bài chỉ chứa được một ngân hàng. Bạn có thể giao chúng cùng lúc bằng Bộ đề.`,
			};
		}
		owner ??= source;
		bankQuestions += bankable.length;
		for (const question of bankable)
			kinds.add(answerKindByType[question.type] ?? "");
	}
	if (!owner) return { ok: true, bank: [] };
	const bank = owner.payload.optionBank;
	if (kinds.size > 1) {
		return {
			ok: false,
			error:
				"Các bài dùng chung một ngân hàng lựa chọn nhưng một bài đánh số La Mã (i, ii, iii), một bài đánh chữ cái (A, B, C), nên không gộp được.",
		};
	}
	if (bankQuestions > bank.length) {
		return {
			ok: false,
			error: `Các nhóm dùng chung ngân hàng lựa chọn có ${bankQuestions} câu nhưng ngân hàng chỉ có ${bank.length} lựa chọn. Thêm lựa chọn ở bài gốc rồi gộp lại.`,
		};
	}
	return { ok: true, bank };
}

// ---------------------------------------------------------------------------
// Dựng bài gộp
// ---------------------------------------------------------------------------

function unsupportedReason(source: Source): string | null {
	const types = [
		source.payload.type,
		...source.questions.map((question) => question.type),
	];
	if (types.some((type) => isImageBasedType(SKILL, type)))
		return `${nameOf(source.prompt)} có câu ghim trên ảnh. Dạng này cần ảnh riêng nên chưa gộp được.`;
	if (types.includes(CLASSIFY_TYPE))
		return `${nameOf(source.prompt)} là dạng phân loại vào cột. Dạng này phải đứng riêng một bài.`;
	return null;
}

/** Hai bài có thể dùng lại cùng khóa `answerSet`; giữ nguyên thì các câu của
 * hai bài bị chấm chung một cụm đáp án. */
function withOwnAnswerSets(
	questions: readonly TypedQuestion[],
	sourceIndex: number,
): TypedQuestion[] {
	const keys = new Map<string, string>();
	return questions.map((question) => {
		const key = question.answerSet?.trim();
		if (!key) return question;
		if (!keys.has(key)) keys.set(key, `${sourceIndex + 1}-${keys.size + 1}`);
		return { ...question, answerSet: keys.get(key) };
	});
}

/** Cách chia nhóm chỉ nằm trong văn bản hướng dẫn và bị khóa khi đã có lượt
 * làm, nên phải đọc lại đúng như màn học viên trước khi lưu. */
function studentGroupsMatch(
	sources: readonly Source[],
	payload: AssignmentPromptCreate,
	parts: readonly QuizPart[],
	groups: readonly SourceGroup[],
): boolean {
	if (
		parts.length !== groups.length ||
		parts.some(
			(part, index) =>
				part.typeId !== groups[index]?.typeId ||
				part.questions.length !== groups[index]?.count,
		)
	)
		return false;
	const boundIn = (
		detail: { type: string; intro: string },
		own: readonly QuizPart[],
		offset: number,
	) =>
		[
			...resolveQuizPaperInline(
				{ skill: SKILL, imageUrl: "", ...detail },
				own,
			).parsedInlineByPartId.values(),
		].flatMap((parsed) => [...parsed.boundQuestionQs].map((q) => q + offset));
	let offset = 0;
	const expected: number[] = [];
	for (const source of sources) {
		expected.push(
			...boundIn(
				{ type: source.payload.type, intro: source.intro },
				source.parts,
				offset,
			),
		);
		offset += source.questions.length;
	}
	return (
		JSON.stringify(expected) === JSON.stringify(boundIn(payload, parts, 0))
	);
}

const firstFilled = (values: readonly (string | undefined)[]) =>
	values.find((value) => value?.trim()) ?? "";

/** Gộp các bài Reading theo đúng thứ tự `prompts` thành một bản nháp mới. */
export function buildMergedPromptPayload({
	prompts,
	title,
	passageFrom,
}: {
	prompts: readonly AssignmentPrompt[];
	title: string;
	/** Id bài có bài đọc được dùng; mặc định theo `defaultPassageId`. */
	passageFrom?: string;
}): MergeResult {
	const fail = (error: string): MergeResult => ({ ok: false, error });
	if (prompts.length < 2) return fail("Chọn ít nhất hai bài để gộp.");
	if (!title.trim()) return fail("Nhập tên cho bài gộp.");

	const sources: Source[] = [];
	for (const prompt of prompts) {
		const built = canMergePrompt(prompt)
			? buildDuplicatePromptPayload(prompt)
			: null;
		// Bước sao chép bỏ câu thừa và đáp án không hợp với dạng đề; gộp tiếp sẽ
		// làm mất đáp án mà giáo viên không biết.
		const rows = prompt.questions ?? [];
		const kept = built?.ok ? built.payload.questions : [];
		const losesAnswers =
			kept.length !== rows.length ||
			rows.some((row, index) => row.answer.trim() && !kept[index]?.answer);
		if (!built?.ok || losesAnswers)
			return fail(
				`${nameOf(prompt)} chưa đủ nội dung hợp lệ để gộp. Mở bài đó, sửa và lưu lại trước.`,
			);
		const source = toSource(prompt, built.payload);
		const reason = unsupportedReason(source);
		if (reason) return fail(reason);
		sources.push(source);
	}

	const total = sources.reduce((sum, item) => sum + item.questions.length, 0);
	if (total > QUESTION_MAX)
		return fail(
			`Bài gộp có ${total} câu, vượt giới hạn ${QUESTION_MAX} câu của một bài.`,
		);
	const banks = mergeOptionBanks(sources);
	if (!banks.ok) return fail(banks.error);

	const groups: (SourceGroup & { promptId: string })[] = [];
	let preamble = "";
	let offset = 0;
	for (const [index, source] of sources.entries()) {
		const own = groupsOf(source, offset);
		const [first] = own.groups;
		if (index === 0) preamble = own.preamble;
		else if (own.preamble && own.preamble !== preamble && first) {
			first.instruction =
				own.preamble +
				(first.instruction ||
					standardInstruction(first, banks.bank, own.context));
		}
		// Phần mở đầu của bài đứng đầu áp cho cả bài gộp; nhóm nào vì thế mà đổi
		// câu lệnh thì ghi rõ câu lệnh học viên đang thấy ở bài gốc.
		for (const group of own.groups) {
			if (group.instruction) continue;
			const before = standardInstruction(group, banks.bank, own.context);
			// Cạnh một danh sách lựa chọn, nhóm Summary phải ghi rõ là lấy từ
			// trong bài đọc.
			if (
				(group.typeId === "summary" && banks.bank.length > 0) ||
				before !== standardInstruction(group, banks.bank, preamble)
			)
				group.instruction = before;
		}
		groups.push(
			...own.groups.map((group) => ({ ...group, promptId: source.prompt.id })),
		);
		offset += source.questions.length;
	}

	let end = 0;
	const views: MergedGroup[] = groups.map((group) => {
		const start = end + 1;
		end += group.count;
		return {
			promptId: group.promptId,
			typeLabel: quizTypeDisplay(group.typeId).label,
			start,
			end,
		};
	});
	const intro =
		preamble +
		groups
			.map((group, index) => {
				const { start = 0, end: last = 0 } = views[index] ?? {};
				const marker =
					start === last ? `Question ${start}` : `Questions ${start}–${last}`;
				return `<p>${marker}</p>${group.instruction}`;
			})
			.join("");
	if (plainLength(intro) > RICH_TEXT_MAX)
		return fail(
			`Hướng dẫn của các bài cộng lại vượt ${RICH_TEXT_MAX} ký tự. Rút gọn hướng dẫn ở bài gốc rồi gộp lại.`,
		);
	if (intro.length > RICH_TEXT_RAW_MAX)
		return fail(
			"Hướng dẫn của các bài cộng lại có quá nhiều định dạng hoặc bảng. Rút gọn hướng dẫn ở bài gốc rồi gộp lại.",
		);

	const notes = new Map<string, string>();
	for (const { payload } of sources) {
		if (isEmptyRichText(payload.note)) continue;
		const key = collapseWhitespace(htmlToPlainText(payload.note));
		if (!notes.has(key)) notes.set(key, introToHtml(payload.note));
	}
	const note = [...notes.values()].join("");
	if (plainLength(note) > RICH_TEXT_MAX)
		return fail(
			`Ghi chú của các bài cộng lại vượt ${RICH_TEXT_MAX} ký tự. Rút gọn ghi chú ở bài gốc rồi gộp lại.`,
		);
	if (note.length > RICH_TEXT_RAW_MAX)
		return fail(
			"Ghi chú của các bài cộng lại có quá nhiều định dạng. Rút gọn ghi chú ở bài gốc rồi gộp lại.",
		);

	const writings = [
		...new Map(
			sources.flatMap(({ payload }) =>
				payload.writing
					? [[JSON.stringify(payload.writing), payload.writing] as const]
					: [],
			),
		).values(),
	];
	if (writings.length > 1)
		return fail(
			"Hai bài có hai phần Writing khác nhau, mà một bài chỉ kèm được một phần Writing.",
		);

	const types = [...new Set(groups.map((group) => group.typeId))];
	const catalog = ASSIGNMENT_PART_TYPES[SKILL].types;
	const part =
		sources
			.map(({ payload }) => payload.part)
			.find((id) => types.every((type) => catalog[id]?.includes(type))) ??
		otherPartOf(SKILL);
	// Trình soạn điền từ ghi đè mọi câu của đề, nên không để nó làm dạng chính
	// khi bài còn dạng khác.
	const type =
		types.find((id) => !CLOZE_EDITOR_TYPES.has(id) && id !== TABLECOMP_TYPE) ??
		types[0] ??
		"";

	const passageId = passageFrom ?? defaultPassageId(prompts);
	const passageSource =
		sources.find(({ prompt }) => prompt.id === passageId) ?? sources[0];
	const questions = sources.flatMap((source, index) =>
		withOwnAnswerSets(source.questions, index),
	);
	const [lead] = sources;
	if (!lead || !passageSource) return fail("Chọn ít nhất hai bài để gộp.");

	const level = firstFilled(sources.map(({ payload }) => payload.level));
	const parsed = assignmentPromptCreateSchema.safeParse({
		skill: SKILL,
		part,
		type,
		title: title.trim().slice(0, TITLE_MAX),
		band: lead.payload.band,
		...(level ? { level } : {}),
		source: firstFilled(sources.map(({ payload }) => payload.source)),
		prompt: firstFilled(sources.map(({ payload }) => payload.prompt)),
		passage: passageSource.payload.passage,
		intro,
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: firstFilled(sources.map(({ payload }) => payload.imageUrl)),
		questions,
		optionBank: banks.bank,
		note,
		status: "draft",
		...(writings[0] ? { writing: writings[0] } : {}),
	});
	if (!parsed.success)
		return fail(
			"Các bài này chưa gộp được vì có nội dung không hợp lệ. Mở từng bài, sửa và lưu lại rồi thử lại.",
		);
	const payload = parsed.data;

	const isReady = (prompt: AssignmentPrompt) =>
		missingRequirementsForPrompt(prompt, "ready").length === 0;
	if (prompts.every(isReady)) {
		const [missing] = missingRequirementsForPrompt(
			promptFromMergedPayload(payload, lead.prompt),
			"ready",
		);
		if (missing) return fail(`Bài gộp chưa hợp lệ: ${missing.label}`);
	}

	const parts = buildQuizParts(questions, payload.type, payload.intro);
	if (!studentGroupsMatch(sources, payload, parts, groups))
		return fail(
			"Hướng dẫn của các bài này không tách được thành từng nhóm câu. Mở từng bài, sửa các dòng “Questions X–Y” hoặc số chỗ trống trong hướng dẫn rồi thử lại.",
		);

	const notices: string[] = [];
	const openingMention = staleNumberMention(
		preamble,
		(from, to) => from === 1 && to === total,
	);
	if (openingMention)
		notices.push(
			`Phần mở đầu của bài gộp còn nhắc “${openingMention}”. Sửa số câu đó trong bản nháp sau khi gộp.`,
		);
	for (const [index, group] of groups.entries()) {
		const view = views[index];
		const mention =
			view &&
			staleNumberMention(
				group.instruction,
				(from, to) =>
					group.sourceStart === view.start &&
					from >= view.start &&
					to <= view.end,
			);
		if (mention)
			notices.push(
				`Hướng dẫn của nhóm câu ${view.start}–${view.end} còn nhắc “${mention}”. Sửa số câu đó trong bản nháp sau khi gộp.`,
			);
	}
	const scope = scopeFlattenedOptionBank(parts, payload.optionBank, new Map(), {
		skill: SKILL,
		introPreamble: preamble,
	});
	if (payload.optionBank.length > 0 && parts.length > 1 && !scope.partitioned)
		notices.push(
			"Danh sách lựa chọn sẽ hiện ở đầu phần câu hỏi, không nằm riêng trong nhóm dùng nó.",
		);
	if (new Set(sources.map((source) => source.payload.band)).size > 1)
		notices.push(
			`Các bài có band khác nhau. Bài gộp lấy Band ${payload.band}.`,
		);
	const images = new Set(
		sources.map((source) => source.payload.imageUrl).filter(Boolean),
	);
	if (images.size > 1)
		notices.push(
			"Các bài có ảnh khác nhau. Bài gộp giữ ảnh của bài đứng trước.",
		);
	if (
		prompts.some((prompt, index) =>
			prompts.slice(index + 1).some((other) => sharesQuestions(prompt, other)),
		)
	)
		notices.push("Có câu hỏi bị lặp lại giữa các bài đã chọn.");
	return { ok: true, payload, groups: views, notices };
}

/** Bài gộp ở hình dạng đề trong ngân hàng, để kiểm tra và xem trước. */
export function promptFromMergedPayload(
	payload: AssignmentPromptCreate,
	base: AssignmentPrompt,
): AssignmentPrompt {
	return {
		id: `merge-preview-${base.id}`,
		skill: payload.skill,
		part: payload.part,
		type: payload.type,
		task: payload.part,
		genre: payload.type,
		title: payload.title,
		band: payload.band,
		level: payload.level,
		source: payload.source,
		prompt: payload.prompt,
		passage: payload.passage,
		intro: payload.intro,
		imageUrl: payload.imageUrl,
		questions: payload.questions.map((question) => ({
			...question,
			opts: question.opts ?? null,
		})),
		optionBank: payload.optionBank,
		note: payload.note,
		status: "draft",
		writing: payload.writing ?? null,
		createdAt: base.createdAt,
	};
}
