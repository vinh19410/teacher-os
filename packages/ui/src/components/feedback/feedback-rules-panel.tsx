import type {
	AdminFeedbackFormDetail,
	AdminFeedbackRuleView,
	AdminFeedbackTargetOrgItem,
} from "@teacher-os/api/feedback-contracts";
import { AutoTriggerRuleDialog } from "@teacher-os/ui/components/feedback/auto-trigger-rule-dialog";
import {
	useDeleteAdminFeedbackRuleMutation,
	useUpdateAdminFeedbackRuleMutation,
} from "@teacher-os/ui/components/feedback/feedback-api";
import {
	useFeedbackClient,
	useFeedbackWords,
} from "@teacher-os/ui/components/feedback/feedback-client";
import {
	buildRuleScopeLabel,
	buildRuleTriggerLabel,
	feedbackErrorMessage,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { cn } from "@teacher-os/ui/lib/utils";
import { AlertTriangle, Info, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export interface FeedbackRulesPanelProps {
	form: AdminFeedbackFormDetail;
	rules: AdminFeedbackRuleView[];
	orgs: AdminFeedbackTargetOrgItem[];
}

export function FeedbackRulesPanel({
	form,
	rules,
	orgs,
}: FeedbackRulesPanelProps) {
	const words = useFeedbackWords();
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editingRule, setEditingRule] = useState<AdminFeedbackRuleView | null>(
		null,
	);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [togglingId, setTogglingId] = useState<string | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);

	const updateMutation = useUpdateAdminFeedbackRuleMutation();
	const deleteMutation = useDeleteAdminFeedbackRuleMutation();

	const multiOrg = orgs.length > 1;
	const isCenter = useFeedbackClient().scope === "center";
	const isArchived = form.status === "archived";

	const handleToggle = async (rule: AdminFeedbackRuleView) => {
		if (isArchived) return;
		setTogglingId(rule.id);
		try {
			await updateMutation.mutateAsync({
				ruleId: rule.id,
				input: { enabled: !rule.enabled },
			});
			toast.success(
				!rule.enabled
					? "Đã bật quy tắc tự động (áp dụng cho buổi học hoàn thành từ lúc này)."
					: "Đã tạm tắt quy tắc tự động.",
			);
		} catch (err) {
			toast.error(
				feedbackErrorMessage(
					err,
					"Không cập nhật được trạng thái quy tắc.",
					words,
				),
			);
		} finally {
			setTogglingId(null);
		}
	};

	const handleDelete = async (ruleId: string) => {
		setDeletingId(ruleId);
		try {
			await deleteMutation.mutateAsync(ruleId);
			toast.success("Đã xóa quy tắc tự động.");
			setConfirmDeleteId(null);
		} catch (err) {
			toast.error(
				feedbackErrorMessage(err, "Không thể xóa quy tắc tự động.", words),
			);
		} finally {
			setDeletingId(null);
		}
	};

	return (
		<section
			aria-label="Quy tắc tự động"
			data-testid="feedback-rules-panel"
			className="flex flex-col gap-5"
		>
			<div className="flex items-start gap-2.5 rounded-xl border bg-card px-4 py-3 text-foreground text-sm shadow-xs">
				<Info
					aria-hidden="true"
					className="mt-0.5 size-4 shrink-0 text-muted-foreground"
				/>
				<div className="space-y-1 text-muted-foreground leading-relaxed">
					<p>
						Quy tắc chỉ tự động kích hoạt khi {words.form} ở trạng thái{" "}
						<strong className="text-foreground">“Đang hoạt động”</strong> và quy
						tắc đang <strong className="text-foreground">Bật</strong>.
					</p>
					<p>
						Mỗi học viên chỉ nhận tối đa{" "}
						<strong className="text-foreground">1 lần</strong>{" "}
						{isCenter
							? "ở mỗi mốc của một lớp"
							: `cho cùng một cặp (${words.form}, lớp, mốc)`}{" "}
						và chỉ áp dụng cho các buổi hoàn thành sau thời điểm bật quy tắc.
					</p>
				</div>
			</div>

			{form.status !== "active" && (
				<div
					role="status"
					className="flex items-start gap-2.5 rounded-xl border border-warn/60 bg-warn-soft px-4 py-3 text-foreground text-sm"
				>
					<AlertTriangle
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-warn"
					/>
					<p className="leading-relaxed">
						{form.status === "draft" ? (
							<>
								{words.formCapitalized} đang ở trạng thái <strong>Nháp</strong>{" "}
								— bạn có thể cấu hình sẵn quy tắc bên dưới, nhưng hệ thống chỉ
								tự động gửi sau khi bạn bấm{" "}
								<strong>Kích hoạt {words.form}</strong>.
							</>
						) : (
							<>
								{words.formCapitalized} đang ở trạng thái{" "}
								<strong>Lưu trữ</strong> — mọi quy tắc tự động đều đã tắt và
								ngừng phát sinh lượt gửi mới.
							</>
						)}
					</p>
				</div>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3">
				<h2 className="font-semibold text-base text-foreground">
					Quy tắc tự động ({rules.length})
				</h2>
				<Button
					type="button"
					disabled={isArchived}
					data-testid="feedback-rule-add-btn"
					onClick={() => {
						setEditingRule(null);
						setDialogOpen(true);
					}}
					className="min-h-11 sm:min-h-9"
				>
					<Plus aria-hidden="true" className="size-4" />
					Thêm quy tắc tự động
				</Button>
			</div>

			{rules.length === 0 ? (
				<Card className="flex flex-col items-center gap-3 p-8 text-center">
					<p className="max-w-lg text-muted-foreground text-sm leading-relaxed">
						Chưa có quy tắc tự động nào. Thêm quy tắc theo mốc buổi học (ví dụ
						buổi 3, 20) hoặc cuối khóa, hoặc dùng tab{" "}
						<strong className="text-foreground">Gửi thủ công & Lịch sử</strong>{" "}
						để kích hoạt ngay.
					</p>
					{!isArchived && (
						<Button
							type="button"
							variant="outline"
							onClick={() => {
								setEditingRule(null);
								setDialogOpen(true);
							}}
						>
							<Plus aria-hidden="true" className="size-4" />
							Thêm quy tắc tự động
						</Button>
					)}
				</Card>
			) : (
				<div className="flex flex-col gap-3">
					{rules.map((rule) => {
						const confirmingDelete = confirmDeleteId === rule.id;
						const isToggling = togglingId === rule.id;
						const isDeleting = deletingId === rule.id;

						return (
							<Card
								key={rule.id}
								data-testid={`feedback-rule-card-${rule.id}`}
								className="flex flex-col gap-3 p-4 sm:p-5"
							>
								<div className="flex flex-wrap items-start justify-between gap-3">
									<div className="min-w-0 flex-1 space-y-1.5">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-semibold text-base text-foreground">
												{buildRuleTriggerLabel(rule)}
											</span>
											<span className="rounded-full border border-border bg-muted px-2 py-0.5 text-muted-foreground text-xs">
												{rule.triggerType === "course_end"
													? "Cuối khóa"
													: "Theo buổi học"}
											</span>
										</div>
										<p className="text-muted-foreground text-sm">
											Phạm vi:{" "}
											{buildRuleScopeLabel(
												isCenter ? { ...rule, orgName: null } : rule,
												multiOrg,
											)}
											{rule.triggeredCount > 0 ? (
												<>
													{" "}
													·{" "}
													<span className="tabular-nums">
														Đã tạo {rule.triggeredCount} lượt gửi
													</span>
												</>
											) : null}
										</p>
									</div>

									<div className="flex flex-wrap items-center gap-2">
										<div className="flex items-center gap-2 pr-1">
											<button
												type="button"
												role="switch"
												aria-checked={rule.enabled}
												aria-label={`Bật hoặc tắt quy tắc ${buildRuleTriggerLabel(rule)}`}
												data-testid={`feedback-rule-toggle-${rule.id}`}
												disabled={isArchived || isToggling}
												onClick={() => void handleToggle(rule)}
												className={cn(
													"relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50",
													rule.enabled
														? "border-primary bg-primary"
														: "border-input bg-muted",
												)}
											>
												<span
													aria-hidden="true"
													className={cn(
														"inline-block size-4 rounded-full bg-background shadow-xs transition-transform duration-150",
														rule.enabled ? "translate-x-5" : "translate-x-1",
													)}
												/>
											</button>
											<span className="text-muted-foreground text-xs">
												{rule.enabled ? "Đang bật" : "Đang tắt"}
											</span>
										</div>

										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={isArchived}
											data-testid={`feedback-rule-edit-${rule.id}`}
											onClick={() => {
												setEditingRule(rule);
												setDialogOpen(true);
											}}
											className="min-h-10 sm:min-h-8"
										>
											<Pencil aria-hidden="true" className="size-3.5" />
											Sửa
										</Button>
										<Button
											type="button"
											variant="ghost"
											size="sm"
											disabled={isDeleting}
											data-testid={`feedback-rule-delete-${rule.id}`}
											onClick={() => setConfirmDeleteId(rule.id)}
											className="min-h-10 text-destructive hover:bg-destructive-soft hover:text-foreground sm:min-h-8"
										>
											<Trash2 aria-hidden="true" className="size-3.5" />
											Xóa
										</Button>
									</div>
								</div>

								{confirmingDelete && (
									<div
										role="alertdialog"
										aria-label="Xác nhận xóa quy tắc"
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2.5 text-foreground text-sm"
									>
										<span>
											Xóa quy tắc tự động này? Các lượt khảo sát đã tạo trước đó
											vẫn giữ nguyên.
										</span>
										<div className="flex items-center gap-2">
											<Button
												type="button"
												variant="outline"
												size="sm"
												disabled={isDeleting}
												onClick={() => setConfirmDeleteId(null)}
											>
												Giữ lại
											</Button>
											<Button
												type="button"
												variant="destructive"
												size="sm"
												disabled={isDeleting}
												onClick={() => void handleDelete(rule.id)}
											>
												{isDeleting ? "Đang xóa…" : "Xóa quy tắc"}
											</Button>
										</div>
									</div>
								)}
							</Card>
						);
					})}
				</div>
			)}

			<AutoTriggerRuleDialog
				open={dialogOpen}
				form={form}
				editingRule={editingRule}
				existingRules={rules}
				orgs={orgs}
				onClose={() => {
					setDialogOpen(false);
					setEditingRule(null);
				}}
			/>
		</section>
	);
}
