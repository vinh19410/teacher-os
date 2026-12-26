import {
	type FeedbackClient,
	FeedbackClientContext,
} from "@teacher-os/ui/components/feedback/feedback-client";
import type { ReactNode } from "react";

const API_BASE = {
	platform: "/api/admin/feedback",
	center: "/api/center-feedback",
};

/** Chỉ dùng trong test: gọi `fetch` giả, lỗi HTTP theo hình dạng thật. */
export function FeedbackTestClient({
	scope = "platform",
	children,
}: {
	scope?: FeedbackClient["scope"];
	children: ReactNode;
}) {
	const client: FeedbackClient = {
		scope,
		request: async (path, init) => {
			const res = await fetch(`${API_BASE[scope]}${path}`, init);
			const body = await res.json();
			if (res.ok) return body;
			throw Object.assign(new Error(`API ${res.status}`), {
				status: res.status,
				code: body.code,
				serverMessage: body.error,
			});
		},
	};
	return (
		<FeedbackClientContext value={client}>{children}</FeedbackClientContext>
	);
}
