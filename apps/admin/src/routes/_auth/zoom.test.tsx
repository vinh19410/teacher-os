// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AdminZoomAccountListResponse,
	AdminZoomAccountView,
} from "@teacher-os/api/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		warning: vi.fn(),
	},
}));

import { AdminZoomAccountsRoute } from "./zoom";

function makeAccount(
	overrides?: Partial<AdminZoomAccountView>,
): AdminZoomAccountView {
	return {
		id: "z-1",
		label: "Zoom Pro #1",
		accountId: "acc-1",
		clientId: "cid-1",
		clientSecretHint: "••••9f2a",
		hostUser: "me",
		enabled: true,
		cooldownUntil: null,
		lastError: null,
		lastErrorCode: null,
		lastErrorAt: null,
		lastUsedAt: null,
		lastVerifiedAt: "2026-12-06T09:00:00.000Z",
		zoomLicenseType: "licensed",
		upcomingMeetingCount: 0,
		pendingRecordingCount: 0,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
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
	let lastErr: unknown;
	while (Date.now() < deadline) {
		await act(async () => {
			await new Promise((r) => setTimeout(r, 10));
		});
		try {
			assertion();
			return;
		} catch (err) {
			lastErr = err;
		}
	}
	throw lastErr;
}

describe("AdminZoomAccountsRoute (/platform/zoom)", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.restoreAllMocks();
	});

	function renderRoute() {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<AdminZoomAccountsRoute />
				</QueryClientProvider>,
			);
		});
	}

	it("hiển thị mode banner env_fallback khi pool trống và mở modal validation khi thiếu secret", async () => {
		const listBody: AdminZoomAccountListResponse = {
			mode: "env_fallback",
			envFallbackConfigured: true,
			accounts: [],
		};
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			jsonResponse(200, listBody),
		);

		renderRoute();

		await waitUntil(() => {
			expect(container.textContent).toContain("Env fallback");
			expect(container.textContent).toContain("Chưa có tài khoản Zoom nào");
		});

		const addBtn = container.querySelector(
			'[data-testid="zoom-add-button"]',
		) as HTMLButtonElement;
		act(() => {
			addBtn.click();
		});

		const labelInput = container.querySelector(
			'[data-testid="zoom-form-label"]',
		) as HTMLInputElement;
		const accInput = container.querySelector(
			'[data-testid="zoom-form-account-id"]',
		) as HTMLInputElement;
		const cidInput = container.querySelector(
			'[data-testid="zoom-form-client-id"]',
		) as HTMLInputElement;
		expect(labelInput).not.toBeNull();

		// Submit thiếu Client Secret -> báo lỗi client-side, không gọi POST
		act(() => {
			const setVal = (el: HTMLInputElement, val: string) => {
				const setter = Object.getOwnPropertyDescriptor(
					HTMLInputElement.prototype,
					"value",
				)?.set;
				setter?.call(el, val);
				el.dispatchEvent(new Event("input", { bubbles: true }));
			};
			setVal(labelInput, "Pro Test");
			setVal(accInput, "acc-1");
			setVal(cidInput, "cid-1");
		});

		const form = container.querySelector("form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
		});

		expect(container.textContent).toContain("Vui lòng nhập Client Secret");
	});

	it("hiển thị danh sách pool với hint ẩn secret, khóa nút xóa khi còn buổi phụ thuộc và kích hoạt test kết nối", async () => {
		const accInUse = makeAccount({
			id: "z-busy",
			label: "Zoom Pro Busy",
			upcomingMeetingCount: 3,
			pendingRecordingCount: 1,
		});
		const accFree = makeAccount({
			id: "z-free",
			label: "Zoom Basic Free",
			clientId: "cid-2",
			clientSecretHint: "••••1111",
			zoomLicenseType: "basic",
			enabled: false,
		});
		const listBody: AdminZoomAccountListResponse = {
			mode: "pool",
			envFallbackConfigured: false,
			accounts: [accInUse, accFree],
		};

		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = typeof input === "string" ? input : input.toString();
				if (url.endsWith("/api/admin/zoom/accounts")) {
					return jsonResponse(200, listBody);
				}
				if (
					url.endsWith("/api/admin/zoom/accounts/z-free/test") &&
					init?.method === "POST"
				) {
					return jsonResponse(200, {
						ok: true,
						oauthOk: true,
						userCheckStatus: "verified",
						zoomLicenseType: "licensed",
						account: { ...accFree, zoomLicenseType: "licensed" },
					});
				}
				return jsonResponse(404, {});
			});

		renderRoute();

		await waitUntil(() => {
			expect(container.textContent).toContain("Đang chạy chế độ Pool DB");
			expect(container.textContent).toContain("Zoom Pro Busy");
			expect(container.textContent).toContain("Zoom Basic Free");
		});

		expect(container.textContent).toContain("••••9f2a");
		expect(container.textContent).toContain("Basic · Giới hạn 40p");

		const delBusy = container.querySelector(
			'[data-testid="zoom-delete-z-busy"]',
		) as HTMLButtonElement;
		const delFree = container.querySelector(
			'[data-testid="zoom-delete-z-free"]',
		) as HTMLButtonElement;
		expect(delBusy.disabled).toBe(true);
		expect(delFree.disabled).toBe(false);

		const testBtn = container.querySelector(
			'[data-testid="zoom-test-z-free"]',
		) as HTMLButtonElement;
		await act(async () => {
			testBtn.click();
		});

		expect(
			fetchMock.mock.calls.some(([u]) =>
				String(u).endsWith("/api/admin/zoom/accounts/z-free/test"),
			),
		).toBe(true);
	});
});
