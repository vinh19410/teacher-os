import { createFileRoute } from "@tanstack/react-router";
import { FeedbackDetailPage } from "@teacher-os/ui/components/feedback/feedback-detail-page";
import { parseFeedbackDetailSearch } from "@teacher-os/ui/components/feedback/feedback-search";

export const Route = createFileRoute("/_auth/feedback/$formId")({
	validateSearch: parseFeedbackDetailSearch,
	component: FeedbackDetailPage,
});
