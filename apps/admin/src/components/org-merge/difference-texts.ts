import type { OrgMergeDifference } from "@teacher-os/api/org-merge-contracts";
import { deletedQuestion } from "./deleted-questions";
import { knownTableLabel } from "./merge-texts";

type Direction = OrgMergeDifference["direction"];
type Text = readonly [what: string, unit: string];

/** Phép so tổng lúc sau với tổng lúc trước: có thêm hay đã mất bao nhiêu. */
const WAYS: Record<Direction, string> = {
	more: "thêm",
	fewer: "mất",
	changed: "đã đổi",
};
const COMPARED: Record<string, Text> = {
	"money:wallet-source": [
		"Số dư credit ở nơi cũ không khớp sổ credit",
		"credit",
	],
	"money:wallet-center": [
		"Số dư credit của trung tâm không khớp sổ credit",
		"credit",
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
const COMPARED_GROUPS: Record<string, string> = {
	rows: "Số dòng khác lúc vừa chuyển",
	kept: "Số dòng ở nơi cũ khác lúc vừa chuyển",
	total: "Số trước và sau khi chuyển không bằng nhau",
};

/**
 * Phép so từng dòng với chính nó: con số là số dòng, còn chiều cho biết giá trị của
 * các dòng đó đổi ra sao.
 */
const EACH_ROW: Record<string, readonly [...Text, Record<Direction, string>]> =
	{
		"money:invoice-amount": [
			"Hóa đơn có số tiền khác lúc vừa chuyển",
			"hóa đơn",
			{ more: "tăng tiền", fewer: "giảm tiền", changed: "có tăng có giảm" },
		],
		"money:transaction-amount": [
			"Giao dịch ngân hàng có số tiền khác lúc vừa chuyển",
			"giao dịch",
			{ more: "tăng tiền", fewer: "giảm tiền", changed: "có tăng có giảm" },
		],
		"students:active": [
			"Học viên đang học trong lớp khác lúc vừa chuyển",
			"lượt học",
			{
				more: "vào lớp lại",
				fewer: "rời lớp",
				changed: "vào hoặc rời lớp",
			},
		],
		"surveys:enabled-rules": [
			"Quy tắc khảo sát bật, tắt khác lúc vừa chuyển",
			"quy tắc",
			{ more: "vừa bật", fewer: "vừa tắt", changed: "vừa bật hoặc tắt" },
		],
	};

/** Các phép kiểm chỉ đếm số dòng đang sai. */
const CHECKS: Record<string, Text> = {
	"money:matched-transactions": [
		"Giao dịch không còn khớp với hóa đơn",
		"giao dịch",
	],
	"money:invoices-not-matching": [
		"Hóa đơn có số đã thu không khớp giao dịch",
		"hóa đơn",
	],
	"money:paid-without-payment": [
		"Hóa đơn được đánh dấu đã thu mà chưa có đủ khoản thu",
		"hóa đơn",
	],
	"exposed:test": [
		"Bộ đề trong kho chung có chứa đề riêng của giáo viên",
		"bộ đề",
	],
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
	"packages:changed": [
		"Gói học của học viên đang ghi danh đã mất, hoặc có số buổi khác lúc vừa chuyển",
		"lượt học",
	],
	"packages:price": [
		"Gói học của học viên đang ghi danh có giá khác lúc vừa chuyển",
		"lượt học",
	],
	"bank:sourceLink": ["Liên kết ngân hàng ở nơi cũ chưa đúng", "chỗ"],
	"bank:formerAccounts": [
		"Số tài khoản cũ của giáo viên nằm sai nơi",
		"tài khoản",
	],
};

/** Cùng phép kiểm, nhưng máy chủ cho biết người dùng tự đổi được chỗ này. */
const EDITED: Record<string, Text> = {
	"bank:sourceLink": [
		"Liên kết ngân hàng của giáo viên khác lúc trước khi gộp",
		"chỗ",
	],
	"packages:changed": ["Số buổi trong gói học khác lúc vừa chuyển", "lượt học"],
};

/** Các phép kiểm lặp lại cho từng bảng: `<nhóm>:<bảng>` hoặc `<nhóm>:<bảng>.<cột>`. */
const GROUPS: Record<string, string> = {
	unowned: "Mất dấu giữ riêng cho giáo viên",
	"left-behind": "Chưa chuyển hết",
	misplaced: "Nằm sai nơi",
	"points-back": "Còn nối về nơi cũ",
	leftBehind: "Chưa trả về hết",
	homeToCenter: "Còn nối sang trung tâm",
	centerToHome: "Còn nối về giáo viên",
	notRestored: "Chưa trả lại giá trị cũ",
	notRemoved: "Chưa gỡ phần đã thêm",
};

const CONFIRMABLE: ReadonlySet<string> = new Set([
	"students:active",
	"surveys:enabled-rules",
	"packages:changed",
	"bank:sourceLink",
]);

/**
 * Máy chủ cho xác nhận, và màn hình nói được đó là chuyện gì. Người bấm không thể xác
 * nhận một chỗ lệch mà họ chỉ thấy tên kỹ thuật, còn tiền và giá gói học thì không
 * xác nhận bằng mắt, dù câu trả lời có cho phép.
 */
export function canConfirm({
	check,
	acceptable,
	seen,
}: OrgMergeDifference): boolean {
	if (!acceptable || !seen) return false;
	if (CONFIRMABLE.has(check)) return true;
	const [group, table = ""] = check.split(":");
	return group === "rows" && deletedQuestion(table) !== undefined;
}

/** Có thể chỉ là hệ quả của việc bình thường; nói ra để khỏi đi tìm lỗi không có. */
export const DIFFERENCE_NOTES: Record<string, string> = {
	"packages:changed":
		"Ứng dụng tự chỉnh số buổi khi thêm hoặc xóa buổi học, nên có thể chỉ do lịch học vừa đổi.",
};

/**
 * Để biết phải hỏi ai về chuyện gì. Dòng đã xóa thì không còn tên để đọc, nên nói ra
 * câu cần hỏi thay vì bỏ trống.
 */
export function differenceExamples(
	{ check, rows, examples = [] }: OrgMergeDifference,
	who: string,
): string {
	const named = examples.join("; ");
	if (named && check === "bank:sourceLink") return `Phần đã đổi: ${named}.`;
	if (named) {
		return rows > examples.length
			? `Ví dụ: ${named}; và những dòng khác.`
			: `Gồm: ${named}.`;
	}
	const [group, table = ""] = check.split(":");
	const deleted = group === "rows" ? deletedQuestion(table) : undefined;
	return deleted
		? `Các dòng này đã bị xóa nên không còn đọc được tên. Hỏi ${who}: từ lúc chuyển đã ${deleted}, và có chủ ý không.`
		: "Không nêu được tên cụ thể.";
}

/**
 * Chỗ lệch gộp cả phần đã hỏng từ trước khi mở khóa. Nói riêng phần đó ra để không ai
 * nghĩ rằng giáo viên đã làm tất cả.
 */
export function refusedBeforeNote(
	{ check, rows }: Pick<OrgMergeDifference, "check" | "rows">,
	/** Số dòng của phép kiểm này đã lệch khi lần đối chiếu trước bị từ chối. */
	before: number,
): string {
	const unit = EACH_ROW[check]?.[1] ?? CHECKS[check]?.[1] ?? "dòng";
	const was = check.startsWith("rows:") ? "thiếu" : "lệch";
	const first = `Trước khi mở khóa đã ${was} ${before.toLocaleString("vi-VN")} ${unit}; phải sửa phần đó trước.`;
	return rows > before
		? `${first} Phần lệch thêm có từ sau khi mở khóa, xác nhận được khi phần trước đã sửa xong.`
		: first;
}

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

/** Một chỗ lệch bằng câu đọc được, và con số kèm đơn vị; chiều có thể không còn biết. */
export function differenceText({
	check,
	rows,
	direction,
	acceptable,
}: Pick<OrgMergeDifference, "check" | "rows" | "acceptable"> &
	Partial<Pick<OrgMergeDifference, "direction">>): {
	what: string;
	value: string;
} {
	const amount = rows.toLocaleString("vi-VN");
	const way = direction ? WAYS[direction] : "lệch";
	const eachRow = EACH_ROW[check];
	if (eachRow) {
		const [what, unit, changes] = eachRow;
		return {
			what,
			value: `${amount} ${unit}${direction ? ` ${changes[direction]}` : ""}`,
		};
	}
	const compared = COMPARED[check];
	if (compared) {
		return {
			what: compared[0],
			value: `${way} ${amount} ${compared[1]}`,
		};
	}
	const known = (acceptable && EDITED[check]) || CHECKS[check];
	if (known) return { what: known[0], value: `${amount} ${known[1]}` };

	const [group = "", name = ""] = check.split(":");
	const table = name.split(".")[0] ?? "";
	const place = knownTableLabel(TABLE_OF[table] ?? table);
	const named = (title: string) => (place ? `${title}: ${place}` : title);
	const comparedGroup = COMPARED_GROUPS[group];
	return comparedGroup
		? {
				what: named(comparedGroup),
				value: `${way} ${amount} dòng`,
			}
		: {
				what: named(GROUPS[group] ?? "Chỗ lệch khác"),
				value: `${amount} dòng`,
			};
}

/**
 * Cách gỡ một chỗ lệch không xác nhận được mà nguyên nhân đã rõ; `null` khi phải để
 * bộ phận kỹ thuật tìm.
 */
export function differenceFix(
	check: string,
	/** Dữ liệu đã trả về nơi cũ, nên không còn đường hoàn tác. */
	takenBack: boolean,
): string | null {
	if (check === "money:paid-without-payment") {
		const [who, otherwise] = takenBack
			? ["giáo viên", "báo bộ phận kỹ thuật, vì trong ứng dụng không sửa được"]
			: ["chủ trung tâm", "bấm Hoàn tác để trả lần gộp về như cũ"];
		return `Hóa đơn mang dấu đã thu mà không có khoản thu, và trong ứng dụng không bỏ được dấu đó. Nếu tiền đã vào ngân hàng, ${who} mở Học phí, gán khoản tiền ở mục Giao dịch chưa khớp vào đúng hóa đơn cho đủ số tiền, rồi bạn bấm Hoàn tất. Nếu không có khoản chuyển khoản nào, ${otherwise}.`;
	}
	if (check === "packages:price") {
		return "Trong ứng dụng không có chức năng nào đổi giá của gói học, nên đây không phải việc của trung tâm hay giáo viên. Gửi dòng này cho bộ phận kỹ thuật tìm nguyên nhân và sửa lại giá, rồi bạn bấm Hoàn tất.";
	}
	if (check === "people:classesWithoutTeacher") {
		return "Chủ trung tâm mở từng lớp của giáo viên này, gán lại giáo viên cho lớp rồi bạn bấm Hoàn tất.";
	}
	return null;
}
