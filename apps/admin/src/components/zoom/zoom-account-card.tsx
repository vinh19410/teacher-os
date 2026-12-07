import type { AdminZoomAccountView } from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import {
	AlertTriangle,
	CheckCircle2,
	Clock,
	Pencil,
	Power,
	RefreshCw,
	ShieldCheck,
	Trash2,
} from "lucide-react";

function formatShortDateTime(iso: string | null): string {
	if (!iso) return "Chưa có";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "Chưa có";
	return new Intl.DateTimeFormat("vi-VN", {
		dateStyle: "short",
		timeStyle: "short",
	}).format(date);
}

function licenseBadge(account: AdminZoomAccountView): {
	label: string;
	tone: "ok" | "warn" | "muted";
} {
	if (account.zoomLicenseType === "licensed") {
		return { label: "Pro · Licensed", tone: "ok" };
	}
	if (account.zoomLicenseType === "basic") {
		return { label: "Basic · Giới hạn 40p", tone: "warn" };
	}
	if (account.zoomLicenseType === "on_prem") {
		return { label: "On-Prem", tone: "ok" };
	}
	if (account.lastVerifiedAt) {
		return { label: "OAuth OK · Thiếu scope user", tone: "muted" };
	}
	return { label: "Chưa kiểm tra", tone: "muted" };
}

function badgeToneClass(tone: "ok" | "warn" | "danger" | "muted"): string {
	if (tone === "ok") {
		return "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200";
	}
	if (tone === "warn") {
		return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200";
	}
	if (tone === "danger") {
		return "border-destructive/30 bg-destructive/10 text-destructive";
	}
	return "border-border bg-muted text-muted-foreground";
}

export function ZoomAccountCard({
	account,
	nowMs,
	testing,
	toggling,
	onTest,
	onToggleEnabled,
	onEdit,
	onClearCooldown,
	onDelete,
}: {
	account: AdminZoomAccountView;
	nowMs: number;
	testing: boolean;
	toggling: boolean;
	onTest: () => void;
	onToggleEnabled: () => void;
	onEdit: () => void;
	onClearCooldown: () => void;
	onDelete: () => void;
}) {
	const cooldownMs = account.cooldownUntil
		? Date.parse(account.cooldownUntil)
		: Number.NaN;
	const isCoolingDown = Number.isFinite(cooldownMs) && cooldownMs > nowMs;
	const license = licenseBadge(account);
	const hasDependencies =
		account.upcomingMeetingCount > 0 || account.pendingRecordingCount > 0;

	const statusBadge = !account.enabled
		? { label: "Tạm tắt", tone: "muted" as const }
		: isCoolingDown
			? { label: "Đang cooldown", tone: "warn" as const }
			: { label: "Đang bật", tone: "ok" as const };

	return (
		<Card
			className="flex flex-col gap-4 p-5"
			data-testid={`zoom-account-card-${account.id}`}
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-2">
						<h3 className="break-words font-semibold text-base">
							{account.label}
						</h3>
						<span
							className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium text-xs ${badgeToneClass(statusBadge.tone)}`}
						>
							{statusBadge.tone === "ok" && (
								<CheckCircle2 aria-hidden="true" className="size-3" />
							)}
							{statusBadge.tone === "warn" && (
								<Clock aria-hidden="true" className="size-3" />
							)}
							{statusBadge.label}
						</span>
						<span
							className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium text-xs ${badgeToneClass(license.tone)}`}
						>
							<ShieldCheck aria-hidden="true" className="size-3" />
							{license.label}
						</span>
					</div>

					<dl className="mt-2 grid gap-x-6 gap-y-1 text-muted-foreground text-xs sm:grid-cols-2">
						<div className="flex min-w-0 items-center gap-1.5">
							<dt className="shrink-0 font-medium text-foreground/80">
								Account ID:
							</dt>
							<dd className="min-w-0 truncate font-mono">
								{account.accountId}
							</dd>
						</div>
						<div className="flex min-w-0 items-center gap-1.5">
							<dt className="shrink-0 font-medium text-foreground/80">
								Client ID:
							</dt>
							<dd className="min-w-0 truncate font-mono">{account.clientId}</dd>
						</div>
						<div className="flex min-w-0 items-center gap-1.5">
							<dt className="shrink-0 font-medium text-foreground/80">
								Host User:
							</dt>
							<dd className="min-w-0 truncate font-mono">{account.hostUser}</dd>
						</div>
						<div className="flex min-w-0 items-center gap-1.5">
							<dt className="shrink-0 font-medium text-foreground/80">
								Secret:
							</dt>
							<dd className="font-mono" data-testid="zoom-secret-hint">
								{account.clientSecretHint}
							</dd>
						</div>
					</dl>
				</div>
			</div>

			{(isCoolingDown || account.lastError) && (
				<div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-amber-900 text-xs dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
					<div className="flex min-w-0 flex-1 items-start gap-2">
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400"
						/>
						<div className="min-w-0 flex-1">
							{isCoolingDown && (
								<div className="font-medium">
									Tạm nghỉ đến {formatShortDateTime(account.cooldownUntil)}
								</div>
							)}
							{account.lastError && (
								<p className="mt-0.5 break-words">{account.lastError}</p>
							)}
						</div>
					</div>
					{isCoolingDown && (
						<Button
							variant="outline"
							size="sm"
							disabled={toggling}
							onClick={onClearCooldown}
						>
							Mở lại ngay
						</Button>
					)}
				</div>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-muted-foreground text-xs">
				<div className="flex flex-wrap gap-x-4 gap-y-1">
					<span>Dùng gần nhất: {formatShortDateTime(account.lastUsedAt)}</span>
					<span>Kiểm tra: {formatShortDateTime(account.lastVerifiedAt)}</span>
					<span>
						{account.upcomingMeetingCount} buổi sắp tới ·{" "}
						{account.pendingRecordingCount} recording chờ xử lý
					</span>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						variant="outline"
						size="sm"
						disabled={testing}
						onClick={onTest}
						data-testid={`zoom-test-${account.id}`}
					>
						<RefreshCw
							aria-hidden="true"
							className={testing ? "animate-spin" : undefined}
						/>
						{testing ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
					</Button>
					<Button
						variant="outline"
						size="sm"
						disabled={toggling}
						onClick={onToggleEnabled}
						data-testid={`zoom-toggle-${account.id}`}
					>
						<Power aria-hidden="true" />
						{account.enabled ? "Tạm tắt" : "Bật lại"}
					</Button>
					<Button
						variant="outline"
						size="sm"
						onClick={onEdit}
						data-testid={`zoom-edit-${account.id}`}
					>
						<Pencil aria-hidden="true" />
						Sửa
					</Button>
					<span
						className="inline-flex"
						title={
							hasDependencies
								? "Còn buổi học sắp tới hoặc recording đang chờ đồng bộ/dọn Trash — hãy chọn Tạm tắt."
								: "Xóa tài khoản khỏi pool"
						}
					>
						<Button
							variant="outline"
							size="sm"
							disabled={hasDependencies}
							className="text-destructive hover:text-destructive"
							onClick={onDelete}
							data-testid={`zoom-delete-${account.id}`}
						>
							<Trash2 aria-hidden="true" />
							Xóa
						</Button>
					</span>
				</div>
			</div>
		</Card>
	);
}
