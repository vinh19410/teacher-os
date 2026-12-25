import { ONLINE_SESSION_LINK_NOTICE } from "@teacher-os/api/class-opening-email";
import { describe, expect, test } from "vitest";
import { buildEmailPaymentInfo } from "../payment-instructions";
import {
	assignmentDeadlineUpdatedEvents,
	assignmentPublishedEvents,
	assignmentsBulkPublishedEvents,
	classEnrolledEvent,
	classOpeningConfirmedEvents,
	dailyDeadlineReminderEvent,
	eventGroupOf,
	gradeReturnedEvent,
	holidayCreatedEvents,
	invoiceIssuedEvent,
	isOpeningStudentNotified,
	placementSubmittedEvent,
	renderDailyDeadlineReminderHtml,
	renderDailyDeadlineReminderText,
	resolvePublicPayOrigin,
	scheduleChangedEvents,
	sessionLinkReminderEvent,
	tuitionReminderEvent,
} from "./templates";

describe("notification template builders (phase 3 #454)", () => {
	test("classEnrolledEvent — khóa theo enrollment, nhóm class_invite", () => {
		const e = classEnrolledEvent({
			enrollmentId: "enr-1",
			studentId: "s-1",
			className: "IELTS A",
		});
		expect(e.eventType).toBe("class_enrolled");
		expect(e.idempotencyKey).toBe("class_enrolled:enr-1");
		expect(e.studentId).toBe("s-1");
		expect(e.linkPath).toBe("/classes");
		expect(e.refType).toBe("enrollment");
		expect(e.refId).toBe("enr-1");
		expect(eventGroupOf(e.eventType)).toBe("class_invite");
		expect(e.body).toContain("IELTS A");
	});

	test("assignmentPublishedEvents — 1 sự kiện mỗi học viên, khóa theo cặp", () => {
		const events = assignmentPublishedEvents({
			classAssignmentId: "ca-1",
			title: "Writing Task 2",
			due: "2026-11-01",
			studentIds: ["s-1", "s-2"],
		});
		expect(events).toHaveLength(2);
		expect(events.map((e) => e.idempotencyKey)).toEqual([
			"assignment_published:ca-1:s-1",
			"assignment_published:ca-1:s-2",
		]);
		for (const e of events) {
			expect(e.eventType).toBe("assignment_published");
			expect(eventGroupOf(e.eventType)).toBe("assignment");
			expect(e.linkPath).toBe("/learn/quizzes/ca-1");
			expect(e.refId).toBe("ca-1");
			expect(e.body).toContain("Writing Task 2");
			expect(e.body).toContain("01/11/2026");
			expect(e.body).not.toContain("2026-11-01");
		}
	});

	test("assignmentPublishedEvents — định dạng giờ + ngày VN từ dueAt khi có (#572)", () => {
		const events = assignmentPublishedEvents({
			classAssignmentId: "ca-2",
			title: "Reading Part 1",
			due: "2026-11-06",
			dueAt: new Date(Date.parse("2026-11-06T17:30:00+07:00")).toISOString(),
			studentIds: ["s-1"],
		});
		expect(events).toHaveLength(1);
		expect(events[0]?.body).toContain("17:30 06/11/2026");
	});

	test("gradeReturnedEvent — khóa canonical theo attempt", () => {
		const e = gradeReturnedEvent({
			attemptId: "att-1",
			studentId: "s-1",
			title: "Speaking Part 2",
			// Giá trị route thật truyền vào (CR I1): attempt gắn lượt giao →
			// trang xem bài đã chấm trên cổng học viên.
			linkPath: "/learn/quizzes/attempt/att-1",
		});
		expect(e.eventType).toBe("grade_returned");
		expect(e.idempotencyKey).toBe("grade_returned:att-1");
		expect(e.studentId).toBe("s-1");
		expect(e.linkPath).toBe("/learn/quizzes/attempt/att-1");
		expect(eventGroupOf(e.eventType)).toBe("assignment");
	});

	test("invoiceIssuedEvent — khóa theo hóa đơn, định dạng VND, ngày VN và trỏ thẳng chi tiết hóa đơn", () => {
		const e = invoiceIssuedEvent({
			id: "inv-1",
			studentId: "s-1",
			amount: 2500000,
			due: "2026-11-15",
		});
		expect(e.eventType).toBe("invoice_issued");
		expect(e.idempotencyKey).toBe("invoice_issued:inv-1");
		expect(e.linkPath).toBe("/tuition/inv-1");
		expect(e.title.startsWith("Hóa đơn học phí")).toBe(true);
		expect(e.body).toContain("2.500.000đ");
		expect(e.body).toContain("15/11/2026");
		expect(e.body).not.toContain("2026-11-15");
		expect(e.htmlBody).toContain("<!DOCTYPE html>");
		expect(e.textBody).toContain("15/11/2026");
		expect(eventGroupOf(e.eventType)).toBe("tuition");
	});

	test("resolvePublicPayOrigin phân biệt unified /student, appOrigin, và standalone student", () => {
		expect(
			resolvePublicPayOrigin({
				studentOrigin: "https://lms.msmy.io.vn/student/",
			}),
		).toBe("https://lms.msmy.io.vn");
		expect(
			resolvePublicPayOrigin({
				studentOrigin: "http://localhost:8003",
				appOrigin: "http://localhost:8001/teacher",
			}),
		).toBe("http://localhost:8001");
		expect(
			resolvePublicPayOrigin({
				studentOrigin: "http://localhost:8003",
			}),
		).toBeUndefined();
	});

	test("invoiceIssuedEvent & tuitionReminderEvent đầy đủ ngữ cảnh sinh /pay/<token>, QR và giữ inboxBody gọn", () => {
		const issued = invoiceIssuedEvent({
			id: "11111111-2222-3333-4444-abcdef123456",
			studentId: "s-1",
			amount: 2_500_000,
			due: "2026-12-05",
			studentName: "Nguyễn Minh Anh",
			className: "IELTS 6.5",
			note: "Học phí khóa mới",
			orgName: "Minh Anh Academy",
			payToken: "tok_secret_1234567890ab",
			studentOrigin: "https://lms.msmy.io.vn/student",
			payment: {
				bankBrandName: "MBBank",
				accountNumber: "0987654321",
				holderName: "CO MY",
				memo: "TKPMMY MSMY7K2M9QXA",
				qrUrl:
					"https://vietqr.app/img?acc=0987654321&bank=970422&amount=2500000&des=TKPMMY+MSMY7K2M9QXA&template=compact",
			},
		});
		expect(issued.title).toBe("Hóa đơn học phí INV-EF123456 — 2.500.000đ");
		expect(issued.linkPath).toBe(
			"/tuition/11111111-2222-3333-4444-abcdef123456",
		);
		expect(issued.htmlBody).toContain(
			'href="https://lms.msmy.io.vn/pay/tok_secret_1234567890ab"',
		);
		expect(issued.htmlBody).toContain(
			'href="https://lms.msmy.io.vn/student/tuition/11111111-2222-3333-4444-abcdef123456"',
		);
		expect(issued.htmlBody).toContain("TKPMMY MSMY7K2M9QXA");
		expect(issued.textBody).toContain("Học phí khóa mới");

		const reminder = tuitionReminderEvent(
			{
				id: "inv-rem-1",
				studentId: "s-1",
				amount: 2_500_000,
				totalAmount: 4_500_000,
				paidAmount: 2_000_000,
				due: "2026-11-20",
				studentName: "Nguyễn Minh Anh",
				className: "IELTS 6.5",
				studentOrigin: "http://localhost:8003",
			},
			"2026-11-28",
		);
		expect(reminder.title.startsWith("Nhắc học phí")).toBe(true);
		expect(reminder.body).toContain("2.500.000đ");
		expect(reminder.body).not.toContain("4.500.000đ");
		expect(reminder.htmlBody).toContain("Quá hạn");
		expect(reminder.htmlBody).toContain("4.500.000đ");
		expect(reminder.htmlBody).not.toContain("/pay/");
		expect(reminder.htmlBody).toContain(
			'href="http://localhost:8003/tuition/inv-rem-1"',
		);

		const emptyDueReminder = tuitionReminderEvent(
			{
				id: "inv-rem-empty-due",
				studentId: "s-1",
				amount: 1_500_000,
				due: "",
			},
			"2026-11-28",
		);
		expect(emptyDueReminder.body).toBe(
			"Hóa đơn học phí 1.500.000đ. Vui lòng thanh toán đúng hạn.",
		);
		expect(emptyDueReminder.htmlBody).not.toContain("Hạn thanh toán");
		expect(emptyDueReminder.htmlBody).not.toContain("Quá hạn");
		expect(emptyDueReminder.htmlBody).not.toContain("28/11/2026");
	});

	test("buildEmailPaymentInfo trả null khi đã trả đủ, chưa liên kết bank, hoặc thiếu paymentCode; sinh memo + QR đúng khi đủ điều kiện", () => {
		const linked = {
			status: "linked",
			brandName: "MBBank",
			bankBin: "970422",
			bankCode: "MB",
			accountNumber: "0987654321",
			vaCode: "MMY",
			accountHolderName: "NGUYEN THI MY",
		};
		expect(
			buildEmailPaymentInfo(
				{
					amount: 1_000_000,
					paidAmount: 0,
					status: "unpaid",
					paymentCode: "MSMY11223344",
				},
				linked,
			),
		).toEqual({
			bankBrandName: "MBBank",
			accountNumber: "0987654321",
			holderName: "NGUYEN THI MY",
			memo: "TKPMMY MSMY11223344",
			qrUrl:
				"https://vietqr.app/img?acc=0987654321&bank=970422&amount=1000000&des=TKPMMY+MSMY11223344&template=compact",
		});
		expect(
			buildEmailPaymentInfo(
				{
					amount: 1_000_000,
					paidAmount: 0,
					status: "unpaid",
					paymentCode: null,
				},
				linked,
			),
		).toBeNull();
		expect(
			buildEmailPaymentInfo(
				{
					amount: 1_000_000,
					paidAmount: 1_000_000,
					status: "paid",
					paymentCode: "MSMY11223344",
				},
				linked,
			),
		).toBeNull();
		expect(
			buildEmailPaymentInfo(
				{
					amount: 1_000_000,
					paidAmount: 0,
					status: "unpaid",
					paymentCode: "MSMY11223344",
				},
				{ ...linked, status: "none" },
			),
		).toBeNull();
	});

	test("tuitionReminderEvent — trỏ thẳng /tuition/<id>, encode ký tự đặc biệt và fallback /tuition khi ID không hợp lệ", () => {
		const normal = tuitionReminderEvent(
			{
				id: "inv-2",
				studentId: "s-1",
				amount: 1500000,
				due: "2026-11-20",
			},
			"2026-11-20",
		);
		expect(normal.eventType).toBe("tuition_reminder");
		expect(normal.linkPath).toBe("/tuition/inv-2");

		const encoded = tuitionReminderEvent(
			{
				id: " inv/a?b=1 ",
				studentId: "s-1",
				amount: 1500000,
				due: "2026-11-20",
			},
			"2026-11-20",
		);
		expect(encoded.linkPath).toBe("/tuition/inv%2Fa%3Fb%3D1");

		for (const badId of ["", "   ", ".", ".."]) {
			const fallback = tuitionReminderEvent(
				{
					id: badId,
					studentId: "s-1",
					amount: 1500000,
					due: "2026-11-20",
				},
				"2026-11-20",
			);
			expect(fallback.linkPath).toBe("/tuition");
		}
	});

	test("scheduleChangedEvents — khóa gồm classId:date:editedAtMs:studentId", () => {
		const events = scheduleChangedEvents({
			classId: "c-1",
			date: "2026-10-27",
			editedAtMs: 1760000000000,
			studentIds: ["s-1", "s-2"],
		});
		expect(events.map((e) => e.idempotencyKey)).toEqual([
			"schedule_changed:c-1:2026-10-27:1760000000000:s-1",
			"schedule_changed:c-1:2026-10-27:1760000000000:s-2",
		]);
		for (const e of events) {
			expect(e.eventType).toBe("schedule_changed");
			expect(eventGroupOf(e.eventType)).toBe("schedule");
			expect(e.linkPath).toBe("/classes");
			expect(e.studentId === "s-1" || e.studentId === "s-2").toBe(true);
		}
	});

	test("holidayCreatedEvents — builder sẵn có của phase 2 giữ nguyên hợp đồng", () => {
		const events = holidayCreatedEvents({
			holidayId: "h-1",
			title: "Tết dương lịch",
			date: "2027-01-01",
			studentIds: ["s-1"],
		});
		expect(events[0]?.idempotencyKey).toBe("holiday_created:h-1:s-1");
	});

	test("placementSubmittedEvent — in-app only, khóa theo submissionId, nhóm assignment", () => {
		const e = placementSubmittedEvent({
			submissionId: "sub-1",
			studentId: "s-1",
		});
		expect(e).toEqual({
			studentId: "s-1",
			eventType: "placement_submitted",
			idempotencyKey: "placement_submitted:sub-1",
			title: "Nộp bài kiểm tra đầu vào thành công",
			body: "Bài làm của bạn đã được ghi nhận và đang chờ giáo viên chấm điểm. Bấm để xem trạng thái và kết quả.",
			linkPath: "/placement-test",
			refType: "placement_submission",
			refId: "sub-1",
			channels: "in_app",
		});
		expect(eventGroupOf(e.eventType)).toBe("assignment");
	});

	test("classOpeningConfirmedEvents — sinh email HTML và textBody cá nhân hóa, khóa theo (classId, version, studentId, channel)", () => {
		const events = classOpeningConfirmedEvents({
			classId: "cls-1",
			className: "IELTS 6.5 Intensive",
			startDate: "2026-06-15",
			scheduleRaw: JSON.stringify({
				days: [0, 2, 4],
				start: "19:00",
				end: "20:30",
			}),
			mode: "Online",
			sessionsTotal: 24,
			version: 1,
			isUpdate: false,
			teacherNote: "Mang theo <b>vở ghi</b>\nVào phòng sớm 10 phút",
			orgName: "Trung tâm Anh ngữ Minh Anh",
			studentOrigin: "https://student.teacheros.example///",
			students: [
				{ id: "s-1", name: "Nguyễn Văn An", hasEmail: true },
				{ id: "s-2", name: "Trần Thu Hà", hasEmail: false },
				{ id: "s-3", name: "Phạm Minh Đức" },
			],
		});

		expect(events).toHaveLength(3);
		expect(events.map((e) => e.idempotencyKey)).toEqual([
			"class_opening_confirmed:cls-1:v1:s-1:email",
			"class_opening_confirmed:cls-1:v1:s-2:in_app",
			"class_opening_confirmed:cls-1:v1:s-3:email",
		]);

		const first = events[0];
		const second = events[1];
		if (!first || !second) throw new Error("expected events");

		expect(first.eventType).toBe("class_opening_confirmed");
		expect(eventGroupOf(first.eventType)).toBe("schedule");
		expect(first.linkPath).toBe("/classes");
		expect(first.refType).toBe("class");
		expect(first.refId).toBe("cls-1");
		expect(first.title).toContain(
			"Thông báo khai giảng lớp IELTS 6.5 Intensive",
		);
		expect(first.title).toContain("15/06/2026");
		expect(first.body).toContain("IELTS 6.5 Intensive");
		expect(first.htmlBody).toBeTruthy();
		expect(first.htmlBody).toContain("<!DOCTYPE html>");
		expect(first.htmlBody).toContain("Chào Nguyễn Văn An,");
		expect(first.htmlBody).toContain("IELTS 6.5 Intensive");
		expect(first.htmlBody).toContain("19:00 – 20:30");
		expect(first.htmlBody).toContain("Ngày kết thúc khóa học dự kiến");
		expect(first.htmlBody).toContain("Thứ Sáu, 07/08/2026");
		expect(first.htmlBody).toContain(ONLINE_SESSION_LINK_NOTICE);
		expect(first.textBody).toContain(ONLINE_SESSION_LINK_NOTICE);
		expect(first.htmlBody).not.toContain("Trình độ");
		expect(first.htmlBody).not.toContain("Thời lượng");
		expect(first.htmlBody).not.toContain("24 buổi");
		expect(first.htmlBody).not.toContain("Band 6.5");
		expect(first.htmlBody).toContain("Trung tâm Anh ngữ Minh Anh");
		expect(first.htmlBody).toContain(
			"Mang theo &lt;b&gt;vở ghi&lt;/b&gt;<br>Vào phòng sớm 10 phút",
		);
		expect(first.htmlBody).not.toContain("<b>vở ghi</b>");
		expect(first.htmlBody).toContain(
			'href="https://student.teacheros.example/classes"',
		);
		expect(first.textBody).toBeTruthy();
		expect(first.textBody).toContain("Chào Nguyễn Văn An,");
		expect(first.textBody).toContain("19:00 – 20:30");
		expect(first.textBody).toContain(
			"- Ngày kết thúc khóa học dự kiến: Thứ Sáu, 07/08/2026",
		);
		expect(first.textBody).not.toContain("Trình độ");
		expect(first.textBody).not.toContain("Thời lượng");
		expect(first.textBody).not.toContain("24 buổi");
		expect(first.textBody).toContain(
			"Mang theo <b>vở ghi</b>\nVào phòng sớm 10 phút",
		);
		expect(first.textBody).toContain(
			"https://student.teacheros.example/classes",
		);
		expect(second.htmlBody).toContain("Chào Trần Thu Hà,");
		expect(second.textBody).toContain("Chào Trần Thu Hà,");
	});

	test("classOpeningConfirmedEvents — truyền explicit expectedEndDate và null để ẩn dòng", () => {
		const overridden = classOpeningConfirmedEvents({
			classId: "cls-override",
			className: "IELTS 7.0",
			startDate: "2026-06-15",
			scheduleRaw: JSON.stringify({
				days: [0, 2, 4],
				start: "19:00",
				end: "20:30",
			}),
			mode: "Online",
			sessionsTotal: 24,
			expectedEndDate: "2026-08-14",
			version: 1,
			isUpdate: false,
			teacherNote: "",
			orgName: "Trung tâm Anh ngữ",
			students: [{ id: "s-1", name: "An", hasEmail: true }],
		});
		expect(overridden[0]?.htmlBody).toContain("Thứ Sáu, 14/08/2026");
		expect(overridden[0]?.textBody).toContain(
			"- Ngày kết thúc khóa học dự kiến: Thứ Sáu, 14/08/2026",
		);

		const suppressed = classOpeningConfirmedEvents({
			classId: "cls-null",
			className: "IELTS 7.0",
			startDate: "2026-06-15",
			scheduleRaw: JSON.stringify({
				days: [0, 2, 4],
				start: "19:00",
				end: "20:30",
			}),
			mode: "Online",
			sessionsTotal: 24,
			expectedEndDate: null,
			version: 1,
			isUpdate: false,
			teacherNote: "",
			orgName: "Trung tâm Anh ngữ",
			students: [{ id: "s-1", name: "An", hasEmail: true }],
		});
		expect(suppressed[0]?.htmlBody).not.toContain(
			"Ngày kết thúc khóa học dự kiến",
		);
		expect(suppressed[0]?.textBody).not.toContain(
			"Ngày kết thúc khóa học dự kiến",
		);
	});

	test("classOpeningConfirmedEvents — chế độ cập nhật bỏ CTA khi thiếu studentOrigin và chặn scheme lạ", () => {
		const updateEvents = classOpeningConfirmedEvents({
			classId: "cls-2",
			className: "Giao tiếp cơ bản",
			startDate: "2026-07-01",
			scheduleRaw: "T3 & T5 · 18:30",
			mode: "Offline",
			version: 2,
			isUpdate: true,
			teacherNote: "",
			orgName: "",
			studentOrigin: "   ",
			students: [{ id: "s-3", name: "Lê Minh", hasEmail: true }],
		});

		expect(updateEvents).toHaveLength(1);
		const ev = updateEvents[0];
		if (!ev) throw new Error("expected 1 event");
		expect(ev.idempotencyKey).toBe(
			"class_opening_confirmed:cls-2:v2:s-3:email",
		);
		expect(ev.title).toContain("Cập nhật lịch khai giảng lớp Giao tiếp cơ bản");
		expect(ev.htmlBody).toContain("Cập nhật lịch khai giảng");
		expect(ev.htmlBody).not.toContain(ONLINE_SESSION_LINK_NOTICE);
		expect(ev.textBody).not.toContain(ONLINE_SESSION_LINK_NOTICE);
		expect(ev.htmlBody).not.toContain('href="/classes"');
		expect(ev.htmlBody).not.toContain("Mở cổng học viên");
		expect(ev.textBody).toBeTruthy();
		expect(ev.textBody).not.toContain("/classes");
		expect(ev.textBody).not.toContain("Mở cổng học viên");

		const unsafeOriginEvents = classOpeningConfirmedEvents({
			classId: "cls-2",
			className: "Giao tiếp cơ bản",
			startDate: "2026-07-01",
			scheduleRaw: "",
			mode: "Online",
			version: 3,
			isUpdate: false,
			teacherNote: "",
			orgName: "",
			studentOrigin: "javascript:alert(1)",
			students: [{ id: "s-3", name: "Lê Minh", hasEmail: false }],
		});
		expect(unsafeOriginEvents[0]?.idempotencyKey).toBe(
			"class_opening_confirmed:cls-2:v3:s-3:in_app",
		);
		expect(unsafeOriginEvents[0]?.htmlBody).not.toContain("javascript:");
		expect(unsafeOriginEvents[0]?.htmlBody).not.toContain("Mở cổng học viên");
		expect(unsafeOriginEvents[0]?.textBody).not.toContain("javascript:");
	});

	test("classOpeningConfirmedEvents — sinh link /student/classes cho unified LMS và chặn origin tương đối hoặc không an toàn", () => {
		for (const origin of [
			"https://lms.msmy.io.vn/student",
			"https://lms.msmy.io.vn/student///",
		]) {
			const events = classOpeningConfirmedEvents({
				classId: "cls-prod",
				className: "IELTS 6.5",
				startDate: "2026-09-15",
				scheduleRaw: "T3 & T5 · 19:00",
				mode: "Online",
				version: 1,
				isUpdate: false,
				teacherNote: "",
				orgName: "Cô Mỹ",
				studentOrigin: origin,
				students: [{ id: "s-1", name: "An", hasEmail: true }],
			});
			const ev = events[0];
			expect(ev?.htmlBody).toContain(
				'href="https://lms.msmy.io.vn/student/classes"',
			);
			expect(ev?.htmlBody).toContain(
				">https://lms.msmy.io.vn/student/classes</a>",
			);
			expect(ev?.textBody).toContain("https://lms.msmy.io.vn/student/classes");
		}

		const stagingEvents = classOpeningConfirmedEvents({
			classId: "cls-staging",
			className: "IELTS 6.5",
			startDate: "2026-09-15",
			scheduleRaw: "T3 & T5 · 19:00",
			mode: "Online",
			version: 1,
			isUpdate: false,
			teacherNote: "",
			orgName: "Cô Mỹ",
			studentOrigin: "https://lms.staging.teacheros.io.vn/student",
			students: [{ id: "s-1", name: "An", hasEmail: true }],
		});
		expect(stagingEvents[0]?.htmlBody).toContain(
			'href="https://lms.staging.teacheros.io.vn/student/classes"',
		);

		const legacyEvents = classOpeningConfirmedEvents({
			classId: "cls-legacy",
			className: "IELTS 6.5",
			startDate: "2026-09-15",
			scheduleRaw: "T3 & T5 · 19:00",
			mode: "Online",
			version: 1,
			isUpdate: false,
			teacherNote: "",
			orgName: "Cô Mỹ",
			studentOrigin: "https://student.teacheros.example///",
			students: [{ id: "s-1", name: "An", hasEmail: true }],
		});
		expect(legacyEvents[0]?.htmlBody).toContain(
			'href="https://student.teacheros.example/classes"',
		);

		for (const badOrigin of [
			"/student",
			"/",
			"https://user:pass@lms.msmy.io.vn/student",
			"https://lms.msmy.io.vn/student?foo=1",
			"https://lms.msmy.io.vn/student?",
			"https://lms.msmy.io.vn/student#top",
			"https://lms.msmy.io.vn/student#",
			"https://lms.msmy.io.vn/student\n",
			"https://lms.msmy.io.vn/stu\ndent",
			"https://lms.msmy.io.vn/stu dent",
			"https://lms.msmy.io.vn/student\\@evil",
			"https://lms.msmy.io.vn/student/../admin",
			"https://lms.msmy.io.vn/student/.",
			"https://lms.msmy.io.vn/teacher/%2e%2e/student",
			"https://lms.msmy.io.vn/teacher",
		]) {
			const events = classOpeningConfirmedEvents({
				classId: "cls-bad",
				className: "IELTS 6.5",
				startDate: "2026-09-15",
				scheduleRaw: "T3 & T5 · 19:00",
				mode: "Online",
				version: 1,
				isUpdate: false,
				teacherNote: "",
				orgName: "Cô Mỹ",
				studentOrigin: badOrigin,
				students: [{ id: "s-1", name: "An", hasEmail: true }],
			});
			expect(
				events[0]?.htmlBody,
				`expected ${JSON.stringify(badOrigin)} to omit CTA`,
			).not.toContain("Mở cổng học viên");
			expect(events[0]?.htmlBody).not.toContain("Nếu nút không hoạt động");
			expect(events[0]?.htmlBody).not.toContain("/classes");
			expect(events[0]?.textBody).not.toContain("/classes");
		}
	});

	test("isOpeningStudentNotified — phân biệt chưa gửi, đã gửi in_app cần nâng cấp email, và đã gửi đủ", () => {
		expect(isOpeningStudentNotified("an@example.com", undefined)).toBe(false);
		expect(isOpeningStudentNotified("", undefined)).toBe(false);
		expect(isOpeningStudentNotified("an@example.com", new Set())).toBe(false);
		expect(isOpeningStudentNotified("", new Set())).toBe(false);

		// Học viên đã có email nhưng trước đó chỉ nhận in_app → cần gửi bổ sung email
		expect(
			isOpeningStudentNotified("an@example.com", new Set(["in_app"])),
		).toBe(false);
		expect(
			isOpeningStudentNotified("  an@example.com  ", new Set(["in_app"])),
		).toBe(false);

		// Học viên đã có email và từng nhận bản ghi có kênh email → đã thông báo
		expect(
			isOpeningStudentNotified("an@example.com", new Set(["email,in_app"])),
		).toBe(true);
		expect(
			isOpeningStudentNotified(
				"an@example.com",
				new Set(["in_app", "email,in_app"]),
			),
		).toBe(true);

		// Học viên không có email và đã có in_app → coi như đã thông báo để không lặp vô hạn
		expect(isOpeningStudentNotified("", new Set(["in_app"]))).toBe(true);
		expect(isOpeningStudentNotified("   ", new Set(["in_app"]))).toBe(true);
		expect(isOpeningStudentNotified("", new Set(["email,in_app"]))).toBe(true);
	});
});

describe("dailyDeadlineReminderEvent & digest renderers", () => {
	test("builds email-only digest event with homework and self-study sections in body, htmlBody, and textBody", () => {
		const event = dailyDeadlineReminderEvent({
			studentId: "stu-1",
			studentName: "Minh Anh",
			dateISO: "2026-05-15",
			studentOrigin: "https://lms.msmy.io.vn/student/",
			homework: [
				{
					assignmentId: "hw-1",
					title: "Writing Task 2",
					className: "IELTS 6.5",
					dueTimeLabel: "23:59",
				},
			],
			selfStudy: [
				{
					assignmentId: "ss-1",
					title: "Reading Day 3",
					className: "IELTS 6.5",
					dueTimeLabel: "17:00",
					opensAtLabel: "08:00",
				},
			],
		});

		expect(event.studentId).toBe("stu-1");
		expect(event.eventType).toBe("daily_deadline_reminder");
		expect(eventGroupOf(event.eventType)).toBe("assignment");
		expect(event.idempotencyKey).toBe(
			"daily_deadline_reminder:stu-1:2026-05-15",
		);
		expect(event.title).toBe("Nhắc bài tập đến hạn hôm nay (15/05/2026)");
		expect(event.linkPath).toBe("/assignments");
		expect(event.refType).toBe("daily_deadline_reminder");
		expect(event.refId).toBe("2026-05-15");
		expect(event.channels).toBe("email");

		expect(event.body).toContain("Chào Minh Anh,");
		expect(event.body).toContain(
			"Bạn có 2 bài tập cần hoàn thành trong hôm nay (15/05/2026):",
		);
		expect(event.body).toContain("Bài tập về nhà (1):");
		expect(event.body).toContain("- Writing Task 2 (IELTS 6.5) — Hạn 23:59");
		expect(event.body).toContain("Self Study Plan (1):");
		expect(event.body).toContain(
			"- Reading Day 3 (IELTS 6.5) — Hạn 17:00 (mở lúc 08:00)",
		);
		expect(event.body).not.toContain("<");
		expect(event.body).not.toContain(">");

		expect(event.htmlBody).toContain("Bài tập về nhà (1)");
		expect(event.htmlBody).toContain("Self Study Plan (1)");
		expect(event.htmlBody).toContain(
			'href="https://lms.msmy.io.vn/student/learn/quizzes/hw-1"',
		);
		expect(event.htmlBody).toContain(
			'href="https://lms.msmy.io.vn/student/learn/quizzes/ss-1"',
		);
		expect(event.htmlBody).toContain(
			'href="https://lms.msmy.io.vn/student/assignments"',
		);
		expect(event.textBody).toContain(
			"https://lms.msmy.io.vn/student/learn/quizzes/hw-1",
		);
		expect(event.textBody).toContain(
			"https://lms.msmy.io.vn/student/learn/quizzes/ss-1",
		);
		expect(event.textBody).toContain(
			"https://lms.msmy.io.vn/student/assignments",
		);
	});

	test("falls back greeting name to 'bạn' and omits empty sections and blank metadata", () => {
		const hwOnly = dailyDeadlineReminderEvent({
			studentId: "stu-2",
			studentName: "   ",
			dateISO: "2026-05-15",
			homework: [
				{
					assignmentId: "hw-2",
					title: "Grammar Review",
					className: "",
					dueTimeLabel: "Trong ngày",
				},
			],
			selfStudy: [],
		});
		expect(hwOnly.body).toContain("Chào bạn,");
		expect(hwOnly.body).toContain("Bài tập về nhà (1):");
		expect(hwOnly.body).toContain("- Grammar Review — Hạn Trong ngày");
		expect(hwOnly.body).not.toContain("Self Study Plan");
		expect(hwOnly.htmlBody).not.toContain("Self Study Plan");

		const ssOnly = dailyDeadlineReminderEvent({
			studentId: "stu-3",
			studentName: "Lan",
			dateISO: "2026-05-15",
			homework: [],
			selfStudy: [
				{
					assignmentId: "ss-2",
					title: "Listening Day 1",
					className: "IELTS Foundation",
					dueTimeLabel: "17:00",
					opensAtLabel: null,
				},
			],
		});
		expect(ssOnly.body).not.toContain("Bài tập về nhà");
		expect(ssOnly.htmlBody).not.toContain("Bài tập về nhà");
		expect(ssOnly.body).toContain("Self Study Plan (1):");
		expect(ssOnly.body).toContain(
			"- Listening Day 1 (IELTS Foundation) — Hạn 17:00",
		);
		expect(ssOnly.body).not.toContain("mở lúc");
	});

	test("renderDailyDeadlineReminderHtml and Text escape HTML, encode IDs, and reject unsafe origins", () => {
		const xssDigest = {
			dateISO: "2026-05-15",
			studentName: '<img src=x onerror="alert(1)">',
			homework: [
				{
					assignmentId: "a/b?c=1",
					title: '<script>alert("hw")</script>',
					className: 'IELTS "Pro" & <A>',
					dueTimeLabel: "23:59",
				},
			],
			selfStudy: [],
		};
		const html = renderDailyDeadlineReminderHtml(
			xssDigest,
			"https://lms.msmy.io.vn/student/",
		);
		expect(html).not.toContain("<script>");
		expect(html).not.toContain("<img ");
		expect(html).toContain(
			"&lt;script&gt;alert(&quot;hw&quot;)&lt;/script&gt;",
		);
		expect(html).toContain(
			'href="https://lms.msmy.io.vn/student/learn/quizzes/a%2Fb%3Fc%3D1"',
		);

		const unsafeHtml = renderDailyDeadlineReminderHtml(
			xssDigest,
			"javascript:alert(1)",
		);
		expect(unsafeHtml).not.toContain("javascript:");
		expect(unsafeHtml).not.toContain("<a ");

		const unsafeText = renderDailyDeadlineReminderText(
			xssDigest,
			"javascript:alert(1)",
		);
		expect(unsafeText).not.toContain("javascript:");
	});

	test("sessionLinkReminderEvent — sinh email-only với link Zoom trực tiếp, link phụ cổng học viên và khóa idempotency theo buổi + giờ", () => {
		const ev = sessionLinkReminderEvent({
			classId: "cls-1",
			className: "IELTS Speaking 7.0",
			dateISO: "2026-11-28",
			time: "19:00",
			dur: 90,
			topic: "Part 2 Cue Cards",
			joinUrl: "https://zoom.us/j/123456789?pwd=xyz",
			orgName: "Trung tâm Anh ngữ Minh Anh",
			studentId: "stu-1",
			studentName: "Nguyễn Minh Anh",
			studentOrigin: "https://lms.msmy.io.vn/student///",
		});

		expect(ev.studentId).toBe("stu-1");
		expect(ev.eventType).toBe("session_link_reminder");
		expect(eventGroupOf(ev.eventType)).toBe("schedule");
		expect(ev.idempotencyKey).toBe(
			"session_link_reminder:cls-1:2026-11-28:19:00:stu-1",
		);
		expect(ev.channels).toBe("email");
		expect(ev.linkPath).toBe("/classes/cls-1/sessions/2026-11-28");
		expect(ev.refType).toBe("lesson");
		expect(ev.refId).toBe("cls-1:2026-11-28");
		expect(ev.title).toBe(
			"Link buổi học lớp IELTS Speaking 7.0 — 19:00, 28/11/2026",
		);
		expect(ev.body).toContain("IELTS Speaking 7.0");
		expect(ev.body).toContain("19:00 – 20:30");
		expect(ev.htmlBody).toContain('href="https://zoom.us/j/123456789?pwd=xyz"');
		expect(ev.htmlBody).toContain("Tham gia buổi học");
		expect(ev.htmlBody).toContain(
			'href="https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-11-28"',
		);
		expect(ev.htmlBody).toContain("Part 2 Cue Cards");
		expect(ev.textBody).toContain("https://zoom.us/j/123456789?pwd=xyz");
		expect(ev.textBody).toContain(
			"https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-11-28",
		);

		const withoutOrigin = sessionLinkReminderEvent({
			classId: "cls-1",
			className: "IELTS Speaking 7.0",
			dateISO: "2026-11-28",
			time: "19:00",
			dur: 90,
			joinUrl: "https://zoom.us/j/123456789",
			studentId: "stu-1",
			studentName: "An",
			studentOrigin: "javascript:alert(1)",
		});
		expect(withoutOrigin.htmlBody).not.toContain("javascript:");
		expect(withoutOrigin.htmlBody).not.toContain("Mở trang chi tiết buổi học");
		expect(withoutOrigin.textBody).not.toContain("javascript:");
	});

	test("assignmentsBulkPublishedEvents — 1 thông báo gộp / học viên, link an toàn không query string, HTML/text liệt kê đủ bài", () => {
		// 1 bài -> giữ nguyên hành vi đơn bài
		const single = assignmentsBulkPublishedEvents({
			batchId: "batch-1",
			classId: "cls-1",
			className: "IELTS 7.0",
			sessionDate: null,
			items: [{ id: "ca-1", title: "Writing Task 2" }],
			due: "2026-12-20",
			studentIds: ["s-1"],
		});
		expect(single).toHaveLength(1);
		expect(single[0]?.idempotencyKey).toBe("assignment_published:ca-1:s-1");
		expect(single[0]?.linkPath).toBe("/learn/quizzes/ca-1");

		// 3 bài không gắn buổi -> /assignments, liệt kê đủ 3 tên trong body
		const threeNoSession = assignmentsBulkPublishedEvents({
			batchId: "batch-3",
			classId: "cls-1",
			className: "IELTS <Bridge>",
			sessionDate: null,
			items: [
				{ id: "ca-1", title: "Reading P1" },
				{ id: "ca-2", title: "Reading P2" },
				{ id: "ca-3", title: "Writing <Task 2>" },
			],
			due: "2026-12-20",
			dueAt: new Date(Date.parse("2026-12-20T23:59:00+07:00")).toISOString(),
			studentIds: ["s-1", "s-2"],
			studentOrigin: "https://lms.msmy.io.vn/student///",
		});
		expect(threeNoSession).toHaveLength(2);
		for (const [idx, ev] of threeNoSession.entries()) {
			const sid = idx === 0 ? "s-1" : "s-2";
			expect(ev.eventType).toBe("assignment_published");
			expect(eventGroupOf(ev.eventType)).toBe("assignment");
			expect(ev.idempotencyKey).toBe(
				`assignment_published_bulk:batch-3:${sid}`,
			);
			expect(ev.refType).toBe("class_assignment_batch");
			expect(ev.refId).toBe("batch-3");
			expect(ev.linkPath).toBe("/assignments");
			expect(ev.linkPath).not.toContain("?");
			expect(ev.title).toBe("3 bài tập mới");
			expect(ev.body).toContain("Reading P1, Reading P2, Writing <Task 2>");
			expect(ev.body).toContain("23:59 20/12/2026");
			expect(ev.htmlBody).toContain(
				"https://lms.msmy.io.vn/student/learn/quizzes/ca-1",
			);
			expect(ev.htmlBody).toContain(
				"https://lms.msmy.io.vn/student/learn/quizzes/ca-3",
			);
			expect(ev.htmlBody).toContain(
				'href="https://lms.msmy.io.vn/student/assignments"',
			);
			expect(ev.htmlBody).toContain("Writing &lt;Task 2&gt;");
			expect(ev.htmlBody).not.toContain("<Task 2>");
			expect(ev.textBody).toContain(
				"https://lms.msmy.io.vn/student/learn/quizzes/ca-2",
			);
		}

		// 5 bài có gắn buổi -> link tới buổi học, body tóm tắt 2 bài đầu + "và 3 bài khác"
		const fiveWithSession = assignmentsBulkPublishedEvents({
			batchId: "batch-5",
			classId: "cls 1",
			className: "IELTS 7.0",
			sessionDate: "2026-12-18",
			items: [
				{ id: "ca-1", title: "Bài 1" },
				{ id: "ca-2", title: "Bài 2" },
				{ id: "ca-3", title: "Bài 3" },
				{ id: "ca-4", title: "Bài 4" },
				{ id: "ca-5", title: "Bài 5" },
			],
			due: "2026-12-20",
			studentIds: ["s-1"],
		});
		expect(fiveWithSession).toHaveLength(1);
		expect(fiveWithSession[0]?.title).toBe("5 bài tập mới");
		expect(fiveWithSession[0]?.body).toContain(
			"Có 5 bài tập mới (Bài 1, Bài 2 và 3 bài khác)",
		);
		expect(fiveWithSession[0]?.linkPath).toBe(
			"/classes/cls%201/sessions/2026-12-18",
		);
		expect(fiveWithSession[0]?.htmlBody).toContain("Bài 5");
		expect(fiveWithSession[0]?.htmlBody).toContain("/learn/quizzes/ca-5");
		expect(fiveWithSession[0]?.textBody).toContain(
			"/classes/cls%201/sessions/2026-12-18",
		);
	});

	test("assignmentDeadlineUpdatedEvents — format hạn cũ/mới (kể cả legacy previousDueAt: null) & idempotencyKey theo editedAtMs", () => {
		const t1 = Date.parse("2026-12-16T08:00:00.000Z");
		const t2 = Date.parse("2026-12-16T08:05:00.000Z");

		const withDueAt = assignmentDeadlineUpdatedEvents({
			classAssignmentId: "ca-1",
			title: "Writing Task 2",
			previousDue: "2026-12-10",
			previousDueAt: "2026-12-10T16:59:00.000Z",
			due: "2026-12-20",
			dueAt: "2026-12-20T14:30:00.000Z",
			editedAtMs: t1,
			studentIds: ["s-1", "s-2"],
		});

		expect(withDueAt).toHaveLength(2);
		for (const [idx, ev] of withDueAt.entries()) {
			const sid = idx === 0 ? "s-1" : "s-2";
			expect(ev.eventType).toBe("assignment_deadline_updated");
			expect(eventGroupOf(ev.eventType)).toBe("assignment");
			expect(ev.idempotencyKey).toBe(
				`assignment_deadline_updated:ca-1:${t1}:${sid}`,
			);
			expect(ev.title).toBe("Cập nhật hạn nộp bài tập");
			expect(ev.body).toBe(
				"Hạn nộp bài tập “Writing Task 2” đã được giáo viên điều chỉnh từ 23:59 10/12/2026 sang 21:30 20/12/2026.",
			);
			expect(ev.linkPath).toBe("/learn/quizzes/ca-1");
			expect(ev.refType).toBe("class_assignment");
			expect(ev.refId).toBe("ca-1");
			expect(ev.channels).toBeUndefined();
		}

		// Legacy previousDueAt: null fallback dd/mm/yyyy & editedAtMs mới tạo idempotencyKey riêng
		const legacy = assignmentDeadlineUpdatedEvents({
			classAssignmentId: "ca-1",
			title: "Writing Task 2",
			previousDue: "2026-12-16",
			previousDueAt: null,
			due: "2026-12-16",
			dueAt: "2026-12-16T16:59:00.000Z",
			editedAtMs: t2,
			studentIds: ["s-1"],
		});
		expect(legacy).toHaveLength(1);
		expect(legacy[0]?.idempotencyKey).toBe(
			`assignment_deadline_updated:ca-1:${t2}:s-1`,
		);
		expect(legacy[0]?.idempotencyKey).not.toBe(withDueAt[0]?.idempotencyKey);
		expect(legacy[0]?.body).toBe(
			"Hạn nộp bài tập “Writing Task 2” đã được giáo viên điều chỉnh từ 16/12/2026 sang 23:59 16/12/2026.",
		);
	});
});
