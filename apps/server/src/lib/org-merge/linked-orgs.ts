import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { and, eq, inArray, or, type SQL } from "drizzle-orm";
import type { Db } from "../../app";
import { idListSql } from "../access/class-scope";

/** Dữ liệu của nguồn đang nằm ở trung tâm đích. */
const MERGED = ["applied", "verified"] as const;

const mergedInto = (condition: SQL): SQL | undefined =>
	and(inArray(orgMergeBatch.status, MERGED), condition);
const splitBack = (condition: SQL): SQL | undefined =>
	and(eq(orgMergeBatch.status, "rolled_back"), condition);

async function readLinks(db: Db, where: SQL | undefined) {
	return db
		.select({
			source: orgMergeBatch.sourceOrgId,
			target: orgMergeBatch.targetOrgId,
			status: orgMergeBatch.status,
		})
		.from(orgMergeBatch)
		.where(where);
}

/** Không gian riêng này đã gộp vào một trung tâm và chưa được tách ra. */
export async function isMergedAway(db: Db, orgId: string): Promise<boolean> {
	const links = await readLinks(
		db,
		mergedInto(eq(orgMergeBatch.sourceOrgId, orgId)),
	);
	return links.length > 0;
}

/**
 * Những nơi mà khóa file cũ còn mang mã, ngoài chính `orgId`: các không gian đã
 * gộp vào đây, và trung tâm mà nơi này vừa tách ra. Khóa file không bao giờ đổi
 * theo dữ liệu, nên chỗ nào dựng khóa từ mã trung tâm phải thử cả các mã này.
 */
export async function linkedOrgIds(db: Db, orgId: string): Promise<string[]> {
	const links = await readLinks(
		db,
		or(
			mergedInto(eq(orgMergeBatch.targetOrgId, orgId)),
			splitBack(eq(orgMergeBatch.sourceOrgId, orgId)),
		),
	);
	return [
		...new Set(
			links.map(({ source, target }) => (target === orgId ? source : target)),
		),
	];
}

export interface StudentProfileChoice<Row> {
	/** Hồ sơ còn dùng, giữ nguyên thứ tự đầu vào. */
	profiles: Row[];
	/** Hồ sơ của nơi được yêu cầu; hồ sơ đầu tiên khi không yêu cầu nơi nào. */
	matched: Row | undefined;
}

/**
 * Chọn hồ sơ của học viên theo trung tâm mà ứng dụng gửi lên. Ứng dụng nhớ mã
 * trung tâm trong máy, nên sau khi gộp (hoặc tách ngược) mã cũ phải dẫn tới nơi
 * dữ liệu đang nằm. Hồ sơ trùng đã ghép vẫn còn ở nơi cũ nhưng không được hiện:
 * nó trống, và học viên sẽ thấy hai hồ sơ.
 *
 * Chỉ chọn trong các hồ sơ của chính người này, nên bí danh không mở thêm quyền.
 */
export async function chooseStudentProfile<Row extends { orgId: string }>(
	db: Db,
	rows: readonly Row[],
	requestedOrgId?: string,
): Promise<StudentProfileChoice<Row>> {
	const [only] = rows;
	const direct = rows.find((row) => row.orgId === requestedOrgId);
	if (rows.length <= 1 && (!requestedOrgId || direct)) {
		return { profiles: [...rows], matched: only };
	}
	const orgIds = rows.map((row) => row.orgId);
	const links = await readLinks(
		db,
		or(
			mergedInto(
				inArray(
					orgMergeBatch.sourceOrgId,
					idListSql([...orgIds, requestedOrgId ?? ""]),
				),
			),
			splitBack(eq(orgMergeBatch.targetOrgId, requestedOrgId ?? "")),
		),
	);
	const left = new Set(
		links
			.filter(({ status }) => status !== "rolled_back")
			.map(({ source }) => source),
	);
	const current = rows.filter((row) => !left.has(row.orgId));
	const profiles = current.length > 0 ? current : [...rows];
	if (!requestedOrgId) return { profiles, matched: profiles[0] };
	const aliases = new Set(
		links.flatMap(({ source, target, status }) =>
			status === "rolled_back"
				? [source]
				: source === requestedOrgId
					? [target]
					: [],
		),
	);
	return {
		profiles,
		matched:
			profiles.find((row) => row.orgId === requestedOrgId) ??
			profiles.find((row) => aliases.has(row.orgId)),
	};
}
