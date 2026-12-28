import { type SQL, type SQLWrapper, sql } from "drizzle-orm";

/**
 * `column` có chứa `term` hay không, không phân biệt hoa thường với chữ ASCII.
 *
 * Từ khóa của người dùng phải tìm bằng `instr`, không bằng `LIKE`: D1 từ chối mẫu
 * LIKE dài hơn 50 byte, chỉ khoảng 20 đến 40 chữ tiếng Việt. `%` và `_` trong từ
 * khóa cũng được hiểu theo nghĩa đen.
 *
 * Cột NULL cho kết quả NULL, nên đừng bọc hàm này trong `not()`.
 */
export function containsText(column: SQLWrapper, term: string): SQL {
	return sql`instr(lower(${column}), lower(${term})) > 0`;
}
