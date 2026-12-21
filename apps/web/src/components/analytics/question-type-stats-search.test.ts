import { describe, expect, it } from "vitest";
import { promptMatchesQuery } from "@/components/assignments/assignment-bank-helpers";
import type { AssignmentPrompt } from "@/lib/mock-data";
import {
	buildPracticeSearchLink,
	countActiveDataFilters,
	hasActiveDataFilters,
	parseStatsFilterSearch,
	resolveStatsFilterState,
	serializeStatsFilterSearch,
} from "./question-type-stats-search";

function samplePrompt(overrides: Partial<AssignmentPrompt>): AssignmentPrompt {
	return {
		id: "pr-1",
		skill: "reading",
		part: "p1",
		type: "tfng",
		task: "p1",
		genre: "tfng",
		title: "Test Prompt",
		band: "6.0",
		source: "Cam 18",
		prompt: "",
		note: "",
		status: "ready",
		createdAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

describe("question-type-stats-search", () => {
	it("parses valid params and drops invalid values without throwing", () => {
		expect(
			parseStatsFilterSearch(
				{
					period: "90d",
					skill: "reading",
					mode: "assignment",
					sortBy: "error_rate_desc",
					metric: "percent",
					classId: "  cl-1  ",
					studentId: "  st-1  ",
				},
				{ includeClassId: true, includeStudentId: true },
			),
		).toEqual({
			period: "90d",
			skill: "reading",
			mode: "assignment",
			sortBy: "error_rate_desc",
			metric: "percent",
			classId: "cl-1",
			studentId: "st-1",
		});

		expect(
			parseStatsFilterSearch(
				{
					period: "1y",
					skill: "writing",
					mode: "bogus",
					sortBy: "error_rate",
					metric: "ratio",
					classId: "a".repeat(129),
					studentId: "   ",
				},
				{ includeClassId: true, includeStudentId: true },
			),
		).toEqual({});

		// Ignores classId / studentId when scope disables them
		expect(
			parseStatsFilterSearch({ classId: "cl-1", studentId: "st-1" }),
		).toEqual({});
	});

	it("omits default values when serializing URL search params", () => {
		const orgDefault = resolveStatsFilterState({});
		expect(
			serializeStatsFilterSearch(orgDefault, {
				includeClassId: true,
				includeStudentId: true,
			}),
		).toEqual({});
		expect(
			hasActiveDataFilters(orgDefault, {
				includeClassId: true,
				includeStudentId: true,
			}),
		).toBe(false);

		const classDefault = resolveStatsFilterState({}, { mode: "assignment" });
		expect(
			serializeStatsFilterSearch(classDefault, {
				defaultMode: "assignment",
				includeStudentId: true,
			}),
		).toEqual({});
		expect(
			countActiveDataFilters(classDefault, {
				defaultMode: "assignment",
				includeStudentId: true,
			}),
		).toBe(0);

		const classChanged = resolveStatsFilterState(
			{ mode: "all", skill: "reading", studentId: "st-1", metric: "percent" },
			{ mode: "assignment" },
		);
		expect(
			serializeStatsFilterSearch(classChanged, {
				defaultMode: "assignment",
				includeStudentId: true,
			}),
		).toEqual({
			skill: "reading",
			mode: "all",
			metric: "percent",
			studentId: "st-1",
		});
		expect(
			countActiveDataFilters(classChanged, {
				defaultMode: "assignment",
				includeStudentId: true,
			}),
		).toBe(3);
	});

	it("builds /assignments search links matching SKILLS labels without status=ready", () => {
		const tfngLink = buildPracticeSearchLink(
			{ skill: "reading", questionType: "tfng" },
			"all",
		);
		expect(tfngLink).toEqual({ skill: "reading", q: "True / False / NG" });
		expect("status" in tfngLink).toBe(false);
		expect(
			promptMatchesQuery(
				samplePrompt({ skill: "reading", part: "p1", type: "tfng" }),
				tfngLink.q ?? "",
			),
		).toBe(true);

		expect(
			buildPracticeSearchLink(
				{ skill: "reading", questionType: "notes" },
				"all",
			),
		).toEqual({ skill: "reading", q: "Note completion" });
		expect(
			buildPracticeSearchLink(
				{ skill: "reading", questionType: "flow" },
				"all",
			),
		).toEqual({ skill: "reading", q: "Flow-chart completion" });
		expect(
			buildPracticeSearchLink(
				{ skill: "listening", questionType: "mcq" },
				"all",
			),
		).toEqual({ skill: "listening", q: "Trắc nghiệm" });
		expect(
			buildPracticeSearchLink(
				{ skill: "listening", questionType: "matching" },
				"all",
			),
		).toEqual({ skill: "listening", q: "Matching" });
		expect(
			buildPracticeSearchLink(
				{ skill: "vocabulary", questionType: "matching" },
				"all",
			),
		).toEqual({ skill: "vocabulary", q: "Matching" });
		expect(
			buildPracticeSearchLink(
				{ skill: "grammar", questionType: "transform" },
				"all",
			),
		).toEqual({ skill: "grammar", q: "Sentence transformation" });

		// Omit q when unknown / other / no preset match in skill
		expect(
			buildPracticeSearchLink(
				{ skill: "reading", questionType: "other" },
				"all",
			),
		).toEqual({ skill: "reading" });
		expect(
			buildPracticeSearchLink(
				{ skill: "reading", questionType: "mcq_many" },
				"all",
			),
		).toEqual({ skill: "reading" });
		expect(
			buildPracticeSearchLink(
				{ skill: "reading", questionType: "matching" },
				"all",
			),
		).toEqual({ skill: "reading" });
	});
});
