import { QueryClientContext } from "@tanstack/react-query";
import {
	CLASS_ASSIGNMENT_BULK_MAX_PROMPTS,
	CLASS_ASSIGNMENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { useContext, useState } from "react";
import { toast } from "sonner";
import { fmtDueDisplay } from "@/components/assignments/assignment-status";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { formatSessionDate } from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import { examLockText, isExamLocked } from "@/lib/exam-lock";
import { notificationLogsAllQueryKey } from "@/lib/repos/notifications";
import {
	type AssignedWork,
	groupDeliveries,
	partsOfWork,
	wholeDelivery,
} from "@/lib/test-delivery";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";

function noopClose() {
	// Khóa đóng hộp thoại trong khi đang mở bài.
}

export interface ReleaseAssignmentsModalProps {
	/** Bài giáo viên vừa bấm "Mở sớm"; đổi bài thì đặt `key` mới. */
	assignment: AssignedWork;
	className?: string;
	onClose: () => void;
}

/** Mở sớm bài của buổi thi cho cả lớp. Một buổi thi thường có nhiều đề nên các
 * đề còn khóa của cùng buổi được chọn sẵn. Bộ đề mở trọn bộ nên là một dòng. */
export function ReleaseAssignmentsModal({
	assignment,
	className,
	onClose,
}: ReleaseAssignmentsModalProps) {
	const { data } = useData();
	const queryClient = useContext(QueryClientContext);
	const submit = useKernelFormSubmit();
	// Chụp lúc mở: dữ liệu tải lại giữa chừng không được làm danh sách nhảy.
	const [papers] = useState<AssignedWork[]>(() => {
		const all = data.classAssignments ?? [];
		const opened = wholeDelivery(all, assignment);
		return [
			opened,
			...groupDeliveries(all).filter(
				(ca) =>
					ca.id !== opened.id &&
					ca.classId === assignment.classId &&
					assignment.sessionDate != null &&
					ca.sessionDate === assignment.sessionDate &&
					isExamLocked(ca),
			),
		];
	});
	const [selectedIds, setSelectedIds] = useState<string[]>(() =>
		papers.slice(0, CLASS_ASSIGNMENT_BULK_MAX_PROMPTS).map((ca) => ca.id),
	);
	const selected = papers.filter((ca) => selectedIds.includes(ca.id));
	const nowMs = Date.now();
	const overdueCount = selected.filter(
		(ca) => ca.dueAt != null && Date.parse(ca.dueAt) <= nowMs,
	).length;

	const failureStatus = submit.failureError?.status;
	const terminalBlocked =
		failureStatus === 403 ||
		failureStatus === 404 ||
		submit.failureError?.code === CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND;
	const errorMessage =
		failureStatus === 403
			? "Bạn không có quyền mở bài của lớp này."
			: failureStatus === 404
				? "Có bài đã được thu hồi hoặc không còn tồn tại nên chưa mở bài nào. Dữ liệu đã được tải lại."
				: submit.error;

	function toggle(id: string, checked: boolean) {
		if (!submit.submitBlocked && submit.error) submit.reset();
		setSelectedIds((prev) =>
			checked ? [...prev, id] : prev.filter((item) => item !== id),
		);
	}

	function handleRequestClose() {
		if (submit.saving) return;
		submit.reset();
		onClose();
	}

	async function handleConfirm() {
		if (selected.length === 0) return;
		const res = await submit.run({
			type: "release-class-assignments",
			classId: assignment.classId,
			assignmentIds: selected.map((ca) => ca.id),
		});
		if (res?.kind !== "refreshed") return;
		// Máy chủ trả mã của từng phần; với giáo viên cả bộ đề là một bài.
		const { releasedIds } = res;
		const opened = releasedIds
			? selected.filter((ca) =>
					partsOfWork(ca).some((part) => releasedIds.includes(part.id)),
				).length
			: selected.length;
		const notified = res.notifiedStudentCount ?? 0;
		if (notified > 0) {
			void queryClient?.invalidateQueries({
				queryKey: notificationLogsAllQueryKey,
			});
		}
		if (opened > 0 && notified === 0) {
			toast.warning(
				`Đã mở ${opened} bài nhưng chưa học viên nào nhận thông báo. Bạn nhắn lớp giúp nhé.`,
			);
		} else {
			toast.success(
				opened === 0
					? "Bài đã được mở trước đó."
					: `Đã mở ${opened} bài và gửi thông báo cho ${notified} học viên.`,
			);
		}
		onClose();
	}

	async function handleReconcile() {
		if (await submit.reconcile()) {
			toast.success("Đã đồng bộ danh sách bài đã giao.");
			onClose();
		}
	}

	return (
		<Modal
			open
			scrollableBody
			onClose={submit.saving ? noopClose : handleRequestClose}
			title="Mở bài thi sớm?"
			description="Mọi học viên được giao sẽ thấy bài ngay và nhận thông báo. Bài đã mở thì không khóa lại được."
			footer={
				<div className="flex w-full items-center justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={handleRequestClose}
						disabled={submit.saving}
					>
						{terminalBlocked ? "Đóng" : "Để sau"}
					</Button>
					{!terminalBlocked && (
						<Button
							type="button"
							data-testid="release-confirm-btn"
							onClick={() => void handleConfirm()}
							disabled={
								submit.saving || submit.submitBlocked || selected.length === 0
							}
						>
							{submit.saving
								? "Đang mở…"
								: papers.length > 1
									? `Mở ${selected.length} bài`
									: "Mở bài ngay"}
						</Button>
					)}
				</div>
			}
		>
			<p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs tabular-nums">
				{className && <span>{`Lớp ${className}`}</span>}
				{className && assignment.sessionDate && (
					<span aria-hidden="true">·</span>
				)}
				{assignment.sessionDate && (
					<span>{`Buổi ${formatSessionDate(assignment.sessionDate)}`}</span>
				)}
			</p>
			<fieldset
				aria-label="Bài sẽ mở"
				disabled={submit.saving || submit.submitBlocked || terminalBlocked}
				className="min-w-0 divide-y divide-border rounded-md border border-border"
			>
				{papers.map((ca) => {
					const checked = selectedIds.includes(ca.id);
					const meta = `${examLockText(ca) ?? "Đã mở"} · Hạn ${fmtDueDisplay(ca.due, ca.dueAt)} · ${ca.targets.length} học viên${ca.test ? ` · Cả ${ca.test.parts.length} phần cùng mở` : ""}`;
					const body = (
						<span className="min-w-0 flex-1">
							<span className="block break-words font-medium text-foreground text-sm">
								{ca.title}
							</span>
							<span className="block text-muted-foreground text-xs tabular-nums">
								{meta}
							</span>
						</span>
					);
					// Chỉ có một bài thì không có gì để chọn.
					if (papers.length === 1) {
						return (
							<div key={ca.id} className="flex p-3">
								{body}
							</div>
						);
					}
					return (
						<label
							key={ca.id}
							className="flex min-h-11 cursor-pointer items-start gap-3 p-3 hover:bg-muted/30"
						>
							<input
								type="checkbox"
								checked={checked}
								disabled={
									!checked &&
									selectedIds.length >= CLASS_ASSIGNMENT_BULK_MAX_PROMPTS
								}
								onChange={(e) => toggle(ca.id, e.target.checked)}
								className="mt-0.5 size-4 shrink-0 accent-primary outline-none focus-visible:shadow-[var(--focus-ring)]"
							/>
							{body}
						</label>
					);
				})}
			</fieldset>
			{overdueCount > 0 && (
				<p
					role="note"
					data-testid="release-overdue-note"
					className="rounded-md border border-warn/60 bg-warn-soft px-3 py-2.5 text-foreground text-xs leading-relaxed"
				>
					{`${overdueCount} bài đã quá hạn nộp. Khi mở, hạn sẽ chuyển thành 23:59 hôm nay.`}
				</p>
			)}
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
