import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import {
	FEEDBACK_ERROR_CODES,
	type StudentFeedbackDismissResponse,
	type StudentFeedbackPendingResponse,
	type StudentFeedbackSubmitResponse,
} from "@teacher-os/api/feedback-contracts";
import * as schema from "@teacher-os/db/schema/index";
import {
	classTable,
	enrollment,
	feedbackDispatch,
	feedbackForm,
	feedbackQuestion,
	feedbackResponse,
	feedbackResponseAnswer,
	feedbackTriggerRule,
	lesson,
	membership,
	organization,
	sessionPackage,
	student,
	user,
} from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const FOREIGN_ORIGIN = "http://evil.example";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const FULL_QUESTIONS = [
	{
		id: "q-sc",
		position: 0,
		type: "single_choice" as const,
		label: "Nhịp độ học?",
		description: "",
		required: true,
		optionsJson: JSON.stringify([
			{ id: "opt-1", label: "Phù hợp" },
			{ id: "opt-2", label: "Quá nhanh" },
		]),
		configJson: null,
	},
	{
		id: "q-mc",
		position: 1,
		type: "multiple_choice" as const,
		label: "Điểm thích?",
		description: "",
		required: true,
		optionsJson: JSON.stringify([
			{ id: "m-1", label: "Tài liệu" },
			{ id: "m-2", label: "Chữa bài" },
		]),
		configJson: null,
	},
	{
		id: "q-rate",
		position: 2,
		type: "rating" as const,
		label: "Đánh giá sao",
		description: "",
		required: true,
		optionsJson: null,
		configJson: JSON.stringify({
			minLabel: "Thấp",
			maxLabel: "Cao",
			ratingMin: 1,
			ratingMax: 5,
		}),
	},
	{
		id: "q-txt",
		position: 3,
		type: "textarea" as const,
		label: "Góp ý thêm",
		description: "",
		required: false,
		optionsJson: null,
		configJson: JSON.stringify({ placeholder: "...", maxLength: 200 }),
	},
];

describe("Student feedback API (/api/student/feedback/*) & 4 kernel attendance hooks", () => {
	let app: ServerApp;
	let db: Db;
	let nowMs = 1_750_000_000_000;
	let dropBackgroundJobs = false;
	let sessionStore: Record<string, SessionUser | null>;

	beforeEach(async () => {
		nowMs = 1_750_000_000_000;
		dropBackgroundJobs = false;
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		sessionStore = {
			"stu1-s1": {
				userId: "u-stu-1",
				userName: "Minh Anh",
				email: "stu1@test.local",
				emailVerified: true,
				role: "student",
				sessionId: "sess-stu1-1",
			},
			"stu1-s2": {
				userId: "u-stu-1",
				userName: "Minh Anh",
				email: "stu1@test.local",
				emailVerified: true,
				role: "student",
				sessionId: "sess-stu1-2",
			},
			stu2: {
				userId: "u-stu-2",
				userName: "Gia Huy",
				email: "stu2@test.local",
				emailVerified: true,
				role: "student",
				sessionId: "sess-stu2-1",
			},
			unverified: {
				userId: "u-unv",
				userName: "Unverified",
				email: "unv@test.local",
				emailVerified: false,
				role: "student",
				sessionId: "sess-unv",
			},
			teacher: {
				userId: "u-teacher",
				userName: "Cô Mỹ",
				email: "teacher@test.local",
				emailVerified: true,
				role: "teacher",
				sessionId: "sess-teacher",
			},
		};

		app = buildApp({
			getDb: () => db,
			corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (sessionStore[key] ?? null) : null;
			},
			authHandler: () => new Response("not-found", { status: 404 }),
			runInBackground: (promise) => {
				if (dropBackgroundJobs) return;
				void promise;
			},
			now: () => new Date(nowMs),
		});

		await db.insert(organization).values([
			{ id: "org-1", name: "Cô Mỹ IELTS" },
			{ id: "org-2", name: "English Hub" },
		]);
		await db.insert(user).values({
			id: "u-teacher",
			name: "Cô Mỹ",
			email: "teacher@test.local",
			role: "teacher",
		});
		await db.insert(membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "u-teacher",
			role: "teacher",
		});
		await db.insert(student).values([
			{
				id: "stu-1",
				orgId: "org-1",
				name: "Minh Anh",
				email: "stu1@test.local",
			},
			{
				id: "stu-1-org2",
				orgId: "org-2",
				name: "Minh Anh Org 2",
				email: "stu1@test.local",
			},
			{
				id: "stu-2",
				orgId: "org-1",
				name: "Gia Huy",
				email: "stu2@test.local",
			},
		]);
		await db.insert(classTable).values([
			{
				id: "cls-1",
				orgId: "org-1",
				name: "IELTS 6.5",
				type: "ielts",
				status: "active",
				schedulingMode: "auto",
				sessionsTotal: 4,
			},
			{
				id: "cls-2",
				orgId: "org-1",
				name: "IELTS Checkin",
				type: "ielts",
				status: "active",
				schedulingMode: "auto",
				sessionsTotal: 2,
			},
		]);
		await db.insert(enrollment).values([
			{
				id: "enr-1",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "stu-1",
				status: "active",
			},
			{
				id: "enr-2",
				orgId: "org-1",
				classId: "cls-2",
				studentId: "stu-1",
				status: "active",
			},
		]);
		await db.insert(sessionPackage).values([
			{
				id: "pkg-1",
				orgId: "org-1",
				studentId: "stu-1",
				enrollmentId: "enr-1",
				total: 4,
			},
			{
				id: "pkg-2",
				orgId: "org-1",
				studentId: "stu-1",
				enrollmentId: "enr-2",
				total: 2,
			},
		]);
		await db.insert(feedbackForm).values([
			{
				id: "form-skippable",
				orgId: "org-1",
				title: "Khảo sát có thể bỏ qua",
				status: "active",
				allowSkip: true,
				version: 1,
				questionCount: 4,
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				updatedByUserId: "u-adm",
				updatedByEmail: "adm@test.local",
			},
			{
				id: "form-required",
				orgId: "org-1",
				title: "Khảo sát bắt buộc",
				status: "active",
				allowSkip: false,
				version: 1,
				questionCount: 4,
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				updatedByUserId: "u-adm",
				updatedByEmail: "adm@test.local",
			},
			{
				id: "form-org2",
				orgId: "org-2",
				title: "Khảo sát Org 2",
				status: "active",
				allowSkip: true,
				version: 1,
				questionCount: 1,
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				updatedByUserId: "u-adm",
				updatedByEmail: "adm@test.local",
			},
		]);
		await db.insert(feedbackQuestion).values([
			...FULL_QUESTIONS.map((q) => ({ ...q, formId: "form-skippable" })),
			...FULL_QUESTIONS.map((q) => ({
				...q,
				id: `req-${q.id}`,
				formId: "form-required",
			})),
			{
				id: "org2-q1",
				formId: "form-org2",
				position: 0,
				type: "rating",
				label: "Rate Org 2",
				description: "",
				required: true,
				optionsJson: null,
				configJson: JSON.stringify({
					minLabel: "",
					maxLabel: "",
					ratingMin: 1,
					ratingMax: 5,
				}),
			},
		]);
	});

	async function stuReq(
		path: string,
		init?: RequestInit & { user?: string; orgId?: string },
	) {
		const user = init?.user ?? "stu1-s1";
		const orgId = init?.orgId ?? "org-1";
		const headers = new Headers(init?.headers);
		if (user !== "none") headers.set("x-test-user", user);
		if (orgId) headers.set("x-student-org-id", orgId);
		if (init?.method === "POST") {
			if (!headers.has("Origin")) headers.set("Origin", STUDENT_ORIGIN);
			if (!headers.has("Content-Type")) {
				headers.set("Content-Type", "application/json");
			}
		}
		return app.request(`/api/student/feedback${path}`, { ...init, headers });
	}

	test("enforces student auth guards, CSRF, Content-Type, 64KB bodyLimit, multi-org isolation, and anti-IDOR", async () => {
		expect((await stuReq("/pending", { user: "none" })).status).toBe(401);

		const teacherRes = await stuReq("/pending", { user: "teacher" });
		expect(teacherRes.status).toBe(403);
		expect(await teacherRes.json()).toMatchObject({
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});

		const unvRes = await stuReq("/pending", { user: "unverified" });
		expect(unvRes.status).toBe(403);
		expect(await unvRes.json()).toMatchObject({
			code: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
		});

		const wrongOrg = await stuReq("/pending", { orgId: "org-999" });
		expect(wrongOrg.status).toBe(403);
		expect(await wrongOrg.json()).toMatchObject({
			code: STUDENT_ERROR_CODES.ORG_MISMATCH,
		});

		const badOrigin = await app.request("/api/student/feedback/d-1/dismiss", {
			method: "POST",
			headers: {
				"x-test-user": "stu1-s1",
				"x-student-org-id": "org-1",
				Origin: FOREIGN_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ scope: "session" }),
		});
		expect(badOrigin.status).toBe(403);

		const badCt = await app.request("/api/student/feedback/d-1/dismiss", {
			method: "POST",
			headers: {
				"x-test-user": "stu1-s1",
				"x-student-org-id": "org-1",
				Origin: STUDENT_ORIGIN,
				"Content-Type": "text/plain",
			},
			body: "{}",
		});
		expect(badCt.status).toBe(415);

		const huge = await stuReq("/d-1/submit", {
			method: "POST",
			body: JSON.stringify({
				formVersion: 1,
				answers: [
					{
						questionId: "q-txt",
						type: "textarea",
						text: "x".repeat(66 * 1024),
					},
				],
			}),
		});
		expect(huge.status).toBe(413);

		// Multi-org isolation & IDOR
		await db.insert(feedbackDispatch).values([
			{
				id: "d-org1-stu1",
				orgId: "org-1",
				formId: "form-skippable",
				studentId: "stu-1",
				source: "manual",
				manualDedupeKey: "manual:form-skippable:stu-1:direct",
				status: "pending",
			},
			{
				id: "d-org2-stu1",
				orgId: "org-2",
				formId: "form-org2",
				studentId: "stu-1-org2",
				source: "manual",
				manualDedupeKey: "manual:form-org2:stu-1-org2:direct",
				status: "pending",
			},
			{
				id: "d-org1-stu2",
				orgId: "org-1",
				formId: "form-skippable",
				studentId: "stu-2",
				source: "manual",
				manualDedupeKey: "manual:form-skippable:stu-2:direct",
				status: "pending",
			},
		]);

		const org1Queue = (await (
			await stuReq("/pending", { orgId: "org-1" })
		).json()) as StudentFeedbackPendingResponse;
		expect(org1Queue.orgName).toBe("Cô Mỹ IELTS");
		expect(org1Queue.items.map((i) => i.dispatchId)).toEqual(["d-org1-stu1"]);

		const org2Queue = (await (
			await stuReq("/pending", { orgId: "org-2" })
		).json()) as StudentFeedbackPendingResponse;
		expect(org2Queue.orgName).toBe("English Hub");
		expect(org2Queue.items.map((i) => i.dispatchId)).toEqual(["d-org2-stu1"]);

		// IDOR: stu1 on org-1 cannot dismiss stu2's dispatch or org-2's dispatch -> 404
		const idorOtherStudent = await stuReq("/d-org1-stu2/dismiss", {
			method: "POST",
			orgId: "org-1",
			body: JSON.stringify({ scope: "session" }),
		});
		expect(idorOtherStudent.status).toBe(404);

		const idorOtherOrg = await stuReq("/d-org2-stu1/dismiss", {
			method: "POST",
			orgId: "org-1",
			body: JSON.stringify({ scope: "session" }),
		});
		expect(idorOtherOrg.status).toBe(404);
	});

	test("queue orders manual before auto (FIFO), deferring moves the queue to deferredItems for that session only, and permanent skip is always refused", async () => {
		await db.insert(feedbackDispatch).values([
			{
				id: "d-auto-old",
				orgId: "org-1",
				formId: "form-skippable",
				studentId: "stu-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				source: "auto",
				autoDedupeKey: "auto:r1:enr-1",
				status: "pending",
				createdAt: new Date(nowMs - 10_000),
			},
			{
				id: "d-manual-req",
				orgId: "org-1",
				formId: "form-required",
				studentId: "stu-1",
				source: "manual",
				manualDedupeKey: "manual:form-required:stu-1:direct",
				status: "pending",
				createdAt: new Date(nowMs - 5_000),
			},
			{
				id: "d-manual-skip",
				orgId: "org-1",
				formId: "form-skippable",
				studentId: "stu-1",
				source: "manual",
				manualDedupeKey: "manual:form-skippable:stu-1:direct",
				status: "pending",
				createdAt: new Date(nowMs - 1_000),
			},
		]);

		const res1 = await stuReq("/pending");
		expect(res1.status).toBe(200);
		expect(res1.headers.get("cache-control")).toBe("no-store");
		const q1 = (await res1.json()) as StudentFeedbackPendingResponse;
		expect(q1.sessionKey).toBe("sess-stu1-1");
		expect(q1.items.map((i) => i.dispatchId)).toEqual([
			"d-manual-req",
			"d-manual-skip",
			"d-auto-old",
		]);
		expect(q1.deferredItems).toEqual([]);
		// Forms stored with allow_skip=true are mandatory for students too.
		expect(q1.items.map((i) => i.form.allowSkip)).toEqual([
			false,
			false,
			false,
		]);

		// Permanent skip is refused whatever the stored allow_skip value is.
		for (const dispatchId of ["d-manual-req", "d-manual-skip"]) {
			const permBlocked = await stuReq(`/${dispatchId}/dismiss`, {
				method: "POST",
				body: JSON.stringify({ scope: "permanent" }),
			});
			expect(permBlocked.status).toBe(403);
			expect(await permBlocked.json()).toMatchObject({
				code: FEEDBACK_ERROR_CODES.SKIP_NOT_ALLOWED,
			});
			const [row] = await db
				.select({ status: feedbackDispatch.status })
				.from(feedbackDispatch)
				.where(eq(feedbackDispatch.id, dispatchId));
			expect(row?.status).toBe("pending");
		}

		// scope="session" ("Để sau") defers ALL pending dispatches of this student
		// in this org for the current session.
		const snoozeRes = await stuReq("/d-manual-req/dismiss", {
			method: "POST",
			body: JSON.stringify({ scope: "session" }),
		});
		expect(snoozeRes.status).toBe(200);
		expect((await snoozeRes.json()) as StudentFeedbackDismissResponse).toEqual({
			ok: true,
			dispatchId: "d-manual-req",
			scope: "session",
			status: "pending",
		});

		// Same session -> entire queue snoozed!
		const qSameSess = (await (
			await stuReq("/pending", { user: "stu1-s1" })
		).json()) as StudentFeedbackPendingResponse;
		expect(qSameSess.items).toHaveLength(0);
		// ...but they stay reachable so the overview card can reopen them.
		expect(qSameSess.deferredItems?.map((i) => i.dispatchId)).toEqual([
			"d-manual-req",
			"d-manual-skip",
			"d-auto-old",
		]);
		expect(qSameSess.deferredItems?.[0]?.form.questions).toHaveLength(4);

		// New login sessionId -> entire queue immediately visible again!
		const qNewSess = (await (
			await stuReq("/pending", { user: "stu1-s2" })
		).json()) as StudentFeedbackPendingResponse;
		expect(qNewSess.sessionKey).toBe("sess-stu1-2");
		expect(qNewSess.items.map((i) => i.dispatchId)).toEqual([
			"d-manual-req",
			"d-manual-skip",
			"d-auto-old",
		]);
		expect(qNewSess.deferredItems).toEqual([]);
	});

	test("a full page of deferred surveys never hides a survey that arrived later", async () => {
		await db.insert(feedbackDispatch).values([
			...Array.from({ length: 10 }, (_, i) => ({
				id: `d-deferred-${i}`,
				orgId: "org-1",
				formId: "form-required",
				studentId: "stu-1",
				source: "manual" as const,
				manualDedupeKey: `manual:deferred:${i}`,
				status: "pending" as const,
				snoozedSessionId: "sess-stu1-1",
				snoozedAt: new Date(nowMs - 1_000),
				createdAt: new Date(nowMs - 60_000 + i),
			})),
			{
				id: "d-fresh",
				orgId: "org-1",
				formId: "form-required",
				studentId: "stu-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				source: "auto",
				autoDedupeKey: "auto:fresh:enr-1",
				status: "pending",
				createdAt: new Date(nowMs),
			},
		]);

		const body = (await (
			await stuReq("/pending")
		).json()) as StudentFeedbackPendingResponse;
		expect(body.items.map((i) => i.dispatchId)).toEqual(["d-fresh"]);
		expect(body.deferredItems).toHaveLength(9);
	});

	test("refuses a submission without any answer, even when every question is optional", async () => {
		await db
			.update(feedbackQuestion)
			.set({ required: false })
			.where(eq(feedbackQuestion.formId, "form-skippable"));
		await db.insert(feedbackDispatch).values({
			id: "d-empty",
			orgId: "org-1",
			formId: "form-skippable",
			studentId: "stu-1",
			source: "manual",
			manualDedupeKey: "manual:form-skippable:stu-1:empty",
			status: "pending",
		});

		const empty = await stuReq("/d-empty/submit", {
			method: "POST",
			body: JSON.stringify({ formVersion: 1, answers: [] }),
		});
		expect(empty.status).toBe(422);
		expect(await empty.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
		});
		const [row] = await db
			.select({ status: feedbackDispatch.status })
			.from(feedbackDispatch)
			.where(eq(feedbackDispatch.id, "d-empty"));
		expect(row?.status).toBe("pending");
	});

	test("submit validates required fields, optionIds, maxLength, version drift, and handles concurrent double-submit (1x201 + 1x409)", async () => {
		await db.insert(feedbackDispatch).values({
			id: "d-sub",
			orgId: "org-1",
			formId: "form-skippable",
			studentId: "stu-1",
			classId: "cls-1",
			enrollmentId: "enr-1",
			source: "manual",
			manualDedupeKey: "manual:form-skippable:stu-1:cls-1",
			status: "pending",
		});

		// Missing required question -> 422
		const missingReq = await stuReq("/d-sub/submit", {
			method: "POST",
			body: JSON.stringify({
				formVersion: 1,
				answers: [
					{ questionId: "q-sc", type: "single_choice", optionId: "opt-1" },
				],
			}),
		});
		expect(missingReq.status).toBe(422);
		expect(await missingReq.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.REQUIRED_QUESTION_MISSING,
		});

		// Unknown optionId -> 400
		const badOpt = await stuReq("/d-sub/submit", {
			method: "POST",
			body: JSON.stringify({
				formVersion: 1,
				answers: [
					{ questionId: "q-sc", type: "single_choice", optionId: "opt-fake" },
					{ questionId: "q-mc", type: "multiple_choice", optionIds: ["m-1"] },
					{ questionId: "q-rate", type: "rating", rating: 5 },
				],
			}),
		});
		expect(badOpt.status).toBe(400);
		expect(await badOpt.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
		});

		// Textarea > question maxLength (200) -> 400
		const tooLongTxt = await stuReq("/d-sub/submit", {
			method: "POST",
			body: JSON.stringify({
				formVersion: 1,
				answers: [
					{ questionId: "q-sc", type: "single_choice", optionId: "opt-1" },
					{ questionId: "q-mc", type: "multiple_choice", optionIds: ["m-1"] },
					{ questionId: "q-rate", type: "rating", rating: 5 },
					{ questionId: "q-txt", type: "textarea", text: "a".repeat(201) },
				],
			}),
		});
		expect(tooLongTxt.status).toBe(400);

		// Version drift -> 409 FORM_VERSION_CHANGED
		const staleVer = await stuReq("/d-sub/submit", {
			method: "POST",
			body: JSON.stringify({
				formVersion: 99,
				answers: [
					{ questionId: "q-sc", type: "single_choice", optionId: "opt-1" },
					{ questionId: "q-mc", type: "multiple_choice", optionIds: ["m-1"] },
					{ questionId: "q-rate", type: "rating", rating: 5 },
				],
			}),
		});
		expect(staleVer.status).toBe(409);
		expect(await staleVer.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.FORM_VERSION_CHANGED,
			latestFormVersion: 1,
		});

		// Concurrent double-submit race -> 1 x 201 and 1 x 409
		const validBody = JSON.stringify({
			formVersion: 1,
			answers: [
				{ questionId: "q-sc", type: "single_choice", optionId: "opt-1" },
				{
					questionId: "q-mc",
					type: "multiple_choice",
					optionIds: ["m-1", "m-2"],
				},
				{ questionId: "q-rate", type: "rating", rating: 5 },
				{ questionId: "q-txt", type: "textarea", text: "Rất hài lòng" },
			],
		});
		const [rA, rB] = await Promise.all([
			stuReq("/d-sub/submit", { method: "POST", body: validBody }),
			stuReq("/d-sub/submit", { method: "POST", body: validBody }),
		]);
		const statuses = [rA.status, rB.status].sort((a, b) => a - b);
		expect(statuses).toEqual([201, 409]);

		const winner = rA.status === 201 ? rA : rB;
		const winJson = (await winner.json()) as StudentFeedbackSubmitResponse;
		expect(winJson.submitted).toBe(true);

		const responses = await db.select().from(feedbackResponse);
		expect(responses).toHaveLength(1);
		const answerRows = await db
			.select()
			.from(feedbackResponseAnswer)
			.where(eq(feedbackResponseAnswer.responseId, responses[0]?.id ?? ""));
		expect(answerRows).toHaveLength(4);
	});

	test("end-to-end auto-trigger across all 4 kernel attendance/check-in endpoints, reversal, and Layer 2 reconcile", async () => {
		nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
		const ruleTime = nowMs;
		await db.insert(feedbackTriggerRule).values([
			{
				id: "rule-m3",
				formId: "form-skippable",
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "class",
				orgId: "org-1",
				classId: "cls-1",
				classType: null,
				uniquenessKey:
					"form-skippable:class:org-1:cls-1:all:session_milestone:3",
				enabled: true,
				effectiveFrom: new Date(ruleTime),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
			},
			{
				id: "rule-m1-c2",
				formId: "form-required",
				triggerType: "session_milestone",
				milestoneSessionNumber: 1,
				scope: "class",
				orgId: "org-1",
				classId: "cls-2",
				classType: null,
				uniquenessKey:
					"form-required:class:org-1:cls-2:all:session_milestone:1",
				enabled: true,
				effectiveFrom: new Date(ruleTime),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
			},
		]);

		await db.insert(lesson).values([
			{
				id: "l-1",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-01",
				status: "upcoming",
			},
			{
				id: "l-2",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 3,
				time: "19:00",
				dur: 90,
				date: "2026-12-03",
				status: "upcoming",
			},
			{
				id: "l-3",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 5,
				time: "19:00",
				dur: 90,
				date: "2026-12-05",
				status: "upcoming",
			},
			{
				id: "l-4",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-08",
				status: "upcoming",
			},
			{
				id: "l-c2-1",
				orgId: "org-1",
				classId: "cls-2",
				enrollmentId: "enr-2",
				day: 2,
				time: "19:00",
				dur: 90,
				date: "2026-12-02",
				status: "upcoming",
			},
			{
				id: "l-c2-2",
				orgId: "org-1",
				classId: "cls-2",
				enrollmentId: "enr-2",
				day: 4,
				time: "19:00",
				dur: 90,
				date: "2026-12-04",
				status: "upcoming",
			},
		]);

		const teacherHeaders = {
			"x-test-user": "teacher",
			Origin: TEACHER_ORIGIN,
			"Content-Type": "application/json",
		};

		// 1) PUT /api/classes/:id/sessions/:date/attendance for l-1
		nowMs += 1_000;
		const att1 = await app.request(
			"/api/classes/cls-1/sessions/2026-12-01/attendance",
			{
				method: "PUT",
				headers: teacherHeaders,
				body: JSON.stringify({
					entries: [{ lessonId: "l-1", attendance: "present", note: "" }],
				}),
			},
		);
		expect(att1.status).toBe(200);

		// 2) PUT /api/lessons/:id/attendance for l-2
		nowMs += 1_000;
		const att2 = await app.request("/api/lessons/l-2/attendance", {
			method: "PUT",
			headers: teacherHeaders,
			body: JSON.stringify({ attendance: "late", note: "Trễ 5p" }),
		});
		expect(att2.status).toBe(200);

		// Still 2 completed -> no pending dispatch yet
		let pending = (await (
			await stuReq("/pending")
		).json()) as StudentFeedbackPendingResponse;
		expect(pending.items).toHaveLength(0);

		// 3) POST /api/classes/:id/sessions/:date/check-in for l-3 (completes 3rd session!)
		nowMs += 1_000;
		const chk1 = await app.request(
			"/api/classes/cls-1/sessions/2026-12-05/check-in",
			{
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({}),
			},
		);
		expect(chk1.status).toBe(200);

		// Wait a tick for runInBackground hook
		await new Promise((r) => setTimeout(r, 25));

		pending = (await (
			await stuReq("/pending")
		).json()) as StudentFeedbackPendingResponse;
		expect(pending.items).toHaveLength(1);
		expect(pending.items[0]?.triggerContext).toMatchObject({
			triggerType: "session_milestone",
			milestoneSessionNumber: 3,
			className: "IELTS 6.5",
			orgName: "Cô Mỹ IELTS",
		});

		// Teacher reverts l-3 to excused -> auto+pending dispatch removed!
		nowMs += 1_000;
		const rev = await app.request("/api/lessons/l-3/attendance", {
			method: "PUT",
			headers: teacherHeaders,
			body: JSON.stringify({ attendance: "excused", note: "Nghỉ có phép" }),
		});
		expect(rev.status).toBe(200);
		await new Promise((r) => setTimeout(r, 25));

		pending = (await (
			await stuReq("/pending")
		).json()) as StudentFeedbackPendingResponse;
		expect(pending.items).toHaveLength(0);

		// 4) POST /api/lessons/:id/check-in on l-c2-1 with background hook dropped -> Layer 2 reconcile catches it!
		dropBackgroundJobs = true;
		nowMs += 1_000;
		const chk2 = await app.request("/api/lessons/l-c2-1/check-in", {
			method: "POST",
			headers: teacherHeaders,
			body: JSON.stringify({}),
		});
		expect(chk2.status).toBe(200);

		// Before GET /pending, DB has 0 dispatches for cls-2
		expect(
			await db
				.select()
				.from(feedbackDispatch)
				.where(eq(feedbackDispatch.classId, "cls-2")),
		).toHaveLength(0);

		// GET /pending triggers Layer 2 reconcile automatically
		pending = (await (
			await stuReq("/pending")
		).json()) as StudentFeedbackPendingResponse;
		expect(pending.items).toHaveLength(1);
		expect(pending.items[0]?.classId).toBe("cls-2");
		expect(pending.items[0]?.triggerContext).toMatchObject({
			triggerType: "session_milestone",
			milestoneSessionNumber: 1,
		});
	});
});
