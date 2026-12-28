import {
	ORG_MERGE_DELETE_REFUSED_ERROR,
	ORG_MERGE_UNVERIFIED_ERROR,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ADMIN_EMAIL } from "../center-test-fixtures";
import { finishStep } from "./merge-control";
import { SETTLE_MS } from "./merge-run";
import {
	FORM,
	ORG_RULE,
	SURVEYED,
	seedLiveClass,
} from "./merge-scenario-fixtures";
import {
	applyMerge,
	createMergeHarness,
	daysAgo,
	environment,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SOURCE,
	scopeOf,
	succeeded,
	TARGET,
	takeBack,
} from "./merge-test-fixtures";
import { releaseStep, resumeStep } from "./release";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const ADMIN = "platform-admin";
const ELSEWHERE = "org-elsewhere";
const RULE = `${ORG_RULE}-2`;
const DELETES_RULE = /^delete from "feedback_trigger_rule"/i;
const AUTHOR = {
	createdByUserId: ADMIN,
	createdByEmail: ADMIN_EMAIL,
	updatedByUserId: ADMIN,
	updatedByEmail: ADMIN_EMAIL,
};
let h: MergeHarness;

const form = (id: string, orgId: string | null) => ({
	id,
	orgId,
	title: `Khảo sát ${id}`,
	status: "active" as const,
	questionCount: 2,
	...AUTHOR,
});
const rule = (formId: string, orgId: string | null) => ({
	id: `${formId}-rule`,
	formId,
	triggerType: "session_milestone" as const,
	milestoneSessionNumber: 9,
	scope: orgId ? ("org" as const) : ("global" as const),
	orgId,
	uniquenessKey: `${formId}:${orgId}`,
	effectiveFrom: daysAgo(100),
	createdByUserId: ADMIN,
	createdByEmail: ADMIN_EMAIL,
});
const questions = (formId: string) =>
	[0, 1].map((position) => ({
		id: `${formId}-q${position}`,
		formId,
		position,
		type: "textarea" as const,
		label: `Câu ${position}`,
	}));

beforeEach(async () => {
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await seedLiveClass(h);
	await h.addUser(ADMIN, { role: "admin", email: ADMIN_EMAIL });
	await h.addOrg(ELSEWHERE);
	// Biểu mẫu của giáo viên chưa từng gửi, biểu mẫu chung có quy tắc riêng cho giáo
	// viên đó, và hai biểu mẫu không liên quan gì tới lần gộp.
	const forms: [string, string | null, string | null][] = [
		["own", SOURCE, SOURCE],
		["bare", SOURCE, null],
		["shared", null, SOURCE],
		["other", ELSEWHERE, ELSEWHERE],
		["common", null, null],
	];
	for (const [id, orgId, ruleOrgId] of forms) {
		await h.db.insert(schema.feedbackForm).values(form(id, orgId));
		await h.db.insert(schema.feedbackQuestion).values(questions(id));
		if (id === "bare") continue;
		await h.db.insert(schema.feedbackTriggerRule).values(rule(id, ruleOrgId));
	}
	await makeOld(h);
});
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
const wait = () => {
	h.clock.now += SETTLE_MS;
};
const finish = (id: string) => finishStep(h.db, id, now());
async function admin(method: string, path: string, body?: unknown) {
	const res = await h.request(ADMIN, `/api/admin/feedback${path}`, {
		method,
		body,
	});
	return { status: res.status, body: await res.json() };
}
/** Sửa biểu mẫu và chỉ giữ `kept` câu hỏi đầu. */
async function edit(formId: string, kept: number, orgId?: string | null) {
	const [row] = await h.db
		.select()
		.from(schema.feedbackForm)
		.where(eq(schema.feedbackForm.id, formId));
	return admin("PUT", `/forms/${formId}`, {
		orgId: orgId === undefined ? (row?.orgId ?? null) : orgId,
		expectedVersion: row?.version,
		title: row?.title,
		description: "Sửa",
		allowSkip: true,
		questions: questions(formId)
			.slice(0, kept)
			.map(({ id, type, label }) => ({ id, type, label, required: false })),
	});
}
const REFUSED = { status: 409, body: ORG_MERGE_DELETE_REFUSED_ERROR };
const DONE = expect.objectContaining({ status: 200 });

/** Mọi việc xóa của super admin chạm tới dữ liệu của giáo viên đang chờ đối chiếu. */
const DELETES: [string, () => ReturnType<typeof admin>][] = [
	["a rule", () => admin("DELETE", `/rules/${RULE}`)],
	["a form", () => admin("DELETE", "/forms/own")],
	["a form without a rule", () => admin("DELETE", "/forms/bare")],
	["a common form with a rule", () => admin("DELETE", "/forms/shared")],
	["a question", () => edit("own", 1)],
];
const rowsOf = async () => ({
	forms: await h.db.select().from(schema.feedbackForm),
	questions: await h.db.select().from(schema.feedbackQuestion),
	rules: await h.db.select().from(schema.feedbackTriggerRule),
});

async function takenBack() {
	const id = await merge(h);
	await takeBack(h, id);
	return id;
}

test("both refusals have the same code and another sentence", () => {
	expect(ORG_MERGE_DELETE_REFUSED_ERROR.code).toBe(
		ORG_MERGE_UNVERIFIED_ERROR.code,
	);
	expect(ORG_MERGE_DELETE_REFUSED_ERROR.error).not.toMatch(/tiền|Đã nhận/);
});

describe("what a super admin deletes", () => {
	test("is refused from the take-back until the check has passed", async () => {
		const id = await takenBack();
		const before = await rowsOf();
		const refuseAll = async () => {
			for (const [name, run] of DELETES) {
				expect([name, await run()]).toEqual([name, REFUSED]);
			}
			expect(await rowsOf()).toEqual(before);
		};
		await refuseAll();
		wait();
		const input = { batchId: id, adminUserId: ADMIN };
		succeeded(
			await releaseStep(h.db, { ...input, reason: "Chưa xong" }, now()),
		);
		await refuseAll();
		succeeded(await resumeStep(h.db, input, now));
		await refuseAll();
		wait();
		expect(await finish(id)).toEqual({ ok: true });
		for (const [name, run] of DELETES.toReversed()) {
			expect([name, await run()]).toEqual([name, DONE]);
		}
	});

	test("is refused while the merge itself waits", async () => {
		const id = await applyMerge(h);
		const before = await rowsOf();
		// Dữ liệu đã sang trung tâm thì super admin không còn thấy, trừ biểu mẫu chung.
		expect(await admin("DELETE", "/rules/shared-rule")).toMatchObject({
			status: 404,
		});
		expect(await admin("DELETE", "/forms/shared")).toEqual(REFUSED);
		expect(await rowsOf()).toEqual(before);
		wait();
		expect(await finish(id)).toEqual({ ok: true });
	});

	test("is refused also after the row was given to everybody first", async () => {
		const id = await takenBack();
		for (const name of ["shared", "own"]) {
			if (name === "own") expect(await edit("own", 2, null)).toEqual(DONE);
			expect(
				await admin("PATCH", `/rules/${name}-rule`, {
					scope: "global",
					orgId: null,
				}),
			).toEqual(DONE);
			expect(await admin("DELETE", `/rules/${name}-rule`)).toEqual(REFUSED);
			expect(await admin("DELETE", `/forms/${name}`)).toEqual(REFUSED);
		}
		expect(await edit("own", 1)).toEqual(REFUSED);
		expect(await edit("bare", 2, null)).toEqual(DONE);
		expect(await admin("DELETE", "/forms/bare")).toEqual(REFUSED);
		wait();
		expect(await finish(id)).toMatchObject({ ok: false });
		// Trả lại chỗ cũ thì đối chiếu được.
		for (const name of ["shared", "own"]) {
			expect(
				await admin("PATCH", `/rules/${name}-rule`, {
					scope: "org",
					orgId: SOURCE,
				}),
			).toEqual(DONE);
		}
		expect(await edit("own", 2, SOURCE)).toEqual(DONE);
		expect(await edit("bare", 2, SOURCE)).toEqual(DONE);
		expect(await finish(id)).toEqual({ ok: true });
	});

	test("elsewhere and in common content is not refused", async () => {
		const id = await takenBack();
		expect(await edit("other", 1)).toEqual(DONE);
		expect(await edit("common", 1)).toEqual(DONE);
		for (const name of ["other", "common"]) {
			expect(await admin("DELETE", `/rules/${name}-rule`)).toEqual(DONE);
			expect(await admin("DELETE", `/forms/${name}`)).toEqual(DONE);
		}
		// Bỏ câu hỏi của biểu mẫu chung không động tới dòng nào của giáo viên.
		expect(await edit("shared", 1)).toEqual(DONE);
		wait();
		expect(await finish(id)).toEqual({ ok: true });
	});

	test("the other reasons to refuse stay as they were", async () => {
		await takenBack();
		expect(await admin("DELETE", `/forms/${FORM}`)).toMatchObject({
			status: 409,
			body: { code: "FEEDBACK_FORM_IN_USE" },
		});
		expect(await admin("DELETE", "/forms/none")).toMatchObject({ status: 404 });
		expect(await admin("DELETE", "/rules/none")).toMatchObject({ status: 404 });
	});

	test("the move that commits after the request was admitted refuses it", async () => {
		const id = await merge(h);
		await h.db
			.insert(schema.feedbackTriggerRule)
			.values({ ...rule("shared", SOURCE), id: "new", uniquenessKey: "new" });
		h.interruptBefore(DELETES_RULE, () => takeBack(h, id));
		expect(await admin("DELETE", "/rules/new")).toEqual(REFUSED);
		expect(h.isInterruptionPending()).toBe(false);
		wait();
		expect(await finish(id)).toEqual({ ok: true });
	});
});

describe("ordinary work never makes a batch impossible to close", () => {
	/** Việc làm được trong lúc chờ, và cách làm ngược lại qua ứng dụng. */
	const WORK: [string, () => Promise<unknown>, (() => Promise<unknown>)?][] = [
		["editing the form without losing a question", () => edit("own", 2)],
		[
			"switching a rule off",
			() => admin("PATCH", `/rules/${RULE}`, { enabled: false }),
			() => admin("PATCH", `/rules/${RULE}`, { enabled: true }),
		],
		[
			"archiving a form",
			() => admin("PATCH", "/forms/own/status", { status: "archived" }),
			async () => {
				await admin("PATCH", "/forms/own/status", { status: "active" });
				return admin("PATCH", "/rules/own-rule", { enabled: true });
			},
		],
	];
	test.each(WORK)("%s", async (_, work, undoWork) => {
		const id = await takenBack();
		for (const [, run] of DELETES) await run();
		expect(await work()).toEqual(DONE);
		wait();
		if (undoWork) {
			expect(await finish(id)).toMatchObject({ reason: "split-mismatch" });
			expect(await undoWork()).toEqual(DONE);
		}
		expect(await finish(id)).toEqual({ ok: true });
	});
});

describe("the empty student profile of somebody who joins the staff", () => {
	const EMAIL = "guest@example.com";
	beforeEach(() => h.addUser("guest"));

	const profile = (orgId: string, id = "blank") => ({
		id,
		orgId,
		name: "Hồ sơ trống",
		email: EMAIL,
	});
	const askedToStudyAt = async (orgId: string, id?: string) => {
		await h.db.insert(schema.studentInvitation).values({
			id: `study-${orgId}`,
			orgId,
			inviterUserId: "teacher-one",
			email: EMAIL,
			status: "accepted",
		});
		await h.db.insert(schema.student).values(profile(orgId, id));
	};
	async function join() {
		const { token } = await h.invite(EMAIL, TARGET);
		expect((await h.accept("guest", token)).status).toBe(200);
	}
	const left = async () =>
		(
			await h.db
				.select({ id: schema.student.id, orgId: schema.student.orgId })
				.from(schema.student)
				.where(eq(schema.student.email, EMAIL))
				.orderBy(schema.student.id)
		).map(({ id, orgId }) => [id, orgId]);
	const setSurveyed = (status: "active" | "removed") =>
		h.db
			.update(schema.enrollment)
			.set({ status })
			.where(eq(schema.enrollment.studentId, SURVEYED));

	test("stays when the merge had moved it", async () => {
		await askedToStudyAt(SOURCE);
		const id = await takenBack();
		await join();
		expect(await left()).toEqual([["blank", SOURCE]]);
		wait();
		expect(await finish(id)).toEqual({ ok: true });
	});

	test.each([
		["merge", () => applyMerge(h)],
		["take-back", takenBack],
	])(
		"goes when the center had entered it, during the wait of a %s",
		async (_, move) => {
			await askedToStudyAt(TARGET);
			const id = await move();
			await join();
			expect(await left()).toEqual([]);
			wait();
			expect(await finish(id)).toEqual({ ok: true });
		},
	);

	test("goes when it was written too late for the move and is not collected yet", async () => {
		const id = await applyMerge(h);
		await askedToStudyAt(SOURCE);
		await join();
		expect(await left()).toEqual([]);
		wait();
		expect(await finish(id)).toEqual({ ok: true });
	});

	test("stays when it was written late and a refused check has collected it", async () => {
		const id = await applyMerge(h);
		await askedToStudyAt(SOURCE);
		await setSurveyed("removed");
		wait();
		expect(await finish(id)).toMatchObject({ ok: false });
		await join();
		expect(await left()).toEqual([["blank", TARGET]]);
		await setSurveyed("active");
		expect(await finish(id)).toEqual({ ok: true });
	});

	test("stays when the merge had joined it with the teacher's profile", async () => {
		await askedToStudyAt(SOURCE, "blank");
		await askedToStudyAt(TARGET, "blank-center");
		const id = await applyMerge(h, {
			...scopeOf(),
			studentPairs: [
				{ sourceStudentId: "blank", targetStudentId: "blank-center" },
			],
		});
		await join();
		expect(await left()).toEqual([
			["blank", SOURCE],
			["blank-center", TARGET],
		]);
		wait();
		expect(await finish(id)).toEqual({ ok: true });
	});
});
