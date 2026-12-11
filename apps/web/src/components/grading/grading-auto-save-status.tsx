import {
	AlertTriangle,
	Check,
	CloudOff,
	Loader2,
	RefreshCw,
	RotateCcw,
} from "lucide-react";
import type { GradingAutoSaveStatus } from "@/hooks/use-grading-auto-save";
import { cn } from "@/lib/cn";

export function formatAutoSaveTime(value: string | number | null): string {
	if (value === null || value === undefined) return "";
	const date = typeof value === "number" ? new Date(value) : new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	const hours = String(date.getHours()).padStart(2, "0");
	const minutes = String(date.getMinutes()).padStart(2, "0");
	return `${hours}:${minutes}`;
}

const ACTION_BUTTON_CLASS =
	"inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-xs underline-offset-2 transition-colors hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";

/**
 * Badge 6 trạng thái lưu nháp tự động (#1181), chuẩn A11y `--focus-ring`:
 * - `idle`: Chưa có thay đổi
 * - `dirty`: Chưa lưu...
 * - `saving`: Đang lưu...
 * - `saved`: Đã lưu lúc HH:mm
 * - `error`: Lỗi lưu — đã giữ tạm [Thử lại]
 * - `conflict`: Xung đột phiên bản [Tải lại]
 */
export function GradingAutoSaveBadge({
	status,
	lastSavedAt,
	onRetry,
	onReload,
	className,
}: {
	status: GradingAutoSaveStatus;
	lastSavedAt: string | null;
	onRetry?: () => void;
	onReload?: () => void;
	className?: string;
}) {
	const timeLabel = formatAutoSaveTime(lastSavedAt);

	return (
		<div
			data-testid="grading-autosave-badge"
			data-status={status}
			role="status"
			aria-live="polite"
			className={cn(
				"inline-flex flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium text-xs",
				status === "idle" && "border-border bg-muted/50 text-muted-foreground",
				status === "dirty" && "border-warn/50 bg-warn-soft text-foreground",
				status === "saving" && "border-border bg-muted text-foreground",
				status === "saved" && "border-success/30 bg-success/10 text-success",
				status === "error" &&
					"border-destructive/40 bg-destructive/10 text-destructive",
				status === "conflict" &&
					"border-destructive/50 bg-destructive/10 text-destructive",
				className,
			)}
		>
			{status === "idle" && (
				<>
					<span
						aria-hidden="true"
						className="size-1.5 rounded-full bg-muted-foreground/60"
					/>
					<span>Chưa có thay đổi</span>
				</>
			)}

			{status === "dirty" && (
				<>
					<span aria-hidden="true" className="size-1.5 rounded-full bg-warn" />
					<span>Chưa lưu...</span>
				</>
			)}

			{status === "saving" && (
				<>
					<Loader2
						aria-hidden="true"
						className="size-3 motion-safe:animate-spin"
					/>
					<span>Đang lưu...</span>
				</>
			)}

			{status === "saved" && (
				<>
					<Check aria-hidden="true" className="size-3" />
					<span>{timeLabel ? `Đã lưu lúc ${timeLabel}` : "Đã lưu"}</span>
				</>
			)}

			{status === "error" && (
				<>
					<CloudOff aria-hidden="true" className="size-3" />
					<span>Lỗi lưu — đã giữ tạm</span>
					{onRetry && (
						<button
							type="button"
							data-testid="autosave-retry-btn"
							onClick={onRetry}
							className={cn(ACTION_BUTTON_CLASS, "text-destructive")}
						>
							<RefreshCw aria-hidden="true" className="size-3" />
							Thử lại
						</button>
					)}
				</>
			)}

			{status === "conflict" && (
				<>
					<AlertTriangle aria-hidden="true" className="size-3" />
					<span>Xung đột phiên bản</span>
					{onReload && (
						<button
							type="button"
							data-testid="autosave-reload-btn"
							onClick={onReload}
							className={cn(ACTION_BUTTON_CLASS, "text-destructive")}
						>
							<RotateCcw aria-hidden="true" className="size-3" />
							Tải lại
						</button>
					)}
				</>
			)}
		</div>
	);
}

/**
 * Banner khôi phục bản nháp cục bộ khi phát hiện bản lưu trong `localStorage`
 * mới hơn máy chủ (không tự ghi đè âm thầm).
 */
export function GradingDraftRecoveryBanner({
	savedAt,
	onRestore,
	onDismiss,
	className,
}: {
	savedAt: number;
	onRestore: () => void;
	onDismiss: () => void;
	className?: string;
}) {
	const timeLabel = formatAutoSaveTime(savedAt);
	return (
		<div
			data-testid="grading-draft-recovery-banner"
			role="alert"
			className={cn(
				"flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs",
				className,
			)}
		>
			<span>
				Phát hiện bản nháp lưu tạm trên trình duyệt
				{timeLabel ? ` lúc ${timeLabel}` : ""} mới hơn máy chủ. Bạn có muốn khôi
				phục?
			</span>
			<div className="flex items-center gap-2">
				<button
					type="button"
					data-testid="restore-local-draft-btn"
					onClick={onRestore}
					className="inline-flex items-center rounded-md border border-primary bg-primary px-2.5 py-1 font-medium text-primary-foreground text-xs transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
				>
					Khôi phục bản nháp
				</button>
				<button
					type="button"
					data-testid="dismiss-local-draft-btn"
					onClick={onDismiss}
					className="inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 font-medium text-foreground text-xs transition-colors hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
				>
					Bỏ qua
				</button>
			</div>
		</div>
	);
}
