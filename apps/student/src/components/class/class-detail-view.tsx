import { Link } from "@tanstack/react-router";
import {
	classTypeUsesBand,
	type StudentAssignment,
	type StudentClassDetail,
} from "@teacher-os/api/contracts";
import {
	formatCommunicationScore,
	isCommunicationScore,
} from "@teacher-os/api/lib/ielts-band";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import {
	ArrowRight,
	BookOpen,
	CircleCheck,
	ClipboardCheck,
	Pin,
	Target,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClassAssignmentsTab } from "@/components/class/class-assignments-tab";
import {
	type AssignmentTabFilter,
	buildClassDetailSearch,
	type ClassDetailSearchState,
	type ClassTabId,
	isClassAssignmentDueNow,
	type JourneyFilter,
	type MaterialKindFilter,
	resolveAssignmentExpectedDateISO,
} from "@/components/class/class-detail-helpers";
import { ClassInfoCard } from "@/components/class/class-info-card";
import { ClassLessonList } from "@/components/class/class-lesson-list";
import { ClassMaterialsTab } from "@/components/class/class-materials-tab";
import { RingStat } from "@/components/class/ring-stat";
import { AssignmentLink } from "@/components/overview/assignment-link";
import { Badge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/tabs";
import {
	calculateIeltsBand,
	deriveAssignmentStatus,
} from "@/lib/assignment-status";
import { cn } from "@/lib/cn";
import { collapseTestDeliveries } from "@/lib/test-delivery";

function BackHomeLink({ children }: { children: string }) {
	return (
		<Link to="/" className={backButtonVariants({ className: "mb-4" })}>
			{/* Icon trang trí: accessible name giữ đúng "Trang chủ" (e2e bấm
			 * link exact name này để về overview). */}
			<BackButtonIcon />
			{children}
		</Link>
	);
}

const CLASS_TABS: readonly { id: ClassTabId; label: string }[] = [
	{ id: "journey", label: "Hành trình học" },
	{ id: "assignments", label: "Bài tập" },
	{ id: "materials", label: "Tài liệu chung" },
];

const CLASS_STATUS_LABEL: Record<string, string> = {
	active: "Đang học",
	completed: "Đã kết thúc",
	archived: "Đã lưu trữ",
	paused: "Tạm dừng",
};

/** Số liệu Ring tính từ dữ liệu thật của trang chi tiết lớp (#378). */
interface ClassRingStats {
	held: number;
	totalSessions: number;
	attended: number;
	assignmentsDone: number;
	assignmentsTotal: number;
	/** Band trung bình các bài đã chấm (thang 9); null khi chưa có bài chấm. */
	averageBand: number | null;
	gradedCount: number;
	/** Điểm trung bình thang 100 cho lớp giao tiếp; null khi chưa có bài chấm thang 100. */
	averageCommunicationScore: number | null;
	commGradedCount: number;
}

function computeRingStats(detail: StudentClassDetail): ClassRingStats {
	const isExcusedShift = (l: StudentClassDetail["lessons"][number]) =>
		l.status === "absent" && l.attendance === "excused_shift";
	const heldLessons = detail.lessons.filter(
		(l) =>
			(l.status === "completed" || l.status === "absent") && !isExcusedShift(l),
	);
	const attended = heldLessons.filter(
		(l) => l.status === "completed" && l.attendance !== "unexcused",
	).length;
	// TOS-11 (I4): buổi `holiday` ("Nghỉ lễ — Đã dời lịch") và `excused_shift`
	// (đã sinh buổi bù cuối khóa) không tính vào tổng số buổi để giữ nguyên mẫu số khóa.
	const teachingSessions = detail.lessons.filter(
		(l) => l.status !== "holiday" && !isExcusedShift(l),
	);
	const entries = collapseTestDeliveries(detail.assignments);
	const submitted = entries.filter(
		(a) =>
			a.submittedAt != null ||
			a.gradedAt != null ||
			a.gradeScore != null ||
			a.scores != null,
	);
	const gradedBands = detail.assignments
		.map((a) => calculateIeltsBand(a.scores))
		.filter((b): b is number => b != null);
	const averageBand =
		gradedBands.length > 0
			? gradedBands.reduce((sum, b) => sum + b, 0) / gradedBands.length
			: null;
	const commScores = detail.assignments
		.filter(
			(a) =>
				a.gradeScale === "communication_100" &&
				a.gradeScore != null &&
				isCommunicationScore(a.gradeScore),
		)
		.map((a) => a.gradeScore as number);
	const averageCommunicationScore =
		commScores.length > 0
			? commScores.reduce((sum, s) => sum + s, 0) / commScores.length
			: null;
	return {
		held: heldLessons.length,
		totalSessions: teachingSessions.length,
		attended,
		assignmentsDone: submitted.length,
		assignmentsTotal: entries.length,
		averageBand,
		gradedCount: gradedBands.length,
		averageCommunicationScore,
		commGradedCount: commScores.length,
	};
}

function compareNullableNum(
	a: number | null | undefined,
	b: number | null | undefined,
): number {
	const left = a ?? null;
	const right = b ?? null;
	if (left === right) return 0;
	if (left === null) return 1;
	if (right === null) return -1;
	return left - right;
}

function compareTodoBannerItems(
	a: StudentAssignment,
	b: StudentAssignment,
	todayISO: string,
	nowMs: number,
): number {
	const orderDiff =
		deriveAssignmentStatus(a, todayISO, nowMs).sortOrder -
		deriveAssignmentStatus(b, todayISO, nowMs).sortOrder;
	if (orderDiff !== 0) return orderDiff;
	const aDate = resolveAssignmentExpectedDateISO(a);
	const bDate = resolveAssignmentExpectedDateISO(b);
	if (aDate !== bDate) {
		if (aDate === null) return 1;
		if (bDate === null) return -1;
		const cmp = aDate.localeCompare(bDate);
		if (cmp !== 0) return cmp;
	}
	const byDay = compareNullableNum(a.studyPackDayIndex, b.studyPackDayIndex);
	if (byDay !== 0) return byDay;
	const byPos = compareNullableNum(a.studyPackPosition, b.studyPackPosition);
	if (byPos !== 0) return byPos;
	return a.id.localeCompare(b.id);
}

function TodoBanner({
	className,
	assignments,
	todayISO,
	nowMs,
}: {
	className: string;
	assignments: StudentAssignment[];
	todayISO: string;
	nowMs: number;
}) {
	const todo = collapseTestDeliveries(assignments)
		.filter(
			(a) =>
				a.source === "class_assignment" &&
				a.submittedAt == null &&
				a.gradedAt == null &&
				a.gradeScore == null &&
				a.scores == null &&
				isClassAssignmentDueNow(a, todayISO),
		)
		.sort((a, b) => compareTodoBannerItems(a, b, todayISO, nowMs));
	const first = todo[0];
	if (!first) return null;

	return (
		<section
			aria-label="Việc cần làm"
			className="mb-6 flex flex-wrap items-center gap-4 rounded-xl bg-primary px-5 py-4 text-primary-foreground shadow-sm"
		>
			<span
				aria-hidden="true"
				className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-foreground/10"
			>
				<Pin className="size-5" />
			</span>
			<div className="min-w-0 flex-1">
				<div className="font-semibold">
					Bạn còn {todo.length} bài chưa làm trong {className}
				</div>
				<div className="text-sm opacity-80">
					Giáo viên đang chờ bài của bạn. Cùng hoàn thành nhé.
				</div>
			</div>
			<AssignmentLink
				entry={first}
				plain
				className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-foreground px-4 font-medium text-primary text-sm shadow-xs outline-none transition-opacity hover:opacity-90 focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4"
			>
				Làm ngay
				<ArrowRight aria-hidden="true" />
			</AssignmentLink>
		</section>
	);
}

export function ClassDetailView({
	detail,
	todayISO,
	now,
	searchState,
	onSearchChange,
}: {
	detail: StudentClassDetail;
	todayISO: string;
	now: Date;
	searchState?: ClassDetailSearchState;
	onSearchChange?: (
		updater: (prev: ClassDetailSearchState) => ClassDetailSearchState,
	) => void;
}) {
	const cls = detail.class;
	const [localSearch, setLocalSearch] = useState<ClassDetailSearchState>({});
	const effectiveSearch = searchState ?? localSearch;
	const tab: ClassTabId = effectiveSearch.tab ?? "journey";
	// Giữ trạng thái điều hướng dự kiến đồng bộ để timer debounce Tab 3 không
	// hủy nhầm lượt đổi tab/lọc loại đang chờ `_auth.beforeLoad`.
	const pendingSearchRef = useRef<ClassDetailSearchState>(effectiveSearch);
	const prevClassIdRef = useRef(cls.id);

	useEffect(() => {
		pendingSearchRef.current = effectiveSearch;
	}, [effectiveSearch]);

	useEffect(() => {
		if (prevClassIdRef.current === cls.id) return;
		prevClassIdRef.current = cls.id;
		setLocalSearch({});
		pendingSearchRef.current = searchState ?? {};
	}, [cls.id, searchState]);

	const updateSearch = useCallback(
		(updater: (prev: ClassDetailSearchState) => ClassDetailSearchState) => {
			pendingSearchRef.current = buildClassDetailSearch(
				updater(pendingSearchRef.current),
			);
			if (onSearchChange) {
				onSearchChange(updater);
			} else {
				setLocalSearch((prev) => buildClassDetailSearch(updater(prev)));
			}
		},
		[onSearchChange],
	);

	const handleTabChange = useCallback(
		(nextId: string) => {
			const nextTab = nextId as ClassTabId;
			updateSearch(() => (nextTab === "journey" ? {} : { tab: nextTab }));
		},
		[updateSearch],
	);

	const handleGoToJourney = useCallback(() => {
		handleTabChange("journey");
	}, [handleTabChange]);

	const handleJourneyFilterChange = useCallback(
		(next: JourneyFilter) => {
			updateSearch((prev) => ({
				...prev,
				tab: "journey",
				jf: next,
			}));
		},
		[updateSearch],
	);

	const handleAssignmentsFilterChange = useCallback(
		(next: AssignmentTabFilter) => {
			updateSearch((prev) => ({
				...prev,
				tab: "assignments",
				af: next,
			}));
		},
		[updateSearch],
	);

	const handleMaterialKindChange = useCallback(
		(next: MaterialKindFilter) => {
			updateSearch((prev) => ({
				...prev,
				tab: "materials",
				mk: next,
			}));
		},
		[updateSearch],
	);

	const handleMaterialQueryChange = useCallback(
		(next: string) => {
			if ((pendingSearchRef.current.tab ?? "journey") !== "materials") {
				return;
			}
			const pendingKind = pendingSearchRef.current.mk;
			updateSearch((prev) => {
				if ((prev.tab ?? "journey") !== "materials") return prev;
				return {
					...prev,
					tab: "materials",
					mk: pendingKind,
					mq: next,
				};
			});
		},
		[updateSearch],
	);

	const stats = computeRingStats(detail);
	const showBand = classTypeUsesBand(cls.type);
	const statusLabel = CLASS_STATUS_LABEL[cls.status] ?? cls.status;
	const isPaused = cls.status === "paused";

	return (
		<>
			<BackHomeLink>Trang chủ</BackHomeLink>

			<TodoBanner
				className={cls.name}
				assignments={detail.assignments}
				todayISO={todayISO}
				nowMs={now.getTime()}
			/>

			<header className="mb-4 flex flex-wrap items-end justify-between gap-4">
				<div className="space-y-2">
					<h1 className="font-semibold text-2xl text-foreground tracking-tight md:text-3xl">
						{cls.name}
					</h1>
					<Badge variant="outline">
						<span
							aria-hidden="true"
							className={cn(
								"size-1.5 rounded-full",
								cls.status === "active" ? "bg-success" : "bg-muted-foreground",
							)}
						/>
						{statusLabel}
					</Badge>
				</div>
			</header>

			{isPaused && (
				<div
					data-testid="class-paused-banner"
					className="mb-6 rounded-xl border bg-muted/50 px-5 py-3.5 text-foreground text-sm"
				>
					Lớp đang tạm dừng — lịch buổi học sắp tới tạm hoãn. Bạn vẫn có thể xem
					lại buổi đã học, tài liệu và làm bài tập.
				</div>
			)}

			<ClassInfoCard detail={detail} />

			{/* Dải Ring số liệu (design StudentClassDetail): tiến độ vòng tròn
			 * cho buổi học, chuyên cần, bài tập, và band/điểm trung bình. */}
			<div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
				<RingStat
					icon={BookOpen}
					value={stats.held}
					max={stats.totalSessions}
					display={`${stats.held}/${stats.totalSessions}`}
					label="Buổi học"
					sub="Buổi đã diễn ra"
				/>
				<RingStat
					icon={CircleCheck}
					value={stats.attended}
					max={stats.held}
					display={`${stats.held > 0 ? Math.round((stats.attended / stats.held) * 100) : 0}%`}
					label="Chuyên cần"
					sub={`${stats.attended}/${stats.held} buổi đã học`}
				/>
				<RingStat
					icon={ClipboardCheck}
					value={stats.assignmentsDone}
					max={stats.assignmentsTotal}
					display={`${stats.assignmentsDone}/${stats.assignmentsTotal}`}
					label="Bài tập"
					sub="Đã hoàn thành"
				/>
				{showBand ? (
					<RingStat
						icon={Target}
						value={stats.averageBand ?? 0}
						max={9}
						display={
							stats.averageBand != null ? stats.averageBand.toFixed(1) : "—"
						}
						label="Band trung bình"
						sub={`Trên ${stats.gradedCount} bài đã chấm`}
					/>
				) : (
					<RingStat
						icon={Target}
						value={stats.averageCommunicationScore ?? 0}
						max={100}
						display={
							stats.averageCommunicationScore != null
								? formatCommunicationScore(
										Math.round(stats.averageCommunicationScore),
									)
								: "—"
						}
						label="Điểm trung bình"
						sub={`Trên ${stats.commGradedCount} bài đã chấm`}
					/>
				)}
			</div>

			<Tabs
				tabs={CLASS_TABS}
				active={tab}
				onChange={handleTabChange}
				ariaLabel="Mục của lớp học"
				testIdPrefix="class-tab"
			/>

			<div>
				{tab === "journey" && (
					<section>
						<h2 className="sr-only">Buổi học</h2>
						<ClassLessonList
							classId={cls.id}
							classType={cls.type}
							isPaused={isPaused}
							lessons={detail.lessons}
							syllabus={detail.syllabus}
							assignments={detail.assignments}
							todayISO={todayISO}
							now={now}
							filter={effectiveSearch.jf ?? "all"}
							onFilterChange={handleJourneyFilterChange}
						/>
					</section>
				)}
				{tab === "assignments" && (
					<ClassAssignmentsTab
						key={cls.id}
						assignments={detail.assignments}
						classType={cls.type}
						todayISO={todayISO}
						nowMs={now.getTime()}
						filter={effectiveSearch.af ?? "all"}
						onFilterChange={handleAssignmentsFilterChange}
						onGoToJourney={handleGoToJourney}
					/>
				)}
				{tab === "materials" && (
					<ClassMaterialsTab
						classId={cls.id}
						kindFilter={effectiveSearch.mk ?? "all"}
						query={effectiveSearch.mq ?? ""}
						onKindFilterChange={handleMaterialKindChange}
						onQueryChange={handleMaterialQueryChange}
					/>
				)}
			</div>
		</>
	);
}

export function ClassNotFound() {
	return (
		<div className="flex flex-col items-center justify-center rounded-xl border bg-card px-6 py-14 text-center shadow-sm">
			<h1 className="font-semibold text-foreground text-xl tracking-tight">
				Không tìm thấy lớp
			</h1>
			<p className="mt-2 max-w-[44ch] text-muted-foreground text-sm">
				Lớp này không tồn tại, bạn chưa tham gia, hoặc thuộc tổ chức khác.
			</p>
			<div className="mt-5">
				<BackHomeLink>Về trang chủ</BackHomeLink>
			</div>
		</div>
	);
}
