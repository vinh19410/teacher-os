import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePortal, splitPortalPath } from "./portal";

afterEach(() => {
	vi.doUnmock("./portal");
	vi.resetModules();
	vi.unstubAllGlobals();
});

describe("parsePortal", () => {
	it("means the teacher app when unset and refuses unknown values", () => {
		expect(parsePortal(undefined)).toBe("teacher");
		expect(parsePortal("")).toBe("teacher");
		expect(parsePortal("center")).toBe("center");
		expect(() => parsePortal("admin")).toThrow(/VITE_PORTAL/);
	});
});

describe("splitPortalPath", () => {
	it.each([
		["/teacher", { portal: "teacher", subPath: "/" }],
		["/teacher/tuition/1", { portal: "teacher", subPath: "/tuition/1" }],
		["/admin", { portal: "center", subPath: "/" }],
		["/admin/", { portal: "center", subPath: "/" }],
		["/admin/teacher", { portal: "center", subPath: "/teacher" }],
		["/teachers", null],
		["/administrator", null],
		["/dashboard", null],
	])("splits %s", (pathname, expected) => {
		expect(splitPortalPath(pathname)).toEqual(expected);
	});
});

/** Nạp lại module như trong bản build của `portal`. */
async function loadAs<T>(portal: "teacher" | "center", load: () => Promise<T>) {
	vi.resetModules();
	vi.doMock("./portal", async (original) => {
		const actual = await original<typeof import("./portal")>();
		return {
			...actual,
			PORTAL: portal,
			PORTAL_BASE_PATH: actual.PORTAL_BASE_PATHS[portal],
		};
	});
	return load();
}

describe("center build", () => {
	it("sends people back to /admin after signing in, and keeps a path of either portal", async () => {
		const { DEFAULT_RETURN_URL, toPortalReturnUrl } = await loadAs(
			"center",
			() => import("./kernel-load-state"),
		);
		expect(DEFAULT_RETURN_URL).toBe("/admin/dashboard");
		expect(toPortalReturnUrl("/")).toBe("/admin");
		expect(toPortalReturnUrl("/?tab=1")).toBe("/admin?tab=1");
		expect(toPortalReturnUrl("/tuition?a=1#b")).toBe("/admin/tuition?a=1#b");
		expect(toPortalReturnUrl("/admin/tuition")).toBe("/admin/tuition");
		expect(toPortalReturnUrl("/teacher/tuition")).toBe("/teacher/tuition");
		expect(toPortalReturnUrl("//evil.com")).toBe("/admin");
	});

	it("keeps path, query and hash when it changes portal", async () => {
		const { portalHref } = await loadAs(
			"teacher",
			() => import("./portal-switch"),
		);
		const at = (pathname: string) => ({ pathname, search: "?q=a", hash: "#b" });
		expect(portalHref("center", at("/teacher/tuition/1"))).toBe(
			"/admin/tuition/1?q=a#b",
		);
		expect(portalHref("teacher", at("/admin/syllabus"))).toBe(
			"/teacher/syllabus?q=a#b",
		);
		expect(portalHref("center", at("/teacher"))).toBe("/admin?q=a#b");
	});

	it("stops when the portal it came from sends the person straight back", async () => {
		const store = new Map<string, string>();
		vi.stubGlobal("sessionStorage", {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value),
		});
		const teacher = await loadAs("teacher", () => import("./portal-switch"));
		const center = await loadAs("center", () => import("./portal-switch"));
		expect(teacher.registerPortalSwitch("center", 1_000)).toBe(true);
		expect(center.registerPortalSwitch("teacher", 2_000)).toBe(false);
		// Tải lại cùng trang rồi đi tiếp cùng chiều thì vẫn được.
		expect(teacher.registerPortalSwitch("center", 3_000)).toBe(true);
		// Sau một lúc, đổi chiều là do quản trị viên bật hoặc tắt khu này.
		expect(center.registerPortalSwitch("teacher", 60_000)).toBe(true);
	});

	it("still switches when the browser refuses sessionStorage", async () => {
		vi.stubGlobal("sessionStorage", {
			getItem: () => {
				throw new Error("denied");
			},
		});
		const { registerPortalSwitch } = await loadAs(
			"teacher",
			() => import("./portal-switch"),
		);
		expect(registerPortalSwitch("center")).toBe(true);
	});
});
