import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import {
	weeklyReportConfigQueryOptions,
	weeklyReportPreviewQueryOptions,
	weeklyReportRunsQueryOptions,
} from "@/lib/repos/weekly-reports";
import { WeeklyReportConfigCard } from "./weekly-report-config-card";
import { WeeklyReportEmailPreviewModal } from "./weekly-report-email-preview-modal";
import { WeeklyReportHistorySection } from "./weekly-report-history-section";
import { WeeklyReportPreviewSection } from "./weekly-report-preview-section";
import type { WeeklyReportFilterState } from "./weekly-report-search";
import { WeeklyReportSendModal } from "./weekly-report-send-modal";

export interface WeeklyReportSendActionProps {
	onOpenSendNow: () => void;
}

export function WeeklyReportSendAction({
	onOpenSendNow,
}: WeeklyReportSendActionProps) {
	const configQuery = useQuery(weeklyReportConfigQueryOptions());
	const previewQuery = useQuery(weeklyReportPreviewQueryOptions());

	if (!configQuery.data?.canManage) {
		return null;
	}

	const disabled =
		configQuery.isPending ||
		previewQuery.isPending ||
		!configQuery.data.effectiveRecipientEmail ||
		(previewQuery.data?.summary.totalStudents ?? 0) === 0;

	return (
		<Button
			type="button"
			variant="primary"
			size="sm"
			data-testid="weekly-report-send-now-btn"
			disabled={disabled}
			onClick={onOpenSendNow}
			className="min-h-10 w-full sm:min-h-9 sm:w-auto"
		>
			Gửi báo cáo ngay
		</Button>
	);
}

export interface WeeklyReportTabProps {
	filterState: WeeklyReportFilterState;
	onFilterStateChange: (next: WeeklyReportFilterState) => void;
	sendModalOpen: boolean;
	onOpenSendModal: () => void;
	onCloseSendModal: () => void;
}

export function WeeklyReportTab({
	filterState,
	onFilterStateChange,
	sendModalOpen,
	onOpenSendModal,
	onCloseSendModal,
}: WeeklyReportTabProps) {
	const [emailPreviewOpen, setEmailPreviewOpen] = useState(false);
	const [isConfigDirty, setIsConfigDirty] = useState(false);

	const configQuery = useQuery(weeklyReportConfigQueryOptions());
	const previewQuery = useQuery(weeklyReportPreviewQueryOptions());

	const canManage = Boolean(configQuery.data?.canManage);

	// Chỉ kiểm tra lịch sử gửi khi canManage === true (R-10: tránh 403 trên /runs).
	const latestRunsQuery = useQuery(
		weeklyReportRunsQueryOptions({ page: 1 }, { enabled: canManage }),
	);

	useEffect(() => {
		if (
			(isHttpError(configQuery.error) && configQuery.error.status === 401) ||
			(isHttpError(previewQuery.error) && previewQuery.error.status === 401)
		) {
			reauth();
		}
	}, [configQuery.error, previewQuery.error]);

	const currentWeekStart = previewQuery.data?.window.weekStartISO;
	const lastSentThisWeekAt = currentWeekStart
		? (latestRunsQuery.data?.rows.find(
				(row) => row.status === "sent" && row.weekStartIso === currentWeekStart,
			)?.sentAt ?? null)
		: null;

	return (
		<div className="min-w-0 space-y-6">
			{configQuery.data && !configQuery.data.canManage && (
				<div
					data-testid="weekly-report-permission-banner"
					className="flex items-start gap-2.5 rounded-xl border border-border bg-muted px-4 py-3 text-foreground text-sm"
				>
					<Lock
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-muted-foreground"
					/>
					<p>
						Chỉ chủ trung tâm, giáo viên chính hoặc quản trị viên mới có thể
						thay đổi cấu hình gửi email và gửi báo cáo thủ công. Bạn vẫn có thể
						xem trước tiến độ học tập tuần của học viên.
					</p>
				</div>
			)}

			<WeeklyReportConfigCard
				config={configQuery.data}
				isPending={configQuery.isPending}
				error={configQuery.error}
				onRetryLoad={() => {
					void configQuery.refetch();
				}}
				estimatedBatchCount={previewQuery.data?.estimatedBatches.length}
				onDirtyChange={setIsConfigDirty}
			/>

			<WeeklyReportPreviewSection
				preview={previewQuery.data}
				isPending={previewQuery.isPending}
				isFetching={previewQuery.isFetching}
				error={previewQuery.error}
				onRefresh={() => {
					void previewQuery.refetch();
				}}
				filterState={filterState}
				onFilterChange={(patch) =>
					onFilterStateChange({
						...filterState,
						...patch,
					})
				}
				onClearFilters={() =>
					onFilterStateChange({
						...filterState,
						filter: "all",
						classId: "",
						q: "",
					})
				}
				onOpenEmailPreview={() => setEmailPreviewOpen(true)}
			/>

			<WeeklyReportHistorySection
				canManage={canManage}
				historyPage={filterState.historyPage}
				onPageChange={(nextPage) =>
					onFilterStateChange({
						...filterState,
						historyPage: nextPage,
					})
				}
				currentRecipientEmail={
					configQuery.data?.effectiveRecipientEmail ?? null
				}
			/>

			<WeeklyReportEmailPreviewModal
				open={emailPreviewOpen}
				onClose={() => setEmailPreviewOpen(false)}
				canManage={canManage}
				effectiveRecipientEmail={
					configQuery.data?.effectiveRecipientEmail ?? null
				}
				totalStudents={previewQuery.data?.summary.totalStudents ?? 0}
				onOpenSendNow={onOpenSendModal}
			/>

			{canManage && (
				<WeeklyReportSendModal
					open={sendModalOpen}
					onClose={onCloseSendModal}
					config={configQuery.data}
					preview={previewQuery.data}
					isConfigDirty={isConfigDirty}
					lastSentThisWeekAt={lastSentThisWeekAt}
				/>
			)}
		</div>
	);
}
