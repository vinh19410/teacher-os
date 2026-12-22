import { Link } from "@tanstack/react-router";
import type { WeeklyReportPreviewResponse } from "@teacher-os/api/weekly-student-report-contracts";
import {
	AlertCircle,
	ChevronDown,
	Filter,
	Info,
	Mail,
	RefreshCw,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { fmtViInt } from "@/components/analytics/question-type-stats-search";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, StatCard } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Input, Select } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { formatWeeklyReportApiError } from "@/lib/repos/weekly-reports";
import {
	countActiveWeeklyReportFilters,
	extractActiveClassOptions,
	filterWeeklyReportStudents,
	formatPartialWeekCutoff,
	formatWeeklyReportPeriod,
	WEEKLY_REPORT_STUDENTS_PAGE_SIZE,
	type WeeklyReportFilterMode,
	type WeeklyReportFilterState,
} from "./weekly-report-search";
import { WeeklyReportStudentCard } from "./weekly-report-student-card";

const LazyWeeklyReportChartsSection = lazy(() =>
	import("./weekly-report-charts-section").then((m) => ({
		default: m.WeeklyReportChartsSection,
	})),
);

export function WeeklyReportChartsSkeleton() {
	return (
		<div
			data-testid="weekly-report-charts-skeleton"
			aria-hidden="true"
			className="min-w-0 space-y-4"
		>
			<div className="space-y-1.5">
				<div className="h-5 w-48 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				<div className="h-3.5 w-3/4 max-w-lg animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
			</div>
			<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
				{["bd1", "bd2"].map((id) => (
					<Card key={id} className="h-[240px] space-y-3 p-4 sm:p-5">
						<div className="h-4 w-40 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="h-[168px] w-full animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
					</Card>
				))}
			</div>
			<div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
				{["bd3", "bd4"].map((id) => (
					<Card key={id} className="h-[310px] space-y-3 p-4 sm:p-5">
						<div className="h-4 w-48 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="h-[236px] w-full animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
					</Card>
				))}
			</div>
		</div>
	);
}

export interface WeeklyReportPreviewSectionProps {
	preview?: WeeklyReportPreviewResponse;
	isPending: boolean;
	isFetching: boolean;
	error: unknown;
	onRefresh: () => void;
	filterState: WeeklyReportFilterState;
	onFilterChange: (
		patch: Partial<Pick<WeeklyReportFilterState, "filter" | "classId" | "q">>,
	) => void;
	onClearFilters: () => void;
	onOpenEmailPreview: () => void;
}

const STATUS_CHIP_ALL = "Tất cả";
const STATUS_CHIP_ATTENTION = "Cần chú ý";

function PreviewSkeleton() {
	return (
		<div role="status" className="space-y-4">
			<span className="sr-only">Đang tải báo cáo học tập hằng tuần…</span>
			<div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-4 min-[360px]:grid-cols-2">
				{["k1", "k2", "k3", "k4"].map((id) => (
					<Card key={id} className="space-y-2.5 p-4 sm:p-5">
						<div className="h-7 w-1/2 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="h-4 w-3/4 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="h-3 w-2/3 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
					</Card>
				))}
			</div>
			<div className="space-y-3">
				{["s1", "s2", "s3"].map((id) => (
					<Card key={id} className="space-y-3 p-4 sm:p-5">
						<div className="h-5 w-48 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="grid grid-cols-1 gap-3 md:grid-cols-3">
							<div className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
							<div className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
							<div className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						</div>
					</Card>
				))}
			</div>
		</div>
	);
}

export function WeeklyReportPreviewSection({
	preview,
	isPending,
	isFetching,
	error,
	onRefresh,
	filterState,
	onFilterChange,
	onClearFilters,
	onOpenEmailPreview,
}: WeeklyReportPreviewSectionProps) {
	const [filtersOpen, setFiltersOpen] = useState(false);
	const [visibleCount, setVisibleCount] = useState(
		WEEKLY_REPORT_STUDENTS_PAGE_SIZE,
	);
	const [searchDraft, setSearchDraft] = useState(filterState.q);
	const lastEmittedQueryRef = useRef(filterState.q);
	const onFilterChangeRef = useRef(onFilterChange);
	useEffect(() => {
		onFilterChangeRef.current = onFilterChange;
	});

	// Sync URL q xuống input khi người dùng đổi từ URL / nút Xóa bộ lọc.
	useEffect(() => {
		if (filterState.q !== lastEmittedQueryRef.current) {
			lastEmittedQueryRef.current = filterState.q;
			setSearchDraft(filterState.q);
		}
	}, [filterState.q]);

	// Debounce 300ms khi gõ ô tìm tên trước khi đẩy lên URL.
	useEffect(() => {
		const timer = setTimeout(() => {
			if (searchDraft === lastEmittedQueryRef.current) return;
			lastEmittedQueryRef.current = searchDraft;
			onFilterChangeRef.current({ q: searchDraft });
		}, 300);
		return () => clearTimeout(timer);
	}, [searchDraft]);

	// Reset số lượng hiển thị mỗi khi bộ lọc thay đổi.
	const filterKey = `${filterState.filter}\0${filterState.classId}\0${filterState.q}`;
	const prevFilterKeyRef = useRef(filterKey);
	useEffect(() => {
		if (prevFilterKeyRef.current === filterKey) return;
		prevFilterKeyRef.current = filterKey;
		setVisibleCount(WEEKLY_REPORT_STUDENTS_PAGE_SIZE);
	}, [filterKey]);

	const activeClassOptions = useMemo(
		() => (preview ? extractActiveClassOptions(preview.students) : []),
		[preview],
	);

	const filteredStudents = useMemo(
		() =>
			preview
				? filterWeeklyReportStudents(preview.students, {
						filter: filterState.filter,
						classId: filterState.classId,
						q: filterState.q,
					})
				: [],
		[preview, filterState.filter, filterState.classId, filterState.q],
	);

	const activeFilterCount = countActiveWeeklyReportFilters(filterState);
	const visibleStudents = filteredStudents.slice(0, visibleCount);
	const remainingCount = Math.max(
		0,
		filteredStudents.length - visibleStudents.length,
	);

	const liveRegionText = useMemo(() => {
		if (!preview) return "";
		if (preview.summary.totalStudents === 0) {
			return "Chưa có học viên đang học trong tổ chức.";
		}
		return `Hiển thị ${fmtViInt(filteredStudents.length)} trên ${fmtViInt(preview.summary.totalStudents)} học viên đang học.`;
	}, [preview, filteredStudents.length]);

	const activeFilterSummary = [
		filterState.filter === "attention" ? STATUS_CHIP_ATTENTION : null,
		filterState.classId
			? (activeClassOptions.find((c) => c.classId === filterState.classId)
					?.className ?? filterState.classId)
			: null,
		filterState.q.trim() ? `"${filterState.q.trim()}"` : null,
	]
		.filter(Boolean)
		.join(" · ");

	const handleClearAll = () => {
		lastEmittedQueryRef.current = "";
		setSearchDraft("");
		onClearFilters();
	};

	const errorStatus = isHttpError(error) ? error.status : 0;

	return (
		<section
			data-testid="weekly-report-preview-section"
			className="min-w-0 space-y-4"
		>
			{/* Duy nhất 1 vùng aria-live="polite" trong tab báo cáo tuần */}
			<div
				aria-live="polite"
				data-testid="weekly-report-live-region"
				className="sr-only"
			>
				{liveRegionText}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex min-w-0 flex-wrap items-center gap-2.5">
					<h2 className="font-semibold text-base text-foreground tracking-tight">
						Xem trước báo cáo tuần
					</h2>
					{preview && (
						<span
							data-testid="weekly-report-period-badge"
							className="inline-flex flex-wrap items-center gap-1.5 rounded-full bg-muted px-3 py-1 font-medium text-foreground text-xs tabular-nums"
						>
							<span>{formatWeeklyReportPeriod(preview.window)}</span>
							{preview.window.isPartialWeek && (
								<span className="text-muted-foreground">
									· {formatPartialWeekCutoff(preview.window.periodEndAt)}
								</span>
							)}
						</span>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						data-testid="weekly-report-open-email-preview-btn"
						disabled={!preview || preview.summary.totalStudents === 0}
						onClick={onOpenEmailPreview}
						className="min-h-10 sm:min-h-8"
					>
						<Mail aria-hidden="true" className="size-3.5" />
						Xem khung email
					</Button>
					<Button
						type="button"
						variant="secondary"
						size="sm"
						data-testid="weekly-report-refresh-btn"
						disabled={isFetching}
						onClick={onRefresh}
						className="min-h-10 sm:min-h-8"
					>
						<RefreshCw
							aria-hidden="true"
							className={cn(
								"size-3.5",
								isFetching && "animate-spin motion-reduce:animate-none",
							)}
						/>
						Làm mới dữ liệu
					</Button>
				</div>
			</div>

			{isPending && !preview && <PreviewSkeleton />}

			{Boolean(error) && !preview && (
				<div
					role="alert"
					data-testid="weekly-report-preview-error"
					className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive-soft/50 p-5 text-foreground"
				>
					<div className="flex items-start gap-2.5">
						<AlertCircle
							aria-hidden="true"
							className="mt-0.5 size-5 shrink-0 text-destructive"
						/>
						<div className="space-y-1">
							<p className="font-semibold text-sm">
								Không tải được dữ liệu xem trước báo cáo tuần
							</p>
							<p className="text-muted-foreground text-xs">
								{formatWeeklyReportApiError(
									error,
									"Vui lòng kiểm tra kết nối mạng và thử lại.",
								)}
							</p>
						</div>
					</div>
					{errorStatus !== 401 && errorStatus !== 403 && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onRefresh}
						>
							Thử lại
						</Button>
					)}
				</div>
			)}

			{preview && (
				<div
					className={cn(
						"space-y-4 transition-opacity duration-150",
						isFetching && "opacity-75",
					)}
				>
					<div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-4 min-[360px]:grid-cols-2">
						<div data-testid="weekly-report-kpi-total-students">
							<StatCard
								num={fmtViInt(preview.summary.totalStudents)}
								label="Học viên đang học"
								sub={`${fmtViInt(Math.max(0, preview.summary.totalStudents - preview.summary.inactiveCount))} có hoạt động tuần này`}
								className="h-full p-4 sm:p-5"
							/>
						</div>
						<div data-testid="weekly-report-kpi-attention">
							<StatCard
								num={fmtViInt(preview.summary.attentionCount)}
								label="Cần chú ý"
								hot={preview.summary.attentionCount > 0}
								sub={
									preview.summary.attentionCount === 0
										? "Tất cả đều ổn định"
										: `${fmtViInt(preview.summary.totalAssignmentsOverdue)} quá hạn · ${fmtViInt(preview.summary.totalSessionsAbsent)} vắng`
								}
								className="h-full p-4 sm:p-5"
							/>
						</div>
						<div data-testid="weekly-report-kpi-submissions">
							<StatCard
								num={fmtViInt(preview.summary.totalAttemptsSubmitted)}
								label="Bài đã nộp tuần"
								sub={`${fmtViInt(preview.summary.totalAssignmentsOverdue)} bài quá hạn chưa nộp`}
								className="h-full p-4 sm:p-5"
							/>
						</div>
						<div data-testid="weekly-report-kpi-attendance">
							<StatCard
								num={
									preview.summary.totalSessionsAttendedDenominator > 0
										? `${fmtViInt(preview.summary.totalSessionsPresentOrLate)} / ${fmtViInt(preview.summary.totalSessionsAttendedDenominator)}`
										: "—"
								}
								label="Chuyên cần tuần"
								sub={
									preview.summary.totalSessionsAttendedDenominator > 0
										? `${fmtViInt(preview.summary.totalSessionsLate)} đi muộn · ${fmtViInt(preview.summary.totalSessionsAbsent)} vắng`
										: "Chưa có buổi học tuần này"
								}
								className="h-full p-4 sm:p-5"
							/>
						</div>
					</div>

					{preview.summary.totalStudents === 0 ? (
						<Card
							data-testid="weekly-report-empty-no-students"
							className="flex flex-col items-center gap-3 p-8 text-center"
						>
							<h3 className="font-semibold text-base text-foreground">
								Chưa có học viên đang học
							</h3>
							<p className="max-w-md text-muted-foreground text-sm">
								Thêm hoặc ghi danh học viên vào lớp đang hoạt động để tạo báo
								cáo học tập hằng tuần.
							</p>
							<Link
								to="/students"
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								Đi tới danh sách học viên
							</Link>
						</Card>
					) : (
						<>
							{preview.summary.inactiveCount ===
								preview.summary.totalStudents && (
								<div
									data-testid="weekly-report-empty-no-activity"
									className="flex items-start gap-2.5 rounded-xl border border-border bg-muted px-4 py-3 text-foreground text-sm"
								>
									<Info
										aria-hidden="true"
										className="mt-0.5 size-4 shrink-0 text-muted-foreground"
									/>
									<p>
										Tuần này chưa ghi nhận buổi học hoặc bài nộp nào. Nếu gửi
										ngay, báo cáo vẫn liệt kê{" "}
										<span className="font-medium tabular-nums">
											{fmtViInt(preview.summary.totalStudents)}
										</span>{" "}
										học viên ở trạng thái chưa có hoạt động.
									</p>
								</div>
							)}

							<Suspense fallback={<WeeklyReportChartsSkeleton />}>
								<LazyWeeklyReportChartsSection
									summary={preview.summary}
									students={preview.students}
									window={preview.window}
								/>
							</Suspense>

							<Card
								data-testid="weekly-report-filter-bar"
								className="space-y-3 p-4"
							>
								<div className="flex items-center justify-between gap-2 lg:hidden">
									<button
										type="button"
										aria-expanded={filtersOpen}
										aria-controls="weekly-report-filter-panel"
										data-testid="weekly-report-filter-toggle"
										onClick={() => setFiltersOpen((prev) => !prev)}
										className="inline-flex min-h-10 flex-1 items-center justify-between gap-2 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
									>
										<span className="inline-flex min-w-0 items-center gap-2">
											<Filter
												aria-hidden="true"
												className="size-4 shrink-0 text-muted-foreground"
											/>
											<span className="font-medium text-foreground text-sm">
												Bộ lọc
											</span>
											{activeFilterCount > 0 && (
												<>
													<span
														aria-hidden="true"
														className="rounded-full bg-primary px-1.5 py-0.5 font-medium text-[11px] text-primary-foreground tabular-nums"
													>
														{activeFilterCount}
													</span>
													<span className="sr-only">
														{activeFilterCount} bộ lọc đang áp dụng
													</span>
												</>
											)}
											{activeFilterSummary && (
												<span className="truncate text-muted-foreground text-xs">
													{activeFilterSummary}
												</span>
											)}
										</span>
										<ChevronDown
											aria-hidden="true"
											className={cn(
												"size-4 shrink-0 text-muted-foreground transition-transform duration-150",
												filtersOpen && "rotate-180",
											)}
										/>
									</button>
								</div>

								<div
									id="weekly-report-filter-panel"
									className={cn(
										!filtersOpen ? "hidden lg:block" : "block",
										"space-y-3",
									)}
								>
									<div className="flex flex-col gap-3 lg:flex-row lg:items-end">
										<div className="flex flex-col gap-1.5">
											<span className="font-medium text-muted-foreground text-xs">
												Trạng thái
											</span>
											<ChipFilter
												ariaLabel="Trạng thái học viên"
												options={[STATUS_CHIP_ALL, STATUS_CHIP_ATTENTION]}
												value={
													filterState.filter === "attention"
														? STATUS_CHIP_ATTENTION
														: STATUS_CHIP_ALL
												}
												counts={{
													[STATUS_CHIP_ALL]: preview.summary.totalStudents,
													[STATUS_CHIP_ATTENTION]:
														preview.summary.attentionCount,
												}}
												onChange={(label) => {
													const next: WeeklyReportFilterMode =
														label === STATUS_CHIP_ATTENTION
															? "attention"
															: "all";
													onFilterChange({ filter: next });
												}}
											/>
										</div>

										<div className="flex w-full flex-col gap-1.5 lg:w-56">
											<label
												htmlFor="weekly-report-filter-class"
												className="font-medium text-muted-foreground text-xs"
											>
												Lớp học
											</label>
											<Select
												id="weekly-report-filter-class"
												data-testid="weekly-report-filter-class"
												value={filterState.classId}
												onChange={(e) =>
													onFilterChange({ classId: e.target.value })
												}
											>
												<option value="">Tất cả lớp</option>
												{activeClassOptions.map((cls) => (
													<option key={cls.classId} value={cls.classId}>
														{cls.className}
													</option>
												))}
											</Select>
										</div>

										<div className="flex min-w-0 flex-1 flex-col gap-1.5">
											<label
												htmlFor="weekly-report-filter-search"
												className="font-medium text-muted-foreground text-xs"
											>
												Tìm học viên
											</label>
											<Input
												id="weekly-report-filter-search"
												data-testid="weekly-report-filter-search"
												type="search"
												maxLength={100}
												value={searchDraft}
												placeholder="Tìm tên học viên…"
												onChange={(e) => setSearchDraft(e.target.value)}
											/>
										</div>

										{activeFilterCount > 0 && (
											<Button
												type="button"
												variant="ghost"
												size="sm"
												data-testid="weekly-report-filter-clear"
												onClick={handleClearAll}
												className="min-h-9 shrink-0 self-start lg:self-end"
											>
												Xóa bộ lọc
											</Button>
										)}
									</div>
								</div>

								<p className="text-muted-foreground text-xs">
									Bộ lọc chỉ áp dụng cho danh sách xem trước trên màn hình —
									email gửi đi luôn gồm toàn bộ học viên đang học.
								</p>
							</Card>

							{filteredStudents.length === 0 ? (
								<Card
									data-testid="weekly-report-empty-filtered"
									className="flex flex-col items-center gap-3 p-8 text-center"
								>
									<p className="font-medium text-foreground text-sm">
										{filterState.filter === "attention" &&
										!filterState.classId &&
										!filterState.q.trim()
											? "Không có học viên nào cần chú ý trong tuần này."
											: "Không tìm thấy học viên phù hợp với bộ lọc."}
									</p>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={handleClearAll}
									>
										Xóa bộ lọc
									</Button>
								</Card>
							) : (
								<div
									data-testid="weekly-report-student-list"
									className="space-y-3"
								>
									{visibleStudents.map((student) => (
										<WeeklyReportStudentCard
											key={student.studentId}
											student={student}
										/>
									))}

									{remainingCount > 0 && (
										<div className="flex justify-center pt-1">
											<Button
												type="button"
												variant="outline"
												size="sm"
												data-testid="weekly-report-load-more-btn"
												onClick={() =>
													setVisibleCount(
														(prev) => prev + WEEKLY_REPORT_STUDENTS_PAGE_SIZE,
													)
												}
												className="min-h-10 sm:min-h-9"
											>
												Xem thêm học viên (còn {fmtViInt(remainingCount)})
											</Button>
										</div>
									)}
								</div>
							)}
						</>
					)}
				</div>
			)}
		</section>
	);
}
