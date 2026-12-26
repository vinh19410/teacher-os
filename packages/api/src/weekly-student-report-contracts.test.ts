import { describe, expect, test } from "vitest";
import {
	clampEmailPct,
	computeEmailSegmentWidths,
	computeNextSaturdayScheduledAtIso,
	createEmptyWeeklyReportSummary,
	evaluateStudentWeeklyAttention,
	isVietnamSaturday,
	isWithinSaturdayCronWindow,
	resolveVietnamWallClock,
	resolveWeeklyReportWindow,
	sortWeeklyReportStudents,
	WEEKLY_REPORT_EMAIL_TOP_WEAKEST_TYPES_MAX,
	WEEKLY_REPORT_ERROR_CODES,
	WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX,
	type WeeklyReportStudentItem,
	type WeeklyReportStudentMetricsInput,
	weeklyReportConfigUpdateSchema,
	weeklyReportEmailSchema,
	weeklyReportPreviewQuerySchema,
	weeklyReportRunsQuerySchema,
	weeklyReportSendNowBodySchema,
} from "./weekly-student-report-contracts";

function makeMetrics(
	overrides: Partial<{
		attendance: Partial<WeeklyReportStudentMetricsInput["attendance"]>;
		assignments: Partial<WeeklyReportStudentMetricsInput["assignments"]>;
		attempts: Partial<WeeklyReportStudentMetricsInput["attempts"]>;
		objectiveQuiz: Partial<WeeklyReportStudentMetricsInput["objectiveQuiz"]>;
		vocab: Partial<WeeklyReportStudentMetricsInput["vocab"]>;
	}> = {},
): WeeklyReportStudentMetricsInput {
	return {
		attendance: {
			unexcusedCount: 0,
			excusedCount: 0,
			excusedShiftCount: 0,
			lateCount: 0,
			scheduledCount: 0,
			...overrides.attendance,
		},
		assignments: {
			dueCount: 0,
			overdueUnsubmittedCount: 0,
			...overrides.assignments,
		},
		attempts: {
			totalSubmitted: 0,
			gradedInPeriodCount: 0,
			pendingGradingCount: 0,
			...overrides.attempts,
		},
		objectiveQuiz: {
			totalQuestions: 0,
			errorRate: null,
			hasUrgentQuestionType: false,
			...overrides.objectiveQuiz,
		},
		vocab: {
			totalReviews: 0,
			...overrides.vocab,
		},
	};
}

function makeStudentItem(
	id: string,
	name: string,
	overrides: Partial<{
		attendance: Partial<WeeklyReportStudentItem["attendance"]>;
		assignments: Partial<WeeklyReportStudentItem["assignments"]>;
		attempts: Partial<WeeklyReportStudentItem["attempts"]>;
		objectiveQuiz: Partial<WeeklyReportStudentItem["objectiveQuiz"]>;
		vocab: Partial<WeeklyReportStudentItem["vocab"]>;
	}> = {},
): WeeklyReportStudentItem {
	const attendance: WeeklyReportStudentItem["attendance"] = {
		presentCount: 0,
		lateCount: 0,
		excusedCount: 0,
		excusedShiftCount: 0,
		unexcusedCount: 0,
		unmarkedCount: 0,
		upcomingRemainingCount: 0,
		attendedDenominator: 0,
		scheduledCount: 0,
		attendanceRate: null,
		notes: [],
		...overrides.attendance,
	};
	const assignments: WeeklyReportStudentItem["assignments"] = {
		dueCount: 0,
		submittedCount: 0,
		submittedLateCount: 0,
		overdueUnsubmittedCount: 0,
		homeworkDueCount: 0,
		homeworkSubmittedCount: 0,
		studyPackDueCount: 0,
		studyPackSubmittedCount: 0,
		...overrides.assignments,
	};
	const attempts: WeeklyReportStudentItem["attempts"] = {
		totalSubmitted: 0,
		assignmentSubmitted: 0,
		practiceSubmitted: 0,
		pendingGradingCount: 0,
		gradedInPeriodCount: 0,
		recentGrades: [],
		extraGradedCount: 0,
		...overrides.attempts,
	};
	const objectiveQuiz: WeeklyReportStudentItem["objectiveQuiz"] = {
		totalQuestions: 0,
		correctCount: 0,
		wrongCount: 0,
		skippedCount: 0,
		incorrectCount: 0,
		accuracyRate: null,
		errorRate: null,
		hasUrgentQuestionType: false,
		topWeakestTypes: [],
		...overrides.objectiveQuiz,
	};
	const vocab: WeeklyReportStudentItem["vocab"] = {
		totalReviews: 0,
		goodReviews: 0,
		newWordsLearned: 0,
		uniqueCards: 0,
		totalDurationMs: 0,
		retentionRate: null,
		...overrides.vocab,
	};
	const evalRes = evaluateStudentWeeklyAttention({
		attendance,
		assignments,
		attempts,
		objectiveQuiz,
		vocab,
	});
	return {
		studentId: id,
		studentName: name,
		classes: [{ classId: "c1", className: "IELTS 6.0", classType: "ielts" }],
		group: evalRes.group,
		attentionSeverity: evalRes.severity,
		attentionReasons: evalRes.reasons,
		attendance,
		assignments,
		attempts,
		objectiveQuiz,
		vocab,
	};
}

describe("weeklyReport Zod schemas", () => {
	test("validates and normalizes recipient email, rejecting control chars and BiDi", () => {
		expect(weeklyReportEmailSchema.parse("  Teacher@Example.COM  ")).toBe(
			"teacher@example.com",
		);
		for (const bad of [
			"",
			"   ",
			"not-an-email",
			"a@b.c",
			"a b@example.com",
			"teacher@example.com\r\nBcc: evil@example.com",
			"teacher@example.com\n",
			"teacher\u0000@example.com",
			"teacher\u202e@example.com",
			`${"a".repeat(250)}@example.com`,
		]) {
			expect(weeklyReportEmailSchema.safeParse(bad).success, bad).toBe(false);
		}
	});

	test("configUpdateSchema enforces strict digest mode, hour 0..23, and 10-min slot", () => {
		expect(
			weeklyReportConfigUpdateSchema.parse({
				enabled: true,
				recipientEmail: "OWNER@Example.com",
				sendHourVn: 18,
				sendMinuteVn: 0,
			}),
		).toEqual({
			enabled: true,
			recipientEmail: "owner@example.com",
			sendHourVn: 18,
			sendMinuteVn: 0,
			deliveryMode: "digest",
		});

		expect(
			weeklyReportConfigUpdateSchema.safeParse({
				enabled: true,
				recipientEmail: null,
				sendHourVn: 18,
				sendMinuteVn: 0,
				deliveryMode: "by_class",
			}).success,
		).toBe(false);
		expect(
			weeklyReportConfigUpdateSchema.safeParse({
				enabled: true,
				recipientEmail: null,
				sendHourVn: 24,
				sendMinuteVn: 0,
				deliveryMode: "digest",
			}).success,
		).toBe(false);
		expect(
			weeklyReportConfigUpdateSchema.safeParse({
				enabled: true,
				recipientEmail: null,
				sendHourVn: 18,
				sendMinuteVn: 15,
				deliveryMode: "digest",
			}).success,
		).toBe(false);
		expect(
			weeklyReportConfigUpdateSchema.safeParse({
				enabled: true,
				recipientEmail: null,
				sendHourVn: 18,
				sendMinuteVn: 0,
				deliveryMode: "digest",
				extra: true,
			}).success,
		).toBe(false);
	});

	test("sendNowBodySchema is strict and forbids recipientEmail override", () => {
		expect(weeklyReportSendNowBodySchema.parse({})).toEqual({});
		expect(
			weeklyReportSendNowBodySchema.parse({
				weekStart: "2026-12-14",
				deliveryMode: "digest",
			}),
		).toEqual({ weekStart: "2026-12-14", deliveryMode: "digest" });
		expect(
			weeklyReportSendNowBodySchema.safeParse({
				recipientEmail: "evil@example.com",
			}).success,
		).toBe(false);
	});

	test("previewQuerySchema and runsQuerySchema parse flags and pagination defaults", () => {
		expect(
			weeklyReportPreviewQuerySchema.parse({ includeHtml: "1" }),
		).toMatchObject({ includeHtml: true });
		expect(
			weeklyReportPreviewQuerySchema.parse({ includeHtml: "0" }),
		).toMatchObject({ includeHtml: false });
		expect(weeklyReportRunsQuerySchema.parse({})).toEqual({ page: 1 });
		expect(
			weeklyReportRunsQuerySchema.parse({
				page: "3",
				status: "partial_failed",
				triggerSource: "cron",
			}),
		).toEqual({ page: 3, status: "partial_failed", triggerSource: "cron" });
	});
});

describe("Vietnam wall clock and Saturday cron window", () => {
	test("handles UTC <-> VN midnight boundaries with hourCycle h23", () => {
		const friLateVn = new Date("2026-12-18T16:59:59.000Z"); // Fri 23:59:59 VN
		expect(resolveVietnamWallClock(friLateVn)).toMatchObject({
			dateISO: "2026-12-18",
			weekday: 5,
			hour: 23,
			minute: 59,
			slotMinute: 50,
		});
		expect(isVietnamSaturday(friLateVn)).toBe(false);

		const satMidnightVn = new Date("2026-12-18T17:00:00.000Z"); // Sat 00:00:00 VN
		expect(resolveVietnamWallClock(satMidnightVn)).toMatchObject({
			dateISO: "2026-12-19",
			weekday: 6,
			hour: 0,
			minute: 0,
			slotMinute: 0,
			minutesOfDay: 0,
		});
		expect(isVietnamSaturday(satMidnightVn)).toBe(true);

		const sunMidnightVn = new Date("2026-12-19T17:00:00.000Z"); // Sun 00:00:00 VN
		expect(resolveVietnamWallClock(sunMidnightVn)).toMatchObject({
			dateISO: "2026-12-20",
			weekday: 0,
			hour: 0,
			minute: 0,
		});
		expect(isVietnamSaturday(sunMidnightVn)).toBe(false);
	});

	test("applies 30-minute tolerance window on Saturday only", () => {
		// Sat 2026-12-19 18:00 VN = 11:00Z
		expect(
			isWithinSaturdayCronWindow(new Date("2026-12-19T10:59:00.000Z"), 18, 0),
		).toBe(false);
		expect(
			isWithinSaturdayCronWindow(new Date("2026-12-19T11:00:00.000Z"), 18, 0),
		).toBe(true);
		expect(
			isWithinSaturdayCronWindow(new Date("2026-12-19T11:29:00.000Z"), 18, 0),
		).toBe(true);
		expect(
			isWithinSaturdayCronWindow(new Date("2026-12-19T11:30:00.000Z"), 18, 0),
		).toBe(false);
		// Cross-hour window: 17:50 VN checked at 18:10 VN (diff = 20m < 30m)
		expect(
			isWithinSaturdayCronWindow(new Date("2026-12-19T11:10:00.000Z"), 17, 50),
		).toBe(true);
		// Non-Saturday
		expect(
			isWithinSaturdayCronWindow(new Date("2026-12-18T11:00:00.000Z"), 18, 0),
		).toBe(false);
	});
});

describe("resolveWeeklyReportWindow (R-03)", () => {
	test("handles Mon-Fri partial, Sat complete, Sun full week, past week, and invalid/future week", () => {
		// Wed 2026-12-16 14:00 VN = 07:00Z
		const wed = resolveWeeklyReportWindow({
			now: new Date("2026-12-16T07:00:00.000Z"),
			triggerSource: "preview",
		});
		expect(wed.ok).toBe(true);
		if (wed.ok) {
			expect(wed.window.weekStartISO).toBe("2026-12-14");
			expect(wed.window.weekEndISO).toBe("2026-12-19");
			expect(wed.window.effectiveEndDateISO).toBe("2026-12-16");
			expect(wed.window.isPartialWeek).toBe(true);
			expect(wed.window.periodStartAt.toISOString()).toBe(
				"2026-12-13T17:00:00.000Z",
			);
			expect(wed.window.periodEndAt.toISOString()).toBe(
				"2026-12-16T07:00:00.000Z",
			);
		}

		// Sat 2026-12-19 18:00 VN = 11:00Z
		const sat = resolveWeeklyReportWindow({
			now: new Date("2026-12-19T11:00:00.000Z"),
			triggerSource: "cron",
		});
		expect(sat.ok).toBe(true);
		if (sat.ok) {
			expect(sat.window.isPartialWeek).toBe(false);
			expect(sat.window.periodEndAt.toISOString()).toBe(
				"2026-12-19T11:00:00.000Z",
			);
		}

		// Sun 2026-12-20 10:00 VN = 03:00Z -> [Mon 00:00, Sun 00:00) VN
		const sun = resolveWeeklyReportWindow({
			now: new Date("2026-12-20T03:00:00.000Z"),
			triggerSource: "manual",
		});
		expect(sun.ok).toBe(true);
		if (sun.ok) {
			expect(sun.window.weekStartISO).toBe("2026-12-14");
			expect(sun.window.weekEndISO).toBe("2026-12-19");
			expect(sun.window.isPartialWeek).toBe(false);
			expect(sun.window.periodEndAt.toISOString()).toBe(
				"2026-12-19T17:00:00.000Z",
			);
		}

		// Past week passed as Wednesday normalizes to Monday 2026-12-07
		const past = resolveWeeklyReportWindow({
			now: new Date("2026-12-20T03:00:00.000Z"),
			weekStartISO: "2026-12-09",
		});
		expect(past.ok).toBe(true);
		if (past.ok) {
			expect(past.window.weekStartISO).toBe("2026-12-07");
			expect(past.window.weekEndISO).toBe("2026-12-12");
			expect(past.window.isPartialWeek).toBe(false);
			expect(past.window.periodEndAt.toISOString()).toBe(
				"2026-12-12T17:00:00.000Z",
			);
		}

		// Future week rejected
		const future = resolveWeeklyReportWindow({
			now: new Date("2026-12-20T03:00:00.000Z"),
			weekStartISO: "2026-12-21",
		});
		expect(future).toMatchObject({
			ok: false,
			code: WEEKLY_REPORT_ERROR_CODES.INVALID_WEEK_RANGE,
		});

		// Invalid calendar date rejected
		const invalid = resolveWeeklyReportWindow({
			now: new Date("2026-12-20T03:00:00.000Z"),
			weekStartISO: "2026-02-31",
		});
		expect(invalid).toMatchObject({
			ok: false,
			code: WEEKLY_REPORT_ERROR_CODES.INVALID_WEEK_RANGE,
		});
	});
});

describe("computeNextSaturdayScheduledAtIso", () => {
	test("returns null when disabled and picks current or next Saturday accurately", () => {
		expect(
			computeNextSaturdayScheduledAtIso({
				now: new Date("2026-12-16T07:00:00.000Z"),
				enabled: false,
				sendHourVn: 18,
				sendMinuteVn: 0,
			}),
		).toBeNull();

		// Wed -> this Saturday 18:00 VN (11:00Z)
		expect(
			computeNextSaturdayScheduledAtIso({
				now: new Date("2026-12-16T07:00:00.000Z"),
				enabled: true,
				sendHourVn: 18,
				sendMinuteVn: 0,
			}),
		).toBe("2026-12-19T11:00:00.000Z");

		// Sat before 18:00 VN, not sent yet -> this Sat
		expect(
			computeNextSaturdayScheduledAtIso({
				now: new Date("2026-12-19T10:30:00.000Z"),
				enabled: true,
				sendHourVn: 18,
				sendMinuteVn: 0,
			}),
		).toBe("2026-12-19T11:00:00.000Z");

		// Sat before 18:00 VN, already sent this week -> next Sat
		expect(
			computeNextSaturdayScheduledAtIso({
				now: new Date("2026-12-19T10:30:00.000Z"),
				enabled: true,
				sendHourVn: 18,
				sendMinuteVn: 0,
				alreadySentThisWeek: true,
			}),
		).toBe("2026-12-26T11:00:00.000Z");

		// Sun -> next Sat 2026-12-26
		expect(
			computeNextSaturdayScheduledAtIso({
				now: new Date("2026-12-20T03:00:00.000Z"),
				enabled: true,
				sendHourVn: 18,
				sendMinuteVn: 0,
			}),
		).toBe("2026-12-26T11:00:00.000Z");
	});
});

describe("evaluateStudentWeeklyAttention & sortWeeklyReportStudents (R-05)", () => {
	test("triggers all 5 attention conditions with exact severities", () => {
		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({ attendance: { unexcusedCount: 1, scheduledCount: 1 } }),
			),
		).toMatchObject({
			group: "attention",
			severity: "urgent",
			reasons: [{ code: "unexcused_absence", severity: "urgent" }],
		});

		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					assignments: { dueCount: 1, overdueUnsubmittedCount: 1 },
				}),
			),
		).toMatchObject({
			group: "attention",
			severity: "watch",
			reasons: [{ code: "overdue_assignments", severity: "watch" }],
		});

		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					assignments: { dueCount: 2, overdueUnsubmittedCount: 2 },
				}),
			),
		).toMatchObject({
			group: "attention",
			severity: "urgent",
			reasons: [{ code: "overdue_assignments", severity: "urgent" }],
		});

		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					attendance: {
						excusedCount: 1,
						excusedShiftCount: 1,
						scheduledCount: 2,
					},
				}),
			),
		).toMatchObject({
			group: "attention",
			severity: "watch",
			reasons: [{ code: "high_absence", severity: "watch" }],
		});

		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({ attendance: { lateCount: 2, scheduledCount: 2 } }),
			),
		).toMatchObject({
			group: "attention",
			severity: "watch",
			reasons: [{ code: "frequent_late", severity: "watch" }],
		});

		// Low accuracy >= 35% with >= 5 questions -> watch; >= 40% -> urgent
		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					attempts: { totalSubmitted: 1 },
					objectiveQuiz: { totalQuestions: 10, errorRate: 35 },
				}),
			),
		).toMatchObject({
			group: "attention",
			severity: "watch",
			reasons: [{ code: "low_accuracy", severity: "watch" }],
		});

		// PR #1325 urgent question type triggers urgent even when overall errorRate < 35%
		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					attempts: { totalSubmitted: 1 },
					objectiveQuiz: {
						totalQuestions: 20,
						errorRate: 25,
						hasUrgentQuestionType: true,
					},
				}),
			),
		).toMatchObject({
			group: "attention",
			severity: "urgent",
			reasons: [{ code: "low_accuracy", severity: "urgent" }],
		});

		// Fewer than 5 questions does not trigger low_accuracy
		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					attempts: { totalSubmitted: 1 },
					objectiveQuiz: { totalQuestions: 4, errorRate: 100 },
				}),
			),
		).toMatchObject({ group: "stable", severity: null, reasons: [] });
	});

	test("never triggers attention for pendingGradingCount > 0 and separates inactive vs stable", () => {
		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({
					attempts: {
						totalSubmitted: 1,
						pendingGradingCount: 1,
					},
				}),
			),
		).toMatchObject({ group: "stable", severity: null, reasons: [] });

		expect(evaluateStudentWeeklyAttention(makeMetrics())).toMatchObject({
			group: "inactive",
			severity: null,
			reasons: [],
		});

		expect(
			evaluateStudentWeeklyAttention(
				makeMetrics({ vocab: { totalReviews: 3 } }),
			),
		).toMatchObject({ group: "stable", severity: null, reasons: [] });
	});

	test("sorts deterministically across groups and attention tie-breakers", () => {
		const inactiveB = makeStudentItem("i2", "Zoe");
		const inactiveA = makeStudentItem("i1", "An");
		const stableB = makeStudentItem("s2", "Dũng", {
			vocab: { totalReviews: 2 },
		});
		const stableA = makeStudentItem("s1", "Bình", {
			vocab: { totalReviews: 2 },
		});
		const watchOne = makeStudentItem("w1", "Cường", {
			assignments: { dueCount: 1, overdueUnsubmittedCount: 1 },
		});
		const urgentOneUnexcused = makeStudentItem("u1", "Huy", {
			attendance: { unexcusedCount: 1, scheduledCount: 1 },
		});
		const urgentOneOverdue = makeStudentItem("u2", "Ánh", {
			assignments: { dueCount: 2, overdueUnsubmittedCount: 2 },
		});
		const urgentTwoReasons = makeStudentItem("u3", "Khoa", {
			attendance: { unexcusedCount: 1, scheduledCount: 1 },
			assignments: { dueCount: 2, overdueUnsubmittedCount: 2 },
		});

		const sorted = sortWeeklyReportStudents([
			inactiveB,
			stableB,
			watchOne,
			urgentOneOverdue,
			inactiveA,
			urgentTwoReasons,
			stableA,
			urgentOneUnexcused,
		]);

		expect(sorted.map((s) => s.studentId)).toEqual([
			"u3", // urgent, 2 reasons
			"u1", // urgent, 1 reason, unexcused
			"u2", // urgent, 1 reason, overdue
			"w1", // watch
			"s1", // stable, Bình
			"s2", // stable, Dũng
			"i1", // inactive, An
			"i2", // inactive, Zoe
		]);
	});
});

describe("weekly report chart contract helpers", () => {
	test("exports org (6) and email (5) top weakest types limits", () => {
		expect(WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX).toBe(6);
		expect(WEEKLY_REPORT_EMAIL_TOP_WEAKEST_TYPES_MAX).toBe(5);
	});

	test("createEmptyWeeklyReportSummary returns all 27 fields with isolated array", () => {
		const a = createEmptyWeeklyReportSummary();
		const b = createEmptyWeeklyReportSummary();
		expect(Object.keys(a)).toHaveLength(27);
		expect(a).toEqual({
			totalStudents: 0,
			attentionCount: 0,
			urgentCount: 0,
			watchCount: 0,
			stableCount: 0,
			inactiveCount: 0,
			totalSessionsAttendedDenominator: 0,
			totalSessionsPresentOrLate: 0,
			totalSessionsLate: 0,
			totalSessionsAbsent: 0,
			totalSessionsUnexcused: 0,
			overallAttendanceRate: null,
			totalAssignmentsDue: 0,
			totalAssignmentsSubmitted: 0,
			totalAssignmentsOverdue: 0,
			overallCompletionRate: null,
			totalAttemptsSubmitted: 0,
			totalPendingGrading: 0,
			totalVocabReviews: 0,
			totalQuizQuestions: 0,
			totalQuizCorrect: 0,
			totalQuizWrong: 0,
			totalQuizSkipped: 0,
			overallQuizAccuracyRate: null,
			totalVocabGoodReviews: 0,
			overallVocabRetentionRate: null,
			topWeakestTypes: [],
		});
		expect(a.topWeakestTypes).not.toBe(b.topWeakestTypes);
	});

	test("clampEmailPct handles non-finite, negative, decimal, and overflow values", () => {
		expect(clampEmailPct(Number.NaN)).toBe(0);
		expect(clampEmailPct(Number.POSITIVE_INFINITY)).toBe(0);
		expect(clampEmailPct(Number.NEGATIVE_INFINITY)).toBe(0);
		expect(clampEmailPct(-5)).toBe(0);
		expect(Object.is(clampEmailPct(-0), 0)).toBe(true);
		expect(clampEmailPct(0)).toBe(0);
		expect(clampEmailPct(46.7)).toBe(47);
		expect(clampEmailPct(99.4)).toBe(99);
		expect(clampEmailPct(100)).toBe(100);
		expect(clampEmailPct(150)).toBe(100);
	});

	test("computeEmailSegmentWidths preserves zero, 1% floor, and sum=100 invariants", () => {
		expect(computeEmailSegmentWidths([])).toEqual([]);
		expect(computeEmailSegmentWidths([0, 0, 0, 0])).toEqual([0, 0, 0, 0]);
		expect(
			computeEmailSegmentWidths([Number.NaN, -3, Number.POSITIVE_INFINITY, 0]),
		).toEqual([0, 0, 0, 0]);
		expect(computeEmailSegmentWidths([0, 0, 7, 0])).toEqual([0, 0, 100, 0]);

		// Tiny positive gets at least 1%; argmax absorbs negative rounding delta
		const tiny = computeEmailSegmentWidths([1, 1000, 1]);
		expect(tiny).toEqual([1, 98, 1]);
		expect(tiny.reduce((a, b) => a + b, 0)).toBe(100);

		// Positive rounding delta absorbed into argmax (1/3 each -> 33,33,33 -> +1 at first argmax)
		const thirds = computeEmailSegmentWidths([1, 1, 1]);
		expect(thirds).toEqual([34, 33, 33]);
		expect(thirds.reduce((a, b) => a + b, 0)).toBe(100);

		// Negative delta spillover beyond argmax reduces next largest > 1 entries
		const manySmall = computeEmailSegmentWidths([2, 2, 2, 10]);
		expect(manySmall.every((w) => w >= 1)).toBe(true);
		expect(manySmall.reduce((a, b) => a + b, 0)).toBe(100);

		// Real mixed distribution with NaN/negative sanitized to 0
		const mixed = computeEmailSegmentWidths([2, Number.NaN, 18, -1, 3]);
		expect(mixed[1]).toBe(0);
		expect(mixed[3]).toBe(0);
		expect(mixed.reduce((a, b) => a + b, 0)).toBe(100);
	});
});
