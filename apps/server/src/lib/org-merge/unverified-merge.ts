import { type SQL, sql } from "drizzle-orm";

/**
 * Nơi này là nguồn hoặc đích của một lần gộp hay hoàn tác đã đổi dữ liệu mà chưa đối
 * chiếu xong, kể cả khi giáo viên đã được mở khóa sớm. Dùng ngay trong câu lệnh ghi để
 * không có khoảng hở giữa lúc xét và lúc ghi. Phải khớp với `isSettled`; lô chưa đổi
 * dữ liệu không tính, vì lô đó ghi lại giá trị từng dòng cùng lúc với việc chuyển.
 */
export const hasUnverifiedMerge = (orgId: string): SQL =>
	sql`EXISTS (
		SELECT 1 FROM org_merge_batch b
		WHERE ${orgId} IN (b.source_org_id, b.target_org_id) AND (
			b.status = 'applied'
			OR (b.status = 'rolled_back' AND (
				b.released_at IS NOT NULL
				OR EXISTS (SELECT 1 FROM user_write_lock l WHERE l.batch_id = b.id)
			))
		)
	)`;
