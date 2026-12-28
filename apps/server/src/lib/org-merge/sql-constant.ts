import { type SQL, sql } from "drizzle-orm";

/** Tên bảng, tên cột hoặc giá trị cố định trong mã nguồn. */
export function literal(text: string): SQL {
	if (!/^[a-z0-9_:-]*$/i.test(text)) throw new Error(`unsafe literal: ${text}`);
	return sql.raw(`'${text}'`);
}

/**
 * Mã viết thẳng vào câu lệnh khi chỉ gồm ký tự an toàn, còn lại vẫn là tham số.
 * Điều kiện lồng nhiều tầng lặp lại cùng một mã, và D1 chỉ nhận 100 tham số.
 */
export const constant = (value: string): SQL =>
	/^[a-z0-9_:-]*$/i.test(value) ? literal(value) : sql`${value}`;
