import type { PaymentInstructions } from "@teacher-os/api/contracts";
import {
	formatViDateDisplay,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { invoiceCode } from "@/lib/format-invoice";
import { formatStudentTarget } from "@/lib/format-student-target";
import type { ClassGroup, Invoice, Student } from "@/lib/mock-data";
import { fmtVND } from "@/lib/mock-data";
import { buildStudentClassSessionUrl } from "@/lib/student-portal-url";
import { invoiceReceived } from "@/lib/tuition-from-kernel";
import { isValidISODate } from "@/lib/week-grid";

export const DEFAULT_TEMPLATE_TEACHER_NAME = "Cô Mỹ";

export function buildStudentZaloHref(
	student: Pick<Student, "phone" | "zalo"> | null | undefined,
): string | null {
	if (!student) return null;
	const zaloDigits = (student.zalo ?? "").replace(/\D+/g, "");
	const phoneDigits = (student.phone ?? "").replace(/\D+/g, "");
	const target = zaloDigits.length >= 9 ? zaloDigits : phoneDigits;
	return target.length >= 9 ? `https://zalo.me/${target}` : null;
}

export interface TemplateContextAssignmentItem {
	title: string;
	due?: string | null;
}

export interface BuildTemplateContextInput {
	student?: Student | null;
	cls?: ClassGroup | null;
	invoice?: Invoice | null;
	payment?: PaymentInstructions | null;
	payLink?: string | null;
	teacherName?: string | null;
	todayISO?: string;
	sessionDateISO?: string | null;
	sessionTimeRange?: string | null;
	sessionTopic?: string | null;
	sessionObjectives?: string | null;
	sessionAssignments?: readonly TemplateContextAssignmentItem[];
	sessionJoinUrl?: string | null;
	weekSchedule?: string | null;
	weekLessons?: string | null;
	weekVocabulary?: string | null;
	weekRange?: string | null;
	origin?: string;
	defaultClassWideGreeting?: string;
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function formatDateSafe(raw: string | null | undefined): string {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed) return "";
	if (ISO_DATE_REGEX.test(trimmed)) {
		return isValidISODate(trimmed) ? formatViDateDisplay(trimmed) : "";
	}
	return trimmed;
}

function formatStrictIsoDate(raw: string | null | undefined): string {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed || !ISO_DATE_REGEX.test(trimmed) || !isValidISODate(trimmed)) {
		return "";
	}
	return formatViDateDisplay(trimmed);
}

function formatFeedbackTarget(student: Student | null | undefined): string {
	if (!student) return "";
	const label = formatStudentTarget(student);
	if (label === "Chưa đặt mục tiêu") return "";
	return label.replace(/^Mục tiêu:\s*/i, "");
}

function formatSessionAssignments(
	items: readonly TemplateContextAssignmentItem[] | undefined,
): string {
	if (!items || items.length === 0) return "";
	return items
		.map((item) => {
			const title = item.title.trim();
			if (!title) return "";
			const dueLabel = item.due ? formatDateSafe(item.due) : "";
			return dueLabel ? `${title} (hạn ${dueLabel})` : title;
		})
		.filter(Boolean)
		.join(", ");
}

/**
 * Tổng hợp map giá trị `{{key}}` từ dữ liệu thật của ứng dụng:
 * - Không bịa thông tin ngân hàng khi `payment.bank` vắng (`NO_BANK_LINK` hoặc `PAID`).
 * - Dùng `invoiceReceived(invoice)` để tính đúng `remaining_amount` cho cả hóa đơn mark-paid thủ công.
 */
export function buildTemplateContextVariables(
	input: BuildTemplateContextInput,
): Record<string, string> {
	const todayISO = input.todayISO ?? vietnamTodayISO();
	const studentName =
		input.student?.name?.trim() || input.defaultClassWideGreeting || "";
	const className = input.cls?.name?.trim() ?? "";
	const teacherName =
		input.teacherName?.trim() || DEFAULT_TEMPLATE_TEACHER_NAME;

	const inv = input.invoice ?? null;
	const received = inv ? invoiceReceived(inv) : 0;
	const remaining = inv ? Math.max(0, inv.amount - received) : 0;
	const dueDateValue = formatStrictIsoDate(inv?.due);

	// Chỉ lấy bank info khi server trả `payment.bank` thật (cả NO_BANK_LINK và PAID đều không có).
	const bank = input.payment?.bank;
	const payTokenLink = input.payLink?.trim() ?? "";

	const sessionsProgress = input.cls
		? `${input.cls.sessionsDone}/${input.cls.sessionsTotal} buổi`
		: input.student?.hasPackage
			? `${input.student.pkg.done}/${input.student.pkg.total} buổi`
			: "";

	const sessionLink =
		input.cls && input.sessionDateISO
			? (buildStudentClassSessionUrl(
					input.cls.id,
					input.sessionDateISO,
					input.origin,
				) ?? "")
			: "";

	return {
		student_name: studentName,
		class_name: className,
		teacher_name: teacherName,
		today: formatDateSafe(todayISO),
		invoice_code: inv
			? (input.payment?.invoiceCode ?? invoiceCode(inv.id))
			: "",
		amount: inv ? fmtVND(inv.amount) : "",
		remaining_amount: inv ? fmtVND(remaining) : "",
		due_date: dueDateValue,
		pay_link: payTokenLink,
		bank_name: bank?.brandName?.trim() ?? "",
		account_number: bank?.accountNumber?.trim() ?? "",
		account_holder: bank?.holderName?.trim() ?? "",
		transfer_memo: input.payment?.memo?.trim() ?? "",
		invoice_note: inv?.note?.trim() ?? "",
		sessions_progress: sessionsProgress,
		target_band: formatFeedbackTarget(input.student),
		session_date: formatDateSafe(input.sessionDateISO),
		session_time: input.sessionTimeRange?.trim() ?? "",
		session_topic: input.sessionTopic?.trim() ?? "",
		session_objectives: input.sessionObjectives?.trim() ?? "",
		homework: formatSessionAssignments(input.sessionAssignments),
		session_link: sessionLink,
		zoom_link: input.sessionJoinUrl?.trim() ?? "",
		week_schedule: input.weekSchedule?.trim() ?? "",
		week_lessons: input.weekLessons?.trim() ?? "",
		week_vocabulary: input.weekVocabulary?.trim() ?? "",
		week_range: input.weekRange?.trim() ?? "",
	};
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
	if (!text) return false;
	if (
		typeof navigator === "undefined" ||
		!navigator.clipboard ||
		typeof navigator.clipboard.writeText !== "function"
	) {
		return false;
	}
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}
