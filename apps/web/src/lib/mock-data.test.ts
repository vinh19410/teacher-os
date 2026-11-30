import { describe, expect, test } from "vitest";
import { type ClassGroup, classMeta } from "./mock-data";

function makeClass(overrides: Partial<ClassGroup> = {}): ClassGroup {
	return {
		id: "c1",
		name: "Lớp mẫu",
		level: "Band 7.0",
		type: "ielts",
		skills: ["Writing", "Speaking"],
		mode: "Online",
		syllabusId: "",
		studentIds: [],
		invitedStudentIds: [],
		schedule: "",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "",
		tuitionFee: null,
		notes: "",
		...overrides,
	};
}

describe("classMeta", () => {
	test("includes level, skills, and mode for IELTS classes", () => {
		expect(classMeta(makeClass())).toBe(
			"Band 7.0 · Writing, Speaking · Online",
		);
	});

	test("omits level and band for communication classes even with legacy level data", () => {
		expect(
			classMeta(
				makeClass({
					type: "communication",
					level: "Band 7.0",
					skills: [],
					mode: "Offline",
				}),
			),
		).toBe("Offline");
	});
});
