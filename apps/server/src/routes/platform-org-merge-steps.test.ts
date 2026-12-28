import type {
	OrgMergeDryRunResponse,
	OrgMergeListResponse,
	OrgMergeSourceListResponse,
	OrgMergeState,
	OrgMergeStepErrorResponse,
	OrgMergeUndoCheckResponse,
} from "@teacher-os/api/org-merge-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ADMIN_EMAIL } from "../lib/center-test-fixtures";
import { readMergeBatch } from "../lib/org-merge/merge-batch";
import { SETTLE_MS } from "../lib/org-merge/merge-run";
import {
	CLASS,
	SURVEYED,
	seedLiveClass,
} from "../lib/org-merge/merge-scenario-fixtures";
import {
	addSecondSource,
	compare,
	createMergeHarness,
	environment,
	type MergeHarness,
	makeOld,
	openCenter,
	SOURCE,
	SOURCE_TWO,
	snapshot,
	TARGET,
	TEACHER,
	TEACHER_TWO,
} from "../lib/org-merge/merge-test-fixtures";
import { CHECK_TTL_MS, lockForRun } from "../lib/org-merge/write-lock-steps";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const BASE = "/api/admin/org-merge";
const ADMIN = "platform-admin";
const STEPS = [
	"dry-run",
	"apply",
	"finish",
	"cancel",
	"undo-check",
	"undo",
	"release",
	"resume",
];

let h: MergeHarness;
let logs: string[];
beforeEach(async () => {
	logs = [];
	const keep = (...args: unknown[]) => {
		logs.push(args.map(String).join(" "));
	};
	for (const method of ["log", "info", "warn", "error"] as const) {
		vi.spyOn(console, method).mockImplementation(keep);
	}
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await h.addUser(ADMIN, { role: "admin", email: ADMIN_EMAIL });
	await openCenter(h);
	await seedLiveClass(h);
	await makeOld(h);
});
afterEach(() => {
	h.close();
	vi.restoreAllMocks();
});

const post = (step: string, body: unknown, who: string | null = ADMIN) =>
	h.request(who, `${BASE}/${step}`, { method: "POST", body });
async function ok<T>(step: string, body: unknown): Promise<T> {
	const res = await post(step, body);
	const answer: unknown = await res.json();
	expect(res.status, JSON.stringify(answer)).toBe(200);
	return answer as T;
}
async function refused(step: string, body: unknown) {
	const res = await post(step, body);
	const answer = (await res.json()) as OrgMergeStepErrorResponse;
	expect(res.status, JSON.stringify(answer)).toBeGreaterThanOrEqual(400);
	return answer;
}
type Stepped = { state: OrgMergeState };
const list = async () =>
	(await (await h.request(ADMIN, BASE)).json()) as OrgMergeListResponse;
const dryRun = (sourceOrgId = SOURCE) =>
	ok<OrgMergeDryRunResponse>("dry-run", {
		sourceOrgId,
		targetOrgId: TARGET,
		studentPairs: [],
	});
async function checked(sourceOrgId?: string): Promise<string> {
	const { state, report } = await dryRun(sourceOrgId);
	if (!state) throw new Error(JSON.stringify(report.blockers));
	return state.batchId;
}
async function merged(): Promise<string> {
	const batchId = await checked();
	await ok("apply", { batchId });
	h.clock.now += SETTLE_MS;
	await ok("finish", { batchId });
	return batchId;
}
async function undoCheck(batchId: string) {
	const { check, report, details } = await ok<OrgMergeUndoCheckResponse>(
		"undo-check",
		{ batchId },
	);
	return { batchId, checkId: check?.checkId ?? "", report, details };
}
/** Học viên trung tâm thêm vào lớp của giáo viên sau khi gộp. */
async function addNewStudent(id: string) {
	await h.db
		.insert(schema.student)
		.values({ id, orgId: TARGET, name: `Học viên ${id}` });
	await h.db.insert(schema.enrollment).values({
		id: `enroll-${id}`,
		orgId: TARGET,
		studentId: id,
		classId: CLASS,
	});
}
const addNotice = (id: string, orgId = SOURCE) =>
	h.db.insert(schema.notif).values({ id, orgId, text: "Mới", time: "" });
/** Một lượt chạy đã khóa giáo viên rồi chết. */
async function dieAfterLock(batchId: string) {
	const batch = await readMergeBatch(h.db, batchId);
	if (!batch) throw new Error("no batch");
	await lockForRun(h.db, batch, ADMIN, new Date(h.clock.now));
}

describe("who may use it", () => {
	test("only a super admin on the console", async () => {
		await h.addUser("stranger");
		for (const step of STEPS) {
			expect((await post(step, {}, null)).status, step).toBe(401);
			for (const who of ["stranger", TEACHER, "center-owner"]) {
				expect((await post(step, {}, who)).status, step).toBe(403);
			}
			const elsewhere = await h.request(ADMIN, `${BASE}/${step}`, {
				method: "POST",
				body: {},
				headers: { Origin: "https://elsewhere.example.com" },
			});
			expect(elsewhere.status, step).toBe(403);
			expect((await post(step, { batchId: 1 })).status, step).toBe(400);
		}
		for (const path of ["", "/sources"]) {
			expect((await h.request(TEACHER, `${BASE}${path}`)).status).toBe(403);
		}
	});

	test("lists organizations of one teacher, not centers", async () => {
		const res = await h.request(ADMIN, `${BASE}/sources`);
		const { sources } = (await res.json()) as OrgMergeSourceListResponse;
		expect(sources.map(({ orgId }) => orgId)).toContain(SOURCE);
		expect(sources.map(({ orgId }) => orgId)).not.toContain(TARGET);
		expect(sources.find(({ orgId }) => orgId === SOURCE)).toMatchObject({
			classCount: 1,
			studentCount: 2,
		});
	});

	test("a teacher is found by name or e-mail, and a cut list says so", async () => {
		const each =
			"WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 214)";
		// Người cuối xếp sau mọi người khác, nên không nằm trong 200 dòng đầu.
		await h.client.migrate([
			`INSERT INTO "user" (id, name, email, email_verified) ${each} SELECT 'many-' || i, iif(i = 214, 'Ứng Thị Đào', 'An ' || i), iif(i = 214, 'last.one', 'many-' || i) || '@example.com', 1 FROM n`,
			`INSERT INTO organization (id, name) ${each} SELECT 'many-' || i, 'Nơi ' || i FROM n`,
			`INSERT INTO membership (id, user_id, org_id, role) ${each} SELECT 'many-' || i, 'many-' || i, 'many-' || i, 'teacher' FROM n`,
		]);
		const all = (await (
			await h.request(ADMIN, `${BASE}/sources`)
		).json()) as OrgMergeSourceListResponse;
		expect(all.sources).toHaveLength(200);
		expect(all.truncated).toBe(true);
		expect(all.sources.map(({ orgId }) => orgId)).not.toContain("many-214");

		const find = (search: string) =>
			ok<OrgMergeSourceListResponse>("sources", { search });
		for (const search of [
			"Ứng Thị Đào",
			"ung thi dao",
			"ỨNG THỊ",
			"ứng thị".normalize("NFD"),
			" LAST.one@example.com ",
			"nơi 214",
		]) {
			expect(await find(search), search).toEqual({
				sources: [
					{
						orgId: "many-214",
						name: "Nơi 214",
						teacherName: "Ứng Thị Đào",
						teacherEmail: "last.one@example.com",
						classCount: 0,
						studentCount: 0,
					},
				],
				truncated: false,
			});
		}
		for (const nobody of ["%", "_", "không có ai tên này ".repeat(9)]) {
			expect(await find(nobody), nobody).toEqual({
				sources: [],
				truncated: false,
			});
		}
		expect(await find("")).toEqual(all);
		expect((await post("sources", { search: "x".repeat(201) })).status).toBe(
			400,
		);
		expect((await post("sources", { search: "dao" }, TEACHER)).status).toBe(
			403,
		);
		expect(logs.join("\n")).not.toMatch(/last\.one|dao|Đào/i);
	});

	test("tells apart two teachers of the same name", async () => {
		const { state } = await dryRun();
		expect(state).toMatchObject({
			teacherName: expect.any(String),
			teacherEmail: `${TEACHER}@example.com`,
		});
		expect(logs.join("\n")).not.toContain("@example.com");
	});
});

test("merge, wait, check, take back: every row is as before", async () => {
	const before = await snapshot(h);
	const { state } = await dryRun();
	expect(state).toMatchObject({
		phase: "checked",
		actions: ["apply", "cancel"],
		teacherLocked: false,
	});
	const batchId = state?.batchId ?? "";
	expect((await ok<Stepped>("apply", { batchId })).state).toMatchObject({
		phase: "settling",
		teacherLocked: true,
		continueAt: new Date(h.clock.now + SETTLE_MS).toISOString(),
		check: null,
	});
	expect(await refused("finish", { batchId })).toMatchObject({
		code: "TOO_EARLY",
	});
	h.clock.now += SETTLE_MS;
	expect((await ok<Stepped>("finish", { batchId })).state).toMatchObject({
		phase: "merged",
		teacherLocked: false,
	});
	const undo = await undoCheck(batchId);
	expect(undo.report.state).toBe("clean");
	expect((await ok<Stepped>("undo", undoBody(undo))).state).toMatchObject({
		phase: "undo-settling",
		actions: [],
		teacherLocked: true,
	});
	h.clock.now += SETTLE_MS;
	expect((await list()).merges[0]).toMatchObject({
		phase: "undo-to-verify",
		actions: ["finish", "release"],
	});
	expect((await ok<Stepped>("finish", { batchId })).state).toMatchObject({
		phase: "undone",
		teacherLocked: false,
	});
	expect(compare(before, await snapshot(h))).toEqual({
		changed: [],
		added: {},
		removed: {},
	});
});

const undoBody = ({
	batchId,
	checkId,
}: {
	batchId: string;
	checkId: string;
}) => ({
	batchId,
	checkId,
});

describe("a run needs the check it was approved on", () => {
	test("another condition or an old check refuses the merge and leaves nobody locked", async () => {
		const batchId = await checked();
		// Dòng mới của nơi đang hoạt động thì không cản; điều kiện về tiền thì có.
		await addNotice("one-more");
		await h.db
			.insert(schema.creditWallet)
			.values({ orgId: SOURCE, balance: 0, planKind: "monthly" });
		expect(await refused("apply", { batchId })).toMatchObject({
			code: "DATA_CHANGED",
			state: { phase: "checked", teacherLocked: false },
		});
		const again = await checked();
		expect(again).not.toBe(batchId);
		expect(await refused("apply", { batchId })).toMatchObject({
			code: "CHECK_REPLACED",
			state: { phase: "cancelled" },
		});
		h.clock.now += CHECK_TTL_MS;
		expect(await refused("apply", { batchId: again })).toMatchObject({
			code: "CHECK_EXPIRED",
			state: { phase: "check-expired", teacherLocked: false },
		});
	});

	test("a preview that somebody cancelled is not called replaced", async () => {
		const batchId = await checked();
		await ok("cancel", { batchId });
		expect(await refused("apply", { batchId })).toMatchObject({
			code: "WRONG_PHASE",
			state: { phase: "cancelled" },
		});
	});

	test("a preview replaced between reading and locking says so", async () => {
		const batchId = await checked();
		const { insert } = h.db;
		let raced = false;
		h.db.insert = ((table: Parameters<typeof insert>[0]) => {
			const query = insert.call(h.db, table);
			if (raced || table !== schema.userWriteLock) return query;
			raced = true;
			const { select } = query;
			query.select = ((from: never) => {
				const locking = select.call(query, from);
				const { onConflictDoNothing } = locking;
				locking.onConflictDoNothing = (() =>
					checked().then(() => onConflictDoNothing.call(locking))) as never;
				return locking;
			}) as never;
			return query;
		}) as never;
		const answer = await refused("apply", { batchId });
		h.db.insert = insert;
		expect(raced).toBe(true);
		expect(answer).toMatchObject({
			code: "CHECK_REPLACED",
			state: { phase: "cancelled", teacherLocked: false },
		});
	});

	test("another student who would leave, or an old or replaced check, refuses taking back", async () => {
		const batchId = await merged();
		expect(await refused("undo", { batchId, checkId: "none" })).toMatchObject({
			code: "CHECK_EXPIRED",
		});
		const first = await undoCheck(batchId);
		const second = await undoCheck(batchId);
		expect(await refused("undo", undoBody(first))).toMatchObject({
			code: "CHECK_REPLACED",
			state: { phase: "merged", teacherLocked: false },
		});
		await addNewStudent("one-more");
		expect(await refused("undo", undoBody(second))).toMatchObject({
			code: "DATA_CHANGED",
			state: { phase: "merged", teacherLocked: false },
		});
		const third = await undoCheck(batchId);
		expect(third.report.leavingStudents).toBe(1);
		expect(third.details.leavingStudents).toEqual([
			{
				name: "Học viên one-more",
				classes: [{ name: expect.any(String), returns: true }],
			},
		]);
		h.clock.now += CHECK_TTL_MS;
		expect(await refused("undo", undoBody(third))).toMatchObject({
			code: "CHECK_EXPIRED",
			state: { teacherLocked: false },
		});
	});

	/** Câu đọc trạng thái cho màn hình, chạy sau khi bước đã xong. */
	const READS_STATE = /user_write_lock[\s\S]* order by /;

	test("a check of somebody else between the report and the state is not mistaken for this one", async () => {
		const batchId = await merged();
		let other = "";
		h.interruptBefore(READS_STATE, async () => {
			await addNewStudent("one-more");
			({ checkId: other } = await undoCheck(batchId));
		});
		const mine = await ok<OrgMergeUndoCheckResponse>("undo-check", { batchId });
		expect(h.isInterruptionPending()).toBe(false);
		expect(mine.report.leavingStudents).toBe(0);
		expect(mine.details.leavingStudents).toEqual([]);
		// Trạng thái đã là của lần sau, nhưng mã đi cùng báo cáo thì không.
		expect(mine.state.check?.checkId).toBe(other);
		expect(mine.check).toEqual({
			checkId: expect.any(String),
			expiresAt: new Date(h.clock.now + CHECK_TTL_MS).toISOString(),
		});
		expect(mine.check?.checkId).not.toBe(other);
		expect(
			await refused("undo", { batchId, checkId: mine.check?.checkId }),
		).toMatchObject({
			code: "CHECK_REPLACED",
			state: { phase: "merged", teacherLocked: false },
		});
	});

	test("what is agreed to is what was shown, also when somebody checks at the same time", async () => {
		const batchId = await merged();
		// Lần xem của người khác xong trước khi lần này đọc danh sách học viên rời đi.
		h.interruptBefore(/from student person/, async () => {
			await addNewStudent("one-more");
			await undoCheck(batchId);
		});
		const { report, details } = await undoCheck(batchId);
		expect(h.isInterruptionPending()).toBe(false);
		expect(details.leavingStudents).toHaveLength(1);
		expect(report.leavingStudents).toBe(1);
	});

	test("a preview of a merge that somebody replaced keeps its own batch", async () => {
		let other = "";
		h.interruptBefore(READS_STATE, async () => {
			other = await checked();
		});
		const mine = await dryRun();
		expect(h.isInterruptionPending()).toBe(false);
		expect(mine.check).toEqual({
			batchId: expect.any(String),
			expiresAt: new Date(h.clock.now + CHECK_TTL_MS).toISOString(),
		});
		expect(mine.check?.batchId).not.toBe(other);
		expect(
			await refused("apply", { batchId: mine.check?.batchId }),
		).toMatchObject({ code: "CHECK_REPLACED" });
	});

	test("a blocked preview gives no batch and says why", async () => {
		await h.db
			.insert(schema.syllabus)
			.values({ id: "center-syllabus", orgId: TARGET, name: "Của trung tâm" });
		await h.db
			.update(schema.classTable)
			.set({ syllabusId: "center-syllabus" })
			.where(eq(schema.classTable.id, CLASS));
		const { state, report, check } = await dryRun();
		expect(state).toBeNull();
		expect(check).toBeNull();
		expect(report.blockers).toEqual([{ code: "LINKED_WITH_CENTER", count: 1 }]);
		expect(report.references).toMatchObject([
			{ column: "class.syllabus_id", intoCenter: 1 },
		]);
		expect((await list()).merges).toEqual([]);
	});

	test("another teacher in a class stops taking back and says how to go on", async () => {
		const batchId = await merged();
		await h.addUser(TEACHER_TWO);
		await h.addMember(TEACHER_TWO, TARGET, "class_teacher");
		await h.db.insert(schema.classTeacherAssignment).values({
			id: "other",
			orgId: TARGET,
			classId: CLASS,
			userId: TEACHER_TWO,
		});
		const { report, checkId } = await undoCheck(batchId);
		expect(checkId).toBe("");
		expect(report.reasons).toEqual([
			{ code: "CLASS_HAS_OTHER_TEACHER", count: 1 },
		]);
	});
});

describe("one run at a time, and a lost answer", () => {
	test("a second teacher waits until the first run is finished", async () => {
		await addSecondSource(h);
		const first = await checked();
		const second = await checked(SOURCE_TWO);
		await ok("apply", { batchId: first });
		expect(await refused("apply", { batchId: second })).toMatchObject({
			code: "ANOTHER_RUN_ACTIVE",
			state: { phase: "checked", teacherLocked: false },
		});
		// Việc phải làm nốt đứng đầu danh sách, dù lô kia mới hơn.
		expect((await list()).merges.map(({ batchId }) => batchId)).toEqual([
			first,
			second,
		]);
		h.clock.now += SETTLE_MS;
		await ok("finish", { batchId: first });
		await ok("apply", { batchId: await checked(SOURCE_TWO) });
	});

	test("every step can be repeated", async () => {
		const batchId = await checked();
		const twice = async (step: string, body: unknown) => {
			const first = await ok<Stepped>(step, body);
			const state = await snapshot(h);
			expect(await ok<Stepped>(step, body)).toEqual(first);
			expect(await snapshot(h)).toEqual(state);
		};
		await twice("apply", { batchId });
		h.clock.now += SETTLE_MS;
		await twice("finish", { batchId });
		await twice("undo", undoBody(await undoCheck(batchId)));
		h.clock.now += SETTLE_MS;
		await twice("finish", { batchId });
		await twice("cancel", { batchId: await checked() });
	});

	test("two clicks at once merge once", async () => {
		const batchId = await checked();
		const answers = await Promise.all([
			post("apply", { batchId }),
			post("apply", { batchId }),
		]);
		expect(answers.some(({ status }) => status === 200)).toBe(true);
		const [state] = (await list()).merges;
		expect(state).toMatchObject({ phase: "settling", teacherLocked: true });
		h.clock.now += SETTLE_MS;
		await ok("finish", { batchId });
	});
});

describe("a run that died", () => {
	test("before moving anything: the same step continues, or cancel unlocks", async () => {
		const batchId = await checked();
		await dieAfterLock(batchId);
		expect((await list()).merges[0]).toMatchObject({
			phase: "interrupted",
			actions: ["apply", "cancel"],
			teacherLocked: true,
		});
		expect((await ok<Stepped>("cancel", { batchId })).state).toMatchObject({
			phase: "cancelled",
			teacherLocked: false,
		});
		const next = await checked();
		await dieAfterLock(next);
		expect((await ok<Stepped>("apply", { batchId: next })).state).toMatchObject(
			{ phase: "settling" },
		);
	});

	test("after moving: nothing unlocks without the check, and nobody has to hurry", async () => {
		const batchId = await checked();
		await ok("apply", { batchId });
		expect(await refused("cancel", { batchId })).toMatchObject({
			code: "WRONG_PHASE",
			state: { teacherLocked: true },
		});
		h.clock.now += 3 * 24 * 60 * 60_000;
		expect((await list()).merges[0]).toMatchObject({
			phase: "to-verify",
			actions: ["finish", "undo-check", "release"],
			teacherLocked: true,
		});
		const undo = await undoCheck(batchId);
		await ok("undo", undoBody(undo));
		h.clock.now += SETTLE_MS;
		await ok("finish", { batchId });
	});

	test("before giving anything back: cancel leaves the merge in place", async () => {
		const batchId = await merged();
		await dieAfterLock(batchId);
		expect((await list()).merges[0]).toMatchObject({
			phase: "undo-interrupted",
			teacherLocked: true,
		});
		expect((await ok<Stepped>("cancel", { batchId })).state).toMatchObject({
			phase: "merged",
			teacherLocked: false,
		});
	});

	test("a difference names the check and keeps the lock until it is repaired", async () => {
		const batchId = await checked();
		await ok("apply", { batchId });
		await h.db
			.delete(schema.classTeacherAssignment)
			.where(eq(schema.classTeacherAssignment.classId, CLASS));
		h.clock.now += SETTLE_MS;
		expect(await refused("finish", { batchId })).toMatchObject({
			code: "VERIFICATION_FAILED",
			differences: [
				{
					check: "people:classesWithoutTeacher",
					rows: 1,
					direction: "changed",
				},
			],
			state: { phase: "to-verify", teacherLocked: true },
		});
	});

	test("the admin accepts what the center deleted itself, and only that", async () => {
		const batchId = await checked();
		await ok("apply", { batchId });
		await h.db.delete(schema.lesson);
		h.clock.now += SETTLE_MS;
		const { code, differences = [] } = await refused("finish", { batchId });
		expect(code).toBe("VERIFICATION_FAILED");
		expect(differences).toEqual([
			{
				check: "rows:lesson",
				rows: expect.any(Number),
				direction: "fewer",
				acceptable: true,
				seen: expect.any(String),
			},
		]);
		const acceptedChanges = differences.map(({ check, rows, seen = "" }) => ({
			check,
			rows,
			seen,
		}));
		expect(
			await refused("finish", {
				batchId,
				acceptedChanges: acceptedChanges.map((one) => ({ ...one, seen: "x" })),
			}),
		).toMatchObject({ code: "VERIFICATION_FAILED", differences });
		expect(
			(await ok<Stepped>("finish", { batchId, acceptedChanges })).state,
		).toMatchObject({ phase: "merged", teacherLocked: false });
	});

	test("names a few rows for the admin who has to ask, not for the log", async () => {
		const names = Array.from({ length: 7 }, (_, i) => `Học viên ví dụ ${i}`);
		await h.db
			.insert(schema.student)
			.values(
				names.map((name, i) => ({ id: `example-${i}`, orgId: SOURCE, name })),
			);
		await h.db.insert(schema.enrollment).values(
			names.map((_, i) => ({
				id: `example-${i}`,
				orgId: SOURCE,
				studentId: `example-${i}`,
				classId: CLASS,
			})),
		);
		const batchId = await checked();
		await ok("apply", { batchId });
		h.clock.now += SETTLE_MS;
		const remove = (count: number) =>
			h.client.execute(
				`UPDATE enrollment SET status = CASE WHEN CAST(substr(id, 9) AS INTEGER) < ${count} THEN 'removed' ELSE 'active' END WHERE id LIKE 'example-%'`,
			);
		const examples = async () => {
			const { differences = [] } = await refused("finish", { batchId });
			expect(differences.map(({ check }) => check)).toEqual([
				"students:active",
			]);
			return differences[0]?.examples;
		};
		await remove(2);
		expect(await examples()).toEqual([
			"Học viên ví dụ 0 (Lớp tối thứ Hai)",
			"Học viên ví dụ 1 (Lớp tối thứ Hai)",
		]);
		await remove(7);
		expect(await examples()).toHaveLength(5);
		expect(logs.join("\n")).not.toContain("ví dụ");
		const [batch] = await h.db.select().from(schema.orgMergeBatch);
		expect(JSON.stringify(batch)).not.toContain("ví dụ");
	});

	test("a late row that cannot follow is named to the admin, not to the log", async () => {
		const batchId = await merged();
		await ok("undo", undoBody(await undoCheck(batchId)));
		await h.db
			.insert(schema.syllabus)
			.values({ id: "late-syllabus", orgId: TARGET, name: "Của trung tâm" });
		await h.db
			.update(schema.classTable)
			.set({ syllabusId: "late-syllabus" })
			.where(eq(schema.classTable.id, CLASS));
		h.clock.now += SETTLE_MS;
		expect(await refused("finish", { batchId })).toMatchObject({
			code: "LATE_ROWS_REFUSED",
			lateRows: [{ table: "class.syllabus_id", rows: 1 }],
			state: { phase: "undo-to-verify", teacherLocked: true },
		});
		expect(logs.join("\n")).not.toContain("late-syllabus");
	});

	test("the slower of two admins who finish gets the state of the faster one", async () => {
		for (const stage of ["merge", "take-back"]) {
			const batchId =
				stage === "merge"
					? await checked()
					: ((await list()).merges[0]?.batchId ?? "");
			if (stage === "merge") await ok("apply", { batchId });
			else await ok("undo", undoBody(await undoCheck(batchId)));
			h.clock.now += SETTLE_MS;
			const { batch } = h.db;
			let raced = false;
			h.db.batch = async (statements) => {
				if (!raced) {
					raced = true;
					await ok("finish", { batchId });
				}
				return batch.call(h.db, statements) as never;
			};
			const { state } = await ok<Stepped>("finish", { batchId });
			h.db.batch = batch;
			expect(raced).toBe(true);
			expect(state).toMatchObject({
				phase: stage === "merge" ? "merged" : "undone",
				teacherLocked: false,
			});
		}
	});

	test("release unlocks with a reason, and resume leads back to the check", async () => {
		const batchId = await checked();
		await ok("apply", { batchId });
		await h.db
			.delete(schema.classTeacherAssignment)
			.where(eq(schema.classTeacherAssignment.classId, CLASS));
		h.clock.now += SETTLE_MS;
		await refused("finish", { batchId });
		const reason = "Chưa tìm ra người đã gỡ lớp";
		for (const wrong of [undefined, " ngắn quá ", "x".repeat(501)]) {
			const res = await post("release", { batchId, reason: wrong });
			expect(res.status, wrong).toBe(400);
		}
		const { state } = await ok<Stepped>("release", {
			batchId,
			reason: ` ${reason} `,
		});
		expect(state).toMatchObject({
			phase: "released",
			actions: ["resume"],
			teacherLocked: false,
			continueAt: null,
			release: {
				reason,
				lastFailure: {
					step: "finish",
					code: "VERIFICATION_FAILED",
					differences: [{ check: "people:classesWithoutTeacher", rows: 1 }],
				},
				rowsLeft: [],
			},
		});
		// Chi tiết hỏng chỉ làm mất chi tiết, không làm hỏng cả danh sách.
		const [stored] = await h.db.select().from(schema.orgMergeBatch);
		await h.db.update(schema.orgMergeBatch).set({ releaseJson: "{" });
		const list = await h.request(ADMIN, "/api/admin/org-merge");
		expect(list.status).toBe(200);
		expect(await list.json()).toMatchObject({
			merges: [
				{
					phase: "released",
					actions: ["resume"],
					release: { reason: null, lastFailure: null, rowsLeft: null },
				},
			],
		});
		await h.db
			.update(schema.orgMergeBatch)
			.set({ releaseJson: stored?.releaseJson });
		expect((await dryRun()).report.blockers).toContainEqual({
			code: "RELEASED_MERGE_UNVERIFIED",
			count: 1,
		});
		for (const step of ["finish", "cancel", "undo-check"]) {
			expect(await refused(step, { batchId }), step).toMatchObject({
				code: "WRONG_PHASE",
			});
		}
		expect((await ok<Stepped>("resume", { batchId })).state).toMatchObject({
			phase: "settling",
			teacherLocked: true,
			release: null,
		});
		expect(await refused("release", { batchId, reason })).toMatchObject({
			code: "TOO_EARLY",
		});
		const text = logs.join("\n");
		expect(text).toContain('"step":"release","outcome":"ok"');
		for (const secret of [reason, batchId]) {
			expect(text).not.toContain(secret);
		}
	});

	test("a take-back that starts during the final check keeps the lock", async () => {
		const batchId = await checked();
		await ok("apply", { batchId });
		h.clock.now += SETTLE_MS;
		const undo = undoBody(await undoCheck(batchId));
		// Yêu cầu hoàn tác chen vào ngay trước lô ghi "đã đối chiếu".
		const batch = h.db.batch.bind(h.db);
		let raced = false;
		vi.spyOn(h.db, "batch").mockImplementation(async (statements) => {
			const texts = statements.map((s) =>
				"toSQL" in s && typeof s.toSQL === "function" ? s.toSQL().sql : "",
			);
			if (!raced && texts.some((sql) => /set .*"verified_at" =/.test(sql))) {
				raced = true;
				await ok("undo", undo);
			}
			return batch(statements);
		});
		expect(await refused("finish", { batchId })).toMatchObject({
			code: "DATA_CHANGED",
			state: { phase: "undo-settling", teacherLocked: true },
		});
		expect(raced).toBe(true);
	});
});

test("nothing personal and no ID reaches the log, also when a step breaks", async () => {
	const batchId = await merged();
	await addNewStudent("someone-new");
	await ok("undo", undoBody(await undoCheck(batchId)));
	h.clock.now += SETTLE_MS;
	await ok("finish", { batchId });
	const next = await checked();
	await h.client.execute("ALTER TABLE class_teacher_assignment RENAME TO gone");
	const broken = await post("apply", { batchId: next });
	expect(broken.status).toBe(500);
	expect(await broken.json()).toMatchObject({ code: "OUTCOME_UNKNOWN" });
	expect((await list()).merges[0]).toMatchObject({
		phase: "interrupted",
		teacherLocked: true,
	});

	const text = logs.join("\n");
	expect(text).toContain('"step":"apply","outcome":"ok"');
	for (const secret of [
		batchId,
		next,
		SOURCE,
		TARGET,
		TEACHER,
		CLASS,
		SURVEYED,
		"someone-new",
		"Lớp tối",
		"@example.com",
	]) {
		expect(text, secret).not.toContain(secret);
	}
});
