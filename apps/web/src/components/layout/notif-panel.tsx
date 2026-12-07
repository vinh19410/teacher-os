import type { TeacherNotificationItem } from "@teacher-os/api/contracts";
import type { Notif } from "@/lib/mock-data";

const dotColors: Record<Notif["dot"], string> = {
	accent: "bg-primary",
	danger: "bg-destructive",
	warn: "bg-warn",
};

function formatRelativeTime(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	const diffMin = Math.floor((Date.now() - ms) / 60_000);
	if (diffMin < 1) return "Vừa xong";
	if (diffMin < 60) return `${diffMin} phút trước`;
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return `${diffHr} giờ trước`;
	const diffDay = Math.floor(diffHr / 24);
	if (diffDay < 7) return `${diffDay} ngày trước`;
	return new Date(ms).toLocaleDateString("vi-VN");
}

export interface NotifPanelProps {
	items: TeacherNotificationItem[];
	unread: number;
	legacyNotifs: Notif[];
	isLoading?: boolean;
	isError?: boolean;
	isMarkingAll?: boolean;
	onSelectItem: (item: TeacherNotificationItem) => void;
	onMarkAllRead: () => void;
}

/**
 * Panel thông báo của shell v2 — inbox tương tác cho giáo viên + mục đọc tĩnh
 * cho `data.notifs` cũ. Không gắn `aria-modal="true"` / `data-open` để listener
 * Escape trên topbar không tự chặn chính popover.
 */
export function NotifPanel({
	items,
	unread,
	legacyNotifs,
	isLoading = false,
	isError = false,
	isMarkingAll = false,
	onSelectItem,
	onMarkAllRead,
}: NotifPanelProps) {
	const reversedLegacy = [...legacyNotifs].reverse();
	const unreadLabel = unread > 99 ? "99+" : String(unread);
	const isEmpty = items.length === 0 && reversedLegacy.length === 0;

	return (
		<div
			role="dialog"
			aria-label="Danh sách thông báo"
			className="absolute top-full right-0 z-50 mt-2 max-h-[420px] w-[360px] overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-md max-md:fixed max-md:top-14 max-md:right-4 max-md:left-4 max-md:w-auto"
		>
			<div className="flex items-center justify-between gap-2 border-b px-5 py-3.5">
				<div className="flex items-center gap-2">
					<span className="font-semibold text-sm">Thông báo</span>
					{unread > 0 && (
						<span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium font-mono text-[11px] text-primary">
							{unreadLabel}
						</span>
					)}
				</div>
				{unread > 0 && (
					<button
						type="button"
						disabled={isMarkingAll}
						onClick={onMarkAllRead}
						className="font-medium text-primary text-xs transition-colors hover:underline disabled:opacity-50"
					>
						Đánh dấu tất cả đã đọc
					</button>
				)}
			</div>

			{isLoading && isEmpty ? (
				<div className="px-5 py-8 text-center text-muted-foreground text-xs">
					Đang tải thông báo…
				</div>
			) : isError && isEmpty ? (
				<div className="px-5 py-8 text-center text-destructive text-xs">
					Không thể tải thông báo.
				</div>
			) : isEmpty ? (
				<div
					data-testid="notif-empty"
					className="px-5 py-8 text-center text-muted-foreground text-xs"
				>
					Chưa có thông báo nào
				</div>
			) : (
				<div>
					{items.map((item) => {
						const isUnread = item.readAt === null;
						const relTime = formatRelativeTime(item.createdAt);
						return (
							<button
								key={item.id}
								type="button"
								data-testid="teacher-notif-item"
								data-read={isUnread ? "false" : "true"}
								onClick={() => onSelectItem(item)}
								className={`flex w-full items-start gap-3 border-b px-5 py-3 text-left transition-colors last:border-b-0 hover:bg-muted/50 ${isUnread ? "bg-primary/[0.04]" : ""}`}
							>
								<span
									className={`mt-1.5 size-2 shrink-0 rounded-full ${dotColors[item.dot]}`}
								/>
								<div className="min-w-0 flex-1">
									<div
										className={`text-xs leading-[1.4] ${isUnread ? "font-semibold text-foreground" : "font-normal text-muted-foreground"}`}
									>
										{item.title}
									</div>
									<div className="mt-0.5 text-muted-foreground text-xs leading-[1.35]">
										{item.body}
									</div>
									{relTime && (
										<div className="mt-1 font-mono text-[10px] text-muted-foreground">
											{relTime}
										</div>
									)}
								</div>
							</button>
						);
					})}

					{reversedLegacy.length > 0 && (
						<div className="border-t bg-muted/20">
							<div className="px-5 py-2 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
								Lịch nghỉ &amp; hệ thống
							</div>
							{reversedLegacy.map((n) => (
								<div
									key={n.id}
									className="flex gap-3 border-t px-5 py-3 text-left"
								>
									<span
										className={`mt-1.5 size-2 shrink-0 rounded-full ${dotColors[n.dot]}`}
									/>
									<div>
										<div className="text-xs leading-[1.4]">{n.text}</div>
										<div className="mt-[3px] font-mono text-[10px] text-muted-foreground">
											{n.time} · {n.channel}
										</div>
									</div>
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
