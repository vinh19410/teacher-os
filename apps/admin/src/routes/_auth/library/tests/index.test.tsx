// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	LibraryTestListItem,
	LibraryTestListPageResponse,
} from "@teacher-os/api/library-contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibrarySearchParams } from "@/components/library/library-filters";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const navigateMock = vi.fn();
let currentSearch: LibrarySearchParams = {};

const toastMock = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
}));

vi.mock("sonner", () => ({
	toast: toastMock,
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
	useNavigate: () => navigateMock,
	useSearch: () => currentSearch,
	Link: ({
		children,
		className,
		to,
	}: {
		children?: ReactNode;
		className?: string;
		to?: string;
	}) => (
		<a href={to ?? "#"} className={className}>
			{children}
		</a>
	),
}));

import { LibraryTestsRoute } from "./index";

function makeTestItem(id: string, title: string) {
	return {
		id,
		title,
		description: null,
		skill: "reading",
		timeLimitSeconds: 3600,
		collection: "Cambridge 18",
		testGroup: "TEST 1",
		status: "ready",
		createdAt: "2026-10-01T00:00:00.000Z",
		updatedAt: "2026-10-02T00:00:00.000Z",
		partCount: 3,
		questionCount: 40,
		hasAllAudio: true,
	};
}

function jsonResponse(status: number, body: unknown): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body),
	} as Response;
}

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

describe("LibraryTestsRoute (phân trang phía server)", () => {
	let container: HTMLDivElement;
	let root: Root;
	let queryClient: QueryClient;
	const fetchMock = vi.fn();

	beforeEach(() => {
		currentSearch = {};
		navigateMock.mockReset();
		fetchMock.mockReset();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
		vi.stubGlobal("fetch", fetchMock);
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		queryClient.clear();
		vi.unstubAllGlobals();
	});

	function mountRoute() {
		act(() => {
			root.render(
				<QueryClientProvider client={queryClient}>
					<LibraryTestsRoute />
				</QueryClientProvider>,
			);
		});
	}

	it("tải dữ liệu phân trang, hiển thị chip count từ server, một vùng aria-live và chuyển trang với replace: false", async () => {
		const payload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t1", "Reading Test 1")],
			total: 25,
			page: 1,
			pageSize: 20,
			totalPages: 2,
			counts: {
				skill: { reading: 15, listening: 10 },
				status: { draft: 7, ready: 18 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, payload));

		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 25 bộ đề (18 đã xuất bản · 7 nháp).",
			);
		});

		const calledUrl = new URL(fetchMock.mock.calls[0]?.[0] as string);
		expect(calledUrl.searchParams.get("page")).toBe("1");
		expect(calledUrl.searchParams.get("pageSize")).toBe("20");

		// Chỉ có đúng 1 vùng aria-live="polite" trên trang.
		expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
		expect(container.textContent).toContain("Reading Test 1");
		const statusBadge = [...container.querySelectorAll("span")].find(
			(el) => el.textContent === "Đã xuất bản",
		);
		expect(statusBadge?.className).toContain("whitespace-nowrap");
		const collectionHeader = [...container.querySelectorAll("th")].find((el) =>
			el.textContent?.includes("Bộ sưu tập / Nhóm"),
		);
		expect(collectionHeader?.className).toContain("whitespace-nowrap");
		expect(container.textContent).toContain("Hiển thị 1–20 / 25 bộ đề");

		// Chip count lấy từ counts server.
		const skillGroup = container.querySelector(
			'[aria-label="Lọc theo kỹ năng"]',
		);
		expect(skillGroup?.textContent).toContain("Reading15");
		expect(skillGroup?.textContent).toContain("Listening10");

		// Bấm trang 2 → navigate với replace: false và gọi scrollIntoView.
		const scrollIntoView = vi.fn();
		const tableWrapper =
			container.querySelector("table")?.parentElement?.parentElement;
		if (tableWrapper) {
			tableWrapper.scrollIntoView = scrollIntoView;
		}
		const page2Button = container.querySelector<HTMLButtonElement>(
			'button[aria-label="Trang 2"]',
		);
		act(() => {
			page2Button?.click();
		});
		expect(navigateMock).toHaveBeenCalledWith({
			to: "/library/tests",
			search: { page: 2 },
			replace: false,
		});
		expect(scrollIntoView).toHaveBeenCalledWith({
			behavior: "smooth",
			block: "nearest",
		});
	});

	it("đổi bộ lọc hoặc pageSize trên trang 2 sẽ reset về page 1 với replace: true", async () => {
		currentSearch = { page: 2, pageSize: 10 };
		const payload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t11", "Reading Test 11")],
			total: 25,
			page: 2,
			pageSize: 10,
			totalPages: 3,
			counts: {
				skill: { reading: 15, listening: 10 },
				status: { draft: 7, ready: 18 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, payload));

		mountRoute();
		await waitUntil(() => {
			expect(container.textContent).toContain("Reading Test 11");
		});

		// Bấm chip Listening → bỏ page (reset về 1), giữ pageSize=10, replace: true.
		const listeningChip = Array.from(
			container.querySelectorAll('[aria-label="Lọc theo kỹ năng"] button'),
		).find((btn) => btn.textContent?.startsWith("Listening")) as
			| HTMLButtonElement
			| undefined;
		act(() => {
			listeningChip?.click();
		});
		expect(navigateMock).toHaveBeenLastCalledWith({
			to: "/library/tests",
			search: { skill: "listening", pageSize: 10 },
			replace: true,
		});

		// Đổi pageSize sang 50 → reset page về 1, replace: true.
		const select = container.querySelector("select");
		const valueSetter = Object.getOwnPropertyDescriptor(
			HTMLSelectElement.prototype,
			"value",
		)?.set;
		act(() => {
			valueSetter?.call(select, "50");
			select?.dispatchEvent(new Event("change", { bubbles: true }));
		});
		expect(navigateMock).toHaveBeenLastCalledWith({
			to: "/library/tests",
			search: { pageSize: 50 },
			replace: true,
		});
	});

	it("trang vượt totalPages sẽ tự kẹp về totalPages với replace: true và không nháy empty state", async () => {
		currentSearch = { page: 5, skill: "reading" };
		const payload: LibraryTestListPageResponse = {
			tests: [],
			total: 25,
			page: 5,
			pageSize: 20,
			totalPages: 2,
			counts: {
				skill: { reading: 25, listening: 0 },
				status: { draft: 5, ready: 20 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, payload));

		mountRoute();
		await waitUntil(() => {
			expect(navigateMock).toHaveBeenCalledWith({
				to: "/library/tests",
				search: { skill: "reading", page: 2 },
				replace: true,
			});
		});
		expect(container.textContent).not.toContain(
			"Không có bộ đề nào khớp bộ lọc.",
		);
		expect(container.textContent).not.toContain("Chưa có bộ đề nào.");
	});

	it("xóa bộ đề cuối cùng ở trang cuối → refetch thấy trang rỗng và tự lùi về trang trước", async () => {
		currentSearch = { page: 2, pageSize: 10 };
		let deleted = false;
		fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
			if (init?.method === "DELETE") {
				deleted = true;
				return Promise.resolve(jsonResponse(200, { ok: true }));
			}
			const payload: LibraryTestListPageResponse = deleted
				? {
						tests: [],
						total: 10,
						page: 2,
						pageSize: 10,
						totalPages: 1,
						counts: {
							skill: { reading: 10, listening: 0 },
							status: { draft: 0, ready: 10 },
						},
					}
				: {
						tests: [makeTestItem("t11", "Last Test On Page 2")],
						total: 11,
						page: 2,
						pageSize: 10,
						totalPages: 2,
						counts: {
							skill: { reading: 11, listening: 0 },
							status: { draft: 0, ready: 11 },
						},
					};
			return Promise.resolve(jsonResponse(200, payload));
		});

		mountRoute();
		await waitUntil(() => {
			expect(container.textContent).toContain("Last Test On Page 2");
		});
		queryClient.setQueryData(["admin", "library", "test", "t11"], {
			id: "t11",
			title: "Last Test On Page 2",
		});

		const deleteBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent === "Xóa",
		);
		act(() => {
			deleteBtn?.click();
		});
		const confirmBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent === "Xóa bộ đề",
		);
		act(() => {
			confirmBtn?.click();
		});

		await waitUntil(() => {
			expect(
				queryClient.getQueryData(["admin", "library", "test", "t11"]),
			).toBeUndefined();
			expect(navigateMock).toHaveBeenCalledWith({
				to: "/library/tests",
				search: { pageSize: 10 },
				replace: true,
			});
		});
	});

	it("khi không có kết quả với bộ lọc đang bật → hiện Xóa bộ lọc và làm sạch input + URL", async () => {
		currentSearch = { skill: "listening", q: "missing", pageSize: 10 };
		const payload: LibraryTestListPageResponse = {
			tests: [],
			total: 0,
			page: 1,
			pageSize: 10,
			totalPages: 1,
			counts: {
				skill: { reading: 0, listening: 0 },
				status: { draft: 0, ready: 0 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, payload));

		mountRoute();
		await waitUntil(() => {
			expect(container.textContent).toContain(
				"Không có bộ đề nào khớp bộ lọc.",
			);
		});
		const clearBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent === "Xóa bộ lọc",
		);
		expect(clearBtn).toBeDefined();

		act(() => {
			clearBtn?.click();
		});
		const input = container.querySelector<HTMLInputElement>(
			"#library-test-search",
		);
		expect(input?.value).toBe("");
		expect(navigateMock).toHaveBeenCalledWith({
			to: "/library/tests",
			search: {},
			replace: true,
		});
	});

	it("khi thư viện rỗng hoàn toàn không có bộ lọc → hiện trạng thái tạo bộ đề đầu tiên", async () => {
		const payload: LibraryTestListPageResponse = {
			tests: [],
			total: 0,
			page: 1,
			pageSize: 20,
			totalPages: 1,
			counts: {
				skill: { reading: 0, listening: 0 },
				status: { draft: 0, ready: 0 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, payload));

		mountRoute();
		await waitUntil(() => {
			expect(container.textContent).toContain("Chưa có bộ đề nào.");
		});
		expect(
			container.querySelector('nav[aria-label="Phân trang bộ đề"]'),
		).toBeNull();
	});

	it("xuất bản nhanh và hạ về nháp bộ đề trực tiếp từ TestTable, đồng thời hiển thị lý do khi 400 NOT_READY", async () => {
		let draftItem: LibraryTestListItem = {
			...makeTestItem("t-draft", "Reading Draft Test"),
			status: "draft",
		};
		let readyItem: LibraryTestListItem = {
			...makeTestItem("t-ready", "Reading Ready Test"),
			status: "ready",
		};
		const badDraftItem: LibraryTestListItem = {
			...makeTestItem("t-bad", "Incomplete Draft Test"),
			status: "draft",
		};

		fetchMock.mockImplementation((url: string, init?: RequestInit) => {
			const method = (init?.method ?? "GET").toUpperCase();
			if (
				url.endsWith("/api/admin/library/tests/t-draft") &&
				method === "PATCH"
			) {
				const parsed = JSON.parse(String(init?.body)) as {
					status: "draft" | "ready";
				};
				draftItem = { ...draftItem, status: parsed.status };
				const {
					partCount: _p,
					questionCount: _q,
					hasAllAudio: _a,
					...detail
				} = draftItem;
				return Promise.resolve(jsonResponse(200, { ...detail, parts: [] }));
			}
			if (
				url.endsWith("/api/admin/library/tests/t-ready") &&
				method === "PATCH"
			) {
				const parsed = JSON.parse(String(init?.body)) as {
					status: "draft" | "ready";
				};
				readyItem = { ...readyItem, status: parsed.status };
				const {
					partCount: _p,
					questionCount: _q,
					hasAllAudio: _a,
					...detail
				} = readyItem;
				return Promise.resolve(jsonResponse(200, { ...detail, parts: [] }));
			}
			if (
				url.endsWith("/api/admin/library/tests/t-bad") &&
				method === "PATCH"
			) {
				return Promise.resolve(
					jsonResponse(400, {
						error: "NOT_READY",
						code: "NOT_READY",
						issues: [
							{
								path: "parts.p1.questions.0.answer",
								message: "answer required when ready",
							},
						],
					}),
				);
			}
			const list = [draftItem, readyItem, badDraftItem];
			return Promise.resolve(
				jsonResponse(200, {
					tests: list,
					total: list.length,
					page: 1,
					pageSize: 20,
					totalPages: 1,
					counts: {
						skill: { reading: list.length, listening: 0 },
						status: {
							draft: list.filter((t) => t.status === "draft").length,
							ready: list.filter((t) => t.status === "ready").length,
						},
					},
				} satisfies LibraryTestListPageResponse),
			);
		});

		mountRoute();
		await waitUntil(() => {
			expect(container.textContent).toContain("Reading Draft Test");
		});

		// 1. Publish t-draft -> calls PATCH ready & refreshes
		const draftRow = Array.from(container.querySelectorAll("tbody tr")).find(
			(tr) => tr.textContent?.includes("Reading Draft Test"),
		);
		const publishBtn = Array.from(
			draftRow?.querySelectorAll("button") ?? [],
		).find((btn) => btn.textContent === "Xuất bản");
		act(() => {
			publishBtn?.click();
		});

		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith("Đã xuất bản bộ đề.");
			const updatedRow = Array.from(
				container.querySelectorAll("tbody tr"),
			).find((tr) => tr.textContent?.includes("Reading Draft Test"));
			expect(updatedRow?.textContent).toContain("Đã xuất bản");
		});

		// 2. Unpublish t-ready -> calls PATCH draft & refreshes
		const readyRow = Array.from(container.querySelectorAll("tbody tr")).find(
			(tr) => tr.textContent?.includes("Reading Ready Test"),
		);
		const unpublishBtn = Array.from(
			readyRow?.querySelectorAll("button") ?? [],
		).find((btn) => btn.textContent === "Hạ về nháp");
		act(() => {
			unpublishBtn?.click();
		});

		await waitUntil(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã hạ bộ đề về bản nháp.",
			);
			const updatedRow = Array.from(
				container.querySelectorAll("tbody tr"),
			).find((tr) => tr.textContent?.includes("Reading Ready Test"));
			expect(updatedRow?.textContent).toContain("Nháp");
		});

		// 3. Publish incomplete t-bad -> 400 NOT_READY renders formatted alert & link
		const badRow = Array.from(container.querySelectorAll("tbody tr")).find(
			(tr) => tr.textContent?.includes("Incomplete Draft Test"),
		);
		const badPublishBtn = Array.from(
			badRow?.querySelectorAll("button") ?? [],
		).find((btn) => btn.textContent === "Xuất bản");
		act(() => {
			badPublishBtn?.click();
		});

		await waitUntil(() => {
			const alertEl = container.querySelector('[role="alert"]');
			expect(alertEl?.textContent).toContain("Incomplete Draft Test");
			expect(alertEl?.textContent).toContain("Passage 1 · Câu hỏi 1 · Đáp án");
			expect(alertEl?.textContent).toContain("Thiếu đáp án cho câu hỏi.");
			const editLink = alertEl?.querySelector("a");
			expect(editLink?.textContent).toBe("Mở trang sửa");
		});
	});

	it("hiển thị giải thích nguồn dữ liệu giữa thư viện hệ thống và mục Luyện tập học viên", async () => {
		const payload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t1", "Reading Test 1")],
			total: 351,
			page: 1,
			pageSize: 20,
			totalPages: 18,
			counts: {
				skill: { reading: 350, listening: 1 },
				status: { draft: 2, ready: 349 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, payload));

		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 351 bộ đề (349 đã xuất bản · 2 nháp).",
			);
		});

		const text = container.textContent ?? "";
		expect(text).toContain("bộ đếm gồm cả bản nháp");
		expect(text).toContain("Luyện tập của học viên");
		expect(text).toContain("đề đã xuất bản đã đồng bộ về trung tâm");
		expect(text).toContain("đề chia sẻ trung tâm tự soạn");
		expect(text).not.toContain("library_test");
		expect(text).not.toContain("assignment_test");
	});

	it("ẩn breakdown trong ngoặc khi đang lọc status hoặc khi ready + draft khác total", async () => {
		currentSearch = { status: "ready" };
		const readyPayload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t1", "Reading Ready 1")],
			total: 18,
			page: 1,
			pageSize: 20,
			totalPages: 1,
			counts: {
				skill: { reading: 12, listening: 6 },
				status: { draft: 0, ready: 18 },
			},
		};
		fetchMock.mockResolvedValue(jsonResponse(200, readyPayload));

		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 18 bộ đề.",
			);
		});

		act(() => {
			root.unmount();
		});
		queryClient.clear();
		root = createRoot(container);
		currentSearch = { status: "draft" };
		fetchMock.mockResolvedValue(
			jsonResponse(200, {
				...readyPayload,
				total: 7,
			} satisfies LibraryTestListPageResponse),
		);
		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 7 bộ đề.",
			);
		});

		act(() => {
			root.unmount();
		});
		queryClient.clear();
		root = createRoot(container);
		currentSearch = {};
		fetchMock.mockResolvedValue(
			jsonResponse(200, {
				tests: [makeTestItem("t1", "Reading 1")],
				total: 125,
				page: 1,
				pageSize: 20,
				totalPages: 7,
				counts: {
					skill: { reading: 117, listening: 7 },
					status: { draft: 14, ready: 110 },
				},
			} satisfies LibraryTestListPageResponse),
		);
		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 125 bộ đề.",
			);
		});
	});

	it("nút Làm mới giữ focus qua aria-disabled, chặn double-click, invalidate toàn bộ prefix cache và cập nhật bộ đếm mới", async () => {
		const initialPayload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t1", "Reading Test 1")],
			total: 351,
			page: 1,
			pageSize: 20,
			totalPages: 18,
			counts: {
				skill: { reading: 350, listening: 1 },
				status: { draft: 2, ready: 349 },
			},
		};
		const refreshedPayload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t1", "Reading Test 1")],
			total: 849,
			page: 1,
			pageSize: 20,
			totalPages: 43,
			counts: {
				skill: { reading: 350, listening: 499 },
				status: { draft: 3, ready: 846 },
			},
		};

		let callCount = 0;
		let resolveRefresh: ((value: Response) => void) | undefined;
		fetchMock.mockImplementation(() => {
			callCount += 1;
			if (callCount === 1) {
				return Promise.resolve(jsonResponse(200, initialPayload));
			}
			return new Promise<Response>((resolve) => {
				resolveRefresh = resolve;
			});
		});

		const siblingKey = [
			"admin",
			"library",
			"tests",
			"page",
			{ skill: "listening", page: 1, pageSize: 20 },
		] as const;
		queryClient.setQueryData(siblingKey, initialPayload);

		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 351 bộ đề (349 đã xuất bản · 2 nháp).",
			);
		});

		const refreshBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent?.trim() === "Làm mới",
		);
		expect(refreshBtn).toBeDefined();
		refreshBtn?.focus();
		expect(document.activeElement).toBe(refreshBtn);

		act(() => {
			refreshBtn?.click();
		});

		await waitUntil(() => {
			expect(refreshBtn?.getAttribute("aria-disabled")).toBe("true");
			expect(refreshBtn?.hasAttribute("disabled")).toBe(false);
			expect(
				refreshBtn
					?.querySelector("svg")
					?.classList.contains("motion-safe:animate-spin"),
			).toBe(true);
			expect(document.activeElement).toBe(refreshBtn);
			expect(queryClient.getQueryState(siblingKey)?.isInvalidated).toBe(true);
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 351 bộ đề (349 đã xuất bản · 2 nháp). Đang cập nhật…",
			);
		});

		// Double-click khi đang tải lại phải bị bỏ qua.
		act(() => {
			refreshBtn?.click();
		});
		expect(callCount).toBe(2);

		act(() => {
			resolveRefresh?.(jsonResponse(200, refreshedPayload));
		});

		await waitUntil(() => {
			expect(refreshBtn?.getAttribute("aria-disabled")).toBeNull();
			expect(
				refreshBtn
					?.querySelector("svg")
					?.classList.contains("motion-safe:animate-spin"),
			).toBe(false);
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 849 bộ đề (846 đã xuất bản · 3 nháp).",
			);
			const skillGroup = container.querySelector(
				'[aria-label="Lọc theo kỹ năng"]',
			);
			expect(skillGroup?.textContent).toContain("Listening499");
		});
	});

	it("khi request đầu lỗi và bấm Làm mới, vùng status thông báo Đang tải danh sách bộ đề…", async () => {
		let callCount = 0;
		let resolveRetry: ((value: Response) => void) | undefined;
		fetchMock.mockImplementation(() => {
			callCount += 1;
			if (callCount === 1) {
				return Promise.resolve(jsonResponse(500, { error: "boom" }));
			}
			return new Promise<Response>((resolve) => {
				resolveRetry = resolve;
			});
		});

		mountRoute();
		await waitUntil(() => {
			expect(container.textContent).toContain(
				"Không tải được danh sách bộ đề. Vui lòng thử lại.",
			);
		});

		const refreshBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent?.trim() === "Làm mới",
		);
		expect(refreshBtn).toBeDefined();

		act(() => {
			refreshBtn?.click();
		});

		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Đang tải danh sách bộ đề…",
			);
		});

		act(() => {
			resolveRetry?.(
				jsonResponse(200, {
					tests: [makeTestItem("t1", "Recovered Test")],
					total: 1,
					page: 1,
					pageSize: 20,
					totalPages: 1,
					counts: {
						skill: { reading: 1, listening: 0 },
						status: { draft: 0, ready: 1 },
					},
				} satisfies LibraryTestListPageResponse),
			);
		});

		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 1 bộ đề (1 đã xuất bản · 0 nháp).",
			);
		});
	});

	it("khi refetch lỗi sau khi đã có dữ liệu và bấm Làm mới, vùng status thông báo Đang tải lại danh sách bộ đề…", async () => {
		const initialPayload: LibraryTestListPageResponse = {
			tests: [makeTestItem("t1", "Initial Test")],
			total: 2,
			page: 1,
			pageSize: 20,
			totalPages: 1,
			counts: {
				skill: { reading: 1, listening: 1 },
				status: { draft: 1, ready: 1 },
			},
		};
		let callCount = 0;
		let resolveRetry: ((value: Response) => void) | undefined;
		fetchMock.mockImplementation(() => {
			callCount += 1;
			if (callCount === 1) {
				return Promise.resolve(jsonResponse(200, initialPayload));
			}
			if (callCount === 2) {
				return Promise.resolve(jsonResponse(500, { error: "boom" }));
			}
			return new Promise<Response>((resolve) => {
				resolveRetry = resolve;
			});
		});

		mountRoute();
		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 2 bộ đề (1 đã xuất bản · 1 nháp).",
			);
		});

		const refreshBtn = Array.from(container.querySelectorAll("button")).find(
			(btn) => btn.textContent?.trim() === "Làm mới",
		);
		expect(refreshBtn).toBeDefined();

		act(() => {
			refreshBtn?.click();
		});
		await waitUntil(() => {
			expect(container.textContent).toContain(
				"Không tải được danh sách bộ đề. Vui lòng thử lại.",
			);
		});

		act(() => {
			refreshBtn?.click();
		});
		await waitUntil(() => {
			expect(refreshBtn?.getAttribute("aria-disabled")).toBe("true");
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Đang tải lại danh sách bộ đề…",
			);
		});

		act(() => {
			resolveRetry?.(
				jsonResponse(200, {
					tests: [makeTestItem("t1", "Recovered After Refetch Error")],
					total: 1,
					page: 1,
					pageSize: 20,
					totalPages: 1,
					counts: {
						skill: { reading: 1, listening: 0 },
						status: { draft: 0, ready: 1 },
					},
				} satisfies LibraryTestListPageResponse),
			);
		});

		await waitUntil(() => {
			expect(container.querySelector('[role="status"]')?.textContent).toBe(
				"Tìm thấy 1 bộ đề (1 đã xuất bản · 0 nháp).",
			);
			expect(container.textContent).not.toContain(
				"Không tải được danh sách bộ đề. Vui lòng thử lại.",
			);
		});
	});
});
