import type {
	OrgMergeAcceptedChange,
	OrgMergeDifference,
} from "@teacher-os/api/org-merge-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ensureWallet } from "../credits/wallet";
import { DELETABLE_TABLES } from "./integrity";
import { inventoryOf } from "./inventory";
import { finishStep } from "./merge-control";
import { SETTLE_MS } from "./merge-run";
import {
	applyMerge,
	createMergeHarness,
	environment,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SOURCE,
	seedEveryTable,
	seedTables,
	snapshot,
	TARGET,
	TEACHER,
	takeBack,
} from "./merge-test-fixtures";
import { FOLLOWING_TABLES, MOVING_TABLES } from "./row-selection";
import { TABLE_RULES } from "./rules";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 30_000 });

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await h.db
		.insert(schema.creditWallet)
		.values({ orgId: SOURCE, balance: 40, planKind: "monthly" });
	await h.db
		.insert(schema.weeklyStudentReportConfig)
		.values({ orgId: SOURCE, enabled: true });
	await h.db.insert(schema.mcpToken).values({
		id: "token",
		orgId: SOURCE,
		userId: TEACHER,
		name: "Claude",
		tokenHash: "hash",
		tokenPrefix: "tos",
	});
	await seedEveryTable(h.db, SOURCE, "a");
	await seedEveryTable(h.db, TARGET, "b");
	const invoice = { orgId: SOURCE, studentId: "student:a", amount: 900 };
	await h.db.insert(schema.invoice).values([
		{ ...invoice, id: "invoice:a2" },
		// Đã được đánh dấu tay từ trước khi gộp, nên không phải là hỏng.
		{ ...invoice, id: "invoice:marked-paid", status: "paid" },
	]);
	await seedTables(h.db, SOURCE, "a2", ["lesson"], () => "a");
	await makeOld(h);
	// Lô đối chiếu phải tự thấy chỗ hỏng, không nhờ khóa ngoại chặn hộ.
	await h.client.execute("PRAGMA foreign_keys = OFF");
});
afterEach(() => h.close());

type Row = Record<string, unknown>;
const run = (sql: string, args: unknown[] = []) =>
	h.client.execute({ sql, args: args as never[] });
const finish = (batchId: string, accepted?: OrgMergeAcceptedChange[]) =>
	finishStep(h.db, batchId, new Date(h.clock.now), accepted);
async function differencesOf(
	batchId: string,
	accepted?: OrgMergeAcceptedChange[],
): Promise<OrgMergeDifference[]> {
	const result = await finish(batchId, accepted);
	if (!("verification" in result)) throw new Error(JSON.stringify(result));
	return result.verification.differences;
}
/** Xác nhận đúng những gì màn hình vừa cho xem. */
const confirm = (
	differences: readonly (OrgMergeDifference | undefined)[],
): OrgMergeAcceptedChange[] =>
	differences.flatMap((one) =>
		one?.seen ? [{ check: one.check, rows: one.rows, seen: one.seen }] : [],
	);
async function acceptedIn(batchId: string): Promise<unknown> {
	const { org_merge_batch = [] } = await snapshot(h);
	const batch = org_merge_batch.find(({ id }) => id === batchId);
	return JSON.parse(String(batch?.counts_json)).accepted;
}

/**
 * Bảng mà đối chiếu cố ý không xét, và vì sao. Bảng mới không có tên ở đây thì
 * phải bị phát hiện khi mất một dòng.
 */
const NOT_CHECKED: Readonly<Record<string, string>> = {
	mcp_token: "Token đã thu hồi; mất dòng cũng không mở thêm quyền nào.",
	credit_usage_log:
		"Sổ credit chỉ ghi thêm; dòng bị mất làm lệch số dư và bị thấy ở ví.",
	weekly_student_report_config:
		"Chỉ là cấu hình gửi báo cáo, chủ nơi đó đặt lại được.",
};

/** Dòng của lần gộp ở một bảng: dòng nhãn `a`, hoặc dòng của giáo viên. */
const belongsToMerge = (row: Row): boolean =>
	Object.entries(row).some(
		([column, value]) =>
			(/^(id|.*_id)$/.test(column) && /:a$/.test(String(value))) ||
			(column === "org_id" && value === SOURCE),
	);

async function deleteAndRestore(table: string, row: Row, batchId: string) {
	const { primaryKey } = inventoryOf(table);
	const where = primaryKey.map((c) => `"${c}" = ?`).join(" AND ");
	await run(
		`DELETE FROM "${table}" WHERE ${where}`,
		primaryKey.map((c) => row[c]),
	);
	const result = await finish(batchId);
	const columns = Object.keys(row);
	await run(
		`INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
		Object.values(row),
	);
	return result;
}

describe.each(["merge", "take-back"] as const)(
	"damage during a %s",
	(stage) => {
		const waiting = async () => {
			const batchId = stage === "merge" ? await applyMerge(h) : await merge(h);
			if (stage === "take-back") await takeBack(h, batchId);
			h.clock.now += SETTLE_MS;
			return batchId;
		};

		test("a missing row of any table keeps the teacher locked", async () => {
			const batchId = await waiting();
			const state = await snapshot(h);
			const missed: string[] = [];
			let tried = 0;
			for (const table of Object.keys(TABLE_RULES)) {
				if (/^(organization|center)$/.test(table)) continue;
				const row = state[table]?.find(belongsToMerge);
				if (!row) continue;
				tried++;
				const result = await deleteAndRestore(table, row, batchId);
				if (result.ok) {
					missed.push(table);
					// Lô đã đối chiếu xong; mở lại để thử bảng tiếp theo.
					await run("UPDATE org_merge_batch SET status = ? WHERE id = ?", [
						stage === "merge" ? "applied" : "rolled_back",
						batchId,
					]);
					await run(
						"INSERT INTO user_write_lock (user_id, batch_id, locked_at) VALUES (?, ?, ?)",
						[TEACHER, batchId, h.clock.now],
					);
				} else {
					expect([table, result]).toMatchObject([
						table,
						{ reason: stage === "merge" ? "mismatch" : "split-mismatch" },
					]);
				}
			}
			expect(tried).toBeGreaterThan(
				MOVING_TABLES.length + FOLLOWING_TABLES.length - 5,
			);
			expect(missed.filter((table) => !NOT_CHECKED[table])).toEqual([]);
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		test("a row in the wrong place, and money that no longer adds up", async () => {
			const batchId = await waiting();
			const here = stage === "merge" ? TARGET : SOURCE;
			const damage: [string, string, string][] = [
				[
					"an unpaid invoice with a payment",
					"UPDATE invoice SET paid_amount = 0 WHERE id = 'invoice:a'",
					"UPDATE invoice SET paid_amount = 1 WHERE id = 'invoice:a'",
				],
				[
					"an invoice with another amount",
					"UPDATE invoice SET amount = amount + 7 WHERE id = 'invoice:a'",
					"UPDATE invoice SET amount = amount - 7 WHERE id = 'invoice:a'",
				],
				[
					"an empty wallet",
					`UPDATE credit_wallet SET balance = balance - 5 WHERE org_id = '${here}'`,
					`UPDATE credit_wallet SET balance = balance + 5 WHERE org_id = '${here}'`,
				],
				[
					"a survey rule that is off",
					"UPDATE feedback_trigger_rule SET enabled = 0 WHERE id = 'feedback_trigger_rule:a'",
					"UPDATE feedback_trigger_rule SET enabled = 1 WHERE id = 'feedback_trigger_rule:a'",
				],
				stage === "merge"
					? [
							"the old account is unknown at the center",
							`UPDATE org_bank_link SET past_bank_account_xids = '[]' WHERE org_id = '${TARGET}'`,
							`UPDATE org_bank_link SET past_bank_account_xids = '["1111111111"]' WHERE org_id = '${TARGET}'`,
						]
					: [
							"the old account is still listed at the center",
							`UPDATE org_bank_link SET past_bank_account_xids = '["1111111111"]' WHERE org_id = '${TARGET}'`,
							`UPDATE org_bank_link SET past_bank_account_xids = '[]' WHERE org_id = '${TARGET}'`,
						],
				...(stage === "merge"
					? []
					: ([
							[
								"the bank link is empty",
								`UPDATE org_bank_link SET account_number = '' WHERE org_id = '${SOURCE}'`,
								`UPDATE org_bank_link SET account_number = '1111111111' WHERE org_id = '${SOURCE}'`,
							],
						] as [string, string, string][])),
				...["class_session_meeting", "class"].map(
					(table): [string, string, string] => [
						`${table} is elsewhere`,
						`UPDATE "${table}" SET org_id = 'org-elsewhere' WHERE id = '${table}:a'`,
						`UPDATE "${table}" SET org_id = '${here}' WHERE id = '${table}:a'`,
					],
				),
			];
			for (const [name, breakIt, repair] of damage) {
				await run(breakIt);
				expect([name, await finish(batchId)]).toMatchObject([
					name,
					{ ok: false },
				]);
				await run(repair);
			}
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		/** Bảng mà người còn dùng được nơi đó có thể tự xóa dòng trong lúc chờ. */
		const deletable = stage === "merge" ? "lesson" : "quiz_attempt_media";

		test("the admin can accept what people deleted themselves, not damage", async () => {
			const batchId = await waiting();
			await run(`DELETE FROM ${deletable} WHERE id = '${deletable}:a'`);
			const [found] = await differencesOf(batchId);
			expect(found).toEqual({
				check: `rows:${deletable}`,
				rows: 1,
				direction: "fewer",
				acceptable: true,
				seen: expect.stringMatching(/^[0-9a-f]{64}$/),
			});
			const [accepted] = confirm([found]);
			if (!accepted) throw new Error("nothing to accept");
			for (const other of [
				{ ...accepted, rows: 2 },
				{ ...accepted, seen: "0".repeat(64) },
				{ ...accepted, check: "rows:material" },
			]) {
				expect(await differencesOf(batchId, [other])).toEqual([found]);
			}
			await run("UPDATE credit_wallet SET balance = balance + 5");
			const wallet = { check: "money:wallet-center", rows: 5, seen: "any" };
			expect(await differencesOf(batchId, [accepted, wallet])).toEqual(
				expect.arrayContaining([
					found,
					{ check: "money:wallet-center", rows: 5, direction: "more" },
				]),
			);
			await run("UPDATE credit_wallet SET balance = balance - 5");
			expect(await finish(batchId, [accepted])).toEqual({ ok: true });
			expect(await acceptedIn(batchId)).toEqual({
				[stage === "merge" ? "merge" : "split"]: [accepted],
			});
		});

		test.each(["invoice", "payment_transaction", "student", "comment_bank"])(
			"nobody can accept a missing row of %s",
			async (table) => {
				const batchId = await waiting();
				await run(`DELETE FROM ${table} WHERE id = '${table}:a'`);
				const found = await differencesOf(batchId);
				expect(found).toContainEqual({
					check: `rows:${table}`,
					rows: 1,
					direction: "fewer",
				});
			},
		);

		test("money is compared invoice by invoice, and says which way it went", async () => {
			const batchId = await waiting();
			const change = (table: string, id: string, by: string) =>
				run(`UPDATE ${table} SET amount = amount ${by} WHERE id = '${id}'`);
			const amounts = async () =>
				(await differencesOf(batchId)).filter(({ check }) =>
					/-amount$/.test(check),
				);
			await change("invoice", "invoice:a", "+ 7");
			const raised = {
				check: "money:invoice-amount",
				rows: 1,
				direction: "more",
			};
			expect(await amounts()).toEqual([raised]);
			// Hai thay đổi bù nhau: tổng vẫn đúng như cũ.
			await change("invoice", "invoice:a2", "- 7");
			expect(await amounts()).toEqual([
				{ ...raised, rows: 2, direction: "changed" },
			]);
			await change("invoice", "invoice:a", "- 7");
			expect(await amounts()).toEqual([{ ...raised, direction: "fewer" }]);
			await change("invoice", "invoice:a2", "+ 7");
			await change("payment_transaction", "payment_transaction:a", "- 1");
			expect(await amounts()).toEqual([
				{
					check: "money:transaction-amount",
					rows: 1,
					direction: "fewer",
				},
			]);
			await change("payment_transaction", "payment_transaction:a", "+ 1");
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		test("an invoice that became paid without money is a contradiction", async () => {
			const batchId = await waiting();
			await run("UPDATE invoice SET status = 'paid' WHERE id = 'invoice:a2'");
			expect(await differencesOf(batchId)).toEqual([
				{ check: "money:paid-without-payment", rows: 1, direction: "more" },
			]);
			await run("UPDATE invoice SET status = 'unpaid' WHERE id = 'invoice:a2'");
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		test("credits taken from the teacher's own wallet are noticed", async () => {
			const batchId = await waiting();
			const take = (by: number) =>
				run(
					`UPDATE credit_wallet SET balance = balance - ${by} WHERE org_id = '${SOURCE}'`,
				);
			expect((await take(5)).rowsAffected).toBe(1);
			const lost = [
				{ check: "money:wallet-source", rows: 5, direction: "fewer" },
			];
			expect(await differencesOf(batchId)).toEqual(lost);
			expect(
				await differencesOf(batchId, [
					{ check: "money:wallet-source", rows: 5, seen: "any" },
				]),
			).toEqual(lost);
			await take(-5);
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		test("a wallet that appears during the wait holds the trial credits, nothing else", async () => {
			await run(`DELETE FROM credit_wallet WHERE org_id = '${SOURCE}'`);
			const batchId = await waiting();
			// Màn hình còn mở từ trước hỏi tới ví nên ví được tạo.
			await ensureWallet(h.db, SOURCE);
			await run(
				`UPDATE credit_wallet SET balance = balance - 5 WHERE org_id = '${SOURCE}'`,
			);
			expect(await differencesOf(batchId)).toEqual([
				{ check: "money:wallet-source", rows: 5, direction: "fewer" },
			]);
			await run(
				`UPDATE credit_wallet SET balance = balance + 5 WHERE org_id = '${SOURCE}'`,
			);
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		test("another price of a package is damage, another number of sessions may not be", async () => {
			const batchId = await waiting();
			const byPeople = stage === "merge";
			const PACKAGE = "id = 'session_package:a'";
			const price = { check: "packages:price", rows: 1, direction: "changed" };
			const sessions = {
				check: "packages:changed",
				rows: 1,
				direction: "changed",
				...(byPeople
					? {
							acceptable: true,
							seen: expect.any(String),
							examples: [expect.any(String)],
						}
					: {}),
			};
			for (const [columns, expected] of [
				[["price"], [price]],
				[["total"], [sessions]],
				[
					["price", "total"],
					[sessions, price],
				],
			] as const) {
				const change = (by: string) =>
					run(
						`UPDATE session_package SET ${columns.map((c) => `${c} = ${c} ${by}`).join(", ")} WHERE ${PACKAGE}`,
					);
				await change("+ 7");
				const found = await differencesOf(batchId);
				expect(found, columns.join()).toEqual(expected);
				// Xác nhận cả giá, với mã của chỗ lệch khác, cũng không qua được.
				const forged = found.map(({ check, rows }) => ({
					check,
					rows,
					seen: found.find(({ seen }) => seen)?.seen ?? "any",
				}));
				if (columns[0] === "price") {
					expect(await differencesOf(batchId, forged)).toEqual(expected);
				}
				await change("- 7");
			}
			const { rows } = await run(
				`SELECT * FROM session_package WHERE ${PACKAGE}`,
			);
			await run(`DELETE FROM session_package WHERE ${PACKAGE}`);
			expect(await differencesOf(batchId)).toEqual([
				{ check: "rows:session_package", rows: 1, direction: "fewer" },
				{ check: "packages:changed", rows: 1, direction: "changed" },
			]);
			// Gói mất cùng ghi danh của nó là việc mà ứng dụng có làm.
			const [row = {}] = rows;
			const { rows: enrollments } = await run(
				"SELECT * FROM enrollment WHERE id = 'enrollment:a'",
			);
			await run("DELETE FROM enrollment WHERE id = 'enrollment:a'");
			const found = await differencesOf(batchId);
			expect(found.filter(({ check }) => /^packages:/.test(check))).toEqual([]);
			expect(
				found.find(({ check }) => check === "rows:session_package")?.acceptable,
			).toBe(byPeople ? true : undefined);
			const insert = async (
				enrollment: Record<string, unknown>,
				bought: Record<string, unknown>,
			) => {
				for (const [table, values] of [
					["enrollment", enrollment],
					["session_package", bought],
				] as const) {
					const columns = Object.keys(values);
					await run(
						`INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
						Object.values(values),
					);
				}
			};
			// Ghi danh lại với giá khác là một gói khác, không phải gói cũ bị đổi giá.
			const [enrollment = {}] = enrollments;
			await insert(
				{ ...enrollment, id: "enrollment:again" },
				{
					...row,
					id: "session_package:again",
					enrollment_id: "enrollment:again",
					price: 1,
				},
			);
			const again = await differencesOf(batchId);
			expect(again.filter(({ check }) => /^packages:/.test(check))).toEqual([]);
			await run("DELETE FROM enrollment WHERE id = 'enrollment:again'");
			await insert(enrollment, row);
			expect(await finish(batchId)).toEqual({ ok: true });
		});

		test("new rows of the center are no damage", async () => {
			const batchId = await waiting();
			await seedEveryTable(h.db, TARGET, "c");
			expect(await finish(batchId)).toEqual({ ok: true });
		});
	},
);

describe("an invoice of the center during the wait", () => {
	const asOwner = async (path: string, body: object) => {
		const res = await h.request("center-owner", path, { body });
		expect(res.ok, await res.clone().text()).toBe(true);
	};
	const waitingInvoice = async () => {
		const batchId = await applyMerge(h);
		h.clock.now += SETTLE_MS;
		return batchId;
	};
	const invoiceRow = async () =>
		(await run("SELECT * FROM invoice WHERE id = 'invoice:a2'")).rows[0];
	// Nút «Đã nhận» bị từ chối trong lúc chờ (xem `mark-paid.test.ts`). Hóa đơn vẫn có
	// thể đã ở trạng thái này từ một bản máy chủ cũ hơn.
	const markPaid = () =>
		run(
			"UPDATE invoice SET status = 'paid', method = 'CK' WHERE id = 'invoice:a2'",
		);
	const REFUSED = [
		{ check: "money:paid-without-payment", rows: 1, direction: "more" },
	];

	test("marking it as paid leaves nothing that tells it from damage", async () => {
		const batchId = await waitingInvoice();
		const before = await invoiceRow();
		await markPaid();
		// Không có giờ, không có người: chỉ hai chữ mà bất kỳ lệnh ghi nào cũng ghi được.
		expect(await invoiceRow()).toEqual({
			...before,
			status: "paid",
			method: "CK",
		});
		expect(await differencesOf(batchId)).toEqual(REFUSED);
		expect(
			await differencesOf(batchId, [
				{ check: "money:paid-without-payment", rows: 1, seen: "any" },
			]),
		).toEqual(REFUSED);
	});

	test("matching the payment that came in lets the merge finish", async () => {
		const batchId = await waitingInvoice();
		await markPaid();
		await h.db.insert(schema.paymentTransaction).values({
			id: "arrived",
			orgId: TARGET,
			provider: "sepay",
			providerTxnId: "arrived",
			amount: 900,
			transactionDate: "2026-06-01 09:00:00",
		});
		await asOwner("/api/payment-transactions/arrived/assign", {
			invoiceId: "invoice:a2",
		});
		expect(await finish(batchId)).toEqual({ ok: true });
	});

	test("recording a receipt instead never stands in the way", async () => {
		const batchId = await waitingInvoice();
		await asOwner("/api/invoices/invoice:a2/payments", {
			clientRequestId: "6f0c2f0e-6f0a-4c39-9c50-3f1d0f2f9a11",
			amount: 900,
			method: "cash",
			note: "",
		});
		expect(await finish(batchId)).toEqual({ ok: true });
	});

	test("without a payment, taking the merge back is the way out", async () => {
		const batchId = await waitingInvoice();
		await markPaid();
		expect(await differencesOf(batchId)).toEqual(REFUSED);
		await takeBack(h, batchId);
		h.clock.now += SETTLE_MS;
		expect(await finish(batchId)).toEqual({ ok: true });
		expect(await invoiceRow()).toMatchObject({
			org_id: SOURCE,
			status: "paid",
		});
	});
});

describe("confirming several changes", () => {
	const at = async () => {
		const batchId = await applyMerge(h);
		h.clock.now += SETTLE_MS;
		return batchId;
	};

	test("a refusal lists everything again, also what was confirmed", async () => {
		const batchId = await at();
		const { rows } = await run("SELECT * FROM lesson WHERE id = 'lesson:a'");
		await run("DELETE FROM lesson WHERE id = 'lesson:a'");
		await run("DELETE FROM material WHERE id = 'material:a'");
		const first = await differencesOf(batchId);
		expect(first.map(({ check }) => check).sort()).toEqual([
			"rows:lesson",
			"rows:material",
		]);
		// Cùng số dòng nhưng là một buổi học khác: phải đọc lại.
		const [row = {}] = rows;
		const columns = Object.keys(row);
		await run(
			`INSERT INTO lesson (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
			Object.values(row),
		);
		await run("DELETE FROM lesson WHERE id = 'lesson:a2'");
		const second = await differencesOf(batchId, confirm(first));
		const seenOf = (list: OrgMergeDifference[], check: string) =>
			list.find((one) => one.check === check)?.seen;
		expect(second).toHaveLength(2);
		expect(seenOf(second, "rows:material")).toBe(
			seenOf(first, "rows:material"),
		);
		expect(seenOf(second, "rows:lesson")).not.toBe(
			seenOf(first, "rows:lesson"),
		);
		expect(await finish(batchId, confirm(second))).toEqual({ ok: true });
	});

	test("a change that is no longer there does not stand in the way", async () => {
		const batchId = await at();
		await run("DELETE FROM material WHERE id = 'material:a'");
		await run(
			"UPDATE enrollment SET status = 'removed' WHERE id = 'enrollment:a'",
		);
		const both = await differencesOf(batchId);
		expect(both).toHaveLength(2);
		await run(
			"UPDATE enrollment SET status = 'active' WHERE id = 'enrollment:a'",
		);
		expect(await finish(batchId, confirm(both))).toEqual({ ok: true });
		expect(await acceptedIn(batchId)).toEqual({
			merge: confirm(both).filter(({ check }) => check === "rows:material"),
		});
	});

	test("a submission missing after the take-back is damage, the teacher is locked", async () => {
		const batchId = await merge(h);
		await takeBack(h, batchId);
		h.clock.now += SETTLE_MS;
		await run("DELETE FROM quiz_attempt WHERE id = 'quiz_attempt:a'");
		const lost = (await differencesOf(batchId)).find(
			({ check }) => check === "rows:quiz_attempt",
		);
		expect(lost).toEqual({
			check: "rows:quiz_attempt",
			rows: 1,
			direction: "fewer",
		});
	});

	test("what was accepted at the merge is kept when the take-back ends", async () => {
		const batchId = await at();
		await run("DELETE FROM material WHERE id = 'material:a'");
		const merged = confirm(await differencesOf(batchId));
		expect(await finish(batchId, merged)).toEqual({ ok: true });
		await takeBack(h, batchId);
		h.clock.now += SETTLE_MS;
		await run(
			"DELETE FROM quiz_attempt_media WHERE id = 'quiz_attempt_media:a'",
		);
		const split = confirm(await differencesOf(batchId));
		expect(split).toHaveLength(1);
		expect(await finish(batchId, split)).toEqual({ ok: true });
		expect(await acceptedIn(batchId)).toEqual({ merge: merged, split });
	});
});

test("what may be accepted is a table that moves, and never money or people", () => {
	const moved = new Set([...MOVING_TABLES, ...FOLLOWING_TABLES]);
	for (const tables of Object.values(DELETABLE_TABLES)) {
		expect([...tables].filter((table) => !moved.has(table))).toEqual([]);
		for (const table of ["invoice", "payment_transaction", "student"]) {
			expect(tables.has(table)).toBe(false);
		}
	}
});
