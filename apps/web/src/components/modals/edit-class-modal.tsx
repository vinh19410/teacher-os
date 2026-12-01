import type {
	ScheduleLockReason,
	StartDateLockReason,
} from "@teacher-os/api/class-start-date";
import {
	type ClassType,
	classTypeUsesBand,
	normalizeClassLevel,
	TIME_REGEX,
} from "@teacher-os/api/contracts";
import { parseSchedule } from "@teacher-os/api/format-schedule";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChipMulti } from "@/components/ui/chip-multi";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
	DatePickerInput,
	TimeInput24h,
} from "@/components/ui/date-picker-input";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import type { KernelAction } from "@/lib/data-actions";
import { parseVndAmount } from "@/lib/format-currency";
import { addMinutes } from "@/lib/format-schedule";
import type { ClassGroup } from "@/lib/mock-data";
import { useClassCurriculum } from "@/lib/repos/use-syllabus";
import { findScheduleConflicts } from "@/lib/schedule-conflicts";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import {
	CLASS_TYPE_OPTIONS,
	DAY_OPTIONS,
	isValidIsoCalendarDate,
	LEVEL_OPTIONS,
	MODE_OPTIONS,
	normalizeScheduleInput,
	parseValidSessionsTotal,
	SESSION_PRESETS,
	SKILL_OPTIONS,
	sessionsFromTemplate,
	skillsFromTemplate,
} from "./class-form-helpers";
import { KernelSubmitNotice } from "./kernel-submit-notice";
import { ScheduleConflictBanner } from "./schedule-conflict-banner";

export interface EditClassModalProps {
	open: boolean;
	onClose: () => void;
	cls: ClassGroup;
	hasRealSessions: boolean;
	isManual?: boolean;
	scheduleLocked?: boolean;
	scheduleLockReason?: ScheduleLockReason | null;
	canEditSchedule?: boolean;
	startDateLocked?: boolean;
	startDateLockReason?: StartDateLockReason | null;
	canEditStartDate?: boolean;
	existingClasses: ClassGroup[];
}

function buildInitialState(
	cls: ClassGroup,
	curriculumLessonCount: number,
	sessionsLockedByCurriculum: boolean,
	curriculumSkills: string[],
	skillsLockedByCurriculum: boolean,
	isManualMode: boolean,
) {
	const parsed = parseSchedule(cls.schedule);
	const initialTotal = sessionsLockedByCurriculum
		? String(cls.sessionsTotal > 0 ? cls.sessionsTotal : curriculumLessonCount)
		: isManualMode
			? String(cls.sessionsTotal)
			: cls.sessionsTotal > 0
				? String(cls.sessionsTotal)
				: "";

	const classType: ClassType = skillsLockedByCurriculum ? "ielts" : cls.type;
	const skills = skillsLockedByCurriculum
		? curriculumSkills
		: cls.type === "ielts"
			? skillsFromTemplate(cls.skills)
			: [];

	return {
		name: cls.name,
		classType,
		level: classTypeUsesBand(classType) ? cls.level : "",
		skills,
		mode: cls.mode,
		fee:
			cls.tuitionFee !== null && cls.tuitionFee !== undefined
				? String(cls.tuitionFee)
				: "",
		days: parsed ? parsed.days : [],
		startTime: parsed ? parsed.start : "",
		endTime: parsed ? parsed.end : "",
		startDate: cls.startDate,
		total: initialTotal,
	};
}

export function EditClassModal({
	open,
	onClose,
	cls,
	hasRealSessions,
	isManual,
	scheduleLocked,
	scheduleLockReason = null,
	canEditSchedule,
	startDateLocked,
	startDateLockReason = null,
	canEditStartDate = true,
	existingClasses,
}: EditClassModalProps) {
	const curriculum = useClassCurriculum(cls.id);
	const curriculumLessonCount = curriculum
		? sessionsFromTemplate(curriculum.modules)
		: 0;
	const sessionsLockedByCurriculum = Boolean(
		curriculum && curriculumLessonCount > 0,
	);
	const curriculumSkillsKey = curriculum
		? skillsFromTemplate(curriculum.skills).join(",")
		: "";
	const curriculumSkills = useMemo(
		() => (curriculumSkillsKey === "" ? [] : curriculumSkillsKey.split(",")),
		[curriculumSkillsKey],
	);
	const skillsLockedByCurriculum = curriculumSkills.length > 0;
	const isManualMode =
		isManual ?? (cls.schedulingMode === "manual" && !curriculum);
	const rawScheduleLocked = scheduleLocked ?? hasRealSessions;
	const effectiveCanEditSchedule = canEditSchedule ?? canEditStartDate;
	const effectiveScheduleLocked =
		!effectiveCanEditSchedule || rawScheduleLocked;
	const rawStartDateLocked = startDateLocked ?? hasRealSessions;
	const effectiveStartDateLocked = !canEditStartDate || rawStartDateLocked;
	const isOpeningConfirmed =
		(cls.openingAnnouncementVersion ?? 0) > 0 ||
		Boolean(cls.openingConfirmedAt);
	const parsedInitialSchedule = useMemo(
		() => parseSchedule(cls.schedule),
		[cls.schedule],
	);

	const initial = buildInitialState(
		cls,
		curriculumLessonCount,
		sessionsLockedByCurriculum,
		curriculumSkills,
		skillsLockedByCurriculum,
		isManualMode,
	);

	const [name, setName] = useState(initial.name);
	const [classType, setClassType] = useState<ClassType>(initial.classType);
	const [level, setLevel] = useState(initial.level);
	const [skills, setSkills] = useState<string[]>(initial.skills);
	const [mode, setMode] = useState(initial.mode);
	const [fee, setFee] = useState(initial.fee);
	const [days, setDays] = useState<number[]>(initial.days);
	const [startTime, setStartTime] = useState(initial.startTime);
	const [endTime, setEndTime] = useState(initial.endTime);
	const [startTimeInvalid, setStartTimeInvalid] = useState(false);
	const [endTimeInvalid, setEndTimeInvalid] = useState(false);
	const [timesTouched, setTimesTouched] = useState(false);
	const [endTouched, setEndTouched] = useState(parsedInitialSchedule !== null);
	const [startDate, setStartDate] = useState(initial.startDate);
	const [startDateInvalid, setStartDateInvalid] = useState(false);
	const [total, setTotal] = useState(initial.total);

	const {
		saving,
		error,
		setError,
		notice,
		submitBlocked,
		run,
		reconcile,
		reset,
	} = useKernelFormSubmit();

	const wasOpenRef = useRef(false);
	const prevClassIdRef = useRef(cls.id);
	const prevScheduleLockedRef = useRef(effectiveScheduleLocked);
	const prevStartDateLockedRef = useRef(effectiveStartDateLocked);
	useEffect(() => {
		const classChanged = prevClassIdRef.current !== cls.id;
		const justLockedSchedule =
			open && effectiveScheduleLocked && !prevScheduleLockedRef.current;
		const justLockedStartDate =
			open && effectiveStartDateLocked && !prevStartDateLockedRef.current;
		if (classChanged) {
			prevClassIdRef.current = cls.id;
		}
		if ((open && !wasOpenRef.current) || classChanged) {
			reset();
			const next = buildInitialState(
				cls,
				curriculumLessonCount,
				sessionsLockedByCurriculum,
				curriculumSkills,
				skillsLockedByCurriculum,
				isManualMode,
			);
			setName(next.name);
			setClassType(next.classType);
			setLevel(next.level);
			setSkills(next.skills);
			setMode(next.mode);
			setFee(next.fee);
			setDays(next.days);
			setStartTime(next.startTime);
			setEndTime(next.endTime);
			setStartTimeInvalid(false);
			setEndTimeInvalid(false);
			setTimesTouched(false);
			setEndTouched(parseSchedule(cls.schedule) !== null);
			setStartDate(next.startDate);
			setStartDateInvalid(false);
			setTotal(next.total);
		} else if (justLockedStartDate || justLockedSchedule) {
			if (justLockedStartDate) {
				setStartDate(cls.startDate);
				setStartDateInvalid(false);
			}
			if (justLockedSchedule) {
				const parsed = parseSchedule(cls.schedule);
				setDays(parsed ? parsed.days : []);
				setStartTime(parsed ? parsed.start : "");
				setEndTime(parsed ? parsed.end : "");
				setStartTimeInvalid(false);
				setEndTimeInvalid(false);
				setTimesTouched(false);
				setEndTouched(parsed !== null);
			}
		}
		wasOpenRef.current = open;
		prevScheduleLockedRef.current = effectiveScheduleLocked;
		prevStartDateLockedRef.current = effectiveStartDateLocked;
	}, [
		open,
		cls,
		curriculumLessonCount,
		sessionsLockedByCurriculum,
		curriculumSkills,
		skillsLockedByCurriculum,
		isManualMode,
		effectiveScheduleLocked,
		effectiveStartDateLocked,
		reset,
	]);

	const levelOptions = useMemo(() => {
		const opts: string[] = [...LEVEL_OPTIONS];
		if (cls.level && !opts.includes(cls.level)) {
			opts.unshift(cls.level);
		}
		return opts;
	}, [cls.level]);

	const modeOptions = useMemo(() => {
		const opts: string[] = [...MODE_OPTIONS];
		if (cls.mode && !opts.includes(cls.mode)) {
			opts.unshift(cls.mode);
		}
		return opts;
	}, [cls.mode]);

	const todayVN = vietnamTodayISO();
	const trimmedStartDate = startDate.trim();
	const startDateChanged = trimmedStartDate !== cls.startDate.trim();
	const startDateInputValue = isValidIsoCalendarDate(trimmedStartDate)
		? trimmedStartDate
		: "";
	const isLegacyStartDate =
		cls.startDate.trim() !== "" &&
		!isValidIsoCalendarDate(cls.startDate.trim()) &&
		trimmedStartDate === cls.startDate.trim();

	const scheduleChanged = useMemo(() => {
		if (startTimeInvalid || endTimeInvalid) return true;
		const hasDraftInput = days.length > 0 || startTime !== "" || endTime !== "";
		if (!parsedInitialSchedule) {
			return hasDraftInput;
		}
		if (days.length === 0 || !startTime || !endTime) {
			return true;
		}
		const normalizedDraft = normalizeScheduleInput({
			days,
			start: startTime,
			end: endTime,
		});
		return (
			normalizedDraft.start !== parsedInitialSchedule.start ||
			normalizedDraft.end !== parsedInitialSchedule.end ||
			normalizedDraft.days.length !== parsedInitialSchedule.days.length ||
			normalizedDraft.days.some(
				(d, idx) => d !== parsedInitialSchedule.days[idx],
			)
		);
	}, [
		days,
		startTime,
		endTime,
		startTimeInvalid,
		endTimeInvalid,
		parsedInitialSchedule,
	]);

	const draftTotal = parseValidSessionsTotal(total) ?? 0;
	const scheduleConflicts = useMemo(() => {
		if (!hasRealSessions) {
			return findScheduleConflicts(
				{
					days,
					start: startTime,
					end: endTime,
					startDate: startDateInputValue,
					sessionsTotal: draftTotal,
					excludeClassId: cls.id,
				},
				existingClasses,
			);
		}
		const editingSchedule = !effectiveScheduleLocked && scheduleChanged;
		const editingStartDate = !effectiveStartDateLocked && startDateChanged;
		if (isManualMode || (!editingSchedule && !editingStartDate)) {
			return [];
		}
		if (cls.sessionsTotal <= 0) {
			return [];
		}
		const conflictDays = !effectiveScheduleLocked
			? days
			: (parsedInitialSchedule?.days ?? []);
		const conflictStart = !effectiveScheduleLocked
			? startTime
			: (parsedInitialSchedule?.start ?? "");
		const conflictEnd = !effectiveScheduleLocked
			? endTime
			: (parsedInitialSchedule?.end ?? "");
		const conflictStartDate = !effectiveStartDateLocked
			? startDateInputValue
			: isValidIsoCalendarDate(cls.startDate.trim())
				? cls.startDate.trim()
				: "";
		if (conflictStartDate === "") {
			return [];
		}
		return findScheduleConflicts(
			{
				days: conflictDays,
				start: conflictStart,
				end: conflictEnd,
				startDate: conflictStartDate,
				sessionsTotal: cls.sessionsTotal,
				excludeClassId: cls.id,
			},
			existingClasses,
		);
	}, [
		hasRealSessions,
		isManualMode,
		effectiveScheduleLocked,
		effectiveStartDateLocked,
		scheduleChanged,
		startDateChanged,
		parsedInitialSchedule,
		cls.sessionsTotal,
		cls.startDate,
		days,
		startTime,
		endTime,
		startDateInputValue,
		draftTotal,
		cls.id,
		existingClasses,
	]);
	const showScheduleConflicts =
		(!hasRealSessions ||
			!effectiveScheduleLocked ||
			!effectiveStartDateLocked) &&
		!saving &&
		!notice &&
		scheduleConflicts.length > 0;

	function handleDaysChange(nextDays: number[]) {
		setDays(nextDays);
		if (!parsedInitialSchedule) {
			if (nextDays.length > 0 && startTime === "" && endTime === "") {
				setStartTime(SESSION_PRESETS.defaultStart);
				setEndTime(SESSION_PRESETS.defaultEnd);
			} else if (nextDays.length === 0 && !timesTouched) {
				setStartTime("");
				setEndTime("");
			}
		}
	}

	function handleStartTimeChange(next: string) {
		setTimesTouched(true);
		setStartTime(next);
		if (!endTouched && next) {
			setEndTime(addMinutes(next, SESSION_PRESETS.durationMinutes));
		}
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		if (saving) return;

		const trimmedName = name.trim();
		if (!trimmedName) {
			setError("Vui lòng nhập tên lớp.");
			return;
		}
		if (trimmedName.length > 120) {
			setError("Tên lớp tối đa 120 ký tự.");
			return;
		}
		if (classType === "ielts" && skills.length === 0) {
			setError("Chọn ít nhất một kỹ năng.");
			return;
		}
		const trimmedMode = mode.trim();
		if (!trimmedMode) {
			setError("Vui lòng chọn hình thức.");
			return;
		}
		const parsedFee = parseVndAmount(fee);
		if (fee.trim() !== "" && (parsedFee === null || parsedFee < 1)) {
			setError("Học phí phải là số nguyên dương.");
			return;
		}

		const payload: Extract<KernelAction, { type: "update-class" }>["payload"] =
			{
				name: trimmedName,
				type: classType,
				level: normalizeClassLevel(classType, level),
				skills: classType === "ielts" ? skills : [],
				mode: trimmedMode,
				tuitionFee: fee.trim() === "" ? null : parsedFee,
			};

		if (!effectiveScheduleLocked) {
			const shouldSendSchedule = hasRealSessions
				? scheduleChanged
				: parsedInitialSchedule !== null ||
					days.length > 0 ||
					startTime !== "" ||
					endTime !== "" ||
					startTimeInvalid ||
					endTimeInvalid;

			if (shouldSendSchedule) {
				if (days.length === 0) {
					setError("Chọn ít nhất một ngày học.");
					return;
				}
				if (startTimeInvalid || endTimeInvalid) {
					setError("Giờ học phải đúng định dạng HH:mm.");
					return;
				}
				if (!startTime || !endTime) {
					setError("Nhập giờ bắt đầu và giờ kết thúc.");
					return;
				}
				if (!TIME_REGEX.test(startTime) || !TIME_REGEX.test(endTime)) {
					setError("Giờ học phải đúng định dạng HH:mm.");
					return;
				}
				if (endTime <= startTime) {
					setError("Giờ kết thúc phải sau giờ bắt đầu.");
					return;
				}
				payload.schedule = normalizeScheduleInput({
					days,
					start: startTime,
					end: endTime,
				});
			}
		}

		if (!hasRealSessions && !sessionsLockedByCurriculum && !isManualMode) {
			const trimmedTotal = total.trim();
			const isUnchangedZero = cls.sessionsTotal === 0 && trimmedTotal === "";
			const isUnchangedLegacyOverCap =
				cls.sessionsTotal > SESSION_PRESETS.maxSessions &&
				trimmedTotal === String(cls.sessionsTotal);

			if (!isUnchangedZero && !isUnchangedLegacyOverCap) {
				const parsedTotal = parseValidSessionsTotal(trimmedTotal);
				if (parsedTotal === null) {
					setError("Tổng số buổi phải từ 1 đến 52.");
					return;
				}
				payload.sessionsTotal = parsedTotal;
			}
		}

		if (!effectiveStartDateLocked) {
			if (startDateInvalid) {
				setError("Ngày khai giảng không hợp lệ (dd/mm/yyyy).");
				return;
			}
			if (startDateChanged) {
				if (trimmedStartDate === "") {
					if (hasRealSessions && !isManualMode) {
						setError(
							"Lớp đã có buổi học nên không thể xóa trống ngày khai giảng.",
						);
						return;
					}
				} else {
					if (!isValidIsoCalendarDate(trimmedStartDate)) {
						setError("Ngày khai giảng không hợp lệ.");
						return;
					}
					if (trimmedStartDate < todayVN) {
						setError("Ngày khai giảng mới phải từ hôm nay trở đi.");
						return;
					}
				}
				payload.startDate = trimmedStartDate;
			}
		}

		const result = await run({
			type: "update-class",
			classId: cls.id,
			payload,
		});
		if (result?.kind === "refreshed") {
			onClose();
		}
	}

	async function reconcileAndFinish() {
		if (await reconcile()) {
			onClose();
		}
	}

	return (
		<Modal
			open={open}
			onClose={saving ? () => undefined : onClose}
			title="Chỉnh sửa lớp học"
		>
			<form noValidate onSubmit={submit}>
				<div className="flex flex-col gap-4">
					<p className="font-medium text-muted-foreground text-xs">
						Thông tin chung
					</p>
					<Field label="Tên lớp *">
						<Input
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="VD: IELTS Writing 7.0 — Nhóm tối"
							disabled={saving}
						/>
					</Field>
					<Field label="Loại lớp">
						{/* biome-ignore lint/a11y/useSemanticElements: nhóm chip loại lớp gắn role="group" + aria-label theo DESIGN.md */}
						<div role="group" aria-label="Loại lớp">
							<ChipMulti
								options={CLASS_TYPE_OPTIONS}
								value={[classType]}
								disabled={skillsLockedByCurriculum || saving}
								onChange={(next) => {
									const other = next.find((v) => v !== classType);
									if (other) {
										setClassType(other);
										if (other === "communication") {
											setSkills([]);
										}
									}
								}}
							/>
						</div>
					</Field>
					<div
						className={
							classTypeUsesBand(classType)
								? "grid grid-cols-2 gap-4 max-app:grid-cols-1"
								: "grid grid-cols-1 gap-4"
						}
					>
						{classTypeUsesBand(classType) && (
							<Field label="Trình độ">
								<Select
									value={level}
									onChange={(e) => setLevel(e.target.value)}
									disabled={saving}
								>
									<option value="">Chưa chọn</option>
									{levelOptions.map((opt) => (
										<option key={opt} value={opt}>
											{opt}
										</option>
									))}
								</Select>
							</Field>
						)}
						<Field label="Hình thức">
							<Select
								value={mode}
								onChange={(e) => setMode(e.target.value)}
								disabled={saving}
							>
								{!modeOptions.includes("") && mode === "" && (
									<option value="" disabled>
										Chọn hình thức...
									</option>
								)}
								{modeOptions.map((opt) => (
									<option key={opt} value={opt}>
										{opt}
									</option>
								))}
							</Select>
						</Field>
					</div>
					<Field
						label={classType === "ielts" ? "Kỹ năng *" : "Kỹ năng"}
						help={
							skillsLockedByCurriculum
								? "Đang đồng bộ theo giáo trình của lớp"
								: classType === "communication"
									? "Lớp Giao tiếp không chọn kỹ năng IELTS."
									: undefined
						}
					>
						{/* biome-ignore lint/a11y/useSemanticElements: nhóm chip kỹ năng gắn role="group" + aria-label theo DESIGN.md */}
						<div role="group" aria-label="Kỹ năng">
							<ChipMulti
								options={SKILL_OPTIONS}
								value={classType === "communication" ? [] : skills}
								onChange={setSkills}
								disabled={
									classType === "communication" ||
									skillsLockedByCurriculum ||
									saving
								}
							/>
						</div>
					</Field>
					<Field
						label="Học phí / học viên (VND)"
						help="Để trống nếu chưa thiết lập học phí"
					>
						<CurrencyInput
							placeholder="Không bắt buộc"
							value={fee}
							onChange={setFee}
							disabled={saving}
						/>
					</Field>
				</div>

				<div className="flex flex-col gap-4 border-border border-t pt-4">
					<p className="font-medium text-muted-foreground text-xs">
						Lịch học &amp; Thời lượng
					</p>
					{hasRealSessions && (
						<p
							data-testid="schedule-locked-note"
							className="rounded-md border border-border bg-muted px-3 py-2 text-muted-foreground text-xs"
						>
							{!effectiveScheduleLocked && !effectiveStartDateLocked
								? isManualMode
									? "Lớp đã có buổi học thủ công nên tổng số buổi được khóa. Trước ngày khai giảng, bạn vẫn có thể chỉnh lịch học hiển thị và ngày khai giảng (các buổi thủ công đã thêm giữ nguyên ngày và giờ)."
									: "Lớp đã có học viên/buổi học dự kiến nên tổng số buổi được khóa. Trước ngày khai giảng, bạn vẫn có thể đổi lịch học và ngày khai giảng — lịch các buổi học sẽ tự động cập nhật theo lịch mới."
								: !effectiveStartDateLocked
									? scheduleLockReason === "opening-date-reached"
										? isManualMode
											? "Lớp đã đến ngày khai giảng nên lịch học và tổng số buổi được khóa. Bạn vẫn có thể đổi ngày khai giảng hiển thị (các buổi thủ công đã thêm giữ nguyên ngày)."
											: "Lớp đã đến ngày khai giảng nên lịch học trong tuần và tổng số buổi được khóa. Bạn vẫn có thể đổi ngày khai giảng khi lớp chưa bắt đầu — lịch các buổi học sẽ tự động cập nhật theo ngày mới."
										: isManualMode
											? "Lớp đã có buổi học thủ công nên lịch học và tổng số buổi được khóa. Bạn vẫn có thể đổi ngày khai giảng hiển thị (các buổi thủ công đã thêm giữ nguyên ngày)."
											: "Lớp đã có học viên/buổi học dự kiến nên lịch học trong tuần và tổng số buổi được khóa. Bạn vẫn có thể đổi ngày khai giảng khi lớp chưa bắt đầu — lịch các buổi học sẽ tự động cập nhật theo ngày mới."
									: !canEditStartDate && !rawStartDateLocked
										? "Lớp đã có học viên/buổi học dự kiến nên lịch học trong tuần và tổng số buổi được khóa. Bạn vẫn có thể chỉnh sửa thông tin chung của lớp."
										: startDateLockReason === "legacy-undated" ||
												startDateLockReason === "invalid-schedule" ||
												scheduleLockReason === "legacy-undated" ||
												scheduleLockReason === "invalid-schedule"
											? "Lớp dùng lịch định dạng cũ hoặc đã điều chỉnh buổi lẻ nên lịch học, ngày khai giảng và tổng số buổi được khóa. Bạn vẫn có thể chỉnh sửa thông tin chung của lớp."
											: "Lớp đã bắt đầu học nên lịch học, ngày khai giảng và tổng số buổi được khóa. Bạn vẫn có thể chỉnh sửa thông tin chung của lớp."}
						</p>
					)}
					{!effectiveScheduleLocked &&
						!parsedInitialSchedule &&
						cls.schedule.trim() !== "" && (
							<p className="rounded-md border border-border bg-muted px-3 py-2 text-muted-foreground text-xs">
								Lịch hiện tại (định dạng cũ): {cls.schedule}. Để trống nếu muốn
								giữ nguyên, hoặc chọn ngày &amp; giờ mới bên dưới.
							</p>
						)}
					<Field
						label="Ngày học"
						help={
							!effectiveCanEditSchedule
								? "Chỉ giáo viên phụ trách hoặc quản trị viên mới có thể thay đổi lịch học."
								: undefined
						}
					>
						{/* biome-ignore lint/a11y/useSemanticElements: nhóm chip ngày học gắn role="group" + aria-label theo DESIGN.md */}
						<div role="group" aria-label="Ngày học">
							<ChipMulti
								options={DAY_OPTIONS}
								value={days}
								onChange={handleDaysChange}
								disabled={effectiveScheduleLocked || saving}
							/>
						</div>
					</Field>
					<div className="grid grid-cols-2 gap-4 max-app:grid-cols-1">
						<Field label="Giờ bắt đầu">
							<TimeInput24h
								presets={[]}
								className="w-full sm:w-full"
								value={startTime}
								onChange={handleStartTimeChange}
								onInvalidChange={setStartTimeInvalid}
								disabled={effectiveScheduleLocked || saving}
							/>
						</Field>
						<Field label="Giờ kết thúc">
							<TimeInput24h
								presets={[]}
								className="w-full sm:w-full"
								value={endTime}
								onChange={(next) => {
									setTimesTouched(true);
									setEndTouched(true);
									setEndTime(next);
								}}
								onInvalidChange={setEndTimeInvalid}
								disabled={effectiveScheduleLocked || saving}
							/>
						</Field>
					</div>
					{showScheduleConflicts && (
						<ScheduleConflictBanner conflicts={scheduleConflicts} />
					)}
					<div className="grid grid-cols-2 gap-4 max-app:grid-cols-1">
						<Field
							label="Tổng số buổi"
							help={
								hasRealSessions
									? undefined
									: sessionsLockedByCurriculum
										? "Đang đồng bộ theo giáo trình của lớp"
										: isManualMode
											? "Lớp thủ công tự cập nhật theo từng buổi học thêm vào"
											: undefined
							}
						>
							<Input
								type="number"
								min={SESSION_PRESETS.minSessions}
								max={SESSION_PRESETS.maxSessions}
								placeholder={cls.sessionsTotal === 0 ? "Thủ công" : undefined}
								value={total}
								onChange={(e) => setTotal(e.target.value)}
								disabled={
									hasRealSessions ||
									sessionsLockedByCurriculum ||
									isManualMode ||
									saving
								}
							/>
						</Field>
						<Field
							label="Ngày khai giảng"
							help={
								!canEditStartDate
									? "Chỉ giáo viên phụ trách hoặc quản trị viên mới có thể thay đổi ngày khai giảng."
									: isLegacyStartDate
										? `Ngày hiện tại: ${cls.startDate} (giữ nguyên nếu không chọn ngày mới)`
										: undefined
							}
						>
							<DatePickerInput
								value={startDateInputValue}
								minDateISO={todayVN}
								todayISO={todayVN}
								onChange={setStartDate}
								onInvalidChange={setStartDateInvalid}
								disabled={effectiveStartDateLocked || saving}
							/>
						</Field>
					</div>
					{isOpeningConfirmed &&
						((!effectiveStartDateLocked && startDateChanged) ||
							(!effectiveScheduleLocked && scheduleChanged)) && (
							<p
								role="note"
								className="rounded-md border border-border bg-muted px-3 py-2 text-muted-foreground text-xs"
							>
								Lớp đã từng chốt khai giảng. Sau khi lưu, hãy mở «Thông báo khai
								giảng» nếu muốn gửi email cập nhật lịch học mới cho học viên.
							</p>
						)}
				</div>

				<div className="flex flex-col gap-2 empty:hidden">
					{error && (
						<p role="alert" className="text-danger text-xs">
							{error}
						</p>
					)}
					{notice && (
						<KernelSubmitNotice
							notice={notice}
							onReconcile={reconcileAndFinish}
							disabled={saving}
						/>
					)}
				</div>
				<div className="flex justify-end gap-2 border-border border-t border-solid pt-4">
					<Button
						type="button"
						variant="secondary"
						size="sm"
						onClick={onClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button type="submit" size="sm" disabled={saving || submitBlocked}>
						Lưu thay đổi
					</Button>
				</div>
			</form>
		</Modal>
	);
}
