import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Db } from "../../app";
import { ensureWallet } from "../credits/wallet";
import { ingestTransaction } from "../payments/ingest-transaction";
import {
	finishStep,
	type StepResult,
	startMerge,
	startUndo,
} from "./merge-control";
import { planOrgMerge, SETTLE_MS } from "./merge-run";
import {
	asStudent,
	CLASS,
	PENDING,
	PROMPT,
	seedLiveClass,
} from "./merge-scenario-fixtures";
import { readMergeStates } from "./merge-state";
import {
	addSecondSource,
	applyMerge,
	compare,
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
	snapshot,
	succeeded,
	TARGET,
	takeBack,
	undo,
} from "./merge-test-fixtures";
import { checkRollback } from "./rollback-run";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const OWNER = "center-owner";
let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await seedEveryTable(h.db, TARGET, "b");
	await seedLiveClass(h);
	await makeOld(h);
});
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
const run = (statement: string) => h.client.execute(statement);
const finish = (batchId: string) => finishStep(h.db, batchId, now());
const rowOf = async (table: string, id: string, key = "id") =>
	(await snapshot(h))[table]?.find((row) => row[key] === id);

/** `between` chạy sau mọi lượt đọc, ngay trước lô ghi đầu tiên. */
function pausedBeforeWriting(db: Db, between: () => Promise<unknown>): Db {
	let paused = false;
	return new Proxy(db, {
		get(target, name, receiver) {
			if (name !== "batch") return Reflect.get(target, name, receiver);
			const batch: Db["batch"] = async (statements) => {
				if (!paused) {
					paused = true;
					await between();
				}
				return target.batch(statements);
			};
			return batch;
		},
	});
}

const pay = (db: Db, accountNumber: string, orgId?: string) =>
	ingestTransaction(
		db,
		{
			transactionId: "txn-1",
			transferType: "in",
			amount: 500_000,
			accountNumber,
			content: "TOSAB12CD34 hoc phi",
			paymentCode: null,
			referenceCode: "ref-1",
			transactionDate: "2026-06-01 10:00:00",
			rawJson: "{}",
			orgId,
		},
		{ saveNoCode: true },
	);
const PAID = { status: "paid", paid_amount: 500_000 };

describe("a payment that arrives while the data moves", () => {
	test("the invoice is paid after the merge", async () => {
		let batchId = "";
		const slow = pausedBeforeWriting(h.db, async () => {
			batchId = await applyMerge(h);
		});
		expect(await pay(slow, "1111111111")).toBe("matched");
		// Phụ huynh thấy "đã đóng" ngay, không phải chờ tới bước đối chiếu.
		expect(await rowOf("invoice", "live-invoice")).toMatchObject(PAID);
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toEqual({ ok: true });
		expect(await rowOf("invoice", "live-invoice")).toMatchObject({
			...PAID,
			org_id: TARGET,
		});
		expect(
			await rowOf("payment_transaction", "txn-1", "provider_txn_id"),
		).toMatchObject({ org_id: TARGET, match_status: "matched" });
	});

	test("a reconciliation that started before the merge still finds the invoice", async () => {
		await applyMerge(h);
		expect(await pay(h.db, "1111111111", SOURCE)).toBe("matched");
		expect(await rowOf("invoice", "live-invoice")).toMatchObject(PAID);
		expect(
			await rowOf("payment_transaction", "txn-1", "provider_txn_id"),
		).toMatchObject({ org_id: TARGET, unmatched_reason: "" });
	});

	test("a reconciliation keeps money of its own account that names a foreign code", async () => {
		await run(
			`UPDATE org_bank_link SET va_code = 'MMY' WHERE org_id = '${SOURCE}'`,
		);
		await run(
			`UPDATE org_bank_link SET account_number = '1111111111' WHERE org_id = '${TARGET}'`,
		);
		expect(await pay(h.db, "1111111111", TARGET)).toBe("unmatched");
		expect(
			await rowOf("payment_transaction", "txn-1", "provider_txn_id"),
		).toMatchObject({ org_id: TARGET, unmatched_reason: "foreign_code" });
	});

	test("the invoice is paid after the take-back", async () => {
		const batchId = await merge(h);
		const slow = pausedBeforeWriting(h.db, () => takeBack(h, batchId));
		expect(await pay(slow, "9999999999")).toBe("matched");
		// Phụ huynh thấy "đã đóng" ngay, không phải chờ tới bước đối chiếu.
		expect(await rowOf("invoice", "live-invoice")).toMatchObject(PAID);
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toEqual({ ok: true });
		expect(await rowOf("invoice", "live-invoice")).toMatchObject({
			...PAID,
			org_id: SOURCE,
		});
	});

	test.each(["merge", "take-back"] as const)(
		"an invoice that missed its payment is recomputed when the %s ends",
		async (stage) => {
			const batchId = await (stage === "merge" ? applyMerge(h) : merge(h));
			if (stage === "take-back") await takeBack(h, batchId);
			const left = stage === "merge" ? SOURCE : TARGET;
			await run(
				`INSERT INTO payment_transaction (id, org_id, provider_txn_id, bank_account_xid, amount, content, reference_code, transaction_date, invoice_id, match_status, unmatched_reason, raw)
					VALUES ('late', '${left}', 'late', '1', 500000, '', '', '', 'live-invoice', 'matched', '', '')`,
			);
			h.clock.now += SETTLE_MS;
			expect(await finish(batchId)).toEqual({ ok: true });
			expect(await rowOf("invoice", "live-invoice")).toMatchObject(PAID);
		},
	);
});

test("a survey answered while the data moves is answered at the center", async () => {
	const { batch } = h.db;
	let batchId = "";
	h.db.batch = async (statements) => {
		h.db.batch = batch;
		batchId = await applyMerge(h);
		return batch.call(h.db, statements) as never;
	};
	const answered = await asStudent(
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
						text: "Lớp rất vui",
					},
				],
			},
		},
	);
	expect([answered.status, await answered.json()]).toEqual([
		201,
		expect.anything(),
	]);
	h.clock.now += SETTLE_MS;
	expect(await finish(batchId)).toEqual({ ok: true });
	expect(await rowOf("feedback_dispatch", `dispatch-${PENDING}`)).toMatchObject(
		{ org_id: TARGET, status: "submitted" },
	);
	expect(
		await rowOf("feedback_response", `dispatch-${PENDING}`, "dispatch_id"),
	).toMatchObject({ org_id: TARGET });
});

describe("private content over several merges", () => {
	test("an item written at the center is private again at the next center", async () => {
		const first = await merge(h);
		h.clock.now += 60_000;
		await run(
			`INSERT INTO assignment_prompt SELECT ${await promptColumns("'written-there'", TARGET)} FROM assignment_prompt WHERE id = '${PROMPT}'`,
		);
		await run(
			`INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id, class_id) VALUES ('prompt', 'written-there', '${TARGET}', 'teacher-one', '${CLASS}')`,
		);
		await undo(h, first);
		expect(await rowOf("assignment_prompt", "written-there")).toMatchObject({
			org_id: SOURCE,
		});
		expect(
			await rowOf("prompt_owner", "written-there", "item_id"),
		).toMatchObject({ org_id: SOURCE });

		const NEXT = "org-center-two";
		await h.addCenter(NEXT);
		await run(
			`INSERT INTO org_bank_link (org_id, status, account_number) VALUES ('${NEXT}', 'linked', '8888888888')`,
		);
		await openCenter(h, NEXT);
		await makeOld(h);
		await run(
			`UPDATE org_bank_link SET last_reconciled_at = ${Math.floor(h.clock.now / 1000)}`,
		);
		const before = await snapshot(h);
		const second = await merge(h, { ...scopeOf(), targetOrgId: NEXT });
		expect(
			await rowOf("prompt_owner", "written-there", "item_id"),
		).toMatchObject({
			org_id: NEXT,
			owner_user_id: "teacher-one",
			class_id: null,
		});
		await undo(h, second);
		expect(compare(before, await snapshot(h))).toEqual({
			changed: [],
			added: {},
			removed: {},
		});
	});

	async function promptColumns(id: string, orgId: string) {
		const { columns } = await run("SELECT * FROM assignment_prompt LIMIT 1");
		return columns
			.map((column) =>
				column === "id" ? id : column === "org_id" ? `'${orgId}'` : column,
			)
			.join(", ");
	}
});

describe("a workspace that is in use", () => {
	const plan = async () =>
		succeeded(
			await planOrgMerge(
				h.db,
				{ scope: scopeOf(), adminUserId: OWNER },
				environmentAt(h),
			),
		).batchId;
	const start = (batchId: string, adminUserId = OWNER) =>
		startMerge(h.db, { batchId, adminUserId }, environmentAt(h));

	test("new rows since the preview do not stop the merge", async () => {
		const batchId = await plan();
		await run(
			`INSERT INTO student (id, org_id, name) VALUES ('since', '${SOURCE}', 'Mới')`,
		);
		expect(await start(batchId)).toEqual({ ok: true });
		expect(await rowOf("student", "since")).toMatchObject({ org_id: TARGET });
	});

	test("a new blocker or another money condition does", async () => {
		const blocked = await plan();
		await run(
			`INSERT INTO student (id, org_id, name, email) VALUES ('since', '${SOURCE}', 'Mới', 'same@example.com'), ('kept', '${TARGET}', 'Cũ', 'same@example.com')`,
		);
		expect(await start(blocked)).toMatchObject({
			ok: false,
			reason: "blocked",
		});
		await run("DELETE FROM student WHERE id = 'since'");
		const changed = await plan();
		await run(
			`INSERT INTO credit_wallet (org_id, balance, plan_kind) VALUES ('${SOURCE}', 0, 'monthly') ON CONFLICT DO UPDATE SET plan_kind = 'monthly'`,
		);
		expect(await start(changed)).toEqual({ ok: false, reason: "changed" });
		const [state] = await readMergeStates(h.db, now(), changed);
		expect(state?.teacherLocked).toBe(false);
	});

	test("the row limit counts what is there when the merge runs", async () => {
		const batchId = await plan();
		expect(
			await startMerge(
				h.db,
				{ batchId, adminUserId: OWNER },
				{ ...environmentAt(h), maxTakeBackLoad: 1 },
			),
		).toMatchObject({
			reason: "blocked",
			report: { blockers: [{ code: "TOO_MANY_ROWS" }] },
		});
	});

	test("two admins who press at the same time get one merge and one take-back", async () => {
		await addSecondSource(h);
		const batchId = await plan();
		const isEnd = (result: StepResult) =>
			result.ok || result.reason === "changed" || result.reason === "busy";
		const merged = await Promise.all([
			start(batchId),
			start(batchId, "other-admin"),
			start(batchId),
		]);
		expect(merged.some(({ ok }) => ok)).toBe(true);
		expect(merged.every(isEnd)).toBe(true);
		h.clock.now += SETTLE_MS;
		const finished = await Promise.all([finish(batchId), finish(batchId)]);
		expect(finished).toContainEqual({ ok: true });
		expect(
			(await snapshot(h)).credit_usage_log?.filter(
				(row) => row.ref_id === batchId,
			),
		).toEqual([]);

		const { checkId } = succeeded(await checkRollback(h.db, batchId, now()));
		const input = { batchId, checkId: checkId ?? "", adminUserId: OWNER };
		const undone = await Promise.all([
			startUndo(h.db, input, now()),
			startUndo(h.db, input, now()),
		]);
		expect(undone.some(({ ok }) => ok)).toBe(true);
		h.clock.now += SETTLE_MS;
		await Promise.all([finish(batchId), finish(batchId)]);
		const [state] = await readMergeStates(h.db, now(), batchId);
		expect(state).toMatchObject({ phase: "undone", teacherLocked: false });
		expect(await rowOf("enrollment", `enroll-${PENDING}`)).toMatchObject({
			org_id: SOURCE,
		});
	});
});

describe("the wait starts when the data has moved", () => {
	test("a batch that took long does not shorten it", async () => {
		const batchId = succeeded(
			await planOrgMerge(
				h.db,
				{ scope: scopeOf(), adminUserId: OWNER },
				environmentAt(h),
			),
		).batchId;
		const done = new Date(h.clock.now + 25_000);
		succeeded(
			await startMerge(
				h.db,
				{ batchId, adminUserId: OWNER },
				{ ...environmentAt(h), clock: () => done },
			),
		);
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toMatchObject({
			ok: false,
			reason: "too-early",
			retryAt: new Date(done.getTime() + SETTLE_MS),
		});
		h.clock.now += 25_000;
		expect(await finish(batchId)).toEqual({ ok: true });
	});

	test("the credits screen that is still open creates no second wallet", async () => {
		await run(`DELETE FROM credit_wallet WHERE org_id = '${SOURCE}'`);
		const batchId = await applyMerge(h);
		await ensureWallet(h.db, SOURCE);
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toEqual({ ok: true });
	});

	test("a worker that died right after the batch: the first check starts the wait", async () => {
		const batchId = await applyMerge(h);
		await run("UPDATE org_merge_batch SET settle_from = NULL");
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toMatchObject({
			ok: false,
			reason: "too-early",
		});
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toEqual({ ok: true });
	});
});
