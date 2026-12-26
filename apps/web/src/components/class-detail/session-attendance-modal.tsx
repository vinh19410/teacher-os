import {
	EXCUSED_SHIFT_QUOTA,
	type KernelAbsenceShiftRow,
} from "@teacher-os/api/contracts";
import { useRef } from "react";
import { AttendanceStatusPicker } from "@/components/attendance/attendance-status-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
	type ClassSession,
	formatSessionDate,
	occurrenceSidStates,
	sessionAttendanceState,
	sessionStudents,
	summarizeClassAbsenceShifts,
} from "@/lib/class-sessions";
import type { KernelAction } from "@/lib/data-actions";
import type { KernelCommandResult } from "@/lib/repos/kernel";
import { formatDayMonth, todayISOVietnam } from "@/lib/week-grid";

/**
 * Roster attendance modal: supports 1-click legacy check-in as well as
 * 5-status attendance editing (`set-lesson-attendance`) on dated (`v2`) rows.
 */
export function SessionAttendanceModal({
	session,
	classId = "",
	absenceShifts = [],
	enrollments = [],
	studentById,
	run,
	isPending,
	busy,
	readOnly = false,
	onClose,
}: {
	session: ClassSession | null;
	classId?: string;
	absenceShifts?: readonly KernelAbsenceShiftRow[];
	enrollments?: readonly { id: string; classId: string; studentId: string }[];
	studentById: (id: string) => { name: string } | undefined;
	run: (
		key: string,
		action: KernelAction,
		successText: string,
	) => Promise<KernelCommandResult>;
	isPending: (key: string) => boolean;
	busy: boolean;
	readOnly?: boolean;
	onClose: () => void;
}) {
	const closeRef = useRef<HTMLButtonElement>(null);

	const todayISO = todayISOVietnam();
	const attendance =
		session === null ? null : sessionAttendanceState(session, todayISO);
	const bySid = new Map((attendance?.sids ?? []).map((s) => [s.sid, s]));
	const sidStateBySid = new Map(
		(session ? occurrenceSidStates(session, todayISO) : []).map((s) => [
			s.sid,
			s,
		]),
	);
	const shiftSummary = summarizeClassAbsenceShifts({
		classId,
		absenceShifts,
		enrollments,
	});
	// Aggregate states carry no per-sid entries — every attending sid renders
	// with the aggregate badge ("future" would only appear if a future roster
	// view ever opens this modal; keep it honest with "Sắp tới").
	const fallbackDisplay =
		attendance?.kind === "cancelled"
			? "cancelled"
			: attendance?.kind === "future"
				? "upcoming"
				: attendance?.kind === "completed"
					? "completed"
					: readOnly
						? "unmarked"
						: "completed";
	const roster = session === null ? [] : sessionStudents(session);

	return (
		<Modal
			open={session !== null}
			onClose={onClose}
			title={
				session
					? `${readOnly ? "Xem điểm danh" : "Điểm danh"} — ${formatSessionDate(session.dateISO)}`
					: readOnly
						? "Xem điểm danh"
						: "Điểm danh"
			}
			footer={
				<Button
					type="button"
					variant="secondary"
					size="sm"
					ref={closeRef}
					onClick={onClose}
				>
					Đóng
				</Button>
			}
		>
			{roster.map((sid) => {
				const entry = bySid.get(sid);
				const sidState = sidStateBySid.get(sid);
				const display = entry?.display ?? fallbackDisplay;
				const enrollmentLessonId = entry?.enrollmentLessonId ?? null;
				const lessonId = sidState?.lessonId ?? enrollmentLessonId;
				const showRichPicker =
					!readOnly &&
					session?.mode === "v2" &&
					Boolean(sidState?.canEditAttendance) &&
					lessonId !== null;
				const pickerValue =
					sidState?.attendance ??
					(sidState?.status === "completed" ? "present" : null);
				const usedCount =
					enrollments.length > 0
						? (shiftSummary.usedBySid.get(sid) ?? 0)
						: undefined;
				const shiftedToDate = lessonId
					? shiftSummary.makeupDateBySourceId.get(lessonId)
					: undefined;
				const makeupFromDate = lessonId
					? shiftSummary.makeupFromDateByMakeupId.get(lessonId)
					: undefined;
				const rowPendingKey = lessonId ? `att-${lessonId}` : "";

				return (
					<div
						key={sid}
						className="flex flex-col gap-2 border-border border-b py-3 last:border-b-0"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex min-w-0 flex-wrap items-center gap-2">
								<span className="font-medium text-sm">
									{studentById(sid)?.name ?? "Học viên"}
								</span>
								{shiftedToDate && (
									<Badge variant="outline" className="text-[11px] tabular-nums">
										Đã dời sang {formatDayMonth(shiftedToDate)}
									</Badge>
								)}
								{makeupFromDate && (
									<Badge variant="outline" className="text-[11px] tabular-nums">
										Buổi bù từ {formatDayMonth(makeupFromDate)}
									</Badge>
								)}
							</div>
							{!showRichPicker &&
								(!readOnly && display === "check-in" && enrollmentLessonId ? (
									<Button
										type="button"
										size="sm"
										disabled={busy || isPending(enrollmentLessonId)}
										onClick={(e) => {
											e.stopPropagation();
											closeRef.current?.focus();
											void run(
												enrollmentLessonId,
												{ type: "check-in", lessonId: enrollmentLessonId },
												"Đã điểm danh.",
											);
										}}
										onKeyDown={(e) => {
											if (e.key === " " || e.key === "Enter")
												e.stopPropagation();
										}}
									>
										{isPending(enrollmentLessonId) ? "Đang lưu…" : "Điểm danh"}
									</Button>
								) : sidState?.attendance === "present" ? (
									<Badge variant="success" dot>
										Có mặt
									</Badge>
								) : sidState?.attendance === "late" ? (
									<Badge variant="warn" dot>
										Đi muộn
									</Badge>
								) : sidState?.attendance === "excused_shift" ? (
									<Badge variant="outline">Vắng dời buổi</Badge>
								) : sidState?.attendance === "unexcused" ? (
									<Badge variant="danger">Vắng không bù</Badge>
								) : sidState?.attendance === "excused" ? (
									<Badge variant="secondary">Bảo lưu buổi</Badge>
								) : display === "completed" ? (
									<Badge variant="success" dot>
										Đã học
									</Badge>
								) : display === "cancelled" ? (
									<Badge variant="danger">Đã hủy</Badge>
								) : display === "absent" ? (
									<Badge variant="secondary">Vắng mặt</Badge>
								) : readOnly && attendance?.kind !== "future" ? (
									<Badge variant="muted">Chưa điểm danh</Badge>
								) : (
									<Badge variant="accent">Sắp tới</Badge>
								))}
						</div>
						{showRichPicker && lessonId && (
							<AttendanceStatusPicker
								value={pickerValue}
								excusedShiftUsed={usedCount}
								excusedShiftLimit={EXCUSED_SHIFT_QUOTA}
								disabled={busy || isPending(rowPendingKey)}
								ariaLabel={`Trạng thái điểm danh của ${studentById(sid)?.name ?? "Học viên"}`}
								onChange={(next) => {
									if (next === pickerValue) return;
									void run(
										rowPendingKey,
										{
											type: "set-lesson-attendance",
											lessonId,
											attendance: next,
											note: sidState?.attendanceNote ?? "",
										},
										next === "excused_shift"
											? "Đã ghi nhận vắng dời buổi."
											: "Đã cập nhật điểm danh.",
									);
								}}
							/>
						)}
					</div>
				);
			})}
		</Modal>
	);
}
