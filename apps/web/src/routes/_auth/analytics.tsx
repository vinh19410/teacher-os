import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { QuestionTypeStatsPanel } from "@/components/analytics/question-type-stats-panel";
import {
	parseStatsFilterSearch,
	type QuestionTypeStatsFilterState,
	type QuestionTypeStatsSearchParams,
	resolveStatsFilterState,
	serializeStatsFilterSearch,
} from "@/components/analytics/question-type-stats-search";
import { PageHead } from "@/components/ui/page-head";
import { Tabs } from "@/components/ui/tabs";
import {
	type AnalyticsSearchParams,
	type AnalyticsTab,
	parseWeeklyReportSearch,
	resolveWeeklyReportFilterState,
	serializeWeeklyReportSearch,
	type WeeklyReportFilterState,
	type WeeklyReportSearchParams,
} from "@/components/weekly-reports/weekly-report-search";
import {
	WeeklyReportSendAction,
	WeeklyReportTab,
} from "@/components/weekly-reports/weekly-report-tab";
import { useClassScopeRedirect, useIsClassScoped } from "@/lib/class-scope";
import { useData } from "@/lib/data-store";

export function validateAnalyticsSearch(
	search: Record<string, unknown>,
): AnalyticsSearchParams {
	if (search.tab === "weekly-report") {
		return parseWeeklyReportSearch(search);
	}
	return parseStatsFilterSearch(search, {
		includeClassId: true,
		includeStudentId: true,
	});
}

export const Route = createFileRoute("/_auth/analytics")({
	validateSearch: validateAnalyticsSearch,
	component: AnalyticsRoute,
});

function isWeeklyReportSearch(
	search: AnalyticsSearchParams,
): search is WeeklyReportSearchParams {
	return "tab" in search && search.tab === "weekly-report";
}

function AnalyticsRoute() {
	const search = Route.useSearch();
	const navigate = useNavigate();
	const { data } = useData();
	const isClassScoped = useIsClassScoped();
	// Báo cáo tuần gộp mọi lớp của trung tâm.
	const refused = useClassScopeRedirect(isWeeklyReportSearch(search));
	const activeTab: AnalyticsTab = isWeeklyReportSearch(search)
		? "weekly-report"
		: "question-types";
	const statsSearch: QuestionTypeStatsSearchParams = isWeeklyReportSearch(
		search,
	)
		? {}
		: search;
	const weeklySearch: WeeklyReportSearchParams = isWeeklyReportSearch(search)
		? search
		: { tab: "weekly-report" };

	const [filters, setFilters] = useState<QuestionTypeStatsFilterState>(() =>
		resolveStatsFilterState(statsSearch, { mode: "all" }),
	);
	const [sendModalOpen, setSendModalOpen] = useState(false);

	useEffect(() => {
		if (!isWeeklyReportSearch(search)) {
			setFilters(resolveStatsFilterState(search, { mode: "all" }));
			setSendModalOpen(false);
		}
	}, [search]);

	const weeklyFilterState: WeeklyReportFilterState = useMemo(
		() =>
			resolveWeeklyReportFilterState({
				tab: "weekly-report",
				filter: weeklySearch.filter,
				classId: weeklySearch.classId,
				q: weeklySearch.q,
				historyPage: weeklySearch.historyPage,
			}),
		[
			weeklySearch.filter,
			weeklySearch.classId,
			weeklySearch.q,
			weeklySearch.historyPage,
		],
	);

	const activeStudentIdsByClass = useMemo(() => {
		const map = new Map<string, Set<string>>();
		for (const enr of data.enrollments) {
			if (enr.status !== "active") continue;
			let set = map.get(enr.classId);
			if (!set) {
				set = new Set();
				map.set(enr.classId, set);
			}
			set.add(enr.studentId);
		}
		return map;
	}, [data.enrollments]);

	const classOptions = useMemo(
		() =>
			data.classes.map((cls) => ({
				id: cls.id,
				name: cls.name,
				status: cls.status,
			})),
		[data.classes],
	);

	const studentOptions = useMemo(() => {
		const allowed = filters.classId
			? activeStudentIdsByClass.get(filters.classId)
			: null;
		return data.students
			.filter((st) => (allowed ? allowed.has(st.id) : true))
			.map((st) => ({ id: st.id, name: st.name }));
	}, [data.students, filters.classId, activeStudentIdsByClass]);

	const handleTabChange = (nextTabId: string) => {
		if (nextTabId === "weekly-report") {
			void navigate({
				to: "/analytics",
				search: { tab: "weekly-report" },
				replace: true,
				resetScroll: false,
			});
			return;
		}
		setSendModalOpen(false);
		void navigate({
			to: "/analytics",
			search: {},
			replace: true,
			resetScroll: false,
		});
	};

	const handleFiltersChange = (next: QuestionTypeStatsFilterState) => {
		let resolved = next;
		if (next.classId && next.studentId) {
			const activeInClass = activeStudentIdsByClass.get(next.classId);
			if (!activeInClass?.has(next.studentId)) {
				resolved = { ...next, studentId: "" };
			}
		}
		setFilters(resolved);
		void navigate({
			to: "/analytics",
			search: serializeStatsFilterSearch(resolved, {
				defaultMode: "all",
				includeClassId: true,
				includeStudentId: true,
			}),
			replace: true,
			resetScroll: false,
		});
	};

	const handleWeeklyFiltersChange = (next: WeeklyReportFilterState) => {
		void navigate({
			to: "/analytics",
			search: serializeWeeklyReportSearch(next),
			replace: true,
			resetScroll: false,
		});
	};

	if (refused) return null;

	return (
		<div className="min-w-0">
			<PageHead
				title={
					activeTab === "weekly-report"
						? "Báo cáo học tập hằng tuần"
						: "Thống kê dạng bài"
				}
				kicker={
					activeTab === "weekly-report"
						? "Tự động gửi tổng hợp chuyên cần, bài tập và dạng bài hay sai của từng học viên mỗi Thứ 7."
						: "Tổng hợp tỉ lệ đúng/sai theo từng dạng câu hỏi tự chấm để phát hiện sớm lỗ hổng kiến thức"
				}
				action={
					activeTab === "weekly-report" ? (
						<WeeklyReportSendAction
							onOpenSendNow={() => setSendModalOpen(true)}
						/>
					) : undefined
				}
			/>

			<div data-testid="analytics-tabs">
				<Tabs
					idPrefix="analytics"
					ariaLabel="Chế độ thống kê"
					active={activeTab}
					onChange={handleTabChange}
					tabs={[
						{
							id: "question-types",
							label: "Thống kê dạng bài",
							testId: "analytics-tab-question-types",
						},
						...(isClassScoped
							? []
							: [
									{
										id: "weekly-report",
										label: "Báo cáo email tuần",
										testId: "analytics-tab-weekly-report",
									},
								]),
					]}
				/>
			</div>

			<div
				role="tabpanel"
				id={`analytics-panel-${activeTab}`}
				aria-labelledby={`analytics-tab-${activeTab}`}
				className="min-w-0"
			>
				{activeTab === "question-types" ? (
					<QuestionTypeStatsPanel
						scope={{ kind: "org" }}
						filters={filters}
						onFiltersChange={handleFiltersChange}
						returnSource="analytics"
						classes={classOptions}
						students={studentOptions}
					/>
				) : (
					<WeeklyReportTab
						filterState={weeklyFilterState}
						onFilterStateChange={handleWeeklyFiltersChange}
						sendModalOpen={sendModalOpen}
						onOpenSendModal={() => setSendModalOpen(true)}
						onCloseSendModal={() => setSendModalOpen(false)}
					/>
				)}
			</div>
		</div>
	);
}
