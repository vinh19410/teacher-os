import { useQuery } from "@tanstack/react-query";
import { isClassScopedRole } from "@teacher-os/auth/role";
import { AlertTriangle } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { initials } from "@/lib/mock-data";
import { vocabProgressOverviewQueryOptions } from "@/lib/repos/vocab-progress";
import { ProgressStatusBadge } from "./vocab-progress-charts";
import { VocabProgressClassView } from "./vocab-progress-class-view";
import {
	computeStudentMetrics,
	formatRelativeDayVN,
	resolveDefaultScopeId,
	UNASSIGNED_CLASS_SCOPE,
	type VocabProgressFilter,
	type VocabProgressMode,
	type VocabProgressRange,
	type VocabProgressSortDir,
	type VocabProgressSortKey,
	type VocabSearchParams,
} from "./vocab-progress-helpers";
import { VocabProgressSheet } from "./vocab-progress-sheet";
import { VocabProgressStudentDetail } from "./vocab-progress-student-detail";

function ProgressSkeleton() {
	return (
		<div className="mt-6 space-y-4">
			<div className="grid grid-cols-1 gap-3 lg:grid-cols-4 min-[360px]:grid-cols-2">
				{["k1", "k2", "k3", "k4"].map((id) => (
					<Card key={id} className="space-y-2.5 px-5 py-4">
						<div className="h-3.5 w-3/5 animate-pulse rounded-md bg-muted" />
						<div className="h-8 w-2/5 animate-pulse rounded-md bg-muted" />
						<div className="h-3 w-4/6 animate-pulse rounded-md bg-muted" />
					</Card>
				))}
			</div>
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
				<Card className="min-w-0 space-y-3 p-4 sm:p-6">
					<div className="h-4 w-1/3 animate-pulse rounded-md bg-muted" />
					<div className="h-44 w-full animate-pulse rounded-md bg-muted" />
				</Card>
				<Card className="min-w-0 space-y-3 p-4 sm:p-6">
					<div className="h-4 w-2/5 animate-pulse rounded-md bg-muted" />
					<div className="h-11 w-full animate-pulse rounded-md bg-muted" />
					<div className="h-11 w-full animate-pulse rounded-md bg-muted" />
					<div className="h-11 w-full animate-pulse rounded-md bg-muted" />
				</Card>
			</div>
			<Card className="min-w-0 space-y-3 p-4 sm:p-6">
				<div className="h-4 w-1/4 animate-pulse rounded-md bg-muted" />
				{["r1", "r2", "r3", "r4", "r5"].map((id) => (
					<div
						key={id}
						className="h-12 w-full animate-pulse rounded-md bg-muted"
					/>
				))}
			</Card>
			<span className="sr-only">Đang tải tiến độ…</span>
		</div>
	);
}

/**
 * Tab "Tiến độ" trên `/teacher/vocab`:
 * Tổng hợp tiến độ cả lớp + danh sách học viên cần chú ý + bảng lọc/sắp xếp + sheet chi tiết
 * và chế độ xem từng học viên từ `GET /api/kernel/vocab/progress/overview`.
 */
export function VocabProgressTab({
	search: externalSearch,
	onUpdateSearch,
}: {
	search?: VocabSearchParams;
	onUpdateSearch?: (patch: Partial<VocabSearchParams>) => void;
}) {
	const { data } = useData();
	const [localSearch, setLocalSearch] = useState<VocabSearchParams>({
		tab: "progress",
	});
	const search = externalSearch ?? localSearch;
	const updateSearch = useCallback(
		(patch: Partial<VocabSearchParams>) => {
			if (onUpdateSearch) {
				onUpdateSearch(patch);
			} else {
				setLocalSearch((prev) => ({ ...prev, ...patch }));
			}
		},
		[onUpdateSearch],
	);

	const [sheetStudentId, setSheetStudentId] = useState<string | null>(null);

	const mode: VocabProgressMode =
		search.mode === "student" ? "student" : "class";
	const range: VocabProgressRange = search.range === 30 ? 30 : 7;
	const filter: VocabProgressFilter = search.filter ?? "all";
	const query = search.q ?? "";
	const sortKey: VocabProgressSortKey = search.sort ?? "status";
	const sortDir: VocabProgressSortDir = search.dir ?? "asc";

	const realStudents = useMemo(
		() => data.students.filter((s) => !s.id.startsWith("demo-student:")),
		[data.students],
	);

	// Giáo viên đứng lớp chỉ xem tiến độ của lớp mình, không có mục chưa xếp lớp.
	const isClassScoped = isClassScopedRole(data.viewer?.role);
	const unassignedCount = useMemo(() => {
		if (isClassScoped) return 0;
		const activeEnrolled = new Set<string>();
		for (const c of data.classes) {
			for (const sid of c.studentIds) {
				activeEnrolled.add(sid);
			}
		}
		return realStudents.filter((s) => !activeEnrolled.has(s.id)).length;
	}, [data.classes, isClassScoped, realStudents]);

	const scopeOptions = useMemo(() => {
		const opts = data.classes.map((c) => ({
			id: c.id,
			label:
				c.status === "active"
					? `${c.name} (${c.studentIds.length} HV)`
					: `${c.name} · Tạm dừng (${c.studentIds.length} HV)`,
			shortName: c.name,
		}));
		if (
			!isClassScoped &&
			(unassignedCount > 0 || search.classId === UNASSIGNED_CLASS_SCOPE)
		) {
			opts.push({
				id: UNASSIGNED_CLASS_SCOPE,
				label: `Chưa xếp lớp (${unassignedCount} HV)`,
				shortName: "Chưa xếp lớp",
			});
		}
		return opts;
	}, [data.classes, isClassScoped, unassignedCount, search.classId]);

	const activeScopeId = useMemo(() => {
		if (
			search.classId &&
			scopeOptions.some((opt) => opt.id === search.classId)
		) {
			return search.classId;
		}
		return resolveDefaultScopeId(data.classes, unassignedCount);
	}, [search.classId, scopeOptions, data.classes, unassignedCount]);

	const activeScopeMeta = useMemo(
		() => scopeOptions.find((o) => o.id === activeScopeId) ?? null,
		[scopeOptions, activeScopeId],
	);

	const classNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const c of data.classes) {
			map.set(c.id, c.name);
		}
		return map;
	}, [data.classes]);

	const hasAnyData = realStudents.length > 0 && scopeOptions.length > 0;
	const overviewQuery = useQuery({
		...vocabProgressOverviewQueryOptions(hasAnyData ? activeScopeId : ""),
	});

	const students = overviewQuery.data?.students ?? [];
	const todayISO = overviewQuery.data?.todayISO ?? "";

	const selectedStudent = useMemo(() => {
		if (students.length === 0) return null;
		if (search.studentId) {
			const matched = students.find((s) => s.studentId === search.studentId);
			if (matched) return matched;
		}
		return students[0] ?? null;
	}, [students, search.studentId]);

	const sheetStudent = useMemo(
		() =>
			sheetStudentId
				? (students.find((s) => s.studentId === sheetStudentId) ?? null)
				: null,
		[students, sheetStudentId],
	);

	const handleSortChange = useCallback(
		(nextKey: VocabProgressSortKey) => {
			if (sortKey === nextKey) {
				updateSearch({ dir: sortDir === "asc" ? "desc" : "asc" });
			} else {
				updateSearch({
					sort: nextKey,
					dir: nextKey === "due" || nextKey === "act" ? "desc" : "asc",
				});
			}
		},
		[sortKey, sortDir, updateSearch],
	);

	if (!hasAnyData) {
		return (
			<Card className="p-6" data-testid="vocab-progress-tab">
				<h2 className="font-semibold text-base tracking-tight">
					Tiến độ học từ vựng
				</h2>
				<p className="mt-2 text-muted-foreground text-sm">
					{isClassScoped
						? "Lớp của bạn chưa có học viên nào để theo dõi tiến độ."
						: "Chưa có học viên nào trong trung tâm để theo dõi tiến độ."}
				</p>
			</Card>
		);
	}

	return (
		<div data-testid="vocab-progress-tab">
			{/* Toolbar */}
			<div className="flex flex-wrap items-end gap-4">
				<div className="min-w-0 flex-1 basis-[240px]">
					<label
						htmlFor="vocab-progress-class-select"
						className="mb-1.5 block font-medium text-muted-foreground text-xs"
					>
						Lớp
					</label>
					<Select
						id="vocab-progress-class-select"
						data-testid="vocab-progress-class-select"
						value={activeScopeId}
						onChange={(e) => {
							setSheetStudentId(null);
							updateSearch({
								classId: e.target.value,
								studentId: undefined,
								filter: "all",
								q: "",
							});
						}}
						className="w-full min-w-0 max-w-full truncate"
					>
						{scopeOptions.map((opt) => (
							<option key={opt.id} value={opt.id}>
								{opt.label}
							</option>
						))}
					</Select>
				</div>

				{mode === "student" ? (
					<div className="min-w-0 flex-1 basis-[220px]">
						<label
							htmlFor="vocab-progress-student-select"
							className="mb-1.5 block font-medium text-muted-foreground text-xs"
						>
							Học viên
						</label>
						<Select
							id="vocab-progress-student-select"
							data-testid="vocab-progress-student-select"
							value={selectedStudent?.studentId ?? ""}
							disabled={students.length === 0}
							onChange={(e) => updateSearch({ studentId: e.target.value })}
							className="w-full min-w-0 max-w-full truncate"
						>
							{students.map((st) => (
								<option key={st.studentId} value={st.studentId}>
									{st.name}
								</option>
							))}
						</Select>
					</div>
				) : null}

				<fieldset className="m-0 min-w-0 max-w-full border-0 p-0">
					<legend className="mb-1.5 block font-medium text-muted-foreground text-xs">
						Chế độ xem
					</legend>
					<div className="inline-flex max-w-full gap-0.5 rounded-lg bg-muted p-[3px]">
						<button
							type="button"
							data-testid="vocab-progress-mode-class"
							aria-pressed={mode === "class"}
							onClick={() => {
								setSheetStudentId(null);
								updateSearch({ mode: "class" });
							}}
							className={cn(
								"min-h-[34px] rounded-md px-3 font-medium text-sm transition-[color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
								mode === "class"
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Cả lớp
						</button>
						<button
							type="button"
							data-testid="vocab-progress-mode-student"
							aria-pressed={mode === "student"}
							onClick={() => {
								setSheetStudentId(null);
								updateSearch({ mode: "student" });
							}}
							className={cn(
								"min-h-[34px] rounded-md px-3 font-medium text-sm transition-[color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
								mode === "student"
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Từng học viên
						</button>
					</div>
				</fieldset>

				<fieldset className="m-0 min-w-0 max-w-full border-0 p-0">
					<legend className="mb-1.5 block font-medium text-muted-foreground text-xs">
						Khoảng thời gian
					</legend>
					<div className="inline-flex max-w-full gap-0.5 rounded-lg bg-muted p-[3px]">
						<button
							type="button"
							data-testid="vocab-progress-range-7"
							aria-pressed={range === 7}
							onClick={() => updateSearch({ range: 7 })}
							className={cn(
								"min-h-[34px] rounded-md px-3 font-medium text-sm transition-[color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
								range === 7
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							7 ngày
						</button>
						<button
							type="button"
							data-testid="vocab-progress-range-30"
							aria-pressed={range === 30}
							onClick={() => updateSearch({ range: 30 })}
							className={cn(
								"min-h-[34px] rounded-md px-3 font-medium text-sm transition-[color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
								range === 30
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							30 ngày
						</button>
					</div>
				</fieldset>
			</div>

			{/* Content region */}
			<div aria-busy={overviewQuery.isPending}>
				{overviewQuery.isPending ? (
					<ProgressSkeleton />
				) : overviewQuery.isError ? (
					<Card className="mt-6" role="alert">
						<div className="grid justify-items-center gap-2 px-6 py-10 text-center">
							<AlertTriangle
								aria-hidden="true"
								className="size-7 text-muted-foreground"
							/>
							<h3 className="mt-2 font-semibold text-base">
								Không tải được tiến độ của lớp này
							</h3>
							<p className="max-w-[46ch] text-muted-foreground text-sm">
								Kết nối tới máy chủ bị gián đoạn. Dữ liệu học của học viên vẫn
								an toàn — bạn có thể thử lại.
							</p>
							<Button
								type="button"
								className="mt-3"
								onClick={() => void overviewQuery.refetch()}
							>
								Thử lại
							</Button>
						</div>
					</Card>
				) : mode === "class" ? (
					<VocabProgressClassView
						key={activeScopeId}
						students={students}
						isUnassignedScope={activeScopeId === "unassigned"}
						range={range}
						todayISO={todayISO}
						filter={filter}
						query={query}
						sort={{ key: sortKey, dir: sortDir }}
						onFilterChange={(nextFilter) =>
							updateSearch({ filter: nextFilter })
						}
						onQueryChange={(nextQ) => updateSearch({ q: nextQ })}
						onResetFilters={() => updateSearch({ filter: "all", q: "" })}
						onSortChange={handleSortChange}
						onOpenStudent={(sid) => setSheetStudentId(sid)}
					/>
				) : !selectedStudent ? (
					<VocabProgressClassView
						key={activeScopeId}
						students={[]}
						isUnassignedScope={activeScopeId === "unassigned"}
						range={range}
						todayISO={todayISO}
						filter={filter}
						query={query}
						sort={{ key: sortKey, dir: sortDir }}
						onFilterChange={(nextFilter) =>
							updateSearch({ filter: nextFilter })
						}
						onQueryChange={(nextQ) => updateSearch({ q: nextQ })}
						onResetFilters={() => updateSearch({ filter: "all", q: "" })}
						onSortChange={handleSortChange}
						onOpenStudent={(sid) => setSheetStudentId(sid)}
					/>
				) : (
					<Card className="mt-6 min-w-0 p-4 sm:p-6">
						{(() => {
							const stMetrics = computeStudentMetrics(
								selectedStudent,
								range,
								todayISO,
							);
							return (
								<div className="mb-5 flex flex-wrap items-center gap-4">
									<Avatar text={initials(selectedStudent.name)} size="md" />
									<div className="min-w-0 flex-1">
										<h2 className="truncate font-semibold text-lg tracking-tight">
											{selectedStudent.name}
										</h2>
										<p className="mt-0.5 text-muted-foreground text-xs">
											{activeScopeMeta?.shortName ?? "Học viên"} · học gần nhất:{" "}
											{formatRelativeDayVN(stMetrics.since).toLowerCase()}
										</p>
									</div>
									<ProgressStatusBadge status={stMetrics.status} />
								</div>
							);
						})()}
						<VocabProgressStudentDetail
							student={selectedStudent}
							range={range}
							todayISO={todayISO}
							classNameById={classNameById}
							wide
						/>
					</Card>
				)}
			</div>

			<VocabProgressSheet
				student={sheetStudent}
				scopeLabel={activeScopeMeta?.shortName ?? "Lớp học"}
				range={range}
				todayISO={todayISO}
				classNameById={classNameById}
				onClose={() => setSheetStudentId(null)}
			/>
		</div>
	);
}
