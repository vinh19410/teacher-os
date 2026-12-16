import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type QuizAttemptDetail,
	type QuizAttemptSummary,
	SPEAKING_AUDIO_MAX_BYTES,
	type StudentQuizDetail,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import {
	buildApp,
	type Db,
	enforceDeclaredSize,
	type MediaStore,
	type ServerApp,
} from "../app";
import {
	aacAdtsBytes,
	m4aFtypBytes,
	movLegacyWideMdatBytes,
	movQtFtypBytes,
	mp3Bytes,
	mp4Bytes,
	oggBytes,
	wavBytes,
	webmBytes,
} from "../lib/test-media-fixtures";
import type { SessionUser } from "../session";

const CORS_ORIGINS = ["http://localhost:8003"];
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
const OWNER = { "x-test-user": "google-verified" };

/** Store Map trong bộ nhớ — đọc hết stream để khoá hành vi "body phải tới
 * R2 nguyên vẹn" (không middleware nào được đọc mất stream upload). */
function createMemoryMediaStore() {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	/** Chạy sau khi object đã ghi, trước khi handler CAS — ép race tất định. */
	const hooks: { afterPut: (() => Promise<void>) | null } = { afterPut: null };
	const store: MediaStore = {
		async put(key, body, { contentType, size }) {
			const counted = enforceDeclaredSize(body, size);
			const bytes = new Uint8Array(
				await new Response(counted.stream).arrayBuffer(),
			);
			objects.set(key, { bytes, contentType });
			const afterPut = hooks.afterPut;
			hooks.afterPut = null;
			if (afterPut) await afterPut();
		},
		async get(key) {
			const object = objects.get(key);
			if (!object) return null;
			return {
				body: new Response(object.bytes).body as ReadableStream<Uint8Array>,
				contentType: object.contentType,
				size: object.bytes.byteLength,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { store, objects, hooks };
}

const sessionFor = async (headers: Headers): Promise<SessionUser | null> => {
	const userKey = headers.get("x-test-user");
	if (userKey === "google-verified") {
		return {
			userId: "u-1",
			userName: "Minh Tran",
			email: "minh@gmail.com",
			emailVerified: true,
			role: "student",
		};
	}
	if (userKey === "ambiguous") {
		return {
			userId: "u-amb",
			userName: "Trung",
			email: "trung@test.local",
			emailVerified: true,
			role: "student",
		};
	}
	return null;
};

describe("student speaking media (/api/student/attempts/:id/media)", () => {
	let app: ServerApp;
	let appWithoutStore: ServerApp;
	/** App có db chạy hook ngay trước câu UPDATE kế tiếp — ép race tất định
	 * giữa bước đọc và CAS của handler. */
	let racingApp: ServerApp;
	let beforeNextUpdate: (() => Promise<void>) | null = null;
	let libsql: Db;
	const memory = createMemoryMediaStore();
	const background: Promise<unknown>[] = [];

	/** Đợi mọi việc xoá bù trừ chạy qua runInBackground. */
	const settle = async () => {
		await Promise.all(background.splice(0));
	};

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql
			.insert(schema.organization)
			.values({ id: "org-1", name: "Academy 1" });
		await libsql.insert(schema.student).values([
			{
				id: "student-1",
				orgId: "org-1",
				name: "Minh Tran",
				email: "minh@gmail.com",
				phone: "0901234567",
			},
			{
				id: "student-amb-1",
				orgId: "org-1",
				name: "Trung A",
				email: "trung@test.local",
				phone: "0901111111",
			},
		]);
		await libsql.insert(schema.classTable).values({
			id: "class-1",
			orgId: "org-1",
			name: "IELTS Foundation",
			level: "IELTS 5.0–6.0",
			mode: "Online",
			schedule: "T2 & T5 18:30–20:00",
			sessionsDone: 0,
			sessionsTotal: 20,
			status: "active",
		});
		await libsql.insert(schema.enrollment).values({
			id: "enr-1",
			orgId: "org-1",
			classId: "class-1",
			studentId: "student-1",
			status: "active",
		});
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "prompt-speaking",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "speaking",
				part: "part2",
				type: "place",
				title: "Speaking Part 2",
				intro: "<p>Ghi âm một lần.</p>",
				prompt: "",
				passage: "",
				cueTopic: "a place you like to visit",
				cuePoints: "where it is\nwhy you like it",
				questions: "[]",
				optionBank: "[]",
				note: "<p>Nói tự nhiên, không đọc giấy.</p>",
				status: "ready",
			},
			{
				id: "prompt-reading",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "info",
				title: "Reading",
				prompt: "Read.",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "A", alts: "", pin: null },
				]),
				optionBank: "[]",
				note: "<p>Đáp án câu 1 là A — chỉ lộ sau khi nộp.</p>",
				status: "ready",
			},
		]);
		const assignments: Array<[string, string]> = [
			["ca-s1", "prompt-speaking"],
			["ca-s2", "prompt-speaking"],
			["ca-s3", "prompt-speaking"],
			["ca-s4", "prompt-speaking"],
			["ca-s5", "prompt-speaking"],
			["ca-s6", "prompt-speaking"],
			["ca-s7", "prompt-speaking"],
			["ca-r1", "prompt-reading"],
		];
		for (const [id, promptId] of assignments) {
			await libsql.insert(schema.classAssignment).values({
				id,
				orgId: "org-1",
				classId: "class-1",
				promptId,
				title: `Quiz ${id}`,
				due: "2099-01-10",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: `cat-${id}`,
				orgId: "org-1",
				assignmentId: id,
				studentId: "student-1",
				submittedAt: null,
			});
		}

		const baseDeps = {
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		};
		app = buildApp({
			...baseDeps,
			getMediaStore: () => memory.store,
			runInBackground: (promise) => {
				background.push(promise);
			},
		});
		appWithoutStore = buildApp(baseDeps);
		const racingDb = new Proxy(libsql, {
			get(target, prop, receiver) {
				const hook = beforeNextUpdate;
				if (prop !== "update" || hook === null) {
					return Reflect.get(target, prop, receiver);
				}
				beforeNextUpdate = null;
				type Update = ReturnType<Db["update"]>;
				return (table: Parameters<Db["update"]>[0]) => ({
					set: (values: Parameters<Update["set"]>[0]) => ({
						where: (
							where: Parameters<ReturnType<Update["set"]>["where"]>[0],
						) => ({
							returning: async (fields: Record<string, never>) => {
								await hook();
								return target
									.update(table)
									.set(values)
									.where(where)
									.returning(fields);
							},
						}),
					}),
				});
			},
		});
		racingApp = buildApp({
			...baseDeps,
			getDb: () => racingDb,
			getMediaStore: () => memory.store,
			runInBackground: (promise) => {
				background.push(promise);
			},
		});
	});

	/** Start hoặc resume (200) attempt của lượt giao — idempotent như route. */
	async function startAttempt(assignmentId: string): Promise<string> {
		const res = await app.request(
			`/api/student/assignments/${assignmentId}/quiz/start`,
			{
				method: "POST",
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "application/json",
				},
				body: "{}",
			},
		);
		expect([200, 201]).toContain(res.status);
		return ((await res.json()) as { attemptId: string }).attemptId;
	}

	async function putMedia(
		attemptId: string,
		body: Uint8Array,
		overrides: Record<string, string | null> = {},
		target: ServerApp = app,
	): Promise<Response> {
		const headers: Record<string, string> = {
			...OWNER,
			Origin: STUDENT_ORIGIN,
			"Content-Type": "audio/mpeg",
			"Content-Length": String(body.byteLength),
			"X-File-Name": encodeURIComponent("bài nói part2.mp3"),
		};
		for (const [name, value] of Object.entries(overrides)) {
			if (value === null) delete headers[name];
			else headers[name] = value;
		}
		return target.request(`/api/student/attempts/${attemptId}/media`, {
			method: "PUT",
			headers,
			body,
		});
	}

	async function deleteMedia(attemptId: string): Promise<Response> {
		return app.request(`/api/student/attempts/${attemptId}/media`, {
			method: "DELETE",
			headers: { ...OWNER, Origin: STUDENT_ORIGIN },
		});
	}

	async function getMedia(attemptId: string): Promise<Response> {
		return app.request(`/api/student/attempts/${attemptId}/media`, {
			headers: OWNER,
		});
	}

	async function submit(attemptId: string): Promise<Response> {
		return app.request(`/api/student/attempts/${attemptId}/submit`, {
			method: "POST",
			headers: {
				...OWNER,
				Origin: STUDENT_ORIGIN,
				"Content-Type": "application/json",
			},
			body: "{}",
		});
	}

	async function targetSubmittedAt(assignmentId: string) {
		const [row] = await libsql
			.select({ submittedAt: schema.classAssignmentTarget.submittedAt })
			.from(schema.classAssignmentTarget)
			.where(
				and(
					eq(schema.classAssignmentTarget.assignmentId, assignmentId),
					eq(schema.classAssignmentTarget.studentId, "student-1"),
				),
			);
		return row?.submittedAt ?? null;
	}

	test("speaking media upload, replace, play back and submit", async () => {
		const attemptId = await startAttempt("ca-s1");

		const first = await putMedia(attemptId, mp3Bytes(2048, 1));
		expect(first.status).toBe(200);
		const firstBody = (await first.json()) as {
			media: { name: string; type: string; size: number; uploadedAt: string };
		};
		expect(firstBody.media).toMatchObject({
			name: "bài nói part2.mp3",
			type: "audio/mpeg",
			size: 2048,
		});
		expect(Number.isNaN(Date.parse(firstBody.media.uploadedAt))).toBe(false);

		// Resume: take payload trả attempt.media (không lộ object key).
		const take = await app.request("/api/student/assignments/ca-s1/quiz", {
			headers: OWNER,
		});
		const takeBody = (await take.json()) as StudentQuizDetail;
		expect(takeBody.attempt?.media).toMatchObject({ size: 2048 });
		expect(JSON.stringify(takeBody)).not.toContain("quiz-media/");
		// "Hướng dẫn thêm" của giáo viên là hướng dẫn cho học viên ở Speaking.
		expect(takeBody.note).toBe("<p>Nói tự nhiên, không đọc giấy.</p>");

		// Thay file: key mới, object cũ bị xoá → store chỉ còn 1 object.
		const replacedBytes = m4aFtypBytes(3000, 7);
		const replaced = await putMedia(attemptId, replacedBytes, {
			"Content-Type": "audio/mp4",
			"X-File-Name": "answer-v2.m4a",
		});
		expect(replaced.status).toBe(200);
		await settle();
		expect(memory.objects.size).toBe(1);

		const played = await getMedia(attemptId);
		expect(played.status).toBe(200);
		expect(played.headers.get("content-type")).toBe("audio/mp4");
		expect(played.headers.get("x-content-type-options")).toBe("nosniff");
		expect(played.headers.get("content-security-policy")).toContain("sandbox");
		expect(played.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(played.headers.get("cache-control")).toBe("private, no-store");
		expect(played.headers.get("content-disposition")).toContain(
			"filename*=UTF-8''answer-v2.m4a",
		);
		const playedBytes = new Uint8Array(await played.arrayBuffer());
		expect(playedBytes).toEqual(replacedBytes);

		const submitted = await submit(attemptId);
		expect(submitted.status).toBe(200);
		expect(await targetSubmittedAt("ca-s1")).not.toBeNull();

		const summary = await app.request(`/api/student/attempts/${attemptId}`, {
			headers: OWNER,
		});
		const summaryBody = (await summary.json()) as QuizAttemptSummary;
		expect(summaryBody.skill).toBe("speaking");
		expect(summaryBody.media).toMatchObject({
			name: "answer-v2.m4a",
			type: "audio/mp4",
			size: 3000,
		});
		expect(summaryBody.totalCount).toBe(0);

		const detail = await app.request(
			`/api/student/attempts/${attemptId}/detail`,
			{ headers: OWNER },
		);
		const detailBody = (await detail.json()) as QuizAttemptDetail;
		expect(detailBody.skill).toBe("speaking");
		expect(detailBody.media?.name).toBe("answer-v2.m4a");

		// Sau nộp: vẫn phát lại được, nhưng không thay/xoá được nữa.
		expect((await getMedia(attemptId)).status).toBe(200);
		const lateDelete = await deleteMedia(attemptId);
		expect(lateDelete.status).toBe(409);
		expect(await lateDelete.json()).toMatchObject({
			code: "ATTEMPT_SUBMITTED",
		});
	});

	test("speaking submit without media is rejected and never stamps the assignment target", async () => {
		const attemptId = await startAttempt("ca-s2");

		for (let round = 0; round < 2; round += 1) {
			const res = await submit(attemptId);
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({
				error: "media required",
				code: "MEDIA_REQUIRED",
			});
		}
		// Nhánh self-heal của submit không được chạy khi attempt còn in_progress.
		expect(await targetSubmittedAt("ca-s2")).toBeNull();

		expect((await putMedia(attemptId, mp3Bytes(100, 2))).status).toBe(200);
		const removed = await deleteMedia(attemptId);
		expect(removed.status).toBe(200);
		await settle();
		expect(
			[...memory.objects.keys()].some((key) => key.includes(attemptId)),
		).toBe(false);
		expect((await submit(attemptId)).status).toBe(400);

		// DELETE idempotent khi đã không còn file.
		expect((await deleteMedia(attemptId)).status).toBe(200);
		expect((await getMedia(attemptId)).status).toBe(404);

		const [attempt] = await libsql
			.select({ status: schema.quizAttempt.status })
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, attemptId));
		expect(attempt?.status).toBe("in_progress");
	});

	test("media upload guards reject before anything is stored", async () => {
		const attemptId = await startAttempt("ca-s3");
		const readingAttempt = await startAttempt("ca-r1");
		const before = memory.objects.size;
		const body = mp3Bytes(64, 3);

		const cases: Array<{
			name: string;
			res: () => Response | Promise<Response>;
			status: number;
			error?: string;
		}> = [
			{
				name: "missing Content-Length",
				res: () =>
					app.request(`/api/student/attempts/${attemptId}/media`, {
						method: "PUT",
						headers: {
							...OWNER,
							Origin: STUDENT_ORIGIN,
							"Content-Type": "audio/mpeg",
							"X-File-Name": "a.mp3",
						},
						body: new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(body);
								controller.close();
							},
						}),
						duplex: "half",
						// workers-types không khai báo duplex (Node undici cần cho
						// stream body) — cast hẹp chỉ tại điểm xây request test.
					} as RequestInit & { duplex: "half" }),
				status: 411,
				error: "length required",
			},
			{
				name: "empty body",
				res: () => putMedia(attemptId, new Uint8Array(0)),
				status: 400,
				error: "empty file",
			},
			{
				name: "declared size above 25MB",
				res: () =>
					putMedia(attemptId, body, {
						"Content-Length": String(SPEAKING_AUDIO_MAX_BYTES + 1),
					}),
				status: 413,
				error: "payload too large",
			},
			{
				name: "non-media content type",
				res: () =>
					putMedia(attemptId, body, { "Content-Type": "application/pdf" }),
				status: 415,
				error: "unsupported media type",
			},
			{
				name: "missing file name",
				res: () => putMedia(attemptId, body, { "X-File-Name": null }),
				status: 400,
				error: "invalid file name",
			},
			{
				name: "malformed URI file name",
				res: () => putMedia(attemptId, body, { "X-File-Name": "%E0%A4%A" }),
				status: 400,
				error: "invalid file name",
			},
			{
				name: "non-speaking paper",
				res: () => putMedia(readingAttempt, body),
				status: 400,
				error: "media not allowed",
			},
			{
				name: "same-org other student",
				res: () => putMedia(attemptId, body, { "x-test-user": "ambiguous" }),
				status: 404,
			},
			{
				name: "foreign origin",
				res: () =>
					putMedia(attemptId, body, { Origin: "https://evil.example" }),
				status: 403,
				error: "origin not allowed",
			},
			{
				name: "body longer than declared Content-Length",
				res: () =>
					putMedia(attemptId, mp3Bytes(20, 1), { "Content-Length": "10" }),
				status: 400,
				error: "size mismatch",
			},
		];

		for (const testCase of cases) {
			const res = await testCase.res();
			expect(res.status, testCase.name).toBe(testCase.status);
			if (testCase.error) {
				expect(
					((await res.json()) as { error: string }).error,
					testCase.name,
				).toBe(testCase.error);
			}
			await settle();
			expect(memory.objects.size, testCase.name).toBe(before);
		}
	});

	test("upload after submit is 409 ATTEMPT_SUBMITTED and leaves no object", async () => {
		const attemptId = await startAttempt("ca-s4");
		expect((await putMedia(attemptId, mp3Bytes(10, 1))).status).toBe(200);
		expect((await submit(attemptId)).status).toBe(200);
		await settle();
		const before = memory.objects.size;

		const late = await putMedia(attemptId, mp3Bytes(10, 2));
		expect(late.status).toBe(409);
		expect(await late.json()).toEqual({
			error: "attempt already submitted",
			code: "ATTEMPT_SUBMITTED",
		});
		await settle();
		expect(memory.objects.size).toBe(before);

		// Double submit sau khi đã nộp vẫn idempotent.
		expect((await submit(attemptId)).status).toBe(200);
	});

	test("reading summary reports its skill and no media", async () => {
		const [attempt] = await libsql
			.select({ id: schema.quizAttempt.id })
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.assignmentId, "ca-r1"));
		const attemptId = attempt?.id ?? "";
		expect((await submit(attemptId)).status).toBe(200);
		const summary = await app.request(`/api/student/attempts/${attemptId}`, {
			headers: OWNER,
		});
		const body = (await summary.json()) as QuizAttemptSummary;
		expect(body.skill).toBe("reading");
		expect(body.media).toBeNull();
		expect(body.totalCount).toBe(1);
	});

	test("media routes return 503 without a media store", async () => {
		const attemptId = await startAttempt("ca-s3");
		const put = await putMedia(attemptId, mp3Bytes(5, 1), {}, appWithoutStore);
		expect(put.status).toBe(503);
		const del = await appWithoutStore.request(
			`/api/student/attempts/${attemptId}/media`,
			{ method: "DELETE", headers: { ...OWNER, Origin: STUDENT_ORIGIN } },
		);
		expect(del.status).toBe(503);
		const get = await appWithoutStore.request(
			`/api/student/attempts/${attemptId}/media`,
			{ headers: OWNER },
		);
		expect(get.status).toBe(503);
	});

	test("unauthenticated media requests return 401", async () => {
		for (const method of ["PUT", "DELETE", "GET"]) {
			const res = await app.request("/api/student/attempts/any/media", {
				method,
				headers:
					method === "GET"
						? {}
						: { Origin: STUDENT_ORIGIN, "Content-Type": "audio/mpeg" },
				...(method === "PUT" ? { body: mp3Bytes(4, 1) } : {}),
			});
			expect(res.status, method).toBe(401);
		}
	});

	test("POST/PATCH to a media path still go through the JSON guard", async () => {
		for (const method of ["POST", "PATCH"]) {
			const res = await app.request("/api/student/attempts/any/media", {
				method,
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "text/plain",
				},
				body: "hello",
			});
			expect(res.status, method).toBe(415);
		}
	});

	test("CORS preflight allows media upload headers for PUT and DELETE", async () => {
		for (const method of ["PUT", "DELETE"]) {
			const res = await app.request("/api/student/attempts/x/media", {
				method: "OPTIONS",
				headers: {
					Origin: STUDENT_ORIGIN,
					"Access-Control-Request-Method": method,
					"Access-Control-Request-Headers":
						"content-type,x-file-name,x-student-org-id",
				},
			});
			expect(res.headers.get("access-control-allow-origin")).toBe(
				STUDENT_ORIGIN,
			);
			const allowHeaders = (
				res.headers.get("access-control-allow-headers") ?? ""
			).toLowerCase();
			expect(allowHeaders).toContain("x-file-name");
			expect(allowHeaders).toContain("content-type");
			expect(allowHeaders).toContain("x-student-org-id");
			expect(res.headers.get("access-control-allow-methods")).toContain(method);
		}
	});

	test("PUT that loses the CAS to a concurrent change returns MEDIA_CONFLICT and discards its object", async () => {
		const attemptId = await startAttempt("ca-s5");
		expect((await putMedia(attemptId, mp3Bytes(10, 1))).status).toBe(200);
		await settle();
		const keysBefore = new Set(memory.objects.keys());

		// Tab khác thay file đúng lúc request này đã ghi object nhưng chưa CAS.
		memory.hooks.afterPut = async () => {
			await libsql
				.update(schema.quizAttempt)
				.set({ mediaKey: `quiz-media/org-1/${attemptId}/other-tab` })
				.where(eq(schema.quizAttempt.id, attemptId));
		};
		const res = await putMedia(attemptId, mp3Bytes(10, 9), {
			"X-File-Name": "late.mp3",
		});
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({
			error: "media changed",
			code: "MEDIA_CONFLICT",
		});
		await settle();
		// Object của request thua bị xoá; object cũ (DB đã rời đi) giữ nguyên
		// cho job đối chiếu — không có object mới nào sót lại.
		expect(new Set(memory.objects.keys())).toEqual(keysBefore);
	});

	test("upload validates filename extension and magic bytes before storing (#681)", async () => {
		const attemptId = await startAttempt("ca-s7");
		const before = memory.objects.size;
		const htmlBytes = new TextEncoder().encode(
			"<!doctype html><html><script>alert(1)</script></html>",
		);

		// 1. Extension mismatch / dotfile / spoofed magic -> 415 unsupported media type
		let extRejectCanceled = false;
		const extRejectStream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(htmlBytes);
				controller.close();
			},
			cancel() {
				extRejectCanceled = true;
			},
		});
		const extReject = await app.request(
			`/api/student/attempts/${attemptId}/media`,
			{
				method: "PUT",
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": String(htmlBytes.byteLength),
					"X-File-Name": encodeURIComponent("payload.html"),
				},
				body: extRejectStream,
				duplex: "half",
			} as RequestInit,
		);
		expect(extReject.status).toBe(415);
		expect(((await extReject.json()) as { error: string }).error).toBe(
			"unsupported media type",
		);
		expect(extRejectCanceled).toBe(true);

		for (const [name, type, bytes] of [
			[".mp3", "audio/mpeg", mp3Bytes(16, 1)],
			["spoof.mp3", "audio/mpeg", htmlBytes],
			[
				"id3-html.mp3",
				"audio/mpeg",
				new TextEncoder().encode("ID3\x04<html><script>alert(1)</script>"),
			],
			[
				"utf16.mp3",
				"audio/mpeg",
				new Uint8Array([0xff, 0xfe, 0x20, 0x00, 0x3c, 0x00, 0x68, 0x00]),
			],
			[
				"badwav.wav",
				"audio/wav",
				new TextEncoder().encode("RIFF<a  WAVEfmt ><script>alert(1)</script>"),
			],
			[
				"badogg.ogg",
				"audio/ogg",
				new TextEncoder().encode("OggS\x00\x02<html><script>alert(1)</script>"),
			],
			[
				"badwebm.webm",
				"video/webm",
				new Uint8Array([
					0x1a,
					0x45,
					0xdf,
					0xa3,
					...new TextEncoder().encode(
						"<html><!--webm--><script>alert(1)</script>",
					),
				]),
			],
			["badm4a.m4a", "audio/mp4", htmlBytes],
			[
				"comment.mp4",
				"video/mp4",
				new TextEncoder().encode("<!--ftyp--><html><script>alert(1)</script>"),
			],
			[
				"comment.mov",
				"video/quicktime",
				new Uint8Array([
					0,
					0,
					0,
					8,
					...new TextEncoder().encode("wide<!--mdat--><html><script>"),
				]),
			],
			["photo.mov", "video/quicktime", htmlBytes],
		] as Array<[string, string, Uint8Array]>) {
			const res = await putMedia(attemptId, bytes, {
				"X-File-Name": encodeURIComponent(name),
				"Content-Type": type,
			});
			expect(res.status, `${name} + ${type}`).toBe(415);
			await settle();
			expect(memory.objects.size, name).toBe(before);
		}

		// .m4a + video/mp4 carrying qt brand and ftyp size > totalSize rejected
		expect(
			(
				await putMedia(attemptId, movQtFtypBytes(20, 6), {
					"X-File-Name": encodeURIComponent("voice.m4a"),
					"Content-Type": "video/mp4",
				})
			).status,
			".m4a + video/mp4 + qt brand",
		).toBe(415);
		// ftyp boxSize > declared size: peekStream dừng ở byte size + 1 nên
		// thiếu byte phần đuôi → 400 size mismatch trước khi chạm magic.
		expect(
			(
				await putMedia(attemptId, mp4Bytes(16, 7), {
					"X-File-Name": encodeURIComponent("short.m4a"),
					"Content-Type": "audio/mp4",
					"Content-Length": "16",
				})
			).status,
			"ftyp boxSize > declared size",
		).toBe(400);
		await settle();
		expect(memory.objects.size).toBe(before);

		// 2. Lying Content-Length both <= 64B Slowloris and > 64B through store.put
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
		const slowlorisRes = await app.request(
			`/api/student/attempts/${attemptId}/media`,
			{
				method: "PUT",
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": "10",
					"X-File-Name": encodeURIComponent("slow.mp3"),
				},
				body: slowlorisBody,
				duplex: "half",
			} as RequestInit,
		);
		expect(slowlorisRes.status).toBe(400);
		expect(((await slowlorisRes.json()) as { error: string }).error).toBe(
			"size mismatch",
		);

		const valid150 = mp3Bytes(150, 2);
		expect(
			(
				await putMedia(attemptId, valid150, {
					"Content-Length": "300",
				})
			).status,
		).toBe(400);
		expect(
			(
				await putMedia(attemptId, valid150, {
					"Content-Length": "100",
				})
			).status,
		).toBe(400);
		await settle();
		expect(memory.objects.size).toBe(before);

		// 3. Genuine 9 audio MIMEs accepted (plus Safari .m4a + video/mp4 normalized to audio/mp4)
		for (const validCase of [
			{ name: "voice.mp3", type: "audio/mpeg", bytes: mp3Bytes(64, 1) },
			{ name: "voice.m4a", type: "audio/mp4", bytes: m4aFtypBytes(64, 7) },
			{ name: "voice-x.m4a", type: "audio/x-m4a", bytes: m4aFtypBytes(64, 7) },
			{ name: "safari.m4a", type: "video/mp4", bytes: m4aFtypBytes(64, 7) },
			{ name: "voice.aac", type: "audio/aac", bytes: aacAdtsBytes(16, 5) },
			{ name: "voice.wav", type: "audio/wav", bytes: wavBytes(2048, 2) },
			{ name: "voice-x.wav", type: "audio/x-wav", bytes: wavBytes(2048, 2) },
			{ name: "voice-w.wav", type: "audio/wave", bytes: wavBytes(2048, 2) },
			{ name: "voice.weba", type: "audio/webm", bytes: webmBytes(36, 4) },
			{ name: "voice.ogg", type: "audio/ogg", bytes: oggBytes(28, 3) },
		] as Array<{ name: string; type: string; bytes: Uint8Array }>) {
			const okRes = await putMedia(attemptId, validCase.bytes, {
				"X-File-Name": encodeURIComponent(validCase.name),
				"Content-Type": validCase.type,
				"Content-Length": String(validCase.bytes.byteLength),
			});
			expect(okRes.status, validCase.name).toBe(200);
			if (validCase.name === "safari.m4a") {
				expect(await okRes.json()).toMatchObject({
					media: { type: "audio/mp4" },
				});
			}
		}

		// 4. PUT /media locks out raw video/* containers -> 415 without touching store
		await settle();
		const objectsAfterAudio = memory.objects.size;
		for (const videoCase of [
			{ name: "clip.mp4", type: "video/mp4", bytes: mp4Bytes(32, 7, "isom") },
			{
				name: "clip.mov",
				type: "video/quicktime",
				bytes: movQtFtypBytes(24, 6),
			},
			{
				name: "legacy.mov",
				type: "video/quicktime",
				bytes: movLegacyWideMdatBytes(24, 8),
			},
			{ name: "clip.webm", type: "video/webm", bytes: webmBytes(36, 4) },
		] as Array<{ name: string; type: string; bytes: Uint8Array }>) {
			const rejRes = await putMedia(attemptId, videoCase.bytes, {
				"X-File-Name": encodeURIComponent(videoCase.name),
				"Content-Type": videoCase.type,
				"Content-Length": String(videoCase.bytes.byteLength),
			});
			expect(rejRes.status, videoCase.name).toBe(415);
			expect(await rejRes.json()).toMatchObject({
				error: "unsupported media type",
			});
		}
		await settle();
		expect(memory.objects.size).toBe(objectsAfterAudio);
	});

	test("GET /attempts/:id/media vẫn phát lại legacy video/* đã lưu sẵn trong DB/store", async () => {
		const legacyKey = "quiz-media/org-1/att-legacy-video/clip.mp4";
		const legacyBytes = mp4Bytes(48, 9, "isom");
		memory.objects.set(legacyKey, {
			bytes: legacyBytes,
			contentType: "video/mp4",
		});
		const now = new Date("2026-12-10T10:00:00.000Z");
		await libsql.insert(schema.classAssignment).values({
			id: "ca-legacy-video",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-speaking",
			title: "Legacy Video Quiz",
			due: "2099-01-10",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-legacy-video",
			orgId: "org-1",
			assignmentId: "ca-legacy-video",
			studentId: "student-1",
			submittedAt: now.toISOString(),
		});
		await libsql.insert(schema.quizAttempt).values({
			id: "att-legacy-video",
			orgId: "org-1",
			assignmentId: "ca-legacy-video",
			studentId: "student-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "",
			mediaKey: legacyKey,
			mediaName: "legacy-clip.mp4",
			mediaType: "video/mp4",
			mediaSize: legacyBytes.byteLength,
			mediaUploadedAt: now,
			startedAt: now,
			submittedAt: now,
		});

		const res = await getMedia("att-legacy-video");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("video/mp4");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("content-security-policy")).toContain("sandbox");
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(legacyBytes);
	});

	test("media GET encodes the file name per RFC 8187", async () => {
		const id = await startAttempt("ca-s3");
		expect(
			(
				await putMedia(id, mp3Bytes(8, 4), {
					"X-File-Name": encodeURIComponent("it's (1).mp3"),
				})
			).status,
		).toBe(200);
		const res = await getMedia(id);
		expect(res.headers.get("content-disposition")).toBe(
			"inline; filename*=UTF-8''it%27s%20%281%29.mp3",
		);
	});

	test("PUT/DELETE outside the media route still go through the JSON guard", async () => {
		for (const method of ["PUT", "DELETE"]) {
			const res = await app.request("/api/student/attempts/any/answer", {
				method,
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "text/plain",
				},
				body: "hello",
			});
			expect(res.status, method).toBe(415);
		}
	});

	test("auto-graded take payload still withholds the teacher note", async () => {
		const take = await app.request("/api/student/assignments/ca-r1/quiz", {
			headers: OWNER,
		});
		const body = (await take.json()) as Record<string, unknown>;
		expect(body).not.toHaveProperty("note");
		expect(JSON.stringify(body)).not.toContain("chỉ lộ sau khi nộp");
	});

	test("a DELETE that loses the CAS to another delete is still idempotent", async () => {
		const attemptId = await startAttempt("ca-s6");
		expect((await putMedia(attemptId, mp3Bytes(10, 6))).status).toBe(200);
		await settle();

		// Tab khác gỡ file đúng lúc request này đã đọc key nhưng chưa CAS.
		beforeNextUpdate = async () => {
			await libsql
				.update(schema.quizAttempt)
				.set({
					mediaKey: null,
					mediaName: null,
					mediaType: null,
					mediaSize: null,
					mediaUploadedAt: null,
				})
				.where(eq(schema.quizAttempt.id, attemptId));
		};
		const res = await racingApp.request(
			`/api/student/attempts/${attemptId}/media`,
			{ method: "DELETE", headers: { ...OWNER, Origin: STUDENT_ORIGIN } },
		);
		expect(beforeNextUpdate).toBeNull();
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
		expect((await getMedia(attemptId)).status).toBe(404);
	});

	test("Speaking /assignments/:id/quiz and /attempts/:attemptId/detail expose wordBank (when non-empty) and strip teacher Answer key lines", async () => {
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "prompt-speaking-wb",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "speaking",
				part: "part1",
				type: "hometown",
				title: "Speaking With Word Bank",
				intro:
					"<p>Trả lời tự nhiên 30 giây.</p><p>Answer key: Use present simple and A -> R -> E.</p>",
				prompt: "<p>Do you live in a house or a flat?</p>",
				passage: "",
				cueTopic: "",
				cuePoints: "",
				questions: "[]",
				optionBank: "[]",
				wordBank: JSON.stringify([
					"a two-bedroom apartment",
					"within walking distance of ...",
				]),
				note: "<p>Đứng thẳng khi nói.</p><p>Teacher's note: Check stress on apartment.</p>",
				status: "ready",
			},
		]);
		await libsql.insert(schema.classAssignment).values({
			id: "ca-speaking-wb",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-speaking-wb",
			title: "Speaking Homework WB",
			due: "2026-12-20",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-speaking-wb",
			orgId: "org-1",
			assignmentId: "ca-speaking-wb",
			studentId: "student-1",
			submittedAt: null,
		});

		const takeWithWb = await app.request(
			"/api/student/assignments/ca-speaking-wb/quiz",
			{ headers: OWNER },
		);
		expect(takeWithWb.status).toBe(200);
		const wbBody = (await takeWithWb.json()) as Record<string, unknown>;
		expect(wbBody.wordBank).toEqual([
			"a two-bedroom apartment",
			"within walking distance of ...",
		]);
		expect(wbBody.intro).toBe("<p>Trả lời tự nhiên 30 giây.</p>");
		expect(wbBody.note).toBe("<p>Đứng thẳng khi nói.</p>");

		// Legacy Speaking prompt without wordBank omits the wordBank key (rolling deploy .strict() compatibility)
		const takeLegacy = await app.request(
			"/api/student/assignments/ca-s1/quiz",
			{ headers: OWNER },
		);
		expect(takeLegacy.status).toBe(200);
		const legacyBody = (await takeLegacy.json()) as Record<string, unknown>;
		expect("wordBank" in legacyBody).toBe(false);

		// Start, upload audio & submit Speaking attempt to verify GET /attempts/:attemptId/detail strips Answer key lines
		const attId = await startAttempt("ca-speaking-wb");
		expect((await putMedia(attId, mp3Bytes(10, 4))).status).toBe(200);
		const submitRes = await app.request(
			`/api/student/attempts/${attId}/submit`,
			{
				method: "POST",
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "application/json",
				},
				body: "{}",
			},
		);
		expect(submitRes.status).toBe(200);

		const detailRes = await app.request(
			`/api/student/attempts/${attId}/detail`,
			{ headers: OWNER },
		);
		expect(detailRes.status).toBe(200);
		const detailBody = (await detailRes.json()) as { note: string };
		expect(detailBody.note).toBe("<p>Đứng thẳng khi nói.</p>");
		expect(detailBody.note).not.toContain("Teacher's note");

		// Non-Speaking (Reading) detail preserves note containing "Đáp án..."
		await libsql.insert(schema.classAssignment).values({
			id: "ca-reading-detail",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-reading",
			title: "Reading Detail Check",
			due: "2099-01-10",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-reading-detail",
			orgId: "org-1",
			assignmentId: "ca-reading-detail",
			studentId: "student-1",
			submittedAt: null,
		});
		const readingAtt = await startAttempt("ca-reading-detail");
		const readingSubmit = await app.request(
			`/api/student/attempts/${readingAtt}/submit`,
			{
				method: "POST",
				headers: {
					...OWNER,
					Origin: STUDENT_ORIGIN,
					"Content-Type": "application/json",
				},
				body: "{}",
			},
		);
		expect(readingSubmit.status).toBe(200);
		const readingDetail = await app.request(
			`/api/student/attempts/${readingAtt}/detail`,
			{ headers: OWNER },
		);
		expect(readingDetail.status).toBe(200);
		const readingBody = (await readingDetail.json()) as { note: string };
		expect(readingBody.note).toContain("chỉ lộ sau khi nộp");
	});
});
