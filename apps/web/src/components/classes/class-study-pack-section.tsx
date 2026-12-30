import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ClassStudyPackAssignmentView } from "@teacher-os/api/contracts";
import {
	formatObjectiveScore,
	normalizeObjectiveScore,
} from "@teacher-os/api/lib/objective-score";
import {
	type DefaultStudyPackStartDateResult,
	resolveDefaultStudyPackStartDate,
} from "@teacher-os/api/study-pack-start-date";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { Plus } from "lucide-react";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { skillOf } from "@/components/assignments/assignment-presets";
import {
	fmtDue,
	fmtDueDisplay,
	fmtWhen,
	studentSubmissionStatus,
} from "@/components/assignments/assignment-status";
import { StatusTag } from "@/components/assignments/status-tag";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { studyPackSourceLabel } from "@/lib/content-ownership";
import { initialsFromName } from "@/lib/initials";
import {
	assignStudyPackToClass,
	cancelClassStudyPack,
	classStudyPackSubmissionsQueryOptions,
	classStudyPacksQueryKey,
	classStudyPacksQueryOptions,
	studyPacksQueryOptions,
} from "@/lib/repos/study-pack";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface SchedulePreviewDay {
	dayIndex: number;
	date: string;
}

export interface SchedulePreviewResult {
	days: SchedulePreviewDay[];
	skippedHolidays: { date: string; name: string }[];
}

export function buildStudyPackSchedulePreview(
	startDate: string,
	dayCount: number,
	holidays: { date: string; name: string }[],
): SchedulePreviewResult {
	if (!ISO_DATE_RE.test(startDate) || dayCount <= 0) {
		return { days: [], skippedHolidays: [] };
	}
	const holidayMap = new Map<string, string>();
	for (const h of holidays) {
		holidayMap.set(h.date, h.name);
	}
	const days: SchedulePreviewDay[] = [];
	const skippedHolidays: { date: string; name: string }[] = [];
	let cursor = startDate;
	let safety = 0;

	for (let dayIndex = 1; dayIndex <= dayCount; dayIndex++) {
		while (holidayMap.has(cursor) && safety < 1000) {
			skippedHolidays.push({
				date: cursor,
				name: holidayMap.get(cursor) ?? "Nghỉ lễ",
			});
			cursor = addDaysISO(cursor, 1);
			safety++;
		}
		days.push({ dayIndex, date: cursor });
		cursor = addDaysISO(cursor, 1);
	}

	return { days, skippedHolidays };
}

function formatSkillName(skill: string): string {
	if (
		skill === "reading" ||
		skill === "listening" ||
		skill === "grammar" ||
		skill === "vocabulary"
	) {
		return skillOf(skill).name;
	}
	return skill;
}

export function formatStudyPackStartDateHint(
	resolved: DefaultStudyPackStartDateResult,
): string | undefined {
	if (resolved.source !== "class-opening" || !resolved.openingDate) {
		return undefined;
	}
	if (resolved.shiftedFromSunday) {
		return `Mặc định sau ngày khai giảng (${fmtDue(resolved.openingDate)}) 1 ngày — rơi vào Chủ Nhật nên tự đẩy sang Thứ Hai (${fmtDue(resolved.startDate)}).`;
	}
	return `Mặc định sau ngày khai giảng (${fmtDue(resolved.openingDate)}) 1 ngày (${fmtDue(resolved.startDate)}).`;
}

export function ClassStudyPackSection({
	classId,
	classStartDate,
	initialAssignmentId,
	onConsumeInitialAssignment,
}: {
	classId: string;
	classStartDate?: string;
	initialAssignmentId?: string;
	onConsumeInitialAssignment?: (assignmentId: string) => void;
}) {
	const queryClient = useQueryClient();
	const classPacksQuery = useQuery(classStudyPacksQueryOptions(classId));
	const availablePacksQuery = useQuery(studyPacksQueryOptions());

	const assignedPacks = useMemo(
		() => classPacksQuery.data?.packs ?? [],
		[classPacksQuery.data?.packs],
	);
	const holidays = useMemo(
		() => classPacksQuery.data?.holidays ?? [],
		[classPacksQuery.data?.holidays],
	);
	const availablePacks = useMemo(
		() => availablePacksQuery.data?.packs ?? [],
		[availablePacksQuery.data?.packs],
	);
	const loading = classPacksQuery.isPending || availablePacksQuery.isPending;
	const error =
		classPacksQuery.isError || availablePacksQuery.isError
			? "Không tải được dữ liệu Self Study Plan của lớp. Vui lòng thử lại."
			: null;

	// Assign modal state
	const [assignOpen, setAssignOpen] = useState(false);
	const [selectedPackId, setSelectedPackId] = useState("");
	const [startDate, setStartDate] = useState(
		() =>
			resolveDefaultStudyPackStartDate(classStartDate, vietnamTodayISO())
				.startDate,
	);
	const [releaseTime, setReleaseTime] = useState("06:00");
	const [dueTime, setDueTime] = useState("17:00");
	const [formError, setFormError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [cancellingId, setCancellingId] = useState<string | null>(null);

	// Submissions modal state
	const [selectedAssignment, setSelectedAssignment] =
		useState<ClassStudyPackAssignmentView | null>(null);
	const consumedInitialAssignmentRef = useRef<string | null>(null);
	const prevClassIdRef = useRef(classId);

	const readyPacks = useMemo(
		() => availablePacks.filter((p) => p.status === "ready"),
		[availablePacks],
	);

	const submissionsQuery = useQuery({
		...classStudyPackSubmissionsQueryOptions(
			classId,
			selectedAssignment?.assignmentId ?? "",
		),
		enabled: selectedAssignment !== null,
	});
	const submissionsData = selectedAssignment
		? (submissionsQuery.data ?? null)
		: null;
	const submissionsLoading =
		selectedAssignment !== null && submissionsQuery.isPending;
	const submissionsError =
		selectedAssignment !== null && submissionsQuery.isError
			? "Không tải được danh sách bài nộp."
			: null;

	const closeSubmissionsModal = useCallback(() => {
		setSelectedAssignment(null);
	}, []);

	useEffect(() => {
		if (prevClassIdRef.current === classId) return;
		prevClassIdRef.current = classId;
		consumedInitialAssignmentRef.current = null;
		closeSubmissionsModal();
	}, [classId, closeSubmissionsModal]);

	useEffect(() => {
		if (!initialAssignmentId || loading) return;
		if (consumedInitialAssignmentRef.current === initialAssignmentId) return;
		for (const pack of assignedPacks) {
			const match = pack.assignments.find(
				(item) => item.assignmentId === initialAssignmentId,
			);
			if (match) {
				consumedInitialAssignmentRef.current = initialAssignmentId;
				setSelectedAssignment(match);
				onConsumeInitialAssignment?.(match.assignmentId);
				return;
			}
		}
	}, [initialAssignmentId, loading, assignedPacks, onConsumeInitialAssignment]);

	const retryLoadData = useCallback(async () => {
		const tasks: Promise<unknown>[] = [];
		if (classPacksQuery.isError) tasks.push(classPacksQuery.refetch());
		if (availablePacksQuery.isError) tasks.push(availablePacksQuery.refetch());
		if (tasks.length === 0) {
			tasks.push(classPacksQuery.refetch(), availablePacksQuery.refetch());
		}
		await Promise.all(tasks);
	}, [classPacksQuery, availablePacksQuery]);

	useEffect(() => {
		if (!selectedPackId && readyPacks.length > 0) {
			setSelectedPackId(readyPacks[0].id);
		}
	}, [readyPacks, selectedPackId]);

	const selectedPack = useMemo(
		() => readyPacks.find((p) => p.id === selectedPackId) ?? null,
		[readyPacks, selectedPackId],
	);

	const schedulePreview = useMemo(() => {
		if (!selectedPack) return { days: [], skippedHolidays: [] };
		return buildStudyPackSchedulePreview(
			startDate,
			Math.max(1, selectedPack.dayCount),
			holidays,
		);
	}, [selectedPack, startDate, holidays]);

	const startDateHint = useMemo(
		() =>
			formatStudyPackStartDateHint(
				resolveDefaultStudyPackStartDate(classStartDate, ""),
			),
		[classStartDate],
	);

	function openAssignModal() {
		setSelectedPackId(readyPacks[0]?.id ?? "");
		setStartDate(
			resolveDefaultStudyPackStartDate(classStartDate, vietnamTodayISO())
				.startDate,
		);
		setReleaseTime("06:00");
		setDueTime("17:00");
		setFormError(null);
		setAssignOpen(true);
	}

	async function handleAssignSubmit(event: FormEvent) {
		event.preventDefault();
		setFormError(null);
		if (!selectedPackId) {
			setFormError("Vui lòng chọn một Self Study Plan sẵn sàng.");
			return;
		}
		if (!ISO_DATE_RE.test(startDate)) {
			setFormError("Ngày bắt đầu không hợp lệ.");
			return;
		}
		if (dueTime <= releaseTime) {
			setFormError("Giờ hạn nộp phải sau giờ mở bài.");
			return;
		}
		setSubmitting(true);
		try {
			const res = await assignStudyPackToClass(classId, {
				packId: selectedPackId,
				startDate,
				releaseTime,
				dueTime,
			});
			queryClient.setQueryData(classStudyPacksQueryKey(classId), res);
			setAssignOpen(false);
			toast.success("Đã gán Self Study Plan cho lớp.");
		} catch (err) {
			const status =
				err && typeof err === "object" && "status" in err ? err.status : null;
			const errorCode =
				err && typeof err === "object" && "studyPackErrorCode" in err
					? err.studyPackErrorCode
					: null;
			if (status === 409 && errorCode === "study pack was cancelled") {
				setFormError(
					"Self Study Plan này vừa bị huỷ. Vui lòng kiểm tra lại danh sách.",
				);
				void queryClient.invalidateQueries({
					queryKey: classStudyPacksQueryKey(classId),
				});
			} else if (status === 409) {
				setFormError("Self Study Plan này đang chạy trên lớp với lịch khác.");
			} else {
				setFormError("Không thể gán Self Study Plan. Vui lòng kiểm tra lại.");
			}
			toast.error("Không thể gán Self Study Plan.");
		} finally {
			setSubmitting(false);
		}
	}

	async function handleCancelPack(classPackId: string) {
		setCancellingId(classPackId);
		try {
			const res = await cancelClassStudyPack(classId, classPackId);
			queryClient.setQueryData(classStudyPacksQueryKey(classId), res);
			toast.success("Đã huỷ Self Study Plan.");
		} catch {
			toast.error("Không thể huỷ Self Study Plan. Vui lòng thử lại.");
		} finally {
			setCancellingId(null);
		}
	}

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="font-semibold text-base text-foreground">
						Self Study Plan theo lịch
					</h2>
					<p className="text-muted-foreground text-sm">
						Các bài tập tự động mở cho học viên theo khung giờ đã hẹn (tự động
						bỏ qua ngày nghỉ của lớp).
					</p>
				</div>
				<Button size="sm" onClick={openAssignModal}>
					<Plus className="size-4" />
					Gán Self Study Plan
				</Button>
			</div>

			{loading && (
				<Card variant="white" className="p-6">
					<p className="text-muted-foreground text-sm">
						Đang tải danh sách Self Study Plan…
					</p>
				</Card>
			)}

			{!loading && error && (
				<Card className="border-destructive/40 bg-destructive/5 p-4">
					<p className="text-destructive text-sm">{error}</p>
					<Button
						variant="outline"
						size="sm"
						className="mt-2"
						onClick={() => void retryLoadData()}
					>
						Thử lại
					</Button>
				</Card>
			)}

			{!loading && !error && assignedPacks.length === 0 && (
				<Card variant="white" className="p-8 text-center">
					<h3 className="font-semibold text-base text-foreground">
						Chưa gán Self Study Plan nào cho lớp này
					</h3>
					<p className="mx-auto mt-1 max-w-md text-muted-foreground text-sm">
						Chọn một Self Study Plan từ trung tâm hoặc thư viện hệ thống để lên
						lịch mở bài tự động cho học viên mỗi ngày.
					</p>
					<div className="mt-4 flex justify-center">
						<Button size="sm" onClick={openAssignModal}>
							Gán Self Study Plan đầu tiên
						</Button>
					</div>
				</Card>
			)}

			{!loading &&
				!error &&
				assignedPacks.map((pack) => (
					<Card key={pack.id} variant="white" className="space-y-4 p-5">
						<div className="flex flex-wrap items-start justify-between gap-3">
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<h3 className="font-semibold text-base text-foreground">
										<Link
											to="/assignments/packs/$packId"
											params={{ packId: pack.packId }}
											className="rounded-sm hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
										>
											{pack.title}
										</Link>
									</h3>
									<Badge
										variant={pack.status === "active" ? "success" : "secondary"}
										dot
									>
										{pack.status === "active" ? "Đang chạy" : "Đã huỷ"}
									</Badge>
								</div>
								<p className="text-muted-foreground text-xs tabular-nums">
									Bắt đầu: {fmtDue(pack.startDate)} · Khung giờ:{" "}
									{pack.releaseTime} – {pack.dueTime}
								</p>
							</div>
							{pack.status === "active" && (
								<Button
									variant="danger"
									size="sm"
									disabled={cancellingId === pack.id}
									onClick={() => void handleCancelPack(pack.id)}
								>
									{cancellingId === pack.id
										? "Đang huỷ…"
										: "Huỷ Self Study Plan"}
								</Button>
							)}
						</div>

						{pack.assignments.length === 0 ? (
							<p className="text-muted-foreground text-sm">
								Không còn bài tập nào trong Self Study Plan này.
							</p>
						) : (
							<div
								data-testid="study-pack-assignments-grid"
								className="overflow-hidden rounded-md border bg-card xl:grid xl:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto] xl:gap-x-4"
							>
								<div
									aria-hidden="true"
									data-testid="study-pack-assignments-header"
									className="hidden border-border border-b bg-muted/40 py-2 font-medium text-muted-foreground text-xs xl:col-span-6 xl:grid xl:grid-cols-subgrid xl:items-center"
								>
									<span className="whitespace-nowrap pl-3">Ngày học</span>
									<span className="whitespace-nowrap">Bài tập</span>
									<span className="whitespace-nowrap">Kỹ năng</span>
									<span className="whitespace-nowrap">Trạng thái</span>
									<span className="whitespace-nowrap">Tiến độ nộp</span>
									<span className="whitespace-nowrap pr-3 text-right">
										Kết quả
									</span>
								</div>
								<ul className="divide-y divide-border text-sm xl:col-span-6 xl:grid xl:grid-cols-subgrid">
									{pack.assignments.map((item) => (
										<li
											key={item.assignmentId}
											data-testid="study-pack-assignment-row"
											className="grid grid-cols-1 gap-y-2 p-3 xl:col-span-6 xl:grid-cols-subgrid xl:items-center xl:gap-y-0 xl:px-0 xl:py-2.5"
										>
											<div className="flex flex-wrap items-center justify-between gap-2 xl:contents">
												<span
													data-col="date"
													className="font-medium tabular-nums xl:whitespace-nowrap xl:pl-3"
												>
													Ngày {item.dayIndex} — {fmtDue(item.date)}
												</span>
												<span data-col="status" className="xl:order-4">
													<Badge
														variant={item.isReleased ? "success" : "warn"}
														dot
													>
														{item.isReleased ? "Đã mở" : "Chưa đến giờ"}
													</Badge>
												</span>
											</div>
											<div
												data-col="title"
												className="min-w-0 break-words font-medium text-foreground xl:order-2 xl:font-normal"
											>
												{item.title}
											</div>
											<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs xl:contents xl:text-sm">
												<span
													data-col="skill"
													className="text-muted-foreground xl:order-3 xl:whitespace-nowrap"
												>
													{formatSkillName(item.skill)}
												</span>
												<div
													data-col="progress"
													className="flex flex-wrap items-baseline justify-end gap-x-1.5 tabular-nums xl:order-5 xl:flex-nowrap xl:justify-start xl:whitespace-nowrap"
												>
													<span>
														{item.submittedCount}/{item.targetsTotal} đã nộp
													</span>
													{item.submittedLateCount > 0 && (
														<span className="text-destructive text-xs">
															({item.submittedLateCount} nộp trễ)
														</span>
													)}
												</div>
											</div>
											<div
												data-col="action"
												className="pt-1 xl:order-6 xl:flex xl:justify-end xl:pt-0 xl:pr-3"
											>
												<Button
													type="button"
													variant={
														item.submittedCount > 0 ? "outline" : "ghost"
													}
													size="sm"
													className="w-full sm:w-auto"
													aria-label={
														item.submittedCount > 0
															? `Xem kết quả ${item.title}`
															: `Xem danh sách nộp bài ${item.title}`
													}
													onClick={() => setSelectedAssignment(item)}
												>
													{item.submittedCount > 0
														? "Xem kết quả"
														: "Xem danh sách"}
												</Button>
											</div>
										</li>
									))}
								</ul>
							</div>
						)}
					</Card>
				))}

			<Modal
				open={selectedAssignment !== null}
				onClose={closeSubmissionsModal}
				size="lg"
				scrollableBody
				title={
					selectedAssignment
						? `Ngày ${selectedAssignment.dayIndex} — ${fmtDue(selectedAssignment.date)}`
						: ""
				}
				description={
					selectedAssignment
						? `${selectedAssignment.title} · ${formatSkillName(selectedAssignment.skill)} · Hạn ${fmtDueDisplay(selectedAssignment.date, selectedAssignment.dueAt)}`
						: undefined
				}
			>
				{(() => {
					const nowMs = Date.now();
					const todayVN = vietnamTodayISO(new Date(nowMs));
					const targets = submissionsData?.targets ?? [];
					const submittedCount = targets.filter(
						(t) => t.submittedAt !== null || t.attemptId !== null,
					).length;
					const unsubmittedStatus = submissionsData
						? studentSubmissionStatus(
								{ submittedAt: null },
								submissionsData.due,
								todayVN,
								{
									dueAt: submissionsData.dueAt,
									nowMs,
								},
							)
						: null;

					return (
						<>
							<div
								aria-live="polite"
								className="flex flex-wrap items-center justify-between gap-2 text-sm"
							>
								{submissionsLoading ? (
									<span className="text-muted-foreground">
										Đang tải danh sách bài nộp…
									</span>
								) : submissionsError ? (
									<div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
										<span className="text-destructive">{submissionsError}</span>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => void submissionsQuery.refetch()}
										>
											Thử lại
										</Button>
									</div>
								) : submissionsData ? (
									<span className="font-medium text-foreground tabular-nums">
										{submittedCount}/{targets.length} học viên đã nộp
									</span>
								) : null}
							</div>

							{!submissionsLoading &&
								!submissionsError &&
								submissionsData &&
								(targets.length === 0 ? (
									<p className="rounded-lg border border-border border-dashed px-4 py-6 text-center text-muted-foreground text-sm">
										Chưa có học viên nào được giao bài này.
									</p>
								) : (
									<ul
										data-testid="study-pack-submissions-list"
										className="divide-y divide-border rounded-lg border border-border bg-card"
									>
										{targets.map((target) => {
											const submitted =
												target.submittedAt !== null ||
												target.attemptId !== null;
											const objective = submitted
												? normalizeObjectiveScore(
														target.correctCount,
														target.totalQuestions,
													)
												: null;
											return (
												<li
													key={target.studentId}
													className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4"
												>
													<div className="flex min-w-0 items-center gap-2.5">
														<Avatar
															text={initialsFromName(target.studentName)}
															size="sm"
														/>
														<div className="min-w-0">
															<div className="break-words font-medium text-foreground text-sm">
																{target.studentName}
															</div>
															<div className="text-muted-foreground text-xs tabular-nums">
																{target.submittedAt
																	? fmtWhen(target.submittedAt)
																	: submitted
																		? "Đã nộp"
																		: "Chưa có bài nộp"}
															</div>
														</div>
													</div>
													<div className="flex flex-wrap items-center gap-2 sm:justify-end">
														{submitted ? (
															<>
																{target.isLate && (
																	<StatusTag tone="warn">
																		Đã nộp · trễ hạn
																	</StatusTag>
																)}
																{objective !== null ? (
																	<StatusTag tone="ok" className="tabular-nums">
																		{`Tự chấm · ${formatObjectiveScore(objective)}`}
																	</StatusTag>
																) : (
																	!target.isLate && (
																		<StatusTag tone="ok">Đã nộp</StatusTag>
																	)
																)}
															</>
														) : unsubmittedStatus ? (
															<StatusTag tone={unsubmittedStatus.tone}>
																{unsubmittedStatus.label}
															</StatusTag>
														) : null}
														{target.attemptId && (
															<Link
																to="/grading/$attemptId"
																params={{ attemptId: target.attemptId }}
																search={{ from: "study-pack" }}
																aria-label={`Xem bài làm của ${target.studentName}`}
																className={buttonVariants({
																	variant: "outline",
																	size: "sm",
																})}
															>
																Xem bài làm
															</Link>
														)}
													</div>
												</li>
											);
										})}
									</ul>
								))}
						</>
					);
				})()}
			</Modal>

			<Modal
				open={assignOpen}
				onClose={() => setAssignOpen(false)}
				title="Gán Self Study Plan"
			>
				<form
					className="space-y-4"
					onSubmit={(e) => void handleAssignSubmit(e)}
				>
					<Field label="Chọn Self Study Plan" required htmlFor="assign-pack-id">
						<Select
							id="assign-pack-id"
							value={selectedPackId}
							onChange={(e) => setSelectedPackId(e.target.value)}
						>
							{readyPacks.length === 0 ? (
								<option value="">Chưa có Self Study Plan Sẵn sàng</option>
							) : (
								readyPacks.map((p) => (
									<option key={p.id} value={p.id}>
										{p.level ? `[${p.level}] ` : ""}
										{p.title} ({p.dayCount} ngày · {p.itemCount} bài ·{" "}
										{studyPackSourceLabel(p)})
									</option>
								))
							)}
						</Select>
					</Field>

					<Field
						label="Ngày bắt đầu"
						required
						htmlFor="assign-start-date"
						help={startDateHint}
					>
						<Input
							id="assign-start-date"
							type="date"
							value={startDate}
							onChange={(e) => setStartDate(e.target.value)}
						/>
					</Field>

					<div className="grid grid-cols-2 gap-3">
						<Field label="Giờ mở bài" required htmlFor="assign-release-time">
							<Input
								id="assign-release-time"
								type="time"
								value={releaseTime}
								onChange={(e) => setReleaseTime(e.target.value)}
							/>
						</Field>
						<Field label="Giờ hạn nộp" required htmlFor="assign-due-time">
							<Input
								id="assign-due-time"
								type="time"
								value={dueTime}
								onChange={(e) => setDueTime(e.target.value)}
							/>
						</Field>
					</div>

					{selectedPack && schedulePreview.days.length > 0 && (
						<div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
							<p className="font-medium text-foreground text-xs">
								Xem trước lịch mở bài ({schedulePreview.days.length} ngày học)
							</p>
							{schedulePreview.skippedHolidays.length > 0 && (
								<p className="text-muted-foreground text-xs">
									Tự động bỏ qua ngày nghỉ:{" "}
									{schedulePreview.skippedHolidays
										.map((h) => `${fmtDue(h.date)} (${h.name})`)
										.join(", ")}
								</p>
							)}
							<ul className="max-h-36 space-y-1 overflow-y-auto text-xs tabular-nums">
								{schedulePreview.days.map((d) => (
									<li key={d.dayIndex} className="text-muted-foreground">
										Ngày {d.dayIndex} → {fmtDue(d.date)} ({releaseTime} –{" "}
										{dueTime})
									</li>
								))}
							</ul>
						</div>
					)}

					{formError && (
						<p role="alert" className="text-destructive text-sm">
							{formError}
						</p>
					)}

					<div className="flex justify-end gap-2 pt-2">
						<Button
							type="button"
							variant="outline"
							onClick={() => setAssignOpen(false)}
						>
							Huỷ
						</Button>
						<Button
							type="submit"
							disabled={submitting || readyPacks.length === 0}
						>
							{submitting ? "Đang gán…" : "Xác nhận gán Self Study Plan"}
						</Button>
					</div>
				</form>
			</Modal>
		</div>
	);
}
