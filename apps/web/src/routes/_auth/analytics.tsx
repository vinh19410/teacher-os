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
import { useData } from "@/lib/data-store";

export function validateAnalyticsSearch(
	search: Record<string, unknown>,
): QuestionTypeStatsSearchParams {
	return parseStatsFilterSearch(search, {
		includeClassId: true,
		includeStudentId: true,
	});
}

export const Route = createFileRoute("/_auth/analytics")({
	validateSearch: validateAnalyticsSearch,
	component: AnalyticsRoute,
});

function AnalyticsRoute() {
	const search = Route.useSearch();
	const navigate = useNavigate();
	const { data } = useData();
	const [filters, setFilters] = useState<QuestionTypeStatsFilterState>(() =>
		resolveStatsFilterState(search, { mode: "all" }),
	);

	useEffect(() => {
		setFilters(resolveStatsFilterState(search, { mode: "all" }));
	}, [search]);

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

	return (
		<div className="min-w-0">
			<PageHead
				title="Thống kê dạng bài"
				kicker="Tổng hợp tỉ lệ đúng/sai theo từng dạng câu hỏi tự chấm để phát hiện sớm lỗ hổng kiến thức"
			/>
			<QuestionTypeStatsPanel
				scope={{ kind: "org" }}
				filters={filters}
				onFiltersChange={handleFiltersChange}
				returnSource="analytics"
				classes={classOptions}
				students={studentOptions}
			/>
		</div>
	);
}
