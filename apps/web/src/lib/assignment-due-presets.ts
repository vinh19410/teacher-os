import type { StructuredSchedule } from "@teacher-os/api/format-schedule";
import { addDaysISO, vietnamDateTimeMs } from "@teacher-os/api/vietnam-date";

/** Lối chọn nhanh hạn nộp (#983): hôm nay, ngày mai, cuối buổi, một tuần. */
export type DuePresetId = "today" | "tomorrow" | "session" | "week";

export interface DueChoice {
	date: string;
	time: string;
}

export const DUE_PRESET_OPTIONS: readonly {
	id: DuePresetId;
	label: string;
}[] = [
	{ id: "today", label: "Hôm nay" },
	{ id: "tomorrow", label: "Ngày mai" },
	{ id: "session", label: "Cuối buổi" },
	{ id: "week", label: "Một tuần" },
];

/** Hạn mặc định khi mở hộp thoại giao bài: cuối ngày hôm nay, không phải +7 ngày. */
export function defaultDueChoice(todayVN: string): DueChoice {
	return dueChoiceForPreset("today", todayVN);
}

/**
 * Hạn mặc định khi bài gắn với một buổi: cuối ngày hôm sau của buổi đó. Không
 * gắn buổi, hoặc ngày đó đã qua (giao bù cho buổi cũ) → cuối ngày hôm nay.
 */
export function defaultDueForSession(
	sessionDateISO: string,
	todayVN: string,
): DueChoice & { preset: DuePresetId | null } {
	const date = sessionDateISO ? addDaysISO(sessionDateISO, 1) : todayVN;
	if (date <= todayVN) return { ...defaultDueChoice(todayVN), preset: "today" };
	return { date, time: "23:59", preset: null };
}

export function dueChoiceForPreset(
	preset: Exclude<DuePresetId, "session">,
	todayVN: string,
): DueChoice {
	if (preset === "today") return { date: todayVN, time: "23:59" };
	if (preset === "tomorrow")
		return { date: addDaysISO(todayVN, 1), time: "21:00" };
	return { date: addDaysISO(todayVN, 7), time: "21:00" };
}

/** Lịch lớp: 0 = Thứ 2 … 6 = Chủ nhật. ISO date neo UTC nên getUTCDay đáng tin. */
function scheduleDayOfISO(iso: string): number {
	const jsDay = new Date(`${iso}T00:00:00Z`).getUTCDay();
	return (jsDay + 6) % 7;
}

/**
 * Mốc kết thúc buổi học kế tiếp còn trong tương lai (giờ VN) trong các lịch
 * đã chọn. Không có lịch hợp lệ, hoặc buổi hôm nay đã qua giờ kết thúc và
 * không còn buổi nào trong 14 ngày → null (nút «Cuối buổi» tắt).
 */
export function nextSessionDue(
	schedules: readonly StructuredSchedule[],
	todayVN: string,
	nowMs: number,
): DueChoice | null {
	let best: { date: string; time: string; endMs: number } | null = null;
	for (const schedule of schedules) {
		for (let offset = 0; offset < 14; offset++) {
			const date = addDaysISO(todayVN, offset);
			if (!schedule.days.includes(scheduleDayOfISO(date))) continue;
			const endMs = vietnamDateTimeMs(date, schedule.end);
			if (!Number.isFinite(endMs) || endMs <= nowMs) continue;
			if (!best || endMs < best.endMs) {
				best = { date, time: schedule.end, endMs };
			}
			break;
		}
	}
	return best ? { date: best.date, time: best.time } : null;
}
