import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
	WeeklyReportConfigResponse,
	WeeklyReportPreviewResponse,
} from "@teacher-os/api/weekly-student-report-contracts";
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { fmtViInt } from "@/components/analytics/question-type-stats-search";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
	formatWeeklyReportApiError,
	sendWeeklyReportNow,
	weeklyReportConfigQueryKey,
	weeklyReportRunsAllQueryKey,
} from "@/lib/repos/weekly-reports";
import {
	formatVietnamDateTime,
	formatWeeklyReportPeriod,
} from "./weekly-report-search";

export interface WeeklyReportSendModalProps {
	open: boolean;
	onClose: () => void;
	config?: WeeklyReportConfigResponse;
	preview?: WeeklyReportPreviewResponse;
	isConfigDirty: boolean;
	lastSentThisWeekAt: string | null;
}

export function WeeklyReportSendModal({
	open,
	onClose,
	config,
	preview,
	isConfigDirty,
	lastSentThisWeekAt,
}: WeeklyReportSendModalProps) {
	const queryClient = useQueryClient();
	const [sendError, setSendError] = useState<string | null>(null);

	useEffect(() => {
		if (open) setSendError(null);
	}, [open]);

	const sendMutation = useMutation({
		mutationFn: () => sendWeeklyReportNow({}),
		onSuccess: (res) => {
			void queryClient.invalidateQueries({
				queryKey: weeklyReportRunsAllQueryKey,
			});
			void queryClient.invalidateQueries({
				queryKey: weeklyReportConfigQueryKey,
			});
			if (res.queued) {
				toast.success(
					`Đã xếp hàng gửi ${res.batchCount} phần báo cáo tới ${res.recipientEmail}.`,
				);
			} else if (res.status === "sent") {
				toast.success(
					`Đã gửi báo cáo tuần tới ${res.recipientEmail} (${fmtViInt(res.studentCount)} học viên).`,
				);
			} else if (res.status === "partial_failed") {
				toast.error(
					`Chỉ gửi được ${res.batchesSent}/${res.batchCount} phần báo cáo. Bạn có thể bấm Gửi lại ở lịch sử.`,
				);
			} else {
				toast.error(
					res.lastError ||
						"Không gửi được báo cáo tuần. Bạn có thể bấm Gửi lại ở lịch sử.",
				);
			}
			onClose();
		},
		onError: (err) => {
			setSendError(
				formatWeeklyReportApiError(
					err,
					"Không thể gửi báo cáo tuần lúc này. Vui lòng thử lại.",
				),
			);
			void queryClient.invalidateQueries({
				queryKey: weeklyReportRunsAllQueryKey,
			});
		},
	});

	const isSending = sendMutation.isPending;
	const recipientEmail =
		config?.effectiveRecipientEmail ?? preview?.effectiveRecipientEmail ?? "";
	const isCustomEmail = Boolean(config?.recipientEmail);
	const batchCount = Math.max(1, preview?.estimatedBatches.length ?? 1);

	return (
		<Modal
			open={open}
			onClose={isSending ? () => undefined : onClose}
			title="Xác nhận gửi báo cáo tuần?"
			size="md"
			footer={
				<>
					<Button
						type="button"
						variant="secondary"
						size="sm"
						data-testid="weekly-report-send-cancel-btn"
						disabled={isSending}
						onClick={onClose}
					>
						Hủy
					</Button>
					<Button
						type="button"
						variant="primary"
						size="sm"
						data-testid="weekly-report-send-confirm-btn"
						disabled={isSending || !recipientEmail}
						onClick={() => sendMutation.mutate()}
					>
						{isSending && (
							<Loader2
								aria-hidden="true"
								className="size-3.5 animate-spin motion-reduce:animate-none"
							/>
						)}
						{isSending ? "Đang gửi báo cáo…" : "Gửi báo cáo ngay"}
					</Button>
				</>
			}
		>
			<div data-testid="weekly-report-send-modal" className="space-y-4">
				<dl className="space-y-2.5 rounded-lg border border-border bg-muted/40 p-4 text-sm">
					<div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
						<dt className="text-muted-foreground">Email nhận</dt>
						<dd
							data-testid="weekly-report-send-modal-recipient"
							className="break-all font-medium text-foreground sm:text-right"
						>
							{recipientEmail || "Chưa cấu hình"}
							{recipientEmail && (
								<span className="ml-1 font-normal text-muted-foreground text-xs">
									({isCustomEmail ? "Email tùy chỉnh" : "Email mặc định"})
								</span>
							)}
						</dd>
					</div>
					<div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
						<dt className="text-muted-foreground">Kỳ báo cáo</dt>
						<dd
							data-testid="weekly-report-send-modal-period"
							className="font-medium text-foreground tabular-nums sm:text-right"
						>
							{preview
								? formatWeeklyReportPeriod(preview.window)
								: "Tuần hiện tại"}
						</dd>
					</div>
					<div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
						<dt className="text-muted-foreground">Chế độ gửi</dt>
						<dd
							data-testid="weekly-report-send-modal-mode"
							className="font-medium text-foreground tabular-nums sm:text-right"
						>
							{batchCount > 1
								? `1 email tổng hợp · Tự chia ${batchCount} phần`
								: "1 email tổng hợp (1 phần)"}
						</dd>
					</div>
					<div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
						<dt className="text-muted-foreground">Số học viên</dt>
						<dd
							data-testid="weekly-report-send-modal-count"
							className="font-medium text-foreground tabular-nums sm:text-right"
						>
							{preview
								? `${fmtViInt(preview.summary.totalStudents)} học viên đang học (${fmtViInt(preview.summary.attentionCount)} cần chú ý)`
								: "—"}
						</dd>
					</div>
				</dl>

				{isConfigDirty && (
					<div
						data-testid="weekly-report-send-modal-dirty-warning"
						className="flex items-start gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
					>
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-warn"
						/>
						<p>
							Bạn có thay đổi cấu hình chưa lưu. Lượt gửi ngay sẽ dùng cấu hình
							đã lưu gần nhất ({recipientEmail || "chưa có email"}).
						</p>
					</div>
				)}

				{lastSentThisWeekAt && (
					<div
						data-testid="weekly-report-send-modal-duplicate-warning"
						className="flex items-start gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
					>
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-warn"
						/>
						<p className="tabular-nums">
							Kỳ báo cáo này đã được gửi lúc{" "}
							{formatVietnamDateTime(lastSentThisWeekAt)}. Xác nhận để gửi thêm
							1 bản cập nhật thủ công.
						</p>
					</div>
				)}

				{sendError && (
					<div
						role="alert"
						className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-soft/60 px-3.5 py-2.5 text-foreground text-xs"
					>
						<AlertCircle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-destructive"
						/>
						<p>{sendError}</p>
					</div>
				)}
			</div>
		</Modal>
	);
}
