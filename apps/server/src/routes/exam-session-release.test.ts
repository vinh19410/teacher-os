import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	CLASS_ASSIGNMENT_ERROR_CODES,
	type KernelSnapshot,
	studentSessionDetailResponseSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import {
	createClassAssignment,
	listClassAssignments,
	listClassSessionsForAssignment,
} from "../lib/assignments/class-assignment-service";
import {
	EXAM_LOCKED_UNTIL,
	openDueExamAssignments,
	runExamReleaseCron,
} from "../lib/assignments/exam-release";
import type { SessionUser } from "../session";
import { backfillClassAssignmentTargetsForStudent } from "./enrollment-activation";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
const script = (name: string) =>
	fileURLToPath(
		new URL(`../../../../packages/db/scripts/${name}.sql`, import.meta.url)
			.href,
	);

const EXAM_DATE = "2026-11-30";
const LESSON_DATE = "2026-11-23";
/** 19:00 giờ Việt Nam ngày thi. */
const EXAM_START = new Date("2026-11-30T12:00:00.000Z");
const BEFORE_EXAM_DAY = new Date("2026-11-20T05:00:00.000Z");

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
	"ta-1": person("ta-1", "teacher"),
	"s-1": person("s-1", "student"),
	"s-2": person("s-2", "student"),
};

function minutesAfterStart(minutes: number): Date {
	return new Date(EXAM_START.getTime() + minutes * 60_000);
}

async function createHarness() {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;
	const clock = { now: BEFORE_EXAM_DAY };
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
		{ id: "m-ta", orgId: "org-1", userId: "ta-1", role: "ta" },
	]);
	await db.insert(schema.student).values(
		["1", "2"].map((n) => ({
			id: `stu-${n}`,
			orgId: "org-1",
			name: `Student ${n}`,
			email: `s-${n}@test.local`,
		})),
	);
	await db.insert(schema.classTable).values([
		{
			id: "cl-1",
			orgId: "org-1",
			name: "IELTS K12",
			schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
			sessionsTotal: 4,
			startDate: "2026-11-16",
			status: "active",
		},
		{
			id: "cl-other",
			orgId: "org-1",
			name: "IELTS K13",
			schedule: "T2 19:00",
			sessionsTotal: 4,
			startDate: "2026-11-16",
			status: "active",
		},
	]);
	await db.insert(schema.syllabus).values({
		id: "sy-1",
		orgId: "org-1",
		classId: "cl-1",
		name: "IELTS",
		level: "6.5",
		type: "ielts",
		description: "",
		totalLessons: 4,
	});
	await db.insert(schema.syllabusModule).values({
		id: "mod-1",
		orgId: "org-1",
		syllabusId: "sy-1",
		title: "Module 1",
		position: 0,
	});
	await db.insert(schema.syllabusLesson).values(
		["lesson", "lesson", "midterm", "lesson"].map((kind, position) => ({
			id: `sl-${position + 1}`,
			orgId: "org-1",
			moduleId: "mod-1",
			title: `Bài ${position + 1}`,
			kind,
			position,
		})),
	);
	await db.insert(schema.enrollment).values(
		["1", "2"].map((n) => ({
			id: `enr-${n}`,
			orgId: "org-1",
			classId: "cl-1",
			studentId: `stu-${n}`,
			status: "active",
		})),
	);
	await db.insert(schema.lesson).values(
		["2026-11-16", LESSON_DATE, EXAM_DATE, "2026-12-07"].flatMap((date) =>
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
	await db.insert(schema.assignmentPrompt).values(
		["1", "2"].map((n) => ({
			id: `prompt-${n}`,
			orgId: "org-1",
			title: `Đề thi bí mật ${n}`,
			skill: "writing",
			task: "task2",
			genre: "opinion",
			band: "6.5",
			status: "ready",
			source: "Nội bộ",
			prompt: "Some people believe education should be free.",
		})),
	);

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

	return {
		db,
		clock,
		send,
		async assign(overrides: Record<string, unknown> = {}): Promise<string> {
			const res = await send("t-1", "/api/classes/cl-1/assignments", "POST", {
				promptId: "prompt-1",
				due: "2026-12-01",
				studentIds: ["stu-1", "stu-2"],
				sessionDate: EXAM_DATE,
				...overrides,
			});
			expect(res.status).toBe(201);
			return ((await res.json()) as { id: string }).id;
		},
		release: (assignmentIds: string[], user = "t-1", classId = "cl-1") =>
			send(user, `/api/classes/${classId}/assignments/release`, "POST", {
				assignmentIds,
			}),
		cron: () => runExamReleaseCron({ db, now: () => clock.now }),
		async studentSees(user = "s-1", date = EXAM_DATE): Promise<string[]> {
			const res = await send(
				user,
				`/api/student/classes/cl-1/sessions/${date}`,
			);
			expect(res.status).toBe(200);
			const detail = studentSessionDetailResponseSchema.parse(await res.json());
			return detail.assignments.map((a) => a.id);
		},
		quizStatus: async (id: string) =>
			(await send("s-1", `/api/student/assignments/${id}/quiz`)).status,
		notices: () =>
			db
				.select({
					studentId: schema.notificationRecord.studentId,
					body: schema.notificationRecord.body,
				})
				.from(schema.notificationRecord),
		async row(id: string) {
			const [row] = await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.id, id));
			if (!row) throw new Error("assignment missing");
			return row;
		},
		async lockShownToTeacher(id: string) {
			const snap = (await (
				await send("t-1", "/api/kernel")
			).json()) as KernelSnapshot;
			return snap.classAssignments.find((a) => a.id === id)?.examLock ?? null;
		},
		setExamRows: (values: Partial<typeof schema.lesson.$inferInsert>) =>
			db
				.update(schema.lesson)
				.set(values)
				.where(eq(schema.lesson.date, EXAM_DATE)),
	};
}

describe("assignments given for a test session", () => {
	test("stay hidden and silent until the session starts, then open once for everyone", async () => {
		const h = await createHarness();
		const id = await h.assign();

		expect(await h.lockShownToTeacher(id)).toEqual({
			opensAt: EXAM_START.toISOString(),
		});
		expect(await h.notices()).toEqual([]);

		h.clock.now = minutesAfterStart(-1);
		await h.cron();
		expect(await h.studentSees()).toEqual([]);
		expect(await h.quizStatus(id)).toBe(404);
		const overview = await h.send("s-1", "/api/student/overview");
		expect(await overview.text()).not.toContain("Đề thi bí mật");
		expect(await h.notices()).toEqual([]);

		h.clock.now = EXAM_START;
		expect(await h.quizStatus(id)).toBe(200);
		expect(await h.studentSees()).toEqual([id]);
		expect(await h.studentSees("s-2")).toEqual([id]);
		expect(await h.lockShownToTeacher(id)).toBeNull();
		h.clock.now = minutesAfterStart(10);
		await h.cron();
		await h.cron();
		const notices = await h.notices();
		expect(notices.map((n) => n.studentId).sort()).toEqual(["stu-1", "stu-2"]);
	});

	test("the cron alone opens them and groups several papers into one notice", async () => {
		const h = await createHarness();
		const res = await h.send(
			"t-1",
			"/api/classes/cl-1/assignments/bulk",
			"POST",
			{
				promptIds: ["prompt-1", "prompt-2"],
				due: "2026-12-01",
				studentIds: ["stu-1", "stu-2"],
				sessionDate: EXAM_DATE,
			},
		);
		expect(res.status).toBe(201);
		expect(await h.notices()).toEqual([]);

		h.clock.now = minutesAfterStart(2);
		await h.cron();
		expect(await h.studentSees()).toHaveLength(2);
		const notices = await h.notices();
		expect(notices).toHaveLength(2);
		expect(notices[0]?.body).toContain("Đề thi bí mật 1");
		expect(notices[0]?.body).toContain("Đề thi bí mật 2");
	});

	test("each student is only told about the papers given to them", async () => {
		const h = await createHarness();
		await h.assign();
		await h.assign({ promptId: "prompt-2", studentIds: ["stu-1"] });
		h.clock.now = EXAM_START;
		await h.cron();
		const second = (await h.notices()).filter((n) => n.studentId === "stu-2");
		expect(second).toHaveLength(1);
		expect(second[0]?.body).not.toContain("Đề thi bí mật 2");
	});

	test("the teacher can open them early for the whole class, once", async () => {
		const h = await createHarness();
		const id = await h.assign();
		const opened = await h.release([id]);
		expect(opened.status).toBe(200);
		expect(await opened.json()).toEqual({
			releasedIds: [id],
			notifiedStudentCount: 2,
		});
		expect(await h.studentSees("s-1")).toEqual([id]);
		expect(await h.studentSees("s-2")).toEqual([id]);

		const again = await h.release([id]);
		expect(await again.json()).toEqual({
			releasedIds: [],
			notifiedStudentCount: 0,
		});
		h.clock.now = minutesAfterStart(5);
		await h.cron();
		expect(await h.studentSees()).toEqual([id]);
		expect(await h.notices()).toHaveLength(2);
	});

	test("only a teacher of the class can open them, and only its own assignments", async () => {
		const h = await createHarness();
		const id = await h.assign();
		const mixed = await h.release([id, "missing"]);
		expect(mixed.status).toBe(404);
		expect((await h.release([id], "t-2")).status).toBe(404);
		expect((await h.release([id], "ta-1")).status).toBe(403);
		expect((await h.release([id], "t-1", "cl-other")).status).toBe(404);
		expect(await h.lockShownToTeacher(id)).not.toBeNull();
	});

	test("follow the session when its hour changes, even minutes before the old start", async () => {
		const h = await createHarness();
		const id = await h.assign();
		h.clock.now = minutesAfterStart(-5);
		await h.cron();
		await h.setExamRows({ time: "20:00" });
		h.clock.now = minutesAfterStart(1);
		await h.cron();
		expect(await h.studentSees()).toEqual([]);
		h.clock.now = minutesAfterStart(60);
		expect(await h.studentSees()).toEqual([id]);
	});

	test.each([
		["cancelled", { status: "cancelled" }],
		[
			"postponed for an absence",
			{ status: "absent", attendance: "excused_shift" },
		],
	])(
		"do not open by themselves when the session is %s",
		async (_label, values) => {
			const h = await createHarness();
			const id = await h.assign();
			await h.setExamRows(values);
			h.clock.now = minutesAfterStart(30);
			await h.cron();
			expect(await h.quizStatus(id)).toBe(404);
			expect(await h.lockShownToTeacher(id)).toEqual({ opensAt: null });
			expect((await h.release([id])).status).toBe(200);
			expect(await h.quizStatus(id)).toBe(200);
		},
	);

	test("one student postponing does not change when the rest of the class starts", async () => {
		const h = await createHarness();
		const id = await h.assign();
		await h.db
			.update(schema.lesson)
			.set({ status: "absent", attendance: "excused_shift", time: "18:00" })
			.where(eq(schema.lesson.id, `l-${EXAM_DATE}-2`));
		expect(await h.lockShownToTeacher(id)).toEqual({
			opensAt: EXAM_START.toISOString(),
		});
	});

	test("an unexcused absence does not hold the paper back", async () => {
		const h = await createHarness();
		const id = await h.assign();
		await h.setExamRows({ status: "absent", attendance: null });
		h.clock.now = EXAM_START;
		expect(await h.quizStatus(id)).toBe(200);
	});

	test("do not open a session early when a holiday pushes the test to a later date", async () => {
		const h = await createHarness();
		const id = await h.assign();
		await h.db
			.update(schema.lesson)
			.set({ status: "holiday" })
			.where(eq(schema.lesson.date, LESSON_DATE));
		h.clock.now = minutesAfterStart(30);
		await h.cron();
		expect(await h.quizStatus(id)).toBe(404);
		expect(await h.lockShownToTeacher(id)).toEqual({ opensAt: null });
	});

	test("do not open while the class is paused, nor long after the session passed", async () => {
		const h = await createHarness();
		const id = await h.assign();
		const setStatus = (status: string) =>
			h.db
				.update(schema.classTable)
				.set({ status })
				.where(eq(schema.classTable.id, "cl-1"));
		await setStatus("paused");
		h.clock.now = minutesAfterStart(5);
		await h.cron();
		expect(await h.quizStatus(id)).toBe(404);
		await setStatus("active");
		h.clock.now = minutesAfterStart(25 * 60);
		await h.cron();
		expect(await h.quizStatus(id)).toBe(404);
		expect(await h.lockShownToTeacher(id)).toEqual({ opensAt: null });
	});

	test("the cron waits for maintenance to end before opening and telling students", async () => {
		const h = await createHarness();
		await h.assign();
		await h.db
			.insert(schema.maintenanceSetting)
			.values({ id: "global", enabled: true })
			.onConflictDoUpdate({
				target: schema.maintenanceSetting.id,
				set: { enabled: true },
			});
		h.clock.now = minutesAfterStart(5);
		await h.cron();
		expect(await h.notices()).toEqual([]);
		await h.db.update(schema.maintenanceSetting).set({ enabled: false });
		await h.cron();
		expect(await h.notices()).toHaveLength(2);
	});

	test("the deadline must be after the opening time and is moved only if already over when opening", async () => {
		const h = await createHarness();
		const early = await h.send("t-1", "/api/classes/cl-1/assignments", "POST", {
			promptId: "prompt-1",
			due: EXAM_DATE,
			dueTime: "19:00",
			studentIds: ["stu-1"],
			sessionDate: EXAM_DATE,
		});
		expect(early.status).toBe(400);
		expect(await early.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.DUE_BEFORE_RELEASE,
		});

		const id = await h.assign({ due: EXAM_DATE, dueTime: "20:30" });
		const patch = (body: unknown) =>
			h.send("t-1", `/api/classes/cl-1/assignments/${id}`, "PATCH", body);
		expect((await patch({ due: "2026-11-25" })).status).toBe(400);
		expect((await patch({ due: EXAM_DATE, dueTime: "20:00" })).status).toBe(
			200,
		);
		expect(await h.notices()).toEqual([]);

		await h.setExamRows({ time: "21:00" });
		h.clock.now = minutesAfterStart(120);
		await h.cron();
		const row = await h.row(id);
		expect(row.due).toBe(EXAM_DATE);
		expect(row.dueAt?.toISOString()).toBe("2026-11-30T16:59:00.000Z");
	});

	test("a paper opened late gets a deadline that is still ahead", async () => {
		const h = await createHarness();
		const id = await h.assign({ due: EXAM_DATE, dueTime: "21:00" });
		h.clock.now = minutesAfterStart(6 * 60);
		await h.cron();
		const row = await h.row(id);
		expect(row.availableAt).toEqual(EXAM_START);
		expect(row.due).toBe("2026-12-01");
		expect(row.dueAt?.toISOString()).toBe("2026-12-01T16:59:00.000Z");
	});

	test("a student page loaded during maintenance opens nothing", async () => {
		const h = await createHarness();
		const id = await h.assign();
		h.clock.now = minutesAfterStart(5);
		const open = (enabled: boolean) =>
			h.db
				.insert(schema.maintenanceSetting)
				.values({ id: "global", enabled })
				.onConflictDoUpdate({
					target: schema.maintenanceSetting.id,
					set: { enabled },
				})
				.then(() =>
					openDueExamAssignments(
						h.db,
						{ orgId: "org-1", studentId: "stu-1" },
						h.clock.now,
						() => ({ db: h.db }),
					),
				);
		expect(await open(true)).toBe(0);
		expect((await h.row(id)).availableAt).toEqual(EXAM_LOCKED_UNTIL);
		expect(await open(false)).toBe(1);
	});

	test("old lesson rows of a student who left do not decide the opening time", async () => {
		const h = await createHarness();
		const id = await h.assign({ studentIds: ["stu-2"] });
		await h.db
			.update(schema.lesson)
			.set({ time: "08:00" })
			.where(eq(schema.lesson.id, `l-${EXAM_DATE}-1`));
		await h.db
			.update(schema.enrollment)
			.set({ status: "removed" })
			.where(eq(schema.enrollment.studentId, "stu-1"));
		expect(await h.lockShownToTeacher(id)).toEqual({
			opensAt: EXAM_START.toISOString(),
		});
	});

	test("a manual session without lesson rows counts toward which session is the test", async () => {
		const h = await createHarness();
		await h.db.insert(schema.classSession).values({
			id: "cs-early",
			orgId: "org-1",
			classId: "cl-1",
			date: "2026-11-10",
			time: "19:00",
			dur: 90,
		});
		const sessions = await listClassSessionsForAssignment(
			h.db,
			"org-1",
			"cl-1",
			{ now: h.clock.now, onlyAssignable: false },
		);
		if (!sessions.ok) throw new Error("sessions unavailable");
		const exams = sessions.data.sessions.filter((s) => s.isExam);
		expect(exams.map((s) => s.date)).toEqual([LESSON_DATE]);

		const atTest = await h.assign({ sessionDate: LESSON_DATE });
		const atLesson = await h.assign({ promptId: "prompt-2" });
		expect((await h.row(atTest)).availableAt).toEqual(EXAM_LOCKED_UNTIL);
		expect((await h.row(atLesson)).availableAt).toBeNull();
	});

	test("the cron spaces out the emails it sends", async () => {
		const h = await createHarness();
		await h.assign();
		h.clock.now = minutesAfterStart(1);
		const sentAt: number[] = [];
		const send = vi.fn(async () => {
			sentAt.push(performance.now());
			return { id: "mail" };
		});
		await runExamReleaseCron({
			db: h.db,
			now: () => h.clock.now,
			getMailer: () => ({ send }) as never,
		});
		expect(sentAt).toHaveLength(2);
		expect((sentAt[1] ?? 0) - (sentAt[0] ?? 0)).toBeGreaterThan(400);
	});

	test("a paper given to a test without a usable start time waits for the teacher", async () => {
		const h = await createHarness();
		await h.db
			.update(schema.lesson)
			.set({ status: "absent", attendance: "excused_shift" })
			.where(eq(schema.lesson.id, `l-${EXAM_DATE}-2`));
		await h.send(
			"t-1",
			`/api/classes/cl-1/sessions/${EXAM_DATE}/cancel`,
			"POST",
			{},
		);
		const cancelNotices = await h.notices();
		const id = await h.assign();
		expect((await h.row(id)).availableAt).toEqual(EXAM_LOCKED_UNTIL);
		expect(await h.lockShownToTeacher(id)).toEqual({ opensAt: null });
		expect(await h.notices()).toEqual(cancelNotices);
		expect(await h.quizStatus(id)).toBe(404);
	});

	test("a held paper cannot be reached through self-practice", async () => {
		const h = await createHarness();
		await h.db
			.update(schema.assignmentPrompt)
			.set({ skill: "reading", part: "passage1" })
			.where(eq(schema.assignmentPrompt.id, "prompt-1"));
		await h.db.insert(schema.assignmentTest).values({
			id: "test-1",
			orgId: "org-1",
			title: "Reading Test",
			skill: "reading",
			status: "ready",
		});
		await h.db.insert(schema.assignmentTestPart).values({
			id: "part-1",
			testId: "test-1",
			promptId: "prompt-1",
			part: "passage1",
			position: 0,
		});
		const practice = async (user: string) => {
			const list = await h.send(user, "/api/student/practice?skill=reading");
			const quiz = await h.send(user, "/api/student/practice/test-1/quiz");
			const start = await h.send(
				user,
				"/api/student/practice/test-1/attempts",
				"POST",
				{},
			);
			return {
				listed: (await list.text()).includes("Reading Test"),
				quiz: quiz.status,
				start: start.status,
			};
		};
		const id = await h.assign({ studentIds: ["stu-1"] });
		expect(await practice("s-1")).toEqual({
			listed: false,
			quiz: 404,
			start: 404,
		});
		expect(await practice("s-2")).toMatchObject({ listed: true, quiz: 200 });
		expect((await h.release([id])).status).toBe(200);
		expect(await practice("s-1")).toMatchObject({ listed: true, quiz: 200 });
	});

	test("the response says whether the paper is held", async () => {
		const h = await createHarness();
		const body = (sessionDate: string) => ({
			due: "2026-12-01",
			studentIds: ["stu-1", "stu-2"],
			sessionDate,
		});
		const give = async (path: string, payload: Record<string, unknown>) =>
			(await (
				await h.send("t-1", `/api/classes/cl-1/${path}`, "POST", payload)
			).json()) as { examLock?: unknown };
		const held = { opensAt: EXAM_START.toISOString() };
		expect(
			(await give("assignments", { promptId: "prompt-1", ...body(EXAM_DATE) }))
				.examLock,
		).toEqual(held);
		expect(
			(
				await give("assignments", {
					promptId: "prompt-1",
					...body(LESSON_DATE),
				})
			).examLock,
		).toBeNull();
		expect(
			(
				await give("assignments/bulk", {
					promptIds: ["prompt-1", "prompt-2"],
					...body(EXAM_DATE),
				})
			).examLock,
		).toEqual(held);
	});

	describe("when a student joins after the class schedule changed", () => {
		type Harness = Awaited<ReturnType<typeof createHarness>>;

		async function invite(h: Harness, studentId: string, enrollmentId: string) {
			await h.db.insert(schema.enrollment).values({
				id: enrollmentId,
				orgId: "org-1",
				classId: "cl-1",
				studentId,
				status: "invited",
			});
			const joined = await h.send(
				"t-1",
				`/api/enrollments/${enrollmentId}/accept`,
				"POST",
				{},
			);
			expect(joined.status).toBe(200);
			return scheduleOf(h, enrollmentId);
		}

		async function join(h: Harness, name = "new") {
			await h.db.insert(schema.student).values({
				id: `stu-${name}`,
				orgId: "org-1",
				name: `Student ${name}`,
				email: `s-${name}@test.local`,
			});
			return invite(h, `stu-${name}`, `enr-${name}`);
		}

		async function move(h: Harness, from: string, moveDate: string) {
			const moved = await h.send(
				"t-1",
				`/api/classes/cl-1/sessions/${from}/edit`,
				"POST",
				{ moveDate },
			);
			expect(moved.status).toBe(200);
		}

		/** Cả lớp nghỉ lễ ngày `date`, học bù ngày `makeupDate`. */
		async function pushByHoliday(h: Harness, date: string, makeupDate: string) {
			await h.db.insert(schema.organizationHoliday).values({
				id: "hol-1",
				orgId: "org-1",
				name: "Nghỉ",
				fromDate: date,
				toDate: date,
				scope: "org",
				mode: "shift",
				createdByUserId: "t-1",
			});
			await h.db.insert(schema.holidaySessionShift).values({
				id: "hs-1",
				orgId: "org-1",
				classId: "cl-1",
				holidayId: "hol-1",
				originalDate: date,
				makeupDate,
			});
			await h.db
				.update(schema.lesson)
				.set({ status: "holiday" })
				.where(eq(schema.lesson.date, date));
			await h.db.insert(schema.lesson).values(
				["1", "2"].map((n) => ({
					id: `l-makeup-${makeupDate}-${n}`,
					orgId: "org-1",
					classId: "cl-1",
					enrollmentId: `enr-${n}`,
					date: makeupDate,
					day: 1,
					time: "19:00",
					dur: 90,
					status: "upcoming",
					topic: "",
				})),
			);
		}

		async function attend(h: Harness, enrollmentId: string, dates: string[]) {
			await h.db
				.update(schema.lesson)
				.set({ status: "completed", attendance: "present" })
				.where(
					and(
						eq(schema.lesson.enrollmentId, enrollmentId),
						inArray(schema.lesson.date, dates),
					),
				);
		}

		async function leave(h: Harness, enrollmentId: string) {
			const left = await h.send(
				"t-1",
				`/api/enrollments/${enrollmentId}`,
				"DELETE",
			);
			expect(left.status).toBe(200);
		}

		async function scheduleOf(h: Harness, enrollmentId: string) {
			const rows = await h.db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.enrollmentId, enrollmentId));
			return rows.map((r) => `${r.date} ${r.time} ${r.status}`).sort();
		}

		test("a cancelled test stays held, even if one student had postponed it", async () => {
			const h = await createHarness();
			const id = await h.assign();
			await h.db
				.update(schema.lesson)
				.set({ status: "absent", attendance: "excused_shift" })
				.where(eq(schema.lesson.id, `l-${EXAM_DATE}-2`));
			const cancel = await h.send(
				"t-1",
				`/api/classes/cl-1/sessions/${EXAM_DATE}/cancel`,
				"POST",
				{},
			);
			expect(cancel.status).toBe(200);
			expect(await join(h)).toEqual([
				"2026-11-16 19:00 upcoming",
				`${LESSON_DATE} 19:00 upcoming`,
				`${EXAM_DATE} 19:00 cancelled`,
				"2026-12-07 19:00 upcoming",
			]);
			h.clock.now = minutesAfterStart(5);
			await h.cron();
			expect((await h.row(id)).availableAt).toEqual(EXAM_LOCKED_UNTIL);
		});

		test("they get the new date of a moved session, and the next test paper is still held", async () => {
			const h = await createHarness();
			await move(h, LESSON_DATE, "2026-11-25");
			const schedule = [
				"2026-11-16 19:00 upcoming",
				"2026-11-25 19:00 upcoming",
				`${EXAM_DATE} 19:00 upcoming`,
				"2026-12-07 19:00 upcoming",
			];
			expect(await join(h)).toEqual(schedule);
			expect(await join(h, "later")).toEqual(schedule);
			const [moved] = await h.db
				.select({ day: schema.lesson.day })
				.from(schema.lesson)
				.where(
					and(
						eq(schema.lesson.enrollmentId, "enr-new"),
						eq(schema.lesson.date, "2026-11-25"),
					),
				);
			expect(moved?.day).toBe(3);
			expect((await h.row(await h.assign())).availableAt).toEqual(
				EXAM_LOCKED_UNTIL,
			);
		});

		test("a session moved past others, and another moved into its old date, keep their places", async () => {
			const h = await createHarness();
			await move(h, LESSON_DATE, "2026-12-09");
			await move(h, "2026-12-07", LESSON_DATE);
			expect(await join(h)).toEqual(await scheduleOf(h, "enr-1"));
		});

		test("a session moved and then pushed by a holiday is not given back on its old date", async () => {
			const h = await createHarness();
			await move(h, LESSON_DATE, "2026-11-25");
			await pushByHoliday(h, "2026-11-25", "2026-12-14");
			const schedule = await scheduleOf(h, "enr-1");
			expect(schedule).toContain("2026-11-25 19:00 holiday");
			expect(await join(h)).toEqual(schedule);
		});

		test("one student's own make-up session is not a date of the class", async () => {
			const h = await createHarness();
			await h.db
				.update(schema.lesson)
				.set({ status: "absent", attendance: "excused_shift" })
				.where(eq(schema.lesson.id, "l-2026-11-16-1"));
			await h.db.insert(schema.lesson).values({
				id: "l-makeup",
				orgId: "org-1",
				classId: "cl-1",
				enrollmentId: "enr-1",
				date: "2026-12-14",
				day: 1,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				topic: "",
			});
			await h.db.insert(schema.attendanceAbsenceShift).values({
				id: "shift-1",
				orgId: "org-1",
				classId: "cl-1",
				enrollmentId: "enr-1",
				sourceLessonId: "l-2026-11-16-1",
				makeupLessonId: "l-makeup",
				originalDate: "2026-11-16",
				makeupDate: "2026-12-14",
			});
			await move(h, LESSON_DATE, "2026-11-25");
			expect(await join(h)).toEqual([
				"2026-11-16 19:00 upcoming",
				"2026-11-25 19:00 upcoming",
				`${EXAM_DATE} 19:00 upcoming`,
				"2026-12-07 19:00 upcoming",
			]);
		});

		test("a student coming back keeps what they attended and gets the moved date once", async () => {
			const h = await createHarness();
			await move(h, LESSON_DATE, "2026-11-25");
			await attend(h, "enr-2", ["2026-11-16", "2026-11-25"]);
			await leave(h, "enr-2");
			expect(await invite(h, "stu-2", "enr-back")).toEqual([
				`${EXAM_DATE} 19:00 upcoming`,
				"2026-12-07 19:00 upcoming",
			]);
		});

		test("a session moved while the student is joining is not missed", async () => {
			const h = await createHarness();
			const batch = h.db.batch.bind(h.db);
			vi.spyOn(h.db, "batch").mockImplementationOnce((async (statements) => {
				await move(h, LESSON_DATE, "2026-11-25");
				return batch(statements);
			}) as typeof batch);
			expect(await join(h)).toEqual(await scheduleOf(h, "enr-1"));
		});

		test("the moved date is known even when only students who left had it", async () => {
			const h = await createHarness();
			await leave(h, "enr-2");
			await move(h, LESSON_DATE, "2026-11-25");
			await attend(h, "enr-1", ["2026-11-16", "2026-11-25"]);
			await leave(h, "enr-1");
			expect(await join(h)).toContain("2026-11-25 19:00 upcoming");
			const id = await h.assign({ studentIds: ["stu-new"] });
			expect((await h.row(id)).availableAt).toEqual(EXAM_LOCKED_UNTIL);
		});

		test("a student who left before the move does not keep the old date alive", async () => {
			const h = await createHarness();
			await attend(h, "enr-2", [LESSON_DATE]);
			await leave(h, "enr-2");
			await move(h, LESSON_DATE, "2026-11-25");
			expect(await join(h)).toEqual(await scheduleOf(h, "enr-1"));
		});

		test("a holiday make-up landing on a scheduled date is given once", async () => {
			const h = await createHarness();
			await move(h, "2026-12-07", "2026-12-05");
			await pushByHoliday(h, EXAM_DATE, "2026-12-07");
			expect(await join(h)).toEqual(await scheduleOf(h, "enr-1"));
		});

		test("a holiday whose make-up was trimmed away is not a date of the class", async () => {
			const h = await createHarness();
			await pushByHoliday(h, LESSON_DATE, "2026-12-14");
			await h.db.delete(schema.holidaySessionShift);
			await h.db
				.delete(schema.lesson)
				.where(eq(schema.lesson.date, "2026-12-14"));
			await h.db
				.update(schema.classTable)
				.set({ sessionsTotal: 3 })
				.where(eq(schema.classTable.id, "cl-1"));
			expect(await join(h)).toEqual([
				"2026-11-16 19:00 upcoming",
				`${EXAM_DATE} 19:00 upcoming`,
				"2026-12-07 19:00 upcoming",
			]);
		});

		describe("classes affected before this was fixed", () => {
			const extraDates = async (h: Harness) =>
				(
					await h.db.all<{ class_id: string; date: string }>(
						sql.raw(
							readFileSync(script("find-classes-with-extra-dates"), "utf8"),
						),
					)
				).map((row) => `${row.class_id} ${row.date}`);

			async function affectedClass() {
				const h = await createHarness();
				await join(h);
				await move(h, LESSON_DATE, "2026-11-25");
				expect(await extraDates(h)).toEqual([]);
				await h.db
					.update(schema.lesson)
					.set({ date: LESSON_DATE, day: 1 })
					.where(
						and(
							eq(schema.lesson.enrollmentId, "enr-new"),
							eq(schema.lesson.date, "2026-11-25"),
						),
					);
				return h;
			}
			const repair = (
				h: Harness,
				newDate: string,
				students = 1,
				oldDate = LESSON_DATE,
			) =>
				h.db.run(
					sql.raw(
						readFileSync(script("move-extra-class-date"), "utf8")
							.replace("CLASS_ID", "cl-1")
							.replace("OLD_DATE", oldDate)
							.replace("NEW_DATE", newDate)
							.replace("'STUDENTS'", `'${students}'`),
					),
				);
			const both = [`cl-1 ${LESSON_DATE}`, "cl-1 2026-11-25"];

			test("are listed, and moving the leftover session keeps its attendance", async () => {
				const h = await affectedClass();
				await attend(h, "enr-new", [LESSON_DATE]);
				expect(await extraDates(h)).toEqual(both);
				await repair(h, "2026-11-25");
				expect(await extraDates(h)).toEqual([]);
				const [row] = await h.db
					.select()
					.from(schema.lesson)
					.where(
						and(
							eq(schema.lesson.enrollmentId, "enr-new"),
							eq(schema.lesson.date, "2026-11-25"),
						),
					);
				expect(row).toMatchObject({ day: 3, attendance: "present" });
				expect((await h.row(await h.assign())).availableAt).toEqual(
					EXAM_LOCKED_UNTIL,
				);
			});

			test("get the hour the class uses on the new date", async () => {
				const h = await affectedClass();
				await h.db
					.update(schema.lesson)
					.set({ time: "20:30", dur: 120 })
					.where(eq(schema.lesson.date, "2026-11-25"));
				await repair(h, "2026-11-25");
				const rows = await h.db
					.select({ time: schema.lesson.time, dur: schema.lesson.dur })
					.from(schema.lesson)
					.where(eq(schema.lesson.date, "2026-11-25"));
				expect(rows.length).toBeGreaterThan(1);
				for (const row of rows)
					expect(row).toEqual({ time: "20:30", dur: 120 });
			});

			test("stay listed when the affected student is only removed and invited again", async () => {
				const h = await affectedClass();
				await attend(h, "enr-new", [LESSON_DATE]);
				await leave(h, "enr-new");
				await invite(h, "stu-new", "enr-again");
				expect(await extraDates(h)).toContain(`cl-1 ${LESSON_DATE}`);
				await repair(h, "2026-11-25", 0);
				expect(await extraDates(h)).toEqual([]);
			});

			test("are not changed by a repair with a wrong date or with the two dates swapped", async () => {
				const h = await affectedClass();
				await repair(h, "2026-11-26");
				await repair(h, "26/11/2026");
				await repair(h, LESSON_DATE, 1, "2026-11-25");
				expect(await extraDates(h)).toEqual(both);
			});
		});

		test("the paper opens at the hour the test was moved to", async () => {
			const h = await createHarness();
			const id = await h.assign();
			await h.setExamRows({ time: "20:00" });
			expect(await join(h)).toContain(`${EXAM_DATE} 20:00 upcoming`);
			h.clock.now = minutesAfterStart(30);
			await h.cron();
			expect((await h.row(id)).availableAt).toEqual(EXAM_LOCKED_UNTIL);
			h.clock.now = minutesAfterStart(61);
			await h.cron();
			expect((await h.row(id)).availableAt).toEqual(minutesAfterStart(60));
		});
	});

	test("a class that cannot be checked does not keep others from being told", async () => {
		const h = await createHarness();
		await h.assign();
		await h.db.insert(schema.classAssignment).values({
			id: "ca-broken",
			orgId: "org-1",
			classId: "cl-other",
			promptId: "prompt-2",
			title: "Broken",
			due: "2026-12-01",
			sessionDate: EXAM_DATE,
			availableAt: EXAM_LOCKED_UNTIL,
		});
		h.clock.now = minutesAfterStart(1);
		const select = h.db.selectDistinct.bind(h.db);
		let calls = 0;
		vi.spyOn(h.db, "selectDistinct").mockImplementation(((
			...args: Parameters<typeof select>
		) => {
			calls += 1;
			// Lượt 1 tìm bài đang chờ; lượt 3 là lớp thứ hai.
			if (calls === 3) throw new Error("database is busy");
			return select(...args);
		}) as never);
		await expect(h.cron()).rejects.toThrow("database is busy");
		vi.restoreAllMocks();
		expect(await h.notices()).toHaveLength(2);
	});

	test("a paper still held well after the start is shown as waiting for the teacher", async () => {
		const h = await createHarness();
		const id = await h.assign();
		h.clock.now = minutesAfterStart(10);
		const snapshotAt = () => h.lockShownToTeacher(id);
		expect(await snapshotAt()).toEqual({ opensAt: EXAM_START.toISOString() });
		h.clock.now = minutesAfterStart(21);
		expect(await snapshotAt()).toEqual({ opensAt: null });
	});

	test("two openings at the same time tell each student once", async () => {
		const h = await createHarness();
		await h.assign();
		h.clock.now = minutesAfterStart(1);
		await Promise.all([h.cron(), h.cron()]);
		expect(await h.notices()).toHaveLength(2);
	});

	test("the deadline of a held paper can still be changed", async () => {
		const h = await createHarness();
		const id = await h.assign();
		await h.setExamRows({ status: "cancelled" });
		const res = await h.send(
			"t-1",
			`/api/classes/cl-1/assignments/${id}`,
			"PATCH",
			{ due: "2026-11-25" },
		);
		expect(res.status).toBe(200);
	});

	test("a student added later is told once, whether added before or after opening", async () => {
		const h = await createHarness();
		const id = await h.assign({ studentIds: ["stu-1"] });
		const other = await h.assign({
			promptId: "prompt-2",
			studentIds: ["stu-1"],
		});
		const add = (assignmentId: string) =>
			h.send(
				"t-1",
				`/api/classes/cl-1/assignments/${assignmentId}/targets`,
				"POST",
				{ studentIds: ["stu-2"] },
			);
		expect((await add(id)).status).toBe(200);
		expect(await h.notices()).toEqual([]);
		h.clock.now = EXAM_START;
		await h.cron();
		expect((await add(other)).status).toBe(200);
		h.clock.now = minutesAfterStart(10);
		await h.cron();
		const mine = (await h.notices()).filter((n) => n.studentId === "stu-2");
		expect(mine).toHaveLength(2);
		expect(mine.filter((n) => n.body.includes("bí mật 2"))).toHaveLength(1);
	});

	test("a student joining while the paper is held still receives it", async () => {
		const h = await createHarness();
		const id = await h.assign({ targetScope: "class" });
		await h.db
			.delete(schema.classAssignmentTarget)
			.where(
				and(
					eq(schema.classAssignmentTarget.assignmentId, id),
					eq(schema.classAssignmentTarget.studentId, "stu-2"),
				),
			);
		const added = await backfillClassAssignmentTargetsForStudent(
			h.db,
			"org-1",
			"cl-1",
			"stu-2",
			new Date("2026-12-20T00:00:00.000Z"),
		);
		expect(added).toBe(1);
	});

	test("recalling a locked paper leaves nothing to open", async () => {
		const h = await createHarness();
		const id = await h.assign();
		const res = await h.send(
			"t-1",
			`/api/classes/cl-1/assignments/${id}`,
			"DELETE",
		);
		expect(res.status).toBe(200);
		h.clock.now = EXAM_START;
		await h.cron();
		expect(await h.notices()).toEqual([]);
	});

	test("AI assistants get the same lock and are told when the paper opens", async () => {
		const h = await createHarness();
		const created = await createClassAssignment(
			h.db,
			"org-1",
			"cl-1",
			{
				mode: "whole_class",
				promptId: "prompt-1",
				due: "2026-12-01",
				note: "",
				sessionDate: EXAM_DATE,
				requireActiveClass: true,
				rejectDuplicateOnSession: true,
			},
			{ getNotificationDeps: () => ({ db: h.db }), now: () => h.clock.now },
		);
		expect(created).toMatchObject({
			ok: true,
			data: {
				notifiedStudentCount: 0,
				examLock: { opensAt: EXAM_START.toISOString() },
			},
		});
		const listed = await listClassAssignments(h.db, "org-1", "cl-1", {
			now: h.clock.now,
		});
		expect(listed.ok && listed.data.assignments[0]?.examLock).toEqual({
			opensAt: EXAM_START.toISOString(),
		});
		const sessions = await listClassSessionsForAssignment(
			h.db,
			"org-1",
			"cl-1",
			{ now: h.clock.now },
		);
		expect(
			sessions.ok &&
				sessions.data.sessions.filter((s) => s.isExam).map((s) => s.date),
		).toEqual([EXAM_DATE]);
	});
});

describe("assignments that are not waiting for a test", () => {
	test("normal sessions, no session and a test already under way open at once", async () => {
		const h = await createHarness();
		const normal = await h.assign({ sessionDate: LESSON_DATE });
		const loose = await h.assign({ sessionDate: null });
		h.clock.now = minutesAfterStart(1);
		const late = await h.assign();
		const rows = await h.db
			.select({ availableAt: schema.classAssignment.availableAt })
			.from(schema.classAssignment)
			.where(inArray(schema.classAssignment.id, [normal, loose, late]));
		expect(rows.map((r) => r.availableAt)).toEqual([null, null, null]);
		expect(await h.notices()).toHaveLength(6);
	});

	test("papers given for a test before this rule existed stay visible", async () => {
		const h = await createHarness();
		const id = await h.assign();
		await h.db
			.update(schema.classAssignment)
			.set({ availableAt: null })
			.where(eq(schema.classAssignment.id, id));
		expect(await h.studentSees()).toEqual([id]);
		expect(await h.lockShownToTeacher(id)).toBeNull();
	});
});
