// @vitest-environment jsdom

import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { WRITE_LOCKED_ERROR } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ComponentType, ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createKernelQueryClient } from "@/lib/query-client";
import {
	installWriteLockNotice,
	WRITE_LOCKED_MESSAGE,
	WRITE_LOCKED_STATUS,
} from "@/lib/write-lock";
import { startClassTeacherServer } from "@/test/class-teacher-fixture";
import { renderWithKernel } from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() =>
	Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
		warning: vi.fn(),
	}),
);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/features", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/features")>()),
	AI_ENABLED: true,
}));

import { TopbarActions } from "@/components/layout/topbar";
import { InviteStudentModal } from "@/components/modals/invite-student-modal";
import { InvoicePaymentModal } from "@/components/modals/invoice-payment-modal";
import { PendingInvitationsList } from "@/components/students/pending-invitations-list";
import { Route as GradingRoute } from "@/routes/_auth/grading/$attemptId";

const OFFLINE = "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
const READS: Record<string, unknown> = {
	"/api/students/invitations": [
		{
			id: "inv-1",
			email: "moi@test.local",
			status: "pending",
			createdAt: Date.now(),
		},
	],
	"/api/invoices/i-1/payment": {
		payable: true,
		payToken: "tok-abc123def456ghi_jkl",
		amount: 500000,
		amountDue: 500000,
		paidAmount: 0,
		status: "unpaid",
		bank: {
			brandName: "MBBank",
			accountNumber: "0123456789",
			holderName: "NGUYEN VAN A",
		},
		memo: "TOSABCD12",
	},
	"/api/teacher-notifications": {
		items: [
			{
				id: "n-1",
				eventType: "assignment_submitted",
				title: "Có bài nộp mới",
				body: "",
				linkPath: "/teacher/grading",
				refType: "attempt",
				refId: "at-1",
				studentId: null,
				dot: "accent",
				readAt: null,
				createdAt: "2026-12-28T00:00:00.000Z",
			},
		],
		unread: 1,
	},
};

let writes: string[];

/** Ngắt mạng ở cả hai tầng: thư viện biết là mất mạng, và `fetch` thật sự lỗi. */
function cutOff(): void {
	const online = globalThis.fetch;
	vi.stubGlobal(
		"fetch",
		async (input: RequestInfo | URL, init?: RequestInit) => {
			if (onlineManager.isOnline()) {
				if ((init?.method ?? "GET") !== "GET") writes.push(String(input));
				return online(input, init);
			}
			throw new TypeError("Failed to fetch");
		},
	);
	onlineManager.setOnline(false);
}

async function reconnect(): Promise<void> {
	await act(async () => {
		onlineManager.setOnline(true);
		await new Promise((done) => setTimeout(done, 50));
	});
}

beforeEach(() => {
	writes = [];
	vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
		const { pathname } = new URL(String(input), "http://localhost");
		return Response.json(READS[pathname] ?? {});
	});
});
afterEach(() => {
	cleanup();
	onlineManager.setOnline(true);
	resetRouterState();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const open = (ui: ReactElement) =>
	render(
		<QueryClientProvider client={createKernelQueryClient()}>
			{ui}
		</QueryClientProvider>,
	);
const press = (name: string | RegExp) =>
	fireEvent.click(screen.getByRole("button", { name }));

/** Máy chủ trả lời nhưng từ chối mọi lượt ghi. */
function refuseWrites(status: number, body: object): void {
	const online = globalThis.fetch;
	vi.stubGlobal(
		"fetch",
		async (input: RequestInfo | URL, init?: RequestInit) =>
			(init?.method ?? "GET") === "GET"
				? online(input, init)
				: Response.json(body, { status }),
	);
}

/** Mở màn hình có nút, trả về hàm bấm nút đó. */
async function openPayLink(): Promise<() => void> {
	open(<InvoicePaymentModal open invoiceId="i-1" onClose={() => {}} />);
	fireEvent.click(await screen.findByText("Tạo link mới"));
	return () => press("Xác nhận tạo link mới");
}

async function openNotifications(): Promise<() => void> {
	startClassTeacherServer();
	const server = globalThis.fetch;
	vi.stubGlobal(
		"fetch",
		async (input: RequestInfo | URL, init?: RequestInit) =>
			String(input).endsWith("/api/teacher-notifications")
				? Response.json(READS["/api/teacher-notifications"])
				: server(input, init),
	);
	renderWithKernel(<TopbarActions />);
	await screen.findByTestId("notif-badge");
	press("Thông báo");
	const markAll = await screen.findByText("Đánh dấu tất cả đã đọc");
	return () => fireEvent.click(markAll);
}

async function openAiRetry(): Promise<() => void> {
	const page = GradingRoute as unknown as { component: ComponentType };
	routerState.params = { attemptId: "at-1" };
	startClassTeacherServer();
	const server = globalThis.fetch;
	vi.stubGlobal(
		"fetch",
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const res = await server(input, init);
			if (!String(input).includes("/api/grading/at-1?")) return res;
			return Response.json({
				...(await res.json()),
				aiDraft: {
					status: "manual_pending",
					gradingMode: "standard",
					version: 1,
					aiScores: null,
					aiFeedback: "",
					reviewedScores: null,
					reviewedFeedback: "",
					errorCode: "AI_GRADING_FAILED",
					publishedAt: null,
				},
			});
		},
	);
	renderWithKernel(<page.component />);
	const retry = await screen.findByTestId("ai-retry-button");
	return () => fireEvent.click(retry);
}

describe("a button pressed offline says so at once and sends nothing later", () => {
	it("inviting a student", async () => {
		open(<InviteStudentModal open onClose={() => {}} />);
		fireEvent.change(screen.getByLabelText(/Email học viên/), {
			target: { value: "moi@test.local" },
		});
		cutOff();
		press("Gửi lời mời");
		expect(await screen.findByText(OFFLINE)).toBeTruthy();
		await reconnect();
		expect(writes).toEqual([]);
	});

	it.each(["Thu hồi", "Gửi lại lời mời"])("%s", async (name) => {
		open(<PendingInvitationsList />);
		await screen.findByText("moi@test.local");
		cutOff();
		press(new RegExp(name));
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith(OFFLINE));
		await reconnect();
		expect(writes).toEqual([]);
	});

	it("sending a grade to the student", async () => {
		const page = GradingRoute as unknown as { component: ComponentType };
		routerState.params = { attemptId: "at-1" };
		startClassTeacherServer();
		renderWithKernel(<page.component />);
		for (const slider of await screen.findAllByRole("slider")) {
			fireEvent.change(slider, { target: { value: "6.5" } });
		}
		press("Gửi điểm");
		const confirm = await screen.findByTestId("confirm-publish-grade");
		cutOff();
		fireEvent.click(confirm);
		expect((await screen.findAllByText(OFFLINE)).length).toBeGreaterThan(0);
		await reconnect();
		expect(writes.filter((url) => url.endsWith("/grade"))).toEqual([]);
	});

	it("saving a draft grade shows the network message", async () => {
		const page = GradingRoute as unknown as { component: ComponentType };
		routerState.params = { attemptId: "at-1" };
		startClassTeacherServer();
		renderWithKernel(<page.component />);
		for (const slider of await screen.findAllByRole("slider")) {
			fireEvent.change(slider, { target: { value: "6.5" } });
		}
		const save = screen.getByTestId("save-draft");
		cutOff();
		fireEvent.click(save);
		expect((await screen.findAllByText(OFFLINE)).length).toBeGreaterThan(0);
	});

	it.each([
		["making a new pay link", openPayLink],
		["marking every notification as read", openNotifications],
		["asking the AI to grade again", openAiRetry],
	])("%s", async (_name, openScreen) => {
		const pressButton = await openScreen();
		cutOff();
		pressButton();
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith(OFFLINE));
		await reconnect();
		expect(writes).toEqual([]);
	});
});

describe("a button the server refuses says so without blaming the network", () => {
	it.each([
		[
			"making a new pay link",
			openPayLink,
			"Chưa tạo được link mới. Vui lòng thử lại.",
		],
		[
			"marking every notification as read",
			openNotifications,
			"Chưa đánh dấu đã đọc được. Vui lòng thử lại.",
		],
		[
			"asking the AI to grade again",
			openAiRetry,
			"Chưa yêu cầu AI chấm lại được. Vui lòng thử lại.",
		],
	])("%s", async (_name, openScreen, message) => {
		const pressButton = await openScreen();
		refuseWrites(500, { error: "refused" });
		pressButton();
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
		expect(toast.error).toHaveBeenCalledTimes(1);
	});

	it.each([
		["making a new pay link", openPayLink],
		["marking every notification as read", openNotifications],
		["asking the AI to grade again", openAiRetry],
	])(
		"%s leaves a locked account to the shared notice",
		async (_name, openScreen) => {
			const pressButton = await openScreen();
			refuseWrites(WRITE_LOCKED_STATUS, WRITE_LOCKED_ERROR);
			const uninstall = installWriteLockNotice();
			pressButton();
			await waitFor(() =>
				expect(toast.error).toHaveBeenCalledWith(
					WRITE_LOCKED_MESSAGE,
					expect.anything(),
				),
			);
			await act(() => new Promise((done) => setTimeout(done, 20)));
			expect(toast.error).toHaveBeenCalledTimes(1);
			uninstall();
		},
	);
});
