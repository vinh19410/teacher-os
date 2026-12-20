// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@/lib/repos/api-base-url", () => ({
	getApiBaseUrl: () => "https://api.staging.teacheros.io.vn",
}));

const repo = vi.hoisted(() => ({
	fetchMcpTokens: vi.fn(),
	createMcpTokenRequest: vi.fn(),
	revokeMcpTokenRequest: vi.fn(),
}));

vi.mock("@/lib/repos/mcp-tokens", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/repos/mcp-tokens")>();
	return {
		...actual,
		fetchMcpTokens: repo.fetchMcpTokens,
		mcpTokensQueryOptions: (baseUrl?: string) => ({
			queryKey: actual.mcpTokensQueryKey,
			queryFn: ({ signal }: { signal?: AbortSignal }) =>
				repo.fetchMcpTokens(baseUrl, signal),
		}),
		createMcpTokenRequest: repo.createMcpTokenRequest,
		revokeMcpTokenRequest: repo.revokeMcpTokenRequest,
	};
});

import { McpTokenRequestError } from "@/lib/repos/mcp-tokens";
import { McpTokenCard } from "./mcp-token-card";

function renderCard() {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={qc}>
			<McpTokenCard />
		</QueryClientProvider>,
	);
}

const SAMPLE_TOKEN = {
	id: "tok-1",
	name: "MacBook Cô Mỹ",
	tokenPrefix: "tos_mcp_abc123",
	createdAt: "2026-11-27T06:00:00.000Z",
	lastUsedAt: null,
	expiresAt: "2027-02-25T06:00:00.000Z",
	revokedAt: null,
};

beforeEach(() => {
	toast.success.mockReset();
	toast.error.mockReset();
	repo.fetchMcpTokens.mockReset().mockResolvedValue({
		tokens: [SAMPLE_TOKEN],
		maxActiveTokens: 10,
		mcpPath: "/mcp",
	});
	repo.createMcpTokenRequest.mockReset();
	repo.revokeMcpTokenRequest.mockReset();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("McpTokenCard", () => {
	it("renders active tokens and creates a new masked token with one-click JSON copy", async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.assign(navigator, { clipboard: { writeText } });

		const rawToken = "tos_mcp_abc123SECRET_TOKEN_VALUE_XYZ";
		repo.createMcpTokenRequest.mockResolvedValue({
			token: { ...SAMPLE_TOKEN, id: "tok-2", name: "iMac lớp học" },
			rawToken,
		});

		renderCard();
		expect(await screen.findByText("MacBook Cô Mỹ")).toBeTruthy();

		fireEvent.change(screen.getByTestId("mcp-token-name-input"), {
			target: { value: "  iMac lớp học  " },
		});
		fireEvent.change(screen.getByTestId("mcp-token-expiry-select"), {
			target: { value: "365" },
		});
		fireEvent.click(screen.getByTestId("mcp-token-create-btn"));

		await waitFor(() =>
			expect(repo.createMcpTokenRequest).toHaveBeenCalledWith(
				{ name: "iMac lớp học", expiresInDays: 365 },
				"https://api.staging.teacheros.io.vn",
			),
		);

		// Secret is masked by default on screen
		expect(
			screen.getByTestId("mcp-token-secret-value").textContent,
		).not.toContain(rawToken);
		expect(
			screen.getByTestId("mcp-token-config-preview").textContent,
		).not.toContain(rawToken);

		// Copy JSON still copies the real raw token
		fireEvent.click(screen.getByTestId("mcp-token-copy-json"));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(writeText.mock.calls[0]?.[0]).toContain(rawToken);
		expect(writeText.mock.calls[0]?.[0]).toContain(
			"https://api.staging.teacheros.io.vn/mcp",
		);

		// Reveal toggle shows raw token, dismiss clears it from DOM
		fireEvent.click(screen.getByTestId("mcp-token-toggle-reveal"));
		expect(screen.getByTestId("mcp-token-secret-value").textContent).toBe(
			rawToken,
		);
		fireEvent.click(screen.getByTestId("mcp-token-dismiss-secret"));
		expect(screen.queryByTestId("mcp-token-reveal-panel")).toBeNull();
	});

	it("requires two-step confirmation before revoking a token", async () => {
		repo.revokeMcpTokenRequest.mockResolvedValue({
			id: "tok-1",
			revokedAt: "2026-11-27T07:00:00.000Z",
		});

		renderCard();
		const revokeBtn = await screen.findByTestId("mcp-token-revoke-tok-1");
		fireEvent.click(revokeBtn);
		expect(repo.revokeMcpTokenRequest).not.toHaveBeenCalled();

		fireEvent.click(screen.getByTestId("mcp-token-confirm-revoke-tok-1"));
		await waitFor(() =>
			expect(repo.revokeMcpTokenRequest).toHaveBeenCalledWith(
				"tok-1",
				"https://api.staging.teacheros.io.vn",
			),
		);
		expect(toast.success).toHaveBeenCalledWith("Đã thu hồi mã kết nối");
	});

	it("disables creation when active token limit is reached", async () => {
		repo.fetchMcpTokens.mockResolvedValue({
			tokens: Array.from({ length: 10 }, (_, idx) => ({
				...SAMPLE_TOKEN,
				id: `tok-${idx}`,
				name: `Device ${idx}`,
			})),
			maxActiveTokens: 10,
			mcpPath: "/mcp",
		});

		renderCard();
		expect(await screen.findByText("10/10 mã")).toBeTruthy();
		expect(
			(screen.getByTestId("mcp-token-create-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("hides form and badge while loading and shows neutral forbidden notice on 403", async () => {
		let resolveFetch: (value: unknown) => void = () => {};
		repo.fetchMcpTokens.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveFetch = resolve;
			}),
		);

		renderCard();
		expect(screen.getByText("Đang tải danh sách…")).toBeTruthy();
		expect(screen.queryByTestId("mcp-token-create-btn")).toBeNull();
		expect(screen.queryByText(/\d+\/\d+ mã/)).toBeNull();
		resolveFetch({ tokens: [], maxActiveTokens: 10, mcpPath: "/mcp" });
		expect(await screen.findByText("0/10 mã")).toBeTruthy();

		cleanup();
		repo.fetchMcpTokens.mockRejectedValueOnce(
			new McpTokenRequestError("FORBIDDEN", 403),
		);
		renderCard();
		const notice = await screen.findByTestId("mcp-token-forbidden-notice");
		expect(notice.className).not.toContain("text-destructive");
		expect(screen.queryByTestId("mcp-token-name-input")).toBeNull();
		expect(screen.queryByTestId("mcp-token-create-btn")).toBeNull();
		expect(
			screen.queryByText("Không tải được danh sách mã kết nối."),
		).toBeNull();
		expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
		expect(screen.queryByText(/\d+\/\d+ mã/)).toBeNull();
		expect(screen.queryByText(/Mã đang lưu/)).toBeNull();
	});

	it("keeps retry UI on non-403 fetch errors without showing form or badge", async () => {
		repo.fetchMcpTokens.mockRejectedValueOnce(
			new McpTokenRequestError("HTTP_500", 500),
		);
		renderCard();
		expect(
			await screen.findByText("Không tải được danh sách mã kết nối."),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Thử lại" })).toBeTruthy();
		expect(screen.queryByTestId("mcp-token-forbidden-notice")).toBeNull();
		expect(screen.queryByTestId("mcp-token-create-btn")).toBeNull();
		expect(screen.queryByText(/\d+\/\d+ mã/)).toBeNull();
	});

	it("transitions to forbidden notice when create or revoke returns 403 mid-session", async () => {
		renderCard();
		expect(await screen.findByText("MacBook Cô Mỹ")).toBeTruthy();

		repo.createMcpTokenRequest.mockRejectedValueOnce(
			new McpTokenRequestError("FORBIDDEN", 403),
		);
		repo.fetchMcpTokens.mockRejectedValueOnce(
			new McpTokenRequestError("FORBIDDEN", 403),
		);
		fireEvent.change(screen.getByTestId("mcp-token-name-input"), {
			target: { value: "New Device" },
		});
		fireEvent.click(screen.getByTestId("mcp-token-create-btn"));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				"Tài khoản của bạn không có quyền tạo mã kết nối MCP.",
			),
		);
		expect(
			await screen.findByTestId("mcp-token-forbidden-notice"),
		).toBeTruthy();

		cleanup();
		repo.fetchMcpTokens.mockResolvedValueOnce({
			tokens: [SAMPLE_TOKEN],
			maxActiveTokens: 10,
			mcpPath: "/mcp",
		});
		renderCard();
		fireEvent.click(await screen.findByTestId("mcp-token-revoke-tok-1"));
		repo.revokeMcpTokenRequest.mockRejectedValueOnce(
			new McpTokenRequestError("FORBIDDEN", 403),
		);
		repo.fetchMcpTokens.mockRejectedValueOnce(
			new McpTokenRequestError("FORBIDDEN", 403),
		);
		fireEvent.click(screen.getByTestId("mcp-token-confirm-revoke-tok-1"));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				"Tài khoản của bạn không có quyền quản lý mã kết nối MCP.",
			),
		);
		expect(
			await screen.findByTestId("mcp-token-forbidden-notice"),
		).toBeTruthy();
	});

	it("applies min-w-0, max-w-full, and truncate for 80-char spaceless device names", async () => {
		const longName = "A".repeat(80);
		repo.fetchMcpTokens.mockResolvedValueOnce({
			tokens: [{ ...SAMPLE_TOKEN, name: longName }],
			maxActiveTokens: 10,
			mcpPath: "/mcp",
		});
		renderCard();
		const nameEl = await screen.findByText(longName);
		expect(nameEl.className).toContain("max-w-full");
		expect(nameEl.className).toContain("min-w-0");
		expect(nameEl.className).toContain("truncate");
		expect(nameEl.getAttribute("title")).toBe(longName);

		// Confirm-revoke state wraps actions cleanly instead of crushing left metadata column
		fireEvent.click(screen.getByTestId("mcp-token-revoke-tok-1"));
		const confirmBtn = screen.getByTestId("mcp-token-confirm-revoke-tok-1");
		const cancelBtn = screen.getByRole("button", { name: "Huỷ" });
		expect(confirmBtn).toBeTruthy();
		expect(cancelBtn).toBeTruthy();
		expect(confirmBtn.parentElement?.className).toContain("flex-wrap");

		// Reveal panel wraps long secret & config blocks safely
		repo.createMcpTokenRequest.mockResolvedValueOnce({
			token: { ...SAMPLE_TOKEN, id: "tok-new", name: longName },
			rawToken: `tos_mcp_${"x".repeat(48)}`,
		});
		fireEvent.change(screen.getByTestId("mcp-token-name-input"), {
			target: { value: longName },
		});
		fireEvent.click(screen.getByTestId("mcp-token-create-btn"));
		const secretEl = await screen.findByTestId("mcp-token-secret-value");
		const configPre = screen.getByTestId("mcp-token-config-preview");
		expect(secretEl.className).toContain("overflow-x-auto");
		expect(configPre.className).toContain("max-w-full");
		expect(configPre.className).toContain("overflow-x-auto");
	});

	it("switches to Antigravity tab, masks previews by default, copies real values, syncs reveal, and remembers tab", async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.assign(navigator, { clipboard: { writeText } });

		const rawToken1 = "tos_mcp_abc123FIRST_RAW_TOKEN";
		const rawToken2 = "tos_mcp_abc123SECOND_RAW_TOKEN";
		repo.createMcpTokenRequest
			.mockResolvedValueOnce({
				token: { ...SAMPLE_TOKEN, id: "tok-2", name: "Antigravity Laptop" },
				rawToken: rawToken1,
			})
			.mockResolvedValueOnce({
				token: { ...SAMPLE_TOKEN, id: "tok-3", name: "Antigravity Office" },
				rawToken: rawToken2,
			});

		const { container } = renderCard();
		expect(await screen.findByText("MacBook Cô Mỹ")).toBeTruthy();

		// Card uses @container for narrow split-column reflow
		expect(container.firstElementChild?.className).toContain("@container");

		// Create first token -> default tab is Claude Desktop
		fireEvent.change(screen.getByTestId("mcp-token-name-input"), {
			target: { value: "Antigravity Laptop" },
		});
		fireEvent.click(screen.getByTestId("mcp-token-create-btn"));
		expect(await screen.findByTestId("mcp-token-reveal-panel")).toBeTruthy();
		expect(
			screen
				.getByTestId("mcp-client-tab-claude-desktop")
				.getAttribute("aria-selected"),
		).toBe("true");
		expect(screen.getByTestId("mcp-client-panel-claude-desktop")).toBeTruthy();

		// Switch to Antigravity tab via keyboard ArrowRight
		const claudeTab = screen.getByTestId("mcp-client-tab-claude-desktop");
		const agyTab = screen.getByTestId("mcp-client-tab-antigravity");
		claudeTab.focus();
		fireEvent.keyDown(claudeTab, { key: "ArrowRight" });
		expect(agyTab.getAttribute("aria-selected")).toBe("true");
		expect(document.activeElement).toBe(agyTab);
		expect(screen.getByTestId("mcp-client-panel-antigravity")).toBeTruthy();
		expect(screen.getByTestId("mcp-antigravity-native-badge")).toBeTruthy();

		// No redundant copy Bearer header button
		expect(screen.queryByTestId("mcp-token-copy-bearer-header")).toBeNull();

		// Server URL is visible unmasked; JSON & CLI are masked by default
		const urlPreview = screen.getByTestId("mcp-antigravity-url-preview");
		const jsonPreview = screen.getByTestId("mcp-antigravity-config-preview");
		const cliPreview = screen.getByTestId("mcp-antigravity-cli-preview");
		expect(urlPreview.textContent).toBe(
			"https://api.staging.teacheros.io.vn/mcp",
		);
		expect(jsonPreview.textContent).not.toContain(rawToken1);
		expect(cliPreview.textContent).not.toContain(rawToken1);
		expect(urlPreview.className).toContain("max-w-full");
		expect(urlPreview.className).toContain("overflow-x-auto");
		expect(jsonPreview.className).toContain("max-w-full");
		expect(jsonPreview.className).toContain("overflow-x-auto");
		expect(cliPreview.className).toContain("max-w-full");
		expect(cliPreview.className).toContain("overflow-x-auto");

		// Copy URL, JSON, and CLI copy real values even while masked
		fireEvent.click(screen.getByTestId("mcp-antigravity-copy-url"));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(writeText.mock.calls[0]?.[0]).toBe(
			"https://api.staging.teacheros.io.vn/mcp",
		);
		expect(toast.success).toHaveBeenLastCalledWith(
			"Đã sao chép Server URL MCP",
		);

		fireEvent.click(screen.getByTestId("mcp-antigravity-copy-json"));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
		const parsedJson = JSON.parse(writeText.mock.calls[1]?.[0] ?? "{}") as {
			mcpServers: {
				"teacher-os": { serverUrl: string; headers: { Authorization: string } };
			};
		};
		expect(parsedJson.mcpServers["teacher-os"]).toEqual({
			serverUrl: "https://api.staging.teacheros.io.vn/mcp",
			headers: { Authorization: `Bearer ${rawToken1}` },
		});
		expect(toast.success).toHaveBeenLastCalledWith(
			"Đã sao chép cấu hình Antigravity JSON",
		);

		fireEvent.click(screen.getByTestId("mcp-antigravity-copy-cli"));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
		expect(writeText.mock.calls[2]?.[0]).toBe(
			`agy mcp add --type http -H "Authorization: Bearer ${rawToken1}" teacher-os https://api.staging.teacheros.io.vn/mcp`,
		);
		expect(toast.success).toHaveBeenLastCalledWith(
			"Đã sao chép lệnh Antigravity CLI",
		);

		// Toggle reveal syncs across both tabs
		const toggleBtn = screen.getByTestId("mcp-token-toggle-reveal");
		expect(toggleBtn.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByTestId("mcp-token-secret-value").textContent).toBe(
			rawToken1,
		);
		expect(jsonPreview.textContent).toContain(rawToken1);
		expect(cliPreview.textContent).toContain(rawToken1);

		// Switch back to Claude Desktop keeps revealed state
		fireEvent.click(screen.getByTestId("mcp-client-tab-claude-desktop"));
		expect(
			screen.getByTestId("mcp-token-config-preview").textContent,
		).toContain(rawToken1);

		// Switch back to Antigravity, dismiss, then create another token -> remembers tab, resets revealed=false
		fireEvent.click(screen.getByTestId("mcp-client-tab-antigravity"));
		fireEvent.click(screen.getByTestId("mcp-token-dismiss-secret"));
		expect(screen.queryByTestId("mcp-token-reveal-panel")).toBeNull();

		fireEvent.change(screen.getByTestId("mcp-token-name-input"), {
			target: { value: "Antigravity Office" },
		});
		fireEvent.click(screen.getByTestId("mcp-token-create-btn"));
		expect(
			await screen.findByTestId("mcp-client-panel-antigravity"),
		).toBeTruthy();
		expect(
			screen
				.getByTestId("mcp-token-toggle-reveal")
				.getAttribute("aria-pressed"),
		).toBe("false");
		expect(
			screen.getByTestId("mcp-token-secret-value").textContent,
		).not.toContain(rawToken2);
		expect(
			screen.getByTestId("mcp-antigravity-config-preview").textContent,
		).not.toContain(rawToken2);
		expect(
			screen.getByTestId("mcp-antigravity-cli-preview").textContent,
		).not.toContain(rawToken2);

		// Single aria-live region only
		expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
	});

	it("manages collapsible setup guide visibility across default, 10/10, reveal, loading, error, and 403 states", async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.assign(navigator, { clipboard: { writeText } });

		renderCard();
		const toggle = await screen.findByTestId("mcp-guide-toggle");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(toggle.getAttribute("aria-controls")).toBe("mcp-setup-guide-panel");
		expect(screen.queryByTestId("mcp-guide-panel")).toBeNull();

		// Open guide and copy Server URL
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		const panel = screen.getByTestId("mcp-guide-panel");
		expect(screen.getByTestId("mcp-guide-url-preview").textContent).toBe(
			"https://api.staging.teacheros.io.vn/mcp",
		);
		expect(panel.textContent).toContain(".agents/mcp_config.json");
		expect(panel.textContent).toContain("Knowledge Work");
		expect(panel.textContent).toContain("Software Engineering");

		fireEvent.click(screen.getByTestId("mcp-guide-copy-url"));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(writeText.mock.calls[0]?.[0]).toBe(
			"https://api.staging.teacheros.io.vn/mcp",
		);

		// Guide hides while reveal panel is open
		repo.createMcpTokenRequest.mockResolvedValueOnce({
			token: { ...SAMPLE_TOKEN, id: "tok-new", name: "Laptop" },
			rawToken: "tos_mcp_guide_hide_secret",
		});
		fireEvent.change(screen.getByTestId("mcp-token-name-input"), {
			target: { value: "Laptop" },
		});
		fireEvent.click(screen.getByTestId("mcp-token-create-btn"));
		expect(await screen.findByTestId("mcp-token-reveal-panel")).toBeTruthy();
		expect(screen.queryByTestId("mcp-guide-toggle")).toBeNull();
		expect(screen.queryByTestId("mcp-guide-panel")).toBeNull();

		// Still accessible at 10/10 limit
		cleanup();
		repo.fetchMcpTokens.mockResolvedValueOnce({
			tokens: Array.from({ length: 10 }, (_, idx) => ({
				...SAMPLE_TOKEN,
				id: `tok-${idx}`,
				name: `Device ${idx}`,
			})),
			maxActiveTokens: 10,
			mcpPath: "/mcp",
		});
		renderCard();
		expect(await screen.findByText("10/10 mã")).toBeTruthy();
		expect(screen.getByTestId("mcp-guide-toggle")).toBeTruthy();

		// Hidden while loading
		cleanup();
		repo.fetchMcpTokens.mockReturnValueOnce(new Promise(() => {}));
		renderCard();
		expect(screen.queryByTestId("mcp-guide-toggle")).toBeNull();

		// Hidden on non-403 error
		cleanup();
		repo.fetchMcpTokens.mockRejectedValueOnce(
			new McpTokenRequestError("HTTP_500", 500),
		);
		renderCard();
		expect(
			await screen.findByText("Không tải được danh sách mã kết nối."),
		).toBeTruthy();
		expect(screen.queryByTestId("mcp-guide-toggle")).toBeNull();

		// Hidden on 403 forbidden
		cleanup();
		repo.fetchMcpTokens.mockRejectedValueOnce(
			new McpTokenRequestError("FORBIDDEN", 403),
		);
		renderCard();
		expect(
			await screen.findByTestId("mcp-token-forbidden-notice"),
		).toBeTruthy();
		expect(screen.queryByTestId("mcp-guide-toggle")).toBeNull();
	});
});
