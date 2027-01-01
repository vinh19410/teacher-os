import { Link, useNavigate } from "@tanstack/react-router";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { canPublishGrade } from "@teacher-os/auth/role";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@teacher-os/ui/components/dropdown-menu";
import { CalendarClock, LockOpen, MoreHorizontal, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import { buildHistoryItemView } from "@/components/assignments/assignment-bank-helpers";
import { EditAssignmentDeadlineModal } from "@/components/assignments/edit-assignment-deadline-modal";
import { PromptStatusBadge } from "@/components/assignments/prompt-status-badge";
import { RecallClassAssignmentModal } from "@/components/assignments/recall-class-assignment-modal";
import { ReleaseAssignmentsModal } from "@/components/assignments/release-assignments-modal";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import {
	ASSIGNMENT_FILTERS,
	type AssignmentFilter,
	isTargetSubmitted,
	matchesAssignmentFilter,
	targetsAwaitingGrade,
} from "@/lib/class-assignment-work";
import { formatSessionDate } from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import { examLockText } from "@/lib/exam-lock";
import type { ClassAssignment } from "@/lib/mock-data";
import {
	type AssignedWork,
	groupDeliveries,
	hasAnySubmission,
} from "@/lib/test-delivery";
import { HubClassFilter } from "./hub-class-filter";

const WORK_OPTIONS = ASSIGNMENT_FILTERS.map((f) => f.label);

const submittedCountOf = (ca: ClassAssignment): number =>
	ca.targets.filter(isTargetSubmitted).length;

/** Mọi bài đã giao cho các lớp, mới giao trước, lọc theo lớp và tiến độ. */
export function AssignedView({
	classId,
	work = "all",
}: {
	classId?: string;
	work?: AssignmentFilter;
}) {
	const navigate = useNavigate();
	const { data } = useData();
	const [editing, setEditing] = useState<AssignedWork | null>(null);
	const [recalling, setRecalling] = useState<AssignedWork | null>(null);
	const [releasing, setReleasing] = useState<AssignedWork | null>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const menuRefs = useRef(new Map<string, HTMLButtonElement>());

	const nowMs = Date.now();
	const todayISO = vietnamTodayISO(new Date(nowMs));
	const canManage =
		data.viewer?.role === undefined || canPublishGrade(data.viewer.role);
	const classes = data.classes ?? [];
	const classById = new Map(classes.map((c) => [c.id, c]));
	const classNameOf = (id: string) => classById.get(id)?.name ?? "Lớp học";

	const all = groupDeliveries(data.classAssignments ?? []);
	const filterCtx = { prompts: data.assignmentPrompts, todayISO, nowMs };
	const matchesWork = (ca: AssignedWork, filter: AssignmentFilter) =>
		matchesAssignmentFilter(ca, filter, filterCtx);
	const inClass = all.filter((ca) => !classId || ca.classId === classId);
	const visible = inClass
		.filter((ca) => matchesWork(ca, work))
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

	// Mỗi nhóm chip đếm trên tập đã áp dụng bộ lọc của nhóm còn lại.
	const classCounts = new Map<string, number>();
	for (const ca of all) {
		if (!matchesWork(ca, work)) continue;
		classCounts.set(ca.classId, (classCounts.get(ca.classId) ?? 0) + 1);
	}
	const workCounts = Object.fromEntries(
		ASSIGNMENT_FILTERS.filter((f) => f.id !== "all").map((f) => [
			f.label,
			inClass.filter((ca) => matchesWork(ca, f.id)).length,
		]),
	);

	function applyFilters(next: { classId?: string; work: AssignmentFilter }) {
		void navigate({
			to: "/assignments",
			search: {
				view: "assigned",
				...(next.classId ? { classId: next.classId } : {}),
				...(next.work !== "all" ? { work: next.work } : {}),
			},
			replace: true,
			resetScroll: false,
		});
	}

	function focusAfterModal(assignmentId: string) {
		requestAnimationFrame(() => {
			const trigger = menuRefs.current.get(assignmentId);
			(trigger?.isConnected ? trigger : listRef.current)?.focus();
		});
	}

	/** Lối sang hàng chờ chấm, lọc sẵn theo đề; chưa ai nộp thì không có. */
	function renderGradeLink(ca: ClassAssignment, describedBy: string) {
		if (submittedCountOf(ca) === 0) return null;
		const awaiting = targetsAwaitingGrade(ca, data.assignmentPrompts).length;
		return (
			<Link
				to="/grading"
				search={{
					q: ca.title,
					classId: ca.classId,
					...(awaiting > 0 ? { status: "awaiting" as const } : {}),
				}}
				aria-describedby={describedBy}
				aria-label={
					awaiting > 0
						? `Chấm ${awaiting} bài: ${ca.title}`
						: `Xem bài nộp: ${ca.title}`
				}
				className={buttonVariants({
					variant: awaiting > 0 ? "primary" : "outline",
					size: "sm",
				})}
			>
				{awaiting > 0 ? `Chấm ${awaiting} bài` : "Xem bài nộp"}
			</Link>
		);
	}

	if (all.length === 0 && !classId && work === "all") {
		return (
			<Card variant="white" className="p-8 text-center">
				<h2 className="font-semibold text-foreground text-lg">
					Chưa giao bài nào
				</h2>
				<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
					Mở Kho đề, chọn một đề rồi bấm “Giao cho lớp”. Bài đã giao sẽ hiện ở
					đây cùng số học viên đã nộp.
				</p>
			</Card>
		);
	}

	return (
		<div className="flex min-w-0 flex-col gap-4">
			<Card className="flex flex-col gap-4 p-5">
				<div className="flex flex-wrap gap-6">
					<HubClassFilter
						classId={classId}
						counts={classCounts}
						onChange={(next) => applyFilters({ classId: next, work })}
					/>
					<div className="flex min-w-0 flex-col gap-1.5">
						<span className="font-medium text-muted-foreground text-xs">
							Tiến độ
						</span>
						<ChipFilter
							ariaLabel="Tiến độ"
							options={WORK_OPTIONS}
							value={
								ASSIGNMENT_FILTERS.find((f) => f.id === work)?.label ?? "Tất cả"
							}
							onChange={(label) =>
								applyFilters({
									classId,
									work:
										ASSIGNMENT_FILTERS.find((f) => f.label === label)?.id ??
										"all",
								})
							}
							counts={workCounts}
						/>
					</div>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-3">
					<p
						aria-live="polite"
						className="text-muted-foreground text-xs tabular-nums"
					>
						Đang hiển thị {visible.length} / {all.length} bài đã giao
					</p>
					{(classId || work !== "all") && (
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => applyFilters({ work: "all" })}
						>
							Xóa bộ lọc
						</Button>
					)}
				</div>
			</Card>

			<section
				ref={listRef}
				tabIndex={-1}
				aria-label="Bài đã giao"
				className="rounded-xl border border-border bg-card shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
			>
				{visible.length === 0 ? (
					<p className="p-8 text-center text-muted-foreground text-sm">
						Không có bài đã giao nào phù hợp với bộ lọc.
					</p>
				) : (
					<ul className="divide-y divide-border">
						{visible.map((ca) => {
							const item = buildHistoryItemView(
								ca,
								classNameOf(ca.classId),
								todayISO,
								nowMs,
							);
							const lockText = examLockText(ca);
							const describedBy = `hub-assignment-meta-${ca.id}`;
							const noun = ca.test ? "bộ đề" : "bài";
							return (
								<li
									key={ca.id}
									data-testid={`hub-assignment-${ca.id}`}
									className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4"
								>
									<div className="grid min-w-0 flex-1 basis-60 gap-1">
										<h2 className="break-words font-semibold text-foreground text-sm">
											{ca.title}
										</h2>
										<p
											id={describedBy}
											className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs"
										>
											<Link
												to="/classes/$classId"
												params={{ classId: ca.classId }}
												search={{ tab: "assignments" }}
												className="min-w-0 break-words rounded-xs font-medium text-foreground underline-offset-3 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
											>
												{item.className}
											</Link>
											{ca.test && (
												<span className="whitespace-nowrap tabular-nums">
													Bộ đề · {ca.test.parts.length} phần
												</span>
											)}
											{ca.sessionDate && (
												<span>Buổi {formatSessionDate(ca.sessionDate)}</span>
											)}
											{lockText && (
												<span className="whitespace-nowrap tabular-nums">
													{lockText}
												</span>
											)}
											<span className="whitespace-nowrap tabular-nums">
												Hạn {item.dueDisplay}
											</span>
										</p>
									</div>
									<div className="grid gap-1">
										<PromptStatusBadge
											tone={item.badgeKey}
											label={item.badgeLabel}
										/>
										<span className="text-muted-foreground text-xs tabular-nums">
											{ca.test ? "Xong cả bộ" : "Đã nộp"} {item.submittedCount}/
											{item.totalCount}
										</span>
									</div>
									<div className="ml-auto flex items-center gap-1.5">
										{!ca.test && renderGradeLink(ca, describedBy)}
										{lockText && canManage && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												aria-describedby={describedBy}
												aria-label={`Mở sớm ${noun} ${ca.title}`}
												onClick={() => setReleasing(ca)}
											>
												<LockOpen aria-hidden="true" />
												Mở sớm
											</Button>
										)}
										{canManage && (
											<DropdownMenu>
												<DropdownMenuTrigger
													ref={(el: HTMLButtonElement | null) => {
														if (el) menuRefs.current.set(ca.id, el);
														else menuRefs.current.delete(ca.id);
													}}
													aria-label={`Thao tác khác với ${noun} ${ca.title}`}
													aria-describedby={describedBy}
													className={buttonVariants({
														variant: "ghost",
														size: "sm",
														className: "size-9 shrink-0 p-0",
													})}
												>
													<MoreHorizontal
														aria-hidden="true"
														className="size-4"
													/>
												</DropdownMenuTrigger>
												<DropdownMenuContent
													align="end"
													className="w-auto min-w-44 rounded-md p-1"
												>
													<DropdownMenuItem
														className="min-h-10 rounded-sm text-sm"
														onClick={() => setEditing(ca)}
													>
														<CalendarClock aria-hidden="true" />
														Đổi hạn nộp
													</DropdownMenuItem>
													{!hasAnySubmission(ca) && (
														<DropdownMenuItem
															variant="destructive"
															className="min-h-10 rounded-sm text-sm"
															onClick={() => setRecalling(ca)}
														>
															<Undo2 aria-hidden="true" />
															{ca.test ? "Thu hồi bộ đề" : "Thu hồi bài tập"}
														</DropdownMenuItem>
													)}
												</DropdownMenuContent>
											</DropdownMenu>
										)}
									</div>
									{ca.test && (
										<ol
											aria-label={`Các phần của ${ca.title}`}
											className="grid w-full min-w-0 gap-1"
										>
											{ca.test.parts.map((part, index) => {
												const partId = `hub-part-${part.id}`;
												return (
													<li
														key={part.id}
														className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md bg-muted/60 px-3 py-1.5"
													>
														<p
															id={partId}
															className="min-w-0 flex-1 basis-40 break-words text-sm"
														>
															<span className="text-muted-foreground">
																Phần {index + 1}:{" "}
															</span>
															{part.title}{" "}
															<span className="whitespace-nowrap text-muted-foreground text-xs tabular-nums">
																{submittedCountOf(part)}/{part.targets.length}{" "}
																đã nộp
															</span>
														</p>
														{renderGradeLink(part, `${describedBy} ${partId}`)}
													</li>
												);
											})}
										</ol>
									)}
								</li>
							);
						})}
					</ul>
				)}
			</section>

			{editing && (
				<EditAssignmentDeadlineModal
					open
					assignment={editing}
					className={classNameOf(editing.classId)}
					classSchedule={classById.get(editing.classId)?.schedule}
					activeStudentIds={classById.get(editing.classId)?.studentIds}
					onClose={() => {
						setEditing(null);
						focusAfterModal(editing.id);
					}}
				/>
			)}
			{releasing && (
				<ReleaseAssignmentsModal
					key={releasing.id}
					assignment={releasing}
					className={classNameOf(releasing.classId)}
					onClose={() => {
						setReleasing(null);
						focusAfterModal(releasing.id);
					}}
				/>
			)}
			{recalling && (
				<RecallClassAssignmentModal
					open
					assignment={recalling}
					className={classNameOf(recalling.classId)}
					onClose={() => {
						setRecalling(null);
						focusAfterModal(recalling.id);
					}}
					onRecalled={() => {
						setRecalling(null);
						focusAfterModal(recalling.id);
					}}
				/>
			)}
		</div>
	);
}
