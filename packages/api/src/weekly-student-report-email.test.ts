import { describe, expect, test } from "vitest";
import {
	evaluateStudentWeeklyAttention,
	GMAIL_CLIP_HARD_CEILING_BYTES,
	GMAIL_CLIP_TARGET_HTML_BYTES,
	sortWeeklyReportStudents,
	type WeeklyReportStudentItem,
	type WeeklyReportSummary,
	type WeeklyReportWindowDto,
} from "./weekly-student-report-contracts";
import {
	buildWeeklyStudentReportEmails,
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
		totalVocabReviews: students.reduce(
			(acc, s) => acc + s.vocab.totalReviews,
			0,
		),
	};
}

describe("buildWeeklyStudentReportEmails", () => {
	test("keeps HTML bytes within Gmail clip ceiling for 1, 15, 60, and 120 students with long Vietnamese text", () => {
		for (const count of [1, 15, 60, 120]) {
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
