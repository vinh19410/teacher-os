// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

let mockAdmin: { id: string; name: string; email: string } = {
	id: "admin-1",
	name: "Admin",
	email: "admin@e2e.local",
};

vi.mock("@tanstack/react-router", () => ({
	useRouteContext: () => ({ admin: mockAdmin }),
	useMatchRoute: () => () => false,
	Outlet: () => <div data-testid="outlet-stub" />,
	Link: ({
		to,
		activeProps,
		activeOptions: _activeOptions,
		children,
		...rest
	}: {
		to: string;
		activeProps?: Record<string, unknown>;
		activeOptions?: unknown;
		children?: ReactNode;
		className?: string;
	}) => (
		<a
			href={to}
			{...(activeProps?.["data-active"] ? { "data-active": "true" } : {})}
			{...rest}
		>
			{children}
		</a>
	),
}));

const authClientMock = vi.hoisted(() => ({
	signOut: vi.fn(),
	clearSessionCache: vi.fn(),
}));
const toastMock = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({
	authClient: authClientMock,
}));
vi.mock("sonner", () => ({ toast: toastMock }));

import { adminQueryClient } from "@/lib/query-client";
import { AdminShell } from "./admin-shell";

afterEach(() => {
	adminQueryClient.clear();
	authClientMock.signOut.mockReset();
	authClientMock.clearSessionCache.mockReset();
	toastMock.error.mockReset();
	vi.unstubAllGlobals();
});

describe("AdminShell sidemenu & header layout", () => {
	it("stretches sidebar items on desktop and constrains width without centering overflow", () => {
		mockAdmin = { id: "admin-1", name: "Admin", email: "admin@e2e.local" };
		const html = renderToStaticMarkup(<AdminShell />);

		const asideMatch = html.match(/<aside[^>]*>/);
		expect(asideMatch).not.toBeNull();
		const asideTag = asideMatch?.[0] ?? "";
		expect(asideTag).toContain('aria-label="Điều hướng quản trị"');
		expect(asideTag).toContain("md:items-stretch");
		expect(asideTag).toMatch(/\b(?:md:)?shrink-0\b/);
		expect(asideTag).toContain("md:w-64");
		expect(asideTag).toContain("bg-sidebar");
		expect(asideTag).toContain("border-sidebar-border");
	});

	it("keeps brand header constrained inside sidebar and wraps cleanly on mobile", () => {
		const html = renderToStaticMarkup(<AdminShell />);

		expect(html).toContain('title="Cô Mỹ Dạy Tiếng Anh · Quản trị"');
		expect(html).toMatch(
			/<div class="[^"]*\bmin-w-0\b[^"]*\bbasis-60\b[^"]*\bmd:w-full\b[^"]*"/,
		);
		const brandSpanMatch = html.match(
			/<span class="[^"]*" title="Cô Mỹ Dạy Tiếng Anh · Quản trị">/,
		);
		expect(brandSpanMatch).not.toBeNull();
		const brandSpanTag = brandSpanMatch?.[0] ?? "";
		expect(brandSpanTag).toMatch(/\bmin-w-0\b/);
		expect(brandSpanTag).toMatch(/\bflex-1\b/);
		expect(brandSpanTag).toMatch(/\bleading-tight\b/);
		expect(brandSpanTag).not.toMatch(/\b(?:truncate|whitespace-nowrap)\b/);
		expect(html).toContain(">Admin<");
	});

	it("stretches nav full-width on desktop and preserves active nav link contract", () => {
		const html = renderToStaticMarkup(<AdminShell />);

		expect(html).toMatch(/<nav class="[^"]*\bmd:w-full\b[^"]*">/);
		expect(html).toMatch(/<nav class="[^"]*\bmax-w-full\b[^"]*">/);
		expect(html).not.toMatch(/<nav class="[^"]*\bshrink-0\b[^"]*">/);
		expect(html).toContain('href="/library/tests"');
		expect(html).toContain('href="/library/packs"');
		expect(html).toContain('href="/zoom"');
		expect(html).toContain('href="/feedback"');
		expect(html).toContain('data-testid="admin-nav-feedback"');
		expect(html).toContain('data-active="true"');
		expect(html).toContain("data-[active]:bg-sidebar-accent");
		expect(html).toContain("data-[active]:font-medium");
		expect(html).toContain("Thư viện đề");
		expect(html).toContain("Self Study Plan");
		expect(html).toContain("Tài khoản Zoom");
		expect(html).toContain("Khảo sát học viên");
	});

	it("protects header name truncation and sign-out button against narrow viewports, falling back to email", () => {
		mockAdmin = {
			id: "admin-2",
			name: "",
			email: "very-long-admin-account@e2e.local",
		};
		const html = renderToStaticMarkup(<AdminShell />);

		expect(html).toMatch(/<header class="[^"]*\bgap-3\b[^"]*">/);
		expect(html).toMatch(
			/<div class="[^"]*\bmin-w-0\b[^"]*\btruncate\b[^"]*">very-long-admin-account@e2e\.local<\/div>/,
		);
		expect(html).toMatch(
			/<button[^>]*class="[^"]*\bshrink-0\b[^"]*"[^>]*>[\s\S]*Đăng xuất<\/button>/,
		);
		expect(html).toContain('aria-label="Giao diện tối"');
		expect(html).toContain('role="switch"');
	});

	it("clears session cache and adminQueryClient on successful signOut and preserves cache on signOut error", async () => {
		mockAdmin = { id: "admin-1", name: "Admin", email: "admin@e2e.local" };
		const assign = vi.fn();
		vi.stubGlobal("location", { ...window.location, assign });
		const container = document.createElement("div");
		document.body.appendChild(container);
		const root: Root = createRoot(container);

		try {
			await act(async () => {
				root.render(<AdminShell />);
			});
			const button = Array.from(container.querySelectorAll("button")).find(
				(el) => el.textContent?.includes("Đăng xuất"),
			);
			expect(button).toBeDefined();

			// Error path preserves cache and does not redirect.
			adminQueryClient.setQueryData(
				["admin", "library", "packs"],
				[{ id: "p1" }],
			);
			authClientMock.signOut.mockResolvedValueOnce({
				error: { message: "failed" },
			});
			await act(async () => {
				button?.click();
				await Promise.resolve();
			});
			expect(toastMock.error).toHaveBeenCalledTimes(1);
			expect(authClientMock.clearSessionCache).not.toHaveBeenCalled();
			expect(
				adminQueryClient.getQueryData(["admin", "library", "packs"]),
			).toEqual([{ id: "p1" }]);
			expect(assign).not.toHaveBeenCalled();

			// Success path clears session cache and adminQueryClient before assign.
			authClientMock.signOut.mockResolvedValueOnce({ error: null });
			await act(async () => {
				button?.click();
				await Promise.resolve();
			});
			expect(authClientMock.clearSessionCache).toHaveBeenCalledTimes(1);
			expect(
				adminQueryClient.getQueryData(["admin", "library", "packs"]),
			).toBeUndefined();
			expect(assign).toHaveBeenCalledWith("/login");
		} finally {
			act(() => {
				root.unmount();
			});
			container.remove();
		}
	});
});
