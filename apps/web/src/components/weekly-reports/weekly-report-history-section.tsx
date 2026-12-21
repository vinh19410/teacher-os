import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	WEEKLY_REPORT_RUNS_PAGE_SIZE,
	type WeeklyReportRunItem,
	type WeeklyReportRunStatus,
} from "@teacher-os/api/weekly-student-report-contracts";
import { AlertCircle, Loader2, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { fmtViInt } from "@/components/analytics/question-type-stats-search";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import {
	formatWeeklyReportApiError,
	retryWeeklyReportRun,
	weeklyReportRunsAllQueryKey,
	weeklyReportRunsQueryOptions,
} from "@/lib/repos/weekly-reports";
import {
	formatShortPeriodRange,
	formatVietnamDateTime,
	formatWeeklyReportRunError,
} from "./weekly-report-search";

export interface WeeklyReportHistorySectionProps {
	canManage: boolean;
	historyPage: number;
	onPageChange: (page: number) => void;
	currentRecipientEmail: string | null;
}

const RUN_STATUS_META: Record<
	WeeklyReportRunStatus,
	{ label: string; badgeCls: string; dotCls: string }
> = {
	sent: {
		label: "Đã gửi",
		badgeCls: "border-success/40 bg-success-soft text-foreground",
		dotCls: "bg-success",
	},
	running: {
		label: "Đang gửi",
		badgeCls: "border-warn/50 bg-warn-soft text-foreground",
		dotCls: "bg-warn",
	},
	partial_failed: {
		label: "Gửi một phần",
		badgeCls: "border-warn/50 bg-warn-soft text-foreground",
		dotCls: "bg-warn",
	},
	failed: {
		label: "Lỗi gửi",
		badgeCls: "border-destructive/40 bg-destructive-soft text-foreground",
		dotCls: "bg-destructive",
	},
	skipped: {
		label: "Bỏ qua",
		badgeCls: "border-border bg-muted text-muted-foreground",
		dotCls: "bg-muted-foreground",
	},
};

function canRetryRun(status: WeeklyReportRunStatus): boolean {
	return status === "failed" || status === "partial_failed";
}

export function WeeklyReportHistorySection({
	canManage,
	historyPage,
	onPageChange,
	currentRecipientEmail,
}: WeeklyReportHistorySectionProps) {
	const queryClient = useQueryClient();
	const [retryTarget, setRetryTarget] = useState<WeeklyReportRunItem | null>(
		null,
	);
	const [retryError, setRetryError] = useState<string | null>(null);

	const runsQuery = useQuery({
		...weeklyReportRunsQueryOptions(
			{ page: historyPage },
			{ enabled: canManage },
		),
		refetchInterval: (query) =>
			query.state.data?.rows.some((row) => row.status === "running")
				? 2500
				: false,
	});

	useEffect(() => {
		if (isHttpError(runsQuery.error) && runsQuery.error.status === 401) {
			reauth();
		}
	}, [runsQuery.error]);

	const retryMutation = useMutation({
		mutationFn: (runId: string) => retryWeeklyReportRun(runId),
		onSuccess: (res) => {
			void queryClient.invalidateQueries({
				queryKey: weeklyReportRunsAllQueryKey,
			});
			if (res.queued) {
				toast.success(
					`Đã xếp hàng gửi lại các phần chưa gửi tới ${res.recipientEmail}.`,
				);
			} else if (res.status === "sent") {
				toast.success(`Đã gửi lại báo cáo tuần tới ${res.recipientEmail}.`);
			} else if (res.status === "partial_failed") {
				toast.error(
					`Gửi lại hoàn tất một phần (${res.batchesSent}/${res.batchCount}).`,
				);
			} else {
				toast.error(res.lastError || "Gửi lại báo cáo tuần chưa thành công.");
			}
			setRetryTarget(null);
			setRetryError(null);
		},
		onError: (err) => {
			setRetryError(
				formatWeeklyReportApiError(err, "Không thể gửi lại lượt báo cáo này."),
			);
			void queryClient.invalidateQueries({
				queryKey: weeklyReportRunsAllQueryKey,
			});
		},
	});

	// R-10: Ẩn toàn bộ khối lịch sử gửi khi không có quyền quản lý.
	if (!canManage) {
		return null;
	}

	const data = runsQuery.data;
	const rows = data?.rows ?? [];
	const total = data?.total ?? 0;
	const pageSize = data?.pageSize ?? WEEKLY_REPORT_RUNS_PAGE_SIZE;
	const pageCount = Math.max(1, Math.ceil(total / pageSize));
	const isRetrying = retryMutation.isPending;

	const openRetryDialog = (run: WeeklyReportRunItem) => {
		setRetryError(null);
		setRetryTarget(run);
	};

	const effectiveRetryEmail =
		currentRecipientEmail ?? retryTarget?.recipientEmail ?? "";

	return (
		<section
			data-testid="weekly-report-history-section"
			className="min-w-0 space-y-3"
		>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h2 className="font-semibold text-base text-foreground tracking-tight">
					Lịch sử gửi báo cáo tuần
				</h2>
				{data && (
					<span className="text-muted-foreground text-xs tabular-nums">
						{fmtViInt(total)} lượt gửi
					</span>
				)}
			</div>

			{runsQuery.isPending && !data && (
				<Card className="space-y-2.5 p-4 sm:p-5">
					{["h1", "h2", "h3", "h4"].map((id) => (
						<div
							key={id}
							className="h-9 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none"
						/>
					))}
				</Card>
			)}

			{runsQuery.error && !data && (
				<div
					role="alert"
					className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive-soft/50 p-5 text-foreground"
				>
					<div className="flex items-start gap-2.5">
						<AlertCircle
							aria-hidden="true"
							className="mt-0.5 size-5 shrink-0 text-destructive"
						/>
						<div className="space-y-1">
							<p className="font-semibold text-sm">
								Không tải được lịch sử gửi báo cáo tuần
							</p>
							<p className="text-muted-foreground text-xs">
								{formatWeeklyReportApiError(
									runsQuery.error,
									"Vui lòng thử lại sau ít phút.",
								)}
							</p>
						</div>
					</div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => {
							void runsQuery.refetch();
						}}
					>
						Thử lại
					</Button>
				</div>
			)}

			{data && rows.length === 0 && (
				<Card
					data-testid="weekly-report-history-empty"
					className="flex flex-col items-center gap-2 p-8 text-center"
				>
					<h3 className="font-semibold text-foreground text-sm">
						Chưa có lượt gửi báo cáo tuần nào
					</h3>
					<p className="max-w-md text-muted-foreground text-xs">
						Khi đến lịch Thứ 7 tự động hoặc bạn bấm Gửi báo cáo ngay, lịch sử
						gửi sẽ xuất hiện tại đây.
					</p>
				</Card>
			)}

			{data && rows.length > 0 && (
				<>
					{/* Desktop & Tablet >= md */}
					<div
						data-testid="weekly-report-history-table"
						className="hidden overflow-x-auto rounded-xl border border-border bg-card shadow-sm md:block"
					>
						<table className="w-full border-collapse text-sm">
							<thead>
								<tr className="border-border border-b bg-muted/40 text-muted-foreground text-xs">
									<th className="whitespace-nowrap px-3 py-3 text-left font-medium">
										Thời gian gửi
									</th>
									<th className="whitespace-nowrap px-3 py-3 text-left font-medium">
										Kỳ báo cáo
									</th>
									<th className="whitespace-nowrap px-3 py-3 text-left font-medium">
										Nguồn
									</th>
									<th className="px-3 py-3 text-left font-medium">
										Email nhận
									</th>
									<th className="whitespace-nowrap px-3 py-3 text-right font-medium">
										Học viên
									</th>
									<th className="whitespace-nowrap px-3 py-3 text-left font-medium">
										Trạng thái
									</th>
									<th className="whitespace-nowrap px-3 py-3 text-right font-medium">
										Thao tác
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border">
								{rows.map((run) => {
									const statusMeta = RUN_STATUS_META[run.status];
									const err = formatWeeklyReportRunError(run.lastError);
									const periodLabel = formatShortPeriodRange(
										run.weekStartIso,
										run.weekEndIso,
									);
									return (
										<tr
											key={run.id}
											data-testid={`weekly-report-history-row-${run.id}`}
											className="transition-colors hover:bg-muted/30"
										>
											<td className="whitespace-nowrap px-3 py-3 text-muted-foreground text-xs tabular-nums">
												{formatVietnamDateTime(run.sentAt ?? run.startedAt)}
											</td>
											<td className="whitespace-nowrap px-3 py-3 text-foreground text-xs tabular-nums">
												{periodLabel}
											</td>
											<td className="whitespace-nowrap px-3 py-3">
												<span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-foreground text-xs">
													{run.triggerSource === "cron"
														? "Tự động"
														: "Thủ công"}
												</span>
											</td>
											<td className="max-w-[240px] px-3 py-3 text-xs">
												<div className="break-all font-medium text-foreground">
													{run.recipientEmail || "—"}
												</div>
												{err && (
													<p
														data-testid={`weekly-report-history-error-${run.id}`}
														title={err.fullText}
														className="mt-0.5 break-words text-destructive text-xs"
													>
														{err.shortText}
													</p>
												)}
											</td>
											<td className="whitespace-nowrap px-3 py-3 text-right text-foreground text-xs tabular-nums">
												{fmtViInt(run.studentCount)}
												{run.batchCount > 1 && (
													<span className="ml-1 text-muted-foreground">
														({run.batchCount} phần)
													</span>
												)}
											</td>
											<td className="whitespace-nowrap px-3 py-3">
												<span
													className={cn(
														"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium text-xs",
														statusMeta.badgeCls,
													)}
												>
													<span
														aria-hidden="true"
														className={cn(
															"size-1.5 rounded-full",
															statusMeta.dotCls,
														)}
													/>
													{statusMeta.label}
												</span>
											</td>
											<td className="whitespace-nowrap px-3 py-3 text-right">
												{canRetryRun(run.status) && (
													<Button
														type="button"
														variant="outline"
														size="sm"
														data-testid={`weekly-report-history-retry-${run.id}`}
														aria-label={`Gửi lại báo cáo kỳ ${periodLabel} tới ${effectiveRetryEmail || run.recipientEmail}`}
														onClick={() => openRetryDialog(run)}
													>
														<RotateCcw
															aria-hidden="true"
															className="size-3.5"
														/>
														Gửi lại
													</Button>
												)}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>

					{/* Mobile < md */}
					<div
						data-testid="weekly-report-history-mobile-list"
						className="space-y-3 md:hidden"
					>
						{rows.map((run) => {
							const statusMeta = RUN_STATUS_META[run.status];
							const err = formatWeeklyReportRunError(run.lastError);
							const periodLabel = formatShortPeriodRange(
								run.weekStartIso,
								run.weekEndIso,
							);
							return (
								<article
									key={run.id}
									data-testid={`weekly-report-history-mobile-row-${run.id}`}
									className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-sm"
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="text-muted-foreground text-xs tabular-nums">
											{formatVietnamDateTime(run.sentAt ?? run.startedAt)}
										</span>
										<span
											className={cn(
												"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium text-xs",
												statusMeta.badgeCls,
											)}
										>
											<span
												aria-hidden="true"
												className={cn(
													"size-1.5 rounded-full",
													statusMeta.dotCls,
												)}
											/>
											{statusMeta.label}
										</span>
									</div>
									<p className="text-foreground text-xs tabular-nums">
										Kỳ: {periodLabel} ·{" "}
										{run.triggerSource === "cron" ? "Tự động" : "Thủ công"}
									</p>
									<p className="break-all text-muted-foreground text-xs">
										Nhận:{" "}
										<span className="text-foreground">
											{run.recipientEmail || "—"}
										</span>
									</p>
									<p className="text-muted-foreground text-xs tabular-nums">
										Số học viên:{" "}
										<span className="text-foreground">
											{fmtViInt(run.studentCount)}
										</span>
										{run.batchCount > 1 ? ` (${run.batchCount} phần)` : ""}
									</p>
									{err && (
										<p
											data-testid={`weekly-report-history-mobile-error-${run.id}`}
											title={err.fullText}
											className="break-words rounded-md bg-destructive-soft px-2.5 py-1.5 text-destructive text-xs"
										>
											{err.shortText}
										</p>
									)}
									{canRetryRun(run.status) && (
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-testid={`weekly-report-history-mobile-retry-${run.id}`}
											onClick={() => openRetryDialog(run)}
											className="min-h-10 w-full"
										>
											<RotateCcw aria-hidden="true" className="size-3.5" />
											Gửi lại
										</Button>
									)}
								</article>
							);
						})}
					</div>

					{pageCount > 1 && (
						<div
							data-testid="weekly-report-history-pagination"
							className="flex flex-wrap items-center justify-between gap-2"
						>
							<p className="text-muted-foreground text-xs tabular-nums">
								Trang {historyPage} / {pageCount} · {fmtViInt(total)} lượt gửi
							</p>
							<div className="flex gap-2">
								<Button
									type="button"
									variant="secondary"
									size="sm"
									disabled={historyPage <= 1}
									onClick={() => onPageChange(Math.max(1, historyPage - 1))}
								>
									Trang trước
								</Button>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									disabled={historyPage >= pageCount}
									onClick={() =>
										onPageChange(Math.min(pageCount, historyPage + 1))
									}
								>
									Trang sau
								</Button>
							</div>
						</div>
					)}
				</>
			)}

			<Modal
				open={Boolean(retryTarget)}
				onClose={
					isRetrying
						? () => undefined
						: () => {
								setRetryTarget(null);
								setRetryError(null);
							}
				}
				title="Xác nhận gửi lại báo cáo tuần?"
				size="md"
				footer={
					<>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							disabled={isRetrying}
							onClick={() => {
								setRetryTarget(null);
								setRetryError(null);
							}}
						>
							Hủy
						</Button>
						<Button
							type="button"
							variant="primary"
							size="sm"
							data-testid="weekly-report-retry-confirm-btn"
							disabled={isRetrying || !retryTarget}
							onClick={() => {
								if (retryTarget) retryMutation.mutate(retryTarget.id);
							}}
						>
							{isRetrying && (
								<Loader2
									aria-hidden="true"
									className="size-3.5 animate-spin motion-reduce:animate-none"
								/>
							)}
							{isRetrying ? "Đang gửi lại…" : "Xác nhận gửi lại"}
						</Button>
					</>
				}
			>
				{retryTarget && (
					<div className="space-y-3 text-sm">
						<p className="text-muted-foreground">
							Chỉ các phần chưa gửi thành công của kỳ{" "}
							<span className="font-medium text-foreground tabular-nums">
								{formatShortPeriodRange(
									retryTarget.weekStartIso,
									retryTarget.weekEndIso,
								)}
							</span>{" "}
							sẽ được gửi lại.
						</p>
						<div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
							<p className="text-muted-foreground">Email đích hiện hành</p>
							<p className="mt-0.5 break-all font-medium text-foreground">
								{effectiveRetryEmail || "Chưa cấu hình"}
							</p>
							{currentRecipientEmail &&
								retryTarget.recipientEmail !== currentRecipientEmail && (
									<p className="mt-1 text-muted-foreground">
										Đã cập nhật từ email cũ: {retryTarget.recipientEmail}
									</p>
								)}
						</div>
						{retryError && (
							<div
								role="alert"
								className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-soft/60 px-3 py-2 text-foreground text-xs"
							>
								<AlertCircle
									aria-hidden="true"
									className="mt-0.5 size-4 shrink-0 text-destructive"
								/>
								<p>{retryError}</p>
							</div>
						)}
					</div>
				)}
			</Modal>
		</section>
	);
}
