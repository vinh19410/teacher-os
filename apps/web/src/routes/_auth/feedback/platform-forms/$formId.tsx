import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useFeedbackWords } from "@teacher-os/ui/components/feedback/feedback-client";
import { FeedbackResultsPanel } from "@teacher-os/ui/components/feedback/feedback-results-panel";
import {
	type FeedbackDetailSearch,
	parseFeedbackDetailSearch,
} from "@teacher-os/ui/components/feedback/feedback-search";
import { feedbackErrorMessage } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { CopyPlatformFormButton } from "@/components/feedback/copy-platform-form-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import { platformFormsQueryOptions } from "@/lib/repos/center-feedback";

type ResultsSearch = Omit<FeedbackDetailSearch, "tab">;

export const Route = createFileRoute("/_auth/feedback/platform-forms/$formId")({
	validateSearch: (raw: Record<string, unknown>): ResultsSearch => {
		const { tab: _tab, ...filters } = parseFeedbackDetailSearch(raw);
		return filters;
	},
	component: PlatformFormResultsRoute,
});

/** Kết quả cũ của một biểu mẫu nền tảng, chỉ gồm học viên của trung tâm này. */
function PlatformFormResultsRoute() {
	const words = useFeedbackWords();
	const { formId } = Route.useParams();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const query = useQuery(platformFormsQueryOptions());
	const form = query.data?.items.find((item) => item.id === formId);

	return (
		<div>
			<Link
				to="/feedback"
				className={backButtonVariants({ size: "compact", className: "mb-4" })}
			>
				<BackButtonIcon />
				Danh sách khảo sát
			</Link>
			{form ? (
				<>
					<PageHead
						kicker="Biểu mẫu của nền tảng"
						title={form.title}
						lead="Kết quả đã thu được từ học viên của trung tâm. Muốn gửi tiếp, hãy sao chép biểu mẫu về."
						action={<CopyPlatformFormButton form={form} />}
					/>
					<FeedbackResultsPanel
						form={{ id: form.id, questions: [] }}
						orgs={[]}
						filters={search}
						onUpdateFilters={(patch) =>
							void navigate({
								search: (prev: ResultsSearch): ResultsSearch => {
									const next = { ...prev, ...patch };
									return {
										...next,
										source: next.source === "all" ? undefined : next.source,
									};
								},
								replace: true,
							})
						}
					/>
				</>
			) : query.isPending ? (
				<Card className="p-6">
					<p role="status" className="text-muted-foreground text-sm">
						Đang tải biểu mẫu…
					</p>
				</Card>
			) : query.isError ? (
				<Card
					role="alert"
					className="flex flex-wrap items-center justify-between gap-3 p-6"
				>
					<p className="min-w-0 flex-1 basis-60 text-sm">
						{feedbackErrorMessage(
							query.error,
							"Chưa tải được biểu mẫu.",
							words,
						)}
					</p>
					<Button
						variant="outline"
						size="sm"
						disabled={query.isFetching}
						onClick={() => void query.refetch()}
					>
						Thử lại
					</Button>
				</Card>
			) : (
				<Card className="p-6">
					<h1 className="font-semibold text-lg">Không tìm thấy biểu mẫu</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						Biểu mẫu này có thể đã bị xóa khỏi nền tảng.
					</p>
				</Card>
			)}
		</div>
	);
}
