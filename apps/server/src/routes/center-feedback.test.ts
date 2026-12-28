import { CENTER_ACCESS_ERROR_CODES } from "@teacher-os/api/center-contracts";
import type { CenterPlatformFormListResponse } from "@teacher-os/api/center-feedback-contracts";
import {
	type AdminFeedbackBatchView,
	type AdminFeedbackDispatchView,
	type AdminFeedbackFormDetail,
	type AdminFeedbackFormListItem,
	type AdminFeedbackResponseListItem,
	type AdminFeedbackRuleBatchCreateResponse,
	type AdminFeedbackRuleView,
	type AdminFeedbackSummaryResponse,
	FEEDBACK_ERROR_CODES,
} from "@teacher-os/api/feedback-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ROUTE_SCOPES } from "../lib/access/route-scope-registry";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
} from "../lib/center-test-fixtures";

const BASE = "/api/center-feedback";
const PLATFORM = "/api/admin/feedback";
const SIDES = ["a", "b", "legacy"] as const;
type Side = (typeof SIDES)[number];
const NOT_OWNERS = ["teacher", "admin", "ta", "class_teacher"] as const;

/** Xuất hiện trong mọi tên và mã của một bên; dùng để tìm dữ liệu lọt sang. */
const MARK: Record<Side, RegExp> = {
	a: /[-_ ]a\b/,
	b: /[-_ ]b\b/,
	legacy: /[-_ ]legacy\b/,
};

const QUESTION = {
	id: "q-new",
	type: "textarea",
	label: "Góp ý",
	required: false,
} as const;

let h: CenterHarness;

beforeEach(async () => {
	h = await createCenterHarness({
		teacherEmails: [
			"legacy@example.com",
			"paused@example.com",
			...NOT_OWNERS.map((role) => `staff-${role}@example.com`),
		],
	});
	await h.addUser("root", { role: "admin", email: ADMIN_EMAIL });
	await h.addCenter("org-a");
	await h.addCenter("org-b");
	await h.addOrg("org-legacy");
	for (const side of SIDES) {
		await h.addUser(side);
		await h.addMember(side, `org-${side}`, "owner");
	}
	for (const role of NOT_OWNERS) {
		await h.addUser(role, { email: `staff-${role}@example.com` });
		await h.addMember(role, "org-a", role);
	}
	await h.addCenter("org-paused", { status: "inactive" });
	await h.addUser("paused");
	await h.addMember("paused", "org-paused", "owner");

	const form = (id: string, orgId: string | null, status = "active") =>
		h.db.insert(schema.feedbackForm).values({
			id,
			orgId,
			title: `Khảo sát ${id}`,
			status: status as "active" | "draft",
			questionCount: 1,
			createdByUserId: "root",
			createdByEmail: ADMIN_EMAIL,
			updatedByUserId: "root",
			updatedByEmail: ADMIN_EMAIL,
		});
	const question = (formId: string) =>
		h.db.insert(schema.feedbackQuestion).values({
			id: `q-${formId}`,
			formId,
			position: 0,
			type: "textarea",
			label: "Góp ý",
			required: false,
			configJson: '{"placeholder":"","maxLength":500}',
		});
	await form("form-shared", null);
	await question("form-shared");
	await form("form-hidden-draft", null, "draft");
	for (const side of SIDES) {
		const orgId = `org-${side}`;
		await form(`form-${side}`, orgId);
		await question(`form-${side}`);
		await h.db.insert(schema.classTable).values({
			id: `cls-${side}`,
			orgId,
			name: `Lớp ${side}`,
			type: "ielts",
			status: "active",
		});
		await h.db.insert(schema.student).values({
			id: `stu-${side}`,
			orgId,
			name: `Học viên ${side}`,
			email: `stu-${side}@example.com`,
		});
		await h.db.insert(schema.enrollment).values({
			id: `enr-${side}`,
			orgId,
			classId: `cls-${side}`,
			studentId: `stu-${side}`,
			status: "active",
		});
		await h.db.insert(schema.feedbackTriggerRule).values({
			id: `rule-${side}`,
			formId: `form-${side}`,
			triggerType: "course_end",
			scope: "class",
			orgId,
			classId: `cls-${side}`,
			uniquenessKey: `key-${side}`,
			effectiveFrom: new Date(0),
			createdByUserId: "root",
			createdByEmail: ADMIN_EMAIL,
		});
		await h.db.insert(schema.feedbackManualBatch).values({
			id: `batch-${side}`,
			formId: `form-${side}`,
			orgId,
			targetType: "class",
			classId: `cls-${side}`,
			targetClassIdsJson: JSON.stringify([`cls-${side}`]),
			triggeredByUserId: "root",
			triggeredByEmail: ADMIN_EMAIL,
		});
		await dispatch(side, `form-${side}`, "pending", `batch-${side}`);
		await dispatch(side, `form-${side}`, "submitted", `batch-${side}`);
		await dispatch(side, "form-shared", "submitted");
	}
});
afterEach(() => h.close());

async function dispatch(
	side: Side,
	formId: string,
	status: "pending" | "submitted",
	manualBatchId: string | null = null,
	triggerRuleId: string | null = null,
) {
	const id = `${status}-${formId}-${side}${triggerRuleId ? "-auto" : ""}`;
	const submittedAt = status === "submitted" ? new Date(h.clock.now) : null;
	const target = {
		orgId: `org-${side}`,
		formId,
		studentId: `stu-${side}`,
		classId: `cls-${side}`,
	};
	await h.db.insert(schema.feedbackDispatch).values({
		...target,
		id,
		source: "manual",
		manualBatchId,
		triggerRuleId,
		manualDedupeKey: `manual:${id}`,
		status,
		submittedAt,
	});
	if (!submittedAt) return;
	await h.db.insert(schema.feedbackResponse).values({
		...target,
		id: `res-${id}`,
		dispatchId: id,
		formVersion: 1,
		source: "manual",
		formSnapshotJson: "{}",
		answersJson: "[]",
		submittedAt,
	});
	await h.db.insert(schema.feedbackResponseAnswer).values({
		id: `ans-${id}`,
		responseId: `res-${id}`,
		orgId: target.orgId,
		formId,
		questionId: `q-${formId}`,
		questionType: "textarea",
		questionLabelSnapshot: "Góp ý",
		textValue: `Ý kiến ${side}`,
		submittedAt,
	});
}

/** Quy tắc của biểu mẫu dùng chung, trỏ tới một tổ chức hoặc toàn hệ thống. */
async function addSharedRule(id: string, orgId: string | null) {
	await h.db.insert(schema.feedbackTriggerRule).values({
		id,
		formId: "form-shared",
		triggerType: "course_end",
		scope: orgId ? "org" : "global",
		orgId,
		uniquenessKey: `key-${id}`,
		effectiveFrom: new Date(0),
		createdByUserId: "root",
		createdByEmail: ADMIN_EMAIL,
	});
}

/** Biểu mẫu chưa gửi cho ai nên xóa được. */
async function addUnusedForm(side: Side) {
	await h.db.insert(schema.feedbackForm).values({
		id: `unused-${side}`,
		orgId: `org-${side}`,
		title: `Chưa gửi ${side}`,
		status: "draft",
		createdByUserId: "root",
		createdByEmail: ADMIN_EMAIL,
		updatedByUserId: "root",
		updatedByEmail: ADMIN_EMAIL,
	});
}

interface Call {
	method: string;
	path: string;
	body?: unknown;
}

const call = (who: string | null, { method, path, body }: Call, cookie = "") =>
	h.request(who, `${BASE}${path}`, { method, body, cookie });

const code = async (res: Response) =>
	((await res.json()) as { code?: string }).code;

/** Một lời gọi hợp lệ cho mỗi route, trỏ tới dữ liệu của `side`. */
function callsFor(side: Side): Record<string, Call> {
	const formPath = `/forms/form-${side}`;
	const form = { title: "Đổi tên", allowSkip: true, questions: [QUESTION] };
	const orgQuery = `orgId=org-${side}`;
	const filters = `${orgQuery}&classId=cls-${side}&batchId=batch-${side}`;
	return {
		"GET /forms": { method: "GET", path: `/forms?${orgQuery}` },
		"POST /forms": {
			method: "POST",
			path: "/forms",
			body: { ...form, orgId: `org-${side}` },
		},
		"GET /forms/:formId": { method: "GET", path: `${formPath}?${orgQuery}` },
		"PUT /forms/:formId": {
			method: "PUT",
			path: `${formPath}?${orgQuery}`,
			body: { ...form, expectedVersion: 1 },
		},
		"DELETE /forms/:formId": { method: "DELETE", path: formPath },
		"POST /forms/:formId/duplicate": {
			method: "POST",
			path: `${formPath}/duplicate`,
			body: {},
		},
		"PATCH /forms/:formId/status": {
			method: "PATCH",
			path: `${formPath}/status`,
			body: { status: "archived" },
		},
		"GET /forms/:formId/rules": { method: "GET", path: `${formPath}/rules` },
		"POST /forms/:formId/rules": {
			method: "POST",
			path: `${formPath}/rules`,
			body: {
				scope: "org",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				classId: null,
			},
		},
		"POST /forms/:formId/rules/batch": {
			method: "POST",
			path: `${formPath}/rules/batch`,
			body: { triggerType: "course_end", scopeType: "all_classes" },
		},
		"GET /forms/:formId/summary": {
			method: "GET",
			path: `${formPath}/summary?${filters}`,
		},
		"GET /forms/:formId/responses": {
			method: "GET",
			path: `${formPath}/responses?${filters}`,
		},
		"PATCH /rules/:ruleId": {
			method: "PATCH",
			path: `/rules/rule-${side}`,
			body: { enabled: false },
		},
		"DELETE /rules/:ruleId": { method: "DELETE", path: `/rules/rule-${side}` },
		"GET /targets/classes": {
			method: "GET",
			path: `/targets/classes?${orgQuery}`,
		},
		"GET /targets/students": {
			method: "GET",
			path: `/targets/students?${orgQuery}`,
		},
		"POST /triggers/manual": {
			method: "POST",
			path: "/triggers/manual",
			body: {
				formId: `form-${side}`,
				targetType: "class",
				classIds: [`cls-${side}`],
			},
		},
		"GET /batches": { method: "GET", path: `/batches?${orgQuery}` },
		"POST /batches/:batchId/cancel": {
			method: "POST",
			path: `/batches/batch-${side}/cancel`,
			body: {},
		},
		"GET /dispatches": { method: "GET", path: `/dispatches?${orgQuery}` },
		"GET /platform-forms": {
			method: "GET",
			path: `/platform-forms?${orgQuery}`,
		},
		"POST /platform-forms/:formId/copy": {
			method: "POST",
			path: `/platform-forms/form-${side}/copy`,
			body: { orgId: `org-${side}` },
		},
	};
}

const LISTS = [
	"GET /forms",
	"GET /targets/classes",
	"GET /targets/students",
	"GET /batches",
	"GET /dispatches",
	"GET /platform-forms",
];

/** Mọi dòng khảo sát không thuộc trung tâm A. */
async function rowsOutsideA() {
	const tables = [
		schema.feedbackForm,
		schema.feedbackTriggerRule,
		schema.feedbackManualBatch,
		schema.feedbackDispatch,
		schema.feedbackResponse,
		schema.feedbackResponseAnswer,
	] as const;
	const rows = [];
	for (const table of tables) rows.push(...(await h.db.select().from(table)));
	const questions = await h.db.select().from(schema.feedbackQuestion);
	return [
		...rows.filter((row) => row.orgId !== "org-a"),
		...questions.filter((row) => row.formId !== "form-a"),
	];
}

describe("who may use center feedback", () => {
	test("the calls below cover every registered route", () => {
		const registered = Object.keys(ROUTE_SCOPES)
			.filter((key) => key.includes(` ${BASE}/`))
			.map((key) => key.replace(BASE, ""));
		expect(Object.keys(callsFor("a")).sort()).toEqual(registered.sort());
	});

	test.each(NOT_OWNERS)("%s of the same center is refused", async (role) => {
		for (const [key, request] of Object.entries(callsFor("a"))) {
			const res = await call(role, request);
			expect(res.status, key).toBe(403);
			expect(await res.text(), key).not.toMatch(MARK.a);
		}
		const own = await call(role, callsFor("a")["GET /forms"] as Call);
		expect(await code(own)).toBe(
			role === "class_teacher"
				? "CLASS_SCOPE_FORBIDDEN"
				: CENTER_ACCESS_ERROR_CODES.OWNER_ONLY,
		);
	});

	test.each([
		["an organization that is not a center", "legacy"],
		["a paused center", "paused"],
	])("the owner of %s is refused", async (_label, who) => {
		for (const [key, request] of Object.entries(callsFor("legacy"))) {
			const res = await call(who, request);
			expect(res.status, key).toBe(403);
			expect(await code(res), key).toBe(
				CENTER_ACCESS_ERROR_CODES.CENTER_REQUIRED,
			);
		}
	});

	test("nobody gets in without a session, nor from another origin", async () => {
		for (const [key, request] of Object.entries(callsFor("a"))) {
			expect((await call(null, request)).status, key).toBe(401);
			if (request.method === "GET") continue;
			const foreign = await h.request("a", `${BASE}${request.path}`, {
				method: request.method,
				body: request.body,
				headers: { Origin: "https://evil.example" },
			});
			expect(foreign.status, key).toBe(403);
		}
	});

	test("a suspended owner is out at once, also with the cached context", async () => {
		const first = await h.request("a", "/api/kernel");
		const cookie = h.apiCtxFrom(first) ?? "";
		expect(cookie).not.toBe("");
		expect(
			(await call("a", { method: "GET", path: "/forms" }, cookie)).status,
		).toBe(200);
		const suspended = await h.request(
			"root",
			"/api/admin/centers/org-a/members/member-a-org-a/suspend",
			{ body: { reason: "test", confirmLastOwner: true } },
		);
		expect(suspended.status).toBe(200);
		for (const [key, request] of Object.entries(callsFor("a"))) {
			const res = await call("a", request, cookie);
			expect(res.status, key).toBe(403);
		}
		await h.addSession("a", "session-again");
		expect(
			(await call("again", { method: "GET", path: "/forms" })).status,
		).toBe(403);
	});
});

describe("center A never reaches center B", () => {
	test("reads and writes aimed at B, by path, query or body", async () => {
		const before = await rowsOutsideA();
		for (const side of ["b", "legacy"] as const) {
			for (const [key, request] of Object.entries(callsFor(side))) {
				const res = await call("a", request);
				const text = await res.text();
				if (LISTS.includes(key)) {
					expect(res.status, key).toBe(200);
					expect(JSON.parse(text).items.length, key).toBeGreaterThan(0);
				} else {
					// Tạo biểu mẫu là route duy nhất không trỏ tới dữ liệu có sẵn.
					expect(res.status, key).toBe(key === "POST /forms" ? 400 : 404);
				}
				expect(text, key).not.toMatch(MARK[side]);
			}
		}
		expect(await rowsOutsideA()).toEqual(before);
	});

	test("an unused form can be deleted by its own center only", async () => {
		await addUnusedForm("a");
		await addUnusedForm("b");
		const remove = (side: Side) =>
			call("a", { method: "DELETE", path: `/forms/unused-${side}` });
		expect((await remove("b")).status).toBe(404);
		expect((await remove("a")).status).toBe(200);
		const left = await h.db.select().from(schema.feedbackForm);
		expect(left.map((row) => row.id)).toContain("unused-b");
		expect(left.map((row) => row.id)).not.toContain("unused-a");
	});

	test("own form, but classes, students, filters or batches of B", async () => {
		const before = await h.db.select().from(schema.feedbackDispatch);
		const manual = (body: Record<string, unknown>) =>
			call("a", {
				method: "POST",
				path: "/triggers/manual",
				body: { formId: "form-a", ...body },
			});
		const rule = (path: string, body: Record<string, unknown>) =>
			call("a", { method: "POST", path: `/forms/form-a/rules${path}`, body });
		const refused = {
			"send to classes": await manual({
				targetType: "class",
				classIds: ["cls-a", "cls-b"],
			}),
			"preview classes": await manual({
				targetType: "class",
				classIds: ["cls-b"],
				dryRun: true,
			}),
			"send to students": await manual({
				targetType: "students",
				studentIds: ["stu-a", "stu-b"],
			}),
			"students in a class": await manual({
				targetType: "students",
				studentIds: ["stu-a"],
				classId: "cls-b",
			}),
			"rule for a class": await rule("", {
				scope: "class",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				classId: "cls-b",
			}),
			"rules for classes": await rule("/batch", {
				triggerType: "course_end",
				scopeType: "specific_classes",
				classIds: ["cls-a", "cls-b"],
			}),
			"moving a rule": await call("a", {
				method: "PATCH",
				path: "/rules/rule-a",
				body: { scope: "class", classId: "cls-b" },
			}),
		};
		for (const [key, res] of Object.entries(refused)) {
			// Cùng câu trả lời với một mã không có thật, để không dò được dữ liệu.
			expect(res.status, key).toBe(404);
			expect(await res.text(), key).not.toMatch(MARK.b);
		}
		expect(await h.db.select().from(schema.feedbackDispatch)).toEqual(before);
		expect(await h.db.select().from(schema.feedbackTriggerRule)).toHaveLength(
			SIDES.length,
		);

		for (const filter of ["classId=cls-b", "batchId=batch-b"]) {
			for (const path of ["/forms/form-a/responses", "/dispatches"]) {
				const res = await call("a", {
					method: "GET",
					path: `${path}?${filter}`,
				});
				expect(await res.json(), `${path} ${filter}`).toMatchObject({
					items: [],
					total: 0,
				});
			}
			const summary = (await (
				await call("a", {
					method: "GET",
					path: `/forms/form-a/summary?${filter}`,
				})
			).json()) as AdminFeedbackSummaryResponse;
			expect(summary.totalDispatches, filter).toBe(0);
		}
		const students = await call("a", {
			method: "GET",
			path: "/targets/students?classId=cls-b",
		});
		expect(await students.json()).toMatchObject({ items: [], total: 0 });
	});

	test("a center id in the body is refused, also the own one", async () => {
		for (const orgId of ["org-b", "org-a", null]) {
			for (const [key, path] of [
				["POST /forms", "/forms"],
				["PUT /forms/:formId", "/forms/form-a"],
				["POST /forms/:formId/rules", "/forms/form-a/rules"],
				["POST /forms/:formId/rules/batch", "/forms/form-a/rules/batch"],
				["PATCH /rules/:ruleId", "/rules/rule-a"],
			] as const) {
				const template = callsFor("a")[key] as Call;
				const res = await call("a", {
					method: template.method,
					path,
					body: { ...(template.body as object), orgId },
				});
				expect(res.status, `${key} ${orgId}`).toBe(400);
			}
		}
	});
});

describe("shared forms of the platform", () => {
	test("an owner cannot change, send or attach rules to a shared form", async () => {
		const before = await rowsOutsideA();
		const calls = Object.entries(callsFor("a")).filter(
			([key, { path }]) => path.includes("form-a") && !key.includes("copy"),
		);
		expect(calls.length).toBeGreaterThan(8);
		for (const [key, request] of calls) {
			const isResult = /summary|responses/.test(key);
			if (isResult) continue;
			const res = await call("a", {
				...request,
				path: request.path.replace("form-a", "form-shared"),
			});
			expect(res.status, key).toBe(404);
		}
		const sent = await call("a", {
			method: "POST",
			path: "/triggers/manual",
			body: {
				formId: "form-shared",
				targetType: "class",
				classIds: ["cls-a"],
			},
		});
		expect(sent.status).toBe(404);
		for (const [path, method] of [
			["/forms/form-a/rules", "POST"],
			["/rules/rule-a", "PATCH"],
		] as const) {
			const res = await call("a", {
				method,
				path,
				body: {
					scope: "global",
					triggerType: "course_end",
					milestoneSessionNumber: null,
					classId: null,
				},
			});
			expect(res.status, path).toBe(400);
		}
		expect(await rowsOutsideA()).toEqual(before);
	});

	test("a rule of a shared form is out of reach, even one aimed at the center", async () => {
		await addSharedRule("rule-shared-org", "org-a");
		await addSharedRule("rule-shared-all", null);
		const before = await h.db.select().from(schema.feedbackTriggerRule);
		for (const ruleId of ["rule-shared-org", "rule-shared-all"]) {
			for (const method of ["PATCH", "DELETE"]) {
				const res = await call("a", {
					method,
					path: `/rules/${ruleId}`,
					body: method === "PATCH" ? { enabled: false } : undefined,
				});
				expect(res.status, `${method} ${ruleId}`).toBe(404);
			}
		}
		expect(await h.db.select().from(schema.feedbackTriggerRule)).toEqual(
			before,
		);
	});

	test("lists published forms with the center's own numbers only", async () => {
		await dispatch("b", "form-shared", "pending");
		const res = await call("a", { method: "GET", path: "/platform-forms" });
		const { items } = (await res.json()) as CenterPlatformFormListResponse;
		expect(items).toEqual([
			expect.objectContaining({
				id: "form-shared",
				status: "active",
				questionCount: 1,
				dispatchCount: 1,
				submittedCount: 1,
			}),
		]);
	});

	test("old results on a shared form stay readable, only the center's part", async () => {
		const summary = (await (
			await call("a", { method: "GET", path: "/forms/form-shared/summary" })
		).json()) as AdminFeedbackSummaryResponse;
		expect(summary.submittedCount).toBe(1);
		expect(
			summary.questions.map((q) =>
				q.type === "textarea" ? q.entries.map((entry) => entry.text) : null,
			),
		).toEqual([["Ý kiến a"]]);
		const responses = (await (
			await call("a", { method: "GET", path: "/forms/form-shared/responses" })
		).json()) as { items: AdminFeedbackResponseListItem[]; total: number };
		expect(responses.total).toBe(1);
		expect(responses.items.map((item) => item.studentId)).toEqual(["stu-a"]);

		// Biểu mẫu chung chưa từng gửi cho trung tâm thì không có gì để xem.
		await h.db
			.delete(schema.feedbackDispatch)
			.where(eq(schema.feedbackDispatch.orgId, "org-a"));
		for (const path of ["summary", "responses"]) {
			const res = await call("a", {
				method: "GET",
				path: `/forms/form-shared/${path}`,
			});
			expect(res.status, path).toBe(404);
		}
	});

	test("results stay readable after the platform gives the form to one organization", async () => {
		// Quy tắc cũ trỏ vào trung tâm không hiện với super admin nên không được chặn.
		await addSharedRule("rule-shared-org", "org-a");
		const moved = await h.request("root", `${PLATFORM}/forms/form-shared`, {
			method: "PUT",
			body: {
				expectedVersion: 1,
				orgId: "org-legacy",
				title: "Khảo sát form-shared",
				allowSkip: true,
				questions: [{ ...QUESTION, id: "q-form-shared" }],
			},
		});
		expect(moved.status).toBe(200);
		const responses = (await (
			await call("a", { method: "GET", path: "/forms/form-shared/responses" })
		).json()) as { items: AdminFeedbackResponseListItem[] };
		expect(responses.items.map((item) => item.studentId)).toEqual(["stu-a"]);
		expect(
			(await call("a", { method: "GET", path: "/forms/form-shared" })).status,
		).toBe(404);
	});

	test("copies a published form into an own draft and leaves the source alone", async () => {
		const before = await rowsOutsideA();
		const res = await call("a", {
			method: "POST",
			path: "/platform-forms/form-shared/copy",
			body: {},
		});
		expect(res.status).toBe(201);
		const { form } = (await res.json()) as { form: AdminFeedbackFormDetail };
		expect(form).toMatchObject({
			orgId: "org-a",
			title: "Khảo sát form-shared",
			status: "draft",
			questionCount: 1,
			totalDispatches: 0,
			createdByEmail: "a@example.com",
		});
		expect(form.id).not.toBe("form-shared");
		expect(form.questions.map((q) => q.label)).toEqual(["Góp ý"]);
		expect(form.questions[0]?.id).not.toBe("q-form-shared");
		const after = await rowsOutsideA();
		expect(
			after.filter((row) => !("formId" in row && row.formId === form.id)),
		).toEqual(before);

		for (const formId of ["form-hidden-draft", "form-legacy", "nope"]) {
			const refused = await call("a", {
				method: "POST",
				path: `/platform-forms/${formId}/copy`,
				body: {},
			});
			expect(refused.status, formId).toBe(404);
			expect(await code(refused)).toBe(FEEDBACK_ERROR_CODES.FORM_NOT_FOUND);
		}
	});
});

describe("an owner runs a survey end to end", () => {
	test("create, edit, activate, set rules, send, read, cancel", async () => {
		const created = await call("a", {
			method: "POST",
			path: "/forms",
			body: { title: "Khảo sát tháng", questions: [QUESTION] },
		});
		expect(created.status).toBe(201);
		const { form } = (await created.json()) as {
			form: AdminFeedbackFormDetail;
		};
		expect(form).toMatchObject({
			orgId: "org-a",
			createdByEmail: "a@example.com",
		});
		const formPath = `/forms/${form.id}`;

		const updated = await call("a", {
			method: "PUT",
			path: formPath,
			body: {
				expectedVersion: 1,
				title: "Khảo sát quý",
				allowSkip: false,
				questions: [QUESTION],
			},
		});
		expect(updated.status).toBe(200);
		expect(
			(
				(await updated.json()) as typeof created & {
					form: AdminFeedbackFormDetail;
				}
			).form,
		).toMatchObject({ orgId: "org-a", title: "Khảo sát quý", version: 2 });
		const activated = await call("a", {
			method: "PATCH",
			path: `${formPath}/status`,
			body: { status: "active" },
		});
		expect(activated.status).toBe(200);

		const batch = await call("a", {
			method: "POST",
			path: `${formPath}/rules/batch`,
			body: {
				triggerType: "session_milestone",
				milestoneSessionNumbers: [3],
				scopeType: "all_classes",
			},
		});
		expect(batch.status).toBe(201);
		const [rule] = (
			(await batch.json()) as AdminFeedbackRuleBatchCreateResponse
		).rules;
		expect(rule).toMatchObject({ scope: "org", orgId: "org-a", classId: null });
		const single = await call("a", {
			method: "POST",
			path: `${formPath}/rules`,
			body: {
				scope: "class",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				classId: "cls-a",
			},
		});
		expect(single.status).toBe(201);
		const patched = await call("a", {
			method: "PATCH",
			path: `/rules/${rule?.id}`,
			body: { scope: "class", classId: "cls-a", enabled: false },
		});
		expect(await patched.json()).toMatchObject({
			rule: {
				scope: "class",
				orgId: "org-a",
				classId: "cls-a",
				enabled: false,
			},
		});

		const sent = await call("a", {
			method: "POST",
			path: "/triggers/manual",
			body: { formId: form.id, targetType: "class", classIds: ["cls-a"] },
		});
		expect(sent.status).toBe(201);
		const { batch: manual } = (await sent.json()) as {
			batch: AdminFeedbackBatchView;
		};
		expect(manual).toMatchObject({ orgId: "org-a", createdCount: 1 });
		const dispatches = (await (
			await call("a", {
				method: "GET",
				path: `/dispatches?batchId=${manual.id}`,
			})
		).json()) as { items: AdminFeedbackDispatchView[] };
		expect(dispatches.items.map((item) => item.studentId)).toEqual(["stu-a"]);
		const cancelled = await call("a", {
			method: "POST",
			path: `/batches/${manual.id}/cancel`,
			body: {},
		});
		expect(await cancelled.json()).toMatchObject({ cancelledCount: 1 });

		const archived = await call("a", {
			method: "PATCH",
			path: `${formPath}/status`,
			body: { status: "archived" },
		});
		expect(archived.status).toBe(200);
		// Tắt quy tắc của biểu mẫu đã lưu trữ vẫn được.
		expect(
			(
				await call("a", {
					method: "PATCH",
					path: `/rules/${rule?.id}`,
					body: { enabled: false },
				})
			).status,
		).toBe(200);
		expect(
			(await call("a", { method: "DELETE", path: `/rules/${rule?.id}` }))
				.status,
		).toBe(200);
	});

	test("a body over the limit is refused", async () => {
		const res = await call("a", {
			method: "POST",
			path: "/forms",
			body: { title: "x".repeat(200_000) },
		});
		expect(res.status).toBe(413);
	});
});

describe("the platform console no longer sees centers", () => {
	const admin = (request: Call) =>
		h.request("root", `${PLATFORM}${request.path}`, {
			method: request.method,
			body: request.body,
		});

	test("lists and results only hold organizations outside `center`", async () => {
		for (const path of [
			"/forms",
			"/targets/orgs",
			"/targets/classes",
			"/targets/students",
			"/batches",
			"/dispatches",
			"/forms/form-shared/responses",
		]) {
			const res = await admin({ method: "GET", path });
			expect(res.status, path).toBe(200);
			const text = await res.text();
			expect(text, path).toMatch(MARK.legacy);
			expect(text, path).not.toMatch(MARK.a);
			expect(text, path).not.toMatch(MARK.b);
		}
		const summary = (await (
			await admin({ method: "GET", path: "/forms/form-shared/summary" })
		).json()) as AdminFeedbackSummaryResponse;
		expect(summary.submittedCount).toBe(1);
		expect(JSON.stringify(summary)).not.toMatch(MARK.a);
		const list = (await (
			await admin({ method: "GET", path: "/forms?orgId=__global__" })
		).json()) as { items: AdminFeedbackFormListItem[] };
		expect(
			list.items.find((item) => item.id === "form-shared")?.submittedCount,
		).toBe(1);
	});

	test("nothing of a center can be opened or changed by its id", async () => {
		const snapshot = async () => [
			await h.db.select().from(schema.feedbackForm),
			await h.db.select().from(schema.feedbackTriggerRule),
			await h.db.select().from(schema.feedbackDispatch),
		];
		const before = await snapshot();
		for (const [key, request] of Object.entries(callsFor("a"))) {
			if (LISTS.includes(key) || key.includes("copy")) continue;
			const withOrg = /POST \/forms$|PUT|rules(\/batch)?$/.test(key)
				? {
						...request,
						body: request.body && { orgId: "org-a", ...request.body },
					}
				: request;
			const res = await admin(withOrg);
			expect(res.status, key).toBe(404);
			expect(await res.text(), key).not.toMatch(MARK.a);
		}
		expect(await snapshot()).toEqual(before);
	});

	test("an unused form of a center stays, and no form can be moved into one", async () => {
		await addUnusedForm("a");
		expect(
			(await admin({ method: "DELETE", path: "/forms/unused-a" })).status,
		).toBe(404);
		for (const formId of ["form-legacy", "form-shared"]) {
			const moved = await admin({
				method: "PUT",
				path: `/forms/${formId}`,
				body: {
					expectedVersion: 1,
					orgId: "org-a",
					title: "Chuyển",
					allowSkip: true,
					questions: [{ ...QUESTION, id: `q-${formId}` }],
				},
			});
			expect(moved.status, formId).toBe(404);
			expect(await code(moved)).toBe(FEEDBACK_ERROR_CODES.ORG_NOT_FOUND);
		}
	});

	test("an old send or rule that spans organizations shows and touches the rest only", async () => {
		await h.db.insert(schema.feedbackManualBatch).values({
			id: "batch-mixed",
			formId: "form-shared",
			orgId: null,
			targetType: "class",
			targetClassIdsJson: JSON.stringify(["cls-a", "cls-legacy", "cls-gone"]),
			triggeredByUserId: "root",
			triggeredByEmail: ADMIN_EMAIL,
		});
		await addSharedRule("rule-shared-org", "org-a");
		await addSharedRule("rule-shared-all", null);
		for (const side of ["a", "legacy"] as const) {
			await dispatch(side, "form-shared", "pending", "batch-mixed");
			await dispatch(side, "form-shared", "submitted", null, "rule-shared-all");
		}

		const batches = (await (
			await admin({ method: "GET", path: "/batches" })
		).json()) as { items: AdminFeedbackBatchView[] };
		expect(
			batches.items.find((item) => item.id === "batch-mixed"),
		).toMatchObject({
			targetClassIds: ["cls-legacy", "cls-gone"],
			targetClasses: [expect.objectContaining({ id: "cls-legacy" })],
			pendingCount: 1,
		});

		const { rules } = (await (
			await admin({ method: "GET", path: "/forms/form-shared/rules" })
		).json()) as { rules: AdminFeedbackRuleView[] };
		expect(rules.map((rule) => [rule.id, rule.triggeredCount])).toEqual([
			["rule-shared-all", 1],
		]);
		const { form } = (await (
			await admin({ method: "GET", path: "/forms/form-shared" })
		).json()) as { form: AdminFeedbackFormDetail };
		expect(form).toMatchObject({
			activeRuleCount: 1,
			responseCount: 2,
			totalDispatches: 3,
		});
		for (const method of ["PATCH", "DELETE"]) {
			const res = await admin({
				method,
				path: "/rules/rule-shared-org",
				body: method === "PATCH" ? { enabled: false } : undefined,
			});
			expect(res.status, method).toBe(404);
		}
		const patched = await admin({
			method: "PATCH",
			path: "/rules/rule-shared-all",
			body: { enabled: false },
		});
		expect(await patched.json()).toMatchObject({ rule: { triggeredCount: 1 } });

		const cancelled = await admin({
			method: "POST",
			path: "/batches/batch-mixed/cancel",
			body: {},
		});
		expect(await cancelled.json()).toMatchObject({ cancelledCount: 1 });
		const [untouched] = await h.db
			.select({ status: schema.feedbackDispatch.status })
			.from(schema.feedbackDispatch)
			.where(eq(schema.feedbackDispatch.id, "pending-form-shared-a"));
		expect(untouched?.status).toBe("pending");
	});

	test("a shared form cannot get a single rule for a center either", async () => {
		const res = await admin({
			method: "POST",
			path: "/forms/form-shared/rules",
			body: {
				scope: "org",
				orgId: "org-a",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				classId: null,
			},
		});
		expect(res.status).toBe(400);
		expect(await code(res)).toBe(FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH);
	});

	test("an organization outside `center` keeps every action", async () => {
		const calls = callsFor("legacy");
		for (const key of [
			"PATCH /rules/:ruleId",
			"POST /triggers/manual",
			"POST /batches/:batchId/cancel",
			"DELETE /rules/:ruleId",
			"POST /forms/:formId/duplicate",
			"PATCH /forms/:formId/status",
		]) {
			const res = await admin(calls[key] as Call);
			expect(res.ok, key).toBe(true);
		}
		const moved = await admin({
			method: "POST",
			path: "/forms",
			body: { title: "Mới", orgId: "org-legacy" },
		});
		expect(moved.status).toBe(201);
	});
});
