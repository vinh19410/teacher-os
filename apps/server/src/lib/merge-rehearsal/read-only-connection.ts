import type { D1Connection, SqlResult, SqlValue } from "./d1-connection";

/**
 * Trong SQLite chỉ câu bắt đầu bằng `SELECT` là chắc chắn không ghi: sau `WITH` có thể
 * là `DELETE`. Dấu `;` bị cấm vì D1 chạy mọi câu có trong cùng một chuỗi.
 */
const isSingleSelect = (sql: string): boolean =>
	/^\s*SELECT\s/i.test(sql) && !sql.includes(";");

/**
 * Kết nối không ghi được. Nhờ trường riêng, TypeScript không cho đưa một kết nối
 * thường vào chỗ đòi kiểu này, và không ai lấy lại được kết nối bên trong.
 */
export class ReadOnlyConnection {
	readonly #inner: Pick<D1Connection, "query">;
	#calls = 0;

	constructor(inner: Pick<D1Connection, "query">) {
		this.#inner = inner;
	}

	/** Số câu đã gửi, chưa kể lượt thử lại. */
	get calls(): number {
		return this.#calls;
	}

	async query(
		sql: string,
		params: readonly SqlValue[] = [],
	): Promise<SqlResult> {
		if (!isSingleSelect(sql)) {
			throw new Error("Refused a statement that is not a single SELECT.");
		}
		this.#calls += 1;
		return this.#inner.query(sql, params);
	}
}
