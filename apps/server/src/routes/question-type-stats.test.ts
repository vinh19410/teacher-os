import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	DELETED_TEST_TITLE,
	ERROR_PATTERN_DIAGNOSIS_LABELS,
	MAX_AT_RISK_STUDENTS,
	MAX_ATTEMPTS_SCAN,
	MAX_RECENT_ATTEMPTS,
	questionTypeStatsResponseSchema,
} from "@teacher-os/api/question-type-stats-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "../app";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const DEFAULT_NOW = new Date("2026-12-21T05:00:00.000Z");

const USER_SESSIONS: Record<
	string,
	{
		userId: string;
		userName: string;
		role: "teacher" | "student" | "admin";
	}
> = {
	"teacher-1": { userId: "u-teacher", userName: "Cô Lan", role: "teacher" },
	"owner-1": { userId: "u-owner", userName: "Chủ TT", role: "teacher" },
	"admin-mem": { userId: "u-admin-mem", userName: "Quản trị", role: "teacher" },
	"class-teacher-1": {
		userId: "u-class-teacher",
		userName: "GV Lớp",
		role: "teacher",
	},
	"ta-1": { userId: "u-ta", userName: "Trợ giảng", role: "teacher" },
	"guest-mem": { userId: "u-guest", userName: "Khách", role: "teacher" },
	"student-u": { userId: "u-student", userName: "Học viên", role: "student" },
	"teacher-org2": {
		userId: "u-teacher-org2",
		userName: "Cô Mai",
		role: "teacher",
	},
};

const sessionFor = async (headers: Headers) => {
	const key = headers.get("x-test-user");
	if (!key) return null;
	return USER_SESSIONS[key] ?? null;
};

let db: Db;

beforeEach(async () => {
	const client = createClient({ url: "file::memory:" });
	const raw = drizzle(client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	db = raw as unknown as Db;

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values([
		{
			id: "u-teacher",
			name: "Cô Lan",
			email: "t1@test.local",
			role: "teacher",
		},
		{ id: "u-owner", name: "Chủ TT", email: "o1@test.local", role: "teacher" },
		{
			id: "u-admin-mem",
			name: "Quản trị",
			email: "a1@test.local",
			role: "teacher",
		},
		{
			id: "u-class-teacher",
			name: "GV Lớp",
			email: "ct1@test.local",
			role: "teacher",
		},
		{ id: "u-ta", name: "Trợ giảng", email: "ta1@test.local", role: "teacher" },
		{ id: "u-guest", name: "Khách", email: "g1@test.local", role: "teacher" },
		{
			id: "u-teacher-org2",
			name: "Cô Mai",
			email: "t2@test.local",
			role: "teacher",
		},
	]);
	await db.insert(schema.membership).values([
		{ id: "m-t", orgId: "org-1", userId: "u-teacher", role: "teacher" },
		{ id: "m-o", orgId: "org-1", userId: "u-owner", role: "owner" },
		{ id: "m-a", orgId: "org-1", userId: "u-admin-mem", role: "admin" },
		{
			id: "m-ct",
			orgId: "org-1",
			userId: "u-class-teacher",
			role: "class_teacher",
		},
		{ id: "m-ta", orgId: "org-1", userId: "u-ta", role: "ta" },
		{ id: "m-guest", orgId: "org-1", userId: "u-guest", role: "guest" },
		{ id: "m-t2", orgId: "org-2", userId: "u-teacher-org2", role: "teacher" },
	]);
});

function createApp(now: () => Date = () => DEFAULT_NOW) {
	return buildApp({
		getDb: () => db,
		now,
		corsOrigin: CORS_ORIGIN,
		getSessionUser: sessionFor,
		authHandler: async () => new Response(null, { status: 404 }),
	});
}

function hdr(userKey?: string): Record<string, string> {
	return userKey
		? { "x-test-user": userKey, origin: CORS_ORIGIN }
		: { origin: CORS_ORIGIN };
}

function qItem(
	overrides: Partial<{
		stem: string;
		opts: string[] | null;
		answer: string;
		alts: string;
		type: string | null;
		answerSet: string;
	}> = {},
) {
	return {
		stem: overrides.stem ?? "Question stem",
		opts: overrides.opts ?? null,
		answer: overrides.answer ?? "TRUE",
		alts: overrides.alts ?? "",
		type: overrides.type === undefined ? "tfng" : overrides.type,
		pin: null,
		...(overrides.answerSet ? { answerSet: overrides.answerSet } : {}),
	};
}

describe("GET /api/analytics/question-types", () => {
	test("1-2. enforces 401/403 auth, Cache-Control: private, no-store, and allows all 5 TOS-17 roles", async () => {
		const app = createApp();

		const unauth = await app.request("/api/analytics/question-types", {
			headers: hdr(),
		});
		expect(unauth.status).toBe(401);

		const studentRes = await app.request("/api/analytics/question-types", {
			headers: hdr("student-u"),
		});
		expect(studentRes.status).toBe(403);

		const guestRes = await app.request("/api/analytics/question-types", {
			headers: hdr("guest-mem"),
		});
		expect(guestRes.status).toBe(403);

		for (const roleKey of [
			"teacher-1",
			"owner-1",
			"admin-mem",
			"class-teacher-1",
			"ta-1",
		]) {
			const res = await app.request("/api/analytics/question-types", {
				headers: hdr(roleKey),
			});
			expect(res.status, roleKey).toBe(200);
			expect(res.headers.get("cache-control")).toBe("private, no-store");
			const parsed = questionTypeStatsResponseSchema.parse(await res.json());
			expect(parsed.scope.kind).toBe("org");
			expect(parsed.filters.sortBy).toBe("incorrect_desc");
			expect(parsed.scanLimit).toBe(MAX_ATTEMPTS_SCAN);
		}
	});

	test("3-4. validates query params (400) and guards cross-org classId/studentId (404)", async () => {
		await db.insert(schema.classTable).values({
			id: "cls-org2",
			orgId: "org-2",
			name: "Class Org 2",
			schedule: "T2 18:00",
		});
		await db.insert(schema.student).values({
			id: "st-org2",
			orgId: "org-2",
			name: "Student Org 2",
		});

		const app = createApp();
		const invalidQueries = [
			"skill=writing",
			"mode=bad",
			"period=1y",
			"sortBy=error_rate",
			"studentId=%20%20",
			`classId=${"x".repeat(129)}`,
		];
		for (const qs of invalidQueries) {
			const res = await app.request(`/api/analytics/question-types?${qs}`, {
				headers: hdr("teacher-1"),
			});
			expect(res.status, qs).toBe(400);
		}

		for (const qs of [
			"classId=cls-org2",
			"studentId=st-org2",
			"classId=does-not-exist",
			"studentId=does-not-exist",
		]) {
			const res = await app.request(`/api/analytics/question-types?${qs}`, {
				headers: hdr("teacher-1"),
			});
			expect(res.status, qs).toBe(404);
		}
	});

	test("5. grades answerSet (Kuhn), mcq_many cluster, ALT_SEPARATOR, classify, inferQuestionTypes, aliases, and unknown type", async () => {
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: "IELTS 6.0",
			schedule: "T2 18:00",
		});
		await db.insert(schema.student).values({
			id: "st-1",
			orgId: "org-1",
			name: "An Nguyễn",
		});
		await db.insert(schema.enrollment).values({
			id: "e-1",
			orgId: "org-1",
			classId: "cls-1",
			studentId: "st-1",
			status: "active",
		});
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-cloze",
				orgId: "org-1",
				task: "task1",
				genre: "reading",
				skill: "reading",
				part: "p1",
				type: "note",
				title: "Cloze + TFNG + YNNG",
				prompt: "Read",
				status: "ready",
			},
			{
				id: "pr-complex",
				orgId: "org-1",
				task: "task1",
				genre: "reading",
				skill: "reading",
				part: "p2",
				type: "mcq_many",
				title: "Complex grading",
				prompt: "Read",
				status: "ready",
			},
		]);
		await db.insert(schema.classAssignment).values([
			{
				id: "ca-1",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "pr-cloze",
				title: "Cloze with TFNG",
				due: "2026-12-25",
			},
			{
				id: "ca-2",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "pr-complex",
				title: "Complex Quiz",
				due: "2026-12-25",
			},
		]);

		const clozeQuestions = [
			qItem({ stem: "Q1", answer: "TRUE", type: null }),
			qItem({ stem: "Q2", answer: "NOT GIVEN", type: null }),
			qItem({ stem: "Q3", answer: "YES", type: null }),
			qItem({
				stem: "Fill ____",
				answer: "cat",
				alts: "feline / kitty",
				type: null,
			}),
			qItem({ stem: "Legacy", answer: "ok", type: "legacy_xyz" }),
		];
		const complexQuestions = [
			// Explicit answerSet unordered (swapped answers -> both correct!)
			qItem({
				stem: "Pick A/B 1",
				answer: "A",
				type: "mcq1",
				answerSet: "grp1",
			}),
			qItem({
				stem: "Pick A/B 2",
				answer: "B",
				type: "mcq3",
				answerSet: "grp1",
			}),
			// Implicit mcq_many cluster (swapped answers -> both correct!)
			qItem({
				stem: "Choose two (choice 1/2)",
				opts: ["Opt A", "Opt B", "Opt C"],
				answer: "B",
				type: "mcq_many",
			}),
			qItem({
				stem: "Choose two (choice 2/2)",
				opts: ["Opt A", "Opt B", "Opt C"],
				answer: "C",
				type: "mcq_many",
			}),
			// Classify
			qItem({ stem: "Word X", answer: "Col1", type: "classify" }),
		];

		await db.insert(schema.quizAttempt).values([
			{
				id: "att-cloze",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify(clozeQuestions),
				answers: JSON.stringify({
					"0": "TRUE",
					"1": "FALSE",
					"2": "",
					"3": "kitty",
					"4": "nope",
				}),
				submittedAt: new Date("2026-12-20T10:00:00Z"),
			},
			{
				id: "att-complex",
				orgId: "org-1",
				assignmentId: "ca-2",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify(complexQuestions),
				answers: JSON.stringify({
					"0": "B",
					"1": "A",
					"2": "C",
					"3": "B",
					"4": "Col2",
				}),
				submittedAt: new Date("2026-12-20T11:00:00Z"),
			},
		]);

		// Legacy practice test where snapshot omits q.type -> lazy fallback to assignmentTestPart's prompt.type
		await db.insert(schema.assignmentTest).values({
			id: "test-legacy",
			orgId: "org-1",
			title: "Legacy Practice",
			skill: "reading",
			status: "ready",
		});
		await db.insert(schema.assignmentTestPart).values({
			id: "tp-1",
			testId: "test-legacy",
			promptId: "pr-cloze",
			part: "p1",
			position: 0,
		});
		await db.insert(schema.quizAttempt).values({
			id: "att-leg-prac",
			orgId: "org-1",
			testId: "test-legacy",
			studentId: "st-1",
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				qItem({ stem: "Legacy TF", answer: "TRUE", type: null }),
			]),
			answers: JSON.stringify({ "0": "TRUE" }),
			submittedAt: new Date("2026-12-20T12:00:00Z"),
		});

		const res = await createApp().request("/api/analytics/question-types", {
			headers: hdr("teacher-1"),
		});
		expect(res.status).toBe(200);
		const body = questionTypeStatsResponseSchema.parse(await res.json());
		const byKey = new Map(body.items.map((item) => [item.key, item]));

		expect(byKey.get("reading:tfng")).toMatchObject({
			correctCount: 2,
			wrongCount: 1,
			skippedCount: 0,
			totalQuestions: 3,
		});
		expect(byKey.get("reading:ynng")).toMatchObject({
			correctCount: 0,
			wrongCount: 0,
			skippedCount: 1,
			totalQuestions: 1,
		});
		expect(byKey.get("reading:notes")).toMatchObject({
			correctCount: 1,
			wrongCount: 0,
			totalQuestions: 1,
		});
		expect(byKey.get("reading:other")).toMatchObject({
			label: "Dạng khác",
			wrongCount: 1,
			totalQuestions: 1,
		});
		expect(byKey.get("reading:mcq")).toMatchObject({
			correctCount: 2,
			wrongCount: 0,
			totalQuestions: 2,
		});
		expect(byKey.get("reading:mcq_many")).toMatchObject({
			correctCount: 2,
			wrongCount: 0,
			totalQuestions: 2,
		});
		expect(byKey.get("reading:classify")).toMatchObject({
			label: "Classify into columns",
			wrongCount: 1,
			totalQuestions: 1,
		});
	});

	test("6-7. includes Hybrid #574 and Self Study Plan (isStudyPack), excludes shadowing, demos, in_progress, and writing/speaking", async () => {
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: "Lớp A",
			schedule: "T2 18:00",
		});
		await db.insert(schema.student).values([
			{ id: "st-1", orgId: "org-1", name: "Minh" },
			{ id: "demo-student:org-1", orgId: "org-1", name: "Demo Student" },
		]);
		await db.insert(schema.enrollment).values({
			id: "e-1",
			orgId: "org-1",
			classId: "cls-1",
			studentId: "st-1",
			status: "active",
		});
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-hybrid",
				orgId: "org-1",
				task: "task1",
				genre: "reading",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Hybrid Reading+Writing",
				prompt: "Read",
				writingPart: "task2",
				writingPrompt: "Write essay",
				status: "ready",
			},
			{
				id: "pr-pack",
				orgId: "org-1",
				task: "task1",
				genre: "listening",
				skill: "listening",
				part: "s1",
				type: "form",
				title: "Self Study Pack Listening",
				prompt: "Listen",
				status: "ready",
			},
			{
				id: "pr-shadow",
				orgId: "org-1",
				task: "task1",
				genre: "listening",
				skill: "listening",
				part: "s1",
				type: "shadowing",
				title: "Shadowing",
				prompt: "Shadow",
				status: "ready",
			},
			{
				id: "pr-writing",
				orgId: "org-1",
				task: "task2",
				genre: "writing",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Pure Writing",
				prompt: "Write",
				status: "ready",
			},
		]);
		await db.insert(schema.classAssignment).values([
			{
				id: "ca-hyb",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "pr-hybrid",
				title: "Hybrid",
				due: "2026-12-25",
			},
			{
				id: "ca-pack",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "pr-pack",
				title: "Pack Item",
				due: "2026-12-25",
				classStudyPackId: "pack-1",
			},
			{
				id: "ca-sh",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "pr-shadow",
				title: "Full Shadowing",
				due: "2026-12-25",
			},
			{
				id: "ca-wr",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "pr-writing",
				title: "Writing",
				due: "2026-12-25",
			},
		]);
		await db.insert(schema.quizAttempt).values([
			{
				id: "att-hybrid",
				orgId: "org-1",
				assignmentId: "ca-hyb",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "TRUE", type: "tfng" }),
					qItem({ answer: "Shadow me", type: "shadowing" }),
				]),
				answers: JSON.stringify({ "0": "FALSE" }),
				essay: "Long writing essay that must be ignored",
				submittedAt: new Date("2026-12-20T10:00:00Z"),
			},
			{
				id: "att-pack",
				orgId: "org-1",
				assignmentId: "ca-pack",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "123", type: "form" }),
				]),
				answers: JSON.stringify({ "0": "123" }),
				submittedAt: new Date("2026-12-20T11:00:00Z"),
			},
			{
				id: "att-shadow",
				orgId: "org-1",
				assignmentId: "ca-sh",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "Hello", type: "shadowing" }),
				]),
				answers: JSON.stringify({ "0": "Hello" }),
				submittedAt: new Date("2026-12-20T12:00:00Z"),
			},
			{
				id: "att-writing",
				orgId: "org-1",
				assignmentId: "ca-wr",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "A", type: "mcq" }),
				]),
				answers: JSON.stringify({ "0": "A" }),
				submittedAt: new Date("2026-12-20T12:00:00Z"),
			},
			{
				id: "att-in-prog",
				orgId: "org-1",
				assignmentId: "ca-pack",
				studentId: "demo-student:org-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "999", type: "form" }),
				]),
				answers: JSON.stringify({ "0": "000" }),
				submittedAt: new Date("2026-12-20T12:00:00Z"),
			},
			{
				id: "demo-attempt:org-1",
				orgId: "org-1",
				assignmentId: "ca-hyb",
				studentId: "demo-student:org-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "TRUE", type: "tfng" }),
				]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T12:00:00Z"),
			},
		]);

		// In-progress attempt (different assignment)
		await db.insert(schema.classAssignment).values({
			id: "ca-inprog",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "pr-hybrid",
			title: "In Progress",
			due: "2026-12-25",
		});
		await db.insert(schema.quizAttempt).values({
			id: "att-draft",
			orgId: "org-1",
			assignmentId: "ca-inprog",
			studentId: "st-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: JSON.stringify([
				qItem({ answer: "TRUE", type: "tfng" }),
			]),
			answers: JSON.stringify({}),
			submittedAt: null,
		});

		const res = await createApp().request("/api/analytics/question-types", {
			headers: hdr("teacher-1"),
		});
		expect(res.status).toBe(200);
		const body = questionTypeStatsResponseSchema.parse(await res.json());

		expect(body.summary.totalAttempts).toBe(2);
		expect(body.summary.totalQuestions).toBe(2);
		expect(body.excludedAttempts.shadowing).toBe(1);
		const packItem = body.items.find((i) => i.key === "listening:form");
		expect(packItem?.recentAttempts[0]?.isStudyPack).toBe(true);
		const hybridItem = body.items.find((i) => i.key === "reading:tfng");
		expect(hybridItem?.totalQuestions).toBe(1);
		expect(hybridItem?.wrongCount).toBe(1);
		expect(hybridItem?.recentAttempts[0]?.isStudyPack).toBe(false);
	});

	test("8. filters classId by active enrollment on BOTH assignment and practice branches and avoids double-counting org scope", async () => {
		await db.insert(schema.classTable).values([
			{ id: "cls-1", orgId: "org-1", name: "Class 1", schedule: "T2 18:00" },
			{ id: "cls-2", orgId: "org-1", name: "Class 2", schedule: "T3 18:00" },
		]);
		await db.insert(schema.student).values([
			{ id: "s-active", orgId: "org-1", name: "Active" },
			{ id: "s-invited", orgId: "org-1", name: "Invited" },
			{ id: "s-removed", orgId: "org-1", name: "Removed" },
		]);
		await db.insert(schema.enrollment).values([
			{
				id: "e-a1",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "s-active",
				status: "active",
			},
			{
				id: "e-a2",
				orgId: "org-1",
				classId: "cls-2",
				studentId: "s-active",
				status: "active",
			},
			{
				id: "e-inv",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "s-invited",
				status: "invited",
			},
			{
				id: "e-rem",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "s-removed",
				status: "removed",
			},
		]);
		await db.insert(schema.assignmentPrompt).values({
			id: "pr-1",
			orgId: "org-1",
			task: "task1",
			genre: "reading",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "TFNG",
			prompt: "Read",
			status: "ready",
		});
		await db.insert(schema.classAssignment).values({
			id: "ca-1",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "pr-1",
			title: "HW 1",
			due: "2026-12-25",
		});
		await db.insert(schema.assignmentTest).values({
			id: "test-1",
			orgId: "org-1",
			title: "Practice 1",
			skill: "reading",
			status: "ready",
		});
		await db.insert(schema.quizAttempt).values([
			// Assignment attempts for all 3 students in cls-1
			{
				id: "att-a-act",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "s-active",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "TRUE" }),
				submittedAt: new Date("2026-12-20T10:00:00Z"),
			},
			{
				id: "att-a-inv",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "s-invited",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T10:00:00Z"),
			},
			{
				id: "att-a-rem",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "s-removed",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T10:00:00Z"),
			},
			// Practice attempts for all 3 students
			{
				id: "att-p-act",
				orgId: "org-1",
				testId: "test-1",
				studentId: "s-active",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "TRUE" }),
				submittedAt: new Date("2026-12-20T11:00:00Z"),
			},
			{
				id: "att-p-inv",
				orgId: "org-1",
				testId: "test-1",
				studentId: "s-invited",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T11:00:00Z"),
			},
			{
				id: "att-p-rem",
				orgId: "org-1",
				testId: "test-1",
				studentId: "s-removed",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T11:00:00Z"),
			},
		]);

		const app = createApp();

		const clsAssign = questionTypeStatsResponseSchema.parse(
			await (
				await app.request(
					"/api/analytics/question-types?classId=cls-1&mode=assignment",
					{ headers: hdr("teacher-1") },
				)
			).json(),
		);
		expect(clsAssign.scope.classPracticeRule).toBeNull();
		expect(clsAssign.summary.totalAttempts).toBe(1);
		expect(clsAssign.summary.correctCount).toBe(1);

		const clsAll = questionTypeStatsResponseSchema.parse(
			await (
				await app.request("/api/analytics/question-types?classId=cls-1", {
					headers: hdr("teacher-1"),
				})
			).json(),
		);
		expect(clsAll.scope.classPracticeRule).toBe("active_enrolled_students");
		expect(clsAll.summary.totalAttempts).toBe(2);
		expect(clsAll.summary.assignmentAttempts).toBe(1);
		expect(clsAll.summary.practiceAttempts).toBe(1);
		expect(clsAll.summary.incorrectCount).toBe(0);

		// Removed student filtered within class -> 200 empty valid
		const remInCls = await app.request(
			"/api/analytics/question-types?classId=cls-1&studentId=s-removed",
			{ headers: hdr("teacher-1") },
		);
		expect(remInCls.status).toBe(200);
		const remBody = questionTypeStatsResponseSchema.parse(
			await remInCls.json(),
		);
		expect(remBody.summary.totalAttempts).toBe(0);
		expect(remBody.items).toEqual([]);

		// Org scope counts multi-class student's practice attempt only ONCE
		const orgAll = questionTypeStatsResponseSchema.parse(
			await (
				await app.request(
					"/api/analytics/question-types?studentId=s-active&mode=practice",
					{ headers: hdr("teacher-1") },
				)
			).json(),
		);
		expect(orgAll.summary.totalAttempts).toBe(1);
	});

	test("9. handles deleted practice tests (testId IS NULL): infers unambiguous skills, excludes ambiguous into unresolvedDeletedTest", async () => {
		await db.insert(schema.student).values({
			id: "st-1",
			orgId: "org-1",
			name: "Bình",
		});
		await db.insert(schema.quizAttempt).values([
			{
				id: "del-tfng",
				orgId: "org-1",
				testId: null,
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "TRUE", type: "tfng" }),
				]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T10:00:00Z"),
			},
			{
				id: "del-form",
				orgId: "org-1",
				testId: null,
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "123", type: "form" }),
				]),
				answers: JSON.stringify({ "0": "123" }),
				submittedAt: new Date("2026-12-20T10:01:00Z"),
			},
			{
				id: "del-transform",
				orgId: "org-1",
				testId: null,
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "rewritten", type: "transform" }),
				]),
				answers: JSON.stringify({ "0": "rewritten" }),
				submittedAt: new Date("2026-12-20T10:02:00Z"),
			},
			{
				id: "del-ambig",
				orgId: "org-1",
				testId: null,
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					qItem({ answer: "A", type: "mcq" }),
				]),
				answers: JSON.stringify({ "0": "A" }),
				submittedAt: new Date("2026-12-20T10:03:00Z"),
			},
		]);

		const app = createApp();
		const allBody = questionTypeStatsResponseSchema.parse(
			await (
				await app.request("/api/analytics/question-types", {
					headers: hdr("teacher-1"),
				})
			).json(),
		);
		expect(allBody.excludedAttempts.unresolvedDeletedTest).toBe(1);
		expect(allBody.summary.totalAttempts).toBe(3);
		for (const item of allBody.items) {
			expect(item.recentAttempts[0]?.title).toBe(DELETED_TEST_TITLE);
			expect(item.recentAttempts[0]?.canOpenReview).toBe(false);
		}

		const readingOnly = questionTypeStatsResponseSchema.parse(
			await (
				await app.request("/api/analytics/question-types?skill=reading", {
					headers: hdr("teacher-1"),
				})
			).json(),
		);
		expect(readingOnly.summary.totalAttempts).toBe(1);
		expect(readingOnly.excludedAttempts.unresolvedDeletedTest).toBe(1);
		expect(readingOnly.items[0]?.key).toBe("reading:tfng");
	});

	test("10. skips corrupt JSON rows into excludedAttempts.corrupt without turning answers into skipped", async () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await db.insert(schema.student).values({
				id: "st-1",
				orgId: "org-1",
				name: "Chi",
			});
			await db.insert(schema.assignmentTest).values({
				id: "test-1",
				orgId: "org-1",
				title: "Practice",
				skill: "reading",
				status: "ready",
			});
			await db.insert(schema.quizAttempt).values([
				{
					id: "bad-q-1",
					orgId: "org-1",
					testId: "test-1",
					studentId: "st-1",
					mode: "practice",
					status: "submitted",
					questionsSnapshot: "{",
					answers: "{}",
					submittedAt: new Date("2026-12-20T10:00:00Z"),
				},
				{
					id: "bad-q-2",
					orgId: "org-1",
					testId: "test-1",
					studentId: "st-1",
					mode: "practice",
					status: "submitted",
					questionsSnapshot: "[1,2]",
					answers: "{}",
					submittedAt: new Date("2026-12-20T10:01:00Z"),
				},
				{
					id: "bad-q-3",
					orgId: "org-1",
					testId: "test-1",
					studentId: "st-1",
					mode: "practice",
					status: "submitted",
					questionsSnapshot: "{}",
					answers: "{}",
					submittedAt: new Date("2026-12-20T10:02:00Z"),
				},
				{
					id: "bad-a-1",
					orgId: "org-1",
					testId: "test-1",
					studentId: "st-1",
					mode: "practice",
					status: "submitted",
					questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
					answers: "{",
					submittedAt: new Date("2026-12-20T10:03:00Z"),
				},
				{
					id: "bad-a-2",
					orgId: "org-1",
					testId: "test-1",
					studentId: "st-1",
					mode: "practice",
					status: "submitted",
					questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
					answers: "[1]",
					submittedAt: new Date("2026-12-20T10:04:00Z"),
				},
				{
					id: "valid-1",
					orgId: "org-1",
					testId: "test-1",
					studentId: "st-1",
					mode: "practice",
					status: "submitted",
					questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
					answers: JSON.stringify({ "0": "TRUE" }),
					submittedAt: new Date("2026-12-20T10:05:00Z"),
				},
			]);

			const res = await createApp().request("/api/analytics/question-types", {
				headers: hdr("teacher-1"),
			});
			expect(res.status).toBe(200);
			const body = questionTypeStatsResponseSchema.parse(await res.json());
			expect(body.excludedAttempts.corrupt).toBe(5);
			expect(body.summary.totalAttempts).toBe(1);
			expect(body.summary.correctCount).toBe(1);
			expect(body.summary.skippedCount).toBe(0);
		} finally {
			warnSpy.mockRestore();
		}
	});

	test("11. enforces Vietnam UTC+7 period boundaries via deps.now", async () => {
		await db.insert(schema.student).values({
			id: "st-1",
			orgId: "org-1",
			name: "Dũng",
		});
		await db.insert(schema.assignmentTest).values({
			id: "test-1",
			orgId: "org-1",
			title: "Practice",
			skill: "reading",
			status: "ready",
		});
		await db.insert(schema.quizAttempt).values([
			// 2026-12-14 23:59:59 VN -> outside 7d when today VN is 2026-12-21
			{
				id: "att-before",
				orgId: "org-1",
				testId: "test-1",
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-14T16:59:59.000Z"),
			},
			// 2026-12-15 00:00:00 VN -> inside 7d when today VN is 2026-12-21
			{
				id: "att-inside",
				orgId: "org-1",
				testId: "test-1",
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "TRUE" }),
				submittedAt: new Date("2026-12-14T17:00:00.000Z"),
			},
		]);

		const res = await createApp().request(
			"/api/analytics/question-types?period=7d",
			{ headers: hdr("teacher-1") },
		);
		expect(res.status).toBe(200);
		const body = questionTypeStatsResponseSchema.parse(await res.json());
		expect(body.scope.periodFrom).toBe("2026-12-14T17:00:00.000Z");
		expect(body.summary.totalAttempts).toBe(1);
		expect(body.summary.correctCount).toBe(1);
		expect(body.summary.wrongCount).toBe(0);
	});

	test("12. caps scanned attempts at 500 and sets truncated: true keeping 500 newest", async () => {
		await db.insert(schema.student).values({
			id: "st-1",
			orgId: "org-1",
			name: "Em",
		});
		await db.insert(schema.assignmentTest).values({
			id: "test-1",
			orgId: "org-1",
			title: "Bulk",
			skill: "reading",
			status: "ready",
		});
		const baseMs = Date.parse("2026-12-10T00:00:00.000Z");
		const rows = Array.from({ length: 501 }, (_, idx) => ({
			id: `att-${String(idx).padStart(3, "0")}`,
			orgId: "org-1",
			testId: "test-1",
			studentId: "st-1",
			mode: "practice" as const,
			status: "submitted" as const,
			questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
			answers: JSON.stringify({ "0": idx === 0 ? "FALSE" : "TRUE" }),
			submittedAt: new Date(baseMs + idx * 60_000),
		}));
		for (let i = 0; i < rows.length; i += 50) {
			await db.insert(schema.quizAttempt).values(rows.slice(i, i + 50));
		}

		const res = await createApp().request(
			"/api/analytics/question-types?period=all",
			{ headers: hdr("teacher-1") },
		);
		expect(res.status).toBe(200);
		const body = questionTypeStatsResponseSchema.parse(await res.json());
		expect(body.truncated).toBe(true);
		expect(body.scannedAttempts).toBe(MAX_ATTEMPTS_SCAN);
		expect(body.scanLimit).toBe(MAX_ATTEMPTS_SCAN);
		// Oldest row (idx 0, the only wrong answer) must be dropped!
		expect(body.summary.correctCount).toBe(500);
		expect(body.summary.wrongCount).toBe(0);
	});

	test("13. chunks > 50 active students (65) cleanly across both assignment and practice branches", async () => {
		await db.insert(schema.classTable).values({
			id: "cls-big",
			orgId: "org-1",
			name: "Big Class",
			schedule: "T2 18:00",
		});
		await db.insert(schema.assignmentPrompt).values({
			id: "pr-big",
			orgId: "org-1",
			task: "task1",
			genre: "reading",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Big HW",
			prompt: "Read",
			status: "ready",
		});
		await db.insert(schema.classAssignment).values({
			id: "ca-big",
			orgId: "org-1",
			classId: "cls-big",
			promptId: "pr-big",
			title: "Big HW",
			due: "2026-12-25",
		});
		await db.insert(schema.assignmentTest).values({
			id: "test-big",
			orgId: "org-1",
			title: "Big Practice",
			skill: "reading",
			status: "ready",
		});

		const studentRows = Array.from({ length: 65 }, (_, i) => ({
			id: `st-big-${i}`,
			orgId: "org-1",
			name: `Student ${i}`,
		}));
		const enrollRows = studentRows.map((s) => ({
			id: `enr-${s.id}`,
			orgId: "org-1",
			classId: "cls-big",
			studentId: s.id,
			status: "active",
		}));
		const assignAttempts = studentRows.map((s) => ({
			id: `att-a-${s.id}`,
			orgId: "org-1",
			assignmentId: "ca-big",
			studentId: s.id,
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
			answers: JSON.stringify({ "0": "TRUE" }),
			submittedAt: new Date("2026-12-20T10:00:00Z"),
		}));
		const pracAttempts = studentRows.map((s) => ({
			id: `att-p-${s.id}`,
			orgId: "org-1",
			testId: "test-big",
			studentId: s.id,
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
			answers: JSON.stringify({ "0": "FALSE" }),
			submittedAt: new Date("2026-12-20T11:00:00Z"),
		}));

		// Also add 1 invited & 1 removed outside the 65 active students
		await db
			.insert(schema.student)
			.values([
				...studentRows,
				{ id: "st-inv-extra", orgId: "org-1", name: "Invited Extra" },
				{ id: "st-rem-extra", orgId: "org-1", name: "Removed Extra" },
			]);
		await db.insert(schema.enrollment).values([
			...enrollRows,
			{
				id: "enr-inv-extra",
				orgId: "org-1",
				classId: "cls-big",
				studentId: "st-inv-extra",
				status: "invited",
			},
			{
				id: "enr-rem-extra",
				orgId: "org-1",
				classId: "cls-big",
				studentId: "st-rem-extra",
				status: "removed",
			},
		]);
		for (let i = 0; i < assignAttempts.length; i += 25) {
			await db
				.insert(schema.quizAttempt)
				.values(assignAttempts.slice(i, i + 25));
			await db.insert(schema.quizAttempt).values(pracAttempts.slice(i, i + 25));
		}
		await db.insert(schema.quizAttempt).values([
			{
				id: "att-inv-extra",
				orgId: "org-1",
				assignmentId: "ca-big",
				studentId: "st-inv-extra",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T12:00:00Z"),
			},
			{
				id: "att-rem-extra",
				orgId: "org-1",
				testId: "test-big",
				studentId: "st-rem-extra",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ answer: "TRUE" })]),
				answers: JSON.stringify({ "0": "FALSE" }),
				submittedAt: new Date("2026-12-20T12:00:00Z"),
			},
		]);

		const res = await createApp().request(
			"/api/analytics/question-types?classId=cls-big",
			{ headers: hdr("teacher-1") },
		);
		expect(res.status).toBe(200);
		const body = questionTypeStatsResponseSchema.parse(await res.json());
		expect(body.summary.totalStudents).toBe(65);
		expect(body.summary.assignmentAttempts).toBe(65);
		expect(body.summary.practiceAttempts).toBe(65);
		expect(body.summary.correctCount).toBe(65);
		expect(body.summary.wrongCount).toBe(65);
	});

	test("14-15. returns atRiskStudents with active classNames (cap 15), full insights (skip_dominant/mixed/wrong_dominant), sort switching, and recentAttempts", async () => {
		await db.insert(schema.classTable).values([
			{ id: "cls-a", orgId: "org-1", name: "IELTS A", schedule: "T2 18:00" },
			{ id: "cls-b", orgId: "org-1", name: "IELTS B", schedule: "T4 18:00" },
			{ id: "cls-rem", orgId: "org-1", name: "Removed Class", schedule: "T6" },
		]);
		await db.insert(schema.assignmentTest).values({
			id: "test-ins",
			orgId: "org-1",
			title: "Diagnostic Test",
			skill: "reading",
			status: "ready",
		});

		const students = Array.from({ length: 16 }, (_, i) => ({
			id: `st-risk-${String(i).padStart(2, "0")}`,
			orgId: "org-1",
			name: `Học viên ${String(i).padStart(2, "0")}`,
		}));
		await db.insert(schema.student).values(students);
		await db.insert(schema.enrollment).values([
			{
				id: "enr-0-a",
				orgId: "org-1",
				classId: "cls-a",
				studentId: "st-risk-00",
				status: "active",
			},
			{
				id: "enr-0-b",
				orgId: "org-1",
				classId: "cls-b",
				studentId: "st-risk-00",
				status: "active",
			},
			{
				id: "enr-0-rem",
				orgId: "org-1",
				classId: "cls-rem",
				studentId: "st-risk-00",
				status: "removed",
			},
		]);

		// st-risk-00 has all 3 error patterns; others have skip_dominant TFNG (5 questions, 3 skipped, 2 wrong)
		const diagnosticQuestions = [
			// tfng: 3 skipped, 1 wrong, 1 correct (skip_dominant, urgent, 4 incorrect / 5 = 80%)
			...Array.from({ length: 5 }, () => qItem({ type: "tfng" })),
			// headings: 1 skipped, 2 wrong, 2 correct (mixed, urgent, 3 incorrect / 5 = 60%)
			...Array.from({ length: 5 }, () => qItem({ type: "headings" })),
			// info: 0 skipped, 5 wrong, 15 correct (wrong_dominant, watch, 5 incorrect / 20 = 25%)
			...Array.from({ length: 20 }, () => qItem({ type: "info" })),
		];
		const diagnosticAnswers: Record<string, string> = {
			"0": "FALSE",
			"1": "TRUE",
			// 2,3,4 skipped
			"5": "FALSE",
			"6": "FALSE",
			"7": "TRUE",
			"8": "TRUE",
			// 9 skipped
		};
		for (let i = 10; i < 15; i += 1) diagnosticAnswers[String(i)] = "FALSE";
		for (let i = 15; i < 30; i += 1) diagnosticAnswers[String(i)] = "TRUE";

		await db.insert(schema.quizAttempt).values({
			id: "att-diag-00",
			orgId: "org-1",
			testId: "test-ins",
			studentId: "st-risk-00",
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify(diagnosticQuestions),
			answers: JSON.stringify(diagnosticAnswers),
			submittedAt: new Date("2026-12-20T12:00:00Z"),
		});

		// st-risk-01..15: 2 wrong + 3 correct (40% error, urgent, 2 incorrect each)
		// so st-risk-00 (also 40% error, urgent, 12 incorrect) ranks #1 while total = 16 > cap 15.
		const otherAttempts = students.slice(1).map((s, idx) => ({
			id: `att-risk-${idx + 1}`,
			orgId: "org-1",
			testId: "test-ins",
			studentId: s.id,
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify(
				Array.from({ length: 5 }, () => qItem({ type: "summary" })),
			),
			answers: JSON.stringify({
				"0": "FALSE",
				"1": "FALSE",
				"2": "TRUE",
				"3": "TRUE",
				"4": "TRUE",
			}),
			submittedAt: new Date("2026-12-20T10:00:00Z"),
		}));
		await db.insert(schema.quizAttempt).values(otherAttempts);

		const app = createApp();
		const byIncorrect = questionTypeStatsResponseSchema.parse(
			await (
				await app.request(
					"/api/analytics/question-types?sortBy=incorrect_desc",
					{ headers: hdr("teacher-1") },
				)
			).json(),
		);
		expect(byIncorrect.summary.atRiskStudentCount).toBe(16);
		expect(byIncorrect.atRiskStudents).toHaveLength(MAX_AT_RISK_STUDENTS);
		const st0 = byIncorrect.atRiskStudents.find(
			(s) => s.studentId === "st-risk-00",
		);
		expect(st0?.classNames).toEqual(["IELTS A", "IELTS B"]);
		expect(
			byIncorrect.atRiskStudents.find((s) => s.studentId === "st-risk-01")
				?.classNames,
		).toEqual([]);
		expect(byIncorrect.items[0]?.questionType).toBe("summary");
		expect(byIncorrect.items[0]?.recentAttempts.length).toBeLessThanOrEqual(
			MAX_RECENT_ATTEMPTS,
		);

		const byRate = questionTypeStatsResponseSchema.parse(
			await (
				await app.request(
					"/api/analytics/question-types?sortBy=error_rate_desc",
					{ headers: hdr("teacher-1") },
				)
			).json(),
		);
		expect(byRate.items[0]?.questionType).toBe("tfng");
		expect(byRate.items[0]?.errorRate).toBe(80);

		// Student 00 alone exposes all 3 error patterns in insights and hides atRiskStudents
		const single = questionTypeStatsResponseSchema.parse(
			await (
				await app.request(
					"/api/analytics/question-types?studentId=st-risk-00",
					{ headers: hdr("teacher-1") },
				)
			).json(),
		);
		expect(single.atRiskStudents).toEqual([]);
		expect(single.summary.atRiskStudentCount).toBe(0);
		expect(single.insights.status).toBe("action_needed");
		expect(single.insights.recommendations).toHaveLength(3);
		expect(
			single.insights.recommendations.map((r) => [
				r.questionType,
				r.errorPattern,
				r.diagnosisLabel,
			]),
		).toEqual([
			["tfng", "skip_dominant", ERROR_PATTERN_DIAGNOSIS_LABELS.skip_dominant],
			["headings", "mixed", ERROR_PATTERN_DIAGNOSIS_LABELS.mixed],
			["info", "wrong_dominant", ERROR_PATTERN_DIAGNOSIS_LABELS.wrong_dominant],
		]);
		expect(single.insights.recommendations[0]?.actionHint).toBeTruthy();
		expect(single.insights.recommendations[1]?.actionHint).toBeTruthy();
		expect(single.insights.recommendations[2]?.actionHint).toBeTruthy();
	});
});
