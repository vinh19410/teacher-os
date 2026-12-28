import { describe, expect, it, vi } from "vitest";
import { createRestConnection } from "./d1-connection";
import { insertMissingRows } from "./row-writer";

const API_TOKEN = "secret-api-token-value";

const answer = (status: number, body: unknown, headers = {}): Response =>
	new Response(JSON.stringify(body), { status, headers });

const success = (rows: object[], changes = 0): Response =>
	answer(200, {
		success: true,
		result: [{ results: rows, meta: { changes } }],
	});

function connect(replies: (() => Response)[]) {
	const waits: number[] = [];
	const fetchImpl = vi.fn(async () => {
		const reply = replies.shift();
		if (!reply) throw new Error("no more replies");
		return reply();
	});
	const connection = createRestConnection({
		accountId: "account",
		databaseId: "database",
		apiToken: API_TOKEN,
		fetchImpl: fetchImpl as unknown as typeof fetch,
		wait: async (ms) => {
			waits.push(ms);
		},
	});
	return { connection, waits, fetchImpl };
}

describe("createRestConnection", () => {
	it("waits and tries again when it is rate limited, failing or cut off", async () => {
		const { connection, waits } = connect([
			() => answer(429, {}, { "retry-after": "7" }),
			() => answer(503, {}),
			() => {
				throw new TypeError("fetch failed");
			},
			() => success([{ n: 1 }], 2),
		]);
		await expect(connection.query("SELECT 1")).resolves.toEqual({
			rows: [{ n: 1 }],
			changes: 2,
		});
		expect(waits).toEqual([7_000, 2_000, 4_000]);
	});

	it("does not repeat a statement the database rejected, and hides secrets", async () => {
		const { connection, fetchImpl } = connect([
			() =>
				answer(400, {
					success: false,
					errors: [{ message: `no such column, token ${API_TOKEN}` }],
				}),
		]);
		const failure = connection.query("SELECT nope");
		await expect(failure).rejects.toThrow(/no such column/);
		await expect(failure).rejects.not.toThrow(API_TOKEN);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it("outlasts the five-minute rate limit when it is not told how long", async () => {
		const { connection, waits } = connect([
			...Array.from({ length: 7 }, () => () => answer(429, {})),
			() => success([]),
		]);
		await connection.query("SELECT 1");
		expect(waits.reduce((a, b) => a + b)).toBeGreaterThan(300_000);
	});

	it("sends many statements in few calls and keeps their order", async () => {
		const { connection, fetchImpl } = connect(
			[25, 5].map(
				(count) => () =>
					answer(200, {
						success: true,
						result: Array.from({ length: count }, (_, i) => ({
							results: [{ of: count, i }],
						})),
					}),
			),
		);
		const results = await connection.queryAll(
			Array.from({ length: 30 }, (_, i) => ({ sql: `SELECT ${i}` })),
		);
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(results).toHaveLength(30);
		expect(results[24]?.rows).toEqual([{ of: 25, i: 24 }]);
		expect(results[25]?.rows).toEqual([{ of: 5, i: 0 }]);
	});

	it("fails when an answer is missing results", async () => {
		const { connection } = connect([() => success([])]);
		await expect(
			connection.queryAll([{ sql: "SELECT 1" }, { sql: "SELECT 2" }]),
		).rejects.toThrow(/1 results for 2 statements/);
	});

	it("gives up after a bounded number of tries", async () => {
		const { connection, fetchImpl } = connect(
			Array.from({ length: 20 }, () => () => answer(500, {})),
		);
		await expect(connection.query("SELECT 1")).rejects.toThrow(
			/HTTP 500 after 8 tries/,
		);
		expect(fetchImpl).toHaveBeenCalledTimes(8);
	});
});

describe("insertMissingRows", () => {
	const orgIds = new Set(["org-test"]);
	const mustNotWrite = async () => {
		throw new Error("must not write");
	};
	const refused = { query: mustNotWrite, queryAll: mustNotWrite };

	it.each([
		[
			"a row of another organization",
			{ table: "notif", rows: [{ id: "n", org_id: "org-other", text: "x" }] },
		],
		[
			"a child of an unknown parent",
			{ table: "vocab_word", rows: [{ id: "w", deck_id: "d", word: "x" }] },
		],
		["an account", { table: "user", rows: [{ id: "u", name: "x" }] }],
	])("refuses %s before any write", async (_, tableRows) => {
		await expect(
			insertMissingRows(refused, [tableRows], { orgIds }),
		).rejects.toThrow(/outside the test organizations|never be written/);
	});

	it("keeps every statement within the limits of D1", async () => {
		const sizes: number[] = [];
		await insertMissingRows(
			{
				query: async (sql, params = []) => {
					sizes.push(new TextEncoder().encode(String(params[0])).length);
					expect(params).toHaveLength(1);
					expect(sql.length).toBeLessThan(100_000);
					return { rows: [], changes: 0 };
				},
				queryAll: async () => [],
			},
			[
				{
					table: "notif",
					rows: Array.from({ length: 3_000 }, (_, i) => ({
						id: `n-${i}`,
						org_id: "org-test",
						text: "chữ có dấu ".repeat(8),
					})),
				},
			],
			{ orgIds },
		);
		expect(sizes.length).toBeGreaterThan(3);
		expect(Math.max(...sizes)).toBeLessThanOrEqual(90_000);
	});
});
