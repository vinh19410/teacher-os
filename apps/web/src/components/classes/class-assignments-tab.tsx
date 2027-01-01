import { Link } from "@tanstack/react-router";
import { classTypeUsesBand } from "@teacher-os/api/contracts";
import { formatOverallGradeBadge } from "@teacher-os/api/lib/ielts-band";
import {
	formatObjectiveScore,
	hasValidGradedBand,
	normalizeObjectiveScore,
} from "@teacher-os/api/lib/objective-score";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { canPublishGrade } from "@teacher-os/auth/role";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@teacher-os/ui/components/dropdown-menu";
import {
	BookOpen,
	CalendarClock,
	ChevronDown,
	Headphones,
	Layers,
	LockOpen,
	Mic,
	MoreHorizontal,
	PenLine,
	Undo2,
} from "lucide-react";
import { type ComponentType, useMemo, useRef, useState } from "react";
import {
	fmtDueDisplay,
	fmtWhen,
	rollupStatus,
	type StatusTone,
	studentSubmissionStatus,
} from "@/components/assignments/assignment-status";
import { EditAssignmentDeadlineModal } from "@/components/assignments/edit-assignment-deadline-modal";
import { RecallClassAssignmentModal } from "@/components/assignments/recall-class-assignment-modal";
import { ReleaseAssignmentsModal } from "@/components/assignments/release-assignments-modal";
import { StatusTag } from "@/components/assignments/status-tag";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Section } from "@/components/ui/section";
import { Tag } from "@/components/ui/tag";
import {
	ASSIGNMENT_FILTERS,
	type AssignmentFilter,
	isAssignmentGradable,
	isTargetSubmitted,
	matchesAssignmentFilter,
	targetsAwaitingGrade,
} from "@/lib/class-assignment-work";
import { formatSessionDate } from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { examLockText, isExamLocked } from "@/lib/exam-lock";
import type { ClassAssignment, ClassGroup } from "@/lib/mock-data";
import {
	type AssignedWork,
	groupDeliveries,
	hasAnySubmission,
	missingStudentIds,
} from "@/lib/test-delivery";
import type { DirectKernelAction } from "@/lib/use-direct-kernel-action";

const MAX_SUPPLEMENT_BATCH = 100;

/** Lớp từ mức này trở xuống hiện hết học viên; đông hơn thì chỉ hiện người
 * đang chờ chấm, phần còn lại mở bằng nút. */
const SHOW_ALL_TARGETS_MAX = 3;

export interface ClassAssignmentsTabProps {
	classGroup: ClassGroup;
	onOpenAssignModal: () => void;
	/** `false` khi trang đã đặt nút giao bài ở tiêu đề: bỏ nút trùng ở đầu danh
	 * sách, và nút ở trạng thái trống lùi thành nút phụ. */
	showAssignAction?: boolean;
	/** Chỉ hiện bài gắn với buổi này, không kèm tiêu đề và bộ lọc — dùng trong
	 * khung chi tiết buổi. Bỏ trống = toàn bộ bài của lớp, nhóm theo buổi. */
	sessionDateISO?: string;
	filter?: AssignmentFilter;
	onFilterChange?: (filter: AssignmentFilter) => void;
	onOpenSession?: (dateISO: string) => void;
	run?: DirectKernelAction["run"];
	isPending?: DirectKernelAction["isPending"];
	busy?: boolean;
}

/** Icon kỹ năng cho header accordion bài đã giao (#391, design SKILL_ICON);
 * kỹ năng lạ rơi về BookOpen. Không có data thanh kỹ năng theo học viên nên
 * chỉ dùng ở mức icon. */
const SKILL_ICON: Record<string, ComponentType<{ className?: string }>> = {
	writing: PenLine,
	reading: BookOpen,
	listening: Headphones,
	speaking: Mic,
	grammar: BookOpen,
	vocabulary: BookOpen,
};

/** "Chấm bài" là việc giáo viên phải làm nên dùng nút chính; xem lại bài đã
 * xong dùng nút viền. */
const GRADE_LINK_BUTTON_CLASS = buttonVariants({ size: "sm" });
const REVIEW_LINK_BUTTON_CLASS = buttonVariants({
	variant: "outline",
	size: "sm",
});

/** Phần chấm tay (#319) của một target đã nộp đề Writing/Speaking: đã chấm
 * → tag band + link sửa điểm; chưa chấm → nút "Chấm bài". Target chưa có
 * attempt (chưa nộp) không render gì. */
function TargetGradeActions({
	target,
	studentName,
	showBand,
}: {
	target: ClassAssignment["targets"][number];
	studentName: string;
	showBand: boolean;
}) {
	if (!target.attemptId) return null;
	if (hasValidGradedBand(target)) {
		const isComm100 = target.gradeScale === "communication_100";
		return (
			<>
				<StatusTag tone="ok">
					{isComm100
						? `Đã chấm · ${formatOverallGradeBadge(target.band, "communication_100")}`
						: showBand
							? `Đã chấm · ${formatOverallGradeBadge(target.band, "ielts")}`
							: "Đã chấm"}
				</StatusTag>
				<Link
					to="/grading/$attemptId"
					params={{ attemptId: target.attemptId }}
					search={{ from: "class" }}
					className={REVIEW_LINK_BUTTON_CLASS}
				>
					Xem / sửa điểm
				</Link>
			</>
		);
	}
	return (
		<Link
			to="/grading/$attemptId"
			params={{ attemptId: target.attemptId }}
			search={{ from: "class" }}
			aria-label={`Chấm bài của ${studentName}`}
			className={GRADE_LINK_BUTTON_CLASS}
		>
			Chấm bài
		</Link>
	);
}

export function ClassAssignmentsTab({
	classGroup,
	onOpenAssignModal,
	showAssignAction = true,
	sessionDateISO,
	filter = "all",
	onFilterChange,
	onOpenSession,
	run,
	isPending,
	busy = false,
}: ClassAssignmentsTabProps) {
	const { data, studentById } = useData();
	const showBand = classTypeUsesBand(classGroup.type);
	const effectiveNowMs = Date.now();
	const todayVN = vietnamTodayISO(new Date(effectiveNowMs));
	const canSupplement =
		Boolean(run) &&
		classGroup.status !== "paused" &&
		(data.viewer?.role === undefined || canPublishGrade(data.viewer.role));
	const canManageAssignments =
		data.viewer?.role === undefined || canPublishGrade(data.viewer.role);
	const [editingAssignment, setEditingAssignment] =
		useState<AssignedWork | null>(null);
	const [recallingAssignment, setRecallingAssignment] =
		useState<AssignedWork | null>(null);
	const [releasingAssignment, setReleasingAssignment] =
		useState<AssignedWork | null>(null);
	const assignedListRef = useRef<HTMLDivElement>(null);
	const emptyAssignBtnRef = useRef<HTMLButtonElement>(null);
	const headerAssignBtnRef = useRef<HTMLButtonElement>(null);
	const menuBtnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
	const lastEditedTriggerIdRef = useRef<string | null>(null);

	// Bài đã giao cho lớp này, sắp mới nhất lên đầu
	const classAssignments = useMemo(() => {
		return groupDeliveries(
			(data.classAssignments ?? []).filter(
				(ca) =>
					ca.classId === classGroup.id &&
					(sessionDateISO === undefined || ca.sessionDate === sessionDateISO),
			),
		).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	}, [data.classAssignments, classGroup.id, sessionDateISO]);

	const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
		new Set(),
	);
	const toggleTargets = (id: string) =>
		setExpandedIds((prev) => {
			const next = new Set(prev);
			if (!next.delete(id)) next.add(id);
			return next;
		});

	const filterCtx = {
		prompts: data.assignmentPrompts,
		todayISO: todayVN,
		nowMs: effectiveNowMs,
	};
	const visibleAssignments = classAssignments.filter((ca) =>
		matchesAssignmentFilter(ca, filter, filterCtx),
	);
	// Bài chưa gắn buổi đứng đầu vì không tìm được ở khung chi tiết buổi nào;
	// các buổi còn lại mới nhất trước.
	const groupDates = [
		...new Set(visibleAssignments.map((ca) => ca.sessionDate ?? "")),
	].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : b.localeCompare(a)));

	// Bài thi chưa mở thì chưa ai nộp được, không tính vào tỉ lệ nộp.
	const openedAssignments = classAssignments.filter((ca) => !isExamLocked(ca));
	const totalTargetsCount = openedAssignments.reduce(
		(acc, ca) => acc + ca.targets.length,
		0,
	);
	const doneTargetsCount = openedAssignments.reduce(
		(acc, ca) => acc + ca.targets.filter((t) => isTargetSubmitted(t)).length,
		0,
	);
	const summaryText =
		classAssignments.length === 0
			? "Chưa giao bài"
			: openedAssignments.length === 0
				? "Chưa mở bài nào"
				: `${doneTargetsCount}/${totalTargetsCount} đã nộp`;

	/** Học viên của một bài, hoặc của một phần trong bộ đề. */
	const renderTargets = (ca: ClassAssignment) => {
		const gradable = isAssignmentGradable(ca, data.assignmentPrompts);
		const awaitingGrade = targetsAwaitingGrade(ca, data.assignmentPrompts);
		const collapsible = ca.targets.length > SHOW_ALL_TARGETS_MAX;
		const open = expandedIds.has(ca.id);
		const visibleTargets = !collapsible || open ? ca.targets : awaitingGrade;
		if (visibleTargets.length === 0 && !collapsible) return null;
		return (
			<div id={`assign-body-${ca.id}`} className="sub-list grid gap-1">
				{visibleTargets.map((target) => {
					const s = studentById(target.studentId);
					const sub = studentSubmissionStatus(target, ca.due, todayVN, {
						dueAt: ca.dueAt,
						nowMs: effectiveNowMs,
					});
					const submitted = isTargetSubmitted(target);
					const objective = submitted
						? normalizeObjectiveScore(
								target.correctCount,
								target.totalQuestions,
							)
						: null;
					const effectiveSub =
						submitted && target.submittedAt === null
							? { label: "Đã nộp" as const, tone: "ok" as const }
							: submitted
								? sub
								: {
										label: "Chưa nộp" as const,
										tone: (sub.label === "Chưa nộp · quá hạn"
											? "warn"
											: "neutral") as StatusTone,
									};
					const showManualGrade = gradable || hasValidGradedBand(target);
					return (
						<div
							key={target.studentId}
							className="sub-row flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md bg-muted/60 px-3 py-1.5"
						>
							<div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
								<Avatar text={s?.avatar ?? "??"} size="sm" />
								<strong className="min-w-0 break-words font-medium text-foreground text-sm">
									{s?.name ?? target.studentId}
								</strong>
							</div>
							<div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
								{(target.submittedAt !== null ||
									(!gradable && objective !== null)) && (
									<span className="text-muted-foreground text-xs">
										{target.submittedAt
											? fmtWhen(target.submittedAt)
											: "Đã nộp"}
									</span>
								)}
								{!gradable && objective !== null ? (
									<>
										{effectiveSub.label === "Đã nộp · trễ hạn" && (
											<StatusTag tone="warn">Đã nộp · trễ hạn</StatusTag>
										)}
										<StatusTag tone="ok" className="tabular-nums">
											{`Tự chấm · ${formatObjectiveScore(objective)}`}
										</StatusTag>
									</>
								) : (
									<StatusTag tone={effectiveSub.tone}>
										{effectiveSub.label}
									</StatusTag>
								)}
								{gradable && objective !== null && (
									<StatusTag tone="neutral" className="tabular-nums">
										{`Trắc nghiệm · ${formatObjectiveScore(objective)}`}
									</StatusTag>
								)}
								{showManualGrade ? (
									<TargetGradeActions
										target={target}
										studentName={s?.name ?? target.studentId}
										showBand={showBand}
									/>
								) : target.attemptId ? (
									<Link
										to="/grading/$attemptId"
										params={{ attemptId: target.attemptId }}
										search={{ from: "class" }}
										aria-label={`Xem bài làm của ${s?.name ?? target.studentId}`}
										className={REVIEW_LINK_BUTTON_CLASS}
									>
										Xem bài làm
									</Link>
								) : null}
							</div>
						</div>
					);
				})}
				{collapsible && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-expanded={open}
						aria-controls={`assign-body-${ca.id}`}
						data-testid={`assign-toggle-${ca.id}`}
						className="justify-self-start text-muted-foreground"
						onClick={() => toggleTargets(ca.id)}
					>
						{open
							? awaitingGrade.length > 0
								? "Chỉ hiện bài chờ chấm"
								: "Thu gọn"
							: `Xem tất cả ${ca.targets.length} học viên`}
						<ChevronDown
							aria-hidden="true"
							className={cn(
								"size-3.5 transition-transform",
								open && "rotate-180",
							)}
						/>
					</Button>
				)}
			</div>
		);
	};

	const renderItem = (ca: AssignedWork) => {
		const rollup = rollupStatus(ca, todayVN, effectiveNowMs);
		const doneCount = ca.targets.filter((t) => isTargetSubmitted(t)).length;
		const promptRow = data.assignmentPrompts?.find((p) => p.id === ca.promptId);
		const skill = promptRow?.skill ?? "";
		const SkillIcon = ca.test ? Layers : (SKILL_ICON[skill] ?? BookOpen);
		const dueText = fmtDueDisplay(ca.due, ca.dueAt);
		const lockText = examLockText(ca);
		const activeStudentIds = classGroup.studentIds;
		const missingActiveStudentIds = missingStudentIds(ca, activeStudentIds);
		const activeTargetedCount =
			activeStudentIds.length - missingActiveStudentIds.length;
		const missingPreviewNames = missingActiveStudentIds
			.slice(0, 3)
			.map((id) => studentById(id)?.name ?? id);
		const extraMissingCount = Math.max(
			0,
			missingActiveStudentIds.length - missingPreviewNames.length,
		);
		const supplementBatchIds = missingActiveStudentIds.slice(
			0,
			MAX_SUPPLEMENT_BATCH,
		);
		const addTargetsKey = `add-targets-${ca.id}`;
		const addingTargets = isPending?.(addTargetsKey) ?? false;
		const titleId = `assign-title-${ca.id}`;
		const metaId = `assign-meta-${ca.id}`;
		const noun = ca.test ? "bộ đề" : "bài";

		return (
			<article
				key={ca.id}
				aria-labelledby={titleId}
				className="assign-item min-w-0 py-4 first:pt-0 last:pb-0"
			>
				<div className="flex min-w-0 items-start gap-3">
					<span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-md bg-muted">
						<SkillIcon aria-hidden="true" className="size-4" />
					</span>
					<div className="min-w-0 flex-1 space-y-1">
						<h4
							id={titleId}
							data-testid={`assign-title-${ca.id}`}
							className="break-words font-medium text-sm leading-snug"
						>
							{ca.title}
						</h4>
						<p
							id={metaId}
							data-testid={`assign-meta-${ca.id}`}
							className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs leading-relaxed"
						>
							{ca.test && (
								<>
									<span className="whitespace-nowrap tabular-nums">
										{`Bộ đề · ${ca.test.parts.length} phần`}
									</span>
									<span aria-hidden="true">·</span>
								</>
							)}
							<span>
								{lockText
									? `Chưa mở · ${lockText} · Hạn ${dueText}`
									: rollup.label === "Quá hạn"
										? `Đã hết hạn ${dueText}`
										: rollup.label === "Đang mở"
											? `Đang mở · Hạn ${dueText}`
											: `Hạn ${dueText}`}
							</span>
							<span aria-hidden="true">·</span>
							<span
								className={cn(
									"whitespace-nowrap tabular-nums",
									doneCount === ca.targets.length && "text-success",
								)}
							>
								{`${doneCount}/${ca.targets.length} đã nộp`}
							</span>
							{missingActiveStudentIds.length > 0 && (
								<>
									<span aria-hidden="true">·</span>
									<span className="whitespace-nowrap tabular-nums">
										{`Giao ${activeTargetedCount}/${activeStudentIds.length} HV`}
									</span>
								</>
							)}
						</p>
						{!ca.test && promptRow?.writing != null && <Tag>+ Writing</Tag>}
						{lockText && canManageAssignments && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-1"
								disabled={busy}
								data-testid={`release-assignment-btn-${ca.id}`}
								aria-label={`Mở sớm ${noun} ${ca.title}`}
								onClick={() => setReleasingAssignment(ca)}
							>
								<LockOpen aria-hidden="true" />
								Mở sớm
							</Button>
						)}
					</div>
					{canManageAssignments && (
						<DropdownMenu>
							<DropdownMenuTrigger
								ref={(el: HTMLButtonElement | null) => {
									if (el) {
										menuBtnRefs.current.set(ca.id, el);
									} else {
										menuBtnRefs.current.delete(ca.id);
									}
								}}
								data-testid={`assign-menu-${ca.id}`}
								aria-label={`Thao tác khác với ${noun} ${ca.title}`}
								aria-describedby={metaId}
								disabled={busy}
								className={buttonVariants({
									variant: "ghost",
									size: "sm",
									className: "size-9 shrink-0 p-0",
								})}
							>
								<MoreHorizontal aria-hidden="true" className="size-4" />
							</DropdownMenuTrigger>
							<DropdownMenuContent
								align="end"
								className="w-auto min-w-44 rounded-md p-1"
							>
								<DropdownMenuItem
									data-testid={`edit-deadline-btn-${ca.id}`}
									className="min-h-10 rounded-sm text-sm"
									onClick={() => {
										lastEditedTriggerIdRef.current = ca.id;
										setEditingAssignment(ca);
									}}
								>
									<CalendarClock aria-hidden="true" />
									Đổi hạn nộp
								</DropdownMenuItem>
								{!hasAnySubmission(ca) && (
									<>
										<DropdownMenuSeparator />
										<DropdownMenuItem
											variant="destructive"
											data-testid={`recall-assignment-btn-${ca.id}`}
											className="min-h-10 rounded-sm text-sm"
											onClick={() => setRecallingAssignment(ca)}
										>
											<Undo2 aria-hidden="true" />
											{ca.test ? "Thu hồi bộ đề" : "Thu hồi bài tập"}
										</DropdownMenuItem>
									</>
								)}
							</DropdownMenuContent>
						</DropdownMenu>
					)}
				</div>
				<div className="mt-3 grid gap-1 @md:pl-12">
					{ca.test
						? ca.test.parts.map((part, index) => (
								<section
									key={part.id}
									aria-labelledby={`assign-part-${part.id}`}
									data-testid={`assign-part-${part.id}`}
									className="grid min-w-0 gap-1 pb-3"
								>
									<h5
										id={`assign-part-${part.id}`}
										className="break-words text-sm"
									>
										<span className="text-muted-foreground">
											{`Phần ${index + 1}: `}
										</span>
										{part.title}{" "}
										<span className="whitespace-nowrap text-muted-foreground text-xs tabular-nums">
											{`${part.targets.filter((t) => isTargetSubmitted(t)).length}/${part.targets.length} đã nộp`}
										</span>
									</h5>
									{renderTargets(part)}
								</section>
							))
						: renderTargets(ca)}
					{missingActiveStudentIds.length > 0 && (
						<div
							data-testid={`assign-missing-students-${ca.id}`}
							className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs"
						>
							<div className="min-w-0 flex-1 basis-[12rem] text-muted-foreground">
								<span className="font-medium text-foreground">
									{`Còn ${missingActiveStudentIds.length} học viên chưa được giao`}
								</span>
								{missingPreviewNames.length > 0 && (
									<span className="break-words">
										{`: ${missingPreviewNames.join(", ")}${extraMissingCount > 0 ? ` và +${extraMissingCount} HV khác` : ""}`}
									</span>
								)}
							</div>
							{canSupplement && run && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									className="shrink-0"
									disabled={busy || addingTargets}
									onClick={() =>
										void run(
											addTargetsKey,
											{
												type: "add-class-assignment-targets",
												classId: classGroup.id,
												assignmentId: ca.id,
												studentIds: supplementBatchIds,
											},
											(result) => {
												if (
													result.kind === "refreshed" ||
													result.kind === "committed"
												) {
													if (result.added === 0) {
														return `Học viên đã được giao ${noun} này trước đó.`;
													}
													if (typeof result.added === "number") {
														return `Đã giao bổ sung cho ${result.added} học viên.`;
													}
												}
												return `Đã giao bổ sung cho ${supplementBatchIds.length} học viên.`;
											},
										)
									}
								>
									{addingTargets
										? "Đang giao…"
										: missingActiveStudentIds.length > MAX_SUPPLEMENT_BATCH
											? `Giao bổ sung (${MAX_SUPPLEMENT_BATCH} HV)`
											: "Giao bổ sung"}
								</Button>
							)}
						</div>
					)}
				</div>
			</article>
		);
	};

	if (sessionDateISO !== undefined) {
		return (
			<div ref={assignedListRef} className="divide-y">
				{classAssignments.map(renderItem)}
				{renderModals()}
			</div>
		);
	}

	return (
		<Section
			className="@container p-4 sm:p-5 [&>div:first-child>h2]:min-w-0 [&>div:first-child>h2]:flex-wrap [&>div:first-child]:flex-wrap [&>div:first-child]:gap-x-3 [&>div:first-child]:gap-y-2"
			title={
				<>
					Bài đã giao lớp này{" "}
					<span
						id="assign-summary"
						className="font-normal text-muted-foreground text-xs tabular-nums"
					>
						{summaryText}
					</span>
				</>
			}
			count={classAssignments.length}
			action={
				showAssignAction && classAssignments.length > 0 ? (
					<Button
						ref={headerAssignBtnRef}
						id="list-assign-btn"
						size="sm"
						className="shrink-0"
						onClick={onOpenAssignModal}
					>
						+ Giao bài tập
					</Button>
				) : undefined
			}
		>
			{classAssignments.length === 0 ? (
				<div className="rounded-lg border border-border border-dashed p-6 text-center">
					<p className="text-muted-foreground text-sm">
						Chưa giao bài nào cho lớp này.
					</p>
					<div className="mt-4 flex justify-center">
						<Button
							ref={emptyAssignBtnRef}
							variant={showAssignAction ? undefined : "outline"}
							size="sm"
							onClick={onOpenAssignModal}
						>
							Giao bài tập
						</Button>
					</div>
				</div>
			) : (
				<>
					<fieldset
						aria-label="Lọc bài đã giao"
						className="mb-5 flex flex-wrap gap-2"
					>
						{ASSIGNMENT_FILTERS.map(({ id, label }) => {
							const count = classAssignments.filter((ca) =>
								matchesAssignmentFilter(ca, id, filterCtx),
							).length;
							return (
								<Button
									key={id}
									type="button"
									size="sm"
									variant={filter === id ? "primary" : "outline"}
									aria-pressed={filter === id}
									data-testid={`assign-filter-${id}`}
									onClick={() => onFilterChange?.(id)}
								>
									{label}{" "}
									<span aria-hidden="true" className="tabular-nums">
										({count})
									</span>
								</Button>
							);
						})}
					</fieldset>
					<div
						ref={assignedListRef}
						id="assigned-list"
						className="flex flex-col gap-5"
					>
						{groupDates.length === 0 && (
							<p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground text-sm">
								Không có bài nào trong mục này.
							</p>
						)}
						{groupDates.map((date) => {
							const headingId = `assign-group-${date || "none"}`;
							return (
								<section
									key={date}
									aria-labelledby={headingId}
									data-testid={headingId}
									className="min-w-0 rounded-lg border p-3 sm:p-4"
								>
									<div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
										<h3 id={headingId} className="font-semibold text-sm">
											{date
												? `Buổi ${formatSessionDate(date)}`
												: "Chưa gắn với buổi nào"}
										</h3>
										{date && onOpenSession && (
											<Button
												type="button"
												variant="ghost"
												size="sm"
												aria-label={`Mở buổi ${formatSessionDate(date)}`}
												onClick={() => onOpenSession(date)}
											>
												Mở buổi này
											</Button>
										)}
									</div>
									<div className="divide-y">
										{visibleAssignments
											.filter((ca) => (ca.sessionDate ?? "") === date)
											.map(renderItem)}
									</div>
								</section>
							);
						})}
					</div>
				</>
			)}
			{renderModals()}
		</Section>
	);

	function renderModals() {
		return (
			<>
				{editingAssignment && (
					<EditAssignmentDeadlineModal
						open
						assignment={editingAssignment}
						className={classGroup.name}
						classSchedule={classGroup.schedule}
						activeStudentIds={classGroup.studentIds}
						onClose={() => {
							const triggerId = lastEditedTriggerIdRef.current;
							setEditingAssignment(null);
							requestAnimationFrame(() => {
								const triggerBtn = triggerId
									? menuBtnRefs.current.get(triggerId)
									: null;
								if (triggerBtn?.isConnected) {
									triggerBtn.focus();
								} else {
									focusFirstAssignmentOrTrigger();
								}
							});
						}}
					/>
				)}
				{releasingAssignment && (
					<ReleaseAssignmentsModal
						key={releasingAssignment.id}
						assignment={releasingAssignment}
						className={classGroup.name}
						onClose={() => {
							const triggerId = releasingAssignment.id;
							setReleasingAssignment(null);
							requestAnimationFrame(() => {
								// Mở xong thì nút "Mở sớm" biến mất, nên trả focus về menu của bài.
								const menuBtn = menuBtnRefs.current.get(triggerId);
								if (menuBtn?.isConnected) menuBtn.focus();
								else focusFirstAssignmentOrTrigger();
							});
						}}
					/>
				)}
				{recallingAssignment && (
					<RecallClassAssignmentModal
						open
						assignment={recallingAssignment}
						className={classGroup.name}
						onClose={() => {
							setRecallingAssignment(null);
							requestAnimationFrame(() => {
								if (
									!document.activeElement ||
									document.activeElement === document.body
								) {
									focusFirstAssignmentOrTrigger();
								}
							});
						}}
						onRecalled={() => {
							setRecallingAssignment(null);
							requestAnimationFrame(focusFirstAssignmentOrTrigger);
						}}
					/>
				)}
			</>
		);
	}

	function focusFirstAssignmentOrTrigger() {
		const nextMenu = assignedListRef.current?.querySelector<HTMLElement>(
			"[data-testid^='assign-menu-']",
		);
		(
			nextMenu ??
			emptyAssignBtnRef.current ??
			headerAssignBtnRef.current ??
			assignedListRef.current?.parentElement?.querySelector<HTMLElement>(
				"[data-testid^='assign-filter-'][aria-pressed='true']",
			)
		)?.focus();
	}
}
