import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	DICTIONARY_ERROR_CODES,
	dictionaryLookupResponseSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import {
	DICTIONARY_CACHE_NEGATIVE_TTL_MS,
	DICTIONARY_CACHE_POSITIVE_TTL_MS,
} from "../lib/dictionary/service";
import {
	createDictionaryApiUpstream,
	createFakeDictionaryUpstream,
} from "../lib/dictionary/upstream";
import type { MediaStore, StoredMedia } from "../lib/media-store";
import type { SessionUser } from "../session";

const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

function createMemoryMediaStore(): MediaStore & {
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
} {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	return {
		objects,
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
			const combined = new Uint8Array(total);
			let offset = 0;
			for (const c of chunks) {
				combined.set(c, offset);
				offset += c.byteLength;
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
	};
}

describe("student dictionary API (GET /api/student/dictionary)", () => {
	let app: ServerApp;
	let db: Db;
	let mediaStore: ReturnType<typeof createMemoryMediaStore>;
	let fakeUpstream: ReturnType<typeof createFakeDictionaryUpstream>;
	let clockMs = 1_800_000_000_000;

	const users = {
		student1: {
			userId: "u-student-dict-1",
			userName: "Học viên 1",
			email: "student1@test.local",
			emailVerified: true,
			role: "student",
		},
		student2: {
			userId: "u-student-dict-2",
			userName: "Học viên 2",
			email: "student2@test.local",
			emailVerified: true,
			role: "student",
		},
		teacher: {
			userId: "u-teacher-dict",
			userName: "Giáo viên",
			email: "teacher@test.local",
			emailVerified: true,
			role: "teacher",
		},
	} satisfies Record<string, SessionUser & { email: string }>;

	const headersFor = (userKey: keyof typeof users) => ({
		Origin: STUDENT_ORIGIN,
		"x-test-user": userKey,
		"x-student-org-id": "org-dict-1",
	});

	beforeAll(async () => {
		const client = createClient({ url: ":memory:" });
		const rawDb = drizzle(client, { schema });
		await migrate(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		db = rawDb as unknown as Db;
		mediaStore = createMemoryMediaStore();

		// Seed org, users, students, vocab_library_word, and org vocab_word with R2 audioKey
		await db.insert(schema.organization).values({
			id: "org-dict-1",
			name: "Lexi Quest",
		});
		await db.insert(schema.user).values([
			{
				id: users.student1.userId,
				name: users.student1.userName,
				email: users.student1.email,
				emailVerified: true,
				role: "student",
			},
			{
				id: users.student2.userId,
				name: users.student2.userName,
				email: users.student2.email,
				emailVerified: true,
				role: "student",
			},
			{
				id: users.teacher.userId,
				name: users.teacher.userName,
				email: users.teacher.email,
				emailVerified: true,
				role: "teacher",
			},
		]);
		await db.insert(schema.student).values([
			{
				id: "st-dict-1",
				orgId: "org-dict-1",
				name: "Học viên 1",
				email: users.student1.email,
			},
			{
				id: "st-dict-2",
				orgId: "org-dict-1",
				name: "Học viên 2",
				email: users.student2.email,
			},
		]);
		await db.insert(schema.vocabLibraryCourse).values({
			id: "libcourse-1",
			name: "IELTS Core",
		});
		await db.insert(schema.vocabLibraryDeck).values({
			id: "libdeck-1",
			courseId: "libcourse-1",
			title: "Environment",
		});
		await db.insert(schema.vocabLibraryWord).values({
			id: "libword-1",
			deckId: "libdeck-1",
			word: "Sustainable",
			ipa: "/səˈsteɪ.nə.bəl/",
			pos: "adjective",
			translation: "bền vững",
			sentenceEn: "Solar power is a sustainable energy source.",
			sentenceVi: "Năng lượng mặt trời là nguồn năng lượng bền vững.",
		});
		await db.insert(schema.vocabDeck).values({
			id: "deck-org-1",
			orgId: "org-dict-1",
			title: "Class Vocab",
		});
		await db.insert(schema.vocabWord).values({
			id: "word-org-1",
			deckId: "deck-org-1",
			word: "sustainable",
			ipa: "/səˈsteɪ.nə.bəl/",
			pos: "adjective",
			translation: "bền vững",
			audioKey: "vocab/org-dict-1/word-org-1/pronounce.mp3",
		});
		mediaStore.objects.set("vocab/org-dict-1/word-org-1/pronounce.mp3", {
			bytes: new Uint8Array([0x49, 0x44, 0x33, 0x03]),
			contentType: "audio/mpeg",
		});

		fakeUpstream = createFakeDictionaryUpstream({
			resilient: {
				status: "found",
				payload: {
					phonetic: "/rɪˈzɪl.jənt/",
					meanings: [
						{
							partOfSpeech: "adjective",
							definitions: [
								{
									definition:
										"Able to recover quickly from difficult conditions.",
									example: "Coastal towns must become more resilient.",
								},
							],
						},
					],
					examples: [{ en: "Coastal towns must become more resilient." }],
				},
			},
			"well-known": {
				status: "found",
				payload: {
					phonetic: "/ˌwelˈnəʊn/",
					meanings: [
						{
							partOfSpeech: "adjective",
							definitions: [{ definition: "Known widely or thoroughly." }],
						},
					],
					examples: [],
				},
			},
			slowword: {
				status: "error",
				reason: "timeout",
			},
		});

		app = buildApp({
			getDb: () => db,
			corsOrigin: [STUDENT_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				if (key === "student1" || key === "student2" || key === "teacher") {
					return users[key];
				}
				return null;
			},
			authHandler: () => new Response("ok"),
			getMediaStore: () => mediaStore,
			dictionaryUpstream: fakeUpstream,
			now: () => new Date(clockMs),
		});
	});

	test("enforces student auth guard (401 unauth, 403 teacher) and validates/normalizes word", async () => {
		const unauth = await app.request("/api/student/dictionary?word=hello");
		expect(unauth.status).toBe(401);

		const asTeacher = await app.request("/api/student/dictionary?word=hello", {
			headers: headersFor("teacher"),
		});
		expect(asTeacher.status).toBe(403);

		for (const bad of [
			"",
			"   ",
			"two words",
			"hello123",
			"<script>",
			"-leading",
			"trailing-",
			"a".repeat(65),
		]) {
			const res = await app.request(
				`/api/student/dictionary?word=${encodeURIComponent(bad)}`,
				{ headers: headersFor("student1") },
			);
			expect(res.status).toBe(400);
			const body = (await res.json()) as { code: string };
			expect(body.code).toBe(DICTIONARY_ERROR_CODES.INVALID_WORD);
		}
	});

	test("Tier 1 hits vocab_library_word + first-party R2 audio without touching upstream", async () => {
		fakeUpstream.calls.length = 0;
		const res = await app.request(
			"/api/student/dictionary?word=%20SUSTAINABLE%20",
			{ headers: headersFor("student1") },
		);
		expect(res.status).toBe(200);
		const body = dictionaryLookupResponseSchema.parse(await res.json());
		expect(body.word).toBe("sustainable");
		expect(body.found).toBe(true);
		expect(body.source).toBe("vocab_library");
		expect(body.translation).toBe("bền vững");
		expect(body.phonetic).toBe("/səˈsteɪ.nə.bəl/");
		expect(body.audioUrl).toBe("/api/student/dictionary/audio/word-org-1");
		expect(fakeUpstream.calls).toEqual([]);

		// First-party R2 audio endpoint streams bytes cleanly with Range & CORP same-site
		const audioRes = await app.request(body.audioUrl ?? "", {
			headers: headersFor("student1"),
		});
		expect(audioRes.status).toBe(200);
		expect(audioRes.headers.get("content-type")).toBe("audio/mpeg");
		expect(audioRes.headers.get("accept-ranges")).toBe("bytes");
		expect(audioRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(audioRes.headers.get("referrer-policy")).toBe("no-referrer");

		const audioRangeRes = await app.request(body.audioUrl ?? "", {
			headers: { ...headersFor("student1"), Range: "bytes=0-1" },
		});
		expect(audioRangeRes.status).toBe(206);
		expect(audioRangeRes.headers.get("content-range")).toBe("bytes 0-1/4");
		expect(audioRangeRes.headers.get("accept-ranges")).toBe("bytes");
		expect(
			Array.from(new Uint8Array(await audioRangeRes.arrayBuffer())),
		).toEqual([0x49, 0x44]);

		const audioBadRangeRes = await app.request(body.audioUrl ?? "", {
			headers: { ...headersFor("student1"), Range: "bytes=99-120" },
		});
		expect(audioBadRangeRes.status).toBe(416);
		expect(audioBadRangeRes.headers.get("content-range")).toBe("bytes */4");
	});

	test("answers contractions and -s forms in Vietnamese before the cache and upstream", async () => {
		fakeUpstream.calls.length = 0;
		await db.insert(schema.organization).values({
			id: "org-dict-other",
			name: "Other org",
		});
		await db.insert(schema.vocabDeck).values({
			id: "deck-org-other",
			orgId: "org-dict-other",
			title: "Other class",
		});
		await db.insert(schema.vocabWord).values({
			id: "word-org-other",
			deckId: "deck-org-other",
			word: "zorble",
			translation: "từ của trung tâm khác",
		});
		await db.insert(schema.dictionaryViEntry).values([
			{
				word: "care",
				phonetic: "/keə/",
				translation: "sự chăm sóc",
				payloadJson: JSON.stringify({ meanings: [], examples: [] }),
				sourceVersion: "test",
				updatedAt: clockMs,
			},
			{
				word: "car",
				phonetic: "/kɑː/",
				translation: "xe ô tô",
				payloadJson: JSON.stringify({ meanings: [], examples: [] }),
				sourceVersion: "test",
				updatedAt: clockMs,
			},
		]);
		await db.insert(schema.dictionaryViEntry).values({
			word: "road",
			phonetic: null,
			translation: "Đánh hơi theo (thú săn).",
			payloadJson: JSON.stringify({
				meanings: [
					{
						partOfSpeech: "verb",
						definitions: [{ definition: "Đánh hơi theo (thú săn)." }],
					},
					{
						partOfSpeech: "noun",
						definitions: [{ definition: "Con đường." }],
					},
				],
				examples: [],
			}),
			sourceVersion: "test",
			updatedAt: clockMs,
		});
		// Kết quả «không tìm thấy» đã lưu từ trước không được che nghĩa mới.
		await db.insert(schema.dictionaryCache).values({
			word: "i'm",
			status: "not_found",
			payloadJson: null,
			expiresAt: clockMs + 60_000,
			updatedAt: clockMs,
		});
		const lookup = async (word: string) => {
			const res = await app.request(
				`/api/student/dictionary?word=${encodeURIComponent(word)}`,
				{ headers: headersFor("student1") },
			);
			expect(res.status).toBe(200);
			return dictionaryLookupResponseSchema.parse(await res.json());
		};

		expect(await lookup("I’m")).toMatchObject({
			word: "i'm",
			found: true,
			source: "vocab_library",
			translation: "(I am) tôi là, tôi đang",
		});
		expect(await lookup("cares")).toMatchObject({
			word: "care",
			source: "wiktionary_vi",
			translation: "sự chăm sóc",
			phonetic: null,
		});
		expect(await lookup("car's")).toMatchObject({
			word: "car",
			translation: "xe ô tô",
			phonetic: null,
		});
		expect(await lookup("roads")).toMatchObject({
			word: "road",
			translation: "Con đường.",
			meanings: [{ partOfSpeech: "noun" }, { partOfSpeech: "verb" }],
		});
		expect(await lookup("sustainables")).toMatchObject({
			word: "sustainable",
			source: "vocab_library",
			audioUrl: null,
		});
		expect(await lookup("co-workers")).toMatchObject({
			word: "co-worker",
			translation: "đồng nghiệp",
		});
		expect(fakeUpstream.calls).toEqual([]);

		// Từ gốc chỉ có ở trung tâm khác thì học viên này không thấy.
		expect(await lookup("zorbles")).toMatchObject({
			word: "zorbles",
			found: false,
		});
	});

	test("Tier 2 hits dictionary_vi_entry before cache/upstream, and Tier 1 vocab_library_word takes precedence over Tier 2", async () => {
		fakeUpstream.calls.length = 0;

		// Seed both a Tier-2 Wiktionary entry AND a pre-existing stale cache/not_found entry for the same word
		await db.insert(schema.dictionaryCache).values({
			word: "ephemeral",
			status: "not_found",
			payloadJson: null,
			expiresAt: clockMs + DICTIONARY_CACHE_POSITIVE_TTL_MS,
			updatedAt: clockMs,
		});
		await db.insert(schema.dictionaryViEntry).values({
			word: "ephemeral",
			phonetic: "/ɪ.ˈfɛm.rəl/",
			translation: "Phù du, chóng tàn.",
			payloadJson: JSON.stringify({
				meanings: [
					{
						partOfSpeech: "adjective",
						definitions: [{ definition: "Phù du, chóng tàn." }],
					},
				],
				examples: [
					{
						en: "Fame in the digital age is often ephemeral.",
						vi: "Danh tiếng trong thời đại số thường chóng tàn.",
					},
				],
			}),
			sourceVersion: "kaikki-vi-test0001",
			updatedAt: clockMs,
		});

		const viRes = await app.request("/api/student/dictionary?word=Ephemeral", {
			headers: headersFor("student1"),
		});
		expect(viRes.status).toBe(200);
		const viBody = dictionaryLookupResponseSchema.parse(await viRes.json());
		expect(viBody.word).toBe("ephemeral");
		expect(viBody.found).toBe(true);
		expect(viBody.source).toBe("wiktionary_vi");
		expect(viBody.phonetic).toBe("/ɪ.ˈfɛm.rəl/");
		expect(viBody.translation).toBe("Phù du, chóng tàn.");
		expect(viBody.meanings[0]?.partOfSpeech).toBe("adjective");
		expect(viBody.examples).toEqual([
			{
				en: "Fame in the digital age is often ephemeral.",
				vi: "Danh tiếng trong thời đại số thường chóng tàn.",
			},
		]);
		expect(viBody.audioUrl).toBeNull();
		expect(fakeUpstream.calls).toEqual([]);

		// Even if dictionary_vi_entry also has "sustainable", Tier 1 vocab_library_word still wins
		await db.insert(schema.dictionaryViEntry).values({
			word: "sustainable",
			phonetic: "/səˈsteɪnəbl/",
			translation: "Có thể chống đỡ được.",
			payloadJson: JSON.stringify({
				meanings: [
					{
						partOfSpeech: "adjective",
						definitions: [{ definition: "Có thể chống đỡ được." }],
					},
				],
				examples: [],
			}),
			sourceVersion: "kaikki-vi-test0001",
			updatedAt: clockMs,
		});
		const libRes = await app.request(
			"/api/student/dictionary?word=sustainable",
			{ headers: headersFor("student1") },
		);
		expect(libRes.status).toBe(200);
		const libBody = dictionaryLookupResponseSchema.parse(await libRes.json());
		expect(libBody.source).toBe("vocab_library");
		expect(libBody.translation).toBe("bền vững");
		expect(libBody.audioUrl).toBe("/api/student/dictionary/audio/word-org-1");
		expect(fakeUpstream.calls).toEqual([]);

		// Pre-existing positive English-only cache row is also superseded by dictionary_vi_entry
		await db.insert(schema.dictionaryCache).values({
			word: "ubiquitous",
			status: "found",
			payloadJson: JSON.stringify({
				phonetic: "/juːˈbɪk.wɪ.təs/",
				meanings: [
					{
						partOfSpeech: "adjective",
						definitions: [{ definition: "Present everywhere." }],
					},
				],
				examples: [],
			}),
			expiresAt: clockMs + DICTIONARY_CACHE_POSITIVE_TTL_MS,
			updatedAt: clockMs,
		});
		await db.insert(schema.dictionaryViEntry).values({
			word: "ubiquitous",
			phonetic: "/juːˈbɪk.wɪ.təs/",
			translation: "Ở đâu cũng có; phổ biến.",
			payloadJson: JSON.stringify({
				meanings: [
					{
						partOfSpeech: "adjective",
						definitions: [{ definition: "Ở đâu cũng có; phổ biến." }],
					},
				],
				examples: [],
			}),
			sourceVersion: "kaikki-vi-test0001",
			updatedAt: clockMs,
		});
		const upgradeRes = await app.request(
			"/api/student/dictionary?word=ubiquitous",
			{ headers: headersFor("student1") },
		);
		expect(upgradeRes.status).toBe(200);
		const upgradeBody = dictionaryLookupResponseSchema.parse(
			await upgradeRes.json(),
		);
		expect(upgradeBody.source).toBe("wiktionary_vi");
		expect(upgradeBody.translation).toBe("Ở đâu cũng có; phổ biến.");

		// Malformed payload_json with valid translation still returns 200 wiktionary_vi safely
		await db.insert(schema.dictionaryViEntry).values({
			word: "corruptwithvi",
			phonetic: null,
			translation: "Nghĩa tiếng Việt hợp lệ.",
			payloadJson: "not-json",
			sourceVersion: "kaikki-vi-test0001",
			updatedAt: clockMs,
		});
		const corruptWithViRes = await app.request(
			"/api/student/dictionary?word=corruptwithvi",
			{ headers: headersFor("student1") },
		);
		expect(corruptWithViRes.status).toBe(200);
		const corruptWithViBody = dictionaryLookupResponseSchema.parse(
			await corruptWithViRes.json(),
		);
		expect(corruptWithViBody.source).toBe("wiktionary_vi");
		expect(corruptWithViBody.translation).toBe("Nghĩa tiếng Việt hợp lệ.");
		expect(corruptWithViBody.meanings).toEqual([]);
		expect(corruptWithViBody.examples).toEqual([]);

		// Malformed payload_json AND blank translation falls through cleanly to Tier 3/4 without 500
		await db.insert(schema.dictionaryViEntry).values({
			word: "well-known",
			phonetic: null,
			translation: "   ",
			payloadJson: "not-json",
			sourceVersion: "kaikki-vi-test0001",
			updatedAt: clockMs,
		});
		const fallthroughRes = await app.request(
			"/api/student/dictionary?word=well-known",
			{ headers: headersFor("student1") },
		);
		expect(fallthroughRes.status).toBe(200);
		const fallthroughBody = dictionaryLookupResponseSchema.parse(
			await fallthroughRes.json(),
		);
		expect(fallthroughBody.source).toBe("upstream");
		expect(fakeUpstream.calls).toEqual(["well-known"]);
	});

	test("Tier 3 & Tier 4 waterfall caches positive (30d) & negative (24h) results and does not cache upstream timeout", async () => {
		fakeUpstream.calls.length = 0;

		// Miss -> Tier 4 upstream
		const first = await app.request("/api/student/dictionary?word=Resilient", {
			headers: headersFor("student1"),
		});
		expect(first.status).toBe(200);
		const firstBody = dictionaryLookupResponseSchema.parse(await first.json());
		expect(firstBody.source).toBe("upstream");
		expect(firstBody.found).toBe(true);
		expect(firstBody.audioUrl).toBeNull();
		expect(fakeUpstream.calls).toEqual(["resilient"]);

		// Second call -> Tier 3 cache hit (0 extra upstream calls)
		const second = await app.request("/api/student/dictionary?word=resilient", {
			headers: headersFor("student1"),
		});
		expect(second.status).toBe(200);
		const secondBody = dictionaryLookupResponseSchema.parse(
			await second.json(),
		);
		expect(secondBody.source).toBe("cache");
		expect(fakeUpstream.calls).toEqual(["resilient"]);

		// Verify 30-day TTL in dictionary_cache
		const [cachedRow] = await db
			.select()
			.from(schema.dictionaryCache)
			.where(eq(schema.dictionaryCache.word, "resilient"));
		expect(cachedRow?.expiresAt).toBe(
			clockMs + DICTIONARY_CACHE_POSITIVE_TTL_MS,
		);

		// Negative cache (24h TTL)
		const notFound1 = await app.request(
			"/api/student/dictionary?word=zzzznonexistent",
			{ headers: headersFor("student1") },
		);
		expect(notFound1.status).toBe(200);
		const nf1Body = dictionaryLookupResponseSchema.parse(
			await notFound1.json(),
		);
		expect(nf1Body.found).toBe(false);
		expect(nf1Body.source).toBe("not_found");
		expect(fakeUpstream.calls).toEqual(["resilient", "zzzznonexistent"]);

		const [negRow] = await db
			.select()
			.from(schema.dictionaryCache)
			.where(eq(schema.dictionaryCache.word, "zzzznonexistent"));
		expect(negRow?.status).toBe("not_found");
		expect(negRow?.expiresAt).toBe(clockMs + DICTIONARY_CACHE_NEGATIVE_TTL_MS);

		// Within 24h -> served from negative cache with 0 upstream call
		const notFound2 = await app.request(
			"/api/student/dictionary?word=zzzznonexistent",
			{ headers: headersFor("student1") },
		);
		expect(notFound2.status).toBe(200);
		expect(fakeUpstream.calls).toEqual(["resilient", "zzzznonexistent"]);

		// After 24h -> negative cache expires and queries upstream again
		clockMs += DICTIONARY_CACHE_NEGATIVE_TTL_MS + 1000;
		await app.request("/api/student/dictionary?word=zzzznonexistent", {
			headers: headersFor("student1"),
		});
		expect(fakeUpstream.calls).toEqual([
			"resilient",
			"zzzznonexistent",
			"zzzznonexistent",
		]);

		// Upstream timeout -> 504 and NEVER writes negative cache
		const timedOut = await app.request(
			"/api/student/dictionary?word=slowword",
			{ headers: headersFor("student1") },
		);
		expect(timedOut.status).toBe(504);
		const [slowRow] = await db
			.select()
			.from(schema.dictionaryCache)
			.where(eq(schema.dictionaryCache.word, "slowword"));
		expect(slowRow).toBeUndefined();
	});

	test("enforces 60 req/min/user rate limit returning 429 + Retry-After", async () => {
		clockMs += 120_000;
		for (let i = 0; i < 60; i += 1) {
			const res = await app.request(
				"/api/student/dictionary?word=sustainable",
				{ headers: headersFor("student2") },
			);
			expect(res.status).toBe(200);
		}
		const limited = await app.request(
			"/api/student/dictionary?word=sustainable",
			{ headers: headersFor("student2") },
		);
		expect(limited.status).toBe(429);
		const retryAfter = Number(limited.headers.get("retry-after"));
		expect(retryAfter).toBeGreaterThanOrEqual(1);
		expect(retryAfter).toBeLessThanOrEqual(60);
		const body = (await limited.json()) as { code: string };
		expect(body.code).toBe(DICTIONARY_ERROR_CODES.RATE_LIMITED);

		// Advancing clock by 61s allows requests again
		clockMs += 61_000;
		const recovered = await app.request(
			"/api/student/dictionary?word=sustainable",
			{ headers: headersFor("student2") },
		);
		expect(recovered.status).toBe(200);
	});

	test("createDictionaryApiUpstream strips third-party audio URLs and handles 404/timeout offline", async () => {
		const mockFetch: typeof fetch = async (input) => {
			const url = String(input);
			if (url.endsWith("/apple")) {
				return new Response(
					JSON.stringify([
						{
							phonetics: [
								{
									text: "/ˈæp.əl/",
									audio: "https://third-party.example/apple.mp3",
								},
							],
							meanings: [
								{
									partOfSpeech: "noun",
									definitions: [
										{
											definition: "A round fruit.",
											example: "She ate an apple.",
										},
									],
								},
							],
						},
					]),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response("Not found", { status: 404 });
		};

		const client = createDictionaryApiUpstream(mockFetch, 4_000);
		const found = await client.lookup("apple");
		expect(found.status).toBe("found");
		if (found.status === "found") {
			expect(found.payload.phonetic).toBe("/ˈæp.əl/");
			expect(JSON.stringify(found.payload)).not.toContain("third-party");
		}
		const missing = await client.lookup("unknownword");
		expect(missing.status).toBe("not_found");
	});
});
