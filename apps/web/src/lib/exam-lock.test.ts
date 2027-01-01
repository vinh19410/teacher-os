import { describe, expect, test } from "vitest";
import { buildHistoryItemView } from "@/components/assignments/assignment-bank-helpers";
import { matchesAssignmentFilter } from "@/lib/class-assignment-work";
import {
	atRiskRows,
	classesWithoutOpenHomework,
	overdueUnsubmittedSummary,
	studentRiskDetails,
} from "@/lib/dashboard-from-kernel";
import type { ClassAssignment } from "@/lib/mock-data";
import {
	examLockText,
	examsWaitingForViewer,
	shareableSessionAssignments,
} from "./exam-lock";

const NOW = new Date("2026-12-10T03:00:00.000Z");

/** Đã qua hạn nhưng vẫn khóa: buổi thi bị hủy, chờ giáo viên mở. */
const held: ClassAssignment = {
	id: "held",
	classId: "cl-1",
	promptId: "p-1",
	title: "Đề giữa kỳ",
	due: "2026-12-01",
	dueAt: "2026-12-01T16:59:00.000Z",
	sessionDate: "2026-11-30",
	examLock: { opensAt: null },
	note: "",
	createdAt: "2026-11-20T08:00:00.000Z",
	targets: [{ studentId: "st-1", submittedAt: null }],
};
const opened: ClassAssignment = { ...held, id: "opened", examLock: null };

describe("a paper students cannot see yet", () => {
	test("is described by when it opens, or that it waits for the teacher", () => {
		expect(
			examLockText({ examLock: { opensAt: "2026-11-30T12:00:00.000Z" } }),
		).toBe("Tự mở lúc 19:00 30/11/2026");
		expect(examLockText(held)).toBe("Chờ bạn mở");
		expect(examLockText(opened)).toBeNull();
	});

	test("is left out of messages written for students", () => {
		expect(
			shareableSessionAssignments([held, opened], "cl-1", "2026-11-30"),
		).toEqual([{ title: "Đề giữa kỳ", due: "2026-12-01" }]);
		expect(shareableSessionAssignments([held], "cl-1", "2026-11-30")).toEqual(
			[],
		);
	});

	test("shows as not opened instead of overdue, and is found with its own filter", () => {
		const view = buildHistoryItemView(
			held,
			"Lớp A",
			"2026-12-10",
			NOW.getTime(),
		);
		expect(view).toMatchObject({ badgeKey: "locked", badgeLabel: "Chưa mở" });
		const ctx = { todayISO: "2026-12-10", nowMs: NOW.getTime() };
		expect(matchesAssignmentFilter(held, "all", ctx)).toBe(true);
		expect(matchesAssignmentFilter(held, "locked", ctx)).toBe(true);
		expect(matchesAssignmentFilter(opened, "locked", ctx)).toBe(false);
		expect(matchesAssignmentFilter(held, "missing", ctx)).toBe(false);
		expect(matchesAssignmentFilter(held, "open", ctx)).toBe(false);
		expect(matchesAssignmentFilter(opened, "missing", ctx)).toBe(true);
	});

	test("never counts against a student on the dashboard", () => {
		const students = [{ id: "st-1" }] as never;
		for (const [ca, count] of [
			[held, 0],
			[opened, 1],
		] as const) {
			expect(atRiskRows(students, [], NOW, [], [ca])).toHaveLength(count);
			expect(
				overdueUnsubmittedSummary(students, [], NOW, [], [ca]).targets,
			).toBe(count);
			expect(studentRiskDetails("st-1", [], NOW, [], [ca])).toHaveLength(count);
		}
	});

	test("is raised with the teacher only when it will not open by itself", () => {
		const scheduled = {
			...held,
			examLock: { opensAt: "2026-12-30T12:00:00.000Z" },
		};
		const count = (status: string, role = "teacher") =>
			examsWaitingForViewer({
				classAssignments: [held, scheduled, opened],
				classes: [{ id: "cl-1", name: "K12", status }] as never,
				viewer: { role },
			}).length;
		expect(count("active")).toBe(1);
		expect(count("active", "ta")).toBe(0);
		expect(count("paused")).toBe(0);
	});

	test("does not count as homework the class can do now", () => {
		const cls = {
			id: "cl-1",
			name: "Lớp A",
			status: "active",
			studentIds: ["st-1"],
		} as never;
		const lesson = {
			classId: "cl-1",
			date: "2026-12-20",
			status: "upcoming",
		} as never;
		const notDue = { due: "2026-12-30", dueAt: "2026-12-30T16:59:00.000Z" };
		expect(
			classesWithoutOpenHomework(
				[cls],
				[lesson],
				[{ ...held, ...notDue }],
				[],
				NOW,
			),
		).toHaveLength(1);
		expect(
			classesWithoutOpenHomework(
				[cls],
				[lesson],
				[{ ...opened, ...notDue }],
				[],
				NOW,
			),
		).toHaveLength(0);
	});
});
