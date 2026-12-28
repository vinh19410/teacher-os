import type { KernelSnapshot } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { isHistoryStudent } from "../students/listed-students";
import { readMergeBatch } from "./merge-batch";
import { finishStep, startUndo } from "./merge-control";
import { SETTLE_MS } from "./merge-run";
import {
	CLASS,
	PENDING,
	SURVEYED,
	seedLiveClass,
} from "./merge-scenario-fixtures";
import {
	compare,
	createMergeHarness,
	environment,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SOURCE,
	scopeOf,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	TEACHER,
	takeBack,
	undo,
} from "./merge-test-fixtures";
import { checkRollback } from "./rollback-run";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const OWNER = "center-owner";
const CENTER_CLASS = "class:b";
const NOTHING = { changed: [], added: {}, removed: {} };

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await seedEveryTable(h.db, TARGET, "b");
	await seedLiveClass(h);
	await makeOld(h);
});
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
const check = async (batchId: string) =>
	succeeded(await checkRollback(h.db, batchId, now()));

async function enroll(
	studentId: string,
	classId: string,
	status: "active" | "removed" = "active",
	orgId = TARGET,
	id = `new-${studentId}-${classId}`,
) {
	await h.db.insert(schema.enrollment).values({
		id,
		orgId,
		classId,
		studentId,
		status,
	});
}
const addStudent = (id: string, orgId = TARGET) =>
	h.db.insert(schema.student).values({
		id,
		orgId,
		name: `Tên ${id}`,
		email: `${id}@example.com`,
		phone: "0900000000",
	});
const bill = (id: string, studentId: string, enrollmentId = "") =>
	h.db.insert(schema.invoice).values({
		id,
		orgId: TARGET,
		studentId,
		enrollmentId,
		amount: 100,
	});

/** Dòng của một bảng, tra theo mã. */
async function rows(table: string) {
	const all = (await snapshot(h))[table] ?? [];
	return (id: string) => all.find((row) => row.id === id);
}
/** Hồ sơ mà dòng này đang trỏ tới, và dòng đó nằm ở đâu. */
async function personOf(table: string, id: string) {
	const row = (await rows(table))(id);
	const person = (await rows("student"))(String(row?.student_id));
	return {
		org: row?.org_id,
		id: String(person?.id),
		name: person?.name,
		contact: [person?.email, person?.phone],
		studentOrg: person?.org_id,
	};
}
async function kernelOf(who: string): Promise<KernelSnapshot> {
	const res = await h.request(who, "/api/kernel");
	expect(res.status).toBe(200);
	return (await res.json()) as KernelSnapshot;
}

describe("a removed enrollment is only history", () => {
	test("the teacher's student who once tried a class of the center goes home", async () => {
		const batchId = await merge(h);
		await enroll(SURVEYED, CENTER_CLASS, "removed");
		await bill("center-invoice", SURVEYED, `new-${SURVEYED}-${CENTER_CLASS}`);
		expect((await check(batchId)).report).toMatchObject({
			state: "clean",
			historyProfiles: 1,
		});
		await undo(h, batchId);

		expect((await rows("student"))(SURVEYED)?.org_id).toBe(SOURCE);
		const past = await personOf(
			"enrollment",
			`new-${SURVEYED}-${CENTER_CLASS}`,
		);
		expect(past).toMatchObject({
			org: TARGET,
			studentOrg: TARGET,
			name: `Học viên ${SURVEYED}`,
			contact: ["", ""],
		});
		expect(isHistoryStudent(past.id)).toBe(true);
		// Tiền của trung tâm ở lại trung tâm, dưới cùng hồ sơ đó.
		expect(await personOf("invoice", "center-invoice")).toMatchObject({
			org: TARGET,
			id: past.id,
		});

		const { students, historyStudents, enrollments } = await kernelOf(OWNER);
		expect(students.map(({ id }) => id)).not.toContain(past.id);
		expect(historyStudents).toEqual([
			{ id: past.id, name: `Học viên ${SURVEYED}` },
		]);
		expect(enrollments.some((e) => e.studentId === past.id)).toBe(true);
		const again = await h.request(
			OWNER,
			`/api/classes/${CENTER_CLASS}/enroll`,
			{
				body: { studentId: past.id },
			},
		);
		expect(again.status).toBe(404);
		expect((await kernelOf(TEACHER)).historyStudents).toBeUndefined();
	});

	test("the same history profile serves every later cycle", async () => {
		const histories = async () =>
			((await snapshot(h)).student ?? [])
				.map(({ id }) => String(id))
				.filter(isHistoryStudent);
		const cycle = async (trial: string) => {
			const batchId = await merge(h);
			await enroll(SURVEYED, CENTER_CLASS, "removed", TARGET, trial);
			await h.db.insert(schema.classAssignmentTarget).values({
				id: `target-${trial}`,
				orgId: TARGET,
				assignmentId: "class_assignment:b",
				studentId: SURVEYED,
			});
			expect((await check(batchId)).report).toMatchObject({
				state: "clean",
				historyProfiles: 1,
			});
			await undo(h, batchId);
		};
		await cycle("first-trial");
		const [first] = await histories();
		// Hồ sơ cũ đã có một dòng của cùng bài giao, nên dòng mới cần một hồ sơ thứ hai;
		// ghi danh thì dùng lại hồ sơ cũ.
		await cycle("second-trial");
		expect((await histories()).length).toBe(2);
		for (const [table, id] of [
			["enrollment", "first-trial"],
			["enrollment", "second-trial"],
			["class_assignment_target", "target-first-trial"],
		] as const) {
			expect((await personOf(table, id)).id).toBe(first);
		}
		const other = await personOf(
			"class_assignment_target",
			"target-second-trial",
		);
		expect(isHistoryStudent(other.id)).toBe(true);
		expect(other.id).not.toBe(first);
	});

	test("a second history profile is used again where its keys are free", async () => {
		const own = (await rows("class_assignment"))("class_assignment:b");
		await h.client.execute(
			`INSERT INTO class_assignment SELECT ${Object.keys(own ?? {})
				.map((column) => (column === "id" ? "'other-task'" : column))
				.join(", ")} FROM class_assignment WHERE id = 'class_assignment:b'`,
		);
		const holders: string[] = [];
		const cycle = async (...assignmentIds: string[]) => {
			const batchId = await merge(h);
			for (const assignmentId of assignmentIds) {
				holders.push(`target-${holders.length}`);
				await h.db.insert(schema.classAssignmentTarget).values({
					id: holders.at(-1) ?? "",
					orgId: TARGET,
					assignmentId,
					studentId: SURVEYED,
				});
			}
			await undo(h, batchId);
		};
		await cycle("class_assignment:b", "other-task");
		await cycle("class_assignment:b");
		await cycle("other-task");
		await cycle("other-task");
		const used: string[] = [];
		for (const id of holders) {
			used.push((await personOf("class_assignment_target", id)).id);
		}
		const [first, , second, , third] = used;
		// Một bài giao chỉ nhận mỗi hồ sơ một lần, nên lần thứ ba phải có hồ sơ mới.
		expect(used).toEqual([first, first, second, second, third]);
		expect(new Set(used).size).toBe(3);
	});

	test("history that returns together with a new row on the same key", async () => {
		const first = await merge(h);
		await h.client.execute(
			`UPDATE enrollment SET status = 'removed' WHERE id = 'enroll-${SURVEYED}'`,
		);
		await enroll(SURVEYED, CENTER_CLASS);
		await undo(h, first);
		// Bài giao cũ nay đứng tên hồ sơ lịch sử, và được chuyển sang lần nữa.
		const second = await merge(h);
		await h.db.insert(schema.classAssignmentTarget).values({
			id: "assigned-again",
			orgId: TARGET,
			assignmentId: "live-assignment",
			studentId: SURVEYED,
		});
		await undo(h, second);
		const [before, again] = [
			await personOf("class_assignment_target", `target-${SURVEYED}`),
			await personOf("class_assignment_target", "assigned-again"),
		];
		for (const { org, studentOrg, id } of [before, again]) {
			expect([org, studentOrg]).toEqual([SOURCE, SOURCE]);
			expect(isHistoryStudent(id)).toBe(true);
		}
		expect(before.id).not.toBe(again.id);
	});

	test("the center's student who only tried the teacher's class stays, with their invoices", async () => {
		const batchId = await merge(h);
		for (const id of ["student:b", "newcomer"]) {
			if (id === "newcomer") await addStudent(id);
			await enroll(id, CLASS, "removed");
			await bill(`invoice-${id}`, id);
		}
		expect((await check(batchId)).report).toMatchObject({
			state: "clean",
			leavingStudents: 0,
		});
		await undo(h, batchId);
		for (const id of ["student:b", "newcomer"]) {
			expect((await rows("student"))(id)?.org_id).toBe(TARGET);
			expect(await personOf("invoice", `invoice-${id}`)).toMatchObject({
				org: TARGET,
				id,
			});
			const past = await personOf("enrollment", `new-${id}-${CLASS}`);
			expect(past).toMatchObject({ org: SOURCE, studentOrg: SOURCE });
			expect(isHistoryStudent(past.id)).toBe(true);
		}
	});

	test("a student who moved on to a class of the center stays there", async () => {
		const batchId = await merge(h);
		await h.client.execute(
			`UPDATE enrollment SET status = 'removed' WHERE id = 'enroll-${SURVEYED}'`,
		);
		await enroll(SURVEYED, CENTER_CLASS);
		expect((await check(batchId)).report).toMatchObject({
			state: "clean",
			studentsStaying: 1,
		});
		await undo(h, batchId);
		expect((await rows("student"))(SURVEYED)).toMatchObject({
			org_id: TARGET,
			email: `user-${SURVEYED}@example.com`,
		});
		// Bài đã nộp và ghi danh cũ ở lại với lớp, dưới một hồ sơ.
		const past = await personOf("enrollment", `enroll-${SURVEYED}`);
		expect(past).toMatchObject({ org: SOURCE, studentOrg: SOURCE });
		expect(await personOf("quiz_attempt", "live-attempt")).toMatchObject({
			org: SOURCE,
			id: past.id,
		});
	});
});

describe("a new student of the teacher's class", () => {
	test("leaves with the class, and the admin sees who", async () => {
		const batchId = await merge(h);
		await addStudent("newcomer");
		await enroll("newcomer", CLASS);
		await bill("class-invoice", "newcomer", `new-newcomer-${CLASS}`);
		const { report, details } = await check(batchId);
		expect(report).toMatchObject({ state: "clean", leavingStudents: 1 });
		expect(details.leavingStudents).toEqual([
			{
				name: "Tên newcomer",
				classes: [{ name: "Lớp tối thứ Hai", returns: true }],
			},
		]);
		expect(details.openInvoices).toEqual([
			{ studentName: `Học viên ${PENDING}`, amountDue: 500_000 },
			{ studentName: "Tên newcomer", amountDue: 100 },
		]);
		expect(report.openInvoices).toBe(2);
		await undo(h, batchId);
		expect((await rows("student"))("newcomer")?.org_id).toBe(SOURCE);
		expect((await rows("invoice"))("class-invoice")?.org_id).toBe(SOURCE);
	});

	test("does not leave while the center still has an invoice of theirs", async () => {
		const batchId = await merge(h);
		await addStudent("newcomer");
		await enroll("newcomer", CLASS);
		await bill("center-invoice", "newcomer");
		expect((await check(batchId)).report).toMatchObject({
			state: "manual",
			leavingStudents: 0,
			reasons: [{ code: "STUDENT_IN_BOTH_PLACES", count: 1 }],
		});
	});

	test("nobody leaves whom the admin has not seen", async () => {
		const batchId = await merge(h);
		const { checkId } = await check(batchId);
		await addStudent("newcomer");
		await enroll("newcomer", CLASS);
		const before = await snapshot(h);
		expect(
			await startUndo(
				h.db,
				{ batchId, checkId: checkId ?? "", adminUserId: OWNER },
				now(),
			),
		).toEqual({ ok: false, reason: "changed" });
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
	});

	test("other work at the center does not stop the take-back", async () => {
		const batchId = await merge(h);
		const { checkId } = await check(batchId);
		await h.db.insert(schema.commentBank).values({
			id: "comment",
			orgId: TARGET,
			operationId: "comment",
			tag: "chung",
			text: "x",
		});
		await enroll("student:b", CLASS, "removed");
		succeeded(
			await startUndo(
				h.db,
				{ batchId, checkId: checkId ?? "", adminUserId: OWNER },
				now(),
			),
		);
	});
});

describe("a student who learns in both places", () => {
	test("stops the take-back, with names only in the answer", async () => {
		const batchId = await merge(h);
		await enroll(SURVEYED, CENTER_CLASS);
		const { report, details, checkId } = await check(batchId);
		expect(checkId).toBeNull();
		expect(report.reasons).toEqual([
			{ code: "STUDENT_IN_BOTH_PLACES", count: 1 },
		]);
		expect(details.studentsInBothPlaces).toEqual([
			{
				name: `Học viên ${SURVEYED}`,
				classes: expect.arrayContaining([
					{ name: "Lớp tối thứ Hai", returns: true },
					{ name: "name:b", returns: false },
				]),
			},
		]);
		const batch = await readMergeBatch(h.db, batchId);
		expect(JSON.stringify([report, batch])).not.toContain("Học viên");
	});

	test("who appears after the take-back gets a usable profile on each side", async () => {
		const batchId = await merge(h);
		await takeBack(h, batchId);
		// Yêu cầu bắt đầu từ trước đã ghi danh một học viên của trung tâm.
		await enroll("student:b", CLASS);
		h.clock.now += SETTLE_MS;
		expect(await finishStep(h.db, batchId, now())).toEqual({ ok: true });
		const here = await personOf("enrollment", `new-student:b-${CLASS}`);
		const original = (await rows("student"))("student:b");
		expect(here).toMatchObject({
			org: SOURCE,
			studentOrg: SOURCE,
			name: original?.name,
		});
		expect(isHistoryStudent(here.id)).toBe(false);
		expect(original?.org_id).toBe(TARGET);
		expect((await kernelOf(TEACHER)).students.map(({ id }) => id)).toContain(
			here.id,
		);
	});
});

describe("two profiles of the same person", () => {
	const pairs = [{ sourceStudentId: SURVEYED, targetStudentId: "kept" }];
	beforeEach(async () => {
		await addStudent("kept");
		await h.client.execute(
			`UPDATE student SET email = 'user-${SURVEYED}@example.com' WHERE id = 'kept'`,
		);
		await makeOld(h);
	});

	test("every cell is back after the take-back", async () => {
		const before = await snapshot(h);
		const batchId = await merge(h, scopeOf(pairs));
		expect((await personOf("quiz_attempt", "live-attempt")).id).toBe("kept");
		await undo(h, batchId);
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
	});

	test("what they did in the teacher's class since goes to the teacher's profile", async () => {
		const batchId = await merge(h, scopeOf(pairs));
		await bill("class-invoice", "kept", `enroll-${SURVEYED}`);
		await enroll("kept", CENTER_CLASS);
		expect((await check(batchId)).report.state).toBe("clean");
		await undo(h, batchId);
		expect(await personOf("invoice", "class-invoice")).toMatchObject({
			org: SOURCE,
			id: SURVEYED,
		});
		expect(
			await personOf("enrollment", `new-kept-${CENTER_CLASS}`),
		).toMatchObject({ org: TARGET, id: "kept" });
	});
});
