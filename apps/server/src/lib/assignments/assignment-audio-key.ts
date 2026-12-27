import { buildAssignmentAudioKey } from "@teacher-os/api/contracts";
import type { Db } from "../../app";
import type { MediaStore } from "../media-store";
import { linkedOrgIds } from "../org-merge/linked-orgs";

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
	for (const linked of await linkedOrgIds(db, orgId)) {
		const key = buildAssignmentAudioKey(linked, fileId);
		if (await mediaObjectExists(store, key)) return key;
	}
	return usual;
}
