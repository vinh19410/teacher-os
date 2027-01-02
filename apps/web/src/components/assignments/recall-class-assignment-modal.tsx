import { CLASS_ASSIGNMENT_ERROR_CODES } from "@teacher-os/api/contracts";
import { AlertTriangle } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { fmtDueDisplay } from "@/components/assignments/assignment-status";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { isSubmissionTargetSubmitted } from "@/lib/class-card-stats";
import { formatSessionDate } from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import { isHttpError } from "@/lib/kernel-load-state";
import { type AssignedWork, wholeDelivery } from "@/lib/test-delivery";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";

function noopClose() {
	// Khóa đóng hộp thoại trong khi đang thu hồi bài tập.
}

export interface RecallClassAssignmentModalProps {
	open: boolean;
	/** Một bài, hoặc một phần bất kỳ của bộ đề: bộ đề luôn được thu hồi trọn bộ. */
	assignment: AssignedWork | null;
	className?: string;
	onClose: () => void;
	onRecalled?: (assignmentId: string) => void;
}

export function RecallClassAssignmentModal({
	open,
	assignment: target,
	className,
	onClose,
	onRecalled,
}: RecallClassAssignmentModalProps) {
	const { data, refresh } = useData();
	const assignment =
		target && wholeDelivery(data.classAssignments ?? [], target);
	const test = assignment?.test;
	const noun = test ? "bộ đề" : "bài tập";
	const submit = useKernelFormSubmit();
	const resetSubmitRef = useRef(submit.reset);
	resetSubmitRef.current = submit.reset;

	const assignmentId = target?.id ?? null;
	const prevTargetRef = useRef<{ open: boolean; id: string | null }>({
		open: false,
		id: null,
	});
	useEffect(() => {
		const prev = prevTargetRef.current;
		if (open && (!prev.open || prev.id !== assignmentId)) {
			resetSubmitRef.current();
		}
		prevTargetRef.current = { open, id: assignmentId };
	}, [open, assignmentId]);

	function handleRequestClose() {
		if (submit.saving) return;
		submit.reset();
		onClose();
	}

	async function handleConfirm() {
		if (!target || !assignment) return;
		const res = await submit.run({
			type: "recall-class-assignment",
			classId: assignment.classId,
			assignmentId: assignment.id,
			...(test ? { deliveryKey: test.key } : {}),
		});
		if (!res) return;
		if (res.kind === "refreshed") {
			const deletedDrafts = res.deletedDraftCount ?? 0;
			toast.success(
				deletedDrafts > 0
					? `Đã thu hồi ${noun} và xoá ${deletedDrafts} bản làm dở.`
					: `Đã thu hồi ${noun}.`,
			);
			submit.reset();
			onRecalled?.(target.id);
			onClose();
			return;
		}
		if (
			res.kind === "definite-failure" &&
			res.status === 404 &&
			!res.code &&
			!(isHttpError(res.error) && res.error.code)
		) {
			void refresh();
		}
	}

	async function handleReconcile() {
		if (!target) return;
		const ok = await submit.reconcile();
		if (ok) {
			toast.success("Đã đồng bộ danh sách bài đã giao.");
			submit.reset();
			onRecalled?.(target.id);
			onClose();
		}
	}

	if (!assignment) return null;

	const totalTargets = assignment.targets.length;
	const submittedCount = assignment.targets.filter((t) =>
		isSubmissionTargetSubmitted(t),
	).length;
	const inProgressCount = assignment.inProgressCount ?? 0;

	const failureCode = submit.failureError?.code;
	const failureStatus = submit.failureError?.status;
	const terminalBlocked =
		failureStatus === 403 ||
		failureStatus === 404 ||
		failureCode === CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND ||
		failureCode === CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_IN_TEST ||
		failureCode === CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS;

	const errorMessage =
		failureStatus === 403
			? "Bạn không có quyền thu hồi bài tập này."
			: failureStatus === 404 && !failureCode
				? "Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại."
				: submit.error;

	return (
		<Modal
			open={open}
			onClose={submit.saving ? noopClose : handleRequestClose}
			title={`Thu hồi ${noun} đã giao?`}
			description={
				test
					? `Cả ${test.parts.length} phần của bộ đề sẽ bị gỡ khỏi lớp học và danh sách bài của học viên.`
					: "Lượt giao bài này sẽ bị gỡ khỏi lớp học và danh sách bài của học viên."
			}
			footer={
				<div className="flex w-full items-center justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={handleRequestClose}
						disabled={submit.saving}
					>
						{terminalBlocked ? "Đóng" : "Giữ lại"}
					</Button>
					{!terminalBlocked && (
						<Button
							type="button"
							variant="destructive"
							onClick={() => void handleConfirm()}
							disabled={submit.saving || submit.submitBlocked}
						>
							{submit.saving ? "Đang thu hồi…" : `Thu hồi ${noun}`}
						</Button>
					)}
				</div>
			}
		>
			<div className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-sm">
				<p className="break-words font-medium text-foreground">
					{assignment.title}
				</p>
				<p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs tabular-nums">
					{className && <span>{`Lớp ${className}`}</span>}
					{className && <span aria-hidden="true">·</span>}
					{assignment.sessionDate && (
						<>
							<span>{`Buổi ${formatSessionDate(assignment.sessionDate)}`}</span>
							<span aria-hidden="true">·</span>
						</>
					)}
					<span>{`Hạn ${fmtDueDisplay(assignment.due, assignment.dueAt)}`}</span>
					<span aria-hidden="true">·</span>
					<span>{`${submittedCount}/${totalTargets} đã nộp`}</span>
				</p>
			</div>

			{inProgressCount > 0 && (
				<div
					role="note"
					data-testid="recall-in-progress-warning"
					className="flex items-start gap-2.5 rounded-md border border-warn/60 bg-warn-soft px-3 py-2.5 text-foreground text-xs leading-relaxed"
				>
					<AlertTriangle
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-warn"
					/>
					<p>
						{`${test ? "Ít nhất" : "Hiện có"} ${inProgressCount} học viên đang làm dở ${test ? "bộ đề" : "bài"} này. Nếu thu hồi, các bản nháp (bài viết hoặc file ghi âm đang làm dở) sẽ bị xoá vĩnh viễn.`}
					</p>
				</div>
			)}

			<p className="text-muted-foreground text-sm leading-relaxed">
				Hệ thống sẽ thu hồi âm thầm (không gửi thêm email hay thông báo mới cho
				học viên), huỷ các email giao bài chưa gửi và ẩn thông báo cũ của lượt
				giao này.
				{inProgressCount === 0
					? " Nếu học viên vừa mở làm dở trước lúc thu hồi, bản nháp chưa nộp cũng sẽ bị xoá."
					: ""}{" "}
				Đề gốc trong Ngân hàng bài tập vẫn được giữ nguyên.
			</p>

			{errorMessage && (
				<p role="alert" className="font-medium text-destructive text-sm">
					{errorMessage}
				</p>
			)}
			{submit.notice && (
				<KernelSubmitNotice
					notice={submit.notice}
					onReconcile={() => void handleReconcile()}
					disabled={submit.saving}
				/>
			)}
		</Modal>
	);
}
