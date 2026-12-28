import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	AI_GRADING_CONFLICT_CODE,
	GRADING_FEEDBACK_AUDIO_ERROR_CODES,
	type QuizAttemptDetail,
	type QuizAttemptGrade,
	type QuizAttemptSummary,
	type TeacherSubmission,
} from "@teacher-os/api/contracts";
import { GRADING_FEEDBACK_AUDIO_MAX_BYTES } from "@teacher-os/api/lib/feedback-audio";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import {
	buildApp,
	type Db,
	enforceDeclaredSize,
	type MediaStore,
	type ServerApp,
} from "../app";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const EVIL_ORIGIN = "https://evil.example";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

/** Valid EBML WebM header + bytes (passes matchesLibraryAudioMagic for audio/webm). */
function makeValidWebmBytes(extraLength = 32): Uint8Array {
	const head = [
		0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
		0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
		0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x02,
	];
	const out = new Uint8Array(head.length + extraLength);
	out.set(head, 0);
	for (let i = head.length; i < out.length; i++) out[i] = i % 251;
	return out;
}

/** Valid ISO BMFF M4A ftyp header + bytes (passes matchesLibraryAudioMagic for audio/mp4). */
function makeValidM4aBytes(extraLength = 32): Uint8Array {
	const head = [
		0x00,
		0x00,
		0x00,
		0x18,
		0x66,
		0x74,
		0x79,
		0x70, // ftyp
		0x4d,
		0x34,
		0x41,
		0x20, // M4A
		0x00,
		0x00,
		0x00,
		0x00,
		0x4d,
		0x34,
		0x41,
		0x20,
		0x6d,
		0x70,
		0x34,
		0x32,
	];
	const out = new Uint8Array(head.length + extraLength);
	out.set(head, 0);
	for (let i = head.length; i < out.length; i++) out[i] = (i * 7) % 251;
	return out;
}

function bytesToStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
	const body = new Response(bytes).body;
	if (!body) throw new Error("Expected ReadableStream body");
	return body;
}

function makeMemoryMediaStore() {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const deletedKeys: string[] = [];
	const store: MediaStore = {
		async put(key, body, { contentType, size }) {
			const counted = enforceDeclaredSize(body, size);
			const bytes = new Uint8Array(
				await new Response(counted.stream).arrayBuffer(),
			);
			objects.set(key, { bytes, contentType });
		},
		async get(key, range) {
			const item = objects.get(key);
			if (!item) return null;
			if (range) {
				const slice = item.bytes.slice(
					range.offset,
					range.offset + range.length,
				);
				return {
					body: new Response(slice).body as ReadableStream<Uint8Array>,
					contentType: item.contentType,
					size: item.bytes.byteLength,
					range: { offset: range.offset, length: slice.byteLength },
				};
			}
			return {
				body: new Response(item.bytes).body as ReadableStream<Uint8Array>,
				contentType: item.contentType,
				size: item.bytes.byteLength,
			};
		},
		async delete(key) {
			deletedKeys.push(key);
			objects.delete(key);
		},
	};
	return { store, objects, deletedKeys };
}

async function setupHarness(opts?: {
	omitMediaStore?: boolean;
	now?: () => Date;
}) {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON;");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;
	const media = makeMemoryMediaStore();
	const bgTasks: Promise<unknown>[] = [];
	let currentNow = new Date("2026-12-16T10:00:00.000Z");

	const users: Record<string, SessionUser> = {
		teacher: {
			userId: "u-teacher",
			userName: "Cô Lan",
			email: "lan@test.local",
			emailVerified: true,
			role: "teacher",
		},
		ta: {
			userId: "u-ta",
			userName: "Trợ giảng An",
			email: "an@test.local",
			emailVerified: true,
			role: "teacher",
		},
		otherOrgTeacher: {
			userId: "u-org2",
			userName: "GV Org 2",
			email: "org2@test.local",
			emailVerified: true,
			role: "teacher",
		},
		student1: {
			userId: "u-stu1",
			userName: "Minh Anh",
			email: "stu1@student.local",
			emailVerified: true,
			role: "student",
		},
		student2: {
			userId: "u-stu2",
			userName: "Bảo Ngọc",
			email: "stu2@student.local",
			emailVerified: true,
			role: "student",
		},
	};

	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (users[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		getMediaStore: opts?.omitMediaStore ? undefined : () => media.store,
		runInBackground: (p) => {
			bgTasks.push(p);
		},
		now: opts?.now ?? (() => currentNow),
	});

	const flushBackground = async () => {
		while (bgTasks.length > 0) {
			const pending = bgTasks.splice(0, bgTasks.length);
			await Promise.allSettled(pending);
		}
	};

	await libsql.insert(schema.organization).values([
		{ id: "org-1", name: "Org 1" },
		{ id: "org-2", name: "Org 2" },
	]);
	await libsql.insert(schema.user).values([
		{
			id: "u-teacher",
			name: "Cô Lan",
			email: "lan@test.local",
			role: "teacher",
		},
		{
			id: "u-ta",
			name: "Trợ giảng An",
			email: "an@test.local",
			role: "teacher",
		},
		{
			id: "u-org2",
			name: "GV Org 2",
			email: "org2@test.local",
			role: "teacher",
		},
		{
			id: "u-stu1",
			name: "Minh Anh",
			email: "stu1@student.local",
			role: "student",
		},
		{
			id: "u-stu2",
			name: "Bảo Ngọc",
			email: "stu2@student.local",
			role: "student",
		},
	]);
	await libsql.insert(schema.membership).values([
		{ id: "m-t1", orgId: "org-1", userId: "u-teacher", role: "teacher" },
		{ id: "m-ta", orgId: "org-1", userId: "u-ta", role: "ta" },
		{ id: "m-o2", orgId: "org-2", userId: "u-org2", role: "teacher" },
	]);
	await libsql.insert(schema.student).values([
		{
			id: "st-1",
			orgId: "org-1",
			name: "Minh Anh",
			email: "stu1@student.local",
		},
		{
			id: "st-2",
			orgId: "org-1",
			name: "Bảo Ngọc",
			email: "stu2@student.local",
		},
	]);
	await libsql.insert(schema.classTable).values([
		{
			id: "cl-ielts",
			orgId: "org-1",
			name: "IELTS 6.5",
			type: "ielts",
			schedule: "T2 19:00",
			sessionsTotal: 8,
			startDate: "2026-12-01",
			status: "active",
		},
		{
			id: "cl-comm",
			orgId: "org-1",
			name: "Giao tiếp A2",
			type: "communication",
			schedule: "T4 19:00",
			sessionsTotal: 8,
			startDate: "2026-12-01",
			status: "active",
		},
	]);
	await libsql.insert(schema.enrollment).values([
		{
			id: "en-1",
			orgId: "org-1",
			classId: "cl-ielts",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-2",
			orgId: "org-1",
			classId: "cl-comm",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-3",
			orgId: "org-1",
			classId: "cl-ielts",
			studentId: "st-2",
			status: "active",
		},
	]);
	await libsql.insert(schema.assignmentPrompt).values([
		{
			id: "pr-writing",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Writing Task 2",
			prompt: "<p>Write an essay</p>",
			status: "ready",
		},
		{
			id: "pr-speaking",
			orgId: "org-1",
			task: "part2",
			genre: "",
			skill: "speaking",
			part: "part2",
			type: "cue",
			title: "Speaking Part 2",
			prompt: "<p>Talk about a teacher</p>",
			status: "ready",
		},
		{
			id: "pr-hybrid",
			orgId: "org-1",
			task: "passage1",
			genre: "",
			skill: "reading",
			part: "passage1",
			type: "mcq",
			title: "Reading + Writing Hybrid",
			prompt: "<p>Read</p>",
			questions: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A" },
			]),
			writingPart: "task2",
			writingType: "opinion",
			writingPrompt: "<p>Hybrid essay</p>",
			status: "ready",
		},
		{
			id: "pr-reading",
			orgId: "org-1",
			task: "passage1",
			genre: "",
			skill: "reading",
			part: "passage1",
			type: "mcq",
			title: "Pure Reading",
			prompt: "<p>Read only</p>",
			questions: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A" },
			]),
			status: "ready",
		},
	]);
	await libsql.insert(schema.classAssignment).values([
		{
			id: "ca-writing",
			orgId: "org-1",
			classId: "cl-ielts",
			promptId: "pr-writing",
			title: "Writing HW",
			due: "2026-12-25",
		},
		{
			id: "ca-speaking-comm",
			orgId: "org-1",
			classId: "cl-comm",
			promptId: "pr-speaking",
			title: "Speaking Comm HW",
			due: "2026-12-25",
		},
		{
			id: "ca-hybrid",
			orgId: "org-1",
			classId: "cl-ielts",
			promptId: "pr-hybrid",
			title: "Hybrid HW",
			due: "2026-12-25",
		},
		{
			id: "ca-reading",
			orgId: "org-1",
			classId: "cl-ielts",
			promptId: "pr-reading",
			title: "Reading Auto HW",
			due: "2026-12-25",
		},
		{
			id: "ca-future",
			orgId: "org-1",
			classId: "cl-ielts",
			promptId: "pr-writing",
			title: "Scheduled Writing HW",
			due: "2026-12-25",
			availableAt: new Date("2026-12-30T00:00:00.000Z"),
		},
	]);
	await libsql.insert(schema.assignmentTest).values({
		id: "test-prac-spk",
		orgId: "org-1",
		title: "Practice Speaking",
		skill: "speaking",
		status: "ready",
	});
	await libsql.insert(schema.assignmentTestPart).values({
		id: "atp-1",
		testId: "test-prac-spk",
		promptId: "pr-speaking",
		part: "part2",
		position: 0,
	});

	await libsql.insert(schema.quizAttempt).values([
		{
			id: "att-writing",
			orgId: "org-1",
			assignmentId: "ca-writing",
			studentId: "st-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			essay: "My IELTS essay content.",
			submittedAt: currentNow,
		},
		{
			id: "att-speaking-comm",
			orgId: "org-1",
			assignmentId: "ca-speaking-comm",
			studentId: "st-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			mediaKey: "quiz-media/org-1/att-speaking-comm/s.webm",
			mediaName: "s.webm",
			mediaType: "audio/webm",
			mediaSize: 64,
			mediaUploadedAt: currentNow,
			submittedAt: currentNow,
		},
		{
			id: "att-hybrid",
			orgId: "org-1",
			assignmentId: "ca-hybrid",
			studentId: "st-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A" },
			]),
			answers: JSON.stringify({ "0": "A" }),
			correctCount: 1,
			essay: "Hybrid writing essay.",
			submittedAt: currentNow,
		},
		{
			id: "att-practice-spk",
			orgId: "org-1",
			assignmentId: null,
			testId: "test-prac-spk",
			studentId: "st-1",
			mode: "practice",
			status: "submitted",
			questionsSnapshot: "[]",
			submittedAt: currentNow,
		},
		{
			id: "att-reading",
			orgId: "org-1",
			assignmentId: "ca-reading",
			studentId: "st-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A" },
			]),
			submittedAt: currentNow,
		},
		{
			id: "att-in-progress",
			orgId: "org-1",
			assignmentId: "ca-writing",
			studentId: "st-2",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
		},
		{
			id: "att-future",
			orgId: "org-1",
			assignmentId: "ca-future",
			studentId: "st-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			essay: "Scheduled",
			submittedAt: currentNow,
		},
	]);

	await libsql.insert(schema.aiGradingDraft).values({
		attemptId: "att-writing",
		orgId: "org-1",
		skill: "writing",
		status: "teacher_reviewing",
		version: 1,
		reviewedScores: { task: 6.5, coherence: 6.5, lexical: 6.0, grammar: 6.5 },
		reviewedFeedback: "Good draft",
	});

	const req = (
		method: string,
		path: string,
		o: {
			user?: keyof typeof users | null;
			origin?: string;
			headers?: Record<string, string>;
			body?: BodyInit;
		} = {},
	) => {
		const headers = new Headers(o.headers);
		if (o.origin !== undefined) {
			headers.set("origin", o.origin);
		} else if (!path.startsWith("/api/student")) {
			headers.set("origin", TEACHER_ORIGIN);
		} else {
			headers.set("origin", STUDENT_ORIGIN);
		}
		if (o.user) headers.set("x-test-user", o.user);
		return app.request(path, {
			method,
			headers,
			body: o.body,
		});
	};

	const uploadAudio = (
		attemptId: string,
		bytes: Uint8Array,
		o: {
			user?: keyof typeof users;
			contentType?: string;
			duration?: string;
			contentLength?: string;
			origin?: string;
		} = {},
	) => {
		const headers: Record<string, string> = {
			"Content-Type": o.contentType ?? "audio/webm",
			"Content-Length": o.contentLength ?? String(bytes.byteLength),
		};
		if (o.duration !== undefined) {
			headers["X-Audio-Duration"] = o.duration;
		}
		return req("PUT", `/api/grading/${attemptId}/feedback-audio`, {
			user: o.user ?? "teacher",
			origin: o.origin,
			headers,
			body: bytes.buffer.slice(
				bytes.byteOffset,
				bytes.byteOffset + bytes.byteLength,
			) as ArrayBuffer,
		});
	};

	return {
		client,
		db: libsql,
		app,
		media,
		req,
		uploadAudio,
		flushBackground,
		setNow: (d: Date) => {
			currentNow = d;
		},
	};
}

describe("grading feedback audio endpoints & invariants", () => {
	test("pre-publish upload across Writing, Speaking (communication_100), Hybrid Writing, and Practice isolates draft from student (BR-AUDIO-01)", async () => {
		const h = await setupHarness();
		try {
			const webm = makeValidWebmBytes();
			const m4a = makeValidM4aBytes();

			// Upload draft audio on Writing, Speaking Comm, Hybrid Writing, Practice Speaking
			for (const [id, bytes, mime] of [
				["att-writing", webm, "audio/webm;codecs=opus"],
				["att-speaking-comm", m4a, "audio/mp4"],
				["att-hybrid", webm, "audio/webm"],
				["att-practice-spk", m4a, "audio/x-m4a"],
			] as const) {
				const up = await h.uploadAudio(id, bytes, {
					contentType: mime,
					duration: "14",
				});
				expect(up.status, id).toBe(200);
				const upJson = (await up.json()) as {
					draft: {
						action: string;
						audio: { type: string; durationSec: number; size: number };
						version: number;
					};
				};
				expect(upJson.draft.action).toBe("replace");
				expect(upJson.draft.version).toBe(1);
				expect(upJson.draft.audio.durationSec).toBe(14);
				expect(upJson.draft.audio.size).toBe(bytes.byteLength);

				// Teacher GET submission includes feedbackAudioDraft and grade=null
				const subRes = await h.req("GET", `/api/grading/${id}`, {
					user: "teacher",
				});
				expect(subRes.status).toBe(200);
				const sub = (await subRes.json()) as TeacherSubmission;
				expect(sub.grade).toBeNull();
				expect(sub.feedbackAudioDraft?.audio?.durationSec).toBe(14);

				// Teacher GET feedback-audio supports Range 206
				const tAudio = await h.req("GET", `/api/grading/${id}/feedback-audio`, {
					user: "teacher",
					headers: { Range: "bytes=0-7" },
				});
				expect(tAudio.status).toBe(206);
				expect(tAudio.headers.get("content-range")).toBe(
					`bytes 0-7/${bytes.byteLength}`,
				);
				expect(new Uint8Array(await tAudio.arrayBuffer())).toEqual(
					bytes.slice(0, 8),
				);

				// BR-AUDIO-01: Student summary, detail, and feedback-audio MUST NOT see draft audio
				const stuSummary = await h.req("GET", `/api/student/attempts/${id}`, {
					user: "student1",
				});
				expect(stuSummary.status).toBe(200);
				const summaryJson = (await stuSummary.json()) as QuizAttemptSummary;
				expect(summaryJson.grade).toBeUndefined();

				const stuDetail = await h.req(
					"GET",
					`/api/student/attempts/${id}/detail`,
					{ user: "student1" },
				);
				expect(stuDetail.status).toBe(200);
				const detailJson = (await stuDetail.json()) as QuizAttemptDetail;
				expect(detailJson.grade).toBeUndefined();

				const stuAudio = await h.req(
					"GET",
					`/api/student/attempts/${id}/feedback-audio`,
					{ user: "student1" },
				);
				expect(stuAudio.status).toBe(404);
			}
		} finally {
			h.client.close();
		}
	});

	test("a center owner records, publishes and replays voice feedback", async () => {
		const h = await setupHarness();
		try {
			await h.db
				.update(schema.membership)
				.set({ role: "owner" })
				.where(eq(schema.membership.id, "m-t1"));
			const bytes = makeValidWebmBytes();
			const upload = await h.uploadAudio("att-writing", bytes, {
				duration: "14",
			});
			expect(upload.status).toBe(200);
			const { draft } = (await upload.json()) as { draft: { version: number } };
			const published = await h.req("POST", "/api/grading/att-writing/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 6.5, coherence: 6.5, lexical: 6, grammar: 6.5 },
					feedback: "Tốt",
					feedbackAudioAction: "commit_draft",
					version: 1,
					feedbackAudioVersion: draft.version,
				}),
			});
			expect(published.status, await published.clone().text()).toBe(200);
			for (const [user, path] of [
				["teacher", "/api/grading/att-writing/feedback-audio"],
				["student1", "/api/student/attempts/att-writing/feedback-audio"],
			] as const) {
				const audio = await h.req("GET", path, { user });
				expect(audio.status, user).toBe(200);
				expect(new Uint8Array(await audio.arrayBuffer())).toEqual(bytes);
			}
		} finally {
			h.client.close();
		}
	});

	test("enforces RBAC & IDOR matrix for teacher, ta, student, other org, unauthenticated, scheduled assignment, and legacy comm IELTS", async () => {
		const h = await setupHarness();
		try {
			const webm = makeValidWebmBytes();

			// Unauthenticated
			expect(
				(
					await h.req("PUT", "/api/grading/att-writing/feedback-audio", {
						user: null,
					})
				).status,
			).toBe(401);
			expect(
				(
					await h.req(
						"GET",
						"/api/student/attempts/att-writing/feedback-audio",
						{ user: null },
					)
				).status,
			).toBe(401);

			// Student blocked on teacher endpoint; other-org teacher gets 404
			expect(
				(await h.uploadAudio("att-writing", webm, { user: "student1" })).status,
			).toBe(403);
			expect(
				(await h.uploadAudio("att-writing", webm, { user: "otherOrgTeacher" }))
					.status,
			).toBe(404);

			// TA allowed pre-publish (upload + GET + delete), blocked from POST /grade
			const taUp = await h.uploadAudio("att-writing", webm, {
				user: "ta",
				duration: "8",
			});
			expect(taUp.status).toBe(200);
			expect(
				(
					await h.req("GET", "/api/grading/att-writing/feedback-audio", {
						user: "ta",
					})
				).status,
			).toBe(200);
			expect(
				(
					await h.req("DELETE", "/api/grading/att-writing/feedback-audio", {
						user: "ta",
					})
				).status,
			).toBe(200);

			// Teacher uploads + publishes Writing attempt
			expect(
				(
					await h.uploadAudio("att-writing", webm, {
						user: "teacher",
						duration: "10",
					})
				).status,
			).toBe(200);
			const pub = await h.req("POST", "/api/grading/att-writing/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 7, coherence: 7, lexical: 6.5, grammar: 7 },
					feedback: "Nhận xét đồng thời với audio",
					version: 1,
					feedbackAudioAction: "commit_draft",
					feedbackAudioVersion: 1,
				}),
			});
			expect(pub.status).toBe(200);
			const pubGrade = (await pub.json()) as QuizAttemptGrade;
			expect(pubGrade.feedbackAudio?.durationSec).toBe(10);

			// TA post-publish: GET allowed (read-only), PUT/DELETE/POST grade return 403 GRADE_PUBLISH_FORBIDDEN
			expect(
				(
					await h.req("GET", "/api/grading/att-writing/feedback-audio", {
						user: "ta",
					})
				).status,
			).toBe(200);
			const taPutPost = await h.uploadAudio("att-writing", webm, {
				user: "ta",
				duration: "5",
			});
			expect(taPutPost.status).toBe(403);
			expect(await taPutPost.json()).toMatchObject({
				code: "GRADE_PUBLISH_FORBIDDEN",
			});
			const taDelPost = await h.req(
				"DELETE",
				"/api/grading/att-writing/feedback-audio",
				{ user: "ta" },
			);
			expect(taDelPost.status).toBe(403);
			expect(await taDelPost.json()).toMatchObject({
				code: "GRADE_PUBLISH_FORBIDDEN",
			});

			// Student owner can stream published feedback audio (via header OR ?org= query)
			const stuRes = await h.req(
				"GET",
				"/api/student/attempts/att-writing/feedback-audio?org=org-1",
				{ user: "student1" },
			);
			expect(stuRes.status).toBe(200);
			expect(new Uint8Array(await stuRes.arrayBuffer())).toEqual(webm);

			// Another student gets 404 (IDOR)
			expect(
				(
					await h.req(
						"GET",
						"/api/student/attempts/att-writing/feedback-audio",
						{ user: "student2" },
					)
				).status,
			).toBe(404);

			// Scheduled assignment in future with published audio -> still 404 to student
			const futureKey = "grading-feedback-audio/org-1/att-future/f.webm";
			await h.media.store.put(futureKey, bytesToStream(webm), {
				contentType: "audio/webm",
				size: webm.byteLength,
			});
			await h.db
				.update(schema.quizAttempt)
				.set({
					gradeScores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					gradeScale: "ielts",
					gradeFeedback: "Hidden future",
					gradedAt: new Date(),
					feedbackAudioKey: futureKey,
					feedbackAudioType: "audio/webm",
					feedbackAudioSize: webm.byteLength,
					feedbackAudioUploadedAt: new Date(),
				})
				.where(eq(schema.quizAttempt.id, "att-future"));
			expect(
				(
					await h.req(
						"GET",
						"/api/student/attempts/att-future/feedback-audio",
						{
							user: "student1",
						},
					)
				).status,
			).toBe(404);

			// Legacy IELTS grade on communication class -> hidden (404)
			const legacyCommKey =
				"grading-feedback-audio/org-1/att-speaking-comm/legacy.webm";
			await h.media.store.put(legacyCommKey, bytesToStream(webm), {
				contentType: "audio/webm",
				size: webm.byteLength,
			});
			await h.db
				.update(schema.quizAttempt)
				.set({
					gradeScores: {
						fluency: 6.5,
						lexical: 6.5,
						grammar: 6.5,
						pronunciation: 6.5,
					},
					gradeScale: "ielts",
					gradeFeedback: "Legacy IELTS on comm class",
					gradedAt: new Date(),
					feedbackAudioKey: legacyCommKey,
					feedbackAudioType: "audio/webm",
					feedbackAudioSize: webm.byteLength,
					feedbackAudioUploadedAt: new Date(),
				})
				.where(eq(schema.quizAttempt.id, "att-speaking-comm"));
			expect(
				(
					await h.req(
						"GET",
						"/api/student/attempts/att-speaking-comm/feedback-audio",
						{ user: "student1" },
					)
				).status,
			).toBe(404);
		} finally {
			h.client.close();
		}
	});

	test("validates headers, magic bytes, anti-spoofing, origin, non-gradable skills, and 503 storage unavailable", async () => {
		const h = await setupHarness();
		try {
			const webm = makeValidWebmBytes();

			// Bad Origin -> 403
			expect(
				(await h.uploadAudio("att-writing", webm, { origin: EVIL_ORIGIN }))
					.status,
			).toBe(403);

			// Missing / invalid Content-Length -> 411
			const noLen = await h.req(
				"PUT",
				"/api/grading/att-writing/feedback-audio",
				{
					user: "teacher",
					headers: { "Content-Type": "audio/webm" },
					body: webm.buffer.slice(0) as ArrayBuffer,
				},
			);
			expect(noLen.status).toBe(411);

			// Empty 0 bytes -> 400
			expect(
				(await h.uploadAudio("att-writing", new Uint8Array(0))).status,
			).toBe(400);

			// > 15 MB -> 413 AUDIO_TOO_LARGE
			const tooBig = await h.uploadAudio("att-writing", webm, {
				contentLength: String(GRADING_FEEDBACK_AUDIO_MAX_BYTES + 1),
			});
			expect(tooBig.status).toBe(413);
			expect(await tooBig.json()).toMatchObject({
				code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_LARGE,
			});

			// Invalid duration headers -> 400
			expect(
				(await h.uploadAudio("att-writing", webm, { duration: "0" })).status,
			).toBe(400);
			expect(
				(await h.uploadAudio("att-writing", webm, { duration: "301" })).status,
			).toBe(400);
			expect(
				(await h.uploadAudio("att-writing", webm, { duration: "abc" })).status,
			).toBe(400);

			// Rejected Content-Type (video/mp4, text/html, image/svg+xml) -> 415
			for (const badMime of [
				"video/mp4",
				"video/webm",
				"text/html",
				"image/svg+xml",
				"application/octet-stream",
			]) {
				const res = await h.uploadAudio("att-writing", webm, {
					contentType: badMime,
				});
				expect(res.status, badMime).toBe(415);
			}

			// Spoofed magic bytes (HTML/QuickTime/HEIC claiming audio/mp4) -> 415
			const htmlPayload = new TextEncoder().encode(
				"<html><script>1</script></html>",
			);
			expect(
				(
					await h.uploadAudio("att-writing", htmlPayload, {
						contentType: "audio/mp4",
					})
				).status,
			).toBe(415);

			const qtHead = new Uint8Array([
				0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20,
				0x00, 0x00, 0x00, 0x00,
			]);
			expect(
				(
					await h.uploadAudio("att-writing", qtHead, {
						contentType: "audio/mp4",
					})
				).status,
			).toBe(415);

			const heicHead = new Uint8Array([
				0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
				0x00, 0x00, 0x00, 0x00,
			]);
			expect(
				(
					await h.uploadAudio("att-writing", heicHead, {
						contentType: "audio/mp4",
					})
				).status,
			).toBe(415);

			// Auto-graded reading -> 400 SKILL_NOT_GRADABLE; in_progress -> 409 NOT_SUBMITTED
			expect((await h.uploadAudio("att-reading", webm)).status).toBe(400);
			expect((await h.uploadAudio("att-in-progress", webm)).status).toBe(409);

			// Size mismatch (Content-Length header doesn't match actual body bytes) -> 400 SIZE_MISMATCH
			const mismatch = await h.uploadAudio("att-writing", webm, {
				contentLength: String(webm.byteLength + 10),
			});
			expect(mismatch.status).toBe(400);
		} finally {
			h.client.close();
		}

		const noStore = await setupHarness({ omitMediaStore: true });
		try {
			const res = await noStore.uploadAudio(
				"att-writing",
				makeValidWebmBytes(),
			);
			expect(res.status).toBe(503);
		} finally {
			noStore.client.close();
		}
	});

	test("interleaved PUT /feedback-audio + PATCH /draft + POST /grade avoids spurious 409 E-011 and supports no-aiDraft branch changes() order", async () => {
		const h = await setupHarness();
		try {
			const webm = makeValidWebmBytes();
			const m4a = makeValidM4aBytes();

			// Upload audio draft -> ai_grading_draft.version remains 1!
			expect(
				(await h.uploadAudio("att-writing", webm, { duration: "6" })).status,
			).toBe(200);
			const [aiDraftBefore] = await h.db
				.select({ version: schema.aiGradingDraft.version })
				.from(schema.aiGradingDraft)
				.where(eq(schema.aiGradingDraft.attemptId, "att-writing"));
			expect(aiDraftBefore?.version).toBe(1);

			// Save text/score draft -> succeeds with version: 1 -> bumps to 2
			const patch1 = await h.req("PATCH", "/api/grading/att-writing/draft", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
					feedback: "Updated text",
					version: 1,
				}),
			});
			expect(patch1.status).toBe(200);

			// Re-record audio -> replaces draft, deletes old R2 key, does NOT bump ai_grading_draft.version
			expect(
				(
					await h.uploadAudio("att-writing", m4a, {
						contentType: "audio/mp4",
						duration: "12",
					})
				).status,
			).toBe(200);
			await h.flushBackground();
			expect(h.media.objects.size).toBe(1);
			expect(h.media.deletedKeys.length).toBe(1);

			const [aiDraftAfter] = await h.db
				.select({ version: schema.aiGradingDraft.version })
				.from(schema.aiGradingDraft)
				.where(eq(schema.aiGradingDraft.attemptId, "att-writing"));
			expect(aiDraftAfter?.version).toBe(2);

			// Publish with version: 2 + feedbackAudioVersion: 2 -> atomic promote + staging deleted
			const pub = await h.req("POST", "/api/grading/att-writing/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
					feedback: "Updated text",
					version: 2,
					feedbackAudioAction: "commit_draft",
					feedbackAudioVersion: 2,
				}),
			});
			expect(pub.status).toBe(200);
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-writing")),
			).toHaveLength(0);

			// Also test branch with NO ai_grading_draft (att-hybrid) to verify changes() order!
			expect(
				(await h.uploadAudio("att-hybrid", webm, { duration: "9" })).status,
			).toBe(200);
			const pubHybrid = await h.req("POST", "/api/grading/att-hybrid/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					feedback: "Hybrid feedback",
					feedbackAudioAction: "commit_draft",
					feedbackAudioVersion: 1,
				}),
			});
			expect(pubHybrid.status).toBe(200);
			const hybridGrade = (await pubHybrid.json()) as QuizAttemptGrade;
			expect(hybridGrade.feedbackAudio?.durationSec).toBe(9);
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid")),
			).toHaveLength(0);
		} finally {
			h.client.close();
		}
	});

	test("post-publish staging keeps v1 for student until commit_draft, cleans old R2 keys on replace/delete/demo-sample, and lazy-sweeps >24h", async () => {
		const h = await setupHarness();
		try {
			const v1 = makeValidWebmBytes(16);
			const v2 = makeValidM4aBytes(24);

			// Publish initial v1 on att-hybrid (no ai_grading_draft)
			expect(
				(await h.uploadAudio("att-hybrid", v1, { duration: "5" })).status,
			).toBe(200);
			expect(
				(
					await h.req("POST", "/api/grading/att-hybrid/grade", {
						user: "teacher",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({
							scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
							feedback: "V1",
							feedbackAudioAction: "commit_draft",
							feedbackAudioVersion: 1,
						}),
					})
				).status,
			).toBe(200);

			const [rowV1] = await h.db
				.select({ key: schema.quizAttempt.feedbackAudioKey })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-hybrid"));
			const keyV1 = rowV1?.key ?? "";
			expect(keyV1).toBeTruthy();

			// Stage v2 post-publish -> student STILL gets v1 and GET /api/grading/:id does NOT expose draft
			expect(
				(
					await h.uploadAudio("att-hybrid", v2, {
						contentType: "audio/mp4",
						duration: "15",
					})
				).status,
			).toBe(200);
			const teacherSubDuringStage = (await (
				await h.req("GET", "/api/grading/att-hybrid", { user: "teacher" })
			).json()) as TeacherSubmission;
			expect(teacherSubDuringStage.feedbackAudioDraft).toBeUndefined();
			expect(teacherSubDuringStage.grade?.feedbackAudio?.durationSec).toBe(5);

			const stuDuringStage = await h.req(
				"GET",
				"/api/student/attempts/att-hybrid/feedback-audio",
				{ user: "student1" },
			);
			expect(stuDuringStage.status).toBe(200);
			expect(new Uint8Array(await stuDuringStage.arrayBuffer())).toEqual(v1);

			// Commit v2 -> student gets v2, keyV1 deleted from R2
			const commitV2 = await h.req("POST", "/api/grading/att-hybrid/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					feedback: "V2",
					feedbackAudioAction: "commit_draft",
					feedbackAudioVersion: 1,
				}),
			});
			expect(commitV2.status).toBe(200);
			await h.flushBackground();
			expect(h.media.objects.has(keyV1)).toBe(false);

			const [rowV2] = await h.db
				.select({ key: schema.quizAttempt.feedbackAudioKey })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-hybrid"));
			const keyV2 = rowV2?.key ?? "";
			expect(keyV2).not.toBe(keyV1);

			// Delete published audio via POST /grade (feedbackAudioAction: "delete") -> keyV2 deleted, student gets 404
			const delPub = await h.req("POST", "/api/grading/att-hybrid/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					feedback: "Text only now",
					feedbackAudioAction: "delete",
				}),
			});
			expect(delPub.status).toBe(200);
			const delGrade = (await delPub.json()) as QuizAttemptGrade;
			expect(delGrade.feedbackAudio).toBeUndefined();
			await h.flushBackground();
			expect(h.media.objects.has(keyV2)).toBe(false);
			expect(
				(
					await h.req(
						"GET",
						"/api/student/attempts/att-hybrid/feedback-audio",
						{ user: "student1" },
					)
				).status,
			).toBe(404);

			// Stale post-publish staging > 24h is swept on GET /api/grading
			expect(
				(
					await h.uploadAudio("att-hybrid", v1, {
						contentType: "audio/webm",
						duration: "4",
					})
				).status,
			).toBe(200);
			const [staleRow] = await h.db
				.select({ key: schema.gradingFeedbackAudioDraft.audioKey })
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid"));
			const staleKey = staleRow?.key ?? "";
			expect(h.media.objects.has(staleKey)).toBe(true);
			h.setNow(new Date("2026-12-18T12:00:00.000Z"));
			const queueRes = await h.req("GET", "/api/grading", { user: "teacher" });
			expect(queueRes.status).toBe(200);
			await h.flushBackground();
			expect(h.media.objects.has(staleKey)).toBe(false);
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid")),
			).toHaveLength(0);

			// Demo-sample POST reset & DELETE clean up R2 keys
			const demoCreate = await h.req("POST", "/api/grading/demo-sample", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: "{}",
			});
			expect(demoCreate.status).toBe(201);
			const { attemptId: demoId } = (await demoCreate.json()) as {
				attemptId: string;
			};
			expect((await h.uploadAudio(demoId, v1, { duration: "3" })).status).toBe(
				200,
			);
			const [demoDraft] = await h.db
				.select({ key: schema.gradingFeedbackAudioDraft.audioKey })
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, demoId));
			const demoKey1 = demoDraft?.key ?? "";
			expect(h.media.objects.has(demoKey1)).toBe(true);

			// Reset demo sample cleans draft key
			expect(
				(
					await h.req("POST", "/api/grading/demo-sample", {
						user: "teacher",
						headers: { "Content-Type": "application/json" },
						body: "{}",
					})
				).status,
			).toBe(201);
			await h.flushBackground();
			expect(h.media.objects.has(demoKey1)).toBe(false);

			// Upload again then DELETE demo-sample cleans R2
			expect((await h.uploadAudio(demoId, v1, { duration: "3" })).status).toBe(
				200,
			);
			const [demoDraft2] = await h.db
				.select({ key: schema.gradingFeedbackAudioDraft.audioKey })
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, demoId));
			const demoKey2 = demoDraft2?.key ?? "";
			expect(
				(await h.req("DELETE", "/api/grading/demo-sample", { user: "teacher" }))
					.status,
			).toBe(200);
			await h.flushBackground();
			expect(h.media.objects.has(demoKey2)).toBe(false);
		} finally {
			h.client.close();
		}
	});

	test("detects concurrent draft/audio conflicts without updating scores or leaking orphan keys", async () => {
		const h = await setupHarness();
		try {
			const webm = makeValidWebmBytes();
			expect(
				(await h.uploadAudio("att-writing", webm, { duration: "6" })).status,
			).toBe(200);

			// Sending stale feedbackAudioVersion -> 409 FEEDBACK_AUDIO_CONFLICT, scores untouched
			const conflictRes = await h.req(
				"POST",
				"/api/grading/att-writing/grade",
				{
					user: "teacher",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						scores: { task: 8, coherence: 8, lexical: 8, grammar: 8 },
						feedback: "Should fail",
						version: 1,
						feedbackAudioAction: "commit_draft",
						feedbackAudioVersion: 99,
					}),
				},
			);
			expect(conflictRes.status).toBe(409);
			expect(await conflictRes.json()).toMatchObject({
				code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
			});

			// Sending stale ai_grading_draft version -> 409 E-selfomy-alignment-011
			const aiConflict = await h.req("POST", "/api/grading/att-writing/grade", {
				user: "teacher",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					scores: { task: 8, coherence: 8, lexical: 8, grammar: 8 },
					feedback: "Should fail AI",
					version: 99,
					feedbackAudioAction: "commit_draft",
					feedbackAudioVersion: 1,
				}),
			});
			expect(aiConflict.status).toBe(409);
			expect(await aiConflict.json()).toMatchObject({
				code: AI_GRADING_CONFLICT_CODE,
			});

			// Ensure attempt remains ungraded and staging draft untouched
			const [att] = await h.db
				.select({ gradedAt: schema.quizAttempt.gradedAt })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-writing"));
			expect(att?.gradedAt).toBeNull();
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(
						and(
							eq(schema.gradingFeedbackAudioDraft.attemptId, "att-writing"),
							eq(schema.gradingFeedbackAudioDraft.version, 1),
						),
					),
			).toHaveLength(1);
		} finally {
			h.client.close();
		}
	});

	test("post-publish keep (and omitted feedbackAudioAction) preserves Audio v1 and cleans orphan staging keys (AC-19)", async () => {
		const h = await setupHarness();
		try {
			const v1 = makeValidWebmBytes(16);
			const v2 = makeValidM4aBytes(24);
			const v2b = makeValidM4aBytes(28);

			// Publish initial Audio v1 on att-hybrid
			expect(
				(await h.uploadAudio("att-hybrid", v1, { duration: "5" })).status,
			).toBe(200);
			expect(
				(
					await h.req("POST", "/api/grading/att-hybrid/grade", {
						user: "teacher",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({
							scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
							feedback: "V1 text",
							feedbackAudioAction: "commit_draft",
							feedbackAudioVersion: 1,
						}),
					})
				).status,
			).toBe(200);

			const [rowV1] = await h.db
				.select({ key: schema.quizAttempt.feedbackAudioKey })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-hybrid"));
			const keyV1 = rowV1?.key ?? "";
			expect(keyV1).toBeTruthy();
			expect(h.media.objects.has(keyV1)).toBe(true);

			// Simulate crash before POST /grade leaving orphan post-publish staging v2
			expect(
				(
					await h.uploadAudio("att-hybrid", v2, {
						contentType: "audio/mp4",
						duration: "15",
					})
				).status,
			).toBe(200);
			const [orphanRow1] = await h.db
				.select({ key: schema.gradingFeedbackAudioDraft.audioKey })
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid"));
			const keyV2 = orphanRow1?.key ?? "";
			expect(keyV2).toBeTruthy();
			expect(keyV2).not.toBe(keyV1);
			expect(h.media.objects.has(keyV2)).toBe(true);

			// Teacher updates scores/text with explicit feedbackAudioAction: "keep" -> keeps Audio v1, deletes staging + keyV2
			const keepExplicitRes = await h.req(
				"POST",
				"/api/grading/att-hybrid/grade",
				{
					user: "teacher",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
						feedback: "Updated text keep explicit",
						feedbackAudioAction: "keep",
					}),
				},
			);
			expect(keepExplicitRes.status).toBe(200);
			const keepExplicitGrade =
				(await keepExplicitRes.json()) as QuizAttemptGrade;
			expect(keepExplicitGrade.feedbackAudio?.durationSec).toBe(5);
			expect(keepExplicitGrade.feedbackAudio?.type).toBe("audio/webm");
			await h.flushBackground();

			const [afterKeepExplicit] = await h.db
				.select({ key: schema.quizAttempt.feedbackAudioKey })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-hybrid"));
			expect(afterKeepExplicit?.key).toBe(keyV1);
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid")),
			).toHaveLength(0);
			expect(h.media.objects.has(keyV1)).toBe(true);
			expect(h.media.objects.has(keyV2)).toBe(false);

			const stuRes = await h.req(
				"GET",
				"/api/student/attempts/att-hybrid/feedback-audio",
				{ user: "student1" },
			);
			expect(stuRes.status).toBe(200);
			expect(new Uint8Array(await stuRes.arrayBuffer())).toEqual(v1);

			// Defense-in-depth: omitted feedbackAudioAction post-publish with orphan replace staging also defaults to "keep"
			expect(
				(
					await h.uploadAudio("att-hybrid", v2b, {
						contentType: "audio/mp4",
						duration: "18",
					})
				).status,
			).toBe(200);
			const [orphanRow2] = await h.db
				.select({ key: schema.gradingFeedbackAudioDraft.audioKey })
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid"));
			const keyV2b = orphanRow2?.key ?? "";
			expect(keyV2b).toBeTruthy();
			expect(h.media.objects.has(keyV2b)).toBe(true);

			const omitActionRes = await h.req(
				"POST",
				"/api/grading/att-hybrid/grade",
				{
					user: "teacher",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						scores: { task: 7.5, coherence: 7, lexical: 7, grammar: 7 },
						feedback: "Updated text omit action",
					}),
				},
			);
			expect(omitActionRes.status).toBe(200);
			const omitActionGrade = (await omitActionRes.json()) as QuizAttemptGrade;
			expect(omitActionGrade.feedbackAudio?.durationSec).toBe(5);
			await h.flushBackground();

			const [afterOmitAction] = await h.db
				.select({ key: schema.quizAttempt.feedbackAudioKey })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-hybrid"));
			expect(afterOmitAction?.key).toBe(keyV1);
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid")),
			).toHaveLength(0);
			expect(h.media.objects.has(keyV1)).toBe(true);
			expect(h.media.objects.has(keyV2b)).toBe(false);

			// Defense-in-depth: omitted feedbackAudioAction post-publish with orphan delete staging also keeps Audio v1
			expect(
				(
					await h.req(
						"DELETE",
						"/api/grading/att-hybrid/feedback-audio?scope=effective",
						{ user: "teacher" },
					)
				).status,
			).toBe(200);
			const omitAfterDelStage = await h.req(
				"POST",
				"/api/grading/att-hybrid/grade",
				{
					user: "teacher",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						scores: { task: 8, coherence: 7, lexical: 7, grammar: 7 },
						feedback: "Updated text after orphan delete stage",
					}),
				},
			);
			expect(omitAfterDelStage.status).toBe(200);
			const afterDelStageGrade =
				(await omitAfterDelStage.json()) as QuizAttemptGrade;
			expect(afterDelStageGrade.feedbackAudio?.durationSec).toBe(5);
			await h.flushBackground();
			const [afterOrphanDel] = await h.db
				.select({ key: schema.quizAttempt.feedbackAudioKey })
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-hybrid"));
			expect(afterOrphanDel?.key).toBe(keyV1);
			expect(h.media.objects.has(keyV1)).toBe(true);
			expect(
				await h.db
					.select()
					.from(schema.gradingFeedbackAudioDraft)
					.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-hybrid")),
			).toHaveLength(0);
		} finally {
			h.client.close();
		}
	});

	test("pre-publish PUT audio draft followed by POST /grade with feedbackAudioAction: keep returns 409 FEEDBACK_AUDIO_CONFLICT", async () => {
		const h = await setupHarness();
		try {
			const webm = makeValidWebmBytes();
			expect(
				(
					await h.uploadAudio("att-writing", webm, {
						user: "ta",
						duration: "7",
					})
				).status,
			).toBe(200);

			const [draftRow] = await h.db
				.select({ key: schema.gradingFeedbackAudioDraft.audioKey })
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-writing"));
			const draftKey = draftRow?.key ?? "";
			expect(draftKey).toBeTruthy();
			expect(h.media.objects.has(draftKey)).toBe(true);

			const conflictRes = await h.req(
				"POST",
				"/api/grading/att-writing/grade",
				{
					user: "teacher",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
						feedback: "Stale client sending keep",
						version: 1,
						feedbackAudioAction: "keep",
					}),
				},
			);
			expect(conflictRes.status).toBe(409);
			expect(await conflictRes.json()).toMatchObject({
				code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
			});

			const [att] = await h.db
				.select({
					gradedAt: schema.quizAttempt.gradedAt,
					feedbackAudioKey: schema.quizAttempt.feedbackAudioKey,
				})
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-writing"));
			expect(att?.gradedAt).toBeNull();
			expect(att?.feedbackAudioKey).toBeNull();

			const drafts = await h.db
				.select()
				.from(schema.gradingFeedbackAudioDraft)
				.where(eq(schema.gradingFeedbackAudioDraft.attemptId, "att-writing"));
			expect(drafts).toHaveLength(1);
			expect(drafts[0]?.audioKey).toBe(draftKey);
			expect(h.media.objects.has(draftKey)).toBe(true);
		} finally {
			h.client.close();
		}
	});
});
