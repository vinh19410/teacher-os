import { buildAssignmentAudioKey } from "@teacher-os/api/contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { and, eq } from "drizzle-orm";
import type { Db } from "../../app";
import type { MediaStore } from "../media-store";
import { linkedOrgs } from "../org-merge/linked-orgs";

export async function mediaObjectExists(
	store: MediaStore,
	key: string,
): Promise<boolean> {
	if (store.head) {
		const head = await store.head(key);
		return head !== null;
	}
	const obj = await store.get(key);
	if (!obj) return false;
	await obj.body.cancel().catch(() => undefined);
	return true;
}

async function isUsedByPrompt(
	db: Db,
	orgId: string,
	key: string,
): Promise<boolean> {
	const rows = await db
		.select({ id: assignmentPrompt.id })
		.from(assignmentPrompt)
		.where(
			and(
				eq(assignmentPrompt.audioKey, key),
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.limit(1);
	return rows.length > 0;
}

/**
 * Khóa của file nghe mà ứng dụng chỉ biết tên. Khóa chứa mã trung tâm lúc tải
 * lên, nên file tải lên trước khi gộp nằm dưới mã cũ. Không tìm thấy thì trả khóa
 * thường lệ, để nơi gọi báo "không có file" như trước.
 */
export async function locateAssignmentAudioKey(
	db: Db,
	store: MediaStore | undefined,
	orgId: string,
	fileId: string,
	currentKey?: string | null,
): Promise<string> {
	if (currentKey?.endsWith(`/${fileId}`)) return currentKey;
	const usual = buildAssignmentAudioKey(orgId, fileId);
	if (!store || (await mediaObjectExists(store, usual))) return usual;
	for (const linked of await linkedOrgs(db, orgId)) {
		const key = buildAssignmentAudioKey(linked.orgId, fileId);
		if (
			linked.relation === "split-from" &&
			!(await isUsedByPrompt(db, orgId, key))
		) {
			continue;
		}
		if (await mediaObjectExists(store, key)) return key;
	}
	return usual;
}
