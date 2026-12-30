import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	type AdminFeedbackBatchView,
	type AdminFeedbackFormDetail,
	type AdminFeedbackManualDryRunPreview,
	type AdminFeedbackResponseListItem,
	type AdminFeedbackRuleBatchCreateResponse,
	type AdminFeedbackRuleView,
	type AdminFeedbackSummaryResponse,
	FEEDBACK_ERROR_CODES,
} from "@teacher-os/api/feedback-contracts";
import * as schema from "@teacher-os/db/schema/index";
import {
	classTable,
	enrollment,
	feedbackDispatch,
	feedbackResponse,
	feedbackResponseAnswer,
	lesson,
	organization,
	student,
} from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { reconcileStudentAutoFeedbackDispatches } from "../lib/feedback/trigger-engine";
import type { SessionUser } from "../session";

const ADMIN_ORIGIN = "http://localhost:8004";
const FOREIGN_ORIGIN = "http://localhost:8001";
const ADMIN_EMAILS = ["root@test.local"];
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const SESSIONS: Record<string, SessionUser | null> = {
	admin: {
		userId: "u-admin",
		userName: "Root Admin",
		email: "root@test.local",
		emailVerified: true,
		role: "admin",
		sessionId: "sess-admin-1",
	},
	"admin-unverified": {
		userId: "u-admin-unv",
		userName: "Unverified",
		email: "root@test.local",
		emailVerified: false,
		role: "admin",
	},
	"admin-outsider": {
		userId: "u-admin-out",
		userName: "Outsider",
		email: "outsider@test.local",
		emailVerified: true,
		role: "admin",
	},
	teacher: {
		userId: "u-teacher",
		userName: "Teacher",
		email: "teacher@test.local",
		emailVerified: true,
		role: "teacher",
	},
	student: {
		userId: "u-student",
		userName: "Student",
		email: "student1@test.local",
		emailVerified: true,
		role: "student",
	},
};

const BASE_QUESTIONS = [
	{
		id: "q-sc",
		type: "single_choice" as const,
		label: "Nhịp độ buổi học?",
		description: "",
		required: true,
		options: [
			{ id: "o-fast", label: "Nhanh" },
			{ id: "o-ok", label: "Vừa phải" },
		],
	},
	{
		id: "q-mc",
		type: "multiple_choice" as const,
		label: "Điểm bạn thích?",
		description: "",
		required: false,
		options: [
			{ id: "m-1", label: "Tài liệu" },
			{ id: "m-2", label: "Chữa bài" },
			{ id: "m-3", label: "Tương tác" },
		],
	},
	{
		id: "q-rate",
		type: "rating" as const,
		label: "Đánh giá tổng quan",
		minLabel: "Thấp",
		maxLabel: "Cao",
	},
	{
		id: "q-txt",
		type: "textarea" as const,
		label: "Góp ý chi tiết",
		required: false,
		placeholder: "Viết tại đây",
		maxLength: 500,
	},
];

describe("Admin feedback API (/api/admin/feedback/*)", () => {
	let app: ServerApp;
	let db: Db;
	let nowMs = 1_750_000_000_000;

	beforeEach(async () => {
		nowMs = 1_750_000_000_000;
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		app = buildApp({
			getDb: () => db,
			corsOrigin: [ADMIN_ORIGIN, FOREIGN_ORIGIN],
			adminOrigins: [ADMIN_ORIGIN],
			adminEmails: ADMIN_EMAILS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			authHandler: () => new Response("not-found", { status: 404 }),
			now: () => new Date(nowMs),
		});

		await db.insert(organization).values([
			{ id: "org-1", name: "Cô Mỹ IELTS" },
			{ id: "org-2", name: "English Hub" },
		]);
		await db.insert(classTable).values([
			{
				id: "cls-1",
				orgId: "org-1",
				name: "IELTS 6.5 K1",
				type: "ielts",
				status: "active",
				schedulingMode: "auto",
				sessionsTotal: 20,
			},
			{
				id: "cls-2",
				orgId: "org-1",
				name: "Giao tiếp A1",
				type: "communication",
				status: "active",
				schedulingMode: "auto",
				sessionsTotal: 12,
			},
			{
				id: "cls-org2",
				orgId: "org-2",
				name: "IELTS Hub",
				type: "ielts",
				status: "active",
				schedulingMode: "auto",
				sessionsTotal: 10,
			},
		]);
		await db.insert(student).values([
			{
				id: "stu-1",
				orgId: "org-1",
				name: "Nguyễn Minh Anh",
				email: "minhanh@test.local",
				phone: "0901111111",
			},
			{
				id: "stu-2",
				orgId: "org-1",
				name: "Trần Gia Huy",
				email: "giahuy@test.local",
				phone: "0902222222",
			},
			{
				id: "stu-removed",
				orgId: "org-1",
				name: "Học viên nghỉ",
				email: "removed@test.local",
			},
			{
				id: "demo-student:org-1",
				orgId: "org-1",
				name: "Demo Student",
				email: "demo@test.local",
			},
			{
				id: "stu-org2",
				orgId: "org-2",
				name: "Học viên Org 2",
				email: "org2@test.local",
			},
		]);
		await db.insert(enrollment).values([
			{
				id: "enr-1a",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "stu-1",
				status: "active",
			},
			{
				id: "enr-1b",
				orgId: "org-1",
				classId: "cls-2",
				studentId: "stu-1",
				status: "active",
			},
			{
				id: "enr-2a",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "stu-2",
				status: "active",
			},
			{
				id: "enr-rem",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "stu-removed",
				status: "removed",
			},
			{
				id: "enr-demo",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "demo-student:org-1",
				status: "active",
			},
			{
				id: "enr-org2",
				orgId: "org-2",
				classId: "cls-org2",
				studentId: "stu-org2",
				status: "active",
			},
		]);
	});

	async function adminReq(
		path: string,
		init?: RequestInit & { user?: string },
	) {
		const user = init?.user ?? "admin";
		const headers = new Headers(init?.headers);
		if (user !== "none") headers.set("x-test-user", user);
		if (init?.method && init.method !== "GET" && init.method !== "HEAD") {
			if (!headers.has("Origin")) headers.set("Origin", ADMIN_ORIGIN);
			if (init.method !== "DELETE" && !headers.has("Content-Type")) {
				headers.set("Content-Type", "application/json");
			}
		}
		return app.request(`/api/admin/feedback${path}`, { ...init, headers });
	}

	test("enforces RBAC (401/403), CSRF origin, Content-Type (415), and 128KB bodyLimit (413)", async () => {
		expect((await adminReq("/forms", { user: "none" })).status).toBe(401);

		for (const u of [
			"teacher",
			"student",
			"admin-unverified",
			"admin-outsider",
		]) {
			const res = await adminReq("/forms", { user: u });
			expect(res.status, u).toBe(403);
			expect((await res.json()) as { code: string }).toMatchObject({
				code: ACCOUNT_ERROR_CODES.NOT_ADMIN,
			});
		}

		// CSRF origin check
		const badOrigin = await app.request("/api/admin/feedback/forms", {
			method: "POST",
			headers: {
				"x-test-user": "admin",
				Origin: FOREIGN_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ title: "T", status: "draft", questions: [] }),
		});
		expect(badOrigin.status).toBe(403);

		// Missing JSON content-type
		const badCt = await app.request("/api/admin/feedback/forms", {
			method: "POST",
			headers: {
				"x-test-user": "admin",
				Origin: ADMIN_ORIGIN,
				"Content-Type": "text/plain",
			},
			body: "{}",
		});
		expect(badCt.status).toBe(415);

		// > 128 KB payload
		const huge = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				title: "Big",
				description: "x".repeat(130 * 1024),
				status: "draft",
				questions: [],
			}),
		});
		expect(huge.status).toBe(413);
	});

	test("CRUD forms, 0-question draft vs 422 active empty, duplicate, version conflict, question type lock, archive atomic cancel, and delete protection", async () => {
		// Create active with 0 questions -> 422 FEEDBACK_FORM_EMPTY_QUESTIONS
		const emptyActive = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				title: "Active rỗng",
				status: "active",
				questions: [],
			}),
		});
		expect(emptyActive.status).toBe(422);
		expect(await emptyActive.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.FORM_EMPTY_QUESTIONS,
		});

		// Create draft with 0 questions -> 201
		const draftRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Khảo sát buổi 3",
				description: "Mô tả",
				allowSkip: true,
				status: "draft",
				questions: [],
			}),
		});
		expect(draftRes.status).toBe(201);
		const { form: draftForm } = (await draftRes.json()) as {
			form: AdminFeedbackFormDetail;
		};
		expect(draftForm.status).toBe("draft");
		expect(draftForm.questionCount).toBe(0);

		// Activate draft with 0 questions -> 422
		const activateEmpty = await adminReq(`/forms/${draftForm.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "active" }),
		});
		expect(activateEmpty.status).toBe(422);
		expect(await activateEmpty.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.FORM_EMPTY_QUESTIONS,
		});

		// Update draft with 4 questions -> version 2
		const updRes = await adminReq(`/forms/${draftForm.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 1,
				orgId: "org-1",
				title: "Khảo sát buổi 3 v2",
				description: "Mô tả mới",
				allowSkip: true,
				questions: BASE_QUESTIONS,
			}),
		});
		expect(updRes.status).toBe(200);
		const { form: v2Form } = (await updRes.json()) as {
			form: AdminFeedbackFormDetail;
		};
		expect(v2Form.version).toBe(2);
		expect(v2Form.questions).toHaveLength(4);

		// Stale expectedVersion -> 409 FEEDBACK_FORM_VERSION_CONFLICT
		const conflictRes = await adminReq(`/forms/${draftForm.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 1,
				orgId: "org-1",
				title: "Stale",
				allowSkip: true,
				questions: BASE_QUESTIONS,
			}),
		});
		expect(conflictRes.status).toBe(409);
		expect(await conflictRes.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.FORM_VERSION_CONFLICT,
			latestVersion: 2,
		});

		// Duplicate form
		const dupRes = await adminReq(`/forms/${draftForm.id}/duplicate`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		expect(dupRes.status).toBe(201);
		const { form: dupForm } = (await dupRes.json()) as {
			form: AdminFeedbackFormDetail;
		};
		expect(dupForm.id).not.toBe(draftForm.id);
		expect(dupForm.status).toBe("draft");
		expect(dupForm.version).toBe(1);
		expect(dupForm.title).toBe("Khảo sát buổi 3 v2 (Bản sao)");
		expect(dupForm.questions[0]?.id).not.toBe(v2Form.questions[0]?.id);

		// Delete unused duplicated form -> 200
		const delDup = await adminReq(`/forms/${dupForm.id}`, {
			method: "DELETE",
		});
		expect(delDup.status).toBe(200);

		// Activate v2Form
		const actRes = await adminReq(`/forms/${draftForm.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "active" }),
		});
		expect(actRes.status).toBe(200);

		// Add rule + pending dispatch + submitted response
		const ruleRes = await adminReq(`/forms/${draftForm.id}/rules`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "org",
				orgId: "org-1",
				classId: null,
				enabled: true,
			}),
		});
		expect(ruleRes.status).toBe(201);

		await db.insert(feedbackDispatch).values([
			{
				id: "d-pending",
				orgId: "org-1",
				formId: draftForm.id,
				studentId: "stu-1",
				source: "manual",
				manualDedupeKey: `manual:${draftForm.id}:stu-1:direct`,
				status: "pending",
			},
			{
				id: "d-sub",
				orgId: "org-1",
				formId: draftForm.id,
				studentId: "stu-2",
				source: "manual",
				manualDedupeKey: `manual:${draftForm.id}:stu-2:direct`,
				status: "submitted",
				submittedAt: new Date(nowMs),
			},
		]);
		await db.insert(feedbackResponse).values({
			id: "resp-lock",
			dispatchId: "d-sub",
			orgId: "org-1",
			formId: draftForm.id,
			formVersion: 2,
			studentId: "stu-2",
			source: "manual",
			formSnapshotJson: JSON.stringify({
				id: draftForm.id,
				version: 2,
				title: v2Form.title,
				description: v2Form.description,
				allowSkip: true,
				questions: v2Form.questions,
			}),
			answersJson: JSON.stringify([
				{ questionId: "q-rate", type: "rating", rating: 5 },
			]),
			submittedAt: new Date(nowMs),
		});

		// Lock question type change after response exists -> 409 FEEDBACK_QUESTION_TYPE_LOCKED
		const lockRes = await adminReq(`/forms/${draftForm.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 2,
				orgId: "org-1",
				title: "Đổi type bị chặn",
				allowSkip: true,
				questions: [
					{
						id: "q-sc",
						type: "textarea",
						label: "Đổi từ single_choice sang textarea",
					},
				],
			}),
		});
		expect(lockRes.status).toBe(409);
		expect(await lockRes.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.FORM_QUESTION_TYPE_LOCKED,
		});

		// Delete form in use -> 409 FEEDBACK_FORM_IN_USE
		const delInUse = await adminReq(`/forms/${draftForm.id}`, {
			method: "DELETE",
		});
		expect(delInUse.status).toBe(409);
		expect(await delInUse.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.FORM_IN_USE,
		});

		// Archive form -> atomically disables rules AND cancels pending dispatches
		nowMs += 5_000;
		const archiveRes = await adminReq(`/forms/${draftForm.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "archived" }),
		});
		expect(archiveRes.status).toBe(200);
		const archivedDetail = (
			(await archiveRes.json()) as {
				form: AdminFeedbackFormDetail;
			}
		).form;
		expect(archivedDetail.status).toBe("archived");
		expect(archivedDetail.activeRuleCount).toBe(0);
		expect(archivedDetail.pendingDispatchCount).toBe(0);
		expect(archivedDetail.cancelledCount).toBe(1);
		expect(archivedDetail.totalDispatches).toBe(1); // excludes cancelled

		const rulesAfterArchive = await adminReq(`/forms/${draftForm.id}/rules`);
		const { rules } = (await rulesAfterArchive.json()) as {
			rules: AdminFeedbackRuleView[];
		};
		expect(rules[0]?.enabled).toBe(false);

		const [pendingRow] = await db
			.select()
			.from(feedbackDispatch)
			.where(eq(feedbackDispatch.id, "d-pending"));
		expect(pendingRow?.status).toBe("cancelled");
		expect(pendingRow?.cancelledAt).not.toBeNull();

		// Restore archived -> active does NOT re-enable rules or pending dispatches
		const restoreRes = await adminReq(`/forms/${draftForm.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "active" }),
		});
		expect(restoreRes.status).toBe(200);
		const restoredDetail = (
			(await restoreRes.json()) as {
				form: AdminFeedbackFormDetail;
			}
		).form;
		expect(restoredDetail.activeRuleCount).toBe(0);
		expect(restoredDetail.pendingDispatchCount).toBe(0);
	});

	test("batch rules creation, classType support, PATCH reset effectiveFrom, and target pickers", async () => {
		const formRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form Rules",
				status: "active",
				questions: BASE_QUESTIONS,
			}),
		});
		const { form } = (await formRes.json()) as {
			form: AdminFeedbackFormDetail;
		};

		// Batch create 2 milestones x 2 classTypes = 4 rules
		const batch1 = await adminReq(`/forms/${form.id}/rules/batch`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumbers: [3, 20],
				scopeType: "class_type",
				orgId: "org-1",
				classTypes: ["ielts", "communication"],
			}),
		});
		expect(batch1.status).toBe(201);
		const b1Body =
			(await batch1.json()) as AdminFeedbackRuleBatchCreateResponse;
		expect(b1Body.createdCount).toBe(4);
		expect(b1Body.skippedDuplicateCount).toBe(0);

		// Batch overlapping: 20 (dup x2) + 10 (new x2) -> creates 2, skips 2
		const batch2 = await adminReq(`/forms/${form.id}/rules/batch`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumbers: [10, 20],
				scopeType: "class_type",
				orgId: "org-1",
				classTypes: ["ielts", "communication"],
			}),
		});
		expect(batch2.status).toBe(201);
		const b2Body =
			(await batch2.json()) as AdminFeedbackRuleBatchCreateResponse;
		expect(b2Body.createdCount).toBe(2);
		expect(b2Body.skippedDuplicateCount).toBe(2);

		// All duplicates -> 409 FEEDBACK_RULE_DUPLICATE
		const batchDup = await adminReq(`/forms/${form.id}/rules/batch`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumbers: [3],
				scopeType: "class_type",
				orgId: "org-1",
				classTypes: ["ielts"],
			}),
		});
		expect(batchDup.status).toBe(409);
		expect(await batchDup.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.RULE_DUPLICATE,
		});

		// Cross-org class rejected -> 400 FEEDBACK_ORG_SCOPE_MISMATCH
		const crossOrgBatch = await adminReq(`/forms/${form.id}/rules/batch`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "course_end",
				scopeType: "specific_classes",
				orgId: "org-1",
				classIds: ["cls-org2"],
			}),
		});
		expect(crossOrgBatch.status).toBe(400);
		expect(await crossOrgBatch.json()).toMatchObject({
			code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
		});

		// PATCH toggle off then on -> resets effectiveFrom
		const targetRuleId = b1Body.rules[0]?.id ?? "";
		const t1 = new Date(nowMs).toISOString();
		expect(b1Body.rules[0]?.effectiveFrom).toBe(t1);

		nowMs += 10_000;
		const offRes = await adminReq(`/rules/${targetRuleId}`, {
			method: "PATCH",
			body: JSON.stringify({ enabled: false }),
		});
		expect(offRes.status).toBe(200);
		expect(
			((await offRes.json()) as { rule: AdminFeedbackRuleView }).rule
				.effectiveFrom,
		).toBe(t1);

		nowMs += 10_000;
		const onRes = await adminReq(`/rules/${targetRuleId}`, {
			method: "PATCH",
			body: JSON.stringify({ enabled: true }),
		});
		expect(onRes.status).toBe(200);
		expect(
			((await onRes.json()) as { rule: AdminFeedbackRuleView }).rule
				.effectiveFrom,
		).toBe(new Date(nowMs).toISOString());

		// Target pickers exclude demo-student:% and show orgName + activeStudentCount
		const orgsRes = await adminReq("/targets/orgs");
		const orgsBody = (await orgsRes.json()) as {
			items: Array<{ id: string; activeStudentCount: number }>;
		};
		expect(
			orgsBody.items.find((o) => o.id === "org-1")?.activeStudentCount,
		).toBe(3);

		const classesRes = await adminReq("/targets/classes?orgId=org-1");
		const classesBody = (await classesRes.json()) as {
			items: Array<{
				id: string;
				orgName: string;
				activeStudentCount: number;
			}>;
		};
		expect(classesBody.items.find((c) => c.id === "cls-1")?.orgName).toBe(
			"Cô Mỹ IELTS",
		);
		// cls-1 has stu-1, stu-2 active; stu-removed & demo-student excluded -> 2
		expect(
			classesBody.items.find((c) => c.id === "cls-1")?.activeStudentCount,
		).toBe(2);

		const studentsRes = await adminReq("/targets/students?orgId=org-1");
		const studentsBody = (await studentsRes.json()) as {
			items: Array<{ id: string; activeClasses: Array<{ id: string }> }>;
		};
		expect(
			studentsBody.items.some((s) => s.id.startsWith("demo-student:")),
		).toBe(false);
		expect(
			studentsBody.items.find((s) => s.id === "stu-1")?.activeClasses,
		).toHaveLength(2);
	});

	test("a shared form cannot be aimed at a center, by rule or by hand", async () => {
		const createForm = async (orgId: string | null) => {
			const res = await adminReq("/forms", {
				method: "POST",
				body: JSON.stringify({
					orgId,
					title: "Survey",
					status: "active",
					questions: [
						{
							id: `q-${orgId ?? "shared"}`,
							type: "textarea",
							label: "Góp ý",
							required: false,
							placeholder: "",
							maxLength: 500,
						},
					],
				}),
			});
			expect(res.status).toBe(201);
			const { form } = (await res.json()) as { form: AdminFeedbackFormDetail };
			return form.id;
		};
		const shared = await createForm(null);
		const own = await createForm("org-2");
		await db
			.insert(schema.center)
			.values({ orgId: "org-2", displayName: "English Hub" });
		const addRule = (formId: string, target: Record<string, unknown>) =>
			adminReq(`/forms/${formId}/rules/batch`, {
				method: "POST",
				body: JSON.stringify({
					triggerType: "session_milestone",
					milestoneSessionNumbers: [3],
					...target,
				}),
			});
		const send = (formId: string, target: Record<string, unknown>) =>
			adminReq("/triggers/manual", {
				method: "POST",
				body: JSON.stringify({ formId, ...target }),
			});
		const toCenterClass = {
			scopeType: "specific_classes",
			classIds: ["cls-org2"],
		};
		const refused = [
			await addRule(shared, { scopeType: "all_classes", orgId: "org-2" }),
			await addRule(shared, toCenterClass),
			await send(shared, { targetType: "class", classIds: ["cls-org2"] }),
			await send(shared, { targetType: "students", studentIds: ["stu-org2"] }),
		];
		for (const res of refused) {
			expect(res.status).toBe(400);
			expect(((await res.json()) as { code: string }).code).toBe(
				FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
			);
		}
		expect(await db.select().from(feedbackDispatch)).toEqual([]);

		// Biểu mẫu của chính trung tâm từ nay do chủ trung tâm quản lý; các org
		// thường vẫn dùng được biểu mẫu chung.
		expect((await addRule(own, toCenterClass)).status).toBe(404);
		const legacy = await addRule(shared, {
			scopeType: "all_classes",
			orgId: "org-1",
		});
		expect(legacy.status).toBe(201);
		expect(
			(await send(shared, { targetType: "class", classIds: ["cls-1"] })).status,
		).toBe(201);

		// Không chuyển được một quy tắc đang có sang trung tâm, kể cả khi tắt nó.
		const [rule] = (
			(await legacy.json()) as AdminFeedbackRuleBatchCreateResponse
		).rules;
		const patch = (body: Record<string, unknown>) =>
			adminReq(`/rules/${rule?.id}`, {
				method: "PATCH",
				body: JSON.stringify(body),
			});
		expect((await patch({ orgId: "org-2" })).status).toBe(400);
		expect((await patch({ orgId: "org-2", enabled: false })).status).toBe(400);
		expect((await patch({ enabled: false })).status).toBe(200);
	});

	test("manual trigger dryRun, multi-class context (EC-13), 65-student class chunking, re-trigger snooze reset, and batch cancel", async () => {
		const formRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Manual Survey",
				status: "active",
				questions: BASE_QUESTIONS,
			}),
		});
		const { form } = (await formRes.json()) as {
			form: AdminFeedbackFormDetail;
		};

		// Dry run for cls-1 + cls-2: stu-1 is active in BOTH, stu-2 active in cls-1 -> targetedCount = 3, unique = 2
		const dryRes = await adminReq("/triggers/manual", {
			method: "POST",
			body: JSON.stringify({
				formId: form.id,
				targetType: "class",
				classIds: ["cls-1", "cls-2"],
				note: "Preview",
				dryRun: true,
			}),
		});
		expect(dryRes.status).toBe(200);
		expect(
			((await dryRes.json()) as { preview: AdminFeedbackManualDryRunPreview })
				.preview,
		).toEqual({
			targetedCount: 3,
			uniqueStudentCount: 2,
			netNewCount: 3,
			skippedExistingCount: 0,
		});
		expect(await db.select().from(feedbackDispatch)).toHaveLength(0);

		// Execute manual trigger across cls-1 and cls-2
		const exec1 = await adminReq("/triggers/manual", {
			method: "POST",
			body: JSON.stringify({
				formId: form.id,
				targetType: "class",
				classIds: ["cls-1", "cls-2"],
				note: "Đợt 1",
			}),
		});
		expect(exec1.status).toBe(201);
		const b1 = ((await exec1.json()) as { batch: AdminFeedbackBatchView })
			.batch;
		expect(b1.targetedCount).toBe(3);
		expect(b1.createdCount).toBe(3);
		expect(b1.targetClassIds).toEqual(["cls-1", "cls-2"]);

		// Simulate snooze on stu-1's dispatches
		await db
			.update(feedbackDispatch)
			.set({
				snoozedSessionId: "sess-old",
				snoozedAt: new Date(nowMs),
			})
			.where(eq(feedbackDispatch.studentId, "stu-1"));

		// Re-trigger same form for stu-1 + stu-2 -> all 3 skipped, snooze reset, still returns 201
		const exec2 = await adminReq("/triggers/manual", {
			method: "POST",
			body: JSON.stringify({
				formId: form.id,
				targetType: "class",
				classIds: ["cls-1", "cls-2"],
				note: "Đợt 2 nhắc lại",
			}),
		});
		expect(exec2.status).toBe(201);
		const b2 = ((await exec2.json()) as { batch: AdminFeedbackBatchView })
			.batch;
		expect(b2.createdCount).toBe(0);
		expect(b2.skippedExistingCount).toBe(3);

		const dispatchesAfterRetrigger = await db.select().from(feedbackDispatch);
		expect(dispatchesAfterRetrigger).toHaveLength(3);
		expect(
			dispatchesAfterRetrigger.every((d) => d.snoozedSessionId === null),
		).toBe(true);

		// Mark 1 dispatch submitted, then cancel batch b2 -> cancels remaining 2 pending, preserves submitted
		await db
			.update(feedbackDispatch)
			.set({ status: "submitted", submittedAt: new Date(nowMs + 1000) })
			.where(eq(feedbackDispatch.studentId, "stu-2"));

		const cancelRes = await adminReq(`/batches/${b2.id}/cancel`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		expect(cancelRes.status).toBe(200);
		expect(await cancelRes.json()).toEqual({
			batchId: b2.id,
			cancelledCount: 2,
		});

		// 65-student class test (proves D1 chunking 50 / 40)
		await db.insert(classTable).values({
			id: "cls-big",
			orgId: "org-1",
			name: "Big Class 65",
			type: "ielts",
			status: "active",
		});
		const bigStudents = Array.from({ length: 65 }, (_, i) => ({
			id: `big-stu-${i}`,
			orgId: "org-1",
			name: `Big Student ${i}`,
			email: `big${i}@test.local`,
		}));
		const bigEnrs = Array.from({ length: 65 }, (_, i) => ({
			id: `big-enr-${i}`,
			orgId: "org-1",
			classId: "cls-big",
			studentId: `big-stu-${i}`,
			status: "active",
		}));
		await db.insert(student).values(bigStudents);
		await db.insert(enrollment).values(bigEnrs);

		const bigRes = await adminReq("/triggers/manual", {
			method: "POST",
			body: JSON.stringify({
				formId: form.id,
				targetType: "class",
				classIds: ["cls-big"],
				note: "Lớp đông 65 HV",
			}),
		});
		expect(bigRes.status).toBe(201);
		const bigBatch = (
			(await bigRes.json()) as { batch: AdminFeedbackBatchView }
		).batch;
		expect(bigBatch.targetedCount).toBe(65);
		expect(bigBatch.createdCount).toBe(65);
	});

	test("summary and responses preserve multi-version snapshots, archived questions/options, and support multi-dim filters", async () => {
		const formRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: null,
				title: "Multi-version Form",
				status: "active",
				questions: BASE_QUESTIONS,
			}),
		});
		const { form: v1Form } = (await formRes.json()) as {
			form: AdminFeedbackFormDetail;
		};

		// Response 1 submitted on v1 (uses q-sc = o-fast, q-mc = [m-1, m-3], q-rate = 4, q-txt)
		await db.insert(feedbackDispatch).values([
			{
				id: "d-r1",
				orgId: "org-1",
				formId: v1Form.id,
				studentId: "stu-1",
				classId: "cls-1",
				source: "auto",
				autoDedupeKey: "auto:r1:enr-1a",
				status: "submitted",
				createdAt: new Date("2026-12-10T02:00:00.000Z"),
				submittedAt: new Date("2026-12-10T03:00:00.000Z"),
			},
			{
				id: "d-r2",
				orgId: "org-2",
				formId: v1Form.id,
				studentId: "stu-org2",
				classId: "cls-org2",
				source: "manual",
				manualDedupeKey: `manual:${v1Form.id}:stu-org2:cls-org2`,
				status: "submitted",
				createdAt: new Date("2026-12-15T02:00:00.000Z"),
				submittedAt: new Date("2026-12-15T03:00:00.000Z"),
			},
		]);

		const v1Snap = JSON.stringify({
			id: v1Form.id,
			version: 1,
			title: v1Form.title,
			description: "",
			allowSkip: true,
			questions: v1Form.questions,
		});

		await db.insert(feedbackResponse).values([
			{
				id: "r-1",
				dispatchId: "d-r1",
				orgId: "org-1",
				formId: v1Form.id,
				formVersion: 1,
				studentId: "stu-1",
				classId: "cls-1",
				source: "auto",
				formSnapshotJson: v1Snap,
				answersJson: JSON.stringify([
					{ questionId: "q-sc", type: "single_choice", optionId: "o-fast" },
					{
						questionId: "q-mc",
						type: "multiple_choice",
						optionIds: ["m-1", "m-3"],
					},
					{ questionId: "q-rate", type: "rating", rating: 4 },
					{
						questionId: "q-txt",
						type: "textarea",
						text: "Rất tốt <script>alert(1)</script>",
					},
				]),
				submittedAt: new Date("2026-12-10T03:00:00.000Z"),
			},
			{
				id: "r-2",
				dispatchId: "d-r2",
				orgId: "org-2",
				formId: v1Form.id,
				formVersion: 1,
				studentId: "stu-org2",
				classId: "cls-org2",
				source: "manual",
				formSnapshotJson: v1Snap,
				answersJson: JSON.stringify([
					{ questionId: "q-sc", type: "single_choice", optionId: "o-ok" },
					{ questionId: "q-rate", type: "rating", rating: 5 },
				]),
				submittedAt: new Date("2026-12-15T03:00:00.000Z"),
			},
		]);
		await db.insert(feedbackResponseAnswer).values([
			{
				id: "ra-1",
				responseId: "r-1",
				orgId: "org-1",
				formId: v1Form.id,
				questionId: "q-sc",
				questionType: "single_choice",
				questionLabelSnapshot: "Nhịp độ buổi học?",
				singleOptionId: "o-fast",
				singleOptionLabelSnapshot: "Nhanh",
				submittedAt: new Date("2026-12-10T03:00:00.000Z"),
			},
			{
				id: "ra-2",
				responseId: "r-1",
				orgId: "org-1",
				formId: v1Form.id,
				questionId: "q-mc",
				questionType: "multiple_choice",
				questionLabelSnapshot: "Điểm bạn thích?",
				selectedOptionsJson: JSON.stringify(["m-1", "m-3"]),
				submittedAt: new Date("2026-12-10T03:00:00.000Z"),
			},
			{
				id: "ra-3",
				responseId: "r-1",
				orgId: "org-1",
				formId: v1Form.id,
				questionId: "q-rate",
				questionType: "rating",
				questionLabelSnapshot: "Đánh giá tổng quan",
				ratingValue: 4,
				submittedAt: new Date("2026-12-10T03:00:00.000Z"),
			},
			{
				id: "ra-4",
				responseId: "r-1",
				orgId: "org-1",
				formId: v1Form.id,
				questionId: "q-txt",
				questionType: "textarea",
				questionLabelSnapshot: "Góp ý chi tiết",
				textValue: "Rất tốt <script>alert(1)</script>",
				submittedAt: new Date("2026-12-10T03:00:00.000Z"),
			},
			{
				id: "ra-5",
				responseId: "r-2",
				orgId: "org-2",
				formId: v1Form.id,
				questionId: "q-sc",
				questionType: "single_choice",
				questionLabelSnapshot: "Nhịp độ buổi học?",
				singleOptionId: "o-ok",
				singleOptionLabelSnapshot: "Vừa phải",
				submittedAt: new Date("2026-12-15T03:00:00.000Z"),
			},
			{
				id: "ra-6",
				responseId: "r-2",
				orgId: "org-2",
				formId: v1Form.id,
				questionId: "q-rate",
				questionType: "rating",
				questionLabelSnapshot: "Đánh giá tổng quan",
				ratingValue: 5,
				submittedAt: new Date("2026-12-15T03:00:00.000Z"),
			},
		]);

		// Edit form to v2: remove option o-fast from q-sc, remove m-3 from q-mc, delete q-txt completely!
		const v2Edit = await adminReq(`/forms/${v1Form.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 1,
				orgId: null,
				title: "Multi-version Form v2",
				allowSkip: true,
				questions: [
					{
						id: "q-sc",
						type: "single_choice",
						label: "Nhịp độ học mới?",
						options: [
							{ id: "o-ok", label: "Vừa phải" },
							{ id: "o-slow", label: "Chậm" },
						],
					},
					{
						id: "q-mc",
						type: "multiple_choice",
						label: "Điểm bạn thích?",
						options: [
							{ id: "m-1", label: "Tài liệu" },
							{ id: "m-2", label: "Chữa bài" },
						],
					},
					{
						id: "q-rate",
						type: "rating",
						label: "Đánh giá tổng quan",
					},
				],
			}),
		});
		expect(v2Edit.status).toBe(200);

		const sumRes = await adminReq(`/forms/${v1Form.id}/summary`);
		expect(sumRes.status).toBe(200);
		const summary = (await sumRes.json()) as AdminFeedbackSummaryResponse;
		expect(summary.totalDispatches).toBe(2);
		expect(summary.submittedCount).toBe(2);
		expect(summary.responseRate).toBe(100);

		const scStat = summary.questions.find((q) => q.questionId === "q-sc");
		expect(scStat?.type).toBe("single_choice");
		if (scStat?.type === "single_choice") {
			const archivedOpt = scStat.options.find((o) => o.id === "o-fast");
			expect(archivedOpt).toMatchObject({
				label: "Nhanh",
				count: 1,
				isArchivedOption: true,
			});
		}

		const mcStat = summary.questions.find((q) => q.questionId === "q-mc");
		if (mcStat?.type === "multiple_choice") {
			const archivedMcOpt = mcStat.options.find((o) => o.id === "m-3");
			expect(archivedMcOpt).toMatchObject({
				label: "Tương tác",
				count: 1,
				isArchivedOption: true,
			});
		}

		const rateStat = summary.questions.find((q) => q.questionId === "q-rate");
		if (rateStat?.type === "rating") {
			expect(rateStat.averageRating).toBe(4.5);
		}

		const archivedTxt = summary.questions.find((q) => q.questionId === "q-txt");
		expect(archivedTxt?.isArchivedQuestion).toBe(true);
		if (archivedTxt?.type === "textarea") {
			expect(archivedTxt.entries[0]).toMatchObject({
				studentName: "Nguyễn Minh Anh",
				orgName: "Cô Mỹ IELTS",
				className: "IELTS 6.5 K1",
				source: "auto",
			});
		}

		// Multi-dimensional filters on /summary & /responses
		const filteredSum = await adminReq(
			`/forms/${v1Form.id}/summary?orgId=org-2&source=manual&from=2026-12-14&to=2026-12-16&q=org2`,
		);
		const filteredSumBody =
			(await filteredSum.json()) as AdminFeedbackSummaryResponse;
		expect(filteredSumBody.submittedCount).toBe(1);

		const respListRes = await adminReq(
			`/forms/${v1Form.id}/responses?orgId=org-1&classId=cls-1&source=auto`,
		);
		expect(respListRes.status).toBe(200);
		const respListBody = (await respListRes.json()) as {
			items: AdminFeedbackResponseListItem[];
			total: number;
		};
		expect(respListBody.total).toBe(1);
		expect(respListBody.items[0]?.formSnapshot.version).toBe(1);
		expect(respListBody.items[0]?.formSnapshot.questions).toHaveLength(4);
	});

	test("P1-1: activating draft/archived form resets effectiveFrom on enabled rules for forward-only evaluation", async () => {
		const tDraft = nowMs;
		const draftRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form Draft Forward-Only",
				status: "draft",
				questions: BASE_QUESTIONS,
			}),
		});
		expect(draftRes.status).toBe(201);
		const { form } = (await draftRes.json()) as {
			form: AdminFeedbackFormDetail;
		};

		const ruleEnabledRes = await adminReq(`/forms/${form.id}/rules`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "class",
				orgId: "org-1",
				classId: "cls-1",
				enabled: true,
			}),
		});
		expect(ruleEnabledRes.status).toBe(201);
		const ruleEnabled = (
			(await ruleEnabledRes.json()) as { rule: AdminFeedbackRuleView }
		).rule;

		const ruleDisabledRes = await adminReq(`/forms/${form.id}/rules`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumber: 5,
				scope: "class",
				orgId: "org-1",
				classId: "cls-1",
				enabled: false,
			}),
		});
		expect(ruleDisabledRes.status).toBe(201);
		const ruleDisabled = (
			(await ruleDisabledRes.json()) as { rule: AdminFeedbackRuleView }
		).rule;

		// 3 buổi đã hoàn thành trước khi kích hoạt form -> không được backfill spam ngược
		await db.insert(lesson).values([
			{
				id: "l-p11-1",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1a",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-01",
				status: "completed",
				completedAt: new Date(tDraft + 1_000),
			},
			{
				id: "l-p11-2",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1a",
				day: 3,
				time: "19:00",
				dur: 90,
				date: "2026-12-03",
				status: "completed",
				completedAt: new Date(tDraft + 2_000),
			},
			{
				id: "l-p11-3",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1a",
				day: 5,
				time: "19:00",
				dur: 90,
				date: "2026-12-05",
				status: "completed",
				completedAt: new Date(tDraft + 3_000),
			},
		]);

		nowMs += 20_000;
		const tActivate = nowMs;
		const actRes = await adminReq(`/forms/${form.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "active" }),
		});
		expect(actRes.status).toBe(200);

		const rulesRes = await adminReq(`/forms/${form.id}/rules`);
		const { rules } = (await rulesRes.json()) as {
			rules: AdminFeedbackRuleView[];
		};
		const enabledAfter = rules.find((r) => r.id === ruleEnabled.id);
		const disabledAfter = rules.find((r) => r.id === ruleDisabled.id);
		expect(enabledAfter?.effectiveFrom).toBe(new Date(tActivate).toISOString());
		expect(disabledAfter?.effectiveFrom).toBe(new Date(tDraft).toISOString());

		const rec = await reconcileStudentAutoFeedbackDispatches(db, {
			orgId: "org-1",
			studentId: "stu-1",
			now: new Date(tActivate + 1_000),
		});
		expect(rec.createdCount).toBe(0);
	});

	test("P1-3: POST /forms/:formId/rules/batch loads >50 inserted rules in chunked queries without N+1", async () => {
		const classIds: string[] = [];
		for (let i = 1; i <= 6; i += 1) {
			const cid = `cls-batch-${i}`;
			classIds.push(cid);
			await db.insert(classTable).values({
				id: cid,
				orgId: "org-1",
				name: `Batch Class ${i}`,
				type: "ielts",
				status: "active",
				schedulingMode: "auto",
				sessionsTotal: 20,
			});
		}

		const formRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form Batch 60 Rules",
				status: "active",
				questions: BASE_QUESTIONS,
			}),
		});
		const { form } = (await formRes.json()) as {
			form: AdminFeedbackFormDetail;
		};

		const batchRes = await adminReq(`/forms/${form.id}/rules/batch`, {
			method: "POST",
			body: JSON.stringify({
				triggerType: "session_milestone",
				milestoneSessionNumbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
				scopeType: "specific_classes",
				orgId: "org-1",
				classIds,
				enabled: true,
			}),
		});
		expect(batchRes.status).toBe(201);
		const body =
			(await batchRes.json()) as AdminFeedbackRuleBatchCreateResponse;
		expect(body.createdCount).toBe(60);
		expect(body.skippedDuplicateCount).toBe(0);
		expect(body.rules).toHaveLength(60);
		expect(body.rules.every((r) => r.triggeredCount === 0)).toBe(true);
		expect(
			body.rules.every(
				(r) => r.orgName === "Cô Mỹ IELTS" && Boolean(r.className),
			),
		).toBe(true);
	});

	test("P1-4: GET /forms/:formId/summary caps textarea entries at 100, preserves exact answeredCount, and groups snapshots by formVersion", async () => {
		const formRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Summary Bounded Form",
				status: "active",
				questions: [
					{
						id: "q-mc-bound",
						type: "multiple_choice",
						label: "Chọn mục",
						required: false,
						options: [
							{ id: "m-old", label: "Phương án cũ" },
							{ id: "m-keep", label: "Phương án giữ lại" },
						],
					},
					{
						id: "q-txt-bound",
						type: "textarea",
						label: "Ý kiến tự luận",
						required: false,
					},
				],
			}),
		});
		const { form: v1Form } = (await formRes.json()) as {
			form: AdminFeedbackFormDetail;
		};
		const v1Snap = JSON.stringify({
			id: v1Form.id,
			version: 1,
			title: v1Form.title,
			description: "",
			allowSkip: true,
			questions: v1Form.questions,
		});

		const extraStudents = Array.from({ length: 105 }, (_, i) => ({
			id: `sum-stu-${i + 1}`,
			orgId: "org-1",
			name: `Học viên ${i + 1}`,
			email: `sum${i + 1}@test.local`,
		}));
		await db.insert(student).values(extraStudents);

		const dispatches = extraStudents.map((st, i) => ({
			id: `sum-d-${i + 1}`,
			orgId: "org-1",
			formId: v1Form.id,
			studentId: st.id,
			classId: "cls-1",
			source: "manual" as const,
			manualDedupeKey: `manual:${v1Form.id}:${st.id}:cls-1`,
			status: "submitted" as const,
			createdAt: new Date(nowMs + i * 1_000),
			submittedAt: new Date(nowMs + (i + 1) * 1_000),
		}));
		const responses = extraStudents.map((st, i) => ({
			id: `sum-r-${i + 1}`,
			dispatchId: `sum-d-${i + 1}`,
			orgId: "org-1",
			formId: v1Form.id,
			formVersion: 1,
			studentId: st.id,
			classId: "cls-1",
			source: "manual" as const,
			formSnapshotJson: v1Snap,
			answersJson: JSON.stringify([
				{
					questionId: "q-mc-bound",
					type: "multiple_choice",
					optionIds: ["m-old"],
				},
				{
					questionId: "q-txt-bound",
					type: "textarea",
					text: `Ý kiến thứ ${i + 1}`,
				},
			]),
			submittedAt: new Date(nowMs + (i + 1) * 1_000),
		}));
		const answers = extraStudents.flatMap((_, i) => [
			{
				id: `sum-a-mc-${i + 1}`,
				responseId: `sum-r-${i + 1}`,
				orgId: "org-1",
				formId: v1Form.id,
				questionId: "q-mc-bound",
				questionType: "multiple_choice" as const,
				questionLabelSnapshot: "Chọn mục",
				selectedOptionsJson: JSON.stringify(["m-old"]),
				submittedAt: new Date(nowMs + (i + 1) * 1_000),
			},
			{
				id: `sum-a-txt-${i + 1}`,
				responseId: `sum-r-${i + 1}`,
				orgId: "org-1",
				formId: v1Form.id,
				questionId: "q-txt-bound",
				questionType: "textarea" as const,
				questionLabelSnapshot: "Ý kiến tự luận",
				textValue: `Ý kiến thứ ${i + 1}`,
				submittedAt: new Date(nowMs + (i + 1) * 1_000),
			},
		]);

		for (let i = 0; i < dispatches.length; i += 40) {
			await db.insert(feedbackDispatch).values(dispatches.slice(i, i + 40));
			await db.insert(feedbackResponse).values(responses.slice(i, i + 40));
		}
		for (let i = 0; i < answers.length; i += 40) {
			await db.insert(feedbackResponseAnswer).values(answers.slice(i, i + 40));
		}

		// Cập nhật form lên v2: xóa option m-old và xóa câu q-txt-bound để kiểm tra cả archived question & historical option
		const updRes = await adminReq(`/forms/${v1Form.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 1,
				orgId: "org-1",
				title: "Summary Bounded Form v2",
				allowSkip: true,
				questions: [
					{
						id: "q-mc-bound",
						type: "multiple_choice",
						label: "Chọn mục",
						required: false,
						options: [
							{ id: "m-keep", label: "Phương án giữ lại" },
							{ id: "m-new", label: "Phương án mới" },
						],
					},
				],
			}),
		});
		expect(updRes.status).toBe(200);

		const sumRes = await adminReq(`/forms/${v1Form.id}/summary`);
		expect(sumRes.status).toBe(200);
		const summary = (await sumRes.json()) as AdminFeedbackSummaryResponse;
		expect(summary.submittedCount).toBe(105);

		const mcStat = summary.questions.find((q) => q.questionId === "q-mc-bound");
		expect(mcStat?.type).toBe("multiple_choice");
		if (mcStat?.type === "multiple_choice") {
			const oldOpt = mcStat.options.find((o) => o.id === "m-old");
			expect(oldOpt).toMatchObject({
				label: "Phương án cũ",
				count: 105,
				isArchivedOption: true,
			});
		}

		const txtStat = summary.questions.find(
			(q) => q.questionId === "q-txt-bound",
		);
		expect(txtStat?.type).toBe("textarea");
		expect(txtStat?.isArchivedQuestion).toBe(true);
		if (txtStat?.type === "textarea") {
			expect(txtStat.answeredCount).toBe(105);
			expect(txtStat.entries).toHaveLength(100);
			expect(txtStat.entries[0]?.text).toBe("Ý kiến thứ 105");
			expect(txtStat.entries[99]?.text).toBe("Ý kiến thứ 6");
		}
	});

	test("P2-1: duplicate question ID across forms returns 400 instead of 500 or 409 FORM_VERSION_CONFLICT", async () => {
		const resA = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form A",
				status: "active",
				questions: [
					{
						id: "q-unique-a",
						type: "textarea",
						label: "Câu hỏi form A",
					},
				],
			}),
		});
		expect(resA.status).toBe(201);
		const { form: formA } = (await resA.json()) as {
			form: AdminFeedbackFormDetail;
		};

		// POST /forms trùng question.id của Form A -> 400
		const dupCreateRes = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form Trùng ID",
				status: "draft",
				questions: [
					{
						id: "q-unique-a",
						type: "textarea",
						label: "Trùng ID câu hỏi",
					},
				],
			}),
		});
		expect(dupCreateRes.status).toBe(400);
		expect(await dupCreateRes.json()).toEqual({
			error: "ID câu hỏi đã tồn tại ở biểu mẫu khác.",
		});

		// Tạo Form B hợp lệ rồi PUT dùng lại question.id của Form A -> 400 (không phải 409 FORM_VERSION_CONFLICT)
		const resB = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form B",
				status: "draft",
				questions: [
					{
						id: "q-unique-b",
						type: "textarea",
						label: "Câu hỏi form B",
					},
				],
			}),
		});
		expect(resB.status).toBe(201);
		const { form: formB } = (await resB.json()) as {
			form: AdminFeedbackFormDetail;
		};

		const dupUpdateRes = await adminReq(`/forms/${formB.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 1,
				orgId: "org-1",
				title: "Form B sửa",
				allowSkip: true,
				questions: [
					{
						id: "q-unique-a",
						type: "textarea",
						label: "Chiếm ID từ form A",
					},
				],
			}),
		});
		expect(dupUpdateRes.status).toBe(400);
		expect(await dupUpdateRes.json()).toEqual({
			error: "ID câu hỏi đã tồn tại ở biểu mẫu khác.",
		});

		// PUT trên chính Form A giữ nguyên q-unique-a vẫn hợp lệ 200
		const selfUpdateRes = await adminReq(`/forms/${formA.id}`, {
			method: "PUT",
			body: JSON.stringify({
				expectedVersion: 1,
				orgId: "org-1",
				title: "Form A v2",
				allowSkip: true,
				questions: [
					{
						id: "q-unique-a",
						type: "textarea",
						label: "Câu hỏi form A đã sửa",
					},
				],
			}),
		});
		expect(selfUpdateRes.status).toBe(200);
	});

	test("P2-2: blocks reverting active or archived form back to draft with 409", async () => {
		const res = await adminReq("/forms", {
			method: "POST",
			body: JSON.stringify({
				orgId: "org-1",
				title: "Form Status Guard",
				status: "active",
				questions: BASE_QUESTIONS,
			}),
		});
		expect(res.status).toBe(201);
		const { form } = (await res.json()) as {
			form: AdminFeedbackFormDetail;
		};

		const activeToDraft = await adminReq(`/forms/${form.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "draft" }),
		});
		expect(activeToDraft.status).toBe(409);
		expect(await activeToDraft.json()).toEqual({
			error:
				"Không thể chuyển biểu mẫu đã kích hoạt hoặc lưu trữ về trạng thái nháp.",
		});

		const toArchived = await adminReq(`/forms/${form.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "archived" }),
		});
		expect(toArchived.status).toBe(200);

		const archivedToDraft = await adminReq(`/forms/${form.id}/status`, {
			method: "PATCH",
			body: JSON.stringify({ status: "draft" }),
		});
		expect(archivedToDraft.status).toBe(409);
		expect(await archivedToDraft.json()).toEqual({
			error:
				"Không thể chuyển biểu mẫu đã kích hoạt hoặc lưu trữ về trạng thái nháp.",
		});
	});
});
