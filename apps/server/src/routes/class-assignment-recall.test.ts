import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	CLASS_ASSIGNMENT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { MediaStore } from "../lib/media-store";
import { deliverNotifications } from "../lib/notifications/deliver";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const CORS_ORIGINS = [TEACHER_ORIGIN, STUDENT_ORIGIN];
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	"teacher-1": {
		userId: "t-1",
		userName: "Cô Lan",
		email: "lan@test.local",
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
	"ta-1": {
		userId: "ta-1",
		userName: "Trợ giảng Tuấn",
		email: "tuan@test.local",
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
};

function createFakeMediaStore(): {
	store: MediaStore;
	deletedKeys: string[];
	objects: Map<string, string>;
} {
	const deletedKeys: string[] = [];
	const objects = new Map<string, string>();
	const store: MediaStore = {
		async put() {},
		async get() {
			return null;
		},
		async delete(key: string) {
			deletedKeys.push(key);
			objects.delete(key);
		},
	};
	return { store, deletedKeys, objects };
}

async function createTestHarness(opts?: {
	runInBackground?: (p: Promise<unknown>) => void;
}) {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;

	const media = createFakeMediaStore();
	const now = new Date("2026-10-10T03:00:00.000Z");

	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGINS,
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USERS[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		getMediaStore: () => media.store,
		runInBackground: opts?.runInBackground,
		now: () => now,
	});

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values([
		{ id: "t-1", name: "Cô Lan", email: "lan@test.local", role: "teacher" },
		{ id: "t-2", name: "Thầy Nam", email: "nam@test.local", role: "teacher" },
		{
			id: "ta-1",
			name: "Trợ giảng Tuấn",
			email: "tuan@test.local",
			role: "teacher",
		},
		{
			id: "u-stu-1",
			name: "Học viên 1",
			email: "st1@student.local",
			role: "student",
		},
	]);
	await db.insert(schema.membership).values([
		{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
		{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		{ id: "mem-ta", orgId: "org-1", userId: "ta-1", role: "ta" },
	]);
	await db.insert(schema.classTable).values([
		{
			id: "cl-1",
			orgId: "org-1",
			name: "IELTS 7.0 Tối",
			schedule: "T2 19:00",
			sessionsTotal: 8,
			startDate: "2026-10-12",
			status: "active",
		},
		{
			id: "cl-2",
			orgId: "org-1",
			name: "IELTS 6.5 Sáng",
			schedule: "T3 09:00",
			sessionsTotal: 8,
			startDate: "2026-10-13",
			status: "paused",
		},
		{
			id: "cl-org2",
			orgId: "org-2",
			name: "Org 2 Class",
			schedule: "T5 19:00",
			sessionsTotal: 8,
			startDate: "2026-10-15",
			status: "active",
		},
	]);
	await db.insert(schema.student).values([
		{
			id: "st-1",
			orgId: "org-1",
			name: "Học viên 1",
			email: "st1@student.local",
		},
		{
			id: "st-2",
			orgId: "org-1",
			name: "Học viên 2",
			email: "st2@student.local",
		},
		{
			id: "demo-student:st-demo",
			orgId: "org-1",
			name: "Demo Student",
			email: "demo@student.local",
		},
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
			id: "en-paused",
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
			title: "Writing Practice 1 — Advantages of Technology",
			prompt: "Write about technology in education.",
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
			title: "Speaking Part 2 — Favorite Book",
			prompt: "Describe a book you enjoyed.",
			status: "ready",
		},
	]);

	const req = (
		method: string,
		path: string,
		o: { user?: string; origin?: string; body?: unknown } = {},
	) => {
		const headers = new Headers();
		headers.set("origin", o.origin ?? TEACHER_ORIGIN);
		if (o.user) headers.set("x-test-user", o.user);
		if (o.body !== undefined) headers.set("content-type", "application/json");
		return app.request(path, {
			method,
			headers,
			body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
		});
	};

	const recall = (classId: string, assignmentId: string, user = "teacher-1") =>
		req("DELETE", `/api/classes/${classId}/assignments/${assignmentId}`, {
			user,
		});

	return { client, db, app, media, req, recall };
}

describe("DELETE /api/classes/:id/assignments/:assignmentId & snapshot inProgressCount", () => {
	test("recalls duplicate unsubmitted assignment silently, clears student views, preserves sibling & bank prompt", async () => {
		const { db, req, recall } = await createTestHarness();

		await db.insert(schema.classAssignment).values([
			{
				id: "ca-keep",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Writing Practice 1 — Advantages of Technology",
				due: "2026-10-20",
				note: "Keep",
			},
			{
				id: "ca-dup",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Writing Practice 1 — Advantages of Technology",
				due: "2026-10-21",
				note: "Duplicate",
			},
		]);
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-keep-1",
				orgId: "org-1",
				assignmentId: "ca-keep",
				studentId: "st-1",
				submittedAt: null,
			},
			{
				id: "cat-dup-1",
				orgId: "org-1",
				assignmentId: "ca-dup",
				studentId: "st-1",
				submittedAt: null,
			},
			{
				id: "cat-dup-2",
				orgId: "org-1",
				assignmentId: "ca-dup",
				studentId: "st-2",
				submittedAt: null,
			},
		]);

		const res = await recall("cl-1", "ca-dup");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ id: "ca-dup", deletedDraftCount: 0 });

		// DB rows gone for ca-dup, preserved for ca-keep and pr-writing
		const remainingCa = await db
			.select({ id: schema.classAssignment.id })
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.orgId, "org-1"));
		expect(remainingCa.map((r) => r.id)).toEqual(["ca-keep"]);

		const dupTargets = await db
			.select({ id: schema.classAssignmentTarget.id })
			.from(schema.classAssignmentTarget)
			.where(eq(schema.classAssignmentTarget.assignmentId, "ca-dup"));
		expect(dupTargets).toHaveLength(0);

		const [promptStillThere] = await db
			.select({ id: schema.assignmentPrompt.id })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "pr-writing"));
		expect(promptStillThere?.id).toBe("pr-writing");

		// Kernel snapshot reflects recall
		const snapRes = await req("GET", "/api/kernel", { user: "teacher-1" });
		expect(snapRes.status).toBe(200);
		const snap = (await snapRes.json()) as KernelSnapshot;
		expect(snap.classAssignments.map((a) => a.id)).toEqual(["ca-keep"]);

		// Student portal no longer sees ca-dup (overview, class detail, quiz 404)
		const stuOverview = await req("GET", "/api/student/overview", {
			user: "student-1",
			origin: STUDENT_ORIGIN,
		});
		expect(stuOverview.status).toBe(200);
		const overviewJson = (await stuOverview.json()) as {
			assignments: Array<{ id: string }>;
		};
		expect(overviewJson.assignments.map((a) => a.id)).toEqual(["ca-keep"]);

		const stuClass = await req("GET", "/api/student/classes/cl-1", {
			user: "student-1",
			origin: STUDENT_ORIGIN,
		});
		expect(stuClass.status).toBe(200);
		const clsJson = (await stuClass.json()) as {
			assignments: Array<{ id: string }>;
		};
		expect(clsJson.assignments.map((a) => a.id)).toEqual(["ca-keep"]);

		const stuQuiz = await req("GET", "/api/student/assignments/ca-dup/quiz", {
			user: "student-1",
			origin: STUDENT_ORIGIN,
		});
		expect(stuQuiz.status).toBe(404);
	});

	test("computes accurate inProgressCount in snapshot without Cartesian multiplication and cleans up drafts + annotations + AI drafts + R2 media", async () => {
		const bgPromises: Promise<unknown>[] = [];
		const { db, media, req, recall } = await createTestHarness({
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		await db.insert(schema.classAssignment).values({
			id: "ca-spk",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-speaking",
			title: "Speaking Part 2 — Favorite Book",
			due: "2026-10-20",
			note: "",
		});
		// 2 active targets + 1 demo-student target
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-1",
				orgId: "org-1",
				assignmentId: "ca-spk",
				studentId: "st-1",
				submittedAt: null,
			},
			{
				id: "cat-2",
				orgId: "org-1",
				assignmentId: "ca-spk",
				studentId: "st-2",
				submittedAt: null,
			},
			{
				id: "cat-demo",
				orgId: "org-1",
				assignmentId: "ca-spk",
				studentId: "demo-student:st-demo",
				submittedAt: null,
			},
		]);
		media.objects.set("quiz-media/org-1/att-draft-1/audio.webm", "audio");
		media.objects.set(
			"grading-feedback-audio/org-1/att-draft-1/draft.m4a",
			"fb-audio",
		);
		await db.insert(schema.quizAttempt).values([
			{
				id: "att-draft-1",
				orgId: "org-1",
				assignmentId: "ca-spk",
				studentId: "st-1",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: "[]",
				mediaKey: "quiz-media/org-1/att-draft-1/audio.webm",
			},
			// Demo-student draft should NOT inflate snapshot inProgressCount, but MUST still be deleted on recall
			{
				id: "att-demo-draft",
				orgId: "org-1",
				assignmentId: "ca-spk",
				studentId: "demo-student:st-demo",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: "[]",
			},
		]);
		await db.insert(schema.quizAttemptAnnotation).values({
			id: "ann-1",
			orgId: "org-1",
			attemptId: "att-draft-1",
			startOffset: 0,
			endOffset: 5,
			note: "Draft note",
		});
		await db.insert(schema.aiGradingDraft).values({
			attemptId: "att-draft-1",
			orgId: "org-1",
			skill: "speaking",
			status: "manual_pending",
			aiFeedback: "",
		});
		await db.insert(schema.gradingFeedbackAudioDraft).values({
			attemptId: "att-draft-1",
			orgId: "org-1",
			action: "replace",
			audioKey: "grading-feedback-audio/org-1/att-draft-1/draft.m4a",
			audioType: "audio/mp4",
			audioSize: 8,
			durationSec: 2,
			uploadedAt: new Date("2026-10-10T02:00:00.000Z"),
			version: 1,
			updatedAt: new Date("2026-10-10T02:00:00.000Z"),
			updatedBy: "t-1",
		});

		// Snapshot must show exact inProgressCount = 1 (not multiplied by targets, excludes demo-student)
		const snapBefore = (await (
			await req("GET", "/api/kernel", { user: "teacher-1" })
		).json()) as KernelSnapshot;
		const caRow = snapBefore.classAssignments.find((c) => c.id === "ca-spk");
		expect(caRow?.inProgressCount).toBe(1);

		const res = await recall("cl-1", "ca-spk");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ id: "ca-spk", deletedDraftCount: 1 });

		// Background R2 cleanup dispatched & completes
		expect(bgPromises).toHaveLength(1);
		await Promise.all(bgPromises);
		expect(media.deletedKeys.sort()).toEqual([
			"grading-feedback-audio/org-1/att-draft-1/draft.m4a",
			"quiz-media/org-1/att-draft-1/audio.webm",
		]);
		expect(
			await db.select().from(schema.gradingFeedbackAudioDraft),
		).toHaveLength(0);

		// All child rows cleaned
		expect(await db.select().from(schema.quizAttempt)).toHaveLength(0);
		expect(await db.select().from(schema.quizAttemptAnnotation)).toHaveLength(
			0,
		);
		expect(await db.select().from(schema.aiGradingDraft)).toHaveLength(0);
		expect(await db.select().from(schema.classAssignmentTarget)).toHaveLength(
			0,
		);
		expect(await db.select().from(schema.classAssignment)).toHaveLength(0);
	});

	test("blocks recall with 409 ASSIGNMENT_HAS_SUBMISSIONS when target.submittedAt or submitted quiz_attempt exists, leaving all rows untouched; ignores practice attempts", async () => {
		const { db, media, recall } = await createTestHarness();

		await db.insert(schema.classAssignment).values([
			{
				id: "ca-submitted-target",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Has Submitted Target",
				due: "2026-10-20",
				note: "",
			},
			{
				id: "ca-flip-window",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Has Submitted Attempt (Flip Window)",
				due: "2026-10-20",
				note: "",
			},
			{
				id: "ca-practice-sibling",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Practice Does Not Block",
				due: "2026-10-20",
				note: "",
			},
		]);
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-st-1",
				orgId: "org-1",
				assignmentId: "ca-submitted-target",
				studentId: "st-1",
				submittedAt: "2026-10-10T01:00:00.000Z",
			},
			{
				id: "cat-st-2",
				orgId: "org-1",
				assignmentId: "ca-submitted-target",
				studentId: "st-2",
				submittedAt: null,
			},
			{
				id: "cat-fw-1",
				orgId: "org-1",
				assignmentId: "ca-flip-window",
				studentId: "st-1",
				submittedAt: null,
			},
			{
				id: "cat-pr-1",
				orgId: "org-1",
				assignmentId: "ca-practice-sibling",
				studentId: "st-1",
				submittedAt: null,
			},
		]);
		// Sibling in-progress draft on ca-submitted-target MUST NOT be deleted when guard rejects
		await db.insert(schema.quizAttempt).values([
			{
				id: "att-sibling-draft",
				orgId: "org-1",
				assignmentId: "ca-submitted-target",
				studentId: "st-2",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: "[]",
				mediaKey: "quiz-media/org-1/att-sibling-draft/keep.webm",
			},
			{
				id: "att-flip-submitted",
				orgId: "org-1",
				assignmentId: "ca-flip-window",
				studentId: "st-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt: new Date("2026-10-10T02:00:00.000Z"),
			},
			{
				id: "att-practice",
				orgId: "org-1",
				assignmentId: null,
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt: new Date("2026-10-10T02:00:00.000Z"),
			},
		]);
		await db.insert(schema.notificationRecord).values({
			id: "nr-keep",
			orgId: "org-1",
			studentId: "st-2",
			eventType: "assignment_published",
			eventGroup: "assignment",
			idempotencyKey: "assignment_published:ca-submitted-target:st-2",
			title: "Bài mới",
			body: "Body",
			linkPath: "/learn/quizzes/ca-submitted-target",
			refType: "class_assignment",
			refId: "ca-submitted-target",
			channels: "in_app",
			status: "sent",
		});

		const res1 = await recall("cl-1", "ca-submitted-target");
		expect(res1.status).toBe(409);
		expect(await res1.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS,
		});
		// Sibling draft, notification, media all preserved!
		expect(media.deletedKeys).toHaveLength(0);
		const [stillDraft] = await db
			.select({ id: schema.quizAttempt.id })
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-sibling-draft"));
		expect(stillDraft?.id).toBe("att-sibling-draft");
		const [stillNotif] = await db
			.select({ id: schema.notificationRecord.id })
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nr-keep"));
		expect(stillNotif?.id).toBe("nr-keep");

		const res2 = await recall("cl-1", "ca-flip-window");
		expect(res2.status).toBe(409);
		expect(await res2.json()).toMatchObject({
			code: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS,
		});

		const res3 = await recall("cl-1", "ca-practice-sibling");
		expect(res3.status).toBe(200);
	});

	test("silently cleans queued/failed/in_app notifications and strips in_app from sent/read email,in_app logs while keeping email audit", async () => {
		const { db, req, recall } = await createTestHarness();

		await db.insert(schema.classAssignment).values([
			{
				id: "ca-dup",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Recalled",
				due: "2026-10-20",
				note: "",
			},
			{
				id: "ca-other",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Kept",
				due: "2026-10-20",
				note: "",
			},
		]);
		await db.insert(schema.notificationRecord).values([
			{
				id: "nr-queued",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-dup:st-1:q",
				title: "Bài tập mới",
				body: "Recalled",
				linkPath: "/learn/quizzes/ca-dup",
				refType: "class_assignment",
				refId: "ca-dup",
				channels: "email,in_app",
				recipientEmail: "st1@student.local",
				status: "queued",
			},
			{
				id: "nr-failed",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-dup:st-1:f",
				title: "Bài tập mới",
				body: "Recalled",
				linkPath: "/learn/quizzes/ca-dup",
				refType: "class_assignment",
				refId: "ca-dup",
				channels: "email,in_app",
				recipientEmail: "st1@student.local",
				status: "failed",
			},
			{
				id: "nr-inapp",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-dup:st-1:ia",
				title: "Bài tập mới",
				body: "Recalled",
				linkPath: "/learn/quizzes/ca-dup",
				refType: "class_assignment",
				refId: "ca-dup",
				channels: "in_app",
				status: "sent",
			},
			{
				id: "nr-sent-both",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-dup:st-1:sb",
				title: "Bài tập mới",
				body: "Recalled",
				linkPath: "/learn/quizzes/ca-dup",
				refType: "class_assignment",
				refId: "ca-dup",
				channels: "email,in_app",
				recipientEmail: "st1@student.local",
				status: "sent",
			},
			{
				id: "nr-read-both",
				orgId: "org-1",
				studentId: "st-2",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-dup:st-2:rb",
				title: "Bài tập mới",
				body: "Recalled",
				linkPath: "/learn/quizzes/ca-dup",
				refType: "class_assignment",
				refId: "ca-dup",
				channels: "email,in_app",
				recipientEmail: "st2@student.local",
				status: "read",
			},
			{
				id: "nr-other",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-other:st-1",
				title: "Bài tập giữ lại",
				body: "Kept",
				linkPath: "/learn/quizzes/ca-other",
				refType: "class_assignment",
				refId: "ca-other",
				channels: "email,in_app",
				recipientEmail: "st1@student.local",
				status: "sent",
			},
		]);

		const res = await recall("cl-1", "ca-dup");
		expect(res.status).toBe(200);

		const remaining = await db
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.orgId, "org-1"));
		const byId = new Map(remaining.map((r) => [r.id, r]));

		expect(byId.has("nr-queued")).toBe(false);
		expect(byId.has("nr-failed")).toBe(false);
		expect(byId.has("nr-inapp")).toBe(false);
		expect(byId.get("nr-sent-both")?.channels).toBe("email");
		expect(byId.get("nr-read-both")?.channels).toBe("email");
		expect(byId.get("nr-other")?.channels).toBe("email,in_app");

		// Deliverer does not attempt queued deleted mail
		const mailerSend = vi.fn();
		await deliverNotifications(
			db,
			{ send: mailerSend },
			["nr-queued"],
			STUDENT_ORIGIN,
		);
		expect(mailerSend).not.toHaveBeenCalled();

		// Student inbox hides recalled notifications, keeps ca-other
		const stuNotifsRes = await req("GET", "/api/student/inbox", {
			user: "student-1",
			origin: STUDENT_ORIGIN,
		});
		expect(stuNotifsRes.status).toBe(200);
		const stuNotifs = (await stuNotifsRes.json()) as {
			items: Array<{ id: string }>;
		};
		expect(stuNotifs.items.map((i) => i.id)).toEqual(["nr-other"]);

		// Teacher notification logs still retain sent/read email audit
		const logsRes = await req("GET", "/api/notification-logs", {
			user: "teacher-1",
		});
		expect(logsRes.status).toBe(200);
		const logsJson = (await logsRes.json()) as {
			rows: Array<{ id: string; channels: string }>;
		};
		expect(logsJson.rows.some((i) => i.id === "nr-sent-both")).toBe(true);
		expect(logsJson.rows.some((i) => i.id === "nr-read-both")).toBe(true);
	});

	test("enforces auth, TA role 403, anti-IDOR 404, study pack 404, and allows recall on paused class", async () => {
		const { db, recall } = await createTestHarness();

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
			startDate: "2026-10-12",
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
				title: "Normal CL1",
				due: "2026-10-20",
				note: "",
			},
			{
				id: "ca-paused",
				orgId: "org-1",
				classId: "cl-2",
				promptId: "pr-writing",
				title: "Paused Class Assignment",
				due: "2026-10-20",
				note: "",
			},
			{
				id: "ca-pack",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "Study Pack Item",
				due: "2026-10-20",
				note: "",
				classStudyPackId: "csp-1",
			},
			{
				id: "ca-org2",
				orgId: "org-2",
				classId: "cl-org2",
				promptId: "pr-writing",
				title: "Org 2 Assignment",
				due: "2026-10-20",
				note: "",
			},
		]);

		// Unauthenticated -> 401
		const unauth = await recall("cl-1", "ca-cl1", "");
		expect(unauth.status).toBe(401);

		// TA -> 403 FORBIDDEN
		const taRes = await recall("cl-1", "ca-cl1", "ta-1");
		expect(taRes.status).toBe(403);

		// Student -> 403
		const stuRes = await recall("cl-1", "ca-cl1", "student-1");
		expect(stuRes.status).toBe(403);

		// Cross-org IDOR -> 404
		const crossOrg = await recall("cl-org2", "ca-org2", "teacher-1");
		expect(crossOrg.status).toBe(404);

		// Mismatched classId in same org -> 404
		const wrongClass = await recall("cl-2", "ca-cl1", "teacher-1");
		expect(wrongClass.status).toBe(404);

		// Study pack assignment -> 404
		const packRes = await recall("cl-1", "ca-pack", "teacher-1");
		expect(packRes.status).toBe(404);

		// Paused class assignment -> 200 (allowed!)
		const pausedRes = await recall("cl-2", "ca-paused", "teacher-1");
		expect(pausedRes.status).toBe(200);

		const [org2StillExists] = await db
			.select({ id: schema.classAssignment.id })
			.from(schema.classAssignment)
			.where(
				and(
					eq(schema.classAssignment.id, "ca-org2"),
					eq(schema.classAssignment.orgId, "org-2"),
				),
			);
		expect(org2StillExists?.id).toBe("ca-org2");
	});

	test("executes cleanly on Cloudflare D1 drizzle adapter (db.batch without SQLiteRaw errors)", async () => {
		const { client } = await createTestHarness();

		const d1Shim = {
			prepare(query: string) {
				let bound: unknown[] = [];
				const stmt = {
					bind(...params: unknown[]) {
						bound = params;
						return stmt;
					},
					async all() {
						const res = await client.execute({ sql: query, args: bound as [] });
						return {
							success: true,
							results: res.rows,
							meta: { changes: res.rowsAffected },
						};
					},
					async run() {
						const res = await client.execute({ sql: query, args: bound as [] });
						return {
							success: true,
							results: res.rows,
							meta: { changes: res.rowsAffected },
						};
					},
					async raw() {
						const res = await client.execute({ sql: query, args: bound as [] });
						return res.rows.map((row) => Object.values(row));
					},
					async first() {
						const res = await client.execute({ sql: query, args: bound as [] });
						return res.rows[0] ?? null;
					},
				};
				return stmt;
			},
			async batch(stmts: Array<{ all(): Promise<unknown> }>) {
				const out = [];
				for (const s of stmts) {
					out.push(await s.all());
				}
				return out;
			},
		};

		const d1Db = drizzleD1(d1Shim as unknown as D1Database, {
			schema,
		}) as unknown as Db;

		await d1Db.insert(schema.classAssignment).values([
			{
				id: "ca-d1",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "D1 Recall Test",
				due: "2026-10-20",
				note: "",
			},
			{
				id: "ca-d1-sub",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-writing",
				title: "D1 Submitted Test",
				due: "2026-10-21",
				note: "",
			},
		]);
		await d1Db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-d1-1",
				orgId: "org-1",
				assignmentId: "ca-d1",
				studentId: "st-1",
				submittedAt: null,
			},
			{
				id: "cat-d1-sub",
				orgId: "org-1",
				assignmentId: "ca-d1-sub",
				studentId: "st-1",
				submittedAt: "2026-10-10T01:00:00.000Z",
			},
		]);
		await d1Db.insert(schema.quizAttempt).values({
			id: "att-d1-draft",
			orgId: "org-1",
			assignmentId: "ca-d1",
			studentId: "st-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
		});
		await d1Db.insert(schema.quizAttemptAnnotation).values({
			id: "ann-d1",
			orgId: "org-1",
			attemptId: "att-d1-draft",
			startOffset: 0,
			endOffset: 3,
			note: "D1 note",
		});
		await d1Db.insert(schema.aiGradingDraft).values({
			attemptId: "att-d1-draft",
			orgId: "org-1",
			skill: "writing",
			status: "manual_pending",
			aiFeedback: "",
		});
		await d1Db.insert(schema.notificationRecord).values([
			{
				id: "nr-d1-queued",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-d1:st-1:q",
				title: "Bài tập mới",
				body: "D1 Recall Test",
				linkPath: "/learn/quizzes/ca-d1",
				refType: "class_assignment",
				refId: "ca-d1",
				channels: "in_app,email",
				recipientEmail: "st1@student.local",
				status: "queued",
			},
			{
				id: "nr-d1-sent-rev",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "assignment_published",
				eventGroup: "assignment",
				idempotencyKey: "assignment_published:ca-d1:st-1:s",
				title: "Bài tập mới",
				body: "D1 Recall Test",
				linkPath: "/learn/quizzes/ca-d1",
				refType: "class_assignment",
				refId: "ca-d1",
				channels: "in_app,email",
				recipientEmail: "st1@student.local",
				status: "sent",
			},
		]);
		await d1Db.insert(schema.quizExplanationCache).values({
			id: "qec-d1",
			scopeKey: "prompt:pr-writing",
			contentHash: "hash-d1",
			status: "ready",
			explanationsJson: '{"0":"keep"}',
		});

		const d1App = buildApp({
			getDb: () => d1Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date("2026-10-10T03:00:00.000Z"),
		});

		const res = await d1App.request("/api/classes/cl-1/assignments/ca-d1", {
			method: "DELETE",
			headers: {
				origin: TEACHER_ORIGIN,
				"x-test-user": "teacher-1",
			},
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ id: "ca-d1", deletedDraftCount: 1 });

		expect(await d1Db.select().from(schema.quizAttemptAnnotation)).toHaveLength(
			0,
		);
		expect(await d1Db.select().from(schema.aiGradingDraft)).toHaveLength(0);
		expect(await d1Db.select().from(schema.quizAttempt)).toHaveLength(0);
		const remainingNotifications = await d1Db
			.select()
			.from(schema.notificationRecord);
		expect(remainingNotifications).toHaveLength(1);
		expect(remainingNotifications[0]?.channels).toBe("email");
		expect(await d1Db.select().from(schema.quizExplanationCache)).toHaveLength(
			1,
		);

		const res409 = await d1App.request(
			"/api/classes/cl-1/assignments/ca-d1-sub",
			{
				method: "DELETE",
				headers: {
					origin: TEACHER_ORIGIN,
					"x-test-user": "teacher-1",
				},
			},
		);
		expect(res409.status).toBe(409);
	});

	test("recalling class assignment cleans up all multi-file R2 objects from quiz_attempt_media", async () => {
		const bgPromises: Promise<unknown>[] = [];
		const { db, media, recall } = await createTestHarness({
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		await db.insert(schema.classAssignment).values({
			id: "ca-spk-multi-recall",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-speaking",
			title: "Speaking Multi Recall",
			due: "2026-10-20",
			note: "",
		});
		await db.insert(schema.classAssignmentTarget).values({
			id: "cat-multi-recall",
			orgId: "org-1",
			assignmentId: "ca-spk-multi-recall",
			studentId: "st-1",
			submittedAt: null,
		});

		const keys = [
			"quiz-media/org-1/att-multi-recall/1.mp3",
			"quiz-media/org-1/att-multi-recall/2.mp3",
			"quiz-media/org-1/att-multi-recall/3.mp3",
		];
		for (const k of keys) {
			media.objects.set(k, "audio");
		}
		const now = new Date("2026-10-10T02:00:00.000Z");
		await db.insert(schema.quizAttempt).values({
			id: "att-multi-recall",
			orgId: "org-1",
			assignmentId: "ca-spk-multi-recall",
			studentId: "st-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			mediaKey: keys[0] ?? null,
		});
		await db.insert(schema.quizAttemptMedia).values(
			keys.map((k, idx) => ({
				id: `rec-m-${idx + 1}`,
				attemptId: "att-multi-recall",
				orgId: "org-1",
				position: idx + 1,
				mediaKey: k,
				mediaName: `${idx + 1}.mp3`,
				mediaType: "audio/mpeg",
				mediaSize: 5,
				uploadedAt: now,
			})),
		);

		const res = await recall("cl-1", "ca-spk-multi-recall");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			id: "ca-spk-multi-recall",
			deletedDraftCount: 1,
		});

		await Promise.all(bgPromises);
		expect(media.deletedKeys.sort()).toEqual([...keys].sort());
		expect(await db.select().from(schema.quizAttemptMedia)).toHaveLength(0);
	});
});
