import { QueryClientContext } from "@tanstack/react-query";
import {
	type ClassType,
	classTypeUsesBand,
	type KernelClassRow,
	type KernelSnapshot,
	normalizeClassLevel,
} from "@teacher-os/api/contracts";
import {
	type FormEvent,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { TemplatePicker } from "@/components/syllabus/template-picker";
import { Button } from "@/components/ui/button";
import { ChipMulti } from "@/components/ui/chip-multi";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
	DatePickerInput,
	TimeInput24h,
} from "@/components/ui/date-picker-input";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import {
	formatDateInputValue,
	getTomorrowDateInputValue,
	isFutureDateInputValue,
} from "@/lib/date-input";
import { parseVndAmount } from "@/lib/format-currency";
import { addMinutes } from "@/lib/format-schedule";
import { PORTAL } from "@/lib/portal";
import { kernelQueryKey } from "@/lib/repos/kernel";
import { useClasses } from "@/lib/repos/use-classes";
import { useTemplates } from "@/lib/repos/use-syllabus";
import { findScheduleConflicts } from "@/lib/schedule-conflicts";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import {
	CLASS_TYPE_OPTIONS,
	DAY_OPTIONS,
	LEVEL_OPTIONS,
	MODE_OPTIONS,
	parseValidSessionsTotal,
	SESSION_PRESETS,
	SKILL_OPTIONS,
	sessionsFromTemplate,
	skillsFromTemplate,
} from "./class-form-helpers";
import {
	type ClassCreateAttempt,
	CreatedClassCheck,
	findCreatedClass,
} from "./created-class-check";
import { KernelSubmitNotice } from "./kernel-submit-notice";
import { ScheduleConflictBanner } from "./schedule-conflict-banner";

export { sessionsFromTemplate, skillsFromTemplate };

const SESSION_MINUTES = SESSION_PRESETS.durationMinutes;
const DEFAULT_START = SESSION_PRESETS.defaultStart;
const DEFAULT_END = SESSION_PRESETS.defaultEnd;

export function AddClassModal({
	open,
	onClose,
	extraFields,
	onCreated,
}: {
	open: boolean;
	onClose: () => void;
	/** Phần khai thêm của nơi gọi, nằm ngay trên hàng nút. */
	extraFields?: ReactNode;
	/**
	 * Lớp đã có trên máy chủ và form đã đóng. Có hàm này thì form chỉ đóng khi
	 * biết chắc lớp nào vừa được tạo, để nơi gọi làm tiếp trên đúng lớp đó.
	 */
	onCreated?: (created: { id: string; name: string }) => void;
}) {
	const templates = useTemplates();
	const [name, setName] = useState("");
	const [level, setLevel] = useState("Band 7.0");
	const [classType, setClassType] = useState<ClassType>("ielts");
	const [skills, setSkills] = useState<string[]>([]);
	const [mode, setMode] = useState("Online");
	const [templateId, setTemplateId] = useState("");
	const [days, setDays] = useState<number[]>([]);
	const [startTime, setStartTime] = useState<string>(DEFAULT_START);
	const [endTime, setEndTime] = useState<string>(DEFAULT_END);
	const [endTouched, setEndTouched] = useState(false);
	const [total, setTotal] = useState("12");
	const [fee, setFee] = useState("");
	const [startDate, setStartDate] = useState(getTomorrowDateInputValue);
	const [startTimeInvalid, setStartTimeInvalid] = useState(false);
	const [endTimeInvalid, setEndTimeInvalid] = useState(false);
	const [startDateInvalid, setStartDateInvalid] = useState(false);
	const [showFieldErrors, setShowFieldErrors] = useState(false);
	const todayLocalISO = formatDateInputValue(new Date());
	const minimumStartDate = getTomorrowDateInputValue();
	const { saving, error, setError, notice, submitBlocked, run, reconcile } =
		useKernelFormSubmit();

	const queryClient = useContext(QueryClientContext);
	/** Lượt tạo vừa gửi, để nhận ra lớp mới khi câu trả lời bị mất. */
	const attemptRef = useRef<{
		payload: ClassCreateAttempt;
		knownIds: ReadonlySet<string>;
		id?: string;
	} | null>(null);
	const submitRef = useRef<HTMLButtonElement>(null);
	/** Các lớp trùng tên mà chưa chắc là lớp vừa tạo, đang chờ người dùng xác nhận. */
	const [unsure, setUnsure] = useState<KernelClassRow[]>([]);
	const snapshotNow = () =>
		queryClient?.getQueryData<KernelSnapshot>(kernelQueryKey);

	useEffect(() => {
		setStartTimeInvalid(false);
		setEndTimeInvalid(false);
		setStartDateInvalid(false);
		if (!open) {
			setUnsure([]);
			setShowFieldErrors(false);
			return;
		}
		setStartDate((current) =>
			isFutureDateInputValue(current) ? current : minimumStartDate,
		);
	}, [minimumStartDate, open]);

	// #315: cảnh báo realtime khi lịch chọn trùng lớp đang chạy — không chặn
	// submit (giáo viên có thể cố ý dạy song song). Ẩn khi saving/notice để
	// khỏi tự cảnh báo chính lớp vừa tạo trong optimistic store.
	const { classes } = useClasses();
	// Parse như path submit (issue #105): draft sai schema không đóng góp run
	// window và không đưa vào skeletonOf một total không chặn (trục draft;
	// trục stored class đã clamp trong helper theo precedent class-sessions).
	const draftTotal = parseValidSessionsTotal(total) ?? 0;
	const scheduleConflicts = useMemo(
		() =>
			findScheduleConflicts(
				{
					days,
					start: startTime,
					end: endTime,
					startDate,
					sessionsTotal: draftTotal,
				},
				classes,
			),
		[days, startTime, endTime, startDate, draftTotal, classes],
	);
	const showScheduleConflicts =
		!saving && !notice && scheduleConflicts.length > 0;

	// Mục đã base theo syllabus thì view-only: điều kiện khóa trùng
	// điều kiện auto-fill trong changeTemplateId — khóa đúng khi giá trị
	// đang do syllabus quyết định.
	const selectedTemplate = templates.find((item) => item.id === templateId);
	const skillsLocked = Boolean(
		selectedTemplate && selectedTemplate.skills.length > 0,
	);
	const sessionsLocked = Boolean(
		selectedTemplate && sessionsFromTemplate(selectedTemplate.modules) > 0,
	);

	function resetForm() {
		setName("");
		setLevel("Band 7.0");
		setClassType("ielts");
		setSkills([]);
		setMode("Online");
		setTemplateId("");
		setDays([]);
		setStartTime(DEFAULT_START);
		setEndTime(DEFAULT_END);
		setEndTouched(false);
		setTotal("12");
		setStartDate(getTomorrowDateInputValue());
		setStartTimeInvalid(false);
		setEndTimeInvalid(false);
		setStartDateInvalid(false);
		setFee("");
		setShowFieldErrors(false);
	}

	function collectFieldErrors(): {
		name?: string;
		skills?: string;
		days?: string;
		time?: string;
		startDate?: string;
		total?: string;
		fee?: string;
	} {
		const next: {
			name?: string;
			skills?: string;
			days?: string;
			time?: string;
			startDate?: string;
			total?: string;
			fee?: string;
		} = {};
		if (!name.trim()) next.name = "Vui lòng nhập tên lớp.";
		if (classType === "ielts" && skills.length === 0) {
			next.skills = "Chọn ít nhất một kỹ năng.";
		}
		if (days.length === 0) next.days = "Chọn ít nhất một ngày học.";
		if (!startTime || !endTime || startTimeInvalid || endTimeInvalid) {
			next.time =
				"Nhập giờ bắt đầu và giờ kết thúc theo định dạng 24 giờ (HH:mm).";
		} else if (endTime <= startTime) {
			next.time = "Giờ kết thúc phải sau giờ bắt đầu.";
		}
		if (startDateInvalid || !isFutureDateInputValue(startDate)) {
			next.startDate = "Vui lòng chọn ngày bắt đầu sau hôm nay.";
		}
		if (templateId.trim() !== "") {
			const parsedTotal = Number.parseInt(total, 10);
			if (
				!Number.isInteger(parsedTotal) ||
				parsedTotal < 1 ||
				parsedTotal > 52
			) {
				next.total = "Tổng số buổi phải từ 1 đến 52.";
			}
		}
		const parsedFee = parseVndAmount(fee);
		if (fee.trim() !== "" && (parsedFee === null || parsedFee < 1)) {
			next.fee = "Học phí phải là số nguyên dương.";
		}
		return next;
	}

	function changeStart(next: string) {
		setStartTime(next);
		if (!endTouched && next) {
			setEndTime(addMinutes(next, SESSION_MINUTES));
			setEndTimeInvalid(false);
		}
	}

	function changeTemplateId(next: string) {
		setTemplateId(next);
		const template = templates.find((item) => item.id === next);
		// Template rỗng hoặc syllabus chưa khai báo kỹ năng: giữ selection tay.
		if (template && template.skills.length > 0) {
			setSkills(skillsFromTemplate(template.skills));
		}
		// Syllabus chưa có buổi nào: giữ số buổi nhập tay.
		const sessions = template ? sessionsFromTemplate(template.modules) : 0;
		if (sessions > 0) {
			setTotal(String(sessions));
		}
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		if (saving || unsure.length > 0) return;
		const fieldErrors = collectFieldErrors();
		if (Object.keys(fieldErrors).length > 0) {
			setShowFieldErrors(true);
			setError(undefined);
			return;
		}
		setShowFieldErrors(false);
		// Mirror of the server cap (classCreateSchema sessionsTotal 1..52).
		const parsedTotal =
			templateId.trim() !== "" ? Number.parseInt(total, 10) : 12;
		const parsedFee = parseVndAmount(fee);
		const payload = {
			name: name.trim(),
			type: classType,
			level: normalizeClassLevel(classType, level),
			skills: classType === "ielts" ? skills : [],
			mode,
			templateId,
			schedule: { days, start: startTime, end: endTime },
			sessionsTotal: parsedTotal,
			startDate: startDate.trim(),
			tuitionFee: fee.trim() === "" ? null : parsedFee,
		};
		attemptRef.current = {
			payload,
			knownIds: new Set(snapshotNow()?.classes.map((cls) => cls.id)),
		};
		const result = await run({
			type: "add-class",
			payload: {
				...payload,
				schedulingMode: templateId.trim() !== "" ? "auto" : "manual",
			},
		});
		if (result?.kind === "refreshed" || result?.kind === "committed") {
			attemptRef.current.id = result.id;
		}
		if (result?.kind !== "refreshed") return;
		if (attemptRef.current.id || !onCreated) finish(attemptRef.current.id);
		else finishWhenFound();
	}

	/** `id` trống: nơi gọi không cần biết lớp nào vừa được tạo. */
	function finish(id: string | undefined) {
		const createdName = attemptRef.current?.payload.name;
		if (onCreated && (!id || !createdName)) {
			setError("Lớp chưa được tạo. Hãy bấm “Tạo lớp” lần nữa.");
			return;
		}
		setUnsure([]);
		resetForm();
		onClose();
		if (id && createdName) onCreated?.({ id, name: createdName });
	}

	async function reconcileAndFinish() {
		if (await reconcile()) finishWhenFound();
	}

	/** Dữ liệu vừa tải lại xong: tìm lớp vừa tạo trong đó, chưa chắc thì hỏi. */
	function finishWhenFound() {
		const attempt = attemptRef.current;
		const snapshot = snapshotNow();
		if (!attempt || attempt.id || !snapshot) {
			finish(attempt?.id);
			return;
		}
		const { match, candidates } = findCreatedClass(
			snapshot,
			attempt.payload,
			attempt.knownIds,
		);
		if (!match && candidates.length > 0) setUnsure(candidates);
		else finish(match?.id);
	}

	const visibleErrors = showFieldErrors ? collectFieldErrors() : {};
	const showBand = classTypeUsesBand(classType);

	return (
		<Modal
			open={open}
			onClose={saving ? () => undefined : onClose}
			title="Tạo lớp mới"
		>
			<form noValidate onSubmit={submit}>
				<Field label="Tên lớp *" error={visibleErrors.name}>
					<Input
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder="VD: IELTS Writing 7.0 — Nhóm tối"
					/>
				</Field>
				<Field label="Loại lớp">
					<ChipMulti
						options={CLASS_TYPE_OPTIONS}
						value={[classType]}
						onChange={(next) => {
							const other = next.find((v) => v !== classType);
							if (other) setClassType(other);
						}}
					/>
				</Field>
				<div
					className={
						showBand
							? "grid grid-cols-2 gap-5 max-app:grid-cols-1"
							: "grid grid-cols-1 gap-5"
					}
				>
					{showBand && (
						<Field label="Trình độ">
							<Select value={level} onChange={(e) => setLevel(e.target.value)}>
								{LEVEL_OPTIONS.map((opt) => (
									<option key={opt} value={opt}>
										{opt}
									</option>
								))}
							</Select>
						</Field>
					)}
					<Field label="Hình thức">
						<Select value={mode} onChange={(e) => setMode(e.target.value)}>
							{MODE_OPTIONS.map((opt) => (
								<option key={opt} value={opt}>
									{opt}
								</option>
							))}
						</Select>
					</Field>
				</div>
				{classType === "ielts" && (
					<Field label="Kỹ năng *" error={visibleErrors.skills}>
						<ChipMulti
							options={SKILL_OPTIONS}
							value={skills}
							onChange={setSkills}
							disabled={skillsLocked}
						/>
					</Field>
				)}
				{/* TemplatePicker dùng chung (issue #394) — allowEmpty cho lớp trống. */}
				<TemplatePicker
					allowEmpty
					templates={templates}
					value={templateId}
					onChange={changeTemplateId}
				/>
				<Field label="Ngày học *" error={visibleErrors.days}>
					<ChipMulti options={DAY_OPTIONS} value={days} onChange={setDays} />
				</Field>
				<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">
					<Field label="Giờ bắt đầu">
						<TimeInput24h
							presets={[]}
							value={startTime}
							onChange={changeStart}
							onInvalidChange={setStartTimeInvalid}
						/>
					</Field>
					<Field label="Giờ kết thúc" error={visibleErrors.time}>
						<TimeInput24h
							presets={[]}
							value={endTime}
							onChange={(next) => {
								setEndTouched(true);
								setEndTime(next);
							}}
							onInvalidChange={setEndTimeInvalid}
						/>
					</Field>
				</div>
				{showScheduleConflicts && (
					<ScheduleConflictBanner conflicts={scheduleConflicts} />
				)}
				<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">
					{templateId.trim() !== "" ? (
						<Field label="Tổng số buổi" error={visibleErrors.total}>
							<Input
								type="number"
								min={1}
								max={52}
								value={total}
								onChange={(e) => setTotal(e.target.value)}
								disabled={sessionsLocked}
							/>
						</Field>
					) : (
						<p className="self-center rounded-md bg-muted p-3 text-muted-foreground text-xs">
							{PORTAL === "center"
								? "Lớp bắt đầu với 0 buổi. Bạn thêm buổi học ở trang lớp sau khi tạo."
								: 'Lớp sẽ bắt đầu với 0 buổi — thêm buổi học thủ công ở tab "Buổi học & luyện tập" sau khi tạo lớp.'}
						</p>
					)}
					<Field label="Học phí / học viên (VND)" error={visibleErrors.fee}>
						<CurrencyInput
							placeholder="Không bắt buộc"
							value={fee}
							onChange={setFee}
						/>
					</Field>
				</div>
				<Field label="Ngày bắt đầu" error={visibleErrors.startDate}>
					<DatePickerInput
						value={startDate}
						minDateISO={minimumStartDate}
						todayISO={todayLocalISO}
						onChange={setStartDate}
						onInvalidChange={setStartDateInvalid}
					/>
				</Field>
				{extraFields}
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
					{unsure.length > 0 && (
						<CreatedClassCheck
							candidates={unsure}
							onPick={(cls) => finish(cls.id)}
							onNone={() => {
								setUnsure([]);
								requestAnimationFrame(() => submitRef.current?.focus());
								setError("Lớp chưa được tạo. Hãy bấm “Tạo lớp” lần nữa.");
							}}
						/>
					)}
				</div>
				<div className="flex justify-end gap-2 border-border border-t border-solid pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={onClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button
						ref={submitRef}
						type="submit"
						size="sm"
						disabled={saving || submitBlocked || unsure.length > 0}
					>
						Tạo lớp
					</Button>
				</div>
			</form>
		</Modal>
	);
}
