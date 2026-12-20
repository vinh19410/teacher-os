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
	Check,
	Clock,
	Copy,
	ExternalLink,
	Film,
	Link2,
	MessageSquareText,
	Paperclip,
	Scissors,
	Video,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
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
	SliceBookModal,
	type SliceSessionOption,
} from "@/components/class-detail/slice-book-modal";
import {
	TemplateComposerModal,
	type TemplateSessionContext,
} from "@/components/templates/template-composer-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Section } from "@/components/ui/section";
import {
	formatSessionDate,
	isSafeHttpsUrl,
	resolveClassSessions,
	sessionAttendanceState,
	sessionAttendanceTally,
	sessionLessonInfo,
	sessionRowTargets,
	sessionStatus,
	sessionStudents,
	sessionTimeRange,
	summarizeClassAbsenceShifts,
} from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import type { KernelAction } from "@/lib/data-actions";
import { lessonDayLabel } from "@/lib/format-schedule";
import { isHttpError } from "@/lib/kernel-load-state";
import type {
	ClassAssignment,
	ClassGroup,
	ClassSessionItem,
	Lesson,
	Student,
	Syllabus,
} from "@/lib/mock-data";
import { makeupDateForShift } from "@/lib/repos/holidays";
import type { KernelCommandResult } from "@/lib/repos/kernel";
import { useCanWriteMaterials } from "@/lib/repos/materials";
import {
	createClassZoomBulk,
	sessionRecordingVideoUrl,
} from "@/lib/repos/zoom-meeting";
import { buildStudentClassSessionUrl } from "@/lib/student-portal-url";
import { formatDayMonth, todayISOVietnam } from "@/lib/week-grid";

const COPY_FEEDBACK_DURATION_MS = 2000;

/** Space/Enter must not bubble past a CTA (parity with the roster modal). */
const stopActionKeyPropagation = (e: KeyboardEvent<HTMLElement>) => {
	if (e.key === " " || e.key === "Enter") e.stopPropagation();
};

/**
 * Tab "Buổi học & luyện tập" — cột Sessions (#391, #520): danh sách buổi dạng card
 * `li[data-testid="session-row"]` thay cho bảng (#89). Giữ nguyên toàn bộ
 * hành vi ghi từ bảng cũ: check-in 1-click cho lớp 1:1 (#91), modal điểm
 * danh roster cho nhóm, modal Điều chỉnh (hoàn thành/huỷ/dời)
 * và bảng weekday cho lịch legacy không suy ra được ngày
 * (`sessions === null`). Render đủ N buổi — không cắt danh sách (spec đếm
 * buổi thật).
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
	classAssignments = [],
	onOpenAssignForSession,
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
	classAssignments?: readonly ClassAssignment[];
	onOpenAssignForSession?: (dateISO: string) => void;
	onRefresh?: () => Promise<boolean>;
	isPending: (key: string) => boolean;
	busy: boolean;
}) {
	const canWriteMaterials = useCanWriteMaterials();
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
							? "Giáo trình của lớp hiện chưa có bài học nào. Nhấn “Sắp xếp buổi” ở góc trên để thêm bài học."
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
	const modalSession = sessions.find((s) => s.dateISO === modalDateISO) ?? null;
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
		? sessions.filter((s) => {
				const st = sessionStatus(s);
				const shifted =
					s.rows.length === 0 &&
					makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null;
				const allShiftedAbsent =
					s.rows.length > 0 &&
					s.rows.every(
						(r) => r.status === "absent" && r.attendance === "excused_shift",
					);
				return (
					st !== "holiday" &&
					st !== "cancelled" &&
					!shifted &&
					!allShiftedAbsent &&
					s.index > 0 &&
					buildStudentClassSessionUrl(cls.id, s.dateISO) !== null
				);
			})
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

	return (
		<>
			<Section
				className="[&>div:first-child]:flex-wrap [&>div:first-child]:gap-y-2.5"
				title="Buổi học"
				count={sessions.length}
				action={
					showWeeklyTemplateBtn ||
					showAddSessionBtn ||
					hasMissingZoom ||
					showSliceBookBtn ? (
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
									<MessageSquareText aria-hidden="true" className="size-3.5" />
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
					) : undefined
				}
			>
				{sectionHelperText && (
					<p className="mb-3 text-muted-foreground text-xs">
						{sectionHelperText}
					</p>
				)}
				<ol className="grid min-w-0 gap-2">
					{sessions.map((s) => {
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
						const isPastUnmarked =
							!isPaused && isPast && markedCount + absentCount === 0;
						// Link attendance cho buổi ĐÃ TỚI NGÀY (kể cả hôm nay — gate
						// action trong modal vẫn chặn check-in sớm qua
						// sessionIsEligibleDate) hoặc đã học. Buổi `holiday` (TOS-11)
						// không diễn ra — không có CTA điểm danh.
						const dateArrived =
							!isProjected &&
							status !== "cancelled" &&
							status !== "holiday" &&
							s.dateISO <= todayISO &&
							attendees.length > 0;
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
							(sessionRowTargets(s).length > 0 ||
								isManual ||
								s.topic !== undefined);
						// #665: bucket manual 0 lesson tại ngày gốc đã dời lịch lễ —
						// không có lesson row nào để mark `holiday` nên
						// `sessionStatus` luôn "upcoming". Derive riêng từ
						// `holidayShifts`, KHÔNG mở rộng `sessionStatus`.
						const shiftedAway =
							s.rows.length === 0 &&
							makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null;
						const meeting = meetingByDate.get(s.dateISO);
						const rowActive =
							status !== "cancelled" && status !== "holiday" && !shiftedAway;
						const rowJoinUrl = rowActive
							? s.zoom || s.rows[0]?.zoom || meeting?.joinUrl || ""
							: "";
						const rowRecordingUrl = rowActive
							? meeting?.recordingUrl || ""
							: "";
						const rowHasR2Video =
							rowActive &&
							Boolean(meeting?.hasRecordingVideo) &&
							meeting?.recordingStatus !== "expired";
						const rowIsPartialR2 =
							rowHasR2Video && Boolean(meeting?.recordingPartial);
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
								(r) =>
									r.status === "absent" && r.attendance === "excused_shift",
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
							copiedTarget?.classId === cls.id &&
							copiedTarget.dateISO === s.dateISO;

						return (
							<li
								key={`session-${s.dateISO}-${s.index}`}
								data-testid="session-row"
								className={cn(
									"flex min-w-0 max-w-full flex-wrap items-center gap-3 rounded-lg border p-3",
									isPastUnmarked && "border-warn/50 bg-warn-soft",
								)}
							>
								<span
									className={cn(
										"grid size-9 shrink-0 place-items-center rounded-md font-semibold text-sm tabular-nums",
										status === "completed"
											? "bg-primary text-primary-foreground"
											: "bg-muted text-muted-foreground",
									)}
								>
									{/* Buổi `holiday` hoặc toàn bộ `excused_shift` không tiêu thụ số buổi — index 0. */}
									{s.index > 0 ? s.index : "—"}
								</span>
								<div className="min-w-[10rem] max-w-full flex-1">
									<div className="flex flex-wrap items-center gap-1.5">
										<span className="text-muted-foreground text-xs">
											{formatSessionDate(s.dateISO)} · {sessionTimeRange(s)}
										</span>
										{info.moduleTitle && (
											<span
												className="inline-flex max-w-[140px] items-center truncate rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums"
												title={info.moduleTitle}
											>
												{info.moduleTitle}
											</span>
										)}
									</div>
									<div className="mt-0.5 truncate font-medium text-sm">
										{info.title ?? "—"}
									</div>
									{(rowShiftedToDate || rowMakeupFromDate) && (
										<div className="mt-0.5 flex flex-wrap items-center gap-1.5">
											{rowShiftedToDate && (
												<Badge
													variant="outline"
													className="text-[10px] tabular-nums"
												>
													Đã dời sang {formatDayMonth(rowShiftedToDate)}
												</Badge>
											)}
											{rowMakeupFromDate && (
												<Badge
													variant="outline"
													className="text-[10px] tabular-nums"
												>
													Buổi bù từ {formatDayMonth(rowMakeupFromDate)}
												</Badge>
											)}
										</div>
									)}
									{(showGroupAttendanceLink ||
										showMaterialsLink ||
										showCopyLink) && (
										<div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
											{showGroupAttendanceLink && (
												<button
													type="button"
													// #403: selector ổn định cho harness design:compare
													// (t-attendance appSteps) — phân biệt với nút commit
													// check-in 1:1 cùng text "Điểm danh".
													data-testid={
														s.index > 0
															? `session-attendance-open-${s.index}`
															: `session-attendance-open-${s.dateISO}`
													}
													disabled={busy}
													onClick={() => setModalDateISO(s.dateISO)}
													className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40"
												>
													{isPaused
														? "Xem điểm danh →"
														: status === "completed" ||
																absentCount > 0 ||
																(tally.unmarked === 0 &&
																	markedCount + absentCount > 0)
															? "Sửa điểm danh"
															: isGroupSession
																? "Điểm danh →"
																: "Vắng / Khác"}
												</button>
											)}
											{
												// Buổi holiday / đã dời lễ vô hình với học sinh (TOS-11) — không mở
												// modal tài liệu (#645): server cũng chặn attach 409.
												showMaterialsLink && (
													<button
														type="button"
														aria-label={`Tài liệu buổi ${dateLabel}`}
														onClick={() => setMaterialsDateISO(s.dateISO)}
														className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
													>
														<Paperclip
															aria-hidden="true"
															className="size-3.5 shrink-0"
														/>
														Tài liệu
													</button>
												)
											}
											{showCopyLink && (
												<button
													type="button"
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
													className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
												>
													{isCopied ? (
														<Check
															aria-hidden="true"
															className="size-3.5 shrink-0"
														/>
													) : (
														<Link2
															aria-hidden="true"
															className="size-3.5 shrink-0"
														/>
													)}
													{isCopied ? "Đã sao chép" : "Sao chép link"}
												</button>
											)}
											{showCopyLink && (
												<button
													type="button"
													data-testid={`session-template-open-${s.dateISO}`}
													aria-label={`Soạn tin buổi ${dateLabel}`}
													onKeyDown={stopActionKeyPropagation}
													onClick={() => setTemplateSessionDateISO(s.dateISO)}
													className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
												>
													<MessageSquareText
														aria-hidden="true"
														className="size-3.5 shrink-0"
													/>
													Soạn tin
												</button>
											)}
										</div>
									)}
									{(rowJoinUrl ||
										rowHasR2Video ||
										rowRecordingUrl ||
										rowRecordingExpired) && (
										<div className="mt-1 flex flex-wrap items-center gap-2.5">
											{rowJoinUrl && (
												<a
													href={rowJoinUrl}
													target="_blank"
													rel="noopener noreferrer"
													className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
												>
													<Video aria-hidden="true" className="size-3.5" />
													Vào lớp (Zoom)
													<ExternalLink aria-hidden="true" className="size-3" />
												</a>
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
														className="inline-flex items-center gap-1 whitespace-nowrap rounded-sm font-medium text-foreground text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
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
																	className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-foreground text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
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
																			<Copy
																				aria-hidden="true"
																				className="size-3"
																			/>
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
													className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-foreground text-xs underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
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
									)}
								</div>
								{isProjected ? (
									<span className="shrink-0 text-muted-foreground text-xs">
										Dự kiến
									</span>
								) : status === "cancelled" ? (
									<span className="shrink-0 font-medium text-muted-foreground text-xs">
										Đã hủy
									</span>
								) : status === "holiday" ? (
									<span className="inline-flex shrink-0 items-center rounded-md border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium text-warn text-xs">
										Nghỉ lễ — Đã dời lịch
									</span>
								) : shiftedAway ? (
									<span className="inline-flex shrink-0 items-center rounded-md border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium text-warn text-xs">
										Nghỉ lễ — Đã dời lịch
									</span>
								) : isPaused && isPast && markedCount + absentCount === 0 ? (
									<Badge variant="muted">Chưa điểm danh</Badge>
								) : status === "completed" ||
									isPast ||
									(isPaused && markedCount + absentCount > 0) ||
									(tally.unmarked === 0 && markedCount + absentCount > 0) ? (
									<AttendanceSummary
										tally={tally}
										total={attendees.length - tally.cancelled}
									/>
								) : (
									<span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground text-xs">
										<Clock className="size-3.5" />
										Sắp tới
									</span>
								)}
								{!isPaused &&
									attendance.kind === "actionable" &&
									checkInId !== null &&
									!isGroupSession && (
										// #91: check-in 1-click 1:1 — KHÔNG phụ thuộc hasAdjust:
										// sessionRowTargets chỉ trả row v2, legacy 1:1 vẫn phải
										// có nút (regression bắt được ở review #391).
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
								{hasAdjust && (
									<Button
										type="button"
										variant="secondary"
										size="sm"
										disabled={busy}
										onClick={() => setActionsDateISO(s.dateISO)}
										onKeyDown={stopActionKeyPropagation}
									>
										Điều chỉnh
									</Button>
								)}
							</li>
						);
					})}
				</ol>
				{!isProjected && !supportsMaterials && <LegacyMaterialsNote />}
				<span
					data-testid="session-copy-live-status"
					className="sr-only"
					aria-live="polite"
				>
					{copyLiveStatus}
				</span>
			</Section>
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
				onClose={() => setModalDateISO(null)}
			/>
			<SessionActionsModal
				key={actionsDateISO ?? "no-session-actions"}
				classId={cls.id}
				session={actionsSession}
				meeting={
					actionsSession ? meetingByDate.get(actionsSession.dateISO) : undefined
				}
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
					const targetAssignments = classAssignments
						.filter(
							(ca) =>
								ca.classId === cls.id &&
								ca.sessionDate === targetSession.dateISO,
						)
						.map((ca) => ({ title: ca.title, due: ca.due }));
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
