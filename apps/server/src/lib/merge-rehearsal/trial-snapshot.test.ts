import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	parseArguments,
	runTrial,
	type TrialEnvironment,
} from "../../../scripts/merge-trial-snapshot";
import { SCHEMA_INVENTORY } from "../org-merge/inventory";
import { planOrgMerge } from "../org-merge/merge-run";
import {
	environmentAt,
	succeeded,
	takeBack,
	undo,
} from "../org-merge/merge-test-fixtures";
import type { D1Connection } from "./d1-connection";
import { ReadOnlyConnection } from "./read-only-connection";
import {
	CENTER,
	connectTo,
	createRehearsal,
	mergeTeacher,
	NOW,
	type Rehearsal,
	scopeFor,
} from "./rehearsal-test-fixtures";
import { deriveTrialKeys } from "./sealed-file";
import { seedOrganizations } from "./seed";
import { takeWholeSnapshot } from "./snapshot";
import { compareSnapshots, groupDifferences } from "./snapshot-diff";
import { mergeWrites } from "./trial-comparison";

// Vài test gộp rồi hoàn tác hàng chục nghìn dòng.
vi.setConfig({ testTimeout: 120_000 });

const SECRET = "a-synthetic-signing-secret-of-the-test-environment";

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
	vi.useRealTimers();
});

const wholeSnapshot = (connection: D1Connection) =>
	takeWholeSnapshot(new ReadOnlyConnection(connection), {
		hashKey: deriveTrialKeys(SECRET).hash,
		databaseId: "database",
		now: NOW,
	});

/** Mọi bảng của schema, không ràng buộc, mỗi bảng ba dòng khác nhau ở mọi cột. */
async function plainTables() {
	const client = createClient({ url: ":memory:" });
	const insert = (table: string, columns: readonly string[], n: number) =>
		client.execute({
			sql: `INSERT INTO "${table}" VALUES (${columns.map(() => "?").join(", ")})`,
			args: columns.map((column) => `${column}-${n}`),
		});
	for (const { name, columns } of SCHEMA_INVENTORY.values()) {
		await client.execute(
			`CREATE TABLE "${name}" (${columns.map((column) => `"${column}"`).join(", ")})`,
		);
		for (const n of [1, 2, 3]) await insert(name, columns, n);
	}
	return { client, connection: connectTo({ client }), insert };
}

describe("a snapshot of the whole database", () => {
	it("notices a changed cell, a missing row and a new row in every table", async () => {
		const { client, connection, insert } = await plainTables();
		const before = await wholeSnapshot(connection);
		expect([...before.tables.keys()].sort()).toEqual(
			[...SCHEMA_INVENTORY.keys()].sort(),
		);
		const digestOnly = [...before.tables.values()]
			.filter(({ others }) => others.rows > 0)
			.map(({ name }) => name);
		expect(digestOnly).toEqual([
			"dictionary_cache",
			"dictionary_vi_entry",
			"library_test",
			"library_test_part",
			"quiz_explanation_cache",
			"study_pack_exercise",
			"verification",
			"vocab_library_course",
			"vocab_library_deck",
			"vocab_library_word",
		]);

		for (const { name, columns, primaryKey } of SCHEMA_INVENTORY.values()) {
			const [key] = primaryKey;
			const cells = columns.filter((column) => !primaryKey.includes(column));
			if (cells.length > 0) {
				await client.execute(
					`UPDATE "${name}" SET ${cells.map((column) => `"${column}" = 'edited'`).join(", ")} WHERE "${key}" = '${key}-1'`,
				);
			}
			await client.execute(`DELETE FROM "${name}" WHERE "${key}" = '${key}-2'`);
			await insert(name, columns, 4);
		}
		const after = await wholeSnapshot(connection);
		const found = groupDifferences(
			compareSnapshots(before, after, [], []).unexplained,
		).map(({ kind, place, details }) => `${kind} ${place} ${details.length}`);
		const wanted = [...SCHEMA_INVENTORY.values()].flatMap(
			({ name, columns, primaryKey }) =>
				digestOnly.includes(name)
					? [`others ${name} 1`]
					: [
							`missing ${name} 1`,
							`new ${name} 1`,
							...columns
								.filter((column) => !primaryKey.includes(column))
								.map((column) => `changed ${name}.${column} 1`),
						],
		);
		expect(found.sort()).toEqual(wanted.sort());
	});

	it("notices one changed cell in a table that only has a digest", async () => {
		const { client, connection } = await plainTables();
		const before = await wholeSnapshot(connection);
		await client.execute(
			"UPDATE dictionary_vi_entry SET word = word WHERE word = 'word-2'",
		);
		expect(
			compareSnapshots(before, await wholeSnapshot(connection), [], [])
				.unexplained,
		).toEqual([]);
		const column = SCHEMA_INVENTORY.get("dictionary_vi_entry")?.columns.at(-1);
		await client.execute(
			`UPDATE dictionary_vi_entry SET "${column}" = 'edited' WHERE word = 'word-2'`,
		);
		expect(
			compareSnapshots(before, await wholeSnapshot(connection), [], [])
				.unexplained,
		).toEqual([
			{ kind: "others", table: "dictionary_vi_entry", before: 3, after: 3 },
		]);
	});

	it("stops when one table cannot be read", async () => {
		const { connection } = await plainTables();
		const failing: D1Connection = {
			...connection,
			query: async (sql, params) => {
				if (sql.includes('"invoice"')) throw new Error("cannot read");
				return connection.query(sql, params);
			},
		};
		await expect(wholeSnapshot(failing)).rejects.toThrow("cannot read");
	});

	it("does not compare two different databases", async () => {
		const { connection } = await plainTables();
		const other = await takeWholeSnapshot(new ReadOnlyConnection(connection), {
			hashKey: deriveTrialKeys(SECRET).hash,
			databaseId: "another database",
			now: NOW,
		});
		const before = await wholeSnapshot(connection);
		expect(() => compareSnapshots(before, other)).toThrow(/databases/);
	});
});

describe("ReadOnlyConnection", () => {
	it.each([
		"INSERT INTO lead (id) VALUES ('x')",
		"UPDATE lead SET name = 'x'",
		"DELETE FROM lead",
		"DROP TABLE lead",
		"PRAGMA writable_schema = 1",
		"WITH gone AS (SELECT 1) DELETE FROM lead",
		"SELECT 1; DELETE FROM lead",
		"/* SELECT */ DELETE FROM lead",
		"SELECTED",
	])("refuses %s", async (sql) => {
		const inner = vi.fn(async () => ({ rows: [], changes: 0 }));
		const connection = new ReadOnlyConnection({ query: inner });
		await expect(connection.query(sql)).rejects.toThrow(/not a single SELECT/);
		expect(inner).not.toHaveBeenCalled();
		expect(connection.calls).toBe(0);
	});

	it("passes a SELECT on and counts it", async () => {
		const inner = vi.fn(async () => ({ rows: [{ n: 1 }], changes: 0 }));
		const connection = new ReadOnlyConnection({ query: inner });
		expect((await connection.query("SELECT 1 AS n")).rows).toEqual([{ n: 1 }]);
		expect(connection.calls).toBe(1);
	});
});

describe("the columns a merge may write", () => {
	it("come from the merge itself and do not hide edited work", () => {
		const writes = mergeWrites();
		expect(writes).toEqual(
			expect.arrayContaining([
				"lesson.org_id",
				"invoice.student_id",
				"membership.role",
				"credit_wallet.balance",
				"class_teacher_assignment+",
				"prompt_owner+",
			]),
		);
		for (const never of [
			"invoice.amount",
			"invoice.paid_amount",
			"payment_transaction.amount",
			"quiz_attempt.score",
			"student.name",
			"student.email",
			"student+",
		]) {
			expect(writes).not.toContain(never);
		}
		// Luật cho cả một bảng sẽ che luôn dòng bị mất của bảng đó.
		expect(writes.filter((rule) => !/[.+]/.test(rule))).toEqual([]);
	});
});

describe("a merge trial", () => {
	let folder = "";
	let lines: string[] = [];
	let minutes = 0;
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "merge-trial-"));
		lines = [];
		minutes = 0;
	});
	afterEach(() => {
		rmSync(folder, { recursive: true });
	});

	const run = (
		{ connection }: Pick<Rehearsal, "connection">,
		args: string[],
		changes: Partial<TrialEnvironment> = {},
	): Promise<number> => {
		const stage = args.includes("--stage") ? [] : ["--stage", "prod"];
		return runTrial(parseArguments([...stage, "--files", folder, ...args]), {
			secret: SECRET,
			isPublic: true,
			now: () => {
				minutes += 1;
				return new Date(NOW.getTime() + minutes * 60_000);
			},
			connect: async () => ({
				connection: new ReadOnlyConnection(connection),
				databaseId: "database",
			}),
			print: (line) => lines.push(line),
			...changes,
		});
	};
	const take = (rehearsal: Pick<Rehearsal, "connection">, label: string) =>
		run(rehearsal, ["--mode", "snapshot", "--label", label]);
	const fileOf = (name: string) => join(folder, `${name}.sealed`);

	async function seeded(): Promise<Rehearsal> {
		const rehearsal = await createRehearsal();
		await seedOrganizations(rehearsal.connection, ["a"], NOW);
		return rehearsal;
	}

	/** Mọi mã dòng đang có, trừ mã trùng với một từ mà log được phép dùng. */
	async function everyRowId({ connection }: Rehearsal): Promise<string[]> {
		const ids = new Set<string>();
		for (const { name, primaryKey } of SCHEMA_INVENTORY.values()) {
			const { rows } = await connection.query(
				`SELECT ${primaryKey.map((column) => `"${column}"`).join(", ")} FROM "${name}"`,
			);
			for (const value of rows.flatMap(Object.values)) {
				if (String(value).length >= 6) ids.add(String(value));
			}
		}
		return [...ids].filter((id) => !SCHEMA_INVENTORY.has(id));
	}

	it("passes after a clean take-back and never shows a row ID", async () => {
		const rehearsal = await seeded();
		await take(rehearsal, "before");
		const batchId = await mergeTeacher(rehearsal, "a");
		await take(rehearsal, "merged");
		const merged = lines.length;
		expect(await run(rehearsal, ["--mode", "compare"])).toBe(0);
		expect(lines.slice(merged).join("\n")).toContain(
			"Before the merge -> after the merge: PASS",
		);

		await undo(rehearsal.h, batchId);
		await take(rehearsal, "undone");
		expect(await run(rehearsal, ["--mode", "compare"])).toBe(0);
		const log = lines.join("\n");
		expect(log).toContain("Before the merge -> after taking it back: PASS");
		expect(log).toContain("This is the acceptance check");
		expect(log).toContain("UNEXPLAINED: 0 missing, 0 new, 0 changed cells");

		const ids = await everyRowId(rehearsal);
		expect(ids.length).toBeGreaterThan(1_000);
		const files = ["before", "merged", "undone", "report"].map((name) =>
			readFileSync(fileOf(name), "latin1"),
		);
		for (const id of ids) {
			if (log.includes(id)) throw new Error(`the log shows ${id}`);
			if (files.some((file) => file.includes(id))) {
				throw new Error(`a file shows ${id}`);
			}
		}
		for (const file of files) expect(file).not.toContain("lesson");
	});

	it("fails on a lost row and an edited cell, and keeps the IDs in the report", async () => {
		const rehearsal = await seeded();
		const { connection } = rehearsal;
		await take(rehearsal, "before");
		const batchId = await mergeTeacher(rehearsal, "a");
		const invoice = "rehearsal-a-enrollment-001-001-invoice-1";
		const word = "rehearsal-a-word-012-012";
		await connection.query(
			"UPDATE invoice SET paid_amount = paid_amount + 1 WHERE id = ?1",
			[invoice],
		);
		await connection.query("DELETE FROM vocab_word WHERE id = ?1", [word]);
		await take(rehearsal, "merged");
		expect(await run(rehearsal, ["--mode", "compare"])).toBe(1);
		const found = [
			"    Missing rows: vocab_word: 1",
			"    Changed columns: invoice.paid_amount: 1",
		];
		expect(lines.filter((line) => line.startsWith("    "))).toEqual(found);

		await undo(rehearsal.h, batchId);
		await take(rehearsal, "undone");
		lines = [];
		expect(await run(rehearsal, ["--mode", "compare"])).toBe(1);
		expect(lines.filter((line) => line.startsWith("    "))).toEqual([
			...found,
			...found,
		]);
		expect(lines.join("\n")).not.toContain("rehearsal-a-");

		const reveal = ["--mode", "reveal"];
		await expect(run(rehearsal, reveal)).rejects.toThrow(/own machine/);
		lines = [];
		expect(await run(rehearsal, reveal, { isPublic: false })).toBe(0);
		expect(lines.join("\n")).toContain(`invoice.paid_amount: 1 (${invoice})`);
		expect(lines.join("\n")).toContain(`vocab_word: 1 (${word})`);
	});

	it("lets the operator ignore a sign-up that came in meanwhile", async () => {
		const rehearsal = await createRehearsal();
		await take(rehearsal, "before");
		await rehearsal.connection.query(
			"INSERT INTO notif (id, org_id, text) SELECT 'new-notif', id, 'x' FROM organization LIMIT 1",
		);
		await take(rehearsal, "undone");
		const compare = ["--mode", "compare"];
		expect(await run(rehearsal, compare)).toBe(1);
		expect(lines).toContain("    New rows: notif: 1");
		expect(lines.join("\n")).toContain("WARNING: no merge was recorded");
		expect(
			await run(rehearsal, [...compare, "--ignore", " lead+  notif+ "]),
		).toBe(0);

		const byId = [...compare, "--ignore", "notif#new-"];
		await expect(run(rehearsal, byId)).rejects.toThrow(/public log/);
		expect(await run(rehearsal, byId, { isPublic: false })).toBe(0);
	});

	it("does not pass while the take-back has not been finished", async () => {
		const rehearsal = await seeded();
		await take(rehearsal, "before");
		const batchId = await mergeTeacher(rehearsal, "a");
		await takeBack(rehearsal.h, batchId);
		await take(rehearsal, "undone");
		expect(await run(rehearsal, ["--mode", "compare"])).toBe(1);
		const log = lines.join("\n");
		expect(log).toContain("after taking it back: FAIL");
		expect(log).toContain("NOT FINISHED");
		expect(log).toContain("UNEXPLAINED: 0 missing, 0 new, 0 changed cells");
	});

	it.each([
		{ order: "a preview first", previews: true, exit: 0 },
		{ order: "no preview", previews: false, exit: 1 },
	])(
		"compares a center nobody opened yet after $order",
		async ({ previews, exit }) => {
			const rehearsal = await seeded();
			const { connection, h } = rehearsal;
			for (const table of ["message_template", "message_template_seed"]) {
				await connection.query(`DELETE FROM ${table} WHERE org_id = ?1`, [
					CENTER,
				]);
			}
			if (previews) {
				const scope = await scopeFor(rehearsal, "a");
				succeeded(
					await planOrgMerge(
						h.db,
						{ scope, adminUserId: "center-owner" },
						environmentAt(h),
					),
				);
			}
			await take(rehearsal, "before");
			await undo(h, await mergeTeacher(rehearsal, "a"));
			await take(rehearsal, "undone");
			expect(await run(rehearsal, ["--mode", "compare"])).toBe(exit);
		},
	);

	it("does not let an ignore rule hide a lost row", async () => {
		const rehearsal = await createRehearsal();
		const { connection } = rehearsal;
		await connection.query(
			"INSERT INTO notif (id, org_id, text) SELECT 'old-notif', id, 'x' FROM organization LIMIT 1",
		);
		await take(rehearsal, "before");
		await connection.query("DELETE FROM notif WHERE id = 'old-notif'");
		await take(rehearsal, "undone");
		for (const rule of ["notif", "*"]) {
			lines = [];
			expect(
				await run(rehearsal, ["--mode", "compare", "--ignore", rule]),
			).toBe(1);
			expect(lines).toContain("    Missing rows: notif: 1");
		}
	});

	it("only sends SELECT statements", async () => {
		const { connection } = await createRehearsal();
		const sent: string[] = [];
		const watched: D1Connection = {
			query: (sql, params) => {
				sent.push(sql);
				return connection.query(sql, params);
			},
			queryAll: () => Promise.reject(new Error("not allowed")),
		};
		await take({ connection: watched as Rehearsal["connection"] }, "before");
		expect(sent.length).toBeGreaterThanOrEqual(SCHEMA_INVENTORY.size);
		expect(sent.filter((sql) => !sql.startsWith("SELECT "))).toEqual([]);
	});

	it("says clearly why a file cannot be used", async () => {
		const rehearsal = await createRehearsal();
		const compare = ["--mode", "compare"];
		await expect(run(rehearsal, compare)).rejects.toThrow(/needs the "before"/);
		await take(rehearsal, "before");
		await expect(run(rehearsal, compare)).rejects.toThrow(/"undone" snapshot/);
		await take(rehearsal, "undone");

		await expect(
			run(rehearsal, compare, { secret: `${SECRET}-other` }),
		).rejects.toThrow(/BETTER_AUTH_SECRET is not the one/);
		await expect(run(rehearsal, compare, { secret: "short" })).rejects.toThrow(
			/shorter than 32/,
		);
		await expect(
			run(rehearsal, ["--stage", "staging", ...compare]),
		).rejects.toThrow(/another stage/);

		const whole = readFileSync(fileOf("undone"));
		const changed = Buffer.from(whole);
		changed.writeUInt8(
			changed.readUInt8(changed.length - 1) ^ 1,
			changed.length - 1,
		);
		writeFileSync(fileOf("undone"), changed);
		await expect(run(rehearsal, compare)).rejects.toThrow(/was changed/);
		writeFileSync(fileOf("undone"), whole.subarray(0, whole.length - 100));
		await expect(run(rehearsal, compare)).rejects.toThrow(/was changed/);
		writeFileSync(fileOf("undone"), "something else");
		await expect(run(rehearsal, compare)).rejects.toThrow(/not a merge trial/);

		// Bản "before" đổi tên thành "undone" thì so sẽ luôn khớp.
		const before = readFileSync(fileOf("before"));
		writeFileSync(fileOf("undone"), before);
		await expect(run(rehearsal, compare)).rejects.toThrow(/another label/);
		const relabelled = readFileSync(fileOf("before"), "latin1").replace(
			'"label":"before"',
			'"label":"undone"',
		);
		writeFileSync(fileOf("undone"), relabelled, "latin1");
		await expect(run(rehearsal, compare)).rejects.toThrow(/was changed/);
	});

	it("refuses snapshots that were not taken in order", async () => {
		const rehearsal = await createRehearsal();
		await take(rehearsal, "undone");
		await take(rehearsal, "before");
		await expect(run(rehearsal, ["--mode", "compare"])).rejects.toThrow(
			/not taken after/,
		);
	});

	it.each([
		[["--mode", "snapshot", "--files", "/tmp/x"]],
		[["--stage", "production", "--mode", "compare", "--files", "/tmp/x"]],
		[["--stage", "prod", "--mode", "snapshot", "--files", "/tmp/x"]],
		[["--stage", "prod", "--mode", "compare", "--files", "relative"]],
	])("rejects the arguments %j", (args) => {
		expect(() => parseArguments(args)).toThrow(/usage|needs --label/);
	});
});
