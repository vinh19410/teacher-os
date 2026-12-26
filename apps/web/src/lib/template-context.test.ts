// @vitest-environment jsdom

import type { PaymentInstructions } from "@teacher-os/api/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassGroup, Invoice, Student } from "./mock-data";
import {
	buildStudentZaloHref,
	buildTemplateContextVariables,
	copyTextToClipboard,
} from "./template-context";

const sampleStudent: Student = {
	id: "stu-1",
	name: "Nguyễn Minh Anh",
	phone: "0901 234 567",
	zalo: "",
	email: "minhanh@example.com",
	hasPackage: true,
	parent: { name: "Phụ huynh Anh", phone: "0909888777" },
	targetBand: "6.5",
	skills: ["Writing", "Speaking"],
	examDate: "",
	pkg: {
		total: 16,
		done: 5,
		remaining: 11,
		price: 4_800_000,
		mode: "Online",
		start: "2026-11-01",
		expiry: "2027-02-01",
	},
	tags: [],
	notes: "",
	avatar: "MA",
	atRisk: false,
};

const sampleClass: ClassGroup = {
	id: "cls-1",
	name: "IELTS Pre K12",
	level: "5.5",
	type: "ielts",
	skills: ["Reading", "Writing"],
	mode: "Online",
	syllabusId: "sy-1",
	studentIds: ["stu-1", "stu-2"],
	invitedStudentIds: [],
	schedule: '{"days":[2,4],"start":"19:30","end":"21:00"}',
	sessionsDone: 4,
	sessionsTotal: 16,
	status: "active",
	startDate: "2026-11-01",
	tuitionFee: 4_800_000,
	notes: "",
};

const sampleInvoice: Invoice = {
	id: "inv-1111222233334444",
	sid: "stu-1",
	eid: "enr-1",
	amount: 4_800_000,
	paidAmount: 1_800_000,
	status: "unpaid",
	date: "2026-12-01",
	type: "Học phí",
	method: "CK",
	due: "2026-12-10",
	note: "Đợt 1 tháng 12",
	createdAt: 1700000000000,
};

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("buildStudentZaloHref", () => {
	it("prefers numeric zalo digits >= 9 and falls back to phone", () => {
		expect(
			buildStudentZaloHref({ phone: "0901 234 567", zalo: "0912-345-678" }),
		).toBe("https://zalo.me/0912345678");
		expect(buildStudentZaloHref({ phone: "0901 234 567", zalo: "---" })).toBe(
			"https://zalo.me/0901234567",
		);
		expect(buildStudentZaloHref({ phone: "12345", zalo: "" })).toBeNull();
		expect(buildStudentZaloHref(null)).toBeNull();
	});
});

describe("buildTemplateContextVariables", () => {
	it("computes tuition variables using invoiceReceived and payment instructions", () => {
		const payment: PaymentInstructions = {
			invoiceCode: "INV-33334444",
			amount: 4_800_000,
			paidAmount: 1_800_000,
			amountDue: 3_000_000,
			status: "unpaid",
			due: "2026-12-10",
			note: "Đợt 1 tháng 12",
			payable: true,
			bank: {
				brandName: "MB Bank",
				accountNumber: "0929060994",
				holderName: "DO THUC MY",
			},
			memo: "TKP33334444",
		};
		const vars = buildTemplateContextVariables({
			student: sampleStudent,
			cls: sampleClass,
			invoice: sampleInvoice,
			payment,
			payLink: "https://lms.msmy.io.vn/pay/tok-123",
			todayISO: "2026-12-05",
		});

		expect(vars.student_name).toBe("Nguyễn Minh Anh");
		expect(vars.class_name).toBe("IELTS Pre K12");
		expect(vars.teacher_name).toBe("Cô Mỹ");
		expect(vars.today).toBe("05/12/2026");
		expect(vars.invoice_code).toBe("INV-33334444");
		expect(vars.amount).toBe("4.800.000đ");
		expect(vars.remaining_amount).toBe("3.000.000đ");
		expect(vars.due_date).toBe("10/12/2026");
		expect(vars.pay_link).toBe("https://lms.msmy.io.vn/pay/tok-123");
		expect(vars.bank_name).toBe("MB Bank");
		expect(vars.account_number).toBe("0929060994");
		expect(vars.account_holder).toBe("DO THUC MY");
		expect(vars.transfer_memo).toBe("TKP33334444");
		expect(vars.invoice_note).toBe("Đợt 1 tháng 12");
	});

	it("leaves bank fields blank for NO_BANK_LINK and PAID payments and computes paid remaining as 0đ", () => {
		const paidInvoice: Invoice = {
			...sampleInvoice,
			status: "paid",
			paidAmount: 0,
		};
		const paidPayment: PaymentInstructions = {
			invoiceCode: "INV-33334444",
			amount: 4_800_000,
			paidAmount: 4_800_000,
			amountDue: 0,
			status: "paid",
			due: "2026-12-10",
			note: "",
			payable: false,
			reason: "PAID",
		};
		const vars = buildTemplateContextVariables({
			student: sampleStudent,
			invoice: paidInvoice,
			payment: paidPayment,
			todayISO: "2026-12-05",
		});

		expect(vars.remaining_amount).toBe("0đ");
		expect(vars.bank_name).toBe("");
		expect(vars.account_number).toBe("");
		expect(vars.account_holder).toBe("");
		expect(vars.transfer_memo).toBe("");

		const noBankVars = buildTemplateContextVariables({
			student: sampleStudent,
			invoice: sampleInvoice,
			payment: { ...paidPayment, reason: "NO_BANK_LINK" },
			todayISO: "2026-12-05",
		});
		expect(noBankVars.bank_name).toBe("");
		expect(noBankVars.account_number).toBe("");

		for (const badDue of ["2026-02-30", "", "not-a-date", "15/09/2026"]) {
			const invalidDueVars = buildTemplateContextVariables({
				student: sampleStudent,
				invoice: { ...sampleInvoice, due: badDue },
				todayISO: "2026-02-30",
				sessionDateISO: "2026-02-30",
			});
			expect(invalidDueVars.due_date, badDue).toBe("");
			expect(invalidDueVars.today, badDue).toBe("");
			expect(invalidDueVars.session_date, badDue).toBe("");
		}
	});

	it("computes feedback & daily_lesson variables with class-wide student fallback", () => {
		const vars = buildTemplateContextVariables({
			student: null,
			cls: sampleClass,
			sessionDateISO: "2026-12-05",
			sessionTimeRange: "19:30–21:00",
			sessionTopic: "Reading Matching Headings",
			sessionObjectives: "Phân biệt ý chính đoạn",
			sessionAssignments: [
				{ title: "Reading Passage 2", due: "2026-12-07" },
				{ title: "Vocab Unit 4", due: "2026-12-08" },
			],
			sessionJoinUrl: "https://zoom.us/j/999",
			origin: "https://lms.msmy.io.vn",
			todayISO: "2026-12-05",
			defaultClassWideGreeting: "các bạn",
		});

		expect(vars.student_name).toBe("các bạn");
		expect(vars.sessions_progress).toBe("4/16 buổi");
		expect(vars.session_date).toBe("05/12/2026");
		expect(vars.session_time).toBe("19:30–21:00");
		expect(vars.session_topic).toBe("Reading Matching Headings");
		expect(vars.session_objectives).toBe("Phân biệt ý chính đoạn");
		expect(vars.homework).toBe(
			"Reading Passage 2 (hạn 07/12/2026), Vocab Unit 4 (hạn 08/12/2026)",
		);
		expect(vars.session_link).toBe(
			"https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-05",
		);
		expect(vars.zoom_link).toBe("https://zoom.us/j/999");
		expect(vars.week_schedule).toBe("");
		expect(vars.week_lessons).toBe("");
		expect(vars.week_vocabulary).toBe("");
		expect(vars.week_range).toBe("");
	});

	it("maps and trims the 4 optional weekly template variables", () => {
		const vars = buildTemplateContextVariables({
			cls: sampleClass,
			weekSchedule: "  19:00–20:30 (T2+T4)  ",
			weekLessons:
				"  Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21  ",
			weekVocabulary:
				"  Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-7  ",
			weekRange: "  21–27/12  ",
			todayISO: "2026-12-20",
		});

		expect(vars.week_schedule).toBe("19:00–20:30 (T2+T4)");
		expect(vars.week_lessons).toBe(
			"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21",
		);
		expect(vars.week_vocabulary).toBe(
			"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-7",
		);
		expect(vars.week_range).toBe("21–27/12");
	});
});

describe("copyTextToClipboard", () => {
	it("returns true on clipboard write success and false on error or missing API", async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		expect(await copyTextToClipboard("hello")).toBe(true);
		expect(writeText).toHaveBeenCalledWith("hello");

		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: vi.fn(async () => {
					throw new Error("denied");
				}),
			},
		});
		expect(await copyTextToClipboard("hello")).toBe(false);

		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: undefined,
		});
		expect(await copyTextToClipboard("hello")).toBe(false);
	});
});
