import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isCenterPortalPath } from "./portal";

afterEach(() => {
	vi.doUnmock("./portal");
	vi.doUnmock("./repos/kernel");
	vi.resetModules();
	vi.unstubAllGlobals();
});

/** Mở trang ở bản build `portal` với tài khoản mà máy chủ trả `viewer`. */
async function open(portal: "teacher" | "center", viewer: unknown) {
	vi.resetModules();
	vi.doMock("./portal", async (original) => ({
		...(await original<typeof import("./portal")>()),
		PORTAL: portal,
	}));
	vi.doMock("./repos/kernel", async (original) => ({
		...(await original<typeof import("./repos/kernel")>()),
		kernelQueryOptions: () => ({
			queryKey: ["kernel"],
			queryFn: async () => {
				if (viewer instanceof Error) throw viewer;
				return { viewer };
			},
		}),
	}));
	const stored = new Map<string, string>();
	vi.stubGlobal("sessionStorage", {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
	});
	vi.stubGlobal("window", {
		location: {
			pathname: "/teacher/people/u-1",
			search: "?tab=a",
			hash: "",
			origin: "http://localhost:8001",
		},
	});
	const { requireCenterPortal } = await import("./center-only-route");
	return () =>
		requireCenterPortal().then(
			() => "open",
			(thrown: unknown) => thrown,
		);
}

describe("requireCenterPortal", () => {
	it("opens the page in the center portal", async () => {
		expect(await (await open("center", {}))()).toBe("open");
	});

	it.each([
		["a class teacher", { role: "class_teacher", portal: "teacher" }],
		["an owner whose portal is off", { role: "owner", portal: "teacher" }],
		["an account the server did not describe", undefined],
		["a failed load", new Error("offline")],
	])("does not exist in the teacher app for %s", async (_who, viewer) => {
		expect(await (await open("teacher", viewer))()).toMatchObject({
			isNotFound: true,
		});
	});

	it("takes an owner to the same page of their portal, but never in a loop", async () => {
		const visit = await open("teacher", { role: "owner", portal: "center" });
		expect(await visit()).toMatchObject({
			options: { href: "/admin/people/u-1?tab=a", reloadDocument: true },
		});
		// Khu kia vừa trả về đây: dừng thay vì chuyển qua chuyển về.
		sessionStorage.setItem(
			"teacher-os:portal-switch",
			JSON.stringify({ from: "center", at: Date.now() }),
		);
		expect(await visit()).toMatchObject({ isNotFound: true });
	});
});

describe("isCenterPortalPath", () => {
	it("covers every route that only the center portal opens", () => {
		const root = fileURLToPath(new URL("../routes/_auth", import.meta.url));
		const guarded = readdirSync(root, { recursive: true, encoding: "utf8" })
			.filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
			.filter((file) =>
				readFileSync(`${root}/${file}`, "utf8").includes(
					"beforeLoad: requireCenterPortal",
				),
			);
		expect(guarded.length).toBeGreaterThan(0);
		for (const file of guarded) {
			const path = `/${file.replace(/(\/(index|route))?\.tsx$/, "")}`;
			expect(isCenterPortalPath(path), path).toBe(true);
		}
		expect(isCenterPortalPath("/peoples")).toBe(false);
		expect(isCenterPortalPath("/classes")).toBe(false);
	});
});
