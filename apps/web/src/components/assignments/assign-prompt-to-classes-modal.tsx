import {
	ASSIGNMENT_TEST_OTHER_SKILL,
	type KernelAssignmentTestRow,
} from "@teacher-os/api/contracts";
import { parseSchedule } from "@teacher-os/api/format-schedule";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import {
	formatVietnamTimeHHMM,
	parseTimeHHMM,
	vietnamDateTimeMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { formatTimeLimit } from "@/components/assignment-tests/test-header-form";
import { AssignSessionField } from "@/components/assignments/assign-session-field";
import { DuePresetChips } from "@/components/assignments/due-preset-chips";
import { PromptStatusBadge } from "@/components/assignments/prompt-status-badge";
import { Button } from "@/components/ui/button";
import {
	DatePickerInput,
	TimeInput24h,
} from "@/components/ui/date-picker-input";
import { Modal } from "@/components/ui/modal";
import {
	examOpensAt,
	isDueAfterOpening,
	useAssignableSessions,
} from "@/lib/assign-sessions";
import {
	type DuePresetId,
	defaultDueChoice,
	defaultDueForSession,
	dueChoiceForPreset,
	nextSessionDue,
} from "@/lib/assignment-due-presets";
import { cn } from "@/lib/cn";
import type { KernelAction } from "@/lib/data-actions";
import { useData } from "@/lib/data-store";
import { fmtExamOpening } from "@/lib/exam-lock";
import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
} from "@/lib/mock-data";
import { promptsGivenAlone, testPartSummaries } from "@/lib/test-assign";
import { promptsGivenAsTest } from "@/lib/test-delivery";
import { kernelFailureMessage } from "@/lib/use-kernel-form-submit";
import { fmtDayMonth, fmtDueDisplay } from "./assignment-status";

const MAX_STUDENTS_PER_ASSIGN = 100;

interface ClassFailureEntry {
	classId: string;
	className: string;
	message: string;
	outcomeUnknown?: boolean;
}

export interface AssignPromptToClassesModalProps {
	open: boolean;
	/** Giao một đề lẻ. */
	prompt?: AssignmentPrompt | null;
	/** Giao cả bộ đề: mọi phần cùng lớp nhận, cùng hạn nộp. */
	test?: KernelAssignmentTestRow | null;
	classes: readonly ClassGroup[];
	classAssignments: readonly ClassAssignment[];
	onClose: () => void;
	onAssigned: (assignedCount: number, dueDisplay: string) => void;
}

export function AssignPromptToClassesModal({
	open,
	prompt = null,
	test = null,
	classes,
	classAssignments,
	onClose,
	onAssigned,
}: AssignPromptToClassesModalProps) {
	const { data, dataOutdated, dispatch, refresh } = useData();
	const title = test?.title ?? prompt?.title ?? "";
	const parts = useMemo(
		() => (test ? testPartSummaries(test, data.assignmentPrompts) : []),
		[test, data.assignmentPrompts],
	);
	const unreadyParts = parts.filter((part) => !part.ready);
	const testBlocked =
		test !== null && (parts.length === 0 || unreadyParts.length > 0);
	const [validationNowMs, setValidationNowMs] = useState(() => Date.now());
	const effectiveNowMs = validationNowMs;
	const todayVN = vietnamTodayISO(new Date(effectiveNowMs));

	const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
	/** Lớp đã nhận bộ đề này mà giáo viên bấm "Giao lại". */
	const [regiveClassIds, setRegiveClassIds] = useState<string[]>([]);
	const [sessionDate, setSessionDate] = useState("");
	/** Mỗi lớp một khóa, giữ qua các lần thử lại để máy chủ không giao hai lần. */
	const deliveryKeysRef = useRef(new Map<string, string>());
	const [duePreset, setDuePreset] = useState<DuePresetId | null>("today");
	const [due, setDue] = useState<string>(() => defaultDueChoice(todayVN).date);
	const [dueTime, setDueTime] = useState<string>(
		() => defaultDueChoice(todayVN).time,
	);
	const [dueDateInvalid, setDueDateInvalid] = useState(false);
	const [dueTimeInvalid, setDueTimeInvalid] = useState(false);
	const [touched, setTouched] = useState({
		class: false,
		date: false,
		time: false,
	});
	const [submitAllErrors, setSubmitAllErrors] = useState(false);
	const [saving, setSaving] = useState(false);
	const [formResetKey, setFormResetKey] = useState(0);
	const [failedEntries, setFailedEntries] = useState<ClassFailureEntry[]>([]);
	const [syncPendingNotice, setSyncPendingNotice] = useState(false);
	const pendingSyncMetaRef = useRef<{
		count: number;
		dueDisplay: string;
	} | null>(null);

	const errSummaryRef = useRef<HTMLDivElement>(null);
	const classListRef = useRef<HTMLFieldSetElement>(null);
	const dueDateRef = useRef<HTMLInputElement>(null);
	const dueTimeRef = useRef<HTMLInputElement>(null);

	const givesTest = test !== null;
	const wasOpenRef = useRef(false);
	useEffect(() => {
		if (open && !wasOpenRef.current) {
			const freshNowMs = Date.now();
			const freshTodayVN = vietnamTodayISO(new Date(freshNowMs));
			setValidationNowMs(freshNowMs);
			setSelectedClassIds([]);
			setRegiveClassIds([]);
			setSessionDate("");
			deliveryKeysRef.current.clear();
			setDuePreset("today");
			setDue(defaultDueChoice(freshTodayVN).date);
			setDueTime(defaultDueChoice(freshTodayVN).time);
			setDueDateInvalid(false);
			setDueTimeInvalid(false);
			setTouched({ class: false, date: false, time: false });
			setSubmitAllErrors(false);
			setSaving(false);
			setFailedEntries([]);
			// Dữ liệu trên màn hình còn cũ thì chưa biết lớp nào đã nhận bộ đề: tải
			// lại trước, kẻo giao thêm một lượt.
			setSyncPendingNotice(givesTest && dataOutdated);
			pendingSyncMetaRef.current = null;
			setFormResetKey((k) => k + 1);
		}
		wasOpenRef.current = open;
	}, [open, givesTest, dataOutdated]);

	// Lần gửi bị mất phản hồi mà dữ liệu mới đã có khóa của nó: lớp đó giao xong,
	// kể cả khi đang "Giao lại". Coi là chưa xong thì bấm tiếp sẽ giao thêm lượt nữa.
	useEffect(() => {
		if (saving || deliveryKeysRef.current.size === 0) return;
		const given = new Set(classAssignments.map((ca) => ca.testDelivery?.key));
		const ids = new Set(
			[...deliveryKeysRef.current].flatMap(([classId, key]) =>
				given.has(key) ? [classId] : [],
			),
		);
		if (ids.size === 0) return;
		for (const id of ids) deliveryKeysRef.current.delete(id);
		setRegiveClassIds((prev) => prev.filter((id) => !ids.has(id)));
		setSelectedClassIds((prev) => prev.filter((id) => !ids.has(id)));
		setFailedEntries((prev) => prev.filter(({ classId }) => !ids.has(classId)));
		const names = classes.filter(({ id }) => ids.has(id)).map((c) => c.name);
		toast.info(`Lần gửi vừa rồi đã tới: ${names.join(", ")} đã nhận bộ đề.`);
	}, [saving, classes, classAssignments]);

	const assignedByClassId = useMemo(() => {
		const map = new Map<string, ClassAssignment>();
		if (test) {
			const promptIds = parts.map((part) => part.promptId);
			for (const { id } of classes) {
				const given = promptsGivenAsTest(
					classAssignments
						.filter((ca) => ca.classId === id)
						.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
					promptIds,
				);
				if (given) map.set(id, given);
			}
			return map;
		}
		if (!prompt) return map;
		for (const ca of classAssignments) {
			if (ca.promptId !== prompt.id) continue;
			const prev = map.get(ca.classId);
			if (!prev || ca.createdAt > prev.createdAt) {
				map.set(ca.classId, ca);
			}
		}
		return map;
	}, [classAssignments, classes, parts, prompt, test]);

	const classRows = useMemo(() => {
		return classes.map((cls) => {
			const existing = assignedByClassId.get(cls.id);
			const isPaused = cls.status === "paused";
			const activeCount = cls.studentIds.length;
			const invitedCount = cls.invitedStudentIds.length;
			let disabledReason: string | null = null;
			const regiving = regiveClassIds.includes(cls.id);
			if (existing && !regiving) {
				disabledReason = `Đã giao · hạn ${fmtDayMonth(existing.due)}`;
			} else if (isPaused) {
				disabledReason = "Lớp đang tạm dừng";
			} else if (activeCount === 0) {
				disabledReason =
					invitedCount > 0
						? `Chưa có học viên hoạt động (${invitedCount} chờ tham gia)`
						: "Chưa có học viên trong lớp";
			}
			const givenAlone = test
				? promptsGivenAlone(classAssignments, cls.id, parts)
				: [];
			return {
				cls,
				disabled: Boolean(disabledReason),
				canRegive:
					test !== null &&
					existing !== undefined &&
					!regiving &&
					!isPaused &&
					activeCount > 0,
				/** Giao tiếp vẫn được, nhưng học viên sẽ có thêm một lượt nữa. */
				repeatNote:
					regiving && existing
						? `Lớp đã nhận bộ đề này, hạn ${fmtDayMonth(existing.due)}. Giao lại sẽ thêm một lượt mới.`
						: givenAlone.length > 0
							? `Đã giao riêng cho lớp: ${givenAlone.join(", ")}.`
							: null,
				subtitle:
					disabledReason ??
					(activeCount > MAX_STUDENTS_PER_ASSIGN
						? `${activeCount} học viên · giao ${MAX_STUDENTS_PER_ASSIGN} HV đầu`
						: `${activeCount} học viên`),
			};
		});
	}, [
		classes,
		assignedByClassId,
		regiveClassIds,
		classAssignments,
		parts,
		test,
	]);

	const enabledClassIdSet = useMemo(
		() => new Set(classRows.filter((r) => !r.disabled).map((r) => r.cls.id)),
		[classRows],
	);

	const validSelectedIds = useMemo(
		() => selectedClassIds.filter((id) => enabledClassIdSet.has(id)),
		[selectedClassIds, enabledClassIdSet],
	);

	const selectedClassSchedules = useMemo(
		() =>
			classes
				.filter((cls) => validSelectedIds.includes(cls.id))
				.map((cls) => parseSchedule(cls.schedule))
				.filter((schedule) => schedule !== null),
		[classes, validSelectedIds],
	);

	// Chỉ gắn buổi được khi giao cho đúng một lớp: mỗi lớp có lịch riêng.
	const onlyClass =
		test && validSelectedIds.length === 1
			? (classes.find((cls) => cls.id === validSelectedIds[0]) ?? null)
			: null;
	const sessions = useAssignableSessions(onlyClass);
	const effectiveSessionDate = sessions.some((s) => s.dateISO === sessionDate)
		? sessionDate
		: "";
	const opensAt = examOpensAt(sessions, effectiveSessionDate, effectiveNowMs);

	const sessionDueAvailable = useMemo(
		() =>
			nextSessionDue(selectedClassSchedules, todayVN, effectiveNowMs) !== null,
		[selectedClassSchedules, todayVN, effectiveNowMs],
	);

	const dueValidDate =
		!dueDateInvalid && Boolean(due && parseStartDateStrict(due) !== null);
	const dueTimeValid =
		!dueTimeInvalid && Boolean(dueTime && parseTimeHHMM(dueTime) !== null);
	const dueAtMs =
		dueValidDate && dueTimeValid ? vietnamDateTimeMs(due, dueTime) : Number.NaN;
	const dueAtIso = Number.isFinite(dueAtMs)
		? new Date(dueAtMs).toISOString()
		: null;
	const dueDateNotPast = dueValidDate && due >= todayVN;
	const dueTimeNotPast =
		dueDateNotPast &&
		(due > todayVN ||
			dueTime === "23:59" ||
			(Number.isFinite(dueAtMs) && dueAtMs > effectiveNowMs));
	const dueAfterOpening = isDueAfterOpening(dueAtMs, opensAt);

	const errors = useMemo(() => {
		const e: { class?: string; date?: string; time?: string } = {};
		if (validSelectedIds.length === 0) {
			e.class = "Chọn ít nhất một lớp để giao đề.";
		}
		if (dueDateInvalid || !due) {
			e.date = "Nhập ngày theo dạng dd/mm/yyyy, ví dụ 05/12/2026.";
		} else if (!dueDateNotPast) {
			e.date = "Hạn nộp phải từ hôm nay trở đi.";
		}
		if (dueTimeInvalid || !dueTime) {
			e.time = "Nhập giờ dạng 24h HH:mm, ví dụ 21:00.";
		} else if (dueDateNotPast && !dueTimeNotPast) {
			e.time = "Giờ hạn nộp phải sau thời điểm hiện tại.";
		} else if (opensAt && dueTimeNotPast && !dueAfterOpening) {
			e.time = `Hạn nộp phải sau giờ bắt đầu buổi thi (${fmtExamOpening(opensAt)}).`;
		}
		return e;
	}, [
		validSelectedIds.length,
		dueDateInvalid,
		due,
		dueDateNotPast,
		dueTimeInvalid,
		dueTime,
		dueTimeNotPast,
		opensAt,
		dueAfterOpening,
	]);

	const showClassErr = Boolean(
		errors.class && (submitAllErrors || touched.class),
	);
	const showDateErr = Boolean(errors.date && (submitAllErrors || touched.date));
	const showTimeErr = Boolean(errors.time && (submitAllErrors || touched.time));

	const errorEntries: Array<{
		key: "class" | "date" | "time";
		message: string;
	}> = [];
	if (submitAllErrors && errors.class) {
		errorEntries.push({ key: "class", message: errors.class });
	}
	if (submitAllErrors && errors.date) {
		errorEntries.push({ key: "date", message: errors.date });
	}
	if (submitAllErrors && errors.time) {
		errorEntries.push({ key: "time", message: errors.time });
	}

	function focusField(key: "class" | "date" | "time") {
		if (key === "class") {
			const firstEnabled =
				classListRef.current?.querySelector<HTMLInputElement>(
					'input[type="checkbox"]:not(:disabled)',
				);
			firstEnabled?.focus();
		} else if (key === "date") {
			dueDateRef.current?.focus();
		} else {
			dueTimeRef.current?.focus();
		}
	}

	function handleRequestClose() {
		if (saving) return;
		onClose();
	}

	function handleToggleClass(classId: string, checked: boolean) {
		setTouched((t) => ({ ...t, class: true }));
		setFailedEntries((prev) => prev.filter((item) => item.classId !== classId));
		setSelectedClassIds((prev) => {
			if (checked) {
				return prev.includes(classId) ? prev : [...prev, classId];
			}
			return prev.filter((id) => id !== classId);
		});
		setSessionDate("");
	}

	function handleRegive(classId: string) {
		setRegiveClassIds((prev) => [...prev, classId]);
		handleToggleClass(classId, true);
		// Nút vừa bấm biến mất nên đưa focus về ô chọn của chính lớp đó.
		requestAnimationFrame(() =>
			document.getElementById(`assign-class-${classId}`)?.focus(),
		);
	}

	function handleSessionChange(dateISO: string) {
		setSessionDate(dateISO);
		// Hạn giáo viên đã tự chọn (hoặc đang nhập dở) thì giữ nguyên.
		if (touched.date || touched.time || dueDateInvalid || dueTimeInvalid) {
			return;
		}
		const freshNowMs = Date.now();
		const next = defaultDueForSession(
			dateISO,
			vietnamTodayISO(new Date(freshNowMs)),
		);
		setValidationNowMs(freshNowMs);
		setDuePreset(next.preset);
		setDue(next.date);
		setDueTime(next.time);
		setFormResetKey((k) => k + 1);
	}

	function deliveryKeyFor(classId: string): string {
		const known = deliveryKeysRef.current.get(classId);
		if (known) return known;
		const key = crypto.randomUUID();
		deliveryKeysRef.current.set(classId, key);
		return key;
	}

	function applyDuePreset(preset: DuePresetId) {
		const freshNowMs = Date.now();
		const freshTodayVN = vietnamTodayISO(new Date(freshNowMs));
		const choice =
			preset === "session"
				? nextSessionDue(selectedClassSchedules, freshTodayVN, freshNowMs)
				: dueChoiceForPreset(preset, freshTodayVN);
		if (!choice) return;
		setValidationNowMs(freshNowMs);
		setDuePreset(preset);
		setDue(choice.date);
		setDueTime(choice.time);
		setDueDateInvalid(false);
		setDueTimeInvalid(false);
		setTouched((t) => ({ ...t, date: true, time: true }));
		setFormResetKey((k) => k + 1);
	}

	async function handleRetrySync() {
		if (saving) return;
		setSaving(true);
		try {
			const ok = await refresh();
			if (!ok) {
				toast.error(
					"Chưa tải lại được dữ liệu — vui lòng kiểm tra kết nối rồi thử lại.",
				);
				return;
			}
			setSyncPendingNotice(false);
			const meta = pendingSyncMetaRef.current;
			pendingSyncMetaRef.current = null;
			if (failedEntries.length === 0 && meta) {
				toast.success(
					`Đã giao “${title}” cho ${meta.count} lớp · hạn ${meta.dueDisplay}`,
				);
				onAssigned(meta.count, meta.dueDisplay);
				onClose();
			} else {
				toast.info("Đã đồng bộ danh sách lớp đã giao.");
			}
		} finally {
			setSaving(false);
		}
	}

	async function handleSubmit() {
		if ((!prompt && !test) || testBlocked || saving || syncPendingNotice) {
			return;
		}
		const clickNowMs = Date.now();
		setValidationNowMs(clickNowMs);
		setTouched({ class: true, date: true, time: true });
		setSubmitAllErrors(true);

		const clickTodayVN = vietnamTodayISO(new Date(clickNowMs));
		const clickDateValid =
			!dueDateInvalid && Boolean(due && parseStartDateStrict(due) !== null);
		const clickTimeValid =
			!dueTimeInvalid && Boolean(dueTime && parseTimeHHMM(dueTime) !== null);
		const clickDueAtMs =
			clickDateValid && clickTimeValid
				? vietnamDateTimeMs(due, dueTime)
				: Number.NaN;
		const clickDateNotPast = clickDateValid && due >= clickTodayVN;
		const clickTimeNotPast =
			clickDateNotPast &&
			clickTimeValid &&
			(due > clickTodayVN ||
				dueTime === "23:59" ||
				(Number.isFinite(clickDueAtMs) && clickDueAtMs > clickNowMs)) &&
			isDueAfterOpening(
				clickDueAtMs,
				examOpensAt(sessions, effectiveSessionDate, clickNowMs),
			);

		if (
			validSelectedIds.length === 0 ||
			!clickDateNotPast ||
			!clickTimeNotPast
		) {
			const keys: Array<"class" | "date" | "time"> = [];
			if (validSelectedIds.length === 0) keys.push("class");
			if (!clickDateNotPast) keys.push("date");
			if (!clickTimeNotPast) keys.push("time");
			if (keys.length > 1) {
				requestAnimationFrame(() => errSummaryRef.current?.focus());
			} else if (keys[0]) {
				focusField(keys[0]);
			}
			return;
		}

		const targetClasses = classRows
			.filter((r) => !r.disabled && validSelectedIds.includes(r.cls.id))
			.map((r) => r.cls);

		setSaving(true);
		setFailedEntries([]);
		setSyncPendingNotice(false);

		const succeededIds: string[] = [];
		const failures: ClassFailureEntry[] = [];
		let heldUntil: string | null = null;
		/** Điều giáo viên cần biết dù việc giao đã xong. */
		const warnings: string[] = [];
		let keptEarlierDue = false;

		try {
			for (const cls of targetClasses) {
				const studentIds = cls.studentIds.slice(0, MAX_STUDENTS_PER_ASSIGN);
				const targetScope =
					cls.studentIds.length <= MAX_STUDENTS_PER_ASSIGN
						? "class"
						: "selected";
				const common = {
					classId: cls.id,
					due,
					dueTime,
					note: "",
					studentIds,
					targetScope,
				} as const;
				const action: KernelAction | null = test
					? {
							type: "assign-class-test",
							payload: {
								...common,
								testId: test.id,
								deliveryKey: deliveryKeyFor(cls.id),
								...(effectiveSessionDate
									? { sessionDate: effectiveSessionDate }
									: {}),
							},
						}
					: prompt && {
							type: "assign-class-prompt",
							payload: { ...common, promptId: prompt.id },
						};
				if (!action) return;
				const res = await dispatch(action, { skipRefresh: true });

				if (res.kind === "committed" || res.kind === "refreshed") {
					succeededIds.push(cls.id);
					// Lần "Giao lại" sau này là một lượt giao mới.
					deliveryKeysRef.current.delete(cls.id);
					setRegiveClassIds((prev) => prev.filter((id) => id !== cls.id));
					if (res.examLock?.opensAt) heldUntil = res.examLock.opensAt;
					if (test && opensAt && res.examLock === null) {
						warnings.push(
							`Đề không được giữ kín: học viên lớp ${cls.name} đã thấy đề. Nếu chưa muốn mở, bạn thu hồi bộ đề này.`,
						);
					}
					// Lần gửi trước đã tới máy chủ: lớp giữ hạn của lần đó.
					if (test && res.dueAt) {
						const givenDue = fmtDueDisplay(
							vietnamTodayISO(new Date(res.dueAt)),
							res.dueAt,
						);
						if (givenDue !== fmtDueDisplay(due, dueAtIso)) {
							keptEarlierDue = true;
							warnings.push(
								`Lớp ${cls.name} đã nhận bộ đề từ lần gửi trước, hạn ${givenDue}. Muốn đổi hạn, bạn sửa ở trang lớp.`,
							);
						}
					}
					setSelectedClassIds((prev) => prev.filter((id) => id !== cls.id));
				} else if (res.kind === "definite-failure") {
					failures.push({
						classId: cls.id,
						className: cls.name,
						message:
							res.status === 403 || test
								? kernelFailureMessage(res.error)
								: res.reason ||
									"Không giao được — dữ liệu chưa được ghi lên máy chủ.",
					});
				} else {
					failures.push({
						classId: cls.id,
						className: cls.name,
						outcomeUnknown: true,
						message:
							"Không xác định được kết quả — có thể đã giao trên máy chủ. Hãy tải lại dữ liệu trước khi thử lại.",
					});
				}
			}

			const dueDisplay = fmtDueDisplay(due, dueAtIso);
			const hasUnknownOutcome = failures.some((f) => f.outcomeUnknown === true);
			let refreshOk = true;
			// Bộ đề bị từ chối thường vì dữ liệu đã đổi: tải lại để sửa cho đúng.
			if (succeededIds.length > 0 || hasUnknownOutcome || test) {
				refreshOk = await refresh();
			}
			for (const warning of warnings) toast.warning(warning);

			if (failures.length === 0 && refreshOk) {
				toast.success(
					`Đã giao “${title}” cho ${succeededIds.length} lớp${keptEarlierDue ? "" : ` · hạn ${dueDisplay}`}${heldUntil ? `. Đề tự mở lúc ${fmtExamOpening(heldUntil)}` : ""}`,
				);
				onAssigned(succeededIds.length, dueDisplay);
				onClose();
				return;
			}

			setFailedEntries(failures);
			if ((succeededIds.length > 0 || hasUnknownOutcome) && !refreshOk) {
				pendingSyncMetaRef.current =
					succeededIds.length > 0
						? {
								count: succeededIds.length,
								dueDisplay,
							}
						: null;
				setSyncPendingNotice(true);
			} else if (succeededIds.length > 0) {
				toast.info(
					`Đã giao cho ${succeededIds.length} lớp; ${failures.length} lớp chưa hoàn tất.`,
				);
			}
		} finally {
			setSaving(false);
		}
	}

	if (!prompt && !test) return null;

	return (
		<Modal
			open={open}
			onClose={handleRequestClose}
			title={test ? "Giao bộ đề cho lớp" : "Giao đề cho lớp"}
			description={title}
			scrollableBody
			footer={
				<div className="flex w-full items-center justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={handleRequestClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button
						type="button"
						onClick={handleSubmit}
						disabled={saving || syncPendingNotice || testBlocked}
					>
						{saving ? "Đang giao…" : test ? "Giao bộ đề" : "Giao đề"}
					</Button>
				</div>
			}
		>
			{test && (
				<section aria-label="Các phần sẽ giao" className="grid gap-2">
					{parts.length > 0 && (
						<ol className="divide-y divide-border rounded-md border border-border">
							{parts.map((part) => (
								<li
									key={part.promptId}
									className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm"
								>
									<span className="min-w-0 break-words">
										<span className="text-muted-foreground">
											{part.label}:{" "}
										</span>
										{part.title}
									</span>
									{!part.ready && (
										<PromptStatusBadge tone="draft" label="Chưa sẵn sàng" />
									)}
								</li>
							))}
						</ol>
					)}
					{testBlocked && (
						<p role="alert" className="text-destructive text-sm">
							{parts.length === 0
								? "Bộ đề chưa có phần nào. Mở bộ đề để thêm phần trước khi giao."
								: `Chưa giao được: ${unreadyParts.map((part) => part.label).join(", ")} chưa sẵn sàng. Mở bộ đề, chuyển các đề đó sang “Sẵn sàng giao” rồi giao lại.`}
						</p>
					)}
					<ul className="list-disc space-y-1 pl-5 text-muted-foreground text-xs leading-relaxed">
						<li>
							Học viên làm và nộp từng phần; mỗi phần có điểm riêng, không có
							điểm tổng.
						</li>
						{test.timeLimitSeconds !== null && (
							<li>
								{`Thời gian ${formatTimeLimit(test.timeLimitSeconds)} của bộ đề chưa được áp dụng: học viên làm bài không bị tính giờ.`}
							</li>
						)}
						{test.skill !== ASSIGNMENT_TEST_OTHER_SKILL && parts.length > 1 && (
							<li>Mỗi phần đánh số câu lại từ 1.</li>
						)}
					</ul>
				</section>
			)}

			{errorEntries.length > 1 && (
				<div
					ref={errSummaryRef}
					role="alert"
					tabIndex={-1}
					className="rounded-md border border-destructive bg-destructive/10 p-3 text-destructive text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					<p className="font-medium">
						Cần sửa {errorEntries.length} mục trước khi giao:
					</p>
					<ul className="mt-1 list-disc pl-5 text-xs">
						{errorEntries.map((entry) => (
							<li key={entry.key}>
								<button
									type="button"
									onClick={() => focusField(entry.key)}
									className="underline underline-offset-2"
								>
									{entry.message}
								</button>
							</li>
						))}
					</ul>
				</div>
			)}

			{syncPendingNotice && (
				<div
					role="alert"
					className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn bg-warn/10 p-3 text-foreground text-xs"
				>
					<span>
						Kết quả gửi chưa được đồng bộ với danh sách mới nhất. Hãy tải lại dữ
						liệu trước khi thao tác tiếp để tránh giao trùng.
					</span>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handleRetrySync}
						disabled={saving}
					>
						Tải lại dữ liệu
					</Button>
				</div>
			)}

			{failedEntries.length > 0 && (
				<div
					role="alert"
					className="rounded-md border border-destructive bg-destructive/10 p-3 text-destructive text-xs"
				>
					<p className="font-semibold">
						Có {failedEntries.length} lớp chưa giao được:
					</p>
					<ul className="mt-1 list-disc space-y-0.5 pl-4">
						{failedEntries.map((entry) => (
							<li key={entry.classId}>
								<strong>{entry.className}:</strong> {entry.message}
							</li>
						))}
					</ul>
				</div>
			)}

			<fieldset ref={classListRef} className="min-w-0 border-0 p-0">
				<legend className="mb-2 block font-semibold text-foreground text-sm">
					Lớp nhận đề <span className="text-destructive">*</span>
				</legend>
				{classRows.length === 0 ? (
					<p className="rounded-md border border-border border-dashed p-4 text-center text-muted-foreground text-sm">
						Chưa có lớp học nào.
					</p>
				) : (
					<div className="grid gap-2">
						{classRows.map(
							({ cls, disabled, subtitle, canRegive, repeatNote }) => {
								const checked = validSelectedIds.includes(cls.id);
								return (
									<div key={cls.id} className="grid gap-1.5">
										<label
											className={cn(
												"flex min-h-14 cursor-pointer items-center gap-3 rounded-md border p-3 transition-colors",
												disabled
													? "cursor-not-allowed border-border bg-muted text-muted-foreground"
													: checked
														? "border-primary bg-muted ring-1 ring-primary"
														: "border-border bg-card hover:border-input",
											)}
										>
											<input
												id={`assign-class-${cls.id}`}
												type="checkbox"
												checked={checked}
												disabled={disabled || saving}
												onChange={(e) =>
													handleToggleClass(cls.id, e.target.checked)
												}
												className="size-4 shrink-0 accent-primary"
											/>
											<span className="min-w-0 flex-1">
												<span className="block truncate font-medium text-sm">
													{cls.name}
												</span>
												<span className="block text-muted-foreground text-xs">
													{subtitle}
												</span>
												{repeatNote && !disabled && (
													<span className="mt-0.5 block text-warn text-xs">
														{repeatNote}
													</span>
												)}
											</span>
										</label>
										{canRegive && (
											<Button
												type="button"
												variant="ghost"
												size="sm"
												disabled={saving}
												aria-label={`Giao lại cho ${cls.name}`}
												className="justify-self-end"
												onClick={() => handleRegive(cls.id)}
											>
												Giao lại
											</Button>
										)}
									</div>
								);
							},
						)}
					</div>
				)}
				{showClassErr && (
					<p role="alert" className="mt-1.5 text-destructive text-xs">
						{errors.class}
					</p>
				)}
			</fieldset>

			<AssignSessionField
				sessions={sessions}
				value={effectiveSessionDate}
				opensAt={opensAt}
				disabled={saving}
				onChange={handleSessionChange}
			/>
			{test && validSelectedIds.length > 1 && (
				<p className="text-muted-foreground text-xs">
					Giao cho nhiều lớp cùng lúc thì học viên thấy bộ đề ngay. Muốn gắn với
					một buổi học hoặc buổi thi, hãy giao cho từng lớp.
				</p>
			)}

			<div className="grid gap-2">
				<span className="font-semibold text-foreground text-sm">
					Hạn nộp <span className="text-destructive">*</span>
				</span>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_132px]">
					<div>
						<label htmlFor="assign-bank-due-date" className="sr-only">
							Ngày hạn nộp
						</label>
						<DatePickerInput
							key={`due-date-${formResetKey}`}
							ref={dueDateRef}
							id="assign-bank-due-date"
							value={due}
							minDateISO={todayVN}
							todayISO={todayVN}
							disabled={saving}
							aria-invalid={showDateErr}
							onChange={(nextIso) => {
								setValidationNowMs(Date.now());
								setDuePreset(null);
								setDue(nextIso);
								setTouched((t) => ({ ...t, date: true }));
							}}
							onInvalidChange={setDueDateInvalid}
							onBlur={() => setTouched((t) => ({ ...t, date: true }))}
						/>
						{showDateErr && (
							<p role="alert" className="mt-1 text-destructive text-xs">
								{errors.date}
							</p>
						)}
					</div>
					<div>
						<label htmlFor="assign-bank-due-time" className="sr-only">
							Giờ hạn nộp
						</label>
						<TimeInput24h
							key={`due-time-${formResetKey}`}
							ref={dueTimeRef}
							id="assign-bank-due-time"
							value={dueTime}
							minTimeHHMM={
								due === todayVN
									? formatVietnamTimeHHMM(effectiveNowMs)
									: undefined
							}
							disabled={saving}
							aria-invalid={showTimeErr}
							onChange={(nextTime) => {
								setValidationNowMs(Date.now());
								setDuePreset(null);
								setDueTime(nextTime);
								setTouched((t) => ({ ...t, time: true }));
							}}
							onInvalidChange={setDueTimeInvalid}
							onBlur={() => setTouched((t) => ({ ...t, time: true }))}
						/>
						{showTimeErr && (
							<p role="alert" className="mt-1 text-destructive text-xs">
								{errors.time}
							</p>
						)}
					</div>
				</div>
				<p className="text-muted-foreground text-xs">
					Ngày theo dd/mm/yyyy, giờ 24h (múi giờ Việt Nam).
				</p>
				<DuePresetChips
					active={duePreset}
					sessionAvailable={sessionDueAvailable}
					disabled={saving}
					onSelect={applyDuePreset}
				/>
			</div>
		</Modal>
	);
}
