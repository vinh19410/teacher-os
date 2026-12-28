import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkRollback } from "../org-merge/rollback-run";
import { ruleOf, TABLE_RULES } from "../org-merge/rules";
import {
	CENTER,
	createRehearsal,
	FOREIGN,
	mergeTeacher,
	NOW,
	ORG_OF,
	rowCount,
} from "./rehearsal-test-fixtures";
import { previewMerge, seedLaterWork, seedOrganizations } from "./seed";

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
	vi.useRealTimers();
});

const total = (counts: Record<string, number>): number =>
	Object.values(counts).reduce((sum, count) => sum + count, 0);

/** Không điền, kèm lý do; mọi bảng khác mà việc gộp chuyển đi đều phải có dòng. */
const NOT_SEEDED: Readonly<Record<string, string>> = {
	grading_feedback_audio_draft: "cần file ghi âm đang chờ duyệt",
};

describe("seedOrganizations", () => {
	it("fills every table a merge moves and leaves other organizations alone", async () => {
		const rehearsal = await createRehearsal();
		const foreign = await rowCount(
			rehearsal,
			"lesson",
			`org_id = '${FOREIGN}'`,
		);
		await seedOrganizations(rehearsal.connection, ["a"], NOW);

		const empty: string[] = [];
		for (const table of Object.keys(TABLE_RULES)) {
			const { type } = ruleOf(table).action;
			if (type !== "move" && type !== "follow") continue;
			const where =
				type === "move"
					? `org_id = '${ORG_OF.a}'`
					: `EXISTS (SELECT 1 FROM (SELECT * FROM "${table}") x WHERE ${
							ruleOf(table).pk[0]
						} LIKE 'rehearsal-a-%')`;
			if ((await rowCount(rehearsal, table, where)) === 0) empty.push(table);
		}
		expect(empty.sort()).toEqual(Object.keys(NOT_SEEDED).sort());
		expect(await rowCount(rehearsal, "lesson", `org_id = '${FOREIGN}'`)).toBe(
			foreign,
		);
		expect(await rowCount(rehearsal, "lesson", `org_id = '${ORG_OF.b}'`)).toBe(
			0,
		);
	});

	it("is ready to merge at every size, within the take-back limit", async () => {
		const rehearsal = await createRehearsal();
		const { merges, added, addedIn } = await seedOrganizations(
			rehearsal.connection,
			["a", "b", "c"],
			NOW,
		);
		console.info("rows", JSON.stringify(addedIn), JSON.stringify(added));
		expect(total(addedIn)).toBe(total(added));
		console.info("calls", rehearsal.connection.calls, JSON.stringify(merges));
		// Cả tài khoản Cloudflare dùng chung khoảng 1200 lượt gọi mỗi 5 phút.
		expect(rehearsal.connection.calls).toBeLessThan(600);
		for (const merge of Object.values(merges)) {
			expect(merge.blockers).toEqual([]);
		}
		expect(merges["a:real"]?.studentPairs).toBe(1);
		expect(merges["c:one-student"]?.studentPairs).toBe(1);
		expect(merges["b:large"]?.takeBackLoad).toBeGreaterThan(25_000);
		expect(merges["b:large"]?.takeBackLoad).toBeLessThan(30_000);
	});

	it("adds nothing on a second run, even on another day", async () => {
		const rehearsal = await createRehearsal();
		await seedOrganizations(rehearsal.connection, ["a", "c"], NOW);
		const later = new Date(NOW.getTime() + 5 * 86_400_000 + 3_600_000);
		const { added, merges } = await seedOrganizations(
			rehearsal.connection,
			["a", "c"],
			later,
		);
		expect(total(added)).toBe(0);
		expect(merges["a:real"]?.blockers).toEqual([]);
	});

	it("puts back only the rows that are missing", async () => {
		const rehearsal = await createRehearsal();
		await seedOrganizations(rehearsal.connection, ["c"], NOW);
		await rehearsal.connection.query(
			"DELETE FROM vocab_review_log WHERE card_id = 'rehearsal-c-card-001-003'",
		);
		const missing = await rowCount(rehearsal, "vocab_review_log");
		const { added } = await seedOrganizations(rehearsal.connection, ["c"], NOW);
		expect(Object.keys(added).filter((table) => added[table])).toEqual([
			"vocab_review_log",
		]);
		expect(await rowCount(rehearsal, "vocab_review_log")).toBeGreaterThan(
			missing,
		);
	});

	it("reuses a student profile the app already created for a test account", async () => {
		const rehearsal = await createRehearsal();
		await rehearsal.connection.query(
			`INSERT INTO student (id, org_id, name, email) VALUES ('own-profile', '${CENTER}', 'X', 'rehearsal-student-a@smoke.teacheros.internal')`,
		);
		const { merges } = await seedOrganizations(
			rehearsal.connection,
			["a"],
			NOW,
		);
		expect(merges["a:real"]).toMatchObject({ studentPairs: 1, blockers: [] });
		expect(
			await rowCount(rehearsal, "vocab_card", "student_id = 'own-profile'"),
		).toBeGreaterThan(0);
	});

	it.each([
		[
			"the teacher has a colleague",
			`INSERT INTO membership (id, org_id, user_id, role) VALUES ('m', '${ORG_OF.b}', 'teacher-one', 'teacher')`,
		],
		[
			"the teacher works for another center",
			`UPDATE membership SET org_id = '${CENTER}', role = 'class_teacher' WHERE user_id = 'rehearsal-teacher-b'`,
		],
		[
			"the teacher's own organization is a center",
			`INSERT INTO center (org_id, display_name) VALUES ('${ORG_OF.b}', 'X')`,
		],
		[
			"the teacher never signed in",
			"DELETE FROM membership WHERE user_id = 'rehearsal-teacher-c'",
		],
		[
			"the center has an owner who is not a test account",
			`INSERT INTO membership (id, org_id, user_id, role) VALUES ('m', '${CENTER}', 'teacher-one', 'owner')`,
		],
		[
			"the center is closed",
			`UPDATE center SET status = 'inactive' WHERE org_id = '${CENTER}'`,
		],
		[
			"the owner account does not exist",
			"DELETE FROM user WHERE id = 'center-owner'",
		],
	])("writes nothing when %s", async (_, change) => {
		const rehearsal = await createRehearsal();
		await rehearsal.connection.query(change);
		const { rows: before } = await rehearsal.connection.query(
			"SELECT total_changes() AS n",
		);
		await expect(
			seedOrganizations(rehearsal.connection, ["a"], NOW),
		).rejects.toThrow(/Nothing was written/);
		const { rows: after } = await rehearsal.connection.query(
			"SELECT total_changes() AS n",
		);
		expect(after).toEqual(before);
	});
});

describe("seedLaterWork", () => {
	it("needs a finished merge, then raises the take-back load once", async () => {
		const rehearsal = await createRehearsal();
		await seedOrganizations(rehearsal.connection, ["a"], NOW);
		await expect(
			seedLaterWork(rehearsal.connection, ["a"], NOW),
		).rejects.toThrow(/Not merged/);

		const batchId = await mergeTeacher(rehearsal, "a");
		const loadNow = async () => {
			const check = await checkRollback(
				rehearsal.h.db,
				batchId,
				new Date(rehearsal.h.clock.now),
			);
			if (!check.ok) throw new Error(check.reason);
			return check.report.takeBackLoad;
		};
		const loadAtMerge = await loadNow();
		const later = new Date(rehearsal.h.clock.now);
		await expect(
			seedOrganizations(rehearsal.connection, ["a"], later),
		).rejects.toThrow(/Already merged/);

		const added = await seedLaterWork(rehearsal.connection, ["a"], later);
		console.info("late a", total(added), JSON.stringify(added));
		const loadAfter = await loadNow();
		console.info("load of a", loadAtMerge, "then", loadAfter);
		expect(loadAfter).toBeGreaterThan(loadAtMerge * 1.25);
		for (const table of [
			"lesson",
			"quiz_attempt",
			"vocab_review_log",
			"invoice",
			"payment_transaction",
		]) {
			expect(added[table], table).toBeGreaterThan(0);
		}
		const again = await seedLaterWork(
			rehearsal.connection,
			["a"],
			new Date(later.getTime() + 2 * 86_400_000),
		);
		expect(total(again)).toBe(0);
	});
});

it("previews the blockers of an organization that is not ready", async () => {
	const rehearsal = await createRehearsal();
	const preview = await previewMerge(
		rehearsal.connection,
		{ sourceOrgId: ORG_OF.a, targetOrgId: CENTER },
		NOW,
	);
	expect(preview.blockers).toContain("TARGET_BANK_NOT_LINKED");
});
