// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigateMock = vi.fn();

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: Record<string, unknown>) => ({
		...options,
		options,
	}),
	Link: ({ to, children }: { to: string; children?: ReactNode }) => (
		<a href={to}>{children}</a>
	),
	useNavigate: () => navigateMock,
}));

import { Route as NewTestRouteDef } from "./new";

const NewTestRoute =
	(
		NewTestRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(NewTestRouteDef as unknown as { component: React.ComponentType }).component;

describe("NewTestRoute (/library/tests/new, #1235)", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		navigateMock.mockReset();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("loads collection/group suggestions from lightweight /tests/facets instead of unpaginated /tests", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					collections: ["Cambridge 18", "Cambridge 19"],
					groups: ["Test 1", "Test 2"],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		);
		vi.stubGlobal("fetch", fetchMock);

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		await act(async () => {
			root.render(
				<QueryClientProvider client={client}>
					<NewTestRoute />
				</QueryClientProvider>,
			);
		});

		await vi.waitFor(() => {
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});
		expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
			/\/api\/admin\/library\/tests\/facets$/,
		);
		await vi.waitFor(() => {
			const options = Array.from(container.querySelectorAll("datalist option"));
			const values = options.map((opt) => opt.getAttribute("value"));
			expect(values).toContain("Cambridge 18");
			expect(values).toContain("Test 1");
		});
	});
});
