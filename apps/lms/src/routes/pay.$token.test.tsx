// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PublicPayView } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POLL_CAP_MS, POLL_INTERVAL_MS } from "@/lib/payment-polling";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
vi.mock("@/lib/auth-client", () => ({
	getServerUrl: () => "http://localhost:8000",
}));
vi.mock("@teacher-os/ui/components/theme-toggle", () => ({
	ThemeToggle: () => null,
}));

import { Route } from "./pay.$token";

const PayTokenRoute = Route.options.component as React.ComponentType;

function makeView(overrides: Partial<PublicPayView> = {}): PublicPayView {
	return {
		orgName: "Cô Mỹ Dạy Tiếng Anh",
		studentName: "Minh Anh",
		invoiceCode: "INV-001",
		amount: 1_500_000,
		amountDue: 1_500_000,
		paidAmount: 0,
		status: "UNPAID",
		payable: true,
		bank: {
			brandName: "Vietcombank",
			accountNumber: "0123456789",
			holderName: "TRAN MY",
		},
		memo: "PAY123",
		qrUrl: "https://img.vietqr.io/image/vcb-0123456789-compact.png",
		...overrides,
	};
}

function makeQueryClient() {
	return new QueryClient({
		defaultOptions: {
			queries: {
				retry: false,
			},
		},
	});
}

function renderPayRoute(client = makeQueryClient()) {
	const result = render(
		<QueryClientProvider client={client}>
			<PayTokenRoute />
		</QueryClientProvider>,
	);
	return { ...result, client };
}

function setDocumentHidden(hidden: boolean) {
	Object.defineProperty(document, "hidden", {
		configurable: true,
		value: hidden,
	});
}

async function flushAsync(ms = 0) {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
}

describe("lms /pay/$token route", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		resetRouterState();
		routerState.params = { token: "tok-1" };
		setDocumentHidden(false);
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("stops polling immediately on initial 404", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(
				new Response(JSON.stringify({ message: "Not found" }), { status: 404 }),
			);

		renderPayRoute();
		await flushAsync();

		expect(
			screen.getByText("Link thanh toán không tồn tại hoặc đã bị thu hồi."),
		).toBeTruthy();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await flushAsync(POLL_INTERVAL_MS * 3);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("hides QR immediately and stops polling when a later poll returns 404", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				new Response(JSON.stringify(makeView()), { status: 200 }),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ message: "Revoked" }), { status: 404 }),
			);

		renderPayRoute();
		await flushAsync();

		expect(screen.getByText("Minh Anh")).toBeTruthy();
		expect(screen.getByText("Chuyển khoản theo QR dưới đây")).toBeTruthy();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await flushAsync(POLL_INTERVAL_MS);
		await flushAsync(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(
			screen.getByText("Link thanh toán không tồn tại hoặc đã bị thu hồi."),
		).toBeTruthy();
		expect(screen.queryByText("Chuyển khoản theo QR dưới đây")).toBeNull();

		await flushAsync(POLL_INTERVAL_MS * 3);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("stops polling when initial response has payable: false", async () => {
		const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify(
					makeView({
						payable: false,
						status: "PAID",
						amountDue: 0,
						paidAmount: 1_500_000,
						reason: "PAID",
					}),
				),
				{ status: 200 },
			),
		);

		renderPayRoute();
		await flushAsync();

		expect(screen.getByText("Đã thanh toán đủ")).toBeTruthy();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await flushAsync(POLL_INTERVAL_MS * 3);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("polls at POLL_INTERVAL_MS when payable: true and pauses while tab is hidden", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(
				async () => new Response(JSON.stringify(makeView()), { status: 200 }),
			);

		renderPayRoute();
		await flushAsync();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await flushAsync(POLL_INTERVAL_MS);
		await flushAsync();
		expect(fetchMock).toHaveBeenCalledTimes(2);

		setDocumentHidden(true);
		act(() => {
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await flushAsync(POLL_INTERVAL_MS * 3);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		setDocumentHidden(false);
		await act(async () => {
			document.dispatchEvent(new Event("visibilitychange"));
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(fetchMock).toHaveBeenCalledTimes(3);

		await flushAsync(POLL_INTERVAL_MS);
		expect(fetchMock).toHaveBeenCalledTimes(4);
	});

	it("stops at POLL_CAP_MS, shows Làm mới button, and restarts polling when clicked", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(
				async () => new Response(JSON.stringify(makeView()), { status: 200 }),
			);

		renderPayRoute();
		await flushAsync();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await flushAsync(POLL_CAP_MS);
		const countAtCap = fetchMock.mock.calls.length;
		const refreshBtn = screen.getByRole("button", { name: "Làm mới" });
		expect(refreshBtn).toBeTruthy();

		await flushAsync(POLL_INTERVAL_MS * 3);
		expect(fetchMock).toHaveBeenCalledTimes(countAtCap);

		await act(async () => {
			fireEvent.click(refreshBtn);
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(fetchMock).toHaveBeenCalledTimes(countAtCap + 1);
		expect(screen.queryByRole("button", { name: "Làm mới" })).toBeNull();

		await flushAsync(POLL_INTERVAL_MS);
		expect(fetchMock).toHaveBeenCalledTimes(countAtCap + 2);
	});

	it("resets cap state and fetches immediately when token changes", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(
				async () => new Response(JSON.stringify(makeView()), { status: 200 }),
			);

		const client = makeQueryClient();
		const view = render(
			<QueryClientProvider client={client}>
				<PayTokenRoute />
			</QueryClientProvider>,
		);
		await flushAsync();

		await flushAsync(POLL_CAP_MS);
		expect(screen.getByRole("button", { name: "Làm mới" })).toBeTruthy();
		const countBeforeSwitch = fetchMock.mock.calls.length;

		routerState.params = { token: "tok-2" };
		view.rerender(
			<QueryClientProvider client={client}>
				<PayTokenRoute />
			</QueryClientProvider>,
		);
		await flushAsync();

		expect(fetchMock.mock.calls.length).toBeGreaterThan(countBeforeSwitch);
		expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("/public/pay/tok-2");
		expect(screen.queryByRole("button", { name: "Làm mới" })).toBeNull();
	});
});
