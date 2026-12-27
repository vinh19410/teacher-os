import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Db } from "../../app";
import { type MergeBatch, readMergeBatch } from "./merge-batch";
import { finishStep, startMerge, startUndo } from "./merge-control";
import { planOrgMerge, SETTLE_MS } from "./merge-run";
import {
	CLASS,
	ORG_RULE,
	PENDING,
	SURVEYED,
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
	SOURCE_TWO,
	scopeOf,
	scopeTwo,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	TEACHER,
	takeBack,
	undo,
} from "./merge-test-fixtures";
import { releaseStep, resumeStep } from "./release";
import { checkRollback } from "./rollback-run";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const ADMIN = "center-owner";
const REASON = "Bước đối chiếu bị dừng nhiều lần";
let h: MergeHarness;

async function open() {
	h = await createMergeHarness({
		getSepay: () => ({ webhookSecret: "test" }),
	});
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await seedEveryTable(h.db, TARGET, "b");
	await seedLiveClass(h);
	await makeOld(h);
}
beforeEach(open);
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
const wait = () => {
	h.clock.now += SETTLE_MS;
};
const finish = (batchId: string, db: Db = h.db) =>
	finishStep(db, batchId, now());
const release = (batchId: string, db: Db = h.db, timeoutMs?: number) =>
	releaseStep(
		db,
		{ batchId, adminUserId: ADMIN, reason: REASON },
		now(),
		timeoutMs,
	);
const resume = (batchId: string) =>
	resumeStep(h.db, { batchId, adminUserId: ADMIN }, now);
async function stateOf(batchId: string) {
	const [state] = await readMergeStates(h.db, now(), batchId);
	if (!state) throw new Error("no such batch");
	return state;
}
async function batchOf(batchId: string): Promise<MergeBatch> {
	const batch = await readMergeBatch(h.db, batchId);
	if (!batch) throw new Error("no such batch");
	return batch;
}
const addNotice = (id: string, orgId: string) =>
	h.db.insert(schema.notif).values({ id, orgId, text: "Mới", time: "" });

/** Cơ sở dữ liệu mà lô thứ `k` không tới nơi. */
function failingAt(k: number) {
	let count = 0;
	const db = new Proxy(h.db, {
		get(target, name, receiver) {
			if (name !== "batch") return Reflect.get(target, name, receiver);
			const batch: Db["batch"] = async (statements) => {
				count += 1;
				if (count === k) throw new Error("the database did not answer");
				return target.batch(statements);
			};
			return batch;
		},
	});
	return { db, failed: () => count >= k };
}

/** Mọi lúc mà giáo viên đang bị khóa và dữ liệu đã chuyển, và bước chạy lúc đó. */
const LOCKED: Readonly<
	Record<string, () => Promise<{ id: string; run(db: Db): Promise<unknown> }>>
> = {
	"finishing a merge": async () => {
		const id = await applyMerge(h);
		await addNotice("late", SOURCE);
		wait();
		return { id, run: (db) => finish(id, db) };
	},
	"taking back an unchecked merge": async () => {
		const id = await applyMerge(h);
		wait();
		return {
			id,
			run: async (db) => {
				const { checkId } = succeeded(await checkRollback(h.db, id, now()));
				if (!checkId) throw new Error("cannot be taken back");
				return startUndo(
					db,
					{ batchId: id, checkId, adminUserId: ADMIN },
					now(),
				);
			},
		};
	},
	"finishing a take-back": async () => {
		const id = await merge(h);
		await takeBack(h, id);
		await h.db.insert(schema.lesson).values({
			id: "late",
			orgId: TARGET,
			classId: CLASS,
			enrollmentId: `enroll-${SURVEYED}`,
			date: "2026-06-20",
			day: 6,
			time: "18:00",
			dur: 90,
		});
		wait();
		return { id, run: (db) => finish(id, db) };
	},
};

describe.each(Object.keys(LOCKED))("a run that breaks while %s", (name) => {
	test("the teacher can always be released, and the check still ends clean", async () => {
		let breaks = 0;
		for (let k = 1; ; k += 1) {
			if (k > 1) {
				h.close();
				await open();
			}
			const start = LOCKED[name];
			if (!start) throw new Error(name);
			const { id, run } = await start();
			const { db, failed } = failingAt(k);
			await run(db).catch(() => undefined);
			if (!failed()) break;
			breaks += 1;
			// Bước đó có thể đã hoàn tác xong trước khi hỏng; khi đó phải chờ thêm.
			wait();

			expect(await release(id), `batch ${k}`).toEqual({ ok: true });
			const released = await stateOf(id);
			expect(released).toMatchObject({
				phase: expect.stringMatching(/^(undo-)?released$/),
				actions: ["resume"],
				teacherLocked: false,
				release: {
					reason: REASON,
					lastFailure: { code: "OUTCOME_UNKNOWN" },
					rowsLeft: expect.any(Array),
				},
			});
			expect(await finish(id)).toMatchObject({ reason: "wrong-status" });

			expect(await resume(id)).toEqual({ ok: true });
			expect(await stateOf(id)).toMatchObject({
				teacherLocked: true,
				release: null,
				continueAt: new Date(h.clock.now + SETTLE_MS).toISOString(),
			});
			expect(await finish(id)).toMatchObject({ reason: "too-early" });
			wait();
			// Không có xác nhận nào đi kèm, nên thành công nghĩa là không còn chỗ lệch.
			expect(await finish(id), `batch ${k}`).toEqual({ ok: true });
			expect(await stateOf(id)).toMatchObject({
				phase: expect.stringMatching(/^(merged|undone)$/),
				teacherLocked: false,
			});
		}
		expect(breaks).toBeGreaterThan(2);
	});
});

describe("releasing", () => {
	test("is refused before the wait is over and outside a locked run", async () => {
		const id = await applyMerge(h);
		expect(await release(id)).toMatchObject({ reason: "too-early" });
		expect((await batchOf(id)).locked).toBe(true);
		expect(await resume(id)).toEqual({ ok: true });
		wait();
		succeeded(await finish(id));
		for (const step of [release, resume]) {
			expect(await step(id)).toMatchObject({ reason: "wrong-status" });
		}
		expect(await release("none")).toEqual({ ok: false, reason: "not-found" });
	});

	test("starts the wait when the server died right after the move", async () => {
		const id = await applyMerge(h);
		await h.db.update(schema.orgMergeBatch).set({ settleFrom: null });
		wait();
		expect(await release(id)).toMatchObject({ reason: "too-early" });
		wait();
		expect(await release(id)).toEqual({ ok: true });
	});

	test("does not depend on what can be measured", async () => {
		for (const broken of ["failing", "slow"]) {
			if (broken === "slow") {
				h.close();
				await open();
			}
			const id = await applyMerge(h);
			await addNotice("late", SOURCE);
			wait();
			const { batch } = h.db;
			let first = true;
			h.db.batch = (statements) => {
				if (!first) return batch.call(h.db, statements) as never;
				first = false;
				return broken === "slow"
					? new Promise(() => undefined)
					: Promise.reject(new Error("too slow"));
			};
			expect(await release(id, h.db, 20), broken).toEqual({ ok: true });
			expect((await stateOf(id)).release).toMatchObject({ rowsLeft: null });
		}
	});

	test("names the rows that are left and who did it", async () => {
		const id = await applyMerge(h);
		await addNotice("late", SOURCE);
		wait();
		await release(id);
		const [owner] = await h.db
			.select({ name: schema.user.name })
			.from(schema.user)
			.where(eq(schema.user.id, ADMIN));
		expect((await stateOf(id)).release).toEqual({
			releasedAt: now().toISOString(),
			releasedBy: owner?.name,
			reason: REASON,
			lastFailure: null,
			rowsLeft: [{ table: "notif", rows: 1 }],
		});
		// Bấm lần nữa không ghi đè lần đầu.
		h.clock.now += 1_000;
		const before = await snapshot(h);
		expect(await release(id)).toEqual({ ok: true });
		expect(await snapshot(h)).toEqual(before);
	});

	test("lets the teacher write again", async () => {
		const id = await applyMerge(h);
		const save = () =>
			h.request(TEACHER, "/api/kernel/notifs/read-all", { method: "POST" });
		expect((await save()).status).toBe(423);
		wait();
		await release(id);
		expect((await save()).status).not.toBe(423);
		await resume(id);
		expect((await save()).status).toBe(423);
	});
});

describe("a released merge is not a verified one", () => {
	test("no other step works on it until it is resumed", async () => {
		const id = await applyMerge(h);
		wait();
		const { checkId } = succeeded(await checkRollback(h.db, id, now()));
		await release(id);
		const input = { batchId: id, checkId: checkId ?? "", adminUserId: ADMIN };
		expect(await startUndo(h.db, input, now())).toMatchObject({
			reason: "wrong-status",
		});
		expect(await checkRollback(h.db, id, now())).toMatchObject({
			reason: "wrong-status",
		});
		await resume(id);
		// Lần xem trước từ trước lúc mở khóa không còn dùng được.
		expect(await startUndo(h.db, input, now())).toMatchObject({
			reason: "stale",
		});
		await undo(h, id);
		expect((await stateOf(id)).phase).toBe("undone");
	});

	test("the same teacher or center has to wait, others do not", async () => {
		const other = "org-center-two";
		await h.addCenter(other);
		await openCenter(h, other);
		await h.db
			.insert(schema.orgBankLink)
			.values({ orgId: other, status: "linked", accountNumber: "8888888888" });
		await addSecondSource(h);
		const plan = (sourceOrgId: string, targetOrgId: string) =>
			planOrgMerge(
				h.db,
				{
					scope: { ...scopeOf(), sourceOrgId, targetOrgId },
					adminUserId: ADMIN,
				},
				environmentAt(h),
			);
		const blockers = async (sourceOrgId: string, targetOrgId: string) => {
			const result = await plan(sourceOrgId, targetOrgId);
			return result.ok || result.reason !== "blocked"
				? []
				: result.report.blockers.map(({ code }) => code);
		};
		const id = await merge(h);
		await takeBack(h, id);
		wait();
		await release(id);
		const code = "RELEASED_MERGE_UNVERIFIED";
		expect(await blockers(SOURCE, TARGET)).toContain(code);
		expect(await blockers(SOURCE, other)).toContain(code);
		expect(await blockers(SOURCE_TWO, TARGET)).toContain(code);
		const elsewhere = succeeded(await plan(SOURCE_TWO, other));
		succeeded(
			await startMerge(
				h.db,
				{ batchId: elsewhere.batchId, adminUserId: ADMIN },
				environmentAt(h),
			),
		);
		// Cả hệ thống chỉ có một lô được giữ khóa.
		expect(await resume(id)).toEqual({ ok: false, reason: "busy" });
		wait();
		succeeded(await finish(elsewhere.batchId));
		succeeded(await resume(id));
		wait();
		succeeded(await finish(id));
		expect(await blockers(SOURCE, TARGET)).toEqual([]);
	});

	test("a merge that was approved before the release does not start", async () => {
		await addSecondSource(h);
		const id = await applyMerge(h);
		const next = succeeded(
			await planOrgMerge(
				h.db,
				{ scope: scopeTwo, adminUserId: ADMIN },
				environmentAt(h),
			),
		);
		wait();
		await release(id);
		expect(
			await startMerge(
				h.db,
				{ batchId: next.batchId, adminUserId: ADMIN },
				environmentAt(h),
			),
		).toMatchObject({
			reason: "blocked",
			report: { blockers: [{ code: "RELEASED_MERGE_UNVERIFIED" }] },
		});
	});

	test.each(["merge", "take-back"] as const)(
		"a check of a %s that was running does not unlock the later run",
		async (stage) => {
			const id = await (stage === "merge" ? applyMerge(h) : merge(h));
			if (stage === "take-back") await takeBack(h, id);
			wait();
			const { batch } = h.db;
			// Mở khóa rồi khóa lại chen vào ngay trước lô mở khóa của bước đối chiếu.
			let raced = false;
			h.db.batch = async (statements) => {
				const last = statements.at(-1);
				const text =
					last && "toSQL" in last && typeof last.toSQL === "function"
						? String(last.toSQL().sql)
						: "";
				if (!raced && text.startsWith('delete from "user_write_lock"')) {
					raced = true;
					h.db.batch = batch;
					succeeded(await release(id));
					h.clock.now += 1_000;
					succeeded(await resume(id));
				}
				return batch.call(h.db, statements) as never;
			};
			await finish(id);
			expect(raced).toBe(true);
			expect(await batchOf(id)).toMatchObject({
				status: stage === "merge" ? "applied" : "rolled_back",
				locked: true,
			});
		},
	);
});

describe("after a released take-back", () => {
	test("what the teacher changed at home can be confirmed, damage cannot", async () => {
		const before = await snapshot(h);
		const id = await merge(h);
		await takeBack(h, id);
		wait();
		await release(id);
		await h.db
			.update(schema.enrollment)
			.set({ status: "removed" })
			.where(eq(schema.enrollment.studentId, SURVEYED));
		await h.db
			.update(schema.orgBankLink)
			.set({ accountNumber: "7777777777" })
			.where(eq(schema.orgBankLink.orgId, SOURCE));
		await h.db.delete(schema.lesson).where(eq(schema.lesson.classId, CLASS));
		succeeded(await resume(id));
		wait();
		const refused = await finish(id);
		if (refused.ok || !("verification" in refused)) throw new Error("finished");
		const { differences } = refused.verification;
		expect(differences.map(({ check }) => check).sort()).toEqual([
			"bank:sourceLink",
			"rows:lesson",
			"students:active",
		]);
		const accepted = differences.map(({ check, rows, seen = "" }) => ({
			check,
			rows,
			seen,
		}));
		await h.db.update(schema.invoice).set({ amount: 1 });
		expect(await finishStep(h.db, id, now(), accepted)).toMatchObject({
			reason: "split-mismatch",
		});
		for (const { id: invoiceId, amount } of before.invoice ?? []) {
			await h.db
				.update(schema.invoice)
				.set({ amount: Number(amount) })
				.where(eq(schema.invoice.id, String(invoiceId)));
		}
		expect(await finishStep(h.db, id, now(), accepted)).toEqual({ ok: true });
	});

	test("work done in between stays, and the rest is as before the merge", async () => {
		const before = await snapshot(h);
		const id = await merge(h);
		await takeBack(h, id);
		wait();
		await release(id);
		await addNotice("while-released", SOURCE);
		succeeded(await resume(id));
		wait();
		succeeded(await finish(id));
		expect(compare(before, await snapshot(h))).toMatchObject({
			changed: [],
			removed: {},
			added: { notif: expect.anything() },
		});
	});
});

describe("damage while the teacher is locked at home", () => {
	const damage = async () => {
		await h.db
			.delete(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, LOST));
		await relink("6666666666");
	};
	const LOST = "live-attempt";
	const relink = (accountNumber: string) =>
		h.db
			.update(schema.orgBankLink)
			.set({ accountNumber })
			.where(eq(schema.orgBankLink.orgId, SOURCE));
	const removeEnrollment = () =>
		h.db
			.update(schema.enrollment)
			.set({ status: "removed" })
			.where(eq(schema.enrollment.studentId, SURVEYED));
	const releaseAndResume = async (id: string) => {
		succeeded(await release(id));
		succeeded(await resume(id));
		wait();
	};
	/** Chỗ lệch hiện có, và chỗ nào xác nhận được. */
	async function found(id: string, db: Db = h.db) {
		const result = await finish(id, db);
		if (result.ok || !("verification" in result)) {
			throw new Error(JSON.stringify(result));
		}
		return result.verification.differences.toSorted((a, b) =>
			a.check.localeCompare(b.check),
		);
	}
	const BANK = "bank:sourceLink";
	const ATTEMPT = "rows:quiz_attempt";
	const refused = (check: string, direction: "fewer" | "changed") => ({
		check,
		rows: 1,
		direction,
	});
	const REFUSED = [refused(BANK, "changed"), refused(ATTEMPT, "fewer")];
	/** Như trên sau khi mở khóa, khi lần đối chiếu trước đó đã thấy chúng. */
	const OLDER = REFUSED.map((one) => ({ ...one, refusedBefore: 1 }));
	const ACCEPTABLE = REFUSED.map((one) => ({
		...one,
		acceptable: true,
		seen: expect.any(String),
		// Dòng đã bị xóa thì không còn tên để nêu.
		...(one.check === BANK ? { examples: ["Số tài khoản"] } : {}),
	}));

	/** Các lần mở khóa, và cách bắt đầu hoàn tác. */
	const ORDERS: [string, { merge?: true; undo?: true; unchecked?: true }][] = [
		["never", {}],
		["during the merge", { merge: true }],
		[
			"during a merge that is taken back unchecked",
			{ merge: true, unchecked: true },
		],
		["during the take-back", { undo: true }],
		["during both", { merge: true, undo: true }],
		[
			"during both, the merge unchecked",
			{ merge: true, undo: true, unchecked: true },
		],
	];
	test.each(ORDERS)("released %s", async (_, order) => {
		const id = await applyMerge(h);
		wait();
		if (order.merge) await releaseAndResume(id);
		if (!order.unchecked) succeeded(await finish(id));
		await takeBack(h, id);
		wait();
		if (order.undo) await releaseAndResume(id);
		await damage();
		expect(await found(id)).toEqual(order.undo ? ACCEPTABLE : REFUSED);
	});

	const takenBack = async () => {
		const id = await merge(h);
		await takeBack(h, id);
		wait();
		return id;
	};

	test("a release does not turn damage that was already seen into the teacher's work", async () => {
		const attempts = await h.db.select().from(schema.quizAttempt);
		const id = await takenBack();
		await damage();
		expect(await found(id)).toEqual(REFUSED);

		// Mở khóa hai lần liền cũng vậy.
		for (let i = 0; i < 2; i += 1) {
			succeeded(await release(id));
			expect((await stateOf(id)).release?.lastFailure).toMatchObject({
				code: "VERIFICATION_FAILED",
				differences: expect.arrayContaining([
					{ check: BANK, rows: 1 },
					{ check: ATTEMPT, rows: 1 },
				]),
			});
			if (i === 0) await removeEnrollment();
			succeeded(await resume(id));
			wait();
			const differences = await found(id);
			expect(differences).toEqual([
				...OLDER,
				{
					check: "students:active",
					rows: 1,
					direction: "fewer",
					acceptable: true,
					seen: expect.any(String),
					examples: [expect.stringMatching(/^\S.* \(.+\)$/)],
				},
			]);
			const seenBefore = JSON.parse((await batchOf(id)).countsJson).refused
				.split;
			const everything = [...differences, ...seenBefore].map(
				({ check, rows, seen = "" }) => ({ check, rows, seen }),
			);
			expect(await finishStep(h.db, id, now(), everything)).toMatchObject({
				reason: "split-mismatch",
			});
		}

		// Lối ra là sửa dữ liệu, như khi chưa từng mở khóa.
		await relink("1111111111");
		const lost = attempts.find((one) => one.id === LOST);
		if (!lost) throw new Error("no attempt");
		await h.db.insert(schema.quizAttempt).values(lost);
		const [left, ...rest] = await found(id);
		expect(rest).toEqual([]);
		const { check = "", rows = 0, seen = "" } = left ?? {};
		expect(await finishStep(h.db, id, now(), [{ check, rows, seen }])).toEqual({
			ok: true,
		});
	});

	test("what changed after the release follows the rule for a teacher at work", async () => {
		const id = await takenBack();
		await damage();
		await found(id);
		succeeded(await release(id));
		await relink("7777777777");
		succeeded(await resume(id));
		wait();
		expect(await found(id)).toEqual([ACCEPTABLE[0], OLDER[1]]);
	});

	test("a release during the merge says nothing about the take-back", async () => {
		const id = await applyMerge(h);
		wait();
		await releaseAndResume(id);
		succeeded(await finish(id));
		await takeBack(h, id);
		wait();
		const { rowsAffected } = await h.client.execute(
			`DELETE FROM lesson WHERE class_id = '${CLASS}'`,
		);
		await h.db
			.delete(schema.orgBankLink)
			.where(eq(schema.orgBankLink.orgId, SOURCE));
		expect(await found(id)).toEqual([
			{ check: BANK, rows: 2, direction: "changed" },
			{ check: "rows:lesson", rows: rowsAffected, direction: "fewer" },
		]);
	});

	/** Giáo viên được mở khóa trong lúc hoàn tác, rồi làm `work`. */
	async function workedAtHome(work: () => Promise<unknown>) {
		const id = await takenBack();
		succeeded(await release(id));
		await work();
		succeeded(await resume(id));
		wait();
		return id;
	}
	const setLink = (values: Partial<typeof schema.orgBankLink.$inferInsert>) =>
		h.db
			.update(schema.orgBankLink)
			.set(values)
			.where(eq(schema.orgBankLink.orgId, SOURCE));
	const EMPTY = { status: "none", accountNumber: "", vaCode: "" };
	const OLD = JSON.stringify(["1111111111"]);
	const LINKS: [string, () => Promise<unknown>, number, boolean][] = [
		["is still as the merge left it", () => setLink(EMPTY), 2, false],
		[
			"is linked, but to no account",
			() => setLink({ accountNumber: "" }),
			1,
			false,
		],
		[
			"is missing",
			() =>
				h.db
					.delete(schema.orgBankLink)
					.where(eq(schema.orgBankLink.orgId, SOURCE)),
			2,
			false,
		],
		[
			"was removed by the teacher",
			() => setLink({ ...EMPTY, pastBankAccountXids: OLD }),
			2,
			true,
		],
		[
			"was replaced by the teacher",
			() => setLink({ accountNumber: "7777777777", pastBankAccountXids: OLD }),
			1,
			true,
		],
	];
	test.each(LINKS)("the bank link %s", async (_, work, rows, acceptable) => {
		const id = await workedAtHome(work);
		const [one, ...rest] = await found(id);
		expect(rest).toEqual([]);
		expect(one).toMatchObject({ check: BANK, rows, direction: "changed" });
		expect(one?.acceptable).toBe(acceptable ? true : undefined);
	});

	/** Giáo viên sửa liên kết bằng chính màn hình của ứng dụng. */
	async function bankLink(method: "PUT" | "DELETE", body?: object) {
		const res = await h.request(TEACHER, "/api/bank-link", {
			method,
			...(body
				? { body: { bankBin: "970436", holderName: "NGUYEN VAN A", ...body } }
				: {}),
		});
		expect(res.status).toBe(200);
	}
	const OLD_ACCOUNT = "1111111111";
	const withVa = () =>
		h.db
			.update(schema.orgBankLink)
			.set({ vaCode: "MMY", pastBankAccountXids: '["5555555555"]' })
			.where(eq(schema.orgBankLink.orgId, SOURCE));
	const EDITS: [string, () => Promise<unknown>][] = [
		[
			"left the virtual account empty",
			() => bankLink("PUT", { accountNumber: OLD_ACCOUNT }),
		],
		[
			"changed the virtual account",
			() => bankLink("PUT", { accountNumber: OLD_ACCOUNT, vaCode: "ABC" }),
		],
		[
			"linked another account",
			() => bankLink("PUT", { accountNumber: "7777777777" }),
		],
		["removed the link", () => bankLink("DELETE")],
		[
			"removed the link and made it again",
			async () => {
				await bankLink("DELETE");
				await bankLink("PUT", { accountNumber: OLD_ACCOUNT });
			},
		],
	];
	test.each(EDITS)("the teacher %s in the app", async (_, edit) => {
		await withVa();
		const id = await workedAtHome(edit);
		const [one, ...rest] = await found(id);
		expect(rest).toEqual([]);
		expect(one).toMatchObject({ check: BANK, acceptable: true });
		const { check = "", rows = 0, seen = "" } = one ?? {};
		expect(await finishStep(h.db, id, now(), [{ check, rows, seen }])).toEqual({
			ok: true,
		});
	});

	test.each(["before", "after"])(
		"a link that was not given back, noticed %s the release, needs the old account and list",
		async (noticed) => {
			await withVa();
			const id = await takenBack();
			await setLink({ ...EMPTY, pastBankAccountXids: "[]" });
			if (noticed === "before") await found(id);
			const again = async (work: () => Promise<unknown>) => {
				succeeded(await release(id));
				await work();
				succeeded(await resume(id));
				wait();
			};
			const refusedLink = [
				expect.not.objectContaining({ acceptable: expect.anything() }),
			];
			await again(async () => undefined);
			expect(await found(id)).toEqual(refusedLink);
			await again(() => bankLink("PUT", { accountNumber: "7777777777" }));
			expect(await found(id)).toEqual(refusedLink);
			await again(() => bankLink("PUT", { accountNumber: OLD_ACCOUNT }));
			// Ứng dụng không điền lại được danh sách tài khoản cũ.
			await setLink({ pastBankAccountXids: '["5555555555"]' });
			expect(await found(id)).toEqual([
				expect.objectContaining({
					check: BANK,
					rows: 1,
					acceptable: true,
					examples: ["Mã tài khoản ảo"],
				}),
			]);
		},
	);

	test("an empty virtual account next to another account is still a link that was not given back", async () => {
		await h.db
			.update(schema.orgBankLink)
			.set({ vaCode: "MMY" })
			.where(eq(schema.orgBankLink.orgId, SOURCE));
		const id = await workedAtHome(async () => {
			await setLink(EMPTY);
			await bankLink("PUT", { accountNumber: "7777777777" });
		});
		expect(await found(id)).toEqual([
			expect.not.objectContaining({ acceptable: expect.anything() }),
		]);
		succeeded(await release(id));
		await bankLink("PUT", { accountNumber: OLD_ACCOUNT });
		succeeded(await resume(id));
		wait();
		expect(await found(id)).toEqual([
			expect.objectContaining({ check: BANK, acceptable: true }),
		]);
	});

	/** Hỏng khi còn khóa, rồi việc của giáo viên trên cùng loại dữ liệu sau khi mở khóa. */
	interface Masked {
		check: string;
		/** Việc có từ trước khi gộp, và việc của trung tâm trước khi hoàn tác. */
		before?: () => Promise<unknown>;
		atCenter?: () => Promise<unknown>;
		damage: () => Promise<unknown>;
		work: () => Promise<unknown>;
		repair: () => Promise<unknown>;
		rows: { together: number; before: number; left: number };
	}
	const QUESTION = {
		formId: "extra-form",
		type: "textarea" as const,
		label: "Câu hỏi",
	};
	const questions = [0, 1, 2].map((position) => ({
		...QUESTION,
		id: `extra-${position}`,
		position,
	}));
	const dropQuestion = (position: number) =>
		h.db
			.delete(schema.feedbackQuestion)
			.where(eq(schema.feedbackQuestion.id, `extra-${position}`));
	const dropLesson = (number: number) =>
		h.db
			.delete(schema.lesson)
			.where(eq(schema.lesson.id, `lesson-${SURVEYED}-${number}`));
	const setStatus = (studentId: string, status: "active" | "removed") =>
		h.db
			.update(schema.enrollment)
			.set({ status })
			.where(eq(schema.enrollment.studentId, studentId));
	let kept: (typeof schema.lesson.$inferSelect)[] = [];
	const MASKED: [string, Masked][] = [
		[
			"rows with an entry in the ledger",
			{
				check: "rows:lesson",
				before: async () => {
					kept = await h.db.select().from(schema.lesson);
				},
				// Trung tâm tự xóa một buổi trước khi hoàn tác: buổi đó không về và
				// không phải là lệch, nhưng vẫn nằm trong danh sách dòng không còn.
				atCenter: () => dropLesson(1),
				damage: () => dropLesson(2),
				work: () => dropLesson(3),
				repair: async () => {
					const lost = kept.find(({ id }) => id === `lesson-${SURVEYED}-2`);
					if (!lost) throw new Error("no lesson");
					await h.db.insert(schema.lesson).values(lost);
				},
				rows: { together: 2, before: 1, left: 1 },
			},
		],
		[
			"rows that follow their parent",
			{
				check: "rows:feedback_question",
				before: async () => {
					await h.db.insert(schema.feedbackForm).values({
						id: QUESTION.formId,
						orgId: SOURCE,
						title: "Khảo sát thêm",
						createdByUserId: TEACHER,
						createdByEmail: "",
						updatedByUserId: TEACHER,
						updatedByEmail: "",
					});
					await h.db.insert(schema.feedbackQuestion).values(questions);
				},
				damage: () => dropQuestion(0),
				work: () => dropQuestion(1),
				repair: () =>
					h.db.insert(schema.feedbackQuestion).values(questions.slice(0, 1)),
				rows: { together: 2, before: 1, left: 1 },
			},
		],
		[
			"values of rows",
			{
				check: "students:active",
				damage: () => setStatus(SURVEYED, "removed"),
				work: () => setStatus(PENDING, "removed"),
				repair: () => setStatus(SURVEYED, "active"),
				rows: { together: 2, before: 1, left: 1 },
			},
		],
		[
			"the bank link",
			{
				check: BANK,
				before: withVa,
				damage: () => relink("6666666666"),
				work: () => bankLink("PUT", { accountNumber: "6666666666" }),
				repair: () => relink(OLD_ACCOUNT),
				rows: { together: 2, before: 1, left: 1 },
			},
		],
	];
	test.each(MASKED)(
		"what was lost before the release is not hidden by later work: %s",
		async (_, { check, before, atCenter, damage, work, repair, rows }) => {
			await before?.();
			const id = await merge(h);
			await atCenter?.();
			await takeBack(h, id);
			wait();
			await damage();
			expect(await found(id)).toEqual([
				{ check, rows: rows.before, direction: expect.any(String) },
			]);
			// Mở khóa thêm lần nữa không làm chỗ hỏng cũ thành việc của giáo viên, và
			// không làm việc của giáo viên thành chỗ hỏng cũ.
			for (const doWork of [work, async () => undefined]) {
				succeeded(await release(id));
				await doWork();
				succeeded(await resume(id));
				wait();
				expect(await found(id)).toEqual([
					{
						check,
						rows: rows.together,
						direction: expect.any(String),
						refusedBefore: rows.before,
					},
				]);
			}
			await repair();
			const [one, ...rest] = await found(id);
			expect(rest).toEqual([]);
			expect(one).toMatchObject({ check, rows: rows.left, acceptable: true });
			expect(one).not.toHaveProperty("refusedBefore");
			const { seen = "" } = one ?? {};
			expect(
				await finishStep(h.db, id, now(), [{ check, rows: rows.left, seen }]),
			).toEqual({ ok: true });
		},
	);

	test.each([
		["null", null],
		["without a stage", "{}"],
	])(
		"details of the release that are %s are replaced by releasing again",
		async (_, releaseJson) => {
			const id = await workedAtHome(() => dropLesson(3));
			await h.db.update(schema.orgMergeBatch).set({ releaseJson });
			succeeded(await release(id));
			succeeded(await resume(id));
			wait();
			expect(await found(id)).toEqual([
				expect.objectContaining({ check: "rows:lesson", acceptable: true }),
			]);
		},
	);

	const PACKAGES: [string, string, boolean, boolean][] = [
		["price", "price = price + 7", false, true],
		["number of sessions", "total = total + 1", true, false],
		["price and number", "price = 1, total = total + 1", true, true],
	];
	test.each(PACKAGES)(
		"a package with another %s",
		async (_, set, sessions, price) => {
			const [enrollment] = await h.db
				.select({ id: schema.enrollment.id })
				.from(schema.enrollment)
				.where(eq(schema.enrollment.studentId, SURVEYED));
			await h.db.insert(schema.sessionPackage).values({
				id: "bought",
				orgId: SOURCE,
				studentId: SURVEYED,
				enrollmentId: enrollment?.id,
				total: 24,
				price: 3_600_000,
			});
			const change = async () => {
				const { rowsAffected } = await h.client.execute(
					`UPDATE session_package SET ${set} WHERE id = 'bought'`,
				);
				expect(rowsAffected).toBe(1);
			};
			const id = await workedAtHome(change);
			// Mở khóa chỉ làm cho số buổi xác nhận được; giá thì không bao giờ.
			expect(await found(id)).toEqual([
				...(sessions
					? [
							{
								...refused("packages:changed", "changed"),
								acceptable: true,
								seen: expect.any(String),
								examples: [expect.any(String)],
							},
						]
					: []),
				...(price ? [refused("packages:price", "changed")] : []),
			]);
		},
	);

	test("a survey rule that the teacher turned off can be accepted, one that never came back cannot", async () => {
		const RULE = `${ORG_RULE}-2`;
		const turnOff = () =>
			h.db
				.update(schema.feedbackTriggerRule)
				.set({ enabled: false })
				.where(eq(schema.feedbackTriggerRule.id, RULE));
		const locked = await takenBack();
		await turnOff();
		const off = refused("surveys:enabled-rules", "fewer");
		expect(await found(locked)).toEqual([off]);

		h.close();
		await open();
		const id = await workedAtHome(turnOff);
		const [one, ...rest] = await found(id);
		expect(rest).toEqual([]);
		expect(one).toEqual({
			...off,
			acceptable: true,
			seen: expect.any(String),
			examples: [expect.any(String)],
		});
		// Lô hoàn tác không bật lại quy tắc thì ghi chú của nó nói đúng như vậy.
		const note = (value: string) =>
			h.client.execute(
				`UPDATE org_merge_ledger SET new_value = '${value}' WHERE row_id = '${RULE}' AND field = 'check:split:surveys:enabled-rules'`,
			);
		expect((await note("0")).rowsAffected).toBe(1);
		expect(await found(id)).toEqual([
			refused("notRestored:feedback_trigger_rule.enabled", "changed"),
		]);
		await note("1");
		const { check = "", rows = 0, seen = "" } = one ?? {};
		expect(await finishStep(h.db, id, now(), [{ check, rows, seen }])).toEqual({
			ok: true,
		});
	});

	test("a later run that dies does not hide what the last check found", async () => {
		const id = await takenBack();
		await damage();
		await found(id);
		await finish(id, failingAt(1).db).catch(() => undefined);
		succeeded(await release(id));
		expect((await stateOf(id)).release?.lastFailure).toMatchObject({
			code: "OUTCOME_UNKNOWN",
			differences: expect.arrayContaining([{ check: ATTEMPT, rows: 1 }]),
		});
		succeeded(await resume(id));
		wait();
		expect(await found(id)).toEqual(OLDER);
	});

	test("a failure without a check says that nothing was compared", async () => {
		const id = await takenBack();
		await finish(id, failingAt(1).db).catch(() => undefined);
		succeeded(await release(id));
		expect((await stateOf(id)).release?.lastFailure).toMatchObject({
			code: "OUTCOME_UNKNOWN",
			differences: null,
		});
	});

	test("the list of a failed merge check is not taken for the take-back", async () => {
		const id = await applyMerge(h);
		wait();
		await h.db.update(schema.invoice).set({ amount: 1 });
		expect((await found(id)).length).toBeGreaterThan(0);
		succeeded(await release(id));
		expect(
			(await stateOf(id)).release?.lastFailure?.differences,
		).toContainEqual({
			check: "money:invoice-amount",
			rows: expect.any(Number),
		});
		succeeded(await resume(id));
		await takeBack(h, id);
		wait();
		await finish(id, failingAt(1).db).catch(() => undefined);
		succeeded(await release(id));
		expect((await stateOf(id)).release?.lastFailure).toMatchObject({
			differences: null,
		});
	});

	test("a check that was overtaken by the release records nothing", async () => {
		const id = await takenBack();
		await damage();
		// Mở khóa ngay trước khi lượt đối chiếu đang chạy ghi lại điều nó thấy.
		h.interruptBefore(/json_patch\(counts_json/, () => release(id));
		expect(await finish(id)).toMatchObject({ reason: "wrong-status" });
		expect(h.isInterruptionPending()).toBe(false);
		succeeded(await resume(id));
		wait();
		expect(await found(id)).toEqual(ACCEPTABLE);
	});

	const UNREADABLE = ["{", "{}", '{"stage":"later"}', '"split"', null];
	test.each(UNREADABLE)(
		"stored details %s are unknown, not absent",
		async (json) => {
			const id = await takenBack();
			succeeded(await release(id));
			await h.db.update(schema.orgMergeBatch).set({ releaseJson: json });
			const [state] = await readMergeStates(h.db, now());
			expect(state).toMatchObject({
				batchId: id,
				phase: "undo-released",
				actions: ["resume"],
				release: {
					releasedAt: now().toISOString(),
					reason: null,
					lastFailure: null,
					rowsLeft: null,
				},
			});
			succeeded(await resume(id));
			wait();
			// Không biết đã mở khóa lúc nào thì đối chiếu theo cách chặt.
			await damage();
			expect(await found(id)).toEqual(REFUSED);
		},
	);

	test("an unreadable note about the last failure does not stop a release", async () => {
		const id = await takenBack();
		await h.db.update(schema.orgMergeBatch).set({ lastFailureJson: "{" });
		expect(await release(id)).toEqual({ ok: true });
		expect((await stateOf(id)).release).toMatchObject({
			reason: REASON,
			lastFailure: null,
		});
	});
});
