import type { Client, InValue, ResultSet } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { type DrizzleD1Database, drizzle } from "drizzle-orm/d1";

// https://developers.cloudflare.com/d1/platform/limits/
const MAX_BOUND_PARAMETERS = 100;
const MAX_STATEMENT_BYTES = 100_000;

function toBindValue(value: unknown): InValue {
	if (
		value === null ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		return value;
	}
	throw new Error(`D1_TYPE_ERROR: Type '${typeof value}' not supported`);
}

class TestStatement {
	readonly client: Client;
	readonly sql: string;
	readonly args: InValue[];

	constructor(client: Client, sql: string, args: InValue[] = []) {
		if (new TextEncoder().encode(sql).length > MAX_STATEMENT_BYTES) {
			throw new Error("D1_ERROR: statement too long");
		}
		this.client = client;
		this.sql = sql;
		this.args = args;
	}

	bind(...values: unknown[]): TestStatement {
		if (values.length > MAX_BOUND_PARAMETERS) {
			throw new Error("D1_ERROR: too many SQL variables");
		}
		return new TestStatement(this.client, this.sql, values.map(toBindValue));
	}

	async all() {
		return toD1Result(await this.client.execute(this));
	}

	run() {
		return this.all();
	}

	async raw(): Promise<unknown[][]> {
		const result = await this.client.execute(this);
		return result.rows.map((row) => result.columns.map((_, i) => row[i]));
	}
}

function toD1Result(result: ResultSet) {
	return {
		success: true,
		meta: { changes: result.rowsAffected },
		results: result.rows.map((row) =>
			Object.fromEntries(result.columns.map((name, i) => [name, row[i]])),
		),
	};
}

/**
 * Chạy driver D1 thật của Drizzle trên cơ sở dữ liệu libsql của test. Driver này
 * khác driver libsql ở chỗ quan trọng: `batch` chỉ nhận truy vấn dựng bằng query
 * builder, và D1 giới hạn số tham số, độ dài câu lệnh, kiểu giá trị.
 */
export function createD1TestDatabase(
	client: Client,
): DrizzleD1Database<Record<string, never>> {
	const database = {
		prepare: (sql: string) => new TestStatement(client, sql),
		batch: async (statements: TestStatement[]) =>
			(
				await client.batch(
					statements.map(({ sql, args }) => ({ sql, args })),
					"write",
				)
			).map(toD1Result),
	};
	return drizzle(database as unknown as D1Database, {
		schema,
	}) as unknown as DrizzleD1Database<Record<string, never>>;
}
