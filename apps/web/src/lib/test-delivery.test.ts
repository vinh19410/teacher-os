import { describe, expect, test } from "vitest";
import { rollupStatus } from "@/components/assignments/assignment-status";
import { targetsAwaitingGrade } from "@/lib/class-assignment-work";
import type { ClassAssignment } from "@/lib/mock-data";
import {
	groupDeliveries,
	hasAnySubmission,
	missingStudentIds,
	promptsGivenAsTest,
	wholeDelivery,
} from "./test-delivery";

const AT = "2026-12-05T08:00:00.000Z";

function part(
	position: number,
	targets: ClassAssignment["targets"],
	over: Partial<ClassAssignment> = {},
): ClassAssignment {
	return {
		id: `k1-${position}`,
		classId: "cl-1",
		promptId: `p-${position}`,
		title: `Đề phần ${position + 1}`,
		due: "2026-12-10",
		dueAt: "2026-12-10T16:59:00.000Z",
		note: "",
		createdAt: "2026-12-01T08:00:00.000Z",
		testDelivery: { key: "k1", title: "Đề tổng hợp", position },
		targets,
		...over,
	};
}

const done = (studentId: string, submittedAt = AT) => ({
	studentId,
	submittedAt,
	attemptId: `at-${studentId}-${submittedAt}`,
});
const open = (studentId: string) => ({ studentId, submittedAt: null });
const single: ClassAssignment = {
	...part(0, [open("st-1")]),
	id: "single",
	testDelivery: undefined,
};

describe("a test given to a class", () => {
	test("takes one place, named after the test, with its parts in order", () => {
		const second = part(1, [open("st-1")]);
		const first = part(0, [open("st-1")]);
		const grouped = groupDeliveries([second, single, first]);
		expect(grouped).toHaveLength(2);
		expect(grouped[0]).toMatchObject({
			id: "k1-0",
			title: "Đề tổng hợp",
			test: { key: "k1", parts: [first, second] },
		});
		expect(grouped[1]).toBe(single);
		expect(groupDeliveries(grouped)).toEqual(grouped);
	});

	test("counts a student as done only after every part, at the last hand-in", () => {
		const later = "2026-12-06T08:00:00.000Z";
		const [entry] = groupDeliveries([
			part(0, [done("st-1"), done("st-2")]),
			part(1, [done("st-1", later), open("st-2")]),
		]);
		expect(entry?.targets.map((t) => [t.studentId, t.submittedAt])).toEqual([
			["st-1", later],
			["st-2", null],
		]);
		const today = Date.parse("2026-12-07T00:00:00.000Z");
		expect(rollupStatus(entry as ClassAssignment, "2026-12-07", today)).toEqual(
			expect.objectContaining({ label: "Đang mở" }),
		);
	});

	test("still waits to be opened while any part is held", () => {
		const held = { examLock: { opensAt: null } };
		const [partly] = groupDeliveries([part(0, []), part(1, [], held)]);
		expect(partly?.examLock).toEqual({ opensAt: null });
		const [opened] = groupDeliveries([part(0, []), part(1, [])]);
		expect(opened?.examLock).toBeNull();
	});

	test("cannot be taken back once any part has been handed in", () => {
		const untouched = [part(0, [open("st-1")]), part(1, [open("st-1")])];
		const started = [part(0, [open("st-1")]), part(1, [done("st-1")])];
		expect(groupDeliveries(untouched).map(hasAnySubmission)).toEqual([false]);
		expect(groupDeliveries(started).map(hasAnySubmission)).toEqual([true]);
		expect(hasAnySubmission(single)).toBe(false);
	});

	test("adds up the writing still to grade across its parts", () => {
		const [entry] = groupDeliveries([
			part(0, [done("st-1")], { hasGradableTask: false }),
			part(1, [done("st-1"), done("st-2")], { hasGradableTask: true }),
			part(2, [done("st-1")], { hasGradableTask: true }),
		]);
		expect(targetsAwaitingGrade(entry as ClassAssignment)).toHaveLength(3);
	});

	test("reports students who lack any of its parts", () => {
		const [entry] = groupDeliveries([
			part(0, [open("st-1"), open("st-2")]),
			part(1, [open("st-1")]),
		]);
		expect(
			missingStudentIds(entry as ClassAssignment, ["st-1", "st-2", "st-3"]),
		).toEqual(["st-2", "st-3"]);
		expect(missingStudentIds(single, ["st-1", "st-2"])).toEqual(["st-2"]);
	});

	test("is found again from any one of its parts", () => {
		const rows = [part(0, [open("st-1")]), part(1, [open("st-1")]), single];
		expect(
			wholeDelivery(rows, rows[1] as ClassAssignment).test?.parts,
		).toHaveLength(2);
		expect(wholeDelivery(rows, single)).toBe(single);
		// Vừa bị thu hồi: hộp thoại đang đóng vẫn còn bài để hiện.
		const gone = part(0, [open("st-1")]);
		expect(wholeDelivery([], gone)).toBe(gone);
	});

	test("is recognised as the same test only when its prompts match exactly", () => {
		const rows = [part(0, [open("st-1")]), part(1, [open("st-1")]), single];
		expect(promptsGivenAsTest(rows, ["p-1", "p-0"])?.id).toBe("k1-0");
		expect(promptsGivenAsTest(rows, ["p-0"])).toBeUndefined();
		expect(promptsGivenAsTest(rows, ["p-0", "p-1", "p-2"])).toBeUndefined();
	});
});
