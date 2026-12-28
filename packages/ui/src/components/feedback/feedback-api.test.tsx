import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createAdminFeedbackForm,
	createAdminFeedbackRulesBatch,
	updateAdminFeedbackForm,
	updateAdminFeedbackRule,
	useAdminFeedbackTargetOrgs,
} from "./feedback-api";
import type { FeedbackClient } from "./feedback-client";
import { FeedbackTestClient } from "./feedback-test-client";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function recorder(scope: FeedbackClient["scope"]) {
	const bodies: unknown[] = [];
	const client: FeedbackClient = {
		scope,
		request: async (_path, init) => {
			bodies.push(JSON.parse(String(init?.body)));
			return {} as never;
		},
	};
	return { client, bodies };
}

describe("feedback client scope", () => {
	it("never sends orgId from the center portal, and keeps it on the platform", async () => {
		async function writeAll(client: FeedbackClient) {
			const form = {
				title: "t",
				description: "",
				allowSkip: true,
				questions: [],
			};
			await createAdminFeedbackForm(client, {
				...form,
				orgId: "o",
				status: "draft",
			});
			await updateAdminFeedbackForm(client, "f", {
				...form,
				orgId: null,
				expectedVersion: 1,
			});
			await createAdminFeedbackRulesBatch(client, "f", {
				triggerType: "course_end",
				scopeType: "all_classes",
				orgId: "o",
				enabled: true,
			});
			await updateAdminFeedbackRule(client, "r", { scope: "org", orgId: "o" });
		}
		const center = recorder("center");
		await writeAll(center.client);
		expect(center.bodies).toHaveLength(4);
		for (const body of center.bodies) expect(body).not.toHaveProperty("orgId");

		const platform = recorder("platform");
		await writeAll(platform.client);
		expect(
			platform.bodies.map((body) => (body as { orgId: unknown }).orgId),
		).toEqual(["o", null, "o", "o"]);
	});

	it("asks for the list of centers only on the platform", async () => {
		const fetchMock = vi.fn(async () => Response.json({ items: [] }));
		vi.stubGlobal("fetch", fetchMock);
		function Orgs() {
			return <p>{useAdminFeedbackTargetOrgs().fetchStatus}</p>;
		}
		const open = (scope: FeedbackClient["scope"]) =>
			render(
				<QueryClientProvider client={new QueryClient()}>
					<FeedbackTestClient scope={scope}>
						<Orgs />
					</FeedbackTestClient>
				</QueryClientProvider>,
			);
		open("center");
		expect(screen.getByText("idle")).toBeTruthy();
		expect(fetchMock).not.toHaveBeenCalled();
		cleanup();
		open("platform");
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				"/api/admin/feedback/targets/orgs",
				undefined,
			),
		);
	});
});
