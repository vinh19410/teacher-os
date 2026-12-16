import { Link } from "@tanstack/react-router";
import { classTypeUsesBand } from "@teacher-os/api/contracts";
import {
	formatOverallGradeBadge,
	hasGradableTask,
} from "@teacher-os/api/lib/ielts-band";
import {
	formatObjectiveScore,
	hasValidGradedBand,
	normalizeObjectiveScore,
} from "@teacher-os/api/lib/objective-score";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { canPublishGrade } from "@teacher-os/auth/role";
import {
	BookOpen,
	CalendarClock,
	ChevronDown,
	Headphones,
	Mic,
	PenLine,
	Undo2,
} from "lucide-react";
import {
	type ComponentType,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	fmtDueDisplay,
	fmtWhen,
	rollupStatus,
	studentSubmissionStatus,
} from "@/components/assignments/assignment-status";
import { EditAssignmentDeadlineModal } from "@/components/assignments/edit-assignment-deadline-modal";
import { RecallClassAssignmentModal } from "@/components/assignments/recall-class-assignment-modal";
import { StatusTag } from "@/components/assignments/status-tag";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Section } from "@/components/ui/section";
import { Tag } from "@/components/ui/tag";
import { formatSessionDate } from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
} from "@/lib/mock-data";
import type { DirectKernelAction } from "@/lib/use-direct-kernel-action";

const MAX_SUPPLEMENT_BATCH = 100;

export interface LastAssignedTarget {
	assignedId?: string;
	baselineIds?: ReadonlySet<string>;
}

export interface ClassAssignmentsTabProps {
	classGroup: ClassGroup;
	onOpenAssignModal: () => void;
	/** #319: vào bằng `?tab=assignments` từ trang chấm — mở sẵn toàn bộ item. */
	assignmentsFocus?: boolean;
	/** Tăng mỗi lần vừa giao bài thành công để tự mở sẵn bài mới nhất đầu danh sách. */
	lastAssignedNonce?: number;
	/** Định danh mục tiêu vừa giao (hoặc baseline trước POST) để chờ đúng snapshot mới (#717). */
	lastAssignedTarget?: LastAssignedTarget;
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

/** Nút "Chấm bài" (Link, không phải button thật) — outline `size=sm` của
 * design v2 (#391, thay bản chép tay kiểu v1). */
const GRADE_LINK_BUTTON_CLASS = buttonVariants({
	variant: "outline",
	size: "sm",
});

function isTargetSubmitted(
	target: ClassAssignment["targets"][number],
): boolean {
	return target.submittedAt !== null || target.attemptId != null;
}

function isAssignmentGradable(
	ca: ClassAssignment,
	prompts?: readonly AssignmentPrompt[],
): boolean {
	if (typeof ca.hasGradableTask === "boolean") {
		return ca.hasGradableTask;
	}
	const promptRow = prompts?.find((p) => p.id === ca.promptId);
	return promptRow ? hasGradableTask(promptRow) : false;
}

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
					className="rounded-xs font-medium text-primary text-xs outline-none hover:text-primary focus-visible:shadow-[var(--focus-ring)]"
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
	assignmentsFocus = false,
	lastAssignedNonce = 0,
	lastAssignedTarget,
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
		useState<ClassAssignment | null>(null);
	const [recallingAssignment, setRecallingAssignment] =
		useState<ClassAssignment | null>(null);
	const assignedListRef = useRef<HTMLDivElement>(null);
	const emptyAssignBtnRef = useRef<HTMLButtonElement>(null);
	const headerAssignBtnRef = useRef<HTMLButtonElement>(null);
	const editBtnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
	const lastEditedTriggerIdRef = useRef<string | null>(null);

	// Bài đã giao cho lớp này, sắp mới nhất lên đầu
	const classAssignments = useMemo(() => {
		return (data.classAssignments ?? [])
			.filter((ca) => ca.classId === classGroup.id)
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	}, [data.classAssignments, classGroup.id]);

	/**
	 * Accordion (#391): mặc định mở item có bài đã nộp chờ chấm (fallback:
	 * item đầu) như design mở 1 item; `assignmentsFocus` (#319 — vào từ trang
	 * chấm) mở toàn bộ. Toggle của người dùng đè default.
	 */
	const defaultOpenIds = useMemo(() => {
		if (assignmentsFocus) {
			return new Set(classAssignments.map((ca) => ca.id));
		}
		const firstPending = classAssignments.find(
			(ca) =>
				isAssignmentGradable(ca, data.assignmentPrompts) &&
				ca.targets.some((t) => isTargetSubmitted(t) && !hasValidGradedBand(t)),
		);
		const first = firstPending ?? classAssignments[0];
		return first ? new Set([first.id]) : new Set<string>();
	}, [classAssignments, assignmentsFocus, data.assignmentPrompts]);

	const [userOpenIds, setUserOpenIds] = useState<Set<string> | null>(null);
	const newestId = classAssignments[0]?.id;
	const lastHandledNonceRef = useRef(0);

	useEffect(() => {
		if (!lastAssignedNonce) {
			lastHandledNonceRef.current = 0;
			return;
		}
		if (lastAssignedNonce === lastHandledNonceRef.current) {
			return;
		}
		const matchedById = lastAssignedTarget?.assignedId
			? classAssignments.find((ca) => ca.id === lastAssignedTarget.assignedId)
			: undefined;
		const matchedByBaseline = lastAssignedTarget?.baselineIds
			? classAssignments.find(
					(ca) => !lastAssignedTarget.baselineIds?.has(ca.id),
				)
			: undefined;
		const targetId = lastAssignedTarget
			? (matchedById?.id ?? matchedByBaseline?.id)
			: newestId;
		// Đợi DataProvider commit bản ghi mới nếu TanStack Query notifyManager đến sau 1 tick.
		if (!targetId) return;
		lastHandledNonceRef.current = lastAssignedNonce;
		setUserOpenIds((prev) => {
			const next = new Set(prev ?? defaultOpenIds);
			next.add(targetId);
			return next;
		});
	}, [
		lastAssignedNonce,
		lastAssignedTarget,
		classAssignments,
		newestId,
		defaultOpenIds,
	]);

	const toggleItem = (id: string) => {
		const base = new Set(userOpenIds ?? defaultOpenIds);
		if (base.has(id)) {
			base.delete(id);
		} else {
			base.add(id);
		}
		setUserOpenIds(base);
	};

	const totalTargetsCount = classAssignments.reduce(
		(acc, ca) => acc + ca.targets.length,
		0,
	);
	const doneTargetsCount = classAssignments.reduce(
		(acc, ca) => acc + ca.targets.filter((t) => isTargetSubmitted(t)).length,
		0,
	);
	const summaryText =
		classAssignments.length === 0
			? "Chưa giao bài"
			: `${doneTargetsCount}/${totalTargetsCount} đã nộp`;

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
				classAssignments.length > 0 ? (
					<Button
						ref={headerAssignBtnRef}
						id="list-assign-btn"
						variant="outline"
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
							size="sm"
							onClick={onOpenAssignModal}
						>
							Giao bài tập
						</Button>
					</div>
				</div>
			) : (
				<div
					ref={assignedListRef}
					id="assigned-list"
					className="flex flex-col gap-2"
				>
					{classAssignments.map((ca) => {
						const rollup = rollupStatus(ca, todayVN, effectiveNowMs);
						const doneCount = ca.targets.filter((t) =>
							isTargetSubmitted(t),
						).length;
						const promptRow = data.assignmentPrompts?.find(
							(p) => p.id === ca.promptId,
						);
						const skill = promptRow?.skill ?? "";
						const gradable = isAssignmentGradable(ca, data.assignmentPrompts);
						const SkillIcon = SKILL_ICON[skill] ?? BookOpen;
						const open = (userOpenIds ?? defaultOpenIds).has(ca.id);
						const pctDone =
							ca.targets.length > 0
								? Math.round((doneCount / ca.targets.length) * 100)
								: 0;
						const targetIds = new Set(ca.targets.map((t) => t.studentId));
						const activeStudentIds = classGroup.studentIds;
						const missingActiveStudentIds = activeStudentIds.filter(
							(id) => !targetIds.has(id),
						);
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
						const hasRowActions = canManageAssignments;
						const canRecallItem = canManageAssignments && doneCount === 0;
						const titleId = `assign-title-${ca.id}`;
						const metaId = `assign-meta-${ca.id}`;

						return (
							<article
								key={ca.id}
								aria-label={`${doneCount} trên ${ca.targets.length} đã nộp`}
								className="assign-item min-w-0 rounded-lg border"
							>
								<div
									className={cn(
										"flex w-full min-w-0 items-start transition-colors hover:bg-muted/50",
										open ? "rounded-t-lg" : "rounded-lg",
									)}
								>
									<button
										type="button"
										aria-expanded={open}
										onClick={() => toggleItem(ca.id)}
										className={cn(
											"flex min-w-0 flex-1 flex-col gap-2.5 p-3 @sm:px-4 @sm:py-3 text-left outline-none focus-visible:shadow-[var(--focus-ring)]",
											open
												? hasRowActions
													? "rounded-tl-lg"
													: "rounded-t-lg"
												: hasRowActions
													? "rounded-l-lg"
													: "rounded-lg",
										)}
									>
										<span className="flex w-full min-w-0 items-start gap-3">
											<span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-md bg-muted">
												<SkillIcon aria-hidden="true" className="size-4" />
											</span>
											<span className="min-w-0 flex-1 space-y-1">
												<span
													id={titleId}
													data-testid={`assign-title-${ca.id}`}
													className="block break-words font-medium text-sm leading-snug"
												>
													{ca.title}
												</span>
												<span
													id={metaId}
													data-testid={`assign-meta-${ca.id}`}
													className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs leading-relaxed"
												>
													<span className="whitespace-nowrap">
														{`Hạn ${fmtDueDisplay(ca.due, ca.dueAt)}`}
													</span>
													<span
														aria-hidden="true"
														className="@xs:inline hidden"
													>
														·
													</span>
													<span
														className={cn(
															"whitespace-nowrap tabular-nums",
															doneCount === ca.targets.length
																? "text-success"
																: doneCount === 0 && "text-warn",
														)}
													>
														{`${doneCount}/${ca.targets.length} đã nộp`}
													</span>
													{missingActiveStudentIds.length > 0 && (
														<>
															<span
																aria-hidden="true"
																className="@xs:inline hidden"
															>
																·
															</span>
															<span className="whitespace-nowrap tabular-nums">
																{`Giao ${activeTargetedCount}/${activeStudentIds.length} HV`}
															</span>
														</>
													)}
												</span>
											</span>
											<ChevronDown
												aria-hidden="true"
												className={cn(
													"mt-1 size-4 shrink-0 text-muted-foreground transition-transform",
													open && "rotate-180",
												)}
											/>
										</span>
										<span
											data-testid={`assign-footer-${ca.id}`}
											className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2"
										>
											<span
												data-testid={`assign-tags-${ca.id}`}
												className="flex min-w-0 flex-wrap items-center gap-1.5"
											>
												<StatusTag tone={rollup.tone}>{rollup.label}</StatusTag>
												{ca.sessionDate && (
													<Tag>{`Buổi ${formatSessionDate(ca.sessionDate)}`}</Tag>
												)}
												{promptRow?.writing != null && <Tag>+ Writing</Tag>}
											</span>
											<span
												aria-hidden="true"
												data-testid={`assign-progress-${ca.id}`}
												className="block h-1.5 @sm:w-24 w-full @sm:shrink-0 overflow-hidden rounded-full bg-muted"
											>
												<span
													className="block h-full rounded-full bg-success transition-[width] duration-150"
													style={{ width: `${pctDone}%` }}
												/>
											</span>
										</span>
									</button>
									{hasRowActions && (
										<div className="flex shrink-0 items-center gap-1 pt-2.5 @sm:pr-3 pr-2">
											<Button
												ref={(el) => {
													if (el) {
														editBtnRefs.current.set(ca.id, el);
													} else {
														editBtnRefs.current.delete(ca.id);
													}
												}}
												type="button"
												variant="ghost"
												size="sm"
												data-testid={`edit-deadline-btn-${ca.id}`}
												aria-label={`Đổi hạn nộp bài ${ca.title}`}
												aria-describedby={metaId}
												title="Đổi hạn nộp"
												disabled={busy}
												onClick={() => {
													lastEditedTriggerIdRef.current = ca.id;
													setEditingAssignment(ca);
												}}
												className="h-8 gap-1 px-2 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)]"
											>
												<CalendarClock
													aria-hidden="true"
													className="size-3.5 shrink-0"
												/>
												<span className="sr-only @sm:not-sr-only">Đổi hạn</span>
											</Button>
											{canRecallItem && (
												<Button
													type="button"
													variant="ghost"
													size="sm"
													data-testid={`recall-assignment-btn-${ca.id}`}
													aria-describedby={`${titleId} ${metaId}`}
													title="Thu hồi bài tập"
													disabled={busy}
													onClick={() => setRecallingAssignment(ca)}
													className="h-8 gap-1 px-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:shadow-[var(--focus-ring)]"
												>
													<Undo2
														aria-hidden="true"
														className="size-3.5 shrink-0"
													/>
													<span className="sr-only @sm:not-sr-only">
														Thu hồi
													</span>
												</Button>
											)}
										</div>
									)}
								</div>
								{open && (
									<div
										id={`assign-body-${ca.id}`}
										className="sub-list divide-y divide-border border-border border-t"
									>
										{ca.targets.map((target) => {
											const s = studentById(target.studentId);
											const sub = studentSubmissionStatus(
												target,
												ca.due,
												todayVN,
												{ dueAt: ca.dueAt, nowMs: effectiveNowMs },
											);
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
													: sub;
											const showManualGrade =
												gradable || hasValidGradedBand(target);
											return (
												<div
													key={target.studentId}
													className="sub-row flex @xl:flex-row flex-col @xl:items-center @xl:justify-between gap-2 @sm:px-4 px-3 py-2.5"
												>
													<div className="flex @xl:min-w-[10rem] min-w-0 items-center gap-2.5">
														<Avatar text={s?.avatar ?? "??"} size="sm" />
														<strong className="min-w-0 break-words font-medium text-foreground text-sm">
															{s?.name ?? target.studentId}
														</strong>
													</div>
													<div className="flex min-w-0 @xl:flex-initial flex-wrap items-center @xl:justify-end @xl:gap-3 gap-x-2.5 gap-y-1.5 @sm:pl-[2.625rem] @xl:pl-0">
														{(target.submittedAt !== null ||
															!submitted ||
															(!gradable && objective !== null)) && (
															<span className="text-muted-foreground text-xs">
																{target.submittedAt
																	? fmtWhen(target.submittedAt)
																	: submitted
																		? "Đã nộp"
																		: "Chưa có bài nộp"}
															</span>
														)}
														{!gradable && objective !== null ? (
															<>
																{effectiveSub.label === "Đã nộp · trễ hạn" && (
																	<StatusTag tone="warn">
																		Đã nộp · trễ hạn
																	</StatusTag>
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
															<StatusTag
																tone="neutral"
																className="tabular-nums"
															>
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
																className={GRADE_LINK_BUTTON_CLASS}
															>
																Xem bài làm
															</Link>
														) : null}
													</div>
												</div>
											);
										})}
										{missingActiveStudentIds.length > 0 && (
											<div
												data-testid={`assign-missing-students-${ca.id}`}
												className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 @sm:px-4 px-3 py-2.5 text-xs"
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
																			return "Học viên đã được giao bài này trước đó.";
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
															: missingActiveStudentIds.length >
																	MAX_SUPPLEMENT_BATCH
																? `Giao bổ sung (${MAX_SUPPLEMENT_BATCH} HV)`
																: "Giao bổ sung"}
													</Button>
												)}
											</div>
										)}
									</div>
								)}
							</article>
						);
					})}
				</div>
			)}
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
								? editBtnRefs.current.get(triggerId)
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
					onRecalled={(recalledId) => {
						setRecallingAssignment(null);
						setUserOpenIds((prev) => {
							if (!prev) return prev;
							const next = new Set(prev);
							next.delete(recalledId);
							return next;
						});
						requestAnimationFrame(focusFirstAssignmentOrTrigger);
					}}
				/>
			)}
		</Section>
	);

	function focusFirstAssignmentOrTrigger() {
		const nextToggle = assignedListRef.current?.querySelector<HTMLElement>(
			"button[aria-expanded]",
		);
		(
			nextToggle ??
			emptyAssignBtnRef.current ??
			headerAssignBtnRef.current
		)?.focus();
	}
}
