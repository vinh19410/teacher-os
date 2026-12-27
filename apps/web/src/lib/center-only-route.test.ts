import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isCenterPortalPath } from "./center-only-route";

afterEach(() => {
	vi.doUnmock("./portal");
	vi.resetModules();
});

async function guardIn(portal: "teacher" | "center") {
	vi.resetModules();
	vi.doMock("./portal", () => ({ PORTAL: portal }));
	return (await import("./center-only-route")).requireCenterPortal;
}

describe("requireCenterPortal", () => {
	it("hides the page in the teacher app and opens it in the center portal", async () => {
		let thrown: unknown;
		try {
			(await guardIn("teacher"))();
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toMatchObject({ isNotFound: true });
		expect(await guardIn("center")).not.toThrow();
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
