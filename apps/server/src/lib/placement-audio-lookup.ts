import { PUBLIC_AUDIO_SRC_PREFIX } from "@teacher-os/api/placement-test-contracts";
import { placementTestAudio } from "@teacher-os/db/schema/placement-test";
import { eq, type SQL, sql } from "drizzle-orm";
import type { Db } from "../app";
import { linkedOrgs } from "./org-merge/linked-orgs";

export type PlacementAudioRow = typeof placementTestAudio.$inferSelect;

/**
 * File nghe của bài kiểm tra đầu vào. File luôn ở lại trung tâm đã tải nó lên,
 * nên bài làm được chuyển tới sau khi gộp vẫn phải mở được file của nơi cũ. File
 * của nơi khác chỉ mở khi một đề đã phát hành hoặc một bài làm còn dùng nó.
 *
 * Trang công khai (`public`) chỉ xét đề mà chính nơi này đang phát hành: đề và bài
 * làm của nơi cũ chưa từng mở cho người chưa đăng nhập ở đây.
 */
export async function findPlacementAudio(
	db: Db,
	orgId: string,
	audioId: string,
	reader: "public" | "signed-in",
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
	const isPublic = reader === "public";
	const publishers =
		linked.relation === "merged-in" && !isPublic ? [orgId, row.orgId] : [orgId];
	const submitted = isPublic
		? sql`0`
		: sql`EXISTS (
			SELECT 1 FROM placement_test_submission s, ${audioFieldsOf(sql`s.snapshot_json`, audioId)}
			WHERE s.org_id = ${orgId} AND ${usesAudio(audioId)}
		)`;
	const used = (await db.get(sql`SELECT (
		EXISTS (
			SELECT 1 FROM placement_test p, ${audioFieldsOf(sql`p.published`, audioId)}
			WHERE p.org_id IN (SELECT value FROM json_each(${JSON.stringify(publishers)}))
				AND ${usesAudio(audioId)}
		)
		OR ${submitted}
	) AS used`)) as { used?: number } | undefined;
	return Number(used?.used ?? 0) === 1 ? row : undefined;
}

/**
 * Các ô của một đề, chỉ mở ra khi mã có mặt trong văn bản: hỏi trước như vậy thì
 * phần lớn bài làm không phải đọc JSON.
 */
const audioFieldsOf = (json: SQL, audioId: string): SQL =>
	sql`json_tree(CASE WHEN instr(${json}, ${audioId}) > 0 AND json_valid(${json}) THEN ${json} ELSE 'null' END) field`;

/** Ô thật sự phát file này, không phải chữ trong câu hỏi hay tên đề. */
const usesAudio = (audioId: string): SQL =>
	sql`((field.key = 'audioId' AND field.atom = ${audioId}) OR (field.key = 'src' AND field.atom = ${PUBLIC_AUDIO_SRC_PREFIX + audioId}))`;
