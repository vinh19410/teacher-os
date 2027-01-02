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

const navigateMock = vi.fn();
let currentSearch: {
	pack?: string;
	image?: "all" | "has" | "missing";
	q?: string;
} = {};

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		to,
		params,
		children,
	}: {
		to: string;
		params?: Record<string, string>;
		children?: ReactNode;
	}) => {
		const href = params
			? Object.entries(params).reduce(
					(acc, [k, v]) => acc.replace(`$${k}`, encodeURIComponent(v)),
					to,
				)
			: to;
		return <a href={href}>{children}</a>;
	},
	createFileRoute: () => (opts: unknown) => opts,
	useSearch: () => currentSearch,
	useNavigate: () => navigateMock,
}));

const toastMock = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
}));

vi.mock("sonner", () => ({
	toast: toastMock,
}));

import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	ADMIN_LIBRARY_PACKS_QUERY_KEY,
} from "@/lib/repos/library";
import { AdminLibraryPacksRoute } from "./index";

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
	hasAudio: false,
	audioName: "",
	audioSource: "none",
	youtubeId: null,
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
		currentSearch = {};
		navigateMock.mockReset();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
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

describe("AdminLibraryPacksRoute — Self Study Reading Illustrations workspace", () => {
	let container: HTMLDivElement;
	let root: Root;

	const readingIllustrated: LibraryExerciseView = {
		...sampleExercise1,
		id: "ex-read-1",
		skill: "reading",
		part: "p1",
		type: "mcq",
		title: "Buổi 1 — Disney theme park",
		passage: "<p>Disney plans to build a theme park in Abu Dhabi.</p>",
		imageUrl: "/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
	};

	const readingMissing: LibraryExerciseView = {
		...sampleExercise1,
		id: "ex-read-2",
		skill: "reading",
		part: "p2",
		type: "tfng",
		title: "Buổi 3 — Solar trains",
		passage: "<p>High speed solar trains connect cities.</p>",
		imageUrl: "",
	};

	const readingDiagram: LibraryExerciseView = {
		...sampleExercise1,
		id: "ex-read-diagram",
		skill: "reading",
		part: "p1",
		type: "diagram",
		title: "Diagram labeling",
		passage: "<p>Label the turbine diagram.</p>",
		imageUrl: "https://cdn.example.com/diagram.png",
	};

	beforeEach(() => {
		vi.restoreAllMocks();
		currentSearch = {};
		navigateMock.mockReset();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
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
		vi.useRealTimers();
	});

	function createClient() {
		return new QueryClient({
			defaultOptions: {
				queries: { staleTime: 60_000, gcTime: 5 * 60_000, retry: false },
			},
		});
	}

	function mount(client: QueryClient) {
		act(() => {
			root.render(
				<QueryClientProvider client={client}>
					<AdminLibraryPacksRoute />
				</QueryClientProvider>,
			);
		});
	}

	it("filters only eligible non-diagram Reading exercises, lazily loads pack detail, and supports image status + debounced search", async () => {
		let packDetailCalls = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation((url: string) => {
				if (url.includes("/api/admin/library/packs/sys-pack-1")) {
					packDetailCalls += 1;
					return Promise.resolve({
						ok: true,
						json: async () => ({
							pack: {
								...samplePack,
								items: [
									{
										id: "item-1",
										dayIndex: 2,
										position: 0,
										sourceKind: "library_exercise",
										sourceId: "ex-read-2",
										title: readingMissing.title,
										skill: "reading",
										part: "p2",
										type: "tfng",
										level: "B1",
										status: "ready",
										note: "",
									},
									{
										id: "item-2",
										dayIndex: 2,
										position: 1,
										sourceKind: "library_exercise",
										sourceId: "ex-1",
										title: sampleExercise1.title,
										skill: "grammar",
										part: "g1",
										type: "mcq",
										level: "B1",
										status: "ready",
										note: "",
									},
								],
							},
						}),
					});
				}
				if (url.includes("/api/admin/library/packs")) {
					return Promise.resolve({
						ok: true,
						json: async () => ({ packs: [samplePack] }),
					});
				}
				if (url.includes("/api/admin/library/exercises")) {
					return Promise.resolve({
						ok: true,
						json: async () => ({
							exercises: [
								sampleExercise1,
								readingIllustrated,
								readingMissing,
								readingDiagram,
							],
						}),
					});
				}
				return Promise.resolve({ ok: true, json: async () => ({}) });
			}),
		);

		const client = createClient();
		mount(client);

		await waitUntil(() => {
			expect(
				container.querySelector(
					'[data-testid="self-study-exercise-item-ex-read-1"]',
				),
			).not.toBeNull();
		});
		expect(packDetailCalls).toBe(0);
		expect(
			container.querySelector(
				'[data-testid="self-study-exercise-item-ex-read-2"]',
			),
		).not.toBeNull();
		expect(
			container.querySelector('[data-testid="self-study-exercise-item-ex-1"]'),
		).toBeNull();
		expect(
			container.querySelector(
				'[data-testid="self-study-exercise-item-ex-read-diagram"]',
			),
		).toBeNull();

		// Select pack -> triggers lazy pack detail fetch and narrows list to ex-read-2
		currentSearch = { pack: "sys-pack-1" };
		mount(client);

		await waitUntil(() => {
			expect(packDetailCalls).toBe(1);
			expect(
				container.querySelector(
					'[data-testid="self-study-exercise-item-ex-read-1"]',
				),
			).toBeNull();
			expect(
				container.querySelector(
					'[data-testid="self-study-exercise-item-ex-read-2"]',
				),
			).not.toBeNull();
		});

		// Image filter + search
		currentSearch = { image: "has", q: "Disney" };
		mount(client);
		await waitUntil(() => {
			expect(
				container.querySelector(
					'[data-testid="self-study-exercise-item-ex-read-1"]',
				),
			).not.toBeNull();
			expect(
				container.querySelector(
					'[data-testid="self-study-exercise-item-ex-read-2"]',
				),
			).toBeNull();
		});

		// Typing in search box debounces 300ms before navigating
		const searchInput = container.querySelector<HTMLInputElement>(
			'[data-testid="self-study-image-search"]',
		);
		expect(searchInput).not.toBeNull();
		act(() => {
			if (searchInput) setInputValue(searchInput, "Solar");
		});
		await waitUntil(() => {
			expect(navigateMock).toHaveBeenCalledWith(
				expect.objectContaining({
					search: expect.objectContaining({ q: "Solar" }),
				}),
			);
		});
	});

	it("supports AI generate/regenerate, manual URL save, clear, file upload validation, error mapping, and race-safe exercise switching", async () => {
		let resolvePendingGen: ((value: Response) => void) | null = null;
		const fetchCalls: Array<{ url: string; method: string; body?: string }> =
			[];

		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation((url: string, init?: RequestInit) => {
				const method = init?.method ?? "GET";
				fetchCalls.push({
					url,
					method,
					body: typeof init?.body === "string" ? init.body : undefined,
				});
				if (url.includes("/api/admin/library/packs")) {
					return Promise.resolve({
						ok: true,
						json: async () => ({ packs: [] }),
					});
				}
				if (
					url.includes("/api/admin/library/exercises") &&
					!url.includes("/image")
				) {
					return Promise.resolve({
						ok: true,
						json: async () => ({
							exercises: [readingMissing, readingIllustrated],
						}),
					});
				}
				if (url.endsWith("/exercises/ex-read-2/image/generate")) {
					return new Promise<Response>((resolve) => {
						resolvePendingGen = resolve;
					});
				}
				if (url.endsWith("/exercises/ex-read-1/image") && method === "PATCH") {
					const parsed = JSON.parse(String(init?.body)) as { imageUrl: string };
					return Promise.resolve({
						ok: true,
						json: async () => ({
							exercise: { ...readingIllustrated, imageUrl: parsed.imageUrl },
							propagatedCount: parsed.imageUrl === "" ? 2 : 1,
						}),
					});
				}
				if (url.endsWith("/exercises/ex-read-1/image") && method === "PUT") {
					return Promise.resolve({
						ok: false,
						status: 422,
						json: async () => ({
							error: "blocked",
							code: "EXERCISE_IMAGE_GEN_CONTENT_BLOCKED",
						}),
					});
				}
				return Promise.resolve({ ok: true, json: async () => ({}) });
			}),
		);

		const client = createClient();
		mount(client);

		await waitUntil(() => {
			expect(
				container.querySelector('[data-testid="exercise-image-ai-generate"]'),
			).not.toBeNull();
		});

		// ex-read-2 is selected first (missing image -> force: false)
		const promptInput = container.querySelector<HTMLTextAreaElement>(
			'[data-testid="exercise-image-ai-prompt"]',
		);
		const genBtn = container.querySelector<HTMLButtonElement>(
			'[data-testid="exercise-image-ai-generate"]',
		);
		expect(genBtn?.textContent).toContain("Tạo ảnh AI");
		act(() => {
			if (promptInput) setInputValue(promptInput, "Solar train on viaduct");
		});
		act(() => {
			genBtn?.click();
		});
		await waitUntil(() => {
			expect(resolvePendingGen).not.toBeNull();
		});
		const genCall = fetchCalls.find((c) =>
			c.url.endsWith("/exercises/ex-read-2/image/generate"),
		);
		expect(JSON.parse(genCall?.body ?? "{}")).toEqual({
			prompt: "Solar train on viaduct",
			force: false,
		});

		// Switch to ex-read-1 WHILE ex-read-2 generation is still pending
		const ex1Btn = container.querySelector<HTMLButtonElement>(
			'[data-testid="self-study-exercise-item-ex-read-1"]',
		);
		act(() => {
			ex1Btn?.click();
		});
		await waitUntil(() => {
			const urlInput = container.querySelector<HTMLInputElement>(
				'[data-testid="exercise-image-url-input"]',
			);
			expect(urlInput?.value).toBe(readingIllustrated.imageUrl);
		});

		// Resolve ex-read-2 generation -> must update ex-read-2 in cache WITHOUT overwriting ex-read-1's URL input!
		act(() => {
			resolvePendingGen?.(
				new Response(
					JSON.stringify({
						exercise: {
							...readingMissing,
							imageUrl: "/public/library-images/spex-new-gen.png",
						},
						propagatedCount: 3,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
		});

		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				expect.stringContaining("đồng bộ 3"),
			);
		});
		const urlInputAfter = container.querySelector<HTMLInputElement>(
			'[data-testid="exercise-image-url-input"]',
		);
		expect(urlInputAfter?.value).toBe(readingIllustrated.imageUrl);

		// Invalid client upload (e.g. .svg) is rejected without hitting network
		const fileInput = container.querySelector<HTMLInputElement>(
			'[data-testid="exercise-image-file-input"]',
		);
		const badFile = new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" });
		const callsBeforeUpload = fetchCalls.length;
		act(() => {
			if (fileInput) {
				Object.defineProperty(fileInput, "files", {
					value: [badFile],
					configurable: true,
				});
				fileInput.dispatchEvent(new Event("change", { bubbles: true }));
			}
		});
		await waitUntil(() => {
			expect(toastMock.error).toHaveBeenCalledWith(
				expect.stringContaining("PNG, JPG hoặc WebP"),
			);
		});
		expect(fetchCalls.length).toBe(callsBeforeUpload);

		// Manual URL save & clear
		act(() => {
			if (urlInputAfter) {
				setInputValue(urlInputAfter, "https://cdn.example.com/custom-new.webp");
			}
		});
		const saveUrlBtn = container.querySelector<HTMLButtonElement>(
			'[data-testid="exercise-image-url-save"]',
		);
		act(() => {
			saveUrlBtn?.click();
		});
		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				expect.stringContaining("đồng bộ 1"),
			);
		});

		const clearBtn = container.querySelector<HTMLButtonElement>(
			'[data-testid="exercise-image-clear"]',
		);
		act(() => {
			clearBtn?.click();
		});
		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				expect.stringContaining("đồng bộ 2"),
			);
		});
	});

	it("surfaces EXERCISE_IMAGE_GEN_CONTENT_BLOCKED alert and isolates pack-detail error list", async () => {
		currentSearch = { pack: "pack-broken" };
		vi.stubGlobal(
			"fetch",
			vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				if (url.endsWith("/api/admin/library/packs")) {
					return Promise.resolve({
						ok: true,
						json: async () => ({
							packs: [
								{
									id: "pack-broken",
									scope: "system",
									orgId: null,
									sourcePackId: null,
									title: "Broken Pack",
									description: "",
									level: "B1",
									status: "ready",
									dayCount: 1,
									itemCount: 1,
									createdAt: "2026-12-01T00:00:00.000Z",
									updatedAt: "2026-12-01T00:00:00.000Z",
								} satisfies StudyPackSummaryView,
							],
						}),
					});
				}
				if (url.includes("/api/admin/library/packs/pack-broken")) {
					return Promise.resolve({
						ok: false,
						status: 500,
						json: async () => ({ error: "boom" }),
					});
				}
				if (
					url.includes("/api/admin/library/exercises") &&
					!url.includes("/image")
				) {
					return Promise.resolve({
						ok: true,
						json: async () => ({ exercises: [readingIllustrated] }),
					});
				}
				if (
					url.endsWith("/exercises/ex-read-1/image/generate") &&
					method === "POST"
				) {
					return Promise.resolve({
						ok: false,
						status: 422,
						json: async () => ({
							error: "Content blocked",
							code: "EXERCISE_IMAGE_GEN_CONTENT_BLOCKED",
						}),
					});
				}
				return Promise.resolve({ ok: true, json: async () => ({}) });
			}),
		);

		const client = createClient();
		mount(client);

		await waitUntil(() => {
			expect(container.textContent).toContain(
				"Không tải được danh sách bài trong bộ Self Study Plan đã chọn.",
			);
		});
		// Pack detail failure must NOT fall back to listing all unfiltered exercises
		expect(
			container.querySelector(
				'[data-testid="self-study-exercise-item-ex-read-1"]',
			),
		).toBeNull();
		expect(container.textContent).not.toContain(
			"Không có bài Reading đủ điều kiện khớp bộ lọc hiện tại.",
		);

		// Reset pack filter to all exercises and trigger 422 content-blocked generate error
		act(() => {
			currentSearch = {};
		});
		mount(createClient());

		await waitUntil(() => {
			expect(
				container.querySelector('[data-testid="exercise-image-ai-generate"]'),
			).not.toBeNull();
		});
		act(() => {
			container
				.querySelector<HTMLButtonElement>(
					'[data-testid="exercise-image-ai-generate"]',
				)
				?.click();
		});
		await waitUntil(() => {
			const alertEl = container.querySelector('[role="alert"]');
			expect(alertEl?.textContent).toContain("bộ lọc an toàn nội dung từ chối");
		});
	});

	it("hiển thị link Chỉnh sửa tới /library/packs/$packId và mở LibraryExerciseEditorDialog cho bài tập lẻ", async () => {
		const updatedExercise: LibraryExerciseView = {
			...sampleExercise1,
			title: "Exercise One Edited",
			questions: [
				{
					stem: "She ____ here.",
					opts: ["live", "lives", "lived", "living"],
					answer: "B",
					alts: "",
					type: null,
					pin: null,
				},
			],
		};
		const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();
			if (url.endsWith("/api/admin/library/packs")) {
				return Promise.resolve({
					ok: true,
					json: async () => ({ packs: [samplePack] }),
				});
			}
			if (url.endsWith("/api/admin/library/exercises")) {
				return Promise.resolve({
					ok: true,
					json: async () => ({
						exercises: [
							{
								...sampleExercise1,
								questions: updatedExercise.questions,
							},
						],
					}),
				});
			}
			if (
				url.endsWith("/api/admin/library/exercises/ex-1") &&
				method === "GET"
			) {
				return Promise.resolve({
					ok: true,
					json: async () => ({
						exercise: {
							...sampleExercise1,
							questions: updatedExercise.questions,
						},
					}),
				});
			}
			if (
				url.endsWith("/api/admin/library/exercises/ex-1") &&
				method === "PUT"
			) {
				return Promise.resolve({
					ok: true,
					json: async () => ({
						exercise: updatedExercise,
						propagatedCount: 1,
					}),
				});
			}
			return Promise.resolve({ ok: true, json: async () => ({}) });
		});
		vi.stubGlobal("fetch", fetchSpy);

		const client = createClient();
		mount(client);

		await waitUntil(() => {
			expect(
				container.querySelector('a[href="/library/packs/sys-pack-1"]'),
			).not.toBeNull();
		});

		const editButtons = Array.from(
			container.querySelectorAll<HTMLButtonElement>("button"),
		).filter((btn) => btn.textContent?.trim() === "Chỉnh sửa");
		expect(editButtons.length).toBeGreaterThanOrEqual(1);

		act(() => {
			editButtons[0]?.click();
		});

		await waitUntil(() => {
			expect(container.querySelector('[role="dialog"]')).not.toBeNull();
		});
		expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
			"Chỉnh sửa bài tập",
		);
	});
});

describe("AdminLibraryPacksRoute — quick publish & unpublish exercises", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.restoreAllMocks();
		currentSearch = {};
		navigateMock.mockReset();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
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

	function createClient() {
		return new QueryClient({
			defaultOptions: {
				queries: { staleTime: 60_000, gcTime: 5 * 60_000, retry: false },
			},
		});
	}

	function mount(client: QueryClient) {
		act(() => {
			root.render(
				<QueryClientProvider client={client}>
					<AdminLibraryPacksRoute />
				</QueryClientProvider>,
			);
		});
	}

	it("toggles draft -> ready and ready -> draft in cache without refetching packs, and surfaces 409/400 errors with quick edit", async () => {
		let packsCalls = 0;
		const draftEx: LibraryExerciseView = {
			...sampleExercise1,
			id: "ex-draft",
			title: "Draft Grammar Exercise",
			status: "draft",
		};
		const readyEx: LibraryExerciseView = {
			...sampleExercise2,
			id: "ex-ready-in-pack",
			title: "Ready In Pack Exercise",
			status: "ready",
		};
		const incompleteDraft: LibraryExerciseView = {
			...sampleExercise1,
			id: "ex-incomplete",
			title: "Incomplete Draft Exercise",
			status: "draft",
		};

		const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();
			if (url.endsWith("/api/admin/library/packs")) {
				packsCalls += 1;
				return Promise.resolve({
					ok: true,
					json: async () => ({ packs: [samplePack] }),
				});
			}
			if (url.endsWith("/api/admin/library/exercises")) {
				return Promise.resolve({
					ok: true,
					json: async () => ({
						exercises: [draftEx, readyEx, incompleteDraft],
					}),
				});
			}
			if (
				url.endsWith("/api/admin/library/exercises/ex-draft/status") &&
				method === "PATCH"
			) {
				const parsed = JSON.parse(String(init?.body)) as {
					status: "draft" | "ready";
				};
				return Promise.resolve({
					ok: true,
					json: async () => ({
						exercise: { ...draftEx, status: parsed.status },
						propagatedCount: 0,
					}),
				});
			}
			if (
				url.endsWith("/api/admin/library/exercises/ex-ready-in-pack/status") &&
				method === "PATCH"
			) {
				return Promise.resolve({
					ok: false,
					status: 409,
					json: async () => ({
						error: "exercise is referenced by a study pack",
						code: "EXERCISE_REFERENCED_BY_PACK",
					}),
				});
			}
			if (
				url.endsWith("/api/admin/library/exercises/ex-incomplete/status") &&
				method === "PATCH"
			) {
				return Promise.resolve({
					ok: false,
					status: 400,
					json: async () => ({
						error: "answer required when ready",
						code: "EXERCISE_NOT_READY",
						issues: [
							{
								path: "questions.0.answer",
								message: "answer required when ready",
							},
						],
					}),
				});
			}
			if (
				url.endsWith("/api/admin/library/exercises/ex-incomplete") &&
				method === "GET"
			) {
				return Promise.resolve({
					ok: true,
					json: async () => ({ exercise: incompleteDraft }),
				});
			}
			return Promise.resolve({ ok: true, json: async () => ({}) });
		});
		vi.stubGlobal("fetch", fetchMock);

		const client = createClient();
		mount(client);

		await waitUntil(() => {
			expect(container.textContent).toContain("Draft Grammar Exercise");
		});
		expect(packsCalls).toBe(1);

		// 1. Draft -> Ready
		const publishBtns = Array.from(
			container.querySelectorAll<HTMLButtonElement>("button"),
		).filter((btn) => btn.textContent?.includes("Đặt Sẵn sàng"));
		expect(publishBtns).toHaveLength(2);
		act(() => {
			publishBtns[0]?.click();
		});

		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã chuyển bài tập sang Sẵn sàng.",
			);
			const row = Array.from(container.querySelectorAll("li")).find((li) =>
				li.textContent?.includes("Draft Grammar Exercise"),
			);
			expect(row?.textContent).toContain("Sẵn sàng");
		});
		expect(packsCalls).toBe(1);

		// 2. Ready -> Draft on ex-draft succeeds
		const draftRow = Array.from(container.querySelectorAll("li")).find((li) =>
			li.textContent?.includes("Draft Grammar Exercise"),
		);
		const revertDraftBtn = Array.from(
			draftRow?.querySelectorAll<HTMLButtonElement>("button") ?? [],
		).find((btn) => btn.textContent?.includes("Hạ về nháp"));
		act(() => {
			revertDraftBtn?.click();
		});
		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã hạ bài tập về bản nháp.",
			);
			const row = Array.from(container.querySelectorAll("li")).find((li) =>
				li.textContent?.includes("Draft Grammar Exercise"),
			);
			expect(row?.textContent).toContain("Nháp");
		});

		// 3. Ready -> Draft on referenced exercise returns 409 Vietnamese toast
		const packRow = Array.from(container.querySelectorAll("li")).find((li) =>
			li.textContent?.includes("Ready In Pack Exercise"),
		);
		const packRevertBtn = Array.from(
			packRow?.querySelectorAll<HTMLButtonElement>("button") ?? [],
		).find((btn) => btn.textContent?.includes("Hạ về nháp"));
		act(() => {
			packRevertBtn?.click();
		});
		await waitUntil(() => {
			expect(toastMock.error).toHaveBeenCalledWith(
				"Không thể hạ về bản nháp vì bài tập đang nằm trong Self Study Plan.",
			);
		});

		// 4. Draft -> Ready on incomplete exercise shows inline alert + opens edit dialog
		const incompleteRow = Array.from(container.querySelectorAll("li")).find(
			(li) => li.textContent?.includes("Incomplete Draft Exercise"),
		);
		const incompletePublishBtn = Array.from(
			incompleteRow?.querySelectorAll<HTMLButtonElement>("button") ?? [],
		).find((btn) => btn.textContent?.includes("Đặt Sẵn sàng"));
		act(() => {
			incompletePublishBtn?.click();
		});
		await waitUntil(() => {
			const alertEl = container.querySelector('[role="alert"]');
			expect(alertEl?.textContent).toContain("Incomplete Draft Exercise");
			expect(alertEl?.textContent).toContain("Thiếu đáp án cho câu hỏi.");
		});

		const openEditBtn = Array.from(
			container.querySelectorAll<HTMLButtonElement>('[role="alert"] button'),
		).find((btn) => btn.textContent?.includes("Mở chỉnh sửa"));
		act(() => {
			openEditBtn?.click();
		});
		await waitUntil(() => {
			expect(container.querySelector('[role="dialog"]')).not.toBeNull();
		});
	});
});
