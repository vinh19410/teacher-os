// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BriefcaseBusiness, School, Wallet } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type NavGroup, NavGroups } from "./nav-group";

afterEach(cleanup);

const MAIN: NavGroup = {
	group: "Giảng dạy",
	items: [{ key: "classes", label: "Lớp học", icon: School, href: "/classes" }],
};
const MANAGE: NavGroup = {
	group: "Quản lý",
	icon: BriefcaseBusiness,
	collapsible: true,
	items: [
		{ key: "tuition", label: "Doanh thu", icon: Wallet, href: "/tuition" },
		{
			key: "reports",
			label: "Báo cáo",
			icon: Wallet,
			href: "/reports",
			enabled: false,
		},
	],
};

function nav(
	activeKey: string,
	props: Partial<Parameters<typeof NavGroups>[0]> = {},
) {
	return <NavGroups groups={[MAIN, MANAGE]} activeKey={activeKey} {...props} />;
}

const toggle = () => screen.getByRole("button", { name: "Quản lý" });
const managed = () => screen.queryByRole("link", { name: "Doanh thu" });

describe("NavGroups — nhóm thường", () => {
	it("keeps a static label and always shows its items when collapsible is not set", () => {
		render(<NavGroups groups={[MAIN]} activeKey="" />);
		expect(screen.queryByRole("button")).toBeNull();
		expect(screen.getByText("Giảng dạy").tagName).toBe("DIV");
		expect(screen.getByRole("link", { name: "Lớp học" })).toBeTruthy();
	});
});

describe("NavGroups — nhóm đóng/mở", () => {
	it("starts closed and toggles through a real, focusable button", () => {
		render(nav("classes"));
		expect(toggle().tagName).toBe("BUTTON");
		expect(toggle().getAttribute("type")).toBe("button");
		expect(toggle().getAttribute("aria-expanded")).toBe("false");
		expect(toggle().hasAttribute("aria-controls")).toBe(false);
		expect(managed()).toBeNull();

		fireEvent.click(toggle());
		expect(toggle().getAttribute("aria-expanded")).toBe("true");
		const list = document.getElementById(
			toggle().getAttribute("aria-controls") ?? "",
		);
		expect(list?.contains(managed())).toBe(true);
		expect(screen.queryByRole("link", { name: "Báo cáo" })).toBeNull();

		fireEvent.click(toggle());
		expect(managed()).toBeNull();
	});

	it("does not navigate when toggled and reports the key of a chosen item", () => {
		const onSelect = vi.fn();
		render(nav("classes", { onSelect }));
		fireEvent.click(toggle());
		expect(onSelect).not.toHaveBeenCalled();
		fireEvent.click(managed() as HTMLElement);
		expect(onSelect).toHaveBeenCalledWith("tuition");
	});

	it("opens on mount when the active item is inside", () => {
		render(nav("tuition"));
		expect(toggle().getAttribute("aria-expanded")).toBe("true");
		expect(managed()?.getAttribute("aria-current")).toBe("page");
	});

	it("opens when navigation moves inside, then lets the user close it", () => {
		const { rerender } = render(nav("classes"));
		rerender(nav("tuition"));
		expect(managed()).toBeTruthy();

		fireEvent.click(toggle());
		rerender(nav("tuition"));
		expect(managed()).toBeNull();
	});

	it("ignores a disabled item when deciding whether to open", () => {
		render(nav("reports"));
		expect(toggle().getAttribute("aria-expanded")).toBe("false");
	});

	it("keeps the toggle usable and named in the collapsed rail", () => {
		render(nav("classes", { collapsed: true }));
		expect(toggle().getAttribute("title")).toBe("Quản lý");
		expect(screen.getByText("Quản lý").classList.contains("lg:sr-only")).toBe(
			true,
		);
		const [icon, chevron] = toggle().querySelectorAll("svg");
		expect(icon?.classList.contains("lg:hidden")).toBe(false);
		expect(chevron?.classList.contains("lg:hidden")).toBe(true);
		fireEvent.click(toggle());
		expect(managed()).toBeTruthy();
	});
});
