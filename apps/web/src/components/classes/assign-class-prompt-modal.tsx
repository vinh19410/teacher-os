import { Link } from "@tanstack/react-router";
import {
	CLASS_ASSIGNMENT_BULK_MAX_PROMPTS,
	classTypeUsesBand,
	writingPartLabel,
} from "@teacher-os/api/contracts";
import { parseSchedule } from "@teacher-os/api/format-schedule";
import {
	extractInlineWordBank,
	parseSpeakingGuidance,
} from "@teacher-os/api/lib/speaking-word-bank";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import {
	formatVietnamTimeHHMM,
	formatViWeekdayDate,
	parseTimeHHMM,
	vietnamDateTimeMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { ClozeStemText } from "@teacher-os/ui/components/assignments/cloze-stem";
import { OptionBankList } from "@teacher-os/ui/components/assignments/option-bank-list";
import { PinOverlay } from "@teacher-os/ui/components/assignments/pin-overlay";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	SpeakingWordBankCard,
	WordBankCard,
} from "@teacher-os/ui/components/assignments/speaking-word-bank-card";
import { ReadingIllustrationFigure } from "@teacher-os/ui/components/quiz/reading-illustration-figure";
import {
	resolveAssignmentImageSrc,
	shouldShowReadingIllustration,
} from "@teacher-os/ui/lib/study-pack-images";
import { Check, ChevronDown, Minus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	isAutoSkill,
	isBankableType,
	isImageBased,
	kindOf,
	partOf,
	qStartOf,
	type SkillId,
	selectedTypeOf,
	skillOf,
} from "@/components/assignments/assignment-presets";
import {
	fmtDue,
	fmtDueDisplay,
} from "@/components/assignments/assignment-status";
import { DuePresetChips } from "@/components/assignments/due-preset-chips";
import { StatusTag } from "@/components/assignments/status-tag";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipFilter } from "@/components/ui/chip-filter";
import {
	DatePickerInput,
	TimeInput24h,
} from "@/components/ui/date-picker-input";
import { inputCls } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tag } from "@/components/ui/tag";
import {
	type DuePresetId,
	defaultDueForSession,
	dueChoiceForPreset,
	nextSessionDue,
} from "@/lib/assignment-due-presets";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { fmtExamOpening } from "@/lib/exam-lock";
import type { AssignmentPrompt, ClassGroup, Student } from "@/lib/mock-data";
import { assignmentPromptAudioUrl } from "@/lib/repos/assignment-audio";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";

const MAX_STUDENTS_PER_ASSIGN = 100;
const CLASS_ASSIGNMENT_LIMIT_PER_CLASS = 200;

export interface AssignedPromptResult {
	promptId: string;
	promptTitle: string;
	promptIds?: string[];
	promptCount?: number;
	studentCount: number;
	assignedId?: string;
	assignedIds?: string[];
	baselineIds: ReadonlySet<string>;
}

export interface AssignClassSessionOption {
	dateISO: string;
	label: string;
	/** Giờ bắt đầu khi là buổi thi: giao trước giờ này thì đề bị ẩn tới lúc đó. */
	examStartMs?: number | null;
}

export interface AssignClassPromptModalProps {
	open: boolean;
	onClose: () => void;
	classGroup: ClassGroup;
	sessions?: readonly AssignClassSessionOption[];
	defaultSessionDate?: string | null;
	onAssigned?: (info: AssignedPromptResult) => void;
	onRequestAddStudent?: () => void;
}

const PICKER_SKILL_OPTIONS = [
	"Tất cả",
	"Writing",
	"Reading",
	"Listening",
	"Speaking",
	"Grammar",
	"Vocabulary",
] as const;

const CHIP_TO_SKILL: Record<string, "all" | SkillId> = {
	"Tất cả": "all",
	Writing: "writing",
	Reading: "reading",
	Listening: "listening",
	Speaking: "speaking",
	Grammar: "grammar",
	Vocabulary: "vocabulary",
};

const SKILL_TO_CHIP: Record<string, string> = {
	all: "Tất cả",
	writing: "Writing",
	reading: "Reading",
	listening: "Listening",
	speaking: "Speaking",
	grammar: "Grammar",
	vocabulary: "Vocabulary",
};

export function AssignClassPromptModal({
	open,
	onClose,
	classGroup,
	sessions = [],
	defaultSessionDate = null,
	onAssigned,
	onRequestAddStudent,
}: AssignClassPromptModalProps) {
	const { data, studentById } = useData();
	const showBand = classTypeUsesBand(classGroup.type);
	const submit = useKernelFormSubmit();
	const resetSubmitRef = useRef(submit.reset);
	resetSubmitRef.current = submit.reset;

	const [validationNowMs, setValidationNowMs] = useState(() => Date.now());
	const effectiveNowMs = Math.max(Date.now(), validationNowMs);
	const todayVN = vietnamTodayISO(new Date(effectiveNowMs));

	const enrolledStudents = useMemo(() => {
		return classGroup.studentIds
			.map(studentById)
			.filter((s): s is Student => s !== undefined);
	}, [classGroup.studentIds, studentById]);
	const enrolledStudentIdSet = useMemo(
		() => new Set(enrolledStudents.map((s) => s.id)),
		[enrolledStudents],
	);

	const classAssignments = useMemo(() => {
		return (data.classAssignments ?? []).filter(
			(ca) => ca.classId === classGroup.id,
		);
	}, [data.classAssignments, classGroup.id]);

	const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([]);
	const [activePreviewPromptId, setActivePreviewPromptId] = useState<
		string | null
	>(null);
	const [showSelectedOnly, setShowSelectedOnly] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [skillFilter, setSkillFilter] = useState<"all" | SkillId>("all");
	const [previewExpanded, setPreviewExpanded] = useState(false);
	const safeDefaultSessionDate =
		defaultSessionDate && sessions.some((s) => s.dateISO === defaultSessionDate)
			? defaultSessionDate
			: "";
	const [initialDue] = useState(() =>
		defaultDueForSession(safeDefaultSessionDate, todayVN),
	);
	const [duePreset, setDuePreset] = useState<DuePresetId | null>(
		initialDue.preset,
	);
	const [due, setDue] = useState<string>(initialDue.date);
	const [dueTime, setDueTime] = useState<string>(initialDue.time);
	const [dueDateInvalid, setDueDateInvalid] = useState(false);
	const [dueTimeInvalid, setDueTimeInvalid] = useState(false);
	const [dueTouched, setDueTouched] = useState(false);
	const [dueTimeTouched, setDueTimeTouched] = useState(false);
	const [formResetKey, setFormResetKey] = useState(0);
	const [selectedSessionDate, setSelectedSessionDate] = useState<string>(
		() => safeDefaultSessionDate,
	);
	const effectiveSessionDate =
		selectedSessionDate &&
		sessions.some((s) => s.dateISO === selectedSessionDate)
			? selectedSessionDate
			: "";
	const sessionExamStartMs = effectiveSessionDate
		? (sessions.find((s) => s.dateISO === effectiveSessionDate)?.examStartMs ??
			null)
		: null;
	/** Khác null: đề giao lúc này sẽ ẩn với học viên tới mốc đó. */
	const examOpensAt =
		sessionExamStartMs !== null && sessionExamStartMs > effectiveNowMs
			? new Date(sessionExamStartMs).toISOString()
			: null;
	const [note, setNote] = useState("");
	const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>(() =>
		enrolledStudents.map((s) => s.id).slice(0, MAX_STUDENTS_PER_ASSIGN),
	);
	const committedAssignRef = useRef<AssignedPromptResult | null>(null);

	// Reset sạch toàn bộ state khi mở lại Modal (false -> true) hoặc đổi lớp khi đang mở
	const wasOpenRef = useRef(open);
	const prevClassIdRef = useRef(classGroup.id);
	useEffect(() => {
		const classChangedWhileOpen =
			open && prevClassIdRef.current !== classGroup.id;
		if ((open && !wasOpenRef.current) || classChangedWhileOpen) {
			const freshNowMs = Date.now();
			const freshTodayVN = vietnamTodayISO(new Date(freshNowMs));
			resetSubmitRef.current();
			committedAssignRef.current = null;
			setValidationNowMs(freshNowMs);
			setSelectedPromptIds([]);
			setActivePreviewPromptId(null);
			setShowSelectedOnly(false);
			setSearchQuery("");
			setSkillFilter("all");
			setPreviewExpanded(false);
			const freshDue = defaultDueForSession(
				safeDefaultSessionDate,
				freshTodayVN,
			);
			setDuePreset(freshDue.preset);
			setDue(freshDue.date);
			setDueTime(freshDue.time);
			setDueDateInvalid(false);
			setDueTimeInvalid(false);
			setDueTouched(false);
			setDueTimeTouched(false);
			setFormResetKey((k) => k + 1);
			setSelectedSessionDate(safeDefaultSessionDate);
			setNote("");
			setSelectedStudentIds(
				enrolledStudents.map((s) => s.id).slice(0, MAX_STUDENTS_PER_ASSIGN),
			);
		}
		wasOpenRef.current = open;
		prevClassIdRef.current = classGroup.id;
	}, [open, classGroup.id, enrolledStudents, safeDefaultSessionDate]);

	const allReadyPrompts = useMemo(() => {
		return (data.assignmentPrompts ?? []).filter((p) => p.status === "ready");
	}, [data.assignmentPrompts]);

	const readyPromptById = useMemo(
		() => new Map(allReadyPrompts.map((p) => [p.id, p])),
		[allReadyPrompts],
	);

	const searchMatchedPrompts = useMemo(() => {
		const query = searchQuery.trim().toLowerCase();
		if (!query) return allReadyPrompts;
		return allReadyPrompts.filter((p) => {
			const titleMatch = p.title.toLowerCase().includes(query);
			const sourceMatch = p.source.toLowerCase().includes(query);
			return titleMatch || sourceMatch;
		});
	}, [allReadyPrompts, searchQuery]);

	const skillCounts = useMemo(() => {
		const counts: Record<string, number> = {
			"Tất cả": searchMatchedPrompts.length,
			Writing: 0,
			Reading: 0,
			Listening: 0,
			Speaking: 0,
			Grammar: 0,
			Vocabulary: 0,
		};
		for (const p of searchMatchedPrompts) {
			const chipLabel = SKILL_TO_CHIP[p.skill ?? "writing"] ?? "Writing";
			counts[chipLabel] = (counts[chipLabel] ?? 0) + 1;
		}
		return counts;
	}, [searchMatchedPrompts]);

	const readyPrompts = useMemo(() => {
		if (skillFilter === "all") return searchMatchedPrompts;
		return searchMatchedPrompts.filter(
			(p) => (p.skill ?? "writing") === skillFilter,
		);
	}, [searchMatchedPrompts, skillFilter]);

	const assignedPromptIds = useMemo(() => {
		return new Set(classAssignments.map((ca) => ca.promptId));
	}, [classAssignments]);

	const visibleSelectedPromptIds = useMemo(
		() =>
			selectedPromptIds
				.filter((id) => readyPromptById.has(id))
				.slice(0, CLASS_ASSIGNMENT_BULK_MAX_PROMPTS),
		[selectedPromptIds, readyPromptById],
	);
	const selectedPromptIdSet = useMemo(
		() => new Set(visibleSelectedPromptIds),
		[visibleSelectedPromptIds],
	);
	const selectedPrompts = useMemo(
		() =>
			visibleSelectedPromptIds
				.map((id) => readyPromptById.get(id))
				.filter((p): p is AssignmentPrompt => p !== undefined),
		[visibleSelectedPromptIds, readyPromptById],
	);
	const activePreviewPrompt = useMemo(() => {
		if (selectedPrompts.length === 0) return null;
		if (
			activePreviewPromptId &&
			selectedPromptIdSet.has(activePreviewPromptId)
		) {
			return readyPromptById.get(activePreviewPromptId) ?? null;
		}
		return selectedPrompts[selectedPrompts.length - 1] ?? null;
	}, [
		selectedPrompts,
		activePreviewPromptId,
		selectedPromptIdSet,
		readyPromptById,
	]);
	const filteredReadyPromptIdSet = useMemo(
		() => new Set(readyPrompts.map((p) => p.id)),
		[readyPrompts],
	);
	const hiddenSelectedCount = useMemo(
		() =>
			selectedPrompts.filter((p) => !filteredReadyPromptIdSet.has(p.id)).length,
		[selectedPrompts, filteredReadyPromptIdSet],
	);
	const displayedPrompts = useMemo(() => {
		if (showSelectedOnly && selectedPrompts.length > 0) {
			return selectedPrompts;
		}
		return readyPrompts;
	}, [showSelectedOnly, selectedPrompts, readyPrompts]);

	const latestAssignmentByPromptId = useMemo(() => {
		const map = new Map<string, (typeof classAssignments)[number]>();
		for (const ca of classAssignments) {
			const prev = map.get(ca.promptId);
			if (!prev || ca.createdAt > prev.createdAt) {
				map.set(ca.promptId, ca);
			}
		}
		return map;
	}, [classAssignments]);
	const reassignedEntries = useMemo(
		() =>
			selectedPrompts
				.map((prompt) => {
					const previous = latestAssignmentByPromptId.get(prompt.id);
					return previous ? { prompt, previous } : null;
				})
				.filter(
					(
						entry,
					): entry is {
						prompt: AssignmentPrompt;
						previous: (typeof classAssignments)[number];
					} => entry !== null,
				),
		[selectedPrompts, latestAssignmentByPromptId],
	);

	// Validation
	const promptOk = selectedPrompts.length > 0;
	const remainingClassSlots = Math.max(
		0,
		CLASS_ASSIGNMENT_LIMIT_PER_CLASS - classAssignments.length,
	);
	const exceedsClassLimit = selectedPrompts.length > remainingClassSlots;
	const atBulkCap = selectedPrompts.length >= CLASS_ASSIGNMENT_BULK_MAX_PROMPTS;
	const dueValidDate =
		!dueDateInvalid && Boolean(due && parseStartDateStrict(due) !== null);
	const dueTimeValid =
		!dueTimeInvalid && Boolean(dueTime && parseTimeHHMM(dueTime) !== null);
	const dueAtMs =
		dueValidDate && dueTimeValid ? vietnamDateTimeMs(due, dueTime) : Number.NaN;
	const dueAtPreviewIso = Number.isFinite(dueAtMs)
		? new Date(dueAtMs).toISOString()
		: null;
	const dueDateNotPast = dueValidDate && due >= todayVN;
	const dueTimeNotPast =
		dueDateNotPast &&
		(due > todayVN ||
			dueTime === "23:59" ||
			(Number.isFinite(dueAtMs) && dueAtMs > effectiveNowMs));
	const dueAfterOpening =
		examOpensAt === null ||
		!Number.isFinite(dueAtMs) ||
		dueAtMs > Date.parse(examOpensAt);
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
						: examOpensAt !== null && dueTimeNotPast && !dueAfterOpening
							? `Hạn nộp phải sau giờ bắt đầu buổi thi (${fmtExamOpening(examOpensAt)}).`
							: null;
	const visibleSelectedStudentIds = useMemo(
		() =>
			selectedStudentIds
				.filter((id) => enrolledStudentIdSet.has(id))
				.slice(0, MAX_STUDENTS_PER_ASSIGN),
		[selectedStudentIds, enrolledStudentIdSet],
	);
	const studentsOk =
		visibleSelectedStudentIds.length > 0 &&
		visibleSelectedStudentIds.length <= MAX_STUDENTS_PER_ASSIGN;
	const maxSelectableCount = Math.min(
		enrolledStudents.length,
		MAX_STUDENTS_PER_ASSIGN,
	);
	const allSelectableSelected =
		maxSelectableCount > 0 &&
		visibleSelectedStudentIds.length === maxSelectableCount;
	const isPartiallySelected =
		visibleSelectedStudentIds.length > 0 && !allSelectableSelected;
	const selectAllRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (selectAllRef.current) {
			selectAllRef.current.indeterminate = isPartiallySelected;
		}
	}, [isPartiallySelected]);
	const willAssignWholeClass =
		allSelectableSelected && enrolledStudents.length <= MAX_STUDENTS_PER_ASSIGN;
	const canSubmit = promptOk && !exceedsClassLimit && dueOk && studentsOk;

	const selectedSummaryTitles = useMemo(() => {
		if (selectedPrompts.length === 0) return "";
		if (selectedPrompts.length === 1) return selectedPrompts[0]?.title ?? "";
		if (selectedPrompts.length === 2) {
			return `${selectedPrompts[0]?.title ?? ""}, ${selectedPrompts[1]?.title ?? ""}`;
		}
		return `${selectedPrompts[0]?.title ?? ""}, ${selectedPrompts[1]?.title ?? ""} và ${selectedPrompts.length - 2} đề khác`;
	}, [selectedPrompts]);

	const actionState = useMemo(() => {
		if (!promptOk) {
			return {
				title: "Chưa chọn đề",
				sub: "Chọn ít nhất một đề sẵn sàng, hạn nộp, rồi chọn học viên.",
			};
		}
		if (exceedsClassLimit) {
			return {
				title: "Vượt giới hạn bài tập của lớp",
				sub:
					remainingClassSlots === 0
						? "Lớp đã đạt tối đa 200 bài tập."
						: `Lớp chỉ còn nhận thêm tối đa ${remainingClassSlots} đề (tối đa 200 bài/lớp).`,
			};
		}
		if (!studentsOk) {
			return {
				title: "Chưa chọn học viên",
				sub: "Giao cho ít nhất một học viên trong lớp này.",
			};
		}
		if (!dueOk) {
			if (dueDateNotPast && dueTimeValid && !dueTimeNotPast) {
				return {
					title: "Giờ hạn nộp đã qua",
					sub: "Chọn giờ sau thời điểm hiện tại hoặc chuyển sang ngày khác.",
				};
			}
			if (!dueAfterOpening) {
				return {
					title: "Hạn nộp trước giờ thi",
					sub: "Học viên chỉ thấy đề khi buổi thi bắt đầu. Chọn hạn sau giờ đó.",
				};
			}
			return {
				title: "Thiếu hoặc sai hạn nộp",
				sub: `Hạn phải từ hôm nay (${fmtDue(todayVN)}) trở đi.`,
			};
		}
		if (selectedPrompts.length === 1) {
			return {
				title: `Giao cho ${visibleSelectedStudentIds.length} học viên`,
				sub: `${selectedSummaryTitles} · hạn ${fmtDueDisplay(due, dueAtPreviewIso)}`,
			};
		}
		return {
			title: `Giao ${selectedPrompts.length} đề cho ${visibleSelectedStudentIds.length} học viên`,
			sub: `${selectedSummaryTitles} · hạn ${fmtDueDisplay(due, dueAtPreviewIso)}`,
		};
	}, [
		promptOk,
		exceedsClassLimit,
		remainingClassSlots,
		studentsOk,
		dueOk,
		dueDateNotPast,
		dueTimeValid,
		dueTimeNotPast,
		dueAfterOpening,
		todayVN,
		visibleSelectedStudentIds.length,
		selectedPrompts.length,
		selectedSummaryTitles,
		due,
		dueAtPreviewIso,
	]);

	function handleRequestClose() {
		if (submit.saving) return;
		onClose();
	}

	function handleTogglePrompt(promptId: string) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		if (selectedPromptIdSet.has(promptId)) {
			const nextIds = visibleSelectedPromptIds.filter((id) => id !== promptId);
			setSelectedPromptIds(nextIds);
			if (nextIds.length === 0) {
				setShowSelectedOnly(false);
			}
			if (activePreviewPrompt?.id === promptId) {
				setActivePreviewPromptId(nextIds[nextIds.length - 1] ?? null);
			}
			setPreviewExpanded(false);
			return;
		}
		if (visibleSelectedPromptIds.length >= CLASS_ASSIGNMENT_BULK_MAX_PROMPTS) {
			return;
		}
		if (visibleSelectedPromptIds.length === 0) {
			setShowSelectedOnly(false);
		}
		setSelectedPromptIds([...visibleSelectedPromptIds, promptId]);
		setActivePreviewPromptId(promptId);
		setPreviewExpanded(false);
	}

	function handleClearSelectedPrompts() {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setSelectedPromptIds([]);
		setActivePreviewPromptId(null);
		setShowSelectedOnly(false);
		setPreviewExpanded(false);
	}

	function handleToggleAllStudents() {
		if (!submit.submitBlocked && submit.error) submit.reset();
		if (allSelectableSelected) {
			setSelectedStudentIds([]);
		} else {
			setSelectedStudentIds(
				enrolledStudents.map((s) => s.id).slice(0, MAX_STUDENTS_PER_ASSIGN),
			);
		}
	}

	function handleStudentToggle(studentId: string, checked: boolean) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		if (checked) {
			setSelectedStudentIds((prev) => {
				const normalized = prev.filter((id) => enrolledStudentIdSet.has(id));
				if (
					normalized.includes(studentId) ||
					normalized.length >= MAX_STUDENTS_PER_ASSIGN
				) {
					return normalized;
				}
				return [...normalized, studentId];
			});
		} else {
			setSelectedStudentIds((prev) => prev.filter((id) => id !== studentId));
		}
	}

	function handleSkillChipChange(opt: string) {
		setShowSelectedOnly(false);
		setSkillFilter(CHIP_TO_SKILL[opt] ?? "all");
	}

	function handleDueChange(nextIso: string) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setDueTouched(true);
		setDuePreset(null);
		setValidationNowMs(Date.now());
		setDue(nextIso);
	}

	function handleSessionChange(nextSessionDate: string) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setSelectedSessionDate(nextSessionDate);
		// Hạn giáo viên đã tự chọn (hoặc đang nhập dở) thì giữ nguyên.
		if (dueTouched || dueTimeTouched || dueDateInvalid || dueTimeInvalid) {
			return;
		}
		const freshNowMs = Date.now();
		const nextDue = defaultDueForSession(
			nextSessionDate,
			vietnamTodayISO(new Date(freshNowMs)),
		);
		setValidationNowMs(freshNowMs);
		setDuePreset(nextDue.preset);
		setDue(nextDue.date);
		setDueTime(nextDue.time);
		setFormResetKey((k) => k + 1);
	}

	function applyDuePreset(preset: DuePresetId) {
		const freshNowMs = Date.now();
		const freshTodayVN = vietnamTodayISO(new Date(freshNowMs));
		const schedule = parseSchedule(classGroup.schedule);
		const choice =
			preset === "session"
				? nextSessionDue(schedule ? [schedule] : [], freshTodayVN, freshNowMs)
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

	function handleDueTimeChange(nextTime: string) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setDueTimeTouched(true);
		setDuePreset(null);
		setValidationNowMs(Date.now());
		setDueTime(nextTime);
	}

	function finishAssignSuccess(info: AssignedPromptResult) {
		const count = info.promptCount ?? 1;
		const assigned =
			count > 1
				? `Đã giao ${count} bài tập cho ${info.studentCount} học viên.`
				: `Đã giao “${info.promptTitle}” cho ${info.studentCount} học viên.`;
		toast.success(
			examOpensAt
				? `${assigned} Học viên sẽ thấy đề lúc ${fmtExamOpening(examOpensAt)}.`
				: assigned,
		);
		onAssigned?.(info);
		onClose();
	}

	async function handleSubmit() {
		const clickNowMs = Date.now();
		setValidationNowMs(clickNowMs);
		const clickTodayVN = vietnamTodayISO(new Date(clickNowMs));
		const clickDateOk = dueValidDate && due >= clickTodayVN;
		const clickTimeOk =
			clickDateOk &&
			dueTimeValid &&
			(due > clickTodayVN ||
				dueTime === "23:59" ||
				(Number.isFinite(dueAtMs) && dueAtMs > clickNowMs));
		if (
			!promptOk ||
			exceedsClassLimit ||
			!studentsOk ||
			!clickTimeOk ||
			!dueAfterOpening ||
			selectedPrompts.length === 0
		) {
			return;
		}

		const firstPrompt = selectedPrompts[0];
		if (!firstPrompt) return;

		committedAssignRef.current = null;
		const assignMeta: AssignedPromptResult = {
			promptId: firstPrompt.id,
			promptTitle: firstPrompt.title,
			promptIds: selectedPrompts.map((p) => p.id),
			promptCount: selectedPrompts.length,
			studentCount: visibleSelectedStudentIds.length,
			// Chụp trước POST để nhận biết bản ghi mới ngay cả khi notifyManager cập nhật chậm 1 nhịp (#717).
			baselineIds: new Set(classAssignments.map((ca) => ca.id)),
		};

		const commonFields = {
			classId: classGroup.id,
			due,
			dueTime,
			...(effectiveSessionDate ? { sessionDate: effectiveSessionDate } : {}),
			note: note.trim(),
			studentIds: visibleSelectedStudentIds,
			targetScope: (willAssignWholeClass ? "class" : "selected") as
				| "class"
				| "selected",
		};

		const result = await submit.run(
			selectedPrompts.length === 1
				? {
						type: "assign-class-prompt",
						payload: {
							...commonFields,
							promptId: firstPrompt.id,
						},
					}
				: {
						type: "assign-class-prompts-bulk",
						payload: {
							...commonFields,
							promptIds: selectedPrompts.map((p) => p.id),
						},
					},
		);

		const assignedId = result
			? result.kind === "refreshed" || result.kind === "committed"
				? (result.id ?? result.ids?.[0])
				: undefined
			: undefined;
		const assignedIds = result
			? result.kind === "refreshed" || result.kind === "committed"
				? (result.ids ?? (result.id ? [result.id] : undefined))
				: undefined
			: undefined;

		if (result?.kind === "refreshed") {
			finishAssignSuccess({
				...assignMeta,
				assignedId,
				assignedIds,
			});
		} else if (result?.kind === "committed") {
			committedAssignRef.current = {
				...assignMeta,
				assignedId,
				assignedIds,
			};
		}
	}

	async function handleReconcile() {
		const pendingCommitted = committedAssignRef.current;
		const reconciled = await submit.reconcile();
		if (!reconciled) return;
		committedAssignRef.current = null;
		if (pendingCommitted) {
			finishAssignSuccess(pendingCommitted);
		}
	}

	const selectedSkillChip = SKILL_TO_CHIP[skillFilter];
	const previewSkillId = activePreviewPrompt
		? (activePreviewPrompt.skill ?? "writing")
		: "writing";
	const previewPartId = activePreviewPrompt
		? (activePreviewPrompt.part ?? activePreviewPrompt.task ?? "task2")
		: "task2";
	const previewPart = activePreviewPrompt
		? partOf(previewSkillId, previewPartId)
		: null;
	const duePreviewText =
		dueValidDate && dueTimeValid ? fmtDueDisplay(due, dueAtPreviewIso) : "—";

	const hasActivePromptFilter =
		searchQuery.trim().length > 0 || skillFilter !== "all";
	const classSchedule = parseSchedule(classGroup.schedule);
	const sessionDueAvailable =
		nextSessionDue(
			classSchedule ? [classSchedule] : [],
			todayVN,
			effectiveNowMs,
		) !== null;

	return (
		<Modal
			open={open}
			onClose={handleRequestClose}
			title={`Giao bài tập · ${classGroup.name}`}
			description="Chọn một hoặc nhiều đề sẵn sàng từ ngân hàng, đặt hạn nộp và chọn học viên nhận bài."
			size="xl"
			scrollableBody
			footer={
				<div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
					<div className="min-w-0 flex-1">
						<strong className="block font-semibold text-foreground text-sm">
							{actionState.title}
						</strong>
						<span className="block truncate text-muted-foreground text-xs">
							{actionState.sub}
						</span>
						{submit.error && (
							<p
								role="alert"
								className="mt-1 font-medium text-destructive text-xs"
							>
								{submit.error}
							</p>
						)}
						{submit.notice && (
							<div className="mt-1">
								<KernelSubmitNotice
									notice={submit.notice}
									onReconcile={handleReconcile}
									disabled={submit.saving}
								/>
							</div>
						)}
					</div>
					<div className="flex shrink-0 items-center justify-end gap-2">
						<Button
							type="button"
							variant="outline"
							onClick={handleRequestClose}
							disabled={submit.saving}
						>
							Huỷ
						</Button>
						<Button
							type="button"
							onClick={handleSubmit}
							disabled={!canSubmit || submit.saving || submit.submitBlocked}
						>
							{submit.saving
								? selectedPrompts.length > 1
									? `Đang giao ${selectedPrompts.length} bài…`
									: "Đang giao…"
								: selectedPrompts.length > 1
									? `Giao ${selectedPrompts.length} bài tập`
									: "Giao bài tập"}
						</Button>
					</div>
				</div>
			}
		>
			<div className="grid gap-6 lg:grid-cols-[1.15fr_1fr] lg:items-start">
				{/* Cột trái: 1. Chọn đề sẵn sàng */}
				<div className="flex min-w-0 flex-col gap-3.5">
					<div className="flex items-center justify-between gap-2">
						<h4 className="font-semibold text-[15px] tracking-tight">
							1. Chọn đề sẵn sàng
						</h4>
						<Link
							to="/assignments/new"
							search={{ classId: classGroup.id }}
							className="rounded-xs font-medium text-primary text-xs outline-none hover:underline focus-visible:shadow-[var(--focus-ring)]"
						>
							+ Tạo đề mới
						</Link>
					</div>

					{/* Ô tìm kiếm đề client-side */}
					<div className="relative">
						<Search
							aria-hidden="true"
							className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
						/>
						<input
							type="text"
							aria-label="Tìm đề sẵn sàng"
							value={searchQuery}
							onChange={(e) => {
								setShowSelectedOnly(false);
								setSearchQuery(e.target.value);
							}}
							placeholder="Tìm theo tên đề hoặc nguồn..."
							className={cn(inputCls, "pr-8 pl-9")}
						/>
						{searchQuery.length > 0 && (
							<button
								type="button"
								aria-label="Xoá từ khoá tìm kiếm"
								onClick={() => {
									setShowSelectedOnly(false);
									setSearchQuery("");
								}}
								className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)]"
							>
								<X aria-hidden="true" className="size-3.5" />
							</button>
						)}
					</div>

					{/* Chip lọc kỹ năng kèm counts aria-hidden */}
					<ChipFilter
						options={[...PICKER_SKILL_OPTIONS]}
						value={selectedSkillChip}
						onChange={handleSkillChipChange}
						ariaLabel="Lọc đề theo kỹ năng"
						counts={skillCounts}
					/>

					{/* Thanh tóm tắt các đề đã chọn (giữ nguyên selector thẻ đề & 1 vùng aria-live bên phải) */}
					{selectedPrompts.length > 0 && (
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
							<span className="font-medium text-foreground tabular-nums">
								{`Đã chọn ${
									selectedPrompts.length >= 15
										? `${selectedPrompts.length}/${CLASS_ASSIGNMENT_BULK_MAX_PROMPTS}`
										: selectedPrompts.length
								} đề`}
								{!showSelectedOnly && hiddenSelectedCount > 0 && (
									<span className="font-normal text-muted-foreground">
										{` · ${hiddenSelectedCount} ngoài bộ lọc`}
									</span>
								)}
							</span>
							<div className="flex flex-wrap items-center gap-2">
								<button
									type="button"
									aria-pressed={showSelectedOnly}
									onClick={() => setShowSelectedOnly((v) => !v)}
									className={cn(
										"rounded-md border px-2 py-1 font-medium text-xs outline-none transition-colors focus-visible:shadow-[var(--focus-ring)]",
										showSelectedOnly
											? "border-primary bg-primary text-primary-foreground"
											: "border-input bg-background text-foreground hover:bg-accent",
									)}
								>
									Chỉ xem đã chọn
								</button>
								<button
									type="button"
									onClick={handleClearSelectedPrompts}
									className="rounded-xs font-medium text-muted-foreground text-xs outline-none hover:text-foreground hover:underline focus-visible:shadow-[var(--focus-ring)]"
								>
									Bỏ chọn hết
								</button>
							</div>
						</div>
					)}

					{/* Danh sách thẻ đề */}
					{displayedPrompts.length === 0 ? (
						<div className="rounded-lg border border-border border-dashed bg-muted/40 p-5 text-center text-muted-foreground text-sm">
							<p>
								{hasActivePromptFilter
									? "Không có đề sẵn sàng khớp bộ lọc."
									: "Chưa có đề sẵn sàng trong ngân hàng."}
							</p>
							{hasActivePromptFilter && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									className="mt-3"
									onClick={() => {
										setShowSelectedOnly(false);
										setSearchQuery("");
										setSkillFilter("all");
									}}
								>
									Xoá bộ lọc tìm kiếm
								</Button>
							)}
						</div>
					) : (
						<fieldset
							aria-label="Chọn đề"
							className="flex max-h-72 min-w-0 flex-col gap-2 overflow-y-auto border-0 p-0.5"
						>
							{displayedPrompts.map((p) => {
								const isSelected = selectedPromptIdSet.has(p.id);
								const isDisabled = !isSelected && atBulkCap;
								const isAlreadyAssigned = assignedPromptIds.has(p.id);
								const skill = skillOf(p.skill ?? "writing");
								const part = partOf(skill.id, p.part ?? p.task);

								return (
									<button
										type="button"
										key={p.id}
										aria-pressed={isSelected}
										disabled={isDisabled}
										onClick={() => handleTogglePrompt(p.id)}
										className={cn(
											"flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
											isDisabled
												? "cursor-not-allowed border-border bg-card text-foreground opacity-50"
												: isSelected
													? "border-primary bg-muted text-foreground ring-1 ring-primary"
													: "border-border bg-card text-foreground hover:bg-accent/60",
										)}
									>
										<span
											aria-hidden="true"
											className={cn(
												"mt-0.5 grid size-5 shrink-0 place-items-center rounded-[4px] border transition-colors",
												isSelected
													? "border-primary bg-primary text-primary-foreground"
													: "border-input bg-background",
											)}
										>
											{isSelected && <Check className="size-3.5" />}
										</span>
										<span className="min-w-0 flex-1">
											<span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5">
												<strong className="min-w-0 break-words font-semibold text-foreground text-sm">
													{p.title}
												</strong>
												<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
													{showBand
														? `${part.label} · Band ${p.band}`
														: part.label}
												</span>
											</span>
											<span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
												<Tag>{skill.name}</Tag>
												{p.writing != null && <Tag>+ Writing</Tag>}
												{isAlreadyAssigned ? (
													<StatusTag tone="used">Đã giao lớp này</StatusTag>
												) : (
													<StatusTag tone="ok">Sẵn sàng</StatusTag>
												)}
												{p.source.trim() && (
													<span className="truncate text-muted-foreground">
														{p.source.trim()}
													</span>
												)}
											</span>
										</span>
									</button>
								);
							})}
						</fieldset>
					)}

					{/* Xem trước đề thu gọn — chỉ hiện khi đã chọn ít nhất 1 đề */}
					{activePreviewPrompt && (
						<div className="flex flex-col gap-2">
							{selectedPrompts.length > 1 && (
								<div className="flex flex-wrap items-center justify-between gap-2">
									<label
										htmlFor="assign-preview-prompt-select"
										className="font-medium text-muted-foreground text-xs"
									>
										{`Đang xem trước (${
											selectedPrompts.findIndex(
												(p) => p.id === activePreviewPrompt.id,
											) + 1
										}/${selectedPrompts.length})`}
									</label>
									<select
										id="assign-preview-prompt-select"
										aria-label="Chọn đề để xem trước"
										value={activePreviewPrompt.id}
										onChange={(e) => {
											setActivePreviewPromptId(e.target.value);
											setPreviewExpanded(false);
										}}
										className={cn(
											inputCls,
											"h-8 w-full min-w-0 max-w-full bg-background py-1 text-xs sm:w-auto",
										)}
									>
										{selectedPrompts.map((p, idx) => (
											<option key={p.id} value={p.id}>
												{`${idx + 1}. ${p.title}`}
											</option>
										))}
									</select>
								</div>
							)}
							<div className="rounded-lg border border-border bg-muted/40 p-3.5">
								<button
									type="button"
									aria-expanded={previewExpanded}
									onClick={() => setPreviewExpanded((v) => !v)}
									className="flex w-full items-center justify-between gap-3 rounded-sm text-left outline-none focus-visible:shadow-[var(--focus-ring)]"
								>
									<span className="min-w-0 flex-1">
										<span className="block text-muted-foreground text-xs">
											Xem trước phía học viên
										</span>
										<span className="mt-0.5 block truncate font-medium text-foreground text-sm">
											{activePreviewPrompt.title}
										</span>
										<span className="mt-0.5 block text-muted-foreground text-xs">
											{previewPart
												? `${previewPart.spec} · hạn ${duePreviewText}`
												: `hạn ${duePreviewText}`}
										</span>
									</span>
									<span className="flex shrink-0 items-center gap-1.5 font-medium text-foreground text-xs">
										<span>{previewExpanded ? "Thu gọn" : "Xem nội dung"}</span>
										<ChevronDown
											aria-hidden="true"
											className={cn(
												"size-4 text-muted-foreground transition-transform duration-150",
												previewExpanded && "rotate-180",
											)}
										/>
									</span>
								</button>
								{previewExpanded && (
									<div className="mt-3 max-h-52 overflow-y-auto border-border border-t pt-3">
										<SelectedPromptPreviewContent
											prompt={activePreviewPrompt}
										/>
									</div>
								)}
							</div>
						</div>
					)}

					<p className="text-muted-foreground text-xs">
						Bản nháp không hiện ở đây. Hoàn thiện đề trong ngân hàng rồi mới
						giao.
					</p>
				</div>

				{/* Cột phải: 2. Hạn nộp & học viên */}
				<div className="flex min-w-0 flex-col gap-4">
					<h4 className="font-semibold text-[15px] tracking-tight">
						2. Hạn nộp & học viên
					</h4>

					{/* Ngày & giờ hạn nộp (#572, #983) */}
					<div className="flex flex-col gap-2">
						<DuePresetChips
							active={duePreset}
							sessionAvailable={sessionDueAvailable}
							disabled={submit.saving}
							onSelect={applyDuePreset}
						/>
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor="assignment-due-input"
									className="font-medium text-foreground text-xs"
								>
									Ngày hạn nộp <span className="text-destructive">*</span>
								</label>
								<DatePickerInput
									key={`due-date-${formResetKey}`}
									id="assignment-due-input"
									required
									minDateISO={todayVN}
									todayISO={todayVN}
									value={due}
									onChange={handleDueChange}
									onInvalidChange={setDueDateInvalid}
									aria-invalid={
										dueDateInvalid ||
										dueDateMissing ||
										(dueValidDate && !dueDateNotPast)
									}
									aria-describedby={
										dueErrorMsg || dueOk ? "assignment-due-feedback" : undefined
									}
								/>
							</div>
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor="assignment-due-time-input"
									className="font-medium text-foreground text-xs"
								>
									Giờ hạn nộp <span className="text-destructive">*</span>
								</label>
								<TimeInput24h
									key={`due-time-${formResetKey}`}
									id="assignment-due-time-input"
									required
									value={dueTime}
									minTimeHHMM={
										due === todayVN
											? formatVietnamTimeHHMM(effectiveNowMs)
											: undefined
									}
									onChange={handleDueTimeChange}
									onInvalidChange={setDueTimeInvalid}
									aria-invalid={
										dueTimeInvalid ||
										dueTimeMissing ||
										(dueDateNotPast && dueTimeValid && !dueTimeNotPast)
									}
									aria-describedby={
										dueErrorMsg || dueOk ? "assignment-due-feedback" : undefined
									}
								/>
							</div>
						</div>
						{dueErrorMsg ? (
							<p
								id="assignment-due-feedback"
								aria-live="polite"
								className="font-medium text-destructive text-xs"
							>
								{dueErrorMsg}
							</p>
						) : dueOk ? (
							<p
								id="assignment-due-feedback"
								data-testid="assignment-due-preview"
								className="text-muted-foreground text-xs"
							>
								Đã hiểu:{" "}
								<strong className="font-medium text-foreground">
									{formatViWeekdayDate(due)} lúc {dueTime}
								</strong>{" "}
								(giờ Việt Nam)
							</p>
						) : null}
					</div>

					{/* Cảnh báo giao lại đề đã giao cho lớp */}
					{reassignedEntries.length > 0 && (
						<div className="rounded-md border border-warn/40 bg-warn-soft p-3 text-foreground text-xs leading-relaxed">
							{selectedPrompts.length === 1 && reassignedEntries[0]
								? `Đề này đã giao lớp này, hạn ${fmtDueDisplay(reassignedEntries[0].previous.due, reassignedEntries[0].previous.dueAt)}. Giao lại sẽ thêm lượt mới cho học viên đã chọn.`
								: reassignedEntries.length === 1 && reassignedEntries[0]
									? `Đề “${reassignedEntries[0].prompt.title}” đã giao lớp này, hạn ${fmtDueDisplay(reassignedEntries[0].previous.due, reassignedEntries[0].previous.dueAt)}. Giao lại sẽ thêm lượt mới cho học viên đã chọn.`
									: `${reassignedEntries.length} đề đã chọn từng được giao lớp này (${reassignedEntries
											.slice(0, 2)
											.map((e) => e.prompt.title)
											.join(", ")}${
											reassignedEntries.length > 2
												? ` và +${reassignedEntries.length - 2} đề khác`
												: ""
										}). Giao lại sẽ thêm lượt mới cho học viên đã chọn.`}
						</div>
					)}

					{/* Gắn với buổi học cụ thể (không bắt buộc) */}
					{sessions.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<label
								htmlFor="assignment-session-select"
								className="font-medium text-foreground text-xs"
							>
								Gắn với buổi học (không bắt buộc)
							</label>
							<select
								id="assignment-session-select"
								value={effectiveSessionDate}
								onChange={(e) => handleSessionChange(e.target.value)}
								aria-describedby={
									examOpensAt ? "assignment-exam-lock-note" : undefined
								}
								className={cn(inputCls, "bg-background")}
							>
								<option value="">
									Không gắn buổi cụ thể (chỉ hiện ở mục Bài tập)
								</option>
								{sessions.map((s) => (
									<option key={s.dateISO} value={s.dateISO}>
										{s.label}
									</option>
								))}
							</select>
							{examOpensAt && (
								<p
									id="assignment-exam-lock-note"
									data-testid="assign-exam-lock-note"
									className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-foreground text-xs leading-relaxed"
								>
									{`Đây là buổi thi. Đề được giữ kín và tự mở lúc ${fmtExamOpening(examOpensAt)}; học viên cũng nhận thông báo lúc đó. Giao xong bạn vẫn có thể bấm “Mở sớm”.`}
								</p>
							)}
						</div>
					)}

					{/* Lời nhắn cho học viên */}
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="assignment-note-input"
							className="font-medium text-foreground text-xs"
						>
							Nhắn học viên (không bắt buộc)
						</label>
						<textarea
							id="assignment-note-input"
							rows={2}
							value={note}
							onChange={(e) => {
								if (!submit.submitBlocked && submit.error) submit.reset();
								setNote(e.target.value);
							}}
							placeholder="Ví dụ: nộp trước buổi T5, lập dàn ý 4 đoạn."
							className={cn(
								inputCls,
								"h-auto min-h-20 resize-y py-2 leading-[1.5]",
							)}
						/>
					</div>

					{/* Danh sách học viên nhận bài */}
					<fieldset
						aria-labelledby="assignment-students-heading"
						className="flex min-w-0 flex-col gap-2 border-0 p-0"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h4
								id="assignment-students-heading"
								className="font-semibold text-[15px] tracking-tight"
							>
								Học viên nhận bài
							</h4>
							<div
								aria-live="polite"
								aria-atomic="true"
								className="flex flex-wrap items-center gap-1.5"
							>
								<span className="text-muted-foreground text-xs tabular-nums">
									({visibleSelectedStudentIds.length}/{enrolledStudents.length})
								</span>
								{enrolledStudents.length > 0 && (
									<Badge
										data-testid="assign-students-scope-badge"
										variant={
											willAssignWholeClass
												? "default"
												: visibleSelectedStudentIds.length === 0
													? "warn"
													: "outline"
										}
									>
										{willAssignWholeClass
											? "Cả lớp"
											: visibleSelectedStudentIds.length === 0
												? "Chưa chọn"
												: "Chọn lọc"}
									</Badge>
								)}
							</div>
						</div>

						{enrolledStudents.length > MAX_STUDENTS_PER_ASSIGN && (
							<p className="text-muted-foreground text-xs">
								Mỗi lượt giao tối đa 100 học viên.
							</p>
						)}

						{(classGroup.invitedStudentIds?.length ?? 0) > 0 && (
							<div
								data-testid="assign-modal-invited-notice"
								className="rounded-md border border-warn/40 bg-warn-soft p-3 text-foreground text-xs leading-relaxed"
							>
								{willAssignWholeClass
									? `Còn ${classGroup.invitedStudentIds.length} học viên đang chờ xác nhận — sẽ tự nhận bài khi kích hoạt trước hạn nộp.`
									: `Còn ${classGroup.invitedStudentIds.length} học viên đang chờ xác nhận — đang giao chọn lọc nên sẽ không tự nhận bài khi kích hoạt.`}
							</div>
						)}

						{enrolledStudents.length === 0 ? (
							<div className="rounded-lg border border-border border-dashed bg-muted/30 p-4 text-center">
								<p className="text-muted-foreground text-xs">
									Lớp chưa có học viên đang học.
								</p>
								{onRequestAddStudent ? (
									<Button
										type="button"
										variant="outline"
										size="sm"
										className="mt-2.5"
										onClick={onRequestAddStudent}
									>
										+ Thêm học viên vào lớp
									</Button>
								) : (
									<p className="mt-1 text-muted-foreground text-xs">
										Mở lại lớp để thêm học viên trước khi giao bài.
									</p>
								)}
							</div>
						) : (
							<div className="overflow-hidden rounded-lg border border-border bg-card">
								<div className="flex flex-wrap items-center justify-between gap-2 border-border border-b bg-muted/40 px-3">
									<label className="flex min-h-11 flex-1 cursor-pointer select-none items-center gap-3 py-2.5 font-medium text-foreground text-sm">
										<span className="relative inline-flex size-4 shrink-0 items-center justify-center">
											<input
												ref={selectAllRef}
												type="checkbox"
												checked={allSelectableSelected}
												aria-checked={isPartiallySelected ? "mixed" : undefined}
												onChange={handleToggleAllStudents}
												className={cn(
													"size-4 shrink-0 cursor-pointer appearance-none rounded-[4px] border outline-none transition-colors focus-visible:shadow-[var(--focus-ring)] forced-colors:appearance-auto",
													allSelectableSelected || isPartiallySelected
														? "border-primary bg-primary"
														: "border-input bg-background dark:bg-input/30",
												)}
											/>
											{allSelectableSelected ? (
												<Check
													aria-hidden="true"
													className="pointer-events-none absolute size-3 text-primary-foreground forced-colors:hidden"
												/>
											) : isPartiallySelected ? (
												<Minus
													aria-hidden="true"
													className="pointer-events-none absolute size-3 text-primary-foreground forced-colors:hidden"
												/>
											) : null}
										</span>
										<span>Chọn tất cả</span>
									</label>
									<span className="text-muted-foreground text-xs">
										{allSelectableSelected
											? "Bấm để bỏ chọn hết"
											: "Bấm để chọn tất cả"}
									</span>
								</div>
								<div className="flex max-h-52 flex-col divide-y divide-border overflow-y-auto">
									{enrolledStudents.map((s) => {
										const isChecked = visibleSelectedStudentIds.includes(s.id);
										const isDisabled =
											!isChecked &&
											visibleSelectedStudentIds.length >=
												MAX_STUDENTS_PER_ASSIGN;
										return (
											<label
												key={s.id}
												className={cn(
													"flex items-center gap-3 p-3 transition-colors",
													isDisabled
														? "cursor-not-allowed opacity-50"
														: "cursor-pointer hover:bg-muted/50",
												)}
											>
												<span className="relative inline-flex size-4 shrink-0 items-center justify-center">
													<input
														type="checkbox"
														checked={isChecked}
														disabled={isDisabled}
														onChange={(e) =>
															handleStudentToggle(s.id, e.target.checked)
														}
														className={cn(
															"size-4 shrink-0 appearance-none rounded-[4px] border outline-none transition-colors focus-visible:shadow-[var(--focus-ring)] forced-colors:appearance-auto",
															isDisabled
																? "cursor-not-allowed"
																: "cursor-pointer",
															isChecked
																? "border-primary bg-primary"
																: "border-input bg-background dark:bg-input/30",
														)}
													/>
													{isChecked && (
														<Check
															aria-hidden="true"
															className="pointer-events-none absolute size-3 text-primary-foreground forced-colors:hidden"
														/>
													)}
												</span>
												<span aria-hidden="true" className="shrink-0">
													<Avatar text={s.avatar} size="sm" />
												</span>
												<span className="min-w-0 truncate font-medium text-foreground text-sm">
													{s.name}
												</span>
											</label>
										);
									})}
								</div>
							</div>
						)}
					</fieldset>
				</div>
			</div>
		</Modal>
	);
}

/** Nội dung xem trước phía học viên cho đề đang chọn trong Modal. */
function SelectedPromptPreviewContent({
	prompt,
}: {
	prompt: AssignmentPrompt;
}) {
	const skillId = prompt.skill ?? "writing";
	const partId = prompt.part ?? prompt.task ?? "task2";
	const typeId = prompt.type ?? prompt.genre ?? "";
	const type = selectedTypeOf(skillId, partId, typeId);
	const isAuto = isAutoSkill(skillId);
	const isSpeakingPart2 = skillId === "speaking" && partId === "part2";
	const introWordBank = isAuto
		? extractInlineWordBank(prompt.intro ?? "")
		: null;
	const visibleIntro = introWordBank
		? introWordBank.visibleText
		: (prompt.intro ?? "");
	const passageWordBank =
		skillId === "grammar" || skillId === "vocabulary"
			? extractInlineWordBank(prompt.passage ?? "")
			: null;
	const visiblePassage = passageWordBank
		? passageWordBank.visibleText
		: (prompt.passage ?? "");
	const writingPromptWordBank =
		skillId === "writing" ? extractInlineWordBank(prompt.prompt) : null;
	const visibleWritingPrompt = writingPromptWordBank
		? writingPromptWordBank.visibleText
		: prompt.prompt;
	const speakingGuidance =
		skillId === "speaking"
			? parseSpeakingGuidance({
					intro: prompt.intro ?? "",
					note: prompt.note ?? "",
					wordBank: prompt.wordBank,
					hideTeacherAnswerKey: true,
				})
			: null;
	const questions = prompt.questions ?? [];
	const bankTypeId = isBankableType(skillId, typeId)
		? typeId
		: (questions.find((item) => item.type && isBankableType(skillId, item.type))
				?.type ?? null);
	const bankable = bankTypeId !== null;
	const bank = prompt.optionBank ?? [];
	const bankKind = kindOf(bankTypeId ?? typeId);
	const trimmedImageUrl = prompt.imageUrl?.trim() ?? "";
	const resolvedImageUrl = resolveAssignmentImageSrc(trimmedImageUrl);
	const hasValidImage = resolvedImageUrl.length > 0;
	const readingIllustrationUrl = shouldShowReadingIllustration({
		skill: skillId,
		type: typeId,
		questions,
		imageUrl: trimmedImageUrl,
	})
		? trimmedImageUrl
		: "";
	const hasPins = questions.some((item) => item.pin);
	const showPlainImage =
		hasValidImage &&
		!readingIllustrationUrl &&
		!hasPins &&
		((skillId === "reading" && typeId === "diagram") ||
			(skillId === "listening" && typeId === "map"));
	const showPinOverlay =
		hasValidImage && hasPins && isImageBased(skillId, typeId);
	const hasRealAudio = Boolean(prompt.hasAudio || prompt.audioUrl?.trim());

	return (
		<>
			{skillId === "listening" &&
				(hasRealAudio && prompt.id ? (
					<div className="flex flex-col gap-2 rounded-md bg-muted p-2.5 text-xs">
						<span>🔊 {prompt.audioName?.trim() || "Đã đính file nghe"}</span>
						{/* biome-ignore lint/a11y/useMediaCaption: Listening audio preview has no caption track */}
						<audio
							controls
							preload="metadata"
							src={assignmentPromptAudioUrl(prompt.id)}
							aria-label="Bài nghe"
							className="w-full"
						/>
					</div>
				) : prompt.audioName?.trim() ? (
					<p
						role="alert"
						className="rounded-md border border-warn/40 bg-warn-soft p-2.5 text-foreground text-xs"
					>
						🔊 {prompt.audioName.trim()} — File nghe chưa có trên hệ thống.
					</p>
				) : (
					<p className="rounded-md bg-muted p-2.5 text-xs">
						🔊 Chưa đính file nghe
					</p>
				))}

			{(skillId === "reading" ||
				skillId === "grammar" ||
				skillId === "vocabulary") &&
				(readingIllustrationUrl ||
					!isEmptyRichText(
						skillId === "reading" ? (prompt.passage ?? "") : visiblePassage,
					) ||
					(passageWordBank?.chunks.length ?? 0) > 0) && (
					<>
						{readingIllustrationUrl && (
							<ReadingIllustrationFigure
								imageUrl={readingIllustrationUrl}
								alt="Hình minh hoạ bài đọc"
								className="mt-2"
							/>
						)}
						{!isEmptyRichText(
							skillId === "reading" ? (prompt.passage ?? "") : visiblePassage,
						) && (
							<RichTextBody
								text={
									skillId === "reading"
										? (prompt.passage ?? "")
										: visiblePassage
								}
								className="mt-2 text-foreground text-sm leading-[1.55]"
							/>
						)}
						{passageWordBank && passageWordBank.chunks.length > 0 && (
							<WordBankCard
								chunks={passageWordBank.chunks}
								subtitle={passageWordBank.subtitle || undefined}
								className="mt-2"
							/>
						)}
					</>
				)}

			{showPlainImage && (
				<img
					src={resolvedImageUrl}
					alt={
						skillId === "reading"
							? "Ảnh biểu đồ đề Reading"
							: "Ảnh bản đồ đề Listening"
					}
					className="mt-2 max-h-48 rounded-md border border-border"
					referrerPolicy="no-referrer"
					loading="lazy"
				/>
			)}

			{showPinOverlay && (
				<div className="mt-2">
					<PinOverlay
						imageUrl={resolvedImageUrl}
						items={questions}
						qStart={qStartOf(skillId, partId)}
					/>
				</div>
			)}

			{isAuto && (
				<div className="mt-2 flex flex-col gap-2">
					<p className="font-medium text-foreground text-xs">
						{prompt.writing != null ? "Phần 1 · " : ""}
						{questions.length} câu hỏi
						{type ? ` · ${type.label}` : ""}
					</p>
					{!isEmptyRichText(visibleIntro) && (
						<RichTextBody
							text={visibleIntro}
							className="text-muted-foreground text-xs"
						/>
					)}
					{introWordBank && introWordBank.chunks.length > 0 && (
						<WordBankCard
							chunks={introWordBank.chunks}
							subtitle={introWordBank.subtitle || undefined}
						/>
					)}
					{bankable && (
						<div>
							<OptionBankList bank={bank} kind={bankKind} />
						</div>
					)}
					{questions.map((item, index) => {
						const qNumber = qStartOf(skillId, partId) + index;
						return (
							<div key={`${qNumber}-${item.stem}`} className="text-sm">
								<strong>{qNumber}.</strong>{" "}
								{item.stem.trim() ? (
									<ClozeStemText
										stem={item.stem}
										answer={item.answer}
										typeId={item.type ?? typeId}
										number={qNumber}
									/>
								) : (
									"Câu hỏi sẽ hiện ở đây."
								)}
								{item.opts?.map((option, optionIndex) => (
									<div
										key={`${qNumber}-opt-${optionIndex}-${option}`}
										className="ml-5 text-muted-foreground"
									>
										{String.fromCharCode(65 + optionIndex)} {option}
									</div>
								))}
							</div>
						);
					})}
				</div>
			)}

			{speakingGuidance &&
				(!isEmptyRichText(speakingGuidance.visibleIntro) ||
					!isEmptyRichText(speakingGuidance.visibleNote) ||
					speakingGuidance.chunks.length > 0) && (
					<div className="mt-2 flex flex-col gap-2.5">
						{!isEmptyRichText(speakingGuidance.visibleIntro) && (
							<RichTextBody
								text={speakingGuidance.visibleIntro}
								className="text-muted-foreground text-xs"
							/>
						)}
						{!isEmptyRichText(speakingGuidance.visibleNote) && (
							<RichTextBody
								text={speakingGuidance.visibleNote}
								className="text-muted-foreground text-xs"
							/>
						)}
						{speakingGuidance.chunks.length > 0 && (
							<SpeakingWordBankCard
								chunks={speakingGuidance.chunks}
								title={speakingGuidance.title}
								subtitle={speakingGuidance.subtitle || undefined}
							/>
						)}
					</div>
				)}

			{isSpeakingPart2 && (
				<div className="mt-2 text-foreground text-sm">
					<p>Describe {prompt.cueTopic || "the topic"}.</p>
					<p className="mt-1.5 font-medium">You should say:</p>
					<ul className="ml-5 list-disc">
						{(prompt.cuePoints ?? "")
							.split("\n")
							.filter(Boolean)
							.map((point, idx) => (
								<li key={`${idx}-${point}`}>{point}</li>
							))}
					</ul>
				</div>
			)}

			{!isAuto && !isSpeakingPart2 && (
				<>
					{!isEmptyRichText(
						skillId === "writing" ? visibleWritingPrompt : prompt.prompt,
					) && (
						<RichTextBody
							text={
								skillId === "writing" ? visibleWritingPrompt : prompt.prompt
							}
							legacyWhitespace="pre-wrap"
							className="mt-2 text-foreground text-sm leading-[1.55]"
						/>
					)}
					{writingPromptWordBank && writingPromptWordBank.chunks.length > 0 && (
						<WordBankCard
							chunks={writingPromptWordBank.chunks}
							subtitle={writingPromptWordBank.subtitle || undefined}
							className="mt-2"
						/>
					)}
				</>
			)}

			{prompt.writing != null && (
				<div className="mt-3 border-border border-t pt-2.5 text-sm">
					<p className="font-medium text-foreground text-xs">
						Phần 2 · Writing ({writingPartLabel(prompt.writing.part)})
					</p>
					{!isEmptyRichText(prompt.writing.prompt) && (
						<RichTextBody
							text={prompt.writing.prompt}
							className="mt-1 text-foreground text-sm leading-[1.55]"
						/>
					)}
				</div>
			)}
		</>
	);
}
