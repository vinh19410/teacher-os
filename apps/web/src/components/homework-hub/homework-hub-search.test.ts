import type { GradingQueueItemV2 } from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import {
	buildHubClassOptions,
	countAwaitingGrade,
	resolveAssignmentsHubView,
	validateAssignmentsHubSearch,
} from "./homework-hub-search";

describe("validateAssignmentsHubSearch", () => {
	it("keeps the bank filters and the hub params, and drops unknown values", () => {
		expect(
			validateAssignmentsHubSearch({
				q: "city",
				view: "assigned",
				classId: 12,
				work: "to-grade",
			}),
		).toEqual({
			q: "city",
			view: "assigned",
			classId: "12",
			work: "to-grade",
		});
		expect(
			validateAssignmentsHubSearch({ view: "x", classId: " ", work: "all" }),
		).toEqual({});
	});
});

describe("resolveAssignmentsHubView", () => {
	it("lets an explicit view win over the bank filters", () => {
		expect(resolveAssignmentsHubView({ view: "assigned", q: "a" })).toBe(
			"assigned",
		);
		expect(resolveAssignmentsHubView({ sort: "az" })).toBe("bank");
		expect(resolveAssignmentsHubView({ work: "open" })).toBe("assigned");
		expect(resolveAssignmentsHubView({ classId: "cl-a" })).toBeNull();
	});
});

describe("countAwaitingGrade", () => {
	it("counts ungraded essays only, without the sample submission", () => {
		const item = (attemptId: string, over = {}) =>
			({
				attemptId,
				skill: "writing",
				grade: null,
				classId: "a",
				...over,
			}) as GradingQueueItemV2;
		const items = [
			item("1"),
			item("2", { classId: "b" }),
			item("3", { skill: "reading" }),
			item("4", { grade: { band: 6 } }),
			item("demo-attempt:t:writing"),
		];
		expect(countAwaitingGrade(items)).toBe(2);
		expect(countAwaitingGrade(items, "a")).toBe(1);
	});
});

describe("buildHubClassOptions", () => {
	const classes = [
		{ id: "a", name: "IELTS" },
		{ id: "b", name: "IELTS" },
		{ id: "c", name: "Tất cả" },
		{ id: "d", name: "Chưa có bài" },
	];

	it("gives every class a distinct chip and skips classes without data", () => {
		expect(
			buildHubClassOptions(
				classes,
				new Map([
					["b", undefined],
					["a", undefined],
					["c", undefined],
				]),
			),
		).toEqual([
			{ id: "a", label: "IELTS" },
			{ id: "b", label: "IELTS (2)" },
			{ id: "c", label: "Tất cả (2)" },
		]);
	});

	it("keeps a chip for the selected class so the filter can be removed", () => {
		expect(buildHubClassOptions(classes, new Map(), "d")).toEqual([
			{ id: "d", label: "Chưa có bài" },
		]);
		expect(buildHubClassOptions(classes, new Map(), "gone")).toEqual([
			{ id: "gone", label: "Lớp không tìm thấy" },
		]);
		expect(
			buildHubClassOptions(classes, new Map([["gone", "Lớp cũ"]]), "gone"),
		).toEqual([{ id: "gone", label: "Lớp cũ" }]);
	});
});
