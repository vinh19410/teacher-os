import { placementTestAudio } from "@teacher-os/db/schema/placement-test";
import { eq } from "drizzle-orm";
import type { Db } from "../app";
import { linkedOrgIds } from "./org-merge/linked-orgs";

export type PlacementAudioRow = typeof placementTestAudio.$inferSelect;

/**
 * File nghe của bài kiểm tra đầu vào. File luôn ở lại trung tâm đã tải nó lên,
 * nên bài làm được chuyển tới sau khi gộp vẫn phải mở được file của nơi cũ.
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
	return (await linkedOrgIds(db, orgId)).includes(row.orgId) ? row : undefined;
}
