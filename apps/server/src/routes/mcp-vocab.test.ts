import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { isVieneuAudioKey } from "@teacher-os/api/lib/vieneu-vocab-audio";
import { VOCAB_SAMPLE_CSV_CONTENT } from "@teacher-os/api/lib/vocab-csv";
import { mcpTokenCreateResponseSchema } from "@teacher-os/api/mcp-token-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { MediaStore } from "../lib/media-store";
import { createFakeVocabAudioGenerator } from "../lib/vocab/fake-audio-generator";
import type { SessionUser } from "../session";

const ORIGIN = "http://localhost:8001";
const APP_ORIGIN = "http://localhost:8001/teacher";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	"teacher-1": {
		userId: "u-t1",
		userName: "Cô Mỹ",
		email: "my@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"teacher-2": {
		userId: "u-t2",
		userName: "Thầy Nam",
		email: "nam@test.local",
		emailVerified: true,
		role: "teacher",
	},
};

function parseStructured<T>(result: {
	isError?: boolean;
	content: Array<{ type: string; text?: string }>;
	structuredContent?: Record<string, unknown>;
}): T {
	expect(result.isError).not.toBe(true);
	if (result.structuredContent) return result.structuredContent as T;
	const textBlock = result.content.find((c) => c.type === "text");
	expect(textBlock?.text).toBeTruthy();
	return JSON.parse(textBlock?.text ?? "{}") as T;
}

function errorText(result: {
	isError?: boolean;
	content: Array<{ type: string; text?: string }>;
}): string {
	expect(result.isError).toBe(true);
	return result.content.find((c) => c.type === "text")?.text ?? "";
}

describe("Remote MCP vocabulary bank tools (/mcp)", () => {
	let app: ServerApp;
	let db: Db;
	let nowMs = Date.UTC(2026, 11, 2, 9, 0, 0);
	let teacher1Token = "";
	let teacher2Token = "";

	const classDeckId = "cls-deck-1";
	const org2BankDeckId = "org2-bank-deck-1";
	const org2GroupId = "org2-group-1";

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const rawDb = drizzle(client, { schema });
		await migrate(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		db = rawDb as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-t1",
				name: "Cô Mỹ",
				email: "my@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-t2",
				name: "Thầy Nam",
				email: "nam@test.local",
				emailVerified: true,
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-1", orgId: "org-1", userId: "u-t1", role: "teacher" },
			{ id: "m-2", orgId: "org-2", userId: "u-t2", role: "teacher" },
		]);
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: "IELTS 6.5",
			level: "IELTS 6.5",
			mode: "Online",
			schedule: "T3 & T6",
			sessionsDone: 0,
			sessionsTotal: 20,
			status: "active",
		});

		// Seed a class-assigned deck in org-1 and a bank deck + group in org-2 for IDOR/boundary tests
		await db.insert(schema.vocabGroup).values({
			id: org2GroupId,
			orgId: "org-2",
			name: "Org 2 Private Group",
			normalizedName: "org 2 private group",
		});
		await db.insert(schema.vocabDeck).values([
			{
				id: classDeckId,
				orgId: "org-1",
				classId: "cls-1",
				title: "Class Private Deck",
				lang: "en",
			},
			{
				id: org2BankDeckId,
				orgId: "org-2",
				classId: null,
				groupId: org2GroupId,
				title: "Org 2 Bank Deck",
				lang: "en",
			},
		]);
		await db.insert(schema.vocabWord).values([
			{
				id: "cls-word-1",
				deckId: classDeckId,
				word: "restricted",
				entryType: "word",
				translation: "bị hạn chế",
				sortOrder: 0,
			},
			{
				id: "org2-word-1",
				deckId: org2BankDeckId,
				word: "foreign",
				entryType: "word",
				translation: "ngoại lai",
				sortOrder: 0,
			},
		]);

		app = buildApp({
			getDb: () => db,
			corsOrigin: ORIGIN,
			teacherEmails: ["my@test.local", "nam@test.local"],
			appOrigin: APP_ORIGIN,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date(nowMs),
		});

		const res1 = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "Teacher 1 Vocab", expiresInDays: 90 }),
		});
		teacher1Token = mcpTokenCreateResponseSchema.parse(
			await res1.json(),
		).rawToken;

		const res2 = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-2",
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "Teacher 2 Vocab", expiresInDays: 90 }),
		});
		teacher2Token = mcpTokenCreateResponseSchema.parse(
			await res2.json(),
		).rawToken;
	});

	async function connectMcp(token: string) {
		const client = new Client({
			name: "vitest-mcp-vocab-client",
			version: "1.0.0",
		});
		const transport = new StreamableHTTPClientTransport(
			new URL("http://localhost:8000/mcp"),
			{
				fetch: async (input, init) => {
					const req =
						input instanceof Request ? input : new Request(input, init);
					return app.fetch(req);
				},
				requestInit: {
					headers: { Authorization: `Bearer ${token}` },
				},
			},
		);
		await client.connect(transport);
		return {
			client,
			close: async () => {
				await client.close();
			},
		};
	}

	async function snapshot(userKey: "teacher-1" | "teacher-2") {
		const res = await app.request("/api/kernel", {
			headers: { "x-test-user": userKey },
		});
		expect(res.status).toBe(200);
		return (await res.json()) as KernelSnapshot;
	}

	test("reads vocab catalog, resource, and prompt cleanly", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			const catRes = await client.callTool({
				name: "get_vocab_catalog",
				arguments: {},
			});
			const cat = parseStructured<{
				limits: {
					maxDecksPerRequest: number;
					maxWordsPerRequest: number;
					maxRequestBodyBytes: number;
				};
				entryTypes: string[];
				csv: { headers: string[]; sampleCsv: string };
				rules: { destination: string; mediaNotice: string };
			}>(catRes as never);
			expect(cat.limits.maxDecksPerRequest).toBe(50);
			expect(cat.limits.maxWordsPerRequest).toBe(500);
			expect(cat.limits.maxRequestBodyBytes).toBe(512 * 1024);
			expect(cat.entryTypes).toEqual(["word", "chunk"]);
			expect(cat.csv.headers).toContain("Word / Chunk");
			expect(cat.csv.sampleCsv).toContain("Vietnamese");
			expect(cat.rules.destination).toContain("/teacher/vocab");

			const resource = await client.readResource({
				uri: "teacheros://catalog/vocab",
			});
			const content = resource.contents[0];
			expect(content?.mimeType).toBe("application/json");
			expect(content && "text" in content ? content.text : "").toContain(
				"duplicatePolicy",
			);

			const prompt = await client.getPrompt({
				name: "import_vocab_decks",
				arguments: {
					topic: "Technology & AI",
					groupName: "IELTS Writing",
					lessonCount: "3",
				},
			});
			expect(prompt.messages[0]?.content).toBeDefined();
		} finally {
			await close();
		}
	});

	test("creates and lists vocab groups idempotently (Vietnamese NFC, concurrent race, bank-only deckCount)", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			const g1 = parseStructured<{
				id: string;
				name: string;
				created: boolean;
				vocabBankUrl: string;
			}>(
				(await client.callTool({
					name: "create_vocab_group",
					arguments: { name: "IELTS Tiếng Việt" },
				})) as never,
			);
			expect(g1.created).toBe(true);
			expect(g1.name).toBe("IELTS Tiếng Việt");
			expect(g1.vocabBankUrl).toBe(`${APP_ORIGIN}/vocab`);

			// Attach a class deck to g1 — must NOT count toward bank deckCount!
			await db.insert(schema.vocabDeck).values({
				id: "cls-deck-in-g1",
				orgId: "org-1",
				classId: "cls-1",
				groupId: g1.id,
				title: "Class Deck In Group",
				lang: "en",
			});

			// Same name in different case & NFD normalized form returns existing group
			const nfdDifferentCase = "ielts tiếng việt".normalize("NFD");
			const g1Again = parseStructured<{
				id: string;
				name: string;
				created: boolean;
			}>(
				(await client.callTool({
					name: "create_vocab_group",
					arguments: { name: nfdDifferentCase },
				})) as never,
			);
			expect(g1Again.id).toBe(g1.id);
			expect(g1Again.name).toBe("IELTS Tiếng Việt");
			expect(g1Again.created).toBe(false);

			// Concurrent creation of the same group name returns the exact same ID without error
			nowMs += 1000;
			const [raceA, raceB] = await Promise.all([
				client.callTool({
					name: "create_vocab_group",
					arguments: { name: "Concurrent Đời Sống" },
				}),
				client.callTool({
					name: "create_vocab_group",
					arguments: { name: "concurrent đời sống" },
				}),
			]);
			const resA = parseStructured<{ id: string; created: boolean }>(
				raceA as never,
			);
			const resB = parseStructured<{ id: string; created: boolean }>(
				raceB as never,
			);
			expect(resA.id).toBe(resB.id);
			expect([resA.created, resB.created].sort()).toEqual([false, true]);

			// Pagination + bank-only deckCount
			const page1 = parseStructured<{
				groups: Array<{ id: string; name: string; deckCount: number }>;
				total: number;
				has_more: boolean;
				next_offset?: number;
				vocabBankUrl: string;
			}>(
				(await client.callTool({
					name: "list_vocab_groups",
					arguments: { limit: 1, offset: 0 },
				})) as never,
			);
			expect(page1.total).toBe(2);
			expect(page1.groups).toHaveLength(1);
			expect(page1.groups[0]?.id).toBe(g1.id);
			expect(page1.groups[0]?.deckCount).toBe(0);
			expect(page1.has_more).toBe(true);
			expect(page1.next_offset).toBe(1);

			const page2 = parseStructured<{
				groups: Array<{ id: string; name: string; deckCount: number }>;
				total: number;
				has_more: boolean;
				next_offset?: number;
			}>(
				(await client.callTool({
					name: "list_vocab_groups",
					arguments: { limit: 1, offset: 1 },
				})) as never,
			);
			expect(page2.total).toBe(2);
			expect(page2.groups).toHaveLength(1);
			expect(page2.groups[0]?.id).toBe(resA.id);
			expect(page2.groups[0]?.deckCount).toBe(0);
			expect(page2.has_more).toBe(false);
			expect(page2.next_offset).toBeUndefined();
		} finally {
			await close();
		}
	});

	test("imports vocab decks via JSON and CSV, enforces caps/validation, warns on duplicateTitles, and syncs kernel snapshot", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			// 1. JSON import with 2 decks (>8 words in deck 1 to exercise D1 batch chunking, auto-title on deck 2)
			const twelveWords = Array.from({ length: 12 }, (_, idx) => ({
				word: idx % 2 === 0 ? `phrase_${idx}` : `word-${idx}`,
				entryType: idx % 2 === 0 ? ("chunk" as const) : ("word" as const),
				ipa: `/w${idx}/`,
				pos: idx % 2 === 0 ? "phr." : "n.",
				translation: `nghĩa ${idx}`,
				example: `Example ${idx}.`,
			}));
			nowMs += 1000;
			const jsonImport = parseStructured<{
				group: { id: string; name: string; created: boolean } | null;
				importedDecks: number;
				importedWords: number;
				decks: Array<{
					id: string;
					title: string;
					lessonNumber: number | null;
					topic: string | null;
					lang: string;
					wordCount: number;
				}>;
				duplicateTitles: string[];
				vocabBankUrl: string;
				mediaNotice: string;
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						group_name: "Đời sống & Công nghệ",
						decks: [
							{
								title: "Lesson 01 – Đời sống hiện đại",
								lessonNumber: 1,
								topic: "Đời sống hiện đại",
								words: twelveWords,
							},
							{
								lessonNumber: 2,
								topic: "Smart Cities",
								words: [
									{
										word: "infrastructure",
										translation: "cơ sở hạ tầng",
									},
								],
							},
						],
					},
				})) as never,
			);

			expect(jsonImport.group).toMatchObject({
				name: "Đời sống & Công nghệ",
				created: true,
			});
			expect(jsonImport.importedDecks).toBe(2);
			expect(jsonImport.importedWords).toBe(13);
			expect(jsonImport.decks[0]?.wordCount).toBe(12);
			expect(jsonImport.decks[1]?.title).toBe("Lesson 02 – Smart Cities");
			expect(jsonImport.duplicateTitles).toEqual([]);
			expect(jsonImport.vocabBankUrl).toBe(`${APP_ORIGIN}/vocab`);
			expect(jsonImport.mediaNotice).toContain("/teacher/vocab");

			// Auto-generated title truncation when topic is 195 chars
			const longTopic = "A".repeat(195);
			const longTopicRes = parseStructured<{
				decks: Array<{ title: string }>;
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						decks: [
							{
								lessonNumber: 1,
								topic: longTopic,
								words: [{ word: "compact", translation: "gọn nhẹ" }],
							},
						],
					},
				})) as never,
			);
			expect(longTopicRes.decks[0]?.title.length).toBe(200);

			// 2. CSV import using VOCAB_SAMPLE_CSV_CONTENT (28 words: 16 word + 12 chunk) into the same group
			nowMs += 1000;
			const csvImport = parseStructured<{
				group: { id: string; name: string; created: boolean } | null;
				importedDecks: number;
				importedWords: number;
				decks: Array<{ id: string; title: string; wordCount: number }>;
				duplicateTitles: string[];
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						group_id: jsonImport.group?.id,
						csv: VOCAB_SAMPLE_CSV_CONTENT,
					},
				})) as never,
			);
			expect(csvImport.group?.id).toBe(jsonImport.group?.id);
			expect(csvImport.group?.created).toBe(false);
			expect(csvImport.importedDecks).toBe(1);
			expect(csvImport.importedWords).toBe(28);
			expect(csvImport.decks[0]?.title).toBe(
				"Lesson 01 – Friends & Introductions",
			);
			expect(csvImport.duplicateTitles).toEqual([]);

			// 3. Duplicate title warnings:
			//    - Same group as existing deck + intra-batch duplicate -> both reported cleanly (deduplicated)
			const dupInSameGroup = parseStructured<{
				importedDecks: number;
				duplicateTitles: string[];
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						group_id: jsonImport.group?.id,
						decks: [
							{
								title: "lesson 01 – đời sống hiện đại",
								words: [{ word: "urban", translation: "đô thị" }],
							},
							{
								title: "Unique Batch Title",
								words: [{ word: "rural", translation: "nông thôn" }],
							},
							{
								title: "unique batch title",
								words: [{ word: "suburb", translation: "ngoại ô" }],
							},
						],
					},
				})) as never,
			);
			expect(dupInSameGroup.importedDecks).toBe(3);
			expect(dupInSameGroup.duplicateTitles).toEqual([
				"lesson 01 – đời sống hiện đại",
				"unique batch title",
			]);

			//    - Same title in DIFFERENT group -> NO duplicate warning
			const diffGroupImport = parseStructured<{ duplicateTitles: string[] }>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						group_name: "Another Group",
						decks: [
							{
								title: "Lesson 01 – Đời sống hiện đại",
								words: [{ word: "fresh", translation: "mới mẻ" }],
							},
						],
					},
				})) as never,
			);
			expect(diffGroupImport.duplicateTitles).toEqual([]);

			//    - Ungrouped (group_id IS NULL) duplicate check matches existing ungrouped deck
			await client.callTool({
				name: "import_vocab_decks",
				arguments: {
					decks: [
						{
							title: "Ungrouped Deck X",
							words: [{ word: "solo", translation: "độc lập" }],
						},
					],
				},
			});
			const dupUngrouped = parseStructured<{ duplicateTitles: string[] }>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						decks: [
							{
								title: "ungrouped deck x",
								words: [{ word: "alone", translation: "một mình" }],
							},
						],
					},
				})) as never,
			);
			expect(dupUngrouped.duplicateTitles).toEqual(["ungrouped deck x"]);

			// 4. Snapshot check: all imported decks live in bank (classId === null)
			const snap = await snapshot("teacher-1");
			const importedSnapDeck = snap.vocabDecks.find(
				(d) => d.id === csvImport.decks[0]?.id,
			);
			expect(importedSnapDeck).toMatchObject({
				classId: null,
				groupId: jsonImport.group?.id,
				wordCount: 28,
			});

			// 5. Validation errors must NOT create orphan groups
			const groupsBeforeInvalid = await db
				.select({ id: schema.vocabGroup.id })
				.from(schema.vocabGroup)
				.where(eq(schema.vocabGroup.orgId, "org-1"));

			//    - Missing both csv & decks
			const neitherRes = await client.callTool({
				name: "import_vocab_decks",
				arguments: { group_name: "Should Not Exist" },
			});
			expect(errorText(neitherRes as never)).toContain(
				"either 'csv' or 'decks'",
			);

			//    - Both csv & decks
			const bothRes = await client.callTool({
				name: "import_vocab_decks",
				arguments: {
					group_name: "Should Not Exist",
					csv: "",
					decks: [
						{
							title: "X",
							words: [{ word: "a", translation: "b" }],
						},
					],
				},
			});
			expect(errorText(bothRes as never)).toContain("not both");

			//    - Empty translation on JSON
			const emptyTranslationRes = await client.callTool({
				name: "import_vocab_decks",
				arguments: {
					group_name: "Should Not Exist",
					decks: [
						{
							title: "No Translation",
							words: [{ word: "hello", translation: "   " }],
						},
					],
				},
			});
			expect(emptyTranslationRes.isError).toBe(true);

			//    - Exceeding 500 total words across multiple JSON decks
			const over500Decks = Array.from({ length: 11 }, (_, idx) => ({
				title: `Overload ${idx}`,
				words: Array.from({ length: 50 }, (__, wIdx) => ({
					word: `w-${idx}-${wIdx}`,
					translation: `nghĩa ${wIdx}`,
				})),
			}));
			const over500Res = await client.callTool({
				name: "import_vocab_decks",
				arguments: {
					group_name: "Should Not Exist",
					decks: over500Decks,
				},
			});
			expect(errorText(over500Res as never)).toContain("500");

			//    - Multi-line bad CSV errors are truncated cleanly
			const badCsvLines = [
				"Lesson,Topic,Word / Chunk,Vietnamese",
				...Array.from({ length: 30 }, () => "1,Topic,,"),
			].join("\n");
			const badCsvRes = await client.callTool({
				name: "import_vocab_decks",
				arguments: {
					group_name: "Should Not Exist",
					csv: badCsvLines,
				},
			});
			expect(errorText(badCsvRes as never)).toContain("lỗi khác");

			const groupsAfterInvalid = await db
				.select({ id: schema.vocabGroup.id })
				.from(schema.vocabGroup)
				.where(eq(schema.vocabGroup.orgId, "org-1"));
			expect(groupsAfterInvalid).toHaveLength(groupsBeforeInvalid.length);
		} finally {
			await close();
		}
	});

	test("lists, inspects, appends, updates decks, and patches words while preserving audio", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			const groupA = parseStructured<{ id: string; name: string }>(
				(await client.callTool({
					name: "create_vocab_group",
					arguments: { name: "Group A" },
				})) as never,
			);
			const groupB = parseStructured<{ id: string; name: string }>(
				(await client.callTool({
					name: "create_vocab_group",
					arguments: { name: "Group B" },
				})) as never,
			);

			const imported = parseStructured<{
				decks: Array<{ id: string }>;
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						group_id: groupA.id,
						decks: [
							{
								title: "Unit_100% Đời Sống",
								lessonNumber: 3,
								topic: "Đời Sống",
								words: [
									{
										word: "resilient",
										ipa: "/rɪˈzɪliənt/",
										pos: "adj.",
										translation: "kiên cường",
										example: "Old example.",
									},
								],
							},
						],
					},
				})) as never,
			);
			const deckId = imported.decks[0]?.id ?? "";
			expect(deckId).toBeTruthy();

			// Search ASCII wildcard literals (_ and %) + Vietnamese NFC/Đ-folding
			const wildcardSearch = parseStructured<{
				decks: Array<{ id: string; title: string }>;
			}>(
				(await client.callTool({
					name: "list_vocab_decks",
					arguments: { query: "Unit_100%" },
				})) as never,
			);
			expect(wildcardSearch.decks.map((d) => d.id)).toEqual([deckId]);

			const wrongWildcard = parseStructured<{
				decks: Array<{ id: string }>;
			}>(
				(await client.callTool({
					name: "list_vocab_decks",
					arguments: { query: "UnitX100" },
				})) as never,
			);
			expect(wrongWildcard.decks).toEqual([]);

			const viSearch = parseStructured<{
				decks: Array<{ id: string }>;
			}>(
				(await client.callTool({
					name: "list_vocab_decks",
					arguments: { query: "đời sống".normalize("NFD") },
				})) as never,
			);
			expect(viSearch.decks.map((d) => d.id)).toContain(deckId);

			// List excludes class-assigned decks and org-2 decks
			const allBankDecks = parseStructured<{
				decks: Array<{ id: string }>;
			}>(
				(await client.callTool({
					name: "list_vocab_decks",
					arguments: { limit: 50 },
				})) as never,
			);
			const bankIds = allBankDecks.decks.map((d) => d.id);
			expect(bankIds).not.toContain(classDeckId);
			expect(bankIds).not.toContain(org2BankDeckId);

			// Reject group_id + ungrouped together
			const conflictFilter = await client.callTool({
				name: "list_vocab_decks",
				arguments: { group_id: groupA.id, ungrouped: true },
			});
			expect(conflictFilter.isError).toBe(true);

			// Filter ungrouped only
			const ungroupedList = parseStructured<{
				decks: Array<{ id: string; groupId: string | null }>;
			}>(
				(await client.callTool({
					name: "list_vocab_decks",
					arguments: { ungrouped: true },
				})) as never,
			);
			expect(ungroupedList.decks.every((d) => d.groupId === null)).toBe(true);

			// Append words via JSON and CSV
			const appendedJson = parseStructured<{
				importedWords: number;
				totalWords: number;
			}>(
				(await client.callTool({
					name: "append_vocab_words",
					arguments: {
						deck_id: deckId,
						words: [
							{ word: "adaptable", translation: "dễ thích nghi" },
							{
								word: "bounce back",
								entryType: "chunk",
								translation: "hồi phục nhanh",
							},
						],
					},
				})) as never,
			);
			expect(appendedJson.importedWords).toBe(2);
			expect(appendedJson.totalWords).toBe(3);

			const appendedCsv = parseStructured<{
				importedWords: number;
				totalWords: number;
			}>(
				(await client.callTool({
					name: "append_vocab_words",
					arguments: {
						deck_id: deckId,
						csv: "Word / Chunk,Vietnamese\npersevere,kiên trì",
					},
				})) as never,
			);
			expect(appendedCsv.importedWords).toBe(1);
			expect(appendedCsv.totalWords).toBe(4);

			// Attach audioKey directly in DB to word #1 to verify MCP never leaks or clears it
			const firstDetail = parseStructured<{
				deck: { id: string; groupName: string | null; wordCount: number };
				words: Array<
					Record<string, unknown> & { id: string; sortOrder: number }
				>;
				total_words: number;
				has_more_words: boolean;
				next_word_offset?: number;
			}>(
				(await client.callTool({
					name: "get_vocab_deck",
					arguments: { deck_id: deckId, word_limit: 2, word_offset: 0 },
				})) as never,
			);
			expect(firstDetail.deck.groupName).toBe("Group A");
			expect(firstDetail.total_words).toBe(4);
			expect(firstDetail.words).toHaveLength(2);
			expect(firstDetail.has_more_words).toBe(true);
			expect(firstDetail.next_word_offset).toBe(2);

			const targetWordId = firstDetail.words[0]?.id ?? "";
			expect(firstDetail.words[0]?.audioKey).toBeUndefined();
			expect(firstDetail.words[0]?.audioUrl).toBeUndefined();
			expect(firstDetail.words[0]?.hasAudio).toBe(false);

			await db
				.update(schema.vocabWord)
				.set({ audioKey: `vocab/org-1/${targetWordId}/mock.mp3` })
				.where(eq(schema.vocabWord.id, targetWordId));

			// Patch ONLY ipa via upsert_vocab_word -> preserves pos, translation, example, sortOrder, and audioKey!
			const patchedWord = parseStructured<{
				id: string;
				created: boolean;
				word: string;
				ipa: string | null;
				pos: string | null;
				translation: string;
				example: string | null;
				sortOrder: number;
				hasAudio: boolean;
			}>(
				(await client.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: deckId,
						word_id: targetWordId,
						ipa: "/rɪˈzɪl.jənt/",
					},
				})) as never,
			);
			expect(patchedWord).toMatchObject({
				id: targetWordId,
				created: false,
				word: "resilient",
				ipa: "/rɪˈzɪl.jənt/",
				pos: "adj.",
				translation: "kiên cường",
				example: "Old example.",
				sortOrder: 0,
				hasAudio: true,
			});

			// Clear optional example via "" -> null, while keeping audioKey intact in DB
			const clearedExample = parseStructured<{
				example: string | null;
				hasAudio: boolean;
			}>(
				(await client.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: deckId,
						word_id: targetWordId,
						example: "",
					},
				})) as never,
			);
			expect(clearedExample.example).toBeNull();
			expect(clearedExample.hasAudio).toBe(true);

			// Create new word without word_id & without sortOrder -> auto sortOrder = 4
			const createdWord = parseStructured<{
				id: string;
				created: boolean;
				sortOrder: number;
				hasAudio: boolean;
			}>(
				(await client.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: deckId,
						word: "tenacity",
						translation: "sự bền bỉ",
					},
				})) as never,
			);
			expect(createdWord.created).toBe(true);
			expect(createdWord.sortOrder).toBe(4);
			expect(createdWord.hasAudio).toBe(false);

			// Reject unknown word_id, libword-* prefix, audioKey injection, empty translation on create
			const unknownWordRes = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: deckId,
					word_id: "missing-word-id",
					ipa: "/x/",
				},
			});
			expect(unknownWordRes.isError).toBe(true);

			const libWordRes = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: deckId,
					word_id: "libword-123",
					ipa: "/x/",
				},
			});
			expect(libWordRes.isError).toBe(true);

			const strictAudioRes = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: deckId,
					word: "blocked",
					translation: "bị chặn",
					audioKey: "vocab/hack/1.mp3",
				},
			});
			expect(strictAudioRes.isError).toBe(true);

			const createNoTranslation = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: deckId,
					word: "incomplete",
				},
			});
			expect(createNoTranslation.isError).toBe(true);

			// (a) Patch with empty word or empty translation fails
			const emptyWordPatch = await client.callTool({
				name: "upsert_vocab_word",
				arguments: { deck_id: deckId, word_id: targetWordId, word: "" },
			});
			expect(emptyWordPatch.isError).toBe(true);
			const emptyTransPatch = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: deckId,
					word_id: targetWordId,
					translation: "   ",
				},
			});
			expect(emptyTransPatch.isError).toBe(true);

			// (b) Cross-deck word_id patch within same org-1 fails with error
			const otherDeckRes = parseStructured<{ decks: Array<{ id: string }> }>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						decks: [
							{
								title: "Sparse & Cross-Deck Target",
								words: [{ word: "alpha", translation: "anpha" }],
							},
						],
					},
				})) as never,
			);
			const otherDeckId = otherDeckRes.decks[0]?.id ?? "";
			const crossDeckWordPatch = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: otherDeckId,
					word_id: targetWordId,
					ipa: "/tampered/",
				},
			});
			expect(crossDeckWordPatch.isError).toBe(true);

			// (c) Append after sparse sortOrder (0 and 4 -> starts at 5)
			await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: otherDeckId,
					word: "sparse-4",
					translation: "thưa",
					sortOrder: 4,
				},
			});
			await client.callTool({
				name: "append_vocab_words",
				arguments: {
					deck_id: otherDeckId,
					words: [{ word: "after-sparse", translation: "sau khoảng thưa" }],
				},
			});
			const sparseDetail = parseStructured<{
				words: Array<{ word: string; sortOrder: number }>;
			}>(
				(await client.callTool({
					name: "get_vocab_deck",
					arguments: { deck_id: otherDeckId },
				})) as never,
			);
			expect(sparseDetail.words.map((w) => [w.word, w.sortOrder])).toEqual([
				["alpha", 0],
				["sparse-4", 4],
				["after-sparse", 5],
			]);

			// Update deck: move to Group B, clear topic via "   ", then omit group_id (keeps Group B), then move via group_name, then clear via group_id: null
			const moved = parseStructured<{
				groupId: string | null;
				groupName: string | null;
				topic: string | null;
			}>(
				(await client.callTool({
					name: "update_vocab_deck",
					arguments: {
						deck_id: deckId,
						group_id: groupB.id,
						topic: "   ",
					},
				})) as never,
			);
			expect(moved.groupId).toBe(groupB.id);
			expect(moved.groupName).toBe("Group B");
			expect(moved.topic).toBeNull();

			const keptGroup = parseStructured<{ groupId: string | null }>(
				(await client.callTool({
					name: "update_vocab_deck",
					arguments: { deck_id: deckId, title: "Updated Title Only" },
				})) as never,
			);
			expect(keptGroup.groupId).toBe(groupB.id);

			// (d) update_vocab_deck with group_name (find-or-create) and conflict when both group_id + group_name sent
			const movedByName = parseStructured<{
				groupId: string | null;
				groupName: string | null;
			}>(
				(await client.callTool({
					name: "update_vocab_deck",
					arguments: { deck_id: deckId, group_name: "Group By Update" },
				})) as never,
			);
			expect(movedByName.groupId).toBeTruthy();
			expect(movedByName.groupName).toBe("Group By Update");

			const conflictGroupUpdate = await client.callTool({
				name: "update_vocab_deck",
				arguments: {
					deck_id: deckId,
					group_id: groupB.id,
					group_name: "Group C",
				},
			});
			expect(conflictGroupUpdate.isError).toBe(true);

			const ungrouped = parseStructured<{
				groupId: string | null;
				groupName: string | null;
			}>(
				(await client.callTool({
					name: "update_vocab_deck",
					arguments: { deck_id: deckId, group_id: null },
				})) as never,
			);
			expect(ungrouped.groupId).toBeNull();
			expect(ungrouped.groupName).toBeNull();

			const emptyPatch = await client.callTool({
				name: "update_vocab_deck",
				arguments: { deck_id: deckId },
			});
			expect(emptyPatch.isError).toBe(true);
		} finally {
			await close();
		}
	});

	test("enforces strict org isolation and class-deck boundary without existence oracles", async () => {
		const { client: client1, close: close1 } = await connectMcp(teacher1Token);
		const { client: client2, close: close2 } = await connectMcp(teacher2Token);
		try {
			const group1 = parseStructured<{ id: string }>(
				(await client1.callTool({
					name: "create_vocab_group",
					arguments: { name: "Org 1 Group For Oracle Check" },
				})) as never,
			);

			// Both same-org class deck and cross-org bank deck fail identically across read/write tools
			for (const forbiddenDeckId of [classDeckId, org2BankDeckId]) {
				const getRes = await client1.callTool({
					name: "get_vocab_deck",
					arguments: { deck_id: forbiddenDeckId },
				});
				const appendRes = await client1.callTool({
					name: "append_vocab_words",
					arguments: {
						deck_id: forbiddenDeckId,
						words: [{ word: "x", translation: "y" }],
					},
				});
				const updateRes = await client1.callTool({
					name: "update_vocab_deck",
					arguments: {
						deck_id: forbiddenDeckId,
						title: "Tampered",
						group_id: org2GroupId,
					},
				});
				const updateWithValidGroup = await client1.callTool({
					name: "update_vocab_deck",
					arguments: {
						deck_id: forbiddenDeckId,
						group_id: group1.id,
					},
				});
				const upsertRes = await client1.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: forbiddenDeckId,
						word: "hack",
						translation: "xâm nhập",
					},
				});

				expect(errorText(getRes as never)).toContain("was not found");
				expect(errorText(appendRes as never)).toContain("was not found");
				expect(errorText(updateRes as never)).toContain("was not found");
				expect(errorText(updateWithValidGroup as never)).toContain(
					"was not found",
				);
				expect(errorText(upsertRes as never)).toContain("was not found");
			}

			// Teacher 2 cannot list or filter by Teacher 1's group
			const crossList = await client2.callTool({
				name: "list_vocab_decks",
				arguments: { group_id: group1.id },
			});
			expect(crossList.isError).toBe(true);

			// update_vocab_deck with group_name on a non-bank deck must NOT create an orphan group
			const org1GroupsBefore = await db
				.select({ id: schema.vocabGroup.id })
				.from(schema.vocabGroup)
				.where(eq(schema.vocabGroup.orgId, "org-1"));
			const orphanAttempt = await client1.callTool({
				name: "update_vocab_deck",
				arguments: {
					deck_id: classDeckId,
					group_name: "Orphan From Class Deck",
				},
			});
			expect(orphanAttempt.isError).toBe(true);
			const org1GroupsAfter = await db
				.select({ id: schema.vocabGroup.id })
				.from(schema.vocabGroup)
				.where(eq(schema.vocabGroup.orgId, "org-1"));
			expect(org1GroupsAfter).toHaveLength(org1GroupsBefore.length);

			// import_vocab_decks rejects foreign org group_id without creating decks
			const crossGroupImport = await client1.callTool({
				name: "import_vocab_decks",
				arguments: {
					group_id: org2GroupId,
					decks: [
						{
							title: "Foreign Group Target",
							words: [{ word: "blocked", translation: "bị chặn" }],
						},
					],
				},
			});
			expect(errorText(crossGroupImport as never)).toContain("was not found");
		} finally {
			await close1();
			await close2();
		}
	});

	test("enforces CHARACTER_LIMIT shrinkPageToLimit, chunked >8 append, and audioUrl boundary", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			const heavyWords = Array.from({ length: 45 }, (_, idx) => ({
				word: `heavy-word-${idx}`,
				translation: `nghĩa dài ${idx}`,
				example: `${"E".repeat(600)}-${idx}`,
			}));
			const created = parseStructured<{ decks: Array<{ id: string }> }>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						decks: [{ title: "Heavy Payload Deck", words: heavyWords }],
					},
				})) as never,
			);
			const heavyDeckId = created.decks[0]?.id ?? "";

			// Append 10 more words (> 8 D1 insert chunk) -> total 55 words
			const tenMore = Array.from({ length: 10 }, (_, idx) => ({
				word: `appended-chunk-${idx}`,
				translation: `bổ sung ${idx}`,
			}));
			const appendRes = parseStructured<{
				importedWords: number;
				totalWords: number;
			}>(
				(await client.callTool({
					name: "append_vocab_words",
					arguments: { deck_id: heavyDeckId, words: tenMore },
				})) as never,
			);
			expect(appendRes.importedWords).toBe(10);
			expect(appendRes.totalWords).toBe(55);

			// get_vocab_deck with word_limit=50 shrinks page below 25,000 chars and recalculates pagination
			const shrunk = parseStructured<{
				words: Array<{ id: string }>;
				total_words: number;
				has_more_words: boolean;
				next_word_offset?: number;
			}>(
				(await client.callTool({
					name: "get_vocab_deck",
					arguments: {
						deck_id: heavyDeckId,
						word_limit: 50,
						word_offset: 0,
					},
				})) as never,
			);
			expect(JSON.stringify(shrunk).length).toBeLessThanOrEqual(25_000);
			expect(shrunk.total_words).toBe(55);
			expect(shrunk.words.length).toBeLessThan(45);
			expect(shrunk.has_more_words).toBe(true);
			expect(shrunk.next_word_offset).toBe(shrunk.words.length);

			// Preserve pre-existing audioUrl on patch and reject audioUrl input via .strict()
			const targetWordId = shrunk.words[0]?.id ?? "";
			await db
				.update(schema.vocabWord)
				.set({ audioUrl: "https://cdn.example.com/audio.mp3" })
				.where(eq(schema.vocabWord.id, targetWordId));

			const patched = parseStructured<{
				hasAudio: boolean;
				hasImage: boolean;
				synonyms: string[];
				audioUrl?: unknown;
			}>(
				(await client.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: heavyDeckId,
						word_id: targetWordId,
						pos: "n.",
						synonyms: ["  durable ", "DURABLE", "flexible"],
					},
				})) as never,
			);
			expect(patched.hasAudio).toBe(true);
			expect(patched.hasImage).toBe(false);
			expect(patched.synonyms).toEqual(["durable", "flexible"]);
			expect(patched.audioUrl).toBeUndefined();

			// Append via CSV with Synonyms column
			const csvAppend = parseStructured<{
				importedWords: number;
			}>(
				(await client.callTool({
					name: "append_vocab_words",
					arguments: {
						deck_id: heavyDeckId,
						csv: 'Word / Chunk,Vietnamese,Synonyms\nvital,thiết yếu,"crucial, essential"',
					},
				})) as never,
			);
			expect(csvAppend.importedWords).toBe(1);

			const rejectedAudioUrl = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: heavyDeckId,
					word: "blocked-url",
					translation: "bị chặn",
					audioUrl: "https://evil.example/audio.mp3",
				},
			});
			expect(rejectedAudioUrl.isError).toBe(true);

			// STORY-4.1b: MCP paraphrasePairs support across catalog, import, append, get_vocab_deck, and partial patch
			const catalog = parseStructured<{
				fields: { paraphrasePairs: string };
				csv: {
					headers: string[];
					acceptedAliases: { paraphrasePairs: string[] };
				};
			}>(
				(await client.callTool({
					name: "get_vocab_catalog",
					arguments: {},
				})) as never,
			);
			expect(catalog.fields.paraphrasePairs).toContain("8");
			expect(catalog.csv.headers).toContain("Paraphrase Pairs");
			expect(catalog.csv.acceptedAliases.paraphrasePairs).toContain(
				"cặp paraphrase",
			);

			const importedParaDeck = parseStructured<{
				decks: Array<{ id: string }>;
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						decks: [
							{
								title: "MCP Paraphrase Deck",
								words: [
									{
										word: "surge",
										translation: "tăng vọt",
										paraphrasePairs: [
											{
												source: "  increase sharply ",
												target: " surge ",
												note: " Task 1 ",
											},
										],
									},
								],
							},
						],
					},
				})) as never,
			);
			const paraDeckId = importedParaDeck.decks[0]?.id ?? "";

			const appendedPara = parseStructured<{ importedWords: number }>(
				(await client.callTool({
					name: "append_vocab_words",
					arguments: {
						deck_id: paraDeckId,
						csv: 'Word / Chunk,Vietnamese,Paraphrase Pairs\nplummet,giảm mạnh,"drop sharply ⇄ plummet [Task 1]"',
					},
				})) as never,
			);
			expect(appendedPara.importedWords).toBe(1);

			const deckDetail = parseStructured<{
				words: Array<{
					id: string;
					word: string;
					paraphrasePairs: Array<{
						source: string;
						target: string;
						note?: string;
					}>;
				}>;
			}>(
				(await client.callTool({
					name: "get_vocab_deck",
					arguments: { deck_id: paraDeckId },
				})) as never,
			);
			const surgeWord = deckDetail.words.find((w) => w.word === "surge");
			const plummetWord = deckDetail.words.find((w) => w.word === "plummet");
			expect(surgeWord?.paraphrasePairs).toEqual([
				{ source: "increase sharply", target: "surge", note: "Task 1" },
			]);
			expect(plummetWord?.paraphrasePairs).toEqual([
				{ source: "drop sharply", target: "plummet", note: "Task 1" },
			]);

			// Partial patch omitting paraphrasePairs preserves existing pairs
			const patchKeep = parseStructured<{
				paraphrasePairs: Array<{
					source: string;
					target: string;
					note?: string;
				}>;
			}>(
				(await client.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: paraDeckId,
						word_id: surgeWord?.id ?? "",
						pos: "v.",
					},
				})) as never,
			);
			expect(patchKeep.paraphrasePairs).toEqual([
				{ source: "increase sharply", target: "surge", note: "Task 1" },
			]);

			// Partial patch with paraphrasePairs: [] clears to NULL in DB
			const patchClear = parseStructured<{
				paraphrasePairs: Array<{
					source: string;
					target: string;
					note?: string;
				}>;
			}>(
				(await client.callTool({
					name: "upsert_vocab_word",
					arguments: {
						deck_id: paraDeckId,
						word_id: surgeWord?.id ?? "",
						paraphrasePairs: [],
					},
				})) as never,
			);
			expect(patchClear.paraphrasePairs).toEqual([]);
			const [dbSurge] = await db
				.select({ paraphrasePairs: schema.vocabWord.paraphrasePairs })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, surgeWord?.id ?? ""));
			expect(dbSurge?.paraphrasePairs).toBeNull();

			// Self-pair rejected via toolError
			const patchSelfPair = await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: paraDeckId,
					word_id: surgeWord?.id ?? "",
					paraphrasePairs: [{ source: "surge", target: "SURGE" }],
				},
			});
			expect(patchSelfPair.isError).toBe(true);
		} finally {
			await close();
		}
	});

	test("triggers background auto-audio on MCP vocab writes, skips non-English decks, replaces VieNeu audio on word edit, and preserves manual audio/URL", async () => {
		const objects = new Map<
			string,
			{ bytes: Uint8Array; contentType: string }
		>();
		const store: MediaStore = {
			async put(key, body, meta) {
				const reader = body.getReader();
				const chunks: Uint8Array[] = [];
				let total = 0;
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					if (value) {
						chunks.push(value);
						total += value.byteLength;
					}
				}
				const out = new Uint8Array(total);
				let offset = 0;
				for (const chunk of chunks) {
					out.set(chunk, offset);
					offset += chunk.byteLength;
				}
				objects.set(key, { bytes: out, contentType: meta.contentType });
			},
			async head(key) {
				const found = objects.get(key);
				if (!found) return null;
				return { contentType: found.contentType, size: found.bytes.byteLength };
			},
			async get() {
				return null;
			},
			async delete(key) {
				objects.delete(key);
			},
		};
		const fakeAudio = createFakeVocabAudioGenerator();
		const bg: Promise<unknown>[] = [];
		const mcpAudioApp = buildApp({
			getDb: () => db,
			corsOrigin: ORIGIN,
			teacherEmails: ["my@test.local", "nam@test.local"],
			appOrigin: APP_ORIGIN,
			getMediaStore: () => store,
			getVocabAudioGenerator: () => fakeAudio,
			runInBackground: (p) => {
				bg.push(p);
			},
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date(nowMs),
		});

		const client = new Client({
			name: "vitest-mcp-vocab-audio-client",
			version: "1.0.0",
		});
		const transport = new StreamableHTTPClientTransport(
			new URL("http://localhost:8000/mcp"),
			{
				fetch: async (input, init) => {
					const req =
						input instanceof Request ? input : new Request(input, init);
					return mcpAudioApp.fetch(req);
				},
				requestInit: {
					headers: { Authorization: `Bearer ${teacher1Token}` },
				},
			},
		);
		await client.connect(transport);

		try {
			// 1. import_vocab_decks: EN gets auto-audio, VI skipped
			const importRes = parseStructured<{
				decks: Array<{ id: string; lang: string }>;
				mediaNotice: string;
			}>(
				(await client.callTool({
					name: "import_vocab_decks",
					arguments: {
						decks: [
							{
								title: "MCP Auto EN",
								lang: "en",
								words: [{ word: "eloquent", translation: "hùng biện" }],
							},
							{
								title: "MCP Auto VI",
								lang: "vi",
								words: [{ word: "xin chào", translation: "chào" }],
							},
						],
					},
				})) as never,
			);
			expect(importRes.mediaNotice).toContain("/teacher/vocab");
			await Promise.all(bg);
			bg.length = 0;

			const enDeckId = importRes.decks.find((d) => d.lang === "en")?.id ?? "";
			const viDeckId = importRes.decks.find((d) => d.lang === "vi")?.id ?? "";
			const [enWord] = await db
				.select({
					id: schema.vocabWord.id,
					audioKey: schema.vocabWord.audioKey,
				})
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.deckId, enDeckId));
			const [viWord] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.deckId, viDeckId));
			expect(isVieneuAudioKey(enWord?.audioKey, "michael")).toBe(true);
			expect(viWord?.audioKey).toBeNull();

			// 2. append_vocab_words triggers auto-audio
			await client.callTool({
				name: "append_vocab_words",
				arguments: {
					deck_id: enDeckId,
					words: [{ word: "candid", translation: "thẳng thắn" }],
				},
			});
			await Promise.all(bg);
			bg.length = 0;
			const enWordsAfterAppend = await db
				.select({
					word: schema.vocabWord.word,
					audioKey: schema.vocabWord.audioKey,
				})
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.deckId, enDeckId));
			expect(
				isVieneuAudioKey(
					enWordsAfterAppend.find((w) => w.word === "candid")?.audioKey,
					"michael",
				),
			).toBe(true);

			// 3. upsert_vocab_word replaces VieNeu audio when word text changes
			const oldKey = enWord?.audioKey ?? "";
			await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: enDeckId,
					word_id: enWord?.id ?? "",
					word: "persuasive",
				},
			});
			await Promise.all(bg);
			bg.length = 0;
			const [afterEdit] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, enWord?.id ?? ""));
			expect(afterEdit?.audioKey).not.toBe(oldKey);
			expect(isVieneuAudioKey(afterEdit?.audioKey, "michael")).toBe(true);

			// 4. upsert_vocab_word preserves manual upload key and library audioUrl on word edit
			const manualKey = "vocab/org-1/manual-w/manual-upload-1234";
			const libUrl =
				"https://mochien3.1-api.mochidemy.com/v3.1/words/audio/lib.mp3";
			await db.insert(schema.vocabWord).values([
				{
					id: "manual-w",
					deckId: enDeckId,
					word: "oldmanual",
					translation: "thủ công",
					audioKey: manualKey,
					sortOrder: 10,
				},
				{
					id: "lib-w",
					deckId: enDeckId,
					word: "oldlib",
					translation: "thư viện",
					audioUrl: libUrl,
					sortOrder: 11,
				},
			]);
			const callsBeforePreserve = fakeAudio.calls.length;
			await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: enDeckId,
					word_id: "manual-w",
					word: "newmanual",
				},
			});
			await client.callTool({
				name: "upsert_vocab_word",
				arguments: {
					deck_id: enDeckId,
					word_id: "lib-w",
					word: "newlib",
				},
			});
			await Promise.all(bg);
			bg.length = 0;
			expect(fakeAudio.calls.length).toBe(callsBeforePreserve);
			const [manualAfter] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "manual-w"));
			const [libAfter] = await db
				.select({
					audioKey: schema.vocabWord.audioKey,
					audioUrl: schema.vocabWord.audioUrl,
				})
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "lib-w"));
			expect(manualAfter?.audioKey).toBe(manualKey);
			expect(libAfter?.audioKey).toBeNull();
			expect(libAfter?.audioUrl).toBe(libUrl);
		} finally {
			await client.close();
		}
	});
});
