import type { McpServer } from "@modelcontextprotocol/server";
import {
	VOCAB_CSV_IMPORT_MAX_DECKS,
	VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST,
	VOCAB_PARAPHRASE_NOTE_MAX_LENGTH,
	VOCAB_PARAPHRASE_PAIRS_MAX_COUNT,
	VOCAB_PARAPHRASE_SIDE_MAX_LENGTH,
	VOCAB_SYNONYM_MAX_LENGTH,
	VOCAB_SYNONYMS_MAX_COUNT,
	vocabDeckCsvImportSchema,
	vocabDeckWordsImportSchema,
	vocabEntryTypeSchema,
	vocabParaphrasePairsInputSchema,
	vocabSynonymsInputSchema,
} from "@teacher-os/api/contracts";
import {
	formatVocabLessonDeckTitle,
	parseVocabCsv,
} from "@teacher-os/api/lib/vocab-csv";
import * as z from "zod/v4";
import {
	appendVocabWords,
	findOrCreateVocabGroupByName,
	getVocabDeckDetail,
	importVocabDecks,
	listVocabDecks,
	listVocabGroups,
	requireOrgDeck,
	requireOrgGroup,
	updateVocabDeck,
	upsertBankVocabWord,
	type VocabServiceFailure,
} from "../vocab/vocab-service";
import {
	formatZodIssues,
	jsonToolResult,
	shrinkPageToLimit,
	type TeacherMcpDeps,
	type TeacherMcpUrls,
	toolError,
} from "./helpers";
import type { McpPrincipal } from "./token-service";
import { buildVocabCatalog } from "./vocab-catalog";

const MAX_CSV_ERROR_LINES = 20;

const mcpParaphrasePairInputSchema = z
	.object({
		source: z.string().trim().min(1).max(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH),
		target: z.string().trim().min(1).max(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH),
		note: z
			.string()
			.trim()
			.max(VOCAB_PARAPHRASE_NOTE_MAX_LENGTH)
			.nullable()
			.optional(),
	})
	.strict();

const vocabParaphrasePairOutputSchema = z.object({
	source: z.string(),
	target: z.string(),
	note: z.string().optional(),
});

const mcpVocabWordInputSchema = z
	.object({
		word: z.string().trim().min(1).max(200),
		entryType: vocabEntryTypeSchema.default("word"),
		ipa: z.string().trim().max(200).nullable().optional().default(null),
		pos: z.string().trim().max(100).nullable().optional().default(null),
		translation: z
			.string()
			.trim()
			.min(1)
			.max(500)
			.describe("Required Vietnamese translation (1-500 chars)."),
		example: z.string().trim().max(1000).nullable().optional().default(null),
		synonyms: z
			.array(z.string().trim().min(1).max(VOCAB_SYNONYM_MAX_LENGTH))
			.max(VOCAB_SYNONYMS_MAX_COUNT)
			.optional()
			.default([]),
		paraphrasePairs: z
			.array(mcpParaphrasePairInputSchema)
			.max(VOCAB_PARAPHRASE_PAIRS_MAX_COUNT)
			.optional()
			.default([]),
	})
	.strict();

const mcpVocabDeckInputSchema = z
	.object({
		title: z
			.string()
			.trim()
			.max(200)
			.optional()
			.describe(
				"Deck title. Optional if lessonNumber or topic is provided (auto-formatted as 'Lesson 01 – Topic').",
			),
		lessonNumber: z.number().int().min(1).max(9999).nullable().optional(),
		topic: z.string().trim().max(200).nullable().optional(),
		lang: z.string().trim().min(1).max(16).optional(),
		words: z
			.array(mcpVocabWordInputSchema)
			.min(1)
			.max(VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST),
	})
	.strict();

const vocabGroupSummaryOutputSchema = z.object({
	id: z.string(),
	name: z.string(),
	deckCount: z.number().int(),
	createdAt: z.string(),
});

const vocabDeckSummaryOutputSchema = z.object({
	id: z.string(),
	title: z.string(),
	groupId: z.string().nullable(),
	groupName: z.string().nullable(),
	lessonNumber: z.number().int().nullable(),
	topic: z.string().nullable(),
	lang: z.string(),
	wordCount: z.number().int(),
	sourceLibraryDeckId: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
});

const vocabWordViewOutputSchema = z.object({
	id: z.string(),
	word: z.string(),
	entryType: vocabEntryTypeSchema,
	ipa: z.string().nullable(),
	pos: z.string().nullable(),
	translation: z.string(),
	example: z.string().nullable(),
	synonyms: z.array(z.string()),
	paraphrasePairs: z.array(vocabParaphrasePairOutputSchema),
	sortOrder: z.number().int(),
	hasAudio: z.boolean(),
	hasImage: z.boolean(),
});

function formatCsvParseErrors(errors: readonly string[]): string {
	if (errors.length <= MAX_CSV_ERROR_LINES) {
		return `Invalid CSV vocabulary payload: ${errors.join("; ")}`;
	}
	const head = errors.slice(0, MAX_CSV_ERROR_LINES).join("; ");
	const remaining = errors.length - MAX_CSV_ERROR_LINES;
	return `Invalid CSV vocabulary payload: ${head}; ... và còn ${remaining} lỗi khác.`;
}

function formatVocabServiceError(
	failure: VocabServiceFailure,
	context?: { groupId?: string; deckId?: string; wordId?: string },
): string {
	if (failure.code === "VOCAB_DECK_NOT_FOUND") {
		const target = context?.deckId ? ` '${context.deckId}'` : "";
		return `Vocabulary bank deck${target} was not found in your organization. Call list_vocab_decks to inspect available bank decks.`;
	}
	if (failure.code === "VOCAB_GROUP_NOT_FOUND") {
		const target = context?.groupId ? ` '${context.groupId}'` : "";
		return `Vocabulary group${target} was not found in your organization. Call list_vocab_groups to inspect valid group IDs.`;
	}
	if (failure.code === "VOCAB_WORD_NOT_FOUND") {
		const target = context?.wordId ? ` '${context.wordId}'` : "";
		return `Vocabulary word${target} was not found in the specified bank deck. Call get_vocab_deck to inspect word IDs.`;
	}
	return `Error: ${failure.error}.`;
}

export function registerVocabMcpSurface(
	server: McpServer,
	principal: McpPrincipal,
	deps: TeacherMcpDeps,
	urls: TeacherMcpUrls,
): void {
	const now = () => deps.now?.() ?? new Date();

	server.registerResource(
		"vocab-catalog",
		"teacheros://catalog/vocab",
		{
			title: "Teacher OS Vocabulary Bank Catalog",
			description:
				"Vocabulary import limits, CSV headers/aliases, entry types, and safety rules for the organization vocabulary bank.",
			mimeType: "application/json",
		},
		async () => ({
			contents: [
				{
					uri: "teacheros://catalog/vocab",
					mimeType: "application/json",
					text: JSON.stringify(buildVocabCatalog(), null, 2),
				},
			],
		}),
	);

	server.registerPrompt(
		"import_vocab_decks",
		{
			title: "Tạo & import bộ từ vựng IELTS",
			description:
				"Hướng dẫn trợ lý AI soạn và import bộ từ vựng (Word & Chunk, IPA, từ loại, nghĩa tiếng Việt, ví dụ) vào Ngân hàng từ vựng Teacher OS.",
			argsSchema: z.object({
				topic: z.string().trim().min(1).describe("Chủ đề bộ từ vựng"),
				groupName: z
					.string()
					.trim()
					.max(100)
					.optional()
					.describe("Tên nhóm phân loại (tùy chọn, VD: IELTS Speaking)"),
				lessonCount: z
					.string()
					.regex(/^\d+$/)
					.optional()
					.describe("Số buổi học muốn tạo (1-20, mặc định 1)"),
			}),
		},
		async ({ topic, groupName, lessonCount }) => {
			const parsedCount = lessonCount
				? Math.min(20, Math.max(1, Number.parseInt(lessonCount, 10)))
				: 1;
			const groupInstruction = groupName
				? `Đưa bộ từ vào nhóm "${groupName}" (truyền group_name="${groupName}" để tự tìm hoặc tạo nhóm).`
				: "Nếu giáo viên chưa chỉ định nhóm, hãy gọi list_vocab_groups để hỏi hoặc chọn nhóm phù hợp.";
			return {
				messages: [
					{
						role: "user",
						content: {
							type: "text",
							text:
								`Hãy soạn và import ${parsedCount} bộ từ vựng chủ đề "${topic}" vào Ngân hàng từ vựng Teacher OS.\n` +
								"Quy trình bắt buộc:\n" +
								"1. Gọi get_vocab_catalog để nắm rõ giới hạn, định dạng trường (word/chunk, IPA, pos, Vietnamese translation bắt buộc, example) và quy tắc trùng tiêu đề.\n" +
								`2. ${groupInstruction}\n` +
								"3. Soạn đầy đủ cả từ đơn (word) và cụm từ/collocation (chunk) sát ngữ cảnh IELTS, không bỏ trống nghĩa tiếng Việt.\n" +
								"4. Gọi import_vocab_decks (mỗi lần 100-200 từ hoặc dùng CSV nếu danh sách dài) và thông báo rõ kết quả, cảnh báo duplicateTitles (nếu có) cùng đường dẫn quản lý /teacher/vocab.",
						},
					},
				],
			};
		},
	);

	server.registerTool(
		"get_vocab_catalog",
		{
			title: "Get vocabulary catalog",
			description:
				"Get Teacher OS vocabulary bank import limits (50 decks / 500 words / 512 KiB HTTP body limit), CSV headers/aliases, entry types, and safety boundaries. Call this before import_vocab_decks.",
			inputSchema: z.object({}).strict(),
			outputSchema: z.object({
				limits: z.object({
					maxDecksPerRequest: z.number().int(),
					maxWordsPerRequest: z.number().int(),
					recommendedBatchWords: z.string(),
					maxRequestBodyBytes: z.number().int(),
				}),
				entryTypes: z.array(z.string()),
				fields: z.record(z.string(), z.string()),
				csv: z.object({
					headers: z.array(z.string()),
					acceptedAliases: z.record(z.string(), z.array(z.string())),
					sampleCsv: z.string(),
				}),
				rules: z.object({
					destination: z.string(),
					duplicatePolicy: z.string(),
					groupPolicy: z.string(),
					mediaNotice: z.string(),
					safetyNotice: z.string(),
				}),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			return jsonToolResult(
				buildVocabCatalog() as unknown as Record<string, unknown>,
			);
		},
	);

	server.registerTool(
		"list_vocab_groups",
		{
			title: "List vocabulary groups",
			description:
				"List vocabulary groups in the teacher's organization with bank deck counts and pagination.",
			inputSchema: z
				.object({
					limit: z.number().int().min(1).max(50).default(50),
					offset: z.number().int().min(0).default(0),
				})
				.strict(),
			outputSchema: z.object({
				groups: z.array(vocabGroupSummaryOutputSchema),
				total: z.number().int(),
				has_more: z.boolean(),
				next_offset: z.number().int().optional(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ limit, offset }) => {
			const page = await listVocabGroups(deps.getDb(), principal.orgId, {
				bankOnly: true,
				limit,
				offset,
			});
			const bounded = shrinkPageToLimit(page.groups, (slice) => {
				const more = offset + slice.length < page.total;
				return {
					groups: slice,
					total: page.total,
					has_more: more,
					...(more ? { next_offset: offset + slice.length } : {}),
					vocabBankUrl: urls.vocabBank,
				};
			});
			return jsonToolResult(bounded);
		},
	);

	server.registerTool(
		"create_vocab_group",
		{
			title: "Create vocabulary group",
			description:
				"Find an existing vocabulary group by case-insensitive Vietnamese NFC name or create a new one in the organization.",
			inputSchema: z
				.object({
					name: z.string().trim().min(1).max(100),
				})
				.strict(),
			outputSchema: z.object({
				id: z.string(),
				name: z.string(),
				created: z.boolean(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ name }) => {
			const res = await findOrCreateVocabGroupByName(
				deps.getDb(),
				principal.orgId,
				name,
				now(),
			);
			if (!res.ok) return toolError(formatVocabServiceError(res));
			return jsonToolResult({
				...res.data,
				vocabBankUrl: urls.vocabBank,
			});
		},
	);

	server.registerTool(
		"list_vocab_decks",
		{
			title: "List vocabulary bank decks",
			description:
				"List and search vocabulary decks in the organization's Vocabulary Bank (classId = null). Never includes class-assigned decks.",
			inputSchema: z
				.object({
					group_id: z.string().trim().min(1).optional(),
					ungrouped: z.boolean().optional(),
					query: z.string().trim().max(100).optional(),
					limit: z.number().int().min(1).max(50).default(20),
					offset: z.number().int().min(0).default(0),
				})
				.strict(),
			outputSchema: z.object({
				decks: z.array(vocabDeckSummaryOutputSchema),
				total: z.number().int(),
				has_more: z.boolean(),
				next_offset: z.number().int().optional(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ group_id, ungrouped, query, limit, offset }) => {
			if (group_id !== undefined && ungrouped === true) {
				return toolError(
					"Provide either 'group_id' or 'ungrouped: true', not both.",
				);
			}
			const res = await listVocabDecks(deps.getDb(), principal.orgId, {
				bankOnly: true,
				groupId: group_id,
				ungrouped,
				query,
				limit,
				offset,
			});
			if (!res.ok) {
				return toolError(formatVocabServiceError(res, { groupId: group_id }));
			}
			const bounded = shrinkPageToLimit(res.data.items, (slice) => {
				const more = offset + slice.length < res.data.total;
				return {
					decks: slice,
					total: res.data.total,
					has_more: more,
					...(more ? { next_offset: offset + slice.length } : {}),
					vocabBankUrl: urls.vocabBank,
				};
			});
			return jsonToolResult(bounded);
		},
	);

	server.registerTool(
		"get_vocab_deck",
		{
			title: "Get vocabulary bank deck details",
			description:
				"Fetch metadata and paginated words of a single vocabulary bank deck. Never exposes class decks or raw audio storage keys.",
			inputSchema: z
				.object({
					deck_id: z.string().trim().min(1),
					word_limit: z.number().int().min(1).max(100).default(50),
					word_offset: z.number().int().min(0).default(0),
				})
				.strict(),
			outputSchema: z.object({
				deck: vocabDeckSummaryOutputSchema,
				words: z.array(vocabWordViewOutputSchema),
				total_words: z.number().int(),
				has_more_words: z.boolean(),
				next_word_offset: z.number().int().optional(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ deck_id, word_limit, word_offset }) => {
			const res = await getVocabDeckDetail(
				deps.getDb(),
				principal.orgId,
				deck_id,
				{
					bankOnly: true,
					wordLimit: word_limit,
					wordOffset: word_offset,
				},
			);
			if (!res.ok) {
				return toolError(formatVocabServiceError(res, { deckId: deck_id }));
			}
			const detail = res.data;
			const bounded = shrinkPageToLimit(detail.words, (slice) => {
				const more = word_offset + slice.length < detail.totalWords;
				return {
					deck: detail.deck,
					words: slice,
					total_words: detail.totalWords,
					has_more_words: more,
					...(more ? { next_word_offset: word_offset + slice.length } : {}),
					vocabBankUrl: urls.vocabBank,
				};
			});
			return jsonToolResult(bounded);
		},
	);

	server.registerTool(
		"import_vocab_decks",
		{
			title: "Import vocabulary decks into bank",
			description:
				"Import one or more vocabulary decks (up to 50 decks and 500 words total) into the organization's Vocabulary Bank using either structured JSON 'decks' or RFC 4180 'csv'. Always creates new decks and returns non-blocking duplicateTitles warnings.",
			inputSchema: z
				.object({
					group_id: z.string().trim().min(1).optional(),
					group_name: z
						.string()
						.trim()
						.min(1)
						.max(100)
						.optional()
						.describe(
							"Optional group name (find-or-create case-insensitively). Mutually exclusive with group_id.",
						),
					lang: z.string().trim().min(1).max(16).default("en"),
					csv: z
						.string()
						.optional()
						.describe(
							"Raw RFC 4180 CSV content (see get_vocab_catalog for headers). Mutually exclusive with decks.",
						),
					decks: z
						.array(mcpVocabDeckInputSchema)
						.min(1)
						.max(VOCAB_CSV_IMPORT_MAX_DECKS)
						.optional()
						.describe(
							"Structured JSON decks array. Mutually exclusive with csv.",
						),
				})
				.strict(),
			outputSchema: z.object({
				group: z
					.object({
						id: z.string(),
						name: z.string(),
						created: z.boolean(),
					})
					.nullable(),
				importedDecks: z.number().int(),
				importedWords: z.number().int(),
				decks: z.array(
					z.object({
						id: z.string(),
						title: z.string(),
						lessonNumber: z.number().int().nullable(),
						topic: z.string().nullable(),
						lang: z.string(),
						wordCount: z.number().int(),
					}),
				),
				duplicateTitles: z.array(z.string()),
				vocabBankUrl: z.string(),
				mediaNotice: z.string(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ group_id, group_name, lang, csv, decks }) => {
			if (csv !== undefined && decks !== undefined) {
				return toolError("Provide either 'csv' or 'decks', not both.");
			}
			if (csv === undefined && decks === undefined) {
				return toolError("Provide either 'csv' or 'decks'.");
			}
			if (group_id !== undefined && group_name !== undefined) {
				return toolError(
					"Provide either 'group_id' or 'group_name', not both.",
				);
			}

			let normalizedDecks: unknown[];
			if (csv !== undefined) {
				if (csv.trim().length === 0) {
					return toolError("CSV content cannot be empty.");
				}
				const parsedCsv = parseVocabCsv(csv, {
					mode: "create-decks",
					lang,
				});
				if (!parsedCsv.ok) {
					return toolError(formatCsvParseErrors(parsedCsv.errors));
				}
				normalizedDecks = parsedCsv.decks;
			} else {
				const rawDecks = decks ?? [];
				const built: unknown[] = [];
				for (const [idx, d] of rawDecks.entries()) {
					const resolvedTitle = (
						d.title?.trim() ||
						formatVocabLessonDeckTitle(d.lessonNumber ?? null, d.topic ?? null)
					)
						.trim()
						.slice(0, 200);
					if (resolvedTitle.length === 0) {
						return toolError(
							`Deck at decks[${idx}] must provide a non-empty 'title', or at least 'lessonNumber' or 'topic'.`,
						);
					}
					built.push({
						title: resolvedTitle,
						lessonNumber: d.lessonNumber ?? null,
						topic: d.topic ?? null,
						lang: d.lang ?? lang,
						words: d.words,
					});
				}
				normalizedDecks = built;
			}

			const validatedImport = vocabDeckCsvImportSchema.safeParse({
				classId: null,
				...(group_id !== undefined ? { groupId: group_id } : {}),
				decks: normalizedDecks,
			});
			if (!validatedImport.success) {
				return toolError(
					`Invalid vocabulary import payload: ${formatZodIssues(validatedImport.error.issues)}.`,
				);
			}

			const db = deps.getDb();
			const ts = now();

			let resolvedGroup: { id: string; name: string; created: boolean } | null =
				null;
			if (group_id !== undefined) {
				const groupCheck = await requireOrgGroup(db, principal.orgId, group_id);
				if (!groupCheck.ok) {
					return toolError(
						formatVocabServiceError(groupCheck, { groupId: group_id }),
					);
				}
				resolvedGroup = {
					id: groupCheck.data.id,
					name: groupCheck.data.name,
					created: false,
				};
			} else if (group_name !== undefined) {
				const groupRes = await findOrCreateVocabGroupByName(
					db,
					principal.orgId,
					group_name,
					ts,
				);
				if (!groupRes.ok) {
					return toolError(formatVocabServiceError(groupRes));
				}
				resolvedGroup = groupRes.data;
			}

			const imported = await importVocabDecks(
				db,
				principal.orgId,
				{
					classId: null,
					groupId: resolvedGroup?.id ?? null,
					decks: validatedImport.data.decks,
				},
				{
					detectDuplicateTitles: true,
					now: ts,
					autoAudio: {
						getMediaStore: deps.getMediaStore,
						getVocabAudioGenerator: deps.getVocabAudioGenerator,
						runInBackground: deps.runInBackground,
					},
				},
			);
			if (!imported.ok) {
				return toolError(
					formatVocabServiceError(imported, { groupId: resolvedGroup?.id }),
				);
			}

			return jsonToolResult({
				group: resolvedGroup,
				importedDecks: imported.data.importedDecks,
				importedWords: imported.data.importedWords,
				decks: imported.data.decks,
				duplicateTitles: imported.data.duplicateTitles,
				vocabBankUrl: urls.vocabBank,
				mediaNotice:
					"Khi máy chủ cấu hình VieNeu TTS, audio phát âm giọng Michael đang được tự sinh nền cho tối đa 20 từ tiếng Anh đầu tiên. Giáo viên có thể mở /teacher/vocab để nghe thử, tạo hàng loạt các từ còn lại hoặc tải file âm thanh/ảnh thủ công.",
			});
		},
	);

	server.registerTool(
		"append_vocab_words",
		{
			title: "Append words to vocabulary bank deck",
			description:
				"Append vocabulary words (JSON 'words' or RFC 4180 'csv') after the highest existing sortOrder in an existing Vocabulary Bank deck.",
			inputSchema: z
				.object({
					deck_id: z.string().trim().min(1),
					csv: z
						.string()
						.optional()
						.describe("Raw CSV words. Mutually exclusive with words."),
					words: z
						.array(mcpVocabWordInputSchema)
						.min(1)
						.max(VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST)
						.optional()
						.describe("Structured JSON words. Mutually exclusive with csv."),
				})
				.strict(),
			outputSchema: z.object({
				deckId: z.string(),
				title: z.string(),
				importedWords: z.number().int(),
				totalWords: z.number().int(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ deck_id, csv, words }) => {
			if (csv !== undefined && words !== undefined) {
				return toolError("Provide either 'csv' or 'words', not both.");
			}
			if (csv === undefined && words === undefined) {
				return toolError("Provide either 'csv' or 'words'.");
			}

			let rawWords: unknown[];
			if (csv !== undefined) {
				if (csv.trim().length === 0) {
					return toolError("CSV content cannot be empty.");
				}
				const parsedCsv = parseVocabCsv(csv, { mode: "append-words" });
				if (!parsedCsv.ok) {
					return toolError(formatCsvParseErrors(parsedCsv.errors));
				}
				rawWords = parsedCsv.words;
			} else {
				rawWords = words ?? [];
			}

			const validatedWords = vocabDeckWordsImportSchema.safeParse({
				words: rawWords,
			});
			if (!validatedWords.success) {
				return toolError(
					`Invalid words payload: ${formatZodIssues(validatedWords.error.issues)}.`,
				);
			}

			const res = await appendVocabWords(
				deps.getDb(),
				principal.orgId,
				deck_id,
				validatedWords.data.words,
				{
					bankOnly: true,
					now: now(),
					autoAudio: {
						getMediaStore: deps.getMediaStore,
						getVocabAudioGenerator: deps.getVocabAudioGenerator,
						runInBackground: deps.runInBackground,
					},
				},
			);
			if (!res.ok) {
				return toolError(formatVocabServiceError(res, { deckId: deck_id }));
			}

			return jsonToolResult({
				deckId: res.data.id,
				title: res.data.title,
				importedWords: res.data.importedWords,
				totalWords: res.data.totalWords,
				vocabBankUrl: urls.vocabBank,
			});
		},
	);

	server.registerTool(
		"update_vocab_deck",
		{
			title: "Update vocabulary bank deck metadata",
			description:
				"Update metadata (title, lessonNumber, topic, lang, group) of an existing Vocabulary Bank deck. Pass group_id: null to ungroup; omit group_id and group_name to keep current group.",
			inputSchema: z
				.object({
					deck_id: z.string().trim().min(1),
					title: z.string().trim().min(1).max(200).optional(),
					lessonNumber: z.number().int().min(1).max(9999).nullable().optional(),
					topic: z.string().trim().max(200).nullable().optional(),
					lang: z.string().trim().min(1).max(16).optional(),
					group_id: z.string().trim().min(1).nullable().optional(),
					group_name: z
						.string()
						.trim()
						.min(1)
						.max(100)
						.optional()
						.describe(
							"Find-or-create target group by name. Mutually exclusive with group_id.",
						),
				})
				.strict(),
			outputSchema: z.object({
				id: z.string(),
				title: z.string(),
				groupId: z.string().nullable(),
				groupName: z.string().nullable(),
				lessonNumber: z.number().int().nullable(),
				topic: z.string().nullable(),
				lang: z.string(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({
			deck_id,
			title,
			lessonNumber,
			topic,
			lang,
			group_id,
			group_name,
		}) => {
			if (group_id !== undefined && group_name !== undefined) {
				return toolError(
					"Provide either 'group_id' or 'group_name', not both.",
				);
			}
			if (
				title === undefined &&
				lessonNumber === undefined &&
				topic === undefined &&
				lang === undefined &&
				group_id === undefined &&
				group_name === undefined
			) {
				return toolError(
					"Provide at least one field to update (title, lessonNumber, topic, lang, group_id, or group_name).",
				);
			}

			const db = deps.getDb();
			const ts = now();

			let resolvedGroupId: string | null | undefined = group_id;
			if (group_name !== undefined) {
				// Verify target bank deck BEFORE creating a group so bad/class deck IDs never create orphan groups.
				const deckCheck = await requireOrgDeck(db, principal.orgId, deck_id, {
					bankOnly: true,
				});
				if (!deckCheck.ok) {
					return toolError(
						formatVocabServiceError(deckCheck, { deckId: deck_id }),
					);
				}
				const groupRes = await findOrCreateVocabGroupByName(
					db,
					principal.orgId,
					group_name,
					ts,
				);
				if (!groupRes.ok) {
					return toolError(formatVocabServiceError(groupRes));
				}
				resolvedGroupId = groupRes.data.id;
			}

			const updated = await updateVocabDeck(
				db,
				principal.orgId,
				{
					deckId: deck_id,
					title,
					lessonNumber,
					topic,
					lang,
					groupId: resolvedGroupId,
				},
				{ bankOnly: true, now: ts },
			);
			if (!updated.ok) {
				return toolError(
					formatVocabServiceError(updated, {
						deckId: deck_id,
						groupId: typeof resolvedGroupId === "string" ? resolvedGroupId : "",
					}),
				);
			}

			return jsonToolResult({
				...updated.data,
				vocabBankUrl: urls.vocabBank,
			});
		},
	);

	server.registerTool(
		"upsert_vocab_word",
		{
			title: "Create or patch a vocabulary word",
			description:
				"Create a new word in a Vocabulary Bank deck (when word_id is omitted; word and translation are required) or partially patch an existing word (when word_id is provided; preserves untouched fields and pronunciation audio).",
			inputSchema: z
				.object({
					deck_id: z.string().trim().min(1),
					word_id: z
						.string()
						.trim()
						.min(1)
						.optional()
						.describe(
							"Existing word ID inside the bank deck to patch. Omit to create a new word.",
						),
					word: z.string().trim().min(1).max(200).optional(),
					entryType: vocabEntryTypeSchema.optional(),
					ipa: z.string().trim().max(200).nullable().optional(),
					pos: z.string().trim().max(100).nullable().optional(),
					translation: z.string().trim().min(1).max(500).optional(),
					example: z.string().trim().max(1000).nullable().optional(),
					synonyms: z
						.array(z.string().trim().min(1).max(VOCAB_SYNONYM_MAX_LENGTH))
						.max(VOCAB_SYNONYMS_MAX_COUNT)
						.optional(),
					paraphrasePairs: z
						.array(mcpParaphrasePairInputSchema)
						.max(VOCAB_PARAPHRASE_PAIRS_MAX_COUNT)
						.optional()
						.describe(
							"Optional list of up to 8 paraphrase pairs { source, target, note? }. Omit on patch to preserve existing pairs; pass [] to clear.",
						),
					sortOrder: z.number().int().min(0).optional(),
				})
				.strict(),
			outputSchema: z.object({
				id: z.string(),
				deckId: z.string(),
				created: z.boolean(),
				word: z.string(),
				entryType: vocabEntryTypeSchema,
				ipa: z.string().nullable(),
				pos: z.string().nullable(),
				translation: z.string(),
				example: z.string().nullable(),
				synonyms: z.array(z.string()),
				paraphrasePairs: z.array(vocabParaphrasePairOutputSchema),
				sortOrder: z.number().int(),
				hasAudio: z.boolean(),
				hasImage: z.boolean(),
				vocabBankUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({
			deck_id,
			word_id,
			word,
			entryType,
			ipa,
			pos,
			translation,
			example,
			synonyms,
			paraphrasePairs,
			sortOrder,
		}) => {
			if (word_id === undefined) {
				if (!word || !translation) {
					return toolError(
						"Both 'word' and 'translation' are required when creating a new vocabulary entry (word_id omitted).",
					);
				}
			} else if (
				word === undefined &&
				entryType === undefined &&
				ipa === undefined &&
				pos === undefined &&
				translation === undefined &&
				example === undefined &&
				synonyms === undefined &&
				paraphrasePairs === undefined &&
				sortOrder === undefined
			) {
				return toolError(
					"Provide at least one field to update when 'word_id' is specified.",
				);
			}

			const parsedSynonyms =
				synonyms !== undefined
					? vocabSynonymsInputSchema.safeParse(synonyms)
					: undefined;
			if (parsedSynonyms && !parsedSynonyms.success) {
				return toolError(
					`Invalid synonyms: ${formatZodIssues(parsedSynonyms.error.issues)}.`,
				);
			}

			const parsedParaphrasePairs =
				paraphrasePairs !== undefined
					? vocabParaphrasePairsInputSchema.safeParse(paraphrasePairs)
					: undefined;
			if (parsedParaphrasePairs && !parsedParaphrasePairs.success) {
				return toolError(
					`Invalid paraphrasePairs: ${formatZodIssues(parsedParaphrasePairs.error.issues)}.`,
				);
			}

			const res = await upsertBankVocabWord(
				deps.getDb(),
				principal.orgId,
				{
					deckId: deck_id,
					wordId: word_id,
					word,
					entryType,
					ipa,
					pos,
					translation,
					example,
					...(parsedSynonyms ? { synonyms: parsedSynonyms.data } : {}),
					...(parsedParaphrasePairs
						? { paraphrasePairs: parsedParaphrasePairs.data }
						: {}),
					sortOrder,
				},
				now(),
				{
					getMediaStore: deps.getMediaStore,
					getVocabAudioGenerator: deps.getVocabAudioGenerator,
					runInBackground: deps.runInBackground,
				},
			);
			if (!res.ok) {
				return toolError(
					formatVocabServiceError(res, { deckId: deck_id, wordId: word_id }),
				);
			}

			return jsonToolResult({
				...res.data,
				vocabBankUrl: urls.vocabBank,
			});
		},
	);
}
