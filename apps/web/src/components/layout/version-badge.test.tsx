// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VersionBadge } from "./version-badge";

afterEach(() => {
	cleanup();
});

describe("VersionBadge component", () => {
	it("renders a link to /changelog with the build version and WCAG 2.5.3 label", () => {
		const html = renderToStaticMarkup(<VersionBadge />);
		expect(html).toContain('data-testid="app-version"');
		expect(html).toContain('href="/changelog"');
		expect(html).toContain(`v${__APP_VERSION__}`);
		expect(html).toMatch(/v\d+\.\d+\.\d+/);
		expect(html).toContain(
			`aria-label="v${__APP_VERSION__} — Xem nhật ký cập nhật"`,
		);
	});

	it("invokes onNavigate when clicked", () => {
		const onNavigate = vi.fn();
		const preventNav = (e: MouseEvent) => e.preventDefault();
		document.addEventListener("click", preventNav);
		try {
			render(<VersionBadge onNavigate={onNavigate} />);

			fireEvent.click(screen.getByTestId("app-version"));
			expect(onNavigate).toHaveBeenCalledTimes(1);
		} finally {
			document.removeEventListener("click", preventNav);
		}
	});
});
