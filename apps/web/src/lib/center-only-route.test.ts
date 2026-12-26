import { afterEach, describe, expect, it, vi } from "vitest";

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
