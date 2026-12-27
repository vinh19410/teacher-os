import { placementTestAudio } from "@teacher-os/db/schema/placement-test";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../app";
import { linkedOrgs } from "./org-merge/linked-orgs";

export type PlacementAudioRow = typeof placementTestAudio.$inferSelect;

/**
 * File nghe của bài kiểm tra đầu vào. File luôn ở lại trung tâm đã tải nó lên,
 * nên bài làm được chuyển tới sau khi gộp vẫn phải mở được file của nơi cũ. File
 * của nơi khác chỉ mở khi một đề đã phát hành hoặc một bài làm còn dùng nó: đường
 * này có cả trang công khai, còn file nháp cũ chưa từng là của công chúng.
 */
export async function findPlacementAudio(
	db: Db,
	orgId: string,
	audioId: string,
): Promise<PlacementAudioRow | undefined> {
	const [row] = await db
		.select()
		.from(placementTestAudio)
		.where(eq(placementTestAudio.id, audioId));
	if (!row || row.orgId === orgId) return row;
	const linked = (await linkedOrgs(db, orgId)).find(
		(link) => link.orgId === row.orgId,
	);
	if (!linked) return undefined;
	const publishers =
		linked.relation === "merged-in" ? [orgId, row.orgId] : [orgId];
	const used = (await db.get(sql`SELECT (
		EXISTS (
			SELECT 1 FROM placement_test p
			WHERE p.org_id IN (SELECT value FROM json_each(${JSON.stringify(publishers)}))
				AND instr(p.published, ${audioId}) > 0
		)
		OR EXISTS (
			SELECT 1 FROM placement_test_submission s
			WHERE s.org_id = ${orgId} AND instr(s.snapshot_json, ${audioId}) > 0
		)
	) AS used`)) as { used?: number } | undefined;
	return Number(used?.used ?? 0) === 1 ? row : undefined;
}
