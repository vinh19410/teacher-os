import {
	type KernelAbsenceShiftRow,
	type KernelEnrollmentRow,
	type KernelHolidayShiftRow,
	type KernelSessionMeetingRow,
	RECORDING_RETENTION_DAYS,
} from "@teacher-os/api/contracts";
import { WEEKLY_LESSON_DEFAULT_SLUG } from "@teacher-os/api/message-template-contracts";
import { RecordingPlayerModal } from "@teacher-os/ui/components/recording-player-modal";
import {
	ArrowLeft,
	CalendarCog,
	Check,
	Copy,
	ExternalLink,
	Film,
	Link2,
	MessageSquareText,
	Paperclip,
	Scissors,
	Video,
} from "lucide-react";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { AttendanceSummary } from "@/components/class-detail/attendance-summary";
import {
	type OccurrenceActionResult,
	type OccurrenceEditPayload,
	SessionActionsModal,
} from "@/components/class-detail/session-actions-modal";
import { SessionAttendanceModal } from "@/components/class-detail/session-attendance-modal";
import { SessionMaterialsModal } from "@/components/class-detail/session-materials-modal";
import {
	type SessionPickerItem,
	SessionPickerList,
} from "@/components/class-detail/session-picker-list";
import {
	SliceBookModal,
	type SliceSessionOption,
} from "@/components/class-detail/slice-book-modal";
import { LessonKindBadge } from "@/components/syllabus/lesson-kind";
import {
	TemplateComposerModal,
	type TemplateSessionContext,
} from "@/components/templates/template-composer-modal";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Section } from "@/components/ui/section";
import {
	type ClassSession,
	formatSessionDate,
	isSafeHttpsUrl,
	isSessionMissingAttendance,
	resolveClassSessions,
	sessionAttendanceState,
	sessionAttendanceTally,
	sessionLessonInfo,
	sessionListTitle,
	sessionRowTargets,
	sessionStatus,
	sessionStudents,
	sessionTimeRange,
	summarizeClassAbsenceShifts,
} from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import type { KernelAction } from "@/lib/data-actions";
import { shareableSessionAssignments } from "@/lib/exam-lock";
import { lessonDayLabel } from "@/lib/format-schedule";
import { isHttpError } from "@/lib/kernel-load-state";
import type {
	ClassGroup,
	ClassSessionItem,
	Lesson,
	Student,
	Syllabus,
} from "@/lib/mock-data";
import { makeupDateForShift } from "@/lib/repos/holidays";
import type { KernelCommandResult } from "@/lib/repos/kernel";
import { useCanWriteClassMaterials } from "@/lib/repos/materials";
import {
	createClassZoomBulk,
	sessionRecordingVideoUrl,
} from "@/lib/repos/zoom-meeting";
import { buildStudentClassSessionUrl } from "@/lib/student-portal-url";
import type { AssignedWork } from "@/lib/test-delivery";
import { formatDayMonth, todayISOVietnam } from "@/lib/week-grid";
import { isActiveWeeklySession } from "@/lib/weekly-template-context";

const ACTION_LINK_CLASS = buttonVariants({ variant: "outline", size: "sm" });

const COPY_FEEDBACK_DURATION_MS = 2000;

/** Space/Enter must not bubble past a CTA (parity with the roster modal). */
const stopActionKeyPropagation = (e: KeyboardEvent<HTMLElement>) => {
	if (e.key === " " || e.key === "Enter") e.stopPropagation();
};

/**
 * Buổi học của lớp theo kiểu chọn rồi thao tác: danh sách `session-row` chỉ để
 * chọn, mọi nút ghi dữ liệu nằm trong `session-detail` của đúng một buổi nên
 * không thể bấm nhầm sang buổi bên cạnh. Lịch legacy không suy ra được ngày
 * (`sessions === null`) vẫn dùng bảng weekday.
 */
export function ClassSessionsSection({
	cls,
	lessons,
	legacyLessons,
	syllabus,
	studentById,
	run,
	onComplete,
	onCancelOccurrence,
	onSaveEdit,
	isPending,
	busy,
	classSessions,
	holidayShifts = [],
	absenceShifts = [],
	enrollments = [],
	onAddSession,
	onImportSyllabus,
	onDeleteOccurrence,
	sessionMeetings = [],
	canResetZoom = false,
	classAssignments = [],
	onOpenAssignForSession,
	renderSessionAssignments,
	selectedDateISO = null,
	onSelectSession,
	detailOpen = false,
	onCloseDetail,
	attendanceRequested = false,
	onAttendanceClose,
	manageActionInMenu = false,
	onRefresh,
}: {
	cls: ClassGroup;
	/** Class-scoped rows (`classId`), not the student-scoped `classLessons`. */
	lessons: Lesson[];
	/** Student-scoped rows — exactly what the legacy fallback rendered. */
	legacyLessons: Lesson[];
	syllabus: Syllabus | null;
	studentById: (id: string) => Student | undefined;
	run: (
		key: string,
		action: KernelAction,
		successText: string,
	) => Promise<KernelCommandResult>;
	/** #98 threaded write surface — toasts live at the route, not here. */
	onComplete: (dateISO: string) => Promise<OccurrenceActionResult>;
	onCancelOccurrence: (dateISO: string) => Promise<OccurrenceActionResult>;
	onSaveEdit: (
		dateISO: string,
		payload: OccurrenceEditPayload,
	) => Promise<OccurrenceActionResult>;
	classSessions?: ClassSessionItem[];
	/** #665: shift gốc→bù của org (snapshot) — derive badge «Đã dời» cho
	 * bucket manual 0 lesson; optional để caller cũ/test không truyền vẫn chạy. */
	holidayShifts?: KernelHolidayShiftRow[];
	absenceShifts?: readonly KernelAbsenceShiftRow[];
	enrollments?: readonly KernelEnrollmentRow[];
	onAddSession?: () => void;
	onImportSyllabus?: () => void;
	onDeleteOccurrence?: (dateISO: string) => Promise<OccurrenceActionResult>;
	sessionMeetings?: KernelSessionMeetingRow[];
	canResetZoom?: boolean;
	classAssignments?: readonly AssignedWork[];
	onOpenAssignForSession?: (dateISO: string) => void;
	/** Danh sách bài giao gắn với một buổi, đặt trong khung chi tiết buổi đó. */
	renderSessionAssignments?: (dateISO: string) => ReactNode;
	/** Buổi giáo viên đã chọn; `null` = để danh sách tự chọn buổi đáng xem nhất. */
	selectedDateISO?: string | null;
	onSelectSession: (dateISO: string) => void;
	/** Dưới `lg` chỉ hiện một trong hai: danh sách buổi hoặc chi tiết buổi. */
	detailOpen?: boolean;
	onCloseDetail: () => void;
	/** URL yêu cầu mở hộp điểm danh của `selectedDateISO`. */
	attendanceRequested?: boolean;
	/** Báo cho trang khi hộp điểm danh đóng, để bỏ yêu cầu khỏi URL. */
	onAttendanceClose?: () => void;
	/** Nút "Sắp xếp buổi" của trang nằm trong menu "Thêm" chứ không hiện sẵn. */
	manageActionInMenu?: boolean;
	onRefresh?: () => Promise<boolean>;
	isPending: (key: string) => boolean;
	busy: boolean;
}) {
	const canWriteMaterials = useCanWriteClassMaterials();
	const [bulkCreatingZoom, setBulkCreatingZoom] = useState(false);
	const [modalDateISO, setModalDateISO] = useState<string | null>(null);
	// Identity-keyed (N4): a numeric index would dangle once a successful
	// moveDate reorders the chronology under an open dialog.
	const [actionsDateISO, setActionsDateISO] = useState<string | null>(null);
	const [materialsDateISO, setMaterialsDateISO] = useState<string | null>(null);
	const [templateSessionDateISO, setTemplateSessionDateISO] = useState<
		string | null
	>(null);
	const [weeklyTemplateOpen, setWeeklyTemplateOpen] = useState(false);
	const [recordingPlayer, setRecordingPlayer] = useState<{
		dateISO: string;
		title: string;
		subtitle: string;
		expiresAt: string | null;
	} | null>(null);
	const selectedRowRef = useRef<HTMLButtonElement | null>(null);
	const detailTitleRef = useRef<HTMLHeadingElement | null>(null);
	const prevDetailOpenRef = useRef(detailOpen);
	// Trên màn hình nhỏ danh sách và chi tiết thay chỗ nhau: phần tử đang focus
	// biến mất nên phải đưa focus sang phần vừa hiện.
	useEffect(() => {
		if (prevDetailOpenRef.current === detailOpen) return;
		prevDetailOpenRef.current = detailOpen;
		if (!window.matchMedia?.("(max-width: 1023px)").matches) return;
		(detailOpen ? detailTitleRef : selectedRowRef).current?.focus();
	}, [detailOpen]);
	const [bulkSliceOpen, setBulkSliceOpen] = useState(false);
	const [copiedTarget, setCopiedTarget] = useState<{
		classId: string;
		dateISO: string;
	} | null>(null);
	const [copyLiveStatus, setCopyLiveStatus] = useState("");
	const copyResetTimerRef = useRef<number | null>(null);
	const copySeqRef = useRef(0);
	const mountedRef = useRef(true);
	const prevClassIdRef = useRef(cls.id);
	const shownSessionRef = useRef<{ classId: string; dateISO: string } | null>(
		null,
	);

	const clearCopyFeedback = () => {
		copySeqRef.current += 1;
		if (copyResetTimerRef.current !== null) {
			window.clearTimeout(copyResetTimerRef.current);
			copyResetTimerRef.current = null;
		}
		setCopiedTarget(null);
		setCopyLiveStatus("");
	};

	const clearCopyFeedbackRef = useRef(clearCopyFeedback);
	clearCopyFeedbackRef.current = clearCopyFeedback;

	useEffect(() => {
		if (prevClassIdRef.current !== cls.id) {
			prevClassIdRef.current = cls.id;
			clearCopyFeedbackRef.current();
			setTemplateSessionDateISO(null);
			setWeeklyTemplateOpen(false);
		}
	}, [cls.id]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
		};
	}, []);

	async function handleCopySessionLink(dateISO: string, dateLabel: string) {
		const targetClassId = cls.id;
		const url = buildStudentClassSessionUrl(targetClassId, dateISO);
		if (!url) {
			clearCopyFeedback();
			toast.error("Không thể tạo link cho buổi học này.");
			return;
		}
		const clipboard =
			typeof navigator !== "undefined" ? navigator.clipboard : undefined;
		if (!clipboard || typeof clipboard.writeText !== "function") {
			clearCopyFeedback();
			toast.error("Trình duyệt không cho phép sao chép tự động.");
			return;
		}
		copySeqRef.current += 1;
		const seq = copySeqRef.current;
		try {
			await clipboard.writeText(url);
			if (!mountedRef.current || seq !== copySeqRef.current) return;
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
			setCopiedTarget({ classId: targetClassId, dateISO });
			setCopyLiveStatus(`Đã sao chép link buổi ${dateLabel}.`);
			toast.success(`Đã sao chép link buổi ${dateLabel}.`);
			copyResetTimerRef.current = window.setTimeout(() => {
				if (!mountedRef.current || seq !== copySeqRef.current) return;
				setCopiedTarget(null);
				setCopyLiveStatus("");
				copyResetTimerRef.current = null;
			}, COPY_FEEDBACK_DURATION_MS);
		} catch {
			if (!mountedRef.current || seq !== copySeqRef.current) return;
			clearCopyFeedback();
			toast.error("Trình duyệt không cho phép sao chép tự động.");
		}
	}

	// Issue #649 & #697: dùng chung helper resolveClassSessions với modal
	// "Quản lý buổi của lớp" để đồng bộ 100% ánh xạ buổi N ↔ bài N.
	const { sessions, isManual, syllabusLessonCount, effectiveSessionsTotal } =
		resolveClassSessions({
			cls,
			lessons,
			syllabus,
			classSessions,
		});
	// Projection mode: zero real rows for an auto-scheduled class means every displayed
	// session is a schedule projection (display-only).
	const isProjected = !isManual && lessons.length === 0 && sessions !== null;

	const isEmptyAttachedSyllabus =
		sessions === null &&
		Boolean(syllabus) &&
		syllabusLessonCount === 0 &&
		effectiveSessionsTotal === 0 &&
		lessons.length === 0 &&
		(classSessions?.length ?? 0) === 0 &&
		legacyLessons.length === 0;

	if (isEmptyAttachedSyllabus || (sessions !== null && sessions.length === 0)) {
		return (
			<Section title="Buổi học">
				<div className="rounded-lg border border-border border-dashed p-8 text-center">
					<p className="font-semibold text-sm">Chưa có buổi học nào</p>
					<p className="mt-1 text-muted-foreground text-xs">
						{syllabus
							? `Giáo trình của lớp hiện chưa có bài học nào. ${
									manageActionInMenu
										? "Mở menu “Thêm” ở góc trên rồi chọn “Sắp xếp buổi”"
										: "Nhấn “Sắp xếp buổi” ở góc trên"
								} để thêm bài học.`
							: "Lớp chưa có giáo trình mẫu. Bạn có thể thêm buổi học thủ công hoặc nhập buổi từ giáo trình để bắt đầu giảng dạy."}
					</p>
					{!syllabus && (onAddSession || onImportSyllabus) && (
						<div className="mt-4 flex flex-wrap justify-center gap-2">
							{onAddSession && (
								<Button size="sm" onClick={onAddSession}>
									+ Thêm buổi học
								</Button>
							)}
							{onImportSyllabus && (
								<Button variant="outline" size="sm" onClick={onImportSyllabus}>
									Nhập buổi từ giáo trình
								</Button>
							)}
						</div>
					)}
				</div>
			</Section>
		);
	}
	if (sessions === null) {
		return (
			<Section title="Buổi học">
				<div className="overflow-x-auto">
					<DataTable
						headers={["Ngày", "Giờ", "Chủ đề", "Trạng thái"]}
						emptyMessage="Chưa có buổi học nào được ghi nhận."
						rows={legacyLessons.map((l) => ({
							cells: [
								<span key="d" className="text-muted-foreground text-xs">
									{lessonDayLabel(l.day)}
								</span>,
								<span key="t" className="tabular-nums">
									{l.time}
								</span>,
								l.topic,
								l.status === "completed" ? (
									<Badge key="b" variant="success" dot>
										Đã học
									</Badge>
								) : l.status === "cancelled" ? (
									<Badge key="b" variant="danger">
										Đã hủy
									</Badge>
								) : (
									<Badge key="b" variant="accent">
										Sắp tới
									</Badge>
								),
							],
						}))}
					/>
				</div>
				<LegacyMaterialsNote />
			</Section>
		);
	}

	// Date gate anchored to Vietnam time — once per render, never a UTC slice.
	const todayISO = todayISOVietnam();
	// Live session behind the roster modal: re-resolved from the derived list
	// on every render so checked-in rows flip to badges without a snapshot.
	const isPaused = cls.status === "paused";
	const canOpenAttendance = (s: ClassSession) => {
		const status = sessionStatus(s);
		return (
			!isProjected &&
			status !== "cancelled" &&
			status !== "holiday" &&
			s.dateISO <= todayISO &&
			sessionStudents(s).length > 0
		);
	};
	const modalSession =
		sessions.find((s) => s.dateISO === modalDateISO) ??
		(attendanceRequested
			? sessions.find(
					(s) => s.dateISO === selectedDateISO && canOpenAttendance(s),
				)
			: undefined) ??
		null;
	const actionsSession =
		sessions.find((s) => s.dateISO === actionsDateISO) ?? null;
	// Tài liệu gắn theo (lớp, ngày) — chỉ buổi đã có dòng lesson mang `date`
	// (v2). Lớp legacy (date NULL) và buổi dự kiến chưa có buổi thật để gắn.
	const supportsMaterials =
		!isProjected && sessions.every((s) => s.mode === "v2");

	const sliceableSessions: SliceSessionOption[] = supportsMaterials
		? sessions.flatMap((s) => {
				const st = sessionStatus(s);
				const shifted =
					s.rows.length === 0 &&
					makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null;
				const allShiftedAbsent =
					s.rows.length > 0 &&
					s.rows.every(
						(r) => r.status === "absent" && r.attendance === "excused_shift",
					);
				if (
					st === "holiday" ||
					st === "cancelled" ||
					shifted ||
					allShiftedAbsent ||
					s.index <= 0
				) {
					return [];
				}
				const info = sessionLessonInfo(s, syllabus);
				const dateText = formatSessionDate(s.dateISO);
				const topicSuffix = info.title ? ` — ${info.title}` : "";
				return [
					{
						dateISO: s.dateISO,
						index: s.index,
						label: `Buổi ${s.index} · ${dateText}${topicSuffix}`,
						defaultTitle: info.title
							? `Buổi ${s.index} — ${info.title}`
							: `Bài giảng buổi ${s.index} (${dateText})`,
					},
				];
			})
		: [];

	const showSliceBookBtn =
		canWriteMaterials && supportsMaterials && sliceableSessions.length > 0;

	const weeklyEligibleSessions = supportsMaterials
		? sessions.filter(
				(s) =>
					isActiveWeeklySession(s, cls.id, holidayShifts) &&
					s.index > 0 &&
					buildStudentClassSessionUrl(cls.id, s.dateISO) !== null,
			)
		: [];
	const showWeeklyTemplateBtn =
		supportsMaterials && weeklyEligibleSessions.length > 0;

	const meetingByDate = new Map(
		sessionMeetings.filter((m) => m.classId === cls.id).map((m) => [m.date, m]),
	);
	const shiftSummary = summarizeClassAbsenceShifts({
		classId: cls.id,
		absenceShifts,
		enrollments,
	});
	const missingZoomCount =
		cls.mode === "Online" && !(isProjected && cls.schedulingMode === "manual")
			? sessions.filter((s) => {
					if (!s.dateISO) return false;
					const st = sessionStatus(s);
					if (st === "cancelled" || st === "holiday") return false;
					const shiftedHoliday =
						s.rows.length === 0 &&
						makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null;
					if (shiftedHoliday) return false;
					const allShiftedAbsent =
						s.rows.length > 0 &&
						s.rows.every(
							(r) => r.status === "absent" && r.attendance === "excused_shift",
						);
					if (allShiftedAbsent) return false;
					const m = meetingByDate.get(s.dateISO);
					const url = s.zoom || s.rows[0]?.zoom || m?.joinUrl || "";
					return url === "";
				}).length
			: 0;
	const hasMissingZoom = missingZoomCount > 0;

	async function handleBulkCreateZoom() {
		if (bulkCreatingZoom) return;
		setBulkCreatingZoom(true);
		try {
			const res = await createClassZoomBulk(cls.id);
			if (res.created > 0) {
				if (missingZoomCount > res.created) {
					toast.success(
						`Đã tạo ${res.created}/${missingZoomCount} link Zoom cho lớp.`,
					);
				} else {
					toast.success(`Đã tạo ${res.created} link Zoom cho lớp.`);
				}
			} else if (res.failed > 0) {
				toast.error(res.errors[0]?.message ?? "Không tạo được link Zoom.");
			} else {
				toast.info("Các buổi học đã có link Zoom.");
			}
			await onRefresh?.();
		} catch (err) {
			const code = isHttpError(err) ? err.code : undefined;
			if (code === "ZOOM_NOT_CONFIGURED") {
				toast.error(
					"Chưa cấu hình Zoom cho hệ thống. Liên hệ quản trị để thêm ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET.",
				);
			} else {
				toast.error(
					err instanceof Error ? err.message : "Không tạo được Zoom.",
				);
			}
		} finally {
			setBulkCreatingZoom(false);
		}
	}

	const showAddSessionBtn =
		!syllabus && (isManual || lessons.length === 0) && Boolean(onAddSession);
	const sectionHelperText =
		hasMissingZoom && onRefresh && showAddSessionBtn
			? "Tạo link Zoom tự động cấp phòng trực tuyến cho các buổi đã chốt lịch · Thêm buổi thủ công thêm buổi riêng lẻ hoặc phụ đạo ngoài lịch."
			: hasMissingZoom && onRefresh
				? "Tạo link Zoom tự động cấp phòng trực tuyến cho các buổi đã chốt lịch nhưng chưa có link."
				: showAddSessionBtn
					? "Thêm buổi thủ công dùng để thêm một buổi học riêng lẻ hoặc phụ đạo ngoài lịch cố định."
					: null;

	const teachingTotal = sessions.reduce((max, s) => Math.max(max, s.index), 0);
	const isShiftedAway = (s: ClassSession) =>
		s.rows.length === 0 &&
		makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null;

	const pickerItems: SessionPickerItem[] = sessions.map((s) => {
		const status = sessionStatus(s);
		const off = status === "holiday" || isShiftedAway(s);
		const cancelled = status === "cancelled";
		const tally = sessionAttendanceTally(s, todayISO);
		const recorded = tally.marked + tally.absent > 0;
		const missing =
			!isProjected &&
			!isPaused &&
			!off &&
			isSessionMissingAttendance(s, todayISO);
		const total = sessionStudents(s).length - tally.cancelled;
		const group: SessionPickerItem["group"] = missing
			? "unmarked"
			: s.dateISO === todayISO && !isProjected
				? "today"
				: s.dateISO < todayISO || status === "completed"
					? "past"
					: "upcoming";
		return {
			session: s,
			group,
			title: sessionListTitle(sessionLessonInfo(s, syllabus)),
			note: cancelled
				? "Đã hủy"
				: off
					? "Nghỉ lễ"
					: missing
						? "Chưa điểm danh"
						: recorded
							? `${tally.marked}/${total} có mặt`
							: "",
			tone: missing ? "warn" : "muted",
		};
	});
	// Giữ lựa chọn của giáo viên khi buổi đó còn tồn tại; nếu không thì mở buổi
	// đáng xem nhất: hôm nay, buổi vừa qua chưa điểm danh, rồi buổi sắp tới.
	// Buổi mở sẵn cũng được giữ nguyên sau khi ghi: điểm danh xong mà khung tự
	// sang buổi chưa điểm danh kế tiếp thì cú bấm sau sẽ ghi nhầm buổi.
	const shownDateISO =
		shownSessionRef.current?.classId === cls.id
			? shownSessionRef.current.dateISO
			: null;
	const itemOf = (dateISO: string | null) =>
		pickerItems.find((item) => item.session.dateISO === dateISO);
	const inGroup = (g: SessionPickerItem["group"]) =>
		pickerItems.filter((item) => item.group === g);
	const selectedItem =
		itemOf(selectedDateISO) ??
		itemOf(shownDateISO) ??
		inGroup("today")[0] ??
		inGroup("unmarked").at(-1) ??
		inGroup("upcoming").find(
			(item) => item.note !== "Đã hủy" && item.note !== "Nghỉ lễ",
		) ??
		inGroup("past").at(-1) ??
		pickerItems[0];
	const selected = selectedItem.session;
	shownSessionRef.current = { classId: cls.id, dateISO: selected.dateISO };
	const hasClassTools =
		showWeeklyTemplateBtn ||
		showAddSessionBtn ||
		showSliceBookBtn ||
		(hasMissingZoom && Boolean(onRefresh));

	return (
		<>
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
				<Section
					title="Buổi học"
					count={sessions.length}
					className={cn(
						"min-w-0 p-3 [&>div:first-child]:px-2",
						detailOpen && "max-lg:hidden",
					)}
				>
					<SessionPickerList
						key={cls.id}
						items={pickerItems}
						total={teachingTotal}
						selectedDateISO={selected.dateISO}
						onSelect={onSelectSession}
						selectedRef={selectedRowRef}
					/>
					{hasClassTools && (
						<div className="mt-4 border-t px-2 pt-4">
							<h3 className="mb-2 font-medium text-muted-foreground text-xs">
								Công cụ cho cả lớp
							</h3>
							<div className="flex flex-wrap items-center gap-2">
								{showWeeklyTemplateBtn && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										data-testid="class-weekly-template-open-btn"
										aria-label={`Soạn tin lịch tuần cho lớp ${cls.name}`}
										title="Soạn tin nhắn lịch học, link bài giảng và từ vựng cho cả tuần"
										onKeyDown={stopActionKeyPropagation}
										onClick={() => setWeeklyTemplateOpen(true)}
									>
										<MessageSquareText
											aria-hidden="true"
											className="size-3.5"
										/>
										Soạn tin lịch tuần
									</Button>
								)}
								{showSliceBookBtn && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => setBulkSliceOpen(true)}
									>
										<Scissors aria-hidden="true" className="size-3.5" />
										Cắt sách theo buổi
									</Button>
								)}
								{hasMissingZoom && onRefresh && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={bulkCreatingZoom}
										title="Tạo tự động link Zoom cho các buổi Online đã chốt lịch nhưng chưa có link"
										onClick={() => void handleBulkCreateZoom()}
									>
										<Video aria-hidden="true" className="size-3.5" />
										{bulkCreatingZoom ? (
											"Đang tạo Zoom…"
										) : (
											<>
												Tạo link Zoom tự động{" "}
												<span aria-hidden="true" className="tabular-nums">
													({missingZoomCount})
												</span>
											</>
										)}
									</Button>
								)}
								{showAddSessionBtn && onAddSession && (
									<Button
										variant="outline"
										size="sm"
										title="Thêm một buổi học riêng lẻ hoặc buổi phụ đạo ngoài lịch cố định"
										onClick={onAddSession}
									>
										+ Thêm buổi thủ công
									</Button>
								)}
							</div>
							{sectionHelperText && (
								<p className="mt-2 text-muted-foreground text-xs">
									{sectionHelperText}
								</p>
							)}
						</div>
					)}
					{!isProjected && !supportsMaterials && <LegacyMaterialsNote />}
				</Section>
				{renderDetail(selected)}
			</div>
			<span
				data-testid="session-copy-live-status"
				className="sr-only"
				aria-live="polite"
			>
				{copyLiveStatus}
			</span>
			<SessionAttendanceModal
				session={modalSession}
				classId={cls.id}
				absenceShifts={absenceShifts}
				enrollments={enrollments}
				studentById={studentById}
				run={run}
				isPending={isPending}
				busy={busy}
				readOnly={isPaused}
				onClose={() => {
					setModalDateISO(null);
					onAttendanceClose?.();
				}}
			/>
			<SessionActionsModal
				key={actionsDateISO ?? "no-session-actions"}
				classId={cls.id}
				session={actionsSession}
				meeting={
					actionsSession ? meetingByDate.get(actionsSession.dateISO) : undefined
				}
				canResetZoom={canResetZoom}
				onRefreshed={onRefresh}
				studentById={studentById}
				isPaused={isPaused}
				onClose={() => setActionsDateISO(null)}
				onComplete={onComplete}
				onCancelOccurrence={onCancelOccurrence}
				onSaveEdit={onSaveEdit}
				onDeleteOccurrence={onDeleteOccurrence}
			/>
			{materialsDateISO !== null &&
				(() => {
					const isSelectedSessionSliceable = sliceableSessions.some(
						(s) => s.dateISO === materialsDateISO,
					);
					return (
						<SessionMaterialsModal
							key={materialsDateISO}
							classId={cls.id}
							className={cls.name}
							dateISO={materialsDateISO}
							sessionLabel={formatSessionDate(materialsDateISO)}
							sliceSessions={sliceableSessions}
							allowSlice={isSelectedSessionSliceable}
							sessionAssignments={classAssignments.filter(
								(ca) => ca.sessionDate === materialsDateISO,
							)}
							onOpenAssignPrompt={
								onOpenAssignForSession && isSelectedSessionSliceable
									? () => {
											const targetDate = materialsDateISO;
											setMaterialsDateISO(null);
											onOpenAssignForSession(targetDate);
										}
									: undefined
							}
							onClose={() => setMaterialsDateISO(null)}
						/>
					);
				})()}
			{bulkSliceOpen && showSliceBookBtn && (
				<SliceBookModal
					classId={cls.id}
					sessions={sliceableSessions}
					onClose={() => setBulkSliceOpen(false)}
				/>
			)}
			{recordingPlayer !== null && (
				<RecordingPlayerModal
					open={true}
					onClose={() => setRecordingPlayer(null)}
					title={recordingPlayer.title}
					subtitle={recordingPlayer.subtitle}
					videoUrl={sessionRecordingVideoUrl(cls.id, recordingPlayer.dateISO)}
					expiresAt={recordingPlayer.expiresAt}
				/>
			)}
			{weeklyTemplateOpen &&
				(() => {
					const activeStudentIds = enrollments
						.filter((enr) => enr.classId === cls.id && enr.status === "active")
						.map((enr) => enr.studentId);
					const targetIds = [
						...new Set(
							activeStudentIds.length > 0 ? activeStudentIds : cls.studentIds,
						),
					];
					const weeklyClassStudents = targetIds
						.map((sid) => studentById(sid))
						.filter((st): st is Student => Boolean(st))
						.map((st) => ({
							id: st.id,
							name: st.name,
							phone: st.phone,
							zalo: st.zalo,
						}));
					return (
						<TemplateComposerModal
							open
							onClose={() => setWeeklyTemplateOpen(false)}
							initialCategory="daily_lesson"
							lockedCategory="daily_lesson"
							initialDefaultSlug={WEEKLY_LESSON_DEFAULT_SLUG}
							initialClassId={cls.id}
							lockedClass
							initialStudentId={undefined}
							classStudents={weeklyClassStudents}
						/>
					);
				})()}
			{templateSessionDateISO !== null &&
				(() => {
					const targetSession = sessions.find(
						(item) => item.dateISO === templateSessionDateISO,
					);
					if (!targetSession) return null;
					const targetInfo = sessionLessonInfo(targetSession, syllabus);
					const targetMeeting = meetingByDate.get(targetSession.dateISO);
					const targetJoinUrl =
						targetSession.zoom ||
						targetSession.rows[0]?.zoom ||
						targetMeeting?.joinUrl ||
						"";
					const targetAssignments = shareableSessionAssignments(
						classAssignments,
						cls.id,
						targetSession.dateISO,
					);
					const targetStudents = sessionStudents(targetSession)
						.map((sid) => studentById(sid))
						.filter((st): st is Student => Boolean(st))
						.map((st) => ({
							id: st.id,
							name: st.name,
							phone: st.phone,
							zalo: st.zalo,
						}));
					const sessionCtx: TemplateSessionContext = {
						classId: cls.id,
						dateISO: targetSession.dateISO,
						timeRange: sessionTimeRange(targetSession),
						topic: targetInfo.title ?? null,
						objectives: targetInfo.objectives ?? null,
						assignments: targetAssignments,
						joinUrl: targetJoinUrl || null,
						students: targetStudents,
					};
					return (
						<TemplateComposerModal
							open
							onClose={() => setTemplateSessionDateISO(null)}
							initialCategory="daily_lesson"
							lockedCategory="daily_lesson"
							initialClassId={cls.id}
							initialStudentId={
								targetStudents.length === 1 ? targetStudents[0]?.id : undefined
							}
							sessionContext={sessionCtx}
						/>
					);
				})()}
		</>
	);

	function renderDetail(s: ClassSession) {
		const attendees = sessionStudents(s);
		const attendance = sessionAttendanceState(s, todayISO);
		const isGroupSession = attendees.length >= 2;
		const checkInId =
			attendance.sids.find((x) => x.display === "check-in")
				?.enrollmentLessonId ?? null;
		const info = sessionLessonInfo(s, syllabus);
		const status = sessionStatus(s);
		// Tally điểm danh qua helper thuần (#391): completed = có mặt,
		// absent = vắng (dữ liệu thật của row dated v2), còn lại =
		// chưa điểm danh.
		const tally = sessionAttendanceTally(s, todayISO);
		const { marked: markedCount, absent: absentCount } = tally;
		// Buổi quá khứ chưa hoàn thành: hiện tally; amber khi chưa có
		// dữ liệu điểm danh nào.
		const isPast =
			!isProjected &&
			status === "upcoming" &&
			s.dateISO < todayISO &&
			attendees.length > 0;
		// Link attendance cho buổi ĐÃ TỚI NGÀY (kể cả hôm nay — gate
		// action trong modal vẫn chặn check-in sớm qua
		// sessionIsEligibleDate) hoặc đã học. Buổi `holiday` (TOS-11)
		// không diễn ra — không có CTA điểm danh.
		const dateArrived = canOpenAttendance(s);
		const showGroupAttendanceLink =
			(status === "completed" || dateArrived || absentCount > 0) &&
			(isGroupSession || s.mode === "v2") &&
			(!isPaused || markedCount + absentCount > 0);
		const rowShiftedToDate = !isGroupSession
			? s.rows
					.map((r) => shiftSummary.makeupDateBySourceId.get(r.id))
					.find((d): d is string => Boolean(d))
			: undefined;
		const rowMakeupFromDate = !isGroupSession
			? s.rows
					.map((r) => shiftSummary.makeupFromDateByMakeupId.get(r.id))
					.find((d): d is string => Boolean(d))
			: undefined;
		const hasAdjust =
			!isProjected &&
			(sessionRowTargets(s).length > 0 || isManual || s.topic !== undefined);
		// #665: bucket manual 0 lesson tại ngày gốc đã dời lịch lễ —
		// không có lesson row nào để mark `holiday` nên
		// `sessionStatus` luôn "upcoming". Derive riêng từ
		// `holidayShifts`, KHÔNG mở rộng `sessionStatus`.
		const shiftedAway = isShiftedAway(s);
		const meeting = meetingByDate.get(s.dateISO);
		const rowActive =
			status !== "cancelled" && status !== "holiday" && !shiftedAway;
		const rowJoinUrl = rowActive
			? s.zoom || s.rows[0]?.zoom || meeting?.joinUrl || ""
			: "";
		const rowRecordingUrl = rowActive ? meeting?.recordingUrl || "" : "";
		const rowHasR2Video =
			rowActive &&
			Boolean(meeting?.hasRecordingVideo) &&
			meeting?.recordingStatus !== "expired";
		const rowIsPartialR2 = rowHasR2Video && Boolean(meeting?.recordingPartial);
		const rowSafeOriginalZoomUrl =
			rowIsPartialR2 && isSafeHttpsUrl(rowRecordingUrl)
				? rowRecordingUrl.trim()
				: "";
		const rowRecordingExpired =
			rowActive &&
			meeting?.recordingStatus === "expired" &&
			!rowHasR2Video &&
			!rowRecordingUrl;
		const allShiftedAbsent =
			s.rows.length > 0 &&
			s.rows.every(
				(r) => r.status === "absent" && r.attendance === "excused_shift",
			);
		const dateLabel = formatSessionDate(s.dateISO);
		const showMaterialsLink =
			supportsMaterials && status !== "holiday" && !shiftedAway;
		const showCopyLink =
			supportsMaterials &&
			rowActive &&
			!allShiftedAbsent &&
			buildStudentClassSessionUrl(cls.id, s.dateISO) !== null;
		const isCopied =
			copiedTarget?.classId === cls.id && copiedTarget.dateISO === s.dateISO;

		const showSummary =
			!isProjected &&
			status !== "cancelled" &&
			status !== "holiday" &&
			!shiftedAway &&
			(status === "completed" ||
				(isPast && !(isPaused && markedCount + absentCount === 0)) ||
				(isPaused && markedCount + absentCount > 0) ||
				(tally.unmarked === 0 && markedCount + absentCount > 0));
		const canCheckIn =
			!isPaused &&
			attendance.kind === "actionable" &&
			checkInId !== null &&
			!isGroupSession;
		const showAttendance =
			!isProjected &&
			(showSummary ||
				showGroupAttendanceLink ||
				canCheckIn ||
				(rowActive && attendees.length > 0));
		const attendanceIsEdit =
			status === "completed" ||
			absentCount > 0 ||
			(tally.unmarked === 0 && markedCount + absentCount > 0);
		const hasRecording =
			rowHasR2Video || Boolean(rowRecordingUrl) || rowRecordingExpired;
		const canAssignHere =
			Boolean(onOpenAssignForSession) &&
			sliceableSessions.some((x) => x.dateISO === s.dateISO);
		const sessionAssignmentCount = classAssignments.filter(
			(ca) => ca.sessionDate === s.dateISO,
		).length;
		const statusBadge = isProjected ? (
			<Badge variant="muted">Dự kiến</Badge>
		) : status === "cancelled" ? (
			<Badge variant="muted">Đã hủy</Badge>
		) : status === "holiday" || shiftedAway ? (
			<Badge variant="warn">Nghỉ lễ — Đã dời lịch</Badge>
		) : isPaused && isPast && markedCount + absentCount === 0 ? (
			<Badge variant="muted">Chưa điểm danh</Badge>
		) : showSummary ? null : (
			<Badge variant="muted">
				{s.dateISO === todayISO ? "Hôm nay" : "Sắp tới"}
			</Badge>
		);

		return (
			<article
				data-testid="session-detail"
				aria-labelledby="session-detail-title"
				className={cn(
					"min-w-0 divide-y rounded-xl border bg-card text-card-foreground shadow-sm",
					!detailOpen && "max-lg:hidden",
				)}
			>
				<header className="p-4 sm:p-5">
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="mb-3 lg:hidden"
						onClick={onCloseDetail}
					>
						<ArrowLeft aria-hidden="true" className="size-3.5" />
						Danh sách buổi
					</Button>
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="min-w-0 flex-1 basis-60">
							<div className="flex flex-wrap items-center gap-2">
								<h2
									id="session-detail-title"
									ref={detailTitleRef}
									tabIndex={-1}
									className="font-semibold text-lg tabular-nums outline-none sm:text-xl"
								>
									{dateLabel} · {sessionTimeRange(s)}
								</h2>
								{statusBadge}
								{info.kind && <LessonKindBadge kind={info.kind} />}
							</div>
							<p className="mt-1 break-words text-muted-foreground text-sm">
								{s.index > 0 && (
									<span className="whitespace-nowrap tabular-nums">
										Buổi {s.index}/{teachingTotal} ·{" "}
									</span>
								)}
								{info.title ? (
									<>
										{syllabus ? "Giáo trình: " : "Chủ đề: "}
										<span className="font-medium text-foreground">
											{info.title}
										</span>
										{info.moduleTitle && (
											<>
												{" · "}
												<span>{info.moduleTitle}</span>
											</>
										)}
									</>
								) : (
									"Chưa có chủ đề"
								)}
							</p>
							{(rowShiftedToDate || rowMakeupFromDate) && (
								<div className="mt-2 flex flex-wrap items-center gap-1.5">
									{rowShiftedToDate && (
										<Badge variant="outline" className="tabular-nums">
											Đã dời sang {formatDayMonth(rowShiftedToDate)}
										</Badge>
									)}
									{rowMakeupFromDate && (
										<Badge variant="outline" className="tabular-nums">
											Buổi bù từ {formatDayMonth(rowMakeupFromDate)}
										</Badge>
									)}
								</div>
							)}
						</div>
						{hasAdjust && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() => setActionsDateISO(s.dateISO)}
								onKeyDown={stopActionKeyPropagation}
							>
								<CalendarCog aria-hidden="true" className="size-3.5" />
								Dời, sửa hoặc hủy buổi
							</Button>
						)}
					</div>
				</header>
				{showAttendance && (
					<section className="p-4 sm:p-5">
						<h3 className="font-semibold text-sm">Điểm danh</h3>
						<div className="mt-2 flex flex-wrap items-center justify-between gap-3">
							{showSummary ? (
								<AttendanceSummary
									tally={tally}
									total={attendees.length - tally.cancelled}
								/>
							) : (
								<p className="text-muted-foreground text-sm">
									{isPaused
										? "Lớp đang tạm dừng."
										: canCheckIn || showGroupAttendanceLink
											? `Chưa điểm danh ${tally.unmarked} học viên.`
											: "Mở vào ngày học."}
								</p>
							)}
							<div className="flex flex-wrap items-center gap-2">
								{showGroupAttendanceLink && (
									<Button
										type="button"
										size="sm"
										variant={
											isPaused || attendanceIsEdit || !isGroupSession
												? "outline"
												: "primary"
										}
										// Selector ổn định cho harness design:compare: 1:1 có thêm nút
										// "Điểm danh" ghi ngay, dễ bấm nhầm nếu tìm theo chữ.
										data-testid={
											s.index > 0
												? `session-attendance-open-${s.index}`
												: `session-attendance-open-${s.dateISO}`
										}
										disabled={busy}
										onClick={() => setModalDateISO(s.dateISO)}
									>
										{isPaused
											? "Xem điểm danh"
											: attendanceIsEdit
												? "Sửa điểm danh"
												: isGroupSession
													? "Điểm danh"
													: "Vắng / Khác"}
									</Button>
								)}
								{canCheckIn && checkInId !== null && (
									<Button
										type="button"
										size="sm"
										disabled={busy || isPending(checkInId)}
										onClick={() => {
											void run(
												checkInId,
												{ type: "check-in", lessonId: checkInId },
												"Đã điểm danh.",
											);
										}}
										onKeyDown={stopActionKeyPropagation}
									>
										{isPending(checkInId) ? "Đang lưu…" : "Điểm danh"}
									</Button>
								)}
							</div>
						</div>
					</section>
				)}
				{(showMaterialsLink || showCopyLink || rowJoinUrl || hasRecording) && (
					<div className="grid max-sm:divide-y sm:grid-cols-2 sm:divide-x">
						{(showMaterialsLink || rowJoinUrl || hasRecording) && (
							<section className="min-w-0 p-4 sm:p-5">
								<h3 className="font-semibold text-sm">Dạy buổi này</h3>
								<div className="mt-3 flex flex-wrap items-center gap-2">
									{rowJoinUrl && (
										<a
											href={rowJoinUrl}
											target="_blank"
											rel="noopener noreferrer"
											className={ACTION_LINK_CLASS}
										>
											<Video aria-hidden="true" className="size-3.5" />
											Vào lớp (Zoom)
											<ExternalLink aria-hidden="true" className="size-3" />
										</a>
									)}
									{showMaterialsLink && (
										// Buổi nghỉ lễ hoặc đã dời vô hình với học sinh nên không mở
										// tài liệu; server cũng chặn gắn (409).
										<Button
											type="button"
											variant="outline"
											size="sm"
											aria-label={`Tài liệu buổi ${dateLabel}`}
											onClick={() => setMaterialsDateISO(s.dateISO)}
										>
											<Paperclip aria-hidden="true" className="size-3.5" />
											Tài liệu
										</Button>
									)}
									{rowHasR2Video ? (
										<>
											<button
												type="button"
												onClick={() =>
													setRecordingPlayer({
														dateISO: s.dateISO,
														title: info.title
															? `Recording — ${info.title}`
															: `Recording buổi ${formatSessionDate(s.dateISO)}`,
														subtitle: `${formatSessionDate(s.dateISO)} · ${sessionTimeRange(s)}`,
														expiresAt: meeting?.recordingExpiresAt ?? null,
													})
												}
												onKeyDown={stopActionKeyPropagation}
												className={ACTION_LINK_CLASS}
											>
												<Film aria-hidden="true" className="size-3.5" />
												Xem recording
											</button>
											{rowIsPartialR2 && (
												<>
													<Badge variant="warn">Chỉ lưu đoạn chính</Badge>
													{rowSafeOriginalZoomUrl && (
														<a
															href={rowSafeOriginalZoomUrl}
															target="_blank"
															rel="noopener noreferrer"
															onKeyDown={stopActionKeyPropagation}
															className={ACTION_LINK_CLASS}
														>
															Bản gốc Zoom
															<ExternalLink
																aria-hidden="true"
																className="size-3"
															/>
														</a>
													)}
													{rowSafeOriginalZoomUrl &&
														meeting?.recordingPassword && (
															<span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
																<span>MK:</span>
																<span className="font-mono text-foreground">
																	{meeting.recordingPassword}
																</span>
																<button
																	type="button"
																	aria-label="Sao chép mật khẩu bản gốc Zoom"
																	onKeyDown={stopActionKeyPropagation}
																	onClick={() => {
																		const pw = meeting.recordingPassword;
																		if (!pw) return;
																		void navigator.clipboard
																			.writeText(pw)
																			.then(() =>
																				toast.success(
																					"Đã sao chép mật khẩu recording.",
																				),
																			)
																			.catch(() =>
																				toast.error(
																					"Không sao chép được mật khẩu.",
																				),
																			);
																	}}
																	className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
																>
																	<Copy aria-hidden="true" className="size-3" />
																</button>
															</span>
														)}
												</>
											)}
										</>
									) : rowRecordingUrl ? (
										<a
											href={rowRecordingUrl}
											target="_blank"
											rel="noopener noreferrer"
											className={ACTION_LINK_CLASS}
										>
											<Film aria-hidden="true" className="size-3.5" />
											Xem recording
											<ExternalLink aria-hidden="true" className="size-3" />
										</a>
									) : rowRecordingExpired ? (
										<span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
											Recording đã hết hạn ({RECORDING_RETENTION_DAYS} ngày)
										</span>
									) : null}
								</div>
							</section>
						)}
						{showCopyLink && (
							<section className="min-w-0 p-4 sm:p-5">
								<h3 className="font-semibold text-sm">Gửi cho học viên</h3>
								<div className="mt-3 flex flex-wrap items-center gap-2">
									<Button
										type="button"
										variant="outline"
										size="sm"
										data-testid={`session-copy-link-${s.dateISO}`}
										aria-label={
											isCopied
												? `Đã sao chép link buổi ${dateLabel}`
												: `Sao chép link buổi ${dateLabel}`
										}
										onKeyDown={stopActionKeyPropagation}
										onClick={() =>
											void handleCopySessionLink(s.dateISO, dateLabel)
										}
									>
										{isCopied ? (
											<Check aria-hidden="true" className="size-3.5" />
										) : (
											<Link2 aria-hidden="true" className="size-3.5" />
										)}
										{isCopied ? "Đã sao chép" : "Sao chép link"}
									</Button>
									<Button
										type="button"
										variant="outline"
										size="sm"
										data-testid={`session-template-open-${s.dateISO}`}
										aria-label={`Soạn tin buổi ${dateLabel}`}
										onKeyDown={stopActionKeyPropagation}
										onClick={() => setTemplateSessionDateISO(s.dateISO)}
									>
										<MessageSquareText
											aria-hidden="true"
											className="size-3.5"
										/>
										Soạn tin
									</Button>
								</div>
							</section>
						)}
					</div>
				)}
				{(canAssignHere || sessionAssignmentCount > 0) && (
					<section className="@container p-4 sm:p-5">
						<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
							<h3 className="font-semibold text-sm">
								Bài giao của buổi {formatDayMonth(s.dateISO)}{" "}
								<span className="font-normal text-muted-foreground tabular-nums">
									({sessionAssignmentCount})
								</span>
							</h3>
							{canAssignHere && onOpenAssignForSession && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => onOpenAssignForSession(s.dateISO)}
								>
									+ Giao bài cho buổi này
								</Button>
							)}
						</div>
						{sessionAssignmentCount > 0 ? (
							renderSessionAssignments?.(s.dateISO)
						) : (
							<p className="text-muted-foreground text-sm">
								Chưa giao bài nào cho buổi này.
							</p>
						)}
					</section>
				)}
			</article>
		);
	}
}

/** Lớp legacy (buổi chưa gắn ngày) chưa hỗ trợ tài liệu theo buổi. */
function LegacyMaterialsNote() {
	return (
		<p className="mt-3 text-muted-foreground text-xs">
			Tài liệu theo buổi chỉ dùng được cho lớp có lịch theo ngày — lớp này còn
			dữ liệu buổi kiểu cũ.
		</p>
	);
}
