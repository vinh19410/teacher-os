// @vitest-environment jsdom
import type { ViewerPortal } from "@teacher-os/api/contracts";
import {
	CENTER_PAGE_NOTICE,
	WRONG_ROLE_NOTICE_STORAGE_KEY,
} from "@teacher-os/auth/wrong-role-notice";
import { WrongRoleNotice } from "@teacher-os/ui/components/wrong-role-notice";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	portal: "teacher" as "teacher" | "center",
	viewer: undefined as { portal?: string } | undefined,
	replace: vi.fn(),
}));

vi.mock("@/lib/portal", async (original) => {
	const actual = await original<typeof import("@/lib/portal")>();
	return {
		...actual,
		get PORTAL() {
			return state.portal;
		},
	};
});
vi.mock("@/lib/data-store", () => ({
	useData: () => ({ data: { viewer: state.viewer } }),
}));
vi.mock("@/lib/navigation", () => ({ redirectReplace: state.replace }));

import { PortalGate } from "./portal-gate";

const page = vi.fn(() => <p>page</p>);
const Page = page;
const gate = () => (
	<PortalGate fallback={<p>loading</p>}>
		<Page />
	</PortalGate>
);

function open(build: ViewerPortal, url: string, viewer?: { portal?: string }) {
	state.portal = build;
	state.viewer = viewer;
	window.history.replaceState(null, "", url);
	return render(gate());
}

beforeEach(() => {
	window.sessionStorage.clear();
	vi.clearAllMocks();
});
afterEach(cleanup);

describe("PortalGate", () => {
	it.each([
		["teacher", "/teacher/tuition?q=a#b", { portal: "teacher" }, null],
		[
			"teacher",
			"/teacher/tuition?q=a#b",
			{ portal: "center" },
			"/admin/tuition?q=a#b",
		],
		["center", "/admin/tuition?q=a#b", { portal: "center" }, null],
		[
			"center",
			"/admin/tuition?q=a#b",
			{ portal: "teacher" },
			"/teacher/tuition?q=a#b",
		],
		// Máy chủ cũ hoặc giá trị lạ: về app giáo viên như trước nay.
		["teacher", "/teacher/tuition", undefined, null],
		["teacher", "/teacher/tuition", { portal: "other" }, null],
		["center", "/admin/tuition", {}, "/teacher/tuition"],
	] as const)(
		"in the %s build at %s with %o goes to %s",
		(build, url, viewer, target) => {
			open(build, url, viewer);
			if (target === null) {
				expect(screen.getByText("page")).toBeTruthy();
				expect(state.replace).not.toHaveBeenCalled();
			} else {
				expect(state.replace.mock.calls).toEqual([[target]]);
				expect(screen.getByText("loading")).toBeTruthy();
				// Trang không được dựng, nên không gọi dữ liệu hay ghi bản nháp.
				expect(page).not.toHaveBeenCalled();
			}
		},
	);

	it.each(["/people", "/people/u1?q=a", "/feedback/f1?tab=rules#x"])(
		"sends someone without the center portal from %s to the start page with a reason",
		(path) => {
			open("center", `/admin${path}`, { portal: "teacher" });
			expect(state.replace.mock.calls).toEqual([["/teacher/dashboard"]]);
			expect(window.sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
				CENTER_PAGE_NOTICE,
			);
			cleanup();
			// Khu giáo viên dựng thanh này; không để lại lời nhắc cho lần mở sau.
			render(<WrongRoleNotice storageKey={WRONG_ROLE_NOTICE_STORAGE_KEY} />);
			expect(screen.getByRole("status").textContent).toContain(
				"chỉ có trong khu chủ trung tâm",
			);
			expect(
				window.sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY),
			).toBeNull();
		},
	);

	it("leaves no message when the page exists in the other portal", () => {
		open("center", "/admin/tuition", { portal: "teacher" });
		expect(
			window.sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY),
		).toBeNull();
	});

	it("does not move someone who is working when a later snapshot changes the portal", () => {
		const { rerender } = open("teacher", "/teacher/tuition", {
			portal: "teacher",
		});
		state.viewer = { portal: "center" };
		rerender(gate());
		expect(screen.getByText("page")).toBeTruthy();
		expect(state.replace).not.toHaveBeenCalled();
	});

	it("switches again at once when the portal had opened in between", () => {
		open("center", "/admin/tuition", { portal: "teacher" });
		cleanup();
		open("teacher", "/teacher/tuition", { portal: "teacher" });
		cleanup();
		open("teacher", "/teacher/tuition", { portal: "center" });
		expect(state.replace.mock.calls).toEqual([
			["/teacher/tuition"],
			["/admin/tuition"],
		]);
	});

	it("stops with a reload button instead of bouncing between the two portals", () => {
		open("teacher", "/teacher/tuition", { portal: "center" });
		expect(state.replace).toHaveBeenCalledTimes(1);
		cleanup();
		open("center", "/admin/tuition", { portal: "teacher" });
		expect(state.replace).toHaveBeenCalledTimes(1);
		expect(screen.getByRole("alert").textContent).toContain(
			"Chưa mở được khu làm việc",
		);
		expect(screen.getByRole("button", { name: "Tải lại" })).toBeTruthy();
		expect(page).not.toHaveBeenCalled();
	});
});
