import { createFileRoute } from "@tanstack/react-router";
import { FeedbackListPage } from "@teacher-os/ui/components/feedback/feedback-list-page";
import { parseFeedbackListSearch } from "@teacher-os/ui/components/feedback/feedback-search";
import { PlatformFormsSection } from "@/components/feedback/platform-forms-section";

export const Route = createFileRoute("/_auth/feedback/")({
	validateSearch: parseFeedbackListSearch,
	component: () => (
		<>
			<FeedbackListPage />
			<PlatformFormsSection />
		</>
	),
});
