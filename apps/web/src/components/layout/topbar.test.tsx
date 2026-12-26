// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TeacherNotificationInboxResponse } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Notif } from "@/lib/mock-data";
import { TopbarActions } from "./topbar";

const navigateMock = vi.fn();
const reauthMock = vi.fn();

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigateMock,
}));

vi.mock("@/lib/reauth", () => ({
	reauth: () => reauthMock(),
}));

const store: { notifs: Notif[]; viewer?: { role: string } } = { notifs: [] };

vi.mock("@/lib/data-store", () => ({
	// Đủ 4 collection kernel — CommandSearch kiểm tra snapshot đã tải qua
	// các mảng này (isSnapshotLoaded trong search-index).
	useData: () => ({
		data: {
			notifs: store.notifs,
			students: [],
			classes: [],
			assignments: [],
			invoices: [],
			...(store.viewer ? { viewer: store.viewer } : {}),
		},
	}),
}));

afterEach(() => {
	cleanup();
	store.notifs = [];
	store.viewer = undefined;
	navigateMock.mockReset();
	reauthMock.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function createTestClient() {
	return new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});
}

function renderActions(
	inbox: TeacherNotificationInboxResponse = { items: [], unread: 0 },
) {
	const fetchMock = vi.fn(
		async (input: RequestInfo | URL, _init?: RequestInit) => {
			const rawUrl =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.href
						: input.url;
			const url = new URL(rawUrl, "http://localhost");
			if (url.pathname === "/api/teacher-notifications") {
				return new Response(JSON.stringify(inbox), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			if (url.pathname === "/api/teacher-notifications/read-all") {
				return new Response(
					JSON.stringify({ ok: true, updated: inbox.unread }),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				);
			}
			if (url.pathname.endsWith("/read")) {
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response("not found", { status: 404 });
		},
	);
	vi.stubGlobal("fetch", fetchMock);

	const client = createTestClient();
	const view = render(
		<QueryClientProvider client={client}>
			<TopbarActions />
		</QueryClientProvider>,
	);
	return { ...view, client, fetchMock };
}

describe("TopbarActions notifications", () => {
	it("shows no unread badge when unread is 0 even if legacy data.notifs has items", async () => {
		store.notifs = [
			{
				id: "n-1",
				text: "Lịch nghỉ lễ",
				time: "10:30",
				channel: "Hệ thống",
				dot: "accent",
			},
		];
		renderActions({ items: [], unread: 0 });
		await waitFor(() => {
			expect(screen.queryByTestId("notif-badge")).toBeNull();
		});
		fireEvent.click(screen.getByTestId("teacher-notif-bell"));
		expect(screen.getByText("Lịch nghỉ & hệ thống")).toBeTruthy();
		expect(screen.getByText("Lịch nghỉ lễ")).toBeTruthy();
	});

	it("displays unread badge (and 99+ cap) and clears after mark all read", async () => {
		const { fetchMock } = renderActions({
			items: [
				{
					id: "tn-1",
					eventType: "assignment_submitted",
					title: "Học viên nộp bài",
					body: "Task 2 · Chờ chấm",
					linkPath: "/grading/att-1",
					refType: "quiz_attempt",
					refId: "att-1",
					studentId: "stu-1",
					dot: "warn",
					readAt: null,
					createdAt: "2026-12-07T04:00:00.000Z",
				},
			],
			unread: 120,
		});

		const badge = await screen.findByTestId("notif-badge");
		expect(badge.textContent).toBe("99+");
		const bell = screen.getByTestId("teacher-notif-bell");
		expect(bell.contains(badge)).toBe(true);

		fireEvent.click(bell);
		fireEvent.click(screen.getByText("Đánh dấu tất cả đã đọc"));

		await waitFor(() => {
			expect(screen.queryByTestId("notif-badge")).toBeNull();
		});
		expect(
			fetchMock.mock.calls.some(
				([u, init]) =>
					String(u).endsWith("/api/teacher-notifications/read-all") &&
					init?.method === "POST" &&
					init?.body === "{}",
			),
		).toBe(true);
	});

	it("marks unread item on click, invalidates target cache, and navigates safely; clicking already read item still navigates without extra POST", async () => {
		const { client, fetchMock } = renderActions({
			items: [
				{
					id: "tn-unread",
					eventType: "public_placement_submitted",
					title: "Bài kiểm tra đầu vào mới",
					body: "Khách vừa nộp",
					linkPath: "/leads?status=new",
					refType: "placement_submission",
					refId: "sub-1",
					studentId: null,
					dot: "warn",
					readAt: null,
					createdAt: "2026-12-07T04:00:00.000Z",
				},
				{
					id: "tn-read",
					eventType: "assignment_submitted",
					title: "Đã đọc trước đó",
					body: "1/2 câu đúng",
					linkPath: "/grading/att-9",
					refType: "quiz_attempt",
					refId: "att-9",
					studentId: "stu-1",
					dot: "accent",
					readAt: "2026-12-07T03:00:00.000Z",
					createdAt: "2026-12-07T02:00:00.000Z",
				},
			],
			unread: 1,
		});
		const invalidateSpy = vi.spyOn(client, "invalidateQueries");

		await screen.findByTestId("notif-badge");
		fireEvent.click(screen.getByTestId("teacher-notif-bell"));

		const itemButtons = screen.getAllByTestId("teacher-notif-item");
		const firstButton = itemButtons[0];
		if (!firstButton) throw new Error("expected first notification item");
		fireEvent.click(firstButton);

		await waitFor(() => {
			expect(navigateMock).toHaveBeenCalledWith({
				to: "/leads",
				search: { status: "new" },
			});
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["kernel", "leads"],
		});

		const callsBeforeSecondClick = fetchMock.mock.calls.filter(([u]) =>
			String(u).endsWith("/read"),
		).length;
		expect(callsBeforeSecondClick).toBe(1);

		// Open again and click the already-read item
		fireEvent.click(screen.getByTestId("teacher-notif-bell"));
		const itemsAfter = screen.getAllByTestId("teacher-notif-item");
		const secondButton = itemsAfter[1];
		if (!secondButton) throw new Error("expected second notification item");
		fireEvent.click(secondButton);

		await waitFor(() => {
			expect(navigateMock).toHaveBeenCalledWith({ to: "/grading/att-9" });
		});
		const callsAfterSecondClick = fetchMock.mock.calls.filter(([u]) =>
			String(u).endsWith("/read"),
		).length;
		expect(callsAfterSecondClick).toBe(1);
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["kernel"],
			exact: true,
		});
	});

	it("does not refetch teacher-notifications when kernel query is invalidated", async () => {
		const { client, fetchMock } = renderActions({ items: [], unread: 0 });
		const countNotifFetches = () =>
			fetchMock.mock.calls.filter(([u]) =>
				String(u).endsWith("/api/teacher-notifications"),
			).length;

		await waitFor(() => expect(countNotifFetches()).toBe(1));

		await client.invalidateQueries({ queryKey: ["kernel"] });
		await client.invalidateQueries({ queryKey: ["kernel"], exact: true });
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(countNotifFetches()).toBe(1);
	});

	it("refetches notifications on bell open only when cached data is older than 5_000ms", async () => {
		const baseNow = Date.now();
		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);
		const { fetchMock } = renderActions({ items: [], unread: 0 });
		const countNotifFetches = () =>
			fetchMock.mock.calls.filter(([u]) =>
				String(u).endsWith("/api/teacher-notifications"),
			).length;

		await waitFor(() => expect(countNotifFetches()).toBe(1));

		const bell = screen.getByTestId("teacher-notif-bell");
		// Open within 5_000ms -> no refetch
		nowSpy.mockReturnValue(baseNow + 3_000);
		fireEvent.click(bell);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(countNotifFetches()).toBe(1);

		// Close, advance past 5_000ms, then open -> triggers refetch
		fireEvent.click(bell);
		nowSpy.mockReturnValue(baseNow + 6_000);
		fireEvent.click(bell);
		await waitFor(() => expect(countNotifFetches()).toBe(2));
	});

	it("handles 401 on mark read by calling reauth() and blocking navigation", async () => {
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, _init?: RequestInit) => {
				const url = new URL(String(input), "http://localhost");
				if (url.pathname === "/api/teacher-notifications") {
					return new Response(
						JSON.stringify({
							items: [
								{
									id: "tn-401",
									eventType: "assignment_submitted",
									title: "Bài mới",
									body: "Chờ chấm",
									linkPath: "/grading/att-401",
									refType: "quiz_attempt",
									refId: "att-401",
									studentId: "stu-1",
									dot: "warn",
									readAt: null,
									createdAt: "2026-12-07T04:00:00.000Z",
								},
							],
							unread: 1,
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				return new Response("unauthorized", { status: 401 });
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		render(
			<QueryClientProvider client={createTestClient()}>
				<TopbarActions />
			</QueryClientProvider>,
		);

		await screen.findByTestId("notif-badge");
		fireEvent.click(screen.getByTestId("teacher-notif-bell"));
		fireEvent.click(screen.getByTestId("teacher-notif-item"));

		await waitFor(() => {
			expect(reauthMock).toHaveBeenCalledTimes(1);
		});
		expect(navigateMock).not.toHaveBeenCalled();
	});

	it("handles 401 on mark all read by calling reauth()", async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(String(input), "http://localhost");
			if (url.pathname === "/api/teacher-notifications") {
				return new Response(
					JSON.stringify({
						items: [
							{
								id: "tn-all-401",
								eventType: "assignment_submitted",
								title: "Bài mới",
								body: "Chờ chấm",
								linkPath: "/grading/att-all-401",
								refType: "quiz_attempt",
								refId: "att-all-401",
								studentId: "stu-1",
								dot: "warn",
								readAt: null,
								createdAt: "2026-12-07T04:00:00.000Z",
							},
						],
						unread: 1,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("unauthorized", { status: 401 });
		});
		vi.stubGlobal("fetch", fetchMock);

		render(
			<QueryClientProvider client={createTestClient()}>
				<TopbarActions />
			</QueryClientProvider>,
		);

		await screen.findByTestId("notif-badge");
		fireEvent.click(screen.getByTestId("teacher-notif-bell"));
		fireEvent.click(screen.getByText("Đánh dấu tất cả đã đọc"));

		await waitFor(() => {
			expect(reauthMock).toHaveBeenCalledTimes(1);
		});
	});

	it("closes on Escape and returns focus to bell unless an aria-modal dialog is open", async () => {
		renderActions({ items: [], unread: 0 });
		const bell = screen.getByTestId("teacher-notif-bell");
		fireEvent.click(bell);
		expect(
			screen.getByRole("dialog", { name: "Danh sách thông báo" }),
		).toBeTruthy();

		// Higher-layer modal dialog is present → Escape must NOT close the popover behind it
		const modal = document.createElement("div");
		modal.setAttribute("role", "dialog");
		modal.setAttribute("aria-modal", "true");
		document.body.appendChild(modal);
		try {
			fireEvent.keyDown(document, { key: "Escape" });
			expect(
				screen.getByRole("dialog", { name: "Danh sách thông báo" }),
			).toBeTruthy();
		} finally {
			modal.remove();
		}

		// No modal open → Escape closes popover and returns focus to bell
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Danh sách thông báo" }),
			).toBeNull();
		});
		expect(document.activeElement).toBe(bell);
	});
});

describe("TopbarActions layout v2 (phase 8 — trigger ⌘K)", () => {
	it("renders the desktop trigger hidden below md with the Kbd badge", () => {
		renderActions();
		const trigger = screen.getByTestId("command-search-trigger");
		expect(trigger.textContent).toContain("Tìm kiếm…");
		expect(trigger.textContent).toContain("⌘K");
		expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
		// Theo design v2: khung w-56 ẩn dưới md.
		expect(trigger.className).toContain("hidden");
		expect(trigger.className).toContain("md:inline-flex");
	});

	it("renders the icon-only trigger below md with an accessible name", () => {
		renderActions();
		const iconTrigger = screen.getByTestId("command-search-trigger-icon");
		expect(iconTrigger.getAttribute("aria-label")).toBe("Tìm kiếm");
		expect(iconTrigger.getAttribute("aria-haspopup")).toBe("dialog");
		expect(iconTrigger.className).toContain("md:hidden");
	});
});

describe("TopbarActions quick Zoom button (RBAC fail-closed)", () => {
	it("hides the quick Zoom button when viewer is missing or has ta/student role", () => {
		store.viewer = undefined;
		const { rerender } = render(
			<QueryClientProvider client={createTestClient()}>
				<TopbarActions />
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("topbar-quick-zoom-btn")).toBeNull();

		store.viewer = { role: "ta" };
		rerender(
			<QueryClientProvider client={createTestClient()}>
				<TopbarActions />
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("topbar-quick-zoom-btn")).toBeNull();

		store.viewer = { role: "student" };
		rerender(
			<QueryClientProvider client={createTestClient()}>
				<TopbarActions />
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("topbar-quick-zoom-btn")).toBeNull();
	});

	it("hides the pool-wide Zoom reset from a class teacher", () => {
		store.viewer = { role: "class_teacher" };
		renderActions();
		expect(screen.queryByTestId("topbar-quick-zoom-btn")).toBeNull();
	});

	it.each(["teacher", "owner", "admin"])(
		"shows the quick Zoom button for allowed role %s",
		(role) => {
			store.viewer = { role };
			renderActions();
			const btn = screen.getByTestId("topbar-quick-zoom-btn");
			expect(btn.getAttribute("aria-label")).toBe("Tạo Zoom nhanh");
			expect(btn.getAttribute("aria-haspopup")).toBe("dialog");
			const label = btn.querySelector("span");
			expect(label?.textContent).toBe("Zoom nhanh");
			expect(label?.className).toContain("hidden");
			expect(label?.className).toContain("sm:inline");
		},
	);

	it("closes NotifPanel and opens QuickManualZoomModal when clicked", () => {
		store.viewer = { role: "teacher" };
		renderActions();

		fireEvent.click(screen.getByTestId("teacher-notif-bell"));
		expect(
			screen.getByRole("dialog", { name: "Danh sách thông báo" }),
		).toBeTruthy();

		const quickBtn = screen.getByTestId("topbar-quick-zoom-btn");
		fireEvent.click(quickBtn);

		expect(
			screen.queryByRole("dialog", { name: "Danh sách thông báo" }),
		).toBeNull();
		expect(quickBtn.getAttribute("aria-expanded")).toBe("true");
		expect(
			screen.getByRole("dialog", { name: "Tạo phòng Zoom nhanh" }),
		).toBeTruthy();
	});
});
