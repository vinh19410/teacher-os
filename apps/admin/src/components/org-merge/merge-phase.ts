import type {
	OrgMergeAction,
	OrgMergePhase,
	OrgMergeState,
} from "@teacher-os/api/org-merge-contracts";
import { formatFeedbackTime } from "@teacher-os/ui/components/feedback/feedback-ui-utils";

/** Một lượt đang chạy cần chừng này để có kết quả; bấm lại sớm hơn là chen ngang. */
const RUNNING_GRACE_MS = 60_000;

type Tone = "ok" | "warn" | "danger" | "muted";

export interface PhaseView {
	tone: Tone;
	chip: string;
	/** Chuyện gì đã xảy ra. */
	happened: string;
	/** Việc cần làm tiếp; `null` khi không còn việc gì. */
	next: string | null;
}

const PHASES: Record<OrgMergePhase, PhaseView> = {
	checked: {
		tone: "muted",
		chip: "Đã xem trước",
		happened: "Đã xem trước và gộp được. Chưa có dữ liệu nào thay đổi.",
		next: "Xem lại kết quả rồi xác nhận, hoặc hủy nếu không gộp nữa.",
	},
	"check-expired": {
		tone: "muted",
		chip: "Cần xem trước lại",
		happened: "Kết quả xem trước đã quá 15 phút. Chưa có dữ liệu nào thay đổi.",
		next: "Xem trước lại để có số liệu mới, hoặc hủy nếu không gộp nữa.",
	},
	interrupted: {
		tone: "danger",
		chip: "Đang gộp hoặc bị dừng",
		happened:
			"Lượt gộp đang chạy, hoặc đã dừng trước khi chuyển dữ liệu. Chưa thấy dữ liệu nào thay đổi.",
		next: "Chờ một phút. Nếu dòng này vẫn còn, bấm Gộp tiếp hoặc Hủy lần gộp. Cả hai đều an toàn.",
	},
	settling: {
		tone: "danger",
		chip: "Đang chờ đối chiếu",
		happened: "Dữ liệu đã chuyển sang trung tâm, chưa đối chiếu.",
		next: "Hết giờ chờ, bấm Hoàn tất để đối chiếu và mở khóa cho giáo viên.",
	},
	"to-verify": {
		tone: "danger",
		chip: "Cần hoàn tất",
		happened: "Dữ liệu đã chuyển sang trung tâm, chưa đối chiếu.",
		next: "Bấm Hoàn tất ngay để đối chiếu và mở khóa cho giáo viên.",
	},
	merged: {
		tone: "ok",
		chip: "Đã gộp",
		happened: "Đã đối chiếu xong. Giáo viên lưu lại được bình thường.",
		next: null,
	},
	"undo-interrupted": {
		tone: "danger",
		chip: "Đang hoàn tác hoặc bị dừng",
		happened:
			"Lượt hoàn tác đang chạy, hoặc đã dừng trước khi trả dữ liệu. Dữ liệu vẫn ở trung tâm.",
		next: "Chờ một phút. Nếu dòng này vẫn còn, kiểm tra lại để hoàn tác tiếp, hoặc bấm Thôi hoàn tác để giữ bản đã gộp.",
	},
	"undo-settling": {
		tone: "danger",
		chip: "Đang chờ đối chiếu",
		happened: "Dữ liệu đã trả về nơi cũ, chưa đối chiếu.",
		next: "Hết giờ chờ, bấm Hoàn tất để đối chiếu và mở khóa cho giáo viên.",
	},
	"undo-to-verify": {
		tone: "danger",
		chip: "Cần hoàn tất",
		happened: "Dữ liệu đã trả về nơi cũ, chưa đối chiếu.",
		next: "Bấm Hoàn tất ngay để đối chiếu và mở khóa cho giáo viên. Bước này chạy nhiều đợt; dừng giữa chừng thì bấm lại, hệ thống làm tiếp từ chỗ đang dở.",
	},
	released: {
		tone: "warn",
		chip: "Chưa đối chiếu",
		happened:
			"Dữ liệu đã chuyển sang trung tâm và giáo viên lưu lại được, nhưng chưa ai đối chiếu. Lần gộp này còn dở.",
		next: "Tìm ra vì sao Hoàn tất không qua được, hẹn giờ với giáo viên rồi khóa lại để đối chiếu.",
	},
	"undo-released": {
		tone: "warn",
		chip: "Chưa đối chiếu",
		happened:
			"Dữ liệu đã trả về nơi cũ và giáo viên lưu lại được, nhưng chưa ai đối chiếu. Lần hoàn tác này còn dở.",
		next: "Tìm ra vì sao Hoàn tất không qua được, hẹn giờ với giáo viên rồi khóa lại để đối chiếu.",
	},
	undone: {
		tone: "muted",
		chip: "Đã hoàn tác",
		happened: "Dữ liệu đã trở về không gian riêng của giáo viên.",
		next: null,
	},
	cancelled: {
		tone: "muted",
		chip: "Đã hủy",
		happened: "Đã hủy trước khi có dữ liệu nào thay đổi.",
		next: null,
	},
};

/**
 * Những gì hoàn tác không đưa về được. Hiện từ lúc dữ liệu đã trả về và cả sau khi
 * xong, vì số liệu của lần kiểm tra trước đó không còn trên màn hình.
 */
export const UNDONE_LIMITS: {
	phases: ReadonlySet<OrgMergePhase>;
	items: string[];
} = {
	phases: new Set([
		"undo-settling",
		"undo-to-verify",
		"undo-released",
		"undone",
	]),
	items: [
		"Kết nối ứng dụng AI (MCP) của giáo viên vẫn tắt. Giáo viên có dùng thì phải tạo kết nối mới.",
		"Mã QR học phí đã gửi trong thời gian gộp dẫn về tài khoản của trung tâm. Hóa đơn chưa thu đủ cần gửi mã QR mới.",
		"Lớp và nội dung dùng chung tạo sau khi gộp ở lại trung tâm.",
	],
};

/** Điều người của trung tâm cần biết cho tới khi Hoàn tất. */
export const CENTER_WAIT_NOTE =
	"Nhắc trung tâm: cho tới khi Hoàn tất xong, đừng đổi giáo viên của các lớp vừa chuyển, vì việc đó làm Hoàn tất dừng lại. Cả trung tâm cũng tạm không dùng được nút Đã nhận trên hóa đơn; tiền đã thu thì ghi bằng nút Thu ở trang Công nợ.";

/** Như trên, khi dữ liệu đã trả về cho giáo viên. */
export const UNDO_WAIT_NOTE =
	"Nhắc trung tâm và giáo viên: cho tới khi Hoàn tất xong, cả hai bên tạm không dùng được nút Đã nhận trên hóa đơn; tiền đã thu thì ghi bằng nút Thu ở trang Công nợ.";

/** Lời nhắc của lúc dữ liệu đã đổi nơi mà chưa đối chiếu; `null` với các lúc khác. */
export function waitNote(phase: OrgMergePhase): string | null {
	switch (phase) {
		case "settling":
		case "to-verify":
		case "released":
			return CENTER_WAIT_NOTE;
		case "undo-settling":
		case "undo-to-verify":
		case "undo-released":
			return UNDO_WAIT_NOTE;
		default:
			return null;
	}
}

/** Dữ liệu đã chuyển, giáo viên đã được mở khóa, nhưng chưa đối chiếu. */
export const isReleased = ({ phase }: OrgMergeState): boolean =>
	phase === "released" || phase === "undo-released";

/** Đang ở phần hoàn tác: dữ liệu đã hoặc sắp về nơi cũ. */
export const isTakingBack = (phase: OrgMergePhase): boolean =>
	phase.startsWith("undo");

/** Tên kèm email: hai giáo viên có thể trùng tên. Chỉ để hiện, không ghi log. */
export const teacherLabel = ({
	teacherName,
	teacherEmail,
}: Pick<OrgMergeState, "teacherName" | "teacherEmail">): string =>
	teacherEmail ? `${teacherName} (${teacherEmail})` : teacherName;

export const phaseView = (phase: OrgMergePhase): PhaseView => PHASES[phase];

/** Lần gộp đã khép lại, chỉ còn để xem lại. */
export const isPastMerge = ({ phase }: OrgMergeState): boolean =>
	phase === "cancelled" || phase === "undone";

export interface MergeWait {
	until: number;
	/** Đã tới giờ theo máy này nhưng máy chủ chưa mở bước tiếp. */
	due: boolean;
	label: string;
}

/** Đang phải chờ gì; `null` khi các bước trong `actions` bấm được ngay. */
export function mergeWait(merge: OrgMergeState, now: number): MergeWait | null {
	if (merge.phase === "settling" || merge.phase === "undo-settling") {
		const until = Date.parse(merge.continueAt ?? "");
		if (Number.isNaN(until)) return null;
		return {
			until,
			due: now >= until,
			label: `Hoàn tất được từ ${formatFeedbackTime(merge.continueAt)}`,
		};
	}
	if (merge.phase === "interrupted" || merge.phase === "undo-interrupted") {
		const until = Date.parse(merge.lockedAt ?? "") + RUNNING_GRACE_MS;
		if (Number.isNaN(until) || now >= until) return null;
		return {
			until,
			due: false,
			label: `Bấm tiếp được từ ${formatFeedbackTime(new Date(until).toISOString())}`,
		};
	}
	return null;
}

export function formatCountdown(ms: number): string {
	const seconds = Math.max(0, Math.ceil(ms / 1_000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function actionLabel(
	action: Exclude<OrgMergeAction, "undo">,
	phase: OrgMergePhase,
): string {
	switch (action) {
		case "apply":
			return "Gộp tiếp";
		case "finish":
			return "Hoàn tất";
		case "release":
			return "Mở khóa khi chưa đối chiếu…";
		case "resume":
			return "Khóa lại để đối chiếu…";
		case "cancel":
			return phase === "undo-interrupted" ? "Thôi hoàn tác" : "Hủy lần gộp";
		case "undo-check":
			return phase === "undo-interrupted"
				? "Kiểm tra lại để hoàn tác"
				: "Hoàn tác";
	}
}
