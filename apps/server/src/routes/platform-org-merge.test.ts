import * as schema from "@teacher-os/db/schema/index";
import { afterEach, describe, expect, test } from "vitest";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
} from "../lib/center-test-fixtures";

const PATH = "/api/admin/org-merge/batch-atomicity-probe";
let h: CenterHarness | undefined;
afterEach(() => h?.close());

async function setup(batchProbeEnabled?: boolean) {
	h = await createCenterHarness({ batchProbeEnabled });
	await h.addUser("platform-admin", { role: "admin", email: ADMIN_EMAIL });
	await h.addUser("teacher");
	return h;
}

describe("batch atomicity probe", () => {
	test("reports that a broken batch leaves nothing behind", async () => {
		const { request, db } = await setup(true);
		const before = await db.select().from(schema.organization);
		const res = await request("platform-admin", PATH, { method: "POST" });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			batchRejected: true,
			rowsLeft: 0,
			atomic: true,
		});
		expect(await db.select().from(schema.organization)).toEqual(before);
	});

	test("does not exist unless the stage turns it on", async () => {
		const { request } = await setup();
		const res = await request("platform-admin", PATH, { method: "POST" });
		expect(res.status).toBe(404);
	});

	test("only a super admin on the console may run it", async () => {
		const { request } = await setup(true);
		expect((await request(null, PATH, { method: "POST" })).status).toBe(401);
		expect((await request("teacher", PATH, { method: "POST" })).status).toBe(
			403,
		);
		const elsewhere = await request("platform-admin", PATH, {
			method: "POST",
			headers: { Origin: "https://elsewhere.example.com" },
		});
		expect(elsewhere.status).toBe(403);
	});
});
