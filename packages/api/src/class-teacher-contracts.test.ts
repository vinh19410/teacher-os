import { describe, expect, test } from "vitest";
import {
	CLASS_TEACHER_ERROR_CODES,
	CLASS_TEACHER_ERROR_MESSAGES,
	CLASS_TEACHERS_PER_REQUEST_MAX,
	classTeachersUpdateSchema,
} from "./class-teacher-contracts";

describe("classTeachersUpdateSchema", () => {
	test("either list may be left out", () => {
		expect(classTeachersUpdateSchema.parse({ assign: ["u-1", "u-2"] })).toEqual(
			{ assign: ["u-1", "u-2"], unassign: [] },
		);
		expect(classTeachersUpdateSchema.parse({ unassign: ["u-1"] })).toEqual({
			assign: [],
			unassign: ["u-1"],
		});
	});

	test.each([
		["nothing to do", {}],
		["two empty lists", { assign: [], unassign: [] }],
		["a person in both lists", { assign: ["u-1"], unassign: ["u-1"] }],
		["a blank id", { assign: [" "] }],
		["a center id", { assign: ["u-1"], orgId: "org-b" }],
		[
			"too many people",
			{
				assign: Array.from(
					{ length: CLASS_TEACHERS_PER_REQUEST_MAX + 1 },
					(_, index) => `u-${index}`,
				),
			},
		],
	])("refuses %s", (_label, body) => {
		expect(classTeachersUpdateSchema.safeParse(body).success).toBe(false);
	});

	test("every code has a message", () => {
		for (const code of Object.values(CLASS_TEACHER_ERROR_CODES)) {
			expect(CLASS_TEACHER_ERROR_MESSAGES[code]).toBeTruthy();
		}
	});
});
