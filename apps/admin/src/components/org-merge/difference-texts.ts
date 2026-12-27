import type { OrgMergeDifference } from "@teacher-os/api/org-merge-contracts";
import { knownTableLabel } from "./merge-texts";

const count = (rows: number): string => rows.toLocaleString("vi-VN");

type Text = readonly [what: string, value: (rows: number) => string];
const unit =
	(name: string) =>
	(rows: number): string =>
		`${count(rows)} ${name}`;

/** Các phép kiểm chỉ có một tên. */
const CHECKS: Record<string, Text> = {
	// Hai phép này so tổng tiền, nên số lệch là đồng chứ không phải số dòng.
	"money:invoice-amount": [
		"Tổng tiền các hóa đơn khác lúc vừa chuyển",
		unit("đ"),
	],
	"money:transaction-amount": [
		"Tổng tiền các giao dịch ngân hàng khác lúc vừa chuyển",
		unit("đ"),
	],
	"money:matched-transactions": [
		"Giao dịch đã khớp hóa đơn ít hơn lúc vừa chuyển",
		unit("giao dịch"),
	],
	"money:invoices-not-matching": [
		"Hóa đơn có số đã thu không khớp giao dịch",
		unit("hóa đơn"),
	],
	"money:wallet-source": [
		"Số dư credit ở nơi cũ không khớp sổ credit",
		unit("credit"),
	],
	"money:wallet-center": [
		"Số dư credit của trung tâm không khớp sổ credit",
		unit("credit"),
	],
	"students:active": [
		"Số lượt học viên đang học trong lớp khác lúc vừa chuyển",
		unit("lượt"),
	],
	"surveys:enabled-rules": [
		"Số quy tắc khảo sát đang bật khác lúc vừa chuyển",
		unit("quy tắc"),
	],
	"people:membership": ["Vai trò của giáo viên chưa đúng", unit("chỗ")],
	"people:otherMemberships": ["Giáo viên còn thuộc một nơi khác", unit("nơi")],
	"people:classesWithoutTeacher": [
		"Lớp chưa được phân cho giáo viên",
		unit("lớp"),
	],
	"people:tokensLeftBehind": [
		"Kết nối ứng dụng AI ở nơi cũ chưa tắt",
		unit("kết nối"),
	],
	"people:tokensLeftAtCenter": [
		"Kết nối ứng dụng AI ở trung tâm chưa tắt",
		unit("kết nối"),
	],
	"people:owners": [
		"Dấu giữ riêng còn ở trung tâm trong khi nội dung đã về",
		unit("mục"),
	],
	"people:ownersLost": ["Nội dung riêng mất dấu giữ riêng", unit("mục")],
	"bank:sourceLink": ["Liên kết ngân hàng ở nơi cũ chưa đúng", unit("chỗ")],
	"bank:formerAccounts": [
		"Số tài khoản cũ của giáo viên nằm sai nơi",
		unit("tài khoản"),
	],
	"total:invoiceAmount": [
		"Tổng tiền hóa đơn trước và sau khi chuyển không bằng nhau",
		unit("đ"),
	],
	"total:transactionAmount": [
		"Tổng tiền giao dịch trước và sau khi chuyển không bằng nhau",
		unit("đ"),
	],
};

/** Các phép kiểm lặp lại cho từng bảng: `<nhóm>:<bảng>` hoặc `<nhóm>:<bảng>.<cột>`. */
const GROUPS: Record<string, string> = {
	rows: "Ít hơn lúc vừa chuyển",
	kept: "Bị mất ở nơi cũ",
	unowned: "Mất dấu giữ riêng cho giáo viên",
	total: "Số trước và sau khi chuyển không bằng nhau",
	"left-behind": "Chưa chuyển hết",
	misplaced: "Nằm sai nơi",
	"points-back": "Còn nối về nơi cũ",
	leftBehind: "Chưa trả về hết",
	homeToCenter: "Còn nối sang trung tâm",
	centerToHome: "Còn nối về giáo viên",
	notRestored: "Chưa trả lại giá trị cũ",
	notRemoved: "Chưa gỡ phần đã thêm",
};

/** Tên trong phép kiểm khác tên bảng. */
const TABLE_OF: Record<string, string> = {
	prompt: "assignment_prompt",
	test: "assignment_test",
	classes: "class",
	students: "student",
	enrollments: "enrollment",
	lessons: "lesson",
	assignments: "class_assignment",
	attempts: "quiz_attempt",
	invoices: "invoice",
	transactions: "payment_transaction",
};

/** Một chỗ lệch bằng câu đọc được, và con số kèm đơn vị. */
export function differenceText({
	check,
	rows,
}: Pick<OrgMergeDifference, "check" | "rows">): {
	what: string;
	value: string;
} {
	const known = CHECKS[check];
	if (known) return { what: known[0], value: known[1](rows) };
	const [group = "", name = ""] = check.split(":");
	const title = GROUPS[group] ?? "Chỗ lệch khác";
	const table = name.split(".")[0] ?? "";
	const place = knownTableLabel(TABLE_OF[table] ?? table);
	return {
		what: place ? `${title}: ${place}` : title,
		value: `${count(rows)} dòng`,
	};
}
