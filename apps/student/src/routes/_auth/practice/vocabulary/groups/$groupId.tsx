import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { useCallback } from "react";
import { StudentShell } from "@/components/layout/student-shell";
import Loader from "@/components/loader";
import { VocabGroupDetailContent } from "@/components/vocab/vocab-group-detail-view";
import {
	buildVocabGroupDetailSearch,
	parseVocabGroupDetailSearch,
	type VocabGroupDetailSearchState,
} from "@/components/vocab/vocab-overview-helpers";
import { useStudentMe } from "@/lib/repos/student";
import { useVocabOverview } from "@/lib/repos/vocab";

export const Route = createFileRoute(
	"/_auth/practice/vocabulary/groups/$groupId",
)({
	validateSearch: (
		search: Record<string, unknown>,
	): VocabGroupDetailSearchState => parseVocabGroupDetailSearch(search),
	component: VocabGroupDetailPage,
});

function VocabGroupDetailPage() {
	const { groupId } = Route.useParams();
	const searchState = Route.useSearch();
	const navigate = useNavigate();
	const meQuery = useStudentMe();
	const overviewQuery = useVocabOverview();

	const handleSearchChange = useCallback(
		(
			updater: (
				prev: VocabGroupDetailSearchState,
			) => VocabGroupDetailSearchState,
		) => {
			void navigate({
				to: "/practice/vocabulary/groups/$groupId",
				params: { groupId },
				search: (prev) =>
					buildVocabGroupDetailSearch(
						updater(
							parseVocabGroupDetailSearch(prev as Record<string, unknown>),
						),
					),
				replace: true,
				resetScroll: false,
			});
		},
		[groupId, navigate],
	);

	if (meQuery.isLoading || overviewQuery.isLoading) {
		return <Loader />;
	}

	const me = meQuery.data;
	const data = overviewQuery.data;

	if (overviewQuery.isError || !data) {
		return (
			<StudentShell userName={me?.student.name} userEmail={me?.user.email}>
				<div
					data-testid="vocab-group-load-error"
					className="mx-auto max-w-lg space-y-4 rounded-xl border bg-card p-6 text-center shadow-sm"
				>
					<p className="text-muted-foreground text-sm">
						Không tải được dữ liệu từ vựng. Vui lòng thử lại.
					</p>
					<button
						type="button"
						onClick={() => void overviewQuery.refetch()}
						className={buttonVariants({ variant: "outline", size: "sm" })}
					>
						Thử lại
					</button>
				</div>
			</StudentShell>
		);
	}

	return (
		<StudentShell userName={me?.student.name} userEmail={me?.user.email}>
			<VocabGroupDetailContent
				key={groupId}
				groupId={groupId}
				data={data}
				searchState={searchState}
				onSearchChange={handleSearchChange}
			/>
		</StudentShell>
	);
}
