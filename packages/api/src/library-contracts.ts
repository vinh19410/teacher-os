import { z } from "zod";
import {
	ASSIGNMENT_ANSWER_CHOICES,
	ASSIGNMENT_BANDS,
	ASSIGNMENT_OPTION_BANK_TYPES,
	ASSIGNMENT_STANDARD_PART_TYPES,
	ASSIGNMENT_TEST_PRESETS,
	answerKindByType,
	assignmentQuestionSchema,
	effectiveAnswerChoices,
	extendedAnswerChoices,
	isExternalAssignmentImageUrl,
	isImageBasedType,
	LIBRARY_GROUP_MAX,
	LIBRARY_OPTION_BANK_MAX,
	type LibraryQuestionGroup,
	libraryQuestionGroupSchema,
	mcqOptionsIssue,
	optionBankItemSchema,
	optionBankKindFor,
} from "./contracts";
import {
	CLASSIFY_COLUMN_MAX,
	CLASSIFY_COLUMN_MIN,
	CLASSIFY_EXAMPLE_MAX,
	CLASSIFY_TITLE_MAX,
	CLASSIFY_TYPE,
	hasLeadingEmptyClassifyTitle,
	normalizeClassifyColumnTitle,
	parseClassifyColumn,
	validateClassifyAlts,
} from "./lib/classify";
import {
	CLOZE_EDITOR_TYPES,
	CLOZE_MARKER_SOURCE,
} from "./lib/infer-question-types";
import { isEmptyRichText, richTextField } from "./rich-text";

/**
 * Thư viện đề toàn hệ thống (plan #413, phase 2). Toàn bộ rule ở đây là
 * HÀM THUẦN — server và UI cùng gọi để `canSave` không lệch 400. Schema
 * câu hỏi/optionBank/imageUrl tái dùng NGUYÊN VĂN từ `contracts.ts`
 * (một nguồn sự thật, không nhân bản).
 */

/** Thư viện chỉ chứa đề tự chấm 2 skill: reading | listening. */
export const LIBRARY_SKILLS = ["reading", "listening"] as const;
export type LibrarySkill = (typeof LIBRARY_SKILLS)[number];

export function isLibrarySkill(skill: string): skill is LibrarySkill {
	return (LIBRARY_SKILLS as readonly string[]).includes(skill);
}

/** Trần dung lượng audio mỗi part — khớp QUIZ_MEDIA_MAX_BYTES của Speaking. */
export const LIBRARY_AUDIO_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Allowlist MIME audio thư viện — TÁCH từ map MIME audio của Speaking
 * (QUIZ_MEDIA_TYPES): chỉ lấy các entry `audio/*`, loại toàn bộ video
 * (mp4/mov/webm video) vì đề listening là thu âm. Giá trị là nhãn hiển thị.
 */
export const LIBRARY_AUDIO_MIME: Readonly<Record<string, string>> = {
	"audio/mpeg": "MP3",
	"audio/mp4": "M4A",
	"audio/x-m4a": "M4A",
	"audio/aac": "AAC",
	"audio/wav": "WAV",
	"audio/x-wav": "WAV",
	"audio/wave": "WAV",
	"audio/webm": "WEBM",
	"audio/ogg": "OGG",
};

/** Mã lỗi chuẩn của routes thư viện đề. */
export const LIBRARY_ERROR_CODES = [
	"TEST_NOT_FOUND",
	"PART_NOT_FOUND",
	"NOT_READY",
	"INVALID_AUDIO",
	"AUDIO_TOO_LARGE",
	"UNSUPPORTED_AUDIO_TYPE",
	"SKILL_IMMUTABLE",
	// #425 — groups corrupt: chặn ghi đè/lỡ phát hành, không sửa mất im lặng.
	"GROUPS_CORRUPT",
	"GROUPS_NOT_CORRUPT",
] as const;
export type LibraryErrorCode = (typeof LIBRARY_ERROR_CODES)[number];

/**
 * Create đề mới. `skill` CHỈ ở create — immutable sau tạo (rule này do
 * route enforce khi PATCH, update schema bỏ hẳn field để không nhận).
 */
export const libraryTestCreateSchema = z
	.object({
		title: z.string().trim().min(1).max(200),
		description: z.string().trim().max(2000).default(""),
		skill: z.enum(LIBRARY_SKILLS),
		timeLimitSeconds: z
			.number()
			.int()
			.min(60)
			.max(4 * 3600)
			.default(3600),
		collection: z.string().trim().max(200).default(""),
		testGroup: z.string().trim().max(200).default(""),
	})
	.strict();
export type LibraryTestCreate = z.infer<typeof libraryTestCreateSchema>;

/** PATCH metadata đề — không có `skill` (immutable), không có `status`
 * (chuyển draft↔ready là endpoint riêng chạy validateTestReady). */
export const libraryTestUpdateSchema = z
	.object({
		title: z.string().trim().min(1).max(200).optional(),
		description: z.string().trim().max(2000).optional(),
		timeLimitSeconds: z
			.number()
			.int()
			.min(60)
			.max(4 * 3600)
			.optional(),
		collection: z.string().trim().max(200).optional(),
		testGroup: z.string().trim().max(200).optional(),
	})
	.strict();
export type LibraryTestUpdate = z.infer<typeof libraryTestUpdateSchema>;

/** Số marker ô trống `____` trong stem — cùng nghĩa `countBlanks` của
 * packages/ui (split theo CLOZE_MARKER_SOURCE), viết lại ở api vì api
 * không được import ui. */
export function countClozeMarkers(stem: string): number {
	return stem.split(new RegExp(CLOZE_MARKER_SOURCE)).length - 1;
}

/** 16 dạng bài IELTS Reading cho thư viện đề Admin (loại note/tablecomp/flowchart). */
export const LIBRARY_READING_TYPES = [
	"tfng",
	"summary",
	"info",
	"mcq",
	"ynng",
	"headings",
	"mcq_many",
	"sent",
	"match_names",
	"features",
	"sentend",
	"fill_blank",
	"shortans",
	"diagram",
	"matching",
	CLASSIFY_TYPE,
] as const;

/** Dạng bài dùng được inline cloze trong thư viện (`CLOZE_EDITOR_TYPES` + `fill_blank`, `diagram`, `tablecomp`). */
export const LIBRARY_CLOZE_TYPES: ReadonlySet<string> = new Set([
	...CLOZE_EDITOR_TYPES,
	"fill_blank",
	"diagram",
	"tablecomp",
]);

/** Dạng bài dùng ảnh trong thư viện (reading `diagram` + listening `map`/`diagram`). */
export const LIBRARY_IMAGE_BASED_TYPES: Record<
	LibrarySkill,
	readonly string[]
> = {
	reading: ["diagram"],
	listening: ["map", "diagram"],
};

export function isLibraryImageBasedType(skill: string, type: string): boolean {
	return (
		(LIBRARY_IMAGE_BASED_TYPES[skill as LibrarySkill] ?? []).includes(type) ||
		isImageBasedType(skill, type)
	);
}

const READING_REQUIRED_BANK_KIND: Readonly<Record<string, "roman" | "letter">> =
	{
		headings: "roman",
		info: "letter",
		features: "letter",
		match_names: "letter",
		matching: "letter",
		sentend: "letter",
		[CLASSIFY_TYPE]: "letter",
	};

const LISTENING_REQUIRED_BANK_KIND: Readonly<Record<string, "letter">> = {
	match2: "letter",
	matching: "letter",
	info: "letter",
	match_names: "letter",
	features: "letter",
	map: "letter",
	[CLASSIFY_TYPE]: "letter",
};

const REUSABLE_READING_BANK_TYPES: ReadonlySet<string> = new Set([
	"info",
	"features",
	"match_names",
	"matching",
	"summary",
	CLASSIFY_TYPE,
]);

const REUSABLE_LISTENING_BANK_TYPES: ReadonlySet<string> = new Set([
	"match2",
	"matching",
	"info",
	"match_names",
	"features",
	"map",
	"summary",
	"flow",
	CLASSIFY_TYPE,
]);

/** Dạng bài hỗ trợ optionBank trong thư viện (reading gồm `summary` tuỳ chọn; listening gồm matching, map và `summary`/`flow` tuỳ chọn). */
export const LIBRARY_OPTION_BANK_TYPES: Record<
	LibrarySkill,
	readonly string[]
> = {
	reading: [
		"headings",
		"info",
		"features",
		"match_names",
		"matching",
		"sentend",
		"summary",
		CLASSIFY_TYPE,
	],
	listening: [
		...ASSIGNMENT_OPTION_BANK_TYPES.listening,
		"matching",
		"info",
		"match_names",
		"features",
		"summary",
		"flow",
	],
};

export function isLibraryBankableType(skill: string, type: string): boolean {
	return (LIBRARY_OPTION_BANK_TYPES[skill as LibrarySkill] ?? []).includes(
		type,
	);
}

/**
 * Kind option bank cho thư viện:
 * - `reading`: `summary` chỉ trả `"letter"` khi `optionBank.length > 0`; các dạng matching bắt buộc trả `"roman"`/`"letter"`.
 * - `listening`: `summary` và `flow` hỗ trợ word bank tuỳ chọn (chỉ trả `"letter"` khi `optionBank.length > 0`); các dạng matching/map bắt buộc trả `"letter"`.
 * - Các skill khác giữ nguyên `optionBankKindFor`.
 */
export function libraryOptionBankKindFor(
	skill: string,
	groupType: string,
	questionTypes: readonly (string | null | undefined)[],
	optionBank: readonly string[] = [],
): keyof typeof ASSIGNMENT_ANSWER_CHOICES | undefined {
	if (skill === "reading") {
		const groupKind = READING_REQUIRED_BANK_KIND[groupType];
		if (groupKind) return groupKind;

		let hasSummary = groupType === "summary";
		for (const type of questionTypes) {
			const effective = type ?? groupType;
			const kind = READING_REQUIRED_BANK_KIND[effective];
			if (kind) return kind;
			if (effective === "summary") hasSummary = true;
		}
		if (hasSummary && optionBank.length > 0) {
			return "letter";
		}
		return undefined;
	}
	if (skill === "listening") {
		const groupKind = LISTENING_REQUIRED_BANK_KIND[groupType];
		if (groupKind) return groupKind;

		let hasOptionalBankType = groupType === "summary" || groupType === "flow";
		for (const type of questionTypes) {
			const effective = type ?? groupType;
			const kind = LISTENING_REQUIRED_BANK_KIND[effective];
			if (kind) return kind;
			if (effective === "summary" || effective === "flow") {
				hasOptionalBankType = true;
			}
		}
		if (hasOptionalBankType && optionBank.length > 0) {
			return "letter";
		}
		return undefined;
	}
	return optionBankKindFor(skill, groupType, questionTypes);
}

/** Dạng bài IELTS Listening cho thư viện đề Admin (đầy đủ 21 dạng, bao gồm các dạng section gốc + mcq_many + các dạng bổ sung từ bộ đề IELTS Listening). */
export const LIBRARY_LISTENING_TYPES = [
	...new Set([
		...Object.values(ASSIGNMENT_STANDARD_PART_TYPES.listening.types).flat(),
		"mcq",
		"mcq_many",
		"tablecomp",
		"summary",
		"fill_blank",
		"shortans",
		"diagram",
		"matching",
		"info",
		"match_names",
		"features",
		"tfng",
	]),
] as const;

/** Thư viện bỏ khóa dạng-bài-theo-slot: mọi dạng của skill dùng được ở mọi slot. */
export function librarySkillTypes(skill: LibrarySkill): readonly string[] {
	return skill === "reading" ? LIBRARY_READING_TYPES : LIBRARY_LISTENING_TYPES;
}

/** Upsert một slot part. Câu hỏi/optionBank/imageUrl/groups tái dùng schema
 * từ `contracts.ts` — một nguồn sự thật. `audioName` do route set sau khi
 * upload R2 (client không tự khai key). */
export {
	LIBRARY_GROUP_MAX,
	type LibraryQuestionGroup,
	libraryQuestionGroupSchema,
};

/** Validate `opts` bounds and `answer` membership for single-choice MCQ (`mcq4`/`mcq3`). */
function mcqQuestionIssues(
	question: {
		type?: string | null;
		opts?: readonly string[] | null;
		answer: string;
	},
	groupType: string,
): Array<{ field: "opts" | "answer"; message: string }> {
	const kind = answerKindByType[question.type ?? groupType];
	if (kind !== "mcq4" && kind !== "mcq3") return [];
	const out: Array<{ field: "opts" | "answer"; message: string }> = [];
	const optsError = mcqOptionsIssue(kind, question.opts);
	if (optsError) out.push({ field: "opts", message: optsError });
	const trimmed = question.answer.trim();
	if (
		trimmed &&
		!effectiveAnswerChoices(kind, question.opts).includes(trimmed)
	) {
		out.push({ field: "answer", message: "mcq answer must be within opts" });
	}
	return out;
}

function collectClassifyOptionBankIssues(
	optionBank: readonly string[],
	checkDuplicates: boolean,
): Array<{ index?: number; message: string }> {
	const found: Array<{ index?: number; message: string }> = [];
	if (optionBank.length > CLASSIFY_COLUMN_MAX) {
		found.push({
			message: `classify supports at most ${CLASSIFY_COLUMN_MAX} columns`,
		});
	}
	const seenTitles = new Set<string>();
	for (const [index, raw] of optionBank.entries()) {
		if (hasLeadingEmptyClassifyTitle(raw)) {
			found.push({
				index,
				message: "column title is required before example",
			});
			continue;
		}
		const col = parseClassifyColumn(raw, index);
		if (!col.title) {
			found.push({ index, message: "column title required" });
			continue;
		}
		if (col.title.length > CLASSIFY_TITLE_MAX) {
			found.push({
				index,
				message: `column title must be at most ${CLASSIFY_TITLE_MAX} characters`,
			});
		}
		if (col.example.length > CLASSIFY_EXAMPLE_MAX) {
			found.push({
				index,
				message: `column example must be at most ${CLASSIFY_EXAMPLE_MAX} characters`,
			});
		}
		if (checkDuplicates) {
			const normalized = normalizeClassifyColumnTitle(col.title);
			if (seenTitles.has(normalized)) {
				found.push({ index, message: "duplicate classify column title" });
			} else {
				seenTitles.add(normalized);
			}
		}
	}
	return found;
}

export const libraryPartUpsertSchema = z
	.object({
		part: z.string().trim().min(1).max(20),
		type: z.string().trim().min(1).max(20),
		title: z.string().trim().min(1).max(200),
		band: z.enum(ASSIGNMENT_BANDS),
		source: z.string().trim().max(200),
		intro: richTextField(2000),
		passage: richTextField(20000),
		transcript: richTextField(10000),
		imageUrl: z.string().trim().max(500).default(""),
		questions: z.array(assignmentQuestionSchema).max(40),
		optionBank: z
			.array(optionBankItemSchema)
			.max(LIBRARY_OPTION_BANK_MAX)
			.default([]),
		note: richTextField(2000),
		audioName: z.string().trim().max(200).default(""),
		groups: z
			.array(libraryQuestionGroupSchema)
			.max(LIBRARY_GROUP_MAX)
			.default([]),
		// #425 — xác nhận tường minh "ghi đè nhóm hỏng": chỉ literal(true) được
		// nhận; server chặn 409 GROUPS_CORRUPT khi row corrupt mà thiếu cờ này.
		discardCorruptGroups: z.literal(true).optional(),
	})
	.strict()
	.superRefine((value, ctx) => {
		const addIssue = (path: (string | number)[], message: string) =>
			ctx.addIssue({ code: "custom", path, message });

		// answerSet ≥ 2 câu mỗi khóa — chạy TRƯỚC early-return nhóm ngầm để
		// đề không nhóm vẫn bị chặn khi khóa chỉ có 1 câu (red-team S1).
		const answerSetIndexes = new Map<string, number[]>();
		for (const [index, question] of value.questions.entries()) {
			if (!question.answerSet) continue;
			const list = answerSetIndexes.get(question.answerSet) ?? [];
			list.push(index);
			answerSetIndexes.set(question.answerSet, list);
		}
		for (const indexes of answerSetIndexes.values()) {
			const [firstIndex] = indexes;
			if (firstIndex === undefined) continue;
			if (indexes.length < 2) {
				addIssue(
					["questions", firstIndex],
					"answer set needs at least two questions",
				);
				continue;
			}
			if (
				value.groups.length > 0 &&
				!value.groups.some((group) =>
					indexes.every(
						(i) => i >= group.startIndex && i < group.startIndex + group.count,
					),
				)
			) {
				// Path CHỈ ĐÚNG NHÓM chứa câu đầu của khóa — parity với
				// partIssues (findIndex theo firstIndex) để draft-save và ready
				// cùng ngữ nghĩa (issue #426 F2). gi < 0 (coverage hỏng) giữ path
				// ["groups"] chung chung — rule coverage riêng đã chặn trường hợp.
				const gi = value.groups.findIndex(
					(group) =>
						firstIndex >= group.startIndex &&
						firstIndex < group.startIndex + group.count,
				);
				addIssue(
					gi >= 0 ? ["groups", gi] : ["groups"],
					"answer set must stay inside one group",
				);
			}
		}

		// Single-choice MCQ (`mcq`/`mcq1`/`mcq3`): khóa `opts` (2–4 hoặc 2–3) và
		// đáp án hợp lệ ngay cả khi lưu nháp.
		for (const [index, question] of value.questions.entries()) {
			const ownerGroup = value.groups.find(
				(g) => index >= g.startIndex && index < g.startIndex + g.count,
			);
			for (const issue of mcqQuestionIssues(
				question,
				ownerGroup?.type ?? value.type,
			)) {
				addIssue(["questions", index, issue.field], issue.message);
			}
		}

		if (value.groups.length === 0) {
			for (const [index, question] of value.questions.entries()) {
				if (value.type === CLASSIFY_TYPE) {
					if (question.type && question.type !== CLASSIFY_TYPE) {
						addIssue(
							["questions", index, "type"],
							"classify parts cannot mix with other question types",
						);
					}
					const trimmed = question.answer.trim();
					if (
						trimmed &&
						!ASSIGNMENT_ANSWER_CHOICES.letter.includes(trimmed as never)
					) {
						addIssue(
							["questions", index, "answer"],
							"classify answer must be A–H",
						);
					}
				} else if (question.type === CLASSIFY_TYPE) {
					addIssue(
						["questions", index, "type"],
						"classify questions require part type or group type classify",
					);
				}
			}
			if (value.type === CLASSIFY_TYPE) {
				for (const issue of collectClassifyOptionBankIssues(
					value.optionBank,
					false,
				)) {
					addIssue(
						issue.index !== undefined
							? ["optionBank", issue.index]
							: ["optionBank"],
						issue.message,
					);
				}
			}
			return; // nhóm ngầm — đề cũ, không kiểm tiếp.
		}

		const firstGroup = value.groups[0];
		if (!firstGroup) return;
		if (firstGroup.startIndex !== 0) {
			addIssue(["groups", 0, "startIndex"], "first group must start at 0");
		}
		let previous = firstGroup;
		for (const [i, group] of value.groups.entries()) {
			if (i > 0) {
				if (group.startIndex !== previous.startIndex + previous.count) {
					addIssue(["groups", i, "startIndex"], "groups must be contiguous");
				}
			}
			previous = group;
		}
		if (
			value.groups.reduce((sum, group) => sum + group.count, 0) !==
			value.questions.length
		) {
			addIssue(["groups"], "group counts must cover every question");
		}
		const seenIds = new Set<string>();
		for (const [i, group] of value.groups.entries()) {
			if (seenIds.has(group.id)) {
				addIssue(["groups", i, "id"], "duplicate group id");
			}
			seenIds.add(group.id);
		}
		if (value.optionBank.length > 0) {
			addIssue(["optionBank"], "optionBank lives on groups when groups exist");
		}
		if (value.type !== firstGroup.type) {
			addIssue(["type"], "part type must equal first group type");
		}
		for (const [gi, group] of value.groups.entries()) {
			if (group.type !== CLASSIFY_TYPE) continue;
			for (const issue of collectClassifyOptionBankIssues(
				group.optionBank,
				false,
			)) {
				addIssue(
					issue.index !== undefined
						? ["groups", gi, "optionBank", issue.index]
						: ["groups", gi, "optionBank"],
					issue.message,
				);
			}
			const end = Math.min(
				value.questions.length,
				group.startIndex + group.count,
			);
			for (let index = Math.max(0, group.startIndex); index < end; index += 1) {
				const question = value.questions[index];
				if (!question) continue;
				const trimmed = question.answer.trim();
				if (
					trimmed &&
					!ASSIGNMENT_ANSWER_CHOICES.letter.includes(trimmed as never)
				) {
					addIssue(
						["questions", index, "answer"],
						"classify answer must be A–H",
					);
				}
			}
		}
	});

/** Input shape sau khi parse (questions có `alts` default đã bơm). */
export type LibraryPartInput = z.infer<typeof libraryPartUpsertSchema>;

/** Một vấn đề chặn ready: path kiểu dotted ("questions.1.pin") + message. */
export interface LibraryPartIssue {
	path: string;
	message: string;
}

function partIssues(
	skill: LibrarySkill,
	part: LibraryPartInput,
	prefix = "",
): LibraryPartIssue[] {
	const issues: LibraryPartIssue[] = [];
	const add = (path: string, message: string) =>
		issues.push({ path: prefix ? `${prefix}.${path}` : path, message });

	const config = ASSIGNMENT_STANDARD_PART_TYPES[skill];
	if (!config.parts.includes(part.part)) {
		add("part", "invalid part for skill");
		return issues;
	}
	// Thư viện bỏ khóa dạng-bài-theo-slot: mọi dạng của skill dùng được ở mọi slot.
	if (!librarySkillTypes(skill).includes(part.type)) {
		add("type", "invalid type for part");
	}

	if (skill === "reading" && isEmptyRichText(part.passage)) {
		add("passage", "passage required");
	}
	if (part.questions.length < 1 || !part.questions.some((q) => q.stem.trim())) {
		add("questions", "at least one question with a stem is required");
	}
	if (skill === "listening" && !part.audioName.trim()) {
		add("audio", "audio required");
	}

	// Nhóm hiệu lực: part không khai nhóm → một nhóm ngầm phủ cả part
	// (giữ nguyên hành vi ready của đề soạn trước khi có tầng nhóm).
	const hasRealGroups = part.groups.length > 0;
	const effectiveGroups = (
		hasRealGroups
			? part.groups.map((group, gi) => ({ group, gi }))
			: [
					{
						group: {
							id: "implicit",
							type: part.type,
							instruction: "",
							startIndex: 0,
							count: part.questions.length,
							optionBank: part.optionBank,
							answersInline: false,
							splitContent: false,
							dragDrop: false,
						},
						gi: -1,
					},
				]
	) as { group: LibraryQuestionGroup; gi: number }[];

	for (const { group, gi } of effectiveGroups) {
		const groupPath = hasRealGroups ? `groups.${gi}` : "";
		const bankPath = groupPath ? `${groupPath}.optionBank` : "optionBank";
		const questions = part.questions.slice(
			group.startIndex,
			group.startIndex + group.count,
		);
		const abs = (offset: number) => group.startIndex + offset;

		// Image-based (reading `diagram` + listening `map`/`diagram`): ảnh cấp part;
		// trong thư viện đề, pin là tuỳ chọn (ảnh bản đồ/biểu đồ có sẵn nhãn chữ hoặc điền từ trực tiếp).
		if (isLibraryImageBasedType(skill, group.type)) {
			if (
				!part.imageUrl.trim() ||
				!isExternalAssignmentImageUrl(part.imageUrl)
			) {
				add("imageUrl", "https image required for image-based part");
			}
		}

		// OptionBank khớp dạng bankable thư viện (`libraryOptionBankKindFor`):
		// các dạng matching tái dùng chữ (`info`, `features`, `match_names`, `matching`, `match2`, `map`,
		// cùng `summary`/`flow` có word bank) chỉ cần ≥ 2 mục; `headings`/`sentend` cần đủ phủ số câu.
		const bankKind = libraryOptionBankKindFor(
			skill,
			group.type,
			questions.map((q) => q.type),
			group.optionBank,
		);
		if (!bankKind) {
			if (group.optionBank.length > 0) {
				add(bankPath, "optionBank only applies to bankable matching types");
			}
		} else {
			const isOptionalWordBank =
				group.optionBank.length > 0 && bankKind === "letter";
			const bankQuestions = questions
				.map((question, offset) => ({ question, offset }))
				.filter(({ question }) => {
					const effective = question.type ?? group.type;
					return (
						answerKindByType[effective] === bankKind ||
						(isOptionalWordBank &&
							(effective === "summary" ||
								(skill === "listening" && effective === "flow")))
					);
				});
			const allowsBankReuse =
				(skill === "reading" &&
					bankQuestions.every(({ question }) =>
						REUSABLE_READING_BANK_TYPES.has(question.type ?? group.type),
					)) ||
				(skill === "listening" &&
					bankQuestions.every(({ question }) =>
						REUSABLE_LISTENING_BANK_TYPES.has(question.type ?? group.type),
					));
			const isClassifyGroup = group.type === CLASSIFY_TYPE;
			const maxBank = isClassifyGroup
				? CLASSIFY_COLUMN_MAX
				: LIBRARY_OPTION_BANK_MAX;
			if (isClassifyGroup) {
				for (const issue of collectClassifyOptionBankIssues(
					group.optionBank,
					true,
				)) {
					add(
						issue.index !== undefined ? `${bankPath}.${issue.index}` : bankPath,
						issue.message,
					);
				}
			}
			if (
				group.optionBank.length < CLASSIFY_COLUMN_MIN ||
				group.optionBank.length > maxBank ||
				(!allowsBankReuse && group.optionBank.length < bankQuestions.length)
			) {
				add(
					bankPath,
					allowsBankReuse
						? `bank must have ${CLASSIFY_COLUMN_MIN}–${maxBank} items`
						: `bank must have ${CLASSIFY_COLUMN_MIN}–${maxBank} items and cover every bankable question`,
				);
			}
			const labels = isClassifyGroup
				? ASSIGNMENT_ANSWER_CHOICES.letter
				: extendedAnswerChoices(bankKind);
			bankQuestions.forEach(({ question, offset }) => {
				const effectiveType = question.type ?? group.type;
				if (effectiveType === CLASSIFY_TYPE) {
					if (!question.stem.trim() || isEmptyRichText(question.stem)) {
						add(`questions.${abs(offset)}.stem`, "stem required when ready");
					}
					if (!question.answer.trim()) {
						add(
							`questions.${abs(offset)}.answer`,
							"answer required when ready",
						);
						return;
					}
				}
				if (!question.answer.trim()) return;
				const labelIndex = labels.indexOf(question.answer as never);
				if (labelIndex < 0 || labelIndex >= group.optionBank.length) {
					add(
						`questions.${abs(offset)}.answer`,
						`offset ${offset}: answer must be a label inside the option bank`,
					);
				}
				if (effectiveType === CLASSIFY_TYPE && question.alts.trim()) {
					const altsError = validateClassifyAlts(
						question.answer,
						question.alts,
						group.optionBank.length,
					);
					if (altsError) {
						add(`questions.${abs(offset)}.alts`, altsError);
					}
				}
			});
		}

		// mcq_many: tối thiểu 2 lựa chọn không rỗng, đáp án A–H trong phạm vi opts, và bắt buộc answerSet.
		for (const [offset, question] of questions.entries()) {
			if ((question.type ?? group.type) !== "mcq_many") continue;
			const opts = question.opts ?? [];
			if (opts.filter((o) => o.trim().length > 0).length < 2) {
				add(
					`questions.${abs(offset)}.opts`,
					"mcq_many requires at least 2 options",
				);
			}
			const answerIndex = ASSIGNMENT_ANSWER_CHOICES.letter.indexOf(
				question.answer.trim() as never,
			);
			if (
				answerIndex < 0 ||
				answerIndex >= opts.length ||
				(opts[answerIndex] ?? "").trim().length === 0
			) {
				add(
					`questions.${abs(offset)}.answer`,
					"mcq_many answer must be a non-empty choice A–H within opts",
				);
			}
			if (!question.answerSet) {
				add(
					`questions.${abs(offset)}.answerSet`,
					"mcq_many requires answerSet",
				);
			}
		}

		// Single-choice MCQ (`mcq`/`mcq1`/`mcq3`): kiểm tra `opts` và `answer`
		// khớp số lựa chọn thực tế (2–4 cho mcq, 2–3 cho mcq1/mcq3).
		for (const [offset, question] of questions.entries()) {
			for (const issue of mcqQuestionIssues(question, group.type)) {
				add(`questions.${abs(offset)}.${issue.field}`, issue.message);
			}
		}

		// Chỉ nhóm thật mới có các rule tầng nhóm.
		if (!hasRealGroups) continue;
		if (!librarySkillTypes(skill).includes(group.type)) {
			add(`${groupPath}.type`, "invalid type for skill");
		}
		for (const [offset, question] of questions.entries()) {
			if ((question.type ?? group.type) !== group.type) {
				add(
					`questions.${abs(offset)}.type`,
					"question type must match its group",
				);
			}
		}
		if (group.answersInline && !LIBRARY_CLOZE_TYPES.has(group.type)) {
			add(
				`${groupPath}.answersInline`,
				"inline answers need a completion type",
			);
		}
		if (group.answersInline) {
			for (const [offset, question] of questions.entries()) {
				if (countClozeMarkers(question.stem) !== 1) {
					add(
						`questions.${abs(offset)}.stem`,
						"inline question needs exactly one blank",
					);
				}
			}
		}
	}

	// answerSet: mỗi khóa ≥ 2 câu và (khi có nhóm) nằm trọn trong dải của
	// một nhóm thật duy nhất (red-team S1).
	const answerSetIndexes = new Map<string, number[]>();
	for (const [index, question] of part.questions.entries()) {
		if (!question.answerSet) continue;
		const list = answerSetIndexes.get(question.answerSet) ?? [];
		list.push(index);
		answerSetIndexes.set(question.answerSet, list);
	}
	for (const indexes of answerSetIndexes.values()) {
		const [first] = indexes;
		if (first === undefined) continue;
		if (indexes.length < 2) {
			add(`questions.${first}`, "answer set needs at least two questions");
			continue;
		}
		if (!hasRealGroups) continue;
		const insideOneGroup = part.groups.some((group) =>
			indexes.every(
				(i) => i >= group.startIndex && i < group.startIndex + group.count,
			),
		);
		if (!insideOneGroup) {
			const gi = part.groups.findIndex(
				(g) => first >= g.startIndex && first < g.startIndex + g.count,
			);
			add(`groups.${gi}`, "answer set must stay inside one group");
		}
	}
	return issues;
}

/**
 * Rule ready cho MỘT part: reading cần passage + ≥1 câu có stem;
 * listening cần ≥1 câu + audio; image-based cần imageUrl + pin mọi câu;
 * optionBank khớp dạng bankable; part/type thuộc catalog của skill;
 * nhóm thật thêm rule dải câu, type khớp nhóm, answersInline cloze.
 * Trả về danh sách vấn đề (rỗng = đạt) để UI `canSave` tái dùng.
 */
export function validatePartForReady(
	skill: LibrarySkill,
	part: LibraryPartInput,
): LibraryPartIssue[] {
	return partIssues(skill, part);
}

/**
 * Rule ready cho CẢ ĐỀ: cần ít nhất 1 part thuộc `ASSIGNMENT_TEST_PRESETS[skill].slots`
 * (không bắt buộc đủ mọi slot) và từng part hiện có đạt `validatePartForReady`,
 * không trùng khóa `part`.
 */
export function validateTestReady(
	skill: LibrarySkill,
	parts: LibraryPartInput[],
): LibraryPartIssue[] {
	if (parts.length === 0) {
		return [{ path: "parts", message: "at least one part is required" }];
	}
	const slotOrder = new Map(
		ASSIGNMENT_TEST_PRESETS[skill].slots.map((slot, index) => [
			slot.part,
			index,
		]),
	);
	const ordered = [...parts].sort(
		(a, b) =>
			(slotOrder.get(a.part) ?? Number.MAX_SAFE_INTEGER) -
			(slotOrder.get(b.part) ?? Number.MAX_SAFE_INTEGER),
	);
	const issues: LibraryPartIssue[] = [];
	const seen = new Set<string>();
	const reportedDuplicates = new Set<string>();
	for (const part of ordered) {
		if (seen.has(part.part) && !reportedDuplicates.has(part.part)) {
			reportedDuplicates.add(part.part);
			issues.push({
				path: `parts.${part.part}`,
				message: `duplicate part ${part.part}`,
			});
		}
		seen.add(part.part);
		issues.push(...partIssues(skill, part, `parts.${part.part}`));
	}
	return issues;
}

/** Thông tin audio của part trên wire — KHÔNG lộ `audioKey` (R2 object key). */
const libraryPartAudioSchema = z
	.object({
		name: z.string(),
		type: z.string(),
		size: z.number().int().min(0),
		/** ISO datetime. */
		uploadedAt: z.string(),
	})
	.strict();
export type LibraryPartAudio = z.infer<typeof libraryPartAudioSchema>;

/** DTO part trả client: không có audioKey/audio key nội bộ. */
export const libraryPartDtoSchema = z
	.object({
		id: z.string(),
		testId: z.string(),
		part: z.string(),
		type: z.string(),
		title: z.string(),
		band: z.string(),
		source: z.string(),
		intro: z.string(),
		passage: z.string(),
		transcript: z.string(),
		imageUrl: z.string(),
		questions: z.array(z.unknown()),
		groups: z.array(libraryQuestionGroupSchema),
		// #425 — cờ "groups trên DB corrupt, đã fallback []". Default false để
		// admin mới parse được response server cũ (deploy-skew 1 chiều); server
		// emit luôn set field.
		groupsCorrupt: z.boolean().default(false),
		optionBank: z.array(z.string()),
		note: z.string(),
		audio: libraryPartAudioSchema.nullable(),
		updatedAt: z.string(),
	})
	.strict();
export type LibraryPartDto = z.infer<typeof libraryPartDtoSchema>;

/** Item danh sách đề: kèm thống kê gộp từ parts để render list 1 query. */
export const libraryTestListItemSchema = z
	.object({
		id: z.string(),
		title: z.string(),
		description: z.string().nullable(),
		skill: z.string(),
		timeLimitSeconds: z.number().int(),
		collection: z.string().nullable(),
		testGroup: z.string().nullable(),
		status: z.string(),
		createdAt: z.string(),
		updatedAt: z.string(),
		partCount: z.number().int().min(0),
		questionCount: z.number().int().min(0),
		/** Mọi part listening đều có audio (reading luôn true). */
		hasAllAudio: z.boolean(),
	})
	.strict();
export type LibraryTestListItem = z.infer<typeof libraryTestListItemSchema>;

/** Chi tiết đề kèm toàn bộ parts (DTO, không lộ audioKey). */
export const libraryTestDetailSchema = libraryTestListItemSchema
	.omit({
		partCount: true,
		questionCount: true,
		hasAllAudio: true,
	})
	.extend({ parts: z.array(libraryPartDtoSchema) })
	.strict();
export type LibraryTestDetail = z.infer<typeof libraryTestDetailSchema>;

/** Allowed page sizes for the admin library test list. */
export const LIBRARY_TEST_PAGE_SIZES = [10, 20, 50] as const;
export type LibraryTestPageSize = (typeof LIBRARY_TEST_PAGE_SIZES)[number];

export const DEFAULT_LIBRARY_TEST_PAGE_SIZE: LibraryTestPageSize = 20;

/** Upper bound for page query parameter validation. */
export const LIBRARY_TEST_MAX_PAGE = 100_000;

export function isLibraryTestPageSize(
	value: number,
): value is LibraryTestPageSize {
	return (LIBRARY_TEST_PAGE_SIZES as readonly number[]).includes(value);
}

/**
 * Parse a `page` query parameter into a positive integer within
 * `1..LIBRARY_TEST_MAX_PAGE`. Returns `null` when absent or malformed.
 */
export function parseLibraryTestPageParam(
	raw: string | undefined,
): number | null {
	if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
		return null;
	}
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed > LIBRARY_TEST_MAX_PAGE) {
		return null;
	}
	return parsed;
}

/**
 * Parse a `pageSize` query parameter into an allowed `LibraryTestPageSize`.
 * Rejects leading zeros and values outside `LIBRARY_TEST_PAGE_SIZES`.
 */
export function parseLibraryTestPageSizeParam(
	raw: string | undefined,
): LibraryTestPageSize | null {
	if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
		return null;
	}
	const parsed = Number(raw);
	return isLibraryTestPageSize(parsed) ? parsed : null;
}

/** Facet counts for the admin library test list filters. */
export const libraryTestListCountsSchema = z
	.object({
		skill: z
			.object({
				reading: z.number().int().min(0),
				listening: z.number().int().min(0),
			})
			.strict(),
		status: z
			.object({
				draft: z.number().int().min(0),
				ready: z.number().int().min(0),
			})
			.strict(),
	})
	.strict();
export type LibraryTestListCounts = z.infer<typeof libraryTestListCountsSchema>;

/** Paginated response payload for the admin library test list endpoint. */
export const libraryTestListPageResponseSchema = z
	.object({
		tests: z.array(libraryTestListItemSchema),
		total: z.number().int().min(0),
		page: z.number().int().min(1),
		pageSize: z.union([z.literal(10), z.literal(20), z.literal(50)]),
		totalPages: z.number().int().min(1),
		counts: libraryTestListCountsSchema,
	})
	.strict();
export type LibraryTestListPageResponse = z.infer<
	typeof libraryTestListPageResponseSchema
>;

export const libraryTestFacetsResponseSchema = z
	.object({
		collections: z.array(z.string()),
		groups: z.array(z.string()),
	})
	.strict();
export type LibraryTestFacetsResponse = z.infer<
	typeof libraryTestFacetsResponseSchema
>;
