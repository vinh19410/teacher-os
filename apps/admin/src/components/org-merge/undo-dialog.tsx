import type {
	OrgMergeState,
	OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import {
	ConfirmActionDialog,
	formatFeedbackTime,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { DialogAlert } from "@/components/centers/center-ui";
import { formatCount, UndoLinkTable, UndoReasonList } from "./merge-details";
import { useNow } from "./use-merge-control";

function undoEffects(report: OrgMergeUndoReport): string[] {
	const effects: string[] = [];
	if (report.newRows > 0) {
		effects.push(
			`${formatCount(report.newRows)} dòng dữ liệu tạo sau khi gộp trong các lớp này cũng theo về.`,
		);
	}
	if (report.copies > 0) {
		effects.push(
			`${formatCount(report.copies)} nội dung đang dùng ở cả hai nơi được sao thêm một bản.`,
		);
	}
	if (report.creditsNotReturned > 0) {
		effects.push(
			`${formatCount(report.creditsNotReturned)} credit đã tiêu ở trung tâm nên không trả lại.`,
		);
	}
	if (report.oldAccountTransactions > 0) {
		effects.push(
			`${formatCount(report.oldAccountTransactions)} giao dịch, tổng ${formatCount(report.oldAccountAmount)} đ, đã vào tài khoản cũ của giáo viên trong thời gian gộp.`,
		);
	}
	return effects;
}

/**
 * Kết quả kiểm tra trước khi hoàn tác. Hoặc nêu những việc phải làm trước, hoặc
 * hỏi lại với đúng số liệu vừa kiểm.
 */
export function UndoDialog({
	merge,
	report,
	busy,
	onClose,
	onRecheck,
	onConfirm,
}: {
	merge: OrgMergeState;
	report: OrgMergeUndoReport;
	busy: boolean;
	onClose: () => void;
	onRecheck: () => void;
	onConfirm: (checkId: string) => void;
}) {
	const now = useNow(true);
	const { check } = merge;
	if (report.state === "manual") {
		return (
			<ConfirmActionDialog
				open
				title="Chưa hoàn tác được"
				description="Cần xử lý các việc sau trước. Chưa có dữ liệu nào thay đổi."
				confirmLabel="Kiểm tra lại"
				cancelLabel="Đóng"
				busy={busy}
				onCancel={onClose}
				onConfirm={onRecheck}
			>
				<UndoReasonList reasons={report.reasons} />
				<UndoLinkTable links={report.links} />
			</ConfirmActionDialog>
		);
	}
	const usable =
		check !== null &&
		merge.actions.includes("undo") &&
		Date.parse(check.expiresAt) > now;
	const effects = undoEffects(report);
	return (
		<ConfirmActionDialog
			open
			title={`Trả dữ liệu về cho ${merge.teacherName}?`}
			description={`Lớp, học viên và học liệu của ${merge.teacherName} rời ${merge.targetName} và về lại không gian riêng như trước khi gộp.`}
			confirmLabel={usable ? "Hoàn tác" : "Kiểm tra lại"}
			confirmVariant={usable ? "destructive" : "default"}
			busy={busy}
			onCancel={onClose}
			onConfirm={() =>
				usable && check ? onConfirm(check.checkId) : onRecheck()
			}
		>
			<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
				<li>
					Giáo viên chỉ xem được, không lưu được gì trong ít nhất khoảng 6 phút,
					cho tới khi bạn bấm Hoàn tất.
				</li>
				<li>
					Vai trò cũ, tài khoản nhận học phí cũ và kết nối ứng dụng AI của giáo
					viên được trả lại.
				</li>
				<li>Đã bấm thì phải làm tới cùng, không quay lại giữa chừng được.</li>
				{effects.map((effect) => (
					<li key={effect}>{effect}</li>
				))}
			</ul>
			{usable ? (
				<p className="text-muted-foreground text-xs">
					Kết quả kiểm tra dùng được tới {formatFeedbackTime(check.expiresAt)}.
				</p>
			) : (
				<DialogAlert>
					Kết quả kiểm tra này đã cũ. Hãy kiểm tra lại trước khi hoàn tác.
				</DialogAlert>
			)}
		</ConfirmActionDialog>
	);
}
