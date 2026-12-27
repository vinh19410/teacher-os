import type { OrgMergeDifference } from "@teacher-os/api/org-merge-contracts";
import { knownTableLabel } from "./merge-texts";

/** Nhiều lên, ít đi, hay vẫn từng ấy dòng nhưng nội dung khác. */
type Direction = "more" | "fewer" | "changed";
const DIRECTIONS: Record<Direction, string> = {
	more: "thêm",
	fewer: "mất",
	changed: "đã đổi",
};

type Text = readonly [what: string, unit: string];

/**
 * Phép so với con số ghi lại lúc vừa chuyển: giá trị phải nói rõ là thêm hay mất.
 * Đơn vị `đ` nghĩa là số lệch là tiền chứ không phải số dòng.
 */
const COMPARED: Record<string, Text> = {
	"money:invoice-amount": ["Tổng tiền các hóa đơn khác lúc vừa chuyển", "đ"],
	"money:transaction-amount": [
		"Tổng tiền các giao dịch ngân hàng khác lúc vừa chuyển",
		"đ",
	],
	"money:matched-transactions": [
		"Số giao dịch đã khớp hóa đơn khác lúc vừa chuyển",
		"giao dịch",
	],
	"money:invoices-not-matching": [
		"Hóa đơn có số đã thu không khớp giao dịch",
		"hóa đơn",
	],
	"money:wallet-source": [
		"Số dư credit ở nơi cũ không khớp sổ credit",
		"credit",
	],
	"money:wallet-center": [
		"Số dư credit của trung tâm không khớp sổ credit",
		"credit",
	],
	"students:active": [
		"Số lượt học viên đang học trong lớp khác lúc vừa chuyển",
		"lượt",
	],
	"surveys:enabled-rules": [
		"Số quy tắc khảo sát đang bật khác lúc vừa chuyển",
		"quy tắc",
	],
};
const COMPARED_GROUPS: Record<string, string> = {
	rows: "Số dòng khác lúc vừa chuyển",
	kept: "Số dòng ở nơi cũ khác lúc vừa chuyển",
};

/** Các phép kiểm khác chỉ có một tên. */
const CHECKS: Record<string, Text> = {
	"people:membership": ["Vai trò của giáo viên chưa đúng", "chỗ"],
	"people:otherMemberships": ["Giáo viên còn thuộc một nơi khác", "nơi"],
	"people:classesWithoutTeacher": ["Lớp chưa được phân cho giáo viên", "lớp"],
	"people:tokensLeftBehind": [
		"Kết nối ứng dụng AI ở nơi cũ chưa tắt",
		"kết nối",
	],
	"people:tokensLeftAtCenter": [
		"Kết nối ứng dụng AI ở trung tâm chưa tắt",
		"kết nối",
	],
	"people:owners": [
		"Dấu giữ riêng còn ở trung tâm trong khi nội dung đã về",
		"mục",
	],
	"people:ownersLost": ["Nội dung riêng mất dấu giữ riêng", "mục"],
	"bank:sourceLink": ["Liên kết ngân hàng ở nơi cũ chưa đúng", "chỗ"],
	"bank:formerAccounts": [
		"Số tài khoản cũ của giáo viên nằm sai nơi",
		"tài khoản",
	],
	"total:invoiceAmount": [
		"Tổng tiền hóa đơn trước và sau khi chuyển không bằng nhau",
		"đ",
	],
	"total:transactionAmount": [
		"Tổng tiền giao dịch trước và sau khi chuyển không bằng nhau",
		"đ",
	],
};

/** Các phép kiểm lặp lại cho từng bảng: `<nhóm>:<bảng>` hoặc `<nhóm>:<bảng>.<cột>`. */
const GROUPS: Record<string, string> = {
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
	direction,
}: Pick<OrgMergeDifference, "check" | "rows"> & { direction?: Direction }): {
	what: string;
	value: string;
} {
	const amount = rows.toLocaleString("vi-VN");
	const way = direction ? DIRECTIONS[direction] : "lệch";
	const compared = COMPARED[check];
	if (compared) {
		return { what: compared[0], value: `${way} ${amount} ${compared[1]}` };
	}
	const known = CHECKS[check];
	if (known) return { what: known[0], value: `${amount} ${known[1]}` };

	const [group = "", name = ""] = check.split(":");
	const table = name.split(".")[0] ?? "";
	const place = knownTableLabel(TABLE_OF[table] ?? table);
	const named = (title: string) => (place ? `${title}: ${place}` : title);
	const comparedGroup = COMPARED_GROUPS[group];
	return comparedGroup
		? { what: named(comparedGroup), value: `${way} ${amount} dòng` }
		: {
				what: named(GROUPS[group] ?? "Chỗ lệch khác"),
				value: `${amount} dòng`,
			};
}
