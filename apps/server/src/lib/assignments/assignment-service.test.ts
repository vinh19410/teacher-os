import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../../app";
import { loadSnapshot } from "../../routes/snapshot";
import {
	createAssignmentPrompt,
	getAssignmentPromptDetail,
	listAssignmentPrompts,
	listAssignmentTests,
	updateAssignmentPrompt,
} from "./assignment-service";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

describe("assignment-service SQLite listing & pagination", () => {
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const rawDb = drizzle(client, { schema });
		await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		db = rawDb as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);

		const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);
		const promptBase = {
			orgId: "org-1",
			task: "task2",
			genre: "",
			skill: "reading",
			part: "p1",
			band: "6.5",
			prompt: "",
			passage: "<p>Passage</p>",
			questions: "[]",
			optionBank: "[]",
			status: "ready",
		};

		await db.insert(schema.assignmentPrompt).values([
			{
				...promptBase,
				id: "p-eng",
				type: "tfng",
				title: "Cambridge 18 Reading",
				source: "Cambridge University Press",
				createdAt: new Date(baseTime + 7000),
			},
			{
				...promptBase,
				id: "p-vi",
				type: "summary",
				title: "Đề Đọc Hiểu IELTS",
				source: "Nguồn nội bộ",
				createdAt: new Date(baseTime + 6000),
			},
			{
				...promptBase,
				id: "p-vi-lower",
				skill: "listening",
				part: "s1",
				type: "form",
				title: "Làm đề nghe phần 1",
				source: "Tài liệu Ôn",
				createdAt: new Date(baseTime + 5000),
			},
			{
				...promptBase,
				id: "p-wild-pct",
				type: "mcq",
				title: "100% Accuracy Reading",
				source: "Percent_Source",
				createdAt: new Date(baseTime + 4000),
			},
			{
				...promptBase,
				id: "p-wild-num",
				type: "mcq",
				title: "1000 Accuracy Reading",
				source: "PlainSource",
				createdAt: new Date(baseTime + 3000),
			},
			{
				...promptBase,
				id: "p-wild-under",
				type: "gap",
				title: "part_1_notes",
				source: "a\\b",
				createdAt: new Date(baseTime + 2000),
			},
			{
				...promptBase,
				id: "p-wild-plain",
				type: "gap",
				title: "partA1_notes",
				source: "ab",
				createdAt: new Date(baseTime + 1000),
			},
			// Excluded rows (library clone, demo prompt, foreign org)
			{
				...promptBase,
				id: "p-lib",
				type: "tfng",
				title: "Cambridge Library Copy",
				source: "Library",
				libraryRef: "lib-prompt-1",
				createdAt: new Date(baseTime + 8000),
			},
			{
				...promptBase,
				id: "demo-prompt:1",
				type: "tfng",
				title: "Cambridge Demo",
				source: "Demo",
				createdAt: new Date(baseTime + 9000),
			},
			{
				...promptBase,
				orgId: "org-2",
				id: "p-org2",
				type: "tfng",
				title: "Cambridge Org 2",
				source: "Org 2",
				createdAt: new Date(baseTime + 10_000),
			},
		]);

		await db.insert(schema.assignmentTest).values([
			{
				id: "t-null",
				orgId: "org-1",
				title: "Đề Full Test Null Meta",
				skill: "reading",
				collection: null,
				testGroup: null,
				status: "ready",
				createdAt: new Date(baseTime + 4000),
			},
			{
				id: "t-coll",
				orgId: "org-1",
				title: "Reading Mock",
				skill: "reading",
				collection: "IELTS Trainer 2",
				testGroup: "TEST 5",
				status: "draft",
				createdAt: new Date(baseTime + 3000),
			},
			{
				id: "t-wild",
				orgId: "org-1",
				title: "100% Practice",
				skill: "listening",
				collection: "unit_1",
				testGroup: "set\\a",
				status: "ready",
				createdAt: new Date(baseTime + 2000),
			},
			{
				id: "t-other",
				orgId: "org-1",
				title: "1000 Practice",
				skill: "listening",
				collection: "unitA1",
				testGroup: "seta",
				status: "ready",
				createdAt: new Date(baseTime + 1000),
			},
			// Excluded tests
			{
				id: "t-lib",
				orgId: "org-1",
				title: "Đề Library Test",
				skill: "reading",
				libraryRef: "lib-test-1",
				status: "ready",
				createdAt: new Date(baseTime + 5000),
			},
			{
				id: "demo-test:1",
				orgId: "org-1",
				title: "Đề Demo Test",
				skill: "reading",
				status: "ready",
				createdAt: new Date(baseTime + 6000),
			},
			{
				id: "t-org2",
				orgId: "org-2",
				title: "Đề Org 2 Test",
				skill: "reading",
				status: "ready",
				createdAt: new Date(baseTime + 7000),
			},
		]);

		await db.insert(schema.assignmentTestPart).values({
			id: "tp-1",
			testId: "t-coll",
			promptId: "p-eng",
			part: "p1",
			position: 0,
		});
	});

	test("listAssignmentPrompts filters via SQL LIKE across title/source/type, escapes wildcards, handles Vietnamese case variants, and paginates accurately", async () => {
		const byTitle = await listAssignmentPrompts(db, "org-1", {
			query: "cambridge",
			limit: 20,
			offset: 0,
		});
		expect(byTitle.total).toBe(1);
		expect(byTitle.items.map((i) => i.id)).toEqual(["p-eng"]);

		const bySource = await listAssignmentPrompts(db, "org-1", {
			query: "UNIVERSITY",
			limit: 20,
			offset: 0,
		});
		expect(bySource.total).toBe(1);
		expect(bySource.items[0]?.id).toBe("p-eng");

		const byType = await listAssignmentPrompts(db, "org-1", {
			query: "TFNG",
			limit: 20,
			offset: 0,
		});
		expect(byType.total).toBe(1);
		expect(byType.items[0]?.id).toBe("p-eng");

		// Wildcard escaping: %, _, and \ are treated literally
		const pct = await listAssignmentPrompts(db, "org-1", {
			query: "100%",
			limit: 20,
			offset: 0,
		});
		expect(pct.total).toBe(1);
		expect(pct.items.map((i) => i.id)).toEqual(["p-wild-pct"]);

		const underscore = await listAssignmentPrompts(db, "org-1", {
			query: "part_1",
			limit: 20,
			offset: 0,
		});
		expect(underscore.total).toBe(1);
		expect(underscore.items.map((i) => i.id)).toEqual(["p-wild-under"]);

		const backslash = await listAssignmentPrompts(db, "org-1", {
			query: "a\\b",
			limit: 20,
			offset: 0,
		});
		expect(backslash.total).toBe(1);
		expect(backslash.items.map((i) => i.id)).toEqual(["p-wild-under"]);

		// Vietnamese accented Đ/đ matches in BOTH directions
		const viUpper = await listAssignmentPrompts(db, "org-1", {
			query: "Đề",
			limit: 20,
			offset: 0,
		});
		expect(viUpper.total).toBe(2);
		expect(viUpper.items.map((i) => i.id)).toEqual(["p-vi", "p-vi-lower"]);

		const viLower = await listAssignmentPrompts(db, "org-1", {
			query: "đề",
			limit: 20,
			offset: 0,
		});
		expect(viLower.total).toBe(2);
		expect(viLower.items.map((i) => i.id)).toEqual(["p-vi", "p-vi-lower"]);

		// Pagination and library/demo exclusion
		const page1 = await listAssignmentPrompts(db, "org-1", {
			limit: 2,
			offset: 0,
		});
		expect(page1.total).toBe(7);
		expect(page1.items.map((i) => i.id)).toEqual(["p-eng", "p-vi"]);
		expect(page1.hasMore).toBe(true);
		expect(page1.nextOffset).toBe(2);

		const lastPage = await listAssignmentPrompts(db, "org-1", {
			limit: 2,
			offset: 6,
		});
		expect(lastPage.total).toBe(7);
		expect(lastPage.items.map((i) => i.id)).toEqual(["p-wild-plain"]);
		expect(lastPage.hasMore).toBe(false);
		expect(lastPage.nextOffset).toBeUndefined();

		const pastEnd = await listAssignmentPrompts(db, "org-1", {
			limit: 2,
			offset: 100,
		});
		expect(pastEnd.total).toBe(7);
		expect(pastEnd.items).toEqual([]);
		expect(pastEnd.hasMore).toBe(false);
		expect(pastEnd.nextOffset).toBeUndefined();

		// Defensive clamping: limit <= 0 must not trigger SQLite unlimited LIMIT -1
		const clampedZero = await listAssignmentPrompts(db, "org-1", {
			limit: 0,
			offset: -5,
		});
		expect(clampedZero.total).toBe(7);
		expect(clampedZero.items).toHaveLength(1);
		expect(clampedZero.hasMore).toBe(true);
		expect(clampedZero.nextOffset).toBe(1);

		const clampedNeg = await listAssignmentPrompts(db, "org-1", {
			limit: -1,
			offset: 0,
		});
		expect(clampedNeg.items).toHaveLength(1);
	});

	test("listAssignmentTests filters via SQL LIKE across title/collection/testGroup (incl. NULL), handles wildcards & Vietnamese case, and paginates", async () => {
		const byCollection = await listAssignmentTests(db, "org-1", {
			query: "trainer",
			limit: 20,
			offset: 0,
		});
		expect(byCollection.total).toBe(1);
		expect(byCollection.items[0]?.id).toBe("t-coll");
		expect(byCollection.items[0]?.slotsFilled).toEqual(["p1"]);
		expect(byCollection.items[0]?.partCount).toBe(1);

		const byGroup = await listAssignmentTests(db, "org-1", {
			query: "test 5",
			limit: 20,
			offset: 0,
		});
		expect(byGroup.total).toBe(1);
		expect(byGroup.items[0]?.id).toBe("t-coll");

		// Literal wildcards in title / collection / testGroup
		const pct = await listAssignmentTests(db, "org-1", {
			query: "100%",
			limit: 20,
			offset: 0,
		});
		expect(pct.total).toBe(1);
		expect(pct.items[0]?.id).toBe("t-wild");

		const under = await listAssignmentTests(db, "org-1", {
			query: "unit_1",
			limit: 20,
			offset: 0,
		});
		expect(under.total).toBe(1);
		expect(under.items[0]?.id).toBe("t-wild");

		const backslash = await listAssignmentTests(db, "org-1", {
			query: "set\\a",
			limit: 20,
			offset: 0,
		});
		expect(backslash.total).toBe(1);
		expect(backslash.items[0]?.id).toBe("t-wild");

		// Vietnamese lowercase query matches uppercase accented title even when collection/testGroup are NULL
		const viLower = await listAssignmentTests(db, "org-1", {
			query: "đề",
			limit: 20,
			offset: 0,
		});
		expect(viLower.total).toBe(1);
		expect(viLower.items[0]?.id).toBe("t-null");

		// Pagination + offset >= total
		const page1 = await listAssignmentTests(db, "org-1", {
			limit: 2,
			offset: 0,
		});
		expect(page1.total).toBe(4);
		expect(page1.items.map((i) => i.id)).toEqual(["t-null", "t-coll"]);
		expect(page1.hasMore).toBe(true);
		expect(page1.nextOffset).toBe(2);

		const pastEnd = await listAssignmentTests(db, "org-1", {
			limit: 2,
			offset: 50,
		});
		expect(pastEnd.total).toBe(4);
		expect(pastEnd.items).toEqual([]);
		expect(pastEnd.hasMore).toBe(false);
		expect(pastEnd.nextOffset).toBeUndefined();

		const clampedZero = await listAssignmentTests(db, "org-1", {
			limit: 0,
			offset: -3,
		});
		expect(clampedZero.total).toBe(4);
		expect(clampedZero.items).toHaveLength(1);
		expect(clampedZero.nextOffset).toBe(1);

		// Combined filter: skill + status + query on prompts
		const combinedPrompt = await listAssignmentPrompts(db, "org-1", {
			skill: "reading",
			status: "ready",
			query: "cambridge",
			limit: 20,
			offset: 0,
		});
		expect(combinedPrompt.total).toBe(1);
		expect(combinedPrompt.items[0]?.id).toBe("p-eng");

		// Punctuation-prefixed Vietnamese casing in title
		const testNow = Date.now();
		await db.insert(schema.assignmentTest).values([
			{
				id: "t-punct",
				orgId: "org-1",
				title: "(Đề 1) Đọc-Hiểu",
				skill: "reading",
				collection: null,
				testGroup: null,
				status: "draft",
				createdAt: new Date(testNow + 5000),
			},
			...Array.from({ length: 55 }, (_, idx) => ({
				id: `t-bulk-${idx}`,
				orgId: "org-1",
				title: `Bulk Test ${idx}`,
				skill: "writing",
				collection: null,
				testGroup: null,
				status: "draft",
				createdAt: new Date(testNow - 1000 - idx),
			})),
		]);
		const punctParen = await listAssignmentTests(db, "org-1", {
			query: "(đề 1)",
			limit: 20,
			offset: 0,
		});
		expect(punctParen.items.map((i) => i.id)).toContain("t-punct");

		const punctHyphen = await listAssignmentTests(db, "org-1", {
			query: "đọc-hiểu",
			limit: 20,
			offset: 0,
		});
		expect(punctHyphen.items.map((i) => i.id)).toContain("t-punct");

		// >50 tests returned in one page exercises chunked inArray cleanly
		const largePage = await listAssignmentTests(db, "org-1", {
			skill: "writing",
			limit: 60,
			offset: 0,
		});
		expect(largePage.total).toBe(55);
		expect(largePage.items).toHaveLength(55);
	});
});

describe("assignment-service speaking wordBank round-trip", () => {
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const rawDb = drizzle(client, { schema });
		await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		db = rawDb as unknown as Db;
		await db
			.insert(schema.organization)
			.values({ id: "org-wb", name: "WB Org" });
	});

	test("creates, loads via detail & snapshot, updates Speaking wordBank and rejects non-Speaking wordBank", async () => {
		const created = await createAssignmentPrompt(db, "org-wb", {
			skill: "speaking",
			part: "part1",
			type: "hometown",
			title: "Lesson 1 Speaking",
			band: "6.5",
			source: "",
			prompt: "<p>Do you like music?</p>",
			passage: "",
			intro: "<p>Practice aloud</p>",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [],
			optionBank: [],
			wordBank: ["I am a big fan of ...", "wind down"],
			note: "",
			status: "ready",
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;

		const detail = await getAssignmentPromptDetail(
			db,
			"org-wb",
			created.data.id,
		);
		expect(detail?.wordBank).toEqual(["I am a big fan of ...", "wind down"]);

		const snap = await loadSnapshot(db, "org-wb", {
			role: "teacher",
			userId: "t-1",
		});
		const snapPrompt = snap.assignmentPrompts.find(
			(p) => p.id === created.data.id,
		);
		expect(snapPrompt?.wordBank).toEqual([
			"I am a big fan of ...",
			"wind down",
		]);

		const updated = await updateAssignmentPrompt(
			db,
			"org-wb",
			created.data.id,
			{
				wordBank: ["recharge my batteries", "catchy melody"],
			},
		);
		expect(updated.ok).toBe(true);

		const afterUpdate = await getAssignmentPromptDetail(
			db,
			"org-wb",
			created.data.id,
		);
		expect(afterUpdate?.wordBank).toEqual([
			"recharge my batteries",
			"catchy melody",
		]);

		const readingCreated = await createAssignmentPrompt(db, "org-wb", {
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Reading Prompt",
			band: "6.5",
			source: "",
			prompt: "",
			passage: "<p>Reading passage</p>",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [{ stem: "S1", opts: null, answer: "TRUE", alts: "" }],
			optionBank: [],
			note: "",
			status: "ready",
		});
		expect(readingCreated.ok).toBe(true);
		if (!readingCreated.ok) return;

		const rejected = await updateAssignmentPrompt(
			db,
			"org-wb",
			readingCreated.data.id,
			{ wordBank: ["not allowed"] },
		);
		expect(rejected).toEqual({
			ok: false,
			status: 400,
			error: "wordBank only applies to speaking prompts",
		});
	});

	test("updateAssignmentPrompt validates readiness on draft -> ready and permits ready -> draft", async () => {
		const client = createClient({ url: "file::memory:" });
		const rawDb = drizzle(client, { schema });
		await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		const db = rawDb as unknown as Db;

		await db.insert(schema.organization).values({
			id: "org-status",
			name: "Status Org",
		});

		const readingDraft = await createAssignmentPrompt(db, "org-status", {
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Incomplete Reading Draft",
			band: "6.5",
			source: "",
			prompt: "",
			passage: "<p>Passage</p>",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [{ stem: "S1", opts: null, answer: "", alts: "" }],
			optionBank: [],
			note: "",
			status: "draft",
		});
		expect(readingDraft.ok).toBe(true);
		if (!readingDraft.ok) return;

		const missingAnswerRes = await updateAssignmentPrompt(
			db,
			"org-status",
			readingDraft.data.id,
			{ status: "ready" },
		);
		expect(missingAnswerRes).toEqual({
			ok: false,
			status: 400,
			error: "answer required when ready",
			question: 0,
		});

		// Add answer and publish in same or separate PATCH
		const publishReadingRes = await updateAssignmentPrompt(
			db,
			"org-status",
			readingDraft.data.id,
			{
				questions: [{ stem: "S1", opts: null, answer: "TRUE", alts: "" }],
				status: "ready",
			},
		);
		expect(publishReadingRes.ok).toBe(true);

		// Revert ready -> draft succeeds
		const revertRes = await updateAssignmentPrompt(
			db,
			"org-status",
			readingDraft.data.id,
			{ status: "draft" },
		);
		expect(revertRes.ok).toBe(true);

		const snapAfterRevert = await loadSnapshot(db, "org-status", {
			role: "teacher",
			userId: "t-1",
		});
		expect(
			snapAfterRevert.assignmentPrompts.find(
				(p) => p.id === readingDraft.data.id,
			)?.status,
		).toBe("draft");

		// Complete draft -> ready via status-only PATCH succeeds
		const republishRes = await updateAssignmentPrompt(
			db,
			"org-status",
			readingDraft.data.id,
			{ status: "ready" },
		);
		expect(republishRes.ok).toBe(true);

		// Incomplete writing draft (no type) and speaking part2 draft (no cueTopic) blocked on draft -> ready
		const writingDraftNoType = await createAssignmentPrompt(db, "org-status", {
			skill: "writing",
			part: "task2",
			type: "",
			title: "Writing Draft No Type",
			band: "6.5",
			source: "",
			prompt: "<p>Discuss both views.</p>",
			passage: "",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [],
			optionBank: [],
			note: "",
			status: "draft",
		});
		expect(writingDraftNoType.ok).toBe(true);
		if (!writingDraftNoType.ok) return;
		expect(
			await updateAssignmentPrompt(
				db,
				"org-status",
				writingDraftNoType.data.id,
				{
					status: "ready",
				},
			),
		).toEqual({
			ok: false,
			status: 400,
			error: "invalid type",
		});

		// Bypass create validation via direct DB insert to verify cueTopic guard on draft -> ready
		await db.insert(schema.assignmentPrompt).values({
			id: "sp-p2-missing-cue",
			orgId: "org-status",
			task: "part2",
			genre: "",
			skill: "speaking",
			part: "part2",
			type: "place",
			title: "Speaking Part 2 Missing Cue",
			band: "6.5",
			source: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "draft",
		});
		expect(
			await updateAssignmentPrompt(db, "org-status", "sp-p2-missing-cue", {
				status: "ready",
			}),
		).toEqual({
			ok: false,
			status: 400,
			error: "cue topic required",
		});
	});

	test("updateAssignmentPrompt status-only draft uses 5-column fast-path, validates type, omits patch for library/demo, and keeps ready validation intact", async () => {
		const client = createClient({ url: "file::memory:" });
		const executedSql: string[] = [];
		const baseExecute = client.execute.bind(client);
		const rawDb = drizzle(client, { schema });
		await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });

		await rawDb.insert(schema.organization).values({
			id: "org-fp",
			name: "FastPath Org",
		});
		const created = await createAssignmentPrompt(
			rawDb as unknown as Db,
			"org-fp",
			{
				skill: "listening",
				part: "s1",
				type: "form",
				title: "Listening Form Ready",
				band: "6.5",
				source: "",
				prompt: "",
				passage: "<p>Should not be selected on draft fast-path</p>",
				intro: "",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "a.mp3",
				audioUrl: "https://cdn.example.com/a.mp3",
				imageUrl: "",
				questions: [{ stem: "Fill", opts: null, answer: "one", alts: "" }],
				optionBank: [],
				note: "",
				status: "ready",
			},
		);
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const promptId = created.data.id;

		// Library clone & demo prompt + invalid-type prompt for fast-path edge coverage
		await rawDb.insert(schema.assignmentPrompt).values([
			{
				id: "lib-clone-fp",
				orgId: "org-fp",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Lib Clone",
				prompt: "",
				passage: "<p>Lib</p>",
				questions: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "" },
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
				libraryRef: "lib-ref-fp",
			},
			{
				id: "demo-prompt:org-fp:1",
				orgId: "org-fp",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Demo Prompt",
				prompt: "",
				passage: "<p>Demo</p>",
				questions: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "" },
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "invalid-type-reading",
				orgId: "org-fp",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "invalid_type",
				title: "Bad Type Reading",
				prompt: "",
				passage: "<p>P</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "writing-empty-type-ready",
				orgId: "org-fp",
				task: "task2",
				genre: "",
				skill: "writing",
				part: "task2",
				type: "",
				title: "Writing Empty Type",
				prompt: "<p>Discuss</p>",
				passage: "",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);

		const trackedClient = new Proxy(client, {
			get(target, prop, receiver) {
				if (prop === "execute") {
					return (...args: unknown[]) => {
						const stmt = args[0] as string | { sql?: string };
						const sqlStr = typeof stmt === "string" ? stmt : (stmt?.sql ?? "");
						executedSql.push(sqlStr);
						return (baseExecute as (...a: unknown[]) => unknown)(...args);
					};
				}
				return Reflect.get(target, prop, receiver);
			},
		});
		const trackedDb = drizzle(trackedClient, { schema }) as unknown as Db;

		// 1. ready -> draft fast-path: only selects 5 lightweight columns, returns prompt-status patch
		executedSql.length = 0;
		const draftRes = await updateAssignmentPrompt(
			trackedDb,
			"org-fp",
			promptId,
			{
				status: "draft",
			},
		);
		expect(draftRes).toEqual({
			ok: true,
			data: {
				id: promptId,
				patch: { kind: "prompt-status", id: promptId, status: "draft" },
			},
		});
		const selectSql = executedSql.find((s) =>
			s.toLowerCase().startsWith("select "),
		);
		expect(selectSql).toBeDefined();
		expect(selectSql).not.toContain("passage");
		expect(selectSql).not.toContain("questions");
		expect(selectSql).not.toContain("option_bank");
		expect(selectSql).not.toContain("transcript");
		expect(selectSql).toContain("library_ref");
		expect(executedSql.some((s) => s.toLowerCase().startsWith("update "))).toBe(
			true,
		);

		// 2. idempotent draft -> draft skips UPDATE
		executedSql.length = 0;
		const draftNoopRes = await updateAssignmentPrompt(
			trackedDb,
			"org-fp",
			promptId,
			{
				status: "draft",
			},
		);
		expect(draftNoopRes).toEqual({
			ok: true,
			data: {
				id: promptId,
				patch: { kind: "prompt-status", id: promptId, status: "draft" },
			},
		});
		expect(executedSql.some((s) => s.toLowerCase().startsWith("update "))).toBe(
			false,
		);

		// 3. invalid type still rejected on fast-path, while writing with empty type is allowed to draft
		expect(
			await updateAssignmentPrompt(
				trackedDb,
				"org-fp",
				"invalid-type-reading",
				{
					status: "draft",
				},
			),
		).toEqual({ ok: false, status: 400, error: "invalid type" });
		expect(
			await updateAssignmentPrompt(
				trackedDb,
				"org-fp",
				"writing-empty-type-ready",
				{
					status: "draft",
				},
			),
		).toEqual({
			ok: true,
			data: {
				id: "writing-empty-type-ready",
				patch: {
					kind: "prompt-status",
					id: "writing-empty-type-ready",
					status: "draft",
				},
			},
		});

		// 4. library clone & demo prompt omit patch
		expect(
			await updateAssignmentPrompt(trackedDb, "org-fp", "lib-clone-fp", {
				status: "draft",
			}),
		).toEqual({ ok: true, data: { id: "lib-clone-fp" } });
		expect(
			await updateAssignmentPrompt(
				trackedDb,
				"org-fp",
				"demo-prompt:org-fp:1",
				{
					status: "draft",
				},
			),
		).toEqual({ ok: true, data: { id: "demo-prompt:org-fp:1" } });

		// 5. status-only -> ready MUST still read full columns & validate readiness (e.g. listening audio)
		await rawDb
			.update(schema.assignmentPrompt)
			.set({ audioUrl: "", audioKey: null })
			.where(eq(schema.assignmentPrompt.id, promptId));
		executedSql.length = 0;
		const missingAudioReady = await updateAssignmentPrompt(
			trackedDb,
			"org-fp",
			promptId,
			{ status: "ready" },
		);
		expect(missingAudioReady).toMatchObject({
			ok: false,
			status: 400,
			error: "audio required when ready",
		});
		expect(
			executedSql.find((s) => s.toLowerCase().startsWith("select ")),
		).toContain("questions");

		await rawDb
			.update(schema.assignmentPrompt)
			.set({ audioUrl: "https://cdn.example.com/a.mp3" })
			.where(eq(schema.assignmentPrompt.id, promptId));
		const validReady = await updateAssignmentPrompt(
			trackedDb,
			"org-fp",
			promptId,
			{
				status: "ready",
			},
		);
		expect(validReady).toEqual({
			ok: true,
			data: {
				id: promptId,
				patch: { kind: "prompt-status", id: promptId, status: "ready" },
			},
		});
	});
});

describe("updateAssignmentPrompt — optionBank guards", () => {
	async function setupDb() {
		const client = createClient({ url: "file::memory:" });
		const rawDb = drizzle(client, { schema });
		await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		const db = rawDb as unknown as Db;
		await db
			.insert(schema.organization)
			.values({ id: "org-ob", name: "Org OptionBank" });
		return db;
	}

	test("rejects clearing optionBank, shrinking bank out-of-range, adding too many questions, and sentend duplicate answers on ready prompts", async () => {
		const db = await setupDb();
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-head-ready",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Headings Ready",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
					{ stem: "Para B", opts: null, answer: "iii", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "H2", "H3"]),
				status: "ready",
			},
			{
				id: "pr-sentend-ready",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "sentend",
				title: "Sentend Ready",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "End 1", opts: null, answer: "A", alts: "" },
					{ stem: "End 2", opts: null, answer: "B", alts: "" },
				]),
				optionBank: JSON.stringify(["Opt A", "Opt B", "Opt C"]),
				status: "ready",
			},
		]);

		// Clearing optionBank on ready headings prompt
		const cleared = await updateAssignmentPrompt(
			db,
			"org-ob",
			"pr-head-ready",
			{ optionBank: [] },
		);
		expect(cleared).toMatchObject({ ok: false, status: 400 });
		if (!cleared.ok) {
			expect(cleared.error).toContain("bank must have 2–8 items");
		}

		// Shrinking optionBank so answer "iii" becomes out-of-range
		const shrunk = await updateAssignmentPrompt(db, "org-ob", "pr-head-ready", {
			optionBank: ["H1", "H2"],
		});
		expect(shrunk).toEqual({
			ok: false,
			status: 400,
			error: "answer must be a label inside the option bank",
			question: 1,
		});

		// Adding more questions than optionBank can cover
		const tooManyQuestions = await updateAssignmentPrompt(
			db,
			"org-ob",
			"pr-head-ready",
			{
				questions: [
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
					{ stem: "Para B", opts: null, answer: "ii", alts: "" },
					{ stem: "Para C", opts: null, answer: "iii", alts: "" },
					{ stem: "Para D", opts: null, answer: "iv", alts: "" },
				],
			},
		);
		expect(tooManyQuestions).toMatchObject({ ok: false, status: 400 });
		if (!tooManyQuestions.ok) {
			expect(tooManyQuestions.error).toContain("cover every bankable question");
		}

		// Introducing duplicate answers on ready sentend prompt
		const dupSentend = await updateAssignmentPrompt(
			db,
			"org-ob",
			"pr-sentend-ready",
			{
				questions: [
					{ stem: "End 1", opts: null, answer: "A", alts: "" },
					{ stem: "End 2", opts: null, answer: "A", alts: "" },
				],
			},
		);
		expect(dupSentend).toEqual({
			ok: false,
			status: 400,
			error: "duplicate answer — each option is used once",
			question: 1,
		});
	});

	test("rejects non-empty optionBank on non-bankable types (draft, ready, writing map, stale draft -> ready)", async () => {
		const db = await setupDb();
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-tfng-draft",
				orgId: "org-ob",
				task: "p1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "TFNG Draft",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "TRUE", alts: "" },
				]),
				optionBank: JSON.stringify(["Leftover A", "Leftover B"]),
				status: "draft",
			},
			{
				id: "pr-tfng-ready",
				orgId: "org-ob",
				task: "p1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "TFNG Ready",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "TRUE", alts: "" },
				]),
				optionBank: "[]",
				status: "ready",
			},
			{
				id: "pr-writing-map",
				orgId: "org-ob",
				task: "task1",
				genre: "map",
				skill: "writing",
				part: "task1",
				type: "map",
				title: "Writing Map",
				prompt: "<p>Describe the map.</p>",
				passage: "",
				questions: "[]",
				optionBank: "[]",
				status: "ready",
			},
		]);

		for (const id of ["pr-tfng-draft", "pr-tfng-ready", "pr-writing-map"]) {
			const res = await updateAssignmentPrompt(db, "org-ob", id, {
				optionBank: ["Invalid"],
			});
			expect(res).toEqual({
				ok: false,
				status: 400,
				error: "optionBank only applies to bankable matching types",
			});
		}

		// draft -> ready with stale non-empty optionBank in DB on non-bankable type
		const promoteStale = await updateAssignmentPrompt(
			db,
			"org-ob",
			"pr-tfng-draft",
			{ status: "ready" },
		);
		expect(promoteStale).toEqual({
			ok: false,
			status: 400,
			error: "optionBank only applies to bankable matching types",
		});
	});

	test("đề phần và dạng Khác: tạo, sửa và chuyển sẵn sàng giao được, nhưng câu dạng Khác không nhận lựa chọn", async () => {
		const db = await setupDb();
		const question = { stem: "Fix it.", opts: null, answer: "goes", alts: "" };
		await db.insert(schema.assignmentPrompt).values({
			id: "pr-other",
			orgId: "org-ob",
			task: "task2",
			genre: "other",
			skill: "reading",
			part: "reading_other",
			type: "other",
			title: "Dạng khác",
			prompt: "",
			passage: "<p>Passage</p>",
			questions: JSON.stringify([question]),
			optionBank: "[]",
			status: "draft",
		});

		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-other", {
				questions: [{ ...question, opts: ["goes", "went"] }],
			}),
		).toMatchObject({ ok: false, status: 400, question: 0 });
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-other", {
				title: "Dạng khác đã sửa",
				questions: [question, { ...question, type: "ynng", answer: "YES" }],
				status: "ready",
			}),
		).toMatchObject({ ok: true });
	});

	test("đổi riêng dạng sang Khác bị từ chối khi câu đã lưu còn lựa chọn; phần Khác không nhận câu lẻ dạng ảnh", async () => {
		const db = await setupDb();
		const base = {
			orgId: "org-ob",
			task: "task2",
			genre: "",
			skill: "reading",
			title: "Đề nháp",
			prompt: "",
			passage: "<p>Passage</p>",
			optionBank: "[]",
			status: "draft",
		};
		const text = { stem: "Label 1", opts: null, answer: "x", alts: "" };
		await db.insert(schema.assignmentPrompt).values([
			{
				...base,
				id: "pr-mcq-draft",
				part: "p3",
				type: "mcq",
				questions: JSON.stringify([
					{ ...text, opts: ["a", "b", "c", "d"], answer: "A" },
				]),
			},
			{
				...base,
				id: "pr-other-draft",
				part: "reading_other",
				type: "other",
				questions: JSON.stringify([text]),
			},
		]);

		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-mcq-draft", {
				type: "other",
			}),
		).toMatchObject({
			ok: false,
			status: 400,
			error: "type 'other' is free-text and cannot have options",
		});
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-mcq-draft", {
				type: "other",
				questions: [text],
			}),
		).toMatchObject({ ok: true });
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-other-draft", {
				questions: [{ ...text, type: "diagram" }],
			}),
		).toMatchObject({
			ok: false,
			status: 400,
			error: "image-based questions require an image-based prompt type",
		});
	});

	test("allows metadata-only updates and ready -> draft demotion on legacy broken ready prompts, and skips library clones", async () => {
		const db = await setupDb();
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-legacy-broken",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Legacy Broken Headings",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "pr-lib-headings",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Library Clone Headings",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "[]",
				libraryRef: "lib-reading-headings-1",
				status: "ready",
			},
		]);

		// Metadata-only PATCH on legacy broken ready prompt passes
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-legacy-broken", {
				title: "Legacy Broken Renamed",
				note: "Đang rà soát",
			}),
		).toMatchObject({ ok: true });

		// Idempotent status: "ready" PATCH on legacy broken ready prompt passes
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-legacy-broken", {
				status: "ready",
			}),
		).toMatchObject({ ok: true });

		// ready -> draft fast-path works on legacy broken ready prompt
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-legacy-broken", {
				status: "draft",
			}),
		).toEqual({
			ok: true,
			data: {
				id: "pr-legacy-broken",
				patch: {
					kind: "prompt-status",
					id: "pr-legacy-broken",
					status: "draft",
				},
			},
		});

		// Re-promote to ready so we also test non-fast-path demotion with title
		await db
			.update(schema.assignmentPrompt)
			.set({ status: "ready" })
			.where(eq(schema.assignmentPrompt.id, "pr-legacy-broken"));
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-legacy-broken", {
				status: "draft",
				title: "Legacy Demoted With Title",
			}),
		).toMatchObject({ ok: true });

		// Library clone with top-level optionBank: [] skips validation
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-lib-headings", {
				optionBank: [],
			}),
		).toMatchObject({ ok: true });
	});

	test("blocks changing type/questions away from bankable without clearing optionBank, and blocks strict-invalid draft banks on draft -> ready", async () => {
		const db = await setupDb();
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-head-to-summary",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Headings To Summary",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Blank ____", opts: null, answer: "word", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
				status: "ready",
			},
			{
				id: "pr-classify-to-tfng",
				orgId: "org-ob",
				task: "p1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "classify",
				title: "Classify To TFNG",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "A", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify(["Col A", "Col B"]),
				status: "ready",
			},
			{
				id: "pr-mixed-drop-bank",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "summary",
				title: "Mixed Summary With Headings",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{
						stem: "Para A",
						opts: null,
						answer: "i",
						alts: "",
						type: "headings",
					},
					{ stem: "Blank ____", opts: null, answer: "word", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
				status: "ready",
			},
			{
				id: "pr-draft-blank-item",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Draft Blank Item",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "   ", "H2"]),
				status: "draft",
			},
			{
				id: "pr-draft-non-string",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Draft Non String",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", 123, "H2"]),
				status: "draft",
			},
			{
				id: "pr-draft-bad-json",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Draft Bad JSON",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "not-json",
				status: "draft",
			},
			{
				id: "pr-draft-9-items",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Draft 9 Items",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: JSON.stringify([
					"H1",
					"H2",
					"H3",
					"H4",
					"H5",
					"H6",
					"H7",
					"H8",
					"H9",
				]),
				status: "draft",
			},
			{
				id: "pr-legacy-ready-corrupt",
				orgId: "org-ob",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Legacy Ready Corrupt",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "   ", "H2"]),
				status: "ready",
			},
		]);

		// Changing ready headings -> summary without clearing optionBank rejected; with [] passes
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-head-to-summary", {
				type: "summary",
			}),
		).toEqual({
			ok: false,
			status: 400,
			error: "optionBank only applies to bankable matching types",
		});
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-head-to-summary", {
				type: "summary",
				optionBank: [],
			}),
		).toMatchObject({ ok: true });

		// Changing ready classify -> tfng without clearing optionBank rejected; with [] passes
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-classify-to-tfng", {
				type: "tfng",
				questions: [{ stem: "S1", opts: null, answer: "TRUE", alts: "" }],
			}),
		).toEqual({
			ok: false,
			status: 400,
			error: "optionBank only applies to bankable matching types",
		});
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-classify-to-tfng", {
				type: "tfng",
				questions: [{ stem: "S1", opts: null, answer: "TRUE", alts: "" }],
				optionBank: [],
			}),
		).toMatchObject({ ok: true });

		// Removing bankable per-question item from mixed summary without clearing optionBank rejected; with [] passes
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-mixed-drop-bank", {
				questions: [
					{ stem: "Blank ____", opts: null, answer: "word", alts: "" },
				],
			}),
		).toEqual({
			ok: false,
			status: 400,
			error: "optionBank only applies to bankable matching types",
		});
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-mixed-drop-bank", {
				questions: [
					{ stem: "Blank ____", opts: null, answer: "word", alts: "" },
				],
				optionBank: [],
			}),
		).toMatchObject({ ok: true });

		// Draft -> ready blocked for blank item, non-string item, bad JSON, and 9 items
		for (const id of [
			"pr-draft-blank-item",
			"pr-draft-non-string",
			"pr-draft-bad-json",
			"pr-draft-9-items",
		]) {
			const res = await updateAssignmentPrompt(db, "org-ob", id, {
				status: "ready",
			});
			expect(res.ok, id).toBe(false);
			if (!res.ok) {
				expect(res.status, id).toBe(400);
			}
		}

		// Repairing 9-item draft with valid 8 items persists the repaired bank
		const repaired = await updateAssignmentPrompt(
			db,
			"org-ob",
			"pr-draft-9-items",
			{
				optionBank: ["H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8"],
				status: "ready",
			},
		);
		expect(repaired.ok).toBe(true);
		const [repairedRow] = await db
			.select({
				status: schema.assignmentPrompt.status,
				optionBank: schema.assignmentPrompt.optionBank,
			})
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "pr-draft-9-items"));
		expect(repairedRow).toEqual({
			status: "ready",
			optionBank: JSON.stringify([
				"H1",
				"H2",
				"H3",
				"H4",
				"H5",
				"H6",
				"H7",
				"H8",
			]),
		});

		// Legacy ready prompt with corrupt bank still allows metadata-only edit & ready -> draft
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-legacy-ready-corrupt", {
				title: "Renamed Corrupt Ready",
			}),
		).toMatchObject({ ok: true });
		expect(
			await updateAssignmentPrompt(db, "org-ob", "pr-legacy-ready-corrupt", {
				status: "draft",
			}),
		).toMatchObject({ ok: true });
	});
});
