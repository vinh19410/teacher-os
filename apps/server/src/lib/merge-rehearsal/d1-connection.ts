import { scrubSecrets } from "@teacher-os/auth/provision-admin";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/d1";
import type { Db } from "../../app";

export type SqlValue = string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface SqlStatement {
	sql: string;
	params?: readonly SqlValue[];
}

export interface SqlResult {
	rows: SqlRow[];
	changes: number;
}

/** Lượt gọi có thể chạy lại, nên câu ghi phải lặp lại được mà không đổi kết quả. */
export interface D1Connection {
	query(sql: string, params?: readonly SqlValue[]): Promise<SqlResult>;
	/** Nhiều câu trong ít lượt gọi, chạy lần lượt; không coi là một giao dịch. */
	queryAll(statements: readonly SqlStatement[]): Promise<SqlResult[]>;
}

const FIRST_WAIT_MS = 1_000;
/** Hạn mức tính theo 5 phút: chờ tổng cộng lâu hơn thế trước khi bỏ cuộc. */
const FIRST_LIMITED_WAIT_MS = 30_000;
const LONGEST_WAIT_MS = 60_000;
const STATEMENTS_PER_CALL = 25;
const MAX_TRIES = 8;
const REQUEST_TIMEOUT_MS = 60_000;

interface QueryPayload {
	success?: boolean;
	errors?: { message?: string }[];
	result?: { results?: SqlRow[]; meta?: { changes?: number } }[];
}

const pause = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Máy chủ bảo chờ bao lâu thì chờ bấy lâu; không nói thì chờ gấp đôi lần trước. */
function waitBefore(attempt: number, response: Response | null): number {
	const asked = Number(response?.headers.get("retry-after")) * 1000;
	const first =
		response?.status === 429 ? FIRST_LIMITED_WAIT_MS : FIRST_WAIT_MS;
	return Math.min(asked > 0 ? asked : first * 2 ** attempt, LONGEST_WAIT_MS);
}

/**
 * D1 qua REST. Cả tài khoản Cloudflare dùng chung hạn mức khoảng 1200 lượt gọi mỗi
 * 5 phút, nên lỗi 429, 5xx và lỗi mạng được thử lại, giãn dần.
 */
export function createRestConnection(options: {
	accountId: string;
	databaseId: string;
	apiToken: string;
	secrets?: readonly (string | undefined)[];
	fetchImpl?: typeof fetch;
	wait?: (ms: number) => Promise<void>;
}): D1Connection {
	const { accountId, databaseId, apiToken } = options;
	const fetchFn = options.fetchImpl ?? fetch;
	const wait = options.wait ?? pause;
	const secrets = [accountId, databaseId, apiToken, ...(options.secrets ?? [])];
	const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;
	const failure = (message: string) =>
		new Error(scrubSecrets(`D1 query failed: ${message}`, secrets));

	async function send(
		body: SqlStatement | { batch: readonly SqlStatement[] },
		expected: number,
	): Promise<SqlResult[]> {
		let last = "";
		for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
			let answered: Response | null = null;
			try {
				const response = await fetchFn(url, {
					method: "POST",
					headers: {
						authorization: `Bearer ${apiToken}`,
						"content-type": "application/json",
					},
					body: JSON.stringify(body),
					signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
				});
				const text = await response.text();
				last = `HTTP ${response.status}`;
				if (response.status !== 429 && response.status < 500) {
					return readPayload(response.status, text, expected, failure);
				}
				answered = response;
			} catch (error) {
				if (error instanceof QueryRejected) throw error.cause;
				last = error instanceof Error ? error.name : "network error";
			}
			if (attempt + 1 < MAX_TRIES) await wait(waitBefore(attempt, answered));
		}
		throw failure(`${last} after ${MAX_TRIES} tries`);
	}

	return {
		async query(sql, params = []) {
			const [result] = await send({ sql, params }, 1);
			return result as SqlResult;
		},
		async queryAll(statements) {
			const results: SqlResult[] = [];
			for (let i = 0; i < statements.length; i += STATEMENTS_PER_CALL) {
				const batch = statements.slice(i, i + STATEMENTS_PER_CALL);
				results.push(...(await send({ batch }, batch.length)));
			}
			return results;
		},
	};
}

/** D1 đã trả lời và từ chối câu lệnh: thử lại cũng vô ích. */
class QueryRejected extends Error {}

function readPayload(
	status: number,
	text: string,
	expected: number,
	failure: (message: string) => Error,
): SqlResult[] {
	const reject = (message: string) =>
		new QueryRejected(message, { cause: failure(message) });
	let payload: QueryPayload;
	try {
		payload = JSON.parse(text) as QueryPayload;
	} catch {
		throw reject(`HTTP ${status}, not JSON`);
	}
	const results = (payload.result ?? []).flatMap(({ results: rows, meta }) =>
		rows ? [{ rows, changes: meta?.changes ?? 0 }] : [],
	);
	if (status >= 300 || payload.success !== true) {
		const reasons = payload.errors?.map((e) => e.message ?? "error") ?? [];
		throw reject(`HTTP ${status} ${reasons.join("; ")}`);
	}
	if (results.length !== expected) {
		throw reject(`${results.length} results for ${expected} statements`);
	}
	return results;
}

/**
 * Drizzle trên cùng kết nối, để gọi lại các hàm tạo dữ liệu mặc định của máy chủ.
 * `batch` ở đây không nguyên tử. Câu đầu trong lô của các hàm đó là cờ "đã tạo xong",
 * nên nó được chạy sau cùng: đứt giữa chừng thì lần sau vẫn làm lại.
 */
export function drizzleOver(connection: D1Connection): Db {
	const toD1 = ({ rows, changes }: SqlResult) => ({
		success: true,
		results: rows,
		meta: { changes },
	});
	const statement = (sql: string, params: readonly SqlValue[] = []) => ({
		sql,
		params,
		bind: (...values: SqlValue[]) => statement(sql, values),
		all: async () => toD1(await connection.query(sql, params)),
		run: async () => toD1(await connection.query(sql, params)),
		raw: async () =>
			(await connection.query(sql, params)).rows.map(Object.values),
	});
	const database = {
		prepare: (sql: string) => statement(sql),
		batch: async (statements: readonly SqlStatement[]) => {
			const [flag, ...rest] = statements;
			if (!flag) return [];
			const results = await connection.queryAll(
				[...rest, flag].map(({ sql, params }) => ({ sql, params })),
			);
			return [...results.slice(-1), ...results.slice(0, -1)].map(toD1);
		},
	};
	return drizzle(database as unknown as D1Database, {
		schema,
	}) as unknown as Db;
}
