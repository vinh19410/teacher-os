import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import { LIBRARY_AUDIO_MAX_BYTES } from "@teacher-os/api/library-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../../app";
import { listAssignmentPrompts } from "../../lib/assignments/assignment-service";
import { MediaSizeMismatchError, type MediaStore } from "../../lib/media-store";
import { mp3Bytes, wavBytes } from "../../lib/test-media-fixtures";
import type { SessionUser } from "../../session";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);
const ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";

function makeMemoryStore() {
	const objects = new Map<
		string,
		{ bytes: Uint8Array; contentType: string; etag: string }
	>();
	let seq = 0;
	const store: MediaStore = {
		async put(key, body, meta) {
			const bytes = new Uint8Array(await new Response(body).arrayBuffer());
			if (meta.size !== bytes.byteLength) {
				throw new MediaSizeMismatchError(meta.size);
			}
			seq += 1;
			objects.set(key, {
				bytes,
				contentType: meta.contentType,
				etag: `"etag-${seq}"`,
			});
		},
		async head(key) {
			const obj = objects.get(key);
			if (!obj) return null;
			return {
				contentType: obj.contentType,
				size: obj.bytes.byteLength,
				etag: obj.etag,
			};
		},
		async get(key, range) {
			const obj = objects.get(key);
			if (!obj) return null;
			if (range) {
				const slice = obj.bytes.slice(
					range.offset,
					range.offset + range.length,
				);
				return {
					body: new Response(slice).body as ReadableStream<Uint8Array>,
					contentType: obj.contentType,
					size: obj.bytes.byteLength,
					range: { offset: range.offset, length: slice.byteLength },
					etag: obj.etag,
				};
			}
			return {
				body: new Response(obj.bytes).body as ReadableStream<Uint8Array>,
				contentType: obj.contentType,
				size: obj.bytes.byteLength,
				etag: obj.etag,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { objects, store };
}

describe("Listening assignment audio upload, stream, repair, duplicate & GC", () => {
	let db: Db;
	let app: ServerApp;
	let appNoStore: ServerApp;
	let objects: Map<
		string,
		{ bytes: Uint8Array; contentType: string; etag: string }
	>;
	const backgroundJobs: Promise<unknown>[] = [];

	const sessionFor = async (headers: Headers): Promise<SessionUser | null> => {
		const who = headers.get("x-test-user");
		if (who === "teacher-a") {
			return { userId: "t-a", userName: "Cô A", role: "teacher" };
		}
		if (who === "teacher-b") {
			return { userId: "t-b", userName: "Thầy B", role: "teacher" };
		}
		if (who === "ta-a") {
			return { userId: "ta-a", userName: "Trợ giảng A", role: "teacher" };
		}
		if (who === "student-a") {
			return {
				userId: "u-st-a",
				userName: "Học viên A",
				email: "student-a@test.local",
				emailVerified: true,
				role: "student",
			};
		}
		return null;
	};

	async function drainBackground() {
		while (backgroundJobs.length > 0) {
			const batch = backgroundJobs.splice(0, backgroundJobs.length);
			await Promise.allSettled(batch);
		}
	}

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const drizzleDb = drizzle(client, { schema });
		await migrate(drizzleDb, { migrationsFolder: MIGRATIONS_DIR });
		db = drizzleDb as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-a", name: "Org A" },
			{ id: "org-b", name: "Org B" },
		]);
		await db.insert(schema.user).values([
			{ id: "t-a", name: "Cô A", email: "ta@test.local", role: "teacher" },
			{ id: "t-b", name: "Thầy B", email: "tb@test.local", role: "teacher" },
			{
				id: "ta-a",
				name: "Trợ giảng A",
				email: "taa@test.local",
				role: "teacher",
			},
			{
				id: "u-st-a",
				name: "Học viên A",
				email: "student-a@test.local",
				role: "student",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "mem-a", orgId: "org-a", userId: "t-a", role: "teacher" },
			{ id: "mem-b", orgId: "org-b", userId: "t-b", role: "teacher" },
			{ id: "mem-ta", orgId: "org-a", userId: "ta-a", role: "ta" },
		]);
		await db.insert(schema.student).values({
			id: "st-a",
			orgId: "org-a",
			name: "Học viên A",
			email: "student-a@test.local",
			phone: "0901111111",
		});
		await db.insert(schema.classTable).values({
			id: "cls-a",
			orgId: "org-a",
			name: "Listening Class A",
			level: "IELTS 6.5",
			mode: "Online",
			schedule: "T2 & T4 19:00–20:30",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});
		await db.insert(schema.enrollment).values({
			id: "enr-a",
			orgId: "org-a",
			classId: "cls-a",
			studentId: "st-a",
			status: "active",
		});

		const mem = makeMemoryStore();
		objects = mem.objects;

		app = buildApp({
			getDb: () => db,
			corsOrigin: [ORIGIN, STUDENT_ORIGIN],
			getLibraryAudioStore: () => mem.store,
			getSessionUser: sessionFor,
			authHandler: () => new Response("ok"),
			runInBackground: (promise) => {
				backgroundJobs.push(promise);
			},
		});
		appNoStore = buildApp({
			getDb: () => db,
			corsOrigin: [ORIGIN, STUDENT_ORIGIN],
			getSessionUser: sessionFor,
			authHandler: () => new Response("ok"),
		});
	});

	function uploadAudio(
		targetApp: ServerApp,
		opts: {
			bytes: Uint8Array;
			contentType: string;
			fileName: string;
			user?: "teacher-a" | "teacher-b" | "ta-a" | "none";
			origin?: string;
			contentLength?: string | null;
		},
	) {
		const headers = new Headers({
			"Content-Type": opts.contentType,
			"X-File-Name": encodeURIComponent(opts.fileName),
			Origin: opts.origin ?? ORIGIN,
		});
		const user = opts.user ?? "teacher-a";
		if (user !== "none") {
			headers.set("x-test-user", user);
		}
		if (opts.contentLength === undefined) {
			headers.set("Content-Length", String(opts.bytes.byteLength));
		} else if (opts.contentLength !== null) {
			headers.set("Content-Length", opts.contentLength);
		}
		return targetApp.request("/api/assignments/audio", {
			method: "PUT",
			headers,
			body: opts.bytes,
		});
	}

	function teacherJson(
		path: string,
		method: "POST" | "PATCH" | "DELETE" | "GET",
		body?: unknown,
		user: "teacher-a" | "teacher-b" = "teacher-a",
	) {
		const headers = new Headers({
			"x-test-user": user,
			Origin: ORIGIN,
		});
		if (body !== undefined) {
			headers.set("Content-Type", "application/json");
		}
		return app.request(path, {
			method,
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
		});
	}

	function baseListeningBody(overrides: Record<string, unknown> = {}) {
		return {
			skill: "listening",
			part: "s1",
			type: "form",
			title: "Listening Audio Test",
			band: "7.0",
			source: "Cam 18",
			prompt: "",
			passage: "",
			intro: "<p>Complete the notes below.</p>",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [
				{ stem: "Name: ____", opts: null, answer: "Taylor", alts: "" },
			],
			optionBank: [],
			note: "",
			status: "ready",
			...overrides,
		};
	}

	test("PUT /api/assignments/audio validates auth, role, origin, store, sizes, MIME, extensions, and magic bytes", async () => {
		const validMp3 = mp3Bytes(128, 3);
		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
					user: "none",
				})
			).status,
		).toBe(401);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
					user: "ta-a",
				})
			).status,
		).toBe(403);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
					origin: "https://evil.example.com",
				})
			).status,
		).toBe(403);

		expect(
			(
				await uploadAudio(appNoStore, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
				})
			).status,
		).toBe(503);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
					contentLength: null,
				})
			).status,
		).toBe(411);

		expect(
			(
				await uploadAudio(app, {
					bytes: new Uint8Array(0),
					contentType: "audio/mpeg",
					fileName: "a.mp3",
				})
			).status,
		).toBe(400);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
					contentLength: String(LIBRARY_AUDIO_MAX_BYTES + 1),
				})
			).status,
		).toBe(413);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "video/mp4",
					fileName: "a.mp4",
				})
			).status,
		).toBe(415);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.wav",
				})
			).status,
		).toBe(415);

		expect(
			(
				await uploadAudio(app, {
					bytes: new TextEncoder().encode("<html>not-an-mp3</html>"),
					contentType: "audio/mpeg",
					fileName: "spoof.mp3",
				})
			).status,
		).toBe(415);

		expect(
			(
				await uploadAudio(app, {
					bytes: validMp3,
					contentType: "audio/mpeg",
					fileName: "a.mp3",
					contentLength: String(validMp3.byteLength + 10),
				})
			).status,
		).toBe(400);

		const wavSample = wavBytes(1678, 5);
		const wavRes = await uploadAudio(app, {
			bytes: wavSample,
			contentType: "audio/wav",
			fileName: "track 1.wav",
		});
		expect(wavRes.status).toBe(201);
		const wavBody = (await wavRes.json()) as {
			audioFileId: string;
			audioName: string;
			contentType: string;
			sizeBytes: number;
		};
		expect(wavBody.audioFileId).toMatch(/^[0-9a-f-]{36}\.wav$/);
		expect(wavBody.audioName).toBe("track 1.wav");
		expect(wavBody.contentType).toBe("audio/wav");
		expect(wavBody.sizeBytes).toBe(wavSample.byteLength);
		expect(objects.has(`assignment-audio/org-a/${wavBody.audioFileId}`)).toBe(
			true,
		);
	});

	test("GET /api/assignments/audio/:fileId streams 200, Range 206, ETag 304, security headers, and blocks traversal/IDOR", async () => {
		const mp3 = mp3Bytes(256, 7);
		const upRes = await uploadAudio(app, {
			bytes: mp3,
			contentType: "audio/mpeg",
			fileName: "lesson-1.mp3",
			user: "teacher-a",
		});
		expect(upRes.status).toBe(201);
		const { audioFileId } = (await upRes.json()) as { audioFileId: string };

		const fullRes = await app.request(`/api/assignments/audio/${audioFileId}`, {
			headers: { "x-test-user": "teacher-a" },
		});
		expect(fullRes.status).toBe(200);
		expect(fullRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(fullRes.headers.get("referrer-policy")).toBe("no-referrer");
		expect(fullRes.headers.get("cache-control")).toBe("private, no-store");
		expect(fullRes.headers.get("vary")).toContain("Cookie");
		const etag = fullRes.headers.get("etag");
		expect(etag).toBeTruthy();
		expect(new Uint8Array(await fullRes.arrayBuffer())).toEqual(mp3);

		const notMod = await app.request(`/api/assignments/audio/${audioFileId}`, {
			headers: {
				"x-test-user": "teacher-a",
				"If-None-Match": etag ?? "",
			},
		});
		expect(notMod.status).toBe(304);

		const ranged = await app.request(`/api/assignments/audio/${audioFileId}`, {
			headers: {
				"x-test-user": "teacher-a",
				Range: "bytes=10-49",
			},
		});
		expect(ranged.status).toBe(206);
		expect(ranged.headers.get("content-range")).toBe(
			`bytes 10-49/${mp3.byteLength}`,
		);
		expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(
			mp3.slice(10, 50),
		);

		const badTraversal = await app.request(
			"/api/assignments/audio/..%2Fsecret.mp3",
			{ headers: { "x-test-user": "teacher-a" } },
		);
		expect(badTraversal.status).toBe(400);

		const crossOrg = await app.request(
			`/api/assignments/audio/${audioFileId}`,
			{ headers: { "x-test-user": "teacher-b" } },
		);
		expect(crossOrg.status).toBe(404);
	});

	test("create prompt with audioFileId persists audioKey, omits audioKey from snapshot, streams Range/304, and streams to student", async () => {
		const mp3 = mp3Bytes(300, 9);
		const upRes = await uploadAudio(app, {
			bytes: mp3,
			contentType: "audio/mpeg",
			fileName: "part1-real.mp3",
		});
		expect(upRes.status).toBe(201);
		const { audioFileId } = (await upRes.json()) as { audioFileId: string };

		// Name-only ready listening prompt is rejected (400)
		const nameOnlyRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({ audioName: "fake-name-only.mp3" }),
		);
		expect(nameOnlyRes.status).toBe(400);

		// Missing audioFileId in R2 store is rejected (400)
		const missingObjRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				audioName: "missing.mp3",
				audioFileId: "00000000-0000-0000-0000-000000000000.mp3",
			}),
		);
		expect(missingObjRes.status).toBe(400);

		// Valid create with audioFileId
		const createRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				title: "Real Audio Listening",
				audioName: "part1-real.mp3",
				audioFileId,
			}),
		);
		expect(createRes.status).toBe(201);
		const { id: promptId } = (await createRes.json()) as { id: string };

		// Snapshot sets hasAudio: true and NEVER exposes audioKey
		const snapRes = await teacherJson("/api/kernel", "GET");
		expect(snapRes.status).toBe(200);
		const snap = (await snapRes.json()) as KernelSnapshot;
		const snapRow = snap.assignmentPrompts.find((p) => p.id === promptId);
		expect(snapRow?.hasAudio).toBe(true);
		expect(snapRow?.audioName).toBe("part1-real.mp3");
		expect(Object.hasOwn(snapRow ?? {}, "audioKey")).toBe(false);

		// Teacher prompt audio stream supports Range (206) and ETag (304)
		const promptStream = await teacherJson(
			`/api/assignments/prompts/${promptId}/audio`,
			"GET",
		);
		expect(promptStream.status).toBe(200);
		expect(new Uint8Array(await promptStream.arrayBuffer())).toEqual(mp3);
		const promptEtag = promptStream.headers.get("etag") ?? "";

		const promptRange = await app.request(
			`/api/assignments/prompts/${promptId}/audio`,
			{
				headers: { "x-test-user": "teacher-a", Range: "bytes=0-99" },
			},
		);
		expect(promptRange.status).toBe(206);
		expect(new Uint8Array(await promptRange.arrayBuffer())).toEqual(
			mp3.slice(0, 100),
		);

		const prompt304 = await app.request(
			`/api/assignments/prompts/${promptId}/audio`,
			{
				headers: { "x-test-user": "teacher-a", "If-None-Match": promptEtag },
			},
		);
		expect(prompt304.status).toBe(304);

		// Assign to class & verify student quiz detail + audio stream
		const assignRes = await teacherJson(
			"/api/classes/cls-a/assignments",
			"POST",
			{
				promptId,
				due: "2099-12-20",
				note: "",
				studentIds: ["st-a"],
			},
		);
		expect(assignRes.status).toBe(201);
		const { id: assignmentId } = (await assignRes.json()) as { id: string };
		await drainBackground();

		const studentQuiz = await app.request(
			`/api/student/assignments/${assignmentId}/quiz`,
			{
				headers: { "x-test-user": "student-a", Origin: STUDENT_ORIGIN },
			},
		);
		expect(studentQuiz.status).toBe(200);
		const studentQuizBody = (await studentQuiz.json()) as {
			hasAudio?: boolean;
			audioName?: string;
		};
		expect(studentQuizBody.hasAudio).toBe(true);
		expect(studentQuizBody.audioName).toBe("part1-real.mp3");

		const studentAudio = await app.request(
			`/api/student/assignments/${assignmentId}/audio`,
			{
				headers: { "x-test-user": "student-a", Origin: STUDENT_ORIGIN },
			},
		);
		expect(studentAudio.status).toBe(200);
		expect(studentAudio.headers.get("content-type")).toBe("audio/mpeg");
		expect(new Uint8Array(await studentAudio.arrayBuffer())).toEqual(mp3);
	});

	test("listAssignmentPrompts computes hasAudio from audioKey/audioUrl, never audioName alone", async () => {
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "p-list-broken",
				orgId: "org-a",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "form",
				title: "Broken Only Name",
				band: "7.0",
				prompt: "",
				audioName: "ghost.mp3",
				audioUrl: "",
				audioKey: null,
				questions: JSON.stringify([
					{ stem: "Q1 ____", opts: null, answer: "x", alts: "" },
				]),
				status: "ready",
			},
			{
				id: "p-list-real",
				orgId: "org-a",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "form",
				title: "Real Key Prompt",
				band: "7.0",
				prompt: "",
				audioName: "real.mp3",
				audioUrl: "",
				audioKey: "assignment-audio/org-a/real-key.mp3",
				questions: JSON.stringify([
					{ stem: "Q1 ____", opts: null, answer: "x", alts: "" },
				]),
				status: "ready",
			},
		]);

		const listed = await listAssignmentPrompts(db, "org-a", {
			skill: "listening",
			limit: 50,
			offset: 0,
		});
		expect(
			listed.items.find((item) => item.id === "p-list-broken")?.hasAudio,
		).toBe(false);
		expect(
			listed.items.find((item) => item.id === "p-list-real")?.hasAudio,
		).toBe(true);
	});

	test("repairs legacy missing-audio prompt even with existing quiz_attempt, locks other content, and locks once real audio exists", async () => {
		const brokenPromptId = "p-broken-attempt";
		const brokenAssignId = "ca-broken-attempt";
		await db.insert(schema.assignmentPrompt).values({
			id: brokenPromptId,
			orgId: "org-a",
			task: "task2",
			genre: "",
			skill: "listening",
			part: "s1",
			type: "form",
			title: "Legacy Broken Listening",
			band: "6.5",
			prompt: "",
			intro: "<p>Original intro</p>",
			audioName: "legacy-missing.mp3",
			audioUrl: "",
			audioKey: null,
			questions: JSON.stringify([
				{ stem: "Caller: ____", opts: null, answer: "John", alts: "" },
			]),
			status: "ready",
		});
		await db.insert(schema.classAssignment).values({
			id: brokenAssignId,
			orgId: "org-a",
			classId: "cls-a",
			promptId: brokenPromptId,
			title: "Legacy Broken Listening",
			due: "2099-12-20",
		});
		await db.insert(schema.classAssignmentTarget).values({
			id: "cat-broken",
			orgId: "org-a",
			assignmentId: brokenAssignId,
			studentId: "st-a",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qa-broken",
			orgId: "org-a",
			assignmentId: brokenAssignId,
			studentId: "st-a",
			mode: "assignment",
			questionsSnapshot: JSON.stringify([
				{ stem: "Caller: ____", opts: null, answer: "John", alts: "" },
			]),
			answers: "{}",
		});

		const repairBytes = mp3Bytes(192, 11);
		const up1 = await uploadAudio(app, {
			bytes: repairBytes,
			contentType: "audio/mpeg",
			fileName: "repaired.mp3",
		});
		const { audioFileId: repairFileId } = (await up1.json()) as {
			audioFileId: string;
		};

		// Changing audioName alone without audioFileId still returns 409 CONTENT_LOCKED
		const nameOnlyPatch = await teacherJson(
			`/api/assignments/prompts/${brokenPromptId}`,
			"PATCH",
			{ audioName: "renamed.mp3" },
		);
		expect(nameOnlyPatch.status).toBe(409);
		await expect(nameOnlyPatch.json()).resolves.toMatchObject({
			code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
		});

		// Repair + changing intro simultaneously still returns 409 CONTENT_LOCKED
		const repairPlusContent = await teacherJson(
			`/api/assignments/prompts/${brokenPromptId}`,
			"PATCH",
			{
				audioFileId: repairFileId,
				audioName: "repaired.mp3",
				intro: "<p>Tampered intro</p>",
			},
		);
		expect(repairPlusContent.status).toBe(409);
		await expect(repairPlusContent.json()).resolves.toMatchObject({
			code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
		});

		// Repairing audioFileId + audioName only succeeds (200)
		const repairOk = await teacherJson(
			`/api/assignments/prompts/${brokenPromptId}`,
			"PATCH",
			{
				audioFileId: repairFileId,
				audioName: "repaired.mp3",
			},
		);
		expect(repairOk.status).toBe(200);

		const studentQuizAfter = await app.request(
			`/api/student/assignments/${brokenAssignId}/quiz`,
			{
				headers: { "x-test-user": "student-a", Origin: STUDENT_ORIGIN },
			},
		);
		expect(studentQuizAfter.status).toBe(200);
		await expect(studentQuizAfter.json()).resolves.toMatchObject({
			hasAudio: true,
			audioName: "repaired.mp3",
		});

		const studentAudioAfter = await app.request(
			`/api/student/assignments/${brokenAssignId}/audio`,
			{
				headers: { "x-test-user": "student-a", Origin: STUDENT_ORIGIN },
			},
		);
		expect(studentAudioAfter.status).toBe(200);
		expect(new Uint8Array(await studentAudioAfter.arrayBuffer())).toEqual(
			repairBytes,
		);

		// Once real audio exists, replacing or clearing audio is locked (409)
		const up2 = await uploadAudio(app, {
			bytes: mp3Bytes(96, 12),
			contentType: "audio/mpeg",
			fileName: "second.mp3",
		});
		const { audioFileId: secondFileId } = (await up2.json()) as {
			audioFileId: string;
		};

		const replaceLocked = await teacherJson(
			`/api/assignments/prompts/${brokenPromptId}`,
			"PATCH",
			{
				audioFileId: secondFileId,
				audioName: "second.mp3",
			},
		);
		expect(replaceLocked.status).toBe(409);

		const clearLocked = await teacherJson(
			`/api/assignments/prompts/${brokenPromptId}`,
			"PATCH",
			{
				audioFileId: null,
				audioName: "",
			},
		);
		expect(clearLocked.status).toBe(409);
	});

	test("copyAudioFromPromptId duplicates audioKey/audioName and R2 ref-count GC deletes only when ref-count hits 0", async () => {
		const origBytes = mp3Bytes(144, 15);
		const upOrig = await uploadAudio(app, {
			bytes: origBytes,
			contentType: "audio/mpeg",
			fileName: "shared-source.mp3",
		});
		const { audioFileId } = (await upOrig.json()) as { audioFileId: string };
		const expectedKey = `assignment-audio/org-a/${audioFileId}`;

		const srcRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				title: "Source Prompt",
				audioName: "shared-source.mp3",
				audioFileId,
				status: "draft",
			}),
		);
		expect(srcRes.status).toBe(201);
		const { id: srcId } = (await srcRes.json()) as { id: string };

		// Cross-org copyAudioFromPromptId is rejected (400)
		const crossOrgCopy = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				title: "Stolen Copy",
				copyAudioFromPromptId: srcId,
				status: "draft",
			}),
			"teacher-b",
		);
		expect(crossOrgCopy.status).toBe(400);

		// Same-org duplicate shares R2 audioKey
		const dupRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				title: "Source Prompt (bản sao)",
				copyAudioFromPromptId: srcId,
				status: "draft",
			}),
		);
		expect(dupRes.status).toBe(201);
		const { id: dupId } = (await dupRes.json()) as { id: string };

		const [dupRow] = await db
			.select({
				audioKey: schema.assignmentPrompt.audioKey,
				audioName: schema.assignmentPrompt.audioName,
			})
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, dupId));
		expect(dupRow?.audioKey).toBe(expectedKey);
		expect(dupRow?.audioName).toBe("shared-source.mp3");

		// Delete draft source -> R2 object stays because dupId still references it
		const delSrc = await teacherJson(
			`/api/assignments/prompts/${srcId}`,
			"DELETE",
		);
		expect(delSrc.status).toBe(200);
		await drainBackground();
		expect(objects.has(expectedKey)).toBe(true);

		// Delete draft duplicate -> ref-count hits 0 -> R2 object is deleted
		const delDup = await teacherJson(
			`/api/assignments/prompts/${dupId}`,
			"DELETE",
		);
		expect(delDup.status).toBe(200);
		await drainBackground();
		expect(objects.has(expectedKey)).toBe(false);

		// Unmanaged key (library/...) is NEVER deleted by draft deletion
		const unmanagedKey = "library/lt-shared/s1/seed.mp3";
		objects.set(unmanagedKey, {
			bytes: mp3Bytes(64, 1),
			contentType: "audio/mpeg",
			etag: '"seed-1"',
		});
		await db.insert(schema.assignmentPrompt).values({
			id: "p-unmanaged-draft",
			orgId: "org-a",
			task: "task2",
			genre: "",
			skill: "listening",
			part: "s1",
			type: "form",
			title: "Unmanaged Draft",
			band: "7.0",
			prompt: "",
			audioName: "seed.mp3",
			audioUrl: "",
			audioKey: unmanagedKey,
			questions: JSON.stringify([
				{ stem: "Q1 ____", opts: null, answer: "x", alts: "" },
			]),
			status: "draft",
		});
		const delUnmanaged = await teacherJson(
			"/api/assignments/prompts/p-unmanaged-draft",
			"DELETE",
		);
		expect(delUnmanaged.status).toBe(200);
		await drainBackground();
		expect(objects.has(unmanagedKey)).toBe(true);
	});

	test("replacing R2 audioKey with external audioUrl clears audioKey, cleans up R2 ref-count, and enforces content lock", async () => {
		const externalUrl = "https://www.listenaminute.com/a/airports.mp3";
		const firstMp3 = mp3Bytes(160, 17);
		const up1 = await uploadAudio(app, {
			bytes: firstMp3,
			contentType: "audio/mpeg",
			fileName: "r2-first.mp3",
		});
		expect(up1.status).toBe(201);
		const { audioFileId: firstFileId } = (await up1.json()) as {
			audioFileId: string;
		};
		const oldKey = `assignment-audio/org-a/${firstFileId}`;
		expect(objects.has(oldKey)).toBe(true);

		const createRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				title: "Switch Audio To URL",
				audioName: "r2-first.mp3",
				audioFileId: firstFileId,
				status: "ready",
			}),
		);
		expect(createRes.status).toBe(201);
		const { id: promptId } = (await createRes.json()) as { id: string };
		expect(objects.has(oldKey)).toBe(true);

		// Regression guard: audioUrl: "" without audioFileId must preserve existing audioKey
		const emptyUrlPatch = await teacherJson(
			`/api/assignments/prompts/${promptId}`,
			"PATCH",
			{
				title: "Renamed Only",
				audioUrl: "",
			},
		);
		expect(emptyUrlPatch.status).toBe(200);
		await drainBackground();
		const [afterEmptyPatch] = await db
			.select({
				audioKey: schema.assignmentPrompt.audioKey,
				audioUrl: schema.assignmentPrompt.audioUrl,
			})
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, promptId));
		expect(afterEmptyPatch?.audioKey).toBe(oldKey);
		expect(objects.has(oldKey)).toBe(true);

		// Switching from R2 audioKey to external audioUrl clears audioKey & cleans up R2 object
		const switchRes = await teacherJson(
			`/api/assignments/prompts/${promptId}`,
			"PATCH",
			{
				audioUrl: externalUrl,
			},
		);
		expect(switchRes.status).toBe(200);
		await drainBackground();
		const [afterSwitch] = await db
			.select({
				audioKey: schema.assignmentPrompt.audioKey,
				audioUrl: schema.assignmentPrompt.audioUrl,
			})
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, promptId));
		expect(afterSwitch?.audioKey).toBeNull();
		expect(afterSwitch?.audioUrl).toBe(externalUrl);
		expect(objects.has(oldKey)).toBe(false);

		// Content lock prevents replacing R2 audioKey with external audioUrl when quiz_attempt exists
		const secondMp3 = mp3Bytes(160, 19);
		const up2 = await uploadAudio(app, {
			bytes: secondMp3,
			contentType: "audio/mpeg",
			fileName: "r2-locked.mp3",
		});
		expect(up2.status).toBe(201);
		const { audioFileId: secondFileId } = (await up2.json()) as {
			audioFileId: string;
		};
		const secondKey = `assignment-audio/org-a/${secondFileId}`;

		const createLockedRes = await teacherJson(
			"/api/assignments/prompts",
			"POST",
			baseListeningBody({
				title: "Locked Switch Audio To URL",
				audioName: "r2-locked.mp3",
				audioFileId: secondFileId,
				status: "ready",
			}),
		);
		expect(createLockedRes.status).toBe(201);
		const { id: lockedPromptId } = (await createLockedRes.json()) as {
			id: string;
		};

		await db.insert(schema.classAssignment).values({
			id: "ca-lock-url",
			orgId: "org-a",
			classId: "cls-a",
			promptId: lockedPromptId,
			title: "Locked Switch Audio To URL",
			due: "2099-12-20",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qa-lock-url",
			orgId: "org-a",
			assignmentId: "ca-lock-url",
			studentId: "st-a",
			mode: "assignment",
			questionsSnapshot: JSON.stringify([
				{ stem: "Name: ____", opts: null, answer: "Taylor", alts: "" },
			]),
			answers: "{}",
		});

		const lockedSwitchRes = await teacherJson(
			`/api/assignments/prompts/${lockedPromptId}`,
			"PATCH",
			{
				audioUrl: externalUrl,
			},
		);
		expect(lockedSwitchRes.status).toBe(409);
		await expect(lockedSwitchRes.json()).resolves.toMatchObject({
			code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
		});
		await drainBackground();

		const [afterLocked] = await db
			.select({
				audioKey: schema.assignmentPrompt.audioKey,
				audioUrl: schema.assignmentPrompt.audioUrl,
			})
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, lockedPromptId));
		expect(afterLocked?.audioKey).toBe(secondKey);
		expect(afterLocked?.audioUrl).toBe("");
		expect(objects.has(secondKey)).toBe(true);
	});
});
