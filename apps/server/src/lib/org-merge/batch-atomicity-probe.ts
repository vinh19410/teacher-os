import { organization } from "@teacher-os/db/schema/organization";
import { eq, or } from "drizzle-orm";
import type { Db } from "../../app";

export interface BatchAtomicityResult {
	/** Câu lệnh hỏng giữa lô có làm cả lô báo lỗi không. */
	batchRejected: boolean;
	/** Số dòng thử còn lại sau khi lô hỏng; phải bằng 0. */
	rowsLeft: number;
	atomic: boolean;
}

/**
 * Phép gộp chỉ an toàn khi một lô hoặc chạy hết, hoặc không để lại gì. Hàm này
 * cố ý làm hỏng câu lệnh giữa một lô trên cơ sở dữ liệu thật rồi đếm phần còn
 * sót. Nó chỉ dùng dòng `organization` do chính nó đặt tên, không đụng dữ liệu
 * nào khác, và dọn các dòng đó nếu lô không nguyên tử.
 */
export async function probeBatchAtomicity(
	db: Db,
): Promise<BatchAtomicityResult> {
	const prefix = `batch-probe:${crypto.randomUUID()}`;
	const [first, second, last] = [`${prefix}:1`, `${prefix}:2`, `${prefix}:3`];
	const probeRows = or(
		eq(organization.id, first),
		eq(organization.id, second),
		eq(organization.id, last),
	);
	let batchRejected = false;
	try {
		await db.batch([
			db.insert(organization).values({ id: first, name: "probe" }),
			db
				.update(organization)
				.set({ name: "probe updated" })
				.where(eq(organization.id, first)),
			db.insert(organization).values({ id: second, name: "probe" }),
			// Trùng khóa chính: câu lệnh này phải hỏng.
			db.insert(organization).values({ id: first, name: "probe" }),
			db.insert(organization).values({ id: last, name: "probe" }),
		]);
	} catch (err) {
		// Lỗi khác (mất kết nối, hết giờ) không nói gì về tính nguyên tử.
		if (!isUniqueViolation(err)) throw err;
		batchRejected = true;
	}
	const left = await db
		.select({ id: organization.id })
		.from(organization)
		.where(probeRows);
	if (left.length > 0) await db.delete(organization).where(probeRows);
	return {
		batchRejected,
		rowsLeft: left.length,
		atomic: batchRejected && left.length === 0,
	};
}

/** Drizzle bọc lỗi gốc của D1 trong `cause`. */
function isUniqueViolation(err: unknown): boolean {
	for (let e = err; e instanceof Error; e = e.cause) {
		if (/UNIQUE constraint failed|SQLITE_CONSTRAINT/.test(e.message)) {
			return true;
		}
	}
	return false;
}
