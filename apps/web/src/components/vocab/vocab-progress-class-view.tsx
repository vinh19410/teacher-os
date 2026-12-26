import type { VocabProgressOverviewStudent } from "@teacher-os/api/contracts";
import {
	ArrowDown,
	ArrowUp,
	ArrowUpDown,
	Check,
	Search,
	Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Input, Select } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/mock-data";
import {
	ActivityBarChart,
	ActivitySparkline,
	MasteryBar,
	MasteryLegend,
	ProgressStatusBadge,
} from "./vocab-progress-charts";
import {
	computeClassSummary,
	computeStudentMetrics,
	filterAndSortStudentRows,
	formatPct,
	formatRelativeDayVN,
	type StudentProgressRow,
	type VocabProgressFilter,
	type VocabProgressRange,
	type VocabProgressSortDir,
	type VocabProgressSortKey,
} from "./vocab-progress-helpers";

const DESKTOP_MQ = "(min-width: 768px)";

function getInitialDesktop(): boolean {
	if (
		typeof window === "undefined" ||
		typeof window.matchMedia !== "function"
	) {
		return true;
	}
	return window.matchMedia(DESKTOP_MQ).matches;
}

function useIsDesktop(): boolean {
	const [isDesktop, setIsDesktop] = useState<boolean>(getInitialDesktop);
	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function"
		) {
			return undefined;
		}
		const mql = window.matchMedia(DESKTOP_MQ);
		const update = () => setIsDesktop(mql.matches);
		update();
		mql.addEventListener("change", update);
		return () => mql.removeEventListener("change", update);
	}, []);
	return isDesktop;
}

const FILTER_LABELS: Record<VocabProgressFilter, string> = {
	all: "Tất cả",
	attention: "Cần chú ý",
	danger: "Ngừng học",
	idle: "Chưa bắt đầu",
};

const LABEL_TO_FILTER: Record<string, VocabProgressFilter> = {
	"Tất cả": "all",
	"Cần chú ý": "attention",
	"Ngừng học": "danger",
	"Chưa bắt đầu": "idle",
};

const SORTABLE_COLUMNS: ReadonlyArray<{
	key: VocabProgressSortKey;
	label: string;
	alignRight?: boolean;
}> = [
	{ key: "name", label: "Học viên" },
	{ key: "status", label: "Trạng thái" },
	{ key: "mastery", label: "Mức độ ghi nhớ" },
	{ key: "act", label: "Hoạt động 7 ngày" },
	{ key: "due", label: "Đến hạn", alignRight: true },
	{ key: "acc", label: "Đúng", alignRight: true },
	{ key: "last", label: "Học gần nhất", alignRight: true },
];

export function VocabProgressClassView({
	students,
	isUnassignedScope = false,
	range,
	todayISO,
	filter,
	query,
	sort,
	onFilterChange,
	onQueryChange,
	onResetFilters,
	onSortChange,
	onOpenStudent,
}: {
	students: readonly VocabProgressOverviewStudent[];
	isUnassignedScope?: boolean;
	range: VocabProgressRange;
	todayISO: string;
	filter: VocabProgressFilter;
	query: string;
	sort: { key: VocabProgressSortKey; dir: VocabProgressSortDir };
	onFilterChange: (next: VocabProgressFilter) => void;
	onQueryChange: (next: string) => void;
	onResetFilters: () => void;
	onSortChange: (key: VocabProgressSortKey) => void;
	onOpenStudent: (studentId: string) => void;
}) {
	const isDesktop = useIsDesktop();
	const [searchDraft, setSearchDraft] = useState(query);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const filtersRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		setSearchDraft((prev) => (prev.trim() === query ? prev : query));
	}, [query]);

	useEffect(() => {
		if (searchDraft.trim() === query) return undefined;
		const timer = window.setTimeout(() => {
			onQueryChange(searchDraft);
		}, 300);
		return () => window.clearTimeout(timer);
	}, [searchDraft, query, onQueryChange]);

	const rows = useMemo<StudentProgressRow[]>(
		() =>
			students.map((student) => ({
				student,
				metrics: computeStudentMetrics(student, range, todayISO),
			})),
		[students, range, todayISO],
	);

	const summary = useMemo(
		() => computeClassSummary(rows, range),
		[rows, range],
	);

	const counts = useMemo(() => {
		let attention = 0;
		let danger = 0;
		let idle = 0;
		for (const r of rows) {
			if (r.metrics.status === "warn" || r.metrics.status === "danger") {
				attention += 1;
			}
			if (r.metrics.status === "danger") danger += 1;
			if (r.metrics.status === "idle") idle += 1;
		}
		return { all: rows.length, attention, danger, idle };
	}, [rows]);

	const chipOptions = useMemo(() => {
		const opts = ["Tất cả", "Cần chú ý", "Ngừng học"];
		if (counts.idle > 0 || filter === "idle") {
			opts.push("Chưa bắt đầu");
		}
		return opts;
	}, [counts.idle, filter]);

	const chipCounts = useMemo(
		() => ({
			"Tất cả": counts.all,
			"Cần chú ý": counts.attention,
			"Ngừng học": counts.danger,
			"Chưa bắt đầu": counts.idle,
		}),
		[counts],
	);

	const filteredRows = useMemo(
		() => filterAndSortStudentRows(rows, filter, searchDraft, sort),
		[rows, filter, searchDraft, sort],
	);

	if (students.length === 0) {
		return (
			<Card className="mt-6 min-w-0">
				<div className="grid grid-cols-1 justify-items-center gap-2 px-6 py-10 text-center">
					<Users aria-hidden="true" className="size-7 text-muted-foreground" />
					<h3 className="mt-2 font-semibold text-base">
						{isUnassignedScope
							? "Chưa có học viên ngoài lớp"
							: "Lớp chưa có học viên"}
					</h3>
					<p className="max-w-[46ch] text-muted-foreground text-sm">
						{isUnassignedScope
							? "Tất cả học viên hiện tại đều đã được xếp lớp, hoặc chưa có học viên nào được gợi ý bộ từ riêng."
							: "Khi học viên được thêm vào lớp và nhận bộ từ, tiến độ học từ vựng của họ sẽ hiện ở đây."}
					</p>
				</div>
			</Card>
		);
	}

	const accTone =
		summary.acc === null
			? ""
			: summary.acc < 0.6
				? "text-destructive"
				: summary.acc < 0.75
					? "text-warn"
					: "";

	const activeRatio =
		summary.totalStudents > 0 ? summary.activeCount / summary.totalStudents : 0;

	return (
		<>
			{/* 4 KPI cards */}
			<div className="mt-6 grid grid-cols-1 gap-3 lg:grid-cols-4 min-[360px]:grid-cols-2">
				<Card
					data-testid="vocab-progress-kpi-active"
					className="min-w-0 px-5 py-4"
				>
					<div className="font-medium text-[13px] text-muted-foreground">
						Học viên đang học đều
					</div>
					<div className="mt-1.5 font-bold text-2xl text-foreground tabular-nums tracking-tight sm:text-3xl">
						{summary.activeCount}
						<small className="ml-1 font-medium text-muted-foreground text-sm tracking-normal">
							/ {summary.totalStudents}
						</small>
					</div>
					<div
						aria-hidden="true"
						className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
					>
						<div
							className="h-full origin-left rounded-full bg-foreground transition-transform duration-150"
							style={{ transform: `scaleX(${activeRatio})` }}
						/>
					</div>
					<div className="mt-1.5 text-[13px] text-muted-foreground">
						Có học trong 5 ngày gần nhất
					</div>
				</Card>

				<Card
					data-testid="vocab-progress-kpi-due"
					className="min-w-0 px-5 py-4"
				>
					<div className="font-medium text-[13px] text-muted-foreground">
						Từ đến hạn ôn hôm nay
					</div>
					<div className="mt-1.5 font-bold text-2xl text-foreground tabular-nums tracking-tight sm:text-3xl">
						{summary.due.toLocaleString("vi-VN")}
					</div>
					<div className="mt-1.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
						{summary.backlogStudents > 0 ? (
							<>
								<span
									aria-hidden="true"
									className="size-1.5 shrink-0 rounded-full bg-warn"
								/>
								<span className="text-foreground">
									{summary.backlogStudents} học viên tồn đọng trên 20 từ
								</span>
							</>
						) : (
							"Không ai tồn đọng quá 20 từ"
						)}
					</div>
				</Card>

				<Card
					data-testid="vocab-progress-kpi-acc"
					className="min-w-0 px-5 py-4"
				>
					<div className="font-medium text-[13px] text-muted-foreground">
						Tỉ lệ trả lời đúng · {range} ngày
					</div>
					<div
						className={cn(
							"mt-1.5 font-bold text-2xl text-foreground tabular-nums tracking-tight sm:text-3xl",
							accTone,
						)}
					>
						{formatPct(summary.acc)}
					</div>
					<div className="mt-1.5 text-[13px] text-muted-foreground tabular-nums">
						{summary.sessions > 0
							? `${summary.correct.toLocaleString("vi-VN")} / ${summary.sessions.toLocaleString("vi-VN")} lượt ôn`
							: "Chưa có lượt ôn"}
					</div>
				</Card>

				<Card
					data-testid="vocab-progress-kpi-mastery"
					className="min-w-0 px-5 py-4"
				>
					<div className="font-medium text-[13px] text-muted-foreground">
						Từ đã nhớ vững (cấp 4–5)
					</div>
					<div className="mt-1.5 font-bold text-2xl text-foreground tabular-nums tracking-tight sm:text-3xl">
						{formatPct(summary.strongPct)}
					</div>
					<div className="mt-1.5 text-[13px] text-muted-foreground tabular-nums">
						{summary.strong.toLocaleString("vi-VN")} /{" "}
						{summary.totalWords.toLocaleString("vi-VN")} từ được giao
					</div>
				</Card>
			</div>

			{/* 2-col overview */}
			<div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
				<Card className="min-w-0 p-4 sm:p-6">
					<div className="flex flex-wrap items-start justify-between gap-2">
						<div>
							<h2 className="font-semibold text-base tracking-tight">
								Hoạt động của lớp
							</h2>
							<p className="mt-0.5 text-muted-foreground text-sm">
								Tổng lượt ôn mỗi ngày · {range} ngày gần nhất
							</p>
						</div>
						<div
							aria-hidden="true"
							className="flex flex-wrap items-center gap-4 text-muted-foreground text-xs"
						>
							<span className="inline-flex items-center gap-1.5">
								<span className="size-2.5 rounded-[3px] bg-vocab-chart-total" />
								Lượt ôn
							</span>
							<span className="inline-flex items-center gap-1.5">
								<span className="size-2.5 rounded-[3px] bg-foreground" />
								Trả lời đúng
							</span>
						</div>
					</div>

					<ActivityBarChart series={summary.series} title="Hoạt động của lớp" />

					<div className="mt-6">
						<h2 className="font-semibold text-base tracking-tight">
							Mức độ ghi nhớ của cả lớp
						</h2>
						<p className="mt-0.5 text-muted-foreground text-sm">
							Từ cấp 1 (mới nhớ) đến cấp 5 (nhớ lâu)
						</p>
						<div className="mt-3">
							<MasteryBar
								levels={summary.levels}
								stateNew={summary.stateNew}
								total={summary.totalWords}
								big
							/>
						</div>
						<MasteryLegend
							levels={summary.levels}
							stateNew={summary.stateNew}
						/>
					</div>
				</Card>

				<Card className="min-w-0 p-4 sm:p-6">
					<h2 className="font-semibold text-base tracking-tight">Cần chú ý</h2>
					<p className="mt-0.5 text-muted-foreground text-sm">
						{summary.attention.length > 0
							? `${summary.attention.length} học viên đang chậm lại hoặc ngừng học`
							: "Cả lớp đang theo kịp"}
					</p>

					{summary.attention.length > 0 ? (
						<>
							<ul className="mt-4 grid grid-cols-1 gap-0.5">
								{summary.attention.slice(0, 5).map(({ student, metrics }) => (
									<li key={student.studentId} className="min-w-0">
										<button
											type="button"
											data-testid={`vocab-progress-attention-${student.studentId}`}
											onClick={() => onOpenStudent(student.studentId)}
											className="flex min-h-[52px] w-full min-w-0 items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
										>
											<Avatar text={initials(student.name)} size="sm" />
											<span className="min-w-0 flex-1">
												<span className="block truncate font-medium text-foreground text-sm">
													{student.name}
												</span>
												<span className="block truncate text-[13px] text-muted-foreground">
													{metrics.reasons.join(" · ")}
												</span>
											</span>
											<ProgressStatusBadge status={metrics.status} />
										</button>
									</li>
								))}
							</ul>
							{summary.attention.length > 5 ? (
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="mt-2"
									onClick={() => {
										onFilterChange("attention");
										filtersRef.current?.scrollIntoView({
											behavior: "smooth",
											block: "center",
										});
									}}
								>
									Xem tất cả {summary.attention.length} học viên
								</Button>
							) : null}
						</>
					) : (
						<div className="mt-4 flex min-w-0 items-center gap-2.5 rounded-lg bg-success-soft p-4 text-foreground text-sm">
							<Check
								aria-hidden="true"
								className="size-4 shrink-0 text-success"
							/>
							<span className="min-w-0">
								Không có học viên nào ngừng học hay tồn đọng nhiều từ.
							</span>
						</div>
					)}
				</Card>
			</div>

			{/* Student table */}
			<Card className="mt-6 min-w-0 p-4 sm:p-6">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="min-w-0">
						<h2 className="font-semibold text-base tracking-tight">
							Học viên trong lớp
						</h2>
						<p className="mt-0.5 text-muted-foreground text-sm">
							Bấm vào tên để xem chi tiết từng bộ từ
						</p>
					</div>

					<div
						ref={filtersRef}
						className="flex w-full min-w-0 flex-wrap items-center gap-2 lg:w-auto"
					>
						<ChipFilter
							options={chipOptions}
							value={FILTER_LABELS[filter]}
							onChange={(label) => {
								const nextFilter = LABEL_TO_FILTER[label] ?? "all";
								onFilterChange(nextFilter);
							}}
							ariaLabel="Lọc theo trạng thái học viên"
							counts={chipCounts}
						/>

						<div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
							{!isDesktop && (
								<div className="min-w-0 flex-1 sm:flex-initial">
									<label
										htmlFor="vocab-progress-mobile-sort"
										className="sr-only"
									>
										Sắp xếp học viên
									</label>
									<Select
										id="vocab-progress-mobile-sort"
										data-testid="vocab-progress-mobile-sort"
										value={sort.key}
										onChange={(e) =>
											onSortChange(e.target.value as VocabProgressSortKey)
										}
										className="w-full min-w-0"
									>
										{SORTABLE_COLUMNS.map((col) => (
											<option key={col.key} value={col.key}>
												Sắp xếp: {col.label}
											</option>
										))}
									</Select>
								</div>
							)}

							<div className="relative min-w-0 flex-1 sm:w-60 sm:flex-initial">
								<Search
									aria-hidden="true"
									className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
								/>
								<Input
									ref={searchInputRef}
									id="vocab-progress-table-search"
									type="search"
									maxLength={200}
									value={searchDraft}
									onChange={(e) => setSearchDraft(e.target.value)}
									placeholder="Tìm theo tên"
									aria-label="Tìm học viên theo tên"
									className="pl-8"
								/>
							</div>
						</div>
					</div>
				</div>

				<p className="sr-only" aria-live="polite">
					Đang hiển thị {filteredRows.length} trên {rows.length} học viên
				</p>

				<div className="mt-4 border-border border-t">
					{filteredRows.length === 0 ? (
						<div className="px-4 py-10 text-center">
							<p className="font-semibold text-foreground text-sm">
								Không có học viên phù hợp
							</p>
							<p className="mt-1 text-muted-foreground text-sm">
								Thử đổi bộ lọc hoặc xóa từ khóa tìm kiếm.
							</p>
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-3"
								onClick={() => {
									setSearchDraft("");
									onResetFilters();
									searchInputRef.current?.focus();
								}}
							>
								Xóa bộ lọc
							</Button>
						</div>
					) : isDesktop ? (
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-sm">
								<thead>
									<tr>
										{SORTABLE_COLUMNS.map((col) => {
											const isSorted = sort.key === col.key;
											const ariaSort = isSorted
												? sort.dir === "asc"
													? "ascending"
													: "descending"
												: "none";
											const SortIcon = !isSorted
												? ArrowUpDown
												: sort.dir === "asc"
													? ArrowUp
													: ArrowDown;
											return (
												<th
													key={col.key}
													scope="col"
													aria-sort={ariaSort}
													className={cn(
														"whitespace-nowrap border-border border-b px-3 py-3 text-left font-medium text-muted-foreground text-xs",
														col.alignRight && "text-right",
													)}
												>
													<button
														type="button"
														onClick={() => onSortChange(col.key)}
														className={cn(
															"-mx-1.5 -my-1 inline-flex items-center gap-1 rounded-sm px-1.5 py-1 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
															isSorted && "text-foreground",
														)}
													>
														{col.label}
														<SortIcon
															aria-hidden="true"
															className={cn(
																"size-3",
																isSorted ? "opacity-100" : "opacity-50",
															)}
														/>
													</button>
												</th>
											);
										})}
									</tr>
								</thead>
								<tbody>
									{filteredRows.map(({ student, metrics }) => {
										const dueTone =
											metrics.due > 20
												? "text-destructive"
												: metrics.due > 10
													? "text-warn"
													: "text-foreground";
										const accToneRow =
											metrics.acc === null
												? "text-muted-foreground"
												: metrics.acc < 0.6
													? "text-destructive"
													: metrics.acc < 0.75
														? "text-warn"
														: "text-foreground";
										return (
											<tr
												key={student.studentId}
												className="border-border border-b transition-colors last:border-b-0 hover:bg-muted/40"
											>
												<td className="px-3 py-3 align-middle">
													<button
														type="button"
														data-testid={`vocab-progress-student-row-${student.studentId}`}
														onClick={() => onOpenStudent(student.studentId)}
														className="group -m-1 flex max-w-full items-center gap-3 rounded-md p-1 text-left focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
													>
														<Avatar text={initials(student.name)} size="sm" />
														<span className="min-w-0">
															<span className="block truncate font-medium text-foreground group-hover:underline group-hover:underline-offset-3">
																{student.name}
															</span>
															<span className="block text-muted-foreground text-xs tabular-nums">
																{student.decks.length} bộ từ · {metrics.total}{" "}
																từ
															</span>
														</span>
													</button>
												</td>
												<td className="px-3 py-3 align-middle">
													<ProgressStatusBadge status={metrics.status} />
												</td>
												<td className="min-w-[170px] px-3 py-3 align-middle">
													<MasteryBar
														levels={metrics.levels}
														stateNew={metrics.stateNew}
														total={metrics.total}
													/>
													<div className="mt-1.5 flex justify-between gap-2 text-muted-foreground text-xs tabular-nums">
														<span>
															{metrics.total > 0
																? `Vững ${formatPct(metrics.strong / metrics.total)}`
																: "Chưa có bộ từ"}
														</span>
														<span className="whitespace-nowrap">
															{metrics.learning}/{metrics.total} đã học
														</span>
													</div>
												</td>
												<td className="px-3 py-3 align-middle">
													<ActivitySparkline
														activity30Days={student.activity30Days}
													/>
												</td>
												<td className="px-3 py-3 text-right align-middle">
													<span
														className={cn(
															"font-semibold tabular-nums",
															dueTone,
														)}
													>
														{metrics.due}
													</span>
												</td>
												<td className="px-3 py-3 text-right align-middle">
													<span
														className={cn(
															"font-semibold tabular-nums",
															accToneRow,
														)}
													>
														{formatPct(metrics.acc)}
													</span>
												</td>
												<td className="px-3 py-3 text-right align-middle">
													<span
														className={cn(
															"whitespace-nowrap text-sm",
															metrics.since !== null && metrics.since >= 5
																? "font-medium text-foreground"
																: "text-muted-foreground",
														)}
													>
														{formatRelativeDayVN(metrics.since)}
													</span>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					) : (
						<ul
							data-testid="vocab-progress-mobile-list"
							className="min-w-0 divide-y divide-border"
						>
							{filteredRows.map(({ student, metrics }) => {
								const dueTone =
									metrics.due > 20
										? "text-destructive"
										: metrics.due > 10
											? "text-warn"
											: "text-foreground";
								const accToneRow =
									metrics.acc === null
										? "text-muted-foreground"
										: metrics.acc < 0.6
											? "text-destructive"
											: metrics.acc < 0.75
												? "text-warn"
												: "text-foreground";
								return (
									<li key={student.studentId} className="min-w-0 py-4">
										<div className="flex min-w-0 items-start justify-between gap-2">
											<button
												type="button"
												data-testid={`vocab-progress-student-row-${student.studentId}`}
												onClick={() => onOpenStudent(student.studentId)}
												className="group -m-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 text-left focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
											>
												<Avatar text={initials(student.name)} size="sm" />
												<span className="min-w-0 flex-1">
													<span className="block truncate font-medium text-foreground text-sm group-hover:underline">
														{student.name}
													</span>
													<span className="block text-muted-foreground text-xs tabular-nums">
														{student.decks.length} bộ từ · {metrics.total} từ
													</span>
												</span>
											</button>
											<ProgressStatusBadge status={metrics.status} />
										</div>

										<div className="mt-3">
											<MasteryBar
												levels={metrics.levels}
												stateNew={metrics.stateNew}
												total={metrics.total}
											/>
											<div className="mt-1.5 flex justify-between gap-2 text-muted-foreground text-xs tabular-nums">
												<span>
													{metrics.total > 0
														? `Vững ${formatPct(metrics.strong / metrics.total)}`
														: "Chưa có bộ từ"}
												</span>
												<span className="whitespace-nowrap">
													{metrics.learning}/{metrics.total} đã học
												</span>
											</div>
										</div>

										<div className="mt-3 grid grid-cols-2 gap-3 text-sm">
											<div>
												<div className="text-muted-foreground text-xs">
													Đến hạn hôm nay
												</div>
												<div
													className={cn("font-semibold tabular-nums", dueTone)}
												>
													{metrics.due}
												</div>
											</div>
											<div className="text-right">
												<div className="text-muted-foreground text-xs">
													Tỉ lệ đúng
												</div>
												<div
													className={cn(
														"font-semibold tabular-nums",
														accToneRow,
													)}
												>
													{formatPct(metrics.acc)}
												</div>
											</div>
											<div className="col-span-2">
												<div className="text-muted-foreground text-xs">
													Học gần nhất
												</div>
												<div className="font-medium text-foreground text-sm">
													{formatRelativeDayVN(metrics.since)}
												</div>
											</div>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</Card>
		</>
	);
}
