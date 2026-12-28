import { type SQL, type SQLWrapper, sql } from "drizzle-orm";

/**
 * Lô `b` đã đổi dữ liệu mà chưa đối chiếu xong, kể cả khi giáo viên đã được mở khóa sớm.
 * Phải khớp với `isSettled`; lô chưa đổi dữ liệu không tính, vì lô đó ghi lại giá trị
 * từng dòng cùng lúc với việc chuyển.
 */
const isUnverified = sql`(
	b.status = 'applied'
	OR (b.status = 'rolled_back' AND (
		b.released_at IS NOT NULL
		OR EXISTS (SELECT 1 FROM user_write_lock l WHERE l.batch_id = b.id)
	))
)`;

/**
 * Nơi này là nguồn hoặc đích của một lần gộp hay hoàn tác chưa đối chiếu xong. Dùng ngay
 * trong câu lệnh ghi để không có khoảng hở giữa lúc xét và lúc ghi. `orgId` có thể là
 * một cột; cột `NULL` là dữ liệu chung nên không bao giờ khớp.
 */
export const hasUnverifiedMerge = (orgId: string | SQLWrapper): SQL =>
	sql`EXISTS (
		SELECT 1 FROM org_merge_batch b
		WHERE ${orgId} IN (b.source_org_id, b.target_org_id) AND ${isUnverified}
	)`;

/**
 * Dòng này nằm trong sổ của một lần như vậy, dù sau đó đã bị chuyển sang tổ chức khác
 * hay thành dữ liệu chung: chuyển lại thì vẫn đối chiếu được, còn xóa thì không.
 */
export const isInUnverifiedMerge = (
	tableName: string,
	rowId: SQLWrapper,
): SQL =>
	sql`EXISTS (
		SELECT 1 FROM org_merge_batch b
		JOIN org_merge_ledger e ON e.batch_id = b.id AND e.table_name = ${tableName} AND e.row_id = ${rowId}
		WHERE ${isUnverified}
	)`;
