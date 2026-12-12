import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type KernelSnapshot,
	normalizeVocabGroupName,
	VOCAB_ERROR_CODES,
	vocabLibraryCoursesResponseSchema,
	vocabLibraryDecksResponseSchema,
	vocabLibraryWordsResponseSchema,
	vocabOverviewSchema,
	vocabTeacherWordsResponseSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

describe("built-in vocab library routes (/api/kernel/vocab-library/*, #361)", () => {
	let app: ServerApp;
	let libsql: Db;

	const users: Record<string, SessionUser> = {
		teacherA: {
			userId: "teacher-a",
			userName: "Ms. Lan",
			email: "teacher-a@test.local",
			emailVerified: true,
			role: "teacher",
		},
		teacherB: {
			userId: "teacher-b",
			userName: "Mr. Minh",
			email: "teacher-b@test.local",
			emailVerified: true,
			role: "teacher",
		},
		studentA: {
			userId: "user-student-a",
			userName: "Student A",
			email: "student-a@test.local",
			emailVerified: true,
			role: "student",
		},
	};

	function headersFor(userKey: "teacherA" | "teacherB") {
		return {
			"x-test-user": userKey,
			Origin: TEACHER_ORIGIN,
			"Content-Type": "application/json",
		};
	}

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.user).values([
			{
				id: "teacher-a",
				name: "Ms. Lan",
				email: "teacher-a@test.local",
				emailVerified: true,
			},
			{
				id: "teacher-b",
				name: "Mr. Minh",
				email: "teacher-b@test.local",
				emailVerified: true,
			},
		]);

		await libsql.insert(schema.organization).values([
			{ id: "org-a", name: "Org A" },
			{ id: "org-b", name: "Org B" },
		]);

		await libsql.insert(schema.membership).values([
			{
				id: "mem-a",
				orgId: "org-a",
				userId: "teacher-a",
				role: "owner",
			},
			{
				id: "mem-b",
				orgId: "org-b",
				userId: "teacher-b",
				role: "owner",
			},
		]);

		await libsql.insert(schema.classTable).values([
			{
				id: "class-a",
				orgId: "org-a",
				name: "IELTS A1",
				level: "IELTS",
				mode: "Online",
				schedule: "Mon 18:00",
				sessionsDone: 0,
				sessionsTotal: 12,
				status: "active",
			},
			{
				id: "class-b",
				orgId: "org-b",
				name: "IELTS B1",
				level: "IELTS",
				mode: "Online",
				schedule: "Tue 18:00",
				sessionsDone: 0,
				sessionsTotal: 12,
				status: "active",
			},
		]);

		await libsql.insert(schema.vocabLibraryCourse).values([
			{
				id: "libcourse-6",
				name: "IELTS CƠ BẢN",
				description: "Hơn 1200 từ IELTS",
				target: "Ôn IELTS 6.5",
				sortOrder: 1,
			},
			{
				id: "libcourse-7",
				name: "1000 TỪ CƠ BẢN",
				description: "Từ thông dụng",
				target: "Mất gốc",
				sortOrder: 2,
			},
		]);

		await libsql.insert(schema.vocabLibraryDeck).values([
			{
				id: "libdeck-101",
				courseId: "libcourse-6",
				title: "Lesson 1: Education",
				description: "1.Giáo dục",
				imageUrl:
					"https://mochien3.1-api.mochidemy.com/public/images/lesson/1.webp",
				sortOrder: 1,
			},
			{
				id: "libdeck-102",
				courseId: "libcourse-6",
				title: "Lesson 2: Environment",
				imageUrl: null,
				sortOrder: 2,
			},
		]);

		await libsql.insert(schema.vocabLibraryWord).values([
			{
				id: "libword-1",
				deckId: "libdeck-101",
				word: "teacher",
				ipa: "/ˈtiːtʃər/",
				pos: "n",
				translation: "Giáo viên",
				sentenceVi: "Cô ấy là giáo viên.",
				sentenceEn: "She is a teacher.",
				pictureUrl:
					"https://mochien3.1-api.mochidemy.com/public/images/question/teacher.png",
				audioUrl:
					"https://mochien3.1-api.mochidemy.com/public/audios/question/teacher.mp3",
				sortOrder: 0,
			},
			{
				id: "libword-2",
				deckId: "libdeck-101",
				word: "curriculum",
				ipa: "/kəˈrɪkjələm/",
				pos: "n",
				translation: "Chương trình học",
				sentenceVi: null,
				sentenceEn: null,
				pictureUrl: null,
				audioUrl:
					"https://mochien3.1-api.mochidemy.com/public/audios/question/curriculum.mp3",
				sortOrder: 1,
			},
			{
				id: "libword-3",
				deckId: "libdeck-102",
				word: "climate",
				ipa: "/ˈklaɪmət/",
				pos: "n",
				translation: "Khí hậu",
				sentenceVi: null,
				sentenceEn: null,
				pictureUrl: null,
				audioUrl:
					"https://mochien3.1-api.mochidemy.com/public/audios/question/climate.mp3",
				sortOrder: 0,
			},
		]);

		app = buildApp({
			getDb: () => libsql,
			corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
			authHandler: async () => new Response("not used", { status: 404 }),
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user") ?? "";
				return users[key] ?? null;
			},
		});
	});

	test("per-route 401 guard: unauthenticated requests to all 4 library endpoints return 401", async () => {
		const resCourses = await app.request("/api/kernel/vocab-library/courses");
		expect(resCourses.status).toBe(401);

		const resDecks = await app.request(
			"/api/kernel/vocab-library/courses/libcourse-6/decks",
		);
		expect(resDecks.status).toBe(401);

		const resWords = await app.request(
			"/api/kernel/vocab-library/decks/libdeck-101/words",
		);
		expect(resWords.status).toBe(401);

		const resClone = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: {
				Origin: TEACHER_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				classId: "class-a",
				deckIds: ["libdeck-101"],
			}),
		});
		expect(resClone.status).toBe(401);
	});

	test("browse endpoints return courses with deckCount, decks with wordCount, and words preview with 404 on unknown IDs", async () => {
		const resCourses = await app.request("/api/kernel/vocab-library/courses", {
			headers: headersFor("teacherA"),
		});
		expect(resCourses.status).toBe(200);
		const coursesData = vocabLibraryCoursesResponseSchema.parse(
			await resCourses.json(),
		);
		expect(coursesData.courses).toEqual([
			{
				id: "libcourse-6",
				name: "IELTS CƠ BẢN",
				description: "Hơn 1200 từ IELTS",
				target: "Ôn IELTS 6.5",
				deckCount: 2,
				sortOrder: 1,
			},
			{
				id: "libcourse-7",
				name: "1000 TỪ CƠ BẢN",
				description: "Từ thông dụng",
				target: "Mất gốc",
				deckCount: 0,
				sortOrder: 2,
			},
		]);

		// Teacher B in Org B reads the exact same global catalog
		const resCoursesB = await app.request("/api/kernel/vocab-library/courses", {
			headers: headersFor("teacherB"),
		});
		expect(resCoursesB.status).toBe(200);

		const resMissingCourse = await app.request(
			"/api/kernel/vocab-library/courses/libcourse-missing/decks",
			{ headers: headersFor("teacherA") },
		);
		expect(resMissingCourse.status).toBe(404);
		expect(await resMissingCourse.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.LIBRARY_COURSE_NOT_FOUND,
		});

		const resDecks = await app.request(
			"/api/kernel/vocab-library/courses/libcourse-6/decks",
			{ headers: headersFor("teacherA") },
		);
		expect(resDecks.status).toBe(200);
		const decksData = vocabLibraryDecksResponseSchema.parse(
			await resDecks.json(),
		);
		expect(decksData.decks).toEqual([
			{
				id: "libdeck-101",
				courseId: "libcourse-6",
				title: "Lesson 1: Education",
				description: "1.Giáo dục",
				imageUrl:
					"https://mochien3.1-api.mochidemy.com/public/images/lesson/1.webp",
				wordCount: 2,
				sortOrder: 1,
			},
			{
				id: "libdeck-102",
				courseId: "libcourse-6",
				title: "Lesson 2: Environment",
				description: null,
				imageUrl: null,
				wordCount: 1,
				sortOrder: 2,
			},
		]);

		const resMissingDeck = await app.request(
			"/api/kernel/vocab-library/decks/libdeck-missing/words",
			{ headers: headersFor("teacherA") },
		);
		expect(resMissingDeck.status).toBe(404);
		expect(await resMissingDeck.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND,
		});

		const resWords = await app.request(
			"/api/kernel/vocab-library/decks/libdeck-101/words?limit=1&offset=0",
			{ headers: headersFor("teacherA") },
		);
		expect(resWords.status).toBe(200);
		const wordsData = vocabLibraryWordsResponseSchema.parse(
			await resWords.json(),
		);
		expect(wordsData.deck).toEqual({
			id: "libdeck-101",
			title: "Lesson 1: Education",
		});
		expect(wordsData.words).toHaveLength(1);
		expect(wordsData.words[0]?.word).toBe("teacher");
	});

	test("POST /clone guards: duplicate deckIds -> 400, other org classId -> 404, missing deck -> 404", async () => {
		const resDup = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: "class-a",
				deckIds: ["libdeck-101", "libdeck-101"],
			}),
		});
		expect(resDup.status).toBe(400);
		expect(await resDup.json()).toMatchObject({
			error: VOCAB_ERROR_CODES.LIBRARY_CLONE_DUPLICATE_DECK,
		});

		// Teacher B attempts to clone into Org A's class-a -> 404
		const resIdor = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherB"),
			body: JSON.stringify({
				classId: "class-a",
				deckIds: ["libdeck-101"],
			}),
		});
		expect(resIdor.status).toBe(404);

		const resMissingDeck = await app.request(
			"/api/kernel/vocab-library/clone",
			{
				method: "POST",
				headers: headersFor("teacherA"),
				body: JSON.stringify({
					classId: "class-a",
					deckIds: ["libdeck-101", "libdeck-nonexistent"],
				}),
			},
		);
		expect(resMissingDeck.status).toBe(404);
		expect(await resMissingDeck.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND,
		});
	});

	test("POST /clone statement caps: >50 decks OR decks + words > 500 returns 422 LIBRARY_CLONE_TOO_LARGE", async () => {
		const fiftyOneDeckIds = Array.from(
			{ length: 51 },
			(_, idx) => `libdeck-cap-${idx + 1}`,
		);
		const resTooManyDecks = await app.request(
			"/api/kernel/vocab-library/clone",
			{
				method: "POST",
				headers: headersFor("teacherA"),
				body: JSON.stringify({
					classId: "class-a",
					deckIds: fiftyOneDeckIds,
				}),
			},
		);
		expect(resTooManyDecks.status).toBe(422);
		expect(await resTooManyDecks.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE,
		});

		// Seed 50 decks with 451 total words (50 + 451 = 501 > 500 statements)
		const capDecks = Array.from({ length: 50 }, (_, idx) => ({
			id: `libdeck-bulk-${idx + 1}`,
			courseId: "libcourse-7",
			title: `Bulk Deck ${idx + 1}`,
			imageUrl: null,
			sortOrder: idx,
		}));
		await libsql.insert(schema.vocabLibraryDeck).values(capDecks);

		const capWords = Array.from({ length: 451 }, (_, idx) => ({
			id: `libword-bulk-${idx + 1}`,
			deckId: capDecks[idx % 50]?.id ?? "libdeck-bulk-1",
			word: `word-${idx + 1}`,
			ipa: null,
			pos: null,
			translation: `nghĩa ${idx + 1}`,
			sentenceVi: null,
			sentenceEn: null,
			pictureUrl: null,
			audioUrl: null,
			sortOrder: idx,
		}));
		await libsql.insert(schema.vocabLibraryWord).values(capWords);

		const resTotalCap = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: "class-a",
				deckIds: capDecks.map((d) => d.id),
			}),
		});
		expect(resTotalCap.status).toBe(422);
		expect(await resTotalCap.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE,
		});
	});

	test("POST /clone creates org-scoped decks + words with sourceLibraryDeckId & audioUrl, exposes in snapshot, and reports duplicates on re-clone", async () => {
		const resClone = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: "class-a",
				deckIds: ["libdeck-101", "libdeck-102"],
			}),
		});
		expect(resClone.status).toBe(201);
		const cloneBody = (await resClone.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(cloneBody.updated).toBe(2);
		expect(cloneBody.duplicates).toEqual([]);
		expect(cloneBody.id).toBeTruthy();

		// Snapshot for Teacher A contains both cloned decks with sourceLibraryDeckId; Teacher B sees 0 decks.
		const snapResA = await app.request("/api/kernel", {
			headers: headersFor("teacherA"),
		});
		expect(snapResA.status).toBe(200);
		const snapA = (await snapResA.json()) as KernelSnapshot;
		expect(snapA.vocabDecks).toHaveLength(2);
		expect(
			snapA.vocabDecks.map((d) => ({
				title: d.title,
				wordCount: d.wordCount,
				sourceLibraryDeckId: d.sourceLibraryDeckId,
			})),
		).toEqual(
			expect.arrayContaining([
				{
					title: "Lesson 1: Education",
					wordCount: 2,
					sourceLibraryDeckId: "libdeck-101",
				},
				{
					title: "Lesson 2: Environment",
					wordCount: 1,
					sourceLibraryDeckId: "libdeck-102",
				},
			]),
		);

		const snapResB = await app.request("/api/kernel", {
			headers: headersFor("teacherB"),
		});
		const snapB = (await snapResB.json()) as KernelSnapshot;
		expect(snapB.vocabDecks).toHaveLength(0);

		// Teacher words endpoint exposes audioUrl on cloned words
		const clonedDeck101 = snapA.vocabDecks.find(
			(d) => d.sourceLibraryDeckId === "libdeck-101",
		);
		expect(clonedDeck101).toBeDefined();
		const teacherWordsRes = await app.request(
			`/api/kernel/vocab/decks/${clonedDeck101?.id ?? ""}/words`,
			{ headers: headersFor("teacherA") },
		);
		expect(teacherWordsRes.status).toBe(200);
		const teacherWords = vocabTeacherWordsResponseSchema.parse(
			await teacherWordsRes.json(),
		);
		expect(teacherWords.words).toHaveLength(2);
		expect(teacherWords.words[0]?.audioUrl).toBe(
			"https://mochien3.1-api.mochidemy.com/public/audios/question/teacher.mp3",
		);
		expect(teacherWords.words[0]?.audioKey).toBeNull();
		expect(teacherWords.words[0]?.imageUrl).toBe(
			"https://mochien3.1-api.mochidemy.com/public/images/question/teacher.png",
		);
		expect(teacherWords.words[0]?.imageKey).toBeNull();
		expect(teacherWords.words[0]?.synonyms).toEqual([]);

		// Re-cloning libdeck-101 succeeds and reports libdeck-101 in duplicates[]
		const resReclone = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: "class-a",
				deckIds: ["libdeck-101"],
			}),
		});
		expect(resReclone.status).toBe(201);
		const recloneBody = (await resReclone.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(recloneBody.updated).toBe(1);
		expect(recloneBody.duplicates).toEqual(["libdeck-101"]);

		// Deleting a cloned deck does not affect the library catalog
		const delRes = await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({ deckId: recloneBody.id }),
		});
		expect(delRes.status).toBe(200);

		const libStillThere = await libsql
			.select()
			.from(schema.vocabLibraryDeck)
			.where(eq(schema.vocabLibraryDeck.id, "libdeck-101"));
		expect(libStillThere).toHaveLength(1);
	});

	test("POST /clone supports independent hub decks (classId: null) and reports duplicates via isNull (#363 RT-F14)", async () => {
		const res1 = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: null,
				deckIds: ["libdeck-102"],
			}),
		});
		expect(res1.status).toBe(201);
		const body1 = (await res1.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(body1.updated).toBe(1);
		expect(body1.duplicates).toEqual([]);

		const snapRes = await app.request("/api/kernel", {
			headers: headersFor("teacherA"),
		});
		const snap = (await snapRes.json()) as KernelSnapshot;
		const indepCloned = snap.vocabDecks.find((d) => d.id === body1.id);
		expect(indepCloned).toMatchObject({
			id: body1.id,
			classId: null,
			title: "Lesson 2: Environment",
			sourceLibraryDeckId: "libdeck-102",
		});

		// Re-cloning into independent hub (classId omitted -> null) detects duplicate via isNull(vocabDeck.classId)
		const res2 = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				deckIds: ["libdeck-102"],
			}),
		});
		expect(res2.status).toBe(201);
		const body2 = (await res2.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(body2.duplicates).toEqual(["libdeck-102"]);
	});

	test("POST /clone supports groupByCourse, multi-batch/case-insensitive group reuse, skipDuplicates, backward compat, and student overview visibility", async () => {
		const classGroupId = "class-a-group";
		await libsql.insert(schema.classTable).values({
			id: classGroupId,
			orgId: "org-a",
			name: "IELTS Group Class",
			level: "IELTS",
			mode: "Online",
			schedule: "Wed 18:00",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});
		await libsql.insert(schema.student).values({
			id: "student-a-rec",
			orgId: "org-a",
			name: "Student A",
			email: "student-a@test.local",
			phone: "0901112233",
		});
		await libsql.insert(schema.enrollment).values({
			id: "enr-a-group",
			orgId: "org-a",
			classId: classGroupId,
			studentId: "student-a-rec",
			status: "active",
		});
		await libsql.insert(schema.vocabLibraryDeck).values({
			id: "libdeck-201",
			courseId: "libcourse-7",
			title: "Lesson 1: Basics",
			imageUrl: null,
			sortOrder: 1,
		});

		// 1. Default backward-compat (no groupByCourse / skipDuplicates)
		const compatRes = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: classGroupId,
				deckIds: ["libdeck-101"],
			}),
		});
		expect(compatRes.status).toBe(201);
		const compatBody = (await compatRes.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(compatBody.updated).toBe(1);
		const [compatDeck] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, compatBody.id));
		expect(compatDeck?.groupId).toBeNull();

		// Clean compatDeck before testing skipDuplicates + groupByCourse on fresh class
		await libsql
			.delete(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, compatBody.id));

		// 2. groupByCourse: true creates group for libcourse-6 ("IELTS CƠ BẢN") and skips zero existing
		const grpRes1 = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: classGroupId,
				deckIds: ["libdeck-101"],
				groupByCourse: true,
				skipDuplicates: true,
			}),
		});
		expect(grpRes1.status).toBe(201);
		const grpBody1 = (await grpRes1.json()) as {
			id: string;
			updated: number;
			skipped?: number;
			duplicates: string[];
		};
		expect(grpBody1.updated).toBe(1);
		expect(grpBody1.skipped).toBe(0);
		expect(grpBody1.duplicates).toEqual([]);

		const [clonedDeck1] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, grpBody1.id));
		expect(clonedDeck1?.groupId).toBeTruthy();

		const [createdGroup] = await libsql
			.select()
			.from(schema.vocabGroup)
			.where(eq(schema.vocabGroup.id, clonedDeck1?.groupId ?? ""));
		expect(createdGroup?.name).toBe("IELTS CƠ BẢN");
		expect(createdGroup?.normalizedName).toBe(
			normalizeVocabGroupName("IELTS CƠ BẢN"),
		);

		// 3. Partial duplicate with skipDuplicates: true & groupByCourse: true (multi-batch reuse same groupId)
		const grpRes2 = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: classGroupId,
				deckIds: ["libdeck-101", "libdeck-102"],
				groupByCourse: true,
				skipDuplicates: true,
			}),
		});
		expect(grpRes2.status).toBe(201);
		const grpBody2 = (await grpRes2.json()) as {
			id: string;
			updated: number;
			skipped?: number;
			duplicates: string[];
		};
		expect(grpBody2.updated).toBe(1);
		expect(grpBody2.skipped).toBe(1);
		expect(grpBody2.duplicates).toEqual(["libdeck-101"]);
		const [clonedDeck2] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, grpBody2.id));
		expect(clonedDeck2?.groupId).toBe(clonedDeck1?.groupId);

		// 4. All-duplicate returns 200 and creates NO new vocab_group rows (verify on libcourse-7)
		// First clone libdeck-201 without groupByCourse so libcourse-7 has NO vocab_group in org-a
		await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: classGroupId,
				deckIds: ["libdeck-201"],
			}),
		});
		const allDupRes = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: classGroupId,
				deckIds: ["libdeck-201"],
				groupByCourse: true,
				skipDuplicates: true,
			}),
		});
		expect(allDupRes.status).toBe(200);
		const allDupBody = (await allDupRes.json()) as {
			id: string;
			updated: number;
			skipped?: number;
			duplicates: string[];
		};
		expect(allDupBody).toEqual({
			id: "",
			updated: 0,
			skipped: 1,
			duplicates: ["libdeck-201"],
		});
		const libcourse7Norm = normalizeVocabGroupName("1000 TỪ CƠ BẢN");
		const orgGroupsBeforeCase = await libsql
			.select()
			.from(schema.vocabGroup)
			.where(eq(schema.vocabGroup.orgId, "org-a"));
		expect(
			orgGroupsBeforeCase.filter((g) => g.normalizedName === libcourse7Norm),
		).toHaveLength(0);

		// 5. Case-insensitive Vietnamese group reuse on libcourse-7
		const preGroupId = "grp-1000-lower";
		await libsql.insert(schema.vocabGroup).values({
			id: preGroupId,
			orgId: "org-a",
			name: "1000 từ cơ bản",
			normalizedName: libcourse7Norm,
		});
		await libsql.insert(schema.vocabLibraryDeck).values({
			id: "libdeck-202",
			courseId: "libcourse-7",
			title: "Lesson 2: Daily",
			imageUrl: null,
			sortOrder: 2,
		});
		await libsql.insert(schema.vocabLibraryWord).values({
			id: "libword-202-1",
			deckId: "libdeck-202",
			word: "routine",
			translation: "thói quen",
			sortOrder: 0,
		});
		const reuseCaseRes = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: classGroupId,
				deckIds: ["libdeck-202"],
				groupByCourse: true,
				skipDuplicates: true,
			}),
		});
		expect(reuseCaseRes.status).toBe(201);
		const reuseCaseBody = (await reuseCaseRes.json()) as { id: string };
		const [clonedDeck202] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, reuseCaseBody.id));
		expect(clonedDeck202?.groupId).toBe(preGroupId);

		// 6. Student GET /api/student/vocab/overview sees groupId & groupName of cloned course decks
		const studentRes = await app.request("/api/student/vocab/overview", {
			headers: {
				"x-test-user": "studentA",
				Origin: STUDENT_ORIGIN,
			},
		});
		expect(studentRes.status).toBe(200);
		const studentOverview = vocabOverviewSchema.parse(await studentRes.json());
		const d101Overview = studentOverview.decks.find(
			(d) => d.deckId === grpBody1.id,
		);
		expect(d101Overview?.groupId).toBe(clonedDeck1?.groupId);
		expect(d101Overview?.groupName).toBe("IELTS CƠ BẢN");
		const d202Overview = studentOverview.decks.find(
			(d) => d.deckId === reuseCaseBody.id,
		);
		expect(d202Overview?.groupId).toBe(preGroupId);
		expect(d202Overview?.groupName).toBe("1000 từ cơ bản");
	});

	test("GET /decks/:deckId/words exposes paraphrasePairs and POST /clone preserves paraphrase_pairs (STORY-4.1b)", async () => {
		const serializedPairs = JSON.stringify([
			{ source: "increase sharply", target: "surge", note: "Task 1" },
		]);
		await libsql
			.update(schema.vocabLibraryWord)
			.set({ paraphrasePairs: serializedPairs })
			.where(eq(schema.vocabLibraryWord.id, "libword-1"));

		const previewRes = await app.request(
			"/api/kernel/vocab-library/decks/libdeck-101/words",
			{ headers: headersFor("teacherA") },
		);
		expect(previewRes.status).toBe(200);
		const previewBody = (await previewRes.json()) as {
			words: Array<{
				id: string;
				paraphrasePairs?: Array<{
					source: string;
					target: string;
					note?: string;
				}>;
			}>;
		};
		expect(
			previewBody.words.find((w) => w.id === "libword-1")?.paraphrasePairs,
		).toEqual([
			{ source: "increase sharply", target: "surge", note: "Task 1" },
		]);
		expect(
			previewBody.words.find((w) => w.id === "libword-2")?.paraphrasePairs,
		).toEqual([]);

		const cloneRes = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: headersFor("teacherA"),
			body: JSON.stringify({
				classId: null,
				deckIds: ["libdeck-101"],
			}),
		});
		expect(cloneRes.status).toBe(201);
		const { id: clonedId } = (await cloneRes.json()) as { id: string };

		const clonedWords = vocabTeacherWordsResponseSchema.parse(
			await (
				await app.request(`/api/kernel/vocab/decks/${clonedId}/words`, {
					headers: headersFor("teacherA"),
				})
			).json(),
		);
		expect(clonedWords.words[0]?.paraphrasePairs).toEqual([
			{ source: "increase sharply", target: "surge", note: "Task 1" },
		]);
		expect(clonedWords.words[1]?.paraphrasePairs).toEqual([]);

		await libsql
			.update(schema.vocabLibraryWord)
			.set({ paraphrasePairs: null })
			.where(eq(schema.vocabLibraryWord.id, "libword-1"));
	});
});
