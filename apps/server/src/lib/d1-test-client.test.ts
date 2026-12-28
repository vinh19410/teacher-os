import { expect, test } from "vitest";
import { createD1TestClient, D1_LIMITS } from "./d1-test-client";

const repeat = (times: number, text: string, between: string) =>
	Array(times).fill(text).join(between);

/** Câu lệnh vừa đúng giới hạn, và câu vượt qua nó một đơn vị. */
test.each([
	[
		"the length of a LIKE pattern",
		(over: number) => ({
			sql: "SELECT 'a' LIKE ?",
			args: ["a".repeat(D1_LIMITS.likePatternLength + over)],
		}),
		/pattern too complex/,
	],
	[
		"the length of a GLOB pattern",
		(over: number) => ({
			sql: "SELECT 'a' GLOB ?",
			args: ["a".repeat(D1_LIMITS.likePatternLength + over)],
		}),
		/pattern too complex/,
	],
	[
		"the number of parameters",
		(over: number) => {
			const count = D1_LIMITS.variableNumber + over;
			return {
				sql: `SELECT 1 WHERE 1 IN (${repeat(count, "?", ",")})`,
				args: Array(count).fill(1),
			};
		},
		/too many SQL variables/,
	],
	[
		"the terms of a compound select",
		(over: number) =>
			repeat(D1_LIMITS.compoundSelect + over, "SELECT 1", " UNION ALL "),
		/too many terms in compound SELECT/,
	],
	[
		"the arguments of a function",
		(over: number) =>
			`SELECT max(${repeat(D1_LIMITS.functionArg + over, "1", ",")})`,
		/too many arguments on function/,
	],
	[
		"the length of a statement",
		(over: number) => "SELECT 1".padEnd(D1_LIMITS.sqlLength + over, " "),
		/too large|too big/,
	],
])("the test database refuses what D1 refuses: %s", async (_, build, error) => {
	const client = createD1TestClient();
	await expect(client.execute(build(0))).resolves.toBeDefined();
	await expect(client.execute(build(1))).rejects.toThrow(error);
});
