import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type KernelSnapshot,
	type StudentClassDetail,
	type StudentOverview,
	type StudentScheduleResponse,
	studentClassDetailSchema,
	studentSessionDetailResponseSchema,
	studentTestDeliveryResponseSchema,
} from "@teacher-os/api/contracts";
import { MILESTONE_LOCKED_CODE } from "@teacher-os/api/tuition-milestone";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { EXAM_LOCKED_UNTIL } from "../lib/assignments/exam-release";
import type { MediaStore } from "../lib/media-store";
import { runDailyDeadlineReminderCron } from "../lib/notifications/daily-deadline-reminder";
import { runSessionLinkReminderCron } from "../lib/notifications/session-link-reminder";
import type { RecordingStore } from "../lib/recording-store";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const FEE = 10_000_000;
const HALF = 5_000_000;
const FIRST = "2026-11-16";
const MIDTERM = "2026-11-30";
const AFTER = "2026-12-07";
const LAST = "2026-12-14";
const DATES = [FIRST, "2026-11-23", MIDTERM, AFTER, LAST];
/** 19:10 giờ Việt Nam của buổi ngay sau thi giữa kỳ: phòng Zoom đang mở. */
const DURING_AFTER = new Date("2026-12-07T12:10:00.000Z");
const ZOOM = "https://zoom.us/j/123456789";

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
	owner: person("owner", "teacher"),
	"ct-mine": person("ct-mine", "teacher"),
	"ct-other": person("ct-other", "teacher"),
	assistant: person("assistant", "teacher"),
	foreign: person("foreign", "teacher"),
	"s-1": person("s-1", "student"),
	"s-2": person("s-2", "student"),
};

/** Kho rỗng: chỉ cần có mặt để route đi qua bước kiểm cấu hình. */
const emptyStore = {
	get: async () => null,
	head: async () => null,
} as unknown as MediaStore & RecordingStore;

async function createHarness(
	options: { tuitionFee?: number | null; kinds?: string[] } = {},
) {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;
	const clock = { now: DURING_AFTER };
	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USERS[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		getMaterialsStore: () => emptyStore,
		getRecordingStore: () => emptyStore,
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
		{ id: "m-1", orgId: "org-1", userId: "owner", role: "teacher" },
		{ id: "m-2", orgId: "org-1", userId: "ct-mine", role: "class_teacher" },
		{ id: "m-3", orgId: "org-1", userId: "ct-other", role: "class_teacher" },
		{ id: "m-4", orgId: "org-1", userId: "assistant", role: "ta" },
		{ id: "m-5", orgId: "org-2", userId: "foreign", role: "teacher" },
	]);
	await db.insert(schema.student).values(
		["1", "2"].map((n) => ({
			id: `stu-${n}`,
			orgId: "org-1",
			name: `Student ${n}`,
			email: `s-${n}@test.local`,
		})),
	);
	await db.insert(schema.classTable).values(
		["cl-1", "cl-other"].map((id) => ({
			id,
			orgId: "org-1",
			name: `Lớp ${id}`,
			mode: "Online",
			schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
			sessionsTotal: 5,
			startDate: FIRST,
			status: "active",
			tuitionFee: options.tuitionFee === undefined ? FEE : options.tuitionFee,
		})),
	);
	await db.insert(schema.classTeacherAssignment).values([
		{ id: "cta-1", orgId: "org-1", classId: "cl-1", userId: "ct-mine" },
		{ id: "cta-2", orgId: "org-1", classId: "cl-other", userId: "ct-other" },
	]);
	await db.insert(schema.syllabus).values({
		id: "sy-1",
		orgId: "org-1",
		classId: "cl-1",
		name: "IELTS",
		level: "6.5",
		type: "ielts",
		description: "",
		totalLessons: 5,
	});
	await db.insert(schema.syllabusModule).values({
		id: "mod-1",
		orgId: "org-1",
		syllabusId: "sy-1",
		title: "Module 1",
		position: 0,
	});
	await db.insert(schema.syllabusLesson).values(
		(options.kinds ?? ["lesson", "lesson", "midterm", "lesson", "lesson"]).map(
			(kind, position) => ({
				id: `sl-${position + 1}`,
				orgId: "org-1",
				moduleId: "mod-1",
				title: `Bài ${position + 1}`,
				objectives: `Mục tiêu bí mật ${position + 1}`,
				kind,
				position,
			}),
		),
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
		DATES.flatMap((date) =>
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
				zoom: ZOOM,
			})),
		),
	);
	await db.insert(schema.classSessionMeeting).values(
		[MIDTERM, AFTER].map((date) => ({
			id: `meet-${date}`,
			orgId: "org-1",
			classId: "cl-1",
			date,
			joinUrl: ZOOM,
			recordingUrl: "https://zoom.us/rec/secret",
			recordingPassword: "pass-secret",
			recordingStatus: "ready",
		})),
	);
	await db.insert(schema.material).values({
		id: "mat-1",
		orgId: "org-1",
		title: "Slide bí mật",
		kind: "link",
		url: "https://example.com/secret-slide",
		createdBy: "owner",
	});
	await db.insert(schema.lessonMaterial).values(
		[MIDTERM, AFTER].map((date) => ({
			id: `lm-${date}`,
			orgId: "org-1",
			classId: "cl-1",
			date,
			materialId: "mat-1",
		})),
	);
	await db.insert(schema.assignmentPrompt).values({
		id: "prompt-1",
		orgId: "org-1",
		title: "Đề",
		skill: "writing",
		task: "task2",
		genre: "opinion",
		band: "6.5",
		status: "ready",
		source: "Nội bộ",
		prompt: "Some people believe education should be free.",
	});
	const assignments = [
		{ id: "as-before", sessionDate: FIRST },
		{ id: "as-after", sessionDate: AFTER },
		{ id: "as-loose", sessionDate: null },
	];
	await db.insert(schema.classAssignment).values(
		assignments.map(({ id, sessionDate }) => ({
			id,
			orgId: "org-1",
			classId: "cl-1",
			promptId: "prompt-1",
			title: `Bài ${id}`,
			due: AFTER,
			sessionDate,
		})),
	);
	await db.insert(schema.classAssignmentTarget).values(
		assignments.flatMap(({ id }) =>
			["1", "2"].map((n) => ({
				id: `${id}-${n}`,
				orgId: "org-1",
				assignmentId: id,
				studentId: `stu-${n}`,
			})),
		),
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
	const json = async <T>(user: string, path: string): Promise<T> => {
		const res = await send(user, path);
		expect(res.status).toBe(200);
		return (await res.json()) as T;
	};
	const sentTo: string[] = [];
	const mailer: Mailer = {
		send: async (mail) => {
			sentTo.push(String(mail.to));
		},
	};

	return {
		db,
		client,
		clock,
		send,
		json,
		sentTo,
		pay: (
			amount: number,
			values: Partial<typeof schema.invoice.$inferInsert> = {},
		) =>
			db.insert(schema.invoice).values({
				id: crypto.randomUUID(),
				orgId: "org-1",
				studentId: "stu-1",
				enrollmentId: "enr-1",
				amount,
				paidAmount: amount,
				status: "paid",
				...values,
			}),
		unlock: (unlocked: boolean, user = "owner", classId = "cl-1") =>
			send(
				user,
				`/api/classes/${classId}/students/stu-1/milestone-two`,
				"PUT",
				{ unlocked },
			),
		async lockedDates(user = "s-1"): Promise<(string | null)[]> {
			const detail = studentClassDetailSchema.parse(
				await json<StudentClassDetail>(user, "/api/student/classes/cl-1"),
			);
			return detail.lessons.filter((l) => l.locked).map((l) => l.date);
		},
		async milestoneTwo(user = "owner") {
			const snap = await json<KernelSnapshot>(user, "/api/kernel");
			return snap.enrollments.find((e) => e.id === "enr-1")?.milestoneTwo;
		},
		linkCron: (cronDb: Db = db) =>
			runSessionLinkReminderCron({
				db: cronDb,
				mailer,
				now: () => new Date("2026-12-07T10:30:00.000Z"),
				sendIntervalMs: 0,
			}),
		deadlineCron: (cronDb: Db = db) =>
			runDailyDeadlineReminderCron({
				db: cronDb,
				mailer,
				now: () => new Date("2026-12-06T23:00:00.000Z"),
				sendIntervalMs: 0,
			}),
	};
}

type Harness = Awaited<ReturnType<typeof createHarness>>;

/** Mọi đường mở nội dung của buổi ngay sau thi giữa kỳ. */
const CONTENT_ROUTES: [string, string, string?][] = [
	["zoom link", `/api/student/classes/cl-1/sessions/${AFTER}/zoom-join`],
	["recording", `/api/student/classes/cl-1/sessions/${AFTER}/recording/video`],
	["materials", `/api/student/classes/cl-1/sessions/${AFTER}/materials`],
	[
		"material file",
		`/api/student/classes/cl-1/sessions/${AFTER}/materials/mat-1/file`,
	],
	["assignment", "/api/student/assignments/as-after/quiz"],
	["assignment start", "/api/student/assignments/as-after/quiz/start", "POST"],
];

async function expectLocked(res: Response) {
	expect(res.status).toBe(403);
	expect(await res.json()).toMatchObject({ code: MILESTONE_LOCKED_CODE });
}

async function setMidtermSubmitted(h: Harness) {
	await h.db.insert(schema.quizAttempt).values({
		id: "att-1",
		orgId: "org-1",
		assignmentId: "as-after",
		studentId: "stu-1",
		status: "submitted",
		mode: "assignment",
		submittedAt: DURING_AFTER,
		questionsSnapshot: "[]",
	});
	await h.db
		.update(schema.classAssignmentTarget)
		.set({ submittedAt: DURING_AFTER.toISOString() })
		.where(eq(schema.classAssignmentTarget.id, "as-after-1"));
}

describe("sessions after the midterm", () => {
	test("stay locked at exactly half of the fee and open one đồng later", async () => {
		const h = await createHarness();
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
		await h.pay(HALF);
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
		await h.pay(1, { status: "partial" });
		expect(await h.lockedDates()).toEqual([]);
		expect(await h.lockedDates("s-2")).toEqual([AFTER, LAST]);
	});

	test("count partial payments and payments made before the student re-enrolled", async () => {
		const h = await createHarness();
		await h.db.insert(schema.enrollment).values({
			id: "enr-old",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "stu-1",
			status: "removed",
		});
		await h.pay(FEE, {
			enrollmentId: "enr-old",
			paidAmount: HALF,
			status: "partial",
		});
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
		await h.pay(1000);
		expect(await h.lockedDates()).toEqual([]);
	});

	test("an unpaid invoice does not open anything", async () => {
		const h = await createHarness();
		await h.pay(FEE, { paidAmount: 0, status: "unpaid" });
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
	});

	test.each(CONTENT_ROUTES)(
		"refuse the %s while locked and stop refusing once the teacher unlocks",
		async (_label, path, method) => {
			const h = await createHarness();
			const call = () =>
				h.send("s-1", path, method ?? "GET", method ? {} : undefined);
			await expectLocked(await call());
			expect((await h.unlock(true)).status).toBe(200);
			const opened = await call();
			expect(await opened.text()).not.toContain(MILESTONE_LOCKED_CODE);
			expect(opened.status).not.toBe(403);
		},
	);

	test.each([
		["assignment audio", "/api/student/assignments/as-after/audio"],
		["test", "/api/student/test-deliveries/key-after"],
	])("refuse the %s of a locked session", async (_label, path) => {
		const h = await createHarness();
		await h.db
			.update(schema.assignmentPrompt)
			.set({ audioUrl: "https://example.com/secret.mp3" });
		await h.db
			.update(schema.classAssignment)
			.set({
				testDeliveryKey: "key-after",
				testTitle: "Đề",
				testPosition: 0,
			})
			.where(eq(schema.classAssignment.id, "as-after"));
		await expectLocked(await h.send("s-1", path));
		expect((await h.unlock(true)).status).toBe(200);
		const opened = await h.send("s-1", path);
		expect(await opened.text()).not.toContain(MILESTONE_LOCKED_CODE);
		expect(opened.status).not.toBe(403);
	});

	test("keep the name and date but carry no link, recording, material or assignment", async () => {
		const h = await createHarness();
		const detail = studentSessionDetailResponseSchema.parse(
			await h.json("s-1", `/api/student/classes/cl-1/sessions/${AFTER}`),
		);
		expect(detail.session).toMatchObject({
			date: AFTER,
			locked: true,
			syllabusTitle: "Bài 4",
			assignmentCount: 0,
		});
		expect(detail.assignments).toEqual([]);
		expect(detail.lectures).toEqual([]);

		const bodies = await Promise.all(
			[
				`/api/student/classes/cl-1/sessions/${AFTER}`,
				"/api/student/overview",
			].map(async (path) => (await h.send("s-1", path)).text()),
		);
		for (const body of bodies) {
			expect(body).not.toContain("secret");
			expect(body).not.toContain("Mục tiêu bí mật 4");
			expect(body).not.toContain("as-after");
		}
		const locked = [
			...(await h.json<StudentClassDetail>("s-1", "/api/student/classes/cl-1"))
				.lessons,
			...(await h.json<StudentScheduleResponse>("s-1", "/api/student/schedule"))
				.lessons,
		].filter((l) => l.date === AFTER);
		expect(locked).toHaveLength(2);
		for (const lesson of locked) {
			expect(lesson.locked).toBe(true);
			expect(lesson).not.toHaveProperty("hasZoom");
			expect(JSON.stringify(lesson)).not.toMatch(/recording|secret|bí mật/);
		}
		const overview = await h.json<StudentOverview>(
			"s-1",
			"/api/student/overview",
		);
		expect(overview.classes[0]?.nextSession).toEqual({
			date: AFTER,
			time: "19:00",
			dur: 90,
			topic: "",
			locked: true,
		});
	});

	test("leave the midterm itself, earlier sessions and loose assignments open", async () => {
		const h = await createHarness();
		const midterm = await h.json<{ lectures: unknown[] }>(
			"s-1",
			`/api/student/classes/cl-1/sessions/${MIDTERM}`,
		);
		expect(midterm.lectures).toHaveLength(1);
		const { assignments } = await h.json<StudentClassDetail>(
			"s-1",
			"/api/student/classes/cl-1",
		);
		expect(assignments.map((a) => a.id).sort()).toEqual([
			"as-before",
			"as-loose",
		]);
		for (const id of ["as-before", "as-loose"]) {
			const res = await h.send("s-1", `/api/student/assignments/${id}/quiz`);
			expect(res.status).toBe(200);
		}
	});

	test("keep submitted work reviewable", async () => {
		const h = await createHarness();
		await setMidtermSubmitted(h);
		const { assignments } = await h.json<StudentClassDetail>(
			"s-1",
			"/api/student/classes/cl-1",
		);
		expect(assignments.map((a) => a.id)).toContain("as-after");
		const quiz = await h.send("s-1", "/api/student/assignments/as-after/quiz");
		expect(quiz.status).toBe(200);
	});

	test("work started before the lock can still be saved and handed in", async () => {
		const h = await createHarness();
		await h.db.update(schema.assignmentPrompt).set({
			skill: "listening",
			task: "task2",
			part: "s1",
			type: "mcq1",
			questions: JSON.stringify([
				{
					stem: "Where is the station?",
					opts: ["Left", "Right", "Ahead"],
					answer: "B",
					alts: "",
					type: "mcq1",
					pin: null,
				},
			]),
		});
		await h.unlock(true);
		const quiz = "/api/student/assignments/as-after/quiz";
		const started = await h.send("s-1", `${quiz}/start`, "POST", {});
		const { attemptId } = (await started.json()) as { attemptId: string };
		await h.unlock(false);
		await expectLocked(await h.send("s-1", quiz));
		const attempt = `/api/student/attempts/${attemptId}`;
		const saved = await h.send("s-1", `${attempt}/answer`, "PATCH", {
			q: 0,
			value: "A",
		});
		expect(saved.status).toBe(200);
		const handedIn = await h.send("s-1", `${attempt}/submit`, "POST", {});
		expect(handedIn.status).toBe(200);
		expect((await h.send("s-1", quiz)).status).toBe(200);
	});

	test("someone outside the class still gets a 404, not the lock", async () => {
		const h = await createHarness();
		await h.db
			.update(schema.enrollment)
			.set({ status: "removed" })
			.where(eq(schema.enrollment.id, "enr-1"));
		for (const [, path, method] of CONTENT_ROUTES) {
			const res = await h.send(
				"s-1",
				path,
				method ?? "GET",
				method ? {} : undefined,
			);
			expect(res.status).toBe(404);
		}
	});

	test.each([
		["has no fee", { tuitionFee: null }],
		["has a zero fee", { tuitionFee: 0 }],
		["has no midterm", { kinds: ["lesson", "lesson", "lesson", "lesson"] }],
	])("are never locked when the class %s", async (_label, options) => {
		const h = await createHarness(options);
		expect(await h.lockedDates()).toEqual([]);
		const zoom = await h.send("s-1", CONTENT_ROUTES[0]?.[1] ?? "");
		expect(zoom.status).toBe(200);
	});

	test("follow the midterm when a holiday pushes it back", async () => {
		const h = await createHarness();
		await h.db
			.update(schema.lesson)
			.set({ status: "holiday" })
			.where(eq(schema.lesson.date, "2026-11-23"));
		expect(await h.lockedDates()).toEqual([LAST]);
	});

	/** Học viên 1 vắng buổi `originalDate`, học bù ở cuối khóa. */
	async function addMakeup(h: Harness, originalDate: string) {
		const makeupDate = "2026-12-21";
		await h.db.insert(schema.lesson).values({
			id: "l-makeup",
			orgId: "org-1",
			classId: "cl-1",
			enrollmentId: "enr-1",
			date: makeupDate,
			day: 1,
			time: "19:00",
			dur: 90,
			status: "upcoming",
			topic: "",
			zoom: ZOOM,
		});
		await h.db
			.update(schema.lesson)
			.set({ status: "absent", attendance: "excused_shift" })
			.where(eq(schema.lesson.id, `l-${originalDate}-1`));
		await h.db.insert(schema.attendanceAbsenceShift).values({
			id: "shift-1",
			orgId: "org-1",
			classId: "cl-1",
			enrollmentId: "enr-1",
			sourceLessonId: `l-${originalDate}-1`,
			originalDate,
			makeupLessonId: "l-makeup",
			makeupDate,
		});
		return makeupDate;
	}

	test.each([
		["as many lessons as sessions", undefined],
		[
			"more lessons than sessions",
			["lesson", "lesson", "midterm", "lesson", "lesson", "lesson"],
		],
	])(
		"leave the makeup of an earlier session open when the curriculum has %s",
		async (_label, kinds) => {
			const h = await createHarness({ kinds });
			await addMakeup(h, FIRST);
			expect(await h.lockedDates()).toEqual([AFTER, LAST]);
		},
	);

	test("show only the lesson's name when a makeup falls on a second-stage lesson", async () => {
		const h = await createHarness({
			kinds: ["lesson", "lesson", "midterm", "lesson", "lesson", "lesson"],
		});
		const makeup = await addMakeup(h, FIRST);
		await h.db.insert(schema.syllabusLessonMaterial).values({
			orgId: "org-1",
			syllabusLessonId: "sl-6",
			materialId: "mat-1",
		});
		const base = `/api/student/classes/cl-1/sessions/${makeup}`;
		for (const path of [
			base,
			`${base}/materials`,
			"/api/student/classes/cl-1",
		]) {
			const body = await (await h.send("s-1", path)).text();
			expect(body).not.toContain("bí mật 6");
			expect(body).not.toContain("secret-slide");
		}
		expect((await h.send("s-1", `${base}/materials/mat-1/file`)).status).toBe(
			404,
		);
		await h.unlock(true);
		expect(await (await h.send("s-1", `${base}/materials`)).text()).toContain(
			"secret-slide",
		);
	});

	test("stay open for a makeup of a missed makeup of an earlier session", async () => {
		const h = await createHarness();
		const missed = await addMakeup(h, FIRST);
		const again = "2026-12-28";
		await h.db
			.update(schema.lesson)
			.set({ status: "absent", attendance: "excused_shift" })
			.where(eq(schema.lesson.id, "l-makeup"));
		await h.db.insert(schema.lesson).values({
			id: "l-again",
			orgId: "org-1",
			classId: "cl-1",
			enrollmentId: "enr-1",
			date: again,
			day: 1,
			time: "19:00",
			dur: 90,
			status: "upcoming",
			topic: "",
			zoom: ZOOM,
		});
		await h.db.insert(schema.attendanceAbsenceShift).values({
			id: "shift-2",
			orgId: "org-1",
			classId: "cl-1",
			enrollmentId: "enr-1",
			sourceLessonId: "l-makeup",
			originalDate: missed,
			makeupLessonId: "l-again",
			makeupDate: again,
		});
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
	});

	test("keep the real number of parts of a half-finished test", async () => {
		const h = await createHarness();
		await setMidtermSubmitted(h);
		await h.db
			.update(schema.classAssignment)
			.set({ testDeliveryKey: "key", testTitle: "Đề", testPosition: 0 })
			.where(eq(schema.classAssignment.id, "as-after"));
		await h.db
			.update(schema.classAssignment)
			.set({
				testDeliveryKey: "key",
				testTitle: "Đề",
				testPosition: 1,
				sessionDate: AFTER,
			})
			.where(eq(schema.classAssignment.id, "as-loose"));
		const given = studentTestDeliveryResponseSchema.parse(
			await h.json("s-1", "/api/student/test-deliveries/key"),
		);
		expect(given.assignments.map((a) => a.id)).toEqual(["as-after"]);
		expect(given.assignments[0]?.testDelivery?.lockedParts).toBe(1);
	});

	test("lock the makeup of a session from after the midterm", async () => {
		const h = await createHarness();
		const makeup = await addMakeup(h, AFTER);
		expect(await h.lockedDates()).toEqual([AFTER, LAST, makeup]);
	});

	test("lock the last session of a one-student class whose lessons all slid back", async () => {
		const h = await createHarness();
		await h.db
			.delete(schema.lesson)
			.where(eq(schema.lesson.enrollmentId, "enr-2"));
		const makeup = await addMakeup(h, FIRST);
		expect(await h.lockedDates()).toEqual([LAST, makeup]);
	});
});

describe("opening a held test paper", () => {
	test("notifies only the students who can open that session", async () => {
		const h = await createHarness({
			kinds: ["lesson", "lesson", "midterm", "final", "lesson"],
		});
		await h.db
			.update(schema.classAssignment)
			.set({ availableAt: EXAM_LOCKED_UNTIL })
			.where(eq(schema.classAssignment.id, "as-after"));
		await h.pay(FEE, { studentId: "stu-2", enrollmentId: "enr-2" });
		const res = await h.send(
			"owner",
			"/api/classes/cl-1/assignments/release",
			"POST",
			{ assignmentIds: ["as-after"] },
		);
		expect(res.status).toBe(200);
		const rows = await h.db
			.select({ recipient: schema.notificationRecord.studentId })
			.from(schema.notificationRecord);
		expect([...new Set(rows.map((row) => row.recipient))]).toEqual(["stu-2"]);
	});
});

describe("reminder emails", () => {
	test("the class link waits until the session is unlocked", async () => {
		const h = await createHarness();
		await h.linkCron();
		expect(h.sentTo).toEqual([]);
		await h.unlock(true);
		await h.linkCron();
		expect(h.sentTo).toEqual(["s-1@test.local"]);
	});

	test("a failed lookup for one student does not stop the others", async () => {
		const h = await createHarness();
		await h.unlock(true);
		const failOnce = (date: string) => {
			let failed = false;
			return new Proxy(h.db, {
				get(target, key) {
					const value = Reflect.get(target, key);
					if (key !== "select" || typeof value !== "function") return value;
					return (fields?: Record<string, unknown>) => {
						if (!failed && fields && "unlockedAt" in fields) {
							failed = true;
							throw new Error(`lookup failed ${date}`);
						}
						return value.call(target, fields);
					};
				},
			}) as Db;
		};
		await h.pay(FEE, { studentId: "stu-2", enrollmentId: "enr-2" });
		await expect(h.linkCron(failOnce("link"))).rejects.toThrow("lookup failed");
		expect(h.sentTo).toHaveLength(1);
		h.sentTo.length = 0;
		await h.db
			.update(schema.classAssignment)
			.set({ due: LAST })
			.where(eq(schema.classAssignment.id, "as-loose"));
		await h.deadlineCron(failOnce("digest"));
		expect([...h.sentTo].sort()).toEqual(["s-1@test.local", "s-2@test.local"]);
	});

	test("the deadline digest leaves out locked assignments", async () => {
		const h = await createHarness();
		await h.db
			.delete(schema.classAssignment)
			.where(eq(schema.classAssignment.sessionDate, FIRST));
		await h.db
			.update(schema.classAssignment)
			.set({ due: LAST })
			.where(eq(schema.classAssignment.id, "as-loose"));
		await h.pay(FEE, { studentId: "stu-2", enrollmentId: "enr-2" });
		await h.deadlineCron();
		expect(h.sentTo).toEqual(["s-2@test.local"]);
	});
});

describe("unlocking by a teacher", () => {
	test("works for the owner and the teacher of the class, and can be undone", async () => {
		const h = await createHarness();
		expect(await h.milestoneTwo()).toEqual({
			feeLocked: true,
			unlockedByTeacher: false,
		});
		expect((await h.unlock(true, "ct-mine")).status).toBe(200);
		expect(await h.lockedDates()).toEqual([]);
		expect(await h.milestoneTwo("ct-mine")).toEqual({
			feeLocked: true,
			unlockedByTeacher: true,
		});
		expect((await h.unlock(false)).status).toBe(200);
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
	});

	test.each([
		["ct-other", 403],
		["assistant", 403],
		["foreign", 404],
	])("is refused for %s", async (user, status) => {
		const h = await createHarness();
		expect((await h.unlock(true, user)).status).toBe(status);
		expect(await h.lockedDates()).toEqual([AFTER, LAST]);
	});

	test("needs an active enrollment in that class", async () => {
		const h = await createHarness();
		expect((await h.unlock(true, "owner", "cl-other")).status).toBe(404);
	});
});

describe("installment invoices", () => {
	const create = (h: Harness, body: Record<string, unknown>) =>
		h.send("owner", "/api/invoices", "POST", {
			enrollmentId: "enr-1",
			due: LAST,
			...body,
		});

	test("store which installment they are for", async () => {
		const h = await createHarness({ tuitionFee: 9_999_999 });
		const first = await create(h, { installment: 1, amount: 4_999_999 });
		const second = await create(h, { installment: 2, amount: 5_000_000 });
		expect([first.status, second.status]).toEqual([201, 201]);
		const rows = await h.db.select().from(schema.invoice);
		expect(rows.map((r) => r.type).sort()).toEqual([
			"Học phí lần 1",
			"Học phí lần 2",
		]);
	});

	test("are refused when the amount no longer matches the class fee", async () => {
		const h = await createHarness();
		const res = await create(h, { installment: 1, amount: 4_000_000 });
		expect(res.status).toBe(409);
		expect(await h.db.select().from(schema.invoice)).toEqual([]);
	});

	test("are refused when the class has no fee, while a free amount still works", async () => {
		const h = await createHarness({ tuitionFee: null });
		const res = await create(h, { installment: 1, amount: 1_000_000 });
		expect(res.status).toBe(409);
		expect((await create(h, { amount: 1_000_000 })).status).toBe(201);
		const [row] = await h.db.select().from(schema.invoice);
		expect(row?.type).toBe("");
	});
});

describe("invoice emails", () => {
	const create = async (h: Harness, body: Record<string, unknown>) => {
		const res = await h.send("owner", "/api/invoices", "POST", {
			enrollmentId: "enr-1",
			due: LAST,
			...body,
		});
		expect(res.status).toBe(201);
	};
	const remind = async (h: Harness) => {
		const res = await h.send("owner", "/api/debt-reminders", "POST", {
			studentIds: ["stu-1"],
		});
		expect(res.status).toBe(200);
	};
	const emails = async (h: Harness, eventType = "invoice_issued") =>
		(await h.db.select().from(schema.notificationRecord))
			.filter((row) => row.eventType === eventType)
			.map((row) => ({ html: row.htmlBody ?? "", text: row.textBody ?? "" }));

	test("say the first installment pays for the sessions up to the midterm, when issued and when reminded", async () => {
		const h = await createHarness();
		await create(h, { installment: 1, amount: HALF });
		await remind(h);
		const sent = [
			...(await emails(h)),
			...(await emails(h, "tuition_reminder")),
		];
		expect(sent).toHaveLength(2);
		for (const mail of sent) {
			for (const body of [mail.html, mail.text]) {
				expect(body).toContain("Học phí lần 1");
				expect(body).toContain("Buổi 1 đến buổi 3 (thi giữa kỳ)");
				expect(body).toContain("16/11/2026 – 30/11/2026");
			}
		}
	});

	test("say the second installment pays for every session that is locked until then", async () => {
		const h = await createHarness();
		await create(h, { installment: 2, amount: HALF });
		const [mail] = await emails(h);
		expect(mail?.text).toContain("- Buổi học: Buổi 4 đến hết khóa");
		expect(mail?.text).toContain("- Lịch học dự kiến: Từ 07/12/2026");
		expect((await h.lockedDates())[0]).toBe(AFTER);
	});

	test("number the sessions like the class does when one is a holiday", async () => {
		const h = await createHarness({
			kinds: ["lesson", "midterm", "lesson", "lesson"],
		});
		await h.db
			.update(schema.lesson)
			.set({ status: "holiday" })
			.where(eq(schema.lesson.date, "2026-11-23"));
		await create(h, { installment: 1, amount: HALF });
		const [mail] = await emails(h);
		expect(mail?.text).toContain("Buổi 1 đến buổi 2 (thi giữa kỳ)");
		expect(mail?.text).toContain("16/11/2026 – 30/11/2026");
	});

	test("still count a cancelled session, like the class schedule does", async () => {
		const h = await createHarness();
		await h.db
			.update(schema.lesson)
			.set({ status: "cancelled" })
			.where(eq(schema.lesson.date, "2026-11-23"));
		await create(h, { installment: 1, amount: HALF });
		const [mail] = await emails(h);
		expect(mail?.text).toContain("Buổi 1 đến buổi 3 (thi giữa kỳ)");
	});

	test("leave the sessions of the second installment out when the syllabus ends at the midterm", async () => {
		const h = await createHarness({ kinds: ["lesson", "lesson", "midterm"] });
		await create(h, { installment: 2, amount: HALF });
		const [mail] = await emails(h);
		expect(mail?.text).toContain("- Nội dung thu: Học phí lần 2");
		expect(mail?.text).not.toContain("Buổi học");
	});

	test("name only the installment when the class has no midterm", async () => {
		const h = await createHarness({ kinds: ["lesson", "lesson", "lesson"] });
		await create(h, { installment: 1, amount: HALF });
		const [mail] = await emails(h);
		expect(mail?.text).toContain("- Nội dung thu: Học phí lần 1");
		expect(mail?.text).not.toContain("Buổi học");
	});

	test("do not promise sessions to a student who left the class", async () => {
		const h = await createHarness();
		await create(h, { installment: 2, amount: HALF });
		await h.db
			.update(schema.enrollment)
			.set({ status: "removed" })
			.where(eq(schema.enrollment.id, "enr-1"));
		await remind(h);
		const [mail] = await emails(h, "tuition_reminder");
		expect(mail?.text).toContain("- Nội dung thu: Học phí lần 2");
		expect(mail?.text).not.toContain("Buổi học");
	});

	test("do not guess what a free amount pays for", async () => {
		const h = await createHarness();
		await create(h, { amount: HALF });
		await remind(h);
		const sent = [
			...(await emails(h)),
			...(await emails(h, "tuition_reminder")),
		];
		expect(sent).toHaveLength(2);
		for (const mail of sent) {
			for (const body of [mail.html, mail.text]) {
				expect(body).toMatch(/hóa đơn học phí INV-/i);
				expect(body).not.toContain("Nội dung thu");
				expect(body).not.toContain("Buổi học");
			}
		}
	});

	test("still go out when the class syllabus cannot be read", async () => {
		const h = await createHarness();
		await h.client.execute("ALTER TABLE syllabus_module RENAME TO hidden");
		await create(h, { installment: 1, amount: HALF });
		await remind(h);
		for (const type of ["invoice_issued", "tuition_reminder"]) {
			const [mail] = await emails(h, type);
			expect(mail?.text).toContain("- Nội dung thu: Học phí lần 1");
			expect(mail?.text).not.toContain("Buổi học");
		}
	});
});
