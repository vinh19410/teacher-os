import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { classTable } from "@teacher-os/db/schema/class";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import * as schema from "@teacher-os/db/schema/index";
import {
	libraryTest,
	libraryTestPart,
} from "@teacher-os/db/schema/library-test";
import { organization } from "@teacher-os/db/schema/organization";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { student } from "@teacher-os/db/schema/student";
import {
	libraryExercise,
	studyPack,
	studyPackItem,
} from "@teacher-os/db/schema/study-pack";
import { and, eq, getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../app";
import { listAssignmentPrompts } from "./assignments/assignment-service";
import {
	buildSupersededLibraryRef,
	D1_PACK_ITEM_INSERT_CHUNK,
	D1_PROMPT_CLONE_INSERT_CHUNK,
	D1_PROMPT_REFRESH_BATCH_CHUNK,
	D1_PROMPT_SUPERSEDE_PAIR_CHUNK,
	loadStudyPackItemWithAudio,
	materializePrompts,
	SUPERSEDED_LIBRARY_REF_MARKER,
	validateStudyPackItems,
} from "./study-pack-clone";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

describe("study-pack-clone (validateStudyPackItems & materializePrompts)", () => {
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		await db.insert(organization).values([
			{
				id: "org-clone-1",
				name: "Org Clone 1",
				createdAt: new Date(),
			},
			{
				id: "org-clone-2",
				name: "Org Clone 2",
				createdAt: new Date(),
			},
		]);

		await db.insert(assignmentPrompt).values([
			{
				id: "prompt-reading-ready",
				orgId: "org-clone-1",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Org Reading Prompt",
				band: "7.0",
				source: "",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Statement 1", opts: null, answer: "TRUE", alts: "" },
				]),
				status: "ready",
			},
			{
				id: "prompt-writing-ready",
				orgId: "org-clone-1",
				task: "task2",
				genre: "opinion",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Org Writing Prompt",
				band: "7.0",
				source: "",
				prompt: "<p>Write an essay</p>",
				status: "ready",
			},
			{
				id: "prompt-speaking-ready",
				orgId: "org-clone-1",
				task: "task2",
				genre: "",
				skill: "speaking",
				part: "part1",
				type: "qa",
				title: "Org Speaking Prompt",
				band: "7.0",
				source: "",
				prompt: "<p>Speak</p>",
				status: "ready",
			},
			{
				id: "prompt-reading-draft",
				orgId: "org-clone-1",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Org Draft Prompt",
				band: "7.0",
				source: "",
				prompt: "",
				passage: "<p>Draft</p>",
				status: "draft",
			},
		]);

		await db.insert(libraryTest).values([
			{
				id: "lt-reading-ready",
				title: "Cambridge 18 Test 1",
				skill: "reading",
				status: "ready",
			},
			{
				id: "lt-listening-ready",
				title: "Cambridge 18 Listening 1",
				skill: "listening",
				status: "ready",
			},
		]);

		await db.insert(libraryTestPart).values([
			{
				id: "ltp-reading-p1",
				testId: "lt-reading-ready",
				part: "p1",
				type: "",
				title: "",
				band: "7.0",
				source: "Cam 18",
				intro: "<p>Read the passage carefully.</p>",
				passage: "<p>Urban farming in the 21st century.</p>",
				questions: JSON.stringify([
					{ stem: "Q1 stem", opts: null, answer: "TRUE", alts: "" },
					{ stem: "Q2 stem", opts: null, answer: "A", alts: "" },
				]),
				optionBank: "[]",
				groups: JSON.stringify([
					{
						id: "g-1",
						type: "tfng",
						instruction: "<p>Write TRUE, FALSE or NOT GIVEN.</p>",
						startIndex: 0,
						count: 1,
						optionBank: [],
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
					{
						id: "g-2",
						type: "match_features",
						instruction: "<p>Match each feature with the correct person.</p>",
						startIndex: 1,
						count: 1,
						optionBank: ["Dr Smith", "Prof Lee"],
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
				]),
				note: "Key notes",
			},
			{
				id: "ltp-listening-s1",
				testId: "lt-listening-ready",
				part: "s1",
				type: "notes",
				title: "Section 1",
				band: "7.0",
				source: "Cam 18",
				intro: "",
				passage: "",
				transcript: "Welcome to the listening test.",
				audioKey: "library/lt-listening-ready/s1/sample.mp3",
				audioName: "sample.mp3",
				questions: JSON.stringify([
					{ stem: "Name: ____", opts: null, answer: "Smith", alts: "" },
				]),
			},
		]);

		await db.insert(libraryExercise).values([
			{
				id: "lex-grammar-1",
				skill: "grammar",
				part: "g1",
				type: "transform",
				title: "Passive Voice Drill",
				band: "6.5",
				intro: "<p>Rewrite each sentence.</p>",
				passage: "",
				questions: JSON.stringify([
					{
						stem: "They built the bridge in 1990. -> The bridge ____ in 1990.",
						opts: null,
						answer: "was built",
						alts: "",
					},
				]),
				optionBank: "[]",
				note: "Use past simple passive",
				status: "ready",
			},
			{
				id: "lex-vocab-draft",
				skill: "vocabulary",
				part: "v1",
				type: "mcq",
				title: "Draft Vocab",
				band: "6.5",
				questions: "[]",
				status: "draft",
			},
		]);
	});

	test("D1 chunk constants stay within 100-bind safety ceiling", () => {
		expect(D1_PROMPT_CLONE_INSERT_CHUNK).toBe(3);
		expect(
			Object.keys(getTableColumns(assignmentPrompt)).length *
				D1_PROMPT_CLONE_INSERT_CHUNK,
		).toBeLessThanOrEqual(100);
		expect(D1_PACK_ITEM_INSERT_CHUNK).toBe(10);
		expect(D1_PROMPT_REFRESH_BATCH_CHUNK).toBe(10);
		expect(D1_PROMPT_SUPERSEDE_PAIR_CHUNK).toBe(5);
		expect(
			Object.keys(getTableColumns(assignmentPrompt)).length,
		).toBeLessThanOrEqual(100);
	});

	test("validateStudyPackItems rejects org_prompt in system pack, listening library part, writing/speaking and draft items", async () => {
		const sysWithOrgPrompt = await validateStudyPackItems(db, null, [
			{ sourceKind: "org_prompt", sourceId: "prompt-reading-ready" },
		]);
		expect(sysWithOrgPrompt).toEqual({
			ok: false,
			status: 422,
			error: "system pack cannot reference org_prompt",
		});

		const listeningPart = await validateStudyPackItems(db, "org-clone-1", [
			{ sourceKind: "library_test_part", sourceId: "ltp-listening-s1" },
		]);
		expect(listeningPart).toEqual({
			ok: false,
			status: 422,
			error: "listening library parts are not supported in study packs yet",
		});

		const writingPrompt = await validateStudyPackItems(db, "org-clone-1", [
			{ sourceKind: "org_prompt", sourceId: "prompt-writing-ready" },
		]);
		expect(writingPrompt.ok).toBe(false);
		if (!writingPrompt.ok) {
			expect(writingPrompt.status).toBe(422);
		}

		const speakingPrompt = await validateStudyPackItems(db, "org-clone-1", [
			{ sourceKind: "org_prompt", sourceId: "prompt-speaking-ready" },
		]);
		expect(speakingPrompt.ok).toBe(false);
		if (!speakingPrompt.ok) {
			expect(speakingPrompt.status).toBe(422);
		}

		const draftPrompt = await validateStudyPackItems(db, "org-clone-1", [
			{ sourceKind: "org_prompt", sourceId: "prompt-reading-draft" },
		]);
		expect(draftPrompt.ok).toBe(false);
		if (!draftPrompt.ok) {
			expect(draftPrompt.status).toBe(422);
		}

		const draftExercise = await validateStudyPackItems(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-vocab-draft" },
		]);
		expect(draftExercise.ok).toBe(false);
		if (!draftExercise.ok) {
			expect(draftExercise.status).toBe(422);
		}

		const crossOrgPrompt = await validateStudyPackItems(db, "org-clone-2", [
			{ sourceKind: "org_prompt", sourceId: "prompt-reading-ready" },
		]);
		expect(crossOrgPrompt.ok).toBe(false);
		if (!crossOrgPrompt.ok) {
			expect(crossOrgPrompt.status).toBe(404);
		}
	});

	test("materializePrompts is idempotent and flattens groups/optionBank/title of library_test_part", async () => {
		const items = [
			{ sourceKind: "org_prompt" as const, sourceId: "prompt-reading-ready" },
			{ sourceKind: "library_test_part" as const, sourceId: "ltp-reading-p1" },
			{ sourceKind: "library_exercise" as const, sourceId: "lex-grammar-1" },
		];

		const first = await materializePrompts(db, "org-clone-1", items);
		expect(first.ok).toBe(true);
		if (!first.ok) return;

		const second = await materializePrompts(db, "org-clone-1", items);
		expect(second.ok).toBe(true);
		if (!second.ok) return;

		expect(first.items.map((i) => i.promptId)).toEqual(
			second.items.map((i) => i.promptId),
		);
		expect(first.items[0]?.promptId).toBe("prompt-reading-ready");

		const clonedRows = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.orgId, "org-clone-1"));
		const libraryClones = clonedRows.filter((row) => row.libraryRef !== null);
		expect(libraryClones).toHaveLength(2);

		const partClone = libraryClones.find(
			(row) => row.libraryRef === "library_test_part:ltp-reading-p1",
		);
		expect(partClone).toBeDefined();
		expect(partClone?.title).toBe("Cambridge 18 Test 1 — P1");
		expect(partClone?.skill).toBe("reading");
		expect(partClone?.part).toBe("p1");
		expect(partClone?.type).toBe("tfng");
		expect(partClone?.intro).toContain("Read the passage carefully.");
		expect(partClone?.intro).toContain("Write TRUE, FALSE or NOT GIVEN.");
		expect(partClone?.intro).toContain(
			"Match each feature with the correct person.",
		);
		expect(JSON.parse(partClone?.optionBank ?? "[]")).toEqual([
			"Dr Smith",
			"Prof Lee",
		]);
		expect(JSON.parse(partClone?.questions ?? "[]")).toEqual([
			{
				stem: "Q1 stem",
				opts: null,
				answer: "TRUE",
				alts: "",
				type: "tfng",
			},
			{
				stem: "Q2 stem",
				opts: null,
				answer: "A",
				alts: "",
				type: "match_features",
			},
		]);

		const exerciseClone = libraryClones.find(
			(row) => row.libraryRef === "library_exercise:lex-grammar-1",
		);
		expect(exerciseClone).toBeDefined();
		expect(exerciseClone?.skill).toBe("grammar");
		expect(exerciseClone?.part).toBe("g1");
		expect(exerciseClone?.type).toBe("transform");
		expect(exerciseClone?.status).toBe("ready");
	});

	test("materializePrompts & loadStudyPackItemDetail preserve library_exercise.imageUrl and refresh on change", async () => {
		const initialImg =
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";
		await db.insert(libraryExercise).values({
			id: "lex-reading-img",
			skill: "reading",
			part: "p3",
			type: "mcq",
			title: "Buổi 1 — Illustrated",
			band: "5.5",
			level: "IELTS First Step",
			intro: "Read carefully.",
			passage: "<p>Passage text</p>",
			audioUrl: "",
			audioKey: null,
			imageUrl: initialImg,
			transcript: "",
			questions: JSON.stringify([
				{
					stem: "Q1?",
					opts: ["Opt A", "Opt B"],
					answer: "A",
					alts: "",
					type: "mcq",
				},
			]),
			optionBank: "[]",
			note: "",
			status: "ready",
		});
		await db.insert(studyPack).values({
			id: "pack-reading-img",
			orgId: null,
			title: "Illustrated Pack",
			description: "",
			level: "IELTS First Step",
			status: "ready",
		});
		await db.insert(studyPackItem).values({
			id: "spi-reading-img",
			packId: "pack-reading-img",
			dayIndex: 1,
			position: 0,
			sourceKind: "library_exercise",
			sourceId: "lex-reading-img",
			note: "",
		});

		const { loadStudyPackItemDetail } = await import("./study-pack-clone");
		const detail = await loadStudyPackItemDetail(
			db,
			"pack-reading-img",
			"spi-reading-img",
		);
		expect(detail?.imageUrl).toBe(initialImg);

		const res1 = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-reading-img" },
		]);
		expect(res1.ok).toBe(true);
		if (!res1.ok) return;
		const promptId1 = res1.promptIdBySourceKey.get(
			"library_exercise:lex-reading-img",
		);
		const [cloned1] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, promptId1 ?? ""));
		expect(cloned1?.imageUrl).toBe(initialImg);

		// Updating exercise imageUrl refreshes unreferenced prompt in place
		const nextImg = "https://cdn.example.com/updated-reading.webp";
		await db
			.update(libraryExercise)
			.set({ imageUrl: nextImg })
			.where(eq(libraryExercise.id, "lex-reading-img"));
		const res2 = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-reading-img" },
		]);
		expect(res2.ok).toBe(true);
		if (!res2.ok) return;
		const promptId2 = res2.promptIdBySourceKey.get(
			"library_exercise:lex-reading-img",
		);
		expect(promptId2).toBe(promptId1);
		const [cloned2] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, promptId2 ?? ""));
		expect(cloned2?.imageUrl).toBe(nextImg);
	});

	test("materializePrompts carries the shadowing video and marks, and treats a changed video as stale", async () => {
		const questions = JSON.stringify([
			{
				stem: "Look at this city!",
				opts: null,
				answer: "PASS",
				alts: "",
				type: "shadowing",
				startMs: 100,
				endMs: 900,
			},
		]);
		await db.insert(libraryExercise).values({
			id: "lex-shadow-video",
			skill: "listening",
			part: "s1",
			type: "shadowing",
			title: "Trailer",
			audioKey: null,
			youtubeId: "t6-fT0hjTvc",
			questions,
			status: "ready",
		});
		await db.insert(studyPack).values({
			id: "pack-shadow-video",
			orgId: null,
			title: "Shadowing samples",
			status: "ready",
		});
		await db.insert(studyPackItem).values({
			id: "spi-shadow-video",
			packId: "pack-shadow-video",
			dayIndex: 1,
			sourceKind: "library_exercise",
			sourceId: "lex-shadow-video",
		});
		const source = [
			{ sourceKind: "library_exercise", sourceId: "lex-shadow-video" },
		];
		const clone = async () => {
			const result = await materializePrompts(db, "org-clone-1", source);
			if (!result.ok) throw new Error(result.error);
			const id = result.promptIdBySourceKey.get(
				"library_exercise:lex-shadow-video",
			);
			const [row] = await db
				.select()
				.from(assignmentPrompt)
				.where(eq(assignmentPrompt.id, id ?? ""));
			return row;
		};

		const first = await clone();
		expect(first?.youtubeId).toBe("t6-fT0hjTvc");
		expect(first?.questions).toBe(questions);

		const { loadStudyPackItemDetail } = await import("./study-pack-clone");
		const detail = await loadStudyPackItemDetail(
			db,
			"pack-shadow-video",
			"spi-shadow-video",
		);
		expect(detail?.youtubeId).toBe("t6-fT0hjTvc");
		expect(detail?.questions[0]).toMatchObject({ startMs: 100, endMs: 900 });

		await db
			.update(libraryExercise)
			.set({ youtubeId: "rxUm-2x-2dM" })
			.where(eq(libraryExercise.id, "lex-shadow-video"));
		const second = await clone();
		expect(second?.id).toBe(first?.id);
		expect(second?.youtubeId).toBe("rxUm-2x-2dM");
	});

	test("materializePrompts supports listening library_test_part when allowListeningLibraryParts is enabled", async () => {
		const res = await materializePrompts(
			db,
			"org-clone-1",
			[{ sourceKind: "library_test_part", sourceId: "ltp-listening-s1" }],
			{ allowListeningLibraryParts: true },
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;

		expect(res.items[0]?.skill).toBe("listening");
		const promptId = res.promptIdBySourceKey.get(
			"library_test_part:ltp-listening-s1",
		);
		expect(promptId).toBeTruthy();

		const [row] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, promptId ?? ""));
		expect(row?.skill).toBe("listening");
		expect(row?.part).toBe("s1");
		expect(row?.audioKey).toBe("library/lt-listening-ready/s1/sample.mp3");
		expect(row?.audioName).toBe("sample.mp3");
		expect(row?.transcript).toBe("Welcome to the listening test.");
	});

	test("materializePrompts refreshes unreferenced stale library_exercise in-place across skill/content updates and stays idempotent", async () => {
		await db.insert(libraryExercise).values({
			id: "lex-refresh-inplace",
			skill: "reading",
			part: "p3",
			type: "mcq",
			title: "Buổi 1 — Old Film Sound",
			band: "5.5",
			level: "IELTS First Step",
			intro: "Old intro",
			passage: "<p>Old passage about film sound.</p>",
			audioUrl: "",
			audioKey: null,
			transcript: "",
			questions: JSON.stringify([
				{
					stem: "Old Q1",
					opts: ["A", "B"],
					answer: "A",
					alts: "",
					type: "mcq",
				},
			]),
			optionBank: "[]",
			note: "Old note",
			status: "ready",
		});

		const items = [
			{
				sourceKind: "library_exercise" as const,
				sourceId: "lex-refresh-inplace",
			},
		];
		const v1 = await materializePrompts(db, "org-clone-1", items);
		expect(v1.ok).toBe(true);
		if (!v1.ok) return;
		const promptIdV1 = v1.promptIdBySourceKey.get(
			"library_exercise:lex-refresh-inplace",
		);
		expect(promptIdV1).toBeTruthy();

		// Update the source library_exercise in place keeping the same ID (reading -> listening)
		await db
			.update(libraryExercise)
			.set({
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Buổi 1 — New Parroto Shadowing",
				band: "6.0",
				level: "IELTS First Step",
				intro: "New listening intro",
				passage: "",
				audioUrl: "",
				audioKey: "study-packs/first-step-gt2/parroto-new.mp3",
				transcript: "New listening transcript.",
				questions: JSON.stringify([
					{
						stem: "New Q1",
						opts: ["X", "Y"],
						answer: "B",
						alts: "",
						type: "mcq1",
					},
				]),
				note: "New shadowing note",
			})
			.where(eq(libraryExercise.id, "lex-refresh-inplace"));

		const v2 = await materializePrompts(db, "org-clone-1", items);
		expect(v2.ok).toBe(true);
		if (!v2.ok) return;
		const promptIdV2 = v2.promptIdBySourceKey.get(
			"library_exercise:lex-refresh-inplace",
		);
		expect(promptIdV2).toBe(promptIdV1);
		expect(
			v2.promptPartBySourceKey.get("library_exercise:lex-refresh-inplace"),
		).toBe("s1");

		const rowsAfterV2 = await db
			.select()
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.orgId, "org-clone-1"),
					eq(
						assignmentPrompt.libraryRef,
						"library_exercise:lex-refresh-inplace",
					),
				),
			);
		expect(rowsAfterV2).toHaveLength(1);
		expect(rowsAfterV2[0]?.skill).toBe("listening");
		expect(rowsAfterV2[0]?.part).toBe("s1");
		expect(rowsAfterV2[0]?.type).toBe("mcq1");
		expect(rowsAfterV2[0]?.title).toBe("Buổi 1 — New Parroto Shadowing");
		expect(rowsAfterV2[0]?.passage).toBe("");
		expect(rowsAfterV2[0]?.audioKey).toBe(
			"study-packs/first-step-gt2/parroto-new.mp3",
		);
		expect(rowsAfterV2[0]?.audioName).toBe("parroto-new.mp3");
		expect(rowsAfterV2[0]?.transcript).toBe("New listening transcript.");
		expect(rowsAfterV2[0]?.note).toBe("New shadowing note");
		expect(JSON.parse(rowsAfterV2[0]?.questions ?? "[]")).toEqual([
			{
				stem: "New Q1",
				opts: ["X", "Y"],
				answer: "B",
				alts: "",
				type: "mcq1",
			},
		]);

		// Calling again with unchanged v2 stays idempotent
		const v2Again = await materializePrompts(db, "org-clone-1", items);
		expect(v2Again.ok).toBe(true);
		if (!v2Again.ok) return;
		expect(
			v2Again.promptIdBySourceKey.get("library_exercise:lex-refresh-inplace"),
		).toBe(promptIdV1);
	});

	test("materializePrompts supersedes referenced stale library_exercise prompts, preserves old rows/attempts, supports repeated upgrades, and hides retired rows from Prompt Bank", async () => {
		await db.insert(classTable).values({
			id: "cls-clone-ref",
			orgId: "org-clone-1",
			name: "Clone Ref Class",
			level: "5.5",
			type: "ielts",
			skills: '["reading"]',
			mode: "Online",
			schedule: '{"days":[1],"start":"18:00","end":"19:00"}',
			sessionsTotal: 10,
			sessionsDone: 0,
			status: "active",
			startDate: "2026-11-01",
			notes: "",
		});
		await db.insert(student).values({
			id: "stu-clone-ref",
			orgId: "org-clone-1",
			name: "Student Clone Ref",
			email: "stu-clone-ref@test.local",
			phone: "0901234567",
		});

		await db.insert(libraryExercise).values({
			id: "lex-supersede-1",
			skill: "reading",
			part: "p3",
			type: "mcq",
			title: "V1 Reading Title",
			band: "5.5",
			level: "IELTS First Step",
			intro: "V1 intro",
			passage: "<p>V1 passage</p>",
			audioUrl: "",
			audioKey: null,
			transcript: "",
			questions: JSON.stringify([
				{ stem: "V1 Q1", opts: ["A", "B"], answer: "A", alts: "", type: "mcq" },
			]),
			optionBank: "[]",
			note: "V1 note",
			status: "ready",
		});

		const items = [
			{ sourceKind: "library_exercise" as const, sourceId: "lex-supersede-1" },
		];
		const v1 = await materializePrompts(db, "org-clone-1", items);
		expect(v1.ok).toBe(true);
		if (!v1.ok) return;
		const v1PromptId = v1.promptIdBySourceKey.get(
			"library_exercise:lex-supersede-1",
		);
		if (!v1PromptId) throw new Error("expected v1PromptId");

		// Reference v1PromptId from a class_assignment + quiz_attempt
		await db.insert(classAssignment).values({
			id: "ca-supersede-v1",
			orgId: "org-clone-1",
			classId: "cls-clone-ref",
			promptId: v1PromptId,
			title: "V1 Reading Title",
			due: "2026-11-10",
		});
		await db.insert(quizAttempt).values({
			id: "qa-supersede-v1",
			orgId: "org-clone-1",
			assignmentId: "ca-supersede-v1",
			studentId: "stu-clone-ref",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "V1 Q1", opts: ["A", "B"], answer: "A", alts: "" },
			]),
			answers: '{"0":"A"}',
		});

		// Upgrade source exercise to V2 (different skill & content, same ID)
		await db
			.update(libraryExercise)
			.set({
				skill: "listening",
				part: "s4",
				type: "notes",
				title: "V2 Listening Title",
				passage: "",
				audioKey: "study-packs/first-step-gt2/parroto-v2.mp3",
				transcript: "V2 transcript",
				questions: JSON.stringify([
					{
						stem: "V2 Q1 ____",
						opts: null,
						answer: "apple",
						alts: "",
						type: "notes",
					},
				]),
				note: "V2 note",
			})
			.where(eq(libraryExercise.id, "lex-supersede-1"));

		const v2 = await materializePrompts(db, "org-clone-1", items);
		expect(v2.ok).toBe(true);
		if (!v2.ok) return;
		const v2PromptId = v2.promptIdBySourceKey.get(
			"library_exercise:lex-supersede-1",
		);
		expect(v2PromptId).toBeTruthy();
		expect(v2PromptId).not.toBe(v1PromptId);
		expect(
			v2.promptPartBySourceKey.get("library_exercise:lex-supersede-1"),
		).toBe("s4");

		// Old V1 prompt must remain untouched and carry @superseded:<v1PromptId>
		const [oldPrompt] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, v1PromptId));
		expect(oldPrompt?.skill).toBe("reading");
		expect(oldPrompt?.title).toBe("V1 Reading Title");
		expect(oldPrompt?.passage).toBe("<p>V1 passage</p>");
		expect(oldPrompt?.libraryRef).toBe(
			buildSupersededLibraryRef("library_exercise:lex-supersede-1", v1PromptId),
		);
		expect(oldPrompt?.libraryRef).toContain(SUPERSEDED_LIBRARY_REF_MARKER);

		// New V2 prompt has canonical libraryRef and V2 fields
		const [newPrompt] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, v2PromptId ?? ""));
		expect(newPrompt?.libraryRef).toBe("library_exercise:lex-supersede-1");
		expect(newPrompt?.skill).toBe("listening");
		expect(newPrompt?.title).toBe("V2 Listening Title");
		expect(newPrompt?.audioKey).toBe(
			"study-packs/first-step-gt2/parroto-v2.mp3",
		);

		// Idempotent re-run on V2 reuses v2PromptId
		const v2Again = await materializePrompts(db, "org-clone-1", items);
		expect(v2Again.ok).toBe(true);
		if (!v2Again.ok) return;
		expect(
			v2Again.promptIdBySourceKey.get("library_exercise:lex-supersede-1"),
		).toBe(v2PromptId);

		// Reference V2 and upgrade again to V3 -> supersedes V2 without colliding with V1's retired ref
		await db.insert(classAssignment).values({
			id: "ca-supersede-v2",
			orgId: "org-clone-1",
			classId: "cls-clone-ref",
			promptId: v2PromptId ?? "",
			title: "V2 Listening Title",
			due: "2026-11-12",
		});
		await db
			.update(libraryExercise)
			.set({
				title: "V3 Listening Title",
				transcript: "V3 transcript",
			})
			.where(eq(libraryExercise.id, "lex-supersede-1"));

		const v3 = await materializePrompts(db, "org-clone-1", items);
		expect(v3.ok).toBe(true);
		if (!v3.ok) return;
		const v3PromptId = v3.promptIdBySourceKey.get(
			"library_exercise:lex-supersede-1",
		);
		expect(v3PromptId).toBeTruthy();
		expect(v3PromptId).not.toBe(v1PromptId);
		expect(v3PromptId).not.toBe(v2PromptId);

		const [retiredV2] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, v2PromptId ?? ""));
		expect(retiredV2?.title).toBe("V2 Listening Title");
		expect(retiredV2?.libraryRef).toBe(
			buildSupersededLibraryRef(
				"library_exercise:lex-supersede-1",
				v2PromptId ?? "",
			),
		);

		// Neither canonical nor @superseded rows leak into org Prompt Bank listing
		const orgBank = await listAssignmentPrompts(db, "org-clone-1", {
			limit: 100,
			offset: 0,
		});
		expect(
			orgBank.items.some((item) =>
				[v1PromptId, v2PromptId, v3PromptId].includes(item.id),
			),
		).toBe(false);
	});

	test("materializePrompts supersedes stale library_exercise referenced by study_pack_item(org_prompt) and preserves INF-03 for library_test_part", async () => {
		await db.insert(libraryExercise).values({
			id: "lex-pack-ref",
			skill: "vocabulary",
			part: "v1",
			type: "mcq",
			title: "Org Pack Ref V1",
			band: "6.0",
			questions: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "", type: "mcq" },
			]),
			status: "ready",
		});
		const first = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-pack-ref" },
		]);
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		const oldId = first.promptIdBySourceKey.get(
			"library_exercise:lex-pack-ref",
		);
		if (!oldId) throw new Error("expected oldId");

		await db.insert(studyPack).values({
			id: "pack-org-ref-check",
			orgId: "org-clone-1",
			title: "Custom Pack Using Materialized Prompt",
			status: "ready",
		});
		await db.insert(studyPackItem).values({
			id: "spi-org-ref-check",
			packId: "pack-org-ref-check",
			dayIndex: 1,
			position: 0,
			sourceKind: "org_prompt",
			sourceId: oldId,
			note: "",
		});

		await db
			.update(libraryExercise)
			.set({ title: "Org Pack Ref V2" })
			.where(eq(libraryExercise.id, "lex-pack-ref"));

		const second = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-pack-ref" },
		]);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		const newId = second.promptIdBySourceKey.get(
			"library_exercise:lex-pack-ref",
		);
		expect(newId).toBeTruthy();
		expect(newId).not.toBe(oldId);

		const [preservedOld] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, oldId));
		expect(preservedOld?.title).toBe("Org Pack Ref V1");

		// INF-03: editing library_test_part does NOT overwrite or supersede org's existing copy
		const [existingPartClone] = await db
			.select()
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.orgId, "org-clone-1"),
					eq(assignmentPrompt.libraryRef, "library_test_part:ltp-reading-p1"),
				),
			);
		expect(existingPartClone).toBeDefined();

		await db
			.update(libraryTestPart)
			.set({ passage: "<p>Edited library passage after clone.</p>" })
			.where(eq(libraryTestPart.id, "ltp-reading-p1"));

		const partRematerialize = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_test_part", sourceId: "ltp-reading-p1" },
		]);
		expect(partRematerialize.ok).toBe(true);
		if (!partRematerialize.ok) return;
		expect(
			partRematerialize.promptIdBySourceKey.get(
				"library_test_part:ltp-reading-p1",
			),
		).toBe(existingPartClone?.id);
		const [partCloneAfter] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, existingPartClone?.id ?? ""));
		expect(partCloneAfter?.passage).toBe(
			"<p>Urban farming in the 21st century.</p>",
		);
	});

	test("materializePrompts supersedes stale library_exercise referenced by assignment_test_part", async () => {
		await db.insert(libraryExercise).values({
			id: "lex-test-part-ref",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Test Part Ref V1",
			band: "6.5",
			passage: "<p>Test Part Ref V1 passage</p>",
			questions: JSON.stringify([
				{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
			]),
			status: "ready",
		});

		const first = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-test-part-ref" },
		]);
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		const oldId = first.promptIdBySourceKey.get(
			"library_exercise:lex-test-part-ref",
		);
		if (!oldId) throw new Error("expected oldId");

		await db.insert(assignmentTest).values({
			id: "at-ref-check",
			orgId: "org-clone-1",
			title: "Reading Test Ref Check",
			skill: "reading",
			status: "ready",
		});
		await db.insert(assignmentTestPart).values({
			id: "atp-ref-check",
			testId: "at-ref-check",
			promptId: oldId,
			part: "p1",
			position: 0,
		});

		await db
			.update(libraryExercise)
			.set({
				title: "Test Part Ref V2",
				passage: "<p>Test Part Ref V2 passage</p>",
			})
			.where(eq(libraryExercise.id, "lex-test-part-ref"));

		const second = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-test-part-ref" },
		]);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		const newId = second.promptIdBySourceKey.get(
			"library_exercise:lex-test-part-ref",
		);
		expect(newId).toBeTruthy();
		expect(newId).not.toBe(oldId);

		const [preservedOld] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, oldId));
		expect(preservedOld?.title).toBe("Test Part Ref V1");
		expect(preservedOld?.passage).toBe("<p>Test Part Ref V1 passage</p>");
		expect(preservedOld?.libraryRef).toBe(
			buildSupersededLibraryRef("library_exercise:lex-test-part-ref", oldId),
		);
	});

	test("materializePrompts skips db.batch when nothing is stale and converges cleanly under concurrent supersede race", async () => {
		let batchCallCount = 0;
		const countingDb = new Proxy(db, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (...args: Parameters<Db["batch"]>) => {
						batchCallCount += 1;
						return Reflect.apply(target.batch, target, args);
					};
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		// Re-run already-synced exercise + INF-03 library_test_part -> 0 db.batch calls
		const syncedRes = await materializePrompts(countingDb, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-grammar-1" },
			{ sourceKind: "library_test_part", sourceId: "ltp-reading-p1" },
		]);
		expect(syncedRes.ok).toBe(true);
		expect(batchCallCount).toBe(0);

		// Concurrent supersede race: caller 1 enters supersede db.batch after caller 2 already superseded v1 -> v2
		await db.insert(libraryExercise).values({
			id: "lex-concurrent-race",
			skill: "reading",
			part: "p2",
			type: "tfng",
			title: "Concurrent V1",
			band: "6.5",
			passage: "<p>Concurrent V1</p>",
			questions: JSON.stringify([
				{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
			]),
			status: "ready",
		});
		const v1 = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-concurrent-race" },
		]);
		expect(v1.ok).toBe(true);
		if (!v1.ok) return;
		const v1Id = v1.promptIdBySourceKey.get(
			"library_exercise:lex-concurrent-race",
		);
		if (!v1Id) throw new Error("expected v1Id");

		await db.insert(classAssignment).values({
			id: "ca-concurrent-race",
			orgId: "org-clone-1",
			classId: "cls-clone-ref",
			promptId: v1Id,
			title: "Concurrent V1",
			due: "2026-11-20",
		});

		await db
			.update(libraryExercise)
			.set({ title: "Concurrent V2", passage: "<p>Concurrent V2</p>" })
			.where(eq(libraryExercise.id, "lex-concurrent-race"));

		let winnerPromptId: string | undefined;
		let raced = false;
		const raceDb = new Proxy(db, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (...args: Parameters<Db["batch"]>) => {
						// First batch call is Step A (NOT EXISTS update -> 0 rows).
						// Second batch call is Step B (supersede pair). Intercept right before Step B runs!
						const firstStmt = args[0]?.[0] as {
							constructor?: { name?: string };
						};
						const isStepB =
							Array.isArray(args[0]) && args[0].length === 2 && !raced;
						if (isStepB && firstStmt) {
							raced = true;
							const winner = await materializePrompts(db, "org-clone-1", [
								{
									sourceKind: "library_exercise",
									sourceId: "lex-concurrent-race",
								},
							]);
							if (winner.ok) {
								winnerPromptId = winner.promptIdBySourceKey.get(
									"library_exercise:lex-concurrent-race",
								);
							}
						}
						return Reflect.apply(target.batch, target, args);
					};
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		const loser = await materializePrompts(raceDb, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-concurrent-race" },
		]);
		expect(raced).toBe(true);
		expect(winnerPromptId).toBeTruthy();
		expect(loser.ok).toBe(true);
		if (!loser.ok) return;
		expect(
			loser.promptIdBySourceKey.get("library_exercise:lex-concurrent-race"),
		).toBe(winnerPromptId);
		expect(winnerPromptId).not.toBe(v1Id);
	});

	test("materializePrompts propagates library_exercise.groups, auto-refreshes stale groups in-place, and exposes groups in loadStudyPackItemWithAudio", async () => {
		const initialGroups = [
			{
				id: "g1",
				type: "tfng",
				instruction: "Questions 1-1: TRUE/FALSE/NOT GIVEN",
				startIndex: 0,
				count: 1,
				optionBank: [],
				answersInline: false,
				splitContent: false,
				dragDrop: false,
			},
			{
				id: "g2",
				type: "mcq",
				instruction: "Questions 2-2: Choose A, B, or C",
				startIndex: 1,
				count: 1,
				optionBank: [],
				answersInline: false,
				splitContent: false,
				dragDrop: false,
			},
		];
		await db.insert(libraryExercise).values({
			id: "lex-grouped-bridge",
			skill: "reading",
			part: "p2",
			type: "tfng",
			title: "Neuroaesthetics Grouped",
			band: "6.5",
			level: "IELTS Bridge",
			intro: "Read the passage and answer Questions 1-2.",
			passage: "<p>Neuroaesthetics studies art and the brain.</p>",
			audioUrl: "",
			audioKey: null,
			transcript: "",
			questions: JSON.stringify([
				{
					stem: "Art affects brain regions.",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
				},
				{
					stem: "Who led the study?",
					opts: ["A", "B", "C"],
					answer: "B",
					alts: "",
					type: "mcq",
				},
			]),
			optionBank: "[]",
			groups: JSON.stringify(initialGroups),
			sourceUrl: "https://mini-ielts.com/1191/reading/neuroaesthetics",
			sourceChecksum: "sha256:test-checksum",
			contentVersion: 2,
			note: "",
			status: "ready",
		});

		const first = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-grouped-bridge" },
		]);
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		const promptId = first.promptIdBySourceKey.get(
			"library_exercise:lex-grouped-bridge",
		);
		expect(promptId).toBeTruthy();

		const [promptRow] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, promptId ?? ""));
		expect(JSON.parse(promptRow?.groups ?? "[]")).toEqual(initialGroups);

		// Simulate an older materialized prompt that still had groups = "[]" -> auto-refreshes in-place
		await db
			.update(assignmentPrompt)
			.set({ groups: "[]" })
			.where(eq(assignmentPrompt.id, promptId ?? ""));

		const refreshed = await materializePrompts(db, "org-clone-1", [
			{ sourceKind: "library_exercise", sourceId: "lex-grouped-bridge" },
		]);
		expect(refreshed.ok).toBe(true);
		if (!refreshed.ok) return;
		expect(
			refreshed.promptIdBySourceKey.get("library_exercise:lex-grouped-bridge"),
		).toBe(promptId);

		const [refreshedRow] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, promptId ?? ""));
		expect(JSON.parse(refreshedRow?.groups ?? "[]")).toEqual(initialGroups);

		// Preview item detail returns parsed groups
		await db.insert(studyPack).values({
			id: "pack-grouped-preview",
			orgId: null,
			title: "Grouped Preview Pack",
			level: "IELTS Bridge",
			status: "ready",
		});
		await db.insert(studyPackItem).values({
			id: "spi-grouped-preview",
			packId: "pack-grouped-preview",
			dayIndex: 1,
			position: 0,
			sourceKind: "library_exercise",
			sourceId: "lex-grouped-bridge",
			note: "",
		});
		const detail = await loadStudyPackItemWithAudio(
			db,
			"pack-grouped-preview",
			"spi-grouped-preview",
		);
		expect(detail?.detail.groups).toEqual(initialGroups);
	});
});
