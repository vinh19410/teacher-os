import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ensureDefaultCourseCatalog } from "../course-catalog";
import { createMcpToken, verifyMcpBearerToken } from "../mcp/token-service";
import type { MediaStore } from "../media-store";
import { ingestTransaction } from "../payments/ingest-transaction";
import { mp3Bytes } from "../test-media-fixtures";
import { readMergeBatch } from "./merge-batch";
import { startMerge } from "./merge-control";
import {
	cancelOrgMerge,
	finishOrgMerge,
	planOrgMerge,
	SETTLE_MS,
} from "./merge-run";
import {
	asStudent,
	CLASS,
	completeLesson,
	FORM,
	ORG_RULE,
	PENDING,
	PROMPT,
	SURVEYED,
	seedLiveClass,
} from "./merge-scenario-fixtures";
import {
	applyMerge,
	createMergeHarness,
	environment,
	environmentAt,
	type MergeHarness,
	merge,
	NOW,
	SOURCE,
	scopeOf,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	TEACHER,
} from "./merge-test-fixtures";
import { lockForRun } from "./write-lock-steps";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let h: MergeHarness;
const files = new Map<string, Uint8Array>();
const store: MediaStore = {
	async put(key, body) {
		files.set(key, new Uint8Array(await new Response(body).arrayBuffer()));
	},
	async head(key) {
		const bytes = files.get(key);
		return bytes ? { contentType: "audio/mpeg", size: bytes.length } : null;
	},
	async get(key) {
		const bytes = files.get(key);
		const body = bytes && new Response(new Uint8Array(bytes)).body;
		return body
			? { body, contentType: "audio/mpeg", size: bytes.length }
			: null;
	},
	async delete(key) {
		files.delete(key);
	},
};

beforeEach(async () => {
	files.clear();
	h = await createMergeHarness({ getLibraryAudioStore: () => store });
	h.clock.now = environment.now.getTime();
	await seedLiveClass(h);
});
afterEach(() => h.close());

const input = { scope: scopeOf(), adminUserId: "center-owner" };
const run = (batchId: string) => ({ batchId, adminUserId: "center-owner" });
const finish = (batchId: string) =>
	finishOrgMerge(h.db, batchId, new Date(h.clock.now));
const orgOf = async (table: "class" | "lesson" | "notif", id: string) =>
	(
		await h.client.execute({
			sql: `SELECT org_id FROM "${table}" WHERE id = ?`,
			args: [id],
		})
	).rows[0]?.org_id;

describe("the steps of a merge", () => {
	test("planned, applied, verified; the teacher is locked until the end", async () => {
		const { batchId } = succeeded(await planOrgMerge(h.db, input, environment));
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "planned",
			teacherUserId: TEACHER,
			locked: false,
		});
		succeeded(await startMerge(h.db, run(batchId), environment));
		expect(await finish(batchId)).toEqual({
			ok: false,
			reason: "too-early",
			retryAt: new Date(h.clock.now + SETTLE_MS),
		});
		h.clock.now += SETTLE_MS;
		const { verification } = succeeded(await finish(batchId));
		expect(verification.differences).toEqual([]);
		expect(verification.totals.after).toEqual(verification.totals.before);
		expect(verification.totals.after).toMatchObject({
			classes: 1,
			students: 2,
			lessons: 8,
			invoiceAmount: 500_000,
		});
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "verified",
			locked: false,
		});
		// Chạy lại các bước đã xong không đổi gì.
		const done = await snapshot(h);
		succeeded(await startMerge(h.db, run(batchId), environment));
		expect(await finish(batchId)).toMatchObject({ reason: "wrong-status" });
		expect(await snapshot(h)).toEqual(done);
	});

	test("a second plan replaces the first, unless that one is running", async () => {
		const first = succeeded(await planOrgMerge(h.db, input, environment));
		const { batchId } = succeeded(await planOrgMerge(h.db, input, environment));
		expect(await readMergeBatch(h.db, first.batchId)).toMatchObject({
			status: "cancelled",
		});
		expect(
			await startMerge(h.db, run(first.batchId), environment),
		).toMatchObject({ reason: "wrong-status" });

		const batch = await readMergeBatch(h.db, batchId);
		if (!batch) throw new Error("no batch");
		expect(await lockForRun(h.db, batch, "center-owner", NOW)).toBe(true);
		expect(await planOrgMerge(h.db, input, environment)).toMatchObject({
			ok: false,
			reason: "blocked",
			report: { blockers: [{ code: "SOURCE_ALREADY_MERGING", count: 1 }] },
		});
		succeeded(await cancelOrgMerge(h.db, batchId));
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "cancelled",
			locked: false,
		});
		succeeded(await planOrgMerge(h.db, input, environment));
	});

	test("an applied merge cannot be cancelled", async () => {
		const batchId = await applyMerge(h);
		expect(await cancelOrgMerge(h.db, batchId)).toMatchObject({
			reason: "wrong-status",
			status: "applied",
		});
	});

	test("a difference keeps the teacher locked", async () => {
		const batchId = await applyMerge(h);
		await h.db
			.delete(schema.classTeacherAssignment)
			.where(eq(schema.classTeacherAssignment.classId, CLASS));
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toMatchObject({
			reason: "mismatch",
			verification: {
				differences: [
					{
						check: "people:classesWithoutTeacher",
						rows: 1,
						direction: "changed",
					},
				],
			},
		});
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "applied",
			locked: true,
		});
	});

	test("rows the center deletes while waiting are named, and accepted by a person", async () => {
		const batchId = await applyMerge(h);
		await h.client.execute("DELETE FROM lesson WHERE id LIKE '%-4'");
		h.clock.now += SETTLE_MS;
		const refused = await finish(batchId);
		if (refused.ok || refused.reason !== "mismatch") throw new Error("clean");
		const { differences } = refused.verification;
		expect(differences).toEqual([
			{
				check: "rows:lesson",
				rows: expect.any(Number),
				direction: "fewer",
				acceptable: true,
				seen: expect.any(String),
			},
		]);
		const accepted = differences.map(({ check, rows, seen = "" }) => ({
			check,
			rows,
			seen,
		}));
		expect(
			await finishOrgMerge(h.db, batchId, new Date(h.clock.now), accepted),
		).toMatchObject({ ok: true });
	});
});

describe("requests that still remember the old place", () => {
	test("the teacher can read but not write until the merge is finished", async () => {
		const openClass = (cookie?: string) =>
			h.request(TEACHER, "/api/classes", {
				body: { name: "Lớp muộn", level: "", type: "ielts" },
				cookie,
			});
		const first = await h.request(TEACHER, "/api/kernel");
		const cookie = h.apiCtxFrom(first) ?? "";
		expect(cookie).not.toBe("");

		const batchId = await applyMerge(h);
		for (const stale of [cookie, undefined]) {
			const refused = await openClass(stale);
			expect(refused.status).toBe(423);
			expect(await refused.json()).toMatchObject({ code: "WRITE_LOCKED" });
		}
		expect((await h.request(TEACHER, "/api/kernel", { cookie })).status).toBe(
			200,
		);

		h.clock.now += SETTLE_MS;
		succeeded(await finish(batchId));
		// Bản nhớ tạm cũ đã hết hạn nên giáo viên vào thẳng trung tâm.
		const me = await h.request(TEACHER, "/api/kernel", { cookie });
		expect(await me.json()).toMatchObject({
			assignmentPrompts: [
				{ id: PROMPT, ownership: { isMine: true, shared: false } },
			],
		});
		const { membership = [] } = await snapshot(h);
		expect(membership.filter((m) => m.user_id === TEACHER)).toMatchObject([
			{ org_id: TARGET, role: "class_teacher" },
		]);
	});

	test("connected tools and invitation links are locked too", async () => {
		const session = { userId: TEACHER, sessionId: `session-${TEACHER}` };
		const created = await createMcpToken(
			h.db,
			{ orgId: SOURCE, ...session },
			{ name: "Claude", expiresInDays: 30 },
			new Date(h.clock.now),
		);
		if (!created.ok) throw new Error(created.error);
		const verify = () =>
			verifyMcpBearerToken(h.db, created.rawToken, {
				teacherEmails: [`${TEACHER}@example.com`],
				now: () => new Date(h.clock.now),
			});
		expect(await verify()).toMatchObject({ ok: true });
		const { batchId } = succeeded(await planOrgMerge(h.db, input, environment));
		const batch = await readMergeBatch(h.db, batchId);
		if (!batch) throw new Error("no batch");
		await lockForRun(h.db, batch, "center-owner", NOW);
		expect(await verify()).toMatchObject({ ok: false, error: "write_locked" });

		const { token } = await h.invite(`${TEACHER}@example.com`, TARGET);
		expect((await h.accept(TEACHER, token)).status).toBe(423);
	});

	test("a row written late in the old place is moved before the check", async () => {
		const batchId = await applyMerge(h);
		await h.db.insert(schema.notif).values({
			id: "late",
			orgId: SOURCE,
			text: "Ghi muộn",
			time: "vừa xong",
		});
		await h.db.insert(schema.invoice).values({
			id: "late-invoice",
			orgId: SOURCE,
			studentId: PENDING,
			amount: 70_000,
		});
		h.clock.now += SETTLE_MS;
		const { verification } = succeeded(await finish(batchId));
		expect(await orgOf("notif", "late")).toBe(TARGET);
		expect(verification.totals.after.invoiceAmount).toBe(570_000);
	});

	test("reading the old place does not create default data there again", async () => {
		await merge(h);
		await ensureDefaultCourseCatalog(h.db, SOURCE);
		const { course = [] } = await snapshot(h);
		expect(course.filter((row) => row.org_id === SOURCE)).toEqual([]);
	});
});

describe("students keep working", () => {
	test("an app that remembers the old place opens the same assignment", async () => {
		const open = async (orgId?: string) => {
			const res = await asStudent(
				h,
				SURVEYED,
				"/assignments/live-assignment/quiz",
				{ orgId },
			);
			return [res.status, await res.json()];
		};
		const before = await open(SOURCE);
		expect(before[0]).toBe(200);
		expect(JSON.stringify(before[1])).toContain("Bài về nhà");
		await merge(h);
		expect(await open(SOURCE)).toEqual(before);
		expect(await open(TARGET)).toEqual(before);
		expect(await open()).toEqual(before);
		expect((await open("org-unknown"))[0]).toBe(403);
	});

	test("a duplicate profile left behind is never shown", async () => {
		await h.db.insert(schema.student).values({
			id: "kept",
			orgId: TARGET,
			name: "Học viên ở trung tâm",
			email: `user-${SURVEYED}@example.com`,
		});
		await merge(
			h,
			scopeOf([{ sourceStudentId: SURVEYED, targetStudentId: "kept" }]),
		);
		const orgs = await asStudent(h, SURVEYED, "/orgs", { orgId: SOURCE });
		expect(await orgs.json()).toMatchObject([{ id: TARGET, isCurrent: true }]);
		for (const orgId of [SOURCE, TARGET, undefined]) {
			const list = await asStudent(
				h,
				SURVEYED,
				"/assignments/live-assignment/quiz",
				{ orgId },
			);
			expect(JSON.stringify(await list.json())).toContain("Bài về nhà");
		}
	});
});

describe("surveys", () => {
	const pending = async (studentId: string) => {
		const res = await asStudent(h, studentId, "/feedback/pending", {
			orgId: SOURCE,
		});
		const { items } = (await res.json()) as { items: { dispatchId: string }[] };
		return items.map(({ dispatchId }) => dispatchId);
	};

	test("nobody gets a survey twice, and one that was waiting can be sent", async () => {
		expect(await pending(SURVEYED)).toEqual([]);
		expect(await pending(PENDING)).toEqual([`dispatch-${PENDING}`]);
		await merge(h);
		expect(await pending(SURVEYED)).toEqual([]);
		expect(await pending(PENDING)).toEqual([`dispatch-${PENDING}`]);
		const sent = await asStudent(
			h,
			PENDING,
			`/feedback/dispatch-${PENDING}/submit`,
			{
				orgId: SOURCE,
				body: {
					formVersion: 1,
					answers: [
						{
							questionId: "live-question",
							type: "textarea",
							text: "Vui",
						},
					],
				},
			},
		);
		expect([sent.status, await sent.json()]).toEqual([201, expect.anything()]);
		expect(await pending(PENDING)).toEqual([]);
	});

	test("the next milestone of a moved class still sends one survey", async () => {
		await merge(h);
		const rules = await h.db
			.select()
			.from(schema.feedbackTriggerRule)
			.where(eq(schema.feedbackTriggerRule.formId, FORM));
		expect(
			rules.map((r) => [
				r.scope,
				r.classId,
				r.milestoneSessionNumber,
				r.enabled,
			]),
		).toEqual(
			expect.arrayContaining([
				["org", null, 2, false],
				["org", null, 3, false],
				["class", CLASS, 2, true],
				["class", CLASS, 3, true],
			]),
		);
		h.clock.now += 60_000;
		await completeLesson(h, 3);
		expect(await pending(SURVEYED)).toHaveLength(1);
		expect(await pending(SURVEYED)).toHaveLength(1);
	});

	test("two rules that match one class become one rule", async () => {
		await h.db.insert(schema.feedbackTriggerRule).values({
			id: `${ORG_RULE}-ielts`,
			formId: FORM,
			triggerType: "session_milestone",
			milestoneSessionNumber: 3,
			scope: "org",
			orgId: SOURCE,
			classType: "ielts",
			uniquenessKey: "ielts",
			effectiveFrom: environment.now,
			createdByUserId: TEACHER,
			createdByEmail: "teacher-one@example.com",
		});
		await merge(h);
		const rules = await h.db
			.select()
			.from(schema.feedbackTriggerRule)
			.where(eq(schema.feedbackTriggerRule.classId, CLASS));
		expect(rules.map((r) => r.milestoneSessionNumber).sort()).toEqual([2, 3]);
	});
});

describe("money", () => {
	test("a transfer to the teacher's old account pays the moved invoice", async () => {
		await merge(h);
		const result = await ingestTransaction(
			h.db,
			{
				transactionId: "txn-1",
				transferType: "in",
				amount: 500_000,
				accountNumber: "1111111111",
				content: "TOSAB12CD34 hoc phi",
				paymentCode: null,
				referenceCode: "ref-1",
				transactionDate: "2026-06-01 10:00:00",
				rawJson: "{}",
			},
			{ saveNoCode: true },
		);
		expect(result).toBe("matched");
		const [row] = await h.db
			.select()
			.from(schema.invoice)
			.where(eq(schema.invoice.id, "live-invoice"));
		expect(row).toMatchObject({ orgId: TARGET, status: "paid" });
	});

	test("the credit balance moves once, with two matching entries", async () => {
		await h.db
			.insert(schema.creditWallet)
			.values({ orgId: SOURCE, balance: 40 });
		await h.db
			.insert(schema.creditWallet)
			.values({ orgId: TARGET, balance: 5 });
		const batchId = await merge(h);
		const { credit_wallet = [], credit_usage_log = [] } = await snapshot(h);
		expect(
			Object.fromEntries(credit_wallet.map((w) => [w.org_id, w.balance])),
		).toEqual({ [SOURCE]: 0, [TARGET]: 45 });
		expect(
			credit_usage_log.map((l) => [l.org_id, l.credit_delta, l.ref_id]).sort(),
		).toEqual(
			[
				[SOURCE, -40, batchId],
				[TARGET, 40, batchId],
			].sort(),
		);
	});
});

describe("files", () => {
	test("audio uploaded before the merge can be saved in an assignment after it", async () => {
		const bytes = mp3Bytes(256, 7);
		const upload = await h.app.request("/api/assignments/audio", {
			method: "PUT",
			headers: {
				Origin: "https://lms.example.com",
				"Content-Type": "audio/mpeg",
				"Content-Length": String(bytes.length),
				"X-File-Name": "bai-nghe.mp3",
				Cookie: `${h.sessionCookieName}=session-${TEACHER}`,
			},
			body: bytes,
		});
		expect(upload.status).toBe(201);
		const { audioFileId } = (await upload.json()) as { audioFileId: string };
		await merge(h);
		const listen = await h.request(
			TEACHER,
			`/api/assignments/audio/${audioFileId}`,
		);
		expect(listen.status).toBe(200);
		const saved = await h.request(TEACHER, "/api/assignments/prompts", {
			body: {
				skill: "listening",
				part: "s1",
				type: "form",
				title: "Bài nghe",
				band: "7.0",
				source: "",
				prompt: "",
				passage: "",
				intro: "<p>Điền vào chỗ trống.</p>",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "bai-nghe.mp3",
				audioFileId,
				imageUrl: "",
				questions: [
					{ stem: "Name: ____", opts: null, answer: "Taylor", alts: "" },
				],
				optionBank: [],
				note: "",
				status: "ready",
			},
		});
		expect([saved.status, await saved.json()]).toEqual([
			201,
			expect.anything(),
		]);
		expect([...files.keys()]).toEqual([
			`assignment-audio/${SOURCE}/${audioFileId}`,
		]);
	});
});

describe("what the teacher and the center see afterwards", () => {
	test("read notifications stay read, tokens stop working, reports stop", async () => {
		await h.db.insert(schema.teacherNotification).values(
			["old", "new"].map((id) => ({
				id,
				orgId: SOURCE,
				eventType: "assignment_submitted" as const,
				title: id,
				body: "",
				idempotencyKey: id,
				readAt: id === "old" ? new Date(1) : null,
			})),
		);
		await h.db.insert(schema.mcpToken).values({
			id: "token",
			orgId: SOURCE,
			userId: TEACHER,
			name: "Claude",
			tokenHash: "hash",
			tokenPrefix: "tos",
		});
		await h.db
			.insert(schema.weeklyStudentReportConfig)
			.values({ orgId: SOURCE, enabled: true });
		await merge(h);
		const after = await snapshot(h);
		expect(after.teacher_notification_read).toEqual([
			{ notification_id: "old", user_id: TEACHER, read_at: 1 },
		]);
		expect(after.mcp_token?.[0]?.revoked_at).toBe(environment.now.getTime());
		expect(after.weekly_student_report_config?.[0]?.enabled).toBe(0);
	});

	test("the teacher's content is private and the class is assigned to them", async () => {
		await merge(h);
		const after = await snapshot(h);
		expect(after.prompt_owner).toMatchObject([
			{
				kind: "prompt",
				item_id: PROMPT,
				org_id: TARGET,
				owner_user_id: TEACHER,
				shared_at: null,
			},
		]);
		expect(after.class_teacher_assignment).toMatchObject([
			{ class_id: CLASS, user_id: TEACHER, org_id: TARGET },
		]);
		const kernel = await h.request(TEACHER, "/api/kernel");
		expect(kernel.status).toBe(200);
		expect(JSON.stringify(await kernel.json())).toContain("Lớp tối thứ Hai");
	});

	test("the whole flow also works with a row in every table", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		await seedEveryTable(h.db, TARGET, "b");
		const batchId = succeeded(
			await planOrgMerge(h.db, input, environmentAt(h)),
		).batchId;
		succeeded(await startMerge(h.db, run(batchId), environmentAt(h)));
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toMatchObject({ ok: true });
	});
});
