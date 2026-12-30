import { DatabaseSync } from "node:sqlite";
import type { InStatement, InValue, ResultSet, Row } from "@libsql/client";

/**
 * SQLite với đúng các giới hạn của D1, để câu lệnh mà D1 từ chối thì test cũng đỏ.
 * libsql không có giới hạn nào nên không dùng cho việc này được.
 *
 * Từng mục của https://developers.cloudflare.com/d1/platform/limits/ :
 * - Độ dài mẫu LIKE/GLOB, số tham số, độ dài câu lệnh, số vế của một phép ghép
 *   SELECT, số đối số của một hàm, số cột, độ lớn của chuỗi và của dòng: SQLite tự
 *   từ chối, theo `D1_LIMITS`.
 * - Độ sâu biểu thức và số lệnh máy ảo: không có trong tài liệu nhưng workerd đặt
 *   như dưới đây.
 * - 30 giây mỗi lô: test không đo thời gian. Số dòng được phép gộp bị chặn ở bước
 *   xem trước, theo thời gian đã đo của lô hoàn tác.
 * - 50 MB kết quả: các lô của việc gộp chỉ trả về số đếm và danh sách mã ngắn.
 * - Số truy vấn và 6 kết nối mỗi lượt gọi: mỗi bước chỉ chạy vài chục truy vấn, nối
 *   tiếp nhau; một lô tính là một truy vấn.
 * - Cỡ cơ sở dữ liệu, số cơ sở dữ liệu, Time Travel, nhập file, số binding: thuộc
 *   tài khoản, không phụ thuộc câu lệnh.
 */
export const D1_LIMITS = {
	attach: 0,
	column: 100,
	compoundSelect: 5,
	exprDepth: 100,
	functionArg: 127,
	length: 2_000_000,
	likePatternLength: 50,
	sqlLength: 100_000,
	variableNumber: 100,
	vdbeOp: 25_000,
};

/** Ảnh chụp schema nạp nhiều dòng mỗi câu; việc đó không chạy trên D1. */
const WHILE_LOADING = { ...D1_LIMITS, sqlLength: 10_000_000 };
const LOADING_VARIABLES = 32_766;

function toRow(columns: readonly string[], values: readonly InValue[]): Row {
	const row = {};
	Object.defineProperty(row, "length", { value: values.length });
	values.forEach((value, i) => {
		Object.defineProperty(row, i, { value });
		const name = columns[i];
		if (name !== undefined && !Object.hasOwn(row, name)) {
			Object.defineProperty(row, name, {
				value,
				enumerable: true,
				configurable: true,
				writable: true,
			});
		}
	});
	return row as Row;
}

/** `limits` có từ Node 24.x nhưng `@types/node` chưa khai báo. */
function openWithLimits(): DatabaseSync & {
	limits: Record<keyof typeof D1_LIMITS, number>;
} {
	const options = { limits: D1_LIMITS } as ConstructorParameters<
		typeof DatabaseSync
	>[1];
	const db = new DatabaseSync(":memory:", options);
	if (!("limits" in db)) {
		throw new Error("this Node.js version cannot limit SQLite like D1 does");
	}
	return db as ReturnType<typeof openWithLimits>;
}

/** D1 chỉ trả về một chuỗi, trong đó mã lỗi của SQLite đứng cuối. */
function asD1Error(error: unknown): Error {
	const { message, errcode = 1 } = error as {
		message: string;
		errcode?: number;
	};
	const code = { 18: "SQLITE_TOOBIG", 19: "SQLITE_CONSTRAINT" }[errcode & 0xff];
	return new Error(`D1_ERROR: ${message}: ${code ?? "SQLITE_ERROR"}`, {
		cause: error,
	});
}

export type D1TestClient = ReturnType<typeof createD1TestClient>;

/** Một câu lệnh vừa chạy xong. */
export interface StatementRun {
	sql: string;
	/** Thời gian CPU của riêng luồng này, nên máy bận ít làm sai kết quả. */
	cpuMicros: number;
	/** Số dòng đã đổi; câu chỉ đọc là 0. */
	changes: number;
}

/** Phần của client libsql mà driver Drizzle và các test dùng. */
export function createD1TestClient() {
	const db = openWithLimits();
	let observer: ((run: StatementRun) => void) | undefined;

	function runOne(statement: InStatement): ResultSet {
		const before = observer && process.threadCpuUsage();
		try {
			const result = run(statement);
			if (observer && before) {
				const { user, system } = process.threadCpuUsage(before);
				observer({
					sql: typeof statement === "string" ? statement : statement.sql,
					cpuMicros: user + system,
					changes: result.rowsAffected,
				});
			}
			return result;
		} catch (error) {
			throw asD1Error(error);
		}
	}

	function run(statement: InStatement): ResultSet {
		const { sql, args = [] } =
			typeof statement === "string" ? { sql: statement } : statement;
		const prepared = db.prepare(sql);
		const values = (Array.isArray(args) ? args : Object.values(args)).map(
			(value) => (typeof value === "boolean" ? Number(value) : value),
		) as never[];
		const columns = prepared.columns().map(({ name }) => name);
		if (columns.length === 0) {
			const { changes, lastInsertRowid } = prepared.run(...values);
			return resultOf([], [], Number(changes), BigInt(lastInsertRowid));
		}
		prepared.setReturnArrays(true);
		const rows = prepared.all(...values) as unknown as InValue[][];
		return resultOf(
			columns,
			rows.map((row) => toRow(columns, row)),
			/^\s*(select|pragma|explain)\b/i.test(sql) ? 0 : rows.length,
		);
	}

	function atomically(statements: readonly InStatement[]): ResultSet[] {
		db.exec("BEGIN IMMEDIATE");
		try {
			const results = statements.map(runOne);
			db.exec("COMMIT");
			return results;
		} catch (error) {
			if (db.isTransaction) db.exec("ROLLBACK");
			throw error;
		}
	}

	return {
		execute: async (statement: InStatement): Promise<ResultSet> =>
			runOne(statement),
		batch: async (
			statements: InStatement[],
			_mode?: "write" | "read" | "deferred",
		): Promise<ResultSet[]> => atomically(statements),
		async migrate(statements: InStatement[]): Promise<ResultSet[]> {
			Object.assign(db.limits, WHILE_LOADING, {
				variableNumber: LOADING_VARIABLES,
			});
			db.exec("PRAGMA foreign_keys = OFF");
			try {
				return atomically(statements);
			} finally {
				db.exec("PRAGMA foreign_keys = ON");
				Object.assign(db.limits, D1_LIMITS);
			}
		},
		observe(next: typeof observer): void {
			observer = next;
		},
		close: () => db.close(),
	};
}

function resultOf(
	columns: string[],
	rows: Row[],
	rowsAffected: number,
	lastInsertRowid?: bigint,
): ResultSet {
	return {
		columns,
		columnTypes: [],
		rows,
		rowsAffected,
		lastInsertRowid,
		toJSON: () => ({ columns, rows, rowsAffected }),
	};
}
