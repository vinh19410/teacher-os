import type { StudentSessionDetailResponse } from "@teacher-os/api/contracts";
import { vietnamDateTimeMs } from "@teacher-os/api/vietnam-date";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Còn hỏi lại trong khoảng này sau giờ bắt đầu, phòng đồng hồ máy chạy nhanh. */
const RETRY_AFTER_START_MS = 10 * MINUTE_MS;

type ExamSessionSource = Pick<
	StudentSessionDetailResponse,
	"session" | "curriculum"
>;

export function isExamDetail(detail: ExamSessionSource | undefined): boolean {
	const kind = detail?.curriculum?.kind;
	return kind === "midterm" || kind === "final";
}

/**
 * Giờ bắt đầu của buổi thi; null với buổi khác, buổi đã hủy, nghỉ hoặc học viên
 * này đã dời. Giáo viên có thể điểm danh trước giờ nên không đòi `upcoming`.
 */
export function examStartMs(detail: ExamSessionSource): number | null {
	if (!isExamDetail(detail)) return null;
	const { date, time, status, attendance } = detail.session;
	if (!date || status === "cancelled" || status === "holiday") return null;
	if (attendance === "excused_shift") return null;
	const startMs = vietnamDateTimeMs(date, time);
	return Number.isFinite(startMs) ? startMs : null;
}

/**
 * Học viên mở sẵn trang chờ tới giờ thi: tải lại đúng lúc bắt đầu để đề hiện mà
 * không phải bấm gì. Đã thấy một đề vẫn hẹn, vì giáo viên có thể chỉ mở sớm một
 * phần. `false` là không hẹn giờ tải lại.
 */
export function examPaperRefetchDelay(
	detail: ExamSessionSource | undefined,
	nowMs: number,
): number | false {
	if (!detail) return false;
	const startMs = examStartMs(detail);
	if (startMs === null) return false;
	const untilStart = startMs - nowMs;
	// Trình duyệt không hẹn giờ quá xa; quay lại tab hôm sau thì trang tự tải lại.
	if (untilStart > 24 * HOUR_MS || untilStart <= -RETRY_AFTER_START_MS) {
		return false;
	}
	return untilStart > 0 ? untilStart + 1000 : MINUTE_MS;
}
