import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	restoreMembership,
	suspendMembership,
} from "../access/membership-suspension";
import { createMcpToken, verifyMcpBearerToken } from "../mcp/token-service";
import { readMergeBatch } from "./merge-batch";
import { finishOrgMerge, SETTLE_MS } from "./merge-run";
import {
	applyMerge,
	createMergeHarness,
	type MergeHarness,
	merge,
	SOURCE,
	succeeded,
	TARGET,
	TEACHER,
	undo,
} from "./merge-test-fixtures";
import { checkRollback, previewRollback } from "./rollback-run";

vi.setConfig({ testTimeout: 30_000 });

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
});
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
async function suspend(): Promise<string> {
	const [member] = await h.db
		.select()
		.from(schema.membership)
		.where(eq(schema.membership.userId, TEACHER));
	const result = await suspendMembership(h.db, {
		membershipId: member?.id ?? "",
		orgId: TARGET,
		reason: "Tạm ngưng",
		suspendedBy: null,
		confirmLastOwner: false,
		now: now(),
	});
	if (!result.ok) throw new Error(JSON.stringify(result));
	return result.suspensionId;
}
async function restore(suspensionId: string): Promise<void> {
	succeeded(
		await restoreMembership(h.db, {
			suspensionId,
			orgId: TARGET,
			restoredBy: null,
			now: now(),
		}),
	);
}

describe("access tokens", () => {
	const create = async (orgId: string) => {
		const input = { name: "Claude", expiresInDays: null };
		const caller = { orgId, userId: TEACHER };
		return succeeded(await createMcpToken(h.db, caller, input, now())).rawToken;
	};
	const status = async (rawToken: string) => {
		const result = await verifyMcpBearerToken(h.db, rawToken, {
			teacherEmails: [`${TEACHER}@example.com`],
			now,
		});
		return result.ok ? 200 : result.status;
	};
	const live = async () =>
		(await h.db.select().from(schema.mcpToken)).filter((t) => !t.revokedAt)
			.length;

	test("a revoked token stays revoked after a take-back, and the report says so", async () => {
		const before = await create(SOURCE);
		expect(await status(before)).toBe(200);
		const batchId = await merge(h);
		expect(await status(before)).toBe(401);
		await restore(await suspend());
		const created = await create(TARGET);
		// Giáo viên đứng lớp không dùng được token, nhưng token vẫn đang sống.
		expect([await status(created), await live()]).toEqual([403, 1]);

		expect(await previewRollback(h.db, batchId, now())).toMatchObject({
			state: "clean",
			tokensNotReturned: 2,
		});
		await undo(h, batchId);
		// Token của trung tâm không còn hiện với giáo viên, nên không được còn sống.
		expect([await status(before), await status(created)]).toEqual([401, 401]);
		expect(await live()).toBe(0);
		expect(await status(await create(SOURCE))).toBe(200);
	});
});

describe("suspending the teacher, the emergency brake", () => {
	test("works during the lock, and the merge can still be verified", async () => {
		const batchId = await applyMerge(h);
		const suspensionId = await suspend();
		h.clock.now += SETTLE_MS;
		expect(await finishOrgMerge(h.db, batchId, now())).toMatchObject({
			ok: true,
			verification: { clean: true },
		});
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "verified",
			locked: false,
		});
		expect((await h.request(TEACHER, "/api/kernel")).status).toBe(401);

		expect(await checkRollback(h.db, batchId, now())).toMatchObject({
			checkId: null,
			report: { reasons: [{ code: "TEACHER_NOT_IN_CENTER" }] },
		});
		await restore(suspensionId);
		await undo(h, batchId);
		const [member] = await h.db
			.select()
			.from(schema.membership)
			.where(eq(schema.membership.userId, TEACHER));
		expect(member).toMatchObject({ orgId: SOURCE, role: "teacher" });
	});

	test("a membership that is simply gone still stops the verification", async () => {
		const batchId = await applyMerge(h);
		await h.db
			.delete(schema.membership)
			.where(eq(schema.membership.userId, TEACHER));
		h.clock.now += SETTLE_MS;
		expect(await finishOrgMerge(h.db, batchId, now())).toMatchObject({
			reason: "mismatch",
			verification: {
				differences: [{ check: "people:membership", rows: 1 }],
			},
		});
	});
});
