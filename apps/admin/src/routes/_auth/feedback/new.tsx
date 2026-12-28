import { createFileRoute } from "@tanstack/react-router";
import { FeedbackNewPage } from "@teacher-os/ui/components/feedback/feedback-new-page";

export const Route = createFileRoute("/_auth/feedback/new")({
	component: FeedbackNewPage,
});
