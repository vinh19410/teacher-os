/**
 * Client demo store. No authz. Not a payment control.
 * Delete or rewrite these tests when the mock is replaced by an API.
 */
import { describe, expect, test } from "vitest";
import { seedData } from "../../test/fixtures/mock-data";
import { reducer } from "./data-store-reducer";
import { averageBand } from "./mock-data";

function cloneSeed() {
	return structuredClone(seedData);
}

function unpaidDebt(state: typeof seedData, sid: string): number {
	return state.invoices
		.filter(
			(i) => i.sid === sid && (i.status === "overdue" || i.status === "unpaid"),
		)
		.reduce((sum, i) => sum + i.amount, 0);
}

function lessonCount(syllabus: (typeof seedData.syllabi)[number]): number {
	return syllabus.modules.reduce((sum, m) => sum + m.lessons.length, 0);
}

describe("reducer", () => {
	test("exports a function", () => {
		expect(typeof reducer).toBe("function");
	});

	test("check-in l3 (upcoming) flips the lesson and writes no counters anywhere (Wave 4 derive-only)", () => {
		const before = cloneSeed();
		const next = reducer(before, { type: "check-in", lessonId: "l3" });
		const nextL3 = next.lessons.find((l) => l.id === "l3");
		expect(nextL3?.status).toBe("completed");
		// Invariant 6/7: the fixture reducer writes the lesson row only —
		// pkg.done/remaining and class counters always derive downstream.
		expect(next.students).toEqual(before.students);
		expect(next.classes).toEqual(before.classes);
		expect(next.invoices).toEqual(before.invoices);
	});

	test("check-in l1 (completed) returns the same state reference", () => {
		const before = cloneSeed();
		const next = reducer(before, { type: "check-in", lessonId: "l1" });
		expect(next).toBe(before);
	});

	test("check-in unknown id returns the same state reference", () => {
		const before = cloneSeed();
		const next = reducer(before, { type: "check-in", lessonId: "l-missing" });
		expect(next).toBe(before);
	});

	test("check-in l9 (cancelled) returns the same state reference — matrix mirrors the server", () => {
		// The app path rejects cancelled→completed server-side with 409
		// (kernel.test.ts); the fixture reducer enforces the same matrix.
		const before = cloneSeed();
		const next = reducer(before, { type: "check-in", lessonId: "l9" });
		expect(next).toBe(before);
	});

	test("mark-invoice-paid INV-084 sets paid and drops s4 unpaid debt", () => {
		const before = cloneSeed();
		expect(unpaidDebt(before, "s4")).toBe(1_000_000);
		const next = reducer(before, {
			type: "mark-invoice-paid",
			invoiceId: "INV-084",
			method: "CK",
		});
		const inv = next.invoices.find((i) => i.id === "INV-084");
		expect(inv?.status).toBe("paid");
		expect(inv?.method).toBe("CK");
		expect(unpaidDebt(next, "s4")).toBe(0);
		expect(next.students.find((s) => s.id === "s4")?.tags).toContain(
			"nợ học phí",
		);
		const other = next.invoices.find((i) => i.id === "INV-086");
		const prevOther = before.invoices.find((i) => i.id === "INV-086");
		expect(other).toEqual(prevOther);
	});

	test("mark-invoice-paid unknown id deep-equals contents but is a new object", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "mark-invoice-paid",
			invoiceId: "INV-missing",
			method: "CK",
		});
		expect(next).not.toBe(before);
		expect(next.invoices).toEqual(before.invoices);
	});

	test("mark-invoice-paid on already-paid overwrites method (current behavior)", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "mark-invoice-paid",
			invoiceId: "INV-081",
			method: "MoMo",
		});
		expect(next.invoices.find((i) => i.id === "INV-081")?.method).toBe("MoMo");
	});

	test("grade-assignment a1 stores raw scores and graded status", () => {
		const scores = { task: 6, coherence: 6.5, lexical: 6, grammar: 6.5 };
		const next = reducer(cloneSeed(), {
			type: "grade-assignment",
			assignmentId: "a1",
			scores,
		});
		const a1 = next.assignments.find((a) => a.id === "a1");
		expect(a1?.status).toBe("graded");
		expect(a1?.scores).toEqual(scores);
		expect(averageBand(scores)).toBe(6.3);
	});

	test("add-syllabus keeps payload totalLessons and empty modules", () => {
		const payload = {
			id: "sy-test01",
			name: "Temp",
			level: "5.0",
			type: "ielts" as const,
			skills: ["Writing"],
			description: "x",
			totalLessons: 10,
		};
		const next = reducer(cloneSeed(), { type: "add-syllabus", payload });
		const created = next.syllabi.find((s) => s.id === "sy-test01");
		expect(created?.id).toBe(payload.id);
		expect(created?.modules).toEqual([]);
		expect(created?.totalLessons).toBe(10);
	});

	test("add-module on seed sy1 keeps totalLessons at 12", () => {
		const before = cloneSeed();
		const sy1 = before.syllabi.find((s) => s.id === "sy1");
		expect(sy1?.totalLessons).toBe(12);
		const next = reducer(before, {
			type: "add-module",
			target: { kind: "template", syllabusId: "sy1" },
			payload: { title: "Extra", description: "x" },
		});
		expect(next.syllabi.find((s) => s.id === "sy1")?.totalLessons).toBe(12);
	});

	test("add-module after create recomputes totalLessons to 0", () => {
		const created = reducer(cloneSeed(), {
			type: "add-syllabus",
			payload: {
				id: "sy-new",
				name: "N",
				level: "5.0",
				type: "ielts" as const,
				skills: ["Writing"],
				description: "x",
				totalLessons: 10,
			},
		});
		const next = reducer(created, {
			type: "add-module",
			target: { kind: "template", syllabusId: "sy-new" },
			payload: { title: "M", description: "x" },
		});
		expect(next.syllabi.find((s) => s.id === "sy-new")?.totalLessons).toBe(0);
	});

	test("add-lesson recomputes totalLessons as lesson count", () => {
		const before = cloneSeed();
		const sy1 = before.syllabi.find((s) => s.id === "sy1");
		const expected = (sy1 ? lessonCount(sy1) : 0) + 1;
		const next = reducer(before, {
			type: "add-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			payload: {
				title: "New lesson",
				objectives: "o",
				materials: "m",
				status: "upcoming",
			},
		});
		const after = next.syllabi.find((s) => s.id === "sy1");
		expect(after?.totalLessons).toBe(expected);
		expect(after ? lessonCount(after) : 0).toBe(expected);
	});

	test("edit-lesson keeps totalLessons equal to lesson count", () => {
		const before = cloneSeed();
		const total = before.syllabi.find((s) => s.id === "sy1")?.totalLessons;
		const next = reducer(before, {
			type: "edit-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			lessonId: "sy1-l1",
			payload: {
				title: "Renamed lesson",
				objectives: "o",
				materials: "m",
				status: "done",
			},
		});
		const after = next.syllabi.find((s) => s.id === "sy1");
		const renamed = after?.modules
			.flatMap((m) => m.lessons)
			.find((l) => l.id === "sy1-l1");
		expect(renamed?.title).toBe("Renamed lesson");
		expect(after?.totalLessons).toBe(total);
		expect(after ? lessonCount(after) : 0).toBe(total);
	});

	test("add-lesson without status defaults to upcoming (mirror server, issue #152)", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "add-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			payload: {
				title: "Lesson không status",
				objectives: "o",
				materials: "m",
			},
		});
		const added = next.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.at(-1);
		expect(added?.title).toBe("Lesson không status");
		expect(added?.status).toBe("upcoming");
	});

	test("edit-lesson without status preserves the old status (mirror server, issue #152)", () => {
		const before = cloneSeed();
		expect(
			before.syllabi
				.find((s) => s.id === "sy1")
				?.modules.find((m) => m.id === "sy1-m1")?.lessons[0]?.status,
		).toBe("done");
		const next = reducer(before, {
			type: "edit-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			lessonId: "sy1-l1",
			payload: {
				title: "Sửa tiêu đề không status",
				objectives: "o",
				materials: "m",
			},
		});
		const edited = next.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.find((l) => l.id === "sy1-l1");
		expect(edited?.title).toBe("Sửa tiêu đề không status");
		expect(edited?.status).toBe("done");
	});

	test("add-lesson with kind persists it (mirror server, issue #154)", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "add-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			payload: {
				title: "Thi giữa kỳ",
				objectives: "o",
				materials: "m",
				kind: "midterm",
			},
		});
		const added = next.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.at(-1);
		expect(added?.kind).toBe("midterm");
	});

	test("add-lesson without kind defaults to lesson (mirror server, issue #154)", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "add-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			payload: { title: "Lesson không kind", objectives: "o", materials: "m" },
		});
		const added = next.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.at(-1);
		expect(added?.kind).toBe("lesson");
	});

	test("edit-lesson with kind updates it (mirror server, issue #154)", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "edit-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			lessonId: "sy1-l1",
			payload: {
				title: "Đổi thành thi cuối kỳ",
				objectives: "o",
				materials: "m",
				kind: "final",
			},
		});
		const edited = next.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.find((l) => l.id === "sy1-l1");
		expect(edited?.kind).toBe("final");
	});

	test("edit-lesson without kind preserves the old kind (mirror server, issue #154)", () => {
		const before = cloneSeed();
		// Seed lesson đầu là lesson thường — dùng add để có buổi thi trước.
		const withExam = reducer(before, {
			type: "add-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			payload: {
				title: "Thi cuối kỳ",
				objectives: "o",
				materials: "m",
				kind: "final",
			},
		});
		const examId = withExam.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.at(-1)?.id;
		const next = reducer(withExam, {
			type: "edit-lesson",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			lessonId: examId ?? "",
			payload: { title: "Đổi tên chỉ", objectives: "o", materials: "m" },
		});
		const edited = next.syllabi
			.find((s) => s.id === "sy1")
			?.modules.find((m) => m.id === "sy1-m1")
			?.lessons.find((l) => l.id === examId);
		expect(edited?.title).toBe("Đổi tên chỉ");
		expect(edited?.kind).toBe("final");
	});

	test("edit-module does not change totalLessons", () => {
		const before = cloneSeed();
		const total = before.syllabi.find((s) => s.id === "sy1")?.totalLessons;
		const next = reducer(before, {
			type: "edit-module",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
			payload: { title: "Renamed", description: "d" },
		});
		expect(next.syllabi.find((s) => s.id === "sy1")?.totalLessons).toBe(total);
	});

	test("delete-module drops the module and recomputes totalLessons", () => {
		const before = cloneSeed();
		const sy1 = before.syllabi.find((s) => s.id === "sy1");
		const moduleLessons = sy1?.modules.find((m) => m.id === "sy1-m1")?.lessons
			.length;
		expect(moduleLessons).toBeGreaterThan(0);
		const next = reducer(before, {
			type: "delete-module",
			target: { kind: "template", syllabusId: "sy1" },
			moduleId: "sy1-m1",
		});
		const after = next.syllabi.find((s) => s.id === "sy1");
		expect(after?.modules.some((m) => m.id === "sy1-m1")).toBe(false);
		expect(after ? lessonCount(after) : -1).toBe(after?.totalLessons);
	});

	test("reorder-modules permutes sibling order", () => {
		const created = reducer(cloneSeed(), {
			type: "add-module",
			target: { kind: "template", syllabusId: "sy1" },
			payload: { title: "Extra", description: "x" },
		});
		const ids =
			created.syllabi.find((s) => s.id === "sy1")?.modules.map((m) => m.id) ??
			[];
		expect(ids.length).toBeGreaterThan(1);
		const reversed = [...ids].reverse();
		const next = reducer(created, {
			type: "reorder-modules",
			target: { kind: "template", syllabusId: "sy1" },
			moduleIds: reversed,
		});
		expect(
			next.syllabi.find((s) => s.id === "sy1")?.modules.map((m) => m.id),
		).toEqual(reversed);
	});

	test("cancel-lesson does not change package counts", () => {
		const before = cloneSeed();
		const next = reducer(before, { type: "cancel-lesson", lessonId: "l3" });
		expect(next.lessons.find((l) => l.id === "l3")?.status).toBe("cancelled");
		expect(next.students.map((s) => s.pkg)).toEqual(
			before.students.map((s) => s.pkg),
		);
	});

	test("add-class appends with sessionsDone 0, c- id, and JSON-string schedule", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "add-class",
			payload: {
				name: "New class",
				type: "ielts",
				level: "6.0",
				skills: ["Writing", "Speaking"],
				mode: "Online",
				templateId: "sy1",
				schedule: { days: [1, 3], start: "19:00", end: "20:30" },
				sessionsTotal: 10,
				startDate: "01/09",
			},
		});
		const added = next.classes[next.classes.length - 1];
		expect(next.classes.length).toBe(before.classes.length + 1);
		expect(added.sessionsDone).toBe(0);
		expect(added.id).toMatch(/^c-/);
		expect(added.type).toBe("ielts");
		expect(added.syllabusId).toBe("sy1");
		expect(added.skills).toEqual(["Writing", "Speaking"]);
		expect(typeof added.schedule).toBe("string");
		expect(JSON.parse(added.schedule)).toEqual({
			days: [1, 3],
			start: "19:00",
			end: "20:30",
		});
	});

	test("add-class communication row stores empty skills and empty level", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "add-class",
			payload: {
				name: "Giao tiếp mới",
				type: "communication",
				level: "Band 6.5",
				skills: [],
				mode: "Online",
				templateId: "",
				schedule: { days: [2], start: "09:00", end: "10:30" },
				sessionsTotal: 10,
				startDate: "",
			},
		});
		const added = next.classes[next.classes.length - 1];
		expect(added.type).toBe("communication");
		expect(added.level).toBe("");
		expect(added.syllabusId).toBe("");
		expect(added.skills).toEqual([]);
	});

	test("add-syllabus normalizes level to empty for communication and keeps trimmed level for ielts", () => {
		const next = reducer(cloneSeed(), {
			type: "add-syllabus",
			payload: {
				id: "sy-comm",
				name: "Giao tiếp cơ bản",
				level: "Band 7.0",
				type: "communication",
				skills: [],
				description: "",
				totalLessons: 8,
			},
		});
		const created = next.syllabi.find((s) => s.id === "sy-comm");
		expect(created?.level).toBe("");

		const ieltsNext = reducer(next, {
			type: "add-syllabus",
			payload: {
				id: "sy-ielts",
				name: "IELTS",
				level: "  Band 6.5  ",
				type: "ielts",
				skills: ["Writing"],
				description: "",
				totalLessons: 8,
			},
		});
		expect(ieltsNext.syllabi.find((s) => s.id === "sy-ielts")?.level).toBe(
			"Band 6.5",
		);
	});

	test("update-class-notes changes only that class", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "update-class-notes",
			classId: "c1",
			notes: "updated",
		});
		expect(next.classes.find((c) => c.id === "c1")?.notes).toBe("updated");
		expect(next.classes.find((c) => c.id === "c2")?.notes).toBe(
			before.classes.find((c) => c.id === "c2")?.notes,
		);
	});

	test("update-class updates general info and serializes schedule, keeping omitted fields intact (#693)", () => {
		const before = cloneSeed();
		const originalC1 = before.classes.find((c) => c.id === "c1");
		expect(originalC1).toBeDefined();
		const next = reducer(before, {
			type: "update-class",
			classId: "c1",
			payload: {
				name: "IELTS Writing 7.5",
				type: "ielts",
				level: "Band 7.5+",
				skills: ["Writing", "Reading"],
				mode: "Offline",
				tuitionFee: 4_500_000,
				schedule: { days: [4, 1, 1], start: "18:30", end: "20:00" },
				startDate: "2026-12-01",
				sessionsTotal: 16,
			},
		});
		const updated = next.classes.find((c) => c.id === "c1");
		expect(updated).toMatchObject({
			name: "IELTS Writing 7.5",
			type: "ielts",
			level: "Band 7.5+",
			skills: ["Writing", "Reading"],
			mode: "Offline",
			tuitionFee: 4_500_000,
			startDate: "2026-12-01",
			sessionsTotal: 16,
		});
		expect(JSON.parse(updated?.schedule ?? "")).toEqual({
			days: [1, 4],
			start: "18:30",
			end: "20:00",
		});

		const partial = reducer(next, {
			type: "update-class",
			classId: "c1",
			payload: {
				name: "Giao tiếp B1",
				type: "communication",
				level: "Band 6.0",
				skills: ["Writing"],
				mode: "Online",
			},
		});
		const afterPartial = partial.classes.find((c) => c.id === "c1");
		expect(afterPartial?.level).toBe("");
		expect(afterPartial?.skills).toEqual([]);
		expect(afterPartial?.tuitionFee).toBe(4_500_000);
		expect(afterPartial?.schedule).toBe(updated?.schedule);
		expect(afterPartial?.startDate).toBe("2026-12-01");
		expect(afterPartial?.sessionsTotal).toBe(16);
	});
});

describe("enroll-student (issue #122 / #251 / #253)", () => {
	test("enroll-student adds an existing student to the class as invited without pkg fabrication", () => {
		const before = cloneSeed();
		const beforeStudent = before.students.find((s) => s.id === "s4");
		expect(beforeStudent).toBeDefined();
		const next = reducer(before, {
			type: "enroll-student",
			classId: "c2",
			studentId: "s4",
		});
		expect(next.classes.find((c) => c.id === "c2")?.invitedStudentIds).toEqual([
			"s4",
		]);
		expect(next.classes.find((c) => c.id === "c2")?.studentIds).toEqual([]);
		const enrolled = next.students.find((s) => s.id === "s4");
		expect(enrolled?.pkg).toEqual(beforeStudent?.pkg);
		// The student is not duplicated.
		expect(next.students.length).toBe(before.students.length);
	});

	test("enroll-student with unknown classId leaves state unchanged", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "enroll-student",
			classId: "c-missing",
			studentId: "s1",
		});
		expect(next).toEqual(before);
	});

	test("enroll-student with unknown studentId leaves state unchanged", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "enroll-student",
			classId: "c2",
			studentId: "s-missing",
		});
		expect(next).toEqual(before);
	});

	test("enroll-student is a no-op when the student is already in the class", () => {
		const before = cloneSeed();
		const next = reducer(before, {
			type: "enroll-student",
			classId: "c1",
			studentId: "s1",
		});
		expect(next).toEqual(before);
	});
});

describe("update-class-status (#694)", () => {
	test("updates target class status between active and paused without mutating others", () => {
		const before = cloneSeed();
		const paused = reducer(before, {
			type: "update-class-status",
			classId: "c1",
			status: "paused",
		});
		expect(paused.classes.find((c) => c.id === "c1")?.status).toBe("paused");
		expect(paused.classes.find((c) => c.id === "c2")?.status).toBe("active");

		const resumed = reducer(paused, {
			type: "update-class-status",
			classId: "c1",
			status: "active",
		});
		expect(resumed.classes.find((c) => c.id === "c1")?.status).toBe("active");
	});
});
