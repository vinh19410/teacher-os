import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMode } from "../../../scripts/merge-rehearsal";
import { runCompare } from "../../../scripts/merge-rehearsal-compare";
import { SCHEMA_INVENTORY } from "../org-merge/inventory";
import { undo } from "../org-merge/merge-test-fixtures";
import { checkRollback } from "../org-merge/rollback-run";
import {
	CENTER,
	createRehearsal,
	FOREIGN,
	mergeTeacher,
	NOW,
	PASSWORD,
	type Rehearsal,
	snapshotOf,
} from "./rehearsal-test-fixtures";
import { seedLaterWork, seedOrganizations } from "./seed";
import { takeSnapshot } from "./snapshot";
import {
	compareSnapshots,
	type Difference,
	parseIgnore,
} from "./snapshot-diff";
import { parseSnapshot, writeSnapshot } from "./snapshot-format";

// Mỗi test đi qua hàng chục nghìn dòng, vài test còn gộp rồi hoàn tác.
vi.setConfig({ testTimeout: 120_000 });

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
	vi.useRealTimers();
});

async function seeded(): Promise<Rehearsal> {
	const rehearsal = await createRehearsal();
	await seedOrganizations(rehearsal.connection, ["a"], NOW);
	return rehearsal;
}

const placesOf = (differences: readonly Difference[]): string[] =>
	[
		...new Set(
			differences.map((d) =>
				d.kind === "changed"
					? `${d.kind} ${d.table}.${d.column}`
					: `${d.kind} ${d.table}`,
			),
		),
	].sort();

describe("a merge that is taken back", () => {
	it("leaves no unexplained difference, and can then be merged again", async () => {
		const rehearsal = await seeded();
		const { h } = rehearsal;
		const before = await snapshotOf(rehearsal);

		const batchId = await mergeTeacher(rehearsal, "a");
		const during = compareSnapshots(before, await snapshotOf(rehearsal));
		expect(placesOf(during.unexplained)).toContain("changed lesson.org_id");

		await undo(h, batchId);
		const after = await snapshotOf(rehearsal);
		const diff = compareSnapshots(before, after);
		expect(placesOf(diff.unexplained)).toEqual([]);
		expect(placesOf(diff.expected)).toEqual([
			"changed mcp_token.revoked_at",
			"new credit_usage_log",
			"new org_merge_batch",
			"new org_merge_ledger",
		]);

		await mergeTeacher(rehearsal, "a");
		expect(
			compareSnapshots(after, await snapshotOf(rehearsal)).unexplained.length,
		).toBeGreaterThan(0);
	});

	it("shows only later work when the center kept working", async () => {
		const rehearsal = await seeded();
		const { h, connection } = rehearsal;
		const before = await snapshotOf(rehearsal);
		const batchId = await mergeTeacher(rehearsal, "a");
		await seedLaterWork(connection, ["a"], new Date(h.clock.now));
		await undo(h, batchId);

		const after = await snapshotOf(rehearsal);
		const late = "*#rehearsal-late-";
		// Học viên về cùng giáo viên mang theo bản sao của bộ từ họ học ở trung tâm.
		const copies = ["new vocab_deck", "new vocab_word"];
		expect(
			placesOf(compareSnapshots(before, after, [late]).unexplained),
		).toEqual(copies);
		expect(
			compareSnapshots(before, after, [late, "vocab_deck+", "vocab_word+"])
				.unexplained,
		).toEqual([]);
	});
});

describe("compareSnapshots", () => {
	it("catches a changed cell, a deleted row, a new row and a foreign change", async () => {
		const rehearsal = await seeded();
		const { connection } = rehearsal;
		const before = await snapshotOf(rehearsal);
		expect(
			compareSnapshots(before, await snapshotOf(rehearsal)).unexplained,
		).toEqual([]);

		const invoice = "rehearsal-a-enrollment-001-001-invoice-1";
		await connection.query(
			"UPDATE invoice SET paid_amount = paid_amount + 1 WHERE id = ?1",
			[invoice],
		);
		const word = "rehearsal-a-word-012-012";
		await connection.query("DELETE FROM vocab_word WHERE id = ?1", [word]);
		await connection.query(
			"INSERT INTO notif (id, org_id, text) SELECT 'extra', org_id, 'x' FROM class WHERE id = 'rehearsal-a-class-001'",
		);
		await connection.query(
			"UPDATE student SET name = 'changed' WHERE org_id = ?1",
			[FOREIGN],
		);
		const after = await snapshotOf(rehearsal);
		const { unexplained } = compareSnapshots(before, after);
		expect(unexplained).toHaveLength(4);
		expect(unexplained).toEqual(
			expect.arrayContaining([
				{
					kind: "changed",
					table: "invoice",
					id: invoice,
					column: "paid_amount",
				},
				{ kind: "missing", table: "vocab_word", id: word },
				{ kind: "new", table: "notif", id: "extra" },
				{ kind: "others", table: "student", before: 1, after: 1 },
			]),
		);
		expect(
			compareSnapshots(before, after, [
				"invoice.paid_amount",
				"vocab_word",
				"notif#ext",
				"student@others",
			]),
		).toMatchObject({ unexplained: [], ignored: { length: 4 } });
	});

	it("refuses snapshots of another password", async () => {
		const rehearsal = await seeded();
		const before = await snapshotOf(rehearsal);
		const after = await takeSnapshot(rehearsal.connection, {
			password: `${PASSWORD}-other`,
			now: NOW,
		});
		expect(() => compareSnapshots(before, after)).toThrow(/passwords/);
	});

	it("rejects an ignore rule it cannot read", () => {
		expect(() => parseIgnore("invoice amount")).toThrow(/ignore rule/);
	});
});

describe("takeSnapshot", () => {
	it("writes no value of the database into the file", async () => {
		const rehearsal = await seeded();
		await rehearsal.connection.query(
			`INSERT INTO notif (id, org_id, text) VALUES ('for:parent@example.com', '${CENTER}', 'x')`,
		);
		const text = writeSnapshot(await snapshotOf(rehearsal));
		const { tables } = parseSnapshot(text);
		const ids = new Set(
			[...tables.values()].flatMap((t) => [...t.rows.keys()]),
		);
		const words = new Set(text.split(/[^\p{L}\p{N}@._:|-]+/u));
		let checked = 0;
		for (const table of SCHEMA_INVENTORY.keys()) {
			const { rows } = await rehearsal.connection.query(
				`SELECT * FROM "${table}"`,
			);
			for (const [column, value] of rows.flatMap((row) =>
				Object.entries(row),
			)) {
				// Mã dòng của nơi thử được ghi ra; từ thường như `teacher` trùng tên bảng.
				if (typeof value !== "string" || value.length < 6) continue;
				if (ids.has(value) || /^[a-z_]+$/.test(value)) continue;
				checked += 1;
				if (words.has(value)) throw new Error(`${table}.${column} is readable`);
			}
		}
		expect(checked).toBeGreaterThan(10_000);
		expect(text).not.toContain("foreign");
		expect(text).not.toContain("@smoke");
		expect(text).not.toContain("parent@example.com");
		expect(text).not.toContain("session-rehearsal-teacher-a");
		expect(text).not.toContain("0000000000901");
		expect(text).not.toContain("Trùng Tên");
	});

	it("covers every table of the schema", async () => {
		const rehearsal = await createRehearsal();
		const { tables } = await snapshotOf(rehearsal);
		expect([...tables.keys()].sort()).toEqual(
			[...SCHEMA_INVENTORY.keys()].sort(),
		);
	});

	it.each([
		["a table nobody listed", "CREATE TABLE surprise (id text PRIMARY KEY)"],
		["a missing table", "DROP TABLE quiz_explanation_cache"],
	])("fails on %s", async (_, change) => {
		const rehearsal = await createRehearsal();
		await rehearsal.connection.query(change);
		await expect(snapshotOf(rehearsal)).rejects.toThrow(
			/surprise|quiz_explanation_cache/,
		);
	});

	it("needs the test password", async () => {
		const { connection } = await createRehearsal();
		await expect(
			takeSnapshot(connection, { password: "short", now: NOW }),
		).rejects.toThrow(/at least 24/);
	});
});

describe("the two command line tools", () => {
	let folder = "";
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "merge-rehearsal-"));
	});
	afterEach(() => {
		rmSync(folder, { recursive: true });
	});

	it("writes a file the comparison reads, and only counts to the log", async () => {
		const { connection } = await seeded();
		const files = [join(folder, "before.jsonl"), join(folder, "after.jsonl")];
		const lines: string[] = [];
		for (const out of files) {
			const log = await runMode(
				connection,
				{ mode: "merge-snapshot", size: "all", out },
				{ password: PASSWORD, now: NOW },
			);
			expect(JSON.stringify(log)).not.toMatch(/rehearsal|org-|@/);
		}
		expect(runCompare(files, (line) => lines.push(line))).toBe(0);
		await connection.query(
			"DELETE FROM notif WHERE id = 'rehearsal-a-notif-001'",
		);
		await runMode(
			connection,
			{ mode: "merge-snapshot", size: "all", out: files[1] ?? "" },
			{ password: PASSWORD, now: NOW },
		);
		expect(runCompare(files, (line) => lines.push(line))).toBe(1);
		expect(lines.join("\n")).toContain("notif: 1 (rehearsal-a-notif-001)");
		expect(runCompare([...files, "--ignore", "notif"], () => {})).toBe(0);
	});

	it("refuses a file that was cut short", async () => {
		const { connection } = await seeded();
		const out = join(folder, "cut.jsonl");
		await runMode(
			connection,
			{ mode: "merge-snapshot", size: "all", out },
			{ password: PASSWORD, now: NOW },
		);
		const lines = readFileSync(out, "utf8").trimEnd().split("\n");
		writeFileSync(out, lines.slice(0, -1).join("\n"));
		expect(() => parseSnapshot(readFileSync(out, "utf8"))).toThrow(
			/incomplete/,
		);
	});
});

it("stays under the take-back limit when every teacher is merged with later work", async () => {
	const rehearsal = await createRehearsal();
	const { h, connection } = rehearsal;
	const keys = ["a", "b", "c"] as const;
	await seedOrganizations(connection, keys, NOW);
	const batches: string[] = [];
	for (const key of keys) batches.push(await mergeTeacher(rehearsal, key));
	await seedLaterWork(connection, keys, new Date(h.clock.now));
	for (const [i, batchId] of batches.entries()) {
		const check = await checkRollback(h.db, batchId, new Date(h.clock.now));
		if (!check.ok) throw new Error(JSON.stringify(check));
		console.info(
			"after later work",
			keys[i],
			check.report.takeBackLoad,
			JSON.stringify(check.report.reasons),
		);
		expect(check.report.takeBackLoad).toBeLessThan(35_000);
		expect(check.report.reasons).toEqual([]);
	}
});
