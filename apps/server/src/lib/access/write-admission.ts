import { AsyncLocalStorage } from "node:async_hooks";
import { WRITE_LOCKED_ERROR } from "@teacher-os/api/contracts";
import { sql } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { Db } from "../../app";
import type { MediaStore } from "../media-store";

/**
 * Quyền ghi được xét lúc request bắt đầu. Tải file, gọi AI hay gọi Zoom có thể kéo
 * dài nhiều phút, và trong lúc đó dữ liệu có thể đã chuyển sang nơi khác: dòng ghi
 * theo mã cũ sẽ không ai thấy nữa. Vì vậy kết quả xét chỉ có giá trị trong khoảng
 * này; ghi muộn hơn thì phải xét lại ngay trước câu lệnh ghi. Request thường xong
 * sớm hơn nhiều nên không tốn thêm truy vấn.
 */
export const RECHECK_AFTER_MS = 5_000;

/**
 * Bước đối chiếu của việc gộp chạy sớm nhất 330 giây sau khi chuyển, và đưa nốt
 * dòng ghi muộn sang nơi mới. Dừng ghi trước mốc đó đủ lâu để câu lệnh vừa được
 * cho qua chắc chắn đã xong.
 */
const LAST_SWEPT_WRITE_MS = 300_000;
/** Giờ chuyển được lấy trước khi lô chạy, nên request vào ngay sau đó vẫn thấy mã cũ. */
const MOVE_DURATION_MS = 120_000;

interface WriteAdmission {
	readonly startedAt: number;
	readonly now: () => number;
	checkedAt: number;
	/** Nhân sự đang ghi; `null` với học viên, trang công khai và request chỉ đọc. */
	staff: { userId: string; orgId: string } | null;
	refused: boolean;
}

export class WriteNoLongerAllowedError extends Error {
	constructor() {
		super("the data moved, or the account lost access, during this request");
		this.name = "WriteNoLongerAllowedError";
	}
}

const admissions = new AsyncLocalStorage<WriteAdmission>();

/**
 * Mở một lượt xét cho mỗi request. Lượt bị từ chối luôn trả 423, kể cả khi route
 * đã bắt lỗi và trả câu khác.
 */
export function admitRequests(now: () => number): MiddlewareHandler {
	return (c, next) => {
		const startedAt = now();
		const admission: WriteAdmission = {
			startedAt,
			now,
			checkedAt: startedAt,
			staff: null,
			refused: false,
		};
		return admissions.run(admission, async () => {
			await next();
			if (!admission.refused) return;
			// Hono giữ các header đã đặt (CORS…); độ dài của câu trả lời cũ thì không.
			c.res.headers.delete("content-length");
			c.res = c.json(WRITE_LOCKED_ERROR, 423);
		});
	};
}

/** Ghi lại ai đang ghi, sau khi request đã qua cổng. */
export function admitStaff(staff: { userId: string; orgId: string }): void {
	const admission = admissions.getStore();
	if (admission) {
		admission.staff = { userId: staff.userId, orgId: staff.orgId };
	}
}

/** Ném lỗi khi request này không còn được ghi. Gọi ngay trước mỗi lần ghi. */
export async function assertStillAdmitted(db: Db): Promise<void> {
	const admission = admissions.getStore();
	if (!admission) return;
	if (admission.refused) throw new WriteNoLongerAllowedError();
	const now = admission.now();
	if (now - admission.checkedAt < RECHECK_AFTER_MS) return;

	const { startedAt, staff } = admission;
	const movedMeanwhile = sql`BETWEEN ${startedAt - MOVE_DURATION_MS} AND ${now - LAST_SWEPT_WRITE_MS}`;
	const staffLeft = staff
		? sql`EXISTS (SELECT 1 FROM user_write_lock l WHERE l.user_id = ${staff.userId})
			OR NOT EXISTS (SELECT 1 FROM membership m WHERE m.user_id = ${staff.userId} AND m.org_id = ${staff.orgId})`
		: sql`0`;
	// Nhân sự chỉ ghi vào nơi mình thuộc về; học viên và trang công khai không cho
	// biết trước nơi ghi nên mọi lần gộp đều tính.
	const inOwnOrg = staff
		? sql` AND ${staff.orgId} IN (b.source_org_id, b.target_org_id)`
		: sql``;
	const row = (await db.get(sql`SELECT (
		${staffLeft}
		OR EXISTS (
			SELECT 1 FROM org_merge_batch b
			WHERE (b.applied_at ${movedMeanwhile} OR b.rolled_back_at ${movedMeanwhile})${inOwnOrg}
		)
	) AS refused`)) as { refused?: number } | undefined;
	if (Number(row?.refused ?? 1) !== 0) {
		admission.refused = true;
		throw new WriteNoLongerAllowedError();
	}
	admission.checkedAt = now;
}

/** Kho file mà lượt tải lên xong quá muộn thì xóa file vừa ghi và báo lỗi. */
export function admitUploads(store: MediaStore, getDb: () => Db): MediaStore {
	const { head } = store;
	return {
		async put(key, body, meta) {
			await store.put(key, body, meta);
			try {
				await assertStillAdmitted(getDb());
			} catch (error) {
				await store.delete(key).catch((cause: unknown) => {
					console.error("[write-admission] delete refused upload failed", {
						error: cause instanceof Error ? cause.name : "unknown",
					});
				});
				throw error;
			}
		},
		get: (key, range) => store.get(key, range),
		delete: (key) => store.delete(key),
		...(head && { head: (key: string) => head.call(store, key) }),
	};
}
