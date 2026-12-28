// @vitest-environment jsdom
import type { LibraryTestListItem } from "@teacher-os/api/library-contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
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

import { TestTable } from "./test-table";

function makeItem(
	overrides: Partial<LibraryTestListItem> & { id: string; title: string },
): LibraryTestListItem {
	return {
		description: null,
		skill: "reading",
		timeLimitSeconds: 3600,
		collection: "Cambridge 18",
		testGroup: "TEST 1",
		status: "draft",
		createdAt: "2026-10-01T00:00:00.000Z",
		updatedAt: "2026-10-02T00:00:00.000Z",
		partCount: 3,
		questionCount: 40,
		hasAllAudio: true,
		...overrides,
	};
}

describe("TestTable", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	it("đặt relative trên wrapper overflow-x-auto để chứa sr-only Thao tác mà không đặt relative lên <th>", () => {
		const items = [
			makeItem({ id: "t-draft", title: "Reading Draft", status: "draft" }),
			makeItem({ id: "t-ready", title: "Reading Ready", status: "ready" }),
		];

		act(() => {
			root.render(
				<TestTable
					items={items}
					deletingId={null}
					onToggleStatus={vi.fn()}
					onDelete={vi.fn()}
				/>,
			);
		});

		const table = container.querySelector("table");
		expect(table).not.toBeNull();
		const wrapper = table?.parentElement;
		expect(wrapper).not.toBeNull();
		expect(wrapper?.classList.contains("relative")).toBe(true);
		expect(wrapper?.classList.contains("overflow-x-auto")).toBe(true);

		const headers = Array.from(container.querySelectorAll("thead th"));
		const actionHeader = headers.at(-1);
		expect(actionHeader).toBeDefined();
		expect(actionHeader?.getAttribute("scope")).toBe("col");
		expect(actionHeader?.classList.contains("relative")).toBe(false);
		const srOnly = actionHeader?.querySelector("span.sr-only");
		expect(srOnly?.textContent).toBe("Thao tác");
	});

	it("render đủ nút Xuất bản / Hạ về nháp, Sửa, Xóa và gọi đúng callback", () => {
		const draftItem = makeItem({
			id: "t-draft",
			title: "Reading Draft",
			status: "draft",
		});
		const readyItem = makeItem({
			id: "t-ready",
			title: "Reading Ready",
			status: "ready",
		});
		const onToggleStatus = vi.fn();
		const onDelete = vi.fn();

		act(() => {
			root.render(
				<TestTable
					items={[draftItem, readyItem]}
					deletingId={null}
					onToggleStatus={onToggleStatus}
					onDelete={onDelete}
				/>,
			);
		});

		const buttons = Array.from(container.querySelectorAll("button"));
		const publishBtn = buttons.find((b) => b.textContent === "Xuất bản");
		const unpublishBtn = buttons.find((b) => b.textContent === "Hạ về nháp");
		const deleteBtns = buttons.filter((b) => b.textContent === "Xóa");

		expect(publishBtn).toBeDefined();
		expect(unpublishBtn).toBeDefined();
		expect(deleteBtns).toHaveLength(2);

		act(() => {
			publishBtn?.click();
			unpublishBtn?.click();
			deleteBtns[0]?.click();
		});

		expect(onToggleStatus).toHaveBeenNthCalledWith(1, draftItem, "ready");
		expect(onToggleStatus).toHaveBeenNthCalledWith(2, readyItem, "draft");
		expect(onDelete).toHaveBeenCalledWith(draftItem);
	});
});
