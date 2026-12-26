import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type {
	PlacementContent,
	PlacementPublishIssue,
	PlacementSnapshot,
	PlacementTeacherStateResponse,
} from "@teacher-os/api/placement-test-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import {
	buildApp,
	type Db,
	enforceDeclaredSize,
	type MediaByteRange,
	type MediaStore,
	type ServerApp,
} from "../app";
import { mp3Bytes, mp3Id3Bytes } from "../lib/test-media-fixtures";

const CORS_ORIGIN = "http://localhost:8001";
const PROFILE_ORIGIN = "http://localhost:8005";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
interface MemoryMediaStore {
	store: MediaStore;
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
}

function createMemoryMediaStore(): MemoryMediaStore {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const store: MediaStore = {
		async put(key, body, { contentType, size }) {
			const counted = enforceDeclaredSize(body, size);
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
			const bytes = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				bytes.set(chunk, offset);
				offset += chunk.byteLength;
			}
			objects.set(key, { bytes, contentType });
		},
		async get(key, range?: MediaByteRange) {
			const found = objects.get(key);
			if (!found) return null;
			const slice = range
				? found.bytes.subarray(range.offset, range.offset + range.length)
				: found.bytes;
			return {
				body: new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(slice);
						controller.close();
					},
				}),
				contentType: found.contentType,
				size: found.bytes.byteLength,
				...(range ? { range } : {}),
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { store, objects };
}

function makeContent(audioId: string | null): PlacementContent {
	return {
		bands: [
			{
				min: 0,
				max: 49,
				cefr: "A1",
				course: "comm-1",
				displayCourse: "Communication English Level 1",
				advice: "Học từ Lesson 1.",
			},
			{
				min: 50,
				max: 100,
				cefr: "B1",
				course: "comm-2",
				displayCourse: "Communication English Level 2",
				advice: "Học tiếp Level 2.",
			},
		],
		parts: [
			{
				id: "listening",
				title: "Listening",
				clips: [
					{
						id: "clip-la",
						partLabel: "Part 1",
						instruction: "Listen and choose.",
						title: "Đoạn nghe 1",
						notesTitle: "",
						transcript: "",
						audioId,
						maxPlays: 2,
						level: "A2",
						questions: [
							{
								id: "l-01",
								type: "mcq",
								level: "A2",
								prompt: "Where is the speaker?",
								options: ["Library", "Station", "Park"],
								answer: 0,
							},
						],
					},
				],
			},
			{
				id: "vocab-grammar",
				title: "Grammar & Vocabulary",
				questions: [
					{
						id: "vg-01",
						kind: "grammar",
						level: "A1",
						prompt: "She ______ to school every morning.",
						options: ["go", "goes", "going", "went"],
						answer: 1,
					},
				],
			},
			{
				id: "reading",
				title: "Reading",
				passages: [
					{
						id: "ra",
						partLabel: "Part 1",
						kind: "sign",
						instruction: "Choose.",
						title: "POOL",
						body: "POOL CLOSED MONDAY",
						questions: [
							{
								id: "r-a1",
								level: "A1",
								prompt: "",
								options: ["Open daily", "Closed Monday", "Free"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "writing",
				title: "Writing",
				promptTitle: "Email to a friend",
				promptBody: "Write an email to a friend.",
				minWords: 50,
				maxWords: 80,
			},
			{
				id: "speaking",
				title: "Speaking",
				tasks: [
					{
						id: "s-01",
						partLabel: "Part 1",
						level: "A1",
						prompt: "What is your name?",
						prepSeconds: 5,
						answerSeconds: 20,
					},
				],
			},
		],
	};
}
describe("placement-test teacher routes (#515 phase 2)", () => {
	let db: Db;
	let app: ServerApp;
	let memoryStore: MemoryMediaStore;
	let bgTasks: Promise<unknown>[];

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;
		memoryStore = createMemoryMediaStore();
		bgTasks = [];

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Cô Mỹ" },
			{ id: "org-2", name: "Org khác" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-teacher",
				name: "Cô Mỹ",
				email: "my@test.local",
				role: "teacher",
			},
			{
				id: "u-org2",
				name: "Cô Hoa",
				email: "hoa@test.local",
				role: "teacher",
			},
			{
				id: "u-ta",
				name: "Trợ giảng",
				email: "ta@test.local",
				role: "teacher",
			},
			{
				id: "u-ct",
				name: "GV đứng lớp",
				email: "ct@test.local",
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-1", orgId: "org-1", userId: "u-teacher", role: "teacher" },
			{ id: "m-2", orgId: "org-2", userId: "u-org2", role: "teacher" },
			{ id: "m-3", orgId: "org-1", userId: "u-ta", role: "ta" },
			{
				id: "m-4",
				orgId: "org-1",
				userId: "u-ct",
				role: "class_teacher",
			},
		]);

		app = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGIN,
			leadOrgId: "org-1",
			leadOrigins: [PROFILE_ORIGIN],
			getLibraryAudioStore: () => memoryStore.store,
			runInBackground: (p) => {
				bgTasks.push(p);
			},
			authHandler: async () => new Response("not used", { status: 404 }),
			getSessionUser: async (headers) => {
				const tag = headers.get("x-test-user");
				if (tag === "teacher-1") {
					return { userId: "u-teacher", userName: "Cô Mỹ", role: "teacher" };
				}
				if (tag === "teacher-2") {
					return { userId: "u-org2", userName: "Cô Hoa", role: "teacher" };
				}
				if (tag === "ta-1") {
					return { userId: "u-ta", userName: "Trợ giảng", role: "teacher" };
				}
				if (tag === "ct-1") {
					return { userId: "u-ct", userName: "GV đứng lớp", role: "teacher" };
				}
				return null;
			},
		});
	});

	async function uploadSampleAudio(
		userHeader = "teacher-1",
		content = "seed-audio",
	) {
		const bytes = mp3Id3Bytes(content);
		const res = await app.request("/api/placement-test/audio", {
			method: "PUT",
			headers: {
				"x-test-user": userHeader,
				origin: CORS_ORIGIN,
				"content-type": "audio/mpeg",
				"content-length": String(bytes.byteLength),
				"x-file-name": encodeURIComponent("clip-1.mp3"),
			},
			body: bytes,
		});
		expect(res.status).toBe(200);
		return (await res.json()) as {
			audioId: string;
			name: string;
			size: number;
			type: string;
		};
	}

	test("chặn ta, class_teacher và request thiếu Origin hợp lệ với 403", async () => {
		for (const userTag of ["ta-1", "ct-1"]) {
			const getRes = await app.request("/api/placement-test", {
				headers: { "x-test-user": userTag },
			});
			expect(getRes.status).toBe(403);

			const putRes = await app.request("/api/placement-test/draft", {
				method: "PUT",
				headers: {
					"x-test-user": userTag,
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({ revision: 0, content: makeContent(null) }),
			});
			expect(putRes.status).toBe(403);
		}

		const badOriginRes = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: "https://evil.example",
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 0, content: makeContent(null) }),
		});
		expect(badOriginRes.status).toBe(403);
	});

	test("CAS: hai PUT cùng revision (kể cả revision = 0) thì cái sau nhận 409; publish sai revision nhận 409", async () => {
		const firstSave = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 0, content: makeContent(null) }),
		});
		expect(firstSave.status).toBe(200);
		expect(await firstSave.json()).toEqual({ revision: 1, dirty: true });

		const duplicateZero = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 0, content: makeContent(null) }),
		});
		expect(duplicateZero.status).toBe(409);

		const secondSave = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1, content: makeContent(null) }),
		});
		expect(secondSave.status).toBe(200);
		expect(await secondSave.json()).toEqual({ revision: 2, dirty: true });

		const staleSave = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1, content: makeContent(null) }),
		});
		expect(staleSave.status).toBe(409);

		const stalePublish = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1 }),
		});
		expect(stalePublish.status).toBe(409);
	});

	test("lưu nháp sau khi phát hành không làm đổi response công khai và bật lại dirty = true", async () => {
		const { audioId } = await uploadSampleAudio("teacher-1");
		const contentV1 = makeContent(audioId);

		const save1 = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 0, content: contentV1 }),
		});
		expect(save1.status).toBe(200);

		const pub1 = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1 }),
		});
		expect(pub1.status).toBe(200);
		const pubJson = await pub1.json();
		expect(pubJson).toMatchObject({
			publishedVersion: 1,
			revision: 1,
			dirty: false,
		});

		const stateAfterPub = (await (
			await app.request("/api/placement-test", {
				headers: { "x-test-user": "teacher-1" },
			})
		).json()) as PlacementTeacherStateResponse;
		expect(stateAfterPub.dirty).toBe(false);
		expect(stateAfterPub.isLeadOrg).toBe(true);

		const editedDraft = makeContent(audioId);
		editedDraft.parts[1].questions[0]!.prompt = "Câu hỏi chỉ mới lưu nháp";
		const save2 = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1, content: editedDraft }),
		});
		expect(save2.status).toBe(200);

		const publicRes = await app.request("/public/placement-test", {
			headers: { origin: PROFILE_ORIGIN },
		});
		expect(publicRes.status).toBe(200);
		const publicSnapshot = (await publicRes.json()) as PlacementSnapshot;
		expect(publicSnapshot.version).toBe(1);
		expect(publicSnapshot.parts[1].questions[0]?.prompt).toBe(
			"She ______ to school every morning.",
		);

		const stateAfterEdit = (await (
			await app.request("/api/placement-test", {
				headers: { "x-test-user": "teacher-1" },
			})
		).json()) as PlacementTeacherStateResponse;
		expect(stateAfterEdit.dirty).toBe(true);
	});

	test("cô lập đa org: teacher org-2 không đọc được và không publish được audio của org-1; GET audio có CORP same-site", async () => {
		const { audioId } = await uploadSampleAudio("teacher-1", "secret-org1-mp3");

		const ownAudioRes = await app.request(
			`/api/placement-test/audio/${audioId}`,
			{
				headers: { "x-test-user": "teacher-1" },
			},
		);
		expect(ownAudioRes.status).toBe(200);
		expect(ownAudioRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(new Uint8Array(await ownAudioRes.arrayBuffer())).toEqual(
			mp3Id3Bytes("secret-org1-mp3"),
		);

		const otherOrgRead = await app.request(
			`/api/placement-test/audio/${audioId}`,
			{
				headers: { "x-test-user": "teacher-2" },
			},
		);
		expect(otherOrgRead.status).toBe(404);

		// Org 2 cố gắn audioId của Org 1 vào nháp và publish -> 422
		await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-2",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 0, content: makeContent(audioId) }),
		});
		const crossOrgPublish = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-2",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1 }),
		});
		expect(crossOrgPublish.status).toBe(422);
		const body = (await crossOrgPublish.json()) as {
			issues: PlacementPublishIssue[];
		};
		expect(body.issues).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ path: "parts.0.clips.0.audioId" }),
			]),
		);
	});

	test("publish thiếu ngưỡng trả 422 kèm issues; dọn rác D11 giữ audio đang tham chiếu hoặc mới hơn 24h", async () => {
		const { audioId: publishedAudioId } = await uploadSampleAudio(
			"teacher-1",
			"published-audio",
		);
		const { audioId: recentOrphanId } = await uploadSampleAudio(
			"teacher-1",
			"recent-orphan",
		);
		const { audioId: oldOrphanId } = await uploadSampleAudio(
			"teacher-1",
			"old-orphan",
		);

		const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
		await db
			.update(schema.placementTestAudio)
			.set({ createdAt: twoDaysAgo })
			.where(eq(schema.placementTestAudio.id, oldOrphanId));
		await db
			.update(schema.placementTestAudio)
			.set({ createdAt: twoDaysAgo })
			.where(eq(schema.placementTestAudio.id, publishedAudioId));

		// Nháp có ngưỡng sai (không kết thúc ở 100%) -> 422
		const badContent = makeContent(publishedAudioId);
		badContent.bands = [
			{
				min: 0,
				max: 50,
				cefr: "A1",
				course: "comm-1",
				displayCourse: "Level 1",
				advice: "",
			},
		];
		await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 0, content: badContent }),
		});
		const badPub = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 1 }),
		});
		expect(badPub.status).toBe(422);

		// Sửa lại ngưỡng đúng và publish -> dọn oldOrphanId, giữ publishedAudioId và recentOrphanId
		await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				revision: 1,
				content: makeContent(publishedAudioId),
			}),
		});
		const okPub = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ revision: 2 }),
		});
		expect(okPub.status).toBe(200);
		await Promise.all(bgTasks);

		const remainingRows = await db
			.select({ id: schema.placementTestAudio.id })
			.from(schema.placementTestAudio)
			.where(eq(schema.placementTestAudio.orgId, "org-1"));
		const remainingIds = remainingRows.map((r) => r.id).sort();
		expect(remainingIds).toEqual([publishedAudioId, recentOrphanId].sort());
	});

	test("upload validates filename extension and magic bytes before storing (#681)", async () => {
		const htmlBytes = new TextEncoder().encode(
			"<!doctype html><html><script>alert(1)</script></html>",
		);
		const cases: Array<{
			name: string;
			type: string;
			bytes: Uint8Array;
			status: number;
			length?: string;
		}> = [
			{
				name: "payload.html",
				type: "audio/mpeg",
				bytes: htmlBytes,
				status: 415,
			},
			{
				name: "spoof.mp3",
				type: "audio/mpeg",
				bytes: htmlBytes,
				status: 415,
			},
			{
				name: "id3-html.mp3",
				type: "audio/mpeg",
				bytes: new TextEncoder().encode(
					"ID3\x04<html><script>alert(1)</script>",
				),
				status: 415,
			},
			{
				name: "utf16.mp3",
				type: "audio/mpeg",
				bytes: new Uint8Array([0xff, 0xfe, 0x20, 0x00, 0x3c, 0x00, 0x68, 0x00]),
				status: 415,
			},
			{
				name: "big.mp3",
				type: "audio/mpeg",
				bytes: mp3Bytes(150, 2),
				status: 400,
				length: "300",
			},
		];

		const before = await db
			.select({ id: schema.placementTestAudio.id })
			.from(schema.placementTestAudio);
		for (const item of cases) {
			const res = await app.request("/api/placement-test/audio", {
				method: "PUT",
				headers: {
					"x-test-user": "teacher-1",
					origin: CORS_ORIGIN,
					"content-type": item.type,
					"content-length": String(item.length ?? item.bytes.byteLength),
					"x-file-name": encodeURIComponent(item.name),
				},
				body: item.bytes,
			});
			expect(res.status, item.name).toBe(item.status);
			await expect(res.json()).resolves.toMatchObject(
				item.status === 415
					? { code: "UNSUPPORTED_AUDIO_TYPE" }
					: { code: "INVALID_AUDIO" },
			);
		}
		const after = await db
			.select({ id: schema.placementTestAudio.id })
			.from(schema.placementTestAudio);
		expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
	});

	test("tương thích ngược: draft v1 lưu sẵn trong DB vẫn đọc lên dạng 5 phần qua GET /api/placement-test", async () => {
		const legacyDraft = {
			bands: [
				{ min: 0, max: 1, cefr: "A1", course: "foundation-core" },
				{ min: 2, max: 2, cefr: "B1", course: "comm-2" },
			],
			parts: [
				{
					id: "vocab-grammar",
					title: "Vocab + Grammar",
					questions: [
						{
							id: "vg-01",
							kind: "grammar",
							level: "A1",
							prompt: "Legacy prompt",
							options: ["a", "b", "c", "d"],
							answer: 0,
						},
					],
				},
				{
					id: "listening",
					title: "Listening",
					clips: [
						{
							id: "clip-1",
							audioId: null,
							maxPlays: 2,
							level: "A2",
							title: "Legacy clip",
							questions: [
								{
									id: "l-01",
									level: "A2",
									prompt: "Legacy listening",
									options: ["1", "2", "3", "4"],
									answer: 1,
								},
							],
						},
					],
				},
			],
		};

		await db.insert(schema.placementTest).values({
			orgId: "org-1",
			draft: JSON.stringify(legacyDraft),
			published: null,
			revision: 3,
			publishedVersion: 0,
			updatedAt: new Date(),
		});

		const res = await app.request("/api/placement-test", {
			headers: { "x-test-user": "teacher-1" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as PlacementTeacherStateResponse;
		expect(body.draft?.parts.map((p) => p.id)).toEqual([
			"listening",
			"vocab-grammar",
			"reading",
			"writing",
			"speaking",
		]);
		expect(body.draft?.parts[2]?.passages).toHaveLength(6);
		expect(body.draft?.parts[3]?.promptTitle).toBe("Email to a friend");
		expect(body.draft?.parts[4]?.tasks).toHaveLength(8);
		expect(body.draft?.bands[1]?.max).toBe(100);
	});

	test("Speaking task audioId kiểm tra cô lập đa org khi publish và giữ audio qua dọn rác mồ côi", async () => {
		const org1Listening = await uploadSampleAudio("teacher-1", "listening-1");
		const org1Speaking = await uploadSampleAudio("teacher-1", "speaking-1");
		const org2Audio = await uploadSampleAudio("teacher-2", "org2-speaking");

		const foreignDraft = makeContent(org1Listening.audioId);
		foreignDraft.parts[4].tasks[0] = {
			...foreignDraft.parts[4].tasks[0]!,
			audioId: org2Audio.audioId,
		};

		await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				revision: 0,
				content: foreignDraft,
			}),
		});

		const rejectForeign = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				revision: 1,
			}),
		});
		expect(rejectForeign.status).toBe(422);
		const rejectBody = (await rejectForeign.json()) as {
			issues: Array<{ path: string; message: string }>;
		};
		expect(rejectBody.issues).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "parts.4.tasks.0.audioId",
				}),
			]),
		);

		// Tạo 1 file audio mồ côi cũ (> 24h) để chắc chắn chỉ audio Speaking được giữ lại.
		const orphan = await uploadSampleAudio("teacher-1", "old-orphan");
		await db
			.update(schema.placementTestAudio)
			.set({ createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) })
			.where(eq(schema.placementTestAudio.id, orphan.audioId));

		const validDraft = makeContent(org1Listening.audioId);
		validDraft.parts[4].tasks[0] = {
			...validDraft.parts[4].tasks[0]!,
			audioId: org1Speaking.audioId,
		};

		const saveValidRes = await app.request("/api/placement-test/draft", {
			method: "PUT",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				revision: 1,
				content: validDraft,
			}),
		});
		expect(saveValidRes.status).toBe(200);

		const okPub = await app.request("/api/placement-test/publish", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				revision: 2,
			}),
		});
		expect(okPub.status).toBe(200);
		const [publishedRow] = await db
			.select({ published: schema.placementTest.published })
			.from(schema.placementTest)
			.where(eq(schema.placementTest.orgId, "org-1"));
		const publishedJson = JSON.parse(publishedRow?.published ?? "{}") as {
			parts: [
				unknown,
				unknown,
				unknown,
				unknown,
				{ tasks: Array<{ src?: string }> },
			];
		};
		expect(publishedJson.parts[4].tasks[0]?.src).toBe(
			`/public/placement-test/audio/${org1Speaking.audioId}`,
		);

		const remainingOrg1 = await db
			.select({ id: schema.placementTestAudio.id })
			.from(schema.placementTestAudio)
			.where(eq(schema.placementTestAudio.orgId, "org-1"));
		expect(remainingOrg1.map((r) => r.id).sort()).toEqual(
			[org1Listening.audioId, org1Speaking.audioId].sort(),
		);
	});

	test("isLeadOrg phân giải theo active TEACHER_EMAILS org khi LEAD_ORG_ID lệch sang org QA khác (#742)", async () => {
		await db.insert(schema.organization).values({
			id: "org-qa-legacy",
			name: "QA Legacy Org",
		});

		const driftApp = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGIN,
			leadOrgId: "org-qa-legacy",
			teacherEmails: ["my@test.local", "hoa@test.local"],
			leadOrigins: [PROFILE_ORIGIN],
			getLibraryAudioStore: () => memoryStore.store,
			authHandler: async () => new Response("not used", { status: 404 }),
			getSessionUser: async (headers) => {
				const tag = headers.get("x-test-user");
				if (tag === "teacher-1") {
					return {
						userId: "u-teacher",
						userName: "Cô Mỹ",
						email: "my@test.local",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (tag === "teacher-2") {
					return {
						userId: "u-org2",
						userName: "Cô Hoa",
						email: "hoa@test.local",
						emailVerified: true,
						role: "teacher",
					};
				}
				return null;
			},
		});

		const teacher1Res = await driftApp.request("/api/placement-test", {
			headers: { "x-test-user": "teacher-1" },
		});
		expect(teacher1Res.status).toBe(200);
		const teacher1State =
			(await teacher1Res.json()) as PlacementTeacherStateResponse;
		expect(teacher1State.isLeadOrg).toBe(true);

		// teacher-2 thuộc org-2 nên vẫn nhận isLeadOrg = false vì không phải active org.
		const teacher2Res = await driftApp.request("/api/placement-test", {
			headers: { "x-test-user": "teacher-2" },
		});
		expect(teacher2Res.status).toBe(200);
		const teacher2State =
			(await teacher2Res.json()) as PlacementTeacherStateResponse;
		expect(teacher2State.isLeadOrg).toBe(false);
	});
});
