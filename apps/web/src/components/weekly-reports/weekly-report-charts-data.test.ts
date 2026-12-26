import {
	createEmptyWeeklyReportSummary,
	type WeeklyReportStudentItem,
	type WeeklyReportSummary,
	type WeeklyReportWeakQuestionType,
} from "@teacher-os/api/weekly-student-report-contracts";
import { describe, expect, it } from "vitest";
import {
	barClassForTone,
	buildOrgWeakTypesChartData,
	buildStatusDistributionData,
	buildStudentCardMiniBars,
	buildStudentProgressChartData,
	buildWeeklyMetricsComparisonData,
	clampChartPct,
	fillForTone,
	formatRatePct,
	NO_DATA_LABEL,
	toneForRate,
} from "./weekly-report-charts-data";

function makeWeakType(
	index: number,
	overrides: Partial<WeeklyReportWeakQuestionType> = {},
): WeeklyReportWeakQuestionType {
	const wrongCount = overrides.wrongCount ?? 4;
	const skippedCount = overrides.skippedCount ?? 1;
	const totalQuestions = overrides.totalQuestions ?? 10;
	const incorrectCount = overrides.incorrectCount ?? wrongCount + skippedCount;
	const errorRate =
		overrides.errorRate ??
		Math.round((incorrectCount / totalQuestions) * 1000) / 10;
	return {
		key: `reading:type-${index}`,
		skill: "reading",
		skillLabel: "Reading",
		questionType: `type-${index}`,
		label: `Dạng bài ${index}`,
		totalQuestions,
		incorrectCount,
		wrongCount,
		skippedCount,
		errorRate,
		priority: totalQuestions < 5 ? "insufficient_data" : "urgent",
		...overrides,
	};
}

function makeStudent(
	id: string,
	name: string,
	overrides: Partial<WeeklyReportStudentItem> = {},
): WeeklyReportStudentItem {
	return {
		studentId: id,
		studentName: name,
		classes: [{ classId: "cl-1", className: "IELTS 6.5", classType: "ielts" }],
		group: "stable",
		attentionSeverity: null,
		attentionReasons: [],
		attendance: {
			presentCount: 2,
			lateCount: 0,
			excusedCount: 0,
			excusedShiftCount: 0,
			unexcusedCount: 0,
			unmarkedCount: 0,
			upcomingRemainingCount: 0,
			attendedDenominator: 2,
			scheduledCount: 2,
			attendanceRate: 100,
			notes: [],
		},
		assignments: {
			dueCount: 4,
			submittedCount: 4,
			submittedLateCount: 0,
			overdueUnsubmittedCount: 0,
			homeworkDueCount: 2,
			homeworkSubmittedCount: 2,
			studyPackDueCount: 2,
			studyPackSubmittedCount: 2,
		},
		attempts: {
			totalSubmitted: 4,
			assignmentSubmitted: 4,
			practiceSubmitted: 0,
			pendingGradingCount: 0,
			gradedInPeriodCount: 0,
			recentGrades: [],
			extraGradedCount: 0,
		},
		objectiveQuiz: {
			totalQuestions: 10,
			correctCount: 9,
			wrongCount: 1,
			skippedCount: 0,
			incorrectCount: 1,
			accuracyRate: 90,
			errorRate: 10,
			hasUrgentQuestionType: false,
			topWeakestTypes: [],
		},
		vocab: {
			totalReviews: 20,
			goodReviews: 18,
			newWordsLearned: 5,
			uniqueCards: 10,
			totalDurationMs: 60_000,
			retentionRate: 90,
		},
		...overrides,
	};
}

describe("weekly-report-charts-data pure helpers", () => {
	it("clamps percentages and formats integers vs decimals cleanly", () => {
		expect(clampChartPct(Number.NaN)).toBe(0);
		expect(clampChartPct(Number.POSITIVE_INFINITY)).toBe(0);
		expect(clampChartPct(Number.NEGATIVE_INFINITY)).toBe(0);
		expect(clampChartPct(-12.5)).toBe(0);
		expect(clampChartPct(125)).toBe(100);
		expect(clampChartPct(64.26)).toBe(64.3);

		expect(formatRatePct(0)).toBe("0%");
		expect(formatRatePct(88)).toBe("88%");
		expect(formatRatePct(100)).toBe("100%");
		expect(formatRatePct(64.2)).toBe("64,2%");
	});

	it("maps thresholds to semantic tones and CSS vars with zero hardcoded hex", () => {
		expect(toneForRate(null)).toBe("empty");
		expect(toneForRate(Number.NaN)).toBe("empty");
		expect(toneForRate(80)).toBe("stable");
		expect(toneForRate(95.4)).toBe("stable");
		expect(toneForRate(79.9)).toBe("watch");
		expect(toneForRate(60)).toBe("watch");
		expect(toneForRate(59.9)).toBe("urgent");
		expect(toneForRate(0)).toBe("urgent");

		expect(fillForTone("stable")).toBe("var(--success)");
		expect(fillForTone("watch")).toBe("var(--warn)");
		expect(fillForTone("urgent")).toBe("var(--destructive)");
		expect(fillForTone("inactive")).toBe("var(--muted-foreground)");
		expect(fillForTone("empty")).toBe("var(--border)");

		expect(barClassForTone("stable")).toBe("bg-success");
		expect(barClassForTone("watch")).toBe("bg-warn");
		expect(barClassForTone("urgent")).toBe("bg-destructive");
	});

	it("builds 4 fixed status segments summing to 100% and handles 0/all-inactive/legacy summary", () => {
		const mixed = buildStatusDistributionData({
			totalStudents: 24,
			urgentCount: 2,
			watchCount: 0,
			stableCount: 19,
			inactiveCount: 3,
		});
		expect(mixed.total).toBe(24);
		expect(mixed.segments).toHaveLength(4);
		expect(mixed.segments.map((s) => s.label)).toEqual([
			"Cần chú ý ngay",
			"Cần theo dõi",
			"Ổn định",
			"Chưa có hoạt động",
		]);
		expect(mixed.segments.find((s) => s.key === "watch")?.pct).toBe(0);
		expect(mixed.segments.reduce((acc, s) => acc + s.pct, 0)).toBe(100);
		expect(mixed.activeSegments).toHaveLength(3);
		expect(mixed.allInactive).toBe(false);

		const allInactive = buildStatusDistributionData({
			totalStudents: 5,
			urgentCount: 0,
			watchCount: 0,
			stableCount: 0,
			inactiveCount: 5,
		});
		expect(allInactive.allInactive).toBe(true);
		expect(allInactive.activeSegments).toHaveLength(1);
		expect(allInactive.activeSegments[0]?.pct).toBe(100);

		const legacyEmpty = buildStatusDistributionData({});
		expect(legacyEmpty.total).toBe(0);
		expect(legacyEmpty.activeSegments).toHaveLength(0);
		expect(legacyEmpty.segments.every((s) => s.pct === 0)).toBe(true);
	});

	it("distinguishes null (no denominator) from actual 0% and safely coalesces legacy PR #1326 summary", () => {
		const summary: WeeklyReportSummary = {
			...createEmptyWeeklyReportSummary(),
			totalSessionsAttendedDenominator: 10,
			totalSessionsPresentOrLate: 0,
			overallAttendanceRate: 0,
			totalAssignmentsDue: 0,
			totalAssignmentsSubmitted: 0,
			overallCompletionRate: 50, // denominator === 0 must override stale rate to null
			totalQuizQuestions: 20,
			totalQuizCorrect: 13,
			overallQuizAccuracyRate: 65,
			totalVocabReviews: 10,
			totalVocabGoodReviews: 9,
			overallVocabRetentionRate: 90,
		};

		const rows = buildWeeklyMetricsComparisonData(summary);
		expect(rows).toHaveLength(4);

		// Real 0%
		expect(rows[0]?.rate).toBe(0);
		expect(rows[0]?.isZeroActual).toBe(true);
		expect(rows[0]?.displayValue).toBe("0%");
		expect(rows[0]?.tone).toBe("urgent");

		// Denominator = 0 -> forced null
		expect(rows[1]?.rate).toBeNull();
		expect(rows[1]?.isZeroActual).toBe(false);
		expect(rows[1]?.displayValue).toBe(NO_DATA_LABEL);
		expect(rows[1]?.tone).toBe("empty");

		// Watch + Stable
		expect(rows[2]?.tone).toBe("watch");
		expect(rows[2]?.displayValue).toBe("65%");
		expect(rows[3]?.tone).toBe("stable");
		expect(rows[3]?.displayValue).toBe("90%");

		// Legacy partial summary missing the 8 new fields
		const legacyRows = buildWeeklyMetricsComparisonData({
			totalStudents: 2,
			totalSessionsAttendedDenominator: 4,
			totalSessionsPresentOrLate: 3,
			overallAttendanceRate: 75,
		});
		expect(legacyRows[0]?.displayValue).toBe("75%");
		expect(legacyRows[1]?.displayValue).toBe(NO_DATA_LABEL);
		expect(legacyRows[2]?.displayValue).toBe(NO_DATA_LABEL);
		expect(legacyRows[3]?.displayValue).toBe(NO_DATA_LABEL);
	});

	it("builds up to 6 weak types with exact stacked percentages and edge cases", () => {
		const eightItems = Array.from({ length: 8 }, (_, idx) =>
			makeWeakType(idx + 1),
		);
		const capped = buildOrgWeakTypesChartData({ topWeakestTypes: eightItems });
		expect(capped).toHaveLength(6);

		const edge = buildOrgWeakTypesChartData(
			{
				topWeakestTypes: [
					makeWeakType(1, {
						wrongCount: 6,
						skippedCount: 0,
						totalQuestions: 6,
						incorrectCount: 6,
						errorRate: 100,
						priority: "urgent",
					}),
					makeWeakType(2, {
						wrongCount: 0,
						skippedCount: 4,
						totalQuestions: 4,
						incorrectCount: 4,
						errorRate: 100,
						priority: "insufficient_data",
					}),
					makeWeakType(3, {
						wrongCount: 0,
						skippedCount: 0,
						totalQuestions: 5,
						incorrectCount: 0,
						errorRate: 0,
						priority: "stable",
					}),
					makeWeakType(4, { totalQuestions: 0 }),
				],
			},
			true,
		);
		expect(edge).toHaveLength(3);
		expect(edge[0]?.rightmostSegment).toBe("wrong");
		expect(edge[0]?.endLabel).toBe("100,0%");
		expect(edge[1]?.rightmostSegment).toBe("skipped");
		expect(edge[1]?.isReliable).toBe(false);
		expect(edge[1]?.endLabel).toBe("100,0%*");
		expect(edge[2]?.rightmostSegment).toBe("correct");
		expect(edge[2]?.endLabel).toBe("0,0%");

		expect(buildOrgWeakTypesChartData({})).toEqual([]);
	});

	it("sorts student progress urgent -> watch -> stable -> inactive ascending with nulls last per group", () => {
		const students: WeeklyReportStudentItem[] = [
			makeStudent("in-2", "Zũ Thị B", {
				group: "inactive",
				assignments: { ...makeStudent("x", "x").assignments, dueCount: 0 },
			}),
			makeStudent("in-1", "An Văn A", {
				group: "inactive",
				assignments: { ...makeStudent("x", "x").assignments, dueCount: 0 },
			}),
			makeStudent("st-null", "Bình Null", {
				group: "stable",
				assignments: { ...makeStudent("x", "x").assignments, dueCount: 0 },
			}),
			makeStudent("st-100", "Dũng Cao", {
				group: "stable",
				assignments: {
					...makeStudent("x", "x").assignments,
					dueCount: 4,
					submittedCount: 4,
				},
			}),
			makeStudent("st-50", "Chi Thấp", {
				group: "stable",
				assignments: {
					...makeStudent("x", "x").assignments,
					dueCount: 4,
					submittedCount: 2,
				},
			}),
			makeStudent("w-null", "Hà Watch Null", {
				group: "attention",
				attentionSeverity: "watch",
				assignments: { ...makeStudent("x", "x").assignments, dueCount: 0 },
			}),
			makeStudent("w-75", "Giang Watch 75", {
				group: "attention",
				attentionSeverity: "watch",
				assignments: {
					...makeStudent("x", "x").assignments,
					dueCount: 4,
					submittedCount: 3,
				},
			}),
			makeStudent("u-50", "Minh Urgent 50", {
				group: "attention",
				attentionSeverity: "urgent",
				assignments: {
					...makeStudent("x", "x").assignments,
					dueCount: 2,
					submittedCount: 1,
					overdueUnsubmittedCount: 1,
				},
			}),
			makeStudent("u-0", "An Urgent 0", {
				group: "attention",
				attentionSeverity: "urgent",
				assignments: {
					...makeStudent("x", "x").assignments,
					dueCount: 2,
					submittedCount: 0,
					overdueUnsubmittedCount: 2,
				},
				attendance: {
					...makeStudent("x", "x").attendance,
					unexcusedCount: 1,
				},
			}),
		];

		const completion = buildStudentProgressChartData(students, "completion");
		expect(completion.items.map((item) => item.studentId)).toEqual([
			"u-0",
			"u-50",
			"w-75",
			"w-null",
			"st-50",
			"st-100",
			"st-null",
			"in-1",
			"in-2",
		]);
		expect(completion.items[0]?.isZeroActual).toBe(true);
		expect(completion.items[0]?.displayValue).toBe("0%");
		expect(completion.items[0]?.contextNote).toBe(
			"2 quá hạn · 1 vắng không bù",
		);
		expect(completion.items[3]?.displayValue).toBe(NO_DATA_LABEL);
		expect(completion.allInactive).toBe(false);
		expect(completion.hasAnyMetricData).toBe(true);

		const allInactive = buildStudentProgressChartData(
			[
				makeStudent("i1", "A", {
					group: "inactive",
					objectiveQuiz: {
						...makeStudent("x", "x").objectiveQuiz,
						totalQuestions: 0,
						accuracyRate: null,
					},
				}),
			],
			"quiz",
		);
		expect(allInactive.allInactive).toBe(true);
		expect(allInactive.hasAnyMetricData).toBe(false);
	});

	it("builds 3 mini progress bars only for active students with positive denominators", () => {
		const activeZero = makeStudent("st-zero", "Lê Văn Không", {
			group: "attention",
			attentionSeverity: "urgent",
			attendance: {
				...makeStudent("x", "x").attendance,
				attendedDenominator: 2,
				presentCount: 0,
				lateCount: 0,
				attendanceRate: 0,
			},
			assignments: {
				...makeStudent("x", "x").assignments,
				dueCount: 0,
				submittedCount: 0,
			},
			objectiveQuiz: {
				...makeStudent("x", "x").objectiveQuiz,
				totalQuestions: 10,
				correctCount: 7,
				accuracyRate: 70,
			},
		});
		const bars = buildStudentCardMiniBars(activeZero);
		expect(bars.attendance?.isZeroActual).toBe(true);
		expect(bars.attendance?.barClass).toBe("bg-destructive");
		expect(bars.attendance?.ariaValueNow).toBe(0);
		expect(bars.attendance?.ariaLabel).toContain("Lê Văn Không");
		expect(bars.assignments).toBeNull();
		expect(bars.quiz?.tone).toBe("watch");
		expect(bars.quiz?.barClass).toBe("bg-warn");
		expect(bars.quiz?.displayValue).toBe("70%");

		const inactive = makeStudent("st-in", "Phạm Im Lặng", {
			group: "inactive",
		});
		expect(buildStudentCardMiniBars(inactive)).toEqual({
			attendance: null,
			assignments: null,
			quiz: null,
		});
	});
});
