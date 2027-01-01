import { useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	notFound,
	useNavigate,
} from "@tanstack/react-router";
import { resolveClassExpectedEndDate } from "@teacher-os/api/class-opening-email";
import {
	evaluateClassScheduleEditability,
	evaluateClassStartDateEditability,
} from "@teacher-os/api/class-start-date";
import {
	CLASS_ERROR_CODES,
	RECORDING_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { vietnamDateTimeMs } from "@teacher-os/api/vietnam-date";
import {
	canManageClassSessions,
	canManageClassStatus,
	canManageZoomMeetings,
	isClassScopedRole,
} from "@teacher-os/auth/role";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { QuestionTypeStatsPanel } from "@/components/analytics/question-type-stats-panel";
import {
	parseStatsFilterSearch,
	type QuestionTypeStatsFilterState,
	type QuestionTypeStatsSearchParams,
	resolveStatsFilterState,
	serializeStatsFilterSearch,
} from "@/components/analytics/question-type-stats-search";
import { fmtDue } from "@/components/assignments/assignment-status";
import {
	type ClassTabParam,
	isClassTabParam,
} from "@/components/class-detail/class-detail-tabs";
import { ClassNotesCard } from "@/components/class-detail/class-notes-card";
import { ClassRosterActions } from "@/components/class-detail/class-roster-actions";
import { ClassRosterTab } from "@/components/class-detail/class-roster-tab";
import { ClassSessionsManageModal } from "@/components/class-detail/class-sessions-manage-modal";
import { ClassSessionsSection } from "@/components/class-detail/class-sessions-section";
import { ClassSharedMaterialsTab } from "@/components/class-detail/class-shared-materials-tab";
import { ClassTodoStrip } from "@/components/class-detail/class-todo-strip";
import { CurriculumManagementSection } from "@/components/class-detail/curriculum-management-section";
import type {
	OccurrenceActionResult,
	OccurrenceEditPayload,
} from "@/components/class-detail/session-actions-modal";
import {
	type SimpleClassAction,
	SimpleClassActions,
} from "@/components/class-detail/simple/simple-class-actions";
import { SimpleClassTabs } from "@/components/class-detail/simple/simple-class-tabs";
import {
	type SimpleClassView,
	simpleTabOf,
	simpleViewOf,
	tabParamOf,
} from "@/components/class-detail/simple/simple-class-view";
import { ViewSwitch } from "@/components/class-detail/view-switch";
import { AssignClassPromptModal } from "@/components/classes/assign-class-prompt-modal";
import { ClassAssignmentsTab } from "@/components/classes/class-assignments-tab";
import { ClassStudyPackSection } from "@/components/classes/class-study-pack-section";
import { ClassTeachersLine } from "@/components/classes/class-teachers-line";
import { AddClassSessionModal } from "@/components/modals/add-class-session-modal";
import { ClassStatusModal } from "@/components/modals/class-status-modal";
import {
	ConfirmOpeningModal,
	type OpeningRosterEntry,
} from "@/components/modals/confirm-opening-modal";
import { EditClassFeeModal } from "@/components/modals/edit-class-fee-modal";
import { EditClassModal } from "@/components/modals/edit-class-modal";
import { EnrollStudentModal } from "@/components/modals/enroll-student-modal";
import { ImportSyllabusModal } from "@/components/modals/import-syllabus-modal";
import { isTestSessionKind } from "@/components/syllabus/lesson-kind";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, StatCard } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import { Section } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { VocabDeckList } from "@/components/vocab/vocab-deck-list";
import {
	type AssignmentFilter,
	matchesAssignmentFilter,
	targetsAwaitingGrade,
} from "@/lib/class-assignment-work";
import {
	classSessionProgress,
	classSubmissionStat,
	isSubmissionTargetSubmitted,
} from "@/lib/class-card-stats";
import { useIsClassScoped } from "@/lib/class-scope";
import {
	formatSessionDate,
	isSessionMissingAttendance,
	resolveClassSessions,
	sessionLessonInfo,
	sessionStatus,
	sessionStudents,
} from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { isExamLocked } from "@/lib/exam-lock";
import { formatSchedule } from "@/lib/format-schedule";
import { isHttpError } from "@/lib/kernel-load-state";
import { occurrenceSummary } from "@/lib/kernel-outcome";
import { CLASS_TYPE_LABELS } from "@/lib/mock-data";
import { PORTAL } from "@/lib/portal";
import { makeupDateForShift } from "@/lib/repos/holidays";
import { useCanWriteClassMaterials } from "@/lib/repos/materials";
import { notificationLogsAllQueryKey } from "@/lib/repos/notifications";
import { useClasses } from "@/lib/repos/use-classes";
import { useClassCurriculum } from "@/lib/repos/use-syllabus";
import { rosterDebtByStudent } from "@/lib/tuition-from-kernel";
import { useDirectKernelAction } from "@/lib/use-direct-kernel-action";
import { useTeacherUiMode } from "@/lib/use-teacher-ui-mode";
import { isValidISODate, todayISOVietnam } from "@/lib/week-grid";

type PracticeMode = "sessions" | "assignments" | "study-pack";

export type ClassDetailSearch = {
	tab?: ClassTabParam;
	assignmentId?: string;
	/** Buổi đang chọn (`yyyy-mm-dd`), để mở thẳng, tải lại và chia sẻ được. */
	session?: string;
	/** Mở sẵn hộp điểm danh của `session`; đóng hộp thì tham số này được gỡ. */
	action?: "attendance";
} & QuestionTypeStatsSearchParams;

export function validateClassDetailSearch(
	search: Record<string, unknown>,
): ClassDetailSearch {
	const tab = search.tab;
	const rawAssignmentId =
		typeof search.assignmentId === "string" ? search.assignmentId.trim() : "";
	const validTab =
		typeof tab === "string" && isClassTabParam(tab) ? tab : undefined;
	const session =
		typeof search.session === "string" && isValidISODate(search.session)
			? search.session
			: undefined;
	return {
		...(validTab ? { tab: validTab } : {}),
		...(rawAssignmentId.length > 0 ? { assignmentId: rawAssignmentId } : {}),
		...(session ? { session } : {}),
		...(session && search.action === "attendance"
			? { action: "attendance" as const }
			: {}),
		...(validTab === "stats"
			? parseStatsFilterSearch(search, { includeStudentId: true })
			: {}),
	};
}

export const Route = createFileRoute("/_auth/classes/$classId")({
	validateSearch: validateClassDetailSearch,
	component: ClassDetailRoute,
	notFoundComponent: ClassNotFound,
});

function ClassNotFound() {
	const isClassScoped = useIsClassScoped();
	return (
		<Card variant="white" className="mx-auto mt-16 max-w-md text-center">
			<h1 className="font-semibold text-xl">Không tìm thấy lớp</h1>
			<p className="mt-2 text-muted-foreground text-sm">
				{isClassScoped
					? "Lớp này không tồn tại hoặc bạn chưa được phân công lớp này."
					: "Lớp này không tồn tại hoặc dữ liệu demo đã được reset."}
			</p>
			<Link to="/classes" className={backButtonVariants({ className: "mt-4" })}>
				<BackButtonIcon />
				Về danh sách lớp
			</Link>
		</Card>
	);
}

/** Ghi chú nằm dưới danh sách học viên, nên link `?tab=notes` phải cuộn tới nó. */
function scrollToElement(element: HTMLElement | null) {
	element?.scrollIntoView?.({ block: "center" });
}

function ClassDetailRoute() {
	const { classId } = Route.useParams();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { dispatch, refresh } = useData();

	/**
	 * #98 threaded occurrence writes: ONE toast per action composed at this
	 * level from the server payload `{updated, skipped}` (+ reason guidance),
	 * plus the reconcile pass for committed/outcome-unknown results. The
	 * modal itself stays dispatch-free per the #91 callback contract.
	 */
	async function runOccurrenceWrite(
		action: Parameters<typeof dispatch>[0],
		successText: string,
	): Promise<OccurrenceActionResult> {
		const result = await dispatch(action);
		const summary = occurrenceSummary(result, successText);
		toast[summary.kind](summary.message);
		const failureCode =
			result.kind === "definite-failure"
				? (result.code ??
					(isHttpError(result.error) ? result.error.code : undefined))
				: undefined;
		if (
			result.kind === "committed" ||
			result.kind === "outcome-unknown" ||
			failureCode === CLASS_ERROR_CODES.CLASS_PAUSED ||
			failureCode === RECORDING_ERROR_CODES.LOCKED
		) {
			await refresh();
		}
		// committed counts as landed for UX truthfulness: the write IS saved;
		// the toast prefix already carries the refetch caveat.
		const landed = result.kind === "refreshed" || result.kind === "committed";
		return {
			ok: landed,
			updated: "updated" in result ? result.updated : undefined,
			skipped: "skipped" in result ? result.skipped : undefined,
			reason:
				result.kind === "definite-failure" && "reason" in result
					? result.reason
					: undefined,
			code: failureCode,
		};
	}

	const handleCompleteOccurrence = (dateISO: string) =>
		runOccurrenceWrite(
			{ type: "session-check-in", classId, date: dateISO },
			"Đã hoàn thành buổi.",
		);

	const handleCancelOccurrence = (dateISO: string) =>
		runOccurrenceWrite(
			{ type: "session-cancel", classId, date: dateISO },
			"Đã hủy buổi.",
		);

	const handleSaveOccurrenceEdit = (
		dateISO: string,
		payload: OccurrenceEditPayload,
	) =>
		runOccurrenceWrite(
			{ type: "session-edit", classId, date: dateISO, payload },
			payload.moveDate !== undefined ? "Đã dời buổi." : "Đã cập nhật buổi.",
		).then((result) => {
			// Buổi đổi ngày thì khung chi tiết đi theo ngày mới.
			if (result.ok && payload.moveDate !== undefined) {
				followMovedSession(dateISO, payload.moveDate);
			}
			return result;
		});
	const handleDeleteOccurrence = (dateISO: string) =>
		runOccurrenceWrite(
			{ type: "delete-session-occurrence", classId, date: dateISO },
			"Đã xóa buổi học.",
		);
	const { classById } = useClasses();
	const { studentById, data } = useData();
	const isSimple = useTeacherUiMode() === "simple";
	const canWriteMaterials = useCanWriteClassMaterials();
	const { run, isPending, busy } = useDirectKernelAction();
	const search = Route.useSearch();
	// Giao diện gọn luôn lấy buổi đang chọn từ URL. Giao diện đầy đủ chỉ làm vậy
	// khi được mở bằng link tới một buổi; còn lại lựa chọn nằm trong state.
	const sessionInUrl = isSimple || search.session !== undefined;
	const sessionSearch: ClassDetailSearch = search.session
		? { session: search.session }
		: {};
	const navigateSearch = (next: ClassDetailSearch) =>
		void navigate({
			to: "/classes/$classId",
			params: { classId },
			search: next,
			replace: true,
			resetScroll: false,
		});
	// Ghi buổi học là bất đồng bộ: khi xong, trang có thể đã sang lớp khác.
	const currentPageRef = useRef<{
		classId: string;
		search: ClassDetailSearch;
	} | null>(null);
	useEffect(() => {
		currentPageRef.current = { classId, search };
		return () => {
			currentPageRef.current = null;
		};
	}, [classId, search]);
	// Giá trị legacy (sessions/assignments/study-pack) map sang tab gộp lúc render; URL
	// giữ nguyên giá trị cũ cho tới khi người dùng bấm tab (#391).
	const activeTab =
		search.tab === "sessions" ||
		search.tab === "assignments" ||
		search.tab === "study-pack"
			? "sessions-practice"
			: (search.tab ?? "sessions-practice");
	const [tab, setTab] = useState<string>(activeTab);
	const [statsFilters, setStatsFilters] =
		useState<QuestionTypeStatsFilterState>(() =>
			resolveStatsFilterState(search, { mode: "assignment" }),
		);
	useEffect(() => {
		if (search.tab === "stats") {
			setTab("stats");
			setStatsFilters(resolveStatsFilterState(search, { mode: "assignment" }));
		}
	}, [search]);
	const [manageOpen, setManageOpen] = useState(false);
	const [addSessionOpen, setAddSessionOpen] = useState(false);
	const [importSyllabusOpen, setImportSyllabusOpen] = useState(false);
	// "← Về lớp" của trang chấm phát `?tab=assignments` (#319) nên mở lại đúng
	// danh sách tất cả bài giao.
	const [practiceMode, setPracticeMode] = useState<PracticeMode>(() =>
		search.tab === "study-pack" || search.tab === "assignments"
			? search.tab
			: "sessions",
	);
	const [assignmentFilter, setAssignmentFilter] =
		useState<AssignmentFilter>("all");
	const [pickedSession, setPickedSession] = useState<{
		classId: string;
		dateISO: string;
		detailOpen: boolean;
	} | null>(null);
	/** Buổi trong URL mà giáo viên đã quay về danh sách (màn hình nhỏ). */
	const [closedDetailISO, setClosedDetailISO] = useState<string | null>(null);
	const [materialPickerOpen, setMaterialPickerOpen] = useState(false);
	const [consumedStudyPackAssignmentKey, setConsumedStudyPackAssignmentKey] =
		useState<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-focus study-pack sub-tab when navigating to a new target assignmentId
	useEffect(() => {
		if (search.tab === "study-pack" || search.tab === "assignments") {
			setTab("sessions-practice");
			setPracticeMode(search.tab);
		}
	}, [search.tab, search.assignmentId]);
	const [assignModalOpen, setAssignModalOpen] = useState(false);
	const [assignSessionDate, setAssignSessionDate] = useState<string | null>(
		null,
	);
	const [addStudentOpen, setAddStudentOpen] = useState(false);
	const [feeModalOpen, setFeeModalOpen] = useState(false);
	const [editModalOpen, setEditModalOpen] = useState(false);
	const [statusModalOpen, setStatusModalOpen] = useState(false);
	const [confirmOpeningOpen, setConfirmOpeningOpen] = useState(false);
	// Gắn nháp ghi chú với lớp: chuyển lớp mà trang không mount lại thì nháp của
	// lớp trước không được hiện, càng không được lưu, vào lớp sau.
	const [notesDraft, setNotesDraft] = useState<{
		classId: string;
		text: string;
	} | null>(null);
	const notes = notesDraft?.classId === classId ? notesDraft.text : null;
	const prevClassIdRef = useRef(classId);
	useEffect(() => {
		if (prevClassIdRef.current === classId) return;
		prevClassIdRef.current = classId;
		setAssignModalOpen(false);
		setAssignSessionDate(null);
		setConfirmOpeningOpen(false);
		setAssignmentFilter("all");
		setPickedSession(null);
		setClosedDetailISO(null);
		setMaterialPickerOpen(false);
		setNotesDraft(null);
	}, [classId]);
	const handlePracticeModeChange = (next: PracticeMode) => {
		setPracticeMode(next);
		navigateSearch({
			...sessionSearch,
			...(next === "sessions" ? {} : { tab: next }),
		});
	};
	const openAssignModal = (dateISO: string | null) => {
		setAssignSessionDate(dateISO);
		setAssignModalOpen(true);
	};
	const statsSearch = (
		filters: QuestionTypeStatsFilterState,
	): ClassDetailSearch => ({
		...sessionSearch,
		tab: "stats",
		...serializeStatsFilterSearch(filters, {
			defaultMode: "assignment",
			includeStudentId: true,
		}),
	});
	const openSimpleView = (view: SimpleClassView) => {
		if (view === "stats") {
			navigateSearch(statsSearch(statsFilters));
			return;
		}
		const tabParam = tabParamOf(view);
		navigateSearch({
			...sessionSearch,
			...(tabParam ? { tab: tabParam } : {}),
		});
	};
	const openSession = (dateISO: string) => {
		if (sessionInUrl) {
			setTab("sessions-practice");
			setPracticeMode("sessions");
			setClosedDetailISO(null);
			navigateSearch({ session: dateISO });
			return;
		}
		setPickedSession({ classId, dateISO, detailOpen: true });
		if (practiceMode !== "sessions") handlePracticeModeChange("sessions");
	};
	const followMovedSession = (fromISO: string, toISO: string) => {
		if (!sessionInUrl) {
			setPickedSession((prev) =>
				prev
					? { ...prev, dateISO: toISO }
					: { classId, dateISO: toISO, detailOpen: true },
			);
			return;
		}
		const page = currentPageRef.current;
		if (page?.classId !== classId) return;
		if (page.search.session && page.search.session !== fromISO) return;
		navigateSearch({ ...page.search, session: toISO, action: undefined });
	};
	const openAssignments = (filter: AssignmentFilter) => {
		setAssignmentFilter(filter);
		if (isSimple) {
			openSimpleView("assignments");
		} else if (practiceMode !== "assignments") {
			handlePracticeModeChange("assignments");
		}
	};
	const handleTabChange = (nextTab: string) => {
		setTab(nextTab);
		if (nextTab !== "sessions-practice") {
			setPracticeMode("sessions");
		}
		if (nextTab === "stats") {
			navigateSearch(statsSearch(statsFilters));
			return;
		}
		navigateSearch({
			...sessionSearch,
			...(nextTab === "sessions-practice"
				? {}
				: { tab: nextTab as ClassTabParam }),
		});
	};
	const handleStatsFiltersChange = (next: QuestionTypeStatsFilterState) => {
		setStatsFilters(next);
		navigateSearch(statsSearch(next));
	};
	const sy = useClassCurriculum(classId);
	const cls = classById(classId);
	const isPaused = cls?.status === "paused";
	const canToggleStatus = canManageClassStatus(data.viewer?.role ?? "teacher");
	const canManageSessions = canManageClassSessions(
		data.viewer?.role ?? "teacher",
	);
	// Hồ sơ lớp, ghi danh, học phí và giáo trình gốc do chủ trung tâm quản lý.
	const isClassScoped = isClassScopedRole(data.viewer?.role);
	const canResetZoom = canManageZoomMeetings(data?.viewer?.role);
	const classLessonsForClass = useMemo(
		() => data.lessons.filter((l) => l.classId === classId),
		[data.lessons, classId],
	);
	const classSessionsForClass = useMemo(
		() => (data.classSessions ?? []).filter((cs) => cs.classId === classId),
		[data.classSessions, classId],
	);
	const hasRealSessions =
		classLessonsForClass.length > 0 || classSessionsForClass.length > 0;
	const isManual =
		!sy &&
		(cls?.schedulingMode === "manual" || classSessionsForClass.length > 0);
	const holidayCancelDatesForClass = useMemo(
		() =>
			(data.holidayCancels ?? [])
				.filter((hc) => hc.classId === classId)
				.map((hc) => hc.date),
		[data.holidayCancels, classId],
	);
	const holidayShiftsForClass = useMemo(
		() =>
			(data.holidayShifts ?? [])
				.filter((hs) => hs.classId === classId)
				.map((hs) => ({
					originalDate: hs.originalDate,
					makeupDate: hs.makeupDate,
				})),
		[data.holidayShifts, classId],
	);
	const startDateEditability = cls
		? evaluateClassStartDateEditability({
				schedule: cls.schedule,
				sessionsTotal: cls.sessionsTotal,
				isManual,
				lessons: classLessonsForClass.map((l) => ({
					date: l.date ?? null,
					status: l.status,
					enrollmentKey: l.sid,
					attendance: l.attendance,
					attendanceNote: l.attendanceNote,
				})),
				holidayCancelDates: holidayCancelDatesForClass,
				holidayShifts: holidayShiftsForClass,
			})
		: { editable: false as const, reason: "class-started" as const };
	const scheduleEditability = cls
		? evaluateClassScheduleEditability({
				startDate: cls.startDate,
				todayVN: todayISOVietnam(),
				schedule: cls.schedule,
				sessionsTotal: cls.sessionsTotal,
				isManual,
				lessons: classLessonsForClass.map((l) => ({
					date: l.date ?? null,
					status: l.status,
					enrollmentKey: l.sid,
					attendance: l.attendance,
					attendanceNote: l.attendanceNote,
				})),
				classSessionDates: classSessionsForClass.map((cs) => cs.date),
				holidayCancelDates: holidayCancelDatesForClass,
				holidayShifts: holidayShiftsForClass,
			})
		: { editable: false as const, reason: "class-started" as const };
	const canAddManualSession =
		!isPaused && !sy && (isManual || classLessonsForClass.length === 0);
	const canImportSyllabus =
		!isClassScoped &&
		!sy &&
		classSessionsForClass.length === 0 &&
		classLessonsForClass.length === 0;

	useEffect(() => {
		if (!sy && manageOpen) setManageOpen(false);
		const closedByPause =
			isPaused && (addSessionOpen || addStudentOpen || confirmOpeningOpen);
		if (!canAddManualSession && addSessionOpen) setAddSessionOpen(false);
		if (!canImportSyllabus && importSyllabusOpen) setImportSyllabusOpen(false);
		if (isPaused && addStudentOpen) setAddStudentOpen(false);
		if (isPaused && confirmOpeningOpen) setConfirmOpeningOpen(false);
		if (closedByPause) {
			toast.error("Lớp đang tạm dừng — thao tác này tạm khóa.");
		}
	}, [
		isPaused,
		sy,
		manageOpen,
		canAddManualSession,
		addSessionOpen,
		addStudentOpen,
		confirmOpeningOpen,
		canImportSyllabus,
		importSyllabusOpen,
	]);

	if (!cls) {
		throw notFound();
	}
	const isOpeningConfirmed =
		(cls.openingAnnouncementVersion ?? 0) > 0 ||
		Boolean(cls.openingConfirmedAt);
	const classLessons = data.lessons.filter((l) =>
		cls.studentIds.includes(l.sid),
	);
	const sessionProgress = classSessionProgress(cls);
	const pct =
		cls.sessionsTotal > 0
			? Math.min(
					100,
					Math.round((sessionProgress.elapsed / cls.sessionsTotal) * 100),
				)
			: 0;
	const classAssignments = useMemo(() => {
		return (data.classAssignments ?? []).filter((ca) => ca.classId === classId);
	}, [data.classAssignments, classId]);
	const resolvedSessions = useMemo(
		() =>
			resolveClassSessions({
				cls,
				lessons: classLessonsForClass,
				syllabus: sy,
				classSessions: classSessionsForClass,
			}),
		[cls, classLessonsForClass, sy, classSessionsForClass],
	);
	const validAssignSessions = useMemo(() => {
		const resolved = resolvedSessions;
		const projected =
			!resolved.isManual &&
			classLessonsForClass.length === 0 &&
			resolved.sessions !== null;
		if (
			projected ||
			!resolved.sessions ||
			!resolved.sessions.every((s) => s.mode === "v2")
		) {
			return [];
		}
		const shifts = data.holidayShifts ?? [];
		return resolved.sessions
			.filter((s) => {
				const st = sessionStatus(s);
				const shifted =
					s.rows.length === 0 &&
					makeupDateForShift({ holidayShifts: shifts }, cls.id, s.dateISO) !==
						null;
				return st !== "holiday" && st !== "cancelled" && !shifted;
			})
			.map((s) => {
				const info = sessionLessonInfo(s, sy);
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
	}, [resolvedSessions, cls, classLessonsForClass, sy, data.holidayShifts]);
	// "Hôm nay" tính trong memo (#322): data đổi/reload là tính lại; tab mở
	// qua nửa đêm không tự chuyển "Quá hạn" cho tới khi có refetch — chấp nhận.
	const rosterDebt = useMemo(
		() =>
			rosterDebtByStudent(
				classId,
				data.enrollments,
				data.invoices,
				todayISOVietnam(),
			),
		[classId, data.enrollments, data.invoices],
	);
	const openedAssignments = useMemo(
		() => classAssignments.filter((ca) => !isExamLocked(ca)),
		[classAssignments],
	);
	const totalTargetsCount = useMemo(() => {
		return openedAssignments.reduce((acc, ca) => acc + ca.targets.length, 0);
	}, [openedAssignments]);
	const doneTargetsCount = useMemo(() => {
		return openedAssignments.reduce(
			(acc, ca) =>
				acc + ca.targets.filter((t) => isSubmissionTargetSubmitted(t)).length,
			0,
		);
	}, [openedAssignments]);
	const submissionStat = classSubmissionStat({
		submitted: doneTargetsCount,
		totalSlots: totalTargetsCount,
		assignmentCount: openedAssignments.length,
		lockedCount: classAssignments.length - openedAssignments.length,
	});
	const nowMs = Date.now();
	const todayISO = todayISOVietnam();
	const unmarkedSessionDates = isPaused
		? []
		: (resolvedSessions.sessions ?? [])
				.filter((s) => isSessionMissingAttendance(s, todayISO))
				.map((s) => s.dateISO);
	const awaitingGradeCount = classAssignments.reduce(
		(sum, ca) => sum + targetsAwaitingGrade(ca, data.assignmentPrompts).length,
		0,
	);
	const missingSubmissionCount = classAssignments.filter((ca) =>
		matchesAssignmentFilter(ca, "missing", { todayISO, nowMs }),
	).length;
	// Ngày trong URL không khớp buổi nào thì coi như chưa chọn, để danh sách tự
	// mở buổi mặc định.
	const urlSessionISO =
		resolvedSessions.sessions?.find((s) => s.dateISO === search.session)
			?.dateISO ?? null;
	const activePick = sessionInUrl
		? urlSessionISO !== null
			? {
					dateISO: urlSessionISO,
					detailOpen: closedDetailISO !== urlSessionISO,
				}
			: null
		: pickedSession?.classId === classId
			? pickedSession
			: null;
	const openingRoster = useMemo<OpeningRosterEntry[]>(() => {
		const seen = new Set<string>();
		const entries: OpeningRosterEntry[] = [];
		for (const sid of cls.studentIds) {
			if (seen.has(sid)) continue;
			const student = studentById(sid);
			if (student) {
				seen.add(sid);
				entries.push({ student, isInvited: false });
			}
		}
		for (const sid of cls.invitedStudentIds ?? []) {
			if (seen.has(sid)) continue;
			const student = studentById(sid);
			if (student) {
				seen.add(sid);
				entries.push({ student, isInvited: true });
			}
		}
		return entries;
	}, [cls.studentIds, cls.invitedStudentIds, studentById]);

	const effectiveOpeningSessionsTotal = useMemo(() => {
		if (!isManual && cls.sessionsTotal === 0 && sy) {
			const lessonCount = sy.modules.reduce(
				(sum, mod) => sum + mod.lessons.length,
				0,
			);
			if (lessonCount > 0) return lessonCount;
		}
		return cls.sessionsTotal;
	}, [isManual, cls.sessionsTotal, sy]);

	const openingSessionEndDate = useMemo(
		() =>
			resolveClassExpectedEndDate({
				startDate: cls.startDate,
				scheduleRaw: cls.schedule,
				sessionsTotal: effectiveOpeningSessionsTotal,
				isManual,
				lessons: classLessonsForClass,
				classSessions: classSessionsForClass,
				holidayShiftOriginalDates: holidayShiftsForClass.map(
					(s) => s.originalDate,
				),
				holidayCancelDates: holidayCancelDatesForClass,
			}),
		[
			cls.startDate,
			cls.schedule,
			effectiveOpeningSessionsTotal,
			isManual,
			classLessonsForClass,
			classSessionsForClass,
			holidayShiftsForClass,
			holidayCancelDatesForClass,
		],
	);

	const activeClassStudents = useMemo(
		() =>
			cls.studentIds
				.map((id) => studentById(id))
				.filter((student): student is NonNullable<typeof student> =>
					Boolean(student),
				)
				.map((student) => ({ id: student.id, name: student.name })),
		[cls.studentIds, studentById],
	);

	const renderStats = () => (
		<QuestionTypeStatsPanel
			scope={{ kind: "class", classId: cls.id }}
			filters={statsFilters}
			onFiltersChange={handleStatsFiltersChange}
			returnSource="class-stats"
			students={activeClassStudents}
		/>
	);
	const renderTodoStrip = () => (
		<ClassTodoStrip
			unmarkedSessionDates={unmarkedSessionDates}
			awaitingGradeCount={awaitingGradeCount}
			missingSubmissionCount={missingSubmissionCount}
			onOpenSession={openSession}
			onOpenToGrade={() => openAssignments("to-grade")}
			onOpenMissing={() => openAssignments("missing")}
		/>
	);
	const renderStudyPack = () => (
		<ClassStudyPackSection
			key={`study-pack-${cls.id}`}
			classId={cls.id}
			classStartDate={cls.startDate}
			initialAssignmentId={
				search.assignmentId &&
				consumedStudyPackAssignmentKey !== `${cls.id}:${search.assignmentId}`
					? search.assignmentId
					: undefined
			}
			onConsumeInitialAssignment={(id) =>
				setConsumedStudyPackAssignmentKey(`${cls.id}:${id}`)
			}
		/>
	);
	const renderAssignments = () => (
		<ClassAssignmentsTab
			key={`assign-${classId}`}
			classGroup={cls}
			onOpenAssignModal={() => openAssignModal(null)}
			showAssignAction={!isSimple}
			filter={assignmentFilter}
			onFilterChange={setAssignmentFilter}
			onOpenSession={resolvedSessions.sessions ? openSession : undefined}
			run={run}
			isPending={isPending}
			busy={busy}
		/>
	);
	const renderSessions = () => (
		<ClassSessionsSection
			cls={cls}
			lessons={classLessonsForClass}
			legacyLessons={classLessons}
			syllabus={sy}
			classSessions={classSessionsForClass}
			holidayShifts={data.holidayShifts}
			absenceShifts={data.absenceShifts}
			enrollments={data.enrollments}
			sessionMeetings={data.sessionMeetings}
			canResetZoom={canResetZoom}
			classAssignments={classAssignments}
			onOpenAssignForSession={openAssignModal}
			renderSessionAssignments={(dateISO) => (
				<ClassAssignmentsTab
					key={`assign-${classId}-${dateISO}`}
					classGroup={cls}
					sessionDateISO={dateISO}
					onOpenAssignModal={() => openAssignModal(dateISO)}
					run={run}
					isPending={isPending}
					busy={busy}
				/>
			)}
			selectedDateISO={activePick?.dateISO ?? null}
			onSelectSession={openSession}
			detailOpen={activePick?.detailOpen ?? false}
			onCloseDetail={() => {
				setClosedDetailISO(urlSessionISO);
				setPickedSession((prev) =>
					prev ? { ...prev, detailOpen: false } : prev,
				);
			}}
			attendanceRequested={search.action === "attendance"}
			onAttendanceClose={() => {
				if (search.action) {
					navigateSearch({ ...search, action: undefined });
				}
			}}
			manageActionInMenu={isSimple}
			onRefresh={refresh}
			studentById={studentById}
			run={run}
			onComplete={handleCompleteOccurrence}
			onCancelOccurrence={handleCancelOccurrence}
			onSaveEdit={handleSaveOccurrenceEdit}
			onDeleteOccurrence={handleDeleteOccurrence}
			onAddSession={
				canAddManualSession ? () => setAddSessionOpen(true) : undefined
			}
			onImportSyllabus={
				canImportSyllabus ? () => setImportSyllabusOpen(true) : undefined
			}
			isPending={isPending}
			busy={busy}
		/>
	);
	const renderRoster = () => (
		<>
			{!isClassScoped && (
				<ClassRosterActions
					tuitionFee={cls.tuitionFee}
					onAddStudent={
						isPaused || isSimple ? undefined : () => setAddStudentOpen(true)
					}
					onEditFee={() => setFeeModalOpen(true)}
				/>
			)}
			<ClassRosterTab
				cls={cls}
				data={data}
				studentById={studentById}
				rosterDebt={rosterDebt}
				run={run}
				busy={busy}
			/>
		</>
	);
	const renderCurriculum = () => (
		<Section title="Giáo trình">
			<CurriculumManagementSection
				key={`curriculum-${cls.id}`}
				cls={cls}
				hasRealSessions={hasRealSessions}
				lessons={classLessonsForClass}
				classSessions={classSessionsForClass}
				enrollments={data.enrollments}
				absenceShifts={data.absenceShifts}
				isPaused={isPaused}
				canSyncSessions={canManageSessions}
				run={run}
				isPending={isPending}
				busy={busy}
			/>
		</Section>
	);
	const renderMaterials = () => (
		<ClassSharedMaterialsTab
			key={`materials-${cls.id}`}
			classId={cls.id}
			picker={
				isSimple
					? { open: materialPickerOpen, onOpenChange: setMaterialPickerOpen }
					: undefined
			}
		/>
	);
	const renderVocab = () => <VocabDeckList classId={classId} />;
	const renderNotes = () => (
		<ClassNotesCard
			value={notes ?? cls.notes}
			onChange={(text) => setNotesDraft({ classId, text })}
			saving={isPending("class-notes")}
			disabled={busy}
			onSave={() =>
				void run(
					"class-notes",
					{
						type: "update-class-notes",
						classId: cls.id,
						notes: notes ?? cls.notes,
					},
					"Đã lưu ghi chú.",
				)
			}
		/>
	);

	const simpleView = simpleViewOf(search.tab);
	const syllabusAction: SimpleClassAction | null = sy
		? { label: "Sắp xếp buổi", onClick: () => setManageOpen(true) }
		: null;
	const addSessionAction: SimpleClassAction | null = canAddManualSession
		? { label: "+ Thêm buổi học", onClick: () => setAddSessionOpen(true) }
		: null;
	const canMarkToday =
		!isPaused &&
		(resolvedSessions.sessions ?? []).some(
			(s) =>
				s.dateISO === todayISO &&
				sessionStatus(s) === "upcoming" &&
				sessionStudents(s).length > 0,
		);
	const todayAttendanceAction: SimpleClassAction | null = canMarkToday
		? {
				label: "Điểm danh hôm nay",
				onClick: () => {
					setClosedDetailISO(null);
					navigateSearch({ session: todayISO, action: "attendance" });
				},
			}
		: null;
	const primaryAction = resolvePrimaryAction();
	const moreActions = [
		syllabusAction,
		addSessionAction !== primaryAction ? addSessionAction : null,
		isClassScoped
			? null
			: { label: "Chỉnh sửa", onClick: () => setEditModalOpen(true) },
		canToggleStatus
			? {
					label: isOpeningConfirmed
						? "Thông báo khai giảng"
						: "Chốt khai giảng",
					onClick: () => setConfirmOpeningOpen(true),
					disabled: isPaused,
					hint: isPaused ? "Tạm khóa khi lớp tạm dừng" : undefined,
				}
			: null,
		canToggleStatus
			? {
					label: isPaused ? "Mở lại lớp" : "Tạm dừng lớp",
					onClick: () => setStatusModalOpen(true),
				}
			: null,
	].filter((action) => action !== null);

	/** Việc chính của tab đang mở; khung nhìn đã có nút chính riêng thì để trống. */
	function resolvePrimaryAction(): SimpleClassAction | null {
		const simpleTab = simpleTabOf(simpleView);
		if (simpleTab === "homework") {
			return { label: "+ Giao bài tập", onClick: () => openAssignModal(null) };
		}
		if (simpleTab === "students") {
			return isPaused || isClassScoped
				? null
				: {
						label: "+ Thêm học viên vào lớp",
						onClick: () => setAddStudentOpen(true),
					};
		}
		if (simpleTab === "library") {
			return simpleView === "materials" && canWriteMaterials
				? {
						label: "Chọn từ kho tài liệu",
						onClick: () => setMaterialPickerOpen(true),
					}
				: null;
		}
		return todayAttendanceAction ?? addSessionAction;
	}
	const classSummary = [
		`${cls.studentIds.length} học viên`,
		(cls.invitedStudentIds ?? []).length > 0
			? `${cls.invitedStudentIds.length} chờ xác nhận`
			: null,
		cls.startDate.trim() ? `Từ ${fmtDue(cls.startDate)}` : null,
		sessionProgress.headline,
		sessionProgress.detail,
		classAssignments.length > 0
			? `${submissionStat.num} ${submissionStat.label}`
			: null,
	]
		.filter(Boolean)
		.join(" · ");

	return (
		<div>
			<Link to="/classes" className={backButtonVariants({ className: "mb-4" })}>
				<BackButtonIcon />
				Lớp học
			</Link>
			<PageHead
				kicker={
					<span className="inline-flex flex-wrap items-center gap-2">
						<span>
							{CLASS_TYPE_LABELS[cls.type]} · {formatSchedule(cls.schedule)} ·{" "}
							{cls.mode}
						</span>
						<Badge
							variant={isPaused ? "muted" : "success"}
							dot={!isPaused}
							data-testid="class-status-badge"
						>
							{isPaused ? "Tạm dừng" : "Đang hoạt động"}
						</Badge>
						{isOpeningConfirmed && (
							<Badge variant="success" data-testid="opening-confirmed-badge">
								Đã chốt khai giảng
							</Badge>
						)}
					</span>
				}
				title={cls.name}
				lead={isSimple ? classSummary : undefined}
				action={
					isSimple ? (
						<SimpleClassActions primary={primaryAction} more={moreActions} />
					) : (
						<>
							{canToggleStatus && (
								<Button
									variant="outline"
									size="sm"
									disabled={isPaused}
									title={
										isPaused
											? "Lớp đang tạm dừng — tạm khóa chốt khai giảng"
											: undefined
									}
									onClick={() => setConfirmOpeningOpen(true)}
								>
									{isOpeningConfirmed
										? "Thông báo khai giảng"
										: "Chốt khai giảng"}
								</Button>
							)}
							{canToggleStatus && (
								<Button
									variant="outline"
									size="sm"
									onClick={() => setStatusModalOpen(true)}
								>
									{isPaused ? "Mở lại lớp" : "Tạm dừng lớp"}
								</Button>
							)}
							<Button
								variant="outline"
								size="sm"
								onClick={() => setEditModalOpen(true)}
							>
								Chỉnh sửa
							</Button>
							{sy ? (
								<Button
									size="sm"
									onClick={() => {
										setTab("sessions-practice");
										setManageOpen(true);
									}}
								>
									Sắp xếp buổi
								</Button>
							) : canAddManualSession ? (
								<Button size="sm" onClick={() => setAddSessionOpen(true)}>
									+ Thêm buổi học
								</Button>
							) : null}
						</>
					)
				}
			/>

			{PORTAL === "center" && <ClassTeachersLine classId={classId} />}

			{!isSimple && (
				<div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
					<StatCard
						num={String(cls.studentIds.length)}
						label={
							(cls.invitedStudentIds ?? []).length > 0
								? `học viên · ${cls.invitedStudentIds.length} chờ xác nhận`
								: "học viên"
						}
						sub={
							cls.startDate.trim() ? `Từ ${fmtDue(cls.startDate)}` : undefined
						}
					/>
					<StatCard
						num={`${sessionProgress.elapsed}/${cls.sessionsTotal}`}
						label="buổi đã diễn ra"
						sub={sessionProgress.detail ?? `${pct}% giáo trình`}
					/>
					<StatCard
						num={sy ? String(sy.totalLessons) : "—"}
						label="bài trong giáo trình"
					/>
					<StatCard
						num={submissionStat.num}
						label={submissionStat.label}
						sub={submissionStat.sub}
					/>
				</div>
			)}

			{isSimple ? (
				<SimpleClassTabs
					view={simpleView}
					onViewChange={openSimpleView}
					assignmentCount={classAssignments.length}
					panels={{
						sessions: () => (
							<>
								<div className={cn(activePick?.detailOpen && "max-lg:hidden")}>
									{renderTodoStrip()}
								</div>
								{renderSessions()}
							</>
						),
						curriculum: renderCurriculum,
						assignments: () => (
							<>
								{renderTodoStrip()}
								{renderAssignments()}
							</>
						),
						"study-pack": renderStudyPack,
						stats: renderStats,
						students: () => (
							<>
								{renderRoster()}
								<div ref={search.tab === "notes" ? scrollToElement : undefined}>
									{renderNotes()}
								</div>
							</>
						),
						materials: renderMaterials,
						vocab: renderVocab,
					}}
				/>
			) : (
				<>
					<Tabs
						tabs={[
							{ id: "sessions-practice", label: "Buổi học & luyện tập" },
							{ id: "roster", label: "Học viên" },
							{
								id: "stats",
								label: "Thống kê dạng bài",
								testId: "class-tab-stats",
							},
							{ id: "curriculum", label: "Giáo trình" },
							{ id: "materials", label: "Tài liệu chung" },
							{ id: "vocab", label: "Từ vựng" },
							{ id: "notes", label: "Ghi chú" },
						]}
						active={tab}
						onChange={handleTabChange}
					/>
					{tab === "stats" && renderStats()}
					{tab === "vocab" && renderVocab()}
					{tab === "sessions-practice" && (
						<div className="space-y-4">
							<ViewSwitch
								label="Chế độ luyện tập"
								options={[
									{ id: "sessions", label: "Theo buổi" },
									{
										id: "assignments",
										label: "Tất cả bài giao",
										count: classAssignments.length,
									},
									{ id: "study-pack", label: "Self Study Plan" },
								]}
								active={practiceMode}
								onChange={handlePracticeModeChange}
							/>
							{practiceMode !== "study-pack" && renderTodoStrip()}
							{practiceMode === "study-pack"
								? renderStudyPack()
								: practiceMode === "assignments"
									? renderAssignments()
									: renderSessions()}
						</div>
					)}
					{tab === "roster" && (
						<div className="space-y-4">{renderRoster()}</div>
					)}
					{tab === "curriculum" && renderCurriculum()}
					{tab === "materials" && renderMaterials()}
					{tab === "notes" && renderNotes()}
				</>
			)}

			<ClassSessionsManageModal
				key={`manage-sessions-${cls.id}`}
				open={manageOpen && Boolean(sy)}
				onClose={() => setManageOpen(false)}
				cls={cls}
				lessons={classLessonsForClass}
				classSessions={classSessionsForClass}
				enrollments={data.enrollments}
				absenceShifts={data.absenceShifts}
				isPaused={isPaused}
				canSyncSessions={canManageSessions}
				run={run}
				isPending={isPending}
				busy={busy}
			/>
			<AddClassSessionModal
				key={`add-session-${cls.id}`}
				open={addSessionOpen && canAddManualSession}
				onClose={() => setAddSessionOpen(false)}
				cls={cls}
				existingDateISOs={classSessionsForClass.map((cs) => cs.date)}
			/>
			<ImportSyllabusModal
				key={`import-sessions-${cls.id}`}
				open={importSyllabusOpen && canImportSyllabus}
				onClose={() => setImportSyllabusOpen(false)}
				classId={cls.id}
			/>
			{!isClassScoped && (
				<>
					<EnrollStudentModal
						key={`enroll-student-${cls.id}`}
						open={addStudentOpen && !isPaused}
						onClose={() => setAddStudentOpen(false)}
						classId={cls.id}
					/>
					<EditClassFeeModal
						key={`edit-fee-${cls.id}`}
						open={feeModalOpen}
						onClose={() => setFeeModalOpen(false)}
						classId={cls.id}
						current={cls.tuitionFee}
					/>
					<EditClassModal
						key={`edit-class-${cls.id}`}
						open={editModalOpen}
						onClose={() => setEditModalOpen(false)}
						cls={cls}
						hasRealSessions={hasRealSessions}
						isManual={isManual}
						scheduleLocked={!scheduleEditability.editable}
						scheduleLockReason={scheduleEditability.reason}
						canEditSchedule={canToggleStatus}
						startDateLocked={!startDateEditability.editable}
						startDateLockReason={startDateEditability.reason}
						canEditStartDate={canToggleStatus}
						existingClasses={data.classes}
					/>
					<ClassStatusModal
						key={`class-status-${cls.id}`}
						open={statusModalOpen}
						onClose={() => setStatusModalOpen(false)}
						cls={cls}
					/>
					<ConfirmOpeningModal
						key={`confirm-opening-${cls.id}`}
						open={confirmOpeningOpen && !isPaused}
						onClose={() => setConfirmOpeningOpen(false)}
						cls={cls}
						hasRealSessions={hasRealSessions}
						isManual={isManual}
						startDateLocked={!startDateEditability.editable}
						startDateLockReason={startDateEditability.reason}
						expectedEndDate={openingSessionEndDate}
						effectiveSessionsTotal={effectiveOpeningSessionsTotal}
						roster={openingRoster}
						onConfirmed={async () => {
							await refresh();
							await queryClient.invalidateQueries({
								queryKey: notificationLogsAllQueryKey,
							});
						}}
					/>
				</>
			)}
			<AssignClassPromptModal
				key={`assign-prompt-${cls.id}`}
				open={assignModalOpen}
				onClose={() => {
					setAssignModalOpen(false);
					setAssignSessionDate(null);
				}}
				classGroup={cls}
				sessions={validAssignSessions}
				defaultSessionDate={assignSessionDate}
				// Bài vừa giao phải thấy ngay, dù bộ lọc đang chọn không khớp nó.
				onAssigned={() => {
					setAssignmentFilter("all");
					if (isSimple && simpleTabOf(simpleView) === "homework") {
						openSimpleView("assignments");
					}
				}}
				onRequestAddStudent={
					isPaused || isClassScoped
						? undefined
						: () => {
								setAssignModalOpen(false);
								if (isSimple) openSimpleView("students");
								else handleTabChange("roster");
								setAddStudentOpen(true);
							}
				}
			/>
		</div>
	);
}
