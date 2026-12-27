import type {
	OrgMergeAction,
	OrgMergePhase,
	OrgMergeSourceListResponse,
	OrgMergeState,
} from "@teacher-os/api/org-merge-contracts";
import { user } from "@teacher-os/db/schema/auth";
import { orgMergeBatch, userWriteLock } from "@teacher-os/db/schema/org-merge";
import { organization } from "@teacher-os/db/schema/organization";
import { desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../../app";
import { normalizeVietnameseSearch } from "../message-templates";
import { isListedStudentSql } from "../students/listed-students";
import { SETTLE_MS } from "./merge-run";
import { releaseOf } from "./release";
import { CHECK_TTL_MS, isCheckFresh } from "./write-lock-steps";

const LIST_LIMIT = 200;

/**
 * Trạng thái cho màn hình, suy ra từ dữ liệu đã lưu nên mở lại lúc nào cũng thấy
 * đúng việc còn dở. Không ai làm tiếp thì trạng thái đứng yên và giáo viên vẫn bị
 * khóa ghi.
 */
export async function readMergeStates(
	db: Db,
	now: Date,
	batchId?: string,
): Promise<OrgMergeState[]> {
	const source = alias(organization, "source_org");
	const target = alias(organization, "target_org");
	const releaser = alias(user, "releaser");
	const rows = await db
		.select({
			batch: orgMergeBatch,
			sourceName: source.name,
			targetName: target.name,
			teacherName: user.name,
			teacherEmail: user.email,
			lockedAt: userWriteLock.lockedAt,
			releasedBy: releaser.name,
		})
		.from(orgMergeBatch)
		.innerJoin(source, eq(source.id, orgMergeBatch.sourceOrgId))
		.innerJoin(target, eq(target.id, orgMergeBatch.targetOrgId))
		.innerJoin(user, eq(user.id, orgMergeBatch.teacherUserId))
		.leftJoin(releaser, eq(releaser.id, orgMergeBatch.releasedBy))
		.leftJoin(userWriteLock, eq(userWriteLock.batchId, orgMergeBatch.id))
		.where(batchId === undefined ? undefined : eq(orgMergeBatch.id, batchId))
		// Lô đang giữ khóa đứng đầu: đó là việc phải làm nốt trước.
		.orderBy(
			sql`${userWriteLock.batchId} IS NULL`,
			desc(orgMergeBatch.createdAt),
			desc(orgMergeBatch.id),
		)
		.limit(LIST_LIMIT);
	return rows.map(
		({
			batch,
			sourceName,
			targetName,
			teacherName,
			teacherEmail,
			lockedAt,
			releasedBy,
		}) => {
			const changedAt = !lockedAt
				? null
				: batch.status === "applied"
					? batch.appliedAt
					: batch.status === "rolled_back"
						? batch.rolledBackAt
						: null;
			// Chưa ghi giờ bắt đầu chờ thì đây là ước lượng; `finish` sẽ ghi giờ thật.
			const continueAt =
				changedAt &&
				new Date((batch.settleFrom ?? changedAt).getTime() + SETTLE_MS);
			const fresh = isCheckFresh(batch, now);
			const { phase, actions } = describe(batch.status, {
				locked: lockedAt !== null,
				released: batch.releasedAt !== null,
				waited: continueAt !== null && now >= continueAt,
				fresh,
			});
			const iso = (at: Date | null) => at?.toISOString() ?? null;
			return {
				batchId: batch.id,
				sourceOrgId: batch.sourceOrgId,
				sourceName,
				targetOrgId: batch.targetOrgId,
				targetName,
				teacherName,
				teacherEmail,
				phase,
				actions,
				teacherLocked: lockedAt !== null,
				lockedAt: iso(lockedAt),
				continueAt: iso(continueAt),
				check:
					batch.checkId && batch.checkedAt
						? {
								checkId: batch.checkId,
								expiresAt: new Date(
									batch.checkedAt.getTime() + CHECK_TTL_MS,
								).toISOString(),
							}
						: null,
				createdAt: batch.createdAt.toISOString(),
				appliedAt: iso(batch.appliedAt),
				verifiedAt: iso(batch.verifiedAt),
				rolledBackAt: iso(batch.rolledBackAt),
				release: releaseOf(batch, releasedBy),
			};
		},
	);
}

function describe(
	status: (typeof orgMergeBatch.$inferSelect)["status"],
	{
		locked,
		released,
		waited,
		fresh,
	}: { locked: boolean; released: boolean; waited: boolean; fresh: boolean },
): { phase: OrgMergePhase; actions: OrgMergeAction[] } {
	const undo: OrgMergeAction[] = fresh
		? ["undo-check", "undo"]
		: ["undo-check"];
	if (released) {
		return {
			phase: status === "rolled_back" ? "undo-released" : "released",
			actions: ["resume"],
		};
	}
	switch (status) {
		case "planned":
			return {
				phase: locked ? "interrupted" : fresh ? "checked" : "check-expired",
				actions: fresh ? ["apply", "cancel"] : ["cancel"],
			};
		case "applied":
			return waited
				? { phase: "to-verify", actions: ["finish", ...undo, "release"] }
				: { phase: "settling", actions: undo };
		case "verified":
			return locked
				? { phase: "undo-interrupted", actions: [...undo, "cancel"] }
				: { phase: "merged", actions: undo };
		case "rolled_back":
			if (!locked) return { phase: "undone", actions: [] };
			return waited
				? { phase: "undo-to-verify", actions: ["finish", "release"] }
				: { phase: "undo-settling", actions: [] };
		case "cancelled":
			return { phase: "cancelled", actions: [] };
	}
}

/**
 * Không gian riêng có thể chọn để gộp: có đúng một thành viên và không là trung tâm.
 * Tìm theo tên hoặc email, không phân biệt dấu và chữ hoa; SQLite không làm được việc
 * đó nên phần so tên nằm ở đây, và chỉ những nơi được trả về mới phải đếm.
 */
export async function listMergeSources(
	db: Db,
	search = "",
): Promise<OrgMergeSourceListResponse> {
	const all = await db
		.select({
			orgId: sql<string>`o.id`,
			name: sql<string>`o.name`.as("org_name"),
			teacherName: sql<string>`u.name`.as("teacher_name"),
			teacherEmail: sql<string>`u.email`.as("teacher_email"),
		})
		.from(
			sql`organization o JOIN membership m ON m.org_id = o.id JOIN "user" u ON u.id = m.user_id`,
		)
		.where(
			sql`NOT EXISTS (SELECT 1 FROM center ct WHERE ct.org_id = o.id)
				AND (SELECT count(*) FROM membership other WHERE other.org_id = o.id) = 1`,
		)
		.orderBy(sql`u.name`, sql`o.id`);
	const wanted = normalizeVietnameseSearch(search);
	const found = all.filter(({ name, teacherName, teacherEmail }) =>
		[name, teacherName, teacherEmail].some((text) =>
			normalizeVietnameseSearch(text).includes(wanted),
		),
	);
	const listed = found.slice(0, LIST_LIMIT);
	const counts = await db
		.select({
			orgId: sql<string>`o.id`,
			classCount: sql<number>`(SELECT count(*) FROM class k WHERE k.org_id = o.id)`,
			studentCount: sql<number>`(SELECT count(*) FROM student s WHERE s.org_id = o.id AND ${isListedStudentSql(sql`s.id`)})`,
		})
		.from(sql`organization o`)
		.where(
			sql`o.id IN (SELECT value FROM json_each(${JSON.stringify(listed.map(({ orgId }) => orgId))}))`,
		);
	const byOrg = new Map(counts.map((row) => [row.orgId, row]));
	return {
		sources: listed.map((source) => ({
			...source,
			classCount: byOrg.get(source.orgId)?.classCount ?? 0,
			studentCount: byOrg.get(source.orgId)?.studentCount ?? 0,
		})),
		truncated: found.length > listed.length,
	};
}
