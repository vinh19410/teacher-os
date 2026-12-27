import { sql } from "drizzle-orm";
import type { Db } from "../../app";
import { isListedStudentSql } from "../students/listed-students";
import { isPartOfMerge } from "./row-selection";
import type { MergeScope, StudentPair } from "./rules";

export interface StudentPairCandidate extends StudentPair {
	/** Cùng email thì bắt buộc phải ghép; còn lại chỉ là gợi ý. */
	required: boolean;
}

/**
 * Hồ sơ ở nguồn có vẻ là cùng một người với hồ sơ ở đích, để chủ trung tâm duyệt
 * từng cặp. Chỉ gợi ý khi cùng email, hoặc khi hồ sơ ở nguồn chưa có email mà
 * trùng cả tên lẫn số điện thoại: anh chị em thường dùng chung số của phụ huynh.
 *
 * Kết quả có mã học viên nên chỉ được trả cho super admin, không ghi log.
 */
export async function findStudentPairCandidates(
	db: Db,
	{ sourceOrgId, targetOrgId }: Omit<MergeScope, "studentPairs">,
): Promise<StudentPairCandidate[]> {
	const moving = isPartOfMerge("student", sql.raw("s"), { sourceOrgId });
	const rows = await db
		.select({
			sourceStudentId: sql<string>`s.id`,
			targetStudentId: sql<string>`kept.id`.as("kept_id"),
			required: sql<number>`(trim(s.email) <> '')`.as("same_email"),
		})
		.from(sql`student s JOIN student kept ON kept.org_id = ${targetOrgId}
			AND ${isListedStudentSql(sql`kept.id`)}
			AND (
				(trim(s.email) <> '' AND lower(trim(s.email)) = lower(trim(kept.email)))
				OR (trim(s.email) = '' AND trim(s.phone) <> '' AND trim(s.phone) = trim(kept.phone) AND lower(trim(s.name)) = lower(trim(kept.name)))
			)`)
		.where(moving)
		.orderBy(sql`s.id`, sql`kept.id`);
	return rows.map((row) => ({ ...row, required: Number(row.required) === 1 }));
}
