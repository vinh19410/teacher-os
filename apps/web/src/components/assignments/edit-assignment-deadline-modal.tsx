import { QueryClientContext } from "@tanstack/react-query";
import { CLASS_ASSIGNMENT_ERROR_CODES } from "@teacher-os/api/contracts";
import { parseSchedule } from "@teacher-os/api/format-schedule";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import {
	formatVietnamTimeHHMM,
	formatViWeekdayDate,
	parseTimeHHMM,
	vietnamDateKeyOf,
	vietnamDateTimeMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { AlertTriangle, Check } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	fmtDueDisplay,
	rollupStatus,
} from "@/components/assignments/assignment-status";
import { DuePresetChips } from "@/components/assignments/due-preset-chips";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Button } from "@/components/ui/button";
import {
	DatePickerInput,
	TimeInput24h,
} from "@/components/ui/date-picker-input";
import { Modal } from "@/components/ui/modal";
import {
	type DuePresetId,
	dueChoiceForPreset,
	nextSessionDue,
} from "@/lib/assignment-due-presets";
import { isSubmissionTargetSubmitted } from "@/lib/class-card-stats";
import { formatSessionDate } from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { examLockText, fmtExamOpening, isExamLocked } from "@/lib/exam-lock";
import { isHttpError } from "@/lib/kernel-load-state";
import type { ClassAssignment } from "@/lib/mock-data";
import { notificationLogsAllQueryKey } from "@/lib/repos/notifications";
import {
	type AssignedWork,
	partsOfWork,
	wholeDelivery,
} from "@/lib/test-delivery";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";

function noopClose() {
	// Khóa đóng hộp thoại trong khi đang lưu hạn nộp.
}

function initialDeadlineOf(assignment: ClassAssignment | null): {
	hasValidDueAt: boolean;
	due: string;
	dueTime: string;
} {
	if (!assignment) {
		return { hasValidDueAt: false, due: "", dueTime: "23:59" };
	}
	const parsedDueAtMs = assignment.dueAt
		? Date.parse(assignment.dueAt)
		: Number.NaN;
	const hasValidDueAt = Number.isFinite(parsedDueAtMs);
	return {
		hasValidDueAt,
		due: hasValidDueAt
			? vietnamDateKeyOf(new Date(parsedDueAtMs))
			: assignment.due,
		dueTime: hasValidDueAt ? formatVietnamTimeHHMM(parsedDueAtMs) : "23:59",
	};
}

export interface EditAssignmentDeadlineModalProps {
	open: boolean;
	/** Một bài, hoặc một phần bất kỳ của bộ đề: cả bộ dùng chung một hạn nộp. */
	assignment: AssignedWork | null;
	className?: string;
	/** Raw JSON/legacy schedule string của lớp để bật chip "Cuối buổi" nếu có buổi tương lai. */
	classSchedule?: string;
	/** Danh sách studentId đang enrollment.status = 'active' trong lớp (khớp filter server). */
	activeStudentIds?: readonly string[];
	onClose: () => void;
	onUpdated?: (info: {
		assignmentId: string;
		due: string;
		dueAt?: string;
		changed: boolean;
		notifiedStudentCount: number;
	}) => void;
}

export function EditAssignmentDeadlineModal({
	open,
	assignment: target,
	className,
	classSchedule,
	activeStudentIds,
	onClose,
	onUpdated,
}: EditAssignmentDeadlineModalProps) {
	const { data, refresh } = useData();
	const assignment =
		target && wholeDelivery(data.classAssignments ?? [], target);
	const queryClient = useContext(QueryClientContext);
	const submit = useKernelFormSubmit();
	const resetSubmitRef = useRef(submit.reset);
	resetSubmitRef.current = submit.reset;
	const formId = useId();
	const notifyInputId = useId();

	const initial = initialDeadlineOf(assignment);
	const [due, setDue] = useState<string>(() => initial.due);
	const [dueTime, setDueTime] = useState<string>(() => initial.dueTime);
	const [duePreset, setDuePreset] = useState<DuePresetId | null>(null);
	const [dueDateInvalid, setDueDateInvalid] = useState(false);
	const [dueTimeInvalid, setDueTimeInvalid] = useState(false);
	const [dueTouched, setDueTouched] = useState(false);
	const [dueTimeTouched, setDueTimeTouched] = useState(false);
	const [notifyStudents, setNotifyStudents] = useState(true);
	const [validationNowMs, setValidationNowMs] = useState(() => Date.now());
	const [formResetKey, setFormResetKey] = useState(0);

	const assignmentId = target?.id ?? null;
	const assignmentRef = useRef(assignment);
	assignmentRef.current = assignment;
	const prevTargetRef = useRef<{ open: boolean; id: string | null }>({
		open: false,
		id: null,
	});

	useEffect(() => {
		const prev = prevTargetRef.current;
		if (open && (!prev.open || prev.id !== assignmentId)) {
			const nextInit = initialDeadlineOf(assignmentRef.current);
			setDue(nextInit.due);
			setDueTime(nextInit.dueTime);
			setDuePreset(null);
			setDueDateInvalid(false);
			setDueTimeInvalid(false);
			setDueTouched(false);
			setDueTimeTouched(false);
			setNotifyStudents(true);
			setValidationNowMs(Date.now());
			setFormResetKey((k) => k + 1);
			resetSubmitRef.current();
		}
		prevTargetRef.current = { open, id: assignmentId };
	}, [open, assignmentId]);

	const parsedSchedule = useMemo(
		() => (classSchedule ? parseSchedule(classSchedule) : null),
		[classSchedule],
	);

	if (!assignment) return null;

	const effectiveNowMs = Math.max(Date.now(), validationNowMs);
	const todayVN = vietnamTodayISO(new Date(effectiveNowMs));

	const sessionDueAvailable =
		nextSessionDue(
			parsedSchedule ? [parsedSchedule] : [],
			todayVN,
			effectiveNowMs,
		) !== null;

	const dueValidDate =
		!dueDateInvalid && Boolean(due && parseStartDateStrict(due) !== null);
	const dueTimeValid =
		!dueTimeInvalid && Boolean(dueTime && parseTimeHHMM(dueTime) !== null);
	const normalizedDueTime = parseTimeHHMM(dueTime) ?? dueTime;
	const dueAtMs =
		dueValidDate && dueTimeValid
			? vietnamDateTimeMs(due, normalizedDueTime)
			: Number.NaN;
	const dueDateNotPast = dueValidDate && due >= todayVN;
	const dueTimeNotPast =
		dueDateNotPast &&
		(due > todayVN ||
			normalizedDueTime === "23:59" ||
			(Number.isFinite(dueAtMs) && dueAtMs > effectiveNowMs));
	// Bài của buổi thi chưa mở: hạn phải còn sau lúc học viên thấy bài.
	const examLocked = isExamLocked(assignment);
	const opensAt = assignment.examLock?.opensAt ?? null;
	const dueAfterOpening =
		opensAt === null ||
		!Number.isFinite(dueAtMs) ||
		dueAtMs > Date.parse(opensAt);
	const dueOk =
		dueValidDate &&
		dueTimeValid &&
		dueDateNotPast &&
		dueTimeNotPast &&
		dueAfterOpening;
	const dueDateMissing = dueTouched && !due;
	const dueTimeMissing = dueTimeTouched && !dueTime;

	const dueErrorMsg =
		dueDateInvalid || dueDateMissing
			? "Ngày không hợp lệ — nhập theo định dạng dd/mm/yyyy (ví dụ 06/11/2026)."
			: dueTimeInvalid || dueTimeMissing
				? "Giờ không hợp lệ — nhập theo định dạng 24h HH:mm (ví dụ 23:59)."
				: dueValidDate && !dueDateNotPast
					? "Chọn hạn nộp từ hôm nay trở đi."
					: dueDateNotPast && dueTimeValid && !dueTimeNotPast
						? "Giờ hạn nộp hôm nay phải sau thời điểm hiện tại."
						: opensAt !== null && dueTimeNotPast && !dueAfterOpening
							? `Hạn nộp phải sau lúc bài tự mở (${fmtExamOpening(opensAt)}).`
							: null;

	const isUnchanged =
		initial.hasValidDueAt &&
		due === initial.due &&
		normalizedDueTime === initial.dueTime;

	const totalTargets = assignment.targets.length;
	const submittedCount = assignment.targets.filter((t) =>
		isSubmissionTargetSubmitted(t),
	).length;
	const inProgressCount = assignment.inProgressCount ?? 0;

	const activeSet = activeStudentIds ? new Set(activeStudentIds) : null;
	const activeUnsubmittedCount = assignment.targets.filter(
		(t) =>
			!isSubmissionTargetSubmitted(t) &&
			(activeSet === null || activeSet.has(t.studentId)),
	).length;

	const newlyLateCount =
		dueOk && Number.isFinite(dueAtMs)
			? new Set(
					partsOfWork(assignment)
						.flatMap((part) => part.targets)
						.filter((t) => {
							if (t.submittedAt === null) return false;
							const submittedMs = Date.parse(t.submittedAt);
							return Number.isFinite(submittedMs) && submittedMs > dueAtMs;
						})
						.map((t) => t.studentId),
				).size
			: 0;

	const currentRollup = rollupStatus(assignment, todayVN, effectiveNowMs);
	const isCurrentlyOverdue = currentRollup.label === "Quá hạn";

	const failureCode = submit.failureError?.code;
	const failureStatus = submit.failureError?.status;
	const terminalBlocked =
		failureStatus === 403 ||
		failureStatus === 404 ||
		failureCode === CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND;

	const errorMessage =
		failureStatus === 403
			? "Bạn không có quyền điều chỉnh hạn nộp bài tập này."
			: failureStatus === 404 && !failureCode
				? "Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại."
				: submit.error;

	const inputDisabled =
		submit.saving || submit.submitBlocked || terminalBlocked;
	const saveDisabled = inputDisabled || !dueOk || isUnchanged;

	function handleRequestClose() {
		if (submit.saving) return;
		submit.reset();
		onClose();
	}

	function handleDueChange(nextIso: string) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setDueTouched(true);
		setDuePreset(null);
		setValidationNowMs(Date.now());
		setDue(nextIso);
	}

	function handleDueTimeChange(nextTime: string) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setDueTimeTouched(true);
		setDuePreset(null);
		setValidationNowMs(Date.now());
		setDueTime(nextTime);
	}

	function applyDuePreset(preset: DuePresetId) {
		if (inputDisabled) return;
		const freshNowMs = Date.now();
		const freshTodayVN = vietnamTodayISO(new Date(freshNowMs));
		const choice =
			preset === "session"
				? nextSessionDue(
						parsedSchedule ? [parsedSchedule] : [],
						freshTodayVN,
						freshNowMs,
					)
				: dueChoiceForPreset(preset, freshTodayVN);
		if (!choice) return;
		if (!submit.submitBlocked && submit.error) submit.reset();
		setValidationNowMs(freshNowMs);
		setDuePreset(preset);
		setDue(choice.date);
		setDueTime(choice.time);
		setDueDateInvalid(false);
		setDueTimeInvalid(false);
		setDueTouched(true);
		setDueTimeTouched(true);
		setFormResetKey((k) => k + 1);
	}

	async function handleSubmit() {
		if (!assignment) return;
		const clickNowMs = Date.now();
		setValidationNowMs(clickNowMs);
		const clickTodayVN = vietnamTodayISO(new Date(clickNowMs));
		const clickDateOk = dueValidDate && due >= clickTodayVN;
		const clickTimeOk =
			clickDateOk &&
			dueTimeValid &&
			(due > clickTodayVN ||
				normalizedDueTime === "23:59" ||
				(Number.isFinite(dueAtMs) && dueAtMs > clickNowMs));
		if (inputDisabled || !clickTimeOk || !dueAfterOpening || isUnchanged) {
			return;
		}

		const res = await submit.run({
			type: "update-class-assignment-deadline",
			classId: assignment.classId,
			assignmentId: assignment.id,
			due,
			dueTime: normalizedDueTime,
			notifyStudents:
				activeUnsubmittedCount > 0 && !examLocked ? notifyStudents : false,
		});
		if (!res) return;

		if (res.kind === "refreshed") {
			if (res.changed !== false) {
				void queryClient?.invalidateQueries({
					queryKey: ["kernel", "grading"],
				});
			}
			const notifiedCount = res.notifiedStudentCount ?? 0;
			if (notifiedCount > 0) {
				void queryClient?.invalidateQueries({
					queryKey: notificationLogsAllQueryKey,
				});
			}
			const updatedDue = res.due ?? due;
			const updatedDueAt =
				res.dueAt ??
				(Number.isFinite(dueAtMs) ? new Date(dueAtMs).toISOString() : null);
			const dueDisplay = fmtDueDisplay(updatedDue, updatedDueAt);
			toast.success(
				notifiedCount > 0
					? `Đã cập nhật hạn nộp thành ${dueDisplay} và gửi thông báo cho ${notifiedCount} học viên chưa nộp.`
					: `Đã cập nhật hạn nộp thành ${dueDisplay}.`,
			);
			submit.reset();
			onUpdated?.({
				assignmentId: assignment.id,
				due: updatedDue,
				dueAt: res.dueAt,
				changed: res.changed ?? true,
				notifiedStudentCount: notifiedCount,
			});
			onClose();
			return;
		}

		if (
			res.kind === "definite-failure" &&
			res.status === 404 &&
			!res.code &&
			!(isHttpError(res.error) && res.error.code)
		) {
			void refresh();
		}
	}

	async function handleReconcile() {
		if (!assignment) return;
		const ok = await submit.reconcile();
		if (ok) {
			void queryClient?.invalidateQueries({ queryKey: ["kernel", "grading"] });
			void queryClient?.invalidateQueries({
				queryKey: notificationLogsAllQueryKey,
			});
			toast.success("Đã đồng bộ danh sách bài đã giao.");
			submit.reset();
			onClose();
		}
	}

	const timeDescribedBy =
		dueErrorMsg || dueOk
			? "edit-deadline-due-timezone edit-deadline-due-feedback"
			: "edit-deadline-due-timezone";

	return (
		<Modal
			open={open}
			size="md"
			scrollableBody
			onClose={submit.saving ? noopClose : handleRequestClose}
			title={assignment.test ? "Đổi hạn nộp bộ đề" : "Đổi hạn nộp bài tập"}
			description={
				assignment.test
					? `Hạn mới áp dụng cho cả ${assignment.test.parts.length} phần của bộ đề, không ảnh hưởng đến bài làm hay điểm đã chấm của học viên.`
					: "Thay đổi ngày giờ hạn nộp mà không ảnh hưởng đến bài làm hay điểm đã chấm của học viên."
			}
			footer={
				<div className="flex w-full items-center justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						data-testid="edit-deadline-cancel-btn"
						onClick={handleRequestClose}
						disabled={submit.saving}
					>
						{terminalBlocked ? "Đóng" : "Hủy"}
					</Button>
					{!terminalBlocked && (
						<Button
							type="submit"
							form={formId}
							data-testid="edit-deadline-submit-btn"
							disabled={saveDisabled}
						>
							{submit.saving ? "Đang lưu…" : "Lưu hạn nộp"}
						</Button>
					)}
				</div>
			}
		>
			<form
				id={formId}
				onSubmit={(e) => {
					e.preventDefault();
					void handleSubmit();
				}}
				noValidate
			>
				{/* 1. Khối tóm tắt bài tập */}
				<div
					data-testid="edit-deadline-summary"
					className="space-y-1.5 rounded-md border border-border bg-muted/40 p-3 text-sm"
				>
					<div className="flex flex-wrap items-start justify-between gap-2">
						<p className="min-w-0 flex-1 break-words font-medium text-foreground">
							{assignment.title}
						</p>
						{isCurrentlyOverdue && (
							<span
								data-testid="edit-deadline-overdue-badge"
								className="inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-destructive/40 bg-destructive-soft px-2 py-0.5 font-medium text-foreground text-xs"
							>
								<span
									aria-hidden="true"
									className="size-1.5 rounded-full bg-destructive"
								/>
								Quá hạn
							</span>
						)}
					</div>
					<p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs tabular-nums">
						{className && (
							<>
								<span>{`Lớp ${className}`}</span>
								<span aria-hidden="true">·</span>
							</>
						)}
						{assignment.sessionDate && (
							<>
								<span>{`Buổi ${formatSessionDate(assignment.sessionDate)}`}</span>
								<span aria-hidden="true">·</span>
							</>
						)}
						<span>{`Hạn hiện tại: ${fmtDueDisplay(assignment.due, assignment.dueAt)}`}</span>
						<span aria-hidden="true">·</span>
						<span>{`${submittedCount}/${totalTargets} đã nộp`}</span>
						{inProgressCount > 0 && (
							<>
								<span aria-hidden="true">·</span>
								<span data-testid="edit-deadline-in-progress-count">
									{`${inProgressCount} đang làm dở`}
								</span>
							</>
						)}
					</p>
				</div>

				{/* 2. Chọn nhanh & nhập ngày/giờ VN */}
				<div className="flex flex-col gap-2">
					<DuePresetChips
						active={duePreset}
						sessionAvailable={sessionDueAvailable}
						disabled={inputDisabled}
						onSelect={applyDuePreset}
					/>
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
						<div className="flex flex-col gap-1.5">
							<label
								htmlFor="edit-deadline-date-input"
								className="font-medium text-foreground text-xs"
							>
								Ngày hạn nộp mới{" "}
								<span aria-hidden="true" className="text-destructive">
									*
								</span>
							</label>
							<DatePickerInput
								key={`due-date-${formResetKey}`}
								id="edit-deadline-date-input"
								data-testid="edit-deadline-date-input"
								placeholder="dd/mm/yyyy"
								required
								minDateISO={todayVN}
								todayISO={todayVN}
								value={due}
								disabled={inputDisabled}
								onChange={handleDueChange}
								onInvalidChange={setDueDateInvalid}
								aria-invalid={
									dueDateInvalid ||
									dueDateMissing ||
									(dueValidDate && !dueDateNotPast)
								}
								aria-describedby={
									dueErrorMsg || dueOk
										? "edit-deadline-due-feedback"
										: undefined
								}
							/>
						</div>
						<div className="flex flex-col gap-1.5">
							<label
								htmlFor="edit-deadline-time-input"
								className="font-medium text-foreground text-xs"
							>
								Giờ hạn nộp mới{" "}
								<span aria-hidden="true" className="text-destructive">
									*
								</span>
							</label>
							<TimeInput24h
								key={`due-time-${formResetKey}`}
								id="edit-deadline-time-input"
								data-testid="edit-deadline-time-input"
								placeholder="HH:mm"
								required
								value={dueTime}
								minTimeHHMM={
									due === todayVN
										? formatVietnamTimeHHMM(effectiveNowMs)
										: undefined
								}
								disabled={inputDisabled}
								onChange={handleDueTimeChange}
								onInvalidChange={setDueTimeInvalid}
								aria-invalid={
									dueTimeInvalid ||
									dueTimeMissing ||
									(dueDateNotPast && dueTimeValid && !dueTimeNotPast) ||
									!dueAfterOpening
								}
								aria-describedby={timeDescribedBy}
							/>
							<span
								id="edit-deadline-due-timezone"
								className="text-muted-foreground text-xs"
							>
								Giờ Việt Nam (UTC+7)
							</span>
						</div>
					</div>
					{dueErrorMsg ? (
						<p
							id="edit-deadline-due-feedback"
							data-testid="edit-deadline-due-error"
							role="alert"
							className="font-medium text-destructive text-xs"
						>
							{dueErrorMsg}
						</p>
					) : dueOk ? (
						<p
							id="edit-deadline-due-feedback"
							data-testid="edit-deadline-due-preview"
							className="text-muted-foreground text-xs"
						>
							Đã hiểu:{" "}
							<strong className="font-medium text-foreground">
								{formatViWeekdayDate(due)} lúc {normalizedDueTime}
							</strong>{" "}
							(giờ Việt Nam)
						</p>
					) : null}
				</div>

				{/* 3. Hộp cảnh báo non-blocking khi rút ngắn hạn trước bài đã nộp */}
				{newlyLateCount >= 1 && (
					<div
						role="note"
						data-testid="edit-deadline-shorten-warning"
						className="flex items-start gap-2.5 rounded-md border border-warn/60 bg-warn-soft px-3 py-2.5 text-foreground text-xs leading-relaxed"
					>
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-warn"
						/>
						<p>
							{`Có ${newlyLateCount} học viên đã nộp bài sau mốc hạn mới. Sau khi lưu, trạng thái của các học viên này sẽ hiển thị là “Đã nộp · trễ hạn”; bài làm và điểm chấm vẫn giữ nguyên.`}
						</p>
					</div>
				)}

				{/* 4. Tuỳ chọn thông báo học viên */}
				{examLocked ? (
					<p
						data-testid="edit-deadline-locked-note"
						className="text-muted-foreground text-xs leading-relaxed"
					>
						{`Học viên chưa thấy bài này (${examLockText(assignment)}) nên không gửi thông báo đổi hạn.`}
					</p>
				) : activeUnsubmittedCount > 0 ? (
					<label
						htmlFor={notifyInputId}
						className={cn(
							"flex min-h-11 items-start gap-2.5 rounded-md border border-border px-3 py-2.5 text-sm transition-colors",
							inputDisabled
								? "cursor-not-allowed opacity-60"
								: "cursor-pointer hover:bg-muted/30",
						)}
					>
						<span className="relative mt-0.5 inline-flex size-4 shrink-0 items-center justify-center">
							<input
								id={notifyInputId}
								type="checkbox"
								data-testid="edit-deadline-notify-checkbox"
								checked={notifyStudents}
								disabled={inputDisabled}
								aria-describedby="edit-deadline-notify-help"
								onChange={(e) => setNotifyStudents(e.target.checked)}
								className={cn(
									"size-4 shrink-0 appearance-none rounded-[4px] border outline-none transition-colors focus-visible:shadow-[var(--focus-ring)] forced-colors:appearance-auto",
									inputDisabled ? "cursor-not-allowed" : "cursor-pointer",
									notifyStudents
										? "border-primary bg-primary"
										: "border-input bg-background dark:bg-input-surface",
								)}
							/>
							{notifyStudents && (
								<Check
									aria-hidden="true"
									className="pointer-events-none absolute size-3 text-primary-foreground forced-colors:hidden"
								/>
							)}
						</span>
						<span className="min-w-0 flex-1 space-y-0.5">
							<span className="block font-medium text-foreground text-xs leading-snug">
								{`Thông báo hạn nộp mới cho ${activeUnsubmittedCount} học viên chưa nộp`}
							</span>
							<span
								id="edit-deadline-notify-help"
								className="block text-muted-foreground text-xs leading-relaxed"
							>
								Gửi thông báo trong ứng dụng và email (nếu có). Học viên đã nộp
								sẽ không nhận thông báo.
							</span>
						</span>
					</label>
				) : (
					<p
						data-testid="edit-deadline-notify-empty"
						className="rounded-md border border-border bg-muted/30 px-3 py-2 text-muted-foreground text-xs leading-relaxed"
					>
						{totalTargets > 0 && submittedCount === totalTargets
							? "Tất cả học viên đã nộp bài — sẽ không gửi thông báo."
							: "Không còn học viên đang học nào chưa nộp — sẽ không gửi thông báo."}
					</p>
				)}

				{/* 5. Lỗi API / KernelSubmitNotice */}
				{errorMessage && (
					<p
						role="alert"
						data-testid="edit-deadline-api-error"
						className="font-medium text-destructive text-sm"
					>
						{errorMessage}
					</p>
				)}
				{submit.notice && (
					<KernelSubmitNotice
						notice={submit.notice}
						onReconcile={() => void handleReconcile()}
						disabled={submit.saving}
					/>
				)}
			</form>
		</Modal>
	);
}
