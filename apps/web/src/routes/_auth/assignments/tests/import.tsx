import { createFileRoute, redirect } from "@tanstack/react-router";
import { ExamImportScreen } from "@/components/exam-import/exam-import-screen";
import { useData } from "@/lib/data-store";
import { AI_ENABLED } from "@/lib/features";

export const Route = createFileRoute("/_auth/assignments/tests/import")({
	beforeLoad: () => {
		if (!AI_ENABLED) {
			throw redirect({ to: "/assignments/tests/new" });
		}
	},
	validateSearch: (search: Record<string, unknown>): { job?: string } => {
		const job = search.job;
		return typeof job === "string" && job.length > 0 ? { job } : {};
	},
	component: ImportExamRoute,
});

function ImportExamRoute() {
	const { job } = Route.useSearch();
	const { refresh } = useData();
	return <ExamImportScreen jobId={job} onRefreshKernel={refresh} />;
}
