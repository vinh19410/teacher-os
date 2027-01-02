import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	CLASS_ASSIGNMENT_ERROR_CODES,
	type KernelSnapshot,
	studentOverviewSchema,
	studentSessionDetailResponseSchema,
	studentTestDeliveryResponseSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { runExamReleaseCron } from "../lib/assignments/exam-release";
import { runDailyDeadlineReminderCron } from "../lib/notifications/daily-deadline-reminder";
import type { SessionUser } from "../session";
import { activateEnrollment } from "./enrollment-activation";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const LESSON_DATE = "2026-11-23";
const EXAM_DATE = "2026-11-30";
/** 19:00 giờ Việt Nam ngày thi. */
const EXAM_START = new Date("2026-11-30T12:00:00.000Z");
const KEY = "0b9f3c52-6a0e-4b57-9d0b-3f4a6c1d2e01";
const OTHER_KEY = "0b9f3c52-6a0e-4b57-9d0b-3f4a6c1d2e02";
const PARTS = ["pr-reading", "pr-listening", "pr-writing", "pr-speaking"];

function person(userId: string, role: "teacher" | "student") {
	return {
		userId,
		userName: userId,
		email: `${userId}@test.local`,
		emailVerified: true,
		role,
	} satisfies SessionUser;
}
const USERS: Record<string, ReturnType<typeof person>> = {
	"t-1": person("t-1", "teacher"),
	"t-2": person("t-2", "teacher"),
	"ct-1": person("ct-1", "teacher"),
	"ct-2": person("ct-2", "teacher"),
	"s-1": person("s-1", "student"),
	"s-2": person("s-2", "student"),
	"s-3": person("s-3", "student"),
};

async function createHarness() {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;
	const clock = { now: new Date("2026-11-20T05:00:00.000Z") };
	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USERS[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		notificationRetryDelaysMs: [0, 0],
		notificationSendIntervalMs: 0,
		now: () => clock.now,
	});

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values(
		Object.values(USERS).map((u) => ({
			id: u.userId,
			name: u.userName,
			email: u.email,
			emailVerified: true,
		})),
	);
	await db.insert(schema.membership).values([
		{ id: "m-1", orgId: "org-1", userId: "t-1", role: "teacher" },
		{ id: "m-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		{ id: "m-3", orgId: "org-1", userId: "ct-1", role: "class_teacher" },
		{ id: "m-4", orgId: "org-1", userId: "ct-2", role: "class_teacher" },
	]);
	await db.insert(schema.student).values(
		["1", "2", "3"].map((n) => ({
			id: `stu-${n}`,
			orgId: "org-1",
			name: `Student ${n}`,
			email: `s-${n}@test.local`,
		})),
	);
	await db.insert(schema.classTable).values(
		["cl-1", "cl-2"].map((id) => ({
			id,
			orgId: "org-1",
			name: `Lớp ${id}`,
			schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
			sessionsTotal: 3,
			startDate: "2026-11-16",
			status: "active",
		})),
	);
	await db.insert(schema.classTeacherAssignment).values({
		id: "cta-1",
		orgId: "org-1",
		classId: "cl-1",
		userId: "ct-1",
	});
	await db.insert(schema.syllabus).values({
		id: "sy-1",
		orgId: "org-1",
		classId: "cl-1",
		name: "IELTS",
		level: "6.5",
		type: "ielts",
		description: "",
		totalLessons: 3,
	});
	await db.insert(schema.syllabusModule).values({
		id: "mod-1",
		orgId: "org-1",
		syllabusId: "sy-1",
		title: "Module 1",
		position: 0,
	});
	await db.insert(schema.syllabusLesson).values(
		["lesson", "lesson", "midterm"].map((kind, position) => ({
			id: `sl-${position + 1}`,
			orgId: "org-1",
			moduleId: "mod-1",
			title: `Bài ${position + 1}`,
			kind,
			position,
		})),
	);
	await db.insert(schema.enrollment).values([
		...["1", "2"].map((n) => ({
			id: `enr-${n}`,
			orgId: "org-1",
			classId: "cl-1",
			studentId: `stu-${n}`,
			status: "active",
		})),
		{
			id: "enr-3",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "stu-3",
			status: "invited",
		},
		{
			id: "enr-4",
			orgId: "org-1",
			classId: "cl-2",
			studentId: "stu-1",
			status: "active",
		},
	]);
	await db.insert(schema.lesson).values(
		["2026-11-16", LESSON_DATE, EXAM_DATE].flatMap((date) =>
			["1", "2"].map((n) => ({
				id: `l-${date}-${n}`,
				orgId: "org-1",
				classId: "cl-1",
				enrollmentId: `enr-${n}`,
				date,
				day: 1,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				topic: "",
			})),
		),
	);
	const prompt = (
		id: string,
		skill: string,
		part: string,
		type: string,
		extra: Partial<typeof schema.assignmentPrompt.$inferInsert> = {},
	) => ({
		id,
		orgId: "org-1",
		task: part,
		genre: type,
		skill,
		part,
		type,
		title: `Đề ${id}`,
		prompt: "Nội dung",
		status: "ready",
		...extra,
	});
	await db.insert(schema.assignmentPrompt).values([
		prompt("pr-reading", "reading", "p1", "tfng"),
		prompt("pr-listening", "listening", "s1", "form"),
		prompt("pr-writing", "writing", "task2", "opinion"),
		prompt("pr-speaking", "speaking", "part1", "hometown"),
		prompt("pr-draft", "writing", "task1", "chart", { status: "draft" }),
		prompt("pr-no-bank", "grammar", "g1", "classify", {
			questions: JSON.stringify([
				{ stem: "w1", opts: null, answer: "A", alts: "", type: "classify" },
			]),
			optionBank: "[]",
		}),
		prompt("pr-spare", "writing", "task2", "opinion"),
		prompt("pr-private", "writing", "task2", "opinion"),
	]);
	const addTest = async (id: string, promptIds: string[], title = id) => {
		await db
			.insert(schema.assignmentTest)
			.values({ id, orgId: "org-1", title, skill: "other" });
		if (promptIds.length === 0) return;
		await db.insert(schema.assignmentTestPart).values(
			promptIds.map((promptId, position) => ({
				id: `${id}-o${position + 1}`,
				testId: id,
				promptId,
				part: `o${position + 1}`,
				position,
			})),
		);
	};
	await addTest("test-1", PARTS, "Đề tổng hợp giữa khóa");
	await addTest("test-empty", []);
	await addTest("test-one", ["pr-reading"], "Bộ một phần");
	await addTest("test-private", ["pr-private"]);
	await addTest("test-hidden-part", ["pr-reading", "pr-private"]);
	await db.insert(schema.promptOwner).values([
		{
			kind: "test",
			itemId: "test-private",
			orgId: "org-1",
			ownerUserId: "ct-2",
		},
		{
			kind: "prompt",
			itemId: "pr-private",
			orgId: "org-1",
			ownerUserId: "ct-2",
		},
	]);

	const send = (
		user: string,
		path: string,
		method = "GET",
		body?: unknown,
	): Promise<Response> =>
		Promise.resolve(
			app.request(path, {
				method,
				headers: {
					origin: user.startsWith("s-") ? STUDENT_ORIGIN : TEACHER_ORIGIN,
					"content-type": "application/json",
					"x-test-user": user,
				},
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			}),
		);
	const post = (
		overrides: Record<string, unknown> = {},
		{ user = "t-1", classId = "cl-1" } = {},
	) =>
		send(user, `/api/classes/${classId}/assignments/test`, "POST", {
			testId: "test-1",
			deliveryKey: KEY,
			due: "2026-12-05",
			studentIds: ["stu-1", "stu-2"],
			...overrides,
		});
	const rows = (key = KEY) =>
		db
			.select()
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.testDeliveryKey, key))
			.orderBy(asc(schema.classAssignment.testPosition));
	const targetsOf = async (studentId: string) =>
		(
			await db
				.select({ position: schema.classAssignment.testPosition })
				.from(schema.classAssignmentTarget)
				.innerJoin(
					schema.classAssignment,
					eq(
						schema.classAssignment.id,
						schema.classAssignmentTarget.assignmentId,
					),
				)
				.where(eq(schema.classAssignmentTarget.studentId, studentId))
				.orderBy(asc(schema.classAssignment.testPosition))
		).map((row) => row.position);

	return {
		db,
		clock,
		send,
		post,
		addTest,
		rows,
		targetsOf,
		async deliver(overrides: Record<string, unknown> = {}) {
			const res = await post(overrides);
			expect(res.status).toBe(201);
			return ((await res.json()) as { ids: string[] }).ids;
		},
		notices: () =>
			db
				.select()
				.from(schema.notificationRecord)
				.orderBy(asc(schema.notificationRecord.studentId)),
		submit: (assignmentId: string, studentId = "stu-1") =>
			db
				.update(schema.classAssignmentTarget)
				.set({ submittedAt: "2026-11-21T00:00:00.000Z" })
				.where(
					and(
						eq(schema.classAssignmentTarget.assignmentId, assignmentId),
						eq(schema.classAssignmentTarget.studentId, studentId),
					),
				),
		recall: (id: string, delivery?: string, classId = "cl-1") =>
			send(
				"t-1",
				`/api/classes/${classId}/assignments/${id}${delivery ? `?delivery=${delivery}` : ""}`,
				"DELETE",
			),
		setDue: (id: string, body: Record<string, unknown>) =>
			send("t-1", `/api/classes/cl-1/assignments/${id}`, "PATCH", body),
		addStudents: (id: string, studentIds: string[]) =>
			send("t-1", `/api/classes/cl-1/assignments/${id}/targets`, "POST", {
				studentIds,
			}),
		studentTest: (user = "s-1", key = KEY) =>
			send(user, `/api/student/test-deliveries/${key}`),
		activateThird: () => activateEnrollment(db, "org-1", "enr-3", clock.now),
	};
}

describe("giving a whole test to a class", () => {
	test("creates one assignment per part, in order, under one key with one notice per student", async () => {
		const h = await createHarness();
		const res = await h.post({ note: "Làm trong một buổi" });
		expect(res.status).toBe(201);
		const body = (await res.json()) as { ids: string[] };
		expect(body).toEqual({
			deliveryKey: KEY,
			ids: body.ids,
			count: 4,
			examLock: null,
		});

		const rows = await h.rows();
		expect(rows.map((r) => r.id)).toEqual(body.ids);
		expect(rows.map((r) => r.promptId)).toEqual(PARTS);
		expect(rows.map((r) => r.testPosition)).toEqual([0, 1, 2, 3]);
		expect(new Set(rows.map((r) => r.testTitle))).toEqual(
			new Set(["Đề tổng hợp giữa khóa"]),
		);
		expect(rows.every((r) => r.note === "Làm trong một buổi")).toBe(true);
		expect(await h.targetsOf("stu-1")).toEqual([0, 1, 2, 3]);
		expect(await h.targetsOf("stu-2")).toEqual([0, 1, 2, 3]);

		const notices = await h.notices();
		expect(notices.map((n) => n.studentId)).toEqual(["stu-1", "stu-2"]);
		expect(notices[0]).toMatchObject({
			eventType: "assignment_published",
			refType: "class_test_delivery",
			refId: KEY,
			linkPath: `/learn/tests/${KEY}`,
		});
		expect(notices[0]?.body).toContain("Đề tổng hợp giữa khóa");
		expect(notices[0]?.body).toContain("4 phần");

		const snap = (await (
			await h.send("t-1", "/api/kernel")
		).json()) as KernelSnapshot;
		expect(
			snap.classAssignments.map((a) => a.testDelivery).sort(byPosition),
		).toEqual(
			[0, 1, 2, 3].map((position) => ({
				key: KEY,
				title: "Đề tổng hợp giữa khóa",
				position,
			})),
		);
	});

	test("a test with one part is still announced by the name of the test", async () => {
		const h = await createHarness();
		await h.deliver({ testId: "test-one" });
		const [notice] = await h.notices();
		expect(notice?.body).toContain("Bộ một phần");
		expect(notice?.linkPath).toBe(`/learn/tests/${KEY}`);
	});

	test("one unusable part refuses the whole test and says which part", async () => {
		const h = await createHarness();
		await h.addTest("test-draft", ["pr-reading", "pr-draft"]);
		await h.addTest("test-bank", ["pr-no-bank", "pr-reading"]);

		const draft = await h.post({ testId: "test-draft" });
		expect(draft.status).toBe(400);
		expect(await draft.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_READY,
			parts: ["Part 2"],
		});
		const bank = await h.post({ testId: "test-bank" });
		expect(bank.status).toBe(400);
		expect(await bank.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
			parts: ["Part 1"],
		});
		expect(await h.rows()).toEqual([]);
		expect(await h.notices()).toEqual([]);
	});

	test("refuses an empty test, a malformed key and a class without room for every part", async () => {
		const h = await createHarness();
		const empty = await h.post({ testId: "test-empty" });
		expect(empty.status).toBe(400);
		expect(await empty.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.TEST_EMPTY,
		});
		expect((await h.post({ deliveryKey: "abc" })).status).toBe(400);

		const existing = Array.from({ length: 197 }, (_, i) => ({
			id: `old-${i}`,
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-spare",
			title: "Bài cũ",
			due: "2026-12-01",
		}));
		for (let i = 0; i < existing.length; i += 50) {
			await h.db
				.insert(schema.classAssignment)
				.values(existing.slice(i, i + 50));
		}
		const full = await h.post();
		expect(full.status).toBe(400);
		expect(await full.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_LIMIT_REACHED,
		});
		expect(await h.rows()).toEqual([]);
	});

	test("sending the same key again changes nothing; using it for another class is refused", async () => {
		const h = await createHarness();
		const ids = await h.deliver();
		await h.db
			.delete(schema.assignmentTest)
			.where(eq(schema.assignmentTest.id, "test-1"));
		const again = await h.post();
		expect(again.status).toBe(201);
		const [given] = await h.rows();
		expect(await again.json()).toMatchObject({
			ids,
			count: 4,
			dueAt: given?.dueAt?.toISOString(),
		});
		expect(await h.rows()).toHaveLength(4);
		expect(await h.notices()).toHaveLength(2);

		const elsewhere = await h.post(
			{ testId: "test-one", studentIds: ["stu-1"] },
			{ classId: "cl-2" },
		);
		expect(elsewhere.status).toBe(409);
		expect(await elsewhere.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.TEST_DELIVERY_CONFLICT,
		});
	});

	test("two identical requests at once create a single delivery", async () => {
		const h = await createHarness();
		const [a, b] = await Promise.all([h.post(), h.post()]);
		expect([a.status, b.status]).toEqual([201, 201]);
		const [first, second] = (await Promise.all([a.json(), b.json()])) as {
			ids: string[];
		}[];
		expect(first?.ids).toEqual(second?.ids);
		expect(await h.rows()).toHaveLength(4);
		expect(await h.notices()).toHaveLength(2);
	});

	test("editing the test afterwards does not change what was given", async () => {
		const h = await createHarness();
		await h.deliver();
		const edited = await h.send(
			"t-1",
			"/api/assignments/tests/test-1/parts",
			"PUT",
			[{ part: "o1", promptId: "pr-spare" }],
		);
		expect(edited.status).toBe(200);
		expect((await h.rows()).map((r) => r.promptId)).toEqual(PARTS);
	});

	test("a test of another center, or one a class teacher cannot read, looks missing", async () => {
		const h = await createHarness();
		const missing = await h.post({ testId: "nope" });
		expect(missing.status).toBe(404);
		const missingBody = await missing.json();
		const foreign = await h.post({ testId: "test-1" }, { user: "t-2" });
		expect(foreign.status).toBe(404);

		const hidden = await h.post({ testId: "test-private" }, { user: "ct-1" });
		expect(hidden.status).toBe(404);
		expect(await hidden.json()).toEqual(missingBody);
		// Đọc được bộ đề thì đọc được mọi đề trong đó, nên giao được cả bộ.
		const readable = await h.post(
			{ testId: "test-hidden-part", deliveryKey: crypto.randomUUID() },
			{ user: "ct-1" },
		);
		expect(readable.status).toBe(201);

		expect((await h.post({}, { user: "ct-1" })).status).toBe(201);
		const otherClass = await h.post(
			{ deliveryKey: OTHER_KEY, studentIds: ["stu-1"] },
			{ user: "ct-1", classId: "cl-2" },
		);
		expect(otherClass.status).toBe(403);
	});
});

describe("changing a test that was given", () => {
	test("a new deadline on one part moves every part and tells each student once", async () => {
		const h = await createHarness();
		const ids = await h.deliver();
		await h.submit(ids[0] ?? "", "stu-1");
		for (const id of ids) await h.submit(id, "stu-2");
		await h.db.delete(schema.notificationRecord);

		const res = await h.setDue(ids[2] ?? "", {
			due: "2026-12-10",
			dueTime: "20:00",
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			changed: true,
			notifiedStudentCount: 1,
		});
		const rows = await h.rows();
		expect(new Set(rows.map((r) => r.dueAt?.toISOString()))).toEqual(
			new Set(["2026-12-10T13:00:00.000Z"]),
		);
		const notices = await h.notices();
		expect(notices.map((n) => n.studentId)).toEqual(["stu-1"]);
		expect(notices[0]).toMatchObject({
			eventType: "assignment_deadline_updated",
			refType: "class_test_delivery",
			refId: KEY,
			linkPath: `/learn/tests/${KEY}`,
		});
		expect(notices[0]?.body).toContain("Đề tổng hợp giữa khóa");
	});

	test("parts whose deadlines drifted apart are brought back together", async () => {
		const h = await createHarness();
		const ids = await h.deliver();
		await h.db
			.update(schema.classAssignment)
			.set({ due: "2026-12-20", dueAt: new Date("2026-12-20T16:59:00.000Z") })
			.where(eq(schema.classAssignment.id, ids[3] ?? ""));
		const res = await h.setDue(ids[0] ?? "", { due: "2026-12-05" });
		expect(await res.json()).toMatchObject({ changed: true });
		expect(new Set((await h.rows()).map((r) => r.due))).toEqual(
			new Set(["2026-12-05"]),
		);
		const again = await h.setDue(ids[0] ?? "", { due: "2026-12-05" });
		expect(await again.json()).toMatchObject({ changed: false });

		// Bấm từ phần đã đúng hạn: hạn cũ báo cho học viên là của phần bị lệch.
		await h.db
			.update(schema.classAssignment)
			.set({ due: "2026-12-20", dueAt: new Date("2026-12-20T16:59:00.000Z") })
			.where(eq(schema.classAssignment.id, ids[3] ?? ""));
		const realigned = await h.setDue(ids[0] ?? "", { due: "2026-12-05" });
		expect(await realigned.json()).toMatchObject({
			changed: true,
			previousDue: "2026-12-20",
		});
	});

	test("added students receive every part with one notice, and gaps are filled", async () => {
		const h = await createHarness();
		const ids = await h.deliver({
			studentIds: ["stu-1"],
			targetScope: "selected",
		});
		await h.db
			.delete(schema.classAssignmentTarget)
			.where(eq(schema.classAssignmentTarget.assignmentId, ids[1] ?? ""));
		const res = await h.addStudents(ids[3] ?? "", ["stu-2"]);
		expect(res.status).toBe(200);
		expect(await h.targetsOf("stu-2")).toEqual([0, 1, 2, 3]);
		expect(await h.targetsOf("stu-1")).toEqual([0, 1, 2, 3]);
		expect(new Set((await h.rows()).map((r) => r.targetScope))).toEqual(
			new Set(["class"]),
		);
		const notices = await h.notices();
		expect(notices.map((n) => n.studentId)).toEqual(["stu-1", "stu-2"]);
		expect(notices[1]?.linkPath).toBe(`/learn/tests/${KEY}`);
	});

	test("a student who joins the class later receives every part", async () => {
		const h = await createHarness();
		await h.deliver();
		expect(await h.activateThird()).toEqual({ ok: true });
		expect(await h.targetsOf("stu-3")).toEqual([0, 1, 2, 3]);
	});

	test("recall needs the key, removes every part and clears the notices", async () => {
		const h = await createHarness();
		const ids = await h.deliver();
		for (const key of [undefined, OTHER_KEY]) {
			const refused = await h.recall(ids[1] ?? "", key);
			expect(refused.status).toBe(409);
			expect(await refused.json()).toMatchObject({
				code: CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_IN_TEST,
			});
		}
		expect(await h.rows()).toHaveLength(4);
		expect((await h.recall(ids[1] ?? "", KEY, "cl-2")).status).toBe(404);

		const res = await h.recall(ids[1] ?? "", KEY);
		expect(res.status).toBe(200);
		expect(await h.rows()).toEqual([]);
		expect(await h.targetsOf("stu-1")).toEqual([]);
		// Bản ghi đã gửi email được giữ trong nhật ký nhưng rời hộp thư học viên.
		expect(
			(await h.notices()).filter((n) => n.channels.includes("in_app")),
		).toEqual([]);
	});

	test("one submitted part keeps the whole test", async () => {
		const h = await createHarness();
		const ids = await h.deliver();
		await h.submit(ids[2] ?? "");
		const res = await h.recall(ids[0] ?? "", KEY);
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS,
		});
		expect(await h.rows()).toHaveLength(4);
		expect(await h.targetsOf("stu-2")).toEqual([0, 1, 2, 3]);
	});

	test("recalling a single assignment leaves tests alone", async () => {
		const h = await createHarness();
		await h.deliver();
		const single = await h.send(
			"t-1",
			"/api/classes/cl-1/assignments",
			"POST",
			{ promptId: "pr-spare", due: "2026-12-05", studentIds: ["stu-1"] },
		);
		const { id } = (await single.json()) as { id: string };
		expect((await h.recall(id)).status).toBe(200);
		expect(await h.rows()).toHaveLength(4);
	});

	test("a draft cannot be replaced by a prompt already in the same delivery", async () => {
		const h = await createHarness();
		await h.addTest("test-two", ["pr-writing", "pr-spare"]);
		await h.deliver({ testId: "test-two" });
		await h.db
			.delete(schema.assignmentTest)
			.where(eq(schema.assignmentTest.id, "test-two"));
		await h.db
			.update(schema.assignmentPrompt)
			.set({ status: "draft" })
			.where(eq(schema.assignmentPrompt.id, "pr-spare"));
		const replace = (replacementId: string) =>
			h.send("t-1", "/api/assignments/prompts/pr-spare/replace", "POST", {
				replacementId,
				confirmedInProgressCount: 0,
			});
		expect((await replace("pr-writing")).status).toBe(400);
		expect((await h.rows()).map((r) => r.promptId)).toEqual([
			"pr-writing",
			"pr-spare",
		]);
	});
});

describe("a test given for a test session", () => {
	const forExam = { sessionDate: EXAM_DATE };

	test("shows nothing until the session starts, then opens whole with one notice", async () => {
		const h = await createHarness();
		await h.deliver(forExam);
		expect(await h.notices()).toEqual([]);
		expect((await h.studentTest()).status).toBe(404);
		const overview = await h.send("s-1", "/api/student/overview");
		expect(await overview.text()).not.toContain("Đề tổng hợp");

		h.clock.now = new Date(EXAM_START.getTime() + 60_000);
		await runExamReleaseCron({ db: h.db, now: () => h.clock.now });
		expect((await h.studentTest()).status).toBe(200);
		const notices = await h.notices();
		expect(notices.map((n) => n.studentId)).toEqual(["stu-1", "stu-2"]);
		expect(notices[0]).toMatchObject({
			refType: "class_test_delivery",
			linkPath: `/learn/tests/${KEY}`,
		});
		expect(notices[0]?.body).toContain("Đề tổng hợp giữa khóa");
	});

	test("opening one part early opens the whole test, next to a single paper", async () => {
		const h = await createHarness();
		const ids = await h.deliver(forExam);
		const single = await h.send(
			"t-1",
			"/api/classes/cl-1/assignments",
			"POST",
			{
				promptId: "pr-spare",
				due: "2026-12-05",
				studentIds: ["stu-1"],
				...forExam,
			},
		);
		const { id } = (await single.json()) as { id: string };
		const res = await h.send(
			"t-1",
			"/api/classes/cl-1/assignments/release",
			"POST",
			{ assignmentIds: [ids[2], id] },
		);
		expect(res.status).toBe(200);
		const { releasedIds } = (await res.json()) as { releasedIds: string[] };
		expect([...releasedIds].sort()).toEqual([...ids, id].sort());
		const notices = await h.notices();
		expect(notices.map((n) => `${n.studentId} ${n.refType}`).sort()).toEqual([
			"stu-1 class_assignment",
			"stu-1 class_test_delivery",
			"stu-2 class_test_delivery",
		]);
	});
});

describe("what the student reads", () => {
	test("the parts come back in order with the test they belong to", async () => {
		const h = await createHarness();
		const ids = await h.deliver({ sessionDate: LESSON_DATE });
		await h.submit(ids[1] ?? "");
		const res = await h.studentTest();
		expect(res.status).toBe(200);
		const body = studentTestDeliveryResponseSchema.parse(await res.json());
		expect(body).toMatchObject({ key: KEY, title: "Đề tổng hợp giữa khóa" });
		expect(body.assignments.map((a) => a.id)).toEqual(ids);
		expect(body.assignments.map((a) => a.testDelivery?.position)).toEqual([
			0, 1, 2, 3,
		]);
		expect(body.assignments.map((a) => a.submittedAt !== null)).toEqual([
			false,
			true,
			false,
			false,
		]);

		const overview = studentOverviewSchema.parse(
			await (await h.send("s-1", "/api/student/overview")).json(),
		);
		expect(overview.assignments.every((a) => a.testDelivery?.key === KEY)).toBe(
			true,
		);
	});

	test("a part that scores itself carries its own result once handed in", async () => {
		const h = await createHarness();
		const ids = await h.deliver();
		const attempt = (
			index: number,
			over: Partial<typeof schema.quizAttempt.$inferInsert>,
		) => ({
			id: `att-${index}`,
			orgId: "org-1",
			assignmentId: ids[index] ?? "",
			studentId: "stu-1",
			questionsSnapshot: "[]",
			startedAt: new Date("2026-11-20T00:00:00Z"),
			...over,
		});
		const submitted = {
			status: "submitted" as const,
			submittedAt: new Date("2026-11-20T01:00:00Z"),
		};
		await h.db.insert(schema.quizAttempt).values([
			attempt(0, { ...submitted, correctCount: 8, totalQuestions: 10 }),
			// Đang làm dở: chưa được lộ kết quả.
			attempt(1, { status: "in_progress", correctCount: 3, totalQuestions: 5 }),
			attempt(2, { ...submitted, correctCount: 0, totalQuestions: 0 }),
		]);
		const body = studentTestDeliveryResponseSchema.parse(
			await (await h.studentTest()).json(),
		);
		expect(body.assignments.map((a) => a.objectiveScore ?? null)).toEqual([
			{ correctCount: 8, totalQuestions: 10 },
			null,
			null,
			null,
		]);
	});

	test("only a student who still studies in the class and received the test can open it", async () => {
		const h = await createHarness();
		await h.deliver({ studentIds: ["stu-1"], targetScope: "selected" });
		expect((await h.studentTest("s-1")).status).toBe(200);
		expect((await h.studentTest("s-2")).status).toBe(404);
		expect((await h.studentTest("s-1", OTHER_KEY)).status).toBe(404);
		expect(
			(await h.send("t-1", `/api/student/test-deliveries/${KEY}`)).status,
		).toBeGreaterThanOrEqual(401);
		await h.db
			.update(schema.enrollment)
			.set({ status: "left" })
			.where(eq(schema.enrollment.id, "enr-1"));
		expect((await h.studentTest("s-1")).status).toBe(404);
	});

	test("a session counts the test once", async () => {
		const h = await createHarness();
		await h.deliver({ sessionDate: LESSON_DATE });
		const detail = studentSessionDetailResponseSchema.parse(
			await (
				await h.send("s-1", `/api/student/classes/cl-1/sessions/${LESSON_DATE}`)
			).json(),
		);
		expect(detail.assignments).toHaveLength(4);
		expect(detail.session.assignmentCount).toBe(1);
		const cls = (await (
			await h.send("s-1", "/api/student/classes/cl-1")
		).json()) as { lessons: { date: string; assignmentCount?: number }[] };
		expect(
			cls.lessons.find((l) => l.date === LESSON_DATE)?.assignmentCount,
		).toBe(1);
	});

	test("the morning reminder lists the test once and links to it", async () => {
		const h = await createHarness();
		await h.deliver({ studentIds: ["stu-1"], targetScope: "selected" });
		await h.db.delete(schema.notificationRecord);
		await runDailyDeadlineReminderCron({
			db: h.db,
			studentOrigin: "https://lms.test/student",
			now: () => new Date("2026-12-04T23:00:00.000Z"),
		});
		const [reminder] = await h.notices();
		expect(reminder?.body).toContain("1 bài tập");
		for (const text of [reminder?.htmlBody, reminder?.textBody]) {
			expect(text).toContain("Đề tổng hợp giữa khóa");
			expect(text).toContain(`https://lms.test/student/learn/tests/${KEY}`);
			expect(text).not.toContain("/learn/quizzes/");
		}
	});
});

function byPosition(
	a: { position: number } | undefined,
	b: { position: number } | undefined,
): number {
	return (a?.position ?? 0) - (b?.position ?? 0);
}
