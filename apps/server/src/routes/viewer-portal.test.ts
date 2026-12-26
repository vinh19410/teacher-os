import type { KernelSnapshot } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
} from "../lib/center-test-fixtures";

let h: CenterHarness;

beforeEach(async () => {
	h = await createCenterHarness();
});
afterEach(() => h.close());

async function portalOf(who: string, cookie?: string) {
	const res = await h.request(who, "/api/kernel", { cookie });
	expect(res.status).toBe(200);
	return ((await res.json()) as KernelSnapshot).viewer?.portal;
}

describe("viewer.portal", () => {
	test.each([
		["owner", true, "active", "center"],
		["owner", false, "active", "teacher"],
		["owner", true, "inactive", "teacher"],
		["class_teacher", true, "active", "teacher"],
		["class_teacher", false, "active", "teacher"],
		["teacher", true, "active", "teacher"],
	] as const)(
		"%s in a center with portal_enabled %s and status %s gets %s",
		async (role, portalEnabled, status, expected) => {
			// Trong danh sách email thì trung tâm tạm dừng vẫn mở được app giáo viên.
			await h.addUser("member", { email: "legacy@example.com" });
			await h.addCenter("center-a", { portalEnabled, status });
			await h.addMember("member", "center-a", role);
			expect(await portalOf("member")).toBe(expected);
		},
	);

	test("a teacher whose organization is not a center stays in the teacher app", async () => {
		await h.addUser("legacy", { email: "legacy@example.com" });
		await h.addOrg("org-a");
		await h.addMember("legacy", "org-a", "owner");
		expect(await portalOf("legacy")).toBe("teacher");
	});

	test("follows the switch at once, also with a cached context cookie", async () => {
		await h.addUser("owner");
		await h.addCenter("center-a");
		await h.addMember("owner", "center-a", "owner");
		const first = await h.request("owner", "/api/kernel");
		const cookie = h.apiCtxFrom(first) ?? undefined;
		expect(cookie).toBeTruthy();
		expect(await portalOf("owner", cookie)).toBe("teacher");

		for (const [portalEnabled, expected] of [
			[true, "center"],
			[false, "teacher"],
		] as const) {
			await h.db
				.update(schema.center)
				.set({ portalEnabled })
				.where(eq(schema.center.orgId, "center-a"));
			expect(await portalOf("owner", cookie)).toBe(expected);
		}
	});

	test("the switch opens no route: a class teacher still gets 403 on finance", async () => {
		await h.addUser("teacher");
		await h.addCenter("center-a", { portalEnabled: true });
		await h.addMember("teacher", "center-a", "class_teacher");
		expect((await h.request("teacher", "/api/invoices")).status).toBe(403);
	});

	test.each(["suspended", "invited"])(
		"an account that is %s is refused before any portal is chosen",
		async (state) => {
			await h.addUser("guest");
			await h.addCenter("center-a", { portalEnabled: true });
			if (state === "suspended") {
				const membershipId = await h.addMember("guest", "center-a", "owner");
				await h.addUser("admin", { role: "admin", email: ADMIN_EMAIL });
				const suspended = await h.request(
					"admin",
					`/api/admin/centers/center-a/members/${membershipId}/suspend`,
					{ body: { reason: "test", confirmLastOwner: true } },
				);
				expect(suspended.status).toBe(200);
				await h.addSession("guest", "session-guest");
			} else {
				await h.invite("guest@example.com", "center-a", { role: "owner" });
			}
			const res = await h.request("guest", "/api/kernel");
			expect(res.status).toBe(403);
			expect(await res.json()).not.toHaveProperty("viewer");
		},
	);
});
