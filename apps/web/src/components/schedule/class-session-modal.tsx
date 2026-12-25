import { EXCUSED_SHIFT_QUOTA } from "@teacher-os/api/contracts";
import { canManageZoomMeetings } from "@teacher-os/auth/role";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AttendanceStatusPicker } from "@/components/attendance/attendance-status-picker";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import {
	LessonEditForm,
	type LessonEditValues,
} from "@/components/schedule/lesson-edit-form";
import { SessionZoomPanel } from "@/components/schedule/session-zoom-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
	findClassOccurrence,
	formatSessionDate,
	occurrenceSidStates,
	summarizeClassAbsenceShifts,
} from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import { lessonDayLabel } from "@/lib/format-schedule";
import type { Lesson } from "@/lib/mock-data";
import {
	fallbackSidStates,
	findSessionRows,
	type SessionRef,
} from "@/lib/schedule-week";
import { useDirectKernelAction } from "@/lib/use-direct-kernel-action";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import { formatDayMonth, todayISOVietnam } from "@/lib/week-grid";

export interface ClassSessionModalRef extends SessionRef {
	columnDateISO?: string;
}

export function ClassSessionModal({
	sessionRef,
	onClose,
}: {
	sessionRef: ClassSessionModalRef | null;
	onClose: () => void;
}) {
	const { data, studentById, classById, refresh, sessionMeetingByClassDate } =
		useData();
	const { run, isPending, busy } = useDirectKernelAction();
	const {
		saving,
		error,
		notice,
		submitBlocked,
		run: runEdit,
		reconcile,
		reset: resetEditState,
	} = useKernelFormSubmit();

	const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
	const [attendancePickerSid, setAttendancePickerSid] = useState<string | null>(
		null,
	);

	const rows = sessionRef ? findSessionRows(data.lessons, sessionRef) : [];
	const cls = sessionRef ? classById(sessionRef.classId) : undefined;
	const isPaused = cls?.status === "paused";
	const open = sessionRef !== null && rows.length > 0;

	// Reset edit form state when opening a new session modal
	useEffect(() => {
		if (!open) return;
		setEditingLessonId(null);
		setAttendancePickerSid(null);
		resetEditState();
	}, [open, resetEditState]);

	if (!open || rows.length === 0) return null;

	const firstRow = rows[0];
	const effectiveDateISO =
		sessionRef?.dateISO ?? sessionRef?.columnDateISO ?? null;
	const dateDisplay = effectiveDateISO
		? formatSessionDate(effectiveDateISO)
		: lessonDayLabel(sessionRef.day);

	const title = cls?.name
		? `${cls.name} — ${dateDisplay}`
		: `Buổi học — ${dateDisplay}`;

	const submitEdit = async (lesson: Lesson, values: LessonEditValues) => {
		const result = await runEdit({
			type: "lesson-edit",
			lessonId: lesson.id,
			payload: values,
		});
		if (result?.kind === "refreshed") {
			toast.success("Đã sửa buổi học.");
			setEditingLessonId(null);
		}
	};

	const cancelEdit = async () => {
		if (saving || (submitBlocked && !(await reconcile()))) return;
		resetEditState();
		setEditingLessonId(null);
	};

	const restoreDialogFocus = () => {
		requestAnimationFrame(() => {
			const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
			if (!dialog || dialog.contains(document.activeElement)) return;
			dialog.querySelector<HTMLElement>('[aria-label="Đóng"]')?.focus();
		});
	};

	const runRowAction = async (
		lessonId: string,
		action: { type: "check-in" | "cancel-lesson"; lessonId: string },
		successText: string,
	) => {
		await run(lessonId, action, successText);
		restoreDialogFocus();
	};

	const editingLesson = editingLessonId
		? rows.find((r) => r.id === editingLessonId)
		: null;

	// Each student's state at THIS occurrence. Legacy undated entries bundle a
	// whole course, so reading `rows` directly would show an arbitrary week's
	// row (and write to it); the occurrence model picks the right row instead.
	const todayISO = todayISOVietnam();
	const lookup = cls
		? findClassOccurrence(cls, data.lessons, {
				dateISO: sessionRef.dateISO,
				columnDateISO: sessionRef.columnDateISO,
				time: sessionRef.time,
			})
		: null;
	const sidStates =
		lookup?.kind === "found"
			? occurrenceSidStates(lookup.session, todayISO)
			: fallbackSidStates(rows, todayISO);
	const shiftSummary = summarizeClassAbsenceShifts({
		classId: sessionRef.classId,
		absenceShifts: data.absenceShifts ?? [],
		enrollments: data.enrollments ?? [],
	});

	return (
		<Modal
			open={open}
			onClose={saving ? () => undefined : onClose}
			title={title}
		>
			<div className="flex flex-col gap-4">
				{/* Session Metadata */}
				<div className="flex flex-col gap-3 border-border border-b border-solid pb-4">
					<div className="flex flex-col gap-1">
						<span className="font-medium text-muted-foreground text-xs">
							Thời gian
						</span>
						<div className="text-muted-foreground text-xs">
							{dateDisplay} · {firstRow.time} ({firstRow.dur} phút)
						</div>
					</div>

					{firstRow.topic && (
						<div className="flex flex-col gap-1">
							<span className="font-medium text-muted-foreground text-xs">
								Chủ đề
							</span>
							<div className="text-sm">{firstRow.topic}</div>
						</div>
					)}

					<SessionZoomPanel
						classId={sessionRef.classId}
						dateISO={firstRow.date ?? sessionRef.dateISO ?? null}
						zoom={rows.find((r) => r.zoom)?.zoom ?? firstRow.zoom}
						status={
							rows.every(
								(r) => r.status === "cancelled" || r.status === "holiday",
							)
								? firstRow.status
								: "upcoming"
						}
						meeting={
							(firstRow.date ?? sessionRef.dateISO)
								? sessionMeetingByClassDate?.(
										sessionRef.classId,
										(firstRow.date ?? sessionRef.dateISO) as string,
									)
								: undefined
						}
						canResetZoom={canManageZoomMeetings(data?.viewer?.role)}
						onRefreshed={() => refresh?.() ?? Promise.resolve(true)}
					/>
				</div>

				{/* Dated edits apply to the whole occurrence; legacy edits target one row. */}
				{editingLesson && editingLesson.status === "upcoming" ? (
					<div className="flex flex-col gap-2">
						<div className="font-medium text-muted-foreground text-xs">
							{editingLesson.date ? (
								"Sửa buổi học cho cả lớp (tất cả học viên)"
							) : (
								<>
									Sửa buổi cho:{" "}
									{studentById(editingLesson.sid)?.name ?? "Học viên"}
								</>
							)}
						</div>
						{notice && (
							<KernelSubmitNotice
								notice={notice}
								onReconcile={() => void reconcile()}
								disabled={saving}
							/>
						)}
						{error && (
							<div role="alert" className="mb-2 text-danger text-xs">
								{error}
							</div>
						)}
						<LessonEditForm
							key={editingLesson.id}
							lesson={editingLesson}
							saving={saving}
							submitBlocked={submitBlocked}
							onSubmit={(values) => void submitEdit(editingLesson, values)}
							onCancel={() => void cancelEdit()}
						/>
					</div>
				) : (
					/* Student Rows List */
					<div className="flex flex-col gap-3">
						<div className="font-medium text-muted-foreground text-xs">
							Danh sách học viên ({sidStates.length})
						</div>
						<div className="flex flex-col divide-y divide-line-soft">
							{sidStates.map((state) => {
								const student = studentById(state.sid);
								const studentName = student?.name ?? `Học viên #${state.sid}`;
								const targetId = state.targetLessonId;
								const isRowPending = targetId !== null && isPending(targetId);
								const datedRow =
									sessionRef.dateISO !== null
										? rows.find((r) => r.sid === state.sid)
										: undefined;
								const attendance =
									datedRow?.attendance ??
									("attendance" in state ? state.attendance : null);
								const lessonId =
									("lessonId" in state ? state.lessonId : null) ??
									datedRow?.id ??
									targetId;
								const canEditRich =
									!isPaused &&
									"canEditAttendance" in state &&
									Boolean(state.canEditAttendance) &&
									lessonId !== null;
								const shiftedToDate = lessonId
									? shiftSummary.makeupDateBySourceId.get(lessonId)
									: undefined;
								const makeupFromDate = lessonId
									? shiftSummary.makeupFromDateByMakeupId.get(lessonId)
									: undefined;
								const usedCount =
									(data.enrollments?.length ?? 0) > 0
										? (shiftSummary.usedBySid.get(state.sid) ?? 0)
										: undefined;
								const attPendingKey = lessonId ? `att-${lessonId}` : "";
								const isAttPending =
									attPendingKey !== "" && isPending(attPendingKey);
								const pickerOpen =
									canEditRich && attendancePickerSid === state.sid;
								const pickerValue =
									attendance ??
									(state.status === "completed" ? "present" : null);

								return (
									// biome-ignore lint/a11y/useSemanticElements: role="group" with aria-label is used to scope per-student action controls in UI and e2e
									<div
										key={state.sid}
										role="group"
										aria-label={studentName}
										className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
									>
										<div className="flex flex-wrap items-center justify-between gap-3">
											<div className="flex min-w-0 items-center gap-3">
												<div className="flex flex-col">
													<span className="font-medium text-foreground text-sm">
														{studentName}
													</span>
													{student?.phone && (
														<span className="text-[11px] text-muted-foreground tabular-nums">
															{student.phone}
														</span>
													)}
													{shiftedToDate && (
														<span className="mt-0.5 text-[11px] text-primary tabular-nums">
															Đã dời sang {formatDayMonth(shiftedToDate)}
														</span>
													)}
													{makeupFromDate && (
														<span className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
															Buổi bù từ {formatDayMonth(makeupFromDate)}
														</span>
													)}
												</div>
											</div>

											<div className="flex flex-wrap items-center gap-2">
												{attendance === "present" ? (
													<Badge variant="success" dot>
														Có mặt
													</Badge>
												) : attendance === "late" ? (
													<Badge variant="warn" dot>
														Đi muộn
													</Badge>
												) : attendance === "excused_shift" ? (
													<Badge variant="outline">Vắng dời buổi</Badge>
												) : attendance === "unexcused" ? (
													<Badge variant="danger">Vắng không bù</Badge>
												) : attendance === "excused" ? (
													<Badge variant="secondary">Bảo lưu buổi</Badge>
												) : state.status === "completed" ? (
													<Badge variant="success" dot>
														Hoàn thành
													</Badge>
												) : state.status === "cancelled" ? (
													<Badge variant="danger">Đã hủy</Badge>
												) : state.status === "absent" ? (
													<Badge variant="danger">Vắng mặt</Badge>
												) : state.status === "holiday" ? (
													<Badge variant="warn">Nghỉ lễ — Đã dời lịch</Badge>
												) : (
													<Badge variant="accent">Sắp tới</Badge>
												)}
												{targetId !== null && state.canCancelEdit && (
													<div className="ml-1 flex items-center gap-1.5">
														<Button
															variant="secondary"
															size="sm"
															disabled={
																busy || isRowPending || isAttPending || saving
															}
															onClick={() => {
																resetEditState();
																setEditingLessonId(targetId);
															}}
														>
															{rows.find((r) => r.id === targetId)?.date
																? "Sửa buổi học"
																: "Sửa"}
														</Button>
														<Button
															variant="secondary"
															size="sm"
															disabled={
																busy || isRowPending || isAttPending || saving
															}
															onClick={() =>
																void runRowAction(
																	targetId,
																	{ type: "cancel-lesson", lessonId: targetId },
																	"Đã hủy buổi học.",
																)
															}
														>
															Hủy
														</Button>
														{state.canCheckIn && !isPaused && (
															<Button
																size="sm"
																disabled={
																	busy || isRowPending || isAttPending || saving
																}
																onClick={() =>
																	void runRowAction(
																		targetId,
																		{ type: "check-in", lessonId: targetId },
																		"Đã điểm danh.",
																	)
																}
															>
																Điểm danh
															</Button>
														)}
													</div>
												)}
												{canEditRich && (
													<Button
														type="button"
														variant="outline"
														size="sm"
														aria-expanded={pickerOpen}
														disabled={
															busy || isRowPending || isAttPending || saving
														}
														onClick={() =>
															setAttendancePickerSid((prev) =>
																prev === state.sid ? null : state.sid,
															)
														}
													>
														{pickerOpen
															? "Đóng chọn"
															: attendance === null &&
																	state.status === "upcoming"
																? "Vắng / Khác"
																: "Sửa điểm danh"}
													</Button>
												)}
											</div>
										</div>
										{pickerOpen && lessonId && (
											<div className="pt-1">
												<AttendanceStatusPicker
													value={pickerValue}
													excusedShiftUsed={usedCount}
													excusedShiftLimit={EXCUSED_SHIFT_QUOTA}
													disabled={busy || isAttPending || saving}
													ariaLabel={`Trạng thái điểm danh của ${studentName}`}
													onChange={async (next) => {
														if (next === pickerValue) {
															setAttendancePickerSid(null);
															return;
														}
														const result = await run(
															attPendingKey,
															{
																type: "set-lesson-attendance",
																lessonId,
																attendance: next,
																note:
																	"attendanceNote" in state
																		? state.attendanceNote
																		: (datedRow?.attendanceNote ?? ""),
															},
															next === "excused_shift"
																? "Đã ghi nhận vắng dời buổi."
																: "Đã cập nhật điểm danh.",
														);
														if (result.kind === "refreshed") {
															setAttendancePickerSid(null);
														}
														restoreDialogFocus();
													}}
												/>
											</div>
										)}
									</div>
								);
							})}
						</div>
					</div>
				)}

				{/* Modal Footer */}
				<div className="flex justify-end border-border border-t border-solid pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={onClose}
						disabled={saving}
					>
						Đóng
					</Button>
				</div>
			</div>
		</Modal>
	);
}
