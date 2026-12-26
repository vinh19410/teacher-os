import { describe, expect, it } from "vitest";
import {
	buildHubClassOptions,
	isBankChildPath,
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

describe("isBankChildPath", () => {
	it("matches only pages below the bank", () => {
		expect(isBankChildPath("/assignments/new")).toBe(true);
		expect(isBankChildPath("/teacher/assignments/tests/1")).toBe(true);
		expect(isBankChildPath("/assignments/")).toBe(false);
		expect(isBankChildPath("/assignments")).toBe(false);
		expect(isBankChildPath(undefined)).toBe(false);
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
