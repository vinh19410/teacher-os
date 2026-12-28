import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type KernelSnapshot,
	VOCAB_ERROR_CODES,
	vocabCsvImportResponseSchema,
	vocabDeckBulkDeleteResponseSchema,
	vocabDeckBulkGroupResponseSchema,
	vocabProgressOverviewResponseSchema,
	vocabStudentProgressResponseSchema,
	vocabTeacherSuggestionsResponseSchema,
	vocabTeacherWordsResponseSchema,
} from "@teacher-os/api/contracts";
import { isVieneuAudioKey } from "@teacher-os/api/lib/vieneu-vocab-audio";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, enforceDeclaredSize, type ServerApp } from "../app";
import type { MediaStore, StoredMedia } from "../lib/media-store";
import { mp3Bytes, wavBytes } from "../lib/test-media-fixtures";
import type { VocabAudioGenerator } from "../lib/vocab/audio-generator";
import {
	buildDeterministicTestMp3,
	createFakeVocabAudioGenerator,
} from "../lib/vocab/fake-audio-generator";
import { createFakeVocabImageGenerator } from "../lib/vocab/fake-image-generator";
import type { VocabImageGenerator } from "../lib/vocab/image-generator";
import { deleteVocabDecks } from "../lib/vocab/vocab-service";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

interface MemoryMediaStore extends MediaStore {
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
}

function createMemoryMediaStore(): MemoryMediaStore {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	return {
		objects,
		async put(key, body, meta) {
			const counted = enforceDeclaredSize(body, meta.size);
			const reader = counted.stream.getReader();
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
			const combined = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				combined.set(chunk, offset);
				offset += chunk.byteLength;
			}
			objects.set(key, { bytes: combined, contentType: meta.contentType });
		},
		async get(key): Promise<StoredMedia | null> {
			const found = objects.get(key);
			if (!found) return null;
			return {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(found.bytes);
						controller.close();
					},
				}),
				contentType: found.contentType,
				size: found.bytes.byteLength,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
		async head(key) {
			const found = objects.get(key);
			if (!found) return null;
			return { contentType: found.contentType, size: found.bytes.byteLength };
		},
	};
}

describe("teacher vocab kernel sub-routes (/api/kernel/vocab/* & snapshot)", () => {
	let app: ServerApp;
	let libsql: Db;
	let mediaStore: MemoryMediaStore;
	let activeImageGenerator: VocabImageGenerator | undefined;
	let activeAudioGenerator: VocabAudioGenerator | undefined;
	let backgroundTasks: Promise<unknown>[] = [];

	const teacherUser: SessionUser = {
		userId: "teacher-1",
		userName: "Ms. My",
		email: "teacher@test.local",
		emailVerified: true,
		role: "teacher",
	};

	const teacherHeaders = {
		"x-test-user": "teacher",
		Origin: TEACHER_ORIGIN,
		"Content-Type": "application/json",
	};

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		// Explicitly disable foreign_keys to prove batch delete does NOT rely on FK cascade (red-team F7)
		await client.execute("PRAGMA foreign_keys = OFF");
		libsql = db as unknown as Db;
		mediaStore = createMemoryMediaStore();

		await libsql.insert(schema.user).values({
			id: "teacher-1",
			name: "Ms. My",
			email: "teacher@test.local",
			emailVerified: true,
			role: "teacher",
		});
		await libsql
			.insert(schema.organization)
			.values({ id: "org-t1", name: "Teacher Org" });
		await libsql.insert(schema.membership).values({
			id: "mem-t1",
			orgId: "org-t1",
			userId: "teacher-1",
			role: "teacher",
		});
		await libsql.insert(schema.classTable).values({
			id: "class-t1",
			orgId: "org-t1",
			name: "IELTS Intensive",
			level: "IELTS",
			mode: "Online",
			schedule: "T3",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});
		await libsql.insert(schema.student).values({
			id: "student-t1",
			orgId: "org-t1",
			name: "Student T1",
			email: "st1@test.local",
			phone: "0903333333",
		});

		app = buildApp({
			getDb: () => libsql,
			getMediaStore: () => mediaStore,
			getVocabImageGenerator: () => activeImageGenerator,
			getVocabAudioGenerator: () => activeAudioGenerator,
			runInBackground: (promise) => {
				backgroundTasks.push(promise);
			},
			corsOrigin: [TEACHER_ORIGIN],
			authHandler: async () => new Response("not used", { status: 404 }),
			getSessionUser: async (headers) => {
				if (headers.get("x-test-user") === "teacher") return teacherUser;
				return null;
			},
		});
	});

	test("creates, renames, upserts words, uploads audio, exposes vocabDecks in snapshot (without vocabWords), and batch-deletes deck leaving 0 orphan words/cards while keeping review_log", async () => {
		// 1) Create deck
		const createRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				title: "Topic 1: Education",
				lang: "en",
			}),
		});
		expect(createRes.status).toBe(201);
		const { id: deckId } = (await createRes.json()) as { id: string };

		// 2) Rename deck
		const renameRes = await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				title: "Topic 1: Higher Education",
			}),
		});
		expect(renameRes.status).toBe(200);

		// 3) Upsert 2 words
		const w1Res = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "curriculum",
				ipa: "/kəˈrɪk.jə.ləm/",
				translation: "chương trình học",
				sortOrder: 0,
			}),
		});
		expect(w1Res.status).toBe(201);
		const { id: word1Id } = (await w1Res.json()) as { id: string };

		const w2Res = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "pedagogy",
				translation: "sư phạm",
				sortOrder: 1,
			}),
		});
		expect(w2Res.status).toBe(201);
		const { id: word2Id } = (await w2Res.json()) as { id: string };

		// 4) Upload audio for word1 (server generates org-scoped key) — genuine MPEG frame bytes (#681)
		const audioBytes = mp3Bytes(16, 1);
		const uploadRes = await app.request(
			`/api/kernel/vocab/words/${word1Id}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": String(audioBytes.byteLength),
					"X-File-Name": encodeURIComponent("curriculum.mp3"),
				},
				body: audioBytes,
			},
		);
		expect(uploadRes.status).toBe(200);
		const uploadJson = (await uploadRes.json()) as {
			id: string;
			audioKey: string;
		};
		expect(uploadJson.audioKey).toMatch(
			new RegExp(`^vocab/org-t1/${word1Id}/`),
		);

		// Reject non-audio MIME on audio upload
		const badMimeRes = await app.request(
			`/api/kernel/vocab/words/${word1Id}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "text/html",
					"Content-Length": "4",
					"X-File-Name": encodeURIComponent("curriculum.mp3"),
				},
				body: new Uint8Array([1, 2, 3, 4]),
			},
		);
		expect(badMimeRes.status).toBe(415);

		// 5) GET words per deck
		const wordsRes = await app.request(
			`/api/kernel/vocab/decks/${deckId}/words`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(wordsRes.status).toBe(200);
		const wordsData = vocabTeacherWordsResponseSchema.parse(
			await wordsRes.json(),
		);
		expect(wordsData.words).toHaveLength(2);
		expect(wordsData.words[0]?.audioKey).toBe(uploadJson.audioKey);

		// 6) Check kernel snapshot contains vocabDecks with aggregate wordCount = 2 and NO vocabWords
		const snapRes = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		expect(snapRes.status).toBe(200);
		const snapRaw = (await snapRes.json()) as KernelSnapshot &
			Record<string, unknown>;
		expect(snapRaw.vocabDecks).toEqual([
			expect.objectContaining({
				id: deckId,
				classId: "class-t1",
				title: "Topic 1: Higher Education",
				lang: "en",
				wordCount: 2,
			}),
		]);
		expect(snapRaw.vocabWords).toBeUndefined();

		// 7) Seed a vocab_card and vocab_review_log for word1 + word2, then delete deck
		await libsql.insert(schema.vocabCard).values([
			{
				id: "card-w1",
				studentId: "student-t1",
				wordId: word1Id,
				level: 2,
				isWarning: false,
				state: "review",
				intervalDays: 3,
				dueAt: Date.now(),
				lapses: 0,
			},
			{
				id: "card-w2",
				studentId: "student-t1",
				wordId: word2Id,
				level: 1,
				isWarning: false,
				state: "new",
				intervalDays: 0,
				dueAt: Date.now(),
				lapses: 0,
			},
		]);
		await libsql.insert(schema.vocabReviewLog).values({
			id: "log-survive-1",
			studentId: "student-t1",
			cardId: "card-w1",
			deckId,
			sessionKind: "review",
			grade: "good",
			durationMs: 1100,
			word: "curriculum",
			translation: "chương trình học",
		});

		const delRes = await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId }),
		});
		expect(delRes.status).toBe(200);

		const remainingDecks = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, deckId));
		const remainingWords = await libsql
			.select()
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.deckId, deckId));
		const remainingCards = await libsql
			.select()
			.from(schema.vocabCard)
			.where(eq(schema.vocabCard.studentId, "student-t1"));
		const survivingLogs = await libsql
			.select()
			.from(schema.vocabReviewLog)
			.where(eq(schema.vocabReviewLog.id, "log-survive-1"));

		expect(remainingDecks).toHaveLength(0);
		expect(remainingWords).toHaveLength(0);
		expect(remainingCards).toHaveLength(0);
		expect(survivingLogs).toHaveLength(1);
	});

	test("word remove deletes the word and its cards (0 orphan)", async () => {
		// Setup: deck riêng cho test này.
		const createRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				title: "Remove Test Deck",
			}),
		});
		expect(createRes.status).toBe(201);
		const { id: deckId } = (await createRes.json()) as { id: string };

		const wRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "obsolete",
				translation: "lỗi thời",
				sortOrder: 0,
			}),
		});
		expect(wRes.status).toBe(201);
		const { id: wordId } = (await wRes.json()) as { id: string };

		// Seed 1 card trên word này (như học sinh đã học).
		await libsql.insert(schema.vocabCard).values({
			id: "card-remove-1",
			studentId: "student-t1",
			wordId,
			level: 1,
			isWarning: false,
			state: "new",
			intervalDays: 0,
			dueAt: Date.now(),
			lapses: 0,
		});

		const removeRes = await app.request("/api/kernel/vocab/words/remove", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ wordId }),
		});
		expect(removeRes.status).toBe(200);

		const orphanWords = await libsql
			.select()
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.id, wordId));
		const orphanCards = await libsql
			.select()
			.from(schema.vocabCard)
			.where(eq(schema.vocabCard.id, "card-remove-1"));
		expect(orphanWords).toHaveLength(0);
		expect(orphanCards).toHaveLength(0);

		// Dọn dẹp deck test.
		await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId }),
		});
	});

	test("GET words of a deck from ANOTHER org returns 404 (org scope)", async () => {
		// Tạo org-2 + teacher-2 + class-2 + deck-2.
		await libsql.insert(schema.user).values({
			id: "teacher-2",
			name: "Other Teacher",
			email: "teacher2@test.local",
			emailVerified: true,
			role: "teacher",
		});
		await libsql
			.insert(schema.organization)
			.values({ id: "org-t2", name: "Other Org" });
		await libsql.insert(schema.membership).values({
			id: "mem-t2",
			orgId: "org-t2",
			userId: "teacher-2",
			role: "teacher",
		});
		await libsql.insert(schema.classTable).values({
			id: "class-t2",
			orgId: "org-t2",
			name: "Other Class",
			level: "IELTS",
			mode: "Online",
			schedule: "T5",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});
		await libsql.insert(schema.vocabDeck).values({
			id: "deck-org2",
			orgId: "org-t2",
			classId: "class-t2",
			title: "Foreign Deck",
			lang: "en",
		});
		await libsql.insert(schema.vocabWord).values({
			id: "w-org2-1",
			deckId: "deck-org2",
			word: "foreign",
			translation: "ngoại",
			sortOrder: 0,
		});

		// Teacher-1 (org-t1) đọc words của deck org-t2 → 404.
		const crossRes = await app.request(
			"/api/kernel/vocab/decks/deck-org2/words",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(crossRes.status).toBe(404);
	});

	test("independent deck, suggest idempotent/upsert, soft revoke, delete batch cleanup, and per-student progress with VN day grouping (#363)", async () => {
		// 1) Create independent deck (classId: null)
		const createRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Hub Deck: Business English",
				lang: "en",
			}),
		});
		expect(createRes.status).toBe(201);
		const { id: indepDeckId } = (await createRes.json()) as { id: string };

		// Add 2 words to indepDeckId
		const w1Res = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: indepDeckId,
				word: "invoice",
				translation: "hoá đơn",
				sortOrder: 0,
			}),
		});
		const { id: w1Id } = (await w1Res.json()) as { id: string };

		const w2Res = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: indepDeckId,
				word: "revenue",
				translation: "doanh thu",
				sortOrder: 1,
			}),
		});
		expect(w2Res.status).toBe(201);

		// 2) Suggest deck to student-t1 (and test double-suggest idempotency RT-F11)
		const sugRes1 = await app.request("/api/kernel/vocab/suggestions", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: indepDeckId,
				studentId: "student-t1",
				note: "Học trước buổi tới",
			}),
		});
		expect(sugRes1.status).toBe(201);
		const { id: sugId } = (await sugRes1.json()) as { id: string };

		const sugRes2 = await app.request("/api/kernel/vocab/suggestions", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: indepDeckId,
				studentId: "student-t1",
				note: "Học trước buổi tới",
			}),
		});
		expect(sugRes2.status).toBe(200);
		const sugBody2 = (await sugRes2.json()) as { id: string };
		expect(sugBody2.id).toBe(sugId);

		// Snapshot contains vocabSuggestions (pending only) and indepDeck with classId: null
		const snapRes1 = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		const snap1 = (await snapRes1.json()) as KernelSnapshot;
		expect(snap1.vocabDecks).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: indepDeckId,
					classId: null,
					title: "Hub Deck: Business English",
					wordCount: 2,
				}),
			]),
		);
		expect(snap1.vocabSuggestions).toEqual([
			expect.objectContaining({
				id: sugId,
				deckId: indepDeckId,
				studentId: "student-t1",
				note: "Học trước buổi tới",
			}),
		]);

		// Cross-org student/deck on suggest -> 404
		const crossDeckSug = await app.request("/api/kernel/vocab/suggestions", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: "deck-org2",
				studentId: "student-t1",
			}),
		});
		expect(crossDeckSug.status).toBe(404);

		// 3) Simulate student accepting suggestion -> disappears from pending snapshot, appears in GET /decks/:deckId/suggestions & progress
		const acceptedTime = new Date("2026-10-19T02:00:00Z");
		await libsql
			.update(schema.vocabSuggestion)
			.set({ status: "accepted", respondedAt: acceptedTime })
			.where(eq(schema.vocabSuggestion.id, sugId));

		const snapRes2 = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		const snap2 = (await snapRes2.json()) as KernelSnapshot;
		expect(snap2.vocabSuggestions).toEqual([]);

		const deckSugsRes = await app.request(
			`/api/kernel/vocab/decks/${indepDeckId}/suggestions`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(deckSugsRes.status).toBe(200);
		const deckSugs = vocabTeacherSuggestionsResponseSchema.parse(
			await deckSugsRes.json(),
		);
		expect(deckSugs.suggestions).toEqual([
			expect.objectContaining({
				id: sugId,
				status: "accepted",
				respondedAt: acceptedTime.toISOString(),
			}),
		]);

		// 4) Seed card (level 2, due today) and review log at 00:30 VN today (17:30 UTC yesterday) to verify VN day grouping (RT-F7)
		const now = Date.now();
		await libsql.insert(schema.vocabCard).values({
			id: "card-prog-1",
			studentId: "student-t1",
			wordId: w1Id,
			level: 2,
			isWarning: false,
			state: "review",
			intervalDays: 1,
			dueAt: now - 1000,
			lapses: 0,
		});

		// Compute 00:30 VN of the current Vietnam day
		const vnFormatter = new Intl.DateTimeFormat("en-CA", {
			timeZone: "Asia/Ho_Chi_Minh",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		});
		const todayVN = vnFormatter.format(new Date(now));
		const vn0030Ms = Date.parse(`${todayVN}T00:30:00+07:00`);

		await libsql.insert(schema.vocabReviewLog).values({
			id: crypto.randomUUID(),
			studentId: "student-t1",
			cardId: "card-prog-1",
			deckId: indepDeckId,
			sessionKind: "learn",
			grade: "good",
			durationMs: 1100,
			reviewedAt: new Date(vn0030Ms),
			word: "invoice",
			translation: "hoá đơn",
		});

		const progRes = await app.request(
			"/api/kernel/vocab/progress?studentId=student-t1",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(progRes.status).toBe(200);
		const prog = vocabStudentProgressResponseSchema.parse(await progRes.json());
		expect(prog.studentId).toBe("student-t1");
		const indepProg = prog.decks.find((d) => d.deckId === indepDeckId);
		expect(indepProg).toEqual({
			deckId: indepDeckId,
			title: "Hub Deck: Business English",
			classId: null,
			className: "",
			source: "suggested",
			total: 2,
			byLevel: [0, 1, 0, 0, 0],
			dueToday: 1,
			stateNew: 1,
			stateReview: 1,
			lastActivityAt: new Date(vn0030Ms).toISOString(),
		});
		const todayActivity = prog.activity7Days.find((d) => d.dateISO === todayVN);
		expect(todayActivity?.sessions).toBeGreaterThanOrEqual(1);
		expect(todayActivity?.correct).toBeGreaterThanOrEqual(1);

		// 5) Revoke suggestion (soft flip to dismissed, preserving respondedAt) -> deck leaves student's progress
		const revokeRes = await app.request(
			"/api/kernel/vocab/suggestions/revoke",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ suggestionId: sugId }),
			},
		);
		expect(revokeRes.status).toBe(200);

		const [afterRevoke] = await libsql
			.select()
			.from(schema.vocabSuggestion)
			.where(eq(schema.vocabSuggestion.id, sugId));
		expect(afterRevoke?.status).toBe("dismissed");
		expect(afterRevoke?.respondedAt?.toISOString()).toBe(
			acceptedTime.toISOString(),
		);

		const progAfterRevoke = vocabStudentProgressResponseSchema.parse(
			await (
				await app.request("/api/kernel/vocab/progress?studentId=student-t1", {
					headers: { "x-test-user": "teacher" },
				})
			).json(),
		);
		expect(progAfterRevoke.decks.some((d) => d.deckId === indepDeckId)).toBe(
			false,
		);

		// 6) Re-suggest after revoke/dismissed flips back to pending (upsert)
		const resugRes = await app.request("/api/kernel/vocab/suggestions", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: indepDeckId,
				studentId: "student-t1",
				note: "Gợi ý lại",
			}),
		});
		expect(resugRes.status).toBe(200);
		const [afterResug] = await libsql
			.select()
			.from(schema.vocabSuggestion)
			.where(eq(schema.vocabSuggestion.id, sugId));
		expect(afterResug?.status).toBe("pending");
		expect(afterResug?.respondedAt).toBeNull();

		// 7) Deleting the deck removes vocab_suggestion rows in the same batch (0 orphans)
		const delDeckRes = await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId: indepDeckId }),
		});
		expect(delDeckRes.status).toBe(200);

		const orphanSugs = await libsql
			.select()
			.from(schema.vocabSuggestion)
			.where(eq(schema.vocabSuggestion.deckId, indepDeckId));
		expect(orphanSugs).toHaveLength(0);
	});

	test("includes library deck progress (source='library', className=courseName) and protects libword-* cards from teacher deletion (#366)", async () => {
		await libsql.insert(schema.vocabLibraryCourse).values({
			id: "libcourse-t1",
			name: "1000 Từ Cơ Bản",
			description: "Mô tả",
			target: "Mất gốc",
			sortOrder: 0,
		});
		await libsql.insert(schema.vocabLibraryDeck).values({
			id: "libdeck-t1",
			courseId: "libcourse-t1",
			title: "Bài 1: Chào hỏi",
			imageUrl: null,
			sortOrder: 0,
		});
		await libsql.insert(schema.vocabLibraryWord).values([
			{
				id: "libword-t1",
				deckId: "libdeck-t1",
				word: "greet",
				ipa: "/ɡriːt/",
				pos: "v",
				translation: "chào đón",
				sentenceVi: null,
				sentenceEn: null,
				pictureUrl: null,
				audioUrl: null,
				sortOrder: 0,
			},
			{
				id: "libword-t2",
				deckId: "libdeck-t1",
				word: "welcome",
				ipa: null,
				pos: "v",
				translation: "hoan nghênh",
				sentenceVi: null,
				sentenceEn: null,
				pictureUrl: null,
				audioUrl: null,
				sortOrder: 1,
			},
		]);

		const now = Date.now();
		await libsql.insert(schema.vocabCard).values({
			id: "card-lib-t1",
			studentId: "student-t1",
			wordId: "libword-t1",
			level: 1,
			isWarning: false,
			state: "review",
			intervalDays: 1,
			dueAt: now - 1000,
			lapses: 0,
		});

		// Teacher cannot create deck or word with reserved lib* prefix
		const badDeckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				id: "libdeck-t1",
				title: "Shadow Attempt",
			}),
		});
		expect(badDeckRes.status).toBe(400);

		const badWordRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				id: "libword-t1",
				deckId: "deck-1",
				word: "greet",
				translation: "chào",
			}),
		});
		expect(badWordRes.status).toBe(400);

		// Teacher progress includes the library deck with source='library' and className='1000 Từ Cơ Bản'
		const progRes = await app.request(
			"/api/kernel/vocab/progress?studentId=student-t1",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(progRes.status).toBe(200);
		const prog = vocabStudentProgressResponseSchema.parse(await progRes.json());
		const libProg = prog.decks.find((d) => d.deckId === "libdeck-t1");
		expect(libProg).toMatchObject({
			deckId: "libdeck-t1",
			title: "Bài 1: Chào hỏi",
			classId: null,
			className: "1000 Từ Cơ Bản",
			source: "library",
			total: 2,
			byLevel: [1, 0, 0, 0, 0],
			dueToday: 1,
			stateNew: 1,
			stateReview: 1,
		});
	});

	test("vocab word audio upload enforces X-File-Name, extension, and magic bytes (#681)", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				title: "Upload Guards Deck",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: guardsDeckId } = (await deckRes.json()) as { id: string };
		const wRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: guardsDeckId,
				word: "guards",
				translation: "bảo vệ",
				sortOrder: 9,
			}),
		});
		expect(wRes.status).toBe(201);
		const { id: wordId } = (await wRes.json()) as { id: string };
		const htmlBytes = new TextEncoder().encode(
			"<!doctype html><html><script>alert(1)</script></html>",
		);
		const put = async (
			overrides: Record<string, string | undefined> = {},
			body: BodyInit = htmlBytes,
		) =>
			app.request(`/api/kernel/vocab/words/${wordId}/audio`, {
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length":
						overrides["Content-Length"] ??
						String(
							typeof body === "string"
								? new TextEncoder().encode(body).byteLength
								: body instanceof Uint8Array
									? body.byteLength
									: htmlBytes.byteLength,
						),
					"X-File-Name": encodeURIComponent("word.mp3"),
					...overrides,
				},
				body,
			});

		// Missing / dotfile / spoofed -> 400 / 415
		const missingName = await put({ "X-File-Name": "" });
		expect(missingName.status).toBe(400);
		expect(await missingName.json()).toMatchObject({
			code: "VOCAB_INVALID_AUDIO",
		});
		const dotFile = await put({ "X-File-Name": encodeURIComponent(".mp3") });
		expect(dotFile.status).toBe(415);
		const htmlExt = await put({
			"X-File-Name": encodeURIComponent("payload.html"),
		});
		expect(htmlExt.status).toBe(415);
		expect(await htmlExt.json()).toMatchObject({
			code: "VOCAB_INVALID_AUDIO",
		});
		const videoMime = await put({ "Content-Type": "video/mp4" });
		expect(videoMime.status).toBe(415);
		const spoofMagic = await put(
			{ "X-File-Name": encodeURIComponent("word.mp3") },
			htmlBytes,
		);
		expect(spoofMagic.status).toBe(415);
		const id3Html = await put(
			{ "X-File-Name": encodeURIComponent("word.mp3") },
			new TextEncoder().encode("ID3\x04<html><script>alert(1)</script>"),
		);
		expect(id3Html.status).toBe(415);
		const utf16 = await put(
			{ "X-File-Name": encodeURIComponent("word.mp3") },
			new Uint8Array([0xff, 0xfe, 0x20, 0x00, 0x3c, 0x00, 0x68, 0x00]),
		);
		expect(utf16.status).toBe(415);

		// Lying Content-Length both <= 64B Slowloris and > 64B -> 400, old key untouched
		const slowlorisGate = Promise.withResolvers<void>();
		let sent11 = false;
		const slowlorisBody = new ReadableStream<Uint8Array>({
			async pull(controller) {
				if (!sent11) {
					sent11 = true;
					controller.enqueue(mp3Bytes(11, 1));
					return;
				}
				await slowlorisGate.promise;
				controller.close();
			},
			cancel() {
				slowlorisGate.resolve();
			},
		});
		const slowloris = await app.request(
			`/api/kernel/vocab/words/${wordId}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": "10",
					"X-File-Name": encodeURIComponent("word.mp3"),
				},
				body: slowlorisBody,
				duplex: "half",
			} as RequestInit & { duplex: "half" },
		);
		expect(slowloris.status).toBe(400);
		expect(await slowloris.json()).toMatchObject({
			code: "VOCAB_INVALID_AUDIO",
		});
		const valid150 = mp3Bytes(150, 2);
		const lieLength = async (length: string): Promise<Response> =>
			app.request(`/api/kernel/vocab/words/${wordId}/audio`, {
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": length,
					"X-File-Name": encodeURIComponent("word.mp3"),
				},
				body: valid150,
			});
		expect((await lieLength("300")).status).toBe(400);
		expect((await lieLength("100")).status).toBe(400);

		const [wordRow] = await libsql
			.select({ audioKey: schema.vocabWord.audioKey })
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.id, wordId));
		expect(wordRow?.audioKey ?? null).toBeNull();

		// audio/mp3 alias normalized to audio/mpeg; audio/wave accepted for .wav
		const aliasMp3 = await app.request(
			`/api/kernel/vocab/words/${wordId}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mp3",
					"Content-Length": String(mp3Bytes(16, 1).byteLength),
					"X-File-Name": encodeURIComponent("word.mp3"),
				},
				body: mp3Bytes(16, 1),
			},
		);
		expect(aliasMp3.status).toBe(200);
		const aliasJson = (await aliasMp3.json()) as { audioKey: string };
		expect(aliasJson.audioKey).toContain(`vocab/org-t1/${wordId}/`);
		const wavRes = await app.request(
			`/api/kernel/vocab/words/${wordId}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/wave",
					"Content-Length": String(wavBytes(2048, 2).byteLength),
					"X-File-Name": encodeURIComponent("word.wav"),
				},
				body: wavBytes(2048, 2),
			},
		);
		expect(wavRes.status).toBe(200);

		// Polyglot WAV after success must NOT touch the stored key
		const [wordRowBefore] = await libsql
			.select({ audioKey: schema.vocabWord.audioKey })
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.id, wordId));
		const audioKeyBefore = wordRowBefore?.audioKey ?? null;
		const badWav = await put(
			{ "X-File-Name": encodeURIComponent("word.mp3") },
			new TextEncoder().encode("RIFF<a  WAVEfmt ><script>alert(1)</script>"),
		);
		expect(badWav.status).toBe(415);
		const [wordRowAfter] = await libsql
			.select({ audioKey: schema.vocabWord.audioKey })
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.id, wordId));
		expect(wordRowAfter?.audioKey ?? null).toBe(audioKeyBefore);
	});

	test("decks create/rename with lessonNumber/topic, words upsert/list with entryType/pos/example, and snapshot exposure", async () => {
		const createRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				title: "Lesson 5: Speaking",
				lessonNumber: 5,
				topic: "Technology",
				lang: "en",
			}),
		});
		expect(createRes.status).toBe(201);
		const { id: deckId } = (await createRes.json()) as { id: string };

		const snapRes1 = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		const snap1 = (await snapRes1.json()) as KernelSnapshot;
		expect(snap1.vocabDecks.find((d) => d.id === deckId)).toMatchObject({
			id: deckId,
			title: "Lesson 5: Speaking",
			lessonNumber: 5,
			topic: "Technology",
		});

		// Update title, lessonNumber, and normalize empty topic "" -> null
		const renameRes = await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				title: "Lesson 6: AI",
				lessonNumber: 6,
				topic: "   ",
			}),
		});
		expect(renameRes.status).toBe(200);

		const snapRes2 = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		const snap2 = (await snapRes2.json()) as KernelSnapshot;
		expect(snap2.vocabDecks.find((d) => d.id === deckId)).toMatchObject({
			id: deckId,
			title: "Lesson 6: AI",
			lessonNumber: 6,
			topic: null,
		});

		// Upsert chunk word with pos & example
		const upsertRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "break the ice",
				entryType: "chunk",
				ipa: "/breɪk ði aɪs/",
				pos: "idiom",
				translation: "phá vỡ bầu không khí ngượng ngùng",
				example: "He told a joke to break the ice.",
				sortOrder: 0,
			}),
		});
		expect(upsertRes.status).toBe(201);
		const { id: wordId } = (await upsertRes.json()) as { id: string };

		// Update same word changing example to "" -> null
		const updateRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				id: wordId,
				deckId,
				word: "break the ice",
				entryType: "chunk",
				pos: "phrase",
				translation: "làm quen ban đầu",
				example: "",
				sortOrder: 0,
			}),
		});
		expect(updateRes.status).toBe(200);

		const wordsRes = await app.request(
			`/api/kernel/vocab/decks/${deckId}/words`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(wordsRes.status).toBe(200);
		const wordsData = vocabTeacherWordsResponseSchema.parse(
			await wordsRes.json(),
		);
		expect(wordsData.words).toEqual([
			{
				id: wordId,
				deckId,
				word: "break the ice",
				entryType: "chunk",
				ipa: null,
				pos: "phrase",
				translation: "làm quen ban đầu",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				paraphrasePairs: [],
				sortOrder: 0,
			},
		]);

		await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId }),
		});
	});

	test("POST /decks/import-csv bulk creates decks with chunked >8 word inserts, preserves order, and enforces IDOR on classId", async () => {
		// IDOR negative: class-t2 belongs to org-t2 -> 404
		const foreignRes = await app.request("/api/kernel/vocab/decks/import-csv", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t2",
				decks: [
					{
						title: "Unauthorized Deck",
						words: [{ word: "hack", translation: "xâm nhập" }],
					},
				],
			}),
		});
		expect(foreignRes.status).toBe(404);

		// 28 words in deck 1 (exercises 4 chunks: 8+8+8+4) + 2 words in deck 2
		const twentyEightWords = Array.from({ length: 28 }, (_, idx) => ({
			word: idx % 3 === 0 ? `take part in ${idx}` : `word-${idx}`,
			entryType: idx % 3 === 0 ? ("chunk" as const) : ("word" as const),
			ipa: idx % 2 === 0 ? `/w${idx}/` : null,
			pos: idx % 3 === 0 ? "phrase" : "n",
			translation: `nghĩa ${idx}`,
			example: `Example sentence ${idx}.`,
		}));

		const importRes = await app.request("/api/kernel/vocab/decks/import-csv", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				decks: [
					{
						title: "Lesson 1: Daily Life",
						lessonNumber: 1,
						topic: "Daily Life",
						lang: "en",
						words: twentyEightWords,
					},
					{
						title: "Lesson 2: Travel",
						lessonNumber: 2,
						topic: "",
						lang: "en",
						words: [
							{ word: "itinerary", translation: "lịch trình", pos: "n" },
							{
								word: "check in",
								entryType: "chunk",
								translation: "làm thủ tục nhận phòng",
							},
						],
					},
				],
			}),
		});
		expect(importRes.status).toBe(201);
		const importBody = vocabCsvImportResponseSchema.parse(
			await importRes.json(),
		);
		expect(importBody.deckIds).toHaveLength(2);
		expect(importBody.id).toBe(importBody.deckIds[0]);
		expect(importBody.importedDecks).toBe(2);
		expect(importBody.importedWords).toBe(30);

		const [deck1Id, deck2Id] = importBody.deckIds;
		if (!deck1Id || !deck2Id) throw new Error("expected 2 imported deck IDs");

		const wordsRes = await app.request(
			`/api/kernel/vocab/decks/${deck1Id}/words`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(wordsRes.status).toBe(200);
		const wordsData = vocabTeacherWordsResponseSchema.parse(
			await wordsRes.json(),
		);
		expect(wordsData.words).toHaveLength(28);
		expect(wordsData.words.map((w) => w.sortOrder)).toEqual(
			Array.from({ length: 28 }, (_, i) => i),
		);
		expect(wordsData.words[0]).toMatchObject({
			word: "take part in 0",
			entryType: "chunk",
			pos: "phrase",
			example: "Example sentence 0.",
			sortOrder: 0,
		});
		expect(wordsData.words[27]).toMatchObject({
			word: "take part in 27",
			entryType: "chunk",
			sortOrder: 27,
		});

		const snapRes = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		const snap = (await snapRes.json()) as KernelSnapshot;
		expect(snap.vocabDecks.find((d) => d.id === deck1Id)).toMatchObject({
			lessonNumber: 1,
			topic: "Daily Life",
			wordCount: 28,
		});
		expect(snap.vocabDecks.find((d) => d.id === deck2Id)).toMatchObject({
			lessonNumber: 2,
			topic: null,
			wordCount: 2,
		});

		for (const dId of importBody.deckIds) {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: dId }),
			});
		}
	});

	test("POST /decks/:deckId/words/import appends after max(sortOrder), preserves existing words, and returns 404 on foreign deck", async () => {
		// IDOR negative: deck-org2 belongs to org-t2 -> 404 VOCAB_DECK_NOT_FOUND
		const foreignRes = await app.request(
			"/api/kernel/vocab/decks/deck-org2/words/import",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					words: [{ word: "intrude", translation: "xâm nhập" }],
				}),
			},
		);
		expect(foreignRes.status).toBe(404);
		expect(await foreignRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		});

		// Create deck with 2 existing words (sortOrder 0 and 4)
		const createRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				title: "Append Target Deck",
			}),
		});
		const { id: deckId } = (await createRes.json()) as { id: string };

		await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "initial-a",
				translation: "ban đầu a",
				sortOrder: 0,
			}),
		});
		await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "initial-b",
				translation: "ban đầu b",
				sortOrder: 4,
			}),
		});

		// Append 10 words (>8 chunk limit) -> should start at sortOrder 5..14
		const appendedWords = Array.from({ length: 10 }, (_, idx) => ({
			word: `appended-${idx}`,
			entryType: idx === 0 ? ("chunk" as const) : ("word" as const),
			pos: "v",
			translation: `bổ sung ${idx}`,
			example: `Appended example ${idx}`,
		}));

		const appendRes = await app.request(
			`/api/kernel/vocab/decks/${deckId}/words/import`,
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ words: appendedWords }),
			},
		);
		expect(appendRes.status).toBe(201);
		const appendBody = vocabCsvImportResponseSchema.parse(
			await appendRes.json(),
		);
		expect(appendBody).toEqual({
			id: deckId,
			deckIds: [deckId],
			importedDecks: 0,
			importedWords: 10,
		});

		const wordsRes = await app.request(
			`/api/kernel/vocab/decks/${deckId}/words`,
			{ headers: { "x-test-user": "teacher" } },
		);
		const wordsData = vocabTeacherWordsResponseSchema.parse(
			await wordsRes.json(),
		);
		expect(wordsData.words).toHaveLength(12);
		expect(wordsData.words[0]).toMatchObject({
			word: "initial-a",
			sortOrder: 0,
		});
		expect(wordsData.words[1]).toMatchObject({
			word: "initial-b",
			sortOrder: 4,
		});
		expect(wordsData.words[2]).toMatchObject({
			word: "appended-0",
			entryType: "chunk",
			pos: "v",
			example: "Appended example 0",
			sortOrder: 5,
		});
		expect(wordsData.words[11]).toMatchObject({
			word: "appended-9",
			sortOrder: 14,
		});

		await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId }),
		});
	});

	test("POST /decks/clone clones independent and class decks into class or hub, preserves metadata/words, survives source edits/deletes, supports empty decks, and reports duplicates", async () => {
		await libsql.insert(schema.classTable).values({
			id: "class-t1-target",
			orgId: "org-t1",
			name: "IELTS Target Class",
			level: "IELTS",
			mode: "Online",
			schedule: "T4",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});

		// 1) Seed hub deck (classId = null) with metadata, sourceLibraryDeckId, and 9 words (>7 chunk boundary)
		const hubDeckId = "deck-clone-hub-src";
		const classDeckId = "deck-clone-class-src";
		const emptyDeckId = "deck-clone-empty-src";
		const baseTime = new Date("2026-10-01T00:00:00Z");

		await libsql.insert(schema.vocabDeck).values([
			{
				id: hubDeckId,
				orgId: "org-t1",
				classId: null,
				title: "Lesson 3: Environment",
				lessonNumber: 3,
				topic: "Climate",
				lang: "en",
				sourceLibraryDeckId: "libdeck-origin-1",
				createdAt: baseTime,
				updatedAt: baseTime,
			},
			{
				id: classDeckId,
				orgId: "org-t1",
				classId: "class-t1",
				title: "Class A Deck",
				lessonNumber: 4,
				topic: "Work",
				lang: "en",
				sourceLibraryDeckId: null,
				createdAt: new Date(baseTime.getTime() + 1000),
				updatedAt: new Date(baseTime.getTime() + 1000),
			},
			{
				id: emptyDeckId,
				orgId: "org-t1",
				classId: null,
				title: "Empty Hub Deck",
				lessonNumber: null,
				topic: null,
				lang: "vi",
				sourceLibraryDeckId: null,
				createdAt: new Date(baseTime.getTime() + 2000),
				updatedAt: new Date(baseTime.getTime() + 2000),
			},
		]);

		const seededHubWords = Array.from({ length: 9 }, (_, idx) => ({
			id: `w-hub-clone-${idx}`,
			deckId: hubDeckId,
			word: idx === 0 ? "cut down on" : `eco-word-${idx}`,
			entryType: idx === 0 ? ("chunk" as const) : ("word" as const),
			ipa: idx === 0 ? "/kʌt daʊn ɒn/" : `/iːkoʊ${idx}/`,
			pos: idx === 0 ? "phr. v." : "n",
			translation: `nghĩa sinh thái ${idx}`,
			example: `Example ${idx}.`,
			audioKey: idx === 0 ? "vocab/org-t1/seed/eco0.mp3" : null,
			audioUrl: idx === 1 ? "https://cdn.example.com/audio/eco1.mp3" : null,
			sortOrder: idx,
			createdAt: baseTime,
			updatedAt: baseTime,
		}));
		await libsql.insert(schema.vocabWord).values([
			...seededHubWords,
			{
				id: "w-class-clone-0",
				deckId: classDeckId,
				word: "deadline",
				entryType: "word",
				ipa: "/ˈded.laɪn/",
				pos: "n",
				translation: "hạn chót",
				example: "Meet the deadline.",
				audioKey: null,
				audioUrl: null,
				sortOrder: 0,
				createdAt: baseTime,
				updatedAt: baseTime,
			},
		]);

		// 2) Clone both hub deck + class deck + empty deck into class-t1-target
		const cloneToClassRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1-target",
				deckIds: [hubDeckId, classDeckId, emptyDeckId],
			}),
		});
		expect(cloneToClassRes.status).toBe(201);
		const cloneToClassBody = (await cloneToClassRes.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(cloneToClassBody.updated).toBe(3);
		expect(cloneToClassBody.duplicates).toEqual([]);
		expect(cloneToClassBody.id).toBeTruthy();

		// Verify snapshot exposes sourceDeckId and metadata for all 3 cloned decks
		const snapRes = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		const snap = (await snapRes.json()) as KernelSnapshot;
		const clonedHub = snap.vocabDecks.find(
			(d) => d.classId === "class-t1-target" && d.sourceDeckId === hubDeckId,
		);
		const clonedClass = snap.vocabDecks.find(
			(d) => d.classId === "class-t1-target" && d.sourceDeckId === classDeckId,
		);
		const clonedEmpty = snap.vocabDecks.find(
			(d) => d.classId === "class-t1-target" && d.sourceDeckId === emptyDeckId,
		);
		expect(clonedHub).toMatchObject({
			id: cloneToClassBody.id,
			classId: "class-t1-target",
			title: "Lesson 3: Environment",
			lessonNumber: 3,
			topic: "Climate",
			lang: "en",
			wordCount: 9,
			sourceLibraryDeckId: "libdeck-origin-1",
			sourceDeckId: hubDeckId,
		});
		expect(clonedClass).toMatchObject({
			classId: "class-t1-target",
			title: "Class A Deck",
			lessonNumber: 4,
			topic: "Work",
			lang: "en",
			wordCount: 1,
			sourceDeckId: classDeckId,
		});
		expect(clonedEmpty).toMatchObject({
			classId: "class-t1-target",
			title: "Empty Hub Deck",
			lessonNumber: null,
			topic: null,
			lang: "vi",
			wordCount: 0,
			sourceDeckId: emptyDeckId,
		});
		if (!clonedHub || !clonedClass || !clonedEmpty) {
			throw new Error("expected all 3 cloned decks in snapshot");
		}

		// Verify all word fields copied cleanly
		const clonedWordsRes = await app.request(
			`/api/kernel/vocab/decks/${clonedHub.id}/words`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(clonedWordsRes.status).toBe(200);
		const clonedWords = vocabTeacherWordsResponseSchema.parse(
			await clonedWordsRes.json(),
		);
		expect(clonedWords.words).toHaveLength(9);
		expect(clonedWords.words[0]).toMatchObject({
			deckId: clonedHub.id,
			word: "cut down on",
			entryType: "chunk",
			ipa: "/kʌt daʊn ɒn/",
			pos: "phr. v.",
			translation: "nghĩa sinh thái 0",
			example: "Example 0.",
			audioKey: "vocab/org-t1/seed/eco0.mp3",
			audioUrl: null,
			sortOrder: 0,
		});
		expect(clonedWords.words[1]).toMatchObject({
			word: "eco-word-1",
			audioKey: null,
			audioUrl: "https://cdn.example.com/audio/eco1.mp3",
			sortOrder: 1,
		});
		expect(clonedWords.words[8]?.sortOrder).toBe(8);

		// 3) Re-cloning hubDeckId to the same target class reports duplicates: [hubDeckId]
		const dupCloneRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1-target",
				deckIds: [hubDeckId],
			}),
		});
		expect(dupCloneRes.status).toBe(201);
		const dupCloneBody = (await dupCloneRes.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(dupCloneBody.updated).toBe(1);
		expect(dupCloneBody.duplicates).toEqual([hubDeckId]);

		// 4) Clone class deck into hub (classId: null)
		const cloneToHubRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				deckIds: [classDeckId],
			}),
		});
		expect(cloneToHubRes.status).toBe(201);
		const cloneToHubBody = (await cloneToHubRes.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(cloneToHubBody.updated).toBe(1);
		expect(cloneToHubBody.duplicates).toEqual([]);

		// 5) Edit and delete source deck -> cloned deck & words remain intact
		await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: hubDeckId,
				title: "Edited Source Title",
			}),
		});
		await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId: hubDeckId }),
		});

		const snapAfterDel = (await (
			await app.request("/api/kernel", {
				headers: { "x-test-user": "teacher" },
			})
		).json()) as KernelSnapshot;
		expect(
			snapAfterDel.vocabDecks.find((d) => d.id === clonedHub.id),
		).toMatchObject({
			title: "Lesson 3: Environment",
			wordCount: 9,
			sourceDeckId: hubDeckId,
		});
		expect(
			snapAfterDel.vocabDecks.find((d) => d.id === cloneToHubBody.id),
		).toMatchObject({
			classId: null,
			title: "Class A Deck",
			sourceDeckId: classDeckId,
		});

		// Clean up created decks
		for (const dId of [
			classDeckId,
			emptyDeckId,
			clonedHub.id,
			clonedClass.id,
			clonedEmpty.id,
			dupCloneBody.id,
			cloneToHubBody.id,
		]) {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: dId }),
			});
		}
	});

	test("POST /decks/clone enforces auth, IDOR guards, duplicate input rejection, and size limits", async () => {
		// Unauthenticated -> 401
		const unauthRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: {
				Origin: TEACHER_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ classId: null, deckIds: ["deck-1"] }),
		});
		expect(unauthRes.status).toBe(401);

		// Invalid JSON -> 400
		const badJsonRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: "{not-json",
		});
		expect(badJsonRes.status).toBe(400);

		// Duplicate IDs inside deckIds -> 400 VOCAB_DECK_CLONE_DUPLICATE_DECK
		const dupInputRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				deckIds: ["deck-a", "deck-a"],
			}),
		});
		expect(dupInputRes.status).toBe(400);
		expect(await dupInputRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.DECK_CLONE_DUPLICATE_DECK,
		});

		// Cross-org classId -> 404
		const ownDeckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: null, title: "Own Guard Deck" }),
		});
		const { id: ownDeckId } = (await ownDeckRes.json()) as { id: string };

		const foreignClassRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t2",
				deckIds: [ownDeckId],
			}),
		});
		expect(foreignClassRes.status).toBe(404);

		// Cross-org deckIds (mixed with own deck) -> 404 & 0 rows created
		const countBefore = (
			await libsql
				.select({ id: schema.vocabDeck.id })
				.from(schema.vocabDeck)
				.where(eq(schema.vocabDeck.classId, "class-t1"))
		).length;

		const foreignDeckRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				deckIds: [ownDeckId, "deck-org2"],
			}),
		});
		expect(foreignDeckRes.status).toBe(404);
		expect(await foreignDeckRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		});

		const countAfter = (
			await libsql
				.select({ id: schema.vocabDeck.id })
				.from(schema.vocabDeck)
				.where(eq(schema.vocabDeck.classId, "class-t1"))
		).length;
		expect(countAfter).toBe(countBefore);

		// > 50 deckIds -> 422 VOCAB_DECK_CLONE_TOO_LARGE
		const fiftyOneRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				deckIds: Array.from({ length: 51 }, (_, i) => `deck-cap-${i}`),
			}),
		});
		expect(fiftyOneRes.status).toBe(422);
		expect(await fiftyOneRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
		});

		// decks + words > 500 -> 422 VOCAB_DECK_CLONE_TOO_LARGE
		const bigDeckId = "deck-clone-too-large";
		await libsql.insert(schema.vocabDeck).values({
			id: bigDeckId,
			orgId: "org-t1",
			classId: null,
			title: "500 Words Deck",
			lang: "en",
		});
		const fiveHundredWords = Array.from({ length: 500 }, (_, i) => ({
			id: `w-big-${i}`,
			deckId: bigDeckId,
			word: `bigword-${i}`,
			translation: `nghĩa ${i}`,
			sortOrder: i,
		}));
		for (let i = 0; i < fiveHundredWords.length; i += 20) {
			await libsql
				.insert(schema.vocabWord)
				.values(fiveHundredWords.slice(i, i + 20));
		}

		const tooManyWordsRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				deckIds: [bigDeckId],
			}),
		});
		expect(tooManyWordsRes.status).toBe(422);
		expect(await tooManyWordsRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
		});

		// Cleanup
		for (const dId of [ownDeckId, bigDeckId]) {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: dId }),
			});
		}
	});

	test("PUT /words/:wordId/audio keeps shared R2 audioKey while cloned word still references it, and deletes it once unreferenced", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Shared Audio Source Deck",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: srcDeckId } = (await deckRes.json()) as { id: string };

		const wordRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: srcDeckId,
				word: "harmony",
				translation: "sự hài hoà",
				sortOrder: 0,
			}),
		});
		expect(wordRes.status).toBe(201);
		const { id: srcWordId } = (await wordRes.json()) as { id: string };

		const uploadAudio = async (wordId: string, bytes: Uint8Array) =>
			app.request(`/api/kernel/vocab/words/${wordId}/audio`, {
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": String(bytes.byteLength),
					"X-File-Name": encodeURIComponent("harmony.mp3"),
				},
				body: bytes,
			});

		// 1) Upload original audio on source word
		const firstUploadRes = await uploadAudio(srcWordId, mp3Bytes(16, 1));
		expect(firstUploadRes.status).toBe(200);
		const { audioKey: sharedKey } = (await firstUploadRes.json()) as {
			audioKey: string;
		};
		expect(mediaStore.objects.has(sharedKey)).toBe(true);

		// 2) Clone source deck to class-t1
		const cloneRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				deckIds: [srcDeckId],
			}),
		});
		expect(cloneRes.status).toBe(201);
		const { id: clonedDeckId } = (await cloneRes.json()) as { id: string };

		const clonedWordsRes = await app.request(
			`/api/kernel/vocab/decks/${clonedDeckId}/words`,
			{ headers: { "x-test-user": "teacher" } },
		);
		const clonedWords = vocabTeacherWordsResponseSchema.parse(
			await clonedWordsRes.json(),
		);
		const clonedWord = clonedWords.words[0];
		if (!clonedWord) throw new Error("expected cloned word");
		expect(clonedWord.audioKey).toBe(sharedKey);

		// 3) Replace audio on source word -> sharedKey MUST stay in R2 because cloned word still references it
		const replaceSrcRes = await uploadAudio(srcWordId, mp3Bytes(24, 2));
		expect(replaceSrcRes.status).toBe(200);
		expect(mediaStore.objects.has(sharedKey)).toBe(true);

		const getClonedAudioRes = await app.request(
			`/api/kernel/vocab/words/${clonedWord.id}/audio`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(getClonedAudioRes.status).toBe(200);

		// 4) Replace audio on cloned word too -> now no row references sharedKey, so R2 object IS deleted
		const replaceClonedRes = await uploadAudio(clonedWord.id, mp3Bytes(32, 3));
		expect(replaceClonedRes.status).toBe(200);
		expect(mediaStore.objects.has(sharedKey)).toBe(false);

		// Cleanup
		for (const dId of [srcDeckId, clonedDeckId]) {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: dId }),
			});
		}
	});

	test("vocab group CRUD, duplicate Vietnamese name 409, cross-org IDOR 404, deck assignment/clone/csv-import, snapshot exposure, and batch delete preserving decks/words/cards", async () => {
		// 1) Create two groups
		const g1Res = await app.request("/api/kernel/vocab/groups", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ name: "  Giao Tiếp  " }),
		});
		expect(g1Res.status).toBe(201);
		const { id: g1Id } = (await g1Res.json()) as { id: string };

		const g2Res = await app.request("/api/kernel/vocab/groups", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ name: "IELTS Speaking" }),
		});
		expect(g2Res.status).toBe(201);
		const { id: g2Id } = (await g2Res.json()) as { id: string };

		// 2) Duplicate name (Vietnamese case-insensitive & NFD/NFC) -> 409 VOCAB_GROUP_NAME_EXISTS
		const dupCreateRes = await app.request("/api/kernel/vocab/groups", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ name: "giao tiếp" }),
		});
		expect(dupCreateRes.status).toBe(409);
		expect(await dupCreateRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
		});

		const dupNfdRes = await app.request("/api/kernel/vocab/groups", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ name: "GIAO TIẾP".normalize("NFD") }),
		});
		expect(dupNfdRes.status).toBe(409);
		expect(await dupNfdRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
		});

		// 3) Rename group: conflict with another group -> 409; case-only rename on self -> 200; normal rename -> 200
		const dupRenameRes = await app.request("/api/kernel/vocab/groups/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ groupId: g2Id, name: "giao tiếp" }),
		});
		expect(dupRenameRes.status).toBe(409);
		expect(await dupRenameRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
		});

		const selfCaseRenameRes = await app.request(
			"/api/kernel/vocab/groups/rename",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ groupId: g1Id, name: "Giao tiếp" }),
			},
		);
		expect(selfCaseRenameRes.status).toBe(200);
		expect(await selfCaseRenameRes.json()).toEqual({
			id: g1Id,
			patch: {
				kind: "vocab-group-renamed",
				id: g1Id,
				name: "Giao tiếp",
				updatedAt: expect.any(String),
			},
		});

		const renameG2Res = await app.request("/api/kernel/vocab/groups/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ groupId: g2Id, name: "IELTS Academic" }),
		});
		expect(renameG2Res.status).toBe(200);

		// 4) Seed foreign org & group for cross-org IDOR checks
		await libsql
			.insert(schema.organization)
			.values({ id: "org-foreign-grp", name: "Foreign Group Org" })
			.onConflictDoNothing();
		await libsql.insert(schema.vocabGroup).values({
			id: "grp-foreign-1",
			orgId: "org-foreign-grp",
			name: "Giao Tiếp",
			normalizedName: "giao tiếp",
		});

		const foreignRenameRes = await app.request(
			"/api/kernel/vocab/groups/rename",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ groupId: "grp-foreign-1", name: "Hijacked" }),
			},
		);
		expect(foreignRenameRes.status).toBe(404);
		expect(await foreignRenameRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
		});

		const foreignDeleteRes = await app.request(
			"/api/kernel/vocab/groups/delete",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ groupId: "grp-foreign-1" }),
			},
		);
		expect(foreignDeleteRes.status).toBe(404);
		expect(await foreignDeleteRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
		});

		const foreignDeckCreateRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				groupId: "grp-foreign-1",
				title: "IDOR Deck",
			}),
		});
		expect(foreignDeckCreateRes.status).toBe(404);
		expect(await foreignDeckCreateRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
		});

		const foreignCsvRes = await app.request(
			"/api/kernel/vocab/decks/import-csv",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					classId: null,
					groupId: "grp-foreign-1",
					decks: [
						{
							title: "Foreign CSV Deck",
							words: [{ word: "test", translation: "kiểm tra" }],
						},
					],
				}),
			},
		);
		expect(foreignCsvRes.status).toBe(404);
		expect(await foreignCsvRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
		});

		// 5) Create deck with g1Id, upsert word & student card progress
		const deckCreateRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				groupId: g1Id,
				title: "Grouped Hub Deck",
				lang: "en",
			}),
		});
		expect(deckCreateRes.status).toBe(201);
		const { id: groupedDeckId } = (await deckCreateRes.json()) as {
			id: string;
		};

		const wordRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: groupedDeckId,
				word: "converse",
				translation: "trò chuyện",
				sortOrder: 0,
			}),
		});
		expect(wordRes.status).toBe(201);
		const { id: groupedWordId } = (await wordRes.json()) as { id: string };

		await libsql.insert(schema.vocabCard).values({
			id: "card-group-preserve-1",
			studentId: "student-t1",
			wordId: groupedWordId,
			level: 3,
			state: "review",
			intervalDays: 7,
			dueAt: Date.now() + 86_400_000,
			lapses: 0,
		});

		// 6) Rename deck: foreign groupId -> 404; omit groupId -> keeps g1Id; switch to g2Id; clear with null; restore to g1Id
		const foreignDeckRenameRes = await app.request(
			"/api/kernel/vocab/decks/rename",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckId: groupedDeckId,
					title: "Grouped Hub Deck",
					groupId: "grp-foreign-1",
				}),
			},
		);
		expect(foreignDeckRenameRes.status).toBe(404);
		expect(await foreignDeckRenameRes.json()).toMatchObject({
			code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
		});

		const renameKeepGroupRes = await app.request(
			"/api/kernel/vocab/decks/rename",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckId: groupedDeckId,
					title: "Grouped Hub Deck v2",
				}),
			},
		);
		expect(renameKeepGroupRes.status).toBe(200);
		let [deckRow] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, groupedDeckId));
		expect(deckRow?.groupId).toBe(g1Id);

		const renameToG2Res = await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: groupedDeckId,
				title: "Grouped Hub Deck v2",
				groupId: g2Id,
			}),
		});
		expect(renameToG2Res.status).toBe(200);
		[deckRow] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, groupedDeckId));
		expect(deckRow?.groupId).toBe(g2Id);

		const clearGroupRes = await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: groupedDeckId,
				title: "Grouped Hub Deck v2",
				groupId: null,
			}),
		});
		expect(clearGroupRes.status).toBe(200);
		[deckRow] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, groupedDeckId));
		expect(deckRow?.groupId).toBeNull();

		await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: groupedDeckId,
				title: "Grouped Hub Deck v2",
				groupId: g1Id,
			}),
		});

		// 7) CSV import with groupId assigns groupId to all imported decks
		const csvRes = await app.request("/api/kernel/vocab/decks/import-csv", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				groupId: g2Id,
				decks: [
					{
						title: "CSV Group Deck 1",
						words: [{ word: "alpha", translation: "a" }],
					},
					{
						title: "CSV Group Deck 2",
						words: [{ word: "beta", translation: "b" }],
					},
				],
			}),
		});
		expect(csvRes.status).toBe(201);
		const csvPayload = vocabCsvImportResponseSchema.parse(await csvRes.json());
		expect(csvPayload.deckIds).toHaveLength(2);

		// 8) Clone deck preserves srcDeck.groupId
		const cloneRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				deckIds: [groupedDeckId],
			}),
		});
		expect(cloneRes.status).toBe(201);
		const { id: clonedGroupedDeckId } = (await cloneRes.json()) as {
			id: string;
		};

		// 9) Snapshot returns vocabGroups (org-scoped, excluding foreign org) and vocabDecks[*].groupId
		const snapRes = await app.request("/api/kernel", {
			headers: { "x-test-user": "teacher" },
		});
		expect(snapRes.status).toBe(200);
		const snap = (await snapRes.json()) as KernelSnapshot;
		expect(snap.vocabGroups).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: g1Id, name: "Giao tiếp" }),
				expect.objectContaining({ id: g2Id, name: "IELTS Academic" }),
			]),
		);
		expect(snap.vocabGroups?.some((g) => g.id === "grp-foreign-1")).toBe(false);

		const snapGroupedDeck = snap.vocabDecks.find((d) => d.id === groupedDeckId);
		const snapClonedDeck = snap.vocabDecks.find(
			(d) => d.id === clonedGroupedDeckId,
		);
		const snapCsvDeck1 = snap.vocabDecks.find(
			(d) => d.id === csvPayload.deckIds[0],
		);
		const snapCsvDeck2 = snap.vocabDecks.find(
			(d) => d.id === csvPayload.deckIds[1],
		);
		expect(snapGroupedDeck?.groupId).toBe(g1Id);
		expect(snapClonedDeck?.groupId).toBe(g1Id);
		expect(snapCsvDeck1?.groupId).toBe(g2Id);
		expect(snapCsvDeck2?.groupId).toBe(g2Id);

		// 10) Delete g1Id (even with PRAGMA foreign_keys = OFF): explicitly ungroups decks while preserving decks, words, and student vocab_card
		const deleteG1Res = await app.request("/api/kernel/vocab/groups/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ groupId: g1Id }),
		});
		expect(deleteG1Res.status).toBe(200);
		expect(await deleteG1Res.json()).toEqual({
			id: g1Id,
			patch: { kind: "vocab-group-deleted", id: g1Id },
		});

		const [deletedGroup] = await libsql
			.select()
			.from(schema.vocabGroup)
			.where(eq(schema.vocabGroup.id, g1Id));
		expect(deletedGroup).toBeUndefined();

		const [ungroupedSource] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, groupedDeckId));
		expect(ungroupedSource?.groupId).toBeNull();

		const [ungroupedClone] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, clonedGroupedDeckId));
		expect(ungroupedClone?.groupId).toBeNull();

		// Words and student progress survived group deletion
		const [preservedWord] = await libsql
			.select()
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.id, groupedWordId));
		expect(preservedWord?.word).toBe("converse");

		const [preservedCard] = await libsql
			.select()
			.from(schema.vocabCard)
			.where(eq(schema.vocabCard.id, "card-group-preserve-1"));
		expect(preservedCard).toMatchObject({
			id: "card-group-preserve-1",
			level: 3,
			state: "review",
		});

		// Foreign org group untouched
		const [foreignStillExists] = await libsql
			.select()
			.from(schema.vocabGroup)
			.where(eq(schema.vocabGroup.id, "grp-foreign-1"));
		expect(foreignStillExists?.name).toBe("Giao Tiếp");

		// Cleanup
		await app.request("/api/kernel/vocab/groups/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ groupId: g2Id }),
		});
		for (const dId of [
			groupedDeckId,
			clonedGroupedDeckId,
			...csvPayload.deckIds,
		]) {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: dId }),
			});
		}
		await libsql
			.delete(schema.vocabGroup)
			.where(eq(schema.vocabGroup.id, "grp-foreign-1"));
	});

	test("GET /api/kernel/vocab/progress/overview validates query/isolation, handles class/unassigned/student scopes, dedups decks without revoked leaks, computes VN 30d + all-time streak/lastActivityAt, and chunks >40 students for D1", async () => {
		const now = Date.now();
		const vnFmt = new Intl.DateTimeFormat("en-CA", {
			timeZone: "Asia/Ho_Chi_Minh",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		});
		const todayVN = vnFmt.format(new Date(now));
		const shiftVN = (deltaDays: number, hhmm = "10:00:00") => {
			const baseMs =
				Date.parse(`${todayVN}T00:00:00Z`) + deltaDays * 86_400_000;
			const dayISO = new Date(baseMs).toISOString().slice(0, 10);
			return {
				dayISO,
				ms: Date.parse(`${dayISO}T${hhmm}+07:00`),
			};
		};

		// Seed foreign org & class for 404 isolation
		await libsql
			.insert(schema.organization)
			.values({ id: "org-ov-foreign", name: "Foreign Org" })
			.onConflictDoNothing();
		await libsql
			.insert(schema.classTable)
			.values({
				id: "class-ov-foreign",
				orgId: "org-ov-foreign",
				name: "Foreign Class",
				level: "IELTS",
				mode: "Online",
				schedule: "T2",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			})
			.onConflictDoNothing();

		// Seed local classes & students
		await libsql.insert(schema.classTable).values([
			{
				id: "class-ov-1",
				orgId: "org-t1",
				name: "IELTS Overview 6.5",
				level: "IELTS 6.5",
				mode: "Online",
				schedule: "T3/T5",
				sessionsDone: 0,
				sessionsTotal: 12,
				status: "active",
			},
			{
				id: "class-ov-chunk",
				orgId: "org-t1",
				name: "IELTS Chunk 45",
				level: "IELTS",
				mode: "Online",
				schedule: "T2",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
		]);

		await libsql.insert(schema.student).values([
			{
				id: "st-ov-active",
				orgId: "org-t1",
				name: "Nguyễn Minh Anh",
				phone: "0901000001",
				email: "ov.active@test.local",
				createdAt: new Date(now - 5000),
			},
			{
				id: "st-ov-stale",
				orgId: "org-t1",
				name: "Trần Quốc Bảo",
				phone: "0901000002",
				email: "ov.stale@test.local",
				createdAt: new Date(now - 4000),
			},
			{
				id: "st-ov-invited",
				orgId: "org-t1",
				name: "Lê Thu Hà",
				phone: "0901000003",
				email: "ov.invited@test.local",
				createdAt: new Date(now - 3000),
			},
			{
				id: "st-ov-removed",
				orgId: "org-t1",
				name: "Phạm Đức Huy",
				phone: "0901000004",
				email: "ov.removed@test.local",
				createdAt: new Date(now - 2000),
			},
			{
				id: "demo-student:ov-1",
				orgId: "org-t1",
				name: "Demo Student",
				phone: "",
				email: "",
				createdAt: new Date(now - 1000),
			},
		]);

		await libsql.insert(schema.enrollment).values([
			{
				id: "enr-ov-1",
				orgId: "org-t1",
				classId: "class-ov-1",
				studentId: "st-ov-active",
				status: "active",
			},
			{
				id: "enr-ov-2",
				orgId: "org-t1",
				classId: "class-ov-1",
				studentId: "st-ov-stale",
				status: "active",
			},
			{
				id: "enr-ov-invited",
				orgId: "org-t1",
				classId: "class-ov-1",
				studentId: "st-ov-invited",
				status: "invited",
			},
			{
				id: "enr-ov-removed",
				orgId: "org-t1",
				classId: "class-ov-1",
				studentId: "st-ov-removed",
				status: "removed",
			},
			{
				id: "enr-ov-demo",
				orgId: "org-t1",
				classId: "class-ov-1",
				studentId: "demo-student:ov-1",
				status: "active",
			},
		]);

		// Seed decks: class deck (also suggested -> must dedup to 'class'), revoked suggested deck (has old vocab_card -> must NOT leak), library deck
		await libsql.insert(schema.vocabDeck).values([
			{
				id: "deck-ov-class",
				orgId: "org-t1",
				classId: "class-ov-1",
				title: "Environment",
				lang: "en",
			},
			{
				id: "deck-ov-revoked",
				orgId: "org-t1",
				classId: null,
				title: "Revoked Deck",
				lang: "en",
			},
		]);
		await libsql.insert(schema.vocabWord).values([
			{
				id: "w-ov-c1",
				deckId: "deck-ov-class",
				word: "biodiversity",
				translation: "đa dạng sinh học",
				sortOrder: 0,
			},
			{
				id: "w-ov-c2",
				deckId: "deck-ov-class",
				word: "emission",
				translation: "khí thải",
				sortOrder: 1,
			},
			{
				id: "w-ov-r1",
				deckId: "deck-ov-revoked",
				word: "obsolete",
				translation: "lỗi thời",
				sortOrder: 0,
			},
		]);
		await libsql.insert(schema.vocabSuggestion).values([
			{
				id: "sug-ov-dup",
				orgId: "org-t1",
				teacherId: "teacher-1",
				studentId: "st-ov-active",
				deckId: "deck-ov-class",
				status: "accepted",
			},
			{
				id: "sug-ov-revoked",
				orgId: "org-t1",
				teacherId: "teacher-1",
				studentId: "st-ov-active",
				deckId: "deck-ov-revoked",
				status: "dismissed",
			},
		]);

		await libsql
			.insert(schema.vocabLibraryCourse)
			.values({
				id: "libcourse-ov-1",
				name: "3000 Từ IELTS",
				description: "Mô tả",
				target: "6.5+",
				sortOrder: 0,
			})
			.onConflictDoNothing();
		await libsql
			.insert(schema.vocabLibraryDeck)
			.values({
				id: "libdeck-ov-1",
				courseId: "libcourse-ov-1",
				title: "Unit 1",
				imageUrl: null,
				sortOrder: 0,
			})
			.onConflictDoNothing();
		await libsql
			.insert(schema.vocabLibraryWord)
			.values([
				{
					id: "libword-ov-1",
					deckId: "libdeck-ov-1",
					word: "sustain",
					translation: "duy trì",
					sortOrder: 0,
				},
				{
					id: "libword-ov-2",
					deckId: "libdeck-ov-1",
					word: "mitigate",
					translation: "giảm nhẹ",
					sortOrder: 1,
				},
			])
			.onConflictDoNothing();

		// Cards for st-ov-active: class deck (1 due level 4, 1 new), revoked deck (old review card that MUST NOT appear), library deck (1 review level 2 not due today)
		await libsql.insert(schema.vocabCard).values([
			{
				id: "card-ov-c1",
				studentId: "st-ov-active",
				wordId: "w-ov-c1",
				level: 4,
				isWarning: false,
				state: "review",
				intervalDays: 7,
				dueAt: now - 1000,
				lapses: 0,
			},
			{
				id: "card-ov-revoked",
				studentId: "st-ov-active",
				wordId: "w-ov-r1",
				level: 3,
				isWarning: false,
				state: "review",
				intervalDays: 3,
				dueAt: now - 1000,
				lapses: 0,
			},
			{
				id: "card-ov-lib1",
				studentId: "st-ov-active",
				wordId: "libword-ov-1",
				level: 2,
				isWarning: false,
				state: "review",
				intervalDays: 3,
				dueAt: shiftVN(2).ms,
				lapses: 0,
			},
		]);

		// Logs for st-ov-active: 33 consecutive days ending yesterday (streak === 33 > 30!), plus a log at 00:30 VN today? Wait: let's make 33 days ending yesterday so we specifically test yesterday-anchored streak > 30, AND test 00:30 VN on st-ov-invited or another student! Actually let's give st-ov-active 33 consecutive days ending TODAY where today's log is at 00:30:00+07:00, and test yesterday-anchored streak on st-ov-removed (3 days ending yesterday).
		const activeLogs = Array.from({ length: 33 }, (_, i) => {
			const delta = -32 + i; // -32 .. 0 (today)
			const t = shiftVN(delta, delta === 0 ? "00:30:00" : "12:00:00");
			return {
				id: crypto.randomUUID(),
				studentId: "st-ov-active",
				cardId: "card-ov-c1",
				deckId: "deck-ov-class",
				sessionKind: "review" as const,
				grade: delta % 2 === 0 ? ("good" as const) : ("again" as const),
				durationMs: 900,
				reviewedAt: new Date(t.ms),
				word: "biodiversity",
				translation: "đa dạng sinh học",
			};
		});
		// Stale student: 1 log 40 days ago (outside 30d window -> activity30Days all 0, lastActivityAt non-null!)
		const staleTime = shiftVN(-40, "14:00:00");
		// Removed student (unassigned): 4 consecutive days ending yesterday (streak === 4)
		const removedLogs = [-4, -3, -2, -1].map((delta) => ({
			id: crypto.randomUUID(),
			studentId: "st-ov-removed",
			cardId: "card-unassigned-1",
			deckId: "deck-deleted-old",
			sessionKind: "review" as const,
			grade: "good" as const,
			durationMs: 800,
			reviewedAt: new Date(shiftVN(delta, "15:00:00").ms),
			word: "resilient",
			translation: "kiên cường",
		}));
		await libsql.insert(schema.vocabReviewLog).values([
			...activeLogs,
			{
				id: crypto.randomUUID(),
				studentId: "st-ov-stale",
				cardId: "card-ov-stale",
				deckId: "deck-ov-class",
				sessionKind: "learn",
				grade: "good",
				durationMs: 1200,
				reviewedAt: new Date(staleTime.ms),
				word: "emission",
				translation: "khí thải",
			},
			...removedLogs,
		]);

		// 1) Query validation 400 & 404 isolation
		expect(
			(
				await app.request("/api/kernel/vocab/progress/overview", {
					headers: { "x-test-user": "teacher" },
				})
			).status,
		).toBe(400);
		expect(
			(
				await app.request(
					"/api/kernel/vocab/progress/overview?classId=class-ov-1&scope=unassigned",
					{ headers: { "x-test-user": "teacher" } },
				)
			).status,
		).toBe(400);
		expect(
			(
				await app.request(
					"/api/kernel/vocab/progress/overview?classId=class-ov-foreign",
					{ headers: { "x-test-user": "teacher" } },
				)
			).status,
		).toBe(404);
		expect(
			(
				await app.request(
					"/api/kernel/vocab/progress/overview?studentId=demo-student:ov-1",
					{ headers: { "x-test-user": "teacher" } },
				)
			).status,
		).toBe(404);

		// 2) Class overview
		const classRes = await app.request(
			"/api/kernel/vocab/progress/overview?classId=class-ov-1",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(classRes.status).toBe(200);
		const classBody = vocabProgressOverviewResponseSchema.parse(
			await classRes.json(),
		);
		expect(classBody.todayISO).toBe(todayVN);
		expect(classBody.scope).toBe("class");
		expect(classBody.classId).toBe("class-ov-1");
		expect(classBody.students.map((s) => s.studentId)).toEqual([
			"st-ov-active",
			"st-ov-stale",
		]);

		const activeSt = classBody.students[0];
		expect(activeSt?.streak).toBe(33);
		expect(activeSt?.activity30Days).toHaveLength(30);
		const todayBucket = activeSt?.activity30Days.find(
			(d) => d.dateISO === todayVN,
		);
		expect(todayBucket).toEqual({
			dateISO: todayVN,
			sessions: 1,
			correct: 1,
		});
		// Revoked deck must NOT appear; class deck deduped to source='class'
		expect(activeSt?.decks.map((d) => d.deckId)).toEqual([
			"deck-ov-class",
			"libdeck-ov-1",
		]);
		expect(activeSt?.decks[0]).toMatchObject({
			deckId: "deck-ov-class",
			source: "class",
			className: "IELTS Overview 6.5",
			total: 2,
			byLevel: [0, 0, 0, 1, 0],
			dueToday: 1,
			stateNew: 1,
			stateReview: 1,
		});
		expect(activeSt?.decks[1]).toMatchObject({
			deckId: "libdeck-ov-1",
			source: "library",
			className: "3000 Từ IELTS",
			total: 2,
			byLevel: [0, 1, 0, 0, 0],
			dueToday: 0,
			stateNew: 1,
			stateReview: 1,
		});

		const staleSt = classBody.students[1];
		expect(staleSt?.streak).toBe(0);
		expect(staleSt?.lastActivityAt).toBe(new Date(staleTime.ms).toISOString());
		expect(
			staleSt?.activity30Days.every((d) => d.sessions === 0 && d.correct === 0),
		).toBe(true);

		// 3) Unassigned scope (includes invited + removed + no-enrollment, excludes active enrolled & demo-student)
		const unassignedRes = await app.request(
			"/api/kernel/vocab/progress/overview?scope=unassigned",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(unassignedRes.status).toBe(200);
		const unassignedBody = vocabProgressOverviewResponseSchema.parse(
			await unassignedRes.json(),
		);
		expect(unassignedBody.scope).toBe("unassigned");
		expect(unassignedBody.classId).toBeNull();
		const unassignedIds = unassignedBody.students.map((s) => s.studentId);
		expect(unassignedIds).toContain("st-ov-invited");
		expect(unassignedIds).toContain("st-ov-removed");
		expect(unassignedIds).not.toContain("st-ov-active");
		expect(unassignedIds).not.toContain("st-ov-stale");
		expect(unassignedIds).not.toContain("demo-student:ov-1");
		const removedSt = unassignedBody.students.find(
			(s) => s.studentId === "st-ov-removed",
		);
		expect(removedSt?.streak).toBe(4);
		expect(removedSt?.lastActivityAt).not.toBeNull();

		// 4) Single student scope
		const singleRes = await app.request(
			"/api/kernel/vocab/progress/overview?studentId=st-ov-active",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(singleRes.status).toBe(200);
		const singleBody = vocabProgressOverviewResponseSchema.parse(
			await singleRes.json(),
		);
		expect(singleBody.scope).toBe("student");
		expect(singleBody.students).toHaveLength(1);
		expect(singleBody.students[0]?.studentId).toBe("st-ov-active");

		// 5) D1 chunking test: 45 active students in one class (> 40 chunk size)
		const chunkStudents = Array.from({ length: 45 }, (_, i) => ({
			id: `st-chunk-${String(i + 1).padStart(2, "0")}`,
			orgId: "org-t1",
			name: `Chunk Student ${String(i + 1).padStart(2, "0")}`,
			phone: "",
			email: "",
			createdAt: new Date(now + i),
		}));
		const chunkEnrollments = chunkStudents.map((st, i) => ({
			id: `enr-chunk-${i + 1}`,
			orgId: "org-t1",
			classId: "class-ov-chunk",
			studentId: st.id,
			status: "active" as const,
		}));
		await libsql.insert(schema.student).values(chunkStudents);
		await libsql.insert(schema.enrollment).values(chunkEnrollments);

		const chunkRes = await app.request(
			"/api/kernel/vocab/progress/overview?classId=class-ov-chunk",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(chunkRes.status).toBe(200);
		const chunkBody = vocabProgressOverviewResponseSchema.parse(
			await chunkRes.json(),
		);
		expect(chunkBody.students).toHaveLength(45);
	});

	test("GET /api/kernel/vocab/progress/overview preserves boundary streaks (>29d yesterday-anchored, >90d, gap at -28, VN midnight), old >30d deck/deleted-deck lastActivityAt across all 3 scopes, future logs, and >40 boundary chunking", async () => {
		const now = Date.now();
		const vnFmt = new Intl.DateTimeFormat("en-CA", {
			timeZone: "Asia/Ho_Chi_Minh",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		});
		const todayVN = vnFmt.format(new Date(now));
		const shiftVN = (deltaDays: number, hhmm = "10:00:00.000") => {
			const baseMs =
				Date.parse(`${todayVN}T00:00:00Z`) + deltaDays * 86_400_000;
			const dayISO = new Date(baseMs).toISOString().slice(0, 10);
			return {
				dayISO,
				ms: Date.parse(`${dayISO}T${hhmm}+07:00`),
			};
		};
		const makeLogs = (
			studentId: string,
			deckId: string,
			deltas: number[],
			hhmm = "12:00:00.000",
		) =>
			deltas.map((delta) => ({
				id: crypto.randomUUID(),
				studentId,
				cardId: `card-${studentId}`,
				deckId,
				sessionKind: "review" as const,
				grade: "good" as const,
				durationMs: 700,
				reviewedAt: new Date(shiftVN(delta, hhmm).ms),
				word: "ubiquitous",
				translation: "phổ biến",
			}));

		await libsql.insert(schema.classTable).values([
			{
				id: "class-ov-edge",
				orgId: "org-t1",
				name: "IELTS Edge Cases",
				level: "IELTS",
				mode: "Online",
				schedule: "T4",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
			{
				id: "class-ov-bchunk",
				orgId: "org-t1",
				name: "IELTS Boundary Chunk 45",
				level: "IELTS",
				mode: "Online",
				schedule: "T5",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
		]);

		const edgeStudents = [
			"st-edge-yest35",
			"st-edge-long95",
			"st-edge-exact30",
			"st-edge-gap28",
			"st-edge-midnight-in",
			"st-edge-midnight-out",
			"st-edge-old120",
			"st-edge-deleted-only",
			"st-edge-future",
			"st-edge-unassigned-del",
		];
		await libsql.insert(schema.student).values(
			edgeStudents.map((id, i) => ({
				id,
				orgId: "org-t1",
				name: `Edge Student ${i}`,
				phone: "",
				email: "",
				createdAt: new Date(now + 1000 + i),
			})),
		);
		await libsql.insert(schema.enrollment).values([
			...edgeStudents
				.filter((id) => id !== "st-edge-unassigned-del")
				.map((id, i) => ({
					id: `enr-edge-${i}`,
					orgId: "org-t1",
					classId: "class-ov-edge",
					studentId: id,
					status: "active" as const,
				})),
			{
				id: "enr-edge-unassigned-removed",
				orgId: "org-t1",
				classId: "class-ov-edge",
				studentId: "st-edge-unassigned-del",
				status: "removed" as const,
			},
		]);

		await libsql.insert(schema.vocabDeck).values([
			{
				id: "deck-edge-class",
				orgId: "org-t1",
				classId: "class-ov-edge",
				title: "Edge Class Deck",
				lang: "en",
			},
			{
				id: "deck-edge-sug",
				orgId: "org-t1",
				classId: null,
				title: "Edge Suggested Deck",
				lang: "en",
			},
			{
				id: "deck-edge-revoked",
				orgId: "org-t1",
				classId: null,
				title: "Edge Revoked Deck",
				lang: "en",
			},
		]);
		await libsql.insert(schema.vocabWord).values([
			{
				id: "w-edge-c1",
				deckId: "deck-edge-class",
				word: "coherent",
				translation: "mạch lạc",
				sortOrder: 0,
			},
			{
				id: "w-edge-s1",
				deckId: "deck-edge-sug",
				word: "eloquent",
				translation: "hùng biện",
				sortOrder: 0,
			},
			{
				id: "w-edge-r1",
				deckId: "deck-edge-revoked",
				word: "archaic",
				translation: "cổ xưa",
				sortOrder: 0,
			},
		]);
		await libsql.insert(schema.vocabSuggestion).values([
			{
				id: "sug-edge-old120",
				orgId: "org-t1",
				teacherId: "teacher-1",
				studentId: "st-edge-old120",
				deckId: "deck-edge-sug",
				status: "accepted",
			},
			{
				id: "sug-edge-revoked",
				orgId: "org-t1",
				teacherId: "teacher-1",
				studentId: "st-edge-deleted-only",
				deckId: "deck-edge-revoked",
				status: "dismissed",
			},
		]);
		await libsql.insert(schema.vocabCard).values([
			{
				id: "card-edge-lib-old120",
				studentId: "st-edge-old120",
				wordId: "libword-ov-1",
				level: 2,
				isWarning: false,
				state: "review",
				intervalDays: 3,
				dueAt: now + 86_400_000,
				lapses: 0,
			},
			{
				id: "card-edge-revoked-del",
				studentId: "st-edge-deleted-only",
				wordId: "w-edge-r1",
				level: 3,
				isWarning: false,
				state: "review",
				intervalDays: 3,
				dueAt: now - 1000,
				lapses: 0,
			},
		]);

		const range = (from: number, to: number) =>
			Array.from({ length: to - from + 1 }, (_, i) => from + i);

		const oldClassTs = shiftVN(-120, "09:15:00.000").ms;
		const oldSugTs = shiftVN(-110, "10:20:00.000").ms;
		const oldLibTs = shiftVN(-95, "11:25:00.000").ms;
		const oldDeletedTs = shiftVN(-150, "08:05:00.000").ms;
		const oldUnassignedTs = shiftVN(-75, "19:30:00.000").ms;

		await libsql.insert(schema.vocabReviewLog).values([
			// Yesterday-anchored 35-day streak (-35..-1, no log today)
			...makeLogs("st-edge-yest35", "deck-edge-class", range(-35, -1)),
			// 95-day streak (-94..0) -> proves NO 90-day cap
			...makeLogs("st-edge-long95", "deck-edge-class", range(-94, 0)),
			// Exact 30d streak (-29..0) with gap at -30 and older logs (-50..-31)
			...makeLogs("st-edge-exact30", "deck-edge-class", [
				...range(-50, -31),
				...range(-29, 0),
			]),
			// Gap at -28 (-40..-29 and -27..0) -> must be 28, NOT 28 + extra
			...makeLogs("st-edge-gap28", "deck-edge-class", [
				...range(-40, -29),
				...range(-27, 0),
			]),
			// VN midnight boundary: -29 at 00:00:00.000+07:00 and -30 at 23:59:59.999+07:00 -> streak 31
			...makeLogs("st-edge-midnight-in", "deck-edge-class", range(-28, 0)),
			...makeLogs(
				"st-edge-midnight-in",
				"deck-edge-class",
				[-29],
				"00:00:00.000",
			),
			...makeLogs(
				"st-edge-midnight-in",
				"deck-edge-class",
				[-30],
				"23:59:59.999",
			),
			// VN midnight boundary out: -29 at 00:00:00.000+07:00 and -31 at 23:59:59.999+07:00 (gap on -30) -> streak 30
			...makeLogs("st-edge-midnight-out", "deck-edge-class", range(-28, 0)),
			...makeLogs(
				"st-edge-midnight-out",
				"deck-edge-class",
				[-29],
				"00:00:00.000",
			),
			...makeLogs(
				"st-edge-midnight-out",
				"deck-edge-class",
				[-31],
				"23:59:59.999",
			),
			// Old >30d logs across all 3 deck sources
			{
				id: crypto.randomUUID(),
				studentId: "st-edge-old120",
				cardId: "c-old-class",
				deckId: "deck-edge-class",
				sessionKind: "review",
				grade: "good",
				durationMs: 500,
				reviewedAt: new Date(oldClassTs),
				word: "coherent",
				translation: "mạch lạc",
			},
			{
				id: crypto.randomUUID(),
				studentId: "st-edge-old120",
				cardId: "c-old-sug",
				deckId: "deck-edge-sug",
				sessionKind: "review",
				grade: "good",
				durationMs: 500,
				reviewedAt: new Date(oldSugTs),
				word: "eloquent",
				translation: "hùng biện",
			},
			{
				id: crypto.randomUUID(),
				studentId: "st-edge-old120",
				cardId: "c-old-lib",
				deckId: "libdeck-ov-1",
				sessionKind: "review",
				grade: "good",
				durationMs: 500,
				reviewedAt: new Date(oldLibTs),
				word: "sustain",
				translation: "duy trì",
			},
			// Deleted/revoked deck only (>30d ago)
			{
				id: crypto.randomUUID(),
				studentId: "st-edge-deleted-only",
				cardId: "c-old-del",
				deckId: "deck-deleted-forever",
				sessionKind: "review",
				grade: "good",
				durationMs: 500,
				reviewedAt: new Date(oldDeletedTs),
				word: "ghost",
				translation: "bóng ma",
			},
			// Unassigned student with deleted-deck log >30d ago
			{
				id: crypto.randomUUID(),
				studentId: "st-edge-unassigned-del",
				cardId: "c-unassigned-del",
				deckId: "deck-deleted-forever",
				sessionKind: "review",
				grade: "good",
				durationMs: 500,
				reviewedAt: new Date(oldUnassignedTs),
				word: "remnant",
				translation: "tàn dư",
			},
			// Future log (+2d) alongside 3-day streak (-2..0)
			...makeLogs("st-edge-future", "deck-edge-class", [-2, -1, 0, 2]),
		]);

		const edgeRes = await app.request(
			"/api/kernel/vocab/progress/overview?classId=class-ov-edge",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(edgeRes.status).toBe(200);
		const edgeBody = vocabProgressOverviewResponseSchema.parse(
			await edgeRes.json(),
		);
		const byId = new Map(edgeBody.students.map((s) => [s.studentId, s]));

		expect(byId.get("st-edge-yest35")?.streak).toBe(35);
		expect(byId.get("st-edge-long95")?.streak).toBe(95);
		expect(byId.get("st-edge-exact30")?.streak).toBe(30);
		expect(byId.get("st-edge-gap28")?.streak).toBe(28);
		expect(byId.get("st-edge-midnight-in")?.streak).toBe(31);
		expect(byId.get("st-edge-midnight-out")?.streak).toBe(30);
		expect(byId.get("st-edge-future")?.streak).toBe(3);

		const old120 = byId.get("st-edge-old120");
		expect(old120?.streak).toBe(0);
		expect(old120?.lastActivityAt).toBe(new Date(oldLibTs).toISOString());
		expect(old120?.activity30Days.every((d) => d.sessions === 0)).toBe(true);
		const old120Decks = new Map(old120?.decks.map((d) => [d.deckId, d]));
		expect(old120Decks.get("deck-edge-class")?.lastActivityAt).toBe(
			new Date(oldClassTs).toISOString(),
		);
		expect(old120Decks.get("deck-edge-sug")?.lastActivityAt).toBe(
			new Date(oldSugTs).toISOString(),
		);
		expect(old120Decks.get("libdeck-ov-1")?.lastActivityAt).toBe(
			new Date(oldLibTs).toISOString(),
		);

		const delOnly = byId.get("st-edge-deleted-only");
		expect(delOnly?.lastActivityAt).toBe(new Date(oldDeletedTs).toISOString());
		expect(delOnly?.decks.map((d) => d.deckId)).toEqual(["deck-edge-class"]);
		expect(delOnly?.decks[0]?.lastActivityAt).toBeNull();

		// Student scope check for old deleted-deck log (guards single-table Drizzle qualifier)
		const singleDelRes = await app.request(
			"/api/kernel/vocab/progress/overview?studentId=st-edge-deleted-only",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(singleDelRes.status).toBe(200);
		const singleDelBody = vocabProgressOverviewResponseSchema.parse(
			await singleDelRes.json(),
		);
		expect(singleDelBody.students[0]?.lastActivityAt).toBe(
			new Date(oldDeletedTs).toISOString(),
		);

		// Unassigned scope check for old deleted-deck log (guards single-table Drizzle qualifier)
		const unassignedEdgeRes = await app.request(
			"/api/kernel/vocab/progress/overview?scope=unassigned",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(unassignedEdgeRes.status).toBe(200);
		const unassignedEdgeBody = vocabProgressOverviewResponseSchema.parse(
			await unassignedEdgeRes.json(),
		);
		const unassignedEdgeSt = unassignedEdgeBody.students.find(
			(s) => s.studentId === "st-edge-unassigned-del",
		);
		expect(unassignedEdgeSt?.lastActivityAt).toBe(
			new Date(oldUnassignedTs).toISOString(),
		);

		// >40 boundary-hitting students (45 students each with 32-day streak -> json_each chunking)
		const bStudents = Array.from({ length: 45 }, (_, i) => ({
			id: `st-bchunk-${String(i + 1).padStart(2, "0")}`,
			orgId: "org-t1",
			name: `Boundary Chunk ${String(i + 1).padStart(2, "0")}`,
			phone: "",
			email: "",
			createdAt: new Date(now + 2000 + i),
		}));
		await libsql.insert(schema.student).values(bStudents);
		await libsql.insert(schema.enrollment).values(
			bStudents.map((st, i) => ({
				id: `enr-bchunk-${i + 1}`,
				orgId: "org-t1",
				classId: "class-ov-bchunk",
				studentId: st.id,
				status: "active" as const,
			})),
		);
		const bLogs = bStudents.flatMap((st) =>
			makeLogs(st.id, "deck-edge-class", range(-31, 0)),
		);
		for (let i = 0; i < bLogs.length; i += 200) {
			await libsql
				.insert(schema.vocabReviewLog)
				.values(bLogs.slice(i, i + 200));
		}

		const bChunkRes = await app.request(
			"/api/kernel/vocab/progress/overview?classId=class-ov-bchunk",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(bChunkRes.status).toBe(200);
		const bChunkBody = vocabProgressOverviewResponseSchema.parse(
			await bChunkRes.json(),
		);
		expect(bChunkBody.students).toHaveLength(45);
		expect(bChunkBody.students.every((s) => s.streak === 32)).toBe(true);
	});

	test("GET /api/kernel/vocab/progress/overview executes zero full-history scans or unbounded GROUP BY queries on vocab_review_log", async () => {
		const rawClient = createClient({ url: "file::memory:" });
		const captured: Array<{ sql: string; args: unknown[] }> = [];
		let capturing = false;
		const origExecute = rawClient.execute.bind(rawClient);
		rawClient.execute = (async (
			stmt: Parameters<typeof rawClient.execute>[0],
		) => {
			if (capturing && stmt && typeof stmt === "object") {
				const q = stmt as { sql?: string; args?: unknown[] };
				if (
					typeof q.sql === "string" &&
					/^\s*(SELECT|WITH)\b/i.test(q.sql) &&
					!/^\s*EXPLAIN\b/i.test(q.sql) &&
					q.sql.includes("vocab_review_log")
				) {
					captured.push({ sql: q.sql, args: q.args ?? [] });
				}
			}
			return origExecute(stmt);
		}) as typeof rawClient.execute;

		try {
			const isolatedDb = drizzle(rawClient, { schema });
			await migrate(isolatedDb, { migrationsFolder: MIGRATIONS_DIR });
			const isolatedApp = buildApp({
				getDb: () => isolatedDb as unknown as Db,
				corsOrigin: TEACHER_ORIGIN,
				getSessionUser: async () => ({
					...teacherUser,
					userId: "teacher-qpg",
					email: "qpg@test.local",
				}),
				authHandler: () => new Response("auth stub", { status: 404 }),
			});

			await isolatedDb.insert(schema.user).values({
				id: "teacher-qpg",
				name: "Ms. QPG",
				email: "qpg@test.local",
				emailVerified: true,
				role: "teacher",
			});
			await isolatedDb
				.insert(schema.organization)
				.values({ id: "org-qpg", name: "Org QPG" });
			await isolatedDb.insert(schema.membership).values({
				id: "mem-qpg",
				orgId: "org-qpg",
				userId: "teacher-qpg",
				role: "teacher",
			});
			await isolatedDb.insert(schema.classTable).values({
				id: "class-qpg",
				orgId: "org-qpg",
				name: "Class QPG",
				level: "IELTS",
				mode: "Online",
				schedule: "T2",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			});
			await isolatedDb.insert(schema.student).values([
				{ id: "st-qpg-1", orgId: "org-qpg", name: "S1", phone: "", email: "" },
				{ id: "st-qpg-2", orgId: "org-qpg", name: "S2", phone: "", email: "" },
			]);
			await isolatedDb.insert(schema.enrollment).values([
				{
					id: "enr-qpg-1",
					orgId: "org-qpg",
					classId: "class-qpg",
					studentId: "st-qpg-1",
					status: "active",
				},
				{
					id: "enr-qpg-2",
					orgId: "org-qpg",
					classId: "class-qpg",
					studentId: "st-qpg-2",
					status: "active",
				},
			]);
			await isolatedDb.insert(schema.vocabDeck).values([
				{
					id: "deck-qpg-class",
					orgId: "org-qpg",
					classId: "class-qpg",
					title: "QPG Class Deck",
					lang: "en",
				},
				{
					id: "deck-qpg-sug",
					orgId: "org-qpg",
					classId: null,
					title: "QPG Sug Deck",
					lang: "en",
				},
			]);
			await isolatedDb.insert(schema.vocabSuggestion).values({
				id: "sug-qpg-1",
				orgId: "org-qpg",
				teacherId: "teacher-qpg",
				studentId: "st-qpg-1",
				deckId: "deck-qpg-sug",
				status: "accepted",
			});

			const todayVN = new Intl.DateTimeFormat("en-CA", {
				timeZone: "Asia/Ho_Chi_Minh",
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
			}).format(new Date());
			const todayStartMs = Date.parse(`${todayVN}T00:00:00+07:00`);
			await isolatedDb.insert(schema.vocabReviewLog).values([
				...Array.from({ length: 40 }, (_, i) => ({
					id: `log-qpg-1-${i}`,
					studentId: "st-qpg-1",
					cardId: "c1",
					deckId: "deck-qpg-class",
					sessionKind: "review" as const,
					grade: "good" as const,
					durationMs: 500,
					reviewedAt: new Date(todayStartMs - i * 86_400_000 + 3600_000),
					word: "w",
					translation: "t",
				})),
				{
					id: "log-qpg-2-old",
					studentId: "st-qpg-2",
					cardId: "c2",
					deckId: "deck-qpg-class",
					sessionKind: "review",
					grade: "good",
					durationMs: 500,
					reviewedAt: new Date(todayStartMs - 60 * 86_400_000),
					word: "w2",
					translation: "t2",
				},
			]);

			capturing = true;
			const res = await isolatedApp.request(
				"/api/kernel/vocab/progress/overview?classId=class-qpg",
			);
			capturing = false;
			expect(res.status).toBe(200);
			expect(captured.length).toBeGreaterThan(0);

			for (const q of captured) {
				// Iteratively collapse inner parenthesized subqueries/CTEs so outer GROUP BY
				// (e.g. libraryDecks or WITH RECURSIVE walk) does not false-positive.
				let outerSql = q.sql;
				for (let pass = 0; pass < 4; pass += 1) {
					outerSql = outerSql.replace(/\([^()]*\)/g, "_");
				}
				const isDirectVocabGroupBy =
					/\bFROM\s+"?vocab_review_log"?[\s\S]*\bGROUP\s+BY\b/i.test(outerSql);
				if (isDirectVocabGroupBy) {
					expect(q.sql).toMatch(/reviewed_at"?\s*>=/i);
				}

				const eqp = await rawClient.execute({
					sql: `EXPLAIN QUERY PLAN ${q.sql}`,
					args: q.args as Parameters<typeof rawClient.execute>[0] extends {
						args?: infer A;
					}
						? A
						: never,
				});
				const details = eqp.rows.map((r) => String(r.detail ?? ""));
				expect(
					details.some((d) =>
						/\bSCAN\s+(?:r|"vocab_review_log"|vocab_review_log)\b/i.test(d),
					),
				).toBe(false);

				if (!/reviewed_at"?\s*>=/i.test(q.sql)) {
					expect(
						details.some(
							(d) =>
								d.includes(
									"COVERING INDEX vocab_review_log_student_reviewed_idx",
								) ||
								d.includes(
									"COVERING INDEX vocab_review_log_student_deck_reviewed_idx",
								),
						),
					).toBe(true);
				}
			}

			// Verify single-table student & unassigned queries also avoid SCAN vocab_review_log
			for (const path of [
				"/api/kernel/vocab/progress/overview?studentId=st-qpg-1",
				"/api/kernel/vocab/progress/overview?scope=unassigned",
			]) {
				captured.length = 0;
				capturing = true;
				const scopeRes = await isolatedApp.request(path);
				capturing = false;
				expect(scopeRes.status).toBe(200);
				expect(captured.length).toBeGreaterThan(0);
				for (const q of captured) {
					const eqp = await rawClient.execute({
						sql: `EXPLAIN QUERY PLAN ${q.sql}`,
						args: q.args as Parameters<typeof rawClient.execute>[0] extends {
							args?: infer A;
						}
							? A
							: never,
					});
					const details = eqp.rows.map((r) => String(r.detail ?? ""));
					expect(
						details.some((d) =>
							/\bSCAN\s+(?:r|"vocab_review_log"|vocab_review_log)\b/i.test(d),
						),
					).toBe(false);
					if (!/reviewed_at"?\s*>=/i.test(q.sql)) {
						expect(
							details.some(
								(d) =>
									d.includes(
										"COVERING INDEX vocab_review_log_student_reviewed_idx",
									) ||
									d.includes(
										"COVERING INDEX vocab_review_log_student_deck_reviewed_idx",
									),
							),
						).toBe(true);
					}
				}
			}
		} finally {
			rawClient.close();
		}
	});

	test("teacher image upload/get/delete, audio delete/proxy, synonyms CRUD/CSV/clone, and R2 ref-count cleanup (#1149)", async () => {
		const pngHeader = new Uint8Array([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
			0x49, 0x48, 0x44, 0x52,
		]);

		// 1) Create deck & word with synonyms (normalized case-insensitively)
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Media & Synonyms Deck",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: deckId } = (await deckRes.json()) as { id: string };

		const upsertRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "resilient",
				translation: "kiên cường",
				synonyms: ["  tough ", "TOUGH", "adaptable"],
				sortOrder: 0,
			}),
		});
		expect(upsertRes.status).toBe(201);
		const { id: wordId } = (await upsertRes.json()) as { id: string };

		// 2) Reject client-supplied imageKey / imageUrl and > 10 synonyms
		expect(
			(
				await app.request("/api/kernel/vocab/words/upsert", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckId,
						word: "bad",
						translation: "xấu",
						imageKey: "vocab-img/org/w/1",
					}),
				})
			).status,
		).toBe(400);

		// 3) Upload image validation: reject SVG, > 5 MB, fake PNG bytes
		expect(
			(
				await app.request(`/api/kernel/vocab/words/${wordId}/image`, {
					method: "PUT",
					headers: {
						"x-test-user": "teacher",
						Origin: TEACHER_ORIGIN,
						"Content-Type": "image/svg+xml",
						"Content-Length": "11",
						"X-File-Name": "icon.svg",
					},
					body: "<svg></svg>",
				})
			).status,
		).toBe(415);

		expect(
			(
				await app.request(`/api/kernel/vocab/words/${wordId}/image`, {
					method: "PUT",
					headers: {
						"x-test-user": "teacher",
						Origin: TEACHER_ORIGIN,
						"Content-Type": "image/png",
						"Content-Length": String(5 * 1024 * 1024 + 1),
						"X-File-Name": "huge.png",
					},
					body: pngHeader,
				})
			).status,
		).toBe(413);

		const htmlFake = new TextEncoder().encode("<html>not png</html>");
		expect(
			(
				await app.request(`/api/kernel/vocab/words/${wordId}/image`, {
					method: "PUT",
					headers: {
						"x-test-user": "teacher",
						Origin: TEACHER_ORIGIN,
						"Content-Type": "image/png",
						"Content-Length": String(htmlFake.byteLength),
						"X-File-Name": "fake.png",
					},
					body: htmlFake,
				})
			).status,
		).toBe(415);

		// 4) Valid PNG upload + GET + IDOR check
		const putImgRes = await app.request(
			`/api/kernel/vocab/words/${wordId}/image`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "image/png",
					"Content-Length": String(pngHeader.byteLength),
					"X-File-Name": encodeURIComponent("resilient.png"),
				},
				body: pngHeader,
			},
		);
		expect(putImgRes.status).toBe(200);
		const { imageKey: sharedImageKey } = (await putImgRes.json()) as {
			imageKey: string;
		};
		expect(sharedImageKey).toContain("vocab-img/");
		expect(mediaStore.objects.has(sharedImageKey)).toBe(true);

		const getImgRes = await app.request(
			`/api/kernel/vocab/words/${wordId}/image`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(getImgRes.status).toBe(200);
		expect(getImgRes.headers.get("Content-Type")).toBe("image/png");
		expect(getImgRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
		expect(new Uint8Array(await getImgRes.arrayBuffer())).toEqual(pngHeader);

		// Cross-org IDOR -> 404 (w-org2-1 belongs to org-t2)
		expect(
			(
				await app.request("/api/kernel/vocab/words/w-org2-1/image", {
					headers: { "x-test-user": "teacher" },
				})
			).status,
		).toBe(404);
		expect(
			(
				await app.request("/api/kernel/vocab/words/w-org2-1/image", {
					method: "DELETE",
					headers: { "x-test-user": "teacher", Origin: TEACHER_ORIGIN },
				})
			).status,
		).toBe(404);

		// 5) Upload audio + clone deck -> clones imageKey, audioKey, synonyms
		const putAudRes = await app.request(
			`/api/kernel/vocab/words/${wordId}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": "16",
					"X-File-Name": "resilient.mp3",
				},
				body: mp3Bytes(16, 1),
			},
		);
		expect(putAudRes.status).toBe(200);
		const { audioKey: sharedAudioKey } = (await putAudRes.json()) as {
			audioKey: string;
		};

		const cloneRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: "class-t1", deckIds: [deckId] }),
		});
		expect(cloneRes.status).toBe(201);
		const { id: clonedDeckId } = (await cloneRes.json()) as { id: string };

		const clonedWordsData = vocabTeacherWordsResponseSchema.parse(
			await (
				await app.request(`/api/kernel/vocab/decks/${clonedDeckId}/words`, {
					headers: { "x-test-user": "teacher" },
				})
			).json(),
		);
		const clonedWord = clonedWordsData.words[0];
		expect(clonedWord).toMatchObject({
			word: "resilient",
			synonyms: ["tough", "adaptable"],
			imageKey: sharedImageKey,
			audioKey: sharedAudioKey,
		});

		// 6) DELETE image & audio on original word -> R2 objects MUST stay while cloned word still references them
		const delSrcImgRes = await app.request(
			`/api/kernel/vocab/words/${wordId}/image`,
			{
				method: "DELETE",
				headers: { "x-test-user": "teacher", Origin: TEACHER_ORIGIN },
			},
		);
		expect(delSrcImgRes.status).toBe(200);
		expect(mediaStore.objects.has(sharedImageKey)).toBe(true);

		const delSrcAudRes = await app.request(
			`/api/kernel/vocab/words/${wordId}/audio`,
			{
				method: "DELETE",
				headers: { "x-test-user": "teacher", Origin: TEACHER_ORIGIN },
			},
		);
		expect(delSrcAudRes.status).toBe(200);
		expect(mediaStore.objects.has(sharedAudioKey)).toBe(true);

		// 7) Delete cloned deck -> unreferenced R2 image & audio objects ARE deleted
		const delClonedDeckRes = await app.request(
			"/api/kernel/vocab/decks/delete",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: clonedDeckId }),
			},
		);
		expect(delClonedDeckRes.status).toBe(200);
		expect(mediaStore.objects.has(sharedImageKey)).toBe(false);
		expect(mediaStore.objects.has(sharedAudioKey)).toBe(false);

		// 8) Teacher GET audioUrl proxy works even for cloned library words
		await libsql
			.update(schema.vocabWord)
			.set({
				audioUrl:
					"https://mochien3.1-api.mochidemy.com/public/audios/question/teacher.mp3",
				imageUrl:
					"https://mochien3.1-api.mochidemy.com/public/images/question/teacher.png",
			})
			.where(eq(schema.vocabWord.id, wordId));

		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementationOnce(
				async () =>
					new Response(mp3Bytes(8, 2), {
						status: 200,
						headers: { "content-type": "audio/mpeg" },
					}),
			)
			.mockImplementationOnce(
				async () =>
					new Response(pngHeader, {
						status: 200,
						headers: { "content-type": "image/png" },
					}),
			);
		try {
			const proxyTeacherAud = await app.request(
				`/api/kernel/vocab/words/${wordId}/audio`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(proxyTeacherAud.status).toBe(200);

			const proxyTeacherImg = await app.request(
				`/api/kernel/vocab/words/${wordId}/image`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(proxyTeacherImg.status).toBe(200);
		} finally {
			fetchSpy.mockRestore();
		}

		// 9) CSV import persists synonyms (testing > 6 words chunk boundary for D1)
		const csvRes = await app.request("/api/kernel/vocab/decks/import-csv", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				decks: [
					{
						title: "CSV Synonyms Deck",
						lang: "en",
						words: Array.from({ length: 8 }, (_, idx) => ({
							word: `csvword${idx + 1}`,
							entryType: "word",
							translation: `nghĩa ${idx + 1}`,
							synonyms: [`syn${idx + 1}a`, `syn${idx + 1}b`],
						})),
					},
				],
			}),
		});
		expect(csvRes.status).toBe(201);
		const { id: csvDeckId } = (await csvRes.json()) as { id: string };
		const csvWords = vocabTeacherWordsResponseSchema.parse(
			await (
				await app.request(`/api/kernel/vocab/decks/${csvDeckId}/words`, {
					headers: { "x-test-user": "teacher" },
				})
			).json(),
		);
		expect(csvWords.words).toHaveLength(8);
		expect(csvWords.words[7]?.synonyms).toEqual(["syn8a", "syn8b"]);

		// Cleanup
		for (const dId of [deckId, csvDeckId]) {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: dId }),
			});
		}
	});

	test("POST /api/kernel/vocab/decks/move-group bulk moves decks, ungroups, dedupes, rejects >50 and empty/oversized payloads, and prevents org/group oracle & TOCTOU", async () => {
		const g1Res = await app.request("/api/kernel/vocab/groups", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ name: "Bulk Move Group A" }),
		});
		expect(g1Res.status).toBe(201);
		const { id: g1Id } = (await g1Res.json()) as { id: string };

		const g2Res = await app.request("/api/kernel/vocab/groups", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ name: "Bulk Move Group B" }),
		});
		expect(g2Res.status).toBe(201);
		const { id: g2Id } = (await g2Res.json()) as { id: string };

		const d1Res = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: null, title: "Move Deck 1" }),
		});
		const { id: d1Id } = (await d1Res.json()) as { id: string };

		const d2Res = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				groupId: g1Id,
				title: "Move Deck 2",
			}),
		});
		const { id: d2Id } = (await d2Res.json()) as { id: string };

		await libsql
			.insert(schema.organization)
			.values({ id: "org-foreign-move", name: "Foreign Move Org" })
			.onConflictDoNothing();
		await libsql.insert(schema.vocabGroup).values({
			id: "grp-foreign-move",
			orgId: "org-foreign-move",
			name: "Foreign Move Group",
			normalizedName: "foreign move group",
		});
		await libsql.insert(schema.vocabDeck).values({
			id: "deck-foreign-move",
			orgId: "org-foreign-move",
			classId: null,
			title: "Foreign Deck",
			lang: "en",
		});

		try {
			// 1) Validation errors: empty deckIds, >50 deckIds -> 400
			const emptyRes = await app.request("/api/kernel/vocab/decks/move-group", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckIds: [], groupId: g1Id }),
			});
			expect(emptyRes.status).toBe(400);

			const overCapRes = await app.request(
				"/api/kernel/vocab/decks/move-group",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckIds: Array.from({ length: 51 }, (_, i) => `deck-${i}`),
						groupId: g1Id,
					}),
				},
			);
			expect(overCapRes.status).toBe(400);

			// 2) Anti-oracle: foreign deck + nonexistent group -> 404 DECK_NOT_FOUND (never probes groupId first)
			const foreignDeckOracleRes = await app.request(
				"/api/kernel/vocab/decks/move-group",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckIds: [d1Id, "deck-foreign-move"],
						groupId: "grp-nonexistent",
					}),
				},
			);
			expect(foreignDeckOracleRes.status).toBe(404);
			expect(await foreignDeckOracleRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
			});

			// 3) Cross-org group IDOR on own decks -> 404 GROUP_NOT_FOUND, decks untouched
			const foreignGroupRes = await app.request(
				"/api/kernel/vocab/decks/move-group",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckIds: [d1Id, d2Id],
						groupId: "grp-foreign-move",
					}),
				},
			);
			expect(foreignGroupRes.status).toBe(404);
			expect(await foreignGroupRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
			});

			// 4) Happy path with duplicate deckIds -> dedupes and moves both to g2Id
			const moveRes = await app.request("/api/kernel/vocab/decks/move-group", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckIds: [d1Id, d2Id, d1Id],
					groupId: g2Id,
				}),
			});
			expect(moveRes.status).toBe(200);
			const moveBody = vocabDeckBulkGroupResponseSchema.parse(
				await moveRes.json(),
			);
			expect(moveBody).toEqual({
				updated: 2,
				groupId: g2Id,
				patch: {
					kind: "vocab-decks-group-moved",
					deckIds: expect.arrayContaining([d1Id, d2Id]),
					groupId: g2Id,
				},
			});
			expect(moveBody.patch?.deckIds).toHaveLength(2);

			// Verify snapshot reflects updated groupId
			const snapRes = await app.request("/api/kernel", {
				headers: { "x-test-user": "teacher" },
			});
			expect(snapRes.status).toBe(200);
			const snap = (await snapRes.json()) as KernelSnapshot;
			expect(snap.vocabDecks.find((d) => d.id === d1Id)?.groupId).toBe(g2Id);
			expect(snap.vocabDecks.find((d) => d.id === d2Id)?.groupId).toBe(g2Id);

			// 5) Move back to ungrouped (groupId: null)
			const ungroupRes = await app.request(
				"/api/kernel/vocab/decks/move-group",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckIds: [d1Id, d2Id],
						groupId: null,
					}),
				},
			);
			expect(ungroupRes.status).toBe(200);
			expect(
				vocabDeckBulkGroupResponseSchema.parse(await ungroupRes.json()),
			).toEqual({
				updated: 2,
				groupId: null,
				patch: {
					kind: "vocab-decks-group-moved",
					deckIds: expect.arrayContaining([d1Id, d2Id]),
					groupId: null,
				},
			});

			const [d1Row] = await libsql
				.select({ groupId: schema.vocabDeck.groupId })
				.from(schema.vocabDeck)
				.where(eq(schema.vocabDeck.id, d1Id));
			const [d2Row] = await libsql
				.select({ groupId: schema.vocabDeck.groupId })
				.from(schema.vocabDeck)
				.where(eq(schema.vocabDeck.id, d2Id));
			expect(d1Row?.groupId).toBeNull();
			expect(d2Row?.groupId).toBeNull();
		} finally {
			for (const dId of [d1Id, d2Id]) {
				await app.request("/api/kernel/vocab/decks/delete", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ deckId: dId }),
				});
			}
			for (const gId of [g1Id, g2Id]) {
				await app.request("/api/kernel/vocab/groups/delete", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ groupId: gId }),
				});
			}
			await libsql
				.delete(schema.vocabDeck)
				.where(eq(schema.vocabDeck.id, "deck-foreign-move"));
			await libsql
				.delete(schema.vocabGroup)
				.where(eq(schema.vocabGroup.id, "grp-foreign-move"));
		}
	});

	test("POST /api/kernel/vocab/words/:wordId/image/generate creates R2 image, enforces org guard, force overwrite, ref-counted R2 cleanup, and maps GLM errors (#1171)", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Custom AI Image Deck",
				topic: "Environment",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: deckId } = (await deckRes.json()) as { id: string };

		let clonedDeckId = "";
		try {
			const createWordRes = await app.request(
				"/api/kernel/vocab/words/upsert",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckId,
						word: "sustainable",
						entryType: "word",
						pos: "adj.",
						translation: "bền vững",
						example: "We need sustainable energy.",
						sortOrder: 0,
					}),
				},
			);
			expect(createWordRes.status).toBe(201);
			const { id: wordId } = (await createWordRes.json()) as { id: string };

			// 1) Generator disabled -> 503 VOCAB_IMAGE_GEN_DISABLED
			activeImageGenerator = undefined;
			const disabledRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(disabledRes.status).toBe(503);
			expect((await disabledRes.json()) as { code: string }).toMatchObject({
				code: VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED,
			});

			// 2) Cross-org IDOR -> 404 (w-org2-1 belongs to org-t2)
			const fakeGen = createFakeVocabImageGenerator();
			activeImageGenerator = fakeGen;
			const idorRes = await app.request(
				"/api/kernel/vocab/words/w-org2-1/image/generate",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(idorRes.status).toBe(404);
			expect(fakeGen.calls).toHaveLength(0);

			// 3) Happy path -> generates PNG, stores in R2, sets imageKey, returns 200
			const genRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(genRes.status).toBe(200);
			const { id: returnedId, imageKey: key1 } = (await genRes.json()) as {
				id: string;
				imageKey: string;
			};
			expect(returnedId).toBe(wordId);
			expect(key1).toMatch(new RegExp(`^vocab-img/org-t1/${wordId}/`));
			expect(mediaStore.objects.has(key1)).toBe(true);
			expect(fakeGen.calls[0]).toMatchObject({
				word: "sustainable",
				entryType: "word",
				pos: "adj.",
				translation: "bền vững",
				topic: "Environment",
			});

			// Teacher GET /image serves the generated PNG
			const getImgRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(getImgRes.status).toBe(200);
			expect(getImgRes.headers.get("Content-Type")).toBe("image/png");

			// 4) Calling again with force=false -> 409 VOCAB_IMAGE_ALREADY_EXISTS (no GLM call)
			const dupRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: false }),
				},
			);
			expect(dupRes.status).toBe(409);
			expect((await dupRes.json()) as { code: string }).toMatchObject({
				code: VOCAB_ERROR_CODES.IMAGE_ALREADY_EXISTS,
			});
			expect(fakeGen.calls).toHaveLength(1);

			// 5) Clone deck so key1 is referenced by cloned word, then regenerate with force=true -> key1 MUST stay
			const cloneRes = await app.request("/api/kernel/vocab/decks/clone", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ classId: "class-t1", deckIds: [deckId] }),
			});
			expect(cloneRes.status).toBe(201);
			clonedDeckId = ((await cloneRes.json()) as { id: string }).id;

			const regenRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: true }),
				},
			);
			expect(regenRes.status).toBe(200);
			const { imageKey: key2 } = (await regenRes.json()) as {
				imageKey: string;
			};
			expect(key2).not.toBe(key1);
			expect(mediaStore.objects.has(key1)).toBe(true);
			expect(mediaStore.objects.has(key2)).toBe(true);

			// 6) Delete cloned deck so key1 loses its last ref, then regenerate with force=true -> key2 deleted from R2
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: clonedDeckId }),
			});
			clonedDeckId = "";
			expect(mediaStore.objects.has(key1)).toBe(false);

			const regenAgainRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: true }),
				},
			);
			expect(regenAgainRes.status).toBe(200);
			const { imageKey: key3 } = (await regenAgainRes.json()) as {
				imageKey: string;
			};
			expect(mediaStore.objects.has(key2)).toBe(false);
			expect(mediaStore.objects.has(key3)).toBe(true);

			// 7) Force regeneration on word with legacy imageUrl clears imageUrl=NULL
			await libsql
				.update(schema.vocabWord)
				.set({
					imageKey: null,
					imageUrl:
						"https://mochien3.1-api.mochidemy.com/public/images/question/teacher.png",
				})
				.where(eq(schema.vocabWord.id, wordId));
			const blockedDupUrlRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: false }),
				},
			);
			expect(blockedDupUrlRes.status).toBe(409);

			const overwriteUrlRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: true }),
				},
			);
			expect(overwriteUrlRes.status).toBe(200);
			const [dbWord] = await libsql
				.select({
					imageKey: schema.vocabWord.imageKey,
					imageUrl: schema.vocabWord.imageUrl,
				})
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, wordId));
			expect(dbWord?.imageKey).toContain("vocab-img/org-t1/");
			expect(dbWord?.imageUrl).toBeNull();

			// 8) Upstream error mappings (429, 422, 504, 502) via fake generator markers
			const errorCases: Array<[string, number, string]> = [
				["__glm_rate_limit__", 429, VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED],
				["__glm_blocked__", 422, VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED],
				["__glm_timeout__", 504, VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT],
				["__glm_fail__", 502, VOCAB_ERROR_CODES.IMAGE_GEN_FAILED],
			];
			for (const [markerWord, expectedStatus, expectedCode] of errorCases) {
				const errWordRes = await app.request("/api/kernel/vocab/words/upsert", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckId,
						word: markerWord,
						translation: "test",
						sortOrder: 1,
					}),
				});
				expect(errWordRes.status).toBe(201);
				const { id: errWordId } = (await errWordRes.json()) as { id: string };
				const res = await app.request(
					`/api/kernel/vocab/words/${errWordId}/image/generate`,
					{
						method: "POST",
						headers: teacherHeaders,
						body: JSON.stringify({}),
					},
				);
				expect(res.status).toBe(expectedStatus);
				expect((await res.json()) as { code: string }).toMatchObject({
					code: expectedCode,
				});
			}

			// 9) Invalid magic bytes returned by generator -> 502 IMAGE_GEN_FAILED
			activeImageGenerator = {
				async generate() {
					return {
						bytes: new TextEncoder().encode("<svg>evil</svg>"),
						contentType: "image/png",
						prompt: "x",
					};
				},
			};
			const badMagicWordRes = await app.request(
				"/api/kernel/vocab/words/upsert",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckId,
						word: "badmagic",
						translation: "test",
						sortOrder: 2,
					}),
				},
			);
			const { id: badMagicWordId } = (await badMagicWordRes.json()) as {
				id: string;
			};
			const badMagicRes = await app.request(
				`/api/kernel/vocab/words/${badMagicWordId}/image/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(badMagicRes.status).toBe(502);
			expect((await badMagicRes.json()) as { code: string }).toMatchObject({
				code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			});
		} finally {
			activeImageGenerator = undefined;
			if (clonedDeckId) {
				await app.request("/api/kernel/vocab/decks/delete", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ deckId: clonedDeckId }),
				});
			}
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId }),
			});
		}
	});

	test("POST /decks/clone supports skipDuplicates with canonical provenance dedup, topological 2-hop intra-batch dedup, >45 chunk D1 safety, and backward compat", async () => {
		const classAId = "class-dup-a";
		const classBId = "class-dup-b";
		const classBulkId = "class-dup-bulk";
		await libsql.insert(schema.classTable).values([
			{
				id: classAId,
				orgId: "org-t1",
				name: "Dup Class A",
				level: "IELTS",
				mode: "Online",
				schedule: "T2",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
			{
				id: classBId,
				orgId: "org-t1",
				name: "Dup Class B",
				level: "IELTS",
				mode: "Online",
				schedule: "T4",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
			{
				id: classBulkId,
				orgId: "org-t1",
				name: "Dup Class Bulk",
				level: "IELTS",
				mode: "Online",
				schedule: "T6",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
		]);

		// Seed bank decks B1, B2
		const b1Res = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Bank Deck 1",
				lang: "en",
			}),
		});
		const { id: b1Id } = (await b1Res.json()) as { id: string };
		const b2Res = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Bank Deck 2",
				lang: "en",
			}),
		});
		const { id: b2Id } = (await b2Res.json()) as { id: string };

		await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: b1Id,
				word: "anchor",
				translation: "mỏ neo",
				sortOrder: 0,
			}),
		});

		// Clone B1 -> Class A (creates A1), Clone B1 -> Class B (creates C1)
		const cloneToARes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: classAId, deckIds: [b1Id] }),
		});
		expect(cloneToARes.status).toBe(201);
		const { id: a1Id } = (await cloneToARes.json()) as { id: string };

		const cloneToBRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: classBId, deckIds: [b1Id] }),
		});
		expect(cloneToBRes.status).toBe(201);

		// 1) Partial skipDuplicates: [B1, B2] -> Class A (B1 already cloned to Class A, B2 fresh)
		const partialRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: classAId,
				deckIds: [b1Id, b2Id],
				skipDuplicates: true,
			}),
		});
		expect(partialRes.status).toBe(201);
		expect(await partialRes.json()).toMatchObject({
			updated: 1,
			skipped: 1,
			duplicates: [b1Id],
		});

		// 2) All-duplicate skipDuplicates: [B1, B2] -> Class A -> 200
		const allDupRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: classAId,
				deckIds: [b1Id, b2Id],
				skipDuplicates: true,
			}),
		});
		expect(allDupRes.status).toBe(200);
		const allDupBody = (await allDupRes.json()) as {
			id: string;
			updated: number;
			skipped: number;
			duplicates: string[];
		};
		expect(allDupBody).toMatchObject({
			id: "",
			updated: 0,
			skipped: 2,
		});
		expect([...allDupBody.duplicates].sort()).toEqual([b1Id, b2Id].sort());

		// 3) Self-target skip: cloning A1 -> Class A -> 200 skipped
		const selfRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: classAId,
				deckIds: [a1Id],
				skipDuplicates: true,
			}),
		});
		expect(selfRes.status).toBe(200);
		expect(await selfRes.json()).toEqual({
			id: "",
			updated: 0,
			skipped: 1,
			duplicates: [a1Id],
		});

		// 4) Transitive sibling dedup: A1 (from B1) -> Class B (already has C1 from B1) -> 200 skipped
		const siblingRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: classBId,
				deckIds: [a1Id],
				skipDuplicates: true,
			}),
		});
		expect(siblingRes.status).toBe(200);
		expect(await siblingRes.json()).toEqual({
			id: "",
			updated: 0,
			skipped: 1,
			duplicates: [a1Id],
		});

		// 5) Reverse clone to Hub: A1 -> null (Hub already has B1 = A1.sourceDeckId) -> 200 skipped
		const reverseRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				deckIds: [a1Id],
				skipDuplicates: true,
			}),
		});
		expect(reverseRes.status).toBe(200);
		expect(await reverseRes.json()).toEqual({
			id: "",
			updated: 0,
			skipped: 1,
			duplicates: [a1Id],
		});

		// 6) Library-origin cross-path: L1 -> Class A AND L1 -> Bank -> clone Bank deck -> Class A -> skipped
		const libCourseId = "libcourse-dup-1";
		const libDeckId = "libdeck-dup-1";
		await libsql.insert(schema.vocabLibraryCourse).values({
			id: libCourseId,
			name: "Dup Library Course",
			description: "Test",
			target: "IELTS",
			sortOrder: 99,
		});
		await libsql.insert(schema.vocabLibraryDeck).values({
			id: libDeckId,
			courseId: libCourseId,
			title: "Library Cross Deck",
			imageUrl: null,
			sortOrder: 1,
		});
		const libToClassARes = await app.request(
			"/api/kernel/vocab-library/clone",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ classId: classAId, deckIds: [libDeckId] }),
			},
		);
		expect(libToClassARes.status).toBe(201);
		const libToHubRes = await app.request("/api/kernel/vocab-library/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: null, deckIds: [libDeckId] }),
		});
		expect(libToHubRes.status).toBe(201);
		const { id: hubFromLibId } = (await libToHubRes.json()) as { id: string };

		const crossLibRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: classAId,
				deckIds: [hubFromLibId],
				skipDuplicates: true,
			}),
		});
		expect(crossLibRes.status).toBe(200);
		expect(await crossLibRes.json()).toEqual({
			id: "",
			updated: 0,
			skipped: 1,
			duplicates: [hubFromLibId],
		});

		// 7) Intra-batch topological 2-hop dedup: B1 -> A1 -> G1, send [G1, A1, B1] -> Class Bulk
		//    Must clone ONLY B1 and skip A1 + G1 regardless of input array order
		const cloneA1ToBulkPrep = await app.request(
			"/api/kernel/vocab/decks/clone",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ classId: classBId, deckIds: [a1Id] }),
			},
		);
		const { id: g1Id } = (await cloneA1ToBulkPrep.json()) as { id: string };

		const intraBatchRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: classBulkId,
				deckIds: [g1Id, a1Id, b1Id],
				skipDuplicates: true,
			}),
		});
		expect(intraBatchRes.status).toBe(201);
		const intraBody = (await intraBatchRes.json()) as {
			id: string;
			updated: number;
			skipped: number;
			duplicates: string[];
		};
		expect(intraBody.updated).toBe(1);
		expect(intraBody.skipped).toBe(2);
		expect(intraBody.duplicates.sort()).toEqual([a1Id, g1Id].sort());
		const [clonedRoot] = await libsql
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.id, intraBody.id));
		expect(clonedRoot?.sourceDeckId).toBe(b1Id);

		// 8) 50-deck clone with skipDuplicates: true (> 45 query chunk D1 safety)
		const bulk50ClassId = "class-dup-50";
		await libsql.insert(schema.classTable).values({
			id: bulk50ClassId,
			orgId: "org-t1",
			name: "Dup Class 50",
			level: "IELTS",
			mode: "Online",
			schedule: "CN",
			sessionsDone: 0,
			sessionsTotal: 10,
			status: "active",
		});
		const bulk50DeckIds: string[] = [];
		const baseBulkTime = Date.now();
		await libsql.insert(schema.vocabDeck).values(
			Array.from({ length: 50 }, (_, i) => {
				const id = `bulk50-src-${String(i).padStart(2, "0")}`;
				bulk50DeckIds.push(id);
				return {
					id,
					orgId: "org-t1",
					classId: null,
					title: `Bulk 50 Deck ${i}`,
					lang: "en",
					createdAt: new Date(baseBulkTime + i),
					updatedAt: new Date(baseBulkTime + i),
				};
			}),
		);
		// Pre-clone the first 2 so skipDuplicates skips 2 and clones 48 across >45 chunks
		const preBulkRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: bulk50ClassId,
				deckIds: bulk50DeckIds.slice(0, 2),
			}),
		});
		expect(preBulkRes.status).toBe(201);

		const fullBulkRes = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: bulk50ClassId,
				deckIds: bulk50DeckIds,
				skipDuplicates: true,
			}),
		});
		expect(fullBulkRes.status).toBe(201);
		const fullBulkBody = (await fullBulkRes.json()) as {
			updated: number;
			skipped: number;
			duplicates: string[];
		};
		expect(fullBulkBody.updated).toBe(48);
		expect(fullBulkBody.skipped).toBe(2);
		expect(fullBulkBody.duplicates.sort()).toEqual(
			bulk50DeckIds.slice(0, 2).sort(),
		);

		// 9) Backward compat: omitting skipDuplicates still allows re-clone with 201 and reports duplicates
		const compatRecloneRes = await app.request(
			"/api/kernel/vocab/decks/clone",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					classId: classAId,
					deckIds: [b1Id],
				}),
			},
		);
		expect(compatRecloneRes.status).toBe(201);
		const compatRecloneBody = (await compatRecloneRes.json()) as {
			id: string;
			updated: number;
			duplicates: string[];
		};
		expect(compatRecloneBody.updated).toBe(1);
		expect(compatRecloneBody.duplicates).toEqual([b1Id]);
	});

	test("POST /api/kernel/vocab/decks/delete-bulk validates payloads, prevents cross-org IDOR atomically, deletes class decks/words/cards/suggestions while preserving bank originals, shared R2 keys, libword cards, and review logs", async () => {
		// 1) Unauthenticated -> 401
		const unauthRes = await app.request("/api/kernel/vocab/decks/delete-bulk", {
			method: "POST",
			headers: {
				Origin: TEACHER_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ deckIds: ["deck-any"] }),
		});
		expect(unauthRes.status).toBe(401);

		// 2) Validation: empty, >50, unknown field -> 400; >16KB -> 413
		const emptyRes = await app.request("/api/kernel/vocab/decks/delete-bulk", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckIds: [] }),
		});
		expect(emptyRes.status).toBe(400);

		const overCapRes = await app.request(
			"/api/kernel/vocab/decks/delete-bulk",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckIds: Array.from({ length: 51 }, (_, i) => `deck-${i}`),
				}),
			},
		);
		expect(overCapRes.status).toBe(400);

		const extraFieldRes = await app.request(
			"/api/kernel/vocab/decks/delete-bulk",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckIds: ["deck-1"], extra: true }),
			},
		);
		expect(extraFieldRes.status).toBe(400);

		const hugeBodyRes = await app.request(
			"/api/kernel/vocab/decks/delete-bulk",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckIds: Array.from({ length: 50 }, () => "x".repeat(400)),
				}),
			},
		);
		expect(hugeBodyRes.status).toBe(413);

		// Setup bank deck with audio + AI image, clone twice into class-t1, plus 1 direct class deck with unique R2 media
		const bankDeckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Bank Master Deck",
				topic: "Technology",
				lang: "en",
			}),
		});
		expect(bankDeckRes.status).toBe(201);
		const { id: bankDeckId } = (await bankDeckRes.json()) as { id: string };

		const bankWordRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: bankDeckId,
				word: "algorithm",
				translation: "thuật toán",
				sortOrder: 0,
			}),
		});
		expect(bankWordRes.status).toBe(201);
		const { id: bankWordId } = (await bankWordRes.json()) as { id: string };

		const audioBytes = mp3Bytes();
		const bankAudioRes = await app.request(
			`/api/kernel/vocab/words/${bankWordId}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": String(audioBytes.byteLength),
					"X-File-Name": encodeURIComponent("algorithm.mp3"),
				},
				body: audioBytes,
			},
		);
		expect(bankAudioRes.status).toBe(200);
		const { audioKey: sharedAudioKey } = (await bankAudioRes.json()) as {
			audioKey: string;
		};

		activeImageGenerator = createFakeVocabImageGenerator();
		const bankImgRes = await app.request(
			`/api/kernel/vocab/words/${bankWordId}/image/generate`,
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({}),
			},
		);
		expect(bankImgRes.status).toBe(200);
		const { imageKey: sharedImageKey } = (await bankImgRes.json()) as {
			imageKey: string;
		};
		expect(mediaStore.objects.has(sharedAudioKey)).toBe(true);
		expect(mediaStore.objects.has(sharedImageKey)).toBe(true);

		const clone1Res = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: "class-t1", deckIds: [bankDeckId] }),
		});
		expect(clone1Res.status).toBe(201);
		const { id: clsClone1Id } = (await clone1Res.json()) as { id: string };

		const clone2Res = await app.request("/api/kernel/vocab/decks/clone", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ classId: "class-t1", deckIds: [bankDeckId] }),
		});
		expect(clone2Res.status).toBe(201);
		const { id: clsClone2Id } = (await clone2Res.json()) as { id: string };

		const directClassDeckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: "class-t1",
				title: "Direct Class Deck",
				lang: "en",
			}),
		});
		expect(directClassDeckRes.status).toBe(201);
		const { id: clsDirectId } = (await directClassDeckRes.json()) as {
			id: string;
		};

		const directWordRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId: clsDirectId,
				word: "ephemeral",
				translation: "phù du",
				sortOrder: 0,
			}),
		});
		expect(directWordRes.status).toBe(201);
		const { id: directWordId } = (await directWordRes.json()) as { id: string };

		const directAudioRes = await app.request(
			`/api/kernel/vocab/words/${directWordId}/audio`,
			{
				method: "PUT",
				headers: {
					"x-test-user": "teacher",
					Origin: TEACHER_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": String(audioBytes.byteLength),
					"X-File-Name": encodeURIComponent("ephemeral.mp3"),
				},
				body: audioBytes,
			},
		);
		expect(directAudioRes.status).toBe(200);
		const { audioKey: uniqueAudioKey } = (await directAudioRes.json()) as {
			audioKey: string;
		};

		const directImgRes = await app.request(
			`/api/kernel/vocab/words/${directWordId}/image/generate`,
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({}),
			},
		);
		expect(directImgRes.status).toBe(200);
		const { imageKey: uniqueImageKey } = (await directImgRes.json()) as {
			imageKey: string;
		};

		// Seed student vocab_card (class word + libword-%), vocab_suggestion, and vocab_review_log
		const [clone1Word] = await libsql
			.select({ id: schema.vocabWord.id })
			.from(schema.vocabWord)
			.where(eq(schema.vocabWord.deckId, clsClone1Id));
		const clsClone1WordId = clone1Word?.id ?? "";
		expect(clsClone1WordId.length).toBeGreaterThan(0);

		const classCardId = `card-bulk-del-${crypto.randomUUID()}`;
		const libCardId = `card-bulk-lib-${crypto.randomUUID()}`;
		const libWordId = `libword-bulk-del-${crypto.randomUUID()}`;
		const suggestionId = `sug-bulk-del-${crypto.randomUUID()}`;
		const reviewLogId = `log-bulk-del-${crypto.randomUUID()}`;

		await libsql.insert(schema.vocabCard).values([
			{
				id: classCardId,
				studentId: "student-t1",
				wordId: directWordId,
				level: 2,
				isWarning: false,
				state: "review",
				intervalDays: 2,
				dueAt: Date.now(),
				lapses: 0,
			},
			{
				id: libCardId,
				studentId: "student-t1",
				wordId: libWordId,
				level: 3,
				isWarning: false,
				state: "review",
				intervalDays: 5,
				dueAt: Date.now(),
				lapses: 0,
			},
		]);
		await libsql.insert(schema.vocabSuggestion).values({
			id: suggestionId,
			orgId: "org-t1",
			teacherId: "teacher-1",
			studentId: "student-t1",
			deckId: clsDirectId,
			status: "pending",
		});
		await libsql.insert(schema.vocabReviewLog).values({
			id: reviewLogId,
			studentId: "student-t1",
			cardId: classCardId,
			deckId: clsDirectId,
			sessionKind: "review",
			grade: "good",
			durationMs: 900,
			word: "ephemeral",
			translation: "phù du",
		});

		// Foreign org deck for atomic anti-IDOR check
		await libsql
			.insert(schema.organization)
			.values({ id: "org-foreign-del", name: "Foreign Delete Org" })
			.onConflictDoNothing();
		const foreignDeckId = "deck-foreign-del-1";
		await libsql
			.insert(schema.vocabDeck)
			.values({
				id: foreignDeckId,
				orgId: "org-foreign-del",
				classId: null,
				title: "Foreign Delete Deck",
				lang: "en",
			})
			.onConflictDoNothing();

		try {
			// 3) Atomic anti-IDOR: [own, foreign] -> 404 DECK_NOT_FOUND, own decks & words untouched
			const idorRes = await app.request("/api/kernel/vocab/decks/delete-bulk", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckIds: [clsDirectId, foreignDeckId] }),
			});
			expect(idorRes.status).toBe(404);
			expect(await idorRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
			});

			const [stillExistsDirect] = await libsql
				.select({ id: schema.vocabDeck.id })
				.from(schema.vocabDeck)
				.where(eq(schema.vocabDeck.id, clsDirectId));
			expect(stillExistsDirect?.id).toBe(clsDirectId);

			// Missing deck ID -> 404, own untouched
			const missingRes = await app.request(
				"/api/kernel/vocab/decks/delete-bulk",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ deckIds: [clsDirectId, "deck-missing-999"] }),
				},
			);
			expect(missingRes.status).toBe(404);
			expect(await missingRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
			});

			// 4) Happy path with duplicate deckIds -> dedupes to 3 deleted, cascades words/cards/suggestions, preserves bank/shared/libword/logs
			const delRes = await app.request("/api/kernel/vocab/decks/delete-bulk", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckIds: [clsClone1Id, clsClone2Id, clsDirectId, clsClone1Id],
				}),
			});
			expect(delRes.status).toBe(200);
			const delBody = vocabDeckBulkDeleteResponseSchema.parse(
				await delRes.json(),
			);
			expect(delBody).toEqual({
				deleted: 3,
				patch: {
					kind: "vocab-decks-deleted",
					deckIds: expect.arrayContaining([
						clsClone1Id,
						clsClone2Id,
						clsDirectId,
					]),
				},
			});
			expect(delBody.patch?.deckIds).toHaveLength(3);

			// Deleted decks, their words, their class cards, and suggestions are gone
			for (const dId of [clsClone1Id, clsClone2Id, clsDirectId]) {
				const dRows = await libsql
					.select({ id: schema.vocabDeck.id })
					.from(schema.vocabDeck)
					.where(eq(schema.vocabDeck.id, dId));
				expect(dRows).toHaveLength(0);
				const wRows = await libsql
					.select({ id: schema.vocabWord.id })
					.from(schema.vocabWord)
					.where(eq(schema.vocabWord.deckId, dId));
				expect(wRows).toHaveLength(0);
			}
			expect(
				await libsql
					.select({ id: schema.vocabCard.id })
					.from(schema.vocabCard)
					.where(eq(schema.vocabCard.id, classCardId)),
			).toHaveLength(0);
			expect(
				await libsql
					.select({ id: schema.vocabSuggestion.id })
					.from(schema.vocabSuggestion)
					.where(eq(schema.vocabSuggestion.id, suggestionId)),
			).toHaveLength(0);

			// Preserved: bank deck + words, shared R2 keys, libword-% card, vocab_review_log
			expect(
				await libsql
					.select({ id: schema.vocabDeck.id })
					.from(schema.vocabDeck)
					.where(eq(schema.vocabDeck.id, bankDeckId)),
			).toHaveLength(1);
			expect(
				await libsql
					.select({ id: schema.vocabWord.id })
					.from(schema.vocabWord)
					.where(eq(schema.vocabWord.id, bankWordId)),
			).toHaveLength(1);
			expect(mediaStore.objects.has(sharedAudioKey)).toBe(true);
			expect(mediaStore.objects.has(sharedImageKey)).toBe(true);
			expect(mediaStore.objects.has(uniqueAudioKey)).toBe(false);
			expect(mediaStore.objects.has(uniqueImageKey)).toBe(false);
			expect(
				await libsql
					.select({ id: schema.vocabCard.id })
					.from(schema.vocabCard)
					.where(eq(schema.vocabCard.id, libCardId)),
			).toHaveLength(1);
			expect(
				await libsql
					.select({ id: schema.vocabReviewLog.id })
					.from(schema.vocabReviewLog)
					.where(eq(schema.vocabReviewLog.id, reviewLogId)),
			).toHaveLength(1);

			// Snapshot no longer contains deleted decks, still contains bank deck
			const snapRes = await app.request("/api/kernel", {
				headers: { "x-test-user": "teacher" },
			});
			expect(snapRes.status).toBe(200);
			const snap = (await snapRes.json()) as KernelSnapshot;
			const snapIds = new Set(snap.vocabDecks.map((d) => d.id));
			expect(snapIds.has(bankDeckId)).toBe(true);
			expect(snapIds.has(clsClone1Id)).toBe(false);
			expect(snapIds.has(clsClone2Id)).toBe(false);
			expect(snapIds.has(clsDirectId)).toBe(false);

			// 5) 50-deck batch limit test (proves D1 < 100 bind vars works end-to-end)
			const batch50Ids = Array.from({ length: 50 }, (_, i) =>
				`bulk-del-50-${i}-${crypto.randomUUID()}`.slice(0, 40),
			);
			await libsql.insert(schema.vocabDeck).values(
				batch50Ids.map((id, i) => ({
					id,
					orgId: "org-t1",
					classId: "class-t1",
					title: `Batch 50 Delete ${i}`,
					lang: "en",
				})),
			);
			const batch50Res = await app.request(
				"/api/kernel/vocab/decks/delete-bulk",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ deckIds: batch50Ids }),
				},
			);
			expect(batch50Res.status).toBe(200);
			const batch50Body = vocabDeckBulkDeleteResponseSchema.parse(
				await batch50Res.json(),
			);
			expect(batch50Body).toEqual({
				deleted: 50,
				patch: {
					kind: "vocab-decks-deleted",
					deckIds: expect.arrayContaining(batch50Ids),
				},
			});
			expect(batch50Body.patch?.deckIds).toHaveLength(50);
		} finally {
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId: bankDeckId }),
			});
			await libsql
				.delete(schema.vocabCard)
				.where(eq(schema.vocabCard.id, libCardId));
			await libsql
				.delete(schema.vocabReviewLog)
				.where(eq(schema.vocabReviewLog.id, reviewLogId));
			await libsql
				.delete(schema.vocabDeck)
				.where(eq(schema.vocabDeck.id, foreignDeckId));
			await libsql
				.delete(schema.organization)
				.where(eq(schema.organization.id, "org-foreign-del"));
		}
	});

	test("deleteVocabDecks chunks >50 unique R2 media keys and dispatches cleanup to runInBackground when provided", async () => {
		const deckDelId = `deck-media-chunk-${crypto.randomUUID()}`;
		const deckKeepId = `deck-media-keep-${crypto.randomUUID()}`;
		const sharedKey = `vocab/org-t1/shared-${crypto.randomUUID()}.mp3`;
		const uniqueAudioKeys = Array.from(
			{ length: 55 },
			(_, i) => `vocab/org-t1/chunk-${i}-${crypto.randomUUID()}.mp3`,
		);
		const bytes = mp3Bytes();
		for (const key of [sharedKey, ...uniqueAudioKeys]) {
			mediaStore.objects.set(key, { bytes, contentType: "audio/mpeg" });
		}

		await libsql.insert(schema.vocabDeck).values([
			{
				id: deckDelId,
				orgId: "org-t1",
				classId: "class-t1",
				title: "Media Chunk Delete Deck",
				lang: "en",
			},
			{
				id: deckKeepId,
				orgId: "org-t1",
				classId: null,
				title: "Media Chunk Keep Deck",
				lang: "en",
			},
		]);
		await libsql.insert(schema.vocabWord).values([
			{
				id: `w-keep-shared-${crypto.randomUUID()}`,
				deckId: deckKeepId,
				word: "shared-keep",
				translation: "giữ",
				audioKey: sharedKey,
				sortOrder: 0,
			},
			{
				id: `w-del-shared-${crypto.randomUUID()}`,
				deckId: deckDelId,
				word: "shared-del",
				translation: "xoá",
				audioKey: sharedKey,
				sortOrder: 0,
			},
			...uniqueAudioKeys.map((key, i) => ({
				id: `w-del-chunk-${i}-${crypto.randomUUID()}`,
				deckId: deckDelId,
				word: `word-${i}`,
				translation: `nghĩa-${i}`,
				audioKey: key,
				sortOrder: i + 1,
			})),
		]);

		const scheduled: Array<Promise<unknown>> = [];
		try {
			const res = await deleteVocabDecks(
				libsql,
				"org-t1",
				{ deckIds: [deckDelId] },
				{
					mediaStore,
					runInBackground: (promise) => {
						scheduled.push(promise);
					},
				},
			);
			expect(res).toEqual({
				ok: true,
				data: {
					deleted: 1,
					patch: {
						kind: "vocab-decks-deleted",
						deckIds: [deckDelId],
					},
				},
			});
			expect(scheduled).toHaveLength(1);
			await Promise.all(scheduled);

			expect(mediaStore.objects.has(sharedKey)).toBe(true);
			for (const key of uniqueAudioKeys) {
				expect(mediaStore.objects.has(key)).toBe(false);
			}
		} finally {
			mediaStore.objects.delete(sharedKey);
			for (const key of uniqueAudioKeys) {
				mediaStore.objects.delete(key);
			}
			await libsql
				.delete(schema.vocabWord)
				.where(eq(schema.vocabWord.deckId, deckKeepId));
			await libsql
				.delete(schema.vocabDeck)
				.where(eq(schema.vocabDeck.id, deckKeepId));
		}
	});

	test("paraphrasePairs CRUD, validation, CSV chunk (>5 words D1 boundary), and deck clone preservation (STORY-4.1b)", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "IELTS Paraphrase Deck",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: deckId } = (await deckRes.json()) as { id: string };

		let clonedDeckId = "";
		let csvDeckId = "";
		try {
			// 1) Create word with paraphrasePairs (whitespace collapsed, deduped, empty note omitted)
			const upsertRes = await app.request("/api/kernel/vocab/words/upsert", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckId,
					word: "surge",
					translation: "tăng vọt",
					paraphrasePairs: [
						{
							source: "  increase   sharply ",
							target: " surge ",
							note: " Writing Task 1 ",
						},
						{ source: "INCREASE SHARPLY", target: "SURGE", note: "dup" },
						{ source: "rise fast", target: "soar", note: "   " },
					],
					sortOrder: 0,
				}),
			});
			expect(upsertRes.status).toBe(201);

			// 2) Reject self-pair and >8 pairs
			const selfPairRes = await app.request("/api/kernel/vocab/words/upsert", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckId,
					word: "bad",
					translation: "sai",
					paraphrasePairs: [{ source: "surge", target: "SURGE" }],
					sortOrder: 1,
				}),
			});
			expect(selfPairRes.status).toBe(400);

			const tooManyRes = await app.request("/api/kernel/vocab/words/upsert", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					deckId,
					word: "many",
					translation: "nhiều",
					paraphrasePairs: Array.from({ length: 9 }, (_, i) => ({
						source: `s${i}`,
						target: `t${i}`,
					})),
					sortOrder: 1,
				}),
			});
			expect(tooManyRes.status).toBe(400);

			const wordsBody = vocabTeacherWordsResponseSchema.parse(
				await (
					await app.request(`/api/kernel/vocab/decks/${deckId}/words`, {
						headers: { "x-test-user": "teacher" },
					})
				).json(),
			);
			expect(wordsBody.words[0]?.paraphrasePairs).toEqual([
				{
					source: "increase sharply",
					target: "surge",
					note: "Writing Task 1",
				},
				{ source: "rise fast", target: "soar" },
			]);

			// 3) Clone deck preserves paraphrase_pairs
			const cloneRes = await app.request("/api/kernel/vocab/decks/clone", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ classId: "class-t1", deckIds: [deckId] }),
			});
			expect(cloneRes.status).toBe(201);
			clonedDeckId = ((await cloneRes.json()) as { id: string }).id;

			const clonedWords = vocabTeacherWordsResponseSchema.parse(
				await (
					await app.request(`/api/kernel/vocab/decks/${clonedDeckId}/words`, {
						headers: { "x-test-user": "teacher" },
					})
				).json(),
			);
			expect(clonedWords.words[0]?.paraphrasePairs).toEqual([
				{
					source: "increase sharply",
					target: "surge",
					note: "Writing Task 1",
				},
				{ source: "rise fast", target: "soar" },
			]);

			// 4) CSV import > 5 words (7 words) persists paraphrasePairs cleanly across D1 chunks
			const csvRes = await app.request("/api/kernel/vocab/decks/import-csv", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					classId: null,
					decks: [
						{
							title: "CSV Paraphrase Chunk Deck",
							lang: "en",
							words: Array.from({ length: 7 }, (_, idx) => ({
								word: `para${idx + 1}`,
								entryType: "word",
								translation: `nghĩa ${idx + 1}`,
								paraphrasePairs: [
									{
										source: `src ${idx + 1}`,
										target: `tgt ${idx + 1}`,
										note: `Note ${idx + 1}`,
									},
								],
							})),
						},
					],
				}),
			});
			expect(csvRes.status).toBe(201);
			csvDeckId = ((await csvRes.json()) as { id: string }).id;
			const csvWords = vocabTeacherWordsResponseSchema.parse(
				await (
					await app.request(`/api/kernel/vocab/decks/${csvDeckId}/words`, {
						headers: { "x-test-user": "teacher" },
					})
				).json(),
			);
			expect(csvWords.words).toHaveLength(7);
			expect(csvWords.words[6]?.paraphrasePairs).toEqual([
				{ source: "src 7", target: "tgt 7", note: "Note 7" },
			]);
		} finally {
			for (const dId of [deckId, clonedDeckId, csvDeckId].filter(Boolean)) {
				await app.request("/api/kernel/vocab/decks/delete", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ deckId: dId }),
				});
			}
		}
	});

	test("rename-vocab-deck, delete-vocab-deck, and revoke-vocab-suggestion return exact KernelWritePatch envelopes", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Original Deck",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: deckId } = (await deckRes.json()) as { id: string };

		const renameRes = await app.request("/api/kernel/vocab/decks/rename", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				title: "Renamed Deck",
				topic: "Technology",
				lessonNumber: 4,
				lang: "vi",
			}),
		});
		expect(renameRes.status).toBe(200);
		expect(await renameRes.json()).toEqual({
			id: deckId,
			patch: {
				kind: "vocab-deck-meta",
				id: deckId,
				title: "Renamed Deck",
				groupId: null,
				lessonNumber: 4,
				topic: "Technology",
				lang: "vi",
			},
		});

		const wordRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "resilient",
				translation: "kiên cường",
			}),
		});
		expect(wordRes.status).toBe(201);

		const suggestRes = await app.request("/api/kernel/vocab/suggestions", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				studentId: "student-t1",
				note: "Học kỹ",
			}),
		});
		expect(suggestRes.status).toBe(201);
		const { id: suggestionId } = (await suggestRes.json()) as { id: string };

		const revokeRes = await app.request(
			"/api/kernel/vocab/suggestions/revoke",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ suggestionId }),
			},
		);
		expect(revokeRes.status).toBe(200);
		expect(await revokeRes.json()).toEqual({
			id: suggestionId,
			patch: { kind: "vocab-suggestion-revoked", id: suggestionId },
		});

		const deleteRes = await app.request("/api/kernel/vocab/decks/delete", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ deckId }),
		});
		expect(deleteRes.status).toBe(200);
		expect(await deleteRes.json()).toEqual({
			id: deckId,
			patch: { kind: "vocab-decks-deleted", deckIds: [deckId] },
		});
	});

	test("POST /api/kernel/vocab/words/:wordId/audio/generate enforces guards, org reuse, force overwrite, R1 409 payload, R5 Cache-Control, and error mapping", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "VieNeu Audio Deck",
				lang: "en",
			}),
		});
		expect(deckRes.status).toBe(201);
		const { id: deckId } = (await deckRes.json()) as { id: string };

		const viDeckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				classId: null,
				title: "Vietnamese Deck",
				lang: "vi",
			}),
		});
		expect(viDeckRes.status).toBe(201);
		const { id: viDeckId } = (await viDeckRes.json()) as { id: string };

		const createWord = async (
			targetDeckId: string,
			word: string,
			opts?: { allowAutoAudio?: boolean },
		) => {
			const prevGen = activeAudioGenerator;
			if (!opts?.allowAutoAudio) {
				activeAudioGenerator = undefined;
			}
			try {
				const res = await app.request("/api/kernel/vocab/words/upsert", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						deckId: targetDeckId,
						word,
						translation: "nghĩa",
						sortOrder: 0,
					}),
				});
				expect(res.status).toBe(201);
				return ((await res.json()) as { id: string }).id;
			} finally {
				activeAudioGenerator = prevGen;
			}
		};

		try {
			activeAudioGenerator = undefined;
			const wordId = await createWord(deckId, "articulate (adj.)");
			const wordDupId = await createWord(deckId, "Articulate");
			const viWordId = await createWord(viDeckId, "xin chào");
			const symWordId = await createWord(deckId, "??? ---");

			// 1) Disabled -> 503 VOCAB_AUDIO_GEN_DISABLED
			const disabledRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(disabledRes.status).toBe(503);
			expect(await disabledRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED,
			});

			// 2) Cross-org IDOR -> 404
			const fakeGen = createFakeVocabAudioGenerator();
			activeAudioGenerator = fakeGen;
			const idorRes = await app.request(
				"/api/kernel/vocab/words/w-org2-1/audio/generate",
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(idorRes.status).toBe(404);
			expect(fakeGen.calls).toHaveLength(0);

			// 3) Non-English deck (R3) -> 422 AUDIO_GEN_INVALID_INPUT
			const viRes = await app.request(
				`/api/kernel/vocab/words/${viWordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(viRes.status).toBe(422);
			expect(await viRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
			});

			// 4) Unpronounceable text -> 422 AUDIO_GEN_INVALID_INPUT
			const symRes = await app.request(
				`/api/kernel/vocab/words/${symWordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(symRes.status).toBe(422);
			expect(await symRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
			});
			expect(fakeGen.calls).toHaveLength(0);

			// 5) Happy path -> generates vieneu-michael-*.mp3 and GET serves private, no-store (R5)
			const genRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(genRes.status).toBe(200);
			const genBody = (await genRes.json()) as {
				id: string;
				audioKey: string;
				reused?: boolean;
			};
			expect(genBody.id).toBe(wordId);
			expect(isVieneuAudioKey(genBody.audioKey, "michael")).toBe(true);
			expect(genBody.reused).toBeUndefined();
			expect(fakeGen.calls).toHaveLength(1);

			const getAudioRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/audio`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(getAudioRes.status).toBe(200);
			expect(getAudioRes.headers.get("Content-Type")).toBe("audio/mpeg");
			expect(getAudioRes.headers.get("Cache-Control")).toBe(
				"private, no-store",
			);

			// 6) Existing audio with force=false -> 409 carrying audioKey/audioUrl (R1)
			const conflictRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: false }),
				},
			);
			expect(conflictRes.status).toBe(409);
			expect(await conflictRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
				audioKey: genBody.audioKey,
				audioUrl: null,
			});

			// 7) Same-org reuse with force=false avoids generator call
			const reuseRes = await app.request(
				`/api/kernel/vocab/words/${wordDupId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(reuseRes.status).toBe(200);
			const reuseBody = (await reuseRes.json()) as {
				id: string;
				audioKey: string;
				reused?: boolean;
			};
			expect(reuseBody.audioKey).toBe(genBody.audioKey);
			expect(reuseBody.reused).toBe(true);
			expect(fakeGen.calls).toHaveLength(1);

			// 8) force=true bypasses reuse, generates new key, keeps shared oldKey until last ref gone
			const forceRes = await app.request(
				`/api/kernel/vocab/words/${wordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: true }),
				},
			);
			expect(forceRes.status).toBe(200);
			const forceBody = (await forceRes.json()) as {
				audioKey: string;
				reused?: boolean;
			};
			expect(forceBody.audioKey).not.toBe(genBody.audioKey);
			expect(forceBody.reused).toBeUndefined();
			expect(mediaStore.objects.has(genBody.audioKey)).toBe(true);

			// Overwriting last remaining ref deletes oldKey from R2
			const forceDupRes = await app.request(
				`/api/kernel/vocab/words/${wordDupId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ force: true }),
				},
			);
			expect(forceDupRes.status).toBe(200);
			expect(mediaStore.objects.has(genBody.audioKey)).toBe(false);

			// 9) Error mappings (rate limit + Retry-After, quota, timeout, failed, bad magic)
			const errCases: Array<[string, number, string, string?]> = [
				[
					"__vieneu_rate_limit__",
					429,
					VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
					"5",
				],
				["__vieneu_quota__", 429, VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED],
				["__vieneu_timeout__", 504, VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT],
				["__vieneu_fail__", 502, VOCAB_ERROR_CODES.AUDIO_GEN_FAILED],
			];
			for (const [
				marker,
				expectedStatus,
				expectedCode,
				retryAfter,
			] of errCases) {
				const errWordId = await createWord(deckId, marker);
				const res = await app.request(
					`/api/kernel/vocab/words/${errWordId}/audio/generate`,
					{
						method: "POST",
						headers: teacherHeaders,
						body: JSON.stringify({}),
					},
				);
				expect(res.status).toBe(expectedStatus);
				expect(await res.json()).toMatchObject({ code: expectedCode });
				if (retryAfter) {
					expect(res.headers.get("Retry-After")).toBe(retryAfter);
				}
			}

			// Bad magic bytes from generator -> 502
			const badMagicWordId = await createWord(deckId, "badmagic");
			activeAudioGenerator = {
				voiceSlug: "michael",
				async generate() {
					return {
						bytes: new TextEncoder().encode("<html>bad</html>"),
						contentType: "audio/mpeg",
						spokenText: "badmagic",
						voiceSlug: "michael",
						telemetry: {},
					};
				},
			};
			const badMagicRes = await app.request(
				`/api/kernel/vocab/words/${badMagicWordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(badMagicRes.status).toBe(502);
			expect(await badMagicRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
			});

			// 10) CAS fail branch returns 409 with current audioKey/audioUrl (R1)
			const raceWordId = await createWord(deckId, "raceword");
			const racedUrl =
				"https://mochien3.1-api.mochidemy.com/v3.1/words/audio/raced.mp3";
			activeAudioGenerator = {
				voiceSlug: "michael",
				async generate() {
					await libsql
						.update(schema.vocabWord)
						.set({ audioUrl: racedUrl })
						.where(eq(schema.vocabWord.id, raceWordId));
					return {
						bytes: buildDeterministicTestMp3("raceword"),
						contentType: "audio/mpeg",
						spokenText: "raceword",
						voiceSlug: "michael",
						telemetry: {},
					};
				},
			};
			const raceRes = await app.request(
				`/api/kernel/vocab/words/${raceWordId}/audio/generate`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({}),
				},
			);
			expect(raceRes.status).toBe(409);
			expect(await raceRes.json()).toMatchObject({
				code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
				audioKey: null,
				audioUrl: racedUrl,
			});

			// 11) PUT /words/:wordId/audio manual upload beats racing auto-audio `vieneu-*`
			const manualRaceId = await createWord(deckId, "manualwins");
			const competingVieneuKey =
				"vocab/org-t1/manualwins/vieneu-michael-550e8400-e29b-41d4-a716-446655440099.mp3";
			mediaStore.objects.set(competingVieneuKey, {
				bytes: buildDeterministicTestMp3("auto"),
				contentType: "audio/mpeg",
			});
			const origUpdate = libsql.update.bind(libsql);
			let injectedRace = false;
			const spyUpdate = vi
				.spyOn(libsql, "update")
				.mockImplementation((table: Parameters<typeof origUpdate>[0]) => {
					const builder = origUpdate(table);
					if (!injectedRace && table === schema.vocabWord) {
						injectedRace = true;
						const origSet = builder.set.bind(builder);
						builder.set = ((vals: unknown) => {
							const setRes = origSet(vals as never);
							const origWhere = setRes.where.bind(setRes);
							setRes.where = ((cond: unknown) => {
								// Simulate auto-audio writing vieneu-* key between pre-read and CAS
								const whereRes = origWhere(cond as never);
								const origReturning = whereRes.returning.bind(whereRes);
								whereRes.returning = (async (sel?: unknown) => {
									await origUpdate(schema.vocabWord)
										.set({ audioKey: competingVieneuKey })
										.where(eq(schema.vocabWord.id, manualRaceId));
									return origReturning(sel as never);
								}) as unknown as typeof whereRes.returning;
								return whereRes;
							}) as typeof setRes.where;
							return setRes;
						}) as typeof builder.set;
					}
					return builder;
				});
			try {
				const manualBytes = mp3Bytes(24, 3);
				const manualRes = await app.request(
					`/api/kernel/vocab/words/${manualRaceId}/audio`,
					{
						method: "PUT",
						headers: {
							"x-test-user": "teacher",
							Origin: TEACHER_ORIGIN,
							"Content-Type": "audio/mpeg",
							"Content-Length": String(manualBytes.byteLength),
							"X-File-Name": encodeURIComponent("manual.mp3"),
						},
						body: manualBytes,
					},
				);
				expect(manualRes.status).toBe(200);
				const manualJson = (await manualRes.json()) as { audioKey: string };
				expect(isVieneuAudioKey(manualJson.audioKey)).toBe(false);
				expect(mediaStore.objects.has(competingVieneuKey)).toBe(false);
			} finally {
				spyUpdate.mockRestore();
			}

			// 12) Auto-audio hooks fire on words/upsert, import-csv, and words/import
			activeAudioGenerator = createFakeVocabAudioGenerator();
			backgroundTasks = [];

			const autoWordId = await createWord(deckId, "coherent", {
				allowAutoAudio: true,
			});
			await Promise.all(backgroundTasks);
			backgroundTasks = [];
			const [autoWord] = await libsql
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, autoWordId));
			expect(isVieneuAudioKey(autoWord?.audioKey, "michael")).toBe(true);

			// Editing word with vieneu-* replaces audio in background
			const oldAutoKey = autoWord?.audioKey ?? "";
			const editRes = await app.request("/api/kernel/vocab/words/upsert", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					id: autoWordId,
					deckId,
					word: "cohesive",
					translation: "gắn kết",
					sortOrder: 0,
				}),
			});
			expect(editRes.status).toBe(200);
			await Promise.all(backgroundTasks);
			backgroundTasks = [];
			const [editedWord] = await libsql
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, autoWordId));
			expect(editedWord?.audioKey).not.toBe(oldAutoKey);
			expect(isVieneuAudioKey(editedWord?.audioKey, "michael")).toBe(true);

			// CSV import + append trigger background auto-audio
			const csvRes = await app.request("/api/kernel/vocab/decks/import-csv", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					classId: null,
					decks: [
						{
							title: "CSV Auto Deck",
							lang: "en",
							words: [{ word: "pragmatic", translation: "thực tế" }],
						},
					],
				}),
			});
			expect(csvRes.status).toBe(201);
			const csvDeckId = ((await csvRes.json()) as { id: string }).id;
			await Promise.all(backgroundTasks);
			backgroundTasks = [];
			const csvWords = await libsql
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.deckId, csvDeckId));
			expect(isVieneuAudioKey(csvWords[0]?.audioKey, "michael")).toBe(true);

			const appendRes = await app.request(
				`/api/kernel/vocab/decks/${csvDeckId}/words/import`,
				{
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({
						words: [{ word: "lucid", translation: "rõ ràng" }],
					}),
				},
			);
			expect(appendRes.status).toBe(201);
			await Promise.all(backgroundTasks);
			backgroundTasks = [];
			const afterAppend = await libsql
				.select({
					word: schema.vocabWord.word,
					audioKey: schema.vocabWord.audioKey,
				})
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.deckId, csvDeckId));
			const lucidRow = afterAppend.find((w) => w.word === "lucid");
			expect(isVieneuAudioKey(lucidRow?.audioKey, "michael")).toBe(true);

			// Cleanup test decks
			for (const dId of [deckId, viDeckId, csvDeckId]) {
				await app.request("/api/kernel/vocab/decks/delete", {
					method: "POST",
					headers: teacherHeaders,
					body: JSON.stringify({ deckId: dId }),
				});
			}
		} finally {
			activeAudioGenerator = undefined;
			backgroundTasks = [];
		}
	});

	test("GET /api/kernel/vocab/words/:wordId/image sets versioned Cache-Control for R2 imageKey and library imageUrl (#1235)", async () => {
		const deckRes = await app.request("/api/kernel/vocab/decks", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({ title: "Image Cache Deck", lang: "en" }),
		});
		expect(deckRes.status).toBe(201);
		const deckId = ((await deckRes.json()) as { id: string }).id;

		const createRes = await app.request("/api/kernel/vocab/words/upsert", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({
				deckId,
				word: "cacheable",
				entryType: "word",
				translation: "có thể lưu đệm",
				sortOrder: 0,
			}),
		});
		expect(createRes.status).toBe(201);
		const wordId = ((await createRes.json()) as { id: string }).id;

		// 1) R2 imageKey: matching ?v= -> immutable 24h; missing/mismatched ?v= -> no-store
		const pngHeader = new Uint8Array([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
			0x49, 0x48, 0x44, 0x52,
		]);
		const r2Key = `vocab-img/org-1/${wordId}/test-v1.png`;
		mediaStore.objects.set(r2Key, {
			bytes: pngHeader,
			contentType: "image/png",
		});
		await libsql
			.update(schema.vocabWord)
			.set({ imageKey: r2Key, imageUrl: null })
			.where(eq(schema.vocabWord.id, wordId));

		const r2Versioned = await app.request(
			`/api/kernel/vocab/words/${wordId}/image?v=${encodeURIComponent(r2Key)}`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(r2Versioned.status).toBe(200);
		expect(r2Versioned.headers.get("cache-control")).toBe(
			"private, max-age=86400, immutable",
		);

		const r2NoVersion = await app.request(
			`/api/kernel/vocab/words/${wordId}/image`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(r2NoVersion.status).toBe(200);
		expect(r2NoVersion.headers.get("cache-control")).toBe("private, no-store");

		const r2WrongVersion = await app.request(
			`/api/kernel/vocab/words/${wordId}/image?v=stale-key`,
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(r2WrongVersion.status).toBe(200);
		expect(r2WrongVersion.headers.get("cache-control")).toBe(
			"private, no-store",
		);

		// 2) Library imageUrl: matching ?v= -> private 24h; missing/mismatched ?v= -> no-store
		const libImageUrl =
			"https://mochien3.1-api.mochidemy.com/public/images/question/cache-v1.png";
		await libsql
			.update(schema.vocabWord)
			.set({ imageKey: null, imageUrl: libImageUrl })
			.where(eq(schema.vocabWord.id, wordId));

		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
			async () =>
				new Response(pngHeader, {
					status: 200,
					headers: { "content-type": "image/png" },
				}),
		);
		try {
			const urlVersioned = await app.request(
				`/api/kernel/vocab/words/${wordId}/image?v=${encodeURIComponent(libImageUrl)}`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(urlVersioned.status).toBe(200);
			expect(urlVersioned.headers.get("cache-control")).toBe(
				"private, max-age=86400",
			);

			const urlNoVersion = await app.request(
				`/api/kernel/vocab/words/${wordId}/image`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(urlNoVersion.status).toBe(200);
			expect(urlNoVersion.headers.get("cache-control")).toBe(
				"private, no-store",
			);

			const urlWrongVersion = await app.request(
				`/api/kernel/vocab/words/${wordId}/image?v=stale-url`,
				{ headers: { "x-test-user": "teacher" } },
			);
			expect(urlWrongVersion.status).toBe(200);
			expect(urlWrongVersion.headers.get("cache-control")).toBe(
				"private, no-store",
			);
		} finally {
			fetchSpy.mockRestore();
			mediaStore.objects.delete(r2Key);
			await app.request("/api/kernel/vocab/decks/delete", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ deckId }),
			});
		}
	});
});
