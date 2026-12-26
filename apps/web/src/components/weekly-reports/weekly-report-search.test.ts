import type { WeeklyReportStudentItem } from "@teacher-os/api/weekly-student-report-contracts";
import { describe, expect, it } from "vitest";
import {
	countActiveWeeklyReportFilters,
	extractActiveClassOptions,
	filterWeeklyReportStudents,
	formatNextSaturdayRunLabel,
	formatPartialWeekCutoff,
	formatShortPeriodRange,
	formatTimeSlotValue,
	formatVietnamDateTime,
	formatWeeklyReportPeriod,
	formatWeeklyReportRunError,
	getStudentInitials,
	parseTimeSlotValue,
	parseWeeklyReportSearch,
	resolveWeeklyReportFilterState,
	serializeWeeklyReportSearch,
	validateWeeklyReportEmailDraft,
	WEEKLY_REPORT_SEND_HOUR_OPTIONS,
} from "./weekly-report-search";

function studentFixture(
	overrides: Partial<WeeklyReportStudentItem>,
): WeeklyReportStudentItem {
	return {
		studentId: "st-1",
		studentName: "Nguyễn Minh An",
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
			dueCount: 2,
			submittedCount: 2,
			submittedLateCount: 0,
			overdueUnsubmittedCount: 0,
			homeworkDueCount: 2,
			homeworkSubmittedCount: 2,
			studyPackDueCount: 0,
			studyPackSubmittedCount: 0,
		},
		attempts: {
			totalSubmitted: 2,
			assignmentSubmitted: 2,
			practiceSubmitted: 0,
			pendingGradingCount: 0,
			gradedInPeriodCount: 0,
			recentGrades: [],
			extraGradedCount: 0,
		},
		objectiveQuiz: {
			totalQuestions: 0,
			correctCount: 0,
			wrongCount: 0,
			skippedCount: 0,
			incorrectCount: 0,
			accuracyRate: null,
			errorRate: null,
			hasUrgentQuestionType: false,
			topWeakestTypes: [],
		},
		vocab: {
			totalReviews: 0,
			goodReviews: 0,
			newWordsLearned: 0,
			uniqueCards: 0,
			totalDurationMs: 0,
			retentionRate: null,
		},
		...overrides,
	};
}

describe("weekly-report-search helpers", () => {
	it("parses and serializes weekly report URL search params cleanly", () => {
		expect(
			parseWeeklyReportSearch({
				tab: "weekly-report",
				filter: "attention",
				classId: "  cl-2  ",
				q: "  Minh An ",
				historyPage: "3",
				period: "7d",
			}),
		).toEqual({
			tab: "weekly-report",
			filter: "attention",
			classId: "cl-2",
			q: "Minh An",
			historyPage: 3,
		});

		expect(
			parseWeeklyReportSearch({
				tab: "weekly-report",
				filter: "all",
				classId: "   ",
				q: "a".repeat(101),
				historyPage: 1,
			}),
		).toEqual({ tab: "weekly-report" });

		expect(
			parseWeeklyReportSearch({
				tab: "weekly-report",
				historyPage: "abc",
			}),
		).toEqual({ tab: "weekly-report" });

		expect(
			resolveWeeklyReportFilterState({ tab: "weekly-report", historyPage: 2 }),
		).toEqual({
			filter: "all",
			classId: "",
			q: "",
			historyPage: 2,
		});

		expect(
			serializeWeeklyReportSearch({
				filter: "all",
				classId: "  ",
				q: "",
				historyPage: 1,
			}),
		).toEqual({ tab: "weekly-report" });

		expect(
			serializeWeeklyReportSearch({
				filter: "attention",
				classId: "cl-1",
				q: "Hà",
				historyPage: 4,
			}),
		).toEqual({
			tab: "weekly-report",
			filter: "attention",
			classId: "cl-1",
			q: "Hà",
			historyPage: 4,
		});

		expect(
			countActiveWeeklyReportFilters({
				filter: "attention",
				classId: "cl-1",
				q: "   ",
			}),
		).toBe(2);
	});

	it("handles time slots and hour options 08:00..22:00", () => {
		expect(WEEKLY_REPORT_SEND_HOUR_OPTIONS).toHaveLength(15);
		expect(WEEKLY_REPORT_SEND_HOUR_OPTIONS[0]?.value).toBe("08:00");
		expect(WEEKLY_REPORT_SEND_HOUR_OPTIONS[14]?.value).toBe("22:00");
		expect(
			WEEKLY_REPORT_SEND_HOUR_OPTIONS.find((o) => o.hour === 18)?.label,
		).toBe("18:00 (Khuyến nghị)");

		expect(formatTimeSlotValue(7, 30)).toBe("07:30");
		expect(parseTimeSlotValue("18:00")).toEqual({
			sendHourVn: 18,
			sendMinuteVn: 0,
		});
		expect(parseTimeSlotValue("07:30")).toEqual({
			sendHourVn: 7,
			sendMinuteVn: 30,
		});
		expect(parseTimeSlotValue("25:00")).toBeNull();
		expect(parseTimeSlotValue("18:15")).toBeNull();
	});

	it("validates email drafts including control chars and missing fallback", () => {
		expect(
			validateWeeklyReportEmailDraft("  Teacher@Example.com  ", {
				enabled: true,
				fallbackEmail: null,
			}),
		).toEqual({ ok: true, normalized: "teacher@example.com" });

		expect(
			validateWeeklyReportEmailDraft("   ", {
				enabled: true,
				fallbackEmail: "owner@example.com",
			}),
		).toEqual({ ok: true, normalized: null });

		expect(
			validateWeeklyReportEmailDraft("", {
				enabled: false,
				fallbackEmail: null,
			}),
		).toEqual({ ok: true, normalized: null });

		expect(
			validateWeeklyReportEmailDraft("", {
				enabled: true,
				fallbackEmail: null,
			}).ok,
		).toBe(false);

		expect(
			validateWeeklyReportEmailDraft("teacher@example.com\nInjected", {
				enabled: true,
				fallbackEmail: null,
			}).ok,
		).toBe(false);

		expect(
			validateWeeklyReportEmailDraft("bad email", {
				enabled: true,
				fallbackEmail: null,
			}).ok,
		).toBe(false);
	});

	it("formats Vietnam timestamps and period labels", () => {
		expect(
			formatWeeklyReportPeriod({
				weekStartISO: "2026-12-21",
				weekEndISO: "2026-12-26",
			}),
		).toBe("T2 21/12 – T7 26/12/2026 · Giờ VN");

		expect(formatShortPeriodRange("2026-12-21", "2026-12-26")).toBe(
			"21/12 – 26/12/2026",
		);
		expect(formatPartialWeekCutoff("2026-12-21T11:30:00.000Z")).toBe(
			"Tạm tính đến 18:30 21/12 (giờ VN)",
		);
		expect(formatVietnamDateTime("2026-12-26T11:00:00.000Z")).toBe(
			"26/12/2026 18:00",
		);
		expect(formatVietnamDateTime(null)).toBe("—");
		expect(formatNextSaturdayRunLabel("2026-12-26T11:00:00.000Z")).toBe(
			"Thứ 7, 26/12/2026 lúc 18:00 (giờ VN)",
		);
	});

	it("extracts active classes and filters students with Vietnamese diacritics", () => {
		const students = [
			studentFixture({
				studentId: "st-1",
				studentName: "Nguyễn Minh An",
				group: "attention",
				classes: [
					{ classId: "cl-b", className: "IELTS 6.5", classType: "ielts" },
				],
			}),
			studentFixture({
				studentId: "st-2",
				studentName: "Đặng Thu Hà",
				group: "stable",
				classes: [
					{ classId: "cl-a", className: "Foundation", classType: "ielts" },
					{ classId: "cl-b", className: "IELTS 6.5", classType: "ielts" },
				],
			}),
		];

		expect(extractActiveClassOptions(students)).toEqual([
			{ classId: "cl-a", className: "Foundation" },
			{ classId: "cl-b", className: "IELTS 6.5" },
		]);

		expect(
			filterWeeklyReportStudents(students, {
				filter: "attention",
				classId: "",
				q: "",
			}).map((s) => s.studentId),
		).toEqual(["st-1"]);

		expect(
			filterWeeklyReportStudents(students, {
				filter: "all",
				classId: "cl-a",
				q: "dang thu ha",
			}).map((s) => s.studentId),
		).toEqual(["st-2"]);

		expect(getStudentInitials("Nguyễn Minh An")).toBe("MA");
		expect(getStudentInitials("An")).toBe("AN");
	});

	it("truncates run errors to 80 chars while preserving full text", () => {
		expect(formatWeeklyReportRunError(null)).toBeNull();
		expect(formatWeeklyReportRunError("   ")).toBeNull();
		const longError = "E".repeat(120);
		const formatted = formatWeeklyReportRunError(longError);
		expect(formatted?.shortText).toBe(`${"E".repeat(80)}…`);
		expect(formatted?.fullText).toBe(longError);
	});
});
