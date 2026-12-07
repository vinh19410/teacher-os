import type { QuizGradeInput } from "@teacher-os/api/contracts";
import {
	criteriaForSkill,
	criterionLabelForScale,
	formatCriterionScoreForScale,
	formatOverallGrade,
	type GradableSkill,
	type GradingScale,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/**
 * Hộp thoại xác nhận trước khi gửi hoặc cập nhật điểm cuối cùng cho học viên.
 * Khoá Escape / click nền / nút đóng trong lúc request đang chạy để tránh gửi trùng
 * hoặc đóng nhầm trước khi biết kết quả.
 */
export function PublishGradeConfirmModal({
	open,
	isUpdate,
	studentName,
	title,
	skill,
	part,
	gradingScale = "ielts",
	payload,
	annotationCount = 0,
	submitting,
	error,
	onCancel,
	onConfirm,
}: {
	open: boolean;
	isUpdate: boolean;
	studentName: string;
	title: string;
	skill: GradableSkill;
	part: string;
	gradingScale?: GradingScale;
	payload: QuizGradeInput | null;
	annotationCount?: number;
	submitting: boolean;
	error: string | null;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	if (!open || !payload) return null;

	const keys = criteriaForSkill(skill);
	const isComm = gradingScale === "communication_100";
	const overallDisplay = formatOverallGrade(
		overallScoreForScale(
			keys.map((key) => payload.scores[key] ?? 0),
			gradingScale,
		),
		gradingScale,
	);
	const trimmedFeedback = payload.feedback.trim();

	return (
		<Modal
			open={open}
			onClose={() => {
				if (!submitting) onCancel();
			}}
			scrollableBody
			title={
				isUpdate
					? "Xác nhận cập nhật kết quả chấm"
					: "Xác nhận gửi điểm cho học viên"
			}
			description={
				isUpdate
					? `Điểm và nhận xét mới sẽ cập nhật trực tiếp trên kết quả của học viên ${studentName}.`
					: `Kết quả cuối cùng sẽ được gửi ngay cho học viên ${studentName} và hiển thị trên cổng học viên.`
			}
			footer={
				<>
					<Button
						type="button"
						variant="outline"
						disabled={submitting}
						data-testid="cancel-publish-grade"
						onClick={onCancel}
					>
						Hủy
					</Button>
					<Button
						type="button"
						variant="primary"
						disabled={submitting}
						data-testid="confirm-publish-grade"
						onClick={() => {
							if (!submitting) onConfirm();
						}}
					>
						{submitting
							? isUpdate
								? "Đang cập nhật…"
								: "Đang gửi điểm…"
							: isUpdate
								? "Xác nhận cập nhật"
								: "Xác nhận gửi điểm"}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-4">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<div className="mb-1 flex flex-wrap items-center gap-1.5">
							<p className="text-muted-foreground text-xs">{studentName}</p>
							<Badge variant={isComm ? "secondary" : "outline"}>
								{isComm ? "Giao tiếp · Thang 100" : "IELTS · Band 0–9"}
							</Badge>
						</div>
						<p className="break-words font-medium text-foreground text-sm">
							{title}
						</p>
					</div>
					<div className="shrink-0 text-right">
						<div className="text-muted-foreground text-xs">
							{isComm ? "Điểm tổng" : "Band tổng"}
						</div>
						<div
							data-testid="confirm-publish-band"
							className="font-semibold text-2xl text-foreground tabular-nums leading-tight"
						>
							{overallDisplay}
						</div>
					</div>
				</div>

				<dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 border-border border-t pt-3 text-sm sm:grid-cols-2">
					{keys.map((key) => (
						<div
							key={key}
							className="flex items-baseline justify-between gap-2"
						>
							<dt className="text-muted-foreground text-xs">
								{criterionLabelForScale(skill, key, part, gradingScale)}
							</dt>
							<dd className="font-semibold text-foreground tabular-nums">
								{formatCriterionScoreForScale(
									payload.scores[key] ?? 0,
									gradingScale,
								)}
							</dd>
						</div>
					))}
				</dl>

				<div className="flex flex-col gap-1.5 border-border border-t pt-3">
					<span className="font-medium text-muted-foreground text-xs">
						Nhận xét cho học viên
					</span>
					{trimmedFeedback.length > 0 ? (
						<p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background px-3 py-2 text-foreground text-sm">
							{payload.feedback}
						</p>
					) : (
						<p className="text-muted-foreground text-sm italic">
							Chưa có nhận xét tổng cho học viên.
						</p>
					)}
				</div>

				{annotationCount > 0 && (
					<p className="text-muted-foreground text-xs">
						Kèm {annotationCount} chú thích trên bài viết.
					</p>
				)}
			</div>

			{error !== null && (
				<p role="alert" className="text-destructive text-sm">
					{error}
				</p>
			)}
		</Modal>
	);
}
