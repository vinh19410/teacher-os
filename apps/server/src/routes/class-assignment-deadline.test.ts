import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	ACCOUNT_ERROR_CODES,
	CLASS_ASSIGNMENT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import {
	updateClassAssignmentDeadline,
	validateAssignmentDeadline,
} from "../lib/assignments/class-assignment-service";
import type { MediaStore } from "../lib/media-store";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const CORS_ORIGINS = [TEACHER_ORIGIN, STUDENT_ORIGIN];
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	"owner-1": {
		userId: "u-owner",
		userName: "Chủ TT",
		email: "owner@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"admin-1": {
		userId: "u-admin",
		userName: "Quản trị viên",
		email: "orgadmin@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"teacher-1": {
		userId: "t-1",
		userName: "Cô Lan",
		email: "lan@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"class-teacher-1": {
		userId: "u-ct",
		userName: "GV Lớp",
		email: "ct@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"ta-1": {
		userId: "ta-1",
		userName: "Trợ giảng Tuấn",
		email: "tuan@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"weird-role-1": {
		userId: "u-weird",
		userName: "Role lạ",
		email: "weird@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"teacher-2": {
		userId: "t-2",
		userName: "Thầy Nam",
		email: "nam@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"student-1": {
		userId: "u-stu-1",
		userName: "Học viên 1",
		email: "st1@student.local",
		emailVerified: true,
		role: "student",
	},
	"platform-admin": {
		userId: "u-padmin",
		userName: "Platform Admin",
		email: "padmin@test.local",
		emailVerified: true,
		role: "admin",
	},
};

function createFakeMediaStore(): {
	store: MediaStore;
	objects: Map<string, string>;
} {
	const objects = new Map<string, string>();
	const store: MediaStore = {
		async put(key, _body) {
			objects.set(key, "stored");
		},
		async get(key) {
			const val = objects.get(key);
			if (val === undefined) return null;
			return {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(val));
						controller.close();
					},
				}),
				contentType: "audio/webm",
				size: val.length,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { store, objects };
}

const openClients: ReturnType<typeof createClient>[] = [];

afterEach(() => {
	while (openClients.length > 0) {
		openClients.pop()?.close();
	}
});

async function createTestHarness(opts?: {
	initialNow?: Date;
	mailer?: Mailer;
	runInBackground?: (p: Promise<unknown>) => void;
}) {
	const client = createClient({ url: "file::memory:" });
	openClients.push(client);
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;

	const media = createFakeMediaStore();
	let now = opts?.initialNow ?? new Date("2026-12-16T08:00:00.000Z"); // 15:00 VN

	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGINS,
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USERS[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		getMediaStore: () => media.store,
		mailer: opts?.mailer,
		runInBackground: opts?.runInBackground,
		notificationRetryDelaysMs: [0],
		notificationSendIntervalMs: 0,
		now: () => now,
	});

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values([
		{
			id: "u-owner",
			name: "Chủ TT",
			email: "owner@test.local",
			role: "teacher",
		},
		{
			id: "u-admin",
			name: "Quản trị viên",
			email: "orgadmin@test.local",
			role: "teacher",
		},
		{ id: "t-1", name: "Cô Lan", email: "lan@test.local", role: "teacher" },
		{ id: "u-ct", name: "GV Lớp", email: "ct@test.local", role: "teacher" },
		{
			id: "ta-1",
			name: "Trợ giảng Tuấn",
			email: "tuan@test.local",
			role: "teacher",
		},
		{
			id: "u-weird",
			name: "Role lạ",
			email: "weird@test.local",
			role: "teacher",
		},
		{ id: "t-2", name: "Thầy Nam", email: "nam@test.local", role: "teacher" },
		{
			id: "u-stu-1",
			name: "Học viên 1",
			email: "st1@student.local",
			role: "student",
		},
		{
			id: "u-padmin",
			name: "Platform Admin",
			email: "padmin@test.local",
			role: "admin",
		},
	]);
	await db.insert(schema.membership).values([
		{ id: "mem-owner", orgId: "org-1", userId: "u-owner", role: "owner" },
		{ id: "mem-admin", orgId: "org-1", userId: "u-admin", role: "admin" },
		{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
		{ id: "mem-ct", orgId: "org-1", userId: "u-ct", role: "class_teacher" },
		{ id: "mem-ta", orgId: "org-1", userId: "ta-1", role: "ta" },
		{ id: "mem-weird", orgId: "org-1", userId: "u-weird", role: "guest" },
		{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
	]);
	await db.insert(schema.classTable).values([
		{
			id: "cl-1",
			orgId: "org-1",
			name: "IELTS 7.0 Tối",
			schedule: "T2 19:00",
			sessionsTotal: 8,
			startDate: "2026-12-01",
			status: "active",
		},
		{
			id: "cl-2",
			orgId: "org-1",
			name: "IELTS 6.5 Tạm dừng",
			schedule: "T3 09:00",
			sessionsTotal: 8,
			startDate: "2026-12-01",
			status: "paused",
		},
		{
			id: "cl-org2",
			orgId: "org-2",
			name: "Org 2 Class",
			schedule: "T5 19:00",
			sessionsTotal: 8,
			startDate: "2026-12-01",
			status: "active",
		},
	]);
	await db.insert(schema.student).values([
		{
			id: "st-1",
			orgId: "org-1",
			name: "Học viên A (Đã nộp)",
			email: "st1@student.local",
		},
		{
			id: "st-2",
			orgId: "org-1",
			name: "Học viên B (Đang làm dở)",
			email: "st2@student.local",
		},
		{
			id: "st-3",
			orgId: "org-1",
			name: "Học viên C (Không email)",
			email: "",
		},
		{
			id: "st-dropped",
			orgId: "org-1",
			name: "Học viên D (Đã nghỉ)",
			email: "dropped@student.local",
		},
		{
			id: "demo-student:st-demo",
			orgId: "org-1",
			name: "Demo Student",
			email: "demo@student.local",
		},
	]);
	await db.insert(schema.classTeacherAssignment).values([
		{ id: "cta-1", orgId: "org-1", classId: "cl-1", userId: "u-ct" },
		{ id: "cta-2", orgId: "org-1", classId: "cl-2", userId: "u-ct" },
	]);

	await db.insert(schema.enrollment).values([
		{
			id: "en-1",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-2",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-2",
			status: "active",
		},
		{
			id: "en-3",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-3",
			status: "active",
		},
		{
			id: "en-dropped",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-dropped",
			status: "paused",
		},
		{
			id: "en-paused-cls",
			orgId: "org-1",
			classId: "cl-2",
			studentId: "st-1",
			status: "active",
		},
	]);
	await db.insert(schema.assignmentPrompt).values([
		{
			id: "pr-writing",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Writing Task 2 — Climate Change",
			prompt: "<p>Discuss climate change.</p>",
			status: "ready",
		},
	]);

	const req = (
		method: string,
		path: string,
		o: {
			user?: string;
			origin?: string;
			body?: unknown;
			rawBody?: string;
			contentType?: string | null;
		} = {},
	) => {
		const headers = new Headers();
		headers.set("origin", o.origin ?? TEACHER_ORIGIN);
		if (o.user) headers.set("x-test-user", o.user);
		if (
			o.contentType !== null &&
			(o.body !== undefined || o.rawBody !== undefined)
		) {
			headers.set("content-type", o.contentType ?? "application/json");
		}
		return app.request(path, {
			method,
			headers,
			body:
				o.rawBody !== undefined
					? o.rawBody
					: o.body !== undefined
						? JSON.stringify(o.body)
						: undefined,
		});
	};

	const patchDeadline = (
		classId: string,
		assignmentId: string,
		body: unknown,
		user = "teacher-1",
	) =>
		req("PATCH", `/api/classes/${classId}/assignments/${assignmentId}`, {
			user,
			body,
		});

	return {
		client,
		db,
		app,
		media,
		req,
		patchDeadline,
		setNow: (next: Date) => {
			now = next;
		},
	};
}

describe("validateAssignmentDeadline (pure unit)", () => {
	test("enforces calendar validity, past dates, today past times, 23:59 exception, and 00:00–06:59 VN boundary", () => {
		// 2026-12-16 15:00 VN
		const afternoon = new Date("2026-12-16T08:00:00.000Z");
		expect(
			validateAssignmentDeadline(
				{ due: "2026-12-15", dueTime: "23:59" },
				afternoon,
			),
		).toMatchObject({
			ok: false,
			status: 400,
			code: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
			reason: "invalid-date",
		});

		expect(
			validateAssignmentDeadline(
				{ due: "2026-02-31", dueTime: "21:00" },
				afternoon,
			),
		).toMatchObject({
			ok: false,
			status: 400,
			code: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
			reason: "invalid-date",
		});

		expect(
			validateAssignmentDeadline(
				{ due: "2026-12-16", dueTime: "24:00" },
				afternoon,
			),
		).toMatchObject({
			ok: false,
			status: 400,
			code: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
			reason: "invalid-date",
		});

		expect(
			validateAssignmentDeadline(
				{ due: "2026-12-16", dueTime: "15:00" },
				afternoon,
			),
		).toMatchObject({
			ok: false,
			status: 400,
			code: CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME,
			reason: "past-time",
		});

		// Today 23:59 exception even at 23:59:30 VN (explicit or omitted dueTime)
		const lastMinute = new Date(Date.parse("2026-12-16T23:59:30+07:00"));
		const explicit2359 = validateAssignmentDeadline(
			{ due: "2026-12-16", dueTime: "23:59" },
			lastMinute,
		);
		expect(explicit2359.ok).toBe(true);
		if (explicit2359.ok) {
			expect(explicit2359.data.dueAtDate.toISOString()).toBe(
				"2026-12-16T16:59:00.000Z",
			);
		}
		const omittedTime = validateAssignmentDeadline(
			{ due: "2026-12-16" },
			lastMinute,
		);
		expect(omittedTime.ok).toBe(true);
		if (omittedTime.ok) {
			expect(omittedTime.data.effectiveDueTime).toBe("23:59");
		}

		// VN 01:30 on 2026-12-17 === UTC 18:30 on 2026-12-16 -> todayVN MUST be 2026-12-17
		const earlyMorningVN = new Date(Date.parse("2026-12-17T01:30:00+07:00"));
		expect(earlyMorningVN.toISOString()).toBe("2026-12-16T18:30:00.000Z");
		expect(
			validateAssignmentDeadline({ due: "2026-12-16" }, earlyMorningVN),
		).toMatchObject({
			ok: false,
			code: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
		});
		expect(
			validateAssignmentDeadline(
				{ due: "2026-12-17", dueTime: "02:00" },
				earlyMorningVN,
			).ok,
		).toBe(true);
	});
});

describe("PATCH /api/classes/:id/assignments/:assignmentId (INIT-EAD)", () => {
	test("validates HTTP content-type, strict body vs service errors, and preserves 100% targets/attempts/annotations/drafts/R2", async () => {
		const bgPromises: Promise<unknown>[] = [];
		const { db, media, req, patchDeadline } = await createTestHarness({
			initialNow: new Date(Date.parse("2026-12-16T15:00:00+07:00")),
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		media.objects.set("speaking/b.webm", "audio-bytes");

		const submittedAt = new Date(Date.parse("2026-12-10T10:00:00+07:00"));
		const gradedAt = new Date(Date.parse("2026-12-11T09:00:00+07:00"));
		const oldDueAt = new Date(Date.parse("2026-12-10T23:59:00+07:00"));

		await db.insert(schema.classAssignment).values({
			id: "ca-1",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "Writing Task 2 — Climate Change",
			due: "2026-12-10",
			dueAt: oldDueAt,
			note: "Ghi chú gốc",
			sessionDate: "2026-12-08",
			targetScope: "selected",
		});

		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-1",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "st-1",
				submittedAt: submittedAt.toISOString(),
			},
			{
				id: "cat-2",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "st-2",
				submittedAt: null,
			},
			{
				id: "cat-3",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "st-3",
				submittedAt: null,
			},
		]);

		await db.insert(schema.quizAttempt).values([
			{
				id: "att-1",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				answers: '{"0":"A"}',
				essay: "Submitted essay text.",
				correctCount: 5,
				gradeScores: { TR: 7.5, CC: 7.0, LR: 7.0, GRA: 7.0 },
				gradeScale: "ielts",
				gradeFeedback: "Lập luận chặt chẽ",
				gradedAt,
				submittedAt,
			},
			{
				id: "att-2",
				orgId: "org-1",
				assignmentId: "ca-1",
				studentId: "st-2",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot:
					'[{"stem":"Q1","opts":["A","B"],"answer":"A","alts":""}]',
				answers: '{"0":"A"}',
				essay: "Draft essay in progress",
				mediaKey: "speaking/b.webm",
				mediaName: "b.webm",
				mediaType: "audio/webm",
				mediaSize: 11,
			},
		]);

		await db.insert(schema.quizAttemptAnnotation).values({
			id: "ann-1",
			orgId: "org-1",
			attemptId: "att-1",
			startOffset: 0,
			endOffset: 9,
			note: "Good intro",
		});
		await db.insert(schema.aiGradingDraft).values({
			attemptId: "att-1",
			orgId: "org-1",
			skill: "writing",
			status: "published",
			aiScores: { TR: 7.0 },
			aiFeedback: "AI draft",
		});

		// 415 without application/json
		const noCt = await req("PATCH", "/api/classes/cl-1/assignments/ca-1", {
			user: "teacher-1",
			contentType: null,
			rawBody: '{"due":"2026-12-20"}',
		});
		expect(noCt.status).toBe(415);

		// 400 invalid json
		const badJson = await req("PATCH", "/api/classes/cl-1/assignments/ca-1", {
			user: "teacher-1",
			rawBody: "{bad",
		});
		expect(badJson.status).toBe(400);
		expect(await badJson.json()).toEqual({ error: "invalid json" });

		// 400 invalid body from Zod .strict() (extra field & "24:00")
		const extraField = await patchDeadline("cl-1", "ca-1", {
			due: "2026-12-20",
			note: "hack",
		});
		expect(extraField.status).toBe(400);
		expect(await extraField.json()).toEqual({ error: "invalid body" });

		const badTime = await patchDeadline("cl-1", "ca-1", {
			due: "2026-12-20",
			dueTime: "24:00",
		});
		expect(badTime.status).toBe(400);
		expect(await badTime.json()).toEqual({ error: "invalid body" });

		// 400 INVALID_DATE (calendar invalid & past date)
		const badCal = await patchDeadline("cl-1", "ca-1", {
			due: "2026-02-31",
			dueTime: "21:00",
		});
		expect(badCal.status).toBe(400);
		expect(await badCal.json()).toEqual({
			error: "invalid due date",
			code: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
			reason: "invalid-date",
		});

		const pastDate = await patchDeadline("cl-1", "ca-1", {
			due: "2026-12-15",
			dueTime: "23:59",
		});
		expect(pastDate.status).toBe(400);
		expect(await pastDate.json()).toEqual({
			error: "invalid due date",
			code: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
			reason: "invalid-date",
		});

		// 400 PAST_TIME (today 14:00 when now is 15:00 VN)
		const pastTime = await patchDeadline("cl-1", "ca-1", {
			due: "2026-12-16",
			dueTime: "14:00",
		});
		expect(pastTime.status).toBe(400);
		expect(await pastTime.json()).toEqual({
			error: "invalid due time",
			code: CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME,
			reason: "past-time",
		});

		// 200 OK extending overdue assignment
		const okRes = await patchDeadline("cl-1", "ca-1", {
			due: "2026-12-20",
			dueTime: "21:30",
		});
		expect(okRes.status).toBe(200);
		const okBody = await okRes.json();
		expect(okBody).toEqual({
			id: "ca-1",
			classId: "cl-1",
			due: "2026-12-20",
			dueAt: "2026-12-20T14:30:00.000Z",
			previousDue: "2026-12-10",
			previousDueAt: oldDueAt.toISOString(),
			changed: true,
			notifiedStudentCount: 2,
		});
		await Promise.all(bgPromises);

		// Verify 100% data preservation across all tables & R2
		const [caRow] = await db
			.select()
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.id, "ca-1"));
		expect(caRow?.due).toBe("2026-12-20");
		expect(caRow?.dueAt?.toISOString()).toBe("2026-12-20T14:30:00.000Z");
		expect(caRow?.note).toBe("Ghi chú gốc");
		expect(caRow?.sessionDate).toBe("2026-12-08");
		expect(caRow?.targetScope).toBe("selected");

		const targets = await db
			.select()
			.from(schema.classAssignmentTarget)
			.where(eq(schema.classAssignmentTarget.assignmentId, "ca-1"));
		expect(targets.find((t) => t.studentId === "st-1")?.submittedAt).toBe(
			submittedAt.toISOString(),
		);
		expect(targets.find((t) => t.studentId === "st-2")?.submittedAt).toBeNull();

		const attempts = await db
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.assignmentId, "ca-1"));
		const att1 = attempts.find((a) => a.id === "att-1");
		const att2 = attempts.find((a) => a.id === "att-2");
		expect(att1).toMatchObject({
			status: "submitted",
			essay: "Submitted essay text.",
			correctCount: 5,
			gradeScores: { TR: 7.5, CC: 7.0, LR: 7.0, GRA: 7.0 },
			gradeFeedback: "Lập luận chặt chẽ",
		});
		expect(att1?.gradedAt?.getTime()).toBe(gradedAt.getTime());
		expect(att2).toMatchObject({
			status: "in_progress",
			answers: '{"0":"A"}',
			essay: "Draft essay in progress",
			mediaKey: "speaking/b.webm",
		});
		expect(media.objects.get("speaking/b.webm")).toBe("audio-bytes");

		const [annRow] = await db
			.select()
			.from(schema.quizAttemptAnnotation)
			.where(eq(schema.quizAttemptAnnotation.id, "ann-1"));
		expect(annRow?.note).toBe("Good intro");

		const [draftRow] = await db
			.select()
			.from(schema.aiGradingDraft)
			.where(eq(schema.aiGradingDraft.attemptId, "att-1"));
		expect(draftRow?.status).toBe("published");

		// Snapshot reflects new due & dueAt
		const snapRes = await req("GET", "/api/kernel", { user: "teacher-1" });
		const snap = (await snapRes.json()) as KernelSnapshot;
		const caSnap = snap.classAssignments.find((a) => a.id === "ca-1");
		expect(caSnap?.due).toBe("2026-12-20");
		expect(caSnap?.dueAt).toBe("2026-12-20T14:30:00.000Z");
	});

	test("enforces RBAC matrix, tenant/class/study-pack 404 isolation, and allows paused class", async () => {
		const { db, patchDeadline } = await createTestHarness();

		await db.insert(schema.studyPack).values({
			id: "sp-1",
			orgId: "org-1",
			title: "Pack 1",
			status: "ready",
		});
		await db.insert(schema.classStudyPack).values({
			id: "csp-1",
			orgId: "org-1",
			classId: "cl-1",
			packId: "sp-1",
			title: "Pack 1",
			startDate: "2026-12-01",
			releaseTime: "08:00",
			dueTime: "22:00",
			status: "active",
		});
		await db.insert(schema.classAssignment).values([
			{
				id: "ca-cl1",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Normal Assignment",
				due: "2026-12-18",
				dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
				note: "",
			},
			{
				id: "ca-paused",
				orgId: "org-1",
				classId: "cl-2",
				promptId: "pr-writing",
				title: "Paused Class Assignment",
				due: "2026-12-18",
				dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
				note: "",
			},
			{
				id: "ca-pack",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Study Pack Assignment",
				due: "2026-12-18",
				dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
				note: "",
				classStudyPackId: "csp-1",
			},
			{
				id: "ca-org2",
				orgId: "org-2",
				classId: "cl-org2",
				promptId: "pr-writing",
				title: "Org 2 Assignment",
				due: "2026-12-18",
				dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
				note: "",
			},
		]);

		// Unauthenticated -> 401
		expect(
			(await patchDeadline("cl-1", "ca-cl1", { due: "2026-12-20" }, "")).status,
		).toBe(401);

		// TA & unknown membership role -> 403 FORBIDDEN
		const taRes = await patchDeadline(
			"cl-1",
			"ca-cl1",
			{ due: "2026-12-20" },
			"ta-1",
		);
		expect(taRes.status).toBe(403);
		expect(await taRes.json()).toEqual({
			error: "forbidden",
			code: "FORBIDDEN",
		});

		const weirdRes = await patchDeadline(
			"cl-1",
			"ca-cl1",
			{ due: "2026-12-20" },
			"weird-role-1",
		);
		expect(weirdRes.status).toBe(403);
		expect(await weirdRes.json()).toEqual({
			error: "forbidden",
			code: "FORBIDDEN",
		});

		// Student & platform admin -> 403 from bootstrapMiddleware
		const stuRes = await patchDeadline(
			"cl-1",
			"ca-cl1",
			{ due: "2026-12-20" },
			"student-1",
		);
		expect(stuRes.status).toBe(403);
		expect(await stuRes.json()).toMatchObject({
			code: ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP,
		});

		const pAdminRes = await patchDeadline(
			"cl-1",
			"ca-cl1",
			{ due: "2026-12-20" },
			"platform-admin",
		);
		expect(pAdminRes.status).toBe(403);
		expect(await pAdminRes.json()).toMatchObject({
			code: ACCOUNT_ERROR_CODES.ADMIN_ON_TEACHER_APP,
		});

		// Cross-org / mismatched classId / non-existent / study-pack -> 404 ASSIGNMENT_NOT_FOUND
		for (const [cid, aid] of [
			["cl-org2", "ca-org2"],
			["cl-2", "ca-cl1"],
			["cl-1", "ca-missing"],
			["cl-1", "ca-pack"],
		] as const) {
			const res = await patchDeadline(
				cid,
				aid,
				{ due: "2026-12-20" },
				"teacher-1",
			);
			expect(res.status).toBe(404);
			expect(await res.json()).toEqual({
				error: "assignment not found",
				code: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND,
			});
		}

		// Allowed roles: owner, admin, teacher, class_teacher
		const allowedRoles = [
			"owner-1",
			"admin-1",
			"teacher-1",
			"class-teacher-1",
		] as const;
		for (const [idx, roleUser] of allowedRoles.entries()) {
			const res = await patchDeadline(
				"cl-1",
				"ca-cl1",
				{ due: `2026-12-${21 + idx}`, dueTime: "20:00", notifyStudents: false },
				roleUser,
			);
			expect(res.status).toBe(200);
		}

		// Paused class allowed
		const pausedRes = await patchDeadline(
			"cl-2",
			"ca-paused",
			{ due: "2026-12-22", dueTime: "21:00", notifyStudents: false },
			"class-teacher-1",
		);
		expect(pausedRes.status).toBe(200);
		expect(await pausedRes.json()).toMatchObject({
			id: "ca-paused",
			due: "2026-12-22",
			changed: true,
		});
	});

	test("upgrades legacy dueAt=null, handles idempotent no-op, filters notification recipients strictly, supports multi-edits, fails open, and recall cleans up notifications", async () => {
		const bgPromises: Promise<unknown>[] = [];
		const sentEmails: string[] = [];
		let shouldThrowMail = false;
		const { db, req, patchDeadline, setNow } = await createTestHarness({
			initialNow: new Date(Date.parse("2026-12-16T10:00:00+07:00")),
			mailer: {
				async send(msg) {
					if (shouldThrowMail) throw new Error("Resend down");
					sentEmails.push(msg.to);
				},
			},
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		// Legacy assignment (dueAt: null) with mixed targets:
		// st-1: active + submitted (must NOT be notified)
		// st-2: active + in_progress (MUST be notified via email,in_app)
		// st-3: active + no email (MUST be notified via in_app only)
		// st-dropped: paused enrollment (must NOT be notified)
		// demo-student:st-demo: excluded (must NOT be notified)
		await db.insert(schema.classAssignment).values({
			id: "ca-legacy",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "Legacy Assignment",
			due: "2026-12-16",
			dueAt: null,
			note: "",
		});
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-l-1",
				orgId: "org-1",
				assignmentId: "ca-legacy",
				studentId: "st-1",
				submittedAt: new Date(
					Date.parse("2026-12-16T09:00:00+07:00"),
				).toISOString(),
			},
			{
				id: "cat-l-2",
				orgId: "org-1",
				assignmentId: "ca-legacy",
				studentId: "st-2",
				submittedAt: null,
			},
			{
				id: "cat-l-3",
				orgId: "org-1",
				assignmentId: "ca-legacy",
				studentId: "st-3",
				submittedAt: null,
			},
			{
				id: "cat-l-drop",
				orgId: "org-1",
				assignmentId: "ca-legacy",
				studentId: "st-dropped",
				submittedAt: null,
			},
			{
				id: "cat-l-demo",
				orgId: "org-1",
				assignmentId: "ca-legacy",
				studentId: "demo-student:st-demo",
				submittedAt: null,
			},
		]);
		await db.insert(schema.quizAttempt).values({
			id: "att-l-2",
			orgId: "org-1",
			assignmentId: "ca-legacy",
			studentId: "st-2",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			essay: "working on it",
		});

		// 1. Upgrade legacy dueAt=null with omitted dueTime -> defaults to 23:59, changed=true, notifies st-2 & st-3
		const upgradeRes = await patchDeadline("cl-1", "ca-legacy", {
			due: "2026-12-16",
		});
		expect(upgradeRes.status).toBe(200);
		expect(await upgradeRes.json()).toEqual({
			id: "ca-legacy",
			classId: "cl-1",
			due: "2026-12-16",
			dueAt: "2026-12-16T16:59:00.000Z",
			previousDue: "2026-12-16",
			previousDueAt: null,
			changed: true,
			notifiedStudentCount: 2,
		});
		await Promise.all(bgPromises.splice(0));

		const firstNotifs = await db
			.select()
			.from(schema.notificationRecord)
			.where(
				and(
					eq(schema.notificationRecord.orgId, "org-1"),
					eq(
						schema.notificationRecord.eventType,
						"assignment_deadline_updated",
					),
					eq(schema.notificationRecord.refId, "ca-legacy"),
				),
			);
		expect(firstNotifs).toHaveLength(2);
		expect(firstNotifs.map((n) => n.studentId).sort()).toEqual([
			"st-2",
			"st-3",
		]);
		expect(firstNotifs.find((n) => n.studentId === "st-2")).toMatchObject({
			channels: "email,in_app",
			status: "sent",
			body: "Hạn nộp bài tập “Legacy Assignment” đã được giáo viên điều chỉnh từ 16/12/2026 sang 23:59 16/12/2026.",
		});
		expect(firstNotifs.find((n) => n.studentId === "st-3")).toMatchObject({
			channels: "in_app",
			status: "sent",
		});
		expect(sentEmails).toEqual(["st2@student.local"]);

		// 2. Idempotent no-op -> changed=false, notifiedStudentCount=0, no new records
		setNow(new Date(Date.parse("2026-12-16T10:01:00+07:00")));
		const noopRes = await patchDeadline("cl-1", "ca-legacy", {
			due: "2026-12-16",
			dueTime: "23:59",
			notifyStudents: true,
		});
		expect(noopRes.status).toBe(200);
		expect(await noopRes.json()).toEqual({
			id: "ca-legacy",
			classId: "cl-1",
			due: "2026-12-16",
			dueAt: "2026-12-16T16:59:00.000Z",
			previousDue: "2026-12-16",
			previousDueAt: "2026-12-16T16:59:00.000Z",
			changed: false,
			notifiedStudentCount: 0,
		});
		expect(
			await db
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.refId, "ca-legacy")),
		).toHaveLength(2);

		// 3. Edit with notifyStudents: false -> saves DB, 0 new notifications
		setNow(new Date(Date.parse("2026-12-16T10:02:00+07:00")));
		const silentRes = await patchDeadline("cl-1", "ca-legacy", {
			due: "2026-12-19",
			dueTime: "20:00",
			notifyStudents: false,
		});
		expect(silentRes.status).toBe(200);
		expect(await silentRes.json()).toMatchObject({
			due: "2026-12-19",
			changed: true,
			notifiedStudentCount: 0,
		});
		expect(
			await db
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.refId, "ca-legacy")),
		).toHaveLength(2);

		// 4. Subsequent edit with notifyStudents: true & advancing clock (EC-11) + mailer fail-open (EC-16)
		setNow(new Date(Date.parse("2026-12-16T10:03:00+07:00")));
		shouldThrowMail = true;
		const secondNotifRes = await patchDeadline("cl-1", "ca-legacy", {
			due: "2026-12-22",
			dueTime: "21:30",
			notifyStudents: true,
		});
		expect(secondNotifRes.status).toBe(200);
		expect(await secondNotifRes.json()).toMatchObject({
			due: "2026-12-22",
			changed: true,
			notifiedStudentCount: 2,
		});
		await Promise.all(bgPromises.splice(0));

		const allNotifs = await db
			.select()
			.from(schema.notificationRecord)
			.where(
				and(
					eq(schema.notificationRecord.orgId, "org-1"),
					eq(schema.notificationRecord.refId, "ca-legacy"),
				),
			);
		expect(allNotifs).toHaveLength(4);

		// 5. Recall after deadline update cleans up assignment_deadline_updated notifications (queued/failed deleted, sent email+in_app stripped to email)
		await db.insert(schema.classAssignment).values({
			id: "ca-recall-clean",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "Recall Cleanup Target",
			due: "2026-12-18",
			dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
			note: "",
		});
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-rc-2",
				orgId: "org-1",
				assignmentId: "ca-recall-clean",
				studentId: "st-2",
				submittedAt: null,
			},
			{
				id: "cat-rc-3",
				orgId: "org-1",
				assignmentId: "ca-recall-clean",
				studentId: "st-3",
				submittedAt: null,
			},
		]);
		shouldThrowMail = false;
		setNow(new Date(Date.parse("2026-12-16T10:04:00+07:00")));
		const editBeforeRecall = await patchDeadline("cl-1", "ca-recall-clean", {
			due: "2026-12-21",
			dueTime: "18:00",
			notifyStudents: true,
		});
		expect(editBeforeRecall.status).toBe(200);
		await Promise.all(bgPromises.splice(0));

		// Also insert a queued assignment_deadline_updated row to verify queued/failed deletion
		await db.insert(schema.notificationRecord).values({
			id: "nr-rc-queued",
			orgId: "org-1",
			studentId: "st-2",
			eventType: "assignment_deadline_updated",
			eventGroup: "assignment",
			idempotencyKey: "assignment_deadline_updated:ca-recall-clean:queued:st-2",
			title: "Cập nhật hạn nộp bài tập",
			body: "Queued",
			linkPath: "/learn/quizzes/ca-recall-clean",
			channels: "email,in_app",
			status: "queued",
			refType: "class_assignment",
			refId: "ca-recall-clean",
		});

		const recallRes = await req(
			"DELETE",
			"/api/classes/cl-1/assignments/ca-recall-clean",
			{ user: "teacher-1" },
		);
		expect(recallRes.status).toBe(200);

		const remainingNotifs = await db
			.select()
			.from(schema.notificationRecord)
			.where(
				and(
					eq(schema.notificationRecord.orgId, "org-1"),
					eq(schema.notificationRecord.refId, "ca-recall-clean"),
				),
			);
		// st-3 (in_app only) and nr-rc-queued (queued) deleted; st-2 (sent email,in_app) downgraded to email only
		expect(
			remainingNotifs.map((n) => ({ id: n.studentId, channels: n.channels })),
		).toEqual([{ id: "st-2", channels: "email" }]);
	});

	test("excludes active student with submitted assignment quiz_attempt even when target.submittedAt is null, while notifying submitted practice attempt", async () => {
		const bgPromises: Promise<unknown>[] = [];
		const sentEmails: string[] = [];
		const { db, patchDeadline } = await createTestHarness({
			initialNow: new Date(Date.parse("2026-12-16T10:00:00+07:00")),
			mailer: {
				async send(msg) {
					sentEmails.push(msg.to);
				},
			},
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		await db.insert(schema.student).values([
			{
				id: "st-attempt-sub",
				orgId: "org-1",
				name: "HV Đã Nộp Attempt",
				email: "attempt-sub@student.local",
			},
			{
				id: "st-practice-sub",
				orgId: "org-1",
				name: "HV Chỉ Nộp Practice",
				email: "practice-sub@student.local",
			},
		]);
		await db.insert(schema.enrollment).values([
			{
				id: "en-attempt-sub",
				orgId: "org-1",
				classId: "cl-1",
				studentId: "st-attempt-sub",
				status: "active",
			},
			{
				id: "en-practice-sub",
				orgId: "org-1",
				classId: "cl-1",
				studentId: "st-practice-sub",
				status: "active",
			},
		]);
		await db.insert(schema.classAssignment).values({
			id: "ca-not-exists",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "Attempt Filter Assignment",
			due: "2026-12-18",
			dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
			note: "",
		});
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-ne-assign",
				orgId: "org-1",
				assignmentId: "ca-not-exists",
				studentId: "st-attempt-sub",
				submittedAt: null,
			},
			{
				id: "cat-ne-practice",
				orgId: "org-1",
				assignmentId: "ca-not-exists",
				studentId: "st-practice-sub",
				submittedAt: null,
			},
		]);
		await db.insert(schema.quizAttempt).values([
			{
				id: "att-ne-assign",
				orgId: "org-1",
				assignmentId: "ca-not-exists",
				studentId: "st-attempt-sub",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt: new Date(Date.parse("2026-12-16T09:00:00+07:00")),
			},
			{
				id: "att-ne-practice",
				orgId: "org-1",
				assignmentId: "ca-not-exists",
				studentId: "st-practice-sub",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt: new Date(Date.parse("2026-12-16T09:00:00+07:00")),
			},
		]);

		const res = await patchDeadline("cl-1", "ca-not-exists", {
			due: "2026-12-20",
			dueTime: "21:00",
			notifyStudents: true,
		});
		await Promise.all(bgPromises.splice(0));

		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			id: "ca-not-exists",
			classId: "cl-1",
			due: "2026-12-20",
			dueAt: "2026-12-20T14:00:00.000Z",
			changed: true,
			notifiedStudentCount: 1,
		});

		const notifs = await db
			.select()
			.from(schema.notificationRecord)
			.where(
				and(
					eq(schema.notificationRecord.orgId, "org-1"),
					eq(schema.notificationRecord.refId, "ca-not-exists"),
				),
			);
		expect(notifs).toHaveLength(1);
		expect(notifs[0]?.studentId).toBe("st-practice-sub");
		expect(sentEmails).toEqual(["practice-sub@student.local"]);
	});

	test("preserves deadline update (fail-open) when notification setup throws in outer try/catch", async () => {
		const { db } = await createTestHarness();
		await db.insert(schema.classAssignment).values({
			id: "ca-fail-open",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "Outer Fail-Open Target",
			due: "2026-12-18",
			dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
			note: "",
		});
		await db.insert(schema.classAssignmentTarget).values({
			id: "cat-fo-2",
			orgId: "org-1",
			assignmentId: "ca-fail-open",
			studentId: "st-2",
			submittedAt: null,
		});

		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const getNotificationDeps = vi.fn(() => {
				throw new Error("boom");
			});
			const res = await updateClassAssignmentDeadline(
				db,
				"org-1",
				"cl-1",
				"ca-fail-open",
				{ due: "2026-12-22", dueTime: "21:00", notifyStudents: true },
				{
					now: () => new Date(Date.parse("2026-12-16T15:00:00+07:00")),
					getNotificationDeps,
				},
			);

			expect(getNotificationDeps).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			expect(res).toEqual({
				ok: true,
				data: {
					id: "ca-fail-open",
					classId: "cl-1",
					due: "2026-12-22",
					dueAt: "2026-12-22T14:00:00.000Z",
					previousDue: "2026-12-18",
					previousDueAt: "2026-12-18T16:59:00.000Z",
					changed: true,
					notifiedStudentCount: 0,
				},
			});

			const [updatedRow] = await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.id, "ca-fail-open"));
			expect(updatedRow?.due).toBe("2026-12-22");
			expect(updatedRow?.dueAt?.toISOString()).toBe("2026-12-22T14:00:00.000Z");

			expect(
				await db
					.select()
					.from(schema.notificationRecord)
					.where(eq(schema.notificationRecord.refId, "ca-fail-open")),
			).toHaveLength(0);
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("returns 200 with changed=true and notifiedStudentCount=0 when all N/N students have submitted even if notifyStudents=true (EC-04)", async () => {
		const bgPromises: Promise<unknown>[] = [];
		const { db, patchDeadline } = await createTestHarness({
			initialNow: new Date(Date.parse("2026-12-16T15:00:00+07:00")),
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		await db.insert(schema.classAssignment).values({
			id: "ca-all-sub",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "All Submitted Assignment",
			due: "2026-12-18",
			dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
			note: "",
		});
		const submittedAtIso = "2026-12-16T03:00:00.000Z";
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-all-1",
				orgId: "org-1",
				assignmentId: "ca-all-sub",
				studentId: "st-1",
				submittedAt: submittedAtIso,
			},
			{
				id: "cat-all-2",
				orgId: "org-1",
				assignmentId: "ca-all-sub",
				studentId: "st-2",
				submittedAt: submittedAtIso,
			},
			{
				id: "cat-all-3",
				orgId: "org-1",
				assignmentId: "ca-all-sub",
				studentId: "st-3",
				submittedAt: submittedAtIso,
			},
		]);

		const res = await patchDeadline("cl-1", "ca-all-sub", {
			due: "2026-12-22",
			dueTime: "20:30",
			notifyStudents: true,
		});
		await Promise.all(bgPromises.splice(0));

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			id: "ca-all-sub",
			classId: "cl-1",
			due: "2026-12-22",
			dueAt: "2026-12-22T13:30:00.000Z",
			previousDue: "2026-12-18",
			previousDueAt: "2026-12-18T16:59:00.000Z",
			changed: true,
			notifiedStudentCount: 0,
		});

		const [updatedRow] = await db
			.select()
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.id, "ca-all-sub"));
		expect(updatedRow?.due).toBe("2026-12-22");
		expect(updatedRow?.dueAt?.toISOString()).toBe("2026-12-22T13:30:00.000Z");

		expect(
			await db
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.refId, "ca-all-sub")),
		).toHaveLength(0);
	});

	test("handles concurrent recall race condition through TOCTOU !updated branch without emitting notifications", async () => {
		const { db } = await createTestHarness();
		await db.insert(schema.classAssignment).values({
			id: "ca-race",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-writing",
			title: "Race Target",
			due: "2026-12-18",
			dueAt: new Date(Date.parse("2026-12-18T23:59:00+07:00")),
			note: "",
		});
		await db.insert(schema.classAssignmentTarget).values({
			id: "cat-race-2",
			orgId: "org-1",
			assignmentId: "ca-race",
			studentId: "st-2",
			submittedAt: null,
		});

		let updateHookCalled = false;
		let deletedBeforeUpdate = false;
		const deleteAssignment = () =>
			db
				.delete(schema.classAssignment)
				.where(eq(schema.classAssignment.id, "ca-race"));

		const wrapUpdateChain = <T extends object>(obj: T): T =>
			new Proxy(obj, {
				get(target, prop) {
					if (prop === "then" && !deletedBeforeUpdate) {
						return (
							onFulfilled?: ((value: unknown) => unknown) | null,
							onRejected?: ((reason: unknown) => unknown) | null,
						) => {
							deletedBeforeUpdate = true;
							return deleteAssignment()
								.then(() => target)
								.then(onFulfilled, onRejected);
						};
					}
					const value = Reflect.get(target, prop, target);
					if (typeof value === "function") {
						return (...args: unknown[]) => {
							const result = Reflect.apply(
								value as (...a: unknown[]) => unknown,
								target,
								args,
							);
							return result && typeof result === "object"
								? wrapUpdateChain(result as object)
								: result;
						};
					}
					return value;
				},
			});

		const raceDb = new Proxy(db, {
			get(target, prop) {
				if (prop === "update") {
					return (...args: Parameters<Db["update"]>) => {
						updateHookCalled = true;
						return wrapUpdateChain(target.update(...args));
					};
				}
				const value = Reflect.get(target, prop, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

		const getNotificationDeps = vi.fn(() => {
			throw new Error("getNotificationDeps must not be called on 404 race");
		});

		const res = await updateClassAssignmentDeadline(
			raceDb,
			"org-1",
			"cl-1",
			"ca-race",
			{ due: "2026-12-20", dueTime: "21:00", notifyStudents: true },
			{
				now: () => new Date(Date.parse("2026-12-16T15:00:00+07:00")),
				getNotificationDeps,
			},
		);

		expect(updateHookCalled).toBe(true);
		expect(deletedBeforeUpdate).toBe(true);
		expect(res).toEqual({
			ok: false,
			status: 404,
			error: "assignment not found",
			code: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND,
		});
		expect(getNotificationDeps).not.toHaveBeenCalled();
		expect(
			await db
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.refId, "ca-race")),
		).toHaveLength(0);
	});
});
