import { fileURLToPath } from "node:url";
import { createClient, type InArgs, type InStatement } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";
import type { Db } from "../../app";
import type { MediaStore, StoredMedia } from "../media-store";
import {
	aacAdtsBytes,
	mp3Bytes,
	mp3Id3Bytes,
	mp4Bytes,
	oggBytes,
	pngBytes,
	wavBytes,
	webmBytes,
} from "../test-media-fixtures";
import {
	detectAllowedLibraryAudioMime,
	findReusableOrgVieneuAudioKey,
	normalizeLibraryAudioMime,
	proxyAllowedLibraryMedia,
	resolveAudioFileExtension,
	serveStoredVocabAudio,
} from "./vocab-media";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

const D1_MAX_LIKE_PATTERN_BYTES = 50;

function assertD1LikePatternLimit(
	sqlText: string,
	args: readonly unknown[] = [],
): void {
	for (const match of sqlText.matchAll(/\blike\s+'((?:''|[^'])*)'/gi)) {
		const rawLiteral = (match[1] ?? "").replace(/''/g, "'");
		if (Buffer.byteLength(rawLiteral, "utf8") > D1_MAX_LIKE_PATTERN_BYTES) {
			throw new Error("D1_ERROR: LIKE or GLOB pattern too complex");
		}
	}

	for (const match of sqlText.matchAll(/\blike\s+\?(\d*)/gi)) {
		const indexToken = match[1];
		let value: unknown;
		if (indexToken) {
			value = args[Number(indexToken) - 1];
		} else {
			const before = sqlText
				.slice(0, match.index ?? 0)
				.replace(/'(?:''|[^'])*'/g, "");
			const argIndex = (before.match(/\?/g) ?? []).length;
			value = args[argIndex];
		}
		if (
			typeof value === "string" &&
			Buffer.byteLength(value, "utf8") > D1_MAX_LIKE_PATTERN_BYTES
		) {
			throw new Error("D1_ERROR: LIKE or GLOB pattern too complex");
		}
	}
}

function wrapClientWithD1LikeGuard(
	client: ReturnType<typeof createClient>,
	recordedSqls: Array<{ sql: string; args: readonly unknown[] }>,
): ReturnType<typeof createClient> {
	return new Proxy(client, {
		get(target, prop, receiver) {
			if (prop === "execute") {
				return (stmtOrSql: InStatement | string, inlineArgs?: InArgs) => {
					const sqlText =
						typeof stmtOrSql === "string" ? stmtOrSql : stmtOrSql.sql;
					const rawArgs =
						typeof stmtOrSql === "string" ? inlineArgs : stmtOrSql.args;
					const args = Array.isArray(rawArgs) ? rawArgs : [];
					recordedSqls.push({ sql: sqlText, args });
					assertD1LikePatternLimit(sqlText, args);
					if (typeof stmtOrSql === "string") {
						return inlineArgs === undefined
							? target.execute(stmtOrSql)
							: target.execute(stmtOrSql, inlineArgs);
					}
					return target.execute(stmtOrSql);
				};
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

function createHeadStore(existingSizes: Record<string, number>): MediaStore {
	return {
		async put() {},
		async head(key) {
			const size = existingSizes[key];
			if (size === undefined) return null;
			return { contentType: "audio/mpeg", size };
		},
		async get() {
			return null;
		},
		async delete() {},
	};
}

function createTestMediaStore(opts?: {
	withHeadAndRange?: boolean;
}): MediaStore & {
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
} {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const withHeadAndRange = opts?.withHeadAndRange ?? false;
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
			for (const chunk of chunks) {
				combined.set(chunk, offset);
				offset += chunk.byteLength;
			}
			objects.set(key, { bytes: combined, contentType: meta.contentType });
		},
		...(withHeadAndRange
			? {
					async head(key) {
						const found = objects.get(key);
						if (!found) return null;
						return {
							contentType: found.contentType,
							size: found.bytes.byteLength,
						};
					},
				}
			: {}),
		async get(key, range): Promise<StoredMedia | null> {
			const found = objects.get(key);
			if (!found) return null;
			if (withHeadAndRange && range) {
				const clampedLength = Math.min(
					range.length,
					Math.max(0, found.bytes.byteLength - range.offset),
				);
				const slice = found.bytes.subarray(
					range.offset,
					range.offset + clampedLength,
				);
				return {
					body: new ReadableStream({
						start(controller) {
							controller.enqueue(slice);
							controller.close();
						},
					}),
					contentType: found.contentType,
					size: found.bytes.byteLength,
					range: { offset: range.offset, length: clampedLength },
				};
			}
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

describe("vocab-media audio magic bytes, proxy hardening, and org reuse", () => {
	test("detectAllowedLibraryAudioMime accepts valid audio signatures and rejects weak 2-byte sync, HTML, JSON, PNG, and HEIC", () => {
		expect(detectAllowedLibraryAudioMime(mp3Id3Bytes("resilient"))).toBe(
			"audio/mpeg",
		);
		const wavSample = wavBytes(2048);
		const mp4Sample = mp4Bytes();
		expect(detectAllowedLibraryAudioMime(mp3Bytes())).toBe("audio/mpeg");
		expect(detectAllowedLibraryAudioMime(wavSample, wavSample.byteLength)).toBe(
			"audio/wav",
		);
		expect(detectAllowedLibraryAudioMime(oggBytes())).toBe("audio/ogg");
		expect(detectAllowedLibraryAudioMime(mp4Sample, mp4Sample.byteLength)).toBe(
			"audio/mp4",
		);
		expect(detectAllowedLibraryAudioMime(webmBytes())).toBe("audio/webm");
		expect(detectAllowedLibraryAudioMime(aacAdtsBytes())).toBe("audio/aac");
		expect(
			detectAllowedLibraryAudioMime(
				new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x00]),
			),
		).toBe("audio/flac");

		// Reject weak 2-byte 0xFF 0xE0 fake sync
		expect(
			detectAllowedLibraryAudioMime(new Uint8Array([0xff, 0xe0, 0x00, 0x00])),
		).toBeNull();
		expect(
			detectAllowedLibraryAudioMime(
				new TextEncoder().encode("<html>404 Not Found</html>"),
			),
		).toBeNull();
		expect(
			detectAllowedLibraryAudioMime(new TextEncoder().encode('{"err":true}')),
		).toBeNull();
		expect(detectAllowedLibraryAudioMime(pngBytes())).toBeNull();
		expect(detectAllowedLibraryAudioMime(mp4Bytes(16, 0, "heic"))).toBeNull();
	});

	test("normalizeLibraryAudioMime and resolveAudioFileExtension map aliases cleanly", () => {
		expect(normalizeLibraryAudioMime("Audio/MP3; charset=utf-8")).toBe(
			"audio/mpeg",
		);
		expect(normalizeLibraryAudioMime("audio/x-m4a")).toBe("audio/mp4");
		expect(normalizeLibraryAudioMime("audio/x-wav")).toBe("audio/wav");
		expect(normalizeLibraryAudioMime("application/ogg")).toBe("audio/ogg");
		expect(resolveAudioFileExtension("audio/mpeg")).toBe("mp3");
		expect(resolveAudioFileExtension("audio/wav")).toBe("wav");
		expect(resolveAudioFileExtension("audio/x-m4a")).toBe("m4a");
		expect(resolveAudioFileExtension("audio/ogg")).toBe("ogg");
		expect(resolveAudioFileExtension("audio/webm")).toBe("webm");
		expect(resolveAudioFileExtension("audio/aac")).toBe("aac");
		expect(resolveAudioFileExtension("audio/flac")).toBe("flac");
	});

	test("proxyAllowedLibraryMedia normalizes audio/mp3, rejects HTML disguised as audio/mpeg, retries transient 5xx once, and serves 206/416 byte ranges", async () => {
		const validMp3 = mp3Bytes(32, 7);

		// 1) audio/mp3 -> normalized audio/mpeg + Accept-Ranges: bytes
		const resMp3 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/test.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () =>
				new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mp3" },
				}),
		});
		expect(resMp3.status).toBe(200);
		expect(resMp3.headers.get("Content-Type")).toBe("audio/mpeg");
		expect(resMp3.headers.get("Accept-Ranges")).toBe("bytes");

		// 2) HTML disguised as audio/mpeg -> rejected with 404
		const resHtml = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/broken.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () =>
				new Response("<html>404 Error</html>", {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
		});
		expect(resHtml.status).toBe(404);

		// 3) Transient 502 retries once and succeeds; 404 does NOT retry
		let retryCalls = 0;
		const resRetry = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/flaky.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () => {
				retryCalls += 1;
				if (retryCalls === 1) {
					return new Response("Bad Gateway", { status: 502 });
				}
				return new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				});
			},
		});
		expect(resRetry.status).toBe(200);
		expect(retryCalls).toBe(2);

		let notFoundCalls = 0;
		const res404 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/missing.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () => {
				notFoundCalls += 1;
				return new Response("Not Found", { status: 404 });
			},
		});
		expect(res404.status).toBe(404);
		expect(notFoundCalls).toBe(1);

		// 4) Range 206 + out-of-bounds 416
		const res206 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/range.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			rangeHeader: "bytes=4-11",
			fetchImpl: async () =>
				new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
		});
		expect(res206.status).toBe(206);
		expect(res206.headers.get("Accept-Ranges")).toBe("bytes");
		expect(res206.headers.get("Content-Range")).toBe(
			`bytes 4-11/${validMp3.byteLength}`,
		);
		expect(res206.headers.get("Content-Length")).toBe("8");
		expect(Array.from(new Uint8Array(await res206.arrayBuffer()))).toEqual(
			Array.from(validMp3.subarray(4, 12)),
		);

		const res416 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/range.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			rangeHeader: "bytes=999-1000",
			fetchImpl: async () =>
				new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
		});
		expect(res416.status).toBe(416);
		expect(res416.headers.get("Content-Range")).toBe(
			`bytes */${validMp3.byteLength}`,
		);
	});

	test("serveStoredVocabAudio supports 200/206/416 and content-type file extensions for both ranged and fallback MediaStores", async () => {
		const wavData = wavBytes(40, 9);
		for (const withHeadAndRange of [true, false]) {
			const store = createTestMediaStore({ withHeadAndRange });
			store.objects.set("vocab/org/w1/clip.wav", {
				bytes: wavData,
				contentType: "audio/x-wav",
			});

			const fullRes = await serveStoredVocabAudio({
				store,
				key: "vocab/org/w1/clip.wav",
				word: "resilient",
				notFoundCode: "AUDIO_NOT_FOUND",
			});
			expect(fullRes.status).toBe(200);
			expect(fullRes.headers.get("Accept-Ranges")).toBe("bytes");
			expect(fullRes.headers.get("Content-Type")).toBe("audio/wav");
			expect(fullRes.headers.get("Content-Disposition")).toContain(
				"resilient.wav",
			);

			const partialRes = await serveStoredVocabAudio({
				store,
				key: "vocab/org/w1/clip.wav",
				word: "resilient",
				notFoundCode: "AUDIO_NOT_FOUND",
				rangeHeader: "bytes=0-15",
			});
			expect(partialRes.status).toBe(206);
			expect(partialRes.headers.get("Accept-Ranges")).toBe("bytes");
			expect(partialRes.headers.get("Content-Range")).toBe(
				`bytes 0-15/${wavData.byteLength}`,
			);
			expect(
				Array.from(new Uint8Array(await partialRes.arrayBuffer())),
			).toEqual(Array.from(wavData.subarray(0, 16)));

			const badRangeRes = await serveStoredVocabAudio({
				store,
				key: "vocab/org/w1/clip.wav",
				word: "resilient",
				notFoundCode: "AUDIO_NOT_FOUND",
				rangeHeader: "bytes=500-600",
			});
			expect(badRangeRes.status).toBe(416);
			expect(badRangeRes.headers.get("Content-Range")).toBe(
				`bytes */${wavData.byteLength}`,
			);
		}
	});

	test("findReusableOrgVieneuAudioKey isolates org/voice/manual uploads and verifies R2 existence via head()", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema }) as unknown as Db;
		await migrate(db as never, { migrationsFolder: MIGRATIONS_DIR });

		const hitKey =
			"vocab/org-1/w-hit/vieneu-michael-550e8400-e29b-41d4-a716-446655440001.mp3";
		const staleKey =
			"vocab/org-1/w-stale/vieneu-michael-550e8400-e29b-41d4-a716-446655440002.mp3";
		const manualKey =
			"vocab/org-1/w-manual/11111111-2222-3333-4444-555555555555";
		const otherVoiceKey =
			"vocab/org-1/w-voice/vieneu-aria-550e8400-e29b-41d4-a716-446655440003.mp3";
		const otherOrgKey =
			"vocab/org-2/w-other/vieneu-michael-550e8400-e29b-41d4-a716-446655440004.mp3";

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
		await db.insert(schema.vocabDeck).values([
			{ id: "d-1", orgId: "org-1", title: "D1" },
			{ id: "d-2", orgId: "org-2", title: "D2" },
		]);
		await db.insert(schema.vocabWord).values([
			{
				id: "w-manual",
				deckId: "d-1",
				word: "resilient",
				translation: "kiên cường",
				audioKey: manualKey,
				updatedAt: new Date(5000),
			},
			{
				id: "w-voice",
				deckId: "d-1",
				word: "resilient",
				translation: "kiên cường",
				audioKey: otherVoiceKey,
				updatedAt: new Date(4000),
			},
			{
				id: "w-stale",
				deckId: "d-1",
				word: "resilient",
				translation: "kiên cường",
				audioKey: staleKey,
				updatedAt: new Date(3000),
			},
			{
				id: "w-hit",
				deckId: "d-1",
				word: "resilient (adj.)",
				translation: "kiên cường",
				audioKey: hitKey,
				updatedAt: new Date(2000),
			},
			{
				id: "w-other",
				deckId: "d-2",
				word: "sustainable",
				translation: "bền vững",
				audioKey: otherOrgKey,
				updatedAt: new Date(6000),
			},
		]);

		const store = createHeadStore({
			[hitKey]: 1024,
			[manualKey]: 1024,
			[otherVoiceKey]: 1024,
			[otherOrgKey]: 1024,
		});

		const found = await findReusableOrgVieneuAudioKey(db, store, {
			orgId: "org-1",
			voiceSlug: "michael",
			spokenText: "resilient",
		});
		expect(found).toBe(hitKey);

		const missOtherOrg = await findReusableOrgVieneuAudioKey(db, store, {
			orgId: "org-1",
			voiceSlug: "michael",
			spokenText: "sustainable",
		});
		expect(missOtherOrg).toBeNull();

		const excludedSelf = await findReusableOrgVieneuAudioKey(db, store, {
			orgId: "org-1",
			voiceSlug: "michael",
			spokenText: "resilient",
			excludeWordId: "w-hit",
		});
		expect(excludedSelf).toBeNull();

		client.close();
	});

	test("findReusableOrgVieneuAudioKey handles 36-char UUID orgId and literal %/_ orgIds without exceeding D1 50-byte LIKE limit", async () => {
		const uuidOrgId = "21a34206-9908-499c-9d55-74189143e5e5";
		const otherUuidOrgId = "99999999-8888-4777-8666-555555555555";
		const wildcardOrgId = "org-%_literal-1234567890-abcdef123456";
		const decoyOrgId = "org-XXliteral-1234567890-abcdef123456";

		expect(() =>
			assertD1LikePatternLimit(
				"SELECT 1 FROM vocab_word WHERE audio_key LIKE ? ESCAPE '\\'",
				[`vocab/${uuidOrgId}/%/vieneu-michael-%`],
			),
		).toThrow(/LIKE or GLOB pattern too complex/);

		const client = createClient({ url: "file::memory:" });
		const recordedSqls: Array<{ sql: string; args: readonly unknown[] }> = [];
		const guardedClient = wrapClientWithD1LikeGuard(client, recordedSqls);
		const db = drizzle(guardedClient, { schema }) as unknown as Db;

		try {
			await migrate(db as never, { migrationsFolder: MIGRATIONS_DIR });

			const uuidHitKey = `vocab/${uuidOrgId}/w-uuid-hit/vieneu-michael-550e8400-e29b-41d4-a716-446655440010.mp3`;
			const uuidManualKey = `vocab/${uuidOrgId}/w-uuid-manual/11111111-2222-3333-4444-555555555555`;
			const uuidOtherVoiceKey = `vocab/${uuidOrgId}/w-uuid-other-voice/vieneu-aria-550e8400-e29b-41d4-a716-446655440011.mp3`;
			const uuidWrongPrefixKey = `vocab/${otherUuidOrgId}/w-uuid-wrong-prefix/vieneu-michael-550e8400-e29b-41d4-a716-446655440012.mp3`;
			const otherOrgKey = `vocab/${otherUuidOrgId}/w-other-org/vieneu-michael-550e8400-e29b-41d4-a716-446655440013.mp3`;
			const wildHitKey = `vocab/${wildcardOrgId}/w-wild-hit/vieneu-michael-550e8400-e29b-41d4-a716-446655440014.mp3`;
			const wildDecoyKey = `vocab/${decoyOrgId}/w-wild-decoy-key/vieneu-michael-550e8400-e29b-41d4-a716-446655440015.mp3`;
			const decoyOrgKey = `vocab/${decoyOrgId}/w-decoy-org/vieneu-michael-550e8400-e29b-41d4-a716-446655440016.mp3`;

			await db.insert(schema.organization).values([
				{ id: uuidOrgId, name: "UUID Org" },
				{ id: otherUuidOrgId, name: "Other UUID Org" },
				{ id: wildcardOrgId, name: "Wildcard Org" },
				{ id: decoyOrgId, name: "Decoy Org" },
			]);
			await db.insert(schema.vocabDeck).values([
				{ id: "d-uuid", orgId: uuidOrgId, title: "UUID Deck" },
				{ id: "d-other-uuid", orgId: otherUuidOrgId, title: "Other UUID Deck" },
				{ id: "d-wild", orgId: wildcardOrgId, title: "Wildcard Deck" },
				{ id: "d-decoy", orgId: decoyOrgId, title: "Decoy Deck" },
			]);
			await db.insert(schema.vocabWord).values([
				{
					id: "w-uuid-hit",
					deckId: "d-uuid",
					word: "resilient (adj.)",
					translation: "kiên cường",
					audioKey: uuidHitKey,
					updatedAt: new Date(2000),
				},
				{
					id: "w-uuid-manual",
					deckId: "d-uuid",
					word: "manual-only",
					translation: "thủ công",
					audioKey: uuidManualKey,
					updatedAt: new Date(5000),
				},
				{
					id: "w-uuid-other-voice",
					deckId: "d-uuid",
					word: "aria-only",
					translation: "giọng khác",
					audioKey: uuidOtherVoiceKey,
					updatedAt: new Date(4000),
				},
				{
					id: "w-uuid-wrong-prefix",
					deckId: "d-uuid",
					word: "wrong-prefix",
					translation: "sai org",
					audioKey: uuidWrongPrefixKey,
					updatedAt: new Date(4500),
				},
				{
					id: "w-other-org",
					deckId: "d-other-uuid",
					word: "cross-org-word",
					translation: "khác org",
					audioKey: otherOrgKey,
					updatedAt: new Date(6000),
				},
				{
					id: "w-wild-hit",
					deckId: "d-wild",
					word: "meticulous",
					translation: "tỉ mỉ",
					audioKey: wildHitKey,
					updatedAt: new Date(3000),
				},
				{
					id: "w-wild-decoy-key",
					deckId: "d-wild",
					word: "decoy-match",
					translation: "mồi nhử",
					audioKey: wildDecoyKey,
					updatedAt: new Date(3500),
				},
				{
					id: "w-decoy-org",
					deckId: "d-decoy",
					word: "only-decoy",
					translation: "chỉ decoy",
					audioKey: decoyOrgKey,
					updatedAt: new Date(3600),
				},
			]);

			const store = createHeadStore({
				[uuidHitKey]: 1024,
				[uuidManualKey]: 1024,
				[uuidOtherVoiceKey]: 1024,
				[uuidWrongPrefixKey]: 1024,
				[otherOrgKey]: 1024,
				[wildHitKey]: 1024,
				[wildDecoyKey]: 1024,
				[decoyOrgKey]: 1024,
			});

			recordedSqls.length = 0;

			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: uuidOrgId,
					voiceSlug: "michael",
					spokenText: "resilient",
				}),
			).toBe(uuidHitKey);
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: uuidOrgId,
					voiceSlug: "michael",
					spokenText: "cross-org-word",
				}),
			).toBeNull();
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: uuidOrgId,
					voiceSlug: "michael",
					spokenText: "manual-only",
				}),
			).toBeNull();
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: uuidOrgId,
					voiceSlug: "michael",
					spokenText: "aria-only",
				}),
			).toBeNull();
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: uuidOrgId,
					voiceSlug: "michael",
					spokenText: "wrong-prefix",
				}),
			).toBeNull();
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: wildcardOrgId,
					voiceSlug: "michael",
					spokenText: "meticulous",
				}),
			).toBe(wildHitKey);
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: wildcardOrgId,
					voiceSlug: "michael",
					spokenText: "decoy-match",
				}),
			).toBeNull();
			expect(
				await findReusableOrgVieneuAudioKey(db, store, {
					orgId: wildcardOrgId,
					voiceSlug: "michael",
					spokenText: "only-decoy",
				}),
			).toBeNull();

			expect(recordedSqls.length).toBeGreaterThan(0);
			expect(recordedSqls.every((q) => !/\blike\b/i.test(q.sql))).toBe(true);
			expect(recordedSqls.some((q) => /instr\(/i.test(q.sql))).toBe(true);
		} finally {
			client.close();
		}
	});
});
