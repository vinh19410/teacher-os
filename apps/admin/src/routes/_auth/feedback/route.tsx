import { createFileRoute, Outlet } from "@tanstack/react-router";
import {
	type FeedbackClient,
	FeedbackClientContext,
} from "@teacher-os/ui/components/feedback/feedback-client";
import { apiJson } from "@/lib/api";

const platformFeedback: FeedbackClient = {
	scope: "platform",
	request: (path, init) => apiJson(`/api/admin/feedback${path}`, init),
};

export const Route = createFileRoute("/_auth/feedback")({
	component: () => (
		<FeedbackClientContext value={platformFeedback}>
			<Outlet />
		</FeedbackClientContext>
	),
});
