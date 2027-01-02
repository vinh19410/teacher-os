// @vitest-environment jsdom

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	LibraryExerciseView,
	StudyPackDetailView,
} from "@teacher-os/api/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLibraryPackDetailRoute } from "./$packId";

const routerMocks = vi.hoisted(() => ({
	navigate: vi.fn(),
	blocker: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	Link: ({ to, children }: { to: string; children?: ReactNode }) => (
		<a href={to}>{children}</a>
	),
	createFileRoute: () => (opts: unknown) => opts,
	useParams: () => ({ packId: "pack-1" }),
	useNavigate: () => routerMocks.navigate,
	useBlocker: routerMocks.blocker,
}));

const toastMock = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
}));

vi.mock("sonner", () => ({
	toast: toastMock,
}));

function makeClient() {
	return new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(client: QueryClient) {
	if (root) {
		act(() => root?.unmount());
		container?.remove();
	}
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<QueryClientProvider client={client}>
				<AdminLibraryPackDetailRoute />
			</QueryClientProvider>,
		);
	});
}

async function waitUntil(assertion: () => void) {
	const deadline = Date.now() + 3000;
	let lastError: unknown;
	while (Date.now() < deadline) {
		await act(async () => {
			await new Promise((r) => setTimeout(r, 15));
		});
		try {
			assertion();
			return;
		} catch (e) {
			lastError = e;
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
	act(() => {
		setter?.call(el, value);
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

const sampleReadingEx: LibraryExerciseView = {
	id: "ex-read-1",
	skill: "reading",
	part: "p1",
	type: "tfng",
	title: "Coral Reefs",
	band: "6.5",
	level: "IELTS Foundation",
	intro: "",
	passage: "<p>Passage text</p>",
	transcript: "",
	audioUrl: "",
	hasAudio: false,
	audioName: "",
	audioSource: "none",
	youtubeId: null,
	imageUrl: "/public/library-images/spex-1.png",
	questions: [
		{
			stem: "Q1?",
			opts: null,
			answer: "TRUE",
			alts: "",
			type: null,
			pin: null,
		},
	],
	optionBank: [],
	note: "",
	status: "ready",
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
};

const sampleGrammarEx: LibraryExerciseView = {
	...sampleReadingEx,
	id: "ex-gram-2",
	skill: "grammar",
	part: "g1",
	type: "gap",
	title: "Conditionals",
	passage: "",
	imageUrl: "",
	questions: [
		{
			stem: "If he ____ hard.",
			opts: null,
			answer: "works",
			alts: "",
			type: null,
			pin: null,
		},
	],
};

const samplePack: StudyPackDetailView = {
	id: "pack-1",
	orgId: null,
	scope: "system",
	sourcePackId: null,
	title: "Starter 7 Days",
	description: "Original description",
	level: "IELTS Foundation",
	status: "ready",
	dayCount: 1,
	itemCount: 2,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
	items: [
		{
			id: "item-1",
			dayIndex: 1,
			position: 0,
			sourceKind: "library_exercise",
			sourceId: "ex-read-1",
			title: "Coral Reefs",
			skill: "reading",
			part: "p1",
			type: "tfng",
			level: "IELTS Foundation",
			status: "ready",
			note: "Day 1 note",
		},
		{
			id: "item-2",
			dayIndex: 1,
			position: 1,
			sourceKind: "library_test_part",
			sourceId: "tp-read-1",
			title: "Full Test Passage 1",
			skill: "reading",
			part: "p1",
			type: "tfng",
			level: "IELTS Foundation",
			status: "ready",
			note: "Part ref",
		},
	],
};

beforeEach(() => {
	vi.restoreAllMocks();
	routerMocks.navigate.mockReset();
	routerMocks.blocker.mockReset();
	toastMock.success.mockReset();
	toastMock.error.mockReset();
});

afterEach(() => {
	act(() => root?.unmount());
	container?.remove();
	root = null;
	container = null;
});

describe("AdminLibraryPackDetailRoute (/library/packs/$packId)", () => {
	it("tải pack detail, đổi ngày/thứ tự/note + thêm bài có sẵn và PUT /packs/:id, đồng thời hiện card chỉ-xem cho library_test_part", async () => {
		const captured: { putBody: Record<string, unknown> | null } = {
			putBody: null,
		};
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				if (
					url.endsWith("/api/admin/library/packs/pack-1") &&
					method === "GET"
				) {
					return { ok: true, json: async () => ({ pack: samplePack }) };
				}
				if (
					url.endsWith("/api/admin/library/packs/pack-1") &&
					method === "PUT"
				) {
					captured.putBody = JSON.parse(String(init?.body ?? "{}")) as Record<
						string,
						unknown
					>;
					return { ok: true, json: async () => ({ pack: samplePack }) };
				}
				if (url.endsWith("/api/admin/library/exercises") && method === "GET") {
					return {
						ok: true,
						json: async () => ({
							exercises: [sampleReadingEx, sampleGrammarEx],
						}),
					};
				}
				if (
					url.endsWith("/api/admin/library/exercises/ex-read-1") &&
					method === "GET"
				) {
					return {
						ok: true,
						json: async () => ({ exercise: sampleReadingEx }),
					};
				}
				return { ok: true, json: async () => ({}) };
			}),
		);

		mount(makeClient());

		await waitUntil(() => {
			expect(container?.textContent).toContain("Starter 7 Days");
			expect(container?.textContent).toContain("Ảnh minh hoạ bài Reading");
		});

		// Chọn item library_test_part -> hiện card chỉ-xem kèm link /library/tests
		const partSelectBtn = Array.from(
			container?.querySelectorAll("button") ?? [],
		).find((b) => b.textContent?.includes("Full Test Passage 1"));
		act(() => {
			partSelectBtn?.click();
		});
		expect(container?.textContent).toContain("Sửa tại Kho đề thi");
		expect(container?.querySelector('a[href="/library/tests"]')).not.toBeNull();

		// Đổi tiêu đề bộ đề + đưa item thứ 2 lên vị trí 0 trong Ngày 1 + thêm Conditionals vào Ngày 2
		const titleInput = container?.querySelector(
			"#pack-meta-title",
		) as HTMLInputElement;
		setInputValue(titleInput, "Starter Updated");

		const moveUpBtn = container?.querySelector(
			'button[aria-label="Đưa \\"Full Test Passage 1\\" lên trong ngày 1"]',
		) as HTMLButtonElement;
		act(() => {
			moveUpBtn.click();
		});

		const addSelect = container?.querySelector(
			"#pack-add-exercise",
		) as HTMLSelectElement;
		setInputValue(addSelect, "ex-gram-2");
		const addBtn = Array.from(container?.querySelectorAll("button") ?? []).find(
			(b) => b.textContent?.includes("Thêm vào lịch buổi học"),
		);
		act(() => {
			addBtn?.click();
		});

		const savePackBtn = Array.from(
			container?.querySelectorAll("button") ?? [],
		).find((b) => b.textContent?.includes("Lưu bộ đề"));
		await act(async () => {
			savePackBtn?.click();
			await Promise.resolve();
		});

		await waitUntil(() => {
			expect(captured.putBody).not.toBeNull();
		});
		expect(captured.putBody?.title).toBe("Starter Updated");
		const savedItems = captured.putBody?.items as Array<{
			dayIndex: number;
			sourceKind: string;
			sourceId: string;
		}>;
		expect(savedItems.map((i) => `${i.dayIndex}:${i.sourceId}`)).toEqual([
			"1:tp-read-1",
			"1:ex-read-1",
			"2:ex-gram-2",
		]);
		expect(toastMock.success).toHaveBeenCalledWith(
			expect.stringContaining("Đã lưu thay đổi bộ đề"),
		);
	}, 15_000);

	it("xử lý xoá bộ đề: 409 hiện thông báo tiếng Việt, 200 điều hướng về /library/packs", async () => {
		let deleteStatus = 409;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				if (
					url.endsWith("/api/admin/library/packs/pack-1") &&
					method === "GET"
				) {
					return { ok: true, json: async () => ({ pack: samplePack }) };
				}
				if (
					url.endsWith("/api/admin/library/packs/pack-1") &&
					method === "DELETE"
				) {
					return {
						ok: deleteStatus < 300,
						status: deleteStatus,
						json: async () =>
							deleteStatus === 409
								? { error: "Assigned to class" }
								: { ok: true },
					};
				}
				if (url.endsWith("/api/admin/library/exercises") && method === "GET") {
					return {
						ok: true,
						json: async () => ({ exercises: [sampleReadingEx] }),
					};
				}
				if (
					url.endsWith("/api/admin/library/exercises/ex-read-1") &&
					method === "GET"
				) {
					return {
						ok: true,
						json: async () => ({ exercise: sampleReadingEx }),
					};
				}
				return { ok: true, json: async () => ({}) };
			}),
		);

		mount(makeClient());

		await waitUntil(() => {
			expect(container?.textContent).toContain("Starter 7 Days");
		});

		const openDeleteBtn = Array.from(
			container?.querySelectorAll("button") ?? [],
		).find((b) => b.textContent?.includes("Xoá bộ đề"));
		act(() => {
			openDeleteBtn?.click();
		});

		const confirmBtn = Array.from(
			container?.querySelectorAll("button") ?? [],
		).find((b) => b.textContent?.includes("Xác nhận xoá"));
		await act(async () => {
			confirmBtn?.click();
			await Promise.resolve();
		});

		await waitUntil(() => {
			expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
				"đang được gán cho lớp học",
			);
		});

		deleteStatus = 200;
		await act(async () => {
			confirmBtn?.click();
			await Promise.resolve();
		});

		await waitUntil(() => {
			expect(routerMocks.navigate).toHaveBeenCalledWith({
				to: "/library/packs",
			});
		});
	}, 15_000);
});
