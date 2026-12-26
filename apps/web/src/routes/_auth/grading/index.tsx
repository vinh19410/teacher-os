import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import type { GradingQueueItemV2 } from "@teacher-os/api/contracts";
import {
	formatOverallGradeBadge,
	gradeScaleOf,
} from "@teacher-os/api/lib/ielts-band";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { skillOf } from "@/components/assignments/assignment-presets";
import { fmtDue, fmtWhen } from "@/components/assignments/assignment-status";
import { StatusTag } from "@/components/assignments/status-tag";
import { normalizeVi } from "@/components/command-search/search-index";
import {
	AiDraftStatusBadge,
	AiQuickGradeBadge,
} from "@/components/grading/ai-draft-panel";
import { HomeworkHubFrame } from "@/components/homework-hub/homework-hub-frame";
import {
	countAwaitingGrade,
	isAutoGradedItem,
	parseHubClassId,
} from "@/components/homework-hub/homework-hub-search";
import { HubClassFilter } from "@/components/homework-hub/hub-class-filter";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { DataTable } from "@/components/ui/data-table";
import { inputCls } from "@/components/ui/field";
import { PageHead } from "@/components/ui/page-head";
import { Tag } from "@/components/ui/tag";
import { useIsClassScoped } from "@/lib/class-scope";
import { cn } from "@/lib/cn";
import { AI_ENABLED } from "@/lib/features";
import { initialsFromName } from "@/lib/initials";
import { isHttpError } from "@/lib/kernel-load-state";
import { getAppQueryClient } from "@/lib/query-client";
import { reauth } from "@/lib/reauth";
import {
	createDemoGradingSample,
	DEMO_ATTEMPT_PREFIX,
	deleteDemoGradingSample,
	gradingQueueQueryKey,
	gradingQueueQueryOptions,
} from "@/lib/repos/grading";
import { useTeacherUiMode } from "@/lib/use-teacher-ui-mode";

export type GradingModeFilter = "all" | "assignment" | "practice";
export type GradingProgramFilter = "all" | "ielts" | "communication";
export type GradingSkillFilter =
	| "all"
	| "writing"
	| "speaking"
	| "reading"
	| "listening"
	| "grammar"
	| "vocabulary";
export type GradingStatusFilter = "all" | "awaiting" | "graded" | "auto";

export interface GradingSearch {
	q?: string;
	mode?: "assignment" | "practice";
	program?: "ielts" | "communication";
	skill?:
		| "writing"
		| "speaking"
		| "reading"
		| "listening"
		| "grammar"
		| "vocabulary";
	/** "all" chỉ có nghĩa trong khu Bài tập & chấm bài, nơi mặc định là chờ chấm. */
	status?: "awaiting" | "graded" | "auto" | "all";
	/** Lọc theo lớp, chỉ dùng trong khu Bài tập & chấm bài. */
	classId?: string;
}

/**
 * Chuẩn hóa search params (?q=&mode=&program=&skill=&status=) cho /grading (#383, #978).
 * Giá trị lạ hoặc mặc định rơi về `undefined` để URL chia sẻ luôn sạch.
 */
export function validateGradingSearch(input: {
	q?: string | number;
	mode?: string;
	program?: string;
	skill?: string;
	status?: string;
	classId?: unknown;
}): GradingSearch {
	const rawQ =
		typeof input.q === "string"
			? input.q
			: typeof input.q === "number"
				? String(input.q)
				: "";
	const q = rawQ.trim().length > 0 ? rawQ : undefined;
	const mode =
		input.mode === "assignment" || input.mode === "practice"
			? input.mode
			: undefined;
	const program =
		input.program === "ielts" || input.program === "communication"
			? input.program
			: undefined;
	const skill =
		input.skill === "writing" ||
		input.skill === "speaking" ||
		input.skill === "reading" ||
		input.skill === "listening" ||
		input.skill === "grammar" ||
		input.skill === "vocabulary"
			? input.skill
			: undefined;
	const status =
		input.status === "awaiting" ||
		input.status === "graded" ||
		input.status === "auto" ||
		input.status === "all"
			? input.status
			: undefined;
	const classId = parseHubClassId(input.classId);
	return {
		q,
		mode,
		...(program ? { program } : {}),
		skill,
		status,
		...(classId ? { classId } : {}),
	};
}

export const Route = createFileRoute("/_auth/grading/")({
	validateSearch: validateGradingSearch,
	loader: ({ preload }) => {
		if (preload || typeof window === "undefined") return;
		void getAppQueryClient()
			.prefetchQuery(gradingQueueQueryOptions())
			.catch(() => undefined);
	},
	component: GradingQueueRoute,
});

const MODE_FILTERS: ReadonlyArray<{
	label: string;
	id: GradingModeFilter;
}> = [
	{ label: "Tất cả", id: "all" },
	{ label: "Bài tập lớp", id: "assignment" },
	{ label: "Luyện tập", id: "practice" },
];
const MODE_OPTIONS = MODE_FILTERS.map((f) => f.label);

const PROGRAM_FILTERS: ReadonlyArray<{
	label: string;
	id: GradingProgramFilter;
}> = [
	{ label: "Tất cả", id: "all" },
	{ label: "IELTS", id: "ielts" },
	{ label: "Giao tiếp", id: "communication" },
];
const PROGRAM_OPTIONS = PROGRAM_FILTERS.map((f) => f.label);

function itemProgramOf(item: GradingQueueItemV2): "ielts" | "communication" {
	return item.classType === "communication" ? "communication" : "ielts";
}

const SKILL_FILTERS: ReadonlyArray<{
	label: string;
	id: GradingSkillFilter;
}> = [
	{ label: "Tất cả", id: "all" },
	{ label: "Writing", id: "writing" },
	{ label: "Speaking", id: "speaking" },
	{ label: "Reading", id: "reading" },
	{ label: "Listening", id: "listening" },
	{ label: "Grammar", id: "grammar" },
	{ label: "Vocabulary", id: "vocabulary" },
];
const SKILL_OPTIONS = SKILL_FILTERS.map((f) => f.label);

const STATUS_FILTERS: ReadonlyArray<{
	label: string;
	id: GradingStatusFilter;
}> = [
	{ label: "Tất cả", id: "all" },
	{ label: "Chờ chấm", id: "awaiting" },
	{ label: "Đã chấm", id: "graded" },
	{ label: "Tự chấm", id: "auto" },
];
const STATUS_OPTIONS = STATUS_FILTERS.map((f) => f.label);

const GRADE_LINK_BUTTON_CLASS =
	"inline-flex items-center whitespace-nowrap rounded-full bg-primary px-[14px] py-[6px] font-medium text-primary-foreground text-xs hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";

function filtersToSearch(
	q: string,
	mode: GradingModeFilter,
	program: GradingProgramFilter,
	skill: GradingSkillFilter,
	status: GradingStatusFilter,
): GradingSearch {
	const trimmed = q.trim();
	return {
		...(trimmed ? { q } : {}),
		...(mode !== "all" ? { mode } : {}),
		...(program !== "all" ? { program } : {}),
		...(skill !== "all" ? { skill } : {}),
		...(status !== "all" ? { status } : {}),
	};
}

/**
 * Trạng thái khi URL không ghi `status` trong khu Bài tập & chấm bài: khung
 * "Cần chấm" chỉ hiện bài chờ chấm. Link có từ trước mang bộ lọc khác mà không
 * có `status` (ví dụ `?skill=reading`) vẫn hiện mọi trạng thái như lúc được tạo.
 */
function impliedHubStatus(
	search: Pick<GradingSearch, "q" | "mode" | "program" | "skill">,
): "awaiting" | "all" {
	return search.q || search.mode || search.program || search.skill
		? "all"
		: "awaiting";
}

function hubFiltersToSearch(
	q: string,
	mode: GradingModeFilter,
	program: GradingProgramFilter,
	skill: GradingSkillFilter,
	status: GradingStatusFilter,
	classId: string | undefined,
): GradingSearch {
	const search = filtersToSearch(q, mode, program, skill, "all");
	return {
		...search,
		...(status !== impliedHubStatus(search) ? { status } : {}),
		...(classId ? { classId } : {}),
	};
}

function GradingQueueRoute() {
	return <GradingQueue inHub={useTeacherUiMode() === "simple"} />;
}

function GradingQueue({ inHub }: { inHub: boolean }) {
	const navigate = useNavigate();
	const searchParams = useSearch({ from: "/_auth/grading/" });
	const queryClient = useQueryClient();
	// Bài nộp mẫu dùng để thử trên dữ liệu chung của trung tâm.
	const canUseDemoSample = !useIsClassScoped();
	const [sampleBusy, setSampleBusy] = useState(false);
	const { data, error, isPending } = useQuery(gradingQueueQueryOptions());

	useEffect(() => {
		if (isHttpError(error) && error.status === 401) {
			reauth();
		}
	}, [error]);

	const modeFilter: GradingModeFilter = searchParams.mode ?? "all";
	const programFilter: GradingProgramFilter = searchParams.program ?? "all";
	const skillFilter: GradingSkillFilter = searchParams.skill ?? "all";
	const defaultStatus: GradingStatusFilter = inHub ? "awaiting" : "all";
	const statusFilter: GradingStatusFilter =
		searchParams.status ?? (inHub ? impliedHubStatus(searchParams) : "all");
	const classFilter = inHub ? searchParams.classId : undefined;

	const [query, setQuery] = useState(() => searchParams.q ?? "");
	const lastEmittedQuery = useRef(query);

	const activeFilterCount =
		(modeFilter !== "all" ? 1 : 0) +
		(programFilter !== "all" ? 1 : 0) +
		(skillFilter !== "all" ? 1 : 0) +
		(statusFilter !== defaultStatus ? 1 : 0) +
		(classFilter ? 1 : 0) +
		(query.trim() !== "" ? 1 : 0);
	const hasActiveFilter = activeFilterCount > 0;

	const [filtersOpen, setFiltersOpen] = useState(
		() =>
			typeof window === "undefined" ||
			window.innerWidth >= 1024 ||
			// Trong khu, link từ "Đã giao" luôn kèm bộ lọc: mở sẵn trên màn hẹp sẽ
			// đẩy danh sách cần chấm xuống dưới cả màn hình.
			(!inHub && hasActiveFilter),
	);

	function applyFilters(next: {
		q: string;
		mode: GradingModeFilter;
		program: GradingProgramFilter;
		skill: GradingSkillFilter;
		status: GradingStatusFilter;
		/** Bỏ trống = giữ lớp đang lọc; `null` = mọi lớp. */
		classId?: string | null;
	}) {
		lastEmittedQuery.current = next.q;
		const values = [
			next.q,
			next.mode,
			next.program,
			next.skill,
			next.status,
		] as const;
		void navigate({
			to: "/grading",
			search: inHub
				? hubFiltersToSearch(
						...values,
						next.classId === undefined
							? classFilter
							: (next.classId ?? undefined),
					)
				: filtersToSearch(...values),
			replace: true,
		});
	}

	useEffect(() => {
		const urlQ = searchParams.q ?? "";
		if (urlQ !== lastEmittedQuery.current) {
			lastEmittedQuery.current = urlQ;
			setQuery(urlQ);
		}
	}, [searchParams.q]);

	useEffect(() => {
		const timer = setTimeout(() => {
			if (query === lastEmittedQuery.current) return;
			lastEmittedQuery.current = query;
			const values = [
				query,
				modeFilter,
				programFilter,
				skillFilter,
				statusFilter,
			] as const;
			void navigate({
				to: "/grading",
				search: inHub
					? hubFiltersToSearch(...values, classFilter)
					: filtersToSearch(...values),
				replace: true,
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [
		query,
		modeFilter,
		programFilter,
		skillFilter,
		statusFilter,
		classFilter,
		inHub,
		navigate,
	]);

	const items = data?.items ?? [];
	const hasDemoSample = useMemo(
		() => items.some((item) => item.attemptId.startsWith(DEMO_ATTEMPT_PREFIX)),
		[items],
	);

	async function handleCreateDemoSample() {
		if (sampleBusy) return;
		setSampleBusy(true);
		try {
			await createDemoGradingSample();
			await queryClient.invalidateQueries({ queryKey: gradingQueueQueryKey });
		} catch (err) {
			if (isHttpError(err) && err.status === 401) {
				reauth();
			}
		} finally {
			setSampleBusy(false);
		}
	}

	async function handleDeleteDemoSample() {
		if (sampleBusy) return;
		setSampleBusy(true);
		try {
			await deleteDemoGradingSample();
			await queryClient.invalidateQueries({ queryKey: gradingQueueQueryKey });
		} catch (err) {
			if (isHttpError(err) && err.status === 401) {
				reauth();
			}
		} finally {
			setSampleBusy(false);
		}
	}
	const qNorm = useMemo(() => normalizeVi(query.trim()), [query]);

	// Counts chéo nhóm: mỗi nhóm chip đếm trên tập đã áp dụng các bộ lọc của nhóm KHÁC.
	const {
		modeChipCounts,
		programChipCounts,
		skillChipCounts,
		statusChipCounts,
		classChipCounts,
		filteredItems,
	} = useMemo(() => {
		const modeCounts: Record<string, number> = {
			"Bài tập lớp": 0,
			"Luyện tập": 0,
		};
		const programCounts: Record<string, number> = {
			IELTS: 0,
			"Giao tiếp": 0,
		};
		const skillCounts: Record<string, number> = {
			Writing: 0,
			Speaking: 0,
			Reading: 0,
			Listening: 0,
			Grammar: 0,
			Vocabulary: 0,
		};
		const statusCounts: Record<string, number> = {
			"Chờ chấm": 0,
			"Đã chấm": 0,
			"Tự chấm": 0,
		};
		const classCounts = new Map<string, number>();
		const filtered: GradingQueueItemV2[] = [];

		for (const item of items) {
			if (
				qNorm &&
				!normalizeVi(item.student.name).includes(qNorm) &&
				!normalizeVi(item.title).includes(qNorm) &&
				!normalizeVi(item.className).includes(qNorm)
			) {
				continue;
			}
			const auto = isAutoGradedItem(item);
			const program = itemProgramOf(item);
			const matchMode = modeFilter === "all" || item.mode === modeFilter;
			const matchProgram = programFilter === "all" || program === programFilter;
			const matchSkill = skillFilter === "all" || item.skill === skillFilter;
			const matchStatus =
				statusFilter === "all" ||
				(statusFilter === "auto"
					? auto
					: statusFilter === "graded"
						? !auto && item.grade !== null
						: !auto && item.grade === null);

			const matchClass = !classFilter || item.classId === classFilter;

			if (matchMode && matchProgram && matchSkill && matchStatus) {
				classCounts.set(item.classId, (classCounts.get(item.classId) ?? 0) + 1);
			}
			// Các nhóm chip còn lại chỉ đếm trong lớp đang lọc.
			if (!matchClass) continue;
			if (matchProgram && matchSkill && matchStatus) {
				const modeLabel =
					item.mode === "practice" ? "Luyện tập" : "Bài tập lớp";
				modeCounts[modeLabel] = (modeCounts[modeLabel] ?? 0) + 1;
			}
			if (matchMode && matchSkill && matchStatus) {
				const programLabel =
					program === "communication" ? "Giao tiếp" : "IELTS";
				programCounts[programLabel] = (programCounts[programLabel] ?? 0) + 1;
			}
			if (matchMode && matchProgram && matchStatus) {
				const skillLabel = skillOf(item.skill).name;
				skillCounts[skillLabel] = (skillCounts[skillLabel] ?? 0) + 1;
			}
			if (matchMode && matchProgram && matchSkill) {
				const statusLabel = auto
					? "Tự chấm"
					: item.grade !== null
						? "Đã chấm"
						: "Chờ chấm";
				statusCounts[statusLabel] = (statusCounts[statusLabel] ?? 0) + 1;
			}
			if (matchMode && matchProgram && matchSkill && matchStatus) {
				filtered.push(item);
			}
		}

		return {
			modeChipCounts: modeCounts,
			programChipCounts: programCounts,
			skillChipCounts: skillCounts,
			statusChipCounts: statusCounts,
			classChipCounts: classCounts,
			filteredItems: filtered,
		};
	}, [
		items,
		qNorm,
		modeFilter,
		programFilter,
		skillFilter,
		statusFilter,
		classFilter,
	]);

	const awaitingCount = useMemo(() => countAwaitingGrade(items), [items]);
	// Bài tự luyện không thuộc lớp nào nên không có chip lớp.
	const classNamesById = useMemo(
		() =>
			new Map(
				items
					.filter((item) => item.classId !== "")
					.map((item) => [item.classId, item.className]),
			),
		[items],
	);

	const selectedModeLabel =
		MODE_FILTERS.find((f) => f.id === modeFilter)?.label ?? "Tất cả";
	const selectedProgramLabel =
		PROGRAM_FILTERS.find((f) => f.id === programFilter)?.label ?? "Tất cả";
	const selectedSkillLabel =
		SKILL_FILTERS.find((f) => f.id === skillFilter)?.label ?? "Tất cả";
	const selectedStatusLabel =
		STATUS_FILTERS.find((f) => f.id === statusFilter)?.label ?? "Tất cả";

	if (inHub && (isPending || error)) {
		return (
			<HomeworkHubFrame view="grading" classId={classFilter}>
				<Card variant="white">
					<p
						role={isPending ? "status" : "alert"}
						className="text-foreground text-sm"
					>
						{isPending
							? "Đang tải danh sách bài nộp…"
							: "Không tải được hàng chờ chấm. Thử tải lại trang."}
					</p>
				</Card>
			</HomeworkHubFrame>
		);
	}

	if (isPending) {
		return (
			<Card variant="white" className="mt-10">
				Đang tải danh sách bài nộp…
			</Card>
		);
	}

	if (error) {
		return (
			<Card variant="white" className="mx-auto mt-10 max-w-md text-center">
				<p className="text-foreground text-sm">
					Không tải được hàng chờ chấm. Thử tải lại trang.
				</p>
			</Card>
		);
	}

	const nothingAwaiting =
		inHub &&
		statusFilter === "awaiting" &&
		countAwaitingGrade(items, classFilter) === 0;
	const demoAction =
		hasDemoSample && canUseDemoSample ? (
			<Button
				variant="secondary"
				size="sm"
				data-testid="delete-demo-grading-sample"
				disabled={sampleBusy}
				onClick={() => void handleDeleteDemoSample()}
			>
				Xóa bài nộp mẫu
			</Button>
		) : undefined;

	const queue =
		items.length === 0 ? (
			<Card
				variant="white"
				className="p-8 text-center"
				data-testid="grading-empty-state"
			>
				<h2 className="font-semibold text-foreground text-lg">
					Chưa có bài nộp cần chấm
				</h2>
				<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
					Khi học viên nộp bài tập từ lớp học hay mục Luyện tập, bài nộp sẽ xuất
					hiện tại đây để giáo viên chấm điểm hoặc xem lại chi tiết.
				</p>
				{canUseDemoSample && (
					<div className="mt-4 flex justify-center">
						<Button
							variant="secondary"
							size="sm"
							data-testid="create-demo-grading-sample"
							disabled={sampleBusy}
							onClick={() => void handleCreateDemoSample()}
						>
							Tạo bài nộp mẫu dùng thử
						</Button>
					</div>
				)}
			</Card>
		) : (
			<div className="flex min-w-0 flex-col gap-4">
				<Card className="flex flex-col gap-4 p-5">
					<div className="flex items-center justify-between border-border border-b pb-3 lg:hidden">
						<button
							type="button"
							onClick={() => setFiltersOpen((v) => !v)}
							aria-expanded={filtersOpen}
							aria-controls="grading-filters-body"
							className="flex items-center gap-1.5 font-medium text-foreground text-sm"
						>
							Bộ lọc
							{activeFilterCount > 0 && (
								<span className="rounded-full bg-primary px-1.5 font-mono text-[10px] text-primary-foreground leading-4">
									{activeFilterCount}
								</span>
							)}
							<ChevronDown
								aria-hidden="true"
								className={cn(
									"size-4 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150",
									filtersOpen && "rotate-180",
								)}
							/>
						</button>
						<p aria-hidden="true" className="text-muted-foreground text-xs">
							{filteredItems.length}/{items.length} bài nộp
						</p>
					</div>

					<div
						id="grading-filters-body"
						className={cn(
							"flex flex-col gap-4",
							!filtersOpen && "hidden lg:flex",
						)}
					>
						<div>
							<input
								type="text"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Tìm theo học viên, tiêu đề đề hoặc lớp…"
								aria-label="Tìm theo học viên, tiêu đề đề hoặc lớp"
								className={inputCls}
							/>
						</div>

						<div className="flex flex-wrap gap-6">
							{inHub && (
								<HubClassFilter
									classId={classFilter}
									counts={classChipCounts}
									namesById={classNamesById}
									onChange={(next) =>
										applyFilters({
											q: query,
											mode: modeFilter,
											program: programFilter,
											skill: skillFilter,
											status: statusFilter,
											classId: next ?? null,
										})
									}
								/>
							)}
							<div className="flex flex-col gap-1.5">
								<span className="font-medium text-muted-foreground text-xs">
									Nguồn bài
								</span>
								<ChipFilter
									options={MODE_OPTIONS}
									value={selectedModeLabel}
									onChange={(label) => {
										const next =
											MODE_FILTERS.find((f) => f.label === label)?.id ?? "all";
										applyFilters({
											q: query,
											mode: next,
											program: programFilter,
											skill: skillFilter,
											status: statusFilter,
										});
									}}
									ariaLabel="Nguồn bài"
									counts={modeChipCounts}
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<span className="font-medium text-muted-foreground text-xs">
									Phương thức
								</span>
								<ChipFilter
									options={PROGRAM_OPTIONS}
									value={selectedProgramLabel}
									onChange={(label) => {
										const next =
											PROGRAM_FILTERS.find((f) => f.label === label)?.id ??
											"all";
										applyFilters({
											q: query,
											mode: modeFilter,
											program: next,
											skill: skillFilter,
											status: statusFilter,
										});
									}}
									ariaLabel="Phương thức"
									counts={programChipCounts}
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<span className="font-medium text-muted-foreground text-xs">
									Kỹ năng
								</span>
								<ChipFilter
									options={SKILL_OPTIONS}
									value={selectedSkillLabel}
									onChange={(label) => {
										const next =
											SKILL_FILTERS.find((f) => f.label === label)?.id ?? "all";
										applyFilters({
											q: query,
											mode: modeFilter,
											program: programFilter,
											skill: next,
											status: statusFilter,
										});
									}}
									ariaLabel="Kỹ năng"
									counts={skillChipCounts}
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<span className="font-medium text-muted-foreground text-xs">
									Trạng thái
								</span>
								<ChipFilter
									options={STATUS_OPTIONS}
									value={selectedStatusLabel}
									onChange={(label) => {
										const next =
											STATUS_FILTERS.find((f) => f.label === label)?.id ??
											"all";
										applyFilters({
											q: query,
											mode: modeFilter,
											program: programFilter,
											skill: skillFilter,
											status: next,
										});
									}}
									ariaLabel="Trạng thái"
									counts={statusChipCounts}
								/>
							</div>
						</div>

						<div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-3">
							<p
								aria-live="polite"
								className="text-muted-foreground text-xs tabular-nums"
							>
								Đang hiển thị {filteredItems.length} / {items.length} bài nộp
							</p>
							{hasActiveFilter && (
								<Button
									variant="secondary"
									size="sm"
									onClick={() => {
										setQuery("");
										applyFilters({
											q: "",
											mode: "all",
											program: "all",
											skill: "all",
											status: defaultStatus,
											classId: null,
										});
									}}
								>
									Xóa bộ lọc
								</Button>
							)}
						</div>
					</div>
				</Card>

				{filteredItems.length === 0 ? (
					<Card variant="white" className="p-8 text-center">
						<p className="text-muted-foreground text-sm">
							{nothingAwaiting
								? "Không còn bài nào chờ chấm."
								: "Không có bài nộp nào phù hợp với bộ lọc."}
						</p>
						{nothingAwaiting && (
							<div className="mt-4 flex justify-center">
								<Button
									variant="secondary"
									size="sm"
									onClick={() => {
										setQuery("");
										applyFilters({
											q: "",
											mode: "all",
											program: "all",
											skill: "all",
											status: "all",
										});
									}}
								>
									Xem các bài đã nộp
								</Button>
							</div>
						)}
					</Card>
				) : (
					<div className="min-w-0" data-testid="grading-queue-table">
						<DataTable
							headers={[
								"Học viên",
								"Đề bài",
								"Nguồn / Lớp",
								"Nộp lúc",
								"Trạng thái",
								"",
							]}
							emptyMessage="Chưa có bài nộp."
							rows={filteredItems.map((item) => {
								const skillMeta = skillOf(item.skill);
								const partMeta = item.part
									? (skillMeta.parts.find((p) => p.id === item.part) ?? null)
									: null;
								const partSuffix =
									partMeta && partMeta.label !== skillMeta.name
										? ` · ${partMeta.label}`
										: "";
								const auto = isAutoGradedItem(item);
								return {
									cells: [
										<div
											key="student"
											className="flex items-center gap-2.5 whitespace-nowrap"
										>
											<Avatar
												text={initialsFromName(item.student.name)}
												size="sm"
											/>
											<span className="font-medium text-sm">
												{item.student.name}
											</span>
										</div>,
										<div key="title" className="min-w-[180px]">
											<div className="font-medium text-sm">{item.title}</div>
											<div className="text-muted-foreground text-xs">
												{skillMeta.name}
												{partSuffix}
											</div>
										</div>,
										<div key="source" className="whitespace-nowrap">
											{item.mode === "practice" ? (
												<Tag>Luyện tập</Tag>
											) : (
												<div>
													<div className="flex items-center gap-1.5 font-medium text-sm">
														<span>{item.className}</span>
														<Badge
															variant={
																item.classType === "communication"
																	? "secondary"
																	: "outline"
															}
														>
															{item.classType === "communication"
																? "Giao tiếp"
																: "IELTS"}
														</Badge>
													</div>
													{item.due && (
														<div className="text-muted-foreground text-xs">
															Hạn {fmtDue(item.due)}
														</div>
													)}
												</div>
											)}
										</div>,
										<span
											key="submitted"
											className="whitespace-nowrap text-muted-foreground text-xs tabular-nums"
										>
											{fmtWhen(item.submittedAt)}
										</span>,
										<div
											key="status"
											className="flex items-center gap-1.5 whitespace-nowrap"
										>
											{auto ? (
												<StatusTag tone="ok">
													{item.autoScore
														? `Tự chấm · ${item.autoScore.correctCount}/${item.autoScore.totalCount}`
														: "Tự chấm"}
												</StatusTag>
											) : item.grade ? (
												<StatusTag tone="ok">
													{item.classType === "communication" &&
													gradeScaleOf(item.grade) !== "communication_100"
														? "Đã chấm"
														: `Đã chấm · ${formatOverallGradeBadge(item.grade.band, gradeScaleOf(item.grade))}`}
												</StatusTag>
											) : (
												<StatusTag tone="warn">Chờ chấm</StatusTag>
											)}
											{!auto &&
												AI_ENABLED &&
												item.aiStatus !== null &&
												item.aiStatus !== undefined &&
												item.aiGradingMode !== null && (
													<AiDraftStatusBadge status={item.aiStatus} />
												)}
											{!auto &&
												item.grade === null &&
												item.aiStatus === "teacher_reviewing" &&
												(!AI_ENABLED || item.aiGradingMode === null) && (
													<Badge
														variant="secondary"
														data-testid="grading-draft-badge"
													>
														Đã lưu nháp
													</Badge>
												)}
											{!auto &&
												AI_ENABLED &&
												item.aiGradingMode === "quick" && <AiQuickGradeBadge />}
										</div>,
										<div key="action" className="whitespace-nowrap text-right">
											{auto ? (
												<Link
													to="/grading/$attemptId"
													params={{ attemptId: item.attemptId }}
													search={{ from: "grading" }}
													aria-label={`Xem bài làm của ${item.student.name}`}
													className="rounded-xs font-medium text-primary text-xs outline-none hover:text-primary focus-visible:shadow-[var(--focus-ring)]"
												>
													Xem bài làm
												</Link>
											) : item.grade ? (
												<Link
													to="/grading/$attemptId"
													params={{ attemptId: item.attemptId }}
													search={{ from: "grading" }}
													aria-label={`Xem / sửa điểm của ${item.student.name}`}
													className="rounded-xs font-medium text-primary text-xs outline-none hover:text-primary focus-visible:shadow-[var(--focus-ring)]"
												>
													Xem / sửa điểm
												</Link>
											) : (
												<Link
													to="/grading/$attemptId"
													params={{ attemptId: item.attemptId }}
													search={{ from: "grading" }}
													aria-label={`Chấm bài của ${item.student.name}`}
													className={GRADE_LINK_BUTTON_CLASS}
												>
													Chấm bài
												</Link>
											)}
										</div>,
									],
								};
							})}
						/>
					</div>
				)}
			</div>
		);

	if (inHub) {
		return (
			<HomeworkHubFrame
				view="grading"
				classId={classFilter}
				action={demoAction}
			>
				{queue}
			</HomeworkHubFrame>
		);
	}

	return (
		<div className="min-w-0">
			<PageHead
				kicker={`${awaitingCount} bài chờ chấm · ${items.length} bài đã nộp`}
				title="Chấm bài"
				lead="Danh sách bài học viên đã nộp từ lớp học và tự luyện (chấm tay Writing/Speaking và xem lại bài tự chấm)."
				action={demoAction}
			/>
			{queue}
		</div>
	);
}
