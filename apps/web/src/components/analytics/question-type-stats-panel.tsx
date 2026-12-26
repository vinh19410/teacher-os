import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
	QUESTION_TYPE_STATS_MODES,
	QUESTION_TYPE_STATS_PERIODS,
	QUESTION_TYPE_STATS_SKILL_FILTERS,
	type QuestionTypeStatsMode,
	type QuestionTypeStatsSort,
} from "@teacher-os/api/question-type-stats-contracts";
import {
	AlertCircle,
	AlertTriangle,
	BarChart3,
	CheckCircle2,
	ChevronDown,
	Filter,
	Info,
	Loader2,
} from "lucide-react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Select } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import { questionTypeStatsQueryOptions } from "@/lib/repos/question-type-stats";
import {
	StatsAttentionStudents,
	StatsInsightsPanel,
} from "./question-type-stats-actions";
import {
	QuestionTypeStatsDetail,
	type StatsReturnSource,
} from "./question-type-stats-detail";
import {
	CLASS_MODE_LABELS,
	countActiveDataFilters,
	fmtViInt,
	fmtViPct,
	hasActiveDataFilters,
	MODE_LABELS,
	PERIOD_LABELS,
	PERIOD_WINDOW_DESCRIPTIONS,
	type QuestionTypeStatsFilterState,
	type QuestionTypeStatsMetric,
	SKILL_LABELS,
} from "./question-type-stats-search";

const LazyQuestionTypeAccuracyChart = lazy(() =>
	import("./question-type-accuracy-chart").then((m) => ({
		default: m.QuestionTypeAccuracyChart,
	})),
);

export type QuestionTypeStatsScopeProp =
	| { kind: "student"; studentId: string }
	| { kind: "class"; classId: string }
	| { kind: "org" };

export interface StatsClassOption {
	id: string;
	name: string;
	status?: string;
}

export interface StatsStudentOption {
	id: string;
	name: string;
}

export interface QuestionTypeStatsPanelProps {
	scope: QuestionTypeStatsScopeProp;
	filters: QuestionTypeStatsFilterState;
	onFiltersChange: (next: QuestionTypeStatsFilterState) => void;
	returnSource: StatsReturnSource;
	classes?: readonly StatsClassOption[];
	students?: readonly StatsStudentOption[];
}

function ChartSkeleton() {
	return (
		<div
			className="h-72 w-full animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
			aria-hidden="true"
		/>
	);
}

function StatsLoadingSkeleton() {
	return (
		<div
			role="status"
			data-testid="stats-loading-skeleton"
			className="space-y-5"
		>
			<span className="sr-only">Đang tải thống kê dạng bài…</span>
			<div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-4 min-[360px]:grid-cols-2">
				{["k1", "k2", "k3", "k4"].map((id) => (
					<Card key={id} className="space-y-2.5 p-4 sm:p-5">
						<div className="h-7 w-1/2 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="h-4 w-3/4 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
						<div className="h-3 w-2/3 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
					</Card>
				))}
			</div>
			<Card className="p-4 sm:p-5">
				<div className="mb-4 h-5 w-48 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				<ChartSkeleton />
			</Card>
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
				<div
					aria-hidden="true"
					className="h-48 animate-pulse rounded-xl border bg-muted motion-reduce:animate-none lg:col-span-7"
				/>
				<div
					aria-hidden="true"
					className="h-48 animate-pulse rounded-xl border bg-muted motion-reduce:animate-none lg:col-span-5"
				/>
			</div>
			<Card className="space-y-2.5 p-4 sm:p-5">
				{["r1", "r2", "r3", "r4", "r5"].map((id) => (
					<div
						key={id}
						className="h-10 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none"
					/>
				))}
			</Card>
		</div>
	);
}

function accuracyLevelInfo(rate: number): { label: string; dotClass: string } {
	if (rate >= 80) return { label: "Vững", dotClass: "bg-success" };
	if (rate >= 60) return { label: "Trung bình", dotClass: "bg-warn" };
	return { label: "Cần củng cố", dotClass: "bg-destructive" };
}

export function QuestionTypeStatsPanel({
	scope,
	filters,
	onFiltersChange,
	returnSource,
	classes = [],
	students = [],
}: QuestionTypeStatsPanelProps) {
	const [filtersOpen, setFiltersOpen] = useState(false);
	const [expandedKeys, setExpandedKeys] = useState<Set<string>>(
		() => new Set(),
	);

	const defaultMode: QuestionTypeStatsMode =
		scope.kind === "class" ? "assignment" : "all";
	const includeClassId = scope.kind === "org";
	const includeStudentId = scope.kind === "org" || scope.kind === "class";
	const filterOpts = {
		defaultMode,
		includeClassId,
		includeStudentId,
	};

	const activeFilterCount = countActiveDataFilters(filters, filterOpts);
	const canReset = hasActiveDataFilters(filters, filterOpts);

	const apiQueryParams = useMemo(() => {
		const studentId =
			scope.kind === "student"
				? scope.studentId
				: filters.studentId.trim() || undefined;
		const classId =
			scope.kind === "class"
				? scope.classId
				: scope.kind === "org"
					? filters.classId.trim() || undefined
					: undefined;
		return {
			studentId,
			classId,
			period: filters.period,
			skill: filters.skill,
			mode: filters.mode,
			sortBy: filters.sortBy,
		};
	}, [scope, filters]);

	const { data, error, isPending, isFetching, refetch } = useQuery(
		questionTypeStatsQueryOptions(apiQueryParams),
	);

	useEffect(() => {
		if (isHttpError(error) && error.status === 401) {
			reauth();
		}
	}, [error]);

	const modeLabels = scope.kind === "class" ? CLASS_MODE_LABELS : MODE_LABELS;
	const periodOptions = QUESTION_TYPE_STATS_PERIODS.map(
		(value) => PERIOD_LABELS[value],
	);
	const skillOptions = QUESTION_TYPE_STATS_SKILL_FILTERS.map(
		(value) => SKILL_LABELS[value],
	);
	const modeOrder: readonly QuestionTypeStatsMode[] =
		scope.kind === "class"
			? ["assignment", "all", "practice"]
			: QUESTION_TYPE_STATS_MODES;
	const modeOptions = modeOrder.map((value) => modeLabels[value]);

	const skillChipCounts = useMemo(() => {
		if (!data) return undefined;
		const breakdownMap = new Map<string, number>();
		for (const entry of data.summary.skillBreakdown) {
			breakdownMap.set(entry.skill, entry.totalQuestions);
		}
		if (filters.skill === "all") {
			const counts: Record<string, number> = {
				[SKILL_LABELS.all]: data.summary.totalQuestions,
			};
			for (const skill of QUESTION_TYPE_STATS_SKILL_FILTERS) {
				if (skill === "all") continue;
				counts[SKILL_LABELS[skill]] = breakdownMap.get(skill) ?? 0;
			}
			return counts;
		}
		return {
			[SKILL_LABELS[filters.skill]]:
				breakdownMap.get(filters.skill) ?? data.summary.totalQuestions,
		};
	}, [data, filters.skill]);

	const updateFilters = useCallback(
		(patch: Partial<QuestionTypeStatsFilterState>) => {
			onFiltersChange({ ...filters, ...patch });
		},
		[filters, onFiltersChange],
	);

	const handleResetFilters = useCallback(() => {
		onFiltersChange({
			...filters,
			period: "30d",
			skill: "all",
			mode: defaultMode,
			classId: "",
			studentId: "",
		});
	}, [filters, onFiltersChange, defaultMode]);

	const handleToggleExpand = useCallback((key: string) => {
		setExpandedKeys((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}, []);

	const handleSelectChartItem = useCallback((key: string) => {
		setExpandedKeys((prev) => {
			if (prev.has(key)) return prev;
			const next = new Set(prev);
			next.add(key);
			return next;
		});
		if (typeof document === "undefined") return;
		const prefersReduced =
			typeof window !== "undefined" &&
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const target =
			document.getElementById(`stats-detail-anchor-${key}`) ??
			document.getElementById(`stats-detail-mobile-anchor-${key}`);
		if (target && typeof target.scrollIntoView === "function") {
			target.scrollIntoView({
				block: "nearest",
				behavior: prefersReduced ? "auto" : "smooth",
			});
		}
	}, []);

	const showAttentionBlock =
		(scope.kind === "class" || scope.kind === "org") &&
		filters.studentId === "";
	const showStudentColumn =
		scope.kind !== "student" && filters.studentId === "";

	const filterSummaryText = [
		PERIOD_LABELS[filters.period],
		filters.skill !== "all" ? SKILL_LABELS[filters.skill] : null,
		filters.mode !== defaultMode ? modeLabels[filters.mode] : null,
	]
		.filter(Boolean)
		.join(" · ");

	const liveRegionText = useMemo(() => {
		if (!data) return "";
		if (data.summary.totalQuestions === 0) {
			return "Không có câu hỏi tự chấm nào trong phạm vi đã chọn.";
		}
		return `Hiển thị ${fmtViInt(data.items.length)} dạng bài, tổng ${fmtViInt(data.summary.totalQuestions)} câu đã làm, tỉ lệ đúng ${fmtViPct(data.summary.overallAccuracyRate)}%.`;
	}, [data]);

	const setSort = (next: QuestionTypeStatsSort) =>
		updateFilters({ sortBy: next });
	const setMetric = (next: QuestionTypeStatsMetric) =>
		updateFilters({ metric: next });

	const errorStatus = isHttpError(error) ? error.status : 0;
	const hasAnyReliableItem = Boolean(
		data?.items.some((item) => item.isReliable),
	);

	return (
		<section
			data-testid="stats-dashboard"
			data-scope={scope.kind}
			className="min-w-0 space-y-5"
		>
			{/* Đúng 1 vùng aria-live="polite" duy nhất */}
			<div
				aria-live="polite"
				data-testid="stats-live-region"
				className="sr-only"
			>
				{liveRegionText}
			</div>

			{/* Tầng 1: Thanh bộ lọc (gập mặc định dưới lg) */}
			<Card data-testid="stats-filter-card" className="p-4 sm:p-5">
				<div className="flex items-center justify-between gap-2 lg:hidden">
					<button
						type="button"
						aria-expanded={filtersOpen}
						aria-controls="stats-filter-panel"
						data-testid="stats-filter-toggle"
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
							<span className="truncate text-muted-foreground text-xs">
								{filterSummaryText}
							</span>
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
					id="stats-filter-panel"
					className={cn(
						"space-y-3",
						!filtersOpen ? "hidden lg:block" : "mt-3 block lg:mt-0",
					)}
				>
					<div className="flex flex-wrap items-start gap-4">
						<div className="flex flex-col gap-1.5">
							<span className="font-medium text-muted-foreground text-xs">
								Khoảng thời gian
							</span>
							<div data-testid="stats-filter-period">
								<ChipFilter
									ariaLabel="Khoảng thời gian"
									options={periodOptions}
									value={PERIOD_LABELS[filters.period]}
									onChange={(label) => {
										const next = QUESTION_TYPE_STATS_PERIODS.find(
											(val) => PERIOD_LABELS[val] === label,
										);
										if (next) updateFilters({ period: next });
									}}
								/>
							</div>
						</div>

						<div className="flex flex-col gap-1.5">
							<span className="font-medium text-muted-foreground text-xs">
								Nguồn bài
							</span>
							<div data-testid="stats-filter-mode">
								<ChipFilter
									ariaLabel="Nguồn bài"
									options={modeOptions}
									value={modeLabels[filters.mode]}
									onChange={(label) => {
										const next = modeOrder.find(
											(val) => modeLabels[val] === label,
										);
										if (next) updateFilters({ mode: next });
									}}
								/>
							</div>
						</div>

						{canReset && (
							<div className="flex items-end lg:ml-auto lg:self-end">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									data-testid="stats-filter-reset"
									onClick={handleResetFilters}
								>
									Xóa bộ lọc
								</Button>
							</div>
						)}
					</div>

					<div className="flex flex-wrap items-end gap-4">
						<div className="flex flex-col gap-1.5">
							<span className="font-medium text-muted-foreground text-xs">
								Kỹ năng
							</span>
							<div data-testid="stats-filter-skill">
								<ChipFilter
									ariaLabel="Kỹ năng"
									options={skillOptions}
									value={SKILL_LABELS[filters.skill]}
									counts={skillChipCounts}
									onChange={(label) => {
										const next = QUESTION_TYPE_STATS_SKILL_FILTERS.find(
											(val) => SKILL_LABELS[val] === label,
										);
										if (next) updateFilters({ skill: next });
									}}
								/>
							</div>
						</div>

						{includeClassId && (
							<div className="flex w-full flex-col gap-1.5 sm:w-56">
								<label
									htmlFor="stats-filter-class-select"
									className="font-medium text-muted-foreground text-xs"
								>
									Lớp học
								</label>
								<Select
									id="stats-filter-class-select"
									data-testid="stats-filter-class"
									value={filters.classId}
									onChange={(e) => updateFilters({ classId: e.target.value })}
								>
									<option value="">Tất cả lớp</option>
									{classes.map((cls) => (
										<option key={cls.id} value={cls.id}>
											{cls.status === "paused"
												? `${cls.name} · Tạm dừng`
												: cls.name}
										</option>
									))}
								</Select>
							</div>
						)}

						{includeStudentId && (
							<div className="flex w-full flex-col gap-1.5 sm:w-56">
								<label
									htmlFor="stats-filter-student-select"
									className="font-medium text-muted-foreground text-xs"
								>
									Học viên
								</label>
								<Select
									id="stats-filter-student-select"
									data-testid="stats-filter-student"
									value={filters.studentId}
									onChange={(e) => updateFilters({ studentId: e.target.value })}
								>
									<option value="">
										{scope.kind === "class"
											? "Tất cả học viên trong lớp"
											: "Tất cả học viên"}
									</option>
									{students.map((st) => (
										<option key={st.id} value={st.id}>
											{st.name}
										</option>
									))}
								</Select>
							</div>
						)}
					</div>

					{scope.kind === "class" && filters.mode !== "assignment" && (
						<p className="flex items-start gap-1.5 text-muted-foreground text-xs">
							<Info
								aria-hidden="true"
								className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
							/>
							<span>
								Đang bao gồm lượt tự luyện của các học viên đang học (active)
								trong lớp; học viên đã mời hoặc rời lớp không được tính.
							</span>
						</p>
					)}
				</div>
			</Card>

			{/* Loading lần đầu */}
			{isPending && !data && <StatsLoadingSkeleton />}

			{/* Lỗi fetch */}
			{error && !data && (
				<div
					role="alert"
					data-testid="stats-error-state"
					className={cn(
						"flex flex-col items-start gap-3 rounded-xl border p-5 text-foreground",
						errorStatus === 403 || errorStatus === 404
							? "border-border bg-muted/40"
							: "border-destructive/40 bg-destructive-soft/50",
					)}
				>
					<div className="flex items-start gap-2.5">
						<AlertCircle
							aria-hidden="true"
							className={cn(
								"mt-0.5 size-5 shrink-0",
								errorStatus === 403 || errorStatus === 404
									? "text-muted-foreground"
									: "text-destructive",
							)}
						/>
						<div className="space-y-1">
							<p className="font-semibold text-sm">
								{errorStatus === 401
									? "Phiên đăng nhập đã hết hạn"
									: errorStatus === 403
										? "Bạn không có quyền xem thống kê này."
										: errorStatus === 404
											? "Không tìm thấy học viên hoặc lớp học."
											: "Không tải được thống kê dạng bài"}
							</p>
							{errorStatus !== 403 &&
								errorStatus !== 404 &&
								errorStatus !== 401 && (
									<p className="text-muted-foreground text-xs">
										Vui lòng kiểm tra kết nối mạng và thử tải lại.
									</p>
								)}
						</div>
					</div>
					{errorStatus !== 403 &&
						errorStatus !== 404 &&
						errorStatus !== 401 && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="stats-retry-btn"
								onClick={() => {
									void refetch();
								}}
							>
								Thử lại
							</Button>
						)}
				</div>
			)}

			{/* Nội dung chính */}
			{data && (
				<div
					className={cn(
						"space-y-5 transition-opacity duration-150",
						isFetching && "pointer-events-none opacity-60",
					)}
				>
					{/* Banner đạt trần 500 bài */}
					{data.truncated && (
						<div
							data-testid="stats-cap-banner"
							className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/60 px-4 py-3 text-foreground text-sm"
						>
							<Info
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-muted-foreground"
							/>
							<p>
								Đang thống kê trên {fmtViInt(data.scanLimit)} bài làm gần nhất
								để đảm bảo tốc độ tải. Thu hẹp khoảng thời gian hoặc lọc theo
								lớp/kỹ năng để xem đầy đủ hơn.
							</p>
						</div>
					)}

					{/* Banner mẫu nhỏ < 5 câu */}
					{data.summary.totalQuestions > 0 &&
						data.summary.totalQuestions < 5 && (
							<div
								data-testid="stats-low-sample-banner"
								className="flex items-start gap-2.5 rounded-xl border border-warn/50 bg-warn-soft px-4 py-3 text-foreground text-sm"
							>
								<AlertTriangle
									aria-hidden="true"
									className="mt-0.5 size-4 shrink-0 text-warn"
								/>
								<p>
									Dữ liệu mẫu còn ít ({fmtViInt(data.summary.totalQuestions)}{" "}
									câu). Kết quả dưới 5 câu mỗi dạng chỉ mang tính tham khảo —
									hãy giao thêm bài luyện để đánh giá chính xác.
								</p>
							</div>
						)}

					{/* Tầng 2: Hàng 4 KPI */}
					<div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-4 min-[360px]:grid-cols-2">
						<Card
							data-testid="stats-kpi-total-questions"
							className="p-4 sm:p-5"
						>
							<div className="break-words font-semibold text-2xl text-foreground tabular-nums tracking-tight">
								{fmtViInt(data.summary.totalQuestions)}
							</div>
							<div className="text-muted-foreground text-sm">
								Tổng câu đã làm
							</div>
							<div className="mt-1 text-muted-foreground text-xs tabular-nums">
								{data.summary.totalQuestions === 0
									? "0 bài làm"
									: `${fmtViInt(data.summary.totalAttempts)} bài làm · ${fmtViInt(data.items.length)} dạng bài${data.truncated ? "*" : ""}`}
							</div>
						</Card>

						<Card data-testid="stats-kpi-accuracy" className="p-4 sm:p-5">
							<div className="break-words font-semibold text-2xl text-foreground tabular-nums tracking-tight">
								{data.summary.totalQuestions === 0
									? "—"
									: `${fmtViPct(data.summary.overallAccuracyRate)}%`}
							</div>
							<div className="text-muted-foreground text-sm">Tỉ lệ đúng</div>
							<div className="mt-1 space-y-0.5 text-muted-foreground text-xs tabular-nums">
								{data.summary.totalQuestions === 0 ? (
									<p>Chưa có dữ liệu</p>
								) : (
									<>
										<p>
											{fmtViInt(data.summary.correctCount)} đúng ·{" "}
											{fmtViInt(data.summary.wrongCount)} sai ·{" "}
											{fmtViInt(data.summary.skippedCount)} trống
										</p>
										{(() => {
											const level = accuracyLevelInfo(
												data.summary.overallAccuracyRate,
											);
											return (
												<p className="inline-flex items-center gap-1.5 text-foreground">
													<span
														aria-hidden="true"
														className={cn(
															"size-1.5 rounded-full",
															level.dotClass,
														)}
													/>
													<span>
														{level.label}
														{data.summary.totalQuestions < 5
															? " (mẫu nhỏ)"
															: ""}
													</span>
												</p>
											);
										})()}
									</>
								)}
							</div>
						</Card>

						<Card data-testid="stats-kpi-top-weakness" className="p-4 sm:p-5">
							{data.summary.totalQuestions === 0 ? (
								<>
									<div className="break-words font-semibold text-2xl text-foreground tracking-tight">
										—
									</div>
									<div className="text-muted-foreground text-sm">
										Dạng sai nhiều nhất
									</div>
									<div className="mt-1 text-muted-foreground text-xs">
										Chưa có dữ liệu
									</div>
								</>
							) : data.summary.incorrectCount === 0 ||
								!data.summary.topWeakness ? (
								<>
									<div className="break-words font-semibold text-foreground text-lg tracking-tight sm:text-xl">
										Không có lỗi
									</div>
									<div className="text-muted-foreground text-sm">
										Dạng sai nhiều nhất
									</div>
									<div className="mt-1 inline-flex items-center gap-1.5 text-foreground text-xs">
										<span
											aria-hidden="true"
											className="size-1.5 rounded-full bg-success"
										/>
										100% chính xác
									</div>
								</>
							) : (
								<>
									<div
										title={data.summary.topWeakness.label}
										className="line-clamp-2 font-semibold text-base text-foreground leading-snug sm:text-lg"
									>
										{data.summary.topWeakness.label}
									</div>
									<div className="mt-0.5 text-muted-foreground text-sm">
										Dạng sai nhiều nhất
										{filters.skill === "all"
											? ` · ${data.summary.topWeakness.skillLabel}`
											: ""}
									</div>
									<div className="mt-1 space-y-0.5 text-muted-foreground text-xs tabular-nums">
										<p>
											{fmtViInt(data.summary.topWeakness.incorrectCount)} chưa
											đúng ({fmtViPct(data.summary.topWeakness.errorRate)}%)
										</p>
										<p>
											{fmtViInt(data.summary.topWeakness.wrongCount)} sai ·{" "}
											{fmtViInt(data.summary.topWeakness.skippedCount)} bỏ trống
										</p>
									</div>
								</>
							)}
						</Card>

						<Card data-testid="stats-kpi-priority" className="p-4 sm:p-5">
							{data.summary.totalQuestions === 0 ? (
								<>
									<div className="break-words font-semibold text-2xl text-foreground tracking-tight">
										—
									</div>
									<div className="text-muted-foreground text-sm">
										Mức cần ưu tiên
									</div>
									<div className="mt-1 text-muted-foreground text-xs">
										Chưa có dữ liệu
									</div>
								</>
							) : !hasAnyReliableItem ? (
								<>
									<div className="break-words font-semibold text-foreground text-lg tracking-tight sm:text-xl">
										Chưa đủ mẫu
									</div>
									<div className="text-muted-foreground text-sm">
										Mức cần ưu tiên
									</div>
									<div className="mt-1 space-y-0.5 text-muted-foreground text-xs">
										<p>Cần ≥ 5 câu mỗi dạng</p>
										{showAttentionBlock && (
											<p className="font-medium text-foreground tabular-nums">
												{fmtViInt(data.summary.atRiskStudentCount)} HV cần hỗ
												trợ sớm
											</p>
										)}
									</div>
								</>
							) : (
								<>
									<div
										className={cn(
											"break-words font-semibold text-2xl tabular-nums tracking-tight",
											data.summary.urgentTypeCount > 0
												? "text-destructive"
												: "text-foreground",
										)}
									>
										{fmtViInt(data.summary.urgentTypeCount)} dạng
									</div>
									<div className="text-muted-foreground text-sm">
										Mức cần ưu tiên
									</div>
									<div className="mt-1 space-y-0.5 text-muted-foreground text-xs tabular-nums">
										<p>
											{data.summary.urgentTypeCount === 0 &&
											data.summary.watchTypeCount === 0
												? "Đang ổn định"
												: `${fmtViInt(data.summary.urgentTypeCount)} cần ôn ngay · ${fmtViInt(data.summary.watchTypeCount)} theo dõi`}
										</p>
										{showAttentionBlock && (
											<p className="font-medium text-foreground">
												{fmtViInt(data.summary.atRiskStudentCount)} HV cần hỗ
												trợ sớm
											</p>
										)}
									</div>
								</>
							)}
						</Card>
					</div>

					{/* Empty state (0 câu hỏi) */}
					{data.summary.totalQuestions === 0 ? (
						<Card
							data-testid="stats-empty-state"
							className="flex flex-col items-center justify-center gap-3 py-12 text-center"
						>
							<BarChart3
								aria-hidden="true"
								className="size-8 text-muted-foreground"
							/>
							{canReset ? (
								<>
									<div className="space-y-1">
										<h2 className="font-semibold text-base text-foreground">
											Không có bài làm phù hợp bộ lọc
										</h2>
										<p className="max-w-md text-muted-foreground text-sm">
											Thử nới rộng khoảng thời gian hoặc đổi kỹ năng/nguồn bài.
										</p>
									</div>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={handleResetFilters}
									>
										Xóa bộ lọc
									</Button>
								</>
							) : (
								<>
									<div className="space-y-1">
										<h2 className="font-semibold text-base text-foreground">
											Chưa có dữ liệu bài tự chấm
										</h2>
										<p className="max-w-md text-muted-foreground text-sm">
											Thống kê hiển thị sau khi học viên nộp bài Reading,
											Listening, Grammar hoặc Vocabulary tự chấm. (Writing,
											Speaking tự luận và Shadowing không tính tại đây.)
										</p>
									</div>
									<Link
										to="/assignments"
										search={{ view: "bank" }}
										className={buttonVariants({
											variant: "outline",
											size: "sm",
										})}
									>
										Mở ngân hàng bài tập
									</Link>
								</>
							)}
						</Card>
					) : (
						<>
							{/* Banner 0 lỗi */}
							{data.summary.incorrectCount === 0 && (
								<div
									data-testid="stats-zero-errors-banner"
									className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/40 bg-success-soft px-4 py-3 text-foreground text-sm"
								>
									<div className="flex items-start gap-2.5">
										<CheckCircle2
											aria-hidden="true"
											className="mt-0.5 size-4 shrink-0 text-success"
										/>
										<p>
											Xuất sắc — không có câu sai hoặc bỏ trống nào trong{" "}
											{PERIOD_WINDOW_DESCRIPTIONS[filters.period]}. Học viên
											đang nắm chắc toàn bộ{" "}
											{fmtViInt(data.summary.totalQuestions)} câu ở{" "}
											{fmtViInt(data.items.length)} dạng bài đã làm.
											{data.summary.totalQuestions < 5
												? " (Lưu ý: mẫu dữ liệu còn ít dưới 5 câu.)"
												: ""}
										</p>
									</div>
									<Link
										to="/assignments"
										search={{ view: "bank" }}
										className={buttonVariants({
											variant: "outline",
											size: "sm",
										})}
									>
										Giao bài nâng độ khó
									</Link>
								</div>
							)}

							{/* Tầng 3: Card Biểu đồ Horizontal Stacked Bar */}
							<section
								data-testid="stats-chart-card"
								aria-labelledby="stats-chart-heading"
								className="min-w-0"
							>
								<Card className="space-y-4 p-4 sm:p-5">
									<div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
										<div className="flex items-center gap-2">
											<h2
												id="stats-chart-heading"
												className="font-semibold text-base text-foreground tracking-tight sm:text-lg"
											>
												Tỉ lệ đúng/sai theo dạng bài
											</h2>
											{isFetching && (
												<Loader2
													aria-hidden="true"
													className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
												/>
											)}
										</div>

										<div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
											{/* biome-ignore lint/a11y/useSemanticElements: role="group" + aria-label theo pattern ChipFilter */}
											<div
												role="group"
												aria-label="Sắp xếp dạng bài"
												className="inline-flex w-full rounded-lg bg-muted p-1 sm:w-auto"
											>
												<button
													type="button"
													aria-pressed={filters.sortBy === "incorrect_desc"}
													data-testid="stats-sort-incorrect-desc"
													onClick={() => setSort("incorrect_desc")}
													className={cn(
														"min-h-10 flex-1 whitespace-nowrap rounded-md px-3 font-medium text-xs outline-none transition-[color,background-color,box-shadow] sm:min-h-8 sm:flex-none",
														"focus-visible:ring-[3px] focus-visible:ring-ring/50",
														filters.sortBy === "incorrect_desc"
															? "bg-background text-foreground shadow-sm"
															: "text-muted-foreground hover:text-foreground",
													)}
												>
													Sai nhiều nhất
												</button>
												<button
													type="button"
													aria-pressed={filters.sortBy === "error_rate_desc"}
													data-testid="stats-sort-error-rate-desc"
													onClick={() => setSort("error_rate_desc")}
													className={cn(
														"min-h-10 flex-1 whitespace-nowrap rounded-md px-3 font-medium text-xs outline-none transition-[color,background-color,box-shadow] sm:min-h-8 sm:flex-none",
														"focus-visible:ring-[3px] focus-visible:ring-ring/50",
														filters.sortBy === "error_rate_desc"
															? "bg-background text-foreground shadow-sm"
															: "text-muted-foreground hover:text-foreground",
													)}
												>
													Tỉ lệ sai cao nhất
												</button>
											</div>

											{/* biome-ignore lint/a11y/useSemanticElements: role="group" + aria-label theo pattern ChipFilter */}
											<div
												role="group"
												aria-label="Đơn vị hiển thị biểu đồ"
												className="inline-flex w-full rounded-lg bg-muted p-1 sm:w-auto"
											>
												<button
													type="button"
													aria-pressed={filters.metric === "count"}
													data-testid="stats-metric-count"
													onClick={() => setMetric("count")}
													className={cn(
														"min-h-10 flex-1 whitespace-nowrap rounded-md px-3 font-medium text-xs outline-none transition-[color,background-color,box-shadow] sm:min-h-8 sm:flex-none",
														"focus-visible:ring-[3px] focus-visible:ring-ring/50",
														filters.metric === "count"
															? "bg-background text-foreground shadow-sm"
															: "text-muted-foreground hover:text-foreground",
													)}
												>
													Số câu
												</button>
												<button
													type="button"
													aria-pressed={filters.metric === "percent"}
													data-testid="stats-metric-percent"
													onClick={() => setMetric("percent")}
													className={cn(
														"min-h-10 flex-1 whitespace-nowrap rounded-md px-3 font-medium text-xs outline-none transition-[color,background-color,box-shadow] sm:min-h-8 sm:flex-none",
														"focus-visible:ring-[3px] focus-visible:ring-ring/50",
														filters.metric === "percent"
															? "bg-background text-foreground shadow-sm"
															: "text-muted-foreground hover:text-foreground",
													)}
												>
													Tỉ lệ %
												</button>
											</div>
										</div>
									</div>

									<Suspense fallback={<ChartSkeleton />}>
										<LazyQuestionTypeAccuracyChart
											items={data.items}
											metric={filters.metric}
											sortBy={filters.sortBy}
											period={filters.period}
											activeSkill={filters.skill}
											onSelectItem={handleSelectChartItem}
										/>
									</Suspense>
								</Card>
							</section>

							{/* Tầng 4: Nhận định nhanh & Học viên cần hỗ trợ sớm */}
							<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
								<StatsInsightsPanel
									insights={data.insights}
									activeSkill={filters.skill}
									className={
										showAttentionBlock ? "lg:col-span-7" : "lg:col-span-12"
									}
								/>
								{showAttentionBlock && (
									<StatsAttentionStudents
										scopeKind={scope.kind === "class" ? "class" : "org"}
										students={data.atRiskStudents}
										totalCount={data.summary.atRiskStudentCount}
										filters={filters}
										onFilterStudent={
											scope.kind === "class"
												? (studentId) => updateFilters({ studentId })
												: undefined
										}
										className="lg:col-span-5"
									/>
								)}
							</div>

							{/* Tầng 5: Bảng chi tiết desktop / Card list mobile */}
							<QuestionTypeStatsDetail
								items={data.items}
								activeSkill={filters.skill}
								expandedKeys={expandedKeys}
								onToggleExpand={handleToggleExpand}
								showStudentColumn={showStudentColumn}
								returnSource={returnSource}
								scopeClassId={
									scope.kind === "class" ? scope.classId : undefined
								}
							/>

							{data.excludedAttempts.corrupt > 0 && (
								<p className="text-muted-foreground text-xs">
									Lưu ý: bỏ qua {fmtViInt(data.excludedAttempts.corrupt)} bản
									ghi lịch sử lỗi định dạng.
								</p>
							)}
						</>
					)}
				</div>
			)}
		</section>
	);
}
