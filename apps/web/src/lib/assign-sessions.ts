import type { KernelHolidayShiftRow } from "@teacher-os/api/contracts";
import { vietnamDateTimeMs } from "@teacher-os/api/vietnam-date";
import { useMemo } from "react";
import { isTestSessionKind } from "@/components/syllabus/lesson-kind";
import {
	formatSessionDate,
	resolveClassSessions,
	sessionLessonInfo,
	sessionStatus,
} from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import type { ClassGroup, Syllabus } from "@/lib/mock-data";
import { makeupDateForShift } from "@/lib/repos/holidays";
import { useClassCurriculum } from "@/lib/repos/use-syllabus";

/** Một buổi của lớp có thể gắn bài vào. */
export interface AssignSessionOption {
	dateISO: string;
	label: string;
	/** Giờ bắt đầu khi là buổi thi: giao trước giờ này thì đề bị ẩn tới lúc đó. */
	examStartMs?: number | null;
}

/**
 * Các buổi máy chủ chấp nhận gắn bài: buổi thật của lớp, không nghỉ, không hủy,
 * không bị dời. Lớp mới chỉ có lịch dự kiến thì chưa gắn được buổi nào.
 */
export function assignableSessions({
	classId,
	resolved,
	hasLessons,
	syllabus,
	holidayShifts,
}: {
	classId: string;
	resolved: ReturnType<typeof resolveClassSessions>;
	hasLessons: boolean;
	syllabus: Syllabus | null;
	holidayShifts: readonly KernelHolidayShiftRow[];
}): AssignSessionOption[] {
	const { sessions, isManual } = resolved;
	if (
		!sessions ||
		(!isManual && !hasLessons) ||
		!sessions.every((s) => s.mode === "v2")
	) {
		return [];
	}
	return sessions
		.filter((s) => {
			const status = sessionStatus(s);
			const shifted =
				s.rows.length === 0 &&
				makeupDateForShift(
					{ holidayShifts: [...holidayShifts] },
					classId,
					s.dateISO,
				) !== null;
			return status !== "holiday" && status !== "cancelled" && !shifted;
		})
		.map((s) => {
			const info = sessionLessonInfo(s, syllabus);
			const dateText = formatSessionDate(s.dateISO);
			const startMs =
				info.kind && isTestSessionKind(info.kind)
					? vietnamDateTimeMs(s.dateISO, s.time)
					: Number.NaN;
			return {
				dateISO: s.dateISO,
				examStartMs: Number.isFinite(startMs) ? startMs : null,
				label: info.title
					? `Buổi ${s.index} · ${dateText} — ${info.title}`
					: `Buổi ${s.index} · ${dateText}`,
			};
		});
}

const NO_SESSIONS: AssignSessionOption[] = [];

/** Buổi gắn được của một lớp; chưa chọn lớp (`null`) thì không có buổi nào. */
export function useAssignableSessions(
	cls: ClassGroup | null,
): AssignSessionOption[] {
	const { data } = useData();
	const classId = cls?.id ?? "";
	const syllabus = useClassCurriculum(classId);
	return useMemo(() => {
		if (!cls) return NO_SESSIONS;
		const lessons = data.lessons.filter((l) => l.classId === classId);
		return assignableSessions({
			classId,
			resolved: resolveClassSessions({
				cls,
				lessons,
				syllabus,
				classSessions: (data.classSessions ?? []).filter(
					(cs) => cs.classId === classId,
				),
			}),
			hasLessons: lessons.length > 0,
			syllabus,
			holidayShifts: data.holidayShifts ?? [],
		});
	}, [
		cls,
		classId,
		syllabus,
		data.lessons,
		data.classSessions,
		data.holidayShifts,
	]);
}

/** Mốc đề tự mở nếu giao lúc này; null khi học viên thấy đề ngay. */
export function examOpensAt(
	sessions: readonly AssignSessionOption[],
	sessionDateISO: string,
	nowMs: number,
): string | null {
	const startMs = sessions.find(
		(s) => s.dateISO === sessionDateISO,
	)?.examStartMs;
	return startMs != null && startMs > nowMs
		? new Date(startMs).toISOString()
		: null;
}

/** Hạn phải sau lúc đề mở, nếu không học viên hết hạn trước khi thấy bài. */
export function isDueAfterOpening(
	dueAtMs: number,
	opensAt: string | null,
): boolean {
	return (
		opensAt === null ||
		!Number.isFinite(dueAtMs) ||
		dueAtMs > Date.parse(opensAt)
	);
}
