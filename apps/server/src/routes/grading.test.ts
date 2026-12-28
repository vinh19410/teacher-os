import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import type {
	AiGradingDraftView,
	GradingQueueResponse,
	GradingQueueV2Response,
	TeacherAttemptReview,
	TeacherAutoSubmission,
	TeacherSubmission,
} from "@teacher-os/api/contracts";
import {
	gradingQueueV2ResponseSchema,
	studentOverviewSchema,
	TRIAL_CREDITS,
	teacherAutoSubmissionSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/libsql";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type MediaStore } from "../app";
import { createFakeAiGrader } from "../lib/ai-grading/fake-grader";
import {
	ensureWallet,
	releaseCredits,
	reserveCredits,
} from "../lib/credits/wallet";
import { parsePartialGradeScores } from "../lib/quiz-grade";
import type { SessionUser } from "../session";
import { loadGradingQueue } from "./grading";
import { loadClassAssignmentItems } from "./student-class";

const CORS_ORIGINS = ["http://localhost:8001", "http://localhost:8003"];
const TEACHER_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
const TEACHER = { "x-test-user": "teacher-1" };

function createMemoryMediaStore() {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const store: MediaStore = {
		async put(key, body, { contentType }) {
			const bytes = new Uint8Array(await new Response(body).arrayBuffer());
			objects.set(key, { bytes, contentType });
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
	return { store, objects };
}

const sessionFor = async (headers: Headers): Promise<SessionUser | null> => {
	const userKey = headers.get("x-test-user");
	if (userKey === "teacher-1") {
		return {
			userId: "t-1",
			userName: "Cô Lan",
			role: "teacher",
		};
	}
	if (userKey === "teacher-2") {
		return {
			userId: "t-2",
			userName: "Thầy Nam",
			role: "teacher",
		};
	}
	// TOS-33 (#481): account-level vẫn teacher (không rơi gate student) —
	// quyền chi tiết do membership.role quyết (kernelCtx.role = "ta").
	if (userKey === "ta-1") {
		return {
			userId: "ta-u",
			userName: "Anh Tuấn (TA)",
			role: "teacher",
		};
	}
	if (userKey === "student-u") {
		return {
			userId: "u-s",
			userName: "Minh",
			email: "minh@gmail.com",
			emailVerified: true,
			role: "student",
		};
	}
	return null;
};

describe("teacher grading (/api/grading/:attemptId)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;
	const memory = createMemoryMediaStore();

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Academy 1" },
			{ id: "org-2", name: "Academy 2" },
		]);
		await libsql.insert(schema.user).values([
			{
				id: "t-1",
				name: "Cô Lan",
				email: "lan@test.local",
				role: "teacher",
			},
			{
				id: "t-2",
				name: "Thầy Nam",
				email: "nam@test.local",
				role: "teacher",
			},
		]);
		await libsql.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		]);
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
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
				id: "prompt-writing",
				orgId: "org-1",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "essay",
				title: "Writing Task 2",
				prompt: "<p>Some people think that children should learn to code.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "<p>Ít nhất 250 từ.</p>",
				status: "ready",
			},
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
			["ca-w", "prompt-writing"],
			["ca-w-open", "prompt-writing"],
			["ca-s", "prompt-speaking"],
			["ca-s2", "prompt-speaking"],
			["ca-r", "prompt-reading"],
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
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-w",
				orgId: "org-1",
				assignmentId: "ca-w",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "My essay line 1\nline 2",
				submittedAt: new Date("2026-10-05T01:00:00Z"),
			},
			{
				id: "att-w-open",
				orgId: "org-1",
				assignmentId: "ca-w-open",
				studentId: "student-1",
				status: "in_progress",
				questionsSnapshot: "[]",
			},
			{
				id: "att-s",
				orgId: "org-1",
				assignmentId: "ca-s",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				mediaKey: "quiz-media/org-1/att-s/k1",
				mediaName: "bai-noi.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 4,
				mediaUploadedAt: new Date("2026-10-05T01:30:00Z"),
				submittedAt: new Date("2026-10-05T01:35:00Z"),
			},
			{
				id: "att-s2",
				orgId: "org-1",
				assignmentId: "ca-s2",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				mediaKey: "quiz-media/org-1/att-s2/k2",
				mediaName: "bai-noi-2.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 2,
				mediaUploadedAt: new Date("2026-10-05T02:00:00Z"),
				submittedAt: new Date("2026-10-05T02:05:00Z"),
			},
			{
				id: "att-r",
				orgId: "org-1",
				assignmentId: "ca-r",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "A", alts: "", pin: null },
				]),
				answers: JSON.stringify({ 0: "A" }),
				correctCount: 1,
				submittedAt: new Date("2026-10-05T03:00:00Z"),
			},
		]);
		memory.objects.set("quiz-media/org-1/att-s/k1", {
			bytes: new Uint8Array([1, 2, 3, 4]),
			contentType: "audio/mpeg",
		});
		memory.objects.set("quiz-media/org-1/att-s2/k2", {
			bytes: new Uint8Array([9, 9]),
			contentType: "audio/mpeg",
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
			getMediaStore: () => memory.store,
		});
	});

	const gradeBody = (scores: unknown, feedback = "Tốt.") =>
		JSON.stringify({ scores, feedback });

	async function postGrade(
		attemptId: string,
		body: string,
		user: Record<string, string> = TEACHER,
		origin = TEACHER_ORIGIN,
	) {
		return app.request(`/api/grading/${attemptId}/grade`, {
			method: "POST",
			headers: {
				...user,
				origin,
				"content-type": "application/json",
			},
			body,
		});
	}

	test("GET trả bài Writing kèm đề, essay, học viên và grade null", async () => {
		const res = await app.request("/api/grading/att-w", { headers: TEACHER });
		expect(res.status).toBe(200);
		const json = (await res.json()) as TeacherSubmission;
		expect(json.skill).toBe("writing");
		expect(json.essay).toBe("My essay line 1\nline 2");
		expect(json.media).toBeNull();
		expect(json.grade).toBeNull();
		expect(json.student.name).toBe("Minh Tran");
		expect(json.prompt.prompt).toContain("Some people think");
		expect(json.className).toBe("IELTS Foundation");
	});

	test("GET trả bài Speaking kèm metadata file nói", async () => {
		const res = await app.request("/api/grading/att-s", { headers: TEACHER });
		expect(res.status).toBe(200);
		const json = (await res.json()) as TeacherSubmission;
		expect(json.skill).toBe("speaking");
		expect(json.essay).toBeNull();
		expect(json.media?.name).toBe("bai-noi.mp3");
		expect(json.media?.size).toBe(4);
	});

	test("GET bài thuộc org khác trả 404 (IDOR)", async () => {
		const res = await app.request("/api/grading/att-w", {
			headers: { "x-test-user": "teacher-2" },
		});
		expect(res.status).toBe(404);
	});

	test("GET attempt chưa nộp trả 409 NOT_SUBMITTED", async () => {
		const res = await app.request("/api/grading/att-w-open", {
			headers: TEACHER,
		});
		expect(res.status).toBe(409);
		const json = (await res.json()) as { code?: string };
		expect(json.code).toBe("NOT_SUBMITTED");
	});

	test("GET đề reading trả 400 SKILL_NOT_GRADABLE", async () => {
		const res = await app.request("/api/grading/att-r", { headers: TEACHER });
		expect(res.status).toBe(400);
		const json = (await res.json()) as { code?: string };
		expect(json.code).toBe("SKILL_NOT_GRADABLE");
	});

	test("GET bằng session học viên trả 403 (role gate app)", async () => {
		const res = await app.request("/api/grading/att-w", {
			headers: { "x-test-user": "student-u" },
		});
		expect(res.status).toBe(403);
	});

	test("GET media Speaking stream đúng bytes và header khoá cứng", async () => {
		const res = await app.request("/api/grading/att-s/media", {
			headers: TEACHER,
		});
		expect(res.status).toBe(200);
		const bytes = new Uint8Array(await res.arrayBuffer());
		expect([...bytes]).toEqual([1, 2, 3, 4]);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("content-security-policy")).toBe(
			"default-src 'none'; sandbox",
		);
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect(res.headers.get("cross-origin-resource-policy")).toBe("same-site");
	});

	test("GET media trả 404 cho Writing và cho attempt org khác", async () => {
		const resWriting = await app.request("/api/grading/att-w/media", {
			headers: TEACHER,
		});
		expect(resWriting.status).toBe(404);
		const resForeign = await app.request("/api/grading/att-s/media", {
			headers: { "x-test-user": "teacher-2" },
		});
		expect(resForeign.status).toBe(404);
	});

	test("POST grade lần đầu tính band 6.5 và GET thấy điểm", async () => {
		const res = await postGrade(
			"att-w",
			gradeBody(
				{
					task: 6,
					coherence: 6.5,
					lexical: 6,
					grammar: 6.5,
				},
				"Tốt.\nCần thêm ví dụ.",
			),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as {
			band: number;
			feedback: string;
			gradedAt: string;
		};
		expect(json.band).toBe(6.5);
		expect(json.feedback).toBe("Tốt.\nCần thêm ví dụ.");
		expect(json.gradedAt).toBeTruthy();

		const after = await app.request("/api/grading/att-w", { headers: TEACHER });
		const submission = (await after.json()) as TeacherSubmission;
		expect(submission.grade?.band).toBe(6.5);
		expect(submission.grade?.scores.task).toBe(6);
	});

	test("POST grade lần hai ghi đè: band 7, feedback rỗng", async () => {
		const res = await postGrade(
			"att-w",
			gradeBody({ task: 7, coherence: 7, lexical: 7, grammar: 7 }, ""),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as { band: number };
		expect(json.band).toBe(7);

		const after = await app.request("/api/grading/att-w", { headers: TEACHER });
		const submission = (await after.json()) as TeacherSubmission;
		expect(submission.grade?.band).toBe(7);
		expect(submission.grade?.feedback).toBe("");
	});

	test("POST grade Speaking chỉ nhận bộ tiêu chí Speaking", async () => {
		const wrong = await postGrade(
			"att-s",
			gradeBody({ task: 7, coherence: 7, lexical: 7, grammar: 7 }),
		);
		expect(wrong.status).toBe(400);
		const right = await postGrade(
			"att-s",
			gradeBody({ fluency: 7, lexical: 7, grammar: 7, pronunciation: 7 }),
		);
		expect(right.status).toBe(200);
		const json = (await right.json()) as { band: number };
		expect(json.band).toBe(7);
	});

	test.each([
		["thiếu một tiêu chí", { task: 6, coherence: 6, lexical: 6 }],
		["thừa key", { task: 6, coherence: 6, lexical: 6, grammar: 6, extra: 5 }],
		["điểm lẻ 0.25", { task: 6.25, coherence: 6, lexical: 6, grammar: 6 }],
		["điểm trên 9", { task: 9.5, coherence: 6, lexical: 6, grammar: 6 }],
		["điểm âm", { task: -1, coherence: 6, lexical: 6, grammar: 6 }],
	])("POST grade scores sai (%s) trả 400", async (_name, scores) => {
		const res = await postGrade("att-w", gradeBody(scores));
		expect(res.status).toBe(400);
	});

	test("POST grade nhận xét quá 5000 ký tự trả 400", async () => {
		const res = await postGrade(
			"att-w",
			gradeBody(
				{ task: 6, coherence: 6, lexical: 6, grammar: 6 },
				"a".repeat(5001),
			),
		);
		expect(res.status).toBe(400);
	});

	test("POST grade thiếu feedback trả 400", async () => {
		const res = await postGrade(
			"att-w",
			JSON.stringify({
				scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			}),
		);
		expect(res.status).toBe(400);
	});

	test("POST grade chặn attempt chưa nộp, đề reading và org khác", async () => {
		const open = await postGrade(
			"att-w-open",
			gradeBody({ task: 6, coherence: 6, lexical: 6, grammar: 6 }),
		);
		expect(open.status).toBe(409);
		const reading = await postGrade(
			"att-r",
			gradeBody({ task: 6, coherence: 6, lexical: 6, grammar: 6 }),
		);
		expect(reading.status).toBe(400);
		const json = (await reading.json()) as { code?: string };
		expect(json.code).toBe("SKILL_NOT_GRADABLE");
		const foreign = await postGrade(
			"att-w",
			gradeBody({ task: 6, coherence: 6, lexical: 6, grammar: 6 }),
			{ "x-test-user": "teacher-2" },
		);
		expect(foreign.status).toBe(404);
	});

	test("POST grade với origin lạ trả 403", async () => {
		const res = await postGrade(
			"att-w",
			gradeBody({ task: 6, coherence: 6, lexical: 6, grammar: 6 }),
			TEACHER,
			"https://evil.example",
		);
		expect(res.status).toBe(403);
	});

	test("Snapshot kernel mang attemptId/gradedAt/band theo target", async () => {
		const res = await app.request("/api/kernel", { headers: TEACHER });
		expect(res.status).toBe(200);
		const snapshot = (await res.json()) as {
			classAssignments: Array<{
				id: string;
				targets: Array<{
					studentId: string;
					attemptId: string | null;
					gradedAt: string | null;
					band: number | null;
				}>;
			}>;
		};
		const graded = snapshot.classAssignments.find((a) => a.id === "ca-w");
		expect(graded?.targets[0]).toMatchObject({
			studentId: "student-1",
			attemptId: "att-w",
			band: 7,
		});
		expect(graded?.targets[0]?.gradedAt).toBeTruthy();
		const open = snapshot.classAssignments.find((a) => a.id === "ca-w-open");
		expect(open?.targets[0]).toMatchObject({
			studentId: "student-1",
			attemptId: null,
			band: null,
			gradedAt: null,
		});
	});

	test("Summary học viên có grade khi đã chấm, không có key khi chưa", async () => {
		const graded = await app.request("/api/student/attempts/att-w", {
			headers: { "x-test-user": "student-u" },
		});
		expect(graded.status).toBe(200);
		const gradedJson = (await graded.json()) as {
			grade?: { band: number; feedback: string };
			part?: string;
		};
		expect(gradedJson.grade?.band).toBe(7);
		expect(gradedJson.grade?.feedback).toBe("");
		expect(gradedJson.part).toBe("task2");

		const ungraded = await app.request("/api/student/attempts/att-s2", {
			headers: { "x-test-user": "student-u" },
		});
		expect(ungraded.status).toBe(200);
		const ungradedJson = (await ungraded.json()) as Record<string, unknown>;
		expect("grade" in ungradedJson).toBe(false);
		expect("part" in ungradedJson).toBe(false);
	});

	test.each([
		["GET bài nộp", "/api/grading/att-w", "GET", undefined],
		["GET media", "/api/grading/att-s/media", "GET", undefined],
	])("Không session trả 401 (%s)", async (_name, url, method) => {
		const res = await app.request(url, { method });
		expect(res.status).toBe(401);
	});

	test("POST grade không session trả 401", async () => {
		const res = await postGrade(
			"att-w",
			gradeBody({ task: 6, coherence: 6, lexical: 6, grammar: 6 }),
			{},
		);
		expect(res.status).toBe(401);
	});
});

describe("essay annotations (/api/grading/:attemptId/annotations)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;
	// Essay cố định cho bộ test highlight: "It was a fine day in Hanoi."
	// "fine" = (9, 13), "day" = (14, 17).
	const ANNOT_ESSAY = "It was a fine day in Hanoi.";

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Academy 1" },
			{ id: "org-2", name: "Academy 2" },
		]);
		await libsql.insert(schema.user).values([
			{
				id: "t-1",
				name: "Cô Lan",
				email: "lan@test.local",
				role: "teacher",
			},
			{
				id: "t-2",
				name: "Thầy Nam",
				email: "nam@test.local",
				role: "teacher",
			},
		]);
		await libsql.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		]);
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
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
				id: "prompt-writing",
				orgId: "org-1",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "essay",
				title: "Writing Task 2",
				prompt: "<p>Some people think that children should learn to code.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "<p>Ít nhất 250 từ.</p>",
				status: "ready",
			},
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
		]);
		for (const id of ["ca-w", "ca-w2", "ca-w3", "ca-w4", "ca-s"]) {
			const promptId = id === "ca-s" ? "prompt-speaking" : "prompt-writing";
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
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-w",
				orgId: "org-1",
				assignmentId: "ca-w",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Another essay for cross-attempt checks.",
				submittedAt: new Date("2026-10-06T00:30:00Z"),
			},
			{
				id: "att-w2",
				orgId: "org-1",
				assignmentId: "ca-w2",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: ANNOT_ESSAY,
				submittedAt: new Date("2026-10-06T01:00:00Z"),
			},
			{
				id: "att-w2-open",
				orgId: "org-1",
				assignmentId: "ca-w3",
				studentId: "student-1",
				status: "in_progress",
				questionsSnapshot: "[]",
			},
			{
				id: "att-w-html",
				orgId: "org-1",
				assignmentId: "ca-w4",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay:
					"<p>Remote learning has widened the gap.</p><p>Cost &amp; time matter.</p>",
				submittedAt: new Date("2026-10-06T01:15:00Z"),
			},
			{
				id: "att-s",
				orgId: "org-1",
				assignmentId: "ca-s",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				mediaKey: "quiz-media/org-1/att-s/k1",
				mediaName: "bai-noi.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 4,
				mediaUploadedAt: new Date("2026-10-06T01:30:00Z"),
				submittedAt: new Date("2026-10-06T01:35:00Z"),
			},
		]);

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		});
	});

	const jsonHeaders = (
		user: Record<string, string> = TEACHER,
		origin = TEACHER_ORIGIN,
		withContentType = true,
	): Record<string, string> => {
		const headers: Record<string, string> = { ...user, origin };
		if (withContentType) headers["content-type"] = "application/json";
		return headers;
	};

	const postAnnotation = (
		attemptId: string,
		body: unknown,
		user: Record<string, string> = TEACHER,
		origin = TEACHER_ORIGIN,
		withContentType = true,
	) =>
		app.request(`/api/grading/${attemptId}/annotations`, {
			method: "POST",
			headers: jsonHeaders(user, origin, withContentType),
			body: typeof body === "string" ? body : JSON.stringify(body),
		});

	const patchAnnotation = (
		attemptId: string,
		annotationId: string,
		body: unknown,
		user: Record<string, string> = TEACHER,
	) =>
		app.request(`/api/grading/${attemptId}/annotations/${annotationId}`, {
			method: "PATCH",
			headers: jsonHeaders(user),
			body: JSON.stringify(body),
		});

	const deleteAnnotation = (
		attemptId: string,
		annotationId: string,
		user: Record<string, string> = TEACHER,
	) =>
		app.request(`/api/grading/${attemptId}/annotations/${annotationId}`, {
			method: "DELETE",
			headers: jsonHeaders(user),
		});

	const getSubmission = async (attemptId: string) => {
		const res = await app.request(`/api/grading/${attemptId}`, {
			headers: TEACHER,
		});
		return (await res.json()) as TeacherSubmission;
	};

	/** Body error mang `code` (OVERLAP, INVALID_SPAN…) — đọc gọn một dòng. */
	const errorCode = async (res: Response) =>
		((await res.json()) as { code?: string }).code;

	test("POST hợp lệ trả 201 và GET thấy annotation", async () => {
		const res = await postAnnotation("att-w2", {
			start: 9,
			end: 13,
			note: "Dùng 'pleasant' tự nhiên hơn.",
		});
		expect(res.status).toBe(201);
		const created = (await res.json()) as {
			id: string;
			start: number;
			end: number;
			note: string;
		};
		expect(created).toMatchObject({
			start: 9,
			end: 13,
			note: "Dùng 'pleasant' tự nhiên hơn.",
		});
		expect(created.id).toBeTruthy();

		const submission = await getSubmission("att-w2");
		expect(submission.annotations).toHaveLength(1);
		expect(submission.annotations?.[0]).toMatchObject({
			start: 9,
			end: 13,
			note: "Dùng 'pleasant' tự nhiên hơn.",
		});
	});

	test("POST thứ tự ngược thì GET vẫn sắp theo start", async () => {
		const res = await postAnnotation("att-w2", {
			start: 22,
			end: 27,
			note: "",
		});
		expect(res.status).toBe(201);
		const submission = await getSubmission("att-w2");
		expect(submission.annotations?.map((a) => [a.start, a.end])).toEqual([
			[9, 13],
			[22, 27],
		]);
	});

	test("POST chồng một phần trả 409 OVERLAP; chạm biên vẫn 201", async () => {
		const overlap = await postAnnotation("att-w2", {
			start: 10,
			end: 14,
			note: "",
		});
		expect(overlap.status).toBe(409);
		expect(await errorCode(overlap)).toBe("OVERLAP");
		const touching = await postAnnotation("att-w2", {
			start: 14,
			end: 17,
			note: "",
		});
		expect(touching.status).toBe(201);
	});

	test("POST offset sai biên/toàn khoảng trắng/quá dài trả 400 INVALID_SPAN", async () => {
		const beyond = await postAnnotation("att-w2", {
			start: 0,
			end: 1000,
			note: "",
		});
		expect(beyond.status).toBe(400);
		expect(await errorCode(beyond)).toBe("INVALID_SPAN");
		const whitespace = await postAnnotation("att-w2", {
			start: 6,
			end: 7,
			note: "",
		});
		expect(whitespace.status).toBe(400);
		expect(await errorCode(whitespace)).toBe("INVALID_SPAN");
	});

	test("POST body sai (end<=start, thừa key, note quá dài) trả 400", async () => {
		const reversed = await postAnnotation("att-w2", { start: 5, end: 5 });
		expect(reversed.status).toBe(400);
		const extraKey = await postAnnotation("att-w2", {
			start: 0,
			end: 2,
			note: "",
			extra: true,
		});
		expect(extraKey.status).toBe(400);
		const longNote = await postAnnotation("att-w2", {
			start: 0,
			end: 2,
			note: "x".repeat(1001),
		});
		expect(longNote.status).toBe(400);
	});

	test("POST trên attempt Speaking trả 400 SKILL_NOT_ANNOTATABLE", async () => {
		const res = await postAnnotation("att-s", { start: 0, end: 2, note: "" });
		expect(res.status).toBe(400);
		expect(await errorCode(res)).toBe("SKILL_NOT_ANNOTATABLE");
		const submission = await getSubmission("att-s");
		expect(submission.annotations).toEqual([]);
	});

	test("POST attempt chưa nộp trả 409 NOT_SUBMITTED", async () => {
		const res = await postAnnotation("att-w2-open", {
			start: 0,
			end: 2,
			note: "",
		});
		expect(res.status).toBe(409);
		expect(await errorCode(res)).toBe("NOT_SUBMITTED");
	});

	test("POST giáo viên org khác trả 404 (IDOR)", async () => {
		const res = await postAnnotation(
			"att-w2",
			{ start: 0, end: 2, note: "" },
			{ "x-test-user": "teacher-2" },
		);
		expect(res.status).toBe(404);
	});

	test("PATCH đổi note thì GET thấy note mới", async () => {
		const submission = await getSubmission("att-w2");
		const target = submission.annotations?.find((a) => a.start === 9);
		expect(target).toBeTruthy();
		const res = await patchAnnotation("att-w2", target?.id ?? "", {
			note: "Chữa lại: dùng quá khứ đơn.",
		});
		expect(res.status).toBe(200);
		const updated = (await res.json()) as { note: string };
		expect(updated.note).toBe("Chữa lại: dùng quá khứ đơn.");
		const after = await getSubmission("att-w2");
		expect(after.annotations?.find((a) => a.start === 9)?.note).toBe(
			"Chữa lại: dùng quá khứ đơn.",
		);
	});

	test("PATCH/DELETE annotationId của attempt khác cùng org trả 404", async () => {
		const submission = await getSubmission("att-w2");
		const foreignId = submission.annotations?.[0]?.id ?? "";
		expect(foreignId).toBeTruthy();
		const patched = await patchAnnotation("att-w2", foreignId, { note: "x" });
		expect(patched.status).toBe(200);
		// att-w (writing, org-1) nhưng annotation thuộc att-w2 → 0 rows.
		const wrongAttempt = await app.request(
			`/api/grading/att-w/annotations/${foreignId}`,
			{ method: "PATCH", headers: jsonHeaders(), body: '{"note":"x"}' },
		);
		expect(wrongAttempt.status).toBe(404);
		const wrongAttemptDelete = await app.request(
			`/api/grading/att-w/annotations/${foreignId}`,
			{ method: "DELETE", headers: jsonHeaders() },
		);
		expect(wrongAttemptDelete.status).toBe(404);
	});

	test("PATCH annotation không tồn tại trả 404", async () => {
		const res = await patchAnnotation("att-w2", "no-such-id", { note: "x" });
		expect(res.status).toBe(404);
	});

	test("DELETE trả 204 và GET không còn annotation", async () => {
		const submission = await getSubmission("att-w2");
		const before = submission.annotations?.length ?? 0;
		const target = submission.annotations?.[submission.annotations.length - 1];
		expect(target).toBeTruthy();
		const res = await deleteAnnotation("att-w2", target?.id ?? "");
		expect(res.status).toBe(204);
		const after = await getSubmission("att-w2");
		expect(after.annotations).toHaveLength(before - 1);
	});

	test("Không session trả 401 cho cả 3 route", async () => {
		const post = await postAnnotation("att-w2", { start: 0, end: 2 }, {});
		expect(post.status).toBe(401);
		const patch = await patchAnnotation("att-w2", "any", { note: "" }, {});
		expect(patch.status).toBe(401);
		const del = await deleteAnnotation("att-w2", "any", {});
		expect(del.status).toBe(401);
	});

	test("Origin lạ trả 403, session học viên trả 403", async () => {
		const evil = await postAnnotation(
			"att-w2",
			{ start: 0, end: 2 },
			TEACHER,
			"https://evil.example",
		);
		expect(evil.status).toBe(403);
		const student = await postAnnotation(
			"att-w2",
			{ start: 0, end: 2 },
			{ "x-test-user": "student-u" },
		);
		expect(student.status).toBe(403);
	});

	test("POST thiếu Content-Type application/json trả 415", async () => {
		const res = await postAnnotation(
			"att-w2",
			{ start: 0, end: 2 },
			TEACHER,
			TEACHER_ORIGIN,
			false,
		);
		expect(res.status).toBe(415);
	});

	test("PATCH/DELETE giáo viên org khác trả 404 (IDOR)", async () => {
		const submission = await getSubmission("att-w2");
		const foreignId = submission.annotations?.[0]?.id ?? "";
		const patched = await patchAnnotation(
			"att-w2",
			foreignId,
			{ note: "x" },
			{ "x-test-user": "teacher-2" },
		);
		expect(patched.status).toBe(404);
		const deleted = await deleteAnnotation("att-w2", foreignId, {
			"x-test-user": "teacher-2",
		});
		expect(deleted.status).toBe(404);
	});

	test("POST highlight thứ 201 trả 400 TOO_MANY_ANNOTATIONS", async () => {
		const submission = await getSubmission("att-w2");
		const current = submission.annotations?.length ?? 0;
		await libsql.insert(schema.quizAttemptAnnotation).values(
			Array.from({ length: 200 - current }, (_, i) => ({
				id: `seed-ann-${i}`,
				orgId: "org-1",
				attemptId: "att-w2",
				startOffset: 0,
				endOffset: 1,
			})),
		);
		// Mọi slot đã bị seed chiếm (0,1) — POST đoạn khác vẫn chạm trần 200.
		const res = await postAnnotation("att-w2", { start: 3, end: 4, note: "" });
		expect(res.status).toBe(400);
		expect(await errorCode(res)).toBe("TOO_MANY_ANNOTATIONS");
	});

	test("Essay chứa HTML (<p>, &amp;): GET trả plain, POST/PATCH trả offset plain nhưng DB lưu offset raw, lọc bỏ annotation nằm trọn trong thẻ (#382)", async () => {
		const before = await getSubmission("att-w-html");
		expect(before.essay).toBe(
			"Remote learning has widened the gap.\nCost & time matter.",
		);

		// "Cost & time" trên plain = 37..48, ứng với raw 46..61 ("Cost &amp; time").
		const created = await postAnnotation("att-w-html", {
			start: 37,
			end: 48,
			note: "rõ ý",
		});
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as {
			id: string;
			start: number;
			end: number;
			note: string;
		};
		expect(createdBody).toMatchObject({
			start: 37,
			end: 48,
			note: "rõ ý",
		});

		const [stored] = await libsql
			.select()
			.from(schema.quizAttemptAnnotation)
			.where(eq(schema.quizAttemptAnnotation.id, createdBody.id));
		expect(stored?.startOffset).toBe(46);
		expect(stored?.endOffset).toBe(61);

		const patched = await patchAnnotation("att-w-html", createdBody.id, {
			note: "rõ ý — giữ nguyên",
		});
		expect(patched.status).toBe(200);
		expect(await patched.json()).toMatchObject({
			id: createdBody.id,
			start: 37,
			end: 48,
			note: "rõ ý — giữ nguyên",
		});

		// Annotation cũ nằm trọn trong thẻ mở `<p>` (raw 0..3) bị lọc bỏ khỏi GET.
		await libsql.insert(schema.quizAttemptAnnotation).values({
			id: "ann-tag-only",
			orgId: "org-1",
			attemptId: "att-w-html",
			startOffset: 0,
			endOffset: 3,
			note: "trong thẻ",
		});

		const after = await getSubmission("att-w-html");
		expect(after.annotations).toEqual([
			{
				id: createdBody.id,
				start: 37,
				end: 48,
				note: "rõ ý — giữ nguyên",
			},
		]);
	});
});

type HonoApp = {
	request(
		input: RequestInfo | URL,
		requestInit?: RequestInit,
	): Response | Promise<Response>;
};

describe("GET /api/grading (queue #383)", () => {
	let app: HonoApp;
	let libsql: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Academy 1" },
			{ id: "org-2", name: "Academy 2" },
		]);
		await libsql.insert(schema.user).values([
			{
				id: "t-1",
				name: "Cô Lan",
				email: "lan@test.local",
				role: "teacher",
			},
			{
				id: "t-2",
				name: "Thầy Nam",
				email: "nam@test.local",
				role: "teacher",
			},
		]);
		await libsql.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		]);
		await libsql.insert(schema.student).values([
			{
				id: "student-1",
				orgId: "org-1",
				name: "Minh Tran",
				email: "minh@gmail.com",
				phone: "0901234567",
			},
			{
				id: "student-2",
				orgId: "org-2",
				name: "Khánh",
				email: "khanh@gmail.com",
				phone: "0909999999",
			},
		]);
		await libsql.insert(schema.classTable).values([
			{
				id: "class-1",
				orgId: "org-1",
				name: "IELTS Foundation",
				level: "IELTS 5.0–6.0",
				mode: "Online",
				schedule: "T2 & T5 18:30–20:00",
				sessionsDone: 0,
				sessionsTotal: 20,
				status: "active",
			},
			{
				id: "class-2",
				orgId: "org-2",
				name: "Org 2 Class",
				level: "IELTS 6.0",
				mode: "Online",
				schedule: "T3",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
		]);
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "p-w-t1",
				orgId: "org-1",
				task: "task1",
				genre: "chart",
				skill: "writing",
				part: "task1",
				type: "chart",
				title: "Writing Task 1 Prompt",
				prompt: "<p>Chart prompt</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-w-t2",
				orgId: "org-1",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "essay",
				title: "Writing Task 2 Prompt",
				prompt: "<p>Essay prompt</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-s-p2",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "speaking",
				part: "part2",
				type: "place",
				title: "Speaking Part 2 Prompt",
				prompt: "",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-r-p1",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "mcq",
				title: "Reading Prompt",
				prompt: "",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-org2-w",
				orgId: "org-2",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "essay",
				title: "Org 2 Writing",
				prompt: "<p>Org 2</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);
		await libsql.insert(schema.classAssignment).values([
			{
				id: "ca-assign-w",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-w-t2",
				title: "Bài giao Writing tuần 1",
				due: "2026-10-30",
			},
			{
				id: "ca-assign-r",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-r-p1",
				title: "Bài giao Reading",
				due: "2026-10-30",
			},
			{
				id: "ca-org2",
				orgId: "org-2",
				classId: "class-2",
				promptId: "p-org2-w",
				title: "Bài giao Org 2",
				due: "2026-10-30",
			},
		]);

		// Đề tự luyện: 1 đề 2 part (task1 + task2), 1 đề speaking 0 part, 1 đề reading.
		await libsql.insert(schema.assignmentTest).values([
			{
				id: "test-w-2parts",
				orgId: "org-1",
				title: "Mock Writing Full (2 parts)",
				skill: "writing",
				status: "ready",
			},
			{
				id: "test-s-nopart",
				orgId: "org-1",
				title: "Mock Speaking No Part",
				skill: "speaking",
				status: "ready",
			},
			{
				id: "test-r-practice",
				orgId: "org-1",
				title: "Mock Reading Practice",
				skill: "reading",
				status: "ready",
			},
		]);
		await libsql.insert(schema.assignmentTestPart).values([
			{
				id: "atp-2",
				testId: "test-w-2parts",
				promptId: "p-w-t2",
				part: "task2",
				position: 2,
			},
			{
				id: "atp-1",
				testId: "test-w-2parts",
				promptId: "p-w-t1",
				part: "task1",
				position: 1,
			},
		]);

		await libsql.insert(schema.quizAttempt).values([
			// 1. Assignment writing — đã chấm (nộp mới nhất nhưng đã chấm -> đứng sau bài chờ chấm)
			{
				id: "q-assign-graded",
				orgId: "org-1",
				assignmentId: "ca-assign-w",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Graded essay",
				startedAt: new Date("2026-10-20T08:00:00.000Z"),
				submittedAt: new Date("2026-10-20T09:00:00.000Z"),
				gradeScores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
				gradeFeedback: "Tốt",
				gradedAt: new Date("2026-10-20T10:00:00.000Z"),
			},
			// 2. Practice writing (2 parts) — chờ chấm (nộp sớm hơn bài đã chấm nhưng phải đứng trước)
			{
				id: "q-prac-w-await",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-w-2parts",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Practice essay",
				startedAt: new Date("2026-10-19T08:00:00.000Z"),
				submittedAt: new Date("2026-10-19T09:00:00.000Z"),
			},
			// 3. Practice speaking (0 parts) — chờ chấm (nộp mới hơn q-prac-w-await -> đứng đầu tiên)
			{
				id: "q-prac-s-await",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-s-nopart",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-19T10:00:00.000Z"),
				submittedAt: new Date("2026-10-19T11:00:00.000Z"),
			},
			// Các dòng phải bị loại:
			// - in_progress
			{
				id: "q-in-progress",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-w-2parts",
				studentId: "student-1",
				mode: "practice",
				status: "in_progress",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-20T11:00:00.000Z"),
			},
			// - reading assignment
			{
				id: "q-reading-assign",
				orgId: "org-1",
				assignmentId: "ca-assign-r",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-20T11:00:00.000Z"),
				submittedAt: new Date("2026-10-20T11:30:00.000Z"),
			},
			// - reading practice
			{
				id: "q-reading-prac",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-r-practice",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-20T11:00:00.000Z"),
				submittedAt: new Date("2026-10-20T11:30:00.000Z"),
			},
			// - practice đề đã xoá (testId null)
			{
				id: "q-deleted-test",
				orgId: "org-1",
				assignmentId: null,
				testId: null,
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-20T11:00:00.000Z"),
				submittedAt: new Date("2026-10-20T11:30:00.000Z"),
			},
			// - org khác (IDOR)
			{
				id: "q-org2",
				orgId: "org-2",
				assignmentId: "ca-org2",
				studentId: "student-2",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-20T11:00:00.000Z"),
				submittedAt: new Date("2026-10-20T11:30:00.000Z"),
			},
		]);

		app = buildApp({
			getDb: () => libsql,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		});
	});

	test("trả 401 khi không có session và 403 khi gọi bằng session học viên", async () => {
		const unauth = await app.request("/api/grading");
		expect(unauth.status).toBe(401);
		const studentRes = await app.request("/api/grading", {
			headers: { "x-test-user": "student-u" },
		});
		expect(studentRes.status).toBe(403);
	});

	test("hợp nhất assignment + practice, không nhân bản đề 2 part, fallback part rỗng, lọc đúng org/skill/status và sắp chờ chấm trước", async () => {
		const res = await app.request("/api/grading", { headers: TEACHER });
		expect(res.status).toBe(200);
		const body = (await res.json()) as GradingQueueResponse;
		expect(body.items.map((i) => i.attemptId)).toEqual([
			"q-prac-s-await",
			"q-prac-w-await",
			"q-assign-graded",
		]);

		// Đề speaking không có part -> part: ""
		expect(body.items[0]).toEqual({
			attemptId: "q-prac-s-await",
			mode: "practice",
			classId: "",
			className: "Luyện tập",
			title: "Mock Speaking No Part",
			due: "",
			student: { id: "student-1", name: "Minh Tran" },
			skill: "speaking",
			part: "",
			submittedAt: "2026-10-19T11:00:00.000Z",
			grade: null,
			aiStatus: null,
			aiGradingMode: null,
		});

		// Đề writing 2 part -> chỉ 1 dòng, part lấy từ position nhỏ nhất (task1)
		expect(body.items[1]).toEqual({
			attemptId: "q-prac-w-await",
			mode: "practice",
			classId: "",
			className: "Luyện tập",
			title: "Mock Writing Full (2 parts)",
			due: "",
			student: { id: "student-1", name: "Minh Tran" },
			skill: "writing",
			part: "task1",
			submittedAt: "2026-10-19T09:00:00.000Z",
			grade: null,
			aiStatus: null,
			aiGradingMode: null,
		});

		// Bài giao theo lớp đã chấm
		expect(body.items[2]).toEqual({
			attemptId: "q-assign-graded",
			mode: "assignment",
			classId: "class-1",
			className: "IELTS Foundation",
			title: "Bài giao Writing tuần 1",
			due: "2026-10-30",
			student: { id: "student-1", name: "Minh Tran" },
			skill: "writing",
			part: "task2",
			submittedAt: "2026-10-20T09:00:00.000Z",
			grade: {
				scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
				band: 6.5,
				feedback: "Tốt",
				gradedAt: "2026-10-20T10:00:00.000Z",
			},
			aiStatus: null,
			aiGradingMode: null,
		});
	});

	test("bảo toàn bài chờ chấm khi vượt giới hạn nhánh (branchLimit = 2) và chia chunk >50 đề tự luyện", async () => {
		// Thêm 2 bài practice ĐÃ CHẤM nộp mới hơn q-prac-w-await và q-prac-s-await
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "q-prac-graded-new-1",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-w-2parts",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-21T01:00:00.000Z"),
				submittedAt: new Date("2026-10-21T02:00:00.000Z"),
				gradeScores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				gradeFeedback: "OK",
				gradedAt: new Date("2026-10-21T03:00:00.000Z"),
			},
			{
				id: "q-prac-graded-new-2",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-w-2parts",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-21T04:00:00.000Z"),
				submittedAt: new Date("2026-10-21T05:00:00.000Z"),
				gradeScores: { task: 7.5, coherence: 7.5, lexical: 7.5, grammar: 7.5 },
				gradeFeedback: "OK 2",
				gradedAt: new Date("2026-10-21T06:00:00.000Z"),
			},
		]);

		// Với branchLimit = 2 trên nhánh practice (đang có 2 bài chờ chấm cũ + 2 bài đã chấm mới),
		// cả 2 bài chờ chấm cũ PHẢI được giữ lại, 2 bài đã chấm mới bị cắt bởi limit(2).
		const limited = await loadGradingQueue(libsql, "org-1", 2);
		const practiceIds = limited
			.filter((i) => i.mode === "practice")
			.map((i) => i.attemptId);
		expect(practiceIds).toEqual(["q-prac-s-await", "q-prac-w-await"]);

		// Seed thêm 55 đề practice khác nhau (vượt ngưỡng chunk 50 của D1) để kiểm chứng chunking
		for (let i = 0; i < 55; i++) {
			const tid = `test-bulk-${i}`;
			await libsql.insert(schema.assignmentTest).values({
				id: tid,
				orgId: "org-1",
				title: `Bulk Writing ${i}`,
				skill: "writing",
				status: "ready",
			});
			await libsql.insert(schema.assignmentTestPart).values({
				id: `atp-bulk-${i}`,
				testId: tid,
				promptId: i % 2 === 0 ? "p-w-t1" : "p-w-t2",
				part: i % 2 === 0 ? "task1" : "task2",
				position: 1,
			});
			await libsql.insert(schema.quizAttempt).values({
				id: `q-bulk-${i}`,
				orgId: "org-1",
				assignmentId: null,
				testId: tid,
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-10-18T01:00:00.000Z"),
				submittedAt: new Date("2026-10-18T02:00:00.000Z"),
			});
		}

		const full = await loadGradingQueue(libsql, "org-1");
		const bulkItems = full.filter((i) => i.attemptId.startsWith("q-bulk-"));
		expect(bulkItems).toHaveLength(55);
		expect(bulkItems.find((i) => i.attemptId === "q-bulk-0")?.part).toBe(
			"task1",
		);
		expect(bulkItems.find((i) => i.attemptId === "q-bulk-54")?.part).toBe(
			"task1",
		);
		expect(bulkItems.find((i) => i.attemptId === "q-bulk-53")?.part).toBe(
			"task2",
		);
	});
});

// #454 phase 3 — chấm bài phát grade_returned theo attempt, khóa canonical
// chống nhân đôi khi chấm lại; fail-open khi hàng đợi ghi lỗi.
describe("grade_returned notification (/api/grading/:attemptId/grade #454)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;
	let client: ReturnType<typeof createClient>;

	beforeAll(async () => {
		client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values({
			id: "org-1",
			name: "Academy 1",
		});
		await libsql.insert(schema.user).values({
			id: "t-1",
			name: "Cô Lan",
			email: "lan@test.local",
			role: "teacher",
		});
		await libsql.insert(schema.membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "t-1",
			role: "teacher",
		});
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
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
		await libsql.insert(schema.assignmentPrompt).values({
			id: "prompt-g",
			orgId: "org-1",
			task: "task1",
			genre: "",
			skill: "speaking",
			part: "part2",
			type: "place",
			title: "Speaking Part 2",
			prompt: "Describe a place.",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "ready",
		});
		await libsql.insert(schema.classAssignment).values({
			id: "ca-g",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-g",
			title: "Speaking Part 2",
			due: "2099-01-10",
		});
		await libsql.insert(schema.quizAttempt).values({
			id: "att-g",
			orgId: "org-1",
			assignmentId: "ca-g",
			studentId: "student-1",
			status: "submitted",
			questionsSnapshot: "[]",
			submittedAt: new Date("2026-10-05T01:00:00Z"),
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: TEACHER_ORIGIN,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		});
	});

	async function postGrade(attemptId: string) {
		return app.request(`/api/grading/${attemptId}/grade`, {
			method: "POST",
			headers: {
				...TEACHER,
				origin: TEACHER_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				scores: { fluency: 6, lexical: 6.5, grammar: 6, pronunciation: 6 },
				feedback: "Tốt.",
			}),
		});
	}

	test("chấm thành công phát đúng 1 grade_returned theo attempt", async () => {
		const res = await postGrade("att-g");
		expect(res.status).toBe(200);
		const rows = await libsql.select().from(schema.notificationRecord);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			orgId: "org-1",
			studentId: "student-1",
			eventType: "grade_returned",
			idempotencyKey: "grade_returned:att-g",
		});
	});

	test("chấm lại (ghi đè) không nhân đôi thông báo", async () => {
		const res = await postGrade("att-g");
		expect(res.status).toBe(200);
		const rows = await libsql.select().from(schema.notificationRecord);
		expect(rows).toHaveLength(1);
	});

	test("404 attempt lạ → 0 dòng mới", async () => {
		const res = await postGrade("att-khong-ton-tai");
		expect(res.status).toBe(404);
		expect(await libsql.select().from(schema.notificationRecord)).toHaveLength(
			1,
		);
	});

	test("hàng đợi ghi lỗi (mất bảng ghi) → request vẫn 2xx", async () => {
		await client.execute("DROP TABLE notification_record");
		const res = await postGrade("att-g");
		expect(res.status).toBe(200);
	});
});

// TOS-30 (#478) — draft chấm AI: GET trả `aiDraft`, PATCH "Lưu bản nháp"
// (teacher_reviewing + version), POST /grade publish draft trong cùng batch,
// hàng chờ trả `aiStatus`; API học viên tuyệt đối không lộ shape draft.
describe("AI grading draft (TOS-30 #478)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values({
			id: "org-1",
			name: "Academy 1",
		});
		await libsql.insert(schema.user).values({
			id: "t-1",
			name: "Cô Lan",
			email: "lan@test.local",
			role: "teacher",
		});
		await libsql.insert(schema.membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "t-1",
			role: "teacher",
		});
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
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
		await libsql.insert(schema.assignmentPrompt).values({
			id: "prompt-d",
			orgId: "org-1",
			task: "task2",
			genre: "essay",
			skill: "writing",
			part: "task2",
			type: "essay",
			title: "Writing Task 2 D",
			prompt: "<p>Children should learn to code.</p>",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "ready",
		});
		await libsql.insert(schema.classAssignment).values({
			id: "ca-d",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-d",
			title: "Writing Task 2 D",
			due: "2099-01-10",
		});
		await libsql.insert(schema.quizAttempt).values({
			id: "att-d",
			orgId: "org-1",
			assignmentId: "ca-d",
			studentId: "student-1",
			status: "submitted",
			questionsSnapshot: "[]",
			essay: "My draft essay.",
			submittedAt: new Date("2026-10-05T01:00:00Z"),
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		});
	});

	const teacherHeaders = () => ({
		...TEACHER,
		origin: TEACHER_ORIGIN,
		"content-type": "application/json",
	});

	async function getSubmission(attemptId: string) {
		return app.request(`/api/grading/${attemptId}`, {
			headers: { ...TEACHER, origin: TEACHER_ORIGIN },
		});
	}

	async function patchDraft(
		attemptId: string,
		body: unknown,
	): Promise<Response> {
		return app.request(`/api/grading/${attemptId}/draft`, {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify(body),
		});
	}

	const WRITING_SCORES = { task: 6.5, coherence: 7, lexical: 6, grammar: 6 };

	test("GET trả aiDraft null khi bài chưa có draft", async () => {
		const res = await getSubmission("att-d");
		expect(res.status).toBe(200);
		const body = (await res.json()) as TeacherSubmission;
		expect(body.aiDraft).toBeNull();
	});

	test("PATCH draft → teacher_reviewing + version 2, GET thấy reviewedScores", async () => {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-d",
			orgId: "org-1",
			skill: "writing",
			status: "ai_drafted",
			aiScores: { task: 6, coherence: 6.5, lexical: 5.5, grammar: 6 },
			aiFeedback: "AI: cần phát triển ý.",
			creditCost: 1,
		});

		const res = await getSubmission("att-d");
		expect(res.status).toBe(200);
		const before = (await res.json()) as TeacherSubmission;
		expect(before.aiDraft).toMatchObject({
			status: "ai_drafted",
			version: 1,
			errorCode: null,
			publishedAt: null,
		});
		expect(before.aiDraft?.aiScores).toEqual({
			task: 6,
			coherence: 6.5,
			lexical: 5.5,
			grammar: 6,
		});

		const patch = await patchDraft("att-d", {
			scores: WRITING_SCORES,
			feedback: "Giáo viên: mở rộng ví dụ đoạn 2.",
			version: 1,
		});
		expect(patch.status).toBe(200);
		const after = (await patch.json()) as AiGradingDraftView;
		expect(after).toMatchObject({
			status: "teacher_reviewing",
			reviewedScores: WRITING_SCORES,
			reviewedFeedback: "Giáo viên: mở rộng ví dụ đoạn 2.",
			version: 2,
		});

		// GET lần nữa thấy nháp rà + version mới.
		const reread = await getSubmission("att-d");
		const rereadBody = (await reread.json()) as TeacherSubmission;
		expect(rereadBody.aiDraft).toMatchObject({
			status: "teacher_reviewing",
			version: 2,
			aiFeedback: "AI: cần phát triển ý.",
		});
	});

	test("PATCH version cũ → 409 E-selfomy-alignment-011 (TOS-33 D4)", async () => {
		const res = await patchDraft("att-d", {
			scores: WRITING_SCORES,
			feedback: "Trễ.",
			version: 1,
		});
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({
			code: "E-selfomy-alignment-011",
		});
	});

	test("PATCH sai key tiêu chí → 400 invalid scores", async () => {
		const res = await patchDraft("att-d", {
			scores: { fluency: 6, lexical: 6, grammar: 6, pronunciation: 6 },
			feedback: "Sai skill.",
			version: 2,
		});
		expect(res.status).toBe(400);
	});

	test("POST /grade publish draft (teacher_reviewing → published) + grade_returned", async () => {
		const res = await app.request("/api/grading/att-d/grade", {
			method: "POST",
			headers: teacherHeaders(),
			// TOS-33 D4: có draft → `version` bắt buộc (client đang thấy 2).
			body: JSON.stringify({
				scores: WRITING_SCORES,
				feedback: "Điểm cuối.",
				version: 2,
			}),
		});
		expect(res.status).toBe(200);
		const grade = (await res.json()) as { band: number };
		expect(grade.band).toBe(6.5);

		const [draft] = await libsql
			.select()
			.from(schema.aiGradingDraft)
			.where(eq(schema.aiGradingDraft.attemptId, "att-d"));
		expect(draft?.status).toBe("published");
		expect(draft?.publishedAt).not.toBeNull();

		const [attempt] = await libsql
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-d"));
		expect(attempt?.gradeScores).toEqual(WRITING_SCORES);
		expect(attempt?.gradedAt).not.toBeNull();

		const notifications = await libsql.select().from(schema.notificationRecord);
		expect(notifications).toHaveLength(1);
		expect(notifications[0]).toMatchObject({
			eventType: "grade_returned",
			idempotencyKey: "grade_returned:att-d",
		});
	});

	test("PATCH sau publish → 409 DRAFT_NOT_EDITABLE", async () => {
		const res = await patchDraft("att-d", {
			scores: WRITING_SCORES,
			feedback: "Muốn sửa sau trả bài.",
			version: 2,
		});
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ code: "DRAFT_NOT_EDITABLE" });
	});

	test("PATCH bài không draft → 404 DRAFT_NOT_FOUND", async () => {
		// Lượt giao riêng (UNIQUE (assignment, student) với att-d).
		await libsql.insert(schema.classAssignment).values({
			id: "ca-d2",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-d",
			title: "Writing Task 2 D2",
			due: "2099-01-10",
		});
		await libsql.insert(schema.quizAttempt).values({
			id: "att-d2",
			orgId: "org-1",
			assignmentId: "ca-d2",
			studentId: "student-1",
			status: "submitted",
			questionsSnapshot: "[]",
			essay: "Another essay.",
			submittedAt: new Date("2026-10-06T01:00:00Z"),
		});
		const res = await patchDraft("att-d2", {
			scores: WRITING_SCORES,
			feedback: "Không có draft.",
			version: 1,
		});
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({ code: "DRAFT_NOT_FOUND" });
	});

	test("hàng chờ trả aiStatus và aiGradingMode của attempt có draft", async () => {
		const res = await app.request("/api/grading", {
			headers: { ...TEACHER, origin: TEACHER_ORIGIN },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as GradingQueueResponse;
		const attD = body.items.find((item) => item.attemptId === "att-d");
		expect(attD?.aiStatus).toBe("published");
		expect(attD?.aiGradingMode).toBe("standard");
		const attD2 = body.items.find((item) => item.attemptId === "att-d2");
		expect(attD2?.aiStatus).toBeNull();
		expect(attD2?.aiGradingMode).toBeNull();
	});

	test("overview học viên: Writing graded lộ scores IELTS, Speaking graded chỉ gradedAt (không vỡ zod)", async () => {
		// Speaking đã "Chốt trả bài" — grade_scores là bộ key Speaking,
		// KHÔNG khớp studentAssignmentScoresSchema (Writing): nếu map mù thì
		// studentOverviewSchema.parse vỡ, cả tab Bài tập của học viên chết.
		await libsql.insert(schema.assignmentPrompt).values({
			id: "prompt-d-spk",
			orgId: "org-1",
			task: "part2",
			genre: "",
			skill: "speaking",
			part: "part2",
			type: "place",
			title: "Speaking D",
			prompt: "Describe a place you like to visit.",
			cueTopic: "a place",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "ready",
		});
		await libsql.insert(schema.classAssignment).values({
			id: "ca-d-spk",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-d-spk",
			title: "Speaking D",
			due: "2099-01-10",
		});
		await libsql.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-ca-d",
				orgId: "org-1",
				assignmentId: "ca-d",
				studentId: "student-1",
				submittedAt: new Date().toISOString(),
			},
			{
				id: "cat-ca-d-spk",
				orgId: "org-1",
				assignmentId: "ca-d-spk",
				studentId: "student-1",
				submittedAt: new Date().toISOString(),
			},
		]);
		await libsql.insert(schema.quizAttempt).values({
			id: "att-d-spk",
			orgId: "org-1",
			assignmentId: "ca-d-spk",
			studentId: "student-1",
			status: "submitted",
			questionsSnapshot: "[]",
			mediaKey: "quiz-media/org-1/att-d-spk/k3",
			gradeScores: { fluency: 6, lexical: 6.5, grammar: 6, pronunciation: 6 },
			gradedAt: new Date("2026-10-28T04:00:00Z"),
			submittedAt: new Date("2026-10-27T04:00:00Z"),
		});

		const items = await loadClassAssignmentItems(libsql, "org-1", "student-1");
		const writing = items.find((item) => item.id === "ca-d");
		const speaking = items.find((item) => item.id === "ca-d-spk");
		// Writing: đủ 4 key IELTS → scores lộ (band hiển thị như cũ).
		expect(writing?.scores).toEqual({
			task: 6.5,
			coherence: 7,
			lexical: 6,
			grammar: 6,
		});
		expect(writing?.gradedAt).toBeTruthy();
		// Speaking: scores null (shape khác) nhưng gradedAt có → "Đã chấm".
		expect(speaking?.scores).toBeNull();
		expect(speaking?.gradedAt).toBeTruthy();

		// Toàn bộ items parse được qua overview schema — không vỡ client.
		const overview = studentOverviewSchema.parse({
			student: { id: "student-1", name: "Minh Tran" },
			classes: [],
			assignments: items,
		});
		expect(overview.assignments.length).toBeGreaterThan(0);
	});

	test("API học viên không chứa bất kỳ field draft nào (BR-001)", async () => {
		const detail = await app.request("/api/student/attempts/att-d/detail", {
			headers: {
				"x-test-user": "student-u",
				"x-student-org-id": "org-1",
				Origin: "http://localhost:8003",
			},
		});
		expect(detail.status).toBe(200);
		const text = await detail.text();
		for (const forbidden of [
			"aiScores",
			"aiFeedback",
			"aiDraft",
			"reviewedScores",
			"ai_processing",
			"ai_drafted",
			"teacher_reviewing",
			"manual_pending",
		]) {
			expect(text).not.toContain(forbidden);
		}
	});
});

/**
 * TOS-33 (#481, AC-004): phân quyền Trợ giảng (publish/retry 403, draft OK),
 * chống lưu đè publish theo `version` (409 E-011, điểm KHÔNG ghi đè),
 * "Thử chấm lại AI" (CAS manual_pending → ai_processing, sổ cái bộ key r<n>).
 */
describe("TOS-33 (#481) — vai TA, publish version, ai-retry", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;

	const graderCalls = { count: 0 };

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values({
			id: "org-1",
			name: "Academy 1",
		});
		await libsql.insert(schema.user).values([
			{ id: "t-1", name: "Cô Lan", email: "lan@test.local", role: "teacher" },
			{
				id: "ta-u",
				name: "Anh Tuấn",
				email: "tuan@test.local",
				role: "teacher",
			},
		]);
		await libsql.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-2", orgId: "org-1", userId: "ta-u", role: "ta" },
		]);
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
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
		await libsql.insert(schema.assignmentPrompt).values({
			id: "prompt-t33",
			orgId: "org-1",
			task: "task2",
			genre: "essay",
			skill: "writing",
			part: "task2",
			type: "essay",
			title: "Writing TOS-33",
			prompt: "<p>Children should learn to code.</p>",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "ready",
		});
		await libsql.insert(schema.classAssignment).values({
			id: "ca-t33",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-t33",
			title: "Writing TOS-33",
			due: "2099-01-10",
		});
		await libsql.insert(schema.quizAttempt).values({
			id: "att-t33",
			orgId: "org-1",
			assignmentId: "ca-t33",
			studentId: "student-1",
			status: "submitted",
			questionsSnapshot: "[]",
			essay: "My TOS-33 essay.",
			submittedAt: new Date("2026-10-05T01:00:00Z"),
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
			// Pipeline "Thử chấm lại AI" chạy nền — grader luôn OK, không backoff.
			getAiGrader: () => {
				graderCalls.count++;
				return createFakeAiGrader();
			},
			aiRetryDelaysMs: [0, 0],
		});
	});

	const teacherHeaders = () => ({
		...TEACHER,
		origin: TEACHER_ORIGIN,
		"content-type": "application/json",
	});
	const taHeaders = () => ({
		"x-test-user": "ta-1",
		origin: TEACHER_ORIGIN,
		"content-type": "application/json",
	});

	/** Draft `manual_pending` + sổ cái lượt 0 đã release (mô phỏng sau lỗi
	 * 3 lượt của pipeline) — nền cho các test ai-retry. */
	async function seedRetryableDraft() {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-t33",
			orgId: "org-1",
			skill: "writing",
			status: "manual_pending",
			creditCost: 1,
			errorCode: "AI_GRADING_FAILED",
		});
		await ensureWallet(libsql, "org-1");
		const input = {
			orgId: "org-1",
			actorUserId: "system",
			amount: 1,
			refId: "att-t33",
			actionType: "ai_grading" as const,
		};
		await reserveCredits(libsql, input);
		await releaseCredits(libsql, input);
	}

	async function draft() {
		const [row] = await libsql
			.select()
			.from(schema.aiGradingDraft)
			.where(eq(schema.aiGradingDraft.attemptId, "att-t33"));
		return row ?? null;
	}

	async function attempt() {
		const [row] = await libsql
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-t33"));
		return row;
	}

	async function ledger() {
		return libsql
			.select()
			.from(schema.creditUsageLog)
			.where(eq(schema.creditUsageLog.refId, "att-t33"));
	}

	/** Pipeline entry-retry chạy nền sau POST — poll tới khi rời ai_processing. */
	async function waitPipelineDone(timeoutMs = 5_000): Promise<void> {
		const deadline = Date.now() + timeoutMs;
		for (;;) {
			const row = await draft();
			if (row && row.status !== "ai_processing") return;
			if (Date.now() > deadline) throw new Error("pipeline không xong");
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
	}

	beforeEach(async () => {
		await libsql.delete(schema.aiGradingDraft);
		await libsql.delete(schema.creditUsageLog);
		await libsql.delete(schema.creditWallet);
		await libsql.update(schema.quizAttempt).set({
			gradeScores: null,
			gradeFeedback: "",
			gradedAt: null,
		});
		graderCalls.count = 0;
	});

	test("TA lưu bản nháp OK (canReviewGrade) nhưng GET/publish đúng vai", async () => {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-t33",
			orgId: "org-1",
			skill: "writing",
			status: "ai_drafted",
			creditCost: 1,
		});
		// TA đọc bài (GET) — 200.
		const read = await app.request("/api/grading/att-t33", {
			headers: { "x-test-user": "ta-1", origin: TEACHER_ORIGIN },
		});
		expect(read.status).toBe(200);
		// TA PATCH draft — 200 teacher_reviewing.
		const patch = await app.request("/api/grading/att-t33/draft", {
			method: "PATCH",
			headers: taHeaders(),
			body: JSON.stringify({
				scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
				feedback: "TA rà.",
				version: 1,
			}),
		});
		expect(patch.status).toBe(200);
		// TA publish — 403, điểm KHÔNG ghi.
		const publish = await app.request("/api/grading/att-t33/grade", {
			method: "POST",
			headers: taHeaders(),
			body: JSON.stringify({
				scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
				feedback: "TA cố chốt.",
				version: 2,
			}),
		});
		expect(publish.status).toBe(403);
		expect(await publish.json()).toMatchObject({
			code: "GRADE_PUBLISH_FORBIDDEN",
		});
		expect((await attempt())?.gradeScores).toBeNull();
	});

	test("publish có draft thiếu version → 409 E-011, quiz_attempt không đổi", async () => {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-t33",
			orgId: "org-1",
			skill: "writing",
			status: "teacher_reviewing",
			creditCost: 1,
			version: 2,
			reviewedScores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
		});
		const res = await app.request("/api/grading/att-t33/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 9, coherence: 9, lexical: 9, grammar: 9 },
				feedback: "GV lưu từ màn cũ.",
			}),
		});
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ code: "E-selfomy-alignment-011" });
		// Kongming R2: assert CẢ quiz_attempt — không "409 nhưng vẫn ghi đè".
		expect((await attempt())?.gradeScores).toBeNull();
		expect((await attempt())?.gradedAt).toBeNull();
	});

	test("publish version cũ → 409 E-011, nháp TA không bị ghi đè", async () => {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-t33",
			orgId: "org-1",
			skill: "writing",
			status: "teacher_reviewing",
			creditCost: 1,
			version: 2,
			reviewedScores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			reviewedFeedback: "Bản TA.",
		});
		const res = await app.request("/api/grading/att-t33/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 9, coherence: 9, lexical: 9, grammar: 9 },
				feedback: "GV lưu trễ.",
				version: 1,
			}),
		});
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ code: "E-selfomy-alignment-011" });
		expect((await attempt())?.gradeScores).toBeNull();
		const row = await draft();
		expect(row?.status).toBe("teacher_reviewing");
		expect(row?.reviewedFeedback).toBe("Bản TA.");
	});

	test("publish version đúng → published + điểm ghi (nhánh CAS draft trước)", async () => {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-t33",
			orgId: "org-1",
			skill: "writing",
			status: "teacher_reviewing",
			creditCost: 1,
			version: 2,
		});
		const res = await app.request("/api/grading/att-t33/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				feedback: "Chốt.",
				version: 2,
			}),
		});
		expect(res.status).toBe(200);
		expect((await attempt())?.gradeScores).toEqual({
			task: 7,
			coherence: 7,
			lexical: 7,
			grammar: 7,
		});
		expect((await draft())?.status).toBe("published");
	});

	test("ai-retry: TA 403 AI_RETRY_FORBIDDEN", async () => {
		await seedRetryableDraft();
		const res = await app.request("/api/grading/att-t33/ai-retry", {
			method: "POST",
			headers: taHeaders(),
		});
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: "AI_RETRY_FORBIDDEN" });
		expect((await draft())?.status).toBe("manual_pending");
	});

	test("ai-retry khi đang ai_processing / errorCode không retryable → 409", async () => {
		await libsql.insert(schema.aiGradingDraft).values([
			{
				attemptId: "att-t33",
				orgId: "org-1",
				skill: "writing",
				status: "ai_processing",
				creditCost: 1,
			},
		]);
		const processing = await app.request("/api/grading/att-t33/ai-retry", {
			method: "POST",
			headers: teacherHeaders(),
		});
		expect(processing.status).toBe(409);
		expect(await processing.json()).toMatchObject({
			code: "E-selfomy-alignment-011",
		});

		await libsql
			.update(schema.aiGradingDraft)
			.set({ status: "manual_pending", errorCode: "AI_GRADING_NO_TRANSCRIPT" })
			.where(eq(schema.aiGradingDraft.attemptId, "att-t33"));
		const noTranscript = await app.request("/api/grading/att-t33/ai-retry", {
			method: "POST",
			headers: teacherHeaders(),
		});
		expect(noTranscript.status).toBe(409);
		expect(await noTranscript.json()).toMatchObject({
			code: "DRAFT_NOT_RETRYABLE",
		});
	});

	test("ai-retry hợp lệ → CAS ai_processing + retry_count 1 + pipeline settle bộ r1", async () => {
		await seedRetryableDraft();
		const res = await app.request("/api/grading/att-t33/ai-retry", {
			method: "POST",
			headers: teacherHeaders(),
		});
		expect(res.status).toBe(200);
		const view = (await res.json()) as AiGradingDraftView;
		expect(view.status).toBe("ai_processing");
		const row = await draft();
		expect(row?.retryCount).toBe(1);
		expect(row?.errorCode).toBeNull();
		// Pipeline nền (grader luôn OK) settle bằng bộ key r1 riêng.
		await waitPipelineDone();
		const done = await draft();
		expect(done?.status).toBe("ai_drafted");
		expect(done?.retryCount).toBe(1);
		const logs = await ledger();
		expect(logs.map((l) => l.idempotencyKey)).toEqual([
			"ai_grading:att-t33:reserve",
			"ai_grading:att-t33:release",
			"ai_grading:att-t33:r1:reserve",
			"ai_grading:att-t33:r1:settle",
		]);
		// Bất biến sổ cái: held về 0, balance trừ đúng 1 Credit của lượt r1.
		const [wallet] = await libsql
			.select()
			.from(schema.creditWallet)
			.where(eq(schema.creditWallet.orgId, "org-1"));
		expect(wallet?.held).toBe(0);
		expect(wallet?.balance).toBe(TRIAL_CREDITS - 1);
	});

	test("ai-retry bấm trùng song song → chỉ 1 pipeline reserve", async () => {
		await seedRetryableDraft();
		const [a, b] = await Promise.all([
			app.request("/api/grading/att-t33/ai-retry", {
				method: "POST",
				headers: teacherHeaders(),
			}),
			app.request("/api/grading/att-t33/ai-retry", {
				method: "POST",
				headers: teacherHeaders(),
			}),
		]);
		const statuses = [a.status, b.status].sort();
		expect(statuses).toEqual([200, 409]);
		await waitPipelineDone();
		// Đợi pipeline xong rồi mới đếm: reserve r1 đúng 1 lần.
		const logs = await ledger();
		const r1Reserves = logs.filter(
			(l) => l.idempotencyKey === "ai_grading:att-t33:r1:reserve",
		);
		expect(r1Reserves).toHaveLength(1);
		expect(graderCalls.count).toBe(1);
	});

	test("ai-retry khi draft bị sweep TIMEOUT trước khi kịp reserve (không có log reserve) → vẫn 200 và settle r1, không 500 InsufficientCreditsError", async () => {
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-t33",
			orgId: "org-1",
			skill: "writing",
			status: "manual_pending",
			creditCost: 1,
			errorCode: "AI_GRADING_TIMEOUT",
			retryCount: 0,
		});
		// KHÔNG có dòng reserve nào cho lượt 0 (crash trước reserve).
		const res = await app.request("/api/grading/att-t33/ai-retry", {
			method: "POST",
			headers: teacherHeaders(),
		});
		expect(res.status).toBe(200);
		await waitPipelineDone();
		expect((await draft())?.status).toBe("ai_drafted");
		expect((await ledger()).map((l) => l.idempotencyKey)).toEqual([
			"ai_grading:att-t33:r1:reserve",
			"ai_grading:att-t33:r1:settle",
		]);
	});

	test("POST /api/grading/demo-sample creates an isolated demo Writing attempt with static AI draft (0 credits) and DELETE removes it cleanly (#508)", async () => {
		const beforeRemRes = await app.request("/api/dashboard/reminders", {
			headers: TEACHER,
		});
		expect(beforeRemRes.status).toBe(200);
		const beforeReminders = (await beforeRemRes.json()) as {
			overdueGrading: { count: number };
		};
		const beforeCount = beforeReminders.overdueGrading.count;

		const createRes = await app.request("/api/grading/demo-sample", {
			method: "POST",
			headers: {
				...TEACHER,
				Origin: TEACHER_ORIGIN,
				"Content-Type": "application/json",
			},
			body: "{}",
		});
		expect(createRes.status).toBe(201);
		const { attemptId } = (await createRes.json()) as { attemptId: string };
		expect(attemptId).toBe("demo-attempt:org-1");

		// Backdate demo attempt past 24h so it would count as overdue if not excluded by notLike("demo-attempt:%")
		await libsql
			.update(schema.quizAttempt)
			.set({ submittedAt: new Date(Date.now() - 48 * 3600_000) })
			.where(eq(schema.quizAttempt.id, attemptId));

		const queueRes = await app.request("/api/grading", {
			headers: TEACHER,
		});
		expect(queueRes.status).toBe(200);
		const queue = (await queueRes.json()) as GradingQueueResponse;
		const demoItem = queue.items.find((i) => i.attemptId === attemptId);
		expect(demoItem).toBeDefined();
		expect(demoItem?.skill).toBe("writing");
		expect(demoItem?.aiStatus).toBe("ai_drafted");

		const kernelRes = await app.request("/api/kernel", {
			headers: TEACHER,
		});
		expect(kernelRes.status).toBe(200);
		const snap = (await kernelRes.json()) as {
			students: Array<{ id: string }>;
			assignmentPrompts: Array<{ id: string }>;
			assignmentTests: Array<{ id: string }>;
		};
		expect(snap.students.some((s) => s.id.startsWith("demo-student:"))).toBe(
			false,
		);
		expect(
			snap.assignmentPrompts.some((p) => p.id.startsWith("demo-prompt:")),
		).toBe(false);
		expect(
			snap.assignmentTests.some((t) => t.id.startsWith("demo-test:")),
		).toBe(false);

		const remRes = await app.request("/api/dashboard/reminders", {
			headers: TEACHER,
		});
		expect(remRes.status).toBe(200);
		const reminders = (await remRes.json()) as {
			overdueGrading: { count: number };
		};
		expect(reminders.overdueGrading.count).toBe(beforeCount);
		const gradeRes = await app.request(
			`/api/grading/${encodeURIComponent(attemptId)}/grade`,
			{
				method: "POST",
				headers: {
					...TEACHER,
					Origin: TEACHER_ORIGIN,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					scores: { task: 6.5, coherence: 6.5, lexical: 6.0, grammar: 6.0 },
					feedback: "Bài mẫu tốt",
					version: 1,
				}),
			},
		);
		expect(gradeRes.status).toBe(200);

		const delRes = await app.request("/api/grading/demo-sample", {
			method: "DELETE",
			headers: {
				...TEACHER,
				Origin: TEACHER_ORIGIN,
			},
		});
		expect(delRes.status).toBe(200);

		const queueAfterRes = await app.request("/api/grading", {
			headers: TEACHER,
		});
		expect(queueAfterRes.status).toBe(200);
		const queueAfter = (await queueAfterRes.json()) as GradingQueueResponse;
		expect(queueAfter.items.some((i) => i.attemptId === attemptId)).toBe(false);
	});
});

describe("Snapshot objective score (#977)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;

	const THREE_QUESTIONS = JSON.stringify([
		{ stem: "Q1", opts: ["a", "b"], answer: "A", alts: "", pin: null },
		{ stem: "Q2", opts: ["a", "b"], answer: "B", alts: "", pin: null },
		{ stem: "Q3", opts: ["a", "b"], answer: "A", alts: "", pin: null },
	]);
	const TWO_QUESTIONS = JSON.stringify([
		{ stem: "Q1", opts: ["a", "b"], answer: "A", alts: "", pin: null },
		{ stem: "Q2", opts: ["a", "b"], answer: "B", alts: "", pin: null },
	]);

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values([
			{ id: "org-obj", name: "Obj Academy" },
			{ id: "org-obj-2", name: "Other Academy" },
		]);
		await libsql.insert(schema.user).values({
			id: "t-1",
			name: "Cô Lan",
			email: "lan-obj@test.local",
			role: "teacher",
		});
		await libsql.insert(schema.membership).values({
			id: "mem-obj",
			orgId: "org-obj",
			userId: "t-1",
			role: "teacher",
		});
		await libsql.insert(schema.student).values([
			{
				id: "st-obj-1",
				orgId: "org-obj",
				name: "Grok Test Student",
				email: "grok@test.local",
				phone: "0901000001",
			},
			{
				id: "demo-student:org-obj",
				orgId: "org-obj",
				name: "Demo Student",
				email: "demo@test.local",
				phone: "0901000099",
			},
		]);
		await libsql.insert(schema.classTable).values({
			id: "cl-obj",
			orgId: "org-obj",
			name: "IELTS Foundation 5.5",
			level: "IELTS 5.5",
			mode: "Online",
			schedule: "T2 19:00",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "pr-grammar",
				orgId: "org-obj",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Grammar quick check",
				prompt: "",
				questions: THREE_QUESTIONS,
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "pr-reading",
				orgId: "org-obj",
				task: "p1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "mcq",
				title: "Reading zero score",
				prompt: "",
				questions: THREE_QUESTIONS,
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "pr-writing",
				orgId: "org-obj",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Writing Task 2",
				prompt: "<p>Write an essay.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "pr-hybrid",
				orgId: "org-obj",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Hybrid Grammar + Writing",
				prompt: "",
				questions: TWO_QUESTIONS,
				optionBank: "[]",
				note: "",
				status: "ready",
				writingPart: "task2",
				writingType: "opinion",
				writingPrompt: "<p>Discuss both views.</p>",
			},
			{
				id: "pr-lib-writing",
				orgId: "org-obj",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Library Materialized Writing",
				prompt: "<p>Library essay.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
				libraryRef: "lib-ref-1",
			},
		]);

		const caSpecs: Array<{
			id: string;
			promptId: string;
			title: string;
			submittedAt: string | null;
			includeDemo?: boolean;
		}> = [
			{
				id: "ca-grammar-3",
				promptId: "pr-grammar",
				title: "Grammar 3/3",
				submittedAt: "2026-11-26T08:29:00.000Z",
				includeDemo: true,
			},
			{
				id: "ca-reading-0",
				promptId: "pr-reading",
				title: "Reading 0/3",
				submittedAt: "2026-11-26T08:30:00.000Z",
			},
			{
				id: "ca-writing-0",
				promptId: "pr-writing",
				title: "Writing pure",
				submittedAt: "2026-11-26T08:31:00.000Z",
			},
			{
				id: "ca-writing-legacy-q",
				promptId: "pr-writing",
				title: "Writing with stale questions",
				submittedAt: "2026-11-26T08:31:30.000Z",
			},
			{
				id: "ca-hybrid",
				promptId: "pr-hybrid",
				title: "Hybrid Grammar + Writing",
				submittedAt: "2026-11-26T08:32:00.000Z",
			},
			{
				id: "ca-bad-json",
				promptId: "pr-grammar",
				title: "Corrupt JSON",
				submittedAt: "2026-11-26T08:33:00.000Z",
			},
			{
				id: "ca-object-json",
				promptId: "pr-grammar",
				title: "Non-array JSON",
				submittedAt: "2026-11-26T08:34:00.000Z",
			},
			{
				id: "ca-non-obj-array",
				promptId: "pr-grammar",
				title: "Array of non-objects",
				submittedAt: "2026-11-26T08:35:00.000Z",
			},
			{
				id: "ca-mixed-array",
				promptId: "pr-grammar",
				title: "Array with 1 valid object + null",
				submittedAt: "2026-11-26T08:36:00.000Z",
			},
			{
				id: "ca-overflow-count",
				promptId: "pr-grammar",
				title: "Correct > total",
				submittedAt: "2026-11-26T08:37:00.000Z",
			},
			{
				id: "ca-flip-first",
				promptId: "pr-grammar",
				title: "Flip-first quiz",
				submittedAt: null,
			},
			{
				id: "ca-lib-writing",
				promptId: "pr-lib-writing",
				title: "Library Writing",
				submittedAt: "2026-11-26T08:38:00.000Z",
			},
		];

		for (const item of caSpecs) {
			await libsql.insert(schema.classAssignment).values({
				id: item.id,
				orgId: "org-obj",
				classId: "cl-obj",
				promptId: item.promptId,
				title: item.title,
				due: "2026-11-30",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: `cat-${item.id}`,
				orgId: "org-obj",
				assignmentId: item.id,
				studentId: "st-obj-1",
				submittedAt: item.submittedAt,
			});
			if (item.includeDemo) {
				await libsql.insert(schema.classAssignmentTarget).values({
					id: `cat-${item.id}-demo`,
					orgId: "org-obj",
					assignmentId: item.id,
					studentId: "demo-student:org-obj",
					submittedAt: item.submittedAt,
				});
			}
		}

		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-grammar-3",
				orgId: "org-obj",
				assignmentId: "ca-grammar-3",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: THREE_QUESTIONS,
				correctCount: 3,
				submittedAt: new Date("2026-11-26T08:29:00.000Z"),
			},
			{
				id: "att-grammar-3-demo",
				orgId: "org-obj",
				assignmentId: "ca-grammar-3",
				studentId: "demo-student:org-obj",
				status: "submitted",
				questionsSnapshot: THREE_QUESTIONS,
				correctCount: 3,
				submittedAt: new Date("2026-11-26T08:29:00.000Z"),
			},
			{
				id: "att-reading-0",
				orgId: "org-obj",
				assignmentId: "ca-reading-0",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: THREE_QUESTIONS,
				correctCount: 0,
				submittedAt: new Date("2026-11-26T08:30:00.000Z"),
			},
			{
				id: "att-writing-0",
				orgId: "org-obj",
				assignmentId: "ca-writing-0",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: "[]",
				correctCount: 0,
				essay: "Essay body",
				submittedAt: new Date("2026-11-26T08:31:00.000Z"),
			},
			{
				id: "att-writing-legacy-q",
				orgId: "org-obj",
				assignmentId: "ca-writing-legacy-q",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: THREE_QUESTIONS,
				correctCount: 0,
				essay: "Essay body",
				submittedAt: new Date("2026-11-26T08:31:30.000Z"),
			},
			{
				id: "att-hybrid",
				orgId: "org-obj",
				assignmentId: "ca-hybrid",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: TWO_QUESTIONS,
				correctCount: 1,
				essay: "Hybrid essay body",
				gradeScores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6.5 },
				gradedAt: new Date("2026-11-26T10:00:00.000Z"),
				submittedAt: new Date("2026-11-26T08:32:00.000Z"),
			},
			{
				id: "att-bad-json",
				orgId: "org-obj",
				assignmentId: "ca-bad-json",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: "{bad-json",
				correctCount: 1,
				submittedAt: new Date("2026-11-26T08:33:00.000Z"),
			},
			{
				id: "att-object-json",
				orgId: "org-obj",
				assignmentId: "ca-object-json",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: '{"a":1}',
				correctCount: 1,
				submittedAt: new Date("2026-11-26T08:34:00.000Z"),
			},
			{
				id: "att-non-obj-array",
				orgId: "org-obj",
				assignmentId: "ca-non-obj-array",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: "[null, 123]",
				correctCount: 0,
				submittedAt: new Date("2026-11-26T08:35:00.000Z"),
			},
			{
				id: "att-mixed-array",
				orgId: "org-obj",
				assignmentId: "ca-mixed-array",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: ["a"], answer: "A", alts: "", pin: null },
					null,
				]),
				correctCount: 1,
				submittedAt: new Date("2026-11-26T08:36:00.000Z"),
			},
			{
				id: "att-overflow-count",
				orgId: "org-obj",
				assignmentId: "ca-overflow-count",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: THREE_QUESTIONS,
				correctCount: 5,
				submittedAt: new Date("2026-11-26T08:37:00.000Z"),
			},
			{
				id: "att-flip-first",
				orgId: "org-obj",
				assignmentId: "ca-flip-first",
				studentId: "st-obj-1",
				status: "submitted",
				questionsSnapshot: THREE_QUESTIONS,
				correctCount: 2,
				submittedAt: new Date("2026-11-26T09:15:00.000Z"),
			},
		]);

		// Cross-tenant row in org-obj-2 to lock orgId isolation on prompt joins.
		await libsql.insert(schema.student).values({
			id: "st-obj-other",
			orgId: "org-obj-2",
			name: "Other Org Student",
			email: "other@test.local",
			phone: "0901000002",
		});
		await libsql.insert(schema.classTable).values({
			id: "cl-obj-other",
			orgId: "org-obj-2",
			name: "Other Org Class",
			level: "IELTS 6.0",
			mode: "Online",
			schedule: "T4 19:00",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
		});
		await libsql.insert(schema.assignmentPrompt).values({
			id: "pr-grammar-other",
			orgId: "org-obj-2",
			task: "g1",
			genre: "",
			skill: "grammar",
			part: "g1",
			type: "mcq",
			title: "Other Org Grammar",
			prompt: "",
			questions: THREE_QUESTIONS,
			optionBank: "[]",
			note: "",
			status: "ready",
		});
		await libsql.insert(schema.classAssignment).values({
			id: "ca-other-org",
			orgId: "org-obj-2",
			classId: "cl-obj-other",
			promptId: "pr-grammar-other",
			title: "Other Org Quiz",
			due: "2026-11-30",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-other-org",
			orgId: "org-obj-2",
			assignmentId: "ca-other-org",
			studentId: "st-obj-other",
			submittedAt: "2026-11-26T08:40:00.000Z",
		});
		await libsql.insert(schema.quizAttempt).values({
			id: "att-other-org",
			orgId: "org-obj-2",
			assignmentId: "ca-other-org",
			studentId: "st-obj-other",
			status: "submitted",
			questionsSnapshot: THREE_QUESTIONS,
			correctCount: 3,
			submittedAt: new Date("2026-11-26T08:40:00.000Z"),
		});

		app = buildApp({
			getDb: () => libsql,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		});
	});

	test("projects validated objective scores, hasGradableTask (incl. libraryRef), submittedAt fallback, and filters demo-student", async () => {
		const res = await app.request("/api/kernel", { headers: TEACHER });
		expect(res.status).toBe(200);
		const snapshot = (await res.json()) as {
			assignmentPrompts: Array<{ id: string }>;
			classAssignments: Array<{
				id: string;
				hasGradableTask?: boolean;
				targets: Array<{
					studentId: string;
					submittedAt: string | null;
					attemptId: string | null;
					gradedAt: string | null;
					band: number | null;
					correctCount?: number | null;
					totalQuestions?: number | null;
				}>;
			}>;
		};

		const byId = (id: string) =>
			snapshot.classAssignments.find((ca) => ca.id === id);

		// Pure MCQ 3/3 + demo-student filtered out
		const grammar3 = byId("ca-grammar-3");
		expect(grammar3?.hasGradableTask).toBe(false);
		expect(grammar3?.targets).toHaveLength(1);
		expect(grammar3?.targets[0]).toMatchObject({
			studentId: "st-obj-1",
			attemptId: "att-grammar-3",
			band: null,
			gradedAt: null,
			correctCount: 3,
			totalQuestions: 3,
		});

		// Pure MCQ 0/3 preserves zero score
		expect(byId("ca-reading-0")?.targets[0]).toMatchObject({
			correctCount: 0,
			totalQuestions: 3,
		});

		// Pure Writing (0 + "[]" and stale questionsSnapshot) never emits 0/0 or fake quiz score
		expect(byId("ca-writing-0")?.hasGradableTask).toBe(true);
		expect(byId("ca-writing-0")?.targets[0]).toMatchObject({
			correctCount: null,
			totalQuestions: null,
		});
		expect(byId("ca-writing-legacy-q")?.targets[0]).toMatchObject({
			correctCount: null,
			totalQuestions: null,
		});

		// Hybrid Grammar + Writing returns both objective score and graded band
		const hybrid = byId("ca-hybrid");
		expect(hybrid?.hasGradableTask).toBe(true);
		expect(hybrid?.targets[0]).toMatchObject({
			correctCount: 1,
			totalQuestions: 2,
			band: 6.5,
		});
		expect(hybrid?.targets[0]?.gradedAt).toBeTruthy();

		// Corrupt JSON, non-array JSON, non-object array, and correctCount > totalQuestions → null
		for (const badId of [
			"ca-bad-json",
			"ca-object-json",
			"ca-non-obj-array",
			"ca-overflow-count",
		]) {
			expect(byId(badId)?.targets[0]).toMatchObject({
				correctCount: null,
				totalQuestions: null,
			});
		}

		// Mixed array [validObj, null] counts only object elements (parity with parseQuizQuestions)
		expect(byId("ca-mixed-array")?.targets[0]).toMatchObject({
			correctCount: 1,
			totalQuestions: 1,
		});

		// Flip-first falls back to quizAttempt.submittedAt ISO string
		expect(byId("ca-flip-first")?.targets[0]).toMatchObject({
			attemptId: "att-flip-first",
			submittedAt: "2026-11-26T09:15:00.000Z",
			correctCount: 2,
			totalQuestions: 3,
		});

		// Library materialized prompt absent from snapshot.assignmentPrompts still carries hasGradableTask: true
		expect(
			snapshot.assignmentPrompts.some((p) => p.id === "pr-lib-writing"),
		).toBe(false);
		expect(byId("ca-lib-writing")?.hasGradableTask).toBe(true);

		// Cross-tenant assignment from org-obj-2 must never leak into org-obj snapshot
		expect(byId("ca-other-org")).toBeUndefined();
	});
});

describe("teacher auto-graded submission review & v2 queue (/api/grading #978)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;
	const audioStore = createMemoryMediaStore();

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Academy 1" },
			{ id: "org-2", name: "Academy 2" },
		]);
		await libsql.insert(schema.user).values([
			{
				id: "t-1",
				name: "Cô Lan",
				email: "lan@test.local",
				role: "teacher",
			},
			{
				id: "t-2",
				name: "Thầy Nam",
				email: "nam@test.local",
				role: "teacher",
			},
		]);
		await libsql.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		]);
		await libsql.insert(schema.student).values([
			{
				id: "student-1",
				orgId: "org-1",
				name: "Grok Test Student",
				email: "grok@test.local",
				phone: "0901234567",
			},
			{
				id: "student-2",
				orgId: "org-2",
				name: "Other Student",
				email: "other@test.local",
				phone: "0909999999",
			},
		]);
		await libsql.insert(schema.classTable).values([
			{
				id: "class-1",
				orgId: "org-1",
				name: "IELTS Foundation 5.5 (Test)",
				level: "IELTS 5.5",
				mode: "Online",
				schedule: "T2 & T5 18:30–20:00",
				sessionsDone: 0,
				sessionsTotal: 20,
				status: "active",
			},
			{
				id: "class-2",
				orgId: "org-2",
				name: "Org 2 Class",
				level: "IELTS 6.0",
				mode: "Online",
				schedule: "T3 19:00",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			},
		]);

		const grammarQuestions = [
			{
				stem: "She ___ coffee every morning.",
				opts: ["drink", "drinks", "drinking", "drank"],
				answer: "B",
				alts: "",
				type: "mcq",
				pin: null,
			},
			{
				stem: "They ___ the project yesterday.",
				opts: ["finish", "finishes", "finished", "finishing"],
				answer: "C",
				alts: "",
				type: "mcq",
				pin: null,
			},
			{
				stem: "We ___ here since 2020.",
				opts: ["live", "lived", "have lived", "living"],
				answer: "C",
				alts: "",
				type: "mcq",
				pin: null,
				explanation: "Present perfect with since.",
			},
		];

		const readingGroups = [
			{
				id: "grp-1",
				type: "tfng",
				instruction: "Do the following statements agree?",
				startIndex: 0,
				count: 1,
				optionBank: [],
			},
		];

		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "p-grammar",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "grammar",
				part: "tenses",
				type: "mcq",
				title: "[Integration test] Grammar quick check 26/11",
				band: "5.5",
				prompt: "<p>Choose the best option.</p>",
				questions: JSON.stringify(grammarQuestions),
				optionBank: "[]",
				note: "<p>Xem lại thì hiện tại hoàn thành.</p>",
				status: "ready",
			},
			{
				id: "p-reading",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Reading Passage 1",
				band: "6.0",
				prompt: "",
				passage: "<p>Solar power is growing rapidly.</p>",
				questions: JSON.stringify([
					{
						stem: "Solar power is declining.",
						opts: null,
						answer: "FALSE",
						alts: "",
						type: "tfng",
						pin: null,
						explanation: "The passage states solar power is growing rapidly.",
					},
				]),
				groups: JSON.stringify(readingGroups),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-listening",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "cloze",
				title: "Listening Section 1",
				band: "6.0",
				prompt: "Complete the form.",
				transcript: "Speaker: My name is Anna.",
				audioName: "section1.mp3",
				audioKey: "library-audio/org-1/s1.mp3",
				questions: JSON.stringify([
					{
						stem: "Name: [___]",
						opts: null,
						answer: "Anna",
						alts: "",
						type: "cloze",
						pin: null,
					},
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-writing-await",
				orgId: "org-1",
				task: "task2",
				genre: "opinion",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Writing Task 2 Pending",
				prompt: "<p>Discuss both views.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "p-hybrid",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "grammar",
				part: "tenses",
				type: "mcq",
				title: "Hybrid Grammar + Writing",
				prompt: "Choose A",
				questions: JSON.stringify([
					{
						stem: "Q1",
						opts: ["A", "B", "C", "D"],
						answer: "A",
						alts: "",
						pin: null,
					},
				]),
				optionBank: "[]",
				note: "",
				writingPart: "task2",
				writingType: "opinion",
				writingPrompt: "<p>Write a paragraph.</p>",
				status: "ready",
			},
			{
				id: "p-org2-grammar",
				orgId: "org-2",
				task: "task1",
				genre: "",
				skill: "grammar",
				part: "tenses",
				type: "mcq",
				title: "Org 2 Grammar",
				prompt: "Choose",
				questions: JSON.stringify([
					{
						stem: "Q1",
						opts: ["A", "B"],
						answer: "A",
						alts: "",
						pin: null,
					},
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);

		// Seed 1 active study pack so we can verify classStudyPackId IS NOT NULL is excluded from /api/grading
		await libsql.insert(schema.studyPack).values({
			id: "sp-1",
			orgId: "org-1",
			title: "Pack 1",
			status: "ready",
		});
		await libsql.insert(schema.classStudyPack).values({
			id: "csp-1",
			orgId: "org-1",
			classId: "class-1",
			packId: "sp-1",
			title: "Pack 1",
			startDate: "2026-11-20",
			releaseTime: "06:00",
			dueTime: "17:00",
			status: "active",
		});

		await libsql.insert(schema.classAssignment).values([
			{
				id: "ca-grammar",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-grammar",
				title: "[Integration test] Grammar quick check 26/11",
				due: "2026-11-30",
			},
			{
				id: "ca-reading",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-reading",
				title: "Reading Passage 1",
				due: "2026-11-30",
			},
			{
				id: "ca-listening",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-listening",
				title: "Listening Section 1",
				due: "2026-11-30",
			},
			{
				id: "ca-writing-await",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-writing-await",
				title: "Writing Task 2 Pending",
				due: "2026-11-30",
			},
			{
				id: "ca-hybrid",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-hybrid",
				title: "Hybrid Grammar + Writing",
				due: "2026-11-30",
			},
			{
				id: "ca-study-pack",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-grammar",
				title: "Study Pack Grammar",
				due: "2026-11-30",
				classStudyPackId: "csp-1",
			},
			{
				id: "ca-org2",
				orgId: "org-2",
				classId: "class-2",
				promptId: "p-org2-grammar",
				title: "Org 2 Grammar",
				due: "2026-11-30",
			},
		]);

		await libsql.insert(schema.assignmentTest).values([
			{
				id: "test-listen-prac",
				orgId: "org-1",
				title: "Listening Practice 1",
				skill: "listening",
				status: "ready",
			},
		]);
		await libsql.insert(schema.assignmentTestPart).values([
			{
				id: "atp-listen-1",
				testId: "test-listen-prac",
				promptId: "p-listening",
				part: "s1",
				position: 0,
			},
		]);

		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-grammar",
				orgId: "org-1",
				assignmentId: "ca-grammar",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify(
					grammarQuestions.map(({ explanation: _e, ...q }) => q),
				),
				answers: JSON.stringify({ 0: "B", 1: "A" }), // Q1 correct (B), Q2 wrong (A vs C), Q3 skipped
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:20:00.000Z"),
				submittedAt: new Date("2026-11-26T08:29:00.000Z"),
			},
			{
				id: "att-reading",
				orgId: "org-1",
				assignmentId: "ca-reading",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Solar power is declining.",
						opts: null,
						answer: "FALSE",
						alts: "",
						type: "tfng",
						pin: null,
					},
				]),
				answers: JSON.stringify({ 0: "FALSE" }),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:10:00.000Z"),
				submittedAt: new Date("2026-11-26T08:25:00.000Z"),
			},
			{
				id: "att-listening",
				orgId: "org-1",
				assignmentId: "ca-listening",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Name: [___]",
						opts: null,
						answer: "Anna",
						alts: "",
						type: "cloze",
						pin: null,
					},
				]),
				answers: JSON.stringify({ 0: "Anna" }),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:05:00.000Z"),
				submittedAt: new Date("2026-11-26T08:20:00.000Z"),
			},
			{
				id: "att-writing-await",
				orgId: "org-1",
				assignmentId: "ca-writing-await",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "An older awaiting writing essay.",
				startedAt: new Date("2026-11-26T07:00:00.000Z"),
				submittedAt: new Date("2026-11-26T07:10:00.000Z"),
			},
			{
				id: "att-hybrid",
				orgId: "org-1",
				assignmentId: "ca-hybrid",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Q1",
						opts: ["A", "B", "C", "D"],
						answer: "A",
						alts: "",
						pin: null,
					},
				]),
				answers: JSON.stringify({ 0: "A" }),
				correctCount: 1,
				essay: "Hybrid essay.",
				startedAt: new Date("2026-11-26T06:00:00.000Z"),
				submittedAt: new Date("2026-11-26T06:10:00.000Z"),
			},
			{
				id: "att-study-pack",
				orgId: "org-1",
				assignmentId: "ca-study-pack",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify(grammarQuestions),
				answers: JSON.stringify({ 0: "B" }),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:30:00.000Z"),
				submittedAt: new Date("2026-11-26T08:40:00.000Z"),
			},
			{
				id: "att-listen-prac",
				orgId: "org-1",
				assignmentId: null,
				testId: "test-listen-prac",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Name: [___]",
						opts: null,
						answer: "Anna",
						alts: "",
						type: "cloze",
						pin: null,
					},
				]),
				answers: JSON.stringify({ 0: "Anna" }),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:15:00.000Z"),
				submittedAt: new Date("2026-11-26T08:28:00.000Z"),
			},
			{
				id: "att-org2",
				orgId: "org-2",
				assignmentId: "ca-org2",
				studentId: "student-2",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Q1",
						opts: ["A", "B"],
						answer: "A",
						alts: "",
						pin: null,
					},
				]),
				answers: JSON.stringify({ 0: "A" }),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:00:00.000Z"),
				submittedAt: new Date("2026-11-26T08:10:00.000Z"),
			},
		]);

		audioStore.objects.set("library-audio/org-1/s1.mp3", {
			bytes: new Uint8Array([0x49, 0x44, 0x33, 0x03]),
			contentType: "audio/mpeg",
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
			getLibraryAudioStore: () => audioStore.store,
		});
	});

	test("v1 GET /api/grading remains writing/speaking only while ?includeAuto=1 includes auto-graded items, excludes study packs, and keeps awaiting manual items first", async () => {
		const v1Res = await app.request("/api/grading", { headers: TEACHER });
		expect(v1Res.status).toBe(200);
		const v1Body = (await v1Res.json()) as GradingQueueResponse;
		expect(v1Body.items.map((i) => i.attemptId)).toEqual([
			"att-writing-await",
			"att-hybrid",
		]);

		const v2Res = await app.request("/api/grading?includeAuto=1", {
			headers: TEACHER,
		});
		expect(v2Res.status).toBe(200);
		const v2Body = (await v2Res.json()) as GradingQueueV2Response;
		const ids = v2Body.items.map((i) => i.attemptId);

		// Awaiting manual items (att-writing-await, att-hybrid) MUST sort before newer auto-graded items
		expect(ids.slice(0, 2)).toEqual(["att-writing-await", "att-hybrid"]);
		expect(ids).toContain("att-grammar");
		expect(ids).toContain("att-reading");
		expect(ids).toContain("att-listening");
		expect(ids).toContain("att-listen-prac");
		expect(ids).not.toContain("att-study-pack");
		expect(ids).not.toContain("att-org2");

		const grammarItem = v2Body.items.find((i) => i.attemptId === "att-grammar");
		expect(grammarItem?.skill).toBe("grammar");
		expect(grammarItem?.autoScore).toEqual({ correctCount: 1, totalCount: 3 });

		// branchLimit = 2 on loadGradingQueue(..., { includeAuto: true }) must still retain both older awaiting manual items
		const limited = await loadGradingQueue(libsql, "org-1", 2, {
			includeAuto: true,
		});
		const limitedAssignmentIds = limited
			.filter((i) => i.mode === "assignment")
			.map((i) => i.attemptId);
		expect(limitedAssignmentIds).toEqual(["att-writing-await", "att-hybrid"]);
	});

	test("GET /api/grading/:attemptId?v=2 returns TeacherAutoSubmission with full review details and fallback explanations while preserving v1 400 and write-route guards", async () => {
		const v1Grammar = await app.request("/api/grading/att-grammar", {
			headers: TEACHER,
		});
		expect(v1Grammar.status).toBe(400);

		const v2Grammar = await app.request("/api/grading/att-grammar?v=2", {
			headers: TEACHER,
		});
		expect(v2Grammar.status).toBe(200);
		const grammarData = (await v2Grammar.json()) as TeacherAutoSubmission;
		expect(grammarData.kind).toBe("auto");
		expect(grammarData.skill).toBe("grammar");
		expect(grammarData.correctCount).toBe(1);
		expect(grammarData.wrongCount).toBe(1);
		expect(grammarData.skippedCount).toBe(1);
		expect(grammarData.totalCount).toBe(3);
		expect(grammarData.detail.note).toContain("hiện tại hoàn thành");
		expect(grammarData.questions[0]?.verdict).toBe("correct");
		expect(grammarData.questions[1]?.verdict).toBe("wrong");
		expect(grammarData.questions[1]?.answer).toBe("A");
		expect(grammarData.questions[1]?.key).toBe("C");
		expect(grammarData.questions[2]?.verdict).toBe("skipped");
		expect(grammarData.questions[2]?.answer).toBeNull();
		// Fallback explanation from current assignment_prompt when snapshot omitted explanation
		expect(grammarData.questions[2]?.explanation).toBe(
			"Present perfect with since.",
		);

		const v2Reading = await app.request("/api/grading/att-reading?v=2", {
			headers: TEACHER,
		});
		expect(v2Reading.status).toBe(200);
		const readingData = (await v2Reading.json()) as TeacherAutoSubmission;
		expect(readingData.detail.passage).toContain("Solar power");
		expect(readingData.groups).toHaveLength(1);
		expect("classType" in (readingData as Record<string, unknown>)).toBe(false);

		const v2PracticeListen = await app.request(
			"/api/grading/att-listen-prac?v=2",
			{ headers: TEACHER },
		);
		expect(v2PracticeListen.status).toBe(200);
		const practiceListenData =
			(await v2PracticeListen.json()) as TeacherAutoSubmission;
		expect(practiceListenData.practice).toBe(true);
		expect(practiceListenData.detail.hasAudio).toBe(true);
		expect(practiceListenData.transcript).toBe("Speaker: My name is Anna.");
		expect(
			"classType" in (practiceListenData as unknown as Record<string, unknown>),
		).toBe(false);

		// Hybrid still returns TeacherSubmission
		const v2Hybrid = await app.request("/api/grading/att-hybrid?v=2", {
			headers: TEACHER,
		});
		expect(v2Hybrid.status).toBe(200);
		const hybridData = (await v2Hybrid.json()) as TeacherAttemptReview;
		expect("kind" in hybridData).toBe(false);
		expect((hybridData as TeacherSubmission).objective).toEqual({
			correctCount: 1,
			totalCount: 1,
		});

		// Cross-org IDOR -> 404
		const crossOrg = await app.request("/api/grading/att-grammar?v=2", {
			headers: { "x-test-user": "teacher-2" },
		});
		expect(crossOrg.status).toBe(404);

		// Write route on pure auto-graded attempt stays blocked with 400 SKILL_NOT_GRADABLE
		const writeRes = await app.request("/api/grading/att-grammar/grade", {
			method: "POST",
			headers: {
				...TEACHER,
				Origin: TEACHER_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
				feedback: "No",
			}),
		});
		expect(writeRes.status).toBe(400);
	});

	test("GET /api/grading/:attemptId/audio streams assignment and practice listening audio with security headers and IDOR guard", async () => {
		const res = await app.request("/api/grading/att-listening/audio", {
			headers: TEACHER,
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("cross-origin-resource-policy")).toBe("same-site");
		expect(res.headers.get("referrer-policy")).toBe("no-referrer");
		const bytes = new Uint8Array(await res.arrayBuffer());
		expect([...bytes]).toEqual([0x49, 0x44, 0x33, 0x03]);

		const pracRes = await app.request("/api/grading/att-listen-prac/audio", {
			headers: TEACHER,
		});
		expect(pracRes.status).toBe(200);

		const noAudio = await app.request("/api/grading/att-grammar/audio", {
			headers: TEACHER,
		});
		expect(noAudio.status).toBe(404);

		const crossOrgAudio = await app.request(
			"/api/grading/att-listening/audio",
			{ headers: { "x-test-user": "teacher-2" } },
		);
		expect(crossOrgAudio.status).toBe(404);

		const studentAudio = await app.request("/api/grading/att-listening/audio", {
			headers: { "x-test-user": "student-u" },
		});
		expect(studentAudio.status).toBe(403);
	});

	test("GET /api/grading/:attemptId?v=2 and /audio support Self Study Plan submissions (grammar, listening audio, shadowing) for teacher & TA with IDOR guard", async () => {
		// Seed TA user + membership in org-1 for this test
		await libsql
			.insert(schema.user)
			.values({
				id: "ta-u",
				name: "Anh Tuấn (TA)",
				email: "ta-sp@test.local",
				role: "teacher",
			})
			.onConflictDoNothing();
		await libsql
			.insert(schema.membership)
			.values({
				id: "mem-ta-sp",
				orgId: "org-1",
				userId: "ta-u",
				role: "ta",
			})
			.onConflictDoNothing();

		await libsql.insert(schema.assignmentPrompt).values({
			id: "p-sp-shadow",
			orgId: "org-1",
			task: "task1",
			genre: "",
			skill: "listening",
			part: "s1",
			type: "shadowing",
			title: "Study Pack Shadowing",
			band: "6.0",
			prompt: "",
			transcript: "Hello world.",
			audioName: "section1.mp3",
			audioKey: "library-audio/org-1/s1.mp3",
			questions: JSON.stringify([
				{
					stem: "Hello world.",
					opts: null,
					answer: "",
					alts: "",
					type: "shadowing",
					pin: null,
				},
			]),
			optionBank: "[]",
			note: "",
			status: "ready",
		});

		await libsql.insert(schema.classAssignment).values([
			{
				id: "ca-sp-listen",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-listening",
				title: "Study Pack Listening",
				due: "2026-11-30",
				classStudyPackId: "csp-1",
			},
			{
				id: "ca-sp-shadow",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-sp-shadow",
				title: "Study Pack Shadowing",
				due: "2026-11-30",
				classStudyPackId: "csp-1",
			},
		]);

		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-sp-listen",
				orgId: "org-1",
				assignmentId: "ca-sp-listen",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Name: [___]",
						opts: null,
						answer: "Anna",
						alts: "",
						type: "cloze",
						pin: null,
					},
				]),
				answers: JSON.stringify({ 0: "Anna" }),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:30:00.000Z"),
				submittedAt: new Date("2026-11-26T08:41:00.000Z"),
			},
			{
				id: "att-sp-shadow",
				orgId: "org-1",
				assignmentId: "ca-sp-shadow",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Hello world.",
						opts: null,
						answer: "",
						alts: "",
						type: "shadowing",
						pin: null,
					},
				]),
				answers: JSON.stringify({
					0: '{"v":1,"s":"pass","b":95,"n":1,"l":{"m":"speech","p":true,"sc":95,"t":"hello world"}}',
				}),
				correctCount: 1,
				startedAt: new Date("2026-11-26T08:35:00.000Z"),
				submittedAt: new Date("2026-11-26T08:42:00.000Z"),
			},
		]);

		// Grammar study pack attempt (seeded in beforeAll as att-study-pack)
		const grammarRes = await app.request("/api/grading/att-study-pack?v=2", {
			headers: TEACHER,
		});
		expect(grammarRes.status).toBe(200);
		const grammarData = (await grammarRes.json()) as TeacherAutoSubmission;
		expect(grammarData).toMatchObject({
			kind: "auto",
			attemptId: "att-study-pack",
			classAssignmentId: "ca-study-pack",
			classId: "class-1",
			skill: "grammar",
			correctCount: 1,
			totalCount: 3,
		});

		// TA can also review study pack submission
		const taRes = await app.request("/api/grading/att-study-pack?v=2", {
			headers: { "x-test-user": "ta-1" },
		});
		expect(taRes.status).toBe(200);

		// Cross-org blocked with 404
		const crossOrg = await app.request("/api/grading/att-study-pack?v=2", {
			headers: { "x-test-user": "teacher-2" },
		});
		expect(crossOrg.status).toBe(404);

		// Study pack Listening v2 + audio stream
		const listenRes = await app.request("/api/grading/att-sp-listen?v=2", {
			headers: TEACHER,
		});
		expect(listenRes.status).toBe(200);
		const listenData = (await listenRes.json()) as TeacherAutoSubmission;
		expect(listenData.detail.hasAudio).toBe(true);

		const audioRes = await app.request("/api/grading/att-sp-listen/audio", {
			headers: TEACHER,
		});
		expect(audioRes.status).toBe(200);
		expect(audioRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);

		// Study pack Shadowing v2
		const shadowRes = await app.request("/api/grading/att-sp-shadow?v=2", {
			headers: TEACHER,
		});
		expect(shadowRes.status).toBe(200);
		const shadowData = (await shadowRes.json()) as TeacherAutoSubmission;
		expect(shadowData.questions[0]?.type).toBe("shadowing");
		expect(shadowData.correctCount).toBe(1);
	});

	test("GET /api/grading/:attemptId exposes Speaking wordBank (when non-empty), conditional legacy intro, and preserves teacher Answer key note across assignment & practice", async () => {
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "p-spk-wb-grade",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "speaking",
				part: "part1",
				type: "hometown",
				title: "Speaking WB Grading",
				intro: "<p>Chunks gợi ý: fallback · shouldn't override</p>",
				prompt: "<p>Do you enjoy cooking?</p>",
				questions: "[]",
				optionBank: "[]",
				wordBank: JSON.stringify(["home-cooked meals", "once in a blue moon"]),
				note: "<p>Answer key: Yes, I do because...</p>",
				status: "ready",
			},
			{
				id: "p-spk-legacy-grade",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "speaking",
				part: "part1",
				type: "hometown",
				title: "Speaking Legacy Intro Grading",
				intro:
					"<p>Chunks gợi ý (Word Bank): catch up on sleep · recharge my batteries</p>",
				prompt: "<p>What do you do on weekends?</p>",
				questions: "[]",
				optionBank: "[]",
				wordBank: "[]",
				note: "<p>Teacher's note: Check fluency.</p>",
				status: "ready",
			},
			{
				id: "p-spk-plain-intro-grade",
				orgId: "org-1",
				task: "task1",
				genre: "",
				skill: "speaking",
				part: "part1",
				type: "hometown",
				title: "Speaking Plain Intro Grading",
				intro: "<p>Just record 1 minute without pausing.</p>",
				prompt: "<p>Describe your job.</p>",
				questions: "[]",
				optionBank: "[]",
				wordBank: "[]",
				note: "<p>Đáp án: Focus on daily tasks.</p>",
				status: "ready",
			},
		]);
		await libsql.insert(schema.classAssignment).values([
			{
				id: "ca-spk-wb-grade",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-spk-wb-grade",
				title: "CA Speaking WB",
				due: "2026-12-15",
			},
			{
				id: "ca-spk-plain-grade",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-spk-plain-intro-grade",
				title: "CA Speaking Plain",
				due: "2026-12-16",
			},
		]);
		await libsql.insert(schema.assignmentTest).values({
			id: "test-spk-legacy-prac",
			orgId: "org-1",
			title: "Practice Speaking Legacy",
			skill: "speaking",
			status: "ready",
		});
		await libsql.insert(schema.assignmentTestPart).values({
			id: "atp-spk-legacy-prac",
			testId: "test-spk-legacy-prac",
			promptId: "p-spk-legacy-grade",
			part: "part1",
			position: 0,
		});
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-spk-wb-assign",
				orgId: "org-1",
				assignmentId: "ca-spk-wb-grade",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-11-26T09:00:00.000Z"),
				submittedAt: new Date("2026-11-26T09:05:00.000Z"),
			},
			{
				id: "att-spk-legacy-prac",
				orgId: "org-1",
				testId: "test-spk-legacy-prac",
				studentId: "student-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-11-26T09:10:00.000Z"),
				submittedAt: new Date("2026-11-26T09:15:00.000Z"),
			},
			{
				id: "att-spk-plain-assign",
				orgId: "org-1",
				assignmentId: "ca-spk-plain-grade",
				studentId: "student-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				startedAt: new Date("2026-11-26T09:20:00.000Z"),
				submittedAt: new Date("2026-11-26T09:25:00.000Z"),
			},
		]);

		// Structured wordBank present -> exposes wordBank, omits intro, keeps teacher Answer key note
		const wbRes = await app.request("/api/grading/att-spk-wb-assign", {
			headers: TEACHER,
		});
		expect(wbRes.status).toBe(200);
		const wbData = (await wbRes.json()) as TeacherSubmission;
		expect(wbData.prompt.wordBank).toEqual([
			"home-cooked meals",
			"once in a blue moon",
		]);
		expect("intro" in wbData.prompt).toBe(false);
		expect(wbData.prompt.note).toContain("Answer key:");

		// Legacy practice attempt without wordBank & legacy chunks in intro -> omits wordBank, includes intro
		const legacyPracRes = await app.request(
			"/api/grading/att-spk-legacy-prac",
			{
				headers: TEACHER,
			},
		);
		expect(legacyPracRes.status).toBe(200);
		const legacyData = (await legacyPracRes.json()) as TeacherSubmission;
		expect("wordBank" in legacyData.prompt).toBe(false);
		expect(legacyData.prompt.intro).toContain("catch up on sleep");
		expect(legacyData.prompt.note).toContain("Teacher's note:");

		// Plain Speaking intro without chunks & empty wordBank -> omits both wordBank and intro (strict skew safety)
		const plainRes = await app.request("/api/grading/att-spk-plain-assign", {
			headers: TEACHER,
		});
		expect(plainRes.status).toBe(200);
		const plainData = (await plainRes.json()) as TeacherSubmission;
		expect("wordBank" in plainData.prompt).toBe(false);
		expect("intro" in plainData.prompt).toBe(false);
		expect(plainData.prompt.note).toContain("Đáp án:");
	});
});

describe("Manual grading draft (partial scores, student isolation, post-publish edit)", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values({
			id: "org-1",
			name: "Academy 1",
		});
		await libsql.insert(schema.user).values([
			{ id: "t-1", name: "Cô Lan", email: "lan@test.local", role: "teacher" },
			{
				id: "ta-u",
				name: "Anh Tuấn",
				email: "tuan@test.local",
				role: "teacher",
			},
		]);
		await libsql.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-2", orgId: "org-1", userId: "ta-u", role: "ta" },
		]);
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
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
				id: "prompt-mw",
				orgId: "org-1",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				type: "essay",
				title: "Manual Draft Writing",
				prompt: "<p>Discuss remote work.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "prompt-ms",
				orgId: "org-1",
				task: "part2",
				genre: "",
				skill: "speaking",
				part: "part2",
				type: "place",
				title: "Manual Draft Speaking",
				prompt: "Describe a place.",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);
		for (const [id, promptId] of [
			["ca-mw-1", "prompt-mw"],
			["ca-mw-2", "prompt-mw"],
			["ca-mw-3", "prompt-mw"],
			["ca-ms-1", "prompt-ms"],
		] as const) {
			await libsql.insert(schema.classAssignment).values({
				id,
				orgId: "org-1",
				classId: "class-1",
				promptId,
				title: `Assignment ${id}`,
				due: "2099-01-10",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: `cat-${id}`,
				orgId: "org-1",
				assignmentId: id,
				studentId: "student-1",
				submittedAt: new Date("2026-10-05T01:00:00Z").toISOString(),
			});
		}
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-mw-1",
				orgId: "org-1",
				assignmentId: "ca-mw-1",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Remote work offers flexibility and saves commute time.",
				submittedAt: new Date("2026-10-05T01:00:00Z"),
			},
			{
				id: "att-mw-2",
				orgId: "org-1",
				assignmentId: "ca-mw-2",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Already graded directly without draft.",
				gradeScores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				gradeFeedback: "Đã chấm thẳng.",
				gradedAt: new Date("2026-10-05T02:00:00Z"),
				submittedAt: new Date("2026-10-05T01:10:00Z"),
			},
			{
				id: "att-mw-3",
				orgId: "org-1",
				assignmentId: "ca-mw-3",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Concurrency test essay.",
				submittedAt: new Date("2026-10-05T01:20:00Z"),
			},
			{
				id: "att-ms-1",
				orgId: "org-1",
				assignmentId: "ca-ms-1",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				mediaKey: "quiz-media/org-1/att-ms-1/audio",
				submittedAt: new Date("2026-10-05T01:30:00Z"),
			},
		]);
		await libsql.insert(schema.quizAttemptAnnotation).values({
			id: "ann-mw-1",
			orgId: "org-1",
			attemptId: "att-mw-1",
			startOffset: 0,
			endOffset: 6,
			note: "Chú thích trong khi chấm nháp",
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
		});
	});

	const teacherHeaders = () => ({
		...TEACHER,
		origin: TEACHER_ORIGIN,
		"content-type": "application/json",
	});
	const taHeaders = () => ({
		"x-test-user": "ta-1",
		origin: TEACHER_ORIGIN,
		"content-type": "application/json",
	});
	const studentHeaders = () => ({
		"x-test-user": "student-u",
		"x-student-org-id": "org-1",
		origin: "http://localhost:8003",
	});

	test("parsePartialGradeScores accepts 0..4 criteria, strips undefined keys, and rejects wrong skill or invalid step", () => {
		expect(parsePartialGradeScores("writing", {})).toEqual({});
		expect(
			parsePartialGradeScores("writing", { task: 6.5, lexical: undefined }),
		).toEqual({ task: 6.5 });
		expect(
			parsePartialGradeScores("speaking", { fluency: 7, pronunciation: 6.5 }),
		).toEqual({ fluency: 7, pronunciation: 6.5 });
		expect(parsePartialGradeScores("writing", { fluency: 6.5 })).toBeNull();
		expect(parsePartialGradeScores("writing", { task: 6.3 })).toBeNull();
		expect(parsePartialGradeScores("writing", { task: 9.5 })).toBeNull();
	});

	test("PATCH /draft creates manual draft with partial scores (version 2), isolates from student, exposes queue badge metadata, and allows post-publish edit", async () => {
		// 1) Save partial draft (1 criterion + feedback) with version: 0 when no draft exists
		const createRes = await app.request("/api/grading/att-mw-1/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 6.5 },
				feedback: "Mở bài tốt, đang chấm tiếp.",
				version: 0,
			}),
		});
		expect(createRes.status).toBe(200);
		const created = (await createRes.json()) as AiGradingDraftView;
		expect(created).toEqual({
			status: "teacher_reviewing",
			aiScores: null,
			aiFeedback: "",
			reviewedScores: { task: 6.5 },
			reviewedFeedback: "Mở bài tốt, đang chấm tiếp.",
			gradingMode: "manual",
			version: 2,
			errorCode: null,
			publishedAt: null,
		});

		// 2) quiz_attempt remains ungraded & student APIs expose ZERO grade, feedback, annotations, or draft fields
		const [attemptRow] = await libsql
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-mw-1"));
		expect(attemptRow?.gradeScores).toBeNull();
		expect(attemptRow?.gradedAt).toBeNull();

		const summaryRes = await app.request("/api/student/attempts/att-mw-1", {
			headers: studentHeaders(),
		});
		expect(summaryRes.status).toBe(200);
		const summaryText = await summaryRes.text();
		expect(summaryText).not.toContain("Mở bài tốt");
		expect(summaryText).not.toContain("Chú thích trong khi chấm nháp");
		expect(summaryText).not.toContain("teacher_reviewing");
		expect(JSON.parse(summaryText).grade).toBeUndefined();

		const detailRes = await app.request(
			"/api/student/attempts/att-mw-1/detail",
			{ headers: studentHeaders() },
		);
		expect(detailRes.status).toBe(200);
		const detailText = await detailRes.text();
		expect(detailText).not.toContain("Mở bài tốt");
		expect(detailText).not.toContain("teacher_reviewing");
		expect(JSON.parse(detailText).grade).toBeUndefined();

		const classItems = await loadClassAssignmentItems(
			libsql,
			"org-1",
			"student-1",
		);
		const studentItem = classItems.find((i) => i.id === "ca-mw-1");
		expect(studentItem?.gradedAt).toBeNull();
		expect(studentItem?.scores).toBeNull();

		// 3) Queue returns aiStatus: "teacher_reviewing", aiGradingMode: null, grade: null
		const queueRes = await app.request("/api/grading?includeAuto=1", {
			headers: { ...TEACHER, origin: TEACHER_ORIGIN },
		});
		expect(queueRes.status).toBe(200);
		const queue = (await queueRes.json()) as GradingQueueV2Response;
		const queueItem = queue.items.find((i) => i.attemptId === "att-mw-1");
		expect(queueItem).toMatchObject({
			grade: null,
			aiStatus: "teacher_reviewing",
			aiGradingMode: null,
		});

		// 4) Stale PATCH with version: 0 or omitted after draft v2 exists returns 409 E-011
		const stalePatch = await app.request("/api/grading/att-mw-1/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 7 },
				feedback: "Ghi đè trễ.",
				version: 0,
			}),
		});
		expect(stalePatch.status).toBe(409);
		expect(await stalePatch.json()).toMatchObject({
			code: "E-selfomy-alignment-011",
		});

		// 5) Stale POST /grade omitting version (defaults to 1) against v2 manual draft returns 409 E-011
		const stalePublish = await app.request("/api/grading/att-mw-1/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 8, coherence: 8, lexical: 8, grammar: 8 },
				feedback: "Tab cũ chưa reload.",
			}),
		});
		expect(stalePublish.status).toBe(409);
		expect(await stalePublish.json()).toMatchObject({
			code: "E-selfomy-alignment-011",
		});
		const [stillUngraded] = await libsql
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-mw-1"));
		expect(stillUngraded?.gradeScores).toBeNull();

		// 6) Update draft (version 2 -> 3) with 0 scores (feedback-only) works
		const updateDraftRes = await app.request("/api/grading/att-mw-1/draft", {
			method: "PATCH",
			headers: taHeaders(),
			body: JSON.stringify({
				scores: {},
				feedback: "TA chỉ ghi nhận xét trước.",
				version: 2,
			}),
		});
		expect(updateDraftRes.status).toBe(200);
		expect(await updateDraftRes.json()).toMatchObject({
			status: "teacher_reviewing",
			reviewedScores: {},
			reviewedFeedback: "TA chỉ ghi nhận xét trước.",
			version: 3,
		});

		// 7) Publish with matching version 3 -> published (version 4) + 1 grade_returned notification
		const publishRes = await app.request("/api/grading/att-mw-1/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6.5 },
				feedback: "Kết quả lần 1.",
				version: 3,
			}),
		});
		expect(publishRes.status).toBe(200);
		expect(await publishRes.json()).toMatchObject({
			band: 6.5,
			feedback: "Kết quả lần 1.",
		});
		const getAfterPublish = await app.request("/api/grading/att-mw-1", {
			headers: { ...TEACHER, origin: TEACHER_ORIGIN },
		});
		const subAfterPublish = (await getAfterPublish.json()) as TeacherSubmission;
		expect(subAfterPublish.aiDraft).toMatchObject({
			status: "published",
			version: 4,
			reviewedScores: { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6.5 },
			reviewedFeedback: "Kết quả lần 1.",
		});

		// 8) Post-publish edit with version 4 -> succeeds (version 5) and keeps single notification!
		const editPublishedRes = await app.request("/api/grading/att-mw-1/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 7.5, coherence: 7.5, lexical: 7.5, grammar: 7.5 },
				feedback: "Đã điều chỉnh điểm.",
				version: 4,
			}),
		});
		expect(editPublishedRes.status).toBe(200);
		expect(await editPublishedRes.json()).toMatchObject({
			band: 7.5,
			feedback: "Đã điều chỉnh điểm.",
		});
		const notifs = await libsql
			.select()
			.from(schema.notificationRecord)
			.where(
				eq(schema.notificationRecord.idempotencyKey, "grade_returned:att-mw-1"),
			);
		expect(notifs).toHaveLength(1);

		// 9) Stale edit with old version 4 (after bump to 5) returns 409 E-011
		const staleEdit = await app.request("/api/grading/att-mw-1/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 5, coherence: 5, lexical: 5, grammar: 5 },
				feedback: "Cũ.",
				version: 4,
			}),
		});
		expect(staleEdit.status).toBe(409);
		expect(await staleEdit.json()).toMatchObject({
			code: "E-selfomy-alignment-011",
		});
	});

	test("PATCH /draft guards: already published no-draft -> 409 DRAFT_NOT_EDITABLE, version >= 1 no-draft -> 404, Speaking partial draft succeeds, and PATCH cannot overwrite ai_processing", async () => {
		const publishedRes = await app.request("/api/grading/att-mw-2/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 6 },
				feedback: "Sửa nháp sau publish.",
				version: 0,
			}),
		});
		expect(publishedRes.status).toBe(409);
		expect(await publishedRes.json()).toMatchObject({
			code: "DRAFT_NOT_EDITABLE",
		});

		const missingVersionRes = await app.request("/api/grading/att-mw-3/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 6 },
				feedback: "Version không khớp.",
				version: 1,
			}),
		});
		expect(missingVersionRes.status).toBe(404);
		expect(await missingVersionRes.json()).toMatchObject({
			code: "DRAFT_NOT_FOUND",
		});

		// Speaking partial draft (omitted version)
		const speakingRes = await app.request("/api/grading/att-ms-1/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { fluency: 7, pronunciation: 6.5 },
				feedback: "Phát âm rõ.",
			}),
		});
		expect(speakingRes.status).toBe(200);
		expect(await speakingRes.json()).toMatchObject({
			status: "teacher_reviewing",
			gradingMode: "manual",
			version: 2,
			reviewedScores: { fluency: 7, pronunciation: 6.5 },
		});

		// Draft in ai_processing cannot be overwritten via PATCH /draft
		await libsql.insert(schema.aiGradingDraft).values({
			attemptId: "att-mw-3",
			orgId: "org-1",
			skill: "writing",
			status: "ai_processing",
			creditCost: 1,
			version: 1,
		});
		const processingPatch = await app.request("/api/grading/att-mw-3/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { task: 6 },
				feedback: "Đè khi đang chấm AI.",
				version: 1,
			}),
		});
		expect(processingPatch.status).toBe(409);
		expect(await processingPatch.json()).toMatchObject({
			code: "DRAFT_NOT_EDITABLE",
		});
	});

	test("concurrent PATCH /draft race on no-draft attempt allows only one insert (200 v2) and rejects the loser (409 E-011)", async () => {
		const raceAttemptId = "att-mw-race";
		const submittedAt = new Date("2026-10-05T01:30:00Z");
		await libsql.insert(schema.classAssignment).values({
			id: "ca-mw-race",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-mw",
			title: "Assignment ca-mw-race",
			due: "2099-01-10",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-ca-mw-race",
			orgId: "org-1",
			assignmentId: "ca-mw-race",
			studentId: "student-1",
			submittedAt: submittedAt.toISOString(),
		});
		await libsql.insert(schema.quizAttempt).values({
			id: raceAttemptId,
			orgId: "org-1",
			assignmentId: "ca-mw-race",
			studentId: "student-1",
			status: "submitted",
			questionsSnapshot: "[]",
			essay: "Concurrent manual draft race.",
			submittedAt,
		});

		const [res1, res2] = await Promise.all([
			app.request(`/api/grading/${raceAttemptId}/draft`, {
				method: "PATCH",
				headers: teacherHeaders(),
				body: JSON.stringify({
					scores: { task: 6.5 },
					feedback: "Tab 1",
					version: 0,
				}),
			}),
			app.request(`/api/grading/${raceAttemptId}/draft`, {
				method: "PATCH",
				headers: taHeaders(),
				body: JSON.stringify({
					scores: { task: 7 },
					feedback: "Tab 2",
					version: 0,
				}),
			}),
		]);

		const statuses = [res1.status, res2.status].sort((a, b) => a - b);
		expect(statuses).toEqual([200, 409]);
		const winnerBody =
			res1.status === 200 ? await res1.json() : await res2.json();
		const loserBody =
			res1.status === 409 ? await res1.json() : await res2.json();
		expect(winnerBody).toMatchObject({
			status: "teacher_reviewing",
			gradingMode: "manual",
			version: 2,
		});
		expect(loserBody).toMatchObject({
			code: "E-selfomy-alignment-011",
		});
	});

	test("communication class uses communication_100 scale across grading queue, draft, publish, snapshot, and student APIs while keeping legacy IELTS hidden", async () => {
		const submittedAt = new Date("2026-10-21T08:00:00Z");
		await libsql.insert(schema.classTable).values({
			id: "class-comm",
			orgId: "org-1",
			name: "Giao tiếp FOU",
			type: "communication",
			level: "",
			mode: "Online",
			schedule: "T3 & T6 19:00–20:30",
			sessionsDone: 0,
			sessionsTotal: 20,
			status: "active",
		});
		await libsql.insert(schema.enrollment).values({
			id: "enr-comm-1",
			orgId: "org-1",
			classId: "class-comm",
			studentId: "student-1",
			status: "active",
		});
		await libsql.insert(schema.classAssignment).values([
			{
				id: "ca-comm-sp",
				orgId: "org-1",
				classId: "class-comm",
				promptId: "prompt-ms",
				title: "Speaking Giao tiếp Unit 1",
				due: "2099-02-01",
			},
			{
				id: "ca-comm-legacy",
				orgId: "org-1",
				classId: "class-comm",
				promptId: "prompt-mw",
				title: "Writing Giao tiếp cũ (chấm IELTS)",
				due: "2099-02-02",
			},
		]);
		await libsql.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-comm-sp",
				orgId: "org-1",
				assignmentId: "ca-comm-sp",
				studentId: "student-1",
				submittedAt: submittedAt.toISOString(),
			},
			{
				id: "cat-comm-legacy",
				orgId: "org-1",
				assignmentId: "ca-comm-legacy",
				studentId: "student-1",
				submittedAt: submittedAt.toISOString(),
			},
		]);
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-comm-sp",
				orgId: "org-1",
				assignmentId: "ca-comm-sp",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt,
			},
			{
				id: "att-comm-legacy",
				orgId: "org-1",
				assignmentId: "ca-comm-legacy",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Legacy essay",
				gradeScores: { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6 },
				gradeScale: "ielts",
				gradeFeedback: "Nhận xét cũ",
				gradedAt: submittedAt,
				submittedAt,
			},
		]);

		// 1) GET /api/grading/:attemptId exposes classType & gradingScale
		const getSubRes = await app.request("/api/grading/att-comm-sp", {
			headers: teacherHeaders(),
		});
		expect(getSubRes.status).toBe(200);
		const sub = (await getSubRes.json()) as TeacherSubmission;
		expect(sub.classType).toBe("communication");
		expect(sub.gradingScale).toBe("communication_100");

		// 2) Rejects decimal / out-of-range scores on communication class
		const badDraftRes = await app.request("/api/grading/att-comm-sp/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { fluency: 80.5 },
				feedback: "Bad decimal",
				version: 0,
			}),
		});
		expect(badDraftRes.status).toBe(400);

		const badGradeRes = await app.request("/api/grading/att-comm-sp/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: {
					fluency: 101,
					lexical: 80,
					grammar: 80,
					pronunciation: 80,
				},
				feedback: "Out of range",
			}),
		});
		expect(badGradeRes.status).toBe(400);

		// 3) Partial manual draft with integers 0..100 saves gradeScale='communication_100'
		const draftRes = await app.request("/api/grading/att-comm-sp/draft", {
			method: "PATCH",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: { fluency: 80, lexical: 83 },
				feedback: "Đang chấm Speaking giao tiếp",
				version: 0,
			}),
		});
		expect(draftRes.status).toBe(200);
		const draftView = (await draftRes.json()) as AiGradingDraftView;
		expect(draftView.gradeScale).toBe("communication_100");
		expect(draftView.reviewedScores).toEqual({ fluency: 80, lexical: 83 });

		// 4) Publish complete integer scores 0..100 (avg (80+83+78+85)/4 = 81.5 -> 82)
		const publishRes = await app.request("/api/grading/att-comm-sp/grade", {
			method: "POST",
			headers: teacherHeaders(),
			body: JSON.stringify({
				scores: {
					fluency: 80,
					lexical: 83,
					grammar: 78,
					pronunciation: 85,
				},
				feedback: "Phản xạ tốt, phát âm rõ.",
				version: 2,
			}),
		});
		expect(publishRes.status).toBe(200);
		const published = await publishRes.json();
		expect(published).toMatchObject({
			band: 82,
			scale: "communication_100",
			scores: { fluency: 80, lexical: 83, grammar: 78, pronunciation: 85 },
			feedback: "Phản xạ tốt, phát âm rõ.",
		});

		// 5) Grading queue exposes classType='communication' and scale='communication_100'
		const queueRes = await app.request("/api/grading?includeAuto=1", {
			headers: teacherHeaders(),
		});
		expect(queueRes.status).toBe(200);
		const queue = (await queueRes.json()) as GradingQueueV2Response;
		const commItem = queue.items.find((i) => i.attemptId === "att-comm-sp");
		expect(commItem?.classType).toBe("communication");
		expect(commItem?.grade?.scale).toBe("communication_100");
		expect(commItem?.grade?.band).toBe(82);

		// 6) Kernel snapshot exposes gradeScale='communication_100' on target
		const snapRes = await app.request("/api/kernel", {
			headers: teacherHeaders(),
		});
		expect(snapRes.status).toBe(200);
		const snap = (await snapRes.json()) as {
			classAssignments: Array<{
				id: string;
				targets: Array<{
					studentId: string;
					band: number | null;
					gradeScale?: string | null;
				}>;
			}>;
		};
		const commCa = snap.classAssignments.find((ca) => ca.id === "ca-comm-sp");
		expect(commCa?.targets[0]?.band).toBe(82);
		expect(commCa?.targets[0]?.gradeScale).toBe("communication_100");

		// 7) Student class items expose communication_100 gradeScore/gradeCriteria, while legacy IELTS stays hidden
		const studentItems = await loadClassAssignmentItems(
			libsql,
			"org-1",
			"student-1",
			"class-comm",
		);
		const gradedComm = studentItems.find((i) => i.id === "ca-comm-sp");
		expect(gradedComm).toMatchObject({
			classType: "communication",
			gradeScale: "communication_100",
			gradeScore: 82,
			gradeCriteria: {
				fluency: 80,
				lexical: 83,
				grammar: 78,
				pronunciation: 85,
			},
			scores: null,
		});
		const legacyComm = studentItems.find((i) => i.id === "ca-comm-legacy");
		expect(legacyComm?.classType).toBe("communication");
		expect(legacyComm?.gradeScale).toBeUndefined();
		expect(legacyComm?.gradeScore).toBeUndefined();
		expect(legacyComm?.scores).toBeNull();

		// 8) Student attempt summary/detail return scale='communication_100' and hide legacy IELTS Band in communication class
		const summaryRes = await app.request("/api/student/attempts/att-comm-sp", {
			headers: studentHeaders(),
		});
		expect(summaryRes.status).toBe(200);
		const summaryBody = (await summaryRes.json()) as {
			grade?: { band: number; scale?: string };
		};
		expect(summaryBody.grade?.band).toBe(82);
		expect(summaryBody.grade?.scale).toBe("communication_100");

		const detailRes = await app.request(
			"/api/student/attempts/att-comm-sp/detail",
			{ headers: studentHeaders() },
		);
		expect(detailRes.status).toBe(200);
		const detailBody = (await detailRes.json()) as {
			grade?: { band: number; scale?: string };
		};
		expect(detailBody.grade?.band).toBe(82);
		expect(detailBody.grade?.scale).toBe("communication_100");

		const legacySummaryRes = await app.request(
			"/api/student/attempts/att-comm-legacy",
			{ headers: studentHeaders() },
		);
		expect(legacySummaryRes.status).toBe(200);
		const legacySummaryBody = (await legacySummaryRes.json()) as {
			grade?: unknown;
		};
		expect(legacySummaryBody.grade).toBeUndefined();

		const legacyDetailRes = await app.request(
			"/api/student/attempts/att-comm-legacy/detail",
			{ headers: studentHeaders() },
		);
		expect(legacyDetailRes.status).toBe(200);
		const legacyDetailBody = (await legacyDetailRes.json()) as {
			grade?: unknown;
		};
		expect(legacyDetailBody.grade).toBeUndefined();
	});

	test("LMS-FB-17 (#1179): returns all promptParts[] for multi-part practice test and preserves real imageUrl on hybrid writing", async () => {
		const submittedAt = new Date("2026-10-22T09:00:00Z");
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "prompt-mp-w1",
				orgId: "org-1",
				task: "task1",
				genre: "chart",
				type: "essay",
				title: "Writing Task 1 — Energy Chart",
				skill: "writing",
				part: "task1",
				prompt: "<p>Summarise the main features of the energy chart.</p>",
				imageUrl: "https://cdn.example.com/energy-chart.png",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "prompt-mp-w2",
				orgId: "org-1",
				task: "task2",
				genre: "essay",
				type: "essay",
				title: "Writing Task 2 — Remote Work",
				skill: "writing",
				part: "task2",
				prompt:
					"<p>Discuss the advantages and disadvantages of remote work.</p>",
				imageUrl: "",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "prompt-hybrid-img",
				orgId: "org-1",
				task: "reading",
				genre: "",
				type: "mcq",
				title: "Hybrid Reading + Writing Task 1",
				skill: "reading",
				part: "p1",
				prompt: "<p>Read the passage.</p>",
				questions: JSON.stringify([
					{ stem: "Q1?", opts: ["A", "B"], key: "A", type: "mcq" },
				]),
				optionBank: "[]",
				note: "",
				writingPart: "task1",
				writingPrompt: "<p>Describe the chart below in at least 150 words.</p>",
				imageUrl: "https://cdn.example.com/hybrid-task1.png",
				status: "ready",
			},
		]);
		await libsql.insert(schema.assignmentTest).values({
			id: "test-mp-writing",
			orgId: "org-1",
			title: "Full Writing Practice Test",
			skill: "writing",
			status: "ready",
		});
		await libsql.insert(schema.assignmentTestPart).values([
			{
				id: "tp-mp-w1",
				testId: "test-mp-writing",
				promptId: "prompt-mp-w1",
				part: "task1",
				position: 0,
			},
			{
				id: "tp-mp-w2",
				testId: "test-mp-writing",
				promptId: "prompt-mp-w2",
				part: "task2",
				position: 1,
			},
		]);
		await libsql.insert(schema.classAssignment).values({
			id: "ca-hybrid-img",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-hybrid-img",
			title: "Hybrid Task 1 Assignment",
			due: "2099-03-01",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-hybrid-img",
			orgId: "org-1",
			assignmentId: "ca-hybrid-img",
			studentId: "student-1",
			submittedAt: submittedAt.toISOString(),
		});
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-mp-writing",
				orgId: "org-1",
				mode: "practice",
				testId: "test-mp-writing",
				assignmentId: null,
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Task 1 and Task 2 response.",
				submittedAt,
			},
			{
				id: "att-hybrid-img",
				orgId: "org-1",
				mode: "assignment",
				assignmentId: "ca-hybrid-img",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1?", opts: ["A", "B"], key: "A", type: "mcq" },
				]),
				correctCount: 1,
				essay: "The chart illustrates a steady increase.",
				submittedAt,
			},
		]);

		// 1) Multi-part practice test: keeps backward-compatible `prompt` (part 1) AND returns full `promptParts[]`
		const mpRes = await app.request("/api/grading/att-mp-writing", {
			headers: teacherHeaders(),
		});
		expect(mpRes.status).toBe(200);
		const mpSub = (await mpRes.json()) as TeacherSubmission;
		expect(mpSub.prompt.prompt).toContain("energy chart");
		expect(mpSub.prompt.imageUrl).toBe(
			"https://cdn.example.com/energy-chart.png",
		);
		expect(mpSub.promptParts).toHaveLength(2);
		expect(mpSub.promptParts?.[0]).toMatchObject({
			part: "task1",
			title: "Writing Task 1 — Energy Chart",
			prompt: "<p>Summarise the main features of the energy chart.</p>",
			imageUrl: "https://cdn.example.com/energy-chart.png",
		});
		expect(mpSub.promptParts?.[1]).toMatchObject({
			part: "task2",
			title: "Writing Task 2 — Remote Work",
			prompt: "<p>Discuss the advantages and disadvantages of remote work.</p>",
			imageUrl: "",
		});

		// 2) Hybrid writing assignment (1 phần): preserves real imageUrl and omits
		// `promptParts` so stale tabs using Zod `.strict()` never fail during deploys.
		const hybridRes = await app.request("/api/grading/att-hybrid-img", {
			headers: teacherHeaders(),
		});
		expect(hybridRes.status).toBe(200);
		const hybridSub = (await hybridRes.json()) as TeacherSubmission;
		expect(hybridSub.skill).toBe("writing");
		expect(hybridSub.prompt.prompt).toContain("Describe the chart below");
		expect(hybridSub.prompt.imageUrl).toBe(
			"https://cdn.example.com/hybrid-task1.png",
		);
		expect(hybridSub.promptParts).toBeUndefined();
		expect("promptParts" in hybridSub).toBe(false);
	});
});

describe("loadGradingQueue on drizzle-orm/d1 batch adapter", () => {
	function makeD1Shim(sqlite: Client): D1Database {
		const makePrepared = (query: string, bound: unknown[] = []) => {
			const execObj = async () => {
				const rs = await sqlite.execute({
					sql: query,
					args: bound as Parameters<Client["execute"]>[0] extends {
						args?: infer A;
					}
						? A
						: never,
				});
				const results = rs.rows.map((row) => {
					const obj: Record<string, unknown> = {};
					for (let i = 0; i < rs.columns.length; i++) {
						const col = rs.columns[i];
						if (col !== undefined) obj[col] = row[i];
					}
					return obj;
				});
				return { results, success: true, meta: { changes: rs.rowsAffected } };
			};
			const execRaw = async (opts?: { columnNames?: boolean }) => {
				const rs = await sqlite.execute({
					sql: query,
					args: bound as Parameters<Client["execute"]>[0] extends {
						args?: infer A;
					}
						? A
						: never,
				});
				const rows = rs.rows.map((row) => rs.columns.map((_, i) => row[i]));
				return opts?.columnNames ? [rs.columns, ...rows] : rows;
			};
			return {
				__query: query,
				__bound: bound,
				bind: (...params: unknown[]) => makePrepared(query, params),
				all: execObj,
				run: execObj,
				raw: execRaw,
				first: async (col?: string) => {
					const res = await execObj();
					const row = res.results[0];
					if (!row) return null;
					return col ? (row[col] ?? null) : row;
				},
			};
		};
		return {
			prepare: (query: string) => makePrepared(query),
			batch: async (stmts: Array<{ all: () => Promise<unknown> }>) => {
				const out: unknown[] = [];
				for (const stmt of stmts) {
					out.push(await stmt.all());
				}
				return out;
			},
		} as unknown as D1Database;
	}

	test("preserves attemptId, className, and student fields across object-keyed D1 batch rows", async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

		const d1Db = drizzleD1(makeD1Shim(client), { schema }) as unknown as Db;

		await d1Db.insert(schema.organization).values({
			id: "org-d1",
			name: "D1 Academy",
		});
		await d1Db.insert(schema.user).values({
			id: "t-d1",
			name: "Cô Hoa",
			email: "hoa-d1@test.local",
			role: "teacher",
		});
		await d1Db.insert(schema.membership).values({
			id: "mem-d1",
			orgId: "org-d1",
			userId: "t-d1",
			role: "teacher",
		});
		await d1Db.insert(schema.student).values({
			id: "student-d1",
			orgId: "org-d1",
			name: "Nguyễn Minh Anh",
			email: "minhanh-d1@test.local",
		});
		await d1Db.insert(schema.classTable).values({
			id: "cls-d1-comm",
			orgId: "org-d1",
			name: "Giao tiếp 1",
			type: "communication",
			status: "active",
		});
		await d1Db.insert(schema.enrollment).values({
			id: "enr-d1",
			orgId: "org-d1",
			classId: "cls-d1-comm",
			studentId: "student-d1",
			status: "active",
		});
		await d1Db.insert(schema.assignmentPrompt).values([
			{
				id: "prompt-d1-writing",
				orgId: "org-d1",
				task: "task2",
				genre: "opinion",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Comm Writing",
				prompt: "<p>Write an email.</p>",
				questions: "[]",
				optionBank: "[]",
				note: "",
				status: "ready",
			},
			{
				id: "prompt-d1-reading",
				orgId: "org-d1",
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Comm Reading",
				prompt: "Read.",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "", pin: null },
					{ stem: "Q2", opts: null, answer: "FALSE", alts: "", pin: null },
					{ stem: "Q3", opts: null, answer: "NOT GIVEN", alts: "", pin: null },
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);
		await d1Db.insert(schema.classAssignment).values([
			{
				id: "ca-d1-writing",
				orgId: "org-d1",
				classId: "cls-d1-comm",
				promptId: "prompt-d1-writing",
				title: "Bài viết giao tiếp 1",
				due: "2099-01-10",
			},
			{
				id: "ca-d1-reading",
				orgId: "org-d1",
				classId: "cls-d1-comm",
				promptId: "prompt-d1-reading",
				title: "Bài đọc hiểu 1",
				due: "2099-01-12",
			},
		]);
		await d1Db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-d1-writing",
				orgId: "org-d1",
				assignmentId: "ca-d1-writing",
				studentId: "student-d1",
				submittedAt: "2026-11-20T07:50:00.000Z",
			},
			{
				id: "cat-d1-reading",
				orgId: "org-d1",
				assignmentId: "ca-d1-reading",
				studentId: "student-d1",
				submittedAt: "2026-11-20T07:52:00.000Z",
			},
		]);
		await d1Db.insert(schema.assignmentTest).values({
			id: "test-d1-practice",
			orgId: "org-d1",
			title: "[Mẫu dùng thử] IELTS Writing Task 2 — AI in Education",
			skill: "writing",
			status: "ready",
		});
		await d1Db.insert(schema.assignmentTestPart).values({
			id: "atp-d1-practice",
			testId: "test-d1-practice",
			promptId: "prompt-d1-writing",
			part: "task2",
			position: 0,
		});
		await d1Db.insert(schema.quizAttempt).values([
			{
				id: "att-d1-writing",
				orgId: "org-d1",
				assignmentId: "ca-d1-writing",
				studentId: "student-d1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Dear manager, ...",
				gradeScores: { task: 80, coherence: 85, lexical: 80, grammar: 75 },
				gradeScale: "communication_100",
				gradeFeedback: "Rõ ý, tự nhiên.",
				gradedAt: new Date("2026-11-20T08:00:00.000Z"),
				submittedAt: new Date("2026-11-20T07:50:00.000Z"),
			},
			{
				id: "att-d1-reading",
				orgId: "org-d1",
				assignmentId: "ca-d1-reading",
				studentId: "student-d1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "", pin: null },
					{ stem: "Q2", opts: null, answer: "FALSE", alts: "", pin: null },
					{ stem: "Q3", opts: null, answer: "NOT GIVEN", alts: "", pin: null },
				]),
				answers: JSON.stringify({ 0: "TRUE", 1: "FALSE", 2: "TRUE" }),
				correctCount: 2,
				submittedAt: new Date("2026-11-20T07:52:00.000Z"),
			},
			{
				id: "demo-attempt:org-d1",
				orgId: "org-d1",
				assignmentId: null,
				testId: "test-d1-practice",
				studentId: "student-d1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				essay: "Sample practice essay.",
				submittedAt: new Date("2026-11-20T07:56:46.360Z"),
			},
		]);
		await d1Db.insert(schema.aiGradingDraft).values({
			attemptId: "demo-attempt:org-d1",
			orgId: "org-d1",
			skill: "writing",
			status: "ai_drafted",
			gradingMode: "standard",
			version: 1,
		});

		const items = await loadGradingQueue(d1Db, "org-d1", 500, {
			includeAuto: true,
		});
		expect(items).toHaveLength(3);

		const d1App = buildApp({
			getDb: () => d1Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) =>
				headers.get("x-test-user") === "t-d1"
					? { userId: "t-d1", userName: "Cô Hoa", role: "teacher" }
					: null,
			authHandler: () => new Response("auth OK"),
		});
		const res = await d1App.request("/api/grading?includeAuto=1", {
			headers: { "x-test-user": "t-d1" },
		});
		expect(res.status).toBe(200);
		const parsed = gradingQueueV2ResponseSchema.parse(await res.json());

		const writingItem = parsed.items.find(
			(i) => i.attemptId === "att-d1-writing",
		);
		expect(writingItem).toMatchObject({
			attemptId: "att-d1-writing",
			mode: "assignment",
			classId: "cls-d1-comm",
			className: "Giao tiếp 1",
			classType: "communication",
			title: "Bài viết giao tiếp 1",
			student: { id: "student-d1", name: "Nguyễn Minh Anh" },
			skill: "writing",
			part: "task2",
			grade: {
				scores: { task: 80, coherence: 85, lexical: 80, grammar: 75 },
				band: 80,
				feedback: "Rõ ý, tự nhiên.",
				scale: "communication_100",
			},
		});

		const readingItem = parsed.items.find(
			(i) => i.attemptId === "att-d1-reading",
		);
		expect(readingItem).toMatchObject({
			attemptId: "att-d1-reading",
			mode: "assignment",
			classId: "cls-d1-comm",
			className: "Giao tiếp 1",
			classType: "communication",
			title: "Bài đọc hiểu 1",
			student: { id: "student-d1", name: "Nguyễn Minh Anh" },
			skill: "reading",
			part: "p1",
			grade: null,
			autoScore: { correctCount: 2, totalCount: 3 },
		});

		const practiceItem = parsed.items.find(
			(i) => i.attemptId === "demo-attempt:org-d1",
		);
		expect(practiceItem).toMatchObject({
			attemptId: "demo-attempt:org-d1",
			mode: "practice",
			classId: "",
			className: "Luyện tập",
			title: "[Mẫu dùng thử] IELTS Writing Task 2 — AI in Education",
			student: { id: "student-d1", name: "Nguyễn Minh Anh" },
			skill: "writing",
			part: "task2",
			grade: null,
			aiStatus: "ai_drafted",
			aiGradingMode: "standard",
		});

		// GET /api/grading/:attemptId?v=2 emits classType='communication' ONLY for communication classes
		const commV2Res = await d1App.request("/api/grading/att-d1-reading?v=2", {
			headers: { "x-test-user": "t-d1" },
		});
		expect(commV2Res.status).toBe(200);
		const commV2 = (await commV2Res.json()) as Record<string, unknown>;
		expect(commV2.classType).toBe("communication");
	});
});

describe("Teacher auto-submission review v2 — multi-part practice option banks (#1350)", () => {
	test("returns per-part groups for frozen snapshot and legacy null snapshot, and omits drifted live groups", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
		const libsql = db as unknown as Db;

		await libsql
			.insert(schema.organization)
			.values({ id: "org-gmp", name: "Grading MP" });
		await libsql.insert(schema.user).values({
			id: "t-gmp",
			name: "Cô Lan",
			email: "lan.gmp@test.local",
			role: "teacher",
		});
		await libsql.insert(schema.membership).values({
			id: "mem-gmp",
			orgId: "org-gmp",
			userId: "t-gmp",
			role: "teacher",
		});
		await libsql.insert(schema.student).values({
			id: "s-gmp",
			orgId: "org-gmp",
			name: "Hoa",
			email: "hoa.gmp@test.local",
		});
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "gmp-p1",
				orgId: "org-gmp",
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "P1",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
				]),
				optionBank: "[]",
				groups: "[]",
				status: "ready",
			},
			{
				id: "gmp-p2",
				orgId: "org-gmp",
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "P2",
				prompt: "",
				questions: JSON.stringify([
					{
						stem: "Para A",
						opts: null,
						answer: "i",
						alts: "",
						type: "headings",
					},
				]),
				optionBank: JSON.stringify(["Heading One", "Heading Two"]),
				groups: "[]",
				status: "ready",
			},
		]);
		await libsql.insert(schema.assignmentTest).values({
			id: "t-gmp",
			orgId: "org-gmp",
			title: "Multi-Part Reading",
			skill: "reading",
			status: "ready",
		});
		await libsql.insert(schema.assignmentTestPart).values([
			{
				id: "atp-gmp-1",
				testId: "t-gmp",
				promptId: "gmp-p1",
				part: "p1",
				position: 0,
			},
			{
				id: "atp-gmp-2",
				testId: "t-gmp",
				promptId: "gmp-p2",
				part: "p2",
				position: 1,
			},
		]);

		const qs = JSON.stringify([
			{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
			{ stem: "Para A", opts: null, answer: "i", alts: "", type: "headings" },
		]);
		await libsql.insert(schema.quizAttempt).values([
			{
				id: "att-gmp-snap",
				orgId: "org-gmp",
				assignmentId: null,
				studentId: "s-gmp",
				testId: "t-gmp",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: qs,
				optionBankSnapshot: JSON.stringify({
					optionBank: [],
					groups: [
						{
							id: "part-1",
							type: "tfng",
							startIndex: 0,
							count: 1,
							optionBank: [],
						},
						{
							id: "part-2",
							type: "headings",
							startIndex: 1,
							count: 1,
							optionBank: ["Frozen Heading 1", "Frozen Heading 2"],
						},
					],
				}),
				answers: JSON.stringify({ 0: "TRUE", 1: "i" }),
				correctCount: 2,
				submittedAt: new Date("2026-11-01T00:00:00Z"),
			},
			{
				id: "att-gmp-legacy",
				orgId: "org-gmp",
				assignmentId: null,
				studentId: "s-gmp",
				testId: "t-gmp",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: qs,
				optionBankSnapshot: null,
				answers: JSON.stringify({ 0: "TRUE", 1: "i" }),
				correctCount: 2,
				submittedAt: new Date("2026-11-01T01:00:00Z"),
			},
			{
				id: "att-gmp-drifted",
				orgId: "org-gmp",
				assignmentId: null,
				studentId: "s-gmp",
				testId: "t-gmp",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Only Q1",
						opts: null,
						answer: "TRUE",
						alts: "",
						type: "tfng",
					},
				]),
				optionBankSnapshot: null,
				answers: JSON.stringify({ 0: "TRUE" }),
				correctCount: 1,
				submittedAt: new Date("2026-11-01T02:00:00Z"),
			},
		]);

		const testApp = buildApp({
			getDb: () => libsql,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) =>
				headers.get("x-test-user") === "t-gmp"
					? { userId: "t-gmp", userName: "Cô Lan", role: "teacher" }
					: null,
			authHandler: () => new Response("auth OK"),
		});
		const headers = { "x-test-user": "t-gmp" };

		const snapRes = await testApp.request("/api/grading/att-gmp-snap?v=2", {
			headers,
		});
		expect(snapRes.status).toBe(200);
		const snapBody = teacherAutoSubmissionSchema.parse(await snapRes.json());
		expect(snapBody.groups?.[1]?.optionBank).toEqual([
			"Frozen Heading 1",
			"Frozen Heading 2",
		]);

		const legacyRes = await testApp.request("/api/grading/att-gmp-legacy?v=2", {
			headers,
		});
		expect(legacyRes.status).toBe(200);
		const legacyBody = teacherAutoSubmissionSchema.parse(
			await legacyRes.json(),
		);
		expect(legacyBody.groups?.[1]?.optionBank).toEqual([
			"Heading One",
			"Heading Two",
		]);

		const driftedRes = await testApp.request(
			"/api/grading/att-gmp-drifted?v=2",
			{ headers },
		);
		expect(driftedRes.status).toBe(200);
		const driftedBody = teacherAutoSubmissionSchema.parse(
			await driftedRes.json(),
		);
		expect(driftedBody.groups).toBeUndefined();
	});
});
