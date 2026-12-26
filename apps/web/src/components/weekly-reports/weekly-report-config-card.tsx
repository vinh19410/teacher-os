import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	computeNextSaturdayScheduledAtIso,
	type WeeklyReportConfigResponse,
} from "@teacher-os/api/weekly-student-report-contracts";
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import {
	formatWeeklyReportApiError,
	updateWeeklyReportConfig,
	weeklyReportConfigQueryKey,
	weeklyReportPreviewBaseQueryKey,
} from "@/lib/repos/weekly-reports";
import {
	formatNextSaturdayRunLabel,
	formatTimeSlotValue,
	parseTimeSlotValue,
	validateWeeklyReportEmailDraft,
	WEEKLY_REPORT_SEND_HOUR_OPTIONS,
} from "./weekly-report-search";

export interface WeeklyReportConfigCardProps {
	config?: WeeklyReportConfigResponse;
	isPending: boolean;
	error: unknown;
	onRetryLoad: () => void;
	estimatedBatchCount?: number;
	onDirtyChange?: (dirty: boolean) => void;
}

function ConfigSkeleton() {
	return (
		<Card
			data-testid="weekly-report-config-card"
			className="flex flex-col gap-5 p-4 sm:p-6"
		>
			<div className="flex items-center justify-between gap-3">
				<div className="h-6 w-56 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				<div className="h-6 w-20 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
			</div>
			<div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
				<div className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none md:col-span-2 lg:col-span-1" />
				<div className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				<div className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
			</div>
			<div className="h-9 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
		</Card>
	);
}

export function WeeklyReportConfigCard({
	config,
	isPending,
	error,
	onRetryLoad,
	estimatedBatchCount,
	onDirtyChange,
}: WeeklyReportConfigCardProps) {
	const queryClient = useQueryClient();
	const recipientInputRef = useRef<HTMLInputElement>(null);

	const [enabled, setEnabled] = useState(false);
	const [recipientDraft, setRecipientDraft] = useState("");
	const [timeSlot, setTimeSlot] = useState("18:00");
	const [emailError, setEmailError] = useState<string | null>(null);

	const savedSlot = useMemo(
		() =>
			config
				? formatTimeSlotValue(config.sendHourVn, config.sendMinuteVn)
				: "18:00",
		[config],
	);

	// Sync draft từ config server khi load xong hoặc lưu thành công.
	useEffect(() => {
		if (!config) return;
		setEnabled(config.enabled);
		setRecipientDraft(config.recipientEmail ?? "");
		setTimeSlot(formatTimeSlotValue(config.sendHourVn, config.sendMinuteVn));
		setEmailError(null);
	}, [config]);

	const parsedSlot = useMemo(
		() =>
			parseTimeSlotValue(timeSlot) ?? {
				sendHourVn: 18,
				sendMinuteVn: 0 as const,
			},
		[timeSlot],
	);

	const isDirty = useMemo(() => {
		if (!config?.canManage) return false;
		const draftEmail = recipientDraft.trim().toLowerCase();
		const savedEmail = (config.recipientEmail ?? "").trim().toLowerCase();
		return (
			enabled !== config.enabled ||
			draftEmail !== savedEmail ||
			parsedSlot.sendHourVn !== config.sendHourVn ||
			parsedSlot.sendMinuteVn !== config.sendMinuteVn
		);
	}, [config, enabled, recipientDraft, parsedSlot]);

	useEffect(() => {
		onDirtyChange?.(isDirty);
	}, [isDirty, onDirtyChange]);

	const updateMutation = useMutation({
		mutationFn: (payload: {
			enabled: boolean;
			recipientEmail: string | null;
			sendHourVn: number;
			sendMinuteVn: 0 | 10 | 20 | 30 | 40 | 50;
			deliveryMode: "digest";
		}) => updateWeeklyReportConfig(payload),
		onSuccess: (updated) => {
			queryClient.setQueryData(weeklyReportConfigQueryKey, updated);
			void queryClient.invalidateQueries({
				queryKey: weeklyReportPreviewBaseQueryKey,
			});
			setEmailError(null);
			toast.success("Đã lưu cấu hình báo cáo tuần.");
		},
		onError: (err) => {
			if (isHttpError(err) && (err.status === 422 || err.status === 400)) {
				const msg = formatWeeklyReportApiError(
					err,
					"Email nhận báo cáo chưa hợp lệ.",
				);
				setEmailError(msg);
				recipientInputRef.current?.focus();
				return;
			}
			toast.error(
				formatWeeklyReportApiError(err, "Không thể lưu cấu hình báo cáo tuần."),
			);
		},
	});

	if (isPending && !config) {
		return <ConfigSkeleton />;
	}

	if (error && !config) {
		const errorStatus = isHttpError(error) ? error.status : 0;
		return (
			<div
				role="alert"
				data-testid="weekly-report-config-error"
				className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive-soft/50 p-5 text-foreground"
			>
				<div className="flex items-start gap-2.5">
					<AlertCircle
						aria-hidden="true"
						className="mt-0.5 size-5 shrink-0 text-destructive"
					/>
					<div className="space-y-1">
						<p className="font-semibold text-sm">
							Không tải được cấu hình báo cáo tuần
						</p>
						<p className="text-muted-foreground text-xs">
							{formatWeeklyReportApiError(
								error,
								"Vui lòng kiểm tra kết nối và thử lại.",
							)}
						</p>
					</div>
				</div>
				{errorStatus !== 401 && errorStatus !== 403 && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={onRetryLoad}
					>
						Thử lại
					</Button>
				)}
			</div>
		);
	}

	if (!config) return null;

	const canManage = config.canManage;
	const isSaving = updateMutation.isPending;
	const controlsDisabled = !canManage || isSaving;

	const hasStandardSlot = WEEKLY_REPORT_SEND_HOUR_OPTIONS.some(
		(opt) => opt.value === savedSlot,
	);
	const draftNormalized = recipientDraft.trim().toLowerCase();
	const effectiveDraftEmail =
		draftNormalized.length > 0 ? draftNormalized : config.fallbackEmail;

	const nextScheduledIso = !enabled
		? null
		: !isDirty && config.nextScheduledAtIso
			? config.nextScheduledAtIso
			: computeNextSaturdayScheduledAtIso({
					now: new Date(),
					enabled: true,
					sendHourVn: parsedSlot.sendHourVn,
					sendMinuteVn: parsedSlot.sendMinuteVn,
				});

	const handleRevert = () => {
		setEnabled(config.enabled);
		setRecipientDraft(config.recipientEmail ?? "");
		setTimeSlot(savedSlot);
		setEmailError(null);
	};

	const handleSave = () => {
		if (!canManage || isSaving) return;
		const validated = validateWeeklyReportEmailDraft(recipientDraft, {
			enabled,
			fallbackEmail: config.fallbackEmail,
		});
		if (!validated.ok) {
			setEmailError(validated.error);
			recipientInputRef.current?.focus();
			return;
		}
		setEmailError(null);
		updateMutation.mutate({
			enabled,
			recipientEmail: validated.normalized,
			sendHourVn: parsedSlot.sendHourVn,
			sendMinuteVn: parsedSlot.sendMinuteVn,
			deliveryMode: "digest",
		});
	};

	return (
		<Card
			data-testid="weekly-report-config-card"
			className="flex flex-col gap-5 p-4 sm:p-6"
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 space-y-1.5">
					<h2 className="font-semibold text-base text-foreground tracking-tight">
						Cấu hình gửi tự động Thứ 7
					</h2>
					<div className="flex flex-wrap items-center gap-2">
						<span
							data-testid="weekly-report-status-badge"
							className={cn(
								"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium text-xs",
								enabled
									? "border-success/40 bg-success-soft text-foreground"
									: "border-border bg-muted text-muted-foreground",
							)}
						>
							<span
								aria-hidden="true"
								className={cn(
									"size-1.5 rounded-full",
									enabled ? "bg-success" : "bg-muted-foreground",
								)}
							/>
							{enabled ? `Đang bật · Thứ 7 ${timeSlot}` : "Đang tắt"}
						</span>
					</div>
				</div>

				<div className="flex items-center gap-2">
					<button
						type="button"
						role="switch"
						aria-checked={enabled}
						aria-label="Bật tự động gửi báo cáo học tập mỗi Thứ 7"
						data-testid="weekly-report-enabled-switch"
						disabled={controlsDisabled}
						onClick={() => {
							setEnabled((prev) => !prev);
							setEmailError(null);
						}}
						className={cn(
							"relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border outline-none transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50",
							enabled ? "border-primary bg-primary" : "border-input bg-muted",
						)}
					>
						<span
							aria-hidden="true"
							className={cn(
								"inline-block size-4 rounded-full bg-background shadow-xs transition-transform duration-150",
								enabled ? "translate-x-5" : "translate-x-1",
							)}
						/>
					</button>
					<span className="font-medium text-foreground text-xs">
						{enabled ? "Đang bật" : "Đang tắt"}
					</span>
				</div>
			</div>

			<div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
				<div className="flex flex-col gap-2 md:col-span-2 lg:col-span-1">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<label
							htmlFor="weekly-report-recipient-input"
							className="font-medium text-foreground text-sm leading-none"
						>
							Email nhận báo cáo
						</label>
						{canManage && recipientDraft.trim().length > 0 && (
							<button
								type="button"
								data-testid="weekly-report-recipient-reset-default"
								disabled={isSaving}
								onClick={() => {
									setRecipientDraft("");
									setEmailError(null);
								}}
								className="rounded-sm font-medium text-muted-foreground text-xs underline underline-offset-4 outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
							>
								Dùng email mặc định
							</button>
						)}
					</div>
					<Input
						ref={recipientInputRef}
						id="weekly-report-recipient-input"
						data-testid="weekly-report-recipient-input"
						type="email"
						inputMode="email"
						autoComplete="email"
						maxLength={254}
						value={canManage ? recipientDraft : ""}
						placeholder={
							canManage
								? (config.fallbackEmail ?? "teacher@example.com")
								: "Ẩn theo quyền chỉ xem"
						}
						disabled={controlsDisabled}
						aria-invalid={Boolean(emailError)}
						aria-describedby={
							emailError
								? "weekly-report-recipient-error weekly-report-recipient-help"
								: "weekly-report-recipient-help"
						}
						onChange={(e) => {
							setRecipientDraft(e.target.value);
							if (emailError) setEmailError(null);
						}}
					/>
					<p
						id="weekly-report-recipient-help"
						data-testid="weekly-report-recipient-help"
						className={cn(
							"text-xs",
							canManage && !config.fallbackEmail && !draftNormalized
								? "text-foreground"
								: "text-muted-foreground",
						)}
					>
						{!canManage
							? "Địa chỉ email nhận báo cáo được ẩn với vai trò chỉ xem."
							: config.fallbackEmail
								? `Để trống để dùng email mặc định của tổ chức: ${config.fallbackEmail}`
								: "Chưa có email mặc định của tổ chức. Vui lòng nhập email trước khi bật tự động gửi."}
					</p>
					{emailError && (
						<p
							id="weekly-report-recipient-error"
							role="alert"
							className="text-destructive text-xs"
						>
							{emailError}
						</p>
					)}
				</div>

				<div className="flex flex-col gap-2">
					<label
						htmlFor="weekly-report-send-hour-select"
						className="font-medium text-foreground text-sm leading-none"
					>
						Giờ gửi Thứ 7 (giờ VN)
					</label>
					<Select
						id="weekly-report-send-hour-select"
						data-testid="weekly-report-send-hour-select"
						value={timeSlot}
						disabled={controlsDisabled}
						aria-describedby="weekly-report-send-hour-help"
						onChange={(e) => setTimeSlot(e.target.value)}
					>
						{!hasStandardSlot && (
							<option value={savedSlot}>{savedSlot} (hiện tại)</option>
						)}
						{WEEKLY_REPORT_SEND_HOUR_OPTIONS.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{opt.label}
							</option>
						))}
					</Select>
					<p
						id="weekly-report-send-hour-help"
						className="text-muted-foreground text-xs"
					>
						Hệ thống quét gửi tự động mỗi 10 phút (UTC+7).
					</p>
				</div>

				<div className="flex flex-col gap-2">
					<span className="font-medium text-foreground text-sm leading-none">
						Chế độ đóng gói email
					</span>
					<div
						data-testid="weekly-report-delivery-mode-info"
						className="flex min-h-9 items-center rounded-md border border-border bg-muted/50 px-3 py-2 text-foreground text-sm"
					>
						1 email tổng hợp toàn bộ học viên (tự chia phần nếu &gt; 80 KB)
					</div>
					{typeof estimatedBatchCount === "number" &&
						estimatedBatchCount > 0 && (
							<p className="text-muted-foreground text-xs tabular-nums">
								Dự kiến tuần này: {estimatedBatchCount} email.
							</p>
						)}
				</div>
			</div>

			{canManage && !config.mailerConfigured && (
				<div className="flex items-start gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs">
					<AlertTriangle
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-warn"
					/>
					<p>
						Hệ thống gửi email chưa sẵn sàng trên môi trường này. Bạn vẫn có thể
						lưu sẵn cấu hình, nhưng lượt gửi thực tế sẽ tạm chưa thực hiện được.
					</p>
				</div>
			)}

			<div className="flex flex-col gap-3 border-border border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
				<p
					data-testid="weekly-report-next-run-label"
					className={cn(
						"text-sm tabular-nums",
						enabled && canManage && !effectiveDraftEmail
							? "font-medium text-foreground"
							: "text-muted-foreground",
					)}
				>
					{!enabled
						? "Tự động gửi đang tắt — bật công tắc để hẹn lịch Thứ 7 kế tiếp."
						: canManage && !effectiveDraftEmail
							? "Chưa có email nhận hợp lệ để tự động gửi."
							: nextScheduledIso
								? `Lần gửi tự động kế tiếp: ${formatNextSaturdayRunLabel(nextScheduledIso)}`
								: "Chưa xác định được lịch gửi kế tiếp."}
				</p>

				{canManage && (
					<div className="flex flex-wrap items-center gap-2 sm:justify-end">
						{isDirty && (
							<>
								<span className="text-muted-foreground text-xs">
									Có thay đổi chưa lưu
								</span>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									data-testid="weekly-report-config-revert-btn"
									disabled={isSaving}
									onClick={handleRevert}
								>
									Hoàn tác
								</Button>
							</>
						)}
						<Button
							type="button"
							variant="primary"
							size="sm"
							data-testid="weekly-report-config-save-btn"
							disabled={!isDirty || isSaving}
							onClick={handleSave}
							className="min-h-10 sm:min-h-8"
						>
							{isSaving && (
								<Loader2
									aria-hidden="true"
									className="size-3.5 animate-spin motion-reduce:animate-none"
								/>
							)}
							{isSaving ? "Đang lưu…" : "Lưu cấu hình"}
						</Button>
					</div>
				)}
			</div>
		</Card>
	);
}
