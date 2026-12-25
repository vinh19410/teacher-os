import { describe, expect, test } from "vitest";
import {
	aggregateQuestionTypeStats,
	buildQuestionTypeInsights,
	canonicalizeQuestionStatType,
	classifyErrorPattern,
	classifyQuestionTypePriority,
	compareQuestionTypeStatItems,
	computeAccuracyErrorRates,
	computeSkippedShare,
	computeSkipRate,
	ERROR_PATTERN_DIAGNOSIS_LABELS,
	type EvaluatedQuestionTypeAttempt,
	inferSkillFromQuestionTypes,
	MAX_AT_RISK_STUDENTS,
	MAX_RECENT_ATTEMPTS,
	questionStatTypeLabel,
	questionTypeStatsQuerySchema,
	remediationHintForQuestionType,
} from "./question-type-stats-contracts";

function makeAttempt(
	overrides: Partial<EvaluatedQuestionTypeAttempt> &
		Pick<EvaluatedQuestionTypeAttempt, "attemptId" | "questions">,
): EvaluatedQuestionTypeAttempt {
	return {
		mode: "assignment",
		isStudyPack: false,
		title: `Test ${overrides.attemptId}`,
		studentId: "st-1",
		studentName: "Học viên A",
		classId: "cls-1",
		className: "IELTS 6.0",
		submittedAt: "2026-12-20T10:00:00.000Z",
		skill: "reading",
		canOpenReview: true,
		...overrides,
	};
}

describe("canonicalizeQuestionStatType & questionStatTypeLabel", () => {
	test("normalizes all 5 alias groups across all 4 auto-gradable skills", () => {
		expect(canonicalizeQuestionStatType("reading", "MCQ1")).toBe("mcq");
		expect(canonicalizeQuestionStatType("listening", "mcq3")).toBe("mcq");
		expect(canonicalizeQuestionStatType("grammar", "mcq")).toBe("mcq");
		expect(canonicalizeQuestionStatType("vocabulary", "  mcq1 ")).toBe("mcq");
		expect(canonicalizeQuestionStatType("reading", "note")).toBe("notes");
		expect(canonicalizeQuestionStatType("listening", "notes")).toBe("notes");
		expect(canonicalizeQuestionStatType("reading", "sent")).toBe("sent");
		expect(canonicalizeQuestionStatType("listening", "sent4")).toBe("sent");
		expect(canonicalizeQuestionStatType("reading", "flowchart")).toBe("flow");
		expect(canonicalizeQuestionStatType("listening", "flow")).toBe("flow");
		expect(canonicalizeQuestionStatType("vocabulary", "match")).toBe(
			"matching",
		);
		expect(canonicalizeQuestionStatType("listening", "match2")).toBe(
			"matching",
		);
		expect(canonicalizeQuestionStatType("grammar", "transform")).toBe(
			"transform",
		);
		expect(canonicalizeQuestionStatType("grammar", "gap")).toBe("gap");
		expect(canonicalizeQuestionStatType("vocabulary", "classify")).toBe(
			"classify",
		);
		expect(canonicalizeQuestionStatType("reading", "tfng")).toBe("tfng");
		expect(canonicalizeQuestionStatType("reading", "ynng")).toBe("ynng");
	});

	test("falls back empty, shadowing, and unknown types to other / Dạng khác", () => {
		for (const raw of ["", "   ", "shadowing", "legacy_xyz", "__proto__"]) {
			expect(canonicalizeQuestionStatType("reading", raw), raw).toBe("other");
		}
		expect(questionStatTypeLabel("other")).toBe("Dạng khác");
		expect(questionStatTypeLabel("unknown_type")).toBe("Dạng khác");
		expect(questionStatTypeLabel("tfng")).toBe("True / False / Not Given");
		expect(questionStatTypeLabel("classify")).toBe("Classify into columns");
	});
});

describe("inferSkillFromQuestionTypes", () => {
	test("infers unambiguous reading, listening, and grammar skills", () => {
		expect(inferSkillFromQuestionTypes(["tfng", "mcq"])).toBe("reading");
		expect(inferSkillFromQuestionTypes(["note", "sent"])).toBe("reading");
		expect(inferSkillFromQuestionTypes(["flowchart"])).toBe("reading");
		expect(inferSkillFromQuestionTypes(["form", "mcq"])).toBe("listening");
		expect(inferSkillFromQuestionTypes(["mcq1", "mcq3"])).toBe("listening");
		expect(inferSkillFromQuestionTypes(["notes", "sent4"])).toBe("listening");
		expect(inferSkillFromQuestionTypes(["flow", "match2"])).toBe("listening");
		expect(inferSkillFromQuestionTypes(["transform", "gap"])).toBe("grammar");
	});

	test("returns null for ambiguous shared types or conflicting skills", () => {
		expect(inferSkillFromQuestionTypes([])).toBeNull();
		expect(inferSkillFromQuestionTypes(["shadowing", ""])).toBeNull();
		expect(
			inferSkillFromQuestionTypes(["mcq", "classify", "matching"]),
		).toBeNull();
		expect(inferSkillFromQuestionTypes(["tfng", "form"])).toBeNull();
		expect(inferSkillFromQuestionTypes(["note", "notes"])).toBeNull();
	});
});

describe("rate helpers, priority, and error pattern classification", () => {
	test("computeAccuracyErrorRates preserves accuracy + error === 100", () => {
		expect(computeAccuracyErrorRates(0, 0)).toEqual({
			accuracyRate: 0,
			errorRate: 0,
		});
		for (const [c, t] of [
			[1, 3],
			[2, 3],
			[1, 7],
			[5, 6],
			[0, 5],
			[5, 5],
		] as const) {
			const rates = computeAccuracyErrorRates(c, t);
			expect(
				Math.round((rates.accuracyRate + rates.errorRate) * 10) / 10,
				`${c}/${t}`,
			).toBe(100);
		}
	});

	test("computeSkipRate and computeSkippedShare handle zero denominators", () => {
		expect(computeSkipRate(0, 0)).toBe(0);
		expect(computeSkipRate(1, 3)).toBe(33.3);
		expect(computeSkippedShare(0, 0)).toBe(0);
		expect(computeSkippedShare(1, 4)).toBe(0.25);
		expect(computeSkippedShare(1, 3)).toBe(0.333);
	});

	test("classifyErrorPattern follows reconciliation thresholds", () => {
		expect(classifyErrorPattern(0, 0)).toBe("none");
		expect(classifyErrorPattern(4, 2)).toBe("skip_dominant");
		expect(classifyErrorPattern(4, 1)).toBe("mixed");
		expect(classifyErrorPattern(1000, 249)).toBe("wrong_dominant");
	});

	test("classifyQuestionTypePriority follows exact boundary table", () => {
		expect(classifyQuestionTypePriority(4, 100, 4)).toBe("insufficient_data");
		expect(classifyQuestionTypePriority(5, 40, 2)).toBe("urgent");
		expect(classifyQuestionTypePriority(30, 30, 9)).toBe("watch");
		expect(classifyQuestionTypePriority(30, 33.3, 10)).toBe("urgent");
		expect(classifyQuestionTypePriority(10, 20, 2)).toBe("watch");
		expect(classifyQuestionTypePriority(10, 10, 1)).toBe("stable");
	});
});

describe("compareQuestionTypeStatItems & remediationHintForQuestionType", () => {
	test("sorts by incorrect_desc and error_rate_desc with deterministic tie-breaks", () => {
		const rows = [
			{
				skill: "reading" as const,
				label: "Matching headings",
				questionType: "headings",
				incorrectCount: 4,
				errorRate: 80,
				totalQuestions: 5,
			},
			{
				skill: "listening" as const,
				label: "Multiple choice (One answer)",
				questionType: "mcq",
				incorrectCount: 10,
				errorRate: 50,
				totalQuestions: 20,
			},
			{
				skill: "reading" as const,
				label: "Multiple choice (One answer)",
				questionType: "mcq",
				incorrectCount: 10,
				errorRate: 50,
				totalQuestions: 20,
			},
		];

		expect(
			[...rows]
				.sort((a, b) => compareQuestionTypeStatItems(a, b, "incorrect_desc"))
				.map((r) => `${r.skill}:${r.questionType}`),
		).toEqual(["listening:mcq", "reading:mcq", "reading:headings"]);

		expect(
			[...rows]
				.sort((a, b) => compareQuestionTypeStatItems(a, b, "error_rate_desc"))
				.map((r) => `${r.skill}:${r.questionType}`),
		).toEqual(["reading:headings", "listening:mcq", "reading:mcq"]);
	});

	test("formats remediation hints per error pattern", () => {
		expect(remediationHintForQuestionType("tfng", "skip_dominant")).toContain(
			"quản lý thời gian",
		);
		expect(remediationHintForQuestionType("tfng", "mixed")).toContain(
			"bấm giờ",
		);
		expect(remediationHintForQuestionType("tfng", "wrong_dominant")).toContain(
			"FALSE",
		);
		expect(remediationHintForQuestionType("nonexistent")).toContain(
			"bài làm sai gần nhất",
		);
	});
});

describe("aggregateQuestionTypeStats", () => {
	test("keeps same canonical type separate across 4 skills and filters per-question shadowing", () => {
		const attempts = [
			makeAttempt({
				attemptId: "a-r",
				skill: "reading",
				questions: [
					{ effectiveType: "mcq1", verdict: "wrong" },
					{ effectiveType: "shadowing", verdict: "wrong" },
				],
			}),
			makeAttempt({
				attemptId: "a-l",
				skill: "listening",
				questions: [{ effectiveType: "mcq3", verdict: "correct" }],
			}),
			makeAttempt({
				attemptId: "a-g",
				skill: "grammar",
				questions: [{ effectiveType: "mcq", verdict: "skipped" }],
			}),
			makeAttempt({
				attemptId: "a-v",
				skill: "vocabulary",
				questions: [{ effectiveType: "mcq", verdict: "wrong" }],
			}),
		];

		const result = aggregateQuestionTypeStats(attempts, {
			sortBy: "incorrect_desc",
			includeAtRiskStudents: false,
		});

		expect(result.items.map((i) => i.key).sort()).toEqual([
			"grammar:mcq",
			"listening:mcq",
			"reading:mcq",
			"vocabulary:mcq",
		]);
		expect(result.summary.totalQuestions).toBe(4);
		expect(result.summary.incorrectCount).toBe(3);
	});

	test("keeps topWeakness anchored to incorrect_desc and returns null when 100% correct", () => {
		const attempts = [
			makeAttempt({
				attemptId: "a-1",
				questions: [
					...Array.from({ length: 10 }, () => ({
						effectiveType: "tfng",
						verdict: "wrong" as const,
					})),
					...Array.from({ length: 20 }, () => ({
						effectiveType: "tfng",
						verdict: "correct" as const,
					})),
					...Array.from({ length: 5 }, () => ({
						effectiveType: "headings",
						verdict: "wrong" as const,
					})),
				],
			}),
		];

		const byRate = aggregateQuestionTypeStats(attempts, {
			sortBy: "error_rate_desc",
			includeAtRiskStudents: false,
		});
		expect(byRate.items[0]?.questionType).toBe("headings");
		expect(byRate.summary.topWeakness?.questionType).toBe("tfng");

		const perfect = aggregateQuestionTypeStats(
			[
				makeAttempt({
					attemptId: "p-1",
					questions: Array.from({ length: 5 }, () => ({
						effectiveType: "tfng",
						verdict: "correct" as const,
					})),
				}),
			],
			{ sortBy: "incorrect_desc", includeAtRiskStudents: false },
		);
		expect(perfect.summary.topWeakness).toBeNull();
		expect(perfect.insights.status).toBe("all_stable");
	});

	test("orders recentAttempts errors-first, caps at 10, and preserves isStudyPack & canOpenReview", () => {
		const attempts: EvaluatedQuestionTypeAttempt[] = [];
		for (let i = 1; i <= 12; i += 1) {
			const day = String(i).padStart(2, "0");
			const hasError = i <= 6;
			attempts.push(
				makeAttempt({
					attemptId: `att-${day}`,
					isStudyPack: i === 2,
					canOpenReview: i !== 3,
					submittedAt: `2026-12-${day}T10:00:00.000Z`,
					questions: [
						{
							effectiveType: "tfng",
							verdict: hasError ? "wrong" : "correct",
						},
					],
				}),
			);
		}

		const result = aggregateQuestionTypeStats(attempts, {
			sortBy: "incorrect_desc",
			includeAtRiskStudents: false,
		});
		const recent = result.items[0]?.recentAttempts ?? [];
		expect(recent).toHaveLength(MAX_RECENT_ATTEMPTS);
		expect(recent.slice(0, 6).map((a) => a.attemptId)).toEqual([
			"att-06",
			"att-05",
			"att-04",
			"att-03",
			"att-02",
			"att-01",
		]);
		expect(recent.slice(6).map((a) => a.attemptId)).toEqual([
			"att-12",
			"att-11",
			"att-10",
			"att-09",
		]);
		expect(recent.find((a) => a.attemptId === "att-02")?.isStudyPack).toBe(
			true,
		);
		expect(recent.find((a) => a.attemptId === "att-03")?.canOpenReview).toBe(
			false,
		);
	});

	test("computes atRiskStudents eligibility, severity, cap 15, and full atRiskStudentCount", () => {
		const attempts: EvaluatedQuestionTypeAttempt[] = [];
		for (let i = 1; i <= 18; i += 1) {
			const id = `s-${String(i).padStart(2, "0")}`;
			attempts.push(
				makeAttempt({
					attemptId: `a-${id}`,
					studentId: id,
					studentName: `Học viên ${String(i).padStart(2, "0")}`,
					questions: [
						...Array.from({ length: i <= 5 ? 3 : 2 }, () => ({
							effectiveType: "tfng",
							verdict: "wrong" as const,
						})),
						...Array.from({ length: i <= 5 ? 2 : 3 }, () => ({
							effectiveType: "tfng",
							verdict: "correct" as const,
						})),
					],
				}),
			);
		}
		// Student with < 5 questions should be excluded
		attempts.push(
			makeAttempt({
				attemptId: "a-tiny",
				studentId: "s-tiny",
				studentName: "Học viên ít câu",
				questions: [{ effectiveType: "tfng", verdict: "wrong" }],
			}),
		);
		// Student with overall 25% error (not >=35%) but one urgent type (5/5 wrong? No, 2/5=40% in tfng + 0/3? Let's do 2/5=40% tfng + 0/5 headings => 2/10 = 20% overall)
		attempts.push(
			makeAttempt({
				attemptId: "a-mixed-risk",
				studentId: "s-urgent-type",
				studentName: "Học viên yếu 1 dạng",
				questions: [
					...Array.from({ length: 2 }, () => ({
						effectiveType: "tfng",
						verdict: "wrong" as const,
					})),
					...Array.from({ length: 3 }, () => ({
						effectiveType: "tfng",
						verdict: "correct" as const,
					})),
					...Array.from({ length: 5 }, () => ({
						effectiveType: "headings",
						verdict: "correct" as const,
					})),
				],
			}),
		);

		const classNames = new Map([["s-01", ["IELTS 6.0", "IELTS 6.5"]]]);
		const result = aggregateQuestionTypeStats(attempts, {
			sortBy: "incorrect_desc",
			includeAtRiskStudents: true,
			studentClassNames: classNames,
		});

		expect(result.summary.atRiskStudentCount).toBe(19);
		expect(result.atRiskStudents).toHaveLength(MAX_AT_RISK_STUDENTS);
		expect(result.atRiskStudents[0]?.studentId).toBe("s-01");
		expect(result.atRiskStudents[0]?.severity).toBe("urgent");
		expect(result.atRiskStudents[0]?.classNames).toEqual([
			"IELTS 6.0",
			"IELTS 6.5",
		]);
		expect(result.atRiskStudents.some((s) => s.studentId === "s-tiny")).toBe(
			false,
		);

		const hidden = aggregateQuestionTypeStats(attempts, {
			sortBy: "incorrect_desc",
			includeAtRiskStudents: false,
		});
		expect(hidden.atRiskStudents).toEqual([]);
		expect(hidden.summary.atRiskStudentCount).toBe(0);

		const urgentTypeOnly = aggregateQuestionTypeStats(
			attempts.filter((a) => a.studentId === "s-urgent-type"),
			{ sortBy: "incorrect_desc", includeAtRiskStudents: true },
		);
		expect(urgentTypeOnly.atRiskStudents).toHaveLength(1);
		expect(urgentTypeOnly.atRiskStudents[0]?.severity).toBe("watch");
		expect(urgentTypeOnly.atRiskStudents[0]?.weakestType?.key).toBe(
			"reading:tfng",
		);
	});
});

describe("buildQuestionTypeInsights", () => {
	test("covers insufficient_data (0 and <5), all_stable, and top 3 action_needed across 3 error patterns", () => {
		const empty = buildQuestionTypeInsights([], {
			totalQuestions: 0,
			overallAccuracyRate: 0,
			urgentTypeCount: 0,
			watchTypeCount: 0,
		});
		expect(empty.status).toBe("insufficient_data");
		expect(empty.recommendations).toEqual([]);

		const lowSample = aggregateQuestionTypeStats(
			[
				makeAttempt({
					attemptId: "a-low",
					questions: [{ effectiveType: "tfng", verdict: "wrong" }],
				}),
			],
			{ sortBy: "incorrect_desc", includeAtRiskStudents: false },
		);
		expect(lowSample.insights.status).toBe("insufficient_data");

		const action = aggregateQuestionTypeStats(
			[
				makeAttempt({
					attemptId: "a-all-patterns",
					questions: [
						// skip_dominant (urgent): 3 skipped, 1 wrong, 1 correct (80% error)
						...Array.from({ length: 3 }, () => ({
							effectiveType: "tfng",
							verdict: "skipped" as const,
						})),
						{ effectiveType: "tfng", verdict: "wrong" },
						{ effectiveType: "tfng", verdict: "correct" },
						// mixed (urgent): 1 skipped, 2 wrong, 2 correct (60% error)
						{ effectiveType: "headings", verdict: "skipped" },
						...Array.from({ length: 2 }, () => ({
							effectiveType: "headings",
							verdict: "wrong" as const,
						})),
						...Array.from({ length: 2 }, () => ({
							effectiveType: "headings",
							verdict: "correct" as const,
						})),
						// wrong_dominant (watch): 0 skipped, 2 wrong, 8 correct (20% error)
						...Array.from({ length: 2 }, () => ({
							effectiveType: "info",
							verdict: "wrong" as const,
						})),
						...Array.from({ length: 8 }, () => ({
							effectiveType: "info",
							verdict: "correct" as const,
						})),
						// 4th actionable item (should be truncated to 3)
						...Array.from({ length: 2 }, () => ({
							effectiveType: "ynng",
							verdict: "wrong" as const,
						})),
						...Array.from({ length: 8 }, () => ({
							effectiveType: "ynng",
							verdict: "correct" as const,
						})),
					],
				}),
			],
			{ sortBy: "incorrect_desc", includeAtRiskStudents: false },
		);

		expect(action.insights.status).toBe("action_needed");
		expect(action.insights.recommendations).toHaveLength(3);
		expect(
			action.insights.recommendations.map((r) => [
				r.questionType,
				r.priority,
				r.errorPattern,
				r.diagnosisLabel,
			]),
		).toEqual([
			[
				"tfng",
				"urgent",
				"skip_dominant",
				ERROR_PATTERN_DIAGNOSIS_LABELS.skip_dominant,
			],
			["headings", "urgent", "mixed", ERROR_PATTERN_DIAGNOSIS_LABELS.mixed],
			[
				"info",
				"watch",
				"wrong_dominant",
				ERROR_PATTERN_DIAGNOSIS_LABELS.wrong_dominant,
			],
		]);
	});
});

describe("questionTypeStatsQuerySchema", () => {
	test("applies reconciliation defaults and trims valid IDs", () => {
		expect(questionTypeStatsQuerySchema.parse({})).toEqual({
			skill: "all",
			mode: "all",
			period: "30d",
			sortBy: "incorrect_desc",
		});
		expect(
			questionTypeStatsQuerySchema.parse({
				studentId: "  st-1 ",
				classId: " cls-1 ",
				skill: "grammar",
				mode: "practice",
				period: "7d",
				sortBy: "error_rate_desc",
			}),
		).toEqual({
			studentId: "st-1",
			classId: "cls-1",
			skill: "grammar",
			mode: "practice",
			period: "7d",
			sortBy: "error_rate_desc",
		});
	});

	test("rejects whitespace-only IDs, overlong IDs, and legacy/invalid enums", () => {
		expect(
			questionTypeStatsQuerySchema.safeParse({ studentId: "   " }).success,
		).toBe(false);
		expect(
			questionTypeStatsQuerySchema.safeParse({ classId: "x".repeat(129) })
				.success,
		).toBe(false);
		expect(
			questionTypeStatsQuerySchema.safeParse({ skill: "writing" }).success,
		).toBe(false);
		expect(
			questionTypeStatsQuerySchema.safeParse({ sortBy: "error_rate" }).success,
		).toBe(false);
		expect(
			questionTypeStatsQuerySchema.safeParse({ period: "1y" }).success,
		).toBe(false);
		expect(
			questionTypeStatsQuerySchema.safeParse({ mode: "homework" }).success,
		).toBe(false);
	});
});
