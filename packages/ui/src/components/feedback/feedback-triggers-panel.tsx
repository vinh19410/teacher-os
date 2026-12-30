import type {
	AdminFeedbackBatchView,
	AdminFeedbackDispatchView,
	AdminFeedbackFormDetail,
	AdminFeedbackTargetOrgItem,
} from "@teacher-os/api/feedback-contracts";
import {
	useAdminFeedbackBatches,
	useAdminFeedbackDispatches,
	useCancelAdminFeedbackBatchMutation,
} from "@teacher-os/ui/components/feedback/feedback-api";
import {
	useFeedbackClient,
	useFeedbackWords,
} from "@teacher-os/ui/components/feedback/feedback-client";
import {
	ConfirmActionDialog,
	DispatchStatusBadge,
	feedbackErrorMessage,
	formatFeedbackDateTime,
	useIsDesktop,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { ManualTriggerModal } from "@teacher-os/ui/components/feedback/manual-trigger-modal";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { ChipFilter } from "@teacher-os/ui/components/web-kit/chip-filter";
import { Input } from "@teacher-os/ui/components/web-kit/field";
import { Ban, ChevronDown, ChevronUp, Search, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

type SourceFilter = "Tất cả" | "Thủ công" | "Tự động";

interface HistoryEntry {
	id: string;
	kind: "manual" | "auto";
	batchSource:
		| "manual_class"
		| "manual_student"
		| "auto_session"
		| "auto_course_end";
	typeLabel: string;
	createdAt: string;
	targetLabel: string;
	creatorLabel: string;
	submittedCount: number;
	pendingCount: number;
	dismissedCount: number;
	cancelledCount: number;
	totalDispatches: number;
	note: string;
	manualBatch?: AdminFeedbackBatchView;
	autoDispatches?: AdminFeedbackDispatchView[];
}

function BatchRecipientsDrawer({
	batchId,
	staticDispatches,
	multiOrg,
	onViewStudentResponse,
}: {
	batchId?: string;
	staticDispatches?: AdminFeedbackDispatchView[];
	multiOrg: boolean;
	onViewStudentResponse?: (studentEmail: string) => void;
}) {
	const dispatchesQuery = useAdminFeedbackDispatches(
		{ batchId, page: 1, pageSize: 100 },
		Boolean(batchId && !staticDispatches),
	);
	const items = staticDispatches ?? dispatchesQuery.data?.items ?? [];

	if (!staticDispatches && dispatchesQuery.isLoading) {
		return (
			<p className="py-2 text-muted-foreground text-xs">
				Đang tải danh sách học viên…
			</p>
		);
	}
	if (items.length === 0) {
		return (
			<p className="py-2 text-muted-foreground text-xs">
				Chưa có người nhận nào trong đợt gửi này.
			</p>
		);
	}

	return (
		<div className="divide-y rounded-lg border bg-card">
			{items.map((d) => (
				<div
					key={d.id}
					data-testid={`feedback-trigger-recipient-${d.id}`}
					className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
				>
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-x-2">
							<span className="font-medium text-foreground">
								{d.studentName}
							</span>
							<span className="font-mono text-muted-foreground">
								{d.studentEmail}
							</span>
						</div>
						<div className="text-muted-foreground">
							{d.className ? `${d.className} · ` : ""}
							{multiOrg ? d.orgName : ""}
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<DispatchStatusBadge status={d.status} />
						{d.submittedAt && (
							<span className="text-muted-foreground tabular-nums">
								{formatFeedbackDateTime(d.submittedAt)}
							</span>
						)}
						{d.status === "submitted" && onViewStudentResponse && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => onViewStudentResponse(d.studentEmail)}
								className="h-7 px-2 text-xs"
							>
								Xem bài trả lời
							</Button>
						)}
					</div>
				</div>
			))}
		</div>
	);
}

export interface FeedbackTriggersPanelProps {
	form: AdminFeedbackFormDetail;
	orgs: AdminFeedbackTargetOrgItem[];
	onViewStudentResponse?: (studentEmail: string) => void;
}

export function FeedbackTriggersPanel({
	form,
	orgs,
	onViewStudentResponse,
}: FeedbackTriggersPanelProps) {
	const words = useFeedbackWords();
	const isDesktop = useIsDesktop();
	const multiOrg = orgs.length > 1;
	const isCenter = useFeedbackClient().scope === "center";
	const [sourceFilter, setSourceFilter] = useState<SourceFilter>("Tất cả");
	const [searchText, setSearchText] = useState("");
	const [manualModalOpen, setManualModalOpen] = useState(false);
	const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
	const [cancellingBatch, setCancellingBatch] =
		useState<AdminFeedbackBatchView | null>(null);
	const [cancelError, setCancelError] = useState<string | null>(null);

	const batchesQuery = useAdminFeedbackBatches({
		formId: form.id,
		page: 1,
		pageSize: 50,
	});
	const autoDispatchesQuery = useAdminFeedbackDispatches({
		formId: form.id,
		source: "auto",
		page: 1,
		pageSize: 100,
	});
	const cancelMutation = useCancelAdminFeedbackBatchMutation();

	const entries = useMemo<HistoryEntry[]>(() => {
		const list: HistoryEntry[] = [];

		for (const batch of batchesQuery.data?.items ?? []) {
			const targetLabel =
				batch.targetType === "class"
					? batch.targetClasses.length > 0
						? batch.targetClasses
								.map((c) => (multiOrg ? `${c.name} (${c.orgName})` : c.name))
								.join(", ")
						: batch.className
							? multiOrg && batch.orgName
								? `${batch.className} (${batch.orgName})`
								: batch.className
							: "Các lớp đã chọn"
					: `${batch.targetedCount} học viên${multiOrg && batch.orgName ? ` · ${batch.orgName}` : ""}`;

			list.push({
				id: batch.id,
				kind: "manual",
				batchSource:
					batch.targetType === "class" ? "manual_class" : "manual_student",
				typeLabel:
					batch.targetType === "class"
						? "Thủ công · Cả lớp"
						: "Thủ công · Cá nhân",
				createdAt: batch.createdAt,
				targetLabel,
				creatorLabel: batch.triggeredByEmail || "Admin",
				submittedCount: batch.submittedCount,
				pendingCount: batch.pendingCount,
				dismissedCount: batch.dismissedCount,
				cancelledCount: batch.cancelledCount,
				totalDispatches: batch.totalDispatches,
				note: batch.note,
				manualBatch: batch,
			});
		}

		const autoGroups = new Map<string, AdminFeedbackDispatchView[]>();
		for (const d of autoDispatchesQuery.data?.items ?? []) {
			const key = `auto:${d.triggerRuleId ?? "rule"}:${d.classId ?? "direct"}:${d.triggerContext.triggerType ?? "session"}:${d.triggerContext.milestoneSessionNumber ?? "end"}`;
			const bucket = autoGroups.get(key) ?? [];
			bucket.push(d);
			autoGroups.set(key, bucket);
		}
		for (const [key, dispatches] of autoGroups) {
			const first = dispatches[0];
			if (!first) continue;
			const isCourseEnd = first.triggerContext.triggerType === "course_end";
			const submittedCount = dispatches.filter(
				(d) => d.status === "submitted",
			).length;
			const pendingCount = dispatches.filter(
				(d) => d.status === "pending",
			).length;
			const dismissedCount = dispatches.filter(
				(d) => d.status === "dismissed",
			).length;
			const cancelledCount = dispatches.filter(
				(d) => d.status === "cancelled",
			).length;
			const totalDispatches = pendingCount + submittedCount + dismissedCount;

			const className =
				first.className ?? first.triggerContext.className ?? "Lớp học";
			const orgName = first.orgName ?? first.triggerContext.orgName ?? "";

			list.push({
				id: key,
				kind: "auto",
				batchSource: isCourseEnd ? "auto_course_end" : "auto_session",
				typeLabel: isCourseEnd
					? "Tự động · Cuối khóa"
					: `Tự động · Sau buổi ${first.triggerContext.milestoneSessionNumber ?? "?"}`,
				createdAt: first.createdAt,
				targetLabel:
					multiOrg && orgName ? `${className} (${orgName})` : className,
				creatorLabel: "Hệ thống (tự động)",
				submittedCount,
				pendingCount,
				dismissedCount,
				cancelledCount,
				totalDispatches,
				note: "",
				autoDispatches: dispatches,
			});
		}

		list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		return list;
	}, [batchesQuery.data?.items, autoDispatchesQuery.data?.items, multiOrg]);

	const counts = useMemo(
		() => ({
			"Tất cả": entries.length,
			"Thủ công": entries.filter((e) => e.kind === "manual").length,
			"Tự động": entries.filter((e) => e.kind === "auto").length,
		}),
		[entries],
	);

	const filteredEntries = useMemo(() => {
		const q = searchText.trim().toLowerCase();
		return entries.filter((entry) => {
			if (sourceFilter === "Thủ công" && entry.kind !== "manual") return false;
			if (sourceFilter === "Tự động" && entry.kind !== "auto") return false;
			if (!q) return true;
			return (
				entry.targetLabel.toLowerCase().includes(q) ||
				entry.creatorLabel.toLowerCase().includes(q) ||
				entry.typeLabel.toLowerCase().includes(q) ||
				entry.note.toLowerCase().includes(q)
			);
		});
	}, [entries, sourceFilter, searchText]);

	const toggleExpanded = (id: string) => {
		setExpandedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleConfirmCancel = async () => {
		if (!cancellingBatch) return;
		setCancelError(null);
		try {
			const res = await cancelMutation.mutateAsync(cancellingBatch.id);
			toast.success(
				`Đã thu hồi ${res.cancelledCount} lượt khảo sát đang chờ nộp.`,
			);
			setCancellingBatch(null);
		} catch (err) {
			setCancelError(
				feedbackErrorMessage(err, "Không thể thu hồi đợt gửi.", words),
			);
		}
	};

	const isActiveForm = form.status === "active";

	return (
		<section
			aria-label="Gửi thủ công và lịch sử đợt gửi"
			data-testid="feedback-triggers-panel"
			className="flex flex-col gap-5"
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="font-semibold text-base text-foreground">
						Lịch sử đợt gửi khảo sát
					</h2>
					<p className="text-muted-foreground text-sm">
						Gửi khảo sát tức thì cho lớp/cá nhân hoặc theo dõi tiến độ các đợt
						đã phát.
					</p>
				</div>
				<div className="flex flex-col items-end gap-1">
					<Button
						type="button"
						disabled={!isActiveForm}
						data-testid="feedback-triggers-open-manual-btn"
						onClick={() => setManualModalOpen(true)}
						className="min-h-11 sm:min-h-9"
					>
						<Send aria-hidden="true" className="size-4" />
						Gửi khảo sát ngay
					</Button>
					{!isActiveForm && (
						<span className="text-muted-foreground text-xs">
							Chỉ gửi được khi {words.form} ở trạng thái Đang hoạt động.
						</span>
					)}
				</div>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-sm">
				<div data-testid="feedback-trigger-history-source-filter">
					<ChipFilter
						options={["Tất cả", "Thủ công", "Tự động"]}
						value={sourceFilter}
						onChange={(val) => setSourceFilter(val as SourceFilter)}
						ariaLabel="Lọc theo nguồn đợt gửi"
						counts={counts}
					/>
				</div>
				<div className="relative w-full sm:w-72">
					<Search
						aria-hidden="true"
						className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
					/>
					<Input
						type="search"
						aria-label="Tìm đợt gửi"
						value={searchText}
						placeholder={
							isCenter
								? "Tìm theo lớp, người gửi…"
								: "Tìm theo lớp, tổ chức, người gửi…"
						}
						onChange={(event) => setSearchText(event.target.value)}
						className="pl-8"
					/>
				</div>
			</div>

			{batchesQuery.isLoading || autoDispatchesQuery.isLoading ? (
				<Card className="p-6 text-muted-foreground text-sm">
					Đang tải lịch sử đợt gửi…
				</Card>
			) : filteredEntries.length === 0 ? (
				<Card className="p-8 text-center text-muted-foreground text-sm">
					Chưa có đợt gửi nào phù hợp với bộ lọc hiện tại.
				</Card>
			) : isDesktop ? (
				<div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
					<table className="w-full border-collapse text-sm">
						<thead>
							<tr className="border-b bg-muted/40 text-left text-muted-foreground text-xs">
								<th scope="col" className="px-4 py-3 font-medium">
									Thời điểm
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Loại đợt
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									{isCenter ? "Đối tượng" : "Đối tượng & Tổ chức"}
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Người tạo
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Tiến độ
								</th>
								<th scope="col" className="px-4 py-3 text-right font-medium">
									Thao tác
								</th>
							</tr>
						</thead>
						<tbody className="divide-y">
							{filteredEntries.map((entry) => {
								const expanded = expandedIds.has(entry.id);
								const progressPct =
									entry.totalDispatches > 0
										? Math.round(
												(entry.submittedCount / entry.totalDispatches) * 100,
											)
										: 0;
								return (
									<FragmentRow
										key={entry.id}
										entry={entry}
										expanded={expanded}
										progressPct={progressPct}
										multiOrg={multiOrg}
										onToggleExpand={() => toggleExpanded(entry.id)}
										onRequestCancel={
											entry.manualBatch && entry.pendingCount > 0
												? () => {
														setCancelError(null);
														setCancellingBatch(entry.manualBatch ?? null);
													}
												: undefined
										}
										onViewStudentResponse={onViewStudentResponse}
									/>
								);
							})}
						</tbody>
					</table>
				</div>
			) : (
				<div className="flex flex-col gap-3">
					{filteredEntries.map((entry) => {
						const expanded = expandedIds.has(entry.id);
						const progressPct =
							entry.totalDispatches > 0
								? Math.round(
										(entry.submittedCount / entry.totalDispatches) * 100,
									)
								: 0;
						return (
							<Card
								key={entry.id}
								data-testid={`feedback-trigger-batch-row-${entry.id}`}
								data-batch-source={entry.batchSource}
								className="flex flex-col gap-3 p-4"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground text-xs">
										{entry.typeLabel}
									</span>
									<span className="text-muted-foreground text-xs tabular-nums">
										{formatFeedbackDateTime(entry.createdAt)}
									</span>
								</div>
								<div className="space-y-1">
									<div className="font-medium text-foreground text-sm">
										{entry.targetLabel}
									</div>
									<div className="text-muted-foreground text-xs">
										Người tạo: {entry.creatorLabel}
									</div>
									{entry.note && (
										<div className="text-muted-foreground text-xs">
											Ghi chú: {entry.note}
										</div>
									)}
								</div>
								<div className="space-y-1">
									<div className="flex flex-wrap gap-x-2 text-xs tabular-nums">
										<span className="font-medium text-foreground">
											{entry.submittedCount}/{entry.totalDispatches} đã nộp
										</span>
										<span className="text-muted-foreground">
											· {entry.pendingCount} chờ nộp
											{entry.dismissedCount > 0
												? ` · ${entry.dismissedCount} bỏ qua`
												: ""}
											{entry.cancelledCount > 0
												? ` · ${entry.cancelledCount} thu hồi`
												: ""}
										</span>
									</div>
									<div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
										<div
											className="h-full bg-success"
											style={{ width: `${progressPct}%` }}
										/>
									</div>
								</div>
								<div className="flex flex-wrap gap-2">
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-expanded={expanded}
										data-testid={`feedback-trigger-batch-expand-${entry.id}`}
										onClick={() => toggleExpanded(entry.id)}
										className="min-h-11 flex-1"
									>
										{expanded ? "Thu gọn" : "Xem danh sách"}
									</Button>
									{entry.manualBatch && entry.pendingCount > 0 && (
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-testid={`feedback-trigger-batch-cancel-${entry.id}`}
											onClick={() => {
												setCancelError(null);
												setCancellingBatch(entry.manualBatch ?? null);
											}}
											className="min-h-11 text-destructive hover:bg-destructive-soft hover:text-foreground"
										>
											Thu hồi phần đang chờ
										</Button>
									)}
								</div>
								{expanded && (
									<BatchRecipientsDrawer
										batchId={entry.kind === "manual" ? entry.id : undefined}
										staticDispatches={entry.autoDispatches}
										multiOrg={multiOrg}
										onViewStudentResponse={onViewStudentResponse}
									/>
								)}
							</Card>
						);
					})}
				</div>
			)}

			<ManualTriggerModal
				open={manualModalOpen}
				preselectedForm={form}
				orgs={orgs}
				onClose={() => setManualModalOpen(false)}
			/>

			<ConfirmActionDialog
				open={cancellingBatch !== null}
				title="Thu hồi phần đang chờ?"
				description={`Đợt gửi hiện còn ${cancellingBatch?.pendingCount ?? 0} học viên chưa phản hồi. Các lượt đang chờ sẽ bị hủy và không hiển thị ${words.popup} nữa; các bài đã nộp hoặc đã bỏ qua vẫn giữ nguyên.`}
				confirmLabel="Xác nhận thu hồi"
				confirmVariant="destructive"
				busy={cancelMutation.isPending}
				error={cancelError}
				onCancel={() => {
					setCancellingBatch(null);
					setCancelError(null);
				}}
				onConfirm={() => void handleConfirmCancel()}
			/>
		</section>
	);
}

function FragmentRow({
	entry,
	expanded,
	progressPct,
	multiOrg,
	onToggleExpand,
	onRequestCancel,
	onViewStudentResponse,
}: {
	entry: HistoryEntry;
	expanded: boolean;
	progressPct: number;
	multiOrg: boolean;
	onToggleExpand: () => void;
	onRequestCancel?: () => void;
	onViewStudentResponse?: (studentEmail: string) => void;
}) {
	return (
		<>
			<tr
				data-testid={`feedback-trigger-batch-row-${entry.id}`}
				data-batch-source={entry.batchSource}
				className="hover:bg-muted/20"
			>
				<td className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs tabular-nums">
					{formatFeedbackDateTime(entry.createdAt)}
				</td>
				<td className="whitespace-nowrap px-4 py-3">
					<span className="inline-flex rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground text-xs">
						{entry.typeLabel}
					</span>
				</td>
				<td className="px-4 py-3">
					<div className="font-medium text-foreground">{entry.targetLabel}</div>
					{entry.note && (
						<div className="mt-0.5 text-muted-foreground text-xs">
							{entry.note}
						</div>
					)}
				</td>
				<td className="px-4 py-3 text-muted-foreground text-xs">
					{entry.creatorLabel}
				</td>
				<td className="min-w-44 px-4 py-3">
					<div className="space-y-1 text-xs tabular-nums">
						<div className="font-medium text-foreground">
							{entry.submittedCount}/{entry.totalDispatches} đã nộp
						</div>
						<div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
							<div
								className="h-full bg-success"
								style={{ width: `${progressPct}%` }}
							/>
						</div>
						<div className="text-muted-foreground">
							{entry.pendingCount} chờ nộp
							{entry.dismissedCount > 0
								? ` · ${entry.dismissedCount} bỏ qua`
								: ""}
							{entry.cancelledCount > 0
								? ` · ${entry.cancelledCount} đã thu hồi`
								: ""}
						</div>
					</div>
				</td>
				<td className="whitespace-nowrap px-4 py-3 text-right">
					<div className="inline-flex items-center justify-end gap-2">
						{onRequestCancel && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid={`feedback-trigger-batch-cancel-${entry.id}`}
								onClick={onRequestCancel}
								className="text-destructive hover:bg-destructive-soft hover:text-foreground"
							>
								<Ban aria-hidden="true" className="size-3.5" />
								Thu hồi phần đang chờ
							</Button>
						)}
						<Button
							type="button"
							variant="outline"
							size="sm"
							aria-expanded={expanded}
							data-testid={`feedback-trigger-batch-expand-${entry.id}`}
							onClick={onToggleExpand}
						>
							{expanded ? (
								<>
									<ChevronUp aria-hidden="true" className="size-3.5" />
									Thu gọn
								</>
							) : (
								<>
									<ChevronDown aria-hidden="true" className="size-3.5" />
									Xem danh sách
								</>
							)}
						</Button>
					</div>
				</td>
			</tr>
			{expanded && (
				<tr className="bg-muted/20">
					<td colSpan={6} className="px-4 py-3">
						<BatchRecipientsDrawer
							batchId={entry.kind === "manual" ? entry.id : undefined}
							staticDispatches={entry.autoDispatches}
							multiOrg={multiOrg}
							onViewStudentResponse={onViewStudentResponse}
						/>
					</td>
				</tr>
			)}
		</>
	);
}
