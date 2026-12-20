// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Tabs } from "./tabs";

afterEach(cleanup);

describe("Tabs a11y semantics (issue #119)", () => {
	it("marks the active tab with aria-selected and exposes a tablist", () => {
		const html = renderToStaticMarkup(
			<Tabs
				tabs={[
					{ id: "a", label: "A" },
					{ id: "b", label: "B" },
				]}
				active="b"
				onChange={() => {}}
			/>,
		);
		expect(html).toContain('role="tablist"');
		const buttonA = html.match(/<button[^>]*>A<\/button>/)?.[0] ?? "";
		const buttonB = html.match(/<button[^>]*>B<\/button>/)?.[0] ?? "";
		expect(buttonA).toContain('role="tab"');
		expect(buttonA).toContain('aria-selected="false"');
		expect(buttonB).toContain('role="tab"');
		expect(buttonB).toContain('aria-selected="true"');
	});
});

describe("Tabs lớp v2 (segmented)", () => {
	it("track bg-muted p-[3px], item active bg-background shadow-sm", () => {
		const html = renderToStaticMarkup(
			<Tabs
				tabs={[
					{ id: "a", label: "A" },
					{ id: "b", label: "B" },
				]}
				active="b"
				onChange={() => {}}
			/>,
		);
		expect(html).toContain("rounded-lg bg-muted p-[3px]");
		const buttonB = html.match(/<button[^>]*>B<\/button>/)?.[0] ?? "";
		expect(buttonB).toContain("bg-background");
		expect(buttonB).toContain("shadow-sm");
	});
});

describe("Tabs optional a11y props and keyboard navigation", () => {
	it("supports ariaLabel, idPrefix, testId, and panelId", () => {
		render(
			<Tabs
				ariaLabel="Chọn ứng dụng"
				idPrefix="demo"
				tabs={[
					{ id: "first", label: "First", testId: "tab-first" },
					{
						id: "second",
						label: "Second",
						testId: "tab-second",
						panelId: "custom-panel-2",
					},
				]}
				active="first"
				onChange={() => {}}
			/>,
		);

		const tablist = screen.getByRole("tablist", { name: "Chọn ứng dụng" });
		expect(tablist).toBeTruthy();
		const first = screen.getByTestId("tab-first");
		const second = screen.getByTestId("tab-second");
		expect(first.getAttribute("id")).toBe("demo-tab-first");
		expect(first.getAttribute("aria-controls")).toBe("demo-panel-first");
		expect(second.getAttribute("id")).toBe("demo-tab-second");
		expect(second.getAttribute("aria-controls")).toBe("custom-panel-2");
	});

	it("navigates with ArrowRight, ArrowLeft, Home, and End with wrap-around focus", () => {
		const onChange = vi.fn();
		render(
			<Tabs
				ariaLabel="Demo nav"
				tabs={[
					{ id: "one", label: "One", testId: "tab-one" },
					{ id: "two", label: "Two", testId: "tab-two" },
					{ id: "three", label: "Three", testId: "tab-three" },
				]}
				active="one"
				onChange={onChange}
			/>,
		);

		const one = screen.getByTestId("tab-one");
		const two = screen.getByTestId("tab-two");
		const three = screen.getByTestId("tab-three");

		one.focus();
		fireEvent.keyDown(one, { key: "ArrowRight" });
		expect(onChange).toHaveBeenLastCalledWith("two");
		expect(document.activeElement).toBe(two);

		fireEvent.keyDown(two, { key: "End" });
		expect(onChange).toHaveBeenLastCalledWith("three");
		expect(document.activeElement).toBe(three);

		fireEvent.keyDown(three, { key: "ArrowRight" });
		expect(onChange).toHaveBeenLastCalledWith("one");
		expect(document.activeElement).toBe(one);

		fireEvent.keyDown(one, { key: "ArrowLeft" });
		expect(onChange).toHaveBeenLastCalledWith("three");
		expect(document.activeElement).toBe(three);

		fireEvent.keyDown(three, { key: "Home" });
		expect(onChange).toHaveBeenLastCalledWith("one");
		expect(document.activeElement).toBe(one);
	});
});
