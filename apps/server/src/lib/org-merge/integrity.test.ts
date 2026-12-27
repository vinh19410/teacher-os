import * as schema from "@teacher-os/db/schema/index";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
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
	await makeOld(h);
	// Lô đối chiếu phải tự thấy chỗ hỏng, không nhờ khóa ngoại chặn hộ.
	await h.client.execute("PRAGMA foreign_keys = OFF");
});
afterEach(() => h.close());

type Row = Record<string, unknown>;
const run = (sql: string, args: unknown[] = []) =>
	h.client.execute({ sql, args: args as never[] });
const finish = (batchId: string) =>
	finishStep(h.db, batchId, new Date(h.clock.now));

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

		test("the admin can accept what the center changed itself, not damage", async () => {
			const batchId = await waiting();
			await run("DELETE FROM comment_bank WHERE id = 'comment_bank:a'");
			const refused = await finish(batchId);
			const differences =
				"verification" in refused ? refused.verification.differences : [];
			expect(differences).toEqual([
				{ check: "rows:comment_bank", rows: 1, acceptable: true },
			]);
			const accepted = differences.map(({ check, rows }) => ({ check, rows }));
			const again = (changes: typeof accepted) =>
				finishStep(h.db, batchId, new Date(h.clock.now), changes);
			// Lệch thêm một dòng thì phải đọc lại.
			expect(
				await again(accepted.map((one) => ({ ...one, rows: 2 }))),
			).toMatchObject({ ok: false });
			await run("UPDATE credit_wallet SET balance = balance + 5");
			expect(
				await again([...accepted, { check: "money:wallet-center", rows: 5 }]),
			).toMatchObject({ ok: false });
			await run("UPDATE credit_wallet SET balance = balance - 5");
			expect(await again(accepted)).toEqual({ ok: true });
			const [batch] = (await snapshot(h)).org_merge_batch ?? [];
			expect(JSON.parse(String(batch?.counts_json)).accepted).toEqual(accepted);
		});

		test("new rows of the center are no damage", async () => {
			const batchId = await waiting();
			await seedEveryTable(h.db, TARGET, "c");
			expect(await finish(batchId)).toEqual({ ok: true });
		});
	},
);
