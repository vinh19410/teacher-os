import { describe, expect, test } from "vitest";
import {
	classifyQuestionTypePriority,
	compareQuestionTypeStatItems,
	computeAccuracyErrorRates,
} from "./question-type-stats-contracts";
import {
	clampEmailPct as contractClampEmailPct,
	computeEmailSegmentWidths as contractComputeEmailSegmentWidths,
	createEmptyWeeklyReportSummary,
	evaluateStudentWeeklyAttention,
	GMAIL_CLIP_HARD_CEILING_BYTES,
	GMAIL_CLIP_TARGET_HTML_BYTES,
	sortWeeklyReportStudents,
	WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX,
	type WeeklyReportStudentItem,
	type WeeklyReportSummary,
	type WeeklyReportWeakQuestionType,
	type WeeklyReportWindowDto,
} from "./weekly-student-report-contracts";
import {
	buildWeeklyStudentReportEmails,
	clampEmailPct,
	computeEmailSegmentWidths,
	renderAsciiBar,
	renderOrgWeakTypesChartHtml,
	renderStatusDistributionBarHtml,
	renderStudentMiniBarsHtml,
	renderSummaryChartsHtml,
	renderWeeklyMetricsBarsHtml,
	renderWeeklyStudentReportFixedBatch,
	utf8ByteLength,
} from "./weekly-student-report-email";

const SAMPLE_WINDOW: WeeklyReportWindowDto = {
	weekStartISO: "2026-12-14",
	weekEndISO: "2026-12-19",
	effectiveEndDateISO: "2026-12-19",
	periodStartAt: "2026-12-13T17:00:00.000Z",
	periodEndAt: "2026-12-19T11:00:00.000Z",
	isPartialWeek: false,
};

function makeLongStudent(index: number): WeeklyReportStudentItem {
	const isUrgent = index < 10;
	const isInactive = index >= 100;
	const attendance: WeeklyReportStudentItem["attendance"] = isInactive
		? {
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
			}
		: {
				presentCount: 2,
				lateCount: 1,
				excusedCount: 0,
				excusedShiftCount: 1,
				unexcusedCount: isUrgent ? 1 : 0,
				unmarkedCount: 0,
				upcomingRemainingCount: 0,
				attendedDenominator: isUrgent ? 5 : 4,
				scheduledCount: isUrgent ? 5 : 4,
				attendanceRate: isUrgent ? 60 : 75,
				notes: [
					"Học viên cần củng cố phần True/False/Not Given và chú ý hoàn thành bài đọc trước giờ vào lớp mỗi tuần đúng quy định.",
					"Phụ huynh trao đổi về lịch học bù vào buổi tối thứ năm tuần kế tiếp để đảm bảo đủ số buổi trong khóa hiện tại.",
				],
			};
	const assignments: WeeklyReportStudentItem["assignments"] = isInactive
		? {
				dueCount: 0,
				submittedCount: 0,
				submittedLateCount: 0,
				overdueUnsubmittedCount: 0,
				homeworkDueCount: 0,
				homeworkSubmittedCount: 0,
				studyPackDueCount: 0,
				studyPackSubmittedCount: 0,
			}
		: {
				dueCount: 4,
				submittedCount: isUrgent ? 2 : 4,
				submittedLateCount: 1,
				overdueUnsubmittedCount: isUrgent ? 2 : 0,
				homeworkDueCount: 2,
				homeworkSubmittedCount: isUrgent ? 1 : 2,
				studyPackDueCount: 2,
				studyPackSubmittedCount: isUrgent ? 1 : 2,
			};
	const attempts: WeeklyReportStudentItem["attempts"] = isInactive
		? {
				totalSubmitted: 0,
				assignmentSubmitted: 0,
				practiceSubmitted: 0,
				pendingGradingCount: 0,
				gradedInPeriodCount: 0,
				recentGrades: [],
				extraGradedCount: 0,
			}
		: {
				totalSubmitted: 3,
				assignmentSubmitted: 2,
				practiceSubmitted: 1,
				pendingGradingCount: 1,
				gradedInPeriodCount: 2,
				recentGrades: [
					{
						attemptId: `att-w-${index}`,
						title: "Writing Task 2",
						skill: "writing",
						badge: "Band 6.5",
						gradedAt: "2026-12-18T10:00:00.000Z",
					},
					{
						attemptId: `att-s-${index}`,
						title: "Speaking Part 2",
						skill: "speaking",
						badge: "Band 6.0",
						gradedAt: "2026-12-18T12:00:00.000Z",
					},
				],
				extraGradedCount: 1,
			};
	const objectiveQuiz: WeeklyReportStudentItem["objectiveQuiz"] = isInactive
		? {
				totalQuestions: 0,
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
				incorrectCount: 0,
				accuracyRate: null,
				errorRate: null,
				hasUrgentQuestionType: false,
				topWeakestTypes: [],
			}
		: {
				totalQuestions: 30,
				correctCount: isUrgent ? 14 : 24,
				wrongCount: isUrgent ? 12 : 4,
				skippedCount: isUrgent ? 4 : 2,
				incorrectCount: isUrgent ? 16 : 6,
				accuracyRate: isUrgent ? 46.7 : 80,
				errorRate: isUrgent ? 53.3 : 20,
				hasUrgentQuestionType: isUrgent,
				topWeakestTypes: [
					{
						key: "reading:tfng",
						skill: "reading",
						skillLabel: "Reading",
						questionType: "tfng",
						label: "True/False/Not Given",
						totalQuestions: 10,
						incorrectCount: 6,
						wrongCount: 5,
						skippedCount: 1,
						errorRate: 60,
						priority: "urgent",
					},
					{
						key: "reading:headings",
						skill: "reading",
						skillLabel: "Reading",
						questionType: "headings",
						label: "Matching Headings",
						totalQuestions: 8,
						incorrectCount: 4,
						wrongCount: 3,
						skippedCount: 1,
						errorRate: 50,
						priority: "urgent",
					},
					{
						key: "listening:form",
						skill: "listening",
						skillLabel: "Listening",
						questionType: "form",
						label: "Form Completion",
						totalQuestions: 12,
						incorrectCount: 2,
						wrongCount: 2,
						skippedCount: 0,
						errorRate: 16.7,
						priority: "stable",
					},
				],
			};
	const vocab: WeeklyReportStudentItem["vocab"] = isInactive
		? {
				totalReviews: 0,
				goodReviews: 0,
				newWordsLearned: 0,
				uniqueCards: 0,
				totalDurationMs: 0,
				retentionRate: null,
			}
		: {
				totalReviews: 45,
				goodReviews: 38,
				newWordsLearned: 12,
				uniqueCards: 25,
				totalDurationMs: 600_000,
				retentionRate: 84,
			};
	const evalRes = evaluateStudentWeeklyAttention({
		attendance,
		assignments,
		attempts,
		objectiveQuiz,
		vocab,
	});
	return {
		studentId: `stu-${String(index + 1).padStart(3, "0")}`,
		studentName: `Nguyễn Hoàng Minh Khánh Phương Thảo Anh ${index + 1}`,
		classes: [
			{
				classId: "c1",
				className: "IELTS Intensive Khóa Tối 2-4-6",
				classType: "ielts",
			},
			{
				classId: "c2",
				className: "Luyện Đề Speaking Chuyên Sâu",
				classType: "ielts",
			},
			{
				classId: "c3",
				className: "Grammar & Vocabulary Nâng Cao",
				classType: "ielts",
			},
			{
				classId: "c4",
				className: "Lớp Phụ Đạo Bổ Sung",
				classType: "ielts",
			},
		],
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

function summarize(
	students: readonly WeeklyReportStudentItem[],
): WeeklyReportSummary {
	const attentionCount = students.filter((s) => s.group === "attention").length;
	const urgentCount = students.filter(
		(s) => s.attentionSeverity === "urgent",
	).length;
	const watchCount = students.filter(
		(s) => s.attentionSeverity === "watch",
	).length;
	const stableCount = students.filter((s) => s.group === "stable").length;
	const inactiveCount = students.filter((s) => s.group === "inactive").length;
	const totalQuizQuestions = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.totalQuestions,
		0,
	);
	const totalQuizCorrect = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.correctCount,
		0,
	);
	const totalQuizWrong = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.wrongCount,
		0,
	);
	const totalQuizSkipped = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.skippedCount,
		0,
	);
	const totalVocabReviews = students.reduce(
		(acc, s) => acc + s.vocab.totalReviews,
		0,
	);
	const totalVocabGoodReviews = students.reduce(
		(acc, s) => acc + s.vocab.goodReviews,
		0,
	);
	const weakMap = new Map<string, WeeklyReportWeakQuestionType>();
	for (const s of students) {
		for (const wt of s.objectiveQuiz.topWeakestTypes) {
			const prev = weakMap.get(wt.key);
			if (!prev) {
				weakMap.set(wt.key, { ...wt });
			} else {
				prev.totalQuestions += wt.totalQuestions;
				prev.wrongCount += wt.wrongCount;
				prev.skippedCount += wt.skippedCount;
				prev.incorrectCount = prev.wrongCount + prev.skippedCount;
			}
		}
	}
	const topWeakestTypes = [...weakMap.values()]
		.map((wt) => {
			const correct = Math.max(0, wt.totalQuestions - wt.incorrectCount);
			const rates = computeAccuracyErrorRates(correct, wt.totalQuestions);
			return {
				...wt,
				errorRate: rates.errorRate,
				priority: classifyQuestionTypePriority(
					wt.totalQuestions,
					rates.errorRate,
					wt.incorrectCount,
				),
			};
		})
		.sort((a, b) => compareQuestionTypeStatItems(a, b, "incorrect_desc"))
		.slice(0, WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX);

	return {
		totalStudents: students.length,
		attentionCount,
		urgentCount,
		watchCount,
		stableCount,
		inactiveCount,
		totalSessionsAttendedDenominator: students.reduce(
			(acc, s) => acc + s.attendance.attendedDenominator,
			0,
		),
		totalSessionsPresentOrLate: students.reduce(
			(acc, s) => acc + s.attendance.presentCount + s.attendance.lateCount,
			0,
		),
		totalSessionsLate: students.reduce(
			(acc, s) => acc + s.attendance.lateCount,
			0,
		),
		totalSessionsAbsent: students.reduce(
			(acc, s) =>
				acc +
				s.attendance.excusedCount +
				s.attendance.excusedShiftCount +
				s.attendance.unexcusedCount,
			0,
		),
		totalSessionsUnexcused: students.reduce(
			(acc, s) => acc + s.attendance.unexcusedCount,
			0,
		),
		overallAttendanceRate: 72,
		totalAssignmentsDue: students.reduce(
			(acc, s) => acc + s.assignments.dueCount,
			0,
		),
		totalAssignmentsSubmitted: students.reduce(
			(acc, s) => acc + s.assignments.submittedCount,
			0,
		),
		totalAssignmentsOverdue: students.reduce(
			(acc, s) => acc + s.assignments.overdueUnsubmittedCount,
			0,
		),
		overallCompletionRate: 85,
		totalAttemptsSubmitted: students.reduce(
			(acc, s) => acc + s.attempts.totalSubmitted,
			0,
		),
		totalPendingGrading: students.reduce(
			(acc, s) => acc + s.attempts.pendingGradingCount,
			0,
		),
		totalVocabReviews,
		totalQuizQuestions,
		totalQuizCorrect,
		totalQuizWrong,
		totalQuizSkipped,
		overallQuizAccuracyRate:
			totalQuizQuestions > 0
				? computeAccuracyErrorRates(totalQuizCorrect, totalQuizQuestions)
						.accuracyRate
				: null,
		totalVocabGoodReviews,
		overallVocabRetentionRate:
			totalVocabReviews > 0
				? Math.round((totalVocabGoodReviews / totalVocabReviews) * 100)
				: null,
		topWeakestTypes,
	};
}

describe("buildWeeklyStudentReportEmails", () => {
	test("keeps HTML bytes within Gmail clip ceiling for 1, 15, 40, 60, and 120 students with long Vietnamese text", () => {
		for (const count of [1, 15, 40, 60, 120]) {
			const students = sortWeeklyReportStudents(
				Array.from({ length: count }, (_, idx) => makeLongStudent(idx)),
			);
			const parts = buildWeeklyStudentReportEmails({
				orgName: "Trung tâm Anh ngữ Mẫu",
				recipientEmail: "teacher@example.com",
				appOrigin: "https://lms.example.com/teacher",
				window: SAMPLE_WINDOW,
				summary: summarize(students),
				students,
			});

			expect(parts.length, `count=${count}`).toBeGreaterThanOrEqual(1);
			const allIds = parts.flatMap((p) => p.studentIds);
			expect(allIds.length).toBe(count);
			expect(new Set(allIds).size).toBe(count);

			for (const part of parts) {
				expect(
					utf8ByteLength(part.html),
					`count=${count} p=${part.partIndex}`,
				).toBeLessThanOrEqual(GMAIL_CLIP_HARD_CEILING_BYTES);
				expect(part.htmlBytes).toBe(utf8ByteLength(part.html));
				expect(part.htmlBytes).toBeLessThanOrEqual(
					GMAIL_CLIP_TARGET_HTML_BYTES + 2_000,
				);
				expect(part.html).toContain('<table role="presentation"');
				if (part.partIndex === 1) {
					expect(part.html).toContain('class="chart-card"');
				} else {
					expect(part.html).not.toContain('class="chart-card"');
				}
				if (count <= 40) {
					expect(part.html).toContain('class="cm"');
				} else {
					expect(part.html).not.toContain('class="cm"');
				}
				if (parts.length === 1) {
					expect(part.subject).not.toContain("[Phần");
				} else {
					expect(part.subject).toContain(
						`[Phần ${part.partIndex}/${parts.length}]`,
					);
				}
			}

			// First student in Part 1 must be from attention group (when present)
			if (count >= 1) {
				const firstStudent = students[0];
				if (firstStudent?.group === "attention") {
					expect(parts[0]?.studentIds).toContain(firstStudent.studentId);
				}
			}
		}
	});

	test("escapes XSS, strips header/BiDi injection, hides invalid javascript: links, and respects deep-link routes (R-01)", () => {
		const student = makeLongStudent(0);
		student.studentName = `<script>alert(1)</script> " onclick="alert(2) \u202E\r\nBcc: evil@example.com`;
		student.attendance.notes = [
			"<img src=x onerror=alert(3)> ghi chú \u2066bi-di\u2069",
		];
		student.classes = [
			{
				classId: "c-xss",
				className: "Lớp <b>XSS</b>\r\nInject",
				classType: "ielts",
			},
		];

		// Unsafe origin -> omits all <a> tags
		const unsafeOriginParts = buildWeeklyStudentReportEmails({
			orgName: "Org\r\nBcc: evil@example.com",
			recipientEmail: "teacher@example.com",
			appOrigin: "javascript:alert(1)",
			window: SAMPLE_WINDOW,
			summary: summarize([student]),
			students: [student],
		});
		const unsafeHtml = unsafeOriginParts[0]?.html ?? "";
		expect(unsafeHtml).not.toContain("<script>");
		expect(unsafeHtml).not.toContain("<img src=x");
		expect(unsafeHtml).not.toContain('onclick="alert(2)"');
		expect(unsafeHtml).not.toContain("javascript:alert(1)");
		expect(unsafeHtml).not.toContain("<a ");
		expect(unsafeHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(unsafeOriginParts[0]?.subject).not.toContain("\r");
		expect(unsafeOriginParts[0]?.subject).not.toContain("\n");
		expect(unsafeOriginParts[0]?.text).not.toContain("\u202e");

		// Valid origin -> exact R-01 deep-links and plain-text parity
		const safeParts = buildWeeklyStudentReportEmails({
			orgName: "Trung tâm Mẫu",
			recipientEmail: "teacher@example.com",
			appOrigin: "https://lms.example.com/teacher",
			window: SAMPLE_WINDOW,
			summary: summarize([student]),
			students: [student],
		});
		const html = safeParts[0]?.html ?? "";
		const text = safeParts[0]?.text ?? "";
		expect(html).toContain(
			"https://lms.example.com/teacher/analytics?tab=weekly-report",
		);
		expect(html).toContain(
			"https://lms.example.com/teacher/analytics?period=7d",
		);
		expect(html).toContain("https://lms.example.com/teacher/students/stu-001");
		expect(html).toContain(
			"https://lms.example.com/teacher/students/stu-001?tab=stats&amp;period=7d",
		);
		expect(text).toContain(
			"https://lms.example.com/teacher/analytics?tab=weekly-report",
		);
		expect(text).toContain(
			"https://lms.example.com/teacher/students/stu-001?tab=stats&period=7d",
		);
		expect(text).toContain("teacher@example.com");
	});

	test("hides recipient email from footer when includeRecipientInFooter is false and renders fixed batch for retry", () => {
		const students = [makeLongStudent(0), makeLongStudent(15)];
		const parts = buildWeeklyStudentReportEmails({
			orgName: "Trung tâm Mẫu",
			recipientEmail: "secret-recipient@example.com",
			includeRecipientInFooter: false,
			appOrigin: "https://lms.example.com/teacher",
			window: SAMPLE_WINDOW,
			summary: summarize(students),
			students,
		});
		expect(parts[0]?.html).not.toContain("secret-recipient@example.com");
		expect(parts[0]?.text).not.toContain("secret-recipient@example.com");

		const fixed = renderWeeklyStudentReportFixedBatch(
			{
				orgName: "Trung tâm Mẫu",
				recipientEmail: "updated@example.com",
				appOrigin: "https://lms.example.com/teacher",
				window: SAMPLE_WINDOW,
				summary: summarize(students),
				students,
			},
			{
				partIndex: 2,
				partTotal: 3,
				students: [students[1] as WeeklyReportStudentItem],
				startRank: 2,
			},
		);
		expect(fixed.partIndex).toBe(2);
		expect(fixed.partTotal).toBe(3);
		expect(fixed.subject).toContain("[Phần 2/3]");
		expect(fixed.studentIds).toEqual(["stu-016"]);
		expect(fixed.html).toContain("updated@example.com");
	});
});

describe("email-safe HTML table charts and plain-text parity", () => {
	test("re-exports clampEmailPct and computeEmailSegmentWidths from contracts", () => {
		expect(clampEmailPct).toBe(contractClampEmailPct);
		expect(computeEmailSegmentWidths).toBe(contractComputeEmailSegmentWidths);
	});

	test("renderAsciiBar handles null, non-finite, out-of-range, and min width", () => {
		expect(renderAsciiBar(null)).toBe("—");
		expect(renderAsciiBar(Number.NaN)).toBe("—");
		expect(renderAsciiBar(Number.POSITIVE_INFINITY)).toBe("—");
		expect(renderAsciiBar(-5, 10)).toBe("[----------]");
		expect(renderAsciiBar(0, 10)).toBe("[----------]");
		expect(renderAsciiBar(50, 10)).toBe("[#####-----]");
		expect(renderAsciiBar(100, 10)).toBe("[##########]");
		expect(renderAsciiBar(120, 10)).toBe("[##########]");
		expect(renderAsciiBar(50, 2)).toBe("[##--]");
		expect(renderAsciiBar(50, Number.NaN)).toBe("[#####-----]");
	});

	test("renders status distribution, metrics, weak types, and handles legacy Partial<WeeklyReportSummary>", () => {
		expect(renderStatusDistributionBarHtml({})).toBe("");
		expect(renderStatusDistributionBarHtml({ totalStudents: 5 })).toBe("");
		const statusHtml = renderStatusDistributionBarHtml({
			totalStudents: 10,
			urgentCount: 2,
			watchCount: 0,
			stableCount: 8,
			inactiveCount: 0,
		});
		expect(statusHtml).toContain("PHÂN BỐ TRẠNG THÁI HỌC VIÊN (10 HV)");
		expect(statusHtml).toContain('width="20%"');
		expect(statusHtml).toContain('width="80%"');
		expect(statusHtml).not.toContain('width="0%"');

		// Legacy empty / 19-field partial summary: no crash, no NaN, hides vocab row
		const legacyMetrics = renderWeeklyMetricsBarsHtml({});
		expect(legacyMetrics).toContain("Chưa có dữ liệu");
		expect(legacyMetrics).not.toContain("NaN");
		expect(legacyMetrics).not.toContain("Nhớ từ vựng");

		// Real 0% shows minimum 1% red bar; vocab hidden when 0 reviews
		const zeroRateHtml = renderWeeklyMetricsBarsHtml({
			totalSessionsAttendedDenominator: 4,
			totalSessionsPresentOrLate: 0,
			overallAttendanceRate: 0,
			totalAssignmentsDue: 0,
			overallCompletionRate: null,
			totalQuizQuestions: 5,
			totalQuizCorrect: 0,
			overallQuizAccuracyRate: 0,
			totalVocabReviews: 0,
		});
		expect(zeroRateHtml).toContain('width="1%"');
		expect(zeroRateHtml).toContain("chart-bar-urgent");
		expect(zeroRateHtml).toContain("Chưa có dữ liệu");
		expect(zeroRateHtml).not.toContain("Nhớ từ vựng");

		// Weak types: 0 quiz & 100% correct & max 5 & 3-segment colors & insufficient_data
		expect(
			renderOrgWeakTypesChartHtml(
				{ totalQuizQuestions: 0 },
				"https://lms.example.com/teacher",
			),
		).toContain("Chưa có bài tự chấm trong tuần này.");
		expect(
			renderOrgWeakTypesChartHtml(
				{ totalQuizQuestions: 12, topWeakestTypes: [] },
				"https://lms.example.com/teacher",
			),
		).toContain("100% câu tự chấm đúng trong tuần này (12 câu).");

		const sixWeakTypes: WeeklyReportWeakQuestionType[] = Array.from(
			{ length: 6 },
			(_, idx) => ({
				key: `reading:t${idx + 1}`,
				skill: "reading",
				skillLabel: "Reading",
				questionType: `t${idx + 1}`,
				label:
					idx === 0
						? `<script>x</script>\u202E Dạng ${idx + 1}`
						: `Dạng bài số ${idx + 1}`,
				totalQuestions: idx === 4 ? 4 : 10,
				incorrectCount: 6 - idx > 0 ? 6 - idx : 1,
				wrongCount: idx === 0 ? 3 : 2,
				skippedCount: idx === 0 ? 2 : 1,
				errorRate: 50 - idx * 5,
				priority: idx === 4 ? "insufficient_data" : "urgent",
			}),
		);
		const weakHtml = renderOrgWeakTypesChartHtml(
			{ totalQuizQuestions: 54, topWeakestTypes: sixWeakTypes },
			"https://lms.example.com/teacher",
		);
		expect(weakHtml).not.toContain("Dạng bài số 6");
		expect(weakHtml).toContain("Dạng bài số 5");
		expect(weakHtml).toContain("chart-bar-urgent");
		expect(weakHtml).toContain("chart-bar-watch");
		expect(weakHtml).toContain("chart-bar-stable");
		expect(weakHtml).toContain("*&lt;5 câu");
		expect(weakHtml).not.toContain("<script>");
		expect(weakHtml).not.toContain("\u202e");
		expect(weakHtml).toContain("&lt;script&gt;x&lt;/script&gt;");
		expect(weakHtml).not.toContain('width="0%"');

		// Fallback link when totalStudents === 0
		const emptyDoc = renderWeeklyStudentReportFixedBatch(
			{
				orgName: "Trung tâm Mẫu",
				appOrigin: "https://lms.example.com/teacher",
				window: SAMPLE_WINDOW,
				summary: createEmptyWeeklyReportSummary(),
				students: [],
			},
			{ partIndex: 1, partTotal: 1, students: [], startRank: 1 },
		);
		expect(emptyDoc.html).not.toContain('class="chart-card"');
		expect(emptyDoc.html).toContain("Xem thống kê dạng bài 7 ngày");
		expect(emptyDoc.text).toContain("Thống kê dạng bài 7d:");
	});

	test("renderStudentMiniBarsHtml respects compact, inactive, null, 0%, and 100% rules", () => {
		const active = makeLongStudent(0);
		const inactive = makeLongStudent(100);
		expect(renderStudentMiniBarsHtml(active, true)).toBe("");
		expect(renderStudentMiniBarsHtml(inactive, false)).toBe("");

		const allNull = makeLongStudent(15);
		allNull.attendance.attendanceRate = null;
		allNull.assignments.dueCount = 0;
		allNull.objectiveQuiz.totalQuestions = 0;
		allNull.objectiveQuiz.accuracyRate = null;
		expect(renderStudentMiniBarsHtml(allNull, false)).toBe("");

		const partial = makeLongStudent(15);
		partial.attendance.attendanceRate = 100;
		partial.assignments.dueCount = 0;
		partial.objectiveQuiz.totalQuestions = 10;
		partial.objectiveQuiz.accuracyRate = 0;
		const html = renderStudentMiniBarsHtml(partial, false);
		expect(html).toContain("CC ");
		expect(html).toContain("100%");
		expect(html).toContain("BT —");
		expect(html).toContain("Quiz ");
		expect(html).toContain('width="1%"');
		expect(html).not.toContain('width="0%"');
	});

	test("enforces zero forbidden HTML/CSS, 10 dark-mode rules, single 7d link, 6KB budget, and plain-text parity", () => {
		const students = sortWeeklyReportStudents(
			Array.from({ length: 15 }, (_, idx) => makeLongStudent(idx)),
		);
		const summary = summarize(students);
		const appOrigin = "https://lms.example.com/teacher";
		const parts = buildWeeklyStudentReportEmails({
			orgName: "Trung tâm Mẫu",
			recipientEmail: "teacher@example.com",
			appOrigin,
			window: SAMPLE_WINDOW,
			summary,
			students,
		});
		const html = parts[0]?.html ?? "";
		const text = parts[0]?.text ?? "";

		// Email-safe security invariants
		expect(html).not.toMatch(/<svg\b/i);
		expect(html).not.toMatch(/<script\b/i);
		expect(html).not.toMatch(/<img\b/i);
		expect(html).not.toMatch(/url\(/i);
		expect(html).not.toMatch(/display\s*:\s*(flex|grid)/i);
		expect(html).not.toMatch(/calc\(/i);
		expect(html).not.toMatch(/var\(--/i);
		expect(html).not.toContain('width="0%"');
		expect(html).not.toContain("NaN");

		// All 10 dark mode chart classes in BOTH @media and [data-ogsc]
		const chartClasses = [
			".chart-card",
			".chart-track",
			".chart-divider",
			".chart-bar-urgent",
			".chart-bar-watch",
			".chart-bar-stable",
			".chart-bar-inactive",
			".chart-text-danger",
			".chart-text-warn",
			".chart-text-success",
		];
		const styleBlock = html.split("<style>")[1]?.split("</style>")[0] ?? "";
		const [mediaBlock = "", ogscBlock = ""] =
			styleBlock.split("\n}\n[data-ogsc] ");
		for (const cls of chartClasses) {
			expect(mediaBlock, `media ${cls}`).toContain(cls);
			expect(`[data-ogsc] ${ogscBlock}`, `ogsc ${cls}`).toContain(
				`[data-ogsc] ${cls}`,
			);
		}

		// Link appears EXACTLY ONCE in Part 1 HTML and text
		expect(html.match(/\/analytics\?period=7d/g)).toHaveLength(1);
		expect(html.match(/Xem thống kê dạng bài 7 ngày/g)).toHaveLength(1);
		expect(text.match(/\/analytics\?period=7d/g)).toHaveLength(1);

		// Part 1 chart block byte budget <= 6_144 even for worst-case 5 realistic 3-seg weak types
		const worstSummary: WeeklyReportSummary = {
			...summary,
			totalStudents: 120,
			urgentCount: 12,
			watchCount: 18,
			stableCount: 72,
			inactiveCount: 18,
			totalSessionsAttendedDenominator: 520,
			totalSessionsPresentOrLate: 460,
			overallAttendanceRate: 88,
			totalAssignmentsDue: 240,
			totalAssignmentsSubmitted: 180,
			overallCompletionRate: 75,
			totalQuizQuestions: 400,
			totalQuizCorrect: 234,
			overallQuizAccuracyRate: 58.5,
			totalVocabReviews: 1500,
			totalVocabGoodReviews: 1260,
			overallVocabRetentionRate: 84,
			topWeakestTypes: [
				{
					key: "reading:tfng",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "tfng",
					label: "True/False/Not Given",
					totalQuestions: 20,
					incorrectCount: 12,
					wrongCount: 9,
					skippedCount: 3,
					errorRate: 60,
					priority: "urgent",
				},
				{
					key: "reading:headings",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "headings",
					label: "Matching Headings",
					totalQuestions: 16,
					incorrectCount: 8,
					wrongCount: 6,
					skippedCount: 2,
					errorRate: 50,
					priority: "urgent",
				},
				{
					key: "reading:sent",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "sent",
					label: "Sentence Completion",
					totalQuestions: 20,
					incorrectCount: 9,
					wrongCount: 6,
					skippedCount: 3,
					errorRate: 45,
					priority: "urgent",
				},
				{
					key: "listening:form",
					skill: "listening",
					skillLabel: "Listening",
					questionType: "form",
					label: "Form Completion",
					totalQuestions: 20,
					incorrectCount: 7,
					wrongCount: 5,
					skippedCount: 2,
					errorRate: 35,
					priority: "urgent",
				},
				{
					key: "reading:summary",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "summary",
					label: "Summary Completion",
					totalQuestions: 4,
					incorrectCount: 2,
					wrongCount: 1,
					skippedCount: 1,
					errorRate: 50,
					priority: "insufficient_data",
				},
			],
		};
		const worstBlockBytes = utf8ByteLength(
			renderSummaryChartsHtml(worstSummary, appOrigin),
		);
		expect(worstBlockBytes).toBeLessThanOrEqual(6_144);

		// Plain-text parity
		expect(text).toContain("PHÂN BỐ TRẠNG THÁI HỌC VIÊN");
		expect(text).toContain("TỶ LỆ THỰC HIỆN TUẦN");
		expect(text).toContain("TOP DẠNG BÀI HAY SAI TUẦN");
		expect(text).toContain("[");

		const noVocabNoQuiz = buildWeeklyStudentReportEmails({
			orgName: "Trung tâm Mẫu",
			appOrigin,
			window: SAMPLE_WINDOW,
			summary: {
				...summary,
				totalQuizQuestions: 0,
				overallQuizAccuracyRate: null,
				totalVocabReviews: 0,
				overallVocabRetentionRate: null,
				topWeakestTypes: [],
			},
			students: students.slice(0, 1),
		});
		const noVQText = noVocabNoQuiz[0]?.text ?? "";
		expect(noVQText).toContain("Chưa có dữ liệu");
		expect(noVQText).not.toContain("Nhớ từ vựng");
		expect(noVQText).toContain("Chưa có bài tự chấm trong tuần này.");
	});
});
