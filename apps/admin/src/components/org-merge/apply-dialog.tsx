import type { OrgMergeStudentPairCandidate } from "@teacher-os/api/org-merge-contracts";
import { ConfirmActionDialog } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { DialogAlert } from "@/components/centers/center-ui";
import { CENTER_WAIT_NOTE, teacherLabel } from "./merge-phase";
import { ApprovedPairs } from "./student-pairs";

/** Các cặp hồ sơ của đúng lần xem trước đang được xác nhận. */
export interface PairChoice {
	approved: readonly OrgMergeStudentPairCandidate[];
	/** Số cặp trùng không được ghép; `null` khi làm tiếp và không còn biết con số đó. */
	leftApart: number | null;
}

/** Nói rõ điều gì đổi với giáo viên trước khi dữ liệu đổi. */
export function ApplyDialog({
	teacherName,
	teacherEmail,
	targetName,
	pairs,
	outdated,
	busy,
	onClose,
	onConfirm,
}: {
	teacherName: string;
	teacherEmail: string | null;
	targetName: string;
	pairs: PairChoice;
	/** Vì sao không còn được bấm; có giá trị thì nút xác nhận biến mất. */
	outdated: string | null;
	busy: boolean;
	onClose: () => void;
	onConfirm: () => void;
}) {
	return (
		<ConfirmActionDialog
			open
			title={`Gộp ${teacherName} vào ${targetName}?`}
			description={`Sau khi bấm, với ${teacherLabel({ teacherName, teacherEmail })}:`}
			warning="Hãy báo trước cho giáo viên, và nhờ bộ phận kỹ thuật lưu một mốc khôi phục của cơ sở dữ liệu ngay trước khi bấm."
			confirmLabel="Gộp vào trung tâm"
			cancelLabel={outdated ? "Đóng" : undefined}
			busy={busy}
			onCancel={onClose}
			onConfirm={outdated ? undefined : onConfirm}
		>
			<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
				<li>
					<strong className="font-medium">Chỉ xem được, không lưu được</strong>{" "}
					trong ít nhất khoảng 6 phút, cho tới khi bạn quay lại bấm Hoàn tất.
				</li>
				<li>
					Trở thành <strong className="font-medium">giáo viên đứng lớp</strong>:
					chỉ thấy lớp của mình, không còn thấy học phí và doanh thu.
				</li>
				<li>
					Học phí từ nay{" "}
					<strong className="font-medium">vào tài khoản của trung tâm</strong>.
					Tiền chuyển theo mã QR cũ vẫn được khớp vào hóa đơn.
				</li>
				<li>
					<strong className="font-medium">
						Kết nối ứng dụng AI (MCP) bị tắt hẳn.
					</strong>{" "}
					Hoàn tác cũng không bật lại; khi đó giáo viên phải tạo mới.
				</li>
			</ul>
			<ApprovedPairs pairs={pairs.approved} leftApart={pairs.leftApart ?? 0} />
			{pairs.leftApart === null && (
				<p className="text-sm">
					Các cặp học viên trùng được ghép đúng như đã duyệt ở lần xem trước.
				</p>
			)}
			<p className="text-sm">{CENTER_WAIT_NOTE}</p>
			<p className="text-muted-foreground text-sm">
				Học viên vẫn học và nộp bài bình thường. Bạn hoàn tác được sau này,
				nhưng lớp và nội dung dùng chung tạo sau khi gộp sẽ ở lại trung tâm.
			</p>
			{outdated && <DialogAlert>{outdated}</DialogAlert>}
		</ConfirmActionDialog>
	);
}
