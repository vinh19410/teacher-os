import type { StudentAssignment } from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import { deriveAssignmentStatus } from "./assignment-status";
import {
	collapseTestDeliveries,
	nextPendingPart,
	testDeliveryKeyFromReturnTo,
	testDeliveryPath,
	testProgressLabel,
} from "./test-delivery";

const TODAY = "2026-12-10";
const NOW_MS = Date.parse("2026-12-10T03:00:00Z");

function assignment(
	id: string,
	overrides: Partial<StudentAssignment> = {},
): StudentAssignment {
	return {
		id,
		title: `Đề ${id}`,
		source: "class_assignment",
		classId: "cls-1",
		className: "Lớp A",
		due: "2026-12-20",
		submittedAt: null,
		scores: null,
		...overrides,
	};
}

function part(
	id: string,
	position: number,
	overrides: Partial<StudentAssignment> = {},
): StudentAssignment {
	return assignment(id, {
		testDelivery: { key: "key-1", title: "Đề giữa khóa", position },
		...overrides,
	});
}

const statusOf = (entry: StudentAssignment) =>
	deriveAssignmentStatus(entry, TODAY, NOW_MS);

describe("collapseTestDeliveries", () => {
	it("keeps a list without tests unchanged", () => {
		const list = [assignment("a"), assignment("b")];
		expect(collapseTestDeliveries(list)).toEqual(list);
	});

	it("shows one entry per delivery where its first part was", () => {
		const entries = collapseTestDeliveries([
			assignment("a"),
			part("p2", 1, { skill: "writing" }),
			assignment("b"),
			part("p1", 0, { skill: "reading", submittedAt: "2026-12-09T01:00:00Z" }),
		]);
		expect(entries.map((e) => e.title)).toEqual([
			"Đề a",
			"Đề giữa khóa",
			"Đề b",
		]);
		expect(entries[1]?.test).toEqual({ key: "key-1", done: 1, total: 2 });
		expect(entries[1]?.skill ?? null).toBeNull();
	});

	it("keeps two deliveries of the same test apart", () => {
		const other = { key: "key-2", title: "Đề giữa khóa", position: 0 };
		const entries = collapseTestDeliveries([
			part("p1", 0),
			assignment("q1", { testDelivery: other }),
		]);
		expect(entries.map((e) => e.test?.key)).toEqual(["key-1", "key-2"]);
	});

	it("stays overdue or due soon while a part is not handed in", () => {
		const submitted = { submittedAt: "2026-12-01T01:00:00Z" };
		const [overdue] = collapseTestDeliveries([
			part("p1", 0, { due: "2026-12-05", ...submitted }),
			part("p2", 1, { due: "2026-12-05" }),
		]);
		const [dueSoon] = collapseTestDeliveries([
			part("p1", 0, { due: "2026-12-12", ...submitted }),
			part("p2", 1, { due: "2026-12-12" }),
		]);
		expect(statusOf(overdue as StudentAssignment).status).toBe("overdue");
		expect(statusOf(dueSoon as StudentAssignment).status).toBe("due-soon");
	});

	it("waits for the teacher until every part that needs grading is graded", () => {
		const reading = part("p1", 0, {
			skill: "reading",
			submittedAt: "2026-12-08T01:00:00Z",
		});
		const writing = part("p2", 1, {
			skill: "writing",
			submittedAt: "2026-12-09T01:00:00Z",
		});
		const [waiting] = collapseTestDeliveries([reading, writing]);
		expect(statusOf(waiting as StudentAssignment).statusLabel).toBe(
			"Đã nộp — Đang chờ giáo viên chấm",
		);

		const [graded] = collapseTestDeliveries([
			reading,
			{
				...writing,
				gradedAt: "2026-12-09T05:00:00Z",
				scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			},
		]);
		// Điểm nằm ở từng phần: dòng của cả bộ không mang điểm của một phần.
		expect(statusOf(graded as StudentAssignment)).toMatchObject({
			status: "graded",
			statusLabel: "Đã chấm",
			bandScore: null,
		});
	});

	it("is only handed in when all parts score themselves", () => {
		const [entry] = collapseTestDeliveries([
			part("p1", 0, {
				skill: "reading",
				submittedAt: "2026-12-08T01:00:00Z",
			}),
			part("p2", 1, {
				skill: "listening",
				submittedAt: "2026-12-09T01:00:00Z",
			}),
		]);
		expect(statusOf(entry as StudentAssignment).statusLabel).toBe("Đã nộp");
	});

	it("is late when the last part came in late", () => {
		const dueAt = "2026-12-08T10:00:00.000Z";
		const [entry] = collapseTestDeliveries([
			part("p1", 0, { dueAt, submittedAt: "2026-12-08T09:00:00.000Z" }),
			part("p2", 1, { dueAt, submittedAt: "2026-12-08T11:00:00.000Z" }),
		]);
		expect(statusOf(entry as StudentAssignment).isLate).toBe(true);
	});

	it("gives the same result when applied twice", () => {
		const once = collapseTestDeliveries([part("p1", 0), part("p2", 1)]);
		expect(collapseTestDeliveries(once)).toEqual(once);
	});
});

describe("nextPendingPart", () => {
	it("picks the first part not handed in, in test order", () => {
		const done = { submittedAt: "2026-12-08T01:00:00Z" };
		expect(
			nextPendingPart([part("p3", 2), part("p1", 0, done), part("p2", 1)])?.id,
		).toBe("p2");
		expect(nextPendingPart([part("p1", 0, done)])).toBeNull();
	});
});

describe("a test with parts held back by the tuition lock", () => {
	it("counts the hidden parts and says they are locked", () => {
		const [entry] = collapseTestDeliveries([
			{
				id: "ca-1",
				title: "Đề 1",
				source: "class_assignment",
				classId: "cls-1",
				className: "Lớp A",
				due: "2026-12-20",
				submittedAt: "2026-12-09T01:00:00Z",
				scores: null,
				testDelivery: {
					key: "key-1",
					title: "Đề giữa khóa",
					position: 0,
					lockedParts: 3,
				},
			},
		]);
		if (!entry?.test) throw new Error("expected one test entry");
		expect(testProgressLabel(entry.test)).toBe(
			"Bộ đề · 1/4 phần · 3 phần đang khóa",
		);
	});
});

describe("test page address", () => {
	it("reads the delivery back from the address it built", () => {
		const key = "0f0a6c1e-8f5b-4b43-9d8a-6a7a2b6f1c11";
		expect(testDeliveryPath(key)).toBe(`/learn/tests/${key}`);
		expect(testDeliveryKeyFromReturnTo(testDeliveryPath(key))).toBe(key);
		expect(testDeliveryKeyFromReturnTo(`/student/learn/tests/${key}`)).toBe(
			key,
		);
	});

	it("ignores every other address", () => {
		for (const raw of [
			undefined,
			"/classes/cls-1",
			"/learn/tests/",
			"/learn/tests/a/b",
			"https://evil.test/learn/tests/a",
			"//evil.test/learn/tests/a",
		]) {
			expect(testDeliveryKeyFromReturnTo(raw)).toBeNull();
		}
	});
});
