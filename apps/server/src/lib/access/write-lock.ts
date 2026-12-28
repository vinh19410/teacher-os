import { userWriteLock } from "@teacher-os/db/schema/org-merge";
import { eq } from "drizzle-orm";
import type { Db } from "../../app";

const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

export const isReadMethod = (method: string): boolean =>
	READ_METHODS.has(method.toUpperCase());

/**
 * Dữ liệu của người này đang được chuyển giữa hai trung tâm. Phiên làm việc nhớ
 * trung tâm cũ thêm vài phút, nên mọi thao tác ghi phải bị từ chối tới khi việc
 * chuyển được đối chiếu xong; nếu không, dòng mới rơi vào nơi vừa rời đi.
 */
export async function isWriteLocked(db: Db, userId: string): Promise<boolean> {
	const [lock] = await db
		.select({ userId: userWriteLock.userId })
		.from(userWriteLock)
		.where(eq(userWriteLock.userId, userId))
		.limit(1);
	return lock !== undefined;
}
