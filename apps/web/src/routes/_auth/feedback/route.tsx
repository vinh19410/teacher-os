import { createFileRoute, Outlet } from "@tanstack/react-router";
import { FeedbackClientContext } from "@teacher-os/ui/components/feedback/feedback-client";
import { requireCenterPortal } from "@/lib/center-only-route";
import { centerFeedbackClient } from "@/lib/repos/center-feedback";

export const Route = createFileRoute("/_auth/feedback")({
	beforeLoad: requireCenterPortal,
	component: () => (
		<FeedbackClientContext value={centerFeedbackClient}>
			<Outlet />
		</FeedbackClientContext>
	),
});
