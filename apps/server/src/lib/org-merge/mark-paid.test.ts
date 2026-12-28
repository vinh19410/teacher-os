import { ORG_MERGE_UNVERIFIED_ERROR } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import type { OrgMergeStatus } from "@teacher-os/db/schema/org-merge";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { finishStep, startMerge, startUndo } from "./merge-control";
import { planOrgMerge, SETTLE_MS } from "./merge-run";
import {
	applyMerge,
	createMergeHarness,
	environment,
	environmentAt,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SOURCE,
	scopeOf,
	seedEveryTable,
	succeeded,
	TARGET,
	TEACHER,
	takeBack,
} from "./merge-test-fixtures";
import { releaseStep, resumeStep } from "./release";
import { checkRollback } from "./rollback-run";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const OWNER = "center-owner";
const OTHER_ORG = "org-elsewhere";
const OTHER = "teacher-elsewhere";
/** Câu lệnh của nút «Đã nhận», không phải của việc chuyển dữ liệu. */
const MARK_PAID =
	/^update "invoice" set "method"|^update "invoice" set "status"/i;

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness({
		teacherEmails: [`${TEACHER}@example.com`, `${OTHER}@example.com`],
	});
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await h.addUser(OTHER);
	await h.addOrg(OTHER_ORG);
	await h.addMember(OTHER, OTHER_ORG, "teacher");
	for (const [orgId, tag] of [
		[SOURCE, "a"],
		[TARGET, "b"],
		[OTHER_ORG, "c"],
	] as const) {
		await seedEveryTable(h.db, orgId, tag);
		await h.db.insert(schema.invoice).values({
			id: `open:${tag}`,
			orgId,
			studentId: `student:${tag}`,
			amount: 900,
		});
	}
	await makeOld(h);
});
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
const wait = () => {
	h.clock.now += SETTLE_MS;
};
const finish = (batchId: string) => finishStep(h.db, batchId, now());
async function markPaid(who: string, invoiceId: string, method = "CK") {
	const res = await h.request(who, `/api/invoices/${invoiceId}/mark-paid`, {
		body: { method },
	});
	return { status: res.status, body: await res.json() };
}
async function invoiceOf(id: string) {
	const [row] = await h.db
		.select()
		.from(schema.invoice)
		.where(eq(schema.invoice.id, id));
	return row;
}
const DONE = { status: 200, body: { ok: true } };
const REFUSED = { status: 409, body: ORG_MERGE_UNVERIFIED_ERROR };
const NOT_FOUND = { status: 404, body: { error: "invoice not found" } };

describe("which merges stand in the way", () => {
	interface Case {
		status: OrgMergeStatus;
		locked?: boolean;
		released?: boolean;
		refused: boolean;
	}
	const CASES: Case[] = [
		{ status: "planned", refused: false },
		{ status: "planned", locked: true, refused: false },
		{ status: "applied", locked: true, refused: true },
		{ status: "applied", released: true, refused: true },
		{ status: "verified", refused: false },
		{ status: "verified", locked: true, refused: false },
		{ status: "rolled_back", locked: true, refused: true },
		{ status: "rolled_back", released: true, refused: true },
		{ status: "rolled_back", refused: false },
		{ status: "cancelled", refused: false },
	];

	/** Lô của một đồng nghiệp, nên cổng khóa ghi của chính người bấm không che mất. */
	async function addBatch({ status, locked, released }: Case) {
		await h.addUser("colleague");
		await h.db.insert(schema.orgMergeBatch).values({
			id: "batch",
			sourceOrgId: SOURCE,
			targetOrgId: TARGET,
			teacherUserId: "colleague",
			status,
			releasedAt: released ? now() : null,
		});
		if (locked) {
			await h.db
				.insert(schema.userWriteLock)
				.values({ userId: "colleague", batchId: "batch" });
		}
	}

	test.each(CASES)(
		"$status, locked $locked, released $released",
		async (one) => {
			await addBatch(one);
			for (const [who, id] of [
				[TEACHER, "open:a"],
				[OWNER, "open:b"],
			] as const) {
				const before = await invoiceOf(id);
				expect(await markPaid(who, id), who).toEqual(
					one.refused ? REFUSED : DONE,
				);
				expect(await invoiceOf(id), who).toEqual(
					one.refused ? before : { ...before, status: "paid", method: "CK" },
				);
			}
			// Nơi không liên quan tới lần gộp thì không đổi gì.
			expect(await markPaid(OTHER, "open:c")).toEqual(DONE);
		},
	);

	test("an invoice of another organization stays indistinguishable from none", async () => {
		await addBatch({ status: "applied", locked: true, refused: true });
		expect(await markPaid(OWNER, "open:a")).toEqual(NOT_FOUND);
		expect(await markPaid(OWNER, "open:c")).toEqual(NOT_FOUND);
		expect(await markPaid(OWNER, "missing")).toEqual(NOT_FOUND);
	});
});

describe("through a whole merge and its take-back", () => {
	test("refused from the move until the check has passed", async () => {
		const batchId = await applyMerge(h);
		expect(await markPaid(OWNER, "open:a")).toEqual(REFUSED);
		wait();
		expect(await finish(batchId)).toEqual({ ok: true });
		expect(await markPaid(OWNER, "open:a")).toEqual(DONE);
		// Bấm lại vẫn chỉ thay phương thức.
		expect(await markPaid(OWNER, "open:a", "Tiền mặt")).toEqual(DONE);
		expect(await invoiceOf("open:a")).toMatchObject({
			status: "paid",
			method: "Tiền mặt",
		});
	});

	test("a released take-back can still be finished after the button was used", async () => {
		const batchId = await merge(h);
		await takeBack(h, batchId);
		wait();
		const input = { batchId, adminUserId: OWNER };
		succeeded(
			await releaseStep(
				h.db,
				{ ...input, reason: "Chưa đối chiếu được" },
				now(),
			),
		);
		// Giáo viên đã ghi lại được, nhưng nút này vẫn bị từ chối.
		expect(await markPaid(TEACHER, "open:a")).toEqual(REFUSED);
		expect(await markPaid(OWNER, "open:b")).toEqual(REFUSED);
		succeeded(await resumeStep(h.db, input, now));
		expect(await markPaid(OWNER, "open:b")).toEqual(REFUSED);
		wait();
		expect(await finish(batchId)).toEqual({ ok: true });
		expect(await markPaid(TEACHER, "open:a")).toEqual(DONE);
	});
});

describe("the button and the move at the same moment", () => {
	const plan = async () =>
		succeeded(
			await planOrgMerge(
				h.db,
				{ scope: scopeOf(), adminUserId: OWNER },
				environmentAt(h),
			),
		).batchId;
	const apply = async (batchId: string) =>
		succeeded(
			await startMerge(h.db, { batchId, adminUserId: OWNER }, environmentAt(h)),
		);

	test.each([
		[TEACHER, "open:a"],
		[OWNER, "open:b"],
	])(
		"used by %s between the preview and the merge, it is harmless",
		async (who, id) => {
			const batchId = await plan();
			expect(await markPaid(who, id)).toEqual(DONE);
			await apply(batchId);
			wait();
			expect(await finish(batchId)).toEqual({ ok: true });
			expect(await invoiceOf(id)).toMatchObject({
				orgId: TARGET,
				status: "paid",
			});
		},
	);

	test("used between the preview and the take-back, it is harmless", async () => {
		const batchId = await merge(h);
		const { checkId } = succeeded(await checkRollback(h.db, batchId, now()));
		if (!checkId) throw new Error("cannot be taken back");
		expect(await markPaid(OWNER, "open:a")).toEqual(DONE);
		succeeded(
			await startUndo(h.db, { batchId, checkId, adminUserId: OWNER }, now()),
		);
		wait();
		expect(await finish(batchId)).toEqual({ ok: true });
		expect(await invoiceOf("open:a")).toMatchObject({
			orgId: SOURCE,
			status: "paid",
		});
	});

	test("the move that commits after the request was admitted refuses it", async () => {
		const batchId = await plan();
		h.interruptBefore(MARK_PAID, () => apply(batchId));
		expect(await markPaid(OWNER, "open:b")).toEqual(REFUSED);
		expect(h.isInterruptionPending()).toBe(false);
		expect(await invoiceOf("open:b")).toMatchObject({ status: "unpaid" });
	});

	test("the invoice that left during the request is not touched", async () => {
		const batchId = await plan();
		h.interruptBefore(MARK_PAID, () => apply(batchId));
		expect(await markPaid(TEACHER, "open:a")).toEqual(NOT_FOUND);
		expect(h.isInterruptionPending()).toBe(false);
		expect(await invoiceOf("open:a")).toMatchObject({
			orgId: TARGET,
			status: "unpaid",
		});
		wait();
		expect(await finish(batchId)).toEqual({ ok: true });
	});

	test("the button that commits right before the move is recorded by it", async () => {
		const batchId = await plan();
		h.interruptBefore(/insert into "?org_merge_ledger/i, async () => {
			expect(await markPaid(TEACHER, "open:a")).toMatchObject({ status: 423 });
			expect(await markPaid(OWNER, "open:b")).toEqual(DONE);
		});
		await apply(batchId);
		expect(h.isInterruptionPending()).toBe(false);
		wait();
		expect(await finish(batchId)).toEqual({ ok: true });
	});
});
