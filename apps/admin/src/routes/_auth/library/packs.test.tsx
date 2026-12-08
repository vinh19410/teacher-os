// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	LibraryExerciseView,
	StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	Link: ({ to, children }: { to: string; children?: ReactNode }) => (
		<a href={to}>{children}</a>
	),
	createFileRoute: () => () => ({}),
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
	},
}));

import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	ADMIN_LIBRARY_PACKS_QUERY_KEY,
} from "@/lib/repos/library";
import { AdminLibraryPacksRoute } from "./packs";

const samplePack: StudyPackSummaryView = {
	id: "sys-pack-1",
	orgId: null,
	scope: "system",
	sourcePackId: null,
	title: "Lộ trình 7 ngày",
	description: "Ôn nền tảng",
	level: "B1",
	status: "ready",
	dayCount: 1,
	itemCount: 1,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
};

const sampleExercise1: LibraryExerciseView = {
	id: "ex-1",
	skill: "grammar",
	part: "g1",
	type: "mcq",
	title: "Exercise One",
	band: "6.5",
	level: "B1",
	intro: "",
	passage: "",
	audioUrl: "",
	imageUrl: "",
	transcript: "",
	questions: [],
	optionBank: [],
	note: "",
	status: "ready",
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
};

const sampleExercise2: LibraryExerciseView = {
	...sampleExercise1,
	id: "ex-2",
	title: "Exercise Two",
};

async function waitUntil(assertion: () => void) {
	const deadline = Date.now() + 2000;
	let lastError: unknown;
	while (Date.now() < deadline) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 10));
		});
		try {
			assertion();
			return;
		} catch (error) {
			lastError = error;
		}
	}
	throw lastError;
}

function setInputValue(
	el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
	value: string,
) {
	const proto =
		el instanceof HTMLSelectElement
			? HTMLSelectElement.prototype
			: el instanceof HTMLTextAreaElement
				? HTMLTextAreaElement.prototype
				: HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
	setter?.call(el, value);
	el.dispatchEvent(
		new Event(el instanceof HTMLSelectElement ? "change" : "input", {
			bubbles: true,
		}),
	);
}

describe("AdminLibraryPacksRoute (/library/packs)", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.restoreAllMocks();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		vi.unstubAllGlobals();
	});

	function mountWithClient(client: QueryClient) {
		act(() => {
			root.render(
				<QueryClientProvider client={client}>
					<AdminLibraryPacksRoute />
				</QueryClientProvider>,
			);
		});
	}

	function createTestClient(onQueryError?: (err: unknown) => void) {
		const client = new QueryClient({
			defaultOptions: {
				queries: {
					staleTime: 60_000,
					gcTime: 5 * 60_000,
					retry: false,
				},
			},
		});
		if (onQueryError) {
			client.getQueryCache().config.onError = onQueryError;
		}
		return client;
	}

	it("reuses React Query cache across remounts and invalidates packs independently from exercises", async () => {
		let packsCalls = 0;
		let exercisesCalls = 0;
		let packsList = [samplePack];

		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation((url: string, init?: RequestInit) => {
				if (
					url.includes("/api/admin/library/packs") &&
					init?.method === "POST"
				) {
					const newPack: StudyPackSummaryView = {
						...samplePack,
						id: "sys-pack-2",
						title: "Pack Mới",
					};
					packsList = [...packsList, newPack];
					return Promise.resolve({
						ok: true,
						json: async () => ({ pack: { ...newPack, items: [] } }),
					});
				}
				if (url.includes("/api/admin/library/packs")) {
					packsCalls += 1;
					return Promise.resolve({
						ok: true,
						json: async () => ({ packs: packsList }),
					});
				}
				if (url.includes("/api/admin/library/exercises")) {
					exercisesCalls += 1;
					return Promise.resolve({
						ok: true,
						json: async () => ({ exercises: [sampleExercise1] }),
					});
				}
				return Promise.resolve({ ok: true, json: async () => ({}) });
			}),
		);

		const client = createTestClient();
		mountWithClient(client);

		await waitUntil(() => {
			expect(container.textContent).toContain("Lộ trình 7 ngày");
			expect(container.textContent).toContain("Exercise One");
		});
		expect(packsCalls).toBe(1);
		expect(exercisesCalls).toBe(1);

		// Remount within staleTime: 0 additional network calls
		act(() => {
			root.unmount();
		});
		root = createRoot(container);
		mountWithClient(client);

		await waitUntil(() => {
			expect(container.textContent).toContain("Lộ trình 7 ngày");
		});
		expect(packsCalls).toBe(1);
		expect(exercisesCalls).toBe(1);

		// Create pack -> invalidates ONLY packs, NOT exercises
		const titleInput =
			container.querySelector<HTMLInputElement>("#admin-pack-title");
		expect(titleInput).not.toBeNull();
		act(() => {
			if (titleInput) setInputValue(titleInput, "Pack Mới");
		});
		const submitPackBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent?.includes("Lưu Self Study Plan hệ thống"),
		);
		act(() => {
			submitPackBtn?.click();
		});

		await waitUntil(() => {
			expect(container.textContent).toContain("Pack Mới");
		});
		expect(packsCalls).toBe(2);
		expect(exercisesCalls).toBe(1);
		expect(
			client.getQueryState(ADMIN_LIBRARY_PACKS_QUERY_KEY)?.data,
		).toBeDefined();
		expect(
			client.getQueryState(ADMIN_LIBRARY_EXERCISES_QUERY_KEY)?.data,
		).toBeDefined();
	});

	it("reselects quickExerciseId after deleting selected exercise and supports per-panel error retry + 401 HttpError", async () => {
		const observedErrors: unknown[] = [];
		let failPacksOnce = true;

		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation((url: string, init?: RequestInit) => {
				if (
					url.includes("/api/admin/library/exercises/ex-1") &&
					init?.method === "DELETE"
				) {
					return Promise.resolve({
						ok: true,
						json: async () => ({ ok: true }),
					});
				}
				if (url.includes("/api/admin/library/packs")) {
					if (failPacksOnce) {
						failPacksOnce = false;
						return Promise.resolve({
							ok: false,
							status: 401,
							json: async () => ({
								error: "unauthorized",
								code: "UNAUTHORIZED",
							}),
						});
					}
					return Promise.resolve({
						ok: true,
						json: async () => ({ packs: [] }),
					});
				}
				if (url.includes("/api/admin/library/exercises")) {
					return Promise.resolve({
						ok: true,
						json: async () => ({
							exercises: [sampleExercise1, sampleExercise2],
						}),
					});
				}
				return Promise.resolve({ ok: true, json: async () => ({}) });
			}),
		);

		const client = createTestClient((err) => {
			observedErrors.push(err);
		});
		mountWithClient(client);

		await waitUntil(() => {
			expect(container.textContent).toContain(
				"Không tải được danh sách Self Study Plan hệ thống.",
			);
		});
		expect(observedErrors).toHaveLength(1);
		expect(observedErrors[0]).toBeInstanceOf(HttpError);
		expect((observedErrors[0] as HttpError).status).toBe(401);

		// Exercises panel still loaded cleanly while packs errored
		const quickSelect = container.querySelector<HTMLSelectElement>(
			'select[aria-label="Chọn bài tập thư viện"]',
		);
		expect(quickSelect?.value).toBe("ex-1");

		// Retry packs panel
		const retryBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent?.includes("Thử lại"),
		);
		act(() => {
			retryBtn?.click();
		});
		await waitUntil(() => {
			expect(container.textContent).toContain(
				"Chưa có Self Study Plan hệ thống nào.",
			);
		});

		// Delete ex-1 -> quickExerciseId must switch to ex-2
		const deleteBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent?.includes("Xoá"),
		);
		act(() => {
			deleteBtn?.click();
		});
		await waitUntil(() => {
			const updatedSelect = container.querySelector<HTMLSelectElement>(
				'select[aria-label="Chọn bài tập thư viện"]',
			);
			expect(updatedSelect?.value).toBe("ex-2");
		});
	});
});
