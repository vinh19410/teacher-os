import { RefreshCw } from "lucide-react";
import { useData } from "@/lib/data-store";

/**
 * Nhắc tải lại khi quản trị viên đổi chế độ giao diện giữa phiên. Không tự tải
 * lại vì người dùng có thể đang gõ dở.
 */
export function UiModeChangedNotice() {
	const { uiModeChanged } = useData();
	if (!uiModeChanged) return null;
	return (
		<div
			role="status"
			data-testid="ui-mode-changed-notice"
			className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-foreground text-sm"
		>
			<p className="min-w-0 flex-1">
				Giao diện của bạn vừa được thay đổi. Lưu việc đang làm rồi tải lại trang
				để dùng giao diện mới.
			</p>
			<button
				type="button"
				onClick={() => window.location.reload()}
				className="inline-flex shrink-0 items-center gap-2 rounded-md border px-3 py-1.5 font-medium text-sm outline-none transition-colors hover:bg-accent focus-visible:shadow-[var(--focus-ring)]"
			>
				<RefreshCw aria-hidden="true" className="size-4" />
				Tải lại để đổi giao diện
			</button>
		</div>
	);
}
