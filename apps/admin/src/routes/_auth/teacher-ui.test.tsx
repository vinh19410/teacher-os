// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AdminTeacherUiRow } from "@teacher-os/api/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AdminTeacherUiRoute } from "./teacher-ui";

let container: HTMLDivElement;
let root: Root;
let teachers: AdminTeacherUiRow[];
let writes: Array<{ url: string; method: string; body: unknown }>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	writes = [];
	teachers = [
		{
			userId: "t-1",
			name: "Giáo viên Một",
			email: "mot@test.local",
			mode: "classic",
			locked: false,
			updatedAt: null,
		},
		{
			userId: "t-2",
			name: "Giáo viên Hai",
			email: "hai@test.local",
			mode: "simple",
			locked: false,
			updatedAt: "2026-12-26T00:00:00.000Z",
		},
	];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = String(input);
		const method = init?.method ?? "GET";
		let body: unknown = { teachers };
		if (method !== "GET") {
			const payload = JSON.parse(String(init?.body));
			writes.push({ url, method, body: payload });
			if (url.endsWith("/disable-all")) {
				teachers = teachers.map((t) => ({ ...t, mode: "classic" }));
				body = { disabled: 1 };
			} else {
				const id = url.split("/").at(-1);
				teachers = teachers.map((t) =>
					t.userId === id ? { ...t, mode: payload.mode } : t,
				);
				body = { teacher: teachers.find((t) => t.userId === id) };
			}
		}
		return {
			ok: true,
			status: 200,
			json: () => Promise.resolve(body),
		} as Response;
	});
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

function pressed(): string[] {
	return [...container.querySelectorAll('[aria-pressed="true"]')].map(
		(el) => el.textContent ?? "",
	);
}

const buttonNamed = (scope: ParentNode, text: string) =>
	[...scope.querySelectorAll("button")].find(
		(el) => el.textContent === text,
	) as HTMLButtonElement;

function renderRoute() {
	act(() => {
		root.render(
			<QueryClientProvider
				client={
					new QueryClient({ defaultOptions: { queries: { retry: false } } })
				}
			>
				<AdminTeacherUiRoute />
			</QueryClientProvider>,
		);
	});
}

it("switches one teacher, then turns the simple interface off for everyone", async () => {
	renderRoute();
	await vi.waitFor(() => expect(pressed()).toEqual(["Đầy đủ", "Gọn"]));

	const firstRow = container.querySelector(
		'[data-testid="teacher-ui-row"]',
	) as HTMLElement;
	await act(async () => buttonNamed(firstRow, "Gọn").click());
	await vi.waitFor(() => expect(pressed()).toEqual(["Gọn", "Gọn"]));

	await act(async () =>
		buttonNamed(container, "Tắt giao diện gọn cho tất cả").click(),
	);
	await vi.waitFor(() => expect(pressed()).toEqual(["Đầy đủ", "Đầy đủ"]));

	expect(
		writes.map((w) => [w.method, w.url.split("/api/")[1], w.body]),
	).toEqual([
		["PUT", "admin/teacher-ui/t-1", { mode: "simple" }],
		["POST", "admin/teacher-ui/disable-all", {}],
	]);
});

it("locks the choice for class teachers", async () => {
	teachers = teachers.map((t) => ({ ...t, mode: "simple", locked: true }));
	renderRoute();
	await vi.waitFor(() => expect(pressed()).toEqual(["Gọn", "Gọn"]));
	expect(buttonNamed(container, "Đầy đủ").disabled).toBe(true);
	expect(container.textContent).toContain("luôn dùng giao diện gọn");
});

it("can still turn everyone off when the list fails to load", async () => {
	vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error("offline"));
	renderRoute();
	await act(async () =>
		buttonNamed(container, "Tắt giao diện gọn cho tất cả").click(),
	);
	await vi.waitFor(() =>
		expect(writes.map((w) => w.url.split("/api/")[1])).toEqual([
			"admin/teacher-ui/disable-all",
		]),
	);
});
